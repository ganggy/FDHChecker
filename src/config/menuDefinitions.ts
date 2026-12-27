import type { AppPage } from '../utils/navigationState';

export type NavItem = {
  page: AppPage;
  icon: string;
  label: string;
  /** ใช้ในแถบเมนูล่างของมือถือซึ่งกว้างราว 70px */
  shortLabel?: string;
  divider?: boolean;
  soft?: boolean;
};

export type NavGroup = {
  label: string;
  icon: string;
  pages: AppPage[];
};

export const primaryNavItems: NavItem[] = [
  { page: 'staff', icon: '📋', label: 'รายการ OPD', shortLabel: 'OPD' },
  { page: 'fdh', icon: '📤', label: 'ส่งออก OPD', shortLabel: 'ส่ง OPD' },
  { page: 'ipd', icon: '🛏️', label: 'รายการ IPD', shortLabel: 'IPD' },
  { page: 'ipdExport', icon: '📤', label: 'ส่งออก IPD', shortLabel: 'ส่ง IPD' },
  { page: 'ipdClaimMonitor', icon: '📡', label: 'มอนิเตอร์เคลม IPD', shortLabel: 'เคลม IPD' },
  { page: 'nhsoClose', icon: '🔐', label: 'ปิดสิทธิ สปสช.', shortLabel: 'ปิดสิทธิ' },
];

export const toolNavItems: NavItem[] = [
  { page: 'collaboration', icon: '💬', label: 'ศูนย์ตรวจสอบ (LINE)', shortLabel: 'LINE' },
  { page: 'aiReports', icon: '✨', label: 'FDH AI Analytics' },
  { page: 'hospitalReports', icon: '📑', label: 'ศูนย์รายงานโรงพยาบาล' },
  { page: 'ssjRawServ', icon: '📊', label: 'รายงานส่ง สสจ (RawServ)' },
  { page: 'annualCheckupReport', icon: '🩺', label: 'หลักฐานเบิกตรวจสุขภาพ' },
  { page: 'officialReceivable', icon: '🏛️', label: 'แบบลูกหนี้ราชการ 4 แบบ' },
  { page: 'receivableStandardReport', icon: '📑', label: 'รายงานลูกหนี้ 8 รูปแบบ' },
  { page: 'fdhImport', icon: '📥', label: 'ดึงสถานะเคลม FDH' },
  { page: 'fdhClaimDetail', icon: '📄', label: 'รายละเอียดเคลม FDH' },
  { page: 'repstm', icon: '🧾', label: 'นำเข้า REP/STM' },
  { page: 'repstmDownload', icon: '📂', label: 'ดาวน์โหลดไฟล์ REP/STM/INV' },
  { page: 'repstmManage', icon: '🗃️', label: 'จัดการฐานข้อมูล REP/STM' },
  { page: 'sssExport', icon: '📦', label: 'ส่งออก SSOP (ประกันสังคม)' },
  { page: 'sssRepStm', icon: '📥', label: 'REP/STM ประกันสังคม' },
  { page: 'drugCatalog', icon: '💊', label: 'จัดทำ DrugCatalog (สกส./สปสช.)' },
  { page: 'authenSync', icon: '🪪', label: 'ตรวจสอบ Authen สปสช.' },
  { page: 'ktbApproveCode', icon: '🏦', label: 'นำเข้า Approve Code KTB (EDC)' },
  { page: 'preValidator', icon: '✅', label: 'ตรวจความพร้อม 16 แฟ้ม' },
  { page: 'dailyClaimMonitor', icon: '📡', label: 'มอนิเตอร์งานเคลมรายวัน & ย้อนหลัง' },
  { page: 'rightsServiceDashboard', icon: '🏥', label: 'แดชบอร์ดสิทธิรับบริการ (OPD/IPD & AdjRW)' },
  { page: 'workQueue', icon: '📋', label: 'คิวงานส่งตรวจ' },
  { page: 'rejectTracking', icon: '🔴', label: 'ติดตามเคส Reject' },
  { page: 'uuc1Tracking', icon: '📌', label: 'เคสบัตรทองรอเบิก (UUC1)' },
  { page: 'receivable', icon: '💼', label: '1. ตั้งลูกหนี้ประจำเดือน & ปรับปรุงสิทธิ' },
  { page: 'receivableSettlement', icon: '💳', label: '2. รับชำระ & ตัดลูกหนี้ (STM / กองทุน / SMT)' },
  { page: 'receivableAdjustment', icon: '📑', label: 'ปรับปรุง/เปลี่ยนสิทธิย้อนหลัง (รวมในหน้า 1)' },
  { page: 'arTrialBalance', icon: '📒', label: '3. งบทดลอง & ทะเบียนคุมลูกหนี้' },
  { page: 'reconciliation', icon: '🔄', label: 'กระทบยอด REP/STM' },
  { page: 'stmZeroAudit', icon: '🔎', label: 'ตรวจ STM / REP ยอด 0' },
  { page: 'repSheetZeroAudit', icon: '📄', label: 'ตรวจ REP Data Sheet 0' },
  { page: 'repDailySummary', icon: '📊', label: 'สรุป REP รายวัน' },
  { page: 'ppfsBenchmark', icon: '📈', label: 'เทียบยอดจัดสรร PPFS' },
  { page: 'ppfsVisitMatch', icon: '🔎', label: 'จับคู่บริการ PPFS' },
  { page: 'executiveMonitor', icon: '🏛️', label: 'มอนิเตอร์ผู้บริหาร (สิทธิ x บริการ)' },
  { page: 'claimChannelHub', icon: '🗺️', label: 'แผนผัง 28 ช่องทางเคลม & เปรียบเทียบรายเดือน' },
  { page: 'insuranceOverview', icon: '🧭', label: 'ภาพรวมประกันสุขภาพ' },
  { page: 'accountingRevenueBudget', icon: '🧮', label: 'รายงานบัญชี / ประมาณการรายได้' },
  { page: 'smtBudget', icon: '🏦', label: 'ตัดลูกหนี้ SMT / e-Budget' },
  { page: 'misCompare', icon: '📊', label: 'เทียบ MIS HOS vs STM/SMT' },
  { page: 'hsubPayment', icon: '🏥', label: 'พึงจ่าย รพ.สต. (H-Sub)' },
  { page: 'pcuHerbal', icon: '🌿', label: 'จ่ายยาสมุนไพร 46 รายการ (รพ.สต.)' },
  { page: 'pcuPayout', icon: '💳', label: 'คำนวณจ่ายเงิน รพ.สต.' },
  { page: 'pcuCaseCost', icon: '📦', label: 'จำนวน Case & ราคาทุน (รพ.สต.)' },
  { page: 'unitCostProfit', icon: '⚖️', label: 'คำนวณต้นทุน & กำไรขาดทุนรายหน่วย' },
  { page: 'ucOutsideCup', icon: '🏥', label: 'UC นอก CUP (WALKIN)' },
  { page: 'dentalAudit', icon: '🦷', label: 'ตรวจสอบงานห้องฟัน' },
  { page: 'repDeny', icon: '⚠️', label: 'รายการติด C / ปฏิเสธจ่าย' },
  { page: 'eclaimUuc2', icon: '🚫', label: 'นำเข้าติด C ส่ง UUC2 (ไม่ประสงค์เบิก)' },
  { page: 'admin', icon: '📊', label: 'Dashboard ภาพรวม' },
  { page: 'memberAdmin', icon: '👥', label: 'สมาชิกและสิทธิ์เมนู' },
  { page: 'fundFdh', icon: '📤', label: 'กองทุน FDH / e-Claim' },
  { page: 'fund43', icon: '🗂️', label: 'กองทุน 43 แฟ้ม' },
  { page: 'fundKtb', icon: '🏦', label: 'กองทุน KTB / NTIP' },
  { page: 'fundOther', icon: '🧩', label: 'กองทุนอื่นๆ' },
  { page: 'specific', icon: '🎯', label: 'กองทุนเฉพาะ (FDH / 43 / KTB / อื่นๆ)' },
  { page: 'monitor', icon: '📈', label: 'มอนิเตอร์กองทุน & Fee Schedule' },
  { page: 'fsMonitor', icon: '💰', label: 'มอนิเตอร์ Fee Schedule' },
  { page: 'revenueOpportunity', icon: '🧭', label: 'โอกาสสร้างรายได้' },
  { page: 'mophDmht', icon: '🧪', label: 'MOPH DMHT' },
  { page: 'mophVaccine', icon: '💉', label: 'MOPH Vaccine' },
  { page: 'icd9Lookup', icon: '🔍', label: 'ค้นหารหัสหัตถการ ICD-9' },
  { page: 'guide', icon: '📚', label: 'คู่มือกองทุน', soft: true },
];

export const toolNavGroups: NavGroup[] = [
  { label: 'นำเข้า/ตรวจสิทธิ', icon: '📥', pages: ['authenSync', 'ktbApproveCode', 'fdhImport', 'fdhClaimDetail', 'preValidator'] },
  { label: 'ติดตามงาน', icon: '🔎', pages: ['dailyClaimMonitor', 'workQueue', 'rejectTracking', 'uuc1Tracking', 'repDeny', 'eclaimUuc2', 'collaboration'] },
  { label: 'REP/STM & กระทบยอด', icon: '🧾', pages: ['repstm', 'repstmDownload', 'reconciliation', 'stmZeroAudit', 'repDailySummary'] },
  { label: 'ทะเบียนลูกหนี้ค่ารักษา', icon: '💰', pages: ['receivable', 'receivableSettlement', 'arTrialBalance', 'officialReceivable', 'receivableStandardReport'] },
  { label: 'การเงิน รพ.สต. & ต้นทุน', icon: '🏥', pages: ['hsubPayment', 'pcuHerbal', 'pcuPayout', 'pcuCaseCost', 'unitCostProfit', 'misCompare', 'accountingRevenueBudget'] },
  { label: 'กองทุนเฉพาะ', icon: '🎯', pages: ['specific', 'monitor', 'dentalAudit', 'mophDmht', 'mophVaccine'] },
  { label: 'ประกันสังคม', icon: '🔵', pages: ['sssExport', 'sssRepStm', 'drugCatalog'] },
  { label: 'ผู้บริหาร/วิเคราะห์', icon: '📊', pages: ['rightsServiceDashboard', 'dailyClaimMonitor', 'claimChannelHub', 'executiveMonitor', 'insuranceOverview', 'misCompare', 'admin', 'aiReports', 'hospitalReports', 'ssjRawServ', 'annualCheckupReport', 'revenueOpportunity', 'ppfsBenchmark', 'ppfsVisitMatch', 'ucOutsideCup'] },
  { label: 'ระบบ/อ้างอิง', icon: '⚙️', pages: ['memberAdmin', 'repstmManage', 'icd9Lookup', 'guide'] },
];

const groupPages = (...labels: string[]): AppPage[] =>
  toolNavGroups.filter((group) => labels.includes(group.label)).flatMap((group) => group.pages);

const claimPages: AppPage[] = ['staff', 'fdh', 'ipd', 'ipdExport', 'ipdClaimMonitor', 'nhsoClose'];

/** ชุดสิทธิ์สำเร็จรูปสำหรับกลุ่มผู้ใช้ — กดเลือกในหน้าจัดการสมาชิก แล้วปรับรายเมนูต่อได้ */
export const rolePresets: Array<{ key: string; label: string; pages: AppPage[] }> = [
  {
    key: 'claim',
    label: '🏥 เจ้าหน้าที่เคลม',
    pages: [...claimPages, ...groupPages('นำเข้า/ตรวจสิทธิ', 'ติดตามงาน'), 'icd9Lookup', 'guide'],
  },
  {
    key: 'audit',
    label: '👩‍⚕️ พยาบาลตรวจการเบิก (UR / Audit)',
    pages: [
      ...claimPages,
      'preValidator',
      'workQueue',
      'rejectTracking',
      'uuc1Tracking',
      'repDeny',
      'eclaimUuc2',
      'collaboration',
      'stmZeroAudit',
      'repDailySummary',
      'reconciliation',
      'dentalAudit',
      'mophDmht',
      'mophVaccine',
      'ucOutsideCup',
      'icd9Lookup',
      'guide',
    ],
  },
  {
    key: 'stat',
    label: '📊 เวชสถิติและรหัสโรค',
    pages: [
      ...claimPages,
      'preValidator',
      'icd9Lookup',
      'ppfsVisitMatch',
      'ppfsBenchmark',
      'reconciliation',
      'stmZeroAudit',
      'repSheetZeroAudit',
      'guide',
    ],
  },
  {
    key: 'finance',
    label: '💰 การเงิน/บัญชีลูกหนี้',
    pages: [...groupPages('REP/STM & กระทบยอด', 'ทะเบียนลูกหนี้ค่ารักษา', 'การเงิน รพ.สต. & ต้นทุน'), 'claimChannelHub', 'executiveMonitor', 'insuranceOverview', 'guide'],
  },
  {
    key: 'dental',
    label: '🦷 เจ้าหน้าที่ทันตกรรม',
    pages: ['dentalAudit', 'specific', 'ucOutsideCup', 'guide'],
  },
  {
    key: 'executive',
    label: '📈 ผู้บริหารและวิเคราะห์',
    pages: [...groupPages('ผู้บริหาร/วิเคราะห์'), 'receivableStandardReport', 'accountingRevenueBudget', 'guide'],
  },
  {
    key: 'insurance',
    label: '🛡️ ประกันสุขภาพ (ครอบคลุมครบวงจร)',
    pages: [
      ...claimPages,
      ...groupPages('นำเข้า/ตรวจสิทธิ', 'ติดตามงาน', 'REP/STM & กระทบยอด', 'กองทุนเฉพาะ', 'ประกันสังคม'),
      'claimChannelHub',
      'executiveMonitor',
      'icd9Lookup',
      'guide',
    ],
  },
  {
    key: 'pcu',
    label: '🏡 รพ.สต. (หน่วยบริการปฐมภูมิ)',
    pages: [
      'staff',
      'fdh',
      'nhsoClose',
      'authenSync',
      'fdhImport',
      'fdhClaimDetail',
      'preValidator',
      'workQueue',
      'rejectTracking',
      'uuc1Tracking',
      'repstm',
      'reconciliation',
      'stmZeroAudit',
      'repSheetZeroAudit',
      'repDailySummary',
      'repDeny',
      'eclaimUuc2',
      'specific',
      'mophDmht',
      'mophVaccine',
      'ppfsVisitMatch',
      'ppfsBenchmark',
      'hsubPayment',
      'pcuHerbal',
      'pcuPayout',
      'pcuCaseCost',
      'unitCostProfit',
      'icd9Lookup',
      'guide',
    ],
  },
];

export const allMenuItems: NavItem[] = [
  ...primaryNavItems,
  ...toolNavItems,
  { page: 'settings', icon: '⚙️', label: 'ตั้งค่าระบบ' },
];

export const allMenuPages = allMenuItems.map((item) => item.page);

export const menuLabelByPage = allMenuItems.reduce<Record<string, string>>((acc, item) => {
  acc[item.page] = item.label;
  return acc;
}, {});

export const adminOnlyPages: AppPage[] = ['settings', 'repstmManage', 'memberAdmin'];
