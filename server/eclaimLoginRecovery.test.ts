import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { classifyEclaimPage, createEclaimPageHistory, openEclaimPage } from './eclaimLoginRecovery.js';

const base = 'https://eclaim.nhso.go.th/webComponent';
const UCS = `${base}/ucs/statementUCSAction.do?id=1578`;
const NCH = `${base}/nch/StatementReportWebAction.do?id=995`;
const denied = 'คุณไม่มีสิทธิ์เข้าใช้งานหน้าจอดังกล่าว';

/** เว็บจำลอง: ล็อกอินหลุดแล้วทุกหน้าตอบ "ไม่มีสิทธิ์" เหมือนเว็บจริง */
const fakeSite = (options: { loggedIn: boolean; forbidden?: string[] }) => {
  const site = { ...options, visits: [] as string[], renewals: 0 };
  let current = 'about:blank';
  const page = {
    goto: async (url: string) => { current = url; site.visits.push(url); },
    waitForTimeout: async () => undefined,
    url: () => current,
    evaluate: async () => ({
      title: '',
      bodyText: site.loggedIn && !site.forbidden?.includes(current) ? 'รายการ Statement' : denied,
      hasLoginForm: false,
    }),
  } as unknown as Page;
  return { site, page };
};

test('a forbidden or error page is blocked, a login page is a login, a normal page is ok', () => {
  const page = { url: UCS, title: '', bodyText: '', hasLoginForm: false };
  assert.equal(classifyEclaimPage(page), 'ok');
  assert.equal(classifyEclaimPage({ ...page, bodyText: denied }), 'blocked');
  assert.equal(classifyEclaimPage({ ...page, title: 'Error Page' }), 'blocked');
  assert.equal(classifyEclaimPage({ ...page, url: 'https://eclaim.nhso.go.th/Client/login' }), 'login');
});

test('a lost login is renewed and the same page opens again', async () => {
  const { site, page } = fakeSite({ loggedIn: true });
  const history = createEclaimPageHistory();
  const renew = async () => { site.renewals += 1; site.loggedIn = true; };
  assert.equal(await openEclaimPage(page, history, UCS, renew), 'ok');
  assert.equal(site.renewals, 0);
  site.loggedIn = false;
  assert.equal(await openEclaimPage(page, history, UCS, renew), 'ok');
  assert.equal(site.renewals, 1);
  assert.equal(page.url(), UCS);
});

test('a login that cannot be renewed is reported as expired, even when renewing throws', async () => {
  const { site, page } = fakeSite({ loggedIn: true });
  const history = createEclaimPageHistory();
  const renew = async () => { throw new Error('offline'); };
  await openEclaimPage(page, history, UCS, renew);
  await openEclaimPage(page, history, NCH, renew);
  site.loggedIn = false;
  assert.equal(await openEclaimPage(page, history, UCS, renew), 'expired');
});

test('a page the account may not open is not mistaken for a lost login', async () => {
  const { site, page } = fakeSite({ loggedIn: true, forbidden: [NCH] });
  const history = createEclaimPageHistory();
  const renew = async () => { site.renewals += 1; };
  await openEclaimPage(page, history, UCS, renew);
  assert.equal(await openEclaimPage(page, history, NCH, renew), 'page_blocked');
  assert.equal(await openEclaimPage(page, history, NCH, renew), 'page_blocked');
  assert.equal(site.renewals, 1, 'renews once, not on every visit');
  site.forbidden = [];
  assert.equal(await openEclaimPage(page, history, NCH, renew), 'ok');
});

test('a page that does not load throws instead of looking empty', async () => {
  const { page } = fakeSite({ loggedIn: true });
  page.goto = async () => { throw new Error('Timeout'); };
  await assert.rejects(openEclaimPage(page, createEclaimPageHistory(), UCS, async () => undefined), /Timeout/);
});
