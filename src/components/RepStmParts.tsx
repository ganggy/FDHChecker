import React, { useLayoutEffect, useRef } from 'react';
import { ModalDialog } from './ModalDialog';
import '../styles/arPage.css';
import '../styles/repstm.css';

export const Progress: React.FC<{ percent: number; label: string; tone?: 'danger' | 'success' }> = ({ percent, label, tone }) => (
  <div className={`rs-progress ${tone ? `is-${tone}` : ''}`} role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
    <div style={{ width: `${percent}%` }} />
  </div>
);

/** กล่องซ้อนหน้าของกลุ่ม REP / STM มีหัวกล่อง เนื้อหาที่เลื่อนได้ และปุ่มท้ายกล่อง */
export const RsDialog: React.FC<{
  title: string;
  subtitle?: React.ReactNode;
  size?: 'small' | 'wide';
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  closeLabel?: string;
  closeDisabled?: boolean;
  closeOnBackdrop?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, subtitle, size, actions, footer, closeLabel = 'ปิด', closeDisabled = false, closeOnBackdrop, onClose, children }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  // ปุ่มแรกของบางกล่องแก้ข้อมูลใน HOSxP จึงให้โฟกัสเริ่มที่ปุ่มปิด กด Enter พลาดแล้วไม่เกิดการแก้ไข
  useLayoutEffect(() => { closeRef.current?.focus(); }, []);

  return (
    <ModalDialog className="rs-dialog" label={title} closeOnBackdrop={closeOnBackdrop} onClose={() => { if (!closeDisabled) onClose(); }}>
      <div className={`rs-dialog-box wp ar-page ${size ? `is-${size}` : ''}`}>
        <header className="rs-dialog-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <div className="wp-actions">
            {actions}
            <button ref={closeRef} type="button" className="wp-button" disabled={closeDisabled} onClick={onClose}>{closeLabel}</button>
          </div>
        </header>
        <div className="rs-dialog-body">{children}</div>
        {footer && <footer className="rs-dialog-foot">{footer}</footer>}
      </div>
    </ModalDialog>
  );
};

/** ตารางอ่านอย่างเดียวจากระบบต้นทาง คอลัมน์ที่สามเป็น true เมื่อเป็นตัวเลข */
export const SourceTable: React.FC<{
  title: string;
  rows: Record<string, unknown>[];
  columns: ReadonlyArray<readonly [key: string, label: string, right?: boolean]>;
}> = ({ title, rows, columns }) => (
  <section className="wp-panel" aria-label={title}>
    <div className="wp-listbar"><strong>{title}</strong><span>{rows.length.toLocaleString('th-TH')} รายการ</span></div>
    {rows.length > 0 && (
      <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label={`ตาราง${title}`}>
        <table className="wp-table">
          <thead><tr>{columns.map(([key, label, right]) => <th key={key} className={right ? 'is-right' : undefined}>{label}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {columns.map(([key, label, right]) => (
                  <td key={key} data-label={label} className={right ? 'is-right' : undefined}>{row[key] == null || row[key] === '' ? '-' : String(row[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
);
