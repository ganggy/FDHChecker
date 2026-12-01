import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFdhMessageState, determineMonitorStage } from './dailyClaimMonitorService.js';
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
  assert.equal(ofcMissingApprove.catchupReason, 'missing_ofc_approve');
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
