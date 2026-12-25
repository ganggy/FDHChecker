/**
 * Puts the four REP/STM tables back to a copy, row by row. Files imported after the copy was
 * made (newer batch ids) and rows those files updated are left alone. It can be repeated.
 */
import mysql from 'mysql2/promise';
import { TABLES, columnsOf, insertRows, log, read, rowChecksumSql } from './repstmCopyTools.js';

type Mark = { batch: number; checksum: string };

const loadMarks = async (connection: mysql.Connection, table: string, columns: string[]) => {
  const batch = table === 'repstm_import_batch' ? 'id' : 'batch_id';
  const marks = new Map<string, Mark>();
  for (const row of await read(connection, `SELECT id, ${batch} AS batch, ${rowChecksumSql(columns)} AS checksum FROM ${table}`)) {
    marks.set(String(row.id), { batch: Number(row.batch), checksum: String(row.checksum) });
  }
  return marks;
};

/** Decides per row what to do; exported so the rule can be tested without a database. */
export const compareMarks = (copy: Map<string, Mark>, current: Map<string, Mark>, lastBatch: number) => {
  const remove: string[] = []; const write: string[] = []; let keptNewer = 0;
  for (const [id, mark] of current) {
    if (copy.has(id)) continue;
    if (mark.batch > lastBatch) keptNewer += 1; else remove.push(id);
  }
  for (const [id, mark] of copy) {
    const now = current.get(id);
    if (now && now.batch > lastBatch) keptNewer += 1;
    else if (!now || now.checksum !== mark.checksum) write.push(id);
  }
  return { remove, write, keptNewer };
};

export async function restoreFromCopy(copy: mysql.Connection, target: mysql.Connection, apply: boolean) {
  const [last] = await read(copy, 'SELECT MAX(id) AS id FROM repstm_import_batch');
  const lastBatch = Number(last.id);
  if (!lastBatch) throw new Error('ฐานสำเนาว่าง จึงหยุด');
  let left = 0;
  for (const table of TABLES) {
    const columns = (await columnsOf(copy, table)).sort();
    const current = (await columnsOf(target, table)).sort();
    if (columns.join() !== current.join()) throw new Error(`คอลัมน์ของ ${table} ไม่ตรงกับสำเนา จึงหยุด`);
    const compare = async () => {
      const [a, b] = await Promise.all([loadMarks(copy, table, columns), loadMarks(target, table, columns)]);
      return compareMarks(a, b, lastBatch);
    };
    const change = await compare();
    log(`${table}: เขียนคืน ${change.write.length} ลบส่วนเพิ่ม ${change.remove.length} คงของใหม่ ${change.keptNewer}`);
    if (!apply) continue;
    // Deleting a file or its original rows is never part of undoing these stages.
    if (change.remove.length > 0 && (table === 'repstm_import_batch' || table === 'repstm_import_row')) {
      throw new Error(`${table} มีแถวเก่าที่ไม่อยู่ในสำเนา จึงหยุด`);
    }
    for (let start = 0; start < change.remove.length; start += 1000) {
      await target.query(`DELETE FROM ${table} WHERE id IN (?) AND batch_id <= ?`, [change.remove.slice(start, start + 1000), lastBatch]);
    }
    const update = `ON DUPLICATE KEY UPDATE ${columns.filter((name) => name !== 'id').map((name) => `\`${name}\` = VALUES(\`${name}\`)`).join(', ')}`;
    for (let start = 0; start < change.write.length; start += 1000) {
      const rows = await read(copy, `SELECT * FROM ${table} WHERE id IN (?)`, [change.write.slice(start, start + 1000)]);
      await insertRows(target, table, columns, rows, update);
    }
    const after = await compare();
    left += after.write.length + after.remove.length;
    log(`  หลังกู้คืน ต่างจากสำเนา ${after.write.length + after.remove.length} แถว`);
  }
  return left;
}
