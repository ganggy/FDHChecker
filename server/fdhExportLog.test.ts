import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolConnection } from 'mysql2/promise';
import { loadFdhExportLog, mergeFdhExportStatus, saveFdhExportLog, type FdhSendStatus } from './fdhExportLog.js';

const fake = (rows: unknown[] = []) => {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const connection = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values });
      return [rows];
    },
  } as unknown as Pick<PoolConnection, 'query'>;
  return { connection, calls };
};
const row = (vn: string, patient_type: string, sent_at: string, sent_today = 0) =>
  ({ vn, patient_type, sent_at, sent_today, note: `ส่งออก ${patient_type}` });
const status = (sent_at: string, text: string): FdhSendStatus => ({ sent_at, status: text, uid: '', sent_today: false });

test('an export is stored once per visit in its own table, never in the MOPH Claim table', async () => {
  const { connection, calls } = fake();
  const vns = Array.from({ length: 501 }, (_, i) => `DEMO${i}`);
  await saveFdhExportLog(connection, { vns: [...vns, 'DEMO0', ' ', ''], patientType: 'ipd', note: 'ทดสอบ' });
  const inserts = calls.filter((call) => call.sql.includes('INSERT INTO fdh_export_log'));
  assert.deepEqual(inserts.map((call) => call.values.length / 3), [500, 1]);
  assert.deepEqual(inserts[0].values.slice(0, 3), ['DEMO0', 'IPD', 'ทดสอบ']);
  assert.ok(calls.every((call) => !call.sql.includes('mophclaim_send')));
});

test('an empty export writes nothing', async () => {
  const { connection, calls } = fake();
  await saveFdhExportLog(connection, { vns: ['', ' '] });
  assert.equal(calls.length, 0);
});

test('inpatient exports are found by AN and do not mark the outpatient visit with the same VN', async () => {
  const admissions = [{ an: 'AN1', vn: 'V1' }];
  const ipd = await loadFdhExportLog(fake([row('V1', 'IPD', '2026-12-27 10:00:00', 1)]).connection, ['V1'], admissions);
  assert.deepEqual([...ipd.keys()], ['an:AN1']);
  assert.equal(ipd.get('an:AN1')?.sent_today, true);
  const opd = await loadFdhExportLog(fake([row('V1', 'OPD', '2026-12-27 10:00:00')]).connection, ['V1'], admissions);
  assert.deepEqual([...opd.keys()], ['vn:V1']);
  const both = await loadFdhExportLog(fake([row('V1', 'ALL', '2026-12-26 10:00:00'), row('V1', 'OPD', '2026-12-25 10:00:00')]).connection, ['V1'], admissions);
  assert.equal(both.get('vn:V1')?.status, 'ส่งออก ALL');
  assert.equal(both.get('an:AN1')?.status, 'ส่งออก ALL');
});

test('no visit codes means no query', async () => {
  const { connection, calls } = fake();
  assert.equal((await loadFdhExportLog(connection, [], [])).size, 0);
  assert.equal(calls.length, 0);
});

test('an export replaces an older rejection but not a newer answer or a passed claim', () => {
  const exported = status('2026-12-27 10:00:00', 'ส่งออก 16 แฟ้ม (ZIP)');
  assert.equal(mergeFdhExportStatus(undefined, exported), exported);
  assert.equal(mergeFdhExportStatus(status('2026-12-26 09:00:00', 'ปฏิเสธ'), exported), exported);
  const newer = status('2026-12-27 11:00:00', 'ปฏิเสธ');
  assert.equal(mergeFdhExportStatus(newer, exported), newer);
  const passed = status('2026-12-20 09:00:00', 'ผ่านการตรวจสอบ');
  assert.equal(mergeFdhExportStatus(passed, exported), passed);
});
