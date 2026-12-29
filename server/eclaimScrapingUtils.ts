/**
 * Pure helper utilities for NHSO e-Claim scraping, filename deduplication,
 * fund/type classification, and download link scoring.
 */

/** ปลายทางที่ระบบยอมส่ง token หรือ session ของ สปสช. ไปให้ */
export function isAllowedNhsoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && (parsed.hostname === 'nhso.go.th' || parsed.hostname.endsWith('.nhso.go.th'));
  } catch {
    return false;
  }
}

export type EclaimFileType = 'REP' | 'STM' | 'INV';

/**
 * Builds a type-scoped filename/stem lookup key so REP and STM duplicate
 * caches do not collide for the same filename or stem alias.
 */
export function buildTypedFilenameCacheKey(dataType: string, nameOrAlias: string): string {
  const normalizedType = String(dataType || '').trim().toUpperCase();
  const normalizedName = String(nameOrAlias || '').trim().toLowerCase();
  return `${normalizedType}|${normalizedName}`;
}

/**
 * Resolves the import data type for NHSO Finance Report rows across all funds
 * (lgo, sss, ucs, ofc, bkk). Keeps explicit INV requests as INV and treats
 * STM/ALL/default as STM.
 */
export function resolveFinanceReportImportType(requestedFileType: string): EclaimFileType {
  return String(requestedFileType || '').trim().toUpperCase() === 'INV' ? 'INV' : 'STM';
}

/**
 * Generates normalized filename stem aliases so legacy Statement IDs
 * (e.g. `11101_OP202605_01`), prefixed names (`STM_11101_OP202605_01.xls`),
 * and browser duplicate suffixes (` (1)`) match consistently.
 */
export function getFilenameStemAliases(name: string): string[] {
  const base = String(name || '')
    .trim()
    .split(/[\\/]/)
    .pop() || '';
  if (!base) return [];

  const withoutSheet = base.replace(/\s+\[.*\]$/, '');
  const withoutExt = withoutSheet.replace(/\.(ecd|xls|xlsx|zip|csv|txt)$/i, '');
  const normalized = withoutExt
    .replace(/\s*\(\d+\)\s*$/, '')
    .trim()
    .toLowerCase();
  if (!normalized) return [];

  const aliases = new Set<string>([normalized]);
  const rawLower = withoutExt.trim().toLowerCase();
  if (rawLower && rawLower !== normalized) {
    aliases.add(rawLower);
  }

  const prefixMatch = normalized.match(/^(?:stm|rep|inv)_(.+)$/);
  if (prefixMatch?.[1]) {
    aliases.add(prefixMatch[1]);
  } else if (/^\d{5}_(?:op|ip)(?:ucs|cs|lgo|bkk|ofc|sss)?20\d{4}_\d+/.test(normalized)) {
    aliases.add(`stm_${normalized}`);
  }

  // Strip collision suffix `_NNN` previously appended by frontend batch downloads
  // on timestamped e-Claim names (e.g. eclaim_11101_op_25680912_193540089_545 -> eclaim_11101_op_25680912_193540089)
  const collisionMatch = normalized.match(/^((?:eclaim|rep|stm)_[a-z0-9_]+_\d{8}_\d{6,9})_\d{1,4}$/);
  if (collisionMatch?.[1]) {
    aliases.add(collisionMatch[1]);
  }

  return Array.from(aliases);
}

export interface ImportedBatchRow {
  id: number;
  data_type?: string | null;
  source_filename?: string | null;
  row_count?: number | null;
  replaces_batch_id?: number | null;
  created_str?: string | null;
}

/** Columns needed by selectKnownImportedBatches. */
export const IMPORTED_BATCH_NAMES_SQL = `SELECT id, data_type, source_filename, row_count, replaces_batch_id,
         DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_str
  FROM repstm_import_batch
  ORDER BY id DESC`;

/**
 * Lists the filenames whose contents are held by an active batch, newest first.
 * The same statement can be re-imported under another name
 * (`STM_11101_OPUCS256903_01.xls` -> `STM_11101_UCS_11101_OPUCS256903_01_OP.xls`), which
 * hides the first batch. Its name still counts as imported, but only when the batch
 * that replaced it has the same data type and at least as many rows; the returned id
 * is the active batch. Names alone are not enough: some long-named files are partial.
 */
export function selectKnownImportedBatches(rows: ImportedBatchRow[]): Array<{
  id: number;
  data_type: string;
  source_filename: string;
  created_str: string;
}> {
  const successors = new Map<number, ImportedBatchRow[]>();
  for (const row of rows) {
    const previousId = Number(row.replaces_batch_id || 0);
    if (previousId) successors.set(previousId, [...(successors.get(previousId) || []), row]);
  }
  const typeOf = (row: ImportedBatchRow) => String(row.data_type || '').trim().toUpperCase();

  const findActiveHolder = (row: ImportedBatchRow): ImportedBatchRow | null => {
    const visited = new Set<number>();
    const pending = [row];
    while (pending.length > 0) {
      const current = pending.pop()!;
      const id = Number(current.id);
      if (visited.has(id)) continue;
      visited.add(id);
      const next = successors.get(id);
      if (!next) return current;
      pending.push(...next.filter((candidate) => (
        typeOf(candidate) === typeOf(row) && Number(candidate.row_count || 0) >= Number(row.row_count || 0)
      )));
    }
    return null;
  };

  return [...rows]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .flatMap((row) => {
      const sourceFilename = String(row.source_filename || '').trim();
      const holder = sourceFilename ? findActiveHolder(row) : null;
      return holder
        ? [{
            id: Number(holder.id),
            data_type: typeOf(row),
            source_filename: sourceFilename,
            created_str: String(holder.created_str || ''),
          }]
        : [];
    });
}

/**
 * Returns true if the filename is a real NHSO document name (not a synthetic placeholder
 * generated when the table row has no explicit filename column).
 */
export function isConcreteEclaimFilename(name: string): boolean {
  const base = String(name || '').trim().split(/[\\/]/).pop() || '';
  if (!base || base.length < 8) return false;
  if (/^(?:nhso|eclaim|download|file|stm_legacy|stm_client)_[a-z0-9_-]*$/i.test(base.replace(/\.[a-z0-9]+$/i, ''))) {
    if (!/\d{5}_(?:op|ip|cocd|socd|focd|signstm)/i.test(base) && !/^eclaim_\d{5}_/i.test(base)) {
      return false;
    }
  }
  if (/^stm_20\d{4}_/i.test(base)) return false;
  return /^(?:eclaim_\d{5}_|\d{5}_|stm_\d{5}_|rep_\d{5}_|dcmh|ddow|ddsa|dmtb|lgo-hd)/i.test(base)
    || /\.(?:xls|xlsx|zip|csv|ecd)$/i.test(base);
}

/**
 * Detects whether an e-Claim table row represents an incomplete, pending, failed,
 * or cancelled record that should NOT be downloaded.
 */
export function isIncompleteEclaimRowStatus(input: string | string[]): boolean {
  const cells = Array.isArray(input) ? input.map((c) => String(c || '').trim()) : [String(input || '').trim()];
  const joined = cells.join(' ').trim();
  if (!joined) return true;

  // Hard failure / incomplete status markers (always incomplete)
  const hardIncomplete = /(?:รอประมวลผล|กำลังประมวลผล|รอตรวจสอบ|กำลังตรวจสอบ|ประมวลผลไม่สำเร็จ|ไม่ผ่านการตรวจสอบ|นำเข้าไม่สำเร็จ|ผิดพลาด|ล้มเหลว|ยกเลิก|ไม่สมบูรณ์|ยังไม่ออกผล|ไม่มีข้อมูล|อยู่ระหว่างดำเนินการ|\bpending\b|\bprocessing\b|\bfailed\b|\bcancell?ed\b)/i;
  if (hardIncomplete.test(joined)) return true;

  // Standalone "error" in status cells (ignore filenames that might contain "error")
  const hasErrorStatusCell = cells.some((cell) => (
    !/\.(?:xls|xlsx|zip|csv|ecd)$/i.test(cell) && /^\s*(?:error|fail|invalid|incomplete|ไม่ผ่าน)\s*$/i.test(cell)
  ));
  if (hasErrorStatusCell) return true;

  return false;
}

export interface DownloadedBufferValidationResult {
  valid: boolean;
  kind: 'excel' | 'zip' | 'csv' | 'pdf' | 'html' | 'empty' | 'invalid';
  reason?: string;
}

/**
 * Validates that a downloaded NHSO payload is a real, complete REP/STM file
 * (OLE2 XLS, XLSX/ZIP, or non-HTML tabular text) and not an empty file, PDF summary,
 * or NHSO HTML login/error page disguised with an .xls extension.
 */
export function validateDownloadedRepstmBuffer(
  buffer: Buffer,
  filename: string,
  contentType = ''
): DownloadedBufferValidationResult {
  if (!buffer || buffer.length < 64) {
    return { valid: false, kind: 'empty', reason: `ไฟล์ว่างหรือไม่สมบูรณ์ (${buffer?.length || 0} bytes)` };
  }

  // PDF magic bytes
  if (buffer.subarray(0, 5).toString('utf8') === '%PDF-' || /application\/pdf/i.test(contentType)) {
    return { valid: false, kind: 'pdf', reason: 'ไฟล์ที่ได้เป็นเอกสาร PDF สรุป ไม่ใช่ไฟล์ Excel/ZIP สำหรับนำเข้า' };
  }

  // OLE2 Compound Document (.xls)
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return { valid: true, kind: 'excel' };
  }

  // ZIP / XLSX (PK\x03\x04)
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return { valid: true, kind: /\.xlsx$/i.test(filename) ? 'excel' : 'zip' };
  }

  // Inspect leading text for HTML login/error pages or XML/CSV
  const headText = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8').trimStart();
  const headLower = headText.toLowerCase();

  // NHSO SSO / Error HTML page disguised as .xls
  if (
    headLower.startsWith('<!doctype html')
    || headLower.startsWith('<html')
    || headLower.startsWith('<script')
    || /LoginSSOAction|has no explicit mapping for \/error|ประกาศใช้งานระบบ SSO|คุณไม่มีสิทธิ์เข้าใช้งาน|session.*expired|404 not found|500 internal server/i.test(headText)
  ) {
    // Allow legacy HTML-table Excel exports ONLY when they actually contain <table> data and NOT SSO/error markers
    const isHtmlErrorOrLogin = /LoginSSOAction|has no explicit mapping for \/error|ประกาศใช้งานระบบ SSO|คุณไม่มีสิทธิ์เข้าใช้งาน|<form[^>]+login|<title>[^<]*error/i.test(headText);
    const hasDataTable = /<table\b/i.test(headText) && /<tr\b/i.test(headText);
    if (!isHtmlErrorOrLogin && hasDataTable) {
      return { valid: true, kind: 'excel' };
    }
    return { valid: false, kind: 'html', reason: 'สปสช. ส่งกลับมาเป็นหน้าเว็บ Error/Login ไม่ใช่ไฟล์ข้อมูลที่สมบูรณ์' };
  }

  // SpreadsheetML / NHSO XML
  if (headLower.startsWith('<?xml') || /<(?:workbook|stmstm|stmlist)\b/i.test(headText)) {
    return { valid: true, kind: 'excel' };
  }

  // CSV / TSV / TXT with multiple lines
  if (/\.(?:csv|txt)$/i.test(filename) && headText.includes('\n')) {
    return { valid: true, kind: 'csv' };
  }

  return { valid: false, kind: 'invalid', reason: 'รูปแบบไฟล์ไม่ถูกต้องหรือไม่สมบูรณ์ (ไม่ใช่ Excel/ZIP/CSV)' };
}

/**
 * Infers the actual e-Claim file type from filename when pages mix REP and STM rows.
 */
export function inferDetectedTypeFromFilename(
  filename: string,
  defaultType: EclaimFileType
): EclaimFileType {
  const f = String(filename || '').trim();
  if (!f) return defaultType;
  const upper = f.toUpperCase();

  if (
    /^STM_|COCDSTM|SOCDSTM|FOCDSTM|LGO-HD|\d{5}_(?:OP|IP)(?:UCS|CS|LGO|BKK|OFC|SSS)?20\d{4}_\d+/i.test(upper)
  ) {
    return 'STM';
  }
  if (/^ECLAIM_|\bREP[_-]/i.test(upper) && !upper.includes('STM')) {
    return 'REP';
  }
  if (/^INV_|\bINV[_-]/i.test(upper)) {
    return 'INV';
  }
  return defaultType;
}

/**
 * Maps Thai/English e-Claim benefit scheme labels to canonical 3-letter fund codes.
 */
export function inferFundFromBenefitLabel(label: string, fallback = ''): string {
  const text = String(label || '').trim();
  if (!text) return fallback;
  const upper = text.toUpperCase();

  if (/ข้าราชการ|CSMBS|\bOFC\b|กรมบัญชีกลาง|CSCD/.test(upper)) return 'OFC';
  if (/อปท|ท้องถิ่น|\bLGO\b/.test(upper)) return 'LGO';
  if (/กทม|กรุงเทพ|\bBKK\b/.test(upper)) return 'BKK';
  if (/ประกันสังคม|\bSSS\b|SSOP/.test(upper)) return 'SSS';
  if (/บัตรทอง|หลักประกันสุขภาพ|\bUCS\b|\bUC\b/.test(upper)) return 'UCS';
  return fallback || upper;
}

/**
 * Infers canonical fund code from e-Claim filename or table row text (both EN and Thai).
 */
export function inferFundFromFilenameOrRow(filename: string, cells: string[], defaultFund = ''): string {
  const combined = `${filename} ${cells.join(' ')}`.toUpperCase();
  if (/OPLGO|IPLGO|_LGO|LGO[_.\s-]|อปท|ท้องถิ่น/.test(combined)) return 'LGO';
  if (/OPCS|IPCS|_OFC|OFC[_.\s-]|CSMBS|COCD|FOCD|ข้าราชการ|กรมบัญชีกลาง/.test(combined)) return 'OFC';
  if (/OPBKK|IPBKK|_BKK|BKK[_.\s-]|กทม|กรุงเทพ/.test(combined)) return 'BKK';
  if (/OPUCS|IPUCS|ORF|_UCS|UCS[_.\s-]|WEL|บัตรทอง|หลักประกันสุขภาพ/.test(combined)) return 'UCS';
  if (/SSS|SSOP|SOCD|SIGNSTM|ประกันสังคม/.test(combined)) return 'SSS';
  return defaultFund;
}

export interface ScoreDownloadLinkInput {
  href: string;
  onclick: string;
  label: string;
  title?: string;
  ariaLabel?: string;
  colHeader?: string;
  linkIndex: number;
  isStatementReportPage?: boolean;
}

export interface ScoreDownloadLinkResult {
  score: number;
  isPdf: boolean;
  isEcd: boolean;
  isExcelExplicit: boolean;
  isExcelOrZip: boolean;
}

/**
 * Scores candidate download links in an e-Claim table row so detail Excel/ZIP
 * columns (`Download Statement`, `download excel`) beat summary PDF form columns (`แบบ 7119_2`, `แบบ 7106`),
 * while never false-flagging `download excel` links that pass an `.ecd` filename argument.
 */
export function scoreEclaimDownloadLink(input: ScoreDownloadLinkInput): ScoreDownloadLinkResult {
  const href = String(input.href || '');
  const onclick = String(input.onclick || '');
  const label = String(input.label || '');
  const title = String(input.title || '');
  const ariaLabel = String(input.ariaLabel || '');
  const colHeader = String(input.colHeader || '');
  const combined = `${href} ${onclick} ${label} ${title} ${ariaLabel} ${colHeader}`;

  const isStatementHeader = /download\s*statement|ดาวน์โหลด\s*statement|^statement$/i.test(colHeader);
  const isExcelExplicit = /download\s*excel|excel\s*file|ดาวน์โหลด\s*excel/i.test(`${label} ${title} ${ariaLabel} ${colHeader}`) || isStatementHeader;
  const isEcd = !isExcelExplicit && /\.ecd(?:$|[?#'"\s])/i.test(`${href} ${onclick} ${label} ${title}`);
  const isSummaryFormColumn = /7119|7106|หนังสือแจ้งการโอน|คำขอเบิก|ใบสรุป|ใบสำคัญรับเงิน|รายงานสรุป|printpdf|reportpdf|\.pdf(?:$|[?#'"\s])|\bpdf\b/i.test(
    `${colHeader} ${href} ${onclick} ${label} ${title}`
  );
  const isPdf = isSummaryFormColumn;
  const isExcelOrZip = /excel|\.xlsx?|\.zip|\.csv|export|detail|รายละเอียด|rep_|stm_|statement/i.test(combined);

  let score = 0;
  if (isEcd) score -= 500;
  if (isPdf) score -= 350;
  if (isStatementHeader) score += 240;
  if (isExcelExplicit) score += 150;
  if (isExcelOrZip) score += 100;

  if (input.isStatementReportPage) {
    if (input.linkIndex === 0 && !isPdf && !isEcd) {
      score += 120;
    }
  } else {
    score += input.linkIndex * 10;
  }

  return { score, isPdf, isEcd, isExcelExplicit, isExcelOrZip };
}
