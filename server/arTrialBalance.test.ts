import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateReceivableMappings,
  RECEIVABLE_RIGHT_MAPPINGS,
  upgradeLegacySubAccountMappings,
} from './receivableMapping.js';
import {
  buildTrialBalanceGroupedSummary,
  computeDueDateForPeriod,
  computePeriodBounds,
  computeTrialBalanceLineMetrics,
  ensurePeriodRow,
  parseOpeningControlImportRows,
  parseOpeningSubledgerImportRows,
  SETTLEMENT_DEBTOR_CREDIT_SQL,
  syncSubledgerSettlements,
  type TrialBalanceLineRecord,
} from './arTrialBalanceService.js';

test('validateReceivableMappings accepts 4th-level sub-accounts and rejects invalid codes', () => {
  const valid = validateReceivableMappings([
    {
      hosxp_code: '93',
      hosxp_name: 'บริการฟอกไต',
      hipdata_code: 'UCS',
      finance_code: '03',
      finance_name: 'บริการเฉพาะ',
      debtor_opd: '1102050101.216.02',
      debtor_ipd: '1102050101.202',
      revenue_opd: '4301020105.244',
      revenue_ipd: '4301020105.202',
      payment_type_code: '02',
      payment_type_name: 'ลูกหนี้สิทธิ',
      grouper: '6305',
      rounding: 'Y',
    },
    {
      hosxp_code: '31',
      hosxp_name: 'ประกันสังคม ทันตกรรม',
      hipdata_code: 'SSS',
      finance_code: '13',
      finance_name: 'ปกส.',
      debtor_opd: '1102050101.307.02',
      debtor_ipd: '1102050101.307.02',
      revenue_opd: '4301020106.311',
      revenue_ipd: '4301020106.311',
      payment_type_code: '02',
      payment_type_name: 'ลูกหนี้สิทธิ',
      grouper: '6305',
      rounding: 'Y',
    },
  ]);
  assert.equal(valid.length, 2);
  assert.equal(valid[0].debtor_opd, '1102050101.216.02');
  assert.equal(valid[1].debtor_opd, '1102050101.307.02');

  assert.throws(() => {
    validateReceivableMappings([
      {
        hosxp_code: '99',
        hosxp_name: 'Invalid',
        hipdata_code: 'UCS',
        finance_code: '',
        finance_name: '',
        debtor_opd: '1102050101.216.02.99',
        debtor_ipd: '',
        revenue_opd: '',
        revenue_ipd: '',
        payment_type_code: '',
        payment_type_name: '',
        grouper: '',
        rounding: '',
      },
    ]);
  });

  // Verify built-in defaults were updated for sub-accounts
  const dialysis = RECEIVABLE_RIGHT_MAPPINGS.find((m) => m.hosxp_code === '93');
  assert.equal(dialysis?.debtor_opd, '1102050101.216.02');
  const sssDental = RECEIVABLE_RIGHT_MAPPINGS.find((m) => m.hosxp_code === '31');
  assert.equal(sssDental?.debtor_opd, '1102050101.307.02');
});

test('computeDueDateForPeriod and computePeriodBounds handle standard and December rollover', () => {
  assert.equal(computeDueDateForPeriod('2026-09'), '2026-10-05');
  assert.equal(computeDueDateForPeriod('2026-12'), '2027-01-05');

  const bounds = computePeriodBounds('2026-09');
  assert.equal(bounds.startDate, '2026-09-01');
  assert.equal(bounds.endDate, '2026-09-30');
  assert.equal(bounds.dueDate, '2026-10-05');
  assert.match(bounds.periodLabel, /กันยายน/);
  assert.match(bounds.periodLabel, /2569/);
});

test('computeTrialBalanceLineMetrics computes closing and unmatched opening cleanly', () => {
  const res = computeTrialBalanceLineMetrics({
    openingBalance: 1000.5,
    debitPosting: 500.25,
    debitAdjustment: 100,
    creditSettlement: 350.75,
    creditAdjustment: 50,
    itemizedOpeningTotal: 700.5,
  });
  assert.equal(res.totalDebit, 600.25);
  assert.equal(res.totalCredit, 400.75);
  assert.equal(res.closingBalance, 1200);
  assert.equal(res.unmatchedOpeningBalance, 300);
});

test('buildTrialBalanceGroupedSummary produces accurate group subtotals and grand total', () => {
  const lines: TrialBalanceLineRecord[] = [
    {
      period_id: 1,
      account_code: '1102050101.216.01',
      account_name: 'OP บริการเฉพาะ',
      group_code: '1102050101.200',
      parent_code: '1102050101.216',
      control_register: 'รายตัว',
      is_capitation_zero_out: false,
      opening_balance: 300,
      debit_posting: 120,
      debit_adjustment: 0,
      debit_manual: 0,
      total_debit: 120,
      credit_settlement: 200,
      credit_adjustment: 0,
      credit_manual: 0,
      credit_capitation: 0,
      total_credit: 200,
      closing_balance: 220,
      itemized_opening_total: 250,
      unmatched_opening_balance: 50,
      is_capitation_cleared: false,
      notes: null,
    },
    {
      period_id: 1,
      account_code: '1102050101.216.02',
      account_name: 'OP บริการเฉพาะ กองทุนไต',
      group_code: '1102050101.200',
      parent_code: '1102050101.216',
      control_register: 'รายตัว',
      is_capitation_zero_out: false,
      opening_balance: 2000,
      debit_posting: 1000,
      debit_adjustment: 0,
      debit_manual: 0,
      total_debit: 1000,
      credit_settlement: 500,
      credit_auto_match: 200,
      credit_adjustment: 100,
      credit_manual: 0,
      credit_capitation: 100,
      total_credit: 800,
      closing_balance: 2200,
      itemized_opening_total: 2000,
      unmatched_opening_balance: 0,
      is_capitation_cleared: false,
      notes: null,
    },
  ];

  const summary = buildTrialBalanceGroupedSummary(lines);
  assert.equal(summary.groups.length, 1);
  assert.equal(summary.groups[0].subtotal.opening_balance, 2300);
  assert.equal(summary.groups[0].subtotal.closing_balance, 2420);
  assert.equal(summary.grandTotal.unmatched_opening_balance, 50);
  assert.equal(summary.unmatchedAccountCount, 1);
  const total = summary.grandTotal;
  assert.equal(total.credit_settlement + total.credit_auto_match + total.credit_adjustment, total.total_credit);
});

test('parseOpeningControlImportRows and parseOpeningSubledgerImportRows map Thai headers and skip group rows', () => {
  const control = parseOpeningControlImportRows([
    { 'รหัสบัญชี': '1102050101.200', 'ชื่อบัญชี': 'รวมกลุ่ม UC', 'ยอดยกมาเดบิต': 9999 },
    { 'รหัสบัญชี': '1102050101.216.02', 'ชื่อบัญชี': 'กองทุนไต', 'ยอดยกมาเดบิต': '2,115,893.50' },
    { 'รหัสบัญชี': '1102050101.307.02', 'ชื่อบัญชี': 'ทันตกรรม', 'ยอดยกมาเดบิต': '67,952.00' },
  ]);
  assert.equal(control.length, 2);
  assert.equal(control[0].account_code, '1102050101.216.02');
  assert.equal(control[0].opening_balance, 2115893.5);
  assert.equal(control[1].opening_balance, 67952);

  const subledger = parseOpeningSubledgerImportRows([
    {
      'รหัสบัญชี': '1102050101.202',
      'ประเภท': 'IPD',
      'AN': '690000111',
      'HN': '000000001',
      'ชื่อผู้ป่วย': 'ผู้ป่วย ทดสอบ',
      'วันที่รับบริการ': '25/08/2569',
      'ยอดคงเหลือ': '15,000.25',
    },
  ]);
  assert.equal(subledger.length, 1);
  assert.equal(subledger[0].patient_type, 'IPD');
  assert.equal(subledger[0].service_date, '2026-08-25');
  assert.equal(subledger[0].initial_debt, 15000.25);
});

test('upgradeLegacySubAccountMappings upgrades only legacy 3-digit codes and preserves custom mappings', () => {
  const base = {
    hosxp_name: 'test',
    hipdata_code: 'UCS',
    finance_code: '',
    finance_name: '',
    revenue_opd: '',
    revenue_ipd: '',
    payment_type_code: '02',
    payment_type_name: 'ลูกหนี้สิทธิ',
    grouper: '6305',
    rounding: 'Y',
  };
  const input = [
    { ...base, hosxp_code: '93', debtor_opd: '1102050101.216', debtor_ipd: '1102050101.202' },
    { ...base, hosxp_code: '42', debtor_opd: '1102050101.216', debtor_ipd: '1102050101.202' },
    { ...base, hosxp_code: '34', debtor_opd: '1102050101.301', debtor_ipd: '1102050101.302' },
    { ...base, hosxp_code: '31', debtor_opd: '1102050101.307', debtor_ipd: '1102050101.307' },
    { ...base, hosxp_code: '33', debtor_opd: '1102050101.307', debtor_ipd: '1102050101.307' },
    // Custom code must NOT be overwritten
    { ...base, hosxp_code: '43', debtor_opd: '1102050101.216.99', debtor_ipd: '1102050101.202' },
  ];
  const first = upgradeLegacySubAccountMappings(input);
  assert.equal(first.changed, true);
  assert.equal(first.rows[0].debtor_opd, '1102050101.216.02');
  assert.equal(first.rows[1].debtor_opd, '1102050101.216.01');
  assert.equal(first.rows[2].debtor_opd, '1102050101.301.01');
  assert.equal(first.rows[2].debtor_ipd, '1102050101.302.01');
  assert.equal(first.rows[3].debtor_opd, '1102050101.307.02');
  assert.equal(first.rows[3].debtor_ipd, '1102050101.307.02');
  assert.equal(first.rows[4].debtor_opd, '1102050101.307.01');
  assert.equal(first.rows[4].debtor_ipd, '1102050101.307.01');
  assert.equal(first.rows[5].debtor_opd, '1102050101.216.99');

  const second = upgradeLegacySubAccountMappings(first.rows);
  assert.equal(second.changed, false);
});

test('syncSubledgerSettlements closes the whole debt for every action except partial', async () => {
  const run = async (action: string, paid: number) => {
    let update: unknown[] = [];
    const connection = {
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('FROM receivable_settlement_item i')) {
          return [[{
            id: 1, patient_type: 'OPD', vn: 'DEMO-VN', an: null, hn: 'DEMO-HN', cid: null, service_date: '2026-10-05',
            debtor_code: '1102050102.602', claimable_amount: 1000, paid_amount: paid, settle_action: action, transfer_date: '2026-10-20',
          }]];
        }
        if (sql.includes('FROM ar_subledger_item')) {
          return [[{
            id: 7, visit_key: 'OPD:DEMO-VN', account_code: '1102050102.602', origin_type: 'MONTHLY_POSTING', patient_type: 'OPD',
            vn: 'DEMO-VN', an: null, hn: 'DEMO-HN', cid: null, service_date: '2026-10-05', initial_debt: 1000, settled_amount: 0,
            adjusted_amount: 0, writeoff_amount: 0, over_amount: 0, status: 'OPEN', auto_match_batch_id: null, notes: null,
          }]];
        }
        if (sql.includes('UPDATE ar_subledger_item')) { update = values; return [{}]; }
        throw new Error('unexpected fixture query');
      },
    };
    await syncSubledgerSettlements(connection, '2099-12-31');
    // settled, over, writeoff, adjusted, remaining, status
    return update.slice(0, 6);
  };

  assert.deepEqual(await run('full', 1000), [1000, 0, 0, 0, 0, 'SETTLED']);
  assert.deepEqual(await run('writeoff_diff', 800), [800, 0, 200, 200, 0, 'SETTLED']);
  assert.deepEqual(await run('bad_debt', 0), [0, 0, 1000, 1000, 0, 'SETTLED']);
  assert.deepEqual(await run('bad_debt', 300), [300, 0, 700, 700, 0, 'SETTLED']);
  assert.deepEqual(await run('partial', 400), [400, 0, 0, 0, 600, 'PARTIAL']);
});

test('syncSubledgerSettlements posts every installment of a visit to the same opening debt without VN', async () => {
  const run = async (
    payments: Array<[vn: string, paid: number, transferDate: string]>,
    options: { by?: 'hn' | 'cid'; debts?: number; upToDate?: string } = {}
  ) => {
    const updates = new Map<number, unknown[]>();
    const person = options.by === 'cid' ? { hn: null, cid: 'DEMO-CID' } : { hn: 'DEMO-HN', cid: null };
    const connection = {
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('FROM receivable_settlement_item i')) {
          return [payments.map(([vn, paid, transferDate], index) => ({
            id: index + 1, patient_type: 'OPD', vn, ...person, service_date: '2026-09-05', debtor_code: '1102050102.602',
            claimable_amount: 1000, paid_amount: paid, settle_action: 'partial', transfer_date: transferDate,
          }))];
        }
        if (sql.includes('FROM ar_subledger_item')) {
          return [Array.from({ length: options.debts || 1 }, (_, index) => ({
            id: index + 1, visit_key: `OPENING:${index + 1}`, account_code: '1102050102.602', origin_type: 'OPENING_IMPORT',
            patient_type: 'OPD', vn: null, an: null, ...person, service_date: '2026-09-05', initial_debt: 1000, settled_amount: 0,
            adjusted_amount: 0, writeoff_amount: 0, over_amount: 0, status: 'OPEN', auto_match_batch_id: null, notes: '',
          }))];
        }
        if (sql.includes('UPDATE ar_subledger_item')) { updates.set(Number(values[7]), values); return [{}]; }
        throw new Error('unexpected fixture query');
      },
    };
    await syncSubledgerSettlements(connection, options.upToDate || '2099-12-31');
    return [...updates].sort(([a], [b]) => a - b).map(([id, v]) => [id, v[0], v[4], v[5]]);
  };
  const two: Array<[string, number, string]> = [['VN-A', 400, '2026-10-10'], ['VN-A', 600, '2026-11-10']];
  assert.deepEqual(await run(two), [[1, 1000, 0, 'SETTLED']]);
  assert.deepEqual(await run(two, { by: 'cid' }), [[1, 1000, 0, 'SETTLED']]);
  // Another visit of the same patient on that day must keep its own debt
  assert.deepEqual(await run([['VN-A', 400, '2026-10-10'], ['VN-B', 300, '2026-10-20'], ['VN-A', 600, '2026-11-10']], { debts: 2 }),
    [[1, 1000, 0, 'SETTLED'], [2, 300, 700, 'PARTIAL']]);
  assert.deepEqual(await run([['VN-A', 400, '2026-10-10'], ['VN-B', 300, '2026-10-20']]), [[1, 400, 600, 'PARTIAL']]);
});

test('recalculating an older month keeps later payments on the debt and reports them for that month', async () => {
  type Voucher = [paid: number, action: string, transferDate: string];
  const run = async (vouchers: Voucher[], upToDate: string, settled = 0) => {
    let update: unknown[] | null = null;
    const connection = {
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('FROM receivable_settlement_item i')) {
          return [vouchers.map(([paid, action, transferDate], index) => ({
            id: index + 1, patient_type: 'OPD', vn: 'DEMO-VN', debtor_code: '1102050102.602', claimable_amount: 1000,
            paid_amount: paid, settle_action: action, transfer_date: transferDate,
          }))];
        }
        if (sql.includes('FROM ar_subledger_item')) {
          return [[{
            id: 7, visit_key: 'OPD:DEMO-VN', account_code: '1102050102.602', patient_type: 'OPD', vn: 'DEMO-VN',
            service_date: '2026-09-05', initial_debt: 1000, settled_amount: settled, adjusted_amount: 0, writeoff_amount: 0,
            over_amount: 0, status: settled >= 1000 ? 'SETTLED' : settled > 0 ? 'PARTIAL' : 'OPEN', auto_match_batch_id: null, notes: '',
          }]];
        }
        if (sql.includes('UPDATE ar_subledger_item')) { update = values; return [{}]; }
        throw new Error('unexpected fixture query');
      },
    };
    const later = await syncSubledgerSettlements(connection, upToDate);
    return { update: update as unknown[] | null, later: [...later] };
  };

  const paidInOctober: Voucher[] = [[1000, 'full', '2026-10-20']];
  assert.deepEqual(await run(paidInOctober, '2026-09-30', 1000), { update: null, later: [[7, 1000]] });
  assert.deepEqual(await run(paidInOctober, '2026-10-31', 1000), { update: null, later: [] });
  // A debt that an earlier version had reopened is closed again
  assert.deepEqual((await run(paidInOctober, '2026-09-30')).update?.slice(0, 7), [1000, 0, 0, 0, 0, 'SETTLED', '2026-10-20']);

  const installments: Voucher[] = [[300, 'partial', '2026-09-20'], [200, 'partial', '2026-10-20']];
  assert.deepEqual(await run(installments, '2026-09-30', 500), { update: null, later: [[7, 200]] });
  assert.deepEqual(await run([[300, 'partial', '2026-09-20'], [500, 'writeoff_diff', '2026-10-20']], '2026-09-30').then((x) => x.later), [[7, 700]]);
  // Only a debt with no active voucher at all is restored
  assert.deepEqual((await run([], '2026-09-30', 1000)).update, [0, 1000, 'OPEN', 7]);
});

test('syncSubledgerSettlements combines vouchers with recorded auto-matches and reopens the debt when the voucher is void', async () => {
  const run = async (paid: number | null, options: { recorded?: boolean; upToDate?: string } = {}) => {
    let update: unknown[] | null = null;
    const connection = {
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('FROM receivable_settlement_item i')) {
          return [paid === null ? [] : [{
            id: 1, patient_type: 'OPD', vn: 'DEMO-VN', debtor_code: '1102050102.602', claimable_amount: 1000,
            paid_amount: paid, settle_action: 'partial', transfer_date: '2026-10-20',
          }]];
        }
        if (sql.includes('FROM receivable_payment_usage')) {
          return [[{ subledger_id: 7, used_by_ref: 'AM-1', active_key: 'STM:T1', settled_amount: options.recorded === false ? null : 600, writeoff_amount: 0, over_amount: 0 }]];
        }
        if (sql.includes('FROM ar_subledger_item')) {
          return [[{
            id: 7, visit_key: 'OPD:DEMO-VN', account_code: '1102050102.602', patient_type: 'OPD', vn: 'DEMO-VN', hn: 'DEMO-HN',
            service_date: '2026-10-05', initial_debt: 1000, settled_amount: 1000, adjusted_amount: 0, writeoff_amount: 0,
            over_amount: 0, status: 'SETTLED', auto_match_batch_id: 'AM-1', notes: '[AutoMatch AM-1 STM D1]', last_settled_date: '2026-10-25',
          }]];
        }
        if (sql.includes('UPDATE ar_subledger_item')) { update = values; return [{}]; }
        throw new Error('unexpected fixture query');
      },
    };
    await syncSubledgerSettlements(connection, options.upToDate || '2099-12-31');
    return update as unknown[] | null;
  };
  assert.equal(await run(400), null, 'an active voucher changes nothing');
  assert.equal(await run(400, { upToDate: '2026-09-30' }), null, 'recalculating an older month changes nothing');
  assert.deepEqual((await run(null))?.slice(0, 7), [600, 0, 0, 0, 400, 'PARTIAL', '2026-10-25']);
  assert.equal(await run(null, { recorded: false }), null, 'older auto-matches without amounts are left alone');
});

test('trial balance credits only partial settlements by the paid amount', () => {
  const sql = SETTLEMENT_DEBTOR_CREDIT_SQL.replace(/\s+/g, ' ');
  assert.match(sql, /= 'partial' THEN COALESCE\(i\.paid_amount, 0\) ELSE COALESCE\(i\.claimable_amount, 0\)/);
});

test('ensurePeriodRow carries the prior closing balance into new and header-only periods', async () => {
  const ACCOUNT = '1102050101.401';
  type Period = { id: number; period_ym: string; status: string; lines: Map<string, number> };
  const harness = (periods: Period[]) => {
    const trace: string[] = [];
    const byId = (id: unknown) => periods.find((p) => p.id === Number(id))!;
    const connection = {
      async beginTransaction() { trace.push('begin'); },
      async commit() { trace.push('commit'); },
      async rollback() { trace.push('rollback'); },
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('INSERT INTO ar_trial_balance_period')) {
          let p = periods.find((x) => x.period_ym === values[0]);
          if (!p) periods.push((p = { id: periods.length + 1, period_ym: String(values[0]), status: 'OPEN', lines: new Map() }));
          return [{ insertId: p.id }];
        }
        if (sql.includes('INSERT INTO ar_trial_balance_line')) {
          byId(values[0]).lines.set(String(values[1]), Number(values[3]));
          return [{}];
        }
        if (sql.includes('SELECT 1 AS found')) return [byId(values[0]).lines.size ? [{ found: 1 }] : []];
        if (sql.includes('period_ym < ?')) {
          const prior = periods.filter((p) => p.period_ym < String(values[0]) && p.lines.size).sort((a, b) => b.period_ym.localeCompare(a.period_ym));
          return [prior.slice(0, 1)];
        }
        if (sql.includes('SELECT account_code, closing_balance')) {
          return [[...byId(values[0]).lines].map(([account_code, closing_balance]) => ({ account_code, closing_balance }))];
        }
        if (sql.includes('WHERE period_ym = ?')) return [periods.filter((p) => p.period_ym === values[0])];
        if (sql.includes('WHERE id = ?')) return [[byId(values[0])]];
        // ทะเบียนรายตัวและเอกสารประกอบ ว่างในเทสต์นี้
        if (/ar_subledger_item|receivable_|ar_trial_balance_manual_entry/.test(sql)) return [[]];
        throw new Error('unexpected fixture query');
      },
    };
    return { connection, trace };
  };
  const october = (): Period => ({ id: 1, period_ym: '2026-10', status: 'LOCKED', lines: new Map([[ACCOUNT, 1000]]) });

  const fresh = [october()];
  const a = harness(fresh);
  await ensurePeriodRow(a.connection, '2026-11', 'demo');
  assert.equal(fresh[1].lines.get(ACCOUNT), 1000);
  assert.deepEqual(a.trace, ['begin', 'commit']);
  await ensurePeriodRow(a.connection, '2026-11', 'demo');
  assert.equal(a.trace.length, 2, 'an existing period with balances is left alone');

  // A header-only month created earlier is filled, and is skipped as a source for later months
  const headerOnly = [october(), { id: 2, period_ym: '2026-11', status: 'OPEN', lines: new Map<string, number>() }];
  const b = harness(headerOnly);
  await ensurePeriodRow(b.connection, '2026-12', 'demo');
  assert.equal(headerOnly[2].lines.get(ACCOUNT), 1000);
  await ensurePeriodRow(b.connection, '2026-11', 'demo');
  assert.equal(headerOnly[1].lines.get(ACCOUNT), 1000);

  const locked = [october(), { id: 2, period_ym: '2026-11', status: 'LOCKED', lines: new Map<string, number>() }];
  const c = harness(locked);
  await ensurePeriodRow(c.connection, '2026-11', 'demo');
  assert.equal(locked[1].lines.size, 0, 'a locked period is never changed');
});
