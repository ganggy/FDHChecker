import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfficial54RollupFromTrialBalance,
  computeSubledgerSettlementSplit,
  rollUpToOfficial54Code,
} from './arUnifiedWorkflowService.js';
import type { TrialBalanceLine, TrialBalancePeriodDetail } from './arTrialBalanceService.js';

function makeLine(overrides: Partial<TrialBalanceLine> & { account_code: string; account_name: string }): TrialBalanceLine {
  return {
    period_id: 1,
    account_code: overrides.account_code,
    account_name: overrides.account_name,
    group_code: overrides.group_code || '1102050101',
    parent_code: overrides.parent_code ?? null,
    control_register: overrides.control_register || 'รายตัว',
    is_capitation_zero_out: overrides.is_capitation_zero_out ?? false,
    opening_balance: overrides.opening_balance ?? 0,
    debit_posting: overrides.debit_posting ?? 0,
    debit_adjustment: overrides.debit_adjustment ?? 0,
    debit_manual: overrides.debit_manual ?? 0,
    total_debit: overrides.total_debit ?? 0,
    credit_settlement: overrides.credit_settlement ?? 0,
    credit_auto_match: overrides.credit_auto_match ?? 0,
    credit_adjustment: overrides.credit_adjustment ?? 0,
    credit_manual: overrides.credit_manual ?? 0,
    credit_capitation: overrides.credit_capitation ?? 0,
    total_credit: overrides.total_credit ?? 0,
    closing_balance: overrides.closing_balance ?? 0,
    itemized_opening_total: overrides.itemized_opening_total ?? 0,
    unmatched_opening_balance: overrides.unmatched_opening_balance ?? 0,
    is_capitation_cleared: overrides.is_capitation_cleared ?? false,
    notes: overrides.notes ?? null,
  };
}

test('rollUpToOfficial54Code maps 4th-level sub-accounts to 3-level official MOPH parent codes', () => {
  assert.equal(rollUpToOfficial54Code('1102050101.216.01'), '1102050101.216');
  assert.equal(rollUpToOfficial54Code('1102050101.216.02'), '1102050101.216');
  assert.equal(rollUpToOfficial54Code('1102050101.301.01'), '1102050101.301');
  assert.equal(rollUpToOfficial54Code('1102050101.302.01'), '1102050101.302');
  assert.equal(rollUpToOfficial54Code('1102050101.307.01'), '1102050101.307');
  assert.equal(rollUpToOfficial54Code('1102050101.307.02'), '1102050101.307');
  assert.equal(rollUpToOfficial54Code('1102050101.307.03'), '1102050101.307');
  assert.equal(rollUpToOfficial54Code('1102050101.401'), '1102050101.401');
  assert.equal(rollUpToOfficial54Code('1102050102.801'), '1102050102.801');
});

test('computeSubledgerSettlementSplit handles exact, overpayment (ส่วนสูง), and underpayment (ส่วนต่ำ) without negative balance', () => {
  // Exact match
  const exact = computeSubledgerSettlementSplit({
    initialDebt: 1500,
    existingAdjusted: 0,
    paidAmount: 1500,
    closeUnderDifference: true,
  });
  assert.equal(exact.settledAmount, 1500);
  assert.equal(exact.overAmount, 0);
  assert.equal(exact.underAdjustedAmount, 0);
  assert.equal(exact.remainingBalance, 0);
  assert.equal(exact.status, 'SETTLED');

  // Overpayment (ส่วนสูง): remaining balance must stop at 0.00, never negative
  const over = computeSubledgerSettlementSplit({
    initialDebt: 1200,
    existingAdjusted: 0,
    paidAmount: 1850.75,
    closeUnderDifference: true,
  });
  assert.equal(over.settledAmount, 1200);
  assert.equal(over.overAmount, 650.75);
  assert.equal(over.underAdjustedAmount, 0);
  assert.equal(over.remainingBalance, 0);
  assert.equal(over.status, 'SETTLED');

  // Underpayment (ส่วนต่ำ) closed immediately
  const underClosed = computeSubledgerSettlementSplit({
    initialDebt: 2000,
    existingAdjusted: 0,
    paidAmount: 1750,
    closeUnderDifference: true,
  });
  assert.equal(underClosed.settledAmount, 1750);
  assert.equal(underClosed.overAmount, 0);
  assert.equal(underClosed.underAdjustedAmount, 250);
  assert.equal(underClosed.totalAdjustedAmount, 250);
  assert.equal(underClosed.remainingBalance, 0);
  assert.equal(underClosed.status, 'SETTLED');

  // Underpayment kept open as PARTIAL
  const underPartial = computeSubledgerSettlementSplit({
    initialDebt: 2000,
    existingAdjusted: 100,
    paidAmount: 1500,
    closeUnderDifference: false,
  });
  assert.equal(underPartial.settledAmount, 1500);
  assert.equal(underPartial.overAmount, 0);
  assert.equal(underPartial.underAdjustedAmount, 0);
  assert.equal(underPartial.totalAdjustedAmount, 100);
  assert.equal(underPartial.remainingBalance, 400);
  assert.equal(underPartial.status, 'PARTIAL');
});

test('buildOfficial54RollupFromTrialBalance rolls up 4th-level sub-accounts into clean 54 official accounts and splits Cr. sources', () => {
  const detail: TrialBalancePeriodDetail = {
    period: {
      id: 10,
      period_ym: '2026-10',
      period_label: 'ประจำเดือน ตุลาคม พ.ศ. 2569',
      start_date: '2026-10-01',
      end_date: '2026-10-31',
      due_date: '2026-11-05',
      status: 'OPEN',
      locked_by: null,
      locked_at: null,
      unlocked_by: null,
      unlocked_at: null,
      unlock_reason: null,
      audit_log: [],
      dr_source: 'MONTHLY_SUBLEDGER',
      notes: null,
      created_by: 'tester',
      created_at: '2026-10-31T00:00:00Z',
      updated_at: '2026-10-31T00:00:00Z',
    },
    lines: [
      makeLine({
        account_code: '1102050101.216.01',
        account_name: 'UC OP CR ย่อย .01',
        parent_code: '1102050101.216',
        opening_balance: 1000,
        debit_posting: 500,
        total_debit: 500,
        credit_settlement: 300,
        total_credit: 400,
        closing_balance: 1100,
      }),
      makeLine({
        account_code: '1102050101.216.02',
        account_name: 'UC OP CR ย่อย .02',
        parent_code: '1102050101.216',
        opening_balance: 2000,
        debit_posting: 800,
        total_debit: 800,
        credit_settlement: 0,
        total_credit: 600,
        closing_balance: 2200,
      }),
      makeLine({
        account_code: '1102050101.307.03',
        account_name: 'ปกส.ไต (.307.03)',
        parent_code: '1102050101.307',
        opening_balance: 4500,
        debit_posting: 1500,
        total_debit: 1500,
        credit_settlement: 1500,
        total_credit: 1500,
        closing_balance: 4500,
      }),
    ],
    groups: [],
    grand_total: {
      opening_balance: 7500,
      debit_posting: 2800,
      debit_adjustment: 0,
      total_debit: 2800,
      credit_settlement: 1800,
      credit_auto_match: 500,
      credit_adjustment: 200,
      total_credit: 2500,
      closing_balance: 7800,
      itemized_opening_total: 7500,
      unmatched_opening_balance: 0,
    },
    manual_entries: [],
    unmatched_account_count: 0,
  };

  const autoMatchMap = new Map<string, number>([
    ['1102050101.216.02', 500],
  ]);
  const hosxpMap = new Map<string, number>([
    ['1102050101.216', 1250],
    ['1102050101.307', 1500],
  ]);

  const rollup = buildOfficial54RollupFromTrialBalance(detail, autoMatchMap, hosxpMap);

  assert.equal(rollup.rows.length, 54);
  const row216 = rollup.rows.find((r) => r.code === '1102050101.216');
  assert.ok(row216);
  assert.equal(row216.opening_balance, 3000);
  assert.equal(row216.total_debit, 1300);
  assert.equal(row216.credit_settlement, 300);
  assert.equal(row216.credit_auto_match, 500);
  assert.equal(row216.credit_adjustment, 200);
  assert.equal(row216.total_credit, 1000);
  assert.equal(row216.closing_balance, 3300);
  assert.equal(row216.sub_accounts.length, 2);
  assert.equal(row216.hosxp_live_debit, 1250);
  assert.equal(row216.hosxp_diff, 50);

  const row307 = rollup.rows.find((r) => r.code === '1102050101.307');
  assert.ok(row307);
  assert.equal(row307.closing_balance, 4500);
  assert.equal(row307.sub_accounts.length, 1);
  assert.equal(row307.sub_accounts[0].code, '1102050101.307.03');

  assert.equal(rollup.totals.opening_balance, 7500);
  assert.equal(rollup.totals.total_debit, 2800);
  assert.equal(rollup.totals.credit_settlement, 1800);
  assert.equal(rollup.totals.credit_auto_match, 500);
  assert.equal(rollup.totals.credit_adjustment, 200);
  assert.equal(rollup.totals.total_credit, 2500);
  assert.equal(rollup.totals.closing_balance, 7800);
  assert.equal(rollup.totals.hosxp_live_debit, 2750);
});
