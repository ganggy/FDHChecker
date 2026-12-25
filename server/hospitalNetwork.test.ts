import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessApiPage } from './apiPagePermissions.js';
import {
  parseHospitalNetwork, parseTbReportSettings, pickHospitalIdentity, ppfsUrlFor, resolveNetwork, resolveTbReportSettings,
} from './hospitalNetwork.js';
import { keepExistingPassword, ppfsReimbursement, publicPcuConfig, resolvePcuConnection } from './pcuHerbalService.js';

const unit = { code: '99901', name: 'รพ.สต.ทดสอบ' };
const saved = { ppfs_url_template: 'https://example.test/ppfs?hcode={hcode}', main_ppfs: {}, units: [{ ...unit, ppfs: { folic_qty: 2, folic_paid: 160 } }] };

test('another hospital never inherits the first hospital data', () => {
  assert.deepEqual(resolveNetwork(null, '99999').network.units, []);
  assert.equal(resolveNetwork(null, '99999').networkSource, 'empty');
  assert.equal(resolveNetwork(null, '').networkSource, 'empty');
  assert.throws(() => resolveTbReportSettings(undefined, '99999'), /ยังไม่ได้ตั้งค่า/);
});

test('the first hospital keeps working before anything is saved', () => {
  const { network, networkSource } = resolveNetwork(null, '11101');
  assert.equal(networkSource, 'legacy');
  assert.equal(network.units.length, 5);
  assert.deepEqual(parseHospitalNetwork(network, '11101'), network);
  assert.equal(network.units.reduce((sum, { ppfs }) => sum + ppfs.triferdine_paid + ppfs.folic_paid, 0), 316270);
  assert.equal(resolveTbReportSettings(undefined, '11101').clinic, '009');
});

test('saved network wins and is validated', () => {
  const { network, networkSource } = resolveNetwork(saved, '99999');
  assert.equal(networkSource, 'database');
  assert.equal(ppfsUrlFor(network, '99901'), 'https://example.test/ppfs?hcode=99901');
  assert.equal(ppfsReimbursement(network, '99901', network.units[0].ppfs).total_ppfs_paid, 160);
  const withUnits = (units: unknown) => () => parseHospitalNetwork({ ...saved, units }, '99999');
  assert.throws(withUnits([unit, unit]), /ซ้ำ/);
  assert.throws(withUnits([{ code: '123', name: 'x' }]), /5 หลัก/);
  assert.throws(withUnits([{ code: '99999', name: 'x' }]), /แม่ข่าย/);
  assert.throws(withUnits([{ ...unit, ppfs: { folic_paid: -1 } }]), /ไม่ติดลบ/);
  assert.throws(() => parseHospitalNetwork({ ...saved, ppfs_url_template: 'javascript:{hcode}' }), /https/);
});

test('hospital code comes from HIS, then settings, then env', () => {
  const his = { hospital_code: '99999', hospital_name: 'รพ.ทดสอบ' };
  assert.deepEqual(pickHospitalIdentity(his, { hospital_code: '88888', hospital_name: 'ชื่อบนเอกสาร' }, {}), { code: '99999', name: 'ชื่อบนเอกสาร' });
  assert.equal(pickHospitalIdentity({}, { hospital_code: '88888' }, { HOSXP_HCODE: '77777' }).code, '88888');
  assert.equal(pickHospitalIdentity({}, null, { HOSXP_HCODE: '77777' }).code, '77777');
  assert.deepEqual(pickHospitalIdentity({}, null, {}), { code: '', name: '' });
});

test('PCU connection has no built-in host, user or password', () => {
  const empty = resolvePcuConnection(unit, undefined, null, {});
  assert.deepEqual([empty.host, empty.user, empty.pass], ['', '', '']);
  const env = resolvePcuConnection(unit, { host: '192.0.2.1' }, null, { PCU_99901_HOST: '192.0.2.9', PCU_99901_PASSWORD: 'synthetic' });
  assert.deepEqual([env.host, env.pass], ['192.0.2.1', 'synthetic']);
});

test('PCU passwords stay on the server and are not sent to a new target', () => {
  const current = resolvePcuConnection(unit, { host: '192.0.2.1', user: 'reader', pass: 'synthetic' }, null, {});
  const shown = publicPcuConfig(current);
  assert.equal(JSON.stringify(shown).includes('synthetic'), false);
  assert.equal(shown.hasPassword, true);
  assert.equal(keepExistingPassword({ ...current, pass: '' }, [current]).pass, 'synthetic');
  assert.equal(keepExistingPassword({ ...current, pass: '', host: '192.0.2.66' }, [current]).pass, '');
  assert.equal(keepExistingPassword({ ...current, pass: 'changed' }, [current]).pass, 'changed');
});

test('only admins reach PCU connection settings', () => {
  const user = { menu_permissions: ['pcuHerbal'] };
  assert.equal(canAccessApiPage('/pcu-herbal/summary', 'GET', user), true);
  assert.equal(canAccessApiPage('/pcu-herbal/config', 'GET', user), false);
  assert.equal(canAccessApiPage('/pcu-herbal/test-single', 'POST', user), false);
  assert.equal(canAccessApiPage('/pcu-herbal/config', 'POST', { is_admin: true }), true);
  assert.equal(canAccessApiPage('/config/hospital-profile', 'GET', user), true);
});

test('TB report codes are validated', () => {
  assert.equal(parseTbReportSettings({ drug_icodes: '', afb_item_codes: '', clinic: '' }), null);
  assert.deepEqual(parseTbReportSettings({ drug_icodes: '1000001, 1000002', afb_item_codes: '10,11', clinic: '005' }),
    { drugIcodes: ['1000001', '1000002'], afbItemCodes: [10, 11], clinic: '005' });
  assert.throws(() => parseTbReportSettings({ drug_icodes: '1000001', afb_item_codes: '1) OR 1=1', clinic: '005' }), /AFB/);
});
