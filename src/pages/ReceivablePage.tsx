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
import { consumeArTabIntent, navigateToArPage } from '../utils/navigationState';
import '../styles/receivableReport.css';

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
  const [periodYm, setPeriodYm] = useState<string>(currentMonthYm());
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
        `บันทึกงวด ${formatPeriodLabel(periodYm)} สำเร็จ: ตั้งหนี้ใหม่ ${res.posted_count.toLocaleString('th-TH')} รายการ, อัปเดต ${res.updated_count.toLocaleString('th-TH')} รายการ${res.skipped_settled_count > 0 ? ` (ข้ามรายการที่ตัดรับชำระแล้ว ${res.skipped_settled_count} รายการ)` : ''} — ซิงก์เข้างบทดลองลูกหนี้เรียบร้อยแล้ว`
      );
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
      if (res.changes.length === 0) {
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
        `ออกหนังสือปรับปรุงเลขที่ ${json.data?.memo_no || '-'} สำเร็จ (${selectedDiffItems.length} รายการ) — ยอดปรับเพิ่ม/ลดจะถูกนำไปคำนวณในงบทดลองเดือนของวันที่ออกหนังสือ (${memoDate.slice(0, 7)}) อัตโนมัติ`
      );
      await loadPeriodsAndMemos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ออกบันทึกข้อความไม่สำเร็จ');
    } finally {
      setSavingMemo(false);
    }
  };

  const handlePrintMemo = async (memoId: number) => {
    try {
      const resp = await fetch(`/api/receivables/adjustment/memos/${memoId}`, { credentials: 'include' });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'โหลดข้อมูลบันทึกข้อความไม่สำเร็จ');
      const m = json.data;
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
    <div className="receivable-page">
      <section className="receivable-hero">
        <div>
          <div className="eyebrow">Unified Accounts Receivable · Step 1 of 3</div>
          <h1>💼 1. ตั้งลูกหนี้ประจำเดือน &amp; ปรับปรุงสิทธิ</h1>
          <p>
            ตั้งลูกหนี้รายเดือนเข้าสมุดคุมรายตัวมาตรฐานเดียว (OPD: ค่ารักษาหักชำระเองและส่วนลด · IPD: เฉพาะผู้ป่วยที่จำหน่ายในเดือน) พร้อมตรวจเคสแก้สิทธิย้อนหลัง
          </p>
        </div>
        <div className="receivable-hero-note">
          <strong>{settings?.hospital_name || 'หน่วยบริการ'}</strong>
          <span>ข้อมูลที่ตั้งหนี้ในหน้านี้จะเชื่อมเข้าหน้า 2 (ตัดรับชำระ) และหน้า 3 (งบทดลอง &amp; รายงานมาตรฐาน) โดยตรง</span>
          <div className="receivable-hero-actions">
            <button
              type="button"
              className="receivable-hero-btn"
              onClick={() => navigateToArPage('arTrialBalance')}
            >
              📒 เปิดงบทดลอง &amp; ทะเบียนคุมลูกหนี้ →
            </button>
          </div>
        </div>
      </section>

      <nav className="receivable-workflow-bar no-print" aria-label="ขั้นตอนระบบทะเบียนลูกหนี้ค่ารักษา">
        <span className="receivable-workflow-step is-active">
          <span>1. ตั้งลูกหนี้ประจำเดือน &amp; ปรับปรุงสิทธิ</span>
        </span>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <button
          type="button"
          className="receivable-workflow-step"
          onClick={() => navigateToArPage('receivableSettlement')}
        >
          <span>2. รับชำระ &amp; ตัดลูกหนี้ (STM / กองทุน / SMT)</span>
        </button>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <button
          type="button"
          className="receivable-workflow-step is-highlight"
          onClick={() => navigateToArPage('arTrialBalance')}
        >
          <span>3. งบทดลอง &amp; ทะเบียนคุมลูกหนี้ (รายงาน / Aging / Excel 3 หมวด)</span>
        </button>
      </nav>

      {/* Sub-Tabs inside Page 1 */}
      <div className="receivable-workflow-bar no-print" style={{ marginTop: 10, background: '#f8fafc' }}>
        <button
          type="button"
          className={`receivable-workflow-step${activeTab === 'posting' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('posting')}
        >
          📅 แท็บ 1: ตั้งลูกหนี้ประจำเดือน (ตามสิทธิที่มีข้อมูล)
        </button>
        <button
          type="button"
          className={`receivable-workflow-step${activeTab === 'adjustment' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('adjustment')}
        >
          📑 แท็บ 2: ตรวจแก้สิทธิย้อนหลัง &amp; ออกหนังสือเปลี่ยนสิทธิ (งวดที่ปิดแล้ว)
        </button>
        <button
          type="button"
          className={`receivable-workflow-step${activeTab === 'mapping' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('mapping')}
        >
          ⚙️ แท็บ 3: ตั้งค่าผังบัญชีจับคู่สิทธิ HOSxP
        </button>
      </div>

      {message && <div className="success-message no-print" style={{ marginTop: 10 }}>✅ {message}</div>}
      {error && <div className="error-message no-print" style={{ marginTop: 10 }}>⚠️ {error}</div>}

      {activeTab === 'posting' && (
        <>
          <section className="receivable-filter-panel no-print">
            <div className="receivable-filter-section">
              <div className="receivable-filter-section__header">
                <div className="receivable-filter-section__title">
                  <span className="receivable-section-icon">📅</span>
                  <span>เลือกงวดเดือนที่ต้องการตั้งลูกหนี้</span>
                  {overview && (
                    <span className="receivable-thai-range">
                      ({formatThaiShortDate(overview.start_date)} – {formatThaiShortDate(overview.end_date)}) ·{' '}
                      {isLocked ? '🔒 ล็อกปิดงวดส่งบัญชีแล้ว' : '🟢 เปิดงวด (ซิงก์อัปเดตได้)'}
                    </span>
                  )}
                </div>
              </div>

              <div className="receivable-filter-grid receivable-filter-grid--query">
                <div className="form-group">
                  <label>งวดเดือนบัญชี (YYYY-MM)</label>
                  <input
                    type="month"
                    value={periodYm}
                    onChange={(e) => {
                      setPeriodYm(e.target.value);
                      setSelectedPttype('ALL');
                    }}
                  />
                </div>
                <div className="form-group">
                  <label>ประเภทผู้ป่วย</label>
                  <select
                    value={patientScope}
                    onChange={(e) => setPatientScope(e.target.value as 'ALL' | 'OPD' | 'IPD')}
                  >
                    <option value="ALL">ทั้งหมด (OPD + IPD จำหน่ายแล้ว)</option>
                    <option value="OPD">เฉพาะ OPD</option>
                    <option value="IPD">เฉพาะ IPD (จำหน่ายในเดือน)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>กรองตามสิทธิที่มีข้อมูลในเดือนนี้</label>
                  <select
                    value={selectedPttype}
                    onChange={(e) => setSelectedPttype(e.target.value)}
                  >
                    <option value="ALL">
                      ทุกสิทธิที่มีข้อมูล ({overview?.rights.length || 0} สิทธิ)
                    </option>
                    {(overview?.rights || []).map((r) => (
                      <option key={r.pttype} value={r.pttype}>
                        {r.pttype}: {r.pttype_name} ({r.posted_count}/{r.hosxp_total_count} ราย · {formatMoney(r.hosxp_net_debt)} บ.)
                        {!r.is_mapped ? ' ⚠️' : r.is_fully_posted ? ' ✅' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label>สถานะการตั้งหนี้</label>
                  <select
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value as 'ALL' | 'NEW' | 'POSTED' | 'CHANGED')}
                  >
                    <option value="ALL">ทั้งหมด</option>
                    <option value="NEW">⏳ รอตั้งหนี้ใหม่</option>
                    <option value="CHANGED">🔄 HOSxP มีแก้ไขรอซิงก์</option>
                    <option value="POSTED">✅ ตั้งหนี้แล้ว</option>
                  </select>
                </div>
              </div>

              <div className="receivable-rights-chips">
                <div className="receivable-rights-chips__header">
                  <span>
                    🎯 <strong>สิทธิที่มีข้อมูลในเดือน {formatPeriodLabel(periodYm)}</strong>{' '}
                    {loadingOverview
                      ? '(กำลังสแกน HOSxP...)'
                      : `(${overview?.rights.length || 0} สิทธิ · คลิกเพื่อเลือกตั้งทีละสิทธิ หรือกดตั้งรวดเดียวทุกสิทธิ)`}
                  </span>
                  {selectedPttype !== 'ALL' && (
                    <button
                      type="button"
                      className="receivable-rights-clear"
                      onClick={() => setSelectedPttype('ALL')}
                    >
                      × แสดงทุกสิทธิ
                    </button>
                  )}
                </div>

                {!loadingOverview && (!overview || overview.rights.length === 0) ? (
                  <div className="receivable-rights-empty">ไม่พบข้อมูลค่ารักษาที่มียอดค้างสิทธิในเดือนที่เลือก</div>
                ) : (
                  <div className="receivable-rights-chips__list">
                    {(overview?.rights || []).map((rs) => {
                      const active = selectedPttype === rs.pttype;
                      return (
                        <button
                          key={rs.pttype}
                          type="button"
                          className={`receivable-right-chip${active ? ' is-active' : ''}${!rs.is_mapped ? ' is-unmapped' : ''}`}
                          onClick={() => setSelectedPttype(active ? 'ALL' : rs.pttype)}
                          title={`${rs.pttype}: ${rs.pttype_name} | บัญชี ${rs.debtor_opd || rs.debtor_ipd} | ตั้งแล้ว ${rs.posted_count}/${rs.hosxp_total_count} ราย | ยอดค้างสุทธิ ${formatMoney(rs.hosxp_net_debt)} บาท`}
                        >
                          <span className="chip-code">{rs.pttype}</span>
                          <span className="chip-name">{rs.pttype_name}</span>
                          <span className="chip-count">
                            {rs.posted_count}/{rs.hosxp_total_count}
                          </span>
                          {!rs.is_mapped ? (
                            <span title="ยังไม่ผูกผังบัญชี">⚠️</span>
                          ) : rs.is_fully_posted ? (
                            <span title="ตั้งหนี้ครบแล้ว">✅</span>
                          ) : rs.changed_count > 0 ? (
                            <span title="มีแก้ไขรอซิงก์">🔄</span>
                          ) : (
                            <span title="รอตั้งหนี้">⏳</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="receivable-actions-toolbar">
              <div className="receivable-action-group">
                <span className="receivable-action-group__title">1. บันทึกตั้งลูกหนี้เข้าทะเบียนรายตัว &amp; งบทดลอง</span>
                <div className="receivable-action-group__items">
                  <button
                    type="button"
                    className={`receivable-tool-btn receivable-tool-btn--save${postingBusy ? ' is-loading' : ''}`}
                    disabled={postingBusy || isLocked || !overview || overview.totals.hosxp_total_count === 0}
                    onClick={() => handleCommitPosting('ALL_RIGHTS')}
                    title="ตั้งลูกหนี้ทุกสิทธิที่มีข้อมูลในเดือนนี้เข้าทะเบียนรายตัวและงบทดลองในคลิกเดียว"
                  >
                    🚀 ตั้งลูกหนี้รวดเดียวทุกสิทธิ ({overview?.totals.pending_total_count.toLocaleString('th-TH') || 0} รายใหม่)
                  </button>

                  {selectedPttype !== 'ALL' && activeRightChip && (
                    <button
                      type="button"
                      className="receivable-tool-btn receivable-tool-btn--primary"
                      disabled={postingBusy || isLocked}
                      onClick={() => handleCommitPosting('SELECTED_RIGHT', selectedPttype)}
                    >
                      💾 ตั้งเฉพาะสิทธิ {selectedPttype} ({activeRightChip.pending_count + activeRightChip.changed_count} ราย)
                    </button>
                  )}

                  <button
                    type="button"
                    className="receivable-tool-btn receivable-tool-btn--soft"
                    disabled={postingBusy || isLocked}
                    onClick={() => handleCommitPosting('SYNC_UPDATES')}
                    title="อัปเดตสิทธิและยอดเงินที่ห้องบัตร/เวชสถิติแก้ใน HOSxP ระหว่างที่งวดเดือนนี้ยังเปิดอยู่"
                  >
                    🔄 ซิงก์อัปเดตยอดจาก HOSxP ล่าสุด ({overview?.totals.changed_total_count || 0})
                  </button>
                </div>
              </div>

              <div className="receivable-action-group">
                <span className="receivable-action-group__title">2. ตรวจสอบ &amp; ส่งออก</span>
                <div className="receivable-action-group__items">
                  <button
                    type="button"
                    className="receivable-tool-btn receivable-tool-btn--soft"
                    disabled={loadingOverview || loadingCandidates}
                    onClick={() => {
                      void loadOverview(periodYm, patientScope);
                      void loadCandidates(periodYm, patientScope, selectedPttype, stateFilter);
                    }}
                  >
                    ↻ รีเฟรชข้อมูล
                  </button>
                  <button
                    type="button"
                    className="receivable-tool-btn receivable-tool-btn--soft"
                    disabled={visibleCandidates.length === 0}
                    onClick={exportCandidatesExcel}
                  >
                    📊 ส่งออก Excel
                  </button>
                </div>
              </div>
            </div>

            {isLocked && (
              <div className="receivable-stale-warning" style={{ marginTop: 10 }}>
                🔒 งวดเดือน {formatPeriodLabel(periodYm)} ถูกล็อกปิดงบส่งบัญชีแล้ว — หากพบการแก้สิทธิย้อนหลังใน HOSxP กรุณาไปที่{' '}
                <button
                  type="button"
                  style={{ textDecoration: 'underline', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
                  onClick={() => {
                    setAuditYm(periodYm);
                    setActiveTab('adjustment');
                  }}
                >
                  แท็บ 2: ตรวจแก้สิทธิย้อนหลัง &amp; ออกหนังสือเปลี่ยนสิทธิ
                </button>
              </div>
            )}
          </section>

          <section className="receivable-summary-grid">
            <div className="summary-card summary-card--opening">
              <span>
                <span>🏥 ยอดค้างสิทธิ HOSxP ทั้งเดือน</span>
                <small>{overview?.totals.hosxp_total_count.toLocaleString('th-TH') || 0} Visit</small>
              </span>
              <strong>{formatMoney(overview?.totals.hosxp_net_debt || 0)} บาท</strong>
              <small>OPD หักชำระเอง/ส่วนลด · IPD เฉพาะจำหน่ายแล้ว</small>
            </div>
            <div className="summary-card summary-card--claimable">
              <span>
                <span>✅ ตั้งเข้าทะเบียนรายตัวแล้ว</span>
                <small>{overview?.totals.posted_total_count.toLocaleString('th-TH') || 0} Visit</small>
              </span>
              <strong>{formatMoney(overview?.totals.posted_net_debt || 0)} บาท</strong>
              <small>เชื่อมเข้าหน้างบทดลองลูกหนี้โดยตรง</small>
            </div>
            <div className="summary-card summary-card--collected">
              <span>
                <span>⏳ คงค้างรอตั้งหนี้</span>
                <small>{overview?.totals. rights_with_data || 0} สิทธิที่มีข้อมูล</small>
              </span>
              <strong>{(overview?.totals.pending_total_count || 0).toLocaleString('th-TH')} รายการ</strong>
              <small>กดตั้งรวดเดียวหรือทยอยเลือกตั้งรายสิทธิได้</small>
            </div>
            <div className="summary-card summary-card--closing">
              <span>
                <span>🔄 แก้ไขใน HOSxP รอซิงก์</span>
                <small>ไม่ผูกบัญชี {overview?.totals.unmapped_rights || 0} สิทธิ</small>
              </span>
              <strong>{(overview?.totals.changed_total_count || 0).toLocaleString('th-TH')} รายการ</strong>
              <small>ระหว่างยังไม่ปิดงวด กดซิงก์อัปเดตได้ทันที</small>
            </div>
          </section>

          <section className="receivable-table-card">
            <div className="section-header">
              <div>
                <h2>
                  รายการผู้ป่วยประจำเดือน {formatPeriodLabel(periodYm)}
                  {selectedPttype !== 'ALL' ? ` · เฉพาะสิทธิ ${selectedPttype}` : ''}
                </h2>
                <p>แสดงสูงสุด 3,000 รายการแรกตามตัวกรอง (เวลากดตั้งลูกหนี้จะประมวลผลครบทุกรายการทั้งเดือน)</p>
              </div>
              <div className="receivable-table-toolbar no-print">
                <div className="receivable-search-input-wrap">
                  <span className="receivable-search-icon">🔍</span>
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ค้นหา VN / AN / HN / ชื่อ / รหัสบัญชี"
                  />
                </div>
                <span className="badge badge-info">
                  แสดง {visibleCandidates.length.toLocaleString('th-TH')} รายการ
                </span>
              </div>
            </div>

            <div className="receivable-table-wrap">
              <table className="receivable-table">
                <thead>
                  <tr>
                    <th>สถานะ</th>
                    <th>ประเภท</th>
                    <th>VN / AN</th>
                    <th>HN</th>
                    <th>ชื่อ-สกุลผู้ป่วย</th>
                    <th>วันที่รับบริการ/จำหน่าย</th>
                    <th>สิทธิ HOSxP</th>
                    <th>รหัสบัญชีลูกหนี้</th>
                    <th>ชื่อบัญชีลูกหนี้</th>
                    <th className="text-right">ค่ารักษารวม</th>
                    <th className="text-right">ชำระเอง/ส่วนลด</th>
                    <th className="text-right">ตั้งลูกหนี้สุทธิ</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingCandidates ? (
                    <tr>
                      <td colSpan={12} className="empty-cell">กำลังโหลดรายการผู้ป่วยจาก HOSxP...</td>
                    </tr>
                  ) : visibleCandidates.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="empty-cell">ไม่พบรายการผู้ป่วยตามเงื่อนไขตัวกรองที่เลือก</td>
                    </tr>
                  ) : (
                    visibleCandidates.slice(0, 500).map((row) => (
                      <tr key={row.visit_key}>
                        <td>
                          <span
                            className={`receivable-status ${
                              row.posting_state === 'POSTED'
                                ? 'receivable-status--ready'
                                : 'receivable-status--review'
                            }`}
                          >
                            {row.posting_state === 'POSTED'
                              ? 'ตั้งหนี้แล้ว'
                              : row.posting_state === 'CHANGED'
                                ? 'มีแก้ไขรอซิงก์'
                                : 'รอตั้งหนี้'}
                          </span>
                        </td>
                        <td><span className="type-pill">{row.patient_type}</span></td>
                        <td className="mono">{row.patient_type === 'IPD' ? row.an || '-' : row.vn || '-'}</td>
                        <td className="mono">{row.hn}</td>
                        <td>{row.patient_name || '-'}</td>
                        <td>{formatThaiShortDate(row.service_date)}</td>
                        <td>{row.pttype}: {row.pttype_name}</td>
                        <td className="mono">
                          {row.debtor_code}
                          {!row.is_mapped && <span title="ใช้บัญชีสำรอง กรุณาตั้งค่าผังบัญชี"> ⚠️</span>}
                        </td>
                        <td>{row.debtor_name}</td>
                        <td className="mono text-right">{formatMoney(row.total_income)}</td>
                        <td className="mono text-right">{formatMoney(row.paid_amount)}</td>
                        <td className="mono text-right"><strong>{formatMoney(row.net_debt)}</strong></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {activeTab === 'adjustment' && (
        <>
          <section className="receivable-filter-panel no-print">
            <div className="receivable-filter-section">
              <div className="receivable-filter-section__title">
                <span className="receivable-section-icon">📑</span>
                <span>ตรวจหาเคสแก้สิทธิ/แก้ยอดเงินย้อนหลังจาก HOSxP (สำหรับงวดที่ปิดส่งบัญชีแล้ว)</span>
              </div>
              <div className="receivable-filter-grid receivable-filter-grid--ledger-compact" style={{ marginTop: 10 }}>
                <div className="form-group">
                  <label>เลือกงวดเดือนที่ต้องการตรวจเทียบกับ HOSxP ปัจจุบัน</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="month"
                      value={auditYm || periodYm}
                      onChange={(e) => setAuditYm(e.target.value)}
                    />
                    <button
                      type="button"
                      className="receivable-tool-btn receivable-tool-btn--primary"
                      disabled={diffLoading}
                      onClick={handleRunRetroactiveDiff}
                    >
                      🔎 {diffLoading ? 'กำลังตรวจเทียบ...' : 'ตรวจเทียบ HOSxP ปัจจุบัน'}
                    </button>
                  </div>
                  {periods.filter((p) => p.status === 'LOCKED').length > 0 && (
                    <small style={{ color: '#475569' }}>
                      งวดที่ล็อกส่งบัญชีแล้ว:{' '}
                      {periods
                        .filter((p) => p.status === 'LOCKED')
                        .slice(0, 6)
                        .map((p) => p.period_ym)
                        .join(', ')}
                    </small>
                  )}
                </div>

                <div className="form-group">
                  <label>วันที่ออกบันทึกข้อความปรับปรุง (จะมีผลในงบทดลองของเดือนที่ระบุนี้)</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input type="date" value={memoDate} onChange={(e) => setMemoDate(e.target.value)} />
                    <input
                      type="text"
                      placeholder="เลขที่หนังสือ เช่น สน 0033.301/..."
                      value={docBookNo}
                      onChange={(e) => setDocBookNo(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {diffResult && diffResult.changes.length > 0 && (
              <div style={{ marginTop: 14, borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                  <div>
                    <strong>
                      พบความเปลี่ยนแปลงใน HOSxP จำนวน {diffResult.changes.length.toLocaleString('th-TH')} รายการ
                    </strong>{' '}
                    (เลือกออกหนังสือ {selectedDiffItems.length} รายการ · ปรับลด {formatMoney(diffResult.totals.total_decrease)} บ. · ปรับเพิ่ม {formatMoney(diffResult.totals.total_increase)} บ.)
                  </div>
                  <button
                    type="button"
                    className="receivable-tool-btn receivable-tool-btn--save"
                    disabled={savingMemo || selectedDiffItems.length === 0}
                    onClick={handleIssueAdjustmentMemo}
                  >
                    📝 {savingMemo ? 'กำลังออกเลขหนังสือ...' : `ออกบันทึกข้อความปรับปรุง (${selectedDiffItems.length} รายการ)`}
                  </button>
                </div>

                <div className="receivable-filter-grid receivable-filter-grid--ledger-compact" style={{ marginBottom: 10 }}>
                  <div className="form-group">
                    <label>เรื่อง</label>
                    <input value={memoSubject} onChange={(e) => setMemoSubject(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>เหตุผลสรุปในบันทึกข้อความ</label>
                    <input value={memoReasonSummary} onChange={(e) => setMemoReasonSummary(e.target.value)} />
                  </div>
                </div>

                <div className="receivable-table-wrap">
                  <table className="receivable-table">
                    <thead>
                      <tr>
                        <th>เลือก</th>
                        <th>ประเภทการแก้</th>
                        <th>HN / VN-AN</th>
                        <th>ชื่อ-สกุล</th>
                        <th>วันรับบริการ</th>
                        <th>บัญชีเดิม (ยอดเดิม)</th>
                        <th>บัญชีใหม่ (ยอดใหม่)</th>
                        <th className="text-right">ผลต่างสุทธิ</th>
                        <th>สาเหตุรายเคส</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffResult.changes.slice(0, 300).map((c) => (
                        <tr key={c.visit_key}>
                          <td>
                            <input
                              type="checkbox"
                              checked={Boolean(diffSelected[c.visit_key])}
                              onChange={(e) =>
                                setDiffSelected((prev) => ({ ...prev, [c.visit_key]: e.target.checked }))
                              }
                            />
                          </td>
                          <td><span className="type-pill">{CHANGE_TYPE_LABELS[c.change_type] || c.change_type}</span></td>
                          <td className="mono">{c.hn} / {c.vn || c.an || '-'}</td>
                          <td>{c.patient_name}</td>
                          <td>{formatThaiShortDate(c.service_date)}</td>
                          <td className="mono">{c.old_debtor_code || '-'} ({formatMoney(c.old_net_debt)})</td>
                          <td className="mono">{c.new_debtor_code || '-'} ({formatMoney(c.new_net_debt)})</td>
                          <td className="mono text-right"><strong>{formatMoney(c.diff_amount)}</strong></td>
                          <td>
                            <input
                              value={diffReasons[c.visit_key] || ''}
                              onChange={(e) =>
                                setDiffReasons((prev) => ({ ...prev, [c.visit_key]: e.target.value }))
                              }
                              style={{ width: 170, padding: '4px 6px', fontSize: 12 }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          <section className="receivable-history">
            <div className="receivable-history-header">
              <h2>ประวัติบันทึกข้อความปรับปรุง/เปลี่ยนสิทธิที่ออกแล้ว</h2>
            </div>
            <div className="history-list">
              {memos.length === 0 && <span className="muted-text">ยังไม่มีประวัติบันทึกข้อความปรับปรุงสิทธิ</span>}
              {memos.map((m) => (
                <div key={m.id} className="history-item">
                  <strong>{m.memo_no} {m.doc_book_no ? `(${m.doc_book_no})` : ''}</strong>
                  <span>วันที่ออก: {formatThaiShortDate(m.memo_date)} · {m.period_label || '-'}</span>
                  <span>{m.total_cases} รายการ · ผลต่างสุทธิ {formatMoney(m.net_diff_amount)} บ.</span>
                  <button
                    type="button"
                    className="receivable-tool-btn receivable-tool-btn--soft"
                    onClick={() => handlePrintMemo(m.id)}
                  >
                    🖨️ พิมพ์บันทึกข้อความ A4
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {activeTab === 'mapping' && (
        <section className="receivable-table-card">
          <ReceivableMappingSettings />
        </section>
      )}
    </div>
  );
};
