import crypto from 'node:crypto';
import { getRepstmConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import {
  OFFICIAL_CHART_OF_ACCOUNTS_54,
  TRIAL_BALANCE_ACCOUNTS,
  normalizeAccountCode,
} from './officialReceivableConstants.js';
import {
  buildAccountSummaryFromChangeItems,
  computeReceivablePeriodDiff,
  fetchCurrentHosxpReceivableItems,
  type AccountAdjustmentSummaryRow,
  type ReceivableChangeItem,
  type ReceivableSnapshotItem,
} from './receivableAdjustmentService.js';
import { RECEIVABLE_RIGHT_MAPPINGS } from './receivableMapping.js';
import { resolveDebtorForPttype } from './receivableReportService.js';
import {
  ensurePeriodRow,
  getTrialBalancePeriodDetail,
  recalculateTrialBalancePeriod,
  validatePeriodYm,
  type TrialBalancePeriodDetail,
} from './arTrialBalanceService.js';
import { normalizeHnKey, normalizeIdentifier } from './arSubledgerAutoMatch.js';
import { REVERSAL_REF_PREFIX, withLedgerWriteLock } from './arPeriodLock.js';
import { reopenCapitationItems, reverseAutoMatchOnSubledger } from './subledgerReversal.js';
import { LEGACY_MATCH_ERROR, loadLegacyMatchedDebts, releasePaymentUsage } from './paymentUsage.js';
import {
  applyIssuedMemosToSnapshot,
  findMemosUsingPeriodRows,
  loadIssuedMemoItems,
  loadVisitLedgerRows,
  planMemoItem,
} from './memoLedger.js';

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
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  return '';
};

/**
 * Pure helper: Rolls up any 4th-level sub-account (e.g. 1102050101.216.02, 1102050101.307.03)
 * to its 3-level official MOPH 54-account code (e.g. 1102050101.216, 1102050101.307).
 */
export function rollUpToOfficial54Code(rawCode: string): string {
  const code = normalizeAccountCode(rawCode);
  if (!code) return '';
  const def = TRIAL_BALANCE_ACCOUNTS.find((a) => a.code === code);
  if (def?.parentCode) return def.parentCode;
  const parts = code.split('.');
  if (parts.length >= 3 && /^110205010[12]$/.test(parts[0])) {
    return `${parts[0]}.${parts[1]}`;
  }
  return code;
}

/**
 * Pure helper: Computes non-negative remaining balance, over_amount (ส่วนสูง), and under/writeoff (ส่วนต่ำ)
 * per MOPH hospital accounting rules (Q11 = A).
 */
export function computeSubledgerSettlementSplit(input: {
  initialDebt: number;
  existingAdjusted: number;
  paidAmount: number;
  closeUnderDifference: boolean;
}): {
  settledAmount: number;
  overAmount: number;
  underAdjustedAmount: number;
  totalAdjustedAmount: number;
  remainingBalance: number;
  status: 'OPEN' | 'PARTIAL' | 'SETTLED';
} {
  const initial = Math.max(0, roundMoney(input.initialDebt));
  const baseAdj = Math.max(0, roundMoney(input.existingAdjusted));
  const collectible = Math.max(0, roundMoney(initial - baseAdj));
  const paid = Math.max(0, roundMoney(input.paidAmount));

  const settledAmount = roundMoney(Math.min(collectible, paid));
  const overAmount = roundMoney(Math.max(0, paid - collectible));
  const rawUnder = roundMoney(Math.max(0, collectible - settledAmount));
  const underAdjustedAmount = input.closeUnderDifference && paid > 0 ? rawUnder : 0;
  const totalAdjustedAmount = roundMoney(baseAdj + underAdjustedAmount);
  const remainingBalance = roundMoney(Math.max(0, initial - settledAmount - totalAdjustedAmount));
  const status: 'OPEN' | 'PARTIAL' | 'SETTLED' =
    remainingBalance <= 0.009 ? 'SETTLED' : settledAmount > 0.009 || totalAdjustedAmount > 0.009 ? 'PARTIAL' : 'OPEN';

  return {
    settledAmount,
    overAmount,
    underAdjustedAmount,
    totalAdjustedAmount,
    remainingBalance,
    status,
  };
}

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

export interface MonthlyPostingCandidateRow extends ReceivableSnapshotItem {
  is_mapped: boolean;
  posting_state: 'NEW' | 'POSTED' | 'CHANGED';
  posted_account_code: string | null;
  posted_debt: number | null;
  settled_amount: number;
}

const getAnyConnection = async (): Promise<any> => getRepstmConnection();

/** สถานะ WRITTEN_OFF ใช้เฉพาะรายการต้นทางที่ถูกโอนย้ายไปบัญชีอื่น (reclassifySubledgerItems) */
const isTransferredOut = (row: { status?: unknown }): boolean => String(row.status || '') === 'WRITTEN_OFF';

const isPttypeExplicitlyMapped = (pttype: string, isIpd: boolean): boolean => {
  const m = RECEIVABLE_RIGHT_MAPPINGS.find((x) => x.hosxp_code === String(pttype || '').trim());
  if (!m) return false;
  const code = isIpd ? m.debtor_ipd : m.debtor_opd;
  return Boolean(code && String(code).trim());
};

export async function getMonthlyPostingOverview(
  periodYm: string,
  patientScope: 'ALL' | 'OPD' | 'IPD' = 'ALL',
  actor = 'system'
): Promise<MonthlyPostingOverview> {
  await ensureRepstmTables();
  const ym = validatePeriodYm(periodYm);
  const repConn = await getAnyConnection();
  try {
    const period = await ensurePeriodRow(repConn, ym, actor);
    const hosxpItems = await fetchCurrentHosxpReceivableItems(
      period.start_date,
      period.end_date,
      patientScope
    );

    const [postedRows] = await repConn.query(
      `SELECT visit_key, account_code, patient_type, pttype, initial_debt, settled_amount, status
       FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING'
         AND origin_period_ym = ?`,
      [ym]
    );
    const postedByVisit = new Map<
      string,
      { account_code: string; pttype: string; initial_debt: number; settled_amount: number; transferred: boolean }
    >();
    for (const r of postedRows || []) {
      if (patientScope !== 'ALL' && String(r.patient_type || 'OPD') !== patientScope) continue;
      postedByVisit.set(String(r.visit_key), {
        account_code: String(r.account_code || ''),
        pttype: String(r.pttype || ''),
        initial_debt: roundMoney(r.initial_debt),
        settled_amount: roundMoney(r.settled_amount),
        transferred: isTransferredOut(r),
      });
    }

    const chipMap = new Map<string, MonthlyRightPostingChip>();

    for (const it of hosxpItems) {
      if (it.net_debt <= 0.005) continue;
      const pttype = it.pttype || '-';
      const isIpd = it.patient_type === 'IPD';
      const opdDebtor = resolveDebtorForPttype(pttype, false);
      const ipdDebtor = resolveDebtorForPttype(pttype, true);
      const mapped = isPttypeExplicitlyMapped(pttype, isIpd);

      let chip = chipMap.get(pttype);
      if (!chip) {
        chip = {
          pttype,
          pttype_name: it.pttype_name || pttype,
          debtor_opd: opdDebtor.debtorCode,
          debtor_ipd: ipdDebtor.debtorCode,
          debtor_name: isIpd ? ipdDebtor.debtorName : opdDebtor.debtorName,
          is_mapped: mapped,
          hosxp_opd_count: 0,
          hosxp_ipd_count: 0,
          hosxp_total_count: 0,
          hosxp_total_income: 0,
          hosxp_paid_amount: 0,
          hosxp_net_debt: 0,
          posted_count: 0,
          posted_net_debt: 0,
          pending_count: 0,
          changed_count: 0,
          is_fully_posted: false,
        };
        chipMap.set(pttype, chip);
      }
      if (!mapped) chip.is_mapped = false;
      if (isIpd) chip.hosxp_ipd_count += 1;
      else chip.hosxp_opd_count += 1;
      chip.hosxp_total_count += 1;
      chip.hosxp_total_income = roundMoney(chip.hosxp_total_income + it.total_income);
      chip.hosxp_paid_amount = roundMoney(chip.hosxp_paid_amount + it.paid_amount);
      chip.hosxp_net_debt = roundMoney(chip.hosxp_net_debt + it.net_debt);

      const posted = postedByVisit.get(it.visit_key);
      if (posted) {
        chip.posted_count += 1;
        chip.posted_net_debt = roundMoney(chip.posted_net_debt + posted.initial_debt);
        if (
          !posted.transferred &&
          (posted.account_code !== normalizeAccountCode(it.debtor_code) ||
            Math.abs(posted.initial_debt - it.net_debt) >= 0.01)
        ) {
          chip.changed_count += 1;
        }
      } else {
        chip.pending_count += 1;
      }
    }

    const rights = Array.from(chipMap.values())
      .map((c) => ({
        ...c,
        is_fully_posted: c.hosxp_total_count > 0 && c.pending_count === 0 && c.changed_count === 0,
      }))
      .sort((a, b) => b.hosxp_net_debt - a.hosxp_net_debt || b.hosxp_total_count - a.hosxp_total_count);

    const totals = rights.reduce(
      (acc, r) => {
        acc.rights_with_data += 1;
        if (!r.is_mapped) acc.unmapped_rights += 1;
        acc.hosxp_total_count += r.hosxp_total_count;
        acc.hosxp_net_debt = roundMoney(acc.hosxp_net_debt + r.hosxp_net_debt);
        acc.posted_total_count += r.posted_count;
        acc.posted_net_debt = roundMoney(acc.posted_net_debt + r.posted_net_debt);
        acc.pending_total_count += r.pending_count;
        acc.changed_total_count += r.changed_count;
        return acc;
      },
      {
        rights_with_data: 0,
        unmapped_rights: 0,
        hosxp_total_count: 0,
        hosxp_net_debt: 0,
        posted_total_count: 0,
        posted_net_debt: 0,
        pending_total_count: 0,
        changed_total_count: 0,
      }
    );

    return {
      period_id: Number(period.id),
      period_ym: ym,
      period_label: String(period.period_label),
      start_date: String(period.start_date),
      end_date: String(period.end_date),
      period_status: String(period.status) === 'LOCKED' ? 'LOCKED' : 'OPEN',
      totals,
      rights,
    };
  } finally {
    repConn.release();
  }
}

export async function getMonthlyPostingCandidates(
  periodYm: string,
  options?: {
    patientScope?: 'ALL' | 'OPD' | 'IPD';
    pttype?: string;
    stateFilter?: 'ALL' | 'NEW' | 'POSTED' | 'CHANGED';
    limit?: number;
  }
): Promise<MonthlyPostingCandidateRow[]> {
  await ensureRepstmTables();
  const ym = validatePeriodYm(periodYm);
  const scope = options?.patientScope || 'ALL';
  const pttypeFilter = options?.pttype && options.pttype !== 'ALL' ? String(options.pttype).trim() : '';
  const maxRows = Math.min(10000, Math.max(50, Number(options?.limit) || 3000));

  const repConn = await getAnyConnection();
  try {
    const period = await ensurePeriodRow(repConn, ym, 'system');
    const hosxpItems = await fetchCurrentHosxpReceivableItems(
      period.start_date,
      period.end_date,
      scope,
      pttypeFilter || undefined
    );

    const [postedRows] = await repConn.query(
      `SELECT visit_key, account_code, initial_debt, settled_amount, status
       FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING'
         AND origin_period_ym = ?`,
      [ym]
    );
    const postedByVisit = new Map<
      string,
      { account_code: string; initial_debt: number; settled_amount: number; transferred: boolean }
    >();
    for (const r of postedRows || []) {
      postedByVisit.set(String(r.visit_key), {
        account_code: String(r.account_code || ''),
        initial_debt: roundMoney(r.initial_debt),
        settled_amount: roundMoney(r.settled_amount),
        transferred: isTransferredOut(r),
      });
    }

    const out: MonthlyPostingCandidateRow[] = [];
    for (const it of hosxpItems) {
      if (it.net_debt <= 0.005) continue;
      const posted = postedByVisit.get(it.visit_key);
      const normCode = normalizeAccountCode(it.debtor_code);
      let state: 'NEW' | 'POSTED' | 'CHANGED' = 'NEW';
      if (posted) {
        state =
          !posted.transferred &&
          (posted.account_code !== normCode || Math.abs(posted.initial_debt - it.net_debt) >= 0.01)
            ? 'CHANGED'
            : 'POSTED';
      }
      if (options?.stateFilter && options.stateFilter !== 'ALL' && state !== options.stateFilter) {
        continue;
      }
      out.push({
        ...it,
        debtor_code: normCode,
        is_mapped: isPttypeExplicitlyMapped(it.pttype, it.patient_type === 'IPD'),
        posting_state: state,
        posted_account_code: posted?.account_code || null,
        posted_debt: posted ? posted.initial_debt : null,
        settled_amount: posted ? posted.settled_amount : 0,
      });
      if (out.length >= maxRows) break;
    }
    return out;
  } finally {
    repConn.release();
  }
}

export async function commitMonthlyReceivablePosting(
  periodYm: string,
  payload: {
    mode: 'ALL_RIGHTS' | 'SELECTED_RIGHT' | 'SELECTED_VISITS' | 'SYNC_UPDATES';
    patientScope?: 'ALL' | 'OPD' | 'IPD';
    pttype?: string;
    visitKeys?: string[];
  },
  actor: string
): Promise<{
  posted_count: number;
  updated_count: number;
  skipped_settled_count: number;
  total_posted_debt: number;
  overview: MonthlyPostingOverview;
  trial_balance: TrialBalancePeriodDetail;
}> {
  await ensureRepstmTables();
  const ym = validatePeriodYm(periodYm);
  const scope = payload.patientScope || 'ALL';
  const pttypeFilter =
    payload.mode === 'SELECTED_RIGHT' && payload.pttype && payload.pttype !== 'ALL'
      ? String(payload.pttype).trim()
      : undefined;

  const repConn = await getAnyConnection();
  try {
    const period = await ensurePeriodRow(repConn, ym, actor);
    if (String(period.status) === 'LOCKED') {
      throw new Error(
        'งวดเดือนนี้ถูกล็อกปิดงบส่งบัญชีแล้ว ไม่สามารถตั้งหนี้หรือแก้ทับย้อนหลังได้ กรุณาใช้แท็บ "ตรวจแก้สิทธิย้อนหลัง & ออกหนังสือปรับปรุง" แทน'
      );
    }

    const hosxpItems = await fetchCurrentHosxpReceivableItems(
      period.start_date,
      period.end_date,
      scope,
      pttypeFilter
    );

    const selectedKeySet =
      payload.mode === 'SELECTED_VISITS' && Array.isArray(payload.visitKeys)
        ? new Set(payload.visitKeys.map((k) => String(k).trim()).filter(Boolean))
        : null;

    const [existingRows] = await repConn.query(
      `SELECT id, visit_key, account_code, initial_debt, settled_amount, adjusted_amount, status
       FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING'
         AND origin_period_ym = ?`,
      [ym]
    );
    const existingByVisit = new Map<
      string,
      { id: number; account_code: string; initial_debt: number; settled_amount: number; adjusted_amount: number }
    >();
    const transferredVisits = new Set<string>();
    for (const r of existingRows || []) {
      if (isTransferredOut(r)) {
        transferredVisits.add(String(r.visit_key));
        continue;
      }
      existingByVisit.set(String(r.visit_key), {
        id: Number(r.id),
        account_code: String(r.account_code || ''),
        initial_debt: roundMoney(r.initial_debt),
        settled_amount: roundMoney(r.settled_amount),
        adjusted_amount: roundMoney(r.adjusted_amount),
      });
    }

    const legacyIds = new Set((await loadLegacyMatchedDebts(repConn)).map((debt) => Number(debt.id)));
    const issuedMemos = await loadIssuedMemoItems(repConn);

    let postedCount = 0;
    let updatedCount = 0;
    let skippedSettledCount = 0;
    let totalPostedDebt = 0;

    await repConn.beginTransaction();
    try {
      for (const it of hosxpItems) {
        if (it.net_debt <= 0.005) continue;
        if (selectedKeySet && !selectedKeySet.has(it.visit_key)) continue;
        // หนี้นี้โอนย้ายไปบัญชีอื่นแล้ว ตั้งซ้ำจะกลายเป็นหนี้สองก้อน
        if (transferredVisits.has(it.visit_key)) continue;
        // ยอดที่เปลี่ยนลงด้วยหนังสือปรับสิทธิแล้ว ปรับที่งวดเดิมอีกจะนับสองครั้ง
        if (issuedMemos.has(it.visit_key)) continue;

        const targetCode = normalizeAccountCode(it.debtor_code);
        if (!targetCode) continue;
        const existing = existingByVisit.get(it.visit_key);

        if (existing) {
          const isSame =
            existing.account_code === targetCode &&
            Math.abs(existing.initial_debt - it.net_debt) < 0.01;
          if (isSame) continue;

          // Protect already-settled items from silent overwrite, including first-version auto-matches still credited
          if (existing.settled_amount > 0.009 || legacyIds.has(existing.id)) {
            skippedSettledCount += 1;
            continue;
          }

          if (existing.account_code !== targetCode) {
            // Right changed while period is still OPEN -> remove old unsettled posting row and insert under new account
            await repConn.query(`DELETE FROM ar_subledger_item WHERE id = ?`, [existing.id]);
          }
        } else if (payload.mode === 'SYNC_UPDATES') {
          // SYNC_UPDATES also picks up late-added visits in the open month so total matches HOSxP
        }

        const newRemaining = roundMoney(Math.max(0, it.net_debt - (existing?.adjusted_amount || 0)));
        await repConn.query(
          `INSERT INTO ar_subledger_item
             (visit_key, account_code, account_name, origin_type, origin_period_ym,
              patient_type, vn, an, hn, cid, patient_name, service_date,
              pttype, pttype_name, initial_debt, settled_amount, remaining_balance,
              status, source_sheet, created_by)
           VALUES (?, ?, ?, 'MONTHLY_POSTING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'OPEN', 'MonthlyPosting', ?)
           ON DUPLICATE KEY UPDATE
             account_name = VALUES(account_name),
             patient_name = VALUES(patient_name),
             pttype = VALUES(pttype),
             pttype_name = VALUES(pttype_name),
             initial_debt = VALUES(initial_debt),
             remaining_balance = GREATEST(0, VALUES(initial_debt) - settled_amount - adjusted_amount),
             status = IF(GREATEST(0, VALUES(initial_debt) - settled_amount - adjusted_amount) <= 0.009, 'SETTLED', 'OPEN')`,
          [
            it.visit_key.slice(0, 64),
            targetCode.slice(0, 32),
            it.debtor_name.slice(0, 255),
            ym,
            it.patient_type,
            it.vn,
            it.an,
            it.hn.slice(0, 32),
            it.cid ? it.cid.slice(0, 32) : null,
            (it.patient_name || `HN ${it.hn}`).slice(0, 255),
            it.service_date,
            it.pttype ? it.pttype.slice(0, 16) : null,
            it.pttype_name ? it.pttype_name.slice(0, 255) : null,
            it.net_debt,
            newRemaining,
            actor || 'system',
          ]
        );

        if (existing) updatedCount += 1;
        else postedCount += 1;
        totalPostedDebt = roundMoney(totalPostedDebt + it.net_debt);
      }

      // If syncing open month, also remove unsettled MONTHLY_POSTING items whose HOSxP visit was cancelled/zeroed out
      if (payload.mode === 'SYNC_UPDATES' && !selectedKeySet) {
        const currentVisitSet = new Set(hosxpItems.filter((x) => x.net_debt > 0.005).map((x) => x.visit_key));
        for (const [vKey, ex] of existingByVisit.entries()) {
          if (pttypeFilter) {
            // When filtered by pttype, don't delete other pttypes
            continue;
          }
          if (issuedMemos.has(vKey)) continue;
          if (!currentVisitSet.has(vKey) && ex.settled_amount <= 0.009 && !legacyIds.has(ex.id)) {
            await repConn.query(`DELETE FROM ar_subledger_item WHERE id = ?`, [ex.id]);
            updatedCount += 1;
          }
        }
      }

      await repConn.commit();
    } catch (err) {
      await repConn.rollback();
      throw err;
    }

    const tbDetail = await recalculateTrialBalancePeriod(Number(period.id), actor);
    const overview = await getMonthlyPostingOverview(ym, scope, actor);
    return {
      posted_count: postedCount,
      updated_count: updatedCount,
      skipped_settled_count: skippedSettledCount,
      total_posted_debt: totalPostedDebt,
      overview,
      trial_balance: tbDetail,
    };
  } finally {
    repConn.release();
  }
}

/**
 * Compares a LOCKED past monthly period against live HOSxP to produce retroactive right-change / amount-change items
 * ready to be issued as an official MOPH Adjustment Memo into the current open month (Q12 = A).
 */
export async function compareLockedMonthlyPeriodWithHosxp(periodYm: string): Promise<{
  period_id: number;
  period_ym: string;
  period_label: string;
  start_date: string;
  end_date: string;
  status: 'OPEN' | 'LOCKED';
  changes: ReceivableChangeItem[];
  /** เปลี่ยนใน HOSxP แล้ว แต่ยังออกหนังสือไม่ได้ พร้อมเหตุผล */
  blocked_changes: Array<ReceivableChangeItem & { blocked_reason: string }>;
  summary_by_account: AccountAdjustmentSummaryRow[];
  totals: {
    total_cases: number;
    total_old_debt: number;
    total_new_debt: number;
    total_decrease: number;
    total_increase: number;
    net_diff_amount: number;
  };
}> {
  await ensureRepstmTables();
  const ym = validatePeriodYm(periodYm);
  const repConn = await getAnyConnection();
  try {
    const period = await ensurePeriodRow(repConn, ym, 'system');
    const [snapRows] = await repConn.query(
      `SELECT visit_key, patient_type, vn, an, hn, cid, patient_name,
              DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date,
              pttype, pttype_name, account_code, account_name, initial_debt, status
       FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING'
         AND origin_period_ym = ?`,
      [ym]
    );

    const issuedMemos = await loadIssuedMemoItems(repConn);
    // รายการที่โอนย้ายแล้วไม่นำมาเทียบ มิฉะนั้นจะถูกเสนอเป็นหนี้เพิ่มใหม่
    // ยกเว้นรายการที่ปิดเพราะออกหนังสือ ซึ่งเทียบกับยอดในหนังสือล่าสุดแทน
    const transferredVisits = new Set<string>(
      (snapRows || [])
        .filter((r: any) => isTransferredOut(r) && !issuedMemos.has(String(r.visit_key)))
        .map((r: any) => String(r.visit_key))
    );
    const postedRows = (snapRows || []).filter(
      (r: any) => !isTransferredOut(r) || issuedMemos.has(String(r.visit_key))
    );
    const postedItems: ReceivableSnapshotItem[] = postedRows.map((r: any) => ({
      visit_key: String(r.visit_key),
      patient_type: String(r.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
      vn: r.vn ? String(r.vn) : null,
      an: r.an ? String(r.an) : null,
      hn: String(r.hn || ''),
      cid: r.cid ? String(r.cid) : null,
      patient_name: String(r.patient_name || ''),
      service_date: normalizeDateStr(r.service_date),
      pttype: String(r.pttype || ''),
      pttype_name: String(r.pttype_name || ''),
      debtor_code: normalizeAccountCode(String(r.account_code || '')),
      debtor_name: String(r.account_name || ''),
      total_income: roundMoney(r.initial_debt),
      paid_amount: 0,
      net_debt: roundMoney(r.initial_debt),
    }));
    const snapshotItems = applyIssuedMemosToSnapshot(postedItems, issuedMemos, {
      start_date: String(period.start_date),
      end_date: String(period.end_date),
    });

    const currentItems = await fetchCurrentHosxpReceivableItems(
      period.start_date,
      period.end_date,
      'ALL'
    );
    const comparableItems = currentItems.filter((it) => !transferredVisits.has(it.visit_key));
    const normalizedCurrent: ReceivableSnapshotItem[] = comparableItems.map((it) => ({
      ...it,
      total_income: it.net_debt,
      paid_amount: 0,
    }));

    const diff = computeReceivablePeriodDiff(snapshotItems, normalizedCurrent);
    const ledgerRows = await loadVisitLedgerRows(repConn, diff.changes);
    const legacyIds = new Set((await loadLegacyMatchedDebts(repConn)).map((debt) => Number(debt.id)));
    const changes: ReceivableChangeItem[] = [];
    const blockedChanges: Array<ReceivableChangeItem & { blocked_reason: string }> = [];
    for (const change of diff.changes) {
      const result = planMemoItem(
        change,
        ledgerRows.get(change.visit_key) || [],
        issuedMemos.get(change.visit_key),
        legacyIds
      );
      if ('blocked' in result) blockedChanges.push({ ...change, blocked_reason: result.blocked });
      else changes.push(change);
    }
    const summary = buildAccountSummaryFromChangeItems(changes);

    return {
      period_id: Number(period.id),
      period_ym: ym,
      period_label: String(period.period_label),
      start_date: String(period.start_date),
      end_date: String(period.end_date),
      status: String(period.status) === 'LOCKED' ? 'LOCKED' : 'OPEN',
      changes,
      blocked_changes: blockedChanges,
      summary_by_account: summary.accountSummary,
      totals: summary.totals,
    };
  } finally {
    repConn.release();
  }
}

// ==========================================
// Phase B & C: Void Auto-Match, Admin Period Reset, & Official 54-Account Roll-up
// ==========================================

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

export async function listAutoMatchBatches(periodId: number): Promise<AutoMatchBatchHistoryRow[]> {
  await ensureRepstmTables();
  const conn = await getAnyConnection();
  try {
    const [rows] = await conn.query(
      `SELECT COALESCE(NULLIF(auto_match_batch_id, ''), CONCAT('LEGACY-', id)) AS batch_ref,
              DATE_FORMAT(MAX(entry_date), '%Y-%m-%d') AS entry_date,
              MAX(created_by) AS created_by,
              MAX(created_at) AS created_at,
              MAX(COALESCE(status, 'ACTIVE')) AS status,
              MAX(voided_by) AS voided_by,
              MAX(voided_at) AS voided_at,
              MAX(void_reason) AS void_reason,
              COUNT(DISTINCT account_code) AS account_count,
              SUM(amount) AS total_credit_amount,
              GROUP_CONCAT(CONCAT(account_code, ' ', description) SEPARATOR ' || ') AS descriptions
       FROM ar_trial_balance_manual_entry
       WHERE period_id = ?
         AND (ref_no = 'AUTO-MATCH' OR auto_match_batch_id IS NOT NULL)
       GROUP BY COALESCE(NULLIF(auto_match_batch_id, ''), CONCAT('LEGACY-', id))
       ORDER BY MAX(id) DESC`,
      [periodId]
    );
    return (rows || []).map((r: any) => ({
      batch_ref: String(r.batch_ref),
      entry_date: String(r.entry_date || ''),
      created_by: String(r.created_by || ''),
      created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
      status: String(r.status || 'ACTIVE').toUpperCase() === 'VOIDED' ? 'VOIDED' : 'ACTIVE',
      voided_by: r.voided_by ? String(r.voided_by) : null,
      voided_at: r.voided_at instanceof Date ? r.voided_at.toISOString() : (r.voided_at ? String(r.voided_at) : null),
      void_reason: r.void_reason ? String(r.void_reason) : null,
      account_count: Number(r.account_count || 0),
      total_credit_amount: roundMoney(r.total_credit_amount),
      descriptions: String(r.descriptions || '')
        .split(' || ')
        .filter(Boolean),
    }));
  } finally {
    conn.release();
  }
}

export async function voidAutoMatchBatch(
  periodId: number,
  batchRef: string,
  reason: string,
  actor: string
): Promise<{ restored_items: number; detail: TrialBalancePeriodDetail }> {
  await ensureRepstmTables();
  const cleanRef = String(batchRef || '').trim();
  const cleanReason = String(reason || '').trim();
  if (!cleanRef) throw new Error('ไม่พบรหัสชุดตัดหนี้ Auto-Match');
  if (cleanReason.length < 3) throw new Error('กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร');

  const restored = await withLedgerWriteLock(async (conn: any) => {
    const [pRows] = await conn.query(
      `SELECT id, status FROM ar_trial_balance_period WHERE id = ? LIMIT 1`,
      [periodId]
    );
    if (!Array.isArray(pRows) || pRows.length === 0) throw new Error('ไม่พบข้อมูลงวดงบทดลอง');
    if (String(pRows[0].status) === 'LOCKED') {
      throw new Error('งวดนี้ถูกล็อกส่งบัญชีแล้ว ไม่สามารถยกเลิกชุดตัดหนี้ได้');
    }

    let restoredItems = 0;
    await conn.beginTransaction();
    try {
      if (cleanRef.startsWith('LEGACY-')) {
        const legacyId = Number(cleanRef.replace('LEGACY-', ''));
        await conn.query(
          `UPDATE ar_trial_balance_manual_entry
           SET status = 'VOIDED', voided_by = ?, voided_at = NOW(), void_reason = ?
           WHERE id = ? AND period_id = ?`,
          [actor || 'system', cleanReason.slice(0, 255), legacyId, periodId]
        );
      } else {
        const [voidRes] = await conn.query(
          `UPDATE ar_trial_balance_manual_entry
           SET status = 'VOIDED', voided_by = ?, voided_at = NOW(), void_reason = ?
           WHERE period_id = ? AND auto_match_batch_id = ? AND COALESCE(status, 'ACTIVE') = 'ACTIVE'`,
          [actor || 'system', cleanReason.slice(0, 255), periodId, cleanRef]
        );

        if (Number((voidRes as any)?.affectedRows || 0) === 0) {
          throw new Error('ไม่พบชุดตัดหนี้นี้ในงวด หรือชุดนี้ถูกยกเลิกไปแล้ว');
        }

        restoredItems = await reverseAutoMatchOnSubledger(conn, cleanRef, cleanReason);
        await releasePaymentUsage(conn, { type: 'AUTO_MATCH', ref: cleanRef }, actor);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }

    return restoredItems;
  });
  const detail = await recalculateTrialBalancePeriod(periodId, actor);
  return { restored_items: restored, detail };
}

export async function resetTrialBalancePeriodData(
  periodId: number,
  payload: {
    confirmPeriodYm: string;
    reason: string;
    scope: 'POSTING_AND_MANUAL' | 'FULL_PERIOD_INCLUDING_OPENING';
  },
  actor: string
): Promise<{ deleted_subledger_items: number; deleted_manual_entries: number; detail: TrialBalancePeriodDetail }> {
  await ensureRepstmTables();
  const cleanReason = String(payload.reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('กรุณาระบุเหตุผลในการล้างข้อมูลรายงวดอย่างน้อย 3 ตัวอักษร');
  }

  const conn = await getAnyConnection();
  try {
    const [pRows] = await conn.query(
      `SELECT id, period_ym, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, status, audit_log_json
       FROM ar_trial_balance_period WHERE id = ? LIMIT 1`,
      [periodId]
    );
    if (!Array.isArray(pRows) || pRows.length === 0) throw new Error('ไม่พบข้อมูลงวดงบทดลอง');
    const p = pRows[0];
    if (String(p.status) === 'LOCKED') {
      throw new Error('กรุณาปลดล็อกงวดก่อนล้างข้อมูลตั้งต้น');
    }
    if (String(payload.confirmPeriodYm || '').trim() !== String(p.period_ym)) {
      throw new Error(`รหัสงวดที่พิมพ์ยืนยันไม่ตรงกับ ${p.period_ym}`);
    }
    const memoNos = await findMemosUsingPeriodRows(
      conn,
      String(p.period_ym),
      payload.scope === 'FULL_PERIOD_INCLUDING_OPENING' ? 'ALL' : 'MONTHLY_POSTING'
    );
    if (memoNos.length > 0) {
      throw new Error(`งวดนี้มีหนังสือปรับสิทธิที่ยังใช้งาน (${memoNos.slice(0, 5).join(', ')}) กรุณายกเลิกหนังสือก่อนล้างข้อมูล`);
    }

    let deletedSubledger = 0;
    let deletedManual = 0;
    await conn.beginTransaction();
    try {
      // คืนยอดลูกหนี้งวดอื่นที่ถูกตัดในงวดนี้ก่อนลบรายการคุม มิฉะนั้นรายตัวจะค้างปิดอยู่
      const [autoMatchRows] = await conn.query(
        `SELECT DISTINCT auto_match_batch_id AS ref FROM ar_trial_balance_manual_entry
         WHERE period_id = ? AND auto_match_batch_id IS NOT NULL AND COALESCE(status, 'ACTIVE') = 'ACTIVE'`,
        [periodId]
      );
      const autoMatchRefs = (Array.isArray(autoMatchRows) ? autoMatchRows : []).map((r: any) => String(r.ref));
      for (const ref of autoMatchRefs) {
        await reverseAutoMatchOnSubledger(conn, ref, cleanReason, { alsoVoiding: autoMatchRefs });
        await releasePaymentUsage(conn, { type: 'AUTO_MATCH', ref }, actor);
      }
      const [capitationRows] = await conn.query(
        `SELECT DISTINCT account_code FROM ar_trial_balance_manual_entry
         WHERE period_id = ? AND entry_type = 'CAPITATION_CLEAR' AND ref_no = ?`,
        [periodId, `CAP-${String(p.period_ym)}`]
      );
      for (const row of (Array.isArray(capitationRows) ? capitationRows : []) as any[]) {
        await reopenCapitationItems(conn, String(row.account_code), String(p.end_date));
      }
      const [mRes] = await conn.query(
        // คงรายการกลับของเอกสารในงวดที่ล็อกแล้วไว้ มิฉะนั้นยอดที่ยกเลิกจะหายจากทุกงวด
        `DELETE FROM ar_trial_balance_manual_entry
         WHERE period_id = ? AND COALESCE(ref_no, '') NOT LIKE ?`,
        [periodId, `${REVERSAL_REF_PREFIX}%`]
      );
      deletedManual = Number((mRes as any)?.affectedRows || 0);
      // เครดิตรุ่นแรกที่ลงในงวดอื่นยังมีผล ถ้าลบลูกหนี้แล้วตั้งใหม่จะตัดซ้ำได้
      const legacyDebts = await loadLegacyMatchedDebts(conn);
      if (legacyDebts.some((debt) => String(debt.origin_period_ym) === String(p.period_ym))) {
        throw new Error(`ล้างงวดนี้ไม่ได้ มีลูกหนี้ที่${LEGACY_MATCH_ERROR}`);
      }

      if (payload.scope === 'FULL_PERIOD_INCLUDING_OPENING') {
        const [sRes] = await conn.query(
          `DELETE FROM ar_subledger_item WHERE origin_period_ym = ?`,
          [String(p.period_ym)]
        );
        deletedSubledger = Number((sRes as any)?.affectedRows || 0);
        await conn.query(
          `UPDATE ar_trial_balance_line
           SET opening_balance = 0, debit_posting = 0, debit_adjustment = 0,
               credit_settlement = 0, credit_adjustment = 0, closing_balance = 0,
               itemized_opening_total = 0, unmatched_opening_balance = 0, is_capitation_cleared = 0
           WHERE period_id = ?`,
          [periodId]
        );
      } else {
        const [sRes] = await conn.query(
          `DELETE FROM ar_subledger_item
           WHERE origin_period_ym = ? AND origin_type = 'MONTHLY_POSTING'`,
          [String(p.period_ym)]
        );
        deletedSubledger = Number((sRes as any)?.affectedRows || 0);
      }

      let prevAudit: any[] = [];
      try {
        prevAudit = p.audit_log_json ? JSON.parse(String(p.audit_log_json)) : [];
      } catch {
        prevAudit = [];
      }
      prevAudit.push({
        action: 'OPENING_SAVE',
        by: actor || 'admin',
        at: new Date().toISOString(),
        reason: `[ADMIN RESET ${payload.scope}] ${cleanReason} (ลบรายตัว ${deletedSubledger}, ปรับปรุง ${deletedManual})`,
      });
      await conn.query(
        `UPDATE ar_trial_balance_period SET dr_source = 'NONE', audit_log_json = ? WHERE id = ?`,
        [JSON.stringify(prevAudit.slice(-100)), periodId]
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }

    const detail = await recalculateTrialBalancePeriod(periodId, actor);
    return {
      deleted_subledger_items: deletedSubledger,
      deleted_manual_entries: deletedManual,
      detail,
    };
  } finally {
    conn.release();
  }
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

export function buildOfficial54RollupFromTrialBalance(
  detail: TrialBalancePeriodDetail,
  autoMatchByAccount?: Map<string, number>,
  hosxpLiveByParent?: Map<string, number>
): {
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
} {
  const rowMap = new Map<string, Official54RolledUpRow>();
  for (const acc of OFFICIAL_CHART_OF_ACCOUNTS_54) {
    // Exclude 4th-level entries from the 54 parent list so parents hold rolled-up totals cleanly
    if (acc.code.split('.').length > 2) continue;
    rowMap.set(acc.code, {
      order: acc.order,
      code: acc.code,
      name: acc.name,
      category: acc.category,
      is_ipd: acc.isIpd,
      opening_balance: 0,
      debit_posting: 0,
      debit_adjustment: 0,
      total_debit: 0,
      credit_settlement: 0,
      credit_auto_match: 0,
      credit_adjustment: 0,
      total_credit: 0,
      closing_balance: 0,
      sub_accounts: [],
    });
  }

  for (const line of detail.lines) {
    const parentCode = rollUpToOfficial54Code(line.account_code);
    let target = rowMap.get(parentCode);
    if (!target) {
      target = {
        order: 999,
        code: parentCode,
        name: line.account_name,
        category: 'OTHER',
        is_ipd: false,
        opening_balance: 0,
        debit_posting: 0,
        debit_adjustment: 0,
        total_debit: 0,
        credit_settlement: 0,
        credit_auto_match: 0,
        credit_adjustment: 0,
        total_credit: 0,
        closing_balance: 0,
        sub_accounts: [],
      };
      rowMap.set(parentCode, target);
    }

    const autoCr = roundMoney(autoMatchByAccount?.get(line.account_code) || 0);
    const otherCrAdj = roundMoney(Math.max(0, (line.total_credit - line.credit_settlement) - autoCr));

    target.opening_balance = roundMoney(target.opening_balance + line.opening_balance);
    target.debit_posting = roundMoney(target.debit_posting + line.debit_posting);
    target.debit_adjustment = roundMoney(target.debit_adjustment + (line.total_debit - line.debit_posting));
    target.total_debit = roundMoney(target.total_debit + line.total_debit);
    target.credit_settlement = roundMoney(target.credit_settlement + line.credit_settlement);
    target.credit_auto_match = roundMoney(target.credit_auto_match + autoCr);
    target.credit_adjustment = roundMoney(target.credit_adjustment + otherCrAdj);
    target.total_credit = roundMoney(target.total_credit + line.total_credit);
    target.closing_balance = roundMoney(target.closing_balance + line.closing_balance);

    if (line.account_code !== parentCode) {
      target.sub_accounts.push({
        code: line.account_code,
        name: line.account_name,
        opening_balance: line.opening_balance,
        total_debit: line.total_debit,
        total_credit: line.total_credit,
        closing_balance: line.closing_balance,
      });
    }
  }

  const rows = Array.from(rowMap.values()).sort((a, b) => a.order - b.order);
  const totals = {
    opening_balance: 0,
    total_debit: 0,
    credit_settlement: 0,
    credit_auto_match: 0,
    credit_adjustment: 0,
    total_credit: 0,
    closing_balance: 0,
    hosxp_live_debit: 0,
  };

  for (const r of rows) {
    if (hosxpLiveByParent) {
      const live = roundMoney(hosxpLiveByParent.get(r.code) || 0);
      r.hosxp_live_debit = live;
      r.hosxp_diff = roundMoney(r.debit_posting - live);
      totals.hosxp_live_debit = roundMoney(totals.hosxp_live_debit + live);
    }
    totals.opening_balance = roundMoney(totals.opening_balance + r.opening_balance);
    totals.total_debit = roundMoney(totals.total_debit + r.total_debit);
    totals.credit_settlement = roundMoney(totals.credit_settlement + r.credit_settlement);
    totals.credit_auto_match = roundMoney(totals.credit_auto_match + r.credit_auto_match);
    totals.credit_adjustment = roundMoney(totals.credit_adjustment + r.credit_adjustment);
    totals.total_credit = roundMoney(totals.total_credit + r.total_credit);
    totals.closing_balance = roundMoney(totals.closing_balance + r.closing_balance);
  }

  return { rows, totals };
}

export async function getUnifiedOfficial54Report(
  periodYm: string,
  options?: { compareHosxp?: boolean }
) {
  await ensureRepstmTables();
  const ym = validatePeriodYm(periodYm);
  const detail = await getTrialBalancePeriodDetail(ym, 'system');
  const conn = await getAnyConnection();
  try {
    const [autoRows] = await conn.query(
      `SELECT account_code, SUM(amount) AS amt
       FROM ar_trial_balance_manual_entry
       WHERE period_id = ?
         AND COALESCE(status, 'ACTIVE') = 'ACTIVE'
         AND (ref_no = 'AUTO-MATCH' OR auto_match_batch_id IS NOT NULL)
       GROUP BY account_code`,
      [detail.period.id]
    );
    const autoMap = new Map<string, number>();
    for (const r of autoRows || []) {
      autoMap.set(normalizeAccountCode(String(r.account_code || '')), roundMoney(r.amt));
    }

    let hosxpMap: Map<string, number> | undefined;
    if (options?.compareHosxp) {
      hosxpMap = new Map<string, number>();
      const liveItems = await fetchCurrentHosxpReceivableItems(
        detail.period.start_date,
        detail.period.end_date,
        'ALL'
      );
      for (const it of liveItems) {
        if (it.net_debt <= 0.005) continue;
        const parent = rollUpToOfficial54Code(it.debtor_code);
        hosxpMap.set(parent, roundMoney((hosxpMap.get(parent) || 0) + it.net_debt));
      }
    }

    return {
      period: detail.period,
      ...buildOfficial54RollupFromTrialBalance(detail, autoMap, hosxpMap),
    };
  } finally {
    conn.release();
  }
}

export { normalizeHnKey, normalizeIdentifier, crypto };
