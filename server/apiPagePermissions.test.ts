import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { canAccessApiPage } from './apiPagePermissions.js';
import { adminOnlyPages, allMenuPages } from '../src/config/menuDefinitions.js';
import { filterMembers, memberMenuSections, missingCompanions } from '../src/utils/memberAdmin.js';
import type { MemberUser } from '../src/services/authService.js';

test('HTTP permissions separate reading from imports and match settlement menu', async () => {
  const app = express();
  app.use((req, res) => {
    const role = String(req.headers['x-fixture-role'] || '');
    if (!role) return void res.sendStatus(401);
    res.sendStatus(canAccessApiPage(req.path, req.method, { menu_permissions: [role] }) ? 200 : 403);
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const cases = [
      ['/repstm/import', 'POST', 'reconciliation', 403],
      ['/repstm/import', 'POST', 'repstm', 200],
      ['/hosxp/ipd/clean-walkin', 'POST', 'ipdClaimMonitor', 403],
      ['/hosxp/ipd/clean-walkin', 'POST', 'ipd', 200],
      ['/repstm/manage/batches', 'GET', 'reconciliation', 200],
      ['/receivables/settlement/execute', 'POST', 'receivable', 403],
      ['/receivables/settlement/execute', 'POST', 'receivableSettlement', 200],
      ['/receivables/adjustment/periods', 'GET', 'receivableAdjustment', 200],
      ['/receivables/adjustment/periods', 'GET', 'receivable', 200],
      ['/receivables/adjustment/periods', 'GET', 'staff', 403],
      ['/receivables/trial-balance/periods', 'GET', 'arTrialBalance', 200],
      ['/receivables/trial-balance/periods', 'GET', 'receivable', 200],
      ['/receivables/trial-balance/periods', 'GET', 'staff', 403],
      ['/official-receivable/aging', 'GET', 'officialReceivable', 200],
      ['/official-receivable/aging', 'GET', 'receivable', 200],
      ['/hosxp/audit', 'POST', 'staff', 403],
      ['/hosxp/audit', 'POST', 'ipd', 200],
      ['/moph-claim/vaccine/check', 'POST', 'mophDmht', 403],
      ['/moph-claim/vaccine/check', 'POST', 'mophVaccine', 200],
      ['/hsub/summary', 'GET', 'hsubPayment', 200],
      ['/hsub/summary', 'GET', 'ipd', 403],
      ['/pcu-herbal/summary', 'GET', 'pcuHerbal', 200],
      ['/hosxp/visit-items/670101000001', 'GET', 'repSheetZeroAudit', 200],
      ['/fdh/submit', 'POST', 'specific', 200],
      ['/fdh/submit', 'POST', 'eclaimUuc2', 200],
      ['/fdh/resolve-eclaim-visits', 'POST', 'eclaimUuc2', 200],
      ['/fdh/track-vns', 'POST', 'specific', 200],
      ['/reconciliation/rep-deny/resolve-vns', 'POST', 'repDeny', 200],
      ['/reconciliation/rep-deny/detect-batch', 'POST', 'repDeny', 200],
      ['/reconciliation/rep-deny/resolve-vns', 'POST', 'reconciliation', 200],
      ['/reconciliation/rep-deny/resolve-vns', 'POST', 'staff', 403],
      ['/daily-claim-monitor/overview', 'GET', 'dailyClaimMonitor', 200],
      ['/daily-claim-monitor/overview', 'GET', 'staff', 200],
      ['/daily-claim-monitor/overview', 'GET', 'workQueue', 200],
      ['/daily-claim-monitor/overview', 'GET', 'executiveMonitor', 200],
      ['/daily-claim-monitor/overview', 'GET', 'ipd', 403],
      ['/claim-channel-hub/overview', 'GET', 'claimChannelHub', 200],
      ['/claim-channel-hub/monthly', 'GET', 'executiveMonitor', 200],
      ['/claim-channel-hub/overview', 'GET', 'staff', 403],
      ['/sss/export-config', 'GET', 'sssExport', 200],
      ['/sss/error-cases', 'GET', 'sssRepStm', 200],
      ['/sss/export-config', 'GET', 'staff', 403],
      ['/ssj-rawserv', 'GET', 'ssjRawServ', 200],
      ['/ssj-rawserv/export-excel', 'GET', 'staff', 403],
      ['/unit-cost/summary', 'GET', 'unitCostProfit', 200],
      ['/unit-cost/summary', 'GET', 'hsubPayment', 200],
      ['/unit-cost/summary', 'GET', 'pcuHerbal', 200],
      ['/unit-cost/summary', 'GET', 'receivable', 200],
      ['/unit-cost/summary', 'GET', 'staff', 403],
      ['/settings/fds-v3/test-connection', 'POST', 'settings', 200],
      ['/settings/fds-v3/test-connection', 'POST', 'staff', 403],
      ['/collaboration/overview', 'GET', 'collaboration', 200],
      ['/collaboration/rooms/1/messages', 'POST', 'collaboration', 200],
      ['/collaboration/overview', 'GET', 'staff', 403],
      ['/wiki/index', 'GET', 'aiReports', 200],
      ['/wiki/page', 'GET', 'guide', 200],
      ['/wiki/ingest', 'POST', 'settings', 200],
      ['/wiki/lint', 'POST', 'aiReports', 200],
      ['/wiki/index', 'GET', 'staff', 403],
      ['/wiki/ingest', 'POST', 'staff', 403],
      ['/ai/status', 'GET', 'staff', 200],
      ['/ai/session/auto', 'POST', 'staff', 200],
      ['/ai/chat', 'POST', 'staff', 403],
      ['/ai/chat', 'POST', 'aiReports', 200],
      ['/ai/vault/search', 'GET', 'staff', 403],
      ['/ai/vault/note', 'POST', 'aiReports', 403],
      ['/ai/vault/export', 'GET', 'aiReports', 403],
      ['/pcu-herbal/config', 'GET', 'pcuHerbal', 403],
      ['/pcu-herbal/test-single', 'POST', 'pcuPayout', 403],
      ['/new-unregistered-route', 'GET', 'staff', 403],
      ['/hosxp/audit', 'POST', '', 401],
    ] as const;
    for (const [path, method, role, status] of cases) {
      const result = await fetch(base + path, { method, headers: { 'x-fixture-role': role } });
      assert.equal(result.status, status, `${role} ${method} ${path}`);
      // Express routes ignore letter case, so the permission result must too.
      const upper = await fetch(base + path.toUpperCase(), { method, headers: { 'x-fixture-role': role } });
      assert.equal(upper.status, status, `${role} ${method} ${path.toUpperCase()}`);
    }
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('the group editor lists every grantable menu exactly once', () => {
  const pages = memberMenuSections.flatMap(section => section.items.map(item => item.page));
  assert.equal(new Set(pages).size, pages.length);
  assert.deepEqual([...pages].sort(), allMenuPages.filter(page => !adminOnlyPages.includes(page)).sort());
});
test('the group editor names menus whose buttons need another menu', () => {
  assert.deepEqual(missingCompanions(['staff', 'guide']), []);
  assert.deepEqual(missingCompanions(['ipdExport', 'repDeny', 'reconciliation']), [
    { page: 'ipd', neededBy: ['ipdExport'] }, { page: 'fdh', neededBy: ['ipdExport', 'repDeny'] },
  ]);
});
test('members can be found by name, group and status', () => {
  const make = (id: number, change: Partial<MemberUser>) => ({ id, username: `user${id}`, display_name: null, group_id: 2, approved: true, is_active: true, is_admin: false, ...change }) as MemberUser;
  const users = [make(1, { is_admin: true }), make(2, { approved: false, group_id: null }), make(3, { is_active: false }), make(4, { display_name: 'ทดสอบ', group_is_admin: 1 })];
  const ids = (filters: Partial<Parameters<typeof filterMembers>[1]>) => filterMembers(users, { search: '', groupId: '', view: 'all', ...filters }).map(user => user.id);
  assert.deepEqual(ids({}), [1, 2, 3, 4]);
  assert.deepEqual(ids({ view: 'admin' }), [1, 4]);
  assert.deepEqual(ids({ view: 'pending' }), [2]);
  assert.deepEqual(ids({ view: 'inactive' }), [3]);
  assert.deepEqual(ids({ groupId: 'none' }), [2]);
  assert.deepEqual(ids({ search: 'ทดสอบ' }), [4]);
});
