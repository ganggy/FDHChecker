import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyIssuedMemosToSnapshot,
  applyMemoToSubledger,
  assertDebtsNotMoved,
  planMemoItem,
  planMemoItems,
  revertMemoOnSubledger,
  visitRefKey,
  type IssuedMemoItem,
  type StoredMemoItem,
  type VisitLedgerRow,
} from './memoLedger.js';
import type { ReceivableChangeItem, ReceivableSnapshotItem } from './receivableAdjustmentService.js';

const OLD = '1102050102.602';
const NEW = '1102050102.801';

const change = (extra: Partial<ReceivableChangeItem> = {}): ReceivableChangeItem =>
  ({
    visit_key: 'OPD:DEMO1', patient_type: 'OPD', vn: 'DEMO1', an: null, hn: 'HDEMO1', cid: '', patient_name: 'DEMO',
    service_date: '2026-10-05', change_type: 'RIGHT_CHANGE',
    old_pttype: '36', old_pttype_name: 'A', old_debtor_code: OLD, old_debtor_name: 'A', old_total_income: 1000, old_paid_amount: 0, old_net_debt: 1000,
    new_pttype: '21', new_pttype_name: 'B', new_debtor_code: NEW, new_debtor_name: 'B', new_total_income: 1000, new_paid_amount: 0, new_net_debt: 1000,
    diff_amount: 0,
    ...extra,
  }) as ReceivableChangeItem;

const debt = (extra: Partial<VisitLedgerRow> = {}): VisitLedgerRow => ({
  id: 1, visit_key: 'OPD:DEMO1', account_code: OLD, origin_type: 'MONTHLY_POSTING', origin_period_ym: '2026-10',
  patient_type: 'OPD', vn: 'DEMO1', an: null, initial_debt: 1000, settled_amount: 0, adjusted_amount: 0,
  writeoff_amount: 0, over_amount: 0, remaining_balance: 1000, status: 'OPEN', ...extra,
});

/** ฐานจำลองที่เก็บรายตัวและหนังสือไว้ในหน่วยความจำ */
const ledger = (rows: VisitLedgerRow[], memos: Array<{ id: number; memo_no: string; items: StoredMemoItem[] }> = []) => ({
  rows,
  async query(sql: string, values: unknown[] = []): Promise<any> {
    if (sql.includes("m.ref_no = 'AUTO-MATCH'")) return [[]];
    if (sql.includes('FROM receivable_adjustment_memo')) {
      return [memos.map((m) => ({ id: m.id, memo_no: m.memo_no, items_json: JSON.stringify(m.items) }))];
    }
    if (sql.includes('INSERT INTO ar_subledger_item')) {
      const id = Math.max(0, ...rows.map((r) => r.id)) + 1;
      rows.push(debt({
        id, visit_key: String(values[0]), account_code: String(values[1]), origin_type: 'OPENING_IMPORT', origin_period_ym: String(values[3]),
        patient_type: String(values[4]), vn: values[5] as string | null, an: values[6] as string | null,
        initial_debt: Number(values[13]), remaining_balance: Number(values[14]),
      }));
      return [{ insertId: id }];
    }
    if (sql.includes('UPDATE ar_subledger_item')) {
      const row = rows.find((r) => r.id === Number(values[4]));
      assert.ok(row, 'update must target an existing row');
      Object.assign(row, { adjusted_amount: Number(values[0]), remaining_balance: Number(values[1]), status: String(values[2]) });
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('WHERE id IN')) return [rows.filter((r) => values.map(Number).includes(r.id))];
    if (sql.includes('FROM ar_subledger_item')) {
      return [rows.filter((r) => values.includes(r.visit_key) || values.includes(r.vn) || (r.an !== null && values.includes(r.an)))];
    }
    throw new Error('unexpected fixture query');
  },
});

const MEMO = { id: 7, memo_no: 'ADJ-DEMO-7', memo_date: '2026-11-10' };
const openByAccount = (rows: VisitLedgerRow[]) => {
  const totals: Record<string, number> = {};
  for (const r of rows) if (r.remaining_balance > 0) totals[r.account_code] = (totals[r.account_code] || 0) + r.remaining_balance;
  return totals;
};
const issue = async (db: ReturnType<typeof ledger>, item: ReceivableChangeItem) =>
  applyMemoToSubledger(db, MEMO, [item], await planMemoItems(db, [item]), (code) => code, 'DEMO');

test('a memo moves the patient-level debt and cancelling it puts the debt back', async () => {
  const cases: Array<[string, ReceivableChangeItem, VisitLedgerRow[], Record<string, number>, Record<string, number>]> = [
    ['right change', change(), [debt()], { [NEW]: 1000 }, { [OLD]: 1000 }],
    ['amount down', change({ new_debtor_code: OLD, new_net_debt: 700 }), [debt()], { [OLD]: 700 }, { [OLD]: 1000 }],
    ['amount up', change({ new_debtor_code: OLD, new_net_debt: 1200 }), [debt()], { [OLD]: 1200 }, { [OLD]: 1000 }],
    ['removed', change({ new_debtor_code: null, new_net_debt: 0 }), [debt()], {}, { [OLD]: 1000 }],
    ['late visit', change({ old_debtor_code: null, old_net_debt: 0 }), [], { [NEW]: 1000 }, {}],
    ['partly paid, amount down', change({ new_debtor_code: OLD, new_net_debt: 700 }),
      [debt({ settled_amount: 400, remaining_balance: 600, status: 'PARTIAL' })], { [OLD]: 300 }, { [OLD]: 600 }],
  ];
  for (const [name, item, rows, after, cancelled] of cases) {
    const db = ledger(rows);
    const stored = await issue(db, item);
    assert.deepEqual(openByAccount(db.rows), after, name);
    await revertMemoOnSubledger(ledger(db.rows, [{ ...MEMO, items: stored }]), MEMO, stored, 'DEMO');
    assert.deepEqual(openByAccount(db.rows), cancelled, `${name} cancelled`);
  }
});

test('a memo is refused when it would count a debt twice or touch a closed debt', async () => {
  const issued: IssuedMemoItem[] = [{ memo_id: 1, memo_no: 'ADJ-DEMO-1', item: change() }];
  const reason = (item: ReceivableChangeItem, rows: VisitLedgerRow[], memos?: IssuedMemoItem[]) => {
    const result = planMemoItem(item, rows, memos);
    return 'blocked' in result ? result.blocked : 'allowed';
  };
  assert.match(reason(change(), [debt()], issued), /ADJ-DEMO-1 ไปแล้ว/);
  assert.match(reason(change(), [debt({ settled_amount: 1000, remaining_balance: 0, status: 'SETTLED' })]), /ปิดยอดแล้ว/);
  assert.match(reason(change(), [debt({ settled_amount: 400, remaining_balance: 600, status: 'PARTIAL' })]), /รับชำระบางส่วน/);
  assert.match(reason(change(), [debt({ remaining_balance: 0, status: 'WRITTEN_OFF' })]), /โอนย้ายหรือปรับออก/);
  assert.match(reason(change({ old_debtor_code: null, old_net_debt: 0 }), [debt()]), /มีลูกหนี้รายตัวอยู่แล้ว/);
  const legacy = planMemoItem(change(), [debt()], [], new Set([1]));
  assert.ok('blocked' in legacy && /Auto-Match รุ่นแรก/.test(legacy.blocked));
  await assert.rejects(planMemoItems(ledger([debt()]), [change(), change()]), /ซ้ำในหนังสือฉบับเดียวกัน/);
});

test('cancelling is refused after a payment on the new debt or while a later memo is active', async () => {
  const db = ledger([debt()]);
  const stored = await issue(db, change());
  const created = db.rows.find((r) => r.account_code === NEW)!;
  Object.assign(created, { settled_amount: 1000, remaining_balance: 0, status: 'SETTLED' });
  await assert.rejects(revertMemoOnSubledger(db, MEMO, stored, 'DEMO'), /มีการตัดหนี้หรือโอนย้ายหลังออกหนังสือ/);
  const later = ledger(db.rows, [{ ...MEMO, items: stored }, { id: 8, memo_no: 'ADJ-DEMO-8', items: stored }]);
  await assert.rejects(revertMemoOnSubledger(later, MEMO, stored, 'DEMO'), /ต้องยกเลิกหนังสือ ADJ-DEMO-8 ก่อน/);
});

test('a memo issued before the patient-level fix is cancelled without touching any debt', async () => {
  const rows = [debt()];
  assert.equal(await revertMemoOnSubledger(ledger(rows), MEMO, [change()], 'DEMO'), 0);
  assert.deepEqual(rows, [debt()]);
});

test('the comparison with HOSxP uses the state recorded by the latest memo', () => {
  const posted = [{ visit_key: 'OPD:DEMO1', debtor_code: OLD, net_debt: 1000 } as ReceivableSnapshotItem];
  const period = { start_date: '2026-10-01', end_date: '2026-10-31' };
  const entry = (item: ReceivableChangeItem) => new Map([['OPD:DEMO1', [{ memo_id: 1, memo_no: 'ADJ-DEMO-1', item }]]]);
  const [moved] = applyIssuedMemosToSnapshot(posted, entry(change({ new_net_debt: 700 })), period);
  assert.equal(moved.debtor_code, NEW);
  assert.equal(moved.net_debt, 700);
  assert.deepEqual(applyIssuedMemosToSnapshot(posted, entry(change({ new_debtor_code: null, new_net_debt: 0 })), period), []);
  assert.deepEqual(applyIssuedMemosToSnapshot([], entry(change({ service_date: '2026-09-05' })), period), []);
});

test('a voucher is refused only when the debt has left the account it credits', async () => {
  const item = { patient_type: 'OPD', vn: 'DEMO1', an: null, debtor_code: OLD };
  const closed = debt({ remaining_balance: 0, adjusted_amount: 1000, status: 'WRITTEN_OFF' });
  const moved = debt({ id: 2, visit_key: `RECL:${NEW}:1`, account_code: NEW });
  await assert.rejects(assertDebtsNotMoved(ledger([closed, moved]), [item]), new RegExp(`ปัจจุบันอยู่บัญชี ${NEW}`));
  await assertDebtsNotMoved(ledger([closed, moved]), [{ ...item, debtor_code: NEW }]);
  await assertDebtsNotMoved(ledger([debt()]), [item]);
  await assertDebtsNotMoved(ledger([]), [item]);
});

test('transferred and memo rows are recognised by their VN or AN', () => {
  assert.equal(visitRefKey({ vn: 'V1', an: null }), 'OPD:V1');
  assert.equal(visitRefKey({ vn: 'V1', an: 'A1' }), 'IPD:A1');
  assert.equal(visitRefKey({}), '');
});
