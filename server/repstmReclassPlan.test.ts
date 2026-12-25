import assert from 'node:assert/strict';
import test from 'node:test';
import { assertStageBApproved, buildReclassPlan, eclaimFileDate, planTwinChain, type ChainBatch } from './repstmReclassPlan.js';

const empty = { eclaimRows: [], officialRows: [], repDates: new Map<string, string>(), statementRows: [] };

test('reads the send date from an eclaim file name', () => {
  assert.equal(eclaimFileDate('eclaim_00000_OP_25691217_101010.xls'), '25691217');
  assert.equal(eclaimFileDate('folder/eclaim_00000_IP_APPEAL_25680131_1.xls'), '25680131');
  assert.equal(eclaimFileDate('eclaim_00000_OP_1.xls'), '');
});

test('adds missing REP rows from the newest file and never overwrites a current one', () => {
  const plan = buildReclassPlan({
    ...empty,
    eclaimRows: [
      { tranId: 'A', batchId: 9, fileDate: '25691001' },
      { tranId: 'A', batchId: 2, fileDate: '25691101' },
      { tranId: 'B', batchId: 3, fileDate: '25691101' },
      { tranId: 'C', batchId: 3, fileDate: '25691101' },
      { tranId: 'D', batchId: 3, fileDate: '25691101' },
      { tranId: '', batchId: 3, fileDate: '25691101' },
    ],
    repDates: new Map([['B', '25691001'], ['C', '25691101'], ['D', '25691201']]),
  });
  assert.deepEqual([plan.repMissing, plan.repOutdated, plan.repAlreadyCurrent, plan.rowsWithoutTranId], [1, 1, 2, 1]);
  assert.deepEqual([...plan.repUpsert].map(([id, set]) => [id, [...set]]), [[2, ['A']], [3, ['B']]]);
});

test('restores overwritten STM rows from the latest real batch and separates the rest', () => {
  const plan = buildReclassPlan({
    ...empty,
    officialRows: [
      { tranId: 'A', batchId: 5, fileDate: '' },
      { tranId: 'A', batchId: 7, fileDate: '' },
      { tranId: 'B', batchId: 5, fileDate: '' },
      { tranId: 'Z', batchId: 5, fileDate: '' },
    ],
    statementRows: [
      { tranId: 'A', fromEclaim: true, paid: 100, group: '2569 OFC', visitHasOfficialStm: false },
      { tranId: 'B', fromEclaim: false, paid: 50, group: '2569 OFC', visitHasOfficialStm: true },
      { tranId: 'C', fromEclaim: true, paid: 30, group: '2569 WEL', visitHasOfficialStm: true },
      { tranId: 'D', fromEclaim: true, paid: 20, group: '2569 WEL', visitHasOfficialStm: false },
    ],
  });
  assert.deepEqual([...plan.statementRestore].map(([id, set]) => [id, [...set]]), [[7, ['A']]]);
  assert.deepEqual([plan.restoreCount, plan.restorePaidNow, plan.officialMissing], [1, 100, 1]);
  assert.deepEqual([plan.removeCount, plan.removePaid], [2, 50]);
  assert.deepEqual(plan.removeByGroup.get('2569 WEL'), { count: 2, paid: 50, overlapCount: 1, overlapPaid: 30 });
});

const batch = (id: number, type: string, over: Partial<ChainBatch> = {}): ChainBatch => ({
  id, type, file: 'eclaim_00000_OP_25691217_1.xls', sheet: 'Detail', subfile: false, active: true, eclaim: true, replaces: 0, ...over,
});

test('puts the STM copy between the REP file and what that file already replaced', () => {
  const links = planTwinChain([
    batch(1, 'REP', { active: false }), batch(2, 'REP', { replaces: 1 }),
    batch(3, 'STM', { active: false }), batch(4, 'STM', { replaces: 3 }),
  ], new Set());
  assert.deepEqual(links, [{ batchId: 4, twinId: 2, tailId: 3, tailReplaces: 1 }]);
});

test('leaves a copy alone when it supplied rows, has no twin, or the twin is taken', () => {
  assert.deepEqual(planTwinChain([batch(1, 'REP'), batch(2, 'STM')], new Set([2])), []);
  assert.deepEqual(planTwinChain([batch(1, 'REP', { sheet: 'Data Drug' }), batch(2, 'STM')], new Set()), []);
  assert.equal(planTwinChain([batch(1, 'REP'), batch(2, 'STM'), batch(3, 'STM')], new Set()).length, 1);
});

test('stage B needs stage A done and the exact approved figures', () => {
  const plan = { repMissing: 0, repOutdated: 0, restoreCount: 0, removeCount: 2, removePaid: 50.1 + 0.2 };
  assert.doesNotThrow(() => assertStageBApproved(plan, '2', '50.30'));
  assert.throws(() => assertStageBApproved(plan, '3', '50.30'), /ไม่ตรง/);
  assert.throws(() => assertStageBApproved(plan, '2', '50.31'), /ไม่ตรง/);
  assert.throws(() => assertStageBApproved(plan, '', ''), /approved-rows/);
  assert.throws(() => assertStageBApproved({ ...plan, restoreCount: 1 }, '2', '50.30'), /ระยะ A/);
});
