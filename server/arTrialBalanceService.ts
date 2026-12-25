import { getRepstmConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import {
  THAI_MONTH_NAMES,
  TRIAL_BALANCE_ACCOUNTS,
  TRIAL_BALANCE_ACCOUNT_GROUPS,
  normalizeAccountCode,
  type TrialBalanceAccountDef,
} from './officialReceivableConstants.js';
import { fetchCurrentHosxpReceivableItems } from './receivableAdjustmentService.js';
import { DEBTOR_METADATA, getHospitalInfo, resolveDebtorForPttype } from './receivableReportService.js';
import {
  parseArWorkbookSheets,
  type DateAnomalyFlag,
  type WorkbookParseInputSheet,
  type WorkbookParseResult,
} from './arWorkbookParser.js';
import {
  matchSubledgerWithPayments,
  normalizeHnKey,
  normalizeIdentifier,
  type AutoMatchSubledgerInput,
  type AutoMatchSummary,
  type PaymentMatchCandidate,
} from './arSubledgerAutoMatch.js';
import {
  buildStandardArWorkbookExport,
  computeArAgingReport,
  computeCounterpartyStatement,
  type AnalyticsSubledgerRow,
  type ArAgingReport,
  type CounterpartyStatementReport,
  type StandardWorkbookExportPayload,
} from './arAnalyticsAndExport.js';
import type { ArWorkbookCategory } from './arWorkbookParser.js';

export type TrialBalancePeriodStatus = 'OPEN' | 'LOCKED';
export type TrialBalanceManualEntryType =
  | 'CAPITATION_CLEAR'
  | 'MANUAL_DEBIT'
  | 'MANUAL_CREDIT'
  | 'UNMATCHED_CLEAR';
export type SubledgerOriginType = 'OPENING_IMPORT' | 'OPENING_HOSXP' | 'MONTHLY_POSTING';
export type SubledgerStatus = 'OPEN' | 'PARTIAL' | 'SETTLED' | 'WRITTEN_OFF';

export interface PeriodAuditEntry {
  action: 'LOCK' | 'UNLOCK' | 'RECALCULATE' | 'OPENING_SAVE' | 'CAPITATION_CLEAR';
  by: string;
  at: string;
  reason?: string;
}

export interface TrialBalancePeriodRecord {
  id: number;
  period_ym: string;
  period_label: string;
  start_date: string;
  end_date: string;
  due_date: string;
  status: TrialBalancePeriodStatus;
  locked_by: string | null;
  locked_at: string | null;
  unlocked_by: string | null;
  unlocked_at: string | null;
  unlock_reason: string | null;
  audit_log: PeriodAuditEntry[];
  dr_source: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface TrialBalanceLineRecord {
  id?: number;
  period_id: number;
  account_code: string;
  account_name: string;
  group_code: string;
  parent_code: string | null;
  control_register: 'รายสิทธิ' | 'รายตัว';
  is_capitation_zero_out: boolean;
  opening_balance: number;
  debit_posting: number;
  debit_adjustment: number;
  debit_manual: number;
  total_debit: number;
  credit_settlement: number;
  credit_auto_match?: number;
  credit_adjustment: number;
  credit_manual: number;
  credit_capitation: number;
  total_credit: number;
  closing_balance: number;
  itemized_opening_total: number;
  unmatched_opening_balance: number;
  is_capitation_cleared: boolean;
  notes: string | null;
}

export interface TrialBalanceManualEntryRecord {
  id: number;
  period_id: number;
  account_code: string;
  entry_type: TrialBalanceManualEntryType;
  amount: number;
  entry_date: string;
  ref_no: string | null;
  description: string | null;
  auto_match_batch_id?: string | null;
  status?: 'ACTIVE' | 'VOIDED';
  voided_by?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  created_by: string;
  created_at: string;
}

export interface TrialBalanceTotals {
  opening_balance: number;
  debit_posting: number;
  debit_adjustment: number;
  total_debit: number;
  credit_settlement: number;
  credit_auto_match?: number;
  credit_adjustment: number;
  total_credit: number;
  closing_balance: number;
  itemized_opening_total: number;
  unmatched_opening_balance: number;
}

export interface TrialBalanceGroupSummary {
  group_code: string;
  group_name: string;
  subtotal_label: string;
  lines: TrialBalanceLineRecord[];
  subtotal: TrialBalanceTotals;
}

export interface TrialBalancePeriodDetail {
  period: TrialBalancePeriodRecord;
  lines: TrialBalanceLineRecord[];
  groups: TrialBalanceGroupSummary[];
  grand_total: TrialBalanceTotals;
  manual_entries: TrialBalanceManualEntryRecord[];
  unmatched_account_count: number;
}

export interface SubledgerItemRecord {
  id?: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  origin_type: SubledgerOriginType;
  origin_period_ym: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string | null;
  pttype_name: string | null;
  initial_debt: number;
  settled_amount: number;
  adjusted_amount: number;
  remaining_balance: number;
  status: SubledgerStatus;
  last_settled_date: string | null;
  notes: string | null;
  counterparty_name?: string | null;
  doc_no?: string | null;
  rep_no?: string | null;
  writeoff_amount?: number;
  over_amount?: number;
  auto_match_batch_id?: string | null;
  source_sheet?: string | null;
  date_anomaly?: DateAnomalyFlag;
  is_unmatched_opening?: boolean;
}

export interface AccountSubledgerDetail {
  period: TrialBalancePeriodRecord;
  line: TrialBalanceLineRecord;
  items: SubledgerItemRecord[];
  itemized_total_remaining: number;
  unmatched_opening_balance: number;
  reconciled_total: number;
  is_reconciled: boolean;
}

export interface OpeningControlImportRow {
  account_code: string;
  account_name?: string;
  opening_balance: number;
}

export interface OpeningSubledgerImportInput {
  account_code: string;
  patient_type?: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
  hn: string;
  cid?: string | null;
  patient_name: string;
  service_date: string;
  pttype?: string | null;
  pttype_name?: string | null;
  initial_debt: number;
  settled_amount?: number;
  writeoff_amount?: number;
  counterparty_name?: string | null;
  doc_no?: string | null;
  rep_no?: string | null;
  source_sheet?: string | null;
  date_anomaly?: DateAnomalyFlag;
  row_number?: number;
  is_batch_item?: boolean;
  notes?: string | null;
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
  const str = String(value).trim();
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    if (year > 2400) year -= 543;
    return `${year}-${String(isoMatch[2]).padStart(2, '0')}-${String(isoMatch[3]).padStart(2, '0')}`;
  }
  const dmyMatch = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmyMatch) {
    let year = Number(dmyMatch[3]);
    if (year > 2400) year -= 543;
    return `${year}-${String(dmyMatch[2]).padStart(2, '0')}-${String(dmyMatch[1]).padStart(2, '0')}`;
  }
  return '';
};

const parseMoneyValue = (value: unknown): number => {
  if (typeof value === 'number') return roundMoney(value);
  const cleaned = String(value ?? '').replace(/[,\s฿]/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? roundMoney(parsed) : 0;
};

const normalizeNullableStr = (value: unknown, maxLen: number): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
};

const accountDefMap = new Map<string, TrialBalanceAccountDef>(
  TRIAL_BALANCE_ACCOUNTS.map((acc) => [acc.code, acc])
);

const resolveAccountInfo = (rawCode: string, fallbackName?: string): {
  code: string;
  name: string;
  groupCode: string;
  parentCode: string | null;
  controlRegister: 'รายสิทธิ' | 'รายตัว';
  isCapitationZeroOut: boolean;
  order: number;
} => {
  const code = normalizeAccountCode(rawCode);
  const def = accountDefMap.get(code);
  if (def) {
    return {
      code: def.code,
      name: def.name,
      groupCode: def.groupCode,
      parentCode: def.parentCode || null,
      controlRegister: def.controlRegister,
      isCapitationZeroOut: def.isCapitationZeroOut,
      order: def.order,
    };
  }
  const meta = DEBTOR_METADATA[code];
  let groupCode = 'OTHER';
  if (code.startsWith('1102050101.1')) groupCode = '1102050101.100';
  else if (code.startsWith('1102050101.2')) groupCode = '1102050101.200';
  else if (code.startsWith('1102050101.3')) groupCode = '1102050101.300';
  else if (code.startsWith('1102050101.4')) groupCode = '1102050101.400';
  else if (code.startsWith('1102050101.5')) groupCode = '1102050101.500';
  else if (code.startsWith('1102050102.')) groupCode = '1102050102.000';

  return {
    code,
    name: fallbackName || meta?.name || `ลูกหนี้ค่ารักษา (${code})`,
    groupCode,
    parentCode: null,
    controlRegister: meta?.register || 'รายตัว',
    isCapitationZeroOut: false,
    order: 999,
  };
};

// ==========================================
// Pure Unit-Testable Domain Functions
// ==========================================

export function validatePeriodYm(periodYm: string): string {
  const trimmed = String(periodYm || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
    throw new Error('รูปแบบงวดเดือนไม่ถูกต้อง (ต้องเป็น YYYY-MM เช่น 2026-09)');
  }
  return trimmed;
}

export function computeDueDateForPeriod(periodYm: string): string {
  const valid = validatePeriodYm(periodYm);
  const [yearStr, monthStr] = valid.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-05`;
}

export function computePeriodBounds(periodYm: string): {
  periodYm: string;
  startDate: string;
  endDate: string;
  dueDate: string;
  periodLabel: string;
} {
  const valid = validatePeriodYm(periodYm);
  const [yearStr, monthStr] = valid.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const thaiYear = year + 543;
  const monthName = THAI_MONTH_NAMES[month - 1] || monthStr;
  return {
    periodYm: valid,
    startDate: `${valid}-01`,
    endDate: `${valid}-${String(lastDay).padStart(2, '0')}`,
    dueDate: computeDueDateForPeriod(valid),
    periodLabel: `ประจำเดือน ${monthName} พ.ศ. ${thaiYear}`,
  };
}

export function getNextPeriodYm(periodYm: string): string {
  const valid = validatePeriodYm(periodYm);
  const [yearStr, monthStr] = valid.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
}

export function computeTrialBalanceLineMetrics(input: {
  openingBalance: number;
  debitPosting: number;
  debitAdjustment: number;
  creditSettlement: number;
  creditAdjustment: number;
  itemizedOpeningTotal: number;
}): {
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  unmatchedOpeningBalance: number;
} {
  const opening = roundMoney(input.openingBalance);
  const totalDebit = roundMoney(roundMoney(input.debitPosting) + roundMoney(input.debitAdjustment));
  const totalCredit = roundMoney(roundMoney(input.creditSettlement) + roundMoney(input.creditAdjustment));
  const closingBalance = roundMoney(opening + totalDebit - totalCredit);
  const unmatchedOpeningBalance = roundMoney(opening - roundMoney(input.itemizedOpeningTotal));
  return {
    totalDebit,
    totalCredit,
    closingBalance,
    unmatchedOpeningBalance,
  };
}

const emptyTotals = (): TrialBalanceTotals => ({
  opening_balance: 0,
  debit_posting: 0,
  debit_adjustment: 0,
  total_debit: 0,
  credit_settlement: 0,
  credit_adjustment: 0,
  total_credit: 0,
  closing_balance: 0,
  itemized_opening_total: 0,
  unmatched_opening_balance: 0,
});

const addLineToTotals = (totals: TrialBalanceTotals, line: TrialBalanceLineRecord): void => {
  totals.opening_balance = roundMoney(totals.opening_balance + line.opening_balance);
  totals.debit_posting = roundMoney(totals.debit_posting + line.debit_posting);
  totals.debit_adjustment = roundMoney(totals.debit_adjustment + line.debit_adjustment);
  totals.total_debit = roundMoney(totals.total_debit + line.total_debit);
  totals.credit_settlement = roundMoney(totals.credit_settlement + line.credit_settlement);
  totals.credit_adjustment = roundMoney(totals.credit_adjustment + line.credit_adjustment);
  totals.total_credit = roundMoney(totals.total_credit + line.total_credit);
  totals.closing_balance = roundMoney(totals.closing_balance + line.closing_balance);
  totals.itemized_opening_total = roundMoney(totals.itemized_opening_total + line.itemized_opening_total);
  totals.unmatched_opening_balance = roundMoney(totals.unmatched_opening_balance + line.unmatched_opening_balance);
};

export function buildTrialBalanceGroupedSummary(lines: TrialBalanceLineRecord[]): {
  groups: TrialBalanceGroupSummary[];
  grandTotal: TrialBalanceTotals;
  unmatchedAccountCount: number;
} {
  const buckets = new Map<string, TrialBalanceLineRecord[]>();
  for (const g of TRIAL_BALANCE_ACCOUNT_GROUPS) {
    buckets.set(g.groupCode, []);
  }

  const grandTotal = emptyTotals();
  let unmatchedAccountCount = 0;

  for (const line of lines) {
    const gCode = buckets.has(line.group_code) ? line.group_code : 'OTHER';
    buckets.get(gCode)!.push(line);
    addLineToTotals(grandTotal, line);
    if (Math.abs(line.unmatched_opening_balance) >= 0.01) {
      unmatchedAccountCount += 1;
    }
  }

  const groups: TrialBalanceGroupSummary[] = [];
  for (const def of TRIAL_BALANCE_ACCOUNT_GROUPS) {
    const groupLines = (buckets.get(def.groupCode) || []).slice().sort((a, b) => {
      const oa = resolveAccountInfo(a.account_code).order;
      const ob = resolveAccountInfo(b.account_code).order;
      if (oa !== ob) return oa - ob;
      return a.account_code.localeCompare(b.account_code);
    });
    if (groupLines.length === 0) continue;
    const subtotal = emptyTotals();
    for (const l of groupLines) addLineToTotals(subtotal, l);
    groups.push({
      group_code: def.groupCode,
      group_name: def.groupName,
      subtotal_label: def.subtotalLabel,
      lines: groupLines,
      subtotal,
    });
  }

  return { groups, grandTotal, unmatchedAccountCount };
}

const getRowField = (row: Record<string, unknown>, candidates: string[]): unknown => {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const target = candidate.toLowerCase().replace(/\s+/g, '');
    for (const [key, val] of entries) {
      const normKey = key.toLowerCase().replace(/\s+/g, '');
      if (normKey === target || normKey.includes(target)) {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
    }
  }
  return undefined;
};

export function parseOpeningControlImportRows(
  rawRows: Array<Record<string, unknown>>
): OpeningControlImportRow[] {
  const map = new Map<string, OpeningControlImportRow>();
  for (const row of rawRows || []) {
    const rawCode = getRowField(row, ['account_code', 'รหัสบัญชี', 'code', 'รหัสลูกหนี้']);
    if (!rawCode) continue;
    const code = normalizeAccountCode(String(rawCode));
    if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(code)) continue;
    // Skip pure group summary headers ending in .000 / .200 / .300 / .400 / .500
    if (/^110205010[12]\.(000|200|300|400|500)$/.test(code)) continue;

    const rawName = getRowField(row, ['account_name', 'ชื่อบัญชี', 'name', 'ชื่อสิทธิ']);
    const rawDebit = getRowField(row, [
      'opening_balance',
      'ยอดยกมา',
      'ยอดยกมาเดบิต',
      'เดบิตยกมา',
      'ยกมา',
      'closing_balance',
      'ยอดคงเหลือ',
      'debit',
    ]);
    const rawCredit = getRowField(row, ['ยอดยกมาเครดิต', 'เครดิตยกมา', 'credit']);
    const debitVal = parseMoneyValue(rawDebit);
    const creditVal = parseMoneyValue(rawCredit);
    const opening = roundMoney(debitVal - creditVal);
    map.set(code, {
      account_code: code,
      account_name: rawName ? String(rawName).trim() : undefined,
      opening_balance: opening,
    });
  }
  return Array.from(map.values()).sort((a, b) => a.account_code.localeCompare(b.account_code));
}

export function parseOpeningSubledgerImportRows(
  rawRows: Array<Record<string, unknown>>
): OpeningSubledgerImportInput[] {
  const result: OpeningSubledgerImportInput[] = [];
  for (const row of rawRows || []) {
    const rawCode = getRowField(row, ['account_code', 'รหัสบัญชี', 'รหัสลูกหนี้', 'debtor_code']);
    const rawHn = getRowField(row, ['hn', 'เลขhn']);
    const rawDebt = getRowField(row, ['initial_debt', 'remaining_balance', 'ยอดคงเหลือ', 'ยอดตั้ง', 'ยอดลูกหนี้', 'จำนวนเงิน', 'amount', 'net_debt']);
    if (!rawCode || !rawHn) continue;
    const accountCode = normalizeAccountCode(String(rawCode));
    if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(accountCode)) continue;

    const hn = String(rawHn).trim();
    const vn = normalizeNullableStr(getRowField(row, ['vn', 'เลขvn']), 32);
    const an = normalizeNullableStr(getRowField(row, ['an', 'เลขan']), 32);
    const rawType = String(getRowField(row, ['patient_type', 'ประเภท', 'type', 'opd/ipd']) || '').toUpperCase();
    const patientType: 'OPD' | 'IPD' =
      rawType.includes('IP') || (!!an && !vn) ? 'IPD' : 'OPD';
    const serviceDate =
      normalizeDateStr(getRowField(row, ['service_date', 'vstdate', 'dchdate', 'วันที่รับบริการ', 'วันที่'])) ||
      new Date().toISOString().slice(0, 10);
    const patientName = String(
      getRowField(row, ['patient_name', 'ชื่อ-สกุล', 'ชื่อผู้ป่วย', 'ชื่อสกุล', 'name']) || `HN ${hn}`
    ).trim();
    const initialDebt = parseMoneyValue(rawDebt);
    if (initialDebt <= 0) continue;

    const settledAmount = parseMoneyValue(
      getRowField(row, ['settled_amount', 'paid_amount', 'ยอดตัดแล้ว', 'ชำระแล้ว', 'จ่ายแล้ว'])
    );

    result.push({
      account_code: accountCode,
      patient_type: patientType,
      vn,
      an,
      hn,
      cid: normalizeNullableStr(getRowField(row, ['cid', 'เลขบัตร', 'pid']), 32),
      patient_name: patientName,
      service_date: serviceDate,
      pttype: normalizeNullableStr(getRowField(row, ['pttype', 'รหัสสิทธิ']), 16),
      pttype_name: normalizeNullableStr(getRowField(row, ['pttype_name', 'ชื่อสิทธิ', 'สิทธิ']), 255),
      initial_debt: initialDebt,
      settled_amount: Math.max(0, settledAmount),
      notes: normalizeNullableStr(getRowField(row, ['notes', 'หมายเหตุ']), 500),
    });
  }
  return result;
}

// ==========================================
// Database Helpers & Mappers
// ==========================================

const parseAuditLog = (raw: unknown): PeriodAuditEntry[] => {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const mapPeriodRow = (r: Record<string, unknown>): TrialBalancePeriodRecord => ({
  id: Number(r.id),
  period_ym: String(r.period_ym || ''),
  period_label: String(r.period_label || ''),
  start_date: normalizeDateStr(r.start_date),
  end_date: normalizeDateStr(r.end_date),
  due_date: normalizeDateStr(r.due_date),
  status: (String(r.status || 'OPEN') === 'LOCKED' ? 'LOCKED' : 'OPEN'),
  locked_by: r.locked_by ? String(r.locked_by) : null,
  locked_at: r.locked_at instanceof Date ? r.locked_at.toISOString() : (r.locked_at ? String(r.locked_at) : null),
  unlocked_by: r.unlocked_by ? String(r.unlocked_by) : null,
  unlocked_at: r.unlocked_at instanceof Date ? r.unlocked_at.toISOString() : (r.unlocked_at ? String(r.unlocked_at) : null),
  unlock_reason: r.unlock_reason ? String(r.unlock_reason) : null,
  audit_log: parseAuditLog(r.audit_log_json),
  dr_source: r.dr_source ? String(r.dr_source) : null,
  notes: r.notes ? String(r.notes) : null,
  created_by: String(r.created_by || ''),
  created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
  updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at || ''),
});

const mapManualEntryRow = (r: Record<string, unknown>): TrialBalanceManualEntryRecord => ({
  id: Number(r.id),
  period_id: Number(r.period_id),
  account_code: String(r.account_code || ''),
  entry_type: String(r.entry_type || 'MANUAL_CREDIT') as TrialBalanceManualEntryType,
  amount: roundMoney(r.amount),
  entry_date: normalizeDateStr(r.entry_date),
  ref_no: r.ref_no ? String(r.ref_no) : null,
  description: r.description ? String(r.description) : null,
  auto_match_batch_id: r.auto_match_batch_id ? String(r.auto_match_batch_id) : null,
  status: String(r.status || 'ACTIVE').toUpperCase() === 'VOIDED' ? 'VOIDED' : 'ACTIVE',
  voided_by: r.voided_by ? String(r.voided_by) : null,
  voided_at: r.voided_at instanceof Date ? r.voided_at.toISOString() : (r.voided_at ? String(r.voided_at) : null),
  void_reason: r.void_reason ? String(r.void_reason) : null,
  created_by: String(r.created_by || ''),
  created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
});

const appendAuditEntry = async (
  connection: any,
  periodId: number,
  currentLog: PeriodAuditEntry[],
  entry: PeriodAuditEntry
) => {
  const nextLog = [...currentLog, entry].slice(-100);
  await connection.query(
    `UPDATE ar_trial_balance_period SET audit_log_json = ? WHERE id = ?`,
    [JSON.stringify(nextLog), periodId]
  );
};

async function buildPeriodDetailFromConnection(
  connection: any,
  period: TrialBalancePeriodRecord
): Promise<TrialBalancePeriodDetail> {
  const [lineRows] = await connection.query(
    `SELECT * FROM ar_trial_balance_line WHERE period_id = ? ORDER BY account_code ASC`,
    [period.id]
  );
  const [manualRows] = await connection.query(
    `SELECT * FROM ar_trial_balance_manual_entry WHERE period_id = ? ORDER BY entry_date DESC, id DESC`,
    [period.id]
  );
  const manualEntries: TrialBalanceManualEntryRecord[] = (manualRows || []).map(mapManualEntryRow);

  const manualDebitMap = new Map<string, number>();
  const manualCreditMap = new Map<string, number>();
  const autoMatchCreditMap = new Map<string, number>();
  const capitationCreditMap = new Map<string, number>();

  for (const m of manualEntries) {
    if (m.status === 'VOIDED') continue;
    const code = normalizeAccountCode(m.account_code);
    if (m.entry_type === 'MANUAL_DEBIT') {
      manualDebitMap.set(code, roundMoney((manualDebitMap.get(code) || 0) + m.amount));
    } else if (m.entry_type === 'CAPITATION_CLEAR') {
      capitationCreditMap.set(code, roundMoney((capitationCreditMap.get(code) || 0) + m.amount));
    } else if (m.entry_type === 'MANUAL_CREDIT' || m.entry_type === 'UNMATCHED_CLEAR') {
      if (m.ref_no === 'AUTO-MATCH' || m.auto_match_batch_id) {
        autoMatchCreditMap.set(code, roundMoney((autoMatchCreditMap.get(code) || 0) + m.amount));
      } else {
        manualCreditMap.set(code, roundMoney((manualCreditMap.get(code) || 0) + m.amount));
      }
    }
  }

  const lineMap = new Map<string, TrialBalanceLineRecord>();
  for (const r of lineRows || []) {
    const code = normalizeAccountCode(String(r.account_code || ''));
    const info = resolveAccountInfo(code, r.account_name ? String(r.account_name) : undefined);
    const opening = roundMoney(r.opening_balance);
    const debitPosting = roundMoney(r.debit_posting);
    const debitAdjTotal = roundMoney(r.debit_adjustment);
    const creditSettlement = roundMoney(r.credit_settlement);
    const creditAdjTotal = roundMoney(r.credit_adjustment);
    const itemizedOpening = roundMoney(r.itemized_opening_total);
    const mDebit = manualDebitMap.get(code) || 0;
    const mCredit = manualCreditMap.get(code) || 0;
    const autoCr = autoMatchCreditMap.get(code) || 0;
    const capCredit = capitationCreditMap.get(code) || 0;

    const metrics = computeTrialBalanceLineMetrics({
      openingBalance: opening,
      debitPosting,
      debitAdjustment: debitAdjTotal,
      creditSettlement,
      creditAdjustment: creditAdjTotal,
      itemizedOpeningTotal: itemizedOpening,
    });

    lineMap.set(code, {
      id: Number(r.id),
      period_id: period.id,
      account_code: code,
      account_name: r.account_name ? String(r.account_name) : info.name,
      group_code: info.groupCode,
      parent_code: info.parentCode,
      control_register: info.controlRegister,
      is_capitation_zero_out: info.isCapitationZeroOut,
      opening_balance: opening,
      debit_posting: debitPosting,
      debit_adjustment: roundMoney(Math.max(0, debitAdjTotal - mDebit)),
      debit_manual: mDebit,
      total_debit: metrics.totalDebit,
      credit_settlement: creditSettlement,
      credit_auto_match: autoCr,
      credit_adjustment: roundMoney(Math.max(0, creditAdjTotal - mCredit - autoCr - capCredit)),
      credit_manual: mCredit,
      credit_capitation: capCredit,
      total_credit: metrics.totalCredit,
      closing_balance: metrics.closingBalance,
      itemized_opening_total: itemizedOpening,
      unmatched_opening_balance: metrics.unmatchedOpeningBalance,
      is_capitation_cleared: Number(r.is_capitation_cleared || 0) === 1 || capCredit > 0,
      notes: r.notes ? String(r.notes) : null,
    });
  }

  for (const def of TRIAL_BALANCE_ACCOUNTS) {
    if (!lineMap.has(def.code)) {
      lineMap.set(def.code, {
        period_id: period.id,
        account_code: def.code,
        account_name: def.name,
        group_code: def.groupCode,
        parent_code: def.parentCode || null,
        control_register: def.controlRegister,
        is_capitation_zero_out: def.isCapitationZeroOut,
        opening_balance: 0,
        debit_posting: 0,
        debit_adjustment: 0,
        debit_manual: 0,
        total_debit: 0,
        credit_settlement: 0,
        credit_adjustment: 0,
        credit_manual: 0,
        credit_capitation: 0,
        total_credit: 0,
        closing_balance: 0,
        itemized_opening_total: 0,
        unmatched_opening_balance: 0,
        is_capitation_cleared: false,
        notes: null,
      });
    }
  }

  const lines = Array.from(lineMap.values()).sort((a, b) => {
    const oa = resolveAccountInfo(a.account_code).order;
    const ob = resolveAccountInfo(b.account_code).order;
    if (oa !== ob) return oa - ob;
    return a.account_code.localeCompare(b.account_code);
  });

  const { groups, grandTotal, unmatchedAccountCount } = buildTrialBalanceGroupedSummary(lines);

  return {
    period,
    lines,
    groups,
    grand_total: grandTotal,
    manual_entries: manualEntries,
    unmatched_account_count: unmatchedAccountCount,
  };
}

async function ensurePeriodRow(connection: any, periodYm: string, actor: string): Promise<TrialBalancePeriodRecord> {
  const validYm = validatePeriodYm(periodYm);
  const [existingRows] = await connection.query(
    `SELECT * FROM ar_trial_balance_period WHERE period_ym = ? LIMIT 1`,
    [validYm]
  );
  if (Array.isArray(existingRows) && existingRows.length > 0) {
    return mapPeriodRow(existingRows[0]);
  }

  const bounds = computePeriodBounds(validYm);
  const [insertRes] = await connection.query(
    `INSERT INTO ar_trial_balance_period
       (period_ym, period_label, start_date, end_date, due_date, status, audit_log_json, created_by)
     VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?)`,
    [
      bounds.periodYm,
      bounds.periodLabel,
      bounds.startDate,
      bounds.endDate,
      bounds.dueDate,
      JSON.stringify([]),
      actor || 'system',
    ]
  );
  const periodId = Number(insertRes.insertId);

  // Carry forward closing_balance from the latest prior period if available
  const [prevRows] = await connection.query(
    `SELECT id FROM ar_trial_balance_period WHERE period_ym < ? ORDER BY period_ym DESC LIMIT 1`,
    [validYm]
  );
  const prevOpeningMap = new Map<string, number>();
  if (Array.isArray(prevRows) && prevRows.length > 0) {
    const prevId = Number(prevRows[0].id);
    const [prevLines] = await connection.query(
      `SELECT account_code, closing_balance FROM ar_trial_balance_line WHERE period_id = ?`,
      [prevId]
    );
    for (const pl of prevLines || []) {
      prevOpeningMap.set(normalizeAccountCode(String(pl.account_code)), roundMoney(pl.closing_balance));
    }
  }

  const codes = new Set<string>([
    ...TRIAL_BALANCE_ACCOUNTS.map((a) => a.code),
    ...prevOpeningMap.keys(),
  ]);
  for (const code of codes) {
    const info = resolveAccountInfo(code);
    const opening = prevOpeningMap.get(code) || 0;
    await connection.query(
      `INSERT INTO ar_trial_balance_line
         (period_id, account_code, account_name, opening_balance, closing_balance, unmatched_opening_balance)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE account_name = VALUES(account_name)`,
      [periodId, code, info.name, opening, opening, opening]
    );
  }

  const [createdRows] = await connection.query(
    `SELECT * FROM ar_trial_balance_period WHERE id = ? LIMIT 1`,
    [periodId]
  );
  return mapPeriodRow(createdRows[0]);
}

async function getPeriodByIdOrThrow(connection: any, periodId: number): Promise<TrialBalancePeriodRecord> {
  const [rows] = await connection.query(
    `SELECT * FROM ar_trial_balance_period WHERE id = ? LIMIT 1`,
    [periodId]
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('ไม่พบงวดงบทดลองลูกหนี้ที่ระบุ');
  }
  return mapPeriodRow(rows[0]);
}

// ==========================================
// Public Service Functions
// ==========================================

export async function getTrialBalanceMeta() {
  const hospital = await getHospitalInfo().catch(() => ({
    hospitalCode: '',
    hospitalName: 'โรงพยาบาล',
    chwpart: '',
    amppart: '',
  }));
  return {
    hospital,
    groups: TRIAL_BALANCE_ACCOUNT_GROUPS,
    accounts: TRIAL_BALANCE_ACCOUNTS,
    capitationDefaultAccounts: TRIAL_BALANCE_ACCOUNTS.filter((a) => a.isCapitationZeroOut).map((a) => a.code),
  };
}

export async function listTrialBalancePeriods(): Promise<TrialBalancePeriodRecord[]> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const [rows] = await connection.query<any[]>(
      `SELECT * FROM ar_trial_balance_period ORDER BY period_ym DESC LIMIT 60`
    );
    return (Array.isArray(rows) ? rows : []).map(mapPeriodRow);
  } finally {
    connection.release();
  }
}

export async function getTrialBalancePeriodDetail(
  periodYm: string,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await ensurePeriodRow(connection, periodYm, actor);
    return await buildPeriodDetailFromConnection(connection, period);
  } finally {
    connection.release();
  }
}

async function upsertSubledgerPostingItems(
  connection: any,
  periodYm: string,
  items: Array<{
    visit_key: string;
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    hn: string;
    cid: string | null;
    patient_name: string;
    service_date: string;
    pttype: string | null;
    pttype_name: string | null;
    debtor_code: string;
    debtor_name: string;
    net_debt: number;
  }>,
  actor: string
) {
  const chunkSize = 250;
  const filtered = items.filter((it) => it.net_debt > 0.009 && it.debtor_code);
  for (let i = 0; i < filtered.length; i += chunkSize) {
    const chunk = filtered.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: unknown[] = [];
    for (const it of chunk) {
      const code = normalizeAccountCode(it.debtor_code);
      const info = resolveAccountInfo(code, it.debtor_name);
      params.push(
        it.visit_key.slice(0, 64),
        code.slice(0, 32),
        info.name.slice(0, 255),
        'MONTHLY_POSTING',
        periodYm,
        it.patient_type,
        normalizeNullableStr(it.vn, 32),
        normalizeNullableStr(it.an, 32),
        String(it.hn || '').trim().slice(0, 32),
        normalizeNullableStr(it.cid, 32),
        String(it.patient_name || '').trim().slice(0, 255),
        normalizeDateStr(it.service_date) || `${periodYm}-01`,
        normalizeNullableStr(it.pttype, 16),
        normalizeNullableStr(it.pttype_name, 255),
        roundMoney(it.net_debt),
        0,
        roundMoney(it.net_debt),
        'OPEN',
        actor || 'system'
      );
    }
    await connection.query(
      `INSERT INTO ar_subledger_item
         (visit_key, account_code, account_name, origin_type, origin_period_ym,
          patient_type, vn, an, hn, cid, patient_name, service_date,
          pttype, pttype_name, initial_debt, settled_amount, remaining_balance, status, created_by)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE
         account_name = VALUES(account_name),
         patient_name = VALUES(patient_name),
         pttype = VALUES(pttype),
         pttype_name = VALUES(pttype_name),
         initial_debt = IF(origin_type = 'MONTHLY_POSTING', VALUES(initial_debt), initial_debt),
         remaining_balance = IF(origin_type = 'MONTHLY_POSTING', GREATEST(0, VALUES(initial_debt) - settled_amount - adjusted_amount), remaining_balance)`,
      params
    );
  }
}

const parseDayMs = (dateStr: string | null | undefined): number | null => {
  if (!dateStr) return null;
  const m = String(dateStr).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};

const dayDiffAbs = (a: string | null | undefined, b: string | null | undefined): number | null => {
  const ma = parseDayMs(a);
  const mb = parseDayMs(b);
  if (ma === null || mb === null) return null;
  return Math.round(Math.abs(ma - mb) / 86400000);
};

export async function syncSubledgerSettlements(connection: any, upToDate: string) {
  const [settleRows] = await connection.query(
    `SELECT
       i.id,
       UPPER(COALESCE(i.patient_type, 'OPD')) AS patient_type,
       NULLIF(TRIM(COALESCE(i.vn, '')), '') AS vn,
       NULLIF(TRIM(COALESCE(i.an, '')), '') AS an,
       NULLIF(TRIM(COALESCE(i.hn, '')), '') AS hn,
       NULLIF(TRIM(COALESCE(i.cid, '')), '') AS cid,
       DATE_FORMAT(i.service_date, '%Y-%m-%d') AS service_date,
       i.debtor_code,
       COALESCE(i.claimable_amount, 0) AS claimable_amount,
       COALESCE(i.paid_amount, 0) AS paid_amount,
       COALESCE(i.settle_action, 'full') AS settle_action,
       DATE_FORMAT(b.transfer_date, '%Y-%m-%d') AS transfer_date
     FROM receivable_settlement_item i
     INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
     WHERE COALESCE(b.status, 'ACTIVE') = 'ACTIVE'
       AND b.transfer_date <= ?
     ORDER BY b.transfer_date ASC, i.id ASC`,
    [upToDate]
  );

  const [subRows] = await connection.query(
    `SELECT id, visit_key, account_code, origin_type, patient_type, vn, an, hn, cid,
            DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date,
            initial_debt, settled_amount, adjusted_amount, writeoff_amount, over_amount,
            status, auto_match_batch_id, notes
     FROM ar_subledger_item
     WHERE status <> 'WRITTEN_OFF'`
  );

  // Index subledger items (only those NOT settled by fast Auto-Match and NOT capitation-cleared)
  const subList = (subRows || []) as any[];
  const byVisitAcc = new Map<string, any>();
  const byAn = new Map<string, any[]>();
  const byHn = new Map<string, any[]>();
  const byCid = new Map<string, any[]>();

  const pushIdx = (map: Map<string, any[]>, k: string, row: any) => {
    if (!k) return;
    const arr = map.get(k);
    if (arr) arr.push(row);
    else map.set(k, [row]);
  };

  for (const s of subList) {
    if (s.auto_match_batch_id) continue;
    if (String(s.notes || '').includes('[ตัดเหมาสิ้นเดือน]')) continue;
    const code = normalizeAccountCode(String(s.account_code || ''));
    byVisitAcc.set(`${s.visit_key}|${code}`, s);
    pushIdx(byAn, normalizeIdentifier(s.an), s);
    pushIdx(byHn, normalizeHnKey(s.hn), s);
    pushIdx(byCid, normalizeIdentifier(s.cid), s);
  }

  // Accumulate paid, writeoff, and lastDate per matched subledger row id
  const aggBySubId = new Map<
    number,
    { paid: number; closeUnder: boolean; lastDate: string | null }
  >();
  const usedFallbackSubIds = new Set<number>();

  const accountsCompatible = (subCodeRaw: string, settleCodeRaw: string): boolean => {
    const a = normalizeAccountCode(subCodeRaw);
    const b = normalizeAccountCode(settleCodeRaw);
    if (!a || !b) return true;
    return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
  };

  for (const r of settleRows || []) {
    const pType = String(r.patient_type || 'OPD').includes('IP') ? 'IPD' : 'OPD';
    const ref = pType === 'IPD' ? (r.an || r.vn) : (r.vn || r.an);
    const settleCode = normalizeAccountCode(String(r.debtor_code || ''));
    let targetSub: any = null;

    if (ref && settleCode) {
      targetSub = byVisitAcc.get(`${pType}:${String(ref).trim()}|${settleCode}`) || null;
    }
    if (!targetSub && r.an) {
      const candidates = byAn.get(normalizeIdentifier(r.an)) || [];
      targetSub = candidates.find((c) => accountsCompatible(c.account_code, settleCode)) || candidates[0] || null;
    }
    // Fallback for OPENING_IMPORT items from 3-workbook Excel (no VN, match by HN+service_date ±1d or CID+service_date ±1d)
    if (!targetSub && r.hn) {
      const candidates = byHn.get(normalizeHnKey(r.hn)) || [];
      targetSub =
        candidates.find((c) => {
          if (usedFallbackSubIds.has(Number(c.id))) return false;
          if (!accountsCompatible(c.account_code, settleCode)) return false;
          const diff = dayDiffAbs(c.service_date, r.service_date);
          return diff !== null && diff <= 1;
        }) || null;
      if (targetSub) usedFallbackSubIds.add(Number(targetSub.id));
    }
    if (!targetSub && r.cid) {
      const candidates = byCid.get(normalizeIdentifier(r.cid)) || [];
      targetSub =
        candidates.find((c) => {
          if (usedFallbackSubIds.has(Number(c.id))) return false;
          if (!accountsCompatible(c.account_code, settleCode)) return false;
          const diff = dayDiffAbs(c.service_date, r.service_date);
          return diff !== null && diff <= 1;
        }) || null;
      if (targetSub) usedFallbackSubIds.add(Number(targetSub.id));
    }

    if (!targetSub) continue;
    const subId = Number(targetSub.id);
    const prev = aggBySubId.get(subId) || { paid: 0, closeUnder: false, lastDate: null };
    const paid = roundMoney(r.paid_amount);
    const action = String(r.settle_action || 'full');
    const closeUnder = prev.closeUnder || action === 'full' || action === 'writeoff_diff';
    const tDate = normalizeDateStr(r.transfer_date) || null;
    aggBySubId.set(subId, {
      paid: roundMoney(prev.paid + paid),
      closeUnder,
      lastDate: tDate && (!prev.lastDate || tDate > prev.lastDate) ? tDate : prev.lastDate,
    });
  }

  for (const row of subList) {
    if (row.auto_match_batch_id) continue;
    if (String(row.notes || '').includes('[ตัดเหมาสิ้นเดือน]')) continue;

    const subId = Number(row.id);
    const initialDebt = roundMoney(row.initial_debt);
    const oldWriteoff = roundMoney(row.writeoff_amount);
    // Non-settlement manual adjustments = adjusted_amount - writeoff_amount
    const baseManualAdj = roundMoney(Math.max(0, roundMoney(row.adjusted_amount) - oldWriteoff));
    const matched = aggBySubId.get(subId);

    if (!matched) {
      // Void restoration (Q14=A): if item previously had finance settlement > 0 and all active batches were voided, restore to OPEN!
      if (roundMoney(row.settled_amount) > 0.009 || roundMoney(row.over_amount) > 0.009) {
        const restoredRemaining = roundMoney(Math.max(0, initialDebt - baseManualAdj));
        const restoredStatus: SubledgerStatus = restoredRemaining <= 0.009 ? 'SETTLED' : 'OPEN';
        await connection.query(
          `UPDATE ar_subledger_item
           SET settled_amount = 0,
               over_amount = 0,
               writeoff_amount = 0,
               adjusted_amount = ?,
               remaining_balance = ?,
               status = ?,
               last_settled_date = NULL
           WHERE id = ?`,
          [baseManualAdj, restoredRemaining, restoredStatus, subId]
        );
      }
      continue;
    }

    const collectible = roundMoney(Math.max(0, initialDebt - baseManualAdj));
    const newSettled = roundMoney(Math.min(collectible, matched.paid));
    const newOver = roundMoney(Math.max(0, matched.paid - collectible));
    const rawUnder = roundMoney(Math.max(0, collectible - newSettled));
    const newWriteoff = matched.closeUnder ? rawUnder : 0;
    const newAdjusted = roundMoney(baseManualAdj + newWriteoff);
    const remaining = roundMoney(Math.max(0, initialDebt - newSettled - newAdjusted));
    const newStatus: SubledgerStatus =
      remaining <= 0.009 ? 'SETTLED' : newSettled > 0.009 || newAdjusted > 0.009 ? 'PARTIAL' : 'OPEN';

    if (
      Math.abs(newSettled - roundMoney(row.settled_amount)) >= 0.01 ||
      Math.abs(newOver - roundMoney(row.over_amount)) >= 0.01 ||
      Math.abs(newAdjusted - roundMoney(row.adjusted_amount)) >= 0.01 ||
      newStatus !== String(row.status)
    ) {
      await connection.query(
        `UPDATE ar_subledger_item
         SET settled_amount = ?,
             over_amount = ?,
             writeoff_amount = ?,
             adjusted_amount = ?,
             remaining_balance = ?,
             status = ?,
             last_settled_date = ?
         WHERE id = ?`,
        [newSettled, newOver, newWriteoff, newAdjusted, remaining, newStatus, matched.lastDate, subId]
      );
    }
  }
}

async function recalculateWithConnection(
  connection: any,
  period: TrialBalancePeriodRecord,
  actor: string,
  options?: { skipHosxpPull?: boolean; auditAction?: PeriodAuditEntry['action']; auditReason?: string }
): Promise<TrialBalancePeriodDetail> {
  if (period.status === 'LOCKED') {
    throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว กรุณาให้ผู้ดูแลระบบปลดล็อกก่อนคำนวณใหม่');
  }

  // Existing opening balances in this period
  const [existingLines] = await connection.query(
    `SELECT account_code, opening_balance, notes FROM ar_trial_balance_line WHERE period_id = ?`,
    [period.id]
  );
  const openingMap = new Map<string, number>();
  const notesMap = new Map<string, string | null>();
  for (const r of existingLines || []) {
    const code = normalizeAccountCode(String(r.account_code));
    openingMap.set(code, roundMoney(r.opening_balance));
    notesMap.set(code, r.notes ? String(r.notes) : null);
  }

  // 1) Primary Monthly Debit source: unified ar_subledger_item (MONTHLY_POSTING), fallback to legacy snapshot or HOSxP live
  const debitPostingMap = new Map<string, number>();
  let drSource = 'MONTHLY_SUBLEDGER';
  const [monthlySubRows] = await connection.query(
    `SELECT account_code, SUM(initial_debt) AS total_initial
     FROM ar_subledger_item
     WHERE origin_type = 'MONTHLY_POSTING'
       AND origin_period_ym = ?
       AND status <> 'WRITTEN_OFF'
     GROUP BY account_code`,
    [period.period_ym]
  );

  if (Array.isArray(monthlySubRows) && monthlySubRows.length > 0) {
    for (const r of monthlySubRows) {
      const code = normalizeAccountCode(String(r.account_code || ''));
      const amt = roundMoney(r.total_initial);
      if (code && amt > 0) {
        debitPostingMap.set(code, roundMoney((debitPostingMap.get(code) || 0) + amt));
      }
    }
    drSource = 'MONTHLY_SUBLEDGER';
  } else {
    const [snapRows] = await connection.query(
      `SELECT s.visit_key, s.patient_type, s.vn, s.an, s.hn, s.cid, s.patient_name,
              DATE_FORMAT(s.service_date, '%Y-%m-%d') AS service_date,
              s.pttype, s.pttype_name, s.debtor_code, s.debtor_name, s.net_debt
       FROM receivable_posting_snapshot_item s
       INNER JOIN receivable_posting_period p ON p.id = s.period_id
       WHERE p.status = 'LOCKED'
         AND s.service_date BETWEEN ? AND ?`,
      [period.start_date, period.end_date]
    );

    let postingItems: Array<{
      visit_key: string;
      patient_type: 'OPD' | 'IPD';
      vn: string | null;
      an: string | null;
      hn: string;
      cid: string | null;
      patient_name: string;
      service_date: string;
      pttype: string | null;
      pttype_name: string | null;
      debtor_code: string;
      debtor_name: string;
      net_debt: number;
    }> = [];

    if (Array.isArray(snapRows) && snapRows.length > 0) {
      const dedup = new Map<string, (typeof postingItems)[number]>();
      for (const r of snapRows) {
        const code = normalizeAccountCode(String(r.debtor_code || ''));
        if (!code) continue;
        dedup.set(String(r.visit_key), {
          visit_key: String(r.visit_key),
          patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
          vn: r.vn ? String(r.vn) : null,
          an: r.an ? String(r.an) : null,
          hn: String(r.hn || ''),
          cid: r.cid ? String(r.cid) : null,
          patient_name: String(r.patient_name || ''),
          service_date: normalizeDateStr(r.service_date),
          pttype: r.pttype ? String(r.pttype) : null,
          pttype_name: r.pttype_name ? String(r.pttype_name) : null,
          debtor_code: code,
          debtor_name: String(r.debtor_name || ''),
          net_debt: roundMoney(r.net_debt),
        });
      }
      postingItems = Array.from(dedup.values());
      drSource = 'POSTING_PERIOD';
    } else if (!options?.skipHosxpPull) {
      try {
        const hosxpItems = await fetchCurrentHosxpReceivableItems(period.start_date, period.end_date, 'ALL');
        postingItems = hosxpItems.map((it) => ({
          visit_key: it.visit_key,
          patient_type: it.patient_type,
          vn: it.vn,
          an: it.an,
          hn: it.hn,
          cid: it.cid,
          patient_name: it.patient_name,
          service_date: it.service_date,
          pttype: it.pttype,
          pttype_name: it.pttype_name,
          debtor_code: normalizeAccountCode(it.debtor_code),
          debtor_name: it.debtor_name,
          net_debt: roundMoney(it.net_debt),
        }));
        drSource = postingItems.length > 0 ? 'HOSXP_LIVE' : 'NONE';
      } catch {
        drSource = period.dr_source || 'NONE';
      }
    } else {
      drSource = period.dr_source || 'NONE';
    }

    for (const it of postingItems) {
      if (it.net_debt <= 0) continue;
      debitPostingMap.set(it.debtor_code, roundMoney((debitPostingMap.get(it.debtor_code) || 0) + it.net_debt));
    }

    if (postingItems.length > 0 && !options?.skipHosxpPull) {
      await upsertSubledgerPostingItems(connection, period.period_ym, postingItems, actor);
    }
  }

  // 2) Adjustment memos issued within this month
  const debitAdjMap = new Map<string, number>();
  const creditAdjMap = new Map<string, number>();
  const [memoRows] = await connection.query(
    `SELECT summary_by_account_json
     FROM receivable_adjustment_memo
     WHERE status = 'ISSUED'
       AND memo_date BETWEEN ? AND ?`,
    [period.start_date, period.end_date]
  );
  for (const m of memoRows || []) {
    try {
      const list = typeof m.summary_by_account_json === 'string'
        ? JSON.parse(m.summary_by_account_json)
        : m.summary_by_account_json;
      if (!Array.isArray(list)) continue;
      for (const acc of list) {
        const code = normalizeAccountCode(String(acc.debtor_code || ''));
        if (!code || code === '-') continue;
        const inc = roundMoney(acc.increase_amount);
        const dec = roundMoney(acc.decrease_amount);
        if (inc > 0) debitAdjMap.set(code, roundMoney((debitAdjMap.get(code) || 0) + inc));
        if (dec > 0) creditAdjMap.set(code, roundMoney((creditAdjMap.get(code) || 0) + dec));
      }
    } catch {
      // skip malformed memo json
    }
  }

  // 3) Settlements transferred within this month
  const creditSettleMap = new Map<string, number>();
  const [settleRows] = await connection.query(
    `SELECT
       i.debtor_code,
       SUM(
         CASE
           WHEN i.settle_action = 'full' THEN COALESCE(i.claimable_amount, 0)
           ELSE COALESCE(i.paid_amount, 0)
         END
       ) AS settled_total
     FROM receivable_settlement_item i
     INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
     WHERE b.status = 'ACTIVE'
       AND b.transfer_date BETWEEN ? AND ?
     GROUP BY i.debtor_code`,
    [period.start_date, period.end_date]
  );
  for (const r of settleRows || []) {
    const code = normalizeAccountCode(String(r.debtor_code || ''));
    if (!code) continue;
    creditSettleMap.set(code, roundMoney((creditSettleMap.get(code) || 0) + roundMoney(r.settled_total)));
  }

  // 4) Manual & capitation entries for this period (only ACTIVE entries)
  const [manualRows] = await connection.query(
    `SELECT account_code, entry_type, amount
     FROM ar_trial_balance_manual_entry
     WHERE period_id = ?
       AND COALESCE(status, 'ACTIVE') = 'ACTIVE'`,
    [period.id]
  );
  const capClearedSet = new Set<string>();
  for (const m of manualRows || []) {
    const code = normalizeAccountCode(String(m.account_code || ''));
    const amt = roundMoney(m.amount);
    if (m.entry_type === 'MANUAL_DEBIT') {
      debitAdjMap.set(code, roundMoney((debitAdjMap.get(code) || 0) + amt));
    } else if (m.entry_type === 'CAPITATION_CLEAR') {
      creditAdjMap.set(code, roundMoney((creditAdjMap.get(code) || 0) + amt));
      capClearedSet.add(code);
    } else {
      creditAdjMap.set(code, roundMoney((creditAdjMap.get(code) || 0) + amt));
    }
  }

  // 5) Sync subledger settlements up to end_date and compute itemized opening totals
  await syncSubledgerSettlements(connection, period.end_date);

  const [itemizedRows] = await connection.query(
    `SELECT account_code, SUM(remaining_balance) AS opening_item_total
     FROM ar_subledger_item
     WHERE status IN ('OPEN', 'PARTIAL')
       AND (
         origin_type IN ('OPENING_IMPORT', 'OPENING_HOSXP')
         OR origin_period_ym < ?
       )
       AND service_date < ?
     GROUP BY account_code`,
    [period.period_ym, period.start_date]
  );
  const itemizedOpeningMap = new Map<string, number>();
  for (const r of itemizedRows || []) {
    const code = normalizeAccountCode(String(r.account_code || ''));
    itemizedOpeningMap.set(code, roundMoney(r.opening_item_total));
  }

  // Upsert all accounts
  const allCodes = new Set<string>([
    ...TRIAL_BALANCE_ACCOUNTS.map((a) => a.code),
    ...openingMap.keys(),
    ...debitPostingMap.keys(),
    ...debitAdjMap.keys(),
    ...creditSettleMap.keys(),
    ...creditAdjMap.keys(),
    ...itemizedOpeningMap.keys(),
  ]);

  for (const code of allCodes) {
    const info = resolveAccountInfo(code);
    const opening = openingMap.get(code) || 0;
    const drPosting = debitPostingMap.get(code) || 0;
    const drAdj = debitAdjMap.get(code) || 0;
    const crSettle = creditSettleMap.get(code) || 0;
    const crAdj = creditAdjMap.get(code) || 0;
    const itemizedOpening = itemizedOpeningMap.get(code) || 0;
    const metrics = computeTrialBalanceLineMetrics({
      openingBalance: opening,
      debitPosting: drPosting,
      debitAdjustment: drAdj,
      creditSettlement: crSettle,
      creditAdjustment: crAdj,
      itemizedOpeningTotal: itemizedOpening,
    });

    await connection.query(
      `INSERT INTO ar_trial_balance_line
         (period_id, account_code, account_name, opening_balance,
          debit_posting, debit_adjustment, credit_settlement, credit_adjustment,
          closing_balance, itemized_opening_total, unmatched_opening_balance,
          is_capitation_cleared, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         account_name = VALUES(account_name),
         debit_posting = VALUES(debit_posting),
         debit_adjustment = VALUES(debit_adjustment),
         credit_settlement = VALUES(credit_settlement),
         credit_adjustment = VALUES(credit_adjustment),
         closing_balance = VALUES(closing_balance),
         itemized_opening_total = VALUES(itemized_opening_total),
         unmatched_opening_balance = VALUES(unmatched_opening_balance),
         is_capitation_cleared = VALUES(is_capitation_cleared)`,
      [
        period.id,
        code,
        info.name,
        opening,
        drPosting,
        drAdj,
        crSettle,
        crAdj,
        metrics.closingBalance,
        itemizedOpening,
        metrics.unmatchedOpeningBalance,
        capClearedSet.has(code) ? 1 : 0,
        notesMap.get(code) ?? null,
      ]
    );
  }

  if (!options?.skipHosxpPull) {
    await connection.query(
      `UPDATE ar_trial_balance_period SET dr_source = ? WHERE id = ?`,
      [drSource, period.id]
    );
    period.dr_source = drSource;
  }

  if (options?.auditAction) {
    await appendAuditEntry(connection, period.id, period.audit_log, {
      action: options.auditAction,
      by: actor || 'system',
      at: new Date().toISOString(),
      reason: options.auditReason,
    });
  }

  const refreshed = await getPeriodByIdOrThrow(connection, period.id);
  return await buildPeriodDetailFromConnection(connection, refreshed);
}

export async function recalculateTrialBalancePeriod(
  periodId: number,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    return await recalculateWithConnection(connection, period, actor, {
      auditAction: 'RECALCULATE',
      auditReason: 'คำนวณยอด Dr./Cr. และรายตัวค้างรับอัตโนมัติ',
    });
  } finally {
    connection.release();
  }
}

export async function saveOpeningBalances(
  periodId: number,
  items: Array<{ account_code: string; account_name?: string; opening_balance: number; notes?: string | null }>,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('ไม่มีรายการยอดยกมาที่ต้องการบันทึก');
  }
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถแก้ไขยอดยกมาได้');
    }

    for (const item of items) {
      const code = normalizeAccountCode(item.account_code);
      if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(code)) continue;
      const info = resolveAccountInfo(code, item.account_name);
      const opening = roundMoney(item.opening_balance);
      await connection.query(
        `INSERT INTO ar_trial_balance_line
           (period_id, account_code, account_name, opening_balance, closing_balance, unmatched_opening_balance, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           account_name = VALUES(account_name),
           opening_balance = VALUES(opening_balance),
           notes = COALESCE(VALUES(notes), notes)`,
        [
          period.id,
          code,
          info.name,
          opening,
          opening,
          opening,
          item.notes !== undefined ? normalizeNullableStr(item.notes, 500) : null,
        ]
      );
    }

    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'OPENING_SAVE',
      auditReason: `บันทึกยอดยกมาตั้งต้น ${items.length} บัญชี`,
    });
  } finally {
    connection.release();
  }
}

export async function importOpeningSubledgerItems(
  periodId: number,
  items: OpeningSubledgerImportInput[],
  actor: string,
  originType: SubledgerOriginType = 'OPENING_IMPORT',
  options?: { updateOpeningBalances?: boolean }
): Promise<{ imported_count: number; updated_opening_accounts: number; detail: TrialBalancePeriodDetail }> {
  await ensureRepstmTables();
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('ไม่พบรายการผู้ป่วยค้างรับที่ต้องการนำเข้า');
  }

  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถนำเข้ารายตัวได้');
    }

    let importedCount = 0;
    const openingRemainingByAccount = new Map<string, number>();

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const code = normalizeAccountCode(it.account_code);
      if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(code)) continue;
      const hn = String(it.hn || '').trim();
      const initialDebt = roundMoney(it.initial_debt);
      if (!hn || initialDebt <= 0) continue;

      const patientType: 'OPD' | 'IPD' = it.patient_type === 'IPD' || (!!it.an && !it.vn) ? 'IPD' : 'OPD';
      const vn = normalizeNullableStr(it.vn, 32);
      const an = normalizeNullableStr(it.an, 32);
      const serviceDate = normalizeDateStr(it.service_date) || period.start_date;
      const rowSuffix = it.row_number ? `R${it.row_number}` : `${i + 1}`;
      const visitKey = it.is_batch_item
        ? `BATCH:${code}:${serviceDate}:${rowSuffix}`
        : patientType === 'IPD' && an
          ? `IPD:${an}`
          : vn
            ? `OPD:${vn}`
            : `IMP:${hn}:${serviceDate}:${rowSuffix}`;
      const info = resolveAccountInfo(code);
      const settled = Math.min(initialDebt, Math.max(0, roundMoney(it.settled_amount || 0)));
      const writeoff = Math.max(0, roundMoney(it.writeoff_amount || 0));
      const remaining = roundMoney(Math.max(0, initialDebt - settled));
      const status: SubledgerStatus = remaining <= 0.009 ? 'SETTLED' : settled > 0.009 ? 'PARTIAL' : 'OPEN';

      await connection.query(
        `INSERT INTO ar_subledger_item
           (visit_key, account_code, account_name, origin_type, origin_period_ym,
            patient_type, vn, an, hn, cid, patient_name, service_date,
            pttype, pttype_name, initial_debt, settled_amount, remaining_balance,
            status, notes, counterparty_name, doc_no, rep_no, writeoff_amount,
            source_sheet, date_anomaly, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           account_name = VALUES(account_name),
           origin_type = VALUES(origin_type),
           patient_name = VALUES(patient_name),
           pttype = VALUES(pttype),
           pttype_name = VALUES(pttype_name),
           initial_debt = VALUES(initial_debt),
           settled_amount = GREATEST(settled_amount, VALUES(settled_amount)),
           remaining_balance = GREATEST(0, VALUES(initial_debt) - GREATEST(settled_amount, VALUES(settled_amount)) - adjusted_amount),
           status = IF(GREATEST(0, VALUES(initial_debt) - GREATEST(settled_amount, VALUES(settled_amount)) - adjusted_amount) <= 0.009, 'SETTLED', IF(GREATEST(settled_amount, VALUES(settled_amount)) > 0.009, 'PARTIAL', 'OPEN')),
           notes = COALESCE(VALUES(notes), notes),
           counterparty_name = COALESCE(VALUES(counterparty_name), counterparty_name),
           doc_no = COALESCE(VALUES(doc_no), doc_no),
           rep_no = COALESCE(VALUES(rep_no), rep_no),
           writeoff_amount = GREATEST(writeoff_amount, VALUES(writeoff_amount)),
           source_sheet = COALESCE(VALUES(source_sheet), source_sheet),
           date_anomaly = COALESCE(VALUES(date_anomaly), date_anomaly)`,
        [
          visitKey.slice(0, 64),
          code.slice(0, 32),
          info.name.slice(0, 255),
          originType,
          period.period_ym,
          patientType,
          vn,
          an,
          hn.slice(0, 32),
          normalizeNullableStr(it.cid, 32),
          String(it.patient_name || `HN ${hn}`).trim().slice(0, 255),
          serviceDate,
          normalizeNullableStr(it.pttype, 16),
          normalizeNullableStr(it.pttype_name, 255),
          initialDebt,
          settled,
          remaining,
          status,
          normalizeNullableStr(it.notes, 500),
          normalizeNullableStr(it.counterparty_name, 255),
          normalizeNullableStr(it.doc_no, 64),
          normalizeNullableStr(it.rep_no, 64),
          writeoff,
          normalizeNullableStr(it.source_sheet, 100),
          normalizeNullableStr(it.date_anomaly, 32),
          actor || 'system',
        ]
      );
      importedCount += 1;
      openingRemainingByAccount.set(
        code,
        roundMoney((openingRemainingByAccount.get(code) || 0) + remaining)
      );
    }

    let updatedOpeningAccounts = 0;
    if (options?.updateOpeningBalances && openingRemainingByAccount.size > 0) {
      for (const [code, openingTotal] of openingRemainingByAccount.entries()) {
        const info = resolveAccountInfo(code);
        await connection.query(
          `INSERT INTO ar_trial_balance_line
             (period_id, account_code, account_name, opening_balance, closing_balance, unmatched_opening_balance)
           VALUES (?, ?, ?, ?, ?, 0)
           ON DUPLICATE KEY UPDATE
             account_name = VALUES(account_name),
             opening_balance = VALUES(opening_balance)`,
          [period.id, code, info.name, openingTotal, openingTotal]
        );
        updatedOpeningAccounts += 1;
      }
    }

    const detail = await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'OPENING_SAVE',
      auditReason: options?.updateOpeningBalances
        ? `นำเข้ารายตัวจาก Excel ${importedCount} รายการ และตั้งยอดยกมาคุม ${updatedOpeningAccounts} บัญชี`
        : `นำเข้ารายตัวค้างรับเก่า ${importedCount} รายการ (${originType})`,
    });
    return { imported_count: importedCount, updated_opening_accounts: updatedOpeningAccounts, detail };
  } finally {
    connection.release();
  }
}

export async function previewMultiSheetWorkbookImport(
  periodId: number,
  payload: {
    fileName?: string;
    sheets: WorkbookParseInputSheet[];
    sheetAccountOverrides?: Record<string, string>;
    includeNegativeBalances?: boolean;
  }
): Promise<WorkbookParseResult> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    return parseArWorkbookSheets({
      fileName: payload.fileName,
      sheets: payload.sheets,
      sheetAccountOverrides: payload.sheetAccountOverrides,
      defaultDate: period.start_date,
      includeNegativeBalances: payload.includeNegativeBalances,
    });
  } finally {
    connection.release();
  }
}

export async function commitMultiSheetWorkbookImport(
  periodId: number,
  payload: {
    fileName?: string;
    sheets: WorkbookParseInputSheet[];
    sheetAccountOverrides?: Record<string, string>;
    includeNegativeBalances?: boolean;
    updateOpeningBalances?: boolean;
  },
  actor: string
): Promise<{
  imported_count: number;
  updated_opening_accounts: number;
  parse_totals: WorkbookParseResult['totals'];
  detail: TrialBalancePeriodDetail;
}> {
  const parsed = await previewMultiSheetWorkbookImport(periodId, payload);
  if (parsed.items.length === 0) {
    throw new Error('ไม่พบรายการค้างรับที่จับคู่รหัสบัญชีได้ในไฟล์ Excel นี้');
  }
  const result = await importOpeningSubledgerItems(
    periodId,
    parsed.items,
    actor,
    'OPENING_IMPORT',
    { updateOpeningBalances: Boolean(payload.updateOpeningBalances) }
  );
  return {
    imported_count: result.imported_count,
    updated_opening_accounts: result.updated_opening_accounts,
    parse_totals: parsed.totals,
    detail: result.detail,
  };
}

export async function previewUnsettledHosxpHistory(options: {
  startDate: string;
  endDate: string;
  accountCode?: string;
  patientScope?: 'ALL' | 'OPD' | 'IPD';
  limit?: number;
}) {
  await ensureRepstmTables();
  const sDate = normalizeDateStr(options.startDate);
  const eDate = normalizeDateStr(options.endDate);
  if (!sDate || !eDate) {
    throw new Error('กรุณาระบุช่วงวันที่ย้อนหลังให้ถูกต้อง');
  }
  const targetAccount = options.accountCode ? normalizeAccountCode(options.accountCode) : '';
  const scope = options.patientScope || 'ALL';
  const maxRows = Math.min(Math.max(Number(options.limit) || 500, 10), 2000);

  const hosxpItems = await fetchCurrentHosxpReceivableItems(sDate, eDate, scope);

  const repConn = await getRepstmConnection();
  try {
    // Load already settled keys
    const [settledRows] = await repConn.query<any[]>(
      `SELECT UPPER(COALESCE(i.patient_type, 'OPD')) AS patient_type,
              NULLIF(TRIM(COALESCE(i.vn, '')), '') AS vn,
              NULLIF(TRIM(COALESCE(i.an, '')), '') AS an
       FROM receivable_settlement_item i
       INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
       WHERE b.status = 'ACTIVE' AND i.settle_action = 'full'`
    );
    const settledKeys = new Set<string>();
    for (const r of settledRows || []) {
      const pType = String(r.patient_type || 'OPD').includes('IP') ? 'IPD' : 'OPD';
      const ref = pType === 'IPD' ? (r.an || r.vn) : (r.vn || r.an);
      if (ref) settledKeys.add(`${pType}:${String(ref).trim()}`);
    }

    // Load already imported subledger keys
    const [existingSubRows] = await repConn.query<any[]>(
      `SELECT visit_key, account_code FROM ar_subledger_item`
    );
    const existingKeys = new Set<string>(
      (existingSubRows || []).map((r: any) => `${r.visit_key}|${normalizeAccountCode(String(r.account_code))}`)
    );

    const preview: Array<{
      visit_key: string;
      account_code: string;
      account_name: string;
      patient_type: 'OPD' | 'IPD';
      vn: string | null;
      an: string | null;
      hn: string;
      cid: string | null;
      patient_name: string;
      service_date: string;
      pttype: string;
      pttype_name: string;
      initial_debt: number;
      settled_amount: number;
    }> = [];
    for (const it of hosxpItems) {
      if (it.net_debt <= 0.009) continue;
      if (settledKeys.has(it.visit_key)) continue;
      const resolved = resolveDebtorForPttype(it.pttype, it.patient_type === 'IPD');
      const code = normalizeAccountCode(it.debtor_code || resolved.debtorCode);
      if (targetAccount && code !== targetAccount) continue;
      if (existingKeys.has(`${it.visit_key}|${code}`)) continue;

      preview.push({
        visit_key: it.visit_key,
        account_code: code,
        account_name: resolveAccountInfo(code, it.debtor_name).name,
        patient_type: it.patient_type,
        vn: it.vn,
        an: it.an,
        hn: it.hn,
        cid: it.cid,
        patient_name: it.patient_name,
        service_date: it.service_date,
        pttype: it.pttype,
        pttype_name: it.pttype_name,
        initial_debt: roundMoney(it.net_debt),
        settled_amount: 0,
      });
      if (preview.length >= maxRows) break;
    }

    return preview;
  } finally {
    repConn.release();
  }
}

export async function applyCapitationZeroOut(
  periodId: number,
  accountCodes: string[] | undefined,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const targetCodes = (Array.isArray(accountCodes) && accountCodes.length > 0
    ? accountCodes
    : TRIAL_BALANCE_ACCOUNTS.filter((a) => a.isCapitationZeroOut).map((a) => a.code)
  ).map(normalizeAccountCode);

  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถตัดเหมาสิ้นเดือนได้');
    }

    if (targetCodes.length > 0) {
      await connection.query(
        `DELETE FROM ar_trial_balance_manual_entry
         WHERE period_id = ?
           AND entry_type = 'CAPITATION_CLEAR'
           AND account_code IN (${targetCodes.map(() => '?').join(',')})`,
        [period.id, ...targetCodes]
      );
    }

    // Recalculate without old capitation clears to get exact balance to clear
    const detailBefore = await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
    });

    const clearedSummary: string[] = [];
    for (const code of targetCodes) {
      const line = detailBefore.lines.find((l) => l.account_code === code);
      if (!line) continue;
      if (line.closing_balance > 0.009) {
        await connection.query(
          `INSERT INTO ar_trial_balance_manual_entry
             (period_id, account_code, entry_type, amount, entry_date, ref_no, description, created_by)
           VALUES (?, ?, 'CAPITATION_CLEAR', ?, ?, ?, ?, ?)`,
          [
            period.id,
            code,
            line.closing_balance,
            period.end_date,
            `CAP-${period.period_ym}`,
            `ตัดเหมา/ปรับปรุงปิดงวดสิ้นเดือน (${line.account_name})`,
            actor || 'system',
          ]
        );
        clearedSummary.push(`${code}: ${line.closing_balance.toFixed(2)}`);
      }
      // Close individual subledger items of capitation accounts in this month so they don't linger into Aging/Auto-Match (Q13=A)
      await connection.query(
        `UPDATE ar_subledger_item
         SET adjusted_amount = GREATEST(0, initial_debt - settled_amount),
             remaining_balance = 0,
             status = 'SETTLED',
             last_settled_date = ?,
             notes = LEFT(CONCAT_WS(' | ', notes, '[ตัดเหมาสิ้นเดือน]'), 500)
         WHERE account_code = ?
           AND status IN ('OPEN', 'PARTIAL')
           AND service_date <= ?`,
        [period.end_date, code, period.end_date]
      );
    }

    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'CAPITATION_CLEAR',
      auditReason: clearedSummary.length > 0
        ? `ตัดเหมาสิ้นเดือน ${clearedSummary.join(', ')}`
        : 'ไม่มียอดคงเหลือให้ตัดเหมาสิ้นเดือน',
    });
  } finally {
    connection.release();
  }
}

export async function addManualEntry(
  periodId: number,
  payload: {
    account_code: string;
    entry_type: TrialBalanceManualEntryType;
    amount: number;
    entry_date?: string;
    ref_no?: string | null;
    description?: string | null;
  },
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const code = normalizeAccountCode(payload.account_code);
  if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(code)) {
    throw new Error('รหัสบัญชีไม่ถูกต้อง');
  }
  const amount = roundMoney(payload.amount);
  if (amount <= 0) {
    throw new Error('จำนวนเงินต้องมากกว่า 0');
  }
  const allowedTypes: TrialBalanceManualEntryType[] = [
    'CAPITATION_CLEAR',
    'MANUAL_DEBIT',
    'MANUAL_CREDIT',
    'UNMATCHED_CLEAR',
  ];
  if (!allowedTypes.includes(payload.entry_type)) {
    throw new Error('ประเภทรายการปรับปรุงไม่ถูกต้อง');
  }

  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถเพิ่มรายการปรับปรุงได้');
    }
    const entryDate = normalizeDateStr(payload.entry_date) || period.end_date;
    await connection.query(
      `INSERT INTO ar_trial_balance_manual_entry
         (period_id, account_code, entry_type, amount, entry_date, ref_no, description, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        period.id,
        code,
        payload.entry_type,
        amount,
        entryDate,
        normalizeNullableStr(payload.ref_no, 128),
        normalizeNullableStr(payload.description, 500),
        actor || 'system',
      ]
    );
    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
    });
  } finally {
    connection.release();
  }
}

export async function deleteManualEntry(
  periodId: number,
  entryId: number,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถลบรายการปรับปรุงได้');
    }
    await connection.query(
      `DELETE FROM ar_trial_balance_manual_entry WHERE id = ? AND period_id = ?`,
      [entryId, period.id]
    );
    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
    });
  } finally {
    connection.release();
  }
}

export async function getAccountSubledger(
  periodId: number,
  rawAccountCode: string
): Promise<AccountSubledgerDetail> {
  await ensureRepstmTables();
  const accountCode = normalizeAccountCode(rawAccountCode);
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    const detail = await buildPeriodDetailFromConnection(connection, period);
    const line = detail.lines.find((l) => l.account_code === accountCode) || {
      period_id: period.id,
      account_code: accountCode,
      account_name: resolveAccountInfo(accountCode).name,
      group_code: resolveAccountInfo(accountCode).groupCode,
      parent_code: null,
      control_register: resolveAccountInfo(accountCode).controlRegister,
      is_capitation_zero_out: false,
      opening_balance: 0,
      debit_posting: 0,
      debit_adjustment: 0,
      debit_manual: 0,
      total_debit: 0,
      credit_settlement: 0,
      credit_adjustment: 0,
      credit_manual: 0,
      credit_capitation: 0,
      total_credit: 0,
      closing_balance: 0,
      itemized_opening_total: 0,
      unmatched_opening_balance: 0,
      is_capitation_cleared: false,
      notes: null,
    };

    const [rows] = await connection.query<any[]>(
      `SELECT *
       FROM ar_subledger_item
       WHERE account_code = ?
         AND status IN ('OPEN', 'PARTIAL')
         AND service_date <= ?
       ORDER BY service_date ASC, id ASC`,
      [accountCode, period.end_date]
    );

    const items: SubledgerItemRecord[] = (rows || []).map((r: any) => ({
      id: Number(r.id),
      visit_key: String(r.visit_key || ''),
      account_code: String(r.account_code || accountCode),
      account_name: String(r.account_name || line.account_name),
      origin_type: String(r.origin_type || 'MONTHLY_POSTING') as SubledgerOriginType,
      origin_period_ym: String(r.origin_period_ym || ''),
      patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
      vn: r.vn ? String(r.vn) : null,
      an: r.an ? String(r.an) : null,
      hn: String(r.hn || ''),
      cid: r.cid ? String(r.cid) : null,
      patient_name: String(r.patient_name || ''),
      service_date: normalizeDateStr(r.service_date),
      pttype: r.pttype ? String(r.pttype) : null,
      pttype_name: r.pttype_name ? String(r.pttype_name) : null,
      initial_debt: roundMoney(r.initial_debt),
      settled_amount: roundMoney(r.settled_amount),
      adjusted_amount: roundMoney(r.adjusted_amount),
      remaining_balance: roundMoney(r.remaining_balance),
      status: String(r.status || 'OPEN') as SubledgerStatus,
      last_settled_date: r.last_settled_date ? normalizeDateStr(r.last_settled_date) : null,
      notes: r.notes ? String(r.notes) : null,
      counterparty_name: r.counterparty_name ? String(r.counterparty_name) : null,
      doc_no: r.doc_no ? String(r.doc_no) : null,
      rep_no: r.rep_no ? String(r.rep_no) : null,
      writeoff_amount: roundMoney(r.writeoff_amount),
      over_amount: roundMoney(r.over_amount),
      auto_match_batch_id: r.auto_match_batch_id ? String(r.auto_match_batch_id) : null,
      source_sheet: r.source_sheet ? String(r.source_sheet) : null,
      date_anomaly: (r.date_anomaly ? String(r.date_anomaly) : null) as DateAnomalyFlag,
    }));

    const itemizedTotalRemaining = roundMoney(
      items.reduce((sum, it) => sum + it.remaining_balance, 0)
    );
    const unmatchedOpeningBalance = roundMoney(line.unmatched_opening_balance);
    if (Math.abs(unmatchedOpeningBalance) >= 0.01) {
      items.push({
        visit_key: `UNMATCHED:${accountCode}`,
        account_code: accountCode,
        account_name: line.account_name,
        origin_type: 'OPENING_IMPORT',
        origin_period_ym: period.period_ym,
        patient_type: 'OPD',
        vn: null,
        an: null,
        hn: '-',
        cid: null,
        patient_name: 'ยอดยกมารอแจกแจงรายตัว (Unmatched Opening)',
        service_date: period.start_date,
        pttype: null,
        pttype_name: null,
        initial_debt: unmatchedOpeningBalance,
        settled_amount: 0,
        adjusted_amount: 0,
        remaining_balance: unmatchedOpeningBalance,
        status: 'OPEN',
        last_settled_date: null,
        notes: 'ส่วนต่างระหว่างยอดคุมในงบทดลองกับรายการผู้ป่วยที่จับคู่ได้แล้ว',
        is_unmatched_opening: true,
      });
    }

    const reconciledTotal = roundMoney(itemizedTotalRemaining + unmatchedOpeningBalance);
    return {
      period,
      line,
      items,
      itemized_total_remaining: itemizedTotalRemaining,
      unmatched_opening_balance: unmatchedOpeningBalance,
      reconciled_total: reconciledTotal,
      is_reconciled: Math.abs(reconciledTotal - line.closing_balance) < 0.05,
    };
  } finally {
    connection.release();
  }
}

export async function lockTrialBalancePeriod(
  periodId: number,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีอยู่แล้ว');
    }

    const nowIso = new Date().toISOString();
    const nextLog: PeriodAuditEntry[] = [
      ...period.audit_log,
      { action: 'LOCK' as const, by: actor || 'system', at: nowIso, reason: 'ปิดงวดส่งงานบัญชี' },
    ].slice(-100);

    await connection.query(
      `UPDATE ar_trial_balance_period
       SET status = 'LOCKED', locked_by = ?, locked_at = NOW(), audit_log_json = ?
       WHERE id = ?`,
      [actor || 'system', JSON.stringify(nextLog), period.id]
    );

    // Propagate closing_balance to next month's opening_balance if next month exists and is OPEN
    const nextYm = getNextPeriodYm(period.period_ym);
    const [nextRows] = await connection.query<any[]>(
      `SELECT id, status FROM ar_trial_balance_period WHERE period_ym = ? LIMIT 1`,
      [nextYm]
    );
    if (Array.isArray(nextRows) && nextRows.length > 0 && String(nextRows[0].status) === 'OPEN') {
      const nextPeriodId = Number(nextRows[0].id);
      const [lines] = await connection.query<any[]>(
        `SELECT account_code, account_name, closing_balance FROM ar_trial_balance_line WHERE period_id = ?`,
        [period.id]
      );
      for (const l of lines || []) {
        await connection.query(
          `INSERT INTO ar_trial_balance_line
             (period_id, account_code, account_name, opening_balance, closing_balance, unmatched_opening_balance)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             opening_balance = VALUES(opening_balance)`,
          [nextPeriodId, l.account_code, l.account_name, roundMoney(l.closing_balance), roundMoney(l.closing_balance), roundMoney(l.closing_balance)]
        );
      }
      const nextPeriod = await getPeriodByIdOrThrow(connection, nextPeriodId);
      await recalculateWithConnection(connection, nextPeriod, actor, { skipHosxpPull: true });
    }

    const updated = await getPeriodByIdOrThrow(connection, period.id);
    return await buildPeriodDetailFromConnection(connection, updated);
  } finally {
    connection.release();
  }
}

// ==========================================
// Phase 2: Auto-Match REP/STM & Cross-Account Reclassification
// ==========================================

const chunkArray = <T,>(arr: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

export async function previewSubledgerAutoMatch(
  periodId: number,
  options?: {
    accountCode?: string;
    sources?: Array<'STM' | 'REP'>;
    maxDateDiffDays?: number;
    limit?: number;
  }
): Promise<AutoMatchSummary> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    const limit = Math.min(5000, Math.max(50, Number(options?.limit) || 2000));
    const filterAccount = options?.accountCode ? normalizeAccountCode(options.accountCode) : '';
    const sources: Array<'STM' | 'REP'> =
      Array.isArray(options?.sources) && options.sources.length > 0 ? options.sources : ['STM', 'REP'];

    const params: unknown[] = [period.end_date];
    let sql = `SELECT id, visit_key, account_code, account_name, patient_type,
                      hn, an, vn, cid, patient_name, service_date, rep_no,
                      initial_debt, settled_amount, adjusted_amount, remaining_balance
               FROM ar_subledger_item
               WHERE status IN ('OPEN', 'PARTIAL')
                 AND remaining_balance > 0.005
                 AND service_date <= ?`;
    if (filterAccount) {
      sql += ` AND account_code = ?`;
      params.push(filterAccount);
    }
    sql += ` ORDER BY service_date ASC, id ASC LIMIT ?`;
    params.push(limit);

    const [itemRows] = await connection.query<any[]>(sql, params);
    const subledgerItems: AutoMatchSubledgerInput[] = (itemRows || []).map((r: any) => ({
      id: Number(r.id),
      visit_key: String(r.visit_key || ''),
      account_code: String(r.account_code || ''),
      account_name: String(r.account_name || ''),
      patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
      hn: String(r.hn || ''),
      an: r.an ? String(r.an) : null,
      vn: r.vn ? String(r.vn) : null,
      cid: r.cid ? String(r.cid) : null,
      patient_name: String(r.patient_name || ''),
      service_date: normalizeDateStr(r.service_date),
      rep_no: r.rep_no ? String(r.rep_no) : null,
      initial_debt: roundMoney(r.initial_debt),
      settled_amount: roundMoney(r.settled_amount),
      adjusted_amount: roundMoney(r.adjusted_amount),
      remaining_balance: roundMoney(r.remaining_balance),
    }));

    if (subledgerItems.length === 0) {
      return matchSubledgerWithPayments([], []);
    }

    // Collect distinct AN, HN (with/without leading zeros), and CID values for targeted SQL lookup
    const anSet = new Set<string>();
    const hnSet = new Set<string>();
    const cidSet = new Set<string>();

    for (const it of subledgerItems) {
      if (it.an && it.an !== '-') anSet.add(it.an.trim());
      if (it.hn && it.hn !== '-' && !it.hn.startsWith('BATCH-')) {
        const rawHn = it.hn.trim();
        hnSet.add(rawHn);
        const stripped = rawHn.replace(/^0+/, '');
        if (stripped) {
          hnSet.add(stripped);
          hnSet.add(stripped.padStart(7, '0'));
          hnSet.add(stripped.padStart(9, '0'));
        }
      }
      if (it.cid && it.cid !== '-') cidSet.add(it.cid.trim());
    }

    const candidates: PaymentMatchCandidate[] = [];
    const seenStm = new Set<number>();
    const seenRep = new Set<number>();

    const fetchByColumn = async (
      table: 'repstm_statement_data' | 'rep_data',
      col: 'an' | 'hn' | 'pid',
      values: string[]
    ) => {
      if (values.length === 0) return;
      for (const batch of chunkArray(values, 400)) {
        const placeholders = batch.map(() => '?').join(',');
        if (table === 'repstm_statement_data') {
          const [rows] = await connection.query<any[]>(
            `SELECT id, statement_no, hn, an, vn, pid, service_datetime, senddate,
                    paid_amount, amount, filename
             FROM repstm_statement_data
             WHERE ${col} IN (${placeholders})
               AND (COALESCE(paid_amount, 0) > 0 OR COALESCE(amount, 0) > 0)`,
            batch
          );
          for (const r of rows || []) {
            const id = Number(r.id);
            if (seenStm.has(id)) continue;
            seenStm.add(id);
            const paid = roundMoney(Number(r.paid_amount) > 0 ? r.paid_amount : r.amount);
            if (paid <= 0) continue;
            candidates.push({
              source: 'STM',
              source_id: id,
              ref_no: String(r.statement_no || `STM-${id}`),
              hn: r.hn ? String(r.hn) : null,
              an: r.an ? String(r.an) : null,
              vn: r.vn ? String(r.vn) : null,
              cid: r.pid ? String(r.pid) : null,
              service_date: normalizeDateStr(r.service_datetime || r.senddate),
              paid_amount: paid,
              transfer_date: normalizeDateStr(r.senddate || r.service_datetime),
              filename: String(r.filename || ''),
            });
          }
        } else {
          const [rows] = await connection.query<any[]>(
            `SELECT id, rep_no, hn, an, vn, pid, admdate, dchdate, senddate,
                    compensated, nhso, filename
             FROM rep_data
             WHERE ${col} IN (${placeholders})
               AND (COALESCE(compensated, 0) > 0 OR COALESCE(nhso, 0) > 0)`,
            batch
          );
          for (const r of rows || []) {
            const id = Number(r.id);
            if (seenRep.has(id)) continue;
            seenRep.add(id);
            const paid = roundMoney(Number(r.compensated) > 0 ? r.compensated : r.nhso);
            if (paid <= 0) continue;
            candidates.push({
              source: 'REP',
              source_id: id,
              ref_no: String(r.rep_no || `REP-${id}`),
              hn: r.hn ? String(r.hn) : null,
              an: r.an ? String(r.an) : null,
              vn: r.vn ? String(r.vn) : null,
              cid: r.pid ? String(r.pid) : null,
              service_date: normalizeDateStr(r.admdate || r.dchdate || r.senddate),
              paid_amount: paid,
              transfer_date: normalizeDateStr(r.senddate || r.dchdate || r.admdate),
              filename: String(r.filename || ''),
            });
          }
        }
      }
    };

    const anList = Array.from(anSet);
    const hnList = Array.from(hnSet);
    const cidList = Array.from(cidSet);

    if (sources.includes('STM')) {
      await fetchByColumn('repstm_statement_data', 'an', anList);
      await fetchByColumn('repstm_statement_data', 'hn', hnList);
      await fetchByColumn('repstm_statement_data', 'pid', cidList);
    }
    if (sources.includes('REP')) {
      await fetchByColumn('rep_data', 'an', anList);
      await fetchByColumn('rep_data', 'hn', hnList);
      await fetchByColumn('rep_data', 'pid', cidList);
    }

    return matchSubledgerWithPayments(subledgerItems, candidates, {
      maxDateDiffDays: options?.maxDateDiffDays ?? 1,
    });
  } finally {
    connection.release();
  }
}

export async function commitSubledgerAutoMatch(
  periodId: number,
  payload: {
    items: Array<{
      subledger_id: number;
      settled_to_apply: number;
      paid_amount?: number;
      over_amount?: number;
      under_amount?: number;
      ref_no?: string;
      transfer_date?: string;
      source?: 'STM' | 'REP';
    }>;
    closeUnderAsAdjustment?: boolean;
  },
  actor: string
): Promise<{
  auto_match_batch_id: string;
  settled_count: number;
  total_settled_amount: number;
  total_over_amount: number;
  total_under_adjusted: number;
  detail: TrialBalancePeriodDetail;
}> {
  await ensureRepstmTables();
  const items = Array.isArray(payload?.items) ? payload.items : [];
  if (items.length === 0) {
    throw new Error('กรุณาเลือกรายการที่ต้องการยืนยันตัดรับชำระอย่างน้อย 1 รายการ');
  }

  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถตัดรับชำระได้');
    }

    const autoMatchBatchId = `AM-${period.period_ym.replace('-', '')}-${Date.now().toString(36).toUpperCase()}`;
    let settledCount = 0;
    let totalSettled = 0;
    let totalOver = 0;
    let totalUnderAdj = 0;
    const creditByAccount = new Map<string, { settled: number; over: number; under: number; count: number }>();

    await connection.beginTransaction();
    try {
      for (const reqItem of items) {
        const subId = Number(reqItem.subledger_id);
        if (!Number.isSafeInteger(subId) || subId <= 0) continue;

        const [rows] = await connection.query<any[]>(
          `SELECT id, account_code, initial_debt, settled_amount, adjusted_amount, over_amount, remaining_balance, status
           FROM ar_subledger_item
           WHERE id = ? LIMIT 1`,
          [subId]
        );
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const row = rows[0];
        const currentRemaining = roundMoney(row.remaining_balance);
        if (currentRemaining <= 0.005) continue;

        const rawPaid = Number(reqItem.paid_amount ?? reqItem.settled_to_apply) || 0;
        const applySettle = roundMoney(Math.min(currentRemaining, Math.max(0, Number(reqItem.settled_to_apply) || 0)));
        if (applySettle <= 0) continue;

        const applyOver = roundMoney(
          reqItem.over_amount !== undefined
            ? Math.max(0, Number(reqItem.over_amount) || 0)
            : Math.max(0, rawPaid - currentRemaining)
        );
        const residual = roundMoney(Math.max(0, currentRemaining - applySettle));
        const applyUnder =
          payload.closeUnderAsAdjustment && residual > 0.005
            ? roundMoney(Math.min(residual, Math.max(0, Number(reqItem.under_amount ?? residual))))
            : 0;

        const newSettled = roundMoney(roundMoney(row.settled_amount) + applySettle);
        const newAdjusted = roundMoney(roundMoney(row.adjusted_amount) + applyUnder);
        const newOver = roundMoney(roundMoney(row.over_amount) + applyOver);
        const newRemaining = roundMoney(Math.max(0, roundMoney(row.initial_debt) - newSettled - newAdjusted));
        const newStatus: SubledgerStatus = newRemaining <= 0.009 ? 'SETTLED' : 'PARTIAL';
        const transferDate = normalizeDateStr(reqItem.transfer_date) || period.end_date;
        const refNo = normalizeNullableStr(reqItem.ref_no, 64);
        const noteTag = `[AutoMatch ${autoMatchBatchId} ${reqItem.source || 'STM'} ${refNo || ''}]`.trim();

        await connection.query(
          `UPDATE ar_subledger_item
           SET settled_amount = ?,
               adjusted_amount = ?,
               writeoff_amount = writeoff_amount + ?,
               over_amount = ?,
               remaining_balance = ?,
               status = ?,
               last_settled_date = ?,
               rep_no = COALESCE(rep_no, ?),
               auto_match_batch_id = ?,
               notes = LEFT(CONCAT_WS(' | ', notes, ?), 500)
           WHERE id = ?`,
          [newSettled, newAdjusted, applyUnder, newOver, newRemaining, newStatus, transferDate, refNo, autoMatchBatchId, noteTag, subId]
        );

        settledCount += 1;
        totalSettled = roundMoney(totalSettled + applySettle);
        totalOver = roundMoney(totalOver + applyOver);
        totalUnderAdj = roundMoney(totalUnderAdj + applyUnder);

        const accCode = String(row.account_code);
        const bucket = creditByAccount.get(accCode) || { settled: 0, over: 0, under: 0, count: 0 };
        bucket.settled = roundMoney(bucket.settled + applySettle);
        bucket.over = roundMoney(bucket.over + applyOver);
        bucket.under = roundMoney(bucket.under + applyUnder);
        bucket.count += 1;
        creditByAccount.set(accCode, bucket);
      }

      for (const [accCode, stat] of creditByAccount.entries()) {
        const totalCr = roundMoney(stat.settled + stat.under);
        if (totalCr <= 0) continue;
        const parts = [`รับชำระ ${stat.settled.toFixed(2)}`];
        if (stat.under > 0) parts.push(`ส่วนต่ำ ${stat.under.toFixed(2)}`);
        if (stat.over > 0) parts.push(`ส่วนสูง ${stat.over.toFixed(2)}`);
        const desc = `[${autoMatchBatchId}] Auto-Match ตัดหนี้ ${stat.count} รายการ (${parts.join(' | ')})`;
        await connection.query(
          `INSERT INTO ar_trial_balance_manual_entry
             (period_id, account_code, entry_type, amount, entry_date, ref_no, description, auto_match_batch_id, status, created_by)
           VALUES (?, ?, 'MANUAL_CREDIT', ?, ?, 'AUTO-MATCH', ?, ?, 'ACTIVE', ?)`,
          [period.id, accCode, totalCr, period.end_date, desc.slice(0, 500), autoMatchBatchId, actor || 'system']
        );
      }

      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }

    const detail = await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'RECALCULATE',
      auditReason: `ยืนยัน Auto-Match (${autoMatchBatchId}) ตัดหนี้ ${settledCount} รายการ (${totalSettled.toFixed(2)} บาท)`,
    });

    return {
      auto_match_batch_id: autoMatchBatchId,
      settled_count: settledCount,
      total_settled_amount: totalSettled,
      total_over_amount: totalOver,
      total_under_adjusted: totalUnderAdj,
      detail,
    };
  } finally {
    connection.release();
  }
}

export async function reclassifySubledgerItems(
  periodId: number,
  payload: {
    subledgerIds: number[];
    targetAccountCode: string;
    docNo?: string;
    reason?: string;
    entryDate?: string;
  },
  actor: string
): Promise<{
  transferred_count: number;
  total_amount: number;
  detail: TrialBalancePeriodDetail;
}> {
  await ensureRepstmTables();
  const ids = Array.from(
    new Set((payload?.subledgerIds || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))
  );
  if (ids.length === 0) {
    throw new Error('กรุณาเลือกรายการลูกหนี้ที่ต้องการโอนย้ายอย่างน้อย 1 รายการ');
  }
  const targetCode = normalizeAccountCode(payload?.targetAccountCode || '');
  if (!/^[0-9]+(?:\.[0-9]+){1,2}$/.test(targetCode)) {
    throw new Error('รหัสบัญชีปลายทางไม่ถูกต้อง');
  }
  const targetInfo = resolveAccountInfo(targetCode);

  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถโอนย้ายสิทธิข้ามบัญชีได้');
    }

    const placeholders = ids.map(() => '?').join(',');
    const [rows] = await connection.query<any[]>(
      `SELECT * FROM ar_subledger_item WHERE id IN (${placeholders}) AND status IN ('OPEN', 'PARTIAL') AND remaining_balance > 0.005`,
      ids
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('ไม่พบรายการค้างรับที่สามารถโอนย้ายได้');
    }

    const entryDate = normalizeDateStr(payload.entryDate) || period.end_date;
    const docNo = normalizeNullableStr(payload.docNo, 64);
    const reason = String(payload.reason || '').trim();
    const amountBySource = new Map<string, { amount: number; count: number }>();
    let transferredCount = 0;
    let totalAmount = 0;

    await connection.beginTransaction();
    try {
      for (const r of rows) {
        const srcCode = String(r.account_code);
        if (srcCode === targetCode) continue;
        const rem = roundMoney(r.remaining_balance);
        if (rem <= 0.005) continue;

        const outNote = `[โอนไป ${targetCode}${docNo ? ` เอกสาร ${docNo}` : ''}${reason ? ` : ${reason}` : ''}]`;
        const inNote = `[รับโอนจาก ${srcCode}${docNo ? ` เอกสาร ${docNo}` : ''}${reason ? ` : ${reason}` : ''}]`;

        // 1) Close source item
        await connection.query(
          `UPDATE ar_subledger_item
           SET adjusted_amount = adjusted_amount + ?,
               remaining_balance = 0,
               status = 'WRITTEN_OFF',
               notes = LEFT(CONCAT_WS(' | ', notes, ?), 500)
           WHERE id = ?`,
          [rem, outNote, Number(r.id)]
        );

        // 2) Create destination item
        const newVisitKey = `RECL:${targetCode}:${Number(r.id)}`.slice(0, 64);
        await connection.query(
          `INSERT INTO ar_subledger_item
             (visit_key, account_code, account_name, origin_type, origin_period_ym,
              patient_type, vn, an, hn, cid, patient_name, service_date,
              pttype, pttype_name, initial_debt, settled_amount, adjusted_amount, remaining_balance,
              status, notes, counterparty_name, doc_no, rep_no, source_sheet, date_anomaly, created_by)
           VALUES (?, ?, ?, 'OPENING_IMPORT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             initial_debt = VALUES(initial_debt),
             remaining_balance = VALUES(remaining_balance),
             status = 'OPEN',
             notes = VALUES(notes)`,
          [
            newVisitKey,
            targetCode,
            targetInfo.name.slice(0, 255),
            period.period_ym,
            (TRIAL_BALANCE_ACCOUNTS.find((a) => a.code === targetCode)?.isIpd ?? String(r.patient_type || 'OPD') === 'IPD')
              ? 'IPD'
              : 'OPD',
            r.vn || null,
            r.an || null,
            String(r.hn || ''),
            r.cid || null,
            String(r.patient_name || ''),
            normalizeDateStr(r.service_date) || period.start_date,
            r.pttype || null,
            r.pttype_name || null,
            rem,
            rem,
            inNote.slice(0, 500),
            r.counterparty_name || null,
            docNo || r.doc_no || null,
            r.rep_no || null,
            r.source_sheet || null,
            r.date_anomaly || null,
            actor || 'system',
          ]
        );

        transferredCount += 1;
        totalAmount = roundMoney(totalAmount + rem);
        const b = amountBySource.get(srcCode) || { amount: 0, count: 0 };
        b.amount = roundMoney(b.amount + rem);
        b.count += 1;
        amountBySource.set(srcCode, b);
      }

      if (transferredCount === 0) {
        throw new Error('รายการที่เลือกอยู่ในบัญชีปลายทางอยู่แล้ว');
      }

      // 3) Record paired MANUAL_CREDIT (source) and MANUAL_DEBIT (target)
      for (const [srcCode, stat] of amountBySource.entries()) {
        const crDesc = `โอนย้ายลูกหนี้ ${stat.count} รายการ ไปบัญชี ${targetCode}${reason ? ` (${reason})` : ''}`;
        const drDesc = `รับโอนลูกหนี้ ${stat.count} รายการ จากบัญชี ${srcCode}${reason ? ` (${reason})` : ''}`;
        await connection.query(
          `INSERT INTO ar_trial_balance_manual_entry
             (period_id, account_code, entry_type, amount, entry_date, ref_no, description, created_by)
           VALUES (?, ?, 'MANUAL_CREDIT', ?, ?, ?, ?, ?)`,
          [period.id, srcCode, stat.amount, entryDate, docNo || 'RECLASS', crDesc.slice(0, 500), actor || 'system']
        );
        await connection.query(
          `INSERT INTO ar_trial_balance_manual_entry
             (period_id, account_code, entry_type, amount, entry_date, ref_no, description, created_by)
           VALUES (?, ?, 'MANUAL_DEBIT', ?, ?, ?, ?, ?)`,
          [period.id, targetCode, stat.amount, entryDate, docNo || 'RECLASS', drDesc.slice(0, 500), actor || 'system']
        );
      }

      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }

    const detail = await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'RECALCULATE',
      auditReason: `โอนย้ายสิทธิลูกหนี้ ${transferredCount} รายการ (${totalAmount.toFixed(2)} บาท) → ${targetCode}`,
    });

    return {
      transferred_count: transferredCount,
      total_amount: totalAmount,
      detail,
    };
  } finally {
    connection.release();
  }
}

export async function unlockTrialBalancePeriod(
  periodId: number,
  reason: string,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw new Error('กรุณาระบุเหตุผลในการปลดล็อกงวด');
  }
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status !== 'LOCKED') {
      throw new Error('งวดนี้ยังเปิดอยู่ ไม่จำเป็นต้องปลดล็อก');
    }

    const nowIso = new Date().toISOString();
    const nextLog: PeriodAuditEntry[] = [
      ...period.audit_log,
      { action: 'UNLOCK' as const, by: actor || 'system', at: nowIso, reason: cleanReason },
    ].slice(-100);

    await connection.query(
      `UPDATE ar_trial_balance_period
       SET status = 'OPEN', unlocked_by = ?, unlocked_at = NOW(), unlock_reason = ?, audit_log_json = ?
       WHERE id = ?`,
      [actor || 'system', cleanReason.slice(0, 1000), JSON.stringify(nextLog), period.id]
    );

    const updated = await getPeriodByIdOrThrow(connection, period.id);
    return await buildPeriodDetailFromConnection(connection, updated);
  } finally {
    connection.release();
  }
}

// ==========================================
// Phase 3: AR Aging, Counterparty Statement & 3-Workbook Export
// ==========================================

async function loadOpenSubledgerRowsForAnalytics(
  connection: any,
  endDate: string,
  accountCode?: string
): Promise<AnalyticsSubledgerRow[]> {
  const params: unknown[] = [endDate];
  let sql = `SELECT id, visit_key, account_code, account_name, patient_type,
                    hn, an, vn, cid, patient_name, service_date,
                    initial_debt, settled_amount, adjusted_amount, writeoff_amount,
                    remaining_balance, counterparty_name, doc_no, rep_no,
                    source_sheet, date_anomaly, notes
             FROM ar_subledger_item
             WHERE status IN ('OPEN', 'PARTIAL')
               AND remaining_balance > 0.005
               AND service_date <= ?`;
  if (accountCode) {
    sql += ` AND account_code = ?`;
    params.push(normalizeAccountCode(accountCode));
  }
  sql += ` ORDER BY account_code ASC, service_date ASC, id ASC`;

  const [rows] = await connection.query(sql, params);
  return (rows || []).map((r: any) => ({
    id: Number(r.id),
    visit_key: String(r.visit_key || ''),
    account_code: String(r.account_code || ''),
    account_name: String(r.account_name || ''),
    patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
    hn: String(r.hn || ''),
    an: r.an ? String(r.an) : null,
    vn: r.vn ? String(r.vn) : null,
    cid: r.cid ? String(r.cid) : null,
    patient_name: String(r.patient_name || ''),
    service_date: normalizeDateStr(r.service_date),
    initial_debt: roundMoney(r.initial_debt),
    settled_amount: roundMoney(r.settled_amount),
    adjusted_amount: roundMoney(r.adjusted_amount),
    writeoff_amount: roundMoney(r.writeoff_amount),
    remaining_balance: roundMoney(r.remaining_balance),
    counterparty_name: r.counterparty_name ? String(r.counterparty_name) : null,
    doc_no: r.doc_no ? String(r.doc_no) : null,
    rep_no: r.rep_no ? String(r.rep_no) : null,
    source_sheet: r.source_sheet ? String(r.source_sheet) : null,
    date_anomaly: (r.date_anomaly ? String(r.date_anomaly) : null) as DateAnomalyFlag,
    notes: r.notes ? String(r.notes) : null,
  }));
}

export async function getArAgingReport(
  periodId: number,
  options?: {
    asOfDate?: string;
    category?: ArWorkbookCategory | 'ALL';
    onlyDateAnomalies?: boolean;
  }
): Promise<ArAgingReport> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    const asOfDate = normalizeDateStr(options?.asOfDate) || period.end_date;
    const rows = await loadOpenSubledgerRowsForAnalytics(connection, period.end_date);
    return computeArAgingReport(rows, asOfDate, {
      category: options?.category || 'ALL',
      onlyDateAnomalies: Boolean(options?.onlyDateAnomalies),
    });
  } finally {
    connection.release();
  }
}

export async function getCounterpartyStatementReport(
  periodId: number,
  options?: { accountCode?: string; asOfDate?: string }
): Promise<CounterpartyStatementReport> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    const asOfDate = normalizeDateStr(options?.asOfDate) || period.end_date;
    const rows = await loadOpenSubledgerRowsForAnalytics(connection, period.end_date, options?.accountCode);
    return computeCounterpartyStatement(rows, asOfDate, {
      accountCode: options?.accountCode ? normalizeAccountCode(options.accountCode) : undefined,
    });
  } finally {
    connection.release();
  }
}

export async function getStandardWorkbookExport(
  periodId: number,
  category: ArWorkbookCategory
): Promise<StandardWorkbookExportPayload> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    const hospital = await getHospitalInfo();
    const rows = await loadOpenSubledgerRowsForAnalytics(connection, period.end_date);
    return buildStandardArWorkbookExport({
      category,
      periodLabel: period.period_label,
      hospitalName: hospital.hospitalName || 'โรงพยาบาล',
      items: rows,
    });
  } finally {
    connection.release();
  }
}
