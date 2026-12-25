import { useEffect, useState } from 'react';
import { loadHospitalProfile, refreshHospitalProfile, type HospitalProfile, type NetworkUnit } from '../hooks/useHospitalProfile';
import { EMPTY_PPFS, type PpfsFigures } from '../utils/ppfsCost';

type NumberKey = 'triferdine_qty' | 'triferdine_paid' | 'folic_qty' | 'folic_paid';
const NUMBER_FIELDS: Array<{ key: NumberKey; label: string }> = [
  { key: 'triferdine_qty', label: 'Triferdine (ครั้ง)' },
  { key: 'triferdine_paid', label: 'Triferdine (บาท)' },
  { key: 'folic_qty', label: 'Folic (ครั้ง)' },
  { key: 'folic_paid', label: 'Folic (บาท)' },
];

export function HospitalNetworkSettings() {
  const [profile, setProfile] = useState<HospitalProfile | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    refreshHospitalProfile();
    loadHospitalProfile()
      .then((data) => { if (active) setProfile(data); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'อ่านข้อมูลเครือข่ายไม่สำเร็จ'); });
    return () => { active = false; };
  }, []);

  if (!profile) return <section className="settings-section"><h3>เครือข่ายหน่วยบริการ (รพ.สต.)</h3><p role={error ? 'alert' : undefined}>{error || 'กำลังโหลด...'}</p></section>;

  const { network } = profile;
  const setNetwork = (patch: Partial<HospitalProfile['network']>) => {
    setMessage('');
    setProfile({ ...profile, network: { ...network, ...patch } });
  };
  const setUnit = (index: number, patch: Partial<NetworkUnit>) =>
    setNetwork({ units: network.units.map((unit, i) => (i === index ? { ...unit, ...patch } : unit)) });

  const save = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/config/hospital-profile/network', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(network),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'บันทึกไม่สำเร็จ');
      refreshHospitalProfile();
      setProfile({ ...profile, network: json.data, networkSource: 'database' });
      setMessage('บันทึกเครือข่ายหน่วยบริการแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const ppfsCells = (label: string, ppfs: PpfsFigures, onChange: (next: PpfsFigures) => void) => NUMBER_FIELDS.map(({ key, label: field }) => (
    <td key={key}>
      <input type="number" min="0" step={key.endsWith('_paid') ? '0.01' : '1'} style={{ width: '8rem' }} aria-label={`${field} ${label}`}
        value={ppfs[key]} onChange={(event) => onChange({ ...ppfs, [key]: Number(event.target.value) })} />
    </td>
  ));

  return <section className="settings-section">
    <h3>เครือข่ายหน่วยบริการ (รพ.สต.)</h3>
    <p className="settings-section-description">
      ใช้ในหน้า H-Sub, สมุนไพร/จ่ายเงิน รพ.สต. และต้นทุนต่อหน่วย ยอด PPFS คัดลอกจากรายงาน PPFS MIS ของเขต ส่วนการเชื่อมต่อฐานข้อมูลตั้งที่หน้าสมุนไพร รพ.สต.
    </p>
    {profile.networkSource === 'legacy' && <p className="settings-section-description"><strong>กำลังใช้ค่าเดิมที่ติดมากับโปรแกรม กดบันทึกเพื่อเก็บลงฐานข้อมูล</strong></p>}
    {profile.networkSource === 'empty' && <p className="settings-section-description"><strong>ยังไม่ได้กำหนดเครือข่าย กดเพิ่มหน่วยบริการ</strong></p>}
    <div className="form-group">
      <label htmlFor="network-ppfs-url">ลิงก์รายงาน PPFS MIS ของเขต</label>
      <input id="network-ppfs-url" type="text" value={network.ppfs_url_template} placeholder="https://.../hcode.php?hcode={hcode}"
        onChange={(event) => setNetwork({ ppfs_url_template: event.target.value })} />
      <small>ใช้ {'{hcode}'} แทนรหัสหน่วยบริการ เว้นว่างได้</small>
    </div>
    <div style={{ overflowX: 'auto' }}>
      <table>
        <thead><tr><th>รหัส</th><th>ชื่อหน่วยบริการ</th>{NUMBER_FIELDS.map((field) => <th key={field.key}>{field.label}</th>)}<th>หมายเหตุ</th><th /></tr></thead>
        <tbody>
          <tr>
            <td><strong>{profile.hospital.code || '-'}</strong></td>
            <td>{profile.hospital.name || '-'} (แม่ข่าย)</td>
            {ppfsCells('แม่ข่าย', network.main_ppfs, (main_ppfs) => setNetwork({ main_ppfs }))}
            <td><input type="text" aria-label="หมายเหตุ แม่ข่าย" value={network.main_ppfs.note} onChange={(event) => setNetwork({ main_ppfs: { ...network.main_ppfs, note: event.target.value } })} /></td>
            <td />
          </tr>
          {network.units.map((unit, index) => <tr key={index}>
            <td><input type="text" inputMode="numeric" maxLength={5} style={{ width: '5rem' }} aria-label={`รหัสหน่วยบริการ ลำดับ ${index + 1}`} value={unit.code} onChange={(event) => setUnit(index, { code: event.target.value.trim() })} /></td>
            <td><input type="text" style={{ minWidth: '14rem' }} aria-label={`ชื่อหน่วยบริการ ลำดับ ${index + 1}`} value={unit.name} onChange={(event) => setUnit(index, { name: event.target.value })} /></td>
            {ppfsCells(`ลำดับ ${index + 1}`, unit.ppfs, (ppfs) => setUnit(index, { ppfs }))}
            <td><input type="text" aria-label={`หมายเหตุ ลำดับ ${index + 1}`} value={unit.ppfs.note} onChange={(event) => setUnit(index, { ppfs: { ...unit.ppfs, note: event.target.value } })} /></td>
            <td><button type="button" className="btn btn-secondary" onClick={() => setNetwork({ units: network.units.filter((_, i) => i !== index) })}>เอาออก</button></td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" className="btn btn-secondary" onClick={() => setNetwork({ units: [...network.units, { code: '', name: '', ppfs: { ...EMPTY_PPFS } }] })}>+ เพิ่มหน่วยบริการ</button>
      <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'กำลังบันทึก...' : 'บันทึกเครือข่าย'}</button>
      {message && <span role="status">{message}</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  </section>;
}
