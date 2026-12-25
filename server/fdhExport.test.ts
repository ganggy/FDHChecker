import assert from 'node:assert/strict';
import test from 'node:test';
import { isWaitingOfcApprove } from '../src/utils/ofcApproveCode.js';
import {
  getFdhLayouts,
  projectFdhData,
  scopeFdhData,
  serializeFdhFile,
  buildFdhFiles,
  buildFdhPasswordHashCandidates,
  buildFdhTrackRequestPayload,
  parseFdhTrackResponse,
  consolidateFdhOopRows,
  selectFdhUploadFiles,
  uploadFdhFiles,
  validateFdhData,
  type FdhExportData,
} from './fdhExport.js';

test('OOP consolidation prefers specialist sources and keeps different procedures', () => {
  const result = consolidateFdhOopRows([
    { HN: '0001', SEQ: 'VN1', OPER: '8959', DROPID: 'VISIT_DOCTOR', _SOURCE_PRIORITY: 1 },
    { HN: '0001', SEQ: 'VN1', OPER: '8959', DROPID: 'OPER_DOCTOR', _SOURCE_PRIORITY: 2 },
    { HN: '0001', SEQ: 'VN1', OPER: '8952', DROPID: 'VISIT_DOCTOR', _SOURCE_PRIORITY: 1 },
    { HN: '0002', SEQ: 'VN2', OPER: '9654', DROPID: 'VISIT_DOCTOR', _SOURCE_PRIORITY: 1 },
    { HN: '0002', SEQ: 'VN2', OPER: '9654', DROPID: 'DENTIST', _SOURCE_PRIORITY: 3 },
  ]);

  assert.equal(result.rows.length, 3);
  assert.equal(result.duplicateGroups, 2);
  assert.equal(result.mergedRows, 2);
  assert.equal(result.rows.find((row) => row.OPER === '8959')?.DROPID, 'OPER_DOCTOR');
  assert.equal(result.rows.find((row) => row.OPER === '9654')?.DROPID, 'DENTIST');
  assert.equal(result.rows.every((row) => !('_SOURCE_PRIORITY' in row)), true);
});

const emptyData = (): FdhExportData => ({
  INS: [], PAT: [], OPD: [], ORF: [], ODX: [], OOP: [], IPD: [], IRF: [],
  IDX: [], IOP: [], CHT: [], CHA: [], AER: [], ADP: [], LVD: [], DRU: [],
});

const validFwfData = (): FdhExportData => ({
  ...emptyData(),
  INS: [{ HN: '0001', INSCL: 'FWF', CID: 'F-CODE-1', HCODE: '11101', HOSPMAIN: '11101', HOSPSUB: '11101', PERMITNO: 'AUTH1', SEQ: 'VN1' }],
  PAT: [{ HCODE: '11101', HN: '0001', DOB: '19900101', SEX: '1', MARRIAGE: '1', OCCUPA: '999', NATION: '099', PERSON_ID: '1234567890123', NAMEPAT: 'TEST,MR', TITLE: 'MR', FNAME: 'TEST', LNAME: 'PERSON', IDTYPE: '1' }],
  OPD: [{ HN: '0001', CLINIC: '00100', DATEOPD: '20260720', TIMEOPD: '0900', SEQ: 'VN1', UUC: '1', TYPEIN: '1' }],
  CHT: [{ HN: '0001', AN: '', DATE: '20260720', TOTAL: 100, PAID: 0, PTTYPE: '37', PERSON_ID: '1234567890123', SEQ: 'VN1', INVOICE_NO: 'INV1' }],
  CHA: [{ HN: '0001', AN: '', DATE: '20260720', CHRGITEM: '01', AMOUNT: 100, PERSON_ID: '1234567890123', SEQ: 'VN1' }],
});

const validIpdData = (): FdhExportData => ({
  ...emptyData(),
  INS: [{ HN: '0002', INSCL: 'UCS', CID: '1234567890123', DATEIN: '20260801', HOSPMAIN: '11101', HOSPSUB: '11101', PERMITNO: 'EP123', AN: 'AN001', SEQ: 'VN2' }],
  PAT: [{ HCODE: '11101', HN: '0002', DOB: '19800101', SEX: '2', MARRIAGE: '1', OCCUPA: '999', NATION: '099', PERSON_ID: '1234567890123', NAMEPAT: 'IPD TEST,MS', TITLE: 'MS', FNAME: 'IPD', LNAME: 'TEST', IDTYPE: '1' }],
  IPD: [{ HN: '0002', AN: 'AN001', DATEADM: '20260801', TIMEADM: '0900', DATEDSC: '20260803', TIMEDSC: '1200', DISCHS: '1', DISCHT: '1', WARDDSC: '01', DEPT: '01', UUC: '1', SVCTYPE: 'IMP' }],
  IDX: [{ AN: 'AN001', DIAG: 'J189', DXTYPE: '1', DRDX: 'DOC1' }],
  CHT: [{ HN: '0002', AN: 'AN001', DATE: '20260803', TOTAL: 1000, PAID: 0, PTTYPE: '37', PERSON_ID: '1234567890123', SEQ: 'VN2', INVOICE_NO: 'IPD-INV1' }],
  CHA: [{ HN: '0002', AN: 'AN001', DATE: '20260803', CHRGITEM: '01', AMOUNT: 1000, PERSON_ID: '1234567890123', SEQ: 'VN2' }],
});

test('OFC export queue uses approval codes rather than a generic ready flag while LGO does not require approval code', () => {
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'OFC', approve_code: '' }), true);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'LGO', approve_code: '' }), false);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'LGO', approve_code: '034843' }), false);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'LGO', fund: 'เบิกจ่ายตรง อปท.', approve_code: '' }), false);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'A1', authen_code: 'EP123' }), true);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'LOCAL', fund: 'เบิกจ่ายตรงข้าราชการ', approve_code: '' }), true);
  assert.equal(isWaitingOfcApprove({ hipdata_code: 'UCS', authen_code: 'PP123' }), false);
});

test('LGO export permits absent approve code and absent close right in standard profile', () => {
  const data = validIpdData();
  data.INS[0].INSCL = 'LGO';
  data.INS[0].PERMITNO = '';
  delete data.INS[0]._requiresApproveCode;
  const result = validateFdhData(data, 'standard', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'OFC_APPROVE_REQUIRED'), false);
  assert.equal(result.errors.some((issue) => issue.code === 'PERMITNO_REQUIRED'), false);
});

test('raw OFC right metadata prevents FWF profile from bypassing approval and is never serialized', () => {
  const data = validFwfData();
  data.INS[0]._requiresApproveCode = true;
  data.INS[0].PERMITNO = '';
  assert.equal(validateFdhData(data, 'fwf-migrants', '11101').errors.some((issue) => issue.code === 'OFC_APPROVE_REQUIRED'), true);
  assert.equal('_requiresApproveCode' in projectFdhData(data, 'fwf-migrants').INS[0], false);
});

test('FWF Migrants INS layout uses HCODE and current ADP/DRU fields', () => {
  const layouts = getFdhLayouts('fwf-migrants');
  assert.equal(layouts.INS.includes('HCODE'), true);
  assert.equal(layouts.INS.includes('DATEIN'), false);
  assert.deepEqual(layouts.ADP.slice(-5), ['GRAVIDA', 'GA_WEEK', 'DCIP/E_screen', 'LMP', 'SP_ITEM']);
  assert.deepEqual(layouts.DRU.slice(-3), ['SIGCODE', 'SIGTEXT', 'PROVIDER']);
});

test('pipe serialization strips delimiters and line breaks', () => {
  const data = validFwfData();
  data.INS[0].CID = 'FC|1\r\nNEXT';
  const output = serializeFdhFile(data, 'INS', 'fwf-migrants', true);
  assert.match(output, /^HN\|INSCL\|SUBTYPE\|CID\|HCODE/);
  assert.equal(output.includes('FC|1'), false);
  assert.equal(output.includes('\nNEXT\r\n'), false);
});

test('OPD DETAIL is limited to the 255 characters accepted by FDH', () => {
  const data = validFwfData();
  data.OPD[0].DETAIL = 'อ'.repeat(279);

  const projected = projectFdhData(data, 'standard');
  assert.equal(Array.from(String(projected.OPD[0].DETAIL)).length, 255);

  const output = serializeFdhFile(data, 'OPD', 'standard', false);
  const detailIndex = getFdhLayouts('standard').OPD.indexOf('DETAIL');
  assert.equal(Array.from(output.split('|')[detailIndex]).length, 255);
});

test('preflight accepts a linked and balanced minimal FWF claim', () => {
  const data = validFwfData();
  data.INS[0].PERMITNO = '';
  const result = validateFdhData(projectFdhData(data, 'fwf-migrants'), 'fwf-migrants', '11101');
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.equal(result.totalRows, 5);
});

test('preflight accepts a linked and balanced minimal IPD claim', () => {
  const data = validIpdData();
  const result = validateFdhData(projectFdhData(data, 'standard'), 'standard', '11101');
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.equal(result.counts.IPD, 1);
  assert.equal(result.counts.OPD, 0);
  assert.equal(result.totalRows, 6);
});

test('IPD export scope excludes OPD-specific files without dropping shared claim files', () => {
  const data = validIpdData();
  data.OPD = [{ HN: '0002', SEQ: 'VN2' }];
  data.ODX = [{ HN: '0002', SEQ: 'VN2', DIAG: 'J189' }];
  const scoped = scopeFdhData(data, 'IPD');
  assert.equal(scoped.OPD.length, 0);
  assert.equal(scoped.ODX.length, 0);
  assert.equal(scoped.IPD.length, 1);
  assert.equal(scoped.CHT.length, 1);
  assert.equal(scoped.CHA.length, 1);
});

test('IPD AER rows are not subjected to OPD OPTYPE validation', () => {
  const data = validIpdData();
  data.AER = [{ HN: '0002', AN: 'AN001', DATEOPD: '20260801', SEQ: 'VN2' }];
  const result = validateFdhData(data, 'standard', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'AER_OPTYPE_INVALID'), false);
});

test('PERMITNO is conditional by fund and remains required for UCS', () => {
  const data = validFwfData();
  data.INS[0] = { ...data.INS[0], INSCL: 'UCS', DATEIN: '20260720', PERMITNO: '' };
  const result = validateFdhData(projectFdhData(data, 'standard'), 'standard', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'PERMITNO_REQUIRED'), true);
});

test('OFC requires an approval code separately from NHSO PERMITNO checks while LGO does not', () => {
  const dataOfc = validFwfData();
  dataOfc.INS[0] = { ...dataOfc.INS[0], INSCL: 'OFC', DATEIN: '20260720', PERMITNO: '' };
  const resultOfc = validateFdhData(projectFdhData(dataOfc, 'standard'), 'standard', '11101');
  assert.equal(resultOfc.errors.some((issue) => issue.code === 'PERMITNO_REQUIRED'), false);
  assert.equal(resultOfc.errors.some((issue) => issue.code === 'OFC_APPROVE_REQUIRED'), true);

  const dataLgo = validFwfData();
  dataLgo.INS[0] = { ...dataLgo.INS[0], INSCL: 'LGO', DATEIN: '20260720', PERMITNO: '' };
  const resultLgo = validateFdhData(projectFdhData(dataLgo, 'standard'), 'standard', '11101');
  assert.equal(resultLgo.errors.some((issue) => issue.code === 'PERMITNO_REQUIRED'), false);
  assert.equal(resultLgo.errors.some((issue) => issue.code === 'OFC_APPROVE_REQUIRED'), false);
});

test('OFC approval gate rejects NHSO and placeholder codes and preserves leading zeroes', () => {
  for (const permit of ['', ' ', 'EP123', 'PP123', '000000', '-']) {
    const data = validIpdData();
    data.INS[0].INSCL = 'OFC';
    data.INS[0].PERMITNO = permit;
    assert.equal(validateFdhData(data, 'standard', '11101').errors.some((issue) => issue.code === 'OFC_APPROVE_REQUIRED'), true, permit);
  }
  const approved = validIpdData();
  approved.INS[0].INSCL = 'OFC';
  approved.INS[0].PERMITNO = '034843';
  assert.equal(validateFdhData(approved, 'standard', '11101').valid, true);
  assert.equal(projectFdhData(approved, 'standard').INS[0].PERMITNO, '034843');
});

test('preflight rejects an AER row that is not refer, accident or emergency', () => {
  const data = validFwfData();
  data.AER = [{
    HN: '0001',
    AN: '',
    DATEOPD: '20260720',
    UCAE: '',
    SEQ: 'VN1',
  }];
  const result = validateFdhData(projectFdhData(data, 'standard'), 'standard', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'AER_OPTYPE_INVALID'), true);
});

test('preflight rejects placeholder HCODE 00000', () => {
  const data = validFwfData();
  data.INS[0].HCODE = '00000';
  data.PAT[0].HCODE = '00000';
  const result = validateFdhData(data, 'fwf-migrants', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'FWF_HCODE'), true);
  assert.equal(result.errors.some((issue) => issue.code === 'HCODE_FORMAT' && issue.file === 'PAT'), true);
});

test('preflight blocks missing FCode, missing invoice and unbalanced CHA', () => {
  const data = validFwfData();
  data.INS[0].CID = '';
  data.CHT[0].INVOICE_NO = '';
  data.CHA[0].AMOUNT = 99;
  const result = validateFdhData(data, 'fwf-migrants', '11101');
  assert.equal(result.valid, false);
  assert.equal(result.errors.some((issue) => issue.code === 'FWF_FCODE'), true);
  assert.equal(result.errors.some((issue) => issue.code === 'REQUIRED_FIELD' && issue.field === 'INVOICE_NO'), true);
  assert.equal(result.errors.some((issue) => issue.code === 'CHT_CHA_TOTAL'), true);
});

test('API upload uses multipart type=txt and repeated file fields', async () => {
  const originalFetch = globalThis.fetch;
  let capturedFiles = 0;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    assert.equal(init?.method, 'POST');
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer test-token');
    assert.equal(init?.body instanceof FormData, true);
    const form = init?.body as FormData;
    assert.equal(form.get('type'), 'txt');
    capturedFiles = form.getAll('file').length;
    return new Response(JSON.stringify({ status: 200 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const files = selectFdhUploadFiles(buildFdhFiles(validFwfData(), 'fwf-migrants', true));
    const result = await uploadFdhFiles('https://fdh.moph.go.th/api/v2/data_hub/16_files', 'test-token', files);
    assert.equal(result.ok, true);
    assert.equal(capturedFiles, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OPD export scope clears AN across INS, CHT, CHA, AER, ADP, DRU to prevent MOPH parser rejection', () => {
  const data: FdhExportData = {
    ...emptyData(),
    INS: [{ HN: '0001', AN: '690001', SEQ: '691234567890', INSCL: 'UCS', CID: '1234567890123', DATEIN: '20260720', HOSPMAIN: '11101', HOSPSUB: '11101', PERMITNO: 'P1' }],
    PAT: [{ HCODE: '11101', HN: '0001', DOB: '19900101', SEX: '1', MARRIAGE: '1', OCCUPA: '999', NATION: '099', PERSON_ID: '1234567890123', NAMEPAT: 'TEST,MR', TITLE: 'MR', FNAME: 'TEST', LNAME: 'PERSON', IDTYPE: '1' }],
    OPD: [{ HN: '0001', CLINIC: '00100', DATEOPD: '20260720', TIMEOPD: '0900', SEQ: '691234567890', UUC: '1', TYPEIN: '1' }],
    CHT: [{ HN: '0001', AN: '690001', DATE: '20260720', TOTAL: 100, PAID: 0, PTTYPE: '37', PERSON_ID: '1234567890123', SEQ: '691234567890', INVOICE_NO: 'INV1' }],
    CHA: [{ HN: '0001', AN: '690001', DATE: '20260720', CHRGITEM: '01', AMOUNT: 100, PERSON_ID: '1234567890123', SEQ: '691234567890' }],
    ADP: [{ HN: '0001', AN: '690001', DATEOPD: '20260720', TYPE: '1', CODE: '12003', QTY: 1, RATE: 100, SEQ: '691234567890', TOTAL: 100 }],
    DRU: [{ HCODE: '11101', HN: '0001', AN: '690001', CLINIC: '00100', PERSON_ID: '1234567890123', DATE_SERV: '20260720', DID: 'D1', DIDNAME: 'DRUG1', AMOUNT: 1, DRUGPRIC: 50, UNIT: 'TAB', SEQ: '691234567890', USE_STATUS: '1', TOTAL: 50 }],
  };

  const scoped = scopeFdhData(data, 'OPD');
  assert.equal(scoped.INS[0].AN, '');
  assert.equal(scoped.CHT[0].AN, '');
  assert.equal(scoped.CHA[0].AN, '');
  assert.equal(scoped.ADP[0].AN, '');
  assert.equal(scoped.DRU[0].AN, '');
  assert.equal(scoped.INS[0].SEQ, '691234567890');
});

test('IPD export scope strips WALKIN from ADP', () => {
  const data: FdhExportData = {
    ...validIpdData(),
    ADP: [
      { HN: '0002', AN: 'AN001', DATEOPD: '20260801', TYPE: '4', CODE: 'WALKIN', QTY: 1, RATE: 0, SEQ: 'VN2', TOTAL: 0 },
      { HN: '0002', AN: 'AN001', DATEOPD: '20260801', TYPE: '1', CODE: '12003', QTY: 1, RATE: 100, SEQ: 'VN2', TOTAL: 100 },
    ],
  };

  const scoped = scopeFdhData(data, 'IPD');
  assert.equal(scoped.ADP.length, 1);
  assert.equal(scoped.ADP[0].CODE, '12003');
});

test('preflight rejects WALKIN in ADP for IPD', () => {
  const data: FdhExportData = {
    ...validIpdData(),
    ADP: [
      { HN: '0002', AN: 'AN001', DATEOPD: '20260801', TYPE: '4', CODE: 'WALKIN', QTY: 1, RATE: 0, SEQ: 'VN2', TOTAL: 0 },
    ],
  };

  const result = validateFdhData(data, 'standard', '11101');
  assert.equal(result.errors.some((issue) => issue.code === 'IPD_WALKIN_NOT_ALLOWED'), true);
});



test('preflight blocks accident/injury diagnosis (S00-T98) without external cause (V/W/X/Y) in ODX and IDX', () => {
  const opdMissing = validFwfData();
  opdMissing.ODX = [
    { HN: '0001', DATEDX: '20260720', CLINIC: '00100', DIAG: 'S018', DXTYPE: '1', DRDX: '12345', PERSON_ID: '1234567890123', SEQ: 'VN1' },
  ];
  const res1 = validateFdhData(opdMissing, 'fwf-migrants', '11101');
  assert.equal(res1.errors.some((i) => i.code === 'ODX_EXTERNAL_CAUSE_REQUIRED'), true);

  const opdComplete = validFwfData();
  opdComplete.ODX = [
    { HN: '0001', DATEDX: '20260720', CLINIC: '00100', DIAG: 'S018', DXTYPE: '1', DRDX: '12345', PERSON_ID: '1234567890123', SEQ: 'VN1' },
    { HN: '0001', DATEDX: '20260720', CLINIC: '00100', DIAG: 'W1909', DXTYPE: '5', DRDX: '12345', PERSON_ID: '1234567890123', SEQ: 'VN1' },
  ];
  const res2 = validateFdhData(opdComplete, 'fwf-migrants', '11101');
  assert.equal(res2.errors.some((i) => i.code === 'ODX_EXTERNAL_CAUSE_REQUIRED'), false);

  const extAsPdx = validFwfData();
  extAsPdx.ODX = [
    { HN: '0001', DATEDX: '20260720', CLINIC: '00100', DIAG: 'V2999', DXTYPE: '1', DRDX: '12345', PERSON_ID: '1234567890123', SEQ: 'VN1' },
  ];
  const res3 = validateFdhData(extAsPdx, 'fwf-migrants', '11101');
  assert.equal(res3.errors.some((i) => i.code === 'ODX_EXTERNAL_CAUSE_AS_PDX'), true);
});

test('buildFdhPasswordHashCandidates prioritizes MOPH HMAC-SHA256 ($jwt@moph#) before plain SHA-256 and preserves 64-hex hashes', () => {
  const candidates = buildFdhPasswordHashCandidates('synthetic-pass');
  assert.equal(candidates.length, 4);
  assert.equal(candidates[0], 'BCD791DD6EBF371D60AA77A90C368A9CF920C237CE26C544200F5933F9B940CE');
  assert.equal(candidates[1], candidates[0].toLowerCase());
  assert.equal(candidates[2], '29A2EF988761480FE757214515405201A3BF3E221693177B5C8B164BE051390A');
  assert.equal(candidates[3], '29a2ef988761480fe757214515405201a3bf3e221693177b5c8b164be051390a');
  const preHashed = 'A'.repeat(64);
  const preCandidates = buildFdhPasswordHashCandidates(preHashed);
  assert.equal(preCandidates[0], preHashed);
  assert.equal(preCandidates[1], preHashed.toLowerCase());
});

test('buildFdhTrackRequestPayload selects seq for OPD and an for IPD with required hcode and hn', () => {
  assert.deepEqual(
    buildFdhTrackRequestPayload({ hcode: '11101', hn: '00001', vn: '691125000001' }),
    { hcode: '11101', hn: '00001', seq: '691125000001' }
  );
  assert.deepEqual(
    buildFdhTrackRequestPayload({ hcode: '11101', hn: '00001', vn: '691125000001', an: '690001' }),
    { hcode: '11101', hn: '00001', an: '690001' }
  );
});

test('parseFdhTrackResponse extracts 200 approved status, maps 404 to waiting state, and flags 400 API errors', () => {
  const okRes = parseFdhTrackResponse(
    { status: 200, message: 'success', data: [{ status: 'approved', status_message_th: 'อนุมัติชดเชย', stm_period: '256910', act_amt: 1500 }] },
    200
  );
  assert.equal(okRes.isError, false);
  assert.equal(okRes.found, true);
  assert.equal(okRes.message, 'อนุมัติชดเชย');
  assert.equal(okRes.stmPeriod, '256910');
  assert.equal(okRes.actAmt, 1500);

  const notFoundRes = parseFdhTrackResponse({ status: 404, message: 'not found' }, 404);
  assert.equal(notFoundRes.isError, false);
  assert.equal(notFoundRes.found, false);
  assert.equal(notFoundRes.message, 'ยังไม่พบข้อมูลใน FDH');

  const badReqRes = parseFdhTrackResponse({ status: 400, message: 'hn is required', message_th: 'กรุณากรอก hn' }, 400);
  assert.equal(badReqRes.isError, true);
  assert.equal(badReqRes.errorMessage, 'กรุณากรอก hn');
});

test('validateFdhData accepts AER.UCAE = C with blank OPD.OPTYPE, rejects OPTYPE = 5, and scopeFdhData strips WALKIN from CHANGE_RIGHT OPD visits', () => {
  const scoped = scopeFdhData({
    INS: [{ HN: '00001', INSCL: 'UCS', SUBTYPE: '89', CID: '1100100100101', HCODE: '11101', DATEIN: '20261109', DATEEXP: '20261126', HOSPMAIN: '11101', HOSPSUB: '11101', PERMITNO: 'EP123', AN: '', SEQ: '691109000223' }],
    PAT: [{ HCODE: '11101', HN: '00001', CHANGWAT: '47', AMPHUR: '18', DOB: '19900101', SEX: '1', MARRIAGE: '1', OCCUPA: '000', NATION: '099', PERSON_ID: '1100100100101', NAMEPAT: 'TEST USER,นาย', TITLE: 'นาย', FNAME: 'TEST', LNAME: 'USER', IDTYPE: '1' }],
    OPD: [{ HN: '00001', CLINIC: '01', DATEOPD: '20261109', TIMEOPD: '0830', SEQ: '691109000223', UUC: '1', OPTYPE: '', TYPEIN: '1' }],
    ODX: [{ HN: '00001', DATEDX: '20261109', CLINIC: '01', DIAG: 'J069', DXTYPE: '1', DRDX: '12345', PERSON_ID: '1100100100101', SEQ: '691109000223' }],
    OOP: [{ HN: '00001', DATEOPD: '20261109', CLINIC: '01', OPER: '9001', DROPID: '12345', PERSON_ID: '1100100100101', SEQ: '691109000223' }],
    AER: [{ HN: '00001', AN: '', DATEOPD: '20261109', UCAE: 'C', SEQ: '691109000223' }],
    ADP: [
      { HN: '00001', AN: '', DATEOPD: '20261109', TYPE: '4', CODE: '55020', QTY: 1, RATE: 100, SEQ: '691109000223', TOTAL: 100 },
      { HN: '00001', AN: '', DATEOPD: '20261109', TYPE: '4', CODE: 'WALKIN', QTY: 1, RATE: 0, SEQ: '691109000223', TOTAL: 0 },
      { HN: '00002', AN: '', DATEOPD: '20261109', TYPE: '4', CODE: 'WALKIN', QTY: 1, RATE: 0, SEQ: '691109000999', TOTAL: 0 },
    ],
    CHT: [{ HN: '00001', AN: '', DATE: '20261109', TOTAL: 100, PAID: 0, PTTYPE: '89', PERSON_ID: '1100100100101', SEQ: '691109000223', INVOICE_NO: 'INV001' }],
    CHA: [{ HN: '00001', AN: '', DATE: '20261109', CHRGITEM: '21', AMOUNT: 100, PERSON_ID: '1100100100101', SEQ: '691109000223' }],
  }, 'OPD');

  assert.deepEqual(
    scoped.ADP.map((row) => `${row.SEQ}:${row.CODE}`),
    ['691109000223:55020', '691109000999:WALKIN']
  );

  const singleScoped = { ...scoped, ADP: scoped.ADP.filter((row) => row.SEQ === '691109000223') };
  const validation = validateFdhData(singleScoped, 'standard', '11101');
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
  assert.equal(validation.errors.some((e) => e.code === 'AER_OPTYPE_INVALID'), false);

  const fsMissing = (adp: typeof singleScoped.ADP) => validateFdhData({ ...singleScoped, ADP: adp }, 'standard', '11101')
    .warnings.some((w) => w.code === 'CHANGE_RIGHT_FS_MISSING');
  assert.equal(fsMissing([]), true);
  assert.equal(fsMissing([{ HN: '00001', SEQ: '691109000223', TYPE: '8', CODE: 'TEST01', QTY: 1, RATE: 1, TOTAL: 1 }]), false);

  const invalidWithOptype5 = validateFdhData({
    ...singleScoped,
    OPD: singleScoped.OPD.map((row) => ({ ...row, OPTYPE: '5' })),
  }, 'standard', '11101');
  assert.equal(invalidWithOptype5.valid, false);
  assert.equal(invalidWithOptype5.errors.some((e) => e.code === 'AER_OPTYPE_INVALID'), true);
});

test('parseFdhTrackResponse uses the latest submission and keeps its reject codes', () => {
  const resubmitted = parseFdhTrackResponse({
    status: 200,
    data: [
      { status: 'reclaimed', status_message_th: 'ส่งข้อมูลใหม่แล้ว', reject_list: [{ code: '305', description: 'เก่า' }] },
      { status: 'rejected', status_message_th: 'ปฏิเสธ', reject_list: [{ code: ' 301' }, { code: '804', description: 'หัตถการ' }, { code: '301' }] },
    ],
  }, 200);
  assert.equal(resubmitted.message, 'ปฏิเสธ');
  assert.equal(resubmitted.errorCode, '301,804');
  assert.deepEqual(resubmitted.rejectReasons, ['301', '804 หัตถการ']);

  const fixed = parseFdhTrackResponse({
    status: 200,
    data: [
      { status: 'reclaimed', status_message_th: 'ส่งข้อมูลใหม่แล้ว', reject_list: [{ code: '305' }] },
      { status: 'approved', status_message_th: 'อนุมัติ' },
    ],
  }, 200);
  assert.equal(fixed.errorCode, '');
});

test('parseFdhTrackResponse never turns an unreadable or failed reply into "not found"', () => {
  assert.equal(parseFdhTrackResponse(null, 200).isError, true);
  assert.equal(parseFdhTrackResponse(null, 404).isError, true);
  assert.equal(parseFdhTrackResponse({ status: 401, message_th: 'Token หมดอายุ' }, 200).isError, true);
  assert.equal(parseFdhTrackResponse({ status: 404, message_th: 'ไม่มีรายการนี้ส่งเข้ามาในระบบ' }, 200).found, false);
  assert.equal(parseFdhTrackResponse({ status: 200, message: 'success', data: [] }, 200).isError, false);
});
