import { useCallback, useEffect, useState } from 'react';
import { MemberGroupsPanel } from '../components/MemberGroupsPanel';
import { MemberLocksPanel } from '../components/MemberLocksPanel';
import { MemberUserDialog } from '../components/MemberUserDialog';
import { CountTabs, Notice, Pill, WorkHead } from '../components/WorkPage';
import { fetchLoginLocks, fetchMemberAdminData, type LoginLockItem, type MemberAdminData, type MemberUser } from '../services/authService';
import { filterMembers, isMemberAdmin, memberStatus, type MemberView } from '../utils/memberAdmin';
import '../styles/memberAdmin.css';

type Tab = 'users' | 'groups' | 'locks';
const VIEWS: Array<[MemberView, string]> = [['all', 'ทั้งหมด'], ['pending', 'รออนุมัติ'], ['active', 'ใช้งานอยู่'], ['inactive', 'ปิดใช้งาน'], ['admin', 'ผู้ดูแลระบบ']];
const STATUS = {
  pending: <Pill tone="warning">รออนุมัติ</Pill>,
  active: <Pill tone="success">ใช้งานอยู่</Pill>,
  inactive: <Pill>ปิดใช้งาน</Pill>,
};
const lastLogin = (value: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : 'ยังไม่เคยเข้า';
};

export const MemberAdminPage = ({ currentUserId }: { currentUserId: number }) => {
  const [data, setData] = useState<MemberAdminData | null>(null);
  const [locks, setLocks] = useState<LoginLockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingLocks, setLoadingLocks] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<Tab>('users');
  const [groupDirty, setGroupDirty] = useState(false);
  const [dialog, setDialog] = useState<{ user?: MemberUser } | null>(null);
  const [search, setSearch] = useState('');
  const [groupId, setGroupId] = useState('');
  const [view, setView] = useState<MemberView>('all');

  const loadData = useCallback(async () => {
    try {
      setData(await fetchMemberAdminData());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูลสมาชิกไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLocks = useCallback(async () => {
    setLoadingLocks(true);
    try {
      setLocks(await fetchLoginLocks());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดรายการเครื่องที่ถูกล็อกไม่สำเร็จ');
    } finally {
      setLoadingLocks(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    void loadLocks();
  }, [loadData, loadLocks]);

  const notify = (text: string) => { setError(''); setMessage(text); };
  const changeTab = (next: Tab) => {
    if (next === tab) return;
    if (groupDirty && !window.confirm('ยังไม่ได้บันทึกการแก้ไขกลุ่ม ทิ้งการแก้ไขแล้วไปต่อไหม')) return;
    setGroupDirty(false);
    setMessage('');
    setTab(next);
  };

  const users = data?.users || [];
  const pending = users.filter((user) => memberStatus(user) === 'pending').length;
  const lockedCount = locks.filter((lock) => lock.isLocked).length;
  const self = users.find((user) => user.id === currentUserId);
  const shown = filterMembers(users, { search, groupId, view });

  return (
    <div className="wp ar-page ma-page">
      <WorkHead title="สมาชิกและสิทธิ์เมนู" subtitle="ผู้ใช้หนึ่งคนอยู่ในหนึ่งกลุ่ม กลุ่มเป็นตัวกำหนดว่าเห็นเมนูใดบ้าง">
        <button type="button" className="wp-button is-primary" disabled={!data} onClick={() => setDialog({})}>เพิ่มผู้ใช้</button>
      </WorkHead>

      {error && <Notice tone="danger" title={error} actions={!data && !loading && <button type="button" className="wp-button is-small" onClick={() => void loadData()}>ลองใหม่</button>} />}
      {message && <Notice tone="success" title={message} />}
      {pending > 0 && !(tab === 'users' && view === 'pending') && (
        <Notice tone="warning" title={`มีผู้สมัครรออนุมัติ ${pending} คน`} actions={<button type="button" className="wp-button is-small" onClick={() => { changeTab('users'); setSearch(''); setGroupId(''); setView('pending'); }}>ดูรายชื่อ</button>} />
      )}

      <section className="wp-panel ma-tabs">
        <CountTabs label="ส่วนของหน้า" value={tab} onChange={changeTab} items={[
          { key: 'users', label: 'ผู้ใช้', note: 'เพิ่ม แก้ไข อนุมัติ', count: users.length },
          { key: 'groups', label: 'กลุ่มและเมนู', note: 'กำหนดเมนูที่แต่ละกลุ่มเห็น', count: data?.groups.length || 0 },
          { key: 'locks', label: 'เครื่องที่ถูกล็อก', note: 'ใส่รหัสผิดเกินกำหนด', count: lockedCount, tone: lockedCount ? 'danger' : 'neutral' },
        ]} />
      </section>

      {loading && !data && <section className="wp-panel"><div className="wp-empty">กำลังโหลดข้อมูลสมาชิก...</div></section>}

      {data && tab === 'users' && (
        <section className="wp-panel" aria-label="ผู้ใช้">
          <div className="wp-toolbar">
            <input type="search" className="ma-search" aria-label="ค้นหาผู้ใช้" placeholder="ค้นหาชื่อหรือชื่อผู้ใช้" value={search} onChange={(event) => setSearch(event.target.value)} />
            <select aria-label="กรองตามกลุ่ม" value={groupId} onChange={(event) => setGroupId(event.target.value)}>
              <option value="">ทุกกลุ่ม</option>
              {data.groups.map((group) => <option key={group.id} value={group.id}>{group.group_name}</option>)}
              <option value="none">ไม่มีกลุ่ม</option>
            </select>
          </div>
          <div className="ar-chips" role="group" aria-label="กรองสถานะ">
            {VIEWS.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{label} <strong>{filterMembers(users, { search, groupId, view: key }).length}</strong></button>
            ))}
          </div>
          {shown.length === 0 ? <div className="wp-empty">ไม่พบผู้ใช้ตามที่เลือก</div> : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead><tr><th>ผู้ใช้</th><th>กลุ่ม</th><th>กองทุน</th><th>สถานะ</th><th>เข้าใช้ล่าสุด</th><th /></tr></thead>
                <tbody>
                  {shown.map((user) => {
                    const status = memberStatus(user);
                    const admin = isMemberAdmin(user);
                    const name = user.display_name || user.username;
                    return (
                      <tr key={user.id} className={status === 'inactive' ? 'is-muted' : undefined}>
                        <td data-label="ผู้ใช้"><div><strong>{name}</strong>{user.id === currentUserId && ' (คุณ)'}<small>{user.username}{user.user_hcode && ` · หน่วยบริการ ${user.user_hcode}`}</small></div></td>
                        <td data-label="กลุ่ม"><div>{user.group_name || 'ไม่มีกลุ่ม'}{admin ? <small>ผู้ดูแลระบบ เห็นทุกเมนู</small> : !user.group_id && <small className="is-danger">ยังไม่เห็นเมนูใด</small>}</div></td>
                        <td data-label="กองทุน">{admin || user.fund_permissions === null ? 'ทุกกองทุน' : `${user.fund_permissions.length} กองทุน`}</td>
                        <td data-label="สถานะ">{STATUS[status]}</td>
                        <td data-label="เข้าใช้ล่าสุด" className="is-nowrap">{lastLogin(user.last_login_at)}</td>
                        <td data-label="" className="is-right"><button type="button" className={`wp-button is-small ${status === 'pending' ? 'is-primary' : ''}`} aria-label={`${status === 'pending' ? 'ตรวจและอนุมัติ' : 'แก้ไข'} ${name}`} onClick={() => { setMessage(''); setDialog({ user }); }}>{status === 'pending' ? 'ตรวจและอนุมัติ' : 'แก้ไข'}</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {data && tab === 'groups' && (
        <MemberGroupsPanel
          data={data}
          ownGroupId={self && !self.is_admin ? self.group_id : null}
          onDirtyChange={setGroupDirty}
          onSaved={(next, text) => { setData(next); notify(text); }}
        />
      )}

      {tab === 'locks' && <MemberLocksPanel locks={locks} loading={loadingLocks} onRefresh={loadLocks} onMessage={notify} onError={(text) => { setMessage(''); setError(text); }} />}

      {data && dialog && (
        <MemberUserDialog
          user={dialog.user}
          groups={data.groups}
          isSelf={dialog.user?.id === currentUserId}
          onClose={() => setDialog(null)}
          onSaved={(text) => { setDialog(null); notify(text); void loadData(); }}
        />
      )}
    </div>
  );
};
