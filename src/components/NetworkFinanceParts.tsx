import React, { useEffect, useState } from 'react';
import { navigateToArPage, type AppPage } from '../utils/navigationState';
import { baht, count, signed, type DrugCategory } from '../utils/networkFinance';
import { RsDialog } from './RepStmParts';
import { Field, Notice, Pager } from './WorkPage';
import '../styles/networkFinance.css';

const PAGES: Array<{ page: AppPage; label: string }> = [
  { page: 'hsubPayment', label: 'พึงจ่าย H-Sub' },
  { page: 'pcuHerbal', label: 'ตรวจการจ่ายยา' },
  { page: 'pcuCaseCost', label: 'จำนวน Case และทุนยา' },
  { page: 'pcuPayout', label: 'คำนวณจ่ายเงิน' },
];

/** ทางไปหน้าอื่นในงานการเงิน รพ.สต. ชื่อหน้าถูกตรวจตอนตรวจชนิดข้อมูล จึงพิมพ์ชื่อผิดไม่ได้ */
export const NetworkNav: React.FC<{ current: AppPage }> = ({ current }) => (
  <nav className="nf-nav" aria-label="งานการเงิน รพ.สต.">
    {PAGES.map(({ page, label }) => (
      <button key={page} type="button" aria-current={page === current ? 'page' : undefined} onClick={() => { if (page !== current) navigateToArPage(page); }}>{label}</button>
    ))}
  </nav>
);

/** หน่วยที่ต่อฐานข้อมูลไม่ได้จะมีจำนวนและต้นทุนเป็น 0 จึงต้องเตือนก่อนนำยอดไปใช้ */
export const OfflineNotice: React.FC<{ units: Array<{ pcu_code: string; pcu_name: string; is_online: boolean }>; effect: string }> = ({ units, effect }) => {
  const offline = units.filter((unit) => !unit.is_online);
  if (offline.length === 0) return null;
  return (
    <Notice
      tone="danger"
      title={`อ่านข้อมูลจ่ายยาไม่ได้ ${offline.length} แห่ง: ${offline.map((unit) => `${unit.pcu_name} (${unit.pcu_code})`).join(', ')}`}
      detail={effect}
    />
  );
};

/** ค้นหาเมื่อกดปุ่มหรือ Enter ไม่ส่งคำขอทุกตัวอักษรที่พิมพ์ ล้างช่องแล้วกลับมาแสดงทั้งหมด */
export const SearchBox: React.FC<{ label: string; placeholder: string; value: string; onSearch: (text: string) => void }> = ({ label, placeholder, value, onSearch }) => {
  const [text, setText] = useState(value);
  return (
    <form className="nf-search" role="search" onSubmit={(event) => { event.preventDefault(); onSearch(text.trim()); }}>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (!event.target.value) onSearch('');
        }}
      />
      <button type="submit" className="wp-button">ค้นหา</button>
    </form>
  );
};

interface DrillDownItem {
  vn: string;
  hn: string;
  vstdate: string;
  patient_name: string;
  icode: string;
  drug_name: string;
  units: string;
  qty: number;
  sum_price: number;
  herbal_master_name: string;
  herbal_size: string;
  unit_cost: number;
  total_cost: number;
  margin: number;
}

export interface DrillTarget {
  title: string;
  herbalId?: number;
  /** หน่วยที่เลือกดูได้ หน่วยแรกแสดงก่อน */
  units: Array<{ code: string; name: string }>;
}

/** รายการจ่ายยารายคนของหน่วยที่เลือก */
export const PcuDrillDialog: React.FC<{
  target: DrillTarget;
  startDate: string;
  endDate: string;
  category: DrugCategory;
  onClose: () => void;
}> = ({ target, startDate, endDate, category, onClose }) => {
  const [hcode, setHcode] = useState(target.units[0]?.code || '');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; error?: string; data?: { total: number; totalPages: number; items: DrillDownItem[] } } | null>(null);

  const params = new URLSearchParams({ hcode, startDate, endDate, category, page: String(page), limit: '50' });
  if (target.herbalId) params.append('herbalId', String(target.herbalId));
  if (search) params.append('search', search);
  const query = params.toString();
  const key = `${query}#${attempt}`;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/pcu-herbal/drill-down?${query}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || 'ดึงรายการจ่ายยาไม่สำเร็จ');
        if (active) setResult({ key, data: json.data });
      } catch (err) {
        if (active) setResult({ key, error: err instanceof Error ? err.message : 'ดึงรายการจ่ายยาไม่สำเร็จ' });
      }
    })();
    return () => { active = false; };
  }, [query, key]);

  const loading = result?.key !== key;
  const data = loading ? undefined : result?.data;
  const unit = target.units.find((item) => item.code === hcode);

  return (
    <RsDialog
      title={target.title}
      subtitle={`${unit ? `${unit.name} (${unit.code}) · ` : ''}วันที่ ${startDate} ถึง ${endDate}`}
      size="wide"
      onClose={onClose}
    >
      <div className="nf-bar">
        {target.units.length > 1 && (
          <Field label="หน่วยบริการ">
            <select value={hcode} onChange={(event) => { setHcode(event.target.value); setPage(1); }}>
              {target.units.map((item) => <option key={item.code} value={item.code}>{item.code} {item.name}</option>)}
            </select>
          </Field>
        )}
        <SearchBox label="ค้นหาผู้ป่วย" placeholder="ชื่อผู้ป่วย, HN หรือ VN" value={search} onSearch={(text) => { setSearch(text); setPage(1); }} />
      </div>

      {loading && <p className="wp-empty rs-flat" role="status">กำลังดึงรายการจ่ายยา...</p>}
      {!loading && result?.error && (
        <Notice tone="danger" title="ดึงรายการจ่ายยาไม่สำเร็จ" detail={result.error} actions={<button type="button" className="wp-button is-small" onClick={() => setAttempt((value) => value + 1)}>ลองใหม่</button>} />
      )}
      {data && data.items.length === 0 && <p className="wp-empty rs-flat">ไม่พบรายการจ่ายยาตามเงื่อนไขนี้</p>}
      {data && data.items.length > 0 && (
        <section className="wp-panel" aria-label="รายการจ่ายยา">
          <div className="wp-listbar"><strong>{count(data.total)} รายการ</strong><span>ราคาเป็นบาท</span></div>
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr>
                  <th>วันที่</th><th>ผู้ป่วย</th><th>รายการยา</th><th className="is-right">จำนวน</th><th className="is-right">ทุน/หน่วย</th>
                  <th className="is-right">ทุนรวม</th><th className="is-right">เรียกเก็บ</th><th className="is-right">ส่วนต่าง</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item, index) => (
                  <tr key={`${item.vn}-${item.icode}-${index}`}>
                    <td data-label="วันที่" className="is-nowrap">{item.vstdate}</td>
                    <td data-label="ผู้ป่วย" className="is-name"><span>{item.patient_name}</span><small>HN {item.hn} · VN {item.vn}</small></td>
                    <td data-label="รายการยา" className="is-name">
                      <span>{item.drug_name}</span>
                      <small>{item.herbal_master_name && item.herbal_master_name !== item.drug_name ? `${item.herbal_master_name} · ` : ''}ขนาด {item.herbal_size}</small>
                    </td>
                    <td data-label="จำนวน" className="is-right">{count(item.qty)} {item.units}</td>
                    <td data-label="ทุน/หน่วย" className="is-right">{baht(item.unit_cost)}</td>
                    <td data-label="ทุนรวม" className="is-right">{baht(item.total_cost)}</td>
                    <td data-label="เรียกเก็บ" className="is-right">{baht(item.sum_price)}</td>
                    <td data-label="ส่วนต่าง" className="is-right"><span className={item.margin < 0 ? 'nf-loss' : undefined}>{signed(item.margin)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page - 1} pageCount={data.totalPages} setPage={(value) => setPage(value + 1)} />
        </section>
      )}
    </RsDialog>
  );
};
