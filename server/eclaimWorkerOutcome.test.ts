import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isEclaimLoginPage,
  resolveEclaimWorkerMaxPages,
  summarizeEclaimWorkerOutcome,
} from './eclaimWorkerOutcome.js';

const page = (over = {}) => ({
  url: 'https://eclaim.nhso.go.th/Client/service/download-validated', title: '', bodyText: '', hasLoginForm: false, ...over,
});
const run = (over = {}) => summarizeEclaimWorkerOutcome({
  repRowsSeen: 100, repRowsRecognized: 100, importedCount: 0, skippedCount: 100, errorCount: 0, oldestRepDate: '09/09/2569', incompleteReasons: [], ...over,
});

test('detects login pages but not a working page or a single forbidden menu', () => {
  assert.equal(isEclaimLoginPage(page()), false);
  assert.equal(isEclaimLoginPage(page({ bodyText: 'คุณไม่มีสิทธิ์เข้าใช้งานหน้าจอดังกล่าว' })), false);
  assert.equal(isEclaimLoginPage(page({ url: 'https://iam.nhso.go.th/realms/x' })), true);
  assert.equal(isEclaimLoginPage(page({ url: 'https://eclaim.nhso.go.th/Client/login?next=a' })), true);
  assert.equal(isEclaimLoginPage(page({ url: 'https://eclaim.nhso.go.th/Client/login' })), true);
  assert.equal(isEclaimLoginPage(page({ title: 'ประกาศใช้งานระบบ SSO' })), true);
  assert.equal(isEclaimLoginPage(page({ hasLoginForm: true })), true);
});

test('a run with nothing new is complete only when REP rows were actually read', () => {
  assert.equal(run().phase, 'completed');
  assert.match(run().message, /09\/09\/2569/);
  assert.equal(run({ repRowsSeen: 0, skippedCount: 0 }).phase, 'error');
});

test('failed files or missed pages are reported as incomplete', () => {
  const failed = run({ importedCount: 5, errorCount: 2 });
  assert.equal(failed.phase, 'incomplete');
  assert.match(failed.message, /ไม่สำเร็จ 2 ไฟล์/);
  const missed = run({ incompleteReasons: ['ก', 'ก'] });
  assert.equal(missed.phase, 'incomplete');
  assert.equal(missed.message.match(/ก(?= —)/g)?.length, 1);
});

test('REP rows that could not be understood are never reported as complete', () => {
  const unread = run({ repRowsRecognized: 0, skippedCount: 0 });
  assert.equal(unread.phase, 'incomplete');
  assert.match(unread.message, /100 รายการ/);
});

test('page count defaults to 50 and is capped', () => {
  assert.equal(resolveEclaimWorkerMaxPages(undefined), 50);
  assert.equal(resolveEclaimWorkerMaxPages(-1), 50);
  assert.equal(resolveEclaimWorkerMaxPages(5), 5);
  assert.equal(resolveEclaimWorkerMaxPages(9999), 500);
});
