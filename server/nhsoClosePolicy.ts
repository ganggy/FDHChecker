import { isNhsoCloseRightEligible } from '../src/utils/ofcApproveCode.js';

export const NHSO_CLOSE_PRODUCTION_HOST = 'nhsoapi.nhso.go.th';

const ADMITTED_OVSTOST = new Set(['01', '02', '03', '04', '05', '09', '52', '54']);
const DISCHARGED_OUTCOMES = new Set(['กลับบ้าน', 'ตรวจแล้ว']);

export type NhsoCloseState = 'closed' | 'ready' | 'blocked';

export interface NhsoCloseVisit {
  cid?: unknown;
  an?: unknown;
  ovstost?: unknown;
  cur_dep?: unknown;
  visit_outcome?: unknown;
  hipdata_code?: unknown;
  pttype?: unknown;
  pttype_name?: unknown;
  service_date?: unknown;
  income?: unknown;
  nhso_status?: unknown;
  /** รหัส EP จากแหล่งใดก็ได้ (nhso_confirm_privilege, authenhos, visit_pttype) */
  close_code?: unknown;
}

const text = (value: unknown) => String(value ?? '').trim();

export const NHSO_CLOSE_UNKNOWN_MESSAGE =
  'ส่งปิดสิทธิออกไปแล้วแต่ไม่ได้รับผลจาก สปสช. ไม่ทราบว่าปิดแล้วหรือไม่ กรุณาตรวจสถานะกับ สปสช. ก่อน แล้วส่งซ้ำได้จากหน้าปิดสิทธิ สปสช.';

/** มีเวลาส่งแต่ไม่มีเวลาตอบ คือส่งออกไปแล้วและยังไม่ทราบผล */
export const isNhsoCloseUnknown = (row: {
  nhso_status?: unknown;
  nhso_requst_datetime?: unknown;
  nhso_response_datetime?: unknown;
}) => text(row.nhso_status) === 'E' && Boolean(row.nhso_requst_datetime) && !row.nhso_response_datetime;

/** เงื่อนไข SQL เดียวกับ isNhsoCloseUnknown */
export const NHSO_CLOSE_UNKNOWN_SQL =
  "(IFNULL(ncp.nhso_status, '') = 'E' AND ncp.nhso_requst_datetime IS NOT NULL AND ncp.nhso_response_datetime IS NULL)";

export const isValidThaiCid = (cid: string) => {
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(cid[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(cid[12]);
};

export const bangkokDate = (now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now);

/**
 * ตรวจ visit จากข้อมูลใน HOSxP ก่อนส่งปิดสิทธิ
 * เงื่อนไขวันที่และยอดเงินอ้างอิงข้อความที่ สปสช. ตอบกลับจริง:
 * "serviceDateTime วันที่เข้ารับบริการต้องเป็นวันที่ปัจจุบันหรือเมื่อวานเท่านั้น" และ "totalAmount ต้องมากกว่า 0"
 */
export const evaluateNhsoCloseVisit = (visit: NhsoCloseVisit, now: Date = new Date()): { state: NhsoCloseState; reason: string } => {
  if (text(visit.nhso_status) === 'Y' || /^EP/i.test(text(visit.close_code))) {
    return { state: 'closed', reason: 'รายการนี้ปิดสิทธิแล้ว' };
  }
  const blocked = (reason: string) => ({ state: 'blocked' as const, reason });

  if (!isNhsoCloseRightEligible({ hipdata_code: visit.hipdata_code, pttype: visit.pttype, pttypeName: visit.pttype_name })) {
    return blocked('สิทธิไม่เข้าเกณฑ์ปิดสิทธิ (รองรับเฉพาะ UCS, LGO, WEL)');
  }
  const ovstost = text(visit.ovstost);
  if (text(visit.an) || ADMITTED_OVSTOST.has(ovstost)) return blocked('รับไว้เป็นผู้ป่วยใน');
  const discharged = DISCHARGED_OUTCOMES.has(text(visit.visit_outcome))
    || ovstost === '99' || ovstost === '999' || text(visit.cur_dep) === '999';
  if (!discharged) return blocked('ยังไม่เสร็จสิ้นบริการ');
  if (!isValidThaiCid(text(visit.cid))) return blocked('เลขบัตรประชาชนไม่ถูกต้อง');

  const serviceDate = text(visit.service_date);
  const today = bangkokDate(now);
  const yesterday = bangkokDate(new Date(now.getTime() - 86_400_000));
  if (serviceDate !== today && serviceDate !== yesterday) return blocked('เกินกำหนด สปสช. รับเฉพาะวันนี้และเมื่อวาน');
  if (!(Number(visit.income || 0) > 0)) return blocked('ยอดค่าใช้จ่ายเป็น 0');
  return { state: 'ready', reason: '' };
};

/** เวลาใน HOSxP เป็นเวลาไทยเสมอ จึงไม่อิงเขตเวลาของเครื่องเซิร์ฟเวอร์ และไม่เดาเวลาแทนเมื่อข้อมูลผิด */
export const hosxpDateTimeToMillis = (date: unknown, time: unknown) => {
  const millis = Date.parse(`${text(date)}T${text(time) || '00:00:00'}+07:00`);
  if (Number.isNaN(millis)) throw new Error('วันเวลารับบริการไม่ถูกต้อง');
  return millis;
};

/** ลองวิธีส่ง token แบบอื่นเฉพาะเมื่อ สปสช. ปฏิเสธตัวตน เพื่อไม่ให้รายการเดียวถูกส่งซ้ำหลายครั้ง */
export const isNhsoAuthRejection = (status: number, message: string) =>
  status === 401 || status === 403 || (status >= 400 && /invalid\s*token|unauthori[sz]ed/i.test(message));

export const assertNhsoCloseEnvironment = (environment: 'prd' | 'uat', baseUrl: string) => {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('ที่อยู่ระบบปิดสิทธิ (Endpoint) ไม่ถูกต้อง');
  }
  if (environment === 'uat' && url.hostname.toLowerCase() === NHSO_CLOSE_PRODUCTION_HOST) {
    throw new Error('เลือกโหมดทดสอบ (UAT) แต่ Endpoint เป็นระบบจริงของ สปสช. กรุณาแก้ Endpoint ก่อนส่ง');
  }
};

export const validateNhsoCloseBaseUrl = (value: string) => {
  let url: URL | null = null;
  try { url = new URL(value); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || !/(^|\.)nhso\.go\.th$/i.test(url.hostname)) {
    return 'Endpoint ต้องเป็น https และอยู่ภายใต้ nhso.go.th';
  }
  return '';
};
