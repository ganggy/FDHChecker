import {
  AR_SHEET_ACCOUNT_MAPPINGS,
  type ArWorkbookCategory,
  type DateAnomalyFlag,
} from './arWorkbookParser.js';
import { TRIAL_BALANCE_ACCOUNTS } from './officialReceivableConstants.js';

export interface AnalyticsSubledgerRow {
  id: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  patient_type: 'OPD' | 'IPD';
  hn: string;
  an: string | null;
  vn: string | null;
  cid: string | null;
  patient_name: string;
  service_date: string;
  initial_debt: number;
  settled_amount: number;
  adjusted_amount: number;
  writeoff_amount: number;
  remaining_balance: number;
  counterparty_name: string | null;
  doc_no: string | null;
  rep_no: string | null;
  source_sheet: string | null;
  date_anomaly: DateAnomalyFlag;
  notes: string | null;
}

export interface AgingBuckets {
  b0_30: number;
  b31_60: number;
  b61_90: number;
  b91_180: number;
  b181_365: number;
  b_over_365: number;
  total: number;
  item_count: number;
  date_auto_fixed_count: number;
  date_needs_review_count: number;
}

export interface AgingAccountRow extends AgingBuckets {
  account_code: string;
  account_name: string;
  category: ArWorkbookCategory;
}

export interface AgingCategorySummary extends AgingBuckets {
  category: ArWorkbookCategory;
  category_label: string;
}

export interface ArAgingReport {
  as_of_date: string;
  categories: AgingCategorySummary[];
  accounts: AgingAccountRow[];
  grand_total: AgingBuckets;
}

export interface CounterpartyStatementGroup {
  counterparty_name: string;
  account_codes: string[];
  item_count: number;
  b0_90: number;
  b91_180: number;
  b_over_180: number;
  total_remaining: number;
  items: Array<{
    id: number;
    account_code: string;
    hn: string;
    an: string | null;
    patient_name: string;
    service_date: string;
    age_days: number;
    doc_no: string | null;
    remaining_balance: number;
  }>;
}

export interface CounterpartyStatementReport {
  as_of_date: string;
  total_counterparties: number;
  total_items: number;
  total_remaining: number;
  groups: CounterpartyStatementGroup[];
}

export interface StandardExportSheet {
  sheetName: string;
  accountCode: string;
  accountName: string;
  patientType: 'OPD' | 'IPD';
  headers: string[];
  rows: Array<Array<string | number>>;
  totalRemaining: number;
  itemCount: number;
}

export interface StandardWorkbookExportPayload {
  category: ArWorkbookCategory;
  fileName: string;
  title: string;
  periodLabel: string;
  hospitalName: string;
  sheets: StandardExportSheet[];
  totalItems: number;
  totalRemaining: number;
}

const roundMoney = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const WORKBOOK_CATEGORY_LABELS: Record<ArWorkbookCategory, string> = {
  GOV: 'ลูกหนี้ภาครัฐ',
  EXTERNAL: 'ลูกหนี้บุคคลภายนอก',
  INTER_HOSPITAL: 'ลูกหนี้ระหว่างกัน (รพ.ใน/นอกเครือข่าย)',
  UNKNOWN: 'ลูกหนี้อื่น ๆ',
};

const ACCOUNT_TO_MAPPING = new Map(
  AR_SHEET_ACCOUNT_MAPPINGS.map((m) => [m.accountCode, m])
);

const ACCOUNT_NAME_BY_CODE = new Map(
  TRIAL_BALANCE_ACCOUNTS.map((a) => [a.code, a.name])
);

export function resolveAccountWorkbookCategory(accountCode: string): ArWorkbookCategory {
  const mapped = ACCOUNT_TO_MAPPING.get(accountCode);
  if (mapped) return mapped.category;
  if (accountCode.startsWith('1102050102.')) return 'EXTERNAL';
  if (
    accountCode === '1102050101.203' ||
    accountCode === '1102050101.204' ||
    accountCode === '1102050101.303' ||
    accountCode === '1102050101.304'
  ) {
    return 'INTER_HOSPITAL';
  }
  if (accountCode.startsWith('1102050101.')) return 'GOV';
  return 'UNKNOWN';
}

const parseUtcDayMs = (dateStr: string): number | null => {
  const m = String(dateStr || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};

export function computeAgeDays(serviceDate: string, asOfDate: string): number {
  const svc = parseUtcDayMs(serviceDate);
  const ref = parseUtcDayMs(asOfDate);
  if (svc === null || ref === null) return 0;
  return Math.max(0, Math.floor((ref - svc) / 86400000));
}

const emptyBuckets = (): AgingBuckets => ({
  b0_30: 0,
  b31_60: 0,
  b61_90: 0,
  b91_180: 0,
  b181_365: 0,
  b_over_365: 0,
  total: 0,
  item_count: 0,
  date_auto_fixed_count: 0,
  date_needs_review_count: 0,
});

const addToBuckets = (b: AgingBuckets, ageDays: number, amount: number, anomaly: DateAnomalyFlag) => {
  if (ageDays <= 30) b.b0_30 = roundMoney(b.b0_30 + amount);
  else if (ageDays <= 60) b.b31_60 = roundMoney(b.b31_60 + amount);
  else if (ageDays <= 90) b.b61_90 = roundMoney(b.b61_90 + amount);
  else if (ageDays <= 180) b.b91_180 = roundMoney(b.b91_180 + amount);
  else if (ageDays <= 365) b.b181_365 = roundMoney(b.b181_365 + amount);
  else b.b_over_365 = roundMoney(b.b_over_365 + amount);

  b.total = roundMoney(b.total + amount);
  b.item_count += 1;
  if (anomaly === 'AUTO_FIXED') b.date_auto_fixed_count += 1;
  if (anomaly === 'NEEDS_REVIEW') b.date_needs_review_count += 1;
};

export function computeArAgingReport(
  items: AnalyticsSubledgerRow[],
  asOfDate: string,
  options?: { category?: ArWorkbookCategory | 'ALL'; onlyDateAnomalies?: boolean }
): ArAgingReport {
  const categoryFilter = options?.category && options.category !== 'ALL' ? options.category : null;
  const onlyAnomalies = Boolean(options?.onlyDateAnomalies);

  const catMap = new Map<ArWorkbookCategory, AgingCategorySummary>();
  const orderedCats: ArWorkbookCategory[] = ['GOV', 'EXTERNAL', 'INTER_HOSPITAL', 'UNKNOWN'];
  for (const c of orderedCats) {
    catMap.set(c, {
      category: c,
      category_label: WORKBOOK_CATEGORY_LABELS[c],
      ...emptyBuckets(),
    });
  }

  const accMap = new Map<string, AgingAccountRow>();
  const grandTotal = emptyBuckets();

  for (const it of items || []) {
    if (it.remaining_balance <= 0.005) continue;
    const cat = resolveAccountWorkbookCategory(it.account_code);
    if (categoryFilter && cat !== categoryFilter) continue;
    if (onlyAnomalies && !it.date_anomaly) continue;

    const age = computeAgeDays(it.service_date, asOfDate);
    const amt = roundMoney(it.remaining_balance);

    addToBuckets(catMap.get(cat)!, age, amt, it.date_anomaly);
    addToBuckets(grandTotal, age, amt, it.date_anomaly);

    let accRow = accMap.get(it.account_code);
    if (!accRow) {
      accRow = {
        account_code: it.account_code,
        account_name: it.account_name || ACCOUNT_NAME_BY_CODE.get(it.account_code) || it.account_code,
        category: cat,
        ...emptyBuckets(),
      };
      accMap.set(it.account_code, accRow);
    }
    addToBuckets(accRow, age, amt, it.date_anomaly);
  }

  const categories = orderedCats
    .map((c) => catMap.get(c)!)
    .filter((c) => c.item_count > 0 || c.category !== 'UNKNOWN');

  const accounts = Array.from(accMap.values()).sort((a, b) =>
    a.account_code.localeCompare(b.account_code)
  );

  return {
    as_of_date: asOfDate,
    categories,
    accounts,
    grand_total: grandTotal,
  };
}

export function computeCounterpartyStatement(
  items: AnalyticsSubledgerRow[],
  asOfDate: string,
  options?: { accountCode?: string }
): CounterpartyStatementReport {
  const accFilter = options?.accountCode ? String(options.accountCode).trim() : '';
  const map = new Map<string, CounterpartyStatementGroup>();

  for (const it of items || []) {
    if (it.remaining_balance <= 0.005) continue;
    if (accFilter && it.account_code !== accFilter) continue;
    const cp = String(it.counterparty_name || '').trim();
    if (!cp) continue;

    const age = computeAgeDays(it.service_date, asOfDate);
    const amt = roundMoney(it.remaining_balance);

    let grp = map.get(cp);
    if (!grp) {
      grp = {
        counterparty_name: cp,
        account_codes: [],
        item_count: 0,
        b0_90: 0,
        b91_180: 0,
        b_over_180: 0,
        total_remaining: 0,
        items: [],
      };
      map.set(cp, grp);
    }
    if (!grp.account_codes.includes(it.account_code)) {
      grp.account_codes.push(it.account_code);
    }
    grp.item_count += 1;
    if (age <= 90) grp.b0_90 = roundMoney(grp.b0_90 + amt);
    else if (age <= 180) grp.b91_180 = roundMoney(grp.b91_180 + amt);
    else grp.b_over_180 = roundMoney(grp.b_over_180 + amt);
    grp.total_remaining = roundMoney(grp.total_remaining + amt);

    grp.items.push({
      id: it.id,
      account_code: it.account_code,
      hn: it.hn,
      an: it.an,
      patient_name: it.patient_name,
      service_date: it.service_date,
      age_days: age,
      doc_no: it.doc_no,
      remaining_balance: amt,
    });
  }

  const groups = Array.from(map.values()).sort((a, b) => b.total_remaining - a.total_remaining);
  const totalItems = groups.reduce((s, g) => s + g.item_count, 0);
  const totalRemaining = roundMoney(groups.reduce((s, g) => s + g.total_remaining, 0));

  return {
    as_of_date: asOfDate,
    total_counterparties: groups.length,
    total_items: totalItems,
    total_remaining: totalRemaining,
    groups,
  };
}

const formatThaiShortDate = (isoDate: string): string => {
  const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate || '';
  return `${m[3]}/${m[2]}/${Number(m[1]) + 543}`;
};

export function buildStandardArWorkbookExport(input: {
  category: ArWorkbookCategory;
  periodLabel: string;
  hospitalName: string;
  items: AnalyticsSubledgerRow[];
}): StandardWorkbookExportPayload {
  const cat = input.category;
  const fileNames: Record<ArWorkbookCategory, string> = {
    GOV: 'ทะเบียนลูกหนี้ภาครัฐ.xlsx',
    EXTERNAL: 'ทะเบียนลูกหนี้ภายนอก.xlsx',
    INTER_HOSPITAL: 'ทะเบียนลูกหนี้ระหว่างกัน.xlsx',
    UNKNOWN: 'ทะเบียนลูกหนี้อื่นๆ.xlsx',
  };

  // Group items by account_code within this category
  const byAccount = new Map<string, AnalyticsSubledgerRow[]>();
  for (const it of input.items || []) {
    if (it.remaining_balance <= 0.005) continue;
    if (resolveAccountWorkbookCategory(it.account_code) !== cat) continue;
    const list = byAccount.get(it.account_code);
    if (list) list.push(it);
    else byAccount.set(it.account_code, [it]);
  }

  // Order sheets according to AR_SHEET_ACCOUNT_MAPPINGS first, then any extra accounts
  const sheets: StandardExportSheet[] = [];
  const handledAccounts = new Set<string>();

  const buildSheet = (accountCode: string, sheetName: string, patientType: 'OPD' | 'IPD', list: AnalyticsSubledgerRow[]) => {
    const accountName = ACCOUNT_NAME_BY_CODE.get(accountCode) || list[0]?.account_name || accountCode;
    const headers =
      cat === 'INTER_HOSPITAL'
        ? ['วัน/เดือน/ปี ให้การรักษาฯ', 'เลขที่เอกสาร', 'HN', 'AN', 'ชื่อ-สกุล', 'หน่วยบริการ/ที่อยู่', 'ยอดตั้งลูกหนี้', 'รับชำระหนี้', 'ปรับปรุง/ส่วนต่ำ', 'คงเหลือ', 'หมายเหตุ']
        : ['วัน/เดือน/ปี ให้การรักษาฯ', 'HN', 'AN', 'เลขบัตรประชาชน', 'ชื่อ-สกุล', 'ยอดตั้งลูกหนี้', 'รับชำระหนี้', 'ปรับปรุง/ส่วนต่ำ', 'คงเหลือ', 'เลขที่ REP/เอกสาร', 'หมายเหตุ'];

    const rows = list.map((it) =>
      cat === 'INTER_HOSPITAL'
        ? [
            formatThaiShortDate(it.service_date),
            it.doc_no || '',
            it.hn,
            it.an || '',
            it.patient_name,
            it.counterparty_name || '',
            roundMoney(it.initial_debt),
            roundMoney(it.settled_amount),
            roundMoney(it.adjusted_amount),
            roundMoney(it.remaining_balance),
            it.notes || '',
          ]
        : [
            formatThaiShortDate(it.service_date),
            it.hn,
            it.an || '',
            it.cid || '',
            it.patient_name,
            roundMoney(it.initial_debt),
            roundMoney(it.settled_amount),
            roundMoney(it.adjusted_amount),
            roundMoney(it.remaining_balance),
            it.rep_no || it.doc_no || '',
            it.notes || '',
          ]
    );

    const totalRemaining = roundMoney(list.reduce((s, it) => s + it.remaining_balance, 0));
    sheets.push({
      sheetName: sheetName.slice(0, 31),
      accountCode,
      accountName,
      patientType,
      headers,
      rows,
      totalRemaining,
      itemCount: list.length,
    });
  };

  for (const rule of AR_SHEET_ACCOUNT_MAPPINGS) {
    if (rule.category !== cat) continue;
    const list = byAccount.get(rule.accountCode) || [];
    handledAccounts.add(rule.accountCode);
    // Always include canonical sheet even if 0 rows, so exported workbook preserves official structure
    buildSheet(rule.accountCode, rule.sheetAliases[0], rule.patientType, list);
  }

  for (const [accCode, list] of byAccount.entries()) {
    if (handledAccounts.has(accCode)) continue;
    buildSheet(accCode, accCode, list[0]?.patient_type || 'OPD', list);
  }

  return {
    category: cat,
    fileName: fileNames[cat],
    title: WORKBOOK_CATEGORY_LABELS[cat],
    periodLabel: input.periodLabel,
    hospitalName: input.hospitalName,
    sheets,
    totalItems: sheets.reduce((s, sh) => s + sh.itemCount, 0),
    totalRemaining: roundMoney(sheets.reduce((s, sh) => s + sh.totalRemaining, 0)),
  };
}
