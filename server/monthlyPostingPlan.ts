import { normalizeAccountCode } from './officialReceivableConstants.js';

export interface PostedLedgerRow {
  id: number;
  visit_key: string;
  account_code: string;
  patient_type: 'OPD' | 'IPD';
  initial_debt: number;
  settled_amount: number;
  adjusted_amount: number;
  /** โอนย้ายไปบัญชีอื่นแล้ว */
  transferred: boolean;
}

export interface PostingSourceItem {
  visit_key: string;
  debtor_code: string;
  net_debt: number;
}

export interface MonthlyPostingPlan<T extends PostingSourceItem> {
  /** รายการที่ต้องตั้งใหม่หรือแก้ยอด existing คือแถวเดิมที่ใช้ต่อ */
  upserts: Array<{ item: T; target_code: string; existing: PostedLedgerRow | null }>;
  /** แถวที่ต้องลบออกจากงวดนี้ */
  delete_ids: number[];
  /** HOSxP เปลี่ยน แต่แถวนี้ตัดหนี้ ปรับยอด หรือตัดเหมาไปแล้ว จึงไม่แก้ทับ */
  skipped_touched_count: number;
  /** visit เดียวตั้งไว้สองบัญชี และลบแถวที่เกินออกได้ */
  removed_duplicate_count: number;
  removed_duplicate_amount: number;
  /** visit เดียวตั้งไว้สองบัญชี แต่ทั้งสองแถวมีการตัดหรือปรับแล้ว ต้องแก้ด้วยมือ */
  unresolved_duplicate_count: number;
  /** ไม่มีใน HOSxP แล้ว */
  removed_cancelled_count: number;
}

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * วางแผนตั้งหนี้ประจำเดือนโดยไม่แตะฐานข้อมูล
 * หลักการ: หนึ่ง visit มีหนี้ได้แถวเดียวในงวด และห้ามแก้ทับแถวที่มีการตัดหรือปรับยอดแล้ว
 */
export function planMonthlyPosting<T extends PostingSourceItem>(input: {
  existing: PostedLedgerRow[];
  items: T[];
  /** แถวที่ Auto-Match รุ่นแรกยังให้เครดิตอยู่ */
  legacyIds?: Set<number>;
  /** visit ที่ปรับด้วยหนังสือแล้ว */
  memoVisits?: { has(visitKey: string): boolean };
  selectedVisits?: Set<string> | null;
  /** ลบแถวที่ HOSxP ไม่มีแล้ว เฉพาะประเภทผู้ป่วยที่ดึงมาเทียบ null = ไม่ลบ */
  removeMissingScope?: 'ALL' | 'OPD' | 'IPD' | null;
}): MonthlyPostingPlan<T> {
  const plan: MonthlyPostingPlan<T> = {
    upserts: [],
    delete_ids: [],
    skipped_touched_count: 0,
    removed_duplicate_count: 0,
    removed_duplicate_amount: 0,
    unresolved_duplicate_count: 0,
    removed_cancelled_count: 0,
  };
  const hasMemo = (visitKey: string): boolean => Boolean(input.memoVisits?.has(visitKey));
  const isTouched = (row: PostedLedgerRow): boolean =>
    Math.abs(row.settled_amount) > 0.009 ||
    Math.abs(row.adjusted_amount) > 0.009 ||
    Boolean(input.legacyIds?.has(row.id));

  const rowsByVisit = new Map<string, PostedLedgerRow[]>();
  const transferredVisits = new Set<string>();
  for (const row of input.existing) {
    if (row.transferred) {
      transferredVisits.add(row.visit_key);
      continue;
    }
    const list = rowsByVisit.get(row.visit_key);
    if (list) list.push(row);
    else rowsByVisit.set(row.visit_key, [row]);
  }

  for (const item of input.items) {
    if (item.net_debt <= 0.005) continue;
    if (input.selectedVisits && !input.selectedVisits.has(item.visit_key)) continue;
    // หนี้นี้โอนย้ายไปบัญชีอื่นแล้ว ตั้งซ้ำจะกลายเป็นหนี้สองก้อน
    if (transferredVisits.has(item.visit_key)) continue;
    // ยอดที่เปลี่ยนลงด้วยหนังสือปรับสิทธิแล้ว ปรับที่งวดเดิมอีกจะนับสองครั้ง
    if (hasMemo(item.visit_key)) continue;
    const targetCode = normalizeAccountCode(item.debtor_code);
    if (!targetCode) continue;

    const rows = rowsByVisit.get(item.visit_key) || [];
    const sameAccount = (row: PostedLedgerRow) => normalizeAccountCode(row.account_code) === targetCode;
    const keeper =
      rows.find((row) => isTouched(row) && sameAccount(row)) ||
      rows.find(isTouched) ||
      rows.find(sameAccount) ||
      rows[0] ||
      null;

    let unresolved = false;
    for (const row of rows) {
      if (row === keeper) continue;
      if (isTouched(row)) {
        unresolved = true;
        continue;
      }
      plan.delete_ids.push(row.id);
      plan.removed_duplicate_count += 1;
      plan.removed_duplicate_amount = roundMoney(plan.removed_duplicate_amount + row.initial_debt);
    }
    if (unresolved) plan.unresolved_duplicate_count += 1;

    if (keeper) {
      if (sameAccount(keeper) && Math.abs(keeper.initial_debt - item.net_debt) < 0.01) continue;
      if (isTouched(keeper)) {
        plan.skipped_touched_count += 1;
        continue;
      }
      // สิทธิเปลี่ยนระหว่างงวดยังเปิด: ลบแถวบัญชีเดิมแล้วตั้งใหม่ในบัญชีที่ถูกต้อง
      if (!sameAccount(keeper)) plan.delete_ids.push(keeper.id);
    }
    plan.upserts.push({ item, target_code: targetCode, existing: keeper });
  }

  if (input.removeMissingScope) {
    const current = new Set(input.items.filter((item) => item.net_debt > 0.005).map((item) => item.visit_key));
    for (const [visitKey, rows] of rowsByVisit) {
      if (current.has(visitKey) || hasMemo(visitKey)) continue;
      for (const row of rows) {
        if (input.removeMissingScope !== 'ALL' && row.patient_type !== input.removeMissingScope) continue;
        if (isTouched(row)) {
          plan.skipped_touched_count += 1;
          continue;
        }
        plan.delete_ids.push(row.id);
        plan.removed_cancelled_count += 1;
      }
    }
  }
  return plan;
}
