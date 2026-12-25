import React, { useEffect, useRef, useState } from 'react';
import { formatLocalDateDaysAgo, formatLocalDateInput } from '../utils/dateUtils';

type AuthenRightGroup = 'UCS' | 'LGO' | 'OFC' | 'SSS' | 'OTHER';

const RIGHT_GROUP_OPTIONS: Array<{ value: AuthenRightGroup; label: string }> = [
  { value: 'UCS', label: 'บัตรทอง' },
  { value: 'LGO', label: 'อปท. / กทม. / พัทยา' },
  { value: 'OFC', label: 'ข้าราชการ' },
  { value: 'SSS', label: 'ประกันสังคม' },
  { value: 'OTHER', label: 'อื่นๆ (ชำระเงินเอง, พ.ร.บ. ฯลฯ)' },
];

const formatRightGroup = (group?: string | null) => {
  if (group === 'OTHER') return 'อื่นๆ';
  return RIGHT_GROUP_OPTIONS.find((option) => option.value === group)?.label || '-';
};

interface NhsoAuthenSettings {
  environment?: 'prd' | 'uat';
  token?: string;
  apiBaseUrl?: string;
  maxDays?: number;
}

interface AuthenLogRow {
  id: number;
  vn: string;
  cid?: string;
  hn?: string;
  vstdate?: string;
  claim_code?: string;
  authen_type?: string;
  authen_datetime?: string;
  status: string;
  message?: string;
  right_group?: AuthenRightGroup | null;
  pttype_name?: string | null;
  synced_at: string;
}

interface AuthenSyncStatus {
  rightGroups?: AuthenRightGroup[];
  running: boolean;
  cancelRequested: boolean;
  cancelled: boolean;
  startDate: string;
  endDate: string;
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  processed: number;
  updated: number;
  skipped: number;
  duplicates: number;
  errors: number;
  currentVn: string | null;
  currentVstdate: string | null;
  lastMessage: string | null;
  error: string | null;
}

const formatDuration = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m} นาที ${rem} วินาที` : `${rem} วินาที`;
};

const formatAuthenStatusLabel = (status: string) => {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'updated') return 'อัปเดตแล้ว';
  if (normalized === 'skipped') return 'ข้าม';
  if (normalized === 'duplicate' || normalized === 'not_found' || normalized === 'notfound') return 'ไม่พบ';
  if (normalized === 'error') return 'ผิดพลาด';
  return status || '-';
};

export const AuthenSyncPage: React.FC = () => {
  const [settings, setSettings] = useState<NhsoAuthenSettings>({ environment: 'prd', token: '', apiBaseUrl: 'https://authenucws.nhso.go.th', maxDays: 0 });
  const [startDate, setStartDate] = useState(formatLocalDateDaysAgo(4));
  const [endDate, setEndDate] = useState(formatLocalDateInput());
  const [saving, setSaving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [retryNotFound, setRetryNotFound] = useState(false);
  const [rightGroups, setRightGroups] = useState<AuthenRightGroup[]>(['UCS']);
  const [logsLoading, setLogsLoading] = useState(false);
  const [jobStatus, setJobStatus] = useState<AuthenSyncStatus | null>(null);
  const [logs, setLogs] = useState<AuthenLogRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const wasRunningRef = useRef(false);
  const pollTickRef = useRef(0);

  const syncing = Boolean(jobStatus?.running);

  const fetchLogs = async (showSpinner = false) => {
    try {
      if (showSpinner) setLogsLoading(true);
      const logsRes = await fetch('/api/nhso/authen/logs?limit=100');
      const logsJson = await logsRes.json();
      if (logsJson?.success) setLogs(logsJson.data || []);
    } catch {
      // ignore background log refresh errors
    } finally {
      if (showSpinner) setLogsLoading(false);
    }
  };

  const loadData = async () => {
    try {
      setLogsLoading(true);
      const [settingsRes, logsRes, statusRes] = await Promise.all([
        fetch('/api/config/nhso-authen-settings'),
        fetch('/api/nhso/authen/logs?limit=100'),
        fetch('/api/nhso/authen/status'),
      ]);
      const settingsJson = await settingsRes.json();
      const logsJson = await logsRes.json();
      const statusJson = await statusRes.json().catch(() => null);
      if (settingsJson?.success) setSettings(settingsJson.data || {});
      if (logsJson?.success) setLogs(logsJson.data || []);
      if (statusJson?.success && statusJson.status) {
        const st = statusJson.status as AuthenSyncStatus;
        if (st.running || st.startedAt) {
          setJobStatus(st);
          wasRunningRef.current = Boolean(st.running);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูล Authen ไม่สำเร็จ');
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    if (!syncing) return;
    pollTickRef.current = 0;

    const timer = window.setInterval(async () => {
      try {
        pollTickRef.current += 1;
        const statusRes = await fetch('/api/nhso/authen/status');
        const statusJson = await statusRes.json();
        if (!statusJson?.success || !statusJson.status) return;
        const st = statusJson.status as AuthenSyncStatus;
        setJobStatus(st);

        if (pollTickRef.current % 3 === 0 || !st.running) {
          void fetchLogs(false);
        }

        if (wasRunningRef.current && !st.running) {
          wasRunningRef.current = false;
          setStopping(false);
          if (st.error) {
            setError(st.error);
          } else if (st.cancelled) {
            setSuccess(`หยุดการนำเข้าแล้ว (ดำเนินการไป ${st.processed.toLocaleString()}/${st.total.toLocaleString()} รายการ · อัปเดต ${st.updated.toLocaleString()})`);
          } else {
            setSuccess(`Sync Authen Code เสร็จสิ้น (${st.processed.toLocaleString()}/${st.total.toLocaleString()} รายการ · อัปเดต ${st.updated.toLocaleString()})`);
          }
          void fetchLogs(false);
        }
      } catch {
        // retry on next tick
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [syncing]);

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);
      setSuccess(null);
      const response = await fetch('/api/config/nhso-authen-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'บันทึก token ไม่สำเร็จ');
      setSuccess('บันทึก NHSO token และค่าการเชื่อมต่อเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกข้อมูลไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    try {
      setError(null);
      setSuccess(null);
      const response = await fetch('/api/nhso/authen/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate, endDate, async: true, retryNotFound, rightGroups }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        if (json?.status) {
          setJobStatus(json.status);
          wasRunningRef.current = Boolean(json.status.running);
        }
        throw new Error(json.error || 'Sync authen ไม่สำเร็จ');
      }
      if (json.status) {
        setJobStatus(json.status);
        wasRunningRef.current = Boolean(json.status.running);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync authen ไม่สำเร็จ');
    }
  };

  const handleStop = async () => {
    try {
      setStopping(true);
      const response = await fetch('/api/nhso/authen/stop', { method: 'POST' });
      const json = await response.json().catch(() => null);
      if (json?.status) setJobStatus(json.status);
    } catch {
      setStopping(false);
    }
  };

  const toggleRightGroup = (group: AuthenRightGroup) => {
    setRightGroups((prev) => (prev.includes(group) ? prev.filter((item) => item !== group) : [...prev, group]));
  };

  const maskedToken = settings.token
    ? settings.token.length > 10
      ? `${settings.token.slice(0, 6)}...${settings.token.slice(-4)}`
      : settings.token
    : 'ยังไม่ได้ตั้งค่า';

  const progressPercent = jobStatus && jobStatus.total > 0
    ? Math.min(100, (jobStatus.processed / jobStatus.total) * 100)
    : jobStatus?.running
      ? 0
      : 100;

  const elapsedSec = jobStatus?.startedAt
    ? ((jobStatus.finishedAt ? new Date(jobStatus.finishedAt).getTime() : Date.now()) - new Date(jobStatus.startedAt).getTime()) / 1000
    : 0;
  const remainingSec =
    jobStatus?.running && jobStatus.processed > 0 && jobStatus.total > jobStatus.processed
      ? (elapsedSec / jobStatus.processed) * (jobStatus.total - jobStatus.processed)
      : null;

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">🪪 นำเข้า Authen Code</h1>
        <p className="page-subtitle">
          ดึงเลขยืนยันตัวตนจาก NHSO แล้วอัปเดตเข้า <code>visit_pttype.auth_code</code> และ <code>authenhos.claim_code</code> พร้อมเก็บ log ไว้ในฐาน <code>repstminv</code>
        </p>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="alert alert-info" style={{ marginBottom: 16 }}>
            <span>ℹ️</span>
            <span>รองรับการนำเข้า Authen Code ได้ทุกช่วงวันที่แบบไม่จำกัดจำนวนวัน พร้อมแสดงความคืบหน้าแบบเรียลไทม์และระบบหน่วงเวลาอัตโนมัติ</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>สถานะ Token</div>
              <div style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.8 }}>
                <div>Environment: <strong>{(settings.environment || 'prd').toUpperCase()}</strong></div>
                <div>Token ปัจจุบัน: <strong>{maskedToken}</strong></div>
                <div>Base URL: <strong>{settings.apiBaseUrl || '-'}</strong></div>
              </div>
            </div>
            {jobStatus && (
              <div className="card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontWeight: 700 }}>
                    {jobStatus.running ? '⏳ กำลังนำเข้า Authen Code' : jobStatus.cancelled ? '⏹ หยุดการนำเข้าแล้ว' : '✅ ผลการ sync ล่าสุด'}
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {jobStatus.startDate && jobStatus.endDate ? `${jobStatus.startDate} ถึง ${jobStatus.endDate}` : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span className="badge badge-info">คืบหน้า {jobStatus.processed.toLocaleString()} / {jobStatus.total.toLocaleString()}</span>
                  <span className="badge badge-success">อัปเดต {jobStatus.updated.toLocaleString()}</span>
                  <span className="badge badge-warning">ข้าม {jobStatus.skipped.toLocaleString()}</span>
                  <span className="badge badge-primary">ไม่พบ {jobStatus.duplicates.toLocaleString()}</span>
                  <span className="badge badge-danger">ผิดพลาด {jobStatus.errors.toLocaleString()}</span>
                </div>
                <div style={{ background: '#e2e8f0', borderRadius: 999, height: 10, overflow: 'hidden', marginBottom: 8 }}>
                  <div
                    style={{
                      width: `${progressPercent.toFixed(1)}%`,
                      height: '100%',
                      background: jobStatus.running
                        ? 'linear-gradient(90deg, #2563eb 0%, #0ea5e9 100%)'
                        : jobStatus.error
                          ? '#ef4444'
                          : '#10b981',
                      transition: 'width 0.4s ease',
                    }}
                  />
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <span>
                    <strong>{progressPercent.toFixed(1)}%</strong>
                    {jobStatus.currentVstdate ? ` · วันที่กำลังตรวจ: ${jobStatus.currentVstdate}` : ''}
                    {jobStatus.currentVn ? ` · VN: ${jobStatus.currentVn}` : ''}
                  </span>
                  <span>
                    ใช้เวลา {formatDuration(elapsedSec)}
                    {remainingSec != null ? ` · เหลือประมาณ ${formatDuration(remainingSec)}` : ''}
                  </span>
                </div>
                {Boolean(jobStatus.rightGroups?.length) && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                    สิทธิที่ตรวจ: <strong>{jobStatus.rightGroups?.map(formatRightGroup).join(', ')}</strong>
                  </div>
                )}
                {jobStatus.lastMessage && (
                  <div style={{ fontSize: 12, color: 'var(--text-primary)', marginTop: 6 }}>
                    {jobStatus.lastMessage}
                  </div>
                )}
              </div>
            )}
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
              <label className="form-label">NHSO API Base URL</label>
              <input className="form-control" value={settings.apiBaseUrl || ''} onChange={(e) => setSettings((prev) => ({ ...prev, apiBaseUrl: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">ช่วงวันที่นำเข้า</label>
              <input className="form-control" type="text" value="ไม่จำกัดจำนวนวัน" disabled />
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 16 }}>
            <label className="form-label">NHSO Token</label>
            <textarea
              className="form-control"
              rows={3}
              value={settings.token || ''}
              onChange={(e) => setSettings((prev) => ({ ...prev, token: e.target.value }))}
              placeholder="วาง token key ของ NHSO ที่นี่"
              style={{ fontFamily: 'monospace' }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="form-group">
              <label className="form-label">วันที่เริ่มต้น</label>
              <input className="form-control" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} disabled={syncing} />
            </div>
            <div className="form-group">
              <label className="form-label">วันที่สิ้นสุด</label>
              <input className="form-control" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} disabled={syncing} />
            </div>
          </div>

          <fieldset style={{ border: 0, padding: 0, margin: '0 0 14px' }} disabled={syncing}>
            <legend className="form-label" style={{ padding: 0 }}>สิทธิที่ต้องการตรวจ</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px' }}>
              {RIGHT_GROUP_OPTIONS.map((option) => (
                <label key={option.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: syncing ? 'not-allowed' : 'pointer', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={rightGroups.includes(option.value)}
                    onChange={() => toggleRightGroup(option.value)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            <div style={{ fontSize: 12, color: rightGroups.length ? 'var(--text-muted)' : '#b91c1c', marginTop: 6 }}>
              {rightGroups.length
                ? 'ตรวจเฉพาะ visit ที่ใช้สิทธิที่เลือกและยังไม่มี Authen Code'
                : 'กรุณาเลือกสิทธิอย่างน้อย 1 กลุ่ม'}
            </div>
          </fieldset>

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: syncing ? 'not-allowed' : 'pointer', fontSize: 13 }}>
              <input
                type="checkbox"
                checked={retryNotFound}
                disabled={syncing}
                onChange={(e) => setRetryNotFound(e.target.checked)}
              />
              <span>🔁 <strong>ตรวจซ้ำรายการที่เคยไม่พบ (NOTFOUND)</strong> — ใช้เมื่อห้องบัตรเพิ่งขอ Authen ย้อนหลังให้ผู้ป่วย</span>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={handleSave} disabled={saving || syncing}>
              {saving ? 'กำลังบันทึก...' : '💾 บันทึกค่าเชื่อมต่อ'}
            </button>
            <button className="btn btn-primary" onClick={handleSync} disabled={saving || syncing || rightGroups.length === 0}>
              {syncing
                ? `⏳ กำลัง Sync (${jobStatus?.processed || 0}/${jobStatus?.total || 0})...`
                : 'เริ่มนำเข้า Authen Code'}
            </button>
            {syncing && (
              <button className="btn btn-danger" onClick={handleStop} disabled={stopping || Boolean(jobStatus?.cancelRequested)}>
                {stopping || jobStatus?.cancelRequested ? 'กำลังหยุด...' : '⏹ หยุดการนำเข้า'}
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <div className="alert alert-danger" style={{ marginBottom: 16 }}><span>⚠️</span><span>{error}</span></div>}
      {success && <div className="alert alert-success" style={{ marginBottom: 16 }}><span>✅</span><span>{success}</span></div>}

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="card-title">ประวัติการนำเข้า Authen</div>
            <span className="badge badge-info">{logsLoading ? 'กำลังโหลด...' : `${logs.length.toLocaleString()} รายการ`}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '5px 12px', fontSize: 12 }}
            onClick={() => void fetchLogs(true)}
            disabled={logsLoading}
          >
            {logsLoading ? '⏳ กำลังโหลด...' : '↻ รีเฟรชประวัติ'}
          </button>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {logs.length > 0 ? (
            <div className="modal-table-wrap" style={{ maxHeight: '58vh', overflow: 'auto' }}>
              <table className="data-table long-id-table long-id-table--authen">
                <thead>
                  <tr>
                    <th>VN</th>
                    <th>CID</th>
                    <th>สิทธิ</th>
                    <th>Claim Code</th>
                    <th>สถานะ</th>
                    <th>ข้อความ</th>
                    <th>เวลา</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={row.id}>
                      <td className="table-cell-nowrap workflow-id-cell">{row.vn}</td>
                      <td className="table-cell-nowrap workflow-id-cell">{row.cid || '-'}</td>
                      <td className="table-cell-nowrap" title={row.pttype_name || undefined}>{formatRightGroup(row.right_group)}</td>
                      <td className="table-cell-nowrap workflow-code-cell">{row.claim_code || '-'}</td>
                      <td className="table-cell-nowrap">
                        <span className={`badge ${row.status === 'updated' ? 'badge-success' : row.status === 'error' ? 'badge-danger' : 'badge-warning'}`}>
                          {formatAuthenStatusLabel(row.status)}
                        </span>
                      </td>
                      <td className="long-message-cell">{row.message || '-'}</td>
                      <td className="table-cell-nowrap workflow-code-cell">{row.synced_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>ยังไม่มีประวัติการนำเข้า Authen</div>
          )}
        </div>
      </div>
    </div>
  );
};
