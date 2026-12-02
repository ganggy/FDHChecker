import { findThaiMedSameDayConflict, suggestCombinedThaiMedCode, THAI_MED_CATALOG } from '../src/utils/thaiTraditionalMedicineRules.js';

export type OpdPreAuditSeverity = 'blocking' | 'warning';

export interface OpdPreAuditIssue {
  code: string;
  message: string;
  severity: OpdPreAuditSeverity;
}

export interface OpdPreAuditResult {
  status: 'clear' | 'review' | 'blocking';
  findingCount: number;
  blockingCount: number;
  reviewCount: number;
  findings: OpdPreAuditIssue[];
}

const enabled = (value: unknown) => value === true || value === 1 || value === '1' || value === 'Y' || value === 'y';
const count = (value: unknown) => Number(value ?? 0) || 0;
const normalizeDiagnosisCode = (value: unknown) => String(value ?? '')
  .trim()
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '');

const diagnosisCodes = (row: Record<string, unknown>) => {
  const values = [
    row.diagnosis_codes,
    row.main_diag,
    row.pdx,
    row.dx0,
    row.dx1,
    row.dx2,
    row.dx3,
    row.dx4,
    row.dx5,
  ];

  return Array.from(new Set(values
    .flatMap((value) => Array.isArray(value) ? value : String(value ?? '').split(/[\s,;|]+/))
    .map(normalizeDiagnosisCode)
    .filter(Boolean)));
};

/**
 * Rules that can be evaluated from structured HOSxP data. Evidence that only
 * exists on paper (device sticker, signed receipt, transport form) is kept out
 * of automatic pass/fail decisions and must remain a manual audit item.
 */
export const evaluateOpdPreAudit = (row: Record<string, unknown>): OpdPreAuditIssue[] => {
  const serviceType = String(row.serviceType ?? '').trim().toUpperCase();
  const isIpd = Boolean(String(row.an ?? '').trim())
    || serviceType === 'IPD'
    || serviceType === 'IP'
    || serviceType.includes('ผู้ป่วยใน');
  if (isIpd) return [];

  const issues: OpdPreAuditIssue[] = [];
  if (!enabled(row.has_provider)) {
    issues.push({ code: 'OPD-DOC01', message: 'ไม่พบแพทย์/ผู้ให้บริการประจำ visit', severity: 'warning' });
  }
  if (!enabled(row.has_clinical_note)) {
    issues.push({ code: 'OPD-DOC02', message: 'ไม่พบบันทึกอาการสำคัญหรือประวัติการเจ็บป่วย', severity: 'warning' });
  }
  if (enabled(row.has_lab_order) && !enabled(row.has_lab_result)) {
    issues.push({ code: 'OPD-LAB01', message: 'มีคำสั่ง LAB แต่ไม่พบผลตรวจใน visit', severity: 'blocking' });
  }
  if (count(row.invalid_charge_qty_count) > 0) {
    issues.push({ code: 'OPD-CHG01', message: 'พบรายการค่าใช้จ่ายที่จำนวนเป็นศูนย์หรือติดลบ', severity: 'blocking' });
  }
  if (count(row.duplicate_charge_count) > 0) {
    issues.push({ code: 'OPD-CHG02', message: 'พบรายการค่าใช้จ่ายรหัสเดียวกันซ้ำ ควรตรวจสอบการเบิกซ้ำ', severity: 'warning' });
  }
  if (enabled(row.has_55020) && enabled(row.has_55021)) {
    issues.push({ code: 'OPD-CHG03', message: 'พบค่าบริการ OPD 55020 และ 55021 พร้อมกัน', severity: 'blocking' });
  }
  if (enabled(row.has_observation_charge) && (enabled(row.has_55020) || enabled(row.has_55021))) {
    issues.push({ code: 'OPD-CHG04', message: 'พบค่าเตียงสังเกตอาการร่วมกับค่าบริการ OPD 55020/55021', severity: 'blocking' });
  }
  if (enabled(row.has_procedure_service) && !enabled(row.has_provider) && (enabled(row.has_55020) || enabled(row.has_55021) || enabled(row.has_55022))) {
    issues.push({ code: 'OPD-CHG05', message: 'visit หัตถการไม่พบผู้ตรวจ แต่มีการเบิกค่าบริการ OPD', severity: 'blocking' });
  }
  if (!enabled(row.has_provider) && (enabled(row.has_55020) || enabled(row.has_55021) || enabled(row.has_55022))) {
    issues.push({ code: 'OPD-CHG06', message: 'พบค่าบริการทางการแพทย์ 55020/55021 ในบริการที่ไม่พบแพทย์ (แผนไทย/กายภาพ/ทันตกรรม/ล้างแผลฉีดยา) เสี่ยงติด C Error', severity: 'blocking' });
  }
  if (count(row.invalid_drug_qty_count) > 0) {
    issues.push({ code: 'OPD-DRU01', message: 'พบรายการยาที่จำนวนจ่ายเป็นศูนย์หรือติดลบ', severity: 'blocking' });
  }

  const incompleteInjuryCodes = diagnosisCodes(row).filter((code) => code.startsWith('S') && code.length < 5);
  if (incompleteInjuryCodes.length > 0) {
    issues.push({
      code: 'OPD-DX01',
      message: `รหัสวินิจฉัยกลุ่ม S ต้องมีอย่างน้อย 5 หลักหลังตัดจุด: ${incompleteInjuryCodes.join(', ')}`,
      severity: 'warning',
    });
  }

  const allDx = diagnosisCodes(row);
  const primaryDx = normalizeDiagnosisCode(row.main_diag ?? row.pdx ?? row.dx0 ?? '');
  const isInjuryPdx = primaryDx.startsWith('S') || primaryDx.startsWith('T');
  const injuryOtherDx = allDx.filter((code) => /^[ST]\d{2}/.test(code) && code !== primaryDx);
  const hasExternalCause = allDx.some((code) => /^[VWXY]/.test(code));
  if (/^[VWXY]/.test(primaryDx)) {
    issues.push({
      code: 'OPD-DX03',
      message: `ห้ามใช้รหัสสาเหตุภายนอก (${primaryDx}) เป็นโรคหลัก (PDX) ต้องใช้รหัสการบาดเจ็บ (S/T) เป็นโรคหลัก และใส่ V/W/X/Y เป็น Diagtype 5 (e-Claim C-801)`,
      severity: 'blocking',
    });
  }
  if (isInjuryPdx && !hasExternalCause) {
    issues.push({
      code: 'OPD-DX02',
      message: `รหัสวินิจฉัยหลักกลุ่มบาดเจ็บ (${primaryDx}) ต้องมีรหัสสาเหตุภายนอก (V, W, X, Y) ร่วมด้วย (e-Claim C-232)`,
      severity: 'warning',
    });
  } else if (injuryOtherDx.length > 0 && !hasExternalCause) {
    issues.push({
      code: 'OPD-DX02',
      message: `พบวินิจฉัยร่วมกลุ่มอุบัติเหตุ/บาดเจ็บ (${injuryOtherDx.join(', ')}) ต้องมีรหัสสาเหตุภายนอก (V, W, X, Y, Diagtype 5) ร่วมด้วย (e-Claim C-232)`,
      severity: 'warning',
    });
  }

  const rawTmCodes = Array.isArray(row.thai_med_codes)
    ? (row.thai_med_codes as string[])
    : String(row.thai_med_codes ?? '').split(/[\s,;|]+/);
  const tmConflicts = findThaiMedSameDayConflict(rawTmCodes);
  const hipdataCode = String(row.hipdata_code ?? row.INSCL ?? '').trim().toUpperCase();
  const fundText = `${row.fund ?? ''} ${row.pttypeName ?? ''} ${row.hipdata_desc ?? ''}`.toLowerCase();
  const isOfcLgo = hipdataCode === 'OFC' || hipdataCode === 'LGO' || hipdataCode === 'CSCD'
    || /\b(ofc|lgo|cscd)\b|ข้าราชการ|เบิกตรง|เบิกจ่ายตรง|อปท|องค์กรปกครองส่วนท้องถิ่น/.test(fundText);
  if (isOfcLgo && tmConflicts.length > 1) {
    const suggested = suggestCombinedThaiMedCode(tmConflicts);
    const suggestionText = suggested ? ` (แนะนำปรับเป็นรหัสรวม ${suggested}: ${THAI_MED_CATALOG[suggested]?.name})` : '';
    issues.push({
      code: 'OPD-TM01',
      message: `พบการเบิกรหัสนวด/ประคบสมุนไพร (${tmConflicts.join(', ')}) ในวันเดียวกันเกิน 1 รหัส สิทธิ OFC/LGO เบิกได้เพียงรหัสเดียวตามหนังสือ กค 0422.2/ว 447 (REP 853)${suggestionText}`,
      severity: 'blocking',
    });
  }

  // กฎลดติด C เพิ่มเติมจากสถิติ REP จริง:
  // 1) C-305: สิทธิ OFC (ข้าราชการจ่ายตรง ไม่รวม LGO และไม่รวมสิทธิ PP_ / UCS) ต้องมี Approve Code KTB/EDC
  const isPpOrUcs = hipdataCode === 'UCS' || hipdataCode === 'WEL' || /(?:^|[\s:_-])pp(?:[_-]|$)/.test(fundText);
  const isOfcOnly = !isPpOrUcs && (hipdataCode === 'OFC' || hipdataCode === 'CSCD'
    || (/\b(ofc|cscd)\b|ข้าราชการ|เบิกจ่ายตรง/.test(fundText) && !/\blgo\b|อปท|องค์กรปกครองส่วนท้องถิ่น/.test(fundText)));
  const hasAuthOrApproveField =
    row.approve_code !== undefined || row.current_auth_code !== undefined || row.authen_code !== undefined;
  const authOrApproveValue = String(row.approve_code ?? row.current_auth_code ?? row.authen_code ?? '').trim();
  if (isOfcOnly && hasAuthOrApproveField && !authOrApproveValue) {
    issues.push({
      code: 'OPD-C305',
      message: 'สิทธิ OFC ขาด Approve Code KTB/EDC — เสี่ยงติด C-305 (ให้นำเข้า Approve Code KTB ก่อนส่งออก)',
      severity: 'blocking',
    });
  }

  // 2) C-565: รายการยาไม่มีรหัสยา 24 หลัก (drugitems.did) ใน HOSxP
  const missingDrugDidCount = count(row.missing_drug_did_count);
  if (missingDrugDidCount > 0) {
    issues.push({
      code: 'OPD-C565',
      message: `พบยา ${missingDrugDidCount} รายการที่ยังไม่มีรหัส 24 หลัก (drugitems.did) ใน HOSxP — เสี่ยงติด C-565`,
      severity: 'blocking',
    });
  }

  // 3) C-804: สิทธิ UCS/WEL/LGO ที่เข้าเกณฑ์เบิกแต่ยังไม่มีรหัสปิดสิทธิ์ EP
  const isUcsWel = hipdataCode === 'UCS' || hipdataCode === 'WEL' || /บัตรทอง/.test(fundText);
  const isLgo = !isUcsWel && (hipdataCode === 'LGO' || /\blgo\b|อปท|องค์กรปกครองส่วนท้องถิ่น/.test(fundText));
  if ((isUcsWel || isLgo) && row.has_close !== undefined && !enabled(row.has_close) && enabled(row.is_special_fund ?? row.isPotentialClaim ?? true)) {
    const closeCheckRequested = row.has_close !== undefined && (row.requires_close_ep === undefined || enabled(row.requires_close_ep));
    if (closeCheckRequested && (isLgo || row.requires_close_ep !== undefined || enabled(row.has_authen))) {
      issues.push({
        code: 'OPD-C804',
        message: 'สิทธิ UCS/WEL/LGO ยังไม่มีรหัสปิดสิทธิ์ NHSO (EP) — เสี่ยงติด C-804',
        severity: 'warning',
      });
    }
  }

  return issues;
};

export const buildOpdPreAuditResult = (row: Record<string, unknown>): OpdPreAuditResult | null => {
  const serviceType = String(row.serviceType ?? '').trim().toUpperCase();
  const isIpd = Boolean(String(row.an ?? '').trim())
    || serviceType === 'IPD'
    || serviceType === 'IP'
    || serviceType.includes('ผู้ป่วยใน');
  if (isIpd) return null;

  const findings = evaluateOpdPreAudit(row);
  const blockingCount = findings.filter((issue) => issue.severity === 'blocking').length;
  const reviewCount = findings.filter((issue) => issue.severity === 'warning').length;

  return {
    status: blockingCount > 0 ? 'blocking' : reviewCount > 0 ? 'review' : 'clear',
    findingCount: findings.length,
    blockingCount,
    reviewCount,
    findings,
  };
};

export const formatOpdPreAuditIssue = (issue: OpdPreAuditIssue) => `${issue.code}: ${issue.message}`;
