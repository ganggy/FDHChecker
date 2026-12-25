import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAccountSummaryFromChangeItems,
  computeReceivablePeriodDiff,
  validateAdjustmentMemoPayload,
  type ReceivableSnapshotItem,
} from './receivableAdjustmentService.js';

const baseItem = (overrides: Partial<ReceivableSnapshotItem>): ReceivableSnapshotItem => ({
  visit_key: 'OPD:V001',
  patient_type: 'OPD',
  vn: 'V001',
  an: null,
  hn: 'HN001',
  cid: '1100100000001',
  patient_name: 'นาย ทดสอบ ระบบ',
  service_date: '2026-12-05',
  pttype: '89',
  pttype_name: 'UC ใน CUP',
  debtor_code: '1102050101.201',
  debtor_name: 'ลูกหนี้ค่ารักษา UC-OP ใน CUP',
  total_income: 1000,
  paid_amount: 0,
  net_debt: 1000,
  ...overrides,
});

test('computeReceivablePeriodDiff detects all 5 change types, excludes unchanged visits, and balances per-account summary', () => {
  const snapshot: ReceivableSnapshotItem[] = [
    // Unchanged
    baseItem({ visit_key: 'OPD:V_SAME', vn: 'V_SAME', net_debt: 500 }),
    // Right changed only (UC -> OFC)
    baseItem({
      visit_key: 'OPD:V_RIGHT',
      vn: 'V_RIGHT',
      pttype: '89',
      debtor_code: '1102050101.201',
      debtor_name: 'UC-OP',
      net_debt: 1200,
    }),
    // Amount changed only (1000 -> 1450)
    baseItem({
      visit_key: 'OPD:V_AMT',
      vn: 'V_AMT',
      pttype: '89',
      debtor_code: '1102050101.201',
      debtor_name: 'UC-OP',
      net_debt: 1000,
    }),
    // Both right and amount changed (UC 2000 -> RVP 2500)
    baseItem({
      visit_key: 'IPD:A_BOTH',
      patient_type: 'IPD',
      vn: 'V_B',
      an: 'A_BOTH',
      pttype: '89',
      debtor_code: '1102050101.202',
      debtor_name: 'UC-IP',
      net_debt: 2000,
    }),
    // Removed / zeroed out
    baseItem({
      visit_key: 'OPD:V_REM',
      vn: 'V_REM',
      pttype: '36',
      debtor_code: '1102050102.602',
      debtor_name: 'พรบ.รถ OP',
      net_debt: 800,
    }),
  ];

  const current: ReceivableSnapshotItem[] = [
    baseItem({ visit_key: 'OPD:V_SAME', vn: 'V_SAME', net_debt: 500 }),
    baseItem({
      visit_key: 'OPD:V_RIGHT',
      vn: 'V_RIGHT',
      pttype: 'OFC',
      pttype_name: 'จ่ายตรงกรมบัญชีกลาง',
      debtor_code: '1102050101.401',
      debtor_name: 'OFC-OP',
      net_debt: 1200,
    }),
    baseItem({
      visit_key: 'OPD:V_AMT',
      vn: 'V_AMT',
      pttype: '89',
      debtor_code: '1102050101.201',
      debtor_name: 'UC-OP',
      net_debt: 1450,
    }),
    baseItem({
      visit_key: 'IPD:A_BOTH',
      patient_type: 'IPD',
      vn: 'V_B',
      an: 'A_BOTH',
      pttype: '36',
      pttype_name: 'พรบ.รถ',
      debtor_code: '1102050102.603',
      debtor_name: 'พรบ.รถ IP',
      net_debt: 2500,
    }),
    // Late addition
    baseItem({
      visit_key: 'OPD:V_LATE',
      vn: 'V_LATE',
      pttype: '89',
      debtor_code: '1102050101.201',
      debtor_name: 'UC-OP',
      net_debt: 600,
    }),
  ];

  const diff = computeReceivablePeriodDiff(snapshot, current);
  assert.equal(diff.changes.length, 5);
  assert.equal(diff.changes.find((c) => c.visit_key === 'OPD:V_SAME'), undefined);
  assert.equal(diff.changes.find((c) => c.visit_key === 'OPD:V_RIGHT')?.change_type, 'RIGHT_CHANGE');
  assert.equal(diff.changes.find((c) => c.visit_key === 'OPD:V_AMT')?.change_type, 'AMOUNT_CHANGE');
  assert.equal(diff.changes.find((c) => c.visit_key === 'IPD:A_BOTH')?.change_type, 'BOTH_CHANGE');
  assert.equal(diff.changes.find((c) => c.visit_key === 'OPD:V_REM')?.change_type, 'REMOVED');
  assert.equal(diff.changes.find((c) => c.visit_key === 'OPD:V_LATE')?.change_type, 'LATE_ADD');

  // Verify accounting balance: sum of net_change across all accounts === total_new_debt - total_old_debt
  const sumNetChange = diff.accountSummary.reduce((acc, a) => acc + a.net_change, 0);
  assert.equal(Math.round(sumNetChange * 100) / 100, diff.totals.net_diff_amount);
  assert.equal(diff.totals.total_old_debt, 5000);
  assert.equal(diff.totals.total_new_debt, 5750);
  assert.equal(diff.totals.net_diff_amount, 750);

  // Confirm buildAccountSummaryFromChangeItems matches computeReceivablePeriodDiff output
  const rebuilt = buildAccountSummaryFromChangeItems(diff.changes);
  assert.deepEqual(rebuilt.accountSummary, diff.accountSummary);
  assert.deepEqual(rebuilt.totals, diff.totals);
});

test('validateAdjustmentMemoPayload enforces required memo fields and items', () => {
  assert.throws(
    () =>
      validateAdjustmentMemoPayload({
        memo_date: '',
        subject: 'ขอเปลี่ยนสิทธิ์',
        to_recipient: 'งานบัญชี',
        department_name: 'งานประกัน',
        items: [],
      }),
    /วันที่/
  );

  assert.throws(
    () =>
      validateAdjustmentMemoPayload({
        memo_date: '2026-12-21',
        subject: 'ขอเปลี่ยนสิทธิ์',
        to_recipient: 'งานบัญชี',
        department_name: 'งานประกัน',
        items: [],
      }),
    /อย่างน้อย 1 รายการ/
  );

  const valid = validateAdjustmentMemoPayload({
    memo_date: '2026-12-21',
    subject: 'ขอเปลี่ยนแปลงลูกหนี้สิทธิ์งวดที่ 1 ธ.ค. 2569',
    to_recipient: 'หัวหน้างานการเงินและบัญชี',
    department_name: 'งานประกันสุขภาพ',
    items: [
      {
        visit_key: 'OPD:V1',
        patient_type: 'OPD',
        vn: 'V1',
        an: null,
        hn: 'HN1',
        cid: null,
        patient_name: 'นาย ทดสอบ',
        service_date: '2026-12-02',
        change_type: 'RIGHT_CHANGE',
        old_pttype: '89',
        old_pttype_name: 'UC',
        old_debtor_code: '1102050101.201',
        old_debtor_name: 'UC-OP',
        old_total_income: 500,
        old_paid_amount: 0,
        old_net_debt: 500,
        new_pttype: '36',
        new_pttype_name: 'พรบ.',
        new_debtor_code: '1102050102.602',
        new_debtor_name: 'พรบ. OP',
        new_total_income: 500,
        new_paid_amount: 0,
        new_net_debt: 500,
        diff_amount: 0,
      },
    ],
  });
  assert.equal(valid.items.length, 1);
  assert.equal(valid.items[0].diff_amount, 0);
});
