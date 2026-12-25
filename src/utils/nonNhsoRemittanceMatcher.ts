import type { NonNhsoCandidateItem } from '../services/hosxpService';

export type RemittanceMatchLevel = 'exact' | 'strong' | 'weak';

export interface RemittanceRowMatch {
  visit_key: string;
  match_level: RemittanceMatchLevel;
  paid_amount: number;
  external_ref: string;
  note: string;
  matched_row_count: number;
}

export interface UnmatchedRemittanceRow {
  row_index: number;
  vn: string;
  an: string;
  hn: string;
  cid: string;
  service_date: string;
  paid_amount: number;
  external_ref: string;
  note: string;
  reason: string;
}

export interface RemittanceMatchResult {
  matchedByVisitKey: Record<string, RemittanceRowMatch>;
  summary: {
    totalRows: number;
    exactCount: number;
    strongCount: number;
    weakCount: number;
    unmatchedCount: number;
    totalMatchedAmount: number;
  };
  unmatchedRows: UnmatchedRemittanceRow[];
}

const normalizeHeaderKey = (key: string): string =>
  key
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[._\-\\/()[\]{}:%]/g, '');

const VN_ALIASES = ['vn', 'visit_no', 'visitno', 'เลขvisit', 'เลขที่visit'];
const AN_ALIASES = ['an', 'admit_no', 'admitno', 'เลขan'];
const HN_ALIASES = ['hn', 'patient_hn', 'รหัสผู้ป่วย'];
const CID_ALIASES = ['cid', 'pid', 'idcard', 'citizen_id', 'เลขบัตรประชาชน', 'เลขประชาชน', 'บัตรประชาชน'];
const DATE_ALIASES = [
  'service_date',
  'vstdate',
  'dchdate',
  'regdate',
  'visit_date',
  'date',
  'วันที่รับบริการ',
  'วันที่บริการ',
  'วันที่รักษา',
  'วันรับบริการ',
];
const PAID_ALIASES = [
  'paid_amount',
  'paid',
  'amount',
  'receive_amount',
  'received',
  'compensate',
  'pay',
  'ยอดรับโอน',
  'ยอดรับโอนจริง',
  'ยอดจ่าย',
  'ยอดชดเชย',
  'เงินชดเชย',
  'จำนวนเงิน',
  'ยอดเงินรับ',
];
const REF_ALIASES = [
  'external_ref',
  'ref',
  'ref_no',
  'claim_no',
  'doc_no',
  'invoice_no',
  'receipt_no',
  'เลขที่เคลม',
  'เลขที่อ้างอิง',
  'เลขเคลม',
  'เลขที่เอกสาร',
];
const NOTE_ALIASES = ['note', 'notes', 'remark', 'remarks', 'comment', 'หมายเหตุ', 'สาเหตุ'];

const ALL_RECOGNIZED_HEADERS = new Set(
  [
    ...VN_ALIASES,
    ...AN_ALIASES,
    ...HN_ALIASES,
    ...CID_ALIASES,
    ...DATE_ALIASES,
    ...PAID_ALIASES,
    ...REF_ALIASES,
    ...NOTE_ALIASES,
  ].map(normalizeHeaderKey)
);

const SUMMARY_ROW_TOKENS = ['รวม', 'รวมทั้งสิ้น', 'ยอดรวม', 'total', 'subtotal', 'grandtotal', 'สรุป'];

export interface ExtractedMatrixResult {
  rows: Record<string, unknown>[];
  headerRowIndex: number;
  skippedFooterRows: number;
}

/**
 * ตรวจหาแถวหัวตารางอัตโนมัติ (รองรับไฟล์ที่มีหัวรายงาน/โลโก้ใน 20 แถวแรก)
 * และข้ามแถวว่างหรือแถวสรุปยอดท้ายตาราง (รวม/Total/สรุป)
 */
export const extractRemittanceRowsFromMatrix = (matrix: unknown[][]): ExtractedMatrixResult => {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return { rows: [], headerRowIndex: 0, skippedFooterRows: 0 };
  }

  const scanLimit = Math.min(matrix.length, 20);
  let bestRowIndex = 0;
  let bestScore = 0;

  for (let i = 0; i < scanLimit; i += 1) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    let score = 0;
    const seen = new Set<string>();
    for (const cell of row) {
      const normalized = normalizeHeaderKey(String(cell ?? ''));
      if (normalized && ALL_RECOGNIZED_HEADERS.has(normalized) && !seen.has(normalized)) {
        seen.add(normalized);
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRowIndex = i;
    }
  }

  const headerRowIndex = bestScore >= 2 ? bestRowIndex : 0;
  const rawHeaders = Array.isArray(matrix[headerRowIndex]) ? matrix[headerRowIndex] : [];
  const headers = rawHeaders.map((cell, idx) => {
    const label = String(cell ?? '').trim();
    return label || `__col_${idx}`;
  });

  const rows: Record<string, unknown>[] = [];
  let skippedFooterRows = 0;

  for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
    const rawRow = Array.isArray(matrix[r]) ? matrix[r] : [];
    const obj: Record<string, unknown> = {};
    let hasNonEmpty = false;

    for (let c = 0; c < headers.length; c += 1) {
      const val = rawRow[c] ?? '';
      if (val !== '' && val != null) hasNonEmpty = true;
      obj[headers[c]] = val;
    }
    if (!hasNonEmpty) continue;

    const vn = pickField(obj, VN_ALIASES);
    const an = pickField(obj, AN_ALIASES);
    const hn = pickField(obj, HN_ALIASES);
    const cid = pickField(obj, CID_ALIASES);

    if (!vn && !an && !hn && !cid) {
      const joined = rawRow
        .map((cell) => String(cell ?? '').trim().toLowerCase().replace(/\s+/g, ''))
        .join(' ');
      if (SUMMARY_ROW_TOKENS.some((tok) => joined.includes(tok))) {
        skippedFooterRows += 1;
        continue;
      }
    }

    rows.push(obj);
  }

  return { rows, headerRowIndex, skippedFooterRows };
};

const pickField = (row: Record<string, unknown>, aliases: string[]): string => {
  const aliasSet = new Set(aliases.map(normalizeHeaderKey));
  for (const [key, val] of Object.entries(row)) {
    if (aliasSet.has(normalizeHeaderKey(key))) {
      const str = val == null ? '' : String(val).trim();
      if (str !== '') return str;
    }
  }
  return '';
};

const pickRawField = (row: Record<string, unknown>, aliases: string[]): unknown => {
  const aliasSet = new Set(aliases.map(normalizeHeaderKey));
  for (const [key, val] of Object.entries(row)) {
    if (aliasSet.has(normalizeHeaderKey(key)) && val != null && String(val).trim() !== '') {
      return val;
    }
  }
  return null;
};

const toValidIso = (year: number, month: number, day: number): string | null => {
  const ceYear = year >= 2400 ? year - 543 : year;
  if (ceYear < 1950 || ceYear > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(ceYear, month - 1, day));
  if (
    dt.getUTCFullYear() !== ceYear ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${ceYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export const normalizeThaiOrIsoDate = (raw: unknown): string | null => {
  if (raw == null || raw === '') return null;

  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return toValidIso(raw.getFullYear(), raw.getMonth() + 1, raw.getDate());
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Excel serial date (days since 1899-12-30; 25569 = 1970-01-01)
    if (raw > 20000 && raw < 80000) {
      const utcMs = Math.round((raw - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      return toValidIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    return null;
  }

  const text = String(raw).trim();
  if (!text) return null;

  // Handle plain numeric Excel serial passed as string
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const num = Number(text);
    if (num > 20000 && num < 80000) {
      const utcMs = Math.round((num - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      return toValidIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
  }

  // Strip time portion (e.g. "2026-12-18 10:30:00" or "2026-12-18T10:30:00")
  const datePart = text.split(/[T\s]/)[0].trim();

  // YYYY-MM-DD or YYYY/MM/DD (CE or BE)
  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(datePart);
  if (ymd) {
    return toValidIso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY (CE or BE)
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(datePart);
  if (dmy) {
    return toValidIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }

  // YYYYMMDD (8 digits, CE or BE)
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(datePart);
  if (compact) {
    return toValidIso(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  }

  return null;
};

const parseAmount = (raw: string): number => {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,฿\s]/g, '').replace(/บาท/g, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? Number(parsed.toFixed(2)) : 0;
};

const normalizeToken = (val: string | null | undefined): string =>
  String(val || '').trim();

const normalizeCid = (val: string | null | undefined): string =>
  String(val || '').replace(/\D/g, '');

const MATCH_RANK: Record<RemittanceMatchLevel, number> = {
  exact: 3,
  strong: 2,
  weak: 1,
};

export const matchRemittanceRows = (
  excelRows: Record<string, unknown>[],
  candidates: NonNhsoCandidateItem[]
): RemittanceMatchResult => {
  const byVn = new Map<string, NonNhsoCandidateItem>();
  const byAn = new Map<string, NonNhsoCandidateItem>();
  const byHnDate = new Map<string, NonNhsoCandidateItem[]>();
  const byCidDate = new Map<string, NonNhsoCandidateItem[]>();
  const byHn = new Map<string, NonNhsoCandidateItem[]>();
  const byCid = new Map<string, NonNhsoCandidateItem[]>();

  for (const c of candidates) {
    const vn = normalizeToken(c.vn);
    const an = normalizeToken(c.an);
    const hn = normalizeToken(c.hn);
    const cid = normalizeCid(c.cid);
    const dt = normalizeToken(c.service_date);

    if (vn && !byVn.has(vn)) byVn.set(vn, c);
    if (an && !byAn.has(an)) byAn.set(an, c);
    if (hn) {
      const list = byHn.get(hn) || [];
      list.push(c);
      byHn.set(hn, list);
      if (dt) {
        const key = `${hn}|${dt}`;
        const dtList = byHnDate.get(key) || [];
        dtList.push(c);
        byHnDate.set(key, dtList);
      }
    }
    if (cid) {
      const list = byCid.get(cid) || [];
      list.push(c);
      byCid.set(cid, list);
      if (dt) {
        const key = `${cid}|${dt}`;
        const dtList = byCidDate.get(key) || [];
        dtList.push(c);
        byCidDate.set(key, dtList);
      }
    }
  }

  const matchedByVisitKey: Record<string, RemittanceRowMatch> = {};
  const unmatchedRows: UnmatchedRemittanceRow[] = [];

  excelRows.forEach((row, index) => {
    const vn = normalizeToken(pickField(row, VN_ALIASES));
    const an = normalizeToken(pickField(row, AN_ALIASES));
    const hn = normalizeToken(pickField(row, HN_ALIASES));
    const cid = normalizeCid(pickField(row, CID_ALIASES));
    const rawDate = pickRawField(row, DATE_ALIASES);
    const serviceDate = normalizeThaiOrIsoDate(rawDate) || '';
    const paidAmount = parseAmount(pickField(row, PAID_ALIASES));
    const externalRef = pickField(row, REF_ALIASES);
    const note = pickField(row, NOTE_ALIASES);

    // Skip completely blank trailing rows
    if (!vn && !an && !hn && !cid && paidAmount === 0 && !externalRef) {
      return;
    }

    let matched: NonNhsoCandidateItem | undefined;
    let level: RemittanceMatchLevel | undefined;

    if (an && byAn.has(an)) {
      matched = byAn.get(an);
      level = 'exact';
    } else if (vn && byVn.has(vn)) {
      matched = byVn.get(vn);
      level = 'exact';
    } else if (hn && serviceDate && (byHnDate.get(`${hn}|${serviceDate}`)?.length || 0) >= 1) {
      const list = byHnDate.get(`${hn}|${serviceDate}`)!;
      matched = list.find((c) => !c.already_settled) || list[0];
      level = 'strong';
    } else if (cid && serviceDate && (byCidDate.get(`${cid}|${serviceDate}`)?.length || 0) >= 1) {
      const list = byCidDate.get(`${cid}|${serviceDate}`)!;
      matched = list.find((c) => !c.already_settled) || list[0];
      level = 'strong';
    } else if (hn && byHn.get(hn)?.length === 1) {
      matched = byHn.get(hn)![0];
      level = 'weak';
    } else if (cid && byCid.get(cid)?.length === 1) {
      matched = byCid.get(cid)![0];
      level = 'weak';
    }

    if (!matched || !level) {
      const reason =
        hn || cid
          ? 'พบ HN/CID หลายรายการหรือไม่ตรงวันที่บริการใน HOSxP'
          : 'ไม่พบข้อมูลที่ตรงกับ VN/AN/HN/CID ในรายการลูกหนี้ช่วงที่ค้นหา';
      unmatchedRows.push({
        row_index: index + 1,
        vn,
        an,
        hn,
        cid,
        service_date: serviceDate || (rawDate ? String(rawDate) : ''),
        paid_amount: paidAmount,
        external_ref: externalRef,
        note,
        reason,
      });
      return;
    }

    const existing = matchedByVisitKey[matched.visit_key];
    if (existing) {
      const refs = [existing.external_ref, externalRef].filter(Boolean);
      const notes = [existing.note, note].filter(Boolean);
      matchedByVisitKey[matched.visit_key] = {
        visit_key: matched.visit_key,
        match_level: MATCH_RANK[level] > MATCH_RANK[existing.match_level] ? level : existing.match_level,
        paid_amount: Number((existing.paid_amount + paidAmount).toFixed(2)),
        external_ref: Array.from(new Set(refs)).join(', '),
        note: Array.from(new Set(notes)).join(' | '),
        matched_row_count: existing.matched_row_count + 1,
      };
    } else {
      matchedByVisitKey[matched.visit_key] = {
        visit_key: matched.visit_key,
        match_level: level,
        paid_amount: paidAmount,
        external_ref: externalRef,
        note,
        matched_row_count: 1,
      };
    }
  });

  const allMatches = Object.values(matchedByVisitKey);
  const exactCount = allMatches.filter((m) => m.match_level === 'exact').length;
  const strongCount = allMatches.filter((m) => m.match_level === 'strong').length;
  const weakCount = allMatches.filter((m) => m.match_level === 'weak').length;
  const totalMatchedAmount = Number(
    allMatches.reduce((sum, m) => sum + m.paid_amount, 0).toFixed(2)
  );

  return {
    matchedByVisitKey,
    summary: {
      totalRows: allMatches.reduce((s, m) => s + m.matched_row_count, 0) + unmatchedRows.length,
      exactCount,
      strongCount,
      weakCount,
      unmatchedCount: unmatchedRows.length,
      totalMatchedAmount,
    },
    unmatchedRows,
  };
};
