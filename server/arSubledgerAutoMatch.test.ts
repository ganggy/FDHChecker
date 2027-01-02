import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countItemsAwaitingPayment,
  matchSubledgerWithPayments,
  normalizeHnKey,
  resolveRepPaidAmount,
  resolveStatementPaidAmount,
  type AutoMatchSubledgerInput,
  type PaymentMatchCandidate,
} from './arSubledgerAutoMatch.js';

test('normalizeHnKey strips leading zeros and ignores batch placeholders', () => {
  assert.equal(normalizeHnKey('0001234'), '1234');
  assert.equal(normalizeHnKey(' 0055 '), '55');
  assert.equal(normalizeHnKey('BATCH-5'), '');
  assert.equal(normalizeHnKey('-'), '');
});

test('matchSubledgerWithPayments prioritizes AN, STM over REP, and computes over/under amounts', () => {
  const items: AutoMatchSubledgerInput[] = [
    {
      id: 1,
      visit_key: 'IPD:699900034',
      account_code: '1102050101.202',
      account_name: 'ลูกหนี้ค่ารักษา UC IP',
      patient_type: 'IPD',
      hn: '0001001',
      an: '699900034',
      vn: null,
      cid: '1100100010001',
      patient_name: 'นายทดสอบ เอ',
      service_date: '2026-08-10',
      rep_no: null,
      initial_debt: 12000,
      settled_amount: 0,
      adjusted_amount: 0,
      remaining_balance: 12000,
    },
    {
      id: 2,
      visit_key: 'IMP:0002002:2026-08-15:R2',
      account_code: '1102050101.401',
      account_name: 'ลูกหนี้ค่ารักษา เบิกจ่ายตรง กรมบัญชีกลาง OP',
      patient_type: 'OPD',
      hn: '0002002',
      an: null,
      vn: null,
      cid: '1100200020002',
      patient_name: 'นางทดสอบ บี',
      service_date: '2026-08-15',
      rep_no: null,
      initial_debt: 1500,
      settled_amount: 0,
      adjusted_amount: 0,
      remaining_balance: 1500,
    },
    {
      id: 3,
      visit_key: 'IMP:0003003:2026-08-20:R3',
      account_code: '1102050101.401',
      account_name: 'ลูกหนี้ค่ารักษา เบิกจ่ายตรง กรมบัญชีกลาง OP',
      patient_type: 'OPD',
      hn: '0003003',
      an: null,
      vn: null,
      cid: '1100300030003',
      patient_name: 'นายทดสอบ ซี',
      service_date: '2026-08-20',
      rep_no: null,
      initial_debt: 900,
      settled_amount: 0,
      adjusted_amount: 0,
      remaining_balance: 900,
    },
  ];

  const candidates: PaymentMatchCandidate[] = [
    // Both REP and STM for item 1 -> STM should win
    {
      source: 'REP',
      source_id: 10,
      ref_no: 'REP-6908-01',
      hn: '1001',
      an: '699900034',
      vn: null,
      cid: '1100100010001',
      service_date: '2026-08-10',
      paid_amount: 13500,
      transfer_date: '2026-09-05',
      filename: 'rep_uc_ip.xls',
    },
    {
      source: 'STM',
      source_id: 20,
      ref_no: 'STM-6909-01',
      hn: '1001',
      an: '699900034',
      vn: null,
      cid: '1100100010001',
      service_date: '2026-08-10',
      paid_amount: 13500,
      transfer_date: '2026-09-10',
      filename: 'stm_uc_ip.xls',
    },
    // Underpayment match by HN + exact date for item 2
    {
      source: 'STM',
      source_id: 21,
      ref_no: 'STM-6909-02',
      hn: '2002',
      an: null,
      vn: null,
      cid: null,
      service_date: '2026-08-15',
      paid_amount: 1200,
      transfer_date: '2026-09-12',
      filename: 'stm_ofc_op.xls',
    },
    // CID + ±1 day match for item 3
    {
      source: 'REP',
      source_id: 11,
      ref_no: 'REP-6909-03',
      hn: '9999999',
      an: null,
      vn: null,
      cid: '1100300030003',
      service_date: '2026-08-21',
      paid_amount: 900,
      transfer_date: '2026-09-14',
      filename: 'rep_ofc_op.xls',
    },
  ];

  const summary = matchSubledgerWithPayments(items, candidates);
  assert.equal(summary.total_open_items, 3);
  assert.equal(summary.matched_count, 3);
  assert.equal(summary.unmatched_count, 0);
  assert.equal(summary.high_confidence_count, 2);
  assert.equal(summary.medium_confidence_count, 1);

  const p1 = summary.proposals.find((p) => p.subledger_id === 1)!;
  assert.equal(p1.source, 'STM');
  assert.equal(p1.match_rule, 'EXACT_AN');
  assert.equal(p1.settled_to_apply, 12000);
  assert.equal(p1.over_amount, 1500);
  assert.equal(p1.under_amount, 0);

  const p2 = summary.proposals.find((p) => p.subledger_id === 2)!;
  assert.equal(p2.match_rule, 'HN_DATE');
  assert.equal(p2.confidence, 'HIGH');
  assert.equal(p2.settled_to_apply, 1200);
  assert.equal(p2.under_amount, 300);

  const p3 = summary.proposals.find((p) => p.subledger_id === 3)!;
  assert.equal(p3.match_rule, 'CID_DATE');
  assert.equal(p3.confidence, 'MEDIUM');
  assert.equal(p3.date_diff_days, 1);
});

test('auto-match uses only known payments and never the billed amount', () => {
  const billedOnly = { paid_amount: null, amount: 1000 };
  assert.equal(resolveStatementPaidAmount(billedOnly), null);
  assert.equal(resolveStatementPaidAmount({ ...billedOnly, paid_amount: 0 }), 0);
  assert.equal(resolveStatementPaidAmount({ ...billedOnly, paid_amount: '0.01' }), 0.01);
  assert.equal(resolveRepPaidAmount({ compensated: null, nhso: null }), null);
  assert.equal(resolveRepPaidAmount({ compensated: null, nhso: '500.00' }), 500);
  assert.equal(resolveRepPaidAmount({ compensated: '0.00', nhso: '500.00' }), 0);
  assert.equal(resolveRepPaidAmount({ compensated: '450.50', nhso: '500.00' }), 450.5);
});

test('countItemsAwaitingPayment reports open items whose document has no payment', () => {
  const item = (id: number, an: string): AutoMatchSubledgerInput => ({
    id, visit_key: `IPD:${an}`, account_code: '1102050101.202', account_name: 'DEMO', patient_type: 'IPD',
    hn: `DEMO-${id}`, an, vn: null, cid: null, patient_name: 'DEMO', service_date: '2026-10-05', rep_no: null,
    initial_debt: 1000, settled_amount: 0, adjusted_amount: 0, remaining_balance: 1000,
  });
  const doc = (source_id: number, an: string, paid_amount: number): PaymentMatchCandidate => ({
    source: 'STM', source_id, ref_no: 'DEMO', hn: null, an, vn: null, cid: null, service_date: '2026-10-05',
    paid_amount, transfer_date: '2026-10-20', filename: 'demo.xls',
  });
  const items = [item(1, 'AN1'), item(2, 'AN2'), item(3, 'AN3')];
  const summary = matchSubledgerWithPayments(items, [doc(1, 'AN1', 800)]);
  // AN1 already has a real payment, AN2 has an unpaid document, AN3 has none
  assert.equal(countItemsAwaitingPayment(items, summary.proposals, [doc(2, 'AN1', 0), doc(3, 'AN2', 0)]), 1);
});

test('one payment shown by two documents is proposed for only one debt', () => {
  const item = (id: number) => ({
    id, visit_key: `OPD:V${id}`, account_code: 'DEMO', account_name: 'DEMO', patient_type: 'OPD' as const, hn: '1', an: null, vn: null,
    cid: null, patient_name: 'DEMO', service_date: '2026-10-05', rep_no: null, initial_debt: 500, settled_amount: 0, adjusted_amount: 0, remaining_balance: 500,
  });
  const candidate = (source_id: number, payment_key: string) => ({
    source: 'STM' as const, source_id, payment_key, ref_no: `DOC-${source_id}`, hn: '1', an: null, vn: null, cid: null,
    service_date: '2026-10-05', paid_amount: 500, transfer_date: '2026-10-20', filename: 'demo',
  });
  assert.equal(matchSubledgerWithPayments([item(1), item(2)], [candidate(1, 'STM:T1'), candidate(2, 'STM:T1')]).matched_count, 1);
  assert.equal(matchSubledgerWithPayments([item(1), item(2)], [candidate(1, 'STM:T1'), candidate(2, 'STM:T2')]).matched_count, 2);
});
