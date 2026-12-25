/**
 * Shared safety steps for changing the LIVE REP/STM tables. Writing needs a backup on another
 * server that still matches the live tables exactly, no recent import, and a typed confirm.
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { closeDatabasePools, getUTFConnection, repstmConfig } from '../../server/db/connection.js';
import type { HospitalConnection } from '../../server/hospitalDatabase.js';
import type { ReclassPlan } from '../../server/repstmReclassPlan.js';
import { assertDifferentServers, readBackupConfig } from '../../server/repstmRehearsalGuard.js';
import { TABLES, argument, connectionOptions, fingerprint, identity, log, read, setSession } from './repstmCopyTools.js';
import { loadReclassState, makeQuery, type Query } from './repstmReclassState.js';
import { summary } from './repstmReclassStages.js';

export interface LiveStage {
  stage: 'A' | 'B';
  /** Logs what will change and throws when the stage must not run. */
  checkPlan: (plan: ReclassPlan, run: boolean) => void;
  runStage: (live: HospitalConnection, hos: HospitalConnection, query: Query) => Promise<string[]>;
  /** Tables this stage must leave exactly as they were. */
  untouched: string[];
}

export async function runLiveStage(options: LiveStage) {
  const schema = argument('schema'); const run = process.argv.includes('--run');
  if (!/^[A-Za-z0-9_]+$/.test(schema)) throw new Error('ระบุ --schema=ชื่อฐานจริง');
  if (run && argument('confirm') !== `APPLY-${options.stage}-${schema}`) throw new Error(`การแก้ฐานจริงต้องระบุ --confirm=APPLY-${options.stage}-${schema}`);
  dotenv.config({ path: '.env.rehearsal', quiet: true });
  const backupConfig = readBackupConfig(process.env, argument('backup'));
  const backup = await mysql.createConnection({ ...backupConfig, ...connectionOptions });
  const checker = await mysql.createConnection({ ...repstmConfig, database: schema, ...connectionOptions });
  let live: mysql.Connection | undefined; let hos: HospitalConnection | undefined;
  try {
    for (const connection of [backup, checker]) {
      await setSession(connection);
      await connection.query('SET SESSION TRANSACTION READ ONLY');
    }
    assertDifferentServers(await identity(backup), await identity(checker));
    log(`ตรวจว่าฐานสำรอง ${backupConfig.database} ตรงกับฐานจริง`);
    const before = new Map<string, string>();
    for (const table of TABLES) {
      const [copy, current] = await Promise.all([fingerprint(backup, table), fingerprint(checker, table)]);
      before.set(table, current);
      log(`  ${table}: ${copy === current ? 'ตรงกัน' : 'ไม่ตรง'}`);
      if (copy !== current) throw new Error(`${table} เปลี่ยนไปหลังสำรอง กรุณาสำรองใหม่`);
    }
    const [recent] = await read(checker, 'SELECT COUNT(*) AS n FROM repstm_import_batch WHERE created_at > NOW() - INTERVAL 10 MINUTE');
    if (Number(recent.n) > 0) throw new Error('มีการนำเข้าไฟล์ใน 10 นาทีที่ผ่านมา กรุณาหยุดนำเข้าก่อน');
    options.checkPlan((await loadReclassState(makeQuery(checker as unknown as HospitalConnection))).plan, run);
    if (!run) { log('ตรวจอย่างเดียว ไม่ได้แก้ฐานจริง'); return; }

    live = await mysql.createConnection({ ...repstmConfig, database: schema, charset: 'utf8mb4' });
    await live.query('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci');
    hos = await getUTFConnection();
    await hos.query('SET SESSION TRANSACTION READ ONLY');
    const connection = live as unknown as HospitalConnection;
    const query = makeQuery(connection);
    log(`เริ่มระยะ ${options.stage} บนฐานจริง ${schema}`);
    await summary(query);
    const problems = await options.runStage(connection, hos, query);
    await summary(query);
    for (const table of options.untouched) {
      if (await fingerprint(checker, table) !== before.get(table)) problems.push(`${table} เปลี่ยนระหว่างทำงาน (อาจมีการนำเข้าไฟล์)`);
    }
    if (problems.length > 0) { log(`ต้องตรวจ: ${problems.join(' / ')}`); process.exitCode = 2; } else log(`ระยะ ${options.stage} บนฐานจริงผ่าน`);
  } finally {
    hos?.release();
    await live?.end(); await backup.end(); await checker.end();
    await closeDatabasePools();
  }
}

export const reportFailure = (error: { code?: string; message?: string }) => {
  // Driver errors can carry SQL with patient values, so database errors show the code only.
  console.error('หยุด:', error.code || String(error.message || '').slice(0, 300));
  process.exitCode = 1;
};
