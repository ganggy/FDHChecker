import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import './DailyClaimMonitorPage.css';

export type MonitorClaimStage =
  | 'incomplete'
  | 'pending_close'
  | 'ready'
  | 'sent'
  | 'rep_passed'
  | 'rep_rejected'
  | 'cash_or_other';

export type CatchupReason =
  | 'ready_to_send'
  | 'stuck_his'
  | 'missing_ofc_approve'
  | 'missing_ep_close'
  | 'missing_clinical'
  | 'fdh_rejected';

export interface DailyClaimMonitorEncounter {
  patientType: 'OPD' | 'IPD';
  vn: string;
  an: string;
  hn: string;
  patientName: string;
  cid: string;
  serviceDate: string;
  serviceTime: string;
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  fundGroup: 'UCS' | 'OFC' | 'SSS' | 'LGO' | 'OTHER';
  fundLabel: string;
  departmentCode: string;
  departmentName: string;
  income: number;
  paidMoney: number;
  claimableAmount: number;
  diagCount: number;
  mainDiagCount: number;
  chargeCount: number;
  hasCloseCode: boolean;
  hasAuthCode: boolean;
  authCode: string;
  missingDrugDidCount: number;
  closeStatus: string;
  fdhStatus: string;
  fdhMessage: string;
  repStatus: string;
  repPaidAmount: number;
  stage: MonitorClaimStage;
  stageLabel: string;
  catchupReason: CatchupReason | null;
  issues: string[];
  uucStatus?: 'UUC1' | 'UUC2' | null;
  uucLabel?: string;
  uucFundNotes?: string[];
  repErrorCode?: string;
  repErrorDescription?: string;
  repErrorGuide?: string;
  isDialysis?: boolean;
}

export interface DailyClaimFundSummary {
  fundGroup: string;
  fundLabel: string;
  totalCount: number;
  totalIncome: number;
  incompleteCount: number;
  pendingCloseCount: number;
  readyCount: number;
  sentCount: number;
  repPassedCount: number;
  repRejectedCount: number;
  repPaidAmount: number;
}

export interface DailyClaimDepartmentSummary {
  departmentCode: string;
  departmentName: string;
  totalCount: number;
  totalIncome: number;
  incompleteCount: number;
  pendingCloseCount: number;
  readyCount: number;
  sentOrPassedCount: number;
}

export interface DailyClaimTrendRow {
  date: string;
  totalCount: number;
  opdCount: number;
  ipdCount: number;
  totalIncome: number;
  closedCount: number;
  readyCount: number;
  sentOrPassedCount: number;
  incompleteCount: number;
  repPaidAmount: number;
}

export interface DailyClaimMonitorSummary {
  totalCount: number;
  opdCount: number;
  ipdCount: number;
  totalIncome: number;
  totalClaimable: number;
  totalRepPaid: number;
  closedCount: number;
  pendingCloseCount: number;
  incompleteCount: number;
  readyCount: number;
  sentCount: number;
  repPassedCount: number;
  repRejectedCount: number;
  cashOrOtherCount: number;
  closeRatePct: number;
  unsentCount: number;
  stuckHisCount: number;
  missingOfcApproveCount: number;
  catchupReadyCount: number;
  missingDrugDidCount: number;
  uuc1Count?: number;
  uuc2Count?: number;
}

export interface DailyClaimMonitorResponse {
  period: { startDate: string; endDate: string };
  generatedAt: string;
  summary: DailyClaimMonitorSummary;
  fundBreakdown: DailyClaimFundSummary[];
  departmentBreakdown: DailyClaimDepartmentSummary[];
  dailyTrend: DailyClaimTrendRow[];
  encounters: DailyClaimMonitorEncounter[];
}

interface AutoFixOpportunity {
  fixType: string;
  title: string;
  detail: string;
  autoFixable: boolean;
}

interface VisitQuickFixContext {
  vn: string;
  an: string;
  hn: string;
  cid: string;
  patientName: string;
  serviceDate: string;
  patientType: 'OPD' | 'IPD';
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  income: number;
  authCode: string;
  hasCloseCode: boolean;
  diagnoses: Array<{ icd10: string; diagtype: string; name: string }>;
  missingDrugs: Array<{
    icode: string;
    name: string;
    suggestedDids?: Array<{ did: string; matchedName: string }>;
  }>;
  suggestedPrimaryDiags: Array<{ code: string; name: string; source: string }>;
  suggestedAuthCodes: Array<{ code: string; source: string; isEp: boolean }>;
  autoFixOpportunities: AutoFixOpportunity[];
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatCurrency(val: number | undefined | null): string {
  if (val == null || isNaN(val)) return '0.00 ฿';
  return val.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ฿';
}

function formatNumber(val: number | undefined | null): string {
  if (val == null || isNaN(val)) return '0';
  return val.toLocaleString('th-TH');
}

function resolveCatchupUuc(enc: DailyClaimMonitorEncounter): '1' | '2' {
  if (enc.uucStatus === 'UUC1') return '1';
  if (enc.uucStatus === 'UUC2') return '2';
  const hip = (enc.hipdataCode || '').trim().toUpperCase();
  const pt = (enc.pttype || '').trim();
  const name = (enc.pttypeName || '').trim().toLowerCase();
  if (pt === '10' || pt === '83' || name.includes('ชำระเงินครบ')) {
    return '2';
  }
  if (hip === 'UCS' || hip === 'WEL' || name.startsWith('pp_')) {
    return '1';
  }
  if (enc.fundGroup === 'SSS' || hip === 'SSS' || name.includes('ประกันสังคม')) {
    return '2';
  }
  return '1';
}

const renderUucBadge = (enc: DailyClaimMonitorEncounter) => {
  if (enc.uucStatus === 'UUC1') {
    return (
      <span
        title={enc.uucLabel || 'UUC1 ขอเบิก'}
        style={{
          marginLeft: 6,
          padding: '1px 7px',
          borderRadius: 999,
          fontSize: 11,
          fontWeight: 700,
          background: '#dcfce7',
          color: '#166534',
          border: '1px solid #86efac',
          display: 'inline-block',
        }}
      >
        ✅ UUC1
      </span>
    );
  }
  if (enc.uucStatus === 'UUC2') {
    return (
      <span
        title={enc.uucLabel || 'UUC2 ส่งข้อมูลไม่ขอเบิก'}
        style={{
          marginLeft: 6,
          padding: '1px 7px',
          borderRadius: 999,
          fontSize: 11,
          fontWeight: 700,
          background: '#fef3c7',
          color: '#92400e',
          border: '1px solid #fcd34d',
          display: 'inline-block',
        }}
      >
        UUC2
      </span>
    );
  }
  return null;
};

const renderRepErrorBlock = (enc: DailyClaimMonitorEncounter) => {
  if (!enc.repErrorCode && !enc.repErrorDescription) return null;
  return (
    <div
      style={{
        marginTop: 5,
        padding: '5px 8px',
        borderRadius: 6,
        background: '#fef2f2',
        border: '1px solid #fecaca',
        fontSize: 11.5,
        lineHeight: 1.45,
        color: '#991b1b',
      }}
    >
      {enc.repErrorCode && (
        <div>
          <strong>รหัส Error:</strong> <code>{enc.repErrorCode}</code>
        </div>
      )}
      {enc.repErrorDescription && (
        <div>
          <strong>ติดอะไร:</strong> {enc.repErrorDescription}
        </div>
      )}
      {enc.repErrorGuide && (
        <div style={{ color: '#b45309', marginTop: 2 }}>
          <strong>แนวทางแก้ไข:</strong> {enc.repErrorGuide}
        </div>
      )}
    </div>
  );
};

const isDialysisEncounter = (enc: DailyClaimMonitorEncounter): boolean =>
  Boolean(enc.isDialysis) ||
  /ไตเทียม|ล้างไต|ฟอกไต|dialysis|\bhd\b|\bcapd\b/i.test(
    `${enc.departmentName || ''} ${enc.pttypeName || ''} ${enc.uucLabel || ''} ${(enc.uucFundNotes || []).join(' ')}`
  );

const renderDialysisBadge = (enc: DailyClaimMonitorEncounter) => {
  if (!isDialysisEncounter(enc)) return null;
  return (
    <span
      title="กลุ่มผู้ป่วยล้างไต / ไตเทียม"
      style={{
        marginLeft: 6,
        padding: '1px 7px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        background: '#fee2e2',
        color: '#991b1b',
        border: '1px solid #fca5a5',
        display: 'inline-block',
      }}
    >
      🩸 ล้างไต
    </span>
  );
};

export const DailyClaimMonitorPage: React.FC = () => {
  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [endDate, setEndDate] = useState<string>(todayIso);
  const [fund, setFund] = useState<string>('ALL');
  const [patientType, setPatientType] = useState<string>('ALL');

  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'encounters' | 'catchup' | 'funds' | 'departments' | 'history'>('encounters');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [uucFilter, setUucFilter] = useState<'ALL' | 'UUC1' | 'UUC2'>('ALL');
  const [excludeDialysis, setExcludeDialysis] = useState<boolean>(false);
  const [catchupFilter, setCatchupFilter] = useState<string>('ALL');
  const [selectedCatchupVns, setSelectedCatchupVns] = useState<string[]>([]);
  const [submittingCatchup, setSubmittingCatchup] = useState<boolean>(false);
  const [catchupProgress, setCatchupProgress] = useState<string | null>(null);
  const [catchupResult, setCatchupResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DailyClaimMonitorResponse | null>(null);

  const [fixTarget, setFixTarget] = useState<DailyClaimMonitorEncounter | null>(null);
  const [fixContext, setFixContext] = useState<VisitQuickFixContext | null>(null);
  const [fixLoading, setFixLoading] = useState<boolean>(false);
  const [fixSaving, setFixSaving] = useState<boolean>(false);
  const [fixClosingEp, setFixClosingEp] = useState<boolean>(false);
  const [fixSubmittingFdh, setFixSubmittingFdh] = useState<boolean>(false);
  const [fixFeedback, setFixFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [fixCid, setFixCid] = useState<string>('');
  const [fixPrimaryDiag, setFixPrimaryDiag] = useState<string>('');
  const [fixAuthCode, setFixAuthCode] = useState<string>('');
  const [fixCloseCode, setFixCloseCode] = useState<string>('');
  const [fixDrugDids, setFixDrugDids] = useState<Record<string, string>>({});
  const [icdSearchQuery, setIcdSearchQuery] = useState<string>('');
  const [icdSearchResults, setIcdSearchResults] = useState<Array<{ code: string; name: string }>>([]);
  const [icdSearchLoading, setIcdSearchLoading] = useState<boolean>(false);

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        fund,
        patientType,
      });
      const res = await fetch(`/api/daily-claim-monitor/overview?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `เกิดข้อผิดพลาด (${res.status})`);
      }
      setData(json.data);
    } catch (err: any) {
      setError(err.message || 'ไม่สามารถโหลดข้อมูลมอนิเตอร์งานเคลมได้');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, fund, patientType]);

  const loadVisitFixContext = useCallback(async (enc: DailyClaimMonitorEncounter) => {
    setFixLoading(true);
    try {
      const qs = new URLSearchParams({
        vn: enc.vn,
        an: enc.an || '',
        patientType: enc.patientType,
      });
      const res = await fetch(`/api/daily-claim-monitor/visit-fix-context?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถดึงรายละเอียด Visit ได้');
      }
      const ctx = json.data as VisitQuickFixContext;
      setFixContext(ctx);
      setFixCid(ctx.cid || enc.cid || '');
      setFixAuthCode(ctx.authCode || enc.authCode || '');
      const primary = ctx.diagnoses.find((d) => d.diagtype === '1')?.icd10 || '';
      setFixPrimaryDiag(primary);
    } catch (err) {
      setFixFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ไม่สามารถดึงรายละเอียด Visit ได้',
      });
    } finally {
      setFixLoading(false);
    }
  }, []);

  useEffect(() => {
    const q = icdSearchQuery.trim();
    if (!fixTarget || q.length < 2) {
      setIcdSearchResults([]);
      setIcdSearchLoading(false);
      return;
    }
    let cancelled = false;
    setIcdSearchLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ q, limit: '10' });
        const res = await fetch(`/api/daily-claim-monitor/search-icd10?${qs.toString()}`);
        const json = await res.json();
        if (!cancelled && res.ok && json.success) {
          setIcdSearchResults(Array.isArray(json.data) ? json.data : []);
        }
      } catch {
        if (!cancelled) setIcdSearchResults([]);
      } finally {
        if (!cancelled) setIcdSearchLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fixTarget, icdSearchQuery]);

  const openQuickFixModal = (enc: DailyClaimMonitorEncounter) => {
    setFixTarget(enc);
    setFixContext(null);
    setFixFeedback(null);
    setFixCid(enc.cid || '');
    setFixPrimaryDiag('');
    setFixAuthCode(enc.authCode || '');
    setFixCloseCode('');
    setFixDrugDids({});
    setIcdSearchQuery('');
    setIcdSearchResults([]);
    void loadVisitFixContext(enc);
  };

  const handleSubmitSingleToFdh = async () => {
    if (!fixTarget || fixTarget.patientType !== 'OPD' || !fixTarget.vn) return;
    setFixSubmittingFdh(true);
    setFixFeedback(null);
    try {
      const uuc = resolveCatchupUuc(fixTarget);
      const res = await fetch('/api/fdh/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vns: [fixTarget.vn],
          patientType: 'OPD',
          profile: 'standard',
          uucByVn: { [fixTarget.vn]: uuc },
          confirm: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        const detail = Array.isArray(json.validation?.errors) && json.validation.errors.length > 0
          ? `: ${String(json.validation.errors[0]?.message || '')}`
          : '';
        throw new Error((json.error || json.message || 'ส่งข้อมูลเข้า FDH ไม่สำเร็จ') + detail);
      }
      await fetch('/api/fdh/track-vns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vns: [fixTarget.vn] }),
      }).catch(() => undefined);
      setFixFeedback({
        kind: 'success',
        text: `✅ ส่ง VN ${fixTarget.vn} (UUC=${uuc}) เข้าสู่ระบบ FDH และอัปเดตสถานะเรียบร้อยแล้ว`,
      });
      await Promise.all([loadVisitFixContext(fixTarget), fetchOverview()]);
    } catch (err) {
      setFixFeedback({
        kind: 'error',
        text: `⚠️ ${err instanceof Error ? err.message : 'ส่งข้อมูลเข้า FDH ไม่สำเร็จ'}`,
      });
    } finally {
      setFixSubmittingFdh(false);
    }
  };

  const handleRunAutoFix = async () => {
    if (!fixTarget) return;
    setFixSaving(true);
    setFixFeedback(null);
    try {
      const res = await fetch('/api/daily-claim-monitor/quick-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vn: fixTarget.vn,
          an: fixTarget.an,
          hn: fixTarget.hn,
          patientType: fixTarget.patientType,
          runAutoFix: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'แก้ไขอัตโนมัติไม่สำเร็จ');
      }
      const actions: string[] = json.data?.actionsApplied || [];
      setFixFeedback({
        kind: 'success',
        text: actions.length > 0
          ? `✅ ${actions.join(' · ')}`
          : 'ℹ️ ไม่พบรายการที่แก้ไขอัตโนมัติได้เพิ่มเติม กรุณากรอกข้อมูลในแบบฟอร์มด้านล่าง',
      });
      await Promise.all([loadVisitFixContext(fixTarget), fetchOverview()]);
    } catch (err) {
      setFixFeedback({
        kind: 'error',
        text: `⚠️ ${err instanceof Error ? err.message : 'แก้ไขอัตโนมัติไม่สำเร็จ'}`,
      });
    } finally {
      setFixSaving(false);
    }
  };

  const handleClosePrivilegeNow = async () => {
    if (!fixTarget) return;
    const effectiveCid = (fixCid || fixContext?.cid || fixTarget.cid || '').trim();
    if (!/^\d{13}$/.test(effectiveCid)) {
      setFixFeedback({
        kind: 'error',
        text: '⚠️ กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้องก่อนยิงปิดสิทธิ์ NHSO (EP)',
      });
      return;
    }
    setFixClosingEp(true);
    setFixFeedback(null);
    try {
      const res = await fetch('/api/daily-claim-monitor/close-privilege', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vn: fixTarget.vn,
          cid: effectiveCid,
          serviceDate: fixTarget.serviceDate,
          serviceTime: fixTarget.serviceTime,
          hipdataCode: fixTarget.hipdataCode,
          fundGroup: fixTarget.fundGroup,
          income: fixTarget.income,
          paidMoney: fixTarget.paidMoney,
          pttypeName: fixTarget.pttypeName,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ยิงปิดสิทธิ์ NHSO ไม่สำเร็จ');
      }
      const code = json.data?.authen_code || json.data?.nhso_seq || '';
      setFixFeedback({
        kind: 'success',
        text: `✅ ปิดสิทธิ์ NHSO สำเร็จ${code ? ` (${code})` : ''}`,
      });
      await Promise.all([loadVisitFixContext(fixTarget), fetchOverview()]);
    } catch (err) {
      setFixFeedback({
        kind: 'error',
        text: `⚠️ ${err instanceof Error ? err.message : 'ยิงปิดสิทธิ์ NHSO ไม่สำเร็จ'}`,
      });
    } finally {
      setFixClosingEp(false);
    }
  };

  const handleSaveQuickFix = async () => {
    if (!fixTarget) return;
    const origCid = (fixContext?.cid ?? fixTarget.cid ?? '').trim();
    const origAuth = (fixContext?.authCode ?? fixTarget.authCode ?? '').trim();
    const origDiag = (fixContext?.diagnoses.find((d) => d.diagtype === '1')?.icd10 ?? '').trim().toUpperCase();

    const nextCid = fixCid.trim();
    const nextAuth = fixAuthCode.trim();
    const nextDiag = fixPrimaryDiag.trim().toUpperCase();
    const nextClose = fixCloseCode.trim().toUpperCase();
    const drugDidsPayload = Object.entries(fixDrugDids)
      .map(([icode, did]) => ({ icode, did: did.trim() }))
      .filter((d) => d.did.length > 0);

    const payload: Record<string, unknown> = {
      vn: fixTarget.vn,
      an: fixTarget.an,
      hn: fixTarget.hn,
      patientType: fixTarget.patientType,
    };
    let hasChanges = false;
    if (nextCid && nextCid !== origCid) {
      payload.cid = nextCid;
      hasChanges = true;
    }
    if (nextDiag && nextDiag !== origDiag) {
      payload.primaryDiag = nextDiag;
      hasChanges = true;
    }
    if (nextAuth && nextAuth !== origAuth) {
      payload.authCode = nextAuth;
      hasChanges = true;
    }
    if (nextClose) {
      payload.closeCode = nextClose;
      hasChanges = true;
    }
    if (drugDidsPayload.length > 0) {
      payload.drugDids = drugDidsPayload;
      hasChanges = true;
    }

    if (!hasChanges) {
      setFixFeedback({
        kind: 'error',
        text: 'ℹ️ กรุณากรอกหรือแก้ไขข้อมูลอย่างน้อย 1 ช่องก่อนกดบันทึก',
      });
      return;
    }

    setFixSaving(true);
    setFixFeedback(null);
    try {
      const res = await fetch('/api/daily-claim-monitor/quick-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'บันทึกการแก้ไขไม่สำเร็จ');
      }
      const actions: string[] = json.data?.actionsApplied || [];
      setFixFeedback({
        kind: 'success',
        text: actions.length > 0 ? `✅ ${actions.join(' · ')}` : '✅ บันทึกการแก้ไขเรียบร้อยแล้ว',
      });
      setFixCloseCode('');
      setFixDrugDids({});
      await Promise.all([loadVisitFixContext(fixTarget), fetchOverview()]);
    } catch (err) {
      setFixFeedback({
        kind: 'error',
        text: `⚠️ ${err instanceof Error ? err.message : 'บันทึกการแก้ไขไม่สำเร็จ'}`,
      });
    } finally {
      setFixSaving(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  // Auto refresh every 60s when enabled, single-day view, and not submitting
  useEffect(() => {
    if (!autoRefresh || startDate !== endDate || submittingCatchup) return;
    const timer = window.setInterval(() => {
      void fetchOverview();
    }, 60 * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, startDate, endDate, submittingCatchup, fetchOverview]);

  const handleQuickPreset = (preset: 'today' | 'yesterday' | 'last7' | 'thisMonth') => {
    const t = getLocalTodayIso();
    if (preset === 'today') {
      setStartDate(t);
      setEndDate(t);
    } else if (preset === 'yesterday') {
      const y = shiftIsoDate(t, -1);
      setStartDate(y);
      setEndDate(y);
    } else if (preset === 'last7') {
      setStartDate(shiftIsoDate(t, -6));
      setEndDate(t);
    } else if (preset === 'thisMonth') {
      const [yy, mm] = t.split('-');
      setStartDate(`${yy}-${mm}-01`);
      setEndDate(t);
    }
  };

  const handleStepDay = (delta: number) => {
    const next = shiftIsoDate(startDate, delta);
    setStartDate(next);
    setEndDate(next);
  };

  const filteredEncounters = useMemo(() => {
    if (!data?.encounters) return [];
    return data.encounters.filter((enc) => {
      if (stageFilter !== 'ALL') {
        if (stageFilter === 'needs_action') {
          if (!['incomplete', 'pending_close', 'rep_rejected'].includes(enc.stage)) return false;
        } else if (enc.stage !== stageFilter) {
          return false;
        }
      }
      if (uucFilter !== 'ALL' && enc.uucStatus !== uucFilter) {
        return false;
      }
      if (deptFilter !== 'ALL' && (enc.departmentCode || enc.departmentName) !== deptFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hit =
          enc.hn.toLowerCase().includes(q) ||
          enc.vn.toLowerCase().includes(q) ||
          enc.an.toLowerCase().includes(q) ||
          enc.patientName.toLowerCase().includes(q) ||
          enc.pttypeName.toLowerCase().includes(q) ||
          (enc.uucStatus || '').toLowerCase().includes(q) ||
          (enc.uucLabel || '').toLowerCase().includes(q) ||
          (enc.uucFundNotes || []).some((n) => n.toLowerCase().includes(q)) ||
          enc.issues.some((i) => i.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [data?.encounters, stageFilter, uucFilter, deptFilter, searchTerm]);

  const catchupEncounters = useMemo(() => {
    if (!data?.encounters) return [];
    return data.encounters.filter((enc) => enc.catchupReason != null);
  }, [data?.encounters]);

  const dialysisCatchupCount = useMemo(
    () => catchupEncounters.filter(isDialysisEncounter).length,
    [catchupEncounters],
  );

  const filteredCatchupEncounters = useMemo(() => {
    return catchupEncounters.filter((enc) => {
      if (excludeDialysis && isDialysisEncounter(enc)) return false;
      if (catchupFilter !== 'ALL' && enc.catchupReason !== catchupFilter) return false;
      if (uucFilter !== 'ALL' && enc.uucStatus !== uucFilter) return false;
      if (deptFilter !== 'ALL' && (enc.departmentCode || enc.departmentName) !== deptFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hit =
          enc.hn.toLowerCase().includes(q) ||
          enc.vn.toLowerCase().includes(q) ||
          enc.an.toLowerCase().includes(q) ||
          enc.patientName.toLowerCase().includes(q) ||
          enc.pttypeName.toLowerCase().includes(q) ||
          (enc.uucStatus || '').toLowerCase().includes(q) ||
          (enc.uucLabel || '').toLowerCase().includes(q) ||
          (enc.uucFundNotes || []).some((n) => n.toLowerCase().includes(q)) ||
          enc.issues.some((i) => i.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [catchupEncounters, excludeDialysis, catchupFilter, uucFilter, deptFilter, searchTerm]);

  const handleToggleExcludeDialysis = (checked: boolean) => {
    setExcludeDialysis(checked);
    if (checked) {
      const dialysisVns = new Set(catchupEncounters.filter(isDialysisEncounter).map((e) => e.vn));
      setSelectedCatchupVns((prev) => prev.filter((vn) => !dialysisVns.has(vn)));
    }
  };

  const sendableCatchupVns = useMemo(
    () =>
      filteredCatchupEncounters
        .filter((e) => e.patientType === 'OPD' && (e.catchupReason === 'ready_to_send' || e.catchupReason === 'stuck_his'))
        .map((e) => e.vn)
        .filter(Boolean),
    [filteredCatchupEncounters],
  );

  const visibleSelectedCatchupVns = useMemo(() => {
    const allowed = new Set(sendableCatchupVns);
    return selectedCatchupVns.filter((vn) => allowed.has(vn));
  }, [selectedCatchupVns, sendableCatchupVns]);

  const toggleCatchupVn = (vn: string) => {
    setSelectedCatchupVns((prev) => (prev.includes(vn) ? prev.filter((item) => item !== vn) : [...prev, vn]));
  };

  const toggleSelectAllSendableCatchup = () => {
    if (sendableCatchupVns.length === 0) return;
    const allSelected = sendableCatchupVns.every((vn) => visibleSelectedCatchupVns.includes(vn));
    setSelectedCatchupVns(allSelected ? [] : sendableCatchupVns);
  };

  const handleSubmitCatchupVns = async () => {
    if (visibleSelectedCatchupVns.length === 0) return;
    const encounterByVn = new Map<string, DailyClaimMonitorEncounter>(
      catchupEncounters.map((enc) => [enc.vn, enc]),
    );
    let uuc1Count = 0;
    let uuc2Count = 0;
    for (const vn of visibleSelectedCatchupVns) {
      const enc = encounterByVn.get(vn);
      if (enc && resolveCatchupUuc(enc) === '2') uuc2Count += 1;
      else uuc1Count += 1;
    }
    const splitNote = uuc2Count > 0
      ? `\n(UUC=1 ขอเบิก ${uuc1Count} รายการ / UUC=2 ส่งข้อมูลไม่ขอเบิก เช่น SSS ${uuc2Count} รายการ)`
      : '';
    if (!window.confirm(
      `ยืนยันส่งเก็บตก ${visibleSelectedCatchupVns.length} Visit (OPD) เข้าสู่ระบบ FDH ผ่าน API?${splitNote}\n\nระบบจะอัปเดตสถานะ FDH หลังส่งเสร็จโดยอัตโนมัติ`,
    )) return;

    setSubmittingCatchup(true);
    setCatchupResult(null);
    setCatchupProgress(null);
    let totalSubmitted = 0;
    const totalTarget = visibleSelectedCatchupVns.length;
    const submittedVns: string[] = [];
    const skippedItems: Array<{ vn: string; reason: string }> = [];
    const failedBatches: string[] = [];
    try {
      const batchSize = 50;
      const totalBatches = Math.ceil(totalTarget / batchSize);

      const submitChunk = async (vnsToSend: string[]) => {
        const uucByVn = Object.fromEntries(
          vnsToSend.map((vn) => {
            const enc = encounterByVn.get(vn);
            return [vn, enc ? resolveCatchupUuc(enc) : '1'];
          }),
        );
        const res = await fetch('/api/fdh/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vns: vnsToSend,
            patientType: 'OPD',
            profile: 'standard',
            uucByVn,
            confirm: true,
          }),
        });
        const json = await res.json().catch(() => ({}));
        return { res, json };
      };

      const extractBadVns = (json: any, chunkSet: Set<string>): Map<string, string> => {
        const badMap = new Map<string, string>();
        const errs = Array.isArray(json?.validation?.errors) ? json.validation.errors : [];
        for (const e of errs) {
          const msg = String(e?.message || json?.error || json?.message || '').trim();
          const direct = String(e?.vn || e?.seq || '').trim();
          if (direct && chunkSet.has(direct) && !badMap.has(direct)) {
            badMap.set(direct, msg || 'ไม่ผ่าน Preflight');
          }
          const matches = msg.matchAll(/\b(?:SEQ|VN)\s*[:#-]?\s*([A-Za-z0-9._/-]+)/gi);
          for (const m of matches) {
            const code = String(m[1] || '').trim();
            if (code && chunkSet.has(code) && !badMap.has(code)) {
              badMap.set(code, msg || 'ไม่ผ่าน Preflight');
            }
          }
        }
        const fallbackMsg = String(json?.error || json?.message || '').trim();
        if (badMap.size === 0 && fallbackMsg) {
          const matches = fallbackMsg.matchAll(/\b(?:SEQ|VN)\s*[:#-]?\s*([A-Za-z0-9._/-]+)/gi);
          for (const m of matches) {
            const code = String(m[1] || '').trim();
            if (code && chunkSet.has(code) && !badMap.has(code)) {
              badMap.set(code, fallbackMsg);
            }
          }
        }
        return badMap;
      };

      for (let i = 0; i < totalTarget; i += batchSize) {
        const batchIdx = Math.floor(i / batchSize) + 1;
        let chunkVns = visibleSelectedCatchupVns.slice(i, i + batchSize);
        setCatchupProgress(
          `⏳ กำลังส่งชุดที่ ${batchIdx}/${totalBatches} (สำเร็จแล้ว ${totalSubmitted}/${totalTarget} Visit)...`
        );

        let { res, json } = await submitChunk(chunkVns);
        if (!res.ok || !json.success) {
          if (res.status === 401 || res.status === 403) {
            throw new Error(json?.error || json?.message || 'ไม่มีสิทธิ์หรือ Session หมดอายุ กรุณาเข้าสู่ระบบใหม่');
          }
          // Retry up to 2 times by stripping Preflight-failing VNs from this chunk
          for (let attempt = 0; attempt < 2 && (!res.ok || !json.success); attempt++) {
            const chunkSet = new Set(chunkVns);
            const badMap = extractBadVns(json, chunkSet);
            if (badMap.size === 0) break;
            for (const [badVn, reason] of badMap.entries()) {
              skippedItems.push({ vn: badVn, reason });
            }
            const retryVns = chunkVns.filter((v) => !badMap.has(v));
            if (retryVns.length === 0) {
              chunkVns = [];
              break;
            }
            chunkVns = retryVns;
            setCatchupProgress(
              `⏳ ส่งชุดที่ ${batchIdx}/${totalBatches} ใหม่ (${chunkVns.length} Visit หลังข้าม ${badMap.size} เคสไม่ผ่าน Preflight)...`
            );
            ({ res, json } = await submitChunk(chunkVns));
          }
        }

        if (chunkVns.length === 0) continue;

        if (!res.ok || !json.success) {
          const detail = Array.isArray(json.validation?.errors) && json.validation.errors.length > 0
            ? String(json.validation.errors[0]?.message || '')
            : String(json.error || json.message || `HTTP ${res.status}`);
          failedBatches.push(`ชุด ${batchIdx}: ${detail}`);
          continue;
        }

        totalSubmitted += Number(json.submittedVisits || chunkVns.length);
        submittedVns.push(...chunkVns);
      }

      if (submittedVns.length > 0) {
        const trackChunkSize = 100;
        for (let t = 0; t < submittedVns.length; t += trackChunkSize) {
          const trackSlice = submittedVns.slice(t, t + trackChunkSize);
          setCatchupProgress(
            `🔄 ส่งเสร็จ ${totalSubmitted} Visit — กำลังอัปเดตสถานะจาก FDH (${Math.min(t + trackSlice.length, submittedVns.length)}/${submittedVns.length})...`
          );
          await fetch('/api/fdh/track-vns', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ vns: trackSlice }),
          }).catch(() => undefined);
        }
      }

      const skipNote = skippedItems.length > 0
        ? ` · ข้าม ${skippedItems.length} เคสที่ไม่ผ่าน Preflight (${skippedItems.slice(0, 3).map((s) => `${s.vn}`).join(', ')}${skippedItems.length > 3 ? ' ...' : ''})`
        : '';
      const failNote = failedBatches.length > 0
        ? ` · ส่งไม่สำเร็จ ${failedBatches.length} ชุด (${failedBatches[0]})`
        : '';

      if (totalSubmitted > 0) {
        setCatchupResult({
          kind: 'success',
          text: `✅ ส่งเก็บตก FDH สำเร็จ ${totalSubmitted} Visit และอัปเดตสถานะเรียบร้อยแล้ว${skipNote}${failNote}`,
        });
        setSelectedCatchupVns([]);
      } else {
        setCatchupResult({
          kind: 'error',
          text: `⚠️ ไม่มีรายการที่ส่งสำเร็จ${skipNote}${failNote}`,
        });
      }

      setCatchupProgress('🔄 กำลังโหลดตารางล่าสุด...');
      await fetchOverview();
    } catch (err) {
      setCatchupResult({
        kind: 'error',
        text: `⚠️ ${err instanceof Error ? err.message : 'ส่งข้อมูลเก็บตกไม่สำเร็จ'}`,
      });
    } finally {
      setCatchupProgress(null);
      setSubmittingCatchup(false);
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();

    const summarySheet = [
      ['รายงานมอนิเตอร์งานเคลมรายวัน & ย้อนหลัง'],
      ['ช่วงวันที่', `${data.period.startDate} ถึง ${data.period.endDate}`],
      ['อัปเดตล่าสุด', new Date(data.generatedAt).toLocaleString('th-TH')],
      [''],
      ['รายการสรุป', 'จำนวน (เคส)', 'หมายเหตุ'],
      ['ผู้รับบริการทั้งหมด', data.summary.totalCount, `OPD: ${data.summary.opdCount} / IPD: ${data.summary.ipdCount}`],
      ['ยอดค่ารักษาทั้งหมด (บาท)', data.summary.totalIncome, ''],
      ['ยอดที่เบิกได้ประมาณการ (บาท)', data.summary.totalClaimable, ''],
      ['ยอดชดเชยจาก REP/STM (บาท)', data.summary.totalRepPaid, ''],
      ['อัตราปิดสิทธิ์ NHSO (%)', data.summary.closeRatePct, `ปิดสิทธิ์แล้ว ${data.summary.closedCount} เคส`],
      ['รอปิดสิทธิ์ NHSO', data.summary.pendingCloseCount, ''],
      ['ข้อมูลไม่ครบ / ติด Error', data.summary.incompleteCount, ''],
      ['พร้อมส่งเคลม', data.summary.readyCount, ''],
      ['ส่งเคลมแล้ว (FDH)', data.summary.sentCount, ''],
      ['ผ่าน REP / ชดเชยแล้ว', data.summary.repPassedCount, ''],
      ['ติด C / ปฏิเสธจ่าย', data.summary.repRejectedCount, ''],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summarySheet), 'สรุปภาพรวม');

    const encRows = [
      [
        'ประเภท', 'วันที่รับบริการ', 'เวลา', 'VN', 'AN', 'HN', 'ชื่อ-สกุล',
        'สิทธิ', 'กองทุน', 'สถานะ UUC', 'รายละเอียด UUC', 'จุดบริการ/แผนก', 'ยอดค่ารักษา', 'ชำระเอง', 'ยอดเบิกได้',
        'ปิดสิทธิ์ EP', 'สถานะ FDH', 'สถานะ REP', 'ชดเชย REP', 'สถานะงานเคลม', 'ปัญหาที่ต้องแก้ไข'
      ],
      ...filteredEncounters.map((e) => [
        e.patientType, e.serviceDate, e.serviceTime, e.vn, e.an || '-', e.hn, e.patientName,
        `${e.pttype} - ${e.pttypeName}`, e.fundLabel, e.uucStatus || (e.patientType === 'IPD' ? 'IPD' : '-'), e.uucLabel || '-',
        e.departmentName, e.income, e.paidMoney, e.claimableAmount,
        e.hasCloseCode ? 'ปิดแล้ว' : 'ยังไม่ปิด', e.fdhStatus || '-', e.repStatus || '-', e.repPaidAmount,
        e.stageLabel, e.issues.join(', ') || '-'
      ]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(encRows), 'รายเคส');

    if (data.dailyTrend.length > 0) {
      const trendRows = [
        ['วันที่', 'เคสทั้งหมด', 'OPD', 'IPD', 'ยอดค่ารักษา', 'ปิดสิทธิ์แล้ว', 'พร้อมส่ง', 'ส่งแล้ว/ผ่าน REP', 'รอแก้ไข/รอปิดสิทธิ์', 'ชดเชย REP'],
        ...data.dailyTrend.map((t) => [
          t.date, t.totalCount, t.opdCount, t.ipdCount, t.totalIncome, t.closedCount,
          t.readyCount, t.sentOrPassedCount, t.incompleteCount, t.repPaidAmount
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(trendRows), 'เปรียบเทียบรายวัน');
    }

    XLSX.writeFile(wb, `DailyClaimMonitor_${data.period.startDate}_${data.period.endDate}.xlsx`);
  };

  const isSingleDay = startDate === endDate;
  const yesterdayIso = useMemo(() => shiftIsoDate(todayIso, -1), [todayIso]);
  const last7StartIso = useMemo(() => shiftIsoDate(todayIso, -6), [todayIso]);
  const thisMonthStartIso = useMemo(() => {
    const [yy, mm] = todayIso.split('-');
    return `${yy}-${mm}-01`;
  }, [todayIso]);

  return (
    <div className="dcm-page">
      {/* Header */}
      <div className="dcm-header">
        <div>
          <h2>📡 มอนิเตอร์งานเคลมรายวัน & ย้อนหลัง</h2>
          <p className="dcm-subtitle">
            ติดตามสถานะงานเคลมทั้งหมด (OPD & IPD) ตั้งแต่ลงตรวจ ปิดสิทธิ์ ความสมบูรณ์ข้อมูล ส่งเคลม FDH จนถึงผลตอบรับ REP/STM แบบเรียลไทม์และย้อนหลัง
          </p>
        </div>
        <div className="dcm-header-actions">
          <label className="dcm-autorefresh-toggle">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            <span>🔄 รีเฟรชอัตโนมัติ (1 นาที)</span>
          </label>
          <button type="button" className="dcm-btn-excel" onClick={handleExportExcel} disabled={!data || loading}>
            📊 ส่งออก Excel
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="dcm-controls-card">
        <div className="dcm-date-nav">
          <button type="button" className="dcm-step-btn" onClick={() => handleStepDay(-1)} title="วันก่อนหน้า">
            ◀ วันก่อนหน้า
          </button>
          <div className="dcm-date-inputs">
            <label>
              <span>ตั้งแต่:</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label>
              <span>ถึง:</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>
          <button
            type="button"
            className="dcm-step-btn"
            onClick={() => handleStepDay(1)}
            disabled={isSingleDay && startDate >= todayIso}
            title="วันถัดไป"
          >
            วันถัดไป ▶
          </button>

          <div className="dcm-quick-presets">
            <button
              type="button"
              className={startDate === todayIso && endDate === todayIso ? 'active' : ''}
              onClick={() => handleQuickPreset('today')}
            >
              วันนี้
            </button>
            <button
              type="button"
              className={startDate === yesterdayIso && endDate === yesterdayIso ? 'active' : ''}
              onClick={() => handleQuickPreset('yesterday')}
            >
              เมื่อวาน
            </button>
            <button
              type="button"
              className={startDate === last7StartIso && endDate === todayIso ? 'active' : ''}
              onClick={() => handleQuickPreset('last7')}
            >
              7 วันล่าสุด
            </button>
            <button
              type="button"
              className={startDate === thisMonthStartIso && endDate === todayIso ? 'active' : ''}
              onClick={() => handleQuickPreset('thisMonth')}
            >
              เดือนนี้
            </button>
          </div>
        </div>

        <div className="dcm-filters-row">
          <div className="dcm-filter-item">
            <label>ประเภทผู้ป่วย:</label>
            <select value={patientType} onChange={(e) => setPatientType(e.target.value)}>
              <option value="ALL">ทั้งหมด (OPD + IPD)</option>
              <option value="OPD">เฉพาะผู้ป่วยนอก (OPD)</option>
              <option value="IPD">เฉพาะผู้ป่วยใน (IPD)</option>
            </select>
          </div>

          <div className="dcm-filter-item">
            <label>กองทุนสิทธิ:</label>
            <select value={fund} onChange={(e) => setFund(e.target.value)}>
              <option value="ALL">ทุกกองทุนสิทธิ</option>
              <option value="UCS">บัตรทอง (UCS)</option>
              <option value="OFC">ข้าราชการ (OFC)</option>
              <option value="SSS">ประกันสังคม (SSS)</option>
              <option value="LGO">อปท. (LGO)</option>
              <option value="OTHER">ชำระเงิน / อื่นๆ</option>
            </select>
          </div>

          <button type="button" className="dcm-btn-refresh" onClick={() => void fetchOverview()} disabled={loading}>
            {loading ? '⏳ กำลังโหลด...' : '🔍 ดึงข้อมูลล่าสุด'}
          </button>

          {data && (
            <span className="dcm-last-updated">
              อัปเดตเมื่อ: {new Date(data.generatedAt).toLocaleTimeString('th-TH')}
            </span>
          )}
        </div>
      </div>

      {error && <div className="dcm-alert-error">⚠️ {error}</div>}

      {loading && !data && (
        <div className="dcm-loading-card">
          <div className="spinner" />
          <div>กำลังโหลดข้อมูลมอนิเตอร์งานเคลม...</div>
        </div>
      )}

      {/* KPI Cards */}
      {data && (
        <>
          <div className="dcm-kpi-grid">
            <div className="dcm-kpi-card kpi-total" onClick={() => { setActiveTab('encounters'); setStageFilter('ALL'); }}>
              <div className="kpi-top">
                <span className="kpi-title">ผู้รับบริการทั้งหมด</span>
                <span className="kpi-icon">👥</span>
              </div>
              <div className="kpi-num">{formatNumber(data.summary.totalCount)} <small>เคส</small></div>
              <div className="kpi-sub">
                OPD: <strong>{formatNumber(data.summary.opdCount)}</strong> | IPD: <strong>{formatNumber(data.summary.ipdCount)}</strong>
                {(data.summary.uuc1Count !== undefined || data.summary.uuc2Count !== undefined) && (
                  <>
                    <br />
                    <span style={{ color: '#166534' }}>UUC1: <strong>{formatNumber(data.summary.uuc1Count || 0)}</strong></span>
                    {' | '}
                    <span style={{ color: '#92400e' }}>UUC2: <strong>{formatNumber(data.summary.uuc2Count || 0)}</strong></span>
                  </>
                )}
              </div>
            </div>

            <div className="dcm-kpi-card kpi-close" onClick={() => { setActiveTab('encounters'); setStageFilter('pending_close'); }}>
              <div className="kpi-top">
                <span className="kpi-title">ปิดสิทธิ์ NHSO (EP)</span>
                <span className="kpi-icon">🪪</span>
              </div>
              <div className="kpi-num">{data.summary.closeRatePct.toFixed(1)}%</div>
              <div className="kpi-sub">
                ปิดแล้ว: <strong>{formatNumber(data.summary.closedCount)}</strong> | รอปิด: <strong className="text-warn">{formatNumber(data.summary.pendingCloseCount)}</strong>
              </div>
            </div>

            <div className="dcm-kpi-card kpi-error" onClick={() => { setActiveTab('encounters'); setStageFilter('needs_action'); }}>
              <div className="kpi-top">
                <span className="kpi-title">ติดปัญหา / ต้องแก้ไข</span>
                <span className="kpi-icon">⚠️</span>
              </div>
              <div className="kpi-num text-danger">
                {formatNumber(data.summary.incompleteCount + data.summary.repRejectedCount)} <small>เคส</small>
              </div>
              <div className="kpi-sub">
                ข้อมูลไม่ครบ: <strong>{data.summary.incompleteCount}</strong> | ติด C/Reject: <strong>{data.summary.repRejectedCount}</strong>
              </div>
            </div>

            <div className="dcm-kpi-card kpi-ready" onClick={() => { setActiveTab('catchup'); setCatchupFilter('ALL'); }}>
              <div className="kpi-top">
                <span className="kpi-title">ค้างส่ง / เก็บตก FDH</span>
                <span className="kpi-icon">📤</span>
              </div>
              <div className="kpi-num text-primary">{formatNumber(data.summary.unsentCount)} <small>เคส</small></div>
              <div className="kpi-sub">
                พร้อมส่ง: <strong>{formatNumber(data.summary.catchupReadyCount)}</strong> | OFC ขาด KTB: <strong className="text-warn">{formatNumber(data.summary.missingOfcApproveCount)}</strong>
              </div>
            </div>

            <div className="dcm-kpi-card kpi-sent" onClick={() => { setActiveTab('encounters'); setStageFilter('sent'); }}>
              <div className="kpi-top">
                <span className="kpi-title">ส่งเคลมแล้ว / ผ่าน REP</span>
                <span className="kpi-icon">✅</span>
              </div>
              <div className="kpi-num text-success">
                {formatNumber(data.summary.sentCount + data.summary.repPassedCount)} <small>เคส</small>
              </div>
              <div className="kpi-sub">
                ส่ง FDH: <strong>{data.summary.sentCount}</strong> | ผ่าน REP: <strong>{data.summary.repPassedCount}</strong>
              </div>
            </div>

            <div className="dcm-kpi-card kpi-money">
              <div className="kpi-top">
                <span className="kpi-title">ยอดค่ารักษา / ชดเชย REP</span>
                <span className="kpi-icon">💰</span>
              </div>
              <div className="kpi-num">{formatCurrency(data.summary.totalIncome)}</div>
              <div className="kpi-sub">
                ชดเชยแล้ว (REP): <strong className="text-success">{formatCurrency(data.summary.totalRepPaid)}</strong>
              </div>
            </div>
          </div>

          {/* Pipeline Progress Bar */}
          {data.summary.totalCount > 0 && (
            <div className="dcm-pipeline-card">
              <div className="dcm-pipeline-header">
                <strong>สัดส่วนความคืบหน้าสายพานงานเคลม ({data.period.startDate === data.period.endDate ? `วันที่ ${data.period.startDate}` : `${data.period.startDate} ถึง ${data.period.endDate}`})</strong>
                <span>คลิกที่แถบสถานะเพื่อกรองดูรายเคส</span>
              </div>
              <div className="dcm-pipeline-bar">
                {[
                  { key: 'rep_passed', label: 'ผ่าน REP', count: data.summary.repPassedCount, color: '#10b981' },
                  { key: 'sent', label: 'ส่ง FDH แล้ว', count: data.summary.sentCount, color: '#3b82f6' },
                  { key: 'ready', label: 'พร้อมส่งเคลม', count: data.summary.readyCount, color: '#06b6d4' },
                  { key: 'pending_close', label: 'รอปิดสิทธิ์', count: data.summary.pendingCloseCount, color: '#f59e0b' },
                  { key: 'incomplete', label: 'ข้อมูลไม่ครบ', count: data.summary.incompleteCount, color: '#ef4444' },
                  { key: 'rep_rejected', label: 'ติด C/Reject', count: data.summary.repRejectedCount, color: '#991b1b' },
                  { key: 'cash_or_other', label: 'ชำระเงิน/อื่นๆ', count: data.summary.cashOrOtherCount, color: '#94a3b8' },
                ].map((seg) => {
                  const pct = (seg.count / data.summary.totalCount) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={seg.key}
                      className="dcm-pipeline-seg"
                      style={{ width: `${pct}%`, backgroundColor: seg.color }}
                      title={`${seg.label}: ${seg.count} เคส (${pct.toFixed(1)}%)`}
                      onClick={() => { setActiveTab('encounters'); setStageFilter(seg.key); }}
                    >
                      {pct >= 7 ? `${seg.count}` : ''}
                    </div>
                  );
                })}
              </div>
              <div className="dcm-pipeline-legend">
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('rep_passed'); }}><i style={{ background: '#10b981' }} /> ผ่าน REP ({data.summary.repPassedCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('sent'); }}><i style={{ background: '#3b82f6' }} /> ส่ง FDH แล้ว ({data.summary.sentCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('ready'); }}><i style={{ background: '#06b6d4' }} /> พร้อมส่ง ({data.summary.readyCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('pending_close'); }}><i style={{ background: '#f59e0b' }} /> รอปิดสิทธิ์ ({data.summary.pendingCloseCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('incomplete'); }}><i style={{ background: '#ef4444' }} /> ข้อมูลไม่ครบ ({data.summary.incompleteCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('rep_rejected'); }}><i style={{ background: '#991b1b' }} /> ติด C/Reject ({data.summary.repRejectedCount})</span>
                <span onClick={() => { setActiveTab('encounters'); setStageFilter('cash_or_other'); }}><i style={{ background: '#94a3b8' }} /> ชำระเงิน/อื่นๆ ({data.summary.cashOrOtherCount})</span>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div className="dcm-tabs">
            <button
              type="button"
              className={activeTab === 'encounters' ? 'active' : ''}
              onClick={() => setActiveTab('encounters')}
            >
              📋 รายการเคสทั้งหมด ({filteredEncounters.length})
            </button>
            <button
              type="button"
              className={activeTab === 'catchup' ? 'active' : ''}
              onClick={() => setActiveTab('catchup')}
            >
              🚀 เก็บตกค้างส่ง FDH ({catchupEncounters.length})
            </button>
            <button
              type="button"
              className={activeTab === 'funds' ? 'active' : ''}
              onClick={() => setActiveTab('funds')}
            >
              🛡️ แยกตามกองทุนสิทธิ ({data.fundBreakdown.length})
            </button>
            <button
              type="button"
              className={activeTab === 'departments' ? 'active' : ''}
              onClick={() => setActiveTab('departments')}
            >
              🏥 แยกตามจุดบริการ / แผนก ({data.departmentBreakdown.length})
            </button>
            <button
              type="button"
              className={activeTab === 'history' ? 'active' : ''}
              onClick={() => setActiveTab('history')}
            >
              📅 เปรียบเทียบรายวัน ({data.dailyTrend.length} วัน)
            </button>
          </div>

          {/* Tab 1: Encounters */}
          {activeTab === 'encounters' && (
            <div className="dcm-tab-pane">
              <div className="dcm-table-controls">
                <div className="dcm-search-input">
                  <span>🔎</span>
                  <input
                    type="text"
                    placeholder="ค้นหา HN, VN, AN, ชื่อ-สกุล หรือปัญหาที่พบ..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>

                <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
                  <option value="ALL">ทุกสถานะ ({data.encounters.length})</option>
                  <option value="needs_action">⚠️ เฉพาะเคสที่ต้องจัดการ/แก้ไข ({data.summary.incompleteCount + data.summary.pendingCloseCount + data.summary.repRejectedCount})</option>
                  <option value="incomplete">❌ ข้อมูลไม่ครบ / Error ({data.summary.incompleteCount})</option>
                  <option value="pending_close">🪪 รอปิดสิทธิ์ NHSO ({data.summary.pendingCloseCount})</option>
                  <option value="ready">✅ พร้อมส่งเคลม ({data.summary.readyCount})</option>
                  <option value="sent">🚀 ส่งเคลมแล้ว FDH ({data.summary.sentCount})</option>
                  <option value="rep_passed">💚 ผ่าน REP / ชดเชยแล้ว ({data.summary.repPassedCount})</option>
                  <option value="rep_rejected">🔴 ติด C / ปฏิเสธจ่าย ({data.summary.repRejectedCount})</option>
                  <option value="cash_or_other">💵 ชำระเงิน / อื่นๆ ({data.summary.cashOrOtherCount})</option>
                </select>

                <select value={uucFilter} onChange={(e) => setUucFilter(e.target.value as 'ALL' | 'UUC1' | 'UUC2')}>
                  <option value="ALL">ทุก UUC ({data.encounters.length})</option>
                  <option value="UUC1">✅ UUC1 ขอเบิกได้ ({data.encounters.filter((e) => e.uucStatus === 'UUC1').length})</option>
                  <option value="UUC2">⚪ UUC2 ส่งข้อมูล/ไม่เบิก ({data.encounters.filter((e) => e.uucStatus === 'UUC2').length})</option>
                </select>

                <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                  <option value="ALL">ทุกจุดบริการ/แผนก</option>
                  {data.departmentBreakdown.map((d) => (
                    <option key={d.departmentCode || d.departmentName} value={d.departmentCode || d.departmentName}>
                      {d.departmentName} ({d.totalCount})
                    </option>
                  ))}
                </select>
              </div>

              <div className="dcm-table-wrap">
                <table className="dcm-table">
                  <thead>
                    <tr>
                      <th>ประเภท</th>
                      <th>วัน-เวลา</th>
                      <th>VN / AN</th>
                      <th>HN / ชื่อผู้ป่วย</th>
                      <th>สิทธิ / กองทุน</th>
                      <th>แผนก / วอร์ด</th>
                      <th className="text-right">ยอดค่ารักษา</th>
                      <th className="text-center">ปิดสิทธิ์</th>
                      <th className="text-center">สถานะเคลม</th>
                      <th>รายละเอียด / สิ่งที่ต้องแก้ไข</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEncounters.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="dcm-no-data">ไม่พบรายการที่ตรงกับเงื่อนไข</td>
                      </tr>
                    ) : (
                      filteredEncounters.slice(0, 500).map((enc) => (
                        <tr key={`${enc.patientType}-${enc.an || enc.vn}`} className={`row-stage-${enc.stage}`}>
                          <td>
                            <span className={`type-badge type-${enc.patientType.toLowerCase()}`}>
                              {enc.patientType}
                            </span>
                          </td>
                          <td className="nowrap">
                            <div>{enc.serviceDate}</div>
                            <small className="text-muted">{enc.serviceTime}</small>
                          </td>
                          <td className="nowrap">
                            <code>{enc.an || enc.vn}</code>
                            {enc.an && <div><small className="text-muted">VN: {enc.vn}</small></div>}
                          </td>
                          <td>
                            <div><strong>{enc.hn}</strong></div>
                            <div>{enc.patientName}</div>
                          </td>
                          <td>
                            <div>
                              <span className={`fund-badge fund-${enc.fundGroup.toLowerCase()}`}>{enc.fundGroup}</span>
                              {renderUucBadge(enc)}
                              {renderDialysisBadge(enc)}
                            </div>
                            <small className="text-muted">{enc.pttype} - {enc.pttypeName}</small>
                            {enc.uucLabel && enc.patientType === 'OPD' && (
                              <div style={{ fontSize: 11, color: enc.uucStatus === 'UUC1' ? '#15803d' : '#64748b', marginTop: 2 }}>
                                {enc.uucLabel}
                                {enc.uucFundNotes && enc.uucFundNotes.length > 0 && (
                                  <span> · {enc.uucFundNotes.join(', ')}</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td>{enc.departmentName}</td>
                          <td className="text-right nowrap">
                            <div><strong>{formatCurrency(enc.income)}</strong></div>
                            {enc.repPaidAmount > 0 && (
                              <small className="text-success">ชดเชย: {formatCurrency(enc.repPaidAmount)}</small>
                            )}
                          </td>
                          <td className="text-center">
                            {enc.patientType === 'IPD' || enc.fundGroup === 'SSS' || enc.fundGroup === 'OTHER' ? (
                              <span className="text-muted">-</span>
                            ) : enc.hasCloseCode ? (
                              <span className="badge-ok">✅ ปิดแล้ว</span>
                            ) : (
                              <span className="badge-warn">⏳ รอปิด</span>
                            )}
                          </td>
                          <td className="text-center">
                            <span className={`stage-pill stage-${enc.stage}`}>{enc.stageLabel}</span>
                          </td>
                          <td>
                            {enc.issues.length > 0 ? (
                              <ul className="dcm-issue-list">
                                {enc.issues.map((iss, i) => (
                                  <li key={i}>{iss}</li>
                                ))}
                              </ul>
                            ) : enc.fdhMessage ? (
                              <small className="text-muted">{enc.fdhMessage}</small>
                            ) : (
                              <span className="text-success">ครบถ้วน</span>
                            )}
                            {renderRepErrorBlock(enc)}
                            <div style={{ marginTop: 6 }}>
                              <button
                                type="button"
                                className="dcm-btn-small"
                                style={
                                  enc.issues.length > 0 || enc.stage === 'incomplete' || enc.stage === 'pending_close'
                                    ? {
                                        background: '#fff7ed',
                                        borderColor: '#fb923c',
                                        color: '#9a3412',
                                        fontWeight: 700,
                                      }
                                    : undefined
                                }
                                onClick={() => openQuickFixModal(enc)}
                              >
                                {enc.issues.length > 0 || enc.stage === 'incomplete' || enc.stage === 'pending_close'
                                  ? '🛠️ แก้ไข / เติมข้อมูล'
                                  : '✏️ แก้ไข'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                {filteredEncounters.length > 500 && (
                  <div className="dcm-limit-note">
                    แสดงสูงสุด 500 รายการแรกจากทั้งหมด {filteredEncounters.length} รายการ (สามารถใช้ช่องค้นหา หรือส่งออก Excel เพื่อดูทั้งหมดได้)
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Unsent Catch-up Queue */}
          {activeTab === 'catchup' && (
            <div className="dcm-tab-pane">
              <div className="dcm-table-controls" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div className="dcm-search-input">
                  <span>🔎</span>
                  <input
                    type="text"
                    placeholder="ค้นหา HN, VN, ชื่อ-สกุล หรือสาเหตุ..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
                <select value={catchupFilter} onChange={(e) => setCatchupFilter(e.target.value)}>
                  <option value="ALL">ทุกสาเหตุค้างส่ง ({catchupEncounters.length})</option>
                  <option value="ready_to_send">✅ พร้อมส่ง FDH ทันที ({catchupEncounters.filter((e) => e.catchupReason === 'ready_to_send').length})</option>
                  <option value="stuck_his">⏳ ค้างบันทึกจาก HIS ({catchupEncounters.filter((e) => e.catchupReason === 'stuck_his').length})</option>
                  <option value="missing_ofc_approve">🏦 OFC ขาด Approve Code KTB ({catchupEncounters.filter((e) => e.catchupReason === 'missing_ofc_approve').length})</option>
                  <option value="missing_ep_close">🪪 รอปิดสิทธิ์ NHSO EP ({catchupEncounters.filter((e) => e.catchupReason === 'missing_ep_close').length})</option>
                  <option value="missing_clinical">🩺 ข้อมูลคลินิก/ค่าใช้จ่ายไม่ครบ ({catchupEncounters.filter((e) => e.catchupReason === 'missing_clinical').length})</option>
                  <option value="fdh_rejected">🔴 FDH ปฏิเสธ/ไม่สมบูรณ์ ({catchupEncounters.filter((e) => e.catchupReason === 'fdh_rejected').length})</option>
                </select>
                <select value={uucFilter} onChange={(e) => setUucFilter(e.target.value as 'ALL' | 'UUC1' | 'UUC2')}>
                  <option value="ALL">ทุก UUC ({catchupEncounters.length})</option>
                  <option value="UUC1">✅ UUC1 ขอเบิกได้ ({catchupEncounters.filter((e) => e.uucStatus === 'UUC1').length})</option>
                  <option value="UUC2">⚪ UUC2 ส่งข้อมูล/ไม่เบิก ({catchupEncounters.filter((e) => e.uucStatus === 'UUC2').length})</option>
                </select>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: `1px solid ${excludeDialysis ? '#ef4444' : '#cbd5e1'}`,
                    background: excludeDialysis ? '#fef2f2' : '#f8fafc',
                    color: excludeDialysis ? '#991b1b' : '#334155',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={excludeDialysis}
                    onChange={(e) => handleToggleExcludeDialysis(e.target.checked)}
                  />
                  🚫 ไม่รวมกลุ่มล้างไต ({dialysisCatchupCount})
                </label>
                {sendableCatchupVns.length > 0 && (
                  <button
                    type="button"
                    className="dcm-btn-refresh"
                    onClick={toggleSelectAllSendableCatchup}
                  >
                    {sendableCatchupVns.every((vn) => visibleSelectedCatchupVns.includes(vn))
                      ? `ยกเลิกเลือกทั้งหมด (${sendableCatchupVns.length})`
                      : `☑️ เลือกเคสพร้อมส่งทั้งหมด (${sendableCatchupVns.length})`}
                  </button>
                )}
                <button
                  type="button"
                  className="dcm-btn-excel"
                  disabled={submittingCatchup || visibleSelectedCatchupVns.length === 0}
                  onClick={() => void handleSubmitCatchupVns()}
                >
                  {submittingCatchup
                    ? (catchupProgress || '⏳ กำลังส่ง FDH...')
                    : `🚀 ส่ง FDH เก็บตกที่เลือก (${visibleSelectedCatchupVns.length})`}
                </button>
              </div>

              {catchupProgress && (
                <div
                  style={{
                    background: '#eff6ff',
                    border: '1px solid #93c5fd',
                    color: '#1e40af',
                    borderRadius: 8,
                    padding: '10px 14px',
                    marginBottom: 12,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {catchupProgress}
                </div>
              )}

              {catchupResult && (
                <div className={catchupResult.kind === 'error' ? 'dcm-alert-error' : 'alert alert-success'} style={{ marginBottom: 12 }}>
                  {catchupResult.text}
                </div>
              )}

              <div className="dcm-table-wrap">
                <table className="dcm-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40, textAlign: 'center' }}>เลือก</th>
                      <th>ประเภท</th>
                      <th>วัน-เวลา</th>
                      <th>VN / AN</th>
                      <th>HN / ชื่อผู้ป่วย</th>
                      <th>สิทธิ / กองทุน</th>
                      <th className="text-right">ยอดค่ารักษา</th>
                      <th className="text-center">สถานะ FDH เดิม</th>
                      <th>สาเหตุค้างส่ง / แนวทางแก้ไข</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCatchupEncounters.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="dcm-no-data">✅ ไม่พบรายการค้างส่ง FDH ในช่วงวันที่นี้</td>
                      </tr>
                    ) : (
                      filteredCatchupEncounters.slice(0, 500).map((enc) => {
                        const canSubmitOpd =
                          enc.patientType === 'OPD' &&
                          (enc.catchupReason === 'ready_to_send' || enc.catchupReason === 'stuck_his');
                        const reasonLabel =
                          enc.catchupReason === 'ready_to_send' ? '✅ พร้อมส่ง API ทันที'
                          : enc.catchupReason === 'stuck_his' ? '⏳ ค้างบันทึกจาก HIS'
                          : enc.catchupReason === 'missing_ofc_approve' ? '🏦 OFC ขาด Approve Code KTB'
                          : enc.catchupReason === 'missing_ep_close' ? '🪪 รอปิดสิทธิ์ NHSO (EP)'
                          : enc.catchupReason === 'fdh_rejected' ? '🔴 FDH ปฏิเสธ/ไม่สมบูรณ์'
                          : '🩺 ข้อมูลคลินิกไม่ครบ';
                        return (
                          <tr key={`catchup-${enc.patientType}-${enc.an || enc.vn}`} className={`row-stage-${enc.stage}`}>
                            <td className="text-center">
                              {canSubmitOpd ? (
                                <input
                                  type="checkbox"
                                  checked={visibleSelectedCatchupVns.includes(enc.vn)}
                                  onChange={() => toggleCatchupVn(enc.vn)}
                                  aria-label={`เลือกส่งเก็บตก VN ${enc.vn}`}
                                />
                              ) : (
                                <span className="text-muted">-</span>
                              )}
                            </td>
                            <td>
                              <span className={`type-badge type-${enc.patientType.toLowerCase()}`}>{enc.patientType}</span>
                            </td>
                            <td className="nowrap">
                              <div>{enc.serviceDate}</div>
                              <small className="text-muted">{enc.serviceTime}</small>
                            </td>
                            <td className="nowrap">
                              <code>{enc.an || enc.vn}</code>
                              {enc.an && <div><small className="text-muted">VN: {enc.vn}</small></div>}
                            </td>
                            <td>
                              <div><strong>{enc.hn}</strong></div>
                              <div>{enc.patientName}</div>
                            </td>
                            <td>
                              <div>
                                <span className={`fund-badge fund-${enc.fundGroup.toLowerCase()}`}>{enc.fundGroup}</span>
                                {renderUucBadge(enc)}
                                {renderDialysisBadge(enc)}
                              </div>
                              <small className="text-muted">{enc.pttype} - {enc.pttypeName}</small>
                              {enc.uucLabel && enc.patientType === 'OPD' && (
                                <div style={{ fontSize: 11, color: enc.uucStatus === 'UUC1' ? '#15803d' : '#64748b', marginTop: 2 }}>
                                  {enc.uucLabel}
                                  {enc.uucFundNotes && enc.uucFundNotes.length > 0 && (
                                    <span> · {enc.uucFundNotes.join(', ')}</span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="text-right nowrap">
                              <strong>{formatCurrency(enc.income)}</strong>
                            </td>
                            <td className="text-center">
                              <small className="text-muted">{enc.fdhMessage || enc.fdhStatus || 'ยังไม่พบใน FDH'}</small>
                            </td>
                            <td>
                              <div><strong>{reasonLabel}</strong></div>
                              {enc.issues.length > 0 && (
                                <ul className="dcm-issue-list">
                                  {enc.issues.map((iss, i) => (
                                    <li key={i}>{iss}</li>
                                  ))}
                                </ul>
                              )}
                              {renderRepErrorBlock(enc)}
                              <div style={{ marginTop: 6 }}>
                                <button
                                  type="button"
                                  className="dcm-btn-small"
                                  style={
                                    enc.issues.length > 0 || enc.stage === 'incomplete' || enc.stage === 'pending_close'
                                      ? {
                                          background: '#fff7ed',
                                          borderColor: '#fb923c',
                                          color: '#9a3412',
                                          fontWeight: 700,
                                        }
                                      : undefined
                                  }
                                  onClick={() => openQuickFixModal(enc)}
                                >
                                  {enc.issues.length > 0 || enc.stage === 'incomplete' || enc.stage === 'pending_close'
                                    ? '🛠️ แก้ไข / เติมข้อมูล'
                                    : '✏️ แก้ไข'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Fund Breakdown */}
          {activeTab === 'funds' && (
            <div className="dcm-tab-pane">
              <div className="dcm-table-wrap">
                <table className="dcm-table">
                  <thead>
                    <tr>
                      <th>กองทุนสิทธิ</th>
                      <th className="text-right">เคสทั้งหมด</th>
                      <th className="text-right">ยอดค่ารักษา</th>
                      <th className="text-right">ข้อมูลไม่ครบ</th>
                      <th className="text-right">รอปิดสิทธิ์</th>
                      <th className="text-right">พร้อมส่ง</th>
                      <th className="text-right">ส่ง FDH แล้ว</th>
                      <th className="text-right">ผ่าน REP</th>
                      <th className="text-right">ติด C/Reject</th>
                      <th className="text-right">ยอดชดเชย REP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.fundBreakdown.map((f) => (
                      <tr key={f.fundGroup}>
                        <td>
                          <span className={`fund-badge fund-${f.fundGroup.toLowerCase()}`}>{f.fundGroup}</span>{' '}
                          <strong>{f.fundLabel}</strong>
                        </td>
                        <td className="text-right font-bold">{formatNumber(f.totalCount)}</td>
                        <td className="text-right">{formatCurrency(f.totalIncome)}</td>
                        <td className="text-right text-danger">{formatNumber(f.incompleteCount)}</td>
                        <td className="text-right text-warn">{formatNumber(f.pendingCloseCount)}</td>
                        <td className="text-right text-primary">{formatNumber(f.readyCount)}</td>
                        <td className="text-right">{formatNumber(f.sentCount)}</td>
                        <td className="text-right text-success font-bold">{formatNumber(f.repPassedCount)}</td>
                        <td className="text-right text-danger font-bold">{formatNumber(f.repRejectedCount)}</td>
                        <td className="text-right text-success font-bold">{formatCurrency(f.repPaidAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Department Breakdown */}
          {activeTab === 'departments' && (
            <div className="dcm-tab-pane">
              <div className="dcm-table-wrap">
                <table className="dcm-table">
                  <thead>
                    <tr>
                      <th>จุดบริการ / แผนก / วอร์ด</th>
                      <th className="text-right">เคสทั้งหมด</th>
                      <th className="text-right">ยอดค่ารักษา</th>
                      <th className="text-right">ข้อมูลไม่ครบ</th>
                      <th className="text-right">รอปิดสิทธิ์</th>
                      <th className="text-right">พร้อมส่งเคลม</th>
                      <th className="text-right">ส่งแล้ว / ผ่าน REP</th>
                      <th className="text-center">ตรวจสอบรายเคส</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.departmentBreakdown.map((d) => (
                      <tr key={d.departmentCode || d.departmentName}>
                        <td><strong>{d.departmentName}</strong></td>
                        <td className="text-right font-bold">{formatNumber(d.totalCount)}</td>
                        <td className="text-right">{formatCurrency(d.totalIncome)}</td>
                        <td className="text-right text-danger font-bold">{formatNumber(d.incompleteCount)}</td>
                        <td className="text-right text-warn font-bold">{formatNumber(d.pendingCloseCount)}</td>
                        <td className="text-right text-primary">{formatNumber(d.readyCount)}</td>
                        <td className="text-right text-success">{formatNumber(d.sentOrPassedCount)}</td>
                        <td className="text-center">
                          <button
                            type="button"
                            className="dcm-btn-small"
                            onClick={() => {
                              setDeptFilter(d.departmentCode || d.departmentName);
                              setStageFilter('ALL');
                              setActiveTab('encounters');
                            }}
                          >
                            ดูรายเคส ➔
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 4: Daily History Trend */}
          {activeTab === 'history' && (
            <div className="dcm-tab-pane">
              <div className="dcm-table-wrap">
                <table className="dcm-table">
                  <thead>
                    <tr>
                      <th>วันที่รับบริการ</th>
                      <th className="text-right">เคสทั้งหมด</th>
                      <th className="text-right">OPD</th>
                      <th className="text-right">IPD</th>
                      <th className="text-right">ยอดค่ารักษา</th>
                      <th className="text-right">ปิดสิทธิ์แล้ว</th>
                      <th className="text-right">พร้อมส่ง</th>
                      <th className="text-right">ส่งแล้ว / ผ่าน REP</th>
                      <th className="text-right">ค้างแก้/รอปิด</th>
                      <th className="text-right">ยอดชดเชย REP</th>
                      <th className="text-center">เจาะดูวันนี้</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.dailyTrend.map((row) => (
                      <tr key={row.date}>
                        <td><strong>{row.date}</strong></td>
                        <td className="text-right font-bold">{formatNumber(row.totalCount)}</td>
                        <td className="text-right">{formatNumber(row.opdCount)}</td>
                        <td className="text-right">{formatNumber(row.ipdCount)}</td>
                        <td className="text-right">{formatCurrency(row.totalIncome)}</td>
                        <td className="text-right">{formatNumber(row.closedCount)}</td>
                        <td className="text-right text-primary">{formatNumber(row.readyCount)}</td>
                        <td className="text-right text-success font-bold">{formatNumber(row.sentOrPassedCount)}</td>
                        <td className="text-right text-danger">{formatNumber(row.incompleteCount)}</td>
                        <td className="text-right text-success font-bold">{formatCurrency(row.repPaidAmount)}</td>
                        <td className="text-center">
                          <button
                            type="button"
                            className="dcm-btn-small"
                            onClick={() => {
                              setStartDate(row.date);
                              setEndDate(row.date);
                              setActiveTab('encounters');
                            }}
                          >
                            เปิดดูวันนี้ ➔
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Quick-Fix & Fill Missing Claim Data Modal */}
      {fixTarget && (
        <div
          onClick={() => !fixSaving && !fixClosingEp && setFixTarget(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: 14,
              width: 'min(760px, 96vw)',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)',
            }}
          >
            <div
              style={{
                padding: '14px 18px',
                background: '#f8fafc',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16, color: '#0f172a' }}>
                  🛠️ แก้ไข / เติมข้อมูลให้ครบตามเงื่อนไขการเบิก
                </h3>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 3 }}>
                  <span className={`type-badge type-${fixTarget.patientType.toLowerCase()}`}>{fixTarget.patientType}</span>{' '}
                  <strong>{fixTarget.an ? `AN ${fixTarget.an}` : `VN ${fixTarget.vn}`}</strong> · HN{' '}
                  <strong>{fixTarget.hn}</strong> · {fixTarget.patientName} ·{' '}
                  <span className={`fund-badge fund-${fixTarget.fundGroup.toLowerCase()}`}>{fixTarget.fundGroup}</span>
                  {renderUucBadge(fixTarget)}
                </div>
              </div>
              <button
                type="button"
                className="dcm-btn-small"
                disabled={fixSaving || fixClosingEp}
                onClick={() => setFixTarget(null)}
              >
                ✕ ปิด
              </button>
            </div>

            <div style={{ padding: '16px 18px', overflowY: 'auto', flex: 1 }}>
              {(fixTarget.issues.length > 0 || fixTarget.repErrorCode || fixTarget.repErrorDescription) && (
                <div
                  style={{
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    borderRadius: 10,
                    padding: '10px 14px',
                    marginBottom: 14,
                    fontSize: 12.5,
                    color: '#991b1b',
                  }}
                >
                  <strong>⚠️ ประเด็นที่ยังไม่สมบูรณ์ / สาเหตุที่ไม่ผ่าน:</strong>
                  {fixTarget.issues.length > 0 && (
                    <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                      {fixTarget.issues.map((iss, idx) => (
                        <li key={idx}>{iss}</li>
                      ))}
                    </ul>
                  )}
                  {renderRepErrorBlock(fixTarget)}
                </div>
              )}

              {fixFeedback && (
                <div
                  style={{
                    background: fixFeedback.kind === 'error' ? '#fef2f2' : '#f0fdf4',
                    border: `1px solid ${fixFeedback.kind === 'error' ? '#fecaca' : '#bbf7d0'}`,
                    color: fixFeedback.kind === 'error' ? '#991b1b' : '#166534',
                    borderRadius: 10,
                    padding: '10px 14px',
                    marginBottom: 14,
                    fontSize: 13,
                  }}
                >
                  {fixFeedback.text}
                </div>
              )}

              {fixLoading ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>
                  ⏳ กำลังตรวจสอบข้อมูลใน HOSxP...
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {fixTarget.patientType === 'OPD' &&
                    (fixTarget.catchupReason === 'stuck_his' || fixTarget.catchupReason === 'ready_to_send') && (
                      <div
                        style={{
                          background: '#f0fdf4',
                          border: '1px solid #86efac',
                          borderRadius: 10,
                          padding: '12px 14px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ fontSize: 12.5, color: '#166534' }}>
                          <strong>✅ ข้อมูลครบถ้วนพร้อมส่งแล้ว (ไม่ต้องกรอกเพิ่ม)</strong>
                          <div>สามารถกดยิงส่งข้อมูล VN {fixTarget.vn} เข้าสู่ระบบ FDH ซ้ำได้ทันที</div>
                        </div>
                        <button
                          type="button"
                          className="dcm-btn-excel"
                          disabled={fixSubmittingFdh || fixSaving || fixClosingEp}
                          onClick={() => void handleSubmitSingleToFdh()}
                        >
                          {fixSubmittingFdh ? '⏳ กำลังส่ง FDH...' : '🚀 ส่งเข้า FDH ทันที'}
                        </button>
                      </div>
                    )}

                  {fixContext && fixContext.autoFixOpportunities.some((op) => !op.autoFixable) && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '12px 14px', fontSize: 12, color: '#78350f' }}>
                      <strong style={{ fontSize: 13 }}>คำแนะนำ (ระบบไม่บันทึกให้)</strong>
                      <ul style={{ margin: '8px 0 0 18px', padding: 0 }}>
                        {fixContext.autoFixOpportunities.filter((op) => !op.autoFixable).map((op) => (
                          <li key={op.title}><strong>{op.title}</strong> {op.detail}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {fixContext && fixContext.autoFixOpportunities.some((op) => op.autoFixable) && (
                    <div
                      style={{
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        borderRadius: 10,
                        padding: '12px 14px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <strong style={{ color: '#1e40af', fontSize: 13 }}>
                          ⚡ พบรายการที่ระบบแก้ไขอัตโนมัติได้ ({fixContext.autoFixOpportunities.filter((op) => op.autoFixable).length} รายการ)
                        </strong>
                        <button
                          type="button"
                          className="dcm-btn-refresh"
                          disabled={fixSaving || fixClosingEp}
                          onClick={() => void handleRunAutoFix()}
                        >
                          {fixSaving ? '⏳ กำลังแก้ไข...' : '⚡ แก้ไขอัตโนมัติทันที'}
                        </button>
                      </div>
                      <ul style={{ margin: '8px 0 0 18px', padding: 0, fontSize: 12, color: '#1e3a8a' }}>
                        {fixContext.autoFixOpportunities.filter((op) => op.autoFixable).map((op, i) => (
                          <li key={i}>
                            <strong>{op.title}:</strong> {op.detail}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {fixTarget.patientType === 'OPD' &&
                    (fixTarget.fundGroup === 'UCS' || fixTarget.fundGroup === 'LGO') &&
                    !(fixContext?.hasCloseCode ?? fixTarget.hasCloseCode) && (
                      <div
                        style={{
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          borderRadius: 10,
                          padding: '12px 14px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <div style={{ fontSize: 12.5, color: '#92400e' }}>
                            <strong>🪪 ยังไม่มีรหัสปิดสิทธิ์ NHSO (EP)</strong>
                            <div>สามารถกดยิงปิดสิทธิ์ NHSO อัตโนมัติ หรือกรอกรหัส EP ด้านล่าง</div>
                          </div>
                          <button
                            type="button"
                            className="dcm-btn-excel"
                            disabled={fixClosingEp || fixSaving}
                            onClick={() => void handleClosePrivilegeNow()}
                          >
                            {fixClosingEp ? '⏳ กำลังปิดสิทธิ์...' : '🪪 ยิงปิดสิทธิ์ NHSO (EP) อัตโนมัติ'}
                          </button>
                        </div>
                        <div style={{ marginTop: 10 }}>
                          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#78350f', marginBottom: 4 }}>
                            หรือระบุรหัสปิดสิทธิ์ (EP...) ด้วยตนเอง
                          </label>
                          <input
                            type="text"
                            value={fixCloseCode}
                            onChange={(e) => setFixCloseCode(e.target.value)}
                            placeholder="เช่น EP261211000123"
                            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #fcd34d', fontSize: 13 }}
                          />
                        </div>
                      </div>
                    )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                        เลขบัตรประชาชน 13 หลัก (CID)
                        {!/^\d{13}$/.test(fixCid.trim()) && (
                          <span style={{ color: '#dc2626', marginLeft: 6 }}>(ขาด/ไม่ครบ 13 หลัก)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        maxLength={13}
                        value={fixCid}
                        onChange={(e) => setFixCid(e.target.value)}
                        placeholder="กรอกเลขบัตรประชาชน 13 หลัก"
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: `1px solid ${!/^\d{13}$/.test(fixCid.trim()) ? '#f87171' : '#cbd5e1'}`,
                          fontSize: 13,
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                        รหัสวินิจฉัยหลัก (Primary ICD-10 / PDX)
                        {fixTarget.mainDiagCount === 0 && (
                          <span style={{ color: '#dc2626', marginLeft: 6 }}>(ขาดโรคหลัก)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={fixPrimaryDiag}
                        onChange={(e) => setFixPrimaryDiag(e.target.value.toUpperCase())}
                        placeholder="เช่น J00, E11.9, Z515"
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: `1px solid ${fixTarget.mainDiagCount === 0 && !fixPrimaryDiag.trim() ? '#f87171' : '#cbd5e1'}`,
                          fontSize: 13,
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                        Approve Code KTB / Authen Code
                        {fixTarget.fundGroup === 'OFC' && fixTarget.patientType === 'OPD' && !fixAuthCode.trim() && (
                          <span style={{ color: '#dc2626', marginLeft: 6 }}>(OFC ขาด Approve Code)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={fixAuthCode}
                        onChange={(e) => setFixAuthCode(e.target.value)}
                        placeholder="กรอกรหัส Approve / Authen Code"
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: `1px solid ${fixTarget.fundGroup === 'OFC' && fixTarget.patientType === 'OPD' && !fixAuthCode.trim() ? '#f87171' : '#cbd5e1'}`,
                          fontSize: 13,
                        }}
                      />
                      {fixContext && fixContext.suggestedAuthCodes.length > 0 && (
                        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {fixContext.suggestedAuthCodes.map((ac) => (
                            <button
                              type="button"
                              key={ac.code}
                              onClick={() => {
                                if (ac.isEp) {
                                  setFixCloseCode(ac.code);
                                } else {
                                  setFixAuthCode(ac.code);
                                }
                              }}
                              style={{
                                fontSize: 11.5,
                                padding: '3px 8px',
                                borderRadius: 999,
                                border: '1px solid #93c5fd',
                                background: '#eff6ff',
                                color: '#1e40af',
                                cursor: 'pointer',
                              }}
                            >
                              ✨ ใช้ {ac.code} ({ac.source})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Smart ICD-10 Search & Auto-Suggestions */}
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: '10px 12px',
                    }}
                  >
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                      ✨ เลือกหรือค้นหารหัสวินิจฉัยหลักอัตโนมัติ (คลิกเพื่อเติมในช่อง ICD-10 ด้านบน)
                    </label>
                    <input
                      type="text"
                      value={icdSearchQuery}
                      onChange={(e) => setIcdSearchQuery(e.target.value)}
                      placeholder="🔍 ค้นหาชื่อโรคไทย/อังกฤษ หรือรหัส ICD-10 (อย่างน้อย 2 ตัวอักษร เช่น ความดัน, ไข้, E11)..."
                      style={{
                        width: '100%',
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: '1px solid #cbd5e1',
                        fontSize: 12.5,
                        background: '#ffffff',
                      }}
                    />
                    {icdSearchLoading && (
                      <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 6 }}>⏳ กำลังค้นหารหัสโรค...</div>
                    )}
                    {icdSearchResults.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                        {icdSearchResults.map((item) => (
                          <button
                            type="button"
                            key={item.code}
                            onClick={() => setFixPrimaryDiag(item.code)}
                            style={{
                              fontSize: 11.5,
                              padding: '4px 9px',
                              borderRadius: 999,
                              border: '1px solid #93c5fd',
                              background: '#eff6ff',
                              color: '#1e40af',
                              cursor: 'pointer',
                              textAlign: 'left',
                            }}
                          >
                            <strong>{item.code}</strong>
                            {item.name ? ` · ${item.name}` : ''}
                          </button>
                        ))}
                      </div>
                    )}
                    {fixContext && fixContext.suggestedPrimaryDiags.length > 0 && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 4 }}>
                          รหัสที่แนะนำจาก Visit / ประวัติผู้ป่วย / แผนกนี้:
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {fixContext.suggestedPrimaryDiags.map((sd) => (
                            <button
                              type="button"
                              key={sd.code}
                              onClick={() => setFixPrimaryDiag(sd.code)}
                              style={{
                                fontSize: 11.5,
                                padding: '4px 9px',
                                borderRadius: 999,
                                border: '1px solid #86efac',
                                background: '#f0fdf4',
                                color: '#166534',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              ✨ [{sd.source}] <strong>{sd.code}</strong>
                              {sd.name ? ` · ${sd.name}` : ''}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {fixContext && fixContext.diagnoses.length > 0 && (
                    <div style={{ fontSize: 12, color: '#475569' }}>
                      <strong>รหัสโรคที่ลงไว้ใน Visit:</strong>{' '}
                      {fixContext.diagnoses.map((d, idx) => (
                        <span
                          key={`${d.icd10}-${idx}`}
                          style={{
                            display: 'inline-block',
                            margin: '3px 4px 0 0',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: d.diagtype === '1' ? '#dbeafe' : '#f1f5f9',
                            color: d.diagtype === '1' ? '#1e40af' : '#334155',
                            fontWeight: d.diagtype === '1' ? 700 : 500,
                          }}
                        >
                          {d.diagtype === '1' ? 'PDX ' : `Dx${d.diagtype} `}
                          {d.icd10}
                          {d.name ? ` (${d.name})` : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  {fixContext && fixContext.missingDrugs.length > 0 && (
                    <div
                      style={{
                        background: '#fff7ed',
                        border: '1px solid #fed7aa',
                        borderRadius: 10,
                        padding: '12px 14px',
                      }}
                    >
                      <strong style={{ fontSize: 12.5, color: '#9a3412' }}>
                        💊 ยาที่ขาดรหัส 24 หลัก (DID) — เสี่ยงติด C-565 ({fixContext.missingDrugs.length} รายการ)
                      </strong>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                        {fixContext.missingDrugs.map((drug) => (
                          <div key={drug.icode} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div
                              style={{ display: 'grid', gridTemplateColumns: '1fr 240px', gap: 10, alignItems: 'center' }}
                            >
                              <div style={{ fontSize: 12.5, color: '#334155' }}>
                                <code>{drug.icode}</code> — {drug.name}
                              </div>
                              <input
                                type="text"
                                maxLength={24}
                                value={fixDrugDids[drug.icode] || ''}
                                onChange={(e) =>
                                  setFixDrugDids((prev) => ({ ...prev, [drug.icode]: e.target.value }))
                                }
                                placeholder="รหัสยา 24 หลัก (DID)"
                                style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #fdba74', fontSize: 12.5 }}
                              />
                            </div>
                            {drug.suggestedDids && drug.suggestedDids.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {drug.suggestedDids.map((sd) => (
                                  <button
                                    type="button"
                                    key={sd.did}
                                    onClick={() =>
                                      setFixDrugDids((prev) => ({ ...prev, [drug.icode]: sd.did }))
                                    }
                                    style={{
                                      fontSize: 11.5,
                                      padding: '3px 8px',
                                      borderRadius: 999,
                                      border: '1px solid #fdba74',
                                      background: '#ffedd5',
                                      color: '#9a3412',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    ✨ ใช้ DID: <code>{sd.did}</code> ({sd.matchedName})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div
              style={{
                padding: '12px 18px',
                background: '#f8fafc',
                borderTop: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
              }}
            >
              <button
                type="button"
                className="dcm-btn-small"
                disabled={fixSaving || fixClosingEp}
                onClick={() => setFixTarget(null)}
              >
                ปิด
              </button>
              <button
                type="button"
                className="dcm-btn-refresh"
                disabled={fixLoading || fixSaving || fixClosingEp}
                onClick={() => void handleSaveQuickFix()}
              >
                {fixSaving ? '⏳ กำลังบันทึก...' : '💾 บันทึกการแก้ไข'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DailyClaimMonitorPage;
