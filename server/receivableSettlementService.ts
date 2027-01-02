import { getRepstmConnection, getUTFConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import { RECEIVABLE_RIGHT_MAPPINGS, type ReceivableRightMapping } from './receivableMapping.js';
import {
  NON_NHSO_FUND_CATALOG,
  getClaimDocChecklistForFund,
  getNonNhsoFundByKey,
  getOfficialDebtorAccountName,
  resolveFundMappings,
  type ClaimDocRequirement,
  type NonNhsoFundDefinition,
} from './nonNhsoFundCatalog.js';
import businessRules from './config/business_rules.json';
import { readHospitalIdentity } from './siteProfile.js';
import {
  syncRvpClaimSettlementLink,
  type RvpBenefitType,
  type RvpClaimStatus,
} from './rvpClaimRequestService.js';
import {
  SETTLEMENT_DEBTOR_CREDIT_SQL,
  postLockedPeriodReversal,
  refreshOpenPeriods, syncSubledgerSettlements,
} from './arTrialBalanceService.js';
import { assertDateNotInLockedPeriod } from './arPeriodLock.js';
import { assertDebtsNotMoved, assertVouchersMatchLedger } from './memoLedger.js';
import {
  findUsedPayments,
  LEGACY_MATCH_ERROR,
  LEGACY_MATCH_LABEL,
  loadLegacyMatchedDebts,
  recordPaymentUsage,
  releasePaymentUsage,
  resolvePaymentKey,
  type PaymentIdentity,
} from './paymentUsage.js';
import {
  matchSubledgerWithPayments,
  normalizeHnKey,
  normalizeIdentifier,
  resolveStatementPaidAmount,
  type AutoMatchSubledgerInput,
} from './arSubledgerAutoMatch.js';
import type { PoolConnection } from 'mysql2/promise';

export interface SettlementStatementSummary {
  statement_no: string;
  data_type: string;
  filefrom: string;
  record_count: number;
  total_paid_amount: number;
  total_invoice_amount: number;
  min_service_date: string | null;
  max_service_date: string | null;
  filename: string;
  imported_at: string;
}

export interface SettlementCandidateItem {
  id: number;
  statement_no: string;
  tran_id: string | null;
  hn: string | null;
  vn: string | null;
  an: string | null;
  cid: string | null;
  patient_name: string | null;
  patient_type: string;
  service_date: string | null;
  maininscl: string | null;
  subinscl: string | null;
  errorcode: string | null;
  verifycode: string | null;
  debtor_code: string;
  revenue_code: string;
  claimable_amount: number;
  paid_amount: number;
  payment_known?: boolean;
  mapping_known?: boolean;
  diff_amount: number;
  settle_action: 'full' | 'partial' | 'writeoff_diff' | 'hold_appeal';
  match_level?: SettlementMatchLevel;
  /** ยอดเรียกเก็บในไฟล์ Statement ใช้อ้างอิงเท่านั้น ไม่ใช่ยอดหนี้ในบัญชี */
  billed_amount?: number;
  /** เหตุผลที่แถวนี้ยังผูกกับทะเบียนลูกหนี้ไม่ได้ */
  ledger_note?: string | null;
  already_settled?: boolean;
  settled_no?: string | null;
  notes?: string;
}

export interface SettlementJournalEntry {
  type: 'DEBIT' | 'CREDIT';
  account_code: string;
  account_name: string;
  amount: number;
}

export interface SettlementCandidateResult {
  statement_no: string;
  payer_type: string;
  total_cases: number;
  /** แถวที่พบลูกหนี้ที่ยังค้างในทะเบียน */
  linked_cases?: number;
  total_claimable: number;
  total_received: number;
  total_diff: number;
  total_disallowance: number;
  total_overpay: number;
  items: SettlementCandidateItem[];
  journal_entries: SettlementJournalEntry[];
  is_balanced: boolean;
}

export interface ExecuteSettlementPayload {
  payer_type: string;
  statement_no: string;
  transfer_date: string;
  bank_account?: string;
  notes?: string;
  created_by?: string;
  items: Array<{
    statement_record_id?: number;
    patient_type: string;
    vn?: string | null;
    an?: string | null;
    hn?: string | null;
    cid?: string | null;
    patient_name?: string | null;
    service_date?: string | null;
    pttype?: string | null;
    pttype_name?: string | null;
    hipdata_code?: string | null;
    debtor_code?: string | null;
    revenue_code?: string | null;
    claimable_amount: number;
    paid_amount: number;
    diff_amount: number;
    settle_action: string;
    error_code?: string | null;
    notes?: string | null;
  }>;
}

export const findRightMapping = (hipdataCode?: string | null, pttype?: string | null): ReceivableRightMapping | undefined => {
  if (pttype) return RECEIVABLE_RIGHT_MAPPINGS.find(item => item.hosxp_code === pttype);
  const matches = RECEIVABLE_RIGHT_MAPPINGS.filter(item => item.hipdata_code === String(hipdataCode || '').trim().toUpperCase());
  const accounts = new Set(matches.map(item => JSON.stringify([item.debtor_opd, item.debtor_ipd, item.revenue_opd, item.revenue_ipd])));
  return accounts.size === 1 ? matches[0] : undefined;
};

export type SettlementMatchLevel = 'exact' | 'strong' | 'weak' | 'none';

/** ระดับความเชื่อมั่นของการจับคู่รายการ STM กับลูกหนี้ (ไม่ใช้ยอดเงินตัดสิน) */
export const classifyMatchLevel = (item: {
  tran_id?: string | null; hn?: string | null; vn?: string | null; an?: string | null;
  cid?: string | null; service_date?: string | null; mapping_known?: boolean; payment_known?: boolean;
}): SettlementMatchLevel => {
  const has = (value?: string | null) => Boolean(value && String(value).trim());
  if (item.mapping_known === false || item.payment_known === false) return has(item.cid) ? 'weak' : 'none';
  if (has(item.tran_id) && has(item.hn) && has(item.service_date)) return 'exact';
  if (has(item.hn) && (has(item.vn) || has(item.an))) return 'strong';
  if (has(item.cid) && has(item.service_date)) return 'weak';
  return 'none';
};

const BANK_ACCOUNT = { code: '1101010104.101', name: 'เงินฝากธนาคารในงบประมาณ/เงินบำรุง' };
const DISALLOWANCE_ACCOUNT = { code: '5103010102.101', name: 'ค่ารักษาพยาบาลต่ำกว่าเกณฑ์/ส่วนลดจ่าย' };
const BAD_DEBT_ACCOUNT = { code: '5104010101.101', name: 'ค่าเผื่อหนี้สงสัยจะสูญ/ตัดจำหน่ายหนี้สูญ' };
const OVERPAY_ACCOUNT = { code: '4301020105.101', name: 'รายได้ค่ารักษาพยาบาลสูงกว่าเกณฑ์/เงินชดเชยเพิ่ม' };

/** สร้างรายการบัญชีชุดเดียวกันทั้งหน้าพรีวิวและตอนบันทึก โดยเครดิตลูกหนี้แยกตามรหัสบัญชีจาก mapping สิทธิ์ */
type LedgerDocument = { settlementNo: string; dates: unknown[]; actor: string };
type SubledgerSync = (connection: PoolConnection, document: LedgerDocument) => Promise<unknown>;
const toDateText = (value: unknown): string =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : String(value || '');
/** ปรับรายตัว แล้วคำนวณงวดที่เปิดอยู่ของเอกสาร เพื่อไม่ให้ยอดคุมค้างเป็นยอดก่อนตัดหนี้ */
const syncAllSubledger: SubledgerSync = async (connection, document) => {
  await syncSubledgerSettlements(connection, '2099-12-31');
  await refreshOpenPeriods(connection, document.dates.map(toDateText), document.actor);
};

/** ใบสำคัญบันทึกไปแล้วจึงไม่โยนข้อผิดพลาด แต่ต้องคืนคำเตือนให้ผู้ใช้รู้ว่ายอดรายตัวยังไม่ตรง */
const syncSubledgerOrWarn = async (
  connection: PoolConnection,
  document: LedgerDocument,
  sync: SubledgerSync | undefined
): Promise<string | null> => {
  if (!sync) return null;
  try {
    await sync(connection, document);
    return null;
  } catch (error) {
    // บันทึกเฉพาะรหัส เพราะข้อความจากฐานข้อมูลอาจมีข้อมูลผู้ป่วย
    const code = (error as { code?: unknown } | null)?.code;
    console.error(`Subledger sync failed after settlement ${document.settlementNo}: ${typeof code === 'string' ? code : 'UNKNOWN'}`);
    return `ใบสำคัญ ${document.settlementNo} มีผลแล้ว แต่ปรับยอดลูกหนี้รายตัวไม่สำเร็จ กรุณากด "คำนวณยอดใหม่" ที่หน้างบทดลอง ในงวดของวันที่โอนหรืองวดหลังจากนั้น`;
  }
};

/** รับบางส่วนต้องน้อยกว่ายอดค้าง ไม่เช่นนั้นลูกหนี้ติดลบและเงินส่วนเกินไม่มีบัญชีรองรับ */
const assertPartialBelowRemaining = (label: string, paid: number, remaining: number): void => {
  if (remaining - paid >= 0.005) return;
  throw new Error(
    `ยอดรับบางส่วนต้องน้อยกว่ายอดค้าง (${label} รับ ${paid.toFixed(2)} ค้าง ${remaining.toFixed(2)}) หากรับครบหรือรับเกินให้เลือก "รับชำระครบ"`
  );
};

export const buildSettlementJournal = (
  items: Array<{
    debtor_code?: string | null;
    claimable_amount: number;
    paid_amount: number;
    diff_amount: number;
    settle_action?: string;
  }>
) => {
  const round = (value: number) => Number(value.toFixed(2));
  let received = 0;
  let disallowance = 0;
  let badDebt = 0;
  let overpay = 0;
  const byDebtor = new Map<string, number>();

  for (const item of items) {
    const paid = Number(item.paid_amount || 0);
    const claimable = Number(item.claimable_amount || 0);
    const action = item.settle_action || 'full';
    const code = String(item.debtor_code || '');

    received += paid;

    if (action === 'partial') {
      // รับชำระบางส่วน: ตัดลูกหนี้เฉพาะยอดที่ได้รับจริง คงเหลือค้างในบัญชีลูกหนี้ต่อ
      byDebtor.set(code, (byDebtor.get(code) || 0) + paid);
      continue;
    }

    const diff = Number(item.diff_amount || 0);
    if (diff < 0) {
      if (action === 'bad_debt') {
        badDebt += Math.abs(diff);
      } else {
        disallowance += Math.abs(diff);
      }
    } else if (diff > 0) {
      overpay += diff;
    }

    byDebtor.set(code, (byDebtor.get(code) || 0) + claimable);
  }

  const entries: SettlementJournalEntry[] = [
    { type: 'DEBIT', account_code: BANK_ACCOUNT.code, account_name: BANK_ACCOUNT.name, amount: round(received) },
  ];
  if (round(disallowance) > 0) {
    entries.push({
      type: 'DEBIT',
      account_code: DISALLOWANCE_ACCOUNT.code,
      account_name: DISALLOWANCE_ACCOUNT.name,
      amount: round(disallowance),
    });
  }
  if (round(badDebt) > 0) {
    entries.push({
      type: 'DEBIT',
      account_code: BAD_DEBT_ACCOUNT.code,
      account_name: BAD_DEBT_ACCOUNT.name,
      amount: round(badDebt),
    });
  }

  for (const [code, amount] of byDebtor) {
    const officialName = getOfficialDebtorAccountName(code);
    entries.push({
      type: 'CREDIT',
      account_code: code,
      account_name: officialName || (code ? 'ลูกหนี้ตาม mapping สิทธิ์' : 'ยังไม่ยืนยันบัญชีลูกหนี้'),
      amount: round(amount),
    });
  }
  if (round(overpay) > 0) {
    entries.push({
      type: 'CREDIT',
      account_code: OVERPAY_ACCOUNT.code,
      account_name: OVERPAY_ACCOUNT.name,
      amount: round(overpay),
    });
  }

  const debit = entries.filter(e => e.type === 'DEBIT').reduce((s, e) => s + e.amount, 0);
  const credit = entries.filter(e => e.type === 'CREDIT').reduce((s, e) => s + e.amount, 0);
  return { entries, isBalanced: Math.abs(debit - credit) < 0.05 };
};

export const getAvailableStatements = async (payerType?: string): Promise<SettlementStatementSummary[]> => {
  const connection = await getRepstmConnection();
  try {
  await ensureRepstmTables();

  let whereClause = "WHERE statement_no IS NOT NULL AND statement_no != ''";
  const params: unknown[] = [];

  if (payerType && payerType !== 'ALL') {
    if (payerType === 'NHSO') {
      whereClause += " AND filefrom = 'NHSO'";
    } else if (payerType === 'OFC') {
      whereClause += " AND (filefrom = 'OFC' OR filefrom = 'CSCD' OR filename LIKE '%OFC%' OR filename LIKE '%CSCD%')";
    } else if (payerType === 'LGO') {
      whereClause += " AND (filefrom = 'LGO' OR filename LIKE '%LGO%')";
    } else if (payerType === 'SSS') {
      whereClause += " AND (filefrom = 'SSS' OR filename LIKE '%SSS%')";
    }
  }

  const [rows] = await connection.query(
    `SELECT 
       statement_no,
       data_type,
       filefrom,
       COUNT(*) AS record_count,
       ROUND(SUM(COALESCE(paid_amount, amount, 0)), 2) AS total_paid_amount,
       ROUND(SUM(COALESCE(invoice_amount, 0)), 2) AS total_invoice_amount,
       DATE_FORMAT(MIN(service_datetime), '%Y-%m-%d') AS min_service_date,
       DATE_FORMAT(MAX(service_datetime), '%Y-%m-%d') AS max_service_date,
       MAX(filename) AS filename,
       DATE_FORMAT(MAX(created_at), '%Y-%m-%d %H:%i') AS imported_at
     FROM repstm_statement_data
     ${whereClause}
     GROUP BY statement_no, data_type, filefrom
     ORDER BY MAX(created_at) DESC
     LIMIT 100`,
    params
  );

  return (rows as any[]).map((r) => ({
    statement_no: String(r.statement_no || ''),
    data_type: String(r.data_type || 'STM'),
    filefrom: String(r.filefrom || 'NHSO'),
    record_count: Number(r.record_count || 0),
    total_paid_amount: Number(r.total_paid_amount || 0),
    total_invoice_amount: Number(r.total_invoice_amount || 0),
    min_service_date: r.min_service_date ? String(r.min_service_date) : null,
    max_service_date: r.max_service_date ? String(r.max_service_date) : null,
    filename: String(r.filename || ''),
    imported_at: String(r.imported_at || ''),
  }));
  } finally {
    connection.release();
  }
};

/** ลูกหนี้ที่ยังค้างของผู้ป่วยใน Statement ไม่รวมหนี้ที่ Auto-Match รุ่นแรกยังให้เครดิตอยู่ */
const loadOpenDebtsForStatement = async (
  connection: PoolConnection,
  rows: Array<{ hn?: unknown; an?: unknown; pid?: unknown }>,
  excludedIds: Set<number>
): Promise<AutoMatchSubledgerInput[]> => {
  const values = { an: new Set<string>(), hn: new Set<string>(), cid: new Set<string>() };
  for (const r of rows) {
    const an = String(r.an || '').trim();
    const hn = String(r.hn || '').trim();
    const cid = String(r.pid || '').trim();
    if (an && an !== '-') values.an.add(an);
    if (cid && cid !== '-') values.cid.add(cid);
    const bare = hn.replace(/^0+/, '');
    if (bare && bare !== '-') [hn, bare, bare.padStart(7, '0'), bare.padStart(9, '0')].forEach((v) => values.hn.add(v));
  }
  const found = new Map<number, AutoMatchSubledgerInput>();
  for (const column of ['an', 'hn', 'cid'] as const) {
    const list = [...values[column]];
    for (let start = 0; start < list.length; start += 400) {
      const part = list.slice(start, start + 400);
      const [debtRows] = await connection.query(
        `SELECT id, visit_key, account_code, account_name, patient_type, hn, an, vn, cid, patient_name,
                DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, rep_no,
                initial_debt, settled_amount, adjusted_amount, remaining_balance
         FROM ar_subledger_item
         WHERE status IN ('OPEN', 'PARTIAL') AND remaining_balance > 0.005 AND ${column} IN (${part.map(() => '?').join(',')})`,
        part
      );
      for (const d of (Array.isArray(debtRows) ? debtRows : []) as any[]) {
        const id = Number(d.id);
        if (excludedIds.has(id)) continue;
        found.set(id, {
          id,
          visit_key: String(d.visit_key || ''),
          account_code: String(d.account_code || ''),
          account_name: String(d.account_name || ''),
          patient_type: String(d.patient_type || 'OPD') === 'IPD' ? 'IPD' : 'OPD',
          hn: String(d.hn || ''),
          an: d.an ? String(d.an) : null,
          vn: d.vn ? String(d.vn) : null,
          cid: d.cid ? String(d.cid) : null,
          patient_name: String(d.patient_name || ''),
          service_date: String(d.service_date || ''),
          rep_no: d.rep_no ? String(d.rep_no) : null,
          initial_debt: Number(d.initial_debt || 0),
          settled_amount: Number(d.settled_amount || 0),
          adjusted_amount: Number(d.adjusted_amount || 0),
          remaining_balance: Number(Number(d.remaining_balance || 0).toFixed(2)),
        });
      }
    }
  }
  return [...found.values()];
};

/** บัญชีรายได้คู่กับบัญชีลูกหนี้ คืนค่าว่างเมื่อ mapping ให้คำตอบมากกว่าหนึ่งบัญชี */
const findRevenueByDebtor = (debtorCode: string): string => {
  const codes = new Set(
    RECEIVABLE_RIGHT_MAPPINGS.flatMap((m) => [
      ...(m.debtor_opd === debtorCode && m.revenue_opd ? [m.revenue_opd] : []),
      ...(m.debtor_ipd === debtorCode && m.revenue_ipd ? [m.revenue_ipd] : []),
    ])
  );
  return codes.size === 1 ? [...codes][0] : '';
};

export const getStatementSettlementCandidates = async (
  statementNo: string, existingConnection?: PoolConnection
): Promise<SettlementCandidateResult> => {
  const connection = existingConnection || await getRepstmConnection();
  try {
  if (!existingConnection) await ensureRepstmTables();

  const [rawRows] = await connection.query(
    `SELECT
       id,
       data_type,
       record_uid,
       statement_no,
       tran_id,
       hn,
       vn,
       an,
       pid,
       patient_name,
       patient_type,
       department,
       DATE_FORMAT(service_datetime, '%Y-%m-%d') AS service_date,
       maininscl,
       subinscl,
       errorcode,
       verifycode,
       COALESCE(amount, 0) AS amount,
       paid_amount,
       COALESCE(invoice_amount, 0) AS invoice_amount,
       filename
     FROM repstm_statement_data
     WHERE statement_no = ? AND data_type IN ('STM', 'INV')
       AND NOT EXISTS (SELECT 1 FROM repstm_import_batch replacement WHERE replacement.replaces_batch_id = repstm_statement_data.batch_id)
     ORDER BY id ASC`,
    [statementNo]
  );

  const rows = rawRows as any[];
  const items: SettlementCandidateItem[] = [];
  const settledMap = new Map<number, string>();
  if (rows.length) {
    const [settledRows] = await connection.query(
      `SELECT i.statement_record_id, b.settlement_no FROM receivable_settlement_item i
       JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
       WHERE i.statement_record_id IN (${rows.map(() => '?').join(',')})
         AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'`,
      rows.map(r => Number(r.id))
    );
    for (const s of (settledRows as any[]) || []) settledMap.set(Number(s.statement_record_id), String(s.settlement_no || ''));
  }

  const toPayment = (r: any): PaymentIdentity => ({
    source: String(r.data_type).toUpperCase() === 'INV' ? 'INV' : 'STM',
    record_uid: String(r.record_uid || ''),
    tran_id: r.tran_id ? String(r.tran_id) : null,
    ref_no: String(r.statement_no || ''),
    hn: r.hn ? String(r.hn) : null,
    an: r.an ? String(r.an) : null,
    service_date: r.service_date ? String(r.service_date) : '',
  });
  const usedPayments = await findUsedPayments(connection, rows.map(toPayment));

  // Also detect items already fast-settled in Trial Balance Auto-Match (Q8=A anti-double-settlement)
  const autoMatchedAnMap = new Map<string, string>();
  const autoMatchedVnMap = new Map<string, string>();
  const autoMatchedHnDateMap = new Map<string, Array<{ patientType: string; vn: string; an: string; label: string }>>();
  const legacyIds = new Set<number>();
  if (rows.length > 0) {
    const addMatchedDebt = (am: any, label: string) => {
      if (am.an) autoMatchedAnMap.set(normalizeIdentifier(String(am.an)), label);
      if (am.vn) autoMatchedVnMap.set(normalizeIdentifier(String(am.vn)), label);
      const hnKey = normalizeHnKey(am.hn ? String(am.hn) : '');
      if (!hnKey || !am.service_date) return;
      const hnDateKey = `${hnKey}|${String(am.service_date).slice(0, 10)}`;
      const list = autoMatchedHnDateMap.get(hnDateKey) || [];
      list.push({
        patientType: String(am.patient_type || 'OPD'),
        vn: normalizeIdentifier(am.vn),
        an: normalizeIdentifier(am.an),
        label,
      });
      autoMatchedHnDateMap.set(hnDateKey, list);
    };
    for (const debt of await loadLegacyMatchedDebts(connection)) {
      addMatchedDebt(debt, LEGACY_MATCH_LABEL);
      legacyIds.add(Number(debt.id));
    }
    try {
      const [amRows] = await connection.query(
        // รวมรายการที่ตัดเร็วบางส่วน เพราะรายตัวชุดนี้ไม่รับยอดจากใบสำคัญ
        `SELECT patient_type, vn, an, hn, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, auto_match_batch_id
         FROM ar_subledger_item
         WHERE auto_match_batch_id IS NOT NULL`
      );
      for (const am of (amRows as any[]) || []) {
        addMatchedDebt(am, `ตัดเร็วในงบทดลอง (${String(am.auto_match_batch_id)})`);
      }
    } catch {
      // ignore if column not yet migrated in mock tests
    }
  }

  // บัญชีและยอดหนี้ต้องมาจากทะเบียนลูกหนี้ที่ตั้งไว้ ไม่ใช่ยอดเรียกเก็บในไฟล์ ซึ่งมักไม่เท่ากับหนี้ที่ลงบัญชี
  // ใช้กติกาจับคู่เดียวกับ Auto-Match ในงบทดลอง: เงินหนึ่งแถวต่อหนี้หนึ่งราย
  const openDebts = rows.length > 0 ? await loadOpenDebtsForStatement(connection, rows, legacyIds) : [];
  const debtById = new Map(openDebts.map((debt) => [debt.id, debt]));
  const freeRows = rows.filter((r) => !settledMap.has(Number(r.id)) && !usedPayments.has(resolvePaymentKey(toPayment(r))));
  const linkByRow = new Map(
    matchSubledgerWithPayments(
      openDebts,
      freeRows.map((r) => ({
        source: 'STM' as const,
        source_id: Number(r.id),
        payment_key: resolvePaymentKey(toPayment(r)),
        ref_no: String(r.statement_no || ''),
        hn: r.hn ? String(r.hn) : null,
        an: r.an ? String(r.an) : null,
        vn: r.vn ? String(r.vn) : null,
        cid: r.pid ? String(r.pid) : null,
        service_date: r.service_date ? String(r.service_date) : '',
        paid_amount: resolveStatementPaidAmount(r) ?? 0,
        transfer_date: '',
        filename: String(r.filename || ''),
      }))
    ).proposals.map((proposal) => [proposal.source_id, proposal])
  );
  const linkedDebtHns = new Set(
    [...linkByRow.values()].map((proposal) => `${normalizeHnKey(proposal.hn)}|${proposal.service_date}`)
  );

  let totalClaimable = 0;
  let totalReceived = 0;
  let totalDiff = 0;
  let totalDisallowance = 0;
  let totalOverpay = 0;
  let linkedCases = 0;

  for (const r of rows) {
    const link = linkByRow.get(Number(r.id));
    const debt = link ? debtById.get(link.subledger_id) : undefined;
    const isIpd = debt
      ? debt.patient_type === 'IPD'
      : Boolean(r.an && String(r.an).trim() !== '') || String(r.patient_type || '').toUpperCase() === 'IPD';
    const patientType = isIpd ? 'IPD' : 'OPD';
    const debtorCode = debt?.account_code || '';
    const revenueCode = debt ? findRevenueByDebtor(debtorCode) : '';
    const paidAmount = Number(r.paid_amount || 0);
    // ยอดตั้งหนี้ = ยอดที่ยังค้างในทะเบียน แถวที่ไม่พบหนี้จึงเป็น 0 และเลือกตัดไม่ได้
    const claimableAmount = debt ? debt.remaining_balance : 0;
    const diffAmount = debt ? Number((paidAmount - claimableAmount).toFixed(2)) : 0;

    let settleAction: 'full' | 'partial' | 'writeoff_diff' | 'hold_appeal' = 'full';
    if (!debt) {
      settleAction = 'hold_appeal';
    } else if (diffAmount < 0) {
      // หนี้หนึ่งรายมักได้เงินหลายกองทุนหลาย Statement จึงไม่ตัดส่วนต่างทิ้งให้เอง ผู้ใช้ต้องเลือกเมื่อรับครบแล้ว
      settleAction = paidAmount <= 0 ? 'hold_appeal' : 'partial';
    } else if (diffAmount > 0) {
      settleAction = 'full';
    }

    if (diffAmount < 0) {
      totalDisallowance += Math.abs(diffAmount);
    } else if (diffAmount > 0) {
      totalOverpay += diffAmount;
    }

    totalClaimable += claimableAmount;
    totalReceived += paidAmount;
    totalDiff += diffAmount;
    if (debt) linkedCases += 1;

    items.push({
      id: Number(r.id),
      statement_no: String(r.statement_no || ''),
      tran_id: r.tran_id ? String(r.tran_id) : null,
      hn: r.hn ? String(r.hn) : null,
      // ใช้ VN/AN ของทะเบียน เพื่อให้ใบสำคัญตัดหนี้ถูกแถว (ไฟล์ STM ผู้ป่วยนอกไม่มี VN)
      vn: debt?.vn || (r.vn ? String(r.vn) : null),
      an: debt?.an || (r.an ? String(r.an) : null),
      cid: r.pid ? String(r.pid) : null,
      patient_name: r.patient_name ? String(r.patient_name) : null,
      patient_type: patientType,
      service_date: r.service_date ? String(r.service_date) : null,
      maininscl: r.maininscl ? String(r.maininscl) : null,
      subinscl: r.subinscl ? String(r.subinscl) : null,
      errorcode: r.errorcode ? String(r.errorcode) : null,
      verifycode: r.verifycode ? String(r.verifycode) : null,
      debtor_code: debtorCode,
      revenue_code: revenueCode,
      claimable_amount: claimableAmount,
      paid_amount: paidAmount,
      payment_known: r.paid_amount != null,
      mapping_known: Boolean(debtorCode),
      billed_amount: Number(r.invoice_amount || 0) || Number(r.amount || 0),
      diff_amount: diffAmount,
      settle_action: settleAction,
    });
    const pushed = items[items.length - 1];
    pushed.match_level = classifyMatchLevel(pushed);
    // วันที่รับบริการห่างกัน 1 วัน ต้องให้เจ้าหน้าที่ตรวจก่อน
    if (link && link.confidence !== 'HIGH') pushed.match_level = 'weak';
    const amHit =
      (pushed.an && autoMatchedAnMap.get(normalizeIdentifier(pushed.an))) ||
      (pushed.vn && autoMatchedVnMap.get(normalizeIdentifier(pushed.vn))) ||
      (pushed.hn &&
        pushed.service_date &&
        // HN และวันเดียวกันอาจเป็นคนละ visit จึงใช้เฉพาะเมื่อ VN/AN ไม่ขัดกัน
        autoMatchedHnDateMap
          .get(`${normalizeHnKey(pushed.hn)}|${String(pushed.service_date).slice(0, 10)}`)
          ?.find((am) => {
            const vn = normalizeIdentifier(pushed.vn);
            const an = normalizeIdentifier(pushed.an);
            return am.patientType === patientType && !(vn && am.vn && vn !== am.vn) && !(an && am.an && an !== am.an);
          })?.label) ||
      null;
    const usedLabel = usedPayments.get(resolvePaymentKey(toPayment(r)))?.label || null;
    pushed.already_settled = settledMap.has(pushed.id) || Boolean(usedLabel) || Boolean(amHit);
    pushed.settled_no = settledMap.get(pushed.id) || usedLabel || amHit || null;
    if (!debt && !pushed.already_settled) {
      pushed.ledger_note =
        r.paid_amount == null || paidAmount <= 0
          ? 'ไฟล์ไม่มียอดจ่าย จึงยังตัดหนี้ไม่ได้'
          : linkedDebtHns.has(`${normalizeHnKey(pushed.hn)}|${String(pushed.service_date || '')}`)
            ? 'หนี้รายนี้จับคู่กับเงินอีกแถวแล้ว บันทึกใบแรกแบบรับบางส่วนก่อน แล้วโหลดใหม่เพื่อตัดแถวนี้'
            : 'ไม่พบลูกหนี้ที่ยังค้างในทะเบียน อาจยังไม่ได้ตั้งหนี้ ตัดไปแล้ว หรืออยู่ในบัญชีเหมาจ่ายที่ตัดเหมาแล้ว';
    }
  }

  totalClaimable = Number(totalClaimable.toFixed(2));
  totalReceived = Number(totalReceived.toFixed(2));
  totalDiff = Number(totalDiff.toFixed(2));
  totalDisallowance = Number(totalDisallowance.toFixed(2));
  totalOverpay = Number(totalOverpay.toFixed(2));

  // Build GL Journal Preview according to MOPH accounting rules (GFMIS)
  const { entries: journalEntries, isBalanced } = buildSettlementJournal(
    items.filter((item) => item.mapping_known && !item.already_settled)
  );

  return {
    statement_no: statementNo,
    payer_type: rows[0]?.filefrom || 'NHSO',
    total_cases: items.length,
    linked_cases: linkedCases,
    total_claimable: totalClaimable,
    total_received: totalReceived,
    total_diff: totalDiff,
    total_disallowance: totalDisallowance,
    total_overpay: totalOverpay,
    items,
    journal_entries: journalEntries,
    is_balanced: isBalanced,
  };
  } finally {
    if (!existingConnection) connection.release();
  }
};

export function validateSettlementPayload(payload: ExecuteSettlementPayload) {
  const transferDate = String(payload.transfer_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate) || !Number.isFinite(Date.parse(transferDate)) || new Date(transferDate).toISOString().slice(0, 10) !== transferDate) throw new Error('วันที่โอนเงินไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)');
  const requests = Array.isArray(payload.items) ? payload.items : [];
  if (!requests.length) throw new Error('กรุณาเลือกรายการที่ต้องการตัดลูกหนี้อย่างน้อย 1 รายการ');
  if (requests.length > 2000) throw new Error('บันทึกได้ครั้งละไม่เกิน 2,000 รายการ');
  const ids = requests.map(item => Number(item.statement_record_id));
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) throw new Error('รหัสรายการต้นทางไม่ถูกต้องหรือมีรายการซ้ำ');
  if (!String(payload.statement_no || '').trim()) throw new Error('กรุณาระบุ Statement ต้นทาง');
  return { transferDate, requests, ids };
}

type SettlementDependencies = {
  getConnection: typeof getRepstmConnection;
  ensureTables: typeof ensureRepstmTables;
  getCandidates: typeof getStatementSettlementCandidates;
  syncSubledger?: SubledgerSync;
};
export const executeSettlement = async (payload: ExecuteSettlementPayload, actor = '', dependencies: SettlementDependencies = { getConnection: getRepstmConnection, ensureTables: ensureRepstmTables, getCandidates: getStatementSettlementCandidates, syncSubledger: syncAllSubledger }) => {
  const { transferDate, requests, ids } = validateSettlementPayload(payload);
  if (!actor.trim() || actor.length > 128) throw new Error('ไม่พบผู้บันทึกจากการเข้าสู่ระบบ');
  await dependencies.ensureTables();
  const connection = await dependencies.getConnection();
  let inTransaction = false; let locked = false;
  try {
    const [lockRows] = await connection.query("SELECT GET_LOCK('FDH_SETTLEMENT_WRITE', 15) AS acquired");
    if (Number((lockRows as Array<{ acquired: number }>)[0]?.acquired) !== 1) throw new Error('มีการบันทึกตัดลูกหนี้อยู่ กรุณาลองใหม่');
    locked = true;
    await connection.beginTransaction(); inTransaction = true;
    const [paymentRows] = await connection.query('SELECT id, data_type, record_uid, tran_id FROM repstm_statement_data WHERE id IN (' + ids.map(() => '?').join(',') + ') FOR UPDATE', ids);
    const paymentById = new Map((paymentRows as any[]).map((row) => [Number(row.id), row]));
    const candidates = await dependencies.getCandidates(payload.statement_no, connection);
    const items = requests.map(request => {
      const candidate = candidates.items.find(item => item.id === Number(request.statement_record_id));
      if (candidate?.mapping_known === false) {
        throw new Error(
          candidate.ledger_note
            ? `${candidate.an || candidate.vn || candidate.hn || candidate.id}: ${candidate.ledger_note}`
            : 'ยังยืนยันบัญชีลูกหนี้และรายได้ไม่ได้ กรุณาตรวจ mapping สิทธิ์กับฝ่ายการเงิน'
        );
      }
      if (!candidate || candidate.payment_known === false) throw new Error('รายการต้นทางเปลี่ยนแปลงหรือยังไม่ทราบยอดจ่าย กรุณาโหลดใหม่');
      for (const key of ['claimable_amount', 'paid_amount', 'diff_amount'] as const) {
        if (!Number.isFinite(candidate[key]) || (key !== 'diff_amount' && candidate[key] < 0)) throw new Error('ยอดต้นทางไม่ถูกต้อง');
        if (request[key] != null && (!Number.isFinite(Number(request[key])) || Math.abs(Number(request[key]) - candidate[key]) > 0.005)) throw new Error('ยอดต้นทางเปลี่ยนแปลง กรุณาโหลดใหม่ก่อนบันทึก');
      }
      const action = request.settle_action || candidate.settle_action;
      if (!['full', 'partial', 'writeoff_diff'].includes(action)) throw new Error('รายการรอทักท้วงยังไม่สามารถตัดลูกหนี้ได้');
      return { ...candidate, statement_record_id: candidate.id, pttype: candidate.maininscl, hipdata_code: candidate.maininscl, error_code: candidate.errorcode, settle_action: action,
        // ส่วนที่ยังไม่ได้รับของการรับบางส่วนเป็นหนี้ค้าง ไม่ใช่ส่วนต่ำกว่าเกณฑ์
        diff_amount: action === 'partial' ? 0 : candidate.diff_amount, notes: String(request.notes || '').slice(0,255) };
    });
    const [priorRows] = await connection.query(
      "SELECT b.id AS batch_id, b.settlement_no, DATE_FORMAT(b.transfer_date, '%Y-%m-%d') AS transfer_date, b.payer_type, b.bank_account, b.total_claimable, b.total_received, b.total_diff, i.statement_record_id FROM receivable_settlement_item i JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id WHERE i.statement_record_id IN (" + ids.map(() => '?').join(',') + ") AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'", ids);
    const prior = priorRows as Array<Record<string, unknown>>;
    if (prior.length) {
      const first = prior[0];
      const [allItems] = await connection.query('SELECT statement_record_id FROM receivable_settlement_item WHERE settlement_batch_id = ?', [first.batch_id]);
      const same = prior.length === ids.length && prior.every(row => row.batch_id === first.batch_id)
        && (allItems as unknown[]).length === ids.length && first.transfer_date === transferDate
        && String(first.payer_type) === String(payload.payer_type || 'NHSO') && String(first.bank_account || '') === String(payload.bank_account || 'ธนาคารกรุงไทย (บัญชีเงินบำรุงโรงพยาบาล)');
      if (!same) throw new Error('มีรายการที่ถูกตัดลูกหนี้แล้ว กรุณาโหลดใหม่');
      await connection.rollback(); inTransaction = false;
      // กดซ้ำอาจเกิดหลังปรับยอดรายตัวไม่สำเร็จ จึงปรับให้อีกครั้ง
      const warning = await syncSubledgerOrWarn(connection, { settlementNo: String(first.settlement_no), dates: [transferDate], actor }, dependencies.syncSubledger);
      return { success: true, warning, duplicate: true, batch_id: Number(first.batch_id), settlement_no: String(first.settlement_no), item_count: ids.length, total_claimable: Number(first.total_claimable), total_received: Number(first.total_received), total_diff: Number(first.total_diff) };
    }
    const usedItem = items.find((item) => item.already_settled);
    if (usedItem) {
      throw new Error(`มีรายการที่ใช้ตัดหนี้ไปแล้ว: ${usedItem.settled_no || ''} กรุณาโหลดใหม่ หากต้องการตัดด้วยใบสำคัญให้ยกเลิกรายการเดิมก่อน`);
    }
    for (const item of items) {
      if (item.settle_action === 'partial') {
        assertPartialBelowRemaining(String(item.an || item.vn || item.hn || item.id), item.paid_amount, item.claimable_amount);
      }
    }
    await assertDateNotInLockedPeriod(connection, transferDate, 'วันที่โอนเงิน');
    await assertDebtsNotMoved(connection, items);
    const yymm = transferDate.slice(0, 7).replace('-', '');
    const [lastRows] = await connection.query("SELECT MAX(CAST(SUBSTRING_INDEX(settlement_no, '-', -1) AS UNSIGNED)) AS last_no FROM receivable_settlement_batch WHERE settlement_no LIKE ?", ['STL-' + yymm + '-%']);
    const seq = (Number((lastRows as Array<{ last_no: number }>)[0]?.last_no || 0) + 1).toString().padStart(4, '0');
    const settlementNo = 'STL-' + yymm + '-' + seq;

  let totalClaimable = 0;
  let totalReceived = 0;
  let totalDiff = 0;
  let totalDisallowance = 0;
  let totalOverpay = 0;

  for (const item of items) {
    const claimable = Number(item.claimable_amount || 0);
    const paid = Number(item.paid_amount || 0);
    const diff = Number(item.diff_amount || 0);

    totalClaimable += claimable;
    totalReceived += paid;
    totalDiff += diff;

    if (diff < 0) totalDisallowance += Math.abs(diff);
    else if (diff > 0) totalOverpay += diff;
  }

  totalClaimable = Number(totalClaimable.toFixed(2));
  totalReceived = Number(totalReceived.toFixed(2));
  totalDiff = Number(totalDiff.toFixed(2));
  totalDisallowance = Number(totalDisallowance.toFixed(2));
  totalOverpay = Number(totalOverpay.toFixed(2));

  // Compute Journal summary payload (same builder as preview; credit debtors per mapping account)
  const journalPayload = buildSettlementJournal(items).entries;

  // Insert batch
  const [batchResult] = await connection.query(
    `INSERT INTO receivable_settlement_batch (
       settlement_no, payer_type, statement_no, transfer_date, bank_account,
       total_claimable, total_received, total_diff, total_disallowance, total_overpay,
       item_count, created_by, notes, journal_payload
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      settlementNo,
      payload.payer_type || 'NHSO',
      payload.statement_no || '',
      transferDate,
      payload.bank_account || 'ธนาคารกรุงไทย (บัญชีเงินบำรุงโรงพยาบาล)',
      totalClaimable,
      totalReceived,
      totalDiff,
      totalDisallowance,
      totalOverpay,
      items.length,
      actor,
      payload.notes || null,
      JSON.stringify(journalPayload),
    ]
  );

  const batchId = (batchResult as any).insertId;

  await recordPaymentUsage(
    connection,
    { type: 'SETTLEMENT', ref: String(batchId) },
    items.map((item) => {
      const row = paymentById.get(item.statement_record_id);
      if (!row) throw new Error('รายการต้นทางเปลี่ยนแปลง กรุณาโหลดใหม่');
      return {
        payment: {
          source: String(row.data_type).toUpperCase() === 'INV' ? 'INV' as const : 'STM' as const,
          record_uid: String(row.record_uid),
          tran_id: row.tran_id ? String(row.tran_id) : null,
        },
        paid_amount: item.paid_amount,
      };
    }),
    actor
  );

  // Insert items in chunks of 500
  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const values = chunk.map((item) => [
      batchId,
      item.patient_type || 'OPD',
      item.vn || null,
      item.an || null,
      item.hn || null,
      item.cid || null,
      item.patient_name || null,
      item.service_date ? String(item.service_date).slice(0, 10) : null,
      item.pttype || null,
      null,
      item.hipdata_code || null,
      item.debtor_code || null,
      item.revenue_code || null,
      Number(item.claimable_amount || 0),
      Number(item.paid_amount || 0),
      Number(item.diff_amount || 0),
      item.settle_action || 'full',
      item.error_code || null,
      item.statement_record_id || null,
      item.notes || null,
    ]);

    await connection.query(
      `INSERT INTO receivable_settlement_item (
         settlement_batch_id, patient_type, vn, an, hn, cid, patient_name,
         service_date, pttype, pttype_name, hipdata_code, debtor_code, revenue_code,
         claimable_amount, paid_amount, diff_amount, settle_action, error_code,
         statement_record_id, notes
       ) VALUES ?`,
      [values]
    );
  }

  await connection.commit();
  inTransaction = false;
  const warning = await syncSubledgerOrWarn(connection, { settlementNo, dates: [transferDate], actor }, dependencies.syncSubledger);
  return {
    success: true,
    warning,
    batch_id: batchId,
    settlement_no: settlementNo,
    item_count: items.length,
    total_claimable: totalClaimable,
    total_received: totalReceived,
    total_diff: totalDiff,
  };
  } catch (error) {
    if (inTransaction) await connection.rollback();
    throw error;
  } finally {
    let reusable = true;
    try { if (locked) await connection.query("SELECT RELEASE_LOCK('FDH_SETTLEMENT_WRITE')"); }
    catch { reusable = false; connection.destroy(); }
    finally { if (reusable) connection.release(); }
  }
};

export const getSettlementHistory = async (limit = 50) => {
  const connection = await getRepstmConnection();
  try {
  await ensureRepstmTables();

  const [rows] = await connection.query(
    `SELECT
       b.id,
       b.settlement_no,
       b.payer_type,
       b.statement_no,
       DATE_FORMAT(b.transfer_date, '%Y-%m-%d') AS transfer_date,
       b.bank_account,
       b.total_claimable,
       b.total_received,
       b.total_diff,
       b.total_disallowance,
       b.total_overpay,
       b.item_count,
       b.created_by,
       b.notes,
       COALESCE(b.status, 'ACTIVE') AS status,
       b.voided_by,
       DATE_FORMAT(b.voided_at, '%Y-%m-%d %H:%i') AS voided_at,
       b.void_reason,
       DATE_FORMAT(b.created_at, '%Y-%m-%d %H:%i') AS created_at,
       (SELECT COUNT(*) FROM receivable_settlement_attachment a
        WHERE a.scope = 'BATCH' AND a.settlement_batch_id = b.id) AS attachment_count
     FROM receivable_settlement_batch b
     ORDER BY b.id DESC
     LIMIT ?`,
    [limit]
  );

  return rows as any[];
  } finally {
    connection.release();
  }
};

export const getSettlementVoucher = async (batchId: number) => {
  const connection = await getRepstmConnection();
  try {
  await ensureRepstmTables();

  const [batchRows] = await connection.query(
    `SELECT
       id,
       settlement_no,
       payer_type,
       statement_no,
       DATE_FORMAT(transfer_date, '%Y-%m-%d') AS transfer_date,
       bank_account,
       total_claimable,
       total_received,
       total_diff,
       total_disallowance,
       total_overpay,
       item_count,
       created_by,
       notes,
       journal_payload,
       COALESCE(status, 'ACTIVE') AS status,
       voided_by,
       DATE_FORMAT(voided_at, '%Y-%m-%d %H:%i') AS voided_at,
       void_reason,
       DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_at
     FROM receivable_settlement_batch
     WHERE id = ?`,
    [batchId]
  );

  const batch = (batchRows as any[])[0];
  if (!batch) {
    throw new Error(`ไม่พบใบสำคัญตัดลูกหนี้รหัส ${batchId}`);
  }

  const [itemRows] = await connection.query(
    `SELECT
       id,
       patient_type,
       vn,
       an,
       hn,
       cid,
       patient_name,
       DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date,
       pttype,
       pttype_name,
       hipdata_code,
       debtor_code,
       revenue_code,
       claimable_amount,
       paid_amount,
       diff_amount,
       settle_action,
       error_code,
       notes
     FROM receivable_settlement_item
     WHERE settlement_batch_id = ?
     ORDER BY id ASC`,
    [batchId]
  );

  const hospitalConnection = await getUTFConnection();
  let hospital;
  try {
    const identity = await readHospitalIdentity(hospitalConnection);
    hospital = {
      hospital_code: identity.hospital_code || businessRules.site_settings.hospital_code,
      hospital_name: identity.hospital_name || businessRules.site_settings.hospital_name,
    };
  } finally {
    hospitalConnection.release();
  }

  const [attachmentRows] = await connection.query(
    `SELECT
       id, scope, settlement_batch_id, fund_key, patient_type, vn, an, hn,
       doc_type, doc_label, original_filename, stored_filename, storage_rel_path,
       mime_type, file_size, sha256, notes, uploaded_by,
       DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_at
     FROM receivable_settlement_attachment
     WHERE scope = 'BATCH' AND settlement_batch_id = ?
     ORDER BY id DESC`,
    [batchId]
  );

  let journalEntries: SettlementJournalEntry[] = [];
  try {
    if (batch.journal_payload) {
      journalEntries = typeof batch.journal_payload === 'string'
        ? JSON.parse(batch.journal_payload)
        : batch.journal_payload;
    }
  } catch {
    journalEntries = [];
  }

  return {
    batch: {
      ...batch,
      journal_entries: journalEntries,
    },
    items: itemRows as any[],
    attachments: attachmentRows as any[],
    hospital,
  };
  } finally {
    connection.release();
  }
};

// ==========================================
// Non-NHSO Receivable Settlement (กองทุนอื่นที่ไม่ผ่าน สปสช.)
// ==========================================

export interface NonNhsoMappedPttype {
  hosxp_code: string;
  hosxp_name: string;
  hipdata_code: string;
  debtor_opd: string;
  debtor_ipd: string;
}

export interface NonNhsoFundCatalogItem extends NonNhsoFundDefinition {
  mapped_pttypes: NonNhsoMappedPttype[];
  doc_checklist: ClaimDocRequirement[];
}

export interface NonNhsoRvpClaimSummary {
  id: number;
  claim_doc_no: string;
  status: RvpClaimStatus;
  claim_benefit_type: RvpBenefitType;
  requested_amount: number;
  approved_amount: number | null;
  settled_amount: number;
  accident_date: string | null;
  vehicle_plate: string | null;
  policy_no: string | null;
  insurance_company: string | null;
  rvp_claim_ref: string | null;
  settlement_no: string | null;
}

export interface NonNhsoCandidateItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string;
  pttype_name: string;
  hipdata_code: string;
  debtor_code: string;
  debtor_name: string;
  revenue_code: string;
  total_income: number;
  patient_paid_amount: number;
  discount_amount?: number;
  claimable_amount: number;
  mapping_known: boolean;
  already_settled: boolean;
  partial_settled: boolean;
  remaining_amount: number;
  settled_no: string | null;
  already_settled_amount: number;
  advisory_note: string | null;
  doc_count: number;
  doc_types: string[];
  rvp_claim: NonNhsoRvpClaimSummary | null;
}

export interface NonNhsoCandidateResult {
  fund: NonNhsoFundDefinition;
  matched_pttypes: NonNhsoMappedPttype[];
  unmapped_notice: string | null;
  total_cases: number;
  unsettled_cases: number;
  total_claimable: number;
  items: NonNhsoCandidateItem[];
  journal_entries: SettlementJournalEntry[];
  is_balanced: boolean;
}

export interface ExecuteNonNhsoSettlementPayload {
  fund_key: string;
  reference_doc_no: string;
  transfer_date: string;
  bank_account?: string;
  notes?: string;
  items: Array<{
    patient_type: 'OPD' | 'IPD';
    vn?: string | null;
    an?: string | null;
    claimable_amount: number;
    paid_amount: number;
    settle_action: 'full' | 'partial' | 'writeoff_diff' | 'bad_debt';
    external_ref?: string | null;
    notes?: string | null;
  }>;
}

const isValidIsoDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(value).toISOString().slice(0, 10) === value;
};

const toMappedPttypes = (mappings: ReceivableRightMapping[]): NonNhsoMappedPttype[] =>
  mappings.map((m) => ({
    hosxp_code: m.hosxp_code,
    hosxp_name: m.hosxp_name,
    hipdata_code: m.hipdata_code,
    debtor_opd: m.debtor_opd,
    debtor_ipd: m.debtor_ipd,
  }));

export const getNonNhsoFundsCatalog = (): NonNhsoFundCatalogItem[] => {
  return NON_NHSO_FUND_CATALOG.map((fund) => ({
    ...fund,
    mapped_pttypes: toMappedPttypes(resolveFundMappings(fund.key, RECEIVABLE_RIGHT_MAPPINGS)),
    doc_checklist: getClaimDocChecklistForFund(fund.key),
  }));
};

export const getNonNhsoHosxpCandidates = async (params: {
  fundKey: string;
  startDate: string;
  endDate: string;
  patientType?: 'ALL' | 'OPD' | 'IPD';
  pttypeFilter?: string;
  search?: string;
  limit?: number;
}): Promise<NonNhsoCandidateResult> => {
  const fund = getNonNhsoFundByKey(params.fundKey);
  if (!fund) {
    throw new Error('ไม่พบกองทุนที่ระบุในระบบ');
  }
  const startDate = String(params.startDate || '').slice(0, 10);
  const endDate = String(params.endDate || '').slice(0, 10);
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    throw new Error('ช่วงวันที่ไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)');
  }

  const allFundMappings = resolveFundMappings(fund.key, RECEIVABLE_RIGHT_MAPPINGS);
  const pttypeFilter = String(params.pttypeFilter || '').trim();
  const effectiveMappings = pttypeFilter
    ? allFundMappings.filter((m) => m.hosxp_code === pttypeFilter)
    : allFundMappings;

  if (effectiveMappings.length === 0) {
    return {
      fund,
      matched_pttypes: toMappedPttypes(allFundMappings),
      unmapped_notice: pttypeFilter
        ? `รหัสสิทธิ ${pttypeFilter} ไม่ได้อยู่ในผังสิทธิของกองทุน ${fund.shortName}`
        : `ยังไม่พบการจับคู่รหัสสิทธิ (pttype) ของ HOSxP สำหรับกองทุน ${fund.shortName} กรุณาตรวจสอบที่หน้าตั้งค่าผังลูกหนี้สิทธิ`,
      total_cases: 0,
      unsettled_cases: 0,
      total_claimable: 0,
      items: [],
      journal_entries: [],
      is_balanced: true,
    };
  }

  const pttypeCodes = effectiveMappings.map((m) => m.hosxp_code);
  const patientType = (String(params.patientType || 'ALL').toUpperCase()) as 'ALL' | 'OPD' | 'IPD';
  const search = String(params.search || '').trim();
  const safeLimit = Math.min(Math.max(Number(params.limit || 500), 1), 2000);
  const pttypePlaceholders = pttypeCodes.map(() => '?').join(',');

  const hosxpConnection = await getUTFConnection();
  const rawRecords: Array<{
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    hn: string;
    cid: string | null;
    patient_name: string;
    service_date: string;
    pttype: string;
    pttype_name: string;
    income: number;
    rcpt_money: number;
    discount_money: number;
    claimable_amount: number;
  }> = [];

  try {
    if (patientType === 'ALL' || patientType === 'OPD') {
      const opdParams: unknown[] = [startDate, endDate, ...pttypeCodes];
      let opdSearchSql = '';
      if (search) {
        const like = `%${search}%`;
        opdSearchSql = ` AND (o.hn LIKE ? OR o.vn LIKE ? OR COALESCE(p.cid, '') LIKE ? OR CONCAT(COALESCE(p.pname,''), COALESCE(p.fname,''), ' ', COALESCE(p.lname,'')) LIKE ?)`;
        opdParams.push(like, like, like, like);
      }
      opdParams.push(safeLimit);

      const [opdRows] = await hosxpConnection.query(
        `SELECT
           o.vn,
           o.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
           o.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(v.income, 0) AS income,
           COALESCE(v.rcpt_money, 0) AS rcpt_money,
           COALESCE(v.discount_money, 0) AS discount_money,
           GREATEST(COALESCE(v.income, 0) - COALESCE(v.rcpt_money, 0) - COALESCE(v.discount_money, 0), 0) AS claimable_amount
         FROM ovst o
         JOIN vn_stat v ON v.vn = o.vn
         LEFT JOIN patient p ON p.hn = o.hn
         LEFT JOIN pttype pt ON pt.pttype = o.pttype
         WHERE o.vstdate BETWEEN ? AND ?
           AND o.pttype IN (${pttypePlaceholders})
           AND (COALESCE(v.income, 0) - COALESCE(v.rcpt_money, 0) - COALESCE(v.discount_money, 0)) > 0
           ${opdSearchSql}
         ORDER BY o.vstdate DESC, o.vn DESC
         LIMIT ?`,
        opdParams
      );

      for (const r of (Array.isArray(opdRows) ? opdRows : []) as Record<string, unknown>[]) {
        rawRecords.push({
          patient_type: 'OPD',
          vn: r.vn ? String(r.vn).trim() : null,
          an: null,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: String(r.service_date || ''),
          pttype: String(r.pttype || '').trim(),
          pttype_name: String(r.pttype_name || '').trim(),
          income: Number(Number(r.income || 0).toFixed(2)),
          rcpt_money: Number(Number(r.rcpt_money || 0).toFixed(2)),
          discount_money: Number(Number(r.discount_money || 0).toFixed(2)),
          claimable_amount: Number(Number(r.claimable_amount || 0).toFixed(2)),
        });
      }
    }

    if (patientType === 'ALL' || patientType === 'IPD') {
      const ipdParams: unknown[] = [startDate, endDate, ...pttypeCodes];
      let ipdSearchSql = '';
      if (search) {
        const like = `%${search}%`;
        ipdSearchSql = ` AND (i.hn LIKE ? OR i.an LIKE ? OR COALESCE(i.vn, '') LIKE ? OR COALESCE(p.cid, '') LIKE ? OR CONCAT(COALESCE(p.pname,''), COALESCE(p.fname,''), ' ', COALESCE(p.lname,'')) LIKE ?)`;
        ipdParams.push(like, like, like, like, like);
      }
      ipdParams.push(safeLimit);

      const [ipdRows] = await hosxpConnection.query(
        `SELECT
           i.an,
           i.vn,
           i.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date,
           i.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(a.income, 0) AS income,
           COALESCE(a.rcpt_money, 0) AS rcpt_money,
           COALESCE(a.discount_money, 0) AS discount_money,
           GREATEST(COALESCE(a.income, 0) - COALESCE(a.rcpt_money, 0) - COALESCE(a.discount_money, 0), 0) AS claimable_amount
         FROM ipt i
         JOIN an_stat a ON a.an = i.an
         LEFT JOIN patient p ON p.hn = i.hn
         LEFT JOIN pttype pt ON pt.pttype = i.pttype
         WHERE COALESCE(i.dchdate, i.regdate) BETWEEN ? AND ?
           AND i.pttype IN (${pttypePlaceholders})
           AND (COALESCE(a.income, 0) - COALESCE(a.rcpt_money, 0) - COALESCE(a.discount_money, 0)) > 0
           ${ipdSearchSql}
         ORDER BY COALESCE(i.dchdate, i.regdate) DESC, i.an DESC
         LIMIT ?`,
        ipdParams
      );

      for (const r of (Array.isArray(ipdRows) ? ipdRows : []) as Record<string, unknown>[]) {
        rawRecords.push({
          patient_type: 'IPD',
          vn: r.vn ? String(r.vn).trim() : null,
          an: r.an ? String(r.an).trim() : null,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: String(r.service_date || ''),
          pttype: String(r.pttype || '').trim(),
          pttype_name: String(r.pttype_name || '').trim(),
          income: Number(Number(r.income || 0).toFixed(2)),
          rcpt_money: Number(Number(r.rcpt_money || 0).toFixed(2)),
          discount_money: Number(Number(r.discount_money || 0).toFixed(2)),
          claimable_amount: Number(Number(r.claimable_amount || 0).toFixed(2)),
        });
      }
    }
  } finally {
    hosxpConnection.release();
  }

  rawRecords.sort((a, b) => b.service_date.localeCompare(a.service_date));
  const limitedRecords = rawRecords.slice(0, safeLimit);

  const opdVns = limitedRecords.filter((r) => r.patient_type === 'OPD' && r.vn).map((r) => r.vn as string);
  const ipdAns = limitedRecords.filter((r) => r.patient_type === 'IPD' && r.an).map((r) => r.an as string);

  const settledMap = new Map<string, { settlementNos: string[]; paidSum: number; hasNonPartial: boolean }>();
  const visitDocMap = new Map<string, { count: number; types: Set<string> }>();
  const rvpClaimMap = new Map<string, NonNhsoRvpClaimSummary>();
  if (opdVns.length > 0 || ipdAns.length > 0) {
    const repstmConnection = await getRepstmConnection();
    try {
      await ensureRepstmTables();
      const conditions: string[] = [];
      const attachConditions: string[] = [];
      const queryParams: unknown[] = [];
      if (opdVns.length > 0) {
        conditions.push(`(i.patient_type = 'OPD' AND i.vn IN (${opdVns.map(() => '?').join(',')}))`);
        attachConditions.push(`(patient_type = 'OPD' AND vn IN (${opdVns.map(() => '?').join(',')}))`);
        queryParams.push(...opdVns);
      }
      if (ipdAns.length > 0) {
        conditions.push(`(i.patient_type = 'IPD' AND i.an IN (${ipdAns.map(() => '?').join(',')}))`);
        attachConditions.push(`(patient_type = 'IPD' AND an IN (${ipdAns.map(() => '?').join(',')}))`);
        queryParams.push(...ipdAns);
      }
      const [settledRows] = await repstmConnection.query(
        `SELECT i.patient_type, i.vn, i.an, i.paid_amount, i.settle_action, b.settlement_no
         FROM receivable_settlement_item i
         JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
         WHERE (${conditions.join(' OR ')})
           AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'`,
        queryParams
      );
      for (const s of (Array.isArray(settledRows) ? settledRows : []) as Record<string, unknown>[]) {
        const pType = String(s.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
        const visitId = pType === 'IPD' ? String(s.an || '').trim() : String(s.vn || '').trim();
        if (!visitId) continue;
        const key = `${pType}:${visitId}`;
        const prev = settledMap.get(key) || { settlementNos: [], paidSum: 0, hasNonPartial: false };
        const stlNo = String(s.settlement_no || '').trim();
        if (stlNo && !prev.settlementNos.includes(stlNo)) prev.settlementNos.push(stlNo);
        prev.paidSum = Number((prev.paidSum + Number(s.paid_amount || 0)).toFixed(2));
        if (String(s.settle_action || 'full') !== 'partial') prev.hasNonPartial = true;
        settledMap.set(key, prev);
      }

      const [attachRows] = await repstmConnection.query(
        `SELECT patient_type, vn, an, doc_type
         FROM receivable_settlement_attachment
         WHERE scope = 'VISIT' AND (${attachConditions.join(' OR ')})`,
        queryParams
      );
      for (const a of (Array.isArray(attachRows) ? attachRows : []) as Record<string, unknown>[]) {
        const pType = String(a.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
        const visitId = pType === 'IPD' ? String(a.an || '').trim() : String(a.vn || '').trim();
        if (!visitId) continue;
        const key = `${pType}:${visitId}`;
        const prev = visitDocMap.get(key) || { count: 0, types: new Set<string>() };
        prev.count += 1;
        const docType = String(a.doc_type || '').trim();
        if (docType) prev.types.add(docType);
        visitDocMap.set(key, prev);
      }

      if (fund.key === 'ACT_RVP') {
        const [rvpRows] = await repstmConnection.query(
          `SELECT id, claim_doc_no, patient_type, vn, an, status, claim_benefit_type,
                  requested_amount, approved_amount, settled_amount,
                  DATE_FORMAT(accident_date, '%Y-%m-%d') AS accident_date,
                  vehicle_plate, policy_no, insurance_company, rvp_claim_ref, settlement_no
           FROM receivable_rvp_claim_request
           WHERE status != 'CANCELLED' AND (${attachConditions.join(' OR ')})
           ORDER BY id DESC`,
          queryParams
        );
        for (const row of (Array.isArray(rvpRows) ? rvpRows : []) as Record<string, unknown>[]) {
          const pType = String(row.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
          const visitId = pType === 'IPD' ? String(row.an || '').trim() : String(row.vn || '').trim();
          if (!visitId) continue;
          const key = `${pType}:${visitId}`;
          if (rvpClaimMap.has(key)) continue;
          rvpClaimMap.set(key, {
            id: Number(row.id),
            claim_doc_no: String(row.claim_doc_no || ''),
            status: String(row.status || 'DRAFT') as RvpClaimStatus,
            claim_benefit_type: String(row.claim_benefit_type || 'INITIAL_30K') as RvpBenefitType,
            requested_amount: Number(Number(row.requested_amount || 0).toFixed(2)),
            approved_amount:
              row.approved_amount !== null && row.approved_amount !== undefined
                ? Number(Number(row.approved_amount).toFixed(2))
                : null,
            settled_amount: Number(Number(row.settled_amount || 0).toFixed(2)),
            accident_date: row.accident_date ? String(row.accident_date) : null,
            vehicle_plate: row.vehicle_plate ? String(row.vehicle_plate) : null,
            policy_no: row.policy_no ? String(row.policy_no) : null,
            insurance_company: row.insurance_company ? String(row.insurance_company) : null,
            rvp_claim_ref: row.rvp_claim_ref ? String(row.rvp_claim_ref) : null,
            settlement_no: row.settlement_no ? String(row.settlement_no) : null,
          });
        }
      }
    } finally {
      repstmConnection.release();
    }
  }

  let totalClaimable = 0;
  let unsettledCases = 0;

  const items: NonNhsoCandidateItem[] = limitedRecords.map((r) => {
    const isIpd = r.patient_type === 'IPD';
    const mapping = findRightMapping(undefined, r.pttype);
    const debtorCode = isIpd ? (mapping?.debtor_ipd || '') : (mapping?.debtor_opd || '');
    const revenueCode = isIpd ? (mapping?.revenue_ipd || '') : (mapping?.revenue_opd || '');
    const debtorName = getOfficialDebtorAccountName(debtorCode) || (mapping?.finance_name || '');
    const visitKey = `${r.patient_type}:${isIpd ? (r.an || '') : (r.vn || '')}`;
    const settled = settledMap.get(visitKey);
    const paidSum = settled ? settled.paidSum : 0;
    const hasFinal = Boolean(settled && (settled.hasNonPartial || paidSum >= r.claimable_amount - 0.01));
    const partialSettled = Boolean(settled && !hasFinal && paidSum > 0);
    const remainingAmount = hasFinal
      ? 0
      : Number(Math.max(0, r.claimable_amount - paidSum).toFixed(2));

    if (!hasFinal) {
      unsettledCases += 1;
      totalClaimable += remainingAmount;
    }

    const advisoryNote =
      fund.maxPerCaseAmount && r.claimable_amount > fund.maxPerCaseAmount
        ? `ยอดตั้งหนี้เกินเพดาน ${fund.maxPerCaseAmount.toLocaleString('th-TH')} บาท/ครั้ง/ปี`
        : null;

    return {
      visit_key: visitKey,
      patient_type: r.patient_type,
      vn: r.vn,
      an: r.an,
      hn: r.hn,
      cid: r.cid,
      patient_name: r.patient_name,
      service_date: r.service_date,
      pttype: r.pttype,
      pttype_name: r.pttype_name || mapping?.hosxp_name || '',
      hipdata_code: mapping?.hipdata_code || '',
      debtor_code: debtorCode,
      debtor_name: debtorName,
      revenue_code: revenueCode,
      total_income: r.income,
      patient_paid_amount: r.rcpt_money,
      discount_amount: r.discount_money,
      claimable_amount: r.claimable_amount,
      mapping_known: Boolean(debtorCode && revenueCode),
      already_settled: hasFinal,
      partial_settled: partialSettled,
      remaining_amount: remainingAmount,
      settled_no: settled ? settled.settlementNos.join(', ') : null,
      already_settled_amount: paidSum,
      advisory_note: advisoryNote,
      doc_count: visitDocMap.get(visitKey)?.count || 0,
      doc_types: Array.from(visitDocMap.get(visitKey)?.types || []),
      rvp_claim: rvpClaimMap.get(visitKey) || null,
    };
  });

  const unsettledPreviewItems = items
    .filter((item) => !item.already_settled && item.mapping_known)
    .map((item) => ({
      debtor_code: item.debtor_code,
      claimable_amount: item.remaining_amount,
      paid_amount: item.remaining_amount,
      diff_amount: 0,
      settle_action: 'full',
    }));
  const { entries: journalEntries, isBalanced } = buildSettlementJournal(unsettledPreviewItems);

  return {
    fund,
    matched_pttypes: toMappedPttypes(allFundMappings),
    unmapped_notice: null,
    total_cases: items.length,
    unsettled_cases: unsettledCases,
    total_claimable: Number(totalClaimable.toFixed(2)),
    items,
    journal_entries: journalEntries,
    is_balanced: isBalanced,
  };
};

/** หนี้สุทธิของ visit = ค่ารักษา - ผู้ป่วยชำระ - ส่วนลด ใช้สูตรเดียวกับการตั้งหนี้ประจำเดือน */
export const computeVisitNetDebt = (row: { income?: unknown; rcpt_money?: unknown; discount_money?: unknown }) =>
  Number(
    Math.max(0, Number(row.income || 0) - Number(row.rcpt_money || 0) - Number(row.discount_money || 0)).toFixed(2)
  );

export function validateNonNhsoSettlementPayload(payload: ExecuteNonNhsoSettlementPayload) {
  const fund = getNonNhsoFundByKey(payload.fund_key);
  if (!fund) {
    throw new Error('กองทุนที่ระบุไม่ถูกต้อง');
  }
  const referenceDocNo = String(payload.reference_doc_no || '').trim();
  if (!referenceDocNo || referenceDocNo.length > 128) {
    throw new Error('กรุณาระบุเลขที่เอกสารอ้างอิง / ใบแจ้งหนี้ / Statement (ไม่เกิน 128 ตัวอักษร)');
  }
  const transferDate = String(payload.transfer_date || '').slice(0, 10);
  if (!isValidIsoDate(transferDate)) {
    throw new Error('วันที่โอนเงินไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)');
  }
  const requests = Array.isArray(payload.items) ? payload.items : [];
  if (!requests.length) {
    throw new Error('กรุณาเลือกรายการที่ต้องการตัดลูกหนี้อย่างน้อย 1 รายการ');
  }
  if (requests.length > 2000) {
    throw new Error('บันทึกได้ครั้งละไม่เกิน 2,000 รายการ');
  }

  const seenKeys = new Set<string>();
  const normalizedItems = requests.map((item) => {
    const patientType = String(item.patient_type || '').toUpperCase();
    if (patientType !== 'OPD' && patientType !== 'IPD') {
      throw new Error('ประเภทผู้ป่วยต้องเป็น OPD หรือ IPD');
    }
    const vn = item.vn ? String(item.vn).trim() : '';
    const an = item.an ? String(item.an).trim() : '';
    const visitId = patientType === 'IPD' ? an : vn;
    if (!visitId) {
      throw new Error(`ไม่พบเลขที่ ${patientType === 'IPD' ? 'AN' : 'VN'} ของรายการตัดลูกหนี้`);
    }
    const visitKey = `${patientType}:${visitId}`;
    if (seenKeys.has(visitKey)) {
      throw new Error(`พบรายการซ้ำในคำขอ (${visitKey})`);
    }
    seenKeys.add(visitKey);

    const claimable = Number(item.claimable_amount);
    const paid = Number(item.paid_amount);
    if (!Number.isFinite(claimable) || claimable < 0 || !Number.isFinite(paid) || paid < 0) {
      throw new Error('ยอดตั้งหนี้หรือยอดรับโอนจริงไม่ถูกต้อง');
    }
    const action = String(item.settle_action || 'full');
    if (!['full', 'partial', 'writeoff_diff', 'bad_debt'].includes(action)) {
      throw new Error('รูปแบบการตัดลูกหนี้ไม่ถูกต้อง');
    }

    return {
      patient_type: patientType as 'OPD' | 'IPD',
      vn: vn || null,
      an: an || null,
      visit_key: visitKey,
      claimable_amount: Number(claimable.toFixed(2)),
      paid_amount: Number(paid.toFixed(2)),
      settle_action: action as 'full' | 'partial' | 'writeoff_diff' | 'bad_debt',
      external_ref: item.external_ref ? String(item.external_ref).trim().slice(0, 128) : null,
      notes: item.notes ? String(item.notes).trim().slice(0, 255) : null,
    };
  });

  return { fund, referenceDocNo, transferDate, normalizedItems };
}

type NonNhsoSettlementDependencies = {
  getRepstmConnection: typeof getRepstmConnection;
  getHosxpConnection: typeof getUTFConnection;
  ensureTables: typeof ensureRepstmTables;
  syncRvpClaims?: typeof syncRvpClaimSettlementLink;
  syncSubledger?: SubledgerSync;
};

export const executeNonNhsoSettlement = async (
  payload: ExecuteNonNhsoSettlementPayload,
  actor = '',
  dependencies: NonNhsoSettlementDependencies = {
    getRepstmConnection,
    getHosxpConnection: getUTFConnection,
    ensureTables: ensureRepstmTables,
    syncSubledger: syncAllSubledger,
  }
) => {
  const { fund, referenceDocNo, transferDate, normalizedItems } = validateNonNhsoSettlementPayload(payload);
  if (!actor.trim() || actor.length > 128) {
    throw new Error('ไม่พบผู้บันทึกจากการเข้าสู่ระบบ');
  }

  // 1. Re-fetch authoritative visit amounts & pttype from HOSxP
  const opdVns = normalizedItems.filter((i) => i.patient_type === 'OPD' && i.vn).map((i) => i.vn as string);
  const ipdAns = normalizedItems.filter((i) => i.patient_type === 'IPD' && i.an).map((i) => i.an as string);

  const hosxpByKey = new Map<
    string,
    {
      patient_type: 'OPD' | 'IPD';
      vn: string | null;
      an: string | null;
      hn: string;
      cid: string | null;
      patient_name: string;
      service_date: string;
      pttype: string;
      pttype_name: string;
      claimable_amount: number;
    }
  >();

  const hosxpConnection = await dependencies.getHosxpConnection();
  try {
    if (opdVns.length > 0) {
      const [opdRows] = await hosxpConnection.query(
        `SELECT
           o.vn,
           o.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
           o.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(v.income, 0) AS income,
           COALESCE(v.rcpt_money, 0) AS rcpt_money,
           COALESCE(v.discount_money, 0) AS discount_money
         FROM ovst o
         JOIN vn_stat v ON v.vn = o.vn
         LEFT JOIN patient p ON p.hn = o.hn
         LEFT JOIN pttype pt ON pt.pttype = o.pttype
         WHERE o.vn IN (${opdVns.map(() => '?').join(',')})`,
        opdVns
      );
      for (const r of (Array.isArray(opdRows) ? opdRows : []) as Record<string, unknown>[]) {
        const vn = String(r.vn || '').trim();
        const claimable = computeVisitNetDebt(r);
        hosxpByKey.set(`OPD:${vn}`, {
          patient_type: 'OPD',
          vn,
          an: null,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: String(r.service_date || ''),
          pttype: String(r.pttype || '').trim(),
          pttype_name: String(r.pttype_name || '').trim(),
          claimable_amount: claimable,
        });
      }
    }

    if (ipdAns.length > 0) {
      const [ipdRows] = await hosxpConnection.query(
        `SELECT
           i.an,
           i.vn,
           i.hn,
           p.cid,
           TRIM(CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, ''))) AS patient_name,
           DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date,
           i.pttype,
           COALESCE(pt.name, '') AS pttype_name,
           COALESCE(a.income, 0) AS income,
           COALESCE(a.rcpt_money, 0) AS rcpt_money,
           COALESCE(a.discount_money, 0) AS discount_money
         FROM ipt i
         JOIN an_stat a ON a.an = i.an
         LEFT JOIN patient p ON p.hn = i.hn
         LEFT JOIN pttype pt ON pt.pttype = i.pttype
         WHERE i.an IN (${ipdAns.map(() => '?').join(',')})`,
        ipdAns
      );
      for (const r of (Array.isArray(ipdRows) ? ipdRows : []) as Record<string, unknown>[]) {
        const an = String(r.an || '').trim();
        const claimable = computeVisitNetDebt(r);
        hosxpByKey.set(`IPD:${an}`, {
          patient_type: 'IPD',
          vn: r.vn ? String(r.vn).trim() : null,
          an,
          hn: String(r.hn || '').trim(),
          cid: r.cid ? String(r.cid).trim() : null,
          patient_name: String(r.patient_name || '').trim(),
          service_date: String(r.service_date || ''),
          pttype: String(r.pttype || '').trim(),
          pttype_name: String(r.pttype_name || '').trim(),
          claimable_amount: claimable,
        });
      }
    }
  } finally {
    hosxpConnection.release();
  }

  const precheckedSources = normalizedItems.map((reqItem) => {
    const source = hosxpByKey.get(reqItem.visit_key);
    if (!source) {
      throw new Error(`ไม่พบข้อมูลรับบริการต้นทางใน HOSxP สำหรับ ${reqItem.visit_key}`);
    }
    const mapping = findRightMapping(undefined, source.pttype);
    const debtorCode = source.patient_type === 'IPD' ? (mapping?.debtor_ipd || '') : (mapping?.debtor_opd || '');
    const revenueCode = source.patient_type === 'IPD' ? (mapping?.revenue_ipd || '') : (mapping?.revenue_opd || '');
    if (!debtorCode || !revenueCode) {
      throw new Error(`ยังยืนยันบัญชีลูกหนี้และรายได้ไม่ได้สำหรับสิทธิ ${source.pttype} กรุณาตรวจ mapping สิทธิ์กับฝ่ายการเงิน`);
    }
    return { reqItem, source, mapping, debtorCode, revenueCode };
  });

  // 2. Lock, verify duplicates/partial installments, and insert into repstm database
  await dependencies.ensureTables();
  const connection = await dependencies.getRepstmConnection();
  let inTransaction = false;
  let locked = false;
  const bankAccount = payload.bank_account || 'ธนาคารกรุงไทย (บัญชีเงินบำรุงโรงพยาบาล)';

  try {
    const [lockRows] = await connection.query("SELECT GET_LOCK('FDH_SETTLEMENT_WRITE', 15) AS acquired");
    if (Number((lockRows as Array<{ acquired: number }>)[0]?.acquired) !== 1) {
      throw new Error('มีการบันทึกตัดลูกหนี้อยู่ กรุณาลองใหม่');
    }
    locked = true;
    await connection.beginTransaction();
    inTransaction = true;

    const priorConditions: string[] = [];
    const priorParams: unknown[] = [];
    if (opdVns.length > 0) {
      priorConditions.push(`(i.patient_type = 'OPD' AND i.vn IN (${opdVns.map(() => '?').join(',')}))`);
      priorParams.push(...opdVns);
    }
    if (ipdAns.length > 0) {
      priorConditions.push(`(i.patient_type = 'IPD' AND i.an IN (${ipdAns.map(() => '?').join(',')}))`);
      priorParams.push(...ipdAns);
    }

    const [priorRows] = await connection.query(
      `SELECT b.id AS batch_id, b.settlement_no, DATE_FORMAT(b.transfer_date, '%Y-%m-%d') AS transfer_date,
              b.payer_type, b.statement_no, b.bank_account, b.total_claimable, b.total_received, b.total_diff,
              i.patient_type, i.vn, i.an, i.claimable_amount, i.paid_amount, i.settle_action
       FROM receivable_settlement_item i
       JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
       WHERE (${priorConditions.join(' OR ')})
         AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'`,
      priorParams
    );

    const prior = priorRows as Array<Record<string, unknown>>;
    if (prior.length > 0) {
      const priorByBatch = new Map<number, Array<Record<string, unknown>>>();
      for (const row of prior) {
        const bId = Number(row.batch_id);
        const list = priorByBatch.get(bId) || [];
        list.push(row);
        priorByBatch.set(bId, list);
      }

      // กดซ้ำคือส่งรายการเดิมทุกค่า ส่วนงวดชำระใหม่มียอดค้างหรือยอดรับต่างจากใบเดิม แม้วันที่และเลขอ้างอิงตรงกัน
      const requestByVisit = new Map(normalizedItems.map((item) => [item.visit_key, item]));
      const isSameItem = (row: Record<string, unknown>): boolean => {
        const isIpd = String(row.patient_type || '').toUpperCase() === 'IPD';
        const request = requestByVisit.get(`${isIpd ? 'IPD' : 'OPD'}:${String((isIpd ? row.an : row.vn) || '').trim()}`);
        return (
          request !== undefined &&
          request.settle_action === String(row.settle_action || 'full') &&
          Math.abs(request.paid_amount - Number(row.paid_amount)) <= 0.005 &&
          Math.abs(request.claimable_amount - Number(row.claimable_amount)) <= 0.01
        );
      };

      for (const [bId, bRows] of priorByBatch) {
        const first = bRows[0];
        const batchMatchesMeta =
          first.transfer_date === transferDate &&
          String(first.payer_type) === fund.key &&
          String(first.statement_no || '') === referenceDocNo &&
          String(first.bank_account || '') === bankAccount;
        if (batchMatchesMeta && bRows.length === normalizedItems.length && bRows.every(isSameItem)) {
          const [allItems] = await connection.query(
            'SELECT id FROM receivable_settlement_item WHERE settlement_batch_id = ?',
            [bId]
          );
          if ((allItems as unknown[]).length === normalizedItems.length) {
            await connection.rollback();
            inTransaction = false;
            const warning = await syncSubledgerOrWarn(connection, { settlementNo: String(first.settlement_no), dates: [transferDate], actor }, dependencies.syncSubledger);
            return {
              success: true,
              warning,
              duplicate: true,
              batch_id: bId,
              settlement_no: String(first.settlement_no),
              item_count: normalizedItems.length,
              total_claimable: Number(first.total_claimable),
              total_received: Number(first.total_received),
              total_diff: Number(first.total_diff),
            };
          }
        }
      }
    }

    await assertDateNotInLockedPeriod(connection, transferDate, 'วันที่โอนเงิน');

    const legacyVisits = new Set(
      (await loadLegacyMatchedDebts(connection)).map((debt) => {
        const isIpd = String(debt.patient_type || '').toUpperCase() === 'IPD';
        return `${isIpd ? 'IPD' : 'OPD'}:${String((isIpd ? debt.an : debt.vn) || '').trim()}`;
      })
    );
    const legacyItem = normalizedItems.find((item) => legacyVisits.has(item.visit_key));
    if (legacyItem) throw new Error(`${legacyItem.visit_key} ${LEGACY_MATCH_ERROR}`);

    const priorByVisit = new Map<string, Array<{ paid_amount: number; settle_action: string }>>();
    for (const row of prior) {
      const pType = String(row.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
      const visitId = pType === 'IPD' ? String(row.an || '').trim() : String(row.vn || '').trim();
      if (!visitId) continue;
      const key = `${pType}:${visitId}`;
      const list = priorByVisit.get(key) || [];
      list.push({
        paid_amount: Number(row.paid_amount || 0),
        settle_action: String(row.settle_action || 'full'),
      });
      priorByVisit.set(key, list);
    }

    const resolvedItems = precheckedSources.map(({ reqItem, source, mapping, debtorCode, revenueCode }) => {
      const visitPriors = priorByVisit.get(reqItem.visit_key) || [];
      if (visitPriors.some((p) => p.settle_action !== 'partial')) {
        throw new Error('มีรายการที่ถูกตัดลูกหนี้แล้ว กรุณาโหลดใหม่');
      }
      const priorPaidSum = Number(visitPriors.reduce((s, p) => s + p.paid_amount, 0).toFixed(2));
      const effectiveRemaining = Number(Math.max(0, source.claimable_amount - priorPaidSum).toFixed(2));
      if (visitPriors.length > 0 && effectiveRemaining <= 0.005) {
        throw new Error('มีรายการที่ถูกตัดลูกหนี้ครบตามยอดแล้ว กรุณาโหลดใหม่');
      }
      if (Math.abs(reqItem.claimable_amount - effectiveRemaining) > 0.01) {
        throw new Error(`ยอดตั้งหนี้ต้นทางเปลี่ยนแปลง (${reqItem.visit_key}) กรุณาโหลดข้อมูลใหม่ก่อนบันทึก`);
      }

      if (reqItem.settle_action === 'partial') {
        assertPartialBelowRemaining(reqItem.visit_key, reqItem.paid_amount, effectiveRemaining);
      }

      const diffAmount =
        reqItem.settle_action === 'partial'
          ? 0
          : Number((reqItem.paid_amount - effectiveRemaining).toFixed(2));

      const combinedNotes = [
        reqItem.external_ref ? `Ref:${reqItem.external_ref}` : '',
        reqItem.notes || '',
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 255) || null;

      return {
        patient_type: source.patient_type,
        vn: source.vn,
        an: source.an,
        hn: source.hn,
        cid: source.cid,
        patient_name: source.patient_name,
        service_date: source.service_date,
        pttype: source.pttype,
        pttype_name: source.pttype_name || mapping?.hosxp_name || '',
        hipdata_code: mapping?.hipdata_code || '',
        debtor_code: debtorCode,
        revenue_code: revenueCode,
        claimable_amount: effectiveRemaining,
        paid_amount: reqItem.paid_amount,
        diff_amount: diffAmount,
        settle_action: reqItem.settle_action,
        error_code: reqItem.external_ref,
        notes: combinedNotes,
      };
    });
    await assertDebtsNotMoved(connection, resolvedItems);
    await assertVouchersMatchLedger(connection, resolvedItems);

    const yymm = transferDate.slice(0, 7).replace('-', '');
    const [lastRows] = await connection.query(
      "SELECT MAX(CAST(SUBSTRING_INDEX(settlement_no, '-', -1) AS UNSIGNED)) AS last_no FROM receivable_settlement_batch WHERE settlement_no LIKE ?",
      [`STL-${yymm}-%`]
    );
    const seq = (Number((lastRows as Array<{ last_no: number }>)[0]?.last_no || 0) + 1)
      .toString()
      .padStart(4, '0');
    const settlementNo = `STL-${yymm}-${seq}`;

    let totalClaimable = 0;
    let totalReceived = 0;
    let totalDiff = 0;
    let totalDisallowance = 0;
    let totalOverpay = 0;

    for (const item of resolvedItems) {
      totalClaimable += item.claimable_amount;
      totalReceived += item.paid_amount;
      totalDiff += item.diff_amount;
      if (item.diff_amount < 0) totalDisallowance += Math.abs(item.diff_amount);
      else if (item.diff_amount > 0) totalOverpay += item.diff_amount;
    }

    totalClaimable = Number(totalClaimable.toFixed(2));
    totalReceived = Number(totalReceived.toFixed(2));
    totalDiff = Number(totalDiff.toFixed(2));
    totalDisallowance = Number(totalDisallowance.toFixed(2));
    totalOverpay = Number(totalOverpay.toFixed(2));

    const { entries: journalPayload } = buildSettlementJournal(resolvedItems);

    const [batchResult] = await connection.query(
      `INSERT INTO receivable_settlement_batch (
         settlement_no, payer_type, statement_no, transfer_date, bank_account,
         total_claimable, total_received, total_diff, total_disallowance, total_overpay,
         item_count, created_by, notes, journal_payload
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        settlementNo,
        fund.key,
        referenceDocNo,
        transferDate,
        bankAccount,
        totalClaimable,
        totalReceived,
        totalDiff,
        totalDisallowance,
        totalOverpay,
        resolvedItems.length,
        actor,
        payload.notes || null,
        JSON.stringify(journalPayload),
      ]
    );

    const batchId = (batchResult as any).insertId;
    const chunkSize = 500;
    for (let i = 0; i < resolvedItems.length; i += chunkSize) {
      const chunk = resolvedItems.slice(i, i + chunkSize);
      const values = chunk.map((item) => [
        batchId,
        item.patient_type,
        item.vn,
        item.an,
        item.hn,
        item.cid,
        item.patient_name,
        item.service_date ? String(item.service_date).slice(0, 10) : null,
        item.pttype,
        item.pttype_name || null,
        item.hipdata_code || null,
        item.debtor_code,
        item.revenue_code,
        item.claimable_amount,
        item.paid_amount,
        item.diff_amount,
        item.settle_action,
        item.error_code || null,
        null,
        item.notes,
      ]);

      await connection.query(
        `INSERT INTO receivable_settlement_item (
           settlement_batch_id, patient_type, vn, an, hn, cid, patient_name,
           service_date, pttype, pttype_name, hipdata_code, debtor_code, revenue_code,
           claimable_amount, paid_amount, diff_amount, settle_action, error_code,
           statement_record_id, notes
         ) VALUES ?`,
        [values]
      );
    }

    if (fund.key === 'ACT_RVP') {
      const syncFn = dependencies.syncRvpClaims ?? syncRvpClaimSettlementLink;
      await syncFn(
        connection,
        resolvedItems.map((item) => ({
          patient_type: item.patient_type,
          vn: item.vn,
          an: item.an,
        }))
      );
    }

    await connection.commit();
    inTransaction = false;
    const warning = await syncSubledgerOrWarn(connection, { settlementNo, dates: [transferDate], actor }, dependencies.syncSubledger);
    return {
      success: true,
      warning,
      batch_id: batchId,
      settlement_no: settlementNo,
      item_count: resolvedItems.length,
      total_claimable: totalClaimable,
      total_received: totalReceived,
      total_diff: totalDiff,
    };
  } catch (error) {
    if (inTransaction) await connection.rollback();
    throw error;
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
};

type VoidSettlementDependencies = {
  getRepstmConnection: typeof getRepstmConnection;
  ensureTables: typeof ensureRepstmTables;
  syncRvpClaims?: typeof syncRvpClaimSettlementLink;
  syncSubledger?: SubledgerSync;
};

export const voidSettlementBatch = async (
  batchId: number,
  reason: string,
  actor = '',
  dependencies: VoidSettlementDependencies = {
    getRepstmConnection,
    ensureTables: ensureRepstmTables,
    syncSubledger: syncAllSubledger,
  }
) => {
  if (!Number.isSafeInteger(batchId) || batchId <= 0) {
    throw new Error('รหัสใบสำคัญไม่ถูกต้อง');
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3 || cleanReason.length > 255) {
    throw new Error('กรุณาระบุเหตุผลการยกเลิกใบสำคัญ (3–255 ตัวอักษร)');
  }
  if (!actor.trim() || actor.length > 128) {
    throw new Error('ไม่พบผู้บันทึกจากการเข้าสู่ระบบ');
  }

  await dependencies.ensureTables();
  const connection = await dependencies.getRepstmConnection();
  let inTransaction = false;
  let locked = false;

  try {
    const [lockRows] = await connection.query("SELECT GET_LOCK('FDH_SETTLEMENT_WRITE', 15) AS acquired");
    if (Number((lockRows as Array<{ acquired: number }>)[0]?.acquired) !== 1) {
      throw new Error('มีการบันทึกตัดลูกหนี้อยู่ กรุณาลองใหม่');
    }
    locked = true;
    await connection.beginTransaction();
    inTransaction = true;

    const [rows] = await connection.query(
      `SELECT id, settlement_no, payer_type, DATE_FORMAT(transfer_date, '%Y-%m-%d') AS transfer_date,
              COALESCE(status, 'ACTIVE') AS status
       FROM receivable_settlement_batch
       WHERE id = ? FOR UPDATE`,
      [batchId]
    );
    const batch = (Array.isArray(rows) ? rows : [])[0] as Record<string, unknown> | undefined;
    if (!batch) {
      throw new Error(`ไม่พบใบสำคัญตัดลูกหนี้รหัส ${batchId}`);
    }
    if (String(batch.status || 'ACTIVE').toUpperCase() === 'VOIDED') {
      throw new Error(`ใบสำคัญ ${String(batch.settlement_no || batchId)} ถูกยกเลิกไปแล้ว`);
    }

    const [voidItemRows] = await connection.query(
      `SELECT patient_type, vn, an, debtor_code FROM receivable_settlement_item WHERE settlement_batch_id = ?`,
      [batchId]
    );
    await assertDebtsNotMoved(connection, Array.isArray(voidItemRows) ? (voidItemRows as any[]) : [], 'VOID');

    const [postedRows] = await connection.query(
      `SELECT i.debtor_code AS account_code, 0 AS debit, SUM(${SETTLEMENT_DEBTOR_CREDIT_SQL}) AS credit
       FROM receivable_settlement_item i
       WHERE i.settlement_batch_id = ?
       GROUP BY i.debtor_code`,
      [batchId]
    );
    const reversal = await postLockedPeriodReversal(
      connection,
      {
        kind: 'SETTLEMENT',
        id: batchId,
        docNo: String(batch.settlement_no),
        reason: cleanReason,
        posted: postedRows as Array<{ account_code: string; debit: number; credit: number }>,
      },
      actor.trim()
    );

    await connection.query(
      `UPDATE receivable_settlement_batch
       SET status = 'VOIDED', voided_by = ?, voided_at = NOW(), void_reason = ?
       WHERE id = ?`,
      [actor.trim(), cleanReason, batchId]
    );
    await releasePaymentUsage(connection, { type: 'SETTLEMENT', ref: String(batchId) }, actor.trim());

    if (String(batch.payer_type || '').toUpperCase() === 'ACT_RVP') {
      const [itemRows] = await connection.query(
        `SELECT patient_type, vn, an
         FROM receivable_settlement_item
         WHERE settlement_batch_id = ?`,
        [batchId]
      );
      const syncFn = dependencies.syncRvpClaims ?? syncRvpClaimSettlementLink;
      await syncFn(
        connection,
        (Array.isArray(itemRows) ? itemRows : []).map((r: any) => ({
          patient_type: (String(r.patient_type || '').toUpperCase() === 'IPD' ? 'IPD' : 'OPD') as 'OPD' | 'IPD',
          vn: r.vn ? String(r.vn) : null,
          an: r.an ? String(r.an) : null,
        }))
      );
    }

    await connection.commit();
    inTransaction = false;
    const warning = await syncSubledgerOrWarn(
      connection,
      {
        settlementNo: String(batch.settlement_no || ''),
        dates: [batch.transfer_date, reversal?.reversal_period_ym],
        actor: actor.trim(),
      },
      dependencies.syncSubledger
    );
    return {
      success: true,
      warning,
      batch_id: batchId,
      settlement_no: String(batch.settlement_no || ''),
      status: 'VOIDED' as const,
      voided_by: actor.trim(),
      void_reason: cleanReason,
      reversal,
    };
  } catch (error) {
    if (inTransaction) await connection.rollback();
    throw error;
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
};

// ==========================================
// Non-NHSO Aging & Remaining Balance Summary
// ==========================================

export type AgingBucketKey = '0_30' | '31_60' | '61_90' | '91_180' | 'over_180';

export const classifyAgingBucket = (days: number): AgingBucketKey => {
  if (days <= 30) return '0_30';
  if (days <= 60) return '31_60';
  if (days <= 90) return '61_90';
  if (days <= 180) return '91_180';
  return 'over_180';
};

export interface NonNhsoAgingRow {
  key: string;
  label: string;
  icon?: string;
  debtor_codes: string[];
  total_cases: number;
  open_cases: number;
  settled_cases: number;
  total_billed: number;
  total_settled: number;
  total_remaining: number;
  bucket_0_30: number;
  bucket_31_60: number;
  bucket_61_90: number;
  bucket_91_180: number;
  bucket_over_180: number;
}

export interface NonNhsoAgingSummaryResult {
  start_date: string;
  end_date: string;
  as_of_date: string;
  totals: {
    total_cases: number;
    open_cases: number;
    settled_cases: number;
    total_billed: number;
    total_settled: number;
    total_remaining: number;
    bucket_0_30: number;
    bucket_31_60: number;
    bucket_61_90: number;
    bucket_91_180: number;
    bucket_over_180: number;
  };
  by_fund: NonNhsoAgingRow[];
  by_account: NonNhsoAgingRow[];
}

const createEmptyAgingRow = (
  key: string,
  label: string,
  debtorCodes: string[],
  icon?: string
): NonNhsoAgingRow => ({
  key,
  label,
  icon,
  debtor_codes: debtorCodes,
  total_cases: 0,
  open_cases: 0,
  settled_cases: 0,
  total_billed: 0,
  total_settled: 0,
  total_remaining: 0,
  bucket_0_30: 0,
  bucket_31_60: 0,
  bucket_61_90: 0,
  bucket_91_180: 0,
  bucket_over_180: 0,
});

const addToAgingRow = (
  row: NonNhsoAgingRow,
  billed: number,
  settled: number,
  remaining: number,
  bucket: AgingBucketKey,
  isOpen: boolean
) => {
  row.total_cases += 1;
  if (isOpen) row.open_cases += 1;
  else row.settled_cases += 1;
  row.total_billed = Number((row.total_billed + billed).toFixed(2));
  row.total_settled = Number((row.total_settled + settled).toFixed(2));
  row.total_remaining = Number((row.total_remaining + remaining).toFixed(2));
  if (remaining > 0) {
    if (bucket === '0_30') row.bucket_0_30 = Number((row.bucket_0_30 + remaining).toFixed(2));
    else if (bucket === '31_60') row.bucket_31_60 = Number((row.bucket_31_60 + remaining).toFixed(2));
    else if (bucket === '61_90') row.bucket_61_90 = Number((row.bucket_61_90 + remaining).toFixed(2));
    else if (bucket === '91_180') row.bucket_91_180 = Number((row.bucket_91_180 + remaining).toFixed(2));
    else row.bucket_over_180 = Number((row.bucket_over_180 + remaining).toFixed(2));
  }
};

export const getNonNhsoAgingSummary = async (params: {
  startDate?: string;
  endDate?: string;
  asOfDate?: string;
} = {}): Promise<NonNhsoAgingSummaryResult> => {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const asOfDate = String(params.asOfDate || todayStr).slice(0, 10);
  const endDate = String(params.endDate || asOfDate).slice(0, 10);
  const defaultStart = new Date(Date.parse(asOfDate) - 365 * 86400 * 1000).toISOString().slice(0, 10);
  const startDate = String(params.startDate || defaultStart).slice(0, 10);

  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || !isValidIsoDate(asOfDate)) {
    throw new Error('ช่วงวันที่หรือวันที่คำนวณอายุหนี้ไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)');
  }

  const pttypeToFund = new Map<string, NonNhsoFundDefinition>();
  for (const fund of NON_NHSO_FUND_CATALOG) {
    const mappings = resolveFundMappings(fund.key, RECEIVABLE_RIGHT_MAPPINGS);
    for (const m of mappings) {
      if (!pttypeToFund.has(m.hosxp_code)) {
        pttypeToFund.set(m.hosxp_code, fund);
      }
    }
  }

  const fundMap = new Map<string, NonNhsoAgingRow>();
  for (const fund of NON_NHSO_FUND_CATALOG) {
    fundMap.set(fund.key, createEmptyAgingRow(fund.key, fund.name, fund.debtorCodes, fund.icon));
  }
  const accountMap = new Map<string, NonNhsoAgingRow>();

  const totals = {
    total_cases: 0,
    open_cases: 0,
    settled_cases: 0,
    total_billed: 0,
    total_settled: 0,
    total_remaining: 0,
    bucket_0_30: 0,
    bucket_31_60: 0,
    bucket_61_90: 0,
    bucket_91_180: 0,
    bucket_over_180: 0,
  };

  if (pttypeToFund.size === 0) {
    return {
      start_date: startDate,
      end_date: endDate,
      as_of_date: asOfDate,
      totals,
      by_fund: Array.from(fundMap.values()),
      by_account: [],
    };
  }

  const pttypeCodes = Array.from(pttypeToFund.keys());
  const placeholders = pttypeCodes.map(() => '?').join(',');

  const visits: Array<{
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    service_date: string;
    pttype: string;
    claimable: number;
  }> = [];

  const hosxpConnection = await getUTFConnection();
  try {
    const [opdRows] = await hosxpConnection.query(
      `SELECT o.vn, DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date, o.pttype,
              GREATEST(COALESCE(v.income, 0) - COALESCE(v.rcpt_money, 0) - COALESCE(v.discount_money, 0), 0) AS claimable_amount
       FROM ovst o
       JOIN vn_stat v ON v.vn = o.vn
       WHERE o.vstdate BETWEEN ? AND ?
         AND o.pttype IN (${placeholders})
         AND (COALESCE(v.income, 0) - COALESCE(v.rcpt_money, 0) - COALESCE(v.discount_money, 0)) > 0`,
      [startDate, endDate, ...pttypeCodes]
    );
    for (const r of (Array.isArray(opdRows) ? opdRows : []) as Record<string, unknown>[]) {
      visits.push({
        patient_type: 'OPD',
        vn: r.vn ? String(r.vn).trim() : null,
        an: null,
        service_date: String(r.service_date || ''),
        pttype: String(r.pttype || '').trim(),
        claimable: Number(Number(r.claimable_amount || 0).toFixed(2)),
      });
    }

    const [ipdRows] = await hosxpConnection.query(
      `SELECT i.an, DATE_FORMAT(COALESCE(i.dchdate, i.regdate), '%Y-%m-%d') AS service_date, i.pttype,
              GREATEST(COALESCE(a.income, 0) - COALESCE(a.rcpt_money, 0) - COALESCE(a.discount_money, 0), 0) AS claimable_amount
       FROM ipt i
       JOIN an_stat a ON a.an = i.an
       WHERE COALESCE(i.dchdate, i.regdate) BETWEEN ? AND ?
         AND i.pttype IN (${placeholders})
         AND (COALESCE(a.income, 0) - COALESCE(a.rcpt_money, 0) - COALESCE(a.discount_money, 0)) > 0`,
      [startDate, endDate, ...pttypeCodes]
    );
    for (const r of (Array.isArray(ipdRows) ? ipdRows : []) as Record<string, unknown>[]) {
      visits.push({
        patient_type: 'IPD',
        vn: null,
        an: r.an ? String(r.an).trim() : null,
        service_date: String(r.service_date || ''),
        pttype: String(r.pttype || '').trim(),
        claimable: Number(Number(r.claimable_amount || 0).toFixed(2)),
      });
    }
  } finally {
    hosxpConnection.release();
  }

  const opdVns = visits.filter((v) => v.patient_type === 'OPD' && v.vn).map((v) => v.vn as string);
  const ipdAns = visits.filter((v) => v.patient_type === 'IPD' && v.an).map((v) => v.an as string);

  const settledMap = new Map<string, { paidSum: number; hasNonPartial: boolean }>();
  if (opdVns.length > 0 || ipdAns.length > 0) {
    const repstmConnection = await getRepstmConnection();
    try {
      await ensureRepstmTables();
      const processChunks = async (type: 'OPD' | 'IPD', ids: string[]) => {
        const col = type === 'IPD' ? 'i.an' : 'i.vn';
        for (let idx = 0; idx < ids.length; idx += 1000) {
          const chunk = ids.slice(idx, idx + 1000);
          const [rows] = await repstmConnection.query(
            `SELECT i.patient_type, i.vn, i.an, i.paid_amount, i.settle_action
             FROM receivable_settlement_item i
             JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
             WHERE i.patient_type = ? AND ${col} IN (${chunk.map(() => '?').join(',')})
               AND COALESCE(b.status, 'ACTIVE') != 'VOIDED'`,
            [type, ...chunk]
          );
          for (const s of (Array.isArray(rows) ? rows : []) as Record<string, unknown>[]) {
            const visitId = type === 'IPD' ? String(s.an || '').trim() : String(s.vn || '').trim();
            if (!visitId) continue;
            const key = `${type}:${visitId}`;
            const prev = settledMap.get(key) || { paidSum: 0, hasNonPartial: false };
            prev.paidSum = Number((prev.paidSum + Number(s.paid_amount || 0)).toFixed(2));
            if (String(s.settle_action || 'full') !== 'partial') prev.hasNonPartial = true;
            settledMap.set(key, prev);
          }
        }
      };
      if (opdVns.length > 0) await processChunks('OPD', opdVns);
      if (ipdAns.length > 0) await processChunks('IPD', ipdAns);
    } finally {
      repstmConnection.release();
    }
  }

  const asOfMs = Date.parse(asOfDate);
  for (const v of visits) {
    const fund = pttypeToFund.get(v.pttype);
    if (!fund) continue;

    const isIpd = v.patient_type === 'IPD';
    const mapping = findRightMapping(undefined, v.pttype);
    const debtorCode = (isIpd ? mapping?.debtor_ipd : mapping?.debtor_opd) || 'UNMAPPED';
    const debtorLabel = getOfficialDebtorAccountName(debtorCode) || (mapping?.finance_name || 'ยังไม่ระบุรหัสบัญชี');

    const visitKey = `${v.patient_type}:${isIpd ? (v.an || '') : (v.vn || '')}`;
    const settled = settledMap.get(visitKey);
    const paidSum = settled ? settled.paidSum : 0;
    const hasFinal = Boolean(settled && (settled.hasNonPartial || paidSum >= v.claimable - 0.01));
    const settledAmt = hasFinal ? v.claimable : Number(Math.min(v.claimable, paidSum).toFixed(2));
    const remainingAmt = hasFinal ? 0 : Number(Math.max(0, v.claimable - paidSum).toFixed(2));
    const isOpen = remainingAmt > 0.005;

    const serviceMs = Date.parse(v.service_date);
    const ageDays = Number.isFinite(serviceMs) ? Math.max(0, Math.floor((asOfMs - serviceMs) / 86400000)) : 0;
    const bucket = classifyAgingBucket(ageDays);

    const fundRow = fundMap.get(fund.key)!;
    addToAgingRow(fundRow, v.claimable, settledAmt, remainingAmt, bucket, isOpen);

    let acctRow = accountMap.get(debtorCode);
    if (!acctRow) {
      acctRow = createEmptyAgingRow(debtorCode, `${debtorCode} — ${debtorLabel}`, [debtorCode]);
      accountMap.set(debtorCode, acctRow);
    }
    addToAgingRow(acctRow, v.claimable, settledAmt, remainingAmt, bucket, isOpen);

    totals.total_cases += 1;
    if (isOpen) totals.open_cases += 1;
    else totals.settled_cases += 1;
    totals.total_billed = Number((totals.total_billed + v.claimable).toFixed(2));
    totals.total_settled = Number((totals.total_settled + settledAmt).toFixed(2));
    totals.total_remaining = Number((totals.total_remaining + remainingAmt).toFixed(2));
    if (remainingAmt > 0) {
      if (bucket === '0_30') totals.bucket_0_30 = Number((totals.bucket_0_30 + remainingAmt).toFixed(2));
      else if (bucket === '31_60') totals.bucket_31_60 = Number((totals.bucket_31_60 + remainingAmt).toFixed(2));
      else if (bucket === '61_90') totals.bucket_61_90 = Number((totals.bucket_61_90 + remainingAmt).toFixed(2));
      else if (bucket === '91_180') totals.bucket_91_180 = Number((totals.bucket_91_180 + remainingAmt).toFixed(2));
      else totals.bucket_over_180 = Number((totals.bucket_over_180 + remainingAmt).toFixed(2));
    }
  }

  return {
    start_date: startDate,
    end_date: endDate,
    as_of_date: asOfDate,
    totals,
    by_fund: Array.from(fundMap.values()),
    by_account: Array.from(accountMap.values()).sort((a, b) => a.key.localeCompare(b.key)),
  };
};
