/**
 * Dry run: reports what moving eclaim_* files from STM to REP would change.
 * It has no write mode. All reads run in one READ ONLY transaction and only totals
 * are printed, never patient rows.
 *
 *   npx tsx scripts/maintenance/plan_repstm_eclaim_reclass.ts --schema=hos
 */
import { closeDatabasePools, getRepstmConnection, repstmDatabaseName } from '../../server/db/connection.js';
import { pickStatementPaidAmount } from '../../server/repositories/receivables.repository.js';
import { extractDenyCodes } from '../../src/utils/repstmDenyCodes.js';
import { forEachPlannedBatch, loadReclassState, makeQuery, type Row } from './repstmReclassState.js';

const schema = process.argv.find((arg) => arg.startsWith('--schema='))?.slice('--schema='.length) || repstmDatabaseName;
if (!/^[A-Za-z0-9_]+$/.test(schema)) throw new Error('ชื่อฐานข้อมูลไม่ถูกต้อง');

const fmt = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

async function main() {
  const connection = await getRepstmConnection();
  const query = makeQuery(connection);
  try {
    await connection.query(`USE \`${schema}\``);
    await connection.query('START TRANSACTION READ ONLY');

    const { wrong, wrongMain, repNames, statementRows, plan } = await loadReclassState(query);

    // Read the original rows again to price the restored STM rows and count denial codes.
    const readRows = (wanted: Map<number, Set<string>>, visit: (raw: Row) => void) => (
      forEachPlannedBatch(query, wanted, (_batchId, rows) => rows.forEach(visit))
    );
    let restoredRows = 0; let restoredPaid = 0; let restoredNoAmount = 0;
    await readRows(plan.statementRestore, (raw) => {
      const paid = pickStatementPaidAmount(raw);
      restoredRows += 1; restoredPaid += paid || 0; if (paid == null) restoredNoAmount += 1;
    });
    let repRows = 0; const deny = new Map<string, number>();
    await readRows(plan.repUpsert, (raw) => {
      repRows += 1;
      for (const code of extractDenyCodes(raw)) deny.set(code, (deny.get(code) || 0) + 1);
    });

    const total = statementRows.reduce((sum, row) => sum + row.paid, 0);
    const afterA = total - plan.restorePaidNow + restoredPaid;
    const print = (label: string, value: string | number) => console.log(`${label}: ${typeof value === 'number' ? fmt(value) : value}`);
    console.log(`=== แผนย้าย eclaim จาก STM ไป REP (ทดลอง ไม่เขียนฐาน) ฐาน ${schema} ===`);
    print('ชีตหลัก eclaim ใน STM ที่ใช้งานอยู่', wrongMain.length);
    print('  มีชื่อไฟล์เดียวกันใน REP แล้ว', wrongMain.filter((batch) => repNames.has(batch.file)).length);
    print('ชีตประกอบ eclaim ใน STM ที่ใช้งานอยู่', wrong.filter((batch) => batch.active && batch.subfile).length);
    print('batch eclaim ใน STM ที่ถูกแทนแล้ว', wrong.filter((batch) => !batch.active).length);
    print('แถวดิบที่ไม่มี TRAN_ID', plan.rowsWithoutTranId);
    console.log('--- ระยะ A: REP');
    print('เพิ่มรายการที่ขาด', plan.repMissing);
    print('อัปเดตรายการที่เก่ากว่า', plan.repOutdated);
    print('คงรายการเดิม', plan.repAlreadyCurrent);
    print('แถวดิบที่อ่านได้จริง', repRows);
    print('รหัส Deny ที่จะได้', [...deny].sort((a, b) => b[1] - a[1]).map(([code, count]) => `${code}=${count}`).join(', ') || '-');
    console.log('--- ระยะ A: กู้ STM จริง');
    print('รายการที่กู้', plan.restoreCount);
    print('แถวดิบที่อ่านได้จริง', restoredRows);
    print('แถวที่อ่านยอดไม่ได้', restoredNoAmount);
    print('ยอดตอนนี้', plan.restorePaidNow);
    print('ยอดหลังกู้', restoredPaid);
    print('STM จริงที่ไม่อยู่ในตารางเลย', plan.officialMissing);
    console.log('--- ระยะ B: เอา eclaim ออกจาก STM');
    print('แถว', plan.removeCount);
    print('ยอด', plan.removePaid);
    const groups = [...plan.removeByGroup.values()];
    print('  visit มี STM จากไฟล์อื่น (แถว)', groups.reduce((sum, group) => sum + group.overlapCount, 0));
    print('  visit มี STM จากไฟล์อื่น (ยอด)', groups.reduce((sum, group) => sum + group.overlapPaid, 0));
    console.log('ปี สิทธิ | แถว | ยอด | visit มี STM ไฟล์อื่น | ยอดส่วนนั้น');
    for (const [name, group] of [...plan.removeByGroup].sort((a, b) => b[1].paid - a[1].paid)) {
      console.log(`${name} | ${fmt(group.count)} | ${fmt(group.paid)} | ${fmt(group.overlapCount)} | ${fmt(group.overlapPaid)}`);
    }
    console.log('--- ยอด STM รวมในตาราง');
    print('ตอนนี้', total); print('หลังระยะ A', afterA); print('หลังระยะ B', afterA - plan.removePaid);
    const complete = restoredRows >= plan.restoreCount && repRows >= plan.repMissing + plan.repOutdated && restoredNoAmount === 0;
    print('ผลตรวจข้อมูลดิบ', complete ? 'ครบ' : 'ไม่ครบ ต้องตรวจก่อนทำต่อ');
    if (!complete) process.exitCode = 2;
  } finally {
    await connection.query('ROLLBACK').catch(() => undefined);
    connection.release();
    await closeDatabasePools();
  }
}

main().catch((error: { code?: string; message?: string }) => {
  // Driver errors can carry the SQL text and values, so only the short message is shown.
  console.error('ทดลองไม่สำเร็จ:', error.code || '', String(error.message || '').slice(0, 200));
  process.exitCode = 1;
});
