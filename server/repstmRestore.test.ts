import assert from 'node:assert/strict';
import test from 'node:test';
import { compareMarks } from '../scripts/maintenance/repstmRestore.js';

const marks = (rows: [string, number, string][]) => new Map(rows.map(([id, batch, checksum]) => [id, { batch, checksum }]));

test('restores changed and missing rows, removes added ones, and keeps newer imports', () => {
  const copy = marks([['1', 5, 'a'], ['2', 5, 'b'], ['3', 6, 'c'], ['4', 6, 'd']]);
  const current = marks([['1', 5, 'a'], ['2', 7, 'x'], ['4', 11, 'y'], ['8', 9, 'new'], ['9', 11, 'later']]);
  assert.deepEqual(compareMarks(copy, current, 10), { remove: ['8'], write: ['2', '3'], keptNewer: 2 });
});

test('does nothing when the tables already match', () => {
  const same = marks([['1', 5, 'a']]);
  assert.deepEqual(compareMarks(same, same, 10), { remove: [], write: [], keptNewer: 0 });
});
