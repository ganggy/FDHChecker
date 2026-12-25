/** Read-only loader shared by the reclassification dry run and the rehearsal. */
import { buildReclassPlan, eclaimFileDate, type SourceRow, type StatementRow } from '../../server/repstmReclassPlan.js';
import type { HospitalConnection } from '../../server/hospitalDatabase.js';
import { isEclaimResponseFileName } from '../../src/utils/repstmImportClassification.js';

export type Row = Record<string, unknown>;
export type Batch = {
  id: number; type: string; file: string; sheet: string; subfile: boolean; active: boolean; eclaim: boolean; replaces: number;
};

export const text = (value: unknown) => String(value ?? '').trim();
export const parseRaw = (value: unknown): Row => (typeof value === 'string' ? JSON.parse(value) : value) as Row;
// Same identifiers the importer uses; DMIS "Trans Id" is stored under another key.
const TRAN_KEYS = ['TRAN_ID', 'transaction_uid'];
const tranSql = `TRIM(COALESCE(${TRAN_KEYS.map((key) => `JSON_VALUE(r.raw_data, '$."${key}"')`).join(', ')}, ''))`;
export const tranOf = (raw: Row) => text(TRAN_KEYS.map((key) => raw[key]).find((value) => value != null));

export const makeQuery = (connection: Pick<HospitalConnection, 'query'>) => async (sql: string, params: unknown[] = []) => {
  const [rows] = await connection.query({ sql, timeout: 90_000 }, params);
  return rows as Row[];
};
export type Query = ReturnType<typeof makeQuery>;

export const loadReclassState = async (query: Query) => {
  const batches = new Map<number, Batch>();
  for (const row of await query(`SELECT b.id, b.data_type, b.source_filename, b.sheet_name, b.is_subfile, b.replaces_batch_id,
      NOT EXISTS (SELECT 1 FROM repstm_import_batch n WHERE n.replaces_batch_id = b.id) AS active
      FROM repstm_import_batch b`)) {
    const file = text(row.source_filename);
    batches.set(Number(row.id), {
      id: Number(row.id), type: text(row.data_type), file, sheet: text(row.sheet_name),
      subfile: Number(row.is_subfile) === 1, active: Number(row.active) === 1, eclaim: isEclaimResponseFileName(file),
      replaces: Number(row.replaces_batch_id) || 0,
    });
  }
  const all = [...batches.values()];
  const wrong = all.filter((batch) => batch.eclaim && batch.type === 'STM');
  const wrongMain = wrong.filter((batch) => batch.active && !batch.subfile);
  const official = all.filter((batch) => !batch.eclaim && batch.type === 'STM' && batch.active && !batch.subfile);
  const repNames = new Set(all.filter((batch) => batch.eclaim && batch.type === 'REP' && !batch.subfile).map((batch) => batch.file));

  const loadSources = async (list: Batch[]) => {
    const result: SourceRow[] = [];
    for (let start = 0; start < list.length; start += 400) {
      const ids = list.slice(start, start + 400).map((batch) => batch.id);
      for (const row of await query(`SELECT r.batch_id, ${tranSql} AS tran FROM repstm_import_row r WHERE r.batch_id IN (?)`, [ids])) {
        const batchId = Number(row.batch_id);
        result.push({ tranId: text(row.tran), batchId, fileDate: eclaimFileDate(batches.get(batchId)?.file || '') });
      }
    }
    return result;
  };
  const eclaimRows = await loadSources(wrongMain);
  const officialRows = (await loadSources(official)).map((row) => ({ ...row, fileDate: '' }));

  const repDates = new Map<string, string>();
  for (const row of await query(`SELECT tran_id, batch_id FROM rep_data WHERE COALESCE(tran_id, '') <> ''`)) {
    repDates.set(text(row.tran_id), eclaimFileDate(batches.get(Number(row.batch_id))?.file || ''));
  }

  const stored = await query(`SELECT batch_id, tran_id, COALESCE(paid_amount, 0) AS paid, COALESCE(NULLIF(an, ''), vn, '') AS visit,
    YEAR(service_datetime) + 543 AS y, COALESCE(NULLIF(maininscl, ''), '(ว่าง)') AS scheme
    FROM repstm_statement_data WHERE data_type = 'STM'`);
  const isEclaimRow = (row: Row) => Boolean(batches.get(Number(row.batch_id))?.eclaim);
  const officialVisits = new Set(stored.filter((row) => !isEclaimRow(row) && text(row.visit)).map((row) => text(row.visit)));
  const statementRows: StatementRow[] = stored.map((row) => ({
    tranId: text(row.tran_id), fromEclaim: isEclaimRow(row), paid: Number(row.paid) || 0,
    group: `${row.y ?? '(ไม่มีปี)'} ${text(row.scheme)}`, visitHasOfficialStm: officialVisits.has(text(row.visit)),
  }));

  const plan = buildReclassPlan({ eclaimRows, officialRows, repDates, statementRows });
  return { batches, wrong, wrongMain, repNames, statementRows, plan };
};

/** Visits the original rows picked by the plan, a few batches at a time. */
export const forEachPlannedBatch = async (
  query: Query,
  wanted: Map<number, Set<string>>,
  visit: (batchId: number, rows: Row[]) => Promise<void> | void,
) => {
  const ids = [...wanted.keys()].sort((a, b) => a - b);
  for (let start = 0; start < ids.length; start += 60) {
    const byBatch = new Map<number, Row[]>();
    for (const row of await query(
      'SELECT batch_id, raw_data FROM repstm_import_row WHERE batch_id IN (?) ORDER BY batch_id, row_no, id',
      [ids.slice(start, start + 60)],
    )) {
      const raw = parseRaw(row.raw_data);
      const batchId = Number(row.batch_id);
      if (!wanted.get(batchId)?.has(tranOf(raw))) continue;
      byBatch.set(batchId, [...(byBatch.get(batchId) || []), raw]);
    }
    for (const [batchId, rows] of byBatch) await visit(batchId, rows);
  }
};
