/**
 * Rehearses moving eclaim_* files from STM to REP on a COPY of the four REP/STM tables.
 * It writes only to the database in .env.rehearsal, which must be on another server and be
 * named *_rehearsal. HOSxP is used for visit lookups in a read-only session.
 *
 *   npx tsx scripts/maintenance/rehearse_repstm_eclaim_reclass.ts --stage=A
 *   npx tsx scripts/maintenance/rehearse_repstm_eclaim_reclass.ts --stage=B
 *
 * The importers it reuses run CREATE TABLE IF NOT EXISTS, which commits. A stage is therefore
 * not one transaction: every step can be repeated, and undoing means restoring the copy.
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { closeDatabasePools, getUTFConnection } from '../../server/db/connection.js';
import type { HospitalConnection } from '../../server/hospitalDatabase.js';
import { assertDifferentServers, readRehearsalConfig } from '../../server/repstmRehearsalGuard.js';
import { argument, identity, log } from './repstmCopyTools.js';
import { makeQuery } from './repstmReclassState.js';
import { runStageA, runStageB, summary } from './repstmReclassStages.js';

const stage = argument('stage').toUpperCase();

async function main() {
  if (stage !== 'A' && stage !== 'B') throw new Error('ระบุ --stage=A หรือ --stage=B');
  dotenv.config({ path: '.env.rehearsal' });
  const config = readRehearsalConfig(process.env);
  const rehearsal = await mysql.createConnection({ ...config, charset: 'utf8mb4' });
  const connection = rehearsal as unknown as HospitalConnection;
  let hos: HospitalConnection | undefined;
  try {
    await rehearsal.query('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci');
    hos = await getUTFConnection();
    await hos.query('SET SESSION TRANSACTION READ ONLY');
    const query = makeQuery(connection);
    assertDifferentServers(await identity(rehearsal), await identity(hos as unknown as mysql.Connection));

    log(`เริ่มซ้อมระยะ ${stage} บนฐาน ${config.database}`);
    await summary(query);
    const problems = stage === 'A' ? await runStageA(connection, hos, query) : await runStageB(connection, query);
    await summary(query);
    if (problems.length > 0) {
      log(`ไม่ผ่าน: ${problems.join(' / ')}`);
      process.exitCode = 2;
    } else log(`ระยะ ${stage} ผ่าน`);
  } finally {
    hos?.release();
    await rehearsal.end();
    await closeDatabasePools();
  }
}

main().catch((error: { code?: string; message?: string }) => {
  // Driver errors can carry the SQL text and patient values, so database errors show the code only.
  console.error('ซ้อมไม่สำเร็จ:', error.code || String(error.message || '').slice(0, 200));
  process.exitCode = 1;
});
