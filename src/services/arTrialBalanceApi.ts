export type TrialBalancePeriodStatus = 'OPEN' | 'LOCKED';
export type TrialBalanceManualEntryType =
  | 'CAPITATION_CLEAR'
  | 'MANUAL_DEBIT'
  | 'MANUAL_CREDIT'
  | 'UNMATCHED_CLEAR';

export interface PeriodAuditEntry {
  action:
    | 'LOCK'
    | 'UNLOCK'
    | 'RECALCULATE'
    | 'OPENING_SAVE'
    | 'CAPITATION_CLEAR'
    | 'MONTHLY_POSTING'
    | 'AUTO_MATCH_VOID'
    | 'ADMIN_RESET'
    | string;
  by: string;
  at: string;
  reason?: string;
}

export interface TrialBalancePeriod {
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

export interface TrialBalanceLine {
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
  lines: TrialBalanceLine[];
  subtotal: TrialBalanceTotals;
}

export interface TrialBalanceManualEntry {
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

export interface TrialBalancePeriodDetail {
  period: TrialBalancePeriod;
  lines: TrialBalanceLine[];
  groups: TrialBalanceGroupSummary[];
  grand_total: TrialBalanceTotals;
  manual_entries: TrialBalanceManualEntry[];
  unmatched_account_count: number;
}

export interface SubledgerItem {
  id?: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  origin_type: 'OPENING_IMPORT' | 'OPENING_HOSXP' | 'MONTHLY_POSTING';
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
  status: 'OPEN' | 'PARTIAL' | 'SETTLED' | 'WRITTEN_OFF';
  last_settled_date: string | null;
  notes: string | null;
  counterparty_name?: string | null;
  doc_no?: string | null;
  rep_no?: string | null;
  writeoff_amount?: number;
  over_amount?: number;
  auto_match_batch_id?: string | null;
  source_sheet?: string | null;
  date_anomaly?: null | 'AUTO_FIXED' | 'NEEDS_REVIEW';
  is_unmatched_opening?: boolean;
}

export interface WorkbookSheetSummary {
  sheetName: string;
  mappedAccountCode: string | null;
  mappedAccountName: string | null;
  patientType: 'OPD' | 'IPD';
  category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL' | 'UNKNOWN';
  allowBatchWithoutHn: boolean;
  totalDataRows: number;
  openRowCount: number;
  skippedZeroCount: number;
  negativeRowCount: number;
  dateAutoFixedCount: number;
  dateNeedsReviewCount: number;
  missingHnCount: number;
  totalRemainingAmount: number;
  totalOpeningAmount: number;
  totalPaidAmount: number;
  detectedHeaders: string[];
}

export interface WorkbookAnomalyItem {
  sheetName: string;
  rowNumber: number;
  type: 'NEGATIVE_BALANCE' | 'DATE_AUTO_FIXED' | 'DATE_NEEDS_REVIEW' | 'MISSING_HN' | 'UNMAPPED_SHEET';
  message: string;
  rawDate?: string;
  fixedDate?: string;
  amount?: number;
}

export interface WorkbookPreviewResponse {
  fileName: string;
  sheetSummaries: WorkbookSheetSummary[];
  anomalies: WorkbookAnomalyItem[];
  totals: {
    sheetCount: number;
    mappedSheetCount: number;
    unmappedSheetCount: number;
    totalDataRows: number;
    openRowCount: number;
    skippedZeroCount: number;
    negativeRowCount: number;
    dateAutoFixedCount: number;
    dateNeedsReviewCount: number;
    totalRemainingAmount: number;
  };
}

export interface WorkbookCommitResponse {
  imported_count: number;
  skipped_posted_count: number;
  updated_opening_accounts: number;
  parse_totals: WorkbookPreviewResponse['totals'];
  detail: TrialBalancePeriodDetail;
}

export interface AutoMatchProposal {
  subledger_id: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  patient_type: 'OPD' | 'IPD';
  hn: string;
  an: string | null;
  patient_name: string;
  service_date: string;
  remaining_balance: number;
  source: 'STM' | 'REP';
  source_id: number;
  ref_no: string;
  transfer_date: string;
  filename: string;
  paid_amount: number;
  settled_to_apply: number;
  over_amount: number;
  under_amount: number;
  match_rule: 'EXACT_AN' | 'REP_NO_HN' | 'HN_DATE' | 'CID_DATE';
  confidence: 'HIGH' | 'MEDIUM';
  score: number;
  date_diff_days: number | null;
}

export interface AutoMatchSummary {
  total_open_items: number;
  matched_count: number;
  unmatched_count: number;
  high_confidence_count: number;
  medium_confidence_count: number;
  total_remaining_matched: number;
  total_paid_matched: number;
  total_over_amount: number;
  total_under_amount: number;
  awaiting_payment_count?: number;
  used_payment_count?: number;
  legacy_credit_count?: number;
  legacy_credit_amount?: number;
  proposals: AutoMatchProposal[];
}

export interface AutoMatchCommitResponse {
  auto_match_batch_id?: string;
  settled_count: number;
  total_settled_amount: number;
  total_over_amount?: number;
  total_under_adjusted: number;
  detail: TrialBalancePeriodDetail;
}

export interface ReclassifySubledgerResponse {
  transferred_count: number;
  total_amount: number;
  detail: TrialBalancePeriodDetail;
}

export interface AgingBuckets {
  b0_30: number;
  b31_60: number;
  b61_90: number;
  b91_180: number;
  b181_365: number;
  b_over_365: number;
  total: number;
  item_count: number;
  date_auto_fixed_count: number;
  date_needs_review_count: number;
}

export interface AgingAccountRow extends AgingBuckets {
  account_code: string;
  account_name: string;
  category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL' | 'UNKNOWN';
}

export interface AgingCategorySummary extends AgingBuckets {
  category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL' | 'UNKNOWN';
  category_label: string;
}

export interface ArAgingReport {
  as_of_date: string;
  categories: AgingCategorySummary[];
  accounts: AgingAccountRow[];
  grand_total: AgingBuckets;
}

export interface CounterpartyStatementGroup {
  counterparty_name: string;
  account_codes: string[];
  item_count: number;
  b0_90: number;
  b91_180: number;
  b_over_180: number;
  total_remaining: number;
  items: Array<{
    id: number;
    account_code: string;
    hn: string;
    an: string | null;
    patient_name: string;
    service_date: string;
    age_days: number;
    doc_no: string | null;
    remaining_balance: number;
  }>;
}

export interface CounterpartyStatementReport {
  as_of_date: string;
  total_counterparties: number;
  total_items: number;
  total_remaining: number;
  groups: CounterpartyStatementGroup[];
}

export interface StandardWorkbookExportPayload {
  category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL' | 'UNKNOWN';
  fileName: string;
  title: string;
  periodLabel: string;
  hospitalName: string;
  sheets: Array<{
    sheetName: string;
    accountCode: string;
    accountName: string;
    patientType: 'OPD' | 'IPD';
    headers: string[];
    rows: Array<Array<string | number>>;
    totalRemaining: number;
    itemCount: number;
  }>;
  totalItems: number;
  totalRemaining: number;
}

export interface AccountSubledgerDetail {
  period: TrialBalancePeriod;
  line: TrialBalanceLine;
  items: SubledgerItem[];
  itemized_total_remaining: number;
  unmatched_opening_balance: number;
  reconciled_total: number;
  is_reconciled: boolean;
}

export interface HosxpHistoryPreviewItem {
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
  pttype: string | null;
  pttype_name: string | null;
  initial_debt: number;
  settled_amount: number;
}

export interface TrialBalanceMeta {
  hospital: { hospitalCode: string; hospitalName: string };
  groups: Array<{ groupCode: string; groupName: string; subtotalLabel: string }>;
  accounts: Array<{
    order: number;
    groupCode: string;
    code: string;
    name: string;
    parentCode?: string;
    isIpd: boolean;
    controlRegister: 'รายสิทธิ' | 'รายตัว';
    isCapitationZeroOut: boolean;
  }>;
  capitationDefaultAccounts: string[];
}

export interface ClosingCheckResult {
  id: string;
  level: 'OK' | 'INFO' | 'WARN' | 'BLOCK';
  title: string;
  detail: string;
  action: string;
  amount: number | null;
  count: number | null;
  accounts: Array<{ account_code: string; account_name: string; expected: number; actual: number; difference: number }>;
}

export interface PeriodClosingCheck {
  period_id: number;
  period_ym: string;
  period_label: string;
  status: TrialBalancePeriodStatus;
  can_lock: boolean;
  warning_count: number;
  checks: ClosingCheckResult[];
  next_opening_change: { period_ym: string; period_label: string; before: number; after: number } | null;
}

const API_BASE = '/api/receivables/trial-balance';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) {
    throw new Error(body?.error || `HTTP ${res.status}`);
  }
  return body.data as T;
}

export const arTrialBalanceApi = {
  getMeta: () => requestJson<TrialBalanceMeta>(`${API_BASE}/meta`),
  listPeriods: () => requestJson<TrialBalancePeriod[]>(`${API_BASE}/periods`),
  getPeriodDetail: (periodYm: string) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${encodeURIComponent(periodYm)}`),
  recalculate: (periodId: number) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/recalculate`, {
      method: 'POST',
    }),
  saveOpeningBalances: (
    periodId: number,
    items: Array<{ account_code: string; account_name?: string; opening_balance: number; notes?: string | null }>
  ) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/opening-balances`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  importOpeningSubledger: (
    periodId: number,
    items: Array<{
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
      notes?: string | null;
    }>
  ) =>
    requestJson<{ imported_count: number; skipped_posted_count: number; detail: TrialBalancePeriodDetail }>(
      `${API_BASE}/periods/${periodId}/opening-subledger`,
      {
        method: 'POST',
        body: JSON.stringify({ items }),
      }
    ),
  previewHosxpHistory: (
    periodId: number,
    payload: { startDate: string; endDate: string; accountCode?: string; patientScope?: 'ALL' | 'OPD' | 'IPD'; limit?: number }
  ) =>
    requestJson<HosxpHistoryPreviewItem[]>(`${API_BASE}/periods/${periodId}/hosxp-history/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importHosxpHistory: (periodId: number, items: HosxpHistoryPreviewItem[]) =>
    requestJson<{ imported_count: number; skipped_posted_count: number; detail: TrialBalancePeriodDetail }>(
      `${API_BASE}/periods/${periodId}/hosxp-history/import`,
      {
        method: 'POST',
        body: JSON.stringify({ items }),
      }
    ),
  applyCapitationClear: (periodId: number, accountCodes?: string[]) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/capitation-clear`, {
      method: 'POST',
      body: JSON.stringify({ accountCodes }),
    }),
  addManualEntry: (
    periodId: number,
    payload: {
      account_code: string;
      entry_type: TrialBalanceManualEntryType;
      amount: number;
      entry_date?: string;
      ref_no?: string;
      description?: string;
    }
  ) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/manual-entries`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteManualEntry: (periodId: number, entryId: number) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/manual-entries/${entryId}`, {
      method: 'DELETE',
    }),
  getSubledger: (periodId: number, accountCode: string) =>
    requestJson<AccountSubledgerDetail>(
      `${API_BASE}/periods/${periodId}/subledger/${encodeURIComponent(accountCode)}`
    ),
  getClosingCheck: (periodId: number) =>
    requestJson<PeriodClosingCheck>(`${API_BASE}/periods/${periodId}/closing-check`),
  pullOpeningFromPrevious: (periodId: number) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/opening-from-previous`, {
      method: 'POST',
    }),
  lockPeriod: (periodId: number, confirmNextOpeningChange: boolean) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/lock`, {
      method: 'POST',
      body: JSON.stringify({ confirmNextOpeningChange }),
    }),
  unlockPeriod: (periodId: number, reason: string) =>
    requestJson<TrialBalancePeriodDetail>(`${API_BASE}/periods/${periodId}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  previewMultiSheetWorkbook: (
    periodId: number,
    payload: {
      fileName: string;
      sheets: Array<{ sheetName: string; rows: unknown[][] }>;
      sheetAccountOverrides?: Record<string, string>;
      includeNegativeBalances?: boolean;
    }
  ) =>
    requestJson<WorkbookPreviewResponse>(`${API_BASE}/periods/${periodId}/import-workbook/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  commitMultiSheetWorkbook: (
    periodId: number,
    payload: {
      fileName: string;
      sheets: Array<{ sheetName: string; rows: unknown[][] }>;
      sheetAccountOverrides?: Record<string, string>;
      includeNegativeBalances?: boolean;
      updateOpeningBalances?: boolean;
    }
  ) =>
    requestJson<WorkbookCommitResponse>(`${API_BASE}/periods/${periodId}/import-workbook/commit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewAutoMatch: (
    periodId: number,
    payload?: {
      accountCode?: string;
      sources?: Array<'STM' | 'REP'>;
      maxDateDiffDays?: number;
      limit?: number;
    }
  ) =>
    requestJson<AutoMatchSummary>(`${API_BASE}/periods/${periodId}/auto-match/preview`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  commitAutoMatch: (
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
        source_id: number;
      }>;
      closeUnderAsAdjustment?: boolean;
    }
  ) =>
    requestJson<AutoMatchCommitResponse>(`${API_BASE}/periods/${periodId}/auto-match/commit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reclassifySubledger: (
    periodId: number,
    payload: {
      subledgerIds: number[];
      targetAccountCode: string;
      docNo?: string;
      reason?: string;
      entryDate?: string;
    }
  ) =>
    requestJson<ReclassifySubledgerResponse>(`${API_BASE}/periods/${periodId}/reclassify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getAgingReport: (
    periodId: number,
    params?: { asOfDate?: string; category?: 'ALL' | 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL'; onlyDateAnomalies?: boolean }
  ) => {
    const qs = new URLSearchParams();
    if (params?.asOfDate) qs.set('asOfDate', params.asOfDate);
    if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params?.onlyDateAnomalies) qs.set('onlyDateAnomalies', '1');
    const q = qs.toString();
    return requestJson<ArAgingReport>(`${API_BASE}/periods/${periodId}/aging${q ? `?${q}` : ''}`);
  },
  getCounterpartyStatement: (periodId: number, params?: { accountCode?: string; asOfDate?: string }) => {
    const qs = new URLSearchParams();
    if (params?.accountCode) qs.set('accountCode', params.accountCode);
    if (params?.asOfDate) qs.set('asOfDate', params.asOfDate);
    const q = qs.toString();
    return requestJson<CounterpartyStatementReport>(
      `${API_BASE}/periods/${periodId}/counterparty-statement${q ? `?${q}` : ''}`
    );
  },
  getStandardWorkbookExport: (periodId: number, category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL') =>
    requestJson<StandardWorkbookExportPayload>(
      `${API_BASE}/periods/${periodId}/export-workbooks?category=${encodeURIComponent(category)}`
    ),
  getMonthlyPostingOverview: (periodYm: string, patientScope: 'ALL' | 'OPD' | 'IPD' = 'ALL') =>
    requestJson<MonthlyPostingOverview>(
      `${API_BASE}/monthly-posting/${encodeURIComponent(periodYm)}/overview?patientScope=${patientScope}`
    ),
  getMonthlyPostingCandidates: (
    periodYm: string,
    params?: {
      patientScope?: 'ALL' | 'OPD' | 'IPD';
      pttype?: string;
      stateFilter?: 'ALL' | 'NEW' | 'POSTED' | 'CHANGED';
      limit?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params?.patientScope) qs.set('patientScope', params.patientScope);
    if (params?.pttype) qs.set('pttype', params.pttype);
    if (params?.stateFilter) qs.set('stateFilter', params.stateFilter);
    if (params?.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return requestJson<MonthlyPostingCandidateRow[]>(
      `${API_BASE}/monthly-posting/${encodeURIComponent(periodYm)}/candidates${q ? `?${q}` : ''}`
    );
  },
  commitMonthlyPosting: (
    periodYm: string,
    payload: {
      mode: 'ALL_RIGHTS' | 'SELECTED_RIGHT' | 'SELECTED_VISITS' | 'SYNC_UPDATES';
      patientScope?: 'ALL' | 'OPD' | 'IPD';
      pttype?: string;
      visitKeys?: string[];
    }
  ) =>
    requestJson<{
      posted_count: number;
      updated_count: number;
      skipped_settled_count: number;
      total_posted_debt: number;
      removed_duplicate_count: number;
      removed_duplicate_amount: number;
      unresolved_duplicate_count: number;
      removed_cancelled_count: number;
      overview: MonthlyPostingOverview;
      trial_balance: TrialBalancePeriodDetail;
    }>(`${API_BASE}/monthly-posting/${encodeURIComponent(periodYm)}/commit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getRetroactiveMonthlyDiff: (periodYm: string) =>
    requestJson<RetroactiveMonthlyDiffResult>(
      `${API_BASE}/monthly-posting/${encodeURIComponent(periodYm)}/retroactive-diff`
    ),
  listAutoMatchBatches: (periodId: number) =>
    requestJson<AutoMatchBatchHistoryRow[]>(`${API_BASE}/periods/${periodId}/auto-match/batches`),
  voidAutoMatchBatch: (periodId: number, batchRef: string, reason: string) =>
    requestJson<{ restored_items: number; detail: TrialBalancePeriodDetail }>(
      `${API_BASE}/periods/${periodId}/auto-match/batches/${encodeURIComponent(batchRef)}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  adminResetPeriod: (
    periodId: number,
    payload: {
      confirmPeriodYm: string;
      reason: string;
      scope: 'POSTING_AND_MANUAL' | 'FULL_PERIOD_INCLUDING_OPENING';
    }
  ) =>
    requestJson<{
      deleted_subledger_items: number;
      deleted_manual_entries: number;
      detail: TrialBalancePeriodDetail;
    }>(`${API_BASE}/periods/${periodId}/admin-reset`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getOfficial54Rollup: (periodYm: string, compareHosxp = false) =>
    requestJson<Official54RollupReport>(
      `${API_BASE}/periods/${encodeURIComponent(periodYm)}/official-54-rollup${compareHosxp ? '?compareHosxp=1' : ''}`
    ),
};

export interface MonthlyRightPostingChip {
  pttype: string;
  pttype_name: string;
  debtor_opd: string;
  debtor_ipd: string;
  debtor_name: string;
  is_mapped: boolean;
  hosxp_opd_count: number;
  hosxp_ipd_count: number;
  hosxp_total_count: number;
  hosxp_total_income: number;
  hosxp_paid_amount: number;
  hosxp_net_debt: number;
  posted_count: number;
  posted_net_debt: number;
  pending_count: number;
  changed_count: number;
  is_fully_posted: boolean;
}

export interface MonthlyPostingOverview {
  period_id: number;
  period_ym: string;
  period_label: string;
  start_date: string;
  end_date: string;
  period_status: 'OPEN' | 'LOCKED';
  totals: {
    rights_with_data: number;
    unmapped_rights: number;
    hosxp_total_count: number;
    hosxp_net_debt: number;
    posted_total_count: number;
    posted_net_debt: number;
    pending_total_count: number;
    changed_total_count: number;
  };
  rights: MonthlyRightPostingChip[];
}

export interface MonthlyPostingCandidateRow {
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
  is_mapped: boolean;
  posting_state: 'NEW' | 'POSTED' | 'CHANGED';
  posted_account_code: string | null;
  posted_debt: number | null;
  settled_amount: number;
}

export interface RetroactiveMonthlyDiffResult {
  period_id: number;
  period_ym: string;
  period_label: string;
  start_date: string;
  end_date: string;
  status: 'OPEN' | 'LOCKED';
  changes: Array<{
    visit_key: string;
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    hn: string;
    cid: string | null;
    patient_name: string;
    service_date: string;
    change_type: 'RIGHT_CHANGE' | 'AMOUNT_CHANGE' | 'BOTH_CHANGE' | 'LATE_ADD' | 'REMOVED';
    old_pttype: string | null;
    old_pttype_name: string | null;
    old_debtor_code: string | null;
    old_debtor_name: string | null;
    old_net_debt: number;
    new_pttype: string | null;
    new_pttype_name: string | null;
    new_debtor_code: string | null;
    new_debtor_name: string | null;
    new_net_debt: number;
    diff_amount: number;
  }>;
  /** เปลี่ยนใน HOSxP แล้ว แต่ยังออกหนังสือไม่ได้ */
  blocked_changes: Array<{
    visit_key: string;
    vn: string | null;
    an: string | null;
    hn: string;
    patient_name: string;
    service_date: string;
    old_debtor_code: string | null;
    new_debtor_code: string | null;
    diff_amount: number;
    blocked_reason: string;
  }>;
  summary_by_account: Array<{
    debtor_code: string;
    debtor_name: string;
    decrease_cases: number;
    decrease_amount: number;
    increase_cases: number;
    increase_amount: number;
    net_change: number;
  }>;
  totals: {
    total_cases: number;
    total_old_debt: number;
    total_new_debt: number;
    total_decrease: number;
    total_increase: number;
    net_diff_amount: number;
  };
}

export interface AutoMatchBatchHistoryRow {
  batch_ref: string;
  entry_date: string;
  created_by: string;
  created_at: string;
  status: 'ACTIVE' | 'VOIDED';
  voided_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
  account_count: number;
  total_credit_amount: number;
  descriptions: string[];
}

export interface Official54RolledUpRow {
  order: number;
  code: string;
  name: string;
  category: string;
  is_ipd: boolean;
  opening_balance: number;
  debit_posting: number;
  debit_adjustment: number;
  total_debit: number;
  credit_settlement: number;
  credit_auto_match: number;
  credit_adjustment: number;
  total_credit: number;
  closing_balance: number;
  hosxp_live_debit?: number;
  hosxp_diff?: number;
  sub_accounts: Array<{
    code: string;
    name: string;
    opening_balance: number;
    total_debit: number;
    total_credit: number;
    closing_balance: number;
  }>;
}

export interface Official54RollupReport {
  period: TrialBalancePeriod;
  rows: Official54RolledUpRow[];
  totals: {
    opening_balance: number;
    total_debit: number;
    credit_settlement: number;
    credit_auto_match: number;
    credit_adjustment: number;
    total_credit: number;
    closing_balance: number;
    hosxp_live_debit: number;
  };
}
