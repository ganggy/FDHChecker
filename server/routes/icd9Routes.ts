import { Router } from 'express';
import type { Request, Response } from 'express';
import { getUTFConnection } from '../db.js';
import { ICD9_CHAPTER_VIEWS, ICD9_PRESET_VIEWS, searchIcd9, toIcd9ItemView } from '../icd9Service.js';

export const icd9Router = Router();

// GET /api/icd9/presets
icd9Router.get('/presets', (_req: Request, res: Response) => {
  res.json({ success: true, chapters: ICD9_CHAPTER_VIEWS, presets: ICD9_PRESET_VIEWS });
});

// GET /api/icd9/search?q=...&category=<chapter id>&fund=<fund id>&limit=100
icd9Router.get('/search', async (req: Request, res: Response) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);

  let connection;
  try {
    connection = await getUTFConnection();
    const [rows] = await connection.query(
      'SELECT code, name FROM icd9cm1 ORDER BY code ASC',
    ) as [Array<{ code: string; name: string }>, unknown];
    const items = searchIcd9(rows || [], {
      query: String(req.query.q || ''),
      chapterId: Number(req.query.category) || undefined,
      fundId: String(req.query.fund || '').trim() || undefined,
    });
    res.json({ success: true, total: items.length, results: items.slice(0, limit) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ success: false, error: `ไม่สามารถค้นหาข้อมูล ICD-9 ได้: ${message}` });
  } finally {
    if (connection) connection.release();
  }
});

// GET /api/icd9/top-used
icd9Router.get('/top-used', async (req: Request, res: Response) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 200);

  let connection;
  try {
    connection = await getUTFConnection();
    const [rows] = await connection.query(`
      SELECT icd9 as code, COUNT(*) as usage_count
      FROM (
        SELECT icd9 FROM doctor_operation WHERE icd9 IS NOT NULL AND TRIM(icd9) <> ''
        UNION ALL
        SELECT icd9 FROM iptoprt WHERE icd9 IS NOT NULL AND TRIM(icd9) <> ''
      ) all_op
      GROUP BY icd9
      ORDER BY usage_count DESC
      LIMIT ?
    `, [limit]) as [Array<{ code: string; usage_count: number }>, unknown];

    const codes = (rows || []).map((r) => r.code);
    let nameMap: Record<string, string> = {};
    if (codes.length > 0) {
      const placeholders = codes.map(() => '?').join(',');
      const [nameRows] = await connection.query(
        `SELECT code, name FROM icd9cm1 WHERE code IN (${placeholders})`,
        codes
      ) as [Array<{ code: string; name: string }>, unknown];
      nameMap = Object.fromEntries((nameRows || []).map((nr) => [nr.code, nr.name]));
    }

    const items = (rows || []).map((r) => ({
      ...toIcd9ItemView({ code: r.code, name: nameMap[r.code] }),
      usageCount: Number(r.usage_count || 0),
    }));

    res.json({ success: true, results: items });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ success: false, error: `ไม่สามารถดึงข้อมูลสถิติหัตถการได้: ${message}` });
  } finally {
    if (connection) connection.release();
  }
});
