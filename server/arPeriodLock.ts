import type { PoolConnection } from 'mysql2/promise';
import { getRepstmConnection } from './db/connection.js';

/** ref_no ของรายการกลับที่ระบบสร้าง เมื่อยกเลิกเอกสารที่นับอยู่ในงวดที่ล็อกแล้ว */
export const REVERSAL_REF_PREFIX = 'REV:';

export const isReversalRef = (refNo: unknown): boolean =>
  String(refNo || '').trim().toUpperCase().startsWith(REVERSAL_REF_PREFIX);

/**
 * เอกสารที่ยกเลิกแล้วแต่มีรายการกลับในงวดอื่น ต้องยังนับในงวดเดิม
 * มิฉะนั้นเมื่อปลดล็อกงวดเดิมแล้วคำนวณใหม่ ยอดจะถูกคืนสองครั้ง
 */
export const hasReversalSql = (docNoColumn: string): string =>
  `EXISTS (SELECT 1 FROM ar_trial_balance_manual_entry rev
           WHERE rev.ref_no = CONCAT('${REVERSAL_REF_PREFIX}', ${docNoColumn})
             AND COALESCE(rev.status, 'ACTIVE') = 'ACTIVE')`;

/** งานที่เปลี่ยนยอดลูกหนี้หรือสถานะงวดต้องทำทีละรายการ โดยใช้ lock เดียวกับการออกใบสำคัญ */
export async function withLedgerWriteLock<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await getRepstmConnection();
  let locked = false;
  try {
    const [lockRows] = await connection.query("SELECT GET_LOCK('FDH_SETTLEMENT_WRITE', 15) AS acquired");
    if (Number((lockRows as Array<{ acquired: number }>)[0]?.acquired) !== 1) {
      throw new Error('มีการบันทึกลูกหนี้หรือปิดงวดอยู่ กรุณาลองใหม่');
    }
    locked = true;
    return await work(connection);
  } finally {
    let reusable = true;
    try {
      if (locked) await connection.query("SELECT RELEASE_LOCK('FDH_SETTLEMENT_WRITE')");
    } catch {
      reusable = false;
      connection.destroy();
    } finally {
      if (reusable) connection.release();
    }
  }
}

/** ปฏิเสธวันที่ที่อยู่ในงวดที่ล็อกส่งบัญชีแล้ว */
export async function assertDateNotInLockedPeriod(
  connection: { query: (sql: string, values?: unknown[]) => Promise<any> },
  date: string,
  dateLabel: string
): Promise<void> {
  const [rows] = await connection.query(
    `SELECT period_label FROM ar_trial_balance_period
     WHERE status = 'LOCKED' AND ? BETWEEN start_date AND end_date LIMIT 1`,
    [date]
  );
  if (Array.isArray(rows) && rows.length > 0) {
    throw new Error(
      `${dateLabel} ${date} อยู่ในงวด${String(rows[0].period_label || '')} ซึ่งล็อกส่งบัญชีแล้ว กรุณาใช้วันที่ในงวดที่เปิดอยู่ หรือให้ผู้ดูแลระบบปลดล็อกงวดก่อน`
    );
  }
}
