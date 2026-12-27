import { bangkokDate } from '../src/utils/dateUtils.js';
import type { PoolConnection } from 'mysql2/promise';
import { getRepstmConnection, getUTFConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import {
  getClaimDocChecklistForFund,
  getOfficialDebtorAccountName,
  type ClaimDocRequirement,
} from './nonNhsoFundCatalog.js';
import { RECEIVABLE_RIGHT_MAPPINGS } from './receivableMapping.js';
import { listVisitAttachments, type SettlementAttachmentRecord } from './settlementAttachmentService.js';
import { readHospitalIdentity } from './siteProfile.js';
import { readVisitClinical, readVisitItems } from './visitDetails.js';

export type RvpBenefitType = 'INITIAL_30K' | 'EXCESS_FAULT' | 'DEAD_OR_DISABILITY' | 'OTHER';
export type RvpClaimStatus = 'DRAFT' | 'SUBMITTED' | 'PARTIAL_SETTLED' | 'SETTLED' | 'CANCELLED';

export interface RvpClaimRequestRecord {
  id: number;
  claim_doc_no: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  vstdate: string | null;
  dchdate: string | null;
  pttype: string | null;
  pttype_name: string | null;
  debtor_account_code: string | null;
  debtor_account_name: string | null;
  accident_date: string | null;
  accident_place: string | null;
  vehicle_plate: string | null;
  policy_no: string | null;
  insurance_company: string | null;
  rvp_claim_ref: string | null;
  claim_benefit_type: RvpBenefitType;
  total_hospital_charge: number;
  paid_by_patient: number;
  requested_amount: number;
  approved_amount: number | null;
  settled_amount: number;
  settlement_batch_id: number | null;
  settlement_no: string | null;
  status: RvpClaimStatus;
  pdx: string | null;
  pdx_name: string | null;
  clinical_summary: string | null;
  note: string | null;
  created_by: string;
  updated_by: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  doc_count?: number;
  doc_types?: string[];
}

export interface RvpClaimSavePayload {
  patient_type: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
  hn: string;
  cid?: string | null;
  patient_name: string;
  vstdate?: string | null;
  dchdate?: string | null;
  pttype?: string | null;
  pttype_name?: string | null;
  debtor_account_code?: string | null;
  debtor_account_name?: string | null;
  accident_date?: string | null;
  accident_place?: string | null;
  vehicle_plate?: string | null;
  policy_no?: string | null;
  insurance_company?: string | null;
  rvp_claim_ref?: string | null;
  claim_benefit_type?: RvpBenefitType | string;
  total_hospital_charge?: number;
  paid_by_patient?: number;
  requested_amount: number;
  approved_amount?: number | null;
  pdx?: string | null;
  pdx_name?: string | null;
  clinical_summary?: string | null;
  note?: string | null;
  status?: 'DRAFT' | 'SUBMITTED' | 'CANCELLED' | string;
}

export interface RvpClaimIncomeGroup {
  income_name: string;
  item_count: number;
  amount: number;
  discount: number;
  net_amount: number;
}

export interface RvpClaimVisitItem {
  item_name: string;
  income_name: string;
  qty: number;
  unit_price: number;
  sum_price: number;
  discount: number;
  item_type: string;
}

export interface RvpClaimVisitContext {
  hospital: {
    hospital_code: string;
    hospital_name: string;
  };
  visit: {
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    hn: string;
    cid: string | null;
    patient_name: string;
    sex: string | null;
    age_y: number | null;
    birthday: string | null;
    address_text: string | null;
    phone: string | null;
    vstdate: string | null;
    vsttime: string | null;
    dchdate: string | null;
    pttype: string | null;
    pttype_name: string | null;
    debtor_account_code: string | null;
    debtor_account_name: string | null;
    pdx: string | null;
    pdx_name: string | null;
    total_hospital_charge: number;
    paid_by_patient: number;
    net_debt: number;
  };
  clinical: {
    cc: string | null;
    hpi: string | null;
    diagnoses: Array<{ code: string; name: string; type: string; category: string }>;
    procedures: Array<{ code: string; name: string; category: string }>;
    warnings: string[];
  };
  income_groups: RvpClaimIncomeGroup[];
  items: RvpClaimVisitItem[];
  existing_claim: RvpClaimRequestRecord | null;
  attachments: SettlementAttachmentRecord[];
  doc_checklist: ClaimDocRequirement[];
  settlement_summary: {
    settled_amount: number;
    settlement_batch_id: number | null;
    settlement_no: string | null;
  };
}

export interface RvpClaimVisitRef {
  patient_type: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
}

export type RvpClaimDependencies = {
  getRepstmConnection: typeof getRepstmConnection;
  getHosxpConnection: typeof getUTFConnection;
  ensureTables: typeof ensureRepstmTables;
  listAttachments: typeof listVisitAttachments;
};

const defaultDependencies: RvpClaimDependencies = {
  getRepstmConnection,
  getHosxpConnection: getUTFConnection,
  ensureTables: ensureRepstmTables,
  listAttachments: listVisitAttachments,
};

const roundMoney = (val: unknown): number => {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

const normalizeOptionalText = (value: unknown, maxLen: number): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
};

const normalizeDateStr = (value: unknown, fieldLabel?: string): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(`รูปแบบวันที่${fieldLabel ? ` (${fieldLabel})` : ''} ไม่ถูกต้อง`);
    }
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(value).trim();
  if (!str) return null;
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) {
    throw new Error(`รูปแบบวันที่${fieldLabel ? ` (${fieldLabel})` : ''} ต้องเป็น YYYY-MM-DD`);
  }
  return match[1];
};

const normalizeDateTimeStr = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return String(value);
};

const BENEFIT_TYPES = new Set<RvpBenefitType>([
  'INITIAL_30K',
  'EXCESS_FAULT',
  'DEAD_OR_DISABILITY',
  'OTHER',
]);

const EDITABLE_STATUSES = new Set<'DRAFT' | 'SUBMITTED' | 'CANCELLED'>([
  'DRAFT',
  'SUBMITTED',
  'CANCELLED',
]);

export function validateRvpClaimPayload(input: RvpClaimSavePayload) {
  const patientType = String(input?.patient_type || '').trim().toUpperCase();
  if (patientType !== 'OPD' && patientType !== 'IPD') {
    throw new Error('ระบุประเภทผู้ป่วยไม่ถูกต้อง (ต้องเป็น OPD หรือ IPD)');
  }

  const vn = normalizeOptionalText(input?.vn, 32);
  const an = normalizeOptionalText(input?.an, 32);
  if (patientType === 'OPD' && !vn) {
    throw new Error('ผู้ป่วยนอก (OPD) ต้องระบุ VN');
  }
  if (patientType === 'IPD' && !an) {
    throw new Error('ผู้ป่วยใน (IPD) ต้องระบุ AN');
  }

  const hn = normalizeOptionalText(input?.hn, 32);
  if (!hn) {
    throw new Error('กรุณาระบุ HN ของผู้ป่วย');
  }

  const patientName = normalizeOptionalText(input?.patient_name, 255);
  if (!patientName) {
    throw new Error('กรุณาระบุชื่อ-สกุลผู้ป่วย');
  }

  const benefitRaw = String(input?.claim_benefit_type || 'INITIAL_30K').trim().toUpperCase();
  if (!BENEFIT_TYPES.has(benefitRaw as RvpBenefitType)) {
    throw new Error('ประเภทวงเงิน พ.ร.บ. ไม่ถูกต้อง');
  }
  const claimBenefitType = benefitRaw as RvpBenefitType;

  const statusRaw = String(input?.status || 'DRAFT').trim().toUpperCase();
  if (!EDITABLE_STATUSES.has(statusRaw as 'DRAFT' | 'SUBMITTED' | 'CANCELLED')) {
    throw new Error('สถานะเอกสารคำขอเบิก พ.ร.บ. ไม่ถูกต้อง');
  }
  const status = statusRaw as 'DRAFT' | 'SUBMITTED' | 'CANCELLED';

  const totalHospitalCharge = roundMoney(input?.total_hospital_charge ?? 0);
  const paidByPatient = roundMoney(input?.paid_by_patient ?? 0);
  const requestedAmount = roundMoney(input?.requested_amount ?? 0);
  const approvedAmount =
    input?.approved_amount !== null && input?.approved_amount !== undefined && String(input.approved_amount).trim() !== ''
      ? roundMoney(input.approved_amount)
      : null;

  if (totalHospitalCharge < 0 || paidByPatient < 0 || requestedAmount < 0) {
    throw new Error('จำนวนเงินต้องไม่ติดลบ');
  }
  if (approvedAmount !== null && approvedAmount < 0) {
    throw new Error('ยอดเงินอนุมัติต้องไม่ติดลบ');
  }
  if (status === 'SUBMITTED' && requestedAmount <= 0) {
    throw new Error('กรณีบันทึกเพื่อส่งเบิกจริง ยอดเงินขอเบิก พ.ร.บ. ต้องมากกว่า 0 บาท');
  }

  const pttype = normalizeOptionalText(input?.pttype, 16);
  const mappedRight = pttype ? RECEIVABLE_RIGHT_MAPPINGS.find((m) => m.hosxp_code === pttype) : undefined;
  const fallbackDebtorCode =
    (patientType === 'IPD' ? mappedRight?.debtor_ipd : mappedRight?.debtor_opd) ||
    mappedRight?.debtor_opd ||
    mappedRight?.debtor_ipd ||
    null;
  const debtorCode = normalizeOptionalText(input?.debtor_account_code, 32) || fallbackDebtorCode;
  const debtorName =
    normalizeOptionalText(input?.debtor_account_name, 255) ||
    (debtorCode ? getOfficialDebtorAccountName(debtorCode) : null);

  return {
    patient_type: patientType as 'OPD' | 'IPD',
    vn,
    an,
    hn,
    cid: normalizeOptionalText(input?.cid, 32),
    patient_name: patientName,
    vstdate: normalizeDateStr(input?.vstdate, 'วันที่รับบริการ'),
    dchdate: normalizeDateStr(input?.dchdate, 'วันที่จำหน่าย'),
    pttype,
    pttype_name: normalizeOptionalText(input?.pttype_name, 255) || mappedRight?.hosxp_name || null,
    debtor_account_code: debtorCode,
    debtor_account_name: debtorName,
    accident_date: normalizeDateStr(input?.accident_date, 'วันที่เกิดเหตุ'),
    accident_place: normalizeOptionalText(input?.accident_place, 255),
    vehicle_plate: normalizeOptionalText(input?.vehicle_plate, 64),
    policy_no: normalizeOptionalText(input?.policy_no, 100),
    insurance_company: normalizeOptionalText(input?.insurance_company, 255),
    rvp_claim_ref: normalizeOptionalText(input?.rvp_claim_ref, 120),
    claim_benefit_type: claimBenefitType,
    total_hospital_charge: totalHospitalCharge,
    paid_by_patient: paidByPatient,
    requested_amount: requestedAmount,
    approved_amount: approvedAmount,
    pdx: normalizeOptionalText(input?.pdx, 32),
    pdx_name: normalizeOptionalText(input?.pdx_name, 500),
    clinical_summary: normalizeOptionalText(input?.clinical_summary, 4000),
    note: normalizeOptionalText(input?.note, 4000),
    status,
  };
}

const mapRvpClaimRow = (row: Record<string, unknown>): RvpClaimRequestRecord => ({
  id: Number(row.id),
  claim_doc_no: String(row.claim_doc_no || ''),
  patient_type: String(row.patient_type || 'OPD').toUpperCase() === 'IPD' ? 'IPD' : 'OPD',
  vn: row.vn ? String(row.vn) : null,
  an: row.an ? String(row.an) : null,
  hn: String(row.hn || ''),
  cid: row.cid ? String(row.cid) : null,
  patient_name: String(row.patient_name || ''),
  vstdate: normalizeDateStr(row.vstdate),
  dchdate: normalizeDateStr(row.dchdate),
  pttype: row.pttype ? String(row.pttype) : null,
  pttype_name: row.pttype_name ? String(row.pttype_name) : null,
  debtor_account_code: row.debtor_account_code ? String(row.debtor_account_code) : null,
  debtor_account_name: row.debtor_account_name ? String(row.debtor_account_name) : null,
  accident_date: normalizeDateStr(row.accident_date),
  accident_place: row.accident_place ? String(row.accident_place) : null,
  vehicle_plate: row.vehicle_plate ? String(row.vehicle_plate) : null,
  policy_no: row.policy_no ? String(row.policy_no) : null,
  insurance_company: row.insurance_company ? String(row.insurance_company) : null,
  rvp_claim_ref: row.rvp_claim_ref ? String(row.rvp_claim_ref) : null,
  claim_benefit_type: (String(row.claim_benefit_type || 'INITIAL_30K') as RvpBenefitType),
  total_hospital_charge: roundMoney(row.total_hospital_charge),
  paid_by_patient: roundMoney(row.paid_by_patient),
  requested_amount: roundMoney(row.requested_amount),
  approved_amount:
    row.approved_amount !== null && row.approved_amount !== undefined
      ? roundMoney(row.approved_amount)
      : null,
  settled_amount: roundMoney(row.settled_amount),
  settlement_batch_id:
    row.settlement_batch_id !== null && row.settlement_batch_id !== undefined
      ? Number(row.settlement_batch_id)
      : null,
  settlement_no: row.settlement_no ? String(row.settlement_no) : null,
  status: String(row.status || 'DRAFT') as RvpClaimStatus,
  pdx: row.pdx ? String(row.pdx) : null,
  pdx_name: row.pdx_name ? String(row.pdx_name) : null,
  clinical_summary: row.clinical_summary ? String(row.clinical_summary) : null,
  note: row.note ? String(row.note) : null,
  created_by: String(row.created_by || ''),
  updated_by: row.updated_by ? String(row.updated_by) : null,
  submitted_at: normalizeDateTimeStr(row.submitted_at),
  created_at: normalizeDateTimeStr(row.created_at) || '',
  updated_at: normalizeDateTimeStr(row.updated_at) || '',
});

const generateRvpClaimDocNo = async (
  connection: PoolConnection,
  refDateStr?: string | null
): Promise<string> => {
  const cleanDate = refDateStr && /^\d{4}-\d{2}/.test(refDateStr) ? refDateStr : bangkokDate();
  const ym = cleanDate.slice(0, 7).replace('-', '');
  const prefix = `RVP-${ym}-`;
  const [rows] = await connection.query<any[]>(
    `SELECT claim_doc_no
     FROM receivable_rvp_claim_request
     WHERE claim_doc_no LIKE ?
     ORDER BY claim_doc_no DESC
     LIMIT 1`,
    [`${prefix}%`]
  );
  let nextSeq = 1;
  if (rows && rows.length > 0 && rows[0].claim_doc_no) {
    const lastNo = String(rows[0].claim_doc_no);
    const tail = lastNo.slice(prefix.length);
    const parsed = Number.parseInt(tail, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      nextSeq = parsed + 1;
    }
  }
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
};

const readActiveSettlementForVisit = async (
  connection: PoolConnection,
  visit: RvpClaimVisitRef
): Promise<{
  settled_amount: number;
  settlement_batch_id: number | null;
  settlement_no: string | null;
}> => {
  const patientType = String(visit.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
  const col = patientType === 'IPD' ? 'i.an' : 'i.vn';
  const idVal = patientType === 'IPD' ? String(visit.an || '').trim() : String(visit.vn || '').trim();
  if (!idVal) {
    return { settled_amount: 0, settlement_batch_id: null, settlement_no: null };
  }

  const [rows] = await connection.query<any[]>(
    `SELECT
       COALESCE(SUM(i.paid_amount), 0) AS settled_amount,
       MAX(b.id) AS latest_batch_id
     FROM receivable_settlement_item i
     INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
     WHERE i.patient_type = ?
       AND ${col} = ?
       AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'`,
    [patientType, idVal]
  );

  const settledAmount = roundMoney(rows?.[0]?.settled_amount ?? 0);
  const latestBatchId =
    rows?.[0]?.latest_batch_id !== null && rows?.[0]?.latest_batch_id !== undefined
      ? Number(rows[0].latest_batch_id)
      : null;

  let settlementNo: string | null = null;
  if (latestBatchId) {
    const [batchRows] = await connection.query<any[]>(
      `SELECT settlement_no FROM receivable_settlement_batch WHERE id = ? LIMIT 1`,
      [latestBatchId]
    );
    settlementNo = batchRows?.[0]?.settlement_no ? String(batchRows[0].settlement_no) : null;
  }

  return {
    settled_amount: settledAmount,
    settlement_batch_id: settledAmount > 0 ? latestBatchId : null,
    settlement_no: settledAmount > 0 ? settlementNo : null,
  };
};

export async function syncRvpClaimSettlementLink(
  connection: PoolConnection,
  visits: RvpClaimVisitRef[]
): Promise<void> {
  if (!Array.isArray(visits) || visits.length === 0) return;

  const seen = new Set<string>();
  for (const rawVisit of visits) {
    const patientType = String(rawVisit?.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
    const vn = rawVisit?.vn ? String(rawVisit.vn).trim() : null;
    const an = rawVisit?.an ? String(rawVisit.an).trim() : null;
    const idVal = patientType === 'IPD' ? an : vn;
    if (!idVal) continue;

    const dedupeKey = `${patientType}:${idVal}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const settlement = await readActiveSettlementForVisit(connection, { patient_type: patientType, vn, an });
    const col = patientType === 'IPD' ? 'an' : 'vn';
    const [claimRows] = await connection.query<any[]>(
      `SELECT id, requested_amount, status
       FROM receivable_rvp_claim_request
       WHERE patient_type = ? AND ${col} = ? AND status != 'CANCELLED'`,
      [patientType, idVal]
    );

    for (const claimRow of claimRows || []) {
      const requestedAmount = roundMoney(claimRow.requested_amount);
      const currentStatus = String(claimRow.status || 'DRAFT') as RvpClaimStatus;
      let nextStatus: RvpClaimStatus = currentStatus;

      if (settlement.settled_amount > 0) {
        if (requestedAmount > 0 && settlement.settled_amount >= requestedAmount - 0.01) {
          nextStatus = 'SETTLED';
        } else {
          nextStatus = 'PARTIAL_SETTLED';
        }
      } else if (currentStatus === 'SETTLED' || currentStatus === 'PARTIAL_SETTLED') {
        nextStatus = 'SUBMITTED';
      }

      await connection.query(
        `UPDATE receivable_rvp_claim_request
         SET settled_amount = ?,
             settlement_batch_id = ?,
             settlement_no = ?,
             status = ?
         WHERE id = ?`,
        [
          settlement.settled_amount,
          settlement.settlement_batch_id,
          settlement.settlement_no,
          nextStatus,
          Number(claimRow.id),
        ]
      );
    }
  }
}

export async function getRvpClaimVisitContext(
  params: { patient_type: 'OPD' | 'IPD'; vn?: string | null; an?: string | null },
  dependencies: Partial<RvpClaimDependencies> = {}
): Promise<RvpClaimVisitContext> {
  const deps = { ...defaultDependencies, ...dependencies };
  const patientType = String(params?.patient_type || '').trim().toUpperCase();
  if (patientType !== 'OPD' && patientType !== 'IPD') {
    throw new Error('ระบุประเภทผู้ป่วยไม่ถูกต้อง (ต้องเป็น OPD หรือ IPD)');
  }
  const vn = normalizeOptionalText(params?.vn, 32);
  const an = normalizeOptionalText(params?.an, 32);
  if (patientType === 'OPD' && !vn) {
    throw new Error('กรุณาระบุ VN สำหรับผู้ป่วยนอก');
  }
  if (patientType === 'IPD' && !an) {
    throw new Error('กรุณาระบุ AN สำหรับผู้ป่วยใน');
  }

  const hosxpConn = await deps.getHosxpConnection();
  const repstmConn = await deps.getRepstmConnection();

  try {
    await deps.ensureTables();
    const hospital = await readHospitalIdentity(hosxpConn);

    let headerRow: Record<string, unknown> | null = null;
    if (patientType === 'OPD') {
      const [rows] = await hosxpConn.query<any[]>(
        `SELECT
           o.vn,
           NULL AS an,
           o.hn,
           p.cid,
           CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
           p.sex,
           p.birthday,
           p.hometel,
           p.mobile_phone_number,
           CONCAT_WS(' ',
             NULLIF(TRIM(p.addrpart), ''),
             IF(TRIM(COALESCE(p.moopart, '')) != '', CONCAT('หมู่ ', TRIM(p.moopart)), NULL),
             NULLIF(TRIM(t.full_name), '')
           ) AS address_text,
           o.vstdate,
           o.vsttime,
           NULL AS dchdate,
           o.pttype,
           pt.name AS pttype_name,
           vs.age_y,
           vs.pdx,
           icd.name AS pdx_name,
           COALESCE(vs.income, 0) AS total_charge,
           COALESCE(vs.paid_money, 0) AS paid_money
         FROM ovst o
         INNER JOIN patient p ON p.hn = o.hn
         LEFT JOIN thaiaddress t ON t.addressid = CONCAT(COALESCE(p.chwpart, ''), COALESCE(p.amppart, ''), COALESCE(p.tmbpart, ''))
         LEFT JOIN pttype pt ON pt.pttype = o.pttype
         LEFT JOIN vn_stat vs ON vs.vn = o.vn
         LEFT JOIN icd101 icd ON icd.code = vs.pdx
         WHERE o.vn = ?
         LIMIT 1`,
        [vn]
      );
      headerRow = rows?.[0] || null;
    } else {
      const [rows] = await hosxpConn.query<any[]>(
        `SELECT
           i.vn,
           i.an,
           i.hn,
           p.cid,
           CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
           p.sex,
           p.birthday,
           p.hometel,
           p.mobile_phone_number,
           CONCAT_WS(' ',
             NULLIF(TRIM(p.addrpart), ''),
             IF(TRIM(COALESCE(p.moopart, '')) != '', CONCAT('หมู่ ', TRIM(p.moopart)), NULL),
             NULLIF(TRIM(t.full_name), '')
           ) AS address_text,
           i.regdate AS vstdate,
           i.regtime AS vsttime,
           i.dchdate,
           i.pttype,
           pt.name AS pttype_name,
           ans.age_y,
           ans.pdx,
           icd.name AS pdx_name,
           COALESCE(ans.income, 0) AS total_charge,
           COALESCE(ans.paid_money, 0) AS paid_money
         FROM ipt i
         INNER JOIN patient p ON p.hn = i.hn
         LEFT JOIN thaiaddress t ON t.addressid = CONCAT(COALESCE(p.chwpart, ''), COALESCE(p.amppart, ''), COALESCE(p.tmbpart, ''))
         LEFT JOIN pttype pt ON pt.pttype = i.pttype
         LEFT JOIN an_stat ans ON ans.an = i.an
         LEFT JOIN icd101 icd ON icd.code = ans.pdx
         WHERE i.an = ?
         LIMIT 1`,
        [an]
      );
      headerRow = rows?.[0] || null;
    }

    if (!headerRow) {
      throw new Error(`ไม่พบข้อมูลการมารับบริการใน HOSxP (${patientType} ${patientType === 'IPD' ? an : vn})`);
    }

    const resolvedVn = headerRow.vn ? String(headerRow.vn) : vn || '';
    const resolvedAn = headerRow.an ? String(headerRow.an) : an || undefined;

    const [rawItems, clinical, existingRows, attachments, settlementSummary] = await Promise.all([
      readVisitItems(hosxpConn, resolvedVn, resolvedAn),
      readVisitClinical(hosxpConn, resolvedVn, resolvedAn),
      repstmConn.query<any[]>(
        `SELECT *
         FROM receivable_rvp_claim_request
         WHERE patient_type = ? AND ${patientType === 'IPD' ? 'an' : 'vn'} = ? AND status != 'CANCELLED'
         ORDER BY id DESC
         LIMIT 1`,
        [patientType, patientType === 'IPD' ? an : vn]
      ),
      deps.listAttachments({ patientType, vn: resolvedVn || null, an: resolvedAn || null }),
      readActiveSettlementForVisit(repstmConn, {
        patient_type: patientType,
        vn: resolvedVn || null,
        an: resolvedAn || null,
      }),
    ]);

    const items: RvpClaimVisitItem[] = rawItems.map((item) => ({
      item_name: String(item.item_name || item.icode || '-'),
      income_name: String(item.income_name || 'ค่ารักษาพยาบาลอื่นๆ'),
      qty: Number(item.qty ?? 0),
      unit_price: roundMoney(item.unitPrice ?? item.unitprice ?? 0),
      sum_price: roundMoney(item.price ?? item.sum_price ?? 0),
      discount: roundMoney(item.discount ?? 0),
      item_type: String(item.item_type || ''),
    }));

    const incomeGroupMap = new Map<string, RvpClaimIncomeGroup>();
    for (const item of items) {
      const groupName = item.income_name || 'ค่ารักษาพยาบาลอื่นๆ';
      const prev = incomeGroupMap.get(groupName) || {
        income_name: groupName,
        item_count: 0,
        amount: 0,
        discount: 0,
        net_amount: 0,
      };
      prev.item_count += 1;
      prev.amount = roundMoney(prev.amount + item.sum_price);
      prev.discount = roundMoney(prev.discount + item.discount);
      prev.net_amount = roundMoney(prev.amount - prev.discount);
      incomeGroupMap.set(groupName, prev);
    }

    const itemsSum = roundMoney(items.reduce((acc, it) => acc + (it.sum_price - it.discount), 0));
    const statCharge = roundMoney(headerRow.total_charge);
    const totalHospitalCharge = statCharge > 0 ? statCharge : itemsSum;
    const paidByPatient = roundMoney(headerRow.paid_money);
    const netDebt = roundMoney(Math.max(0, totalHospitalCharge - paidByPatient));

    const pttype = headerRow.pttype ? String(headerRow.pttype) : null;
    const mappedRight = pttype ? RECEIVABLE_RIGHT_MAPPINGS.find((m) => m.hosxp_code === pttype) : undefined;
    const debtorCode =
      (patientType === 'IPD' ? mappedRight?.debtor_ipd : mappedRight?.debtor_opd) ||
      mappedRight?.debtor_opd ||
      mappedRight?.debtor_ipd ||
      null;

    const existingClaim =
      Array.isArray(existingRows?.[0]) && existingRows[0].length > 0
        ? mapRvpClaimRow(existingRows[0][0])
        : null;

    const normalizedClinical = {
      cc: clinical.clinical?.cc ? String(clinical.clinical.cc) : null,
      hpi: clinical.clinical?.hpi ? String(clinical.clinical.hpi) : null,
      diagnoses: (clinical.diagnoses || []).map((d) => ({
        code: String(d.code || ''),
        name: String(d.name || ''),
        type: String(d.type || ''),
        category: String(d.category || ''),
      })),
      procedures: (clinical.procedures || []).map((p) => ({
        code: String(p.code || ''),
        name: String(p.name || ''),
        category: String(p.category || ''),
      })),
      warnings: (clinical.warnings || []).map((w) => String(w)),
    };

    const primaryDx =
      normalizedClinical.diagnoses.find((d) => String(d.category) === '1') ||
      normalizedClinical.diagnoses[0];

    return {
      hospital,
      visit: {
        patient_type: patientType,
        vn: resolvedVn || null,
        an: resolvedAn || null,
        hn: String(headerRow.hn || ''),
        cid: headerRow.cid ? String(headerRow.cid) : null,
        patient_name: String(headerRow.patient_name || '').trim(),
        sex: headerRow.sex ? String(headerRow.sex) : null,
        age_y:
          headerRow.age_y !== null && headerRow.age_y !== undefined && headerRow.age_y !== ''
            ? Number(headerRow.age_y)
            : null,
        birthday: normalizeDateStr(headerRow.birthday),
        address_text: headerRow.address_text ? String(headerRow.address_text).trim() : null,
        phone:
          (headerRow.mobile_phone_number ? String(headerRow.mobile_phone_number).trim() : '') ||
          (headerRow.hometel ? String(headerRow.hometel).trim() : '') ||
          null,
        vstdate: normalizeDateStr(headerRow.vstdate),
        vsttime: headerRow.vsttime ? String(headerRow.vsttime) : null,
        dchdate: normalizeDateStr(headerRow.dchdate),
        pttype,
        pttype_name: headerRow.pttype_name ? String(headerRow.pttype_name) : mappedRight?.hosxp_name || null,
        debtor_account_code: debtorCode,
        debtor_account_name: debtorCode ? getOfficialDebtorAccountName(debtorCode) : null,
        pdx: headerRow.pdx ? String(headerRow.pdx) : primaryDx?.code || null,
        pdx_name: headerRow.pdx_name ? String(headerRow.pdx_name) : primaryDx?.name || null,
        total_hospital_charge: totalHospitalCharge,
        paid_by_patient: paidByPatient,
        net_debt: netDebt,
      },
      clinical: normalizedClinical,
      income_groups: Array.from(incomeGroupMap.values()),
      items,
      existing_claim: existingClaim,
      attachments,
      doc_checklist: getClaimDocChecklistForFund('ACT_RVP'),
      settlement_summary: settlementSummary,
    };
  } finally {
    hosxpConn.release();
    repstmConn.release();
  }
}

export async function saveRvpClaimRequest(
  payload: RvpClaimSavePayload,
  actorUsername: string,
  dependencies: Partial<RvpClaimDependencies> = {}
): Promise<RvpClaimRequestRecord> {
  const deps = { ...defaultDependencies, ...dependencies };
  const actor = String(actorUsername || '').trim();
  if (!actor) {
    throw new Error('ไม่พบข้อมูลผู้ใช้งานสำหรับบันทึกเอกสารขอเบิก พ.ร.บ.');
  }

  const valid = validateRvpClaimPayload(payload);
  const connection = await deps.getRepstmConnection();
  let inTransaction = false;

  try {
    await deps.ensureTables();
    await connection.beginTransaction();
    inTransaction = true;

    const visitCol = valid.patient_type === 'IPD' ? 'an' : 'vn';
    const visitId = valid.patient_type === 'IPD' ? valid.an : valid.vn;

    const [existingRows] = await connection.query<any[]>(
      `SELECT *
       FROM receivable_rvp_claim_request
       WHERE patient_type = ? AND ${visitCol} = ? AND status != 'CANCELLED'
       ORDER BY id DESC
       LIMIT 1`,
      [valid.patient_type, visitId]
    );

    const settlement = await readActiveSettlementForVisit(connection, {
      patient_type: valid.patient_type,
      vn: valid.vn,
      an: valid.an,
    });

    let effectiveStatus: RvpClaimStatus = valid.status;
    if (valid.status !== 'CANCELLED' && settlement.settled_amount > 0) {
      if (valid.requested_amount > 0 && settlement.settled_amount >= valid.requested_amount - 0.01) {
        effectiveStatus = 'SETTLED';
      } else {
        effectiveStatus = 'PARTIAL_SETTLED';
      }
    }

    let targetId: number;
    if (existingRows && existingRows.length > 0) {
      const existing = existingRows[0];
      targetId = Number(existing.id);
      const shouldSetSubmittedAt =
        (valid.status === 'SUBMITTED' || effectiveStatus === 'SETTLED' || effectiveStatus === 'PARTIAL_SETTLED') &&
        !existing.submitted_at;

      await connection.query(
        `UPDATE receivable_rvp_claim_request
         SET hn = ?,
             cid = ?,
             patient_name = ?,
             vstdate = ?,
             dchdate = ?,
             pttype = ?,
             pttype_name = ?,
             debtor_account_code = ?,
             debtor_account_name = ?,
             accident_date = ?,
             accident_place = ?,
             vehicle_plate = ?,
             policy_no = ?,
             insurance_company = ?,
             rvp_claim_ref = ?,
             claim_benefit_type = ?,
             total_hospital_charge = ?,
             paid_by_patient = ?,
             requested_amount = ?,
             approved_amount = ?,
             settled_amount = ?,
             settlement_batch_id = ?,
             settlement_no = ?,
             status = ?,
             pdx = ?,
             pdx_name = ?,
             clinical_summary = ?,
             note = ?,
             updated_by = ?,
             submitted_at = ${shouldSetSubmittedAt ? 'NOW()' : 'submitted_at'}
         WHERE id = ?`,
        [
          valid.hn,
          valid.cid,
          valid.patient_name,
          valid.vstdate,
          valid.dchdate,
          valid.pttype,
          valid.pttype_name,
          valid.debtor_account_code,
          valid.debtor_account_name,
          valid.accident_date,
          valid.accident_place,
          valid.vehicle_plate,
          valid.policy_no,
          valid.insurance_company,
          valid.rvp_claim_ref,
          valid.claim_benefit_type,
          valid.total_hospital_charge,
          valid.paid_by_patient,
          valid.requested_amount,
          valid.approved_amount,
          settlement.settled_amount,
          settlement.settlement_batch_id,
          settlement.settlement_no,
          effectiveStatus,
          valid.pdx,
          valid.pdx_name,
          valid.clinical_summary,
          valid.note,
          actor,
          targetId,
        ]
      );
    } else {
      const claimDocNo = await generateRvpClaimDocNo(connection, valid.vstdate);
      const isSubmitted =
        valid.status === 'SUBMITTED' || effectiveStatus === 'SETTLED' || effectiveStatus === 'PARTIAL_SETTLED';

      const [insertResult] = await connection.query<any>(
        `INSERT INTO receivable_rvp_claim_request (
           claim_doc_no, patient_type, vn, an, hn, cid, patient_name,
           vstdate, dchdate, pttype, pttype_name, debtor_account_code, debtor_account_name,
           accident_date, accident_place, vehicle_plate, policy_no, insurance_company, rvp_claim_ref,
           claim_benefit_type, total_hospital_charge, paid_by_patient, requested_amount, approved_amount,
           settled_amount, settlement_batch_id, settlement_no, status,
           pdx, pdx_name, clinical_summary, note, created_by, updated_by, submitted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${isSubmitted ? 'NOW()' : 'NULL'})`,
        [
          claimDocNo,
          valid.patient_type,
          valid.vn,
          valid.an,
          valid.hn,
          valid.cid,
          valid.patient_name,
          valid.vstdate,
          valid.dchdate,
          valid.pttype,
          valid.pttype_name,
          valid.debtor_account_code,
          valid.debtor_account_name,
          valid.accident_date,
          valid.accident_place,
          valid.vehicle_plate,
          valid.policy_no,
          valid.insurance_company,
          valid.rvp_claim_ref,
          valid.claim_benefit_type,
          valid.total_hospital_charge,
          valid.paid_by_patient,
          valid.requested_amount,
          valid.approved_amount,
          settlement.settled_amount,
          settlement.settlement_batch_id,
          settlement.settlement_no,
          effectiveStatus,
          valid.pdx,
          valid.pdx_name,
          valid.clinical_summary,
          valid.note,
          actor,
          actor,
        ]
      );
      targetId = Number(insertResult?.insertId || 0);
    }

    const [savedRows] = await connection.query<any[]>(
      `SELECT * FROM receivable_rvp_claim_request WHERE id = ? LIMIT 1`,
      [targetId]
    );

    await connection.commit();
    inTransaction = false;

    if (!savedRows || savedRows.length === 0) {
      throw new Error('ไม่สามารถอ่านข้อมูลคำขอเบิก พ.ร.บ. หลังบันทึกได้');
    }

    return mapRvpClaimRow(savedRows[0]);
  } catch (error) {
    if (inTransaction) {
      try {
        await connection.rollback();
      } catch {
        // ignore rollback error
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}

export async function listRvpClaimRequests(
  filters: {
    status?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    keyword?: string | null;
    limit?: number;
  } = {},
  dependencies: Partial<RvpClaimDependencies> = {}
): Promise<RvpClaimRequestRecord[]> {
  const deps = { ...defaultDependencies, ...dependencies };
  const connection = await deps.getRepstmConnection();

  try {
    await deps.ensureTables();
    const clauses: string[] = [];
    const params: unknown[] = [];

    const status = filters.status ? String(filters.status).trim().toUpperCase() : '';
    if (status && status !== 'ALL') {
      clauses.push('status = ?');
      params.push(status);
    } else {
      clauses.push("status != 'CANCELLED'");
    }

    const startDate = normalizeDateStr(filters.start_date);
    if (startDate) {
      clauses.push('vstdate >= ?');
      params.push(startDate);
    }

    const endDate = normalizeDateStr(filters.end_date);
    if (endDate) {
      clauses.push('vstdate <= ?');
      params.push(endDate);
    }

    const kw = filters.keyword ? String(filters.keyword).trim() : '';
    if (kw) {
      clauses.push(
        '(claim_doc_no LIKE ? OR hn LIKE ? OR vn LIKE ? OR an LIKE ? OR patient_name LIKE ? OR rvp_claim_ref LIKE ? OR policy_no LIKE ? OR vehicle_plate LIKE ? OR insurance_company LIKE ?)'
      );
      const pattern = `%${kw}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const limit = Math.min(200, Math.max(1, Number(filters.limit || 100)));
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await connection.query<any[]>(
      `SELECT *
       FROM receivable_rvp_claim_request
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`,
      [...params, limit]
    );

    const records = (rows || []).map(mapRvpClaimRow);
    const opdVns = Array.from(
      new Set(records.filter((r) => r.patient_type === 'OPD' && r.vn).map((r) => r.vn as string))
    );
    const ipdAns = Array.from(
      new Set(records.filter((r) => r.patient_type === 'IPD' && r.an).map((r) => r.an as string))
    );

    if (opdVns.length > 0 || ipdAns.length > 0) {
      const attachConditions: string[] = [];
      const attachParams: unknown[] = [];
      if (opdVns.length > 0) {
        attachConditions.push(`(patient_type = 'OPD' AND vn IN (${opdVns.map(() => '?').join(',')}))`);
        attachParams.push(...opdVns);
      }
      if (ipdAns.length > 0) {
        attachConditions.push(`(patient_type = 'IPD' AND an IN (${ipdAns.map(() => '?').join(',')}))`);
        attachParams.push(...ipdAns);
      }
      const [attachRows] = await connection.query<any[]>(
        `SELECT patient_type, vn, an, doc_type
         FROM receivable_settlement_attachment
         WHERE scope = 'VISIT' AND (${attachConditions.join(' OR ')})`,
        attachParams
      );
      const docMap = new Map<string, { count: number; types: Set<string> }>();
      for (const a of attachRows || []) {
        const pt = String(a.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
        const visitId = pt === 'IPD' ? String(a.an || '').trim() : String(a.vn || '').trim();
        if (!visitId) continue;
        const key = `${pt}:${visitId}`;
        const prev = docMap.get(key) || { count: 0, types: new Set<string>() };
        prev.count += 1;
        const docType = String(a.doc_type || '').trim();
        if (docType) prev.types.add(docType);
        docMap.set(key, prev);
      }
      for (const rec of records) {
        const key = `${rec.patient_type}:${rec.patient_type === 'IPD' ? (rec.an || '') : (rec.vn || '')}`;
        const meta = docMap.get(key);
        rec.doc_count = meta?.count || 0;
        rec.doc_types = meta ? Array.from(meta.types) : [];
      }
    }

    return records;
  } finally {
    connection.release();
  }
}
