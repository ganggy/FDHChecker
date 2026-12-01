import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyNhsoAuthenResponse, formatNhsoServiceDate } from './nhsoAuthenHelpers.js';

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
