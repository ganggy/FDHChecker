/**
 * NHSO REP workbooks report fund-level denials in "Deny HC", "Deny IPCS", ... columns
 * while "Error Code" only says DENY. Those columns also hold a bare "C" on ordinary
 * rows, so only real codes such as D936 are returned.
 */
export const extractDenyCodes = (row: Record<string, unknown>): string[] => {
  const codes = new Set<string>();
  for (const [column, value] of Object.entries(row)) {
    if (!/^deny(?:[\s_]|$)/i.test(column.trim())) continue;
    for (const code of String(value ?? '').toUpperCase().match(/\b[A-Z]\d{2,4}(?:-\d+)?\b/g) || []) codes.add(code);
  }
  return Array.from(codes);
};

/** Adds denial codes to the existing verify code without repeating one already there. */
export const mergeDenyCodes = (verifyCode: string, row: Record<string, unknown>): string => {
  const existing = verifyCode.trim();
  const known = new Set(existing.toUpperCase().split(/[,|;/\s]+/));
  return [existing, ...extractDenyCodes(row).filter((code) => !known.has(code))].filter(Boolean).join(', ').slice(0, 128);
};
