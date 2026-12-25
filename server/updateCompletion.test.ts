import assert from 'node:assert/strict';
import test from 'node:test';
import { extractEntryScript, probeServer, resolveUpdateOutcome } from '../src/services/updateCompletion.js';

const base = { currentCommit: 'bbbbbbb222', expectedCommit: 'bbbbbbb222', initialCommit: 'aaaaaaa111' };

test('a changed HEAD is not success while the job is still active or has failed', () => {
  assert.equal(resolveUpdateOutcome({ ...base, job: { status: 'queued' } }), 'running');
  assert.equal(resolveUpdateOutcome({ ...base, job: { status: 'running' } }), 'running');
  assert.equal(resolveUpdateOutcome({ ...base, job: { status: 'failed' } }), 'failed');
});

test('a completed job always finishes, even when the page never learned the commits', () => {
  assert.equal(resolveUpdateOutcome({ job: { status: 'completed' }, currentCommit: 'bbbbbbb222', expectedCommit: '', initialCommit: '' }), 'done');
});

test('without a job only a commit change counts', () => {
  assert.equal(resolveUpdateOutcome({ ...base, job: null }), 'done');
  assert.equal(resolveUpdateOutcome({ ...base, job: null, currentCommit: 'aaaaaaa111' }), 'waiting');
  assert.equal(resolveUpdateOutcome({ job: null, currentCommit: '', expectedCommit: '', initialCommit: '' }), 'waiting');
});

test('the entry script is read from the page', () => {
  assert.equal(extractEntryScript('<script type="module" crossorigin src="/assets/index-AbC_1-x.js"></script>'), '/assets/index-AbC_1-x.js');
  assert.equal(extractEntryScript('<html></html>'), '');
});

test('the server is ready only when both the page and the API answer', async context => {
  let apiStatus = 503;
  context.mock.method(globalThis, 'fetch', async (url: unknown) => (url === '/'
    ? new Response('<script src="/assets/index-new.js"></script>')
    : new Response('{}', { status: apiStatus })));
  assert.deepEqual(await probeServer(), { ready: false, entryScript: '/assets/index-new.js' });
  apiStatus = 200;
  assert.deepEqual(await probeServer(), { ready: true, entryScript: '/assets/index-new.js' });
  context.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  assert.deepEqual(await probeServer(), { ready: false, entryScript: '' });
});
