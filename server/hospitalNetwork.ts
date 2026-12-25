import { LEGACY_NETWORK_11101, LEGACY_TB_REPORT_11101 } from './config/legacyNetwork11101.js';

export const HOSPITAL_NETWORK_SETTING_KEY = 'hospital_network';

export type PpfsFigures = {
  triferdine_qty: number;
  triferdine_paid: number;
  folic_qty: number;
  folic_paid: number;
  note: string;
};
export type NetworkUnit = { code: string; name: string; ppfs: PpfsFigures };
export type HospitalNetwork = {
  /** ลิงก์ตรวจยอด PPFS ของเขต ใช้ {hcode} แทนรหัสหน่วยบริการ */
  ppfs_url_template: string;
  main_ppfs: PpfsFigures;
  units: NetworkUnit[];
};
export type HospitalProfile = {
  hospital: { code: string; name: string };
  network: HospitalNetwork;
  networkSource: 'database' | 'legacy' | 'empty';
};

const emptyPpfs = (): PpfsFigures => ({ triferdine_qty: 0, triferdine_paid: 0, folic_qty: 0, folic_paid: 0, note: '' });
export const emptyNetwork = (): HospitalNetwork => ({ ppfs_url_template: '', main_ppfs: emptyPpfs(), units: [] });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const parsePpfs = (value: unknown, label: string): PpfsFigures => {
  const raw = isRecord(value) ? value : {};
  const amount = (key: string) => {
    const parsed = raw[key] === undefined || raw[key] === '' ? 0 : Number(raw[key]);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`ยอด PPFS ของ ${label} ต้องเป็นตัวเลขไม่ติดลบ`);
    return parsed;
  };
  return {
    triferdine_qty: amount('triferdine_qty'),
    triferdine_paid: amount('triferdine_paid'),
    folic_qty: amount('folic_qty'),
    folic_paid: amount('folic_paid'),
    note: String(raw.note || '').trim().slice(0, 300),
  };
};

export function parseHospitalNetwork(value: unknown, hospitalCode = ''): HospitalNetwork {
  if (!isRecord(value) || !Array.isArray(value.units)) throw new Error('ข้อมูลเครือข่ายไม่ถูกต้อง');
  if (value.units.length > 100) throw new Error('กำหนดหน่วยบริการในเครือข่ายได้ไม่เกิน 100 แห่ง');
  const template = String(value.ppfs_url_template || '').trim();
  if (template && (!/^https:\/\//i.test(template) || !template.includes('{hcode}'))) {
    throw new Error('ลิงก์ PPFS ต้องขึ้นต้นด้วย https:// และมี {hcode}');
  }
  const seen = new Set<string>();
  const units = value.units.map((item) => {
    const raw = isRecord(item) ? item : {};
    const code = String(raw.code || '').trim();
    const name = String(raw.name || '').trim().slice(0, 150);
    if (!/^\d{5}$/.test(code)) throw new Error('รหัสหน่วยบริการในเครือข่ายต้องเป็นตัวเลข 5 หลัก');
    if (!name) throw new Error(`กรุณาระบุชื่อหน่วยบริการ ${code}`);
    if (code === hospitalCode) throw new Error(`รหัส ${code} เป็นโรงพยาบาลแม่ข่าย ไม่ต้องเพิ่มในเครือข่าย`);
    if (seen.has(code)) throw new Error(`รหัสหน่วยบริการ ${code} ซ้ำ`);
    seen.add(code);
    return { code, name, ppfs: parsePpfs(raw.ppfs, code) };
  });
  return { ppfs_url_template: template, main_ppfs: parsePpfs(value.main_ppfs, 'โรงพยาบาลแม่ข่าย'), units };
}

/** ไม่มีค่าที่บันทึก: ใช้ค่าเดิมเฉพาะโรงพยาบาลเดิม โรงพยาบาลอื่นเริ่มจากว่าง */
export function resolveNetwork(saved: unknown, hospitalCode: string): Pick<HospitalProfile, 'network' | 'networkSource'> {
  if (saved) return { network: parseHospitalNetwork(saved, hospitalCode), networkSource: 'database' };
  if (hospitalCode === '11101') return { network: LEGACY_NETWORK_11101, networkSource: 'legacy' };
  return { network: emptyNetwork(), networkSource: 'empty' };
}

export type TbReportSettings = { drugIcodes: string[]; afbItemCodes: number[]; clinic: string };

/** รหัสยา/แล็บ/คลินิกวัณโรคเป็นรหัสภายใน HIS ของแต่ละโรงพยาบาล คืน null เมื่อยังไม่ได้ตั้งค่าเลย */
export function parseTbReportSettings(value: unknown): TbReportSettings | null {
  if (!isRecord(value)) return null;
  const list = (input: unknown) => [...new Set((Array.isArray(input) ? input.map(String) : String(input || '').split(/[\s,]+/))
    .map((item) => item.trim()).filter(Boolean))];
  const drugIcodes = list(value.drug_icodes);
  const labCodes = list(value.afb_item_codes);
  const clinic = String(value.clinic || '').trim();
  if (!drugIcodes.length && !labCodes.length && !clinic) return null;
  if (!drugIcodes.length || drugIcodes.some((code) => !/^\d{7}$/.test(code))) throw new Error('รหัสยาวัณโรคต้องเป็น icode ตัวเลข 7 หลัก คั่นด้วยจุลภาค');
  if (!labCodes.length || labCodes.some((code) => !/^\d{1,9}$/.test(code))) throw new Error('รหัสแล็บ AFB ต้องเป็นตัวเลข คั่นด้วยจุลภาค');
  if (!/^[0-9A-Za-z]{1,10}$/.test(clinic)) throw new Error('กรุณาระบุรหัสคลินิกวัณโรคจาก HIS');
  return { drugIcodes, afbItemCodes: labCodes.map(Number), clinic };
}

export function resolveTbReportSettings(saved: unknown, hospitalCode: string): TbReportSettings {
  const parsed = parseTbReportSettings(saved);
  if (parsed) return parsed;
  if (hospitalCode === '11101') return LEGACY_TB_REPORT_11101;
  throw new Error('ยังไม่ได้ตั้งค่ารหัสยา แล็บ และคลินิกวัณโรค กรุณาตั้งที่ ตั้งค่าระบบ › ขอบเขตบริการ');
}

export async function getTbReportSettings(): Promise<TbReportSettings> {
  const { getAppSetting } = await import('./repositories/system.repository.js');
  const [{ hospital }, site] = await Promise.all([getHospitalProfile(), getAppSetting<Record<string, unknown>>('site_settings')]);
  return resolveTbReportSettings(site?.tb_report, hospital.code);
}

/** รหัส: opdconfig ของ HIS → หน้าตั้งค่า → ตัวแปรแวดล้อม; ชื่อ: หน้าตั้งค่า → opdconfig */
export function pickHospitalIdentity(
  his: { hospital_code?: unknown; hospital_name?: unknown },
  saved: Record<string, unknown> | null,
  env: Record<string, string | undefined> = process.env,
) {
  const first = (...values: unknown[]) => values.map((v) => String(v || '').trim()).find(Boolean) || '';
  return {
    code: first(his.hospital_code, saved?.hospital_code, env.HOSXP_HCODE, env.HOSPITAL_CODE),
    name: first(saved?.hospital_name, his.hospital_name),
  };
}

export const ppfsUrlFor = (network: HospitalNetwork, code: string) =>
  code ? network.ppfs_url_template.replaceAll('{hcode}', encodeURIComponent(code)) : '';

const CACHE_MS = 5 * 60_000;
let cache: { at: number; profile: HospitalProfile } | null = null;
export const clearHospitalProfileCache = () => { cache = null; };

export async function getHospitalProfile(): Promise<HospitalProfile> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.profile;
  const [{ getUTFConnection }, { getAppSetting }, { readHospitalIdentity }] = await Promise.all([
    import('./db.js'), import('./repositories/system.repository.js'), import('./siteProfile.js'),
  ]);
  let his = { hospital_code: '', hospital_name: '' };
  let hisRead = false;
  try {
    const connection = await getUTFConnection();
    try { his = await readHospitalIdentity(connection); hisRead = true; }
    finally { connection.release(); }
  } catch {
    console.warn('[HospitalProfile] อ่าน opdconfig ไม่สำเร็จ ใช้ค่าจากหน้าตั้งค่าแทน');
  }
  const [site, savedNetwork] = await Promise.all([
    getAppSetting<Record<string, unknown>>('site_settings'),
    getAppSetting<unknown>(HOSPITAL_NETWORK_SETTING_KEY),
  ]);
  const hospital = pickHospitalIdentity(his, site);
  const profile: HospitalProfile = { hospital, ...resolveNetwork(savedNetwork, hospital.code) };
  if (hisRead && hospital.code) cache = { at: Date.now(), profile };
  return profile;
}

export async function requireHospital(): Promise<{ code: string; name: string }> {
  const { hospital } = await getHospitalProfile();
  if (!/^\d{5}$/.test(hospital.code)) {
    throw new Error('ยังไม่พบรหัสหน่วยบริการ 5 หลัก กรุณาตรวจ opdconfig ของ HIS หรือหน้าตั้งค่าระบบ');
  }
  return hospital;
}

export async function saveHospitalNetwork(value: unknown): Promise<HospitalNetwork> {
  const { hospital } = await getHospitalProfile();
  const network = parseHospitalNetwork(value, hospital.code);
  const { setAppSetting } = await import('./repositories/system.repository.js');
  await setAppSetting(HOSPITAL_NETWORK_SETTING_KEY, network);
  clearHospitalProfileCache();
  return network;
}
