/** The two reclassification stages, shared by the rehearsal and the live stage A script. */
import mysql from 'mysql2/promise';
import type { HospitalConnection } from '../../server/hospitalDatabase.js';
import {
  importRepDataRows, importStatementDataRows, relabelStatementBatchAsRep,
} from '../../server/repositories/receivables.repository.js';
import { planTwinChain } from '../../server/repstmReclassPlan.js';
import { mergeDenyCodes } from '../../src/utils/repstmDenyCodes.js';
import { log } from './repstmCopyTools.js';
import { forEachPlannedBatch, loadReclassState, parseRaw, text, type Query } from './repstmReclassState.js';

const fmt = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

const refreshDenyCodes = async (connection: HospitalConnection, query: Query) => {
  let lastId = 0; let updated = 0;
  for (;;) {
    const rows = await query(
      `SELECT id, verifycode, raw_data FROM rep_data WHERE id > ? AND raw_data LIKE '%Deny%' ORDER BY id LIMIT 2000`, [lastId],
    );
    if (rows.length === 0) return updated;
    for (const row of rows) {
      lastId = Number(row.id);
      const before = text(row.verifycode);
      const after = mergeDenyCodes(before, parseRaw(row.raw_data));
      if (after === before) continue;
      await connection.query('UPDATE rep_data SET verifycode = ? WHERE id = ?', [after, row.id]);
      updated += 1;
    }
  }
};

export async function runStageA(connection: HospitalConnection, hos: HospitalConnection, query: Query) {
  const { batches, plan } = await loadReclassState(query);
  const fileOf = (batchId: number) => batches.get(batchId)?.file || '';
  const problems: string[] = [];

  log(`เติม REP ${fmt(plan.repMissing + plan.repOutdated)} รายการ`);
  let done = 0;
  await forEachPlannedBatch(query, plan.repUpsert, async (batchId, rows) => {
    await importRepDataRows(connection, hos, batchId, { sourceFilename: fileOf(batchId), rows });
    done += rows.length;
    if (done % 5000 < rows.length) log(`  REP ${fmt(done)}`);
  });
  log(`กู้ STM จริง ${fmt(plan.restoreCount)} รายการ`);
  done = 0;
  await forEachPlannedBatch(query, plan.statementRestore, async (batchId, rows) => {
    await importStatementDataRows(connection, hos, batchId, { dataType: 'STM', sourceFilename: fileOf(batchId), rows });
    done += rows.length;
    if (done % 5000 < rows.length) log(`  STM ${fmt(done)}`);
  });
  log(`เติมรหัส Deny ให้แถว REP เดิม ${fmt(await refreshDenyCodes(connection, query))} แถว`);

  const middle = await loadReclassState(query);
  if (middle.plan.repMissing || middle.plan.repOutdated) problems.push(`REP ยังขาด ${middle.plan.repMissing + middle.plan.repOutdated}`);
  if (middle.plan.restoreCount) problems.push(`STM จริงยังถูกทับ ${middle.plan.restoreCount}`);
  if (middle.plan.officialMissing !== plan.officialMissing) problems.push('จำนวน STM จริงที่หายเปลี่ยนไป');
  if (middle.plan.removeCount !== plan.removeCount) problems.push('จำนวนแถวระยะ B เปลี่ยนไป');
  return problems;
}

/**
 * Moves the files themselves to REP. It belongs to stage B because reports skip replaced
 * batches, so doing it earlier would drop STM amounts before accounting has agreed to it.
 */
async function moveFilesToRep(connection: HospitalConnection, query: Query) {
  const { batches, wrong } = await loadReclassState(query);
  log(`เปลี่ยนหมวด ${fmt(wrong.length)} ชุดเป็น REP`);
  const inUse = new Set((await query('SELECT DISTINCT batch_id FROM rep_data')).map((row) => Number(row.batch_id)));
  const links = new Map(planTwinChain([...batches.values()], inUse).map((link) => [link.batchId, link]));
  let linked = 0; let keptBoth = 0;
  for (const batch of wrong) {
    await connection.beginTransaction();
    try {
      await relabelStatementBatchAsRep(connection, batch.id);
      const link = links.get(batch.id);
      if (link) {
        // Only hide the relabelled copy when the existing REP file already holds every row of it.
        const [extra] = await query(
          `SELECT COUNT(*) AS n FROM repstm_import_row a WHERE a.batch_id = ?
             AND NOT EXISTS (SELECT 1 FROM repstm_import_row t WHERE t.batch_id = ? AND t.row_identity = a.row_identity)`,
          [link.batchId, link.twinId],
        );
        if (Number(extra?.n) > 0) keptBoth += 1;
        else {
          await connection.query('UPDATE repstm_import_batch SET replaces_batch_id = ? WHERE id = ?', [link.tailReplaces || null, link.tailId]);
          await connection.query('UPDATE repstm_import_batch SET replaces_batch_id = ? WHERE id = ?', [link.batchId, link.twinId]);
          linked += 1;
        }
      }
      await connection.commit();
    } catch (error) { await connection.rollback(); throw error; }
  }
  log(`ไฟล์ซ้ำที่รวมประวัติแล้ว ${fmt(linked)} ชุด / เก็บไว้ทั้งสองชุด ${fmt(keptBoth)}`);
  const after = await loadReclassState(query);
  return after.wrong.length > 0 ? [`ยังมี eclaim ในหมวด STM ${after.wrong.length} ชุด`] : [];
}

export async function runStageB(connection: HospitalConnection, query: Query) {
  const { batches, statementRows, plan } = await loadReclassState(query);
  if (plan.repMissing || plan.repOutdated || plan.restoreCount) return ['ต้องทำระยะ A ให้ผ่านก่อน'];
  const target = statementRows.filter((row) => row.fromEclaim);
  const officialBefore = statementRows.length - target.length;
  log(`เอา eclaim ออกจาก STM ${fmt(target.length)} แถว ยอด ${fmt(target.reduce((sum, row) => sum + row.paid, 0))}`);
  const ids = [...batches.values()].filter((batch) => batch.eclaim).map((batch) => batch.id);
  await connection.beginTransaction();
  try {
    let deleted = 0;
    for (let start = 0; start < ids.length; start += 500) {
      const [result] = await connection.query(
        `DELETE FROM repstm_statement_data WHERE data_type = 'STM' AND batch_id IN (?)`, [ids.slice(start, start + 500)],
      );
      deleted += (result as mysql.ResultSetHeader).affectedRows;
    }
    const [left] = await query(`SELECT COUNT(*) AS n FROM repstm_statement_data WHERE data_type = 'STM'`);
    if (deleted !== target.length || Number(left?.n) !== officialBefore) {
      await connection.rollback();
      return [`จำนวนไม่ตรง (ลบ ${deleted} คาดไว้ ${target.length}) จึงยกเลิก`];
    }
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  return moveFilesToRep(connection, query);
}

export const summary = async (query: Query) => {
  const [stm] = await query(`SELECT COUNT(*) AS n, COALESCE(SUM(paid_amount), 0) AS paid FROM repstm_statement_data WHERE data_type = 'STM'`);
  const [rep] = await query(`SELECT COUNT(*) AS n, SUM(verifycode LIKE '%D936%') AS d936 FROM rep_data`);
  const [shown] = await query(`SELECT COALESCE(SUM(s.paid_amount), 0) AS paid FROM repstm_statement_data s WHERE s.data_type = 'STM'
    AND NOT EXISTS (SELECT 1 FROM repstm_import_batch n WHERE n.replaces_batch_id = s.batch_id)`);
  log(`ยอด STM เฉพาะไฟล์ที่ยังใช้งาน ${fmt(Number(shown?.paid))}`);
  log(`STM ${fmt(Number(stm?.n))} แถว ยอด ${fmt(Number(stm?.paid))} | REP ${fmt(Number(rep?.n))} แถว D936 ${fmt(Number(rep?.d936))}`);
};
