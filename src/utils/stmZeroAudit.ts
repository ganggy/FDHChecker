export type ZeroAction = 'review' | 'approval' | 'appeal' | 'deferred' | 'correction' | 'paid';
export type ZeroLifecycleStatus = 'action_required' | 'duplicate' | 'pending' | 'resolved';

export interface StmZeroRow {
  id: string; batch_id: number; source_filename: string; sheet_name: string;
  row_no: number | null; statement_no: string; tran_id: string;
  hn: string; vn: string; an: string; patient_name: string; service_date: string;
  encounter_type?: 'OP' | 'IP' | 'UNKNOWN';
  maininscl: string; errorcode: string; verifycode: string;
  amount: number | null; paid_amount: number | null; raw_data: Record<string, unknown>;
  matched: boolean; has_payment: boolean; payment_uncertain?: boolean; action: ZeroAction; reason: string;
  fdh_sent_today?: boolean;
  last_fdh_sent_at?: string | null;
  fdh_status_message?: string | null;
  fdh_transaction_uid?: string | null;
  fdh_passed?: boolean;
  is_resolved?: boolean;
  resolution_status?: string | null;
  resolution_reason?: string | null;
  resolved_at?: string | null;
  lifecycle_status?: ZeroLifecycleStatus;
  /** จำนวนแถวเดียวกันใน REP รอบก่อนที่ซ่อนไว้ */
  older_copies?: number;
}
export const ZERO_ACTION_LABELS: Record<ZeroAction, string> = {
  review: 'ตรวจเหตุผลก่อน', approval: 'ตรวจการอนุมัติ SMCS', appeal: 'ตรวจสิทธิทักท้วง OSR',
  deferred: 'ตรวจรอบจ่ายกองทุน', correction: 'ตรวจการเปิดแก้ไขส่งใหม่', paid: 'พบยอดจ่ายใน Visit เดียวกัน',
};

// "ไม่ผ่าน" มีคำว่า "ผ่าน" อยู่ในตัว จึงต้องตรวจคำปฏิเสธก่อนคำบวกเสมอ
const FDH_REJECTED = /ไม่\s*(?:ได้\s*)?(?:รับ\s*)?(?:การ\s*)?(?:ผ่าน|อนุมัติ|สำเร็จ|โอนเงิน)|ปฏิเสธ|reject|fail|\berror\b|\bden(?:y|ied)\b|unsuccess|\bnot\s+(?:pass|success|settled|approved)/i;
const FDH_WAITING = /รอ\s*(?:การ\s*|ผล\s*)?(?:อนุมัติ|โอนเงิน)|unsettled/i;

// FDH ไม่รับข้อมูลที่ส่งซ้ำ จึงไม่มีผลรอบใหม่ให้รอ
const FDH_DUPLICATE = /duplicate data visit/i;
// เรียก FDH ไม่ได้ หรือค้นแล้วไม่พบข้อมูล แปลว่ารอบนั้นส่งไม่ถึง
const FDH_NOT_DELIVERED = /forbidden|unauthorized|ยังไม่พบข้อมูลใน\s*FDH/i;

export const isFdhStatusRejected = (statusMessage: string | null | undefined): boolean =>
  FDH_REJECTED.test(statusMessage || '');

export const isFdhStatusPassed = (statusMessage: string | null | undefined): boolean => {
  if (!statusMessage || isFdhStatusRejected(statusMessage) || FDH_WAITING.test(statusMessage)) return false;
  const s = statusMessage.toLowerCase();
  return s.includes('ผ่าน') || s.includes('pass') || s.includes('settled') || s.includes('success') || s.includes('โอนเงิน') || s.includes('อนุมัติ');
};

export const computeZeroLifecycle = (row: {
  has_payment?: boolean;
  is_resolved?: boolean;
  fdh_passed?: boolean;
  fdh_sent_today?: boolean;
  last_fdh_sent_at?: string | null;
  fdh_status_message?: string | null;
}): ZeroLifecycleStatus => {
  if (row.is_resolved || row.has_payment || row.fdh_passed || isFdhStatusPassed(row.fdh_status_message)) {
    return 'resolved';
  }
  const message = row.fdh_status_message || '';
  if (FDH_DUPLICATE.test(message)) return 'duplicate';
  if (FDH_NOT_DELIVERED.test(message) && !row.fdh_sent_today) return 'action_required';
  // ถูกปฏิเสธเพราะส่งซ้ำ แปลว่ารายการเดิมยังอยู่ที่ FDH จึงไม่ใช่งานที่ต้องแก้แล้วส่งใหม่
  if (isFdhStatusRejected(row.fdh_status_message) && !row.fdh_status_message?.includes('เคยส่งแล้ว')) {
    return 'action_required';
  }
  if (row.fdh_sent_today || Boolean(row.last_fdh_sent_at)) {
    return 'pending';
  }
  return 'action_required';
};
export const isExplicitZero = (value: unknown): boolean => value != null && String(value).trim() !== ''
  && Number.isFinite(Number(value)) && Number(value) === 0;
export const parseOriginalRow = (value: unknown): Record<string, unknown> => {
  if (typeof value === 'string') { try { return parseOriginalRow(JSON.parse(value)); } catch { return {}; } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
};
export const originalPaidAmount = (raw: Record<string, unknown>): number | null => {
  const keys = ['paid', 'paid_amount', 'net_paid', 'net_amount', 'ยอดชำระ', 'ยอดรับสุทธิ', 'ยอดเงินสุทธิ',
    'ชดเชยสุทธิ', 'จ่ายชดเชย', 'จ่ายชดเชยสุทธิ', 'ยอดชดเชยสุทธิ', 'ยอดชดเชยทั้งสิ้น', 'ยอดชดเชยหลังหักเงินเดือน',
    'จ่ายชดเชยหลังหัก พรบ.และเงินเดือน', 'พึงรับ', 'พึงรับทั้งหมด', 'เงินที่จ่าย', 'จำนวนเงินที่จ่าย'];
  for (const key of keys) {
    const entry = Object.entries(raw).find(([name]) => name.trim().toLowerCase() === key);
    if (entry && entry[1] != null && String(entry[1]).trim() !== '') {
      const value = Number(String(entry[1]).replace(/,/g, ''));
      return Number.isFinite(value) ? value : null;
    }
  }
  return null;
};
export const resolveUniqueRepVisit = (hn: string, tranId: string, records: Array<Record<string, unknown>>): { vn: string; an: string } | null => {
  if (!hn || !tranId) return null;
  const keys = [...new Set(records.filter(p => String(p.tran_id ?? '') === tranId && String(p.hn ?? '').trim() === hn)
    .map(p => String(p.an ?? '').trim() && String(p.an).trim() !== tranId ? `an:${String(p.an).trim()}` : String(p.vn ?? '').trim() && String(p.vn).trim() !== tranId ? `vn:${String(p.vn).trim()}` : '').filter(Boolean))];
  if (keys.length !== 1) return null;
  return keys[0].startsWith('an:') ? { an: keys[0].slice(3), vn: '' } : { vn: keys[0].slice(3), an: '' };
};
// Guidance only: the official system and current fund rules determine permission to resend.
export const classifyZeroAction = (row: Pick<StmZeroRow, 'has_payment' | 'errorcode' | 'verifycode' | 'maininscl' | 'raw_data'>): ZeroAction => {
  if (row.has_payment) return 'paid';
  const codes = `${row.errorcode} ${row.verifycode} ${Object.values(row.raw_data).filter(v => typeof v === 'string').join(' ')}`.toUpperCase();
  if (/\b[WD]305\b/.test(codes)) return 'approval';
  if (/\bD0(?:01|10|12|13)\b/.test(codes)) return 'appeal';
  if (/\bD011\b/.test(codes)) return 'correction';
  if (/\bHERB_GB\b/.test(`${row.maininscl} ${codes}`)) return 'deferred';
  return 'review';
};
export const canPrepareZeroResend = (row: StmZeroRow): boolean => row.matched && !row.has_payment && !row.payment_uncertain
  && isExplicitZero(row.paid_amount) && (row.action === 'review' || row.action === 'correction');

const rawText = (raw: Record<string, unknown>, name: string): string => {
  const entry = Object.entries(raw).find(([key]) => key.trim() === name);
  return entry?.[1] == null ? '' : String(entry[1]).trim();
};

/** รายการยา/บริการของแถวใน REP Data Sheet 0 (หนึ่งแถวคือหนึ่งรายการ ไม่ใช่หนึ่ง Visit) */
export const sheetZeroItem = (raw: Record<string, unknown>) => ({
  fund: rawText(raw, 'กองทุน'), code: rawText(raw, 'รหัสเบิก'), category: rawText(raw, 'หมวดค่าใช้จ่าย'),
  requested: rawText(raw, 'จำนวนขอเบิก'), paid: rawText(raw, 'จำนวนจ่าย'),
});

/** ปีงบประมาณไทยของวันที่ YYYY-MM-DD เริ่ม 1 ตุลาคม */
export const thaiFiscalYear = (date: string | null | undefined): number | null => {
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(date || '');
  return match ? Number(match[1]) + 543 + (Number(match[2]) >= 10 ? 1 : 0) : null;
};

/**
 * รายการเดียวกันกลับมาใน REP หลายไฟล์ได้ ให้เหลือแถวจากไฟล์ล่าสุด
 * ถ้าในไฟล์เดียวมีรหัสเดียวกันหลายแถว ถือเป็นคนละรายการ ไม่ยุบรวม แถวที่ไม่มี TRAN_ID หรือรหัสเบิกไม่ยุบ
 */
export const latestSheetZeroRows = <T extends { id: string; batch_id: number; tran_id: string; raw_data: Record<string, unknown> }>(
  rows: T[],
): Array<T & { older_ids: string[] }> => {
  const order = (row: T) => Number(row.id.replace(/\D/g, ''));
  const groups = new Map<string, Map<number, T[]>>();
  const kept: Array<T & { older_ids: string[] }> = [];
  for (const row of rows) {
    const { code } = sheetZeroItem(row.raw_data);
    if (!row.tran_id || !code) { kept.push({ ...row, older_ids: [] }); continue; }
    const key = JSON.stringify([row.tran_id, code]);
    const batches = groups.get(key) || new Map<number, T[]>();
    batches.set(row.batch_id, [...(batches.get(row.batch_id) || []), row]);
    groups.set(key, batches);
  }
  for (const batches of groups.values()) {
    const [latest, ...older] = [...batches.entries()].sort((a, b) => b[0] - a[0]).map(([, items]) => items);
    const olderIds = older.flat().map((row) => row.id);
    latest.forEach((row, index) => kept.push({ ...row, older_ids: index === 0 ? olderIds : [] }));
  }
  return kept.sort((a, b) => order(b) - order(a));
};

export type ZeroPayment = 'zero' | 'paid' | 'unknown';
export const zeroPaymentOf = (row: Pick<StmZeroRow, 'paid_amount'>): ZeroPayment =>
  row.paid_amount == null ? 'unknown' : isExplicitZero(row.paid_amount) ? 'zero' : 'paid';

export interface ZeroAuditFilters {
  action?: string; match?: string; search?: string; fdhStatus?: string; lifecycle?: string; payment?: string;
}
const picked = (value: unknown) => { const text = String(value ?? '').trim().toLowerCase(); return text === 'all' ? '' : text; };

/** ตัวกรองเดียวที่ตาราง ไฟล์ Excel การเลือกทุกหน้า และการแก้แบบกลุ่มใช้ร่วมกัน รายการที่แก้ต้องตรงกับที่เห็น */
export const filterZeroRows = (rows: StmZeroRow[], filters: ZeroAuditFilters): StmZeroRow[] => {
  const search = picked(filters.search === 'all' ? '' : filters.search);
  const [action, match, fdh, lifecycle, payment] = [filters.action, filters.match, filters.fdhStatus, filters.lifecycle, filters.payment].map(picked);
  return rows.filter((r) => (!action || r.action === action)
    && (!search || [r.hn, r.vn, r.an, r.tran_id, r.errorcode, r.verifycode, r.source_filename, r.statement_no,
      ...Object.values(r.raw_data).filter((v): v is string => typeof v === 'string')].some((v) => v.toLowerCase().includes(search)))
    && (match !== 'unmatched' || !r.matched) && (match !== 'matched' || r.matched)
    && (fdh !== 'unsent' || !r.last_fdh_sent_at)
    && (fdh !== 'sent_today' || Boolean(r.fdh_sent_today))
    && ((fdh !== 'sent_previously' && fdh !== 'sent_any') || Boolean(r.last_fdh_sent_at))
    && (!lifecycle || r.lifecycle_status === lifecycle)
    && (!payment || zeroPaymentOf(r) === payment));
};

export const canPrepareRepSheetZeroResend = (row: StmZeroRow): boolean =>
  row.matched && Boolean(row.vn || row.an);
