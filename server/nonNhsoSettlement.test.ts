import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import type { PoolConnection } from 'mysql2/promise';
import {
  NON_NHSO_FUND_CATALOG,
  TRANSFER_PROOF_DOC_TYPES,
  getClaimDocChecklistForFund,
  getNonNhsoFundByKey,
  getOfficialDebtorAccountName,
  resolveFundMappings,
} from './nonNhsoFundCatalog.js';
import {
  MAX_ATTACHMENT_BYTES,
  deleteSettlementAttachment,
  getSettlementAttachmentFile,
  saveSettlementAttachment,
  validateAttachmentUploadInput,
} from './settlementAttachmentService.js';
import { OFFICIAL_CHART_OF_ACCOUNTS_54, normalizeAccountCode } from './officialReceivableConstants.js';
import { RECEIVABLE_RIGHT_MAPPINGS } from './receivableMapping.js';
import {
  buildSettlementJournal,
  classifyAgingBucket,
  computeVisitNetDebt,
  executeNonNhsoSettlement,
  voidSettlementBatch,
  type ExecuteNonNhsoSettlementPayload,
} from './receivableSettlementService.js';
import {
  validateRvpClaimPayload,
  saveRvpClaimRequest,
  listRvpClaimRequests,
  syncRvpClaimSettlementLink,
} from './rvpClaimRequestService.js';
import {
  extractRemittanceRowsFromMatrix,
  matchRemittanceRows,
  normalizeThaiOrIsoDate,
} from '../src/utils/nonNhsoRemittanceMatcher.js';
import type { NonNhsoCandidateItem } from '../src/services/hosxpService.js';

test('NON_NHSO_FUND_CATALOG contains 11 unique funds referencing valid official MOPH accounts', () => {
  assert.equal(NON_NHSO_FUND_CATALOG.length, 11);
  const keys = new Set(NON_NHSO_FUND_CATALOG.map((f) => f.key));
  assert.equal(keys.size, 11);

  const officialCodes = new Set(OFFICIAL_CHART_OF_ACCOUNTS_54.map((a) => normalizeAccountCode(a.code)));
  for (const fund of NON_NHSO_FUND_CATALOG) {
    assert.ok(fund.debtorCodes.length > 0, `${fund.key} should define debtorCodes`);
    for (const code of fund.debtorCodes) {
      assert.ok(officialCodes.has(normalizeAccountCode(code)), `${fund.key} code ${code} not in 54 accounts`);
    }
  }

  assert.equal(getNonNhsoFundByKey('act_rvp')?.key, 'ACT_RVP');
  assert.ok(getOfficialDebtorAccountName('1102050102.602').includes('พรบ.รถ'));
});

test('resolveFundMappings accurately separates SSS_DENTAL vs SSS_WCF and maps ACT_RVP, SSS_OUT_NET, PRIVATE_INS, ALIEN_FUND', () => {
  const actMappings = resolveFundMappings('ACT_RVP', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(actMappings.some((m) => m.hosxp_code === '36'));

  const dentalMappings = resolveFundMappings('SSS_DENTAL', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(dentalMappings.some((m) => m.hosxp_code === '31'));
  assert.ok(dentalMappings.every((m) => m.hosxp_name.includes('ทันตกรรม')));

  const wcfMappings = resolveFundMappings('SSS_WCF', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(wcfMappings.some((m) => m.hosxp_code === '33' || m.hosxp_code === '34'));
  assert.ok(!wcfMappings.some((m) => m.hosxp_code === '31'), 'SSS_WCF must exclude dental code 31');

  const outNetMappings = resolveFundMappings('SSS_OUT_NET', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(outNetMappings.some((m) => m.hosxp_code === '32'));
  assert.ok(outNetMappings.some((m) => m.hosxp_code === '35'));

  const insMappings = resolveFundMappings('PRIVATE_INS', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(insMappings.some((m) => m.hosxp_code === 'V1'));

  const alienMappings = resolveFundMappings('ALIEN_FUND', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(alienMappings.some((m) => m.hosxp_code === '37'));

  const stpMappings = resolveFundMappings('STP_STATELESS', RECEIVABLE_RIGHT_MAPPINGS);
  assert.ok(stpMappings.some((m) => m.hosxp_code === '46'));
});

test('buildSettlementJournal balances across full, writeoff_diff, partial, and bad_debt actions with official account names', () => {
  const { entries, isBalanced } = buildSettlementJournal([
    { debtor_code: '1102050102.602', claimable_amount: 1000, paid_amount: 1000, diff_amount: 0, settle_action: 'full' },
    { debtor_code: '1102050101.307', claimable_amount: 1200, paid_amount: 900, diff_amount: -300, settle_action: 'writeoff_diff' },
    { debtor_code: '1102050101.303', claimable_amount: 5000, paid_amount: 2000, diff_amount: 0, settle_action: 'partial' },
    { debtor_code: '1102050102.603', claimable_amount: 800, paid_amount: 0, diff_amount: -800, settle_action: 'bad_debt' },
  ]);

  assert.equal(isBalanced, true);
  const debitBank = entries.find((e) => e.type === 'DEBIT' && e.account_code === '1101010104.101');
  const debitDisallow = entries.find((e) => e.type === 'DEBIT' && e.account_code === '5103010102.101');
  const debitBadDebt = entries.find((e) => e.type === 'DEBIT' && e.account_code === '5104010101.101');
  assert.equal(debitBank?.amount, 3900);
  assert.equal(debitDisallow?.amount, 300);
  assert.equal(debitBadDebt?.amount, 800);

  // Partial payment credits AR only by paid_amount (2000), not 5000
  const creditOutNet = entries.find((e) => e.type === 'CREDIT' && e.account_code === '1102050101.303');
  assert.equal(creditOutNet?.amount, 2000);
  assert.ok(creditOutNet?.account_name.includes('ประกันสังคม'));
});

function nonNhsoHarness(failItems = false, legacyDebts: unknown[] = []) {
  const trace: string[] = [];
  let actor = '';
  let next = 0;
  let staged = 0;
  let saved = 0;
  let insertedBatchPayload: unknown[] = [];
  let insertedItemRows: unknown[][] = [];

  const createHosxpConnection = () => ({
    async query(sql: string) {
      if (sql.includes('FROM ovst o')) {
        return [[
          {
            vn: 'DEMO-VN-1',
            hn: 'DEMO-HN-1',
            cid: '1100100123456',
            patient_name: 'นายสมชาย ทดสอบ',
            service_date: '2026-12-10',
            pttype: '36',
            pttype_name: 'พรบ.ผู้ประสบภัยจากรถ',
            income: 1500,
            rcpt_money: 300,
          },
        ]];
      }
      if (sql.includes('FROM ipt i')) {
        return [[
          {
            an: 'DEMO-AN-1',
            vn: 'DEMO-VN-2',
            hn: 'DEMO-HN-2',
            cid: '1100100654321',
            patient_name: 'นางสมหญิง ทดสอบ',
            service_date: '2026-12-11',
            pttype: '36',
            pttype_name: 'พรบ.ผู้ประสบภัยจากรถ',
            income: 10000,
            rcpt_money: 0,
          },
        ]];
      }
      throw new Error(`unexpected hosxp query: ${sql}`);
    },
    release() {
      trace.push('hosxp_release');
    },
  }) as unknown as PoolConnection;

  const createRepstmConnection = () => ({
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.includes('RELEASE_LOCK')) return [[{}]];
      if (sql.includes('FROM receivable_settlement_item i')) {
        if (!saved) return [[]];
        return [[
          {
            batch_id: saved,
            settlement_no: 'STL-202612-0001',
            transfer_date: '2026-12-18',
            payer_type: 'ACT_RVP',
            statement_no: 'RVP-202612-001',
            bank_account: 'DEMO-BANK',
            total_claimable: 11200,
            total_received: 10900,
            total_diff: -300,
            patient_type: 'OPD',
            vn: 'DEMO-VN-1',
            an: null,
            claimable_amount: 1200,
            paid_amount: 1200,
            settle_action: 'full',
          },
          {
            batch_id: saved,
            settlement_no: 'STL-202612-0001',
            transfer_date: '2026-12-18',
            payer_type: 'ACT_RVP',
            statement_no: 'RVP-202612-001',
            bank_account: 'DEMO-BANK',
            total_claimable: 11200,
            total_received: 10900,
            total_diff: -300,
            patient_type: 'IPD',
            vn: 'DEMO-VN-2',
            an: 'DEMO-AN-1',
            claimable_amount: 10000,
            paid_amount: 9700,
            settle_action: 'writeoff_diff',
          },
        ]];
      }
      if (sql.includes('SELECT id FROM receivable_settlement_item')) {
        return [[{ id: 1 }, { id: 2 }]];
      }
      if (sql.includes('MAX(CAST')) return [[{ last_no: saved ? 1 : 0 }]];
      if (sql.includes('INSERT INTO receivable_settlement_batch')) {
        staged = ++next;
        insertedBatchPayload = values;
        actor = String(values[11]);
        return [{ insertId: staged }];
      }
      if (sql.includes('INSERT INTO receivable_settlement_item')) {
        if (failItems) throw new Error('synthetic non-nhso item error');
        insertedItemRows = values[0] as unknown[][];
        return [[]];
      }
      if (sql.includes("status = 'LOCKED'")) return [[]];
      if (sql.includes("m.ref_no = 'AUTO-MATCH'")) return [legacyDebts];
      if (sql.includes('FROM ar_subledger_item')) return [[]];
      throw new Error(`unexpected repstm query: ${sql}`);
    },
    async beginTransaction() { trace.push('begin'); },
    async commit() { saved = staged; trace.push('commit'); },
    async rollback() { staged = 0; trace.push('rollback'); },
    release() { trace.push('repstm_release'); },
  }) as unknown as PoolConnection;

  return {
    dependencies: {
      getRepstmConnection: async () => createRepstmConnection(),
      getHosxpConnection: async () => createHosxpConnection(),
      ensureTables: async () => {},
      syncRvpClaims: async () => {},
    },
    trace,
    actor: () => actor,
    saved: () => saved,
    batchPayload: () => insertedBatchPayload,
    itemRows: () => insertedItemRows,
  };
}

const samplePayload: ExecuteNonNhsoSettlementPayload = {
  fund_key: 'ACT_RVP',
  reference_doc_no: 'RVP-202612-001',
  transfer_date: '2026-12-18',
  bank_account: 'DEMO-BANK',
  items: [
    {
      patient_type: 'OPD',
      vn: 'DEMO-VN-1',
      claimable_amount: 1200,
      paid_amount: 1200,
      settle_action: 'full',
      external_ref: 'CLM-01',
    },
    {
      patient_type: 'IPD',
      an: 'DEMO-AN-1',
      claimable_amount: 10000,
      paid_amount: 9700,
      settle_action: 'writeoff_diff',
      external_ref: 'CLM-02',
    },
  ],
};

test('executeNonNhsoSettlement verifies HOSxP amounts, handles idempotent retries, and rolls back on errors', async () => {
  const h = nonNhsoHarness();
  const res = await executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', h.dependencies);
  assert.equal(res.settlement_no, 'STL-202612-0001');
  assert.equal(res.total_claimable, 11200);
  assert.equal(res.total_received, 10900);
  assert.equal(res.total_diff, -300);
  assert.equal(h.actor(), 'FINANCE-USER');
  assert.equal(h.batchPayload()[1], 'ACT_RVP');
  assert.equal(h.itemRows()[0][18], null, 'statement_record_id must be null for non-NHSO');

  // Idempotent retry
  const retry = await executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', h.dependencies);
  assert.equal(retry.duplicate, true);
  let synced = 0;
  const failed = await executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', { ...h.dependencies, syncSubledger: async () => { throw new Error('DEMO'); } });
  assert.match(String(failed.warning), /ปรับยอดลูกหนี้รายตัวไม่สำเร็จ/);
  const repaired = await executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', { ...h.dependencies, syncSubledger: async () => { synced += 1; } });
  assert.equal(repaired.warning, null);
  assert.equal(synced, 1);
  assert.equal(h.trace.filter((t) => t === 'commit').length, 1);

  // Conflicting duplicate subset must throw
  await assert.rejects(
    executeNonNhsoSettlement(
      { ...samplePayload, reference_doc_no: 'RVP-DIFFERENT', items: [samplePayload.items[0]] },
      'FINANCE-USER',
      h.dependencies
    ),
    /ถูกตัดลูกหนี้แล้ว/
  );

  // Tampered claimable amount must be rejected against HOSxP source
  const tampered = nonNhsoHarness();
  await assert.rejects(
    executeNonNhsoSettlement(
      {
        ...samplePayload,
        items: [{ ...samplePayload.items[0], claimable_amount: 9999 }],
      },
      'FINANCE-USER',
      tampered.dependencies
    ),
    /ยอดตั้งหนี้ต้นทางเปลี่ยนแปลง/
  );

  // Item insert failure rolls back batch
  const failing = nonNhsoHarness(true);
  await assert.rejects(
    executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', failing.dependencies),
    /synthetic non-nhso item error/
  );
  assert.equal(failing.saved(), 0);
  assert.ok(failing.trace.includes('rollback'));
});

test('nonNhsoRemittanceMatcher normalizes CE/BE/Excel dates and matches Exact/Strong/Weak/Unmatched rows', () => {
  assert.equal(normalizeThaiOrIsoDate('2026-12-18'), '2026-12-18');
  assert.equal(normalizeThaiOrIsoDate('18/12/2569'), '2026-12-18');
  assert.equal(normalizeThaiOrIsoDate('2569-12-18'), '2026-12-18');
  assert.equal(normalizeThaiOrIsoDate(46374), '2026-12-18');

  const candidates: NonNhsoCandidateItem[] = [
    {
      visit_key: 'OPD:V001',
      patient_type: 'OPD',
      vn: 'V001',
      an: null,
      hn: 'HN001',
      cid: '1100100000001',
      patient_name: 'คนไข้ ก',
      service_date: '2026-12-10',
      pttype: '36',
      pttype_name: 'พรบ.',
      hipdata_code: 'A9',
      debtor_code: '1102050102.602',
      debtor_name: 'ลูกหนี้ค่ารักษา - พรบ.รถ OP',
      revenue_code: '4301020104.602',
      total_income: 1000,
      patient_paid_amount: 0,
      claimable_amount: 1000,
      mapping_known: true,
      already_settled: false,
      partial_settled: false,
      remaining_amount: 1000,
      settled_no: null,
      already_settled_amount: 0,
      advisory_note: null,
    },
    {
      visit_key: 'IPD:A002',
      patient_type: 'IPD',
      vn: 'V002',
      an: 'A002',
      hn: 'HN002',
      cid: '1100100000002',
      patient_name: 'คนไข้ ข',
      service_date: '2026-12-11',
      pttype: '31',
      pttype_name: 'ทันตกรรม',
      hipdata_code: 'SSS',
      debtor_code: '1102050101.307',
      debtor_name: 'ลูกหนี้ค่ารักษาประกันสังคม - กองทุนทดแทน',
      revenue_code: '4301020106.311',
      total_income: 900,
      patient_paid_amount: 0,
      claimable_amount: 900,
      mapping_known: true,
      already_settled: false,
      partial_settled: false,
      remaining_amount: 900,
      settled_no: null,
      already_settled_amount: 0,
      advisory_note: null,
    },
    {
      visit_key: 'OPD:V003',
      patient_type: 'OPD',
      vn: 'V003',
      an: null,
      hn: 'HN003',
      cid: '1100100000003',
      patient_name: 'คนไข้ ค',
      service_date: '2026-12-12',
      pttype: '35',
      pttype_name: 'ประกันสังคมนอกเครือข่าย',
      hipdata_code: 'SSS',
      debtor_code: '1102050101.303',
      debtor_name: 'ลูกหนี้ค่ารักษาประกันสังคม OP - นอกเครือข่าย สังกัด สป.สธ.',
      revenue_code: '4301020106.307',
      total_income: 1500,
      patient_paid_amount: 0,
      claimable_amount: 1500,
      mapping_known: true,
      already_settled: false,
      partial_settled: false,
      remaining_amount: 1500,
      settled_no: null,
      already_settled_amount: 0,
      advisory_note: null,
    },
  ];

  const excelRows = [
    // Exact VN split across two rows (should sum to 950)
    { VN: 'V001', ยอดรับโอน: '600', เลขที่อ้างอิง: 'RVP-1' },
    { VN: 'V001', ยอดรับโอน: '350', เลขที่อ้างอิง: 'RVP-2' },
    // Strong match via HN + Thai BE date
    { HN: 'HN002', วันที่บริการ: '11/12/2569', ยอดรับโอน: '900', เลขที่อ้างอิง: 'DEN-1' },
    // Weak match via unique CID without date
    { CID: '1100100000003', ยอดรับโอน: '1200' },
    // Unmatched
    { HN: 'HN999', วันที่บริการ: '15/12/2569', ยอดรับโอน: '500' },
  ];

  const res = matchRemittanceRows(excelRows, candidates);
  assert.equal(res.summary.exactCount, 1);
  assert.equal(res.summary.strongCount, 1);
  assert.equal(res.summary.weakCount, 1);
  assert.equal(res.summary.unmatchedCount, 1);
  assert.equal(res.summary.totalMatchedAmount, 3050);
  assert.equal(res.matchedByVisitKey['OPD:V001'].paid_amount, 950);
  assert.equal(res.matchedByVisitKey['OPD:V001'].external_ref, 'RVP-1, RVP-2');
  assert.equal(res.matchedByVisitKey['IPD:A002'].match_level, 'strong');
  assert.equal(res.matchedByVisitKey['OPD:V003'].match_level, 'weak');
  assert.equal(res.unmatchedRows[0].hn, 'HN999');
});

test('executeNonNhsoSettlement supports multi-installment partial payments and blocks after final settlement', async () => {
  const settledItems: Array<{
    batch_id: number;
    settlement_no: string;
    transfer_date: string;
    payer_type: string;
    statement_no: string;
    bank_account: string;
    total_claimable: number;
    total_received: number;
    total_diff: number;
    patient_type: string;
    vn: string | null;
    an: string | null;
    claimable_amount: number;
    paid_amount: number;
    settle_action: string;
  }> = [];
  let batchSeq = 0;

  const deps = {
    ensureTables: async () => {},
    syncRvpClaims: async () => {},
    getHosxpConnection: async () =>
      ({
        async query(sql: string) {
          if (sql.includes('FROM ovst o')) {
            return [[
              {
                vn: 'PARTIAL-VN-1',
                hn: 'HN-P1',
                cid: '1100100999999',
                patient_name: 'ผู้ป่วย ผ่อนชำระ',
                service_date: '2026-12-01',
                pttype: '36',
                pttype_name: 'พรบ.รถ',
                income: 50000,
                rcpt_money: 0,
              },
            ]];
          }
          return [[]];
        },
        release() {},
      }) as unknown as PoolConnection,
    getRepstmConnection: async () => {
      let stagedItems: typeof settledItems = [];
      let pendingBatchMeta: any = null;
      return {
        async query(sql: string, values: unknown[] = []) {
          if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
          if (sql.includes('RELEASE_LOCK')) return [[{}]];
          if (sql.includes('FROM receivable_settlement_item i')) {
            return [settledItems];
          }
          if (sql.includes('SELECT id FROM receivable_settlement_item')) {
            const bId = Number(values[0]);
            return [settledItems.filter((x) => x.batch_id === bId).map((_, idx) => ({ id: idx + 1 }))];
          }
          if (sql.includes('MAX(CAST')) return [[{ last_no: batchSeq }]];
          if (sql.includes('INSERT INTO receivable_settlement_batch')) {
            batchSeq += 1;
            pendingBatchMeta = {
              batch_id: batchSeq,
              settlement_no: String(values[0]),
              payer_type: String(values[1]),
              statement_no: String(values[2]),
              transfer_date: String(values[3]),
              bank_account: String(values[4]),
              total_claimable: Number(values[5]),
              total_received: Number(values[6]),
              total_diff: Number(values[7]),
            };
            return [{ insertId: batchSeq }];
          }
          if (sql.includes('INSERT INTO receivable_settlement_item')) {
            const rows = values[0] as unknown[][];
            stagedItems = rows.map((r) => ({
              ...pendingBatchMeta,
              patient_type: String(r[1]),
              vn: r[2] ? String(r[2]) : null,
              an: r[3] ? String(r[3]) : null,
              claimable_amount: Number(r[13]),
              paid_amount: Number(r[14]),
              settle_action: String(r[16]),
            }));
            return [[]];
          }
          if (sql.includes("status = 'LOCKED'")) return [[]];
          if (sql.includes("m.ref_no = 'AUTO-MATCH'")) return [[]];
          if (sql.includes('FROM ar_subledger_item')) return [[]];
          throw new Error(`unexpected sql: ${sql}`);
        },
        async beginTransaction() {},
        async commit() {
          settledItems.push(...stagedItems);
        },
        async rollback() {
          stagedItems = [];
        },
        release() {},
      } as unknown as PoolConnection;
    },
  };

  // Installment 1: 30,000 partial out of 50,000
  const inst1 = await executeNonNhsoSettlement(
    {
      fund_key: 'ACT_RVP',
      reference_doc_no: 'RVP-INST-1',
      transfer_date: '2026-12-10',
      bank_account: 'DEMO-BANK',
      items: [
        {
          patient_type: 'OPD',
          vn: 'PARTIAL-VN-1',
          claimable_amount: 50000,
          paid_amount: 30000,
          settle_action: 'partial',
        },
      ],
    },
    'FINANCE-1',
    deps
  );
  assert.equal(inst1.total_received, 30000);
  assert.equal(inst1.total_diff, 0);

  // Same day and reference: a repeated click returns the first voucher, a further installment is recorded
  const sameDay = (claimable: number, paid: number) =>
    executeNonNhsoSettlement(
      {
        fund_key: 'ACT_RVP',
        reference_doc_no: 'RVP-INST-1',
        transfer_date: '2026-12-10',
        bank_account: 'DEMO-BANK',
        items: [{ patient_type: 'OPD', vn: 'PARTIAL-VN-1', claimable_amount: claimable, paid_amount: paid, settle_action: 'partial' }],
      },
      'FINANCE-1',
      deps
    );
  const repeated = await sameDay(50000, 30000);
  assert.equal(repeated.duplicate, true);
  assert.equal(repeated.settlement_no, inst1.settlement_no);
  await assert.rejects(sameDay(50000, 5000), /ยอดตั้งหนี้ต้นทางเปลี่ยนแปลง/);
  const further = await sameDay(20000, 5000);
  assert.equal(further.duplicate, undefined);
  assert.equal(further.total_received, 5000);
  assert.notEqual(further.settlement_no, inst1.settlement_no);
  settledItems.pop();

  // A partial payment must leave something outstanding
  await assert.rejects(sameDay(20000, 20000), /ยอดรับบางส่วนต้องน้อยกว่ายอดค้าง/);
  await assert.rejects(sameDay(20000, 26000), /ยอดรับบางส่วนต้องน้อยกว่ายอดค้าง/);
  assert.equal(settledItems.length, 1);
  assert.equal((await sameDay(20000, 19999.99)).total_received, 19999.99);
  settledItems.pop();

  // Installment 2: remaining 20,000 -> pay 18,000 writeoff_diff (-2,000)
  const inst2 = await executeNonNhsoSettlement(
    {
      fund_key: 'ACT_RVP',
      reference_doc_no: 'RVP-INST-2',
      transfer_date: '2026-12-18',
      bank_account: 'DEMO-BANK',
      items: [
        {
          patient_type: 'OPD',
          vn: 'PARTIAL-VN-1',
          claimable_amount: 20000,
          paid_amount: 18000,
          settle_action: 'writeoff_diff',
        },
      ],
    },
    'FINANCE-1',
    deps
  );
  assert.equal(inst2.total_claimable, 20000);
  assert.equal(inst2.total_received, 18000);
  assert.equal(inst2.total_diff, -2000);

  // Installment 3: must be blocked because installment 2 closed the case
  await assert.rejects(
    executeNonNhsoSettlement(
      {
        fund_key: 'ACT_RVP',
        reference_doc_no: 'RVP-INST-3',
        transfer_date: '2026-12-19',
        bank_account: 'DEMO-BANK',
        items: [
          {
            patient_type: 'OPD',
            vn: 'PARTIAL-VN-1',
            claimable_amount: 2000,
            paid_amount: 2000,
            settle_action: 'full',
          },
        ],
      },
      'FINANCE-1',
      deps
    ),
    /ถูกตัดลูกหนี้แล้ว/
  );
});

test('voidSettlementBatch marks batch as VOIDED and validates reason/state', async () => {
  const batches = new Map<number, { id: number; settlement_no: string; status: string; void_reason: string | null }>([
    [10, { id: 10, settlement_no: 'STL-202612-0010', status: 'ACTIVE', void_reason: null }],
    [11, { id: 11, settlement_no: 'STL-202612-0011', status: 'ACTIVE', void_reason: null }],
    [12, { id: 12, settlement_no: 'STL-202612-0012', status: 'ACTIVE', void_reason: null }],
  ]);
  let lockedRows: unknown[] = [];
  const reversals: unknown[][] = [];
  const released: unknown[] = [];
  let movedDebts: unknown[] = [];

  const deps = {
    ensureTables: async () => {},
    getRepstmConnection: async () =>
      ({
        async query(sql: string, values: unknown[] = []) {
          if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
          if (sql.includes('RELEASE_LOCK')) return [[{}]];
          if (sql.includes('FROM receivable_settlement_batch') && sql.includes('FOR UPDATE')) {
            const b = batches.get(Number(values[0]));
            return [b ? [b] : []];
          }
          if (sql.includes('UPDATE receivable_settlement_batch')) {
            const b = batches.get(Number(values[2]));
            if (b) {
              b.status = 'VOIDED';
              b.void_reason = String(values[1]);
            }
            return [{}];
          }
          if (sql.includes('UPDATE receivable_payment_usage')) {
            released.push(values[2]);
            return [{}];
          }
          if (sql.includes('debtor_code FROM receivable_settlement_item WHERE')) {
            return [[{ patient_type: 'OPD', vn: 'DEMO-VN-1', an: null, debtor_code: '1102050102.602' }]];
          }
          if (sql.includes('FROM ar_subledger_item WHERE')) return [movedDebts];
          if (sql.includes('FROM receivable_settlement_item i')) {
            return [[{ account_code: '1102050102.602', debit: 0, credit: 1000 }]];
          }
          if (sql.includes("p.status = 'LOCKED'")) return [lockedRows];
          if (sql.includes("status = 'OPEN' AND period_ym > ?")) return [[{ period_ym: '2027-01' }]];
          if (sql.includes('INSERT INTO ar_trial_balance_period')) return [{ insertId: 5 }];
          if (sql.includes('SELECT 1 AS found')) return [[{ found: 1 }]];
          if (sql.includes('FROM ar_trial_balance_period WHERE id')) {
            return [[{ id: 5, period_ym: '2027-01', period_label: 'NEXT', start_date: '2027-01-01', end_date: '2027-01-31', status: 'OPEN' }]];
          }
          if (sql.includes('INSERT INTO ar_trial_balance_manual_entry')) {
            reversals.push(values);
            return [{}];
          }
          throw new Error(`unexpected void sql: ${sql}`);
        },
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
      }) as unknown as PoolConnection,
  };

  await assert.rejects(voidSettlementBatch(10, 'ab', 'ADMIN', deps), /เหตุผลการยกเลิก/);
  await assert.rejects(voidSettlementBatch(999, 'ไม่พบรายการ', 'ADMIN', deps), /ไม่พบใบสำคัญ/);

  const res = await voidSettlementBatch(10, 'บันทึกผิดงวดบัญชี', 'ADMIN', deps);
  assert.equal(res.status, 'VOIDED');
  assert.equal(batches.get(10)?.status, 'VOIDED');

  assert.equal(res.reversal, null);
  assert.deepEqual(released, ['10'], 'the payment becomes usable again');
  assert.equal(reversals.length, 0);

  await assert.rejects(voidSettlementBatch(10, 'ซ้ำ', 'ADMIN', deps), /ถูกยกเลิกไปแล้ว/);

  // หนี้ถูกโอนไปบัญชีอื่นหลังรับเงิน ต้องโอนกลับก่อนจึงยกเลิกใบสำคัญได้
  movedDebts = [
    { id: 1, visit_key: 'OPD:DEMO-VN-1', patient_type: 'OPD', vn: 'DEMO-VN-1', an: null, account_code: '1102050102.602', status: 'WRITTEN_OFF' },
  ];
  await assert.rejects(voidSettlementBatch(11, 'ยกเลิกหลังโอนหนี้', 'ADMIN', deps), /ยกเลิกใบสำคัญไม่ได้/);
  assert.equal(batches.get(11)?.status, 'ACTIVE');
  movedDebts = [];

  // Counted in a locked month: the locked total stays and the debt returns in the open month
  lockedRows = [{ period_ym: '2026-12', period_label: 'LOCKED-MONTH', counted: 1 }];
  const late = await voidSettlementBatch(11, 'ยกเลิกหลังปิดงวด', 'ADMIN', deps);
  assert.equal(late.reversal?.reversal_period_ym, '2027-01');
  assert.equal(reversals.length, 1);
  assert.deepEqual(reversals[0].slice(0, 4), [5, '1102050102.602', 'MANUAL_DEBIT', 1000]);
  assert.equal(reversals[0][6], 'REV:STL-202612-0011');

  // Recorded after the lock, so never part of the locked total: nothing to reverse
  lockedRows = [{ period_ym: '2026-12', period_label: 'LOCKED-MONTH', counted: 0 }];
  const unsynced = await voidSettlementBatch(12, 'บันทึกหลังล็อก', 'ADMIN', { ...deps, syncSubledger: async () => { throw new Error('DEMO'); } });
  assert.equal(unsynced.reversal, null);
  assert.equal(unsynced.status, 'VOIDED');
  assert.match(String(unsynced.warning), /STL-202612-0012 มีผลแล้ว/);
  assert.equal(reversals.length, 1);
});

test('classifyAgingBucket and extractRemittanceRowsFromMatrix handle report headers and footer totals', () => {
  assert.equal(classifyAgingBucket(0), '0_30');
  assert.equal(classifyAgingBucket(30), '0_30');
  assert.equal(classifyAgingBucket(45), '31_60');
  assert.equal(classifyAgingBucket(90), '61_90');
  assert.equal(classifyAgingBucket(180), '91_180');
  assert.equal(classifyAgingBucket(181), 'over_180');

  const matrix: unknown[][] = [
    ['รายงานสรุปการโอนเงินชดเชยค่ารักษาพยาบาล'],
    ['โรงพยาบาลตัวอย่าง'],
    ['งวดประจำเดือน ธันวาคม 2569'],
    [''],
    ['ลำดับ', 'HN', 'VN', 'วันที่บริการ', 'ยอดรับโอน', 'เลขที่อ้างอิง'],
    [1, '000123', '691201001', '01/12/2569', '1,500.00', 'RVP-99'],
    [2, '000456', '691202002', '02/12/2569', '900.00', 'RVP-100'],
    ['', '', '', 'รวมทั้งสิ้น', '2,400.00', ''],
  ];

  const extracted = extractRemittanceRowsFromMatrix(matrix);
  assert.equal(extracted.headerRowIndex, 4);
  assert.equal(extracted.skippedFooterRows, 1);
  assert.equal(extracted.rows.length, 2);
  assert.equal(extracted.rows[0]['HN'], '000123');
  assert.equal(extracted.rows[1]['ยอดรับโอน'], '900.00');
});

test('getClaimDocChecklistForFund defines required documents for ACT_RVP and PRIVATE_INS', () => {
  assert.ok(TRANSFER_PROOF_DOC_TYPES.some((d) => d.code === 'TRANSFER_SLIP' && d.required));

  const rvp = getClaimDocChecklistForFund('ACT_RVP');
  assert.equal(rvp.filter((d) => d.required).length, 6);
  assert.ok(rvp.some((d) => d.code === 'RVP_POLICY'));
  assert.ok(rvp.some((d) => d.code === 'RVP_POLICE_REPORT'));

  const ins = getClaimDocChecklistForFund('PRIVATE_INS');
  assert.equal(ins.filter((d) => d.required).length, 6);
  assert.ok(ins.some((d) => d.code === 'INS_CLAIM_FORM'));
  assert.ok(ins.some((d) => d.code === 'INS_CONSENT'));

  const other = getClaimDocChecklistForFund('SSS_OUT_NET');
  assert.ok(other.length >= 4);
});

test('validateAttachmentUploadInput enforces allowed MIME, size limit, and target identifiers', () => {
  const validPdf = Buffer.from('%PDF-1.4 synthetic test pdf').toString('base64');
  const validated = validateAttachmentUploadInput({
    scope: 'VISIT',
    fund_key: 'ACT_RVP',
    patient_type: 'OPD',
    vn: 'VN-001',
    hn: 'HN-001',
    doc_type: 'RVP_POLICY',
    doc_label: 'สำเนาหน้ากรมธรรม์',
    original_filename: 'policy.pdf',
    mime_type: 'application/pdf',
    content_base64: `data:application/pdf;base64,${validPdf}`,
  });
  assert.equal(validated.scope, 'VISIT');
  assert.equal(validated.ext, '.pdf');
  assert.equal(validated.sha256.length, 64);

  assert.throws(
    () =>
      validateAttachmentUploadInput({
        scope: 'BATCH',
        original_filename: 'slip.png',
        mime_type: 'image/png',
        content_base64: validPdf,
      }),
    /รหัสใบสำคัญ/
  );

  assert.throws(
    () =>
      validateAttachmentUploadInput({
        scope: 'BATCH',
        settlement_batch_id: 1,
        original_filename: 'evil.exe',
        mime_type: 'application/x-msdownload',
        content_base64: validPdf,
      }),
    /รองรับเฉพาะไฟล์/
  );

  const overLimitBase64 = Buffer.alloc(MAX_ATTACHMENT_BYTES + 10, 65).toString('base64');
  assert.throws(
    () =>
      validateAttachmentUploadInput({
        scope: 'BATCH',
        settlement_batch_id: 1,
        original_filename: 'huge.pdf',
        mime_type: 'application/pdf',
        content_base64: overLimitBase64,
      }),
    /ขนาดไฟล์เกิน/
  );
});

test('saveSettlementAttachment, getSettlementAttachmentFile, and deleteSettlementAttachment manage disk files safely', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fdh-attach-test-'));
  const storedRows = new Map<number, Record<string, unknown>>();
  let nextId = 0;

  const deps = {
    uploadRoot: tempDir,
    ensureTables: async () => {},
    getRepstmConnection: async () =>
      ({
        async query(sql: string, values: unknown[] = []) {
          if (sql.includes('SELECT id FROM receivable_settlement_batch')) {
            return Number(values[0]) === 5 ? [[{ id: 5 }]] : [[]];
          }
          if (sql.includes('INSERT INTO receivable_settlement_attachment')) {
            nextId += 1;
            const row = {
              id: nextId,
              scope: values[0],
              settlement_batch_id: values[1],
              fund_key: values[2],
              patient_type: values[3],
              vn: values[4],
              an: values[5],
              hn: values[6],
              doc_type: values[7],
              doc_label: values[8],
              original_filename: values[9],
              stored_filename: values[10],
              storage_rel_path: values[11],
              mime_type: values[12],
              file_size: values[13],
              sha256: values[14],
              notes: values[15],
              uploaded_by: values[16],
              created_at: '2026-12-18 08:45',
            };
            storedRows.set(nextId, row);
            return [{ insertId: nextId }];
          }
          if (sql.includes('FROM receivable_settlement_attachment') && sql.includes('WHERE id = ?')) {
            const row = storedRows.get(Number(values[0]));
            return [row ? [row] : []];
          }
          if (sql.includes('DELETE FROM receivable_settlement_attachment')) {
            storedRows.delete(Number(values[0]));
            return [{}];
          }
          throw new Error(`unexpected attachment sql: ${sql}`);
        },
        release() {},
      }) as unknown as PoolConnection,
  };

  try {
    const sampleContent = Buffer.from('synthetic slip image bytes');
    const saved = await saveSettlementAttachment(
      {
        scope: 'BATCH',
        settlement_batch_id: 5,
        fund_key: 'ACT_RVP',
        doc_type: 'TRANSFER_SLIP',
        doc_label: 'สลิปโอนเงิน',
        original_filename: 'slip-ktb.png',
        mime_type: 'image/png',
        content_base64: sampleContent.toString('base64'),
        notes: 'งวด 1',
      },
      'FINANCE-TEST',
      deps
    );
    assert.equal(saved.id, 1);
    assert.equal(saved.file_size, sampleContent.length);

    const fetched = await getSettlementAttachmentFile(saved.id, deps);
    const diskBytes = await fs.readFile(fetched.absolutePath);
    assert.equal(diskBytes.toString(), 'synthetic slip image bytes');

    // Path traversal guard check
    storedRows.set(99, {
      ...storedRows.get(saved.id)!,
      id: 99,
      storage_rel_path: '../../etc/passwd',
    });
    await assert.rejects(getSettlementAttachmentFile(99, deps), /เส้นทางไฟล์ไม่ถูกต้อง/);

    await deleteSettlementAttachment(saved.id, 'FINANCE-TEST', deps);
    await assert.rejects(fs.access(fetched.absolutePath));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('validateRvpClaimPayload validates visit keys, amounts, benefit types, and maps RVP debtor account', () => {
  assert.throws(
    () =>
      validateRvpClaimPayload({
        patient_type: 'OPD',
        vn: '',
        hn: '0001234',
        patient_name: 'นาย ทดสอบ',
        requested_amount: 1000,
      }),
    /VN/
  );

  assert.throws(
    () =>
      validateRvpClaimPayload({
        patient_type: 'IPD',
        an: 'AN001',
        hn: '0001234',
        patient_name: 'นาย ทดสอบ',
        requested_amount: 0,
        status: 'SUBMITTED',
      }),
    /มากกว่า 0/
  );

  const valid = validateRvpClaimPayload({
    patient_type: 'OPD',
    vn: '691218001',
    hn: '0001234',
    patient_name: 'นาย สมชาย ตัวอย่าง',
    vstdate: '2026-12-18',
    pttype: '36',
    accident_date: '2026-12-18',
    vehicle_plate: 'กข 1234',
    policy_no: 'POL-999',
    insurance_company: 'บริษัท กลางคุ้มครองผู้ประสบภัยจากรถ จำกัด',
    claim_benefit_type: 'INITIAL_30K',
    total_hospital_charge: 18500,
    paid_by_patient: 500,
    requested_amount: 18000,
    status: 'SUBMITTED',
  });

  assert.equal(valid.debtor_account_code, '1102050102.602');
  assert.equal(valid.requested_amount, 18000);
  assert.equal(valid.status, 'SUBMITTED');
});

test('saveRvpClaimRequest generates sequential claim_doc_no, upserts active visit claim, and syncs settlement link', async () => {
  const claimRows: Array<Record<string, any>> = [];
  let seqId = 0;

  const mockConn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('SELECT *') && sql.includes('FROM receivable_rvp_claim_request') && sql.includes('patient_type = ?')) {
        const pt = String(params[0]);
        const idVal = String(params[1]);
        const found = claimRows.filter(
          (r) => r.patient_type === pt && (pt === 'IPD' ? r.an : r.vn) === idVal && r.status !== 'CANCELLED'
        );
        return [found];
      }
      if (sql.includes('FROM receivable_settlement_item i')) {
        return [[{ settled_amount: 12000, latest_batch_id: 55 }]];
      }
      if (sql.includes('SELECT settlement_no FROM receivable_settlement_batch')) {
        return [[{ settlement_no: 'STL-2612-0055' }]];
      }
      if (sql.includes('SELECT claim_doc_no')) {
        const last = claimRows[claimRows.length - 1];
        return [last ? [{ claim_doc_no: last.claim_doc_no }] : []];
      }
      if (sql.includes('INSERT INTO receivable_rvp_claim_request')) {
        seqId += 1;
        const row = {
          id: seqId,
          claim_doc_no: params[0],
          patient_type: params[1],
          vn: params[2],
          an: params[3],
          hn: params[4],
          cid: params[5],
          patient_name: params[6],
          vstdate: params[7],
          dchdate: params[8],
          pttype: params[9],
          pttype_name: params[10],
          debtor_account_code: params[11],
          debtor_account_name: params[12],
          accident_date: params[13],
          accident_place: params[14],
          vehicle_plate: params[15],
          policy_no: params[16],
          insurance_company: params[17],
          rvp_claim_ref: params[18],
          claim_benefit_type: params[19],
          total_hospital_charge: params[20],
          paid_by_patient: params[21],
          requested_amount: params[22],
          approved_amount: params[23],
          settled_amount: params[24],
          settlement_batch_id: params[25],
          settlement_no: params[26],
          status: params[27],
          pdx: params[28],
          pdx_name: params[29],
          clinical_summary: params[30],
          note: params[31],
          created_by: params[32],
          updated_by: params[33],
          submitted_at: '2026-12-18 10:00:00',
          created_at: '2026-12-18 10:00:00',
          updated_at: '2026-12-18 10:00:00',
        };
        claimRows.push(row);
        return [{ insertId: seqId }];
      }
      if (sql.includes('UPDATE receivable_rvp_claim_request')) {
        const id = Number(params[params.length - 1]);
        const row = claimRows.find((r) => r.id === id);
        if (row) {
          row.requested_amount = params[18];
          row.status = params[23];
          row.note = params[27];
        }
        return [{}];
      }
      if (sql.includes('SELECT * FROM receivable_rvp_claim_request WHERE id = ?')) {
        const id = Number(params[0]);
        return [claimRows.filter((r) => r.id === id)];
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  } as unknown as PoolConnection;

  const deps = {
    getRepstmConnection: async () => mockConn,
    ensureTables: async () => {},
  };

  const created = await saveRvpClaimRequest(
    {
      patient_type: 'OPD',
      vn: '6912180099',
      hn: '0009999',
      patient_name: 'นาง ทดสอบ เบิกพรบ',
      vstdate: '2026-12-18',
      pttype: '36',
      requested_amount: 15000,
      status: 'SUBMITTED',
    },
    'FINANCE-TEST',
    deps
  );

  assert.equal(created.claim_doc_no, 'RVP-202612-0001');
  assert.equal(created.settled_amount, 12000);
  assert.equal(created.settlement_no, 'STL-2612-0055');
  assert.equal(created.status, 'PARTIAL_SETTLED');

  // Update same visit lowers requested_amount to 12000 -> becomes SETTLED without duplicating row
  const updated = await saveRvpClaimRequest(
    {
      patient_type: 'OPD',
      vn: '6912180099',
      hn: '0009999',
      patient_name: 'นาง ทดสอบ เบิกพรบ',
      vstdate: '2026-12-18',
      pttype: '36',
      requested_amount: 12000,
      status: 'SUBMITTED',
    },
    'FINANCE-TEST',
    deps
  );

  assert.equal(claimRows.length, 1);
  assert.equal(updated.claim_doc_no, 'RVP-202612-0001');
  assert.equal(updated.status, 'SETTLED');
});

test('syncRvpClaimSettlementLink updates claim status on settlement and reverts on void', async () => {
  let activePaidSum = 10000;
  let activeBatchId: number | null = 88;
  let activeSettlementNo: string | null = 'STL-2612-0088';
  const claimState = {
    id: 5,
    requested_amount: 20000,
    settled_amount: 0,
    settlement_batch_id: null as number | null,
    settlement_no: null as string | null,
    status: 'SUBMITTED',
  };

  const mockConn = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('FROM receivable_settlement_item i')) {
        return [[{ settled_amount: activePaidSum, latest_batch_id: activeBatchId }]];
      }
      if (sql.includes('SELECT settlement_no FROM receivable_settlement_batch')) {
        return [activeSettlementNo ? [{ settlement_no: activeSettlementNo }] : []];
      }
      if (sql.includes('SELECT id, requested_amount, status')) {
        return [[claimState]];
      }
      if (sql.includes('UPDATE receivable_rvp_claim_request')) {
        claimState.settled_amount = Number(params[0]);
        claimState.settlement_batch_id = params[1] as number | null;
        claimState.settlement_no = params[2] as string | null;
        claimState.status = String(params[3]);
        return [{}];
      }
      throw new Error(`unexpected sync sql: ${sql}`);
    },
  } as unknown as PoolConnection;

  // Partial settlement -> PARTIAL_SETTLED
  await syncRvpClaimSettlementLink(mockConn, [{ patient_type: 'OPD', vn: 'VN-SYNC-1' }]);
  assert.equal(claimState.status, 'PARTIAL_SETTLED');
  assert.equal(claimState.settled_amount, 10000);
  assert.equal(claimState.settlement_no, 'STL-2612-0088');

  // Full settlement -> SETTLED
  activePaidSum = 20000;
  await syncRvpClaimSettlementLink(mockConn, [{ patient_type: 'OPD', vn: 'VN-SYNC-1' }]);
  assert.equal(claimState.status, 'SETTLED');
  assert.equal(claimState.settled_amount, 20000);

  // Batch voided -> activePaidSum drops to 0 -> reverts to SUBMITTED
  activePaidSum = 0;
  activeBatchId = null;
  activeSettlementNo = null;
  await syncRvpClaimSettlementLink(mockConn, [{ patient_type: 'OPD', vn: 'VN-SYNC-1' }]);
  assert.equal(claimState.status, 'SUBMITTED');
  assert.equal(claimState.settled_amount, 0);
  assert.equal(claimState.settlement_no, null);
});

test('listRvpClaimRequests enriches records with visit attachment counts and doc_types', async () => {
  const mockConn = {
    release() {},
    async query(sql: string) {
      if (sql.includes('FROM receivable_rvp_claim_request')) {
        return [[
          {
            id: 1,
            claim_doc_no: 'RVP-202612-0001',
            patient_type: 'OPD',
            vn: '6912180001',
            an: null,
            hn: '0001001',
            cid: '1100100111222',
            patient_name: 'นาย ทดสอบ เอกสาร',
            vstdate: '2026-12-18',
            accident_date: '2026-12-18',
            claim_benefit_type: 'INITIAL_30K',
            total_hospital_charge: 12000,
            paid_by_patient: 0,
            requested_amount: 12000,
            settled_amount: 0,
            status: 'SUBMITTED',
            created_by: 'FINANCE',
          },
          {
            id: 2,
            claim_doc_no: 'RVP-202612-0002',
            patient_type: 'IPD',
            vn: '6912180002',
            an: '6900011',
            hn: '0001002',
            cid: '1100100111333',
            patient_name: 'นาง ทดสอบ สอง',
            vstdate: '2026-12-17',
            accident_date: '2026-12-17',
            claim_benefit_type: 'INITIAL_30K',
            total_hospital_charge: 28000,
            paid_by_patient: 0,
            requested_amount: 28000,
            settled_amount: 0,
            status: 'DRAFT',
            created_by: 'FINANCE',
          },
        ]];
      }
      if (sql.includes('FROM receivable_settlement_attachment')) {
        return [[
          { patient_type: 'OPD', vn: '6912180001', an: null, doc_type: 'ID_CARD' },
          { patient_type: 'OPD', vn: '6912180001', an: null, doc_type: 'RVP_POLICY' },
          { patient_type: 'OPD', vn: '6912180001', an: null, doc_type: 'ID_CARD' },
        ]];
      }
      throw new Error(`unexpected listRvpClaimRequests sql: ${sql}`);
    },
  } as unknown as PoolConnection;

  const list = await listRvpClaimRequests(
    { keyword: 'ทดสอบ' },
    { getRepstmConnection: async () => mockConn, ensureTables: async () => {} }
  );

  assert.equal(list.length, 2);
  assert.equal(list[0].doc_count, 3);
  assert.deepEqual(list[0].doc_types, ['ID_CARD', 'RVP_POLICY']);
  assert.equal(list[1].doc_count, 0);
  assert.deepEqual(list[1].doc_types, []);
});

test('executeNonNhsoSettlement refuses a visit whose first-version auto-match credit is still active', async () => {
  const debt = { id: 1, account_code: '1102050102.802', patient_type: 'OPD', vn: 'DEMO-VN-1', an: null, notes: '[AutoMatch STM DEMO-1]' };
  const h = nonNhsoHarness(false, [debt]);
  await assert.rejects(executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', h.dependencies), /DEMO-VN-1.*Auto-Match รุ่นแรก/);
  assert.equal(h.saved(), 0);
  assert.ok(h.trace.includes('rollback'));
  const other = nonNhsoHarness(false, [{ ...debt, vn: 'DEMO-VN-9' }]);
  await executeNonNhsoSettlement(samplePayload, 'FINANCE-USER', other.dependencies);
  assert.equal(other.saved(), 1);
});

test('executeNonNhsoSettlement deducts discount_money from the debt, as monthly posting does', async () => {
  assert.equal(computeVisitNetDebt({ income: 1000, rcpt_money: 0, discount_money: 0 }), 1000);
  assert.equal(computeVisitNetDebt({ income: '1000.00', rcpt_money: '250.50', discount_money: '100.25' }), 649.25);
  assert.equal(computeVisitNetDebt({ income: 1000, discount_money: 1000 }), 0);
  assert.equal(computeVisitNetDebt({ income: 1000, rcpt_money: 600, discount_money: 600 }), 0);

  const discounted = () => {
    const h = nonNhsoHarness();
    const getHosxpConnection = async () =>
      ({
        async query(sql: string) {
          assert.ok(sql.includes('discount_money'), 'source query must read discount_money');
          const visit = { hn: 'DEMO-HN', cid: null, patient_name: 'DEMO', service_date: '2026-12-10', pttype: '36', pttype_name: 'DEMO' };
          return sql.includes('FROM ovst o')
            ? [[{ ...visit, vn: 'DEMO-VN-1', income: 1500, rcpt_money: 300, discount_money: 100 }]]
            : [[{ ...visit, an: 'DEMO-AN-1', vn: 'DEMO-VN-2', income: 10000, rcpt_money: 0, discount_money: 500 }]];
        },
        release() {},
      }) as unknown as PoolConnection;
    return { h, dependencies: { ...h.dependencies, getHosxpConnection } };
  };
  const items = [
    { ...samplePayload.items[0], claimable_amount: 1100, paid_amount: 1100, settle_action: 'full' as const },
    { ...samplePayload.items[1], claimable_amount: 9500, paid_amount: 9500, settle_action: 'full' as const },
  ];

  const ok = discounted();
  const res = await executeNonNhsoSettlement({ ...samplePayload, items }, 'FINANCE-USER', ok.dependencies);
  assert.equal(res.total_claimable, 10600);
  assert.equal(res.total_diff, 0);

  // The gross amount (before discount) is no longer accepted
  const gross = discounted();
  await assert.rejects(
    executeNonNhsoSettlement({ ...samplePayload, items: [{ ...items[0], claimable_amount: 1200 }, items[1]] }, 'FINANCE-USER', gross.dependencies),
    /ยอดตั้งหนี้ต้นทางเปลี่ยนแปลง/
  );
  assert.equal(gross.h.saved(), 0);
});
