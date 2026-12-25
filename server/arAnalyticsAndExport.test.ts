import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStandardArWorkbookExport,
  computeAgeDays,
  computeArAgingReport,
  computeCounterpartyStatement,
  type AnalyticsSubledgerRow,
} from './arAnalyticsAndExport.js';

const sampleRows: AnalyticsSubledgerRow[] = [
  {
    id: 1,
    visit_key: 'IMP:1:2026-09-15:R1',
    account_code: '1102050101.401',
    account_name: 'ลูกหนี้ค่ารักษา เบิกจ่ายตรง กรมบัญชีกลาง OP',
    patient_type: 'OPD',
    hn: '0000001',
    an: null,
    vn: null,
    cid: '1100100010001',
    patient_name: 'นายทดสอบ ก',
    service_date: '2026-09-15', // 15 days old as of 2026-09-30
    initial_debt: 1000,
    settled_amount: 0,
    adjusted_amount: 0,
    writeoff_amount: 0,
    remaining_balance: 1000,
    counterparty_name: null,
    doc_no: null,
    rep_no: 'REP-01',
    source_sheet: 'ภาครัฐ::OPขรก.',
    date_anomaly: null,
    notes: null,
  },
  {
    id: 2,
    visit_key: 'IMP:2:2026-05-01:R2',
    account_code: '1102050102.801',
    account_name: 'ลูกหนี้ค่ารักษา เบิกจ่ายตรง อปท. OP',
    patient_type: 'OPD',
    hn: '0000002',
    an: null,
    vn: null,
    cid: null,
    patient_name: 'นางทดสอบ ข',
    service_date: '2026-05-01', // 152 days old -> 91-180 bucket
    initial_debt: 2500,
    settled_amount: 500,
    adjusted_amount: 0,
    writeoff_amount: 0,
    remaining_balance: 2000,
    counterparty_name: null,
    doc_no: 'DOC-02',
    rep_no: null,
    source_sheet: 'ภายนอก::อปท.OP',
    date_anomaly: 'AUTO_FIXED',
    notes: null,
  },
  {
    id: 3,
    visit_key: 'IMP:3:2025-08-01:R3',
    account_code: '1102050101.203',
    account_name: 'ลูกหนี้ค่ารักษา OP UC นอก CUP ในจังหวัด',
    patient_type: 'OPD',
    hn: '0000003',
    an: null,
    vn: null,
    cid: null,
    patient_name: 'นายทดสอบ ค',
    service_date: '2025-08-01', // >365 days old
    initial_debt: 3500,
    settled_amount: 0,
    adjusted_amount: 0,
    writeoff_amount: 0,
    remaining_balance: 3500,
    counterparty_name: 'รพ.ตัวอย่าง ก',
    doc_no: 'DOC-03',
    rep_no: null,
    source_sheet: 'ระหว่างกัน::OP UCนอกCupในจังหวัด',
    date_anomaly: 'NEEDS_REVIEW',
    notes: null,
  },
  {
    id: 4,
    visit_key: 'IMP:4:2026-08-10:R4',
    account_code: '1102050101.203',
    account_name: 'ลูกหนี้ค่ารักษา OP UC นอก CUP ในจังหวัด',
    patient_type: 'OPD',
    hn: '0000004',
    an: null,
    vn: null,
    cid: null,
    patient_name: 'นางทดสอบ ง',
    service_date: '2026-08-10', // 51 days old -> 31-60 bucket
    initial_debt: 1200,
    settled_amount: 0,
    adjusted_amount: 0,
    writeoff_amount: 0,
    remaining_balance: 1200,
    counterparty_name: 'รพ.ตัวอย่าง ก',
    doc_no: 'DOC-04',
    rep_no: null,
    source_sheet: 'ระหว่างกัน::OP UCนอกCupในจังหวัด',
    date_anomaly: null,
    notes: null,
  },
];

test('computeAgeDays and computeArAgingReport bucket balances accurately across categories', () => {
  assert.equal(computeAgeDays('2026-09-15', '2026-09-30'), 15);
  assert.equal(computeAgeDays('2025-08-01', '2026-09-30'), 425);

  const report = computeArAgingReport(sampleRows, '2026-09-30');
  assert.equal(report.grand_total.item_count, 4);
  assert.equal(report.grand_total.b0_30, 1000);
  assert.equal(report.grand_total.b31_60, 1200);
  assert.equal(report.grand_total.b91_180, 2000);
  assert.equal(report.grand_total.b_over_365, 3500);
  assert.equal(report.grand_total.total, 7700);
  assert.equal(report.grand_total.date_auto_fixed_count, 1);
  assert.equal(report.grand_total.date_needs_review_count, 1);

  const onlyAnomalies = computeArAgingReport(sampleRows, '2026-09-30', { onlyDateAnomalies: true });
  assert.equal(onlyAnomalies.grand_total.item_count, 2);
  assert.equal(onlyAnomalies.grand_total.total, 5500);
});

test('computeCounterpartyStatement aggregates inter-hospital receivables by counterparty_name', () => {
  const stmt = computeCounterpartyStatement(sampleRows, '2026-09-30');
  assert.equal(stmt.total_counterparties, 1);
  assert.equal(stmt.total_items, 2);
  assert.equal(stmt.total_remaining, 4700);
  assert.equal(stmt.groups[0].counterparty_name, 'รพ.ตัวอย่าง ก');
  assert.equal(stmt.groups[0].b0_90, 1200);
  assert.equal(stmt.groups[0].b_over_180, 3500);
});

test('buildStandardArWorkbookExport preserves canonical Thai sheet structure for each category', () => {
  const gov = buildStandardArWorkbookExport({
    category: 'GOV',
    periodLabel: 'ประจำเดือนกันยายน 2569',
    hospitalName: 'โรงพยาบาลทดสอบ',
    items: sampleRows,
  });
  assert.equal(gov.fileName, 'ทะเบียนลูกหนี้ภาครัฐ.xlsx');
  assert.equal(gov.sheets.length, 11);
  assert.equal(gov.totalItems, 1);
  assert.equal(gov.totalRemaining, 1000);
  assert.ok(gov.sheets.some((s) => s.sheetName === 'ปกส.ไต'));

  const inter = buildStandardArWorkbookExport({
    category: 'INTER_HOSPITAL',
    periodLabel: 'ประจำเดือนกันยายน 2569',
    hospitalName: 'โรงพยาบาลทดสอบ',
    items: sampleRows,
  });
  assert.equal(inter.fileName, 'ทะเบียนลูกหนี้ระหว่างกัน.xlsx');
  assert.equal(inter.sheets.length, 3);
  assert.equal(inter.totalItems, 2);
  assert.equal(inter.totalRemaining, 4700);
});
