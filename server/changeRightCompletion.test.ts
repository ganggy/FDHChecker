import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessChangeRightCompletion,
  evaluateImmediateChangeRightWindow,
  type ChangeRightCompletionSnapshot,
} from './changeRightCompletion.js';

const baseSnapshot = (overrides: Partial<ChangeRightCompletionSnapshot> = {}): ChangeRightCompletionSnapshot => ({
  vn: '691109000223',
  hn: '00001',
  an: '',
  serviceDate: '2026-11-09',
  pttype: '89',
  hipdataCode: 'UCS',
  hospmain: '11101',
  hospitalCode: '11101',
  beginDate: '2026-11-09',
  daysSinceBegin: 0,
  ucaeCode: 'C',
  hadPrevOtherHmain: true,
  prevHospmain: '10710',
  prevHipdataCode: 'UCS',
  zeroPriceWalkinCount: 0,
  zeroPriceWalkinIcodes: [],
  nhsoRightConfirmed: false,
  ...overrides,
});

test('evaluateImmediateChangeRightWindow accepts the begin date and the following day, on any day of the month', () => {
  for (const [begin, service, last] of [
    ['2026-11-09', '2026-11-09', '2026-11-10'],
    ['2026-11-09', '2026-11-10', '2026-11-10'],
    ['2026-11-15', '2026-11-15', '2026-11-16'],
    ['2026-11-28', '2026-11-29', '2026-11-29'],
    ['2026-12-31', '2027-01-01', '2027-01-01'],
    ['2028-02-28', '2028-02-29', '2028-02-29'],
  ]) {
    const res = evaluateImmediateChangeRightWindow(begin, service);
    assert.equal(res.valid, true, `${begin} -> ${service}`);
    assert.equal(res.lastEligibleDate, last);
  }
});

test('evaluateImmediateChangeRightWindow rejects later, earlier, and invalid dates', () => {
  const late = evaluateImmediateChangeRightWindow('2026-11-09', '2026-11-11');
  assert.equal(late.valid, false);
  assert.match(late.reason, /2026-11-10/);
  assert.equal(evaluateImmediateChangeRightWindow('2026-11-09', '2026-11-08').valid, false);
  assert.equal(evaluateImmediateChangeRightWindow('', '2026-11-08').valid, false);
  assert.equal(evaluateImmediateChangeRightWindow('2026-02-30', '2026-03-01').valid, false);
});

test('assessChangeRightCompletion marks visit ready when UCAE=C, own HMAIN, and no WALKIN', () => {
  const res = assessChangeRightCompletion(baseSnapshot());
  assert.equal(res.ready, true);
  assert.equal(res.canComplete, false);
  assert.deepEqual(res.missing, []);
  assert.deepEqual(res.blockers, []);
});

test('assessChangeRightCompletion sets missing UCAE=C only after the NHSO right check is confirmed', () => {
  const missingC = { ucaeCode: '', beginDate: '2026-11-09', serviceDate: '2026-11-10', daysSinceBegin: 1 };
  const unconfirmed = assessChangeRightCompletion(baseSnapshot(missingC));
  assert.equal(unconfirmed.canComplete, false);
  assert.match(unconfirmed.blockers.join(' '), /เปลี่ยนหน่วยบริการเกิดสิทธิทันที/);

  const confirmed = assessChangeRightCompletion(baseSnapshot({ ...missingC, nhsoRightConfirmed: true }));
  assert.equal(confirmed.canComplete, true);
  assert.equal(confirmed.needsUcaeC, true);
  assert.equal(confirmed.withinImmediateWindow, true);

  const noHistory = assessChangeRightCompletion(baseSnapshot({
    ...missingC, hadPrevOtherHmain: false, prevHospmain: '', prevHipdataCode: '', nhsoRightConfirmed: true,
  }));
  assert.equal(noHistory.canComplete, true);
});

test('assessChangeRightCompletion blocks missing UCAE=C after the next day even when confirmed', () => {
  const late = assessChangeRightCompletion(baseSnapshot({
    ucaeCode: '', beginDate: '2026-11-09', serviceDate: '2026-11-11', daysSinceBegin: 2, nhsoRightConfirmed: true,
  }));
  assert.equal(late.canComplete, false);
  assert.equal(late.withinImmediateWindow, false);
  assert.match(late.blockers[0] || '', /2026-11-10/);
});

test('assessChangeRightCompletion allows cleaning conflicting zero-price WALKIN even when UCAE=C already set', () => {
  const res = assessChangeRightCompletion(baseSnapshot({
    ucaeCode: 'C',
    beginDate: '2026-04-01',
    serviceDate: '2026-11-09',
    daysSinceBegin: 200,
    hadPrevOtherHmain: false,
    zeroPriceWalkinCount: 1,
    zeroPriceWalkinIcodes: ['3010982'],
  }));
  assert.equal(res.ready, false);
  assert.equal(res.canComplete, true);
  assert.equal(res.needsUcaeC, false);
  assert.equal(res.needsWalkinCleanup, true);
});

test('assessChangeRightCompletion blocks IPD, non-UC, and foreign HMAIN visits', () => {
  const ipd = assessChangeRightCompletion(baseSnapshot({ an: '690001', ucaeCode: '' }));
  assert.equal(ipd.canComplete, false);

  const nonUc = assessChangeRightCompletion(baseSnapshot({ hipdataCode: 'OFC', ucaeCode: '' }));
  assert.equal(nonUc.canComplete, false);

  const foreign = assessChangeRightCompletion(baseSnapshot({ hospmain: '10710', ucaeCode: '' }));
  assert.equal(foreign.canComplete, false);
});
