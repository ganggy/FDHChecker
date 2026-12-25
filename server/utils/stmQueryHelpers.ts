export const REGIONAL_SUMMARY_STM_FILENAME_PREFIX = 'รายงานการจ่ายเงิน';

const normalizeHeaderToken = (key: string): string =>
  key
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_.-]/g, '');

const PATIENT_ID_HEADERS = new Set(['hn', 'vn', 'an', 'pid', 'cid', 'tranid', 'transactionuid']);

/**
 * Detect multi-hospital regional summary files (e.g. รายงานการจ่ายเงิน IP งวด STM 6810_IP_R08.xlsx)
 * that do not contain visit-level patient rows and would otherwise inflate facility STM totals.
 */
export function isRegionalSummaryStmFile(fileName: string, rowKeys: string[] = []): boolean {
  const trimmedName = String(fileName || '').trim();
  if (trimmedName.startsWith(REGIONAL_SUMMARY_STM_FILENAME_PREFIX)) {
    return true;
  }
  if (rowKeys.length === 0) return false;

  const normalized = new Set(rowKeys.map(normalizeHeaderToken));
  const hasRegionalSummaryHeaders =
    normalized.has('hname') && normalized.has('จังหวัด') && normalized.has('เขต');
  if (!hasRegionalSummaryHeaders) return false;

  for (const idHeader of PATIENT_ID_HEADERS) {
    if (normalized.has(idHeader)) return false;
  }
  return true;
}

/**
 * Extract an approximate month-start CE timestamp from BE/CE YYYYMM periods in an STM filename.
 */
export function parsePeriodDateFromFilename(fileName: string): string | null {
  const name = String(fileName || '');
  const beMatch = name.match(/25\d{2}(?:0[1-9]|1[0-2])/);
  if (beMatch) {
    const beYear = Number(beMatch[0].slice(0, 4));
    const mm = beMatch[0].slice(4, 6);
    return `${beYear - 543}-${mm}-01 00:00:00`;
  }
  const ceMatch = name.match(/20\d{2}(?:0[1-9]|1[0-2])/);
  if (ceMatch) {
    const ceYear = ceMatch[0].slice(0, 4);
    const mm = ceMatch[0].slice(4, 6);
    return `${ceYear}-${mm}-01 00:00:00`;
  }
  return null;
}

/**
 * SQL predicate excluding multi-hospital regional summary files stored in repstm_statement_data.
 */
export function stmExcludeRegionalSummarySql(alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return `COALESCE(${prefix}filename, '') NOT LIKE '${REGIONAL_SUMMARY_STM_FILENAME_PREFIX}%'`;
}

function parseRawThaiDateSql(jsonKey: string, prefix: string): string {
  const escaped = jsonKey.replace(/"/g, '\\"');
  const val = `NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(${prefix}raw_data, '$."${escaped}"'))), '')`;
  return `CASE
    WHEN ${val} REGEXP '^[0-9]{2}/[0-9]{2}/[0-9]{4}'
      AND CAST(SUBSTRING(${val}, 4, 2) AS UNSIGNED) BETWEEN 1 AND 12
      AND CAST(SUBSTRING(${val}, 1, 2) AS UNSIGNED) BETWEEN 1 AND 31
    THEN STR_TO_DATE(
      CONCAT(
        IF(CAST(SUBSTRING(${val}, 7, 4) AS UNSIGNED) >= 2400,
           CAST(SUBSTRING(${val}, 7, 4) AS UNSIGNED) - 543,
           CAST(SUBSTRING(${val}, 7, 4) AS UNSIGNED)),
        '-', SUBSTRING(${val}, 4, 2),
        '-', SUBSTRING(${val}, 1, 2)
      ),
      '%Y-%m-%d'
    )
    ELSE NULL
  END`;
}

/**
 * Derive an encounter/period date from senddate, raw_data (วันจำหน่าย / วันเข้ารักษา), or filename YYYYMM,
 * excluding service_datetime and created_at (safe for backfilling NULL service_datetime).
 */
export function stmDerivedDateSql(alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  const rawOut = parseRawThaiDateSql('วันจำหน่าย', prefix);
  const rawIn = parseRawThaiDateSql('วันเข้ารักษา', prefix);
  const beYm = `REGEXP_SUBSTR(${prefix}filename, '25[0-9]{2}(0[1-9]|1[0-2])')`;
  const ceYm = `REGEXP_SUBSTR(${prefix}filename, '20[0-9]{2}(0[1-9]|1[0-2])')`;
  const filenameDate = `CASE
    WHEN ${prefix}filename REGEXP '25[0-9]{2}(0[1-9]|1[0-2])' THEN STR_TO_DATE(
      CONCAT(CAST(LEFT(${beYm}, 4) AS UNSIGNED) - 543, '-', RIGHT(${beYm}, 2), '-01'),
      '%Y-%m-%d'
    )
    WHEN ${prefix}filename REGEXP '20[0-9]{2}(0[1-9]|1[0-2])' THEN STR_TO_DATE(
      CONCAT(${ceYm}, '01'),
      '%Y%m%d'
    )
    ELSE NULL
  END`;
  return `COALESCE(${prefix}senddate, ${rawOut}, ${rawIn}, ${filenameDate})`;
}

/**
 * Effective encounter/period date SQL expression for repstm_statement_data queries.
 */
export function stmEffectiveDateSql(alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return `COALESCE(${prefix}service_datetime, ${stmDerivedDateSql(alias)}, ${prefix}created_at)`;
}
