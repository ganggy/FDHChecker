import { useState } from 'react';
import { FUND_DEFINITIONS } from '../config/fundDefinitions';

/** null คือเข้าถึงได้ทุกกองทุน */
export function MemberFundPicker({ value, onChange }: { value: string[] | null; onChange: (value: string[] | null) => void }) {
  const [search, setSearch] = useState('');
  const text = search.trim().toLowerCase();
  const funds = FUND_DEFINITIONS.filter((fund) => !text || fund.name.toLowerCase().includes(text));
  return (
    <fieldset className="ma-fieldset">
      <legend>กองทุนที่เข้าถึงได้</legend>
      <div className="ma-radios">
        <label className="wp-check"><input type="radio" name="fund-scope" checked={value === null} onChange={() => onChange(null)} />ทุกกองทุน</label>
        <label className="wp-check"><input type="radio" name="fund-scope" checked={value !== null} onChange={() => onChange([])} />เลือกเฉพาะกองทุน{value !== null && ` (${value.length})`}</label>
      </div>
      {value !== null && (
        <>
          <input type="search" className="ma-search" aria-label="ค้นหากองทุน" placeholder="ค้นหากองทุน" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="ma-options is-scroll">
            {funds.map((fund) => (
              <label key={fund.id} className="wp-check">
                <input type="checkbox" checked={value.includes(fund.id)} onChange={() => onChange(value.includes(fund.id) ? value.filter((id) => id !== fund.id) : [...value, fund.id])} />
                <span>{fund.name}</span>
              </label>
            ))}
            {funds.length === 0 && <p className="rs-note">ไม่พบกองทุนที่ค้นหา</p>}
          </div>
          {value.length === 0 && <p className="rs-note">ยังไม่ได้เลือกกองทุน ผู้ใช้จะไม่เห็นกองทุนใดเลย</p>}
        </>
      )}
    </fieldset>
  );
}
