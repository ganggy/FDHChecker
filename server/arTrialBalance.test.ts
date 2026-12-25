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
  parseOpeningControlImportRows,
  parseOpeningSubledgerImportRows,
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
      credit_settlement: 800,
      credit_adjustment: 0,
      credit_manual: 0,
      credit_capitation: 0,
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
