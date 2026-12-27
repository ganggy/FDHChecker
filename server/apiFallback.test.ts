import assert from 'node:assert/strict';
import test from 'node:test';
import { canTryNextServer } from '../src/services/apiFallback';

const reply = (status: number, type = 'application/json') =>
  new Response('{}', { status, headers: { 'content-type': type } });

test('คำขอเขียนที่ได้ 502/503/404 จาก API หรือหลุดกลางทาง ต้องไม่ถูกส่งซ้ำ', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    for (const status of [200, 400, 404, 500, 502, 503]) {
      assert.equal(canTryNextServer(method, reply(status)), false, `${method} ${status}`);
    }
    assert.equal(canTryNextServer(method, reply(502, 'text/html')), false, `${method} 502 จาก proxy`);
    assert.equal(canTryNextServer(method, null), false, `${method} เชื่อมต่อหลุด`);
  }
});

test('คำขอเขียนลองต่อได้เมื่อได้หน้าเว็บแทน API เพราะยังไม่ถูกประมวลผล', () => {
  assert.equal(canTryNextServer('POST', reply(200, 'text/html; charset=utf-8')), true);
  assert.equal(canTryNextServer('POST', reply(404, 'text/html')), true);
});

test('คำขออ่านยังสลับเซิร์ฟเวอร์ได้เหมือนเดิม', () => {
  for (const status of [404, 502, 503]) assert.equal(canTryNextServer('GET', reply(status)), true);
  assert.equal(canTryNextServer('GET', null), true);
  assert.equal(canTryNextServer('GET', reply(200, 'text/html')), true);
  assert.equal(canTryNextServer('GET', reply(200)), false);
  assert.equal(canTryNextServer('GET', reply(401)), false);
});
