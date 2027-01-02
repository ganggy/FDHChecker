import { bangkokDate } from '../src/utils/dateUtils.js';
import { getRepstmConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import { REVERSAL_REF_PREFIX, hasReversalSql, isReversalRef, withLedgerWriteLock } from './arPeriodLock.js';
import { getPreviousPeriodYm, loadPeriodClosingCheck, type PeriodClosingCheck } from './arClosingCheck.js';
import { computeLedgerRegisterRow, loadLedgerDebts } from './arLedgerHistory.js';
import {
  findUsedPayments,
  LEGACY_MATCH_ERROR,
  loadLegacyMatchedDebts,
  recordPaymentUsage,
  resolvePaymentKey,
  type PaymentIdentity,
} from './paymentUsage.js';
import { CAPITATION_NOTE, loadAutoMatchTotals, reopenCapitationItems } from './subledgerReversal.js';
import {
  THAI_MONTH_NAMES,
  TRIAL_BALANCE_ACCOUNTS,
  TRIAL_BALANCE_ACCOUNT_GROUPS,
  normalizeAccountCode,
  type TrialBalanceAccountDef,
} from './officialReceivableConstants.js';
import { loadVisitLedgerRows, visitRefKey } from './memoLedger.js';
import { fetchCurrentHosxpReceivableItems } from './receivableAdjustmentService.js';
import { DEBTOR_METADATA, getHospitalInfo, resolveDebtorForPttype } from './receivableReportService.js';
import {
  parseArWorkbookSheets,
  type DateAnomalyFlag,
  type WorkbookParseInputSheet,
  type WorkbookParseResult,
} from './arWorkbookParser.js';
import {
  countItemsAwaitingPayment,
  matchSubledgerWithPayments,
  resolveRepPaidAmount,
  resolveStatementPaidAmount,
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
  credit_auto_match: number;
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

export const resolveAccountInfo = (rawCode: string, fallbackName?: string): {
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
  credit_auto_match: 0,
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
  totals.credit_auto_match = roundMoney(totals.credit_auto_match + (line.credit_auto_match || 0));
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
      bangkokDate();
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
      debit_adjustment: debitAdjTotal,
      debit_manual: mDebit,
      total_debit: metrics.totalDebit,
      credit_settlement: creditSettlement,
      credit_auto_match: autoCr,
      // ใบสำคัญ + ตัดเร็ว + ปรับลด/เหมา ต้องบวกได้เท่ายอดเครดิตรวม
      credit_adjustment: roundMoney(creditAdjTotal - autoCr),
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

/**
 * สร้างงวดพร้อมยอดยกมาจากงวดก่อน ทุกหน้าที่เปิดงวดใหม่ต้องใช้ฟังก์ชันนี้
 * งวดที่ยังเปิดและมีแต่หัวงวด (ไม่มีบรรทัดบัญชี) จะได้รับยอดยกมาด้วย
 */
export async function ensurePeriodRow(
  connection: any,
  periodYm: string,
  actor: string
): Promise<TrialBalancePeriodRecord> {
  const validYm = validatePeriodYm(periodYm);
  const [existingRows] = await connection.query(
    `SELECT * FROM ar_trial_balance_period WHERE period_ym = ? LIMIT 1`,
    [validYm]
  );
  if (Array.isArray(existingRows) && existingRows.length > 0) {
    const existing = mapPeriodRow(existingRows[0]);
    if (existing.status === 'LOCKED' || (await periodHasLines(connection, existing.id))) return existing;
  }

  // หัวงวดและยอดยกมาต้องบันทึกพร้อมกัน เพื่อไม่ให้คำขออื่นคำนวณงวดที่ยังยกยอดไม่ครบ
  await connection.beginTransaction();
  try {
    const periodId = await createPeriodWithOpening(connection, validYm, actor);
    await connection.commit();
    return await getPeriodByIdOrThrow(connection, periodId);
  } catch (err) {
    await connection.rollback();
    throw err;
  }
}

async function periodHasLines(connection: any, periodId: number): Promise<boolean> {
  const [rows] = await connection.query(
    `SELECT 1 AS found FROM ar_trial_balance_line WHERE period_id = ? LIMIT 1`,
    [periodId]
  );
  return Array.isArray(rows) && rows.length > 0;
}

async function createPeriodWithOpening(connection: any, validYm: string, actor: string): Promise<number> {
  const bounds = computePeriodBounds(validYm);
  const [insertRes] = await connection.query(
    `INSERT INTO ar_trial_balance_period
       (period_ym, period_label, start_date, end_date, due_date, status, audit_log_json, created_by)
     VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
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
  // คำขออื่นอาจสร้างงวดนี้เสร็จระหว่างที่รออยู่
  if (await periodHasLines(connection, periodId)) return periodId;

  // Carry forward closing_balance from the latest prior period that has balances (header-only periods hold none)
  const [prevRows] = await connection.query(
    `SELECT p.id FROM ar_trial_balance_period p
     WHERE p.period_ym < ?
       AND EXISTS (SELECT 1 FROM ar_trial_balance_line l WHERE l.period_id = p.id)
     ORDER BY p.period_ym DESC LIMIT 1`,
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
  const itemized = prevOpeningMap.size > 0
    ? await loadItemizedOpening(connection, { period_ym: bounds.periodYm, start_date: bounds.startDate, end_date: bounds.endDate })
    : new Map<string, number>();
  for (const code of codes) {
    const info = resolveAccountInfo(code);
    const opening = prevOpeningMap.get(code) || 0;
    const itemizedOpening = itemized.get(code) || 0;
    await connection.query(
      `INSERT INTO ar_trial_balance_line
         (period_id, account_code, account_name, opening_balance, closing_balance, itemized_opening_total, unmatched_opening_balance)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE account_name = VALUES(account_name)`,
      [periodId, code, info.name, opening, opening, itemizedOpening, roundMoney(opening - itemizedOpening)]
    );
  }

  return periodId;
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

/**
 * ยอดเครดิตลูกหนี้ต่อรายการตัดชำระ ต้องตรงกับ buildSettlementJournal:
 * รับบางส่วนเครดิตเท่าที่รับจริง นอกนั้น (ครบ/ตัดส่วนต่าง/หนี้สูญ) ปิดหนี้เต็มจำนวน
 */
export const SETTLEMENT_DEBTOR_CREDIT_SQL = `CASE
           WHEN COALESCE(i.settle_action, 'full') = 'partial' THEN COALESCE(i.paid_amount, 0)
           ELSE COALESCE(i.claimable_amount, 0)
         END`;

/**
 * ปรับยอดรายตัวให้ตรงกับใบสำคัญที่ยังใช้งานอยู่ทุกใบ รายตัวเป็นยอดปัจจุบันชุดเดียว
 * จึงนับใบที่รับเงินหลัง upToDate ด้วยเสมอ ไม่เช่นนั้นการคำนวณงวดเก่าจะเปิดหนี้ที่รับเงินแล้ว
 *
 * คืนยอดที่ใบสำคัญหลัง upToDate ลดลงไปต่อรายการ ใช้หายอดคงเหลือ ณ สิ้นงวดเก่าโดยไม่แก้รายตัว
 */
export async function syncSubledgerSettlements(connection: any, upToDate: string): Promise<Map<number, number>> {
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
     ORDER BY b.transfer_date ASC, i.id ASC`
  );

  const [subRows] = await connection.query(
    `SELECT id, visit_key, account_code, origin_type, patient_type, vn, an, hn, cid,
            DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date,
            initial_debt, settled_amount, adjusted_amount, writeoff_amount, over_amount,
            DATE_FORMAT(last_settled_date, '%Y-%m-%d') AS last_settled_date,
            status, auto_match_batch_id, notes
     FROM ar_subledger_item
     WHERE status <> 'WRITTEN_OFF'`
  );

  // Index subledger items (NOT capitation-cleared, and Auto-Match only when its own amounts are recorded)
  const subList = (subRows || []) as any[];
  const autoMatchTotals = await loadAutoMatchTotals(connection, subList);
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
    if (s.auto_match_batch_id && !autoMatchTotals.has(Number(s.id))) continue;
    if (String(s.notes || '').includes(CAPITATION_NOTE)) continue;
    const code = normalizeAccountCode(String(s.account_code || ''));
    byVisitAcc.set(`${s.visit_key}|${code}`, s);
    pushIdx(byAn, normalizeIdentifier(s.an), s);
    pushIdx(byHn, normalizeHnKey(s.hn), s);
    pushIdx(byCid, normalizeIdentifier(s.cid), s);
  }
  // รายการที่เกิดจากการโอนย้ายหรือหนังสือปรับสิทธิใช้ visit_key ของตัวเอง ใบสำคัญอ้างรหัส visit เดิม
  for (const s of [...byVisitAcc.values()]) {
    const ref = visitRefKey(s);
    const key = `${ref}|${normalizeAccountCode(String(s.account_code || ''))}`;
    if (ref && !byVisitAcc.has(key)) byVisitAcc.set(key, s);
  }

  // Accumulate paid, writeoff, and lastDate per matched subledger row id
  type VoucherTotals = { paid: number; closeUnder: boolean; lastDate: string | null };
  const aggBySubId = new Map<number, VoucherTotals>();
  // เฉพาะใบสำคัญถึง upToDate
  const datedBySubId = new Map<number, VoucherTotals>();
  const addVoucher = (totals: Map<number, VoucherTotals>, subId: number, voucher: any) => {
    const prev = totals.get(subId) || { paid: 0, closeUnder: false, lastDate: null };
    const tDate = normalizeDateStr(voucher.transfer_date) || null;
    totals.set(subId, {
      paid: roundMoney(prev.paid + roundMoney(voucher.paid_amount)),
      closeUnder: prev.closeUnder || String(voucher.settle_action || 'full') !== 'partial',
      lastDate: tDate && (!prev.lastDate || tDate > prev.lastDate) ? tDate : prev.lastDate,
    });
  };
  const laterReductions = new Map<number, number>();
  const usedFallbackSubIds = new Set<number>();
  // หนี้ยกมาที่จับคู่ด้วย HN/CID แล้ว งวดชำระถัดไปของ visit เดียวกันต้องลงหนี้รายเดิม
  const fallbackSubByVisit = new Map<string, any>();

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
    const visitKey = ref ? `${pType}:${String(ref).trim()}` : '';
    let targetSub: any = null;

    if (ref && settleCode) {
      targetSub = byVisitAcc.get(`${visitKey}|${settleCode}`) || null;
    }
    if (!targetSub && r.an) {
      const candidates = byAn.get(normalizeIdentifier(r.an)) || [];
      targetSub = candidates.find((c) => accountsCompatible(c.account_code, settleCode)) || candidates[0] || null;
    }
    if (!targetSub && visitKey) {
      const earlier = fallbackSubByVisit.get(visitKey);
      if (earlier && accountsCompatible(earlier.account_code, settleCode)) targetSub = earlier;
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
      if (targetSub) {
        usedFallbackSubIds.add(Number(targetSub.id));
        if (visitKey) fallbackSubByVisit.set(visitKey, targetSub);
      }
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
      if (targetSub) {
        usedFallbackSubIds.add(Number(targetSub.id));
        if (visitKey) fallbackSubByVisit.set(visitKey, targetSub);
      }
    }

    if (!targetSub) continue;
    const subId = Number(targetSub.id);
    addVoucher(aggBySubId, subId, r);
    if (autoMatchTotals.has(subId) || String(r.transfer_date || '') <= upToDate) addVoucher(datedBySubId, subId, r);
  }

  for (const row of subList) {
    if (row.auto_match_batch_id && !autoMatchTotals.has(Number(row.id))) continue;
    if (String(row.notes || '').includes(CAPITATION_NOTE)) continue;

    const subId = Number(row.id);
    const initialDebt = roundMoney(row.initial_debt);
    const oldWriteoff = roundMoney(row.writeoff_amount);
    // Non-settlement manual adjustments = adjusted_amount - writeoff_amount
    const baseManualAdj = roundMoney(Math.max(0, roundMoney(row.adjusted_amount) - oldWriteoff));
    const autoMatch = autoMatchTotals.get(subId);
    const matched =
      aggBySubId.get(subId) || (autoMatch ? { paid: 0, closeUnder: false, lastDate: null } : undefined);

    if (!matched) {
      // Void restoration (Q14=A): if item previously had finance settlement > 0 and all active batches were voided, restore to OPEN!
      // ใบสำคัญตัดหนี้สูญหรือตัดส่วนต่างโดยไม่รับเงินมีแต่ writeoff ส่วนยอดที่นำเข้าจาก Excel ไม่มี last_settled_date
      const voucherWriteoffOnly =
        oldWriteoff > 0.009 && Boolean(row.last_settled_date) && roundMoney(row.adjusted_amount) >= oldWriteoff - 0.009;
      if (roundMoney(row.settled_amount) > 0.009 || roundMoney(row.over_amount) > 0.009 || voucherWriteoffOnly) {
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
    // ใบสำคัญลงได้เฉพาะส่วนที่เหลือจาก Auto-Match
    const available = roundMoney(
      Math.max(0, collectible - (autoMatch?.settled || 0) - (autoMatch?.writeoff || 0))
    );
    const applyVouchers = (vouchers: VoucherTotals) => {
      const voucherSettled = roundMoney(Math.min(available, vouchers.paid));
      const settled = roundMoney((autoMatch?.settled || 0) + voucherSettled);
      const writeoff = roundMoney(
        (autoMatch?.writeoff || 0) + (vouchers.closeUnder ? roundMoney(available - voucherSettled) : 0)
      );
      const adjusted = roundMoney(baseManualAdj + writeoff);
      return { settled, writeoff, adjusted, remaining: roundMoney(Math.max(0, initialDebt - settled - adjusted)) };
    };
    const { settled: newSettled, writeoff: newWriteoff, adjusted: newAdjusted, remaining } = applyVouchers(matched);
    const newOver = roundMoney((autoMatch?.over || 0) + Math.max(0, matched.paid - available));
    const later = roundMoney(
      applyVouchers(datedBySubId.get(subId) || { paid: 0, closeUnder: false, lastDate: null }).remaining - remaining
    );
    if (later > 0.009) laterReductions.set(subId, later);
    const previousDate = autoMatch && row.last_settled_date ? String(row.last_settled_date) : null;
    const lastDate =
      previousDate && (!matched.lastDate || previousDate > matched.lastDate) ? previousDate : matched.lastDate;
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
        [newSettled, newOver, newWriteoff, newAdjusted, remaining, newStatus, lastDate, subId]
      );
    }
  }
  return laterReductions;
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
  // รวมรายการที่โอนย้ายออกแล้ว (WRITTEN_OFF) เพราะการโอนลงเครดิตแยกไว้ หากตัดเดบิตเดิมทิ้งด้วยยอดจะหายสองครั้ง
  const [monthlySubRows] = await connection.query(
    `SELECT account_code, SUM(initial_debt) AS total_initial
     FROM ar_subledger_item
     WHERE origin_type = 'MONTHLY_POSTING'
       AND origin_period_ym = ?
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
     FROM receivable_adjustment_memo m
     WHERE (m.status = 'ISSUED' OR ${hasReversalSql('m.memo_no')})
       AND m.memo_date BETWEEN ? AND ?`,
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
         ${SETTLEMENT_DEBTOR_CREDIT_SQL}
       ) AS settled_total
     FROM receivable_settlement_item i
     INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
     WHERE (b.status = 'ACTIVE' OR ${hasReversalSql('b.settlement_no')})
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

  // 5) ปรับยอดรายตัวตามใบสำคัญ แล้วหายอดยกมาที่มีรายตัวรองรับ
  await syncSubledgerSettlements(connection, period.end_date);
  const itemizedOpeningMap = await loadItemizedOpening(connection, period);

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
  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    return await recalculateWithConnection(connection, period, actor, {
      auditAction: 'RECALCULATE',
      auditReason: 'คำนวณยอด Dr./Cr. และรายตัวค้างรับอัตโนมัติ',
    });
  });
}

/**
 * คำนวณงวดที่เปิดอยู่ใหม่หลังออกหรือยกเลิกเอกสาร เพื่อให้ยอดคุมเปลี่ยนพร้อมรายตัว
 * ผู้เรียกต้องถือสิทธิ์เขียนทะเบียนอยู่แล้ว งวดที่ล็อกหรือยังไม่เคยเปิดจะไม่ถูกแตะ
 */
export async function refreshOpenPeriods(connection: any, documentDates: string[], actor: string): Promise<void> {
  const months = [...new Set(documentDates.map((date) => String(date || '').slice(0, 7)))]
    .filter((ym) => /^\d{4}-\d{2}$/.test(ym))
    .sort();
  for (const ym of months) {
    const [rows] = await connection.query(
      `SELECT id FROM ar_trial_balance_period WHERE period_ym = ? AND status = 'OPEN' LIMIT 1`,
      [ym]
    );
    const id = Number(rows?.[0]?.id || 0);
    if (!id || !(await periodHasLines(connection, id))) continue;
    await recalculateWithConnection(connection, await getPeriodByIdOrThrow(connection, id), actor, { skipHosxpPull: true });
  }
}

/** ตรวจความพร้อมก่อนปิดงวด ไม่แก้ข้อมูล */
export async function getPeriodClosingCheck(periodId: number): Promise<PeriodClosingCheck> {
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    return await loadPeriodClosingCheck(connection, period, getNextPeriodYm(period.period_ym));
  } finally {
    connection.release();
  }
}

/**
 * ยอดยกมาที่มีรายตัวรองรับ นับยอด ณ ต้นงวด
 * เงินที่รับระหว่างงวดจึงไม่ทำให้หนี้ที่มีรายตัวกลายเป็น "ยอดยกมารอแจกแจง"
 */
export async function loadItemizedOpening(
  connection: any,
  period: Pick<TrialBalancePeriodRecord, 'period_ym' | 'start_date' | 'end_date'>
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  for (const debt of await loadLedgerDebts(connection, period.period_ym)) {
    const opening = computeLedgerRegisterRow(debt, { start: period.start_date, end: period.end_date })?.opening || 0;
    if (opening) totals.set(debt.account_code, roundMoney((totals.get(debt.account_code) || 0) + opening));
  }
  return totals;
}

/** คัดยอดคงเหลือของงวดต้นทางเป็นยอดยกมาของงวดปลายทาง บัญชีที่งวดต้นทางไม่มียอดจะเป็น 0 */
async function copyClosingToOpening(connection: any, fromPeriodId: number, toPeriodId: number): Promise<void> {
  const [lines] = await connection.query(
    `SELECT account_code, account_name, closing_balance FROM ar_trial_balance_line WHERE period_id = ?`,
    [fromPeriodId]
  );
  await connection.query(`UPDATE ar_trial_balance_line SET opening_balance = 0 WHERE period_id = ?`, [toPeriodId]);
  for (const l of (lines || []) as any[]) {
    const closing = roundMoney(l.closing_balance);
    await connection.query(
      `INSERT INTO ar_trial_balance_line
         (period_id, account_code, account_name, opening_balance, closing_balance, unmatched_opening_balance)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         opening_balance = VALUES(opening_balance)`,
      [toPeriodId, l.account_code, l.account_name, closing, closing, closing]
    );
  }
}

/** ผู้ใช้สั่งให้ยอดยกมาเท่ากับยอดคงเหลือของเดือนก่อนหน้าตามปฏิทิน */
export async function pullOpeningFromPreviousPeriod(
  periodId: number,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถแก้ไขยอดยกมาได้');
    }
    const [previousRows] = await connection.query<any[]>(
      `SELECT id, period_label FROM ar_trial_balance_period WHERE period_ym = ? LIMIT 1`,
      [getPreviousPeriodYm(period.period_ym)]
    );
    const previous = previousRows?.[0];
    if (!previous || !(await periodHasLines(connection, Number(previous.id)))) {
      throw new Error('ไม่มียอดของเดือนก่อนหน้าให้ดึง กรุณาบันทึกยอดยกมาเอง');
    }
    const [beforeRows] = await connection.query<any[]>(
      `SELECT SUM(opening_balance) AS amount FROM ar_trial_balance_line WHERE period_id = ?`,
      [period.id]
    );
    await connection.beginTransaction();
    try {
      await copyClosingToOpening(connection, Number(previous.id), period.id);
      const detail = await recalculateWithConnection(connection, period, actor, {
        skipHosxpPull: true,
        auditAction: 'OPENING_SAVE',
        auditReason: `ดึงยอดยกมาจาก${String(previous.period_label || 'เดือนก่อนหน้า')} (เดิม ${roundMoney(beforeRows?.[0]?.amount).toFixed(2)} บาท)`,
      });
      await connection.commit();
      return detail;
    } catch (err) {
      await connection.rollback();
      throw err;
    }
  });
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
  return withLedgerWriteLock(async (connection) => {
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
  });
}

export async function importOpeningSubledgerItems(
  periodId: number,
  items: OpeningSubledgerImportInput[],
  actor: string,
  originType: SubledgerOriginType = 'OPENING_IMPORT',
  options?: { updateOpeningBalances?: boolean }
): Promise<{
  imported_count: number;
  /** รายการที่ตั้งหนี้หรือปรับสิทธิไว้แล้ว จึงคงยอดเดิม */
  skipped_posted_count: number;
  updated_opening_accounts: number;
  detail: TrialBalancePeriodDetail;
}> {
  await ensureRepstmTables();
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('ไม่พบรายการผู้ป่วยค้างรับที่ต้องการนำเข้า');
  }

  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถนำเข้ารายตัวได้');
    }

    const rows: Array<{
      it: OpeningSubledgerImportInput;
      code: string;
      hn: string;
      initialDebt: number;
      patientType: 'OPD' | 'IPD';
      vn: string | null;
      an: string | null;
      serviceDate: string;
      visitKey: string;
    }> = [];
    const positionsByKey = new Map<string, string[]>();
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
      const visitKey = (
        it.is_batch_item
          ? `BATCH:${code}:${serviceDate}:${rowSuffix}`
          : patientType === 'IPD' && an
            ? `IPD:${an}`
            : vn
              ? `OPD:${vn}`
              : `IMP:${hn}:${serviceDate}:${rowSuffix}`
      ).slice(0, 64);
      rows.push({ it, code, hn, initialDebt, patientType, vn, an, serviceDate, visitKey });
      const position = `${it.source_sheet ? `${it.source_sheet} ` : ''}แถว ${it.row_number || i + 1}`;
      const key = `${visitKey}|${code}`;
      positionsByKey.set(key, [...(positionsByKey.get(key) || []), position]);
    }

    const repeated = [...positionsByKey.values()].filter((positions) => positions.length > 1);
    if (repeated.length > 0) {
      const shown = repeated.slice(0, 5).map((positions) => positions.join(' กับ ')).join('; ');
      throw new Error(
        `ไฟล์มี visit เดียวกันในบัญชีเดียวกันมากกว่าหนึ่งแถว: ${shown}${repeated.length > 5 ? ` และอีก ${repeated.length - 5} ชุด` : ''} กรุณารวมเป็นแถวเดียวก่อนนำเข้า ยังไม่มีการบันทึก`
      );
    }

    let importedCount = 0;
    let skippedPostedCount = 0;
    let updatedOpeningAccounts = 0;
    const openingRemainingByAccount = new Map<string, number>();
    const addOpening = (code: string, amount: number) =>
      openingRemainingByAccount.set(code, roundMoney((openingRemainingByAccount.get(code) || 0) + amount));

    await connection.beginTransaction();
    try {
      const existingRows = await loadVisitLedgerRows(
        connection,
        rows.map((r) => ({ visit_key: r.visitKey, patient_type: r.patientType, vn: r.vn, an: r.an })),
        { forUpdate: true }
      );

      for (const { it, code, hn, initialDebt, patientType, vn, an, serviceDate, visitKey } of rows) {
        // หนี้ที่ตั้งประจำเดือน โอนย้าย หรือปรับด้วยหนังสือแล้ว มีเดบิตอยู่ในงวดเดิม นำเข้าทับจะทำให้ยอดงวดนั้นหาย
        const sameAccount = (existingRows.get(visitKey) || []).filter(
          (r) => normalizeAccountCode(String(r.account_code || '')) === code
        );
        const kept = sameAccount.filter(
          (r) => r.origin_type === 'MONTHLY_POSTING' || r.status === 'WRITTEN_OFF' || r.visit_key !== visitKey
        );
        if (kept.length > 0) {
          skippedPostedCount += 1;
          for (const r of kept) {
            if (!r.origin_period_ym || r.origin_period_ym < period.period_ym) addOpening(code, roundMoney(r.remaining_balance));
          }
          continue;
        }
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
            visitKey,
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
        addOpening(code, remaining);
      }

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

      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }

    const skippedNote = skippedPostedCount > 0 ? ` (คงยอดเดิมของรายการที่ตั้งหนี้แล้ว ${skippedPostedCount} รายการ)` : '';
    const detail = await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'OPENING_SAVE',
      auditReason: options?.updateOpeningBalances
        ? `นำเข้ารายตัวจาก Excel ${importedCount} รายการ และตั้งยอดยกมาคุม ${updatedOpeningAccounts} บัญชี${skippedNote}`
        : `นำเข้ารายตัวค้างรับเก่า ${importedCount} รายการ (${originType})${skippedNote}`,
    });
    return {
      imported_count: importedCount,
      skipped_posted_count: skippedPostedCount,
      updated_opening_accounts: updatedOpeningAccounts,
      detail,
    };
  });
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
  skipped_posted_count: number;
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
    skipped_posted_count: result.skipped_posted_count,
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
       WHERE b.status = 'ACTIVE' AND COALESCE(i.settle_action, 'full') <> 'partial'`
    );
    const settledKeys = new Set<string>();
    for (const r of settledRows || []) {
      const pType = String(r.patient_type || 'OPD').includes('IP') ? 'IPD' : 'OPD';
      const ref = pType === 'IPD' ? (r.an || r.vn) : (r.vn || r.an);
      if (ref) settledKeys.add(`${pType}:${String(ref).trim()}`);
    }

    // Load already imported subledger keys
    const [existingSubRows] = await repConn.query<any[]>(
      `SELECT visit_key, account_code, vn, an FROM ar_subledger_item`
    );
    const existingKeys = new Set<string>(
      (existingSubRows || []).flatMap((r: any) => {
        const code = normalizeAccountCode(String(r.account_code));
        return [`${r.visit_key}|${code}`, `${visitRefKey(r)}|${code}`];
      })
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

  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถตัดเหมาสิ้นเดือนได้');
    }

    const clearedSummary: string[] = [];
    await connection.beginTransaction();
    try {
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
           SET capitation_amount = remaining_balance,
               adjusted_amount = GREATEST(0, initial_debt - settled_amount),
               remaining_balance = 0,
               status = 'SETTLED',
               last_settled_date = ?,
               notes = LEFT(CONCAT_WS(' | ', notes, '${CAPITATION_NOTE}'), 500)
           WHERE account_code = ?
             AND status IN ('OPEN', 'PARTIAL')
             AND service_date <= ?`,
          [period.end_date, code, period.end_date]
        );
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }

    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
      auditAction: 'CAPITATION_CLEAR',
      auditReason: clearedSummary.length > 0
        ? `ตัดเหมาสิ้นเดือน ${clearedSummary.join(', ')}`
        : 'ไม่มียอดคงเหลือให้ตัดเหมาสิ้นเดือน',
    });
  });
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
  if (isReversalRef(payload.ref_no)) {
    throw new Error(`เลขอ้างอิงที่ขึ้นต้นด้วย ${REVERSAL_REF_PREFIX} สงวนไว้สำหรับรายการกลับของระบบ`);
  }

  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถเพิ่มรายการปรับปรุงได้');
    }
    const entryDate = normalizeDateStr(payload.entry_date) || period.end_date;
    if (entryDate < period.start_date || entryDate > period.end_date) {
      throw new Error(`วันที่ลงรายการต้องอยู่ใน${period.period_label} (${period.start_date} ถึง ${period.end_date})`);
    }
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
  });
}

export async function deleteManualEntry(
  periodId: number,
  entryId: number,
  actor: string
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถลบรายการปรับปรุงได้');
    }
    const [entryRows] = await connection.query<any[]>(
      `SELECT ref_no, auto_match_batch_id, entry_type, account_code, description FROM ar_trial_balance_manual_entry WHERE id = ? AND period_id = ? LIMIT 1`,
      [entryId, period.id]
    );
    if (isReversalRef(entryRows?.[0]?.ref_no)) {
      throw new Error('รายการนี้เป็นรายการกลับจากการยกเลิกเอกสารในงวดที่ล็อกแล้ว จึงลบไม่ได้');
    }
    if (entryRows?.[0]?.auto_match_batch_id) {
      throw new Error('รายการนี้มาจาก Auto-Match กรุณายกเลิกทั้งชุดแทนการลบ เพื่อคืนยอดลูกหนี้และเงินที่ใช้ไป');
    }
    if (isReclassEntry(entryRows?.[0])) {
      throw new Error('รายการนี้เป็นครึ่งหนึ่งของการโอนย้ายบัญชี ลบด้านเดียวจะทำให้ยอดไม่ตรงรายตัว กรุณาโอนลูกหนี้กลับบัญชีเดิมแทน');
    }
    const entry = entryRows?.[0];
    await connection.beginTransaction();
    try {
      await connection.query(
        `DELETE FROM ar_trial_balance_manual_entry WHERE id = ? AND period_id = ?`,
        [entryId, period.id]
      );
      // รายการตัดเหมาที่ระบบสร้างปิดลูกหนี้รายตัวไว้ด้วย จึงต้องเปิดคืนพร้อมกัน
      if (entry?.entry_type === 'CAPITATION_CLEAR' && entry.ref_no === `CAP-${period.period_ym}`) {
        await reopenCapitationItems(connection, String(entry.account_code), period.end_date);
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }
    return await recalculateWithConnection(connection, period, actor, {
      skipHosxpPull: true,
    });
  });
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
         AND origin_period_ym <= ?
       ORDER BY service_date ASC, id ASC`,
      [accountCode, period.period_ym]
    );
    // แสดงยอด ณ สิ้นงวดที่ดู หนี้ที่รับเงินในเดือนถัดมายังต้องเห็นในงวดนี้
    const closingById = new Map<number, number>();
    for (const debt of await loadLedgerDebts(connection, period.period_ym)) {
      if (debt.account_code !== accountCode) continue;
      const row = computeLedgerRegisterRow(debt, { start: period.start_date, end: period.end_date });
      if (row && Math.abs(row.closing) >= 0.01) closingById.set(debt.id, row.closing);
    }

    const laterPaid = (r: any): number => roundMoney((closingById.get(Number(r.id)) || 0) - roundMoney(r.remaining_balance));
    const items: SubledgerItemRecord[] = (rows || []).filter((r: any) => closingById.has(Number(r.id))).map((r: any) => ({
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
      settled_amount: roundMoney(Math.max(0, roundMoney(r.settled_amount) - laterPaid(r))),
      adjusted_amount: roundMoney(r.adjusted_amount),
      remaining_balance: closingById.get(Number(r.id)) || 0,
      status: (closingById.get(Number(r.id)) === roundMoney(r.initial_debt) ? 'OPEN' : 'PARTIAL') as SubledgerStatus,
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

/** รายการคู่ Dr./Cr. ที่เกิดจากการโอนย้ายลูกหนี้ข้ามบัญชี */
const isReclassEntry = (entry: { ref_no?: unknown; description?: unknown } | undefined): boolean =>
  String(entry?.ref_no || '') === 'RECLASS' || /^(?:โอนย้าย|รับโอน)ลูกหนี้ \d+ รายการ /.test(String(entry?.description || ''));

export async function lockTrialBalancePeriod(
  periodId: number,
  actor: string,
  options?: { confirmNextOpeningChange?: boolean }
): Promise<TrialBalancePeriodDetail> {
  await ensureRepstmTables();
  return withLedgerWriteLock(async (connection) => {
    let period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีอยู่แล้ว');
    }

    // งวดก่อนหน้าที่ยังเปิดและมียอดต้องล็อกก่อน มิฉะนั้นยอดยกมาของงวดนี้จะค้างเป็นยอดเก่า
    const [earlierOpen] = await connection.query<any[]>(
      `SELECT p.period_label FROM ar_trial_balance_period p
       WHERE p.status = 'OPEN' AND p.period_ym < ?
         AND EXISTS (
           SELECT 1 FROM ar_trial_balance_line l
           WHERE l.period_id = p.id
             AND (l.opening_balance <> 0 OR l.debit_posting <> 0 OR l.debit_adjustment <> 0
               OR l.credit_settlement <> 0 OR l.credit_adjustment <> 0 OR l.closing_balance <> 0)
         )
       ORDER BY p.period_ym ASC LIMIT 1`,
      [period.period_ym]
    );
    if (Array.isArray(earlierOpen) && earlierOpen.length > 0) {
      throw new Error(`กรุณาปิดงวด${String(earlierOpen[0].period_label || 'ก่อนหน้า')} ก่อน จึงจะปิดงวดนี้ได้`);
    }
    // ยอดยกต่อไปเดือนถัดไปตามปฏิทินเท่านั้น ถ้าข้ามเดือนยอดจะขาดช่วง
    const [gapRows] = await connection.query<any[]>(
      `SELECT p.period_label FROM ar_trial_balance_period p
       WHERE p.period_ym < ?
         AND EXISTS (SELECT 1 FROM ar_trial_balance_line l WHERE l.period_id = p.id AND l.closing_balance <> 0)
         AND NOT EXISTS (SELECT 1 FROM ar_trial_balance_period q WHERE q.period_ym = ?)
       ORDER BY p.period_ym DESC LIMIT 1`,
      [period.period_ym, getPreviousPeriodYm(period.period_ym)]
    );
    if (Array.isArray(gapRows) && gapRows.length > 0) {
      throw new Error(
        `ยังไม่มีงวดของเดือนก่อนหน้า ทั้งที่${String(gapRows[0].period_label || 'งวดเก่า')} มียอดคงเหลือ กรุณาเปิดและปิดงวดที่ข้ามไปก่อน`
      );
    }

    // คำนวณก่อนล็อก เพื่อให้เอกสารที่เพิ่งบันทึกในงวดนี้อยู่ในยอดที่ล็อก
    await recalculateWithConnection(connection, period, actor, { skipHosxpPull: true });
    period = await getPeriodByIdOrThrow(connection, period.id);

    // Propagate closing_balance to next month's opening_balance if next month exists and is OPEN
    const nextYm = getNextPeriodYm(period.period_ym);
    const [nextRows] = await connection.query<any[]>(
      `SELECT id, status, period_label FROM ar_trial_balance_period WHERE period_ym = ? LIMIT 1`,
      [nextYm]
    );
    const nextPeriodId =
      Array.isArray(nextRows) && nextRows.length > 0 && String(nextRows[0].status) === 'OPEN' ? Number(nextRows[0].id) : 0;
    if (nextPeriodId && !options?.confirmNextOpeningChange) {
      // ยอดยกมาเดือนถัดไปอาจเป็นยอดที่ฝ่ายบัญชีกรอกไว้ ห้ามเขียนทับโดยผู้ปิดงวดไม่รู้
      const sumOpening = async (id: number, column: 'opening_balance' | 'closing_balance') => {
        const [rows] = await connection.query<any[]>(
          `SELECT account_code, ${column} AS amount FROM ar_trial_balance_line WHERE period_id = ?`,
          [id]
        );
        return new Map(((rows || []) as any[]).map((r) => [normalizeAccountCode(String(r.account_code)), roundMoney(r.amount)]));
      };
      const closing = await sumOpening(period.id, 'closing_balance');
      const opening = await sumOpening(nextPeriodId, 'opening_balance');
      const total = (map: Map<string, number>) => roundMoney([...map.values()].reduce((sum, v) => sum + v, 0));
      const changed = [...new Set([...closing.keys(), ...opening.keys()])].some(
        (code) => Math.abs((closing.get(code) || 0) - (opening.get(code) || 0)) >= 0.01
      );
      if (changed && [...opening.values()].some((v) => v !== 0)) {
        throw new Error(
          `การปิดงวดนี้จะเปลี่ยนยอดยกมาของ${String(nextRows[0].period_label || 'เดือนถัดไป')} จาก ${total(opening).toFixed(2)} เป็น ${total(closing).toFixed(2)} บาท กรุณายืนยันการเปลี่ยนยอดก่อน`
        );
      }
    }

    const nextLog: PeriodAuditEntry[] = [
      ...period.audit_log,
      { action: 'LOCK' as const, by: actor || 'system', at: new Date().toISOString(), reason: 'ปิดงวดส่งงานบัญชี' },
    ].slice(-100);

    // ล็อกงวดกับยกยอดไปเดือนถัดไปต้องสำเร็จพร้อมกัน
    await connection.beginTransaction();
    try {
      await connection.query(
        `UPDATE ar_trial_balance_period
         SET status = 'LOCKED', locked_by = ?, locked_at = NOW(), audit_log_json = ?
         WHERE id = ?`,
        [actor || 'system', JSON.stringify(nextLog), period.id]
      );
      if (nextPeriodId) {
        await copyClosingToOpening(connection, period.id, nextPeriodId);
        const nextPeriod = await getPeriodByIdOrThrow(connection, nextPeriodId);
        await recalculateWithConnection(connection, nextPeriod, actor, { skipHosxpPull: true });
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }

    const updated = await getPeriodByIdOrThrow(connection, period.id);
    return await buildPeriodDetailFromConnection(connection, updated);
  });
}

// ==========================================
// Phase 2: Auto-Match REP/STM & Cross-Account Reclassification
// ==========================================

const chunkArray = <T,>(arr: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

/** แถวการจ่ายของชุดนำเข้าปัจจุบัน ไม่รวมชุดที่ถูกแทนแล้ว */
const paymentRowSql = (source: 'STM' | 'REP'): string =>
  source === 'STM'
    ? `SELECT id, data_type, record_uid, tran_id, statement_no, hn, an, vn, pid, service_datetime, senddate,
              paid_amount, filename
       FROM repstm_statement_data p
       WHERE NOT EXISTS (SELECT 1 FROM repstm_import_batch r WHERE r.replaces_batch_id = p.batch_id)`
    : `SELECT id, 'REP' AS data_type, record_uid, tran_id, rep_no, hn, an, vn, pid, admdate, dchdate, senddate,
              compensated, nhso, filename
       FROM rep_data p
       WHERE NOT EXISTS (SELECT 1 FROM repstm_import_batch r WHERE r.replaces_batch_id = p.batch_id)`;

const toPaymentCandidate = (
  source: 'STM' | 'REP',
  r: any
): { candidate: PaymentMatchCandidate; identity: PaymentIdentity } => {
  const id = Number(r.id);
  const candidate: PaymentMatchCandidate = {
    source,
    source_id: id,
    ref_no: String((source === 'STM' ? r.statement_no : r.rep_no) || `${source}-${id}`),
    hn: r.hn ? String(r.hn) : null,
    an: r.an ? String(r.an) : null,
    vn: r.vn ? String(r.vn) : null,
    cid: r.pid ? String(r.pid) : null,
    service_date: normalizeDateStr(
      source === 'STM' ? r.service_datetime || r.senddate : r.admdate || r.dchdate || r.senddate
    ),
    paid_amount: (source === 'STM' ? resolveStatementPaidAmount(r) : resolveRepPaidAmount(r)) ?? 0,
    // ไฟล์ส่วนใหญ่ไม่มีวันที่โอน ห้ามใช้วันรับบริการแทน เพราะผู้ใช้จะเข้าใจว่าเป็นวันที่รับเงิน
    transfer_date: normalizeDateStr(r.senddate),
    filename: String(r.filename || ''),
  };
  const identity: PaymentIdentity = {
    source: String(r.data_type).toUpperCase() as PaymentIdentity['source'],
    record_uid: String(r.record_uid || ''),
    tran_id: r.tran_id ? String(r.tran_id) : null,
    ref_no: candidate.ref_no,
    hn: candidate.hn,
    an: candidate.an,
    service_date: candidate.service_date,
  };
  return { candidate: { ...candidate, payment_key: resolvePaymentKey(identity) }, identity };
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
    const legacyIds = new Set((await loadLegacyMatchedDebts(connection)).map((debt) => Number(debt.id)));
    const legacyRows = (itemRows || []).filter((r: any) => legacyIds.has(Number(r.id)));
    const legacyBlocked = {
      legacy_credit_count: legacyRows.length,
      legacy_credit_amount: roundMoney(legacyRows.reduce((sum: number, r: any) => sum + roundMoney(r.remaining_balance), 0)),
    };
    const matchableRows = (itemRows || []).filter((r: any) => !legacyIds.has(Number(r.id)));
    const subledgerItems: AutoMatchSubledgerInput[] = matchableRows.map((r: any) => ({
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
      return { ...matchSubledgerWithPayments([], []), ...legacyBlocked };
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

    const fetched = new Map<string, ReturnType<typeof toPaymentCandidate>>();
    const fetchByColumn = async (source: 'STM' | 'REP', col: 'an' | 'hn' | 'pid', values: string[]) => {
      for (const batch of chunkArray(values, 400)) {
        const [rows] = await connection.query<any[]>(
          `${paymentRowSql(source)} AND p.${col} IN (${batch.map(() => '?').join(',')})`,
          batch
        );
        for (const r of rows || []) fetched.set(`${source}:${Number(r.id)}`, toPaymentCandidate(source, r));
      }
    };

    const anList = Array.from(anSet);
    const hnList = Array.from(hnSet);
    const cidList = Array.from(cidSet);

    if (sources.includes('STM')) {
      await fetchByColumn('STM', 'an', anList);
      await fetchByColumn('STM', 'hn', hnList);
      await fetchByColumn('STM', 'pid', cidList);
    }
    if (sources.includes('REP')) {
      await fetchByColumn('REP', 'an', anList);
      await fetchByColumn('REP', 'hn', hnList);
      await fetchByColumn('REP', 'pid', cidList);
    }

    const paidRows = [...fetched.values()].filter((p) => p.candidate.paid_amount > 0);
    const unpaidCandidates = [...fetched.values()].filter((p) => p.candidate.paid_amount <= 0).map((p) => p.candidate);
    const usedPayments = await findUsedPayments(connection, paidRows.map((p) => p.identity));
    const isUsed = (p: (typeof paidRows)[number]) => usedPayments.has(resolvePaymentKey(p.identity));
    const candidates = paidRows.filter((p) => !isUsed(p)).map((p) => p.candidate);
    const usedCandidates = paidRows.filter(isUsed).map((p) => p.candidate);

    const matchOptions = { maxDateDiffDays: options?.maxDateDiffDays ?? 1 };
    const summary = matchSubledgerWithPayments(subledgerItems, candidates, matchOptions);
    return {
      ...summary,
      ...legacyBlocked,
      awaiting_payment_count: countItemsAwaitingPayment(
        subledgerItems,
        summary.proposals,
        unpaidCandidates,
        matchOptions
      ),
      used_payment_count: countItemsAwaitingPayment(
        subledgerItems,
        summary.proposals,
        usedCandidates,
        matchOptions
      ),
    };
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
      source_id?: number;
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
  let locked = false;
  try {
    // ใช้ lock เดียวกับการออกใบสำคัญ เพื่อไม่ให้สองคำขอตัดหนี้จากยอดค้างเดียวกัน
    const [lockRows] = await connection.query<any[]>("SELECT GET_LOCK('FDH_SETTLEMENT_WRITE', 15) AS acquired");
    if (Number(lockRows?.[0]?.acquired) !== 1) throw new Error('มีการบันทึกตัดลูกหนี้อยู่ กรุณาลองใหม่');
    locked = true;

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
      // อ่านยอดจ่ายจากฐานข้อมูล ไม่ใช้ยอดที่หน้าจอส่งมา และล็อกแถวไว้ไม่ให้ชุดนำเข้าถูกลบระหว่างตัด
      const paymentRows = new Map<string, ReturnType<typeof toPaymentCandidate>>();
      for (const source of ['STM', 'REP'] as const) {
        const ids = [
          ...new Set(items.filter((i) => (i.source || 'STM') === source).map((i) => Number(i.source_id))),
        ].filter((id) => Number.isSafeInteger(id) && id > 0);
        for (const batch of chunkArray(ids, 400)) {
          const [rows] = await connection.query<any[]>(
            `${paymentRowSql(source)} AND p.id IN (${batch.map(() => '?').join(',')}) FOR UPDATE`,
            batch
          );
          for (const r of rows || []) paymentRows.set(`${source}:${Number(r.id)}`, toPaymentCandidate(source, r));
        }
      }
      const usedPayments = await findUsedPayments(
        connection,
        [...paymentRows.values()].map((p) => p.identity)
      );
      const legacyIds = new Set((await loadLegacyMatchedDebts(connection)).map((debt) => Number(debt.id)));
      const usageRows: Parameters<typeof recordPaymentUsage>[2] = [];

      for (const reqItem of items) {
        const subId = Number(reqItem.subledger_id);
        if (!Number.isSafeInteger(subId) || subId <= 0) continue;
        if (legacyIds.has(subId)) throw new Error(`มีลูกหนี้ที่${LEGACY_MATCH_ERROR}`);

        const [rows] = await connection.query<any[]>(
          `SELECT id, account_code, initial_debt, settled_amount, adjusted_amount, over_amount, remaining_balance, status
           FROM ar_subledger_item
           WHERE id = ? LIMIT 1 FOR UPDATE`,
          [subId]
        );
        const row = Array.isArray(rows) ? rows[0] : undefined;
        const currentRemaining = roundMoney(row?.remaining_balance);
        // ยอดค้างตอนค้นหา = ยอดตัด + ส่วนต่ำ หากไม่ตรงแปลว่ามีผู้ตัดหรือปรับรายการนี้ไปแล้ว
        const previewRemaining = roundMoney(
          (Number(reqItem.settled_to_apply) || 0) + (Number(reqItem.under_amount) || 0)
        );
        if (!row || currentRemaining <= 0.005 || Math.abs(currentRemaining - previewRemaining) > 0.005) {
          throw new Error('ยอดค้างรับเปลี่ยนไปหลังการค้นหา อาจมีผู้อื่นตัดรายการนี้แล้ว กรุณาค้นหาคู่ตัดหนี้ใหม่');
        }

        const payment = paymentRows.get(`${reqItem.source || 'STM'}:${Number(reqItem.source_id)}`);
        const paid = payment?.candidate.paid_amount ?? 0;
        const applySettle = roundMoney(Math.min(currentRemaining, paid));
        if (!payment || paid <= 0.005 || Math.abs(applySettle - (Number(reqItem.settled_to_apply) || 0)) > 0.005) {
          throw new Error('ข้อมูลการจ่ายเปลี่ยนไปหลังการค้นหา กรุณาค้นหาคู่ตัดหนี้ใหม่');
        }
        const usedBy = usedPayments.get(resolvePaymentKey(payment.identity));
        if (usedBy) {
          throw new Error(`เงินรายการ ${payment.candidate.ref_no} ใช้ตัดหนี้ไปแล้ว: ${usedBy.label} กรุณาค้นหาคู่ตัดหนี้ใหม่`);
        }
        const applyOver = roundMoney(Math.max(0, paid - currentRemaining));
        const residual = roundMoney(Math.max(0, currentRemaining - applySettle));
        const applyUnder =
          payload.closeUnderAsAdjustment && residual > 0.005
            ? roundMoney(Math.min(residual, Math.max(0, Number(reqItem.under_amount ?? residual))))
            : 0;
        usageRows.push({
          payment: payment.identity,
          paid_amount: paid,
          subledger_id: subId,
          applied: { settled: applySettle, writeoff: applyUnder, over: applyOver },
        });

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

      if (usageRows.length > 0) {
        await recordPaymentUsage(connection, { type: 'AUTO_MATCH', ref: autoMatchBatchId }, usageRows, actor);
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
    let reusable = true;
    try {
      if (locked) await connection.query("SELECT RELEASE_LOCK('FDH_SETTLEMENT_WRITE')");
    } catch {
      reusable = false;
      connection.destroy();
    } finally {
      if (reusable) connection.release();
    }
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

  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถโอนย้ายสิทธิข้ามบัญชีได้');
    }

    const entryDate = normalizeDateStr(payload.entryDate) || period.end_date;
    if (entryDate < period.start_date || entryDate > period.end_date) {
      throw new Error(`วันที่โอนย้ายต้องอยู่ใน${period.period_label} (${period.start_date} ถึง ${period.end_date})`);
    }
    const docNo = normalizeNullableStr(payload.docNo, 64);
    const reason = String(payload.reason || '').trim();
    const amountBySource = new Map<string, { amount: number; count: number }>();
    let transferredCount = 0;
    let totalAmount = 0;

    await connection.beginTransaction();
    try {
      const placeholders = ids.map(() => '?').join(',');
      const [rows] = await connection.query<any[]>(
        `SELECT * FROM ar_subledger_item WHERE id IN (${placeholders}) AND status IN ('OPEN', 'PARTIAL') AND remaining_balance > 0.005 FOR UPDATE`,
        ids
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error('ไม่พบรายการค้างรับที่สามารถโอนย้ายได้');
      }
      const legacyIds = new Set((await loadLegacyMatchedDebts(connection)).map((debt) => Number(debt.id)));
      if (rows.some((r) => legacyIds.has(Number(r.id)))) throw new Error(`มีลูกหนี้ที่${LEGACY_MATCH_ERROR}`);
      // หนี้ของเดือนหลังยังไม่มีในยอดคุมงวดนี้ โอนแล้วบัญชีต้นทางจะติดลบ
      const laterCount = rows.filter((r) => normalizeDateStr(r.service_date) > period.end_date).length;
      if (laterCount > 0) {
        throw new Error(
          `มี ${laterCount} รายการที่รับบริการหลังสิ้น${period.period_label} กรุณาโอนในงวดของเดือนที่รับบริการ`
        );
      }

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
  });
}

export interface LockedPeriodReversal {
  locked_period_label: string;
  reversal_period_ym: string;
  reversal_period_label: string;
}

/**
 * ยกเลิกเอกสารที่นับอยู่ในงวดที่ล็อกแล้ว: คงยอดงวดเดิมไว้ และลงรายการกลับในงวดที่เปิดอยู่ถัดไป
 * ต้องเรียกภายใน transaction และ lock การเขียนลูกหนี้ คืน null เมื่อไม่ต้องลงรายการกลับ
 */
export async function postLockedPeriodReversal(
  connection: any,
  doc: {
    kind: 'SETTLEMENT' | 'MEMO';
    id: number;
    docNo: string;
    reason: string;
    /** ยอดที่เอกสารเดิมลงไว้ต่อบัญชี */
    posted: Array<{ account_code: string; debit: number; credit: number }>;
  },
  actor: string
): Promise<LockedPeriodReversal | null> {
  const [table, dateColumn] =
    doc.kind === 'SETTLEMENT'
      ? ['receivable_settlement_batch', 'transfer_date']
      : ['receivable_adjustment_memo', 'memo_date'];
  const [lockedRows] = await connection.query(
    `SELECT p.period_ym, p.period_label, COALESCE(d.created_at <= p.locked_at, 1) AS counted
     FROM ${table} d
     INNER JOIN ar_trial_balance_period p ON d.${dateColumn} BETWEEN p.start_date AND p.end_date
     WHERE d.id = ? AND p.status = 'LOCKED' LIMIT 1`,
    [doc.id]
  );
  const lockedPeriod = Array.isArray(lockedRows) ? lockedRows[0] : undefined;
  // เอกสารที่บันทึกหลังล็อก (ก่อนมีการป้องกัน) ไม่เคยอยู่ในยอดที่ล็อก จึงไม่มีอะไรให้กลับรายการ
  if (!lockedPeriod || !Number(lockedPeriod.counted)) return null;

  const [openRows] = await connection.query(
    `SELECT period_ym FROM ar_trial_balance_period
     WHERE status = 'OPEN' AND period_ym > ? ORDER BY period_ym ASC LIMIT 1`,
    [lockedPeriod.period_ym]
  );
  let targetYm = Array.isArray(openRows) && openRows[0] ? String(openRows[0].period_ym) : '';
  if (!targetYm) {
    const [lastRows] = await connection.query(`SELECT MAX(period_ym) AS last_ym FROM ar_trial_balance_period`);
    targetYm = getNextPeriodYm(String(lastRows[0].last_ym));
  }
  const target = await getPeriodByIdOrThrow(connection, await createPeriodWithOpening(connection, targetYm, actor));

  const label = doc.kind === 'SETTLEMENT' ? 'ใบสำคัญ' : 'หนังสือปรับปรุง';
  const description = `กลับรายการ${label} ${doc.docNo} (${String(lockedPeriod.period_label)}): ${doc.reason}`.slice(0, 500);
  for (const row of doc.posted) {
    const code = normalizeAccountCode(row.account_code);
    if (!code || code === '-') continue;
    for (const [entryType, amount] of [
      ['MANUAL_DEBIT', roundMoney(row.credit)],
      ['MANUAL_CREDIT', roundMoney(row.debit)],
    ] as const) {
      if (amount <= 0) continue;
      await connection.query(
        `INSERT INTO ar_trial_balance_manual_entry
           (period_id, account_code, entry_type, amount, entry_date, ref_no, description, created_by)
         VALUES (?, ?, ?, ?, LEAST(GREATEST(CURDATE(), ?), ?), ?, ?, ?)`,
        [
          target.id,
          code,
          entryType,
          amount,
          target.start_date,
          target.end_date,
          `${REVERSAL_REF_PREFIX}${doc.docNo}`,
          description,
          (actor || 'system').slice(0, 64),
        ]
      );
    }
  }
  return {
    locked_period_label: String(lockedPeriod.period_label || ''),
    reversal_period_ym: target.period_ym,
    reversal_period_label: target.period_label,
  };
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
  return withLedgerWriteLock(async (connection) => {
    const period = await getPeriodByIdOrThrow(connection, periodId);
    if (period.status !== 'LOCKED') {
      throw new Error('งวดนี้ยังเปิดอยู่ ไม่จำเป็นต้องปลดล็อก');
    }
    const [laterLocked] = await connection.query<any[]>(
      `SELECT period_label FROM ar_trial_balance_period
       WHERE status = 'LOCKED' AND period_ym > ? ORDER BY period_ym DESC LIMIT 1`,
      [period.period_ym]
    );
    if (Array.isArray(laterLocked) && laterLocked.length > 0) {
      throw new Error(`กรุณาปลดล็อกงวด${String(laterLocked[0].period_label || 'ถัดไป')} ก่อน เพราะยอดยกมาของงวดนั้นมาจากงวดนี้`);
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
  });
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
