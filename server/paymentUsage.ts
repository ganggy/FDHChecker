import { normalizeHnKey, normalizeIdentifier } from './arSubledgerAutoMatch.js';

/** ตัวตนของรายการจ่ายหนึ่งแถว ใช้ record_uid เพราะ id ของแถวเปลี่ยนได้เมื่อลบและนำเข้าใหม่ */
export interface PaymentIdentity {
  source: 'STM' | 'INV' | 'REP';
  record_uid: string;
  tran_id: string | null;
  ref_no: string;
  hn: string | null;
  an: string | null;
  service_date: string;
}

export type PaymentUsageOwner = 'SETTLEMENT' | 'AUTO_MATCH';

export interface UsedPayment {
  /** ประเภทเอกสารที่ถูกใช้จริง ข้อมูลเก่าอาจใช้ทั้ง STM และ INV ของเงินก้อนเดียวกัน */
  sources: Array<PaymentIdentity['source']>;
  label: string;
}

type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

/**
 * รหัสเงินหนึ่งก้อน: STM, INV และ REP ที่ TRAN_ID เดียวกันคือเงินก้อนเดียวกัน (การเงินยืนยัน STM กับ INV แล้ว)
 * แถวที่ไม่มี TRAN_ID ใช้ record_uid ของตัวเอง เพราะไม่มีหลักฐานว่าเป็นเงินก้อนเดียวกับแถวอื่น
 */
export const resolvePaymentKey = (payment: Pick<PaymentIdentity, 'source' | 'record_uid' | 'tran_id'>): string => {
  const uid = String(payment.record_uid || '').trim();
  const tranId = String(payment.tran_id || '').trim();
  const ownUid = payment.source === 'REP' ? `REP:${uid}` : uid;
  return (tranId && ownUid === `${payment.source}:${tranId}` ? `STM:${tranId}` : ownUid).toUpperCase();
};

const chunk = <T>(values: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
};

const dayDiff = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

/** Auto-Match รุ่นแรกลงหมายเหตุโดยไม่มีรหัสชุด: [AutoMatch STM เลขอ้างอิง] */
const LEGACY_MATCH_TAG = /\[AutoMatch (?:STM|REP) ([^\]]*)\]/g;

export const LEGACY_MATCH_LABEL = 'ตัดเร็วในงบทดลองรุ่นแรก (ไม่มีรหัสชุด)';

export const LEGACY_MATCH_ERROR =
  'เคยตัดด้วย Auto-Match รุ่นแรก และเครดิตเดิมยังอยู่ในบัญชีคุม กรุณายกเลิกชุดเดิมในประวัติ Auto-Match ของงวดนั้นก่อน จึงจะตัดใหม่ได้';

export interface LegacyMatchedDebt {
  id: number;
  visit_key: string;
  account_code: string;
  origin_period_ym: string;
  patient_type: string;
  vn: string | null;
  an: string | null;
  hn: string | null;
  service_date: string;
  notes: string;
}

/**
 * ลูกหนี้ที่ Auto-Match รุ่นแรกตัดไว้ และเครดิตของบัญชีนั้นยังมีผลในงบทดลอง
 * การคำนวณงวดเคยล้างยอดรายตัวจนหนี้กลับมาเปิด ถ้าตัดอีกครั้งบัญชีคุมจะถูกตัดซ้ำ
 */
export async function loadLegacyMatchedDebts(connection: QueryConnection): Promise<LegacyMatchedDebt[]> {
  const [rows] = await connection.query(
    `SELECT s.id, s.visit_key, s.account_code, s.origin_period_ym, s.patient_type, s.vn, s.an, s.hn,
            DATE_FORMAT(s.service_date, '%Y-%m-%d') AS service_date, s.notes
     FROM ar_subledger_item s
     WHERE s.auto_match_batch_id IS NULL
       AND (s.notes LIKE '%[AutoMatch STM %' OR s.notes LIKE '%[AutoMatch REP %')
       AND s.account_code IN (
         SELECT m.account_code FROM ar_trial_balance_manual_entry m
         WHERE m.entry_type = 'MANUAL_CREDIT' AND m.ref_no = 'AUTO-MATCH'
           AND m.auto_match_batch_id IS NULL AND COALESCE(m.status, 'ACTIVE') = 'ACTIVE')`
  );
  return (Array.isArray(rows) ? rows : []) as LegacyMatchedDebt[];
}

/** ค้นหารายการจ่ายที่ใช้ตัดหนี้ไปแล้ว คืนค่าเป็น Map ตาม resolvePaymentKey */
export async function findUsedPayments(
  connection: QueryConnection,
  payments: PaymentIdentity[]
): Promise<Map<string, UsedPayment>> {
  const used = new Map<string, UsedPayment>();
  if (payments.length === 0) return used;
  const keys = [...new Set(payments.map(resolvePaymentKey))];
  const addUsed = (key: string, source: PaymentIdentity['source'], label: string) => {
    const previous = used.get(key);
    if (!previous) used.set(key, { sources: [source], label });
    else if (!previous.sources.includes(source)) previous.sources.push(source);
  };

  for (const part of chunk(keys, 1000)) {
    const placeholders = part.map(() => '?').join(',');
    // เงินก้อนเดียวกันอาจถูกตัดผ่านแถว STM หรือแถว INV
    const uids = [...new Set(part.flatMap((key) => (key.startsWith('STM:') ? [key, `INV:${key.slice(4)}`] : [key])))];
    // ใบสำคัญที่ออกก่อนมีตารางการใช้เงิน อ้างถึงแถว STM/INV ด้วย id เท่านั้น
    const [voucherRows] = await connection.query(
      `SELECT s.data_type, s.record_uid, s.tran_id, b.settlement_no
       FROM repstm_statement_data s
       INNER JOIN receivable_settlement_item i ON i.statement_record_id = s.id
       INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
       WHERE s.data_type IN ('STM', 'INV') AND s.record_uid IN (${uids.map(() => '?').join(',')})
         AND COALESCE(b.status, 'ACTIVE') <> 'VOIDED'`,
      uids
    );
    for (const row of (voucherRows || []) as any[]) {
      const source = String(row.data_type) === 'INV' ? 'INV' : 'STM';
      const key = resolvePaymentKey({ source, record_uid: row.record_uid, tran_id: row.tran_id });
      addUsed(key, source, `ใบสำคัญ ${String(row.settlement_no || '')}`);
    }

    const [usageRows] = await connection.query(
      `SELECT u.active_key, u.payment_source, u.used_by_type, u.used_by_ref, b.settlement_no
       FROM receivable_payment_usage u
       LEFT JOIN receivable_settlement_batch b
         ON u.used_by_type = 'SETTLEMENT' AND b.id = CAST(u.used_by_ref AS UNSIGNED)
       WHERE u.active_key IN (${placeholders})`,
      part
    );
    for (const row of (usageRows || []) as any[]) {
      addUsed(
        String(row.active_key).trim().toUpperCase(),
        String(row.payment_source) as PaymentIdentity['source'],
        String(row.used_by_type) === 'AUTO_MATCH'
          ? `ตัดเร็วในงบทดลอง (${String(row.used_by_ref)})`
          : `ใบสำคัญ ${String(row.settlement_no || row.used_by_ref)}`
      );
    }
  }

  // Auto-Match ก่อนมีตารางการใช้เงินบันทึกไว้เฉพาะเลขอ้างอิงในหมายเหตุ จึงเทียบด้วยเลขอ้างอิงกับผู้ป่วยและวันที่
  const [noteRows] = await connection.query(
    `SELECT hn, an, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, notes
     FROM ar_subledger_item WHERE notes LIKE '%[AutoMatch %'`
  );
  if (!Array.isArray(noteRows) || noteRows.length === 0) return used;
  const [refRows] = await connection.query(
    `SELECT DISTINCT used_by_ref FROM receivable_payment_usage WHERE used_by_type = 'AUTO_MATCH'`
  );
  const recordedRefs = new Set(((refRows || []) as any[]).map((row) => String(row.used_by_ref)));
  const legacyByRef = new Map<string, Array<{ hn: string; an: string; date: string; batch: string }>>();
  for (const row of noteRows as any[]) {
    const notes = String(row.notes || '');
    for (const [, batch, source, ref] of notes.matchAll(/\[AutoMatch (\S+) (STM|REP) ([^\]]*)\]/g)) {
      if (recordedRefs.has(batch) || notes.includes(`[VOID ${batch}:`)) continue;
      const key = `${source}|${normalizeIdentifier(ref)}`;
      const list = legacyByRef.get(key) || [];
      list.push({
        hn: normalizeHnKey(row.hn),
        an: normalizeIdentifier(row.an),
        date: String(row.service_date || ''),
        batch,
      });
      legacyByRef.set(key, list);
    }
  }
  if ((noteRows as any[]).some((row) => String(row.notes || '').search(LEGACY_MATCH_TAG) >= 0)) {
    for (const debt of await loadLegacyMatchedDebts(connection)) {
      for (const [, ref] of String(debt.notes || '').matchAll(LEGACY_MATCH_TAG)) {
        // แถว STM บางส่วนถูกย้ายไปเป็น REP ภายหลัง จึงเทียบเลขอ้างอิงทั้งสองประเภท
        for (const source of ['STM', 'REP']) {
          const key = `${source}|${normalizeIdentifier(ref)}`;
          const list = legacyByRef.get(key) || [];
          list.push({
            hn: normalizeHnKey(debt.hn),
            an: normalizeIdentifier(debt.an),
            date: String(debt.service_date || ''),
            batch: '',
          });
          legacyByRef.set(key, list);
        }
      }
    }
  }
  for (const payment of payments) {
    const key = resolvePaymentKey(payment);
    if (used.get(key)?.sources.includes(payment.source)) continue;
    const refKey = `${payment.source === 'REP' ? 'REP' : 'STM'}|${normalizeIdentifier(String(payment.ref_no || '').slice(0, 64))}`;
    const an = normalizeIdentifier(payment.an);
    const hn = normalizeHnKey(payment.hn);
    const hit = (legacyByRef.get(refKey) || []).find((item) =>
      item.an && an ? item.an === an : Boolean(hn) && item.hn === hn && dayDiff(item.date, payment.service_date) <= 3
    );
    if (hit) addUsed(key, payment.source, hit.batch ? `ตัดเร็วในงบทดลอง (${hit.batch})` : LEGACY_MATCH_LABEL);
  }
  return used;
}

/** บันทึกว่าเงินถูกใช้แล้ว ต้องเรียกใน transaction เดียวกับการตัดหนี้ unique key กันการใช้ซ้ำ */
export async function recordPaymentUsage(
  connection: QueryConnection,
  owner: { type: PaymentUsageOwner; ref: string },
  rows: Array<{
    payment: Pick<PaymentIdentity, 'source' | 'record_uid' | 'tran_id'>;
    paid_amount: number;
    subledger_id?: number;
    /** ยอดที่ลงในลูกหนี้รายตัว เก็บไว้เพื่อคืนเฉพาะส่วนนี้เมื่อยกเลิก */
    applied?: { settled: number; writeoff: number; over: number };
  }>,
  actor: string
): Promise<void> {
  try {
    for (const part of chunk(rows, 500)) {
      await connection.query(
        `INSERT INTO receivable_payment_usage
           (active_key, payment_source, record_uid, paid_amount, used_by_type, used_by_ref, subledger_id,
            settled_amount, writeoff_amount, over_amount, created_by)
         VALUES ?`,
        [
          part.map((row) => [
            resolvePaymentKey(row.payment),
            row.payment.source,
            row.payment.record_uid,
            row.paid_amount,
            owner.type,
            owner.ref,
            row.subledger_id ?? null,
            row.applied?.settled ?? null,
            row.applied?.writeoff ?? null,
            row.applied?.over ?? null,
            (actor || 'system').slice(0, 128),
          ]),
        ]
      );
    }
  } catch (error) {
    if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
      throw new Error('มีรายการจ่ายที่ใช้ตัดหนี้ไปแล้วหรือถูกเลือกซ้ำ กรุณาโหลดข้อมูลใหม่');
    }
    throw error;
  }
}

/** คืนสิทธิ์ใช้เงินเมื่อยกเลิกใบสำคัญหรือชุดตัดเร็ว โดยเก็บประวัติเดิมไว้ */
export async function releasePaymentUsage(
  connection: QueryConnection,
  owner: { type: PaymentUsageOwner; ref: string },
  actor: string
): Promise<void> {
  await connection.query(
    `UPDATE receivable_payment_usage
     SET active_key = NULL, released_by = ?, released_at = NOW()
     WHERE used_by_type = ? AND used_by_ref = ? AND active_key IS NOT NULL`,
    [(actor || 'system').slice(0, 128), owner.type, owner.ref]
  );
}

/** ห้ามลบชุดนำเข้าที่มีเงินใช้ตัดหนี้อยู่ แถวถูกล็อกไว้จนจบ transaction ของผู้เรียก */
export async function assertImportBatchPaymentsUnused(connection: QueryConnection, batchId: number): Promise<void> {
  const [statementRows] = await connection.query(
    `SELECT data_type AS source, record_uid, tran_id, statement_no AS ref_no, hn, an,
            DATE_FORMAT(COALESCE(service_datetime, senddate), '%Y-%m-%d') AS service_date
     FROM repstm_statement_data WHERE batch_id = ? FOR UPDATE`,
    [batchId]
  );
  const [repRows] = await connection.query(
    `SELECT 'REP' AS source, record_uid, tran_id, rep_no AS ref_no, hn, an,
            DATE_FORMAT(COALESCE(admdate, dchdate, senddate), '%Y-%m-%d') AS service_date
     FROM rep_data WHERE batch_id = ? FOR UPDATE`,
    [batchId]
  );
  const payments = [...(statementRows || []), ...(repRows || [])] as PaymentIdentity[];
  const used = await findUsedPayments(connection, payments);
  const labels = new Set<string>();
  let count = 0;
  for (const payment of payments) {
    const hit = used.get(resolvePaymentKey(payment));
    if (!hit || !hit.sources.includes(payment.source)) continue;
    count += 1;
    labels.add(hit.label);
  }
  if (count === 0) return;
  const shown = [...labels].slice(0, 3).join(', ');
  throw new Error(
    `ลบไม่ได้ เพราะมี ${count} รายการในชุดนี้ใช้ตัดหนี้แล้ว: ${shown}${labels.size > 3 ? ` และอีก ${labels.size - 3} ชุด` : ''} กรุณายกเลิกการตัดหนี้ก่อน`
  );
}
