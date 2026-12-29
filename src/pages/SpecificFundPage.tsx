import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { postFdhSubmission } from '../services/fdhSubmission';
import * as XLSX from 'xlsx';
import { DetailModal } from '../components/DetailModal';
import { RepStmVisitModal } from '../components/RepStmVisitModal';
import type { CheckRecord } from '../mockData';
import businessRules from '../config/business_rules.json';
import { FUND_DEFINITIONS, type FundDefinition } from '../config/fundDefinitions';
import { getAnemiaRuleBand, getFundRule } from '../config/fundRuleCatalog';
import { formatPalliativeIcd10, PALLIATIVE_DIAGNOSIS_CODE_COUNT, PALLIATIVE_DIAGNOSIS_GROUPS } from '../config/palliativeDiagnosisCatalog';
import { formatLocalDateInput } from '../utils/dateUtils';
import { consumeDashboardNavigation } from '../utils/navigationState';
import { buildFdhClaimProgress, hasFdhSubmissionData } from '../utils/fdhClaimProgress';
import { reviewPalliativeCareVisit } from '../utils/palliativeCareReview';
import { evaluateFamilyPlanningEvidence, FAMILY_PLANNING_SERVICE_RULES } from '../utils/familyPlanningRules';
import { filterSpecificFundRows } from '../utils/specificFundRules';
import { evaluateHerbalMedicationMatch, isHerbalFundRight, HERBAL_MEDICATION_RULES } from '../utils/herbalMedicationRules';
import { fetchAppSettings } from '../services/hosxpService';
import {
    ANC_DENTAL_CLEAN_PROCEDURE_CODES,
    ANC_DENTAL_CLEAN_ICD9,
    ANC_DENTAL_EXAM_PROCEDURE_CODES,
    ANC_DENTAL_EXAM_ICD9,
    hasMatchingDentalProcedureIcd9,
} from '../utils/ancDentalRules';

const FALLBACK_FUND_DEFINITIONS: FundDefinition[] = [
    { id: 'palliative', name: 'Palliative Care', description: 'ผู้ป่วยระยะประคับประคอง' },
    { id: 'telemedicine', name: 'Telemedicine', description: 'บริการแพทย์ทางไกล / Telemed' },
    { id: 'change_right', name: 'เปลี่ยนสิทธิทันที (HC16)', description: 'นโยบายย้ายหน่วยบริการเกิดสิทธิทันที (UCAE = C)' },
    { id: 'drugp', name: 'ส่งยาไปรษณีย์', description: 'ยา EMS / ส่งยาถึงบ้าน' },
    { id: 'herb', name: 'สมุนไพร / ยาไทย', description: 'รายการสมุนไพรและยาไทย' },
    { id: 'knee', name: 'ยาพอกเข่า', description: 'บริการพอกเข่าในชุดข้อมูล 43 แฟ้ม' },
    { id: 'instrument', name: 'อวัยวะเทียม', description: 'วัสดุ/อุปกรณ์เบิกได้' },
    { id: 'preg_test', name: 'ตรวจครรภ์ (UPT)', description: 'คัดกรองการตั้งครรภ์' },
    { id: 'anc', name: 'ANC Visit', description: 'ตรวจครรภ์คุณภาพ / ฝากครรภ์' },
    { id: 'anc_ultrasound', name: 'ANC Ultrasound', description: 'อัลตราซาวนด์ระหว่างตั้งครรภ์' },
    { id: 'anc_lab_1', name: 'ANC Lab 1', description: 'ห้องแล็บชุดที่ 1 ของ ANC' },
    { id: 'anc_lab_2', name: 'ANC Lab 2', description: 'ห้องแล็บชุดที่ 2 ของ ANC' },
    { id: 'postnatal_care', name: 'ดูแลหลังคลอด', description: 'ติดตาม/ตรวจหลังคลอด' },
    { id: 'postnatal_supplements', name: 'เสริมธาตุเหล็กหลังคลอด', description: 'ยาเสริมธาตุเหล็กหลังคลอด' },
    { id: 'fluoride', name: 'เคลือบฟลูออไรด์', description: 'ทันตกรรมป้องกันฟันผุ' },
    { id: 'fp', name: 'วางแผนครอบครัว', description: 'บริการคุมกำเนิดและวางแผนครอบครัว' },
    { id: 'contraceptive_pill', name: 'ยาเม็ดคุมกำเนิด', description: 'Anna / Lynestrenol / ยาคุมฉุกเฉิน' },
    { id: 'condom', name: 'ยาฉีดคุมกำเนิด', description: 'ADP FP003_4 อัตรา 60 บาท' },
    { id: 'cacervix', name: 'คัดกรองมะเร็งปากมดลูก', description: 'Pap smear / Cervix screening' },
    { id: 'er_emergency', name: 'ฉุกเฉิน (ER)', description: 'ผู้ป่วยฉุกเฉินและนอกเขต' },
    { id: 'fpg_screening', name: 'คัดกรองเบาหวาน', description: 'FPG / เบาหวาน' },
    { id: 'cholesterol_screening', name: 'คัดกรองหัวใจหลอดเลือด', description: 'Total Cholesterol และ HDL อายุ 45-70 ปี' },
    { id: 'anemia_screening', name: 'คัดกรองโลหิตจาง', description: 'หญิง 13-24 ปี (ไม่ตั้งครรภ์) CBC+Z138 / เด็ก Hb-Hct+Z130 + 13001' },
    { id: 'syphilis_screening_male', name: 'คัดกรองซิฟิลิส (ชาย)', description: 'ประชาชนทั่วไปเพศชาย + Lab/บริการ 36003 หรือ 36006' },
    { id: 'iron_supplement', name: 'เสริมธาตุเหล็ก', description: 'ยาเสริมธาตุเหล็ก' },
    { id: 'ferrokid_child', name: 'เสริมธาตุเหล็กเด็ก (Ferrokid)', description: 'กองทุนเด็ก 6-12 เดือน (PP-B FS)' },
    { id: 'mental_health_counselling', name: 'ปรึกษาสุขภาพจิต', description: 'อายุ 12 ปีขึ้นไป + ST-5/9Q + counselling' },
    { id: 'gender_affirming_hormone', name: 'ฮอร์โมนยืนยันเพศสภาพ', description: 'KTB/VMI + hormone protocol' },
    { id: 'latent_tb_screening', name: 'คัดกรอง Latent TB', description: 'IGRA / NTIP/TB Data Hub' },
    { id: 'osteoporosis_screening', name: 'คัดกรองกระดูกพรุน', description: 'หญิง 60 ปีขึ้นไป + FRAX/DXA/BMD' },
    { id: 'autism_tdas_screening', name: 'คัดกรอง TDAS', description: 'เด็ก 12-60 เดือน + TDAS' },
    { id: 'chemo', name: 'เคมีบำบัด', description: 'ผู้ป่วยเคมีบำบัด' },
    { id: 'hepc', name: 'ไวรัสตับอักเสบซี', description: 'เกิดก่อน พ.ศ.2535 + Z11.5 + Anti-HCV' },
    { id: 'hepb', name: 'ไวรัสตับอักเสบบี', description: 'เกิดก่อน พ.ศ.2535 + Z11.5 + HBsAg' },
    { id: 'rehab', name: 'ฟื้นฟูสมรรถภาพ', description: 'งานฟื้นฟู / กายภาพ' },
    { id: 'crrt', name: 'ฟอกเลือด (CRRT)', description: 'ผู้ป่วยฟอกเลือด / ไต' },
    { id: 'robot', name: 'ผ่าตัดหุ่นยนต์', description: 'Robotic surgery' },
    { id: 'proton', name: 'รังสีรักษา (Proton)', description: 'ฉายแสงโปรตอน' },
    { id: 'cxr', name: 'อ่านฟิล์ม CXR', description: 'อ่านฟิล์มทรวงอก' },
    { id: 'clopidogrel', name: 'Clopidogrel', description: 'ยาต้านเกล็ดเลือด' },
    { id: 'ttm_massage', name: 'นวดไทยเพื่อการรักษา', description: 'บริการนวดรักษา 43 แฟ้ม (900-78-1x)' },
    { id: 'ttm_compress', name: 'ประคบสมุนไพร', description: 'บริการประคบสมุนไพร 43 แฟ้ม (900-78-20)' },
    { id: 'ttm_steam', name: 'อบไอน้ำสมุนไพร', description: 'บริการอบไอน้ำสมุนไพร 43 แฟ้ม (900-78-00)' },
    { id: 'ttm_postnatal', name: 'ฟื้นฟูมารดาหลังคลอด', description: 'ทับหม้อเกลือ/ประคบหลังคลอด 43 แฟ้ม (900-77-xx)' },
    { id: 'fecal_fit_test', name: 'คัดกรองมะเร็งลำไส้ใหญ่ (Fit Test)', description: 'ตรวจ Fit Test อายุ 50-70 ปี + ADP 90005 (e-Claim)' },
    { id: 'ncd_screening', name: 'คัดกรองเบาหวาน/ความดัน', description: 'คัดกรองความเสี่ยง NCD 43 แฟ้ม (NCDSCREEN)' },
    { id: 'dspm_screening', name: 'คัดกรองพัฒนาการเด็ก', description: 'ตรวจพัฒนาการเด็ก DSPM/DAIM 43 แฟ้ม' },
    { id: 'retinopathy_screening', name: 'คัดกรองจอประสาทตาเบาหวาน', description: 'ตรวจจอประสาทตาเบาหวาน 43 แฟ้ม (1B0120)' },
    { id: 'foot_screening', name: 'คัดกรองสุขภาพเท้าเบาหวาน', description: 'ตรวจสุขภาพเท้าเบาหวาน 43 แฟ้ม' },
];

type ClaimChannelView = 'all' | 'fdh' | '43' | 'ktb' | 'other';

type DentalProcedureDisplay = {
    code: string;
    name: string;
};

const parseDentalProcedureDisplay = (value: unknown): DentalProcedureDisplay[] => {
    const raw = String(value || '').trim();
    if (!raw) return [];

    return raw
        .split(/\s*\|\s*/)
        .map((entry) => {
            const match = entry.trim().match(/^([A-Z0-9.]+)\s*(.*)$/i);
            return {
                code: match?.[1] || '',
                name: match?.[2] || entry.trim(),
            };
        })
        .filter((entry) => entry.code || entry.name);
};

const getDentalIcd9ForProcedure = (pairs: unknown, procedureCode: string) => String(pairs ?? '')
    .split(',')
    .map((pair) => pair.trim().split(':'))
    .find(([code]) => String(code || '').replace(/\./g, '').trim() === procedureCode.replace(/\./g, '').trim())?.[1]?.replace(/\./g, '').trim() || '';

const CHANNEL_VIEW_LABELS: Record<ClaimChannelView, { title: string; subtitle: string; empty: string }> = {
    all: {
        title: 'ตรวจสอบเงื่อนไขรายกองทุน/43 แฟ้ม',
        subtitle: 'แสดงรายการแยกตามเงื่อนไขการเบิกและความพร้อมข้อมูลส่งออก เช่น Palliative Care และบริการ 43 แฟ้ม',
        empty: 'ไม่มีเมนูกองทุนที่แสดง',
    },
    fdh: {
        title: 'ตรวจสอบรายการ FDH/e-Claim',
        subtitle: 'รวมรายการที่ต้องเตรียมส่งเบิกผ่าน FDH หรือ e-Claim โดยแยกจาก 43 แฟ้มและ MOPH Claim',
        empty: 'ไม่มีรายการ FDH/e-Claim ที่เปิดแสดง',
    },
    '43': {
        title: 'ตรวจสอบรายการ 43 แฟ้ม',
        subtitle: 'รวมรายการที่เน้นความครบของข้อมูลมาตรฐาน 43 แฟ้ม เช่น Dx, procedure และ visit linkage',
        empty: 'ไม่มีรายการ 43 แฟ้มที่เปิดแสดง',
    },
    ktb: {
        title: 'ตรวจสอบรายการ KTB/NTIP',
        subtitle: 'รวมรายการที่ FDHChecker ใช้ตรวจความครบก่อนนำไปบันทึกใน KTB, NTIP หรือ TB Data Hub',
        empty: 'ไม่มีรายการ KTB/NTIP ที่เปิดแสดง',
    },
    other: {
        title: 'ตรวจสอบรายการช่องทางอื่น',
        subtitle: 'รวมรายการที่มีระบบเฉพาะหรือ approval workflow แยกจาก FDH, 43 แฟ้ม และ MOPH Claim',
        empty: 'ไม่มีรายการช่องทางอื่นที่เปิดแสดง',
    },
};

const isFundInChannelView = (fund: FundDefinition, view: ClaimChannelView) => {
    if (view === 'all') return true;
    const channel = `${fund.claimChannel || ''} ${fund.recordingSystem || ''}`.toLowerCase();
    if (view === 'fdh') return channel.includes('fdh') || channel.includes('e-claim');
    if (view === '43') return channel.includes('43');
    if (view === 'ktb') return channel.includes('ktb') || channel.includes('ntip') || channel.includes('tb data hub');
    if (view === 'other') return channel.includes('อื่น') || channel.includes('renal') || channel.includes('approval') || channel.includes('vmi');
    return true;
};

interface SpecificFundPageProps {
    channelView?: ClaimChannelView;
    allowedFundIds?: string[] | null;
}

export const SpecificFundPage: React.FC<SpecificFundPageProps> = ({ channelView = 'all', allowedFundIds = null }) => {
    const [activeFund, setActiveFund] = useState('palliative');
    const todayStr = formatLocalDateInput();
    const [startDate, setStartDate] = useState(todayStr);
    const [endDate, setEndDate] = useState(todayStr);
    const [data, setData] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [selectedRecord, setSelectedRecord] = useState<CheckRecord | null>(null);
    const [repstmVisit, setRepstmVisit] = useState<any | null>(null);
    const [showIncompleteOnly, setShowIncompleteOnly] = useState(false);
    const [showRepCOnly, setShowRepCOnly] = useState(false);
    const [showPalliativeReviewOnly, setShowPalliativeReviewOnly] = useState(false);
    const [dashboardContextItems, setDashboardContextItems] = useState<string[]>([]);
    const [fundVisibility, setFundVisibility] = useState<Record<string, boolean>>({});
    const [exportingFundId, setExportingFundId] = useState<string | null>(null);
    const [trackingFdh, setTrackingFdh] = useState(false);
    const [trackProgress, setTrackProgress] = useState<{ done: number; total: number; updated: number; errors: number } | null>(null);
    const [trackResult, setTrackResult] = useState<{ success: boolean; message: string } | null>(null);
    const [kneeCompletingVn, setKneeCompletingVn] = useState<string | null>(null);
    const [kneeCompletionMessage, setKneeCompletionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [kneeProviders, setKneeProviders] = useState<Array<{ providerId: number; providerName: string; licenseNo: string }>>([]);
    const [kneeProviderId, setKneeProviderId] = useState('');
    const [ancDentalCompletingVn, setAncDentalCompletingVn] = useState<string | null>(null);
    const [ancDentalCompletionMessage, setAncDentalCompletionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [herbalCompletingVn, setHerbalCompletingVn] = useState<string | null>(null);
    const [herbalCompletionMessage, setHerbalCompletionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [fpgCompletingVn, setFpgCompletingVn] = useState<string | null>(null);
    const [fpgBulkCompleting, setFpgBulkCompleting] = useState(false);
    const [fpgCompletionMessage, setFpgCompletionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [ppfsCompletingVn, setPpfsCompletingVn] = useState<string | null>(null);
    const [ppfsBulkCompleting, setPpfsBulkCompleting] = useState(false);
    const [ppfsCompletionMessage, setPpfsCompletionMessage] = useState<{ fundId: string; kind: 'success' | 'warning'; text: string } | null>(null);
    const [changeRightCompletingVn, setChangeRightCompletingVn] = useState<string | null>(null);
    const [changeRightBulkCompleting, setChangeRightBulkCompleting] = useState(false);
    const [changeRightCompletionMessage, setChangeRightCompletionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [selectedVns, setSelectedVns] = useState<string[]>([]);
    const [submittingFdh, setSubmittingFdh] = useState(false);
    const [fdhSubmitResult, setFdhSubmitResult] = useState<{ kind: 'success' | 'error'; title: string; details?: string[] } | null>(null);
    const [deletingPalliativeVn, setDeletingPalliativeVn] = useState<string | null>(null);
    const [markingPalliativeHomeVn, setMarkingPalliativeHomeVn] = useState<string | null>(null);
    const [palliativeActionMessage, setPalliativeActionMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
    const [palliativeRestorableVisits, setPalliativeRestorableVisits] = useState<any[]>([]);
    const [showPalliativeRestoreModal, setShowPalliativeRestoreModal] = useState(false);
    const [isRestoringPalliative, setIsRestoringPalliative] = useState(false);
    const [restoringPalliativeVn, setRestoringPalliativeVn] = useState<string | null>(null);
    const rules = businessRules as any;
    const codes = rules.adp_codes as Record<string, string | string[]>;
    const siteSettings = rules.site_settings as {
        lab_costs?: { rules?: Array<{ key: string; label: string; adp_codes: string[]; cost: number }> };
    };

    const getCodeValue = (key: string, fallback: string) => {
        const value = codes[key];
        if (typeof value === 'string') return value;
        if (Array.isArray(value) && value.length > 0) return value[0];
        return fallback;
    };

    const telmedCode = getCodeValue('telmed', 'TELMED');
    const telmedExportCode = String(rules.project_codes?.ovstist_tele ?? '5').trim();
    const pregnancyCode = getCodeValue('pregnancy_test', '30014');
    const clopidogrelLabel = (siteSettings.lab_costs?.rules?.find(r => r.key === 'clopidogrel')?.label) || 'Clopidogrel';
    const funds: FundDefinition[] = (FUND_DEFINITIONS && FUND_DEFINITIONS.length > 0 ? FUND_DEFINITIONS : FALLBACK_FUND_DEFINITIONS);
    const visibleFunds = useMemo(
        () => funds.filter((fund) => (
            fundVisibility[fund.id] !== false
            && isFundInChannelView(fund, channelView)
            && (allowedFundIds === null || allowedFundIds.includes(fund.id))
        )),
        [allowedFundIds, channelView, fundVisibility, funds]
    );

    useEffect(() => {
        if (visibleFunds.length === 0) return;
        if (!visibleFunds.some((fund) => fund.id === activeFund)) {
            setActiveFund(visibleFunds[0].id);
        }
    }, [activeFund, visibleFunds]);

    const fetchFundDataByType = useCallback(async (fundId: string) => {
        const res = await fetch(`/api/hosxp/specific-funds?fundType=${fundId}&startDate=${startDate}&endDate=${endDate}`);
        const json = await res.json();
        if (!json.success) {
            throw new Error('ไม่สามารถดึงข้อมูลได้');
        }
        return filterSpecificFundRows(fundId, json.data as any[]);
    }, [startDate, endDate]);

    const fetchFundData = useCallback(async () => {
        if (!visibleFunds.some((fund) => fund.id === activeFund)) {
            setData([]);
            setLoading(false);
            setError(null);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const rows = await fetchFundDataByType(activeFund);
            setData(rows);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ');
        } finally {
            setLoading(false);
        }
    }, [activeFund, fetchFundDataByType, visibleFunds]);

    const handleKneeCompletion = useCallback(async (item: any, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const vn = String(item?.vn || '').trim();
        if (!vn || kneeCompletingVn) return;
        setKneeCompletingVn(vn);
        setKneeCompletionMessage(null);
        try {
            const previewResponse = await fetch(`/api/hosxp/knee-oppp-completion/${encodeURIComponent(vn)}`);
            const previewJson = await previewResponse.json();
            if (!previewResponse.ok || !previewJson.success) throw new Error(previewJson.error || 'ตรวจข้อมูลไม่สำเร็จ');
            const assessment = previewJson.assessment;
            if (assessment.ready) {
                setKneeCompletionMessage({ kind: 'success', text: `VN ${vn} ข้อมูลครบและพร้อมส่งออก 43 แฟ้มแล้ว` });
                return;
            }
            const manualConfirmation = Boolean(!assessment.canComplete && assessment.canCreateService);
            const creatingService = Boolean(manualConfirmation && !assessment.healthMedServiceId);
            if (!assessment.canComplete && !manualConfirmation) {
                setKneeCompletionMessage({
                    kind: 'warning',
                    text: `VN ${vn} ยังเติมอัตโนมัติไม่ได้: ${(assessment.blockers || []).join(' • ')}`,
                });
                return;
            }
            if (manualConfirmation && !kneeProviderId) {
                setKneeCompletionMessage({ kind: 'warning', text: 'กรุณาเลือกผู้ให้บริการแพทย์แผนไทยก่อนกดตรวจและเติม' });
                return;
            }

            const missing = [
                ...(assessment.missingDiagnoses || []).map((code: string) => `Diagnosis ${code}`),
                ...(assessment.missingOperations || []).map((code: string) => `หัตถการ ${code}`),
            ];
            const duplicates = (assessment.duplicateOperations || [])
                .map((item: { code: string; count: number }) => `หัตถการ ${item.code} จำนวน ${item.count} รายการ`);
            const legacy = (assessment.legacyOperations || [])
                .map((item: { code: string; count: number }) => `รหัสเดิมที่แสดงเป็น ${item.code} จำนวน ${item.count} รายการ`);
            const rebuildNotice = assessment.requiresOperationRebuild
                ? `\nพบข้อมูลผิดพลาดที่ต้องแทนที่:\n- ${[...duplicates, ...legacy].join('\n- ')}\n\nระบบจะลบเฉพาะรายการพอกเข่าเก่าของ VN นี้ แล้วสร้างชุดมาตรฐานใหม่อย่างละ 1 รายการ โดยไม่แตะข้อมูลส่วนอื่น\n`
                : '';
            const confirmed = window.confirm(
                `ยืนยันตรวจและแก้ไขข้อมูล VN ${vn}\n\n${creatingService ? 'ระบบจะสร้างรายการบริการแพทย์แผนไทยตามผู้ให้บริการที่เลือก\n' : manualConfirmation ? 'ระบบจะเชื่อมผู้ให้บริการที่เลือกกับรายการบริการเดิม\n' : ''}${rebuildNotice}${missing.length > 0 ? `รายการที่จะเพิ่มเฉพาะที่ยังไม่มี:\n- ${missing.join('\n- ')}\n\n` : ''}โปรดยืนยันว่าได้ตรวจเวชระเบียนแล้ว และผู้ป่วยได้รับกิจกรรมดังกล่าวจริง ระบบจะบันทึกประวัติการแก้ไขทุกครั้ง`,
            );
            if (!confirmed) return;

            const commitResponse = await fetch(`/api/hosxp/knee-oppp-completion/${encodeURIComponent(vn)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    confirmClinicalEvidence: true,
                    createMissingService: manualConfirmation,
                    providerId: manualConfirmation ? Number(kneeProviderId) : undefined,
                }),
            });
            const commitJson = await commitResponse.json();
            if (!commitResponse.ok || !commitJson.success) throw new Error(commitJson.error || 'เพิ่มข้อมูลไม่สำเร็จ');
            const result = commitJson.result;
            const inserted = [
                ...(result.rebuiltOperations ? [`ลบรายการพอกเข่าเดิม ${result.deletedOperations || 0} รายการและสร้างชุดใหม่`] : []),
                ...(result.createdHealthMedService ? ['สร้างบริการแพทย์แผนไทย'] : []),
                ...(!result.createdHealthMedService && result.linkedSelectedProvider ? ['เชื่อมผู้ให้บริการ'] : []),
                ...(result.insertedDiagnoses || []).map((code: string) => `Dx ${code}`),
                ...(result.insertedOperations || []).map((code: string) => `หัตถการ ${code}`),
            ];
            setKneeCompletionMessage({
                kind: 'success',
                text: inserted.length > 0
                    ? `VN ${vn} เพิ่มสำเร็จ: ${inserted.join(', ')} — ตรวจซ้ำแล้วไม่สร้างรายการซ้ำ`
                    : `VN ${vn} ไม่มีรายการต้องเพิ่ม ข้อมูลล่าสุดครบแล้ว`,
            });
            await fetchFundData();
        } catch (completionError) {
            setKneeCompletionMessage({
                kind: 'warning',
                text: completionError instanceof Error ? completionError.message : 'ตรวจ/เพิ่มข้อมูลพอกเข่าไม่สำเร็จ',
            });
        } finally {
            setKneeCompletingVn(null);
        }
    }, [fetchFundData, kneeCompletingVn, kneeProviderId]);

    const handleAncDentalCompletion = useCallback(async (item: any, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const vn = String(item?.vn || '').trim();
        const kind = activeFund === 'anc_dental_exam' ? 'exam' : activeFund === 'anc_dental_clean' ? 'clean' : '';
        if (!vn || !kind || ancDentalCompletingVn) return;
        setAncDentalCompletingVn(vn);
        setAncDentalCompletionMessage(null);
        try {
            const endpoint = `/api/hosxp/anc-dental-completion/${kind}/${encodeURIComponent(vn)}`;
            const previewResponse = await fetch(endpoint);
            const previewJson = await previewResponse.json();
            if (!previewResponse.ok || !previewJson.success) throw new Error(previewJson.error || 'ตรวจข้อมูลไม่สำเร็จ');
            const assessment = previewJson.assessment;
            if (assessment.ready) {
                setAncDentalCompletionMessage({ kind: 'success', text: `VN ${vn} ข้อมูล ${assessment.label} ครบแล้ว` });
                return;
            }
            if (!assessment.canComplete) {
                setAncDentalCompletionMessage({
                    kind: 'warning',
                    text: `VN ${vn} ยังเติมอัตโนมัติไม่ได้: ${(assessment.blockers || []).join(' • ')}`,
                });
                return;
            }
            const changes = [
                !assessment.hasAdp && assessment.selectedCatalogItem
                    ? `เพิ่ม ADP ${assessment.adpCode} ด้วยรายการ ${assessment.selectedCatalogItem.icode} ${assessment.selectedCatalogItem.name}`
                    : '',
                !assessment.hasProcedurePair && assessment.selectedProcedure
                    ? `เติม ICD-9 ${assessment.requiredIcd9} ให้หัตถการ ${assessment.selectedProcedure.procedureCode}`
                    : '',
            ].filter(Boolean);
            const confirmed = window.confirm(
                `ยืนยันเติมข้อมูล ${assessment.label} ของ VN ${vn}\n\nรายการที่จะเปลี่ยน:\n- ${changes.join('\n- ')}\n\nโปรดยืนยันว่าได้ตรวจเวชระเบียนแล้วและผู้ป่วยได้รับบริการนี้จริง ระบบจะเติมเฉพาะข้อมูลที่ขาดและบันทึกประวัติการแก้ไข`,
            );
            if (!confirmed) return;

            const commitResponse = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ confirmClinicalEvidence: true }),
            });
            const commitJson = await commitResponse.json();
            if (!commitResponse.ok || !commitJson.success) throw new Error(commitJson.error || 'เติมข้อมูลไม่สำเร็จ');
            const result = commitJson.result;
            const completed = [
                result.insertedAdp ? `ADP ${result.insertedAdp.adpCode}` : '',
                result.updatedProcedure ? `ICD-9 ${result.updatedProcedure.icd9}` : '',
            ].filter(Boolean);
            setAncDentalCompletionMessage({
                kind: 'success',
                text: completed.length > 0
                    ? `VN ${vn} เติมสำเร็จ: ${completed.join(', ')} และตรวจซ้ำแล้วข้อมูลครบ`
                    : `VN ${vn} ไม่มีรายการต้องเพิ่ม ข้อมูลล่าสุดครบแล้ว`,
            });
            await fetchFundData();
        } catch (completionError) {
            setAncDentalCompletionMessage({
                kind: 'warning',
                text: completionError instanceof Error ? completionError.message : 'ตรวจ/เติมข้อมูล ANC ทันตกรรมไม่สำเร็จ',
            });
        } finally {
            setAncDentalCompletingVn(null);
        }
    }, [activeFund, ancDentalCompletingVn, fetchFundData]);

    const handleHerbalDiagnosisCompletion = useCallback(async (item: any, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const vn = String(item?.vn || '').trim();
        if (!vn || herbalCompletingVn) return;
        setHerbalCompletingVn(vn);
        setHerbalCompletionMessage(null);
        try {
            const endpoint = `/api/hosxp/herbal-diagnosis-completion/${encodeURIComponent(vn)}`;
            const previewResponse = await fetch(endpoint);
            const previewJson = await previewResponse.json();
            if (!previewResponse.ok || !previewJson.success) throw new Error(previewJson.error || 'ตรวจข้อมูลยาสมุนไพรไม่สำเร็จ');
            const assessment = previewJson.assessment;
            if (assessment.ready) {
                setHerbalCompletionMessage({ kind: 'success', text: `VN ${vn} มียาและ Diagnosis ที่สัมพันธ์กันแล้ว` });
                return;
            }
            if (!assessment.canComplete) {
                setHerbalCompletionMessage({ kind: 'warning', text: `VN ${vn}: ${(assessment.blockers || []).join(' • ')}` });
                return;
            }

            const candidates = (assessment.diagnosisCandidates || []).filter((candidate: any) => !candidate.alreadyPresent);
            const candidateText = candidates.map((candidate: any) => (
                `${candidate.code} = ${(candidate.symptoms || []).join('/')} (${(candidate.medicines || []).join(', ')})`
            )).join('\n');
            const entered = window.prompt(
                `เลือก Diagnosis ที่ตรงกับอาการจริงของผู้ป่วย VN ${vn}\nกรอกได้หลายรหัส คั่นด้วยเครื่องหมายจุลภาค\n\n${candidateText}`,
                candidates.length === 1 ? String(candidates[0].code) : '',
            );
            if (entered === null) return;
            const selectedCodes = Array.from(new Set(entered.split(/[,\s]+/).map((code) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')).filter(Boolean)));
            const allowedCodes = new Set(candidates.map((candidate: any) => String(candidate.code)));
            const invalidCodes = selectedCodes.filter((code) => !allowedCodes.has(code));
            if (selectedCodes.length === 0) throw new Error('กรุณาเลือก Diagnosis อย่างน้อย 1 รหัส');
            if (invalidCodes.length > 0) throw new Error(`รหัสที่เลือกไม่อยู่ในรายการที่สัมพันธ์กับยา: ${invalidCodes.join(', ')}`);

            const confirmed = window.confirm(
                `ยืนยันเพิ่ม Diagnosis ${selectedCodes.join(', ')} ให้ VN ${vn}\n\nโปรดยืนยันหลังตรวจเวชระเบียนแล้วว่า Diagnosis ตรงกับอาการจริงของผู้ป่วย ระบบจะเพิ่มเป็นโรครองและไม่แก้ Diagnosis เดิม`,
            );
            if (!confirmed) return;

            const commitResponse = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ diagnosisCodes: selectedCodes, confirmClinicalEvidence: true }),
            });
            const commitJson = await commitResponse.json();
            if (!commitResponse.ok || !commitJson.success) throw new Error(commitJson.error || 'เติม Diagnosis ไม่สำเร็จ');
            const inserted = commitJson.result?.insertedDiagnoses || [];
            setHerbalCompletionMessage({
                kind: 'success',
                text: inserted.length > 0
                    ? `VN ${vn} เพิ่ม Diagnosis ${inserted.join(', ')} แล้ว`
                    : `VN ${vn} มี Diagnosis ที่เลือกอยู่แล้ว ไม่ได้เพิ่มข้อมูลซ้ำ`,
            });
            await fetchFundData();
        } catch (completionError) {
            setHerbalCompletionMessage({
                kind: 'warning',
                text: completionError instanceof Error ? completionError.message : 'เติม Diagnosis ยาสมุนไพรไม่สำเร็จ',
            });
        } finally {
            setHerbalCompletingVn(null);
        }
    }, [fetchFundData, herbalCompletingVn]);

    const handleDeletePalliativeItems = useCallback(async (item: any, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const vn = String(item?.vn || '').trim();
        if (!vn || deletingPalliativeVn) return;
        const review = reviewPalliativeCareVisit({
            z515Code: item?.z515_code,
            z718Code: item?.z718_code,
            isHomeVisit: item?.is_home_visit,
            hasPalliativeAdp: item?.has_pal_adp,
            hasEligibleDiseaseDiagnosis: item?.has_eligible_palliative_diag,
            drugCount: item?.drug_count,
        });
        const codes = [item?.z515_code, item?.z718_code].filter(Boolean).join(', ');
        const serviceCodes = [
            item?.has_30001 === 'Y' ? '30001' : '',
            item?.has_cons01 === 'Y' ? 'Cons01' : '',
            item?.has_eva001 === 'Y' ? 'Eva001' : '',
        ].filter(Boolean).join(', ');
        const confirmed = window.confirm(
            `ยืนยันลบรายการ Palliative ของ VN ${vn}\n\nDiagnosis ที่จะลบ: ${codes || 'ไม่พบ (จะไม่ลบ Diagnosis)'}\nรายการบริการที่จะลบ: ${serviceCodes || 'ไม่พบ 30001/Cons01/Eva001'}\nเหตุผลที่เข้ากลุ่มตรวจสอบ:\n- ${review.reasons.join('\n- ')}\n\nระบบจะลบเฉพาะ Diagnosis Z51.5/Z71.8 ที่พบ และบรรทัดค่าบริการที่มี ADP 30001/Cons01/Eva001 ของ visit นี้ ไม่ลบโรค ยา หรือค่าบริการอื่น และจะบันทึก audit snapshot ก่อนลบ`,
        );
        if (!confirmed) return;

        setDeletingPalliativeVn(vn);
        setPalliativeActionMessage(null);
        try {
            const response = await fetch(`/api/hosxp/palliative-items/${encodeURIComponent(vn)}`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ confirmRemovePalliativeItems: true }),
            });
            const json = await response.json();
            if (!response.ok || !json.success) throw new Error(json.error || 'ลบรายการ Palliative ไม่สำเร็จ');
            setPalliativeActionMessage({
                kind: 'success',
                text: `VN ${vn} ลบ Diagnosis ${json.result?.deletedDiagnosisCodes?.join(', ') || '-'} ${json.result?.deletedDiagnosisCount || 0} รายการ และบริการ ${json.result?.deletedServiceCodes?.join(', ') || '-'} ${json.result?.deletedServiceCount || 0} รายการแล้ว`,
            });
            await fetchFundData();
        } catch (deleteError) {
            setPalliativeActionMessage({
                kind: 'warning',
                text: deleteError instanceof Error ? deleteError.message : 'ลบรายการ Palliative ไม่สำเร็จ',
            });
        } finally {
            setDeletingPalliativeVn(null);
        }
    }, [deletingPalliativeVn, fetchFundData]);

    const handleMarkPalliativeHomeVisit = useCallback(async (item: any, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const vn = String(item?.vn || '').trim();
        if (!vn || markingPalliativeHomeVn) return;
        const confirmed = window.confirm(
            `ยืนยันว่า VN ${vn} มีการออกเยี่ยมบ้านจริง\n\nประเภท visit ปัจจุบัน: ${item?.ovstist_name || item?.ovstist || 'ไม่ระบุ'}\nระบบจะเปลี่ยน ovst.ovstist เป็นรหัส 14 “เยี่ยมบ้าน” และบันทึก audit log\n\nการกดปุ่มนี้ไม่ได้สร้างบันทึกบริการหรือเวชระเบียนใหม่ กรุณากดยืนยันเฉพาะเมื่อมีหลักฐานเยี่ยมบ้านจริง`,
        );
        if (!confirmed) return;

        setMarkingPalliativeHomeVn(vn);
        setPalliativeActionMessage(null);
        try {
            const response = await fetch(`/api/hosxp/palliative-home-visit/${encodeURIComponent(vn)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ confirmActualHomeVisit: true }),
            });
            const json = await response.json();
            if (!response.ok || !json.success) throw new Error(json.error || 'ปรับประเภท visit เป็นเยี่ยมบ้านไม่สำเร็จ');
            setPalliativeActionMessage({
                kind: 'success',
                text: `VN ${vn} เปลี่ยนประเภท visit จาก “${json.result?.oldOvstistName || 'ไม่ระบุ'}” เป็น “${json.result?.newOvstistName || 'เยี่ยมบ้าน'}” แล้ว`,
            });
            await fetchFundData();
        } catch (markError) {
            setPalliativeActionMessage({
                kind: 'warning',
                text: markError instanceof Error ? markError.message : 'ปรับประเภท visit เป็นเยี่ยมบ้านไม่สำเร็จ',
            });
        } finally {
            setMarkingPalliativeHomeVn(null);
        }
    }, [fetchFundData, markingPalliativeHomeVn]);

    const fetchPalliativeRestorable = useCallback(async () => {
        if (activeFund !== 'palliative') return;
        try {
            const res = await fetch(`/api/hosxp/palliative-morphine-restorable?startDate=${startDate}&endDate=${endDate}`);
            const json = await res.json();
            if (json.success && Array.isArray(json.data)) {
                setPalliativeRestorableVisits(json.data);
            }
        } catch {
            // silent fail for background fetch
        }
    }, [activeFund, startDate, endDate]);

    useEffect(() => {
        if (activeFund === 'palliative') {
            void fetchPalliativeRestorable();
        }
    }, [activeFund, fetchPalliativeRestorable]);

    const handleRestoreMorphineVisit = useCallback(async (vn: string) => {
        if (!vn || restoringPalliativeVn) return;
        setRestoringPalliativeVn(vn);
        setPalliativeActionMessage(null);
        try {
            const res = await fetch(`/api/hosxp/palliative-morphine-restore/${encodeURIComponent(vn)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'กู้คืนไม่สำเร็จ');
            setPalliativeActionMessage({
                kind: 'success',
                text: `VN ${vn}: ${json.result?.message || 'กู้คืนข้อมูลสำเร็จ'}`,
            });
            await fetchFundData();
            await fetchPalliativeRestorable();
        } catch (err: any) {
            setPalliativeActionMessage({
                kind: 'warning',
                text: err.message || 'กู้คืนไม่สำเร็จ',
            });
        } finally {
            setRestoringPalliativeVn(null);
        }
    }, [fetchFundData, fetchPalliativeRestorable, restoringPalliativeVn]);

    const handleBatchRestoreMorphineVisits = useCallback(async () => {
        if (palliativeRestorableVisits.length === 0 || isRestoringPalliative) return;
        const confirmed = window.confirm(
            `ยืนยันกู้คืน/เติมรหัสวินิจฉัย Palliative (Z51.5 / Z71.8) ให้กับผู้ป่วยที่ได้รับยากลุ่มมอร์ฟีนทั้งหมด ${palliativeRestorableVisits.length} รายการ?`
        );
        if (!confirmed) return;
        setIsRestoringPalliative(true);
        setPalliativeActionMessage(null);
        try {
            const vns = palliativeRestorableVisits.map((v) => v.vn);
            const res = await fetch(`/api/hosxp/palliative-morphine-restore-batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vns }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'กู้คืนไม่สำเร็จ');
            setPalliativeActionMessage({
                kind: 'success',
                text: `กู้คืนรหัสวินิจฉัยเคสมอร์ฟีนสำเร็จ ${json.restoredCount} รายการ (จากทั้งหมด ${json.total} รายการ)`,
            });
            setShowPalliativeRestoreModal(false);
            await fetchFundData();
            await fetchPalliativeRestorable();
        } catch (err: any) {
            setPalliativeActionMessage({
                kind: 'warning',
                text: err.message || 'กู้คืนกลุ่มไม่สำเร็จ',
            });
        } finally {
            setIsRestoringPalliative(false);
        }
    }, [fetchFundData, fetchPalliativeRestorable, isRestoringPalliative, palliativeRestorableVisits]);

    useEffect(() => {
        if (activeFund !== 'knee') return;
        let cancelled = false;
        void fetch('/api/hosxp/knee-oppp-providers')
            .then(async (response) => {
                const json = await response.json();
                if (!response.ok || !json.success) throw new Error(json.error || 'โหลดผู้ให้บริการไม่สำเร็จ');
                if (!cancelled) {
                    setKneeProviders(json.data || []);
                    setKneeProviderId((current) => current || String(json.data?.[0]?.providerId || ''));
                }
            })
            .catch((providerError) => {
                if (!cancelled) setKneeCompletionMessage({ kind: 'warning', text: providerError instanceof Error ? providerError.message : 'โหลดผู้ให้บริการไม่สำเร็จ' });
            });
        return () => { cancelled = true; };
    }, [activeFund]);

    useEffect(() => {
        const incoming = consumeDashboardNavigation('specific');
        if (!incoming) return;

        if (incoming.startDate) setStartDate(incoming.startDate);
        if (incoming.endDate) setEndDate(incoming.endDate);
        if (incoming.specific?.activeFund) setActiveFund(incoming.specific.activeFund);
        if (typeof incoming.specific?.showIncompleteOnly === 'boolean') setShowIncompleteOnly(incoming.specific.showIncompleteOnly);

        const noteParts: string[] = [];
        if (incoming.contextLabel) noteParts.push(incoming.contextLabel);
        if (incoming.startDate || incoming.endDate) {
            noteParts.push(`ช่วงวันที่ ${incoming.startDate || todayStr} ถึง ${incoming.endDate || todayStr}`);
        }
        if (incoming.specific?.activeFund) {
            noteParts.push(`กองทุน ${incoming.specific.activeFund}`);
        }
        if (incoming.specific?.showIncompleteOnly) {
            noteParts.push('แสดงเฉพาะรายการที่ยังไม่สมบูรณ์');
        }
        setDashboardContextItems(noteParts);
    }, [todayStr]);

    useEffect(() => {
        void fetchFundData();
    }, [fetchFundData]);

    useEffect(() => {
        const loadVisibility = async () => {
            try {
                const settings = await fetchAppSettings<{ specific_fund_visibility?: Record<string, boolean> }>();
                setFundVisibility(settings.data?.specific_fund_visibility || {});
            } catch {
                setFundVisibility({});
            }
        };

        void loadVisibility();
    }, []);

    useEffect(() => {
        setSelectedVns([]);
        setFdhSubmitResult(null);
        setChangeRightCompletionMessage(null);
        setShowPalliativeReviewOnly(false);
    }, [activeFund]);

    useEffect(() => {
        if (visibleFunds.length === 0) return;
        if (!visibleFunds.some((fund) => fund.id === activeFund)) {
            setActiveFund(visibleFunds[0].id);
        }
    }, [activeFund, visibleFunds]);

    // Helper function to get gradient colors based on subfund
    const getSubfundColor = (subfund: string) => {
        const colors: Record<string, { bg: string; shadow: string }> = {
            'palliative': { bg: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', shadow: 'rgba(102, 126, 234, 0.2)' },
            'telemedicine': { bg: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)', shadow: 'rgba(245, 87, 108, 0.2)' },
            'change_right': { bg: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)', shadow: 'rgba(14, 165, 233, 0.25)' },
            'drugp': { bg: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', shadow: 'rgba(79, 172, 254, 0.2)' },
            'herb': { bg: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)', shadow: 'rgba(67, 233, 123, 0.2)' },
            'knee': { bg: 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)', shadow: 'rgba(250, 112, 154, 0.2)' },
            'instrument': { bg: 'linear-gradient(135deg, #30cfd0 0%, #330867 100%)', shadow: 'rgba(48, 207, 208, 0.2)' },
            'preg_test': { bg: 'linear-gradient(135deg, #ff6b9d 0%, #c06c84 100%)', shadow: 'rgba(255, 107, 157, 0.2)' },
            'anc': { bg: 'linear-gradient(135deg, #ffa751 0%, #ffe259 100%)', shadow: 'rgba(255, 167, 81, 0.2)' },
            'cacervix': { bg: 'linear-gradient(135deg, #ff9a56 0%, #ff6a88 100%)', shadow: 'rgba(255, 154, 86, 0.2)' },
            'fp': { bg: 'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)', shadow: 'rgba(168, 237, 234, 0.2)' },
            'postnatal_care': { bg: 'linear-gradient(135deg, #ff9a9e 0%, #fecfef 100%)', shadow: 'rgba(255, 154, 158, 0.2)' },
            'er_emergency': { bg: 'linear-gradient(135deg, #ff6e7f 0%, #bfe9ff 100%)', shadow: 'rgba(255, 110, 127, 0.2)' },
            'chemo': { bg: 'linear-gradient(135deg, #a1c4fd 0%, #c2e9fb 100%)', shadow: 'rgba(161, 196, 253, 0.2)' },
            'hepc': { bg: 'linear-gradient(135deg, #d299c2 0%, #fef9d7 100%)', shadow: 'rgba(210, 153, 194, 0.2)' },
            'hepb': { bg: 'linear-gradient(135deg, #38bdf8 0%, #0f766e 100%)', shadow: 'rgba(14, 116, 144, 0.22)' },
            'rehab': { bg: 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)', shadow: 'rgba(250, 112, 154, 0.2)' },
            'crrt': { bg: 'linear-gradient(135deg, #30cfd0 0%, #330867 100%)', shadow: 'rgba(48, 207, 208, 0.2)' },
            'robot': { bg: 'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)', shadow: 'rgba(168, 237, 234, 0.2)' },
            'proton': { bg: 'linear-gradient(135deg, #ff9a56 0%, #ff6a88 100%)', shadow: 'rgba(255, 154, 86, 0.2)' },
            'cxr': { bg: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', shadow: 'rgba(79, 172, 254, 0.2)' },
            'clopidogrel': { bg: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', shadow: 'rgba(102, 126, 234, 0.2)' },
            'fpg_screening': { bg: 'linear-gradient(135deg, #ff416c 0%, #ff4b2b 100%)', shadow: 'rgba(255, 75, 43, 0.2)' },
            'cholesterol_screening': { bg: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)', shadow: 'rgba(247, 151, 30, 0.2)' },
            'anemia_screening': { bg: 'linear-gradient(135deg, #ee9ca7 0%, #ffdde1 100%)', shadow: 'rgba(238, 156, 167, 0.2)' },
            'syphilis_screening_male': { bg: 'linear-gradient(135deg, #0f766e 0%, #14b8a6 100%)', shadow: 'rgba(20, 184, 166, 0.22)' },
            'iron_supplement': { bg: 'linear-gradient(135deg, #870000 0%, #190a05 100%)', shadow: 'rgba(135, 0, 0, 0.2)' },
            'ferrokid_child': { bg: 'linear-gradient(135deg, #c31432 0%, #240b36 100%)', shadow: 'rgba(195, 20, 50, 0.22)' },
            'mental_health_counselling': { bg: 'linear-gradient(135deg, #2563eb 0%, #14b8a6 100%)', shadow: 'rgba(37, 99, 235, 0.2)' },
            'gender_affirming_hormone': { bg: 'linear-gradient(135deg, #db2777 0%, #f97316 100%)', shadow: 'rgba(219, 39, 119, 0.2)' },
            'latent_tb_screening': { bg: 'linear-gradient(135deg, #334155 0%, #0f766e 100%)', shadow: 'rgba(51, 65, 85, 0.2)' },
            'osteoporosis_screening': { bg: 'linear-gradient(135deg, #64748b 0%, #38bdf8 100%)', shadow: 'rgba(100, 116, 139, 0.2)' },
            'autism_tdas_screening': { bg: 'linear-gradient(135deg, #7c3aed 0%, #06b6d4 100%)', shadow: 'rgba(124, 58, 237, 0.2)' },
            'anc_ultrasound': { bg: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)', shadow: 'rgba(33, 147, 176, 0.2)' },
            'anc_lab_1': { bg: 'linear-gradient(135deg, #3a1c71 0%, #d76d77 50%, #ffaf7b 100%)', shadow: 'rgba(58, 28, 113, 0.2)' },
            'anc_lab_2': { bg: 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)', shadow: 'rgba(30, 60, 114, 0.2)' },
            'postnatal_supplements': { bg: 'linear-gradient(135deg, #1d976c 0%, #93f9b9 100%)', shadow: 'rgba(29, 151, 108, 0.2)' },
            'fluoride': { bg: 'linear-gradient(135deg, #4ca1af 0%, #c4e0e5 100%)', shadow: 'rgba(76, 161, 175, 0.2)' },
            'contraceptive_pill': { bg: 'linear-gradient(135deg, #6a11cb 0%, #2575fc 100%)', shadow: 'rgba(106, 17, 203, 0.2)' },
            'condom': { bg: 'linear-gradient(135deg, #232526 0%, #414345 100%)', shadow: 'rgba(35, 37, 38, 0.2)' },
        };
        
        // Try to match subfund name to find the right color
        for (const [key, value] of Object.entries(colors)) {
            if (subfund.toLowerCase().includes(key) || activeFund === key) {
                return value;
            }
        }
        // Default
        return { bg: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', shadow: 'rgba(102, 126, 234, 0.2)' };
    };

    const toFlag = (value: unknown) => value === true || value === 1 || value === '1' || value === 'Y' || value === 'y';
    const cleanCode = (value: unknown) => String(value ?? '').replace(/\./g, '').trim().toUpperCase();
    const hasValue = (value: unknown) => String(value ?? '').trim() !== '';
    const collectCodeValues = (value: unknown) =>
        String(value ?? '')
            .split(',')
            .map((part) => cleanCode(part))
            .filter(Boolean);
    const hasAnyCodeValue = (value: unknown, codesToCheck: string[]) => {
        const available = new Set(collectCodeValues(value));
        return codesToCheck.map(cleanCode).some((code) => available.has(code));
    };
    const collectDiagValues = (item: any) => {
        const baseValues = [
            item?.pdx,
            item?.main_diag,
            item?.diag_code,
            item?.dx0,
            item?.dx1,
            item?.dx2,
            item?.dx3,
            item?.dx4,
            item?.dx5,
            item?.z515_code,
            item?.z718_code,
        ]
            .map(cleanCode)
            .filter(Boolean);

        [item?.fp_diags, item?.diag_list, item?.diagnosis_list]
            .filter(Boolean)
            .join(',')
            .split(/[^A-Z0-9.]+/)
            .map(cleanCode)
            .filter(Boolean)
            .forEach((code) => baseValues.push(code));

        return Array.from(new Set(baseValues));
    };
    const hasDiagCodes = (item: any, codesToCheck: string[]) => {
        const availableCodes = new Set(collectDiagValues(item));
        return codesToCheck.map(cleanCode).some((code) => availableCodes.has(code));
    };
    const hasDiagRegex = (item: any, regex: RegExp) => collectDiagValues(item).some((code) => regex.test(code));
    const hasDiagPrefix = (item: any, prefix: string) => {
        const normalizedPrefix = cleanCode(prefix);
        return collectDiagValues(item).some((code) => code.startsWith(normalizedPrefix));
    };
    const hasText = (value: unknown, regex: RegExp) => regex.test(String(value ?? ''));
    const getSendStatusLabel = (status: unknown) => {
        const value = String(status ?? '').trim().toLowerCase();
        if (!value) return 'ยังไม่ระบุ';
        if (value === 'ready' || value === 'สมบูรณ์') return 'พร้อมส่งเบิก';
        if (value === 'pending') return 'รอแก้ไข';
        if (value === 'rejected') return 'ไม่พร้อมส่ง';
        if (value === 'ยังไม่เข้าเงื่อนไข') return 'ยังไม่เข้าเงื่อนไข';
        return String(status ?? '').trim();
    };
    const getSendStatusBadgeClass = (status: unknown) => {
        const value = String(status ?? '').trim().toLowerCase();
        if (value === 'ready' || value === 'สมบูรณ์') return 'badge-success';
        if (value === 'pending' || value === 'rejected' || value === 'ยังไม่เข้าเงื่อนไข') return 'badge-warning';
        return 'badge-secondary';
    };
    const getEffectiveSendStatusLabel = (item: any) =>
        hasFdhSubmissionData(item) ? 'ส่งแล้ว' : getSendStatusLabel(item.status);
    const getEffectiveSendStatusBadgeClass = (item: any) =>
        hasFdhSubmissionData(item) ? 'badge-success' : getSendStatusBadgeClass(item.status);
    const getFdhStatusLabel = (item: any) => (
        String(item?.fdh_status_label ?? '').trim()
        || (toFlag(item?.has_close)
            ? 'ปิดสิทธิแล้ว (EP)'
            : toFlag(item?.has_authen)
                ? 'มี Authen (PP)'
                : 'ยังไม่มีสถานะ FDH')
    );
    const getFdhStatusBadgeClass = (item: any) => (
        toFlag(item?.has_close)
            ? 'badge-success'
            : toFlag(item?.has_authen)
                ? 'badge-info'
                : 'badge-warning'
    );
    const getImportedFdhLabel = (item: any) => item?.has_fdh_import
        ? (String(item?.fdh_import_status ?? '').trim() || 'พบในไฟล์ FDH')
        : 'ยังไม่พบไฟล์ FDH';
    const isFdhProcessingFailed = (item: any) => {
        const statusText = `${item?.fdh_import_status || ''} ${item?.fdh_claim_status_message || ''}`.trim();
        return /ประมวลผลไม่ผ่าน|ไม่ผ่าน|reject|deny|failed/i.test(statusText);
    };
    const hasDedicatedAncService = (item: any) => (
        toFlag(item?.has_anc_us)
        || toFlag(item?.has_anc_lab1)
        || toFlag(item?.has_anc_lab2)
        || toFlag(item?.has_anc_dental_exam)
        || toFlag(item?.has_anc_dental_clean)
    );
    const hasMeaningfulRepCode = (value: unknown) => {
        const normalized = String(value ?? '').trim().toUpperCase();
        return !['', '-', '--', '0', 'N/A', 'NA', 'NONE', 'NULL'].includes(normalized);
    };
    const hasRepCError = (item: any) => Boolean(item?.has_rep_import) && hasMeaningfulRepCode(item?.rep_errorcode);
    const hasRepDenyError = (item: any) => Boolean(item?.has_rep_import) && hasMeaningfulRepCode(item?.rep_verifycode);
    const getRepImportLabel = (item: any) => {
        if (!item?.has_rep_import) return 'ยังไม่พบ REP';
        const errorCode = String(item?.rep_errorcode ?? '').trim();
        const verifyCode = String(item?.rep_verifycode ?? '').trim();
        if (errorCode.toUpperCase() === 'DENY' && hasMeaningfulRepCode(verifyCode)) return `REP ปฏิเสธ: ${verifyCode}`;
        if (hasRepCError(item)) return `REP C: ${errorCode}`;
        if (hasRepDenyError(item)) return `REP D: ${verifyCode}`;
        return 'REP';
    };
    const getStatementImportLabel = (item: any) => Number(item?.inv_net_amount ?? 0) > 0
        ? 'เสร็จสิ้น (INV)'
        : item?.has_stm_import
        ? (Number(item?.stm_paid_amount ?? 0) === 0 ? 'STM จ่าย 0' : 'พบ STM')
        : item?.has_inv_import ? 'พบ INV' : 'ยังไม่พบ STM/INV';
    const getAncLab1Requirements = (item: any, hasAncDiag: boolean) => {
        const isFemale = String(item?.sex ?? '').trim() === '2';
        return [
          { met: isFemale, label: ' เพศหญิง' },
          { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
          { met: toFlag(item?.anc_lab1_cbc) || toFlag(item?.anc_lab1_dcip), label: ' CBC และ/หรือ DCIP' },
          { met: !(toFlag(item?.has_anc_lab2) || hasAnyCodeValue(item?.anc_adp_codes, ['30013'])), label: ' 30012 และ 30013 ห้ามเบิกใน visit เดียวกัน (ติด 590)' },
        { met: toFlag(item?.anc_lab1_abo), label: ' ABO group' },
        { met: toFlag(item?.anc_lab1_rh), label: ' Rh grouping' },
        { met: toFlag(item?.anc_lab1_hbsag), label: ' HBsAg' },
        { met: toFlag(item?.anc_lab1_syphilis), label: ' Treponema Pallidum Ab' },
        { met: toFlag(item?.anc_lab1_hiv), label: ' HIV-Ab Screening' },
        ];
    };
    const getAncLab2Requirements = (item: any, hasAncDiag: boolean) => {
        const isFemale = String(item?.sex ?? '').trim() === '2';
        return [
          { met: isFemale, label: ' เพศหญิง' },
          { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
          { met: toFlag(item?.anc_lab2_hiv), label: ' Anti-HIV ANC 2' },
          { met: toFlag(item?.anc_lab2_syphilis), label: ' Treponema Pallidum Ab ANC 2' },
        { met: !(toFlag(item?.has_anc_lab1) || hasAnyCodeValue(item?.anc_adp_codes, ['30012'])
            || (toFlag(item?.anc_lab1_complete) && !toFlag(item?.has_anc_lab2) && !hasAnyCodeValue(item?.anc_adp_codes, ['30013']))), label: ' 30012 และ 30013 ห้ามเบิกใน visit เดียวกัน (ติด 590)' },
        ];
    };
    const buildStatusResult = (subfunds: string[], missing: string[], invalidMessage?: string, isMatched = missing.length === 0, matchedConditions: string[] = []) => {
        const cleanMissing = missing.map((part) => part.trim()).filter(Boolean);
        if (invalidMessage) {
            return { status: invalidMessage, class: 'badge-danger', icon: '❌', subfunds, matchedConditions, missingConditions: cleanMissing };
        }
        if (isMatched) {
            return { status: 'สมบูรณ์', class: 'badge-success', icon: '✅', subfunds, matchedConditions, missingConditions: [] as string[] };
        }
        if (cleanMissing.length === 0) {
            return { status: 'ยังไม่เข้าเงื่อนไข', class: 'badge-secondary', icon: 'ℹ️', subfunds, matchedConditions, missingConditions: [] as string[] };
        }
        return {
            status: `ขาด ${cleanMissing.join(' + ')}`,
            class: cleanMissing.length <= 2 ? 'badge-warning' : 'badge-danger',
            icon: cleanMissing.length <= 2 ? '⚠️' : '❌',
            subfunds,
            matchedConditions,
            missingConditions: cleanMissing,
        };
    };
    const getNearStatusMissing = (
        adpMet: boolean,
        adpLabel: string,
        requirements: Array<{ met: boolean; label: string }>,
        _hasServiceEvidence?: boolean
    ) => {
        const missingRequirements = requirements.filter((requirement) => !requirement.met).map((requirement) => requirement.label);
        const allRequirementsMet = missingRequirements.length === 0;

        if (adpMet) {
            return missingRequirements;
        }

        return allRequirementsMet ? [adpLabel] : [];
    };

    const getAnemiaCriteria = (item: any) => {
        const bandRule = getAnemiaRuleBand(item);
        const ageMonths = Number(item?.age_month ?? item?.ageMonths ?? item?.age_months ?? -1);
        const ageYears = Number(item?.age_y ?? item?.age ?? -1);
        const hasAgeBand13To24Years = ageYears >= 13 && ageYears <= 24;
        const hasAgeBand6To12Months = ageMonths >= 6 && ageMonths <= 12;
        const hasAgeBand3To6Years = ageYears >= 3 && ageYears <= 6;
        const ageBand = String(item?.anemia_age_band ?? '').trim();
        const bandLabel = ageBand || (hasAgeBand13To24Years
            ? '13-24 ปี'
            : hasAgeBand6To12Months
                ? '6-12 เดือน'
                : hasAgeBand3To6Years
                    ? '3-6 ปี'
                    : '');
        const labLabel = bandRule?.labLabel || (hasAgeBand13To24Years
            ? 'Lab CBC'
            : (hasAgeBand6To12Months || hasAgeBand3To6Years)
                ? 'Lab Hb/Hct'
                : 'Lab CBC / Hb/Hct');
        const ageLabel = bandRule?.ageLabel || bandLabel || '13-24 ปี / 6-12 เดือน / 3-6 ปี';
        return {
            ageMonths,
            ageYears,
            ageBand,
            bandRule,
            bandLabel,
            labLabel,
            ageLabel,
            hasAgeBand13To24Years,
            hasAgeBand6To12Months,
            hasAgeBand3To6Years,
        };
    };

    const getPalliativeReview = (item: any) => reviewPalliativeCareVisit({
        z515Code: item?.z515_code,
        z718Code: item?.z718_code,
        isHomeVisit: item?.is_home_visit,
        hasPalliativeAdp: toFlag(item?.has_pal_adp) || toFlag(item?.has_30001) || toFlag(item?.has_cons01) || toFlag(item?.has_eva001),
        hasEligibleDiseaseDiagnosis: item?.has_eligible_palliative_diag,
        drugCount: item?.drug_count,
        hasMorphine: item?.has_morphine,
        morphineNames: item?.morphine_names,
        hasPriorPalliative: item?.has_prior_palliative,
        priorPalliativeDate: item?.prior_palliative_date,
    });

    const getFundRuleStatus = (item: any, fundId: string = activeFund) => {
        if (item?.eligibility_blocked) return buildStatusResult([], [], String(item.eligibility_reason || 'ต้องตรวจสอบสิทธิ์ก่อนเบิก'), false);
        const subfunds: string[] = [];
        const age = Number(item?.age_y ?? item?.age ?? 0);
        const hipdataText = `${item?.hipdata_code || ''} ${item?.fund || ''} ${item?.hipdata_desc || ''}`.toUpperCase();
        const isUcsLike = ['UCS', 'UC', 'WEL', 'UNK'].some((code) => hipdataText.includes(code));
        const hasPalliativeDiag = toFlag(item?.has_pal_diag) || hasDiagCodes(item, ['Z515', 'Z718']);
        const hasPalliativeAdp = toFlag(item?.has_pal_adp) || toFlag(item?.has_30001) || toFlag(item?.has_cons01) || toFlag(item?.has_eva001);
        const hasAncDiag = toFlag(item?.has_anc_diag) || hasDiagRegex(item, /^Z3[45]/) || hasValue(item?.anc_diags);
        const isFemale = String(item?.sex ?? '').trim() === '2';
        const hasPostpartumDiag = toFlag(item?.has_pp_diag) || hasDiagCodes(item, ['Z390', 'Z391', 'Z392']);
        const hasPostpartumSpecificDiag = hasDiagCodes(item, ['Z391', 'Z392']);
        const hasFpDiag = toFlag(item?.has_fp_diag) || hasDiagRegex(item, /^Z30/);

        if (fundId === 'palliative') {
            if (!isUcsLike) return buildStatusResult([], [], undefined, false);
            const review = getPalliativeReview(item);
            if (hasPalliativeDiag || hasPalliativeAdp || (review.hasMorphine && (review.hasPalliativeDiagnosis || review.hasPriorPalliative))) {
                subfunds.push(review.hasMorphine ? '🕊️💊 Palliative (มอร์ฟีน)' : '🕊️ Palliative Care');
            }
            if (review.hasMorphine) {
                return buildStatusResult(subfunds, review.reasons, undefined, review.qualifiesForService);
            }
            if (hasPalliativeDiag) {
                return buildStatusResult(subfunds, review.reasons, undefined, review.qualifiesForService);
            }
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(
                    hasPalliativeAdp,
                    ' ADP 30001/Cons01/Eva001',
                    [{ met: hasPalliativeDiag, label: ' Diagnosis Z515/Z718' }],
                    hasPalliativeDiag
                ),
                undefined,
                false
            );
        }

        if (fundId === 'telemedicine') {
            if (!isUcsLike) return buildStatusResult([], [], undefined, false);
            const hasTelmed =
                toFlag(item?.has_telmed) ||
                String(item?.ovstist_export_code ?? '').trim() === telmedExportCode;
            if (hasTelmed) subfunds.push(`📱 ${telmedCode}`);
            return buildStatusResult(subfunds, [hasTelmed ? '' : ` ADP/Export ${telmedCode}`].filter(Boolean));
        }

        if (fundId === 'change_right') {
            if (!(isUcsLike || hipdataText.includes('WEL'))) return buildStatusResult([], [], undefined, false);
            const hasUcaeC = String(item?.nhso_ucae_type_code ?? '').trim().toUpperCase() === 'C';
            const hospitalCode = String(item?.hospital_code || '').trim();
            const hospmain = String(item?.hospmain || '').trim();
            const ownHmain = !hospitalCode || hospmain === hospitalCode;
            const withinImmediateWindow = item?.within_immediate_window == null ? true : toFlag(item.within_immediate_window);
            const windowReason = String(item?.immediate_window_reason || '').trim();
            const exportDropsC = toFlag(item?.has_refer) || toFlag(item?.has_er_ucae);
            const noBillableItem = item?.priced_adp_item_count != null && Number(item.priced_adp_item_count) === 0;
            const zeroWalkin = Number(item?.zero_price_walkin_count ?? 0);
            const hasAuthen = Boolean(String(item?.auth_code || '').trim());
            const hasPrice = Number(item?.total_price ?? 0) > 0;
            if (hasUcaeC) {
                subfunds.push('🔄 เปลี่ยนสิทธิทันที (UCAE=C)');
                if (!withinImmediateWindow) {
                    subfunds.push(`⚠️ เสี่ยงติด 936 (${windowReason || 'เกินวันถัดจากวันเริ่มสิทธิ'})`);
                }
            } else {
                subfunds.push('🕒 รอตรวจสิทธิ สปสช. ก่อนตั้ง C');
            }
            if (item?.late_right_seen_at) subfunds.push('⚠️ เปิด visit ก่อนสิทธิใหม่ขึ้น เสี่ยงติด 936');
            if (noBillableItem) subfunds.push('⚠️ ไม่พบรายการที่มีรหัสเบิก ตรวจ FS (เสี่ยงติด 939)');
            const missingChangeRight = [
                hasUcaeC ? '' : ' UCAE = C (ย้ายหน่วยบริการ)',
                ownHmain ? '' : ' HMAIN ยังไม่ใช่ รพ.ตนเอง',
                zeroWalkin > 0 ? ` ลบ WALKIN ชน (${zeroWalkin} รายการ)` : '',
                hasAuthen ? '' : ' Authen/EP',
                hasPrice ? '' : ' รายการค่ารักษา > 0 บาท',
                exportDropsC ? ' เคส refer/ER: 16 แฟ้มจะไม่ส่ง UCAE=C' : '',
            ].filter(Boolean);
            const invalidReason = hasUcaeC && !withinImmediateWindow
                ? 'เสี่ยงติด 936 (เกินวันถัดจากวันเริ่มสิทธิ)'
                : undefined;
            const isMatched = hasUcaeC && ownHmain && withinImmediateWindow && !exportDropsC && zeroWalkin === 0 && hasAuthen && hasPrice;
            return buildStatusResult(subfunds, missingChangeRight, invalidReason, isMatched);
        }

        if (fundId === 'drugp') {
            if (!isUcsLike) return buildStatusResult([], [], undefined, false);
            const hasDrugp = toFlag(item?.has_drugp);
            const hasDrugItems = Number(item?.drug_count ?? 0) > 0;
            if (hasDrugp) subfunds.push('📦 EMS ส่งยา');
            return buildStatusResult(subfunds, [
                hasDrugp ? '' : ' ADP DRUGP',
                hasDrugItems ? '' : ' รายการยา',
            ].filter(Boolean));
        }

        if (fundId === 'herb') {
            if (!isHerbalFundRight(hipdataText)) return buildStatusResult([], [], undefined, false);
            const hasHerb = Number(item?.herb_total_price || 0) > 0 || toFlag(item?.has_herb);
            if (hasHerb) subfunds.push('🌿 สมุนไพร');
            if (!hasHerb) return buildStatusResult(subfunds, ['รายการสมุนไพร/ยอดราคา']);
            const herbAssessment = evaluateHerbalMedicationMatch(
                [item?.diag_codes, item?.pdx, item?.main_diag, item?.diag_list, item?.diagnosis_list],
                item?.herb_items,
            );
            if (herbAssessment.status === 'invalid') {
                return buildStatusResult(subfunds, herbAssessment.reasons, 'ยาสมุนไพรไม่สัมพันธ์กับโรค', false);
            }
            if (herbAssessment.status === 'review') {
                return {
                    status: 'ต้องตรวจสอบการจับคู่ยา/โรค',
                    class: 'badge-warning',
                    icon: '⚠️',
                    subfunds,
                    matchedConditions: herbAssessment.matchedSymptoms,
                    missingConditions: herbAssessment.reasons,
                };
            }
            return buildStatusResult(subfunds, [], undefined, true, herbAssessment.matchedSymptoms);
        }

        if (fundId === 'knee') {
            const hasAge = toFlag(item?.knee_age_eligible) || age >= 40;
            const hasDiagM17 = toFlag(item?.has_knee_diag_m17) || hasDiagPrefix(item, 'M17');
            const hasDiagU5753 = toFlag(item?.has_knee_diag_u5753) || hasDiagCodes(item, ['U57.53', 'U5753']);
            const hasDiag = hasDiagM17 && hasDiagU5753;
            const hasThigh = toFlag(item?.has_knee_massage_thigh);
            const hasKnee = toFlag(item?.has_knee_massage_knee);
            const hasLowerLeg = toFlag(item?.has_knee_massage_lower_leg);
            const hasPoultice = toFlag(item?.has_knee_poultice);
            const hasAllOperations = hasThigh && hasKnee && hasLowerLeg && hasPoultice;
            const hasKneeEvidence = hasDiag || hasThigh || hasKnee || hasLowerLeg || hasPoultice || toFlag(item?.has_knee_oper) || hasText(item?.proc_name, /KNEE|เข่า/) || hasText(item?.service_name, /KNEE|เข่า/);
            const withinLimit = Number(item?.knee_poultice_14d_count ?? 0) <= 5;
            const isMatched = hasAge && hasDiag && hasAllOperations && withinLimit;
            if (hasKneeEvidence || (hasAge && hasDiag)) subfunds.push('🦵 พอกเข่า');
            return buildStatusResult(
                subfunds,
                [
                    hasAge ? '' : ' อายุ 40 ปีขึ้นไป',
                    hasDiag ? '' : ' Diagnosis ต้องมีทั้ง M17 และ U57.53',
                    hasThigh ? '' : ' หัตถการ 872-78-11',
                    hasKnee ? '' : ' หัตถการ 873-78-11',
                    hasLowerLeg ? '' : ' หัตถการ 874-78-11',
                    hasPoultice ? '' : ' หัตถการ 873-78-35',
                    withinLimit ? '' : ' เกิน 5 ครั้งใน 2 สัปดาห์',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasAge ? 'อายุ 40 ปีขึ้นไป' : '',
                    hasDiag ? 'Diagnosis M17 และ U57.53' : '',
                    hasAllOperations ? 'หัตถการครบ 4 กิจกรรม' : '',
                    withinLimit ? 'ไม่เกิน 5 ครั้ง/2 สัปดาห์' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'preg_test') {
            const hasPregLab = toFlag(item?.has_preg_lab) || hasValue(item?.preg_lab_name) || hasValue(item?.preg_result);
            const hasPregDiag = toFlag(item?.has_preg_diag) || hasDiagCodes(item, ['Z320', 'Z321']) || hasValue(item?.preg_diags);
            const hasPregAdp = toFlag(item?.has_preg_item) || toFlag(item?.has_upt) || hasValue(item?.preg_item_name);
            const pregEvidence = hasPregLab || hasPregDiag || hasPregAdp;
            const isMatched = hasPregLab && hasPregDiag && hasPregAdp;
            if (pregEvidence) subfunds.push(`🧪 ตรวจครรภ์ (UPT ${pregnancyCode})`);
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasPregAdp, ' ADP 30014', [
                    { met: hasPregDiag, label: ' Diagnosis Z320/Z321' },
                    { met: hasPregLab, label: ' Lab UPT/31101' },
                ], hasPregLab && hasPregDiag),
                undefined,
                isMatched
            );
        }

        if (fundId === 'instrument') {
            const audit = item?.instrument_2569_audit;
            const hasInstrument = Number(item?.instrument_price || 0) > 0 || toFlag(item?.has_instrument) || Number(audit?.checkedCount || 0) > 0;
            if (hasInstrument) subfunds.push('🦾 อวัยวะเทียม');
            if (!hasInstrument) {
                return buildStatusResult(subfunds, [' อุปกรณ์/ยอดอวัยวะเทียม']);
            }
            if (Array.isArray(audit?.errors) && audit.errors.length > 0) {
                return buildStatusResult(subfunds, audit.errors, audit.errors.join(' | '), false);
            }
            if (Array.isArray(audit?.warnings) && audit.warnings.length > 0) {
                return {
                    status: audit.warnings.join(' | '),
                    class: 'badge-warning',
                    icon: '⚠️',
                    subfunds,
                    matchedConditions: [],
                    missingConditions: audit.warnings,
                };
            }
            return buildStatusResult(subfunds, [], undefined, true);
        }

        if (fundId === 'cacervix') {
            const hasCxDiag = toFlag(item?.has_cx_diag);
            const hasCxAdp = toFlag(item?.has_cx_adp) || hasValue(item?.ca_adp_codes);
            const isMatched = hasCxDiag && hasCxAdp;
            if (hasCxDiag || hasCxAdp) subfunds.push('🎀 คัดกรองมะเร็งปากมดลูก');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasCxAdp, ' ADP คัดกรอง', [
                    { met: hasCxDiag, label: ' Diagnosis/บริการคัดกรอง' },
                ], hasCxDiag),
                undefined,
                isMatched
            );
        }

        if (fundId === 'er_emergency') {
            const hasEr = toFlag(item?.has_er) || hasText(item?.project_code, /OP AE/) || hasText(item?.fund, /ฉุกเฉิน|นอกเขต|REFER|AE/);
            if (hasEr) subfunds.push('🚨 ฉุกเฉิน (ER)');
            return buildStatusResult(subfunds, [hasEr ? '' : ' สิทธินอกเขต/ฉุกเฉินที่เข้าเกณฑ์'].filter(Boolean));
        }

        if (fundId === 'fpg_screening') {
            const hasAge = toFlag(item?.age_eligible);
            const hasLab = toFlag(item?.has_fpg_lab);
            const hasDiag = toFlag(item?.has_fpg_diag) || hasDiagCodes(item, ['Z131', 'Z133', 'Z136']);
            const hasAdp = toFlag(item?.has_fpg_adp) || hasAnyCodeValue(item?.adp_names, ['12003']) || hasAnyCodeValue(item?.anc_adp_codes, ['12003']);
            const noDmDiag = item?.no_dm_diag !== undefined ? toFlag(item?.no_dm_diag) : ![item?.pdx, item?.dx0, item?.dx1, item?.dx2, item?.dx3, item?.dx4, item?.dx5].some((d) => /^E1[0-4]/i.test(String(d || '').replace(/\./g, '').trim()));
            const isMatched = hasAge && hasLab && hasDiag && hasAdp && noDmDiag;
            const meetsCore123 = hasAge && hasLab && noDmDiag;
            if (isMatched || meetsCore123 || hasAdp) subfunds.push('🩸 คัดกรองเบาหวาน');
            const missingFpg: string[] = [];
            if (meetsCore123 && !isMatched) {
                if (!hasDiag) missingFpg.push(' Diagnosis Z131/Z133/Z136');
                if (!hasAdp) missingFpg.push(' ADP 12003');
            } else if (hasAdp && !isMatched) {
                if (!hasAge) missingFpg.push(' อายุ 35-59 ปี');
                if (!hasLab) missingFpg.push(' Lab FPG/FBS');
                if (!hasDiag) missingFpg.push(' Diagnosis Z131/Z133/Z136');
                if (!noDmDiag) missingFpg.push(' ต้องไม่มี Dx. E100-E149');
            }
            return buildStatusResult(subfunds, missingFpg, undefined, isMatched);
        }

        if (fundId === 'cholesterol_screening') {
            const hasAge = toFlag(item?.age_eligible);
            const hasLab = toFlag(item?.has_chol_lab);
            const hasDiag = toFlag(item?.has_chol_diag) || hasDiagCodes(item, ['Z136']);
            const hasAdp = toFlag(item?.has_chol_adp) || hasAnyCodeValue(item?.adp_names, ['12004']) || hasAnyCodeValue(item?.anc_adp_codes, ['12004']);
            const isMatched = hasAge && hasLab && hasDiag && hasAdp;
            const cholServiceEvidence = hasAge && (hasLab || hasDiag || hasAdp);
            if (isMatched || cholServiceEvidence) subfunds.push('❤️ คัดกรองหัวใจหลอดเลือด');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAdp, ' ADP 12004', [
                    { met: hasAge, label: ' อายุ 45-70 ปี' },
                    { met: hasLab, label: ' Lab Total Cholesterol และ HDL' },
                    { met: hasDiag, label: ' Diagnosis Z136' },
                ], hasAge && (hasLab || hasDiag)),
                undefined,
                isMatched
            );
        }

        if (fundId === 'anemia_screening') {
            const anemiaCriteria = getAnemiaCriteria(item);
            const isFemale = String(item?.sex ?? '').trim() === '2';
            const isPregnant = toFlag(item?.is_pregnant) || hasDiagRegex(item, /^(O[0-9]{2}|Z321|Z33|Z34|Z35|Z36)/i);
            const is13To24Eligible = anemiaCriteria.hasAgeBand13To24Years && isFemale && !isPregnant;
            const isChildBand = anemiaCriteria.hasAgeBand6To12Months || anemiaCriteria.hasAgeBand3To6Years;
            const hasAge = anemiaCriteria.hasAgeBand13To24Years
                ? is13To24Eligible
                : (isChildBand || toFlag(item?.age_eligible));
            const hasCbc = toFlag(item?.has_anemia_cbc);
            const hasHbHct = toFlag(item?.has_anemia_hbhct);
            const requiresCbc = anemiaCriteria.hasAgeBand13To24Years;
            const requiresHbHct = isChildBand;
            const hasLab = requiresCbc ? hasCbc : (requiresHbHct ? hasHbHct : toFlag(item?.has_anemia_lab));
            const hasDiag = requiresCbc
                ? (hasDiagCodes(item, ['Z138']) || (toFlag(item?.has_anemia_diag) && !hasDiagCodes(item, ['Z130'])))
                : requiresHbHct
                    ? (hasDiagCodes(item, ['Z130']) || (toFlag(item?.has_anemia_diag) && !hasDiagCodes(item, ['Z138'])))
                    : (toFlag(item?.has_anemia_diag) || hasDiagCodes(item, ['Z130', 'Z138']));
            const diagLabel = requiresCbc ? 'Diagnosis Z138' : requiresHbHct ? 'Diagnosis Z130' : 'Diagnosis Z130/Z138';
            const ageMissingLabel = anemiaCriteria.hasAgeBand13To24Years
                ? (!isFemale ? ' หญิงอายุ 13-24 ปี (เฉพาะเพศหญิง)' : isPregnant ? ' หญิง 13-24 ปี (ไม่นับหญิงตั้งครรภ์)' : ` ${anemiaCriteria.ageLabel}`)
                : ` อายุ ${anemiaCriteria.ageLabel}`;
            const hasAdp = toFlag(item?.has_anemia_adp) || hasAnyCodeValue(item?.adp_names, ['13001']) || hasAnyCodeValue(item?.anc_adp_codes, ['13001']);
            const isMatched = hasAge && hasLab && hasDiag && hasAdp;
            const bandRule = anemiaCriteria.bandRule;
            const sourceLabel = bandRule?.shortLabel || 'คัดกรองโลหิตจาง';
            const anemiaServiceEvidence = hasAge && (hasLab || hasDiag || hasAdp);
            if (isMatched || anemiaServiceEvidence) {
                subfunds.push(`🩸 ${sourceLabel}${hasAdp ? ' (13001)' : ''}`);
            }
            const matchedConditions = [
                hasAge ? `อายุ ${anemiaCriteria.ageLabel}` : '',
                hasLab ? anemiaCriteria.labLabel : '',
                hasDiag ? diagLabel : '',
                hasAdp ? 'ADP 13001' : '',
            ].filter(Boolean);
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAdp, ' ADP 13001', [
                    { met: hasAge, label: ageMissingLabel },
                    { met: hasLab, label: ` ${anemiaCriteria.labLabel}` },
                    { met: hasDiag, label: ` ${diagLabel}` },
                ], hasAge && (hasLab || hasDiag)),
                undefined,
                isMatched,
                matchedConditions
            );
        }

        if (fundId === 'syphilis_screening_male') {
            const isMale = String(item?.sex ?? '').trim() === '1';
            const hasLab = toFlag(item?.has_syphilis_lab) || hasValue(item?.syphilis_lab_names) || hasValue(item?.syphilis_service_names);
            const hasAdp = item?.has_syphilis_adp !== undefined
                ? (toFlag(item?.has_syphilis_adp) || /\b(36003|36006)\b/.test(String(item?.syphilis_service_names || '')))
                : true;
            const isMatched = isMale && hasLab && hasAdp;
            if (hasLab || isMale) subfunds.push('🧪 คัดกรองซิฟิลิส (ชาย)');
            return buildStatusResult(
                subfunds,
                [
                    isMale ? '' : ' เพศชาย',
                    hasLab ? '' : ' Lab/บริการซิฟิลิส 36003 หรือ 36006',
                    item?.has_syphilis_adp !== undefined && !hasAdp ? ' ADP 36003 หรือ 36006' : '',
                ].filter(Boolean),
                hasLab && !isMale ? 'ไม่ใช่ประชาชนทั่วไปเพศชาย' : undefined,
                isMatched,
                [
                    isMale ? 'เพศชาย' : '',
                    hasLab ? 'Lab ซิฟิลิส' : '',
                    hasAdp ? 'ADP 36003/36006' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'iron_supplement') {
            const hasAge = toFlag(item?.age_eligible) || (item?.sex === '2' && item?.age >= 13 && item?.age <= 45);
            const hasDiag = toFlag(item?.has_iron_diag) || hasDiagCodes(item, ['Z130']);
            const hasAdp = toFlag(item?.has_iron_adp) || hasAnyCodeValue(item?.adp_names, ['14001']) || hasAnyCodeValue(item?.anc_adp_codes, ['14001']);
            const hasIronMed = toFlag(item?.has_iron_med);
            const isMatched = hasAge && hasDiag && hasAdp && hasIronMed;
            const ironServiceEvidence = hasAge && (hasIronMed || hasDiag || hasAdp);
            if (isMatched || ironServiceEvidence) subfunds.push('💊 เสริมธาตุเหล็ก');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAdp, ' ADP 14001', [
                    { met: hasAge, label: ' หญิงอายุ 13-45 ปี' },
                    { met: hasDiag, label: ' Diagnosis Z130' },
                    { met: hasIronMed, label: ' ยาเสริมธาตุเหล็ก' },
                ], hasAge && (hasIronMed || hasDiag)),
                undefined,
                isMatched
            );
        }

        if (fundId === 'ferrokid_child') {
            const ageMonths = Number(item?.age_month ?? -1);
            const hasAge = toFlag(item?.ferrokid_age_eligible)
                || (ageMonths >= 6 && ageMonths <= 12);
            const hasDiag = toFlag(item?.has_ferrokid_diag) || hasDiagCodes(item, ['Z130']);
            const hasMed = toFlag(item?.has_ferrokid_med) || toFlag(item?.has_ferrokid);
            const isMatched = hasAge && hasDiag && hasMed;
            if (hasMed || hasDiag) subfunds.push('🧒 เสริมธาตุเหล็กเด็ก (Ferrokid)');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(true, '', [
                    { met: hasAge, label: ' อายุ 6-12 เดือน' },
                    { met: hasDiag, label: ' Diagnosis Z130' },
                    { met: hasMed, label: ' ยา Ferrokid' },
                ], hasMed || hasDiag),
                undefined,
                isMatched
            );
        }

        const pp2569Labels: Record<string, { label: string; age: string; evidence: string; channel: string; requireSex?: string }> = {
            mental_health_counselling: {
                label: 'ปรึกษาสุขภาพจิต',
                age: 'อายุ 12 ปีขึ้นไป',
                evidence: 'ST-5/9Q หรือบริการ counselling',
                channel: 'e-Claim',
            },
            gender_affirming_hormone: {
                label: 'ฮอร์โมนยืนยันเพศสภาพ',
                age: 'ตาม protocol 1-4',
                evidence: 'บริการ/แล็บ/ยา hormone',
                channel: 'KTB/VMI',
            },
            latent_tb_screening: {
                label: 'คัดกรอง Latent TB',
                age: 'กลุ่มเสี่ยงตามแนวทาง TB',
                evidence: 'IGRA หรือบริการคัดกรองวัณโรคระยะแฝง',
                channel: 'NTIP/TB Data Hub',
            },
            osteoporosis_screening: {
                label: 'คัดกรองกระดูกพรุน',
                age: 'หญิงอายุ 60 ปีขึ้นไป',
                evidence: 'FRAX/DXA/BMD',
                channel: 'KTB',
                requireSex: '2',
            },
            autism_tdas_screening: {
                label: 'คัดกรอง TDAS',
                age: 'เด็ก 12-60 เดือน',
                evidence: 'TDAS หรือบริการคัดกรองออทิสติก',
                channel: 'KTB',
            },
        };

        if (pp2569Labels[fundId]) {
            const meta = pp2569Labels[fundId];
            const hasAge = toFlag(item?.age_eligible) || !item?.age_eligible;
            const hasSex = meta.requireSex ? String(item?.sex ?? '').trim() === meta.requireSex : true;
            const hasEvidence = toFlag(item?.has_specific_evidence) || hasValue(item?.specific_lab_names) || hasValue(item?.specific_service_names);
            const hasDiag = toFlag(item?.has_specific_diag) || hasValue(item?.specific_diags);
            const isMatched = hasAge && hasSex && hasEvidence;
            if (hasAge || hasEvidence || hasDiag) subfunds.push(`${meta.label} (${meta.channel})`);
            return buildStatusResult(
                subfunds,
                [
                    hasAge ? '' : ` ${meta.age}`,
                    hasSex ? '' : ' เพศหญิง',
                    hasEvidence ? '' : ` ${meta.evidence}`,
                ].filter(Boolean),
                hasDiag && !hasEvidence ? 'พบ diagnosis ใกล้เคียง แต่ยังไม่พบหลักฐานบริการ/lab' : undefined,
                isMatched,
                [
                    hasAge ? meta.age : '',
                    hasSex ? '' : '',
                    hasEvidence ? meta.evidence : '',
                    meta.channel,
                ].filter(Boolean)
            );
        }

        if (fundId === 'anc') {
            const hasVisitAdp = toFlag(item?.has_anc_visit) || hasAnyCodeValue(item?.anc_adp_codes, ['30011']);
            // ANC sub-services (ultrasound, lab and dental) are separate claim
            // items. Do not label them as a near-miss ANC Visit merely because
            // the visit also carries Z34/Z35.
            if (!hasVisitAdp && hasDedicatedAncService(item)) {
                return buildStatusResult([], [], undefined, false);
            }
            const ancVisitEvidence = hasVisitAdp || hasAncDiag;
            const isMatched = isFemale && hasAncDiag && hasVisitAdp;
            if (ancVisitEvidence) subfunds.push('🤰 ANC Visit');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasVisitAdp, ' ADP 30011', [
                    { met: isFemale, label: ' เพศหญิง' },
                    { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
                ], isFemale && hasAncDiag),
                ancVisitEvidence && !isFemale ? 'เพศชาย ไม่สามารถรับบริการ ANC Visit' : undefined,
                isMatched
            );
        }

        if (fundId === 'anc_ultrasound') {
            const hasAncUs = toFlag(item?.has_anc_us) || hasAnyCodeValue(item?.anc_adp_codes, ['30010']);
            // ADP 30010 เป็นหลักฐานบริการ ANC Ultrasound โดยไม่ตรวจ xray_head ซ้ำ
            if (!hasAncUs) return buildStatusResult([], [], undefined, false);
            const hasUltrasoundEvidence = hasAncUs;
            const ancUsEvidence = hasAncUs;
            const isMatched = isFemale && hasAncDiag && hasUltrasoundEvidence;
            if (ancUsEvidence) subfunds.push('📽️ ANC Ultrasound');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAncUs, ' ADP 30010', [
                    { met: isFemale, label: ' เพศหญิง' },
                    { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
                ], isFemale && hasAncDiag),
                ancUsEvidence && !isFemale ? 'เพศชาย ไม่สามารถรับบริการ ANC Ultrasound' : undefined,
                isMatched
            );
        }

        if (fundId === 'anc_lab_1') {
            const hasAncLab1Adp = toFlag(item?.has_anc_lab1) || hasAnyCodeValue(item?.anc_adp_codes, ['30012']);
            const ancLab1Requirements = getAncLab1Requirements(item, hasAncDiag);
            const ancLab1ServiceEvidence = toFlag(item?.anc_lab1_complete)
                && !(toFlag(item?.has_anc_lab2) || hasAnyCodeValue(item?.anc_adp_codes, ['30013']));
            const isMatched = hasAncLab1Adp && ancLab1Requirements.every((requirement) => requirement.met);
            if (hasAncLab1Adp || ancLab1ServiceEvidence) subfunds.push(siteSettings.lab_costs?.rules?.find((r) => r.key === 'anc_lab_1')?.label || '💉 ANC Lab 1');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAncLab1Adp, ' ADP 30012', ancLab1Requirements, ancLab1ServiceEvidence),
                (hasAncLab1Adp || ancLab1ServiceEvidence) && !isFemale ? 'เพศชาย ไม่สามารถรับบริการ ANC Lab 1' : undefined,
                isMatched
            );
        }

        if (fundId === 'anc_lab_2') {
            const hasAncLab2Adp = toFlag(item?.has_anc_lab2) || hasAnyCodeValue(item?.anc_adp_codes, ['30013']);
            const ancLab2Requirements = getAncLab2Requirements(item, hasAncDiag);
            const ancLab2ServiceEvidence = toFlag(item?.anc_lab2_hiv) && toFlag(item?.anc_lab2_syphilis)
                && !toFlag(item?.anc_lab1_complete)
                && !(toFlag(item?.has_anc_lab1) || hasAnyCodeValue(item?.anc_adp_codes, ['30012']));
            const isMatched = hasAncLab2Adp && ancLab2Requirements.every((requirement) => requirement.met);
            if (hasAncLab2Adp || ancLab2ServiceEvidence) subfunds.push(siteSettings.lab_costs?.rules?.find((r) => r.key === 'anc_lab_2')?.label || '💉 ANC Lab 2');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasAncLab2Adp, ' ADP 30013', ancLab2Requirements, ancLab2ServiceEvidence),
                (hasAncLab2Adp || ancLab2ServiceEvidence) && !isFemale ? 'เพศชาย ไม่สามารถรับบริการ ANC Lab 2' : undefined,
                isMatched
            );
        }

        if (fundId === 'anc_dental_exam') {
            const hasExam = toFlag(item?.has_anc_dental_exam) || hasAnyCodeValue(item?.anc_adp_codes, ['30008']);
            const hasExamProcedure = toFlag(item?.has_anc_dental_exam_procedure)
                || hasAnyCodeValue(item?.dental_procedure_codes, ANC_DENTAL_EXAM_PROCEDURE_CODES);
            const hasExamProcedurePair = toFlag(item?.has_anc_dental_exam_procedure) || hasMatchingDentalProcedureIcd9(
                item?.dental_procedure_pairs,
                ANC_DENTAL_EXAM_PROCEDURE_CODES,
                ANC_DENTAL_EXAM_ICD9,
            );
            const ancDentalExamEvidence = isFemale && (hasExam || hasAncDiag || hasExamProcedure);
            const isMatched = isFemale && hasAncDiag && hasExamProcedurePair && hasExam;
            if (ancDentalExamEvidence) subfunds.push('🦷 ANC ตรวจฟัน');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasExam, ' ADP 30008', [
                    { met: isFemale, label: ' เพศหญิง' },
                    { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
                    { met: hasExamProcedurePair, label: ` ICD10TM ${ANC_DENTAL_EXAM_PROCEDURE_CODES.join('/')} + หัตถการ ICD-9 ${ANC_DENTAL_EXAM_ICD9}` },
                ], isFemale && hasAncDiag && hasExamProcedure),
                undefined,
                isMatched
            );
        }

        if (fundId === 'anc_dental_clean') {
            const hasClean = toFlag(item?.has_anc_dental_clean) || hasAnyCodeValue(item?.anc_adp_codes, ['30009']);
            const hasCleanProcedure = toFlag(item?.has_anc_dental_clean_procedure)
                || hasAnyCodeValue(item?.dental_procedure_codes, ANC_DENTAL_CLEAN_PROCEDURE_CODES);
            const hasCleanProcedurePair = toFlag(item?.has_anc_dental_clean_procedure) || hasMatchingDentalProcedureIcd9(
                item?.dental_procedure_pairs,
                ANC_DENTAL_CLEAN_PROCEDURE_CODES,
                ANC_DENTAL_CLEAN_ICD9,
            );
            const ancDentalCleanEvidence = isFemale && (hasClean || hasAncDiag || hasCleanProcedure);
            const isMatched = isFemale && hasAncDiag && hasCleanProcedurePair && hasClean;
            if (ancDentalCleanEvidence) subfunds.push('🪥 ANC ขัดทำความสะอาดฟัน');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasClean, ' ADP 30009', [
                    { met: isFemale, label: ' เพศหญิง' },
                    { met: hasAncDiag, label: ' Diagnosis Z34/Z35' },
                    { met: hasCleanProcedurePair, label: ` ICD10TM ${ANC_DENTAL_CLEAN_PROCEDURE_CODES.join('/')} + หัตถการ ICD-9 ${ANC_DENTAL_CLEAN_ICD9}` },
                ], isFemale && hasAncDiag && hasCleanProcedure),
                undefined,
                isMatched
            );
        }

        if (fundId === 'postnatal_care') {
            const hasPpCare = toFlag(item?.has_post_care) || hasAnyCodeValue(item?.pp_adp_codes, ['30015']);
            const isMatched = hasPostpartumDiag && hasPpCare;
            if (hasPostpartumDiag || hasPpCare) subfunds.push('🤱 ตรวจหลังคลอด');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasPpCare, ' ADP 30015', [
                    { met: hasPostpartumDiag, label: ' Diagnosis Z390/Z391/Z392' },
                ], hasPostpartumDiag),
                undefined,
                isMatched
            );
        }

        if (fundId === 'postnatal_supplements') {
            const hasPpSupp = toFlag(item?.has_post_supp) || hasAnyCodeValue(item?.pp_adp_codes, ['30016']);
            const hasPostIronMed = toFlag(item?.has_post_iron_med);
            const postpartumSuppEvidence = isFemale && (hasPostpartumSpecificDiag || hasPpSupp);
            const isMatched = isFemale && hasPostpartumSpecificDiag && hasPpSupp && hasPostIronMed;
            if (postpartumSuppEvidence) subfunds.push('💊 เสริมธาตุเหล็กหลังคลอด');
            return buildStatusResult(
                subfunds,
                getNearStatusMissing(hasPpSupp, ' ADP 30016', [
                    { met: isFemale, label: ' เพศหญิง' },
                    { met: hasPostpartumSpecificDiag, label: ' Diagnosis Z391/Z392' },
                    { met: hasPostIronMed, label: ' ยาเสริมธาตุเหล็ก' },
                ], isFemale && (hasPostpartumSpecificDiag || hasPpSupp)),
                undefined,
                isMatched
            );
        }

        if (fundId === 'fluoride') {
            const hasFluoride = toFlag(item?.has_fluoride) || toFlag(item?.has_specific_adp) || hasAnyCodeValue(item?.anc_adp_codes, ['15001']);
            if (hasFluoride) subfunds.push('🦷 เคลือบฟลูออไรด์');
            return buildStatusResult(subfunds, [hasFluoride ? '' : ' ADP 15001'].filter(Boolean));
        }

        if (fundId === 'contraceptive_pill') {
            const hasZ304Diag = hasDiagCodes(item, ['Z304']);
            const adpNames = String(item?.adp_names || '').toUpperCase();
            const hasAnna = hasAnyCodeValue(item?.fp_adp_codes, ['FP003_1']) || adpNames.includes('ANNA');
            const hasLynestrenol = hasAnyCodeValue(item?.fp_adp_codes, ['FP003_2']) || adpNames.includes('LYNESTRENOL');
            const hasEmergencyPill = hasAnyCodeValue(item?.fp_adp_codes, ['FP003_3']);
            const hasFpPill = toFlag(item?.has_fp_pill) || toFlag(item?.has_specific_adp) || hasAnna || hasLynestrenol || hasEmergencyPill;
            const emergencyYearQty = Number(item?.fp_emergency_year_qty || 0);
            const pillMissing = getNearStatusMissing(hasFpPill, ' ADP FP003_1 (Anna), FP003_2 (Lynestrenol) หรือ FP003_3 (ฉุกเฉิน)', [
                { met: hasZ304Diag, label: ' Diagnosis Z304 (การเฝ้าระวังการใช้ยาคุมกำเนิด)' },
            ], hasZ304Diag);
            if (emergencyYearQty > 2) pillMissing.push(` FP003_3 เกิน 2 แผง/ปี (พบ ${emergencyYearQty})`);
            
            // Only count as matched if they have the specific Z304 diagnosis as requested
            const isMatched = hasZ304Diag && hasFpPill && emergencyYearQty <= 2;
            
            if (hasZ304Diag || hasFpPill || hasFpDiag) subfunds.push('💊 ยาเม็ดคุมกำเนิด');
            
            return buildStatusResult(
                subfunds,
                pillMissing,
                undefined,
                isMatched
            );
        }

        if (fundId === 'condom') {
            const hasZ304Diag = hasDiagCodes(item, ['Z304']);
            const hasInjection = toFlag(item?.has_fp_condom) || toFlag(item?.has_specific_adp) || hasAnyCodeValue(item?.fp_adp_codes, ['FP003_4']);
            const injectionYearCount = Number(item?.fp_injection_year_count || 0);
            const injectionMissing = getNearStatusMissing(hasInjection, ' ADP FP003_4', [
                { met: hasZ304Diag, label: ' Diagnosis Z304' },
            ], hasZ304Diag);
            if (injectionYearCount > 5) injectionMissing.push(` FP003_4 เกิน 5 ครั้ง/ปี (พบ ${injectionYearCount})`);
            const isMatched = hasZ304Diag && hasInjection && injectionYearCount <= 5;
            if (hasZ304Diag || hasInjection || hasFpDiag) subfunds.push('💉 ยาฉีดคุมกำเนิด');
            return buildStatusResult(
                subfunds,
                injectionMissing,
                undefined,
                isMatched
            );
        }

        if (fundId === 'fp') {
            const hasFpAdp = toFlag(item?.has_fp_adp) || hasValue(item?.fp_adp_codes);
            const fpResult = evaluateFamilyPlanningEvidence({
                diagnosisCodes: item?.fp_diags || [item?.pdx, item?.dx0, item?.dx1, item?.dx2, item?.dx3, item?.dx4, item?.dx5].filter(Boolean).join(','),
                adpCodes: item?.fp_adp_codes,
                procedureCodes: item?.fp_icd9_codes,
                emergencyPillYearQuantity: item?.fp_emergency_year_qty,
                injectionYearCount: item?.fp_injection_year_count,
            });
            const isMatched = fpResult.matched;
            if (hasFpDiag || hasFpAdp) subfunds.push('💊 วางแผนครอบครัว');
            return buildStatusResult(
                subfunds,
                fpResult.missing.map((message) => ` ${message}`),
                undefined,
                isMatched
            );
        }

        if (fundId === 'clopidogrel') {
            const hasDrug = toFlag(item?.has_clopidogrel) || toFlag(item?.has_clopidogrel_drug);
            if (hasDrug) subfunds.push(`💊 ${clopidogrelLabel}`);
            return buildStatusResult(subfunds, [hasDrug ? '' : ` รายการยา ${clopidogrelLabel}`].filter(Boolean));
        }

        if (fundId === 'chemo') {
            const hasChemo = toFlag(item?.has_chemo_diag) || hasDiagRegex(item, /^Z51[12]/);
            if (hasChemo) subfunds.push('⚗️ เคมีบำบัด');
            return buildStatusResult(subfunds, [hasChemo ? '' : ' Diagnosis Z511/Z512'].filter(Boolean));
        }

        if (fundId === 'hepc') {
            const birthBefore2535 = toFlag(item?.birth_before_2535) || (item?.birthday ? new Date(item.birthday).getTime() < new Date('1992-01-01').getTime() : false);
            const hasDiag = toFlag(item?.has_z115_diag) || hasDiagCodes(item, ['Z115']);
            const hasLab = toFlag(item?.has_hepc_lab) || hasValue(item?.hepc_lab_names) || hasValue(item?.hepc_service_names);
            if (!hasLab) return buildStatusResult([], [], undefined, false);
            const isMatched = birthBefore2535 && hasDiag && hasLab;
            subfunds.push('🩹 คัดกรองไวรัสตับอักเสบซี');
            return buildStatusResult(
                subfunds,
                [
                    birthBefore2535 ? '' : ' เกิดก่อน พ.ศ.2535',
                    hasDiag ? '' : ' Diagnosis Z11.5',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    birthBefore2535 ? 'เกิดก่อน พ.ศ.2535' : '',
                    hasDiag ? 'Diagnosis Z11.5' : '',
                    hasLab ? 'Lab Anti-HCV' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'hepb') {
            const birthBefore2535 = toFlag(item?.birth_before_2535) || (item?.birthday ? new Date(item.birthday).getTime() < new Date('1992-01-01').getTime() : false);
            const hasDiag = toFlag(item?.has_z115_diag) || hasDiagCodes(item, ['Z115']);
            const hasLab = toFlag(item?.has_hepb_lab) || hasValue(item?.hepb_lab_names) || hasValue(item?.hepb_service_names);
            if (!hasLab) return buildStatusResult([], [], undefined, false);
            const isMatched = birthBefore2535 && hasDiag && hasLab;
            subfunds.push('🧫 คัดกรองไวรัสตับอักเสบบี');
            return buildStatusResult(
                subfunds,
                [
                    birthBefore2535 ? '' : ' เกิดก่อน พ.ศ.2535',
                    hasDiag ? '' : ' Diagnosis Z11.5',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    birthBefore2535 ? 'เกิดก่อน พ.ศ.2535' : '',
                    hasDiag ? 'Diagnosis Z11.5' : '',
                    hasLab ? 'Lab HBsAg' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'rehab') {
            const hasRehab = toFlag(item?.has_rehab_diag) || hasDiagRegex(item, /^Z50/);
            if (hasRehab) subfunds.push('♿ ฟื้นฟูสมรรถภาพ');
            return buildStatusResult(subfunds, [hasRehab ? '' : ' Diagnosis Z50'].filter(Boolean));
        }

        if (fundId === 'crrt') {
            const hasCrrt = toFlag(item?.has_crrt_diag) || hasDiagRegex(item, /^Z49|^N185/);
            if (hasCrrt) subfunds.push('🏥 ฟอกเลือด (CRRT)');
            return buildStatusResult(subfunds, [hasCrrt ? '' : ' Diagnosis Z49/N185'].filter(Boolean));
        }

        if (fundId === 'robot') {
            const hasRobot = toFlag(item?.has_robot_item) || hasText(item?.proc_name, /ROBOT/) || hasText(item?.service_name, /ROBOT/);
            if (hasRobot) subfunds.push('🤖 ผ่าตัดหุ่นยนต์');
            return buildStatusResult(subfunds, [hasRobot ? '' : ' หัตถการ Robot'].filter(Boolean));
        }

        if (fundId === 'proton') {
            const hasProton = toFlag(item?.has_proton_diag) || hasDiagCodes(item, ['Z510']);
            if (hasProton) subfunds.push('⚛️ รังสีรักษา (Proton)');
            return buildStatusResult(subfunds, [hasProton ? '' : ' Diagnosis Z510'].filter(Boolean));
        }

        if (fundId === 'cxr') {
            const hasCxr = toFlag(item?.has_cxr_item) || hasText(item?.service_name, /CXR|CHEST X-?RAY/) || hasText(item?.proc_name, /CXR|CHEST X-?RAY/);
            if (hasCxr) subfunds.push('🩻 อ่านฟิล์ม CXR');
            return buildStatusResult(subfunds, [hasCxr ? '' : ' รายการ CXR'].filter(Boolean));
        }

        if (fundId === 'ttm_massage') {
            const hasOper = toFlag(item?.has_ttm_oper) || toFlag(item?.has_massage_oper);
            const hasDiag = toFlag(item?.has_ttm_diag);
            const hasLicense = toFlag(item?.has_provider_license) || hasValue(item?.provider_license_no);
            const duration = Number(item?.service_duration_min || 0);
            const isMatched = hasOper && hasDiag && hasLicense;
            if (hasOper || hasDiag) subfunds.push('💆 นวดไทยเพื่อการรักษา (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasOper ? '' : ' หัตถการนวดรักษา (900-78-1x)',
                    hasDiag ? '' : ' Diagnosis โรคกล้ามเนื้อ/อัมพฤกษ์',
                    hasLicense ? '' : ' เลขที่ใบประกอบวิชาชีพแพทย์แผนไทย',
                    duration > 0 && duration < 45 ? ' เวลาบริการน้อยกว่า 45 นาที' : '',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasOper ? 'หัตถการนวด' : '',
                    hasDiag ? 'วินิจฉัยโรคกล้ามเนื้อ/ข้อ' : '',
                    hasLicense ? `ใบประกอบ: ${item?.provider_license_no || 'มี'}` : '',
                    duration >= 45 ? `${duration} นาที` : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'ttm_compress') {
            const hasOper = toFlag(item?.has_ttm_oper) || toFlag(item?.has_compress_oper);
            const hasDiag = toFlag(item?.has_ttm_diag);
            const hasProvider = hasValue(item?.provider_name) || toFlag(item?.has_provider_license);
            const isMatched = hasOper && hasDiag;
            if (hasOper || hasDiag) subfunds.push('🌿 ประคบสมุนไพร (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasOper ? '' : ' หัตถการประคบสมุนไพร (900-78-20)',
                    hasDiag ? '' : ' Diagnosis ที่สอดคล้อง',
                    hasProvider ? '' : ' ผู้ให้บริการแพทย์แผนไทย',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasOper ? 'หัตถการประคบ' : '',
                    hasDiag ? 'วินิจฉัยโรคกล้ามเนื้อ' : '',
                    hasProvider ? `ผู้ตรวจ: ${item?.provider_name || 'มี'}` : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'ttm_steam') {
            const hasOper = toFlag(item?.has_ttm_oper) || toFlag(item?.has_steam_oper);
            const hasDiag = toFlag(item?.has_ttm_diag);
            const isMatched = hasOper && hasDiag;
            if (hasOper || hasDiag) subfunds.push('♨️ อบไอน้ำสมุนไพร (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasOper ? '' : ' หัตถการอบสมุนไพร (900-78-00)',
                    hasDiag ? '' : ' Diagnosis โรคทางเดินหายใจ/ภูมิแพ้/ปวดเมื่อย',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasOper ? 'หัตถการอบสมุนไพร' : '',
                    hasDiag ? 'วินิจฉัยที่สอดคล้อง' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'ttm_postnatal') {
            const hasOper = toFlag(item?.has_postnatal_oper);
            const hasDiag = toFlag(item?.has_postnatal_diag);
            const isMatched = hasOper && hasDiag;
            if (hasOper || hasDiag) subfunds.push('🤱 ฟื้นฟูมารดาหลังคลอด (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasOper ? '' : ' หัตถการฟื้นฟูหลังคลอด (900-77-xx ทับหม้อเกลือ/ประคบ)',
                    hasDiag ? '' : ' Diagnosis ดูแลหลังคลอด Z39.1/Z39.2',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasOper ? 'หัตถการฟื้นฟูหลังคลอด' : '',
                    hasDiag ? 'Diagnosis หลังคลอด' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'fecal_fit_test') {
            const hasAge = toFlag(item?.age_eligible) || (age >= 50 && age <= 70);
            const hasFit = toFlag(item?.has_fit_test) || hasValue(item?.fit_test_result) || hasValue(item?.fit_service_names);
            const hasFitAdp = toFlag(item?.has_fit_adp);
            const isMatched = hasAge && hasFit && hasFitAdp;
            if (hasFit) subfunds.push('🔬 คัดกรองมะเร็งลำไส้ใหญ่ Fit Test');
            return buildStatusResult(
                subfunds,
                [
                    hasAge ? '' : ' อายุ 50-70 ปี',
                    hasFit ? '' : ' รหัส 1B0060/1B0061 หรือผล Fit Test',
                    hasFitAdp ? '' : ' ADP 90005',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasAge ? 'อายุ 50-70 ปี' : '',
                    hasFit ? `ผล Fit Test: ${item?.fit_test_result || item?.fit_service_names || 'ตรวจแล้ว'}` : '',
                    hasFitAdp ? 'ADP 90005' : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'ncd_screening') {
            const hasAge = toFlag(item?.age_eligible) || age >= 35;
            const hasBp = toFlag(item?.has_bp) || (Number(item?.bps) > 0 && Number(item?.bpd) > 0);
            const hasBmi = toFlag(item?.has_bmi) || Number(item?.bmi) > 0 || (Number(item?.weight) > 0 && Number(item?.height) > 0);
            const hasFbs = toFlag(item?.has_fbs) || hasValue(item?.fbs);
            const isMatched = hasAge && hasBp && hasBmi;
            if (hasBp || hasFbs || hasAge) subfunds.push('📊 คัดกรองเบาหวาน-ความดัน NCD (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasAge ? '' : ' อายุ 35 ปีขึ้นไป',
                    hasBp ? '' : ' ความดัน SBP/DBP',
                    hasBmi ? '' : ' ค่าดัชนีมวลกาย (BMI)',
                    hasFbs ? '' : ' ผลน้ำตาล FPG/DTX',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasAge ? `${age} ปี` : '',
                    hasBp ? `BP: ${item?.bps}/${item?.bpd}` : '',
                    hasBmi ? `BMI: ${Number(item?.bmi || 0).toFixed(1)}` : '',
                    hasFbs ? `FBS: ${item?.fbs}` : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'dspm_screening') {
            const hasAge = toFlag(item?.age_eligible) || age <= 5;
            const hasDspm = toFlag(item?.has_dspm) || hasValue(item?.dspm_code) || hasValue(item?.dspm_desc);
            const isMatched = hasAge && hasDspm;
            if (hasDspm) subfunds.push('👶 พัฒนาการเด็ก DSPM/DAIM (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasAge ? '' : ' เด็กอายุ 0-5 ปี',
                    hasDspm ? '' : ' รหัสพัฒนาการ 1B260-1B263',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasAge ? `${age} ปี` : '',
                    hasDspm ? `DSPM: ${item?.dspm_code || item?.dspm_desc || 'ประเมินแล้ว'}` : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'retinopathy_screening') {
            const hasDm = toFlag(item?.has_dm_diag);
            const hasExam = toFlag(item?.has_retinopathy_exam) || hasValue(item?.retinopathy_service_names);
            const isMatched = hasDm && hasExam;
            if (hasDm || hasExam) subfunds.push('👁️ คัดกรองจอประสาทตาเบาหวาน (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasDm ? '' : ' Diagnosis เบาหวาน E10-E14',
                    hasExam ? '' : ' รหัสบริการตรวจจอตา 1B0120',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasDm ? 'ผู้ป่วยเบาหวาน' : '',
                    hasExam ? `ตรวจจอตา: ${item?.retinopathy_service_names || 'ตรวจแล้ว'}` : '',
                ].filter(Boolean)
            );
        }

        if (fundId === 'foot_screening') {
            const hasDm = toFlag(item?.has_dm_diag);
            const hasExam = toFlag(item?.has_foot_exam) || hasValue(item?.foot_service_names);
            const isMatched = hasDm && hasExam;
            if (hasDm || hasExam) subfunds.push('🦶 คัดกรองสุขภาพเท้าเบาหวาน (43 แฟ้ม)');
            return buildStatusResult(
                subfunds,
                [
                    hasDm ? '' : ' Diagnosis เบาหวาน E10-E14',
                    hasExam ? '' : ' บันทึกการตรวจเท้า',
                ].filter(Boolean),
                undefined,
                isMatched,
                [
                    hasDm ? 'ผู้ป่วยเบาหวาน' : '',
                    hasExam ? `ตรวจเท้า: ${item?.foot_service_names || 'ตรวจแล้ว'}` : '',
                ].filter(Boolean)
            );
        }

        if (subfunds.length > 0) {
            return { status: 'สมบูรณ์', class: 'badge-success', icon: '✅', subfunds, matchedConditions: subfunds, missingConditions: [] as string[] };
        }

        return { status: 'ยังไม่เข้าเงื่อนไข', class: 'badge-warning', icon: '❓', subfunds, matchedConditions: [] as string[], missingConditions: [] as string[] };
    };

    const getManualEvidenceItems = (fundId: string) => {
        const evidence: Record<string, string[]> = {
            instrument: ['ตรวจ sticker/serial number หรือใบรับอุปกรณ์จากเอกสาร'],
            er_emergency: ['ตรวจใบส่งต่อ/หลักฐานรถและบันทึกดูแลระหว่างนำส่ง'],
            rehab: ['ตรวจแผนรักษา เวลาเริ่ม–สิ้นสุด และลายมือชื่อผู้ให้บริการ'],
            knee: ['ตรวจรายละเอียดตำแหน่ง เวลา และผู้ให้บริการแพทย์แผนไทย'],
            fluoride: ['ตรวจซี่ฟัน/ตำแหน่งและผู้ให้บริการในเวชระเบียนทันตกรรม'],
            anc_ultrasound: ['ตรวจคำสั่งแพทย์และรายงานผล Ultrasound'],
        };
        return evidence[fundId] || [];
    };
    const getStatusForFund = (item: any, fundId: string = activeFund) => {
        const base = getFundRuleStatus(item, fundId);
        const manualEvidenceConditions = getManualEvidenceItems(fundId);
        if (item?.eligibility_blocked || base.status === 'ยังไม่เข้าเงื่อนไข' || !toFlag(item?.opd_evidence_checked)) {
            return { ...base, manualEvidenceConditions };
        }

        const evidenceMissing = [
            toFlag(item?.has_provider) ? '' : 'แพทย์/ผู้ให้บริการประจำ visit',
            toFlag(item?.has_clinical_note) ? '' : 'บันทึกอาการสำคัญ/ประวัติ',
            toFlag(item?.has_lab_order) && !toFlag(item?.has_lab_result) ? 'ผล LAB ตามคำสั่ง' : '',
            Number(item?.invalid_charge_qty_count ?? 0) > 0 ? 'จำนวนรายการค่าใช้จ่ายต้องมากกว่า 0' : '',
            Number(item?.duplicate_charge_count ?? 0) > 0 ? 'ตรวจรายการค่าใช้จ่ายซ้ำ' : '',
            toFlag(item?.has_55020) && toFlag(item?.has_55021) ? 'เลือกค่าบริการ 55020 หรือ 55021 เพียงรายการเดียว' : '',
            toFlag(item?.has_observation_charge) && (toFlag(item?.has_55020) || toFlag(item?.has_55021))
                ? 'ห้ามเบิกเตียงสังเกตอาการร่วมกับ 55020/55021'
                : '',
        ].filter(Boolean);
        if (evidenceMissing.length === 0) return { ...base, manualEvidenceConditions };

        const missingConditions = Array.from(new Set([...(base.missingConditions || []), ...evidenceMissing]));
        return {
            ...base,
            status: `ขาด ${missingConditions.join(' + ')}`,
            class: missingConditions.length <= 2 ? 'badge-warning' : 'badge-danger',
            icon: missingConditions.length <= 2 ? '⚠️' : '❌',
            missingConditions,
            manualEvidenceConditions,
        };
    };
    const getStatus = (item: any) => getStatusForFund(item, activeFund);
    const getFdhFailureGuidance = (item: any, status = getStatus(item)) => {
        if (!isFdhProcessingFailed(item)) return '';
        if (status.missingConditions?.length > 0) {
            return `ข้อมูลต้นทางยังขาด: ${status.missingConditions.join(', ')}`;
        }
        if (hasRepCError(item) || hasRepDenyError(item)) {
            return `พบ REP: ${getRepImportLabel(item)} — คลิกปุ่ม REP เพื่อดูแนวทางแก้`;
        }
        return 'ข้อมูลต้นทางครบตามเกณฑ์เบื้องต้น แต่ ClaimDetail ไม่ระบุสาเหตุ ต้องนำเข้า REP เพื่อดูรหัสปฏิเสธ C/D';
    };
    const getStatusForFundRef = useRef(getStatusForFund);
    getStatusForFundRef.current = getStatusForFund;

    const trackFdhStatusForVns = async (targetVns: string[], silent = false) => {
        if (targetVns.length === 0) return { updated: 0, errors: 0 };
        setTrackingFdh(true);
        if (!silent) setTrackResult(null);
        setTrackProgress({ done: 0, total: targetVns.length, updated: 0, errors: 0 });
        try {
            const chunkSize = 15;
            let totalUpdated = 0;
            let totalErrors = 0;
            for (let i = 0; i < targetVns.length; i += chunkSize) {
                const chunk = targetVns.slice(i, i + chunkSize);
                const res = await fetch('/api/fdh/track-vns', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ vns: chunk }),
                });
                const json = await res.json();
                if (json.success) {
                    totalUpdated += json.summary?.updated ?? 0;
                    totalErrors += json.summary?.errors ?? 0;
                } else {
                    if (!silent) setTrackResult({ success: false, message: json.error || 'เกิดข้อผิดพลาด' });
                    return { updated: totalUpdated, errors: totalErrors + chunk.length };
                }
                setTrackProgress({ done: Math.min(i + chunkSize, targetVns.length), total: targetVns.length, updated: totalUpdated, errors: totalErrors });
            }
            if (!silent) {
                setTrackResult({ success: true, message: `ตรวจสอบสำเร็จ ${totalUpdated} รายการ${totalErrors > 0 ? ` (ผิดพลาด ${totalErrors} รายการ)` : ''}` });
            }
            void fetchFundData();
            return { updated: totalUpdated, errors: totalErrors };
        } catch (e) {
            if (!silent) setTrackResult({ success: false, message: e instanceof Error ? e.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ' });
            return { updated: 0, errors: targetVns.length };
        } finally {
            setTrackingFdh(false);
            setTrackProgress(null);
        }
    };

    const trackFdhStatus = async () => {
        if (filteredData.length === 0) return;
        const visibleSelected = selectedVns.filter((vn) => filteredData.some((row: any) => String(row.vn || '') === vn));
        const vns = visibleSelected.length > 0
            ? visibleSelected
            : filteredData.map((item: any) => String(item.vn || '')).filter(Boolean);
        await trackFdhStatusForVns(vns);
    };

    const handleRowClick = (item: any) => {
        const mockRecord: CheckRecord = {
            id: 0,
            vn: item.vn,
            an: item.an || undefined,
            hn: item.hn,
            patientName: item.patientName,
            fund: item.pttypename,
            serviceDate: item.serviceDate,
            serviceType: 'OPD',
            status: getStatus(item).status === 'สมบูรณ์' ? 'ready' : 'pending',
            issues: [],
            price: item.total_price || 0
        };
        setSelectedRecord(mockRecord);
    };

    // Show only visits that either match the fund or are close enough to warn what is missing.
    // คนที่สิทธิเดิมอยู่ในเครือข่ายไม่เข้าเงื่อนไขย้ายสิทธิทันที: แยกไปมุมมอง "ไม่เข้าเกณฑ์" ไม่นับและไม่ให้เลือกส่งเบิก
    const isChangeRightExcluded = (item: any, fundId: string = activeFund) => fundId === 'change_right' && Boolean(item?.eligibility_blocked);
    const actionableData = data.filter((item) => getStatus(item).status !== 'ยังไม่เข้าเงื่อนไข' && !isChangeRightExcluded(item));
    const changeRightExcludedData = data.filter((item) => isChangeRightExcluded(item));
    const changeRightLateCount = activeFund === 'change_right' ? actionableData.filter((item) => item?.late_right_seen_at).length : 0;
    const excludedAncServiceRows = activeFund === 'anc'
        ? data.filter((item) => (
            !toFlag(item?.has_anc_visit)
            && !hasAnyCodeValue(item?.anc_adp_codes, ['30011'])
            && hasDedicatedAncService(item)
        ))
        : [];
    const excludedAncFailedRows = excludedAncServiceRows.filter(isFdhProcessingFailed);
    const palliativeReviewData = activeFund === 'palliative'
        ? data.filter((item) => getPalliativeReview(item).shouldReview)
        : [];
    const palliativeQualifyingData = activeFund === 'palliative'
        ? data.filter((item) => getPalliativeReview(item).qualifiesForService)
        : [];
    const filteredData = showPalliativeReviewOnly && activeFund === 'palliative'
        ? palliativeReviewData
        : showPalliativeReviewOnly && activeFund === 'change_right'
        ? changeRightExcludedData
        : showRepCOnly
        ? actionableData.filter(hasRepCError)
        : showIncompleteOnly
            ? actionableData.filter((item) => getStatus(item).status !== 'สมบูรณ์')
            : actionableData;

    const visibleSelectedVns = useMemo(
        () => selectedVns.filter((vn) => filteredData.some((item: any) => String(item.vn || '') === vn
            && !(activeFund === 'change_right' && item?.eligibility_blocked))),
        [activeFund, filteredData, selectedVns]
    );

    const toggleSelectVn = (vn: string) => {
        setSelectedVns((prev) => (prev.includes(vn) ? prev.filter((item) => item !== vn) : [...prev, vn]));
    };

    const toggleSelectAllVisible = () => {
        const allVisibleVns = filteredData.filter((item: any) => !isChangeRightExcluded(item)).map((item: any) => String(item.vn || '')).filter(Boolean);
        if (allVisibleVns.length === 0) return;
        if (visibleSelectedVns.length === allVisibleVns.length) {
            setSelectedVns((prev) => prev.filter((vn) => !allVisibleVns.includes(vn)));
        } else {
            setSelectedVns((prev) => Array.from(new Set([...prev, ...allVisibleVns])));
        }
    };

    const selectUnsubmittedOrFixableVns = () => {
        const target = filteredData
            .filter((item: any) => !isChangeRightExcluded(item))
            .filter((item: any) => !hasFdhSubmissionData(item) || isFdhProcessingFailed(item) || hasRepCError(item))
            .map((item: any) => String(item.vn || ''))
            .filter(Boolean);
        setSelectedVns(target);
    };

    const handleSubmitSelectedFdhApi = async () => {
        if (visibleSelectedVns.length === 0 || submittingFdh) return;
        const confirmed = window.confirm(
            `ยืนยันส่งออกข้อมูล ${visibleSelectedVns.length} Visit ไปยัง FDH ผ่าน API เพื่อส่งเบิก/แก้ไขข้อมูล?\n\nหลังส่งสำเร็จระบบจะอัปเดตสถานะ FDH ของ Visit ที่เลือกให้อัตโนมัติ`
        );
        if (!confirmed) return;

        setSubmittingFdh(true);
        setFdhSubmitResult(null);
        const batchSize = 50;
        let totalSubmitted = 0;
        let totalFiles = 0;
        const submittedVns: string[] = [];
        try {
            for (let i = 0; i < visibleSelectedVns.length; i += batchSize) {
                const chunkVns = visibleSelectedVns.slice(i, i + batchSize);
                const uucByVn = Object.fromEntries(chunkVns.map((vn) => [vn, '1']));
                const res = await postFdhSubmission({
                    vns: chunkVns,
                    patientType: 'OPD',
                    profile: 'standard',
                    uucByVn,
                    confirm: true,
                });
                const json = await res.json().catch(() => ({}));
                if (!res.ok || !json.success) {
                    const issues: string[] = Array.isArray(json.validation?.errors)
                        ? json.validation.errors.slice(0, 8).map((e: any) => String(e.message || e))
                        : [];
                    setFdhSubmitResult({
                        kind: 'error',
                        title: json.error || json.message || 'ส่งข้อมูลไป FDH API ไม่สำเร็จ',
                        details: issues,
                    });
                    return;
                }
                totalSubmitted += Number(json.submittedVisits || chunkVns.length);
                totalFiles += Number(json.submittedFiles?.length || 0);
                submittedVns.push(...chunkVns);
            }

            const trackSummary = await trackFdhStatusForVns(submittedVns, true);
            setFdhSubmitResult({
                kind: 'success',
                title: `ส่งข้อมูลไป FDH API สำเร็จ ${totalSubmitted} Visit (${totalFiles} แฟ้ม) และอัปเดตสถานะ FDH แล้ว ${trackSummary.updated} รายการ`,
            });
            await fetchFundData();
        } catch (err) {
            setFdhSubmitResult({
                kind: 'error',
                title: err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์เพื่อส่ง FDH API ไม่สำเร็จ',
            });
        } finally {
            setSubmittingFdh(false);
        }
    };

    const isChangeRightAutoCompletable = useCallback((item: any) => {
        if (item?.eligibility_blocked) return false;
        const hospitalCode = String(item?.hospital_code || '').trim();
        const hospmain = String(item?.hospmain || '').trim();
        const ownHmain = !hospitalCode || hospmain === hospitalCode;
        if (!ownHmain) return false;
        const hasUcaeC = String(item?.nhso_ucae_type_code || '').trim().toUpperCase() === 'C';
        const zeroWalkin = Number(item?.zero_price_walkin_count || 0);
        const withinWindow = item?.within_immediate_window == null ? false : toFlag(item.within_immediate_window);
        // ตั้ง UCAE=C ต้องยืนยันผลตรวจสิทธิรายเคส จึงทำแบบกลุ่มได้เฉพาะลบ WALKIN
        return hasUcaeC && withinWindow && zeroWalkin > 0;
    }, []);

    const changeRightAutoCompletableVisits = useMemo(() => {
        if (activeFund !== 'change_right') return [];
        return filteredData.filter(isChangeRightAutoCompletable);
    }, [activeFund, filteredData, isChangeRightAutoCompletable]);

    const handleChangeRightAutoCompleteOne = async (item: any) => {
        const vn = String(item?.vn || '').trim();
        if (!vn) return;
        const hasUcaeC = String(item?.nhso_ucae_type_code || '').trim().toUpperCase() === 'C';
        const zeroWalkin = Number(item?.zero_price_walkin_count || 0);
        const hadPrevOther = toFlag(item?.had_prev_other_hmain);
        const actions = [
            !hasUcaeC ? 'ตั้งค่า visit_pttype.nhso_ucae_type_code = C' : '',
            zeroWalkin > 0 ? `ลบรายการ WALKIN ราคา 0 บาท (${zeroWalkin} รายการ)` : '',
        ].filter(Boolean).join(' + ');
        const rightCheckNote = !hasUcaeC
            ? '\n\n⚠️ กด OK เฉพาะเมื่อตรวจสิทธิ สปสช. ณ วันรับบริการแล้ว และพบข้อความ “เปลี่ยนหน่วยบริการเกิดสิทธิทันที”'
                + (hadPrevOther ? '' : '\nไม่พบว่า visit ก่อนหน้าเป็นบัตรทองของ รพ.อื่นใน HOSxP')
            : '';
        const lateRightNote = item?.late_right_seen_at
            ? `\n\n⚠️ เปิด visit เวลา ${String(item.vsttime || '').slice(0, 5)} แต่เห็นสิทธิใหม่ครั้งแรก ${item.late_right_seen_at} เสี่ยงติด 936`
            : '';
        if (!window.confirm(`ยืนยันแก้ไขข้อมูล เปลี่ยนสิทธิทันที สำหรับ VN ${vn} (${item.patientName || ''})?\nระบบจะดำเนินการ: ${actions || 'ตรวจสอบสถานะ'}${rightCheckNote}${lateRightNote}`)) return;

        setChangeRightCompletingVn(vn);
        setChangeRightCompletionMessage(null);
        try {
            const res = await fetch(`/api/hosxp/change-right-completion/${encodeURIComponent(vn)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nhsoRightConfirmed: !hasUcaeC }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || 'แก้ไขข้อมูลเปลี่ยนสิทธิทันทีไม่สำเร็จ');
            }
            const r = payload?.result || {};
            const doneParts = [
                r.ucaeUpdated ? 'ตั้งค่า UCAE = C' : '',
                r.walkinRemovedCount > 0 ? `ลบ WALKIN ${r.walkinRemovedCount} รายการ` : '',
            ].filter(Boolean);
            setChangeRightCompletionMessage({
                kind: 'success',
                text: `✅ แก้ไข VN ${vn} สำเร็จ: ${doneParts.length > 0 ? doneParts.join(' + ') : 'ข้อมูลครบแล้ว'} (พร้อมส่ง FDH API)`,
            });
            await fetchFundData();
        } catch (err) {
            setChangeRightCompletionMessage({
                kind: 'warning',
                text: `⚠️ VN ${vn}: ${err instanceof Error ? err.message : 'แก้ไขข้อมูลไม่สำเร็จ'}`,
            });
        } finally {
            setChangeRightCompletingVn(null);
        }
    };

    const handleChangeRightAutoCompleteBulk = async () => {
        if (changeRightAutoCompletableVisits.length === 0) return;
        if (!window.confirm(
            `ยืนยันลบ WALKIN ราคา 0 บาท ที่ชนกับ UCAE=C ทั้งหมด ${changeRightAutoCompletableVisits.length} เคส?\n\n` +
            `(ระบบบันทึก audit ใน z_fdh_change_right_audit ทุกรายการ)`
        )) return;

        setChangeRightBulkCompleting(true);
        setChangeRightCompletionMessage(null);
        try {
            const vns = changeRightAutoCompletableVisits.map((it) => String(it.vn || '').trim()).filter(Boolean);
            const res = await fetch('/api/hosxp/change-right-completion/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vns }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || 'Auto Complete เปลี่ยนสิทธิทันทีไม่สำเร็จ');
            }
            const r = payload.result || {};
            const failedNote = r.failedCount > 0 ? ` | ไม่สำเร็จ ${r.failedCount} รายการ (${r.failed?.[0]?.error || ''})` : '';
            setChangeRightCompletionMessage({
                kind: r.failedCount > 0 && r.updatedCount === 0 ? 'warning' : 'success',
                text: `✅ ลบ WALKIN ชนสำเร็จ ${r.updatedCount || 0} เคส (${r.walkinRemovedCount || 0} รายการ, ข้าม: ${r.skippedCount || 0})${failedNote}`,
            });
            await fetchFundData();
        } catch (err) {
            setChangeRightCompletionMessage({
                kind: 'warning',
                text: `⚠️ ${err instanceof Error ? err.message : 'Auto Complete ไม่สำเร็จ'}`,
            });
        } finally {
            setChangeRightBulkCompleting(false);
        }
    };

    const isFpgAutoCompletable = useCallback((item: any) => {
        if (item?.eligibility_blocked) return false;
        const hasAge = toFlag(item?.age_eligible);
        const hasLab = toFlag(item?.has_fpg_lab);
        const noDmDiag = item?.no_dm_diag !== undefined
            ? toFlag(item?.no_dm_diag)
            : ![item?.pdx, item?.dx0, item?.dx1, item?.dx2, item?.dx3, item?.dx4, item?.dx5]
                .some((d) => /^E1[0-4]/i.test(String(d || '').replace(/\./g, '').trim()));
        const hasDiag = toFlag(item?.has_fpg_diag) || hasDiagCodes(item, ['Z131', 'Z133', 'Z136']);
        const hasAdp = toFlag(item?.has_fpg_adp) || hasAnyCodeValue(item?.adp_names, ['12003']) || hasAnyCodeValue(item?.anc_adp_codes, ['12003']);
        return hasAge && hasLab && noDmDiag && (!hasDiag || !hasAdp);
    }, []);

    const fpgAutoCompletableVisits = useMemo(() => {
        if (activeFund !== 'fpg_screening') return [];
        return filteredData.filter(isFpgAutoCompletable);
    }, [activeFund, filteredData, isFpgAutoCompletable]);

    const handleFpgAutoCompleteOne = async (item: any) => {
        const vn = String(item?.vn || '').trim();
        if (!vn) return;
        const missingDiag = !(toFlag(item?.has_fpg_diag) || hasDiagCodes(item, ['Z131', 'Z133', 'Z136']));
        const missingAdp = !(toFlag(item?.has_fpg_adp) || hasAnyCodeValue(item?.adp_names, ['12003']));
        const parts = [missingDiag ? 'Diagnosis Z131' : '', missingAdp ? 'ADP 12003' : ''].filter(Boolean).join(' และ ');
        if (!window.confirm(`ยืนยันเติมข้อมูลที่ขาดอัตโนมัติสำหรับ VN ${vn} (${item.patientName || ''})?\nระบบจะเติม: ${parts}`)) return;

        setFpgCompletingVn(vn);
        setFpgCompletionMessage(null);
        try {
            const res = await fetch(`/api/hosxp/fpg-screening-completion/${encodeURIComponent(vn)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ diagCode: 'Z131' }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || 'เติมข้อมูลคัดกรองเบาหวานไม่สำเร็จ');
            }
            const added: string[] = [];
            if (payload?.result?.insertedDiag) added.push(`Diag ${payload.result.insertedDiag}`);
            if (payload?.result?.insertedAdp) added.push(`ADP 12003 (${payload.result.insertedAdp.icode})`);
            setFpgCompletionMessage({
                kind: 'success',
                text: `✅ เติมข้อมูล VN ${vn} สำเร็จ: ${added.length > 0 ? added.join(' + ') : 'ข้อมูลครบแล้ว'}`,
            });
            await fetchFundData();
        } catch (err) {
            setFpgCompletionMessage({
                kind: 'warning',
                text: `⚠️ VN ${vn}: ${err instanceof Error ? err.message : 'เติมข้อมูลไม่สำเร็จ'}`,
            });
        } finally {
            setFpgCompletingVn(null);
        }
    };

    const handleFpgAutoCompleteBulk = async () => {
        if (fpgAutoCompletableVisits.length === 0) return;
        const missingDiagCount = fpgAutoCompletableVisits.filter((it) => !(toFlag(it?.has_fpg_diag) || hasDiagCodes(it, ['Z131', 'Z133', 'Z136']))).length;
        const missingAdpCount = fpgAutoCompletableVisits.filter((it) => !(toFlag(it?.has_fpg_adp) || hasAnyCodeValue(it?.adp_names, ['12003']))).length;
        if (!window.confirm(
            `ยืนยันเติมข้อมูลคัดกรองเบาหวานอัตโนมัติทั้งหมด ${fpgAutoCompletableVisits.length} รายการ?\n` +
            `- เติม Diagnosis Z131: ${missingDiagCount} รายการ\n` +
            `- เติม ADP 12003: ${missingAdpCount} รายการ\n\n` +
            `(ระบบจะตรวจซ้ำเงื่อนไข อายุ 35-59 ปี + มี Lab FPG/FBS + ไม่มี E100-E149 ก่อนบันทึกทุกรายการ)`
        )) return;

        setFpgBulkCompleting(true);
        setFpgCompletionMessage(null);
        try {
            const vns = fpgAutoCompletableVisits.map((it) => String(it.vn || '').trim()).filter(Boolean);
            const res = await fetch('/api/hosxp/fpg-screening-completion/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vns, diagCode: 'Z131' }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || 'เติมข้อมูลคัดกรองเบาหวานอัตโนมัติไม่สำเร็จ');
            }
            const r = payload.result || {};
            const failedNote = r.failedCount > 0 ? ` | ไม่สำเร็จ ${r.failedCount} รายการ (${r.failed?.[0]?.error || ''})` : '';
            setFpgCompletionMessage({
                kind: r.failedCount > 0 && r.updatedCount === 0 ? 'warning' : 'success',
                text: `✅ เติมข้อมูลอัตโนมัติสำเร็จ ${r.updatedCount || 0} รายการ (เพิ่ม Z131: ${r.diagAddedCount || 0}, เพิ่ม ADP 12003: ${r.adpAddedCount || 0}, ข้ามที่ครบแล้ว: ${r.skippedCount || 0})${failedNote}`,
            });
            await fetchFundData();
        } catch (err) {
            setFpgCompletionMessage({
                kind: 'warning',
                text: `⚠️ ${err instanceof Error ? err.message : 'เติมข้อมูลอัตโนมัติไม่สำเร็จ'}`,
            });
        } finally {
            setFpgBulkCompleting(false);
        }
    };

    type PpfsAutoFundId = 'anemia_screening' | 'syphilis_screening_male' | 'iron_supplement' | 'ferrokid_child';
    const PPFS_AUTO_CONFIG: Record<PpfsAutoFundId, {
        title: string;
        actionLabel: string;
        prereqNote: string;
    }> = {
        anemia_screening: {
            title: 'คัดกรองโลหิตจาง',
            actionLabel: 'Z138/Z130 + ADP 13001',
            prereqNote: 'เด็ก 6-12 เดือน / 3-6 ปี (Hb/Hct → Z130) หรือหญิง 13-24 ปี ไม่ตั้งครรภ์ (CBC → Z138)',
        },
        syphilis_screening_male: {
            title: 'คัดกรองซิฟิลิส (ชาย)',
            actionLabel: 'ADP 36003 หรือ 36006',
            prereqNote: 'เพศชาย + มีผล Lab ซิฟิลิสจริงใน visit (TPHA→36006, VDRL/RPR→36003)',
        },
        iron_supplement: {
            title: 'เสริมธาตุเหล็ก',
            actionLabel: 'Z130 + ADP 14001',
            prereqNote: 'เพศหญิง อายุ 13-45 ปี + มีรายการยาเสริมธาตุเหล็กจริงใน visit',
        },
        ferrokid_child: {
            title: 'เสริมธาตุเหล็กเด็ก (Ferrokid)',
            actionLabel: 'Diagnosis Z130',
            prereqNote: 'อายุ 6-12 เดือน + มีรายการยา Ferrokid จริงใน visit',
        },
    };

    const isPpfsAutoFund = (fundId: string | null | undefined): fundId is PpfsAutoFundId =>
        fundId === 'anemia_screening' ||
        fundId === 'syphilis_screening_male' ||
        fundId === 'iron_supplement' ||
        fundId === 'ferrokid_child';

    const getPpfsMissingParts = useCallback((fundId: PpfsAutoFundId, item: any): string[] => {
        if (fundId === 'anemia_screening') {
            const ageYears = Number(item?.age_y ?? item?.age ?? -1);
            const is13To24 = ageYears >= 13 && ageYears <= 24;
            const targetDiag = is13To24 ? 'Z138' : 'Z130';
            const hasDiag = is13To24
                ? (hasDiagCodes(item, ['Z138']) || (toFlag(item?.has_anemia_diag) && !hasDiagCodes(item, ['Z130'])))
                : (hasDiagCodes(item, ['Z130']) || (toFlag(item?.has_anemia_diag) && !hasDiagCodes(item, ['Z138'])));
            const hasAdp = toFlag(item?.has_anemia_adp) || /\b13001\b/.test(String(item?.adp_names || ''));
            return [!hasDiag ? `Diagnosis ${targetDiag}` : '', !hasAdp ? 'ADP 13001' : ''].filter(Boolean);
        }
        if (fundId === 'syphilis_screening_male') {
            const hasAdp = toFlag(item?.has_syphilis_adp) || /\b(36003|36006)\b/.test(String(item?.syphilis_service_names || ''));
            if (hasAdp) return [];
            const upperLab = String(item?.syphilis_lab_names || '').toUpperCase();
            const isVdrlRprOnly =
                /(^|[^A-Z0-9])(VDRL|RPR)([^A-Z0-9]|$)/.test(upperLab) &&
                !/TREPONEMA|TREPONEMAL|PALLIDUM|(^|[^A-Z0-9])(TPHA|TPPA)([^A-Z0-9]|$)/.test(upperLab);
            return [isVdrlRprOnly ? 'ADP 36003' : 'ADP 36006'];
        }
        if (fundId === 'iron_supplement') {
            const hasDiag = toFlag(item?.has_iron_diag) || hasDiagCodes(item, ['Z130']);
            const hasAdp = toFlag(item?.has_iron_adp) || /\b14001\b/.test(String(item?.adp_names || ''));
            return [!hasDiag ? 'Diagnosis Z130' : '', !hasAdp ? 'ADP 14001' : ''].filter(Boolean);
        }
        const hasDiag = toFlag(item?.has_ferrokid_diag) || hasDiagCodes(item, ['Z130']);
        return [!hasDiag ? 'Diagnosis Z130' : ''].filter(Boolean);
    }, []);

    const isPpfsAutoCompletable = useCallback((fundId: string | null | undefined, item: any) => {
        if (!isPpfsAutoFund(fundId) || item?.eligibility_blocked) return false;
        const missingParts = getPpfsMissingParts(fundId, item);
        if (missingParts.length === 0) return false;

        if (fundId === 'anemia_screening') {
            const ageYears = Number(item?.age_y ?? item?.age ?? -1);
            const ageMonths = Number(item?.age_month ?? -1);
            const is13To24 = ageYears >= 13 && ageYears <= 24;
            const is6To12m = ageMonths >= 6 && ageMonths <= 12;
            const is3To6 = ageYears >= 3 && ageYears <= 6;
            if (!is13To24 && !is6To12m && !is3To6) return false;
            if (is13To24) {
                const isFemale = String(item?.sex ?? '').trim() === '2';
                const isPregnant = toFlag(item?.is_pregnant) || hasDiagRegex(item, /^(O[0-9]{2}|Z321|Z33|Z34|Z35|Z36)/i);
                if (!isFemale || isPregnant) return false;
                return toFlag(item?.has_anemia_cbc);
            }
            return toFlag(item?.has_anemia_hbhct);
        }
        if (fundId === 'syphilis_screening_male') {
            const isMale = String(item?.sex ?? '').trim() === '1';
            const hasLabResult =
                toFlag(item?.has_syphilis_lab_result) ||
                hasValue(item?.syphilis_lab_names) ||
                hasValue(item?.syphilis_results);
            return isMale && hasLabResult;
        }
        if (fundId === 'iron_supplement') {
            const hasAge =
                toFlag(item?.age_eligible) ||
                (String(item?.sex ?? '').trim() === '2' && Number(item?.age ?? -1) >= 13 && Number(item?.age ?? -1) <= 45);
            return hasAge && toFlag(item?.has_iron_med);
        }
        const ageMonths = Number(item?.age_month ?? -1);
        const hasAge = toFlag(item?.ferrokid_age_eligible) || (ageMonths >= 6 && ageMonths <= 12);
        const hasMed = toFlag(item?.has_ferrokid_med) || toFlag(item?.has_ferrokid);
        return hasAge && hasMed;
    }, [getPpfsMissingParts]);

    const ppfsAutoCompletableVisits = useMemo(() => {
        if (!isPpfsAutoFund(activeFund)) return [];
        return filteredData.filter((item) => isPpfsAutoCompletable(activeFund, item));
    }, [activeFund, filteredData, isPpfsAutoCompletable]);

    const handlePpfsAutoCompleteOne = async (item: any) => {
        if (!isPpfsAutoFund(activeFund)) return;
        const fundId = activeFund;
        const cfg = PPFS_AUTO_CONFIG[fundId];
        const vn = String(item?.vn || '').trim();
        if (!vn) return;
        const parts = getPpfsMissingParts(fundId, item).join(' และ ');
        if (!window.confirm(
            `ยืนยันเติมข้อมูลที่ขาดอัตโนมัติ (${cfg.title}) สำหรับ VN ${vn} (${item.patientName || ''})?\n` +
            `ระบบจะเติม: ${parts || cfg.actionLabel}\n` +
            `(ระบบจะตรวจซ้ำเกณฑ์: ${cfg.prereqNote} ก่อนบันทึก)`,
        )) return;

        setPpfsCompletingVn(vn);
        setPpfsCompletionMessage(null);
        try {
            const res = await fetch(`/api/hosxp/ppfs-screening-completion/${encodeURIComponent(fundId)}/${encodeURIComponent(vn)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || `เติมข้อมูล${cfg.title}อัตโนมัติไม่สำเร็จ`);
            }
            const added: string[] = [];
            if (payload?.result?.insertedDiag) added.push(`Diag ${payload.result.insertedDiag}`);
            if (payload?.result?.insertedAdp) added.push(`ADP ${payload.result.insertedAdp.adpCode} (${payload.result.insertedAdp.icode})`);
            setPpfsCompletionMessage({
                fundId,
                kind: 'success',
                text: `✅ เติมข้อมูล VN ${vn} สำเร็จ: ${added.length > 0 ? added.join(' + ') : 'ข้อมูลครบแล้ว'}`,
            });
            await fetchFundData();
        } catch (err) {
            setPpfsCompletionMessage({
                fundId,
                kind: 'warning',
                text: `⚠️ VN ${vn}: ${err instanceof Error ? err.message : 'เติมข้อมูลไม่สำเร็จ'}`,
            });
        } finally {
            setPpfsCompletingVn(null);
        }
    };

    const handlePpfsAutoCompleteBulk = async () => {
        if (!isPpfsAutoFund(activeFund) || ppfsAutoCompletableVisits.length === 0) return;
        const fundId = activeFund;
        const cfg = PPFS_AUTO_CONFIG[fundId];
        const needDiagCount = ppfsAutoCompletableVisits.filter((it) =>
            getPpfsMissingParts(fundId, it).some((part) => part.startsWith('Diagnosis')),
        ).length;
        const needAdpCount = ppfsAutoCompletableVisits.filter((it) =>
            getPpfsMissingParts(fundId, it).some((part) => part.startsWith('ADP')),
        ).length;

        const summaryLines = [
            needDiagCount > 0 ? `- เติม Diagnosis ที่ขาด: ${needDiagCount} รายการ` : '',
            needAdpCount > 0 ? `- เติมรหัส ADP ที่ขาด: ${needAdpCount} รายการ` : '',
        ].filter(Boolean).join('\n');

        if (!window.confirm(
            `ยืนยันเติมข้อมูล${cfg.title}อัตโนมัติทั้งหมด ${ppfsAutoCompletableVisits.length} รายการ?\n` +
            `${summaryLines}\n\n` +
            `(ระบบจะตรวจซ้ำเกณฑ์: ${cfg.prereqNote} ก่อนบันทึกทุกรายการ)`,
        )) return;

        setPpfsBulkCompleting(true);
        setPpfsCompletionMessage(null);
        try {
            const vns = ppfsAutoCompletableVisits.map((it) => String(it.vn || '').trim()).filter(Boolean);
            const res = await fetch(`/api/hosxp/ppfs-screening-completion/${encodeURIComponent(fundId)}/bulk`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vns }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || payload?.success === false) {
                throw new Error(payload?.error || `เติมข้อมูล${cfg.title}อัตโนมัติไม่สำเร็จ`);
            }
            const r = payload.result || {};
            const failedNote = r.failedCount > 0 ? ` | ไม่สำเร็จ ${r.failedCount} รายการ (${r.failed?.[0]?.error || ''})` : '';
            setPpfsCompletionMessage({
                fundId,
                kind: r.failedCount > 0 && r.updatedCount === 0 ? 'warning' : 'success',
                text: `✅ เติมข้อมูล${cfg.title}สำเร็จ ${r.updatedCount || 0} รายการ (เพิ่ม Diag: ${r.diagAddedCount || 0}, เพิ่ม ADP: ${r.adpAddedCount || 0}, ข้ามที่ครบแล้ว: ${r.skippedCount || 0})${failedNote}`,
            });
            await fetchFundData();
        } catch (err) {
            setPpfsCompletionMessage({
                fundId,
                kind: 'warning',
                text: `⚠️ ${err instanceof Error ? err.message : 'เติมข้อมูลอัตโนมัติไม่สำเร็จ'}`,
            });
        } finally {
            setPpfsBulkCompleting(false);
        }
    };

    const buildExportRows = useCallback((items: any[], fundId: string): Array<Record<string, string | number>> => {
        const evaluateStatus = getStatusForFundRef.current;
        return items.map((item, index) => {
            const status = evaluateStatus(item, fundId);

            // 1. Common front columns (matching headers 1-5 of UI table)
            const frontCols: Record<string, string | number> = {
                '#': index + 1,
                'VN': item.vn || '',
                'HN': item.hn || '',
                'ชื่อผู้ป่วย': item.patientName || '',
                'CID': item.cid || '',
                'สิทธิ์ (PTTYPE)': item.pttypename || '',
                'HIP Data': item.hipdata_code || '-',
                'วันที่รับบริการ': item.serviceDate || '',
                'เวลาที่รับบริการ': item.vsttime || '',
            };

            // 2. Fund-specific middle columns (matching the exact table columns on screen)
            const fundSpecificCols: Record<string, string | number> = {};

            if (fundId === 'instrument') {
                const audit = item.instrument_2569_audit;
                fundSpecificCols['รายการอุปกรณ์'] = item.instrument_items || '-';
                fundSpecificCols['กลุ่ม'] = item.has_oa === 'Y' ? 'ผ่าข้อเข่า (OA)' : item.has_dm === 'Y' ? 'อุปกรณ์ DM' : 'ทั่วไป';
                fundSpecificCols['ยอดรวม (฿)'] = item.instrument_price != null ? Number(item.instrument_price) : 0;
                fundSpecificCols['เบิกได้ตามเกณฑ์ 2569 (฿)'] = audit ? Number(audit.eligibleAmount || 0) : (item.instrument_price != null ? Number(item.instrument_price) : 0);
                fundSpecificCols['ส่วนเกิน/เบิกไม่ได้ (฿)'] = audit ? Number(audit.excessAmount || 0) : 0;
            } else if (fundId === 'palliative') {
                const review = getPalliativeReview(item);
                fundSpecificCols['ผลตรวจ Palliative'] = review.visitKindLabel;
                fundSpecificCols['เข้าเกณฑ์ Palliative'] = review.qualifiesForService ? 'ใช่' : 'ไม่ใช่';
                fundSpecificCols['Diag หลัก'] = item.pdx || '';
                fundSpecificCols['Diag (Z515)'] = item.z515_code || '';
                fundSpecificCols['Diag (Z718)'] = item.z718_code || '';
                fundSpecificCols['ADP Code'] = [item.has_30001 === 'Y' ? '30001' : '', item.has_cons01 === 'Y' ? 'Cons01' : '', item.has_eva001 === 'Y' ? 'Eva001' : ''].filter(Boolean).join(', ');
                fundSpecificCols['มอร์ฟีน'] = review.morphineNames || '';
                fundSpecificCols['โรคในบัญชีที่พบ'] = item.eligible_palliative_diag_codes || '';
                fundSpecificCols['เหตุผลที่ต้องตรวจ'] = review.reasons.join(' | ');
            } else if (fundId === 'telemedicine') {
                fundSpecificCols['การมา (Ovstist)'] = item.ovstist_export_code || '';
                fundSpecificCols['ADP Code'] = item.has_telmed ? 'TELMED' : '';
            } else if (fundId === 'change_right') {
                fundSpecificCols['HMAIN / รพ.เดิม'] = `${item.hospmain || '-'} / ${item.prev_hospmain || '-'}`;
                fundSpecificCols['สิทธิเดิมก่อนย้าย (HMAIN / HSUB)'] = item.prior_unit_hospmain ? `${item.prior_unit_hospmain} / ${item.prior_unit_hospsub || '-'}` : 'ไม่พบ';
                fundSpecificCols['คำเตือน 936'] = item.late_right_seen_at ? `เปิด visit ${item.vsttime || '-'} ก่อนเห็นสิทธิใหม่ ${item.late_right_seen_at}` : '';
                fundSpecificCols['เหตุผลที่ไม่เข้าเงื่อนไข'] = item.eligibility_blocked ? item.eligibility_reason || '' : '';
                fundSpecificCols['วันเริ่มสิทธิ'] = item.begin_date || '';
                fundSpecificCols['ห่างวันเริ่มสิทธิ (วัน)'] = item.days_since_begin ?? '';
                fundSpecificCols['UCAE'] = item.nhso_ucae_type_code || '-';
                fundSpecificCols['Authen/EP'] = item.auth_code || '-';
                fundSpecificCols['มี WALKIN ค้าง'] = Number(item.zero_price_walkin_count || 0) > 0 ? `ใช่ (${item.zero_price_walkin_count})` : 'ไม่มี';
                fundSpecificCols['ค่ารักษา (฿)'] = item.total_price != null ? Number(item.total_price) : 0;
            } else if (fundId === 'drugp') {
                fundSpecificCols['ADP Code'] = item.drugp_adp_codes || '';
                fundSpecificCols['รายการยา'] = item.drugp_item_names || '';
            } else if (fundId === 'herb') {
                const herbAssessment = evaluateHerbalMedicationMatch(
                    [item?.diag_codes, item?.pdx, item?.main_diag, item?.diag_list, item?.diagnosis_list],
                    item?.herb_items,
                );
                fundSpecificCols['Diag หลัก'] = item.pdx || '';
                fundSpecificCols['Diagnosis ทั้งหมด'] = herbAssessment.diagnosisCodes.join(', ');
                fundSpecificCols['รายการยาสมุนไพร'] = item.herb_items || '';
                fundSpecificCols['ตรวจยา/โรค'] = herbAssessment.status === 'valid' ? 'ถูกต้อง' : herbAssessment.status === 'invalid' ? 'ยาไม่สัมพันธ์กับโรค' : 'ต้องตรวจสอบ';
                fundSpecificCols['กลุ่มอาการที่ตรง'] = herbAssessment.matchedSymptoms.join(', ');
                fundSpecificCols['ยอดรวม (฿)'] = item.herb_total_price || '';
                fundSpecificCols['รายละเอียดการตรวจ'] = herbAssessment.reasons.join(' | ');
            } else if (fundId === 'knee') {
                fundSpecificCols['อายุ'] = item.age ?? '';
                fundSpecificCols['Diag M17 + U57.53'] = item.has_knee_diag ? 'มี' : 'ขาด';
                fundSpecificCols['หัตถการพอกเข่า'] = item.has_knee_procedure ? 'มี' : 'ขาด';
                fundSpecificCols['ครั้ง/2 สัปดาห์'] = item.knee_biweekly_count ?? '';
            } else if (['ttm_massage', 'ttm_compress', 'ttm_steam', 'ttm_postnatal'].includes(fundId)) {
                fundSpecificCols['หัตถการ 43 แฟ้ม'] = item.ttm_code || '';
                fundSpecificCols['ชื่อหัตถการ'] = item.ttm_name || '';
                fundSpecificCols['Diag ที่สัมพันธ์'] = item.ttm_diag || '';
                fundSpecificCols['ผู้ให้บริการ/ใบประกอบ'] = item.provider_name || '';
                fundSpecificCols['เวลาบริการ'] = item.service_duration || '';
            } else if (fundId === 'fecal_fit_test') {
                fundSpecificCols['อายุ'] = item.age ?? '';
                fundSpecificCols['ผลตรวจ Fit Test'] = item.fit_test_result || '';
                fundSpecificCols['รายการบริการ/ADP'] = item.fit_service_names || item.fit_adp_codes || '';
            } else if (fundId === 'ncd_screening') {
                fundSpecificCols['อายุ'] = item.age ?? '';
                fundSpecificCols['ความดัน (BP)'] = (item.bps && item.bpd) ? `${item.bps}/${item.bpd}` : '';
                fundSpecificCols['BMI'] = item.bmi || '';
                fundSpecificCols['น้ำตาล (FBS/DTX)'] = item.fbs || '';
            } else if (fundId === 'dspm_screening') {
                fundSpecificCols['อายุเด็ก'] = item.age || '';
                fundSpecificCols['รหัส DSPM'] = item.dspm_code || '';
                fundSpecificCols['ผลการประเมินพัฒนาการ'] = item.dspm_result || '';
            } else if (fundId === 'retinopathy_screening' || fundId === 'foot_screening') {
                fundSpecificCols['เบาหวาน (DM)'] = item.has_dm_diag ? 'มี' : 'ไม่มี';
                fundSpecificCols['การตรวจคัดกรองภาวะแทรกซ้อน'] = fundId === 'retinopathy_screening' ? (item.retinopathy_service_names || '') : (item.foot_service_names || '');
            } else if (fundId === 'preg_test') {
                fundSpecificCols['รหัส 31101 (Lab)'] = item.preg_lab_name || (toFlag(item?.has_preg_lab) ? 'มี 31101' : 'ขาด 31101');
                fundSpecificCols['รหัส 30014 (ADP)'] = item.preg_item_name || (toFlag(item?.has_preg_item) ? 'มี 30014' : 'ขาด 30014');
                fundSpecificCols['ผลแล็ป UPT'] = item.preg_result || (toFlag(item?.has_preg_lab) ? 'พบผลแล็ป' : 'ไม่พบผลแล็ป');
            } else if (fundId === 'anc' || fundId === 'anc_ultrasound') {
                fundSpecificCols['Diag ฝากครรภ์'] = item.anc_diags || '';
                fundSpecificCols['รหัส ANC'] = item.anc_adp_codes || '';
                if (fundId === 'anc_ultrasound') {
                    fundSpecificCols['อัลตราซาวนด์'] = item.has_anc_us ? 'มี' : 'ไม่มี';
                }
            } else if (fundId === 'anc_dental_exam' || fundId === 'anc_dental_clean') {
                fundSpecificCols['Diag ฝากครรภ์'] = item.anc_diags || '';
                fundSpecificCols['ADP Code'] = item.anc_adp_codes || '';
                fundSpecificCols['หัตถการทันตกรรม'] = item.dental_procedure_names || '';
                fundSpecificCols['รหัสหัตถการทันตกรรม'] = item.dental_procedure_codes || '';
                fundSpecificCols['คู่รหัส ICD10TM:ICD-9'] = item.dental_procedure_pairs || '';
                fundSpecificCols['บันทึกช่องปาก'] = toFlag(item.has_dental_care_record) ? 'มี' : 'ไม่มี';
            } else if (fundId === 'cacervix') {
                fundSpecificCols['Diag (Z124/Z014)'] = item.ca_diags || '';
                fundSpecificCols['รหัสคัดกรอง CA'] = item.ca_adp_codes || '';
            } else if (fundId === 'fp') {
                fundSpecificCols['Diag คุมกำเนิด'] = item.fp_diags || (item.pdx === 'Z308' ? 'Z308' : '');
                fundSpecificCols['รหัสอุปกรณ์/ยา'] = item.fp_adp_codes || '';
                fundSpecificCols['ICD9 Code'] = item.icd9_code || '';
            } else if (fundId === 'postnatal_care') {
                fundSpecificCols['Diag หลังคลอด'] = item.postnatal_diags || '';
                fundSpecificCols['รหัส 30015'] = item.has_30015 ? 'มี' : 'ไม่มี';
            } else if (fundId === 'er_emergency') {
                fundSpecificCols['Project Code'] = item.project_code || '';
            } else if (fundId === 'chemo') {
                fundSpecificCols['Diag เคมีบำบัด'] = item.chemo_diags || '';
            } else if (fundId === 'hepc' || fundId === 'hepb') {
                fundSpecificCols['เกิดก่อน 2535'] = item.born_before_2535 ? 'ใช่' : 'ไม่ใช่';
                fundSpecificCols['Dx Z11.5'] = item.has_z115 ? 'มี' : 'ไม่มี';
                fundSpecificCols[fundId === 'hepc' ? 'Lab Anti-HCV' : 'Lab HBsAg'] = fundId === 'hepc' ? (item.anti_hcv_result || '') : (item.hbsag_result || '');
            } else if (fundId === 'rehab') {
                fundSpecificCols['Diag ฟื้นฟู'] = item.rehab_diags || '';
            } else if (fundId === 'crrt') {
                fundSpecificCols['Diag ฟอกเลือด'] = item.crrt_diags || '';
            } else if (fundId === 'robot') {
                fundSpecificCols['หัตถการ Robot'] = item.robot_procedures || '';
            } else if (fundId === 'proton') {
                fundSpecificCols['Diag รังสีรักษา'] = item.proton_diags || '';
            } else if (fundId === 'cxr') {
                fundSpecificCols['รายการอ่านฟิล์ม'] = item.cxr_findings || '';
            } else if (['fpg_screening', 'cholesterol_screening', 'anemia_screening', 'iron_supplement', 'ferrokid_child'].includes(fundId) ||
                       fundId?.startsWith('anc_') || fundId?.startsWith('postnatal_') || ['fluoride', 'contraceptive_pill', 'condom'].includes(fundId)) {
                fundSpecificCols['อายุ'] = item.age ?? '';
                fundSpecificCols['Diag หลัก'] = item.pdx || '';
                fundSpecificCols['Authen Code'] = item.authencode || '';
            } else if (fundId === 'syphilis_screening_male') {
                fundSpecificCols['เพศ'] = item.sex === '1' ? 'ชาย' : item.sex === '2' ? 'หญิง' : '';
                fundSpecificCols['Lab ซิฟิลิส'] = item.syphilis_result || '';
                fundSpecificCols['Authen Code'] = item.authencode || '';
            }

            // 3. Common trailing columns (matching columns from SUBFUNDS TAGS to STM/INV)
            const failureGuidance = getFdhFailureGuidance(item, status);
            const fdhFileReason = [getImportedFdhLabel(item), failureGuidance].filter(Boolean).join(' - ');

            const backCols: Record<string, string | number> = {
                'SUBFUNDS TAGS': status.subfunds.join(' | ') || '',
                'สถานะ': status.status,
                'สถานะส่งเบิก': getEffectiveSendStatusLabel(item),
                'สถานะ FDH': getFdhStatusLabel(item),
                'FDH STATUS': item.fdh_claim_status_message || '',
                'ไฟล์ FDH / เหตุผล': fdhFileReason,
                'REP': getRepImportLabel(item),
                'STM/INV': getStatementImportLabel(item),
                'ยอดชดเชย STM (฿)': item.stm_paid_amount != null ? Number(item.stm_paid_amount) : '',
                'ยอดสุทธิ INV (฿)': Number(item.inv_net_amount ?? 0) > 0 ? Number(item.inv_net_amount) : '',
                'เลขที่ REP': item.rep_no || '',
                'ยอดชดเชย REP (฿)': item.rep_amount ?? '',
                'ข้อผิดพลาด REP': [item.rep_errorcode, item.rep_verifycode].filter(Boolean).join(' / '),
                'เลขที่ STM/INV': item.stm_statement_no || '',
                'ยอดชดเชย STM ทั้งสิ้น (฿)': item.stm_amount ?? '',
                'ข้อผิดพลาด STM': [item.stm_errorcode, item.stm_verifycode].filter(Boolean).join(' / '),
                'Fdh_Stm_Period': item.fdh_stm_period || '',
                'Fdh_Act_Amt': item.fdh_act_amt != null ? Number(item.fdh_act_amt) : '',
                'FDH Claim Code': item.fdh_import_claim_code || '',
                'Fdh_Settle_At': item.fdh_settle_at || '',
                'เงื่อนไขที่ตรง': status.matchedConditions?.join(' | ') || '',
                'เงื่อนไขที่ขาด': status.missingConditions?.join(' | ') || '',
                'หลักฐานเอกสารที่ต้องตรวจ': status.manualEvidenceConditions?.join(' | ') || '',
            };

            return {
                ...frontCols,
                ...fundSpecificCols,
                ...backCols,
            };
        });
    // The label helpers are pure formatters declared in this component; export data is
    // evaluated only when the user clicks export, so recreating this callback adds no value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const writeExportFile = useCallback((fundId: string, items: any[]) => {
        if (items.length === 0) {
            alert('ไม่มีข้อมูลให้ส่งออก');
            return;
        }

        const fundName = funds.find((f) => f.id === fundId)?.name || fundId;
        const now = new Date();
        const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const fileName = `${fundName}_${startDate}_${endDate}_${dateStr}.xlsx`;
        const exportRows = buildExportRows(items, fundId);
        const ws = XLSX.utils.json_to_sheet(exportRows);
        const headers = Object.keys(exportRows[0] || {});
        ws['!cols'] = headers.map((header) => {
            const width = Math.max(
                header.length + 2,
                ...exportRows.map((row) => String((row as Record<string, string | number>)[header] ?? '').length + 2)
            );
            return { wch: Math.min(Math.max(width, 10), 40) };
        });
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, fundName);
        XLSX.writeFile(wb, fileName);
    }, [buildExportRows, endDate, funds, startDate]);

    const exportFundToExcel = useCallback(async (fundId: string) => {
        setExportingFundId(fundId);
        try {
            const rows = await fetchFundDataByType(fundId);
            const evaluateStatus = getStatusForFundRef.current;
            const actionableRows = rows.filter((item) => evaluateStatus(item, fundId).status !== 'ยังไม่เข้าเงื่อนไข'
                && !(fundId === 'change_right' && item?.eligibility_blocked));
            const exportRows = showIncompleteOnly
                ? actionableRows.filter((item) => evaluateStatus(item, fundId).status !== 'สมบูรณ์')
                : actionableRows;
            writeExportFile(fundId, exportRows);
        } catch (err) {
            alert(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งออก');
        } finally {
            setExportingFundId(null);
        }
    }, [fetchFundDataByType, showIncompleteOnly, writeExportFile]);

    const exportToExcel = useCallback(() => {
        writeExportFile(activeFund, filteredData);
    }, [activeFund, filteredData, writeExportFile]);

    const activeFundDefinition = funds.find((fund) => fund.id === activeFund);
    const activeRule = getFundRule(activeFund);
    const activeConditions = activeRule?.conditions || activeFundDefinition?.conditions || [];
    const activeCaution = activeRule?.caution || activeFundDefinition?.caution;
    const activeClaimChannel = activeFundDefinition?.claimChannel || 'ยังไม่ได้จัดช่องทาง';
    const activeRecordingSystem = activeFundDefinition?.recordingSystem || 'ตรวจสอบตามประกาศ/คู่มือกองทุนล่าสุด';
    const activeClaimChannelNote = activeFundDefinition?.claimChannelNote;
    const showFdhClaimProgress = activeFundDefinition
        ? isFundInChannelView(activeFundDefinition, 'fdh')
        : channelView === 'fdh';
    const fdhClaimProgress = buildFdhClaimProgress(
        actionableData,
        (item) => getStatusForFund(item, activeFund).status === 'สมบูรณ์',
    );
    const fdhStageIndex = fdhClaimProgress.stage === 'no-data'
        ? 0
        : ['prepare-data', 'ready-to-submit', 'partially-submitted'].includes(fdhClaimProgress.stage)
            ? 1
            : ['rep-correction', 'awaiting-rep'].includes(fdhClaimProgress.stage)
                ? 2
                : fdhClaimProgress.stage === 'awaiting-statement'
                    ? 3
                    : 4;

    return (
        <div className="page-container" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="page-header">
                <h1 className="page-title">🎯 {CHANNEL_VIEW_LABELS[channelView].title}</h1>
                <p className="page-subtitle">{CHANNEL_VIEW_LABELS[channelView].subtitle}</p>
            </div>

            {dashboardContextItems.length > 0 && (
                <div className="dashboard-context-banner">
                    <div className="dashboard-context-icon">📌</div>
                    <div className="dashboard-context-content">
                        <div className="dashboard-context-kicker">Dashboard Context</div>
                        <div className="dashboard-context-title">มุมมองกองทุนพิเศษนี้ถูกเปิดมาจาก Executive Dashboard</div>
                        <div className="dashboard-context-chips">
                            {dashboardContextItems.map((item) => (
                                <span key={item} className="dashboard-context-chip">{item}</span>
                            ))}
                        </div>
                    </div>
                    <button className="btn btn-secondary" onClick={() => setDashboardContextItems([])}>
                        ซ่อนป้ายนี้
                    </button>
                </div>
            )}
            {/* Main Layout: Fund Menu + Content */}
            <div className="specific-fund-layout" style={{ display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'stretch' }}>
                {/* TOP FUND MENU */}
                <div className="specific-fund-sidebar" style={{
                    width: '100%',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                    gap: '10px',
                    position: 'static',
                    top: 'auto',
                    alignSelf: 'stretch',
                }}>
                    {visibleFunds.length === 0 && (
                        <div className="specific-fund-empty" style={{ marginBottom: 12, gridColumn: '1 / -1' }}>
                            <div className="specific-fund-empty__icon">🚫</div>
                            <div className="specific-fund-empty__title">{CHANNEL_VIEW_LABELS[channelView].empty}</div>
                            <div className="specific-fund-empty__text">
                                บัญชีนี้ยังไม่มีกองทุนที่ได้รับอนุญาต หรือรายการถูกปิดไว้ในการตั้งค่าระบบ
                            </div>
                        </div>
                    )}
                    {visibleFunds.map((f) => {
                        const isActive = activeFund === f.id;
                        const fundColors: Record<string, { gradient: string; accent: string; light: string }> = {
                            palliative: { gradient: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', accent: '#667eea', light: '#f0f4ff' },
                            telemedicine: { gradient: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)', accent: '#f5576c', light: '#ffe5ec' },
                            change_right: { gradient: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)', accent: '#0ea5e9', light: '#e0f2fe' },
                            drugp: { gradient: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', accent: '#00f2fe', light: '#e0f7ff' },
                            herb: { gradient: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)', accent: '#38f9d7', light: '#e0f7f4' },
                            knee: { gradient: 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)', accent: '#fee140', light: '#fff5e6' },
                            instrument: { gradient: 'linear-gradient(135deg, #30cfd0 0%, #330867 100%)', accent: '#30cfd0', light: '#e0f7f8' },
                            preg_test: { gradient: 'linear-gradient(135deg, #ff6b9d 0%, #c06c84 100%)', accent: '#ff6b9d', light: '#ffe5f0' },
                            anc: { gradient: 'linear-gradient(135deg, #ffa751 0%, #ffe259 100%)', accent: '#ffe259', light: '#fffce0' },
                            cacervix: { gradient: 'linear-gradient(135deg, #ff9a56 0%, #ff6a88 100%)', accent: '#ff6a88', light: '#ffe5ec' },
                            fp: { gradient: 'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)', accent: '#fed6e3', light: '#ffe5f0' },
                            postnatal_care: { gradient: 'linear-gradient(135deg, #ff9a9e 0%, #fecfef 100%)', accent: '#fecfef', light: '#ffe5f0' },
                            er_emergency: { gradient: 'linear-gradient(135deg, #ff6e7f 0%, #bfe9ff 100%)', accent: '#bfe9ff', light: '#e0f7ff' },
                            chemo: { gradient: 'linear-gradient(135deg, #a1c4fd 0%, #c2e9fb 100%)', accent: '#c2e9fb', light: '#e0f7ff' },
                            hepc: { gradient: 'linear-gradient(135deg, #d299c2 0%, #fef9d7 100%)', accent: '#fef9d7', light: '#fffce0' },
                            hepb: { gradient: 'linear-gradient(135deg, #38bdf8 0%, #0f766e 100%)', accent: '#0f766e', light: '#ccfbf1' },
                            rehab: { gradient: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)', accent: '#38ef7d', light: '#e0f7f0' },
                            crrt: { gradient: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)', accent: '#6dd5ed', light: '#e0f7ff' },
                            robot: { gradient: 'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)', accent: '#fed6e3', light: '#ffe5f0' },
                            proton: { gradient: 'linear-gradient(135deg, #ff9a56 0%, #ff6a88 100%)', accent: '#ff6a88', light: '#ffe5ec' },
                            cxr: { gradient: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', accent: '#00f2fe', light: '#e0f7ff' },
                            clopidogrel: { gradient: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', accent: '#667eea', light: '#f0f4ff' },
                            fpg_screening: { gradient: 'linear-gradient(135deg, #ff416c 0%, #ff4b2b 100%)', accent: '#ff4b2b', light: '#ffe5e0' },
                            cholesterol_screening: { gradient: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)', accent: '#ffd200', light: '#fffce0' },
                            anemia_screening: { gradient: 'linear-gradient(135deg, #ee9ca7 0%, #ffdde1 100%)', accent: '#ffdde1', light: '#ffe5e8' },
                            syphilis_screening_male: { gradient: 'linear-gradient(135deg, #0f766e 0%, #14b8a6 100%)', accent: '#14b8a6', light: '#ccfbf1' },
                            iron_supplement: { gradient: 'linear-gradient(135deg, #870000 0%, #190a05 100%)', accent: '#c86464', light: '#ffe0e0' },
                            ferrokid_child: { gradient: 'linear-gradient(135deg, #c31432 0%, #240b36 100%)', accent: '#c31432', light: '#ffe1ea' },
                            mental_health_counselling: { gradient: 'linear-gradient(135deg, #2563eb 0%, #14b8a6 100%)', accent: '#14b8a6', light: '#e0f7f4' },
                            gender_affirming_hormone: { gradient: 'linear-gradient(135deg, #db2777 0%, #f97316 100%)', accent: '#f97316', light: '#fff1e6' },
                            latent_tb_screening: { gradient: 'linear-gradient(135deg, #334155 0%, #0f766e 100%)', accent: '#0f766e', light: '#e2e8f0' },
                            osteoporosis_screening: { gradient: 'linear-gradient(135deg, #64748b 0%, #38bdf8 100%)', accent: '#38bdf8', light: '#e0f7ff' },
                            autism_tdas_screening: { gradient: 'linear-gradient(135deg, #7c3aed 0%, #06b6d4 100%)', accent: '#06b6d4', light: '#eef2ff' },
                            anc_ultrasound: { gradient: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)', accent: '#6dd5ed', light: '#e0f7ff' },
                            anc_lab_1: { gradient: 'linear-gradient(135deg, #3a1c71 0%, #d76d77 50%, #ffaf7b 100%)', accent: '#ffaf7b', light: '#fff5e6' },
                            anc_lab_2: { gradient: 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)', accent: '#2a5298', light: '#e0ebff' },
                            postnatal_supplements: { gradient: 'linear-gradient(135deg, #1d976c 0%, #93f9b9 100%)', accent: '#93f9b9', light: '#e0f7f0' },
                            fluoride: { gradient: 'linear-gradient(135deg, #4ca1af 0%, #c4e0e5 100%)', accent: '#c4e0e5', light: '#e0f7ff' },
                            contraceptive_pill: { gradient: 'linear-gradient(135deg, #6a11cb 0%, #2575fc 100%)', accent: '#2575fc', light: '#e0ebff' },
                            condom: { gradient: 'linear-gradient(135deg, #232526 0%, #414345 100%)', accent: '#666666', light: '#f0f0f0' },
                        };
                        
                        const colors = fundColors[f.id] || fundColors.palliative;
                          return (
                            <div
                                key={f.id}
                                onClick={() => setActiveFund(f.id)}
                                style={{
                                    width: '100%',
                                    minHeight: '72px',
                                    padding: isActive ? '12px 14px' : '10px 14px',
                                    background: isActive ? colors.gradient : '#ffffff',
                                    border: isActive ? 'none' : `1px solid #e0e0e0`,
                                    borderRadius: '14px',
                                    cursor: 'pointer',
                                    transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                    boxShadow: isActive
                                        ? `0 6px 16px ${colors.accent}40`
                                        : '0 2px 4px rgba(0, 0, 0, 0.05)',
                                    transform: isActive ? 'translateY(-1px)' : 'translateY(0)',
                                    position: 'relative',
                                    overflow: 'visible',
                                    display: 'flex',
                                    flexDirection: 'row',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '10px',
                                }}
                                onMouseEnter={(e) => {
                                    const el = e.currentTarget as HTMLElement;
                                    if (!isActive) {
                                        el.style.background = colors.light;
                                        el.style.borderColor = colors.accent;
                                        el.style.boxShadow = '0 4px 8px rgba(0, 0, 0, 0.08)';
                                    }
                                }}
                                onMouseLeave={(e) => {
                                    const el = e.currentTarget as HTMLElement;
                                    if (!isActive) {
                                        el.style.background = '#ffffff';
                                        el.style.borderColor = '#e0e0e0';
                                        el.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.05)';
                                    }
                                }}
                            >
                                <div style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    minWidth: 0,
                                    flex: 1,
                                }}>
                                    <div style={{
                                        fontSize: '16px',
                                        flexShrink: 0,
                                        lineHeight: '1',
                                        transition: 'transform 0.3s ease'
                                    }}>{(() => {
                                        const iconMap: Record<string, string> = {
                                            'palliative': '🕊️',
                                            'telemedicine': '📱',
                                            'change_right': '🔄',
                                            'drugp': '📦',
                                            'herb': '🌿',
                                            'knee': '🦵',
                                            'instrument': '🦾',
                                            'preg_test': '🧪',
                                            'anc': '👶',
                                            'cacervix': '🎀',
                                            'fp': '💊',
                                            'postnatal_care': '🤱',
                                            'er_emergency': '🚨',
                                            'chemo': '⚗️',
                                            'hepc': '🩹',
                                            'hepb': '🧫',
                                            'rehab': '♿',
                                            'crrt': '🏥',
                                            'robot': '🤖',
                                            'proton': '⚛️',
                                            'cxr': '🩻',
                                            'clopidogrel': '💊',
                                            'fpg_screening': '🩸',
                                            'cholesterol_screening': '🧪',
                                            'anemia_screening': '🩸',
                                            'syphilis_screening_male': '🧪',
                                            'iron_supplement': '💊',
                                            'ferrokid_child': '🧒',
                                            'mental_health_counselling': '🧠',
                                            'gender_affirming_hormone': '🧬',
                                            'latent_tb_screening': '🫁',
                                            'osteoporosis_screening': '🦴',
                                            'autism_tdas_screening': '🧩',
                                            'anc_ultrasound': '🔊',
                                            'anc_lab_1': '🧬',
                                            'anc_lab_2': '🧪',
                                            'postnatal_supplements': '💊',
                                            'fluoride': '🦷',
                                            'contraceptive_pill': '💊',
                                            'condom': '🛡️',
                                        };
                                        return iconMap[f.id] || '📋';
                                    })()}
                                    </div>
                                    <div style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        color: isActive ? '#ffffff' : '#1a1a1a',
                                        transition: 'color 0.3s ease',
                                        lineHeight: '1.3',
                                        wordBreak: 'break-word',
                                        whiteSpace: 'normal',
                                        minWidth: 0,
                                        flex: 1,
                                    }}>
                                        {f.name}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        void exportFundToExcel(f.id);
                                    }}
                                    disabled={exportingFundId === f.id}
                                    title={`ส่งออก Excel ของ ${f.name}`}
                                    style={{
                                        flexShrink: 0,
                                        border: isActive ? '1px solid rgba(255,255,255,0.28)' : `1px solid ${colors.accent}`,
                                        background: isActive ? 'rgba(255,255,255,0.16)' : '#fff',
                                        color: isActive ? '#fff' : colors.accent,
                                        borderRadius: '999px',
                                        padding: '6px 10px',
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        lineHeight: '1',
                                        boxShadow: isActive ? 'none' : '0 1px 2px rgba(0,0,0,0.08)',
                                        cursor: exportingFundId === f.id ? 'wait' : 'pointer',
                                        opacity: exportingFundId === f.id ? 0.7 : 1,
                                        transition: 'all 0.2s ease',
                                    }}
                                >
                                    {exportingFundId === f.id ? '⏳' : '📥 Excel'}
                                </button>
                            </div>
                        );
                    })}
                </div>                {/* RIGHT SIDE - Main Content */}
                <div className="specific-fund-content" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                    {/* Check Conditions Section - At Top */}                    <div style={{
                        background: 'linear-gradient(135deg, #f5f7fa 0%, #e9ecef 100%)',
                        padding: '16px',
                        borderRadius: '12px',
                        marginBottom: '12px',
                        border: '1px solid #dee2e6',
                        flexShrink: 0,
                    }}>
                        <h2 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '12px', color: '#1a1a1a' }}>
                            ✓ เงื่อนไขการตรวจสอบ: {activeFundDefinition?.name}
                        </h2>
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                            gap: '10px',
                            marginBottom: '12px',
                            fontSize: '12px'
                        }}>
                            <div style={{ padding: '12px', background: '#eef2ff', borderRadius: '8px', borderLeft: '3px solid #4f46e5' }}>
                                <div style={{ fontWeight: 700, color: '#4338ca', marginBottom: '4px' }}>ส่งเบิกที่ไหน</div>
                                <div style={{ color: '#1e1b4b', lineHeight: '1.45' }}>{activeClaimChannel}</div>
                            </div>
                            <div style={{ padding: '12px', background: '#ecfeff', borderRadius: '8px', borderLeft: '3px solid #0891b2' }}>
                                <div style={{ fontWeight: 700, color: '#0e7490', marginBottom: '4px' }}>ระบบบันทึก/ส่งข้อมูล</div>
                                <div style={{ color: '#164e63', lineHeight: '1.45' }}>{activeRecordingSystem}</div>
                            </div>
                            {activeClaimChannelNote && (
                                <div style={{ padding: '12px', background: '#fefce8', borderRadius: '8px', borderLeft: '3px solid #ca8a04' }}>
                                    <div style={{ fontWeight: 700, color: '#a16207', marginBottom: '4px' }}>ข้อแยกสำคัญ</div>
                                    <div style={{ color: '#713f12', lineHeight: '1.45' }}>{activeClaimChannelNote}</div>
                                </div>
                            )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '12px', marginBottom: '10px' }}>
                            {activeConditions.map((condition, index) => {
                                const cardBg = ['#e3f2fd', '#fff3e0', '#f3e5f5', '#e8f5e9'][index % 4];
                                const cardBorder = ['#2196f3', '#ff9800', '#9c27b0', '#4caf50'][index % 4];
                                const cardText = ['#1565c0', '#e65100', '#6a1b9a', '#2e7d32'][index % 4];
                                return (
                                    <div key={condition} style={{ padding: '12px', background: cardBg, borderRadius: '8px', borderLeft: `3px solid ${cardBorder}` }}>
                                        <div style={{ fontWeight: 700, color: cardBorder, marginBottom: '4px' }}>✓ เงื่อนไข {index + 1}</div>
                                        <div style={{ color: cardText, lineHeight: '1.45' }}>{condition}</div>
                                    </div>
                                );
                            })}
                            {activeCaution && (
                                <div style={{ padding: '12px', background: '#fff7ed', borderRadius: '8px', borderLeft: '3px solid #f97316', gridColumn: '1 / -1' }}>
                                    <div style={{ fontWeight: 700, color: '#ea580c', marginBottom: '4px' }}>⚠️ หมายเหตุสำคัญ</div>
                                    <div style={{ color: '#9a3412', lineHeight: '1.45' }}>{activeCaution}</div>
                                </div>
                            )}
                            {!activeConditions.length && (
                                <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3', gridColumn: '1 / -1' }}>
                                    <div style={{ fontWeight: 700, color: '#2196f3' }}>ℹ️ ยังไม่มีเงื่อนไขที่ตั้งไว้</div>
                                </div>
                            )}
                        </div>
                        {activeFund === 'palliative' && (
                            <section style={{ marginBottom: 12, padding: 14, border: '1px solid #c7d2fe', borderRadius: 12, background: 'linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                                    <div>
                                        <div style={{ fontWeight: 800, color: '#312e81', fontSize: 15 }}>📚 บัญชี Diagnosis ที่เข้าเกณฑ์ Palliative Care</div>
                                        <div style={{ color: '#475569', fontSize: 12, marginTop: 3 }}>จัดกลุ่มจากบัญชี ICD-10 ที่หน่วยงานกำหนด กดแต่ละกลุ่มเพื่อดูรหัสทั้งหมด</div>
                                    </div>
                                    <span style={{ padding: '5px 10px', borderRadius: 999, background: '#4338ca', color: '#fff', fontWeight: 700, fontSize: 12 }}>
                                        {PALLIATIVE_DIAGNOSIS_GROUPS.length} กลุ่ม • {PALLIATIVE_DIAGNOSIS_CODE_COUNT} รหัส
                                    </span>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 9 }}>
                                    {PALLIATIVE_DIAGNOSIS_GROUPS.map((group) => (
                                        <details key={group.id} open={group.codes.length <= 5} style={{ border: `1px solid ${group.accent}33`, borderLeft: `4px solid ${group.accent}`, borderRadius: 9, background: group.background, overflow: 'hidden' }}>
                                            <summary style={{ cursor: 'pointer', padding: '10px 12px', listStylePosition: 'inside', color: group.accent, fontWeight: 750, fontSize: 12 }}>
                                                {group.title} <span style={{ opacity: 0.75, fontWeight: 600 }}>({group.codes.length} รหัส)</span>
                                            </summary>
                                            <div style={{ padding: '0 12px 12px' }}>
                                                <div style={{ color: '#475569', fontSize: 11, lineHeight: 1.45, marginBottom: 8 }}>{group.summary}</div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: group.codes.length > 40 ? 210 : 'none', overflowY: group.codes.length > 40 ? 'auto' : 'visible', paddingRight: 3 }}>
                                                    {group.codes.map((code) => (
                                                        <span key={code} title={group.summary} style={{ padding: '3px 7px', borderRadius: 6, background: '#fff', border: `1px solid ${group.accent}55`, color: '#1e293b', fontFamily: 'monospace', fontSize: 11, fontWeight: 700 }}>
                                                            {formatPalliativeIcd10(code)}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        </details>
                                    ))}
                                </div>
                                <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: '#fff7ed', color: '#9a3412', fontSize: 11, lineHeight: 1.5 }}>
                                    <strong>หมายเหตุ:</strong> Z71.8 ใช้ระบุ Advance care planning เมื่อบันทึกคู่กับ Z51.5 และควรตรวจสอบโรคหลักของผู้ป่วยจากกลุ่มด้านบนก่อนส่งเบิก
                                </div>
                            </section>
                        )}
                        <div style={{ display: 'none', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', fontSize: '12px' }}>
                            {activeFund === 'palliative' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ สิทธิ์</div>
                                        <div style={{ color: '#1565c0' }}>UCS เท่านั้น</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#e65100' }}>Z515 หรือ Z718</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#f3e5f5', borderRadius: '8px', borderLeft: '3px solid #9c27b0' }}>
                                        <div style={{ fontWeight: 700, color: '#9c27b0', marginBottom: '4px' }}>✓ ADP</div>
                                        <div style={{ color: '#6a1b9a' }}>30001/Cons01/Eva001</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'telemedicine' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ สิทธิ์</div>
                                        <div style={{ color: '#1565c0' }}>UCS เท่านั้น</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ ADP</div>
                                        <div style={{ color: '#2e7d32' }}>TELMED (Code 5)</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'herb' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ สิทธิ์</div>
                                        <div style={{ color: '#2e7d32' }}>UCS/WEL</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ ยอดราคา</div>
                                        <div style={{ color: '#e65100' }}>{'> 0 บาท'}</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#1565c0', marginBottom: '4px' }}>✓ ตรวจยาให้ตรงโรค</div>
                                        <div style={{ color: '#1565c0' }}>{HERBAL_MEDICATION_RULES.length} กลุ่มอาการ · ตรวจ Diagnosis ทุกลำดับ</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'knee' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ อายุ</div>
                                        <div style={{ color: '#2e7d32' }}>{'>= 40 ปี'}</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#1565c0' }}>M17 และ U57.53</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ หัตถการ</div>
                                        <div style={{ color: '#e65100' }}>872-78-11, 873-78-11, 874-78-11, 873-78-35</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#f3e5f5', borderRadius: '8px', borderLeft: '3px solid #9c27b0' }}>
                                        <div style={{ fontWeight: 700, color: '#9c27b0', marginBottom: '4px' }}>✓ จำกัดครั้ง</div>
                                        <div style={{ color: '#6a1b9a' }}>ไม่เกินวันละ 1 ครั้ง รวมไม่เกิน 5 ครั้งใน 2 สัปดาห์</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'chemo' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#e65100' }}>Z511 หรือ Z512</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'hepc' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ กลุ่มเป้าหมาย</div>
                                        <div style={{ color: '#e65100' }}>เกิดก่อน พ.ศ.2535</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#1565c0' }}>Z11.5</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ Lab</div>
                                        <div style={{ color: '#2e7d32' }}>Anti-HCV</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'hepb' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ กลุ่มเป้าหมาย</div>
                                        <div style={{ color: '#e65100' }}>เกิดก่อน พ.ศ.2535</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#1565c0' }}>Z11.5</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ Lab</div>
                                        <div style={{ color: '#2e7d32' }}>HBsAg</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'rehab' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#e65100' }}>Z50</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'crrt' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#e65100' }}>Z49</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'robot' && (
                                <>
                                    <div style={{ padding: '12px', background: '#f3e5f5', borderRadius: '8px', borderLeft: '3px solid #9c27b0' }}>
                                        <div style={{ fontWeight: 700, color: '#9c27b0', marginBottom: '4px' }}>✓ หัตถการ</div>
                                        <div style={{ color: '#6a1b9a' }}>ผ่าตัดด้วยหุ่นยนต์</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'proton' && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#ff9800', marginBottom: '4px' }}>✓ Diagnosis</div>
                                        <div style={{ color: '#e65100' }}>Z51.0</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'cxr' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ บริการ</div>
                                        <div style={{ color: '#1565c0' }}>อ่านฟิล์ม CXR</div>
                                    </div>
                                </>
                            )}
                            {activeFund === 'fp' && (
                                <>
                                    {FAMILY_PLANNING_SERVICE_RULES.map((rule) => (
                                        <div key={rule.code} style={{ padding: '12px', background: rule.code.startsWith('FP002') ? '#fff3e0' : '#f3e5f5', borderRadius: '8px', borderLeft: `3px solid ${rule.code.startsWith('FP002') ? '#ff9800' : '#9c27b0'}` }}>
                                            <div style={{ fontWeight: 700, color: rule.code.startsWith('FP002') ? '#e65100' : '#6a1b9a', marginBottom: 4 }}>{rule.code} · {rule.amount} บาท</div>
                                            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{rule.label}</div>
                                            <div style={{ fontSize: 10, marginTop: 4, color: 'var(--text-muted)' }}>Diagnosis {rule.diagnosis}{rule.procedure ? ` · ICD-9 ${rule.procedure}` : ''}{rule.annualLimit ? ` · ไม่เกิน ${rule.annualLimit.maximum} ${rule.annualLimit.unit}` : ''}</div>
                                        </div>
                                    ))}
                                </>
                            )}
                            {activeFund === 'preg_test' && (
                                <>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ ADP Code</div>
                                        <div style={{ color: '#2e7d32' }}>30014</div>
                                    </div>
                                </>
                            )}
                            {(activeFund === 'anc_dental_exam' || activeFund === 'anc_dental_clean') && (
                                <>
                                    <div style={{ padding: '12px', background: '#fff3e0', borderRadius: '8px', borderLeft: '3px solid #ff9800' }}>
                                        <div style={{ fontWeight: 700, color: '#e65100', marginBottom: '4px' }}>✓ Diagnosis ฝากครรภ์</div>
                                        <div style={{ color: '#bf360c' }}>Z34 หรือ Z35</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#2e7d32', marginBottom: '4px' }}>✓ ADP Code</div>
                                        <div style={{ color: '#1b5e20' }}>{activeFund === 'anc_dental_exam' ? '30008' : '30009'}</div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3', gridColumn: 'span 2' }}>
                                        <div style={{ fontWeight: 700, color: '#1565c0', marginBottom: '4px' }}>✓ คู่รหัสหัตถการทันตกรรม</div>
                                        <div style={{ color: '#0d47a1', fontFamily: 'monospace', lineHeight: 1.6 }}>
                                            {activeFund === 'anc_dental_exam'
                                                ? `ICD10TM ${ANC_DENTAL_EXAM_PROCEDURE_CODES.join('/')} + ICD-9 ${ANC_DENTAL_EXAM_ICD9}`
                                                : `ICD10TM ${ANC_DENTAL_CLEAN_PROCEDURE_CODES.join('/')} + ICD-9 ${ANC_DENTAL_CLEAN_ICD9}`}
                                        </div>
                                    </div>
                                    <div style={{ padding: '10px 12px', background: '#f3e5f5', borderRadius: '8px', borderLeft: '3px solid #9c27b0', gridColumn: '1 / -1', color: '#6a1b9a', fontSize: 12 }}>
                                        ตรวจช่องปากและขัดทำความสะอาดฟันรวมอัตรา 500 บาทต่อการตั้งครรภ์ และไม่จำเป็นต้องให้บริการในวันเดียวกัน
                                    </div>
                                </>
                            )}
                            {['mental_health_counselling', 'gender_affirming_hormone', 'latent_tb_screening', 'osteoporosis_screening', 'autism_tdas_screening'].includes(activeFund) && (
                                <>
                                    <div style={{ padding: '12px', background: '#e8f5e9', borderRadius: '8px', borderLeft: '3px solid #4caf50' }}>
                                        <div style={{ fontWeight: 700, color: '#4caf50', marginBottom: '4px' }}>✓ กลุ่มเป้าหมาย</div>
                                        <div style={{ color: '#2e7d32' }}>
                                            {activeFund === 'mental_health_counselling' ? 'อายุ 12 ปีขึ้นไป'
                                                : activeFund === 'osteoporosis_screening' ? 'หญิงอายุ 60 ปีขึ้นไป'
                                                    : activeFund === 'autism_tdas_screening' ? 'เด็ก 12-60 เดือน'
                                                        : 'ตาม protocol/กลุ่มเสี่ยง'}
                                        </div>
                                    </div>
                                    <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3' }}>
                                        <div style={{ fontWeight: 700, color: '#2196f3', marginBottom: '4px' }}>✓ หลักฐาน</div>
                                        <div style={{ color: '#1565c0' }}>
                                            {activeFund === 'latent_tb_screening' ? 'IGRA / Latent TB'
                                                : activeFund === 'osteoporosis_screening' ? 'FRAX / DXA / BMD'
                                                    : activeFund === 'autism_tdas_screening' ? 'TDAS'
                                                        : activeFund === 'gender_affirming_hormone' ? 'Hormone / Lab / VMI'
                                                            : 'ST-5 / 9Q / Counselling'}
                                        </div>
                                    </div>
                                </>
                            )}
                            {!['palliative', 'telemedicine', 'herb', 'knee', 'chemo', 'hepc', 'hepb', 'rehab', 'crrt', 'robot', 'proton', 'cxr', 'fp', 'preg_test', 'anc_dental_exam', 'anc_dental_clean', 'mental_health_counselling', 'gender_affirming_hormone', 'latent_tb_screening', 'osteoporosis_screening', 'autism_tdas_screening'].includes(activeFund) && (
                                <div style={{ padding: '12px', background: '#e3f2fd', borderRadius: '8px', borderLeft: '3px solid #2196f3', gridColumn: '1 / -1' }}>
                                    <div style={{ fontWeight: 700, color: '#2196f3' }}>ℹ️ เลือกกองทุนด้านซ้ายเพื่อดูเงื่อนไข</div>
                                </div>                            )}
                        </div>
                    </div>
                    {showFdhClaimProgress && !loading && !error && (
                        <section
                            className={`specific-fund-fdh-monitor specific-fund-fdh-monitor--${fdhClaimProgress.stage}`}
                            data-testid="fdh-claim-progress"
                        >
                            <div className="specific-fund-fdh-monitor__header">
                                <div>
                                    <div className="specific-fund-fdh-monitor__kicker">FDH CLAIM MONITOR</div>
                                    <h2>{fdhClaimProgress.stageTitle}</h2>
                                    <p>{fdhClaimProgress.stageDescription}</p>
                                </div>
                                <div className={`specific-fund-fdh-monitor__verdict ${fdhClaimProgress.isFullySubmitted ? 'is-complete' : 'is-incomplete'}`}>
                                    <span>ส่งออกไปเบิกครบหรือไม่</span>
                                    <strong>
                                        {fdhClaimProgress.total === 0
                                            ? 'ยังไม่มีข้อมูล'
                                            : fdhClaimProgress.isFullySubmitted
                                                ? 'ส่งครบแล้ว'
                                                : 'ยังส่งไม่ครบ'}
                                    </strong>
                                    <small>
                                        พบใน FDH {fdhClaimProgress.submitted}/{fdhClaimProgress.total} รายการ
                                        {fdhClaimProgress.total > 0 ? ` (${fdhClaimProgress.coveragePercent}%)` : ''}
                                    </small>
                                </div>
                            </div>

                            <div className="specific-fund-fdh-monitor__metrics">
                                <div className="specific-fund-fdh-metric">
                                    <span>รายการที่ระบบพบ</span>
                                    <strong>{fdhClaimProgress.total}</strong>
                                    <small>เข้าเกณฑ์/ใกล้เข้าเกณฑ์</small>
                                </div>
                                <div className="specific-fund-fdh-metric is-ready">
                                    <span>ข้อมูลพร้อมส่ง</span>
                                    <strong>{fdhClaimProgress.ready}</strong>
                                    <small>เงื่อนไขในระบบครบ</small>
                                </div>
                                <div className="specific-fund-fdh-metric is-submitted">
                                    <span>ส่งเบิกแล้ว</span>
                                    <strong>{fdhClaimProgress.submitted}</strong>
                                    <small>พบข้อมูลจาก FDH</small>
                                </div>
                                <div className="specific-fund-fdh-metric is-pending">
                                    <span>ยังไม่พบใน FDH</span>
                                    <strong>{fdhClaimProgress.notSubmitted}</strong>
                                    <small>ต้องส่งหรือตรวจสอบเพิ่ม</small>
                                </div>
                            </div>

                            <div className="specific-fund-fdh-monitor__flow" aria-label="ลำดับขั้นตอนการเบิก FDH">
                                {[
                                    { label: 'ตรวจข้อมูล', value: `${fdhClaimProgress.ready}/${fdhClaimProgress.total}` },
                                    { label: 'ส่ง FDH', value: `${fdhClaimProgress.submitted}/${fdhClaimProgress.total}` },
                                    { label: 'รับ REP', value: `${fdhClaimProgress.repReceived}/${fdhClaimProgress.submitted}` },
                                    { label: 'รับ STM/INV', value: `${fdhClaimProgress.statementReceived}/${fdhClaimProgress.submitted}` },
                                ].map((step, index) => (
                                    <div
                                        key={step.label}
                                        className={`specific-fund-fdh-step ${index < fdhStageIndex ? 'is-done' : ''} ${index === fdhStageIndex ? 'is-current' : ''}`}
                                    >
                                        <span className="specific-fund-fdh-step__dot">{index < fdhStageIndex ? '✓' : index + 1}</span>
                                        <div>
                                            <strong>{step.label}</strong>
                                            <small>{step.value} รายการ</small>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {(fdhClaimProgress.readyNotSubmitted > 0
                                || fdhClaimProgress.needsFixNotSubmitted > 0
                                || fdhClaimProgress.submittedButIncomplete > 0
                                || fdhClaimProgress.repErrors > 0) && (
                                <div className="specific-fund-fdh-monitor__actions">
                                    {fdhClaimProgress.readyNotSubmitted > 0 && (
                                        <span className="is-urgent">พร้อมแต่ยังไม่ส่ง {fdhClaimProgress.readyNotSubmitted}</span>
                                    )}
                                    {fdhClaimProgress.needsFixNotSubmitted > 0 && (
                                        <span className="is-warning">ต้องแก้ข้อมูลก่อนส่ง {fdhClaimProgress.needsFixNotSubmitted}</span>
                                    )}
                                    {fdhClaimProgress.submittedButIncomplete > 0 && (
                                        <span className="is-review">ส่งแล้วแต่ข้อมูลปัจจุบันไม่ครบ {fdhClaimProgress.submittedButIncomplete}</span>
                                    )}
                                    {fdhClaimProgress.repErrors > 0 && (
                                        <span className="is-urgent">REP ติด C/D {fdhClaimProgress.repErrors}</span>
                                    )}
                                </div>
                            )}
                            <div className="specific-fund-fdh-monitor__note">
                                หลักการเทียบ: รายการที่พบใน ClaimDetail FDH หรือมีสถานะธุรกรรมจาก FDH ถือว่า “ส่งเบิกแล้ว”; คำตอบ “ไม่พบข้อมูล” ไม่นับเป็นการส่งเบิก
                            </div>
                        </section>
                    )}
                    {/* Data Table Section */}
                    <div style={{ display: 'flex', flexDirection: 'column' }}>                        {/* Date Filter */}
                        <div className="card" style={{ marginBottom: 10, flexShrink: 0 }}>
                            <div className="card-body specific-fund-filters" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', padding: '12px 16px' }}>
                                <div className="form-group" style={{ marginBottom: 0, flex: '0 1 auto' }}>
                                    <label className="form-label" style={{ fontSize: '11px' }}>📅 วันที่เริ่ม</label>
                                    <input type="date" className="form-control" style={{ width: '120px', fontSize: '12px', padding: '6px 8px' }} value={startDate} onChange={e => setStartDate(e.target.value)} />
                                </div>
                                <div className="form-group" style={{ marginBottom: 0, flex: '0 1 auto' }}>
                                    <label className="form-label" style={{ fontSize: '11px' }}>📅 วันที่สิ้นสุด</label>
                                    <input type="date" className="form-control" style={{ width: '120px', fontSize: '12px', padding: '6px 8px' }} value={endDate} onChange={e => setEndDate(e.target.value)} />
                                </div>
                                <button className="btn btn-primary" style={{ padding: '6px 12px', fontSize: '12px' }} onClick={fetchFundData}>
                                    🔄 ดึงข้อมูล
                                </button>
                                <button 
                                    className="btn" 
                                    style={{
                                        background: showIncompleteOnly ? 'var(--danger)' : 'var(--warning)',
                                        color: 'white',
                                        borderColor: showIncompleteOnly ? 'var(--danger)' : 'var(--warning)',
                                        padding: '6px 12px',
                                        fontSize: '12px'
                                    }}
                                    onClick={() => {
                                        setShowIncompleteOnly(!showIncompleteOnly);
                                        setShowRepCOnly(false);
                                        setShowPalliativeReviewOnly(false);
                                    }}
                                >
                                    {showIncompleteOnly ? '✓ เฉพาะไม่สมบูรณ์' : '○ ทั้งหมด'}
                                </button>
                                {activeFund === 'palliative' && (
                                    <button
                                        className="btn"
                                        style={{
                                            background: showPalliativeReviewOnly ? '#b91c1c' : '#fff7ed',
                                            color: showPalliativeReviewOnly ? 'white' : '#9a3412',
                                            borderColor: '#fb923c',
                                            padding: '6px 12px',
                                            fontSize: '12px',
                                            fontWeight: 700,
                                        }}
                                        onClick={() => {
                                            setShowPalliativeReviewOnly(!showPalliativeReviewOnly);
                                            setShowIncompleteOnly(false);
                                            setShowRepCOnly(false);
                                        }}
                                        title="ตรวจ visit ที่มี Z51.5/Z71.8 แต่ไม่ครบเกณฑ์บริการ Palliative"
                                    >
                                        {showPalliativeReviewOnly ? `✓ แสดงเฉพาะไม่เข้าเกณฑ์ (${palliativeReviewData.length})` : `⚠️ แสดงเฉพาะไม่เข้าเกณฑ์ (${palliativeReviewData.length})`}
                                    </button>
                                )}
                                {activeFund === 'change_right' && (
                                    <button
                                        type="button"
                                        className="btn"
                                        style={{
                                            background: showPalliativeReviewOnly ? '#b91c1c' : '#fff7ed',
                                            color: showPalliativeReviewOnly ? 'white' : '#9a3412',
                                            borderColor: '#fb923c',
                                            padding: '6px 12px',
                                            fontSize: '12px',
                                            fontWeight: 700,
                                        }}
                                        onClick={() => {
                                            setShowPalliativeReviewOnly(!showPalliativeReviewOnly);
                                            setShowIncompleteOnly(false);
                                            setShowRepCOnly(false);
                                        }}
                                        title="สิทธิเดิมอยู่ในเครือข่าย รพ./รพ.สต. อยู่แล้ว จึงไม่เข้าเงื่อนไขย้ายสิทธิทันที"
                                    >
                                        {showPalliativeReviewOnly ? '✓' : '⚠️'} แสดงเฉพาะไม่เข้าเกณฑ์ ({changeRightExcludedData.length})
                                    </button>
                                )}
                                {activeFund === 'palliative' && palliativeRestorableVisits.length > 0 && (
                                    <button
                                        type="button"
                                        className="btn"
                                        style={{
                                            background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
                                            color: 'white',
                                            borderColor: '#4338ca',
                                            padding: '6px 12px',
                                            fontSize: '12px',
                                            fontWeight: 700,
                                            boxShadow: '0 2px 4px rgba(79, 70, 229, 0.3)',
                                        }}
                                        onClick={() => setShowPalliativeRestoreModal(true)}
                                        title="พบผู้ป่วยได้รับยากลุ่มมอร์ฟีนที่ขาดรหัสวินิจฉัย Z51.5/Z71.8 หรือเคยถูกลบ คลิกเพื่อดูและกู้คืนข้อมูล"
                                    >
                                        🔄 กู้คืนเคสมอร์ฟีน ({palliativeRestorableVisits.length})
                                    </button>
                                )}
                                <button
                                    className="btn"
                                    style={{
                                        background: showRepCOnly ? 'var(--danger)' : 'var(--surface-2)',
                                        color: showRepCOnly ? 'white' : 'var(--text-primary)',
                                        borderColor: showRepCOnly ? 'var(--danger)' : 'var(--border)',
                                        padding: '6px 12px',
                                        fontSize: '12px'
                                    }}
                                    onClick={() => {
                                        setShowRepCOnly(!showRepCOnly);
                                        setShowIncompleteOnly(false);
                                        setShowPalliativeReviewOnly(false);
                                    }}
                                    title="แสดงเฉพาะรายการที่ REP มี Error Code (C)"
                                >
                                    {showRepCOnly ? '✓ เฉพาะติด C' : '○ เฉพาะติด C'}
                                </button>
                                {filteredData.length > 0 && (
                                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto', flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            className="btn btn-secondary"
                                            style={{ padding: '6px 10px', fontSize: '11px' }}
                                            onClick={selectUnsubmittedOrFixableVns}
                                            title="เลือกเฉพาะ Visit ที่ยังไม่ส่ง FDH หรือประมวลผลไม่ผ่าน/ติด C"
                                        >
                                            ☑️ เลือกยังไม่ส่ง/ติด C
                                        </button>
                                        {visibleSelectedVns.length > 0 && (
                                            <button
                                                type="button"
                                                className="btn btn-secondary"
                                                style={{ padding: '6px 10px', fontSize: '11px' }}
                                                onClick={() => setSelectedVns([])}
                                            >
                                                ล้างเลือก ({visibleSelectedVns.length})
                                            </button>
                                        )}
                                    </div>
                                )}
                                <button 
                                    className="btn btn-success" 
                                    style={{ padding: '6px 12px', fontSize: '12px', marginLeft: filteredData.length > 0 ? 0 : 'auto' }}
                                    onClick={exportToExcel}
                                    disabled={filteredData.length === 0}
                                >
                                    📥 ส่งออก Excel
                                </button>
                                <button
                                    type="button"
                                    className="btn"
                                    style={{
                                        padding: '6px 14px',
                                        fontSize: '12px',
                                        background: submittingFdh ? '#64748b' : 'linear-gradient(135deg, #059669, #10b981)',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '6px',
                                        cursor: submittingFdh || visibleSelectedVns.length === 0 ? 'not-allowed' : 'pointer',
                                        opacity: visibleSelectedVns.length === 0 ? 0.5 : 1,
                                        fontWeight: 700,
                                    }}
                                    onClick={() => void handleSubmitSelectedFdhApi()}
                                    disabled={submittingFdh || trackingFdh || visibleSelectedVns.length === 0}
                                    title="ส่งออก 16 แฟ้มของ Visit ที่เลือกไปยัง FDH ผ่าน API ทันที พร้อมอัปเดตสถานะ FDH"
                                >
                                    {submittingFdh ? '⏳ กำลังส่ง FDH API...' : `🚀 ส่ง FDH API (${visibleSelectedVns.length})`}
                                </button>
                                <button
                                    className="btn"
                                    style={{
                                        padding: '6px 14px',
                                        fontSize: '12px',
                                        background: trackingFdh ? '#6c757d' : 'linear-gradient(135deg, #1e3c72, #2a5298)',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '6px',
                                        cursor: trackingFdh || filteredData.length === 0 ? 'not-allowed' : 'pointer',
                                        opacity: filteredData.length === 0 ? 0.5 : 1,
                                        fontWeight: 600,
                                    }}
                                    onClick={trackFdhStatus}
                                    disabled={trackingFdh || submittingFdh || filteredData.length === 0}
                                    title="อัปเดตสถานะ FDH จาก NHSO API (หากเลือก Visit จะอัปเดตเฉพาะที่เลือก)"
                                >
                                    {trackingFdh
                                        ? '⏳ กำลังตรวจสอบ...'
                                        : visibleSelectedVns.length > 0
                                            ? `🔍 อัปเดตสถานะ FDH (${visibleSelectedVns.length})`
                                            : '🔍 ตรวจสอบสถานะ FDH'}
                                </button>
                            </div>
                        </div>
                        {trackProgress && (
                            <div style={{ margin: '0 0 8px 0', padding: '10px 14px', background: 'linear-gradient(135deg,#1e3c72,#2a5298)', borderRadius: 8, color: '#fff', fontSize: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
                                <span style={{ flex: 1 }}>🔍 กำลังตรวจสอบสถานะ FDH: {trackProgress.done}/{trackProgress.total} รายการ (อัปเดตแล้ว {trackProgress.updated})</span>
                                <div style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 4, height: 6, width: 120, overflow: 'hidden' }}>
                                    <div style={{ background: '#00f2fe', height: '100%', width: `${Math.round((trackProgress.done / Math.max(trackProgress.total, 1)) * 100)}%`, transition: 'width 0.3s' }} />
                                </div>
                            </div>
                        )}
                        {trackResult && (
                            <div style={{ margin: '0 0 8px 0', padding: '10px 14px', background: trackResult.success ? '#e8f5e9' : '#ffebee', borderRadius: 8, fontSize: 12, color: trackResult.success ? '#2e7d32' : '#c62828', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: `1px solid ${trackResult.success ? '#a5d6a7' : '#ef9a9a'}` }}>
                                <span>{trackResult.success ? '✅' : '❌'} {trackResult.message}</span>
                                <button onClick={() => setTrackResult(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: 'inherit' }}>✕</button>
                            </div>
                        )}
                        {fdhSubmitResult && (
                            <div className={`alert ${fdhSubmitResult.kind === 'success' ? 'alert-success' : 'alert-danger'}`} style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                                <div>
                                    <div style={{ fontWeight: 700 }}>{fdhSubmitResult.kind === 'success' ? '✅' : '⚠️'} {fdhSubmitResult.title}</div>
                                    {fdhSubmitResult.details && fdhSubmitResult.details.length > 0 && (
                                        <ul style={{ margin: '6px 0 0 18px', fontSize: 12, padding: 0 }}>
                                            {fdhSubmitResult.details.map((d, idx) => <li key={idx}>{d}</li>)}
                                        </ul>
                                    )}
                                </div>
                                <button type="button" onClick={() => setFdhSubmitResult(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: 'inherit' }}>✕</button>
                            </div>
                        )}
                        {activeFund === 'change_right' && changeRightCompletionMessage && (
                            <div className={`alert ${changeRightCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {changeRightCompletionMessage.text}
                            </div>
                        )}
                        {changeRightLateCount > 0 && !loading && (
                            <div className="alert alert-warning">
                                <strong>⚠️ เปิด visit ก่อนสิทธิใหม่ขึ้น {changeRightLateCount.toLocaleString()} เคส เสี่ยงติด 936</strong>
                                <div style={{ fontSize: '12px', marginTop: '2px' }}>
                                    เทียบเวลาเปิด visit กับเวลาที่ HOSxP เห็นสิทธิใหม่ครั้งแรก ตรวจเวลาย้ายสิทธิกับ สปสช. ก่อนส่ง ครั้งต่อไปให้ย้ายสิทธิเสร็จก่อนเปิด visit
                                </div>
                            </div>
                        )}
                        {activeFund === 'change_right' && !loading && (
                            <div className="alert" style={{
                                background: changeRightAutoCompletableVisits.length > 0 ? '#eff6ff' : '#f8fafc',
                                borderColor: changeRightAutoCompletableVisits.length > 0 ? '#93c5fd' : '#cbd5e1',
                                color: changeRightAutoCompletableVisits.length > 0 ? '#1e3a8a' : '#334155',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '12px',
                                padding: '12px 16px',
                                borderRadius: '8px',
                                marginBottom: '12px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <span style={{ fontSize: '20px' }}>{changeRightAutoCompletableVisits.length > 0 ? '🔄' : '✅'}</span>
                                    <div>
                                        <strong>
                                            {changeRightAutoCompletableVisits.length > 0
                                                ? `พบเคส UCAE=C ที่มี WALKIN ชน ${changeRightAutoCompletableVisits.length.toLocaleString()} เคส`
                                                : 'เคสเปลี่ยนสิทธิทันที (HC16) — ไม่พบ WALKIN ชน'}
                                        </strong>
                                        <div style={{ fontSize: '12px', marginTop: '2px' }}>
                                            การตั้ง UCAE=C ทำทีละเคส หลังตรวจสิทธิ สปสช. พบข้อความ “เปลี่ยนหน่วยบริการเกิดสิทธิทันที”
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-primary"
                                    style={{ fontSize: '13px', padding: '8px 14px', fontWeight: 700 }}
                                    disabled={changeRightBulkCompleting || Boolean(changeRightCompletingVn) || changeRightAutoCompletableVisits.length === 0}
                                    onClick={() => void handleChangeRightAutoCompleteBulk()}
                                >
                                    {changeRightBulkCompleting ? '⏳ กำลังลบ WALKIN...' : `🧹 ลบ WALKIN ทั้งหมด (${changeRightAutoCompletableVisits.length})`}
                                </button>
                            </div>
                        )}
                        {!loading && activeFund === 'anc' && excludedAncServiceRows.length > 0 && (
                            <div className="anc-claim-classification-note">
                                <div className="anc-claim-classification-note__icon">ℹ️</div>
                                <div>
                                    <strong>แยกบริการ ANC ประเภทย่อยออกจาก ANC Visit แล้ว {excludedAncServiceRows.length} รายการ</strong>
                                    <p>
                                        รายการเหล่านี้มีบริการ Ultrasound/Lab/ทันตกรรม แต่ไม่มี ADP 30011
                                        จึงไม่ควรถูกนับเป็น ANC Visit
                                        {excludedAncFailedRows.length > 0 && (
                                            <> — พบสถานะ FDH “ประมวลผลไม่ผ่าน” {excludedAncFailedRows.length} รายการ ให้ตรวจต่อในเมนูกองทุนย่อยและนำเข้า REP เพื่อดูรหัสปฏิเสธ</>
                                        )}
                                    </p>
                                </div>
                            </div>
                        )}
                        {loading && <div className="loading-container"><div className="spinner" /><span>กำลังโหลดข้อมูล...</span></div>}
                        {error && <div className="alert alert-danger">{error}</div>}
                        {activeFund === 'knee' && kneeCompletionMessage && (
                            <div className={`alert ${kneeCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {kneeCompletionMessage.text}
                            </div>
                        )}
                        {(activeFund === 'anc_dental_exam' || activeFund === 'anc_dental_clean') && ancDentalCompletionMessage && (
                            <div className={`alert ${ancDentalCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {ancDentalCompletionMessage.text}
                            </div>
                        )}
                        {activeFund === 'herb' && herbalCompletionMessage && (
                            <div className={`alert ${herbalCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {herbalCompletionMessage.text}
                            </div>
                        )}
                        {activeFund === 'fpg_screening' && fpgCompletionMessage && (
                            <div className={`alert ${fpgCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {fpgCompletionMessage.text}
                            </div>
                        )}
                        {activeFund === 'fpg_screening' && !loading && (
                            <div className="alert" style={{
                                background: fpgAutoCompletableVisits.length > 0 ? '#ecfdf5' : '#f8fafc',
                                borderColor: fpgAutoCompletableVisits.length > 0 ? '#a7f3d0' : '#cbd5e1',
                                color: fpgAutoCompletableVisits.length > 0 ? '#065f46' : '#334155',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '12px',
                                padding: '12px 16px',
                                borderRadius: '8px',
                                marginBottom: '16px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <span style={{ fontSize: '20px' }}>{fpgAutoCompletableVisits.length > 0 ? '⚡' : '✅'}</span>
                                    <div>
                                        <strong>
                                            {fpgAutoCompletableVisits.length > 0
                                                ? `พบเคสผ่านเงื่อนไข 1+2+3 (อายุ 35-59 ปี + มี Lab FPG/FBS + ไม่มี E100-E149) แต่ยังขาด Z131 หรือ ADP 12003 จำนวน ${fpgAutoCompletableVisits.length.toLocaleString()} รายการ`
                                                : 'ระบบเติมข้อมูลอัตโนมัติ (Z131 + ADP 12003) พร้อมใช้งาน — ช่วงวันที่นี้ไม่มีเคสที่ผ่านเงื่อนไข 1+2+3 และขาดข้อมูล'}
                                        </strong>
                                        {fpgAutoCompletableVisits.length > 0 && (
                                            <div style={{ fontSize: '12px', color: '#047857', marginTop: '2px' }}>
                                                ขาด Diag Z131: {fpgAutoCompletableVisits.filter((it) => !(toFlag(it?.has_fpg_diag) || hasDiagCodes(it, ['Z131', 'Z133', 'Z136']))).length} รายการ · ขาด ADP 12003: {fpgAutoCompletableVisits.filter((it) => !(toFlag(it?.has_fpg_adp) || hasAnyCodeValue(it?.adp_names, ['12003']))).length} รายการ
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-success"
                                    style={{ fontSize: '13px', padding: '8px 14px', fontWeight: 700 }}
                                    disabled={fpgBulkCompleting || Boolean(fpgCompletingVn) || fpgAutoCompletableVisits.length === 0}
                                    onClick={() => void handleFpgAutoCompleteBulk()}
                                >
                                    {fpgBulkCompleting ? '⏳ กำลังเติมข้อมูลอัตโนมัติ...' : `⚡ เติมข้อมูลที่ขาดอัตโนมัติทั้งหมด (${fpgAutoCompletableVisits.length})`}
                                </button>
                            </div>
                        )}
                        {isPpfsAutoFund(activeFund) && ppfsCompletionMessage && ppfsCompletionMessage.fundId === activeFund && (
                            <div className={`alert ${ppfsCompletionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {ppfsCompletionMessage.text}
                            </div>
                        )}
                        {isPpfsAutoFund(activeFund) && !loading && (
                            <div className="alert" style={{
                                background: ppfsAutoCompletableVisits.length > 0 ? '#ecfdf5' : '#f8fafc',
                                borderColor: ppfsAutoCompletableVisits.length > 0 ? '#a7f3d0' : '#cbd5e1',
                                color: ppfsAutoCompletableVisits.length > 0 ? '#065f46' : '#334155',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '12px',
                                padding: '12px 16px',
                                borderRadius: '8px',
                                marginBottom: '16px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <span style={{ fontSize: '20px' }}>{ppfsAutoCompletableVisits.length > 0 ? '⚡' : '✅'}</span>
                                    <div>
                                        <strong>
                                            {ppfsAutoCompletableVisits.length > 0
                                                ? `พบเคส${PPFS_AUTO_CONFIG[activeFund].title}ที่ผ่านเงื่อนไขหลัก (${PPFS_AUTO_CONFIG[activeFund].prereqNote}) แต่ยังขาด ${PPFS_AUTO_CONFIG[activeFund].actionLabel} จำนวน ${ppfsAutoCompletableVisits.length.toLocaleString()} รายการ`
                                                : `ระบบเติมข้อมูลอัตโนมัติ (${PPFS_AUTO_CONFIG[activeFund].actionLabel}) พร้อมใช้งาน — ช่วงวันที่นี้ไม่มีเคสที่ผ่านเกณฑ์และขาดข้อมูล`}
                                        </strong>
                                        {ppfsAutoCompletableVisits.length > 0 && (
                                            <div style={{ fontSize: '12px', color: '#047857', marginTop: '2px' }}>
                                                {(() => {
                                                    const diagNeed = ppfsAutoCompletableVisits.filter((it) => getPpfsMissingParts(activeFund, it).some((p) => p.startsWith('Diagnosis'))).length;
                                                    const adpNeed = ppfsAutoCompletableVisits.filter((it) => getPpfsMissingParts(activeFund, it).some((p) => p.startsWith('ADP'))).length;
                                                    return [
                                                        diagNeed > 0 ? `ขาด Diagnosis: ${diagNeed} รายการ` : '',
                                                        adpNeed > 0 ? `ขาด ADP: ${adpNeed} รายการ` : '',
                                                    ].filter(Boolean).join(' · ');
                                                })()}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-success"
                                    style={{ fontSize: '13px', padding: '8px 14px', fontWeight: 700 }}
                                    disabled={ppfsBulkCompleting || Boolean(ppfsCompletingVn) || ppfsAutoCompletableVisits.length === 0}
                                    onClick={() => void handlePpfsAutoCompleteBulk()}
                                >
                                    {ppfsBulkCompleting ? '⏳ กำลังเติมข้อมูลอัตโนมัติ...' : `⚡ เติมข้อมูลที่ขาดอัตโนมัติทั้งหมด (${ppfsAutoCompletableVisits.length})`}
                                </button>
                            </div>
                        )}
                        {activeFund === 'palliative' && palliativeActionMessage && (
                            <div className={`alert ${palliativeActionMessage.kind === 'success' ? 'alert-success' : 'alert-warning'}`}>
                                {palliativeActionMessage.text}
                            </div>
                        )}
                        {activeFund === 'palliative' && palliativeRestorableVisits.length > 0 && (
                            <div className="alert" style={{
                                background: '#eff6ff',
                                borderColor: '#bfdbfe',
                                color: '#1e40af',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '12px',
                                padding: '12px 16px',
                                borderRadius: '8px',
                                marginBottom: '16px'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '20px' }}>💊</span>
                                    <div>
                                        <strong>พบผู้ป่วยได้รับยากลุ่มมอร์ฟีนที่ยังขาดรหัสวินิจฉัย Z51.5 / Z71.8 หรือเคยถูกลบ {palliativeRestorableVisits.length} รายการ</strong>
                                        <div style={{ fontSize: '12px', color: '#3b82f6', marginTop: '2px' }}>
                                            กลุ่มที่จ่ายยากลุ่มมอร์ฟีนถือว่าสมบูรณ์โดยไม่ต้องมี Cons01/Eva01 สามารถกู้คืนรหัสโรคกลับมาเพื่อส่งเบิกได้ทันที
                                        </div>
                                    </div>
                                </div>
                                <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                                    <button
                                        type="button"
                                        className="btn btn-primary"
                                        style={{ fontSize: '12px', padding: '6px 12px', fontWeight: 700 }}
                                        onClick={() => setShowPalliativeRestoreModal(true)}
                                    >
                                        🔍 ดูรายการและเลือกกู้คืน
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-success"
                                        style={{ fontSize: '12px', padding: '6px 12px', fontWeight: 700 }}
                                        disabled={isRestoringPalliative}
                                        onClick={() => void handleBatchRestoreMorphineVisits()}
                                    >
                                        {isRestoringPalliative ? 'กำลังกู้คืน...' : `⚡ กู้คืนทั้งหมด (${palliativeRestorableVisits.length})`}
                                    </button>
                                </div>
                            </div>
                        )}
                        {activeFund === 'knee' && (
                            <div className="card" style={{ marginBottom: 12, borderLeft: '4px solid var(--primary)' }}>
                                <div className="card-body" style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                    <div>
                                        <strong style={{ color: 'var(--primary)' }}>OPPP 43 แฟ้ม — ตรวจความครบถ้วนก่อนส่งออก</strong>
                                        <div style={{ marginTop: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                                            ตรวจอายุ, M17 + U57.53, หัตถการ 4 รหัส, วันละ 1 ครั้ง และไม่เกิน 5 ครั้งใน 14 วัน
                                        </div>
                                    </div>
                                    <div style={{ minWidth: 320 }}>
                                        <label className="form-label" style={{ marginBottom: 4 }}>ผู้ให้บริการสำหรับเติมรายการที่ยังไม่ครบ</label>
                                        <select className="form-control" value={kneeProviderId} onChange={(event) => setKneeProviderId(event.target.value)}>
                                            <option value="">-- เลือกผู้ให้บริการแพทย์แผนไทย --</option>
                                            {kneeProviders.map((provider) => (
                                                <option key={provider.providerId} value={provider.providerId}>
                                                    {provider.providerName}{provider.licenseNo ? ` · ใบอนุญาต ${provider.licenseNo}` : ''}
                                                </option>
                                            ))}
                                        </select>
                                        <small style={{ display: 'block', marginTop: 4, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                                            ใช้เมื่อเวชระเบียนยืนยันว่าบริการจริง; ระบบสร้างหรือเติมรายการเดิมแบบไม่ซ้ำและเก็บ audit
                                        </small>
                                    </div>
                                </div>
                            </div>
                        )}
                        {!loading && !error && (
                <div className="card" style={{ overflow: 'visible' }}>
                    <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--primary)' }}>
                            รายการตรวจสอบ {funds.find(f => f.id === activeFund)?.name}
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            {activeFund === 'herb' && (
                                <a
                                    href="https://ndi.fda.moph.go.th/drug_national"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="herb-reference-link"
                                    title="ตรวจสอบข้อบ่งใช้จากบัญชียาหลักแห่งชาติด้านสมุนไพร"
                                >
                                    📚 อ้างอิงบัญชียาหลักแห่งชาติด้านสมุนไพร
                                </a>
                            )}
                            {activeFund === 'palliative' && (
                                <>
                                    <span className="badge badge-success" style={{ fontSize: 12, padding: '6px 10px' }}>✓ เข้าเกณฑ์ {palliativeQualifyingData.length}</span>
                                    <span className="badge badge-danger" style={{ fontSize: 12, padding: '6px 10px' }}>✗ ไม่เข้าเกณฑ์ {palliativeReviewData.length}</span>
                                </>
                            )}
                            <div className="badge badge-primary">แสดง {filteredData.length} / {data.length} รายการ</div>
                        </div>
                    </div>
                    <div className="specific-fund-table-wrap" style={{ overflowX: 'auto' }}>
                        <table
                            className={`data-table ${
                                (activeFund === 'anc_dental_exam' || activeFund === 'anc_dental_clean')
                                    ? 'specific-fund-table--dental'
                                    : activeFund === 'herb'
                                        ? 'specific-fund-table--herb'
                                        : ''
                            }`}
                            style={{ width: '100%', tableLayout: 'fixed', fontSize: 12 }}
                        >
                            <thead>
                                <tr>
                                    <th style={{ width: 36, textAlign: 'center', padding: '8px 4px' }}>
                                        <input
                                            type="checkbox"
                                            checked={filteredData.length > 0 && visibleSelectedVns.length === filteredData.length}
                                            disabled={filteredData.every((item) => isChangeRightExcluded(item))}
                                            onChange={toggleSelectAllVisible}
                                            title="เลือก/ยกเลิกเลือกทั้งหมดในหน้านี้"
                                        />
                                    </th>
                                    <th style={{ width: 36, textAlign: 'center', padding: '8px 4px' }}>#</th>
                                    <th style={{ width: 120 }}>VN / HN</th>
                                    <th style={{ width: 150 }}>ชื่อผู้ป่วย / CID</th>
                                    <th style={{ width: 140 }}>สิทธิ์ (PTType)</th>
                                    <th style={{ width: 105 }}>วันที่รับบริการ</th>
                                    {activeFund === 'palliative' && (
                                        <>
                                            <th style={{ width: 320, textAlign: 'left', background: '#7f1d1d', color: 'white' }}>ผลตรวจ Palliative / ลบ Diag</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag (Z515)</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag (Z718)</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>ADP Code</th>
                                        </>
                                    )}
                                    {activeFund === 'telemedicine' && (
                                        <>
                                            <th style={{ width: 100, textAlign: 'center' }}>การมา (Ovstist)</th>
                                            <th style={{ width: 100, textAlign: 'center' }}>ADP Code</th>
                                        </>
                                    )}
                                    {activeFund === 'change_right' && (
                                        <>
                                            <th style={{ width: 145, textAlign: 'center' }}>วันเริ่มสิทธิ / รพ.เดิม</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>UCAE / HMAIN</th>
                                            <th style={{ width: 130, textAlign: 'center' }}>Authen / ค่ารักษา</th>
                                            <th style={{ width: 135, textAlign: 'center' }}>AUTO COMPLETE</th>
                                        </>
                                    )}
                                    {activeFund === 'drugp' && (
                                        <>
                                            <th style={{ width: 100, textAlign: 'center' }}>ADP Code</th>
                                            <th style={{ width: 100, textAlign: 'center' }}>รายการยา</th>
                                        </>
                                    )}
                                    {activeFund === 'herb' && (
                                        <>
                                            <th style={{ width: 150, textAlign: 'center' }}>Diagnosis</th>
                                            <th className="herb-items-column" style={{ width: 320, textAlign: 'left' }}>รายการยาสมุนไพร</th>
                                            <th className="herb-match-column" style={{ width: 360, textAlign: 'center' }}>ตรวจยา/โรค + รหัสที่สัมพันธ์</th>
                                            <th style={{ width: 130, textAlign: 'center' }}>AUTO COMPLETE</th>
                                            <th style={{ width: 110, textAlign: 'right' }}>ยอดรวม (฿)</th>
                                        </>
                                    )}
                                    {activeFund === 'knee' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 140, textAlign: 'center' }}>Diag M17 + U57.53</th>
                                            <th style={{ width: 240, textAlign: 'left' }}>หัตถการพอกเข่า</th>
                                            <th style={{ width: 95, textAlign: 'center' }}>ครั้ง/2 สัปดาห์</th>
                                            <th style={{ width: 125, textAlign: 'center' }}>ตรวจ/เติมข้อมูล</th>
                                        </>
                                    )}
                                    {(activeFund === 'ttm_massage' || activeFund === 'ttm_compress' || activeFund === 'ttm_steam' || activeFund === 'ttm_postnatal') && (
                                        <>
                                            <th style={{ width: 140, textAlign: 'center' }}>หัตถการ 43 แฟ้ม</th>
                                            <th style={{ width: 220, textAlign: 'left' }}>ชื่อหัตถการ</th>
                                            <th style={{ width: 140, textAlign: 'center' }}>Diag ที่สัมพันธ์</th>
                                            <th style={{ width: 160, textAlign: 'left' }}>ผู้ให้บริการ/ใบประกอบ</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>เวลาบริการ</th>
                                        </>
                                    )}
                                    {activeFund === 'fecal_fit_test' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 200, textAlign: 'center' }}>ผลตรวจ Fit Test</th>
                                            <th style={{ width: 240, textAlign: 'left' }}>รายการบริการ/ADP</th>
                                        </>
                                    )}
                                    {activeFund === 'ncd_screening' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>ความดัน (BP)</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>BMI</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>น้ำตาล (FBS/DTX)</th>
                                        </>
                                    )}
                                    {activeFund === 'dspm_screening' && (
                                        <>
                                            <th style={{ width: 100, textAlign: 'center' }}>อายุเด็ก</th>
                                            <th style={{ width: 130, textAlign: 'center' }}>รหัส DSPM</th>
                                            <th style={{ width: 240, textAlign: 'left' }}>ผลการประเมินพัฒนาการ</th>
                                        </>
                                    )}
                                    {(activeFund === 'retinopathy_screening' || activeFund === 'foot_screening') && (
                                        <>
                                            <th style={{ width: 120, textAlign: 'center' }}>เบาหวาน (DM)</th>
                                            <th style={{ width: 260, textAlign: 'left' }}>การตรวจคัดกรองภาวะแทรกซ้อน</th>
                                        </>
                                    )}
                                    {activeFund === 'instrument' && (
                                        <>
                                            <th style={{ textAlign: 'left' }}>รายการอุปกรณ์</th>
                                            <th style={{ width: 100, textAlign: 'center' }}>กลุ่ม</th>
                                            <th style={{ width: 110, textAlign: 'right' }}>ยอดรวม (฿)</th>
                                        </>
                                    )}
                                    {activeFund === 'preg_test' && (
                                        <>
                                            <th style={{ width: 110, textAlign: 'center' }}>รหัส 31101</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>รหัส 30014</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>ผลแล็ป UPT</th>
                                        </>
                                    )}
                                    {(activeFund === 'anc' || activeFund === 'anc_ultrasound') && (
                                        <>
                                            <th style={{ width: 140, textAlign: 'center' }}>Diag ฝากครรภ์</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>รหัส ANC</th>
                                            {activeFund === 'anc_ultrasound' && <th style={{ width: 120, textAlign: 'center' }}>อัลตราซาวนด์</th>}
                                        </>
                                    )}
                                    {(activeFund === 'anc_dental_exam' || activeFund === 'anc_dental_clean') && (
                                        <>
                                            <th style={{ width: 130, textAlign: 'center' }}>Diag ฝากครรภ์</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>ADP Code</th>
                                            <th className="dental-procedure-column" style={{ width: 360, textAlign: 'left' }}>หัตถการทันตกรรม</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>บันทึกช่องปาก</th>
                                            <th style={{ width: 155, textAlign: 'center' }}>Auto Complete</th>
                                        </>
                                    )}
                                    {activeFund === 'cacervix' && (
                                        <>
                                            <th style={{ width: 120, textAlign: 'center' }}>Diag (Z124/Z014)</th>
                                            <th style={{ width: 140, textAlign: 'center' }}>รหัสคัดกรอง CA</th>
                                        </>
                                    )}
                                    {activeFund === 'fp' && (
                                        <>
                                            <th style={{ width: 110, textAlign: 'center' }}>Diag คุมกำเนิด</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>รหัสอุปกรณ์/ยา</th>
                                        </>
                                    )}
                                    {activeFund === 'postnatal_care' && (
                                        <>
                                            <th style={{ width: 120, textAlign: 'center' }}>Diag หลังคลอด</th>
                                            <th style={{ width: 100, textAlign: 'center' }}>รหัส 30015</th>
                                        </>
                                    )}
                                    {activeFund === 'er_emergency' && (
                                        <th style={{ width: 100, textAlign: 'center' }}>Project Code</th>
                                    )}
                                    {activeFund === 'chemo' && (
                                        <th style={{ width: 120, textAlign: 'center' }}>Diag เคมีบำบัด</th>
                                    )}
                                    {(activeFund === 'hepc' || activeFund === 'hepb') && (
                                        <>
                                            <th style={{ width: 100, textAlign: 'center' }}>เกิดก่อน 2535</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Dx Z11.5</th>
                                            <th style={{ width: 190, textAlign: 'left' }}>{activeFund === 'hepc' ? 'Lab Anti-HCV' : 'Lab HBsAg'}</th>
                                        </>
                                    )}
                                    {activeFund === 'rehab' && (
                                        <th style={{ width: 100, textAlign: 'center' }}>Diag ฟื้นฟู</th>
                                    )}
                                    {activeFund === 'crrt' && (
                                        <th style={{ width: 110, textAlign: 'center' }}>Diag ฟอกเลือด</th>
                                    )}
                                    {activeFund === 'robot' && (
                                        <th style={{ width: 120, textAlign: 'center' }}>หัตถการ Robot</th>
                                    )}
                                    {activeFund === 'proton' && (
                                        <th style={{ width: 120, textAlign: 'center' }}>Diag รังสีรักษา</th>
                                    )}
                                    {activeFund === 'cxr' && (
                                        <th style={{ width: 130, textAlign: 'center' }}>รายการอ่านฟิล์ม</th>
                                    )}
                                    {activeFund === 'fpg_screening' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    {activeFund === 'cholesterol_screening' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    {activeFund === 'anemia_screening' && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    {activeFund === 'syphilis_screening_male' && (
                                        <>
                                            <th style={{ width: 70, textAlign: 'center' }}>เพศ</th>
                                            <th style={{ width: 220, textAlign: 'left' }}>Lab ซิฟิลิส</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    {['mental_health_counselling', 'gender_affirming_hormone', 'latent_tb_screening', 'osteoporosis_screening', 'autism_tdas_screening'].includes(activeFund) && (
                                        <>
                                            <th style={{ width: 120, textAlign: 'center' }}>กลุ่มเป้าหมาย</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>Dx ใกล้เคียง</th>
                                            <th style={{ width: 240, textAlign: 'left' }}>หลักฐานบริการ/Lab</th>
                                            <th style={{ width: 120, textAlign: 'center' }}>ช่องทาง</th>
                                        </>
                                    )}
                                    {(activeFund === 'iron_supplement' || activeFund === 'ferrokid_child') && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    {(activeFund?.startsWith('anc_') ||
                                      activeFund?.startsWith('postnatal_') ||
                                      activeFund === 'preg_test' ||
                                      activeFund === 'fluoride' ||
                                      activeFund === 'contraceptive_pill' ||
                                      activeFund === 'condom') && (
                                        <>
                                            <th style={{ width: 60, textAlign: 'center' }}>อายุ</th>
                                            <th style={{ width: 90, textAlign: 'center' }}>Diag หลัก</th>
                                            <th style={{ width: 110, textAlign: 'center' }}>Authen Code</th>
                                        </>
                                    )}
                                    <th style={{ width: 160, textAlign: 'left', padding: '8px', background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', color: 'white' }}>
                                        🏷️ SUBFUNDS TAGS
                                    </th>
                                    <th style={{ width: 90, textAlign: 'center' }}>สถานะ</th>
                                    <th style={{ width: 120, textAlign: 'center' }}>สถานะส่งเบิก</th>
                                    <th style={{ width: 130, textAlign: 'center' }}>สถานะ FDH</th>
                                    <th style={{ width: 100, textAlign: 'center' }}>FDH Status</th>
                                    <th style={{ width: 170, textAlign: 'center' }}>ไฟล์ FDH / เหตุผล</th>
                                    <th style={{ width: 90, textAlign: 'center' }}>REP</th>
                                    <th style={{ width: 110, textAlign: 'center' }}>STM/INV</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredData.length === 0 ? (
                                    <tr><td colSpan={100} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>ไม่พบข้อมูล{showRepCOnly ? ' ที่ติด C' : showIncompleteOnly ? ' ไม่สมบูรณ์' : 'ในช่วงวันที่เลือก'}</td></tr>
                                ) : (filteredData.map((item, index) => {
                                        const st = getStatus(item);
                                        const sendStatusLabel = getEffectiveSendStatusLabel(item);
                                        const sendStatusClass = getEffectiveSendStatusBadgeClass(item);
                                        const fdhStatusLabel = getFdhStatusLabel(item);
                                        const fdhStatusClass = getFdhStatusBadgeClass(item);
                                        const palliativeReview = activeFund === 'palliative' ? getPalliativeReview(item) : null;
                                        return (
                                            <tr
                                                key={item.vn}
                                                onClick={() => handleRowClick(item)}
                                                className="clickable-row"
                                                style={{
                                                    cursor: 'pointer',
                                                    background: palliativeReview
                                                        ? (palliativeReview.qualifiesForService ? 'rgba(34, 197, 94, 0.06)' : 'rgba(239, 68, 68, 0.08)')
                                                        : st.status !== 'สมบูรณ์' ? 'rgba(239, 68, 68, 0.04)' : '',
                                                    boxShadow: palliativeReview ? `inset 4px 0 0 ${palliativeReview.qualifiesForService ? '#16a34a' : '#dc2626'}` : undefined,
                                                }}
                                            >
                                                <td
                                                    style={{ textAlign: 'center', padding: '6px 4px' }}
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        aria-label={`เลือก VN ${item.vn}`}
                                                        checked={selectedVns.includes(String(item.vn || '')) && !isChangeRightExcluded(item)}
                                                        disabled={isChangeRightExcluded(item)}
                                                        onChange={() => toggleSelectVn(String(item.vn || ''))}
                                                    />
                                                </td>
                                                <td style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-muted)', padding: '6px 4px' }}>{index + 1}</td>
                                                <td style={{ padding: '6px 8px' }}>
                                                    <button type="button" className="row-open" style={{ fontWeight: 600, color: 'var(--primary)', fontSize: 11 }} aria-label={`ดูรายละเอียด VN ${item.vn}`}>{item.vn}</button>
                                                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>HN: {item.hn}</div>
                                                </td>
                                                <td style={{ padding: '6px 8px' }}>
                                                    <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.patientName}</div>
                                                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{item.cid}</div>
                                                </td>
                                                <td style={{ padding: '6px 8px' }}>
                                                    <div style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.pttypename}>
                                                        {item.pttypename}
                                                    </div>
                                                    <div style={{ fontSize: 10, color: 'var(--primary)', fontWeight: 600 }}>HIP: {item.hipdata_code || '-'}</div>
                                                </td>
                                                <td style={{ padding: '6px 8px' }}>
                                                    <div style={{ fontSize: 11 }}>{item.serviceDate}</div>
                                                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{item.vsttime}</div>
                                                </td>{activeFund === 'palliative' && (
                                                    <>
                                                        <td style={{ padding: '8px', verticalAlign: 'top' }}>
                                                            {(() => {
                                                                const review = getPalliativeReview(item);
                                                                return (
                                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, alignItems: 'flex-start' }}>
                                                                        {review.hasMorphine && (
                                                                            <span className="badge badge-info" style={{ fontSize: 11, background: '#e0e7ff', color: '#3730a3', borderColor: '#c7d2fe' }}>
                                                                                💊 {review.morphineNames || 'มียากลุ่มมอร์ฟีน'}
                                                                            </span>
                                                                        )}
                                                                        <span
                                                                            className={`badge ${review.qualifiesForService ? 'badge-success' : 'badge-danger'}`}
                                                                            style={{ fontSize: 12, padding: '6px 9px' }}
                                                                        >
                                                                            {review.qualifiesForService ? '✓ เข้าเกณฑ์ Palliative' : '✗ ไม่เข้าเกณฑ์ Palliative'}
                                                                        </span>
                                                                        <strong style={{ fontSize: 11, color: review.qualifiesForService ? '#166534' : '#991b1b' }}>
                                                                            {review.visitKindLabel}
                                                                        </strong>
                                                                        {!review.qualifiesForService && (
                                                                            <div style={{ fontSize: 10, lineHeight: 1.5, color: '#9a3412' }}>
                                                                                {review.reasons.map((reason) => <div key={reason}>• {reason}</div>)}
                                                                                {item.eligible_palliative_diag_codes
                                                                                    ? <div style={{ marginTop: 3, color: 'var(--text-muted)' }}>โรคหลักที่พบ: {item.eligible_palliative_diag_codes}</div>
                                                                                    : null}
                                                                            </div>
                                                                        )}
                                                                        {review.hasMorphine && !review.qualifiesForService && (review.hasPriorPalliative || item.z515_code || item.z718_code) && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn"
                                                                                style={{ padding: '5px 9px', fontSize: 11, background: '#4f46e5', color: 'white', borderColor: '#4338ca', fontWeight: 700 }}
                                                                                disabled={restoringPalliativeVn === String(item.vn) || isRestoringPalliative}
                                                                                onClick={(event) => {
                                                                                    event.stopPropagation();
                                                                                    void handleRestoreMorphineVisit(String(item.vn));
                                                                                }}
                                                                                title="เติมรหัสวินิจฉัย Palliative Care (Z51.5 / Z71.8) ให้กับ Visit นี้"
                                                                            >
                                                                                {restoringPalliativeVn === String(item.vn)
                                                                                    ? 'กำลังเติม...'
                                                                                    : (!item.z515_code && !item.z718_code)
                                                                                        ? '➕ เติม Z51.5 & Z71.8'
                                                                                        : !item.z718_code
                                                                                            ? '➕ เติม Z71.8 (ACP)'
                                                                                            : '➕ เติม Z51.5'}
                                                                            </button>
                                                                        )}
                                                                        {review.canMarkAsHomeVisit && !review.isMorphineDispensingOnly && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn"
                                                                                style={{ padding: '5px 9px', fontSize: 11, background: '#15803d', color: 'white', borderColor: '#166534', fontWeight: 700 }}
                                                                                disabled={markingPalliativeHomeVn === String(item.vn) || deletingPalliativeVn === String(item.vn)}
                                                                                onClick={(event) => void handleMarkPalliativeHomeVisit(item, event)}
                                                                                title="ใช้เมื่อมีหลักฐานเยี่ยมบ้านจริง: เปลี่ยน ovst.ovstist เป็น 14 และบันทึก audit"
                                                                            >
                                                                                {markingPalliativeHomeVn === String(item.vn) ? 'กำลังปรับ...' : '🏠 ยืนยันเป็น visit เยี่ยมบ้าน'}
                                                                            </button>
                                                                        )}
                                                                        {!review.hasMorphine && review.shouldReview && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn"
                                                                                style={{ padding: '5px 9px', fontSize: 11, background: '#dc2626', color: 'white', borderColor: '#b91c1c', fontWeight: 700 }}
                                                                                disabled={deletingPalliativeVn === String(item.vn) || markingPalliativeHomeVn === String(item.vn)}
                                                                                onClick={(event) => void handleDeletePalliativeItems(item, event)}
                                                                                title="ลบ Z51.5/Z71.8 และรายการ ADP 30001/Cons01/Eva001 ของ VN ที่ไม่เข้าเกณฑ์ พร้อมบันทึก audit"
                                                                            >
                                                                                {deletingPalliativeVn === String(item.vn) ? 'กำลังลบ...' : '🗑️ ลบรายการ Palliative'}
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })()}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx
                                                                ? <span className="badge badge-primary">{item.pdx}</span>
                                                                : <span className="badge badge-danger">✗ ไม่มี Diag หลัก</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.z515_code
                                                                ? <span className="badge badge-success">✓ มี Z515</span>
                                                                : <span className="badge badge-danger">✗ ขาด Z515</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.z718_code
                                                                ? <span className="badge badge-success">✓ มี Z718</span>
                                                                : <span className="badge badge-danger">✗ ขาด Z718</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
                                                                {item.has_30001 === 'Y' && <span className="badge badge-primary">30001</span>}
                                                                {item.has_cons01 === 'Y' && <span className="badge badge-primary">Cons01</span>}
                                                                {item.has_eva001 === 'Y' && <span className="badge badge-primary">Eva001</span>}
                                                                {(item.has_30001 !== 'Y' && item.has_cons01 !== 'Y' && item.has_eva001 !== 'Y') && (
                                                                    (() => {
                                                                        const rev = getPalliativeReview(item);
                                                                        return rev.isMorphineDispensingOnly ? (
                                                                            <span className="badge" style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }} title="เคสจ่ายยากลุ่มมอร์ฟีนสมบูรณ์โดยไม่ต้องลงรหัส ADP">
                                                                                ✓ ไม่ต้องลง ADP (มอร์ฟีน)
                                                                            </span>
                                                                        ) : (
                                                                            <span className="badge badge-danger">✗ ไม่มี ADP</span>
                                                                        );
                                                                    })()
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'telemedicine' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {String(item.ovstist_export_code ?? '').trim() === telmedExportCode
                                                                ? <span className="badge badge-success" title={item.ovstist_name}>{item.ovstist_export_code} (Tele)</span>
                                                                : <span className="badge" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }} title={item.ovstist_name}>
                                                                    {item.ovstist_export_code || '-'}
                                                                </span>}
                                                        </td>                                                        <td style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px' }}>
                                                            {(toFlag(item?.has_telmed) || String(item.ovstist_export_code ?? '').trim() === telmedExportCode)
                                                                ? <span className="badge badge-primary">TELMED</span>
                                                                : <span className="badge badge-danger">✗ ขาด TELMED</span>}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'change_right' && (
                                                    <>
                                                        <td style={{ textAlign: 'center', padding: '6px 6px' }}>
                                                            <div style={{ fontSize: 11, fontWeight: 600 }}>{item.begin_date || '-'}</div>
                                                            <div style={{ fontSize: 10, color: toFlag(item.within_immediate_window) ? '#047857' : '#b45309' }}>
                                                                {item.days_since_begin != null ? `ห่าง ${item.days_since_begin} วัน` : '-'}
                                                                {item.last_eligible_date ? ` (ใช้ได้ถึง ${item.last_eligible_date})` : ''}
                                                            </div>
                                                            {item.late_right_seen_at && (
                                                                <div style={{ fontSize: 10, color: '#b45309', fontWeight: 600 }}>
                                                                    เปิด visit {String(item.vsttime || '').slice(0, 5)} ก่อนเห็นสิทธิใหม่ {item.late_right_seen_at}
                                                                </div>
                                                            )}
                                                            {item.prior_unit_hospmain && (
                                                                <div style={{ fontSize: 10, color: item.eligibility_blocked ? '#b91c1c' : '#1d4ed8' }}>
                                                                    สิทธิเดิม: {item.prior_unit_hospmain}{item.prior_unit_hospsub ? ` / ${item.prior_unit_hospsub}` : ''}
                                                                    {item.prior_unit_source === 'right_check' ? ' (ผลตรวจสิทธิ)' : ' (visit ก่อนย้าย)'}
                                                                </div>
                                                            )}
                                                            <div style={{ fontSize: 10, color: toFlag(item.had_prev_other_hmain) ? '#1d4ed8' : 'var(--text-muted)' }}>
                                                                {item.prev_hospmain
                                                                    ? `รพ.เดิม: ${item.prev_hospmain}${item.prev_hipdata_code ? ` (${item.prev_hipdata_code})` : ''}`
                                                                    : 'ไม่พบประวัติ รพ.เดิม'}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                            <div>
                                                                {String(item.nhso_ucae_type_code || '').trim().toUpperCase() === 'C'
                                                                    ? <span className="badge badge-success">UCAE = C</span>
                                                                    : <span className="badge badge-danger">✗ ขาด C</span>}
                                                            </div>
                                                            <div style={{ fontSize: 10, marginTop: 4, color: String(item.hospmain || '') === String(item.hospital_code || '') ? '#047857' : '#b45309' }}>
                                                                HMAIN: {item.hospmain || '-'}
                                                            </div>
                                                            {Number(item.zero_price_walkin_count || 0) > 0 && (
                                                                <div style={{ marginTop: 3 }}>
                                                                    <span className="badge badge-warning" style={{ fontSize: 10 }}>⚠️ WALKIN ชน ({item.zero_price_walkin_count})</span>
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                            <div style={{ fontSize: 11 }}>
                                                                {item.auth_code
                                                                    ? <span className="badge badge-info" style={{ fontSize: 10 }}>{item.auth_code}</span>
                                                                    : <span className="badge badge-warning" style={{ fontSize: 10 }}>✗ ขาด EP</span>}
                                                            </div>
                                                            <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4 }}>
                                                                {Number(item.total_price || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })} ฿
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center', padding: '6px 4px' }} onClick={(e) => e.stopPropagation()}>
                                                            {(() => {
                                                                if (item.eligibility_blocked) {
                                                                    return toFlag(item.eligibility_review)
                                                                        ? <span className="badge badge-warning" style={{ fontSize: 10 }}>ต้องตรวจสิทธิเดิม</span>
                                                                        : <span className="badge badge-danger" style={{ fontSize: 10 }}>ไม่เข้าเงื่อนไข</span>;
                                                                }
                                                                const hasUcaeC = String(item.nhso_ucae_type_code || '').trim().toUpperCase() === 'C';
                                                                const zeroWalkin = Number(item.zero_price_walkin_count || 0);
                                                                const ownHmain = !item.hospital_code || String(item.hospmain || '') === String(item.hospital_code || '');
                                                                const withinWindow = item.within_immediate_window == null ? true : toFlag(item.within_immediate_window);
                                                                const canEdit = ownHmain && (zeroWalkin > 0 || (!hasUcaeC && withinWindow));
                                                                if (hasUcaeC && zeroWalkin === 0) {
                                                                    if (withinWindow && (toFlag(item.has_refer) || toFlag(item.has_er_ucae))) {
                                                                        return <span className="badge badge-warning" style={{ fontSize: 10 }}>⚠️ refer/ER ไม่ส่ง C</span>;
                                                                    }
                                                                    if (withinWindow && item.late_right_seen_at) {
                                                                        return <span className="badge badge-warning" style={{ fontSize: 10 }}>⚠️ เสี่ยงติด 936</span>;
                                                                    }
                                                                    return withinWindow
                                                                        ? <span className="badge badge-success" style={{ fontSize: 10 }}>✓ พร้อมส่ง API</span>
                                                                        : <span className="badge badge-danger" style={{ fontSize: 10 }}>⚠️ เสี่ยงติด 936</span>;
                                                                }
                                                                if (!canEdit) {
                                                                    return <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>-</span>;
                                                                }
                                                                return (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-primary"
                                                                        style={{ padding: '4px 9px', fontSize: 11, fontWeight: 700 }}
                                                                        disabled={changeRightCompletingVn === String(item.vn) || changeRightBulkCompleting}
                                                                        onClick={() => void handleChangeRightAutoCompleteOne(item)}
                                                                    >
                                                                        {changeRightCompletingVn === String(item.vn)
                                                                            ? '⏳...'
                                                                            : zeroWalkin > 0 && hasUcaeC
                                                                                ? '🧹 ลบ WALKIN'
                                                                                : '✅ ตรวจสิทธิแล้ว ตั้ง C'}
                                                                    </button>
                                                                );
                                                            })()}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'drugp' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item?.has_drugp)
                                                                ? <span className="badge badge-primary">DRUGP</span>
                                                                : <span className="badge badge-danger">✗ ขาด DRUGP</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {Number(item.drug_count ?? 0) > 0
                                                                ? <span className="badge badge-success">{Number(item.drug_count).toLocaleString()} รายการ</span>
                                                                : <span className="badge badge-danger">✗ ต้องมียา</span>}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'herb' && (
                                                    (() => {
                                                        const assessment = evaluateHerbalMedicationMatch(
                                                            [item?.diag_codes, item?.pdx, item?.main_diag, item?.diag_list, item?.diagnosis_list],
                                                            item?.herb_items,
                                                        );
                                                        const badgeClass = assessment.status === 'valid'
                                                            ? 'badge-success'
                                                            : assessment.status === 'invalid' ? 'badge-danger' : 'badge-warning';
                                                        const label = assessment.status === 'valid'
                                                            ? '✓ ยาตรงกับโรค'
                                                            : assessment.status === 'invalid' ? '✗ ยาไม่ตรงโรค' : '⚠ ต้องตรวจสอบ';
                                                        return <>
                                                            <td style={{ textAlign: 'center' }}>
                                                                <div style={{ display: 'flex', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                                                                    {assessment.diagnosisCodes.length > 0
                                                                        ? assessment.diagnosisCodes.map((code) => <span key={code} className="badge badge-primary">{code}</span>)
                                                                        : <span className="badge" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>-</span>}
                                                                </div>
                                                            </td>
                                                            <td className="herb-items-column" style={{ textAlign: 'left' }}>
                                                                <div className="herb-items-text" title={item.herb_items}>
                                                                    {item.herb_items || '-'}
                                                                </div>
                                                            </td>
                                                            <td className="herb-match-column" style={{ textAlign: 'center' }}>
                                                                <span className={`badge ${badgeClass}`}>{label}</span>
                                                                {assessment.matchedSymptoms.length > 0 && (
                                                                    <div style={{ marginTop: 5, fontSize: 11, color: 'var(--text-secondary)' }}>{assessment.matchedSymptoms.join(', ')}</div>
                                                                )}
                                                                {assessment.reasons.length > 0 && (
                                                                    <div style={{ marginTop: 4, fontSize: 11, color: assessment.status === 'invalid' ? 'var(--danger)' : '#b26a00', whiteSpace: 'normal' }}>
                                                                        {assessment.reasons.join(' · ')}
                                                                    </div>
                                                                )}
                                                                {assessment.medicineRecommendations.length > 0 && (
                                                                    <div className="herb-diagnosis-recommendations">
                                                                        <div className="herb-diagnosis-recommendations__title">
                                                                            รหัสที่สัมพันธ์กับยานี้ (ตรวจเวชระเบียนก่อนบันทึก)
                                                                        </div>
                                                                        {assessment.medicineRecommendations.map((recommendation) => (
                                                                            <div key={recommendation.medicine} className="herb-diagnosis-recommendation">
                                                                                <strong>{recommendation.medicine}</strong>
                                                                                <span>
                                                                                    {recommendation.indications.map((indication) => (
                                                                                        `${indication.symptom}: ${indication.diagnosisCodes.join(', ')}`
                                                                                    )).join(' หรือ ')}
                                                                                </span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </td>
                                                            <td style={{ textAlign: 'center' }}>
                                                                <button
                                                                    type="button"
                                                                    className="btn"
                                                                    style={{
                                                                        padding: '6px 10px',
                                                                        fontSize: 11,
                                                                        background: assessment.status === 'valid' ? '#e8f5e9' : '#2563eb',
                                                                        color: assessment.status === 'valid' ? '#166534' : 'white',
                                                                        borderColor: assessment.status === 'valid' ? '#86efac' : '#1d4ed8',
                                                                        fontWeight: 700,
                                                                    }}
                                                                    disabled={herbalCompletingVn === String(item.vn)}
                                                                    onClick={(event) => void handleHerbalDiagnosisCompletion(item, event)}
                                                                    title="ตรวจรหัสที่สัมพันธ์กับยา เลือก Diagnosis หลังตรวจเวชระเบียน แล้วเพิ่มเป็นโรครองโดยไม่แก้ข้อมูลเดิม"
                                                                >
                                                                    {herbalCompletingVn === String(item.vn)
                                                                        ? 'กำลังตรวจ...'
                                                                        : assessment.status === 'valid' ? '✓ ตรวจซ้ำ' : '✨ เติม Diagnosis'}
                                                                </button>
                                                            </td>
                                                            <td style={{ textAlign: 'right' }}>
                                                                {item.herb_total_price ? <strong style={{ color: 'var(--teal)' }}>{Number(item.herb_total_price).toLocaleString()} ฿</strong> : '0 ฿'}
                                                            </td>
                                                        </>;
                                                    })()
                                                )}
                                                {activeFund === 'knee' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <strong style={{ color: item.age_y >= 40 ? 'var(--success)' : 'var(--danger)' }}>{item.age_y}</strong>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                                                                <span className={`badge ${toFlag(item.has_knee_diag_m17) ? 'badge-success' : 'badge-danger'}`}>
                                                                    {toFlag(item.has_knee_diag_m17) ? '✓ M17' : '✗ M17'}
                                                                </span>
                                                                <span className={`badge ${toFlag(item.has_knee_diag_u5753) ? 'badge-success' : 'badge-danger'}`}>
                                                                    {toFlag(item.has_knee_diag_u5753) ? '✓ U57.53' : '✗ U57.53'}
                                                                </span>
                                                            </div>
                                                            {item.diag_code && <div style={{ marginTop: 3, fontSize: 9, color: 'var(--text-muted)' }}>{item.diag_code}</div>}
                                                        </td>
                                                        <td style={{ textAlign: 'left', padding: '6px 8px' }}>
                                                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                                                <span className={`badge ${toFlag(item.has_knee_massage_thigh) ? 'badge-success' : 'badge-danger'}`}>872-78-11</span>
                                                                <span className={`badge ${toFlag(item.has_knee_massage_knee) ? 'badge-success' : 'badge-danger'}`}>873-78-11</span>
                                                                <span className={`badge ${toFlag(item.has_knee_massage_lower_leg) ? 'badge-success' : 'badge-danger'}`}>874-78-11</span>
                                                                <span className={`badge ${toFlag(item.has_knee_poultice) ? 'badge-success' : 'badge-danger'}`}>873-78-35</span>
                                                            </div>
                                                            {item.oper_names && (
                                                                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.oper_names}>
                                                                    {item.oper_names}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span className={`badge ${Number(item.knee_poultice_14d_count || 0) <= 5 ? 'badge-success' : 'badge-danger'}`}>
                                                                {item.knee_poultice_14d_count || 0}/5
                                                            </span>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <button
                                                                type="button"
                                                                className={`btn btn-sm ${toFlag(item.knee_has_data_error) ? 'btn-danger' : toFlag(item.has_knee_oper) && toFlag(item.has_knee_diag) && Number(item.age_y || 0) >= 40 ? 'btn-success' : 'btn-primary'}`}
                                                                onClick={(event) => void handleKneeCompletion(item, event)}
                                                                disabled={kneeCompletingVn === String(item.vn)}
                                                                title={toFlag(item.knee_has_data_error) ? 'พบรายการพอกเข่าเก่าหรือซ้ำ: กดเพื่อตรวจ ลบเฉพาะข้อมูลเก่า และเติมชุดที่ถูกต้องใหม่' : 'ตรวจเงื่อนไขอีกครั้งจากฐาน HOSxP และเพิ่มเฉพาะรายการที่ยังไม่มี'}
                                                                style={{ whiteSpace: 'nowrap' }}
                                                            >
                                                                {kneeCompletingVn === String(item.vn)
                                                                    ? 'กำลังตรวจ...'
                                                                    : toFlag(item.knee_has_data_error)
                                                                        ? '⚠ พบข้อมูลผิดพลาด — ลบเก่า/เติมใหม่'
                                                                    : toFlag(item.has_knee_oper) && toFlag(item.has_knee_diag) && Number(item.age_y || 0) >= 40
                                                                        ? '✓ ตรวจซ้ำ'
                                                                        : 'ตรวจและเติม'}
                                                            </button>
                                                        </td>
                                                    </>
                                                )}
                                                {(activeFund === 'ttm_massage' || activeFund === 'ttm_compress' || activeFund === 'ttm_steam' || activeFund === 'ttm_postnatal') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.oper_codes ? (
                                                                <span className="badge badge-primary" style={{ fontFamily: 'monospace', fontSize: 11 }}>
                                                                    {item.oper_codes}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ขาดหัตถการ</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 220, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.oper_names}>
                                                                {item.oper_names || '-'}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item.has_ttm_diag) || toFlag(item.has_postnatal_diag) ? (
                                                                <span className="badge badge-success" title={item.diag_codes}>
                                                                    {item.diag_codes || '✓ ผ่าน'}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-warning" title={item.diag_codes || 'ไม่พบ ICD-10TM ที่กำหนด'}>
                                                                    {item.diag_codes ? `⚠ ${item.diag_codes}` : '✗ ขาด Diag'}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12 }}>
                                                                {item.provider_name ? (
                                                                    <>
                                                                        <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>
                                                                            {item.provider_name}
                                                                        </div>
                                                                        {item.provider_license_no ? (
                                                                            <span className="badge badge-light" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                                                                                เลข: {item.provider_license_no}
                                                                            </span>
                                                                        ) : (
                                                                            <span className="badge badge-danger" style={{ fontSize: 10 }}>✗ ขาดเลขใบประกอบ</span>
                                                                        )}
                                                                    </>
                                                                ) : (
                                                                    <span style={{ color: 'var(--text-secondary)' }}>-</span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.service_duration_min ? (
                                                                <span style={{ fontSize: 12, fontWeight: 500 }}>
                                                                    {item.service_duration_min} น.
                                                                </span>
                                                            ) : item.service_start_time ? (
                                                                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                                                    {item.service_start_time}-{item.service_finish_time || ''}
                                                                </span>
                                                            ) : (
                                                                <span style={{ color: 'var(--text-secondary)' }}>-</span>
                                                            )}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'fecal_fit_test' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.age !== undefined && item.age !== null ? (
                                                                <span className={`badge ${Number(item.age) >= 50 && Number(item.age) <= 70 ? 'badge-success' : 'badge-warning'}`}>
                                                                    {item.age} ปี
                                                                </span>
                                                            ) : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.fit_test_result ? (
                                                                <span className="badge badge-info" style={{ maxWidth: 180, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }} title={item.fit_test_result}>
                                                                    {item.fit_test_result}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ไม่พบผลแล็ป</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 240, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.fit_service_names}>
                                                                {item.fit_service_names || '-'}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'ncd_screening' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.age !== undefined && item.age !== null ? (
                                                                <span className={`badge ${Number(item.age) >= 35 ? 'badge-success' : 'badge-warning'}`}>
                                                                    {item.age} ปี
                                                                </span>
                                                            ) : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.bps && item.bpd ? (
                                                                <span style={{ fontSize: 12, fontWeight: 600 }}>
                                                                    {item.bps}/{item.bpd}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ขาด BP</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.bmi ? (
                                                                <span style={{ fontSize: 12 }}>
                                                                    {Number(item.bmi).toFixed(1)}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ขาด BMI</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.fbs ? (
                                                                <span className="badge badge-primary" style={{ fontSize: 11 }}>
                                                                    {item.fbs} mg/dL
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-warning">ยังไม่ตรวจ</span>
                                                            )}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'dspm_screening' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span style={{ fontSize: 12 }}>
                                                                {item.age_months !== undefined && item.age_months !== null
                                                                    ? `${Math.floor(Number(item.age_months) / 12)} ปี ${Number(item.age_months) % 12} ด.`
                                                                    : `${item.age || 0} ปี`}
                                                            </span>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.dspm_code ? (
                                                                <span className="badge badge-primary" style={{ fontFamily: 'monospace' }}>
                                                                    {item.dspm_code}
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ขาดรหัส 1B26x</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 240, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.dspm_desc}>
                                                                {item.dspm_desc || '-'}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {(activeFund === 'retinopathy_screening' || activeFund === 'foot_screening') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item.has_dm_diag) ? (
                                                                <span className="badge badge-success" title={item.diag_codes}>
                                                                    ✓ DM ({item.pdx || 'มี Diag'})
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-danger" title={item.diag_codes || 'ไม่พบรหัสกลุ่ม E10-E14'}>
                                                                    ✗ ขาด Diag เบาหวาน
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 260, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.retinopathy_service_names || item.foot_service_names}>
                                                                {activeFund === 'retinopathy_screening'
                                                                    ? (item.retinopathy_service_names || <span className="badge badge-danger">✗ ขาดรหัส 1B0120</span>)
                                                                    : (item.foot_service_names || <span className="badge badge-danger">✗ ไม่พบบันทึกการตรวจเท้า</span>)}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'instrument' && (
                                                    <>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 200, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.instrument_items}>
                                                                {item.instrument_items || '-'}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
                                                                {item.has_oa === 'Y' && <span className="badge badge-warning">ผ่าข้อเข่า (OA)</span>}
                                                                {item.has_dm === 'Y' && <span className="badge badge-primary">อุปกรณ์ DM</span>}
                                                                {item.has_oa !== 'Y' && item.has_dm !== 'Y' && <span className="badge" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>ทั่วไป</span>}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {item.instrument_price ? <strong style={{ color: 'var(--teal)' }}>{Number(item.instrument_price).toLocaleString()} ฿</strong> : '0 ฿'}
                                                            {Number(item.instrument_2569_audit?.excessAmount || 0) > 0 && (
                                                                <div style={{ fontSize: 11, color: '#b26a00', marginTop: 2 }}>
                                                                    เบิกได้ ~{Number(item.instrument_2569_audit.eligibleAmount || 0).toLocaleString()}฿ (เกิน {Number(item.instrument_2569_audit.excessAmount).toLocaleString()}฿)
                                                                </div>
                                                            )}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'preg_test' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(toFlag(item?.has_preg_lab) || item.preg_lab_name || item.preg_result)
                                                                ? <span className="badge badge-primary" style={{ maxWidth: 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }} title={item.preg_lab_name || 'Lab UPT/31101'}>{item.preg_lab_name || 'มี 31101'}</span>
                                                                : <span className="badge badge-danger">✗ ขาด 31101</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(toFlag(item?.has_preg_item) || toFlag(item?.has_upt) || item.preg_item_name)
                                                                ? <span className="badge badge-primary" style={{ maxWidth: 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }} title={item.preg_item_name || 'ADP 30014'}>{item.preg_item_name || 'มี 30014'}</span>
                                                                : <span className="badge badge-danger">✗ ขาด 30014</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.preg_result
                                                                ? <strong style={{ color: 'var(--teal)' }}>{item.preg_result}</strong>
                                                                : (toFlag(item?.has_preg_lab) ? <span className="badge badge-success">พบผลแล็ป</span> : <span className="badge badge-warning">ไม่พบผลแล็ป</span>)}
                                                        </td>
                                                    </>
                                                )}
                                                {(activeFund === 'anc' || activeFund === 'anc_ultrasound') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.anc_diags ? <span className="badge badge-primary">{item.anc_diags}</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.anc_adp_codes ? <span className="badge badge-primary">{item.anc_adp_codes}</span> : <span className="badge badge-danger">✗ ขาด ADP Code</span>}
                                                        </td>
                                                        {activeFund === 'anc_ultrasound' && (
                                                            <td style={{ textAlign: 'center' }}>
                                                                {(toFlag(item?.has_anc_us) || hasAnyCodeValue(item?.anc_adp_codes, ['30010']))
                                                                    ? <span className="badge badge-success">✓ มี 30010 (ANC Ultrasound)</span>
                                                                    : <span className="badge badge-danger">✗ ขาด ADP 30010</span>}
                                                            </td>
                                                        )}
                                                    </>
                                                )}
                                                {(activeFund === 'anc_dental_exam' || activeFund === 'anc_dental_clean') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.anc_diags
                                                                ? <span className="badge badge-primary">{item.anc_diags}</span>
                                                                : <span className="badge badge-danger">✗ ขาด Z34/Z35</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {activeFund === 'anc_dental_exam'
                                                                ? (toFlag(item.has_anc_dental_exam)
                                                                    ? <span className="badge badge-primary" title={item.adp_names || 'ADP 30008'}>30008</span>
                                                                    : <span className="badge badge-danger">✗ ขาด 30008</span>)
                                                                : (toFlag(item.has_anc_dental_clean)
                                                                    ? <span className="badge badge-primary" title={item.adp_names || 'ADP 30009'}>30009</span>
                                                                    : <span className="badge badge-danger">✗ ขาด 30009</span>)}
                                                        </td>
                                                        <td className="dental-procedure-column" style={{ textAlign: 'left', padding: '8px' }}>
                                                            {item.dental_procedure_names ? (
                                                                <div className="dental-procedure-list" title={item.dental_procedure_names}>
                                                                    {parseDentalProcedureDisplay(item.dental_procedure_names).map((procedure, procedureIndex) => {
                                                                        const icd9 = getDentalIcd9ForProcedure(item.dental_procedure_pairs, procedure.code);
                                                                        const requiredIcd9 = activeFund === 'anc_dental_exam' ? ANC_DENTAL_EXAM_ICD9 : ANC_DENTAL_CLEAN_ICD9;
                                                                        const allowedCodes = activeFund === 'anc_dental_exam' ? ANC_DENTAL_EXAM_PROCEDURE_CODES : ANC_DENTAL_CLEAN_PROCEDURE_CODES;
                                                                        const isRequiredProcedure = hasAnyCodeValue(procedure.code, allowedCodes);
                                                                        const pairMatches = isRequiredProcedure && icd9 === requiredIcd9;
                                                                        return (
                                                                            <span
                                                                                className="dental-procedure-chip"
                                                                                key={`${procedure.code}-${procedure.name}-${procedureIndex}`}
                                                                                title={`${procedure.code}${procedure.name ? ` ${procedure.name}` : ''} • ICD-9 ${icd9 || 'ไม่ระบุ'}${isRequiredProcedure ? (pairMatches ? ' ตรงเงื่อนไข' : ' ยังไม่ตรงเงื่อนไข') : ' เป็นหัตถการประกอบ ไม่ใช่รหัสที่ใช้ตัดสินรายการนี้'}`}
                                                                            >
                                                                                {procedure.code && <strong>{procedure.code}</strong>}
                                                                                {procedure.name && <span>{procedure.name}</span>}
                                                                                {procedure.code && (
                                                                                    <small style={{ color: pairMatches ? '#15803d' : isRequiredProcedure ? '#b91c1c' : 'var(--text-secondary)', fontWeight: 700 }}>
                                                                                        {pairMatches
                                                                                            ? `ICD-9 ${icd9} ✓`
                                                                                            : isRequiredProcedure
                                                                                                ? `ต้องมี ICD-9 ${requiredIcd9}`
                                                                                                : `ICD-9 ${icd9 || '-'} · รายการประกอบ`}
                                                                                    </small>
                                                                                )}
                                                                            </span>
                                                                        );
                                                                    })}
                                                                </div>
                                                            ) : (
                                                                <span className="badge badge-danger">✗ ไม่พบหัตถการใน dtmain</span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item.has_dental_care_record)
                                                                ? <span className="badge badge-success">✓ มีบันทึก</span>
                                                                : <span className="badge badge-warning">ไม่พบบันทึก</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <button
                                                                type="button"
                                                                className={`btn btn-sm ${getStatus(item).status === 'สมบูรณ์' ? 'btn-success' : 'btn-primary'}`}
                                                                onClick={(event) => void handleAncDentalCompletion(item, event)}
                                                                disabled={ancDentalCompletingVn === String(item.vn)}
                                                                title="ตรวจข้อมูลจาก HOSxP แล้วเติม ADP หรือ ICD-9 เฉพาะรายการที่มีหลักฐานบริการอยู่แล้ว"
                                                                style={{ whiteSpace: 'nowrap' }}
                                                            >
                                                                {ancDentalCompletingVn === String(item.vn)
                                                                    ? 'กำลังตรวจ...'
                                                                    : getStatus(item).status === 'สมบูรณ์'
                                                                        ? '✓ ตรวจซ้ำ'
                                                                        : '✨ เติมอัตโนมัติ'}
                                                            </button>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'cacervix' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.ca_diags ? <span className="badge badge-primary">{item.ca_diags}</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'left' }}>
                                                            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                                                                {item.ca_adp_codes ? <span className="badge badge-primary">{item.ca_adp_codes}</span> : <span className="badge badge-danger">✗ ขาด ADP Code</span>}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'fp' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.fp_diags ? <span className="badge badge-primary" style={{ maxWidth: 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }} title={item.fp_diags}>{item.fp_diags}</span> : <span className="badge badge-danger">✗ ขาด Z30</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ fontSize: 11 }}>
                                                                {String(item.fp_diags || '').replace(/\./g, '').toUpperCase().includes('Z308') && (
                                                                    <>
                                                                        <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 4 }}>Z308</div>
                                                                        {hasAnyCodeValue(item.fp_adp_codes, ['FP002_1']) && hasAnyCodeValue(item.fp_icd9_codes, ['9923']) && <span className="badge badge-success" style={{ marginRight: 4 }}>FP002_1 (9923)</span>}
                                                                        {hasAnyCodeValue(item.fp_adp_codes, ['FP002_2']) && hasAnyCodeValue(item.fp_icd9_codes, ['8605']) && <span className="badge badge-success">FP002_2 (8605)</span>}
                                                                        {hasAnyCodeValue(item.fp_adp_codes, ['FP002_1']) && !hasAnyCodeValue(item.fp_icd9_codes, ['9923']) && <span className="badge badge-danger" style={{ marginRight: 4 }}>✗ ขาด ICD-9 9923</span>}
                                                                        {hasAnyCodeValue(item.fp_adp_codes, ['FP002_2']) && !hasAnyCodeValue(item.fp_icd9_codes, ['8605']) && <span className="badge badge-danger">✗ ขาด ICD-9 8605</span>}
                                                                        {!hasAnyCodeValue(item.fp_adp_codes, ['FP002_1', 'FP002_2']) && <span className="badge badge-danger">✗ ขาด ADP FP002_1/FP002_2</span>}
                                                                    </>
                                                                )}
                                                                {item.fp_adp_codes && <span className="badge badge-primary">{item.fp_adp_codes}</span>}
                                                                {!item.fp_adp_codes && !String(item.fp_diags || '').replace(/\./g, '').toUpperCase().includes('Z308') && <span className="badge badge-danger">✗ ขาดรหัส FP</span>}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'postnatal_care' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(item.pp_diags || toFlag(item?.has_pp_diag)) ? <span className="badge badge-primary">{item.pp_diags || 'Z390/Z391/Z392'}</span> : <span className="badge badge-danger">✗ ขาด Z390/Z391/Z392</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(hasAnyCodeValue(item?.pp_adp_codes, ['30015']) || toFlag(item?.has_post_care)) ? <span className="badge badge-primary">{item.pp_adp_codes || '30015'}</span> : <span className="badge badge-danger">✗ ขาด 30015</span>}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'er_emergency' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.project_code === 'OP AE' ? <span className="badge badge-primary">OP AE</span> : <span className="badge badge-danger">✗ ไม่ใช่</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'chemo' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_chemo_diag ? <span className="badge badge-primary">Z511/Z512</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                    </td>
                                                )}
                                                {(activeFund === 'hepc' || activeFund === 'hepb') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item.birth_before_2535)
                                                                ? <span className="badge badge-success">{item.birthday || 'ก่อน 2535'}</span>
                                                                : <span className="badge badge-danger">✗ อายุไม่เข้าเกณฑ์</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {toFlag(item.has_z115_diag)
                                                                ? <span className="badge badge-primary">Z11.5</span>
                                                                : <span className="badge badge-danger">✗ ขาด Dx</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'left', padding: '6px 8px' }}>
                                                            {(() => {
                                                                const labName = activeFund === 'hepc'
                                                                    ? (item.hepc_lab_names || item.hepc_service_names)
                                                                    : (item.hepb_lab_names || item.hepb_service_names);
                                                                const labResult = activeFund === 'hepc' ? item.hepc_results : item.hepb_results;
                                                                return (
                                                                    <>
                                                                        <div style={{ fontWeight: 700, fontSize: 11, color: labName ? 'var(--primary)' : 'var(--danger)' }}>
                                                                            {labName || `✗ ขาด ${activeFund === 'hepc' ? 'Anti-HCV' : 'HBsAg'}`}
                                                                        </div>
                                                                        {labResult && (
                                                                            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>
                                                                                ผล: {labResult}
                                                                            </div>
                                                                        )}
                                                                    </>
                                                                );
                                                            })()}
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'rehab' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_rehab_diag ? <span className="badge badge-primary">Z50.x</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'crrt' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_crrt_diag ? <span className="badge badge-primary">Z49.x</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'robot' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_robot_item ? <span className="badge badge-primary">มีการผ่าตัด</span> : <span className="badge badge-danger">✗ ไม่มี</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'proton' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_proton_diag ? <span className="badge badge-primary">Z51.0</span> : <span className="badge badge-danger">✗ ขาด Diag</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'cxr' && (
                                                    <td style={{ textAlign: 'center' }}>
                                                        {item.has_cxr_item ? <span className="badge badge-primary">Chest X-Ray</span> : <span className="badge badge-danger">✗ ไม่มี</span>}
                                                    </td>
                                                )}
                                                {activeFund === 'fpg_screening' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <strong>{item.age}</strong>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx ? <span className="badge badge-primary">{item.pdx}</span> : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                                                <span className="badge badge-success">{item.authencode || '-'}</span>
                                                                {isFpgAutoCompletable(item) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm btn-success"
                                                                        style={{ fontSize: 11, padding: '2px 8px', fontWeight: 700 }}
                                                                        disabled={fpgBulkCompleting || fpgCompletingVn === item.vn}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            void handleFpgAutoCompleteOne(item);
                                                                        }}
                                                                        title="เติม Z131 และ/หรือ ADP 12003 ที่ขาดอัตโนมัติลง HOSxP"
                                                                    >
                                                                        {fpgCompletingVn === item.vn ? '⏳ กำลังเติม...' : '⚡ เติม Auto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'cholesterol_screening' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <strong>{item.age}</strong>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx ? <span className="badge badge-primary">{item.pdx}</span> : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span className="badge badge-success">{item.authencode || '-'}</span>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'anemia_screening' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(() => {
                                                                const anemiaAgeBand = String(item.anemia_age_band ?? '').trim();
                                                                const isAnemiaAgeBand = ['13-24 ปี', '6-12 เดือน', '3-6 ปี'].includes(anemiaAgeBand);
                                                                const ageText = item.age_month != null
                                                                    ? `${item.age} ปี (${item.age_month} เดือน)`
                                                                    : String(item.age ?? '-');
                                                                const ageHint = anemiaAgeBand || (
                                                                    Number(item.age_y ?? item.age ?? -1) >= 13 && Number(item.age_y ?? item.age ?? -1) <= 24
                                                                        ? '13-24 ปี'
                                                                        : Number(item.age_month ?? -1) >= 6 && Number(item.age_month ?? -1) <= 12
                                                                            ? '6-12 เดือน'
                                                                            : Number(item.age_y ?? item.age ?? -1) >= 3 && Number(item.age_y ?? item.age ?? -1) <= 6
                                                                                ? '3-6 ปี'
                                                                                : ''
                                                                );
                                                                return (
                                                                    <strong style={{ color: isAnemiaAgeBand ? 'var(--success)' : 'var(--danger)' }}>
                                                                        {ageHint ? `${ageText} • ${ageHint}` : ageText}
                                                                    </strong>
                                                                );
                                                            })()}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx ? <span className="badge badge-primary">{item.pdx}</span> : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                                                <span className="badge badge-success">{item.authencode || '-'}</span>
                                                                {isPpfsAutoCompletable('anemia_screening', item) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm btn-success"
                                                                        style={{ fontSize: 11, padding: '2px 8px', fontWeight: 700 }}
                                                                        disabled={ppfsBulkCompleting || ppfsCompletingVn === item.vn}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            void handlePpfsAutoCompleteOne(item);
                                                                        }}
                                                                        title="เติม Diagnosis (หญิง 13-24 ปี: Z138 / เด็ก: Z130) และ/หรือ ADP 13001 ที่ขาดอัตโนมัติลง HOSxP"
                                                                    >
                                                                        {ppfsCompletingVn === item.vn ? '⏳ กำลังเติม...' : '⚡ เติม Auto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {activeFund === 'syphilis_screening_male' && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span className={`badge ${String(item.sex ?? '').trim() === '1' ? 'badge-success' : 'badge-danger'}`}>
                                                                {String(item.sex ?? '').trim() === '1' ? 'ชาย' : String(item.sex ?? '').trim() === '2' ? 'หญิง' : '-'}
                                                            </span>
                                                        </td>
                                                        <td style={{ textAlign: 'left', padding: '6px 8px' }}>
                                                            <div style={{ fontWeight: 700, fontSize: 11, color: 'var(--primary)' }}>
                                                                {item.syphilis_lab_names || item.syphilis_service_names || '-'}
                                                            </div>
                                                            {item.syphilis_results && (
                                                                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>
                                                                    ผล: {item.syphilis_results}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                                                <span className="badge badge-success">{item.authencode || '-'}</span>
                                                                {isPpfsAutoCompletable('syphilis_screening_male', item) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm btn-success"
                                                                        style={{ fontSize: 11, padding: '2px 8px', fontWeight: 700 }}
                                                                        disabled={ppfsBulkCompleting || ppfsCompletingVn === item.vn}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            void handlePpfsAutoCompleteOne(item);
                                                                        }}
                                                                        title="เติม ADP 36003 หรือ 36006 ที่ขาดอัตโนมัติลง HOSxP"
                                                                    >
                                                                        {ppfsCompletingVn === item.vn ? '⏳ กำลังเติม...' : '⚡ เติม Auto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {['mental_health_counselling', 'gender_affirming_hormone', 'latent_tb_screening', 'osteoporosis_screening', 'autism_tdas_screening'].includes(activeFund) && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                                                                <span className={`badge ${toFlag(item.age_eligible) ? 'badge-success' : 'badge-danger'}`}>
                                                                    {activeFund === 'autism_tdas_screening' && item.age_month != null
                                                                        ? `${item.age_month} เดือน`
                                                                        : activeFund === 'osteoporosis_screening'
                                                                            ? `${item.age ?? '-'} ปี`
                                                                            : toFlag(item.age_eligible) ? 'อายุเข้าเกณฑ์' : 'อายุไม่เข้า'}
                                                                </span>
                                                                {activeFund === 'osteoporosis_screening' && (
                                                                    <span className={`badge ${String(item.sex ?? '').trim() === '2' ? 'badge-success' : 'badge-danger'}`}>
                                                                        {String(item.sex ?? '').trim() === '2' ? 'หญิง' : 'ไม่ใช่หญิง'}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {(toFlag(item.has_specific_diag) || item.specific_diags)
                                                                ? <span className="badge badge-primary">{item.specific_diags || item.pdx || 'มี Dx'}</span>
                                                                : <span className="badge badge-muted">-</span>}
                                                        </td>
                                                        <td style={{ textAlign: 'left', padding: '6px 8px' }}>
                                                            <div style={{ fontWeight: 700, fontSize: 11, color: toFlag(item.has_specific_evidence) ? 'var(--primary)' : 'var(--danger)' }}>
                                                                {item.specific_lab_names || item.specific_service_names || `✗ ขาด ${item.specific_evidence_label || 'หลักฐานบริการ/Lab'}`}
                                                            </div>
                                                            {item.specific_results && (
                                                                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>
                                                                    ผล: {item.specific_results}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span className="badge badge-info">{item.specific_channel_note || funds.find(f => f.id === activeFund)?.claimChannel || '-'}</span>
                                                        </td>
                                                    </>
                                                )}
                                                {(activeFund === 'iron_supplement' || activeFund === 'ferrokid_child') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <strong style={{
                                                                color: activeFund === 'ferrokid_child'
                                                                    ? (Number(item.age_month ?? -1) >= 6 && Number(item.age_month ?? -1) <= 12 ? 'var(--success)' : 'var(--danger)')
                                                                    : (item.age >= 13 && item.age <= 45 ? 'var(--success)' : 'var(--danger)')
                                                            }}>
                                                                {activeFund === 'ferrokid_child' && item.age_month != null
                                                                    ? `${item.age} ปี (${item.age_month} เดือน)`
                                                                    : item.age}
                                                            </strong>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx ? <span className="badge badge-primary">{item.pdx}</span> : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                                                <span className="badge badge-success">{item.authencode || '-'}</span>
                                                                {isPpfsAutoCompletable(activeFund, item) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm btn-success"
                                                                        style={{ fontSize: 11, padding: '2px 8px', fontWeight: 700 }}
                                                                        disabled={ppfsBulkCompleting || ppfsCompletingVn === item.vn}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            void handlePpfsAutoCompleteOne(item);
                                                                        }}
                                                                        title={`เติมข้อมูล ${PPFS_AUTO_CONFIG[activeFund].actionLabel} ที่ขาดอัตโนมัติลง HOSxP`}
                                                                    >
                                                                        {ppfsCompletingVn === item.vn ? '⏳ กำลังเติม...' : '⚡ เติม Auto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                                {(activeFund?.startsWith('anc_') || 
                                                  activeFund?.startsWith('postnatal_') || 
                                                  activeFund === 'preg_test' || 
                                                  activeFund === 'fluoride' || 
                                                  activeFund === 'contraceptive_pill' || 
                                                  activeFund === 'condom') && (
                                                    <>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <strong>{item.age}</strong>
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {item.pdx ? <span className="badge badge-primary">{item.pdx}</span> : '-'}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <span className="badge badge-success">{item.authencode || '-'}</span>
                                                        </td>
                                                    </>
                                                )}
                                                <td style={{ padding: '6px 8px' }}>
                                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                                                        {st.subfunds && st.subfunds.length > 0 ? (
                                                            st.subfunds.map((subfund, idx) => {
                                                                const colors = getSubfundColor(subfund);
                                                                return (
                                                                    <span
                                                                        key={idx}
                                                                        className="badge"
                                                                        style={{
                                                                            fontSize: '10px',
                                                                            padding: '4px 8px',
                                                                            whiteSpace: 'nowrap',
                                                                            background: colors.bg,
                                                                            color: 'white',
                                                                            fontWeight: '600',
                                                                            boxShadow: `0 2px 4px ${colors.shadow}`,
                                                                            borderRadius: '12px',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                        }}
                                                                    >
                                                                        {subfund}
                                                                    </span>
                                                                );
                                                            })
                                                        ) : (
                                                            <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontStyle: 'italic', opacity: 0.6 }}>-</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <span
                                                        className={`badge ${st.class}`}
                                                        style={{ fontSize: 11 }}
                                                        title={[
                                                            ...(st.missingConditions || []),
                                                            ...(st.manualEvidenceConditions || []).map((text: string) => `ตรวจเอกสาร: ${text}`),
                                                        ].join('\n')}
                                                    >
                                                        {st.icon} {isChangeRightExcluded(item) ? 'ไม่เข้าเงื่อนไข' : st.status}
                                                    </span>
                                                    {isChangeRightExcluded(item) && (
                                                        <div style={{ marginTop: 4, fontSize: 10, lineHeight: 1.4, color: '#b91c1c', whiteSpace: 'normal', textAlign: 'left' }}>
                                                            {String(item.eligibility_reason || '').replace('ไม่เข้าเงื่อนไขย้ายสิทธิทันที: ', '')}
                                                        </div>
                                                    )}
                                                    {st.manualEvidenceConditions?.length > 0 && (
                                                        <div style={{ marginTop: 4, fontSize: 9, color: 'var(--text-muted)' }}>
                                                            📎 มีหลักฐานเอกสารต้องตรวจ
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <span className={`badge ${sendStatusClass}`} style={{ fontSize: 10 }}>{sendStatusLabel}</span>
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <span className={`badge ${fdhStatusClass}`} style={{ fontSize: 10 }}>{fdhStatusLabel}</span>
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    {item.fdh_claim_status_message
                                                        ? <span className="badge badge-info" style={{ fontSize: 10 }}>{item.fdh_claim_status_message}</span>
                                                        : <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>-</span>}
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <span className={`badge ${item.has_fdh_import ? 'badge-success' : 'badge-warning'}`} style={{ fontSize: 10 }} title={item.fdh_import_claim_code || ''}>
                                                        {getImportedFdhLabel(item)}
                                                    </span>
                                                    {getFdhFailureGuidance(item, st) && (
                                                        <div className="fdh-failure-guidance" title={getFdhFailureGuidance(item, st)}>
                                                            {getFdhFailureGuidance(item, st)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <button
                                                        type="button"
                                                        className={`badge repstm-visit-trigger ${item.has_rep_import ? ((hasRepCError(item) || hasRepDenyError(item)) ? 'badge-danger' : 'badge-success') : 'badge-warning'}`}
                                                        style={{ fontSize: 10 }}
                                                        title={item.has_rep_import ? `คลิกดู REP ${item.rep_no || ''}` : 'ยังไม่มีข้อมูล REP'}
                                                        disabled={!item.has_rep_import}
                                                        onClick={() => setRepstmVisit(item)}
                                                    >
                                                        {getRepImportLabel(item)}
                                                    </button>
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                                                    <button
                                                        type="button"
                                                        className={`badge repstm-visit-trigger ${Number(item.inv_net_amount ?? 0) > 0 ? 'badge-success' : item.has_stm_import ? (Number(item.stm_paid_amount ?? 0) === 0 ? 'badge-danger' : 'badge-success') : item.has_inv_import ? 'badge-info' : 'badge-warning'}`}
                                                        style={{ fontSize: 10 }}
                                                        title={(item.has_stm_import || item.has_inv_import) ? 'คลิกดู STM/INV ของ visit นี้' : 'ยังไม่มีข้อมูล STM/INV'}
                                                        disabled={!item.has_stm_import && !item.has_inv_import}
                                                        onClick={() => setRepstmVisit(item)}
                                                    >
                                                        {getStatementImportLabel(item)}
                                                    </button>
                                                    {item.has_stm_import && item.stm_paid_amount != null && (
                                                        <div style={{ fontSize: 10, marginTop: 3 }}>{Number(item.stm_paid_amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })}</div>
                                                    )}
                                                    {Number(item.inv_net_amount ?? 0) > 0 && (
                                                        <div style={{ fontSize: 10, marginTop: 3, color: '#047857', fontWeight: 700 }}>สุทธิ {Number(item.inv_net_amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })}</div>
                                                    )}
                                                </td></tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
                        )}
                    </div>
                </div>
            </div>

            {selectedRecord && (
                <DetailModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />
            )}
            {repstmVisit && (
                <RepStmVisitModal
                    visit={{ vn: repstmVisit.vn, an: repstmVisit.an, hn: repstmVisit.hn, patientName: repstmVisit.patientName }}
                    onClose={() => setRepstmVisit(null)}
                />
            )}

            {showPalliativeRestoreModal && (
                <div className="modal-backdrop" style={{
                    position: 'fixed',
                    top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0, 0, 0, 0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1050,
                    padding: '20px'
                }}>
                    <div className="modal-dialog" style={{
                        background: 'white',
                        borderRadius: '12px',
                        width: '100%',
                        maxWidth: '900px',
                        maxHeight: '90vh',
                        display: 'flex',
                        flexDirection: 'column',
                        boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
                        overflow: 'hidden'
                    }}>
                        <div style={{
                            padding: '16px 20px',
                            borderBottom: '1px solid var(--border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            background: '#f8fafc'
                        }}>
                            <div>
                                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#1e293b' }}>
                                    🕊️💊 รายการผู้ป่วยได้รับยากลุ่มมอร์ฟีนที่สามารถกู้คืนรหัส Diag ได้
                                </h3>
                                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
                                    ผู้ป่วยที่ได้รับยากลุ่มมอร์ฟีนเพียงมีรหัส Z51.5 / Z71.8 ก็ถือว่าสมบูรณ์สำหรับเบิกยาประคับประคอง (ไม่ต้องมี Cons01/Eva01)
                                </p>
                            </div>
                            <button
                                type="button"
                                className="btn"
                                style={{ padding: '6px 12px', fontSize: '14px' }}
                                onClick={() => setShowPalliativeRestoreModal(false)}
                            >
                                ✕ ปิด
                            </button>
                        </div>
                        <div style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>
                            {palliativeRestorableVisits.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
                                    ไม่พบรายการที่เข้าเงื่อนไขกู้คืน
                                </div>
                            ) : (
                                <table className="table" style={{ width: '100%', fontSize: '12px' }}>
                                    <thead>
                                        <tr style={{ background: '#f1f5f9' }}>
                                            <th style={{ padding: '8px' }}>วันที่</th>
                                            <th style={{ padding: '8px' }}>VN</th>
                                            <th style={{ padding: '8px' }}>HN / ผู้ป่วย</th>
                                            <th style={{ padding: '8px' }}>ยากลุ่มมอร์ฟีนที่ได้รับ</th>
                                            <th style={{ padding: '8px' }}>สถานะเดิม</th>
                                            <th style={{ padding: '8px', textAlign: 'center' }}>จัดการ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {palliativeRestorableVisits.map((item) => (
                                            <tr key={item.vn}>
                                                <td style={{ padding: '8px' }}>{item.serviceDate}</td>
                                                <td style={{ padding: '8px', fontFamily: 'monospace', fontWeight: 600 }}>{item.vn}</td>
                                                <td style={{ padding: '8px' }}>
                                                    <div><strong>{item.patientName}</strong></div>
                                                    <div style={{ fontSize: '11px', color: '#64748b' }}>HN: {item.hn}</div>
                                                </td>
                                                <td style={{ padding: '8px' }}>
                                                    <span className="badge badge-primary" style={{ whiteSpace: 'normal', textAlign: 'left' }}>
                                                        {item.morphine_names}
                                                    </span>
                                                </td>
                                                <td style={{ padding: '8px', fontSize: '11px' }}>
                                                    {item.has_audit_backup ? (
                                                        <span style={{ color: '#dc2626' }}>
                                                            ⚠️ เคยถูกลบ Diag ({item.deleted_diagnoses.map((d: any) => d.icd10).join(', ')})
                                                            {item.deleted_by_username ? ` โดย ${item.deleted_by_username}` : ''}
                                                        </span>
                                                    ) : item.prior_palliative_date ? (
                                                        <span style={{ color: '#4338ca', fontWeight: 600 }}>
                                                            🕊️ มีประวัติเดิมเมื่อ {item.prior_palliative_date}
                                                            {(!item.has_z515 && !item.has_z718) ? ' (ลืมลง Diag Z51.5 & Z71.8)' : !item.has_z718 ? ' (ขาด Diag Z71.8)' : ' (ขาด Diag Z51.5)'}
                                                        </span>
                                                    ) : (
                                                        <span style={{ color: '#ea580c' }}>
                                                            {(!item.has_z515 && !item.has_z718) ? 'ยังไม่ได้ลงรหัส Z51.5 & Z71.8' : !item.has_z718 ? 'ขาดรหัส Z71.8' : 'ขาดรหัส Z51.5'}
                                                        </span>
                                                    )}
                                                </td>
                                                <td style={{ padding: '8px', textAlign: 'center' }}>
                                                    <button
                                                        type="button"
                                                        className="btn btn-primary"
                                                        style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 700 }}
                                                        disabled={restoringPalliativeVn === item.vn || isRestoringPalliative}
                                                        onClick={() => void handleRestoreMorphineVisit(item.vn)}
                                                    >
                                                        {restoringPalliativeVn === item.vn ? 'กำลังกู้คืน...' : (item.has_audit_backup ? '⚡ กู้คืน Diag' : (!item.has_z515 && !item.has_z718) ? '➕ เติม Z51.5 & Z71.8' : !item.has_z718 ? '➕ เติม Z71.8' : '➕ เติม Z51.5')}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                        <div style={{
                            padding: '12px 20px',
                            borderTop: '1px solid var(--border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            background: '#f8fafc'
                        }}>
                            <span style={{ fontSize: '13px', color: '#64748b' }}>
                                ทั้งหมด <strong>{palliativeRestorableVisits.length}</strong> รายการ
                            </span>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                    type="button"
                                    className="btn"
                                    onClick={() => setShowPalliativeRestoreModal(false)}
                                >
                                    ปิด
                                </button>
                                {palliativeRestorableVisits.length > 0 && (
                                    <button
                                        type="button"
                                        className="btn btn-success"
                                        style={{ fontWeight: 700 }}
                                        disabled={isRestoringPalliative}
                                        onClick={() => void handleBatchRestoreMorphineVisits()}
                                    >
                                        {isRestoringPalliative ? 'กำลังกู้คืน...' : `⚡ กู้คืนทั้งหมด (${palliativeRestorableVisits.length} รายการ)`}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};
