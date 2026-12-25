export const formatNhsoServiceDate = (value: unknown): string => {
  if (value == null) return '';

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return '';
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  let text = String(value).trim();
  if (!text) return '';
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  if (!text) return '';

  // Plain YYYY-MM-DD or local timestamp without explicit timezone offset/Z
  const localIsoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[\sT]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)$/);
  if (localIsoMatch) {
    return `${localIsoMatch[1]}-${localIsoMatch[2]}-${localIsoMatch[3]}`;
  }

  const parsed = new Date(text);
  if (Number.isFinite(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  return '';
};

export interface NhsoAuthenResponseClassification {
  ok: boolean;
  rateLimited: boolean;
  shouldTryNextHeader: boolean;
  errorMessage?: string;
}

const extractPayloadMessage = (payload: unknown): string => {
  if (typeof payload === 'string') return payload.trim();
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const msg = obj.message ?? obj.error ?? obj.statusText;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  return '';
};

export const classifyNhsoAuthenResponse = (
  httpStatus: number,
  payload: unknown,
): NhsoAuthenResponseClassification => {
  const payloadMessage = extractPayloadMessage(payload);

  if (httpStatus === 429 || /too many requests|rate limit/i.test(payloadMessage)) {
    return {
      ok: false,
      rateLimited: true,
      shouldTryNextHeader: false,
      errorMessage: 'NHSO API จำกัดความถี่ชั่วคราว (Too many requests)',
    };
  }

  if (httpStatus === 401 || httpStatus === 403) {
    return {
      ok: false,
      rateLimited: false,
      shouldTryNextHeader: true,
      errorMessage: `NHSO API ปฏิเสธสิทธิ์การเชื่อมต่อ (HTTP ${httpStatus}${payloadMessage ? `: ${payloadMessage}` : ''})`,
    };
  }

  if (httpStatus >= 200 && httpStatus < 300 && payload && typeof payload === 'object') {
    const data = payload as Record<string, unknown>;
    if ('statusAuthen' in data || 'serviceHistories' in data) {
      return {
        ok: true,
        rateLimited: false,
        shouldTryNextHeader: false,
      };
    }
  }

  return {
    ok: false,
    rateLimited: false,
    shouldTryNextHeader: false,
    errorMessage: `NHSO API ตอบกลับผิดพลาด (HTTP ${httpStatus}${payloadMessage ? `: ${payloadMessage}` : ''})`,
  };
};

/** กลุ่มสิทธิ (pttype.hipdata_code) ที่เลือกได้ตอนนำเข้า Authen Code; OTHER คือรหัสที่ไม่อยู่ในกลุ่มอื่นหรือไม่มีรหัส */
const AUTHEN_RIGHT_CODES = {
  UCS: ['UCS', 'WEL'],
  LGO: ['LGO', 'BKK', 'PTY'],
  OFC: ['OFC'],
  SSS: ['SSS', 'SSI'],
} as const;

export type AuthenRightGroup = keyof typeof AUTHEN_RIGHT_CODES | 'OTHER';

export const AUTHEN_RIGHT_GROUPS: AuthenRightGroup[] = ['UCS', 'LGO', 'OFC', 'SSS', 'OTHER'];

const KNOWN_RIGHT_CODES: string[] = Object.values(AUTHEN_RIGHT_CODES).flat();

export const getAuthenRightGroup = (hipdataCode: unknown): AuthenRightGroup => {
  const code = String(hipdataCode ?? '').trim().toUpperCase();
  for (const [group, codes] of Object.entries(AUTHEN_RIGHT_CODES)) {
    if ((codes as readonly string[]).includes(code)) return group as AuthenRightGroup;
  }
  return 'OTHER';
};

/** ไม่ส่งค่า = ทุกสิทธิ (พฤติกรรมเดิมของ API); ส่งค่าว่างหรือกลุ่มที่ไม่รู้จัก = ผิดพลาด ไม่ขยายเป็นทุกสิทธิเงียบ ๆ */
export const parseAuthenRightGroups = (value: unknown): AuthenRightGroup[] => {
  if (value === undefined) return [...AUTHEN_RIGHT_GROUPS];
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('กรุณาเลือกสิทธิอย่างน้อย 1 กลุ่ม');
  }
  if (value.some((item) => !AUTHEN_RIGHT_GROUPS.includes(item as AuthenRightGroup))) {
    throw new Error('กลุ่มสิทธิไม่ถูกต้อง');
  }
  return AUTHEN_RIGHT_GROUPS.filter((group) => value.includes(group));
};

export const buildAuthenRightCondition = (
  groups: AuthenRightGroup[],
  column: string,
): { sql: string; params: string[][] } => {
  if (AUTHEN_RIGHT_GROUPS.every((group) => groups.includes(group))) return { sql: '', params: [] };
  const expression = `UPPER(TRIM(COALESCE(${column}, '')))`;
  const codes = groups.flatMap((group) => (group === 'OTHER' ? [] : [...AUTHEN_RIGHT_CODES[group]]));
  const parts: string[] = [];
  const params: string[][] = [];
  if (codes.length > 0) {
    parts.push(`${expression} IN (?)`);
    params.push(codes);
  }
  if (groups.includes('OTHER')) {
    parts.push(`${expression} NOT IN (?)`);
    params.push(KNOWN_RIGHT_CODES);
  }
  if (parts.length === 0) throw new Error('กรุณาเลือกสิทธิอย่างน้อย 1 กลุ่ม');
  return { sql: `AND (${parts.join(' OR ')})`, params };
};
