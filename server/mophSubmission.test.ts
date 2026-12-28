import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeMophResult, shouldDeselectMophRow, summarizeMophResults } from '../src/utils/mophActionResult.js';
import { MOPH_UNKNOWN_FLAG, processMophRows, type MophReply } from './mophSubmission.js';

type Saved = { flag: string | null; note: string | null; uid?: string };

const createTable = (initial: Record<string, Saved> = {}, failOn = '') => {
  const rows = new Map(Object.entries(initial));
  const key = (vn: unknown, type: unknown) => `${vn}|${type}`;
  const query = async (sql: string, values: unknown[] = []) => {
    if (failOn && sql.includes(failOn)) throw new Error('demo database failure');
    if (sql.startsWith('SELECT flag')) {
      const row = rows.get(key(values[0], values[1]));
      return [row ? [row] : []];
    }
    if (sql.startsWith('INSERT IGNORE')) {
      const [vn, type, flag, note] = values;
      if (rows.has(key(vn, type))) return [{ affectedRows: 0 }];
      rows.set(key(vn, type), { flag: String(flag), note: String(note) });
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('UPDATE mophclaim_send SET senddate')) {
      const [flag, note, vn, type] = values;
      const row = rows.get(key(vn, type));
      if (!row || ['Y', 'C', MOPH_UNKNOWN_FLAG].includes(row.flag || '')) return [{ affectedRows: 0 }];
      rows.set(key(vn, type), { flag: String(flag), note: String(note) });
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('UPDATE mophclaim_send SET flag')) {
      const [flag, note, vn, type] = values as Array<string | null>;
      rows.set(key(vn, type), { flag, note });
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('DELETE FROM mophclaim_send')) {
      if (rows.get(key(values[0], values[1]))?.flag === values[2]) rows.delete(key(values[0], values[1]));
      return [{}];
    }
    if (sql.startsWith('REPLACE INTO mophclaim_send')) {
      const [vn, type, flag, uid, note] = values as string[];
      rows.set(key(vn, type), { flag, uid, note });
      return [{}];
    }
    throw new Error('unexpected fixture query');
  };
  return { rows, connection: { query }, flags: () => [...rows].map(([k, row]) => `${k}=${row.flag}`).join() };
};

const accepted = (uid = 'DEMO-UID'): MophReply =>
  ({ status: 200, json: { code: 200, message: 'success', data: { transaction_uid: uid } } });
const timeout = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
const refused = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };

const createSender = (replies: Record<string, () => MophReply | Promise<MophReply>> = {}) => {
  const sent: string[] = [];
  const jobs = (...vns: string[]) => vns.map((vn) => ({
    vn, type: 'DM', post: async () => { sent.push(vn); return (replies[vn] || (() => accepted()))(); },
  }));
  return { sent, jobs };
};
const outcomes = (results: Array<{ outcome: string }>) => results.map((row) => row.outcome);

test('a timeout on one row keeps every result, and sending again repeats nothing already sent', async () => {
  const table = createTable();
  const { sent, jobs } = createSender({ V2: timeout });
  const first = await processMophRows(table.connection, 'send', jobs('V1', 'V2', 'V3'));
  assert.deepEqual(outcomes(first), ['saved', 'unknown', 'saved']);
  assert.equal(table.flags(), 'V1|DM=Y,V2|DM=U,V3|DM=Y');
  assert.equal(first[0].transaction_uid, 'DEMO-UID');

  const second = await processMophRows(table.connection, 'send', jobs('V1', 'V2', 'V3', 'V4'));
  assert.deepEqual(outcomes(second), ['skipped', 'unknown', 'skipped', 'saved']);
  assert.deepEqual(sent, ['V1', 'V2', 'V3', 'V4']);
});

test('the same row clicked twice at once goes out once', async () => {
  const table = createTable();
  let answer = () => {};
  const { sent, jobs } = createSender({ V1: () => new Promise((resolve) => { answer = () => resolve(accepted()); }) });
  const first = processMophRows(table.connection, 'send', jobs('V1'));
  const second = await processMophRows(table.connection, 'send', jobs('V1'));
  const check = await processMophRows(table.connection, 'check', jobs('V1'));
  while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve));
  answer();
  assert.deepEqual(outcomes([...(await first), ...second, ...check]), ['saved', 'skipped', 'skipped']);
  assert.deepEqual(sent, ['V1']);
});

test('a row that never left or was refused by MOPH can be sent again', async () => {
  const table = createTable({ 'V3|DM': { flag: null, note: 'older note' } });
  const { jobs } = createSender({
    V1: refused,
    V2: () => ({ status: 400, json: { code: 400, message: 'demo invalid data' } }),
    V3: refused,
  });
  const results = await processMophRows(table.connection, 'send', jobs('V1', 'V2', 'V3'));
  assert.deepEqual(outcomes(results), ['not_sent', 'rejected', 'not_sent']);
  assert.equal(results[1].message, 'demo invalid data');
  assert.deepEqual([...table.rows], [['V3|DM', { flag: null, note: 'older note' }]]);
});

test('a gateway answer without a MOPH reply counts as unknown', async () => {
  for (const reply of [{ status: 504, json: { message: 'gateway' } }, { status: 500, json: { message: '<html>' } }]) {
    const table = createTable();
    const { jobs } = createSender({ V1: () => reply });
    assert.deepEqual(outcomes(await processMophRows(table.connection, 'send', jobs('V1'))), ['unknown']);
  }
  const table = createTable();
  const { jobs } = createSender({ V1: () => ({ status: 500, json: { code: 500, message: 'demo rejected' } }) });
  assert.deepEqual(outcomes(await processMophRows(table.connection, 'send', jobs('V1'))), ['rejected']);
});

test('checking an unknown row settles it, allows sending again, or leaves it unknown', async () => {
  const unknown = { flag: MOPH_UNKNOWN_FLAG, note: '' };
  const table = createTable({ 'V1|DM': unknown, 'V2|DM': unknown, 'V3|DM': unknown, 'V4|DM': unknown });
  const { jobs } = createSender({
    V1: () => ({ status: 200, json: { code: 400, message: 'DM patient unable to claim' } }),
    V2: () => ({ status: 200, json: { code: 404, message: 'demo no record' } }),
    V3: () => ({ status: 401, json: { message: 'demo token expired' } }),
    V4: timeout,
  });
  const results = await processMophRows(table.connection, 'check', jobs('V1', 'V2', 'V3', 'V4'));
  assert.deepEqual(outcomes(results), ['saved', 'resendable', 'failed', 'failed']);
  assert.equal(table.flags(), 'V1|DM=Y,V3|DM=U,V4|DM=U');
  assert.match(results[1].message, /demo no record/);
});

test('sending stops after two rows in a row without a reply', async () => {
  const table = createTable();
  const { sent, jobs } = createSender({ V1: timeout, V3: timeout, V4: timeout });
  const results = await processMophRows(table.connection, 'send', jobs('V1', 'V2', 'V3', 'V4', 'V5', 'V6'));
  assert.deepEqual(outcomes(results), ['unknown', 'saved', 'unknown', 'unknown', 'skipped', 'skipped']);
  assert.deepEqual(sent, ['V1', 'V2', 'V3', 'V4']);
});

test('a row is not sent when it cannot be reserved, and stays unknown when the reply cannot be saved', async (t) => {
  t.mock.method(console, 'error', () => {});
  const blocked = createSender();
  assert.deepEqual(outcomes(await processMophRows(createTable({}, 'INSERT').connection, 'send', blocked.jobs('V1'))), ['failed']);
  assert.deepEqual(blocked.sent, []);

  const table = createTable({}, 'REPLACE');
  assert.deepEqual(outcomes(await processMophRows(table.connection, 'send', createSender().jobs('V1'))), ['unknown']);
  assert.equal(table.flags(), 'V1|DM=U');
});

test('the screens show unknown rows and keep the selection when a check fails', () => {
  assert.equal(mergeMophResult({ moph: 'U' }, { outcome: 'resendable', flag: '' }).moph, '');
  assert.equal(mergeMophResult({ moph: '' }, { outcome: 'unknown', flag: 'U' }).moph, 'U');
  assert.equal(shouldDeselectMophRow({ outcome: 'failed', flag: 'U' }), false);
  assert.equal(shouldDeselectMophRow({ outcome: 'unknown', flag: 'U' }), true);
  const { notice, warning } = summarizeMophResults('ส่ง', [{ outcome: 'saved' }, { outcome: 'unknown', flag: 'U' }, { outcome: 'rejected' }]);
  assert.match(notice, /1 จาก 3/);
  assert.match(warning, /ไม่ทราบผล 1 รายการ/);
  assert.equal(summarizeMophResults('ส่ง', [{ outcome: 'saved' }]).warning, '');
});
