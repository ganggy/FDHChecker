/**
 * Undoes the reclassification from a copy. Without --run it only reports what would change.
 *
 *   Rehearsal (copy = the live database, read only):
 *     npx tsx scripts/maintenance/undo_repstm_reclass.ts --target=rehearsal --schema=hos [--run]
 *   Live (copy = the dated backup):
 *     npx tsx scripts/maintenance/undo_repstm_reclass.ts --target=live --schema=hos --backup=hos_backup_YYYYMMDD [--run --confirm=UNDO-hos]
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { closeDatabasePools, repstmConfig } from '../../server/db/connection.js';
import { assertDifferentServers, readBackupConfig, readRehearsalConfig } from '../../server/repstmRehearsalGuard.js';
import { argument, connectionOptions, identity, log, setSession } from './repstmCopyTools.js';
import { restoreFromCopy } from './repstmRestore.js';

async function main() {
  const targetName = argument('target'); const schema = argument('schema'); const run = process.argv.includes('--run');
  if (targetName !== 'rehearsal' && targetName !== 'live') throw new Error('ระบุ --target=rehearsal หรือ --target=live');
  if (!/^[A-Za-z0-9_]+$/.test(schema)) throw new Error('ระบุ --schema=ชื่อฐานจริง');
  if (targetName === 'live' && run && argument('confirm') !== `UNDO-${schema}`) throw new Error(`การกู้คืนฐานจริงต้องระบุ --confirm=UNDO-${schema}`);
  dotenv.config({ path: '.env.rehearsal', quiet: true });
  const copyServer = targetName === 'live' ? readBackupConfig(process.env, argument('backup')) : readRehearsalConfig(process.env);
  const live = await mysql.createConnection({ ...repstmConfig, database: schema, ...connectionOptions });
  const other = await mysql.createConnection({ ...copyServer, ...connectionOptions });
  try {
    await setSession(live); await setSession(other);
    assertDifferentServers(await identity(other), await identity(live));
    const [copy, target] = targetName === 'live' ? [other, live] : [live, other];
    await copy.query('SET SESSION TRANSACTION READ ONLY');
    if (!run) await target.query('SET SESSION TRANSACTION READ ONLY');
    log(`${run ? 'กู้คืน' : 'ดูผลก่อน ไม่เขียน'}: ${targetName === 'live' ? `ฐานจริง ${schema}` : copyServer.database}`);
    const left = await restoreFromCopy(copy, target, run);
    if (run) log(left === 0 ? 'กู้คืนครบ' : `ยังต่างจากสำเนา ${left} แถว`);
    if (left > 0) process.exitCode = 2;
  } finally {
    await live.end(); await other.end(); await closeDatabasePools();
  }
}

main().catch((error: { code?: string; message?: string }) => {
  // Driver errors can carry SQL with patient values, so database errors show the code only.
  console.error('กู้คืนไม่สำเร็จ:', error.code || String(error.message || '').slice(0, 200));
  process.exitCode = 1;
});
