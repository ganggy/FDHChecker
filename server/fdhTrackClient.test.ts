import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createFdhTrackClient } from './fdhTrackClient.js';
import { closeDatabasePools } from './db/connection.js';
import { parseFdhTrackResponse } from './fdhExport.js';
import { saveFdhTrackResult } from './repositories/claims.repository.js';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const found = { status: 200, data: [{ status: 'approved', status_message_th: 'อนุมัติ' }] };

const setup = (responses: Array<() => Response>, refreshToken?: () => Promise<string>) => {
  const tokens: string[] = [];
  const waits: number[] = [];
  const call = createFdhTrackClient({
    url: 'https://fdh.test/track',
    token: 'old',
    refreshToken,
    fetchImpl: async (_url, init) => {
      tokens.push(String((init?.headers as Record<string, string>).Authorization));
      return responses[Math.min(tokens.length - 1, responses.length - 1)]();
    },
    sleep: async (ms) => { waits.push(ms); },
  });
  return { call, tokens, waits };
};

test('retries a rate-limited request instead of reporting it as a status', async () => {
  const { call, tokens, waits } = setup([() => json(429, { message: 'slow' }, { 'retry-after': '2' }), () => json(200, found)]);
  const result = await call({ hcode: '00000' });
  assert.equal(result.parsed.message, 'อนุมัติ');
  assert.equal(tokens.length, 2);
  assert.ok(waits[0] > 1500 && waits[0] <= 2000);
});

test('gives up after three attempts and returns an error, never "not found"', async () => {
  const { call, tokens } = setup([() => json(503, { message: 'down' })]);
  const result = await call({});
  assert.equal(tokens.length, 3);
  assert.equal(result.parsed.isError, true);
});

test('renews an expired token once and shares it between workers', async () => {
  let renewals = 0;
  const tokens: string[] = [];
  const call = createFdhTrackClient({
    url: 'https://fdh.test/track',
    token: 'old',
    refreshToken: async () => { renewals += 1; return 'new'; },
    fetchImpl: async (_url, init) => {
      const auth = String((init?.headers as Record<string, string>).Authorization);
      tokens.push(auth);
      return auth === 'Bearer new' ? json(200, found) : json(401, { message: 'expired' });
    },
  });
  const results = await Promise.all([call({}), call({}), call({})]);
  assert.equal(renewals, 1);
  assert.ok(results.every((result) => result.parsed.found));
  assert.equal(tokens.filter((token) => token === 'Bearer new').length, 3);
});

test('a token that stays rejected ends as an error', async () => {
  const { call, tokens } = setup([() => json(401, { message_th: 'Token หมดอายุ' })], async () => 'new');
  const result = await call({});
  assert.equal(tokens.length, 2);
  assert.equal(result.parsed.isError, true);
  assert.equal(result.parsed.errorMessage, 'Token หมดอายุ');
});

const fakeConnection = (hasPaidRow: boolean, updatedRows: number) => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  return {
    queries,
    connection: {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.startsWith('SELECT')) return [hasPaidRow ? [{ vn: '1' }] : []];
        return [{ affectedRows: updatedRows }];
      },
    } as unknown as Parameters<typeof saveFdhTrackResult>[0],
  };
};

test('a "not found" reply does not erase a recorded payment', async () => {
  const { connection, queries } = fakeConnection(true, 1);
  const missing = parseFdhTrackResponse({ status: 404, message: 'not found' }, 404);
  assert.equal(await saveFdhTrackResult(connection, '1', '00000', missing, {}), 'kept');
  assert.equal(queries.length, 1);
});

test('a new status replaces the old error code and inserts when the visit has no row', async () => {
  const { connection, queries } = fakeConnection(false, 0);
  const approved = parseFdhTrackResponse(found, 200);
  assert.equal(await saveFdhTrackResult(connection, '1', '00000', approved, found), 'saved');
  assert.match(queries[0].sql, /error_code = \?/);
  assert.equal(queries[0].params[2], null);
  assert.match(queries[1].sql, /INSERT IGNORE/);
  for (const { sql, params } of queries) assert.equal((sql.match(/\?/g) || []).length, params.length);
});

after(() => closeDatabasePools());
