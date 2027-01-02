import test from 'node:test';
import assert from 'node:assert/strict';
import { planMonthlyPosting, type PostedLedgerRow } from './monthlyPostingPlan.js';
import { buildPeriodClosingCheck, getPreviousPeriodYm, type ClosingCheckInput, type ClosingCheckLine } from './arClosingCheck.js';
import { computeLedgerRegisterRow, loadLedgerDebts, type LedgerDebt } from './arLedgerHistory.js';
import { assertVouchersMatchLedger } from './memoLedger.js';
import { reverseReclassOfPeriod } from './subledgerReversal.js';
import { loadItemizedOpening } from './arTrialBalanceService.js';

// ข้อมูลทั้งหมดเป็นข้อมูลสมมติ
const posted = (overrides: Partial<PostedLedgerRow> & { id: number }): PostedLedgerRow => ({
  visit_key: `OPD:DEMO-${overrides.id}`,
  account_code: '1102050101.201',
  patient_type: 'OPD',
  initial_debt: 100,
  settled_amount: 0,
  adjusted_amount: 0,
  transferred: false,
  ...overrides,
});
const source = (visit: string, code: string, amount: number) => ({ visit_key: visit, debtor_code: code, net_debt: amount });

test('monthly posting keeps one debt per visit and removes the untouched duplicate', () => {
  const plan = planMonthlyPosting({
    existing: [
      posted({ id: 1, visit_key: 'OPD:A', account_code: '1102050101.216', initial_debt: 500 }),
      posted({ id: 2, visit_key: 'OPD:A', account_code: '1102050101.216.01', initial_debt: 500 }),
    ],
    items: [source('OPD:A', '1102050101.216.01', 500)],
  });
  assert.deepEqual(plan.delete_ids, [1]);
  assert.equal(plan.removed_duplicate_count, 1);
  assert.equal(plan.removed_duplicate_amount, 500);
  assert.equal(plan.upserts.length, 0);
});

test('monthly posting never rewrites a debt that was settled, adjusted, credited by the first auto-match or moved', () => {
  const plan = planMonthlyPosting({
    existing: [
      posted({ id: 1, visit_key: 'OPD:PAID', settled_amount: 40 }),
      posted({ id: 2, visit_key: 'OPD:ADJ', adjusted_amount: 100 }),
      posted({ id: 3, visit_key: 'OPD:LEGACY' }),
      posted({ id: 4, visit_key: 'OPD:MOVED', transferred: true }),
      posted({ id: 5, visit_key: 'OPD:MEMO' }),
    ],
    items: ['PAID', 'ADJ', 'LEGACY', 'MOVED', 'MEMO'].map((key) => source(`OPD:${key}`, '1102050101.203', 999)),
    legacyIds: new Set([3]),
    memoVisits: new Set(['OPD:MEMO']),
    removeMissingScope: 'ALL',
  });
  assert.equal(plan.upserts.length, 0);
  assert.deepEqual(plan.delete_ids, []);
});

test('a sync limited to OPD leaves IPD debts that were not compared', () => {
  const plan = planMonthlyPosting({
    existing: [posted({ id: 1, visit_key: 'OPD:GONE' }), posted({ id: 2, visit_key: 'IPD:KEEP', patient_type: 'IPD' })],
    items: [],
    removeMissingScope: 'OPD',
  });
  assert.deepEqual(plan.delete_ids, [1]);
  assert.equal(plan.removed_cancelled_count, 1);
});

const line = (code: string, opening: number, debit: number, closing: number): ClosingCheckLine => ({
  account_code: code,
  account_name: code,
  opening_balance: opening,
  debit_posting: debit,
  closing_balance: closing,
});
const closingInput = (overrides: Partial<ClosingCheckInput> = {}): ClosingCheckInput => ({
  period: { id: 2, period_ym: '2026-10', period_label: 'ตุลาคม 2569', status: 'OPEN' },
  lines: [line('1102050101.401', 1000, 500, 1500)],
  previous: { period_label: 'กันยายน 2569', status: 'LOCKED', lines: [line('1102050101.401', 0, 1000, 1000)] },
  earlier_with_balance_label: null,
  next: null,
  posted: { count: 1, amount: 500 },
  duplicates: { visit_count: 0, amount: 0 },
  items_at_end: new Map([['1102050101.401', 1500]]),
  capitation_codes: new Set(['1102050101.201']),
  legacy: { count: 0, amount: 0 },
  ...overrides,
});
const levels = (input: ClosingCheckInput) =>
  Object.fromEntries(buildPeriodClosingCheck(input).checks.map((check) => [check.id, check.level]));

test('a month that ties out can be closed without warnings', () => {
  const result = buildPeriodClosingCheck(closingInput());
  assert.equal(result.can_lock, true);
  assert.equal(result.warning_count, 0);
  assert.equal(getPreviousPeriodYm('2027-01'), '2026-12');
});

test('closing is blocked while the previous month is open and warns about every mismatch', () => {
  const previous = closingInput().previous!;
  const blocked = buildPeriodClosingCheck(closingInput({ previous: { ...previous, status: 'OPEN' } }));
  assert.equal(blocked.can_lock, false);

  assert.equal(levels(closingInput({ previous: { ...previous, lines: [line('1102050101.401', 0, 900, 900)] } })).OPENING_CARRY_FORWARD, 'WARN');
  assert.equal(levels(closingInput({ duplicates: { visit_count: 1, amount: 50 } })).DUPLICATE_POSTING, 'WARN');
  assert.equal(levels(closingInput({ items_at_end: new Map([['1102050101.401', 1400]]) })).CONTROL_VS_ITEMS, 'WARN');
  assert.equal(levels(closingInput({ posted: { count: 0, amount: 0 }, lines: [line('1102050101.401', 1000, 0, 1000)] })).MONTHLY_POSTING, 'WARN');
  assert.equal(levels(closingInput({ lines: [line('1102050101.201', 0, 500, 500)] })).CAPITATION, 'WARN');
  assert.equal(levels(closingInput({ lines: [line('1102050101.401', 1000, 0, -10)] })).NEGATIVE_BALANCE, 'WARN');
});

test('the closing check shows how the next opening balance will change', () => {
  const result = buildPeriodClosingCheck(
    closingInput({
      next: { period_ym: '2026-11', period_label: 'พฤศจิกายน 2569', status: 'OPEN', lines: [line('1102050101.401', 1200, 0, 1200)] },
    })
  );
  assert.deepEqual(result.next_opening_change, {
    period_ym: '2026-11',
    period_label: 'พฤศจิกายน 2569',
    before: 1200,
    after: 1500,
  });
});

const debt = (overrides: Partial<LedgerDebt> = {}): LedgerDebt => ({
  id: 1,
  visit_key: 'OPD:DEMO-1',
  account_code: '1102050101.216.01',
  origin_type: 'MONTHLY_POSTING',
  origin_period_ym: '2026-10',
  patient_type: 'OPD',
  hn: 'DEMO',
  vn: 'DEMO-1',
  an: '',
  patient_name: 'ทดสอบ',
  service_date: '2026-10-05',
  pttype_name: '',
  initial_debt: 2000,
  remaining_balance: 0,
  over_amount: 0,
  rep_no: '',
  doc_no: '',
  movements: [
    { date: '2026-11-20', type: 'FUND_RECEIPT', amount: 1700, doc_no: 'STL-1' },
    { date: '2026-11-20', type: 'UNDER', amount: 300, doc_no: 'STL-1' },
  ],
  ...overrides,
});
const october = { start: '2026-10-01', end: '2026-10-31' };
const november = { start: '2026-11-01', end: '2026-11-30' };

test('the register shows an October debt as outstanding in October and settled in November', () => {
  const oct = computeLedgerRegisterRow(debt(), october)!;
  assert.deepEqual([oct.opening, oct.posted, oct.closing], [0, 2000, 2000]);
  const nov = computeLedgerRegisterRow(debt(), november)!;
  assert.deepEqual([nov.opening, nov.posted, nov.fund_receipt, nov.under, nov.closing], [2000, 0, 1700, 300, 0]);
  assert.equal(computeLedgerRegisterRow(debt(), { start: '2026-12-01', end: '2026-12-31' }), null);
  assert.equal(computeLedgerRegisterRow(debt(), { start: '2026-09-01', end: '2026-09-30' }), null);
});

test('a voucher void after the month was locked returns the debt in the next month only', () => {
  const row = debt({
    remaining_balance: 2000,
    movements: [
      { date: '2026-10-25', type: 'FUND_RECEIPT', amount: 2000, doc_no: 'STL-1' },
      { date: '2026-11-30', type: 'REVERSAL', amount: -2000, doc_no: 'ยกเลิก STL-1' },
    ],
  });
  assert.equal(computeLedgerRegisterRow(row, october)!.closing, 0);
  const nov = computeLedgerRegisterRow(row, november)!;
  assert.deepEqual([nov.opening, nov.adjust_add, nov.closing], [0, 2000, 2000]);
});

test('a debt moved into an account is an adjustment, not a new posting', () => {
  const row = computeLedgerRegisterRow(
    debt({ visit_key: 'RECL:1:7', remaining_balance: 2000, movements: [] }),
    october
  )!;
  assert.deepEqual([row.opening, row.posted, row.adjust_add, row.closing], [0, 0, 2000, 2000]);
});

test('loadLedgerDebts ignores void vouchers and cancelled memos unless a locked month still counts them', async () => {
  const load = (reversals: unknown[]) =>
    loadLedgerDebts(
      {
        query: async (sql) => {
          if (sql.includes('FROM receivable_adjustment_memo')) {
            return [[{ id: 9, memo_no: 'ADJ-9', status: 'CANCELLED', memo_date: '2026-10-20', items_json: '[]' }]];
          }
          if (sql.includes('ar_trial_balance_manual_entry')) return [reversals];
          if (sql.includes("LIKE 'RECL:%'")) return [[]];
          if (sql.includes('FROM receivable_payment_usage')) return [[]];
          if (sql.includes('FROM receivable_settlement_item')) {
            return [[{ settlement_no: 'STL-1', status: 'VOIDED', transfer_date: '2026-10-25', patient_type: 'OPD', vn: 'DEMO-1', an: null, debtor_code: '1102050101.216.01', claimable_amount: 2000, paid_amount: 1700, settle_action: 'writeoff_diff', statement_record_id: 1 }]];
          }
          const base = { account_code: '1102050101.216.01', origin_type: 'MONTHLY_POSTING', origin_period_ym: '2026-10', patient_type: 'OPD', hn: 'DEMO', service_date: '2026-10-05', initial_debt: 2000 };
          return [[
            { ...base, id: 1, visit_key: 'OPD:DEMO-1', vn: 'DEMO-1', remaining_balance: 2000 },
            { ...base, id: 2, visit_key: 'MEMO:9:1', vn: 'DEMO-2', remaining_balance: 0 },
          ]];
        },
      },
      '2026-11'
    );
  const plain = await load([]);
  assert.deepEqual(plain.map((row) => [row.id, row.movements.length]), [[1, 0]]);

  const reversed = await load([
    { ref_no: 'REV:STL-1', end_date: '2026-11-30' },
    { ref_no: 'REV:ADJ-9', end_date: '2026-11-30' },
  ]);
  assert.equal(reversed.length, 2);
  assert.equal(computeLedgerRegisterRow(reversed[0], october)!.closing, 0);
  assert.equal(computeLedgerRegisterRow(reversed[0], november)!.closing, 2000);
  assert.equal(computeLedgerRegisterRow(reversed[1], october)!.closing, 2000);
  assert.equal(computeLedgerRegisterRow(reversed[1], november)!.closing, 0);
});

const ledgerRow = { id: 1, visit_key: 'OPD:DEMO-1', patient_type: 'OPD', vn: 'DEMO-1', an: null, account_code: '1102050102.602', origin_period_ym: '2026-10', initial_debt: 1000, remaining_balance: 800, status: 'PARTIAL' };
const voucher = (debtor_code: string, claimable_amount: number) => [
  { patient_type: 'OPD', vn: 'DEMO-1', an: null, debtor_code, service_date: '2026-10-05', claimable_amount },
];

test('a voucher must use the account and the remaining amount of the ledger', async () => {
  const connection = (rows: unknown[], postedMonths: unknown[] = []) => ({
    query: async (sql: string) => [sql.includes('SELECT DISTINCT origin_period_ym') ? postedMonths : rows],
  });
  await assertVouchersMatchLedger(connection([ledgerRow]), voucher('1102050102.602', 800));
  await assert.rejects(assertVouchersMatchLedger(connection([ledgerRow]), voucher('1102050102.603', 800)));
  await assert.rejects(assertVouchersMatchLedger(connection([ledgerRow]), voucher('1102050102.602', 1000)));
  // เดือนที่ไม่เคยตั้งหนี้ในระบบ ยังตัดจากยอดยกมารวมได้
  await assertVouchersMatchLedger(connection([]), voucher('1102050102.602', 800));
  await assert.rejects(assertVouchersMatchLedger(connection([], [{ origin_period_ym: '2026-10' }]), voucher('1102050102.602', 800)));
});

test('resetting a month returns moved debts, but not after the new account was settled', async () => {
  const run = async (target: Record<string, unknown>) => {
    const writes: string[] = [];
    const connection = {
      query: async (sql: string) => {
        if (sql.startsWith('SELECT id, visit_key')) return [[{ id: 20, visit_key: 'RECL:1:10' }]];
        if (sql.startsWith('SELECT id, initial_debt')) {
          return [[
            { id: 10, initial_debt: 500, settled_amount: 0, adjusted_amount: 500, status: 'WRITTEN_OFF' },
            { id: 20, initial_debt: 500, settled_amount: 0, adjusted_amount: 0, status: 'OPEN', ...target },
          ]];
        }
        writes.push(sql.trim().split(/\s+/)[0]);
        return [{}];
      },
    };
    return { count: await reverseReclassOfPeriod(connection, '2026-10', 'ทดสอบ'), writes };
  };
  assert.deepEqual(await run({}), { count: 1, writes: ['UPDATE', 'DELETE'] });
  await assert.rejects(run({ settled_amount: 100 }), /ล้างงวดนี้ไม่ได้/);
});

test('a payment of a carried-forward debt does not turn it into an unmatched opening', async () => {
  const connection = {
    query: async (sql: string) => {
      if (sql.includes('FROM receivable_settlement_item')) {
        return [[{ settlement_no: 'STL-2', status: 'ACTIVE', transfer_date: '2026-11-20', patient_type: 'OPD', vn: 'DEMO-1', an: null, debtor_code: '1102050101.202', claimable_amount: 8000, paid_amount: 8000, settle_action: 'full', statement_record_id: 1 }]];
      }
      if (!sql.includes('FROM ar_subledger_item') || sql.includes("LIKE 'RECL:%'")) return [[]];
      const base = { account_code: '1102050101.202', origin_type: 'MONTHLY_POSTING', patient_type: 'OPD', hn: 'DEMO' };
      return [[
        { ...base, id: 1, visit_key: 'OPD:DEMO-1', vn: 'DEMO-1', origin_period_ym: '2026-10', service_date: '2026-10-20', initial_debt: 8000, remaining_balance: 0 },
        { ...base, id: 2, visit_key: 'OPD:DEMO-2', vn: 'DEMO-2', origin_period_ym: '2026-11', service_date: '2026-11-15', initial_debt: 9000, remaining_balance: 9000 },
      ]];
    },
  };
  const opening = await loadItemizedOpening(connection, { period_ym: '2026-11', start_date: '2026-11-01', end_date: '2026-11-30' });
  assert.deepEqual([...opening], [['1102050101.202', 8000]]);
});
