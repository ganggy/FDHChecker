import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  arTrialBalanceApi,
  type MonthlyPostingCandidateRow,
  type MonthlyPostingOverview,
  type RetroactiveMonthlyDiffResult,
  type TrialBalancePeriod,
} from '../services/arTrialBalanceApi';
import { fetchAppSettings } from '../services/hosxpService';
import { ReceivableMappingSettings } from '../components/ReceivableMappingSettings';
import { ArHead, ArTabs, Metric, Metrics } from '../components/ArPage';
import { Field, Filters, Notice, Pill } from '../components/WorkPage';
import { consumeArTabIntent } from '../utils/navigationState';
import { readArWorkMonth, saveArWorkMonth } from '../utils/arWorkMonth';

/** จำนวนแถวที่วาดบนจอ รายการที่เหลือดูได้จากตัวกรองหรือ Excel */
const SHOWN_CANDIDATES = 500;
const SHOWN_CHANGES = 300;

type Page1Tab = 'posting' | 'adjustment' | 'mapping';

type Signer = { name?: string; position?: string };
type ReceivableSettings = {
  hospital_name?: string;
  hospital_code?: string;
  receivable_signers?: {
    director?: Signer;
    insurance_head?: Signer;
    finance?: Signer;
  };
};

interface IssuedMemoSummary {
  id: number;
  memo_no: string;
  doc_book_no: string | null;
  memo_date: string;
  period_label: string | null;
  subject: string;
  total_cases: number;
  total_old_debt: number;
  total_new_debt: number;
  net_diff_amount: number;
  status: 'ISSUED' | 'CANCELLED';
  created_by: string;
}

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

const currentMonthYm = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatMoney = (value: unknown): string => {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatThaiShortDate = (iso?: string | null): string => {
  if (!iso) return '-';
  const parts = String(iso).slice(0, 10).split('-');
  if (parts.length !== 3) return String(iso);
  return `${Number(parts[2])} ${THAI_MONTHS_SHORT[Number(parts[1]) - 1] || parts[1]} ${Number(parts[0]) + 543}`;
};

const formatPeriodLabel = (ym: string): string => {
  const [y, m] = String(ym || '').split('-');
  if (!y || !m) return ym;
  return `${THAI_MONTHS[Number(m) - 1] || m} ${Number(y) + 543}`;
};

const escapeHtml = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const CHANGE_TYPE_LABELS: Record<string, string> = {
  RIGHT_CHANGE: 'เปลี่ยนสิทธิ',
  AMOUNT_CHANGE: 'แก้ค่ารักษา/ยอดค้าง',
  BOTH_CHANGE: 'เปลี่ยนสิทธิ + ยอดเงิน',
  LATE_ADD: 'เพิ่มรายการย้อนหลัง',
  REMOVED: 'ยกเลิก/ยอดเป็น 0',
};

export const ReceivablePage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Page1Tab>('posting');
  const [settings, setSettings] = useState<ReceivableSettings | null>(null);

  // Tab 1: Monthly Posting State
  const [periodYm, setPeriodYm] = useState<string>(() => readArWorkMonth(currentMonthYm()));
  useEffect(() => saveArWorkMonth(periodYm), [periodYm]);
  const [patientScope, setPatientScope] = useState<'ALL' | 'OPD' | 'IPD'>('ALL');
  const [selectedPttype, setSelectedPttype] = useState<string>('ALL');
  const [stateFilter, setStateFilter] = useState<'ALL' | 'NEW' | 'POSTED' | 'CHANGED'>('ALL');
  const [search, setSearch] = useState<string>('');

  const [overview, setOverview] = useState<MonthlyPostingOverview | null>(null);
  const [candidates, setCandidates] = useState<MonthlyPostingCandidateRow[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [postingBusy, setPostingBusy] = useState(false);

  // Tab 2: Retroactive Locked-Period Diff & Adjustment Memo State
  const [periods, setPeriods] = useState<TrialBalancePeriod[]>([]);
  const [auditYm, setAuditYm] = useState<string>('');
  const [diffResult, setDiffResult] = useState<RetroactiveMonthlyDiffResult | null>(null);
  const [diffSelected, setDiffSelected] = useState<Record<string, boolean>>({});
  const [diffReasons, setDiffReasons] = useState<Record<string, string>>({});
  const [diffLoading, setDiffLoading] = useState(false);
  const [memos, setMemos] = useState<IssuedMemoSummary[]>([]);
  const [memoDate, setMemoDate] = useState<string>(todayIso());
  const [docBookNo, setDocBookNo] = useState<string>('');
  const [memoSubject, setMemoSubject] = useState<string>('ขออนุมัติปรับปรุงเปลี่ยนแปลงลูกหนี้ค่ารักษาพยาบาลย้อนหลัง');
  const [memoRecipient] = useState<string>('ผู้อำนวยการโรงพยาบาล');
  const [memoDept] = useState<string>('กลุ่มงานประกันสุขภาพ ยุทธศาสตร์และสารสนเทศทางการแพทย์');
  const [memoReasonSummary, setMemoReasonSummary] = useState<string>('เนื่องจากมีการตรวจสอบและแก้ไขสิทธิการรักษาพยาบาลย้อนหลังในระบบ HOSxP หลังปิดงวดบัญชีประจำเดือนแล้ว');
  const [savingMemo, setSavingMemo] = useState(false);
  const [cancellingMemoId, setCancellingMemoId] = useState<number | null>(null);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Consume deep-link intent (e.g. redirect from legacy receivableAdjustment menu)
  const syncTabFromIntent = useCallback(() => {
    const intent = consumeArTabIntent('receivable');
    if (intent?.tab === 'adjustment' || intent?.tab === 'mapping' || intent?.tab === 'posting') {
      setActiveTab(intent.tab);
    }
  }, []);

  useEffect(() => {
    syncTabFromIntent();
    window.addEventListener('fdh:ar-tab-sync', syncTabFromIntent);
    return () => window.removeEventListener('fdh:ar-tab-sync', syncTabFromIntent);
  }, [syncTabFromIntent]);

  useEffect(() => {
    fetchAppSettings<ReceivableSettings>()
      .then((res) => setSettings(res.data || null))
      .catch(() => setSettings(null));
  }, []);

  const loadOverview = useCallback(async (ym: string, scope: 'ALL' | 'OPD' | 'IPD') => {
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    setLoadingOverview(true);
    setError('');
    try {
      const ov = await arTrialBalanceApi.getMonthlyPostingOverview(ym, scope);
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถสแกนสิทธิที่มีข้อมูลประจำเดือนได้');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadCandidates = useCallback(
    async (
      ym: string,
      scope: 'ALL' | 'OPD' | 'IPD',
      pttype: string,
      sFilter: 'ALL' | 'NEW' | 'POSTED' | 'CHANGED'
    ) => {
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      setLoadingCandidates(true);
      try {
        const list = await arTrialBalanceApi.getMonthlyPostingCandidates(ym, {
          patientScope: scope,
          pttype: pttype !== 'ALL' ? pttype : undefined,
          stateFilter: sFilter,
          limit: 3000,
        });
        setCandidates(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ไม่สามารถดึงรายการผู้ป่วยได้');
      } finally {
        setLoadingCandidates(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === 'posting') {
      void loadOverview(periodYm, patientScope);
      void loadCandidates(periodYm, patientScope, selectedPttype, stateFilter);
    }
  }, [activeTab, periodYm, patientScope, selectedPttype, stateFilter, loadOverview, loadCandidates]);

  const loadPeriodsAndMemos = useCallback(async () => {
    try {
      const [pList, memoResp] = await Promise.all([
        arTrialBalanceApi.listPeriods(),
        fetch('/api/receivables/adjustment/memos', { credentials: 'include' }).then((r) => r.json()).catch(() => ({ data: [] })),
      ]);
      setPeriods(pList || []);
      const lockedFirst = (pList || []).find((p) => p.status === 'LOCKED');
      if (lockedFirst && !auditYm) {
        setAuditYm(lockedFirst.period_ym);
      } else if ((pList || []).length > 0 && !auditYm) {
        setAuditYm(pList[0].period_ym);
      }
      setMemos(Array.isArray(memoResp?.data) ? memoResp.data : []);
    } catch {
      // ignore initial load error
    }
  }, [auditYm]);

  useEffect(() => {
    if (activeTab === 'adjustment') {
      void loadPeriodsAndMemos();
    }
  }, [activeTab, loadPeriodsAndMemos]);

  const handleCommitPosting = async (
    mode: 'ALL_RIGHTS' | 'SELECTED_RIGHT' | 'SYNC_UPDATES',
    overridePttype?: string
  ) => {
    const targetPttype = overridePttype || selectedPttype;
    if (mode === 'SELECTED_RIGHT' && (!targetPttype || targetPttype === 'ALL')) {
      setError('กรุณาคลิกเลือกสิทธิที่ต้องการตั้งลูกหนี้ก่อน');
      return;
    }
    const label = formatPeriodLabel(periodYm);
    const scopeText = patientScope === 'ALL' ? 'OPD และ IPD' : `เฉพาะ ${patientScope}`;
    const question = mode === 'SYNC_UPDATES'
      ? [
          `ปรับทะเบียนเดือน ${label} (${scopeText}) ให้ตรงกับ HOSxP?`,
          '',
          'เพิ่มรายใหม่ แก้สิทธิและยอดที่เปลี่ยน ลบรายที่ไม่มีใน HOSxP แล้ว และลบรายที่ตั้งซ้ำสองบัญชี',
          'รายที่ตัดหนี้ ปรับยอด หรือออกหนังสือแล้วจะไม่ถูกแก้',
        ]
      : [
          `ตั้งลูกหนี้เดือน ${label} (${scopeText}) ${mode === 'SELECTED_RIGHT' ? `เฉพาะสิทธิ ${targetPttype}` : 'ทุกสิทธิ'}?`,
          '',
          'เดบิตลูกหนี้ตามบัญชีของแต่ละสิทธิ และงบทดลองของเดือนนี้จะเปลี่ยนทันที',
          'กดซ้ำได้ ไม่เกิดหนี้ซ้ำ รายที่ตัดหนี้แล้วจะไม่ถูกแก้',
        ];
    if (!window.confirm(question.join('\n'))) return;
    setPostingBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await arTrialBalanceApi.commitMonthlyPosting(periodYm, {
        mode,
        patientScope,
        pttype: mode === 'SELECTED_RIGHT' ? targetPttype : undefined,
      });
      setOverview(res.overview);
      await loadCandidates(periodYm, patientScope, selectedPttype, stateFilter);
      setMessage(
        [
          `บันทึกเดือน ${label} แล้ว ตั้งหนี้ใหม่ ${res.posted_count.toLocaleString('th-TH')} ราย แก้ไข ${res.updated_count.toLocaleString('th-TH')} ราย`,
          res.removed_cancelled_count > 0 && `ลบรายที่ไม่มีใน HOSxP ${res.removed_cancelled_count.toLocaleString('th-TH')} ราย`,
          res.removed_duplicate_count > 0 && `ลบรายตั้งซ้ำ ${res.removed_duplicate_count.toLocaleString('th-TH')} ราย ${formatMoney(res.removed_duplicate_amount)} บาท`,
          res.skipped_settled_count > 0 && `ไม่แก้รายที่ตัดหรือปรับแล้ว ${res.skipped_settled_count.toLocaleString('th-TH')} ราย`,
        ].filter(Boolean).join(' · ')
      );
      if (res.unresolved_duplicate_count > 0) {
        setError(`มี ${res.unresolved_duplicate_count.toLocaleString('th-TH')} รายที่ตั้งซ้ำสองบัญชีและตัดหรือปรับไปแล้วทั้งคู่ ระบบลบให้ไม่ได้ กรุณาตรวจที่แท็บรายตัวคงเหลือ ในขั้นตอน 3`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกตั้งลูกหนี้ประจำเดือนไม่สำเร็จ');
    } finally {
      setPostingBusy(false);
    }
  };

  const visibleCandidates = useMemo(() => {
    const kw = search.trim().toLowerCase();
    if (!kw) return candidates;
    return candidates.filter((r) =>
      [r.vn, r.an, r.hn, r.patient_name, r.pttype, r.pttype_name, r.debtor_code, r.debtor_name]
        .some((v) => String(v || '').toLowerCase().includes(kw))
    );
  }, [candidates, search]);

  const exportCandidatesExcel = () => {
    if (visibleCandidates.length === 0) return;
    const wb = XLSX.utils.book_new();
    const sheetRows = visibleCandidates.map((r, idx) => ({
      ลำดับ: idx + 1,
      สถานะตั้งหนี้: r.posting_state === 'POSTED' ? 'ตั้งหนี้แล้ว' : r.posting_state === 'CHANGED' ? 'รอซิงก์แก้ไข' : 'รอตั้งหนี้',
      ประเภท: r.patient_type,
      'VN/AN': r.patient_type === 'IPD' ? r.an || '' : r.vn || '',
      HN: r.hn,
      'ชื่อ-สกุล': r.patient_name,
      วันที่รับบริการ_จำหน่าย: r.service_date,
      รหัสสิทธิ: r.pttype,
      ชื่อสิทธิ: r.pttype_name,
      รหัสบัญชีลูกหนี้: r.debtor_code,
      ชื่อบัญชีลูกหนี้: r.debtor_name,
      ค่ารักษารวม: r.total_income,
      ชำระเอง_ส่วนลด: r.paid_amount,
      ยอดตั้งลูกหนี้สุทธิ: r.net_debt,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, `AR_${periodYm}`);
    XLSX.writeFile(wb, `ตั้งลูกหนี้ประจำเดือน_${periodYm}.xlsx`);
  };

  const handleRunRetroactiveDiff = async () => {
    if (!auditYm) return;
    setDiffLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await arTrialBalanceApi.getRetroactiveMonthlyDiff(auditYm);
      setDiffResult(res);
      const sel: Record<string, boolean> = {};
      const rsn: Record<string, string> = {};
      res.changes.forEach((c) => {
        sel[c.visit_key] = true;
        rsn[c.visit_key] = CHANGE_TYPE_LABELS[c.change_type] || 'แก้ไขสิทธิย้อนหลัง';
      });
      setDiffSelected(sel);
      setDiffReasons(rsn);
      setMemoSubject(`ขออนุมัติปรับปรุงเปลี่ยนแปลงลูกหนี้ค่ารักษาพยาบาล (${res.period_label})`);
      if (res.changes.length === 0 && res.blocked_changes.length === 0) {
        setMessage(`ตรวจสอบงวด ${res.period_label} แล้ว: ไม่พบรายการที่ถูกแก้สิทธิหรือยอดเงินใน HOSxP`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ตรวจเปรียบเทียบเคสแก้สิทธิย้อนหลังไม่สำเร็จ');
    } finally {
      setDiffLoading(false);
    }
  };

  const selectedDiffItems = useMemo(() => {
    if (!diffResult) return [];
    return diffResult.changes
      .filter((c) => diffSelected[c.visit_key])
      .map((c) => ({
        ...c,
        old_total_income: c.old_net_debt,
        old_paid_amount: 0,
        new_total_income: c.new_net_debt,
        new_paid_amount: 0,
        reason: diffReasons[c.visit_key] || CHANGE_TYPE_LABELS[c.change_type] || 'แก้ไขสิทธิย้อนหลัง',
      }));
  }, [diffResult, diffSelected, diffReasons]);

  const handleIssueAdjustmentMemo = async () => {
    if (!diffResult || selectedDiffItems.length === 0) {
      setError('กรุณาเลือกรายการที่ต้องการออกหนังสือปรับปรุงอย่างน้อย 1 รายการ');
      return;
    }
    setSavingMemo(true);
    setError('');
    setMessage('');
    try {
      const resp = await fetch('/api/receivables/adjustment/memos', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doc_book_no: docBookNo.trim() || null,
          memo_date: memoDate,
          period_id: null,
          period_label: diffResult.period_label,
          start_date: diffResult.start_date,
          end_date: diffResult.end_date,
          subject: memoSubject.trim(),
          to_recipient: memoRecipient.trim(),
          department_name: memoDept.trim(),
          reason_summary: memoReasonSummary.trim(),
          prepared_by_name: settings?.receivable_signers?.finance?.name || null,
          prepared_by_position: settings?.receivable_signers?.finance?.position || 'นักวิชาการเงินและบัญชี',
          reviewer_name: settings?.receivable_signers?.insurance_head?.name || null,
          reviewer_position: settings?.receivable_signers?.insurance_head?.position || 'หัวหน้ากลุ่มงานประกันสุขภาพ',
          approver_name: settings?.receivable_signers?.director?.name || null,
          approver_position: settings?.receivable_signers?.director?.position || 'ผู้อำนวยการโรงพยาบาล',
          items: selectedDiffItems,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'ออกบันทึกข้อความปรับปรุงสิทธิไม่สำเร็จ');
      }
      setMessage(
        `ออกหนังสือปรับปรุงเลขที่ ${json.data?.memo_no || '-'} สำเร็จ (${selectedDiffItems.length} รายการ) — ยอดปรับเพิ่ม/ลดจะถูกนำไปคำนวณในงบทดลองเดือนของวันที่ออกหนังสือ (${memoDate.slice(0, 7)}) อัตโนมัติ และย้ายหนี้รายตัวไปบัญชีใหม่แล้ว`
      );
      const issued = new Set(selectedDiffItems.map((c) => c.visit_key));
      setDiffResult({ ...diffResult, changes: diffResult.changes.filter((c) => !issued.has(c.visit_key)) });
      await loadPeriodsAndMemos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ออกบันทึกข้อความไม่สำเร็จ');
    } finally {
      setSavingMemo(false);
    }
  };

  const handleCancelMemo = async (memo: IssuedMemoSummary) => {
    const reason = window.prompt(
      `ยกเลิกหนังสือ ${memo.memo_no} (${memo.total_cases} รายการ) ยอดลูกหนี้จะกลับไปเป็นก่อนออกหนังสือ\nระบุเหตุผลการยกเลิก (3–255 ตัวอักษร):`,
      ''
    );
    if (reason === null) return;
    const cleanReason = reason.trim();
    setMessage('');
    if (cleanReason.length < 3 || cleanReason.length > 255) {
      setError('ยังไม่ได้ยกเลิกหนังสือ กรุณาระบุเหตุผล 3–255 ตัวอักษร');
      return;
    }
    setError('');
    setCancellingMemoId(memo.id);
    try {
      const resp = await fetch(`/api/receivables/adjustment/memos/${memo.id}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cleanReason }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'ยกเลิกหนังสือไม่สำเร็จ');
      const reversal = json.data?.reversal;
      // ผลเทียบเดิมคิดจากยอดก่อนยกเลิก จึงต้องตรวจเทียบใหม่
      setDiffResult(null);
      setMessage(
        `ยกเลิกหนังสือ ${memo.memo_no} แล้ว${reversal ? ` งวดเดิมปิดแล้ว จึงลงรายการกลับในงวด${reversal.reversal_period_label}` : ''} หากต้องการออกใหม่ ให้กดตรวจเทียบกับ HOSxP อีกครั้ง`
      );
      await loadPeriodsAndMemos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ยกเลิกหนังสือไม่สำเร็จ');
    } finally {
      setCancellingMemoId(null);
    }
  };

  const handlePrintMemo = async (memoId: number) => {
    try {
      const resp = await fetch(`/api/receivables/adjustment/memos/${memoId}`, { credentials: 'include' });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'โหลดข้อมูลบันทึกข้อความไม่สำเร็จ');
      const m = json.data.memo;
      const accRows = (m.summary_by_account || [])
        .map(
          (a: any, i: number) => `<tr>
            <td style="text-align:center">${i + 1}</td>
            <td>${escapeHtml(a.debtor_code)}</td>
            <td>${escapeHtml(a.debtor_name)}</td>
            <td style="text-align:right">${formatMoney(a.decrease_amount)}</td>
            <td style="text-align:right">${formatMoney(a.increase_amount)}</td>
            <td style="text-align:right"><strong>${formatMoney(a.net_change)}</strong></td>
          </tr>`
        )
        .join('');
      const itemRows = (m.items || [])
        .map(
          (it: any, i: number) => `<tr>
            <td style="text-align:center">${i + 1}</td>
            <td>${escapeHtml(it.hn)}</td>
            <td>${escapeHtml(it.vn || it.an || '-')}</td>
            <td>${escapeHtml(it.patient_name)}</td>
            <td style="text-align:center">${escapeHtml(formatThaiShortDate(it.service_date))}</td>
            <td>${escapeHtml(it.old_debtor_code || '-')} (${formatMoney(it.old_net_debt)})</td>
            <td>${escapeHtml(it.new_debtor_code || '-')} (${formatMoney(it.new_net_debt)})</td>
            <td style="text-align:right">${formatMoney(it.diff_amount)}</td>
          </tr>`
        )
        .join('');
      const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>บันทึกข้อความ ${escapeHtml(m.memo_no)}</title>
        <style>body{font-family:Sarabun,sans-serif;padding:24px;font-size:13px;line-height:1.55}table{width:100%;border-collapse:collapse;margin:10px 0 16px}th,td{border:1px solid #94a3b8;padding:5px 7px}th{background:#f1f5f9}</style>
        </head><body>
        <h2 style="margin:0 0 6px">บันทึกข้อความ</h2>
        <div><strong>ส่วนราชการ:</strong> ${escapeHtml(m.department_name)} (${escapeHtml(settings?.hospital_name || '')})</div>
        <div><strong>ที่:</strong> ${escapeHtml(m.doc_book_no || m.memo_no)} &nbsp;&nbsp; <strong>วันที่:</strong> ${escapeHtml(formatThaiShortDate(m.memo_date))}</div>
        <div><strong>เรื่อง:</strong> ${escapeHtml(m.subject)}</div>
        <div style="margin-top:6px"><strong>เรียน:</strong> ${escapeHtml(m.to_recipient)}</div>
        <p>${escapeHtml(m.reason_summary || '')} จำนวนรวม ${Number(m.total_cases || 0).toLocaleString('th-TH')} รายการ ดังสรุปผังบัญชีและรายละเอียดแนบท้ายนี้</p>
        <h4>1. สรุปยอดปรับปรุงตามรหัสบัญชีลูกหนี้</h4>
        <table><thead><tr><th>#</th><th>รหัสบัญชี</th><th>ชื่อบัญชีลูกหนี้</th><th>ปรับลด (Cr.)</th><th>ปรับเพิ่ม (Dr.)</th><th>เปลี่ยนแปลงสุทธิ</th></tr></thead><tbody>${accRows}</tbody></table>
        <h4>2. รายละเอียดผู้ป่วย</h4>
        <table><thead><tr><th>#</th><th>HN</th><th>VN/AN</th><th>ชื่อ-สกุล</th><th>วันที่รับบริการ</th><th>บัญชีเดิม</th><th>บัญชีใหม่</th><th>ผลต่าง</th></tr></thead><tbody>${itemRows}</tbody></table>
        <script>window.onload=()=>window.print()</script></body></html>`;
      const w = window.open('', '_blank', 'width=980,height=740');
      if (w) {
        w.document.open();
        w.document.write(html);
        w.document.close();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถพิมพ์บันทึกข้อความได้');
    }
  };

  const isLocked = overview?.period_status === 'LOCKED';
  const activeRightChip = overview?.rights.find((r) => r.pttype === selectedPttype);

  return (
    <div className="page-container wp ar-page">
      <ArHead
        step={1}
        title="ตั้งลูกหนี้ประจำเดือน"
        subtitle="หนี้ที่ตั้ง = ค่ารักษารวม − เงินที่ผู้ป่วยชำระเอง − ส่วนลด · ผู้ป่วยนอกใช้วันที่รับบริการ ผู้ป่วยในใช้วันที่จำหน่าย"
      />
      <ArTabs
        label="งานในขั้นตอนตั้งลูกหนี้"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'posting', label: 'ตั้งลูกหนี้ประจำเดือน' },
          { key: 'adjustment', label: 'ตรวจแก้สิทธิย้อนหลัง (งวดที่ปิดแล้ว)' },
          { key: 'mapping', label: 'ผังบัญชีจับคู่สิทธิ HOSxP' },
        ]}
      />

      {message && <Notice tone="success" title={message} />}
      {error && <Notice tone="danger" title={error} />}

      {activeTab === 'posting' && (
        <>
          {isLocked && (
            <Notice
              tone="warning"
              title={`งวด ${formatPeriodLabel(periodYm)} ปิดส่งบัญชีแล้ว ตั้งลูกหนี้เพิ่มไม่ได้`}
              detail="หากมีการแก้สิทธิย้อนหลังใน HOSxP ให้ออกหนังสือปรับปรุงแทน"
              actions={(
                <button
                  type="button"
                  className="wp-button"
                  onClick={() => {
                    setAuditYm(periodYm);
                    setActiveTab('adjustment');
                  }}
                >
                  ตรวจแก้สิทธิย้อนหลัง
                </button>
              )}
            />
          )}

          <section className="wp-panel no-print">
            <div className="wp-toolbar">
              <input
                type="month"
                aria-label="งวดเดือนบัญชี"
                value={periodYm}
                onChange={(e) => {
                  setPeriodYm(e.target.value);
                  setSelectedPttype('ALL');
                }}
              />
              {overview && (
                <span className="wp-facts">
                  <span>{formatThaiShortDate(overview.start_date)} – {formatThaiShortDate(overview.end_date)}</span>
                  <Pill tone={isLocked ? 'neutral' : 'success'}>{isLocked ? 'ปิดงวดแล้ว' : 'เปิดงวด'}</Pill>
                </span>
              )}
              <div className="wp-actions">
                <button
                  type="button"
                  className="wp-button"
                  disabled={loadingOverview || loadingCandidates}
                  onClick={() => {
                    void loadOverview(periodYm, patientScope);
                    void loadCandidates(periodYm, patientScope, selectedPttype, stateFilter);
                  }}
                >
                  รีเฟรชข้อมูล
                </button>
                <button
                  type="button"
                  className="wp-button"
                  disabled={postingBusy || isLocked}
                  onClick={() => handleCommitPosting('SYNC_UPDATES')}
                  title="เพิ่ม แก้ และลบรายการให้ตรงกับ HOSxP รวมถึงลบรายที่ตั้งซ้ำสองบัญชี ใช้ได้เฉพาะงวดที่ยังเปิด"
                >
                  ซิงก์ยอดที่แก้ใน HOSxP ({overview?.totals.changed_total_count || 0})
                </button>
                {selectedPttype !== 'ALL' && activeRightChip && (
                  <button
                    type="button"
                    className="wp-button"
                    disabled={postingBusy || isLocked}
                    onClick={() => handleCommitPosting('SELECTED_RIGHT', selectedPttype)}
                  >
                    ตั้งเฉพาะสิทธิ {selectedPttype} ({activeRightChip.pending_count + activeRightChip.changed_count})
                  </button>
                )}
                <button
                  type="button"
                  className="wp-button is-primary"
                  disabled={postingBusy || isLocked || !overview || overview.totals.hosxp_total_count === 0}
                  onClick={() => handleCommitPosting('ALL_RIGHTS')}
                  title="ตั้งลูกหนี้ทุกสิทธิที่มีข้อมูลในเดือนนี้เข้าทะเบียนรายตัวและงบทดลอง"
                >
                  {postingBusy ? 'กำลังบันทึก…' : `ตั้งลูกหนี้ทุกสิทธิ (${overview?.totals.pending_total_count.toLocaleString('th-TH') || 0} รายใหม่)`}
                </button>
              </div>
            </div>

            <Filters activeCount={[patientScope, selectedPttype, stateFilter].filter((value) => value !== 'ALL').length}>
              <Field label="ค้นหา VN / AN / HN / ชื่อ / รหัสบัญชี">
                <input value={search} onChange={(e) => setSearch(e.target.value)} />
              </Field>
              <Field label="ประเภทผู้ป่วย">
                <select value={patientScope} onChange={(e) => setPatientScope(e.target.value as 'ALL' | 'OPD' | 'IPD')}>
                  <option value="ALL">OPD และ IPD ที่จำหน่ายแล้ว</option>
                  <option value="OPD">เฉพาะ OPD</option>
                  <option value="IPD">เฉพาะ IPD ที่จำหน่ายในเดือน</option>
                </select>
              </Field>
              <Field label="สิทธิที่มีข้อมูลในเดือนนี้">
                <select value={selectedPttype} onChange={(e) => setSelectedPttype(e.target.value)}>
                  <option value="ALL">ทุกสิทธิ ({overview?.rights.length || 0})</option>
                  {(overview?.rights || []).map((r) => (
                    <option key={r.pttype} value={r.pttype}>
                      {r.pttype}: {r.pttype_name} ({r.posted_count}/{r.hosxp_total_count} ราย · {formatMoney(r.hosxp_net_debt)} บ.)
                      {!r.is_mapped ? ' · ยังไม่ผูกบัญชี' : r.is_fully_posted ? ' · ครบแล้ว' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="สถานะการตั้งหนี้">
                <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value as 'ALL' | 'NEW' | 'POSTED' | 'CHANGED')}>
                  <option value="ALL">ทั้งหมด</option>
                  <option value="NEW">รอตั้งหนี้ใหม่</option>
                  <option value="CHANGED">มีแก้ไขใน HOSxP รอซิงก์</option>
                  <option value="POSTED">ตั้งหนี้แล้ว</option>
                </select>
              </Field>
            </Filters>
          </section>

          <Metrics>
            <Metric
              label="ยอดค้างสิทธิ HOSxP ทั้งเดือน"
              value={formatMoney(overview?.totals.hosxp_net_debt || 0)}
              unit="บาท"
              note={`${overview?.totals.hosxp_total_count.toLocaleString('th-TH') || 0} Visit`}
            />
            <Metric
              label="ตั้งเข้าทะเบียนรายตัวแล้ว"
              value={formatMoney(overview?.totals.posted_net_debt || 0)}
              unit="บาท"
              note={`${overview?.totals.posted_total_count.toLocaleString('th-TH') || 0} Visit`}
            />
            <Metric
              label="รอตั้งหนี้"
              tone={overview?.totals.pending_total_count ? 'warning' : 'neutral'}
              value={(overview?.totals.pending_total_count || 0).toLocaleString('th-TH')}
              unit="รายการ"
              note={`จาก ${overview?.totals.rights_with_data || 0} สิทธิที่มีข้อมูล`}
            />
            <Metric
              label="แก้ไขใน HOSxP รอซิงก์"
              tone={overview?.totals.changed_total_count ? 'warning' : 'neutral'}
              value={(overview?.totals.changed_total_count || 0).toLocaleString('th-TH')}
              unit="รายการ"
              note={`ยังไม่ผูกบัญชี ${overview?.totals.unmapped_rights || 0} สิทธิ`}
            />
          </Metrics>

          <section className="wp-panel">
            <div className="ar-panel-head">
              <div>
                <h2>
                  รายการผู้ป่วยเดือน {formatPeriodLabel(periodYm)}
                  {selectedPttype !== 'ALL' ? ` · สิทธิ ${selectedPttype}` : ''}
                </h2>
                <p>ดึงมาแสดงไม่เกิน 3,000 รายการตามตัวกรอง แต่ปุ่มตั้งลูกหนี้ทำครบทุกรายการทั้งเดือน</p>
              </div>
              <div className="wp-actions no-print">
                <button type="button" className="wp-button" disabled={visibleCandidates.length === 0} onClick={exportCandidatesExcel}>Excel</button>
              </div>
            </div>

            {(overview?.rights.length || 0) > 0 && (
              <div className="ar-chips no-print" role="group" aria-label="เลือกดูทีละสิทธิ">
                {(overview?.rights || []).map((rs) => {
                  const active = selectedPttype === rs.pttype;
                  return (
                    <button
                      key={rs.pttype}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedPttype(active ? 'ALL' : rs.pttype)}
                      title={`${rs.pttype}: ${rs.pttype_name} | บัญชี ${rs.debtor_opd || rs.debtor_ipd} | ตั้งแล้ว ${rs.posted_count}/${rs.hosxp_total_count} ราย | ยอดค้างสุทธิ ${formatMoney(rs.hosxp_net_debt)} บาท`}
                    >
                      <span>{rs.pttype} {rs.pttype_name}</span>
                      <strong>{rs.posted_count}/{rs.hosxp_total_count}</strong>
                      {!rs.is_mapped ? (
                        <span className="is-wait">ยังไม่ผูกบัญชี</span>
                      ) : rs.is_fully_posted ? (
                        <span className="is-ok">ครบ</span>
                      ) : rs.changed_count > 0 ? (
                        <span className="is-wait">รอซิงก์</span>
                      ) : (
                        <span className="is-wait">รอตั้ง</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {loadingCandidates || loadingOverview ? (
              <div className="wp-empty" role="status">กำลังโหลดรายการผู้ป่วยจาก HOSxP…</div>
            ) : visibleCandidates.length === 0 ? (
              <div className="wp-empty">{error ? 'ยังไม่มีข้อมูลให้แสดง เพราะโหลดไม่สำเร็จ' : 'ไม่พบรายการผู้ป่วยตามตัวกรองที่เลือก'}</div>
            ) : (
              <>
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>สถานะ</th>
                        <th>VN / AN</th>
                        <th>ผู้ป่วย</th>
                        <th>วันที่</th>
                        <th>สิทธิ HOSxP</th>
                        <th>บัญชีลูกหนี้</th>
                        <th className="is-right">ค่ารักษารวม</th>
                        <th className="is-right">ชำระเอง/ส่วนลด</th>
                        <th className="is-right">ลูกหนี้สุทธิ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleCandidates.slice(0, SHOWN_CANDIDATES).map((row) => (
                        <tr key={row.visit_key}>
                          <td data-label="สถานะ">
                            <Pill tone={row.posting_state === 'POSTED' ? 'success' : 'warning'}>
                              {row.posting_state === 'POSTED' ? 'ตั้งหนี้แล้ว' : row.posting_state === 'CHANGED' ? 'รอซิงก์' : 'รอตั้งหนี้'}
                            </Pill>
                          </td>
                          <td data-label="VN / AN">
                            <span className="wp-code">{row.patient_type === 'IPD' ? row.an || '-' : row.vn || '-'}</span>
                            <small>{row.patient_type}</small>
                          </td>
                          <td data-label="ผู้ป่วย" className="is-name">
                            <span>{row.patient_name || '-'}</span>
                            <small>HN {row.hn}</small>
                          </td>
                          <td data-label="วันที่" className="is-nowrap">{formatThaiShortDate(row.service_date)}</td>
                          <td data-label="สิทธิ">{row.pttype}: {row.pttype_name}</td>
                          <td data-label="บัญชี" className="is-wide">
                            <span className="wp-code">{row.debtor_code}</span>
                            <small>{row.debtor_name}</small>
                            {!row.is_mapped && <small className="is-warning">ใช้บัญชีสำรอง ยังไม่ผูกผังบัญชี</small>}
                          </td>
                          <td data-label="ค่ารักษารวม" className="is-right">{formatMoney(row.total_income)}</td>
                          <td data-label="ชำระ/ส่วนลด" className="is-right">{formatMoney(row.paid_amount)}</td>
                          <td data-label="ลูกหนี้สุทธิ" className="is-right"><strong>{formatMoney(row.net_debt)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="wp-listbar">
                  <span>
                    แสดง <strong>{Math.min(visibleCandidates.length, SHOWN_CANDIDATES).toLocaleString('th-TH')}</strong> จาก{' '}
                    <strong>{visibleCandidates.length.toLocaleString('th-TH')}</strong> รายการ
                    {visibleCandidates.length > SHOWN_CANDIDATES && ' · ใช้ตัวกรองหรือ Excel เพื่อดูรายการที่เหลือ'}
                  </span>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {activeTab === 'adjustment' && (
        <>
          <section className="wp-panel no-print">
            <div className="ar-panel-head">
              <div>
                <h2>ตรวจหาเคสที่แก้สิทธิหรือยอดเงินย้อนหลัง</h2>
                <p>
                  ใช้กับงวดที่ปิดส่งบัญชีแล้ว
                  {periods.some((p) => p.status === 'LOCKED') && ` · งวดที่ปิดแล้ว: ${periods.filter((p) => p.status === 'LOCKED').slice(0, 6).map((p) => p.period_ym).join(', ')}`}
                </p>
              </div>
            </div>
            <div className="ar-fields">
              <Field label="งวดที่ต้องการเทียบกับ HOSxP">
                <input type="month" value={auditYm || periodYm} onChange={(e) => setAuditYm(e.target.value)} />
              </Field>
              <Field label="วันที่ออกหนังสือ (มีผลในงบทดลองเดือนนั้น)">
                <input type="date" value={memoDate} onChange={(e) => setMemoDate(e.target.value)} />
              </Field>
              <Field label="เลขที่หนังสือ">
                <input type="text" placeholder="เช่น สน 0033.301/..." value={docBookNo} onChange={(e) => setDocBookNo(e.target.value)} />
              </Field>
              <button
                type="button"
                className={`wp-button ${diffResult?.changes.length ? '' : 'is-primary'}`}
                disabled={diffLoading}
                onClick={handleRunRetroactiveDiff}
              >
                {diffLoading ? 'กำลังตรวจเทียบ…' : 'ตรวจเทียบกับ HOSxP'}
              </button>
            </div>
          </section>

          {diffResult && diffResult.changes.length > 0 && (
            <section className="wp-panel no-print">
              <div className="ar-panel-head">
                <div>
                  <h2>พบการเปลี่ยนแปลง {diffResult.changes.length.toLocaleString('th-TH')} รายการ</h2>
                  <p>
                    เลือกออกหนังสือ {selectedDiffItems.length.toLocaleString('th-TH')} รายการ · ปรับลด {formatMoney(diffResult.totals.total_decrease)} บ. · ปรับเพิ่ม {formatMoney(diffResult.totals.total_increase)} บ.
                  </p>
                </div>
                <div className="wp-actions">
                  <button
                    type="button"
                    className="wp-button is-primary"
                    disabled={savingMemo || selectedDiffItems.length === 0}
                    onClick={handleIssueAdjustmentMemo}
                  >
                    {savingMemo ? 'กำลังออกเลขหนังสือ…' : `ออกบันทึกข้อความ (${selectedDiffItems.length} รายการ)`}
                  </button>
                </div>
              </div>
              <div className="ar-fields">
                <Field label="เรื่อง">
                  <input value={memoSubject} onChange={(e) => setMemoSubject(e.target.value)} />
                </Field>
                <Field label="เหตุผลสรุปในบันทึกข้อความ">
                  <input value={memoReasonSummary} onChange={(e) => setMemoReasonSummary(e.target.value)} />
                </Field>
              </div>
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead>
                    <tr>
                      <th>เลือก</th>
                      <th>การแก้ไข</th>
                      <th>ผู้ป่วย</th>
                      <th>วันรับบริการ</th>
                      <th>บัญชีเดิม</th>
                      <th>บัญชีใหม่</th>
                      <th className="is-right">ผลต่างสุทธิ</th>
                      <th>สาเหตุ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffResult.changes.slice(0, SHOWN_CHANGES).map((c) => (
                      <tr key={c.visit_key}>
                        <td data-label="เลือก">
                          <input
                            type="checkbox"
                            aria-label={`เลือก HN ${c.hn} วันที่ ${formatThaiShortDate(c.service_date)}`}
                            checked={Boolean(diffSelected[c.visit_key])}
                            onChange={(e) => setDiffSelected((prev) => ({ ...prev, [c.visit_key]: e.target.checked }))}
                          />
                        </td>
                        <td data-label="การแก้ไข"><Pill tone="info">{CHANGE_TYPE_LABELS[c.change_type] || c.change_type}</Pill></td>
                        <td data-label="ผู้ป่วย" className="is-name">
                          <span>{c.patient_name}</span>
                          <small>HN {c.hn} · {c.vn || c.an || '-'}</small>
                        </td>
                        <td data-label="วันรับบริการ" className="is-nowrap">{formatThaiShortDate(c.service_date)}</td>
                        <td data-label="บัญชีเดิม"><span className="wp-code">{c.old_debtor_code || '-'}</span><small>{formatMoney(c.old_net_debt)} บ.</small></td>
                        <td data-label="บัญชีใหม่"><span className="wp-code">{c.new_debtor_code || '-'}</span><small>{formatMoney(c.new_net_debt)} บ.</small></td>
                        <td data-label="ผลต่าง" className="is-right"><strong>{formatMoney(c.diff_amount)}</strong></td>
                        <td data-label="สาเหตุ">
                          <input
                            aria-label={`สาเหตุของ HN ${c.hn} วันที่ ${formatThaiShortDate(c.service_date)}`}
                            value={diffReasons[c.visit_key] || ''}
                            onChange={(e) => setDiffReasons((prev) => ({ ...prev, [c.visit_key]: e.target.value }))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {diffResult.changes.length > SHOWN_CHANGES && (
                <div className="wp-listbar">
                  แสดง {SHOWN_CHANGES.toLocaleString('th-TH')} รายการแรก รายการที่เหลือถูกเลือกไว้ด้วยและจะอยู่ในหนังสือ
                </div>
              )}
            </section>
          )}

          {diffResult && diffResult.blocked_changes.length > 0 && (
            <section className="wp-panel no-print">
              <div className="ar-panel-head">
                <div>
                  <h2>ยังออกหนังสือไม่ได้ {diffResult.blocked_changes.length.toLocaleString('th-TH')} รายการ</h2>
                  <p>แก้ตามเหตุผลของแต่ละรายการ แล้วกดตรวจเทียบอีกครั้ง</p>
                </div>
              </div>
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead>
                    <tr><th>ผู้ป่วย</th><th>วันรับบริการ</th><th>บัญชีเดิม</th><th>บัญชีใหม่</th><th className="is-right">ผลต่างสุทธิ</th><th>เหตุผล</th></tr>
                  </thead>
                  <tbody>
                    {diffResult.blocked_changes.slice(0, SHOWN_CHANGES).map((c) => (
                      <tr key={c.visit_key}>
                        <td data-label="ผู้ป่วย" className="is-name">
                          <span>{c.patient_name}</span>
                          <small>HN {c.hn} · {c.vn || c.an || '-'}</small>
                        </td>
                        <td data-label="วันรับบริการ" className="is-nowrap">{formatThaiShortDate(c.service_date)}</td>
                        <td data-label="บัญชีเดิม"><span className="wp-code">{c.old_debtor_code || '-'}</span></td>
                        <td data-label="บัญชีใหม่"><span className="wp-code">{c.new_debtor_code || '-'}</span></td>
                        <td data-label="ผลต่าง" className="is-right">{formatMoney(c.diff_amount)}</td>
                        <td data-label="เหตุผล">{c.blocked_reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {diffResult.blocked_changes.length > SHOWN_CHANGES && (
                <div className="wp-listbar">แสดง {SHOWN_CHANGES.toLocaleString('th-TH')} รายการแรก</div>
              )}
            </section>
          )}

          <section className="wp-panel">
            <div className="ar-panel-head"><h2>บันทึกข้อความที่ออกแล้ว</h2></div>
            {memos.length === 0 ? (
              <div className="wp-empty">ยังไม่มีบันทึกข้อความปรับปรุงสิทธิ</div>
            ) : (
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead><tr><th>เลขที่</th><th>วันที่ออก</th><th>งวด</th><th className="is-right">รายการ</th><th className="is-right">ผลต่างสุทธิ</th><th>สถานะ</th><th>จัดการ</th></tr></thead>
                  <tbody>
                    {memos.map((m) => (
                      <tr key={m.id}>
                        <td data-label="เลขที่"><span className="wp-code">{m.memo_no}</span>{m.doc_book_no && <small>{m.doc_book_no}</small>}</td>
                        <td data-label="วันที่ออก" className="is-nowrap">{formatThaiShortDate(m.memo_date)}</td>
                        <td data-label="งวด">{m.period_label || '-'}</td>
                        <td data-label="รายการ" className="is-right">{m.total_cases}</td>
                        <td data-label="ผลต่างสุทธิ" className="is-right">{formatMoney(m.net_diff_amount)}</td>
                        <td data-label="สถานะ">{m.status === 'CANCELLED' ? <Pill>ยกเลิกแล้ว</Pill> : <Pill tone="success">ใช้งาน</Pill>}</td>
                        <td data-label="จัดการ">
                          <div className="wp-actions">
                            <button type="button" className="wp-button is-small" aria-label={`พิมพ์บันทึกข้อความ ${m.memo_no}`} onClick={() => handlePrintMemo(m.id)}>พิมพ์ A4</button>
                            {m.status !== 'CANCELLED' && (
                              <button
                                type="button"
                                className="wp-button is-small"
                                aria-label={`ยกเลิกหนังสือ ${m.memo_no}`}
                                disabled={cancellingMemoId !== null || savingMemo}
                                onClick={() => void handleCancelMemo(m)}
                              >
                                {cancellingMemoId === m.id ? 'กำลังยกเลิก…' : 'ยกเลิก'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {activeTab === 'mapping' && <ReceivableMappingSettings />}
    </div>
  );
};
