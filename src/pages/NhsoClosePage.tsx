import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NhsoCloseSettingsDialog, type NhsoCloseSettings } from '../components/NhsoCloseSettingsDialog';
import { formatLocalDateDaysAgo, formatLocalDateInput } from '../utils/dateUtils';
import '../styles/NhsoClose.css';

interface AutoCloseStatus {
  enabled: boolean;
  delayMinutes: number;
  intervalMinutes: number;
  isRunning: boolean;
  scope: 'all' | 'dressing_injection_only';
  lastRunAt: string | null;
  lastSummary: { total: number; submitted: number; skipped: number; errors: number } | null;
  lastError: string | null;
  todayCount: number;
}

interface CloseRow {
  vn: string;
  hn?: string;
  cid?: string;
  patient_name?: string;
  maininscl?: string;
  pttypename?: string;
  service_date?: string;
  service_time?: string;
  income?: number;
  uc_money?: number;
  rcpt_money?: number;
  close_code?: string;
  nhso_status?: string;
  visit_outcome?: string;
  can_close?: number;
  close_state?: 'closed' | 'ready' | 'blocked';
  block_reason?: string;
  last_error?: string;
  result_unknown?: number;
}

interface HistoryRow {
  nhso_confirm_privilege_id: number;
  vn: string;
  nhso_seq?: string;
  nhso_authen_code?: string;
  nhso_status?: string;
  nhso_total_amount?: number;
  sourceID?: string;
  confirm_staff?: string;
  nhso_requst_datetime?: string;
  nhso_response_datetime?: string;
  nhso_reponse_json?: string;
  nhso_cancel_response?: string;
}

interface SubmitResult { vn: string; status: string; message?: string }
interface SubmitSummary { total: number; submitted: number; skipped: number; errors: number; results: SubmitResult[] }

type Category = 'ready' | 'blocked' | 'error' | 'cancelled' | 'closed';
type Notice = { kind: 'success' | 'warning' | 'error'; text: string };

const ROW_LIMIT = 3000;
const PAGE_SIZE = 50;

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

const categories: Array<{ id: Category; label: string; empty: string }> = [
  { id: 'ready', label: 'พร้อมปิดสิทธิ', empty: 'ไม่มีรายการที่พร้อมปิดสิทธิในช่วงวันที่นี้' },
  { id: 'blocked', label: 'ยังส่งไม่ได้', empty: 'ไม่มีรายการที่ติดเงื่อนไข' },
  { id: 'error', label: 'ส่งแล้วผิดพลาด', empty: 'ไม่มีรายการที่ส่งแล้วผิดพลาด' },
  { id: 'cancelled', label: 'ยกเลิกแล้ว', empty: 'ไม่มีรายการที่ถูกยกเลิก' },
  { id: 'closed', label: 'ปิดแล้ว', empty: 'ยังไม่มีรายการที่ปิดสิทธิในช่วงวันที่นี้' },
];
const categoryLabel = Object.fromEntries(categories.map((item) => [item.id, item.label])) as Record<Category, string>;

const getCategory = (row: CloseRow): Category => {
  if (row.close_state === 'closed') return 'closed';
  if (row.nhso_status === 'C') return 'cancelled';
  if (row.nhso_status === 'E') return 'error';
  return row.close_state === 'ready' ? 'ready' : 'blocked';
};
const isUnknown = (row: CloseRow) => Number(row.result_unknown || 0) === 1;
const isSelectable = (row: CloseRow) => Number(row.can_close || 0) === 1;

const moneyFormatter = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value: unknown) => moneyFormatter.format(Number(value || 0));
const count = (value: number) => value.toLocaleString('th-TH');

const thaiDate = (value?: string) => {
  const date = new Date(`${value || ''}T00:00:00+07:00`);
  return Number.isNaN(date.getTime())
    ? '-'
    : date.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' });
};
const thaiDateTime = (value?: string | null) => {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime())
    ? '-'
    : date.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const historyDetail = (row: HistoryRow) => {
  for (const source of [row.nhso_cancel_response, row.nhso_reponse_json]) {
    if (!source) continue;
    try {
      const parsed = JSON.parse(source) as Record<string, unknown>;
      const nested = Array.isArray(parsed.errors) ? parsed.errors[0] as Record<string, unknown> | undefined : undefined;
      const message = parsed.dataError || parsed.message || parsed.Message || parsed.error || parsed.Error || nested?.message || nested?.code;
      if (message) return String(message);
    } catch {
      return source.trim();
    }
  }
  return '';
};

const readJson = async (response: Response, fallback: string) => {
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error || json?.message || fallback);
  return json;
};
const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export const NhsoClosePage: React.FC = () => {
  const [settings, setSettings] = useState<NhsoCloseSettings>(defaultSettings);
  const [autoStatus, setAutoStatus] = useState<AutoCloseStatus | null>(null);
  const [range, setRange] = useState(() => ({ start: formatLocalDateDaysAgo(1), end: formatLocalDateInput() }));
  const [view, setView] = useState<'list' | 'history'>('list');
  const [category, setCategory] = useState<Category>('ready');
  const [right, setRight] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CloseRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [sync, setSync] = useState<{ state: 'idle' | 'running' | 'done' | 'failed'; text: string }>({ state: 'idle', text: '' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [result, setResult] = useState<{ summary: SubmitSummary; names: Record<string, string> } | null>(null);
  const [confirming, setConfirming] = useState<'selected' | 'auto' | null>(null);
  const [busy, setBusy] = useState<'submit' | 'auto' | null>(null);
  const [statusChecked, setStatusChecked] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const requestId = useRef(0);
  const knownVns = useRef<Set<string>>(new Set());
  const syncStarted = useRef(false);
  const confirmRef = useRef<HTMLDialogElement>(null);

  const loadAutoStatus = useCallback(async () => {
    try {
      const json = await readJson(await fetch('/api/nhso/close/auto-status'), '');
      setAutoStatus(json.data);
    } catch {
      // แถบสถานะจะคงค่าล่าสุดไว้ แล้วลองใหม่ในรอบถัดไป
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const json = await readJson(await fetch('/api/config/nhso-close-settings'), 'โหลดการตั้งค่าไม่สำเร็จ');
      setSettings({ ...defaultSettings, ...(json.data || {}) });
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error, 'โหลดการตั้งค่าไม่สำเร็จ') });
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const json = await readJson(await fetch('/api/nhso/close/history?limit=100'), 'โหลดประวัติไม่สำเร็จ');
      setHistory(json.data || []);
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error, 'โหลดประวัติไม่สำเร็จ') });
    }
  }, []);

  // refresh = โหลดซ้ำช่วงวันเดิม: คงสิ่งที่ผู้ใช้เลือกหรือเอาออกไว้ และเลือกเฉพาะรายการพร้อมส่งที่เพิ่งเข้ามา
  const loadRows = useCallback(async (refresh = false) => {
    const id = ++requestId.current;
    try {
      setLoading(true);
      setListError('');
      const params = new URLSearchParams({ startDate: range.start, endDate: range.end, closeStatus: 'all', limit: String(ROW_LIMIT) });
      const json = await readJson(await fetch(`/api/nhso/close/candidates?${params}`), 'โหลดรายการปิดสิทธิไม่สำเร็จ');
      if (id !== requestId.current) return;
      const next = (json.data || []) as CloseRow[];
      const seen = refresh ? knownVns.current : new Set<string>();
      setRows(next);
      setSelected((previous) => new Set(next
        .filter((row) => isSelectable(row) && (seen.has(row.vn) ? previous.has(row.vn) : getCategory(row) === 'ready'))
        .map((row) => row.vn)));
      knownVns.current = new Set(next.filter(isSelectable).map((row) => row.vn));
    } catch (error) {
      if (id !== requestId.current) return;
      if (!refresh) {
        setRows([]);
        setSelected(new Set());
        knownVns.current = new Set();
      }
      setListError(errorText(error, 'โหลดรายการปิดสิทธิไม่สำเร็จ'));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [range]);

  const latestLoadRows = useRef(loadRows);
  useEffect(() => { latestLoadRows.current = loadRows; }, [loadRows]);

  const runAuthenSync = useCallback(async (start: string, end: string) => {
    setSync({ state: 'running', text: 'กำลังดึง Authen Code จาก สปสช.' });
    try {
      const response = await fetch('/api/nhso/authen/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate: start, endDate: end }),
      });
      if (response.status === 403) {
        setSync({ state: 'failed', text: 'บัญชีนี้ไม่มีสิทธิ์ดึง Authen Code จึงแสดงเฉพาะข้อมูลที่มีใน HOSxP' });
        return;
      }
      const json = await readJson(response, 'ดึง Authen Code ไม่สำเร็จ');
      setSync({ state: 'done', text: `ดึง Authen Code แล้ว อัปเดต ${count(Number(json.summary?.updated || 0))} จาก ${count(Number(json.summary?.total || 0))} รายการ` });
      await latestLoadRows.current(true);
    } catch (error) {
      setSync({ state: 'failed', text: errorText(error, 'ดึง Authen Code ไม่สำเร็จ') });
    }
  }, []);

  useEffect(() => { void loadRows(); }, [loadRows]);

  useEffect(() => {
    void loadSettings();
    void loadHistory();
    void loadAutoStatus();
    if (!syncStarted.current) {
      syncStarted.current = true;
      void runAuthenSync(formatLocalDateDaysAgo(1), formatLocalDateInput());
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadAutoStatus();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadAutoStatus, loadHistory, loadSettings, runAuthenSync]);

  useEffect(() => {
    const dialog = confirmRef.current;
    if (!dialog) return;
    if (confirming && !dialog.open) dialog.showModal();
    if (!confirming && dialog.open) dialog.close();
  }, [confirming]);

  const matchingRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return rows.filter((row) => (right === 'all' || String(row.maininscl || '').trim().toUpperCase() === right)
      && (!keyword || [row.vn, row.hn, row.cid, row.patient_name].some((value) => String(value || '').toLowerCase().includes(keyword))));
  }, [right, rows, search]);

  const counts = useMemo(() => {
    const totals: Record<Category, number> = { ready: 0, blocked: 0, error: 0, cancelled: 0, closed: 0 };
    matchingRows.forEach((row) => { totals[getCategory(row)] += 1; });
    return totals;
  }, [matchingRows]);

  const visibleRows = useMemo(() => matchingRows.filter((row) => getCategory(row) === category), [category, matchingRows]);
  const selectableRows = useMemo(() => visibleRows.filter(isSelectable), [visibleRows]);
  // ส่งเฉพาะรายการที่เลือกและอยู่ในตัวกรองปัจจุบัน เพื่อไม่ให้มีรายการที่มองไม่เห็นถูกส่งไปด้วย
  const selectedRows = useMemo(() => selectableRows.filter((row) => selected.has(row.vn)), [selectableRows, selected]);
  const unknownSelected = selectedRows.filter(isUnknown).length;
  const selectedTotal = selectedRows.reduce((total, row) => total + Number(row.income || 0), 0);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visibleRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const allSelected = selectableRows.length > 0 && selectedRows.length === selectableRows.length;

  const setFilter = (change: () => void) => { change(); setPage(1); };
  const toggleRow = (vn: string) => setSelected((previous) => {
    const next = new Set(previous);
    if (!next.delete(vn)) next.add(vn);
    return next;
  });
  const toggleAll = () => setSelected((previous) => {
    const next = new Set(previous);
    selectableRows.forEach((row) => { if (allSelected) next.delete(row.vn); else next.add(row.vn); });
    return next;
  });

  const submitSelected = async () => {
    const names = Object.fromEntries(selectedRows.map((row) => [row.vn, row.patient_name || '-']));
    try {
      setBusy('submit');
      setNotice(null);
      setResult(null);
      const json = await readJson(await fetch('/api/nhso/close/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: selectedRows.map((row) => ({ vn: row.vn, confirmedNotClosed: isUnknown(row) && statusChecked })) }),
      }), 'ส่งปิดสิทธิไม่สำเร็จ');
      setResult({ summary: json.summary, names });
    } catch (error) {
      setNotice({ kind: 'error', text: `${errorText(error, 'ส่งปิดสิทธิไม่สำเร็จ')} ตรวจสถานะในรายการก่อนส่งซ้ำ` });
    } finally {
      setBusy(null);
      setConfirming(null);
      await Promise.all([loadRows(true), loadHistory()]);
    }
  };

  const runAutoNow = async () => {
    try {
      setBusy('auto');
      setNotice(null);
      const json = await readJson(await fetch('/api/nhso/close/auto-run', { method: 'POST' }), 'สั่งรอบอัตโนมัติไม่สำเร็จ');
      const errors = Number(json.summary?.errors || 0) + Number(json.summary?.skipped || 0);
      setNotice({ kind: errors > 0 ? 'warning' : 'success', text: `${json.message}${errors > 0 ? ` ไม่สำเร็จหรือข้าม ${count(errors)} รายการ` : ''}` });
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error, 'สั่งรอบอัตโนมัติไม่สำเร็จ') });
    } finally {
      setBusy(null);
      setConfirming(null);
      await Promise.all([loadRows(true), loadHistory(), loadAutoStatus()]);
    }
  };

  const today = formatLocalDateInput();
  const presets = [
    { label: 'วันนี้', start: today },
    { label: 'เมื่อวานและวันนี้', start: formatLocalDateDaysAgo(1) },
    { label: `ย้อนหลัง ${settings.maxDays} วัน`, start: formatLocalDateDaysAgo(settings.maxDays) },
  ];
  const changeRange = (start: string, end: string) => {
    if (!start || !end) return;
    setFilter(() => setRange({ start, end }));
  };

  const connectionReady = Boolean(settings.token && settings.recorderPid);
  const failedResults = result?.summary.results.filter((item) => item.status !== 'submitted') || [];
  const rightTotals = selectedRows.reduce<Record<string, number>>((totals, row) => {
    const key = row.maininscl || '-';
    totals[key] = (totals[key] || 0) + 1;
    return totals;
  }, {});

  return (
    <div className="page-container nclose">
      <header className="nclose-head">
        <div>
          <h1>ปิดสิทธิ สปสช.</h1>
          <p>ผู้ป่วยนอกสิทธิ UCS, LGO และ WEL ที่เข้ารับบริการวันนี้หรือเมื่อวาน</p>
        </div>
        <button type="button" className="nclose-button" onClick={() => setSettingsOpen(true)}>ตั้งค่า</button>
      </header>

      {!loading && !connectionReady && (
        <div className="nclose-notice is-warning" role="status">
          <p>ยังส่งปิดสิทธิไม่ได้ เพราะยังไม่ได้ตั้งค่า {[!settings.token && 'token', !settings.recorderPid && 'เลขบัตรผู้บันทึก'].filter(Boolean).join(' และ ')}</p>
          <button type="button" className="nclose-link" onClick={() => setSettingsOpen(true)}>เปิดการตั้งค่า</button>
        </div>
      )}
      {settings.environment === 'uat' && <div className="nclose-notice is-warning"><p>กำลังใช้โหมดทดสอบ (UAT)</p></div>}

      <section className="nclose-auto" aria-label="ปิดสิทธิอัตโนมัติ">
        <span className={`nclose-dot ${autoStatus?.enabled ? 'is-on' : ''}`} aria-hidden="true" />
        <div className="nclose-auto-text">
          <strong>ปิดสิทธิอัตโนมัติ: {autoStatus ? (autoStatus.isRunning ? 'กำลังส่ง' : autoStatus.enabled ? 'เปิดอยู่' : 'ปิดอยู่') : 'กำลังตรวจสอบ'}</strong>
          {autoStatus && (
            <span>
              {autoStatus.scope === 'dressing_injection_only' ? 'เฉพาะล้างแผล/ฉีดยา' : 'ทุกเคส OPD'}
              {autoStatus.enabled && ` · ตรวจทุก ${autoStatus.intervalMinutes} นาที`}
              {autoStatus.lastRunAt && ` · รอบล่าสุด ${thaiDateTime(autoStatus.lastRunAt)}`}
              {autoStatus.lastSummary && ` สำเร็จ ${count(autoStatus.lastSummary.submitted)}/${count(autoStatus.lastSummary.total)}`}
            </span>
          )}
          {autoStatus?.lastError && <span className="is-error">{autoStatus.lastError}</span>}
        </div>
        <button type="button" className="nclose-button" onClick={() => setConfirming('auto')} disabled={busy !== null || !connectionReady || autoStatus?.isRunning}>สั่งส่งหนึ่งรอบ</button>
      </section>

      {notice && (
        <div className={`nclose-notice is-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <p>{notice.text}</p>
          <button type="button" className="nclose-icon-button" onClick={() => setNotice(null)} aria-label="ปิดข้อความ">×</button>
        </div>
      )}

      {result && (
        <section className={`nclose-notice nclose-result is-${failedResults.length === 0 ? 'success' : result.summary.submitted > 0 ? 'warning' : 'error'}`} role="status">
          <p>
            <strong>ปิดสิทธิสำเร็จ {count(result.summary.submitted)} จาก {count(result.summary.total)} รายการ</strong>
            {failedResults.length > 0 && ` ผิดพลาด ${count(result.summary.errors)} ข้าม ${count(result.summary.skipped)}`}
          </p>
          <button type="button" className="nclose-icon-button" onClick={() => setResult(null)} aria-label="ปิดผลการส่ง">×</button>
          {failedResults.length > 0 && (
            <ul>
              {failedResults.map((item) => (
                <li key={item.vn}><span>{result.names[item.vn] || '-'} <small>VN {item.vn}</small></span><span>{item.message || 'ไม่ทราบสาเหตุ'}</span></li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="nclose-panel">
        <div className="nclose-views" role="group" aria-label="มุมมอง">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>รายการ</button>
          <button type="button" aria-pressed={view === 'history'} onClick={() => setView('history')}>ประวัติการส่ง</button>
        </div>

        {view === 'list' ? (
          <>
            <div className="nclose-toolbar">
              <div className="nclose-presets" role="group" aria-label="ช่วงวันที่">
                {presets.map((preset) => (
                  <button key={preset.label} type="button" aria-pressed={range.start === preset.start && range.end === today} onClick={() => changeRange(preset.start, today)}>{preset.label}</button>
                ))}
              </div>
              <div className="nclose-dates">
                <input type="date" aria-label="วันที่เริ่มต้น" value={range.start} max={range.end} onChange={(event) => changeRange(event.target.value, range.end)} />
                <span>ถึง</span>
                <input type="date" aria-label="วันที่สิ้นสุด" value={range.end} min={range.start} max={today} onChange={(event) => changeRange(range.start, event.target.value)} />
              </div>
              <select aria-label="สิทธิ" value={right} onChange={(event) => setFilter(() => setRight(event.target.value))}>
                <option value="all">ทุกสิทธิ</option>
                <option value="UCS">UCS</option>
                <option value="LGO">LGO</option>
                <option value="WEL">WEL</option>
              </select>
              <input type="search" className="nclose-search" aria-label="ค้นหา" placeholder="ค้นหาชื่อ, HN, VN หรือเลขบัตร" value={search} onChange={(event) => setFilter(() => setSearch(event.target.value))} />
            </div>

            <div className="nclose-tabs" role="group" aria-label="สถานะการปิดสิทธิ">
              {categories.map((item) => (
                <button key={item.id} type="button" className={`is-${item.id}`} aria-pressed={category === item.id} onClick={() => setFilter(() => setCategory(item.id))}>
                  <span>{item.label}</span>
                  <strong>{loading && rows.length === 0 ? '–' : count(counts[item.id])}</strong>
                </button>
              ))}
            </div>

            <div className="nclose-status-line" role="status" aria-live="polite">
              {loading && rows.length > 0 ? <span>กำลังอัปเดตรายการ…</span> : <span className={sync.state === 'failed' ? 'is-warning' : ''}>{sync.text}{sync.state === 'running' && '…'}</span>}
              <span>
                <button type="button" className="nclose-link" onClick={() => void loadRows(true)} disabled={loading}>โหลดรายการใหม่</button>
                <button type="button" className="nclose-link" onClick={() => void runAuthenSync(range.start, range.end)} disabled={sync.state === 'running'}>ดึง Authen Code</button>
              </span>
            </div>
            {rows.length >= ROW_LIMIT && <div className="nclose-notice is-warning"><p>แสดงได้สูงสุด {count(ROW_LIMIT)} รายการ กรุณาเลือกช่วงวันที่ให้สั้นลง</p></div>}

            {listError ? (
              <div className="nclose-empty" role="alert">
                <strong>โหลดรายการไม่สำเร็จ</strong>
                <span>{listError}</span>
                <button type="button" className="nclose-button" onClick={() => void loadRows()}>ลองอีกครั้ง</button>
              </div>
            ) : pageRows.length === 0 ? (
              <div className="nclose-empty">
                <strong>{loading ? 'กำลังโหลดรายการ…' : search || right !== 'all' ? 'ไม่พบรายการที่ตรงกับตัวกรอง' : categories.find((item) => item.id === category)?.empty}</strong>
              </div>
            ) : (
              <div className="nclose-table-wrap">
                <table className="nclose-table">
                  <thead>
                    <tr>
                      <th className="nclose-check">
                        {selectableRows.length > 0 && <input type="checkbox" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selectedRows.length > 0 && !allSelected; }} onChange={toggleAll} aria-label={`เลือกทั้งหมด ${selectableRows.length} รายการ`} />}
                      </th>
                      <th>ผู้ป่วย</th>
                      <th>รับบริการ</th>
                      <th>สิทธิ</th>
                      <th>{category === 'closed' ? 'รหัส EP' : category === 'ready' ? 'สถานะผู้ป่วย' : 'สถานะ'}</th>
                      <th className="is-number">ค่าใช้จ่าย</th>
                      <th className="is-number">เบิกได้</th>
                      <th className="is-number">เงินสด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => {
                      const selectable = isSelectable(row);
                      const checked = selectable && selected.has(row.vn);
                      return (
                        <tr key={row.vn} className={checked ? 'is-selected' : ''}>
                          <td className="nclose-check">
                            {selectable && <input type="checkbox" checked={checked} onChange={() => toggleRow(row.vn)} aria-label={`เลือก ${row.patient_name || row.vn}`} />}
                          </td>
                          <td data-label="ผู้ป่วย"><strong>{row.patient_name || '-'}</strong><small>HN {row.hn || '-'} · {row.cid || 'ไม่มีเลขบัตร'}</small></td>
                          <td data-label="รับบริการ"><span>{thaiDate(row.service_date)} {String(row.service_time || '').slice(0, 5)}</span><small>VN {row.vn}</small></td>
                          <td data-label="สิทธิ"><span className="nclose-right">{row.maininscl || '-'}</span><small>{row.pttypename || '-'}</small></td>
                          <td data-label="สถานะ">
                            {category === 'closed'
                              ? <span className="nclose-code">{row.close_code || '-'}</span>
                              : category === 'ready' ? <span>{row.visit_outcome || '-'}</span>
                              : <span className={`nclose-pill is-${category}`}>{category === 'blocked' ? row.block_reason : isUnknown(row) ? 'ไม่ทราบผล' : categoryLabel[category]}</span>}
                            {category !== 'closed' && category !== 'ready' && (
                              <small>{category === 'error' ? row.last_error || 'สปสช. ไม่ได้แจ้งสาเหตุ' : row.visit_outcome || 'ไม่ระบุสถานะผู้ป่วย'}</small>
                            )}
                            {(category === 'error' || category === 'cancelled') && row.block_reason && <small>ส่งซ้ำไม่ได้: {row.block_reason}</small>}
                          </td>
                          <td data-label="ค่าใช้จ่าย" className="is-number">{money(row.income)}</td>
                          <td data-label="เบิกได้" className="is-number">{money(row.uc_money)}</td>
                          <td data-label="เงินสด" className="is-number">{money(row.rcpt_money)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {pageCount > 1 && !listError && (
              <nav className="nclose-pager" aria-label="เปลี่ยนหน้า">
                <button type="button" className="nclose-button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>ก่อนหน้า</button>
                <span>หน้า {currentPage} จาก {pageCount}</span>
                <button type="button" className="nclose-button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>ถัดไป</button>
              </nav>
            )}
          </>
        ) : history.length === 0 ? (
          <div className="nclose-empty"><strong>ยังไม่มีประวัติการปิดสิทธิ</strong></div>
        ) : (
          <div className="nclose-table-wrap">
            <table className="nclose-table">
              <thead><tr><th>เวลา</th><th>VN</th><th>ผล</th><th>รหัส EP</th><th>ส่งจาก</th><th className="is-number">ค่าใช้จ่าย</th></tr></thead>
              <tbody>
                {history.map((row) => {
                  const status: Category = row.nhso_status === 'Y' ? 'closed' : row.nhso_status === 'C' ? 'cancelled' : 'error';
                  const detail = historyDetail(row);
                  return (
                    <tr key={row.nhso_confirm_privilege_id}>
                      <td data-label="เวลา">{thaiDateTime(row.nhso_response_datetime || row.nhso_requst_datetime)}</td>
                      <td data-label="VN">{row.vn}</td>
                      <td data-label="ผล"><span className={`nclose-pill is-${status}`}>{status === 'closed' ? 'สำเร็จ' : status === 'cancelled' ? 'ยกเลิก' : row.nhso_requst_datetime && !row.nhso_response_datetime ? 'ไม่ทราบผล' : 'ผิดพลาด'}</span>{detail && <small>{detail}</small>}</td>
                      <td data-label="รหัส EP"><span className="nclose-code">{row.nhso_authen_code || '-'}</span>{row.nhso_seq && <small>Seq {row.nhso_seq}</small>}</td>
                      <td data-label="ส่งจาก">{row.sourceID || '-'}{row.confirm_staff && <small>ผู้บันทึก {row.confirm_staff}</small>}</td>
                      <td data-label="ค่าใช้จ่าย" className="is-number">{money(row.nhso_total_amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {view === 'list' && selectedRows.length > 0 && (
        <div className="nclose-action" role="region" aria-label="ส่งรายการที่เลือก">
          <p><strong>เลือก {count(selectedRows.length)} รายการ</strong><span>ค่าใช้จ่ายรวม {money(selectedTotal)} บาท</span></p>
          <button type="button" className="nclose-button is-primary" disabled={busy !== null || loading || !connectionReady} onClick={() => { setStatusChecked(false); setConfirming('selected'); }}>ส่งปิดสิทธิ</button>
        </div>
      )}

      <dialog
        ref={confirmRef}
        className="nclose-dialog nclose-confirm"
        aria-labelledby="nclose-confirm-title"
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        onClose={() => setConfirming(null)}
      >
        <header className="nclose-dialog-head">
          <h2 id="nclose-confirm-title">{confirming === 'auto' ? 'สั่งส่งหนึ่งรอบ' : `ส่งปิดสิทธิ ${count(selectedRows.length)} รายการ`}</h2>
        </header>
        <div className="nclose-confirm-body">
          {confirming === 'auto' ? (
            <p>ระบบจะเลือกเคสที่เข้าเงื่อนไข{autoStatus?.scope === 'dressing_injection_only' ? 'เฉพาะล้างแผล/ฉีดยา' : 'ทุกเคส OPD'} แล้วส่งเข้า สปสช. ทันที สูงสุด 50 รายการ{autoStatus?.enabled ? '' : ' แม้ระบบอัตโนมัติจะปิดอยู่'}</p>
          ) : (
            <>
              <p>{Object.entries(rightTotals).map(([key, value]) => `${key} ${count(value)}`).join(' · ')} · รวม {money(selectedTotal)} บาท</p>
              <ul>
                {selectedRows.map((row) => <li key={row.vn}><span>{row.patient_name || '-'} <small>HN {row.hn || '-'}</small></span><span>{money(row.income)}</span></li>)}
              </ul>
            </>
          )}
          {confirming === 'selected' && unknownSelected > 0 && (
            <label className="nclose-confirm-check">
              <input type="checkbox" checked={statusChecked} disabled={busy !== null} onChange={(event) => setStatusChecked(event.target.checked)} />
              <span>ตรวจกับ สปสช. แล้ว รายการที่ไม่ทราบผล {count(unknownSelected)} รายการยังไม่ถูกปิดสิทธิ</span>
            </label>
          )}
          <p className="nclose-hint">ข้อมูลจะส่งเข้าระบบ{settings.environment === 'uat' ? 'ทดสอบ' : 'จริง'}ของ สปสช. และยกเลิกจากหน้านี้ไม่ได้</p>
        </div>
        <footer className="nclose-dialog-foot">
          <button type="button" className="nclose-button" disabled={busy !== null} onClick={() => setConfirming(null)}>ยกเลิก</button>
          <button type="button" className="nclose-button is-primary" disabled={busy !== null || (confirming === 'selected' && unknownSelected > 0 && !statusChecked)} onClick={() => void (confirming === 'auto' ? runAutoNow() : submitSelected())}>{busy ? 'กำลังส่ง…' : 'ยืนยันส่ง'}</button>
        </footer>
      </dialog>

      {settingsOpen && (
        <NhsoCloseSettingsDialog
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={async () => { await Promise.all([loadSettings(), loadAutoStatus()]); }}
        />
      )}
    </div>
  );
};
