import { bangkokDate } from '../src/utils/dateUtils.js';
import { ensureNhsoClosePrivilegeTable, getRepstmConnection, getUTFConnection } from './db.js';
import { getCheckData } from './repositories/claims.repository.js';
import { evaluateBillingLogic } from '../src/utils/billingUtils.js';
import { detectRepSheetZeroFix, applyRepSheetZeroFix, type RepSheetZeroFixOpportunity } from './repSheetZeroAutoFix.js';
import { readHospitalSchema } from './hospitalSchema.js';
import { getNextHospitalSerial } from './hospitalDatabase.js';
import { resolveDenyErrorExplanation, isTrueDenyErrorCode } from './claimChannelHubService.js';
import { loadErrorCatalog } from './aiErrorTools.js';
import {
  hasApproveCode,
  isCashOrSelfPaidRight,
  isLgoRight,
  isOfcRight,
  isPpServiceRight,
  isSssRight,
} from '../src/utils/ofcApproveCode.js';

export type MonitorClaimStage =
  | 'incomplete'
  | 'pending_close'
  | 'ready'
  | 'sent'
  | 'rep_passed'
  | 'rep_rejected'
  | 'cash_or_other';

export type CatchupReason =
  | 'ready_to_send'
  | 'stuck_his'
  | 'missing_ofc_approve'
  | 'missing_ep_close'
  | 'missing_clinical'
  | 'fdh_rejected';

export interface DailyClaimMonitorEncounter {
  patientType: 'OPD' | 'IPD';
  vn: string;
  an: string;
  hn: string;
  patientName: string;
  cid: string;
  serviceDate: string;
  serviceTime: string;
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  fundGroup: 'UCS' | 'OFC' | 'SSS' | 'LGO' | 'OTHER';
  fundLabel: string;
  departmentCode: string;
  departmentName: string;
  income: number;
  paidMoney: number;
  claimableAmount: number;
  diagCount: number;
  mainDiagCount: number;
  chargeCount: number;
  hasCloseCode: boolean;
  hasAuthCode: boolean;
  authCode: string;
  missingDrugDidCount: number;
  closeStatus: string;
  fdhStatus: string;
  fdhMessage: string;
  repStatus: string;
  repPaidAmount: number;
  stage: MonitorClaimStage;
  stageLabel: string;
  catchupReason: CatchupReason | null;
  issues: string[];
  uucStatus: 'UUC1' | 'UUC2' | null;
  uucLabel: string;
  uucFundNotes: string[];
  repErrorCode?: string;
  repErrorDescription?: string;
  repErrorGuide?: string;
  isDialysis: boolean;
}

export interface DailyClaimFundSummary {
  fundGroup: string;
  fundLabel: string;
  totalCount: number;
  totalIncome: number;
  incompleteCount: number;
  pendingCloseCount: number;
  readyCount: number;
  sentCount: number;
  repPassedCount: number;
  repRejectedCount: number;
  repPaidAmount: number;
}

export interface DailyClaimDepartmentSummary {
  departmentCode: string;
  departmentName: string;
  totalCount: number;
  totalIncome: number;
  incompleteCount: number;
  pendingCloseCount: number;
  readyCount: number;
  sentOrPassedCount: number;
}

export interface DailyClaimTrendRow {
  date: string;
  totalCount: number;
  opdCount: number;
  ipdCount: number;
  totalIncome: number;
  closedCount: number;
  readyCount: number;
  sentOrPassedCount: number;
  incompleteCount: number;
  repPaidAmount: number;
}

export interface DailyClaimMonitorSummary {
  totalCount: number;
  opdCount: number;
  ipdCount: number;
  totalIncome: number;
  totalClaimable: number;
  totalRepPaid: number;
  closedCount: number;
  pendingCloseCount: number;
  incompleteCount: number;
  readyCount: number;
  sentCount: number;
  repPassedCount: number;
  repRejectedCount: number;
  cashOrOtherCount: number;
  closeRatePct: number;
  unsentCount: number;
  stuckHisCount: number;
  missingOfcApproveCount: number;
  catchupReadyCount: number;
  missingDrugDidCount: number;
  uuc1Count: number;
  uuc2Count: number;
}

export interface DailyClaimMonitorResponse {
  period: { startDate: string; endDate: string };
  generatedAt: string;
  summary: DailyClaimMonitorSummary;
  fundBreakdown: DailyClaimFundSummary[];
  departmentBreakdown: DailyClaimDepartmentSummary[];
  dailyTrend: DailyClaimTrendRow[];
  encounters: DailyClaimMonitorEncounter[];
}

const num = (v: unknown) => Number(v || 0) || 0;
const text = (v: unknown) => String(v ?? '').trim();
const yes = (v: unknown) => num(v) === 1 || String(v).toUpperCase() === 'Y';

function chunkArray<T>(items: T[], size = 1000): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function extractFdhRejectNote(rawData: unknown): string {
  if (!rawData) return '';
  let obj: Record<string, unknown> | null = null;
  if (typeof rawData === 'object' && !Array.isArray(rawData)) {
    obj = rawData as Record<string, unknown>;
  } else {
    const s = String(rawData).trim();
    if (s.startsWith('{')) {
      try {
        const parsed = JSON.parse(s);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
    }
  }
  if (!obj) return '';
  const keys = [
    'หมายเหตุ',
    'สาเหตุ',
    'เหตุผล',
    'reject_reason',
    'error_msg',
    'error_desc',
    'รายละเอียด',
    'status_message',
    'message',
  ];
  for (const k of keys) {
    const val = text(obj[k]);
    if (val && val !== '-' && val !== 'ปฏิเสธ') {
      return val;
    }
  }
  return '';
}

export function classifyFundGroup(hipdataCode: string, pttypeName: string, pttype?: string): {
  fundGroup: 'UCS' | 'OFC' | 'SSS' | 'LGO' | 'OTHER';
  fundLabel: string;
} {
  const row = { hipdata_code: hipdataCode, pttypeName, pttype };
  if (isCashOrSelfPaidRight(row)) {
    return { fundGroup: 'OTHER', fundLabel: 'ชำระเงิน / อื่นๆ' };
  }
  if (isPpServiceRight(row) || pttypeName.includes('บัตรทอง') || /\b(ucs|uc|wel)\b/i.test(pttypeName)) {
    return { fundGroup: 'UCS', fundLabel: 'บัตรทอง (UCS)' };
  }
  if (isSssRight(row)) {
    return { fundGroup: 'SSS', fundLabel: 'ประกันสังคม (SSS)' };
  }
  if (isLgoRight(row)) {
    return { fundGroup: 'LGO', fundLabel: 'อปท. (LGO)' };
  }
  if (isOfcRight(row)) {
    return { fundGroup: 'OFC', fundLabel: 'ข้าราชการ (OFC)' };
  }
  return { fundGroup: 'OTHER', fundLabel: 'ชำระเงิน / อื่นๆ' };
}

export function classifyEncounterUuc(params: {
  patientType: 'OPD' | 'IPD';
  checkRow?: Record<string, unknown>;
  hipdataCode: string;
  pttype: string;
  pttypeName: string;
  mainDiagCount: number;
  hasCloseCode: boolean;
}): {
  uucStatus: 'UUC1' | 'UUC2' | null;
  uucLabel: string;
  uucFundNotes: string[];
} {
  if (params.patientType === 'IPD') {
    return { uucStatus: null, uucLabel: 'ผู้ป่วยใน (IPD)', uucFundNotes: [] };
  }
  const sourceItem = params.checkRow
    ? {
        ...params.checkRow,
        hipdata_code: params.checkRow.hipdata_code ?? params.hipdataCode,
        fund: params.checkRow.fund ?? params.pttypeName,
        pttype: params.checkRow.pttype ?? params.pttype,
        serviceType: params.checkRow.serviceType ?? 'ผู้ป่วยนอก',
        has_close: params.checkRow.has_close ?? (params.hasCloseCode ? 1 : 0),
      }
    : {
        hipdata_code: params.hipdataCode,
        fund: params.pttypeName,
        pttype: params.pttype,
        serviceType: 'ผู้ป่วยนอก',
        main_diag: params.mainDiagCount > 0 ? 'Z00' : '',
        has_close: params.hasCloseCode ? 1 : 0,
      };

  const logic = evaluateBillingLogic(sourceItem);
  const uucStatus: 'UUC1' | 'UUC2' = logic.isUUC1 ? 'UUC1' : 'UUC2';
  return {
    uucStatus,
    uucLabel: logic.billingStatusLabel || uucStatus,
    uucFundNotes: Array.isArray(logic.matchedSpecialFundNotes) ? logic.matchedSpecialFundNotes : [],
  };
}

export function classifyFdhMessageState(fdhStatus: string, fdhMessage: string): 'accepted' | 'rejected' | 'stuck_his' | 'no_claim' | 'unsent' {
  const combined = `${fdhStatus} ${fdhMessage}`.trim();
  const upper = combined.toUpperCase();

  if (
    upper.includes('REJECT') ||
    upper.includes('DENY') ||
    upper.includes('FAIL') ||
    upper.includes('ERROR') ||
    combined.includes('ปฏิเสธ') ||
    combined.includes('ล้มเหลว') ||
    combined.includes('ข้อมูลไม่สมบูรณ์') ||
    combined.includes('ยกเลิกการเคลม') ||
    combined.includes('ไม่ผ่าน')
  ) {
    return 'rejected';
  }

  if (combined.includes('ไม่ประสงค์เบิกสปสช')) {
    return 'no_claim';
  }

  if (
    combined.includes('บันทึกข้อมูลจาก his') ||
    combined.includes('บันทึกข้อมูลจากhis')
  ) {
    return 'stuck_his';
  }

  if (combined.includes('ยังไม่พบข้อมูลใน fdh') || combined.includes('ยังไม่พบข้อมูลใน FDH')) {
    return 'unsent';
  }

  if (
    upper === 'SENT' ||
    upper.includes('APPROVE') ||
    upper.includes('PROCESS') ||
    upper.includes('ACCEPT') ||
    upper.includes('WAIT') ||
    upper === 'Y' ||
    upper === 'SUCCESS' ||
    upper.includes('COMPLETE') ||
    combined.includes('อนุมัติ') ||
    combined.includes('ตัดรอบการเบิกจ่าย') ||
    combined.includes('สปสช.รับข้อมูล') ||
    combined.includes('ส่งข้อมูลเข้าสู่ระบบ FDH แล้ว') ||
    combined.includes('ข้อมูลถูกส่งเข้าสู่ระบบ FDH แล้ว') ||
    combined.includes('ส่งข้อมูลเข้าสู่ระบบ FDH เสร็จสมบูรณ์') ||
    combined.includes('ส่งข้อมูลเข้าสู่ระบบ FDH สำเร็จ')
  ) {
    return 'accepted';
  }

  return 'unsent';
}

export function determineMonitorStage(params: {
  fundGroup: string;
  patientType: 'OPD' | 'IPD';
  income: number;
  cid: string;
  diagCount: number;
  mainDiagCount: number;
  chargeCount: number;
  hasCloseCode: boolean;
  hasAuthCode?: boolean;
  authCode?: string;
  missingDrugDidCount?: number;
  missingExternalCause?: boolean;
  closeStatus: string;
  fdhStatus: string;
  fdhMessage?: string;
  repStatus: string;
}): { stage: MonitorClaimStage; stageLabel: string; catchupReason: CatchupReason | null; issues: string[] } {
  const issues: string[] = [];

  if (params.fundGroup === 'OTHER' && params.income <= 0) {
    return { stage: 'cash_or_other', stageLabel: 'ไม่เข้าเงื่อนไขเคลม', catchupReason: null, issues: [] };
  }

  if (!/^\d{13}$/.test(params.cid)) issues.push('ไม่มีเลขบัตรประชาชน 13 หลัก');
  if (params.diagCount === 0) issues.push('ยังไม่ลง DIAG');
  else if (params.mainDiagCount === 0) issues.push('ไม่มี DIAG หลัก');
  if (params.chargeCount === 0) issues.push('ไม่มีรายการค่าใช้จ่าย');
  else if (params.income <= 0) issues.push('ยอดค่าใช้จ่ายเป็น 0');
  if (params.closeStatus === 'E') issues.push('ปิดสิทธิ์ NHSO ไม่สำเร็จ (Error)');
  if ((params.missingDrugDidCount || 0) > 0) {
    issues.push(`ยาขาดรหัส 24 หลัก (${params.missingDrugDidCount} รายการ — เสี่ยง C-565)`);
  }
  if (params.missingExternalCause) {
    issues.push('พบวินิจฉัยอุบัติเหตุ/บาดเจ็บ (S00-T98) แต่ไม่มีรหัสสาเหตุภายนอก V/W/X/Y (เสี่ยง C-231/C-232)');
  }
  const hasValidOfcApprove = params.authCode !== undefined
    ? hasApproveCode(params.authCode)
    : params.hasAuthCode !== false;
  const missingOfcApprove =
    params.patientType === 'OPD' &&
    params.fundGroup === 'OFC' &&
    (params.hasAuthCode === false || !hasValidOfcApprove);
  if (missingOfcApprove) {
    issues.push('OFC ขาด Approve Code KTB (เสี่ยง C-305)');
  }

  // Check REP outcome first (historical reconciliation)
  const repUpper = params.repStatus.toUpperCase();
  if (repUpper === 'REJECT' || repUpper === 'DENY' || repUpper === 'C') {
    issues.push('ติด C / ปฏิเสธจ่ายใน REP');
    return { stage: 'rep_rejected', stageLabel: 'ติด C / ปฏิเสธจ่าย', catchupReason: null, issues };
  }
  if (repUpper === 'PASS' || repUpper === 'PAID' || repUpper === 'A') {
    return { stage: 'rep_passed', stageLabel: 'ผ่าน REP / ชดเชยแล้ว', catchupReason: null, issues: [] };
  }

  // Check FDH submission status (combining code/response + Thai status message)
  const isNonFdhChannel = params.fundGroup === 'LGO' || params.fundGroup === 'OFC';
  const fdhState = classifyFdhMessageState(params.fdhStatus, params.fdhMessage || '');
  if (fdhState === 'rejected') {
    const label = params.fdhMessage || params.fdhStatus;
    issues.push(`FDH แจ้งไม่ผ่าน: ${label}`);
    return {
      stage: 'rep_rejected',
      stageLabel: 'ส่งไม่ผ่าน / รอแก้ไข',
      catchupReason: params.fundGroup === 'OTHER' || isNonFdhChannel ? null : 'fdh_rejected',
      issues,
    };
  }
  if (fdhState === 'accepted') {
    return { stage: 'sent', stageLabel: 'ส่งเคลมแล้ว (FDH)', catchupReason: null, issues };
  }
  if (fdhState === 'no_claim') {
    return { stage: 'cash_or_other', stageLabel: 'ไม่ประสงค์เบิก สปสช.', catchupReason: null, issues };
  }

  if (params.fundGroup === 'OTHER') {
    return { stage: 'cash_or_other', stageLabel: 'ชำระเงิน / สิทธิอื่น', catchupReason: null, issues };
  }

  if (fdhState === 'stuck_his') {
    if (params.fundGroup === 'LGO') {
      return {
        stage: 'sent',
        stageLabel: 'ส่งแล้ว (เบิกผ่าน e-Claim LGO)',
        catchupReason: null,
        issues,
      };
    }
    if (params.fundGroup === 'OFC') {
      if (missingOfcApprove) {
        return {
          stage: 'incomplete',
          stageLabel: 'ขาด Approve Code (OFC)',
          catchupReason: null,
          issues,
        };
      }
      return {
        stage: 'sent',
        stageLabel: 'ส่งแล้ว (เบิกผ่าน CSOP/e-Claim OFC)',
        catchupReason: null,
        issues,
      };
    }
    if (!issues.includes('ค้างสถานะ: บันทึกข้อมูลจาก his (ยังไม่ส่งถึง FDH)')) {
      issues.push('ค้างสถานะ: บันทึกข้อมูลจาก his (ยังไม่ถึงขั้น สปสช.รับข้อมูล)');
    }
    return {
      stage: missingOfcApprove || params.diagCount === 0 || params.chargeCount === 0 || params.income <= 0 ? 'incomplete' : 'ready',
      stageLabel: 'ค้างส่ง (บันทึกจาก HIS)',
      catchupReason: missingOfcApprove ? 'missing_ofc_approve' : 'stuck_his',
      issues,
    };
  }

  // Clinical / Billing completeness errors
  const hasBlockingClinicalIssue =
    !/^\d{13}$/.test(params.cid) ||
    params.diagCount === 0 ||
    params.mainDiagCount === 0 ||
    params.chargeCount === 0 ||
    params.income <= 0 ||
    params.closeStatus === 'E' ||
    (params.missingDrugDidCount || 0) > 0 ||
    Boolean(params.missingExternalCause);

  if (missingOfcApprove) {
    return {
      stage: 'incomplete',
      stageLabel: 'ขาด Approve Code (OFC)',
      catchupReason: null,
      issues,
    };
  }

  if (hasBlockingClinicalIssue) {
    return {
      stage: 'incomplete',
      stageLabel: 'ข้อมูลไม่ครบ / ติด Error',
      catchupReason: isNonFdhChannel ? null : 'missing_clinical',
      issues,
    };
  }

  // OPD UCS/LGO requires close right EP code (OFC checks Approve Code above, SSS does not require NHSO close right)
  if (params.patientType === 'OPD' && (params.fundGroup === 'UCS' || params.fundGroup === 'LGO') && !params.hasCloseCode) {
    return {
      stage: 'pending_close',
      stageLabel: 'รอปิดสิทธิ์ NHSO',
      catchupReason: isNonFdhChannel ? null : 'missing_ep_close',
      issues: [...issues, 'ยังไม่มีรหัสปิดสิทธิ์ (EP)'],
    };
  }

  if (hasBlockingClinicalIssue) {
    return {
      stage: 'incomplete',
      stageLabel: 'ข้อมูลไม่ครบ / ติด Error',
      catchupReason: isNonFdhChannel ? null : 'missing_clinical',
      issues,
    };
  }

  if (params.fundGroup === 'LGO') {
    return {
      stage: 'ready',
      stageLabel: 'พร้อมส่ง e-Claim (LGO)',
      catchupReason: null,
      issues,
    };
  }

  if (params.fundGroup === 'OFC') {
    return {
      stage: 'ready',
      stageLabel: 'พร้อมส่ง CSOP/e-Claim (OFC)',
      catchupReason: null,
      issues,
    };
  }

  return {
    stage: 'ready',
    stageLabel: 'พร้อมส่งเคลม',
    catchupReason: 'ready_to_send',
    issues,
  };
}

export async function getDailyClaimMonitor(options: {
  startDate: string;
  endDate: string;
  fund?: string;
  patientType?: string;
}): Promise<DailyClaimMonitorResponse> {
  await ensureNhsoClosePrivilegeTable();
  const { startDate, endDate } = options;
  const fundFilter = (options.fund || 'ALL').toUpperCase();
  const typeFilter = (options.patientType || 'ALL').toUpperCase();

  let hosConn: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
  let repConn: Awaited<ReturnType<typeof getRepstmConnection>> | null = null;

  try {
    hosConn = await getUTFConnection();
    repConn = await getRepstmConnection();
    // 1. Query OPD visits
    let opdRows: Record<string, unknown>[] = [];
    if (typeFilter === 'ALL' || typeFilter === 'OPD') {
      const [rows] = await hosConn.query(
        `SELECT
           'OPD' AS patient_type,
           o.vn,
           '' AS an,
           o.hn,
           CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, '')) AS patient_name,
           COALESCE(NULLIF(pt.cid, ''), '') AS cid,
           DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
           TIME_FORMAT(o.vsttime, '%H:%i:%s') AS service_time,
           IFNULL(o.pttype, '') AS pttype,
           IFNULL(ptt.name, '') AS pttype_name,
           IFNULL(ptt.hipdata_code, '') AS hipdata_code,
           COALESCE(o.main_dep, '') AS department_code,
           COALESCE(k.department, '') AS department_name,
           COALESCE(v.income, 0) AS income,
           COALESCE(v.rcpt_money, 0) AS paid_money,
           (SELECT COUNT(*) FROM ovstdiag od WHERE od.vn = o.vn) AS diag_count,
           (SELECT COUNT(*) FROM ovstdiag od WHERE od.vn = o.vn AND od.diagtype = '1') AS main_diag_count,
           (SELECT COUNT(*) FROM opitemrece oi WHERE oi.vn = o.vn) AS charge_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM ovstdiag od
             WHERE od.vn = o.vn
               AND (REPLACE(UPPER(od.icd10), '.', '') LIKE 'N185%'
                 OR REPLACE(UPPER(od.icd10), '.', '') LIKE 'Z49%'
                 OR REPLACE(UPPER(od.icd10), '.', '') LIKE 'Z992%')
           ) THEN 1 ELSE 0 END AS has_dialysis_dx,
           CASE WHEN EXISTS (
             SELECT 1 FROM ovstdiag od
             WHERE od.vn = o.vn AND UPPER(od.icd10) REGEXP '^[ST][0-9]{2}'
           ) AND NOT EXISTS (
             SELECT 1 FROM ovstdiag od
             WHERE od.vn = o.vn AND UPPER(od.icd10) REGEXP '^[VWXY][0-9]{2}'
           ) THEN 1 ELSE 0 END AS has_missing_ext_cause,
           (
             SELECT COUNT(*)
             FROM opitemrece oi
             JOIN drugitems di ON di.icode = oi.icode
             LEFT JOIN s_drugitems sdi ON sdi.icode = oi.icode
             WHERE oi.vn = o.vn
               AND COALESCE(NULLIF(TRIM(sdi.did), ''), NULLIF(TRIM(di.did), ''), '') = ''
           ) AS missing_drug_did_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(IFNULL(vp.auth_code, '')) <> ''
           ) OR EXISTS (
             SELECT 1 FROM authenhos ah WHERE ah.vn = o.vn AND TRIM(IFNULL(ah.claim_code, '')) <> ''
           ) THEN 1 ELSE 0 END AS has_auth_code,
           COALESCE(
             (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' AND TRIM(vp.auth_code) NOT REGEXP '^(PP|EP)' LIMIT 1),
             (SELECT TRIM(ah.claim_code) FROM authenhos ah WHERE ah.vn = o.vn AND TRIM(IFNULL(ah.claim_code, '')) <> '' AND TRIM(ah.claim_code) NOT REGEXP '^(PP|EP)' LIMIT 1),
             ''
           ) AS approve_code,
           COALESCE(
             (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' LIMIT 1),
             (SELECT TRIM(ah.claim_code) FROM authenhos ah WHERE ah.vn = o.vn AND TRIM(IFNULL(ah.claim_code, '')) <> '' LIMIT 1),
             ''
           ) AS auth_code,
           CASE WHEN EXISTS (
             SELECT 1 FROM nhso_confirm_privilege ncp WHERE ncp.vn = o.vn AND ncp.nhso_status = 'Y' AND ncp.nhso_authen_code REGEXP '^EP'
           ) OR EXISTS (
             SELECT 1 FROM authenhos ah WHERE ah.vn = o.vn AND ah.claim_code REGEXP '^EP'
           ) OR EXISTS (
             SELECT 1 FROM visit_pttype vp WHERE vp.vn = o.vn AND vp.auth_code REGEXP '^EP'
           ) THEN 1 ELSE 0 END AS has_close_code,
           COALESCE((
             SELECT ncp.nhso_status
             FROM nhso_confirm_privilege ncp
             WHERE ncp.vn = o.vn
             ORDER BY ncp.nhso_confirm_privilege_id DESC
             LIMIT 1
           ), '') AS close_status,
           COALESCE((
             SELECT fcs.fdh_claim_status_response
             FROM fdh_claim_status fcs
             WHERE fcs.vn = o.vn
             ORDER BY fcs.fdh_claim_status_id DESC
             LIMIT 1
           ), '') AS hos_fdh_status,
           COALESCE((
             SELECT fcs.fdh_claim_status_message
             FROM fdh_claim_status fcs
             WHERE fcs.vn = o.vn
             ORDER BY fcs.fdh_claim_status_id DESC
             LIMIT 1
           ), '') AS hos_fdh_message
         FROM ovst o
         LEFT JOIN patient pt ON pt.hn = o.hn
         LEFT JOIN pttype ptt ON ptt.pttype = o.pttype
         LEFT JOIN kskdepartment k ON k.depcode = o.main_dep
         LEFT JOIN vn_stat v ON v.vn = o.vn
         WHERE o.vstdate BETWEEN ? AND ?
           AND IFNULL(o.an, '') = ''
         ORDER BY o.vstdate DESC, o.vsttime DESC`,
        [startDate, endDate]
      );
      opdRows = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    }

    // 2. Query IPD discharges (by dchdate) or active admissions if within range
    let ipdRows: Record<string, unknown>[] = [];
    if (typeFilter === 'ALL' || typeFilter === 'IPD') {
      const [rows] = await hosConn.query(
        `SELECT
           'IPD' AS patient_type,
           COALESCE(i.vn, '') AS vn,
           i.an,
           i.hn,
           CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, '')) AS patient_name,
           COALESCE(NULLIF(pt.cid, ''), '') AS cid,
           DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date,
           TIME_FORMAT(COALESCE(i.dchtime, i.regtime), '%H:%i:%s') AS service_time,
           IFNULL(i.pttype, '') AS pttype,
           IFNULL(ptt.name, '') AS pttype_name,
           IFNULL(ptt.hipdata_code, '') AS hipdata_code,
           COALESCE(i.ward, '') AS department_code,
           COALESCE(w.name, 'ผู้ป่วยใน (IPD)') AS department_name,
           COALESCE(a.income, 0) AS income,
           COALESCE(a.rcpt_money, 0) AS paid_money,
           (SELECT COUNT(*) FROM iptdiag idg WHERE idg.an = i.an) AS diag_count,
           (SELECT COUNT(*) FROM iptdiag idg WHERE idg.an = i.an AND idg.diagtype = '1') AS main_diag_count,
           (SELECT COUNT(*) FROM opitemrece oi WHERE oi.an = i.an) AS charge_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM iptdiag idg
             WHERE idg.an = i.an
               AND (REPLACE(UPPER(idg.icd10), '.', '') LIKE 'N185%'
                 OR REPLACE(UPPER(idg.icd10), '.', '') LIKE 'Z49%'
                 OR REPLACE(UPPER(idg.icd10), '.', '') LIKE 'Z992%')
           ) THEN 1 ELSE 0 END AS has_dialysis_dx,
           CASE WHEN EXISTS (
             SELECT 1 FROM iptdiag idg
             WHERE idg.an = i.an AND UPPER(idg.icd10) REGEXP '^[ST][0-9]{2}'
           ) AND NOT EXISTS (
             SELECT 1 FROM iptdiag idg
             WHERE idg.an = i.an AND UPPER(idg.icd10) REGEXP '^[VWXY][0-9]{2}'
           ) THEN 1 ELSE 0 END AS has_missing_ext_cause,
           (
             SELECT COUNT(*)
             FROM opitemrece oi
             JOIN drugitems di ON di.icode = oi.icode
             LEFT JOIN s_drugitems sdi ON sdi.icode = oi.icode
             WHERE oi.an = i.an
               AND COALESCE(NULLIF(TRIM(sdi.did), ''), NULLIF(TRIM(di.did), ''), '') = ''
           ) AS missing_drug_did_count,
           1 AS has_auth_code,
           COALESCE(
             (SELECT TRIM(ah.claim_code) FROM authenhos ah WHERE ah.vn IN (i.vn, i.an) AND TRIM(IFNULL(ah.claim_code, '')) <> '' LIMIT 1),
             (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = i.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' LIMIT 1),
             ''
           ) AS auth_code,
           1 AS has_close_code,
           'Y' AS close_status,
           COALESCE((
             SELECT fcs.fdh_claim_status_response
             FROM fdh_claim_status fcs
             WHERE fcs.vn IN (i.vn, i.an)
             ORDER BY fcs.fdh_claim_status_id DESC
             LIMIT 1
           ), '') AS hos_fdh_status,
           COALESCE((
             SELECT fcs.fdh_claim_status_message
             FROM fdh_claim_status fcs
             WHERE fcs.vn IN (i.vn, i.an)
             ORDER BY fcs.fdh_claim_status_id DESC
             LIMIT 1
           ), '') AS hos_fdh_message
         FROM ipt i
         LEFT JOIN patient pt ON pt.hn = i.hn
         LEFT JOIN pttype ptt ON ptt.pttype = i.pttype
         LEFT JOIN ward w ON w.ward = i.ward
         LEFT JOIN an_stat a ON a.an = i.an
         WHERE (i.dchdate BETWEEN ? AND ?) OR (i.dchdate IS NULL AND i.regdate BETWEEN ? AND ?)
         ORDER BY COALESCE(i.dchdate, i.regdate) DESC, i.an DESC`,
        [startDate, endDate, startDate, endDate]
      );
      ipdRows = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    }

    const allHosRows = [...opdRows, ...ipdRows];

    const checkDataByVn = new Map<string, Record<string, unknown>>();
    if (typeFilter === 'ALL' || typeFilter === 'OPD') {
      try {
        const checkRows = await getCheckData(undefined, startDate, endDate);
        for (const cr of checkRows) {
          const vnKey = text(cr.vn);
          if (vnKey) checkDataByVn.set(vnKey, cr);
        }
      } catch {
        // Fallback to basic visit fields in classifyEncounterUuc if getCheckData fails
      }
    }

    // 3. Collect VN & AN lists to look up FDH Claim Detail & REP/STM status in repstminv
    const vnList = Array.from(new Set(allHosRows.map((r) => text(r.vn)).filter(Boolean)));
    const anList = Array.from(new Set(allHosRows.map((r) => text(r.an)).filter(Boolean)));

    const fdhDetailMap = new Map<string, { status: string; sentAt: string; rejectNote: string }>();
    const repErrorMap = new Map<string, { code: string; description: string; guide: string }>();

    interface RepSourceAccum {
      repDataPaid: number;
      stmPaid: number;
      importPaid: number;
      sssPaid: number;
      hasDeny: boolean;
      hasAny: boolean;
    }
    const repSourceMap = new Map<string, RepSourceAccum>();
    const touchRepSource = (key: string) => {
      let cur = repSourceMap.get(key);
      if (!cur) {
        cur = { repDataPaid: 0, stmPaid: 0, importPaid: 0, sssPaid: 0, hasDeny: false, hasAny: false };
        repSourceMap.set(key, cur);
      }
      cur.hasAny = true;
      return cur;
    };

    let errorCatalog: Record<string, { type: string; description: string; guide: string }> = {};
    try {
      errorCatalog = loadErrorCatalog();
    } catch {
      errorCatalog = {};
    }

    const buildVisitCondChunks = () => {
      const chunks: Array<{ sql: string; params: string[] }> = [];
      for (const vnChunk of chunkArray(vnList, 1000)) {
        chunks.push({ sql: `vn IN (${vnChunk.map(() => '?').join(',')})`, params: vnChunk });
      }
      for (const anChunk of chunkArray(anList, 1000)) {
        chunks.push({ sql: `an IN (${anChunk.map(() => '?').join(',')})`, params: anChunk });
      }
      return chunks;
    };
    const visitCondChunks = buildVisitCondChunks();

    if (visitCondChunks.length > 0) {
      // 3a. FDH Claim Detail (chunked)
      for (const ch of visitCondChunks) {
        try {
          const [fdhRows] = await repConn.query(
            `SELECT vn, an, claim_status, sent_at, raw_data FROM fdh_claim_detail_row WHERE ${ch.sql} ORDER BY id ASC`,
            ch.params
          );
          if (Array.isArray(fdhRows)) {
            for (const fr of fdhRows as Record<string, unknown>[]) {
              const key = text(fr.an) ? `AN:${text(fr.an)}` : `VN:${text(fr.vn)}`;
              fdhDetailMap.set(key, {
                status: text(fr.claim_status),
                sentAt: text(fr.sent_at),
                rejectNote: extractFdhRejectNote(fr.raw_data),
              });
            }
          }
        } catch {
          // Table might be empty or missing optional columns
        }
      }

      // 3b. e-Claim REP table (`rep_data`) by VN/AN chunks + date-bounded fallback for blank-VN rows (e.g. OPCS/OPLGO)
      const seenRepDataIds = new Set<number>();
      const ingestRepDataRows = (rows: unknown) => {
        if (!Array.isArray(rows)) return;
        for (const er of rows as Record<string, unknown>[]) {
          const rowId = num(er.id);
          if (rowId > 0) {
            if (seenRepDataIds.has(rowId)) continue;
            seenRepDataIds.add(rowId);
          }
          const anVal = text(er.an);
          const vnVal = text(er.vn);
          const hnVal = text(er.hn);
          const sdateVal = text(er.sdate);
          const primaryKey = anVal ? `AN:${anVal}` : vnVal ? `VN:${vnVal}` : '';
          const hnDateKey = !anVal && hnVal && sdateVal ? `HNDATE:${hnVal}|${sdateVal}` : '';
          const keys = [primaryKey, hnDateKey].filter(Boolean);
          if (keys.length === 0) continue;

          const errCode = text(er.errorcode);
          const vcode = text(er.verifycode);
          const incomeAmt = num(er.income);
          const paidAmt = num(er.compensated);
          const isDeny = isTrueDenyErrorCode(errCode, incomeAmt, paidAmt, vcode);

          for (const k of keys) {
            const acc = touchRepSource(k);
            acc.repDataPaid = Math.max(acc.repDataPaid, paidAmt);
            if (isDeny && paidAmt <= 0) acc.hasDeny = true;
          }

          if (errCode && !/^CHECKCODE$/i.test(errCode) && !/^-+$/.test(errCode) && isDeny) {
            const explained = resolveDenyErrorExplanation({
              errorcode: errCode,
              filename: text(er.filename),
              rawData: er.raw_data,
              catalog: errorCatalog,
            });
            for (const k of keys) {
              if (!repErrorMap.has(k)) {
                repErrorMap.set(k, {
                  code: errCode,
                  description: explained.description,
                  guide: explained.guide,
                });
              }
            }
          }
        }
      };

      for (const ch of visitCondChunks) {
        try {
          const [repDataRows] = await repConn.query(
            `SELECT id, vn, an, hn,
                    DATE_FORMAT(COALESCE(admdate, senddate), '%Y-%m-%d') AS sdate,
                    errorcode, verifycode, income, compensated, filename, raw_data
             FROM rep_data
             WHERE ${ch.sql}
             ORDER BY id DESC`,
            ch.params
          );
          ingestRepDataRows(repDataRows);
        } catch {
          // ignore if rep_data unavailable
        }
      }

      try {
        const [repDateRows] = await repConn.query(
          `SELECT id, vn, an, hn,
                  DATE_FORMAT(COALESCE(admdate, senddate), '%Y-%m-%d') AS sdate,
                  errorcode, verifycode, income, compensated, filename, raw_data
           FROM rep_data
           WHERE COALESCE(admdate, senddate) BETWEEN ? AND ?
           ORDER BY id DESC`,
          [`${startDate} 00:00:00`, `${endDate} 23:59:59`]
        );
        ingestRepDataRows(repDateRows);
      } catch {
        // ignore
      }

      // 3c. Active REP/STM statement table (`repstm_statement_data`) by VN/AN chunks + date-bounded fallback
      const seenStmIds = new Set<number>();
      const ingestStatementRows = (rows: unknown) => {
        if (!Array.isArray(rows)) return;
        for (const sr of rows as Record<string, unknown>[]) {
          const rowId = num(sr.id);
          if (rowId > 0) {
            if (seenStmIds.has(rowId)) continue;
            seenStmIds.add(rowId);
          }
          const anVal = text(sr.an);
          const vnVal = text(sr.vn);
          const hnVal = text(sr.hn);
          const sdateVal = text(sr.sdate);
          const primaryKey = anVal ? `AN:${anVal}` : vnVal ? `VN:${vnVal}` : '';
          const hnDateKey = !anVal && hnVal && sdateVal ? `HNDATE:${hnVal}|${sdateVal}` : '';
          const keys = [primaryKey, hnDateKey].filter(Boolean);
          if (keys.length === 0) continue;

          const dataType = text(sr.data_type).toUpperCase();
          const paidAmt = num(sr.paid_amount);
          const claimAmt = num(sr.amount || sr.invoice_amount);
          const errCode = text(sr.errorcode);
          const vcode = text(sr.verifycode);
          const isDeny = Boolean(errCode) && isTrueDenyErrorCode(errCode, claimAmt, paidAmt, vcode);

          for (const k of keys) {
            const acc = touchRepSource(k);
            if (dataType === 'STM') {
              acc.stmPaid += paidAmt;
            } else {
              acc.repDataPaid = Math.max(acc.repDataPaid, paidAmt);
            }
            if (isDeny && paidAmt <= 0) acc.hasDeny = true;
          }

          if (errCode && !/^CHECKCODE$/i.test(errCode) && !/^-+$/.test(errCode) && isDeny) {
            const explained = resolveDenyErrorExplanation({
              errorcode: errCode,
              filename: text(sr.filename),
              rawData: sr.raw_data,
              catalog: errorCatalog,
            });
            for (const k of keys) {
              if (!repErrorMap.has(k)) {
                repErrorMap.set(k, {
                  code: errCode,
                  description: explained.description,
                  guide: explained.guide,
                });
              }
            }
          }
        }
      };

      const activeBatchFilter = `NOT EXISTS (SELECT 1 FROM repstm_import_batch r2 WHERE r2.replaces_batch_id = repstm_statement_data.batch_id)`;
      for (const ch of visitCondChunks) {
        try {
          const [stmRows] = await repConn.query(
            `SELECT id, vn, an, hn,
                    DATE_FORMAT(service_datetime, '%Y-%m-%d') AS sdate,
                    data_type, errorcode, verifycode, amount, invoice_amount, paid_amount, filename, raw_data
             FROM repstm_statement_data
             WHERE (${ch.sql}) AND ${activeBatchFilter}
             ORDER BY id DESC`,
            ch.params
          );
          ingestStatementRows(stmRows);
        } catch {
          // ignore if repstm_statement_data unavailable
        }
      }

      try {
        const [stmDateRows] = await repConn.query(
          `SELECT id, vn, an, hn,
                  DATE_FORMAT(service_datetime, '%Y-%m-%d') AS sdate,
                  data_type, errorcode, verifycode, amount, invoice_amount, paid_amount, filename, raw_data
           FROM repstm_statement_data
           WHERE service_datetime BETWEEN ? AND ? AND ${activeBatchFilter}
           ORDER BY id DESC`,
          [`${startDate} 00:00:00`, `${endDate} 23:59:59`]
        );
        ingestStatementRows(stmDateRows);
      } catch {
        // ignore
      }

      // 3d. Legacy `repstm_import_row` (chunked)
      for (const ch of visitCondChunks) {
        try {
          const [repRows] = await repConn.query(
            `SELECT vn, an, data_type, amount, raw_data FROM repstm_import_row WHERE ${ch.sql} ORDER BY id ASC`,
            ch.params
          );
          if (Array.isArray(repRows)) {
            for (const rr of repRows as Record<string, unknown>[]) {
              const key = text(rr.an) ? `AN:${text(rr.an)}` : `VN:${text(rr.vn)}`;
              const amt = num(rr.amount);
              let rawStr = '';
              try {
                rawStr = typeof rr.raw_data === 'string' ? rr.raw_data : JSON.stringify(rr.raw_data || {});
              } catch {
                rawStr = '';
              }
              const hasErrorFlag = /"error"|ติด\s*C|ปฏิเสธ|DENY/i.test(rawStr);
              const acc = touchRepSource(key);
              acc.importPaid += amt;
              if (hasErrorFlag && amt <= 0) acc.hasDeny = true;
            }
          }
        } catch {
          // ignore
        }
      }

      // 3e. `sss_import_row` for SSS REP (chunked)
      for (const vnChunk of chunkArray(vnList, 1000)) {
        try {
          const [sssRows] = await repConn.query(
            `SELECT vn, status_code, paid_amount, check_code FROM sss_import_row WHERE vn IN (${vnChunk.map(() => '?').join(',')})`,
            vnChunk
          );
          if (Array.isArray(sssRows)) {
            for (const sr of sssRows as Record<string, unknown>[]) {
              const key = `VN:${text(sr.vn)}`;
              const paid = num(sr.paid_amount);
              const status = text(sr.status_code).toUpperCase();
              const hasCheckErr = text(sr.check_code) !== '' && paid <= 0;
              const acc = touchRepSource(key);
              acc.sssPaid = Math.max(acc.sssPaid, paid);
              if (status === 'R' || status === 'C' || hasCheckErr) acc.hasDeny = true;
            }
          }
        } catch {
          // ignore
        }
      }
    }

    const repMap = new Map<string, { status: string; paidAmount: number }>();
    for (const [key, acc] of repSourceMap.entries()) {
      const paidAmount = Math.max(acc.stmPaid, acc.repDataPaid, acc.importPaid, acc.sssPaid);
      const status = paidAmount > 0 ? 'PASS' : acc.hasDeny ? 'REJECT' : acc.hasAny ? 'PASS' : '';
      if (status) {
        repMap.set(key, { status, paidAmount: Math.round(paidAmount * 100) / 100 });
      }
    }

    // 4. Build encounters & aggregate summaries
    const encounters: DailyClaimMonitorEncounter[] = [];

    for (const r of allHosRows) {
      const patientType = text(r.patient_type) === 'IPD' ? 'IPD' : 'OPD';
      const vn = text(r.vn);
      const an = text(r.an);
      const key = an ? `AN:${an}` : `VN:${vn}`;

      const hipdataCode = text(r.hipdata_code);
      const pttype = text(r.pttype);
      const pttypeName = text(r.pttype_name);
      const { fundGroup, fundLabel } = classifyFundGroup(hipdataCode, pttypeName, pttype);

      if (fundFilter !== 'ALL' && fundGroup !== fundFilter) {
        continue;
      }

      const income = num(r.income);
      const paidMoney = num(r.paid_money);
      const claimableAmount = Math.max(0, income - paidMoney);
      const diagCount = num(r.diag_count);
      const mainDiagCount = num(r.main_diag_count);
      const chargeCount = num(r.charge_count);
      const hasCloseCode = yes(r.has_close_code);
      const approveCode = text(r.approve_code);
      const authCode = fundGroup === 'OFC' && approveCode ? approveCode : text(r.auth_code);
      const hasAuthCode = fundGroup === 'OFC' && patientType === 'OPD'
        ? hasApproveCode(approveCode) || hasApproveCode(authCode)
        : yes(r.has_auth_code);
      const missingDrugDidCount = num(r.missing_drug_did_count);
      const closeStatus = text(r.close_status);
      const cid = text(r.cid);

      const fdhDetail = fdhDetailMap.get(key);
      const fdhStatus = text(r.hos_fdh_status) || fdhDetail?.status || '';
      const fdhMessage = text(r.hos_fdh_message);
      const hnVal = text(r.hn);
      const serviceDate = text(r.service_date);
      const hnDateKey = hnVal && serviceDate ? `HNDATE:${hnVal}|${serviceDate}` : '';
      const repInfo = repMap.get(key) || (patientType === 'OPD' && hnDateKey ? repMap.get(hnDateKey) : undefined);
      const repStatus = repInfo?.status || '';
      const repPaidAmount = repInfo?.paidAmount || 0;
      const repErr = repErrorMap.get(key) || (patientType === 'OPD' && hnDateKey ? repErrorMap.get(hnDateKey) : undefined);

      const baseStage = determineMonitorStage({
        fundGroup,
        patientType,
        income,
        cid,
        diagCount,
        mainDiagCount,
        chargeCount,
        hasCloseCode,
        hasAuthCode,
        missingDrugDidCount,
        missingExternalCause: yes(r.has_missing_ext_cause),
        closeStatus,
        fdhStatus,
        fdhMessage,
        repStatus,
      });

      const { uucStatus, uucLabel, uucFundNotes } = classifyEncounterUuc({
        patientType,
        checkRow: patientType === 'OPD' ? checkDataByVn.get(vn) : undefined,
        hipdataCode,
        pttype,
        pttypeName,
        mainDiagCount,
        hasCloseCode,
      });

      let stage = baseStage.stage;
      let stageLabel = baseStage.stageLabel;
      let catchupReason = baseStage.catchupReason;
      let issues = [...baseStage.issues];

      const repErrorCode = repErr?.code || undefined;
      const repErrorDescription = repErr?.description || fdhDetail?.rejectNote || undefined;
      const repErrorGuide = repErr?.guide || undefined;

      if ((stage === 'rep_rejected' || catchupReason === 'fdh_rejected') && repErrorDescription) {
        const line = repErrorCode ? `รหัส ${repErrorCode}: ${repErrorDescription}` : `สาเหตุ: ${repErrorDescription}`;
        if (!issues.includes(line)) {
          issues.push(line);
        }
      }

      if (
        patientType === 'OPD' &&
        fundGroup === 'UCS' &&
        uucStatus === 'UUC1' &&
        fdhMessage.includes('ไม่ประสงค์เบิกสปสช') &&
        stage !== 'rep_passed'
      ) {
        issues = issues.filter((i) => !i.includes('FDH แจ้งไม่ผ่าน: ไม่ประสงค์เบิกสปสช'));
        const uucNote = 'เคยส่งเป็น ไม่ประสงค์เบิกสปสช. (UUC2) — เคสนี้เป็น UUC1 สามารถติ๊กส่งใหม่เป็น UUC1 ได้';
        if (!issues.includes(uucNote)) {
          issues.push(uucNote);
        }
        stage = 'ready';
        stageLabel = 'เคยส่ง UUC2 (ส่งใหม่เป็น UUC1 ได้)';
        catchupReason = 'ready_to_send';
      }

      const departmentName = text(r.department_name) || 'ไม่ระบุจุดบริการ';
      const isDialysis =
        yes(r.has_dialysis_dx) ||
        /ไตเทียม|ล้างไต|ฟอกไต|dialysis|\bhd\b|\bcapd\b/i.test(
          `${departmentName} ${pttypeName} ${uucLabel} ${uucFundNotes.join(' ')}`
        );

      encounters.push({
        patientType,
        vn,
        an,
        hn: text(r.hn),
        patientName: text(r.patient_name) || 'ไม่ระบุชื่อ',
        cid,
        serviceDate: text(r.service_date),
        serviceTime: text(r.service_time),
        pttype: text(r.pttype),
        pttypeName,
        hipdataCode,
        fundGroup,
        fundLabel,
        departmentCode: text(r.department_code),
        departmentName,
        income,
        paidMoney,
        claimableAmount,
        diagCount,
        mainDiagCount,
        chargeCount,
        hasCloseCode,
        hasAuthCode,
        authCode,
        missingDrugDidCount,
        closeStatus,
        fdhStatus,
        fdhMessage,
        repStatus,
        repPaidAmount,
        stage,
        stageLabel,
        catchupReason,
        issues,
        uucStatus,
        uucLabel,
        uucFundNotes,
        ...(repErrorCode ? { repErrorCode } : {}),
        ...(repErrorDescription ? { repErrorDescription } : {}),
        ...(repErrorGuide ? { repErrorGuide } : {}),
        isDialysis,
      });
    }

    // 5. Compute Summary, Fund Breakdown, Department Breakdown, and Daily Trend
    const summary: DailyClaimMonitorSummary = {
      totalCount: encounters.length,
      opdCount: 0,
      ipdCount: 0,
      totalIncome: 0,
      totalClaimable: 0,
      totalRepPaid: 0,
      closedCount: 0,
      pendingCloseCount: 0,
      incompleteCount: 0,
      readyCount: 0,
      sentCount: 0,
      repPassedCount: 0,
      repRejectedCount: 0,
      cashOrOtherCount: 0,
      closeRatePct: 0,
      unsentCount: 0,
      stuckHisCount: 0,
      missingOfcApproveCount: 0,
      catchupReadyCount: 0,
      missingDrugDidCount: 0,
      uuc1Count: 0,
      uuc2Count: 0,
    };

    const fundMap = new Map<string, DailyClaimFundSummary>();
    const deptMap = new Map<string, DailyClaimDepartmentSummary>();
    const trendMap = new Map<string, DailyClaimTrendRow>();

    let opdClaimableTargetCount = 0;

    for (const enc of encounters) {
      if (enc.patientType === 'OPD') summary.opdCount++;
      else summary.ipdCount++;

      if (enc.uucStatus === 'UUC1') summary.uuc1Count++;
      else if (enc.uucStatus === 'UUC2') summary.uuc2Count++;

      summary.totalIncome += enc.income;
      summary.totalClaimable += enc.claimableAmount;
      summary.totalRepPaid += enc.repPaidAmount;

      if (enc.catchupReason) summary.unsentCount++;
      if (enc.catchupReason === 'stuck_his') summary.stuckHisCount++;
      if (enc.fundGroup === 'OFC' && enc.patientType === 'OPD' && !enc.hasAuthCode && enc.stage !== 'rep_passed') {
        summary.missingOfcApproveCount++;
      }
      if (enc.catchupReason === 'ready_to_send' || enc.catchupReason === 'stuck_his') summary.catchupReadyCount++;
      if (enc.missingDrugDidCount > 0 && enc.fundGroup !== 'OTHER') summary.missingDrugDidCount++;

      // Only OPD UCS/WEL and LGO require NHSO EP close-right (OFC uses KTB Approve Code; SSS/OTHER do not require EP close)
      if (enc.patientType === 'OPD' && (enc.fundGroup === 'UCS' || enc.fundGroup === 'LGO')) {
        opdClaimableTargetCount++;
        if (enc.hasCloseCode) summary.closedCount++;
      }

      if (enc.stage === 'incomplete') summary.incompleteCount++;
      else if (enc.stage === 'pending_close') summary.pendingCloseCount++;
      else if (enc.stage === 'ready') summary.readyCount++;
      else if (enc.stage === 'sent') summary.sentCount++;
      else if (enc.stage === 'rep_passed') summary.repPassedCount++;
      else if (enc.stage === 'rep_rejected') summary.repRejectedCount++;
      else if (enc.stage === 'cash_or_other') summary.cashOrOtherCount++;

      // Fund Breakdown
      const fEntry = fundMap.get(enc.fundGroup) || {
        fundGroup: enc.fundGroup,
        fundLabel: enc.fundLabel,
        totalCount: 0,
        totalIncome: 0,
        incompleteCount: 0,
        pendingCloseCount: 0,
        readyCount: 0,
        sentCount: 0,
        repPassedCount: 0,
        repRejectedCount: 0,
        repPaidAmount: 0,
      };
      fEntry.totalCount++;
      fEntry.totalIncome += enc.income;
      fEntry.repPaidAmount += enc.repPaidAmount;
      if (enc.stage === 'incomplete') fEntry.incompleteCount++;
      else if (enc.stage === 'pending_close') fEntry.pendingCloseCount++;
      else if (enc.stage === 'ready') fEntry.readyCount++;
      else if (enc.stage === 'sent') fEntry.sentCount++;
      else if (enc.stage === 'rep_passed') fEntry.repPassedCount++;
      else if (enc.stage === 'rep_rejected') fEntry.repRejectedCount++;
      fundMap.set(enc.fundGroup, fEntry);

      // Department Breakdown
      const deptKey = enc.departmentCode || enc.departmentName;
      const dEntry = deptMap.get(deptKey) || {
        departmentCode: enc.departmentCode,
        departmentName: enc.departmentName,
        totalCount: 0,
        totalIncome: 0,
        incompleteCount: 0,
        pendingCloseCount: 0,
        readyCount: 0,
        sentOrPassedCount: 0,
      };
      dEntry.totalCount++;
      dEntry.totalIncome += enc.income;
      if (enc.stage === 'incomplete') dEntry.incompleteCount++;
      else if (enc.stage === 'pending_close') dEntry.pendingCloseCount++;
      else if (enc.stage === 'ready') dEntry.readyCount++;
      else if (enc.stage === 'sent' || enc.stage === 'rep_passed') dEntry.sentOrPassedCount++;
      deptMap.set(deptKey, dEntry);

      // Daily Trend
      const tEntry = trendMap.get(enc.serviceDate) || {
        date: enc.serviceDate,
        totalCount: 0,
        opdCount: 0,
        ipdCount: 0,
        totalIncome: 0,
        closedCount: 0,
        readyCount: 0,
        sentOrPassedCount: 0,
        incompleteCount: 0,
        repPaidAmount: 0,
      };
      tEntry.totalCount++;
      if (enc.patientType === 'OPD') tEntry.opdCount++;
      else tEntry.ipdCount++;
      tEntry.totalIncome += enc.income;
      tEntry.repPaidAmount += enc.repPaidAmount;
      if (enc.hasCloseCode && enc.patientType === 'OPD' && (enc.fundGroup === 'UCS' || enc.fundGroup === 'LGO')) {
        tEntry.closedCount++;
      }
      if (enc.stage === 'ready') tEntry.readyCount++;
      else if (enc.stage === 'sent' || enc.stage === 'rep_passed') tEntry.sentOrPassedCount++;
      else if (enc.stage === 'incomplete' || enc.stage === 'pending_close') tEntry.incompleteCount++;
      trendMap.set(enc.serviceDate, tEntry);
    }

    summary.closeRatePct =
      opdClaimableTargetCount > 0 ? Math.round((summary.closedCount / opdClaimableTargetCount) * 1000) / 10 : 100;

    const fundOrder = ['UCS', 'OFC', 'SSS', 'LGO', 'OTHER'];
    const fundBreakdown = Array.from(fundMap.values()).sort(
      (a, b) => fundOrder.indexOf(a.fundGroup) - fundOrder.indexOf(b.fundGroup)
    );

    const departmentBreakdown = Array.from(deptMap.values()).sort((a, b) => b.totalCount - a.totalCount);
    const dailyTrend = Array.from(trendMap.values()).sort((a, b) => b.date.localeCompare(a.date));

    return {
      period: { startDate, endDate },
      generatedAt: new Date().toISOString(),
      summary,
      fundBreakdown,
      departmentBreakdown,
      dailyTrend,
      encounters,
    };
  } finally {
    hosConn?.release();
    repConn?.release();
  }
}

export interface VisitQuickFixInput {
  cid?: string;
  primaryDiag?: string;
  authCode?: string;
  closeCode?: string;
  drugDids?: Array<{ icode: string; did: string }>;
}

export interface NormalizedVisitQuickFixInput {
  cid: string;
  primaryDiag: string;
  authCode: string;
  closeCode: string;
  drugDids: Array<{ icode: string; did: string }>;
}

export function validateQuickFixInput(
  input: VisitQuickFixInput
): { ok: true; normalized: NormalizedVisitQuickFixInput } | { ok: false; error: string } {
  const cid = String(input.cid ?? '').trim();
  if (cid && !/^\d{13}$/.test(cid)) {
    return { ok: false, error: 'เลขบัตรประชาชน (CID) ต้องเป็นตัวเลข 13 หลัก' };
  }

  const primaryDiag = String(input.primaryDiag ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (primaryDiag && !/^[A-TV-Z][0-9][0-9A-Z](?:\.?[0-9A-Z]{1,4})?$/.test(primaryDiag)) {
    return { ok: false, error: 'รหัส ICD-10 หลักไม่ถูกต้อง (ตัวอย่าง: J00, E11.9, Z515)' };
  }

  const authCode = String(input.authCode ?? '').trim();
  if (authCode && !/^[A-Za-z0-9-]{4,30}$/.test(authCode)) {
    return { ok: false, error: 'รหัส Approve Code / Authen Code ต้องเป็นตัวอักษรหรือตัวเลข 4-30 ตัวอักษร' };
  }

  const closeCode = String(input.closeCode ?? '').trim().toUpperCase();
  if (closeCode && !/^EP[A-Za-z0-9]{4,30}$/.test(closeCode)) {
    return { ok: false, error: 'รหัสปิดสิทธิ์ (EP) ต้องขึ้นต้นด้วย EP ตามด้วยตัวอักษรหรือตัวเลข 4-30 ตัวอักษร' };
  }

  const rawDrugDids = Array.isArray(input.drugDids) ? input.drugDids : [];
  const drugDids: Array<{ icode: string; did: string }> = [];
  for (const row of rawDrugDids) {
    const icode = String(row?.icode ?? '').trim();
    const did = String(row?.did ?? '').trim();
    if (!did) continue;
    if (!icode) {
      return { ok: false, error: 'ไม่พบรหัสยา (icode) สำหรับบันทึก DID 24 หลัก' };
    }
    if (!/^\d{24}$/.test(did)) {
      return { ok: false, error: `รหัสยา 24 หลัก (DID) ของ ${icode} ไม่ถูกต้อง ต้องเป็นตัวเลข 24 หลัก` };
    }
    drugDids.push({ icode, did });
  }

  return {
    ok: true,
    normalized: { cid, primaryDiag, authCode, closeCode, drugDids },
  };
}

export interface VisitQuickFixContext {
  vn: string;
  an: string;
  hn: string;
  cid: string;
  patientName: string;
  serviceDate: string;
  patientType: 'OPD' | 'IPD';
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  income: number;
  authCode: string;
  hasCloseCode: boolean;
  diagnoses: Array<{ icd10: string; diagtype: string; name: string }>;
  missingDrugs: Array<{
    icode: string;
    name: string;
    suggestedDids?: Array<{ did: string; matchedName: string }>;
  }>;
  suggestedPrimaryDiags: Array<{ code: string; name: string; source: string }>;
  suggestedAuthCodes: Array<{ code: string; source: string; isEp: boolean }>;
  autoFixOpportunities: RepSheetZeroFixOpportunity[];
}

export async function searchIcd10Suggestions(
  query: string,
  limit = 12
): Promise<Array<{ code: string; name: string }>> {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const cap = Math.max(1, Math.min(Number(limit || 12), 20));
  const hosConn = await getUTFConnection();
  try {
    const has = await readHospitalSchema(hosConn, ['icd101']);
    if (!has('icd101', 'code')) return [];
    const like = `%${q}%`;
    const [rows] = await hosConn.query(
      `SELECT code, COALESCE(NULLIF(TRIM(tname), ''), NULLIF(TRIM(name), ''), '') AS diag_name
       FROM icd101
       WHERE UPPER(code) LIKE UPPER(?) OR tname LIKE ? OR name LIKE ?
       ORDER BY CASE WHEN UPPER(code) LIKE UPPER(?) THEN 0 ELSE 1 END, LENGTH(code) ASC, code ASC
       LIMIT ?`,
      [like, like, like, `${q}%`, cap]
    );
    return (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []).map((r) => ({
      code: text(r.code),
      name: text(r.diag_name),
    }));
  } finally {
    hosConn.release();
  }
}

export async function getVisitQuickFixContext(params: {
  vn: string;
  an?: string;
  patientType: 'OPD' | 'IPD';
}): Promise<VisitQuickFixContext> {
  const vn = text(params.vn);
  const an = text(params.an);
  const patientType = params.patientType === 'IPD' ? 'IPD' : 'OPD';
  if (!vn && !an) {
    throw new Error('กรุณาระบุ VN หรือ AN');
  }

  const hosConn = await getUTFConnection();
  try {
    const has = await readHospitalSchema(hosConn, [
      'ovst', 'ipt', 'patient', 'pttype', 'ovstdiag', 'iptdiag', 'icd101',
      'opitemrece', 'drugitems', 's_drugitems', 'visit_pttype', 'authenhos',
      'nhso_confirm_privilege', 'vn_stat', 'an_stat',
    ]);

    let visitRow: Record<string, unknown> = {};
    if (patientType === 'IPD' && an) {
      const [rows] = await hosConn.query(
        `SELECT COALESCE(i.vn, '') AS vn, i.an, i.hn, '' AS main_dep,
                CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, '')) AS patient_name,
                COALESCE(NULLIF(pt.cid, ''), '') AS cid,
                DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date,
                IFNULL(i.pttype, '') AS pttype,
                IFNULL(ptt.name, '') AS pttype_name,
                IFNULL(ptt.hipdata_code, '') AS hipdata_code,
                COALESCE(a.income, 0) AS income,
                COALESCE(
                  (SELECT TRIM(ah.claim_code) FROM authenhos ah WHERE ah.vn IN (i.vn, i.an) AND TRIM(IFNULL(ah.claim_code, '')) <> '' LIMIT 1),
                  (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = i.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' LIMIT 1),
                  ''
                ) AS auth_code,
                1 AS has_close_code
         FROM ipt i
         LEFT JOIN patient pt ON pt.hn = i.hn
         LEFT JOIN pttype ptt ON ptt.pttype = i.pttype
         LEFT JOIN an_stat a ON a.an = i.an
         WHERE i.an = ?
         LIMIT 1`,
        [an]
      );
      visitRow = Array.isArray(rows) && rows[0] ? (rows[0] as Record<string, unknown>) : {};
    } else {
      const [rows] = await hosConn.query(
        `SELECT o.vn, COALESCE(o.an, '') AS an, o.hn, COALESCE(o.main_dep, '') AS main_dep,
                CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, '')) AS patient_name,
                COALESCE(NULLIF(pt.cid, ''), '') AS cid,
                DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
                IFNULL(o.pttype, '') AS pttype,
                IFNULL(ptt.name, '') AS pttype_name,
                IFNULL(ptt.hipdata_code, '') AS hipdata_code,
                COALESCE(v.income, 0) AS income,
                COALESCE(
                  (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' AND TRIM(vp.auth_code) NOT REGEXP '^(PP|EP)' LIMIT 1),
                  (SELECT TRIM(ah.claim_code) FROM authenhos ah WHERE ah.vn = o.vn AND TRIM(IFNULL(ah.claim_code, '')) <> '' AND TRIM(ah.claim_code) NOT REGEXP '^(PP|EP)' LIMIT 1),
                  (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(IFNULL(vp.auth_code, '')) <> '' LIMIT 1),
                  ''
                ) AS auth_code,
                CASE WHEN EXISTS (
                  SELECT 1 FROM nhso_confirm_privilege ncp WHERE ncp.vn = o.vn AND ncp.nhso_status = 'Y' AND ncp.nhso_authen_code REGEXP '^EP'
                ) OR EXISTS (
                  SELECT 1 FROM authenhos ah WHERE ah.vn = o.vn AND ah.claim_code REGEXP '^EP'
                ) OR EXISTS (
                  SELECT 1 FROM visit_pttype vp WHERE vp.vn = o.vn AND vp.auth_code REGEXP '^EP'
                ) THEN 1 ELSE 0 END AS has_close_code
         FROM ovst o
         LEFT JOIN patient pt ON pt.hn = o.hn
         LEFT JOIN pttype ptt ON ptt.pttype = o.pttype
         LEFT JOIN vn_stat v ON v.vn = o.vn
         WHERE o.vn = ?
         LIMIT 1`,
        [vn]
      );
      visitRow = Array.isArray(rows) && rows[0] ? (rows[0] as Record<string, unknown>) : {};
    }

    const hasIcdName = has('icd101', 'code');
    const diagNameSelect = hasIcdName
      ? `, COALESCE(NULLIF(TRIM(ic.tname), ''), NULLIF(TRIM(ic.name), ''), '') AS diag_name`
      : `, '' AS diag_name`;
    const diagNameJoin = hasIcdName ? `LEFT JOIN icd101 ic ON ic.code = d.icd10` : '';

    let diagnoses: Array<{ icd10: string; diagtype: string; name: string }> = [];
    if (patientType === 'IPD' && an && has('iptdiag', 'an', 'icd10')) {
      const [dxRows] = await hosConn.query(
        `SELECT d.icd10, COALESCE(d.diagtype, '') AS diagtype ${diagNameSelect}
         FROM iptdiag d
         ${diagNameJoin}
         WHERE d.an = ?
         ORDER BY d.diagtype ASC, d.iptdiag_id ASC`,
        [an]
      );
      diagnoses = (Array.isArray(dxRows) ? (dxRows as Record<string, unknown>[]) : []).map((d) => ({
        icd10: text(d.icd10),
        diagtype: text(d.diagtype),
        name: text(d.diag_name),
      }));
    } else if (vn && has('ovstdiag', 'vn', 'icd10')) {
      const [dxRows] = await hosConn.query(
        `SELECT d.icd10, COALESCE(d.diagtype, '') AS diagtype ${diagNameSelect}
         FROM ovstdiag d
         ${diagNameJoin}
         WHERE d.vn = ?
         ORDER BY d.diagtype ASC, d.ovst_diag_id ASC`,
        [vn]
      );
      diagnoses = (Array.isArray(dxRows) ? (dxRows as Record<string, unknown>[]) : []).map((d) => ({
        icd10: text(d.icd10),
        diagtype: text(d.diagtype),
        name: text(d.diag_name),
      }));
    }

    const drugWhereCol = patientType === 'IPD' && an ? 'oi.an = ?' : 'oi.vn = ?';
    const drugWhereVal = patientType === 'IPD' && an ? an : vn;
    const missingDrugs: Array<{
      icode: string;
      name: string;
      suggestedDids?: Array<{ did: string; matchedName: string }>;
    }> = [];
    if (drugWhereVal && has('opitemrece', 'icode') && has('drugitems', 'icode', 'did')) {
      const sdiJoin = has('s_drugitems', 'icode', 'did')
        ? `LEFT JOIN s_drugitems sdi ON sdi.icode = di.icode`
        : '';
      const didExpr = has('s_drugitems', 'icode', 'did')
        ? `COALESCE(NULLIF(TRIM(sdi.did), ''), NULLIF(TRIM(di.did), ''), '')`
        : `COALESCE(NULLIF(TRIM(di.did), ''), '')`;
      const hasTmtid = has('drugitems', 'tmtid');
      const hasGenericName = has('drugitems', 'generic_name');
      const [drugRows] = await hosConn.query(
        `SELECT DISTINCT di.icode,
                COALESCE(NULLIF(TRIM(di.name), ''), di.icode) AS drug_name
                ${hasTmtid ? `, COALESCE(TRIM(di.tmtid), '') AS tmtid` : `, '' AS tmtid`}
                ${hasGenericName ? `, COALESCE(TRIM(di.generic_name), '') AS generic_name` : `, '' AS generic_name`}
         FROM opitemrece oi
         JOIN drugitems di ON di.icode = oi.icode
         ${sdiJoin}
         WHERE ${drugWhereCol}
           AND ${didExpr} = ''
         ORDER BY drug_name ASC`,
        [drugWhereVal]
      );
      const rawDrugs = Array.isArray(drugRows) ? (drugRows as Record<string, unknown>[]) : [];
      for (const d of rawDrugs) {
        const icode = text(d.icode);
        const drugName = text(d.drug_name);
        const tmtid = text(d.tmtid);
        const genericName = text(d.generic_name);
        let suggestedDids: Array<{ did: string; matchedName: string }> = [];
        try {
          const conds: string[] = [];
          const qParams: string[] = [icode];
          if (tmtid && hasTmtid) {
            conds.push(`TRIM(COALESCE(di2.tmtid, '')) = ?`);
            qParams.push(tmtid);
          }
          if (genericName && hasGenericName) {
            conds.push(`TRIM(COALESCE(di2.generic_name, '')) = ?`);
            qParams.push(genericName);
          }
          if (conds.length > 0) {
            const [matchRows] = await hosConn.query(
              `SELECT DISTINCT TRIM(di2.did) AS did, COALESCE(NULLIF(TRIM(di2.name), ''), di2.icode) AS matched_name
               FROM drugitems di2
               WHERE di2.icode <> ?
                 AND TRIM(COALESCE(di2.did, '')) REGEXP '^[0-9]{24}$'
                 AND (${conds.join(' OR ')})
               LIMIT 3`,
              qParams
            );
            suggestedDids = (Array.isArray(matchRows) ? (matchRows as Record<string, unknown>[]) : []).map((m) => ({
              did: text(m.did),
              matchedName: text(m.matched_name),
            }));
          }
        } catch {
          suggestedDids = [];
        }
        missingDrugs.push({
          icode,
          name: drugName,
          ...(suggestedDids.length > 0 ? { suggestedDids } : {}),
        });
      }
    }

    const resolvedHn = text(visitRow.hn);
    const resolvedCid = text(visitRow.cid);
    const resolvedDate = text(visitRow.service_date);
    const resolvedMainDep = text(visitRow.main_dep);

    // Build Smart ICD-10 Primary Diag suggestions (from this visit, patient's recent visits, and department's top PDX)
    const suggestedPrimaryMap = new Map<string, { code: string; name: string; source: string }>();
    const addSuggestedDiag = (codeRaw: unknown, nameRaw: unknown, source: string) => {
      const code = text(codeRaw).toUpperCase();
      if (!code || !/^[A-TV-Z][0-9]/i.test(code)) return;
      if (!suggestedPrimaryMap.has(code)) {
        suggestedPrimaryMap.set(code, { code, name: text(nameRaw), source });
      }
    };

    for (const d of diagnoses) {
      if (d.diagtype !== '1') {
        addSuggestedDiag(d.icd10, d.name, 'มีใน Visit นี้');
      }
    }

    if (resolvedHn && has('ovstdiag', 'hn', 'icd10', 'diagtype', 'vstdate')) {
      try {
        const [histRows] = await hosConn.query(
          `SELECT d.icd10 ${diagNameSelect}, COUNT(*) AS cnt
           FROM ovstdiag d
           ${diagNameJoin}
           WHERE d.hn = ?
             AND d.diagtype = '1'
             AND d.vn <> ?
             AND d.vstdate >= DATE_SUB(CURDATE(), INTERVAL 180 DAY)
           GROUP BY d.icd10 ${hasIcdName ? ', diag_name' : ''}
           ORDER BY MAX(d.vstdate) DESC, cnt DESC
           LIMIT 5`,
          [resolvedHn, vn || '']
        );
        for (const hr of (Array.isArray(histRows) ? histRows : []) as Record<string, unknown>[]) {
          addSuggestedDiag(hr.icd10, hr.diag_name, 'ประวัติเดิมผู้ป่วย');
        }
      } catch {
        // ignore optional suggestion error
      }
    }

    if (suggestedPrimaryMap.size < 8 && resolvedMainDep && has('ovst', 'vn', 'main_dep', 'vstdate') && has('ovstdiag', 'vn', 'icd10', 'diagtype')) {
      try {
        const [depRows] = await hosConn.query(
          `SELECT d.icd10 ${diagNameSelect}, COUNT(*) AS cnt
           FROM ovst o
           JOIN ovstdiag d ON d.vn = o.vn
           ${diagNameJoin}
           WHERE o.main_dep = ?
             AND d.diagtype = '1'
             AND o.vstdate >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
           GROUP BY d.icd10 ${hasIcdName ? ', diag_name' : ''}
           ORDER BY cnt DESC
           LIMIT 5`,
          [resolvedMainDep]
        );
        for (const dr of (Array.isArray(depRows) ? depRows : []) as Record<string, unknown>[]) {
          if (suggestedPrimaryMap.size >= 8) break;
          addSuggestedDiag(dr.icd10, dr.diag_name, 'พบบ่อยในแผนก');
        }
      } catch {
        // ignore optional suggestion error
      }
    }

    // Build Approve/Authen/EP suggestions from authenhos & nhso_confirm_privilege
    const suggestedAuthMap = new Map<string, { code: string; source: string; isEp: boolean }>();
    const addSuggestedAuth = (codeRaw: unknown, source: string) => {
      const code = text(codeRaw);
      if (!code) return;
      if (!suggestedAuthMap.has(code)) {
        suggestedAuthMap.set(code, { code, source, isEp: /^EP/i.test(code) });
      }
    };

    if (has('authenhos', 'claim_code')) {
      try {
        const hasPidDate = has('authenhos', 'pid', 'created_date');
        const [authRows] = await hosConn.query(
          hasPidDate && resolvedCid && resolvedDate
            ? `SELECT DISTINCT TRIM(claim_code) AS claim_code,
                      CASE WHEN vn = ? THEN 'Authen ตรง VN นี้' ELSE 'Authen จากเลขบัตร+วันที่เดียวกัน' END AS src
               FROM authenhos
               WHERE (vn = ? OR (pid = ? AND created_date = ?))
                 AND TRIM(IFNULL(claim_code, '')) <> ''
               LIMIT 6`
            : `SELECT DISTINCT TRIM(claim_code) AS claim_code, 'Authen ตรง VN นี้' AS src
               FROM authenhos
               WHERE vn = ? AND TRIM(IFNULL(claim_code, '')) <> ''
               LIMIT 6`,
          hasPidDate && resolvedCid && resolvedDate
            ? [vn, vn, resolvedCid, resolvedDate]
            : [vn]
        );
        for (const ar of (Array.isArray(authRows) ? authRows : []) as Record<string, unknown>[]) {
          addSuggestedAuth(ar.claim_code, text(ar.src) || 'ตาราง authenhos');
        }
      } catch {
        // ignore
      }
    }

    if (vn && has('nhso_confirm_privilege', 'vn', 'nhso_authen_code')) {
      try {
        const [ncpRows] = await hosConn.query(
          `SELECT DISTINCT TRIM(nhso_authen_code) AS code
           FROM nhso_confirm_privilege
           WHERE vn = ? AND TRIM(IFNULL(nhso_authen_code, '')) <> ''
           LIMIT 4`,
          [vn]
        );
        for (const nr of (Array.isArray(ncpRows) ? ncpRows : []) as Record<string, unknown>[]) {
          addSuggestedAuth(nr.code, 'ประวัติปิดสิทธิ์ NHSO');
        }
      } catch {
        // ignore
      }
    }

    let autoFixOpportunities: RepSheetZeroFixOpportunity[] = [];
    if (patientType === 'OPD' && vn) {
      try {
        const detection = await detectRepSheetZeroFix({ vn, an, hn: resolvedHn });
        autoFixOpportunities = detection.opportunities || [];
      } catch {
        autoFixOpportunities = [];
      }
    }

    return {
      vn: text(visitRow.vn) || vn,
      an: text(visitRow.an) || an,
      hn: resolvedHn,
      cid: resolvedCid,
      patientName: text(visitRow.patient_name) || 'ไม่ระบุชื่อ',
      serviceDate: resolvedDate,
      patientType,
      pttype: text(visitRow.pttype),
      pttypeName: text(visitRow.pttype_name),
      hipdataCode: text(visitRow.hipdata_code),
      income: num(visitRow.income),
      authCode: text(visitRow.auth_code),
      hasCloseCode: yes(visitRow.has_close_code),
      diagnoses,
      missingDrugs,
      suggestedPrimaryDiags: Array.from(suggestedPrimaryMap.values()),
      suggestedAuthCodes: Array.from(suggestedAuthMap.values()),
      autoFixOpportunities,
    };
  } finally {
    hosConn.release();
  }
}

export async function applyVisitQuickFix(params: {
  vn: string;
  an?: string;
  hn?: string;
  patientType: 'OPD' | 'IPD';
  runAutoFix?: boolean;
  cid?: string;
  primaryDiag?: string;
  authCode?: string;
  closeCode?: string;
  drugDids?: Array<{ icode: string; did: string }>;
  actorName?: string;
}): Promise<{ actionsApplied: string[] }> {
  const vn = text(params.vn);
  const an = text(params.an);
  const patientType = params.patientType === 'IPD' ? 'IPD' : 'OPD';
  const actorName = text(params.actorName) || 'admin';
  if (!vn && !an) {
    throw new Error('กรุณาระบุ VN หรือ AN');
  }

  const validation = validateQuickFixInput({
    cid: params.cid,
    primaryDiag: params.primaryDiag,
    authCode: params.authCode,
    closeCode: params.closeCode,
    drugDids: params.drugDids,
  });
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const { cid, primaryDiag, authCode, closeCode, drugDids } = validation.normalized;
  const actionsApplied: string[] = [];

  if (params.runAutoFix && (vn || an)) {
    const autoRes = await applyRepSheetZeroFix({ vn, an, fixType: 'ALL', actorName });
    if (autoRes.actionsApplied.length > 0) {
      actionsApplied.push(...autoRes.actionsApplied);
    }
  }

  const hasManualUpdates = Boolean(cid || primaryDiag || authCode || closeCode || drugDids.length > 0);
  if (!hasManualUpdates) {
    return { actionsApplied };
  }

  const hosConn = await getUTFConnection();
  try {
    const has = await readHospitalSchema(hosConn, [
      'ovst', 'ipt', 'patient', 'ovstdiag', 'iptdiag', 'icd101',
      'vn_stat', 'an_stat', 'visit_pttype', 'drugitems', 's_drugitems', 'nhso_confirm_privilege',
    ]);

    let resolvedHn = text(params.hn);
    let vstdate = '';
    let vsttime = '09:00:00';
    let doctor = '900';
    let visitPttype = '';

    if (patientType === 'IPD' && an && has('ipt', 'an')) {
      const [iptRows] = await hosConn.query(
        `SELECT hn, DATE_FORMAT(COALESCE(dchdate, regdate), '%Y-%m-%d') AS sdate, IFNULL(pttype, '') AS pttype FROM ipt WHERE an = ? LIMIT 1`,
        [an]
      );
      const r = Array.isArray(iptRows) ? (iptRows[0] as Record<string, unknown> | undefined) : undefined;
      if (r) {
        resolvedHn = resolvedHn || text(r.hn);
        vstdate = text(r.sdate);
        visitPttype = text(r.pttype);
      }
    } else if (vn && has('ovst', 'vn')) {
      const [ovstRows] = await hosConn.query(
        `SELECT hn, DATE_FORMAT(vstdate, '%Y-%m-%d') AS sdate, TIME_FORMAT(vsttime, '%H:%i:%s') AS stime, IFNULL(doctor, '900') AS doctor, IFNULL(pttype, '') AS pttype FROM ovst WHERE vn = ? LIMIT 1`,
        [vn]
      );
      const r = Array.isArray(ovstRows) ? (ovstRows[0] as Record<string, unknown> | undefined) : undefined;
      if (r) {
        resolvedHn = resolvedHn || text(r.hn);
        vstdate = text(r.sdate);
        vsttime = text(r.stime) || '09:00:00';
        doctor = text(r.doctor) || '900';
        visitPttype = text(r.pttype);
      }
    }

    if (primaryDiag && has('icd101', 'code')) {
      const [icRows] = await hosConn.query(
        `SELECT code FROM icd101 WHERE UPPER(code) = ? OR REPLACE(UPPER(code), '.', '') = ? LIMIT 1`,
        [primaryDiag, primaryDiag.replace(/\./g, '')]
      );
      if (!Array.isArray(icRows) || icRows.length === 0) {
        throw new Error(`ไม่พบรหัสโรค ICD-10 "${primaryDiag}" ในตาราง icd101 ของ HOSxP`);
      }
    }

    await hosConn.beginTransaction();
    try {
      // 1. CID 13 digits
      if (cid) {
        if (!resolvedHn) throw new Error('ไม่พบ HN ของผู้ป่วยสำหรับบันทึกเลขบัตรประชาชน');
        if (has('patient', 'hn', 'cid')) {
          await hosConn.query(`UPDATE patient SET cid = ? WHERE hn = ?`, [cid, resolvedHn]);
          actionsApplied.push(`บันทึกเลขบัตรประชาชน (CID: ${cid}) ในตาราง patient เรียบร้อย`);
        }
      }

      // 2. Primary ICD-10 (PDX)
      if (primaryDiag) {
        if (patientType === 'IPD' && an && has('iptdiag', 'an', 'icd10', 'diagtype')) {
          const [existing] = await hosConn.query(
            `SELECT iptdiag_id, diagtype FROM iptdiag WHERE an = ? AND REPLACE(UPPER(icd10), '.', '') = ? LIMIT 1`,
            [an, primaryDiag.replace(/\./g, '')]
          );
          await hosConn.query(`UPDATE iptdiag SET diagtype = '2' WHERE an = ? AND diagtype = '1'`, [an]);
          const exRow = Array.isArray(existing) ? (existing[0] as Record<string, unknown> | undefined) : undefined;
          if (exRow?.iptdiag_id) {
            await hosConn.query(`UPDATE iptdiag SET diagtype = '1' WHERE iptdiag_id = ?`, [exRow.iptdiag_id]);
          } else {
            const nextId = await getNextHospitalSerial(hosConn, 'iptdiag_id', 'iptdiag', 'iptdiag_id');
            await hosConn.query(
              `INSERT INTO iptdiag (iptdiag_id, an, icd10, diagtype, doctor) VALUES (?, ?, ?, '1', ?)`,
              [nextId, an, primaryDiag, doctor]
            );
          }
          if (has('an_stat', 'an', 'pdx')) {
            await hosConn.query(`UPDATE an_stat SET pdx = ? WHERE an = ?`, [primaryDiag, an]);
          }
          actionsApplied.push(`กำหนดวินิจฉัยหลัก (PDX: ${primaryDiag}) ใน iptdiag/an_stat เรียบร้อย`);
        } else if (vn && has('ovstdiag', 'vn', 'icd10', 'diagtype')) {
          const [existing] = await hosConn.query(
            `SELECT ovst_diag_id, diagtype FROM ovstdiag WHERE vn = ? AND REPLACE(UPPER(icd10), '.', '') = ? LIMIT 1`,
            [vn, primaryDiag.replace(/\./g, '')]
          );
          await hosConn.query(`UPDATE ovstdiag SET diagtype = '2' WHERE vn = ? AND diagtype = '1'`, [vn]);
          const exRow = Array.isArray(existing) ? (existing[0] as Record<string, unknown> | undefined) : undefined;
          if (exRow?.ovst_diag_id) {
            await hosConn.query(`UPDATE ovstdiag SET diagtype = '1' WHERE ovst_diag_id = ?`, [exRow.ovst_diag_id]);
          } else {
            const nextId = await getNextHospitalSerial(hosConn, 'ovst_diag_id', 'ovstdiag', 'ovst_diag_id');
            await hosConn.query(
              `INSERT INTO ovstdiag (ovst_diag_id, vn, hn, vstdate, vsttime, icd10, diagtype, doctor, staff, episode)
               VALUES (?, ?, ?, ?, ?, ?, '1', ?, ?, 1)`,
              [nextId, vn, resolvedHn, vstdate || bangkokDate(), vsttime, primaryDiag, doctor, actorName]
            );
          }
          if (has('vn_stat', 'vn', 'pdx')) {
            await hosConn.query(`UPDATE vn_stat SET pdx = ? WHERE vn = ?`, [primaryDiag, vn]);
          }
          actionsApplied.push(`กำหนดวินิจฉัยหลัก (PDX: ${primaryDiag}) ใน ovstdiag/vn_stat เรียบร้อย`);
        }
      }

      // 3. Approve Code / Authen Code
      if (authCode && vn) {
        let updated = false;
        if (has('visit_pttype', 'vn', 'auth_code')) {
          const [resVp] = await hosConn.query(`UPDATE visit_pttype SET auth_code = ? WHERE vn = ?`, [authCode, vn]);
          if (Number((resVp as { affectedRows?: number })?.affectedRows || 0) > 0) updated = true;
        }
        if (has('ovst', 'vn', 'claim_code')) {
          await hosConn.query(`UPDATE ovst SET claim_code = ? WHERE vn = ?`, [authCode, vn]);
          updated = true;
        }
        if (updated) {
          actionsApplied.push(`บันทึก Approve/Authen Code (${authCode}) เรียบร้อย`);
        }
      }

      // 4. Manual Close Code (EP...)
      if (closeCode && vn) {
        if (has('visit_pttype', 'vn', 'auth_code')) {
          await hosConn.query(
            `UPDATE visit_pttype SET auth_code = ? WHERE vn = ? AND (auth_code IS NULL OR TRIM(auth_code) = '' OR TRIM(auth_code) NOT REGEXP '^EP')`,
            [closeCode, vn]
          );
        }
        if (has('ovst', 'vn', 'claim_code')) {
          await hosConn.query(
            `UPDATE ovst SET claim_code = ? WHERE vn = ? AND (claim_code IS NULL OR TRIM(claim_code) = '')`,
            [closeCode, vn]
          );
        }
        if (has('nhso_confirm_privilege', 'vn', 'nhso_authen_code', 'nhso_status')) {
          const [ncpRows] = await hosConn.query(
            `SELECT 1 FROM nhso_confirm_privilege WHERE vn = ? LIMIT 1`,
            [vn]
          );
          if (Array.isArray(ncpRows) && ncpRows.length > 0) {
            const setCols = ['nhso_authen_code = ?', `nhso_status = 'Y'`];
            if (has('nhso_confirm_privilege', 'update_datetime')) setCols.push('update_datetime = NOW()');
            if (has('nhso_confirm_privilege', 'confirm_datetime')) setCols.push('confirm_datetime = NOW()');
            await hosConn.query(
              `UPDATE nhso_confirm_privilege SET ${setCols.join(', ')} WHERE vn = ?`,
              [closeCode, vn]
            );
          } else {
            const cols = ['vn', 'nhso_authen_code', 'nhso_status'];
            const vals = ['?', '?', `'Y'`];
            const insParams: Array<string | null> = [vn, closeCode];
            if (has('nhso_confirm_privilege', 'confirm_datetime')) {
              cols.push('confirm_datetime');
              vals.push('NOW()');
            }
            if (has('nhso_confirm_privilege', 'request_datetime')) {
              cols.push('request_datetime');
              vals.push('NOW()');
            }
            if (has('nhso_confirm_privilege', 'update_datetime')) {
              cols.push('update_datetime');
              vals.push('NOW()');
            }
            if (has('nhso_confirm_privilege', 'pttype')) {
              cols.push('pttype');
              vals.push('?');
              insParams.push(visitPttype || null);
            }
            await hosConn.query(
              `INSERT INTO nhso_confirm_privilege (${cols.join(', ')}) VALUES (${vals.join(', ')})`,
              insParams
            );
          }
        }
        actionsApplied.push(`บันทึกรหัสปิดสิทธิ์ (${closeCode}) เรียบร้อย`);
      }

      // 5. 24-digit Drug DID
      if (drugDids.length > 0) {
        let didUpdated = 0;
        for (const d of drugDids) {
          if (has('drugitems', 'icode', 'did')) {
            await hosConn.query(`UPDATE drugitems SET did = ? WHERE icode = ?`, [d.did, d.icode]);
            didUpdated += 1;
          }
          if (has('s_drugitems', 'icode', 'did')) {
            await hosConn.query(`UPDATE s_drugitems SET did = ? WHERE icode = ?`, [d.did, d.icode]);
          }
        }
        if (didUpdated > 0) {
          actionsApplied.push(`บันทึกรหัสยา 24 หลัก (DID) จำนวน ${didUpdated} รายการเรียบร้อย`);
        }
      }

      await hosConn.commit();
      return { actionsApplied };
    } catch (err) {
      await hosConn.rollback();
      throw err;
    }
  } finally {
    hosConn.release();
  }
}
