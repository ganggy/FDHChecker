import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  arTrialBalanceApi,
  type AccountSubledgerDetail,
  type ArAgingReport,
  type AutoMatchBatchHistoryRow,
  type AutoMatchSummary,
  type CounterpartyStatementGroup,
  type CounterpartyStatementReport,
  type HosxpHistoryPreviewItem,
  type Official54RollupReport,
  type TrialBalanceManualEntryType,
  type TrialBalanceMeta,
  type TrialBalancePeriodDetail,
  type WorkbookPreviewResponse,
} from '../services/arTrialBalanceApi';
import { fetchMe } from '../services/authService';
import { consumeArTabIntent, navigateToArPage } from '../utils/navigationState';
import { OfficialReceivablePage } from './OfficialReceivablePage';
import { ReceivableStandardReportPage } from './ReceivableStandardReportPage';
import './ArTrialBalancePage.css';

type ActiveTab = 'trialBalance' | 'subledger' | 'opening' | 'autoMatch' | 'reports' | 'manual';
type ReportSubTab = 'rollup54' | 'aging' | 'official4' | 'standard6';

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

const formatMoney = (val: number | null | undefined): string =>
  Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatMoneyOrBlank = (val: number | null | undefined): string => {
  const num = Number(val || 0);
  if (Math.abs(num) < 0.005) return '';
  return formatMoney(num);
};

const formatThaiDate = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const m = Number(parts[1]);
  return `${Number(parts[2])} ${THAI_MONTHS_SHORT[m - 1] || parts[1]} ${Number(parts[0]) + 543}`;
};

const formatThaiDateTime = (iso?: string | null): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getDate()} ${THAI_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear() + 543} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const currentMonthYm = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ENTRY_TYPE_LABELS: Record<TrialBalanceManualEntryType, string> = {
  CAPITATION_CLEAR: 'ตัดเหมา/ปรับปรุงสิ้นเดือน',
  MANUAL_DEBIT: 'ปรับปรุงเพิ่ม (Dr.)',
  MANUAL_CREDIT: 'ปรับปรุงลด (Cr.)',
  UNMATCHED_CLEAR: 'ตัดยอดยกมารอแจกแจง (Cr.)',
};

const ORIGIN_LABELS: Record<string, string> = {
  OPENING_IMPORT: 'นำเข้ายกมา (Excel)',
  OPENING_HOSXP: 'ดึงย้อนหลัง (HOSxP)',
  MONTHLY_POSTING: 'ตั้งใหม่ระหว่างเดือน',
};

const DR_SOURCE_LABELS: Record<string, string> = {
  MONTHLY_SUBLEDGER: 'ตั้งลูกหนี้รายเดือน (สมุดคุมรายตัว)',
  POSTING_PERIOD: 'งวดตั้งลูกหนี้เดิม',
  HOSXP_LIVE: 'ดึงสดจาก HOSxP',
  NONE: 'ยังไม่พบรายการ Dr.',
};

const getExcelCell = (row: Record<string, unknown>, candidates: string[]): unknown => {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const target = candidate.toLowerCase().replace(/\s+/g, '');
    for (const [k, v] of entries) {
      const norm = k.toLowerCase().replace(/\s+/g, '');
      if ((norm === target || norm.includes(target)) && v !== undefined && v !== null && String(v).trim() !== '') {
        return v;
      }
    }
  }
  return undefined;
};

const parseNum = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v ?? '').replace(/[,\s฿]/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
};

export const ArTrialBalancePage: React.FC = () => {
  const [meta, setMeta] = useState<TrialBalanceMeta | null>(null);
  const [periodYm, setPeriodYm] = useState<string>(currentMonthYm());
  const [detail, setDetail] = useState<TrialBalancePeriodDetail | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('trialBalance');
  const [reportSubTab, setReportSubTab] = useState<ReportSubTab>('rollup54');
  const [isAdminUser, setIsAdminUser] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Sub-ledger state
  const [selectedAccount, setSelectedAccount] = useState<string>('');
  const [subledger, setSubledger] = useState<AccountSubledgerDetail | null>(null);
  const [subledgerLoading, setSubledgerLoading] = useState(false);
  const [subledgerSearch, setSubledgerSearch] = useState('');

  // Opening balance inline edits
  const [openingDraft, setOpeningDraft] = useState<Record<string, string>>({});
  const openingControlInputRef = useRef<HTMLInputElement>(null);
  const openingSubledgerInputRef = useRef<HTMLInputElement>(null);
  const multiSheetWorkbookInputRef = useRef<HTMLInputElement>(null);

  // Multi-sheet hospital AR workbook preview state
  const [workbookRawPayload, setWorkbookRawPayload] = useState<{
    fileName: string;
    sheets: Array<{ sheetName: string; rows: unknown[][] }>;
  } | null>(null);
  const [workbookOverrides, setWorkbookOverrides] = useState<Record<string, string>>({});
  const [workbookPreview, setWorkbookPreview] = useState<WorkbookPreviewResponse | null>(null);
  const [workbookUpdateOpening, setWorkbookUpdateOpening] = useState(false);
  const [showWorkbookAnomalies, setShowWorkbookAnomalies] = useState(false);

  // Phase 2: Auto-Match REP/STM state
  const [autoMatchAccount, setAutoMatchAccount] = useState('');
  const [autoMatchSourceMode, setAutoMatchSourceMode] = useState<'BOTH' | 'STM' | 'REP'>('BOTH');
  const [autoMatchDateDiff, setAutoMatchDateDiff] = useState(1);
  const [autoMatchResult, setAutoMatchResult] = useState<AutoMatchSummary | null>(null);
  const [autoMatchSelected, setAutoMatchSelected] = useState<Record<number, boolean>>({});
  const [autoMatchCloseUnder, setAutoMatchCloseUnder] = useState(true);
  const [autoMatchBatches, setAutoMatchBatches] = useState<AutoMatchBatchHistoryRow[]>([]);
  const [autoMatchBatchesLoading, setAutoMatchBatchesLoading] = useState(false);

  // Unified Reports Hub: Official 54 Roll-up state
  const [rollupReport, setRollupReport] = useState<Official54RollupReport | null>(null);
  const [compareHosxp, setCompareHosxp] = useState(false);
  const [rollupLoading, setRollupLoading] = useState(false);
  const [expandedRollupCodes, setExpandedRollupCodes] = useState<Record<string, boolean>>({});

  // Admin Period Reset state
  const [resetScope, setResetScope] = useState<'POSTING_AND_MANUAL' | 'FULL_PERIOD_INCLUDING_OPENING'>('POSTING_AND_MANUAL');
  const [resetConfirmYm, setResetConfirmYm] = useState('');
  const [resetReason, setResetReason] = useState('');

  // Phase 2: Cross-Account Reclassification state (in Subledger tab)
  const [reclassSelectedIds, setReclassSelectedIds] = useState<Record<number, boolean>>({});
  const [reclassTargetAccount, setReclassTargetAccount] = useState('');
  const [reclassDocNo, setReclassDocNo] = useState('');
  const [reclassReason, setReclassReason] = useState('');

  // Phase 3: AR Aging & Counterparty Statement state
  const [agingCategory, setAgingCategory] = useState<'ALL' | 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL'>('ALL');
  const [agingOnlyAnomalies, setAgingOnlyAnomalies] = useState(false);
  const [agingReport, setAgingReport] = useState<ArAgingReport | null>(null);
  const [counterpartyReport, setCounterpartyReport] = useState<CounterpartyStatementReport | null>(null);
  const [agingLoading, setAgingLoading] = useState(false);

  // HOSxP historical pull state
  const [hosxpStart, setHosxpStart] = useState('2026-07-01');
  const [hosxpEnd, setHosxpEnd] = useState('2026-08-31');
  const [hosxpAccount, setHosxpAccount] = useState('');
  const [hosxpScope, setHosxpScope] = useState<'ALL' | 'OPD' | 'IPD'>('ALL');
  const [hosxpPreview, setHosxpPreview] = useState<HosxpHistoryPreviewItem[]>([]);
  const [hosxpSelectedKeys, setHosxpSelectedKeys] = useState<Set<string>>(new Set());

  // Manual entry form
  const [manualAccount, setManualAccount] = useState('1102050101.201');
  const [manualType, setManualType] = useState<TrialBalanceManualEntryType>('MANUAL_CREDIT');
  const [manualAmount, setManualAmount] = useState('');
  const [manualDate, setManualDate] = useState('');
  const [manualRefNo, setManualRefNo] = useState('');
  const [manualDesc, setManualDesc] = useState('');

  // Unlock modal
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');

  const syncDraftFromDetail = useCallback((d: TrialBalancePeriodDetail) => {
    const next: Record<string, string> = {};
    for (const l of d.lines) {
      next[l.account_code] = l.opening_balance ? String(l.opening_balance) : '0';
    }
    setOpeningDraft(next);
    setManualDate(d.period.end_date);
  }, []);

  const loadPeriod = useCallback(async (ym: string) => {
    setLoading(true);
    setError('');
    try {
      const data = await arTrialBalanceApi.getPeriodDetail(ym);
      setDetail(data);
      syncDraftFromDetail(data);
      if (!selectedAccount && data.lines.length > 0) {
        const firstActive = data.lines.find((l) => Math.abs(l.closing_balance) > 0 || Math.abs(l.opening_balance) > 0);
        setSelectedAccount((firstActive || data.lines[0]).account_code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลงบทดลองลูกหนี้ได้');
    } finally {
      setLoading(false);
    }
  }, [selectedAccount, syncDraftFromDetail]);

  useEffect(() => {
    arTrialBalanceApi.getMeta().then(setMeta).catch(() => {});
    fetchMe()
      .then((me) => setIsAdminUser(Boolean(me?.user?.is_admin)))
      .catch(() => setIsAdminUser(false));
  }, []);

  const syncTabFromIntent = useCallback(() => {
    const intent = consumeArTabIntent('arTrialBalance');
    if (!intent) return;
    if (intent.tab === 'aging' || intent.tab === 'reports') {
      setActiveTab('reports');
      if (
        intent.subTab === 'rollup54' ||
        intent.subTab === 'aging' ||
        intent.subTab === 'official4' ||
        intent.subTab === 'standard6'
      ) {
        setReportSubTab(intent.subTab);
      } else if (intent.tab === 'aging') {
        setReportSubTab('aging');
      }
    } else if (
      intent.tab === 'trialBalance' ||
      intent.tab === 'subledger' ||
      intent.tab === 'opening' ||
      intent.tab === 'autoMatch' ||
      intent.tab === 'manual'
    ) {
      setActiveTab(intent.tab);
    }
  }, []);

  useEffect(() => {
    syncTabFromIntent();
    window.addEventListener('fdh:ar-tab-sync', syncTabFromIntent);
    return () => window.removeEventListener('fdh:ar-tab-sync', syncTabFromIntent);
  }, [syncTabFromIntent]);

  useEffect(() => {
    loadPeriod(periodYm);
  }, [periodYm, loadPeriod]);

  const loadSubledger = useCallback(async (periodId: number, accountCode: string) => {
    if (!accountCode) return;
    setSubledgerLoading(true);
    setError('');
    try {
      const data = await arTrialBalanceApi.getSubledger(periodId, accountCode);
      setSubledger(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายตัวลูกหนี้คงเหลือได้');
    } finally {
      setSubledgerLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'subledger' && detail && selectedAccount) {
      loadSubledger(detail.period.id, selectedAccount);
    }
  }, [activeTab, detail, selectedAccount, loadSubledger]);

  const loadAgingAndCounterparty = useCallback(async () => {
    if (!detail) return;
    setAgingLoading(true);
    try {
      const [aging, cp] = await Promise.all([
        arTrialBalanceApi.getAgingReport(detail.period.id, {
          category: agingCategory,
          onlyDateAnomalies: agingOnlyAnomalies,
        }),
        arTrialBalanceApi.getCounterpartyStatement(detail.period.id),
      ]);
      setAgingReport(aging);
      setCounterpartyReport(cp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายงานอายุลูกหนี้และ รพ.คู่กรณีได้');
    } finally {
      setAgingLoading(false);
    }
  }, [detail, agingCategory, agingOnlyAnomalies]);

  useEffect(() => {
    if (activeTab === 'reports' && reportSubTab === 'aging' && detail) {
      loadAgingAndCounterparty();
    }
  }, [activeTab, reportSubTab, detail, loadAgingAndCounterparty]);

  const loadAutoMatchBatches = useCallback(async (periodId: number) => {
    setAutoMatchBatchesLoading(true);
    try {
      const list = await arTrialBalanceApi.listAutoMatchBatches(periodId);
      setAutoMatchBatches(list);
    } catch {
      setAutoMatchBatches([]);
    } finally {
      setAutoMatchBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'autoMatch' && detail) {
      void loadAutoMatchBatches(detail.period.id);
    }
  }, [activeTab, detail, loadAutoMatchBatches]);

  const loadOfficial54Rollup = useCallback(async (ym: string, withHosxp: boolean) => {
    setRollupLoading(true);
    setError('');
    try {
      const rep = await arTrialBalanceApi.getOfficial54Rollup(ym, withHosxp);
      setRollupReport(rep);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายงานสรุปผังมาตรฐาน 54 บัญชีได้');
    } finally {
      setRollupLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'reports' && reportSubTab === 'rollup54' && periodYm) {
      void loadOfficial54Rollup(periodYm, compareHosxp);
    }
  }, [activeTab, reportSubTab, periodYm, compareHosxp, loadOfficial54Rollup]);

  const isLocked = detail?.period.status === 'LOCKED';

  const handleRecalculate = async () => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await arTrialBalanceApi.recalculate(detail.period.id);
      setDetail(updated);
      syncDraftFromDetail(updated);
      setNotice('คำนวณยอดเดบิต/เครดิต และจับคู่รายตัวจากระบบอัตโนมัติเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'คำนวณยอดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleCapitationClear = async () => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await arTrialBalanceApi.applyCapitationClear(detail.period.id);
      setDetail(updated);
      syncDraftFromDetail(updated);
      setNotice('ตัดเหมา/ปรับปรุงปิดงวดสิ้นเดือนสำหรับบัญชีรายสิทธิเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ตัดเหมาสิ้นเดือนไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    if (!detail) return;
    if (!window.confirm(`ยืนยันปิดงวดส่งบัญชี ${detail.period.period_label}?\nหลังปิดงวดจะล็อกตัวเลขและยกยอดคงเหลือไปเป็นยอดยกมาของเดือนถัดไป`)) {
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await arTrialBalanceApi.lockPeriod(detail.period.id);
      setDetail(updated);
      syncDraftFromDetail(updated);
      setNotice('ปิดงวดและล็อกยอดส่งงานบัญชีเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ปิดงวดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockConfirm = async () => {
    if (!detail) return;
    if (!unlockReason.trim()) {
      setError('กรุณาระบุเหตุผลในการปลดล็อกงวด');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await arTrialBalanceApi.unlockPeriod(detail.period.id, unlockReason.trim());
      setDetail(updated);
      syncDraftFromDetail(updated);
      setUnlockModalOpen(false);
      setUnlockReason('');
      setNotice('ปลดล็อกงวดเรียบร้อยแล้ว (บันทึกประวัติ Audit Log แล้ว)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ปลดล็อกงวดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleDrillDown = (accountCode: string) => {
    setSelectedAccount(accountCode);
    setActiveTab('subledger');
  };

  const handleSaveOpeningBalances = async () => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const items = detail.lines.map((l) => ({
        account_code: l.account_code,
        account_name: l.account_name,
        opening_balance: parseNum(openingDraft[l.account_code]),
      }));
      const updated = await arTrialBalanceApi.saveOpeningBalances(detail.period.id, items);
      setDetail(updated);
      syncDraftFromDetail(updated);
      setNotice('บันทึกยอดยกมาตั้งต้นและคำนวณยอดคงเหลือเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกยอดยกมาไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadOpeningControlTemplate = () => {
    const rows = (detail?.lines || []).map((l) => ({
      'รหัสบัญชี': l.account_code,
      'ชื่อบัญชี': l.account_name,
      'ยอดยกมาเดบิต': l.opening_balance || 0,
      'ยอดยกมาเครดิต': 0,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'OpeningControl');
    XLSX.writeFile(wb, `template_opening_trial_balance_${periodYm}.xlsx`);
  };

  const handleImportOpeningControlExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      const items = rawRows
        .map((row) => {
          const code = String(getExcelCell(row, ['account_code', 'รหัสบัญชี', 'code', 'รหัสลูกหนี้']) || '').trim();
          const name = String(getExcelCell(row, ['account_name', 'ชื่อบัญชี', 'name']) || '').trim();
          const dr = parseNum(getExcelCell(row, ['ยอดยกมาเดบิต', 'opening_balance', 'ยอดยกมา', 'เดบิตยกมา', 'ยอดคงเหลือ', 'debit']));
          const cr = parseNum(getExcelCell(row, ['ยอดยกมาเครดิต', 'เครดิตยกมา', 'credit']));
          return {
            account_code: code,
            account_name: name || undefined,
            opening_balance: Math.round((dr - cr + Number.EPSILON) * 100) / 100,
          };
        })
        .filter((it) => /^[0-9]+(?:\.[0-9]+){1,2}$/.test(it.account_code) && !/^110205010[12]\.(000|200|300|400|500)$/.test(it.account_code));
      if (items.length === 0) {
        throw new Error('ไม่พบรหัสบัญชีลูกหนี้ที่ถูกต้องในไฟล์ Excel');
      }
      const updated = await arTrialBalanceApi.saveOpeningBalances(detail.period.id, items);
      setDetail(updated);
      syncDraftFromDetail(updated);
      setNotice(`นำเข้ายอดยกมาตั้งต้นจาก Excel สำเร็จ ${items.length} บัญชี`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'นำเข้าไฟล์งบทดลองไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadOpeningSubledgerTemplate = () => {
    const sample = [
      {
        'รหัสบัญชี': '1102050101.202',
        'ประเภท': 'IPD',
        'VN': '',
        'AN': '690000123',
        'HN': '000012345',
        'ชื่อผู้ป่วย': 'ตัวอย่าง ผู้ป่วยทดสอบ',
        'วันที่รับบริการ': '2026-08-25',
        'รหัสสิทธิ': '89',
        'ชื่อสิทธิ': 'บัตรประกันสุขภาพ',
        'ยอดคงเหลือ': 15000,
        'ยอดตัดแล้ว': 0,
        'หมายเหตุ': 'ยอดค้างยกมาจากงวดก่อน',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'OpeningSubledger');
    XLSX.writeFile(wb, `template_opening_subledger_${periodYm}.xlsx`);
  };

  const handleImportOpeningSubledgerExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      const items = rawRows
        .map((row) => {
          const code = String(getExcelCell(row, ['account_code', 'รหัสบัญชี', 'รหัสลูกหนี้', 'debtor_code']) || '').trim();
          const hn = String(getExcelCell(row, ['hn', 'เลขhn']) || '').trim();
          const vn = String(getExcelCell(row, ['vn', 'เลขvn']) || '').trim() || null;
          const an = String(getExcelCell(row, ['an', 'เลขan']) || '').trim() || null;
          const pTypeRaw = String(getExcelCell(row, ['patient_type', 'ประเภท', 'type']) || '').toUpperCase();
          const patientType: 'OPD' | 'IPD' = pTypeRaw.includes('IP') || (!!an && !vn) ? 'IPD' : 'OPD';
          const serviceDate = String(getExcelCell(row, ['service_date', 'vstdate', 'dchdate', 'วันที่รับบริการ', 'วันที่']) || '').trim();
          const patientName = String(getExcelCell(row, ['patient_name', 'ชื่อผู้ป่วย', 'ชื่อ-สกุล', 'name']) || `HN ${hn}`).trim();
          const pttype = String(getExcelCell(row, ['pttype', 'รหัสสิทธิ']) || '').trim() || null;
          const pttypeName = String(getExcelCell(row, ['pttype_name', 'ชื่อสิทธิ', 'สิทธิ']) || '').trim() || null;
          const initialDebt = parseNum(getExcelCell(row, ['initial_debt', 'remaining_balance', 'ยอดคงเหลือ', 'ยอดตั้ง', 'ยอดลูกหนี้', 'จำนวนเงิน']));
          const settledAmount = parseNum(getExcelCell(row, ['settled_amount', 'ยอดตัดแล้ว', 'ชำระแล้ว']));
          const notes = String(getExcelCell(row, ['notes', 'หมายเหตุ']) || '').trim() || null;
          return {
            account_code: code,
            patient_type: patientType,
            vn,
            an,
            hn,
            patient_name: patientName,
            service_date: serviceDate,
            pttype,
            pttype_name: pttypeName,
            initial_debt: initialDebt,
            settled_amount: settledAmount,
            notes,
          };
        })
        .filter((it) => it.account_code && it.hn && it.initial_debt > 0);
      if (items.length === 0) {
        throw new Error('ไม่พบรายการผู้ป่วยค้างรับที่ถูกต้องในไฟล์ Excel');
      }
      const result = await arTrialBalanceApi.importOpeningSubledger(detail.period.id, items);
      setDetail(result.detail);
      syncDraftFromDetail(result.detail);
      setNotice(`นำเข้ารายตัวค้างรับเก่าสำเร็จ ${result.imported_count} รายการ`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'นำเข้าไฟล์รายตัวค้างรับไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const runMultiSheetPreview = async (
    rawPayload: { fileName: string; sheets: Array<{ sheetName: string; rows: unknown[][] }> },
    overrides: Record<string, string>
  ) => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const preview = await arTrialBalanceApi.previewMultiSheetWorkbook(detail.period.id, {
        fileName: rawPayload.fileName,
        sheets: rawPayload.sheets,
        sheetAccountOverrides: overrides,
      });
      setWorkbookPreview(preview);
      setNotice(
        `ตรวจสอบไฟล์ "${preview.fileName}" สำเร็จ: ${preview.totals.mappedSheetCount}/${preview.totals.sheetCount} ชีต, ค้างรับ ${preview.totals.openRowCount.toLocaleString()} รายการ (${formatMoney(preview.totals.totalRemainingAmount)} บาท)`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ตรวจสอบไฟล์ทะเบียนลูกหนี้หลายชีตไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectMultiSheetWorkbook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { cellDates: true });
      const sheets = wb.SheetNames.map((sheetName) => {
        const ws = wb.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
        const trimmedRows = rawRows.map((row) =>
          Array.isArray(row)
            ? row.slice(0, 30).map((cell) => (cell instanceof Date ? cell.toISOString() : cell))
            : []
        );
        return { sheetName, rows: trimmedRows };
      });
      const rawPayload = { fileName: file.name, sheets };
      setWorkbookRawPayload(rawPayload);
      setWorkbookOverrides({});
      setShowWorkbookAnomalies(false);
      await runMultiSheetPreview(rawPayload, {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'อ่านไฟล์ Excel ไม่สำเร็จ');
      setBusy(false);
    } finally {
      if (multiSheetWorkbookInputRef.current) multiSheetWorkbookInputRef.current.value = '';
    }
  };

  const handleWorkbookSheetAccountChange = async (sheetName: string, accountCode: string) => {
    if (!workbookRawPayload) return;
    const nextOverrides = { ...workbookOverrides };
    if (accountCode) nextOverrides[sheetName] = accountCode;
    else delete nextOverrides[sheetName];
    setWorkbookOverrides(nextOverrides);
    await runMultiSheetPreview(workbookRawPayload, nextOverrides);
  };

  const handleCommitMultiSheetWorkbook = async () => {
    if (!detail || !workbookRawPayload || !workbookPreview) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await arTrialBalanceApi.commitMultiSheetWorkbook(detail.period.id, {
        fileName: workbookRawPayload.fileName,
        sheets: workbookRawPayload.sheets,
        sheetAccountOverrides: workbookOverrides,
        updateOpeningBalances: workbookUpdateOpening,
      });
      setDetail(result.detail);
      syncDraftFromDetail(result.detail);
      setWorkbookPreview(null);
      setWorkbookRawPayload(null);
      setWorkbookOverrides({});
      setNotice(
        workbookUpdateOpening
          ? `นำเข้าทะเบียนลูกหนี้ "${workbookRawPayload.fileName}" สำเร็จ ${result.imported_count.toLocaleString()} รายการ และตั้งยอดยกมาคุม ${result.updated_opening_accounts} บัญชี`
          : `นำเข้าทะเบียนลูกหนี้ "${workbookRawPayload.fileName}" สำเร็จ ${result.imported_count.toLocaleString()} รายการ`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'นำเข้าทะเบียนลูกหนี้หลายชีตไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewAutoMatch = async () => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const sources: Array<'STM' | 'REP'> =
        autoMatchSourceMode === 'STM'
          ? ['STM']
          : autoMatchSourceMode === 'REP'
            ? ['REP']
            : ['STM', 'REP'];
      const summary = await arTrialBalanceApi.previewAutoMatch(detail.period.id, {
        accountCode: autoMatchAccount || undefined,
        sources,
        maxDateDiffDays: autoMatchDateDiff,
      });
      setAutoMatchResult(summary);
      const nextSel: Record<number, boolean> = {};
      summary.proposals.forEach((p) => {
        if (p.confidence === 'HIGH') nextSel[p.subledger_id] = true;
      });
      setAutoMatchSelected(nextSel);
      setNotice(
        `ค้นหาคู่ตัดหนี้เสร็จสิ้น: จับคู่ได้ ${summary.matched_count.toLocaleString()} / ${summary.total_open_items.toLocaleString()} รายการ (ความมั่นใจสูง ${summary.high_confidence_count.toLocaleString()} รายการ)${
          Number(summary.awaiting_payment_count || 0) > 0
            ? ` | รอตรวจ ${Number(summary.awaiting_payment_count).toLocaleString()} รายการ: พบเอกสารแต่ยอดจ่ายว่างหรือเป็นศูนย์ จึงไม่เสนอตัด`
            : ''
        }${
          Number(summary.used_payment_count || 0) > 0
            ? ` | ไม่เสนอตัด ${Number(summary.used_payment_count).toLocaleString()} รายการ: พบเฉพาะเงินที่ใช้ตัดหนี้ไปแล้ว`
            : ''
        }${
          Number(summary.legacy_credit_count || 0) > 0
            ? ` | ต้องยกเลิกชุดเดิมก่อน ${Number(summary.legacy_credit_count).toLocaleString()} รายการ (${Number(summary.legacy_credit_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} บาท): เคยตัดด้วย Auto-Match รุ่นแรก และเครดิตยังอยู่ในบัญชีคุม`
            : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ค้นหาคู่ตัดหนี้อัตโนมัติไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleCommitAutoMatch = async () => {
    if (!detail || !autoMatchResult) return;
    const chosen = autoMatchResult.proposals.filter((p) => autoMatchSelected[p.subledger_id]);
    if (chosen.length === 0) {
      setError('กรุณาเลือกรายการที่ต้องการยืนยันตัดรับชำระอย่างน้อย 1 รายการ');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await arTrialBalanceApi.commitAutoMatch(detail.period.id, {
        items: chosen.map((p) => ({
          subledger_id: p.subledger_id,
          settled_to_apply: p.settled_to_apply,
          paid_amount: p.paid_amount,
          over_amount: p.over_amount,
          under_amount: p.under_amount,
          ref_no: p.ref_no,
          transfer_date: p.transfer_date,
          source: p.source,
          source_id: p.source_id,
        })),
        closeUnderAsAdjustment: autoMatchCloseUnder,
      });
      setDetail(res.detail);
      syncDraftFromDetail(res.detail);
      setAutoMatchResult(null);
      setAutoMatchSelected({});
      await loadAutoMatchBatches(detail.period.id);
      setNotice(
        `ยืนยันตัดรับชำระอัตโนมัติสำเร็จ ${res.settled_count.toLocaleString()} รายการ${
          res.auto_match_batch_id ? ` (ชุด ${res.auto_match_batch_id})` : ''
        } รับชำระ ${formatMoney(res.total_settled_amount)} บาท${
          Number(res.total_over_amount || 0) > 0 ? ` | บันทึกส่วนสูง ${formatMoney(res.total_over_amount)} บาท` : ''
        }${res.total_under_adjusted > 0 ? ` | ปรับปรุงส่วนต่ำ ${formatMoney(res.total_under_adjusted)} บาท` : ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ยืนยันตัดรับชำระอัตโนมัติไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleVoidAutoMatchBatch = async (batchRef: string) => {
    if (!detail) return;
    const reason = window.prompt(
      `ระบุเหตุผลการยกเลิกชุดตัดเร็ว Auto-Match (${batchRef}) เพื่อคืนยอดลูกหนี้รายตัวเป็นค้างรับ:`,
      'ยกเลิกชุดตัดหนี้เร็วเพื่อตรวจสอบ/ตัดใหม่'
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setError('กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await arTrialBalanceApi.voidAutoMatchBatch(detail.period.id, batchRef, reason.trim());
      setDetail(res.detail);
      syncDraftFromDetail(res.detail);
      await loadAutoMatchBatches(detail.period.id);
      setNotice(`ยกเลิกชุดตัดเร็ว ${batchRef} เรียบร้อยแล้ว (คืนสถานะค้างรับ ${res.restored_items.toLocaleString()} รายการ)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ยกเลิกชุดตัดเร็ว Auto-Match ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminResetPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    if (resetConfirmYm.trim() !== detail.period.period_ym) {
      setError(`กรุณาพิมพ์รหัสงวด "${detail.period.period_ym}" ให้ตรงกันเพื่อยืนยันการล้างข้อมูล`);
      return;
    }
    if (resetReason.trim().length < 4) {
      setError('กรุณาระบุเหตุผลในการล้างข้อมูลรายงวดอย่างน้อย 4 ตัวอักษร');
      return;
    }
    const scopeText =
      resetScope === 'FULL_PERIOD_INCLUDING_OPENING'
        ? 'ล้างข้อมูลทั้งงวด (รวมยอดยกมา, รายตัวนำเข้า Excel, ตั้งหนี้รายเดือน และรายการปรับปรุงทั้งหมด)'
        : 'ล้างเฉพาะรายการตั้งลูกหนี้รายเดือนและรายการปรับปรุงของงวดนี้ (คงยอดยกมาไว้)';
    if (!window.confirm(`ยืนยัน ${scopeText} ของงวด ${detail.period.period_label}?`)) {
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await arTrialBalanceApi.adminResetPeriod(detail.period.id, {
        confirmPeriodYm: resetConfirmYm.trim(),
        reason: resetReason.trim(),
        scope: resetScope,
      });
      setDetail(res.detail);
      syncDraftFromDetail(res.detail);
      setResetConfirmYm('');
      setResetReason('');
      setNotice(
        `ล้างข้อมูลรายงวด ${detail.period.period_ym} เรียบร้อยแล้ว (ลบรายตัว ${res.deleted_subledger_items.toLocaleString()} รายการ, รายการปรับปรุง ${res.deleted_manual_entries.toLocaleString()} รายการ)`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ล้างข้อมูลรายงวดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleExportOfficial54Excel = () => {
    if (!rollupReport) return;
    const rows = rollupReport.rows.map((r) => ({
      ลำดับ: r.order,
      รหัสบัญชีมาตรฐาน: r.code,
      ชื่อบัญชีลูกหนี้มาตรฐาน_54_บัญชี: r.name,
      จำนวนบัญชีย่อยที่รวม: r.sub_accounts.length,
      ยอดยกมา_Dr: r.opening_balance,
      ตั้งหนี้และปรับเพิ่ม_Dr: r.total_debit,
      ตัดรับใบสำคัญการเงิน_Cr: r.credit_settlement,
      ตัดเร็ว_AutoMatch_Cr: r.credit_auto_match,
      ปรับลดและตัดเหมา_Cr: r.credit_adjustment,
      รวมเครดิต_Cr: r.total_credit,
      ยอดคงเหลือยกไป_Dr: r.closing_balance,
      ...(compareHosxp
        ? {
            ยอดดึงสด_HOSxP: r.hosxp_live_debit ?? 0,
            ผลต่างทะเบียนเทียบ_HOSxP: r.hosxp_diff ?? 0,
          }
        : {}),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Official_54_Rollup');
    XLSX.writeFile(wb, `Official_54_AR_Rollup_${rollupReport.period.period_ym}.xlsx`);
  };

  const handlePrintOfficial54 = () => {
    if (!rollupReport) return;
    const hospName = meta?.hospital.hospitalName || '';
    const bodyHtml = rollupReport.rows
      .map(
        (r) => `<tr>
          <td style="text-align:center">${r.order}</td>
          <td style="font-family:monospace">${escapeHtml(r.code)}</td>
          <td>${escapeHtml(r.name)}${r.sub_accounts.length > 0 ? ` <small>(รวม ${r.sub_accounts.length} บัญชีย่อย)</small>` : ''}</td>
          <td style="text-align:right">${formatMoneyOrBlank(r.opening_balance)}</td>
          <td style="text-align:right">${formatMoneyOrBlank(r.total_debit)}</td>
          <td style="text-align:right">${formatMoneyOrBlank(r.credit_settlement)}</td>
          <td style="text-align:right">${formatMoneyOrBlank(r.credit_auto_match)}</td>
          <td style="text-align:right">${formatMoneyOrBlank(r.credit_adjustment)}</td>
          <td style="text-align:right"><strong>${formatMoneyOrBlank(r.closing_balance)}</strong></td>
        </tr>`
      )
      .join('');
    const t = rollupReport.totals;
    const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>รายงานผังมาตรฐาน 54 บัญชี ${escapeHtml(rollupReport.period.period_ym)}</title>
      <style>@page{size:A4 landscape;margin:10mm}body{font-family:Sarabun,sans-serif;font-size:11px;color:#111}h2,h3{text-align:center;margin:2px 0}.sub{text-align:center;margin-bottom:8px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #333;padding:3px 5px}th{background:#e2e8f0}</style></head><body>
      <h2>${escapeHtml(hospName)}</h2>
      <h3>สรุปทะเบียนลูกหนี้ค่ารักษาพยาบาลตามผังบัญชีมาตรฐาน กระทรวงสาธารณสุข (54 บัญชี Roll-up)</h3>
      <div class="sub">${escapeHtml(rollupReport.period.period_label)} (รวมยอดบัญชีย่อยระดับ 4 ขึ้นเป็นรหัสบัญชีแม่ครบถ้วน)</div>
      <table><thead><tr><th>#</th><th>รหัสบัญชี</th><th>ชื่อบัญชีมาตรฐาน</th><th>ยอดยกมา (Dr.)</th><th>ตั้งเพิ่ม (Dr.)</th><th>Cr. ใบสำคัญ</th><th>Cr. ตัดเร็ว</th><th>Cr. ปรับลด/เหมา</th><th>คงเหลือยกไป</th></tr></thead>
      <tbody>${bodyHtml}<tr style="background:#e2e8f0;font-weight:bold"><td colspan="3" style="text-align:right">รวมทั้งสิ้น</td>
      <td style="text-align:right">${formatMoney(t.opening_balance)}</td>
      <td style="text-align:right">${formatMoney(t.total_debit)}</td>
      <td style="text-align:right">${formatMoney(t.credit_settlement)}</td>
      <td style="text-align:right">${formatMoney(t.credit_auto_match)}</td>
      <td style="text-align:right">${formatMoney(t.credit_adjustment)}</td>
      <td style="text-align:right">${formatMoney(t.closing_balance)}</td></tr></tbody></table>
      <script>window.onload=()=>window.print()</script></body></html>`;
    const win = window.open('', '_blank', 'width=1120,height=780');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    }
  };

  const handleCommitReclassify = async () => {
    if (!detail || !subledger) return;
    const ids = Object.entries(reclassSelectedIds)
      .filter(([, checked]) => checked)
      .map(([idStr]) => Number(idStr))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    if (ids.length === 0) {
      setError('กรุณาเลือกรายการลูกหนี้ที่ต้องการโอนย้ายอย่างน้อย 1 รายการ');
      return;
    }
    if (!reclassTargetAccount) {
      setError('กรุณาเลือกบัญชีปลายทางที่ต้องการโอนย้ายไป');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await arTrialBalanceApi.reclassifySubledger(detail.period.id, {
        subledgerIds: ids,
        targetAccountCode: reclassTargetAccount,
        docNo: reclassDocNo.trim() || undefined,
        reason: reclassReason.trim() || undefined,
      });
      setDetail(res.detail);
      syncDraftFromDetail(res.detail);
      setReclassSelectedIds({});
      setReclassDocNo('');
      setReclassReason('');
      await loadSubledger(detail.period.id, selectedAccount);
      setNotice(
        `โอนย้ายลูกหนี้สำเร็จ ${res.transferred_count.toLocaleString()} รายการ (${formatMoney(res.total_amount)} บาท) ไปยังบัญชี ${reclassTargetAccount}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โอนย้ายสิทธิข้ามบัญชีไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleExportStandardWorkbook = async (category: 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL') => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = await arTrialBalanceApi.getStandardWorkbookExport(detail.period.id, category);
      const wb = XLSX.utils.book_new();
      for (const sh of payload.sheets) {
        const aoa: Array<Array<string | number>> = [
          [payload.hospitalName],
          [`ทะเบียนคุมลูกหนี้ค่ารักษาฯ ${sh.accountName} (${sh.accountCode})`],
          [payload.periodLabel],
          sh.headers,
          ...sh.rows,
        ];
        const remColIdx = sh.headers.findIndex((h) => h.includes('คงเหลือ'));
        const totalRow: Array<string | number> = sh.headers.map((_, idx) =>
          idx === 0 ? `รวมทั้งสิ้น (${sh.itemCount} รายการ)` : idx === remColIdx ? sh.totalRemaining : ''
        );
        aoa.push(totalRow);
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        XLSX.utils.book_append_sheet(wb, ws, sh.sheetName);
      }
      XLSX.writeFile(wb, payload.fileName);
      setNotice(
        `ส่งออกไฟล์ "${payload.fileName}" สำเร็จ (${payload.sheets.length} ชีต, ${payload.totalItems.toLocaleString()} รายการ, รวม ${formatMoney(payload.totalRemaining)} บาท)`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ส่งออกไฟล์ทะเบียนลูกหนี้ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAgingExcel = () => {
    if (!agingReport || !detail) return;
    const wb = XLSX.utils.book_new();
    const rows = agingReport.accounts.map((a) => ({
      รหัสบัญชี: a.account_code,
      ชื่อบัญชี: a.account_name,
      หมวด: a.category,
      จำนวนรายการ: a.item_count,
      '0-30 วัน': a.b0_30,
      '31-60 วัน': a.b31_60,
      '61-90 วัน': a.b61_90,
      '91-180 วัน': a.b91_180,
      '181-365 วัน': a.b181_365,
      'เกิน 365 วัน': a.b_over_365,
      รวมค้างรับ: a.total,
      วันที่แก้อัตโนมัติ: a.date_auto_fixed_count,
      วันที่รอตรวจสอบ: a.date_needs_review_count,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'AR_Aging');
    XLSX.writeFile(wb, `AR_Aging_${detail.period.period_ym}.xlsx`);
  };

  const handleExportCounterpartyExcel = (grp: CounterpartyStatementGroup) => {
    if (!detail) return;
    const wb = XLSX.utils.book_new();
    const rows = grp.items.map((it, idx) => ({
      ลำดับ: idx + 1,
      รหัสบัญชี: it.account_code,
      เลขที่เอกสาร: it.doc_no || '',
      HN: it.hn,
      AN: it.an || '',
      'ชื่อ-สกุล': it.patient_name,
      วันที่รับบริการ: formatThaiDate(it.service_date),
      'อายุหนี้(วัน)': it.age_days,
      ยอดค้างรับ: it.remaining_balance,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    const safeName = grp.counterparty_name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
    XLSX.writeFile(wb, `Statement_${safeName}_${detail.period.period_ym}.xlsx`);
  };

  const handlePrintCounterpartyStatement = (grp: CounterpartyStatementGroup) => {
    if (!detail) return;
    const rowsHtml = grp.items
      .map(
        (it, idx) =>
          `<tr>
            <td style="text-align:center">${idx + 1}</td>
            <td>${escapeHtml(it.account_code)}</td>
            <td>${escapeHtml(it.doc_no || '-')}</td>
            <td>${escapeHtml(it.hn)}</td>
            <td>${escapeHtml(it.patient_name)}</td>
            <td style="text-align:center">${escapeHtml(formatThaiDate(it.service_date))}</td>
            <td style="text-align:right">${it.age_days}</td>
            <td style="text-align:right">${formatMoney(it.remaining_balance)}</td>
          </tr>`
      )
      .join('');
    const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ใบแจ้งยอดลูกหนี้ ${escapeHtml(grp.counterparty_name)}</title>
      <style>body{font-family:Sarabun,sans-serif;padding:18px;font-size:13px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #cbd5e1;padding:5px 7px}th{background:#f1f5f9}</style>
      </head><body>
      <h3>ใบแจ้งยอดลูกหนี้ค่ารักษาพยาบาลระหว่างกัน: ${escapeHtml(grp.counterparty_name)}</h3>
      <div>${escapeHtml(meta?.hospital.hospitalName || '')} | ${escapeHtml(detail.period.period_label)} | จำนวน ${grp.item_count} รายการ | รวมทั้งสิ้น ${formatMoney(grp.total_remaining)} บาท</div>
      <table><thead><tr><th>#</th><th>รหัสบัญชี</th><th>เลขที่เอกสาร</th><th>HN</th><th>ชื่อ-สกุล</th><th>วันที่รับบริการ</th><th>อายุ(วัน)</th><th>ยอดค้างรับ</th></tr></thead>
      <tbody>${rowsHtml}<tr><td colspan="7" style="text-align:right"><strong>รวมทั้งสิ้น</strong></td><td style="text-align:right"><strong>${formatMoney(grp.total_remaining)}</strong></td></tr></tbody></table>
      <script>window.onload=()=>window.print()</script></body></html>`;
    const w = window.open('', '_blank', 'width=960,height=720');
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
    }
  };

  const handlePreviewHosxpHistory = async () => {
    if (!detail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const list = await arTrialBalanceApi.previewHosxpHistory(detail.period.id, {
        startDate: hosxpStart,
        endDate: hosxpEnd,
        accountCode: hosxpAccount || undefined,
        patientScope: hosxpScope,
        limit: 500,
      });
      setHosxpPreview(list);
      setHosxpSelectedKeys(new Set(list.map((it) => `${it.visit_key}|${it.account_code}`)));
      setNotice(`พบ Visit ค้างรับย้อนหลังใน HOSxP ที่ยังไม่ถูกตัดลูกหนี้จำนวน ${list.length} รายการ`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ดึงข้อมูลย้อนหลังจาก HOSxP ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleImportHosxpSelected = async () => {
    if (!detail) return;
    const selected = hosxpPreview.filter((it) => hosxpSelectedKeys.has(`${it.visit_key}|${it.account_code}`));
    if (selected.length === 0) {
      setError('กรุณาเลือกรายการที่ต้องการนำเข้าอย่างน้อย 1 รายการ');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await arTrialBalanceApi.importHosxpHistory(detail.period.id, selected);
      setDetail(res.detail);
      syncDraftFromDetail(res.detail);
      setHosxpPreview([]);
      setHosxpSelectedKeys(new Set());
      setNotice(`นำเข้ารายตัวค้างรับจาก HOSxP สำเร็จ ${res.imported_count} รายการ`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'นำเข้ารายการจาก HOSxP ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const amt = parseNum(manualAmount);
    if (amt <= 0) {
      setError('กรุณาระบุจำนวนเงินมากกว่า 0');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await arTrialBalanceApi.addManualEntry(detail.period.id, {
        account_code: manualAccount,
        entry_type: manualType,
        amount: amt,
        entry_date: manualDate || detail.period.end_date,
        ref_no: manualRefNo || undefined,
        description: manualDesc || undefined,
      });
      setDetail(updated);
      syncDraftFromDetail(updated);
      setManualAmount('');
      setManualRefNo('');
      setManualDesc('');
      setNotice('บันทึกรายการปรับปรุงเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกรายการปรับปรุงไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteManualEntry = async (entryId: number) => {
    if (!detail || !window.confirm('ยืนยันลบรายการปรับปรุงนี้?')) return;
    setBusy(true);
    setError('');
    try {
      const updated = await arTrialBalanceApi.deleteManualEntry(detail.period.id, entryId);
      setDetail(updated);
      syncDraftFromDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบรายการปรับปรุงไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const filteredSubledgerItems = useMemo(() => {
    if (!subledger) return [];
    const q = subledgerSearch.trim().toLowerCase();
    if (!q) return subledger.items;
    return subledger.items.filter((it) =>
      [it.hn, it.vn, it.an, it.patient_name, it.pttype, it.pttype_name, it.notes]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [subledger, subledgerSearch]);

  const handleExportTrialBalanceExcel = () => {
    if (!detail) return;
    const rows: Array<Record<string, unknown>> = [];
    for (const grp of detail.groups) {
      rows.push({
        'รหัสบัญชี': grp.group_code,
        'ชื่อบัญชี': grp.group_name,
        'ยอดยกมา (เดบิต)': '',
        'เดบิตระหว่างเดือน': '',
        'เครดิตระหว่างเดือน': '',
        'ยอดคงเหลือยกไป (เดบิต)': '',
        'ยกมารอแจกแจงรายตัว': '',
      });
      for (const l of grp.lines) {
        rows.push({
          'รหัสบัญชี': l.account_code,
          'ชื่อบัญชี': l.account_name,
          'ยอดยกมา (เดบิต)': l.opening_balance,
          'เดบิตระหว่างเดือน': l.total_debit,
          'Cr. ใบสำคัญการเงิน': l.credit_settlement,
          'Cr. ตัดเร็ว Auto-Match': l.credit_auto_match || 0,
          'Cr. ปรับลด/ตัดเหมา': l.credit_adjustment,
          'เครดิตรวมระหว่างเดือน': l.total_credit,
          'ยอดคงเหลือยกไป (เดบิต)': l.closing_balance,
          'ยกมารอแจกแจงรายตัว': l.unmatched_opening_balance,
        });
      }
      rows.push({
        'รหัสบัญชี': '',
        'ชื่อบัญชี': grp.subtotal_label,
        'ยอดยกมา (เดบิต)': grp.subtotal.opening_balance,
        'เดบิตระหว่างเดือน': grp.subtotal.total_debit,
        'Cr. ใบสำคัญการเงิน': grp.subtotal.credit_settlement,
        'Cr. ตัดเร็ว Auto-Match': grp.subtotal.credit_auto_match || 0,
        'Cr. ปรับลด/ตัดเหมา': grp.subtotal.credit_adjustment,
        'เครดิตรวมระหว่างเดือน': grp.subtotal.total_credit,
        'ยอดคงเหลือยกไป (เดบิต)': grp.subtotal.closing_balance,
        'ยกมารอแจกแจงรายตัว': grp.subtotal.unmatched_opening_balance,
      });
    }
    rows.push({
      'รหัสบัญชี': '',
      'ชื่อบัญชี': 'รวมลูกหนี้ค่ารักษาพยาบาลทั้งหมด',
      'ยอดยกมา (เดบิต)': detail.grand_total.opening_balance,
      'เดบิตระหว่างเดือน': detail.grand_total.total_debit,
      'Cr. ใบสำคัญการเงิน': detail.grand_total.credit_settlement,
      'Cr. ตัดเร็ว Auto-Match': detail.grand_total.credit_auto_match || 0,
      'Cr. ปรับลด/ตัดเหมา': detail.grand_total.credit_adjustment,
      'เครดิตรวมระหว่างเดือน': detail.grand_total.total_credit,
      'ยอดคงเหลือยกไป (เดบิต)': detail.grand_total.closing_balance,
      'ยกมารอแจกแจงรายตัว': detail.grand_total.unmatched_opening_balance,
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'งบทดลองลูกหนี้');
    XLSX.writeFile(wb, `AR_Trial_Balance_${detail.period.period_ym}.xlsx`);
  };

  const handleExportSubledgerExcel = () => {
    if (!detail || !subledger) return;
    const summaryRows = detail.lines.map((l) => ({
      'รหัสบัญชี': l.account_code,
      'ชื่อบัญชี': l.account_name,
      'ยอดยกมา': l.opening_balance,
      'เดบิตระหว่างเดือน': l.total_debit,
      'เครดิตระหว่างเดือน': l.total_credit,
      'ยอดคงเหลือยกไป': l.closing_balance,
      'ยกมารอแจกแจง': l.unmatched_opening_balance,
    }));
    const itemRows = subledger.items.map((it, idx) => ({
      'ลำดับ': idx + 1,
      'ประเภท': it.is_unmatched_opening ? 'ยอดรอแจกแจง' : it.patient_type,
      'HN': it.hn,
      'VN/AN': it.patient_type === 'IPD' ? (it.an || '-') : (it.vn || '-'),
      'ชื่อ-สกุล': it.patient_name,
      'วันที่รับบริการ': it.service_date,
      'สิทธิ': it.pttype_name || it.pttype || '-',
      'แหล่งที่มา': it.is_unmatched_opening ? 'Unmatched Opening' : (ORIGIN_LABELS[it.origin_type] || it.origin_type),
      'ยอดตั้ง': it.initial_debt,
      'ยอดตัดแล้ว': it.settled_amount,
      'ยอดคงเหลือยกไป': it.remaining_balance,
      'หมายเหตุ': it.notes || '',
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'งบทดลองลูกหนี้');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows), 'แจกแจงรายตัว');
    XLSX.writeFile(wb, `AR_Subledger_${subledger.line.account_code}_${detail.period.period_ym}.xlsx`);
  };

  const handlePrintTrialBalance = () => {
    if (!detail) return;
    const hospName = meta?.hospital.hospitalName || '';
    const bodyRows = detail.groups
      .map((grp) => {
        const header = `<tr style="background:#eef2ff;font-weight:bold;"><td>${escapeHtml(grp.group_code)}</td><td colspan="5">${escapeHtml(grp.group_name)}</td></tr>`;
        const items = grp.lines
          .map(
            (l) => `<tr>
              <td style="font-family:monospace;white-space:nowrap;">${escapeHtml(l.account_code)}</td>
              <td>${escapeHtml(l.account_name)}</td>
              <td style="text-align:right;">${formatMoneyOrBlank(l.opening_balance)}</td>
              <td style="text-align:right;">${formatMoneyOrBlank(l.total_debit)}</td>
              <td style="text-align:right;">${formatMoneyOrBlank(l.total_credit)}</td>
              <td style="text-align:right;">${formatMoneyOrBlank(l.closing_balance)}</td>
            </tr>`
          )
          .join('');
        const sub = `<tr style="background:#f8fafc;font-weight:bold;">
          <td></td>
          <td>${escapeHtml(grp.subtotal_label)}</td>
          <td style="text-align:right;">${formatMoney(grp.subtotal.opening_balance)}</td>
          <td style="text-align:right;">${formatMoney(grp.subtotal.total_debit)}</td>
          <td style="text-align:right;">${formatMoney(grp.subtotal.total_credit)}</td>
          <td style="text-align:right;">${formatMoney(grp.subtotal.closing_balance)}</td>
        </tr>`;
        return header + items + sub;
      })
      .join('');

    const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>งบทดลองลูกหนี้ ${escapeHtml(detail.period.period_ym)}</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; font-size: 12px; color: #111; }
        h2, h3 { text-align: center; margin: 2px 0; }
        .sub { text-align: center; margin-bottom: 10px; font-size: 12px; }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; }
        th, td { border: 1px solid #333; padding: 4px 6px; }
        th { background: #e2e8f0; text-align: center; }
        .sign { display: flex; justify-content: space-between; margin-top: 28px; text-align: center; }
      </style></head><body>
      <h2>${escapeHtml(hospName)}</h2>
      <h3>งบทดลองลูกหนี้ค่ารักษาพยาบาล (ยกมา–ยกไป)</h3>
      <div class="sub">ระหว่างวันที่ ${formatThaiDate(detail.period.start_date)} ถึงวันที่ ${formatThaiDate(detail.period.end_date)} (กำหนดส่งบัญชี ${formatThaiDate(detail.period.due_date)})</div>
      <table>
        <thead>
          <tr>
            <th rowspan="2">รหัสบัญชี</th>
            <th rowspan="2">ชื่อบัญชี</th>
            <th>ยอดยกมา</th>
            <th colspan="2">ยอดระหว่างเดือน</th>
            <th>ยอดคงเหลือยกไป</th>
          </tr>
          <tr>
            <th>เดบิต</th>
            <th>เดบิต</th>
            <th>เครดิต</th>
            <th>เดบิต</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
          <tr style="background:#e2e8f0;font-weight:bold;">
            <td></td>
            <td>รวมลูกหนี้ค่ารักษาพยาบาลทั้งหมด</td>
            <td style="text-align:right;">${formatMoney(detail.grand_total.opening_balance)}</td>
            <td style="text-align:right;">${formatMoney(detail.grand_total.total_debit)}</td>
            <td style="text-align:right;">${formatMoney(detail.grand_total.total_credit)}</td>
            <td style="text-align:right;">${formatMoney(detail.grand_total.closing_balance)}</td>
          </tr>
        </tbody>
      </table>
      <div class="sign">
        <div>ลงชื่อ........................................<br>(ผู้จัดทำรายงาน)<br>วันที่......../......../........</div>
        <div>ลงชื่อ........................................<br>(หัวหน้างานประกันสุขภาพ)<br>วันที่......../......../........</div>
        <div>ลงชื่อ........................................<br>(หัวหน้ากลุ่มงานบริหาร/การเงิน)<br>วันที่......../......../........</div>
      </div>
      </body></html>`;
    const win = window.open('', '_blank', 'width=980,height=780');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    setTimeout(() => win.print(), 250);
  };

  const handlePrintSubledger = () => {
    if (!detail || !subledger) return;
    const hospName = meta?.hospital.hospitalName || '';
    const rows = subledger.items
      .map(
        (it, idx) => `<tr style="${it.is_unmatched_opening ? 'background:#fef3c7;font-weight:bold;' : ''}">
          <td style="text-align:center;">${idx + 1}</td>
          <td style="text-align:center;">${it.is_unmatched_opening ? '-' : escapeHtml(it.patient_type)}</td>
          <td style="white-space:nowrap;">${escapeHtml(it.hn)}</td>
          <td style="white-space:nowrap;">${escapeHtml(it.patient_type === 'IPD' ? (it.an || '-') : (it.vn || '-'))}</td>
          <td>${escapeHtml(it.patient_name)}</td>
          <td style="white-space:nowrap;">${it.is_unmatched_opening ? '-' : formatThaiDate(it.service_date)}</td>
          <td style="text-align:right;">${formatMoney(it.initial_debt)}</td>
          <td style="text-align:right;">${formatMoney(it.settled_amount)}</td>
          <td style="text-align:right;">${formatMoney(it.remaining_balance)}</td>
        </tr>`
      )
      .join('');
    const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>แจกแจงรายตัว ${escapeHtml(subledger.line.account_code)}</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; font-size: 11px; color: #111; }
        h2, h3 { text-align: center; margin: 2px 0; }
        .sub { text-align: center; margin-bottom: 8px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #333; padding: 3px 5px; }
        th { background: #e2e8f0; }
      </style></head><body>
      <h2>${escapeHtml(hospName)}</h2>
      <h3>ทะเบียนแจกแจงรายตัวลูกหนี้คงเหลือ: ${escapeHtml(subledger.line.account_code)} — ${escapeHtml(subledger.line.account_name)}</h3>
      <div class="sub">${escapeHtml(detail.period.period_label)} | ยอดคุมงบทดลองยกไป: ${formatMoney(subledger.line.closing_balance)} บาท</div>
      <table>
        <thead>
          <tr><th>#</th><th>ประเภท</th><th>HN</th><th>VN/AN</th><th>ชื่อ-สกุล</th><th>วันที่รับบริการ</th><th>ยอดตั้ง</th><th>ตัดแล้ว</th><th>คงเหลือยกไป</th></tr>
        </thead>
        <tbody>
          ${rows}
          <tr style="background:#e2e8f0;font-weight:bold;">
            <td colspan="8" style="text-align:right;">รวมยอดแจกแจงทั้งสิ้น (รวมยอดยกมารอแจกแจง)</td>
            <td style="text-align:right;">${formatMoney(subledger.reconciled_total)}</td>
          </tr>
        </tbody>
      </table>
      </body></html>`;
    const win = window.open('', '_blank', 'width=1100,height=750');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    setTimeout(() => win.print(), 250);
  };

  return (
    <div className="artb-page">
      <div className="artb-header">
        <div>
          <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#93c5fd', marginBottom: 4 }}>
            Unified Accounts Receivable · Step 3 of 3
          </div>
          <h1>📒 3. งบทดลอง &amp; ทะเบียนคุมลูกหนี้</h1>
          <p>
            สมุดคุมลูกหนี้ค่ารักษาพยาบาลรายเดือนชุดเดียวทั้งระบบ รองรับผังบัญชีย่อย 4 ชั้น (.01 / .02), ตัดหนี้เร็ว Auto-Match, ตัดเหมาปิดรายตัว และศูนย์รายงานมาตรฐาน Roll-up 54 บัญชี
          </p>
          {detail && (
            <div className="artb-header-badges">
              <span className={`artb-badge ${isLocked ? 'artb-badge--locked' : 'artb-badge--open'}`}>
                {isLocked ? '🔒 ล็อกส่งบัญชีแล้ว' : '🟢 เปิดงวด'}
              </span>
              <span className="artb-badge artb-badge--due">
                ⏰ กำหนดส่งบัญชี: {formatThaiDate(detail.period.due_date)}
              </span>
              <span className="artb-badge">
                แหล่ง Dr.: {DR_SOURCE_LABELS[detail.period.dr_source || 'NONE'] || detail.period.dr_source}
              </span>
            </div>
          )}
        </div>

        <div className="artb-toolbar">
          <input
            type="month"
            aria-label="งวดบัญชี"
            className="artb-month-input"
            value={periodYm}
            onChange={(e) => {
              if (e.target.value) setPeriodYm(e.target.value);
            }}
          />
          <button
            type="button"
            className="artb-btn artb-btn--primary"
            disabled={busy || loading || isLocked}
            onClick={handleRecalculate}
          >
            🔄 คำนวณยอดอัตโนมัติ
          </button>
          <button
            type="button"
            className="artb-btn artb-btn--warning"
            disabled={busy || loading || isLocked}
            onClick={handleCapitationClear}
            title="ตัดยอดงบทดลองและปิดสถานะรายตัว (.103 / .201 / .209) ของงวดนี้เป็น SETTLED"
          >
            ✨ ตัดเหมาสิ้นเดือน
          </button>
          {isLocked ? (
            <button
              type="button"
              className="artb-btn artb-btn--danger"
              disabled={busy || loading}
              onClick={() => setUnlockModalOpen(true)}
            >
              🔓 ปลดล็อกงวด
            </button>
          ) : (
            <button
              type="button"
              className="artb-btn artb-btn--success"
              disabled={busy || loading || !detail}
              onClick={handleLock}
            >
              🔒 ปิดงวดส่งบัญชี
            </button>
          )}
        </div>
      </div>

      {/* Unified 3-Step AR Workflow Navigation Bar */}
      <nav className="receivable-workflow-bar no-print" style={{ marginBottom: 14 }} aria-label="ขั้นตอนระบบทะเบียนลูกหนี้ค่ารักษา">
        <button
          type="button"
          className="receivable-workflow-step"
          onClick={() => navigateToArPage('receivable')}
        >
          <span>1. ตั้งลูกหนี้ประจำเดือน &amp; ปรับปรุงสิทธิ</span>
        </button>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <button
          type="button"
          className="receivable-workflow-step"
          onClick={() => navigateToArPage('receivableSettlement')}
        >
          <span>2. รับชำระ &amp; ตัดลูกหนี้ (STM / กองทุน / SMT)</span>
        </button>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <span className="receivable-workflow-step is-active">
          <span>3. งบทดลอง &amp; ทะเบียนคุมลูกหนี้ (รายงาน / Aging / Excel 3 หมวด)</span>
        </span>
      </nav>

      {error && <div className="artb-alert artb-alert--error">⚠️ {error}</div>}
      {notice && <div className="artb-alert artb-alert--ok">✅ {notice}</div>}

      {detail && (
        <div className="artb-kpi-grid">
          <div className="artb-kpi-card">
            <div className="artb-kpi-label">ยอดยกมา (เดบิต)</div>
            <div className="artb-kpi-value">{formatMoney(detail.grand_total.opening_balance)}</div>
            <div className="artb-kpi-sub">{detail.period.period_label}</div>
          </div>
          <div className="artb-kpi-card">
            <div className="artb-kpi-label">เดบิตระหว่างเดือน (ตั้งใหม่ + ปรับเพิ่ม)</div>
            <div className="artb-kpi-value">{formatMoney(detail.grand_total.total_debit)}</div>
            <div className="artb-kpi-sub">
              ตั้งลูกหนี้ {formatMoney(detail.grand_total.debit_posting)} | ปรับเพิ่ม {formatMoney(detail.grand_total.debit_adjustment)}
            </div>
          </div>
          <div className="artb-kpi-card">
            <div className="artb-kpi-label">เครดิตระหว่างเดือน (ใบสำคัญ + ตัดเร็ว + ปรับลด/เหมา)</div>
            <div className="artb-kpi-value">{formatMoney(detail.grand_total.total_credit)}</div>
            <div className="artb-kpi-sub">
              ใบสำคัญ {formatMoney(detail.grand_total.credit_settlement)} | ตัดเร็ว {formatMoney(detail.grand_total.credit_auto_match || 0)} | ปรับลด/เหมา {formatMoney(detail.grand_total.credit_adjustment)}
            </div>
          </div>
          <div className={`artb-kpi-card ${detail.unmatched_account_count > 0 ? 'artb-kpi-card--warn' : ''}`}>
            <div className="artb-kpi-label">ยอดคงเหลือยกไป (เดบิต)</div>
            <div className="artb-kpi-value">{formatMoney(detail.grand_total.closing_balance)}</div>
            <div className="artb-kpi-sub">
              {detail.unmatched_account_count > 0
                ? `⚠️ มี ${detail.unmatched_account_count} บัญชีที่มียอดยกมารอแจกแจง (${formatMoney(detail.grand_total.unmatched_opening_balance)})`
                : '✅ แจกแจงรายตัวครบตรงงบทดลอง'}
            </div>
          </div>
        </div>
      )}

      <div className="artb-tabs">
        <button
          type="button"
          className={`artb-tab ${activeTab === 'trialBalance' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('trialBalance')}
        >
          1. งบทดลองลูกหนี้ (Control Summary)
        </button>
        <button
          type="button"
          className={`artb-tab ${activeTab === 'subledger' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('subledger')}
        >
          2. แจกแจงรายตัวคงเหลือ (Sub-Ledger)
        </button>
        <button
          type="button"
          className={`artb-tab ${activeTab === 'opening' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('opening')}
        >
          3. ตั้งต้นยอดยกมา &amp; จับคู่รายตัวเก่า
        </button>
        <button
          type="button"
          className={`artb-tab ${activeTab === 'autoMatch' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('autoMatch')}
        >
          4. จับคู่ตัดหนี้ REP/STM (Auto-Match)
        </button>
        <button
          type="button"
          className={`artb-tab ${activeTab === 'reports' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('reports')}
        >
          5. ศูนย์รายงานมาตรฐาน &amp; Export 3 หมวด
        </button>
        <button
          type="button"
          className={`artb-tab ${activeTab === 'manual' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('manual')}
        >
          6. ปรับปรุง Manual / ล้างงวด (Admin) &amp; ประวัติ
        </button>
      </div>

      {loading && <div className="artb-card">กำลังโหลดข้อมูลงบทดลองลูกหนี้...</div>}

      {!loading && detail && activeTab === 'trialBalance' && (
        <div className="artb-card">
          <div className="artb-card-header">
            <h2>งบทดลองลูกหนี้ค่ารักษาพยาบาล {detail.period.period_label}</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="artb-btn artb-btn--outline" onClick={handlePrintTrialBalance}>
                🖨️ พิมพ์ A4 (งบทดลอง)
              </button>
              <button type="button" className="artb-btn artb-btn--success" onClick={handleExportTrialBalanceExcel}>
                📥 ส่งออก Excel
              </button>
            </div>
          </div>
          <div className="artb-table-wrap">
            <table className="artb-table">
              <thead>
                <tr>
                  <th rowSpan={2}>รหัสบัญชี</th>
                  <th rowSpan={2}>ชื่อบัญชี</th>
                  <th>ยอดยกมา</th>
                  <th colSpan={4}>ยอดเคลื่อนไหวระหว่างเดือน</th>
                  <th>ยอดคงเหลือยกไป</th>
                  <th rowSpan={2}>ยกมารอแจกแจง</th>
                  <th rowSpan={2}>รายตัว</th>
                </tr>
                <tr>
                  <th>เดบิต</th>
                  <th>ตั้งเพิ่ม (Dr.)</th>
                  <th>Cr. ใบสำคัญ</th>
                  <th>Cr. ตัดเร็ว</th>
                  <th>Cr. ปรับลด/เหมา</th>
                  <th>เดบิต</th>
                </tr>
              </thead>
              <tbody>
                {detail.groups.map((grp) => (
                  <React.Fragment key={grp.group_code}>
                    <tr className="artb-row-group">
                      <td className="artb-code">{grp.group_code}</td>
                      <td colSpan={9}>{grp.group_name}</td>
                    </tr>
                    {grp.lines.map((l) => (
                      <tr
                        key={l.account_code}
                        className="artb-row-clickable"
                        onClick={() => handleDrillDown(l.account_code)}
                      >
                        <td className="artb-code">{l.account_code}</td>
                        <td>
                          {l.account_name}{' '}
                          {l.is_capitation_zero_out && (
                            <span className="artb-pill artb-pill--cap">ตัดเหมาสิ้นเดือน</span>
                          )}
                          {l.parent_code && (
                            <span className="artb-pill artb-pill--info" style={{ marginLeft: 4 }}>
                              ย่อย
                            </span>
                          )}
                        </td>
                        <td className="artb-num">{formatMoneyOrBlank(l.opening_balance)}</td>
                        <td className="artb-num">{formatMoneyOrBlank(l.total_debit)}</td>
                        <td className="artb-num">{formatMoneyOrBlank(l.credit_settlement)}</td>
                        <td className="artb-num">{formatMoneyOrBlank(l.credit_auto_match || 0)}</td>
                        <td className="artb-num">{formatMoneyOrBlank(l.credit_adjustment)}</td>
                        <td className="artb-num"><strong>{formatMoneyOrBlank(l.closing_balance)}</strong></td>
                        <td className="artb-num">
                          {Math.abs(l.unmatched_opening_balance) >= 0.01 ? (
                            <span className="artb-pill artb-pill--warn">
                              {formatMoney(l.unmatched_opening_balance)}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            className="artb-btn artb-btn--outline"
                            style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleDrillDown(l.account_code);
                            }}
                          >
                            ดูรายตัว
                          </button>
                        </td>
                      </tr>
                    ))}
                    <tr className="artb-row-subtotal">
                      <td />
                      <td>{grp.subtotal_label}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.opening_balance)}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.total_debit)}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.credit_settlement)}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.credit_auto_match || 0)}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.credit_adjustment)}</td>
                      <td className="artb-num">{formatMoney(grp.subtotal.closing_balance)}</td>
                      <td className="artb-num">{formatMoneyOrBlank(grp.subtotal.unmatched_opening_balance)}</td>
                      <td />
                    </tr>
                  </React.Fragment>
                ))}
                <tr className="artb-row-grand">
                  <td />
                  <td>รวมลูกหนี้ค่ารักษาพยาบาลทั้งหมด</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.opening_balance)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.total_debit)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.credit_settlement)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.credit_auto_match || 0)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.credit_adjustment)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.closing_balance)}</td>
                  <td className="artb-num">{formatMoney(detail.grand_total.unmatched_opening_balance)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && detail && activeTab === 'subledger' && (
        <div className="artb-card">
          <div className="artb-card-header">
            <h2>ทะเบียนแจกแจงรายตัวลูกหนี้คงเหลือ</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={selectedAccount}
                onChange={(e) => setSelectedAccount(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', minWidth: 280 }}
              >
                {detail.lines.map((l) => (
                  <option key={l.account_code} value={l.account_code}>
                    {l.account_code} — {l.account_name} ({formatMoney(l.closing_balance)})
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="ค้นหา HN / VN / AN / ชื่อ..."
                value={subledgerSearch}
                onChange={(e) => setSubledgerSearch(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
              />
              <button type="button" className="artb-btn artb-btn--outline" disabled={!subledger} onClick={handlePrintSubledger}>
                🖨️ พิมพ์ A4 รายตัว
              </button>
              <button type="button" className="artb-btn artb-btn--success" disabled={!subledger} onClick={handleExportSubledgerExcel}>
                📥 Excel 2 ชีต
              </button>
            </div>
          </div>

          {subledgerLoading && <p>กำลังโหลดรายการผู้ป่วย...</p>}

          {!subledgerLoading && subledger && (
            <>
              <div className="artb-alert artb-alert--ok" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span>
                  บัญชี <strong>{subledger.line.account_code}</strong> ({subledger.line.account_name}) | ยอดคุมงบทดลองยกไป:{' '}
                  <strong>{formatMoney(subledger.line.closing_balance)}</strong> บาท
                </span>
                <span>
                  รายตัวที่จับคู่ได้: <strong>{formatMoney(subledger.itemized_total_remaining)}</strong> | ยกมารอแจกแจง:{' '}
                  <strong>{formatMoney(subledger.unmatched_opening_balance)}</strong> | รวมทั้งสิ้น:{' '}
                  <strong>{formatMoney(subledger.reconciled_total)}</strong>{' '}
                  {subledger.is_reconciled ? '✅ ตรงยอดคุม' : '⚠️ มีผลต่างรอคำนวณ/จับคู่'}
                </span>
              </div>

              {Object.values(reclassSelectedIds).some(Boolean) && (
                <div
                  style={{
                    margin: '10px 0',
                    padding: 12,
                    borderRadius: 8,
                    background: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <strong>
                    🔁 โอนย้ายสิทธิข้ามบัญชี ({Object.values(reclassSelectedIds).filter(Boolean).length} รายการ):
                  </strong>
                  <select
                    value={reclassTargetAccount}
                    onChange={(e) => setReclassTargetAccount(e.target.value)}
                    style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #93c5fd', maxWidth: 280 }}
                  >
                    <option value="">-- เลือกบัญชีปลายทาง --</option>
                    {(meta?.accounts || [])
                      .filter((a) => a.code !== subledger.line.account_code)
                      .map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                  </select>
                  <input
                    type="text"
                    placeholder="เลขที่เอกสาร/หนังสือ"
                    value={reclassDocNo}
                    onChange={(e) => setReclassDocNo(e.target.value)}
                    style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', width: 150 }}
                  />
                  <input
                    type="text"
                    placeholder="หมายเหตุการโอนย้าย"
                    value={reclassReason}
                    onChange={(e) => setReclassReason(e.target.value)}
                    style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', width: 200 }}
                  />
                  <button
                    type="button"
                    className="artb-btn artb-btn--primary"
                    disabled={busy || isLocked || !reclassTargetAccount}
                    onClick={handleCommitReclassify}
                  >
                    ✅ ยืนยันโอนย้ายคู่บัญชี
                  </button>
                  <button
                    type="button"
                    className="artb-btn artb-btn--outline"
                    disabled={busy}
                    onClick={() => setReclassSelectedIds({})}
                  >
                    ล้างที่เลือก
                  </button>
                </div>
              )}

              <div className="artb-table-wrap">
                <table className="artb-table">
                  <thead>
                    <tr>
                      <th style={{ width: 32, textAlign: 'center' }}>โอน</th>
                      <th>#</th>
                      <th>ประเภท</th>
                      <th>HN</th>
                      <th>VN / AN</th>
                      <th>ชื่อ-สกุลผู้ป่วย</th>
                      <th>วันที่รับบริการ</th>
                      <th>สิทธิ</th>
                      <th>แหล่งที่มา</th>
                      <th>ยอดตั้ง</th>
                      <th>ตัดแล้ว</th>
                      <th>ส่วนสูง</th>
                      <th>ส่วนต่ำ/ปรับลด</th>
                      <th>คงเหลือยกไป</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSubledgerItems.length === 0 ? (
                      <tr>
                        <td colSpan={14} style={{ textAlign: 'center', color: '#64748b', padding: 18 }}>
                          ไม่พบรายการค้างรับในบัญชีนี้
                        </td>
                      </tr>
                    ) : (
                      filteredSubledgerItems.map((it, idx) => (
                        <tr key={`${it.visit_key}-${idx}`} className={it.is_unmatched_opening ? 'artb-row-unmatched' : ''}>
                          <td style={{ textAlign: 'center' }}>
                            {!it.is_unmatched_opening && it.id ? (
                              <input
                                type="checkbox"
                                disabled={isLocked}
                                checked={Boolean(reclassSelectedIds[it.id])}
                                onChange={(e) =>
                                  setReclassSelectedIds((prev) => ({
                                    ...prev,
                                    [it.id!]: e.target.checked,
                                  }))
                                }
                              />
                            ) : (
                              '-'
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                          <td style={{ textAlign: 'center' }}>{it.is_unmatched_opening ? '-' : it.patient_type}</td>
                          <td className="artb-code">{it.hn}</td>
                          <td className="artb-code">{it.is_unmatched_opening ? '-' : (it.patient_type === 'IPD' ? (it.an || '-') : (it.vn || '-'))}</td>
                          <td>
                            {it.patient_name}
                            {it.notes && (
                              <div style={{ fontSize: '0.74rem', opacity: 0.8 }}>{it.notes}</div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                            {it.is_unmatched_opening ? '-' : formatThaiDate(it.service_date)}
                          </td>
                          <td>{it.pttype_name || it.pttype || '-'}</td>
                          <td style={{ textAlign: 'center' }}>
                            {it.is_unmatched_opening ? 'Unmatched Opening' : (ORIGIN_LABELS[it.origin_type] || it.origin_type)}
                          </td>
                          <td className="artb-num">{formatMoney(it.initial_debt)}</td>
                          <td className="artb-num">{formatMoney(it.settled_amount)}</td>
                          <td className="artb-num" style={{ color: Number(it.over_amount || 0) > 0 ? '#15803d' : undefined }}>
                            {formatMoneyOrBlank(it.over_amount || 0)}
                          </td>
                          <td className="artb-num" style={{ color: Number(it.adjusted_amount || it.writeoff_amount || 0) > 0 ? '#b45309' : undefined }}>
                            {formatMoneyOrBlank(it.adjusted_amount || it.writeoff_amount || 0)}
                          </td>
                          <td className="artb-num"><strong>{formatMoney(it.remaining_balance)}</strong></td>
                        </tr>
                      ))
                    )}
                    <tr className="artb-row-subtotal">
                      <td colSpan={13} style={{ textAlign: 'right' }}>
                        รวมยอดแจกแจงทั้งสิ้น (รวมยอดยกมารอแจกแจงรายตัว)
                      </td>
                      <td className="artb-num">{formatMoney(subledger.reconciled_total)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {!loading && detail && activeTab === 'opening' && (
        <>
          <div className="artb-card">
            <div className="artb-card-header">
              <h2>1) ตั้งต้น / นำเข้ายอดยกมาตามผังบัญชี (งบทดลองยอดคุม)</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="artb-btn artb-btn--outline" onClick={handleDownloadOpeningControlTemplate}>
                  📄 ดาวน์โหลดเทมเพลต Excel
                </button>
                <button
                  type="button"
                  className="artb-btn artb-btn--primary"
                  disabled={busy || isLocked}
                  onClick={() => openingControlInputRef.current?.click()}
                >
                  📤 นำเข้า Excel งบทดลอง
                </button>
                <input
                  ref={openingControlInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  hidden
                  onChange={handleImportOpeningControlExcel}
                />
                <button
                  type="button"
                  className="artb-btn artb-btn--success"
                  disabled={busy || isLocked}
                  onClick={handleSaveOpeningBalances}
                >
                  💾 บันทึกยอดยกมาทั้งหมด
                </button>
              </div>
            </div>
            <div className="artb-table-wrap">
              <table className="artb-table">
                <thead>
                  <tr>
                    <th>รหัสบัญชี</th>
                    <th>ชื่อบัญชี</th>
                    <th style={{ width: 170 }}>ยอดยกมาตั้งต้น (เดบิต)</th>
                    <th style={{ width: 150 }}>จับคู่รายตัวได้แล้ว</th>
                    <th style={{ width: 160 }}>ส่วนต่างรอแจกแจง</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((l) => (
                    <tr key={l.account_code}>
                      <td className="artb-code">{l.account_code}</td>
                      <td>{l.account_name}</td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          disabled={isLocked}
                          value={openingDraft[l.account_code] ?? '0'}
                          onChange={(e) =>
                            setOpeningDraft((prev) => ({ ...prev, [l.account_code]: e.target.value }))
                          }
                          style={{ width: '100%', textAlign: 'right', padding: '4px 6px', border: '1px solid #cbd5e1', borderRadius: 6 }}
                        />
                      </td>
                      <td className="artb-num">{formatMoney(l.itemized_opening_total)}</td>
                      <td className="artb-num">
                        {Math.abs(l.unmatched_opening_balance) >= 0.01 ? (
                          <span className="artb-pill artb-pill--warn">
                            {formatMoney(l.unmatched_opening_balance)}
                          </span>
                        ) : (
                          '0.00'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>2) นำเข้ารายตัวค้างรับเดิมจาก Excel</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="artb-btn artb-btn--outline" onClick={handleDownloadOpeningSubledgerTemplate}>
                  📄 ดาวน์โหลดเทมเพลตรายตัว
                </button>
                <button
                  type="button"
                  className="artb-btn artb-btn--primary"
                  disabled={busy || isLocked}
                  onClick={() => openingSubledgerInputRef.current?.click()}
                >
                  📤 นำเข้า Excel รายตัวเก่า
                </button>
                <input
                  ref={openingSubledgerInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  hidden
                  onChange={handleImportOpeningSubledgerExcel}
                />
              </div>
            </div>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
              รองรับคอลัมน์: รหัสบัญชี (รวม .01 / .02), ประเภท (OPD/IPD), VN/AN, HN, ชื่อผู้ป่วย, วันที่รับบริการ, ยอดคงเหลือ, ยอดตัดแล้ว
            </p>
          </div>

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>2.5) นำเข้าทะเบียนคุมลูกหนี้ Excel 3 หมวด (หลายชีต: ภาครัฐ / ภายนอก / ระหว่างกัน)</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="artb-btn artb-btn--primary"
                  disabled={busy || isLocked}
                  onClick={() => multiSheetWorkbookInputRef.current?.click()}
                >
                  📂 เลือกไฟล์ Excel ทะเบียนลูกหนี้ (หลายชีต)
                </button>
                <input
                  ref={multiSheetWorkbookInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  hidden
                  onChange={handleSelectMultiSheetWorkbook}
                />
              </div>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: '#475569' }}>
              รองรับไฟล์ทะเบียนคุมลูกหนี้รายตัวของโรงพยาบาลทั้ง 3 เล่ม (23 ชีต) โดยจับคู่ชื่อชีตกับรหัสบัญชีอัตโนมัติ แปลงวันที่ พ.ศ./ค.ศ. ที่เพี้ยน คัดกรองแถวปิดยอด 0 และแจ้งเตือนยอดติดลบก่อนนำเข้าจริง
            </p>

            {workbookPreview && (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: 8,
                    padding: 10,
                    background: '#f8fafc',
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    fontSize: '0.84rem',
                  }}
                >
                  <div>
                    <div style={{ color: '#64748b' }}>ไฟล์</div>
                    <strong>{workbookPreview.fileName}</strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b' }}>จับคู่ชีตได้</div>
                    <strong>
                      {workbookPreview.totals.mappedSheetCount} / {workbookPreview.totals.sheetCount} ชีต
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b' }}>ค้างรับที่พร้อมนำเข้า</div>
                    <strong>{workbookPreview.totals.openRowCount.toLocaleString()} รายการ</strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b' }}>ยอดคงเหลือรวม</div>
                    <strong>{formatMoney(workbookPreview.totals.totalRemainingAmount)} บาท</strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b' }}>ข้ามยอด 0 / ติดลบ</div>
                    <strong>
                      {workbookPreview.totals.skippedZeroCount.toLocaleString()} /{' '}
                      <span style={{ color: workbookPreview.totals.negativeRowCount > 0 ? '#dc2626' : '#0f172a' }}>
                        {workbookPreview.totals.negativeRowCount}
                      </span>
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b' }}>แก้ไขอัตโนมัติ / รอตรวจวันที่</div>
                    <strong>
                      {workbookPreview.totals.dateAutoFixedCount.toLocaleString()} /{' '}
                      <span style={{ color: workbookPreview.totals.dateNeedsReviewCount > 0 ? '#d97706' : '#0f172a' }}>
                        {workbookPreview.totals.dateNeedsReviewCount}
                      </span>
                    </strong>
                  </div>
                </div>

                <div className="artb-table-wrap">
                  <table className="artb-table">
                    <thead>
                      <tr>
                        <th>ชื่อชีต</th>
                        <th>รหัสบัญชีปลายทาง</th>
                        <th>ประเภท</th>
                        <th className="artb-num">ค้างรับ (แถว)</th>
                        <th className="artb-num">ข้ามยอด 0</th>
                        <th className="artb-num">ยอดติดลบ</th>
                        <th className="artb-num">วันที่แก้/รอตรวจ</th>
                        <th className="artb-num">ยอดคงเหลือรวม</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workbookPreview.sheetSummaries.map((s) => (
                        <tr key={s.sheetName}>
                          <td>
                            <strong>{s.sheetName}</strong>
                            {s.allowBatchWithoutHn && (
                              <div style={{ fontSize: '0.75rem', color: '#64748b' }}>โหมดรายงวด/กลุ่ม</div>
                            )}
                          </td>
                          <td>
                            <select
                              value={workbookOverrides[s.sheetName] ?? s.mappedAccountCode ?? ''}
                              onChange={(e) => handleWorkbookSheetAccountChange(s.sheetName, e.target.value)}
                              style={{ maxWidth: 260, fontSize: '0.8rem' }}
                            >
                              <option value="">-- ยังไม่จับคู่บัญชี --</option>
                              {(meta?.accounts || []).map((acc) => (
                                <option key={acc.code} value={acc.code}>
                                  {acc.code} — {acc.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>{s.patientType}</td>
                          <td className="artb-num">{s.openRowCount.toLocaleString()}</td>
                          <td className="artb-num">{s.skippedZeroCount.toLocaleString()}</td>
                          <td className="artb-num" style={{ color: s.negativeRowCount > 0 ? '#dc2626' : undefined }}>
                            {s.negativeRowCount}
                          </td>
                          <td className="artb-num">
                            {s.dateAutoFixedCount.toLocaleString()} /{' '}
                            <span style={{ color: s.dateNeedsReviewCount > 0 ? '#d97706' : undefined }}>
                              {s.dateNeedsReviewCount}
                            </span>
                          </td>
                          <td className="artb-num">
                            <strong>{formatMoney(s.totalRemainingAmount)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {workbookPreview.anomalies.length > 0 && (
                  <div>
                    <button
                      type="button"
                      className="artb-btn artb-btn--outline"
                      onClick={() => setShowWorkbookAnomalies((prev) => !prev)}
                    >
                      {showWorkbookAnomalies ? 'ซ่อน' : 'ดู'}รายการตรวจพบความผิดปกติ / แก้ไขวันที่ (
                      {workbookPreview.anomalies.length.toLocaleString()} รายการแรก)
                    </button>
                    {showWorkbookAnomalies && (
                      <div
                        style={{
                          marginTop: 8,
                          maxHeight: 240,
                          overflowY: 'auto',
                          border: '1px solid #e2e8f0',
                          borderRadius: 6,
                          padding: 8,
                          fontSize: '0.8rem',
                          background: '#fff',
                        }}
                      >
                        {workbookPreview.anomalies.slice(0, 60).map((a, idx) => (
                          <div
                            key={`${a.sheetName}-${a.rowNumber}-${idx}`}
                            style={{ padding: '3px 0', borderBottom: '1px solid #f1f5f9' }}
                          >
                            <strong>[{a.type}]</strong> {a.sheetName} แถว {a.rowNumber}: {a.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 12,
                    paddingTop: 4,
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.85rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={workbookUpdateOpening}
                      onChange={(e) => setWorkbookUpdateOpening(e.target.checked)}
                    />
                    อัปเดตยอดยกมาคุม (Opening Balance) ในงบทดลองตามยอดรวมจากไฟล์นี้ด้วย
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="artb-btn artb-btn--outline"
                      disabled={busy}
                      onClick={() => {
                        setWorkbookPreview(null);
                        setWorkbookRawPayload(null);
                        setWorkbookOverrides({});
                      }}
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      className="artb-btn artb-btn--success"
                      disabled={busy || isLocked || workbookPreview.totals.openRowCount === 0}
                      onClick={handleCommitMultiSheetWorkbook}
                    >
                      ✅ ยืนยันนำเข้า ({workbookPreview.totals.openRowCount.toLocaleString()} รายการ)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>3) ดึง Visit ค้างรับย้อนหลังจาก HOSxP มาช่วยจับคู่รายตัว</h2>
            </div>
            <div className="artb-form-grid">
              <div className="artb-field">
                <label htmlFor="artb-hosxpStart">วันที่เริ่มต้น</label>
                <input id="artb-hosxpStart" type="date" value={hosxpStart} onChange={(e) => setHosxpStart(e.target.value)} />
              </div>
              <div className="artb-field">
                <label htmlFor="artb-hosxpEnd">วันที่สิ้นสุด</label>
                <input id="artb-hosxpEnd" type="date" value={hosxpEnd} onChange={(e) => setHosxpEnd(e.target.value)} />
              </div>
              <div className="artb-field">
                <label htmlFor="artb-hosxpAccount">กรองบัญชี (ไม่ระบุ = ทั้งหมด)</label>
                <select id="artb-hosxpAccount" value={hosxpAccount} onChange={(e) => setHosxpAccount(e.target.value)}>
                  <option value="">ทุกบัญชีลูกหนี้</option>
                  {detail.lines.map((l) => (
                    <option key={l.account_code} value={l.account_code}>
                      {l.account_code} — {l.account_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="artb-field">
                <label htmlFor="artb-hosxpScope">ประเภทผู้ป่วย</label>
                <select id="artb-hosxpScope" value={hosxpScope} onChange={(e) => setHosxpScope(e.target.value as 'ALL' | 'OPD' | 'IPD')}>
                  <option value="ALL">ทั้งหมด (OPD + IPD)</option>
                  <option value="OPD">OPD</option>
                  <option value="IPD">IPD</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button type="button" className="artb-btn artb-btn--primary" disabled={busy || isLocked} onClick={handlePreviewHosxpHistory}>
                🔎 ค้นหา Visit ค้างรับจาก HOSxP
              </button>
              {hosxpPreview.length > 0 && (
                <button type="button" className="artb-btn artb-btn--success" disabled={busy || isLocked} onClick={handleImportHosxpSelected}>
                  ✅ นำเข้ารายการที่เลือก ({hosxpSelectedKeys.size})
                </button>
              )}
            </div>
            {hosxpPreview.length > 0 && (
              <div className="artb-table-wrap">
                <table className="artb-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={hosxpSelectedKeys.size === hosxpPreview.length}
                          onChange={(e) =>
                            setHosxpSelectedKeys(
                              e.target.checked
                                ? new Set(hosxpPreview.map((it) => `${it.visit_key}|${it.account_code}`))
                                : new Set()
                            )
                          }
                        />
                      </th>
                      <th>รหัสบัญชี</th>
                      <th>ประเภท</th>
                      <th>HN</th>
                      <th>VN/AN</th>
                      <th>ชื่อผู้ป่วย</th>
                      <th>วันที่รับบริการ</th>
                      <th>ยอดค้าง</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hosxpPreview.slice(0, 100).map((it) => {
                      const k = `${it.visit_key}|${it.account_code}`;
                      return (
                        <tr key={k}>
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={hosxpSelectedKeys.has(k)}
                              onChange={(e) => {
                                const next = new Set(hosxpSelectedKeys);
                                if (e.target.checked) next.add(k);
                                else next.delete(k);
                                setHosxpSelectedKeys(next);
                              }}
                            />
                          </td>
                          <td className="artb-code">{it.account_code}</td>
                          <td style={{ textAlign: 'center' }}>{it.patient_type}</td>
                          <td className="artb-code">{it.hn}</td>
                          <td className="artb-code">{it.patient_type === 'IPD' ? (it.an || '-') : (it.vn || '-')}</td>
                          <td>{it.patient_name}</td>
                          <td style={{ textAlign: 'center' }}>{formatThaiDate(it.service_date)}</td>
                          <td className="artb-num">{formatMoney(it.initial_debt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {hosxpPreview.length > 100 && (
                  <p style={{ fontSize: '0.8rem', color: '#64748b' }}>
                    แสดงตัวอย่าง 100 รายการแรก จากทั้งหมด {hosxpPreview.length} รายการ (เมื่อกดนำเข้าจะนำเข้าตามจำนวนที่เลือกทั้งหมด)
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {!loading && detail && activeTab === 'autoMatch' && (
        <div className="artb-card">
          <div className="artb-card-header">
            <h2>⚡ จับคู่ตัดหนี้อัตโนมัติ (Auto-Match REP / STM)</h2>
            <button
              type="button"
              className="artb-btn artb-btn--primary"
              disabled={busy}
              onClick={handlePreviewAutoMatch}
            >
              🔍 ค้นหาคู่ตัดหนี้จาก REP/STM
            </button>
          </div>
          <p style={{ margin: '0 0 12px', fontSize: '0.84rem', color: '#475569' }}>
            เทียบรายการลูกหนี้รายตัวที่ค้างรับ (`OPEN/PARTIAL`) กับข้อมูลโอนเงิน STM และ REP ในระบบด้วยลำดับความแม่นยำ: AN ตรงกัน → REP+HN → HN+วันที่รับบริการ → CID+วันที่รับบริการ
          </p>

          <div className="artb-form-grid" style={{ marginBottom: 14 }}>
            <div className="artb-field">
              <label htmlFor="artb-autoMatchAccount">กรองบัญชีลูกหนี้</label>
              <select id="artb-autoMatchAccount" value={autoMatchAccount} onChange={(e) => setAutoMatchAccount(e.target.value)}>
                <option value="">ทุกบัญชีลูกหนี้ค้างรับ</option>
                {detail.lines.map((l) => (
                  <option key={l.account_code} value={l.account_code}>
                    {l.account_code} — {l.account_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="artb-field">
              <label htmlFor="artb-autoMatchSourceMode">แหล่งข้อมูลการจ่ายเงิน</label>
              <select id="artb-autoMatchSourceMode"
                value={autoMatchSourceMode}
                onChange={(e) => setAutoMatchSourceMode(e.target.value as 'BOTH' | 'STM' | 'REP')}
              >
                <option value="BOTH">ทั้ง STM และ REP (เน้น STM ก่อน)</option>
                <option value="STM">เฉพาะ STM (โอนเงินจริง)</option>
                <option value="REP">เฉพาะ REP (ตอบรับการเคลม)</option>
              </select>
            </div>
            <div className="artb-field">
              <label htmlFor="artb-autoMatchDateDiff">ความคลาดเคลื่อนวันที่รับบริการ</label>
              <select id="artb-autoMatchDateDiff"
                value={autoMatchDateDiff}
                onChange={(e) => setAutoMatchDateDiff(Number(e.target.value))}
              >
                <option value={0}>ตรงวันพอดี (±0 วัน)</option>
                <option value={1}>±1 วัน (แนะนำ)</option>
                <option value={3}>±3 วัน</option>
              </select>
            </div>
          </div>

          {autoMatchResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 8,
                  padding: 10,
                  background: '#f8fafc',
                  borderRadius: 8,
                  border: '1px solid #e2e8f0',
                  fontSize: '0.84rem',
                }}
              >
                <div>
                  <div style={{ color: '#64748b' }}>จับคู่ได้ / ค้างรับทั้งหมด</div>
                  <strong>
                    {autoMatchResult.matched_count.toLocaleString()} / {autoMatchResult.total_open_items.toLocaleString()}
                  </strong>
                </div>
                <div>
                  <div style={{ color: '#64748b' }}>ความมั่นใจสูง / ปานกลาง</div>
                  <strong>
                    {autoMatchResult.high_confidence_count.toLocaleString()} / {autoMatchResult.medium_confidence_count.toLocaleString()}
                  </strong>
                </div>
                <div>
                  <div style={{ color: '#64748b' }}>ยอดค้างรับที่จับคู่ได้</div>
                  <strong>{formatMoney(autoMatchResult.total_remaining_matched)} บาท</strong>
                </div>
                <div>
                  <div style={{ color: '#64748b' }}>ยอดจ่ายตาม STM/REP</div>
                  <strong>{formatMoney(autoMatchResult.total_paid_matched)} บาท</strong>
                </div>
                <div>
                  <div style={{ color: '#64748b' }}>ส่วนสูง (Over)</div>
                  <strong style={{ color: '#15803d' }}>{formatMoney(autoMatchResult.total_over_amount)} บาท</strong>
                </div>
                <div>
                  <div style={{ color: '#64748b' }}>ส่วนต่ำ (Under)</div>
                  <strong style={{ color: '#b45309' }}>{formatMoney(autoMatchResult.total_under_amount)} บาท</strong>
                </div>
              </div>

              {autoMatchResult.proposals.length === 0 ? (
                <div className="artb-alert artb-alert--warn">
                  ไม่พบคู่ตัดหนี้ที่ตรงกับเงื่อนไขในงวดนี้
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="artb-btn artb-btn--outline"
                        onClick={() => {
                          const all: Record<number, boolean> = {};
                          autoMatchResult.proposals.forEach((p) => {
                            all[p.subledger_id] = true;
                          });
                          setAutoMatchSelected(all);
                        }}
                      >
                        เลือกทั้งหมด
                      </button>
                      <button
                        type="button"
                        className="artb-btn artb-btn--outline"
                        onClick={() => setAutoMatchSelected({})}
                      >
                        ยกเลิกการเลือก
                      </button>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={autoMatchCloseUnder}
                          onChange={(e) => setAutoMatchCloseUnder(e.target.checked)}
                        />
                        ตัดปิดยอดส่วนต่ำเป็นรายการปรับปรุงพร้อมกันเลย
                      </label>
                    </div>
                    <button
                      type="button"
                      className="artb-btn artb-btn--success"
                      disabled={
                        busy ||
                        isLocked ||
                        !Object.values(autoMatchSelected).some(Boolean)
                      }
                      onClick={handleCommitAutoMatch}
                    >
                      ✅ ยืนยันตัดรับชำระ ({Object.values(autoMatchSelected).filter(Boolean).length} รายการ)
                    </button>
                  </div>

                  <div className="artb-table-wrap">
                    <table className="artb-table">
                      <thead>
                        <tr>
                          <th style={{ width: 32, textAlign: 'center' }}>เลือก</th>
                          <th>บัญชี</th>
                          <th>HN / AN</th>
                          <th>ชื่อ-สกุล</th>
                          <th>วันรับบริการ</th>
                          <th>แหล่งจ่าย / เอกสาร</th>
                          <th>กติกาจับคู่</th>
                          <th className="artb-num">ค้างรับ</th>
                          <th className="artb-num">จ่ายจริง</th>
                          <th className="artb-num">ส่วนสูง</th>
                          <th className="artb-num">ส่วนต่ำ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {autoMatchResult.proposals.slice(0, 200).map((p) => (
                          <tr key={p.subledger_id}>
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={Boolean(autoMatchSelected[p.subledger_id])}
                                onChange={(e) =>
                                  setAutoMatchSelected((prev) => ({
                                    ...prev,
                                    [p.subledger_id]: e.target.checked,
                                  }))
                                }
                              />
                            </td>
                            <td className="artb-code">{p.account_code}</td>
                            <td className="artb-code">
                              {p.hn}
                              {p.an ? ` / ${p.an}` : ''}
                            </td>
                            <td>{p.patient_name}</td>
                            <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                              {formatThaiDate(p.service_date)}
                            </td>
                            <td>
                              <strong>{p.source}</strong> {p.ref_no}
                              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                                โอน {formatThaiDate(p.transfer_date)}
                              </div>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <span
                                className={`artb-pill ${p.confidence === 'HIGH' ? 'artb-pill--ok' : 'artb-pill--warn'}`}
                              >
                                {p.match_rule}
                              </span>
                            </td>
                            <td className="artb-num">{formatMoney(p.remaining_balance)}</td>
                            <td className="artb-num">
                              <strong>{formatMoney(p.paid_amount)}</strong>
                            </td>
                            <td className="artb-num" style={{ color: p.over_amount > 0 ? '#15803d' : undefined }}>
                              {formatMoneyOrBlank(p.over_amount)}
                            </td>
                            <td className="artb-num" style={{ color: p.under_amount > 0 ? '#b45309' : undefined }}>
                              {formatMoneyOrBlank(p.under_amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {autoMatchResult.proposals.length > 200 && (
                      <p style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 6 }}>
                        แสดง 200 รายการแรก จากทั้งหมด {autoMatchResult.proposals.length.toLocaleString()} รายการที่จับคู่ได้
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Auto-Match Batch History & Void */}
          <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0, fontSize: '1rem' }}>📜 ประวัติชุดตัดหนี้เร็ว Auto-Match ในงวดนี้ &amp; ยกเลิกคืนยอด (Void)</h3>
              <button
                type="button"
                className="artb-btn artb-btn--outline"
                disabled={autoMatchBatchesLoading}
                onClick={() => void loadAutoMatchBatches(detail.period.id)}
              >
                🔄 รีเฟรชประวัติ
              </button>
            </div>
            {autoMatchBatchesLoading ? (
              <p style={{ fontSize: '0.84rem', color: '#64748b' }}>กำลังโหลดประวัติชุดตัดหนี้เร็ว...</p>
            ) : autoMatchBatches.length === 0 ? (
              <p style={{ fontSize: '0.84rem', color: '#64748b', margin: 0 }}>
                ยังไม่มีประวัติการตัดหนี้เร็ว Auto-Match ในงวดนี้
              </p>
            ) : (
              <div className="artb-table-wrap">
                <table className="artb-table">
                  <thead>
                    <tr>
                      <th>รหัสชุดตัดเร็ว</th>
                      <th>สถานะ</th>
                      <th>วันที่บันทึก</th>
                      <th>จำนวนบัญชี</th>
                      <th className="artb-num">ยอดเครดิตรวม</th>
                      <th>รายละเอียด</th>
                      <th>ผู้บันทึก</th>
                      <th style={{ textAlign: 'center' }}>จัดการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {autoMatchBatches.map((b) => {
                      const isVoided = b.status === 'VOIDED';
                      return (
                        <tr key={b.batch_ref} style={{ opacity: isVoided ? 0.65 : 1 }}>
                          <td className="artb-code" style={{ textDecoration: isVoided ? 'line-through' : undefined }}>
                            {b.batch_ref}
                          </td>
                          <td>
                            {isVoided ? (
                              <span className="artb-pill artb-pill--warn" title={b.void_reason || ''}>
                                🚫 ยกเลิกแล้ว ({b.voided_by || '-'})
                              </span>
                            ) : (
                              <span className="artb-pill artb-pill--ok">✅ ปกติ</span>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{formatThaiDate(b.entry_date)}</td>
                          <td style={{ textAlign: 'center' }}>{b.account_count}</td>
                          <td className="artb-num"><strong>{formatMoney(b.total_credit_amount)}</strong></td>
                          <td style={{ fontSize: '0.78rem' }}>
                            {b.descriptions.slice(0, 2).join(' | ')}
                            {b.void_reason ? ` (เหตุผลยกเลิก: ${b.void_reason})` : ''}
                          </td>
                          <td>{b.created_by}</td>
                          <td style={{ textAlign: 'center' }}>
                            {!isVoided && (
                              <button
                                type="button"
                                className="artb-btn artb-btn--danger"
                                style={{ padding: '3px 9px', fontSize: '0.76rem' }}
                                disabled={busy || isLocked}
                                onClick={() => void handleVoidAutoMatchBatch(b.batch_ref)}
                              >
                                🚫 ยกเลิก (Void)
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* แบบ 4 แบบและรายงาน 8 รูปแบบไม่ใช้ข้อมูลงวด จึงต้องเปิดได้แม้งบทดลองโหลดไม่สำเร็จ */}
      {activeTab === 'reports' && (
        <>
          <div className="artb-subtabs no-print">
            <button
              type="button"
              className={`artb-subtab ${reportSubTab === 'rollup54' ? 'is-active' : ''}`}
              onClick={() => setReportSubTab('rollup54')}
            >
              🏛️ 1. สรุปผังมาตรฐาน สธ. 54 บัญชี (Roll-up &amp; เทียบ HOSxP)
            </button>
            <button
              type="button"
              className={`artb-subtab ${reportSubTab === 'aging' ? 'is-active' : ''}`}
              onClick={() => setReportSubTab('aging')}
            >
              📊 2. อายุลูกหนี้ (Aging) / รพ.คู่กรณี &amp; Export Excel 3 หมวด
            </button>
            <button
              type="button"
              className={`artb-subtab ${reportSubTab === 'official4' ? 'is-active' : ''}`}
              onClick={() => setReportSubTab('official4')}
            >
              📑 3. แบบลูกหนี้ราชการ 4 แบบ
            </button>
            <button
              type="button"
              className={`artb-subtab ${reportSubTab === 'standard6' ? 'is-active' : ''}`}
              onClick={() => setReportSubTab('standard6')}
            >
              📋 4. รายงานลูกหนี้มาตรฐาน 8 รูปแบบ
            </button>
          </div>

          {!loading && detail && reportSubTab === 'rollup54' && (
            <div className="artb-card">
              <div className="artb-card-header">
                <div>
                  <h2 style={{ marginBottom: 4 }}>
                    สรุปทะเบียนลูกหนี้ตามผังบัญชีมาตรฐาน สธ. 54 บัญชี (รวมยอดบัญชีย่อยระดับ 4 อัตโนมัติ)
                  </h2>
                  <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
                    บัญชีย่อยระดับ 4 เช่น .216.01/.02, .301.01, .302.01, .307.01/.02/.03 (รวม ปกส.ไต) ถูก Roll-up ขึ้นรหัสแม่ 3 หลักอัตโนมัติ โดยยอดรวมตรงกับงบทดลอง 100%
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={compareHosxp}
                      onChange={(e) => setCompareHosxp(e.target.checked)}
                    />
                    เทียบยอดดึงสด HOSxP ประจำเดือน
                  </label>
                  <button
                    type="button"
                    className="artb-btn artb-btn--outline"
                    disabled={!rollupReport || rollupLoading}
                    onClick={handlePrintOfficial54}
                  >
                    🖨️ พิมพ์ A4 (54 บัญชี)
                  </button>
                  <button
                    type="button"
                    className="artb-btn artb-btn--success"
                    disabled={!rollupReport || rollupLoading}
                    onClick={handleExportOfficial54Excel}
                  >
                    📥 ส่งออก Excel
                  </button>
                </div>
              </div>

              {rollupLoading && <p>กำลังประมวลผลรายงาน Roll-up 54 บัญชีมาตรฐาน...</p>}

              {!rollupLoading && rollupReport && (
                <div className="artb-table-wrap">
                  <table className="artb-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>รหัสบัญชีแม่</th>
                        <th>ชื่อบัญชีมาตรฐาน สธ. (54 บัญชี)</th>
                        <th className="artb-num">ยอดยกมา (Dr.)</th>
                        <th className="artb-num">ตั้งเพิ่ม (Dr.)</th>
                        <th className="artb-num">Cr. ใบสำคัญ</th>
                        <th className="artb-num">Cr. ตัดเร็ว</th>
                        <th className="artb-num">Cr. ปรับลด/เหมา</th>
                        <th className="artb-num">คงเหลือยกไป</th>
                        {compareHosxp && <th className="artb-num">ดึงสด HOSxP</th>}
                        {compareHosxp && <th className="artb-num">ผลต่าง</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rollupReport.rows.map((r) => {
                        const hasSubs = r.sub_accounts.length > 0;
                        const isExp = Boolean(expandedRollupCodes[r.code]);
                        return (
                          <React.Fragment key={r.code}>
                            <tr>
                              <td style={{ textAlign: 'center' }}>{r.order}</td>
                              <td className="artb-code">{r.code}</td>
                              <td>
                                {r.name}
                                {hasSubs && (
                                  <button
                                    type="button"
                                    className="artb-btn artb-btn--outline"
                                    style={{ marginLeft: 8, padding: '2px 7px', fontSize: '0.72rem' }}
                                    onClick={() =>
                                      setExpandedRollupCodes((prev) => ({ ...prev, [r.code]: !isExp }))
                                    }
                                  >
                                    {isExp ? '▲ ซ่อนบัญชีย่อย' : `▼ ดู ${r.sub_accounts.length} บัญชีย่อย`}
                                  </button>
                                )}
                              </td>
                              <td className="artb-num">{formatMoneyOrBlank(r.opening_balance)}</td>
                              <td className="artb-num">{formatMoneyOrBlank(r.total_debit)}</td>
                              <td className="artb-num">{formatMoneyOrBlank(r.credit_settlement)}</td>
                              <td className="artb-num">{formatMoneyOrBlank(r.credit_auto_match)}</td>
                              <td className="artb-num">{formatMoneyOrBlank(r.credit_adjustment)}</td>
                              <td className="artb-num"><strong>{formatMoneyOrBlank(r.closing_balance)}</strong></td>
                              {compareHosxp && (
                                <td className="artb-num">{formatMoneyOrBlank(r.hosxp_live_debit ?? 0)}</td>
                              )}
                              {compareHosxp && (
                                <td
                                  className="artb-num"
                                  style={{
                                    color:
                                      Math.abs(Number(r.hosxp_diff || 0)) >= 0.01 ? '#dc2626' : '#16a34a',
                                    fontWeight: 600,
                                  }}
                                >
                                  {formatMoneyOrBlank(r.hosxp_diff ?? 0)}
                                </td>
                              )}
                            </tr>
                            {hasSubs &&
                              isExp &&
                              r.sub_accounts.map((sub) => (
                                <tr key={sub.code} style={{ background: '#f8fafc', fontSize: '0.82rem' }}>
                                  <td />
                                  <td className="artb-code" style={{ paddingLeft: 16 }}>
                                    ↳ {sub.code}
                                  </td>
                                  <td style={{ color: '#475569' }}>{sub.name}</td>
                                  <td className="artb-num">{formatMoneyOrBlank(sub.opening_balance)}</td>
                                  <td className="artb-num">{formatMoneyOrBlank(sub.total_debit)}</td>
                                  <td className="artb-num" colSpan={3} style={{ textAlign: 'right', color: '#64748b' }}>
                                    รวม Cr.: {formatMoneyOrBlank(sub.total_credit)}
                                  </td>
                                  <td className="artb-num">{formatMoneyOrBlank(sub.closing_balance)}</td>
                                  {compareHosxp && <td colSpan={2} />}
                                </tr>
                              ))}
                          </React.Fragment>
                        );
                      })}
                      <tr className="artb-row-grand">
                        <td colSpan={3} style={{ textAlign: 'right' }}>
                          รวมทั้งสิ้น (54 บัญชีมาตรฐาน)
                        </td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.opening_balance)}</td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.total_debit)}</td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.credit_settlement)}</td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.credit_auto_match)}</td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.credit_adjustment)}</td>
                        <td className="artb-num">{formatMoney(rollupReport.totals.closing_balance)}</td>
                        {compareHosxp && (
                          <td className="artb-num">{formatMoney(rollupReport.totals.hosxp_live_debit)}</td>
                        )}
                        {compareHosxp && (
                          <td className="artb-num">
                            {formatMoney(
                              rollupReport.totals.total_debit - rollupReport.totals.hosxp_live_debit
                            )}
                          </td>
                        )}
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {reportSubTab === 'official4' && <OfficialReceivablePage />}

          {reportSubTab === 'standard6' && <ReceivableStandardReportPage />}

          {!loading && detail && reportSubTab === 'aging' && (
            <>
          <div className="artb-card">
            <div className="artb-card-header">
              <h2>📥 ส่งออกทะเบียนคุมลูกหนี้รายตัว Excel 3 หมวดมาตรฐาน สธ.</h2>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: '#475569' }}>
              ส่งออกรายการลูกหนี้ค้างรับปัจจุบันกลับเป็นไฟล์ Excel แยกชีตตามโครงสร้างเดิมของงานบัญชี (ภาครัฐ 11 ชีต / ภายนอก 9 ชีต / ระหว่างกัน 3 ชีต) พร้อมแถวสรุปยอดรวมทุกชีต
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="artb-btn artb-btn--success"
                disabled={busy}
                onClick={() => handleExportStandardWorkbook('GOV')}
              >
                📥 ทะเบียนลูกหนี้ภาครัฐ.xlsx (11 ชีต)
              </button>
              <button
                type="button"
                className="artb-btn artb-btn--success"
                disabled={busy}
                onClick={() => handleExportStandardWorkbook('EXTERNAL')}
              >
                📥 ทะเบียนลูกหนี้ภายนอก.xlsx (9 ชีต)
              </button>
              <button
                type="button"
                className="artb-btn artb-btn--success"
                disabled={busy}
                onClick={() => handleExportStandardWorkbook('INTER_HOSPITAL')}
              >
                📥 ทะเบียนลูกหนี้ระหว่างกัน.xlsx (3 ชีต)
              </button>
            </div>
          </div>

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>📊 วิเคราะห์อายุลูกหนี้ (AR Aging) ณ วันที่ {formatThaiDate(agingReport?.as_of_date || detail.period.end_date)}</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  value={agingCategory}
                  onChange={(e) =>
                    setAgingCategory(e.target.value as 'ALL' | 'GOV' | 'EXTERNAL' | 'INTER_HOSPITAL')
                  }
                  style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                >
                  <option value="ALL">ทุกหมวด (ภาครัฐ + ภายนอก + ระหว่างกัน)</option>
                  <option value="GOV">เฉพาะลูกหนี้ภาครัฐ</option>
                  <option value="EXTERNAL">เฉพาะลูกหนี้ภายนอก</option>
                  <option value="INTER_HOSPITAL">เฉพาะลูกหนี้ระหว่างกัน</option>
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={agingOnlyAnomalies}
                    onChange={(e) => setAgingOnlyAnomalies(e.target.checked)}
                  />
                  เฉพาะรายการวันที่เพี้ยน/แก้อัตโนมัติ
                </label>
                <button
                  type="button"
                  className="artb-btn artb-btn--outline"
                  disabled={!agingReport}
                  onClick={handleExportAgingExcel}
                >
                  📥 Export Aging Excel
                </button>
              </div>
            </div>

            {agingLoading && <p>กำลังคำนวณอายุลูกหนี้...</p>}

            {!agingLoading && agingReport && (
              <>
                <div className="artb-kpi-grid" style={{ marginBottom: 14 }}>
                  {agingReport.categories.map((cat) => (
                    <div key={cat.category} className="artb-kpi-card">
                      <div className="artb-kpi-label">{cat.category_label}</div>
                      <div className="artb-kpi-value">{formatMoney(cat.total)}</div>
                      <div className="artb-kpi-sub">
                        {cat.item_count.toLocaleString()} รายการ | เกิน 180 วัน:{' '}
                        <strong>{formatMoney(cat.b181_365 + cat.b_over_365)}</strong>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="artb-table-wrap">
                  <table className="artb-table">
                    <thead>
                      <tr>
                        <th>รหัสบัญชี</th>
                        <th>ชื่อบัญชี</th>
                        <th className="artb-num">จำนวน</th>
                        <th className="artb-num">0–30 วัน</th>
                        <th className="artb-num">31–60 วัน</th>
                        <th className="artb-num">61–90 วัน</th>
                        <th className="artb-num">91–180 วัน</th>
                        <th className="artb-num">181–365 วัน</th>
                        <th className="artb-num">&gt;365 วัน</th>
                        <th className="artb-num">รวมค้างรับ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agingReport.accounts.length === 0 ? (
                        <tr>
                          <td colSpan={10} style={{ textAlign: 'center', color: '#64748b', padding: 18 }}>
                            ไม่พบรายการลูกหนี้ค้างรับตามเงื่อนไขที่เลือก
                          </td>
                        </tr>
                      ) : (
                        agingReport.accounts.map((a) => (
                          <tr key={a.account_code}>
                            <td className="artb-code">{a.account_code}</td>
                            <td>
                              {a.account_name}
                              {a.date_needs_review_count > 0 && (
                                <span className="artb-pill artb-pill--warn" style={{ marginLeft: 6 }}>
                                  รอตรวจวันที่ {a.date_needs_review_count}
                                </span>
                              )}
                            </td>
                            <td className="artb-num">{a.item_count.toLocaleString()}</td>
                            <td className="artb-num">{formatMoneyOrBlank(a.b0_30)}</td>
                            <td className="artb-num">{formatMoneyOrBlank(a.b31_60)}</td>
                            <td className="artb-num">{formatMoneyOrBlank(a.b61_90)}</td>
                            <td className="artb-num">{formatMoneyOrBlank(a.b91_180)}</td>
                            <td className="artb-num">{formatMoneyOrBlank(a.b181_365)}</td>
                            <td className="artb-num" style={{ color: a.b_over_365 > 0 ? '#dc2626' : undefined }}>
                              {formatMoneyOrBlank(a.b_over_365)}
                            </td>
                            <td className="artb-num">
                              <strong>{formatMoney(a.total)}</strong>
                            </td>
                          </tr>
                        ))
                      )}
                      <tr className="artb-row-subtotal">
                        <td colSpan={2} style={{ textAlign: 'right' }}>
                          รวมทั้งสิ้น
                        </td>
                        <td className="artb-num">{agingReport.grand_total.item_count.toLocaleString()}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b0_30)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b31_60)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b61_90)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b91_180)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b181_365)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.b_over_365)}</td>
                        <td className="artb-num">{formatMoney(agingReport.grand_total.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>🏥 รายงานลูกหนี้ระหว่างกันแยกตาม รพ.คู่กรณี / หน่วยงาน (Counterparty Statement)</h2>
            </div>
            {!agingLoading && counterpartyReport && (
              <>
                <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: '#475569' }}>
                  พบทั้งหมด <strong>{counterpartyReport.total_counterparties.toLocaleString()}</strong> หน่วยงาน/รพ. |{' '}
                  <strong>{counterpartyReport.total_items.toLocaleString()}</strong> รายการ | ยอดค้างรับรวม{' '}
                  <strong>{formatMoney(counterpartyReport.total_remaining)}</strong> บาท
                </p>
                <div className="artb-table-wrap">
                  <table className="artb-table">
                    <thead>
                      <tr>
                        <th>รพ.คู่กรณี / หน่วยงาน</th>
                        <th>รหัสบัญชี</th>
                        <th className="artb-num">จำนวนรายการ</th>
                        <th className="artb-num">0–90 วัน</th>
                        <th className="artb-num">91–180 วัน</th>
                        <th className="artb-num">&gt;180 วัน</th>
                        <th className="artb-num">ยอดค้างรับรวม</th>
                        <th style={{ textAlign: 'center' }}>ใบแจ้งยอด</th>
                      </tr>
                    </thead>
                    <tbody>
                      {counterpartyReport.groups.length === 0 ? (
                        <tr>
                          <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: 18 }}>
                            ยังไม่มีรายการที่มีชื่อ รพ.คู่กรณี (นำเข้าจากไฟล์ทะเบียนลูกหนี้ระหว่างกันเพื่อแสดงข้อมูลที่นี่)
                          </td>
                        </tr>
                      ) : (
                        counterpartyReport.groups.map((grp) => (
                          <tr key={grp.counterparty_name}>
                            <td>
                              <strong>{grp.counterparty_name}</strong>
                            </td>
                            <td className="artb-code">{grp.account_codes.join(', ')}</td>
                            <td className="artb-num">{grp.item_count.toLocaleString()}</td>
                            <td className="artb-num">{formatMoneyOrBlank(grp.b0_90)}</td>
                            <td className="artb-num">{formatMoneyOrBlank(grp.b91_180)}</td>
                            <td className="artb-num" style={{ color: grp.b_over_180 > 0 ? '#dc2626' : undefined }}>
                              {formatMoneyOrBlank(grp.b_over_180)}
                            </td>
                            <td className="artb-num">
                              <strong>{formatMoney(grp.total_remaining)}</strong>
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="artb-btn artb-btn--outline"
                                style={{ padding: '4px 8px', fontSize: '0.76rem', marginRight: 4 }}
                                onClick={() => handlePrintCounterpartyStatement(grp)}
                              >
                                🖨️ A4
                              </button>
                              <button
                                type="button"
                                className="artb-btn artb-btn--success"
                                style={{ padding: '4px 8px', fontSize: '0.76rem' }}
                                onClick={() => handleExportCounterpartyExcel(grp)}
                              >
                                📥 Excel
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
            </>
          )}
        </>
      )}

      {!loading && detail && activeTab === 'manual' && (
        <>
          <div className="artb-card">
            <div className="artb-card-header">
              <h2>บันทึกรายการปรับปรุง / ตัดเหมาสิ้นเดือน</h2>
              <button
                type="button"
                className="artb-btn artb-btn--warning"
                disabled={busy || isLocked}
                onClick={handleCapitationClear}
              >
                ✨ ตัดเหมาอัตโนมัติ (.103 / .201 / .209)
              </button>
            </div>
            <form onSubmit={handleAddManualEntry}>
              <div className="artb-form-grid">
                <div className="artb-field">
                  <label htmlFor="artb-manualAccount">รหัสบัญชี</label>
                  <select id="artb-manualAccount" value={manualAccount} onChange={(e) => setManualAccount(e.target.value)} disabled={isLocked}>
                    {detail.lines.map((l) => (
                      <option key={l.account_code} value={l.account_code}>
                        {l.account_code} — {l.account_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="artb-field">
                  <label htmlFor="artb-manualType">ประเภทรายการ</label>
                  <select id="artb-manualType"
                    value={manualType}
                    onChange={(e) => setManualType(e.target.value as TrialBalanceManualEntryType)}
                    disabled={isLocked}
                  >
                    <option value="MANUAL_CREDIT">ปรับปรุงลด (Cr.)</option>
                    <option value="MANUAL_DEBIT">ปรับปรุงเพิ่ม (Dr.)</option>
                    <option value="CAPITATION_CLEAR">ตัดเหมา/ปรับปรุงสิ้นเดือน (Cr.)</option>
                    <option value="UNMATCHED_CLEAR">ตัดยอดยกมารอแจกแจง (Cr.)</option>
                  </select>
                </div>
                <div className="artb-field">
                  <label htmlFor="artb-manualAmount">จำนวนเงิน (บาท)</label>
                  <input id="artb-manualAmount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                    disabled={isLocked}
                    required
                  />
                </div>
                <div className="artb-field">
                  <label htmlFor="artb-manualDate">วันที่เอกสาร</label>
                  <input id="artb-manualDate"
                    type="date"
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    disabled={isLocked}
                  />
                </div>
                <div className="artb-field">
                  <label htmlFor="artb-manualRefNo">เลขที่อ้างอิง</label>
                  <input id="artb-manualRefNo"
                    type="text"
                    placeholder="เช่น JV-2569-09"
                    value={manualRefNo}
                    onChange={(e) => setManualRefNo(e.target.value)}
                    disabled={isLocked}
                  />
                </div>
                <div className="artb-field">
                  <label htmlFor="artb-manualDesc">คำอธิบาย</label>
                  <input id="artb-manualDesc"
                    type="text"
                    placeholder="เหตุผลการปรับปรุง..."
                    value={manualDesc}
                    onChange={(e) => setManualDesc(e.target.value)}
                    disabled={isLocked}
                  />
                </div>
              </div>
              <button type="submit" className="artb-btn artb-btn--primary" disabled={busy || isLocked}>
                ➕ บันทึกรายการปรับปรุง
              </button>
            </form>

            <div className="artb-table-wrap" style={{ marginTop: 14 }}>
              <table className="artb-table">
                <thead>
                  <tr>
                    <th>วันที่</th>
                    <th>รหัสบัญชี</th>
                    <th>ประเภท</th>
                    <th>เลขที่อ้างอิง</th>
                    <th>คำอธิบาย</th>
                    <th>จำนวนเงิน</th>
                    <th>ผู้บันทึก</th>
                    <th>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.manual_entries.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: 14 }}>
                        ยังไม่มีรายการปรับปรุงในงวดนี้
                      </td>
                    </tr>
                  ) : (
                    detail.manual_entries.map((m) => {
                      const isEntryVoided = m.status === 'VOIDED';
                      return (
                        <tr key={m.id} style={{ opacity: isEntryVoided ? 0.6 : 1 }}>
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>{formatThaiDate(m.entry_date)}</td>
                          <td className="artb-code">{m.account_code}</td>
                          <td>
                            {ENTRY_TYPE_LABELS[m.entry_type] || m.entry_type}
                            {isEntryVoided && (
                              <span className="artb-pill artb-pill--warn" style={{ marginLeft: 6 }}>
                                VOIDED
                              </span>
                            )}
                          </td>
                          <td>{m.ref_no || '-'}</td>
                          <td>
                            {m.description || '-'}
                            {m.void_reason ? ` (ยกเลิก: ${m.void_reason})` : ''}
                          </td>
                          <td className="artb-num" style={{ textDecoration: isEntryVoided ? 'line-through' : undefined }}>
                            {formatMoney(m.amount)}
                          </td>
                          <td>{m.created_by}</td>
                          <td style={{ textAlign: 'center' }}>
                            {!isEntryVoided && (
                              <button
                                type="button"
                                className="artb-btn artb-btn--danger"
                                style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                                disabled={busy || isLocked}
                                onClick={() => handleDeleteManualEntry(m.id)}
                              >
                                ลบ
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {isAdminUser && (
            <div className="artb-card artb-reset-card">
              <div className="artb-card-header">
                <h2>🧹 ล้างข้อมูลรายงวดเพื่อตั้งต้นใหม่ (เฉพาะผู้ดูแลระบบ Admin)</h2>
              </div>
              <p style={{ margin: '0 0 12px', fontSize: '0.84rem', color: '#7f1d1d' }}>
                ใช้สำหรับล้างข้อมูลทดสอบในงวดที่เลือกเพื่อเริ่มต้นนำเข้ายอดยกมา / ตั้งลูกหนี้รายเดือนใหม่จากหน้าเว็บอย่างปลอดภัย (ต้องปลดล็อกงวดก่อน และทุกครั้งที่ล้างจะถูกบันทึกใน Audit Log)
              </p>
              <form onSubmit={handleAdminResetPeriod}>
                <div className="artb-form-grid">
                  <div className="artb-field">
                    <label htmlFor="artb-resetScope">ขอบเขตการล้างข้อมูล</label>
                    <select id="artb-resetScope"
                      value={resetScope}
                      onChange={(e) =>
                        setResetScope(
                          e.target.value as 'POSTING_AND_MANUAL' | 'FULL_PERIOD_INCLUDING_OPENING'
                        )
                      }
                      disabled={isLocked || busy}
                    >
                      <option value="POSTING_AND_MANUAL">
                        ล้างเฉพาะรายการตั้งหนี้รายเดือน &amp; ปรับปรุงของงวดนี้ (คงยอดยกมาไว้)
                      </option>
                      <option value="FULL_PERIOD_INCLUDING_OPENING">
                        ล้างข้อมูลทั้งงวด (รวมยอดยกมา + รายตัวนำเข้า Excel + ตั้งหนี้รายเดือน)
                      </option>
                    </select>
                  </div>
                  <div className="artb-field">
                    <label>พิมพ์รหัสงวด &quot;{detail.period.period_ym}&quot; เพื่อยืนยัน</label>
                    <input
                      type="text"
                      placeholder={detail.period.period_ym}
                      value={resetConfirmYm}
                      onChange={(e) => setResetConfirmYm(e.target.value)}
                      disabled={isLocked || busy}
                    />
                  </div>
                  <div className="artb-field">
                    <label htmlFor="artb-resetReason">เหตุผลการล้างข้อมูล (บันทึก Audit Log)</label>
                    <input id="artb-resetReason"
                      type="text"
                      placeholder="เช่น ล้างข้อมูลทดสอบเพื่อตั้งต้นงวดจริง..."
                      value={resetReason}
                      onChange={(e) => setResetReason(e.target.value)}
                      disabled={isLocked || busy}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="artb-btn artb-btn--danger"
                  disabled={
                    busy ||
                    isLocked ||
                    resetConfirmYm.trim() !== detail.period.period_ym ||
                    resetReason.trim().length < 4
                  }
                >
                  🧹 ยืนยันล้างข้อมูลรายงวด {detail.period.period_ym}
                </button>
                {isLocked && (
                  <span style={{ marginLeft: 10, fontSize: '0.82rem', color: '#b91c1c' }}>
                    * กรุณากดปุ่ม &quot;ปลดล็อกงวด&quot; ด้านบนก่อนล้างข้อมูล
                  </span>
                )}
              </form>
            </div>
          )}

          <div className="artb-card">
            <div className="artb-card-header">
              <h2>ประวัติการดำเนินการ / Audit Log ประจำงวด</h2>
            </div>
            <div className="artb-table-wrap">
              <table className="artb-table">
                <thead>
                  <tr>
                    <th>เวลา</th>
                    <th>การดำเนินการ</th>
                    <th>ผู้ดำเนินการ</th>
                    <th>รายละเอียด / เหตุผล</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.period.audit_log.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', color: '#64748b', padding: 12 }}>
                        ยังไม่มีประวัติการบันทึก
                      </td>
                    </tr>
                  ) : (
                    detail.period.audit_log.slice().reverse().map((log, i) => (
                      <tr key={i}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatThaiDateTime(log.at)}</td>
                        <td style={{ textAlign: 'center' }}>{log.action}</td>
                        <td>{log.by}</td>
                        <td>{log.reason || '-'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {unlockModalOpen && (
        <div className="artb-modal-backdrop" onClick={() => setUnlockModalOpen(false)}>
          <div className="artb-modal" onClick={(e) => e.stopPropagation()}>
            <h3>🔓 ปลดล็อกงวดส่งบัญชี</h3>
            <p style={{ fontSize: '0.85rem', color: '#475569' }}>
              กรุณาระบุเหตุผลในการปลดล็อกงวด {detail?.period.period_label} ระบบจะบันทึกชื่อผู้ปลดล็อกและเวลาลง Audit Log
            </p>
            <div className="artb-field">
              <label htmlFor="artb-unlockReason">เหตุผลการปลดล็อก</label>
              <textarea id="artb-unlockReason"
                rows={3}
                value={unlockReason}
                onChange={(e) => setUnlockReason(e.target.value)}
                placeholder="เช่น งานบัญชีตีกลับมาให้แก้ไขใบสำคัญ..."
              />
            </div>
            <div className="artb-modal-actions">
              <button type="button" className="artb-btn artb-btn--outline" onClick={() => setUnlockModalOpen(false)}>
                ยกเลิก
              </button>
              <button type="button" className="artb-btn artb-btn--danger" disabled={busy} onClick={handleUnlockConfirm}>
                ยืนยันปลดล็อก
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
