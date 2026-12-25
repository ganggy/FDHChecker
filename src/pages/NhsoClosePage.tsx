import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatLocalDateDaysAgo, formatLocalDateInput } from '../utils/dateUtils';

interface NhsoCloseSettings {
  environment?: 'prd' | 'uat';
  token?: string;
  apiBaseUrl?: string;
  sourceId?: string;
  claimServiceCode?: string;
  recorderPid?: string;
  maxDays?: number;
  autoCloseEnabled?: boolean;
  autoCloseDelayMinutes?: number;
  autoCloseIntervalMinutes?: number;
  autoCloseScope?: 'all' | 'dressing_injection_only';
}

interface NhsoAutoCloseStatusState {
  enabled: boolean;
  delayMinutes: number;
  intervalMinutes: number;
  isRunning: boolean;
  scope?: 'all' | 'dressing_injection_only';
  isSchedulerActive: boolean;
  lastRunAt: string | null;
  lastSummary: {
    total: number;
    submitted: number;
    skipped: number;
    errors: number;
    timestamp: string;
    triggeredBy: string;
  } | null;
  lastError: string | null;
  todayCount: number;
}

interface CloseCandidateRow {
  vn: string;
  hn?: string;
  an?: string;
  cid?: string;
  patient_name?: string;
  maininscl?: string;
  pttypename?: string;
  vst_datetime?: string;
  service_date?: string;
  service_time?: string;
  income?: number;
  uc_money?: number;
  rcpt_money?: number;
  authencode_web?: string;
  close_code?: string;
  authencode_endpoint?: string;
  close_status?: string;
  visit_outcome?: string;
  source_id?: string;
  invno?: string;
  can_close?: number;
}

interface CloseHistoryRow {
  nhso_confirm_privilege_id: number;
  vn: string;
  nhso_seq?: string;
  nhso_authen_code?: string;
  nhso_status?: string;
  nhso_total_amount?: number;
  nhso_privilege_amount?: number;
  nhso_cash_amount?: number;
  sourceID?: string;
  confirm_staff?: string;
  nhso_requst_datetime?: string;
  nhso_response_datetime?: string;
  nhso_reponse_json?: string;
  nhso_cancel_response?: string;
}

type CloseStatusDetailSource = {
  nhso_reponse_json?: string;
  nhso_cancel_response?: string;
};

interface TokenTestResult {
  requestUrl?: string;
  responseStatus?: number;
  seq?: string;
  authenCode?: string;
  errorMessage?: string;
  tokenLooksInvalid?: boolean;
}

const defaultSettings: NhsoCloseSettings = {
  environment: 'prd',
  token: '',
  apiBaseUrl: 'https://nhsoapi.nhso.go.th/nhsoendpoint',
  sourceId: 'KSPAPI',
  claimServiceCode: 'PG0060001',
  recorderPid: '',
  maxDays: 4,
  autoCloseEnabled: false,
  autoCloseDelayMinutes: 20,
  autoCloseIntervalMinutes: 3,
  autoCloseScope: 'all',
};

const bangkokDateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const splitDateTime = (value?: string) => {
  const source = String(value || '').trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(source)) {
    const parsed = new Date(source);
    if (!Number.isNaN(parsed.getTime())) {
      const parts = Object.fromEntries(
        bangkokDateTimeFormatter
          .formatToParts(parsed)
          .filter((part) => part.type !== 'literal')
          .map((part) => [part.type, part.value]),
      );
      return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        time: `${parts.hour}:${parts.minute}:${parts.second}`,
      };
    }
  }

  const raw = source.replace('T', ' ');
  if (!raw) return { date: '-', time: '' };
  const [date, time] = raw.split(' ');
  return { date: date || '-', time: time ? time.slice(0, 8) : '' };
};

export const NhsoClosePage: React.FC = () => {
  const [settings, setSettings] = useState<NhsoCloseSettings>(defaultSettings);
  const [startDate, setStartDate] = useState(formatLocalDateDaysAgo(1));
  const [endDate, setEndDate] = useState(formatLocalDateInput());
  const [closeStatus, setCloseStatus] = useState<'all' | 'pending' | 'ok' | 'cancel' | 'error'>('pending');
  const [mainInscl, setMainInscl] = useState('all');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  const [rows, setRows] = useState<CloseCandidateRow[]>([]);
  const [history, setHistory] = useState<CloseHistoryRow[]>([]);
  const [selectedVns, setSelectedVns] = useState<string[]>([]);
  const [testingToken, setTestingToken] = useState(false);
  const [tokenTestResult, setTokenTestResult] = useState<TokenTestResult | null>(null);
  const [autoSyncStatus, setAutoSyncStatus] = useState<'checking' | 'success' | 'warning'>('checking');
  const [autoSyncMessage, setAutoSyncMessage] = useState('กำลังเตรียมตรวจสอบสถานะปิดสิทธิ UCS/LGO/WEL...');
  const [autoSyncSummary, setAutoSyncSummary] = useState<Record<string, number> | null>(null);
  const [autoCloseStatus, setAutoCloseStatus] = useState<NhsoAutoCloseStatusState | null>(null);
  const [runningAutoCycle, setRunningAutoCycle] = useState(false);
  const initialLoadStarted = useRef(false);
  const filtersReady = useRef(false);
  const parseHistoryDetail = (row: CloseStatusDetailSource) => {
    const candidates = [row.nhso_reponse_json, row.nhso_cancel_response];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        const message = String(parsed.message || parsed.Message || parsed.error || parsed.Error || parsed.dataError || '').trim();
        if (message) return message;
        const errors = parsed.errors;
        if (Array.isArray(errors) && errors.length > 0) {
          const first = errors[0] as Record<string, unknown> | undefined;
          const nested = first ? String(first.message || first.code || '').trim() : '';
          if (nested) return nested;
        }
      } catch {
        const plain = String(candidate).trim();
        if (plain) return plain;
      }
    }
    return '';
  };

  const loadAutoCloseStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/nhso/close/auto-status');
      const json = await res.json();
      if (json?.success) {
        setAutoCloseStatus(json.data);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadSettingsAndHistory = async () => {
    const [settingsRes, historyRes] = await Promise.all([
      fetch('/api/config/nhso-close-settings'),
      fetch('/api/nhso/close/history?limit=100'),
    ]);
    const settingsJson = await settingsRes.json();
    const historyJson = await historyRes.json();

    if (settingsJson?.success) {
      setSettings({ ...defaultSettings, ...(settingsJson.data || {}) });
    }
    if (historyJson?.success) {
      setHistory(historyJson.data || []);
    }
    await loadAutoCloseStatus();
  };

  const loadCandidates = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({
        startDate,
        endDate,
        closeStatus,
        mainInscl,
        search,
        limit: '400',
      });
      const response = await fetch(`/api/nhso/close/candidates?${params.toString()}`);
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'โหลดรายการปิดสิทธิไม่สำเร็จ');
      const nextRows = json.data || [];
      setRows(nextRows);
      setSelectedVns(nextRows.filter((row: CloseCandidateRow) => Number(row.can_close || 0) === 1).map((row: CloseCandidateRow) => row.vn));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดรายการปิดสิทธิไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [closeStatus, endDate, mainInscl, search, startDate]);

  useEffect(() => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;

    const initializePage = async () => {
      let syncWarning = '';
      try {
        setAutoSyncStatus('checking');
        setAutoSyncMessage('กำลังโหลดค่าการเชื่อมต่อและประวัติปิดสิทธิ...');
        await loadSettingsAndHistory();

        setAutoSyncMessage('กำลังเช็ค NHSO และอัปเดต Authen Code/สถานะปิดสิทธิของ UCS, LGO และ WEL...');
        const response = await fetch('/api/nhso/authen/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startDate, endDate, mode: 'close-status', fundCodes: ['UCS', 'LGO', 'WEL'] }),
        });
        const json = await response.json();
        if (!response.ok || !json.success) throw new Error(json.error || 'ตรวจสอบสถานะ Authen ไม่สำเร็จ');
        setAutoSyncSummary(json.summary || null);
      } catch (err) {
        syncWarning = err instanceof Error ? err.message : 'ตรวจสอบสถานะ Authen ไม่สำเร็จ';
      } finally {
        setAutoSyncMessage('กำลังโหลดรายการปิดสิทธิ UCS/LGO/WEL ล่าสุด...');
        await loadCandidates();
        filtersReady.current = true;
        if (syncWarning) {
          setAutoSyncStatus('warning');
          setAutoSyncMessage(`โหลดรายการแล้ว แต่ Auto Sync ไม่สำเร็จ: ${syncWarning}`);
        } else {
          setAutoSyncStatus('success');
          setAutoSyncMessage('ตรวจสอบและอัปเดต Authen Code/สถานะปิดสิทธิ UCS/LGO/WEL เรียบร้อยแล้ว');
        }
      }
    };

    void initializePage();
  }, [endDate, loadCandidates, startDate]);

  useEffect(() => {
    const interval = setInterval(() => {
      void loadAutoCloseStatus();
    }, 10000);
    return () => clearInterval(interval);
  }, [loadAutoCloseStatus]);

  useEffect(() => {
    if (!filtersReady.current) return;
    void loadCandidates();
  }, [loadCandidates]);

  const handleSaveSettings = async () => {
    try {
      setSaving(true);
      setError(null);
      setSuccess(null);
      const response = await fetch('/api/config/nhso-close-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'บันทึกค่าปิดสิทธิไม่สำเร็จ');
      if (json.data) {
        setSettings((prev) => ({ ...prev, ...json.data }));
      }
      await loadAutoCloseStatus();
      setSuccess('บันทึกค่าการปิดสิทธิ NHSO เรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกค่าการปิดสิทธิไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerAutoCloseNow = async () => {
    try {
      setRunningAutoCycle(true);
      setError(null);
      setSuccess(null);
      const res = await fetch('/api/nhso/close/auto-run', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ประมวลผลรอบปิดสิทธิ์อัตโนมัติไม่สำเร็จ');
      }
      setSuccess(json.message || `ประมวลผลเสร็จสิ้น: ปิดสิทธิ์สำเร็จ ${json.data?.submittedCount || 0} รายการ`);
      await Promise.all([loadAutoCloseStatus(), loadCandidates(), loadSettingsAndHistory()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการสั่งประมวลผลรอบปิดสิทธิ์อัตโนมัติ');
    } finally {
      setRunningAutoCycle(false);
    }
  };

  const toggleSelection = (vn: string) => {
    setSelectedVns((prev) => (prev.includes(vn) ? prev.filter((item) => item !== vn) : [...prev, vn]));
  };

  const handleSelectClosable = () => {
    setSelectedVns(rows.filter((row) => Number(row.can_close || 0) === 1).map((row) => row.vn));
  };

  const handleSubmitSelected = async () => {
    try {
      const selectedRows = rows.filter((row) => selectedVns.includes(row.vn));
      if (selectedRows.length === 0) {
        setError('ยังไม่ได้เลือกรายการที่จะปิดสิทธิ');
        return;
      }

      setSubmitting(true);
      setError(null);
      setSuccess(null);

      const response = await fetch('/api/nhso/close/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: selectedRows.map((row) => ({
            vn: row.vn,
            cid: row.cid,
            vstDateTime: row.vst_datetime,
            mainInscl: row.maininscl,
            income: Number(row.income || 0),
            rcptMoney: Number(row.rcpt_money || 0),
            ucMoney: Number(row.uc_money || 0),
            authencodeWeb: row.authencode_web,
            pttypeName: row.pttypename,
            invno: row.invno,
          })),
        }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'ส่งปิดสิทธิ NHSO ไม่สำเร็จ');
      setSummary(json.summary || null);
      setSuccess('ส่งปิดสิทธิ NHSO เรียบร้อยแล้ว');
      await Promise.all([loadCandidates(), loadSettingsAndHistory()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ส่งปิดสิทธิ NHSO ไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestToken = async () => {
    try {
      setTestingToken(true);
      setError(null);
      setSuccess(null);
      setTokenTestResult(null);

      const response = await fetch('/api/nhso/close/test-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'ทดสอบ token ไม่สำเร็จ');

      setTokenTestResult(json.data || null);
      if (json.data?.tokenLooksInvalid) {
        setError('Token ปัจจุบันไม่ผ่านการยืนยันตัวตนกับ endpoint ปิดสิทธิ');
      } else {
        setSuccess('Token ปิดสิทธิผ่านการทดสอบเบื้องต้นแล้ว');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ทดสอบ token ไม่สำเร็จ');
    } finally {
      setTestingToken(false);
    }
  };

  const closableCount = useMemo(
    () => rows.filter((row) => Number(row.can_close || 0) === 1).length,
    [rows]
  );

  const pendingCount = useMemo(
    () => rows.filter((row) => Number(row.can_close || 0) === 1).length,
    [rows]
  );

  const latestHistoryError = useMemo(() => {
    const errorRow = history.find((row) => row.nhso_status === 'E');
    const detail = errorRow ? parseHistoryDetail(errorRow) : '';
    return detail;
  }, [history]);

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">🔐 ปิดสิทธิ NHSO</h1>
        <p className="page-subtitle">
          ใช้รายการ OPD ที่ยังต้องปิดสิทธิ ส่งเข้า <code>nhso-claim-detail</code> และบันทึกผลลง <code>nhso_confirm_privilege</code> ของ HOSxP โดยตรง
        </p>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="alert alert-info" style={{ marginBottom: 16 }}>
            <span>ℹ️</span>
            <span>หน้านี้โฟกัสงาน <strong>ปิดสิทธิ (EP)</strong> เฉพาะสิทธิ <strong>UCS, LGO และ WEL</strong> ระบบจะไม่ส่งสิทธิ OFC หรือ SSS ไปยัง endpoint ปิดสิทธิ</span>
          </div>

          <div
            className={`alert ${autoSyncStatus === 'warning' ? 'alert-warning' : autoSyncStatus === 'success' ? 'alert-success' : 'alert-info'}`}
            style={{ marginBottom: 16, display: 'block' }}
            role="status"
            aria-live="polite"
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: autoSyncStatus === 'checking' ? 8 : 0 }}>
              <span>{autoSyncStatus === 'checking' ? '⏳' : autoSyncStatus === 'success' ? '✅' : '⚠️'} {autoSyncMessage}</span>
              {autoSyncSummary && autoSyncStatus !== 'checking' && (
                <span className="badge badge-info">ตรวจ {Number(autoSyncSummary.total || 0)} / อัปเดต {Number(autoSyncSummary.updated || 0)}</span>
              )}
            </div>
            {autoSyncStatus === 'checking' && (
              <progress aria-label="กำลังตรวจสอบสถานะปิดสิทธิ" style={{ width: '100%', height: 10 }} />
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>สถานะการตั้งค่า</div>
              <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.8 }}>
                <div>Environment: <strong>{(settings.environment || 'prd').toUpperCase()}</strong></div>
                <div>Source ID: <strong>{settings.sourceId || 'KSPAPI'}</strong></div>
                <div>Recorder PID: <strong>{settings.recorderPid || 'ยังไม่ได้ตั้งค่า'}</strong></div>
              </div>
            </div>
            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>ปิดสิทธิ์อัตโนมัติ (Auto-Close)</span>
                <span className={`badge ${autoCloseStatus?.enabled ? 'badge-success' : 'badge-secondary'}`}>
                  {autoCloseStatus?.enabled ? '🟢 เปิดทำงาน' : '⚪ ปิดอยู่'}
                </span>
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.8 }}>
                <div>สำเร็จวันนี้: <strong style={{ color: 'var(--primary)' }}>{autoCloseStatus?.todayCount ?? 0}</strong> รายการ</div>
                <div>หน่วงเวลา: <strong>{autoCloseStatus?.delayMinutes ?? settings.autoCloseDelayMinutes ?? 20} นาที</strong>หลังเสร็จสิ้นบริการ</div>
                <div>ขอบเขต: <strong>{(autoCloseStatus?.scope ?? settings.autoCloseScope) === 'dressing_injection_only' ? 'เฉพาะล้างแผล/ฉีดยา (ไม่พบแพทย์)' : 'ทุกเคส OPD (เน้นล้างแผล/ฉีดยาก่อน)'}</strong></div>
                <div>ความถี่: ตรวจทุก <strong>{autoCloseStatus?.intervalMinutes ?? settings.autoCloseIntervalMinutes ?? 3} นาที</strong></div>
                {autoCloseStatus?.lastRunAt && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    รอบล่าสุด: {new Date(autoCloseStatus.lastRunAt).toLocaleTimeString('th-TH')}
                  </div>
                )}
                {autoCloseStatus?.lastError && (
                  <div style={{ fontSize: 11, color: 'var(--danger)', wordBreak: 'break-word' }}>
                    ⚠️ {autoCloseStatus.lastError}
                  </div>
                )}
              </div>
            </div>
            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>ภาพรวมรายการ OPD</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-info">ทั้งหมด {rows.length}</span>
                <span className="badge badge-warning">ต้องปิดสิทธิ {pendingCount}</span>
                <span className="badge badge-success">ปิดได้ {closableCount}</span>
                <span className="badge badge-primary">เลือกอยู่ {selectedVns.length}</span>
              </div>
            </div>
            {summary && (
              <div className="card" style={{ padding: 16 }}>
                <div style={{ fontWeight: 700, marginBottom: 8 }}>ผลการส่งล่าสุด</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <span className="badge badge-info">ทั้งหมด {Number(summary.total || 0)}</span>
                  <span className="badge badge-success">สำเร็จ {Number(summary.submitted || 0)}</span>
                  <span className="badge badge-warning">ข้าม {Number(summary.skipped || 0)}</span>
                  <span className="badge badge-danger">ผิดพลาด {Number(summary.errors || 0)}</span>
                </div>
              </div>
            )}
          </div>

          {/* แถบตั้งค่าระบบปิดสิทธิ์อัตโนมัติ */}
          <div className="card" style={{ padding: 16, marginBottom: 16, border: '1px solid var(--border-color, #e2e8f0)', background: 'var(--surface-card, #fff)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>⚡ ระบบส่งปิดสิทธิ์อัตโนมัติ OPD (Auto-Close Service)</span>
                  {autoCloseStatus?.isRunning && <span className="badge badge-warning">กำลังประมวลผล...</span>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  ระบบเบื้องหลัง (Background Worker) จะสแกนและปิดสิทธิ์ให้อัตโนมัติ สำหรับเคสที่เสร็จสิ้นบริการเกินเวลาที่กำหนด โดยจัดลำดับความสำคัญให้กับเคสล้างแผลและฉีดยาต่อเนื่องที่ไม่พบแพทย์ (ปิดสิทธิ์ภายใน 20 นาทีหลังเสร็จบริการ)
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleTriggerAutoCloseNow}
                  disabled={runningAutoCycle || saving || submitting}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  {runningAutoCycle ? '⏳ กำลังประมวลผลรอบนี้...' : '⚡ ประมวลผลรอบนี้ทันที'}
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, alignItems: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', margin: 0 }}>
                <input
                  type="checkbox"
                  checked={settings.autoCloseEnabled ?? false}
                  onChange={(e) => setSettings((prev) => ({ ...prev, autoCloseEnabled: e.target.checked }))}
                  style={{ width: 18, height: 18, cursor: 'pointer' }}
                />
                <span style={{ fontWeight: 600, fontSize: 14 }}>เปิดทำงานอัตโนมัติ (Auto-Close)</span>
              </label>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" style={{ fontSize: 12, marginBottom: 4 }}>หน่วงเวลาหลังกลับบ้าน (นาที)</label>
                <input
                  className="form-control"
                  type="number"
                  min={1}
                  max={120}
                  value={settings.autoCloseDelayMinutes ?? 15}
                  onChange={(e) => setSettings((prev) => ({ ...prev, autoCloseDelayMinutes: Math.max(1, Number(e.target.value) || 15) }))}
                  placeholder="เช่น 20"
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" style={{ fontSize: 12, marginBottom: 4 }}>ความถี่ในการสแกนตรวจ (นาที)</label>
                <input
                  className="form-control"
                  type="number"
                  min={1}
                  max={60}
                  value={settings.autoCloseIntervalMinutes ?? 3}
                  onChange={(e) => setSettings((prev) => ({ ...prev, autoCloseIntervalMinutes: Math.max(1, Number(e.target.value) || 3) }))}
                  placeholder="เช่น 3"
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" style={{ fontSize: 12, marginBottom: 4 }}>ขอบเขตเคสเป้าหมาย</label>
                <select
                  className="form-control"
                  value={settings.autoCloseScope || 'all'}
                  onChange={(e) => setSettings((prev) => ({ ...prev, autoCloseScope: e.target.value as 'all' | 'dressing_injection_only' }))}
                >
                  <option value="all">ทุกเคส OPD (เน้นล้างแผล/ฉีดยาก่อน)</option>
                  <option value="dressing_injection_only">เฉพาะเคสล้างแผล/ฉีดยาต่อเนื่อง (ไม่พบแพทย์)</option>
                </select>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleSaveSettings}
                  disabled={saving || submitting}
                  style={{ width: '100%' }}
                >
                  {saving ? 'กำลังบันทึก...' : '💾 บันทึกค่าระบบอัตโนมัติ'}
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="form-group">
              <label className="form-label">สภาพแวดล้อม (Environment)</label>
              <select className="form-control" value={settings.environment || 'prd'} onChange={(e) => setSettings((prev) => ({ ...prev, environment: e.target.value as 'prd' | 'uat' }))}>
                <option value="prd">ใช้งานจริง (Production)</option>
                <option value="uat">ทดสอบ (UAT)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">NHSO Endpoint Base URL</label>
              <input className="form-control" value={settings.apiBaseUrl || ''} onChange={(e) => setSettings((prev) => ({ ...prev, apiBaseUrl: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Sync ไม่เกินกี่วัน</label>
              <input className="form-control" type="number" min={1} max={10} value={settings.maxDays || 4} onChange={(e) => setSettings((prev) => ({ ...prev, maxDays: Number(e.target.value) || 4 }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Source ID</label>
              <input className="form-control" value={settings.sourceId || ''} onChange={(e) => setSettings((prev) => ({ ...prev, sourceId: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Claim Service Code</label>
              <input className="form-control" value={settings.claimServiceCode || ''} onChange={(e) => setSettings((prev) => ({ ...prev, claimServiceCode: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">เลขบัตรผู้บันทึก (Recorder PID)</label>
              <input className="form-control" value={settings.recorderPid || ''} onChange={(e) => setSettings((prev) => ({ ...prev, recorderPid: e.target.value }))} placeholder="เลขบัตรประชาชนผู้บันทึก 13 หลัก" />
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 16 }}>
            <label className="form-label">NHSO Close Token</label>
            <textarea
              className="form-control"
              rows={3}
              value={settings.token || ''}
              onChange={(e) => setSettings((prev) => ({ ...prev, token: e.target.value }))}
              placeholder="วาง token สำหรับ endpoint ปิดสิทธิ NHSO ที่นี่"
              style={{ fontFamily: 'monospace' }}
            />
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={handleSaveSettings} disabled={saving || submitting}>
              {saving ? 'กำลังบันทึก...' : 'บันทึกค่าเชื่อมต่อ'}
            </button>
            <button className="btn btn-secondary" onClick={handleTestToken} disabled={testingToken || saving || submitting}>
              {testingToken ? 'กำลังทดสอบ token...' : 'ทดสอบ token'}
            </button>
            <button className="btn btn-secondary" onClick={() => void loadCandidates()} disabled={loading || submitting}>
              {loading ? 'กำลังโหลด...' : 'โหลดรายการปิดสิทธิ'}
            </button>
            <button className="btn btn-secondary" onClick={handleSelectClosable} disabled={loading || submitting}>
              เลือกเฉพาะตัวที่ต้องปิดสิทธิ
            </button>
            <button className="btn btn-primary" onClick={handleSubmitSelected} disabled={loading || submitting}>
              {submitting ? 'กำลังส่งปิดสิทธิ...' : 'ส่งปิดสิทธิรายการที่เลือก'}
            </button>
          </div>

          {latestHistoryError && latestHistoryError.toLowerCase().includes('invalid token') && (
            <div className="alert alert-danger" style={{ marginTop: 16 }}>
              <span>⚠️</span>
              <span>
                ระบบ NHSO ตอบกลับว่า <strong>Invalid token.</strong> หมายความว่า token ปัจจุบันไม่ผ่านการยืนยันตัวตนกับ endpoint นี้
                กรุณาตรวจสอบ token ที่บันทึกไว้ในหน้าตั้งค่า, สิทธิ์ของ token กับ environment ที่ใช้ และการออก token ใหม่จาก NHSO
              </span>
            </div>
          )}

          {tokenTestResult && (
            <div className="card" style={{ marginTop: 16, padding: 16, borderColor: tokenTestResult.tokenLooksInvalid ? 'var(--danger)' : 'var(--success)' }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>ผลทดสอบ Token</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                <span className={`badge ${tokenTestResult.tokenLooksInvalid ? 'badge-danger' : 'badge-success'}`}>
                  {tokenTestResult.tokenLooksInvalid ? 'Token ไม่ผ่าน' : 'Token ผ่านเบื้องต้น'}
                </span>
                {typeof tokenTestResult.responseStatus === 'number' && (
                  <span className="badge badge-info">HTTP {tokenTestResult.responseStatus}</span>
                )}
                {tokenTestResult.seq && <span className="badge badge-success">Seq {tokenTestResult.seq}</span>}
                {tokenTestResult.authenCode && <span className="badge badge-info">Authen {tokenTestResult.authenCode}</span>}
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.7 }}>
                <div>URL: <code style={{ wordBreak: 'break-all' }}>{tokenTestResult.requestUrl || '-'}</code></div>
                <div>รายละเอียด: {tokenTestResult.errorMessage || 'ไม่พบข้อความผิดพลาด'}</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger" style={{ marginBottom: 16 }}><span>⚠️</span><span>{error}</span></div>}
      {success && <div className="alert alert-success" style={{ marginBottom: 16 }}><span>✅</span><span>{success}</span></div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div className="card-title">ตัวกรองรายการ OPD ที่พร้อมปิดสิทธิ</div>
        </div>
        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">วันที่เริ่มต้น</label>
              <input className="form-control" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">วันที่สิ้นสุด</label>
              <input className="form-control" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">สถานะปิดสิทธิ</label>
              <select className="form-control" value={closeStatus} onChange={(e) => setCloseStatus(e.target.value as 'all' | 'pending' | 'ok' | 'cancel' | 'error')}>
                <option value="all">ทั้งหมด</option>
                <option value="pending">ต้องปิดสิทธิ</option>
                <option value="ok">ปิดแล้ว</option>
                <option value="cancel">ยกเลิก</option>
                <option value="error">ผิดพลาด</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">สิทธิหลัก</label>
              <select className="form-control" value={mainInscl} onChange={(e) => setMainInscl(e.target.value)}>
                <option value="all">UCS + LGO + WEL ทั้งหมด</option>
                <option value="UCS">UCS</option>
                <option value="LGO">LGO</option>
                <option value="WEL">WEL</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">ค้นหา</label>
              <input className="form-control" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="VN / HN / CID / ชื่อผู้ป่วย" />
            </div>
          </div>
        </div>
      </div>

      <div className="card nhso-close-table-card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div className="card-title">รายการพร้อมปิดสิทธิ NHSO</div>
          <span className="badge badge-info">{loading ? 'กำลังโหลด...' : `${rows.length} รายการ`}</span>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          <div className="modal-table-wrap">
            <table className="data-table long-id-table long-id-table--nhso-close">
              <thead>
                <tr>
                  <th>เลือก</th>
                  <th>VN</th>
                  <th>HN</th>
                  <th>ผู้ป่วย</th>
                  <th>วันที่รับบริการ</th>
                  <th>เวลารับบริการ</th>
                  <th>สิทธิ</th>
                  <th>สถานะคนไข้</th>
                  <th>ปิดสิทธิ (EP)</th>
                  <th>สถานะปิดสิทธิ</th>
                  <th>ยอดรวม</th>
                  <th>เบิกได้</th>
                  <th>รับเงินสด</th>
                </tr>
              </thead>
              <tbody>
                {rows.length > 0 ? rows.map((row) => {
                  const disabled = Number(row.can_close || 0) !== 1;
                  const isDischargedHome = String(row.visit_outcome || '').trim() === 'กลับบ้าน';
                  const isSelected = selectedVns.includes(row.vn);
                  const visitDateTime = splitDateTime(row.vst_datetime);
                  const serviceDate = row.service_date || visitDateTime.date;
                  const serviceTime = row.service_time || visitDateTime.time || '-';
                  return (
                    <tr key={row.vn} className={`${isSelected ? 'row-selected' : ''} ${disabled ? 'row-muted' : ''}`}>
                      <td className="table-index-cell nhso-select-cell">
                        {isDischargedHome && !disabled
                          ? <input type="checkbox" checked={isSelected} onChange={() => toggleSelection(row.vn)} aria-label={`เลือกปิดสิทธิ VN ${row.vn}`} />
                          : <span title={isDischargedHome ? 'รายการนี้ปิดสิทธิแล้ว' : 'ต้องมีสถานะคนไข้เป็นกลับบ้านก่อนจึงจะปิดสิทธิ์ได้'}>-</span>}
                      </td>
                      <td className="table-cell-nowrap workflow-id-cell">{row.vn}</td>
                      <td className="table-cell-nowrap workflow-id-cell">{row.hn || '-'}</td>
                      <td className="workflow-person-cell">
                        <div className="nhso-patient-name">{row.patient_name || '-'}</div>
                        <div className="nhso-subtext mono">{row.cid || '-'}</div>
                      </td>
                      <td className="table-cell-nowrap nhso-datetime-cell mono">{serviceDate}</td>
                      <td className="table-cell-nowrap nhso-datetime-cell mono">{serviceTime}</td>
                      <td className="nhso-right-cell">
                        <div className="nhso-maininscl">{row.maininscl || '-'}</div>
                        <div className="nhso-subtext">{row.pttypename || '-'}</div>
                      </td>
                      <td className="table-cell-nowrap">
                        <span className={`badge ${isDischargedHome ? 'badge-success' : 'badge-warning'}`}>
                          {row.visit_outcome || 'ไม่ระบุ'}
                        </span>
                      </td>
                      <td className="table-cell-nowrap workflow-code-cell">{row.close_code || '-'}</td>
                      <td className="table-cell-nowrap">
                        <span className={`nhso-status-pill ${row.close_status === 'OK' ? 'nhso-status-pill--success' : row.close_status === 'Error' ? 'nhso-status-pill--danger' : row.close_status === 'Cancel' ? 'nhso-status-pill--warning' : 'nhso-status-pill--info'}`}>
                          {row.close_status || (disabled ? 'ปิดสิทธิแล้ว' : 'ต้องปิดสิทธิ')}
                        </span>
                      </td>
                      <td className="table-cell-nowrap workflow-money-cell">{Number(row.income || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="table-cell-nowrap workflow-money-cell">{Number(row.uc_money || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="table-cell-nowrap workflow-money-cell">{Number(row.rcpt_money || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={13} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      {loading ? 'กำลังโหลดรายการ...' : 'ไม่พบรายการตามตัวกรองที่เลือก'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">ประวัติการปิดสิทธิ NHSO</div>
          <span className="badge badge-info">{history.length} รายการ</span>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          <div className="modal-table-wrap">
            <table className="data-table long-id-table long-id-table--nhso-history">
              <thead>
                <tr>
                  <th>VN</th>
                  <th>Seq</th>
                  <th>Authen Code</th>
                  <th>สถานะ</th>
                  <th>ยอดรวม</th>
                  <th>Source ID</th>
                  <th>ผู้บันทึก</th>
                  <th>เวลาตอบกลับ</th>
                </tr>
              </thead>
              <tbody>
                {history.length > 0 ? history.map((row) => (
                  <tr key={row.nhso_confirm_privilege_id}>
                    <td className="table-cell-nowrap workflow-id-cell">{row.vn}</td>
                    <td className="table-cell-nowrap workflow-code-cell">{row.nhso_seq || '-'}</td>
                    <td className="table-cell-nowrap workflow-code-cell">{row.nhso_authen_code || '-'}</td>
                    <td className="table-cell-nowrap">
                      <span className={`badge ${row.nhso_status === 'Y' ? 'badge-success' : row.nhso_status === 'C' ? 'badge-warning' : row.nhso_status === 'E' ? 'badge-danger' : 'badge-info'}`}>
                        {row.nhso_status === 'Y' ? 'สำเร็จ (OK)' : row.nhso_status === 'C' ? 'ยกเลิก' : row.nhso_status === 'E' ? 'ผิดพลาด' : '-'}
                      </span>
                    </td>
                    <td className="table-cell-nowrap workflow-money-cell">{Number(row.nhso_total_amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="table-cell-nowrap workflow-code-cell">{row.sourceID || '-'}</td>
                    <td className="table-cell-nowrap workflow-owner-cell">{row.confirm_staff || '-'}</td>
                    <td className="table-cell-nowrap">
                      <div>{row.nhso_response_datetime || row.nhso_requst_datetime || '-'}</div>
                      {parseHistoryDetail(row) && (
                        <div style={{ fontSize: 11, color: row.nhso_status === 'E' ? 'var(--danger)' : 'var(--text-muted)', marginTop: 4, maxWidth: 260, whiteSpace: 'normal' }}>
                          {parseHistoryDetail(row)}
                        </div>
                      )}
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      ยังไม่มีประวัติการปิดสิทธิ NHSO
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
