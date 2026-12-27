import React from 'react';
import { formatLocalDateDaysAgo } from '../utils/dateUtils';
import '../styles/workPage.css';

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const WorkHead: React.FC<{ title: string; subtitle: string; children?: React.ReactNode }> = ({ title, subtitle, children }) => (
  <div className="wp-head">
    <div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>
    {children && <div className="wp-actions">{children}</div>}
  </div>
);

export const Pill: React.FC<{ tone?: Tone; children: React.ReactNode }> = ({ tone = 'neutral', children }) => (
  <span className={`wp-pill is-${tone}`}>{children}</span>
);

export const Notice: React.FC<{ tone?: Tone; title: React.ReactNode; detail?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }> = ({ tone = 'info', title, detail, actions, children }) => (
  <div className={`wp-notice is-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
    <div>
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
    </div>
    {actions && <div className="wp-actions">{actions}</div>}
    {children}
  </div>
);

/** ใช้กับช่องที่มีตัวควบคุมเดียว ป้ายจึงผูกกับช่องนั้นโดยตรง */
export const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="wp-field">
    <span>{label}</span>
    {children}
  </label>
);

/** จอแคบแสดงเฉพาะช่องแรก ที่เหลือพับไว้เพื่อให้เห็นผลเร็วขึ้น ปุ่มบอกจำนวนตัวกรองที่ซ่อนอยู่แต่ยังมีผล */
export const Filters: React.FC<{ activeCount: number; children: React.ReactNode }> = ({ activeCount, children }) => {
  const [folded, setFolded] = React.useState(true);
  return (
    <div className={`wp-filters ${folded ? 'is-folded' : ''}`}>
      {children}
      <button type="button" className="wp-button wp-filters-toggle" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
        {folded ? 'ตัวกรองเพิ่มเติม' : 'ซ่อนตัวกรอง'}{activeCount > 0 && ` (ใช้อยู่ ${activeCount})`}
      </button>
    </div>
  );
};

export const CountTabs = <T extends string>({ label, items, value, onChange }: {
  label: string;
  items: Array<{ key: T; label: string; count: number; tone?: Tone; note?: string }>;
  value: T;
  onChange: (key: T) => void;
}) => (
  <div className="wp-tabs" role="group" aria-label={label}>
    {items.map((item) => (
      <button key={item.key} type="button" className={`is-${item.tone || 'neutral'}`} aria-pressed={value === item.key} onClick={() => onChange(item.key)}>
        <span>{item.label}{item.note && <small>{item.note}</small>}</span>
        <strong>{item.count.toLocaleString()}</strong>
      </button>
    ))}
  </div>
);

type DateRange = { startDate: string; endDate: string };

const getPresets = (): Array<DateRange & { label: string }> => {
  const today = formatLocalDateDaysAgo(0);
  return [
    { label: 'วันนี้', startDate: today, endDate: today },
    { label: 'เมื่อวาน', startDate: formatLocalDateDaysAgo(1), endDate: formatLocalDateDaysAgo(1) },
    { label: '7 วันล่าสุด', startDate: formatLocalDateDaysAgo(6), endDate: today },
    { label: 'เดือนนี้', startDate: `${today.slice(0, 7)}-01`, endDate: today },
  ];
};

export const DateRangePicker: React.FC<DateRange & { onChange: (range: DateRange) => void }> = ({ startDate, endDate, onChange }) => (
  <>
    <div className="wp-presets" role="group" aria-label="ช่วงวันที่">
      {getPresets().map((preset) => (
        <button
          key={preset.label}
          type="button"
          aria-pressed={preset.startDate === startDate && preset.endDate === endDate}
          onClick={() => onChange({ startDate: preset.startDate, endDate: preset.endDate })}
        >
          {preset.label}
        </button>
      ))}
    </div>
    <div className="wp-dates">
      <input type="date" aria-label="วันที่เริ่ม" value={startDate} onChange={(event) => onChange({ startDate: event.target.value, endDate })} />
      ถึง
      <input type="date" aria-label="วันที่สิ้นสุด" value={endDate} onChange={(event) => onChange({ startDate, endDate: event.target.value })} />
    </div>
  </>
);

export const Pager: React.FC<{ page: number; pageCount: number; setPage: (page: number) => void }> = ({ page, pageCount, setPage }) => (
  pageCount > 1 ? (
    <div className="wp-pager">
      <button type="button" className="wp-button is-small" disabled={page === 0} onClick={() => setPage(page - 1)}>ก่อนหน้า</button>
      <span>หน้า {page + 1} จาก {pageCount}</span>
      <button type="button" className="wp-button is-small" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>ถัดไป</button>
    </div>
  ) : null
);
