import React, { useState, useEffect, useRef } from 'react';
import { CountTabs, DateRangePicker, Field, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { usePager } from '../hooks/usePager';
import { formatThaiShortDate } from '../utils/thaiDate';
import { FundEligibilityRules } from '../components/FundEligibilityRules';
import * as XLSX from 'xlsx';
import { evaluateBillingLogic } from '../utils/billingUtils';
import { FDHPreviewModal } from '../components/FDHPreviewModal';
import { formatLocalDateInput, formatLocalDateStamp } from '../utils/dateUtils';
import { consumeDashboardNavigation } from '../utils/navigationState';
import { isFailedFdhSubmission, isMissingFdhStatus } from '../utils/fdhClaimProgress';
import { hasApproveCode, isWaitingOfcApprove } from '../utils/ofcApproveCode';
import {
    groupEclaimRows,
    parseEclaimFileTextOrWorkbook,
    type EclaimCCodeRow,
} from '../utils/eclaimCCodeParser';
import { loadRepErrorCatalog, type RepErrorCatalog } from '../services/repErrorCatalogService';

interface EligibleVisit {
    vn: string;
    an?: string;
    hn: string;
    serviceDate: string;
    patientName: string;
    cid: string;
    fund: string;
    has_cid: number;
    has_diagnosis: number;
    has_receipt: number;
    has_authen: number;
    has_close?: number;
    palliative_authen_ready?: number;
    authen_code?: string;
    approve_code?: string;
    close_code?: string;
    main_diag: string | null;
    total_price: number;
    project_code: string;
    status: 'ready' | 'pending' | 'rejected';
    missing: string[];
    _dataSource: string;
    pttype_code?: string;
    hipdata_code: string;
    has_telmed: number;
    has_drugp: number;
    has_anc_diag: number;
    has_anc_adp: number;
    has_cx_diag: number;
    has_cx_adp: number;
    has_fp_diag: number;
    has_fp_adp: number;
    has_pp_diag: number;
    has_pp_adp: number;
    has_preg_lab: number;
    has_preg_item: number;
    has_instrument: number;
    has_herb: number;
    has_knee_oper: number;
    has_pal_diag: number;
    has_pal_adp: number;
    has_walkin?: number;
    is_walkin_pttype?: number;
    age_y: number;
    fdh_status_label?: string | null;
    fdh_claim_detail_status?: string | null;
    fdh_claim_code?: string | null;
    fdh_upload_uid?: string | null;
    fdh_sent_at?: string | null;
    fdh_reservation_status?: string | null;
    fdh_claim_status_message?: string | null;
    fdh_error_code?: string | null;
    fdh_updated_at?: string | null;
    fdh_has_submission?: boolean;
    can_auto_fix?: boolean;
    auto_fix_actions?: string[];
}

type FdhExportProfile = 'standard' | 'fwf-migrants';
type FdhStatusFilter = 'all' | 'not-submitted' | 'failed' | 'submitted';
const ALL_SPECIAL_FUNDS = '__all_special_funds__';

interface FdhValidationIssue {
    code: string;
    file?: string;
    row?: number;
    field?: string;
    message: string;
}

interface FdhValidationResult {
    valid: boolean;
    errors: FdhValidationIssue[];
    warnings: FdhValidationIssue[];
    counts: Record<string, number>;
    totalRows: number;
}

const isOfcOrLgoVisit = (item: any, logic?: any) => {
    const hipdataCode = String(item?.hipdata_code || '').trim().toUpperCase();
    if (hipdataCode === 'UCS' || hipdataCode === 'WEL') return false;
    const fundText = `${item?.fund || ''} ${item?.hipdata_desc || ''}`.toLowerCase();
    return hipdataCode === 'OFC' || hipdataCode === 'LGO' || hipdataCode === 'CSCD'
        || fundText.includes('cscd') || fundText.includes('ofc') || fundText.includes('lgo')
        || /ข้าราชการ|เบิกตรง|เบิกจ่ายตรง|อปท|องค์กรปกครองส่วนท้องถิ่น/.test(fundText)
        || Boolean(logic?.billingStatusLabel?.includes('OFC/LGO'));
};

const isLgoVisit = (item: any) => {
    const hipdataCode = String(item?.hipdata_code || '').trim().toUpperCase();
    if (hipdataCode === 'UCS' || hipdataCode === 'WEL') return false;
    const fundText = `${item?.fund || ''} ${item?.hipdata_desc || ''}`.toLowerCase();
    return hipdataCode === 'LGO' || fundText.includes('lgo') || /อปท|องค์กรปกครองส่วนท้องถิ่น|ท้องถิ่น/.test(fundText);
};

const AUTO_FIX_LABELS: Record<string, string> = {
    LINK_AUTHEN: 'ผูก Authen Code ที่พบแล้ว',
    REMOVE_NUMERIC_DX: 'ลบรหัสวินิจฉัยที่ขึ้นต้นด้วยตัวเลข',
    SET_PRIMARY_DX: 'กำหนดรหัสวินิจฉัยหลัก',
    ADD_DENTAL_EXAM: 'เพิ่มรายการตรวจฟัน',
    ADD_HERBAL_DIAG: 'เพิ่มรหัสวินิจฉัยตามยาสมุนไพร',
    ADD_PALLIATIVE_MORPHINE_DX: 'เพิ่มรหัสวินิจฉัย Palliative (Z51.5 / Z71.8)',
};

/** การแก้ Auto เขียนลง HOSxP ทันที จึงบอกจำนวนและสิ่งที่พบให้ผู้ใช้ยืนยันก่อนทุกครั้ง */
const confirmAutoFix = (visits: EligibleVisit[]) => {
    const counts = new Map<string, number>();
    visits.forEach((visit) => new Set(visit.auto_fix_actions).forEach((action) => counts.set(action, (counts.get(action) || 0) + 1)));
    const found = Array.from(counts, ([action, count]) => `• ${AUTO_FIX_LABELS[action] || action}: ${count} รายการ`).join('\n');
    const target = visits.length === 1 ? `VN ${visits[0].vn}` : `${visits.length} รายการตามตัวกรองปัจจุบัน (รวมทุกหน้า)`;
    return window.confirm(`แก้ข้อมูลใน HOSxP จริง: ${target}\n\n${found}\n\nระบบจะแก้ทุกเรื่องที่ตรวจพบในแต่ละรายการ ซึ่งอาจเพิ่มหรือลบรหัสวินิจฉัย และไม่มีปุ่มย้อนกลับ\nควรให้ผู้รับผิดชอบเวชระเบียนตรวจก่อน ยืนยันหรือไม่?`);
};

export const FDHCheckerPage: React.FC = () => {
    const [data, setData] = useState<EligibleVisit[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'pending'>('all');
    const [waitingApproveOnly, setWaitingApproveOnly] = useState(false);
    const [fdhStatusFilter, setFdhStatusFilter] = useState<FdhStatusFilter>('all');
    const [selectedPttypes, setSelectedPttypes] = useState<string[]>([]);
    const [isPttypeDropdownOpen, setIsPttypeDropdownOpen] = useState(false);
    const [pttypeSearchQuery, setPttypeSearchQuery] = useState('');
    const pttypeDropdownRef = useRef<HTMLDivElement>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [dashboardContextItems, setDashboardContextItems] = useState<string[]>([]);
    const [selectedVns, setSelectedVns] = useState<string[]>([]);
    const [incomingTargetVns, setIncomingTargetVns] = useState<string[]>([]);
    const [importedMetaByVn, setImportedMetaByVn] = useState<Record<string, EclaimCCodeRow>>({});
    const [importedGroupFilter, setImportedGroupFilter] = useState<string>('ALL');
    const [forceUuc2, setForceUuc2] = useState(false);
    const [repErrorCatalog, setRepErrorCatalog] = useState<RepErrorCatalog>({});
    const [exporting, setExporting] = useState(false);
    const [previewData, setPreviewData] = useState<any>(null);
    const [previewExportRequest, setPreviewExportRequest] = useState<any>(null);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [isLoadingPreview, setIsLoadingPreview] = useState(false);
    const [exportWithHeader, setExportWithHeader] = useState(true);
    const [exportProfile, setExportProfile] = useState<FdhExportProfile>('standard');
    const [exportFund, setExportFund] = useState(ALL_SPECIAL_FUNDS);
    const [fcodeByHn, setFcodeByHn] = useState<Record<string, string>>({});
    const [previewValidation, setPreviewValidation] = useState<FdhValidationResult | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [confirmResend, setConfirmResend] = useState(false);
    const [ipdAuthenSyncing, setIpdAuthenSyncing] = useState(false);
    const [ipdAuthenNotice, setIpdAuthenNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
    const [fixingVn, setFixingVn] = useState<string | null>(null);
    const [batchFixing, setBatchFixing] = useState(false);
    const [fixAlert, setFixAlert] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const lastIpdAuthenSyncKey = useRef('');
    const visitTableScrollRef = useRef<HTMLDivElement>(null);

    const todayStr = formatLocalDateInput();
    const [startDate, setStartDate] = useState(todayStr);
    const [endDate, setEndDate] = useState(todayStr);
    const [loadedRange, setLoadedRange] = useState<{ startDate: string; endDate: string } | null>(null);
    const [autoSplitBatches, setAutoSplitBatches] = useState(true);

    const syncFdhIpdAuthen = async (rangeStart: string, rangeEnd: string, force = false) => {
        const start = new Date(rangeStart);
        const end = new Date(rangeEnd);
        const dayDiff = Math.floor((end.getTime() - start.getTime()) / 86400000);
        if (dayDiff > 31) {
            return;
        }
        setIpdAuthenSyncing(true);
        setIpdAuthenNotice(null);
        try {
            const response = await fetch('/api/fdh/ipd/authen/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ startDate: rangeStart, endDate: rangeEnd, force }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || 'ตรวจ Authen IPD จาก API ไม่สำเร็จ');
            const summary = result.summary || {};
            setIpdAuthenNotice({
                type: 'success',
                text: `ตรวจ Authen ผู้ป่วยในสำหรับ FDH แล้ว ${Number(summary.total || 0)} AN — นำเข้าใหม่ ${Number(summary.updated || 0)}, ไม่พบ ${Number(summary.notFound || 0)}, ข้าม ${Number(summary.skipped || 0)}, ผิดพลาด ${Number(summary.errors || 0)}`,
            });
        } catch (err) {
            setIpdAuthenNotice({ type: 'warning', text: err instanceof Error ? err.message : 'ตรวจ Authen IPD จาก API ไม่สำเร็จ' });
        } finally {
            setIpdAuthenSyncing(false);
        }
    };

    const fetchEligibleData = async (dateRange?: { startDate?: string; endDate?: string; forceIpdAuthen?: boolean; targetVns?: string[] }) => {
        const rangeStart = dateRange?.startDate ?? startDate;
        const rangeEnd = dateRange?.endDate ?? endDate;
        const targetList = dateRange?.targetVns !== undefined ? dateRange.targetVns : incomingTargetVns;
        const hasTargets = targetList.length > 0;

        setLoading(true);
        setError(null);
        setSelectedVns(hasTargets ? targetList : []);
        try {
            if (!hasTargets) {
                const syncKey = `${rangeStart}:${rangeEnd}`;
                if (dateRange?.forceIpdAuthen || lastIpdAuthenSyncKey.current !== syncKey) {
                    lastIpdAuthenSyncKey.current = syncKey;
                    await syncFdhIpdAuthen(rangeStart, rangeEnd, Boolean(dateRange?.forceIpdAuthen));
                }
            }

            const response = hasTargets
                ? await fetch('/api/hosxp/eligible-visits', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        startDate: rangeStart,
                        endDate: rangeEnd,
                        vns: targetList,
                    }),
                })
                : await fetch(`/api/hosxp/eligible-visits?startDate=${rangeStart}&endDate=${rangeEnd}`);

            const result = await response.json();
            if (result.success) {
                setData(result.data);
                setLoadedRange({ startDate: rangeStart, endDate: rangeEnd });
                if (hasTargets) {
                    setSelectedVns(targetList);
                }
            } else {
                setError(result.error || 'Failed to fetch data');
            }
        } catch (err) {
            setError('Error connecting to server');
        } finally {
            setLoading(false);
        }
    };

    const handleSingleAutoFix = async (visit: EligibleVisit) => {
        const { vn } = visit;
        if (!confirmAutoFix([visit])) return;
        setFixingVn(vn);
        setFixAlert(null);
        try {
            const res = await fetch('/api/hosxp/auto-fix-visit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vn, fixType: 'ALL' }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'แก้ไขอัตโนมัติไม่สำเร็จ');
            // API ตอบ success แม้ไม่ได้แก้อะไร ผลจริงอยู่ใน data.success
            if (!json.data?.success) throw new Error(`VN ${vn} ยังไม่ได้แก้: ${json.data?.message || 'ไม่ทราบสาเหตุ'}`);
            setFixAlert({ type: 'success', message: `แก้ไขข้อมูล HOSxP สำหรับ VN ${vn} สำเร็จ: ${json.data.message}` });
            await fetchEligibleData();
        } catch (err) {
            setFixAlert({ type: 'error', message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการแก้ไข' });
        } finally {
            setFixingVn(null);
        }
    };

    const handleBatchAutoFix = async () => {
        if (!autoFixableVisits.length || !confirmAutoFix(autoFixableVisits)) return;
        const vnsToFix = autoFixableVisits.map((visit) => visit.vn);
        setBatchFixing(true);
        setFixAlert(null);
        try {
            const res = await fetch('/api/hosxp/batch-auto-fix-visits', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vns: vnsToFix }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'แก้ไขแบบกลุ่มไม่สำเร็จ');
            setFixAlert({ type: json.data.fixedCount === json.data.total ? 'success' : 'error', message: `แก้ไขอัตโนมัติ: สำเร็จ ${json.data.fixedCount} จาก ${json.data.total} รายการ` });
            await fetchEligibleData();
        } catch (err) {
            setFixAlert({ type: 'error', message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการแก้ไขแบบกลุ่ม' });
        } finally {
            setBatchFixing(false);
        }
    };

    const handleExcelImportVns = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const buffer = await file.arrayBuffer();
            const utf8Text = new TextDecoder('utf-8').decode(buffer);
            const extractedVns = new Set<string>();
            const extractedDates: string[] = [];
            const nextImportedMeta: Record<string, EclaimCCodeRow> = {};

            let parsedEclaim: EclaimCCodeRow[] = [];
            if (/<table[\s>]/i.test(utf8Text)) {
                parsedEclaim = parseEclaimFileTextOrWorkbook(utf8Text);
            } else {
                const workbook = XLSX.read(buffer, { type: 'array' });
                const firstSheet = workbook.SheetNames[0];
                if (firstSheet) {
                    const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[firstSheet], {
                        header: 1,
                        raw: false,
                        defval: '',
                    });
                    parsedEclaim = parseEclaimFileTextOrWorkbook(null, matrix);
                }
            }

            if (parsedEclaim.length > 0) {
                for (const row of parsedEclaim) {
                    if (row.seq) {
                        extractedVns.add(row.seq);
                        nextImportedMeta[row.seq] = row;
                    }
                    if (row.vstdate && /^\d{4}-\d{2}-\d{2}/.test(row.vstdate)) {
                        extractedDates.push(row.vstdate.slice(0, 10));
                    }
                }
            } else {
                const workbook = XLSX.read(buffer, { type: 'array' });
                for (const sheetName of workbook.SheetNames) {
                    const sheet = workbook.Sheets[sheetName];
                    const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
                    for (const row of jsonRows) {
                        for (const [key, val] of Object.entries(row)) {
                            const strVal = String(val ?? '').trim();
                            if (!strVal) continue;
                            const normKey = key.trim().toUpperCase();
                            if (
                                normKey === 'VN' ||
                                normKey === 'VISIT' ||
                                normKey === 'VISIT_NO' ||
                                normKey === 'SEQ' ||
                                normKey === 'เลขที่รับบริการ' ||
                                normKey === 'ลำดับการบริการ'
                            ) {
                                extractedVns.add(strVal);
                            } else if (
                                normKey === 'วันที่รับบริการ' ||
                                normKey === 'วันที่เข้ารับบริการ' ||
                                normKey === 'SERVICE_DATE' ||
                                normKey === 'VSTDATE' ||
                                normKey === 'DATE'
                            ) {
                                const dateMatch = strVal.match(/^(\d{4}-\d{2}-\d{2})/);
                                if (dateMatch) extractedDates.push(dateMatch[1]);
                            } else if (/^\d{12}$/.test(strVal)) {
                                extractedVns.add(strVal);
                            }
                        }
                    }
                }
            }

            const vnList = Array.from(extractedVns);
            if (vnList.length === 0) {
                alert('ไม่พบคอลัมน์ VN / SEQ หรือหมายเลข Visit (12 หลัก) ในไฟล์ที่เลือก');
                return;
            }

            let newStart = startDate;
            let newEnd = endDate;
            if (extractedDates.length > 0) {
                extractedDates.sort();
                newStart = extractedDates[0];
                newEnd = extractedDates[extractedDates.length - 1];
                setStartDate(newStart);
                setEndDate(newEnd);
            }

            const hasMeta = Object.keys(nextImportedMeta).length > 0;
            setImportedMetaByVn(nextImportedMeta);
            setImportedGroupFilter('ALL');
            if (hasMeta) {
                setConfirmResend(true);
                loadRepErrorCatalog().then(setRepErrorCatalog).catch(() => {});
            } else {
                setForceUuc2(false);
            }

            setIncomingTargetVns(vnList);
            setSelectedVns(vnList);
            setStatusFilter('all');
            setDashboardContextItems([
                `นำเข้าจาก Excel (${file.name})`,
                `ช่วงวันที่ ${newStart} ถึง ${newEnd}`,
                `เลือกเฉพาะ ${vnList.length} รายการที่นำเข้า`,
            ]);
            await fetchEligibleData({ startDate: newStart, endDate: newEnd, targetVns: vnList });
            const ipdExtra = parsedEclaim.filter((r) => r.patientType === 'IPD' && !r.seq).length;
            alert(
                `นำเข้าไฟล์สำเร็จ: พบ ${vnList.length} VN` +
                (hasMeta ? ` (พร้อมสถานะติด C/DENY จาก e-Claim)` : '') +
                (ipdExtra > 0 ? `\nหมายเหตุ: มีรายการ IPD ${ipdExtra} ราย (ใช้เมนู "นำเข้าติด C ส่ง UUC2" เพื่อจัดการทั้ง OPD/IPD)` : '')
            );
        } catch (err) {
            alert(`อ่านไฟล์ Excel ไม่สำเร็จ: ${err instanceof Error ? err.message : 'รูปแบบไฟล์ไม่ถูกต้อง'}`);
        } finally {
            e.target.value = '';
        }
    };

    useEffect(() => {
        const incoming = consumeDashboardNavigation('fdh');
        if (incoming?.startDate) setStartDate(incoming.startDate);
        if (incoming?.endDate) setEndDate(incoming.endDate);
        if (incoming?.fdh?.statusFilter) setStatusFilter(incoming.fdh.statusFilter);
        if (incoming?.fdh?.targetVns && incoming.fdh.targetVns.length > 0) {
            setIncomingTargetVns(incoming.fdh.targetVns);
            setSelectedVns(incoming.fdh.targetVns);
        }

        if (incoming) {
            const noteParts: string[] = [];
            if (incoming.contextLabel) noteParts.push(incoming.contextLabel);
            noteParts.push(`ช่วงวันที่ ${incoming?.startDate ?? todayStr} ถึง ${incoming?.endDate ?? todayStr}`);
            if (incoming?.fdh?.statusFilter && incoming.fdh.statusFilter !== 'all') {
                noteParts.push(`สถานะ ${incoming.fdh.statusFilter === 'ready' ? 'พร้อมส่ง' : 'รอแก้ไข'}`);
            }
            if (incoming?.fdh?.targetVns && incoming.fdh.targetVns.length > 0) {
                noteParts.push(`เลือกเฉพาะ ${incoming.fdh.targetVns.length} รายการที่ส่งต่อมา`);
            }
            setDashboardContextItems(noteParts);
        }

        fetchEligibleData({
            startDate: incoming?.startDate ?? todayStr,
            endDate: incoming?.endDate ?? todayStr,
            targetVns: incoming?.fdh?.targetVns,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const scroller = visitTableScrollRef.current;
        if (!scroller) return undefined;

        const forwardVerticalWheelToPage = (event: WheelEvent) => {
            if (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
            if (scroller.scrollHeight > scroller.clientHeight + 2) return;
            event.preventDefault();
            window.scrollBy({ top: event.deltaY, behavior: 'auto' });
        };

        scroller.addEventListener('wheel', forwardVerticalWheelToPage, { passive: false });
        return () => scroller.removeEventListener('wheel', forwardVerticalWheelToPage);
    }, [loading, error]);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (pttypeDropdownRef.current && !pttypeDropdownRef.current.contains(e.target as Node)) {
                setIsPttypeDropdownOpen(false);
            }
        };
        if (isPttypeDropdownOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isPttypeDropdownOpen]);

    const specialFundOptions = Array.from(data.reduce((options, item) => {
        const logic = evaluateBillingLogic(item);
        new Set<string>(logic.detectedSpecialFundNotes).forEach((fundName) => {
            const current = options.get(fundName) || { total: 0, ready: 0, pending: 0 };
            current.total += 1;
            if (item.status === 'ready' && logic.matchedSpecialFundNotes.includes(fundName)) {
                current.ready += 1;
            } else {
                current.pending += 1;
            }
            options.set(fundName, current);
        });
        return options;
    }, new Map<string, { total: number; ready: number; pending: number }>()).entries())
        .map(([name, counts]) => ({ name, ...counts }))
        .sort((left, right) => left.name.localeCompare(right.name, 'th'));

    const matchesExportFund = (item: EligibleVisit) => exportFund === ALL_SPECIAL_FUNDS
        || evaluateBillingLogic(item).detectedSpecialFundNotes.includes(exportFund);

    const isReadyForExportFund = (item: EligibleVisit) => item.status === 'ready' && !isWaitingOfcApprove(item)
        && (exportFund === ALL_SPECIAL_FUNDS
            || evaluateBillingLogic(item).matchedSpecialFundNotes.includes(exportFund));

    const fundFilteredData = data.filter(matchesExportFund);

    const matchesPttype = (item: EligibleVisit) => {
        if (selectedPttypes.length === 0) return true;
        const pttypeName = String(item.fund || 'ไม่ระบุสิทธิ์').trim();
        const pttypeCode = String(item.pttype_code || '').trim();
        const key = pttypeCode ? `${pttypeCode}: ${pttypeName}` : pttypeName;
        return selectedPttypes.includes(key)
            || (pttypeCode && selectedPttypes.includes(pttypeCode))
            || (pttypeName && selectedPttypes.includes(pttypeName));
    };

    const scopedData = fundFilteredData.filter(matchesPttype);
    const downloadWaitingApprove = () => {
        const sheet = XLSX.utils.json_to_sheet(waitingApproveRows.map((item) => ({ VN: item.vn, HN: item.hn, ชื่อผู้ป่วย: item.patientName, วันที่รับบริการ: item.serviceDate, สิทธิ์: item.fund, สถานะ: 'รอ Approve code', จุดที่ต้องแก้ไข: item.missing.join(', ') })));
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, sheet, 'Waiting Approve');
        XLSX.writeFile(book, `OFC_LGO_waiting_approve_${formatLocalDateStamp()}.xlsx`);
    };

    const pttypeOptions = Array.from(fundFilteredData.reduce((options, item) => {
        const pttypeName = String(item.fund || 'ไม่ระบุสิทธิ์').trim();
        const pttypeCode = String(item.pttype_code || '').trim();
        const key = pttypeCode ? `${pttypeCode}: ${pttypeName}` : pttypeName;
        const current = options.get(key) || { key, pttypeCode, name: pttypeName, total: 0, ready: 0, pending: 0 };
        current.total += 1;
        if (item.status === 'ready') {
            current.ready += 1;
        } else {
            current.pending += 1;
        }
        options.set(key, current);
        return options;
    }, new Map<string, { key: string; pttypeCode: string; name: string; total: number; ready: number; pending: number }>()).values())
        .sort((a, b) => a.name.localeCompare(b.name, 'th'));

    const displayedPttypeOptions = pttypeOptions.filter((opt) => {
        if (!pttypeSearchQuery.trim()) return true;
        const q = pttypeSearchQuery.trim().toLowerCase();
        return opt.key.toLowerCase().includes(q) || opt.name.toLowerCase().includes(q) || opt.pttypeCode.toLowerCase().includes(q);
    });

    const handleTogglePttype = (key: string) => {
        setSelectedPttypes((prev) => (
            prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
        ));
        setSelectedVns([]);
        setPreviewValidation(null);
    };

    const handleSelectAllPttypes = () => {
        setSelectedPttypes([]);
        setSelectedVns([]);
        setPreviewValidation(null);
    };

    const handleClearPttypes = () => {
        setSelectedPttypes([]);
        setSelectedVns([]);
        setPreviewValidation(null);
    };

    const hasFdhSubmission = (item: EligibleVisit) => {
        if (isFailedFdhSubmission(item)) return false;
        return Boolean(
            item.fdh_has_submission ||
            item.fdh_claim_code ||
            item.fdh_upload_uid ||
            item.fdh_sent_at ||
            !isMissingFdhStatus(
                item.fdh_claim_detail_status ||
                item.fdh_reservation_status ||
                item.fdh_claim_status_message
            )
        );
    };

    const isSelectableForExport = (item: EligibleVisit) => isReadyForExportFund(item)
        && matchesPttype(item)
        && (isFailedFdhSubmission(item) || confirmResend || !hasFdhSubmission(item));
    const waitingApproveRows = scopedData.filter((item) => !item.an && isWaitingOfcApprove(item) && (!hasFdhSubmission(item) || isFailedFdhSubmission(item)));

    const normalizeSearchValue = (value: unknown) => String(value ?? '').trim().toLowerCase();

    const matchesSearchTerm = (item: EligibleVisit) => {
        const query = normalizeSearchValue(searchTerm);
        if (!query) return true;

        const logic = evaluateBillingLogic(item);
        const importedMeta = importedMetaByVn[item.vn];
        const haystack = [
            item.vn,
            item.hn,
            item.patientName,
            item.fund,
            item.pttype_code,
            item.hipdata_code,
            item.serviceDate,
            item.main_diag,
            item.project_code,
            item.fdh_status_label,
            item.fdh_claim_code,
            item.fdh_error_code,
            item.fdh_claim_detail_status,
            importedMeta?.verifyDetail,
            importedMeta?.denyWarning,
            importedMeta?.primaryGroupLabel,
            importedMeta?.repNo,
            importedMeta?.eclaimNo,
            logic.billingStatusLabel,
            logic.matchedFund ? 'พร้อมส่ง' : '',
            logic.incompleteFund ? 'รอแก้ไข' : '',
            ...logic.specialFundNotes,
            ...item.missing,
        ].map(normalizeSearchValue);

        return haystack.some((value) => value.includes(query));
    };

    const importedRowsList = Object.values(importedMetaByVn);
    const hasImportedEclaimMeta = importedRowsList.length > 0;
    const importedGroups = hasImportedEclaimMeta ? groupEclaimRows(importedRowsList, 'error_group') : [];

    const filtered = data.filter(item => {
        if (waitingApproveOnly && !waitingApproveRows.some((row) => row.vn === item.vn)) return false;
        if (incomingTargetVns.length > 0 && !incomingTargetVns.includes(item.vn)) return false;
        if (hasImportedEclaimMeta && importedGroupFilter !== 'ALL' && importedMetaByVn[item.vn]?.primaryGroupKey !== importedGroupFilter) return false;
        if (!matchesExportFund(item)) return false;
        if (!matchesPttype(item)) return false;
        if (!waitingApproveOnly && statusFilter === 'ready' && !isReadyForExportFund(item)) return false;
        if (!waitingApproveOnly && statusFilter === 'pending' && isReadyForExportFund(item)) return false;
        if (fdhStatusFilter === 'not-submitted' && hasFdhSubmission(item)) return false;
        if (fdhStatusFilter === 'failed' && !isFailedFdhSubmission(item)) return false;
        if (fdhStatusFilter === 'submitted' && !hasFdhSubmission(item)) return false;
        return matchesSearchTerm(item);
    });

    const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.checked) {
            // Select only those that are ready
            const readyVns = filtered.filter(isSelectableForExport).map(i => i.vn);
            setSelectedVns(readyVns);
        } else {
            setSelectedVns([]);
        }
    };

    const handleSelect = (vn: string) => {
        setSelectedVns(prev =>
            prev.includes(vn) ? prev.filter(v => v !== vn) : [...prev, vn]
        );
    };

    const getReadyVns = () => {
        const visibleReadyVns = filtered.filter(isSelectableForExport).map(i => i.vn).filter(Boolean);
        if (selectedVns.length === 0) return visibleReadyVns;
        const visibleReadySet = new Set(visibleReadyVns);
        return selectedVns.filter((vn) => visibleReadySet.has(vn));
    };

    const buildFdhPayload = (vns: string[]) => ({
        vns,
        patientType: 'OPD',
        profile: exportProfile,
        fcodeByHn,
        uucByVn: Object.fromEntries(vns.map((vn) => {
            if (forceUuc2) return [vn, '2'];
            const visit = data.find((item) => item.vn === vn);
            return [vn, visit && evaluateBillingLogic(visit).isUUC1 ? '1' : '2'];
        })),
    });

    const handlePreviewData = async () => {
        const vnsToPreview = getReadyVns();

        if (vnsToPreview.length === 0) return alert('ไม่มีรายการพร้อมส่ง (Ready) สำหรับดูข้อมูล');

        setIsLoadingPreview(true);
        try {
            const payload = buildFdhPayload(vnsToPreview);
            setPreviewExportRequest(payload);
            const response = await fetch('/api/fdh/view-data', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            if (result.success) {
                setPreviewData(result.data);
                setPreviewValidation(result.validation || null);
                setIsPreviewOpen(true);
            } else {
                alert(`Error: ${result.error || 'Failed to fetch preview data'}`);
            }
        } catch (err) {
            alert('Error connecting to server for preview');
        } finally {
            setIsLoadingPreview(false);
        }
    };

    const handleExportCSV = () => {
        const headers = '#,VN,HN,ชื่อผู้ป่วย,สิทธิ์,วันที่รับบริการ,ประเภท,DIAG,สถานะกองทุน,สถานะ FDH,สถานะข้อมูล,ราคา (บาท)';
        const rows = filtered.map((item, index) => {
            const logic = evaluateBillingLogic(item);
            const isOfcOrLgo = isOfcOrLgoVisit(item, logic);
            const isOfcOnly = isOfcOrLgo && !isLgoVisit(item);
            return [
                index + 1,
                item.vn,
                item.hn,
                item.patientName,
                item.fund || item.hipdata_code,
                item.serviceDate,
                'ผู้ป่วยนอก', // FDH Checker logic usually targets OPD for now or use item._dataSource
                item.main_diag || '-',
                logic.isUUC1 ? 'UUC1' : 'UUC2',
                item.fdh_status_label || 'ยังไม่พบข้อมูล FDH',
                item.status === 'ready'
                    ? (isOfcOnly ? 'พร้อมส่ง (OFC/CSCD)' : (item.palliative_authen_ready && !item.has_close ? 'พร้อมส่ง (Palliative/Authen)' : 'พร้อมส่ง (ปิดสิทธิแล้ว)'))
                    : (isOfcOnly ? 'รอแก้ไข' : 'รอแก้ไข/รอปิดสิทธิ'),
                item.total_price
            ].join(',')
        });
        const csv = [headers, ...rows].join('\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `fdh-check-${formatLocalDateStamp()}.csv`;
        link.click();
    };

    const handleExportExcel = () => {
        const dataForExcel = filtered.map((item, index) => {
            const logic = evaluateBillingLogic(item);
            const isOfcOrLgo = isOfcOrLgoVisit(item, logic);
            const isOfcOnly = isOfcOrLgo && !isLgoVisit(item);
            return {
                '#': index + 1,
                'VN': item.vn,
                'HN': item.hn,
                'ชื่อผู้ป่วย': item.patientName,
                'สิทธิ์': item.fund || item.hipdata_code,
                'วันที่รับบริการ': item.serviceDate,
                'ประเภท': 'ผู้ป่วยนอก',
                'DIAG': item.main_diag || '-',
                'สถานะกองทุน': logic.isUUC1 ? 'UUC1' : 'UUC2',
                ...(hasImportedEclaimMeta
                    ? {
                        'ติด C / DENY (ไฟล์นำเข้า)': importedMetaByVn[item.vn]?.primaryGroupLabel || '-',
                        'Deny/Warning': importedMetaByVn[item.vn]?.denyWarning || '-',
                        'REP (ไฟล์นำเข้า)': importedMetaByVn[item.vn]?.repNo || '-',
                    }
                    : {}),
                'สถานะ FDH': item.fdh_status_label || 'ยังไม่พบข้อมูล FDH',
                'สถานะข้อมูล': item.status === 'ready'
                    ? (isOfcOnly ? 'พร้อมส่ง (OFC/CSCD)' : (item.palliative_authen_ready && !item.has_close ? 'พร้อมส่ง (Palliative/Authen)' : 'พร้อมส่ง (ปิดสิทธิแล้ว)'))
                    : (isOfcOnly ? 'รอแก้ไข' : 'รอแก้ไข/รอปิดสิทธิ'),
                'ราคา (บาท)': item.total_price
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "FDH Data");

        const colWidths = [
            { wch: 5 }, { wch: 15 }, { wch: 12 }, { wch: 30 },
            { wch: 10 }, { wch: 15 }, { wch: 15 }, { wch: 10 },
            { wch: 15 }, { wch: 24 }, { wch: 12 }, { wch: 12 }
        ];
        worksheet['!cols'] = colWidths;

        XLSX.writeFile(workbook, `fdh-check-${formatLocalDateStamp()}.xlsx`);
    };

    const handleExportZip = async () => {
        // If no rows selected, export all ready records in current filtered view
        const vnsToExport = getReadyVns();

        if (vnsToExport.length === 0) return alert('ไม่มีรายการพร้อมส่ง (Ready) สำหรับส่งออก');

        setExporting(true);
        try {
            const response = await fetch('/api/fdh/export-zip', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...buildFdhPayload(vnsToExport),
                    includeHeader: exportWithHeader,
                    splitBatches: autoSplitBatches,
                    batchSize: 500
                })
            });

            if (response.ok) {
                const blob = await response.blob();
                const contentDisposition = response.headers.get('Content-Disposition');
                let downloadFilename = `FDH_16Folder_Export_${formatLocalDateStamp()}.zip`;
                if (contentDisposition) {
                    const match = contentDisposition.match(/filename=(.+)/i);
                    if (match && match[1]) downloadFilename = match[1].replace(/["']/g, '').trim();
                } else if (autoSplitBatches && vnsToExport.length > 500) {
                    downloadFilename = `FDH_Export_Batches_Total_${vnsToExport.length}_${formatLocalDateStamp()}.zip`;
                }

                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = downloadFilename;
                document.body.appendChild(a);
                a.click();
                a.remove();

                if (autoSplitBatches && vnsToExport.length > 500) {
                    const batchCount = Math.ceil(vnsToExport.length / 500);
                    alert(`📦 ส่งออกสำเร็จ: สร้าง Master ZIP รวม ${batchCount} ชุดย่อย (${vnsToExport.length} วิสิต) เรียบร้อย\n\nท่านสามารถแตกไฟล์เพื่อนำเข้าเว็บ FDH ทีละชุด (ขนาดแต่ละชุดไม่เกิน 50 MB ตามมาตรฐาน)`);
                }
            } else {
                const result = await response.json();
                if (result.validation?.errors?.length > 0) {
                    setPreviewValidation(result.validation);
                    const firstIssues = result.validation.errors.slice(0, 5).map((e: any) => `• ${e.message}`).join('\n');
                    alert(`ไม่สามารถส่งออกได้เนื่องจากข้อมูลยังติดเงื่อนไข Pre-flight:\n\n${firstIssues}\n\nกรุณาใช้ฟังก์ชัน Preview/Preflight หรือ Auto-Fix เพื่อแก้ไขก่อนส่งออก`);
                } else {
                    alert(`ส่งออกไม่สำเร็จ: ${result.error || 'เกิดข้อผิดพลาดระหว่างสร้างไฟล์'}`);
                }
            }
        } catch (err) {
            alert('เชื่อมต่อเซิร์ฟเวอร์เพื่อส่งออกไฟล์ไม่สำเร็จ');
        } finally {
            setExporting(false);
        }
    };

    const handleSubmitFdhApi = async () => {
        const vnsToSubmit = getReadyVns();
        if (vnsToSubmit.length === 0) return alert('ไม่มีรายการพร้อมส่งสำหรับส่ง FDH API');
        const resendCount = filtered.filter((item) => vnsToSubmit.includes(item.vn) && hasFdhSubmission(item)).length;
        const confirmationText = forceUuc2
            ? `ยืนยันส่ง ${vnsToSubmit.length} visit ไป FDH API เป็น UUC = 2 (ไม่ประสงค์เบิก)?`
            : confirmResend
                ? `ยืนยันส่ง ${vnsToSubmit.length} visit ไป FDH API จริง?\n\nมี ${resendCount} รายการที่เคยส่ง/มีสถานะ FDH และจะถูกส่งซ้ำ`
                : `ยืนยันส่ง ${vnsToSubmit.length} visit ที่ยังไม่เคยส่งไป FDH API จริง?`;
        if (!window.confirm(confirmationText)) return;
        setSubmitting(true);
        try {
            const response = await fetch('/api/fdh/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...buildFdhPayload(vnsToSubmit), confirm: true }),
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                setPreviewValidation(result.validation || previewValidation);
                const firstIssues = result.validation?.errors?.slice(0, 5).map((issue: FdhValidationIssue) => issue.message).join('\n');
                return alert(`${result.error || result.message || 'FDH API ปฏิเสธข้อมูล'}${firstIssues ? `\n\n${firstIssues}` : ''}`);
            }
            alert(`ส่ง FDH สำเร็จ\nBatch: ${result.batchUid}\n${result.submittedVisits} visits / ${result.submittedFiles?.length || 0} files`);
            setIsPreviewOpen(false);
        } catch {
            alert('เชื่อมต่อเซิร์ฟเวอร์เพื่อส่ง FDH API ไม่สำเร็จ');
        } finally {
            setSubmitting(false);
        }
    };

    const readyCount = scopedData.filter(isReadyForExportFund).length;
    const pendingCount = scopedData.length - readyCount;
    // ใช้ชุดเดียวกันทั้งจำนวนบนปุ่มและรายการที่แก้จริง
    const autoFixableVisits = filtered.filter((item) => Boolean(item.can_auto_fix));
    const exportVisitCount = getReadyVns().length;
    const selectedVisibleCount = selectedVns.filter((vn) => filtered.some((item) => item.vn === vn && isSelectableForExport(item))).length;
    const visibleReadyCount = filtered.filter(isReadyForExportFund).length;
    const visiblePendingCount = filtered.length - visibleReadyCount;
    const visibleAlreadySentCount = filtered.filter((item) => isReadyForExportFund(item) && hasFdhSubmission(item)).length;
    const failedFdhCount = scopedData.filter(isFailedFdhSubmission).length;
    const notSubmittedFdhCount = scopedData.filter((item) => !hasFdhSubmission(item)).length;
    const submittedFdhCount = scopedData.length - notSubmittedFdhCount;

    const clearListFilters = () => {
        setWaitingApproveOnly(false);
        setExportFund(ALL_SPECIAL_FUNDS);
        setSelectedPttypes([]);
        setStatusFilter('all');
        setFdhStatusFilter('all');
        setSearchTerm('');
        setConfirmResend(false);
        setSelectedVns([]);
        setPreviewValidation(null);
    };

    const pager = usePager(filtered, [startDate, endDate, statusFilter, waitingApproveOnly, fdhStatusFilter, selectedPttypes.join(','), searchTerm, importedGroupFilter, incomingTargetVns.length, exportFund].join('|'));
    const isStaleRange = Boolean(loadedRange) && (loadedRange?.startDate !== startDate || loadedRange?.endDate !== endDate);
    const batchCount = exportVisitCount > 500 && autoSplitBatches ? Math.ceil(exportVisitCount / 500) : 1;

    return (
        <div className="page-container wp">
            <WorkHead title="ส่งออกผู้ป่วยนอก (OPD 16 แฟ้ม)" subtitle="เลือก VN ที่พร้อมส่ง ตรวจข้อมูล แล้วดาวน์โหลดหรือส่ง FDH">
                <button type="button" className="wp-button" onClick={handleExportCSV} disabled={loading || Boolean(error)}>CSV</button>
                <button type="button" className="wp-button" onClick={handleExportExcel} disabled={loading || Boolean(error)}>Excel</button>
            </WorkHead>

            {dashboardContextItems.length > 0 && (
                <Notice
                    title="เปิดมาจากหน้าอื่นหรือไฟล์นำเข้า"
                    detail={dashboardContextItems.join(' · ')}
                    actions={<button type="button" className="wp-button is-small" onClick={() => setDashboardContextItems([])}>ซ่อน</button>}
                />
            )}

            {incomingTargetVns.length > 0 && (
                <Notice
                    title={`แสดงเฉพาะ ${incomingTargetVns.length} วิสิตที่เลือกส่งต่อมา`}
                    detail="ล็อกไว้เพื่อไม่ให้วิสิตอื่นถูกส่งออกไปด้วย"
                    actions={
                        <button
                            type="button"
                            className="wp-button is-small"
                            onClick={() => {
                                setIncomingTargetVns([]);
                                setImportedMetaByVn({});
                                setImportedGroupFilter('ALL');
                                setForceUuc2(false);
                                fetchEligibleData({ targetVns: [] });
                            }}
                        >
                            ปลดล็อก (แสดงทั้งหมด)
                        </button>
                    }
                >
                    {hasImportedEclaimMeta && importedGroups.length > 0 && (
                        <div className="wp-chips" role="group" aria-label="กรองกลุ่มติด C / DENY จากไฟล์">
                            <button type="button" aria-pressed={importedGroupFilter === 'ALL'} onClick={() => setImportedGroupFilter('ALL')}>ทั้งหมด ({importedRowsList.length})</button>
                            {importedGroups.map((grp) => {
                                const codes = grp.key.replace(/^DENY:/, '').split(/[,;/\s]+/).map((s) => s.trim()).filter(Boolean);
                                const tooltip = codes.map((c) => repErrorCatalog[c] ? `${c}: ${repErrorCatalog[c].description}` : '').filter(Boolean).join(' | ');
                                return (
                                    <button key={grp.key} type="button" title={tooltip || grp.label} aria-pressed={importedGroupFilter === grp.key} onClick={() => setImportedGroupFilter(grp.key)}>
                                        {grp.label} ({grp.count})
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </Notice>
            )}

            {(waitingApproveRows.length > 0 || waitingApproveOnly) && (
                <Notice
                    tone="warning"
                    title={`OFC รอ Approve code ${waitingApproveRows.length} รายการ`}
                    detail="ยังไม่ถูกส่งออกจนกว่าจะนำเข้าและบันทึกรหัส"
                    actions={<>
                        <button className="wp-button is-small" type="button" onClick={() => { setWaitingApproveOnly(!waitingApproveOnly); setFdhStatusFilter('all'); setSearchTerm(''); setSelectedVns([]); }}>{waitingApproveOnly ? 'กลับดูรายการทั้งหมด' : 'ดูรายการรอ Approve'}</button>
                        <button className="wp-button is-small" type="button" onClick={downloadWaitingApprove}>ดาวน์โหลดรายการรอ</button>
                        <button className="wp-button is-small" type="button" onClick={() => window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'ktbApproveCode' } }))}>นำเข้า Approve code</button>
                    </>}
                />
            )}

            <div className="wp-panel">
                <div className="wp-toolbar">
                    <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
                    <div className="wp-actions">
                        <button type="button" className="wp-button is-primary" onClick={() => fetchEligibleData()} disabled={loading || exporting || ipdAuthenSyncing}>{loading ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูล'}</button>
                        <button type="button" className="wp-button" onClick={() => fetchEligibleData({ forceIpdAuthen: true })} disabled={loading || exporting || ipdAuthenSyncing}>{ipdAuthenSyncing ? 'กำลังตรวจ Authen IPD...' : 'ตรวจ Authen IPD ใหม่'}</button>
                        <label className="wp-button" title="นำเข้าไฟล์ Excel จากหน้า Data Sheet 0 หรือไฟล์รายการ VN เพื่อเลือกส่งออกเฉพาะรายที่มีใน Excel">
                            นำเข้า Excel
                            <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void handleExcelImportVns(e)} />
                        </label>
                    </div>
                </div>

                <div className="wp-filters">
                    <Field label="ค้นหา VN / HN / ชื่อ / Diag">
                        <input type="search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                    </Field>

                    <Field label="กองทุนที่จะส่งออก">
                        <select
                            value={exportFund}
                            onChange={(event) => {
                                setExportFund(event.target.value);
                                setSelectedVns([]);
                                setPreviewValidation(null);
                            }}
                        >
                            <option value={ALL_SPECIAL_FUNDS}>ทุกกองทุน / ทุก Visit ({data.length})</option>
                            {specialFundOptions.map((fund) => (
                                <option key={fund.name} value={fund.name}>
                                    {fund.name} (พร้อมส่ง {fund.ready} / รอแก้ {fund.pending})
                                </option>
                            ))}
                        </select>
                    </Field>

                    <div className={`wp-field fdh-filter-pttype-group${isPttypeDropdownOpen ? ' fdh-filter-pttype-group--open' : ''}`} ref={pttypeDropdownRef}>
                        <span>สิทธิการรักษา</span>
                        <button type="button" className="wp-select" onClick={() => setIsPttypeDropdownOpen((prev) => !prev)} aria-expanded={isPttypeDropdownOpen}>
                            <span>
                                {selectedPttypes.length === 0
                                    ? `ทุกสิทธิ (${pttypeOptions.length} สิทธิ์)`
                                    : selectedPttypes.length === 1
                                        ? selectedPttypes[0]
                                        : `เลือก ${selectedPttypes.length} สิทธิการรักษา`}
                            </span>
                            <span aria-hidden="true">{isPttypeDropdownOpen ? '▴' : '▾'}</span>
                        </button>

                        {isPttypeDropdownOpen && (
                            <div className="fdh-checklist-popover" role="dialog" aria-label="เลือกสิทธิการรักษา">
                                <div className="fdh-checklist-header">
                                    <div className="fdh-checklist-header-title">
                                        <strong>เลือกสิทธิการรักษา</strong>
                                        <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>
                                            ({selectedPttypes.length > 0 ? `เลือก ${selectedPttypes.length}/${pttypeOptions.length} สิทธิ์` : 'ทุกสิทธิ์'})
                                        </span>
                                    </div>
                                    <div className="fdh-checklist-actions">
                                        {selectedPttypes.length > 0 && (
                                            <button
                                                type="button"
                                                className="btn btn-secondary fdh-checklist-btn-xs"
                                                onClick={handleClearPttypes}
                                            >
                                                ล้างเลือก
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="btn btn-secondary fdh-checklist-btn-xs"
                                            onClick={handleSelectAllPttypes}
                                        >
                                            ทุกสิทธิ์
                                        </button>
                                    </div>
                                </div>

                                {pttypeOptions.length > 5 && (
                                    <div className="fdh-checklist-search">
                                        <input
                                            type="text"
                                            className="form-control fdh-checklist-search-input"
                                            placeholder="🔍 ค้นหารหัส หรือชื่อสิทธิ์..."
                                            value={pttypeSearchQuery}
                                            onChange={(e) => setPttypeSearchQuery(e.target.value)}
                                        />
                                    </div>
                                )}

                                <div className="fdh-checklist-list">
                                    <label className={`fdh-checklist-item${selectedPttypes.length === 0 ? ' fdh-checklist-item--selected' : ''}`}>
                                        <input
                                            type="checkbox"
                                            checked={selectedPttypes.length === 0}
                                            onChange={() => handleClearPttypes()}
                                        />
                                        <div className="fdh-checklist-item-body">
                                            <div className="fdh-checklist-item-name">
                                                <strong>ทุกสิทธิการรักษา (ทั้งหมด)</strong>
                                            </div>
                                            <div className="fdh-checklist-item-meta">
                                                <span className="badge badge-primary">{fundFilteredData.length} visit</span>
                                            </div>
                                        </div>
                                    </label>

                                    <div className="fdh-checklist-divider" />

                                    {displayedPttypeOptions.map((opt) => {
                                        const isChecked = selectedPttypes.includes(opt.key);
                                        return (
                                            <label
                                                key={opt.key}
                                                className={`fdh-checklist-item${isChecked ? ' fdh-checklist-item--selected' : ''}`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => handleTogglePttype(opt.key)}
                                                />
                                                <div className="fdh-checklist-item-body">
                                                    <div className="fdh-checklist-item-name">{opt.key}</div>
                                                    <div className="fdh-checklist-item-meta">
                                                        <span className="badge badge-primary">{opt.total} visit</span>
                                                        <span className="badge badge-success">พร้อม {opt.ready}</span>
                                                        {opt.pending > 0 && (
                                                            <span className="badge badge-warning">รอแก้ {opt.pending}</span>
                                                        )}
                                                    </div>
                                                </div>
                                            </label>
                                        );
                                    })}

                                    {displayedPttypeOptions.length === 0 && (
                                        <div className="fdh-checklist-empty">
                                            ไม่พบสิทธิการรักษาที่ตรงกับคำค้น
                                        </div>
                                    )}
                                </div>

                                <div className="fdh-checklist-footer">
                                    <button
                                        type="button"
                                        className="btn btn-primary fdh-checklist-done-btn"
                                        onClick={() => setIsPttypeDropdownOpen(false)}
                                    >
                                        ✓ เรียบร้อย ({selectedPttypes.length > 0 ? `เลือก ${selectedPttypes.length} สิทธิ์` : 'ทุกสิทธิ์'})
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    <Field label="สถานะการส่ง FDH">
                        <select
                            value={fdhStatusFilter}
                            onChange={(event) => {
                                const nextFilter = event.target.value as FdhStatusFilter;
                                setFdhStatusFilter(nextFilter);
                                setSelectedVns([]);
                                setPreviewValidation(null);
                                if (nextFilter === 'failed') {
                                    setConfirmResend(true);
                                    setStatusFilter('ready');
                                } else if (nextFilter === 'not-submitted') {
                                    setConfirmResend(false);
                                }
                            }}
                        >
                            <option value="all">ทุกสถานะ ({scopedData.length})</option>
                            <option value="not-submitted">ยังไม่ส่ง / ไม่พบใน FDH ({notSubmittedFdhCount})</option>
                            <option value="failed">ประมวลผลไม่ผ่าน — ส่งซ้ำ ({failedFdhCount})</option>
                            <option value="submitted">เคยส่ง / มีสถานะ FDH ({submittedFdhCount})</option>
                        </select>
                    </Field>

                    <Field label="มาตรฐานส่งออก">
                        <select
                            value={exportProfile}
                            onChange={(event) => {
                                setExportProfile(event.target.value as FdhExportProfile);
                                setPreviewValidation(null);
                            }}
                        >
                            <option value="standard">FDH 16 แฟ้มทั่วไป</option>
                            <option value="fwf-migrants">FWF Migrants (แรงงานต่างด้าว)</option>
                        </select>
                    </Field>
                </div>

                <details className="wp-details">
                    <summary>เงื่อนไขกองทุนและเกณฑ์ตรวจสอบ OPD</summary>
                    <div><FundEligibilityRules /></div>
                </details>
            </div>

            {isStaleRange && !loading && (
                <Notice
                    tone="warning"
                    title="เปลี่ยนวันที่แล้ว แต่ยังไม่ได้ดึงข้อมูล"
                    detail={`รายการด้านล่างยังเป็นของ ${formatThaiShortDate(loadedRange?.startDate)} ถึง ${formatThaiShortDate(loadedRange?.endDate)}`}
                />
            )}
            {fdhStatusFilter === 'failed' && (
                <Notice title="เปิด “ยืนยันส่งซ้ำ” ให้แล้ว" detail="เลือกได้เฉพาะรายการไม่ผ่านที่ข้อมูลพร้อมส่ง" />
            )}
            {(ipdAuthenSyncing || ipdAuthenNotice) && (
                <Notice tone={ipdAuthenNotice?.type === 'warning' ? 'warning' : 'info'} title={ipdAuthenSyncing ? 'กำลังตรวจสอบและนำเข้า Authen Code ของผู้ป่วยในก่อนส่ง FDH...' : ipdAuthenNotice?.text} />
            )}
            {fixAlert && <Notice tone={fixAlert.type === 'success' ? 'success' : 'danger'} title={fixAlert.message} />}
            {error && <Notice tone="danger" title="ดึงข้อมูลไม่สำเร็จ" detail={error} />}

            {loading && (
                <div className="wp-panel">
                    <div className="loading-container">
                        <div className="spinner" />
                        <span>กำลังตรวจสอบสถานะการเบิกจ่าย...</span>
                    </div>
                </div>
            )}

            {!loading && !error && (
                <div className="wp-panel">
                    <CountTabs
                        label="ความพร้อม"
                        value={statusFilter}
                        onChange={(next) => { setWaitingApproveOnly(false); setStatusFilter(next); }}
                        items={[
                            { key: 'all', label: 'ทั้งหมด', count: scopedData.length },
                            { key: 'ready', label: 'พร้อมส่ง', count: readyCount },
                            { key: 'pending', label: 'รอแก้ไข', count: pendingCount, tone: 'warning' },
                        ]}
                    />
                    <div className="wp-listbar">
                        <div>
                            แสดง <strong>{filtered.length.toLocaleString()}</strong> จาก <strong>{scopedData.length.toLocaleString()}</strong> รายการ
                            {searchTerm && ` · พร้อมส่ง ${visibleReadyCount} · รอแก้ ${visiblePendingCount}`}
                            {!confirmResend && visibleAlreadySentCount > 0 && ` · ไม่รวม ${visibleAlreadySentCount} รายการที่มีสถานะ FDH แล้วในชุดส่ง`}
                        </div>
                        <div className="wp-actions">
                            {autoFixableVisits.length > 0 && (
                                <button type="button" className="wp-button is-small" onClick={handleBatchAutoFix} disabled={batchFixing || fixingVn !== null}>
                                    {batchFixing ? 'กำลังแก้ไข...' : `แก้ไข Auto (${autoFixableVisits.length} รายการ)`}
                                </button>
                            )}
                            <button
                                type="button"
                                className="wp-button is-small"
                                onClick={clearListFilters}
                                disabled={!waitingApproveOnly && exportFund === ALL_SPECIAL_FUNDS && selectedPttypes.length === 0 && statusFilter === 'all' && fdhStatusFilter === 'all' && !searchTerm}
                            >
                                ล้างตัวกรอง
                            </button>
                        </div>
                    </div>
                    <div ref={visitTableScrollRef} className="wp-table-wrap">
                        <table className="wp-table">
                            <thead>
                                <tr>
                                    <th>
                                        <input
                                            type="checkbox"
                                            aria-label="เลือกทั้งหมด"
                                            checked={selectedVns.length > 0 && selectedVns.length === filtered.filter(isSelectableForExport).length}
                                            onChange={handleSelectAll}
                                            disabled={filtered.filter(isSelectableForExport).length === 0}
                                        />
                                    </th>
                                    <th>VN / HN</th>
                                    {exportProfile === 'fwf-migrants' && <th>FCode (FDH-Migrants)</th>}
                                    <th>ผู้ป่วย / สิทธิ์</th>
                                    <th>วันที่</th>
                                    <th>CID</th>
                                    <th>Diag</th>
                                    <th className="is-right">ยอดเงิน</th>
                                    <th>Authen Code</th>
                                    <th>ปิดสิทธิ (EP)</th>
                                    <th>สถานะกองทุน (สปสช.)</th>
                                    {hasImportedEclaimMeta && <th>ติด C / DENY (ไฟล์นำเข้า)</th>}
                                    <th>สถานะ FDH</th>
                                    <th>สถานะส่งออก</th>
                                </tr>
                            </thead>
                            <tbody>
                                {pager.pageRows.map((item) => {
                                    const logic = evaluateBillingLogic(item);
                                    const isOfcOrLgo = isOfcOrLgoVisit(item, logic);
                                    const isOfcOnly = isOfcOrLgo && !isLgoVisit(item);
                                    const readyForSelectedFund = isReadyForExportFund(item);
                                    const fdhStatus = String(item.fdh_status_label || '').trim();
                                    const fdhStatusText = `${fdhStatus} ${item.fdh_error_code || ''}`.trim();
                                    const fdhTone = /ประมวลผลไม่ผ่าน|ไม่ผ่าน|reject|deny|failed|error/i.test(fdhStatusText)
                                        ? 'danger'
                                        : /ผ่าน|สำเร็จ|accepted|approved|อนุมัติ/i.test(fdhStatusText)
                                            ? 'success'
                                            : fdhStatus
                                                ? 'info'
                                                : 'neutral';
                                    const specialFundNotes = logic.specialFundNotes.filter((note) => !note.includes('ปิดสิทธิ'));
                                    const epNotes = logic.specialFundNotes.filter((note) => note.includes('ปิดสิทธิ'));
                                    const specialSummary = logic.matchedFund
                                        ? 'เข้าเงื่อนไขกองทุนพิเศษ'
                                        : logic.incompleteFund
                                            ? 'ใกล้เข้าเงื่อนไขกองทุนพิเศษ'
                                            : '';
                                    const fundSecondaryText = [specialSummary, ...specialFundNotes, ...epNotes].filter(Boolean).join(' • ');
                                    const imported = importedMetaByVn[item.vn];
                                    const isDeny = imported?.verifyDetail.toUpperCase() === 'DENY';
                                    const importedDescriptions = imported
                                        ? Array.from(new Set([
                                            ...imported.verifyDetail.split(/[,;/\s]+/).map((s) => s.trim()).filter((s) => s && s.toUpperCase() !== 'DENY'),
                                            ...imported.denyCodes,
                                        ])).map((code) => repErrorCatalog[code]?.description).filter(Boolean).slice(0, 2).join(' / ')
                                        : '';
                                    return (
                                        <tr key={item.vn} className={selectedVns.includes(item.vn) ? 'is-selected' : ''}>
                                            <td data-label="เลือก">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`เลือก VN ${item.vn}`}
                                                    checked={selectedVns.includes(item.vn)}
                                                    onChange={() => handleSelect(item.vn)}
                                                    disabled={!isSelectableForExport(item)}
                                                    title={!readyForSelectedFund
                                                        ? 'ข้อมูลยังไม่พร้อมส่ง'
                                                        : isFailedFdhSubmission(item)
                                                            ? 'FDH ประมวลผลไม่ผ่าน สามารถเลือกเพื่อส่งใหม่ได้'
                                                            : hasFdhSubmission(item) && !confirmResend
                                                                ? 'รายการนี้มีสถานะ FDH แล้ว หากต้องการเลือกให้กด “ยืนยันส่งซ้ำ”'
                                                                : undefined}
                                                />
                                            </td>
                                            <td data-label="VN / HN" className="is-nowrap"><span className="wp-code">{item.vn}</span><small>HN {item.hn}</small></td>
                                            {exportProfile === 'fwf-migrants' && (
                                                <td data-label="FCode">
                                                    <div className="wp-field">
                                                        <input
                                                            value={fcodeByHn[item.hn] || ''}
                                                            onChange={(event) => setFcodeByHn((current) => ({ ...current, [item.hn]: event.target.value.trim() }))}
                                                            placeholder="กรอก FCode"
                                                            maxLength={16}
                                                            aria-label={`FCode ของ HN ${item.hn}`}
                                                            style={{ minWidth: 140 }}
                                                        />
                                                    </div>
                                                </td>
                                            )}
                                            <td data-label="ผู้ป่วย / สิทธิ์" className="is-name"><span>{item.patientName}</span><small>{item.fund}</small></td>
                                            <td data-label="วันที่" className="is-nowrap"><span>{formatThaiShortDate(item.serviceDate)}</span></td>
                                            <td data-label="CID">{item.has_cid ? <span className="wp-yes">✓</span> : <span className="wp-no">✗</span>}</td>
                                            <td data-label="Diag" className="is-nowrap">{item.has_diagnosis ? <span className="wp-code">{item.main_diag}</span> : <span className="wp-no">✗</span>}</td>
                                            <td data-label="ยอดเงิน" className="is-right">
                                                {item.has_receipt
                                                    ? <strong>{Number(item.total_price).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                                    : <span className="wp-no">✗</span>}
                                            </td>
                                            <td data-label="Authen Code">
                                                {isLgoVisit(item) ? (
                                                    item.approve_code || item.authen_code
                                                        ? <span className="wp-code">{item.approve_code ?? item.authen_code}</span>
                                                        : <span className="wp-number" title="สิทธิ LGO ไม่ต้องมี approve code">-</span>
                                                ) : isOfcOrLgo ? (
                                                    hasApproveCode(item.approve_code ?? item.authen_code)
                                                        ? <><span className="wp-code">{item.approve_code ?? item.authen_code}</span><small>Approve code</small></>
                                                        : <Pill tone="warning">รอ Approve code</Pill>
                                                ) : item.authen_code ? (
                                                    <span className="wp-code">{item.authen_code}</span>
                                                ) : item.an ? (
                                                    <Pill tone="warning">ยังไม่พบ</Pill>
                                                ) : item.has_authen ? <span className="wp-yes">✓</span> : <span className="wp-number">-</span>}
                                            </td>
                                            <td data-label="ปิดสิทธิ (EP)">
                                                {item.has_close
                                                    ? <span className="wp-yes">✓</span>
                                                    : item.palliative_authen_ready
                                                        ? <Pill tone="success">Authen ผ่าน</Pill>
                                                        : isOfcOnly
                                                            ? <span className="wp-number">ไม่จำเป็น</span>
                                                            : <span className="wp-no">✗</span>}
                                            </td>
                                            <td data-label="สถานะกองทุน" className="is-wide">
                                                <span>{logic.billingStatusLabel}</span>
                                                <small className={fundSecondaryText ? (logic.matchedFund ? 'is-success' : 'is-warning') : ''}>{fundSecondaryText || '—'}</small>
                                                {forceUuc2 && <small className="is-danger">ส่งออกเป็น UUC2 (ไม่ประสงค์เบิก)</small>}
                                            </td>
                                            {hasImportedEclaimMeta && (
                                                <td data-label="ติด C / DENY" className="is-wide">
                                                    {!imported ? <span className="wp-number">-</span> : <>
                                                        <Pill tone={isDeny ? 'danger' : 'warning'}>{imported.primaryGroupLabel}</Pill>
                                                        {imported.denyWarning && !isDeny && <small className="is-danger">Deny/Warn: {imported.denyCodes.join(', ') || imported.denyWarning}</small>}
                                                        {importedDescriptions && <small>{importedDescriptions}</small>}
                                                        <small>{[imported.repNo && `REP ${imported.repNo}`, imported.dataStatus && `สถานะข้อมูล: ${imported.dataStatus}`].filter(Boolean).join(' • ')}</small>
                                                    </>}
                                                </td>
                                            )}
                                            <td data-label="สถานะ FDH" className="is-status">
                                                <Pill tone={fdhTone}>{fdhStatus || 'ยังไม่พบข้อมูล FDH'}</Pill>
                                                {item.fdh_error_code && <small className="is-danger">รหัสผิดพลาด: {item.fdh_error_code}</small>}
                                                {(item.fdh_claim_code || item.fdh_sent_at || item.fdh_updated_at) && (
                                                    <small>{[item.fdh_claim_code && `Claim: ${item.fdh_claim_code}`, item.fdh_sent_at || item.fdh_updated_at].filter(Boolean).join(' • ')}</small>
                                                )}
                                            </td>
                                            <td data-label="สถานะส่งออก" className="is-status">
                                                {isWaitingOfcApprove(item) ? (
                                                    <Pill tone="warning">รอ Approve code OFC</Pill>
                                                ) : exportFund !== ALL_SPECIAL_FUNDS && !readyForSelectedFund ? (
                                                    <><Pill tone="warning">รอแก้เงื่อนไขกองทุน</Pill><small className="is-danger">{exportFund}</small></>
                                                ) : item.status === 'ready' ? (
                                                    <Pill tone="success">พร้อมส่ง</Pill>
                                                ) : item.status === 'pending' ? (
                                                    <>
                                                        <Pill tone="warning">{isOfcOnly ? 'รอแก้ไข' : 'รอแก้ไข / รอปิดสิทธิ'}</Pill>
                                                        <small className="is-danger">ต้องแก้: {item.missing.join(', ')}</small>
                                                        {item.can_auto_fix && (
                                                            <button type="button" className="wp-button is-small" onClick={() => handleSingleAutoFix(item)} disabled={fixingVn === item.vn || batchFixing} title="แก้ไขข้อมูล HOSxP อัตโนมัติ">
                                                                {fixingVn === item.vn ? 'กำลังแก้...' : 'แก้ไข Auto'}
                                                            </button>
                                                        )}
                                                    </>
                                                ) : (
                                                    <Pill tone="danger">UUC2 ไม่ประสงค์เบิก</Pill>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {filtered.length === 0 && <div className="wp-empty">ไม่พบข้อมูล Visit ตามช่วงวันที่และตัวกรองที่เลือก</div>}
                    <Pager {...pager} />
                </div>
            )}

            {!loading && !error && (
                <div className="wp-submit no-print" role="region" aria-label="คำสั่งส่งออก OPD">
                    <strong>
                        เลือกส่ง {exportVisitCount.toLocaleString()} VN{batchCount > 1 && ` · ${batchCount} ชุด`}
                        {selectedVisibleCount === 0 && exportVisitCount > 0 && <small>ทุกรายการที่พร้อมส่งตามตัวกรอง (รวมทุกหน้า)</small>}
                        {waitingApproveRows.length > 0 && <small>คงคิวรอ Approve code {waitingApproveRows.length} รายการ</small>}
                    </strong>
                    <label className="wp-check" title="เปิดเพื่อเลือกรายการที่เคยส่งสำเร็จหรือมีสถานะ FDH แล้ว">
                        <input
                            type="checkbox"
                            checked={confirmResend}
                            onChange={(event) => {
                                setConfirmResend(event.target.checked);
                                setSelectedVns([]);
                                setPreviewValidation(null);
                            }}
                        />
                        ยืนยันส่งซ้ำ
                    </label>
                    <label className={`wp-check${forceUuc2 ? ' is-on' : ''}`} title="บังคับค่า UUC = 2 (ไม่ประสงค์เบิก) ในแฟ้ม OPD ทุก Visit ที่ส่งออกหรือตรวจสอบ">
                        <input
                            type="checkbox"
                            checked={forceUuc2}
                            onChange={(event) => {
                                setForceUuc2(event.target.checked);
                                setPreviewValidation(null);
                            }}
                        />
                        ส่งเป็น UUC2 (ไม่ประสงค์เบิก)
                    </label>
                    <label className="wp-check" title="แบ่งเป็นชุดย่อยชุดละไม่เกิน 500 รายการ เพื่อไม่ให้ขนาดไฟล์เกิน 50 MB ตามกฎของระบบ FDH">
                        <input type="checkbox" checked={autoSplitBatches} onChange={(event) => setAutoSplitBatches(event.target.checked)} />
                        แบ่งชุดละ 500
                    </label>
                    <label className="wp-check" title="ใส่ชื่อฟิลด์ในแถวแรกของไฟล์ TXT">
                        <input type="checkbox" checked={exportWithHeader} onChange={(event) => setExportWithHeader(event.target.checked)} />
                        มีหัวคอลัมน์ใน TXT
                    </label>
                    <div className="wp-actions">
                        <button className="wp-button" type="button" onClick={handlePreviewData} disabled={isLoadingPreview || exportVisitCount === 0}>
                            {isLoadingPreview ? 'กำลังตรวจ...' : 'ตรวจก่อนส่ง (Preflight)'}
                        </button>
                        <button className="wp-button" type="button" onClick={handleExportZip} disabled={exporting || exportVisitCount === 0}>
                            {exporting ? 'กำลังสร้าง ZIP...' : `ดาวน์โหลด 16 แฟ้ม${forceUuc2 ? ' (UUC2)' : ''}`}
                        </button>
                        <button className={`wp-button ${forceUuc2 ? 'is-danger' : 'is-primary'}`} type="button" onClick={handleSubmitFdhApi} disabled={submitting || exportVisitCount === 0}>
                            {submitting ? 'กำลังส่ง...' : `ส่ง FDH${forceUuc2 ? ' (UUC2)' : ''}`}
                        </button>
                    </div>
                </div>
            )}
            <FDHPreviewModal
                isOpen={isPreviewOpen}
                onClose={() => setIsPreviewOpen(false)}
                data={previewData}
                validation={previewValidation}
                onDownload={handleExportZip}
                isDownloading={exporting}
                onSubmit={handleSubmitFdhApi}
                isSubmitting={submitting}
                exportRequest={previewExportRequest}
            />
        </div>
    );
};
