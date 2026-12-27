import assert from 'node:assert/strict';
import test from 'node:test';
import { createSubmissionId } from '../src/services/fdhSubmission';
import { createSubmissionGuard, replyFromSubmissionLog, resolveSubmissionId, type SubmissionReply } from './fdhSubmissionGuard';

const ok: SubmissionReply = { status: 200, body: { success: true } };
const request = { vns: ['TEST1'], confirm: true };

test('คำขอซ้ำระหว่างที่คำขอแรกยังทำงาน รอผลเดิมและส่งครั้งเดียว', async () => {
  const submitOnce = createSubmissionGuard();
  let sent = 0;
  let finish = (_reply: SubmissionReply) => {};
  const submit = () => { sent += 1; return new Promise<SubmissionReply>((resolve) => { finish = resolve; }); };
  const replies = Array.from({ length: 7 }, () => submitOnce('id-1', request, submit));
  finish(ok);
  assert.deepEqual(await Promise.all(replies), Array(7).fill(ok));
  assert.equal(sent, 1);
});

test('คำขอซ้ำหลังได้ผลแล้วได้ผลเดิม และการกดส่งครั้งใหม่ยังส่งได้', async () => {
  const submitOnce = createSubmissionGuard();
  let sent = 0;
  const submit = async () => { sent += 1; return { status: 502, body: { success: false } }; };
  await submitOnce('id-1', request, submit);
  assert.equal((await submitOnce('id-1', request, submit)).status, 502);
  assert.equal(sent, 1);
  await submitOnce('id-2', request, submit);
  assert.equal(sent, 2);
});

test('รหัสเดิมกับข้อมูลคนละชุดถูกปฏิเสธ', async () => {
  const submitOnce = createSubmissionGuard();
  await submitOnce('id-1', request, async () => ok);
  const reply = await submitOnce('id-1', { ...request, vns: ['TEST2'] }, () => assert.fail('ต้องไม่ส่ง'));
  assert.equal(reply.status, 409);
});

test('รายการที่ยังทำงานอยู่ไม่หมดอายุ แม้นานกว่าเวลาที่เก็บผล', async () => {
  let time = 0;
  const submitOnce = createSubmissionGuard({ keepMs: 1000, now: () => time });
  let sent = 0;
  let finish = (_reply: SubmissionReply) => {};
  const submit = () => { sent += 1; return new Promise<SubmissionReply>((resolve) => { finish = resolve; }); };
  const first = submitOnce('id-1', request, submit);
  time = 5000;
  const second = submitOnce('id-1', request, submit);
  finish(ok);
  await Promise.all([first, second]);
  assert.equal(sent, 1);
});

test('ผลจาก log: สำเร็จ ถูกปฏิเสธ ยังไม่ทราบผล และข้อมูลไม่ตรง', () => {
  const row = { batch_uid: 'id-1', request_count: 3, request_digest: 'a', response_status: 200, success: 1 };
  assert.equal(replyFromSubmissionLog(row, 'a').status, 200);
  assert.equal(replyFromSubmissionLog(row, 'a').body.submittedVisits, 3);
  assert.equal(replyFromSubmissionLog({ ...row, response_status: 400, success: 0 }, 'a').status, 502);
  assert.equal(replyFromSubmissionLog({ ...row, response_status: null, success: 0 }, 'a').status, 409);
  assert.equal(replyFromSubmissionLog(row, 'b').status, 409);
});

test('รหัสจากหน้าเว็บผ่านการตรวจ และรหัสผิดรูปแบบถูกปฏิเสธ', () => {
  const id = createSubmissionId();
  assert.equal(resolveSubmissionId(id), id);
  assert.notEqual(createSubmissionId(), id);
  assert.match(String(resolveSubmissionId(undefined)), /^[0-9a-f-]{36}$/);
  for (const bad of ['x', 123, {}, `${id}'`]) assert.equal(resolveSubmissionId(bad), null);
});
