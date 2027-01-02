import test from 'node:test';
import assert from 'node:assert/strict';
import { codeInSql, LEGACY_SITE_CODES_11101, parseSiteCodes, resolveSiteCodes, SITE_CODE_KEYS } from './siteCodes.js';
import { buildSssCandidateSql } from './sssClaim.js';
import { buildSssIpdCandidateSql } from './sssIpdClaim.js';
import { isKidneyUnitServiceVisit } from './kidneyMonitorRules.js';
import { classifyServiceCategory } from './executiveMonitorService.js';
import { buildFdsV3PayloadFrom16Files } from './fdsV3ExportService.js';
import { thaiAgeSql } from './utils/thaiAgeSql.js';

test('the first hospital keeps its codes until it saves new ones', () => {
  assert.deepEqual(resolveSiteCodes(undefined, '11101'), LEGACY_SITE_CODES_11101);
  const changed = resolveSiteCodes({ dialysis_deps: '061, 062', dental_deps: '' }, '11101');
  assert.deepEqual(changed.dialysis_deps, ['061', '062']);
  assert.deepEqual(changed.dental_deps, LEGACY_SITE_CODES_11101.dental_deps);
});

test('another hospital never inherits codes, and nothing matches before setup', () => {
  const codes = resolveSiteCodes(undefined, '99999');
  for (const key of SITE_CODE_KEYS) assert.deepEqual(codes[key], []);
  assert.equal(codeInSql('o.pttype', codes.self_pay_pttypes), '1 = 0');
  assert.equal(isKidneyUnitServiceVisit({ mainDepartment: '060' }, codes.dialysis_deps), false);
  assert.notEqual(classifyServiceCategory('OPD', '060', null, null, null, codes), 'DIALYSIS');
  assert.equal(classifyServiceCategory('OPD', '077', null, null, null, { ...codes, dialysis_deps: ['077'] }), 'DIALYSIS');
});

test('codes are validated before they reach SQL', () => {
  assert.equal(codeInSql('o.pttype', ['10', 'F4']), "o.pttype IN ('10', 'F4')");
  assert.throws(() => codeInSql('o.pttype', ["1') OR 1=1 --"]), /ไม่ถูกต้อง/);
  assert.throws(() => parseSiteCodes({ self_pay_pttypes: "10') OR ('1" }), /คั่นด้วยจุลภาค/);
  assert.throws(() => parseSiteCodes(['10']), /ไม่ถูกต้อง/);
  assert.deepEqual(parseSiteCodes(null), {});
});

test('social security network split follows the configured codes', () => {
  assert.match(buildSssCandidateSql('OUT'), /o\.pttype IN \('32', '35'\)/);
  const other = buildSssIpdCandidateSql('OUT', codeInSql('i.pttype', ['S9']));
  assert.match(other, /i\.pttype IN \('S9'\)/);
  assert.doesNotMatch(other, /'32'/);
});

test('FDS v3 refuses to export without this hospital code', () => {
  const empty = {} as Parameters<typeof buildFdsV3PayloadFrom16Files>[0];
  assert.throws(() => buildFdsV3PayloadFrom16Files(empty, {}), /รหัสหน่วยบริการ/);
  assert.equal(buildFdsV3PayloadFrom16Files(empty, { hcode: '99999' }).hcode, '99999');
});

test('age text needs no stored function', () => {
  assert.doesNotMatch(thaiAgeSql('pt.birthday', 'o.vstdate'), /thaiage\(/i);
});
