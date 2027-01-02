import React from 'react';
import { navigateToArPage, type AppPage } from '../utils/navigationState';
import { WorkHead } from './WorkPage';
import '../styles/arPage.css';

const STEPS: Array<{ page: AppPage; label: string }> = [
  { page: 'receivable', label: 'ตั้งลูกหนี้และปรับปรุงสิทธิ' },
  { page: 'receivableSettlement', label: 'รับชำระและตัดลูกหนี้' },
  { page: 'arTrialBalance', label: 'งบทดลองและทะเบียนคุม' },
];

/** หัวหน้าและขั้นตอนร่วมของงานลูกหนี้ทั้ง 3 หน้า */
export const ArHead: React.FC<{ step: 1 | 2 | 3; title: string; subtitle: string; children?: React.ReactNode }> = ({ step, title, subtitle, children }) => (
  <>
    <WorkHead title={title} subtitle={subtitle}>{children}</WorkHead>
    <div className="ar-steps-row no-print">
    <nav className="ar-steps" aria-label="ขั้นตอนงานลูกหนี้ค่ารักษา">
      {STEPS.map((item, index) => (
        <button
          key={item.page}
          type="button"
          aria-current={index + 1 === step ? 'step' : undefined}
          onClick={() => { if (index + 1 !== step) navigateToArPage(item.page); }}
        >
          <b>{index + 1}</b>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
    <a className="wp-button is-small" href="/manual_ar_monthly.html" target="_blank" rel="noopener noreferrer">คู่มืองานรายเดือน</a>
    </div>
  </>
);

export const ArTabs = <T extends string>({ label, items, value, onChange, sub = false }: {
  label: string;
  items: Array<{ key: T; label: string }>;
  value: T;
  onChange: (key: T) => void;
  /** แท็บชั้นใน แสดงเป็นปุ่มเล็กเพื่อไม่ให้สับสนกับแท็บหลัก */
  sub?: boolean;
}) => (
  <div className={`${sub ? 'ar-subtabs' : 'ar-tabs'} no-print`} role="group" aria-label={label}>
    {items.map((item) => (
      <button key={item.key} type="button" aria-pressed={value === item.key} onClick={() => onChange(item.key)}>{item.label}</button>
    ))}
  </div>
);

export const Metrics: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="ar-metrics">{children}</div>;

export const Metric: React.FC<{ label: string; value: React.ReactNode; unit?: string; note?: React.ReactNode; tone?: 'neutral' | 'warning' | 'danger' }> = ({ label, value, unit, note, tone = 'neutral' }) => (
  <div className={`ar-metric is-${tone}`}>
    <span>{label}</span>
    <strong>{value}{unit && <small> {unit}</small>}</strong>
    {note && <em>{note}</em>}
  </div>
);
