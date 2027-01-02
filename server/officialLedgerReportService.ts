/**
 * แบบราชการที่ 1, 3 และ 4 จากทะเบียนลูกหนี้ชุดเดียวกับงบทดลอง
 * อ่านอย่างเดียว ไม่สร้างงวดและไม่คำนวณยอดใหม่
 */
import { getRepstmConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import { getHospitalInfo } from './receivableReportService.js';
import { OFFICIAL_CHART_OF_ACCOUNTS_54, normalizeAccountCode } from './officialReceivableConstants.js';
import { rollUpToOfficial54Code } from './arUnifiedWorkflowService.js';
import { computeLedgerRegisterRow, loadLedgerDebts, type LedgerMovement, type LedgerRegisterRow } from './arLedgerHistory.js';
import {
  calculateFiscalPeriod,
  type AgingForm1Item,
  type AgingForm1Result,
  type FiscalPeriodInfo,
  type IpdControlForm4Result,
  type IpdControlForm4Row,
  type OpdControlForm3Result,
  type OpdControlForm3Row,
} from './officialReceivableReportService.js';

type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

/** เทียบรายงานกับงบทดลองของเดือนเดียวกัน */
export interface LedgerTieOut {
  /** null = ยังไม่มีงวดนี้ในงบทดลอง */
  period_status: 'OPEN' | 'LOCKED' | null;
  control_closing: number;
  itemized_closing: number;
  /** งบทดลอง − รายตัว */
  difference: number;
  note: string;
}

const roundMoney = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round((num + Number.EPSILON) * 100) / 100 : 0;
};
const text = (value: unknown): string => String(value ?? '').trim();
const thaiDate = (iso: string): string => {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${Number(year) + 543}` : '';
};

const loadControl = async (
  connection: QueryConnection,
  periodYm: string
): Promise<{ status: 'OPEN' | 'LOCKED' | null; closing: Map<string, number> }> => {
  const [rows] = await connection.query(
    `SELECT p.status, l.account_code, l.closing_balance
     FROM ar_trial_balance_period p LEFT JOIN ar_trial_balance_line l ON l.period_id = p.id
     WHERE p.period_ym = ?`,
    [periodYm]
  );
  const list = (rows || []) as any[];
  const closing = new Map<string, number>();
  for (const r of list) {
    const code = normalizeAccountCode(text(r.account_code));
    if (code) closing.set(code, roundMoney((closing.get(code) || 0) + roundMoney(r.closing_balance)));
  }
  return { status: list.length === 0 ? null : text(list[0].status) === 'LOCKED' ? 'LOCKED' : 'OPEN', closing };
};

const buildTieOut = (status: LedgerTieOut['period_status'], control: number, itemized: number): LedgerTieOut => {
  const difference = roundMoney(control - itemized);
  return {
    period_status: status,
    control_closing: roundMoney(control),
    itemized_closing: roundMoney(itemized),
    difference,
    note:
      status === null
        ? 'ยังไม่มีงวดนี้ในงบทดลอง กรุณาตั้งลูกหนี้ของเดือนนี้ก่อน'
        : Math.abs(difference) < 0.01
          ? 'ยอดรายตัวตรงกับงบทดลอง'
          : difference > 0
            ? 'งบทดลองมีมากกว่ารายตัว มักเป็นยอดยกมาที่ยังไม่มีรายชื่อผู้ป่วย'
            : 'รายตัวมีมากกว่างบทดลอง ให้ตรวจยอดยกมาและรายการตั้งซ้ำในขั้นตอน 3',
  };
};

const withConnection = async <T>(
  work: (connection: QueryConnection) => Promise<T>,
  existing?: QueryConnection
): Promise<T> => {
  if (existing) return work(existing);
  await ensureRepstmTables();
  const connection = await getRepstmConnection();
  try {
    return await work(connection);
  } finally {
    connection.release();
  }
};

const resolvePeriod = (month?: unknown, yearBE?: unknown): { period: FiscalPeriodInfo; ym: string } => {
  const period = calculateFiscalPeriod(month, yearBE);
  return { period, ym: period.startDate.slice(0, 7) };
};

const accountLabel = (filter: string, fallback: string): string =>
  filter === 'ALL' ? fallback : OFFICIAL_CHART_OF_ACCOUNTS_54.find((a) => a.code === filter)?.name || filter;

const matchesAccount = (code: string, filter: string): boolean =>
  filter === 'ALL' || code === filter || rollUpToOfficial54Code(code) === filter;

/** แบบที่ 1 มูลค่ารวมต้องเท่างบทดลอง ส่วนที่ไม่มีรายตัวแยกเป็นช่องไม่ทราบอายุ */
export async function getLedgerAgingReport(
  month?: unknown,
  yearBE?: unknown,
  existing?: QueryConnection
): Promise<AgingForm1Result> {
  const { period, ym } = resolvePeriod(month, yearBE);
  const hospital = await getHospitalInfo();
  return withConnection(async (connection) => {
    const control = await loadControl(connection, ym);
    const debts = control.status ? await loadLedgerDebts(connection, ym) : [];
    const stats = new Map<string, { count: number; total: number; tiers: number[] }>();
    const cutoff = Date.parse(period.endDate);
    for (const debt of debts) {
      const row = computeLedgerRegisterRow(debt, { start: period.startDate, end: period.endDate });
      if (!row || Math.abs(row.closing) < 0.01) continue;
      const code = rollUpToOfficial54Code(debt.account_code);
      const stat = stats.get(code) || { count: 0, total: 0, tiers: [0, 0, 0, 0, 0, 0] };
      const age = Math.max(0, Math.round((cutoff - Date.parse(debt.service_date)) / 86400000));
      const tier = [30, 60, 90, 180, 365].findIndex((limit) => age <= limit);
      stat.count += 1;
      stat.total = roundMoney(stat.total + row.closing);
      const index = tier === -1 ? 5 : tier;
      stat.tiers[index] = roundMoney(stat.tiers[index] + row.closing);
      stats.set(code, stat);
    }
    const closingByParent = new Map<string, number>();
    for (const [code, amount] of control.closing) {
      const parent = rollUpToOfficial54Code(code);
      closingByParent.set(parent, roundMoney((closingByParent.get(parent) || 0) + amount));
    }
    const known = new Set(OFFICIAL_CHART_OF_ACCOUNTS_54.map((a) => a.code));
    const extra = [...new Set([...closingByParent.keys(), ...stats.keys()])]
      .filter((code) => !known.has(code) && ((closingByParent.get(code) || 0) !== 0 || stats.has(code)))
      .map((code, index) => ({ code, order: 100 + index, name: 'บัญชีนอกผัง 54', isIpd: false }));
    const items: AgingForm1Item[] = [...OFFICIAL_CHART_OF_ACCOUNTS_54, ...extra].map((acc) => {
      const stat = stats.get(acc.code) || { count: 0, total: 0, tiers: [0, 0, 0, 0, 0, 0] };
      const total = closingByParent.get(acc.code) || 0;
      return {
        code: acc.code,
        order: acc.order,
        name: acc.name,
        isIpd: acc.isIpd,
        caseCount: stat.count,
        totalValue: total,
        le30Days: stat.tiers[0],
        gt30Days: roundMoney(stat.total - stat.tiers[0]),
        days31To60: stat.tiers[1],
        days61To90: stat.tiers[2],
        days91To180: stat.tiers[3],
        days181To365: stat.tiers[4],
        gt365Days: stat.tiers[5],
        unagedAmount: roundMoney(total - stat.total),
      };
    });
    const sum = (key: keyof AgingForm1Item) =>
      roundMoney(items.reduce((total, item) => total + Number(item[key] || 0), 0));
    const totalValue = sum('totalValue');
    const unaged = sum('unagedAmount');
    return {
      period,
      hospitalName: hospital.hospitalName,
      source: 'LEDGER' as const,
      tie_out: buildTieOut(control.status, totalValue, totalValue - unaged),
      items,
      totals: {
        caseCount: sum('caseCount'),
        totalValue,
        le30Days: sum('le30Days'),
        gt30Days: sum('gt30Days'),
        days31To60: sum('days31To60'),
        days61To90: sum('days61To90'),
        days91To180: sum('days91To180'),
        days181To365: sum('days181To365'),
        gt365Days: sum('gt365Days'),
        unagedAmount: unaged,
      },
    };
  }, existing);
}

const REGISTER_KEYS = [
  'broughtForward', 'monthlyAmount', 'balance1', 'claimedAmount', 'adjAdd', 'adjSub', 'balance2', 'stmCompensation',
  'stmVariance', 'stmUnclaimable', 'varianceHigh', 'varianceLow', 'balance3', 'settleDebtCut', 'accruedRevenue',
  'balance4', 'carriedForward',
] as const;
type RegisterKey = (typeof REGISTER_KEYS)[number];

const toRegisterValues = (row: LedgerRegisterRow): Record<RegisterKey, number> => {
  const balance1 = roundMoney(row.opening + row.posted);
  const balance2 = roundMoney(balance1 + row.adjust_add - row.adjust_sub);
  const balance3 = roundMoney(balance2 - row.fund_receipt - row.under);
  const balance4 = roundMoney(balance3 - row.direct_receipt);
  return {
    broughtForward: row.opening,
    monthlyAmount: row.posted,
    balance1,
    claimedAmount: balance1,
    adjAdd: row.adjust_add,
    adjSub: row.adjust_sub,
    balance2,
    stmCompensation: row.fund_receipt,
    stmVariance: row.fund_receipt > 0 || row.under > 0 ? balance3 : 0,
    stmUnclaimable: row.under,
    varianceHigh: row.fund_receipt > 0 ? row.debt.over_amount : 0,
    varianceLow: row.under,
    balance3,
    settleDebtCut: row.direct_receipt,
    accruedRevenue: 0,
    balance4,
    carriedForward: balance4,
  };
};

const reasonOf = (row: LedgerRegisterRow): string => {
  if (Math.abs(row.closing) < 0.01) return row.docs.adjust?.doc_no === 'ตัดเหมาสิ้นเดือน' ? 'ตัดเหมาสิ้นเดือน' : 'ปิดแล้ว';
  if (row.fund_receipt > 0 || row.direct_receipt > 0) return 'รับบางส่วน';
  return row.opening > 0 ? 'ค้างจากเดือนก่อน' : 'รอรับชำระ';
};

async function getLedgerRegister(
  patientType: 'OPD' | 'IPD',
  month?: unknown,
  yearBE?: unknown,
  accountCode?: string,
  existing?: QueryConnection
) {
  const { period, ym } = resolvePeriod(month, yearBE);
  const hospital = await getHospitalInfo();
  const filter = accountCode && accountCode !== 'ALL' ? normalizeAccountCode(accountCode) : 'ALL';
  return withConnection(async (connection) => {
    const control = await loadControl(connection, ym);
    const debts = (control.status ? await loadLedgerDebts(connection, ym, patientType) : []).filter((debt) =>
      matchesAccount(debt.account_code, filter)
    );
    const collect = (start: string) => {
      const rows = debts.flatMap((debt) => computeLedgerRegisterRow(debt, { start, end: period.endDate }) || []);
      const totals = Object.fromEntries(REGISTER_KEYS.map((key) => [key, 0])) as Record<RegisterKey, number>;
      const values = rows.map(toRegisterValues);
      for (const value of values) for (const key of REGISTER_KEYS) totals[key] = roundMoney(totals[key] + value[key]);
      return { rows, values, totals };
    };
    const current = collect(period.startDate);
    const ytd = collect(period.fyStartDate);
    // งบทดลองไม่แยก OP/IP จึงเทียบกับรายตัวของบัญชีที่มีผู้ป่วยประเภทนี้เท่านั้น
    const codes = new Set(debts.map((debt) => debt.account_code));
    const otherType = control.status
      ? (await loadLedgerDebts(connection, ym, patientType === 'OPD' ? 'IPD' : 'OPD'))
          .filter((debt) => codes.has(debt.account_code))
          .reduce(
            (total, debt) =>
              total + (computeLedgerRegisterRow(debt, { start: period.startDate, end: period.endDate })?.closing || 0),
            0
          )
      : 0;
    const controlClosing = [...control.closing].reduce((total, [code, value]) => (codes.has(code) ? total + value : total), 0);
    return {
      period,
      hospitalName: hospital.hospitalName,
      accountFilter: filter,
      source: 'LEDGER' as const,
      tie_out: buildTieOut(control.status, roundMoney(controlClosing - otherType), current.totals.balance4),
      rows: current.rows.map((row, index) => ({ row, values: current.values[index] })),
      monthTotals: current.totals as Record<string, number>,
      ytdTotals: ytd.totals as Record<string, number>,
    };
  }, existing);
}

const docDate = (movement: LedgerMovement | null): string => (movement ? thaiDate(movement.date) : '');

export async function getLedgerOpdRegister(
  month?: unknown,
  yearBE?: unknown,
  accountCode?: string,
  existing?: QueryConnection
): Promise<OpdControlForm3Result> {
  const { rows, ...rest } = await getLedgerRegister('OPD', month, yearBE, accountCode, existing);
  return {
    ...rest,
    accountName: accountLabel(rest.accountFilter, 'ทุกประเภทผังบัญชี (OPD)'),
    rows: rows.map(({ row, values }): OpdControlForm3Row => ({
      hn: row.debt.hn,
      vn: row.debt.vn,
      patientName: row.debt.patient_name,
      serviceDate: thaiDate(row.debt.service_date),
      debtorCode: row.debt.account_code,
      broughtForward: values.broughtForward,
      monthlyAmount: values.monthlyAmount,
      balance1: values.balance1,
      claimedAmount: values.claimedAmount,
      adjDate: docDate(row.docs.adjust),
      adjRight: row.debt.pttype_name,
      adjDoc: row.docs.adjust?.doc_no || (row.adjust_add > 0 ? row.debt.doc_no : ''),
      adjAdd: values.adjAdd,
      adjSub: values.adjSub,
      balance2: values.balance2,
      stmAdjDate: docDate(row.docs.fund),
      stmDoc: row.docs.fund?.doc_no || '',
      stmRound: row.debt.rep_no,
      stmReqNo: '',
      stmCompensation: values.stmCompensation,
      stmVariance: values.stmVariance,
      stmUnclaimable: values.stmUnclaimable,
      balance3: values.balance3,
      settleDate: docDate(row.docs.direct),
      settleDoc: row.docs.direct?.doc_no || '',
      settleReceiptNo: '',
      settleReqNo: '',
      settleDebtCut: values.settleDebtCut,
      balance4: values.balance4,
      carriedForward: values.carriedForward,
      outstandingReason: reasonOf(row),
    })),
  };
}

export async function getLedgerIpdRegister(
  month?: unknown,
  yearBE?: unknown,
  accountCode?: string,
  existing?: QueryConnection
): Promise<IpdControlForm4Result> {
  const { rows, ...rest } = await getLedgerRegister('IPD', month, yearBE, accountCode, existing);
  return {
    ...rest,
    accountName: accountLabel(rest.accountFilter, 'ทุกประเภทผังบัญชี (IPD)'),
    rows: rows.map(({ row, values }): IpdControlForm4Row => ({
      hn: row.debt.hn,
      an: row.debt.an,
      patientName: row.debt.patient_name,
      // ทะเบียนเก็บเฉพาะวันจำหน่าย ซึ่งเป็นวันที่ตั้งหนี้ผู้ป่วยใน
      serviceDate: '',
      dischargeDate: thaiDate(row.debt.service_date),
      debtorCode: row.debt.account_code,
      broughtForward: values.broughtForward,
      monthlyAmount: values.monthlyAmount,
      balance1: values.balance1,
      claimedAmount: values.claimedAmount,
      adjDate: docDate(row.docs.adjust),
      adjRight: row.debt.pttype_name,
      adjDoc: row.docs.adjust?.doc_no || (row.adjust_add > 0 ? row.debt.doc_no : ''),
      adjAdd: values.adjAdd,
      adjSub: values.adjSub,
      balance2: values.balance2,
      stmAdjDate: docDate(row.docs.fund),
      stmDoc: row.docs.fund?.doc_no || '',
      stmRound: row.debt.rep_no,
      stmReqNo: '',
      stmCompensation: values.stmCompensation,
      varianceHigh: values.varianceHigh,
      varianceLow: values.varianceLow,
      balance3: values.balance3,
      settleDate: docDate(row.docs.direct),
      settleDoc: row.docs.direct?.doc_no || '',
      settleReceiptNo: '',
      settleReqNo: '',
      settleDebtCut: values.settleDebtCut,
      accruedRevenue: values.accruedRevenue,
      balance4: values.balance4,
      carriedForward: values.carriedForward,
      outstandingReason: reasonOf(row),
    })),
  };
}
