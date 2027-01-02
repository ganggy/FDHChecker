/**
 * รหัสภายใน HIS ที่แต่ละโรงพยาบาลตั้งไม่เหมือนกัน (รหัสสิทธิ์ และรหัสห้องตรวจ)
 * ตั้งที่ ตั้งค่าระบบ › ขอบเขตบริการ ถ้ายังไม่ตั้ง จะใช้ค่าเดิมเฉพาะโรงพยาบาลแรกที่ใช้ระบบ (11101)
 * โรงพยาบาลอื่นเริ่มจากว่าง ไม่เดารหัสแทน
 */
export const SITE_CODE_KEYS = [
  'self_pay_pttypes', 'dialysis_pttypes', 'own_uc_pttypes', 'sss_out_pttypes', 'government_pttypes',
  'dialysis_deps', 'dental_deps', 'thai_med_deps', 'physio_deps',
] as const;
export type SiteCodeKey = (typeof SITE_CODE_KEYS)[number];
export type SiteCodes = Record<SiteCodeKey, string[]>;

export const LEGACY_SITE_CODES_11101: SiteCodes = {
  self_pay_pttypes: ['10', '83'],
  dialysis_pttypes: ['93'],
  own_uc_pttypes: ['71', '72', '73', '74', '75', '76', '77', '80', '81', '82', '87', '88', '89', '98', '11'],
  sss_out_pttypes: ['32', '35'],
  government_pttypes: ['20', '21', '24', '26', '30', 'F4'],
  dialysis_deps: ['060'],
  dental_deps: ['005', '048'],
  thai_med_deps: ['025'],
  physio_deps: ['012'],
};

const splitCodes = (value: unknown) => [...new Set(
  (Array.isArray(value) ? value.map(String) : String(value ?? '').split(/[\s,]+/)).map((code) => code.trim()).filter(Boolean),
)];

/** คืนเฉพาะช่องที่ตั้งไว้ รหัสถูกนำไปต่อใน SQL จึงรับเฉพาะตัวอักษรอังกฤษและตัวเลข */
export function parseSiteCodes(value: unknown): Partial<SiteCodes> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('รหัสสิทธิ์และรหัสห้องตรวจของโรงพยาบาลไม่ถูกต้อง');
  const parsed: Partial<SiteCodes> = {};
  for (const key of SITE_CODE_KEYS) {
    const codes = splitCodes((value as Record<string, unknown>)[key]);
    if (!codes.length) continue;
    if (codes.length > 100 || codes.some((code) => !/^[A-Za-z0-9]{1,10}$/.test(code))) {
      throw new Error('รหัสสิทธิ์และรหัสห้องตรวจต้องเป็นตัวอักษรอังกฤษหรือตัวเลข คั่นด้วยจุลภาค');
    }
    parsed[key] = codes;
  }
  return parsed;
}

export function resolveSiteCodes(saved: unknown, hospitalCode: string): SiteCodes {
  const parsed = parseSiteCodes(saved);
  const legacy = hospitalCode === '11101' ? LEGACY_SITE_CODES_11101 : null;
  return Object.fromEntries(SITE_CODE_KEYS.map((key) => [key, parsed[key] ?? legacy?.[key] ?? []])) as SiteCodes;
}

export async function getSiteCodes(): Promise<SiteCodes> {
  const [{ getHospitalProfile }, { getAppSetting }] = await Promise.all([
    import('./hospitalNetwork.js'), import('./repositories/system.repository.js'),
  ]);
  const [{ hospital }, site] = await Promise.all([getHospitalProfile(), getAppSetting<Record<string, unknown>>('site_settings')]);
  // ไม่รู้ว่าเป็นโรงพยาบาลใด ให้หยุดพร้อมแจ้ง ดีกว่าทำงานต่อโดยเงื่อนไขสิทธิ์หายไปเงียบๆ
  if (!hospital.code) throw new SiteSetupRequiredError('อ่านรหัสหน่วยบริการจาก HOSxP ไม่ได้ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่');
  return resolveSiteCodes(site?.site_codes, hospital.code);
}

/** ยังไม่ตั้งรหัส = ไม่มีแถวใดตรง */
export const codeInSql = (column: string, codes: readonly string[]) => {
  if (codes.some((code) => !/^[A-Za-z0-9]{1,10}$/.test(code))) throw new Error('รหัสในการตั้งค่าโรงพยาบาลไม่ถูกต้อง');
  return codes.length ? `${column} IN (${codes.map((code) => `'${code}'`).join(', ')})` : '1 = 0';
};

/** ใช้เมื่อเปิดหน้าที่ต้องรู้รหัสของโรงพยาบาลก่อน ข้อความนี้แสดงให้ผู้ใช้เห็นได้ */
export class SiteSetupRequiredError extends Error {}
