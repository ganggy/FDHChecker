/**
 * Copies the four REP/STM tables to the rehearsal database in .env.rehearsal, or to a dated
 * backup on the same server with --backup=hos_backup_YYYYMMDD.
 * The live side is read in one READ ONLY snapshot. The copy side must be another server and
 * a *_rehearsal or *_backup_* database with no tables in it; nothing is ever dropped or overwritten.
 *
 *   npx tsx scripts/maintenance/copy_repstm_to_rehearsal.ts --schema=hos [--check-source]
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { repstmConfig, closeDatabasePools } from '../../server/db/connection.js';
import { assertDifferentServers, readBackupConfig, readRehearsalConfig } from '../../server/repstmRehearsalGuard.js';
import { TABLES, argument, connectionOptions as options, fingerprint, identity, insertRows, log, read, setSession } from './repstmCopyTools.js';

const schema = argument('schema');
if (!/^[A-Za-z0-9_]+$/.test(schema)) throw new Error('ระบุ --schema=ชื่อฐานต้นทาง');

async function copyTable(source: mysql.Connection, target: mysql.Connection, table: string) {
  const step = table === 'repstm_import_batch' ? 5000 : 2000;
  let lastId = '0'; let copied = 0; let reported = 0;
  for (;;) {
    const rows = await read(source, `SELECT * FROM ${table} WHERE id > ? ORDER BY id LIMIT ${step}`, [lastId]);
    if (rows.length === 0) break;
    const columns = Object.keys(rows[0]);
    await insertRows(target, table, columns, rows);
    lastId = String(rows[rows.length - 1].id);
    copied += rows.length;
    if (copied - reported >= 50_000) { reported = copied; log(`  ${table} ${copied.toLocaleString('en-US')}`); }
  }
}

async function main() {
  const source = await mysql.createConnection({ ...repstmConfig, database: schema, ...options });
  let target: mysql.Connection | undefined;
  try {
    await setSession(source);
    await source.query('SET SESSION TRANSACTION READ ONLY');
    await source.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    if (process.argv.includes('--check-source')) {
      for (const table of TABLES) log(`${table}: ${await fingerprint(source, table)}`);
      return;
    }

    dotenv.config({ path: '.env.rehearsal', quiet: true });
    const { database, ...server } = argument('backup')
      ? readBackupConfig(process.env, argument('backup'))
      : readRehearsalConfig(process.env);
    target = await mysql.createConnection({ ...server, ...options });
    assertDifferentServers(await identity(target), await identity(source));
    await setSession(target);
    await target.query("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'");

    const existing = await read(target, 'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', [database]);
    if (Number(existing[0].n) > 0) throw new Error(`ฐาน ${database} มีตารางอยู่แล้ว จึงหยุดโดยไม่แก้อะไร`);
    await target.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await target.query(`USE \`${database}\``);

    for (const table of TABLES) {
      const [definition] = await read(source, `SHOW CREATE TABLE ${table}`);
      await target.query(String(definition['Create Table']));
    }
    const mismatched: string[] = [];
    for (const table of TABLES) {
      log(`คัดลอก ${table}`);
      await copyTable(source, target, table);
      const [from, to] = await Promise.all([fingerprint(source, table), fingerprint(target, table)]);
      log(`  ${from === to ? 'ตรงกัน' : 'ไม่ตรง'}: ${to}`);
      if (from !== to) mismatched.push(table);
    }
    if (mismatched.length > 0) { log(`สำเนาไม่ตรง: ${mismatched.join(', ')}`); process.exitCode = 2; } else log('สำเนาครบและตรงกับต้นทาง');
  } finally {
    await source.query('ROLLBACK').catch(() => undefined);
    await source.end();
    await target?.end();
    await closeDatabasePools();
  }
}

main().catch((error: { code?: string; message?: string }) => {
  // Driver errors can carry SQL with patient values, so database errors show the code only.
  console.error('คัดลอกไม่สำเร็จ:', error.code || String(error.message || '').slice(0, 200));
  process.exitCode = 1;
});
