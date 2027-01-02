import { useState } from 'react';
import { unlockLoginLock, type LoginLockItem } from '../services/authService';
import { Pill } from './WorkPage';

const remaining = (seconds: number) => seconds > 0 ? `${Math.floor(seconds / 60)} นาที ${seconds % 60} วินาที` : 'หมดเวลาแล้ว';

export function MemberLocksPanel({ locks, loading, onRefresh, onMessage, onError }: {
  locks: LoginLockItem[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onMessage: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [ip, setIp] = useState('');
  const lockedCount = locks.filter((lock) => lock.isLocked).length;

  const unlock = async (target: { ip: string } | { all: true }) => {
    setBusy(true);
    try {
      const result = await unlockLoginLock(target);
      await onRefresh();
      onMessage(result.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ปลดล็อกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wp-panel" aria-label="เครื่องที่ถูกล็อก">
      <div className="wp-toolbar">
        <form className="wp-actions ma-unlock" onSubmit={(event) => { event.preventDefault(); void unlock({ ip: ip.trim() }).then(() => setIp('')); }}>
          <input aria-label="IP ที่ต้องการปลดล็อก" placeholder="ปลดล็อกด้วย IP เช่น 192.168.1.50" value={ip} onChange={(event) => setIp(event.target.value)} />
          <button type="submit" className="wp-button" disabled={busy || !ip.trim()}>ปลดล็อก IP นี้</button>
        </form>
        <div className="wp-actions">
          <button type="button" className="wp-button" disabled={loading} onClick={() => void onRefresh()}>{loading ? 'กำลังโหลด...' : 'รีเฟรช'}</button>
          {lockedCount > 1 && <button type="button" className="wp-button" disabled={busy} onClick={() => { if (window.confirm(`ปลดล็อกทุกเครื่อง (${lockedCount} เครื่อง) ใช่ไหม`)) void unlock({ all: true }); }}>ปลดล็อกทุกเครื่อง</button>}
        </div>
      </div>
      <p className="rs-note ma-pad">ใส่รหัสผิดเกินกำหนด เครื่องนั้นจะเข้าสู่ระบบไม่ได้ชั่วคราวและปลดเองเมื่อครบเวลา ปลดให้ก่อนได้ถ้าแน่ใจว่าเป็นเครื่องของเจ้าหน้าที่</p>
      {locks.length === 0 ? <div className="wp-empty">ไม่มีเครื่องที่ถูกล็อกหรือใส่รหัสผิดค้างอยู่</div> : (
        <div className="wp-table-wrap">
          <table className="wp-table">
            <thead><tr><th>เครื่อง</th><th>ชื่อผู้ใช้ที่ลองล่าสุด</th><th>ใส่ผิด</th><th>สถานะ</th><th>เหลือเวลา</th><th /></tr></thead>
            <tbody>
              {locks.map((lock) => (
                <tr key={lock.ip}>
                  <td data-label="เครื่อง"><div><strong>{lock.hostname || lock.ip}</strong><small title={lock.userAgent || ''}>{lock.hostname && `${lock.ip} · `}{lock.deviceInfo || 'ไม่ทราบอุปกรณ์'}</small></div></td>
                  <td data-label="ผู้ใช้ล่าสุด"><div>{lock.lastUsername || 'ไม่ระบุ'}{lock.lastAttemptAt && <small>{new Date(lock.lastAttemptAt).toLocaleTimeString('th-TH')}</small>}</div></td>
                  <td data-label="ใส่ผิด" className="is-nowrap">{lock.count} ครั้ง (เกิน {lock.max} จะล็อก)</td>
                  <td data-label="สถานะ">{lock.isLocked ? <Pill tone="danger">ถูกล็อก</Pill> : <Pill tone="warning">ใส่ผิดสะสม</Pill>}</td>
                  <td data-label="เหลือเวลา" className="is-nowrap">{remaining(lock.remainingSeconds)}</td>
                  <td data-label=""><button type="button" className={`wp-button is-small ${lock.isLocked ? 'is-primary' : ''}`} disabled={busy} onClick={() => void unlock({ ip: lock.ip })}>{lock.isLocked ? 'ปลดล็อก' : 'ล้างจำนวนครั้ง'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
