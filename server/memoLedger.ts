import { normalizeAccountCode } from './officialReceivableConstants.js';
import { LEGACY_MATCH_ERROR, loadLegacyMatchedDebts } from './paymentUsage.js';
import type { ReceivableChangeItem, ReceivableSnapshotItem } from './receivableAdjustmentService.js';

type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

/** สิ่งที่หนังสือปรับสิทธิเปลี่ยนในรายตัว เก็บไว้กับรายการในหนังสือเพื่อคืนยอดเมื่อยกเลิก */
export type MemoLedgerEffect =
  /** ปิดรายการเดิม และตั้งรายการใหม่ตามยอดใหม่ (ไม่มี created_id เมื่อยอดใหม่เป็น 0) */
  | { mode: 'REPLACED'; source_id: number | null; amount: number; created_id: number | null }
  /** ลดยอดรายการเดิมที่รับเงินบางส่วนแล้ว */
  | { mode: 'REDUCED'; source_id: number; amount: number; settled_amount: number; writeoff_amount: number };

export type StoredMemoItem = ReceivableChangeItem & { ledger?: MemoLedgerEffect };

export interface IssuedMemoItem {
  memo_id: number;
  memo_no: string;
  item: StoredMemoItem;
}

export interface VisitLedgerRow {
  id: number;
  visit_key: string;
  account_code: string;
  origin_type: string;
  origin_period_ym: string;
  patient_type: string;
  vn: string | null;
  an: string | null;
  initial_debt: number;
  settled_amount: number;
  adjusted_amount: number;
  writeoff_amount: number;
  over_amount: number;
  remaining_balance: number;
  status: string;
}

type VisitRef = Pick<ReceivableChangeItem, 'visit_key' | 'patient_type' | 'vn' | 'an'>;

export type MemoItemPlan =
  | { mode: 'REPLACED'; source: VisitLedgerRow | null; amount: number; create: boolean }
  | { mode: 'REDUCED'; source: VisitLedgerRow; amount: number };

const roundMoney = (n: unknown): number => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const text = (value: unknown): string => String(value ?? '').trim();
const money = (value: number): string =>
  value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const debtOf = (code: unknown, amount: unknown): { code: string; amount: number } => {
  const value = roundMoney(amount);
  const account = normalizeAccountCode(text(code));
  return value > 0.009 && account && account !== '-' ? { code: account, amount: value } : { code: '', amount: 0 };
};

/** รหัส visit ที่ใช้ได้กับรายการที่เกิดจากการโอนย้ายหรือหนังสือปรับสิทธิ ซึ่ง visit_key ไม่ใช่รหัส visit เดิม */
export const visitRefKey = (row: { patient_type?: unknown; vn?: unknown; an?: unknown }): string => {
  const an = text(row.an);
  const vn = text(row.vn);
  if (an) return `IPD:${an}`;
  return vn ? `OPD:${vn}` : '';
};

/** หนังสือที่ยังใช้งาน แยกตาม visit เรียงจากเก่าไปใหม่ */
export async function loadIssuedMemoItems(connection: QueryConnection): Promise<Map<string, IssuedMemoItem[]>> {
  const [rows] = await connection.query(
    `SELECT id, memo_no, items_json FROM receivable_adjustment_memo WHERE status = 'ISSUED' ORDER BY id ASC`
  );
  const byVisit = new Map<string, IssuedMemoItem[]>();
  for (const row of (rows || []) as any[]) {
    let items: StoredMemoItem[];
    try {
      items = typeof row.items_json === 'string' ? JSON.parse(row.items_json) : row.items_json;
    } catch {
      continue;
    }
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const key = text(item?.visit_key);
      if (!key) continue;
      const entry = { memo_id: Number(row.id), memo_no: text(row.memo_no), item };
      const list = byVisit.get(key);
      if (list) list.push(entry);
      else byVisit.set(key, [entry]);
    }
  }
  return byVisit;
}

/**
 * ยอดที่ลงบัญชีไว้จริงของแต่ละ visit หลังรวมหนังสือที่ยังใช้งาน
 * ใช้เทียบกับ HOSxP เพื่อไม่เสนอรายการที่ออกหนังสือแล้วซ้ำ แต่ยังเสนอเมื่อสิทธิหรือยอดเปลี่ยนอีกครั้ง
 */
export function applyIssuedMemosToSnapshot(
  snapshot: ReceivableSnapshotItem[],
  issued: Map<string, IssuedMemoItem[]>,
  period: { start_date: string; end_date: string }
): ReceivableSnapshotItem[] {
  const result = snapshot.filter((item) => !issued.has(item.visit_key));
  const inSnapshot = new Set(snapshot.map((item) => item.visit_key));
  for (const [visitKey, entries] of issued) {
    const last = entries[entries.length - 1].item;
    const inPeriod = last.service_date >= period.start_date && last.service_date <= period.end_date;
    if (!inSnapshot.has(visitKey) && !inPeriod) continue;
    const recorded = debtOf(last.new_debtor_code, last.new_net_debt);
    if (recorded.amount <= 0) continue;
    result.push({
      visit_key: visitKey,
      patient_type: last.patient_type,
      vn: last.vn,
      an: last.an,
      hn: last.hn,
      cid: last.cid,
      patient_name: last.patient_name,
      service_date: last.service_date,
      pttype: text(last.new_pttype),
      pttype_name: text(last.new_pttype_name),
      debtor_code: recorded.code,
      debtor_name: text(last.new_debtor_name),
      total_income: roundMoney(last.new_total_income),
      paid_amount: roundMoney(last.new_paid_amount),
      net_debt: recorded.amount,
    });
  }
  return result;
}

/** รายตัวทุกรายการของแต่ละ visit รวมรายการที่เกิดจากการโอนย้ายหรือหนังสือฉบับก่อน */
export async function loadVisitLedgerRows(
  connection: QueryConnection,
  visits: VisitRef[],
  options: { forUpdate?: boolean } = {}
): Promise<Map<string, VisitLedgerRow[]>> {
  const byVisit = new Map<string, VisitLedgerRow[]>();
  for (let i = 0; i < visits.length; i += 300) {
    const part = visits.slice(i, i + 300);
    const keys = part.map((v) => text(v.visit_key));
    const vns = part.filter((v) => !text(v.an) && text(v.vn)).map((v) => text(v.vn));
    const ans = part.filter((v) => text(v.an)).map((v) => text(v.an));
    const marks = (list: string[]) => list.map(() => '?').join(',');
    const where = [
      `visit_key IN (${marks(keys)})`,
      ...(vns.length ? [`(vn IN (${marks(vns)}) AND COALESCE(an, '') = '')`] : []),
      ...(ans.length ? [`an IN (${marks(ans)})`] : []),
    ].join(' OR ');
    const [rows] = await connection.query(
      `SELECT id, visit_key, account_code, origin_type, origin_period_ym, patient_type, vn, an, initial_debt, settled_amount, adjusted_amount,
              writeoff_amount, over_amount, remaining_balance, status
       FROM ar_subledger_item WHERE ${where} ORDER BY id ASC${options.forUpdate ? ' FOR UPDATE' : ''}`,
      [...keys, ...vns, ...ans]
    );
    for (const visit of part) {
      const key = text(visit.visit_key);
      const ref = visitRefKey(visit);
      byVisit.set(
        key,
        ((rows || []) as any[]).filter((r) => text(r.visit_key) === key || (ref !== '' && visitRefKey(r) === ref))
      );
    }
  }
  return byVisit;
}

/** ตัดสินว่าหนังสือจะปรับรายตัวอย่างไร หรือคืนเหตุผลที่ยังออกหนังสือไม่ได้ */
export function planMemoItem(
  item: ReceivableChangeItem,
  rows: VisitLedgerRow[],
  issued: IssuedMemoItem[] = [],
  legacyIds: Set<number> = new Set()
): { plan: MemoItemPlan } | { blocked: string } {
  // เครดิต Auto-Match รุ่นแรกอยู่ในยอดคุมแล้ว แต่รายตัวยังเปิดอยู่ ย้ายหนี้ตอนนี้จะทำให้ยอดคุมติดลบ
  if (rows.some((row) => legacyIds.has(Number(row.id)))) return { blocked: `ลูกหนี้รายนี้${LEGACY_MATCH_ERROR}` };
  const oldDebt = debtOf(item.old_debtor_code, item.old_net_debt);
  const newDebt = debtOf(item.new_debtor_code, item.new_net_debt);

  const last = issued[issued.length - 1];
  if (last) {
    const recorded = debtOf(last.item.new_debtor_code, last.item.new_net_debt);
    if (recorded.code !== oldDebt.code || Math.abs(recorded.amount - oldDebt.amount) > 0.009) {
      return { blocked: `ออกหนังสือ ${last.memo_no} ไปแล้ว` };
    }
  }

  const live = rows.filter((row) => row.status !== 'WRITTEN_OFF');
  if (oldDebt.amount <= 0) {
    if (live.length > 0) return { blocked: `มีลูกหนี้รายตัวอยู่แล้วในบัญชี ${normalizeAccountCode(live[0].account_code)}` };
    return { plan: { mode: 'REPLACED', source: null, amount: 0, create: newDebt.amount > 0 } };
  }

  const source = live.find((row) => normalizeAccountCode(text(row.account_code)) === oldDebt.code);
  if (!source) {
    if (live.length > 0) {
      return {
        blocked: `รายตัวอยู่ในบัญชี ${normalizeAccountCode(live[0].account_code)} ไม่ใช่บัญชีเดิมในหนังสือ หากเคยออกหนังสือก่อนปรับระบบ ให้ยกเลิกฉบับนั้นแล้วตรวจเทียบใหม่`,
      };
    }
    if (rows.length > 0) return { blocked: 'ลูกหนี้รายนี้ถูกโอนย้ายหรือปรับออกไปแล้ว' };
    // ไม่มีรายตัว (อยู่ในยอดยกมาที่ยังไม่แจกแจง) จึงลดเฉพาะยอดคุม และตั้งรายตัวให้ยอดใหม่
    return { plan: { mode: 'REPLACED', source: null, amount: 0, create: newDebt.amount > 0 } };
  }

  const remaining = roundMoney(source.remaining_balance);
  const paid = roundMoney(source.settled_amount) > 0.009 || roundMoney(source.over_amount) > 0.009;
  if (!paid && remaining >= oldDebt.amount - 0.009) {
    return { plan: { mode: 'REPLACED', source, amount: oldDebt.amount, create: newDebt.amount > 0 } };
  }
  if (remaining <= 0.009) return { blocked: 'ลูกหนี้รายนี้ปิดยอดแล้ว ต้องยกเลิกการตัดหนี้ก่อน' };

  const decrease = roundMoney(oldDebt.amount - newDebt.amount);
  if (
    paid &&
    newDebt.code === oldDebt.code &&
    decrease > 0.009 &&
    decrease <= remaining + 0.009 &&
    roundMoney(source.adjusted_amount) >= roundMoney(source.writeoff_amount) - 0.009
  ) {
    return { plan: { mode: 'REDUCED', source, amount: decrease } };
  }
  return paid
    ? { blocked: 'ลูกหนี้รายนี้รับชำระบางส่วนแล้ว ต้องยกเลิกการตัดหนี้ก่อน' }
    : { blocked: `รายตัวค้าง ${money(remaining)} บาท น้อยกว่ายอดเดิมในหนังสือ ${money(oldDebt.amount)} บาท` };
}

/** รายการในหนังสือที่ผู้ใช้เห็น โดยไม่ใส่ชื่อผู้ป่วย */
const refLabel = (item: VisitRef & { hn?: string }): string =>
  text(item.an) ? `AN ${text(item.an)}` : text(item.vn) ? `VN ${text(item.vn)}` : `HN ${text(item.hn)}`;

const joinProblems = (problems: string[]): string =>
  `${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` และอีก ${problems.length - 5} รายการ` : ''}`;

/** ตรวจทุกรายการก่อนบันทึกหนังสือ หากมีรายการใดออกไม่ได้จะไม่บันทึกทั้งฉบับ */
export async function planMemoItems(connection: QueryConnection, items: ReceivableChangeItem[]): Promise<MemoItemPlan[]> {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const item of items) {
    if (seen.has(item.visit_key)) problems.push(`${refLabel(item)}: ซ้ำในหนังสือฉบับเดียวกัน`);
    seen.add(item.visit_key);
  }
  const issued = await loadIssuedMemoItems(connection);
  const rows = await loadVisitLedgerRows(connection, items, { forUpdate: true });
  const legacyIds = new Set((await loadLegacyMatchedDebts(connection)).map((debt) => Number(debt.id)));
  const plans: MemoItemPlan[] = [];
  for (const item of items) {
    const result = planMemoItem(item, rows.get(item.visit_key) || [], issued.get(item.visit_key), legacyIds);
    if ('blocked' in result) problems.push(`${refLabel(item)}: ${result.blocked}`);
    else plans.push(result.plan);
  }
  if (problems.length > 0) throw new Error(`ออกหนังสือไม่ได้ ${joinProblems(problems)}`);
  return plans;
}

const statusOf = (remaining: number, settled: number, adjusted: number): string =>
  remaining <= 0.009 ? 'SETTLED' : settled > 0.009 || adjusted > 0.009 ? 'PARTIAL' : 'OPEN';

const saveAdjusted = async (
  connection: QueryConnection,
  row: VisitLedgerRow,
  adjustedAmount: number,
  note: string,
  closeAs?: 'WRITTEN_OFF'
): Promise<void> => {
  const adjusted = roundMoney(Math.max(0, adjustedAmount));
  const settled = roundMoney(row.settled_amount);
  const remaining = roundMoney(Math.max(0, roundMoney(row.initial_debt) - settled - adjusted));
  await connection.query(
    `UPDATE ar_subledger_item
     SET adjusted_amount = ?, remaining_balance = ?, status = ?, notes = LEFT(CONCAT_WS(' | ', notes, ?), 500)
     WHERE id = ?`,
    [adjusted, remaining, closeAs && remaining <= 0.009 ? closeAs : statusOf(remaining, settled, adjusted), note, Number(row.id)]
  );
};

/** ปรับรายตัวตามหนังสือ ต้องเรียกใน transaction เดียวกับการบันทึกหนังสือ */
export async function applyMemoToSubledger(
  connection: QueryConnection,
  memo: { id: number; memo_no: string; memo_date: string },
  items: ReceivableChangeItem[],
  plans: MemoItemPlan[],
  accountName: (code: string, fallback?: string) => string,
  actor: string
): Promise<StoredMemoItem[]> {
  const stored: StoredMemoItem[] = [];
  for (const [index, item] of items.entries()) {
    const plan = plans[index];
    if (plan.mode === 'REDUCED') {
      await saveAdjusted(
        connection,
        plan.source,
        roundMoney(plan.source.adjusted_amount) + plan.amount,
        `[หนังสือ ${memo.memo_no} ลดยอด ${plan.amount.toFixed(2)}]`
      );
      stored.push({
        ...item,
        ledger: {
          mode: 'REDUCED',
          source_id: Number(plan.source.id),
          amount: plan.amount,
          settled_amount: roundMoney(plan.source.settled_amount),
          writeoff_amount: roundMoney(plan.source.writeoff_amount),
        },
      });
      continue;
    }

    const next = debtOf(item.new_debtor_code, item.new_net_debt);
    if (plan.source) {
      await saveAdjusted(
        connection,
        plan.source,
        roundMoney(plan.source.adjusted_amount) + plan.amount,
        `[หนังสือ ${memo.memo_no} ปรับไป ${plan.create ? `${next.code} ยอด ${next.amount.toFixed(2)}` : 'ยอด 0.00'}]`,
        'WRITTEN_OFF'
      );
    }
    let createdId: number | null = null;
    if (plan.create) {
      const [result] = await connection.query(
        // ใช้ OPENING_IMPORT เพื่อไม่ให้ไปเพิ่มเดบิตตั้งหนี้ของเดือนใด เพราะเดบิตมาจากหนังสือแล้ว
        `INSERT INTO ar_subledger_item
           (visit_key, account_code, account_name, origin_type, origin_period_ym,
            patient_type, vn, an, hn, cid, patient_name, service_date,
            pttype, pttype_name, initial_debt, settled_amount, adjusted_amount, remaining_balance,
            status, notes, doc_no, source_sheet, created_by)
         VALUES (?, ?, ?, 'OPENING_IMPORT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'OPEN', ?, ?, 'AdjustmentMemo', ?)`,
        [
          `MEMO:${memo.id}:${index + 1}`,
          next.code.slice(0, 32),
          accountName(next.code, text(item.new_debtor_name)).slice(0, 255),
          memo.memo_date.slice(0, 7),
          item.patient_type,
          item.vn,
          item.an,
          item.hn,
          item.cid,
          item.patient_name,
          item.service_date || memo.memo_date,
          item.new_pttype,
          item.new_pttype_name,
          next.amount,
          next.amount,
          `[หนังสือ ${memo.memo_no}${text(item.old_debtor_code) ? ` จาก ${text(item.old_debtor_code)}` : ''}]`,
          memo.memo_no,
          text(actor || 'system').slice(0, 64),
        ]
      );
      createdId = Number(result.insertId);
    }
    stored.push({
      ...item,
      ledger: { mode: 'REPLACED', source_id: plan.source ? Number(plan.source.id) : null, amount: plan.amount, created_id: createdId },
    });
  }
  return stored;
}

/**
 * คืนยอดรายตัวเมื่อยกเลิกหนังสือ ต้องเรียกใน transaction เดียวกับการยกเลิก
 * หนังสือที่ออกก่อนมีการปรับรายตัวไม่มีข้อมูล ledger จึงไม่มีอะไรให้คืน
 */
export async function revertMemoOnSubledger(
  connection: QueryConnection,
  memo: { id: number; memo_no: string },
  items: StoredMemoItem[],
  reason: string
): Promise<number> {
  const issued = await loadIssuedMemoItems(connection);
  const problems: string[] = [];
  for (const item of items) {
    const later = (issued.get(item.visit_key) || []).find((entry) => entry.memo_id > memo.id);
    if (later) problems.push(`${refLabel(item)}: ต้องยกเลิกหนังสือ ${later.memo_no} ก่อน`);
  }

  const ids = [
    ...new Set(
      items.flatMap(({ ledger }) =>
        ledger ? [ledger.source_id, ledger.mode === 'REPLACED' ? ledger.created_id : null] : []
      )
    ),
  ].filter((id): id is number => Boolean(id));
  const rows = new Map<number, VisitLedgerRow>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const [found] = await connection.query(
      `SELECT id, visit_key, account_code, origin_type, origin_period_ym, patient_type, vn, an, initial_debt, settled_amount, adjusted_amount,
              writeoff_amount, over_amount, remaining_balance, status
       FROM ar_subledger_item WHERE id IN (${part.map(() => '?').join(',')}) FOR UPDATE`,
      part
    );
    for (const row of (found || []) as any[]) rows.set(Number(row.id), row);
  }

  for (const item of items) {
    const { ledger } = item;
    if (!ledger) continue;
    const source = ledger.source_id ? rows.get(ledger.source_id) : undefined;
    if (ledger.source_id && !source) {
      problems.push(`${refLabel(item)}: ไม่พบรายตัวเดิม`);
      continue;
    }
    if (ledger.mode === 'REDUCED') {
      if (
        Math.abs(roundMoney(source!.settled_amount) - ledger.settled_amount) > 0.009 ||
        Math.abs(roundMoney(source!.writeoff_amount) - ledger.writeoff_amount) > 0.009 ||
        source!.status === 'WRITTEN_OFF'
      ) {
        problems.push(`${refLabel(item)}: มีการตัดหนี้หรือโอนย้ายหลังออกหนังสือ ต้องยกเลิกรายการนั้นก่อน`);
      }
      continue;
    }
    if (!ledger.created_id) continue;
    const created = rows.get(ledger.created_id);
    if (
      !created ||
      created.status === 'WRITTEN_OFF' ||
      Math.abs(roundMoney(created.remaining_balance) - roundMoney(created.initial_debt)) > 0.009
    ) {
      problems.push(`${refLabel(item)}: มีการตัดหนี้หรือโอนย้ายหลังออกหนังสือ ต้องยกเลิกรายการนั้นก่อน`);
    }
  }
  if (problems.length > 0) throw new Error(`ยกเลิกหนังสือไม่ได้ ${joinProblems(problems)}`);

  let reverted = 0;
  const note = `[ยกเลิกหนังสือ ${memo.memo_no}: ${reason}]`;
  for (const { ledger } of items) {
    if (!ledger) continue;
    reverted += 1;
    if (ledger.mode === 'REPLACED' && ledger.created_id) {
      const created = rows.get(ledger.created_id)!;
      await saveAdjusted(connection, created, roundMoney(created.initial_debt), note, 'WRITTEN_OFF');
    }
    if (ledger.source_id) {
      const source = rows.get(ledger.source_id)!;
      await saveAdjusted(connection, source, roundMoney(source.adjusted_amount) - ledger.amount, note);
    }
  }
  return reverted;
}

/**
 * ใบสำคัญเครดิตบัญชีตามสิทธิ หากหนี้ถูกโอนหรือปรับออกจากบัญชีนั้นแล้ว ยอดคุมจะติดลบ
 * ต้องเรียกใน transaction และ lock เดียวกับการออกใบสำคัญ
 */
export async function assertDebtsNotMoved(
  connection: QueryConnection,
  items: Array<{ patient_type?: unknown; vn?: unknown; an?: unknown; debtor_code?: unknown }>,
  action: 'SETTLE' | 'VOID' = 'SETTLE'
): Promise<void> {
  const refs = items.flatMap((item) => {
    const ref = {
      patient_type: String(item.patient_type || '').toUpperCase() === 'IPD' ? ('IPD' as const) : ('OPD' as const),
      vn: text(item.vn) || null,
      an: text(item.an) || null,
    };
    const visitKey = visitRefKey(ref);
    return visitKey ? [{ ...ref, visit_key: visitKey, code: normalizeAccountCode(text(item.debtor_code)) }] : [];
  });
  if (refs.length === 0) return;
  const rows = await loadVisitLedgerRows(connection, refs);
  const problems: string[] = [];
  for (const ref of refs) {
    const visitRows = rows.get(ref.visit_key) || [];
    const inAccount = visitRows.filter((row) => normalizeAccountCode(text(row.account_code)) === ref.code);
    if (inAccount.length === 0 || inAccount.some((row) => row.status !== 'WRITTEN_OFF')) continue;
    const current = visitRows.find((row) => row.status !== 'WRITTEN_OFF');
    problems.push(
      `${refLabel(ref)}: หนี้ออกจากบัญชี ${ref.code} แล้ว${current ? ` ปัจจุบันอยู่บัญชี ${normalizeAccountCode(text(current.account_code))}` : ''}`
    );
  }
  if (problems.length > 0 && action === 'VOID') {
    throw new Error(
      `ยกเลิกใบสำคัญไม่ได้ ${joinProblems(problems)} กรุณาโอนหนี้กลับหรือยกเลิกหนังสือที่ย้ายหนี้ก่อน มิฉะนั้นยอดคุมจะไม่มีรายตัวรองรับ`
    );
  }
  if (problems.length > 0) {
    throw new Error(
      `ออกใบสำคัญไม่ได้ ${joinProblems(problems)} กรุณานำรายการนี้ออก แล้วตัดด้วย Auto-Match ในงบทดลอง หรือโอนหนี้กลับก่อน`
    );
  }
}

/**
 * ใบสำคัญที่คิดยอดจาก HOSxP ต้องตรงกับหนี้ที่ตั้งไว้ในทะเบียน ทั้งบัญชีและยอดค้าง
 * มิฉะนั้นยอดคุมจะถูกเครดิตผิดบัญชีหรือผิดจำนวน โดยรายตัวไม่เปลี่ยนตาม
 * หนี้เก่าที่ไม่มีรายตัวเลย (ยกมาเป็นยอดรวม) ยังตัดได้ ถ้าเดือนนั้นไม่เคยตั้งหนี้ในระบบ
 */
export async function assertVouchersMatchLedger(
  connection: QueryConnection,
  items: Array<{
    patient_type?: unknown;
    vn?: unknown;
    an?: unknown;
    debtor_code?: unknown;
    service_date?: unknown;
    claimable_amount: number;
  }>
): Promise<void> {
  const refs = items.flatMap((item) => {
    const ref = {
      patient_type: String(item.patient_type || '').toUpperCase() === 'IPD' ? ('IPD' as const) : ('OPD' as const),
      vn: text(item.vn) || null,
      an: text(item.an) || null,
    };
    const visitKey = visitRefKey(ref);
    return visitKey
      ? [{
          ...ref,
          visit_key: visitKey,
          code: normalizeAccountCode(text(item.debtor_code)),
          month: text(item.service_date).slice(0, 7),
          claimable: roundMoney(item.claimable_amount),
        }]
      : [];
  });
  if (refs.length === 0) return;
  const rows = await loadVisitLedgerRows(connection, refs);
  const missingMonths = [
    ...new Set(refs.filter((ref) => (rows.get(ref.visit_key) || []).length === 0 && ref.month).map((ref) => ref.month)),
  ];
  const postedMonths = new Set<string>();
  if (missingMonths.length > 0) {
    const [posted] = await connection.query(
      `SELECT DISTINCT origin_period_ym FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING' AND origin_period_ym IN (${missingMonths.map(() => '?').join(',')})`,
      missingMonths
    );
    for (const row of (posted || []) as any[]) postedMonths.add(text(row.origin_period_ym));
  }

  const problems: string[] = [];
  const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const ref of refs) {
    const visitRows = rows.get(ref.visit_key) || [];
    if (visitRows.length === 0) {
      if (postedMonths.has(ref.month)) problems.push(`${refLabel(ref)}: ยังไม่ได้ตั้งหนี้ในทะเบียน`);
      continue;
    }
    const live = visitRows.filter((row) => row.status !== 'WRITTEN_OFF');
    const inAccount = live.filter((row) => normalizeAccountCode(text(row.account_code)) === ref.code);
    if (inAccount.length === 0) {
      if (live.length > 0) {
        problems.push(
          `${refLabel(ref)}: ทะเบียนตั้งไว้บัญชี ${normalizeAccountCode(text(live[0].account_code))} แต่สิทธิปัจจุบันเป็น ${ref.code}`
        );
      }
      continue;
    }
    const remaining = roundMoney(inAccount.reduce((total, row) => total + roundMoney(row.remaining_balance), 0));
    if (Math.abs(remaining - ref.claimable) > 0.01) {
      problems.push(`${refLabel(ref)}: ทะเบียนค้าง ${money(remaining)} แต่ใบสำคัญคิด ${money(ref.claimable)}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `ออกใบสำคัญไม่ได้ ${joinProblems(problems)} กรุณาไปหน้า 1 ตั้งหนี้หรือซิงค์ให้ตรง HOSxP (งวดยังเปิด) หรือออกหนังสือปรับปรุง (งวดปิดแล้ว) ก่อน`
    );
  }
}

/** หนังสือที่ยังใช้งานและอ้างรายตัวของงวดนี้ หากลบรายตัวไปยอดคุมจากหนังสือจะไม่มีรายตัวรองรับ */
export async function findMemosUsingPeriodRows(
  connection: QueryConnection,
  periodYm: string,
  scope: 'MONTHLY_POSTING' | 'ALL'
): Promise<string[]> {
  const memoByRow = new Map<number, string>();
  for (const entries of (await loadIssuedMemoItems(connection)).values()) {
    for (const { memo_no, item } of entries) {
      if (item.ledger?.source_id) memoByRow.set(item.ledger.source_id, memo_no);
      if (item.ledger?.mode === 'REPLACED' && item.ledger.created_id) memoByRow.set(item.ledger.created_id, memo_no);
    }
  }
  const ids = [...memoByRow.keys()];
  const memoNos = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const [rows] = await connection.query(
      `SELECT id FROM ar_subledger_item
       WHERE origin_period_ym = ?${scope === 'MONTHLY_POSTING' ? " AND origin_type = 'MONTHLY_POSTING'" : ''}
         AND id IN (${part.map(() => '?').join(',')})`,
      [periodYm, ...part]
    );
    for (const row of (rows || []) as any[]) memoNos.add(memoByRow.get(Number(row.id))!);
  }
  return [...memoNos].sort();
}
