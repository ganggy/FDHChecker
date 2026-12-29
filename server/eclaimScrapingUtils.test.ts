import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAllowedNhsoUrl,
  buildTypedFilenameCacheKey,
  getFilenameStemAliases,
  inferDetectedTypeFromFilename,
  inferFundFromBenefitLabel,
  inferFundFromFilenameOrRow,
  isConcreteEclaimFilename,
  isIncompleteEclaimRowStatus,
  resolveFinanceReportImportType,
  scoreEclaimDownloadLink,
  selectKnownImportedBatches,
  validateDownloadedRepstmBuffer,
} from './eclaimScrapingUtils.js';

test('getFilenameStemAliases matches STM_ prefix and (1) duplicate variants', () => {
  const dbAliases = getFilenameStemAliases('STM_11101_OP202605_01.xls');
  assert.ok(dbAliases.includes('stm_11101_op202605_01'));
  assert.ok(dbAliases.includes('11101_op202605_01'));

  const dbCopyAliases = getFilenameStemAliases('STM_11101_IP202608_01 (1).xls');
  assert.ok(dbCopyAliases.includes('11101_ip202608_01'));
  assert.ok(dbCopyAliases.includes('stm_11101_ip202608_01'));

  const scrapedAliases = getFilenameStemAliases('11101_OP202605_01');
  assert.ok(scrapedAliases.includes('11101_op202605_01'));
  assert.ok(scrapedAliases.includes('stm_11101_op202605_01'));
});

test('selectKnownImportedBatches keeps the name of a statement re-imported under another name', () => {
  const known = selectKnownImportedBatches([
    { id: 1, data_type: 'STM', source_filename: 'STM_11101_OPUCS256903_01.xls', row_count: 2514, replaces_batch_id: null },
    { id: 9, data_type: 'STM', source_filename: 'STM_11101_UCS_11101_OPUCS256903_01_OP.xls', row_count: 2514, replaces_batch_id: 1, created_str: '2026-12-14 08:31' },
  ]);
  const match = known.find((row) => getFilenameStemAliases(row.source_filename).includes('11101_opucs256903_01'));
  assert.equal(match?.id, 9);
  assert.equal(match?.created_str, '2026-12-14 08:31');
});

test('selectKnownImportedBatches does not hide a statement replaced by a smaller or different-type batch', () => {
  const names = (rows: Parameters<typeof selectKnownImportedBatches>[0]) => selectKnownImportedBatches(rows).map((row) => row.source_filename);
  assert.deepEqual(names([
    { id: 1, data_type: 'STM', source_filename: 'full.xls', row_count: 27 },
    { id: 2, data_type: 'STM', source_filename: 'partial.xls', row_count: 26, replaces_batch_id: 1 },
  ]), ['partial.xls']);
  assert.deepEqual(names([
    { id: 1, data_type: 'STM', source_filename: 'statement.xls', row_count: 133 },
    { id: 2, data_type: 'REP', source_filename: 'eclaim.xls', row_count: 266, replaces_batch_id: 1 },
  ]), ['eclaim.xls']);
});

test('selectKnownImportedBatches follows replacement chains and stops on cycles', () => {
  const known = selectKnownImportedBatches([
    { id: 1, data_type: 'STM', source_filename: 'a.xls', row_count: 10 },
    { id: 2, data_type: 'STM', source_filename: 'b.xls', row_count: 10, replaces_batch_id: 1 },
    { id: 3, data_type: 'STM', source_filename: 'c.xls', row_count: 12, replaces_batch_id: 2 },
    { id: 4, data_type: 'STM', source_filename: 'x.xls', row_count: 5, replaces_batch_id: 5 },
    { id: 5, data_type: 'STM', source_filename: 'y.xls', row_count: 5, replaces_batch_id: 4 },
  ]);
  assert.deepEqual(known.map((row) => [row.source_filename, row.id]), [['c.xls', 3], ['b.xls', 3], ['a.xls', 3]]);
});

test('inferDetectedTypeFromFilename separates REP eclaim_ files from STM pages', () => {
  assert.equal(inferDetectedTypeFromFilename('eclaim_11101_OP_25690417_173031153.xls', 'STM'), 'REP');
  assert.equal(inferDetectedTypeFromFilename('11101_OP202605_01', 'STM'), 'STM');
  assert.equal(inferDetectedTypeFromFilename('STM_11101_IP202611_01.xls', 'REP'), 'STM');
  assert.equal(inferDetectedTypeFromFilename('11101_COCDSTM_20261002.ZIP', 'INV'), 'STM');
});

test('inferFundFromBenefitLabel maps Thai e-Claim scheme names to canonical fund codes', () => {
  assert.equal(inferFundFromBenefitLabel('ข้าราชการ', ''), 'OFC');
  assert.equal(inferFundFromBenefitLabel('สิทธิข้าราชการ (CSMBS)', ''), 'OFC');
  assert.equal(inferFundFromBenefitLabel('องค์กรปกครองส่วนท้องถิ่น (อปท.)', ''), 'LGO');
  assert.equal(inferFundFromBenefitLabel('พนักงาน กทม.', ''), 'BKK');
  assert.equal(inferFundFromBenefitLabel('ประกันสังคม', ''), 'SSS');
  assert.equal(inferFundFromBenefitLabel('หลักประกันสุขภาพถ้วนหน้า (บัตรทอง)', ''), 'UCS');
});

test('scoreEclaimDownloadLink ranks Download Statement column above PDF 7119_2 / 7106 on StatementReportWebAction', () => {
  const statementCol = scoreEclaimDownloadLink({
    href: 'javascript:void(0)',
    onclick: "getReportNCH('11101_OP202605_01')",
    label: 'Download',
    colHeader: 'Download Statement',
    linkIndex: 0,
    isStatementReportPage: true,
  });
  const form7119Col = scoreEclaimDownloadLink({
    href: 'javascript:void(0)',
    onclick: "printPdf('7119_2')",
    label: 'Download',
    colHeader: 'Download ใบสรุปค่ารักษาพยาบาล (แบบ 7119_2)',
    linkIndex: 1,
    isStatementReportPage: true,
  });
  const form7106Col = scoreEclaimDownloadLink({
    href: 'javascript:void(0)',
    onclick: "reportPdf('7106')",
    label: 'Download',
    colHeader: 'Download ใบสำคัญรับเงินสวัสดิการ (แบบ 7106)',
    linkIndex: 2,
    isStatementReportPage: true,
  });

  assert.equal(statementCol.isPdf, false);
  assert.equal(form7119Col.isPdf, true);
  assert.equal(form7106Col.isPdf, true);
  assert.ok(statementCol.score > form7119Col.score);
  assert.ok(statementCol.score > form7106Col.score);
});

test('scoreEclaimDownloadLink allows FinanceReport download excel links with .ecd filename params', () => {
  const lgoExcelLink = scoreEclaimDownloadLink({
    href: "javascript:downloadExcel('eclaim_11101_OPLGO_25691124_134446900.ecd')",
    onclick: '',
    label: 'download excel',
    colHeader: 'Excel File',
    linkIndex: 0,
    isStatementReportPage: false,
  });

  assert.equal(lgoExcelLink.isExcelExplicit, true);
  assert.equal(lgoExcelLink.isEcd, false);
  assert.equal(lgoExcelLink.isPdf, false);
  assert.ok(lgoExcelLink.score >= 250);
});

test('inferFundFromFilenameOrRow maps IPLGO, IPCS/OPCS, SIGNSTM, and Thai scheme labels accurately', () => {
  assert.equal(inferFundFromFilenameOrRow('eclaim_11101_IPLGO_25691101_0001.xls', [], 'UCS'), 'LGO');
  assert.equal(inferFundFromFilenameOrRow('eclaim_11101_IPCS_25691101_0001.xls', [], 'UCS'), 'OFC');
  assert.equal(inferFundFromFilenameOrRow('eclaim_11101_OPCS_25691101_0001.xls', [], 'UCS'), 'OFC');
  assert.equal(inferFundFromFilenameOrRow('11101_SIGNSTM_6909.ZIP', [], 'UCS'), 'SSS');
  assert.equal(
    inferFundFromFilenameOrRow('file.xls', ['สิทธิกองทุนบุคลากรองค์กรปกครองส่วนท้องถิ่น (อปท.)'], 'UCS'),
    'LGO'
  );
});

test('buildTypedFilenameCacheKey isolates REP and STM duplicate cache entries by data_type', () => {
  const filename = 'eclaim_11101_OPLGO_25691124_134446900.xls';
  assert.notEqual(
    buildTypedFilenameCacheKey('REP', filename),
    buildTypedFilenameCacheKey('STM', filename)
  );
  assert.equal(buildTypedFilenameCacheKey('stm', `  ${filename.toUpperCase()}  `), `STM|${filename.toLowerCase()}`);
});

test('resolveFinanceReportImportType forces STM for STM/ALL requests and keeps INV for INV', () => {
  assert.equal(resolveFinanceReportImportType('STM'), 'STM');
  assert.equal(resolveFinanceReportImportType('ALL'), 'STM');
  assert.equal(resolveFinanceReportImportType('INV'), 'INV');
});

test('getFilenameStemAliases strips frontend _NNN collision suffix on timestamped eclaim filenames', () => {
  const aliases = getFilenameStemAliases('eclaim_11101_OP_25680912_193540089_545.xls');
  assert.ok(aliases.includes('eclaim_11101_op_25680912_193540089'));
  assert.ok(aliases.includes('eclaim_11101_op_25680912_193540089_545'));
});

test('isConcreteEclaimFilename distinguishes real NHSO filenames from synthetic placeholders', () => {
  assert.equal(isConcreteEclaimFilename('eclaim_11101_OP_25680912_193540089.xls'), true);
  assert.equal(isConcreteEclaimFilename('11101_OP202605_01'), true);
  assert.equal(isConcreteEclaimFilename('STM_11101_IP202611_01.xls'), true);
  assert.equal(isConcreteEclaimFilename('NHSO_202510'), false);
  assert.equal(isConcreteEclaimFilename('STM_202510_6810_04-11-2568'), false);
});

test('isIncompleteEclaimRowStatus flags pending, processing, failed, and cancelled rows', () => {
  assert.equal(isIncompleteEclaimRowStatus(['690001', '11101', 'รอประมวลผล']), true);
  assert.equal(isIncompleteEclaimRowStatus(['690002', '11101', 'กำลังประมวลผล']), true);
  assert.equal(isIncompleteEclaimRowStatus(['690003', '11101', 'ประมวลผลไม่สำเร็จ']), true);
  assert.equal(isIncompleteEclaimRowStatus(['690004', '11101', 'ยกเลิก']), true);
  assert.equal(isIncompleteEclaimRowStatus(['690005', '11101', 'Error']), true);
  assert.equal(isIncompleteEclaimRowStatus(['690006', 'eclaim_11101_OP_25690101_120000001.xls', 'ประมวลผลแล้ว']), false);
});

test('validateDownloadedRepstmBuffer accepts valid OLE2/ZIP and rejects empty, PDF, and HTML error pages', () => {
  const oleBuf = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(128)]);
  assert.equal(validateDownloadedRepstmBuffer(oleBuf, 'test.xls').valid, true);

  const zipBuf = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(128)]);
  assert.equal(validateDownloadedRepstmBuffer(zipBuf, 'test.xlsx').valid, true);

  const pdfBuf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(128)]);
  assert.equal(validateDownloadedRepstmBuffer(pdfBuf, 'test.xls').valid, false);
  assert.equal(validateDownloadedRepstmBuffer(pdfBuf, 'test.xls').kind, 'pdf');

  const htmlErrBuf = Buffer.from('<!DOCTYPE html><html><head><title>Error Page</title></head><body>LoginSSOAction session expired</body></html>');
  assert.equal(validateDownloadedRepstmBuffer(htmlErrBuf, 'test.xls').valid, false);
  assert.equal(validateDownloadedRepstmBuffer(htmlErrBuf, 'test.xls').kind, 'html');

  assert.equal(validateDownloadedRepstmBuffer(Buffer.alloc(10), 'tiny.xls').valid, false);
});

test('isAllowedNhsoUrl only accepts https hosts under nhso.go.th', () => {
  for (const url of ['https://eclaim.nhso.go.th/a', 'https://nhso.go.th/', 'https://EClaim.NHSO.go.th/a']) assert.equal(isAllowedNhsoUrl(url), true, url);
  for (const url of ['http://eclaim.nhso.go.th/a', 'https://nhso.go.th.example.test/', 'https://fakenhso.go.th/', 'https://user@example.test/nhso.go.th', 'https://127.0.0.1/', 'file:///nhso.go.th', '']) assert.equal(isAllowedNhsoUrl(url), false, url);
});
