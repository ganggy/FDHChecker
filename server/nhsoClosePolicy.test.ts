import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertNhsoCloseEnvironment,
  evaluateNhsoCloseVisit,
  hosxpDateTimeToMillis,
  isNhsoAuthRejection,
  isNhsoCloseUnknown,
  validateNhsoCloseBaseUrl,
} from './nhsoClosePolicy.js';

const now = new Date('2026-12-25T01:00:00+07:00');
const visit = {
  cid: '1234567890121', an: '', ovstost: '99', cur_dep: '010', visit_outcome: 'ตรวจแล้ว',
  hipdata_code: 'UCS', pttype: '89', pttype_name: 'บัตรทอง', service_date: '2026-12-25', income: 100,
  nhso_status: '', close_code: '',
};
const check = (patch: Record<string, unknown>) => evaluateNhsoCloseVisit({ ...visit, ...patch }, now);

test('visit ที่ตรวจแล้วหรือกลับบ้านพร้อมปิดสิทธิ', () => {
  assert.equal(check({}).state, 'ready');
  assert.equal(check({ ovstost: '999', visit_outcome: 'กลับบ้าน' }).state, 'ready');
  assert.equal(check({ ovstost: '62', visit_outcome: 'ตรวจรักษาที่แผนก', cur_dep: '999' }).state, 'ready');
  assert.equal(check({ nhso_status: 'E' }).state, 'ready');
});

test('รายการที่มี EP หรือปิดแล้วจากระบบอื่นไม่ถูกส่งซ้ำ', () => {
  assert.equal(check({ nhso_status: 'Y' }).state, 'closed');
  assert.equal(check({ close_code: 'EP000000001' }).state, 'closed');
  assert.equal(check({ close_code: 'PP000000001' }).state, 'ready');
});

test('ระบุเหตุผลเมื่อยังส่งไม่ได้', () => {
  assert.match(check({ ovstost: '62', visit_outcome: 'ตรวจรักษาที่แผนก' }).reason, /ยังไม่เสร็จสิ้นบริการ/);
  assert.match(check({ an: '690000001' }).reason, /ผู้ป่วยใน/);
  assert.match(check({ cid: '1234567890123' }).reason, /เลขบัตร/);
  assert.match(check({ income: 0 }).reason, /เป็น 0/);
  assert.match(check({ hipdata_code: 'SSS', pttype_name: 'ประกันสังคม' }).reason, /สิทธิไม่เข้าเกณฑ์/);
});

test('สปสช. รับเฉพาะวันนี้และเมื่อวานตามเวลาไทย', () => {
  assert.equal(check({ service_date: '2026-12-24' }).state, 'ready');
  assert.equal(check({ service_date: '2026-12-23' }).state, 'blocked');
  assert.equal(check({ service_date: '2026-12-26' }).state, 'blocked');
});

test('เวลารับบริการแปลงเป็นเวลาไทยและไม่เดาเมื่อผิด', () => {
  assert.equal(hosxpDateTimeToMillis('2026-12-25', '08:30:00'), Date.UTC(2026, 11, 25, 1, 30));
  assert.throws(() => hosxpDateTimeToMillis('', ''), /วันเวลา/);
});

test('ลอง token แบบอื่นเฉพาะเมื่อถูกปฏิเสธตัวตน', () => {
  assert.equal(isNhsoAuthRejection(401, ''), true);
  assert.equal(isNhsoAuthRejection(400, 'Invalid token.'), true);
  assert.equal(isNhsoAuthRejection(400, 'totalAmount ต้องมากกว่า 0'), false);
  assert.equal(isNhsoAuthRejection(500, ''), false);
});

test('โหมด UAT ต้องไม่ส่งเข้าระบบจริง และ Endpoint ต้องเป็นของ สปสช.', () => {
  assert.throws(() => assertNhsoCloseEnvironment('uat', 'https://nhsoapi.nhso.go.th/nhsoendpoint'), /ทดสอบ/);
  assert.doesNotThrow(() => assertNhsoCloseEnvironment('prd', 'https://nhsoapi.nhso.go.th/nhsoendpoint'));
  assert.equal(validateNhsoCloseBaseUrl('https://nhsoapi.nhso.go.th/nhsoendpoint'), '');
  assert.notEqual(validateNhsoCloseBaseUrl('https://nhso.go.th.example.com'), '');
  assert.notEqual(validateNhsoCloseBaseUrl('http://nhsoapi.nhso.go.th'), '');
});

test('a close that was sent without a reply is recognised as unknown', () => {
  const sent = { nhso_status: 'E', nhso_requst_datetime: new Date(), nhso_response_datetime: null };
  assert.equal(isNhsoCloseUnknown(sent), true);
  assert.equal(isNhsoCloseUnknown({ ...sent, nhso_response_datetime: new Date() }), false);
  assert.equal(isNhsoCloseUnknown({ ...sent, nhso_status: 'Y' }), false);
  assert.equal(isNhsoCloseUnknown({}), false);
});
