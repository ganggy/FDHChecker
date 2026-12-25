import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDifferentServers, readBackupConfig, readRehearsalConfig } from './repstmRehearsalGuard.js';
import { relabelStatementBatchAsRep } from './repositories/receivables.repository.js';
import type { HospitalConnection } from './hospitalDatabase.js';
import { closeDatabasePools } from './db/connection.js';

test.after(() => closeDatabasePools());

const env = {
  HOSXP_HOST: 'live.test', REHEARSAL_DB_HOST: 'copy.test', REHEARSAL_DB_NAME: 'hos_rehearsal', REHEARSAL_DB_USER: 'tester',
} as NodeJS.ProcessEnv;

test('accepts only a separate server and a *_rehearsal database', () => {
  assert.equal(readRehearsalConfig(env).database, 'hos_rehearsal');
  assert.throws(() => readRehearsalConfig({ ...env, REHEARSAL_DB_NAME: 'hos' }), /_rehearsal/);
  assert.throws(() => readRehearsalConfig({ ...env, REHEARSAL_DB_HOST: 'LIVE.test' }), /ฐานจริง/);
  assert.throws(() => readRehearsalConfig({ ...env, REPSTM_HOST: 'copy.test' }), /ฐานจริง/);
  assert.throws(() => readRehearsalConfig({}), /REHEARSAL_DB_HOST/);
});

test('accepts a backup only under a dated backup name on a separate server', () => {
  assert.equal(readBackupConfig(env, 'hos_backup_20261224').database, 'hos_backup_20261224');
  assert.throws(() => readBackupConfig(env, 'hos'), /_backup_/);
  assert.throws(() => readBackupConfig(env, 'hos_rehearsal'), /_backup_/);
  assert.throws(() => readBackupConfig({ ...env, REHEARSAL_DB_HOST: 'live.test' }, 'hos_backup_20261224'), /ฐานจริง/);
});

test('stops when both connections reach the same server, or it cannot tell', () => {
  const id = (hostname: string) => ({ hostname, port: '3306', datadir: '/data/' });
  assert.doesNotThrow(() => assertDifferentServers(id('copy'), id('live')));
  assert.throws(() => assertDifferentServers(id('LIVE'), id('live')), /เครื่องเดียวกัน/);
  assert.throws(() => assertDifferentServers(id(''), id('live')), /ยืนยันไม่ได้/);
});

const fakeConnection = (type: string, sameHash: boolean) => {
  const writes: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    if (/^SELECT sheet_name/.test(sql)) return [type === 'STM' ? [{ sheet_name: 'Detail', is_subfile: 0 }] : []];
    if (/^SELECT row_no/.test(sql)) return [[{ row_no: 1, raw_data: '{"TRAN_ID":"100000001"}' }]];
    if (/^SELECT id/.test(sql)) return [sameHash ? [{ id: 1 }] : []];
    writes.push({ sql, params });
    return [{ affectedRows: 1 }];
  };
  return { connection: { query } as unknown as HospitalConnection, writes };
};

test('relabels a batch and its rows, and keeps the hash unique', async () => {
  const plain = fakeConnection('STM', false);
  const clash = fakeConnection('STM', true);
  assert.equal(await relabelStatementBatchAsRep(plain.connection, 7), true);
  assert.equal(await relabelStatementBatchAsRep(clash.connection, 7), true);
  assert.equal(plain.writes.length, 4);
  assert.ok(plain.writes.every((write) => /^UPDATE repstm_import_(row|batch)/.test(write.sql.trim()) && write.params.includes(7)));
  assert.notEqual(plain.writes[3].params[0], clash.writes[3].params[0]);
});

test('does nothing to a batch that is already REP', async () => {
  const done = fakeConnection('REP', false);
  assert.equal(await relabelStatementBatchAsRep(done.connection, 7), false);
  assert.equal(done.writes.length, 0);
});
