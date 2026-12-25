export type EclaimPatientType = 'OPD' | 'IPD';

export type EclaimGroupBy = 'error_group' | 'rep' | 'patient_type' | 'recorder' | 'inscl';

export interface EclaimCCodeRow {
  rowKey: string;
  rowNo: string;
  eclaimNo: string;
  patientType: EclaimPatientType;
  rawPatientType: string;
  inscl: string;
  cid: string;
  patientName: string;
  hn: string;
  an: string | null;
  vstdate: string;
  vsttime: string;
  dchdate: string | null;
  dchtime: string | null;
  dataStatus: string;
  recorderName: string;
  tranId: string;
  highCost: number;
  claimAmount: number;
  repNo: string;
  stmNo: string | null;
  seq: string | null;
  verifyDetail: string;
  denyWarning: string;
  denyCodes: string[];
  primaryGroupKey: string;
  primaryGroupLabel: string;
  channel: string;
}

export interface EclaimGroupSummary {
  key: string;
  label: string;
  count: number;
  opdCount: number;
  ipdCount: number;
  totalAmount: number;
  rowKeys: string[];
}

const decodeHtmlEntities = (text: string): string =>
  text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });

const stripHtmlTags = (html: string): string =>
  decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, '')
  )
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const normalizeCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const str = String(value).replace(/\u00a0/g, ' ').trim();
  return str;
};

const normalizeNullableField = (value: unknown): string | null => {
  const str = normalizeCell(value);
  if (!str) return null;
  const lower = str.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || str === '-') return null;
  return str;
};

const normalizeHeaderKey = (value: unknown): string =>
  normalizeCell(value)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[()]/g, '');

const parseMoney = (value: unknown): number => {
  const str = normalizeCell(value).replace(/,/g, '');
  if (!str || str.toLowerCase() === 'null') return 0;
  const num = Number(str);
  return Number.isFinite(num) ? Math.round((num + Number.EPSILON) * 100) / 100 : 0;
};

const parseTokenList = (value: string): string[] => {
  if (!value) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value.split(/[,;/\s]+/)) {
    const token = raw.trim();
    if (!token || token.toLowerCase() === 'null') continue;
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
};

const resolvePrimaryGroup = (
  verifyDetail: string,
  denyCodes: string[]
): { key: string; label: string } => {
  const cleanVerify = verifyDetail.trim();
  if (cleanVerify.toUpperCase() === 'DENY') {
    if (denyCodes.length > 0) {
      const joined = denyCodes.join(', ');
      return {
        key: `DENY:${denyCodes.join(',')}`,
        label: `DENY (${joined})`,
      };
    }
    return { key: 'DENY', label: 'DENY (ปฏิเสธจ่าย)' };
  }

  const verifyTokens = parseTokenList(cleanVerify);
  if (verifyTokens.length > 0) {
    const key = verifyTokens.join(',');
    if (denyCodes.length > 0) {
      return {
        key: `${key}:${denyCodes.join(',')}`,
        label: `${verifyTokens.join(', ')} (${denyCodes.join(', ')})`,
      };
    }
    return { key, label: verifyTokens.join(', ') };
  }

  if (denyCodes.length > 0) {
    return {
      key: denyCodes.join(','),
      label: denyCodes.join(', '),
    };
  }

  return { key: 'UNKNOWN', label: 'ไม่ระบุรหัสติด C' };
};

interface ColumnIndexMap {
  row: number;
  eclaimNo: number;
  patientType: number;
  inscl: number;
  cid: number;
  patientName: number;
  hn: number;
  an: number;
  vstdate: number;
  vsttime: number;
  dchdate: number;
  dchtime: number;
  dataStatus: number;
  recorderName: number;
  tranId: number;
  highCost: number;
  claimAmount: number;
  repNo: number;
  stmNo: number;
  seq: number;
  verifyDetail: number;
  denyWarning: number;
  channel: number;
}

const findHeaderColumnIndex = (headers: string[], candidates: string[]): number => {
  const normalizedHeaders = headers.map(normalizeHeaderKey);
  for (const candidate of candidates) {
    const target = normalizeHeaderKey(candidate);
    const exactIdx = normalizedHeaders.findIndex((h) => h === target);
    if (exactIdx >= 0) return exactIdx;
  }
  for (const candidate of candidates) {
    const target = normalizeHeaderKey(candidate);
    const partialIdx = normalizedHeaders.findIndex((h) => h.includes(target));
    if (partialIdx >= 0) return partialIdx;
  }
  return -1;
};

const buildColumnMap = (headers: string[]): ColumnIndexMap => ({
  row: findHeaderColumnIndex(headers, ['row', 'ลำดับ']),
  eclaimNo: findHeaderColumnIndex(headers, ['EClaim No', 'eclaimno', 'eclaim_no']),
  patientType: findHeaderColumnIndex(headers, ['ประเภทผู้ป่วย', 'patient_type', 'ptype']),
  inscl: findHeaderColumnIndex(headers, ['สิทธิประโยชน์', 'inscl', 'สิทธิ']),
  cid: findHeaderColumnIndex(headers, ['หมายเลขบัตร', 'cid', 'pid', 'เลขบัตรประชาชน']),
  patientName: findHeaderColumnIndex(headers, ['ชื่อผู้ป่วย', 'patient_name', 'name']),
  hn: findHeaderColumnIndex(headers, ['เลขบัตรประจำตัวผู้ป่วย(HN)', 'เลขบัตรประจำตัวผู้ป่วยhn', 'hn']),
  an: findHeaderColumnIndex(headers, ['บัตรประจำตัวผู้ป่วยใน (AN)', 'บัตรประจำตัวผู้ป่วยในan', 'an']),
  vstdate: findHeaderColumnIndex(headers, ['วันที่เข้ารับบริการ', 'vstdate', 'dateopd']),
  vsttime: findHeaderColumnIndex(headers, ['เวลารับบริการ', 'vsttime', 'timeopd']),
  dchdate: findHeaderColumnIndex(headers, ['วันที่จำหน่าย', 'dchdate']),
  dchtime: findHeaderColumnIndex(headers, ['เวลาจำหน่าย', 'dchtime']),
  dataStatus: findHeaderColumnIndex(headers, ['สถานะข้อมูล', 'status']),
  recorderName: findHeaderColumnIndex(headers, ['ชื่อผู้บันทึกเบิกชดเชย', 'recorder']),
  tranId: findHeaderColumnIndex(headers, ['Tran ID', 'tranid', 'tran_id']),
  highCost: findHeaderColumnIndex(headers, ['ค่าใช้จ่ายสูง', 'highcost']),
  claimAmount: findHeaderColumnIndex(headers, ['ยอดเรียกเก็บ', 'charge', 'amount']),
  repNo: findHeaderColumnIndex(headers, ['REP', 'repno']),
  stmNo: findHeaderColumnIndex(headers, ['STM', 'stmno']),
  seq: findHeaderColumnIndex(headers, ['SEQ', 'vn']),
  verifyDetail: findHeaderColumnIndex(headers, ['รายละเอียดการตรวจสอบ', 'errorcode', 'verify']),
  denyWarning: findHeaderColumnIndex(headers, ['Deny/Warning', 'denywarning', 'deny']),
  channel: findHeaderColumnIndex(headers, ['Channel', 'ช่องทาง']),
});

const isRecognizedHeaderRow = (cells: string[]): boolean => {
  const map = buildColumnMap(cells);
  return map.hn >= 0 && (map.seq >= 0 || map.eclaimNo >= 0) && (map.verifyDetail >= 0 || map.repNo >= 0);
};

const getCell = (cells: string[], idx: number): string => (idx >= 0 && idx < cells.length ? cells[idx] : '');

const mapRowCells = (
  cells: string[],
  colMap: ColumnIndexMap,
  fallbackIndex: number,
  seenRowKeys: Map<string, number>
): EclaimCCodeRow | null => {
  const hn = normalizeNullableField(getCell(cells, colMap.hn)) || '';
  const eclaimNo = normalizeNullableField(getCell(cells, colMap.eclaimNo)) || '';
  const seq = normalizeNullableField(getCell(cells, colMap.seq));
  const an = normalizeNullableField(getCell(cells, colMap.an));
  if (!hn && !eclaimNo && !seq && !an) return null;

  const rawPatientType = normalizeNullableField(getCell(cells, colMap.patientType)) || '';
  const patientType: EclaimPatientType =
    rawPatientType === '2' || rawPatientType.toUpperCase() === 'IPD' || (!seq && Boolean(an))
      ? 'IPD'
      : 'OPD';

  const rowNo = normalizeNullableField(getCell(cells, colMap.row)) || String(fallbackIndex);
  const verifyDetail = normalizeNullableField(getCell(cells, colMap.verifyDetail)) || '';
  const denyWarning = normalizeNullableField(getCell(cells, colMap.denyWarning)) || '';
  const denyCodes = parseTokenList(denyWarning);
  const primaryGroup = resolvePrimaryGroup(verifyDetail, denyCodes);

  const baseKey = `${eclaimNo || 'NO_ECLAIM'}|${patientType}|${an || seq || hn}|${rowNo}`;
  const dupCount = seenRowKeys.get(baseKey) || 0;
  seenRowKeys.set(baseKey, dupCount + 1);
  const rowKey = dupCount === 0 ? baseKey : `${baseKey}#${dupCount}`;

  return {
    rowKey,
    rowNo,
    eclaimNo,
    patientType,
    rawPatientType,
    inscl: normalizeNullableField(getCell(cells, colMap.inscl)) || 'UCS',
    cid: normalizeNullableField(getCell(cells, colMap.cid)) || '',
    patientName: normalizeNullableField(getCell(cells, colMap.patientName)) || '',
    hn,
    an,
    vstdate: normalizeNullableField(getCell(cells, colMap.vstdate)) || '',
    vsttime: normalizeNullableField(getCell(cells, colMap.vsttime)) || '',
    dchdate: normalizeNullableField(getCell(cells, colMap.dchdate)),
    dchtime: normalizeNullableField(getCell(cells, colMap.dchtime)),
    dataStatus: normalizeNullableField(getCell(cells, colMap.dataStatus)) || '',
    recorderName: normalizeNullableField(getCell(cells, colMap.recorderName)) || '',
    tranId: normalizeNullableField(getCell(cells, colMap.tranId)) || '',
    highCost: parseMoney(getCell(cells, colMap.highCost)),
    claimAmount: parseMoney(getCell(cells, colMap.claimAmount)),
    repNo: normalizeNullableField(getCell(cells, colMap.repNo)) || '',
    stmNo: normalizeNullableField(getCell(cells, colMap.stmNo)),
    seq,
    verifyDetail,
    denyWarning,
    denyCodes,
    primaryGroupKey: primaryGroup.key,
    primaryGroupLabel: primaryGroup.label,
    channel: normalizeNullableField(getCell(cells, colMap.channel)) || 'FDH',
  };
};

export function parseEclaimHtmlTable(htmlText: string): EclaimCCodeRow[] {
  const source = String(htmlText || '');
  if (!source.trim()) return [];

  const rowMatches = Array.from(source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi));
  const parsedMatrix: string[][] = [];

  for (const rowMatch of rowMatches) {
    const rowHtml = rowMatch[1] || '';
    const cellMatches = Array.from(rowHtml.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi));
    if (cellMatches.length === 0) continue;
    parsedMatrix.push(cellMatches.map((m) => stripHtmlTags(m[1] || '')));
  }

  return parseEclaimMatrixRows(parsedMatrix);
}

export function parseEclaimMatrixRows(matrix: unknown[][]): EclaimCCodeRow[] {
  if (!Array.isArray(matrix) || matrix.length === 0) return [];
  const normalizedRows = matrix.map((row) =>
    Array.isArray(row) ? row.map((cell) => normalizeCell(cell)) : []
  );

  const headerIndex = normalizedRows.findIndex((row) => isRecognizedHeaderRow(row));
  if (headerIndex < 0) return [];

  const colMap = buildColumnMap(normalizedRows[headerIndex]);
  const seenRowKeys = new Map<string, number>();
  const out: EclaimCCodeRow[] = [];

  for (let i = headerIndex + 1; i < normalizedRows.length; i++) {
    const cells = normalizedRows[i];
    if (!cells.some(Boolean)) continue;
    const mapped = mapRowCells(cells, colMap, i - headerIndex, seenRowKeys);
    if (mapped) out.push(mapped);
  }

  return out;
}

export function parseEclaimFileTextOrWorkbook(
  text: string | null,
  matrix?: unknown[][] | null
): EclaimCCodeRow[] {
  if (text && /<table[\s>]/i.test(text)) {
    const htmlParsed = parseEclaimHtmlTable(text);
    if (htmlParsed.length > 0) return htmlParsed;
  }
  if (matrix && matrix.length > 0) {
    return parseEclaimMatrixRows(matrix);
  }
  if (text && text.trim()) {
    const lines = text
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => line.split(/\t|,/));
    return parseEclaimMatrixRows(lines);
  }
  return [];
}

export function groupEclaimRows(
  rows: EclaimCCodeRow[],
  groupBy: EclaimGroupBy
): EclaimGroupSummary[] {
  const map = new Map<string, EclaimGroupSummary>();

  for (const row of rows) {
    let key = '';
    let label = '';
    if (groupBy === 'error_group') {
      key = row.primaryGroupKey;
      label = row.primaryGroupLabel;
    } else if (groupBy === 'rep') {
      key = row.repNo || 'NO_REP';
      label = row.repNo ? `REP ${row.repNo}` : 'ไม่ระบุ REP';
    } else if (groupBy === 'patient_type') {
      key = row.patientType;
      label = row.patientType === 'IPD' ? 'ผู้ป่วยใน (IPD)' : 'ผู้ป่วยนอก (OPD)';
    } else if (groupBy === 'recorder') {
      key = row.recorderName || 'ไม่ระบุผู้บันทึก';
      label = row.recorderName || 'ไม่ระบุผู้บันทึก';
    } else {
      key = row.inscl || 'ไม่ระบุสิทธิ';
      label = row.inscl || 'ไม่ระบุสิทธิ';
    }

    const existing = map.get(key) || {
      key,
      label,
      count: 0,
      opdCount: 0,
      ipdCount: 0,
      totalAmount: 0,
      rowKeys: [],
    };
    existing.count += 1;
    if (row.patientType === 'IPD') existing.ipdCount += 1;
    else existing.opdCount += 1;
    existing.totalAmount = Math.round((existing.totalAmount + row.claimAmount + Number.EPSILON) * 100) / 100;
    existing.rowKeys.push(row.rowKey);
    map.set(key, existing);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.key.localeCompare(b.key);
  });
}
