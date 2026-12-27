import crypto from 'crypto';

export type SubmissionReply = { status: number; body: Record<string, unknown> };

/** แถวใน fdh_submission_log ที่ใช้รหัสการส่งนี้ไปแล้ว */
export type SubmissionLogRow = {
  batch_uid: string;
  request_count: number;
  request_digest: string;
  response_status: number | null;
  success: number | boolean;
};

export type SubmissionReservation =
  | { state: 'reserved' }
  | { state: 'duplicate'; row: SubmissionLogRow }
  /** บันทึกลงฐานข้อมูลไม่ได้ เหลือการกันซ้ำในหน่วยความจำของเซิร์ฟเวอร์นี้ */
  | { state: 'unavailable' };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** หน้าเว็บรุ่นเก่ายังไม่ส่งรหัสมา จึงออกรหัสให้เพื่อให้ส่งได้ตามเดิม แต่คำขอนั้นกันซ้ำไม่ได้ */
export const resolveSubmissionId = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return crypto.randomUUID();
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
};

const REUSED_ID_ERROR = 'รหัสการส่งนี้ถูกใช้กับข้อมูลชุดอื่นแล้ว จึงไม่ส่งไป FDH กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง';

export const UNKNOWN_SUBMISSION_ERROR =
  'ส่งข้อมูลออกไปแล้วแต่ไม่ได้รับผลจาก FDH ไม่ทราบว่ารับไว้หรือไม่ กรุณาตรวจสถานะใน FDH ก่อนส่งซ้ำ';

const conflict = (batchUid: string, error: string): SubmissionReply => ({
  status: 409,
  body: { success: false, duplicate: true, batchUid, error },
});

/** ตอบจากผลที่บันทึกไว้ โดยไม่ส่งไป FDH อีก */
export const replyFromSubmissionLog = (row: SubmissionLogRow, requestDigest: string): SubmissionReply => {
  if (row.request_digest !== requestDigest) return conflict(row.batch_uid, REUSED_ID_ERROR);
  if (row.response_status === null) return conflict(row.batch_uid, UNKNOWN_SUBMISSION_ERROR);
  const success = Boolean(Number(row.success));
  return {
    status: success ? 200 : 502,
    body: {
      success,
      duplicate: true,
      batchUid: row.batch_uid,
      submittedVisits: Number(row.request_count),
      upstreamStatus: row.response_status,
      message: success ? 'FDH รับคำขอนี้แล้ว (ไม่ได้ส่งซ้ำ)' : 'FDH ปฏิเสธคำขอนี้แล้ว (ไม่ได้ส่งซ้ำ)',
    },
  };
};

/**
 * คำขอที่ใช้รหัสเดียวกันได้ผลเดียวกันโดยทำงานครั้งเดียว
 * เบราว์เซอร์ส่ง POST ซ้ำเองได้เมื่อการเชื่อมต่อหลุด คำขอซ้ำจึงรอผลของคำขอแรกที่ยังทำงานอยู่
 */
export const createSubmissionGuard = ({ keepMs = 10 * 60_000, now = Date.now } = {}) => {
  const entries = new Map<string, { fingerprint: string; reply: Promise<SubmissionReply>; expiresAt: number }>();

  return (id: string, request: unknown, submit: () => Promise<SubmissionReply>): Promise<SubmissionReply> => {
    for (const [key, entry] of entries) if (entry.expiresAt <= now()) entries.delete(key);

    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(request) ?? '').digest('hex');
    const existing = entries.get(id);
    if (existing) {
      return existing.fingerprint === fingerprint ? existing.reply : Promise.resolve(conflict(id, REUSED_ID_ERROR));
    }

    // ระหว่างทำงานไม่หมดอายุ เริ่มนับเมื่อได้ผลแล้ว
    const entry = { fingerprint, reply: submit(), expiresAt: Number.POSITIVE_INFINITY };
    entries.set(id, entry);
    const expire = () => { entry.expiresAt = now() + keepMs; };
    entry.reply.then(expire, expire);
    return entry.reply;
  };
};
