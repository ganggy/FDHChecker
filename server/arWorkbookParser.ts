import { bangkokDate } from '../src/utils/dateUtils.js';
import {
  TRIAL_BALANCE_ACCOUNTS,
  normalizeAccountCode,
} from './officialReceivableConstants.js';

export type ArWorkbookCategory = 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL' | 'UNKNOWN';
export type DateAnomalyFlag = null | 'AUTO_FIXED' | 'NEEDS_REVIEW';

export interface SheetAccountMappingRule {
  sheetAliases: string[];
  accountCode: string;
  patientType: 'OPD' | 'IPD';
  category: ArWorkbookCategory;
  allowBatchWithoutHn?: boolean;
}

export const AR_SHEET_ACCOUNT_MAPPINGS: SheetAccountMappingRule[] = [
  // ภาครัฐ (11 sheets)
  { sheetAliases: ['OPขรก.', 'OPขรก', 'ขรก.OP', 'ขรกOP'], accountCode: '1102050101.401', patientType: 'OPD', category: 'GOV' },
  { sheetAliases: ['IPขรก.', 'IPขรก', 'ขรก.IP', 'ขรกIP'], accountCode: '1102050101.402', patientType: 'IPD', category: 'GOV' },
  { sheetAliases: ['IP-UC', 'IPUC', 'UC-IP', 'UCIP'], accountCode: '1102050101.202', patientType: 'IPD', category: 'GOV' },
  { sheetAliases: ['opบริการเฉพาะ', 'OPบริการเฉพาะ', 'บริการเฉพาะOP'], accountCode: '1102050101.216.01', patientType: 'OPD', category: 'GOV' },
  { sheetAliases: ['กองทุนไต', 'OPกองทุนไต', 'ฟอกไต', 'ไต'], accountCode: '1102050101.216.02', patientType: 'OPD', category: 'GOV' },
  { sheetAliases: ['IPบริการเฉพาะ', 'บริการเฉพาะIP'], accountCode: '1102050101.217', patientType: 'IPD', category: 'GOV' },
  { sheetAliases: ['ปกส.OPเครือข่าย', 'ปกสOPเครือข่าย'], accountCode: '1102050101.301.01', patientType: 'OPD', category: 'GOV', allowBatchWithoutHn: true },
  { sheetAliases: ['ปกส.IPเครือข่าย', 'ปกสIPเครือข่าย'], accountCode: '1102050101.302.01', patientType: 'IPD', category: 'GOV', allowBatchWithoutHn: true },
  { sheetAliases: ['ปกส.กองทุนทดแทน', 'ปกสกองทุนทดแทน', 'กองทุนทดแทน'], accountCode: '1102050101.307.01', patientType: 'OPD', category: 'GOV' },
  { sheetAliases: ['ปกส.ทันตกรรม', 'ปกสทันตกรรม', 'ทันตกรรมปกส'], accountCode: '1102050101.307.02', patientType: 'OPD', category: 'GOV' },
  { sheetAliases: ['ปกส.ไต', 'ปกสไต', 'ปกส.กองทุนไต'], accountCode: '1102050101.307.03', patientType: 'OPD', category: 'GOV' },

  // ภายนอก (9 sheets)
  { sheetAliases: ['ชำระครบOP', 'ชำระเงินOP'], accountCode: '1102050102.106', patientType: 'OPD', category: 'EXTERNAL' },
  { sheetAliases: ['ชำระครบIP', 'ชำระเงินIP'], accountCode: '1102050102.107', patientType: 'IPD', category: 'EXTERNAL' },
  { sheetAliases: ['เบิกจ่ายตรงหน่วยงานอื่น', 'เบิกจ่ายตรงหน่วยงานอื่นOP'], accountCode: '1102050102.110', patientType: 'OPD', category: 'EXTERNAL' },
  { sheetAliases: ['พรบ.รถOP', 'พรบรถOP', 'พรบ.OP'], accountCode: '1102050102.602', patientType: 'OPD', category: 'EXTERNAL' },
  { sheetAliases: ['พรบ.รถIP', 'พรบรถIP', 'พรบ.IP'], accountCode: '1102050102.603', patientType: 'IPD', category: 'EXTERNAL' },
  { sheetAliases: ['อปท.OP', 'อปทOP'], accountCode: '1102050102.801', patientType: 'OPD', category: 'EXTERNAL' },
  { sheetAliases: ['อปท.IP', 'อปทIP'], accountCode: '1102050102.802', patientType: 'IPD', category: 'EXTERNAL' },
  { sheetAliases: ['กทม.OP', 'กทมOP'], accountCode: '1102050102.803', patientType: 'OPD', category: 'EXTERNAL' },
  { sheetAliases: ['กทม.IP', 'กทมIP'], accountCode: '1102050102.804', patientType: 'IPD', category: 'EXTERNAL' },

  // ระหว่างกัน (3 sheets)
  { sheetAliases: ['OP UCนอกCupในจังหวัด', 'OPUCนอกCUPในจังหวัด', 'UCนอกCUPในจังหวัด'], accountCode: '1102050101.203', patientType: 'OPD', category: 'INTER_HOSPITAL' },
  { sheetAliases: ['ปกส.OPนอกเครือข่าย', 'ปกสOPนอกเครือข่าย'], accountCode: '1102050101.303', patientType: 'OPD', category: 'INTER_HOSPITAL' },
  { sheetAliases: ['ปกส.IPนอกเครือข่าย', 'ปกสIPนอกเครือข่าย'], accountCode: '1102050101.304', patientType: 'IPD', category: 'INTER_HOSPITAL' },
];

export interface NormalizedThaiDateResult {
  date: string;
  anomaly: DateAnomalyFlag;
  rawText: string;
}

export interface ParsedWorkbookSubledgerItem {
  account_code: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string | null;
  pttype_name: string | null;
  initial_debt: number;
  settled_amount: number;
  writeoff_amount: number;
  remaining_balance: number;
  counterparty_name: string | null;
  doc_no: string | null;
  rep_no: string | null;
  source_sheet: string;
  date_anomaly: DateAnomalyFlag;
  notes: string | null;
  row_number: number;
  is_batch_item?: boolean;
}

export interface WorkbookAnomalyItem {
  sheetName: string;
  rowNumber: number;
  type: 'NEGATIVE_BALANCE' | 'DATE_AUTO_FIXED' | 'DATE_NEEDS_REVIEW' | 'MISSING_HN' | 'UNMAPPED_SHEET';
  message: string;
  rawDate?: string;
  fixedDate?: string;
  amount?: number;
}

export interface WorkbookSheetSummary {
  sheetName: string;
  mappedAccountCode: string | null;
  mappedAccountName: string | null;
  patientType: 'OPD' | 'IPD';
  category: ArWorkbookCategory;
  allowBatchWithoutHn: boolean;
  totalDataRows: number;
  openRowCount: number;
  skippedZeroCount: number;
  negativeRowCount: number;
  dateAutoFixedCount: number;
  dateNeedsReviewCount: number;
  missingHnCount: number;
  totalRemainingAmount: number;
  totalOpeningAmount: number;
  totalPaidAmount: number;
  detectedHeaders: string[];
}

export interface WorkbookParseInputSheet {
  sheetName: string;
  rows: unknown[][];
}

export interface WorkbookParseResult {
  fileName: string;
  sheetSummaries: WorkbookSheetSummary[];
  items: ParsedWorkbookSubledgerItem[];
  anomalies: WorkbookAnomalyItem[];
  totals: {
    sheetCount: number;
    mappedSheetCount: number;
    unmappedSheetCount: number;
    totalDataRows: number;
    openRowCount: number;
    skippedZeroCount: number;
    negativeRowCount: number;
    dateAutoFixedCount: number;
    dateNeedsReviewCount: number;
    totalRemainingAmount: number;
  };
}

const ACCOUNT_NAME_MAP = new Map<string, { name: string; isIpd: boolean }>(
  TRIAL_BALANCE_ACCOUNTS.map((a) => [a.code, { name: a.name, isIpd: a.isIpd }])
);

const roundMoney = (n: unknown): number => {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
};

const parseMoney = (val: unknown): number => {
  if (typeof val === 'number') return Number.isFinite(val) ? roundMoney(val) : 0;
  if (val === null || val === undefined) return 0;
  const cleaned = String(val).replace(/[,\s฿]/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? roundMoney(num) : 0;
};

const normSheetKey = (name: string): string =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, '');

export function resolveSheetAccountMapping(
  sheetName: string,
  overrides?: Record<string, string>
): {
  accountCode: string | null;
  accountName: string | null;
  patientType: 'OPD' | 'IPD';
  category: ArWorkbookCategory;
  allowBatchWithoutHn: boolean;
} {
  const trimmed = String(sheetName || '').trim();
  if (overrides && overrides[trimmed]) {
    const code = normalizeAccountCode(overrides[trimmed]);
    const info = ACCOUNT_NAME_MAP.get(code);
    return {
      accountCode: code || null,
      accountName: info?.name || code || null,
      patientType: info?.isIpd ? 'IPD' : 'OPD',
      category: code.startsWith('1102050102') ? 'EXTERNAL' : 'GOV',
      allowBatchWithoutHn: code === '1102050101.301.01' || code === '1102050101.302.01',
    };
  }

  const key = normSheetKey(trimmed);
  for (const rule of AR_SHEET_ACCOUNT_MAPPINGS) {
    if (rule.sheetAliases.some((a) => normSheetKey(a) === key)) {
      const info = ACCOUNT_NAME_MAP.get(rule.accountCode);
      return {
        accountCode: rule.accountCode,
        accountName: info?.name || rule.accountCode,
        patientType: rule.patientType,
        category: rule.category,
        allowBatchWithoutHn: Boolean(rule.allowBatchWithoutHn),
      };
    }
  }

  return {
    accountCode: null,
    accountName: null,
    patientType: /ip/i.test(trimmed) ? 'IPD' : 'OPD',
    category: 'UNKNOWN',
    allowBatchWithoutHn: false,
  };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

const isValidYmd = (y: number, m: number, d: number): boolean => {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

const recoverYearToAd = (rawYear: number): { adYear: number; anomaly: DateAnomalyFlag } | null => {
  // Clean AD year
  if (rawYear >= 2015 && rawYear <= 2032) {
    return { adYear: rawYear, anomaly: null };
  }
  // Clean Buddhist Era year (2558..2575 -> 2015..2032)
  if (rawYear >= 2558 && rawYear <= 2575) {
    return { adYear: rawYear - 543, anomaly: null };
  }
  // 2-digit Buddhist year entered in Excel -> interpreted as 1960..1975 or 2060..2075
  if ((rawYear >= 1958 && rawYear <= 1975) || (rawYear >= 2058 && rawYear <= 2075)) {
    const beYear = 2500 + (rawYear % 100);
    return { adYear: beYear - 543, anomaly: 'AUTO_FIXED' };
  }
  // Double-shifted BE year (e.g. 1969 + 543 = 2512, or 2069 + 543 = 2612)
  if ((rawYear >= 2501 && rawYear <= 2520) || (rawYear >= 2601 && rawYear <= 2620)) {
    const shiftedBack = rawYear - 543;
    const beYear = 2500 + (shiftedBack % 100);
    const adYear = beYear - 543;
    if (adYear >= 2015 && adYear <= 2032) {
      return { adYear, anomaly: 'AUTO_FIXED' };
    }
  }
  // Corrupted century with valid 2-digit BE suffix (e.g. 2669, 2769, 2869, 3469)
  const suffix = rawYear % 100;
  if (rawYear > 2032 && suffix >= 58 && suffix <= 75) {
    const beYear = 2500 + suffix;
    const adYear = beYear - 543;
    if (adYear >= 2015 && adYear <= 2032) {
      return { adYear, anomaly: 'AUTO_FIXED' };
    }
  }
  return null;
};

const excelSerialToUtcParts = (serial: number): { y: number; m: number; d: number } | null => {
  if (!Number.isFinite(serial) || serial < 1 || serial > 600000) return null;
  // Excel epoch: 1899-12-30
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const dt = new Date(utcMs);
  if (Number.isNaN(dt.getTime())) return null;
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
};

export function normalizeThaiExcelDate(
  raw: unknown,
  fallbackDate: string
): NormalizedThaiDateResult {
  const safeFallback = /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)
    ? fallbackDate
    : bangkokDate();

  if (raw === null || raw === undefined || raw === '') {
    return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText: '' };
  }

  let y = 0;
  let m = 0;
  let d = 0;
  let rawText = '';

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    y = raw.getFullYear();
    m = raw.getMonth() + 1;
    d = raw.getDate();
    rawText = `${y}-${pad2(m)}-${pad2(d)}`;
  } else if (typeof raw === 'number' && Number.isFinite(raw)) {
    rawText = String(raw);
    const parts = excelSerialToUtcParts(raw);
    if (!parts) {
      return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText };
    }
    y = parts.y;
    m = parts.m;
    d = parts.d;
  } else {
    rawText = String(raw).trim();
    if (!rawText) {
      return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText: '' };
    }
    // ISO YYYY-MM-DD or YYYY/MM/DD
    const isoMatch = rawText.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      y = Number(isoMatch[1]);
      m = Number(isoMatch[2]);
      d = Number(isoMatch[3]);
    } else {
      // Thai DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
      const dmyMatch = rawText.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (dmyMatch) {
        d = Number(dmyMatch[1]);
        m = Number(dmyMatch[2]);
        const yrRaw = Number(dmyMatch[3]);
        y = yrRaw < 100 ? (yrRaw >= 58 && yrRaw <= 75 ? 2500 + yrRaw : 2000 + yrRaw) : yrRaw;
      } else {
        return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText };
      }
    }
  }

  const recovered = recoverYearToAd(y);
  if (!recovered) {
    return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText };
  }

  // Handle possible MM/DD swap if day > 12 is actually month
  let finalM = m;
  let finalD = d;
  if (finalM > 12 && finalD >= 1 && finalD <= 12) {
    const tmp = finalM;
    finalM = finalD;
    finalD = tmp;
  }

  if (!isValidYmd(recovered.adYear, finalM, finalD)) {
    return { date: safeFallback, anomaly: 'NEEDS_REVIEW', rawText };
  }

  return {
    date: `${recovered.adYear}-${pad2(finalM)}-${pad2(finalD)}`,
    anomaly: recovered.anomaly,
    rawText,
  };
}

const cleanHeaderText = (v: unknown): string =>
  String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const MAX_SCAN_COLS = 32;

const detectHeaderAndDataStart = (rows: unknown[][]): {
  headers: string[];
  dataStart: number;
} => {
  let hdrIdx = -1;
  const maxScan = Math.min(12, rows.length);
  for (let i = 0; i < maxScan; i += 1) {
    const row = (rows[i] || []).slice(0, MAX_SCAN_COLS);
    const nonEmptyCount = row.filter((v) => cleanHeaderText(v) !== '').length;
    if (nonEmptyCount < 4) continue;
    const joined = row.map(cleanHeaderText).join('|');
    const hits = [
      /HN|AN/i.test(joined),
      /ชื่อ-สกุล|ชื่อสกุล|รายการ/.test(joined),
      /คงเหลือ/.test(joined),
      /ยกมา|ค่ารักษา|จำนวนเงิน/.test(joined),
      /รับชำระ|รับเข้า|รับระหว่าง|รับรายงาน|รับลูกหนี้/.test(joined),
    ].filter(Boolean).length;
    if (hits >= 2) {
      hdrIdx = i;
      break;
    }
  }
  if (hdrIdx < 0) {
    return { headers: [], dataStart: 0 };
  }

  const h1 = (rows[hdrIdx] || []).slice(0, MAX_SCAN_COLS);
  const h2 = (rows[hdrIdx + 1] || []).slice(0, MAX_SCAN_COLS);
  const h2IsSub =
    h2.length > 0 &&
    h2.every((v) => !(v instanceof Date) && typeof v !== 'number') &&
    h2.some((v) => cleanHeaderText(v) !== '');

  const colCount = Math.min(MAX_SCAN_COLS, Math.max(h1.length, h2IsSub ? h2.length : 0));
  const headers: string[] = [];
  for (let c = 0; c < colCount; c += 1) {
    const a = cleanHeaderText(h1[c]);
    const b = h2IsSub ? cleanHeaderText(h2[c]) : '';
    headers.push([a, b].filter(Boolean).join('/'));
  }

  // Trim trailing empty headers
  while (headers.length > 0 && !headers[headers.length - 1]) {
    headers.pop();
  }

  return {
    headers,
    dataStart: h2IsSub ? hdrIdx + 2 : hdrIdx + 1,
  };
};

const findCol = (headers: string[], patterns: RegExp[], exclude?: RegExp): number => {
  for (const re of patterns) {
    const idx = headers.findIndex((h) => re.test(h) && (!exclude || !exclude.test(h)));
    if (idx >= 0) return idx;
  }
  return -1;
};

const isSummaryRow = (row: unknown[]): boolean => {
  const headText = row
    .slice(0, 6)
    .map((v) => cleanHeaderText(v))
    .join(' ')
    .trim();
  return /^(รวม|ยอดรวม|รวมยอด|รวมทั้งสิ้น)/.test(headText) || /รวมทั้งสิ้น|ยอดรวมทั้งหมด/.test(headText);
};

const cleanIdStr = (v: unknown, maxLen: number): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s || s === '-') return null;
  return s.slice(0, maxLen);
};

export function parseArWorkbookSheets(input: {
  fileName?: string;
  sheets: WorkbookParseInputSheet[];
  sheetAccountOverrides?: Record<string, string>;
  defaultDate?: string;
  includeNegativeBalances?: boolean;
}): WorkbookParseResult {
  const fileName = String(input.fileName || 'workbook.xlsx').trim();
  const defaultDate =
    input.defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(input.defaultDate)
      ? input.defaultDate
      : bangkokDate();

  const sheetSummaries: WorkbookSheetSummary[] = [];
  const items: ParsedWorkbookSubledgerItem[] = [];
  const anomalies: WorkbookAnomalyItem[] = [];

  for (const sheet of input.sheets || []) {
    const sheetName = String(sheet.sheetName || '').trim();
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const mapping = resolveSheetAccountMapping(sheetName, input.sheetAccountOverrides);
    const { headers, dataStart } = detectHeaderAndDataStart(rows);

    const summary: WorkbookSheetSummary = {
      sheetName,
      mappedAccountCode: mapping.accountCode,
      mappedAccountName: mapping.accountName,
      patientType: mapping.patientType,
      category: mapping.category,
      allowBatchWithoutHn: mapping.allowBatchWithoutHn,
      totalDataRows: 0,
      openRowCount: 0,
      skippedZeroCount: 0,
      negativeRowCount: 0,
      dateAutoFixedCount: 0,
      dateNeedsReviewCount: 0,
      missingHnCount: 0,
      totalRemainingAmount: 0,
      totalOpeningAmount: 0,
      totalPaidAmount: 0,
      detectedHeaders: headers.filter(Boolean),
    };

    if (!mapping.accountCode) {
      anomalies.push({
        sheetName,
        rowNumber: 1,
        type: 'UNMAPPED_SHEET',
        message: `ยังไม่ได้จับคู่ชีต "${sheetName}" กับรหัสบัญชีลูกหนี้`,
      });
    }

    if (headers.length === 0) {
      sheetSummaries.push(summary);
      continue;
    }

    const idxServiceDate = findCol(headers, [/ให้การรักษา|เข้าการรักษา|รับบริการ/]);
    const idxRecordDate = findCol(headers, [/บันทึก.*บัญชี|ว\/ด\/ป/], /รับชำระ|ปรับปรุง|โอน|จำหน่าย/);
    const idxDischargeDate = findCol(headers, [/วันจำหน่าย|จำหน่าย/]);
    const idxHn = findCol(headers, [/^HN(\/AN)?$/i, /\bHN\b/i]);
    const idxAn = findCol(headers, [/^AN$/i, /\bAN\b/i], /HN\/AN/i);
    const idxCid = findCol(headers, [/เลขบัตร|บัตรประชาชน|CID|PID/i]);
    const idxName = findCol(headers, [/ชื่อ-สกุล|ชื่อสกุล|ชื่อผู้ป่วย|รายการ/]);
    const idxCounterparty = findCol(headers, [/ที่อยู่|รพ\.|หน่วยบริการ|คู่กรณี/]);
    const idxDocNo = findCol(headers, [/เลขที่\s*เอกสาร|เลขที่หนังสือ|เลขงวด/], /ปรับปรุง|โอน|รับชำระ/);
    const idxRepNo = findCol(headers, [/^REP$|เลขที่\s*REP/i]);
    const idxOpen = findCol(headers, [/ยกมา|ค่ารักษา|จำนวนเงินค่ารักษา/], /ส่วนต่าง/);
    const idxIn = findCol(headers, [/รับเข้า|รับระหว่าง|รับรายงาน|รับลูกหนี้|จำนวนเงิน/], /รับชำระ|รับโอน|เงินรับ|ปรับปรุง/);
    const idxPaid = findCol(headers, [/รับชำระ/], /ว\.ด\.ป|วัน/);
    const idxWriteoff = findCol(headers, [/หนี้สูญ|ส่วนต่ำ|ผลต่าง|ส่วนต่าง/]);
    const idxRem = findCol(headers, [/^คงเหลือ(\/|$)/, /คงเหลือ/], /สะสม/);

    for (let r = dataStart; r < rows.length; r += 1) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;
      const sliced = row.slice(0, Math.max(headers.length, 10));
      const hasAnyValue = sliced.some((v) => v !== null && v !== undefined && String(v).trim() !== '');
      if (!hasAnyValue) continue;
      if (isSummaryRow(sliced)) continue;

      const openingAmt = idxOpen >= 0 ? parseMoney(row[idxOpen]) : 0;
      const inAmt = idxIn >= 0 ? parseMoney(row[idxIn]) : 0;
      const paidAmt = idxPaid >= 0 ? parseMoney(row[idxPaid]) : 0;
      const writeoffAmt = idxWriteoff >= 0 ? parseMoney(row[idxWriteoff]) : 0;
      const remRaw = idxRem >= 0 ? row[idxRem] : null;
      const hasRemVal = remRaw !== null && remRaw !== undefined && String(remRaw).trim() !== '';
      const remainingAmt = hasRemVal
        ? parseMoney(remRaw)
        : roundMoney(openingAmt + inAmt - paidAmt - writeoffAmt);

      const nameText = idxName >= 0 ? cleanHeaderText(row[idxName]) : '';
      const hnRaw = idxHn >= 0 ? cleanIdStr(row[idxHn], 32) : null;
      const anRaw = idxAn >= 0 ? cleanIdStr(row[idxAn], 32) : null;

      // Skip rows that have neither monetary values nor identity
      if (
        !hasRemVal &&
        openingAmt === 0 &&
        inAmt === 0 &&
        paidAmt === 0 &&
        !hnRaw &&
        !nameText
      ) {
        continue;
      }

      summary.totalDataRows += 1;
      summary.totalOpeningAmount = roundMoney(summary.totalOpeningAmount + openingAmt);
      summary.totalPaidAmount = roundMoney(summary.totalPaidAmount + paidAmt);

      const excelRowNumber = r + 1;

      if (Math.abs(remainingAmt) <= 0.005) {
        summary.skippedZeroCount += 1;
        continue;
      }

      if (remainingAmt < -0.005) {
        summary.negativeRowCount += 1;
        anomalies.push({
          sheetName,
          rowNumber: excelRowNumber,
          type: 'NEGATIVE_BALANCE',
          message: `แถว ${excelRowNumber} มียอดคงเหลือติดลบ (${remainingAmt.toFixed(2)} บาท)`,
          amount: remainingAmt,
        });
        if (!input.includeNegativeBalances) {
          continue;
        }
      }

      // Parse HN / AN (some sheets combine as HN/AN)
      const hn = hnRaw;
      let an = anRaw;
      if (!an && mapping.patientType === 'IPD' && hn && hn.length >= 9 && /^\d+$/.test(hn)) {
        // Keep hn as-is; if sheet only has HN/AN column and IPD, treat as AN as well when >=9 digits
        an = hn;
      }

      const isBatchItem = !hn && mapping.allowBatchWithoutHn;
      if (!hn && !isBatchItem) {
        summary.missingHnCount += 1;
        anomalies.push({
          sheetName,
          rowNumber: excelRowNumber,
          type: 'MISSING_HN',
          message: `แถว ${excelRowNumber} ไม่มีเลข HN (ยอดคงเหลือ ${remainingAmt.toFixed(2)} บาท)`,
          amount: remainingAmt,
        });
        continue;
      }

      // Normalize service date (prefer service date -> discharge date -> record date)
      const primaryDateCell =
        (idxServiceDate >= 0 ? row[idxServiceDate] : null) ||
        (idxDischargeDate >= 0 ? row[idxDischargeDate] : null) ||
        (idxRecordDate >= 0 ? row[idxRecordDate] : null);

      const fallbackDateRes =
        idxRecordDate >= 0 && row[idxRecordDate] && primaryDateCell !== row[idxRecordDate]
          ? normalizeThaiExcelDate(row[idxRecordDate], defaultDate)
          : null;
      const effectiveFallback =
        fallbackDateRes && fallbackDateRes.anomaly !== 'NEEDS_REVIEW'
          ? fallbackDateRes.date
          : defaultDate;

      const dateRes = normalizeThaiExcelDate(primaryDateCell, effectiveFallback);
      if (dateRes.anomaly === 'AUTO_FIXED') {
        summary.dateAutoFixedCount += 1;
        if (anomalies.length < 500) {
          anomalies.push({
            sheetName,
            rowNumber: excelRowNumber,
            type: 'DATE_AUTO_FIXED',
            message: `แถว ${excelRowNumber} แปลงวันที่อัตโนมัติจาก "${dateRes.rawText}" → ${dateRes.date}`,
            rawDate: dateRes.rawText,
            fixedDate: dateRes.date,
          });
        }
      } else if (dateRes.anomaly === 'NEEDS_REVIEW') {
        summary.dateNeedsReviewCount += 1;
        if (anomalies.length < 500) {
          anomalies.push({
            sheetName,
            rowNumber: excelRowNumber,
            type: 'DATE_NEEDS_REVIEW',
            message: `แถว ${excelRowNumber} วันที่ผิดปกติ ("${dateRes.rawText || 'ว่าง'}") ใช้วันที่แทนชั่วคราว ${dateRes.date}`,
            rawDate: dateRes.rawText,
            fixedDate: dateRes.date,
          });
        }
      }

      summary.openRowCount += 1;
      summary.totalRemainingAmount = roundMoney(summary.totalRemainingAmount + remainingAmt);

      if (mapping.accountCode) {
        const grossDebt = roundMoney(Math.max(remainingAmt, openingAmt + inAmt));
        const impliedSettled = roundMoney(Math.max(0, grossDebt - remainingAmt));
        items.push({
          account_code: mapping.accountCode,
          patient_type: mapping.patientType,
          vn: null,
          an,
          hn: isBatchItem ? `BATCH-${excelRowNumber}` : String(hn),
          cid: idxCid >= 0 ? cleanIdStr(row[idxCid], 32) : null,
          patient_name: nameText || (isBatchItem ? `${sheetName} แถว ${excelRowNumber}` : `HN ${hn}`),
          service_date: dateRes.date,
          pttype: null,
          pttype_name: sheetName,
          initial_debt: remainingAmt > 0 ? grossDebt : 0,
          settled_amount: remainingAmt > 0 ? impliedSettled : 0,
          writeoff_amount: Math.max(0, writeoffAmt),
          remaining_balance: remainingAmt,
          counterparty_name: idxCounterparty >= 0 ? cleanIdStr(row[idxCounterparty], 255) : null,
          doc_no: idxDocNo >= 0 ? cleanIdStr(row[idxDocNo], 64) : null,
          rep_no: idxRepNo >= 0 ? cleanIdStr(row[idxRepNo], 64) : null,
          source_sheet: `${fileName}::${sheetName}`.slice(0, 100),
          date_anomaly: dateRes.anomaly,
          notes: dateRes.anomaly
            ? `[${dateRes.anomaly}] rawDate=${dateRes.rawText}`
            : null,
          row_number: excelRowNumber,
          is_batch_item: isBatchItem,
        });
      }
    }

    sheetSummaries.push(summary);
  }

  const totals = sheetSummaries.reduce(
    (acc, s) => {
      acc.sheetCount += 1;
      if (s.mappedAccountCode) acc.mappedSheetCount += 1;
      else acc.unmappedSheetCount += 1;
      acc.totalDataRows += s.totalDataRows;
      acc.openRowCount += s.openRowCount;
      acc.skippedZeroCount += s.skippedZeroCount;
      acc.negativeRowCount += s.negativeRowCount;
      acc.dateAutoFixedCount += s.dateAutoFixedCount;
      acc.dateNeedsReviewCount += s.dateNeedsReviewCount;
      acc.totalRemainingAmount = roundMoney(acc.totalRemainingAmount + s.totalRemainingAmount);
      return acc;
    },
    {
      sheetCount: 0,
      mappedSheetCount: 0,
      unmappedSheetCount: 0,
      totalDataRows: 0,
      openRowCount: 0,
      skippedZeroCount: 0,
      negativeRowCount: 0,
      dateAutoFixedCount: 0,
      dateNeedsReviewCount: 0,
      totalRemainingAmount: 0,
    }
  );

  return {
    fileName,
    sheetSummaries,
    items,
    anomalies,
    totals,
  };
}
