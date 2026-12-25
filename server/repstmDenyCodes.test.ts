import assert from 'node:assert/strict';
import test from 'node:test';
import { extractDenyCodes, mergeDenyCodes } from '../src/utils/repstmDenyCodes.js';

test('reads fund denial codes and ignores the bare C marker', () => {
  assert.deepEqual(extractDenyCodes({ 'Error Code': 'DENY', 'Deny HC': 'D936', 'Deny IPCS': 'C' }), ['D936']);
  assert.deepEqual(extractDenyCodes({ 'Deny HC': 'D936, D179', 'Deny IPLG': 'D936' }), ['D936', 'D179']);
  assert.deepEqual(extractDenyCodes({ 'Error Code': '305', 'Deny HC': '-', หมายเหตุ: 'D936' }), []);
});

test('keeps the original verify code and does not repeat a code', () => {
  assert.equal(mergeDenyCodes('', { 'Deny HC': 'D936' }), 'D936');
  assert.equal(mergeDenyCodes('A', { 'Deny HC': 'D936' }), 'A, D936');
  assert.equal(mergeDenyCodes('D936', { 'Deny HC': 'D936' }), 'D936');
  assert.equal(mergeDenyCodes('A', { 'Deny HC': 'C' }), 'A');
});
