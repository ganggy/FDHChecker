import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateRightsDashboardData,
  classifyRightsFundGroup,
  formatThaiPeriodLabel,
} from './rightsServiceDashboardService.js';

test('classifies HOSxP hipdata_code and pttype_name into canonical fund groups', () => {
  assert.equal(classifyRightsFundGroup('UCS', 'บัตรทอง'), 'UCS');
  assert.equal(classifyRightsFundGroup('OFC', 'ข้าราชการ'), 'OFC');
  assert.equal(classifyRightsFundGroup('LGO', 'อปท.'), 'LGO');
  assert.equal(classifyRightsFundGroup('SSS', 'ประกันสังคม'), 'SSS');
  assert.equal(classifyRightsFundGroup('A1', 'ชำระเงินเอง'), 'CASH');
  assert.equal(classifyRightsFundGroup('', 'กองทุนพิเศษ'), 'OTHER');
});

test('formats Thai Buddhist calendar labels for day, month, and year modes', () => {
  assert.equal(formatThaiPeriodLabel('2026-12-15', 'day'), '15 ธ.ค. 2569');
  assert.equal(formatThaiPeriodLabel('2026-12', 'month'), 'ธ.ค. 2569');
  assert.equal(formatThaiPeriodLabel('2026', 'year'), 'พ.ศ. 2569');
});

test('aggregates OPD/IPD receipts, claimable amounts, AdjRW, and CMI accurately', () => {
  const result = aggregateRightsDashboardData(
    [
      {
        period_key: '2026-12-01',
        pttype: '89',
        pttype_name: 'บัตรประกันสุขภาพถ้วนหน้า',
        hipdata_code: 'UCS',
        visits: 100,
        patients: 95,
        total_income: 50000,
        receipt_amount: 1200,
        claimable_amount: 48800,
        paid_money: 1200,
        total_adjrw: 0,
        total_los: 0,
      },
      {
        period_key: '2026-12-01',
        pttype: '10',
        pttype_name: 'ชำระเงินเอง',
        hipdata_code: 'A1',
        visits: 20,
        patients: 20,
        total_income: 10000,
        receipt_amount: 10000,
        claimable_amount: 0,
        paid_money: 10000,
        total_adjrw: 0,
        total_los: 0,
      },
    ],
    [
      {
        period_key: '2026-12-01',
        pttype: '89',
        pttype_name: 'บัตรประกันสุขภาพถ้วนหน้า',
        hipdata_code: 'UCS',
        visits: 10,
        patients: 10,
        total_income: 120000,
        receipt_amount: 3000,
        claimable_amount: 117000,
        paid_money: 3000,
        total_adjrw: 12.5,
        total_los: 32,
      },
    ],
    {
      startDate: '2026-12-01',
      endDate: '2026-12-01',
      periodMode: 'day',
      patientType: 'ALL',
      fundGroup: 'ALL',
    },
  );

  assert.equal(result.summary.totalVisits, 130);
  assert.equal(result.summary.totalIncome, 180000);
  assert.equal(result.summary.totalReceiptAmount, 14200);
  assert.equal(result.summary.totalClaimableAmount, 165800);
  assert.equal(result.summary.ipd.totalAdjrw, 12.5);
  assert.equal(result.summary.ipd.cmi, 1.25);
  assert.equal(result.summary.ipd.totalLos, 32);

  assert.equal(result.byPttype.length, 2);
  assert.equal(result.byPttype[0].pttype, '89');
  assert.equal(result.byPttype[0].ipdAdjrw, 12.5);
  assert.equal(result.byPttype[0].ipdCmi, 1.25);
  assert.equal(result.byFundGroup.length, 2);
  assert.equal(result.timeline.length, 1);
  assert.equal(result.timeline[0].periodLabel, '01 ธ.ค. 2569');
});
