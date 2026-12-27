import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_DRUG_MASTER } from './pcuHerbalService.js';
import { hosxpCostAfterPpfs, ppfsCostOf } from '../src/utils/ppfsCost.js';

// ข้อมูลสมมติ: สมุนไพร 1,000 + Triferdine 260 + Folic 40
const unit = {
  total_drug_cost: 1300,
  item_breakdown: [
    { herbal_id: 1, total_cost: 1000 },
    { herbal_id: 47, total_cost: 260 },
    { herbal_id: 48, total_cost: 40 },
  ],
};
const figures = (triferdine_qty: number, folic_qty: number) =>
  ppfsCostOf({ triferdine_qty, folic_qty, triferdine_paid: 0, folic_paid: 0, note: '' });

test('drugs deducted as PPFS cost are left out of the HOSxP drug cost', () => {
  assert.deepEqual(hosxpCostAfterPpfs(unit, figures(10, 10)), { cost: 1000, overlap: 300 });
});

test('a drug without PPFS cost is still deducted from HOSxP', () => {
  assert.deepEqual(hosxpCostAfterPpfs(unit, figures(10, 0)), { cost: 1040, overlap: 260 });
  assert.deepEqual(hosxpCostAfterPpfs(unit, figures(0, 10)), { cost: 1260, overlap: 40 });
  assert.deepEqual(hosxpCostAfterPpfs(unit, figures(0, 0)), { cost: 1300, overlap: 0 });
});

test('herbal-only and offline units keep their cost', () => {
  assert.deepEqual(hosxpCostAfterPpfs({ total_drug_cost: 1000, item_breakdown: [{ herbal_id: 1, total_cost: 1000 }] }, figures(10, 10)), { cost: 1000, overlap: 0 });
  assert.deepEqual(hosxpCostAfterPpfs({ total_drug_cost: 0 }, figures(10, 10)), { cost: 0, overlap: 0 });
});

test('the drug ids match the server drug list', () => {
  const ids = ALL_DRUG_MASTER.filter((drug) => drug.category === 'iron_folic').map((drug) => [drug.id, /trifer/i.test(drug.name)]);
  assert.deepEqual(ids, [[47, true], [48, false]]);
});
