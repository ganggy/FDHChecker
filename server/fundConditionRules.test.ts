import assert from 'node:assert/strict';
import test from 'node:test';
import { getFundMissingConditions } from './fundErrorReport.js';
import { TTM_OPERATION_REGEX, buildAncLab1CompleteSql, buildAncLab2CompleteSql, ANC_LAB_2_REGEX } from './repositories/clinicalRules.js';
import { FUND_DEFINITIONS } from '../src/config/fundDefinitions.js';

const matches = (kind: keyof typeof TTM_OPERATION_REGEX, code: string) => new RegExp(TTM_OPERATION_REGEX[kind]).test(code);
const definition = (id: string) => FUND_DEFINITIONS.find((fund) => fund.id === id)!;

const lab1 = {
  sex: '2', has_anc_diag: 'Y', has_anc_lab1: 'Y', anc_lab1_abo: 'Y', anc_lab1_rh: 'Y',
  anc_lab1_hbsag: 'Y', anc_lab1_syphilis: 'Y', anc_lab1_hiv: 'Y',
};

test('ANC lab 1 accepts CBC and/or DCIP but not neither', () => {
  assert.deepEqual(getFundMissingConditions('anc_lab_1', { ...lab1, anc_lab1_cbc: 'Y' }), []);
  assert.deepEqual(getFundMissingConditions('anc_lab_1', { ...lab1, anc_lab1_dcip: 'Y' }), []);
  assert.deepEqual(getFundMissingConditions('anc_lab_1', lab1), ['CBC และ/หรือ DCIP']);
  assert.match(buildAncLab1CompleteSql('o'), /^\s*\([\s\S]*\sOR\s[\s\S]*\)\s*AND/);
});

test('ANC lab 2 requires only syphilis and HIV', () => {
  const row = { sex: '2', has_anc_diag: 'Y', has_anc_lab2: 'Y', anc_lab2_hiv: 'Y', anc_lab2_syphilis: 'Y' };
  assert.deepEqual(getFundMissingConditions('anc_lab_2', row), []);
  assert.deepEqual(getFundMissingConditions('anc_lab_2', { ...row, anc_lab2_hiv: 'N' }), ['Anti-HIV ANC 2']);
  assert.equal(buildAncLab2CompleteSql('o').includes(ANC_LAB_2_REGEX.cbc), false);
});

test('ANC lab 1 and lab 2 codes are never suggested together and are flagged when both exist', () => {
  const labs = { ...lab1, anc_lab1_cbc: 'Y', anc_lab2_hiv: 'Y', anc_lab2_syphilis: 'Y' };
  assert.deepEqual(getFundMissingConditions('anc_lab_2', { ...labs, has_anc_lab2: 'N' }), []);
  assert.deepEqual(getFundMissingConditions('anc_lab_1', { ...labs, has_anc_lab1: 'N', has_anc_lab2: 'Y' }), []);
  assert.deepEqual(getFundMissingConditions('anc_lab_2', { ...labs, has_anc_lab1: 'N', has_anc_lab2: 'N' }), ['ADP 30013']);
  // ตรวจครบชุด Lab 1 แต่ยังไม่ลงรหัสใด: แนะนำเฉพาะ 30012
  const uncoded = { ...labs, anc_lab1_complete: 'Y', has_anc_lab1: 'N', has_anc_lab2: 'N' };
  assert.deepEqual(getFundMissingConditions('anc_lab_1', uncoded), ['ADP 30012']);
  assert.deepEqual(getFundMissingConditions('anc_lab_2', uncoded), []);
  for (const fund of ['anc_lab_1', 'anc_lab_2']) {
    assert.match(getFundMissingConditions(fund, { ...labs, has_anc_lab2: 'Y' }).join(), /590/);
  }
});

test('Thai medicine operations use the HOSxP 900-77/900-78 codes and stay separate', () => {
  assert.ok(matches('massage', '9007811'));
  assert.ok(matches('compress', '9007820'));
  assert.ok(matches('steam', '9007800'));
  for (const code of ['9007712', '9007713', '9007714', '9007716', '9007730']) assert.ok(matches('postnatal', code));
  for (const code of ['8737811', '8737835', '9007820', '9007902']) assert.equal(matches('massage', code), false);
  assert.equal(matches('compress', '9007821'), false);
  for (const code of ['9007700', '9007760']) assert.equal(matches('postnatal', code), false);
});

test('Fit test needs the claim ADP 90005 as well as a result', () => {
  assert.deepEqual(getFundMissingConditions('fecal_fit_test', { age: 60, has_fit_test: 'Y', has_fit_adp: 'Y' }), []);
  assert.deepEqual(getFundMissingConditions('fecal_fit_test', { age: 60, has_fit_test: 'Y', has_fit_adp: 'N' }), ['ADP 90005']);
});

test('displayed channels and rates match the FY2569 guide', () => {
  assert.equal(definition('iron_supplement').claimChannel, 'e-Claim');
  assert.equal(definition('fecal_fit_test').claimChannel, 'e-Claim');
  assert.match(definition('anemia_screening').claimChannel!, /e-Claim.*KTB/);
  assert.ok(definition('fpg_screening').conditions!.some((text) => text.includes('40 บาท')));
  assert.ok(definition('mental_health_counselling').conditions!.some((text) => text.includes('153 บาท')));
  assert.equal(definition('foot_screening').conditions!.some((text) => text.includes('1B0110')), false);
});
