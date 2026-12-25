import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTHEN_RIGHT_GROUPS,
  buildAuthenRightCondition,
  classifyNhsoAuthenResponse,
  formatNhsoServiceDate,
  getAuthenRightGroup,
  parseAuthenRightGroups,
} from './nhsoAuthenHelpers.js';

test('formatNhsoServiceDate formats Date objects and date strings as YYYY-MM-DD without quotes', () => {
  const localDate = new Date(2026, 10, 20, 0, 0, 0); // 2026-11-20 local
  assert.equal(formatNhsoServiceDate(localDate), '2026-11-20');
  assert.equal(formatNhsoServiceDate('2026-11-20'), '2026-11-20');
  assert.equal(formatNhsoServiceDate('2026-11-20 08:30:15'), '2026-11-20');
  assert.equal(formatNhsoServiceDate('2026-11-20T08:30:15'), '2026-11-20');
  assert.equal(formatNhsoServiceDate('"2026-11-20"'), '2026-11-20');
  assert.equal(formatNhsoServiceDate(''), '');
  assert.equal(formatNhsoServiceDate(null), '');
  assert.equal(formatNhsoServiceDate('invalid-date'), '');
});

test('classifyNhsoAuthenResponse distinguishes success, rate limit, auth mismatch, and 400 errors', () => {
  const ok = classifyNhsoAuthenResponse(200, { statusAuthen: true, serviceHistories: [] });
  assert.equal(ok.ok, true);
  assert.equal(ok.rateLimited, false);
  assert.equal(ok.shouldTryNextHeader, false);

  const rateLimited429 = classifyNhsoAuthenResponse(429, { message: 'Too many requests!' });
  assert.equal(rateLimited429.ok, false);
  assert.equal(rateLimited429.rateLimited, true);
  assert.equal(rateLimited429.shouldTryNextHeader, false);

  const rateLimitedBody = classifyNhsoAuthenResponse(200, { message: 'Too many requests!' });
  assert.equal(rateLimitedBody.ok, false);
  assert.equal(rateLimitedBody.rateLimited, true);

  const badRequest = classifyNhsoAuthenResponse(400, { status: 400, error: 'Bad Request', errors: ['invalid serviceDate'] });
  assert.equal(badRequest.ok, false);
  assert.equal(badRequest.rateLimited, false);
  assert.equal(badRequest.shouldTryNextHeader, false);

  const unauth = classifyNhsoAuthenResponse(401, { error: 'Unauthorized' });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.shouldTryNextHeader, true);
});

test('getAuthenRightGroup maps hipdata codes and falls back to OTHER', () => {
  assert.equal(getAuthenRightGroup(' ucs '), 'UCS');
  assert.equal(getAuthenRightGroup('WEL'), 'UCS');
  assert.equal(getAuthenRightGroup('BKK'), 'LGO');
  assert.equal(getAuthenRightGroup('SSI'), 'SSS');
  assert.equal(getAuthenRightGroup('CSH'), 'OTHER');
  assert.equal(getAuthenRightGroup(null), 'OTHER');
});

test('parseAuthenRightGroups keeps the old all-rights default but never widens a bad selection', () => {
  assert.deepEqual(parseAuthenRightGroups(undefined), AUTHEN_RIGHT_GROUPS);
  assert.deepEqual(parseAuthenRightGroups(['OFC', 'UCS', 'UCS']), ['UCS', 'OFC']);
  for (const bad of [[], null, 'UCS', ['UCS', "x' OR 1=1"]]) assert.throws(() => parseAuthenRightGroups(bad));
});

test('buildAuthenRightCondition filters by group and binds codes as parameters', () => {
  assert.deepEqual(buildAuthenRightCondition(AUTHEN_RIGHT_GROUPS, 'p.c'), { sql: '', params: [] });
  assert.deepEqual(buildAuthenRightCondition(['UCS'], 'p.c'), {
    sql: "AND (UPPER(TRIM(COALESCE(p.c, ''))) IN (?))",
    params: [['UCS', 'WEL']],
  });
  const mixed = buildAuthenRightCondition(['SSS', 'OTHER'], 'p.c');
  assert.match(mixed.sql, / IN \(\?\) OR .* NOT IN \(\?\)\)$/);
  assert.deepEqual(mixed.params[0], ['SSS', 'SSI']);
  assert.ok(mixed.params[1].includes('UCS') && mixed.params[1].includes('OFC'));
  assert.throws(() => buildAuthenRightCondition([], 'p.c'));
});
