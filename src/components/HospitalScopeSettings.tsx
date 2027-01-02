import { useEffect, useState } from 'react';

const SITE_CODE_FIELDS = [
  ['self_pay_pttypes', 'สิทธิ์ชำระเงินเอง (ไม่ปิดสิทธิ สปสช. และเป็น UUC 2)', '10, 83'],
  ['dialysis_pttypes', 'สิทธิ์บริการฟอกไต (UUC 2 ในแฟ้ม OPD)', '93'],
  ['own_uc_pttypes', 'สิทธิ์บัตรทองในเครือข่ายของโรงพยาบาล (ใช้คู่กับใบส่งต่อ)', '71, 72, 77'],
  ['sss_out_pttypes', 'สิทธิ์ประกันสังคมนอกเครือข่าย', '32, 35'],
  ['government_pttypes', 'สิทธิ์ข้าราชการ/อปท. เพิ่มเติม สำหรับรายงานตรวจสุขภาพ', '20, 21'],
  ['dialysis_deps', 'รหัสห้องไตเทียม (depcode)', '060'],
  ['dental_deps', 'รหัสห้องทันตกรรม (depcode)', '005'],
  ['thai_med_deps', 'รหัสห้องแพทย์แผนไทย (depcode)', '025'],
  ['physio_deps', 'รหัสห้องกายภาพบำบัด (depcode)', '012'],
] as const;

export function HospitalScopeSettings({ settings, onChange }: {
  settings: { uc_walkin_pttypes?: string[]; uc_walkin_icode?: string; pcu_village_ids?: string[]; tb_report?: { drug_icodes?: string; afb_item_codes?: string; clinic?: string }; site_codes?: Record<string, string | string[]> };
  onChange: (path: string[], value: unknown) => void;
}) {
  const [options, setOptions] = useState<{ villages: Array<{ village_id: string; village_moo: string; village_name: string; address_id: string }>; pttypes: Array<{ pttype: string; name: string }> }>({ villages: [], pttypes: [] });
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    fetch('/api/config/hospital-options').then(response => response.json()).then(result => {
      if (!result.success) throw new Error(result.error);
      if (active) setOptions(result);
    }).catch(() => { if (active) setError('อ่านรายการสิทธิ์/หมู่บ้านไม่ได้ กรุณาตรวจการเชื่อมต่อ HIS'); });
    return () => { active = false; };
  }, []);
  const toggle = (key: 'uc_walkin_pttypes' | 'pcu_village_ids', id: string, checked: boolean) => {
    const current = settings[key] || [];
    onChange([key], checked ? [...new Set([...current, id])] : current.filter(value => value !== id));
  };
  return <section className="settings-section hospital-scope-settings">
    <h3>ขอบเขตบริการของโรงพยาบาล</h3>
    {error && <p role="alert">{error}</p>}
    <p className="settings-section-description">เลือกสิทธิ์ UC นอก CUP ในจังหวัดสำหรับ WALKIN ตามรหัสของโรงพยาบาล เช่น 40/41 หรือ 50/51 แล้วบันทึกการตั้งค่า</p>
    <div className="hospital-scope-options">{options.pttypes.map(item => <label key={item.pttype}>
      <input type="checkbox" checked={(settings.uc_walkin_pttypes || []).includes(String(item.pttype))}
        onChange={event => toggle('uc_walkin_pttypes', String(item.pttype), event.target.checked)} /> {item.pttype} — {item.name}
    </label>)}</div>
    <div className="form-group"><label htmlFor="hospital-walkin-icode">รหัสรายการ WALKIN (icode จาก HIS)</label>
      <input id="hospital-walkin-icode" type="text" value={settings.uc_walkin_icode || ''} onChange={event => onChange(['uc_walkin_icode'], event.target.value.trim())} placeholder="ระบุ icode ของโรงพยาบาล" />
    </div>
    <p className="settings-section-description">หมู่บ้านในเขตรับผิดชอบ: เลือกจาก village เพื่อใช้ในรายงาน PCU</p>
    <div className="hospital-scope-options">{options.villages.map(item => <label key={item.village_id}>
      <input type="checkbox" checked={(settings.pcu_village_ids || []).includes(String(item.village_id))}
        onChange={event => toggle('pcu_village_ids', String(item.village_id), event.target.checked)} /> หมู่ {item.village_moo} {item.village_name} ({item.address_id})
    </label>)}</div>
    <p className="settings-section-description">รายงานวัณโรคปอด: ใช้รหัสภายใน HIS ของโรงพยาบาล (เว้นว่างทั้งสามช่อง = ใช้ค่าเดิมหรือยังไม่เปิดใช้)</p>
    {([
      ['drug_icodes', 'รหัสยาวัณโรค (icode คั่นด้วยจุลภาค)'],
      ['afb_item_codes', 'รหัสแล็บ AFB (lab_items_code คั่นด้วยจุลภาค)'],
      ['clinic', 'รหัสคลินิกวัณโรค (clinic)'],
    ] as const).map(([key, label]) => <div className="form-group" key={key}>
      <label htmlFor={`hospital-tb-${key}`}>{label}</label>
      <input id={`hospital-tb-${key}`} type="text" value={settings.tb_report?.[key] || ''} onChange={event => onChange(['tb_report', key], event.target.value)} />
    </div>)}
    <h4>รหัสสิทธิ์และห้องตรวจของโรงพยาบาล</h4>
    <p className="settings-section-description">รหัสเหล่านี้แต่ละโรงพยาบาลตั้งไม่เหมือนกัน ใช้กับการส่งออก 16 แฟ้ม ปิดสิทธิ ประกันสังคม ไตเทียม และแดชบอร์ดผู้บริหาร ใส่หลายรหัสได้ คั่นด้วยจุลภาค ช่องที่เว้นว่าง: โรงพยาบาลที่ใช้ระบบอยู่เดิมใช้ค่าเดิม โรงพยาบาลใหม่ถือว่ายังไม่มีรหัส</p>
    {SITE_CODE_FIELDS.map(([key, label, example]) => <div className="form-group" key={key}>
      <label htmlFor={`hospital-code-${key}`}>{label}</label>
      <input id={`hospital-code-${key}`} type="text" placeholder={`เช่น ${example}`}
        value={[settings.site_codes?.[key] ?? []].flat().join(', ')} onChange={event => onChange(['site_codes', key], event.target.value)} />
    </div>)}
  </section>;
}
