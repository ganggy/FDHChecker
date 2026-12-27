import assert from 'node:assert/strict';
import test from 'node:test';
import { reverseAutoMatchOnSubledger } from './subledgerReversal.js';

const debt = (over: Record<string, unknown> = {}) => ({
  id: 1, initial_debt: 1000, settled_amount: 1000, adjusted_amount: 0, writeoff_amount: 0, over_amount: 0,
  notes: '[AutoMatch AM-1 STM D1] | [AutoMatch AM-2 STM D2]', auto_match_batch_id: 'AM-2', ...over,
});
const used = (ref: string, settled: number | null, writeoff = 0, over = 0) => ({
  subledger_id: 1, used_by_ref: ref, settled_amount: settled, writeoff_amount: writeoff, over_amount: over,
});

function harness(item: Record<string, unknown>, usage: unknown[], active: string[]) {
  const updates: unknown[][] = [];
  return {
    updates,
    connection: {
      async query(sql: string, values: unknown[] = []) {
        if (sql.includes('UPDATE ar_subledger_item')) { updates.push(values); return [{}]; }
        if (sql.includes('FROM ar_subledger_item')) return [[item]];
        if (sql.includes('FROM ar_trial_balance_manual_entry')) return [active.filter((ref) => values.includes(ref)).map((ref) => ({ ref }))];
        if (sql.includes('FROM receivable_payment_usage')) return [usage];
        throw new Error(`unexpected sql: ${sql}`);
      },
    },
  };
}

test('voiding one of two auto-matches returns only its own amount', async () => {
  const usage = [used('AM-1', 400), used('AM-2', 600)];
  const second = harness(debt(), usage, ['AM-1']);
  assert.equal(await reverseAutoMatchOnSubledger(second.connection, 'AM-2', 'demo'), 1);
  // settled, adjusted, writeoff, over, remaining, status, remaining batch
  assert.deepEqual(second.updates[0].slice(0, 7), [400, 0, 0, 0, 600, 'PARTIAL', 'AM-1']);
  const first = harness(debt(), usage, ['AM-2']);
  await reverseAutoMatchOnSubledger(first.connection, 'AM-1', 'demo');
  assert.deepEqual(first.updates[0].slice(0, 7), [600, 0, 0, 0, 400, 'PARTIAL', 'AM-2']);
});

test('write-off and over amounts go back with the batch that recorded them', async () => {
  const h = harness(
    debt({ settled_amount: 700, adjusted_amount: 300, writeoff_amount: 300 }),
    [used('AM-1', 400), used('AM-2', 300, 300)],
    ['AM-1']
  );
  await reverseAutoMatchOnSubledger(h.connection, 'AM-2', 'demo');
  assert.deepEqual(h.updates[0].slice(0, 7), [400, 0, 0, 0, 600, 'PARTIAL', 'AM-1']);
  const over = harness(debt({ over_amount: 200 }), [used('AM-1', 400), used('AM-2', 600, 0, 200)], ['AM-1']);
  await reverseAutoMatchOnSubledger(over.connection, 'AM-2', 'demo');
  assert.deepEqual(over.updates[0].slice(0, 5), [400, 0, 0, 0, 600]);
});

test('older batches without amounts reopen a single match but refuse a shared debt', async () => {
  const shared = harness(debt(), [], ['AM-1']);
  await assert.rejects(reverseAutoMatchOnSubledger(shared.connection, 'AM-2', 'demo'), /ถูกตัดด้วยชุดอื่นด้วย/);
  assert.equal(shared.updates.length, 0);
  // The other batch was already voided, or is being voided in the same reset
  const single = harness(debt(), [], []);
  await reverseAutoMatchOnSubledger(single.connection, 'AM-2', 'demo');
  assert.deepEqual(single.updates[0].slice(0, 7), [0, 0, 0, 0, 1000, 'OPEN', null]);
  const reset = harness(debt(), [], ['AM-1']);
  await reverseAutoMatchOnSubledger(reset.connection, 'AM-2', 'demo', { alsoVoiding: ['AM-1', 'AM-2'] });
  assert.equal(reset.updates[0][4], 1000);
  assert.equal(reset.updates[0][6], null, 'no link to a batch that is also being voided');
});
