import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertImportBatchPaymentsUnused,
  findUsedPayments,
  recordPaymentUsage,
  resolvePaymentKey,
  type PaymentIdentity,
} from './paymentUsage.js';

const payment = (over: Partial<PaymentIdentity> = {}): PaymentIdentity => ({
  source: 'STM', record_uid: 'STM:T1', tran_id: 'T1', ref_no: 'DEMO-1', hn: '0001', an: null, service_date: '2026-10-05', ...over,
});

function fakeConnection(data: { vouchers?: unknown[]; usage?: unknown[]; notes?: unknown[]; refs?: unknown[]; statements?: unknown[]; reps?: unknown[]; legacy?: unknown[] }) {
  return {
    async query(sql: string) {
      if (sql.includes('FROM repstm_statement_data WHERE batch_id')) return [data.statements || []];
      if (sql.includes('FROM rep_data WHERE batch_id')) return [data.reps || []];
      if (sql.includes('INNER JOIN receivable_settlement_item')) return [data.vouchers || []];
      if (sql.includes('u.active_key IN')) return [data.usage || []];
      if (sql.includes("notes LIKE '%[AutoMatch %'")) return [data.notes || []];
      if (sql.includes('SELECT DISTINCT used_by_ref')) return [data.refs || []];
      if (sql.includes("m.ref_no = 'AUTO-MATCH'")) return [data.legacy || []];
      throw new Error(`unexpected sql: ${sql}`);
    },
  };
}

test('STM, INV and REP of one TRAN_ID are the same money', () => {
  const stm = resolvePaymentKey(payment());
  assert.equal(resolvePaymentKey({ source: 'REP', record_uid: 'T1', tran_id: 'T1' }), stm);
  assert.equal(resolvePaymentKey({ source: 'INV', record_uid: 'INV:T1', tran_id: 'T1' }), stm);
  // Without a TRAN_ID nothing proves that two documents describe the same money
  assert.equal(resolvePaymentKey({ source: 'INV', record_uid: 'INV:DOC:V1', tran_id: null }), 'INV:DOC:V1');
  assert.equal(resolvePaymentKey({ source: 'STM', record_uid: 'STM:KIDNEY:AB', tran_id: 'T1' }), 'STM:KIDNEY:AB');
  assert.equal(resolvePaymentKey({ source: 'REP', record_uid: 'R1:V1', tran_id: null }), 'REP:R1:V1');
});

test('payments used by a voucher or an auto-match are found by record_uid', async () => {
  const used = await findUsedPayments(
    fakeConnection({
      vouchers: [{ data_type: 'STM', record_uid: 'STM:T1', settlement_no: 'STL-1' }],
      usage: [{ active_key: 'STM:T2', payment_source: 'REP', used_by_type: 'AUTO_MATCH', used_by_ref: 'AM-1' }],
    }),
    [payment(), payment({ record_uid: 'STM:T2' }), payment({ record_uid: 'STM:T3' })]
  );
  assert.equal(used.get('STM:T1')?.label, 'ใบสำคัญ STL-1');
  assert.match(used.get('STM:T2')?.label || '', /AM-1/);
  assert.equal(used.has('STM:T3'), false);
});

test('a voucher on the INV row blocks the STM row of the same TRAN_ID, and only the INV file is protected', async () => {
  const vouchers = [{ data_type: 'INV', record_uid: 'INV:T1', tran_id: 'T1', settlement_no: 'STL-9' }];
  const used = await findUsedPayments(fakeConnection({ vouchers }), [payment()]);
  assert.equal(used.get('STM:T1')?.label, 'ใบสำคัญ STL-9');
  await assertImportBatchPaymentsUnused(fakeConnection({ statements: [payment()], vouchers }), 1);
  const inv = payment({ source: 'INV', record_uid: 'INV:T1' });
  await assert.rejects(assertImportBatchPaymentsUnused(fakeConnection({ statements: [inv], vouchers }), 2), /STL-9/);
  // Older data may have used both rows: both files stay protected
  const both = [...vouchers, { data_type: 'STM', record_uid: 'STM:T1', tran_id: 'T1', settlement_no: 'STL-8' }];
  await assert.rejects(assertImportBatchPaymentsUnused(fakeConnection({ statements: [payment()], vouchers: both }), 3), /ลบไม่ได้/);
});

test('older auto-matches are recognised from notes unless voided, recorded or for another visit', async () => {
  const row = (notes: string) => ({ hn: '1', an: null, service_date: '2026-10-05', notes });
  const isUsed = async (notes: string, refs: unknown[] = [], p = payment()) =>
    (await findUsedPayments(fakeConnection({ notes: [row(notes)], refs }), [p])).size > 0;
  const tag = '[AutoMatch AM-OLD STM DEMO-1]';
  assert.equal(await isUsed(tag), true);
  assert.equal(await isUsed(`${tag} | [VOID AM-OLD: demo]`), false);
  assert.equal(await isUsed(tag, [{ used_by_ref: 'AM-OLD' }]), false);
  assert.equal(await isUsed(tag, [], payment({ service_date: '2026-10-20' })), false);
  assert.equal(await isUsed(tag, [], payment({ ref_no: 'DEMO-2' })), false);
});

test('first-version auto-matches without a batch block their money, as STM or as the REP row it became', async () => {
  const debt = { hn: '1', an: null, service_date: '2026-10-05', notes: '[AutoMatch STM DEMO-1]' };
  const rep = payment({ source: 'REP', record_uid: 'T1' });
  for (const p of [payment(), rep]) {
    const used = await findUsedPayments(fakeConnection({ notes: [debt], legacy: [debt] }), [p]);
    assert.match(used.get('STM:T1')?.label || '', /รุ่นแรก/);
    // Once the old credit is void the debt is no longer returned, so its money can be used again
    assert.equal((await findUsedPayments(fakeConnection({ notes: [debt], legacy: [] }), [p])).size, 0);
  }
  const otherVisit = payment({ hn: '2' });
  assert.equal((await findUsedPayments(fakeConnection({ notes: [debt], legacy: [debt] }), [otherVisit])).size, 0);
});

test('an import batch with used money cannot be deleted', async () => {
  const usage = [{ active_key: 'STM:T1', payment_source: 'STM', used_by_type: 'AUTO_MATCH', used_by_ref: 'AM-1' }];
  await assert.rejects(assertImportBatchPaymentsUnused(fakeConnection({ statements: [payment()], usage }), 1), /ลบไม่ได้.*AM-1/);
  // The REP row of the same TRAN_ID was not the row used, so its file can still be deleted
  await assertImportBatchPaymentsUnused(fakeConnection({ reps: [payment({ source: 'REP', record_uid: 'T1' })], usage }), 2);
  await assertImportBatchPaymentsUnused(fakeConnection({ statements: [payment()] }), 3);
});

test('the unique key error becomes a clear message', async () => {
  const connection = { query: async () => { throw Object.assign(new Error('raw'), { code: 'ER_DUP_ENTRY' }); } };
  await assert.rejects(
    recordPaymentUsage(connection, { type: 'AUTO_MATCH', ref: 'AM-1' }, [{ payment: payment(), paid_amount: 1 }], 'demo'),
    /ใช้ตัดหนี้ไปแล้วหรือถูกเลือกซ้ำ/
  );
});
