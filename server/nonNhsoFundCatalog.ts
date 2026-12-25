import { OFFICIAL_CHART_OF_ACCOUNTS_54, normalizeAccountCode } from './officialReceivableConstants.js';
import type { ReceivableRightMapping } from './receivableMapping.js';

export type NonNhsoFundCategory =
  | 'ACT'
  | 'SSS'
  | 'GOV'
  | 'INSURANCE'
  | 'FOREIGN'
  | 'INTER_HOSP'
  | 'OTHER';

export interface NonNhsoFundDefinition {
  key: string;
  name: string;
  shortName: string;
  icon: string;
  category: NonNhsoFundCategory;
  description: string;
  claimChannel: string;
  debtorCodes: string[];
  hipdataCodes?: string[];
  nameKeywords?: string[];
  excludeNameKeywords?: string[];
  maxPerCaseAmount?: number;
  defaultReferencePrefix: string;
}

export const NON_NHSO_FUND_CATALOG: NonNhsoFundDefinition[] = [
  {
    key: 'ACT_RVP',
    name: 'พ.ร.บ. คุ้มครองผู้ประสบภัยจากรถ',
    shortName: 'พ.ร.บ. รถ',
    icon: '🚗',
    category: 'ACT',
    description:
      'ค่ารักษาผู้ประสบภัยจากรถ (วงเงินเบื้องต้น 30,000 บาท / สูงสุด 80,000 บาท) ส่งเบิกผ่านระบบ e-Claim บริษัทกลางฯ หรือวางบิลบริษัทประกันภัย/กองทุนทดแทนผู้ประสบภัย (คปภ.)',
    claimChannel: 'บริษัทกลางฯ (RVP e-Claim) / บริษัทประกันภัย / คปภ.',
    debtorCodes: ['1102050102.602', '1102050102.603'],
    hipdataCodes: ['INS', 'A9'],
    defaultReferencePrefix: 'RVP-',
  },
  {
    key: 'SSS_DENTAL',
    name: 'ประกันสังคม ทันตกรรม (900 บ./ปี)',
    shortName: 'สปส. ทันตกรรม',
    icon: '🦷',
    category: 'SSS',
    description:
      'บริการทันตกรรมผู้ประกันตน (อุดฟัน ถอนฟัน ขูดหินปูน ผ่าฟันคุด) เบิกตามจ่ายจริงไม่เกิน 900 บาท/คน/ปี ผ่านระบบ e-Claim ทันตกรรมประกันสังคม/SSOP',
    claimChannel: 'สำนักงานประกันสังคม (ระบบทันตกรรม 900 บ. / SSOP)',
    debtorCodes: ['1102050101.307'],
    nameKeywords: ['ทันตกรรม', 'dental'],
    maxPerCaseAmount: 900,
    defaultReferencePrefix: 'SSSD-',
  },
  {
    key: 'SSS_OUT_NET',
    name: 'ประกันสังคม นอกเครือข่าย / ฉุกเฉิน 72 ชม.',
    shortName: 'สปส. นอกเครือข่าย',
    icon: '🚑',
    category: 'SSS',
    description:
      'กรณีผู้ประกันตนเข้ารักษาฉุกเฉินหรือเจ็บป่วยวิกฤต 72 ชั่วโมงแรก หรือบริการค่าใช้จ่ายสูงนอกโรงพยาบาลตามสิทธิ ส่งเบิกผ่านระบบ SSOP / สำนักงานประกันสังคมจังหวัด',
    claimChannel: 'สำนักงานประกันสังคม (SSOP นอกเครือข่าย / ฉุกเฉิน 72 ชม. / ค่าใช้จ่ายสูง)',
    debtorCodes: [
      '1102050101.303',
      '1102050101.304',
      '1102050101.308',
      '1102050101.309',
      '1102050101.310',
      '1102050102.301',
      '1102050102.302',
    ],
    defaultReferencePrefix: 'SSSO-',
  },
  {
    key: 'SSS_WCF',
    name: 'กองทุนเงินทดแทน & สปส. ในเครือข่าย/ทุพพลภาพ',
    shortName: 'เงินทดแทน / สปส.',
    icon: '🦺',
    category: 'SSS',
    description:
      'ค่ารักษาลูกจ้างประสบอันตรายหรือเจ็บป่วยเนื่องจากการทำงาน (กองทุนเงินทดแทน กท.44) ผู้ประกันตนทุพพลภาพ และรายการตามจ่าย/บริการเฉพาะของประกันสังคมในเครือข่าย',
    claimChannel: 'สำนักงานประกันสังคม (กองทุนเงินทดแทน / สปส. พื้นที่)',
    debtorCodes: ['1102050101.307', '1102050101.301', '1102050101.302'],
    excludeNameKeywords: ['ทันตกรรม', 'dental'],
    defaultReferencePrefix: 'WCF-',
  },
  {
    key: 'OFC_LGO',
    name: 'จ่ายตรงกรมบัญชีกลาง (OFC) & อปท. (LGO)',
    shortName: 'กรมบัญชีกลาง/อปท.',
    icon: '🏛️',
    category: 'GOV',
    description:
      'สิทธิข้าราชการ/ลูกจ้างประจำจ่ายตรง (OFC/CSCD), กองทุนฟื้นฟูเกษตรกร, กกต. และสิทธิข้าราชการส่วนท้องถิ่น (อปท./กทม./พัทยา) ที่รับโอนเงินชดเชยแยกจาก สปสช.',
    claimChannel: 'กรมบัญชีกลาง (CSCD/OFC) / กองทุน อปท. (LGO/BKK/PTY)',
    debtorCodes: [
      '1102050101.401',
      '1102050101.402',
      '1102050102.801',
      '1102050102.802',
      '1102050102.803',
      '1102050102.804',
    ],
    defaultReferencePrefix: 'OFC-',
  },
  {
    key: 'AGENCY_BILL',
    name: 'เบิกต้นสังกัด / รัฐวิสาหกิจ / หน่วยงานอื่น',
    shortName: 'เบิกต้นสังกัด',
    icon: '🏢',
    category: 'GOV',
    description:
      'พนักงานรัฐวิสาหกิจ (เช่น การรถไฟฯ กฟผ. ปตท.), องค์การมหาชน, ทหาร/ตำรวจ/ข้าราชการเบิกต้นสังกัด (กง.ส./หนังสือรับรอง) และหน่วยงานภาครัฐที่มีข้อตกลงวางบิลตรง',
    claimChannel: 'วางบิลหน่วยงานต้นสังกัด / รัฐวิสาหกิจ / ใบแจ้งหนี้รายงวด',
    debtorCodes: ['1102050102.108', '1102050102.109', '1102050102.110', '1102050102.111'],
    hipdataCodes: ['A2', 'SRT'],
    defaultReferencePrefix: 'AGN-',
  },
  {
    key: 'PRIVATE_INS',
    name: 'ประกันสุขภาพเอกชน / ประกันชีวิต / PA',
    shortName: 'ประกันเอกชน/PA',
    icon: '🛡️',
    category: 'INSURANCE',
    description:
      'ผู้ป่วยใช้สิทธิประกันสุขภาพกลุ่ม/รายเดี่ยว ประกันชีวิต ประกันอุบัติเหตุส่วนบุคคล (PA) ประกันอุบัติเหตุนักเรียน หรือลูกหนี้ค้างชำระรอวางบิลบริษัทประกัน',
    claimChannel: 'วางบิลบริษัทประกันภัย / TPA / แฟกซ์เคลม',
    debtorCodes: ['1102050102.106', '1102050102.107'],
    hipdataCodes: ['CSH'],
    nameKeywords: ['ประกัน', 'ชีวิต', 'pa', 'ชำระเงิน'],
    defaultReferencePrefix: 'INS-',
  },
  {
    key: 'ALIEN_FUND',
    name: 'แรงงานต่างด้าว (ประกันสุขภาพคนต่างด้าว)',
    shortName: 'แรงงานต่างด้าว',
    icon: '🛂',
    category: 'FOREIGN',
    description:
      'ผู้รับบริการแรงงานต่างด้าวขึ้นทะเบียนบัตรประกันสุขภาพ กองทุนประกันสุขภาพคนต่างด้าว (กบร./สธ.) ทั้งใน CUP นอก CUP และกลุ่มเบิกจากส่วนกลาง สธ.',
    claimChannel: 'กองเศรษฐกิจสุขภาพและหลักประกันสุขภาพ สป.สธ. / สสจ.',
    debtorCodes: [
      '1102050101.501',
      '1102050101.502',
      '1102050101.503',
      '1102050101.504',
      '1102050101.505',
      '1102050101.506',
    ],
    hipdataCodes: ['NRD'],
    defaultReferencePrefix: 'ALN-',
  },
  {
    key: 'STP_STATELESS',
    name: 'บุคคลที่มีปัญหาสถานะและสิทธิ (ท.99 / STP)',
    shortName: 'ท.99 / STP',
    icon: '🪪',
    category: 'FOREIGN',
    description:
      'บุคคลที่มีปัญหาสถานะและสิทธิ (ท.99) บุคคลไร้รัฐ/ไร้สัญชาติ กองทุนคืนสิทธิคนไทย เบิกจ่ายจากกองเศรษฐกิจสุขภาพฯ สป.สธ. หรือตามจ่ายระหว่างโรงพยาบาล',
    claimChannel: 'กองเศรษฐกิจสุขภาพและหลักประกันสุขภาพ สป.สธ. (ระบบเบิก ท.99)',
    debtorCodes: ['1102050101.701', '1102050101.702', '1102050101.703', '1102050101.704'],
    hipdataCodes: ['STP'],
    defaultReferencePrefix: 'STP-',
  },
  {
    key: 'INTER_HOSP',
    name: 'เรียกเก็บระหว่างโรงพยาบาล (OP Refer / ตามจ่าย)',
    shortName: 'ตามจ่าย/Refer',
    icon: '🏥',
    category: 'INTER_HOSP',
    description:
      'ลูกหนี้ค่ารักษาส่งต่อระหว่างหน่วยบริการ (OP Refer ตามจ่ายในจังหวัด/ต่างจังหวัด, นอก CUP ในสังกัด/นอกสังกัด สธ.) ที่วางบิลเรียกเก็บระหว่างโรงพยาบาลโดยตรง',
    claimChannel: 'วางบิลเรียกเก็บระหว่างโรงพยาบาล / สสจ. (OP Refer / ตามจ่าย)',
    debtorCodes: ['1102050101.203', '1102050101.204', '1102050101.222', '1102050102.201'],
    defaultReferencePrefix: 'REF-',
  },
  {
    key: 'EMS_CHECKUP',
    name: 'EMS 1669 & ตรวจสุขภาพ/สิ่งส่งตรวจหน่วยงาน',
    shortName: 'EMS / ตรวจสุขภาพ',
    icon: '🩺',
    category: 'OTHER',
    description:
      'เงินชดเชยระบบปฏิบัติการการแพทย์ฉุกเฉิน (สพฉ. / ITEMS 1669) ค่าตรวจสุขภาพประจำปีหน่วยงานภาครัฐ/เอกชน และค่าสิ่งส่งตรวจทางห้องปฏิบัติการ',
    claimChannel: 'สพฉ. (ITEMS 1669) / วางบิลตรวจสุขภาพ-Lab หน่วยงาน',
    debtorCodes: [
      '1102050101.109',
      '1102050101.102',
      '1102050101.103',
      '1102050102.102',
      '1102050102.103',
    ],
    defaultReferencePrefix: 'EMS-',
  },
];

const OFFICIAL_ACCOUNT_BY_CODE = new Map<string, string>(
  OFFICIAL_CHART_OF_ACCOUNTS_54.map((account) => [normalizeAccountCode(account.code), account.name])
);

export const getNonNhsoFundByKey = (key: string): NonNhsoFundDefinition | undefined => {
  const normalized = String(key || '').trim().toUpperCase();
  return NON_NHSO_FUND_CATALOG.find((fund) => fund.key === normalized);
};

export const getOfficialDebtorAccountName = (code?: string | null): string => {
  const normalized = normalizeAccountCode(String(code || '').trim());
  if (!normalized) return '';
  return OFFICIAL_ACCOUNT_BY_CODE.get(normalized) || '';
};

export const resolveFundMappings = (
  fundKey: string,
  mappings: ReceivableRightMapping[]
): ReceivableRightMapping[] => {
  const fund = getNonNhsoFundByKey(fundKey);
  if (!fund) return [];

  const debtorCodeSet = new Set(fund.debtorCodes.map((code) => normalizeAccountCode(code)));
  const hipdataSet = new Set((fund.hipdataCodes || []).map((code) => code.trim().toUpperCase()));
  const includeKeywords = (fund.nameKeywords || []).map((kw) => kw.toLowerCase());
  const excludeKeywords = (fund.excludeNameKeywords || []).map((kw) => kw.toLowerCase());

  return mappings.filter((mapping) => {
    const toParent = (code: string): string => {
      const parts = code.split('.');
      return parts.length > 2 ? parts.slice(0, 2).join('.') : code;
    };
    const opdCode = toParent(normalizeAccountCode(mapping.debtor_opd));
    const ipdCode = toParent(normalizeAccountCode(mapping.debtor_ipd));
    const hipdata = String(mapping.hipdata_code || '').trim().toUpperCase();
    const combinedName = `${mapping.hosxp_name || ''} ${mapping.finance_name || ''}`.toLowerCase();

    const matchesDebtor =
      (opdCode && debtorCodeSet.has(opdCode)) || (ipdCode && debtorCodeSet.has(ipdCode));
    const matchesHipdata = hipdataSet.size > 0 && hipdataSet.has(hipdata);

    if (!matchesDebtor && !matchesHipdata) {
      return false;
    }

    if (includeKeywords.length > 0 && !includeKeywords.some((kw) => combinedName.includes(kw))) {
      return false;
    }

    if (excludeKeywords.length > 0) {
      // Apply exclusion specifically when sharing 1102050101.307 (e.g., dental vs WCF) or matching name
      if (excludeKeywords.some((kw) => combinedName.includes(kw))) {
        return false;
      }
    }

    return true;
  });
};

export interface ClaimDocRequirement {
  code: string;
  label: string;
  required: boolean;
  hint?: string;
}

export const TRANSFER_PROOF_DOC_TYPES: ClaimDocRequirement[] = [
  { code: 'TRANSFER_SLIP', label: 'สลิปโอนเงิน / หลักฐานเงินเข้าบัญชี', required: true },
  { code: 'REMITTANCE_ADVICE', label: 'หนังสือแจ้งโอนเงิน / Transfer Advice / Statement กองทุน', required: false },
  { code: 'CHEQUE_COPY', label: 'สำเนาเช็ค / ใบนำฝาก', required: false },
  { code: 'RECEIPT_COPY', label: 'สำเนาใบเสร็จรับเงินโรงพยาบาล', required: false },
  { code: 'OTHER', label: 'เอกสารประกอบการโอนอื่นๆ', required: false },
];

const ACT_RVP_DOC_CHECKLIST: ClaimDocRequirement[] = [
  { code: 'RVP_POLICY', label: 'สำเนาหน้ากรมธรรม์ พ.ร.บ. / ป้ายวงกลม', required: true },
  { code: 'RVP_POLICE_REPORT', label: 'บันทึกประจำวันตำรวจ (ปจว.)', required: true },
  { code: 'RVP_ID_CARD', label: 'สำเนาบัตรประชาชนผู้ประสบภัย / ใบขับขี่', required: true },
  { code: 'RVP_MED_CERT', label: 'ใบรับรองแพทย์ / สรุปประวัติการรักษา', required: true },
  { code: 'RVP_INVOICE', label: 'ใบแจ้งหนี้ / สรุปค่ารักษาพยาบาล', required: true },
  { code: 'RVP_CLAIM_FORM', label: 'แบบ บต. / หนังสือมอบอำนาจรับเงินแทน', required: true },
  { code: 'RVP_ECLAIM_REF', label: 'หลักฐานส่งเบิก RVP e-Claim / บริษัทกลางฯ', required: false },
  { code: 'OTHER', label: 'เอกสารขอเบิก พ.ร.บ. อื่นๆ', required: false },
];

const PRIVATE_INS_DOC_CHECKLIST: ClaimDocRequirement[] = [
  { code: 'INS_CLAIM_FORM', label: 'แบบฟอร์มเรียกร้องสินไหม (Claim Form)', required: true },
  { code: 'INS_MED_CERT', label: 'ใบรับรองแพทย์ / ใบความเห็นแพทย์', required: true },
  { code: 'INS_POLICY_CARD', label: 'สำเนาหน้ากรมธรรม์ / บัตรประกันสุขภาพ', required: true },
  { code: 'INS_ID_CARD', label: 'สำเนาบัตรประชาชนผู้เอาประกัน', required: true },
  { code: 'INS_CONSENT', label: 'หนังสือยินยอมเปิดเผยประวัติการรักษา', required: true },
  { code: 'INS_ITEMIZED_BILL', label: 'ใบแจ้งหนี้ / สรุปค่ารักษา (Itemized Bill)', required: true },
  { code: 'INS_FAX_APPROVAL', label: 'หนังสืออนุมัติ Fax Claim / GOP', required: false },
  { code: 'OTHER', label: 'เอกสารขอเบิกประกันชีวิต/สุขภาพอื่นๆ', required: false },
];

const DEFAULT_CLAIM_DOC_CHECKLIST: ClaimDocRequirement[] = [
  { code: 'CLAIM_REFERRAL', label: 'ใบส่งตัว / หนังสือรับรองสิทธิ / หนังสือต้นสังกัด', required: false },
  { code: 'CLAIM_MED_CERT', label: 'ใบรับรองแพทย์ / สรุปการรักษา', required: false },
  { code: 'CLAIM_BILL', label: 'ใบแจ้งหนี้ / ใบวางบิล', required: false },
  { code: 'CLAIM_ID_CARD', label: 'สำเนาบัตรประชาชน / พาสปอร์ต', required: false },
  { code: 'OTHER', label: 'เอกสารประกอบการขอเบิกอื่นๆ', required: false },
];

export const getClaimDocChecklistForFund = (fundKey: string): ClaimDocRequirement[] => {
  const key = String(fundKey || '').trim().toUpperCase();
  if (key === 'ACT_RVP') return ACT_RVP_DOC_CHECKLIST;
  if (key === 'PRIVATE_INS') return PRIVATE_INS_DOC_CHECKLIST;
  return DEFAULT_CLAIM_DOC_CHECKLIST;
};
