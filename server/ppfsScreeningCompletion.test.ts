import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPpfsScreeningCompletion,
  isPpfsCompletionFundType,
  pickSyphilisAdpCode,
  type PpfsScreeningCompletionSnapshot,
} from './ppfsScreeningCompletion.js';

const baseSnapshot = (
  overrides: Partial<PpfsScreeningCompletionSnapshot> & Pick<PpfsScreeningCompletionSnapshot, 'fundType'>,
): PpfsScreeningCompletionSnapshot => ({
  vn: '691130000001',
  hn: '000000001',
  serviceDate: '2026-11-30',
  sex: '2',
  age: 20,
  ageMonths: 240,
  hasDiag: false,
  hasAdp: false,
  catalogItems: [],
  ...overrides,
});

test('recognizes supported PPFS completion fund types only', () => {
  assert.equal(isPpfsCompletionFundType('anemia_screening'), true);
  assert.equal(isPpfsCompletionFundType('syphilis_screening_male'), true);
  assert.equal(isPpfsCompletionFundType('iron_supplement'), true);
  assert.equal(isPpfsCompletionFundType('ferrokid_child'), true);
  assert.equal(isPpfsCompletionFundType('fpg_screening'), false);
  assert.equal(isPpfsCompletionFundType('unknown'), false);
});

test('anemia_screening allows completion across valid age+lab bands and enforces CBC vs Hb/Hct', () => {
  const cbcCatalog = [
    { icode: '3010875', name: '13001 คัดกรองโลหิตจาง', adpCode: '13001', unitprice: 65, income: '22', usageCount: 102 },
  ];

  const band13to24 = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      sex: '2',
      age: 18,
      ageMonths: 216,
      isPregnant: false,
      hasAnemiaCbc: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(band13to24.canComplete, true);
  assert.equal(band13to24.ready, false);
  assert.deepEqual(band13to24.missing, ['Diagnosis Z138', 'ADP 13001']);
  assert.equal(band13to24.targetDiagCode, 'Z138');
  assert.deepEqual(band13to24.existingDiagCodes, ['Z138']);

  const male13to24 = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      sex: '1',
      age: 18,
      ageMonths: 216,
      hasAnemiaCbc: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(male13to24.canComplete, false);
  assert.equal(male13to24.sexEligible, false);
  assert.ok(male13to24.blockers.some((b) => b.includes('เฉพาะเพศหญิง')));

  const pregnant13to24 = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      sex: '2',
      age: 20,
      ageMonths: 240,
      isPregnant: true,
      hasAnemiaCbc: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(pregnant13to24.canComplete, false);
  assert.ok(pregnant13to24.blockers.some((b) => b.includes('หญิงตั้งครรภ์')));

  const wrongLab13to24 = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      age: 18,
      ageMonths: 216,
      hasAnemiaCbc: false,
      hasAnemiaHbHct: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(wrongLab13to24.canComplete, false);
  assert.ok(wrongLab13to24.blockers.some((b) => b.includes('Lab CBC')));

  const infant6to12m = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      age: 0,
      ageMonths: 9,
      hasAnemiaHbHct: true,
      hasDiag: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(infant6to12m.canComplete, true);
  assert.deepEqual(infant6to12m.missing, ['ADP 13001']);

  const child3to6y = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      sex: '1',
      age: 4,
      ageMonths: 50,
      hasAnemiaHbHct: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(child3to6y.canComplete, true);
  assert.equal(child3to6y.targetDiagCode, 'Z130');
  assert.deepEqual(child3to6y.missing, ['Diagnosis Z130', 'ADP 13001']);

  const priorFy = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      age: 4,
      ageMonths: 50,
      hasAnemiaHbHct: true,
      priorFiscalYearAdp: { vn: '6910050009', vstdate: '2026-10-05' },
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(priorFy.canComplete, false);
  assert.ok(priorFy.blockers.some((b) => b.includes('1 ครั้ง/ปีงบประมาณ') && b.includes('6910050009')));

  const readyVisit = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'anemia_screening',
      age: 4,
      ageMonths: 50,
      hasAnemiaHbHct: true,
      hasDiag: true,
      hasAdp: true,
      catalogItems: cbcCatalog,
    }),
  );
  assert.equal(readyVisit.ready, true);
  assert.equal(readyVisit.canComplete, false);
});

test('syphilis_screening_male selects 36003/36006 from lab names and guards sex + real lab', () => {
  const syphCatalog = [
    { icode: '3001137', name: 'TPHA   36006', adpCode: '36006', unitprice: 100, income: '05', usageCount: 303 },
    { icode: '3001144', name: 'VDRL(RPR) 36003', adpCode: '36003', unitprice: 50, income: '05', usageCount: 14 },
  ];

  assert.equal(pickSyphilisAdpCode('Treponema Pallidum Antibody', undefined, syphCatalog), '36006');
  assert.equal(pickSyphilisAdpCode('RPR Titer', undefined, syphCatalog), '36003');

  const maleTpha = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'syphilis_screening_male',
      sex: '1',
      age: 29,
      hasSyphilisLabResult: true,
      syphilisLabNames: 'Treponema Pallidum Antibody',
      catalogItems: syphCatalog,
    }),
  );
  assert.equal(maleTpha.canComplete, true);
  assert.equal(maleTpha.requiresDiag, false);
  assert.equal(maleTpha.targetAdpCode, '36006');
  assert.equal(maleTpha.selectedCatalogItem?.icode, '3001137');

  const maleRpr = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'syphilis_screening_male',
      sex: '1',
      age: 29,
      hasSyphilisLabResult: true,
      syphilisLabNames: 'RPR Titer',
      catalogItems: syphCatalog,
    }),
  );
  assert.equal(maleRpr.canComplete, true);
  assert.equal(maleRpr.targetAdpCode, '36003');
  assert.equal(maleRpr.selectedCatalogItem?.icode, '3001144');

  const femaleBlocked = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'syphilis_screening_male',
      sex: '2',
      hasSyphilisLabResult: true,
      syphilisLabNames: 'RPR Titer',
      catalogItems: syphCatalog,
    }),
  );
  assert.equal(femaleBlocked.canComplete, false);
  assert.ok(femaleBlocked.blockers.some((b) => b.includes('เพศชาย')));

  const noLabBlocked = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'syphilis_screening_male',
      sex: '1',
      hasSyphilisLabResult: false,
      catalogItems: syphCatalog,
    }),
  );
  assert.equal(noLabBlocked.canComplete, false);
  assert.ok(noLabBlocked.blockers.some((b) => b.includes('Lab ซิฟิลิส')));

  const readyMale = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'syphilis_screening_male',
      sex: '1',
      hasSyphilisLabResult: true,
      hasDiag: true,
      hasAdp: true,
      catalogItems: syphCatalog,
    }),
  );
  assert.equal(readyMale.ready, true);
  assert.equal(readyMale.canComplete, false);
});

test('iron_supplement completes Z130 and ADP 14001 only for female 13-45 with iron drug', () => {
  const ironCatalog = [
    { icode: '3010876', name: '14001 เสริมธาตุเหล็ก', adpCode: '14001', unitprice: 80, income: '22', usageCount: 162 },
  ];

  const valid = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'iron_supplement',
      sex: '2',
      age: 22,
      hasIronMed: true,
      catalogItems: ironCatalog,
    }),
  );
  assert.equal(valid.canComplete, true);
  assert.deepEqual(valid.missing, ['Diagnosis Z130', 'ADP 14001']);
  assert.equal(valid.targetDiagCode, 'Z130');
  assert.equal(valid.targetAdpCode, '14001');

  const maleBlocked = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'iron_supplement',
      sex: '1',
      age: 22,
      hasIronMed: true,
      catalogItems: ironCatalog,
    }),
  );
  assert.equal(maleBlocked.canComplete, false);
  assert.ok(maleBlocked.blockers.some((b) => b.includes('หญิง อายุ 13-45 ปี')));

  const noMedBlocked = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'iron_supplement',
      sex: '2',
      age: 22,
      hasIronMed: false,
      catalogItems: ironCatalog,
    }),
  );
  assert.equal(noMedBlocked.canComplete, false);
  assert.ok(noMedBlocked.blockers.some((b) => b.includes('ยาเสริมธาตุเหล็ก')));

  const ready = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'iron_supplement',
      sex: '2',
      age: 22,
      hasIronMed: true,
      hasDiag: true,
      hasAdp: true,
      catalogItems: ironCatalog,
    }),
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.canComplete, false);
});

test('ferrokid_child completes Diagnosis Z130 for child 6-12 months with Ferrokid drug', () => {
  const valid = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'ferrokid_child',
      sex: '1',
      age: 0,
      ageMonths: 8,
      hasFerrokidMed: true,
      hasAdp: true,
    }),
  );
  assert.equal(valid.canComplete, true);
  assert.equal(valid.requiresDiag, true);
  assert.equal(valid.requiresAdp, false);
  assert.deepEqual(valid.missing, ['Diagnosis Z130']);

  const wrongAge = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'ferrokid_child',
      age: 2,
      ageMonths: 24,
      hasFerrokidMed: true,
      hasAdp: true,
    }),
  );
  assert.equal(wrongAge.canComplete, false);
  assert.ok(wrongAge.blockers.some((b) => b.includes('6-12 เดือน')));

  const noMed = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'ferrokid_child',
      age: 0,
      ageMonths: 8,
      hasFerrokidMed: false,
      hasAdp: true,
    }),
  );
  assert.equal(noMed.canComplete, false);
  assert.ok(noMed.blockers.some((b) => b.includes('Ferrokid')));

  const ready = assessPpfsScreeningCompletion(
    baseSnapshot({
      fundType: 'ferrokid_child',
      age: 0,
      ageMonths: 8,
      hasFerrokidMed: true,
      hasDiag: true,
      hasAdp: true,
    }),
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.canComplete, false);
});
