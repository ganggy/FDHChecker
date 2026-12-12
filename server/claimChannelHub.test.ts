import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyClaimChannels,
  computeMonthlyDelta,
  getThaiFiscalYearRange,
  isTrueDenyErrorCode,
  resolveDenyErrorExplanation,
  type HubVisitRecord,
} from './claimChannelHubService.js';

const baseVisit = (overrides: Partial<HubVisitRecord>): HubVisitRecord => ({
  visitCode: 'V001',
  vn: 'V001',
  an: '',
  hn: '000001',
  patientName: 'ผู้ป่วย ทดสอบ',
  serviceDate: '2026-11-10',
  patientType: 'OPD',
  pttype: '89',
  pttypeName: 'บัตรทอง',
  hipdataCode: 'UCS',
  pcode: 'UC',
  ucFlag: 'Y',
  hospmain: '11101',
  mainDep: '001',
  wardName: '',
  pdx: 'J069',
  allDx: 'J069',
  income: 450,
  adjrw: 0,
  hasThaiMed: false,
  hasDental: false,
  hasRefer: false,
  hasUcep: false,
  hasCannabis: false,
  hasHerbal: false,
  hasHearingItem: false,
  hasThyroidItem: false,
  hasPpfsItem: false,
  hasVaccineItem: false,
  hasAiCxr: false,
  hasDialysis: false,
  hasVascularAccess: false,
  hasEpClose: false,
  hasMophSent: false,
  hasFdhSent: false,
  isIncomplete: false,
  ...overrides,
});

test('getThaiFiscalYearRange resolves BE fiscal years to CE Oct-Sep bounds', () => {
  assert.deepEqual(getThaiFiscalYearRange(2570), {
    startDate: '2026-10-01',
    endDate: '2027-09-30',
  });
  assert.deepEqual(getThaiFiscalYearRange(2569), {
    startDate: '2025-10-01',
    endDate: '2026-09-30',
  });
});

test('classifyClaimChannels enforces DMIS > National > E-Claim > 43Files > Platforms priority and tracks overlaps', () => {
  const visits: HubVisitRecord[] = [
    // Matches DMIS (#16 kidney_palliative N189) AND E-Claim (#5 refer_service) AND Platforms (#24 moph_dmht_epi E119)
    baseVisit({ visitCode: 'V1', pdx: 'N189', allDx: 'N189,E119', hasRefer: true }),
    // Matches 43 Files (#1 thai_med) AND Platforms (#26 herbal_substitute)
    baseVisit({ visitCode: 'V2', hasThaiMed: true, hasHerbal: true }),
    // Matches National (#14 tb_fund A150) AND E-Claim (#5 refer_service)
    baseVisit({ visitCode: 'V3', pdx: 'A150', allDx: 'A150', hasRefer: true }),
    // Unmatched UCS OPD -> falls into ucs_capitation
    baseVisit({ visitCode: 'V4', pdx: 'J069', hipdataCode: 'UCS' }),
    // Unmatched IPD OFC -> falls into ofc_csop
    baseVisit({ visitCode: 'A1', vn: '', an: 'A1', patientType: 'IPD', hipdataCode: 'OFC', pttypeName: 'ข้าราชการ' }),
  ];

  const result = classifyClaimChannels(visits, '11101');
  assert.equal(result.totalVisits, 5);
  assert.equal(result.opdCount, 4);
  assert.equal(result.ipdCount, 1);
  assert.equal(result.inChannelCount, 3);
  assert.equal(result.nonChannelCount, 2);
  assert.equal(result.exactReconciled, true);

  const byKey = new Map(result.channels.map((c) => [c.key, c]));
  assert.equal(byKey.get('kidney_palliative')?.count, 1);
  assert.equal(byKey.get('thai_med')?.count, 1);
  assert.equal(byKey.get('tb_fund')?.count, 1);
  // Overlaps counted for runner-up matches
  assert.equal(byKey.get('refer_service')?.overlapCount, 2);
  assert.equal(byKey.get('herbal_substitute')?.overlapCount, 1);
  assert.equal(byKey.get('moph_dmht_epi')?.overlapCount, 1);

  const otherByKey = new Map(result.otherFunds.map((f) => [f.key, f]));
  assert.equal(otherByKey.get('ucs_capitation')?.count, 1);
  assert.equal(otherByKey.get('ofc_csop')?.count, 1);
});

test('computeMonthlyDelta suppresses partial months and flips improvement direction for lower-is-better metrics', () => {
  assert.equal(computeMonthlyDelta(500, 400, { isCurrentPartial: true }), null);
  assert.deepEqual(computeMonthlyDelta(2_400_000, 1_690_000, { isCurrentPartial: false }), {
    text: '▲ 42%',
    direction: 'up',
    isImprovement: true,
  });
  // Higher denyC is bad (isImprovement: false)
  assert.deepEqual(computeMonthlyDelta(317_516, 197_529, { isCurrentPartial: false, lowerIsBetter: true }), {
    text: '▲ 61%',
    direction: 'up',
    isImprovement: false,
  });
  // Percent point delta
  assert.deepEqual(computeMonthlyDelta(5.4, 4.3, { isCurrentPartial: false, isPercentPoint: true }), {
    text: '▲ 1.1 จุด',
    direction: 'up',
    isImprovement: true,
  });
});

test('isTrueDenyErrorCode excludes W* warnings, CheckCode headers, 0-baht rows, and paid claims', () => {
  assert.equal(isTrueDenyErrorCode('W07', 29910, 0), false);
  assert.equal(isTrueDenyErrorCode('W01,W05,W07,W09', 20521, 0), false);
  assert.equal(isTrueDenyErrorCode('CheckCode', 500, 0), false);
  assert.equal(isTrueDenyErrorCode('S01,T02', 0, 0), false);
  assert.equal(isTrueDenyErrorCode('832,837', 5000, 1200), false);
  assert.equal(isTrueDenyErrorCode('832,837', 664644, 0), true);
  assert.equal(isTrueDenyErrorCode('832,837', 22250.25, 0, 'A'), false);
  assert.equal(isTrueDenyErrorCode('251,837', 7806, 0, 'C'), true);
  assert.equal(isTrueDenyErrorCode('565', 146398, 0), true);
  assert.equal(isTrueDenyErrorCode('W05,832', 4500, 0), true);
});

test('resolveDenyErrorExplanation prioritizes SSO raw_data details and resolves NHSO catalog codes', () => {
  const mockCatalog = {
    '832': { type: 'C', description: 'คำอธิบาย สปสช. 832', guide: 'แนวทาง สปสช. 832' },
    '514': { type: 'C', description: 'ไม่พบข้อมูลรหัสหัตถการ', guide: 'ตรวจสอบ ICD-9-CM' },
    '518': { type: 'C', description: 'ข้อมูลค่ารักษาพยาบาลไม่ถูกต้อง', guide: 'ตรวจสอบรายการค่าใช้จ่าย' },
    'W07': { type: 'W', description: 'คำเตือน W07', guide: 'ตรวจสอบเพิ่มเติม' },
  };

  // SSO SIGNREP must use raw_data['รายละเอียดข้อผิดพลาด'], never mismatched NHSO 832
  const ssoExplained = resolveDenyErrorExplanation({
    errorcode: '644,832,837',
    filename: '11101_SIGNREP_10157.ZIP [11101_SIGNSUP_10157.REP]',
    rawData: JSON.stringify({
      รายละเอียดข้อผิดพลาด: 'วันเวลา เริ่ม(in) และ/หรือ สิ้นสุด(out) ของหัตถการอยู่นอกช่วงการอยู่รพ.',
    }),
    catalog: mockCatalog,
  });
  assert.match(ssoExplained.description, /อยู่นอกช่วงการอยู่รพ/);
  assert.doesNotMatch(ssoExplained.description, /สปสช/);
  assert.ok(ssoExplained.guide.includes('SIGNREP'));

  // SSO SIGNREP without Thai raw description avoids NHSO 832 mismatch
  const ssoNoDesc = resolveDenyErrorExplanation({
    errorcode: '251,837',
    filename: '11101_SIGNREP_10166.ZIP',
    rawData: JSON.stringify({ raw_data: 'C (251,837,)' }),
    catalog: mockCatalog,
  });
  assert.match(ssoNoDesc.description, /251, 837/);
  assert.doesNotMatch(ssoNoDesc.description, /สปสช/);

  // NHSO e-Claim single code + warning skips W* warning token
  const nhsoCombined = resolveDenyErrorExplanation({
    errorcode: '518,W07',
    filename: 'eclaim_11101_OP_25691201.xls',
    catalog: mockCatalog,
  });
  assert.equal(nhsoCombined.description, 'ข้อมูลค่ารักษาพยาบาลไม่ถูกต้อง');
  assert.equal(nhsoCombined.guide, 'ตรวจสอบรายการค่าใช้จ่าย');

  // NHSO e-Claim real catalog lookup without mock catalog
  const realCatalog514 = resolveDenyErrorExplanation({
    errorcode: '514',
    filename: 'eclaim_11101_IP_25691201.xls',
  });
  assert.ok(realCatalog514.description.length > 0);
});
