/**
 * server/claimChannelHubService.ts
 *
 * Service powering the "แผนผัง 28 ช่องทางเคลม (5 กลุ่มหลัก) & เปรียบเทียบรายเดือน" screen:
 * 1. Exact priority-based 28-channel + 8 other-fund reconciliation across HOSxP OPD + IPD discharged visits
 * 2. Top Revenue & Action Required telemetry from repstm (STM / REP / FDH) + HOSxP bookings
 * 3. Monthly comparison series + MoM delta engine for KPI sparklines, combo chart, and monthly ledger
 */

import { bangkokDate } from '../src/utils/dateUtils.js';
import { ensureRepstmTables } from './db/schema.js';
import { getRepstmConnection, getUTFConnection } from './db/connection.js';
import { readHospitalIdentity } from './siteProfile.js';
import { loadErrorCatalog } from './aiErrorTools.js';
import { MOPH_UNKNOWN_FLAG } from './mophSubmission.js';

export type ClaimChannelGroupKey = 'dmis' | 'national' | 'eclaim' | 'files43' | 'platforms';

export interface ClaimChannelGroupDef {
  key: ClaimChannelGroupKey;
  orderNo: number;
  priority: number;
  title: string;
  subtitle: string;
  priorityLabel: string;
  accentHex: string;
  bgHex: string;
}

export interface ClaimChannelDef {
  id: number;
  key: string;
  groupKey: ClaimChannelGroupKey;
  title: string;
  icon: string;
  unconfiguredNote?: string;
}

export interface OtherFundBucketDef {
  key: string;
  title: string;
  icon: string;
  subtitle: string;
}

export const CLAIM_CHANNEL_GROUPS: ClaimChannelGroupDef[] = [
  {
    key: 'files43',
    orderNo: 1,
    priority: 4,
    title: 'ช่องทางกลุ่ม 43 แฟ้ม',
    subtitle: 'Standard 43 Files',
    priorityLabel: 'ลำดับชนะที่ 4',
    accentHex: '#db2777',
    bgHex: '#fdf2f8',
  },
  {
    key: 'eclaim',
    orderNo: 2,
    priority: 3,
    title: 'ช่องทางกลุ่ม E-Claim',
    subtitle: 'Main Electronic Claiming',
    priorityLabel: 'ลำดับชนะที่ 3',
    accentHex: '#2563eb',
    bgHex: '#eff6ff',
  },
  {
    key: 'national',
    orderNo: 3,
    priority: 2,
    title: 'ช่องทางกลุ่มโปรแกรมระดับชาติ',
    subtitle: 'National Programs',
    priorityLabel: 'ลำดับชนะที่ 2',
    accentHex: '#dc2626',
    bgHex: '#fef2f2',
  },
  {
    key: 'dmis',
    orderNo: 4,
    priority: 1,
    title: 'ช่องทางกลุ่ม DMIS',
    subtitle: 'Specific Disease Management',
    priorityLabel: 'ลำดับชนะที่ 1',
    accentHex: '#475569',
    bgHex: '#f8fafc',
  },
  {
    key: 'platforms',
    orderNo: 5,
    priority: 5,
    title: 'ช่องทางแพลตฟอร์มใหม่และโครงการพิเศษ',
    subtitle: 'Platforms & Projects',
    priorityLabel: 'ลำดับชนะที่ 5',
    accentHex: '#4f46e5',
    bgHex: '#eef2ff',
  },
];

export const CLAIM_CHANNELS: ClaimChannelDef[] = [
  // Group 1: 43 แฟ้ม
  { id: 1, key: 'thai_med', groupKey: 'files43', title: 'แพทย์แผนไทย', icon: '🌿' },
  { id: 2, key: 'pcc_pp', groupKey: 'files43', title: 'บริการ PCC ตามผลงาน PP', icon: '🏥' },
  { id: 3, key: 'hearing_screen', groupKey: 'files43', title: 'การคัดกรองการได้ยิน', icon: '👂' },
  { id: 4, key: 'asthma_copd', groupKey: 'files43', title: 'Asthma / COPD', icon: '🫁' },
  // Group 2: E-Claim
  { id: 5, key: 'refer_service', groupKey: 'eclaim', title: 'ค่าบริการส่งต่อ', icon: '🚑' },
  { id: 6, key: 'special_6', groupKey: 'eclaim', title: 'กรณีเฉพาะ (6 รายการ)', icon: '💙' },
  { id: 7, key: 'vascular_access', groupKey: 'eclaim', title: 'ฟอกไต (Vascular Access)', icon: '🩺' },
  { id: 8, key: 'dm_ht_eclaim', groupKey: 'eclaim', title: 'โรคเบาหวาน / ความดัน', icon: '💉' },
  { id: 9, key: 'ip_high_cost', groupKey: 'eclaim', title: 'ค่าใช้จ่าย IP ที่สูงเกินเกณฑ์', icon: '🏨' },
  { id: 10, key: 'homeward', groupKey: 'eclaim', title: 'HOMEWARD', icon: '🏠' },
  { id: 11, key: 'urinary_stone', groupKey: 'eclaim', title: 'นิ่วในระบบทางเดินปัสสาวะ', icon: '🫘' },
  { id: 12, key: 'ucep_24h', groupKey: 'eclaim', title: 'UCEP 24 ชั่วโมงแรก', icon: '🚨' },
  // Group 3: National Programs
  { id: 13, key: 'hiv_patient', groupKey: 'national', title: 'ผู้ติดเชื้อ HIV', icon: '🎗️' },
  { id: 14, key: 'tb_fund', groupKey: 'national', title: 'กองทุนวัณโรค', icon: '🫁' },
  { id: 15, key: 'down_thalassemia', groupKey: 'national', title: 'คัดกรองดาวน์ซินโดรม / ธาลัสซีเมีย', icon: '🧬' },
  // Group 4: DMIS
  { id: 16, key: 'kidney_palliative', groupKey: 'dmis', title: 'โรคไต / Palliative care', icon: '🫀' },
  { id: 17, key: 'cannabis_oil', groupKey: 'dmis', title: 'น้ำมันกัญชา', icon: '🍁' },
  { id: 18, key: 'hemophilia', groupKey: 'dmis', title: 'ฮีโมฟีเลีย', icon: '🩸' },
  { id: 19, key: 'dental_speech', groupKey: 'dmis', title: 'ทันตกรรม / แก้ไขการพูด', icon: '🦷' },
  { id: 20, key: 'thyroid_screen', groupKey: 'dmis', title: 'คัดกรองไทรอยด์', icon: '🔬' },
  { id: 21, key: 'e_prescription', groupKey: 'dmis', title: 'ใบสั่งยา', icon: '🧾', unconfiguredNote: 'รอคำพยากรณ์/จับคู่รหัส' },
  { id: 22, key: 'stem_cell_tx', groupKey: 'dmis', title: 'ปลูกถ่ายเซลล์ต้นกำเนิด', icon: '🧪', unconfiguredNote: 'รอคำพยากรณ์/จับคู่รหัส' },
  // Group 5: Platforms & Special Projects
  { id: 23, key: 'ppfs_hiv_self', groupKey: 'platforms', title: 'PP Fee Schedule / HIV Self Test', icon: '📋' },
  { id: 24, key: 'moph_dmht_epi', groupKey: 'platforms', title: 'DM/HT และวัคซีน EPI', icon: '💉' },
  { id: 25, key: 'ai_cxr', groupKey: 'platforms', title: 'AI อ่านภาพรังสีทรวงอก', icon: '🖥️' },
  { id: 26, key: 'herbal_substitute', groupKey: 'platforms', title: 'ยาสมุนไพรทดแทนยาแผนปัจจุบัน', icon: '🌿' },
  { id: 27, key: 'op_anywhere', groupKey: 'platforms', title: 'OP Anywhere / บริการในจังหวัด', icon: '📍' },
  { id: 28, key: 'ep_doctor_comp', groupKey: 'platforms', title: 'ชดเชยตามจำนวนแพทย์ EP', icon: '👨‍⚕️' },
];

export const OTHER_FUND_BUCKETS: OtherFundBucketDef[] = [
  { key: 'hd_all', title: 'HD ฟอกไต (ทุกสิทธิ์)', icon: '🩺', subtitle: 'แผนกไตเทียม' },
  { key: 'ofc_csop', title: 'ข้าราชการ CSOP / CIPN', icon: '🏛️', subtitle: 'OFC / BKK' },
  { key: 'sss_ssop', title: 'ประกันสังคม SSOP / AIPN', icon: '💼', subtitle: 'SSS / SSI' },
  { key: 'lgo_eclaim', title: 'E-Claim (อปท. ฯลฯ)', icon: '🏢', subtitle: 'LGO' },
  { key: 'state_enterprise', title: 'ต้นสังกัด / รัฐวิสาหกิจ', icon: '🏦', subtitle: 'STP / รัฐวิสาหกิจ' },
  { key: 'ucs_capitation', title: 'บัตรทอง เหมาจ่ายรายหัว', icon: '💳', subtitle: 'UCS / WEL เหมาจ่าย' },
  { key: 'self_pay', title: 'ชำระเงินเอง', icon: '💵', subtitle: 'A1 / CASH' },
  { key: 'other_rights', title: 'สิทธิอื่น', icon: '🛡️', subtitle: 'สิทธิอื่นๆ' },
];

export interface HubVisitRecord {
  visitCode: string;
  vn: string;
  an: string;
  hn: string;
  patientName: string;
  serviceDate: string;
  patientType: 'OPD' | 'IPD';
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  pcode: string;
  ucFlag: string;
  hospmain: string;
  mainDep: string;
  wardName: string;
  pdx: string;
  allDx: string;
  income: number;
  adjrw: number;
  hasThaiMed: boolean;
  hasDental: boolean;
  hasRefer: boolean;
  hasUcep: boolean;
  hasCannabis: boolean;
  hasHerbal: boolean;
  hasHearingItem: boolean;
  hasThyroidItem: boolean;
  hasPpfsItem: boolean;
  hasVaccineItem: boolean;
  hasAiCxr: boolean;
  hasDialysis: boolean;
  hasVascularAccess: boolean;
  hasEpClose: boolean;
  hasMophSent: boolean;
  hasFdhSent: boolean;
  isIncomplete: boolean;
}

const GROUP_PRIORITY = new Map<ClaimChannelGroupKey, number>(
  CLAIM_CHANNEL_GROUPS.map((g) => [g.key, g.priority])
);
const CHANNEL_DEF_BY_KEY = new Map<string, ClaimChannelDef>(
  CLAIM_CHANNELS.map((c) => [c.key, c])
);

const cleanDxList = (pdx: string, allDx: string): string[] => {
  const tokens = `${pdx || ''},${allDx || ''}`
    .toUpperCase()
    .split(/[^A-Z0-9.]+/)
    .map((s) => s.replace(/\./g, '').trim())
    .filter(Boolean);
  return Array.from(new Set(tokens));
};

const matchesAnyPrefix = (codes: string[], prefixes: string[]): boolean =>
  codes.some((code) => prefixes.some((p) => code.startsWith(p)));

export function getMatchingChannelKeysForVisit(
  visit: HubVisitRecord,
  hospitalHcode = ''
): string[] {
  const dx = cleanDxList(visit.pdx, visit.allDx);
  const hip = String(visit.hipdataCode || '').trim().toUpperCase();
  const ptName = String(visit.pttypeName || '').toUpperCase();
  const wardUpper = String(visit.wardName || '').toUpperCase();
  const isUcLike = hip === 'UCS' || hip === 'WEL' || hip === 'UC' || String(visit.ucFlag || '').toUpperCase() === 'Y';
  const matched: string[] = [];

  // DMIS (Priority 1)
  if (matchesAnyPrefix(dx, ['N18', 'Z515', 'Z49', 'Z992'])) matched.push('kidney_palliative');
  if (visit.hasCannabis) matched.push('cannabis_oil');
  if (matchesAnyPrefix(dx, ['D66', 'D67', 'D680', 'D681', 'D682'])) matched.push('hemophilia');
  if (visit.hasDental || matchesAnyPrefix(dx, ['K00', 'K01', 'K02', 'K03', 'K04', 'K05', 'K06', 'K07', 'K08', 'F80'])) {
    matched.push('dental_speech');
  }
  if (visit.hasThyroidItem || matchesAnyPrefix(dx, ['E03', 'Z132'])) matched.push('thyroid_screen');
  if (matchesAnyPrefix(dx, ['Z948'])) matched.push('stem_cell_tx');

  // National Programs (Priority 2)
  if (matchesAnyPrefix(dx, ['B20', 'B21', 'B22', 'B23', 'B24', 'Z21', 'R75'])) matched.push('hiv_patient');
  if (matchesAnyPrefix(dx, ['A15', 'A16', 'A17', 'A18', 'A19'])) matched.push('tb_fund');
  if (matchesAnyPrefix(dx, ['D56', 'Q90', 'Z137'])) matched.push('down_thalassemia');

  // E-Claim (Priority 3)
  if (visit.hasRefer) matched.push('refer_service');
  if (matchesAnyPrefix(dx, ['I60', 'I61', 'I62', 'I63', 'I64', 'I21', 'A41', 'Z510', 'Z511', 'H25', 'H26'])) {
    matched.push('special_6');
  }
  if (visit.hasVascularAccess) matched.push('vascular_access');
  if (
    visit.patientType === 'IPD'
    && matchesAnyPrefix(dx, ['E10', 'E11', 'E12', 'E13', 'E14', 'I10', 'I11', 'I12', 'I13', 'I15'])
  ) {
    matched.push('dm_ht_eclaim');
  }
  if (visit.patientType === 'IPD' && (visit.adjrw >= 2 || visit.income >= 50000)) {
    matched.push('ip_high_cost');
  }
  if (wardUpper.includes('HOMEWARD') || wardUpper.includes('HOME WARD')) {
    matched.push('homeward');
  }
  if (matchesAnyPrefix(dx, ['N20', 'N21', 'N22', 'N23'])) matched.push('urinary_stone');
  if (visit.hasUcep || hip === 'UCEP' || ptName.includes('UCEP')) matched.push('ucep_24h');

  // 43 Files (Priority 4)
  if (visit.hasThaiMed) matched.push('thai_med');
  if (visit.mainDep === '045' || ptName.includes('PCC')) matched.push('pcc_pp');
  if (visit.hasHearingItem || matchesAnyPrefix(dx, ['Z011'])) matched.push('hearing_screen');
  if (matchesAnyPrefix(dx, ['J44', 'J45', 'J46'])) matched.push('asthma_copd');

  // Platforms & Projects (Priority 5)
  if (visit.hasPpfsItem) matched.push('ppfs_hiv_self');
  if (
    visit.hasMophSent
    || visit.hasVaccineItem
    || (visit.patientType === 'OPD' && matchesAnyPrefix(dx, ['E10', 'E11', 'E12', 'E13', 'E14', 'I10', 'I11', 'I12', 'I13', 'I15', 'Z23', 'Z24', 'Z25', 'Z26', 'Z27']))
  ) {
    matched.push('moph_dmht_epi');
  }
  if (visit.hasAiCxr) matched.push('ai_cxr');
  if (visit.hasHerbal) matched.push('herbal_substitute');
  const hMain = String(visit.hospmain || '').trim();
  const hOwn = String(hospitalHcode || '').trim();
  if (visit.patientType === 'OPD' && isUcLike && hMain && hOwn && hMain !== hOwn && /^\d{5}$/.test(hMain)) {
    matched.push('op_anywhere');
  }
  if (visit.patientType === 'OPD' && visit.hasEpClose) {
    matched.push('ep_doctor_comp');
  }

  return matched;
}

export function classifyOtherFundBucket(visit: HubVisitRecord): string {
  if (visit.hasDialysis || visit.mainDep === '060') return 'hd_all';
  const hip = String(visit.hipdataCode || '').trim().toUpperCase();
  const pcode = String(visit.pcode || '').trim().toUpperCase();
  const name = String(visit.pttypeName || '').toUpperCase();
  const uc = String(visit.ucFlag || '').trim().toUpperCase();

  if (hip === 'OFC' || hip === 'CS' || hip === 'BKK' || name.includes('ข้าราชการ') || name.includes('กทม')) {
    return 'ofc_csop';
  }
  if (hip === 'SSS' || hip === 'SSI' || name.includes('ประกันสังคม')) {
    return 'sss_ssop';
  }
  if (hip === 'LGO' || name.includes('อปท') || name.includes('ท้องถิ่น')) {
    return 'lgo_eclaim';
  }
  if (hip === 'STP' || name.includes('รัฐวิสาหกิจ') || name.includes('ต้นสังกัด')) {
    return 'state_enterprise';
  }
  if (pcode === 'A1' || hip === 'A1' || hip === 'CASH' || hip === 'CSH' || name.includes('ชำระเงินเอง') || name.includes('เงินสด')) {
    return 'self_pay';
  }
  if (hip === 'UCS' || hip === 'WEL' || hip === 'UC' || uc === 'Y' || name.includes('บัตรทอง') || name.includes('หลักประกัน')) {
    return 'ucs_capitation';
  }
  return 'other_rights';
}

export interface ChannelCountResult {
  id: number;
  key: string;
  groupKey: ClaimChannelGroupKey;
  title: string;
  icon: string;
  count: number;
  overlapCount: number;
  unconfiguredNote?: string;
}

export interface OtherFundCountResult {
  key: string;
  title: string;
  icon: string;
  subtitle: string;
  count: number;
}

export interface ClassificationResult {
  totalVisits: number;
  opdCount: number;
  ipdCount: number;
  inChannelCount: number;
  nonChannelCount: number;
  exactReconciled: boolean;
  groups: Array<ClaimChannelGroupDef & { primaryCount: number; sharePct: number }>;
  channels: ChannelCountResult[];
  otherFunds: OtherFundCountResult[];
  assignments: Map<string, { primaryKey: string; isOtherFund: boolean; allMatchedKeys: string[] }>;
}

/**
 * Classifies visits across 28 channels using strict group priority (1..5),
 * placing unmatched visits into 8 other-fund buckets so every visit is counted exactly once.
 */
export function classifyClaimChannels(
  visits: HubVisitRecord[],
  hospitalHcode = ''
): ClassificationResult {
  const channelCounts = new Map<string, { count: number; overlapCount: number }>(
    CLAIM_CHANNELS.map((c) => [c.key, { count: 0, overlapCount: 0 }])
  );
  const otherCounts = new Map<string, number>(
    OTHER_FUND_BUCKETS.map((b) => [b.key, 0])
  );
  const assignments = new Map<string, { primaryKey: string; isOtherFund: boolean; allMatchedKeys: string[] }>();

  let opdCount = 0;
  let ipdCount = 0;
  let inChannelCount = 0;
  let nonChannelCount = 0;

  for (const visit of visits) {
    if (visit.patientType === 'IPD') ipdCount += 1;
    else opdCount += 1;

    const matches = getMatchingChannelKeysForVisit(visit, hospitalHcode);
    if (matches.length > 0) {
      const sorted = [...matches].sort((a, b) => {
        const defA = CHANNEL_DEF_BY_KEY.get(a)!;
        const defB = CHANNEL_DEF_BY_KEY.get(b)!;
        const prioA = GROUP_PRIORITY.get(defA.groupKey) ?? 99;
        const prioB = GROUP_PRIORITY.get(defB.groupKey) ?? 99;
        if (prioA !== prioB) return prioA - prioB;
        return defA.id - defB.id;
      });
      const winner = sorted[0];
      channelCounts.get(winner)!.count += 1;
      for (let i = 1; i < sorted.length; i += 1) {
        channelCounts.get(sorted[i])!.overlapCount += 1;
      }
      inChannelCount += 1;
      assignments.set(visit.visitCode, { primaryKey: winner, isOtherFund: false, allMatchedKeys: sorted });
    } else {
      const bucket = classifyOtherFundBucket(visit);
      otherCounts.set(bucket, (otherCounts.get(bucket) || 0) + 1);
      nonChannelCount += 1;
      assignments.set(visit.visitCode, { primaryKey: bucket, isOtherFund: true, allMatchedKeys: [] });
    }
  }

  const totalVisits = visits.length;
  const channels: ChannelCountResult[] = CLAIM_CHANNELS.map((c) => {
    const stat = channelCounts.get(c.key) || { count: 0, overlapCount: 0 };
    return {
      ...c,
      count: stat.count,
      overlapCount: stat.overlapCount,
    };
  });

  const groups = CLAIM_CHANNEL_GROUPS.map((g) => {
    const primaryCount = channels
      .filter((c) => c.groupKey === g.key)
      .reduce((sum, c) => sum + c.count, 0);
    return {
      ...g,
      primaryCount,
      sharePct: totalVisits > 0 ? Number(((primaryCount / totalVisits) * 100).toFixed(1)) : 0,
    };
  });

  const otherFunds: OtherFundCountResult[] = OTHER_FUND_BUCKETS.map((b) => ({
    ...b,
    count: otherCounts.get(b.key) || 0,
  }));

  return {
    totalVisits,
    opdCount,
    ipdCount,
    inChannelCount,
    nonChannelCount,
    exactReconciled: inChannelCount + nonChannelCount === totalVisits,
    groups,
    channels,
    otherFunds,
    assignments,
  };
}

/**
 * Resolves a Thai Fiscal Year (e.g. 2570 -> 2026-10-01 to 2027-09-30) into CE ISO dates.
 */
export function getThaiFiscalYearRange(fiscalYearBE: number): { startDate: string; endDate: string } {
  const fyCE = fiscalYearBE - 543;
  return {
    startDate: `${fyCE - 1}-10-01`,
    endDate: `${fyCE}-09-30`,
  };
}

export function getCurrentThaiFiscalYear(now = new Date()): number {
  const ce = now.getFullYear();
  const month = now.getMonth() + 1; // 1..12
  return ce + 543 + (month >= 10 ? 1 : 0);
}

const THAI_SHORT_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function formatThaiMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const yBE = (Number(yStr) + 543) % 100;
  const mIdx = Math.max(0, Math.min(11, Number(mStr) - 1));
  return `${THAI_SHORT_MONTHS[mIdx]} ${String(yBE).padStart(2, '0')}`;
}

export function enumerateMonths(startDate: string, endDate: string): string[] {
  const [sY, sM] = startDate.slice(0, 7).split('-').map(Number);
  const [eY, eM] = endDate.slice(0, 7).split('-').map(Number);
  if (!sY || !sM || !eY || !eM) return [];
  const list: string[] = [];
  let y = sY;
  let m = sM;
  while (y < eY || (y === eY && m <= eM)) {
    list.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (list.length > 36) break;
  }
  return list;
}

export interface MonthlyMetricRowInput {
  monthKey: string;
  isPartialMonth: boolean;
  visits: number;
  claimedAmount: number;
  claimedCount: number;
  stmPaidAmount: number;
  stmPaidCount: number;
  receivedPct: number;
  passedAwaitingAmount: number;
  passedAwaitingCount: number;
  sentAwaitingRepAmount: number;
  sentAwaitingRepCount: number;
  denyCAmount: number;
  denyCCount: number;
  bookedNotSentCount: number;
  incompleteCount: number;
}

export interface MonthlyDeltaBadge {
  text: string;
  direction: 'up' | 'down' | 'flat';
  isImprovement: boolean;
}

export function computeMonthlyDelta(
  current: number,
  previous: number | null,
  options: { isCurrentPartial: boolean; isPercentPoint?: boolean; lowerIsBetter?: boolean }
): MonthlyDeltaBadge | null {
  if (options.isCurrentPartial || previous === null || !Number.isFinite(previous)) return null;
  if (options.isPercentPoint) {
    const diff = Number((current - previous).toFixed(1));
    if (Math.abs(diff) < 0.1) return null;
    const dir = diff > 0 ? 'up' : 'down';
    return {
      text: `${dir === 'up' ? '▲' : '▼'} ${Math.abs(diff).toFixed(1)} จุด`,
      direction: dir,
      isImprovement: options.lowerIsBetter ? diff < 0 : diff > 0,
    };
  }
  if (previous === 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return null;
  const dir = pct > 0 ? 'up' : 'down';
  return {
    text: `${dir === 'up' ? '▲' : '▼'} ${Math.abs(pct)}%`,
    direction: dir,
    isImprovement: options.lowerIsBetter ? pct < 0 : pct > 0,
  };
}

/**
 * Loads enriched OPD + IPD discharged visits from HOSxP for the target date window.
 */
async function loadHubVisits(startDate: string, endDate: string): Promise<{
  hospitalName: string;
  hospitalCode: string;
  visits: HubVisitRecord[];
}> {
  const conn = await getUTFConnection();
  try {
    let hospitalName = '';
    let hospitalCode = '';
    try {
      const ident = await readHospitalIdentity(conn);
      hospitalName = ident.hospital_name;
      hospitalCode = ident.hospital_code;
    } catch { /* optional */ }

    const [opdRowsRaw] = await conn.query(
      `SELECT o.vn, o.hn, DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
              o.pttype, COALESCE(pt.name, '') AS pttype_name,
              COALESCE(pt.hipdata_code, '') AS hipdata_code,
              COALESCE(pt.pcode, '') AS pcode,
              COALESCE(pt.uc, '') AS uc_flag,
              COALESCE(o.hospmain, '') AS hospmain,
              COALESCE(o.main_dep, '') AS main_dep,
              CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
              COALESCE(p.cid, '') AS cid,
              COALESCE(v.pdx, '') AS pdx,
              CONCAT_WS(',', v.pdx, v.dx0, v.dx1, v.dx2, v.dx3, v.dx4, v.dx5) AS all_dx,
              COALESCE(v.income, 0) AS income
       FROM ovst o
       LEFT JOIN patient p ON p.hn = o.hn
       LEFT JOIN pttype pt ON pt.pttype = o.pttype
       LEFT JOIN vn_stat v ON v.vn = o.vn
       WHERE o.vstdate BETWEEN ? AND ?`,
      [startDate, endDate]
    );

    let weightExpr = 'a.rw';
    try {
      const [iptAdj] = await conn.query("SHOW COLUMNS FROM ipt LIKE 'adjrw'");
      if (Array.isArray(iptAdj) && iptAdj.length > 0) {
        weightExpr = 'i.adjrw';
      } else {
        const [anAdj] = await conn.query("SHOW COLUMNS FROM an_stat LIKE 'adjrw'");
        if (Array.isArray(anAdj) && anAdj.length > 0) {
          weightExpr = 'a.adjrw';
        }
      }
    } catch { /* fallback a.rw */ }

    const [ipdRowsRaw] = await conn.query(
      `SELECT i.an, COALESCE(i.vn, '') AS vn, i.hn, DATE_FORMAT(i.dchdate, '%Y-%m-%d') AS service_date,
              i.pttype, COALESCE(pt.name, '') AS pttype_name,
              COALESCE(pt.hipdata_code, '') AS hipdata_code,
              COALESCE(pt.pcode, '') AS pcode,
              COALESCE(pt.uc, '') AS uc_flag,
              COALESCE(w.name, '') AS ward_name,
              CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
              COALESCE(p.cid, '') AS cid,
              COALESCE(a.pdx, '') AS pdx,
              CONCAT_WS(',', a.pdx, a.dx0, a.dx1, a.dx2, a.dx3, a.dx4, a.dx5) AS all_dx,
              COALESCE(a.income, 0) AS income,
              COALESCE(${weightExpr}, 0) AS adjrw
       FROM ipt i
       LEFT JOIN patient p ON p.hn = i.hn
       LEFT JOIN pttype pt ON pt.pttype = i.pttype
       LEFT JOIN an_stat a ON a.an = i.an
       LEFT JOIN ward w ON w.ward = i.ward
       WHERE i.dchdate BETWEEN ? AND ?`,
      [startDate, endDate]
    );

    const safeVnSet = async (sql: string, params: unknown[]): Promise<Set<string>> => {
      try {
        const [rows] = await conn.query(sql, params);
        return new Set((rows as Array<Record<string, unknown>>).map((r) => String(r.vn || '').trim()).filter(Boolean));
      } catch {
        return new Set<string>();
      }
    };

    const [
      thaiMedVns,
      dentalVns,
      referInVns,
      referOutVns,
      ucepVns,
      epVns,
      epAuthVns,
      mophVns,
      fdhVns,
    ] = await Promise.all([
      safeVnSet(`SELECT DISTINCT vn FROM health_med_service WHERE vn IS NOT NULL AND service_date BETWEEN ? AND ?`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT vn FROM dtmain WHERE vn IS NOT NULL AND vstdate BETWEEN ? AND ?`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT vn FROM referin WHERE vn IS NOT NULL AND refer_date BETWEEN ? AND ?`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT vn FROM referout WHERE vn IS NOT NULL AND refer_date BETWEEN ? AND ?`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT e.vn FROM er_regist e JOIN ovst o ON o.vn = e.vn WHERE o.vstdate BETWEEN ? AND ? AND e.er_pt_type IN ('1', '2')`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT n.vn FROM nhso_confirm_privilege n JOIN ovst o ON o.vn = n.vn WHERE o.vstdate BETWEEN ? AND ? AND n.nhso_status = 'Y' AND n.nhso_authen_code LIKE 'EP%'`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT a.vn FROM authenhos a JOIN ovst o ON o.vn = a.vn WHERE o.vstdate BETWEEN ? AND ? AND a.claim_code LIKE 'EP%'`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT m.vn FROM mophclaim_send m JOIN ovst o ON o.vn = m.vn WHERE o.vstdate BETWEEN ? AND ? AND COALESCE(m.flag, '') <> '${MOPH_UNKNOWN_FLAG}'`, [startDate, endDate]),
      safeVnSet(`SELECT DISTINCT vn FROM fdh_claim_status WHERE vn IS NOT NULL AND (fdh_claim_status_datetime BETWEEN ? AND ? OR last_update BETWEEN ? AND ?)`, [
        `${startDate} 00:00:00`, `${endDate} 23:59:59`, `${startDate} 00:00:00`, `${endDate} 23:59:59`,
      ]),
    ]);

    // Item-level flags from opitemrece + nondrugitems / drugitems in one single range pass
    const cannabisVns = new Set<string>();
    const herbalVns = new Set<string>();
    const hearingVns = new Set<string>();
    const thyroidVns = new Set<string>();
    const ppfsVns = new Set<string>();
    const vaccineVns = new Set<string>();
    const aiCxrVns = new Set<string>();
    const dialysisVns = new Set<string>();
    const vascularVns = new Set<string>();
    try {
      const [itemRows] = await conn.query(
        `SELECT DISTINCT COALESCE(NULLIF(oi.an, ''), oi.vn) AS vcode,
                LOWER(CONCAT(COALESCE(d.name, ''), ' ', COALESCE(nd.name, ''), ' ', COALESCE(d.nhso_adp_code, ''), ' ', COALESCE(nd.nhso_adp_code, ''))) AS item_txt
         FROM opitemrece oi
         LEFT JOIN drugitems d ON d.icode = oi.icode
         LEFT JOIN nondrugitems nd ON nd.icode = oi.icode
         WHERE oi.vstdate BETWEEN ? AND ?
           AND (
             d.name LIKE '%กัญชา%' OR d.name LIKE '%THC%' OR d.name LIKE '%CBD%' OR nd.name LIKE '%กัญชา%'
             OR d.name LIKE '%สมุนไพร%' OR d.name LIKE '%ขมิ้น%' OR d.name LIKE '%ฟ้าทะลาย%' OR d.name LIKE '%มะขาม%'
             OR nd.name LIKE '%ได้ยิน%' OR nd.name LIKE '%OAE%' OR nd.name LIKE '%ABR%'
             OR nd.name LIKE '%ไทรอยด์%' OR nd.name LIKE '%TSH%'
             OR nd.name LIKE '%PPFS%' OR nd.name LIKE '%Self Test%' OR nd.nhso_adp_code IN ('1201','1202','1203','1204','1205')
             OR d.name LIKE '%วัคซีน%' OR nd.name LIKE '%วัคซีน%'
             OR nd.name LIKE '%AI%' OR nd.name LIKE '%CXR%'
             OR nd.name LIKE '%ฟอกไต%' OR nd.name LIKE '%Hemodialysis%'
             OR nd.name LIKE '%Vascular%' OR nd.name LIKE '%AVF%'
           )`,
        [startDate, endDate]
      );
      for (const r of itemRows as Array<{ vcode?: string; item_txt?: string }>) {
        const vc = String(r.vcode || '').trim();
        const txt = String(r.item_txt || '');
        if (!vc || !txt) continue;
        if (txt.includes('กัญชา') || txt.includes('thc') || txt.includes('cbd')) cannabisVns.add(vc);
        if (txt.includes('สมุนไพร') || txt.includes('ขมิ้น') || txt.includes('ฟ้าทะลาย') || txt.includes('มะขาม')) herbalVns.add(vc);
        if (txt.includes('ได้ยิน') || txt.includes('oae') || txt.includes('abr')) hearingVns.add(vc);
        if (txt.includes('ไทรอยด์') || txt.includes('tsh')) thyroidVns.add(vc);
        if (txt.includes('ppfs') || txt.includes('self test') || /\b120[1-5]\b/.test(txt)) ppfsVns.add(vc);
        if (txt.includes('วัคซีน')) vaccineVns.add(vc);
        if (txt.includes('ai ') || txt.includes('cxr')) aiCxrVns.add(vc);
        if (txt.includes('ฟอกไต') || txt.includes('hemodialysis')) dialysisVns.add(vc);
        if (txt.includes('vascular') || txt.includes('avf')) vascularVns.add(vc);
      }
    } catch { /* best effort item flags */ }

    const visits: HubVisitRecord[] = [];
    for (const r of opdRowsRaw as Array<Record<string, unknown>>) {
      const vn = String(r.vn || '').trim();
      if (!vn) continue;
      const cid = String(r.cid || '').trim();
      const pdx = String(r.pdx || '').trim();
      const pttype = String(r.pttype || '').trim();
      const income = Number(r.income || 0);
      visits.push({
        visitCode: vn,
        vn,
        an: '',
        hn: String(r.hn || '').trim(),
        patientName: String(r.patient_name || '').trim(),
        serviceDate: String(r.service_date || ''),
        patientType: 'OPD',
        pttype,
        pttypeName: String(r.pttype_name || '').trim(),
        hipdataCode: String(r.hipdata_code || '').trim(),
        pcode: String(r.pcode || '').trim(),
        ucFlag: String(r.uc_flag || '').trim(),
        hospmain: String(r.hospmain || '').trim(),
        mainDep: String(r.main_dep || '').trim(),
        wardName: '',
        pdx,
        allDx: String(r.all_dx || ''),
        income,
        adjrw: 0,
        hasThaiMed: thaiMedVns.has(vn) || String(r.main_dep || '') === '025',
        hasDental: dentalVns.has(vn) || ['005', '048'].includes(String(r.main_dep || '')),
        hasRefer: referInVns.has(vn) || referOutVns.has(vn),
        hasUcep: ucepVns.has(vn),
        hasCannabis: cannabisVns.has(vn),
        hasHerbal: herbalVns.has(vn),
        hasHearingItem: hearingVns.has(vn),
        hasThyroidItem: thyroidVns.has(vn),
        hasPpfsItem: ppfsVns.has(vn),
        hasVaccineItem: vaccineVns.has(vn),
        hasAiCxr: aiCxrVns.has(vn),
        hasDialysis: dialysisVns.has(vn) || String(r.main_dep || '') === '060',
        hasVascularAccess: vascularVns.has(vn),
        hasEpClose: epVns.has(vn) || epAuthVns.has(vn),
        hasMophSent: mophVns.has(vn),
        hasFdhSent: fdhVns.has(vn),
        isIncomplete: !cid || !pttype || !pdx || income <= 0,
      });
    }

    for (const r of ipdRowsRaw as Array<Record<string, unknown>>) {
      const an = String(r.an || '').trim();
      const vn = String(r.vn || '').trim();
      if (!an) continue;
      const cid = String(r.cid || '').trim();
      const pdx = String(r.pdx || '').trim();
      const pttype = String(r.pttype || '').trim();
      const income = Number(r.income || 0);
      visits.push({
        visitCode: an,
        vn,
        an,
        hn: String(r.hn || '').trim(),
        patientName: String(r.patient_name || '').trim(),
        serviceDate: String(r.service_date || ''),
        patientType: 'IPD',
        pttype,
        pttypeName: String(r.pttype_name || '').trim(),
        hipdataCode: String(r.hipdata_code || '').trim(),
        pcode: String(r.pcode || '').trim(),
        ucFlag: String(r.uc_flag || '').trim(),
        hospmain: '',
        mainDep: '',
        wardName: String(r.ward_name || '').trim(),
        pdx,
        allDx: String(r.all_dx || ''),
        income,
        adjrw: Number(r.adjrw || 0),
        hasThaiMed: false,
        hasDental: vn ? dentalVns.has(vn) : false,
        hasRefer: vn ? (referInVns.has(vn) || referOutVns.has(vn)) : false,
        hasUcep: vn ? ucepVns.has(vn) : false,
        hasCannabis: cannabisVns.has(an),
        hasHerbal: herbalVns.has(an),
        hasHearingItem: hearingVns.has(an),
        hasThyroidItem: thyroidVns.has(an),
        hasPpfsItem: ppfsVns.has(an),
        hasVaccineItem: vaccineVns.has(an),
        hasAiCxr: aiCxrVns.has(an),
        hasDialysis: dialysisVns.has(an),
        hasVascularAccess: vascularVns.has(an),
        hasEpClose: false,
        hasMophSent: false,
        hasFdhSent: vn ? fdhVns.has(vn) : false,
        isIncomplete: !cid || !pttype || !pdx || income <= 0,
      });
    }

    return { hospitalName, hospitalCode, visits };
  } finally {
    conn.release();
  }
}

export function isTrueDenyErrorCode(
  errorcode: string,
  claimedAmount: number,
  paidAmount = 0,
  verifycode = ''
): boolean {
  if (paidAmount > 0 || claimedAmount <= 0) return false;
  if (String(verifycode || '').trim().toUpperCase() === 'A') return false;
  const raw = String(errorcode || '').trim();
  if (!raw || /^(?:-|0+|checkcode)$/i.test(raw)) return false;
  const tokens = raw
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter((t) => t && !/^(?:-|0+|checkcode)$/i.test(t) && !/^W\d+$/i.test(t));
  return tokens.length > 0;
}

interface RepstmMonthRecord {
  monthKey: string;
  keyCode: string;
  claimedAmount: number;
  stmPaidAmount: number;
  isStm: boolean;
  isRep: boolean;
  isDenyC: boolean;
  isPassed: boolean;
}

async function loadRepstmRecords(startDate: string, endDate: string): Promise<RepstmMonthRecord[]> {
  await ensureRepstmTables();
  const repConn = await getRepstmConnection();
  try {
    const effectiveStmDateSql = 'COALESCE(service_datetime, senddate, created_at)';
    const [stmRows] = await repConn.query(
      `SELECT data_type,
              COALESCE(NULLIF(an, ''), NULLIF(vn, ''), NULLIF(tran_id, ''), CONCAT('ROW-', id)) AS kcode,
              DATE_FORMAT(${effectiveStmDateSql}, '%Y-%m') AS mkey,
              COALESCE(amount, 0) AS amount,
              COALESCE(paid_amount, 0) AS paid_amount,
              COALESCE(errorcode, '') AS errorcode,
              COALESCE(verifycode, '') AS verifycode
       FROM repstm_statement_data
       WHERE NOT EXISTS (
         SELECT 1 FROM repstm_import_batch replacement
         WHERE replacement.replaces_batch_id = repstm_statement_data.batch_id
       )
         AND COALESCE(filename, '') NOT LIKE 'รายงานการจ่ายเงิน%'
         AND ${effectiveStmDateSql} BETWEEN ? AND ?`,
      [`${startDate} 00:00:00`, `${endDate} 23:59:59`]
    );

    const [repRows] = await repConn.query(
      `SELECT COALESCE(NULLIF(an, ''), NULLIF(vn, ''), NULLIF(tran_id, ''), CONCAT('REP-', id)) AS kcode,
              DATE_FORMAT(COALESCE(admdate, senddate, created_at), '%Y-%m') AS mkey,
              COALESCE(income, 0) AS amount,
              COALESCE(compensated, 0) AS paid_amount,
              COALESCE(errorcode, '') AS errorcode,
              COALESCE(verifycode, '') AS verifycode
       FROM rep_data
       WHERE COALESCE(admdate, senddate, created_at) BETWEEN ? AND ?`,
      [`${startDate} 00:00:00`, `${endDate} 23:59:59`]
    );

    const records: RepstmMonthRecord[] = [];
    for (const r of stmRows as Array<Record<string, unknown>>) {
      const mkey = String(r.mkey || '').trim();
      if (!/^\d{4}-\d{2}$/.test(mkey)) continue;
      const dt = String(r.data_type || '').toUpperCase();
      const err = String(r.errorcode || '').trim();
      if (/^checkcode$/i.test(err)) continue;
      const vcode = String(r.verifycode || '').trim().toUpperCase();
      const paid = Number(r.paid_amount || 0);
      const amt = Number(r.amount || 0);
      const deny = dt === 'REP' && isTrueDenyErrorCode(err, amt, paid, vcode);
      const passed = dt === 'REP' && !deny && (vcode === 'A' || paid > 0 || !err || /^(?:-|0+|(?:W\d+)(?:[,\s]+W\d+)*)$/i.test(err));
      records.push({
        monthKey: mkey,
        keyCode: String(r.kcode || ''),
        claimedAmount: amt,
        stmPaidAmount: dt === 'STM' ? paid : 0,
        isStm: dt === 'STM',
        isRep: dt === 'REP',
        isDenyC: deny,
        isPassed: passed,
      });
    }
    for (const r of repRows as Array<Record<string, unknown>>) {
      const mkey = String(r.mkey || '').trim();
      if (!/^\d{4}-\d{2}$/.test(mkey)) continue;
      const err = String(r.errorcode || '').trim();
      if (/^checkcode$/i.test(err)) continue;
      const vcode = String(r.verifycode || '').trim().toUpperCase();
      const amt = Number(r.amount || 0);
      const paid = Number(r.paid_amount || 0);
      const deny = isTrueDenyErrorCode(err, amt, paid, vcode);
      const passed = !deny && (vcode === 'A' || paid > 0 || !err || /^(?:-|0+|(?:W\d+)(?:[,\s]+W\d+)*)$/i.test(err));
      records.push({
        monthKey: mkey,
        keyCode: String(r.kcode || ''),
        claimedAmount: amt,
        stmPaidAmount: 0,
        isStm: false,
        isRep: true,
        isDenyC: deny,
        isPassed: passed,
      });
    }
    return records;
  } finally {
    repConn.release();
  }
}

export async function getClaimChannelHubOverview(params: {
  mode?: 'fiscal' | 'range';
  fiscalYear?: number;
  startDate?: string;
  endDate?: string;
}) {
  const now = new Date();
  const currentFy = getCurrentThaiFiscalYear(now);
  const fiscalYear = Number.isInteger(Number(params.fiscalYear)) && Number(params.fiscalYear) > 2500
    ? Number(params.fiscalYear)
    : currentFy;
  const mode = params.mode === 'range' && params.startDate && params.endDate ? 'range' : 'fiscal';
  const fyRange = getThaiFiscalYearRange(fiscalYear);
  const startDate = mode === 'range' ? String(params.startDate).slice(0, 10) : fyRange.startDate;
  const endDate = mode === 'range' ? String(params.endDate).slice(0, 10) : fyRange.endDate;

  const [{ hospitalName, hospitalCode, visits }, repstmRecords] = await Promise.all([
    loadHubVisits(startDate, endDate),
    loadRepstmRecords(startDate, endDate),
  ]);

  const classified = classifyClaimChannels(visits, hospitalCode);

  const stmPaidMap = new Map<string, number>();
  const repMap = new Map<string, { claimed: number; passed: boolean; deny: boolean }>();
  for (const rec of repstmRecords) {
    if (rec.isStm && rec.stmPaidAmount > 0) {
      stmPaidMap.set(rec.keyCode, (stmPaidMap.get(rec.keyCode) || 0) + rec.stmPaidAmount);
    }
    if (rec.isRep) {
      const prev = repMap.get(rec.keyCode) || { claimed: 0, passed: false, deny: false };
      repMap.set(rec.keyCode, {
        claimed: Math.max(prev.claimed, rec.claimedAmount),
        passed: prev.passed || rec.isPassed,
        deny: rec.isDenyC && !prev.passed,
      });
    }
  }

  let claimedAmount = 0;
  let claimedCount = 0;
  let stmPaidAmount = 0;
  let stmPaidCount = 0;
  let passedAwaitingAmount = 0;
  let passedAwaitingCount = 0;
  let denyAmount = 0;
  let denyCount = 0;

  for (const [kcode, amt] of stmPaidMap.entries()) {
    stmPaidAmount += amt;
    stmPaidCount += 1;
    if (!repMap.has(kcode)) {
      claimedAmount += amt;
      claimedCount += 1;
    }
  }
  for (const [kcode, rep] of repMap.entries()) {
    claimedAmount += rep.claimed;
    claimedCount += 1;
    if (stmPaidMap.has(kcode)) continue;
    if (rep.deny) {
      denyAmount += rep.claimed;
      denyCount += 1;
    } else if (rep.passed) {
      passedAwaitingAmount += rep.claimed;
      passedAwaitingCount += 1;
    }
  }

  const bookedNotSentCount = visits.filter((v) => !v.hasFdhSent && (v.hasEpClose || v.hasMophSent)).length;
  const incompleteCount = visits.filter((v) => v.isIncomplete).length;
  const receivedPct = claimedAmount > 0 ? Number(((stmPaidAmount / claimedAmount) * 100).toFixed(1)) : 0;

  return {
    mode,
    fiscalYear,
    range: { startDate, endDate },
    hospitalName,
    hospitalCode,
    asOf: now.toISOString(),
    totals: {
      baseVisits: classified.totalVisits,
      opdCount: classified.opdCount,
      ipdCount: classified.ipdCount,
      inChannelCount: classified.inChannelCount,
      nonChannelCount: classified.nonChannelCount,
      exactReconciled: classified.exactReconciled,
    },
    revenue: {
      claimedAmount: Math.round(claimedAmount),
      claimedCount,
      passedAwaitingAmount: Math.round(passedAwaitingAmount),
      passedAwaitingCount,
      stmPaidAmount: Math.round(stmPaidAmount),
      stmPaidCount,
      receivedPct,
    },
    actions: {
      denyAmount: Math.round(denyAmount),
      denyCount,
      bookedNotSentCount,
      incompleteCount,
    },
    groups: classified.groups,
    channels: classified.channels,
    otherFunds: classified.otherFunds,
  };
}

export async function getClaimChannelDrilldown(params: {
  channelKey: string;
  isOtherFund?: boolean;
  startDate: string;
  endDate: string;
  limit?: number;
}) {
  const startDate = String(params.startDate || '').slice(0, 10);
  const endDate = String(params.endDate || startDate).slice(0, 10);
  const limit = Math.max(10, Math.min(Number(params.limit || 500), 2000));

  const { hospitalCode, visits } = await loadHubVisits(startDate, endDate);
  const classified = classifyClaimChannels(visits, hospitalCode);

  const matched = visits.filter((v) => {
    const info = classified.assignments.get(v.visitCode);
    if (!info) return false;
    if (params.isOtherFund) return info.isOtherFund && info.primaryKey === params.channelKey;
    return !info.isOtherFund && (info.primaryKey === params.channelKey || info.allMatchedKeys.includes(params.channelKey));
  });

  const rows = matched.slice(0, limit).map((v) => {
    const info = classified.assignments.get(v.visitCode)!;
    return {
      visitCode: v.visitCode,
      hn: v.hn,
      patientName: v.patientName,
      serviceDate: v.serviceDate,
      patientType: v.patientType,
      rightName: v.pttypeName || v.pttype,
      pdx: v.pdx,
      income: v.income,
      isPrimaryMatch: info.primaryKey === params.channelKey,
      primaryChannelKey: info.primaryKey,
      hasEpClose: v.hasEpClose,
      hasFdhSent: v.hasFdhSent,
      isIncomplete: v.isIncomplete,
    };
  });

  return {
    channelKey: params.channelKey,
    totalMatched: matched.length,
    rows,
  };
}

export type MonthlyPreset = 'q1' | 'q2' | 'q3' | 'q4' | 'fy' | 'last3' | 'last6' | 'last12';

export async function getClaimMonthlyComparison(params: {
  fiscalYear?: number;
  preset?: MonthlyPreset;
}) {
  const now = new Date();
  const todayIso = bangkokDate(now);
  const currentMonthKey = todayIso.slice(0, 7);
  const currentFy = getCurrentThaiFiscalYear(now);
  const fiscalYear = Number.isInteger(Number(params.fiscalYear)) && Number(params.fiscalYear) > 2500
    ? Number(params.fiscalYear)
    : currentFy;
  const preset: MonthlyPreset = params.preset || 'last3';

  const fyRange = getThaiFiscalYearRange(fiscalYear);
  const fyStartYearCE = Number(fyRange.startDate.slice(0, 4));
  const fyEndYearCE = Number(fyRange.endDate.slice(0, 4));

  let startDate = fyRange.startDate;
  let endDate = fyRange.endDate;

  if (preset === 'q1') {
    startDate = `${fyStartYearCE}-10-01`;
    endDate = `${fyStartYearCE}-12-31`;
  } else if (preset === 'q2') {
    startDate = `${fyEndYearCE}-01-01`;
    endDate = `${fyEndYearCE}-03-31`;
  } else if (preset === 'q3') {
    startDate = `${fyEndYearCE}-04-01`;
    endDate = `${fyEndYearCE}-06-30`;
  } else if (preset === 'q4') {
    startDate = `${fyEndYearCE}-07-01`;
    endDate = `${fyEndYearCE}-09-30`;
  } else if (preset === 'last3' || preset === 'last6' || preset === 'last12') {
    const count = preset === 'last3' ? 3 : preset === 'last6' ? 6 : 12;
    const anchor = new Date(now.getFullYear(), now.getMonth() - (count - 1), 1);
    startDate = `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, '0')}-01`;
    endDate = todayIso;
  }

  const [{ visits }, repstmRecords] = await Promise.all([
    loadHubVisits(startDate, endDate),
    loadRepstmRecords(startDate, endDate),
  ]);

  const monthKeys = enumerateMonths(startDate, endDate);
  const byMonth = new Map<string, MonthlyMetricRowInput>();
  for (const mk of monthKeys) {
    byMonth.set(mk, {
      monthKey: mk,
      isPartialMonth: mk === currentMonthKey,
      visits: 0,
      claimedAmount: 0,
      claimedCount: 0,
      stmPaidAmount: 0,
      stmPaidCount: 0,
      receivedPct: 0,
      passedAwaitingAmount: 0,
      passedAwaitingCount: 0,
      sentAwaitingRepAmount: 0,
      sentAwaitingRepCount: 0,
      denyCAmount: 0,
      denyCCount: 0,
      bookedNotSentCount: 0,
      incompleteCount: 0,
    });
  }

  // Group visits by monthKey
  for (const v of visits) {
    const mk = v.serviceDate.slice(0, 7);
    const m = byMonth.get(mk);
    if (!m) continue;
    m.visits += 1;
    if (!v.hasFdhSent && (v.hasEpClose || v.hasMophSent)) m.bookedNotSentCount += 1;
    if (v.isIncomplete) m.incompleteCount += 1;
  }

  // Track unique claim keys per month for REP / STM / Sent-awaiting-REP
  const monthClaims = new Map<string, Map<string, { claimed: number; stmPaid: number; passed: boolean; deny: boolean }>>();
  for (const mk of monthKeys) monthClaims.set(mk, new Map());

  for (const rec of repstmRecords) {
    const map = monthClaims.get(rec.monthKey);
    if (!map) continue;
    const prev = map.get(rec.keyCode) || { claimed: 0, stmPaid: 0, passed: false, deny: false };
    map.set(rec.keyCode, {
      claimed: Math.max(prev.claimed, rec.claimedAmount),
      stmPaid: prev.stmPaid + (rec.isStm ? rec.stmPaidAmount : 0),
      passed: prev.passed || rec.isPassed,
      deny: (prev.deny || rec.isDenyC) && !prev.passed,
    });
  }

  for (const mk of monthKeys) {
    const m = byMonth.get(mk)!;
    const map = monthClaims.get(mk)!;
    for (const c of map.values()) {
      m.claimedAmount += c.claimed;
      m.claimedCount += 1;
      if (c.stmPaid > 0) {
        m.stmPaidAmount += c.stmPaid;
        m.stmPaidCount += 1;
      } else if (c.deny) {
        m.denyCAmount += c.claimed;
        m.denyCCount += 1;
      } else if (c.passed) {
        m.passedAwaitingAmount += c.claimed;
        m.passedAwaitingCount += 1;
      }
    }
    m.receivedPct = m.claimedAmount > 0 ? Number(((m.stmPaidAmount / m.claimedAmount) * 100).toFixed(1)) : 0;
  }

  // Add FDH sent awaiting REP count from visits
  for (const v of visits) {
    const mk = v.serviceDate.slice(0, 7);
    const m = byMonth.get(mk);
    const map = monthClaims.get(mk);
    if (!m || !map) continue;
    if (v.hasFdhSent && !map.has(v.visitCode)) {
      m.sentAwaitingRepCount += 1;
      m.sentAwaitingRepAmount += v.income;
    }
  }

  const ordered = monthKeys.map((mk, idx) => {
    const row = byMonth.get(mk)!;
    const prev = idx > 0 ? byMonth.get(monthKeys[idx - 1])! : null;
    const isLag = idx >= Math.max(0, monthKeys.length - 2);
    return {
      ...row,
      thaiLabel: formatThaiMonthLabel(mk),
      partialSuffix: row.isPartialMonth ? `ถึง ${now.getDate()} ${formatThaiMonthLabel(mk).split(' ')[0]}` : null,
      isRecentStmLag: isLag,
      deltas: {
        visits: computeMonthlyDelta(row.visits, prev ? prev.visits : null, { isCurrentPartial: row.isPartialMonth }),
        claimedAmount: computeMonthlyDelta(row.claimedAmount, prev ? prev.claimedAmount : null, { isCurrentPartial: row.isPartialMonth }),
        stmPaidAmount: computeMonthlyDelta(row.stmPaidAmount, prev ? prev.stmPaidAmount : null, { isCurrentPartial: row.isPartialMonth }),
        receivedPct: computeMonthlyDelta(row.receivedPct, prev ? prev.receivedPct : null, { isCurrentPartial: row.isPartialMonth, isPercentPoint: true }),
        passedAwaitingAmount: computeMonthlyDelta(row.passedAwaitingAmount, prev ? prev.passedAwaitingAmount : null, { isCurrentPartial: row.isPartialMonth }),
        denyCAmount: computeMonthlyDelta(row.denyCAmount, prev ? prev.denyCAmount : null, { isCurrentPartial: row.isPartialMonth, lowerIsBetter: true }),
        bookedNotSentCount: computeMonthlyDelta(row.bookedNotSentCount, prev ? prev.bookedNotSentCount : null, { isCurrentPartial: row.isPartialMonth, lowerIsBetter: true }),
      },
    };
  });

  const totals = ordered.reduce(
    (acc, r) => {
      acc.visits += r.visits;
      acc.claimedAmount += r.claimedAmount;
      acc.claimedCount += r.claimedCount;
      acc.stmPaidAmount += r.stmPaidAmount;
      acc.stmPaidCount += r.stmPaidCount;
      acc.passedAwaitingAmount += r.passedAwaitingAmount;
      acc.passedAwaitingCount += r.passedAwaitingCount;
      acc.sentAwaitingRepAmount += r.sentAwaitingRepAmount;
      acc.sentAwaitingRepCount += r.sentAwaitingRepCount;
      acc.denyCAmount += r.denyCAmount;
      acc.denyCCount += r.denyCCount;
      acc.bookedNotSentCount += r.bookedNotSentCount;
      acc.incompleteCount += r.incompleteCount;
      return acc;
    },
    {
      visits: 0,
      claimedAmount: 0,
      claimedCount: 0,
      stmPaidAmount: 0,
      stmPaidCount: 0,
      receivedPct: 0,
      passedAwaitingAmount: 0,
      passedAwaitingCount: 0,
      sentAwaitingRepAmount: 0,
      sentAwaitingRepCount: 0,
      denyCAmount: 0,
      denyCCount: 0,
      bookedNotSentCount: 0,
      incompleteCount: 0,
    }
  );
  totals.receivedPct = totals.claimedAmount > 0
    ? Number(((totals.stmPaidAmount / totals.claimedAmount) * 100).toFixed(1))
    : 0;

  return {
    fiscalYear,
    preset,
    range: { startDate, endDate },
    months: ordered,
    totals,
  };
}

function parseRawRepObject(rawValue: unknown): Record<string, unknown> | null {
  if (!rawValue) return null;
  if (typeof rawValue === 'object' && !Array.isArray(rawValue)) {
    return rawValue as Record<string, unknown>;
  }
  const str = String(rawValue).trim();
  if (!str || !str.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(str);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractRawRepErrorDescription(rawValue: unknown): string {
  const obj = parseRawRepObject(rawValue);
  if (!obj) return '';
  const candidates = [
    obj['รายละเอียดข้อผิดพลาด'],
    obj['error_desc'],
    obj['errorDesc'],
    obj['เหตุผลที่ไม่ชดเชย'],
    obj['error_msg'],
  ];
  for (const val of candidates) {
    const text = String(val ?? '').trim();
    if (text && text !== '-') return text;
  }
  return '';
}

export function resolveDenyErrorExplanation(params: {
  errorcode: string;
  filename?: string;
  rawData?: unknown;
  catalog?: Record<string, { type: string; description: string; guide: string }>;
}): { description: string; guide: string } {
  const rawDesc = extractRawRepErrorDescription(params.rawData);
  const isSsoAipn = /SIGNREP|SIGNSUP|AIPN/i.test(String(params.filename || ''));
  const tokens = String(params.errorcode || '')
    .split(/[,;|/\s]+/)
    .map((t) => t.trim().toUpperCase().replace(/^C(?=\d+(?:-\d+)?$)/, ''))
    .filter((t) => t && t !== '-' && !/^0+$/.test(t) && !/^CHECKCODE$/i.test(t));

  const primaryTokens = tokens.filter((t) => !/^W\d+$/i.test(t));
  const lookupTokens = primaryTokens.length > 0 ? primaryTokens : tokens;

  if (isSsoAipn) {
    if (rawDesc) {
      return {
        description: rawDesc,
        guide: 'ตรวจสอบรายละเอียดจากไฟล์ตอบรับประกันสังคม (SIGNREP/SIGNSUP) และแก้ไขข้อมูลก่อนส่งเบิกใหม่',
      };
    }
    return {
      description: lookupTokens.length > 0
        ? `รหัสปฏิเสธจากประกันสังคม (AIPN): ${lookupTokens.join(', ')}`
        : '',
      guide: lookupTokens.length > 0
        ? 'เปิดตรวจสอบรายละเอียดข้อผิดพลาดในไฟล์ SIGNREP/SIGNSUP ของ สปส. หรือนำเข้าไฟล์ REP เพื่อดูข้อความเต็ม'
        : '',
    };
  }

  let catalog = params.catalog;
  if (!catalog) {
    try {
      catalog = loadErrorCatalog();
    } catch {
      catalog = {};
    }
  }

  const descParts: string[] = [];
  const guideParts: string[] = [];
  const seenGuides = new Set<string>();
  const multi = lookupTokens.length > 1;

  for (const code of lookupTokens) {
    const entry = catalog[code];
    if (!entry) continue;
    const desc = String(entry.description || '').trim();
    const guide = String(entry.guide || '').trim();
    if (desc) {
      descParts.push(multi ? `[${code}] ${desc}` : desc);
    }
    if (guide && !seenGuides.has(guide)) {
      seenGuides.add(guide);
      guideParts.push(multi ? `[${code}] ${guide}` : guide);
    }
  }

  if (descParts.length > 0) {
    return {
      description: descParts.join(' | '),
      guide: guideParts.join(' | '),
    };
  }

  if (rawDesc) {
    return {
      description: rawDesc,
      guide: 'ตรวจสอบข้อมูลและแก้ไขตามรายละเอียดข้อผิดพลาดในไฟล์ REP ก่อนส่งอุทธรณ์/ส่งเบิกซ้ำ',
    };
  }

  return { description: '', guide: '' };
}

export async function getClaimDenyCDrilldown(params: {
  startDate: string;
  endDate: string;
  limit?: number;
}) {
  await ensureRepstmTables();
  const startDate = String(params.startDate || '').slice(0, 10);
  const endDate = String(params.endDate || startDate).slice(0, 10);
  const limit = Math.max(10, Math.min(Number(params.limit || 500), 2000));
  const repConn = await getRepstmConnection();
  try {
    let catalog: Record<string, { type: string; description: string; guide: string }> = {};
    try {
      catalog = loadErrorCatalog();
    } catch {
      catalog = {};
    }

    const [repRows] = await repConn.query(
      `SELECT COALESCE(NULLIF(an, ''), NULLIF(vn, ''), NULLIF(tran_id, ''), CONCAT('REP-', id)) AS visit_code,
              COALESCE(hn, '') AS hn,
              COALESCE(patient_name, '') AS patient_name,
              DATE_FORMAT(COALESCE(admdate, senddate, created_at), '%Y-%m-%d') AS service_date,
              COALESCE(maininscl, '') AS maininscl,
              COALESCE(errorcode, '') AS errorcode,
              COALESCE(verifycode, '') AS verifycode,
              COALESCE(income, 0) AS income,
              COALESCE(compensated, 0) AS compensated,
              COALESCE(filename, '') AS filename,
              raw_data
       FROM rep_data
       WHERE COALESCE(admdate, senddate, created_at) BETWEEN ? AND ?
         AND TRIM(COALESCE(errorcode, '')) <> ''
       ORDER BY COALESCE(income, 0) DESC, id DESC`,
      [`${startDate} 00:00:00`, `${endDate} 23:59:59`]
    );

    // Exclude cases that already received STM payment
    const [paidRows] = await repConn.query(
      `SELECT COALESCE(NULLIF(an, ''), NULLIF(vn, ''), NULLIF(tran_id, '')) AS visit_code
       FROM repstm_statement_data
       WHERE data_type = 'STM'
         AND COALESCE(paid_amount, 0) > 0
         AND NOT EXISTS (
           SELECT 1 FROM repstm_import_batch r2 WHERE r2.replaces_batch_id = repstm_statement_data.batch_id
         )`
    );
    const stmPaidKeys = new Set(
      (paidRows as Array<Record<string, unknown>>)
        .map((r) => String(r.visit_code || '').trim())
        .filter(Boolean)
    );

    const dedup = new Map<string, {
      visitCode: string;
      hn: string;
      patientName: string;
      serviceDate: string;
      maininscl: string;
      errorcode: string;
      errorDescription: string;
      errorGuide: string;
      claimedAmount: number;
      filename: string;
    }>();

    for (const r of repRows as Array<Record<string, unknown>>) {
      const code = String(r.visit_code || '').trim();
      const err = String(r.errorcode || '').trim();
      const vcode = String(r.verifycode || '').trim();
      const amt = Number(r.income || 0);
      const paid = Number(r.compensated || 0);
      const filename = String(r.filename || '').trim();
      if (!code || stmPaidKeys.has(code)) continue;
      if (!isTrueDenyErrorCode(err, amt, paid, vcode)) continue;

      const prev = dedup.get(code);
      if (!prev || amt > prev.claimedAmount) {
        const explained = resolveDenyErrorExplanation({
          errorcode: err,
          filename,
          rawData: r.raw_data,
          catalog,
        });
        dedup.set(code, {
          visitCode: code,
          hn: String(r.hn || '').trim(),
          patientName: String(r.patient_name || '').trim(),
          serviceDate: String(r.service_date || ''),
          maininscl: String(r.maininscl || '').trim(),
          errorcode: err,
          errorDescription: explained.description,
          errorGuide: explained.guide,
          claimedAmount: amt,
          filename,
        });
      }
    }

    const allCases = Array.from(dedup.values()).sort((a, b) => b.claimedAmount - a.claimedAmount);
    const codeStats = new Map<string, {
      code: string;
      count: number;
      amount: number;
      description: string;
      guide: string;
    }>();
    let totalAmount = 0;
    for (const item of allCases) {
      totalAmount += item.claimedAmount;
      const stat = codeStats.get(item.errorcode) || {
        code: item.errorcode,
        count: 0,
        amount: 0,
        description: item.errorDescription,
        guide: item.errorGuide,
      };
      stat.count += 1;
      stat.amount += item.claimedAmount;
      if (!stat.description && item.errorDescription) {
        stat.description = item.errorDescription;
        stat.guide = item.errorGuide;
      }
      codeStats.set(item.errorcode, stat);
    }

    const topCodes = Array.from(codeStats.values())
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 12);

    return {
      totalCases: allCases.length,
      totalAmount: Math.round(totalAmount),
      topCodes,
      rows: allCases.slice(0, limit),
    };
  } finally {
    repConn.release();
  }
}
