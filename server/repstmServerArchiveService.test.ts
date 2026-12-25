import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  buildRepstmArchiveZipBuffer,
  classifyArchiveFileType,
  formatThaiYearMonth,
  listRepstmArchiveFiles,
  parseArchiveFilenameMeta,
  resolveSafeArchiveFilePath,
} from './repstmServerArchiveService.js';

test('classifies REP/STM/INV filenames and scheme/patient metadata accurately', () => {
  assert.equal(classifyArchiveFileType('REP', 'eclaim_11101_OP_25680302_172035199.xls'), 'REP');
  assert.equal(classifyArchiveFileType('STM', 'STM_11101_IPUCS256803_01.xls'), 'STM');
  assert.equal(classifyArchiveFileType('', 'INV_11101_256910.xlsx'), 'INV');

  assert.deepEqual(parseArchiveFilenameMeta('eclaim_11101_OP_25680302_172035199.xls'), {
    schemeCode: 'UCS',
    schemeLabel: 'บัตรทอง (UCS)',
    patientType: 'OPD',
  });
  assert.deepEqual(parseArchiveFilenameMeta('eclaim_11101_IPLGO_25680306_102218266.xls'), {
    schemeCode: 'LGO',
    schemeLabel: 'อปท. (LGO)',
    patientType: 'IPD',
  });
  assert.deepEqual(parseArchiveFilenameMeta('eclaim_11101_OPCS_25680328_100317343.xls'), {
    schemeCode: 'OFC',
    schemeLabel: 'ข้าราชการ (OFC)',
    patientType: 'OPD',
  });
  assert.deepEqual(parseArchiveFilenameMeta('STM_11101_IPUCS256803_01.xls'), {
    schemeCode: 'UCS',
    schemeLabel: 'บัตรทอง (UCS)',
    patientType: 'IPD',
  });

  assert.deepEqual(formatThaiYearMonth('202612'), { monthLabel: 'ธ.ค. 2569', fiscalYear: 2570 });
  assert.deepEqual(formatThaiYearMonth('202609'), { monthLabel: 'ก.ย. 2569', fiscalYear: 2569 });
});

test('blocks path traversal attempts in resolveSafeArchiveFilePath', () => {
  const root = path.resolve(os.tmpdir(), 'fdh-archive-root');
  assert.throws(() => resolveSafeArchiveFilePath(root, '../secret.txt'));
  assert.throws(() => resolveSafeArchiveFilePath(root, '202612/../../etc/passwd'));
  assert.throws(() => resolveSafeArchiveFilePath(root, ''));
  const ok = resolveSafeArchiveFilePath(root, '202612/REP/eclaim_11101_OP_25691201.xls');
  assert.ok(ok.startsWith(root + path.sep));
});

test('lists archive files grouped by month, applies filters, and builds ZIP archive', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'repstm-archive-test-'));
  try {
    await fs.mkdir(path.join(tmpDir, '202611', 'REP'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, '202612', 'STM'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, '202612', 'INV'), { recursive: true });

    await fs.writeFile(path.join(tmpDir, '202611', 'REP', 'eclaim_11101_OP_25691115_1000.xls'), 'rep-content');
    await fs.writeFile(path.join(tmpDir, '202612', 'STM', 'STM_11101_IPUCS256912_01.xls'), 'stm-content-123');
    await fs.writeFile(path.join(tmpDir, '202612', 'INV', 'INV_11101_256912_01.xlsx'), 'inv-content');

    const imported = new Set(['stm_11101_ipucs256912_01.xls']);
    const result = await listRepstmArchiveFiles(tmpDir, {}, imported);

    assert.equal(result.summary.totalFiles, 3);
    assert.equal(result.summary.repCount, 1);
    assert.equal(result.summary.stmCount, 1);
    assert.equal(result.summary.invCount, 1);
    assert.equal(result.summary.importedCount, 1);
    assert.equal(result.months.length, 2);
    assert.equal(result.months[0].yearMonth, '202612');
    assert.equal(result.months[1].yearMonth, '202611');

    const filtered = await listRepstmArchiveFiles(tmpDir, { yearMonth: '202612', fileType: 'STM' }, imported);
    assert.equal(filtered.files.length, 1);
    assert.equal(filtered.files[0].importStatus, 'imported');
    assert.equal(filtered.files[0].patientType, 'IPD');

    const zipped = await buildRepstmArchiveZipBuffer(tmpDir, [
      '202611/REP/eclaim_11101_OP_25691115_1000.xls',
      '202612/STM/STM_11101_IPUCS256912_01.xls',
    ]);
    assert.equal(zipped.fileCount, 2);
    const parsedZip = new AdmZip(zipped.buffer);
    const names = parsedZip.getEntries().map((e) => e.entryName).sort();
    assert.deepEqual(names, [
      '202611/REP/eclaim_11101_OP_25691115_1000.xls',
      '202612/STM/STM_11101_IPUCS256912_01.xls',
    ]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
