import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateIpdPreAuditRow, getDischargedIpdPreAudits } from './ipdPreAuditService.js';

const stay = { an: '690000001', admDate: '2026-12-01', regTime: '08:00:00', dchdate: '2026-12-04', dchTime: '10:00:00', sex: '1', ageDays: 15000 };

test('turns the stored code lists of a stay into a pre-audit result', () => {
  assert.equal(evaluateIpdPreAuditRow({ ...stay, pdx: 'K359', diagnosis_codes: 'K359' }).status, 'clear');
  const withProcedure = evaluateIpdPreAuditRow({ ...stay, pdx: 'K359', diagnosis_codes: 'K359', or_codes: '4709' });
  assert.deepEqual([withProcedure.status, withProcedure.findings[0]?.code], ['review', 'IPD-DOC05']);
  assert.equal(evaluateIpdPreAuditRow(stay).findings[0]?.code, 'IPD-DOC01');
});

test('reads discharged stays with a single SELECT and never writes', async () => {
  const calls: Array<{ sql: string; params: unknown }> = [];
  const connection = {
    query: async (sql: string, params: unknown) => {
      calls.push({ sql, params });
      return [[stay, { ...stay, an: '690000002', pdx: 'K359', diagnosis_codes: 'K359' }], []];
    },
  };
  const result = await getDischargedIpdPreAudits(connection as never, '2026-12-01', '2026-12-31');
  assert.deepEqual(result.map((row) => [row.an, row.pre_audit.status]), [['690000001', 'risk'], ['690000002', 'clear']]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql.trim(), /^SELECT/);
  assert.doesNotMatch(calls[0].sql, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER)\b/i);
  assert.deepEqual(calls[0].params, ['2026-12-01', '2026-12-31']);
});
