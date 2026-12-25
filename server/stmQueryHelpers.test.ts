import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isRegionalSummaryStmFile,
  parsePeriodDateFromFilename,
  stmDerivedDateSql,
  stmEffectiveDateSql,
  stmExcludeRegionalSummarySql,
} from './utils/stmQueryHelpers.js';

test('isRegionalSummaryStmFile detects regional summary prefix and multi-hospital headers', () => {
  assert.equal(
    isRegionalSummaryStmFile('รายงานการจ่ายเงิน IP งวด STM 6810_IP_R08.xlsx'),
    true
  );
  assert.equal(
    isRegionalSummaryStmFile('other_summary.xlsx', ['ลำดับ', 'เขต', 'จังหวัด', 'รหัส', 'HNAME']),
    true
  );
  assert.equal(
    isRegionalSummaryStmFile('other_summary.xlsx', ['เขต', 'จังหวัด', 'HNAME', 'HN', 'VN']),
    false
  );
  assert.equal(
    isRegionalSummaryStmFile('STM_11101_IPUCS256710_01.XLS', ['REP', 'HN', 'AN', 'วันเข้ารักษา']),
    false
  );
});

test('parsePeriodDateFromFilename extracts CE month-start date from BE and CE YYYYMM periods', () => {
  assert.equal(
    parsePeriodDateFromFilename('STM_11101_IPUCS256710_01.XLS'),
    '2024-10-01 00:00:00'
  );
  assert.equal(
    parsePeriodDateFromFilename('STM_11101_IP202512_01.xls'),
    '2025-12-01 00:00:00'
  );
  assert.equal(parsePeriodDateFromFilename('unknown_file.xlsx'), null);
});

test('stmExcludeRegionalSummarySql formats predicate with and without table alias', () => {
  assert.equal(
    stmExcludeRegionalSummarySql(),
    "COALESCE(filename, '') NOT LIKE 'รายงานการจ่ายเงิน%'"
  );
  assert.equal(
    stmExcludeRegionalSummarySql('s'),
    "COALESCE(s.filename, '') NOT LIKE 'รายงานการจ่ายเงิน%'"
  );
});

test('stmDerivedDateSql and stmEffectiveDateSql preserve qualification and fallback order', () => {
  const derivedNoAlias = stmDerivedDateSql();
  assert.ok(derivedNoAlias.startsWith('COALESCE(senddate,'));
  assert.ok(!derivedNoAlias.includes('service_datetime'));
  assert.ok(!derivedNoAlias.includes('created_at'));

  const effectiveWithAlias = stmEffectiveDateSql('s');
  assert.ok(effectiveWithAlias.startsWith('COALESCE(s.service_datetime, COALESCE(s.senddate,'));
  assert.ok(effectiveWithAlias.includes('s.raw_data'));
  assert.ok(effectiveWithAlias.includes('s.filename'));
  assert.ok(effectiveWithAlias.endsWith('s.created_at)'));
});
