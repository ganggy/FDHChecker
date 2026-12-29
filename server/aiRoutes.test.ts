import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';

process.env.FDH_AI_ACCESS_KEY = 'synthetic-ai-key';
const { aiRouter } = await import('./aiRoutes.js');
const { pcuHerbalRouter } = await import('./routes/pcuHerbalRoutes.js');

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  const role = String(req.headers['x-fixture-role'] || '');
  Object.assign(req, { authUser: { id: 1, username: 'synthetic', is_admin: 0, group_is_admin: 0, menu_permissions: [role] } });
  next();
});
app.use('/ai', aiRouter);
app.use('/pcu-herbal', pcuHerbalRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); });

const post = (path: string, body: unknown) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-fixture-role': 'aiReports' },
  body: JSON.stringify(body),
});

test('chat refuses hospital reports without the hospitalReports menu', async () => {
  const response = await post('/ai/chat', { question: 'ขอสถานะผู้ครองเตียงเป็น Excel' });
  assert.equal(response.status, 403);
  assert.match((await response.json() as { error: string }).error, /ศูนย์รายงาน/);
});

test('only admins can edit or export the knowledge vault', async () => {
  assert.equal((await post('/ai/chat', { question: 'จำไว้ว่า รหัสทดสอบคือ X' })).status, 403);
  assert.equal((await post('/ai/vault/note', { title: 'x', content: 'x' })).status, 403);
  assert.equal((await post('/ai/vault/reindex', {})).status, 403);
  assert.equal((await fetch(`${base}/ai/vault/export`)).status, 403);
});

test('PCU connection settings check admin inside the route, in any letter case', async () => {
  for (const path of ['/pcu-herbal/config', '/pcu-herbal/CONFIG', '/pcu-herbal/test-single', '/pcu-herbal/Test-Single']) {
    assert.equal((await post(path, {})).status, 403, path);
  }
  assert.equal((await fetch(`${base}/pcu-herbal/config`)).status, 403);
});
