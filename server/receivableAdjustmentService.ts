import { getAppSetting } from './db.js';
import { getRepstmConnection, getUTFConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import { RECEIVABLE_RIGHT_MAPPINGS } from './receivableMapping.js';
import { getHospitalInfo, resolveDebtorForPttype } from './receivableReportService.js';
import { assertDateNotInLockedPeriod, withLedgerWriteLock } from './arPeriodLock.js';
import { postLockedPeriodReversal, refreshOpenPeriods, resolveAccountInfo, type LockedPeriodReversal } from './arTrialBalanceService.js';
import {
  applyIssuedMemosToSnapshot,
  applyMemoToSubledger,
  loadIssuedMemoItems,
  planMemoItems,
  revertMemoOnSubledger,
} from './memoLedger.js';

export type PatientScope = 'ALL' | 'OPD' | 'IPD';

export type ReceivableChangeType =
  | 'RIGHT_CHANGE'
  | 'AMOUNT_CHANGE'
  | 'BOTH_CHANGE'
  | 'LATE_ADD'
  | 'REMOVED';

export interface ReceivableSnapshotItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string;
  pttype_name: string;
  debtor_code: string;
  debtor_name: string;
  total_income: number;
  paid_amount: number;
  net_debt: number;
}

export interface ReceivableChangeItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  change_type: ReceivableChangeType;
  old_pttype: string | null;
  old_pttype_name: string | null;
  old_debtor_code: string | null;
  old_debtor_name: string | null;
  old_total_income: number;
  old_paid_amount: number;
  old_net_debt: number;
  new_pttype: string | null;
  new_pttype_name: string | null;
  new_debtor_code: string | null;
  new_debtor_name: string | null;
  new_total_income: number;
  new_paid_amount: number;
  new_net_debt: number;
  diff_amount: number;
  reason?: string | null;
}

export interface AccountAdjustmentSummaryRow {
  debtor_code: string;
  debtor_name: string;
  decrease_cases: number;
  decrease_amount: number;
  increase_cases: number;
  increase_amount: number;
  net_change: number;
}

export interface ReceivablePostingPeriodRecord {
  id: number;
  period_code: string;
  period_label: string;
  start_date: string;
  end_date: string;
  patient_scope: PatientScope;
  total_cases: number;
  opd_cases: number;
  ipd_cases: number;
  total_income: number;
  total_paid: number;
  total_net_debt: number;
  status: 'LOCKED' | 'CANCELLED';
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface AdjustmentMemoRecord {
  id: number;
  memo_no: string;
  doc_book_no: string | null;
  memo_date: string;
  period_id: number | null;
  period_label: string | null;
  start_date: string | null;
  end_date: string | null;
  subject: string;
  to_recipient: string;
  department_name: string;
  reason_summary: string | null;
  total_cases: number;
  total_old_debt: number;
  total_new_debt: number;
  net_diff_amount: number;
  summary_by_account: AccountAdjustmentSummaryRow[];
  items: ReceivableChangeItem[];
  prepared_by_name: string | null;
  prepared_by_position: string | null;
  reviewer_name: string | null;
  reviewer_position: string | null;
  approver_name: string | null;
  approver_position: string | null;
  status: 'ISSUED' | 'CANCELLED';
  created_by: string;
  created_at: string;
}

export interface CreateAdjustmentMemoPayload {
  doc_book_no?: string | null;
  memo_date: string;
  period_id?: number | null;
  period_label?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  subject: string;
  to_recipient: string;
  department_name: string;
  reason_summary?: string | null;
  prepared_by_name?: string | null;
  prepared_by_position?: string | null;
  reviewer_name?: string | null;
  reviewer_position?: string | null;
  approver_name?: string | null;
  approver_position?: string | null;
  items: ReceivableChangeItem[];
}

const roundMoney = (val: unknown): number => {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

const normalizeDateStr = (value: unknown): string => {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
};

const normalizeNullableStr = (value: unknown, maxLen: number): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
};

export function buildAccountSummaryFromChangeItems(
  items: ReceivableChangeItem[]
): {
  accountSummary: AccountAdjustmentSummaryRow[];
  totals: {
    total_cases: number;
    total_old_debt: number;
    total_new_debt: number;
    total_decrease: number;
    total_increase: number;
    net_diff_amount: number;
  };
} {
  const map = new Map<string, AccountAdjustmentSummaryRow>();

  const ensureAcc = (code: string, name: string): AccountAdjustmentSummaryRow => {
    const key = code || 'UNMAPPED';
    const existing = map.get(key);
    if (existing) return existing;
    const created: AccountAdjustmentSummaryRow = {
      debtor_code: code || '-',
      debtor_name: name || 'ลูกหนี้ค่ารักษาพยาบาล',
      decrease_cases: 0,
      decrease_amount: 0,
      increase_cases: 0,
      increase_amount: 0,
      net_change: 0,
    };
    map.set(key, created);
    return created;
  };

  let totalOldDebt = 0;
  let totalNewDebt = 0;

  for (const item of items) {
    const oldCode = String(item.old_debtor_code || '').trim();
    const newCode = String(item.new_debtor_code || '').trim();
    const oldAmt = roundMoney(item.old_net_debt);
    const newAmt = roundMoney(item.new_net_debt);

    totalOldDebt = roundMoney(totalOldDebt + oldAmt);
    totalNewDebt = roundMoney(totalNewDebt + newAmt);

    if (oldCode && newCode && oldCode === newCode) {
      const diff = roundMoney(newAmt - oldAmt);
      if (diff < -0.009) {
        const acc = ensureAcc(oldCode, item.old_debtor_name || item.new_debtor_name || '');
        acc.decrease_cases += 1;
        acc.decrease_amount = roundMoney(acc.decrease_amount + Math.abs(diff));
      } else if (diff > 0.009) {
        const acc = ensureAcc(newCode, item.new_debtor_name || item.old_debtor_name || '');
        acc.increase_cases += 1;
        acc.increase_amount = roundMoney(acc.increase_amount + diff);
      }
    } else {
      if (oldCode && oldAmt > 0.009) {
        const oldAcc = ensureAcc(oldCode, item.old_debtor_name || '');
        oldAcc.decrease_cases += 1;
        oldAcc.decrease_amount = roundMoney(oldAcc.decrease_amount + oldAmt);
      }
      if (newCode && newAmt > 0.009) {
        const newAcc = ensureAcc(newCode, item.new_debtor_name || '');
        newAcc.increase_cases += 1;
        newAcc.increase_amount = roundMoney(newAcc.increase_amount + newAmt);
      }
    }
  }

  let totalDecrease = 0;
  let totalIncrease = 0;
  const accountSummary = Array.from(map.values())
    .map((acc) => {
      acc.net_change = roundMoney(acc.increase_amount - acc.decrease_amount);
      totalDecrease = roundMoney(totalDecrease + acc.decrease_amount);
      totalIncrease = roundMoney(totalIncrease + acc.increase_amount);
      return acc;
    })
    .sort((a, b) => a.debtor_code.localeCompare(b.debtor_code));

  return {
    accountSummary,
    totals: {
      total_cases: items.length,
      total_old_debt: totalOldDebt,
      total_new_debt: totalNewDebt,
      total_decrease: totalDecrease,
      total_increase: totalIncrease,
      net_diff_amount: roundMoney(totalNewDebt - totalOldDebt),
    },
  };
}

export function computeReceivablePeriodDiff(
  snapshotItems: ReceivableSnapshotItem[],
  currentItems: ReceivableSnapshotItem[]
) {
  const snapMap = new Map<string, ReceivableSnapshotItem>();
  for (const s of snapshotItems) snapMap.set(s.visit_key, s);

  const currMap = new Map<string, ReceivableSnapshotItem>();
  for (const c of currentItems) currMap.set(c.visit_key, c);

  const changes: ReceivableChangeItem[] = [];

  for (const snap of snapshotItems) {
    const curr = currMap.get(snap.visit_key);
    if (!curr) {
      changes.push({
        visit_key: snap.visit_key,
        patient_type: snap.patient_type,
        vn: snap.vn,
        an: snap.an,
        hn: snap.hn,
        cid: snap.cid,
        patient_name: snap.patient_name,
        service_date: snap.service_date,
        change_type: 'REMOVED',
        old_pttype: snap.pttype,
        old_pttype_name: snap.pttype_name,
        old_debtor_code: snap.debtor_code,
        old_debtor_name: snap.debtor_name,
        old_total_income: roundMoney(snap.total_income),
        old_paid_amount: roundMoney(snap.paid_amount),
        old_net_debt: roundMoney(snap.net_debt),
        new_pttype: null,
        new_pttype_name: null,
        new_debtor_code: null,
        new_debtor_name: null,
        new_total_income: 0,
        new_paid_amount: 0,
        new_net_debt: 0,
        diff_amount: roundMoney(-snap.net_debt),
        reason: 'ยกเลิก Visit หรือปรับยอดเป็น 0 / ชำระเงินเองเต็มจำนวน',
      });
      continue;
    }

    const rightChanged =
      snap.pttype !== curr.pttype || snap.debtor_code !== curr.debtor_code;
    const diffAmt = roundMoney(curr.net_debt - snap.net_debt);
    const amountChanged = Math.abs(diffAmt) >= 0.01;

    if (!rightChanged && !amountChanged) continue;

    const changeType: ReceivableChangeType =
      rightChanged && amountChanged
        ? 'BOTH_CHANGE'
        : rightChanged
          ? 'RIGHT_CHANGE'
          : 'AMOUNT_CHANGE';

    changes.push({
      visit_key: snap.visit_key,
      patient_type: curr.patient_type,
      vn: curr.vn,
      an: curr.an,
      hn: curr.hn,
      cid: curr.cid || snap.cid,
      patient_name: curr.patient_name || snap.patient_name,
      service_date: curr.service_date || snap.service_date,
      change_type: changeType,
      old_pttype: snap.pttype,
      old_pttype_name: snap.pttype_name,
      old_debtor_code: snap.debtor_code,
      old_debtor_name: snap.debtor_name,
      old_total_income: roundMoney(snap.total_income),
      old_paid_amount: roundMoney(snap.paid_amount),
      old_net_debt: roundMoney(snap.net_debt),
      new_pttype: curr.pttype,
      new_pttype_name: curr.pttype_name,
      new_debtor_code: curr.debtor_code,
      new_debtor_name: curr.debtor_name,
      new_total_income: roundMoney(curr.total_income),
      new_paid_amount: roundMoney(curr.paid_amount),
      new_net_debt: roundMoney(curr.net_debt),
      diff_amount: diffAmt,
      reason:
        changeType === 'RIGHT_CHANGE'
          ? 'แก้ไขสิทธิ์การรักษาภายหลังปิดงวดตั้งลูกหนี้'
          : changeType === 'BOTH_CHANGE'
            ? 'แก้ไขสิทธิ์และปรับปรุงค่ารักษาภายหลังปิดงวด'
            : 'ปรับปรุงรายการค่ารักษา/การชำระเงินภายหลังปิดงวด',
    });
  }

  for (const curr of currentItems) {
    if (snapMap.has(curr.visit_key)) continue;
    if (roundMoney(curr.net_debt) <= 0) continue;
    changes.push({
      visit_key: curr.visit_key,
      patient_type: curr.patient_type,
      vn: curr.vn,
      an: curr.an,
      hn: curr.hn,
      cid: curr.cid,
      patient_name: curr.patient_name,
      service_date: curr.service_date,
      change_type: 'LATE_ADD',
      old_pttype: null,
      old_pttype_name: null,
      old_debtor_code: null,
      old_debtor_name: null,
      old_total_income: 0,
      old_paid_amount: 0,
      old_net_debt: 0,
      new_pttype: curr.pttype,
      new_pttype_name: curr.pttype_name,
      new_debtor_code: curr.debtor_code,
      new_debtor_name: curr.debtor_name,
      new_total_income: roundMoney(curr.total_income),
      new_paid_amount: roundMoney(curr.paid_amount),
      new_net_debt: roundMoney(curr.net_debt),
      diff_amount: roundMoney(curr.net_debt),
      reason: 'บันทึกค่ารักษา/จำหน่ายผู้ป่วยเพิ่มย้อนหลัง',
    });
  }

  changes.sort((a, b) => {
    const dateCmp = a.service_date.localeCompare(b.service_date);
    if (dateCmp !== 0) return dateCmp;
    return a.visit_key.localeCompare(b.visit_key);
  });

  const { accountSummary, totals } = buildAccountSummaryFromChangeItems(changes);

  return { changes, accountSummary, totals };
}

export function validateAdjustmentMemoPayload(payload: CreateAdjustmentMemoPayload) {
  const memoDate = normalizeDateStr(payload?.memo_date);
  if (!memoDate) {
    throw new Error('กรุณาระบุวันที่ออกหนังสือบันทึกข้อความ (YYYY-MM-DD)');
  }
  const subject = String(payload?.subject || '').trim();
  if (!subject) {
    throw new Error('กรุณาระบุเรื่องของหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์');
  }
  const toRecipient = String(payload?.to_recipient || '').trim();
  if (!toRecipient) {
    throw new Error('กรุณาระบุผู้รับหนังสือ (เรียน)');
  }
  const departmentName = String(payload?.department_name || '').trim();
  if (!departmentName) {
    throw new Error('กรุณาระบุชื่อส่วนราชการ/หน่วยงานผู้จัดทำ');
  }
  if (!Array.isArray(payload?.items) || payload.items.length === 0) {
    throw new Error('กรุณาเลือกรายการเปลี่ยนแปลงอย่างน้อย 1 รายการเพื่อออกหนังสือ');
  }

  const normalizedItems: ReceivableChangeItem[] = payload.items.map((item) => {
    const patientType = String(item.patient_type || 'OPD').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
    const oldDebt = roundMoney(item.old_net_debt);
    const newDebt = roundMoney(item.new_net_debt);
    return {
      visit_key: String(item.visit_key || `${patientType}:${item.an || item.vn || item.hn}`).slice(0, 64),
      patient_type: patientType,
      vn: normalizeNullableStr(item.vn, 32),
      an: normalizeNullableStr(item.an, 32),
      hn: String(item.hn || '').trim().slice(0, 32),
      cid: normalizeNullableStr(item.cid, 32),
      patient_name: String(item.patient_name || '').trim().slice(0, 255),
      service_date: normalizeDateStr(item.service_date),
      change_type: item.change_type,
      old_pttype: normalizeNullableStr(item.old_pttype, 16),
      old_pttype_name: normalizeNullableStr(item.old_pttype_name, 255),
      old_debtor_code: normalizeNullableStr(item.old_debtor_code, 32),
      old_debtor_name: normalizeNullableStr(item.old_debtor_name, 255),
      old_total_income: roundMoney(item.old_total_income),
      old_paid_amount: roundMoney(item.old_paid_amount),
      old_net_debt: oldDebt,
      new_pttype: normalizeNullableStr(item.new_pttype, 16),
      new_pttype_name: normalizeNullableStr(item.new_pttype_name, 255),
      new_debtor_code: normalizeNullableStr(item.new_debtor_code, 32),
      new_debtor_name: normalizeNullableStr(item.new_debtor_name, 255),
      new_total_income: roundMoney(item.new_total_income),
      new_paid_amount: roundMoney(item.new_paid_amount),
      new_net_debt: newDebt,
      diff_amount: roundMoney(newDebt - oldDebt),
      reason: normalizeNullableStr(item.reason, 500),
    };
  });

  return {
    doc_book_no: normalizeNullableStr(payload.doc_book_no, 128),
    memo_date: memoDate,
    period_id:
      payload.period_id && Number.isSafeInteger(Number(payload.period_id)) && Number(payload.period_id) > 0
        ? Number(payload.period_id)
        : null,
    period_label: normalizeNullableStr(payload.period_label, 255),
    start_date: normalizeDateStr(payload.start_date) || null,
    end_date: normalizeDateStr(payload.end_date) || null,
    subject: subject.slice(0, 500),
    to_recipient: toRecipient.slice(0, 255),
    department_name: departmentName.slice(0, 255),
    reason_summary: normalizeNullableStr(payload.reason_summary, 2000),
    prepared_by_name: normalizeNullableStr(payload.prepared_by_name, 255),
    prepared_by_position: normalizeNullableStr(payload.prepared_by_position, 255),
    reviewer_name: normalizeNullableStr(payload.reviewer_name, 255),
    reviewer_position: normalizeNullableStr(payload.reviewer_position, 255),
    approver_name: normalizeNullableStr(payload.approver_name, 255),
    approver_position: normalizeNullableStr(payload.approver_position, 255),
    items: normalizedItems,
  };
}

export async function fetchCurrentHosxpReceivableItems(
  startDate: string,
  endDate: string,
  patientScope: PatientScope = 'ALL',
  filterPttype?: string
): Promise<ReceivableSnapshotItem[]> {
  const sDate = normalizeDateStr(startDate);
  const eDate = normalizeDateStr(endDate);
  if (!sDate || !eDate) {
    throw new Error('กรุณาระบุช่วงวันที่เริ่มต้นและสิ้นสุดให้ถูกต้อง');
  }
  const cleanPttype = filterPttype && filterPttype !== 'ALL' ? String(filterPttype).trim() : '';

  const connection = await getUTFConnection();
  const items: ReceivableSnapshotItem[] = [];

  try {
    if (patientScope === 'ALL' || patientScope === 'OPD') {
      const opdParams: unknown[] = [sDate, eDate];
      let opdWhere = `WHERE o.vstdate BETWEEN ? AND ? AND COALESCE(v.income, 0) > 0`;
      if (cleanPttype) {
        opdWhere += ` AND o.pttype = ?`;
        opdParams.push(cleanPttype);
      }
      const [opdRows] = await connection.query<any[]>(
        `SELECT
           o.vn,
           o.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
           o.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(v.income, 0) AS income,
           COALESCE(v.rcpt_money, 0) AS rcpt_money,
           COALESCE(v.discount_money, 0) AS discount_money
         FROM ovst o
         INNER JOIN vn_stat v ON v.vn = o.vn
         LEFT JOIN patient p ON p.hn = o.hn
         LEFT JOIN pttype pt ON pt.pttype = o.pttype
         ${opdWhere}
         ORDER BY o.vstdate ASC, o.vn ASC`,
        opdParams
      );

      for (const r of opdRows || []) {
        const vn = String(r.vn || '').trim();
        if (!vn) continue;
        const pttype = String(r.pttype || '').trim();
        const debtor = resolveDebtorForPttype(pttype, false);
        const totalIncome = roundMoney(r.income);
        const paidAmount = roundMoney(roundMoney(r.rcpt_money) + roundMoney(r.discount_money));
        const netDebt = roundMoney(Math.max(0, totalIncome - paidAmount));
        items.push({
          visit_key: `OPD:${vn}`,
          patient_type: 'OPD',
          vn,
          an: null,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: normalizeDateStr(r.service_date),
          pttype,
          pttype_name: String(r.pttype_name || '').trim(),
          debtor_code: debtor.debtorCode,
          debtor_name: debtor.debtorName,
          total_income: totalIncome,
          paid_amount: paidAmount,
          net_debt: netDebt,
        });
      }
    }

    if (patientScope === 'ALL' || patientScope === 'IPD') {
      const ipdParams: unknown[] = [sDate, eDate];
      let ipdWhere = `WHERE i.dchdate IS NOT NULL AND i.dchdate BETWEEN ? AND ? AND COALESCE(a.income, 0) > 0`;
      if (cleanPttype) {
        ipdWhere += ` AND i.pttype = ?`;
        ipdParams.push(cleanPttype);
      }
      const [ipdRows] = await connection.query<any[]>(
        `SELECT
           i.an,
           i.vn,
           i.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(i.dchdate, '%Y-%m-%d') AS service_date,
           i.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(a.income, 0) AS income,
           COALESCE(a.rcpt_money, 0) AS rcpt_money,
           COALESCE(a.discount_money, 0) AS discount_money
         FROM ipt i
         INNER JOIN an_stat a ON a.an = i.an
         LEFT JOIN patient p ON p.hn = i.hn
         LEFT JOIN pttype pt ON pt.pttype = i.pttype
         ${ipdWhere}
         ORDER BY i.dchdate ASC, i.an ASC`,
        ipdParams
      );

      for (const r of ipdRows || []) {
        const an = String(r.an || '').trim();
        if (!an) continue;
        const pttype = String(r.pttype || '').trim();
        const debtor = resolveDebtorForPttype(pttype, true);
        const totalIncome = roundMoney(r.income);
        const paidAmount = roundMoney(roundMoney(r.rcpt_money) + roundMoney(r.discount_money));
        const netDebt = roundMoney(Math.max(0, totalIncome - paidAmount));
        items.push({
          visit_key: `IPD:${an}`,
          patient_type: 'IPD',
          vn: r.vn ? String(r.vn).trim() : null,
          an,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: normalizeDateStr(r.service_date),
          pttype,
          pttype_name: String(r.pttype_name || '').trim(),
          debtor_code: debtor.debtorCode,
          debtor_name: debtor.debtorName,
          total_income: totalIncome,
          paid_amount: paidAmount,
          net_debt: netDebt,
        });
      }
    }
  } finally {
    connection.release();
  }

  return items;
}

const mapPeriodRow = (r: Record<string, unknown>): ReceivablePostingPeriodRecord => ({
  id: Number(r.id),
  period_code: String(r.period_code || ''),
  period_label: String(r.period_label || ''),
  start_date: normalizeDateStr(r.start_date),
  end_date: normalizeDateStr(r.end_date),
  patient_scope: String(r.patient_scope || 'ALL') as PatientScope,
  total_cases: Number(r.total_cases || 0),
  opd_cases: Number(r.opd_cases || 0),
  ipd_cases: Number(r.ipd_cases || 0),
  total_income: roundMoney(r.total_income),
  total_paid: roundMoney(r.total_paid),
  total_net_debt: roundMoney(r.total_net_debt),
  status: String(r.status || 'LOCKED') as 'LOCKED' | 'CANCELLED',
  notes: r.notes ? String(r.notes) : null,
  created_by: String(r.created_by || ''),
  created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
});

export async function createPostingPeriodSnapshot(
  input: {
    start_date: string;
    end_date: string;
    period_label?: string | null;
    patient_scope?: PatientScope;
    notes?: string | null;
  },
  actor: string
): Promise<ReceivablePostingPeriodRecord> {
  const startDate = normalizeDateStr(input.start_date);
  const endDate = normalizeDateStr(input.end_date);
  if (!startDate || !endDate || startDate > endDate) {
    throw new Error('ช่วงวันที่งวดตั้งลูกหนี้ไม่ถูกต้อง');
  }
  const scopeRaw = String(input.patient_scope || 'ALL').toUpperCase();
  const patientScope: PatientScope =
    scopeRaw === 'OPD' ? 'OPD' : scopeRaw === 'IPD' ? 'IPD' : 'ALL';

  const items = await fetchCurrentHosxpReceivableItems(startDate, endDate, patientScope);
  if (items.length === 0) {
    throw new Error('ไม่พบข้อมูลลูกหนี้ใน HOSxP สำหรับช่วงวันที่ที่เลือก');
  }

  const opdCases = items.filter((it) => it.patient_type === 'OPD').length;
  const ipdCases = items.filter((it) => it.patient_type === 'IPD').length;
  const totalIncome = roundMoney(items.reduce((s, it) => s + it.total_income, 0));
  const totalPaid = roundMoney(items.reduce((s, it) => s + it.paid_amount, 0));
  const totalNetDebt = roundMoney(items.reduce((s, it) => s + it.net_debt, 0));
  const periodLabel =
    String(input.period_label || '').trim() || `งวดตั้งลูกหนี้ ${startDate} ถึง ${endDate}`;

  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  let inTransaction = false;

  try {
    await connection.beginTransaction();
    inTransaction = true;

    const ym = startDate.slice(0, 7).replace('-', '');
    const prefix = `POST-${ym}-`;
    const [lastRows] = await connection.query<any[]>(
      `SELECT period_code FROM receivable_posting_period WHERE period_code LIKE ? ORDER BY period_code DESC LIMIT 1`,
      [`${prefix}%`]
    );
    let seq = 1;
    if (lastRows?.[0]?.period_code) {
      const parsed = Number.parseInt(String(lastRows[0].period_code).slice(prefix.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) seq = parsed + 1;
    }
    const periodCode = `${prefix}${String(seq).padStart(2, '0')}`;

    const [insertRes] = await connection.query<any>(
      `INSERT INTO receivable_posting_period (
         period_code, period_label, start_date, end_date, patient_scope,
         total_cases, opd_cases, ipd_cases, total_income, total_paid, total_net_debt,
         status, notes, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOCKED', ?, ?)`,
      [
        periodCode,
        periodLabel.slice(0, 255),
        startDate,
        endDate,
        patientScope,
        items.length,
        opdCases,
        ipdCases,
        totalIncome,
        totalPaid,
        totalNetDebt,
        normalizeNullableStr(input.notes, 2000),
        String(actor || 'system').slice(0, 64),
      ]
    );
    const periodId = Number(insertRes.insertId);

    const chunkSize = 500;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      const values = chunk.map((it) => [
        periodId,
        it.visit_key,
        it.patient_type,
        it.vn,
        it.an,
        it.hn,
        it.cid,
        it.patient_name,
        it.service_date,
        it.pttype,
        it.pttype_name || null,
        it.debtor_code,
        it.debtor_name,
        it.total_income,
        it.paid_amount,
        it.net_debt,
      ]);
      await connection.query(
        `INSERT INTO receivable_posting_snapshot_item (
           period_id, visit_key, patient_type, vn, an, hn, cid, patient_name,
           service_date, pttype, pttype_name, debtor_code, debtor_name,
           total_income, paid_amount, net_debt
         ) VALUES ?`,
        [values]
      );
    }

    const [createdRows] = await connection.query<any[]>(
      `SELECT * FROM receivable_posting_period WHERE id = ? LIMIT 1`,
      [periodId]
    );

    await connection.commit();
    inTransaction = false;
    return mapPeriodRow(createdRows[0]);
  } catch (err) {
    if (inTransaction) await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

export async function listPostingPeriods(limit = 50): Promise<ReceivablePostingPeriodRecord[]> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const safeLimit = Math.min(200, Math.max(1, Number(limit || 50)));
    const [rows] = await connection.query<any[]>(
      `SELECT * FROM receivable_posting_period WHERE status != 'CANCELLED' ORDER BY id DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows || []).map(mapPeriodRow);
  } finally {
    connection.release();
  }
}

export async function cancelPostingPeriod(periodId: number): Promise<void> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    await connection.query(
      `UPDATE receivable_posting_period SET status = 'CANCELLED' WHERE id = ?`,
      [periodId]
    );
  } finally {
    connection.release();
  }
}

export async function comparePostingPeriodWithHosxp(periodId: number) {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  let period: ReceivablePostingPeriodRecord | null = null;
  let snapshotItems: ReceivableSnapshotItem[] = [];

  try {
    const [periodRows] = await connection.query<any[]>(
      `SELECT * FROM receivable_posting_period WHERE id = ? LIMIT 1`,
      [periodId]
    );
    if (!periodRows || periodRows.length === 0) {
      throw new Error('ไม่พบงวดตั้งลูกหนี้ที่เลือก');
    }
    period = mapPeriodRow(periodRows[0]);

    const [snapRows] = await connection.query<any[]>(
      `SELECT * FROM receivable_posting_snapshot_item WHERE period_id = ?`,
      [periodId]
    );
    snapshotItems = (snapRows || []).map((r) => ({
      visit_key: String(r.visit_key || ''),
      patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
      vn: r.vn ? String(r.vn) : null,
      an: r.an ? String(r.an) : null,
      hn: String(r.hn || ''),
      cid: r.cid ? String(r.cid) : null,
      patient_name: String(r.patient_name || ''),
      service_date: normalizeDateStr(r.service_date),
      pttype: String(r.pttype || ''),
      pttype_name: String(r.pttype_name || ''),
      debtor_code: String(r.debtor_code || ''),
      debtor_name: String(r.debtor_name || ''),
      total_income: roundMoney(r.total_income),
      paid_amount: roundMoney(r.paid_amount),
      net_debt: roundMoney(r.net_debt),
    }));
    snapshotItems = applyIssuedMemosToSnapshot(snapshotItems, await loadIssuedMemoItems(connection), period);
  } finally {
    connection.release();
  }

  const currentItems = await fetchCurrentHosxpReceivableItems(
    period.start_date,
    period.end_date,
    period.patient_scope
  );
  const diff = computeReceivablePeriodDiff(snapshotItems, currentItems);

  return {
    period,
    ...diff,
  };
}

export async function lookupHosxpVisitsForAdjustment(keyword: string) {
  const kw = String(keyword || '').trim();
  if (!kw) {
    throw new Error('กรุณาระบุ VN, AN หรือ HN ที่ต้องการค้นหา');
  }

  const connection = await getUTFConnection();
  const results: ReceivableSnapshotItem[] = [];
  try {
    const [opdRows] = await connection.query<any[]>(
      `SELECT
         o.vn, o.hn, p.cid,
         TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
         DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
         o.pttype, COALESCE(pt.name, '') AS pttype_name,
         COALESCE(v.income, 0) AS income, COALESCE(v.rcpt_money, 0) AS rcpt_money
       FROM ovst o
       LEFT JOIN vn_stat v ON v.vn = o.vn
       LEFT JOIN patient p ON p.hn = o.hn
       LEFT JOIN pttype pt ON pt.pttype = o.pttype
       WHERE o.vn = ? OR o.hn = ?
       ORDER BY o.vstdate DESC, o.vn DESC
       LIMIT 15`,
      [kw, kw]
    );
    for (const r of opdRows || []) {
      const vn = String(r.vn || '').trim();
      const pttype = String(r.pttype || '').trim();
      const debtor = resolveDebtorForPttype(pttype, false);
      const totalIncome = roundMoney(r.income);
      const paidAmount = roundMoney(r.rcpt_money);
      results.push({
        visit_key: `OPD:${vn}`,
        patient_type: 'OPD',
        vn,
        an: null,
        hn: String(r.hn || '').trim(),
        cid: r.cid ? String(r.cid).trim() : null,
        patient_name: String(r.patient_name || '').trim(),
        service_date: normalizeDateStr(r.service_date),
        pttype,
        pttype_name: String(r.pttype_name || '').trim(),
        debtor_code: debtor.debtorCode,
        debtor_name: debtor.debtorName,
        total_income: totalIncome,
        paid_amount: paidAmount,
        net_debt: roundMoney(Math.max(0, totalIncome - paidAmount)),
      });
    }

    const [ipdRows] = await connection.query<any[]>(
      `SELECT
         i.an, i.vn, i.hn, p.cid,
         TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
         DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date,
         i.pttype, COALESCE(pt.name, '') AS pttype_name,
         COALESCE(a.income, 0) AS income, COALESCE(a.rcpt_money, 0) AS rcpt_money
       FROM ipt i
       LEFT JOIN an_stat a ON a.an = i.an
       LEFT JOIN patient p ON p.hn = i.hn
       LEFT JOIN pttype pt ON pt.pttype = i.pttype
       WHERE i.an = ? OR i.hn = ?
       ORDER BY COALESCE(i.dchdate, i.regdate) DESC, i.an DESC
       LIMIT 10`,
      [kw, kw]
    );
    for (const r of ipdRows || []) {
      const an = String(r.an || '').trim();
      const pttype = String(r.pttype || '').trim();
      const debtor = resolveDebtorForPttype(pttype, true);
      const totalIncome = roundMoney(r.income);
      const paidAmount = roundMoney(r.rcpt_money);
      results.push({
        visit_key: `IPD:${an}`,
        patient_type: 'IPD',
        vn: r.vn ? String(r.vn).trim() : null,
        an,
        hn: String(r.hn || '').trim(),
        cid: r.cid ? String(r.cid).trim() : null,
        patient_name: String(r.patient_name || '').trim(),
        service_date: normalizeDateStr(r.service_date),
        pttype,
        pttype_name: String(r.pttype_name || '').trim(),
        debtor_code: debtor.debtorCode,
        debtor_name: debtor.debtorName,
        total_income: totalIncome,
        paid_amount: paidAmount,
        net_debt: roundMoney(Math.max(0, totalIncome - paidAmount)),
      });
    }
  } finally {
    connection.release();
  }

  return results;
}

const mapMemoRow = (r: Record<string, unknown>): AdjustmentMemoRecord => {
  let summary: AccountAdjustmentSummaryRow[] = [];
  let items: ReceivableChangeItem[] = [];
  try {
    summary = JSON.parse(String(r.summary_by_account_json || '[]'));
  } catch {
    summary = [];
  }
  try {
    items = JSON.parse(String(r.items_json || '[]'));
  } catch {
    items = [];
  }
  return {
    id: Number(r.id),
    memo_no: String(r.memo_no || ''),
    doc_book_no: r.doc_book_no ? String(r.doc_book_no) : null,
    memo_date: normalizeDateStr(r.memo_date),
    period_id: r.period_id !== null && r.period_id !== undefined ? Number(r.period_id) : null,
    period_label: r.period_label ? String(r.period_label) : null,
    start_date: r.start_date ? normalizeDateStr(r.start_date) : null,
    end_date: r.end_date ? normalizeDateStr(r.end_date) : null,
    subject: String(r.subject || ''),
    to_recipient: String(r.to_recipient || ''),
    department_name: String(r.department_name || ''),
    reason_summary: r.reason_summary ? String(r.reason_summary) : null,
    total_cases: Number(r.total_cases || 0),
    total_old_debt: roundMoney(r.total_old_debt),
    total_new_debt: roundMoney(r.total_new_debt),
    net_diff_amount: roundMoney(r.net_diff_amount),
    summary_by_account: summary,
    items,
    prepared_by_name: r.prepared_by_name ? String(r.prepared_by_name) : null,
    prepared_by_position: r.prepared_by_position ? String(r.prepared_by_position) : null,
    reviewer_name: r.reviewer_name ? String(r.reviewer_name) : null,
    reviewer_position: r.reviewer_position ? String(r.reviewer_position) : null,
    approver_name: r.approver_name ? String(r.approver_name) : null,
    approver_position: r.approver_position ? String(r.approver_position) : null,
    status: String(r.status || 'ISSUED') as 'ISSUED' | 'CANCELLED',
    created_by: String(r.created_by || ''),
    created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
  };
};

export async function createAdjustmentMemo(
  payload: CreateAdjustmentMemoPayload,
  actor: string
): Promise<AdjustmentMemoRecord> {
  const valid = validateAdjustmentMemoPayload(payload);
  const { accountSummary, totals } = buildAccountSummaryFromChangeItems(valid.items);

  await ensureRepstmTables();
  return withLedgerWriteLock(async (connection) => {
    await assertDateNotInLockedPeriod(connection, valid.memo_date, 'วันที่หนังสือ');
    await connection.beginTransaction();
    try {
      const plans = await planMemoItems(connection, valid.items);
      const ym = valid.memo_date.slice(0, 7).replace('-', '');
      const prefix = `ADJ-${ym}-`;
      const [lastRows] = await connection.query<any[]>(
        `SELECT memo_no FROM receivable_adjustment_memo WHERE memo_no LIKE ? ORDER BY memo_no DESC LIMIT 1`,
        [`${prefix}%`]
      );
      let seq = 1;
      if (lastRows?.[0]?.memo_no) {
        const parsed = Number.parseInt(String(lastRows[0].memo_no).slice(prefix.length), 10);
        if (Number.isFinite(parsed) && parsed > 0) seq = parsed + 1;
      }
      const memoNo = `${prefix}${String(seq).padStart(4, '0')}`;

      const [insertRes] = await connection.query<any>(
        `INSERT INTO receivable_adjustment_memo (
           memo_no, doc_book_no, memo_date, period_id, period_label, start_date, end_date,
           subject, to_recipient, department_name, reason_summary,
           total_cases, total_old_debt, total_new_debt, net_diff_amount,
           summary_by_account_json, items_json,
           prepared_by_name, prepared_by_position,
           reviewer_name, reviewer_position,
           approver_name, approver_position,
           status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)`,
        [
          memoNo,
          valid.doc_book_no,
          valid.memo_date,
          valid.period_id,
          valid.period_label,
          valid.start_date,
          valid.end_date,
          valid.subject,
          valid.to_recipient,
          valid.department_name,
          valid.reason_summary,
          totals.total_cases,
          totals.total_old_debt,
          totals.total_new_debt,
          totals.net_diff_amount,
          JSON.stringify(accountSummary),
          JSON.stringify(valid.items),
          valid.prepared_by_name,
          valid.prepared_by_position,
          valid.reviewer_name,
          valid.reviewer_position,
          valid.approver_name,
          valid.approver_position,
          String(actor || 'system').slice(0, 64),
        ]
      );

      const memoId = Number(insertRes.insertId);
      const storedItems = await applyMemoToSubledger(
        connection,
        { id: memoId, memo_no: memoNo, memo_date: valid.memo_date },
        valid.items,
        plans,
        (code, fallback) => resolveAccountInfo(code, fallback).name,
        actor
      );
      await connection.query(`UPDATE receivable_adjustment_memo SET items_json = ? WHERE id = ?`, [
        JSON.stringify(storedItems),
        memoId,
      ]);
      await refreshOpenPeriods(connection, [valid.memo_date], actor);
      await connection.commit();

      const [rows] = await connection.query<any[]>(
        `SELECT * FROM receivable_adjustment_memo WHERE id = ? LIMIT 1`,
        [memoId]
      );
      return mapMemoRow(rows[0]);
    } catch (err) {
      await connection.rollback();
      throw err;
    }
  });
}

export async function listAdjustmentMemos(limit = 50): Promise<AdjustmentMemoRecord[]> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const safeLimit = Math.min(200, Math.max(1, Number(limit || 50)));
    const [rows] = await connection.query<any[]>(
      `SELECT * FROM receivable_adjustment_memo ORDER BY id DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows || []).map(mapMemoRow);
  } finally {
    connection.release();
  }
}

export async function getAdjustmentMemoDetail(memoId: number) {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const [rows] = await connection.query<any[]>(
      `SELECT * FROM receivable_adjustment_memo WHERE id = ? LIMIT 1`,
      [memoId]
    );
    if (!rows || rows.length === 0) {
      throw new Error('ไม่พบหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ที่ระบุ');
    }
    const memo = mapMemoRow(rows[0]);
    const hospital = await getHospitalInfo();
    return { memo, hospital };
  } finally {
    connection.release();
  }
}

export async function cancelAdjustmentMemo(
  memoId: number,
  reason: string,
  actor: string
): Promise<{ memo_no: string; reversal: LockedPeriodReversal | null }> {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3 || cleanReason.length > 255) {
    throw new Error('กรุณาระบุเหตุผลการยกเลิกหนังสือ (3–255 ตัวอักษร)');
  }
  await ensureRepstmTables();
  return withLedgerWriteLock(async (connection) => {
    await connection.beginTransaction();
    try {
      const [rows] = await connection.query<any[]>(
        `SELECT * FROM receivable_adjustment_memo WHERE id = ? FOR UPDATE`,
        [memoId]
      );
      if (!rows?.[0]) throw new Error('ไม่พบหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ที่ระบุ');
      const memo = mapMemoRow(rows[0]);
      if (memo.status === 'CANCELLED') throw new Error(`หนังสือ ${memo.memo_no} ถูกยกเลิกไปแล้ว`);
      await revertMemoOnSubledger(connection, { id: memoId, memo_no: memo.memo_no }, memo.items, cleanReason);

      const reversal = await postLockedPeriodReversal(
        connection,
        {
          kind: 'MEMO',
          id: memoId,
          docNo: memo.memo_no,
          reason: cleanReason,
          posted: memo.summary_by_account.map((acc) => ({
            account_code: String(acc.debtor_code || ''),
            debit: roundMoney(acc.increase_amount),
            credit: roundMoney(acc.decrease_amount),
          })),
        },
        actor
      );
      await connection.query(
        `UPDATE receivable_adjustment_memo
         SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ?
         WHERE id = ?`,
        [String(actor || 'system').slice(0, 64), cleanReason, memoId]
      );
      await refreshOpenPeriods(connection, [memo.memo_date, reversal?.reversal_period_ym || ''], actor);
      await connection.commit();
      return { memo_no: memo.memo_no, reversal };
    } catch (err) {
      await connection.rollback();
      throw err;
    }
  });
}

export async function getAdjustmentMeta() {
  const hospital = await getHospitalInfo();
  const siteSettings = await getAppSetting<Record<string, unknown>>('site_settings').catch(() => null);
  const signers = (siteSettings?.receivable_signers || null) as Record<string, { name?: string; position?: string }> | null;
  const pttypeOptions = RECEIVABLE_RIGHT_MAPPINGS.map((m) => ({
    code: m.hosxp_code,
    name: m.hosxp_name,
    debtor_opd: m.debtor_opd,
    debtor_ipd: m.debtor_ipd,
  }));
  return { hospital, signers, pttypeOptions };
}
