import type { PoolConnection } from 'mysql2/promise';
import { isFdhStatusPassed } from '../src/utils/stmZeroAudit.js';

type QueryConnection = Pick<PoolConnection, 'query'>;

/**
 * ประวัติการส่งออก FDH ของแอปนี้ เก็บครั้งล่าสุดต่อ VN และประเภทผู้ป่วย
 * แยกจาก mophclaim_send ซึ่งเป็นตารางของ MOPH Claim (DM/HT/วัคซีน)
 * ถ้าเก็บรวมกัน หน้าสรุป MOPH Claim จะนับการส่งออก FDH เป็นวัคซีน
 */
export const FDH_EXPORT_LOG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_export_log (
    vn VARCHAR(25) NOT NULL,
    patient_type VARCHAR(10) NOT NULL,
    exported_at DATETIME NOT NULL,
    note VARCHAR(200) NULL,
    PRIMARY KEY (vn, patient_type),
    INDEX idx_exported_at (exported_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

const EXPORT_LOG_CHUNK = 500;

export async function saveFdhExportLog(
  connection: QueryConnection,
  entry: { vns: string[]; patientType?: string; note?: string }
): Promise<void> {
  const vns = [...new Set(entry.vns.map((vn) => String(vn || '').trim().slice(0, 25)).filter(Boolean))];
  if (!vns.length) return;
  const patientType = (entry.patientType || 'OPD').toUpperCase().slice(0, 10);
  const note = (entry.note || 'ส่งออก FDH').slice(0, 200);
  await connection.query(FDH_EXPORT_LOG_TABLE_SQL);
  for (let offset = 0; offset < vns.length; offset += EXPORT_LOG_CHUNK) {
    const chunk = vns.slice(offset, offset + EXPORT_LOG_CHUNK);
    await connection.query(
      `INSERT INTO fdh_export_log (vn, patient_type, exported_at, note)
       VALUES ${chunk.map(() => '(?, ?, NOW(), ?)').join(',')}
       ON DUPLICATE KEY UPDATE exported_at = VALUES(exported_at), note = VALUES(note)`,
      chunk.flatMap((vn) => [vn, patientType, note])
    );
  }
}

export interface FdhSendStatus {
  sent_at: string;
  status: string;
  uid: string;
  sent_today: boolean;
}

/** คืนการส่งออกล่าสุด โดยใช้ key `vn:<VN>` สำหรับ OPD และ `an:<AN>` สำหรับ IPD (IPD ส่งออกด้วย VN ของการนอน) */
export async function loadFdhExportLog(
  connection: QueryConnection,
  vns: string[],
  admissions: Array<{ an: string; vn: string }>
): Promise<Map<string, FdhSendStatus>> {
  const result = new Map<string, FdhSendStatus>();
  const opdVns = new Set(vns);
  const ansByVn = new Map<string, string[]>();
  for (const { an, vn } of admissions) {
    if (an && vn) ansByVn.set(vn, [...(ansByVn.get(vn) || []), an]);
  }
  const codes = [...new Set([...opdVns, ...ansByVn.keys()])];
  if (!codes.length) return result;
  const [rows] = await connection.query(
    `SELECT vn, patient_type, note,
            DATE_FORMAT(exported_at, '%Y-%m-%d %H:%i:%s') AS sent_at,
            CASE WHEN DATE(exported_at) = CURRENT_DATE() THEN 1 ELSE 0 END AS sent_today
     FROM fdh_export_log
     WHERE vn IN (${codes.map(() => '?').join(',')})`,
    codes
  );
  for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
    const vn = String(row.vn || '').trim();
    const type = String(row.patient_type || '');
    const keys = [
      ...(type !== 'IPD' && opdVns.has(vn) ? [`vn:${vn}`] : []),
      ...(type !== 'OPD' ? (ansByVn.get(vn) || []).map((an) => `an:${an}`) : []),
    ];
    const status = {
      sent_at: String(row.sent_at || ''),
      status: String(row.note || 'ส่งออก FDH แล้ว'),
      uid: '',
      sent_today: Number(row.sent_today) === 1,
    };
    for (const key of keys) {
      if ((result.get(key)?.sent_at || '') < status.sent_at) result.set(key, status);
    }
  }
  return result;
}

/** การส่งออกบอกแค่ว่าส่งแล้ว จึงไม่ทับผลที่ผ่านแล้ว หรือผลจาก FDH ที่ใหม่กว่าการส่งออก */
export const mergeFdhExportStatus = (
  current: FdhSendStatus | undefined,
  exported: FdhSendStatus
): FdhSendStatus =>
  current && (isFdhStatusPassed(current.status) || current.sent_at >= exported.sent_at) ? current : exported;
