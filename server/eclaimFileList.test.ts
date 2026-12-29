import assert from 'node:assert/strict';
import test from 'node:test';
import { describeFailedEclaimPages, mergeEclaimFiles, orderEclaimDownloads, summarizeEclaimFiles } from '../src/utils/eclaimFileList.js';

const rep = (extra: Record<string, unknown> = {}) => ({
  filename: 'eclaim_99999_OP_25690105_101010101.xls', detectedType: 'REP', period: '202601', ...extra,
});

test('the same file found again in another period is listed once', () => {
  const first = mergeEclaimFiles([], [rep()], ['202601', '202602']);
  const second = mergeEclaimFiles(first.files, [rep()], ['202601', '202602']);
  assert.equal(second.files.length, 1);
  assert.deepEqual(second.changedIndexes, []);
});

test('an entry without a link is replaced in place by the one that can be downloaded', () => {
  const stm = { filename: '99999_OPUCS202601_01.xls', detectedType: 'STM', period: '202601', downloadHref: 'https://example.test/a' };
  const first = mergeEclaimFiles([], [rep(), stm], ['202601']);
  const second = mergeEclaimFiles(first.files, [rep({ downloadOnclick: 'dl(1)' })], ['202601']);
  assert.equal(second.files.length, 2);
  assert.equal(second.files[0].downloadOnclick, 'dl(1)');
  assert.deepEqual(second.changedIndexes, [0]);
  assert.equal(first.files[0].downloadOnclick, undefined);
});

test('files outside the chosen months are left out only when several months are chosen', () => {
  const old = rep({ period: '202412' });
  assert.equal(mergeEclaimFiles([], [old], ['202601', '202602']).files.length, 0);
  assert.equal(mergeEclaimFiles([], [old], ['202601']).files.length, 1);
});

test('the summary counts only files that still need downloading', () => {
  assert.deepEqual(
    summarizeEclaimFiles([rep(), rep({ alreadyImported: true }), { detectedType: 'STM' }]),
    { newCount: 2, existingCount: 1, newByType: { REP: 1, STM: 1, INV: 0 } },
  );
});

test('files from the old Statement pages download before REP, the rest keep their order', () => {
  const at = (name: string, page: string) => ({ file: { filename: name, sourcePage: `https://example.test/${page}` } });
  const ordered = orderEclaimDownloads([
    at('rep-1', 'Client/service/download-validated'), at('ucs', 'ucs/statementUCSAction.do'),
    at('finance', 'finance_report/FinanceReportMainWebAction.do'), at('nch', 'nch/StatementReportWebAction.do'),
  ]);
  assert.deepEqual(ordered.map((item) => item.file.filename), ['ucs', 'nch', 'rep-1', 'finance']);
});

test('pages that could not be opened are reported once each', () => {
  assert.deepEqual(describeFailedEclaimPages(new Map([['A', ['202601', '202512']], ['B', ['1', '2', '3', '4']]])), [
    'เปิดหน้า A ไม่ได้ งวด 202601, 202512 รายชื่ออาจไม่ครบ', 'เปิดหน้า B ไม่ได้ 4 งวด รายชื่ออาจไม่ครบ',
  ]);
});
