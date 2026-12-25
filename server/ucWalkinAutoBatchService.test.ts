import assert from 'node:assert/strict';
import test from 'node:test';
import {
  UC_WALKIN_START_DATE,
  getUcWalkinBatchConfig,
  getUcWalkinBatchDateRange,
  startUcWalkinBatchScheduler,
  stopUcWalkinBatchScheduler,
} from './ucWalkinAutoBatchService.js';
import { closeDatabasePools } from './db/connection.js';

test('UC WALKIN batch date range uses Asia/Bangkok calendar date instead of UTC', () => {
  // 2026-05-10T18:30:00.000Z is 2026-05-11 01:30 ICT (next day in Bangkok)
  const earlyMorningBangkok = new Date('2026-05-10T18:30:00.000Z');
  const range = getUcWalkinBatchDateRange(10, earlyMorningBangkok);
  assert.equal(range.endDate, '2026-05-11');
  assert.equal(range.startDate, '2026-05-01');

  // Clamps startDate to UC_WALKIN_START_DATE floor
  const clamped = getUcWalkinBatchDateRange(365, new Date('2025-01-01T00:00:00.000Z'));
  assert.equal(clamped.startDate, UC_WALKIN_START_DATE);
});

test('UC WALKIN batch config defaults and bounds', async (t) => {
  t.after(async () => {
    stopUcWalkinBatchScheduler();
    await closeDatabasePools();
  });
  const config = await getUcWalkinBatchConfig();
  assert.equal(typeof config.enabled, 'boolean');
  assert.ok(config.intervalMinutes >= 5 && config.intervalMinutes <= 1440);
  assert.ok(config.scanDays >= 1 && config.scanDays <= 365);
  assert.equal(typeof config.autoFixClinical, 'boolean');
  assert.equal(typeof config.autoInsertWalkin, 'boolean');

  // Concurrent start + immediate stop should not throw or leave timers hanging
  startUcWalkinBatchScheduler();
  startUcWalkinBatchScheduler();
  stopUcWalkinBatchScheduler();
});
