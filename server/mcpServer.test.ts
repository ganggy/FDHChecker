import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  MCP_PROTOCOL_VERSION,
  MCP_TOOLS,
  createMcpRouter,
  handleMcpJsonRpc,
} from './mcpServer.js';

test('MCP JSON-RPC handles initialize, ping, tools/list, notifications, and tools/call', async () => {
  const initRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.ok(initRes && 'result' in initRes);
  assert.equal((initRes.result as any).protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal((initRes.result as any).serverInfo.name, 'fdh-checker-mcp');

  const pingRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingRes, { jsonrpc: '2.0', id: 2, result: {} });

  const notifRes = await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notifRes, null);

  const listRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const tools = (listRes?.result as any)?.tools || [];
  assert.equal(tools.length, MCP_TOOLS.length);
  assert.ok(tools.every((t: any) => t.annotations?.readOnlyHint === true));
  assert.ok(tools.every((t: any) => t.annotations?.destructiveHint === false));

  const callRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'fdh_explain_error_code', arguments: { code: '305' } },
    },
    async (name, args) => ({ tool: name, code: args.code, meaning: 'Mock 305' }),
  );
  assert.equal((callRes?.result as any)?.isError, false);
  assert.equal((callRes?.result as any)?.structuredContent?.code, '305');

  const unknownToolRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'delete_all_data', arguments: {} },
  });
  assert.equal(unknownToolRes?.error?.code, -32602);
});

test('MCP Express router enforces Bearer API key auth and supports Streamable HTTP POST', async () => {
  const prevKey = process.env.FDH_MCP_API_KEY;
  process.env.FDH_MCP_API_KEY = 'test-mcp-secret-key-123';

  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter(async (name, args) => ({ ok: true, name, args })));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unauth.status, 401);

    // 2. Wrong Bearer token -> 401
    const wrong = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-key' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(wrong.status, 401);

    // 3. Valid Bearer token -> 200 + Mcp-Session-Id header
    const valid = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-mcp-secret-key-123' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }),
    });
    assert.equal(valid.status, 200);
    assert.ok(valid.headers.get('mcp-session-id'));
    const body = (await valid.json()) as any;
    assert.equal(body.id, 10);
    assert.equal(body.result.tools.length, MCP_TOOLS.length);

    // 4. GET metadata endpoint -> 200
    const meta = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
      headers: { Authorization: 'Bearer test-mcp-secret-key-123' },
    });
    assert.equal(meta.status, 200);
    const metaJson = (await meta.json()) as any;
    assert.equal(metaJson.readOnly, true);
    assert.equal(metaJson.toolCount, MCP_TOOLS.length);
  } finally {
    server.close();
    if (prevKey === undefined) delete process.env.FDH_MCP_API_KEY;
    else process.env.FDH_MCP_API_KEY = prevKey;
  }
});
