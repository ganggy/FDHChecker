import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOpdPreAuditResult, evaluateOpdPreAudit } from './opdPreAuditRules.js';

const codes = (row: Record<string, unknown>) => evaluateOpdPreAudit(row).map((issue) => issue.code);

test('OPD audit passes a documented visit with completed lab and valid charges', () => {
  assert.deepEqual(codes({ has_provider: 1, has_clinical_note: 1, has_lab_order: 1, has_lab_result: 1 }), []);
});

test('OPD audit detects missing documentation and unfinished lab', () => {
  assert.deepEqual(codes({ has_lab_order: 1 }), ['OPD-DOC01', 'OPD-DOC02', 'OPD-LAB01']);
});

test('OPD audit detects mutually exclusive OPD service charges', () => {
  assert.ok(codes({ has_provider: 1, has_clinical_note: 1, has_55020: 1, has_55021: 1 }).includes('OPD-CHG03'));
});

test('OPD audit detects observation and OPD service fee collision', () => {
  assert.ok(codes({ has_provider: 1, has_clinical_note: 1, has_observation_charge: 1, has_55020: 1 }).includes('OPD-CHG04'));
});

test('OPD audit warns when any S diagnosis has fewer than five characters', () => {
  const findings = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    main_diag: 'S06.0',
    diagnosis_codes: 'J189,S06.0,S0999,W19',
  });

  assert.deepEqual(findings, [{
    code: 'OPD-DX01',
    message: 'รหัสวินิจฉัยกลุ่ม S ต้องมีอย่างน้อย 5 หลักหลังตัดจุด: S060',
    severity: 'warning',
  }]);
});

test('OPD audit warns when injury primary diagnosis lacks external cause (OPD-DX02 / e-Claim C-232)', () => {
  const findings = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    main_diag: 'S06.00',
    diagnosis_codes: 'S06.00',
  });

  assert.deepEqual(findings, [{
    code: 'OPD-DX02',
    message: 'รหัสวินิจฉัยหลักกลุ่มบาดเจ็บ (S0600) ต้องมีรหัสสาเหตุภายนอก (V, W, X, Y) ร่วมด้วย (e-Claim C-232)',
    severity: 'warning',
  }]);
});

test('OPD audit accepts five-character S diagnoses after removing punctuation', () => {
  assert.deepEqual(codes({
    has_provider: 1,
    has_clinical_note: 1,
    diagnosis_codes: 'S06.00, S0999, W19',
  }), []);
});

test('IPD rows are outside OPD audit scope', () => {
  assert.deepEqual(codes({ an: '6600001' }), []);
  assert.equal(buildOpdPreAuditResult({ serviceType: 'ผู้ป่วยใน' }), null);
});

test('OPD audit returns a summarized API result', () => {
  assert.deepEqual(buildOpdPreAuditResult({
    serviceType: 'ผู้ป่วยนอก',
    has_provider: 1,
    has_clinical_note: 1,
    has_lab_order: 1,
    has_lab_result: 1,
  }), {
    status: 'clear',
    findingCount: 0,
    blockingCount: 0,
    reviewCount: 0,
    findings: [],
  });

  const blocked = buildOpdPreAuditResult({ serviceType: 'OPD', has_lab_order: 1 });
  assert.equal(blocked?.status, 'blocking');
  assert.equal(blocked?.blockingCount, 1);
  assert.equal(blocked?.reviewCount, 2);
});


test('OPD audit catches secondary S/T injury lacking V/W/X/Y and blocks V/W/X/Y as PDX', () => {
  const secondaryInjury = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    main_diag: 'J00',
    diagnosis_codes: 'J00, S0180',
  });
  assert.equal(secondaryInjury.some((i) => i.code === 'OPD-DX02'), true);

  const externalAsPdx = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    main_diag: 'W1909',
    diagnosis_codes: 'W1909',
  });
  assert.equal(externalAsPdx.some((i) => i.code === 'OPD-DX03' && i.severity === 'blocking'), true);
});

test('OPD audit catches REP C-305 (OFC missing approve code), C-565 (missing drug did), and C-804 (UCS missing EP)', () => {
  const ofcMissingApprove = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'OFC',
    approve_code: '',
    missing_drug_did_count: 2,
  });
  assert.equal(ofcMissingApprove.some((i) => i.code === 'OPD-C305' && i.severity === 'blocking'), true);
  assert.equal(ofcMissingApprove.some((i) => i.code === 'OPD-C565' && i.severity === 'blocking'), true);

  const lgoNoApprove = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'LGO',
    approve_code: '',
    missing_drug_did_count: 0,
  });
  assert.equal(lgoNoApprove.some((i) => i.code === 'OPD-C305'), false);

  const ucsMissingClose = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'UCS',
    has_authen: 1,
    has_close: 0,
  });
  assert.equal(ucsMissingClose.some((i) => i.code === 'OPD-C804' && i.severity === 'warning'), true);

  const lgoMissingClose = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'LGO',
    has_close: 0,
  });
  assert.equal(lgoMissingClose.some((i) => i.code === 'OPD-C804' && i.severity === 'warning'), true);

  const lgoHasClose = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'LGO',
    has_close: 1,
  });
  assert.equal(lgoHasClose.some((i) => i.code === 'OPD-C804'), false);

  const ppOfcNoApprove = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'UCS',
    fund: 'PP_OFC',
    approve_code: '',
  });
  assert.equal(ppOfcNoApprove.some((i) => i.code === 'OPD-C305'), false);
});

test('OPD audit REP C guards have no false positives across Cash(A1), Motor(83), SSS, PP_*, LGO, CSCD, and Palliative', () => {
  // OFC with only NHSO PP/EP code still lacks KTB Approve Code -> C-305 blocking
  const ofcOnlyPp = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'OFC',
    approve_code: '',
    authen_code: 'PP123456',
    has_close: 0,
  });
  assert.equal(ofcOnlyPp.some((i) => i.code === 'OPD-C305' && i.severity === 'blocking'), true);
  assert.equal(ofcOnlyPp.some((i) => i.code === 'OPD-C804'), false);

  // OFC with empty approve_code but valid KTB code in authen_code passes C-305
  const ofcValidAuthen = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'CSCD',
    approve_code: '',
    authen_code: '84729102',
    has_close: 0,
  });
  assert.equal(ofcValidAuthen.some((i) => i.code === 'OPD-C305'), false);
  assert.equal(ofcValidAuthen.some((i) => i.code === 'OPD-C804'), false);

  // Cash (pttype 10) and Self-paid Motor (pttype 83) with hipdata_code='A1' must NEVER trigger C-305, C-804, or REP 853
  for (const row of [
    { pttype: '10', hipdata_code: 'A1', fund: 'ชำระเงินครบ' },
    { pttype: '83', hipdata_code: 'A1', fund: 'พรบ.ชำระเงินเอง' },
    { pttype: '34', hipdata_code: 'SSS', fund: 'ประกันสังคม' },
  ]) {
    const findings = evaluateOpdPreAudit({
      has_provider: 1,
      has_clinical_note: 1,
      ...row,
      approve_code: '',
      has_close: 0,
      has_authen: 1,
      thai_med_codes: '58101,58102',
    });
    assert.equal(findings.some((i) => i.code === 'OPD-C305'), false, `unexpected C-305 for ${row.fund}`);
    assert.equal(findings.some((i) => i.code === 'OPD-C804'), false, `unexpected C-804 for ${row.fund}`);
    assert.equal(findings.some((i) => i.code === 'OPD-TM01'), false, `unexpected REP 853 for ${row.fund}`);
  }

  // PP_OFC and PP_อปท. must NEVER trigger OFC C-305 or OFC/LGO REP 853
  for (const pp of [
    { pttype: '09', hipdata_code: 'UCS', fund: 'PP_OFC' },
    { pttype: '13', hipdata_code: 'UCS', fund: 'PP_อปท.' },
    { pttype: '14', hipdata_code: 'UCS', fund: 'PP_ประกันสังคมในเครือข่าย' },
  ]) {
    const findings = evaluateOpdPreAudit({
      has_provider: 1,
      has_clinical_note: 1,
      ...pp,
      approve_code: '',
      thai_med_codes: '58101,58102',
    });
    assert.equal(findings.some((i) => i.code === 'OPD-C305'), false);
    assert.equal(findings.some((i) => i.code === 'OPD-TM01'), false);
  }

  // LGO OPD requires EP close (C-804) even when isPotentialClaim=false (whole-visit claim), never C-305
  const lgoWholeVisit = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'LGO',
    fund: 'เบิกตรง อปท.',
    approve_code: '',
    isPotentialClaim: false,
    has_close: 0,
    thai_med_codes: '58101,58102',
  });
  assert.equal(lgoWholeVisit.some((i) => i.code === 'OPD-C305'), false);
  assert.equal(lgoWholeVisit.some((i) => i.code === 'OPD-C804'), true);
  assert.equal(lgoWholeVisit.some((i) => i.code === 'OPD-TM01' && i.severity === 'blocking'), true);

  // UCS Palliative with Authen ready does NOT trigger C-804
  const ucsPalliativeReady = evaluateOpdPreAudit({
    has_provider: 1,
    has_clinical_note: 1,
    hipdata_code: 'UCS',
    has_authen: 1,
    has_close: 0,
    is_special_fund: 1,
    palliative_authen_ready: 1,
  });
  assert.equal(ucsPalliativeReady.some((i) => i.code === 'OPD-C804'), false);
});
