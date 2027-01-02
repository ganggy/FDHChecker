/** ยอดลูกหนี้รายตัวย้อนหลัง ณ สิ้นเดือนใด ๆ ใช้ร่วมกันระหว่างแบบราชการและการตรวจก่อนปิดงวด */
import { normalizeAccountCode } from './officialReceivableConstants.js';
import { REVERSAL_REF_PREFIX } from './arPeriodLock.js';
import { visitRefKey } from './memoLedger.js';

type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

/** REVERSAL = คืนหนี้เพราะยกเลิกเอกสารของงวดที่ล็อกแล้ว จำนวนเงินติดลบ */
export type LedgerMovementType = 'REVERSAL' | 'ADJUST_OUT' | 'CAPITATION' | 'FUND_RECEIPT' | 'DIRECT_RECEIPT' | 'UNDER';

export interface LedgerMovement {
  /** YYYY-MM-DD ถ้าทราบแต่เดือนให้ใช้วันสุดท้ายของเดือน */
  date: string;
  type: LedgerMovementType;
  amount: number;
  doc_no: string;
}

export interface LedgerDebt {
  id: number;
  visit_key: string;
  account_code: string;
  origin_type: 'OPENING_IMPORT' | 'OPENING_HOSXP' | 'MONTHLY_POSTING';
  origin_period_ym: string;
  patient_type: 'OPD' | 'IPD';
  hn: string;
  vn: string;
  an: string;
  patient_name: string;
  service_date: string;
  pttype_name: string;
  initial_debt: number;
  remaining_balance: number;
  over_amount: number;
  rep_no: string;
  doc_no: string;
  movements: LedgerMovement[];
}

export interface LedgerRegisterRow {
  debt: LedgerDebt;
  opening: number;
  posted: number;
  adjust_add: number;
  adjust_sub: number;
  fund_receipt: number;
  under: number;
  direct_receipt: number;
  closing: number;
  docs: { adjust: LedgerMovement | null; fund: LedgerMovement | null; direct: LedgerMovement | null };
}

const roundMoney = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round((num + Number.EPSILON) * 100) / 100 : 0;
};
const text = (value: unknown): string => String(value ?? '').trim();
const endOfMonth = (ym: string): string => {
  const [year, month] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** หนี้ที่เกิดจากการโอนย้ายหรือหนังสือปรับสิทธิ เป็นเดบิตฝั่งปรับปรุง ไม่ใช่การตั้งหนี้หรือยอดยกมา */
const isAdjustmentDebt = (debt: Pick<LedgerDebt, 'visit_key'>): boolean => /^(?:RECL|MEMO):/.test(debt.visit_key);

/**
 * ย้อนยอดของหนี้หนึ่งรายให้เป็นยอด ณ ช่วงที่ต้องการ โดยใช้ยอดคงเหลือปัจจุบันบวกกลับรายการที่เกิดหลังสิ้นช่วง
 * คืน null เมื่อหนี้รายนี้ไม่เกี่ยวกับช่วงนั้น
 */
export function computeLedgerRegisterRow(
  debt: LedgerDebt,
  window: { start: string; end: string }
): LedgerRegisterRow | null {
  const originStart = `${debt.origin_period_ym}-01`;
  if (originStart > window.end) return null;

  const known = roundMoney(debt.movements.reduce((total, m) => total + m.amount, 0));
  const unknown = roundMoney(debt.initial_debt - debt.remaining_balance - known);
  const isPosted = debt.origin_type === 'MONTHLY_POSTING';
  const isAdded = isAdjustmentDebt(debt);
  const inWindow = originStart >= window.start;

  const movements = [...debt.movements];
  // ยอดลดที่ไม่มีเอกสารอ้างอิง (ข้อมูลรุ่นเก่า) ถือว่าเกิดพร้อมการรับหนี้เข้าทะเบียน
  const openingReduction = !isPosted && !isAdded ? unknown : 0;
  if (Math.abs(unknown) >= 0.01 && openingReduction === 0) {
    movements.push({ date: endOfMonth(debt.origin_period_ym), type: 'ADJUST_OUT', amount: unknown, doc_no: '' });
  }
  const startValue = roundMoney(debt.initial_debt - openingReduction);
  const during = movements.filter((m) => m.date >= window.start && m.date <= window.end);
  const before = roundMoney(movements.filter((m) => m.date < window.start).reduce((total, m) => total + m.amount, 0));
  const sum = (...types: LedgerMovementType[]) =>
    roundMoney(during.filter((m) => types.includes(m.type)).reduce((total, m) => total + m.amount, 0));
  const lastOf = (...types: LedgerMovementType[]) =>
    during.filter((m) => types.includes(m.type)).sort((a, b) => a.date.localeCompare(b.date)).pop() || null;

  const posted = isPosted && !isAdded && inWindow ? startValue : 0;
  const createdByAdjustment = isAdded && inWindow ? startValue : 0;
  const adjustAdd = roundMoney(createdByAdjustment - sum('REVERSAL'));
  const opening = posted || createdByAdjustment ? 0 : roundMoney(startValue - before);
  const row: LedgerRegisterRow = {
    debt,
    opening,
    posted,
    adjust_add: adjustAdd,
    adjust_sub: sum('ADJUST_OUT', 'CAPITATION'),
    fund_receipt: sum('FUND_RECEIPT'),
    under: sum('UNDER'),
    direct_receipt: sum('DIRECT_RECEIPT'),
    closing: 0,
    docs: {
      adjust: lastOf('ADJUST_OUT', 'CAPITATION', 'REVERSAL'),
      fund: lastOf('FUND_RECEIPT', 'UNDER'),
      direct: lastOf('DIRECT_RECEIPT'),
    },
  };
  row.closing = roundMoney(
    row.opening + row.posted + row.adjust_add - row.adjust_sub - row.fund_receipt - row.under - row.direct_receipt
  );
  const touched =
    Math.abs(row.opening) >= 0.01 || row.posted || row.adjust_add || row.adjust_sub || row.fund_receipt || row.under || row.direct_receipt;
  return touched ? row : null;
}

export async function loadLedgerDebts(
  connection: QueryConnection,
  periodYm: string,
  patientType?: 'OPD' | 'IPD'
): Promise<LedgerDebt[]> {
  const [rows] = await connection.query(
    `SELECT id, visit_key, account_code, origin_type, origin_period_ym, patient_type, hn, vn, an, patient_name,
            DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, pttype_name, initial_debt, remaining_balance,
            over_amount, rep_no, doc_no, capitation_amount, DATE_FORMAT(last_settled_date, '%Y-%m-%d') AS last_settled_date
     FROM ar_subledger_item
     WHERE origin_period_ym <= ?${patientType ? ' AND patient_type = ?' : ''}
     ORDER BY service_date ASC, id ASC`,
    patientType ? [periodYm, patientType] : [periodYm]
  );
  const debts = new Map<number, LedgerDebt>();
  const byRef = new Map<string, LedgerDebt[]>();
  const [memoRows] = await connection.query(
    `SELECT id, memo_no, status, DATE_FORMAT(memo_date, '%Y-%m-%d') AS memo_date, items_json
     FROM receivable_adjustment_memo`
  );
  // เอกสารที่ยกเลิกหลังล็อกงวด ยังมีผลในงวดเดิม และกลับรายการในงวดถัดมา
  const [reversalRows] = await connection.query(
    `SELECT DISTINCT m.ref_no, DATE_FORMAT(p.end_date, '%Y-%m-%d') AS end_date
     FROM ar_trial_balance_manual_entry m INNER JOIN ar_trial_balance_period p ON p.id = m.period_id
     WHERE m.ref_no LIKE '${REVERSAL_REF_PREFIX}%' AND COALESCE(m.status, 'ACTIVE') = 'ACTIVE'`
  );
  const reversedOn = new Map<string, string>(
    ((reversalRows || []) as any[]).map((r) => [text(r.ref_no).slice(REVERSAL_REF_PREFIX.length), text(r.end_date)])
  );
  const memos = ((memoRows || []) as any[]).filter((memo) => text(memo.status) === 'ISSUED' || reversedOn.has(text(memo.memo_no)));
  const memoById = new Map(memos.map((memo) => [Number(memo.id), memo]));

  for (const r of (rows || []) as any[]) {
    const visitKey = text(r.visit_key);
    // หนี้ที่เกิดจากหนังสือซึ่งยกเลิกแล้ว ไม่เคยมีผลในยอดคุมที่ใช้งาน
    const memo = visitKey.startsWith('MEMO:') ? memoById.get(Number(visitKey.split(':')[1])) : null;
    if (memo === undefined) continue;
    const debt: LedgerDebt = {
      id: Number(r.id),
      visit_key: visitKey,
      account_code: normalizeAccountCode(text(r.account_code)),
      origin_type: text(r.origin_type) as LedgerDebt['origin_type'],
      origin_period_ym: text(r.origin_period_ym),
      patient_type: text(r.patient_type) === 'IPD' ? 'IPD' : 'OPD',
      hn: text(r.hn),
      vn: text(r.vn),
      an: text(r.an),
      patient_name: text(r.patient_name),
      service_date: text(r.service_date),
      pttype_name: text(r.pttype_name),
      initial_debt: roundMoney(r.initial_debt),
      remaining_balance: roundMoney(r.remaining_balance),
      over_amount: roundMoney(r.over_amount),
      rep_no: text(r.rep_no),
      doc_no: text(r.doc_no),
      movements: [],
    };
    const capitation = roundMoney(r.capitation_amount);
    if (capitation > 0 && r.last_settled_date) {
      debt.movements.push({ date: text(r.last_settled_date), type: 'CAPITATION', amount: capitation, doc_no: 'ตัดเหมาสิ้นเดือน' });
    }
    if (memo && text(memo.status) !== 'ISSUED') {
      const memoNo = text(memo.memo_no);
      debt.movements.push({ date: reversedOn.get(memoNo)!, type: 'ADJUST_OUT', amount: debt.initial_debt, doc_no: `ยกเลิก ${memoNo}` });
    }
    debts.set(debt.id, debt);
    const ref = visitRefKey(debt);
    if (ref) byRef.set(ref, [...(byRef.get(ref) || []), debt]);
  }

  // โอนย้ายบัญชี: หนี้ปลายทางเก็บ id ของหนี้ต้นทางไว้ใน visit_key
  const [reclassRows] = await connection.query(
    `SELECT visit_key, origin_period_ym, initial_debt, doc_no FROM ar_subledger_item WHERE visit_key LIKE 'RECL:%'`
  );
  for (const r of (reclassRows || []) as any[]) {
    const source = debts.get(Number(text(r.visit_key).split(':')[2]));
    source?.movements.push({
      date: endOfMonth(text(r.origin_period_ym)),
      type: 'ADJUST_OUT',
      amount: roundMoney(r.initial_debt),
      doc_no: text(r.doc_no) || 'โอนย้ายบัญชี',
    });
  }
  for (const memo of memos) {
    let items: any[] = [];
    try {
      const parsed = typeof memo.items_json === 'string' ? JSON.parse(memo.items_json) : memo.items_json;
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      continue;
    }
    for (const item of items) {
      const amount = roundMoney(item?.ledger?.amount);
      if (!item?.ledger?.source_id || amount <= 0) continue;
      const memoNo = text(memo.memo_no);
      const source = debts.get(Number(item.ledger.source_id));
      source?.movements.push({ date: text(memo.memo_date), type: 'ADJUST_OUT', amount, doc_no: memoNo });
      if (text(memo.status) !== 'ISSUED') {
        source?.movements.push({ date: reversedOn.get(memoNo)!, type: 'REVERSAL', amount: -amount, doc_no: `ยกเลิก ${memoNo}` });
      }
    }
  }

  const [usageRows] = await connection.query(
    `SELECT subledger_id, used_by_ref, settled_amount, writeoff_amount FROM receivable_payment_usage
     WHERE used_by_type = 'AUTO_MATCH' AND active_key IS NOT NULL AND subledger_id IS NOT NULL`
  );
  for (const r of (usageRows || []) as any[]) {
    const month = text(r.used_by_ref).match(/^AM-(\d{4})(\d{2})-/);
    const debt = debts.get(Number(r.subledger_id));
    if (!month || !debt) continue;
    const date = endOfMonth(`${month[1]}-${month[2]}`);
    for (const [type, value] of [['FUND_RECEIPT', r.settled_amount], ['UNDER', r.writeoff_amount]] as const) {
      const amount = roundMoney(value);
      if (amount > 0) debt.movements.push({ date, type, amount, doc_no: text(r.used_by_ref) });
    }
  }

  const [voucherRows] = await connection.query(
    `SELECT b.settlement_no, COALESCE(b.status, 'ACTIVE') AS status, DATE_FORMAT(b.transfer_date, '%Y-%m-%d') AS transfer_date,
            i.patient_type, i.vn, i.an, i.debtor_code, i.claimable_amount, i.paid_amount, i.settle_action, i.statement_record_id
     FROM receivable_settlement_item i INNER JOIN receivable_settlement_batch b ON b.id = i.settlement_batch_id
     ORDER BY b.transfer_date ASC, i.id ASC`
  );
  for (const r of (voucherRows || []) as any[]) {
    const reversalDate = text(r.status) === 'ACTIVE' ? '' : reversedOn.get(text(r.settlement_no));
    if (reversalDate === undefined) continue;
    const ref = visitRefKey({ patient_type: r.patient_type, vn: text(r.patient_type) === 'IPD' ? '' : r.vn, an: r.an });
    const code = normalizeAccountCode(text(r.debtor_code));
    const debt = (byRef.get(ref) || []).find((d) => d.account_code === code);
    if (!debt) continue;
    const claimable = roundMoney(r.claimable_amount);
    const received = roundMoney(Math.min(claimable, roundMoney(r.paid_amount)));
    const date = text(r.transfer_date);
    const doc = text(r.settlement_no);
    if (received > 0) {
      debt.movements.push({ date, type: r.statement_record_id ? 'FUND_RECEIPT' : 'DIRECT_RECEIPT', amount: received, doc_no: doc });
    }
    const under = roundMoney(claimable - received);
    const closesDebt = text(r.settle_action) !== 'partial' && under > 0;
    if (closesDebt) debt.movements.push({ date, type: 'UNDER', amount: under, doc_no: doc });
    if (reversalDate) {
      const amount = -roundMoney(Math.max(0, received) + (closesDebt ? under : 0));
      if (amount < 0) debt.movements.push({ date: reversalDate, type: 'REVERSAL', amount, doc_no: `ยกเลิก ${doc}` });
    }
  }
  return [...debts.values()];
}
