import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateHerbalMedicationMatch, getHerbalPreSubmitIssue } from '../src/utils/herbalMedicationRules.js';

test('accepts herbal medicines that match a normalized diagnosis code', () => {
  const result = evaluateHerbalMedicationMatch(['M17.9, U57'], 'ครีมไพล, เถาวัลย์เปรียง');

  assert.equal(result.status, 'valid');
  assert.deepEqual(result.wrongMedicines, []);
  assert.ok(result.matchedSymptoms.includes('ปวดกล้ามเนื้อและปวดข้อ'));
});

test('rejects a known herbal medicine when it does not match the visit diagnosis', () => {
  const result = evaluateHerbalMedicationMatch(['J00'], 'ครีมไพล');

  assert.equal(result.status, 'invalid');
  assert.deepEqual(result.wrongMedicines, ['ครีมไพล']);
  assert.match(result.reasons.join(' '), /ยาไม่สัมพันธ์กับโรค/);
  assert.deepEqual(result.medicineRecommendations, [{
    medicine: 'ครีมไพล',
    indications: [{
      symptom: 'ปวดกล้ามเนื้อและปวดข้อ',
      diagnosisCodes: ['M179', 'M549', 'U57'],
    }],
  }]);
});

test('accepts one medicine that is configured for more than one symptom group', () => {
  const result = evaluateHerbalMedicationMatch(['G47.0'], 'น้ำมันกัญชา');

  assert.equal(result.status, 'valid');
  assert.ok(result.matchedSymptoms.includes('นอนไม่หลับ'));
});

test('allows medicines against any matching diagnosis in the visit', () => {
  const result = evaluateHerbalMedicationMatch(['J00', 'R10.1'], 'ฟ้าทะลายโจร, ขมิ้นชัน');

  assert.equal(result.status, 'valid');
  assert.deepEqual(result.wrongMedicines, []);
});

test('marks an unknown trade name for review instead of claiming it is wrong', () => {
  const result = evaluateHerbalMedicationMatch(['J00'], 'ยาสมุนไพรชื่อการค้าโรงพยาบาล');

  assert.equal(result.status, 'review');
  assert.match(result.reasons.join(' '), /ชื่อยาไม่อยู่ในตารางจับคู่/);
});

test('matches mawaeng and makham pom cough medicines with cough diagnoses', () => {
  const result = evaluateHerbalMedicationMatch(['U643'], 'มะแว้ง(Mawaeng), ยาแก้ไอมะขามป้อม');

  assert.equal(result.status, 'valid');
  assert.deepEqual(result.wrongMedicines, []);
  assert.ok(result.matchedSymptoms.includes('ไอ'));
});

test('recommends hemorrhoid diagnoses for phet sangkhat instead of constipation', () => {
  const result = evaluateHerbalMedicationMatch(['K59.0'], 'เพชรสังฆาต');

  assert.equal(result.status, 'invalid');
  assert.deepEqual(result.medicineRecommendations[0], {
    medicine: 'เพชรสังฆาต',
    indications: [{
      symptom: 'ริดสีดวงทวารหนัก',
      diagnosisCodes: ['K640', 'K641', 'K642', 'U680'],
    }],
  });
});

test('pre-submit herbal warning follows the same rules as the herbal fund page', () => {
  const issue = (diagnoses: string, herbs: string, right = 'UCS') => getHerbalPreSubmitIssue(right, [diagnoses], herbs);

  // รหัสที่ตารางรองรับต้องไม่ถูกเตือน แม้มีจุดหรือเป็นโรครอง
  assert.equal(issue('E119, K64.0', 'เพชรสังฆาต'), '');
  assert.equal(issue('B353', 'ทองพันชั่ง'), '');
  // รหัสของยาตัวอื่นใช้แทนกันไม่ได้
  assert.match(issue('J00', 'ขมิ้นชัน'), /ขมิ้นชัน.*R101/);
  const mixed = issue('J00', 'ฟ้าทะลายโจร, ขมิ้นชัน');
  assert.match(mixed, /ขมิ้นชัน/);
  assert.doesNotMatch(mixed, /ฟ้าทะลายโจร/);
  // ชื่อยาที่ไม่รู้จัก เตือนเฉพาะเมื่อไม่มีรหัสที่เกี่ยวข้อง
  assert.match(issue('E119', 'ยาชื่อการค้าทดสอบ'), /ไม่อยู่ในตารางจับคู่/);
  assert.equal(issue('U599', 'ยาชื่อการค้าทดสอบ'), '');
  // นอกสิทธิของกองทุนสมุนไพร และ visit ที่ไม่มียา
  assert.equal(issue('J00', 'ขมิ้นชัน', 'OFC'), '');
  assert.equal(issue('J00', ''), '');
  // หน้าจอตัดข้อความด้วย ": "
  assert.doesNotMatch(mixed, /: /);
});
