import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteIpdWalkinItems, excludeIcodesSql, filterIpdWalkinFromAdp, findIpdWalkinItems, isWalkinAdpItem } from './ipdWalkinClean.js';

test('isWalkinAdpItem correctly identifies WALKIN items', () => {
  assert.equal(isWalkinAdpItem('WALKIN'), true);
  assert.equal(isWalkinAdpItem('walkin'), true);
  assert.equal(isWalkinAdpItem('WALKIN_FEE'), true);
  assert.equal(isWalkinAdpItem('55020', '3002598', '3002598'), true);
  assert.equal(isWalkinAdpItem('', '3002598', '3002598'), true);
  assert.equal(isWalkinAdpItem('3002598', '', '3002598'), true);

  assert.equal(isWalkinAdpItem('55021', '3001234', '3002598'), false);
  assert.equal(isWalkinAdpItem('S1801'), false);
  assert.equal(isWalkinAdpItem(''), false);
});

test('filterIpdWalkinFromAdp removes WALKIN from IPD export', () => {
  const adpRows = [
    { HN: '001', AN: '6700001', CODE: 'WALKIN', RATE: 0 },
    { HN: '001', AN: '6700001', CODE: '55020', _ICODE: '3002598', RATE: 0 },
    { HN: '001', AN: '6700001', CODE: '55021', RATE: 100 },
    { HN: '002', AN: '', CODE: 'WALKIN', RATE: 0 },
  ];

  // IPD export
  const ipdFiltered = filterIpdWalkinFromAdp(adpRows, { isIpdExport: true, walkinIcode: '3002598' });
  assert.equal(ipdFiltered.length, 1);
  assert.equal(ipdFiltered[0].CODE, '55021');

  // Any row with AN should have WALKIN removed even if isIpdExport is false
  const genericFiltered = filterIpdWalkinFromAdp(adpRows, { isIpdExport: false, walkinIcode: '3002598' });
  assert.equal(genericFiltered.length, 2);
  assert.equal(genericFiltered.some(r => r.AN === '6700001' && r.CODE === 'WALKIN'), false);
  assert.equal(genericFiltered.some(r => r.AN === '6700001' && r._ICODE === '3002598'), false);
  // OPD row without AN preserved
  assert.equal(genericFiltered.some(r => r.AN === '' && r.CODE === 'WALKIN'), true);
});

const walkinItem = (guid: string) => ({ hos_guid: guid, an: '690000001', vn: '', hn: '900001', icode: '3009999', item_name: 'WALKIN', rxdate: '2026-12-01', qty: 1, unitprice: 0, sum_price: 0 });

const fakeConnection = (items: unknown[], failOn?: RegExp) => {
  const log: string[] = [];
  const connection = {
    query: async (sql: string) => {
      const text = sql.trim();
      log.push(text.split(/\s+/).slice(0, 3).join(' '));
      if (failOn?.test(text)) throw new Error('synthetic failure');
      if (/^SELECT icode/.test(text)) return [[{ icode: '3009999' }], []];
      if (/^SELECT opi/.test(text)) return [items, []];
      if (/^DELETE/.test(text)) return [{ affectedRows: items.length }, []];
      return [[], []];
    },
    beginTransaction: async () => { log.push('BEGIN'); },
    commit: async () => { log.push('COMMIT'); },
    rollback: async () => { log.push('ROLLBACK'); },
  };
  return { connection: connection as never, log };
};

test('finding IPD WALKIN items only reads', async () => {
  const { connection, log } = fakeConnection([walkinItem('g1')]);
  const items = await findIpdWalkinItems(connection, '', '2026-12-01', '2026-12-31');
  assert.equal(items.length, 1);
  assert.ok(log.every((entry) => entry.startsWith('SELECT')));
});

test('confirmed delete archives first and needs an explicit list', async () => {
  const { connection, log } = fakeConnection([walkinItem('g1')]);
  assert.deepEqual(await deleteIpdWalkinItems(connection, '', ['g1', ' '], 'tester'), { deletedCount: 1 });
  assert.ok(log.findIndex((entry) => entry.startsWith('INSERT')) < log.findIndex((entry) => entry.startsWith('DELETE')));
  assert.equal(log.at(-1), 'COMMIT');
  await assert.rejects(deleteIpdWalkinItems(connection, '', [], 'tester'));
});

test('nothing is deleted when the archive copy cannot be written', async () => {
  const { connection, log } = fakeConnection([walkinItem('g1')], /^INSERT/);
  await assert.rejects(deleteIpdWalkinItems(connection, '', ['g1'], 'tester'));
  assert.ok(!log.some((entry) => entry.startsWith('DELETE')));
  assert.equal(log.at(-1), 'ROLLBACK');
});

test('items that are no longer inpatient WALKIN are left alone', async () => {
  const { connection, log } = fakeConnection([]);
  assert.deepEqual(await deleteIpdWalkinItems(connection, '', ['g1'], 'tester'), { deletedCount: 0 });
  assert.ok(log.every((entry) => entry.startsWith('SELECT')));
});

test('IPD export join condition skips WALKIN codes and ignores unsafe ones', () => {
  assert.equal(excludeIcodesSql('o', ['3009999', "x' OR 1=1"]), " AND COALESCE(o.icode, '') NOT IN ('3009999')");
  assert.equal(excludeIcodesSql('o', []), '');
});
