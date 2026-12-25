import React, { useEffect, useMemo, useState } from 'react';

interface LookupResult {
  transaction_uid: string;
  response_status?: number;
  response_message?: string;
  response_message_th?: string;
}

interface FdhApiSettings {
  environment?: 'prd' | 'uat';
  hcode?: string;
  username?: string;
}

const postJson = async (url: string, body: unknown, fallback: string) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error || fallback);
  return json;
};

/** ดึงสถานะด้วย transaction_uid; ขอ token ให้อัตโนมัติ เว้นแต่ผู้ใช้วาง token เอง */
export const FdhTransactionLookup: React.FC = () => {
  const [settings, setSettings] = useState<FdhApiSettings>({});
  const [environment, setEnvironment] = useState<'prd' | 'uat'>('prd');
  const [uidText, setUidText] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [busy, setBusy] = useState<'lookup' | 'test' | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [results, setResults] = useState<LookupResult[]>([]);

  useEffect(() => {
    fetch('/api/config/fdh-api-settings')
      .then((response) => response.json())
      .then((json) => {
        if (!json?.data) return;
        setSettings(json.data);
        setEnvironment(json.data.environment === 'uat' ? 'uat' : 'prd');
      })
      .catch(() => setMessage({ type: 'error', text: 'อ่านค่าเชื่อมต่อ FDH ไม่สำเร็จ' }));
  }, []);

  const uids = useMemo(() => [...new Set(uidText.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))], [uidText]);

  const requestToken = async () => {
    const json = await postJson('/api/fdh/request-token', { environment }, 'เชื่อมต่อ FDH ไม่สำเร็จ');
    const token = String(json.token || '').trim();
    if (!token) throw new Error('FDH ไม่ได้ส่ง token กลับมา');
    return token;
  };

  const run = async (kind: 'lookup' | 'test', work: () => Promise<string>) => {
    try {
      setBusy(kind);
      setMessage(null);
      setMessage({ type: 'success', text: await work() });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'ทำรายการไม่สำเร็จ' });
    } finally {
      setBusy(null);
    }
  };

  const lookup = () => run('lookup', async () => {
    setResults([]);
    const json = await postJson('/api/fdh/import-status', {
      jwtToken: manualToken.trim() || await requestToken(),
      hcode: settings.hcode,
      environment,
      transactionUids: uids,
    }, 'ดึงสถานะจาก FDH ไม่สำเร็จ');
    const data: LookupResult[] = json.data || [];
    setResults(data);
    const ok = data.filter((item) => item.response_status === 200).length;
    return `ตรวจ ${data.length.toLocaleString('th-TH')} รายการ สำเร็จ ${ok.toLocaleString('th-TH')} รายการ`;
  });

  return (
    <>
      <div className="fdhs-form">
        <label className="fdhs-field">
          <span>Transaction UID (บรรทัดละ 1 รายการ)</span>
          <textarea rows={5} value={uidText} onChange={(event) => setUidText(event.target.value)} />
        </label>
        <div className="fdhs-actions">
          <button type="button" className="fdhs-button is-primary" disabled={busy !== null || uids.length === 0} onClick={() => void lookup()}>
            {busy === 'lookup' ? 'กำลังดึง…' : uids.length ? `ดึงสถานะ ${uids.length.toLocaleString('th-TH')} รายการ` : 'ดึงสถานะ'}
          </button>
          <button type="button" className="fdhs-button" disabled={busy !== null} onClick={() => void run('test', async () => { await requestToken(); return 'เชื่อมต่อ FDH ได้ปกติ'; })}>
            {busy === 'test' ? 'กำลังทดสอบ…' : 'ทดสอบการเชื่อมต่อ'}
          </button>
        </div>
        <details className="fdhs-details">
          <summary>ตั้งค่าการเชื่อมต่อ</summary>
          <div>
            <p>รหัสโรงพยาบาล {settings.hcode || '-'} · ผู้ใช้ {settings.username || '-'} (แก้ได้ที่หน้าตั้งค่าระบบ)</p>
            <label className="fdhs-field">
              <span>ระบบปลายทาง</span>
              <select value={environment} onChange={(event) => setEnvironment(event.target.value as 'prd' | 'uat')}>
                <option value="prd">ใช้งานจริง</option>
                <option value="uat">ทดสอบ (UAT)</option>
              </select>
            </label>
            <label className="fdhs-field">
              <span>JWT token (เว้นว่างไว้ ระบบจะขอให้เอง)</span>
              <textarea rows={3} value={manualToken} onChange={(event) => setManualToken(event.target.value)} />
            </label>
          </div>
        </details>
      </div>
      {message && <p className={`fdhs-message is-${message.type}`} role="status">{message.text}</p>}
      {results.length > 0 && (
        <div className="fdhs-table-wrap">
          <table className="fdhs-table">
            <thead><tr><th>Transaction UID</th><th>สถานะ</th></tr></thead>
            <tbody>
              {results.map((item) => (
                <tr key={item.transaction_uid}>
                  <td data-label="UID"><span className="fdhs-code">{item.transaction_uid}</span></td>
                  <td data-label="สถานะ"><span className={`fdhs-pill is-${item.response_status === 200 ? 'success' : item.response_status === 404 ? 'missing' : 'error'}`}>{item.response_message_th || item.response_message || item.response_status || '-'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};
