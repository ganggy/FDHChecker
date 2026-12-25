import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DB_PATH = path.join(DIR, 'reviewer.db');
const HTML_PATH = path.join(DIR, 'hosxp_price_reviewer.html');
const PORT = Number(process.env.REVIEWER_PORT || 4188);
const HOST = process.env.REVIEWER_HOST || '0.0.0.0';

// Initialize SQLite with WAL mode for safe multi-user concurrency
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS item_edits (
    item_id TEXT PRIMARY KEY,
    req_add INTEGER NOT NULL DEFAULT 0,
    p1 TEXT NOT NULL DEFAULT '',
    p2 TEXT NOT NULL DEFAULT '',
    p3 TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS edit_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    action TEXT NOT NULL,
    req_add INTEGER NOT NULL DEFAULT 0,
    p1 TEXT NOT NULL DEFAULT '',
    p2 TEXT NOT NULL DEFAULT '',
    p3 TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    edited_by TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    edited_at TEXT NOT NULL,
    version INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_history_item ON edit_history(item_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_history_time ON edit_history(id DESC);
`);

const stmtAllEdits = db.prepare('SELECT * FROM item_edits');
const stmtGetEdit = db.prepare('SELECT * FROM item_edits WHERE item_id = ?');
const stmtUpsertEdit = db.prepare(`
  INSERT INTO item_edits (item_id, req_add, p1, p2, p3, note, updated_by, department, updated_at, version)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(item_id) DO UPDATE SET
    req_add = excluded.req_add,
    p1 = excluded.p1,
    p2 = excluded.p2,
    p3 = excluded.p3,
    note = excluded.note,
    updated_by = excluded.updated_by,
    department = excluded.department,
    updated_at = excluded.updated_at,
    version = excluded.version
`);
const stmtDeleteEdit = db.prepare('DELETE FROM item_edits WHERE item_id = ?');
const stmtInsertHistory = db.prepare(`
  INSERT INTO edit_history (item_id, action, req_add, p1, p2, p3, note, edited_by, department, edited_at, version)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtItemHistory = db.prepare('SELECT * FROM edit_history WHERE item_id = ? ORDER BY id DESC LIMIT 30');
const stmtRecentHistory = db.prepare('SELECT * FROM edit_history ORDER BY id DESC LIMIT 100');

function mapRow(r: any) {
  if (!r) return null;
  return {
    itemId: r.item_id,
    reqAdd: Boolean(r.req_add),
    p1: r.p1 || '',
    p2: r.p2 || '',
    p3: r.p3 || '',
    note: r.note || '',
    updatedBy: r.updated_by || '',
    department: r.department || '',
    updatedAt: r.updated_at || '',
    version: Number(r.version || 0),
  };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    // Serve HTML UI
    if (method === 'GET' && (pathname === '/' || pathname === '/hosxp_price_reviewer.html' || pathname === '/index.html')) {
      const html = fs.readFileSync(HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
      return;
    }

    // Health check
    if (method === 'GET' && pathname === '/api/health') {
      const rows = stmtAllEdits.all();
      return sendJson(res, 200, { ok: true, mode: 'shared-db', totalEdits: rows.length, serverTime: new Date().toISOString() });
    }

    // List all shared edits
    if (method === 'GET' && pathname === '/api/edits') {
      const rows = stmtAllEdits.all();
      const edits: Record<string, any> = {};
      for (const r of rows as any[]) {
        edits[r.item_id] = mapRow(r);
      }
      return sendJson(res, 200, { edits, count: rows.length, serverTime: new Date().toISOString() });
    }

    // Recent audit log (all items)
    if (method === 'GET' && pathname === '/api/history') {
      const rows = stmtRecentHistory.all();
      return sendJson(res, 200, { history: rows });
    }

    // Item-specific audit log
    if (method === 'GET' && pathname.startsWith('/api/history/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/history/'.length));
      const rows = stmtItemHistory.all(itemId);
      return sendJson(res, 200, { itemId, history: rows });
    }

    // Atomic optimistic-locking save for 1 item
    if (method === 'PUT' && pathname.startsWith('/api/edits/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/edits/'.length)).trim();
      if (!itemId) return sendJson(res, 400, { error: 'Missing itemId' });

      const body = await readBody(req);
      const updatedBy = String(body.updatedBy || '').trim();
      const department = String(body.department || '').trim();
      if (!updatedBy) {
        return sendJson(res, 400, { error: 'กรุณาระบุชื่อผู้ขอแก้ไขก่อนบันทึก' });
      }

      const reqAdd = body.reqAdd ? 1 : 0;
      const p1 = String(body.p1 ?? '').trim();
      const p2 = String(body.p2 ?? '').trim();
      const p3 = String(body.p3 ?? '').trim();
      const note = String(body.note ?? '').trim();
      const expectedVersion = Number(body.expectedVersion ?? 0);
      const force = Boolean(body.force);
      const isEmpty = !reqAdd && !p1 && !p2 && !p3 && !note;
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = stmtGetEdit.get(itemId) as any;
        const currentVersion = existing ? Number(existing.version) : 0;

        if (!force && currentVersion !== expectedVersion) {
          db.exec('ROLLBACK');
          return sendJson(res, 409, {
            conflict: true,
            message: `รายการนี้ถูกแก้ไขโดย ${existing?.updated_by || 'ผู้อื่น'} แล้ว`,
            current: mapRow(existing),
          });
        }

        const nextVersion = currentVersion + 1;
        if (isEmpty) {
          stmtDeleteEdit.run(itemId);
          stmtInsertHistory.run(itemId, 'CLEAR', 0, '', '', '', '', updatedBy, department, now, nextVersion);
          db.exec('COMMIT');
          return sendJson(res, 200, { cleared: true, itemId, version: nextVersion });
        } else {
          const action = existing ? 'UPDATE' : 'CREATE';
          stmtUpsertEdit.run(itemId, reqAdd, p1, p2, p3, note, updatedBy, department, now, nextVersion);
          stmtInsertHistory.run(itemId, action, reqAdd, p1, p2, p3, note, updatedBy, department, now, nextVersion);
          const saved = stmtGetEdit.get(itemId);
          db.exec('COMMIT');
          return sendJson(res, 200, { item: mapRow(saved) });
        }
      } catch (txErr) {
        try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
        throw txErr;
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err: any) {
    console.error('[server error]', err?.message || err);
    sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
  }
});

function getLanIPs(): string[] {
  const ips: string[] = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
    }
  }
  return ips;
}

server.listen(PORT, HOST, () => {
  console.log(`=============================================================`);
  console.log(` HOSxP Price Reviewer (Shared SQLite Multi-User Server)`);
  console.log(` Database : ${DB_PATH}`);
  console.log(` Local    : http://127.0.0.1:${PORT}/`);
  for (const ip of getLanIPs()) {
    console.log(` LAN URL  : http://${ip}:${PORT}/`);
  }
  console.log(`=============================================================`);
});
