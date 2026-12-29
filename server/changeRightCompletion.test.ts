import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessChangeRightCompletion,
  evaluateImmediateChangeRightWindow,
  type ChangeRightCompletionSnapshot,
} from './changeRightCompletion.js';
import { evaluatePriorUnit, findLateRightSeenAt, loadPriorUnitDecisions, type PriorUnitRecord } from './changeRightPriorUnit.js';
import type { HospitalConnection } from './hospitalDatabase.js';
import { compilePostgresQuery } from './postgresSql.js';

const baseSnapshot = (overrides: Partial<ChangeRightCompletionSnapshot> = {}): ChangeRightCompletionSnapshot => ({
  vn: '691109000223',
  hn: '00001',
  an: '',
  serviceDate: '2026-11-09',
  pttype: '89',
  hipdataCode: 'UCS',
  hospmain: '11101',
  hospitalCode: '11101',
  beginDate: '2026-11-09',
  daysSinceBegin: 0,
  ucaeCode: 'C',
  hadPrevOtherHmain: true,
  prevHospmain: '10710',
  prevHipdataCode: 'UCS',
  zeroPriceWalkinCount: 0,
  zeroPriceWalkinIcodes: [],
  nhsoRightConfirmed: false,
  ...overrides,
});

test('evaluateImmediateChangeRightWindow accepts the begin date and the following day, on any day of the month', () => {
  for (const [begin, service, last] of [
    ['2026-11-09', '2026-11-09', '2026-11-10'],
    ['2026-11-09', '2026-11-10', '2026-11-10'],
    ['2026-11-15', '2026-11-15', '2026-11-16'],
    ['2026-11-28', '2026-11-29', '2026-11-29'],
    ['2026-12-31', '2027-01-01', '2027-01-01'],
    ['2028-02-28', '2028-02-29', '2028-02-29'],
  ]) {
    const res = evaluateImmediateChangeRightWindow(begin, service);
    assert.equal(res.valid, true, `${begin} -> ${service}`);
    assert.equal(res.lastEligibleDate, last);
  }
});

test('evaluateImmediateChangeRightWindow rejects later, earlier, and invalid dates', () => {
  const late = evaluateImmediateChangeRightWindow('2026-11-09', '2026-11-11');
  assert.equal(late.valid, false);
  assert.match(late.reason, /2026-11-10/);
  assert.equal(evaluateImmediateChangeRightWindow('2026-11-09', '2026-11-08').valid, false);
  assert.equal(evaluateImmediateChangeRightWindow('', '2026-11-08').valid, false);
  assert.equal(evaluateImmediateChangeRightWindow('2026-02-30', '2026-03-01').valid, false);
});

test('assessChangeRightCompletion marks visit ready when UCAE=C, own HMAIN, and no WALKIN', () => {
  const res = assessChangeRightCompletion(baseSnapshot());
  assert.equal(res.ready, true);
  assert.equal(res.canComplete, false);
  assert.deepEqual(res.missing, []);
  assert.deepEqual(res.blockers, []);
});

test('assessChangeRightCompletion sets missing UCAE=C only after the NHSO right check is confirmed', () => {
  const missingC = { ucaeCode: '', beginDate: '2026-11-09', serviceDate: '2026-11-10', daysSinceBegin: 1 };
  const unconfirmed = assessChangeRightCompletion(baseSnapshot(missingC));
  assert.equal(unconfirmed.canComplete, false);
  assert.match(unconfirmed.blockers.join(' '), /เปลี่ยนหน่วยบริการเกิดสิทธิทันที/);

  const confirmed = assessChangeRightCompletion(baseSnapshot({ ...missingC, nhsoRightConfirmed: true }));
  assert.equal(confirmed.canComplete, true);
  assert.equal(confirmed.needsUcaeC, true);
  assert.equal(confirmed.withinImmediateWindow, true);

  const noHistory = assessChangeRightCompletion(baseSnapshot({
    ...missingC, hadPrevOtherHmain: false, prevHospmain: '', prevHipdataCode: '', nhsoRightConfirmed: true,
  }));
  assert.equal(noHistory.canComplete, true);
});

test('assessChangeRightCompletion blocks missing UCAE=C after the next day even when confirmed', () => {
  const late = assessChangeRightCompletion(baseSnapshot({
    ucaeCode: '', beginDate: '2026-11-09', serviceDate: '2026-11-11', daysSinceBegin: 2, nhsoRightConfirmed: true,
  }));
  assert.equal(late.canComplete, false);
  assert.equal(late.withinImmediateWindow, false);
  assert.match(late.blockers[0] || '', /2026-11-10/);
});

test('assessChangeRightCompletion allows cleaning conflicting zero-price WALKIN even when UCAE=C already set', () => {
  const res = assessChangeRightCompletion(baseSnapshot({
    ucaeCode: 'C',
    beginDate: '2026-04-01',
    serviceDate: '2026-11-09',
    daysSinceBegin: 200,
    hadPrevOtherHmain: false,
    zeroPriceWalkinCount: 1,
    zeroPriceWalkinIcodes: ['3010982'],
  }));
  assert.equal(res.ready, false);
  assert.equal(res.canComplete, true);
  assert.equal(res.needsUcaeC, false);
  assert.equal(res.needsWalkinCleanup, true);
});

test('assessChangeRightCompletion blocks IPD, non-UC, and foreign HMAIN visits', () => {
  const ipd = assessChangeRightCompletion(baseSnapshot({ an: '690001', ucaeCode: '' }));
  assert.equal(ipd.canComplete, false);

  const nonUc = assessChangeRightCompletion(baseSnapshot({ hipdataCode: 'OFC', ucaeCode: '' }));
  assert.equal(nonUc.canComplete, false);

  const foreign = assessChangeRightCompletion(baseSnapshot({ hospmain: '10710', ucaeCode: '' }));
  assert.equal(foreign.canComplete, false);
});

const network = { hospitalCode: '99999', units: [{ code: '90001', name: 'รพ.สต.ทดสอบ' }] };
const prior = (overrides: Partial<PriorUnitRecord> = {}): PriorUnitRecord => ({
  hospmain: '99999', hospsub: '90001', hipdataCode: 'UCS', date: '2026-01-01', recordedAt: '2026-10-01 09:00:00', ...overrides,
});
const moved = { beginDate: '2026-11-09', serviceDate: '2026-11-10' };

test('prior right inside the service network is not an immediate right-change', () => {
  const viaSub = evaluatePriorUnit(moved, [prior()], [], network);
  assert.equal(viaSub.inNetwork, true);
  assert.equal(viaSub.needsReview, false);
  assert.match(viaSub.reason, /90001 รพ\.สต\.ทดสอบ/);
  assert.match(viaSub.reason, /936/);
  assert.equal(evaluatePriorUnit(moved, [prior({ hospsub: '99999' })], [], network).inNetwork, true);
  assert.equal(evaluatePriorUnit(moved, [prior({ hospmain: '90001' })], [], network).inNetwork, true);
});

test('prior right outside the network, a non-UC prior right, or no history stays eligible', () => {
  assert.equal(evaluatePriorUnit(moved, [prior({ hospmain: '88888', hospsub: '80001' })], [], network).inNetwork, false);
  assert.equal(evaluatePriorUnit(moved, [prior({ hipdataCode: 'SSS' })], [], network).inNetwork, false);
  assert.deepEqual([evaluatePriorUnit(moved, [], [], network)].map((d) => [d.source, d.inNetwork]), [['none', false]]);
});

test('the latest NHSO right check before the new begin date outranks visit history', () => {
  const outside = prior({ hospmain: '88888', hospsub: '80001', recordedAt: '2026-11-09 08:00:00' });
  const older = prior({ recordedAt: '2025-01-01 08:00:00' });
  const visitInside = prior({ date: '2026-11-01', recordedAt: '2026-11-01 08:00:00' });
  const decision = evaluatePriorUnit(moved, [older, outside], [visitInside], network);
  assert.equal(decision.source, 'right_check');
  assert.equal(decision.inNetwork, false);
  // ผลตรวจของสิทธิใหม่ และผลตรวจหลังวันรับบริการ ไม่ใช่หลักฐานของสิทธิเดิม
  assert.equal(evaluatePriorUnit(moved, [prior({ date: '2026-11-09' })], [], network).source, 'none');
  assert.equal(evaluatePriorUnit(moved, [prior({ recordedAt: '2026-11-11 08:00:00' })], [], network).source, 'none');
});

test('without a right check, only visits before the begin date count and the result needs review', () => {
  const inside = evaluatePriorUnit(moved, [], [prior({ date: '2026-10-01' })], network);
  assert.equal(inside.inNetwork, true);
  assert.equal(inside.needsReview, true);
  assert.equal(evaluatePriorUnit(moved, [], [prior({ date: '2026-11-09', recordedAt: '2026-11-09 08:00:00' })], network).inNetwork, false);
});

test('assessChangeRightCompletion refuses in-network patients even when the NHSO check is confirmed', () => {
  const priorUnit = evaluatePriorUnit(moved, [prior()], [], network);
  for (const overrides of [
    { ucaeCode: '', nhsoRightConfirmed: true },
    { ucaeCode: 'C' },
    { ucaeCode: 'C', zeroPriceWalkinCount: 1, zeroPriceWalkinIcodes: ['3010982'] },
  ]) {
    const res = assessChangeRightCompletion(baseSnapshot({ ...overrides, priorUnit }));
    assert.equal(res.ready, false);
    assert.equal(res.canComplete, false);
    assert.ok(res.blockers.includes(priorUnit.reason));
  }
  const outside = evaluatePriorUnit(moved, [prior({ hospmain: '88888' })], [], network);
  assert.equal(assessChangeRightCompletion(baseSnapshot({ ucaeCode: '', nhsoRightConfirmed: true, priorUnit: outside })).canComplete, true);
});

test('loadPriorUnitDecisions reads the log first, then visits, and works without the log table', async () => {
  const visits = [
    { vn: 'v1', hn: 'h1', cid: 'c1', ...moved },
    { vn: 'v2', hn: 'h2', cid: 'c2', ...moved },
  ];
  const connect = (hasLog: boolean) => {
    const seen: unknown[][] = [];
    const connection = {
      query: async (sql: string, values: unknown[]) => {
        assert.doesNotThrow(() => compilePostgresQuery(sql, values));
        if (sql.includes('information_schema.columns')) {
          return [hasLog ? ['cid', 'check_datetime', 'pttype', 'hospmain', 'hospsub', 'pttype_begin']
            .map((column_name) => ({ table_name: 'nhso_right_check_log', column_name })) : []];
        }
        seen.push(values);
        const record = { hospmain: '99999', hospsub: '90001', hipdata_code: 'ucs', record_date: '2026-01-01', recorded_at: '2026-01-01 08:00:00' };
        return [sql.includes('FROM nhso_right_check_log') ? [{ record_key: 'c1', ...record }] : values.map((record_key) => ({ record_key, ...record }))];
      },
    } as unknown as HospitalConnection;
    return { connection, seen };
  };
  const withLog = connect(true);
  const decisions = await loadPriorUnitDecisions(withLog.connection, visits, network);
  assert.deepEqual([decisions.get('v1')?.source, decisions.get('v2')?.source], ['right_check', 'visit']);
  assert.deepEqual(withLog.seen, [['c1', 'c2'], ['h2']]);
  const noLog = connect(false);
  assert.equal((await loadPriorUnitDecisions(noLog.connection, visits, network)).get('v1')?.source, 'visit');
});

test('findLateRightSeenAt warns only when the new right first appears after the visit was opened', () => {
  const visit = { beginDate: '2026-11-09', serviceDate: '2026-11-09', serviceTime: '08:30:10' };
  const seen = (recordedAt: string, date = '2026-11-09') => prior({ date, recordedAt });
  assert.equal(findLateRightSeenAt(visit, [seen('2026-11-09 09:15:00'), seen('2026-11-09 10:00:00')]), '2026-11-09 09:15');
  assert.equal(findLateRightSeenAt(visit, [seen('2026-11-09 08:20:00'), seen('2026-11-09 09:15:00')]), '');
  // นาทีเดียวกันถือว่าพร้อมกัน
  assert.equal(findLateRightSeenAt(visit, [seen('2026-11-09 08:30:55')]), '');
  // ผลตรวจของสิทธิเดิม ไม่มีผลตรวจ หรือไม่มีเวลาเปิด visit: สรุปไม่ได้ จึงไม่เตือน
  assert.equal(findLateRightSeenAt(visit, [seen('2026-11-09 09:15:00', '2026-01-01')]), '');
  assert.equal(findLateRightSeenAt(visit, []), '');
  assert.equal(findLateRightSeenAt({ ...visit, serviceTime: '' }, [seen('2026-11-09 09:15:00')]), '');
});

test('a late right sighting is a warning and does not block completion', async () => {
  const connection = {
    query: async (sql: string) => {
      if (sql.includes('information_schema.columns')) {
        return [['cid', 'check_datetime', 'pttype', 'hospmain', 'hospsub', 'pttype_begin']
          .map((column_name) => ({ table_name: 'nhso_right_check_log', column_name }))];
      }
      return [sql.includes('FROM nhso_right_check_log')
        ? [{ record_key: 'c1', hospmain: '99999', hospsub: '99999', hipdata_code: 'UCS', record_date: '2026-11-09', recorded_at: '2026-11-09 09:15:00' }]
        : []];
    },
  } as unknown as HospitalConnection;
  const decisions = await loadPriorUnitDecisions(connection, [
    { vn: 'v1', hn: 'h1', cid: 'c1', beginDate: '2026-11-09', serviceDate: '2026-11-09', serviceTime: '08:30:00' },
  ], network);
  const priorUnit = decisions.get('v1');
  assert.equal(priorUnit?.lateRightSeenAt, '2026-11-09 09:15');
  assert.equal(assessChangeRightCompletion(baseSnapshot({ ucaeCode: '', nhsoRightConfirmed: true, priorUnit })).canComplete, true);
});
