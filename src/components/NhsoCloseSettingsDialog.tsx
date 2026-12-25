import React, { useEffect, useRef, useState } from 'react';

export interface NhsoCloseSettings {
  environment: 'prd' | 'uat';
  token: string;
  apiBaseUrl: string;
  sourceId: string;
  claimServiceCode: string;
  recorderPid: string;
  maxDays: number;
  autoCloseEnabled: boolean;
  autoCloseDelayMinutes: number;
  autoCloseIntervalMinutes: number;
  autoCloseScope: 'all' | 'dressing_injection_only';
}

interface TokenTestResult {
  responseStatus?: number;
  errorMessage?: string;
  tokenLooksInvalid?: boolean;
}

interface Props {
  settings: NhsoCloseSettings;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const clampNumber = (value: string, min: number, max: number, fallback: number) =>
  Math.min(max, Math.max(min, Number(value) || fallback));

export const NhsoCloseSettingsDialog: React.FC<Props> = ({ settings, onClose, onSaved }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // ไม่นำค่าลับที่ปิดบังไว้มาใส่ในช่อง: เว้นว่าง = ใช้ค่าเดิมที่บันทึกไว้
  const [draft, setDraft] = useState<NhsoCloseSettings>({ ...settings, token: '', recorderPid: '' });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const set = <K extends keyof NhsoCloseSettings>(key: K, value: NhsoCloseSettings[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      setSaving(true);
      setMessage(null);
      const response = await fetch('/api/config/nhso-close-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'บันทึกการตั้งค่าไม่สำเร็จ');
      await onSaved();
      setDraft((previous) => ({ ...previous, token: '', recorderPid: '' }));
      setMessage({ kind: 'success', text: 'บันทึกการตั้งค่าแล้ว' });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'บันทึกการตั้งค่าไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestToken = async () => {
    try {
      setTesting(true);
      setMessage(null);
      const response = await fetch('/api/nhso/close/test-token', { method: 'POST' });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'ทดสอบ token ไม่สำเร็จ');
      const result = (json.data || {}) as TokenTestResult;
      const detail = [result.responseStatus ? `HTTP ${result.responseStatus}` : '', result.errorMessage || ''].filter(Boolean).join(' · ');
      const serverFailed = Number(result.responseStatus || 0) >= 500;
      setMessage(result.tokenLooksInvalid
        ? { kind: 'error', text: `สปสช. ไม่ยอมรับ token นี้ (${detail})` }
        : serverFailed
          ? { kind: 'error', text: `ระบบ สปสช. ขัดข้อง ยังสรุปผล token ไม่ได้ (${detail})` }
          : { kind: 'success', text: `สปสช. ไม่ได้ปฏิเสธ token (${detail || 'ไม่มีข้อความตอบกลับ'})` });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'ทดสอบ token ไม่สำเร็จ' });
    } finally {
      setTesting(false);
    }
  };

  const busy = saving || testing;

  return (
    <dialog ref={dialogRef} className="nclose-dialog nclose-drawer" aria-labelledby="nclose-settings-title" onClose={onClose}>
      <form className="nclose-drawer-form" onSubmit={handleSave}>
        <header className="nclose-dialog-head">
          <h2 id="nclose-settings-title">ตั้งค่าการปิดสิทธิ</h2>
          <button type="button" className="nclose-icon-button" onClick={() => dialogRef.current?.close()} aria-label="ปิดหน้าต่างตั้งค่า">×</button>
        </header>

        <div className="nclose-drawer-body">
          <section>
            <h3>ปิดสิทธิอัตโนมัติ</h3>
            <label className="nclose-switch">
              <input type="checkbox" checked={draft.autoCloseEnabled} onChange={(event) => set('autoCloseEnabled', event.target.checked)} />
              <span>
                <strong>เปิดใช้งาน</strong>
                <small>เมื่อบันทึกแล้ว ระบบจะส่งรายการเข้า สปสช. เองโดยไม่ถามยืนยัน</small>
              </span>
            </label>
            <label className="nclose-field">
              <span>เคสที่ให้ส่ง</span>
              <select value={draft.autoCloseScope} onChange={(event) => set('autoCloseScope', event.target.value as NhsoCloseSettings['autoCloseScope'])}>
                <option value="all">ทุกเคส OPD (ส่งล้างแผล/ฉีดยาก่อน)</option>
                <option value="dressing_injection_only">เฉพาะล้างแผล/ฉีดยาที่ไม่พบแพทย์</option>
              </select>
            </label>
            <div className="nclose-field-pair">
              <label className="nclose-field">
                <span>รอหลังเสร็จบริการ (นาที)</span>
                <input type="number" min={1} max={120} defaultValue={draft.autoCloseDelayMinutes} onChange={(event) => set('autoCloseDelayMinutes', clampNumber(event.target.value, 1, 120, 20))} />
              </label>
              <label className="nclose-field">
                <span>ตรวจทุก (นาที)</span>
                <input type="number" min={1} max={60} defaultValue={draft.autoCloseIntervalMinutes} onChange={(event) => set('autoCloseIntervalMinutes', clampNumber(event.target.value, 1, 60, 3))} />
              </label>
            </div>
            <p className="nclose-hint">เคสล้างแผล/ฉีดยาใช้เวลารอ 20 นาทีเสมอ</p>
          </section>

          <section>
            <h3>การเชื่อมต่อ สปสช.</h3>
            <label className="nclose-field">
              <span>โหมด</span>
              <select value={draft.environment} onChange={(event) => set('environment', event.target.value as 'prd' | 'uat')}>
                <option value="prd">ใช้งานจริง</option>
                <option value="uat">ทดสอบ (UAT)</option>
              </select>
              {draft.environment === 'uat' && <small>ต้องเปลี่ยน Endpoint เป็นของระบบทดสอบด้วย ระบบจะไม่ส่งหาก Endpoint ยังเป็นระบบจริง</small>}
            </label>
            <label className="nclose-field">
              <span>Endpoint</span>
              <input type="url" required value={draft.apiBaseUrl} onChange={(event) => set('apiBaseUrl', event.target.value)} />
            </label>
            <label className="nclose-field">
              <span>Token</span>
              <input type="password" autoComplete="new-password" value={draft.token} onChange={(event) => set('token', event.target.value)} placeholder={settings.token ? 'บันทึกไว้แล้ว เว้นว่างเพื่อใช้ค่าเดิม' : 'ยังไม่ได้ตั้งค่า'} />
            </label>
            <label className="nclose-field">
              <span>เลขบัตรประชาชนผู้บันทึก</span>
              <input type="password" inputMode="numeric" autoComplete="off" pattern="\d{13}" title="ตัวเลข 13 หลัก" value={draft.recorderPid} onChange={(event) => set('recorderPid', event.target.value.trim())} placeholder={settings.recorderPid ? 'บันทึกไว้แล้ว เว้นว่างเพื่อใช้ค่าเดิม' : 'ยังไม่ได้ตั้งค่า'} />
            </label>
            <div className="nclose-field-pair">
              <label className="nclose-field">
                <span>Source ID</span>
                <input value={draft.sourceId} onChange={(event) => set('sourceId', event.target.value)} />
              </label>
              <label className="nclose-field">
                <span>Claim Service Code</span>
                <input value={draft.claimServiceCode} onChange={(event) => set('claimServiceCode', event.target.value)} />
              </label>
            </div>
            <label className="nclose-field">
              <span>ดูย้อนหลังได้สูงสุด (วัน)</span>
              <input type="number" min={1} max={10} defaultValue={draft.maxDays} onChange={(event) => set('maxDays', clampNumber(event.target.value, 1, 10, 4))} />
            </label>
            <div className="nclose-test-row">
              <button type="button" className="nclose-button" onClick={handleTestToken} disabled={busy}>{testing ? 'กำลังทดสอบ…' : 'ทดสอบ token ที่บันทึกไว้'}</button>
              <small>ส่งรายการสมมติที่ไม่มีผู้ป่วยไปยัง Endpoint</small>
            </div>
          </section>
        </div>

        <footer className="nclose-dialog-foot">
          {message && <p className={`nclose-inline-message is-${message.kind}`} role="status">{message.text}</p>}
          <button type="button" className="nclose-button" onClick={() => dialogRef.current?.close()}>ปิด</button>
          <button type="submit" className="nclose-button is-primary" disabled={busy}>{saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        </footer>
      </form>
    </dialog>
  );
};
