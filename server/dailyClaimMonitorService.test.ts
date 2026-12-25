import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEncounterUuc,
  classifyFdhMessageState,
  classifyFundGroup,
  determineMonitorStage,
  validateQuickFixInput,
} from './dailyClaimMonitorService.js';
import { buildDailyWorkOverviewMessages, classifyDailyWorkVisits, type DailyWorkVisit } from './dailyWorkOverview.js';

test('classifyFdhMessageState distinguishes accepted, stuck_his, no_claim, rejected, and unsent Thai statuses', () => {
  assert.equal(classifyFdhMessageState('', 'อนุมัติ'), 'accepted');
  assert.equal(classifyFdhMessageState('', 'ตัดรอบการเบิกจ่าย'), 'accepted');
  assert.equal(classifyFdhMessageState('', 'สปสช.รับข้อมูล'), 'accepted');
  assert.equal(classifyFdhMessageState('ข้อมูลถูกส่งเข้าสู่ระบบ FDH แล้ว', ''), 'accepted');
  assert.equal(classifyFdhMessageState('', 'บันทึกข้อมูลจาก his'), 'stuck_his');
  assert.equal(classifyFdhMessageState('', 'ไม่ประสงค์เบิกสปสช.'), 'no_claim');
  assert.equal(classifyFdhMessageState('', 'ปฏิเสธ'), 'rejected');
  assert.equal(classifyFdhMessageState('', 'ข้อมูลไม่สมบูรณ์'), 'rejected');
  assert.equal(classifyFdhMessageState('', 'ยังไม่พบข้อมูลใน FDH'), 'unsent');
});

test('determineMonitorStage classifies unsent catch-up reasons accurately', () => {
  const ready = determineMonitorStage({
    fundGroup: 'UCS',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 2,
    hasCloseCode: true,
    hasAuthCode: true,
    closeStatus: 'Y',
    fdhStatus: '',
    fdhMessage: 'ยังไม่พบข้อมูลใน FDH',
    repStatus: '',
  });
  assert.equal(ready.stage, 'ready');
  assert.equal(ready.catchupReason, 'ready_to_send');

  const stuckHis = determineMonitorStage({
    fundGroup: 'UCS',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 2,
    hasCloseCode: true,
    hasAuthCode: true,
    closeStatus: 'Y',
    fdhStatus: '',
    fdhMessage: 'บันทึกข้อมูลจาก his',
    repStatus: '',
  });
  assert.equal(stuckHis.catchupReason, 'stuck_his');

  const ofcMissingApprove = determineMonitorStage({
    fundGroup: 'OFC',
    patientType: 'OPD',
    income: 800,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 2,
    hasCloseCode: false,
    hasAuthCode: false,
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: 'ยังไม่พบข้อมูลใน FDH',
    repStatus: '',
  });
  assert.equal(ofcMissingApprove.stage, 'incomplete');
  assert.equal(ofcMissingApprove.catchupReason, null);
  assert.ok(ofcMissingApprove.issues.some((i) => i.includes('C-305')));

  const noClaim = determineMonitorStage({
    fundGroup: 'UCS',
    patientType: 'OPD',
    income: 300,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: false,
    hasAuthCode: true,
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: 'ไม่ประสงค์เบิกสปสช.',
    repStatus: '',
  });
  assert.equal(noClaim.catchupReason, null);
});

test('dailyWorkOverview includes unsent FDH, stuck HIS, missing OFC approve, and missing drug did in LINE summary', () => {
  const visits: DailyWorkVisit[] = [
    {
      vn: '6912010001',
      hn: '00001',
      serviceDate: '2026-12-01',
      pttype: '30',
      hipdataCode: 'OFC',
      diagCount: 1,
      mainDiagCount: 1,
      chargeCount: 1,
      totalCharge: 400,
      hasCloseCode: false,
      hasAuthCode: false,
      fdhMessage: 'ยังไม่พบข้อมูลใน FDH',
      missingDrugDidCount: 1,
      closeStatus: '',
    },
    {
      vn: '6912010002',
      hn: '00002',
      serviceDate: '2026-12-01',
      pttype: '89',
      hipdataCode: 'UCS',
      diagCount: 1,
      mainDiagCount: 1,
      chargeCount: 1,
      totalCharge: 250,
      hasCloseCode: true,
      hasAuthCode: true,
      fdhMessage: 'บันทึกข้อมูลจาก his',
      missingDrugDidCount: 0,
      closeStatus: 'Y',
    },
  ];
  const overview = classifyDailyWorkVisits(visits, '2026-12-01');
  assert.deepEqual(overview.claimWatchSummary, {
    unsentFdhPatients: 2,
    stuckHisPatients: 1,
    missingOfcApprovePatients: 1,
    missingDrugDidPatients: 1,
  });
  const [msg] = buildDailyWorkOverviewMessages(overview);
  assert.ok(msg.includes('ยังไม่พบข้อมูลใน FDH: 2 คน (ค้างจาก HIS: 1 คน)'));
  assert.ok(msg.includes('ข้าราชการ OFC ขาด Approve Code KTB: 1 คน'));
  assert.ok(msg.includes('ยาขาดรหัส 24 หลัก (เสี่ยง C-565): 1 คน'));
});

test('classifyFundGroup and determineMonitorStage stay consistent across OFC, CSCD, LGO, SSS, PP_*, and Cash/Motor(A1)', () => {
  assert.equal(classifyFundGroup('A1', 'ชำระเงินครบ', '10').fundGroup, 'OTHER');
  assert.equal(classifyFundGroup('A1', 'พรบ.ชำระเงินเอง', '83').fundGroup, 'OTHER');
  assert.equal(classifyFundGroup('LGO', 'เบิกตรง อปท.', '21').fundGroup, 'LGO');
  assert.equal(classifyFundGroup('CSCD', 'เบิกจ่ายตรงกรมบัญชีกลาง', '30').fundGroup, 'OFC');
  assert.equal(classifyFundGroup('OFC', 'ข้าราชการ', '20').fundGroup, 'OFC');
  assert.equal(classifyFundGroup('SSS', 'ประกันสังคม', '34').fundGroup, 'SSS');
  assert.equal(classifyFundGroup('UCS', 'PP_OFC', '09').fundGroup, 'UCS');
  assert.equal(classifyFundGroup('', 'PP_OFC', '09').fundGroup, 'UCS');
  assert.equal(classifyFundGroup('UCS', 'PP_อปท.', '13').fundGroup, 'UCS');
  assert.equal(classifyFundGroup('', 'PP_ประกันสังคมในเครือข่าย', '14').fundGroup, 'UCS');
  assert.equal(classifyFundGroup('WEL', 'ผู้สูงอายุ', '89').fundGroup, 'UCS');

  // OFC with only NHSO PP code still triggers missing_ofc_approve (C-305)
  const ofcPpOnly = determineMonitorStage({
    fundGroup: 'OFC',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: false,
    hasAuthCode: true,
    authCode: 'PP998877',
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: '',
  });
  assert.equal(ofcPpOnly.stage, 'incomplete');
  assert.equal(ofcPpOnly.catchupReason, null);

  // LGO OPD without EP close waits in pending_close and does NOT require OFC approve code
  const lgoPendingEp = determineMonitorStage({
    fundGroup: 'LGO',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: false,
    hasAuthCode: false,
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: '',
  });
  assert.equal(lgoPendingEp.stage, 'pending_close');
  assert.equal(lgoPendingEp.catchupReason, null);

  // SSS does NOT require NHSO EP close or KTB Approve Code
  const sssReady = determineMonitorStage({
    fundGroup: 'SSS',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: false,
    hasAuthCode: false,
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: '',
  });
  assert.equal(sssReady.stage, 'ready');
  assert.equal(sssReady.issues.length, 0);

  // Missing drug 24-digit DID (C-565) marks stage incomplete
  const missingDid = determineMonitorStage({
    fundGroup: 'UCS',
    patientType: 'OPD',
    income: 500,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: true,
    hasAuthCode: true,
    missingDrugDidCount: 2,
    closeStatus: 'Y',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: '',
  });
  assert.equal(missingDid.stage, 'incomplete');
  assert.ok(missingDid.issues.some((i) => i.includes('C-565')));
});

test('classifyEncounterUuc separates UUC1 claimable visits from UUC2 non-claimable visits', () => {
  const ucsHerb = classifyEncounterUuc({
    patientType: 'OPD',
    hipdataCode: 'UCS',
    pttype: '89',
    pttypeName: 'บัตรทองใน CUP',
    mainDiagCount: 1,
    hasCloseCode: true,
    checkRow: {
      hipdata_code: 'UCS',
      fund: 'บัตรทองใน CUP',
      pttype: '89',
      serviceType: 'ผู้ป่วยนอก',
      main_diag: 'J00',
      has_herb: 1,
      has_close: 1,
    },
  });
  assert.equal(ucsHerb.uucStatus, 'UUC1');
  assert.ok(ucsHerb.uucFundNotes.some((n) => n.includes('สมุนไพร')));

  const ucsOrdinary = classifyEncounterUuc({
    patientType: 'OPD',
    hipdataCode: 'UCS',
    pttype: '89',
    pttypeName: 'บัตรทองใน CUP',
    mainDiagCount: 1,
    hasCloseCode: true,
    checkRow: {
      hipdata_code: 'UCS',
      fund: 'บัตรทองใน CUP',
      pttype: '89',
      serviceType: 'ผู้ป่วยนอก',
      main_diag: 'J00',
      has_close: 1,
    },
  });
  assert.equal(ucsOrdinary.uucStatus, 'UUC2');
  assert.equal(ucsOrdinary.uucLabel, 'UUC2 ไม่ประสงค์เบิก');

  const ofc = classifyEncounterUuc({
    patientType: 'OPD',
    hipdataCode: 'OFC',
    pttype: '30',
    pttypeName: 'ข้าราชการ',
    mainDiagCount: 1,
    hasCloseCode: false,
  });
  assert.equal(ofc.uucStatus, 'UUC1');

  const sss = classifyEncounterUuc({
    patientType: 'OPD',
    hipdataCode: 'SSS',
    pttype: '40',
    pttypeName: 'ประกันสังคม',
    mainDiagCount: 1,
    hasCloseCode: false,
  });
  assert.equal(sss.uucStatus, 'UUC2');

  const paidInFull = classifyEncounterUuc({
    patientType: 'OPD',
    hipdataCode: 'A1',
    pttype: '10',
    pttypeName: 'ชำระเงินครบ',
    mainDiagCount: 1,
    hasCloseCode: false,
  });
  assert.equal(paidInFull.uucStatus, 'UUC2');

  const ipd = classifyEncounterUuc({
    patientType: 'IPD',
    hipdataCode: 'UCS',
    pttype: '89',
    pttypeName: 'บัตรทอง',
    mainDiagCount: 1,
    hasCloseCode: true,
  });
  assert.equal(ipd.uucStatus, null);
});

test('determineMonitorStage treats LGO received/stuck_his on FDH as sent via e-Claim LGO while keeping UCS stuck_his in catch-up', () => {
  const baseParams = {
    patientType: 'OPD' as const,
    income: 650,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 2,
    hasCloseCode: true,
    hasAuthCode: true,
    closeStatus: 'Y',
    fdhStatus: '',
    repStatus: '',
  };

  const lgoHis = determineMonitorStage({
    ...baseParams,
    fundGroup: 'LGO',
    fdhMessage: 'บันทึกข้อมูลจาก his',
  });
  assert.equal(lgoHis.stage, 'sent');
  assert.equal(lgoHis.stageLabel, 'ส่งแล้ว (เบิกผ่าน e-Claim LGO)');
  assert.equal(lgoHis.catchupReason, null);

  const lgoReceived = determineMonitorStage({
    ...baseParams,
    fundGroup: 'LGO',
    fdhStatus: 'received (บันทึกข้อมูลจาก his)',
    fdhMessage: 'received (บันทึกข้อมูลจาก his)',
  });
  assert.equal(lgoReceived.stage, 'sent');
  assert.equal(lgoReceived.catchupReason, null);

  const ucsHis = determineMonitorStage({
    ...baseParams,
    fundGroup: 'UCS',
    fdhMessage: 'บันทึกข้อมูลจาก his',
  });
  assert.equal(ucsHis.catchupReason, 'stuck_his');

  const ofcHisValid = determineMonitorStage({
    ...baseParams,
    fundGroup: 'OFC',
    hasCloseCode: false,
    hasAuthCode: true,
    authCode: '123456',
    fdhMessage: 'บันทึกข้อมูลจาก his',
  });
  assert.equal(ofcHisValid.stage, 'sent');
  assert.equal(ofcHisValid.stageLabel, 'ส่งแล้ว (เบิกผ่าน CSOP/e-Claim OFC)');
  assert.equal(ofcHisValid.catchupReason, null);

  const ofcHisMissingApprove = determineMonitorStage({
    ...baseParams,
    fundGroup: 'OFC',
    hasCloseCode: false,
    hasAuthCode: false,
    authCode: '',
    fdhMessage: 'บันทึกข้อมูลจาก his',
  });
  assert.equal(ofcHisMissingApprove.stage, 'incomplete');
  assert.equal(ofcHisMissingApprove.catchupReason, null);

  // LGO is submitted via NHSO e-Claim, so unsent/incomplete LGO never enters FDH catch-up queue
  const lgoReadyEclaim = determineMonitorStage({
    ...baseParams,
    fundGroup: 'LGO',
    fdhMessage: 'ยังไม่พบข้อมูลใน FDH',
  });
  assert.equal(lgoReadyEclaim.stage, 'ready');
  assert.equal(lgoReadyEclaim.stageLabel, 'พร้อมส่ง e-Claim (LGO)');
  assert.equal(lgoReadyEclaim.catchupReason, null);

  const lgoIncomplete = determineMonitorStage({
    ...baseParams,
    fundGroup: 'LGO',
    diagCount: 0,
    mainDiagCount: 0,
    fdhMessage: '',
  });
  assert.equal(lgoIncomplete.stage, 'incomplete');
  assert.equal(lgoIncomplete.catchupReason, null);

  // OFC with valid Approve Code is submitted via CSOP/e-Claim, never enters FDH catch-up queue
  const ofcReadyCsop = determineMonitorStage({
    ...baseParams,
    fundGroup: 'OFC',
    hasCloseCode: false,
    hasAuthCode: true,
    authCode: '123456',
    fdhMessage: 'ยังไม่พบข้อมูลใน FDH',
  });
  assert.equal(ofcReadyCsop.stage, 'ready');
  assert.equal(ofcReadyCsop.stageLabel, 'พร้อมส่ง CSOP/e-Claim (OFC)');
  assert.equal(ofcReadyCsop.catchupReason, null);
});

test('validateQuickFixInput validates CID, ICD-10, Approve Code, EP code, and 24-digit drug DID strictly', () => {
  const valid = validateQuickFixInput({
    cid: '1234567890123',
    primaryDiag: ' e11.9 ',
    authCode: 'AB123456',
    closeCode: 'ep261211000123',
    drugDids: [
      { icode: '1000001', did: '123456789012345678901234' },
      { icode: '1000002', did: '' },
    ],
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.normalized.primaryDiag, 'E11.9');
    assert.equal(valid.normalized.closeCode, 'EP261211000123');
    assert.equal(valid.normalized.drugDids.length, 1);
  }

  const badCid = validateQuickFixInput({ cid: '12345' });
  assert.equal(badCid.ok, false);

  const badDiag = validateQuickFixInput({ primaryDiag: '99999' });
  assert.equal(badDiag.ok, false);

  const badEp = validateQuickFixInput({ closeCode: 'PP123456' });
  assert.equal(badEp.ok, false);

  const badDid = validateQuickFixInput({ drugDids: [{ icode: '1000001', did: '12345' }] });
  assert.equal(badDid.ok, false);
});

test('determineMonitorStage clears stale pre-claim warnings when visit is already rep_passed', () => {
  const ofcPaidWithoutAuth = determineMonitorStage({
    fundGroup: 'OFC',
    patientType: 'OPD',
    income: 830,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 2,
    hasCloseCode: false,
    hasAuthCode: false,
    authCode: '',
    closeStatus: '',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: 'PASS',
  });
  assert.equal(ofcPaidWithoutAuth.stage, 'rep_passed');
  assert.equal(ofcPaidWithoutAuth.stageLabel, 'ผ่าน REP / ชดเชยแล้ว');
  assert.equal(ofcPaidWithoutAuth.catchupReason, null);
  assert.equal(ofcPaidWithoutAuth.issues.length, 0);

  const missingExtCause = determineMonitorStage({
    fundGroup: 'UCS',
    patientType: 'OPD',
    income: 450,
    cid: '1234567890123',
    diagCount: 1,
    mainDiagCount: 1,
    chargeCount: 1,
    hasCloseCode: true,
    hasAuthCode: true,
    missingExternalCause: true,
    closeStatus: 'Y',
    fdhStatus: '',
    fdhMessage: '',
    repStatus: '',
  });
  assert.equal(missingExtCause.stage, 'incomplete');
  assert.equal(missingExtCause.catchupReason, 'missing_clinical');
  assert.ok(missingExtCause.issues.some((i) => i.includes('V/W/X/Y')));
});
