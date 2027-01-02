import React, { useCallback, useEffect, useState } from 'react';
import { arTrialBalanceApi, type ClosingCheckResult, type PeriodClosingCheck } from '../services/arTrialBalanceApi';
import { Pill } from './WorkPage';

const LEVELS: Record<ClosingCheckResult['level'], { label: string; tone: 'success' | 'info' | 'warning' | 'danger' }> = {
  OK: { label: 'ผ่าน', tone: 'success' },
  INFO: { label: 'ควรทราบ', tone: 'info' },
  WARN: { label: 'ต้องตรวจ', tone: 'warning' },
  BLOCK: { label: 'ปิดงวดไม่ได้', tone: 'danger' },
};

const money = (value: number) =>
  value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ผลตรวจก่อนปิดงวด อ่านอย่างเดียว แสดงเฉพาะข้อที่ต้องทำก่อน ข้อที่ผ่านพับไว้ */
export const ArClosingCard: React.FC<{
  periodId: number;
  /** เปลี่ยนค่าเมื่อยอดในงวดเปลี่ยน เพื่อให้ตรวจใหม่ */
  version: string;
  disabled: boolean;
  onPullOpening: () => void;
}> = ({ periodId, version, disabled, onPullOpening }) => {
  const [check, setCheck] = useState<PeriodClosingCheck | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setCheck(await arTrialBalanceApi.getClosingCheck(periodId));
    } catch (err) {
      setCheck(null);
      setError(err instanceof Error ? err.message : 'ตรวจความพร้อมก่อนปิดงวดไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [periodId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const pending = check?.checks.filter((item) => item.level !== 'OK') || [];
  const passed = check?.checks.filter((item) => item.level === 'OK') || [];
  const isLocked = check?.status === 'LOCKED';

  const renderItem = (item: ClosingCheckResult) => (
    <li key={item.id}>
      <Pill tone={LEVELS[item.level].tone}>{LEVELS[item.level].label}</Pill>
      <div>
        <strong>{item.title}</strong>
        <p>{item.detail}</p>
        {!isLocked && item.action && <p className="is-action">วิธีแก้: {item.action}</p>}
        {item.accounts.length > 0 && (
          <details>
            <summary>ดู {item.accounts.length} บัญชี</summary>
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>บัญชี</th>
                    <th className="is-right">{item.id === 'CONTROL_VS_ITEMS' ? 'งบทดลอง' : 'ควรเป็น'}</th>
                    <th className="is-right">{item.id === 'CONTROL_VS_ITEMS' ? 'รายตัว' : 'ยอดในงวดนี้'}</th>
                    <th className="is-right">ผลต่าง</th>
                  </tr>
                </thead>
                <tbody>
                  {item.accounts.map((row) => (
                    <tr key={row.account_code}>
                      <td data-label="บัญชี" className="is-wide"><span className="wp-code">{row.account_code}</span><small>{row.account_name}</small></td>
                      <td data-label="ค่าเทียบ" className="is-right">{money(row.expected)}</td>
                      <td data-label="ยอดจริง" className="is-right">{money(row.actual)}</td>
                      <td data-label="ผลต่าง" className="is-right">{money(row.difference)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>
      {!isLocked && item.id === 'OPENING_CARRY_FORWARD' && (
        <button type="button" className="wp-button is-small" disabled={disabled || loading} onClick={onPullOpening}>ดึงยอดยกมาจากเดือนก่อน</button>
      )}
    </li>
  );

  return (
    <section className="wp-panel ar-closing no-print" aria-label="ตรวจก่อนปิดงวด">
      <div className="ar-panel-head">
        <div>
          <h2>ตรวจก่อนปิดงวด</h2>
          <p role="status">
            {loading ? 'กำลังตรวจ…'
              : error ? error
                : isLocked ? 'งวดนี้ปิดแล้ว ผลตรวจใช้ดูอ้างอิงเท่านั้น'
                  : check && !check.can_lock ? 'ยังปิดงวดไม่ได้ ต้องแก้ข้อที่เป็นสีแดงก่อน'
                    : check && check.warning_count > 0 ? `ปิดได้ แต่มี ${check.warning_count} เรื่องที่ควรแก้หรือให้หัวหน้าบัญชีรับทราบก่อน`
                      : check ? 'พร้อมปิดงวด' : ''}
          </p>
        </div>
        <div className="wp-actions">
          <button type="button" className="wp-button" disabled={loading} onClick={() => void load()}>ตรวจใหม่</button>
        </div>
      </div>
      {pending.length > 0 && <ul className="ar-closing-list">{pending.map(renderItem)}</ul>}
      {passed.length > 0 && (
        <details className="ar-closing-passed">
          <summary>ผ่านแล้ว {passed.length} ข้อ</summary>
          <ul className="ar-closing-list">{passed.map(renderItem)}</ul>
        </details>
      )}
    </section>
  );
};
