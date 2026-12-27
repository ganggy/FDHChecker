import assert from 'node:assert/strict';
import test from 'node:test';
import { bangkokDate, bangkokDateTime, bangkokMonthRange, sqlDateText } from '../src/utils/dateUtils.js';
import { validateUcWalkinRange } from './ucOutsideCupWalkin.js';

const thai = (value: string) => new Date(`${value}+07:00`);

test('Thai date is correct before and after 07:00 on the first day of a month', () => {
  for (const time of ['00:00:00', '06:30:00', '06:59:59', '07:00:00', '09:00:00', '23:59:59']) {
    const now = thai(`2026-11-01T${time}`);
    assert.equal(bangkokDate(now), '2026-11-01', time);
    assert.equal(bangkokDateTime(now), `2026-11-01 ${time}`);
    assert.deepEqual(bangkokMonthRange(0, now), { start: '2026-11-01', end: '2026-11-30' });
    assert.deepEqual(bangkokMonthRange(-1, now), { start: '2026-10-01', end: '2026-10-31' });
  }
  assert.equal(bangkokDate(thai('2026-10-31T23:59:59')), '2026-10-31');
});

test('month range crosses years and leap months', () => {
  assert.deepEqual(bangkokMonthRange(-1, thai('2027-01-01T06:30:00')), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(bangkokMonthRange(-1, thai('2028-03-31T06:30:00')), { start: '2028-02-01', end: '2028-02-29' });
});

test('a DATE value from the MySQL driver keeps its own day', () => {
  assert.equal(sqlDateText(new Date(2026, 9, 5)), '2026-10-05');
  assert.equal(sqlDateText('2026-10-05T00:00:00'), '2026-10-05');
  assert.equal(sqlDateText(null), '');
  assert.equal(sqlDateText(new Date(Number.NaN)), '');
});

test('WALKIN range accepts today during the first morning hours of a month', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: thai('2026-11-01T06:30:00') });
  assert.deepEqual(validateUcWalkinRange('2026-11-01', undefined), { startDate: '2026-11-01', endDate: '2026-11-01' });
  assert.deepEqual(validateUcWalkinRange('2026-10-01', '2099-12-31'), { startDate: '2026-10-01', endDate: '2026-11-01' });
});
