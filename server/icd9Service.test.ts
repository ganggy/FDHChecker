import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  getIcd9Chapter, getIcd9FundTags, ICD9_CHAPTER_VIEWS, ICD9_CHAPTERS, ICD9_PRESET_VIEWS, searchIcd9,
} from './icd9Service.js';

test('ICD-9 Chapter categorization', () => {
  assert.equal(getIcd9Chapter('1341').startsWith('08-16'), true);
  assert.equal(getIcd9Chapter('4523').startsWith('42-54'), true);
  assert.equal(getIcd9Chapter('8931').startsWith('87-99'), true);
  assert.equal(getIcd9Chapter('9654').startsWith('87-99'), true);
  assert.equal(getIcd9Chapter('2309').startsWith('21-29'), true);
  assert.equal(getIcd9Chapter('9923').startsWith('87-99'), true);
  assert.equal(getIcd9Chapter('6373').startsWith('60-64'), true);
  assert.equal(getIcd9Chapter('6639').startsWith('65-71'), true);
});

test('ICD-9 Fund tags detection', () => {
  const cataract = getIcd9FundTags('1341', 'Phacoemulsification and aspiration of cataract');
  assert.ok(cataract.includes('ผ่าตัดต้อกระจก'));

  const colonoscopy = getIcd9FundTags('4523', 'Flexible fiberoptic colonoscopy');
  assert.ok(colonoscopy.includes('ส่องกล้องระบบทางเดินอาหาร'));

  const dentalClean = getIcd9FundTags('9654', 'Dental prophylaxis');
  assert.ok(dentalClean.includes('ทันตกรรม'));
  assert.ok(dentalClean.includes('ทันตกรรมหญิงตั้งครรภ์ (ANC)'));

  const fp = getIcd9FundTags('9923', 'Injection of steroid');
  assert.ok(fp.includes('วางแผนครอบครัว (FP)'));

  const knee = getIcd9FundTags('8154', 'Total knee replacement');
  assert.ok(knee.includes('ผ่าตัดข้อเข่า'));
});

const ROWS = [
  { code: '0010', name: 'Therapeutic ultrasound' },
  { code: '232', name: 'Restoration of tooth by filling' },
  { code: '4232', name: 'Local excision of esophagus' },
  { code: '4523', name: 'Flexible fiberoptic colonoscopy' },
  { code: '8931', name: 'Dental examination' },
];
const codes = (filter: Parameters<typeof searchIcd9>[1]) => searchIcd9(ROWS, filter).map((item) => item.code);

test('search accepts a code with or without the dot and matches from its start', () => {
  assert.deepEqual(codes({ query: '45.23' }), ['4523']);
  assert.deepEqual(codes({ query: '23.2' }), ['232']);
  assert.deepEqual(codes({ query: '' }).length, ROWS.length);
});

test('search by name needs every word, and Thai text does not match everything', () => {
  assert.deepEqual(codes({ query: 'COLONOSCOPY flexible' }), ['4523']);
  assert.deepEqual(codes({ query: 'ต้อกระจก' }), []);
});

test('chapter and fund filters use the ids sent by the page', () => {
  assert.deepEqual(codes({ chapterId: 9 }), ['4232', '4523']);
  assert.deepEqual(codes({ fundId: 'dental' }), ['232', '8931']);
  assert.deepEqual(codes({ fundId: 'anc_dental' }), ['8931']);
  assert.equal(searchIcd9(ROWS, { query: '0010' })[0].chapter, null);
});

test('the page and the API agree on field and fund names', () => {
  const page = readFileSync(new URL('../src/pages/Icd9LookupPage.tsx', import.meta.url), 'utf8');
  const routes = readFileSync(new URL('./routes/icd9Routes.ts', import.meta.url), 'utf8');
  assert.match(page, /data\.results/);
  assert.equal((routes.match(/results:/g) ?? []).length, 2);
  assert.deepEqual(Object.keys(ICD9_CHAPTER_VIEWS[0]), ['id', 'codeRange', 'title', 'thaiTitle']);
  assert.equal(ICD9_CHAPTER_VIEWS.length, 16);
  for (const preset of ICD9_PRESET_VIEWS) assert.ok(page.includes(`<option value="${preset.fund}">`), preset.fund);
});
