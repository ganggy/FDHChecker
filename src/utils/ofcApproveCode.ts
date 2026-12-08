import businessRules from '../config/business_rules.json';

export type RightRow = {
    hipdata_code?: unknown;
    INSCL?: unknown;
    fund?: unknown;
    pttype?: unknown;
    pttype_code?: unknown;
    pttypeName?: unknown;
    hipdata_desc?: unknown;
};

export const NHSO_CLOSE_ELIGIBLE_HIPDATA_CODES = ['UCS', 'LGO', 'WEL'] as const;
const nhsoCloseEligibleSet = new Set<string>(NHSO_CLOSE_ELIGIBLE_HIPDATA_CODES);
const ofcCodes = new Set([
    ...businessRules.insurance_mapping.OFC_LGO.hipdata_codes,
    'OFC',
    'OF',
    'CSCD',
    'A1',
].filter((code) => code.toUpperCase() !== 'LGO').map((code) => code.toUpperCase()));

const getHipdataCode = (row: RightRow): string =>
    String(row.hipdata_code ?? row.INSCL ?? '').trim().toUpperCase();

const getPttypeCode = (row: RightRow): string =>
    String(row.pttype_code ?? row.pttype ?? '').trim().toUpperCase();

const getRightText = (row: RightRow): string =>
    `${row.fund || ''} ${row.pttypeName || ''} ${row.pttype || ''} ${row.hipdata_desc || ''}`.trim().toLowerCase();

export const isCashOrSelfPaidRight = (row: RightRow): boolean => {
    const pttypeCode = getPttypeCode(row);
    const name = getRightText(row);
    return pttypeCode === '10'
        || pttypeCode === '83'
        || name.includes('ชำระเงินครบ')
        || /พรบ\.?\s*ชำระเงินเอง/.test(name);
};

export const isPpServiceRight = (row: RightRow): boolean => {
    if (isCashOrSelfPaidRight(row)) return false;
    const code = getHipdataCode(row);
    const name = getRightText(row);
    if (['UCS', 'WEL', 'UC'].includes(code)) return true;
    return /(?:^|[\s:_-])pp(?:[_-]|$)/.test(name);
};

export const isSssRight = (row: RightRow): boolean => {
    if (isCashOrSelfPaidRight(row) || isPpServiceRight(row)) return false;
    const code = getHipdataCode(row);
    const name = getRightText(row);
    return ['SSS', 'SSI', 'SS'].includes(code)
        || /ประกันสังคม|\bsss\b/.test(name);
};

export const isLgoRight = (row: RightRow): boolean => {
    if (isCashOrSelfPaidRight(row) || isPpServiceRight(row) || isSssRight(row)) return false;
    const code = getHipdataCode(row);
    const name = getRightText(row);
    return code === 'LGO'
        || code === 'LG'
        || /\blgo\b|อปท|องค์กรปกครองส่วนท้องถิ่น|ท้องถิ่น/.test(name);
};

export const isOfcRight = (row: RightRow): boolean => {
    if (isCashOrSelfPaidRight(row) || isPpServiceRight(row) || isLgoRight(row) || isSssRight(row)) return false;
    const pttypeCode = getPttypeCode(row);
    if (pttypeCode === '93') return false;
    const code = getHipdataCode(row);
    const name = getRightText(row);
    return ofcCodes.has(code)
        || /\b(ofc|cscd)\b|ข้าราชการ|เบิกตรง|เบิกจ่ายตรง|ส่วนราชการ|เบิกหน่วยงาน/.test(name);
};

export const isOfcLgoRight = (row: RightRow): boolean => isLgoRight(row) || isOfcRight(row);

export const isNhsoCloseRightEligible = (row: RightRow): boolean => {
    if (isCashOrSelfPaidRight(row) || isSssRight(row)) return false;
    return nhsoCloseEligibleSet.has(getHipdataCode(row));
};

// PP/EP are NHSO authentication/close-right codes, not KTB approval codes.
// Keep leading zeroes; no fixed code length is assumed.
export const hasApproveCode = (value: unknown) => {
    const code = String(value || '').trim();
    return Boolean(code) && !/^(PP|EP)/i.test(code) && !/^0+$/.test(code) && !['-', 'null', 'undefined'].includes(code.toLowerCase());
};

export const hasValidApproveCodeInRow = (row: { approve_code?: unknown; current_auth_code?: unknown; authen_code?: unknown }): boolean =>
    hasApproveCode(row.approve_code)
    || hasApproveCode(row.current_auth_code)
    || hasApproveCode(row.authen_code);

// สิทธิ LGO ไม่ต้องมี approve code มีหรือไม่มีเลขปิดสิทธิ ก็ได้
// เฉพาะสิทธิ OFC/CSCD (ข้าราชการ/เบิกตรงกรมบัญชีกลาง) เท่านั้นที่ต้องรอ Approve code จาก KTB EDC
export const isWaitingOfcApprove = (row: RightRow & { approve_code?: unknown; current_auth_code?: unknown; authen_code?: unknown }): boolean => {
    if (!isOfcRight(row)) return false;
    return !hasValidApproveCodeInRow(row);
};
