import assert from 'node:assert/strict';
import test from 'node:test';
import { detectRepstmImportType } from '../src/utils/repstmImportClassification.js';
import * as XLSX from 'xlsx';
import { parseWorksheetRows } from '../src/utils/repstmWorksheetParsing.js';
import { parseFlexibleDateTime } from './utils/dataNormalization.js';
import { importStatementDataRows } from './repositories/receivables.repository.js';
import type { HospitalConnection } from './hospitalDatabase.js';

test('classifies the NHSO eclaim workbook from the reported case as REP even with an Invoice column', () => {
  const type = detectRepstmImportType(
    'eclaim_11101_IP_25681125_172120951.xls',
    ['TRAN_ID', 'HN', 'AN', 'Invoice No.', 'ชดเชยสุทธิ'],
    [{ TRAN_ID: '720706973', HN: '000090053', AN: '680004970', 'Invoice No.': '', ชดเชยสุทธิ: 50 }],
  );
  assert.equal(type, 'REP');
});

test('classifies Rep_eclaim supplementary workbook names as REP', () => {
  assert.equal(detectRepstmImportType('Rep_eclaim_11101_IP_25681125.xls [Data Drug]', ['TRAN_ID'], []), 'REP');
});

test('keeps actual invoice and statement filenames in their declared types', () => {
  assert.equal(detectRepstmImportType('INV_11101_202511.xls', ['Invoice No.'], [{ 'Invoice No.': 'INV-1' }]), 'INV');
  assert.equal(detectRepstmImportType('STM_11101_IPUCS256811_01.xls', ['HOSPCODE', 'PERIOD'], []), 'STM');
  assert.equal(
    detectRepstmImportType(
      '202604/STM/STM_11101_UCS_11101_OPUCS256804_01_OP.xls',
      ['REP', 'TRAN_ID', 'HN', 'PID', 'ชื่อ - สกุล', 'วันเข้ารักษา', 'ชดเชยสุทธิ'],
      [{ REP: '680400001', TRAN_ID: '12345', HN: '000000001', ชดเชยสุทธิ: 100 }],
    ),
    'STM',
  );
  assert.equal(
    detectRepstmImportType(
      'STM_11101_UCS_11101_OPUCS256908_02_OP.xls',
      ['REP', 'TRAN_ID', 'HN', 'PID', 'ชื่อ - สกุล', 'วันเข้ารักษา', 'ชดเชยสุทธิ'],
      [{ REP: '690800001', TRAN_ID: '12345', HN: '000000001', ชดเชยสุทธิ: 100 }],
    ),
    'STM',
  );
});

test('does not treat a generic empty Invoice column as INV', () => {
  assert.equal(detectRepstmImportType('download.xls', ['Invoice No.', 'TRAN_ID'], [{ 'Invoice No.': '', TRAN_ID: '1' }]), null);
});

test('keeps an eclaim workbook as REP whatever its payment mode says', () => {
  const type = detectRepstmImportType(
    'eclaim_11101_IP_25681002_181034841.xls',
    ['REP No.', 'TRAN_ID', 'HN', 'AN', 'ชดเชยสุทธิ', 'รูปแบบการจ่าย'],
    [{ 'REP No.': '681000011', TRAN_ID: '697645180', 'ชดเชยสุทธิ': 2695.38, 'รูปแบบการจ่าย': 'จ่ายตามรอบ STM' }],
  );
  assert.equal(type, 'REP');
});

test('keeps an eclaim workbook from an invoice folder as REP', () => {
  const type = detectRepstmImportType(
    'D:/invoice/eclaim_11101_IPLGO_25691003_142811495.xls',
    ['REP', 'TRAN_ID', 'HN', 'AN', 'ชดเชยสุทธิ', 'INVOICE NO'],
    [{ REP: '691000018', TRAN_ID: '827200197', 'ชดเชยสุทธิ': 2533.07 }],
  );
  assert.equal(type, 'REP');
});

test('still treats a payment-mode workbook that is not an eclaim response as STM', () => {
  assert.equal(detectRepstmImportType('payment.xls', ['TRAN_ID', 'รูปแบบการจ่าย'], [{ TRAN_ID: '1', 'รูปแบบการจ่าย': 'จ่ายรายวัน' }]), 'STM');
});

test('dialysis payment files are detected as STM and retain every visit row', () => {
  const dckdName = 'DCKD6931080031_11101_29 ก.ย. 2569.xlsx';
  const lgoName = 'LGO-HD69-M10_11101_29 ก.ย. 2569.xlsx';
  const preface = [
    ['รายงานสรุป'], ['วันที่จัดพิมพ์รายงาน :'],
    ['รหัสหน่วยบริการ :', '11101'], ['ชื่อหน่วยบริการ :', 'โรงพยาบาลตัวอย่าง'],
    ['งวด :'], ['รหัสผังบัญชี :'],
  ];
  const dckdSheet = XLSX.utils.aoa_to_sheet([
    ...preface,
    ['ลำดับที่', 'Rep No. (งวด)', 'Trans Id', 'HN', 'เลขบัตรประชาชน (PID)', 'ชื่อ-สกุล', 'วันที่เข้ารับบริการ', 'Item_code( SubFund )', 'HCode', 'จำนวนเงินที่ขอเบิก', 'จ่ายชดเชยสุทธิ'],
    [1, 'DCKD-TEST', 'transaction-1', '', '0000000000001', 'ผู้ป่วยสมมติ', '01/09/2569', 'HD', '11101', 1500, 1500],
  ]);
  const lgoSheet = XLSX.utils.aoa_to_sheet([
    ...preface,
    ['ลำดับที่', 'งวด', 'HN', 'เลขบัตรประชาชน', 'ชื่อ-นามสกุล', 'ประเภทผู้ป่วย', 'วันที่ฟอกเลือดด้วยเครื่องไตเทียม', 'จ่ายชดเชยสุทธิ', 'หมายเหตุ'],
    [1, 'LGO-HD69-M10', '', '0000000000002', 'ผู้ป่วยสมมติ', 'ผู้ป่วยนอก', '02/09/2569', 1500, ''],
    [2, 'LGO-HD69-M10', '', '0000000000002', 'ผู้ป่วยสมมติ', 'ผู้ป่วยนอก', '04/09/2569', 1500, ''],
  ]);
  for (const [name, sheet, count] of [[dckdName, dckdSheet, 1], [lgoName, lgoSheet, 2]] as const) {
    const parsed = parseWorksheetRows(sheet, 'STM');
    assert.equal(parsed.rows.length, count);
    assert.equal(detectRepstmImportType(name, parsed.headers, parsed.rows), 'STM');
    assert.equal(parsed.rows[0].HCode, '11101');
    assert.ok(parsed.headers.includes('HCode'));
  }
  assert.equal(parseFlexibleDateTime('02/09/2569'), '2026-09-02 00:00:00');
});

test('outpatient STM TRAN_ID is not imported as AN or classified as IP', async () => {
  const inserted: unknown[][] = [];
  const repConnection = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes('INSERT INTO repstm_statement_data')) inserted.push(values || []);
    return [[]];
  } } as unknown as HospitalConnection;
  const hosConnection = { query: async (sql: string) => {
    assert.ok(!sql.includes('FROM ipt'));
    return [sql.includes('FROM ovst') ? [{ visit_code: 'DEMO-V', hn: 'DEMO-H' }] : []];
  } } as unknown as HospitalConnection;
  await importStatementDataRows(repConnection, hosConnection, 1, { dataType: 'STM',
    sourceFilename: 'STM_DEMO_OPUCS202608_02.xls', rows: [{ TRAN_ID: 'DEMO-T', HN: 'DEMO-H',
      วันเข้ารักษา: '07/08/2026 10:15:00', MAININSCL: 'UCS', PROJCODE: 'WALKIN', เรียกเก็บ: '400', พึงรับ: '0' }] });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0][4], 'DEMO-T');
  assert.equal(inserted[0][7], 'DEMO-V');
  assert.equal(inserted[0][8], null);
  assert.equal(inserted[0][12], 'OP');
});

test('dialysis STM import maps claimed and paid amounts and keeps separate sessions', async () => {
  const inserted: unknown[][] = [];
  const repConnection = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('INSERT INTO repstm_statement_data')) inserted.push(values || []);
      return [[]];
    },
  } as unknown as HospitalConnection;
  const hosConnection = { query: async () => [[]] } as unknown as HospitalConnection;

  await importStatementDataRows(repConnection, hosConnection, 1, {
    dataType: 'STM',
    sourceFilename: 'DCKD6931080031_11101_29 ก.ย. 2569.xlsx',
    rows: [{
      'Rep No. (งวด)': 'DCKD-TEST', 'Trans Id': 'synthetic-transaction',
      HCode: '11101', 'เลขบัตรประชาชน (PID)': '0000000000001',
      'ชื่อ-สกุล': 'ผู้ป่วยสมมติ', 'วันที่เข้ารับบริการ': '01/09/2569',
      'จำนวนเงินที่ขอเบิก': '1600', 'จ่ายชดเชยสุทธิ': '1500',
    }],
  });
  assert.equal(inserted[0][1], 'STM');
  assert.equal(inserted[0][3], 'DCKD-TEST');
  assert.equal(inserted[0][5], '11101');
  assert.equal(inserted[0][13], '2026-09-01 00:00:00');
  assert.equal(inserted[0][19], 1600);
  assert.equal(inserted[0][20], 1500);

  inserted.length = 0;
  await importStatementDataRows(repConnection, hosConnection, 2, {
    dataType: 'STM',
    sourceFilename: 'LGO-HD69-M10_11101_29 ก.ย. 2569.xlsx',
    rows: ['02/09/2569', '04/09/2569'].map((date, index) => ({
      'ลำดับที่': String(index + 1), งวด: 'LGO-HD69-M10', HCode: '11101',
      'เลขบัตรประชาชน': '0000000000002', 'ชื่อ-นามสกุล': 'ผู้ป่วยสมมติ',
      'ประเภทผู้ป่วย': 'ผู้ป่วยนอก', 'วันที่ฟอกเลือดด้วยเครื่องไตเทียม': date,
      'จ่ายชดเชยสุทธิ': '1500',
    })),
  });
  assert.equal(inserted.length, 2);
  assert.notEqual(inserted[0][2], inserted[1][2]);
  assert.equal(inserted[0][3], 'LGO-HD69-M10');
  assert.equal(inserted[0][13], '2026-09-02 00:00:00');
  assert.equal(inserted[0][15], 'LGO');
  assert.equal(inserted[0][19], 1500);
  assert.equal(inserted[0][20], 1500);
});

test('Finance Report OPLGO Detail sheet parses 2-row headers, keeps 0-baht visits, drops footer, and imports as STM', async () => {
  const oplgoDetailSheet = XLSX.utils.aoa_to_sheet([
    ['รายงานสรุปการเบิกจ่ายค่ารักษาพยาบาล (อปท.)'],
    ['หน่วยบริการ 11101'],
    ['REP', 'ลำดับที่', 'TRAN_ID', 'HN', 'PID', 'ชื่อ - สกุล', 'ประเภทผู้ป่วย', 'วันเข้ารักษา', 'สิทธิหลัก', 'เรียกเก็บ', 'ชดเชยสุทธิ', 'Error Code'],
    ['', '', '', '', '', '', '', '', '', 'ค่ารักษา', 'ค่ารักษา', ''],
    ['691100217', '1', '840001001', '000011101', '0000000000011', 'ผู้ป่วยทดสอบ หนึ่ง', 'ผู้ป่วยนอก', '01/11/2569 09:00', 'LGO', '1,250.50', '1,000.00', ''],
    ['691100217', '2', '840001002', '000011102', '0000000000012', 'ผู้ป่วยทดสอบ สอง', 'ผู้ป่วยนอก', '02/11/2569 10:15', 'LGO', '500.00', '0.00', 'C01'],
    ['รวม', '', '', '', '', '', '', '', '', '1,750.50', '1,000.00', ''],
  ]);

  const parsed = parseWorksheetRows(oplgoDetailSheet, 'STM');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].TRAN_ID, '840001001');
  assert.equal(parsed.rows[1].TRAN_ID, '840001002');

  const inserted: unknown[][] = [];
  const repConnection = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('INSERT INTO repstm_statement_data')) inserted.push(values || []);
      return [[]];
    },
  } as unknown as HospitalConnection;
  const hosConnection = { query: async () => [[]] } as unknown as HospitalConnection;

  await importStatementDataRows(repConnection, hosConnection, 99, {
    dataType: 'STM',
    sourceFilename: 'eclaim_11101_OPLGO_25691124_134446900.xls',
    rows: parsed.rows,
  });

  assert.equal(inserted.length, 2);
  assert.equal(inserted[0][1], 'STM');
  assert.equal(inserted[0][3], '691100217');
  assert.equal(inserted[0][15], 'LGO');
  assert.equal(inserted[0][19], 1000);
  assert.equal(inserted[0][20], 1000);
  assert.equal(inserted[0][21], 1250.5);
  assert.equal(inserted[1][3], '691100217');
  assert.equal(inserted[1][15], 'LGO');
  assert.equal(inserted[1][19], 0);
  assert.equal(inserted[1][20], 0);
  assert.equal(inserted[1][21], 500);
});

test('e-Budget STM Individual workbook parses data rows, excludes summary row, and classifies as STM', async () => {
  const ebudgetSheet = XLSX.utils.aoa_to_sheet([
    ['รายงาน :', 'รายงานสรุปการขอเบิกชดเชยค่าการรักษาผู้ป่วยของหน่วยบริการ'],
    ['วันที่จัดพิมพ์รายงาน :', '25/11/2026 เวลา 14:57'],
    ['รหัสหน่วยบริการ :', '11101'],
    ['ชื่อหน่วยบริการ :', 'โรงพยาบาลตัวอย่าง'],
    ['งวด :', '6710_OP_01(D1)'],
    ['รหัสผังบัญชี สป.สธ. :', '1102050101.307'],
    ['ลำดับที่', 'วันที่โอน', 'HN', 'AN', 'ประเภท', 'เลขบัตรประชาชน', 'ชื่อ-สกุล', 'วันที่เข้ารับบริการ', 'จ่ายชดเชยสุทธิ', 'REP_NO', 'กองทุนหลัก', 'กองทุนย่อย (Sub Fund)', 'Hcode'],
    [1, '2026-07-10 00:00:00', '000000001', '', 'ผู้ป่วยนอก', '0000000000001', 'ผู้ป่วยสมมติ หนึ่ง', '11/10/2024', '63.00', '671000069', 'HC16', 'WALKIN_DRUG_OTHER-D1', '11101'],
    [2, '2026-07-10 00:00:00', '000000002', '680000001', 'ผู้ป่วยใน', '0000000000002', 'ผู้ป่วยสมมติ สอง', '05/02/2025', '3,939.84', '680200107', 'IP02', 'IPINRGC-D1', '11101'],
    ['รวม', '', '', '', '', '', '', '', '4,002.84', '', '', '', ''],
  ]);

  // Sheet name "Individual" passes hintType = 'REP' from detectTypeFromSheetName
  const parsed = parseWorksheetRows(ebudgetSheet, 'REP');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].statement_no, '6710_OP_01(D1)');
  assert.equal(parsed.rows[0]['STM No.'], '6710_OP_01(D1)');
  assert.equal(parsed.rows[0]['รหัสผังบัญชี สป.สธ.'], '1102050101.307');
  assert.equal(
    detectRepstmImportType('6710_OP_01(D1)_11101_25 พ.ย. 2569.xlsx', parsed.headers, parsed.rows),
    'STM',
  );

  const inserted: unknown[][] = [];
  const repConnection = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('INSERT INTO repstm_statement_data')) inserted.push(values || []);
      return [[]];
    },
  } as unknown as HospitalConnection;
  const hosConnection = { query: async () => [[]] } as unknown as HospitalConnection;

  await importStatementDataRows(repConnection, hosConnection, 100, {
    dataType: 'STM',
    sourceFilename: '6710_OP_01(D1)_11101_25 พ.ย. 2569.xlsx',
    rows: parsed.rows,
  });

  assert.equal(inserted.length, 2);
  assert.equal(inserted[0][1], 'STM');
  assert.equal(inserted[0][3], '6710_OP_01(D1)');
  assert.equal(inserted[0][19], 63);
  assert.equal(inserted[1][19], 3939.84);

  // DMIS e-Budget STM variant (e.g., DCMH*/DDOW* with "Rep No. (งวด)" and "Trans Id")
  const dmisSheet = XLSX.utils.aoa_to_sheet([
    ['รายงาน :', 'รายงานสรุปการขอเบิกชดเชยค่าการรักษาผู้ป่วยของหน่วยบริการ'],
    ['วันที่จัดพิมพ์รายงาน :', '25/11/2026 เวลา 15:00'],
    ['รหัสหน่วยบริการ :', '11101'],
    ['ชื่อหน่วยบริการ :', 'โรงพยาบาลตัวอย่าง'],
    ['งวด :', 'DCMH6903080003'],
    ['รหัสผังบัญชี สป.สธ. :', '1102050101.307'],
    ['ลำดับที่', 'Rep No. (งวด)', 'Trans Id', 'HN', 'AN', 'เลขบัตรประชาชน (VCTID,NAPNumber,PID)', 'ชื่อ-สกุล', 'สิทธิ์การรักษาพยาบาล', 'วันที่เข้ารับบริการ', 'HCode', 'จำนวนเงินที่ขอเบิก', 'จ่ายชดเชยสุทธิ'],
    [1, 'DCMH6903080003', 'T-9001', '000000003', '', '0000000000003', 'ผู้ป่วยสมมติ สาม', 'UCS', '15/08/2569', '11101', '500.00', '500.00'],
    ['รวม', '', '', '', '', '', '', '', '', '', '500.00', '500.00'],
  ]);
  const parsedDmis = parseWorksheetRows(dmisSheet, 'REP');
  assert.equal(parsedDmis.rows.length, 1);
  assert.equal(
    detectRepstmImportType('DCMH6903080003_11101_25 พ.ย. 2569.xlsx', parsedDmis.headers, parsedDmis.rows),
    'STM',
  );
});
