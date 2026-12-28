import { isGatewayWithoutReply, MAX_CONSECUTIVE_NO_REPLY, wasRequestNotSent } from './outboundFailure.js';

/** ส่งออกไปแล้วแต่ยังไม่ทราบผล เก็บใน mophclaim_send.flag เพิ่มจาก Y (ส่งแล้ว) และ C (ตรวจแล้วส่งไม่ได้) */
export const MOPH_UNKNOWN_FLAG = 'U';

export const MOPH_UNKNOWN_MESSAGE =
  'ส่งข้อมูลออกไปแล้วแต่ไม่ได้รับผลจาก MOPH ไม่ทราบว่ารับไว้หรือไม่ กรุณากดตรวจสอบสถานะก่อนส่งซ้ำ';
const NOT_SENT_MESSAGE = 'ติดต่อ MOPH ไม่ได้ ข้อมูลยังไม่ถูกส่ง ส่งใหม่ได้';
const CHECK_FAILED_MESSAGE = 'ตรวจสอบสถานะกับ MOPH ไม่สำเร็จ กรุณาลองตรวจอีกครั้ง';
const IN_PROGRESS_MESSAGE = 'รายการนี้กำลังถูกส่งอยู่';
const STOPPED_MESSAGE = 'ยังไม่ได้ทำรายการนี้ เพราะ MOPH ไม่ตอบติดกันหลายรายการ กรุณาลองใหม่ภายหลัง';

type Queryable = { query: (sql: string, values?: unknown[]) => Promise<unknown> };

export type MophReply = { status: number; json: Record<string, unknown> };

export type MophOutcome =
  /** MOPH ตอบและบันทึกสถานะแล้ว */
  | 'saved'
  /** MOPH ตอบแต่ไม่รับ */
  | 'rejected'
  /** ไม่ได้ติดต่อ MOPH สำหรับแถวนี้ */
  | 'skipped'
  | 'not_sent'
  | 'unknown'
  /** ตรวจรายการที่ไม่ทราบผลแล้ว ส่งใหม่ได้ */
  | 'resendable'
  | 'failed';

export type MophRowResult = {
  outcome: MophOutcome;
  statusNo: number;
  message: string;
  transaction_uid: string;
  flag: string;
};

type MophRequest = { vn: string; type: string; post: () => Promise<MophReply> };

export type MophRowJob =
  | MophRequest
  /** ข้อมูลไม่ครบ จึงไม่ส่ง */
  | { vn: string; type: string; skipReason: string };

export const shouldPersistMophResult = (statusNo: number, message: string) => {
  const normalizedMessage = message.toLowerCase();
  return (
    statusNo === 200 ||
    normalizedMessage.includes("don't have authen_code") ||
    normalizedMessage.includes('dm patient unable to claim') ||
    normalizedMessage.includes('dm patient received service less than 3 months') ||
    normalizedMessage.includes('ht patient unable to claim') ||
    normalizedMessage.includes('vaccine patient unable to claim') ||
    normalizedMessage.includes('dt patient unable to claim') ||
    normalizedMessage.includes('patient not new ht')
  );
};

/** การตรวจที่ติดเรื่องสิทธิ์เข้าใช้หรือระบบปลายทางขัดข้อง ไม่ได้บอกอะไรเกี่ยวกับรายการนั้น */
const isInconclusive = (code: number) => [0, 401, 403, 408, 429].includes(code) || code >= 500;

const readReply = (reply: MophReply) => {
  const { json } = reply;
  const messageTh = String(json.message_th || '');
  const messageEn = String(json.message || '');
  return {
    statusNo: Number(json.code || json.status || reply.status || 0),
    messageEn,
    text: `${messageTh} ${messageEn}`,
    message: `${messageTh}${messageTh && messageEn ? '(' : ''}${messageEn}${messageTh && messageEn ? ')' : ''}`,
    transactionUid: String((json.data as Record<string, unknown> | undefined)?.transaction_uid || ''),
  };
};

const result = (outcome: MophOutcome, message: string, flag = '', statusNo = 0, transactionUid = ''): MophRowResult =>
  ({ outcome, statusNo, message, transaction_uid: transactionUid, flag });

const readSaved = async (connection: Queryable, vn: string, type: string) => {
  const [rows] = await connection.query(
    'SELECT flag, note FROM mophclaim_send WHERE vn = ? AND type = ? LIMIT 1',
    [vn, type],
  ) as [Array<{ flag: string | null; note: string | null }>];
  return rows?.[0] ? { flag: String(rows[0].flag || '').trim().toUpperCase(), note: rows[0].note } : null;
};

const clearUnknown = (connection: Queryable, vn: string, type: string) => connection.query(
  'DELETE FROM mophclaim_send WHERE vn = ? AND type = ? AND flag = ?',
  [vn, type, MOPH_UNKNOWN_FLAG],
);

/** ไม่มีคำตอบจาก MOPH เอง มีแต่ตัวกลางตอบแทน หรือระบบล่มโดยไม่มีรหัสผล */
const isNoReply = ({ status, json }: MophReply) =>
  isGatewayWithoutReply(status) || (status >= 500 && !json.code && !json.status);

/** จองแถวก่อนส่ง คืนวิธียกเลิกการจอง หรือ null เมื่อแถวนั้นส่งไปแล้วหรือยังไม่ทราบผล */
const reserve = async (connection: Queryable, vn: string, type: string) => {
  const [inserted] = await connection.query(
    `INSERT IGNORE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
     VALUES (?, ?, CURDATE(), ?, '', ?)`,
    [vn, type, MOPH_UNKNOWN_FLAG, MOPH_UNKNOWN_MESSAGE],
  ) as [{ affectedRows?: number }];
  if (Number(inserted?.affectedRows || 0) === 1) return () => clearUnknown(connection, vn, type);
  // แถวเดิมที่ยังไม่มีสถานะส่ง คืนค่าเดิมเมื่อไม่ได้ส่ง
  const previous = await readSaved(connection, vn, type);
  const [updated] = await connection.query(
    `UPDATE mophclaim_send SET senddate = CURDATE(), flag = ?, note = ?
     WHERE vn = ? AND type = ? AND COALESCE(flag, '') NOT IN ('Y', 'C', ?)`,
    [MOPH_UNKNOWN_FLAG, MOPH_UNKNOWN_MESSAGE, vn, type, MOPH_UNKNOWN_FLAG],
  ) as [{ affectedRows?: number }];
  if (Number(updated?.affectedRows || 0) !== 1) return null;
  return () => connection.query(
    'UPDATE mophclaim_send SET flag = ?, note = ? WHERE vn = ? AND type = ? AND flag = ?',
    [previous?.flag || null, previous?.note ?? null, vn, type, MOPH_UNKNOWN_FLAG],
  );
};

const saveReply = async (connection: Queryable, vn: string, type: string, reply: ReturnType<typeof readReply>) => {
  const flag = reply.text.toLowerCase().includes('patient not new ht') ? 'C' : 'Y';
  await connection.query(
    `REPLACE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
     VALUES (?, ?, CURDATE(), ?, ?, ?)`,
    [vn, type, flag, reply.transactionUid, flag === 'C' ? reply.messageEn.slice(0, 200) : ''],
  );
  return result('saved', reply.message, flag, reply.statusNo, reply.transactionUid);
};

/** รายการที่กำลังส่งหรือตรวจอยู่ในเซิร์ฟเวอร์นี้ */
const activeRows = new Set<string>();

const sendRow = async (connection: Queryable, job: MophRequest): Promise<MophRowResult> => {
  const { vn, type } = job;
  const release = await reserve(connection, vn, type);
  if (!release) {
    const saved = await readSaved(connection, vn, type);
    if (saved?.flag === MOPH_UNKNOWN_FLAG) return result('unknown', MOPH_UNKNOWN_MESSAGE, MOPH_UNKNOWN_FLAG);
    return result(
      'skipped',
      saved?.flag === 'C' ? saved.note || 'MOPH ตรวจแล้วว่าส่งไม่ได้ จึงไม่ส่งซ้ำ' : 'ส่งรายการนี้ไปแล้ว จึงไม่ส่งซ้ำ',
      saved?.flag || '',
    );
  }
  let reply: MophReply;
  try {
    reply = await job.post();
  } catch (error) {
    if (!wasRequestNotSent(error)) return result('unknown', MOPH_UNKNOWN_MESSAGE, MOPH_UNKNOWN_FLAG);
    await release();
    return result('not_sent', NOT_SENT_MESSAGE);
  }
  if (isNoReply(reply)) {
    return result('unknown', MOPH_UNKNOWN_MESSAGE, MOPH_UNKNOWN_FLAG, reply.status);
  }
  const parsed = readReply(reply);
  if (shouldPersistMophResult(parsed.statusNo, parsed.text)) return saveReply(connection, vn, type, parsed);
  await release();
  return result('rejected', parsed.message, '', parsed.statusNo, parsed.transactionUid);
};

const checkRow = async (connection: Queryable, job: MophRequest): Promise<MophRowResult> => {
  const { vn, type } = job;
  const wasUnknown = (await readSaved(connection, vn, type))?.flag === MOPH_UNKNOWN_FLAG;
  const flag = wasUnknown ? MOPH_UNKNOWN_FLAG : '';
  let reply: MophReply;
  try {
    reply = await job.post();
  } catch {
    return result('failed', CHECK_FAILED_MESSAGE, flag);
  }
  const parsed = readReply(reply);
  if (shouldPersistMophResult(parsed.statusNo, parsed.text)) return saveReply(connection, vn, type, parsed);
  if (!wasUnknown) return result('rejected', parsed.message, '', parsed.statusNo, parsed.transactionUid);
  if (isInconclusive(reply.status) || isInconclusive(parsed.statusNo)) {
    return result('failed', `${CHECK_FAILED_MESSAGE}${parsed.message ? ` (${parsed.message})` : ''}`, flag, parsed.statusNo);
  }
  await clearUnknown(connection, vn, type);
  return result('resendable', `ตรวจสอบสถานะแล้ว ส่งใหม่ได้${parsed.message ? `: ${parsed.message}` : ''}`, '', parsed.statusNo);
};

/** ทำทีละแถวและคืนผลครบทุกแถวเสมอ แถวที่ล้มไม่ทำให้ผลของแถวอื่นหาย */
export const processMophRows = async (
  connection: Queryable,
  action: 'check' | 'send',
  jobs: MophRowJob[],
): Promise<MophRowResult[]> => {
  const results: MophRowResult[] = [];
  let noReply = 0;
  for (const job of jobs) {
    if ('skipReason' in job) {
      results.push(result('skipped', job.skipReason));
      continue;
    }
    if (!job.vn || !job.type) {
      results.push(result('failed', 'ไม่พบ VN หรือประเภทของรายการ'));
      continue;
    }
    if (noReply >= MAX_CONSECUTIVE_NO_REPLY) {
      results.push(result('skipped', STOPPED_MESSAGE));
      continue;
    }
    const key = JSON.stringify([job.vn, job.type.toUpperCase()]);
    if (activeRows.has(key)) {
      results.push(result('skipped', IN_PROGRESS_MESSAGE));
      continue;
    }
    activeRows.add(key);
    let asked = false;
    let replied = false;
    try {
      const tracked = { ...job, post: async () => {
        asked = true;
        const reply = await job.post();
        replied = !isNoReply(reply);
        return reply;
      } };
      results.push(await (action === 'send' ? sendRow : checkRow)(connection, tracked));
    } catch (error) {
      // ฐานข้อมูลล้ม แถวที่จองไว้ก่อนส่งยังเป็น "ไม่ทราบผล" จึงไม่ถูกส่งซ้ำเอง
      console.error(`MOPH ${action} row error:`, error instanceof Error ? error.message : error);
      if (action === 'check') results.push(result('failed', CHECK_FAILED_MESSAGE));
      else if (asked) results.push(result('unknown', MOPH_UNKNOWN_MESSAGE, MOPH_UNKNOWN_FLAG));
      else results.push(result('failed', 'บันทึกข้อมูลลงฐานข้อมูลไม่สำเร็จ รายการนี้ยังไม่ถูกส่ง'));
    } finally {
      activeRows.delete(key);
    }
    if (asked) noReply = replied ? 0 : noReply + 1;
  }
  return results;
};
