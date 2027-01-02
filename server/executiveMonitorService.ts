import { getRepstmConnection, getUTFConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';
import { loadErrorCatalog } from './aiErrorTools.js';
import { parseFlexibleDateTime } from './utils/dataNormalization.js';
import { getHospitalProfile } from './hospitalNetwork.js';
import { codeInSql, getSiteCodes, LEGACY_SITE_CODES_11101, type SiteCodes } from './siteCodes.js';
import { stmEffectiveDateSql, stmExcludeRegionalSummarySql } from './utils/stmQueryHelpers.js';

export type ServiceCategoryKey =
  | 'OPD'
  | 'IPD'
  | 'THAI_MED'
  | 'PHYSICAL_THERAPY'
  | 'DIALYSIS'
  | 'DENTAL'
  | 'PPFS'
  | 'OTHER';

export type RightSchemeKey =
  | 'UCS_INCUP'
  | 'UCS_OUTCUP'
  | 'OFC'
  | 'LGO'
  | 'SSS'
  | 'A9_INS'
  | 'FOREIGN_SELF'
  | 'OTHER';

export const SERVICE_CATEGORY_ORDER: ServiceCategoryKey[] = [
  'OPD',
  'IPD',
  'THAI_MED',
  'PHYSICAL_THERAPY',
  'DIALYSIS',
  'DENTAL',
  'PPFS',
  'OTHER',
];

export const RIGHT_SCHEME_ORDER: RightSchemeKey[] = [
  'UCS_INCUP',
  'UCS_OUTCUP',
  'OFC',
  'LGO',
  'SSS',
  'A9_INS',
  'FOREIGN_SELF',
  'OTHER',
];

export const SERVICE_CATEGORY_LABELS: Record<ServiceCategoryKey, { name: string; icon: string; description: string }> = {
  OPD: { name: 'ผู้ป่วยนอกทั่วไป (OPD)', icon: '🩺', description: 'บริการตรวจรักษาผู้ป่วยนอกทั่วไป' },
  IPD: { name: 'ผู้ป่วยใน (IPD)', icon: '🛏️', description: 'บริการผู้ป่วยค้างคืน/นอนโรงพยาบาล' },
  THAI_MED: { name: 'แพทย์แผนไทย', icon: '🌿', description: 'นวด ประคบ สมุนไพร พอกเข่า และเวชกรรมไทย' },
  PHYSICAL_THERAPY: { name: 'กายภาพบำบัด', icon: '🏃', description: 'ฟื้นฟูสมรรถภาพทางกายภาพและเวชกรรมฟื้นฟู' },
  DIALYSIS: { name: 'ฟอกไต / ไตเทียม', icon: '🫘', description: 'ฟอกเลือดด้วยเครื่องไตเทียม HD / CRRT' },
  DENTAL: { name: 'ทันตกรรม', icon: '🦷', description: 'ทันตกรรมป้องกัน บำบัดรักษา และฟื้นฟู' },
  PPFS: { name: 'ส่งเสริมป้องกัน (PPFS)', icon: '🛡️', description: 'ตรวจสุขภาพ ฝากครรภ์ วัคซีน คัดกรองความเสี่ยง' },
  OTHER: { name: 'บริการเฉพาะ / อื่นๆ', icon: '🧩', description: 'บริการกรณีเฉพาะ กองทุนพิเศษ และบริการอื่นๆ' },
};

export const RIGHT_SCHEME_LABELS: Record<RightSchemeKey, { name: string; icon: string; description: string }> = {
  UCS_INCUP: { name: 'บัตรทองใน CUP', icon: '🏥', description: 'สิทธิหลักประกันสุขภาพถ้วนหน้าในเครือข่าย รพ. (รวมงบเหมาจ่ายและบริการส่งเสริม)' },
  UCS_OUTCUP: { name: 'บัตรทองนอก CUP / Walk-in', icon: '🚶', description: 'บัตรทองข้ามเขต / ปฐมภูมิไปที่ไหนก็ได้ / Walk-in / ฉุกเฉิน OPAE' },
  OFC: { name: 'ข้าราชการ (กรมบัญชีกลาง)', icon: '🏛️', description: 'เบิกจ่ายตรงกรมบัญชีกลาง ข้าราชการ/ครอบครัว และระบบไต CHI/CSCD' },
  LGO: { name: 'อปท. (ข้าราชการท้องถิ่น)', icon: '🏢', description: 'องค์กรปกครองส่วนท้องถิ่น เทศบาล อบต. อบจ. เมืองพัทยา และไตเทียม LGO-HD' },
  SSS: { name: 'ประกันสังคม', icon: '🔵', description: 'กองทุนประกันสังคม ม.33, ม.39, ม.40 และไตเทียม SOCD/SSS-HD' },
  A9_INS: { name: 'พรบ. / กองทุนทดแทน', icon: '🚗', description: 'พรบ.คุ้มครองผู้ประสบภัยจากรถ และกองทุนเงินทดแทน' },
  FOREIGN_SELF: { name: 'ต่างด้าว / ชำระเอง', icon: '💵', description: 'แรงงานต่างด้าว ประกันสุขภาพต่างด้าว และชำระเงินเอง' },
  OTHER: { name: 'สิทธิอื่นๆ (ทหารผ่านศึก/คนพิการ/เฉพาะกิจ)', icon: '🏷️', description: 'สิทธิทหารผ่านศึก, ผู้พิการ, ชนกลุ่มน้อย, และสิทธิเฉพาะกิจที่ยังไม่แยกกองทุน' },
};

export interface MetricItem {
  claimedAmount: number;
  claimedCount: number;
  pendingCAmount: number;
  pendingCCount: number;
  reimbursedAmount: number;
  reimbursedCount: number;
  reimbursementRate: number;
}

export interface SubSchemeDetail {
  name: string;
  claimedAmount: number;
  claimedCount: number;
  reimbursedAmount: number;
  reimbursedCount: number;
  pendingCAmount: number;
  pendingCCount: number;
}

export interface RightSchemeSummary extends MetricItem {
  rightKey: RightSchemeKey;
  rightName: string;
  rightIcon: string;
  rightDescription: string;
  subSchemes: SubSchemeDetail[];
}

export interface ServiceCategorySummary extends MetricItem {
  categoryKey: ServiceCategoryKey;
  categoryName: string;
  categoryIcon: string;
  categoryDescription: string;
  smtAllocatedAmount: number;
  smtNetTransferred: number;
  topCCodes: Array<{
    code: string;
    count: number;
    amount: number;
    description: string;
  }>;
}

export interface RightSchemeSummary extends MetricItem {
  rightKey: RightSchemeKey;
  rightName: string;
  rightIcon: string;
  rightDescription: string;
}

export interface SmtBudgetComparison {
  id?: number;
  budgetYear: string;
  fundName: string;
  serviceCategory: ServiceCategoryKey;
  categoryName: string;
  mophId?: string;
  mophDesc?: string;
  allocatedAmount: number;
  netTransferred: number;
  waitAmount: number;
  debtAmount: number;
  stmPaidAmount: number;
  claimedAmount: number;
  claimedCount: number;
  reimbursedAmount: number;
  reimbursedCount: number;
  pendingCAmount: number;
  pendingCCount: number;
  status: 'settled' | 'partial' | 'pending';
  runDate?: string;
  refDocNo?: string;
  batchNo?: string;
}

export interface TopCCodeItem {
  code: string;
  count: number;
  amount: number;
  description: string;
  guide: string;
  category: string;
  affectedServices: string[];
}

export interface ExecutivePipelineMetrics {
  totalHospitalVisits: number;
  hospitalOpdVisits: number;
  hospitalIpdVisits: number;
  totalClaimedCount: number;
  totalClaimedAmount: number;
  submissionRate: number;
  unclaimedCount: number;
  unclaimedRate: number;
  totalReimbursedCount: number;
  totalReimbursedAmount: number;
  reimbursementVisitRate: number;
  reimbursementAmountRate: number;
  totalDeniedCount: number;
  totalDeniedAmount: number;
  denialVisitRate: number;
  denialAmountRate: number;
  pendingTransferAmount: number;
  pendingTransferCount: number;
  pendingTransferRate: number;
  transferredAmount: number;
  transferredCount: number;
  transferredRate: number;
  fdhSubmittedCount?: number;
  repAcceptedCount?: number;
  stmCompensatedCount?: number;
}

export type ErrorIssueType = 'C_CODE' | 'REP_SHEET_ZERO' | 'STM_ZERO';

export type ClinicalDepartmentKey =
  | 'OPD'
  | 'PHARMACY'
  | 'THAI_MED'
  | 'PHYSICAL_THERAPY'
  | 'DENTAL'
  | 'DIALYSIS'
  | 'IPD'
  | 'PPFS'
  | 'OTHER';

export const CLINICAL_DEPARTMENT_KEYS: ClinicalDepartmentKey[] = [
  'OPD',
  'PHARMACY',
  'THAI_MED',
  'PHYSICAL_THERAPY',
  'DENTAL',
  'DIALYSIS',
  'IPD',
  'PPFS',
  'OTHER',
];

export const CLINICAL_DEPARTMENT_LABELS: Record<ClinicalDepartmentKey, {
  name: string;
  icon: string;
  description: string;
  defaultGuideline: string;
}> = {
  OPD: {
    name: 'ห้องตรวจผู้ป่วยนอก (OPD)',
    icon: '🩺',
    description: 'จุดตรวจรักษาผู้ป่วยนอกทั่วไป, เวชระเบียน, และคลินิกเฉพาะทาง',
    defaultGuideline: 'ตรวจสอบการลงรหัสวินิจฉัยหลัก (Primary Diag) ให้มีความจำเพาะ, หลีกเลี่ยงรหัส Z ลำพัง, และยืนยันสิทธิ สปสช. ผ่าน Smart Card/Authen Code ให้ตรงวันรับบริการ',
  },
  PHARMACY: {
    name: 'ห้องยาและคลังยา (Pharmacy)',
    icon: '💊',
    description: 'การสั่งจ่ายยาผู้ป่วยนอก/ใน, ยานอกบัญชี (NED), และยาตามโครงการพิเศษ',
    defaultGuideline: 'ปรับปรุง Master TMT 24 หลักในตาราง drugitems ให้ตรงกับ สปสช. 100%, กำกับแพทย์ให้เลือกข้อบ่งชี้ NED ตามเกณฑ์, และขออนุมัติ Pre-Auth (PA) สำหรับยากลุ่มควบคุมก่อนจ่าย',
  },
  THAI_MED: {
    name: 'แพทย์แผนไทย (Thai Med)',
    icon: '🌿',
    description: 'งานบริการนวด ประคบ อบสมุนไพร พอกเข่า และเวชกรรมไทย',
    defaultGuideline: 'จับคู่ ICD-10 ของโรคให้ตรงกับข้อบ่งใช้ของหัตถการและยาสมุนไพร, ควบคุมความถี่ไม่เกินโควตากองทุน (3 ครั้ง/สัปดาห์), และตรวจสอบใบประกอบวิชาชีพผู้ให้บริการในระบบ',
  },
  PHYSICAL_THERAPY: {
    name: 'กายภาพบำบัด (Physical Therapy)',
    icon: '🏃',
    description: 'งานฟื้นฟูสมรรถภาพทางกายและเวชกรรมฟื้นฟู',
    defaultGuideline: 'กำกับให้มีใบสั่งการรักษาจากแพทย์ก่อนเริ่มรอบกายภาพ, บันทึกการประเมินความพิการ/Barthel Index ตามรอบ Intermediate Care (IMC), และหลีกเลี่ยงการเบิกหัตถการที่ซ้ำซ้อนในแพ็กเกจ',
  },
  DENTAL: {
    name: 'ห้องฟัน / ทันตกรรม (Dental)',
    icon: '🦷',
    description: 'บริการทันตกรรมป้องกัน บำบัดรักษา และศัลยกรรมช่องปาก',
    defaultGuideline: 'ตรวจสอบสิทธิและโควตาปีงบประมาณก่อนทำหัตถการ (ขูดหินปูน/เคลือบหลุมร่องฟัน), ตรวจสอบช่วงอายุผู้ป่วยให้ตรงเกณฑ์ PPFS, และบันทึกหมายเลขซี่ฟัน/ด้านให้ถูกต้อง',
  },
  DIALYSIS: {
    name: 'ฟอกไต / ไตเทียม (Dialysis)',
    icon: '🫘',
    description: 'บริการฟอกเลือดด้วยเครื่องไตเทียม (HD) และการล้างไตผ่านช่องท้อง (PD)',
    defaultGuideline: 'ตรวจสอบและต่ออายุใบรับรองสิทธิฟอกไต (KT/CHI) ล่วงหน้า 30 วัน, ควบคุมความถี่รอบสัปดาห์ตามที่กองทุนอนุมัติ, และส่งเบิกแยกกองทุนให้ตรงสิทธิ (ข้าราชการ/อปท./ประกันสังคม)',
  },
  IPD: {
    name: 'ผู้ป่วยใน (IPD / หอผู้ป่วย)',
    icon: '🛏️',
    description: 'บริการผู้ป่วยนอนพักรักษาในโรงพยาบาลและการสรุปเวชระเบียน',
    defaultGuideline: 'เร่งรัดแพทย์สรุปชาร์ตเวชระเบียนภายใน 7-14 วัน, ตรวจสอบ DRG/RW และ Comorbidity/Complication ให้สมบูรณ์, และบันทึกเหตุผลความจำเป็นกรณีวันนอนเกินเกณฑ์เฉลี่ย (Long Stay)',
  },
  PPFS: {
    name: 'ส่งเสริมสุขภาพและป้องกันโรค (PPFS)',
    icon: '🛡️',
    description: 'งานสร้างเสริมภูมิคุ้มกัน (EPI), ฝากครรภ์ (ANC), และตรวจคัดกรองสุขภาพ',
    defaultGuideline: 'ยืนยันตัวตนออก Authen Code ทุกครั้ง, ตรวจสอบช่วงอายุและประวัติการรับบริการในเขตพื้นที่เพื่อป้องกันการคัดกรองซ้ำซ้อน, และนัดติดตามหญิงตั้งครรภ์ให้ครบ 5 ครั้งตามเกณฑ์',
  },
  OTHER: {
    name: 'บริการเฉพาะ / อื่นๆ (Other)',
    icon: '🧩',
    description: 'บริการกรณีฉุกเฉินวิกฤต (UCEP/AE), บุคคลไร้สถานะ, และงานบริหารจัดการข้อมูล',
    defaultGuideline: 'ตรวจสอบการคัดแยกเกณฑ์ UCEP สีแดงภายใน 72 ชั่วโมงแรก, ตรวจสอบสถานะเลข 13 หลักบุคคลไร้สถานะ, และทบทวนโครงสร้างแฟ้มข้อมูลส่งออกก่อนส่งเข้าระบบ e-Claim',
  },
};

export interface DepartmentHotspotSummary {
  departmentKey: ClinicalDepartmentKey;
  departmentName: string;
  departmentIcon: string;
  description: string;
  totalErrors: number;
  totalErrorAmount: number;
  percentageOfErrors: number;
  percentageOfAmount: number;
  cCodeCount: number;
  cCodeAmount: number;
  repSheetZeroCount: number;
  repSheetZeroAmount: number;
  stmZeroCount: number;
  stmZeroAmount: number;
  topRootCauses: Array<{
    codeOrReason: string;
    description: string;
    count: number;
    amount: number;
    issueType: ErrorIssueType;
    recommendation: string;
  }>;
  actionGuideline: string;
}

export interface ZeroCProblemCaseItem {
  id: string;
  issueType: ErrorIssueType;
  departmentKey: ClinicalDepartmentKey;
  departmentName: string;
  departmentIcon: string;
  vn?: string;
  an?: string;
  hn?: string;
  serviceDate?: string;
  patientName?: string;
  maininscl?: string;
  errorcode?: string;
  amount: number;
  paidAmount: number;
  rootCause: string;
  recommendation: string;
  sourceFilename?: string;
  sheetName?: string;
}

export interface ZeroCAuditResult {
  summary: {
    totalProblematicCases: number;
    totalProblematicAmount: number;
    cCodes: { count: number; amount: number; percentage: number };
    repSheetZero: { count: number; amount: number; percentage: number };
    stmZero: { count: number; amount: number; percentage: number };
  };
  departmentHotspots: DepartmentHotspotSummary[];
  problemCases: ZeroCProblemCaseItem[];
}

export interface ExecutiveMonitorResult {
  period: {
    startDate?: string;
    endDate?: string;
    budgetYear: string;
  };
  summary: {
    totalClaimedAmount: number;
    totalClaimedCount: number;
    totalPendingCAmount: number;
    totalPendingCCount: number;
    totalReimbursedAmount: number;
    totalReimbursedCount: number;
    reimbursementRate: number;
    totalSmtAllocatedAmount: number;
    totalSmtNetTransferred: number;
    totalSmtWaitAmount: number;
    totalSmtDebtAmount: number;
    varianceAmount: number;
  };
  pipeline: ExecutivePipelineMetrics;
  byService: Record<ServiceCategoryKey, ServiceCategorySummary>;
  byRight: Record<RightSchemeKey, RightSchemeSummary>;
  matrix: Record<RightSchemeKey, Record<ServiceCategoryKey, MetricItem>>;
  smtTransfers: SmtBudgetComparison[];
  topCCodes: TopCCodeItem[];
  zeroCAudit: ZeroCAuditResult;
}

/**
 * Classify a service record into one of 8 standardized hospital service categories.
 */
export function classifyServiceCategory(
  patientType?: string | null,
  department?: string | null,
  an?: string | null,
  filename?: string | null,
  rawData?: Record<string, unknown> | string | null,
  codes: Pick<SiteCodes, 'dialysis_deps' | 'physio_deps'> = LEGACY_SITE_CODES_11101,
): ServiceCategoryKey {
  let rawMeta = '';
  let rawObj: any = null;
  if (typeof rawData === 'string') {
    try {
      rawObj = JSON.parse(rawData);
    } catch {
      rawMeta = rawData.slice(0, 200);
    }
  } else if (rawData && typeof rawData === 'object') {
    rawObj = rawData;
  }

  if (rawObj && typeof rawObj === 'object') {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(rawObj)) {
      if (v === null || v === undefined) continue;
      const keyUpper = k.toUpperCase().trim();
      const valStr = String(v).trim();

      // If it's a standard e-Claim column header where '-' or '0' means absent
      if (['DENT', 'OTHERS', 'AE', 'INST', 'IP', 'DMIS', 'DRUG', 'FS'].includes(keyUpper)) {
        if (!valStr || valStr === '-' || valStr === '0' || valStr === '0.00') {
          continue; // Skip this header completely so regex won't match 'dent' or 'others'
        }
        if (keyUpper === 'DENT') {
          parts.push('ทันตกรรม dental');
        } else if (keyUpper === 'OTHERS') {
          parts.push('บริการอื่นๆ');
        } else {
          parts.push(`${k} ${valStr}`);
        }
        continue;
      }

      // Special check for DMISHD or HD
      if (['DMISHD', 'HD'].includes(keyUpper)) {
        if (valStr && valStr !== '-' && valStr !== '0' && valStr !== '0.00') {
          parts.push('ฟอกไต dialysis');
        }
        continue;
      }

      // For all other fields (clinical columns, Thai headers, Diag, Proc, Projcode, etc.)
      parts.push(`${k} ${valStr}`);
    }
    rawMeta = parts.join(' ');
  }

  const combinedText = `${patientType || ''} ${department || ''} ${filename || ''} ${rawMeta}`.toLowerCase();

  // 1. Dialysis / Hemodialysis
  if (
    combinedText.includes('ไตเทียม') ||
    combinedText.includes('ฟอกเลือด') ||
    combinedText.includes('ฟอกไต') ||
    combinedText.includes('ล้างไต') ||
    combinedText.includes('hemodialysis') ||
    combinedText.includes('dialysis') ||
    combinedText.includes('chihd') ||
    combinedText.includes('lgo-hd') ||
    combinedText.includes('ca_hd') ||
    combinedText.includes('dmishd') ||
    combinedText.includes('dckd') ||
    combinedText.includes('uuc2') ||
    combinedText.includes('uuc-2') ||
    combinedText.includes('39.95') ||
    combinedText.includes('3995') ||
    combinedText.includes('z49') ||
    combinedText.includes('n185') ||
    combinedText.includes('n18.5') ||
    combinedText.includes('ไตวาย') ||
    codes.dialysis_deps.includes(String(department || ''))
  ) {
    return 'DIALYSIS';
  }

  // 2. Thai Traditional Medicine
  if (
    combinedText.includes('แผนไทย') ||
    combinedText.includes('แพทย์แผนไทย') ||
    combinedText.includes('ttm') ||
    combinedText.includes('สมุนไพร') ||
    combinedText.includes('พอกเข่า') ||
    combinedText.includes('นวดประคบ') ||
    combinedText.includes('872-78') ||
    combinedText.includes('873-78') ||
    combinedText.includes('874-78')
  ) {
    return 'THAI_MED';
  }

  // 3. Physical Therapy / Rehabilitation
  if (
    combinedText.includes('กายภาพ') ||
    combinedText.includes('เวชกรรมฟื้นฟู') ||
    combinedText.includes('rehab') ||
    combinedText.includes('ฟื้นฟูสมรรถภาพ') ||
    combinedText.includes('physical therapy') ||
    combinedText.includes('physiotherapy') ||
    /\b(pt_rehab|physio)\b/i.test(combinedText) ||
    combinedText.includes('z50') ||
    combinedText.includes('หมวด 14') ||
    codes.physio_deps.includes(String(department || ''))
  ) {
    return 'PHYSICAL_THERAPY';
  }

  // 4. Dental
  if (
    combinedText.includes('ทันตกรรม') ||
    combinedText.includes('ทันต') ||
    combinedText.includes('dental') ||
    /\bdent\b/i.test(combinedText) ||
    combinedText.includes('ขูดหินปูน') ||
    combinedText.includes('อุดฟัน') ||
    combinedText.includes('ถอนฟัน') ||
    combinedText.includes('เคลือบฟลูออไรด์')
  ) {
    return 'DENTAL';
  }

  // 5. PPFS / Health Promotion & Prevention
  if (
    combinedText.includes('ppfs') ||
    combinedText.includes('สร้างเสริมสุขภาพ') ||
    combinedText.includes('ป้องกันโรค') ||
    combinedText.includes('ส่งเสริมป้องกัน') ||
    combinedText.includes('anc') ||
    combinedText.includes('ฝากครรภ์') ||
    combinedText.includes('คุมกำเนิด') ||
    combinedText.includes('ตรวจคัดกรอง') ||
    combinedText.includes('คัดกรอง') ||
    combinedText.includes('วัคซีน') ||
    combinedText.includes('ktb') ||
    combinedText.includes('ppa') ||
    combinedText.includes('ppb') ||
    combinedText.includes('ppc')
  ) {
    return 'PPFS';
  }

  // 6. IPD / OPD Classification based on explicit indicators
  const fileText = String(filename || '').toUpperCase();
  const rawText = rawMeta.toUpperCase();

  const isExplicitOp = (
    /(?:^|[_\s.-])OP(?:UCS|LGO|BKK|CS)?(?=[\d_\s.-]|$)/i.test(fileText) ||
    fileText.includes('OPUCS') || fileText.includes('OPLGO') || fileText.includes('OPBKK') || fileText.includes('OPCS') ||
    fileText.includes(' 1 OP') || fileText.includes(' 2 OP') || fileText.includes('(ข้อมูลปกติ) OP') ||
    department === 'OP' || department === 'OPD' ||
    (patientType && (patientType.toUpperCase().includes('OP') || patientType.includes('นอก'))) ||
    rawText.includes('พึงรับ OP')
  );

  const isExplicitIp = (
    /(?:^|[_\s.-])IP(?:UCS|LGO|BKK|CS)?(?=[\d_\s.-]|$)/i.test(fileText) ||
    fileText.includes('IPUCS') || fileText.includes('IPLGO') || fileText.includes('IPBKK') || fileText.includes('IPCS') ||
    fileText.includes('FOCD') || fileText.includes('_IP_') || fileText.includes(' IP ') || fileText.includes(' IP_') || fileText.includes('_IP.') ||
    department === 'IPD' || (patientType && (patientType.toUpperCase().includes('IP') || patientType.includes('ใน')))
  );

  // If explicit OP and not explicit IP, it is definitely OPD
  if (isExplicitOp && !isExplicitIp) {
    return 'OPD';
  }

  // Real AN check: AN is typically a 9-digit year-based admission number (e.g. 67xxxxxxx, 68xxxxxxx, 69xxxxxxx)
  // whereas NHSO TRAN_ID is 57xxxxxxx, 58xxxxxxx, etc.
  const cleanAn = String(an || '').trim();
  const isLikelyTranId = /^5\d{8}$/.test(cleanAn);
  const hasValidAn = cleanAn !== '' && cleanAn !== '0' && !isLikelyTranId;

  if (isExplicitIp || (hasValidAn && !isExplicitOp) || (department === 'IP' && !isExplicitOp)) {
    return 'IPD';
  }

  // 7. OPD:
  if (
    department === 'OP' ||
    department === 'OPD' ||
    (patientType && (patientType.toUpperCase().includes('OP') || patientType.includes('นอก'))) ||
    isExplicitOp
  ) {
    return 'OPD';
  }

  return 'OTHER';
}

/**
 * Classify a service record into one of 8 standardized coverage rights / funds.
 */
export function classifyRightScheme(
  maininscl?: string | null,
  subinscl?: string | null,
  filename?: string | null,
  rawData?: Record<string, unknown> | string | null
): RightSchemeKey {
  const main = String(maininscl || '').trim().toUpperCase();
  const sub = String(subinscl || '').trim().toUpperCase();
  const fileStr = String(filename || '').trim().toUpperCase();

  // Extract specific textual metadata fields only (prevent column header false positives like "กองทุน IP พรบ.")
  let rawMeta = '';
  if (typeof rawData === 'string') {
    try {
      const obj = JSON.parse(rawData);
      rawMeta = [
        obj.pttype,
        obj.pttype_name,
        obj.maininscl,
        obj.subinscl,
        obj.fund,
        obj.projectcode,
        obj.note,
        obj.description,
        obj['ชดเชยจาก'],
        obj['สิทธิ'],
        obj['สิทธิการรักษา'],
      ].filter(Boolean).join(' ');
    } catch {
      rawMeta = rawData.slice(0, 200);
    }
  } else if (rawData && typeof rawData === 'object') {
    const obj = rawData as Record<string, unknown>;
    rawMeta = [
      obj.pttype,
      obj.pttype_name,
      obj.maininscl,
      obj.subinscl,
      obj.fund,
      obj.projectcode,
      obj.note,
      obj.description,
      obj['ชดเชยจาก'],
      obj['สิทธิ'],
      obj['สิทธิการรักษา'],
    ].filter(Boolean).join(' ');
  }

  const metaText = `${main} ${sub} ${fileStr} ${rawMeta}`.toUpperCase();

  // 1. PRIMARY CHECK: Explicit main insurance scheme of the patient (maininscl)
  // If the patient's record specifies their insurance right, that MUST take precedence over batch/file name!
  if (main === 'SSS' || main === 'SS' || main === 'SOCD') {
    return 'SSS';
  }
  if (main === 'LGO' || main === 'BKK' || main === 'PTY') {
    return 'LGO';
  }
  if (main === 'OFC' || main === 'CS' || main === 'CSMBS' || main === 'CSCD') {
    return 'OFC';
  }
  if (main === 'INS' || main === 'A9' || main === 'ACT') {
    return 'A9_INS';
  }
  if (main === 'NRD' || main === 'A1' || main === 'CSH' || main === 'SELF' || main === 'FRG') {
    return 'FOREIGN_SELF';
  }
  if (
    main === 'UCS' ||
    main === 'WEL' ||
    main === 'UC' ||
    main === 'PUC' ||
    main === 'UP' ||
    main === 'HD' ||
    main.startsWith('HC') ||
    main.startsWith('IP') ||
    main.startsWith('AE') ||
    main.startsWith('DM') ||
    main === 'ANC'
  ) {
    if (
      sub === '91' ||
      sub === '92' ||
      sub === '93' ||
      sub === '94' ||
      sub === '95' ||
      sub === '96' ||
      sub.includes('OUT') ||
      sub.includes('AE') ||
      sub.includes('WALKIN') ||
      sub.includes('ANYWHERE') ||
      metaText.includes('นอกCUP') ||
      metaText.includes('นอกเขต') ||
      metaText.includes('ข้ามเขต') ||
      metaText.includes('ปฐมภูมิไปที่ไหนก็ได้') ||
      metaText.includes('WALKIN')
    ) {
      return 'UCS_OUTCUP';
    }
    return 'UCS_INCUP';
  }

  // 2. SECONDARY CHECK: Filename and contextual text (for files where maininscl is empty, null, or generic)
  // OFC (Civil Servant / Comptroller General / ข้าราชการเบิกตรง)
  // รวมถึงระบบไต CHI / COCD / FOCD / CSCD / CHIHD / CORTBIL ของกรมบัญชีกลาง
  // และไฟล์ Statement CSCD ข้าราชการต้นสังกัด เช่น STM_<รหัส รพ.>_OP20... หรือ STM_<รหัส รพ.>_IP20... (ที่ไม่มีคำว่า UCS หรือ LGO)
  const isCscdStatement =
    /STM_\d{5}_(OP|IP)\d{6}/i.test(fileStr) &&
    !fileStr.includes('UCS') &&
    !fileStr.includes('LGO');

  if (
    fileStr.includes('COCD') ||
    fileStr.includes('FOCD') ||
    fileStr.includes('CHIHD') ||
    fileStr.includes('CHI_') ||
    fileStr.includes('CSCD') ||
    fileStr.includes('CORTBIL') ||
    fileStr.includes('OPCS') ||
    fileStr.includes('IPCS') ||
    fileStr.includes('CSMBS') ||
    fileStr.includes('OPBKK') ||
    fileStr.includes('IPBKK') ||
    isCscdStatement ||
    metaText.includes('เบิกจ่ายตรง') ||
    metaText.includes('ข้าราชการ')
  ) {
    return 'OFC';
  }

  // LGO (Local Government Organization / อปท.)
  // รวมถึง LGO-HD (ไตเทียม อปท.)
  if (
    fileStr.includes('LGO') ||
    fileStr.includes('IPLGO') ||
    fileStr.includes('OPLGO') ||
    metaText.includes('อปท') ||
    metaText.includes('ท้องถิ่น')
  ) {
    return 'LGO';
  }

  // SSS (Social Security Scheme / ประกันสังคม)
  // รวมถึง SOCD / SSS-HD (ไตเทียม ประกันสังคม)
  if (
    fileStr.includes('SOCD') ||
    fileStr.includes('SSS') ||
    metaText.includes('ประกันสังคม')
  ) {
    return 'SSS';
  }

  // A9 / INS (Car Accident Protection ACT / Compensation Fund)
  // ตรวจเฉพาะรหัสสิทธิหรือชื่อไฟล์หรือ metadata ที่เจาะจง พรบ.
  if (
    fileStr.includes('A9') ||
    metaText.includes('คุ้มครองผู้ประสบภัย') ||
    metaText.includes('กองทุนเงินทดแทน') ||
    metaText.includes('พรบ.') ||
    metaText.includes('พ.ร.บ.') ||
    metaText.includes(' พรบ ') ||
    main.includes('พรบ')
  ) {
    return 'A9_INS';
  }

  // Foreign / Self Pay (ต่างด้าว / ชำระเอง)
  if (
    metaText.includes('ต่างด้าว') ||
    metaText.includes('จ่ายเอง') ||
    metaText.includes('ชำระเอง') ||
    metaText.includes('เงินสด')
  ) {
    return 'FOREIGN_SELF';
  }

  // UCS (Universal Coverage Scheme / บัตรทอง สปสช.)
  const isUcs =
    fileStr.includes('ECLAIM') ||
    fileStr.includes('E-CLAIM') ||
    fileStr.includes('UCS') ||
    fileStr.includes('UC') ||
    fileStr.includes('NHSO') ||
    fileStr.includes('DCKD') ||
    fileStr.includes('OPUCS') ||
    fileStr.includes('IPUCS') ||
    fileStr.includes('R08') ||
    metaText.includes('บัตรทอง') ||
    metaText.includes('หลักประกัน') ||
    metaText.includes('สปสช') ||
    metaText.includes('NHSO');

  if (isUcs) {
    if (
      sub === '91' ||
      sub === '92' ||
      sub === '93' ||
      sub === '94' ||
      sub === '95' ||
      sub === '96' ||
      sub.includes('OUT') ||
      sub.includes('AE') ||
      sub.includes('WALKIN') ||
      sub.includes('ANYWHERE') ||
      fileStr.includes('OUTCUP') ||
      fileStr.includes('OUT_CUP') ||
      metaText.includes('นอกCUP') ||
      metaText.includes('นอกเขต') ||
      metaText.includes('ข้ามเขต') ||
      metaText.includes('ปฐมภูมิไปที่ไหนก็ได้') ||
      metaText.includes('WALKIN')
    ) {
      return 'UCS_OUTCUP';
    }
    return 'UCS_INCUP';
  }

  return 'OTHER';
}

/**
 * Determine if an error code represents a pending C-code, Deny, or rejection.
 */
export function isCCode(errorCode?: string | null): boolean {
  if (!errorCode) return false;
  const codes = String(errorCode).split(/[,|;/\s]+/).map(c => c.trim().toUpperCase());
  return codes.some(c =>
    c.startsWith('C') ||
    c.startsWith('D') ||
    c.includes('DENY') ||
    c.includes('REJECT') ||
    c.includes('ERROR') ||
    c === '399-1'
  );
}

/**
 * Map an SMT e-Budget fund name or description to a standard Service Category.
 */
export function mapSmtFundToServiceCategory(
  fundName?: string | null,
  efundDesc?: string | null,
  mophDesc?: string | null
): ServiceCategoryKey {
  const text = `${fundName || ''} ${efundDesc || ''} ${mophDesc || ''}`.toLowerCase();
  if (text.includes('ไต') || text.includes('ฟอกเลือด')) return 'DIALYSIS';
  if (text.includes('แผนไทย') || text.includes('แพทย์แผนไทย') || text.includes('สมุนไพร')) return 'THAI_MED';
  if (text.includes('กายภาพ') || text.includes('ฟื้นฟูสมรรถภาพ')) return 'PHYSICAL_THERAPY';
  if (text.includes('ทันต')) return 'DENTAL';
  if (text.includes('สร้างเสริม') || text.includes('ป้องกัน') || text.includes('pp')) return 'PPFS';
  if (text.includes('ผู้ป่วยใน') || text.includes('ip')) return 'IPD';
  if (text.includes('ผู้ป่วยนอก') || text.includes('op') || text.includes('เหมาจ่ายรายหัว')) return 'OPD';
  return 'OTHER';
}

function emptyMetricItem(): MetricItem {
  return {
    claimedAmount: 0,
    claimedCount: 0,
    pendingCAmount: 0,
    pendingCCount: 0,
    reimbursedAmount: 0,
    reimbursedCount: 0,
    reimbursementRate: 0,
  };
}

const SUB_SCHEME_FRIENDLY_NAMES: Record<string, string> = {
  VET: 'VET (ทหารผ่านศึก)',
  DIS: 'DIS (คนพิการ)',
  FRG: 'FRG (แรงงานต่างด้าว)',
  NRD: 'NRD (บุคคลที่ไม่มีสถานะทางทะเบียน / ชนกลุ่มน้อย)',
  CSH: 'CSH (ชำระเงินเอง / เงินสด)',
  UCS: 'UCS (สิทธิหลักประกันสุขภาพถ้วนหน้า)',
  WEL: 'WEL (สิทธิสวัสดิการผู้มีรายได้น้อย/ชุมชน)',
  PUC: 'PUC (สิทธิหลักประกันสุขภาพถ้วนหน้า)',
  UP: 'UP (สิทธิบัตรทอง)',
  OFC: 'OFC (ข้าราชการ กรมบัญชีกลาง)',
  CSMBS: 'CSMBS (สิทธิสวัสดิการรักษาพยาบาลข้าราชการ)',
  LGO: 'LGO (ข้าราชการท้องถิ่น อปท.)',
  SSS: 'SSS (ประกันสังคม)',
  ACT: 'ACT (พ.ร.บ. คุ้มครองผู้ประสบภัยจากรถ)',
  A9: 'A9 (กองทุนเงินทดแทน)',
  '71': '71 (เด็กอายุ 0-12 ปีบริบูรณ์)',
  '72': '72 (ผู้สูงอายุเกิน 60 ปีบริบูรณ์)',
  '73': '73 (คนพิการ)',
  '74': '74 (ผู้มีรายได้น้อย)',
  '75': '75 (ผู้นำชุมชน/อสม.)',
  '76': '76 (ทหารผ่านศึก)',
  '77': '77 (พระภิกษุ/สามเณร/ผู้นำศาสนา)',
  '82': '82 (นักเรียน/เยาวชน)',
  '88': '88 (ประชาชนทั่วไปใน CUP)',
  '89': '89 (บริการปฐมภูมิ/ทั่วไป)',
  '90': '90 (บุคคลที่มีปัญหาสถานะ/สิทธิ)',
  '91': '91 (ผู้มีสิทธิสวัสดิการข้ามเขต)',
  '92': '92 (บริการกรณีอุบัติเหตุฉุกเฉิน)',
  '93': '93 (บริการกรณีเหตุสมควร/จำเป็น)',
  '94': '94 (ผู้ประสบอุบัติเหตุ/ฉุกเฉิน)',
  '95': '95 (บริการพิเศษ/ส่งต่อ)',
  '96': '96 (ส่งต่อเฉพาะด้าน/ระดับตติยภูมิ)',
  O1: 'O1 (ข้าราชการ/ลูกจ้างประจำ)',
  O2: 'O2 (บุคคลในครอบครัวข้าราชการ)',
  O3: 'O3 (ข้าราชการบำนาญ)',
  O4: 'O4 (ครอบครัวข้าราชการบำนาญ)',
  L1: 'L1 (ข้าราชการ อปท.)',
  L2: 'L2 (ครอบครัว อปท.)',
  S1: 'S1 (ผู้ประกันตน ม.33)',
  S2: 'S2 (ผู้ประกันตน ม.39)',
  S3: 'S3 (ผู้ประกันตน ม.40)',
  CSCD: 'CSCD (ข้าราชการเบิกต้นสังกัด)',
  ANC: 'ANC (ฝากครรภ์และส่งเสริมสุขภาพ)',
};

/**
 * Extract an informative sub-scheme name from statement/REP row metadata.
 */
export function extractSubSchemeName(row: any): string {
  const sub = String(row.subinscl || '').trim();
  const main = String(row.maininscl || '').trim();
  const file = String(row.filename || '').trim();

  let raw = '';
  if (sub && sub !== '-' && sub !== '0' && sub !== 'NULL') {
    raw = sub;
  } else if (main && main !== '-' && main !== '0' && main !== 'NULL') {
    raw = main;
  } else if (file) {
    const base = file.replace(/\.[^.]+$/, '').toUpperCase();
    if (base.includes('DCKD')) return 'DCKD (ฟอกไต สปสช.)';
    if (base.includes('COCD') || base.includes('CHIHD') || base.includes('CHI_')) return 'CHI/COCD (ฟอกไต ข้าราชการ)';
    if (base.includes('FOCD')) return 'FOCD (ฟอกไต กรมบัญชีกลาง)';
    if (base.includes('CORTBIL')) return 'CORTBIL (เบิกตรง กรมบัญชีกลาง)';
    if (base.includes('LGO-HD') || base.includes('LGO_HD')) return 'LGO-HD (ฟอกไต อปท.)';
    if (base.includes('SOCD') || base.includes('SSS-HD')) return 'SOCD (ฟอกไต ประกันสังคม)';
    if (base.includes('OPUCS') || base.includes('IPUCS')) return 'e-Claim UCS (สปสช.)';
    if (base.includes('OPLGO') || base.includes('IPLGO')) return 'e-Claim LGO (อปท.)';
    if (base.includes('ECLAIM')) return 'e-Claim (สปสช.)';
    if (
      base.includes('CSCD') ||
      /^STM_\d{5}_(OP|IP)/i.test(base) ||
      /STM_\d{5}_(OP|IP)\d{6}/i.test(base)
    ) {
      return 'CSCD (ข้าราชการเบิกต้นสังกัด)';
    }
    return 'ไม่ระบุรหัสย่อย';
  } else {
    return 'ไม่ระบุรหัสย่อย';
  }

  const upper = raw.toUpperCase();
  if (SUB_SCHEME_FRIENDLY_NAMES[upper]) {
    return SUB_SCHEME_FRIENDLY_NAMES[upper];
  }
  if (upper.startsWith('HC')) return `HC (บริการปฐมภูมิ: ${upper})`;
  if (upper.startsWith('IP')) return `IP (บริการผู้ป่วยใน: ${upper})`;
  if (upper.startsWith('AE')) return `AE (อุบัติเหตุฉุกเฉิน: ${upper})`;
  if (upper.startsWith('DM')) return `DMIS (โรคเรื้อรัง: ${upper})`;

  return raw;
}

/**
 * Classify a problem case into a specific clinical department or service point.
 */
export function classifyClinicalDepartment(
  sKey: ServiceCategoryKey,
  patientType?: string | null,
  an?: string | null,
  vn?: string | null,
  errorCode?: string | null,
  rawData?: Record<string, unknown> | string | null,
  isDental?: boolean,
  isThaiMed?: boolean,
  isDialysis?: boolean
): ClinicalDepartmentKey {
  const codeStr = String(errorCode || '').toUpperCase();
  let rawText = '';
  if (typeof rawData === 'string') {
    rawText = rawData.toLowerCase();
  } else if (rawData && typeof rawData === 'object') {
    rawText = JSON.stringify(rawData).toLowerCase();
  }

  // 1. DENTAL
  if (isDental || sKey === 'DENTAL' || rawText.includes('dental') || rawText.includes('ทันตกรรม') || rawText.includes('ฟัน')) {
    return 'DENTAL';
  }

  // 2. THAI_MED
  if (isThaiMed || sKey === 'THAI_MED' || rawText.includes('แผนไทย') || rawText.includes('สมุนไพร') || rawText.includes('นวด') || rawText.includes('ประคบ')) {
    return 'THAI_MED';
  }

  // 3. DIALYSIS / ไตเทียม (Check Dialysis before Physical Therapy and OPD)
  if (
    isDialysis ||
    sKey === 'DIALYSIS' ||
    rawText.includes('ไตเทียม') ||
    rawText.includes('ฟอกเลือด') ||
    rawText.includes('ฟอกไต') ||
    rawText.includes('ล้างไต') ||
    rawText.includes('uuc2') ||
    rawText.includes('uuc-2') ||
    rawText.includes('chihd') ||
    rawText.includes('dmishd') ||
    rawText.includes('dckd') ||
    rawText.includes('n185') ||
    rawText.includes('n18.5') ||
    rawText.includes('z49') ||
    rawText.includes('39.95') ||
    rawText.includes('3995') ||
    codeStr.includes('CHI') ||
    codeStr.includes('KT') ||
    codeStr.includes('UUC2')
  ) {
    return 'DIALYSIS';
  }

  // 4. PHYSICAL_THERAPY
  if (
    sKey === 'PHYSICAL_THERAPY' ||
    rawText.includes('กายภาพ') ||
    rawText.includes('physio') ||
    rawText.includes('physical therapy') ||
    rawText.includes('เวชกรรมฟื้นฟู') ||
    rawText.includes('ฟื้นฟูสมรรถภาพ')
  ) {
    return 'PHYSICAL_THERAPY';
  }

  // 5. PHARMACY: Check drug error codes or text
  const isDrugCode = [
    '399-1', '301', '302', '303', '304', '305', '306', '307', '308', '309',
    'C30', 'C31', 'C03', 'C11', 'C22', 'D01', 'D02', 'D03', 'D04'
  ].some(c => codeStr.includes(c));
  const isDrugText = rawText.includes(' ned') || rawText.includes('tmt') || rawText.includes('คลังยา') || rawText.includes('ห้องยา') || rawText.includes('เภสัช') || rawText.includes('hc_drug') || rawText.includes('ae_drug') || rawText.includes('dmis_drug');
  if (isDrugCode || isDrugText) {
    return 'PHARMACY';
  }

  // 6. IPD
  const hasAn = Boolean(an && String(an).trim() !== '' && String(an).trim() !== '0');
  if (sKey === 'IPD' || patientType === 'IP' || hasAn || rawText.includes('ผู้ป่วยใน') || rawText.includes('ward') || codeStr.includes('DRG') || codeStr.includes('RW')) {
    return 'IPD';
  }

  // 7. PPFS
  if (sKey === 'PPFS' || rawText.includes('ppfs') || rawText.includes('anc') || rawText.includes('สร้างเสริม') || rawText.includes('วัคซีน') || rawText.includes('คัดกรอง')) {
    return 'PPFS';
  }

  // 8. OPD
  if (sKey === 'OPD' || patientType === 'OP' || vn) {
    return 'OPD';
  }

  return 'OTHER';
}

/**
 * Resolve root cause explanation and actionable recommendation for a problem case.
 */
export function resolveProblemRootCauseAndGuide(
  code: string,
  issueType: ErrorIssueType,
  deptKey: ClinicalDepartmentKey,
  errorCatalog: Record<string, any>
): { description: string; recommendation: string } {
  const cleanCode = code.trim().toUpperCase().replace(/^C(?=\d+(?:-\d+)?$)/, '');
  const catEntry = errorCatalog[cleanCode] || errorCatalog[code];

  if (issueType === 'REP_SHEET_ZERO') {
    return {
      description: catEntry?.description || 'ข้อมูลถูกปฏิเสธตั้งแต่ชั้นโครงสร้างแฟ้ม REP (Sheet 0) ไม่ผ่านการตรวจรับข้อมูลเข้าสู่ระบบ',
      recommendation: catEntry?.guide || 'ตรวจสอบความถูกต้องของโครงสร้าง 16 แฟ้ม, เลขบัตรประชาชน, รหัสหน่วยบริการ และข้อมูลพื้นฐานของผู้รับบริการ',
    };
  }

  if (issueType === 'STM_ZERO') {
    if (deptKey === 'DIALYSIS') {
      return {
        description: catEntry?.description || 'สเตทเมนต์ชดเชย 0 บาท (เคสฟอกไต / UUC2 กองทุนไม่ชดเชยหรือถูกตัดจ่ายในรอบนี้)',
        recommendation: catEntry?.guide || 'ตรวจสอบสิทธิฟอกไต (KT/CHI/UUC2), ความถี่รอบสัปดาห์, วันหมดอายุใบรับรอง และตรวจสอบว่าเงินชดเชยแยกจ่ายผ่านกองทุนไตเทียมเฉพาะหรือถูกปฏิเสธจ่าย',
      };
    }
    return {
      description: catEntry?.description || 'สเตทเมนต์ชดเชย 0 บาท / กองทุนตัดจ่าย (ไม่ผ่านเกณฑ์การตรวจสอบย้อนหลังหรือเงื่อนไขชดเชย)',
      recommendation: catEntry?.guide || 'ตรวจสอบบันทึกบริการต้นทางใน HOSxP, ยืนยันสิทธิกับกองทุน และพิจารณาปรับปรุงข้อมูลเพื่อขออุทธรณ์การเบิกจ่าย',
    };
  }

  if (catEntry) {
    return {
      description: catEntry.description,
      recommendation: catEntry.guide || CLINICAL_DEPARTMENT_LABELS[deptKey].defaultGuideline,
    };
  }

  // Department-specific fallbacks
  switch (deptKey) {
    case 'PHARMACY':
      return {
        description: 'ข้อผิดพลาดเกี่ยวกับรายการยา (รหัส TMT ไม่แมป / ยานอกบัญชี NED ขาดข้อบ่งชี้ / จ่ายเกินเกณฑ์ชดเชย)',
        recommendation: 'ตรวจสอบรหัสยา 24 หลักในฐาน drugitems, ระบุข้อบ่งชี้การใช้ยา NED ให้ชัดเจนใน HOSxP และแนบเอกสารขออนุมัติ PA',
      };
    case 'THAI_MED':
      return {
        description: 'ข้อผิดพลาดแพทย์แผนไทย (รหัสโรค ICD-10 ไม่สัมพันธ์กับหัตถการ / นวดประคบเกินโควตา / ขาดใบประกอบวิชาชีพ)',
        recommendation: 'ตรวจสอบจับคู่ ICD-10 กับ ICD-10-TM ในระบบบันทึกงานแพทย์แผนไทย และควบคุมความถี่ไม่เกิน 3 ครั้ง/สัปดาห์',
      };
    case 'DENTAL':
      return {
        description: 'ข้อผิดพลาดทันตกรรม (ทำหัตถการซ้ำซ้อนเกินโควตาต่อปี / ผิดช่วงอายุเกณฑ์ PPFS / รหัสซี่ฟันไม่ตรง)',
        recommendation: 'ตรวจสอบประวัติทันตกรรมย้อนหลังในฐาน สปสช. ก่อนให้บริการ และตรวจสอบเกณฑ์ช่วงอายุของผู้รับบริการ',
      };
    case 'PHYSICAL_THERAPY':
      return {
        description: 'ข้อผิดพลาดกายภาพบำบัด (รหัสหัตถการไม่สัมพันธ์กับโรค / ขาดใบสั่งการรักษาจากแพทย์ / เบิกซ้ำซ้อนในแพ็กเกจ)',
        recommendation: 'ตรวจสอบให้มีใบส่งตัว/ใบสั่งตรวจจากแพทย์ และประเมิน Barthel Index ตามรอบการฟื้นฟู Intermediate Care',
      };
    case 'DIALYSIS':
      return {
        description: 'ข้อผิดพลาดฟอกไต (ขาดรหัสรับรองสิทธิ KT/CHI / ใบรับรองหมดอายุ / เบิกซ้ำซ้อนรอบสัปดาห์)',
        recommendation: 'ตรวจสอบและต่ออายุใบรับรองสิทธิฟอกไตล่วงหน้า 30 วัน และแยกส่งตามกองทุนให้ตรงสิทธิผู้ป่วย',
      };
    case 'IPD':
      return {
        description: 'ข้อผิดพลาดผู้ป่วยใน (สรุปชาร์ตเกินกำหนด / วันนอนเกินเกณฑ์ / DRG-RW ต่ำกว่าเกณฑ์ชดเชย)',
        recommendation: 'ตรวจสอบชาร์ตเวชระเบียนร่วมกับแพทย์ผู้รักษา เร่งรัดการสรุปชาร์ตภายใน 14 วัน และระบุ Comorbidity/Complication ให้ครบ',
      };
    case 'PPFS':
      return {
        description: 'ข้อผิดพลาดส่งเสริมป้องกัน (ตรวจซ้ำซ้อน / ขาด Authen Code / ไม่ตรงช่วงอายุตามเกณฑ์ สปสช.)',
        recommendation: 'ยืนยันตัวตนออก Authen Code ทุกเคส และตรวจสอบประวัติรับบริการในเขตสุขภาพก่อนให้บริการซ้ำ',
      };
    case 'OPD':
      return {
        description: 'ข้อผิดพลาดผู้ป่วยนอก (ขาด Primary Diagnosis / ใช้รหัส Z ผิดเงื่อนไข / สิทธิไม่ตรงกับฐาน สปสช.)',
        recommendation: 'ลงรหัสวินิจฉัยหลักที่มีความจำเพาะ หลีกเลี่ยงรหัส Z ลำพัง และตรวจสอบสิทธิผ่าน Smart Card ทุกครั้ง',
      };
    default:
      return {
        description: 'รหัสปฏิเสธการจ่ายหรือเงื่อนไขการส่งเบิก (C-Code)',
        recommendation: 'ตรวจสอบเวชระเบียนและเอกสารประกอบการส่งเบิก ปรับปรุงข้อมูลให้ถูกต้องตามเงื่อนไขของกองทุน',
      };
  }
}

/**
 * Query total hospital patient visits (OPD visits and IPD admissions) from HOSxP.
 */
export async function getHospitalVisits(
  hosConn: any,
  params: {
    startDate?: string;
    endDate?: string;
    budgetYear?: string;
    serviceCategory?: string;
    rightScheme?: string;
  }
): Promise<{ total: number; opd: number; ipd: number }> {
  // Determine date bounds
  let sDate = params.startDate;
  let eDate = params.endDate;
  if (!sDate || !eDate) {
    if (params.budgetYear) {
      const by = parseInt(params.budgetYear, 10);
      if (!isNaN(by) && by > 2500) {
        sDate = `${by - 543 - 1}-10-01`;
        eDate = `${by - 543}-09-30`;
      }
    }
  }

  let ovstWhere = 'WHERE 1=1';
  let iptWhere = 'WHERE 1=1';
  const ovstParams: any[] = [];
  const iptParams: any[] = [];

  if (sDate && eDate) {
    ovstWhere += ' AND o.vstdate >= ? AND o.vstdate <= ?';
    ovstParams.push(sDate, eDate);
    iptWhere += ' AND i.regdate >= ? AND i.regdate <= ?';
    iptParams.push(sDate, eDate);
  }

  let countOpd = true;
  let countIpd = true;
  let joinPttype = false;

  // Right Scheme mapping
  if (params.rightScheme && params.rightScheme !== 'ALL') {
    joinPttype = true;
    let hipCodes: string[] = [];
    if (params.rightScheme === 'OFC') hipCodes = ['OFC', 'CS'];
    else if (params.rightScheme === 'LGO') hipCodes = ['LGO'];
    else if (params.rightScheme === 'SSS') hipCodes = ['SSS', 'SSI'];
    else if (params.rightScheme === 'UCS_INCUP' || params.rightScheme === 'UCS_OUTCUP') hipCodes = ['UCS', 'WEL', 'UP', 'PUC'];
    else if (params.rightScheme === 'A9_INS') hipCodes = ['ACT', 'A9', 'INS'];
    else if (params.rightScheme === 'FOREIGN_SELF') hipCodes = ['FRG', 'CSH', 'NRD', 'DIS'];

    if (hipCodes.length > 0) {
      ovstWhere += ` AND p.hipdata_code IN (${hipCodes.map(() => '?').join(',')})`;
      ovstParams.push(...hipCodes);
      iptWhere += ` AND p.hipdata_code IN (${hipCodes.map(() => '?').join(',')})`;
      iptParams.push(...hipCodes);
    }
  }

  // Service Category mapping
  if (params.serviceCategory && params.serviceCategory !== 'ALL') {
    const siteCodes = ['IPD', 'OPD'].includes(params.serviceCategory) ? LEGACY_SITE_CODES_11101 : await getSiteCodes();
    if (params.serviceCategory === 'IPD') {
      countOpd = false;
    } else if (params.serviceCategory === 'OPD') {
      countIpd = false;
    } else if (params.serviceCategory === 'DENTAL') {
      countIpd = false;
      ovstWhere += " AND (" + codeInSql('o.main_dep', siteCodes.dental_deps) + " OR EXISTS (SELECT 1 FROM dtmain dt WHERE dt.vn = o.vn))";
    } else if (params.serviceCategory === 'THAI_MED') {
      countIpd = false;
      ovstWhere += " AND (" + codeInSql('o.main_dep', siteCodes.thai_med_deps) + " OR EXISTS (SELECT 1 FROM health_med_service hms WHERE hms.vn = o.vn))";
    } else if (params.serviceCategory === 'PHYSICAL_THERAPY') {
      countIpd = false;
      ovstWhere += ` AND ${codeInSql('o.main_dep', siteCodes.physio_deps)}`;
    } else if (params.serviceCategory === 'DIALYSIS') {
      countIpd = false;
      ovstWhere += ` AND ${codeInSql('o.main_dep', siteCodes.dialysis_deps)}`;
    }
  }

  let opdCount = 0;
  let ipdCount = 0;

  try {
    if (countOpd) {
      const fromClause = joinPttype ? 'FROM ovst o JOIN pttype p ON o.pttype = p.pttype' : 'FROM ovst o';
      const [opdRows] = await hosConn.query(`SELECT COUNT(*) as cnt ${fromClause} ${ovstWhere}`, ovstParams);
      opdCount = Number((opdRows as any[])[0]?.cnt || 0);
    }

    if (countIpd) {
      const fromClause = joinPttype ? 'FROM ipt i JOIN pttype p ON i.pttype = p.pttype' : 'FROM ipt i';
      const [ipdRows] = await hosConn.query(`SELECT COUNT(*) as cnt ${fromClause} ${iptWhere}`, iptParams);
      ipdCount = Number((ipdRows as any[])[0]?.cnt || 0);
    }
  } catch (err) {
    console.warn('[ExecutiveMonitor] Error counting hospital visits:', err);
  }

  return {
    total: opdCount + ipdCount,
    opd: opdCount,
    ipd: ipdCount,
  };
}

/**
 * Main aggregator for Executive Monitor Dashboard.
 * Integrates REP, STM, and e-Budget / SMT data.
 */
export async function getExecutiveMonitorSummary(params: {
  startDate?: string;
  endDate?: string;
  budgetYear?: string;
  serviceCategory?: string;
  rightScheme?: string;
}): Promise<ExecutiveMonitorResult> {
  await ensureRepstmTables();
  const ownHcode = (await getHospitalProfile()).hospital.code;

  const now = new Date();
  const currentThaiYear = String(now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0));
  const budgetYear = params.budgetYear && params.budgetYear.trim() !== '' ? params.budgetYear.trim() : currentThaiYear;

  const isAllYears = budgetYear.toUpperCase() === 'ALL';
  let effectiveStartDate = params.startDate;
  let effectiveEndDate = params.endDate;
  if (!effectiveStartDate || !effectiveEndDate) {
    if (!isAllYears) {
      const by = parseInt(budgetYear, 10);
      if (!isNaN(by) && by > 2500) {
        effectiveStartDate = `${by - 543 - 1}-10-01`;
        effectiveEndDate = `${by - 543}-09-30`;
      }
    }
  }

  const siteCodes = await getSiteCodes();
  const repConn = await getRepstmConnection();

  // Preload HOSxP clinical data: dental registry, Thai medicine procedures, Dialysis (dep 060), FDH claim status, and total hospital visits
  let dentalVnSet = new Set<string>();
  let dialysisVnSet = new Set<string>();
  const thaiMedVnMap = new Map<string, { opName: string; opType: 'นวด' | 'ประคบ' | 'อบ' | 'นวดพร้อมประคบ' | 'อื่นๆ' }>();
  const fdhStatusMap = new Map<string, { fdhAmt: number; status: string }>();
  let hospitalVisits = { total: 0, opd: 0, ipd: 0 };
  try {
    const hosConn = await getUTFConnection();
    try {
      const [dtRows] = await hosConn.query(
        effectiveStartDate && effectiveEndDate
          ? `SELECT DISTINCT vn FROM dtmain WHERE vn IS NOT NULL AND vstdate >= ? AND vstdate <= ?`
          : `SELECT DISTINCT vn FROM dtmain WHERE vn IS NOT NULL`,
        effectiveStartDate && effectiveEndDate ? [effectiveStartDate, effectiveEndDate] : []
      );
      dentalVnSet = new Set((dtRows as any[]).map(r => String(r.vn)));

      // ห้องไตเทียมตามรหัสที่โรงพยาบาลตั้งไว้
      const dialysisDep = `(${codeInSql('main_dep', siteCodes.dialysis_deps)} OR ${codeInSql('cur_dep', siteCodes.dialysis_deps)})`;
      const diaQuery = effectiveStartDate && effectiveEndDate
        ? `SELECT DISTINCT vn FROM ovst WHERE vn IS NOT NULL AND ${dialysisDep} AND vstdate >= ? AND vstdate <= ?`
        : `SELECT DISTINCT vn FROM ovst WHERE vn IS NOT NULL AND ${dialysisDep}`;
      const diaParams = effectiveStartDate && effectiveEndDate ? [effectiveStartDate, effectiveEndDate] : [];
      const [diaRows] = await hosConn.query(diaQuery, diaParams);
      dialysisVnSet = new Set((diaRows as any[]).map(r => String(r.vn)));

      // Preload Thai Medicine procedures: นวด (58101), ประคบ (58201), อบ (58301), นวดพร้อมประคบ (58130)
      const tmQuery = effectiveStartDate && effectiveEndDate
        ? `SELECT 
             s.vn,
             i.health_med_operation_item_name,
             i.health_med_operation_item_code,
             i.icd10tm
           FROM health_med_service s
           JOIN health_med_service_operation o ON o.health_med_service_id = s.health_med_service_id
           JOIN health_med_operation_item i ON i.health_med_operation_item_id = o.health_med_operation_item_id
           WHERE s.service_date >= ? AND s.service_date <= ?`
        : `SELECT 
             s.vn,
             i.health_med_operation_item_name,
             i.health_med_operation_item_code,
             i.icd10tm
           FROM health_med_service s
           JOIN health_med_service_operation o ON o.health_med_service_id = s.health_med_service_id
           JOIN health_med_operation_item i ON i.health_med_operation_item_id = o.health_med_operation_item_id`;
      const tmParams = effectiveStartDate && effectiveEndDate ? [effectiveStartDate, effectiveEndDate] : [];
      const [tmRows] = await hosConn.query(tmQuery, tmParams);
      for (const r of tmRows as any[]) {
        const vn = String(r.vn || '').trim();
        if (!vn) continue;
        const name = String(r.health_med_operation_item_name || '');
        const code = String(r.health_med_operation_item_code || '');

        let opType: 'นวด' | 'ประคบ' | 'อบ' | 'นวดพร้อมประคบ' | 'อื่นๆ' = 'อื่นๆ';
        if (code === '58130' || (name.includes('นวด') && name.includes('ประคบ'))) {
          opType = 'นวดพร้อมประคบ';
        } else if (code === '58301' || name.includes('อบไอน้ำ') || name.includes('อบสมุนไพร')) {
          opType = 'อบ';
        } else if (code === '58201' || name.includes('ประคบ')) {
          opType = 'ประคบ';
        } else if (code === '58101' || name.includes('นวด')) {
          opType = 'นวด';
        }

        const existing = thaiMedVnMap.get(vn);
        if (!existing) {
          thaiMedVnMap.set(vn, { opName: name, opType });
        } else {
          if ((existing.opType === 'นวด' && opType === 'ประคบ') || (existing.opType === 'ประคบ' && opType === 'นวด')) {
            existing.opType = 'นวดพร้อมประคบ';
            existing.opName = 'นวดและประคบสมุนไพร';
          } else if (existing.opType === 'อื่นๆ' && opType !== 'อื่นๆ') {
            existing.opType = opType;
            existing.opName = name;
          }
        }
      }

      // Preload FDH claim status & actual amounts from HOSxP
      const fsQuery = effectiveStartDate && effectiveEndDate
        ? `SELECT vn, COALESCE(fdh_act_amt, 0) as fdh_act_amt, fdh_claim_status_message
           FROM fdh_claim_status
           WHERE (fdh_claim_status_datetime >= ? AND fdh_claim_status_datetime <= ?)
              OR (last_update >= ? AND last_update <= ?)`
        : `SELECT vn, COALESCE(fdh_act_amt, 0) as fdh_act_amt, fdh_claim_status_message
           FROM fdh_claim_status
           WHERE fdh_claim_status_datetime IS NOT NULL`;
      const fsParams = effectiveStartDate && effectiveEndDate
        ? [`${effectiveStartDate} 00:00:00`, `${effectiveEndDate} 23:59:59`, `${effectiveStartDate} 00:00:00`, `${effectiveEndDate} 23:59:59`]
        : [];
      const [fsRows] = await hosConn.query(fsQuery, fsParams);
      for (const r of fsRows as any[]) {
        const vn = String(r.vn || '').trim();
        if (vn) {
          fdhStatusMap.set(vn, {
            fdhAmt: Number(r.fdh_act_amt || 0),
            status: String(r.fdh_claim_status_message || ''),
          });
        }
      }

      hospitalVisits = await getHospitalVisits(hosConn, {
        startDate: effectiveStartDate,
        endDate: effectiveEndDate,
        budgetYear,
        serviceCategory: params.serviceCategory,
        rightScheme: params.rightScheme,
      });
    } finally {
      hosConn.release();
    }
  } catch (err) {
    console.warn('[ExecutiveMonitor] Unable to load HOSxP clinical visits/dtmain/health_med/fdh_status (continuing with statement data):', err);
  }

  try {
    // 1. Fetch SMT transfers for the budget year
    const smtQuery = isAllYears
      ? `SELECT * FROM smt_budget_transfers ORDER BY run_date DESC, id DESC`
      : `SELECT * FROM smt_budget_transfers WHERE budget_year = ? ORDER BY run_date DESC, id DESC`;
    const smtParams = isAllYears ? [] : [budgetYear];
    const [smtRowsRaw] = await repConn.query(smtQuery, smtParams);
    const smtRows = (smtRowsRaw as any[]) || [];

    // 2. Fetch Statement data (both STM and REP)
    const effectiveStmDateSql = stmEffectiveDateSql();
    let statementWhere = `WHERE NOT EXISTS (
      SELECT 1 FROM repstm_import_batch replacement 
      WHERE replacement.replaces_batch_id = repstm_statement_data.batch_id
    ) AND ${stmExcludeRegionalSummarySql()}`;
    const statementQueryParams: unknown[] = [];

    if (effectiveStartDate && effectiveEndDate) {
      statementWhere += ` AND ${effectiveStmDateSql} BETWEEN ? AND ?`;
      const startDateTime = `${effectiveStartDate} 00:00:00`;
      const endDateTime = `${effectiveEndDate} 23:59:59`;
      statementQueryParams.push(startDateTime, endDateTime);
    }

    const [statementRowsRaw] = await repConn.query(
      `SELECT
         id,
         batch_id,
         data_type,
         statement_no,
         tran_id,
         hn,
         vn,
         an,
         patient_name,
         patient_type,
         department,
         DATE_FORMAT(${effectiveStmDateSql}, '%Y-%m-%d') AS service_date,
         DATE_FORMAT(senddate, '%Y-%m-%d') AS send_date,
         maininscl,
         subinscl,
         errorcode,
         verifycode,
         COALESCE(amount, 0) AS amount,
         COALESCE(paid_amount, 0) AS paid_amount,
         COALESCE(invoice_amount, 0) AS invoice_amount,
         filename,
         raw_data
       FROM repstm_statement_data
       ${statementWhere}
       ORDER BY id ASC`,
      statementQueryParams
    );
    const statementRows = (statementRowsRaw as any[]) || [];

    // Also check rep_data for any REP rows that may exist only in rep_data table
    let repDataWhere = 'WHERE 1=1';
    const repDataQueryParams: unknown[] = [];
    if (effectiveStartDate && effectiveEndDate) {
      repDataWhere += ` AND (
        (admdate >= ? AND admdate <= ?)
        OR (senddate >= ? AND senddate <= ?)
        OR (created_at >= ? AND created_at <= ?)
      )`;
      const startDateTime = `${effectiveStartDate} 00:00:00`;
      const endDateTime = `${effectiveEndDate} 23:59:59`;
      repDataQueryParams.push(startDateTime, endDateTime, startDateTime, endDateTime, startDateTime, endDateTime);
    }

    const [repDataRowsRaw] = await repConn.query(
      `SELECT
         id,
         batch_id,
         'REP' AS data_type,
         rep_no AS statement_no,
         tran_id,
         hn,
         vn,
         an,
         patient_name,
         patient_type,
         department,
         DATE_FORMAT(admdate, '%Y-%m-%d') AS service_date,
         DATE_FORMAT(senddate, '%Y-%m-%d') AS send_date,
         maininscl,
         subinscl,
         errorcode,
         verifycode,
         projectcode,
         COALESCE(income, 0) AS amount,
         COALESCE(compensated, 0) AS paid_amount,
         COALESCE(income, 0) AS invoice_amount,
         filename,
         raw_data
       FROM rep_data
       ${repDataWhere}
       ORDER BY id ASC`,
      repDataQueryParams
    );
    const repDataRows = (repDataRowsRaw as any[]) || [];

    // Also fetch FDH claim detail rows for end-to-end claim submission visibility
    let fdhWhere = 'WHERE 1=1';
    const fdhQueryParams: unknown[] = [];
    if (effectiveStartDate && effectiveEndDate) {
      fdhWhere += ` AND (
        (service_datetime >= ? AND service_datetime <= ?)
        OR (admit_datetime >= ? AND admit_datetime <= ?)
        OR (sent_at >= ? AND sent_at <= ?)
        OR (created_at >= ? AND created_at <= ?)
      )`;
      const startDateTime = `${effectiveStartDate} 00:00:00`;
      const endDateTime = `${effectiveEndDate} 23:59:59`;
      fdhQueryParams.push(
        startDateTime, endDateTime,
        startDateTime, endDateTime,
        startDateTime, endDateTime,
        startDateTime, endDateTime
      );
    }

    const [fdhRowsRaw] = await repConn.query(
      `SELECT
         id,
         'FDH' AS data_type,
         claim_code,
         hn,
         vn,
         an,
         patient_type,
         DATE_FORMAT(COALESCE(service_datetime, admit_datetime), '%Y-%m-%d') AS service_date,
         DATE_FORMAT(sent_at, '%Y-%m-%d') AS send_date,
         maininscl,
         claim_status,
         raw_data
       FROM fdh_claim_detail_row
       ${fdhWhere}
       ORDER BY id ASC`,
      fdhQueryParams
    );
    const fdhRows = (fdhRowsRaw as any[]) || [];

    // Fetch REP Sheet 0 rows (rejected at REP file ingestion layer)
    const activeBatchClause = `NOT EXISTS (SELECT 1 FROM repstm_import_batch replacement WHERE replacement.replaces_batch_id = b.id)`;
    const sheetZeroClause = `LOWER(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(b.sheet_name, ''), ' ', ''), '_', ''), '-', ''), '.', '')) IN ('sheet0', 'datasheet0', '0')`;
    let repSheetZeroWhere = `WHERE r.data_type = 'REP' AND b.data_type = 'REP' AND ${sheetZeroClause} AND ${activeBatchClause}`;
    const repSheetZeroParams: any[] = [];
    if (effectiveStartDate && effectiveEndDate) {
      repSheetZeroWhere += ` AND b.created_at >= ? AND b.created_at < DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)`;
      repSheetZeroParams.push(effectiveStartDate, effectiveEndDate);
    }

    let repSheetZeroRows: any[] = [];
    try {
      const [rsz] = await repConn.query(
        `SELECT
           r.id,
           r.batch_id,
           'REP' AS data_type,
           'REP_SHEET_ZERO' AS issue_type,
           r.row_no,
           r.hn,
           r.vn,
           r.an,
           COALESCE(r.amount, 0) AS amount,
           r.service_date,
           r.raw_data,
           b.source_filename,
           b.sheet_name,
           DATE_FORMAT(r.created_at, '%Y-%m-%d') AS created_date
         FROM repstm_import_row r
         JOIN repstm_import_batch b ON b.id = r.batch_id
         ${repSheetZeroWhere}
         ORDER BY r.id DESC`,
        repSheetZeroParams
      );
      repSheetZeroRows = (rsz as any[]) || [];
    } catch (err) {
      console.warn('[ExecutiveMonitor] repSheetZero query notice:', err);
    }

    // 3. Initialize metrics
    const matrix: Record<RightSchemeKey, Record<ServiceCategoryKey, MetricItem>> = {} as any;
    const byService: Record<ServiceCategoryKey, ServiceCategorySummary> = {} as any;
    const byRight: Record<RightSchemeKey, RightSchemeSummary> = {} as any;

    for (const rk of RIGHT_SCHEME_ORDER) {
      matrix[rk] = {} as any;
      for (const sk of SERVICE_CATEGORY_ORDER) {
        matrix[rk][sk] = emptyMetricItem();
      }
      byRight[rk] = {
        rightKey: rk,
        rightName: RIGHT_SCHEME_LABELS[rk].name,
        rightIcon: RIGHT_SCHEME_LABELS[rk].icon,
        rightDescription: RIGHT_SCHEME_LABELS[rk].description,
        subSchemes: [],
        ...emptyMetricItem(),
      };
    }

    const subSchemeMaps = new Map<RightSchemeKey, Map<string, SubSchemeDetail>>();
    for (const rk of RIGHT_SCHEME_ORDER) {
      subSchemeMaps.set(rk, new Map());
    }

    for (const sk of SERVICE_CATEGORY_ORDER) {
      byService[sk] = {
        categoryKey: sk,
        categoryName: SERVICE_CATEGORY_LABELS[sk].name,
        categoryIcon: SERVICE_CATEGORY_LABELS[sk].icon,
        categoryDescription: SERVICE_CATEGORY_LABELS[sk].description,
        smtAllocatedAmount: 0,
        smtNetTransferred: 0,
        topCCodes: [],
        ...emptyMetricItem(),
      };
    }

    // Load REP error catalog for descriptive root causes
    let errorCatalog: Record<string, any> = {};
    try {
      errorCatalog = loadErrorCatalog();
    } catch {
      // catalog optional fallback
    }

    const cCodeStatsMap = new Map<string, {
      code: string;
      count: number;
      amount: number;
      services: Set<string>;
    }>();

    const serviceCCodeMap = new Map<ServiceCategoryKey, Map<string, { code: string; count: number; amount: number }>>();
    for (const sk of SERVICE_CATEGORY_ORDER) {
      serviceCCodeMap.set(sk, new Map());
    }

    // 4. Track records and aggregate
    // Use deduplication key so visits appearing in both REP and STM are appropriately credited
    // A single visit has Claimed from REP/STM, and Paid from STM/INV.
    const visitAggregates = new Map<string, {
      serviceKey: ServiceCategoryKey;
      rightKey: RightSchemeKey;
      subSchemeName: string;
      claimedAmount: number;
      reimbursedAmount: number;
      hasC: boolean;
      cAmount: number;
      cCodes: string[];
      inFdh: boolean;
      inRep: boolean;
      inStm: boolean;
    }>();

    const tranIdToVisitKey = new Map<string, string>();

    // Zero / C Problem Tracking by Clinical Department & Point of Service
    const problemVisitMap = new Map<string, ZeroCProblemCaseItem>();
    const deptErrorStats = new Map<ClinicalDepartmentKey, {
      totalErrors: number;
      totalErrorAmount: number;
      cCodeCount: number;
      cCodeAmount: number;
      repSheetZeroCount: number;
      repSheetZeroAmount: number;
      stmZeroCount: number;
      stmZeroAmount: number;
      causesMap: Map<string, { codeOrReason: string; description: string; count: number; amount: number; issueType: ErrorIssueType; recommendation: string }>;
    }>();

    for (const dk of CLINICAL_DEPARTMENT_KEYS) {
      deptErrorStats.set(dk, {
        totalErrors: 0,
        totalErrorAmount: 0,
        cCodeCount: 0,
        cCodeAmount: 0,
        repSheetZeroCount: 0,
        repSheetZeroAmount: 0,
        stmZeroCount: 0,
        stmZeroAmount: 0,
        causesMap: new Map(),
      });
    }

    const recordProblemCase = (p: {
      visitKey: string;
      issueType: ErrorIssueType;
      deptKey: ClinicalDepartmentKey;
      vn: string;
      an: string;
      hn: string;
      patientName: string;
      maininscl: string;
      serviceDate: string;
      errorCode: string;
      amount: number;
      paidAmount: number;
      sourceFilename: string;
      sheetName?: string;
    }) => {
      let existing = problemVisitMap.get(p.visitKey);
      if (!existing) {
        const { description, recommendation } = resolveProblemRootCauseAndGuide(
          p.errorCode,
          p.issueType,
          p.deptKey,
          errorCatalog
        );
        existing = {
          id: p.visitKey,
          issueType: p.issueType,
          departmentKey: p.deptKey,
          departmentName: CLINICAL_DEPARTMENT_LABELS[p.deptKey].name,
          departmentIcon: CLINICAL_DEPARTMENT_LABELS[p.deptKey].icon,
          vn: p.vn || undefined,
          an: p.an || undefined,
          hn: p.hn || undefined,
          patientName: p.patientName || undefined,
          maininscl: p.maininscl || undefined,
          serviceDate: p.serviceDate || undefined,
          errorcode: p.errorCode || undefined,
          amount: Math.max(0, p.amount),
          paidAmount: Math.max(0, p.paidAmount),
          rootCause: description,
          recommendation,
          sourceFilename: p.sourceFilename || undefined,
          sheetName: p.sheetName || undefined,
        };
        problemVisitMap.set(p.visitKey, existing);
      } else {
        if (existing.issueType === 'STM_ZERO' && p.issueType === 'C_CODE') {
          existing.issueType = 'C_CODE';
          if (p.errorCode) {
            existing.errorcode = existing.errorcode ? `${existing.errorcode}, ${p.errorCode}` : p.errorCode;
          }
          const { description, recommendation } = resolveProblemRootCauseAndGuide(
            p.errorCode,
            'C_CODE',
            p.deptKey,
            errorCatalog
          );
          existing.rootCause = description;
          existing.recommendation = recommendation;
        }
        if (p.amount > existing.amount) existing.amount = p.amount;
        if (p.deptKey !== 'OPD' && p.deptKey !== 'OTHER' && (existing.departmentKey === 'OPD' || existing.departmentKey === 'OTHER')) {
          existing.departmentKey = p.deptKey;
          existing.departmentName = CLINICAL_DEPARTMENT_LABELS[p.deptKey].name;
          existing.departmentIcon = CLINICAL_DEPARTMENT_LABELS[p.deptKey].icon;
        }
        if (!existing.patientName && p.patientName) existing.patientName = p.patientName;
        if (!existing.hn && p.hn) existing.hn = p.hn;
        if (!existing.maininscl && p.maininscl) existing.maininscl = p.maininscl;
      }
    };

    const processRow = (row: any) => {
      // Extract raw_data JSON object if available
      let rawObj: any = null;
      if (row.raw_data) {
        if (typeof row.raw_data === 'string') {
          try { rawObj = JSON.parse(row.raw_data); } catch { /* ignore invalid json */ }
        } else if (typeof row.raw_data === 'object') {
          rawObj = row.raw_data;
        }
      }

      // Multi-hospital summary file filter (e.g. R08 regional reports):
      // Only keep records for this hospital if the record has an explicit external hospital code
      if (rawObj) {
        const rowHcode = String(rawObj['รหัส'] || rawObj['HCODE'] || rawObj['hcode'] || rawObj['HOSPCODE'] || '').trim();
        if (ownHcode && rowHcode && /^\d{5}$/.test(rowHcode) && rowHcode !== ownHcode) {
          return; // Skip data belonging to other hospitals in regional multi-hospital files
        }
      }

      // Extract or derive real clinical service date
      let rowDate = row.service_date || '';
      if (!rowDate && rawObj) {
        const rawDateStr = rawObj['วันเข้ารักษา'] || rawObj['วันที่รับบริการ'] || rawObj['วันที่'] || rawObj['DATE_SERV'] || rawObj['vstdate'] || rawObj['dateadm'] || '';
        const parsed = parseFlexibleDateTime(rawDateStr);
        if (parsed) rowDate = parsed.slice(0, 10);
      }
      if (!rowDate && row.send_date) {
        rowDate = row.send_date;
      }
      if (!rowDate && row.filename) {
        const m = String(row.filename).match(/25(\d{2})(\d{2})/);
        if (m) {
          const beYear = parseInt(`25${m[1]}`, 10);
          const month = m[2];
          const ceYear = beYear - 543;
          rowDate = `${ceYear}-${month}-15`;
        }
      }

      // If user filtered by a specific date range / fiscal year, ensure the row's service date matches
      if (effectiveStartDate && effectiveEndDate && rowDate) {
        if (rowDate < effectiveStartDate || rowDate > effectiveEndDate) return;
      }

      const vn = String(row.vn || rawObj?.['รหัสบริการ (SEQ)'] || rawObj?.['SEQ NO'] || rawObj?.vn || rawObj?.VN || '').trim();
      const isDental = vn !== '' && dentalVnSet.has(vn);
      const tmInfo = vn !== '' ? thaiMedVnMap.get(vn) : undefined;
      const isThaiMed = Boolean(tmInfo);
      const isDialysis = vn !== '' && dialysisVnSet.has(vn);

      let sKey: ServiceCategoryKey;
      if (isDental) {
        sKey = 'DENTAL';
      } else if (isThaiMed) {
        sKey = 'THAI_MED';
      } else if (isDialysis) {
        sKey = 'DIALYSIS';
      } else {
        sKey = classifyServiceCategory(row.patient_type, row.department, row.an, row.filename, row.raw_data, siteCodes);
      }
      const rKey = classifyRightScheme(row.maininscl, row.subinscl, row.filename, row.raw_data);

      if (params.serviceCategory && params.serviceCategory !== 'ALL' && sKey !== params.serviceCategory) return;
      if (params.rightScheme && params.rightScheme !== 'ALL' && rKey !== params.rightScheme) return;

      const isFdh = row.data_type === 'FDH';
      const isRep = row.data_type === 'REP';
      const isInv = row.data_type === 'INV';
      const isStm = row.data_type === 'STM';

      const rowAmount = Number(row.amount || 0);
      const rowInvoice = Number(row.invoice_amount || 0);
      const rowPaid = Number(row.paid_amount || 0);

      let claimed = 0;
      let paid = 0;
      if (isFdh) {
        const fdhActAmt = vn !== '' ? (fdhStatusMap.get(vn)?.fdhAmt || 0) : 0;
        claimed = rowAmount > 0 ? rowAmount : fdhActAmt;
        paid = 0;
      } else if (isInv) {
        claimed = rowPaid;
        paid = rowPaid;
      } else {
        claimed = Math.max(rowInvoice, rowAmount, isStm ? rowPaid : 0);
        paid = Math.max(0, rowPaid);
      }

      let cFlag = isCCode(row.errorcode);
      if (isFdh) {
        const st = String(row.claim_status || '');
        if (st.includes('ไม่ผ่าน') || st.includes('ติดขัด') || st.includes('ปฏิเสธ') || isCCode(st)) {
          cFlag = true;
        }
      }
      const errorCodes = String(row.errorcode || '')
        .split(/[,|;/\s]+/)
        .map(c => c.trim().toUpperCase())
        .filter(c => Boolean(c) && !['-', '0', 'NULL'].includes(c));

      let subName = '';
      if (isThaiMed && tmInfo) {
        subName = `แผนไทย: ${tmInfo.opType}`;
      } else {
        subName = extractSubSchemeName(row);
      }

      // Key by vn/an or tran_id or id with cross-referencing between tables
      const tranId = (row.tran_id && String(row.tran_id).trim() !== '') ? String(row.tran_id).trim() : null;
      const cleanAn = String(row.an || rawObj?.['รหัสผู้ป่วยใน (AN)'] || '').trim();
      const isLikelyTranId = /^5\d{8}$/.test(cleanAn);
      const hasRealAn = cleanAn !== '' && cleanAn !== '0' && !isLikelyTranId;

      let visitKey = '';
      if (tranId && tranIdToVisitKey.has(tranId)) {
        visitKey = tranIdToVisitKey.get(tranId)!;
      } else if (hasRealAn && (row.patient_type === 'IP' || sKey === 'IPD')) {
        visitKey = 'AN_' + cleanAn;
      } else if (vn) {
        visitKey = 'VN_' + vn;
      } else if (tranId || isLikelyTranId) {
        visitKey = 'TRAN_' + (tranId || cleanAn);
      } else if (row.claim_code) {
        visitKey = 'CLAIM_' + row.claim_code;
      } else {
        visitKey = 'ID_' + (row.data_type || '') + '_' + row.id;
      }
      if (tranId) tranIdToVisitKey.set(tranId, visitKey);

      let agg = visitAggregates.get(visitKey);
      if (!agg) {
        agg = {
          serviceKey: sKey,
          rightKey: rKey,
          subSchemeName: subName,
          claimedAmount: claimed,
          reimbursedAmount: paid,
          hasC: cFlag,
          cAmount: cFlag ? claimed : 0,
          cCodes: errorCodes,
          inFdh: isFdh || (vn !== '' && fdhStatusMap.has(vn)),
          inRep: isRep,
          inStm: isStm,
        };
        visitAggregates.set(visitKey, agg);
      } else {
        // Upgrade to DENTAL if either statement or HOSxP indicates dental care
        if (sKey === 'DENTAL' && agg.serviceKey !== 'DENTAL') {
          agg.serviceKey = 'DENTAL';
        }
        // Upgrade to THAI_MED if HOSxP indicates Thai medicine
        if (sKey === 'THAI_MED' && agg.serviceKey !== 'THAI_MED') {
          agg.serviceKey = 'THAI_MED';
          if (isThaiMed && tmInfo) {
            agg.subSchemeName = `แผนไทย: ${tmInfo.opType}`;
          }
        }
        // Upgrade rightKey if current is generic or OTHER and row has specific scheme
        if (agg.rightKey === 'OTHER' && rKey !== 'OTHER') {
          agg.rightKey = rKey;
        } else if (agg.rightKey === 'UCS_INCUP' && rKey === 'OFC') {
          agg.rightKey = 'OFC';
        }
        // Upgrade subSchemeName if currently unassigned
        if (
          (agg.subSchemeName === 'ไม่ระบุรหัสย่อย' || agg.subSchemeName === '') &&
          subName !== 'ไม่ระบุรหัสย่อย'
        ) {
          agg.subSchemeName = subName;
        }
        if (claimed > agg.claimedAmount) agg.claimedAmount = claimed;
        if (paid > agg.reimbursedAmount) agg.reimbursedAmount = paid;
        if (cFlag) {
          agg.hasC = true;
          agg.cAmount = Math.max(agg.cAmount, claimed);
        }
        for (const ec of errorCodes) {
          if (!agg.cCodes.includes(ec)) agg.cCodes.push(ec);
        }
        if (isFdh || (vn !== '' && fdhStatusMap.has(vn))) agg.inFdh = true;
        if (isRep) agg.inRep = true;
        if (isStm) agg.inStm = true;
      }

      // Track C-code details
      if (cFlag) {
        for (const code of errorCodes) {
          // Global
          const existing = cCodeStatsMap.get(code) || {
            code,
            count: 0,
            amount: 0,
            services: new Set<string>(),
          };
          existing.count++;
          existing.amount += claimed;
          existing.services.add(SERVICE_CATEGORY_LABELS[sKey].name);
          cCodeStatsMap.set(code, existing);

          // By service
          const sMap = serviceCCodeMap.get(sKey)!;
          const sExisting = sMap.get(code) || { code, count: 0, amount: 0 };
          sExisting.count++;
          sExisting.amount += claimed;
          sMap.set(code, sExisting);
        }
      }

      // Track problem case for Zero / C Department Audit
      const isZeroPaid = isStm && (paid === 0 || row.paid_amount === null || String(row.paid_amount) === '0');
      if (cFlag || isZeroPaid) {
        const issueType: ErrorIssueType = cFlag ? 'C_CODE' : 'STM_ZERO';
        const primaryCode = errorCodes[0] || (cFlag ? 'DENY' : 'STM_ZERO');
        const deptKey = classifyClinicalDepartment(sKey, row.patient_type, cleanAn, vn, primaryCode, rawObj, isDental, isThaiMed, isDialysis);
        const pName = String(row.patient_name || rawObj?.['ชื่อ-สกุล'] || rawObj?.['ชื่อ - สกุล'] || rawObj?.patient_name || '').trim();
        const mainIns = String(row.maininscl || rawObj?.maininscl || rawObj?.pttype || '').trim();
        const srcFile = String(row.filename || rawObj?.filename || '').trim();

        recordProblemCase({
          visitKey,
          issueType,
          deptKey,
          vn,
          an: cleanAn,
          hn: String(row.hn || rawObj?.hn || '').trim(),
          patientName: pName,
          maininscl: mainIns,
          serviceDate: rowDate,
          errorCode: errorCodes.join(', ') || primaryCode,
          amount: claimed,
          paidAmount: paid,
          sourceFilename: srcFile,
          sheetName: String(row.sheet_name || rawObj?.sheet_name || '').trim(),
        });
      }
    };

    for (const r of statementRows) processRow(r);
    for (const r of repDataRows) processRow(r);
    for (const r of fdhRows) processRow(r);

    // Process REP Sheet 0 rows (rejected at REP file ingestion layer)
    for (const r of repSheetZeroRows) {
      let rawObj: any = null;
      if (r.raw_data) {
        if (typeof r.raw_data === 'string') {
          try { rawObj = JSON.parse(r.raw_data); } catch { /* ignore */ }
        } else if (typeof r.raw_data === 'object') {
          rawObj = r.raw_data;
        }
      }
      const vn = String(r.vn || rawObj?.['รหัสบริการ (SEQ)'] || rawObj?.['SEQ NO'] || rawObj?.vn || rawObj?.VN || '').trim();
      const an = String(r.an || rawObj?.['รหัสผู้ป่วยใน (AN)'] || rawObj?.an || rawObj?.AN || '').trim();
      const hn = String(r.hn || rawObj?.hn || rawObj?.HN || '').trim();
      const pName = String(rawObj?.['ชื่อ-สกุล'] || rawObj?.['ชื่อ - สกุล'] || rawObj?.patient_name || '').trim();
      const mainIns = String(rawObj?.maininscl || rawObj?.pttype || '').trim();
      const amt = Number(r.amount || rawObj?.amount || rawObj?.['เรียกเก็บ'] || 0);
      let sDate = r.service_date || '';
      if (!sDate && rawObj) {
        const rawDateStr = rawObj['วันเข้ารักษา'] || rawObj['วันที่รับบริการ'] || rawObj['วันที่'] || rawObj['DATE_SERV'] || '';
        const parsed = parseFlexibleDateTime(rawDateStr);
        if (parsed) sDate = parsed.slice(0, 10);
      }
      if (!sDate) sDate = r.created_date || '';
      if (effectiveStartDate && effectiveEndDate && sDate) {
        if (sDate < effectiveStartDate || sDate > effectiveEndDate) continue;
      }

      const errCode = String(rawObj?.errorcode || rawObj?.['รหัสข้อผิดพลาด'] || rawObj?.['รหัสไม่ผ่าน'] || rawObj?.['error code'] || 'REP_SHEET_0').trim();
      const isDental = vn !== '' && dentalVnSet.has(vn);
      const isThaiMed = vn !== '' && thaiMedVnMap.has(vn);
      const isDialysis = vn !== '' && dialysisVnSet.has(vn);
      const deptKey = classifyClinicalDepartment('OTHER', null, an, vn, errCode, rawObj, isDental, isThaiMed, isDialysis);
      const vKey = an ? 'AN_' + an : (vn ? 'VN_' + vn : 'REP0_' + r.id);

      recordProblemCase({
        visitKey: vKey,
        issueType: 'REP_SHEET_ZERO',
        deptKey,
        vn,
        an,
        hn,
        patientName: pName,
        maininscl: mainIns,
        serviceDate: sDate,
        errorCode: errCode,
        amount: amt,
        paidAmount: 0,
        sourceFilename: String(r.source_filename || '').trim(),
        sheetName: String(r.sheet_name || 'Sheet 0').trim(),
      });
    }

    // Now roll up aggregates into matrix, byService, and byRight
    let totalClaimedAmount = 0;
    let totalClaimedCount = 0;
    let totalPendingCAmount = 0;
    let totalPendingCCount = 0;
    let totalReimbursedAmount = 0;
    let totalReimbursedCount = 0;
    let fdhSubmittedCount = 0;
    let repAcceptedCount = 0;
    let stmCompensatedCount = 0;

    for (const agg of visitAggregates.values()) {
      if (agg.inFdh) fdhSubmittedCount++;
      if (agg.inRep) repAcceptedCount++;
      if (agg.inStm) stmCompensatedCount++;

      const sk = agg.serviceKey;
      const rk = agg.rightKey;

      const claimed = Math.round(agg.claimedAmount * 100) / 100;
      const reimbursed = Math.round(agg.reimbursedAmount * 100) / 100;
      const cAmount = agg.hasC ? Math.round(agg.cAmount * 100) / 100 : 0;

      // Matrix Cell
      const mCell = matrix[rk][sk];
      mCell.claimedAmount += claimed;
      mCell.claimedCount += 1;
      if (agg.hasC) {
        mCell.pendingCAmount += cAmount;
        mCell.pendingCCount += 1;
      }
      if (reimbursed > 0) {
        mCell.reimbursedAmount += reimbursed;
        mCell.reimbursedCount += 1;
      }

      // By Service
      const sItem = byService[sk];
      sItem.claimedAmount += claimed;
      sItem.claimedCount += 1;
      if (agg.hasC) {
        sItem.pendingCAmount += cAmount;
        sItem.pendingCCount += 1;
      }
      if (reimbursed > 0) {
        sItem.reimbursedAmount += reimbursed;
        sItem.reimbursedCount += 1;
      }

      // By Right
      const rItem = byRight[rk];
      rItem.claimedAmount += claimed;
      rItem.claimedCount += 1;
      if (agg.hasC) {
        rItem.pendingCAmount += cAmount;
        rItem.pendingCCount += 1;
      }
      if (reimbursed > 0) {
        rItem.reimbursedAmount += reimbursed;
        rItem.reimbursedCount += 1;
      }

      // Sub-schemes roll-up
      const subMap = subSchemeMaps.get(rk)!;
      let subDetail = subMap.get(agg.subSchemeName);
      if (!subDetail) {
        subDetail = {
          name: agg.subSchemeName,
          claimedAmount: 0,
          claimedCount: 0,
          reimbursedAmount: 0,
          reimbursedCount: 0,
          pendingCAmount: 0,
          pendingCCount: 0,
        };
        subMap.set(agg.subSchemeName, subDetail);
      }
      subDetail.claimedAmount += claimed;
      subDetail.claimedCount += 1;
      if (agg.hasC) {
        subDetail.pendingCAmount += cAmount;
        subDetail.pendingCCount += 1;
      }
      if (reimbursed > 0) {
        subDetail.reimbursedAmount += reimbursed;
        subDetail.reimbursedCount += 1;
      }

      // Hospital Overall
      totalClaimedAmount += claimed;
      totalClaimedCount += 1;
      if (agg.hasC) {
        totalPendingCAmount += cAmount;
        totalPendingCCount += 1;
      }
      if (reimbursed > 0) {
        totalReimbursedAmount += reimbursed;
        totalReimbursedCount += 1;
      }
    }

    for (const rk of RIGHT_SCHEME_ORDER) {
      byRight[rk].subSchemes = Array.from(subSchemeMaps.get(rk)!.values())
        .map(s => ({
          ...s,
          claimedAmount: Math.round(s.claimedAmount * 100) / 100,
          reimbursedAmount: Math.round(s.reimbursedAmount * 100) / 100,
          pendingCAmount: Math.round(s.pendingCAmount * 100) / 100,
        }))
        .sort((a, b) => b.claimedAmount - a.claimedAmount);
    }

    // 5. Integrate SMT / e-Budget transfers
    let totalSmtAllocatedAmount = 0;
    let totalSmtNetTransferred = 0;
    let totalSmtWaitAmount = 0;
    let totalSmtDebtAmount = 0;

    const smtTransfers: SmtBudgetComparison[] = [];

    for (const r of smtRows) {
      const fundName = String(r.fund_name || r.fund_descr || r.efund_desc || 'งบประมาณจัดสรร').trim();
      const sCat = mapSmtFundToServiceCategory(fundName, r.efund_desc, r.moph_desc);

      const alloc = Number(r.amount || 0);
      const net = Number(r.net_total || 0);
      const wait = Number(r.wait_amount || 0);
      const debt = Number(r.debt_amount || 0);

      totalSmtAllocatedAmount += alloc;
      totalSmtNetTransferred += net;
      totalSmtWaitAmount += wait;
      totalSmtDebtAmount += debt;

      // Add to corresponding service category
      byService[sCat].smtAllocatedAmount += alloc;
      byService[sCat].smtNetTransferred += net;

      // Determine match status
      const sItem = byService[sCat];
      let status: 'settled' | 'partial' | 'pending' = 'pending';
      if (net > 0 && sItem.reimbursedAmount >= net * 0.9) {
        status = 'settled';
      } else if (net > 0 && sItem.reimbursedAmount > 0) {
        status = 'partial';
      }

      smtTransfers.push({
        id: Number(r.id),
        budgetYear: String(r.budget_year || budgetYear),
        fundName,
        serviceCategory: sCat,
        categoryName: SERVICE_CATEGORY_LABELS[sCat].name,
        mophId: r.moph_id ? String(r.moph_id) : undefined,
        mophDesc: r.moph_desc ? String(r.moph_desc) : undefined,
        allocatedAmount: alloc,
        netTransferred: net,
        waitAmount: wait,
        debtAmount: debt,
        stmPaidAmount: sItem.reimbursedAmount,
        claimedAmount: sItem.claimedAmount,
        claimedCount: sItem.claimedCount,
        reimbursedAmount: sItem.reimbursedAmount,
        reimbursedCount: sItem.reimbursedCount,
        pendingCAmount: sItem.pendingCAmount,
        pendingCCount: sItem.pendingCCount,
        status,
        runDate: r.run_date ? String(r.run_date) : undefined,
        refDocNo: r.ref_doc_no ? String(r.ref_doc_no) : undefined,
        batchNo: r.batch_no ? String(r.batch_no) : undefined,
      });
    }

    // 6. Calculate reimbursement rates
    const calcRate = (paid: number, claimed: number) =>
      claimed > 0 ? Math.round((paid / claimed) * 10000) / 100 : 0;

    for (const rk of RIGHT_SCHEME_ORDER) {
      for (const sk of SERVICE_CATEGORY_ORDER) {
        const c = matrix[rk][sk];
        c.reimbursementRate = calcRate(c.reimbursedAmount, c.claimedAmount);
      }
      const r = byRight[rk];
      r.reimbursementRate = calcRate(r.reimbursedAmount, r.claimedAmount);
    }

    for (const sk of SERVICE_CATEGORY_ORDER) {
      const s = byService[sk];
      s.reimbursementRate = calcRate(s.reimbursedAmount, s.claimedAmount);

      // Top C-codes per service
      const sMap = serviceCCodeMap.get(sk)!;
      s.topCCodes = Array.from(sMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 5)
        .map(item => {
          const catEntry = errorCatalog[item.code] || errorCatalog[item.code.replace(/^C/, '')];
          return {
            code: item.code,
            count: item.count,
            amount: Math.round(item.amount * 100) / 100,
            description: catEntry?.description || 'รหัสตรวจสอบเงื่อนไขการส่งเบิก',
          };
        });
    }

    // Top 10 C-codes overall
    const topCCodes: TopCCodeItem[] = Array.from(cCodeStatsMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10)
      .map(item => {
        const catEntry = errorCatalog[item.code] || errorCatalog[item.code.replace(/^C/, '')];
        return {
          code: item.code,
          count: item.count,
          amount: Math.round(item.amount * 100) / 100,
          description: catEntry?.description || 'รหัสตรวจสอบเงื่อนไขการส่งเบิก (C-Code / Deny)',
          guide: catEntry?.guide || 'ตรวจสอบความสมบูรณ์ของเอกสาร รหัสโรค หัตถการ หรือบันทึกบริการต้นทางใน HOSxP',
          category: catEntry?.category || (item.code.startsWith('C') ? 'C' : 'Deny'),
          affectedServices: Array.from(item.services),
        };
      });

    const overallRate = calcRate(totalReimbursedAmount, totalClaimedAmount);
    const varianceAmount = Math.max(0, totalClaimedAmount - totalReimbursedAmount);

    const totalHospitalVisits = hospitalVisits.total;
    const hospitalOpdVisits = hospitalVisits.opd;
    const hospitalIpdVisits = hospitalVisits.ipd;

    const submissionRate = totalHospitalVisits > 0
      ? Math.min(100, Math.round((totalClaimedCount / totalHospitalVisits) * 10000) / 100)
      : (totalClaimedCount > 0 ? 100 : 0);
    const unclaimedCount = Math.max(0, totalHospitalVisits - totalClaimedCount);
    const unclaimedRate = totalHospitalVisits > 0
      ? Math.round((unclaimedCount / totalHospitalVisits) * 10000) / 100
      : 0;

    const reimbursementVisitRate = totalClaimedCount > 0
      ? Math.round((totalReimbursedCount / totalClaimedCount) * 10000) / 100
      : 0;
    const reimbursementAmountRate = totalClaimedAmount > 0
      ? Math.round((totalReimbursedAmount / totalClaimedAmount) * 10000) / 100
      : 0;

    const denialVisitRate = totalClaimedCount > 0
      ? Math.round((totalPendingCCount / totalClaimedCount) * 10000) / 100
      : 0;
    const denialAmountRate = totalClaimedAmount > 0
      ? Math.round((totalPendingCAmount / totalClaimedAmount) * 10000) / 100
      : 0;

    const pendingTransferAmount = Math.round(totalSmtWaitAmount * 100) / 100;
    const pendingTransferCount = smtRows.filter(r => Number(r.wait_amount || 0) > 0).length;
    const pendingTransferRate = totalSmtAllocatedAmount > 0
      ? Math.round((totalSmtWaitAmount / totalSmtAllocatedAmount) * 10000) / 100
      : 0;

    const transferredAmount = Math.round(totalSmtNetTransferred * 100) / 100;
    const transferredCount = smtRows.filter(r => Number(r.net_total || 0) > 0).length;
    const transferredRate = totalSmtAllocatedAmount > 0
      ? Math.round((totalSmtNetTransferred / totalSmtAllocatedAmount) * 10000) / 100
      : 0;

    const pipeline: ExecutivePipelineMetrics = {
      totalHospitalVisits,
      hospitalOpdVisits,
      hospitalIpdVisits,
      totalClaimedCount,
      totalClaimedAmount: Math.round(totalClaimedAmount * 100) / 100,
      submissionRate,
      unclaimedCount,
      unclaimedRate,
      totalReimbursedCount,
      totalReimbursedAmount: Math.round(totalReimbursedAmount * 100) / 100,
      reimbursementVisitRate,
      reimbursementAmountRate,
      totalDeniedCount: totalPendingCCount,
      totalDeniedAmount: Math.round(totalPendingCAmount * 100) / 100,
      denialVisitRate,
      denialAmountRate,
      pendingTransferAmount,
      pendingTransferCount,
      pendingTransferRate,
      transferredAmount,
      transferredCount,
      transferredRate,
      fdhSubmittedCount,
      repAcceptedCount,
      stmCompensatedCount,
    };

    // 7. Aggregate Zero / C Department Audit
    let totalProblematicAmount = 0;
    let totalProblematicCases = 0;
    let cCodeCount = 0;
    let cCodeAmount = 0;
    let repSheetZeroCount = 0;
    let repSheetZeroAmount = 0;
    let stmZeroCount = 0;
    let stmZeroAmount = 0;

    for (const item of problemVisitMap.values()) {
      totalProblematicCases++;
      totalProblematicAmount += item.amount;

      if (item.issueType === 'C_CODE') {
        cCodeCount++;
        cCodeAmount += item.amount;
      } else if (item.issueType === 'REP_SHEET_ZERO') {
        repSheetZeroCount++;
        repSheetZeroAmount += item.amount;
      } else {
        stmZeroCount++;
        stmZeroAmount += item.amount;
      }

      const dStat = deptErrorStats.get(item.departmentKey)!;
      dStat.totalErrors++;
      dStat.totalErrorAmount += item.amount;
      if (item.issueType === 'C_CODE') {
        dStat.cCodeCount++;
        dStat.cCodeAmount += item.amount;
      } else if (item.issueType === 'REP_SHEET_ZERO') {
        dStat.repSheetZeroCount++;
        dStat.repSheetZeroAmount += item.amount;
      } else {
        dStat.stmZeroCount++;
        dStat.stmZeroAmount += item.amount;
      }

      const causeKey = item.errorcode || (item.issueType === 'REP_SHEET_ZERO' ? 'โครงสร้าง REP Sheet 0' : 'ตัดจ่าย STM 0');
      let cEntry = dStat.causesMap.get(causeKey);
      if (!cEntry) {
        cEntry = {
          codeOrReason: causeKey,
          description: item.rootCause,
          count: 0,
          amount: 0,
          issueType: item.issueType,
          recommendation: item.recommendation,
        };
        dStat.causesMap.set(causeKey, cEntry);
      }
      cEntry.count++;
      cEntry.amount += item.amount;
    }

    const departmentHotspots: DepartmentHotspotSummary[] = CLINICAL_DEPARTMENT_KEYS.map((dk) => {
      const dStat = deptErrorStats.get(dk)!;
      const topRootCauses = Array.from(dStat.causesMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 5)
        .map(c => ({
          ...c,
          amount: Math.round(c.amount * 100) / 100,
        }));

      const pctErrors = totalProblematicCases > 0
        ? Math.round((dStat.totalErrors / totalProblematicCases) * 10000) / 100
        : 0;
      const pctAmount = totalProblematicAmount > 0
        ? Math.round((dStat.totalErrorAmount / totalProblematicAmount) * 10000) / 100
        : 0;

      return {
        departmentKey: dk,
        departmentName: CLINICAL_DEPARTMENT_LABELS[dk].name,
        departmentIcon: CLINICAL_DEPARTMENT_LABELS[dk].icon,
        description: CLINICAL_DEPARTMENT_LABELS[dk].description,
        totalErrors: dStat.totalErrors,
        totalErrorAmount: Math.round(dStat.totalErrorAmount * 100) / 100,
        percentageOfErrors: pctErrors,
        percentageOfAmount: pctAmount,
        cCodeCount: dStat.cCodeCount,
        cCodeAmount: Math.round(dStat.cCodeAmount * 100) / 100,
        repSheetZeroCount: dStat.repSheetZeroCount,
        repSheetZeroAmount: Math.round(dStat.repSheetZeroAmount * 100) / 100,
        stmZeroCount: dStat.stmZeroCount,
        stmZeroAmount: Math.round(dStat.stmZeroAmount * 100) / 100,
        topRootCauses,
        actionGuideline: CLINICAL_DEPARTMENT_LABELS[dk].defaultGuideline,
      };
    }).sort((a, b) => b.totalErrorAmount - a.totalErrorAmount || b.totalErrors - a.totalErrors);

    const sortedProblemCases = Array.from(problemVisitMap.values())
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 1000);

    const zeroCAudit: ZeroCAuditResult = {
      summary: {
        totalProblematicCases,
        totalProblematicAmount: Math.round(totalProblematicAmount * 100) / 100,
        cCodes: {
          count: cCodeCount,
          amount: Math.round(cCodeAmount * 100) / 100,
          percentage: totalProblematicCases > 0 ? Math.round((cCodeCount / totalProblematicCases) * 10000) / 100 : 0,
        },
        repSheetZero: {
          count: repSheetZeroCount,
          amount: Math.round(repSheetZeroAmount * 100) / 100,
          percentage: totalProblematicCases > 0 ? Math.round((repSheetZeroCount / totalProblematicCases) * 10000) / 100 : 0,
        },
        stmZero: {
          count: stmZeroCount,
          amount: Math.round(stmZeroAmount * 100) / 100,
          percentage: totalProblematicCases > 0 ? Math.round((stmZeroCount / totalProblematicCases) * 10000) / 100 : 0,
        },
      },
      departmentHotspots,
      problemCases: sortedProblemCases,
    };

    return {
      period: {
        startDate: effectiveStartDate,
        endDate: effectiveEndDate,
        budgetYear,
      },
      summary: {
        totalClaimedAmount: Math.round(totalClaimedAmount * 100) / 100,
        totalClaimedCount,
        totalPendingCAmount: Math.round(totalPendingCAmount * 100) / 100,
        totalPendingCCount,
        totalReimbursedAmount: Math.round(totalReimbursedAmount * 100) / 100,
        totalReimbursedCount,
        reimbursementRate: overallRate,
        totalSmtAllocatedAmount: Math.round(totalSmtAllocatedAmount * 100) / 100,
        totalSmtNetTransferred: Math.round(totalSmtNetTransferred * 100) / 100,
        totalSmtWaitAmount: Math.round(totalSmtWaitAmount * 100) / 100,
        totalSmtDebtAmount: Math.round(totalSmtDebtAmount * 100) / 100,
        varianceAmount: Math.round(varianceAmount * 100) / 100,
      },
      pipeline,
      byService,
      byRight,
      matrix,
      smtTransfers,
      topCCodes,
      zeroCAudit,
    };
  } finally {
    repConn.release();
  }
}
