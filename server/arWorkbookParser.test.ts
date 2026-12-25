import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AR_SHEET_ACCOUNT_MAPPINGS,
  normalizeThaiExcelDate,
  parseArWorkbookSheets,
  resolveSheetAccountMapping,
} from './arWorkbookParser.js';

test('resolveSheetAccountMapping covers all 23 hospital AR sheets including ปกส.ไต', () => {
  const expected: Array<[string, string, 'OPD' | 'IPD']> = [
    ['OPขรก.', '1102050101.401', 'OPD'],
    ['IPขรก.', '1102050101.402', 'IPD'],
    ['IP-UC', '1102050101.202', 'IPD'],
    ['opบริการเฉพาะ', '1102050101.216.01', 'OPD'],
    ['กองทุนไต', '1102050101.216.02', 'OPD'],
    ['IPบริการเฉพาะ', '1102050101.217', 'IPD'],
    ['ปกส.OPเครือข่าย', '1102050101.301.01', 'OPD'],
    ['ปกส.IPเครือข่าย', '1102050101.302.01', 'IPD'],
    ['ปกส.กองทุนทดแทน', '1102050101.307.01', 'OPD'],
    ['ปกส.ทันตกรรม', '1102050101.307.02', 'OPD'],
    ['ปกส.ไต', '1102050101.307.03', 'OPD'],
    ['ชำระครบOP', '1102050102.106', 'OPD'],
    ['ชำระครบIP', '1102050102.107', 'IPD'],
    ['เบิกจ่ายตรงหน่วยงานอื่น', '1102050102.110', 'OPD'],
    ['พรบ.รถOP', '1102050102.602', 'OPD'],
    ['พรบ.รถIP', '1102050102.603', 'IPD'],
    ['อปท.OP', '1102050102.801', 'OPD'],
    ['อปท.IP', '1102050102.802', 'IPD'],
    ['กทม.OP', '1102050102.803', 'OPD'],
    ['กทม.IP', '1102050102.804', 'IPD'],
    ['OP UCนอกCupในจังหวัด', '1102050101.203', 'OPD'],
    ['ปกส.OPนอกเครือข่าย', '1102050101.303', 'OPD'],
    ['ปกส.IPนอกเครือข่าย', '1102050101.304', 'IPD'],
  ];

  assert.equal(AR_SHEET_ACCOUNT_MAPPINGS.length, 23);
  for (const [sheet, code, ptype] of expected) {
    const res = resolveSheetAccountMapping(sheet);
    assert.equal(res.accountCode, code, `sheet ${sheet}`);
    assert.equal(res.patientType, ptype, `patientType ${sheet}`);
  }

  // Override test
  const overridden = resolveSheetAccountMapping('ชีตกำหนดเอง', { ชีตกำหนดเอง: '1102050101.401' });
  assert.equal(overridden.accountCode, '1102050101.401');
});

test('normalizeThaiExcelDate recovers clean and corrupted Thai Excel years accurately', () => {
  const fb = '2026-09-01';

  // Clean AD & BE dates
  assert.deepEqual(normalizeThaiExcelDate('2026-09-15', fb), {
    date: '2026-09-15',
    anomaly: null,
    rawText: '2026-09-15',
  });
  assert.deepEqual(normalizeThaiExcelDate('15/09/2569', fb), {
    date: '2026-09-15',
    anomaly: null,
    rawText: '15/09/2569',
  });
  assert.deepEqual(normalizeThaiExcelDate('15/09/69', fb), {
    date: '2026-09-15',
    anomaly: null,
    rawText: '15/09/69',
  });

  // Corrupted 2-digit BE -> Excel 1969 / 2069 -> double-shifted 2512 / 2612 / 3469
  const r1969 = normalizeThaiExcelDate(new Date(1969, 8, 15), fb);
  assert.equal(r1969.date, '2026-09-15');
  assert.equal(r1969.anomaly, 'AUTO_FIXED');

  const r2069 = normalizeThaiExcelDate(new Date(2069, 8, 15), fb);
  assert.equal(r2069.date, '2026-09-15');
  assert.equal(r2069.anomaly, 'AUTO_FIXED');

  const r2512 = normalizeThaiExcelDate('15/09/2512', fb);
  assert.equal(r2512.date, '2026-09-15');
  assert.equal(r2512.anomaly, 'AUTO_FIXED');

  const r2612 = normalizeThaiExcelDate('15/09/2612', fb);
  assert.equal(r2612.date, '2026-09-15');
  assert.equal(r2612.anomaly, 'AUTO_FIXED');

  const r3469 = normalizeThaiExcelDate('15/09/3469', fb);
  assert.equal(r3469.date, '2026-09-15');
  assert.equal(r3469.anomaly, 'AUTO_FIXED');

  // Empty or garbage falls back with NEEDS_REVIEW
  const rBad = normalizeThaiExcelDate('ไม่ทราบวันที่', fb);
  assert.equal(rBad.date, fb);
  assert.equal(rBad.anomaly, 'NEEDS_REVIEW');
});

test('parseArWorkbookSheets handles multi-row headers, zero filtering, negative anomalies, counterparty, and batch sheets', () => {
  const result = parseArWorkbookSheets({
    fileName: 'synthetic_ar.xlsx',
    defaultDate: '2026-09-01',
    sheets: [
      {
        sheetName: 'OP UCนอกCupในจังหวัด',
        rows: [
          ['โรงพยาบาลทดสอบ จังหวัดทดสอบ'],
          ['ทะเบียนคุมลูกหนี้ค่ารักษาฯ สิทธิ UC OPD นอก CUP ในจังหวัด'],
          ['เดือนกันยายน 2569'],
          ['', '', '', '', '', '', '', '', '', '', '', 'OPD'],
          ['ว/ด/ป บันทีกบัญชี', 'เลขที่เอกสาร', 'วัน/เดือน/ปี', 'ชื่อ-สกุล', 'HN', 'ที่อยู่', 'ยอดยกมา', 'รับระหว่าง', 'รับชำระหนี้', 'ผลต่าง', 'คงเหลือ'],
          ['', '', 'ให้การรักษาฯ', '', '', '', '', 'เดือน', '', '', ''],
          ['01/09/2569', 'DOC-001', '15/08/2569', 'นายทดสอบ หนึ่ง', '0000001', 'รพ.ตัวอย่าง ก', 1500, 0, 0, 0, 1500],
          ['01/09/2569', 'DOC-002', '16/08/2569', 'นางทดสอบ สอง', '0000002', 'รพ.ตัวอย่าง ข', 800, 0, 800, 0, 0],
          ['01/09/2569', 'DOC-003', '17/08/2612', 'นายทดสอบ สาม', '0000003', 'รพ.ตัวอย่าง ค', 500, 0, 600, 0, -100],
          ['01/09/2569', 'DOC-004', '18/08/2612', 'นางทดสอบ สี่', '0000004', 'รพ.ตัวอย่าง ก', 2000, 0, 500, 0, 1500],
          ['รวมทั้งสิ้น', '', '', '', '', '', 4800, 0, 1900, 0, 2900],
        ],
      },
      {
        sheetName: 'ปกส.OPเครือข่าย',
        rows: [
          ['โรงพยาบาลทดสอบ'],
          ['ทะเบียนคุมลูกหนี้ค่ารักษาฯ สิทธิ ประกันสังคม เครือข่าย OPD'],
          ['ประจำเดือนกันยายน 2569'],
          ['ลำดับที่', 'วัน เดือน ปี', 'ชื่อ-สกุล', 'ยอดยกมา', 'จำนวนเงิน', 'ส่วนต่างจากการเรียกเก็บ', 'รับชำระหนี้', 'คงเหลือ'],
          ['', 'ที่รับบริการ', '', '', '', '', '', ''],
          [1, '01/09/2569', 'งวดเดือน ก.ย. 2569', 50000, 0, 0, 10000, 40000],
        ],
      },
      {
        sheetName: 'ปกส.ไต',
        rows: [
          ['โรงพยาบาลทดสอบ'],
          ['ทะเบียนคุมลูกหนี้ ปกส.ไต'],
          ['ว/ด/ป ที่บันทึก', 'ว/ด/ป ที่รับบริการ', 'HN', 'ชื่อ-สกุล', 'จำนวนเงินค่ารักษา', 'รับเข้าระหว่างเดือน', 'รับชำระหนี้', 'คงเหลือ'],
          ['01/09/2569', '05/09/2569', '0000099', 'นายทดสอบ ฟอกไต', 3000, 0, 0, 3000],
        ],
      },
    ],
  });

  assert.equal(result.totals.sheetCount, 3);
  assert.equal(result.totals.mappedSheetCount, 3);
  assert.equal(result.totals.unmappedSheetCount, 0);
  // 2 open in UCนอกCup + 1 open in ปกส.OPเครือข่าย + 1 open in ปกส.ไต = 4
  assert.equal(result.totals.openRowCount, 4);
  assert.equal(result.totals.skippedZeroCount, 1);
  assert.equal(result.totals.negativeRowCount, 1);
  assert.equal(result.totals.dateAutoFixedCount, 1);
  assert.equal(result.totals.totalRemainingAmount, 46000);

  const ucItems = result.items.filter((i) => i.account_code === '1102050101.203');
  assert.equal(ucItems.length, 2);
  assert.equal(ucItems[0].counterparty_name, 'รพ.ตัวอย่าง ก');
  assert.equal(ucItems[0].doc_no, 'DOC-001');
  assert.equal(ucItems[1].date_anomaly, 'AUTO_FIXED');
  assert.equal(ucItems[1].service_date, '2026-08-18');

  const sssBatch = result.items.find((i) => i.account_code === '1102050101.301.01');
  assert.ok(sssBatch);
  assert.equal(sssBatch.is_batch_item, true);
  assert.equal(sssBatch.remaining_balance, 40000);

  const sssKidney = result.items.find((i) => i.account_code === '1102050101.307.03');
  assert.ok(sssKidney);
  assert.equal(sssKidney.remaining_balance, 3000);

  assert.ok(result.anomalies.some((a) => a.type === 'NEGATIVE_BALANCE'));
  assert.ok(result.anomalies.some((a) => a.type === 'DATE_AUTO_FIXED'));
});
