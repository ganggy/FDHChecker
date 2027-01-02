import test from 'node:test';
import assert from 'node:assert/strict';
import { pickImportColumn } from './utils/importColumnLookup.js';
import { statementEncounterIdentity, findStatementEncounter, uniqueHisEncounter } from './stmEncounterIdentity.js';
import { repSheetZeroReasons } from '../src/utils/repSheetZeroAudit.js';
import { isDataSheetZero, includeAuditSupplement, detectTypeFromSheetName } from '../src/utils/repstmImportClassification.js';
import { readZeroAuditSourceRows } from './repositories/stmZero.repository.js';
import { PGlite } from '@electric-sql/pglite';
import { compilePostgresQuery } from './postgresSql.js';
import type { PoolConnection } from 'mysql2/promise';
import { isExplicitZero, originalPaidAmount, classifyZeroAction, canPrepareZeroResend, resolveUniqueRepVisit, isFdhStatusPassed, computeZeroLifecycle, filterZeroRows, latestSheetZeroRows, sheetZeroItem, thaiFiscalYear, zeroPaymentOf, type StmZeroRow } from '../src/utils/stmZeroAudit.js';
const row = { matched: true, has_payment: false, paid_amount: 0, action: 'review', errorcode: '', verifycode: '', maininscl: '', raw_data: {} } as StmZeroRow;
test('REP Data Sheet 0 is always archived as a supplement without including unrelated sheets', () => {
  for (const name of ['Data Sheet 0', 'data_sheet_0', ' Data sheet 0 ', 'Sheet0']) {
    assert.equal(isDataSheetZero(name), true);
    assert.equal(detectTypeFromSheetName(name), 'REP');
    assert.equal(includeAuditSupplement(name, 'REP', false), true);
  }
  assert.equal(includeAuditSupplement('Data Drug', 'REP', false), false);
  assert.equal(includeAuditSupplement('Data Sheet 0', 'STM', false), false);
  assert.equal(isDataSheetZero('Data Sheet 01'), false);
});
test('REP reasons preserve original text and distinguish known and unknown codes', () => {
  const result = repSheetZeroReasons({ ...row, errorcode: 'C101, D999', raw_data: { เหตุผลที่ไม่ชดเชย: 'ข้อความจากไฟล์ตัวอย่าง', patient_name: 'ห้ามใช้เป็นเหตุผล' } }, { '101': { type: 'Corrective', description: 'คำอธิบายตัวอย่าง', guide: 'แนวทางตัวอย่าง' } });
  assert.deepEqual(result.original, [{ label: 'เหตุผลที่ไม่ชดเชย', text: 'ข้อความจากไฟล์ตัวอย่าง' }]);
  assert.equal(result.explanations[0].description, 'คำอธิบายตัวอย่าง');
  assert.equal(result.explanations[1].known, false);
  assert.equal(repSheetZeroReasons({ ...row, raw_data: {} }, {}).original.length, 0);
});
test('REP Sheet 0 query reads only active REP sheets, including absent and positive amounts', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE repstm_import_batch (id int PRIMARY KEY, data_type text, source_filename text, sheet_name text, created_at timestamp, replaces_batch_id int);
      CREATE TABLE repstm_import_row (id int PRIMARY KEY, batch_id int, data_type text, paid_amount numeric);
      INSERT INTO repstm_import_batch VALUES
        (1, 'REP', 'rep-demo.xls', 'Data Sheet 0', '2026-09-20', NULL),
        (2, 'STM', 'stm-demo.xls', 'Data Sheet 0', '2026-09-20', NULL),
        (3, 'REP', 'rep-demo.xls', 'Data Drug', '2026-09-20', NULL),
        (4, 'REP', 'rep-old.xls', 'Data Sheet 0', '2026-09-20', NULL),
        (5, 'REP', 'rep-new.xls', 'Data Sheet 0', '2026-09-20', 4),
        (6, 'REP', 'rep-outside.xls', 'Data Sheet 0', '2026-08-20', NULL);
      INSERT INTO repstm_import_row VALUES (1,1,'REP',NULL), (2,1,'REP',10), (3,2,'STM',0), (4,3,'REP',NULL), (5,4,'REP',NULL), (6,5,'REP',0), (7,6,'REP',0);`);
    const connection = { async query(sql: string, values: unknown[]) {
      const query = compilePostgresQuery(sql, values);
      return [(await db.query(query.text, query.values)).rows];
    } } as unknown as Pick<PoolConnection, 'query'>;
    const rows = await readZeroAuditSourceRows(connection, '2026-09-01', '2026-09-30', 'rep-sheet-zero');
    assert.deepEqual(rows.map(r => r.id), [6, 2, 1]);
    assert.ok(rows.every(r => r.audit_id.startsWith('raw-')));
    const detail = await readZeroAuditSourceRows(connection, '2026-09-01', '2026-09-30', 'rep-sheet-zero', ['raw-2']);
    assert.deepEqual(detail.map(r => r.id), [2]);
    assert.deepEqual(await readZeroAuditSourceRows(connection, '2026-09-01', '2026-09-30', 'rep-sheet-zero', ['stm-2']), []);
  } finally { await db.close(); }
});
test('blank and missing payments are not zero', () => {
  for (const value of [null, undefined, '', ' ', 'invalid', 0.01]) assert.equal(isExplicitZero(value), false);
  assert.equal(isExplicitZero('0.00'), true);
  assert.equal(originalPaidAmount({ paid_amount: '' }), null);
  assert.equal(originalPaidAmount({ ชดเชยสุทธิ: '0' }), 0);
});
test('guidance distinguishes approval, appeal, correction and deferred payout', () => {
  for (const [code, action] of [['W305', 'approval'], ['D305', 'approval'], ['D001', 'appeal'], ['D011', 'correction'], ['D012', 'appeal']]) {
    assert.equal(classifyZeroAction({ ...row, errorcode: code }), action);
  }
  assert.equal(classifyZeroAction({ ...row, maininscl: 'HERB_GB' }), 'deferred');
  assert.equal(classifyZeroAction({ ...row, has_payment: true }), 'paid');
});
test('unmatched, unknown payments, paid visits and appeal queues cannot prepare resend', () => {
  assert.equal(canPrepareZeroResend(row), true);
  for (const change of [{ matched: false }, { paid_amount: null }, { has_payment: true }, { payment_uncertain: true }, { action: 'appeal' as const }, { action: 'approval' as const }, { action: 'deferred' as const }]) {
    assert.equal(canPrepareZeroResend({ ...row, ...change }), false);
  }
});
test('TRAN_ID matching requires same HN and one distinct encounter', () => {
  const a = { tran_id: 'DEMO-T', hn: 'DEMO-H', vn: 'DEMO-V', an: '' };
  assert.deepEqual(resolveUniqueRepVisit('DEMO-H', 'DEMO-T', [a, a]), { vn: 'DEMO-V', an: '' });
  assert.equal(resolveUniqueRepVisit('OTHER-H', 'DEMO-T', [a]), null);
  assert.equal(resolveUniqueRepVisit('', 'DEMO-T', [a]), null);
  assert.equal(resolveUniqueRepVisit('DEMO-H', 'DEMO-T', [a, { ...a, vn: 'OTHER-V' }]), null);
  assert.equal(resolveUniqueRepVisit('DEMO-H', 'DEMO-T', [{ ...a, an: 'DEMO-T', vn: '' }]), null);
});

test('identifier headers cannot match substrings of transaction or insurance columns', () => {
  for (const raw of [{ TRAN_ID: 'DEMO-T', MAININSCL: 'UCS' }, { AN: '', TRAN_ID: 'DEMO-T' }]) {
    assert.equal(pickImportColumn(raw, ['AN']), '');
    assert.equal(pickImportColumn(raw, ['HN', 'VN', 'IP']), '');
  }
  assert.equal(pickImportColumn({ ' AN ': 'DEMO-A', TRAN_ID: 'DEMO-T' }, ['AN']), 'DEMO-A');
  assert.equal(pickImportColumn({ 'paid_amount (บาท)': '0.00' }, ['paid_amount']), '0.00');
});

test('legacy OP UCS transaction-as-AN is corrected without trusting stored department', () => {
  const identity = statementEncounterIdentity({ source_filename: 'STM_DEMO_OPUCS202608_02.xls', an: 'DEMO-T', department: 'IP',
    raw_data: { TRAN_ID: 'DEMO-T', HN: 'DEMO-H', วันเข้ารักษา: '07/08/2026 10:15:00' } });
  assert.equal(identity.kind, 'OP');
  assert.equal(identity.an, '');
  assert.equal(identity.tranId, 'DEMO-T');
  assert.equal(identity.serviceDatetime, '2026-08-07 10:15:00');
  assert.equal(statementEncounterIdentity({ raw_data: { TRAN_ID: 'DEMO-T' }, an: 'DEMO-T' }).kind, 'UNKNOWN');
  assert.equal(statementEncounterIdentity({ raw_data: { AN: 'DEMO-A', TRAN_ID: 'DEMO-T' } }).kind, 'IP');
});

test('OP recovery uses the service minute, permits omitted seconds, and rejects ambiguity', async () => {
  const identity = statementEncounterIdentity({ source_filename: 'STM_DEMO_OPUCS202608.xls', raw_data: { HN: 'DEMO-H', วันเข้ารักษา: '07/08/2026 10:15:00' } });
  let queries = 0;
  const connection = { async query(sql: string, values: string[]) {
    queries++;
    assert.match(sql, /FROM ovst/);
    assert.match(sql, /v\.vsttime >= \? AND v\.vsttime <= \?/);
    assert.deepEqual(values, ['DEMO-H', '2026-08-07', '10:15:00', '10:15:59']);
    return [[{ visit_code: 'DEMO-V', hn: 'DEMO-H' }]];
  } };
  assert.deepEqual(await findStatementEncounter(connection, identity), { kind: 'OP', visit_code: 'DEMO-V', hn: 'DEMO-H' });
  assert.equal(queries, 1);
  assert.equal(await findStatementEncounter({ async query() { return [[{ visit_code: 'DEMO-V1', hn: 'DEMO-H' }, { visit_code: 'DEMO-V2', hn: 'DEMO-H' }]]; } }, identity), null);
  assert.equal(uniqueHisEncounter('DEMO-H', 'UNKNOWN', [{ kind: 'OP', visit_code: 'DEMO-V', hn: 'DEMO-H' }, { kind: 'IP', visit_code: 'DEMO-A', hn: 'DEMO-H' }]), null);
  assert.equal(uniqueHisEncounter('OTHER-H', 'OP', [{ kind: 'OP', visit_code: 'DEMO-V', hn: 'DEMO-H' }]), null);
});
test('rejected FDH statuses are never treated as passed or settled', () => {
  const lifecycle = (fdh_status_message: string) => computeZeroLifecycle({ last_fdh_sent_at: '2026-01-02 09:00:00', fdh_sent_today: true, fdh_status_message });
  for (const status of ['ไม่ผ่าน', 'ไม่ผ่าน - ข้อมูลไม่ครบ', 'ประมวลผลไม่ผ่าน', 'ไม่อนุมัติ', 'ไม่ได้รับการอนุมัติ', 'ส่งไม่สำเร็จ', 'failed to pass validation', 'unsuccessful', 'Rejected', 'not passed']) {
    assert.equal(isFdhStatusPassed(status), false, status);
    assert.equal(lifecycle(status), 'action_required', status);
  }
  for (const status of ['ผ่าน', 'ผ่าน - ส่งใหม่', 'ประมวลผลผ่าน', 'อนุมัติ', 'โอนเงินแล้ว', 'success', 'passed', 'settled']) {
    assert.equal(isFdhStatusPassed(status), true, status);
    assert.equal(lifecycle(status), 'resolved', status);
  }
  for (const status of ['รับข้อมูลรอประมวลผล', 'รออนุมัติ', 'รอการโอนเงิน', 'unsettled', 'ไม่ผ่าน - เคยส่งแล้ว (รับข้อมูลรอประมวลผล)', 'ไม่ผ่าน - เคยส่งแล้ว (ประมวลผลผ่าน)']) {
    assert.equal(isFdhStatusPassed(status), false, status);
    assert.equal(lifecycle(status), 'pending', status);
  }
  assert.equal(isFdhStatusPassed(null), false);
  assert.equal(computeZeroLifecycle({ has_payment: true, fdh_status_message: 'ไม่ผ่าน' }), 'resolved');
});
test('a duplicate answer from FDH is not waiting for a result', () => {
  const sent = { last_fdh_sent_at: '2026-01-02 09:00:00', fdh_sent_today: false };
  assert.equal(computeZeroLifecycle({ ...sent, fdh_status_message: 'Duplicate data visit already exists' }), 'duplicate');
  assert.equal(computeZeroLifecycle({ ...sent, fdh_status_message: 'Duplicate data visit already exists', has_payment: true }), 'resolved');
  assert.equal(computeZeroLifecycle({ ...sent, fdh_status_message: 'forbidden api' }), 'action_required');
  assert.equal(computeZeroLifecycle({ ...sent, fdh_status_message: 'ยังไม่พบข้อมูลใน FDH' }), 'action_required');
  assert.equal(computeZeroLifecycle({ ...sent, fdh_sent_today: true, fdh_status_message: 'ยังไม่พบข้อมูลใน FDH' }), 'pending');
  assert.equal(computeZeroLifecycle({ ...sent, fdh_status_message: 'ตัดรอบการเบิกจ่าย' }), 'pending');
});
test('Thai fiscal year starts on 1 October', () => {
  assert.equal(thaiFiscalYear('2026-09-30'), 2569);
  assert.equal(thaiFiscalYear('2026-10-01'), 2570);
  assert.equal(thaiFiscalYear(''), null);
});
test('the same claimed item in several REP files is counted once, from the newest file', () => {
  const item = (id: number, batch_id: number, tran_id: string, code: string) => ({ id: `raw-${id}`, batch_id, tran_id, raw_data: { ' รหัสเบิก ': code } });
  const rows = latestSheetZeroRows([item(1, 1, 'T1', 'A'), item(2, 2, 'T1', 'A'), item(3, 2, 'T1', 'B'), item(4, 2, 'T2', 'C'), item(5, 2, 'T2', 'C'),
    item(6, 1, '', 'A'), item(7, 2, '', 'A'), item(8, 1, 'T3', ''), item(9, 2, 'T3', '')]);
  assert.deepEqual(rows.map(r => r.id), ['raw-9', 'raw-8', 'raw-7', 'raw-6', 'raw-5', 'raw-4', 'raw-3', 'raw-2']);
  assert.deepEqual(rows.find(r => r.id === 'raw-2')?.older_ids, ['raw-1']);
});
test('one filter decides what is listed, exported and fixed in bulk', () => {
  const make = (id: string, change: Partial<StmZeroRow>) => ({ ...row, id, hn: '', vn: id, an: '', tran_id: '', source_filename: '', statement_no: '', ...change }) as StmZeroRow;
  const rows = [
    make('a', { lifecycle_status: 'action_required', raw_data: { กองทุน: 'WALKIN_TEST' } }),
    make('b', { lifecycle_status: 'duplicate', last_fdh_sent_at: '2026-01-02' }),
    make('c', { lifecycle_status: 'resolved', paid_amount: 70, last_fdh_sent_at: '2026-01-02' }),
    make('d', { lifecycle_status: 'action_required', paid_amount: null, matched: false }),
  ];
  const ids = (filters: Parameters<typeof filterZeroRows>[1]) => filterZeroRows(rows, filters).map(r => r.id).join('');
  assert.equal(ids({}), 'abcd');
  assert.equal(ids({ payment: 'zero' }), 'ab');
  assert.equal(ids({ payment: 'zero', lifecycle: 'action_required' }), 'a');
  assert.equal(ids({ payment: 'all', lifecycle: 'all', fdhStatus: 'all' }), 'abcd');
  assert.equal(ids({ fdhStatus: 'unsent' }), 'ad');
  assert.equal(ids({ match: 'unmatched' }), 'd');
  assert.equal(ids({ search: 'walkin' }), 'a');
  assert.deepEqual(rows.map(zeroPaymentOf), ['zero', 'zero', 'paid', 'unknown']);
  assert.equal(sheetZeroItem(rows[0].raw_data).fund, 'WALKIN_TEST');
});
