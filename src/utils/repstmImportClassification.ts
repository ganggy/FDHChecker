export type RepstmImportType = 'REP' | 'STM' | 'INV';

export const isDataSheetZero = (sheetName: string) =>
  ['datasheet0', 'sheet0', '0'].includes(sheetName.normalize('NFKC').toLowerCase().replace(/[\s_.-]/g, ''));

export const includeAuditSupplement = (sheetName: string, type: RepstmImportType | null, includeSubfiles: boolean) =>
  includeSubfiles || (type === 'REP' && isDataSheetZero(sheetName));

export const isKidneyStmFileName = (fileName: string) =>
  /^(?:dckd\d*|lgo-hd\d*)[_-]/i.test(fileName.trim().split(' [')[0]);

export const isSmtDmisStmFileName = (fileName: string) =>
  /^(?:dckd|dmtb|ddsa|dnap|lgo-hd)\d*[_-]/i.test(fileName.trim().split(' [')[0]);

const normalizeHeader = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

const SHEET_TYPE_MAP: Record<string, RepstmImportType> = {
  statement: 'STM', stm: 'STM',
  eclaim: 'REP', repdata: 'REP', repeclaim: 'REP', individual: 'REP', detail: 'REP', rep: 'REP',
  invoice: 'INV', inv: 'INV',
};

export const detectTypeFromSheetName = (sheetName: string): RepstmImportType | null => {
  if (isDataSheetZero(sheetName)) return 'REP';
  const normalized = sheetName.toLowerCase().replace(/[^a-z]/g, '');
  for (const [key, type] of Object.entries(SHEET_TYPE_MAP)) {
    if (normalized === key || normalized.startsWith(key)) return type;
  }
  return null;
};

/** NHSO names every visit-level response eclaim_*; it is REP however its payment is made. */
export const isEclaimResponseFileName = (fileName: string): boolean => {
  const full = fileName.trim().toLowerCase().split(' [')[0];
  return /^(?:rep[_-])?eclaim[_-]/.test(full.split(/[\\/]/).pop() || full);
};

export const detectTypeFromFileName = (fileName: string): RepstmImportType | null => {
  const full = fileName.trim().toLowerCase().split(' [')[0];
  const name = full.split(/[\\/]/).pop() || full;
  // NHSO dialysis payment details are STM even when their Individual sheet
  // carries REP-like visit identifiers.
  if (isKidneyStmFileName(name) || isSmtDmisStmFileName(name)) return 'STM';
  // NHSO/BMS names the visit-level response eclaim_*. It is REP even when the
  // workbook also contains an empty Invoice column.
  if (isEclaimResponseFileName(name)) return 'REP';
  if (/(^|[_\s.-])inv(?=[_\s.-]|$)|invoice/.test(name)) return 'INV';
  if (/cocdstm|(^|[_\s.-])stm(?=[_\s.-]|$)|statement/.test(name)) return 'STM';
  if (/(^|[_\s.-])rep(?=[_\s.-]|$)|repdata/.test(name)) return 'REP';
  return null;
};

const hasPopulatedInvoice = (rows: Record<string, unknown>[]) => rows.slice(0, 25).some((row) => (
  Object.entries(row).some(([key, value]) => {
    const normalizedKey = normalizeHeader(key).replace(/[\s_.-]/g, '');
    const isInvoiceField = normalizedKey.includes('invoice') || normalizedKey.includes('เลขที่ใบแจ้งหนี้');
    return isInvoiceField && String(value ?? '').trim() !== '';
  })
));

export const detectRepstmImportType = (
  fileName: string,
  headers: string[],
  rows: Record<string, unknown>[],
): RepstmImportType | null => {
  // "รูปแบบการจ่าย" in an eclaim_* workbook says how NHSO will pay later (daily or by
  // STM round); the workbook itself is still the REP response.
  if (isEclaimResponseFileName(fileName)) return 'REP';

  const normalizedHeaders = headers.map(normalizeHeader);
  const firstRowKeys = Object.keys(rows[0] || {}).map(normalizeHeader);
  const bag = `${normalizedHeaders.join(' | ')} | ${firstRowKeys.join(' | ')}`;

  // 1. If rows explicitly specify an STM payment method (e.g. 'รูปแบบการจ่าย' has 'STM' or 'จ่ายตามรอบ' or 'จ่ายรายวัน'),
  // or the file is sourced from an invoice/stm directory and has compensation columns, it is an STM payment statement.
  const hasStmPaymentMode = rows.slice(0, 15).some((r) => {
    const payType = String(r['รูปแบบการจ่าย'] || r['รูปแบบการจ่ายเงิน'] || '').trim();
    return payType.includes('STM') || payType.includes('จ่ายตามรอบ') || payType.includes('จ่ายรายวัน');
  });

  const normalizedFileName = fileName.trim().toLowerCase();
  const isInvoicePath = /(?:^|[\\/._-])(?:inv|invoice)(?:[\\/._-]|$)/i.test(normalizedFileName);
  const hasCompensatedField = bag.includes('ชดเชยสุทธิ') || bag.includes('จ่ายชดเชย') || bag.includes('ยอดชดเชย');

  if (hasStmPaymentMode || (isInvoicePath && hasCompensatedField)) {
    return 'STM';
  }

  // NHSO e-Budget / SMT individual transfer & DMIS statements ("รายงานสรุปการขอเบิกชดเชยค่าการรักษาผู้ป่วยของหน่วยบริการ")
  const isEbudgetStm = bag.includes('จ่ายชดเชยสุทธิ')
    && (
      (bag.includes('วันที่โอน') && (bag.includes('rep_no') || bag.includes('กองทุนหลัก') || bag.includes('เลขบัตรประชาชน')))
      || bag.includes('rep no. (งวด)')
      || (bag.includes('trans id') && bag.includes('จำนวนเงินที่ขอเบิก'))
    );
  if (isEbudgetStm) {
    return 'STM';
  }

  const filenameType = detectTypeFromFileName(fileName);

  // These source names are authoritative. In particular, eclaim_* is a REP
  // response and must not become INV merely because it carries an Invoice field.
  if (filenameType) return filenameType;

  const repSignalCount = ['tran_id', 'hn', 'an', 'pid', 'ชื่อ - สกุล', 'วันเข้ารักษา', 'ชดเชยสุทธิ', 'พึงรับ']
    .filter((signal) => bag.includes(signal)).length;
  if (repSignalCount >= 3) return 'REP';

  if (bag.includes('statement') || bag.includes('stmt_period') || bag.includes('stm_period') || bag.includes('hospcode')) {
    return 'STM';
  }

  const hasInvoiceHeader = bag.includes('invoice') || bag.includes('เลขที่ใบแจ้งหนี้') || bag.includes('invoiceno');
  if (hasInvoiceHeader && hasPopulatedInvoice(rows)) return 'INV';

  return null;
};
