import { useState } from 'react';
import { createMember, resetMemberPassword, updateMember, type MemberGroup, type MemberUser } from '../services/authService';
import { memberStatus } from '../utils/memberAdmin';
import { MemberFundPicker } from './MemberFundPicker';
import { RsDialog } from './RepStmParts';
import { Field, Notice } from './WorkPage';

const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** เพิ่มผู้ใช้เมื่อไม่ส่ง user มา และแก้ไขหรืออนุมัติเมื่อส่ง user มา */
export function MemberUserDialog({ user, groups, isSelf, onClose, onSaved }: {
  user?: MemberUser;
  groups: MemberGroup[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const pending = user ? memberStatus(user) === 'pending' : false;
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState(user?.display_name || '');
  const [groupId, setGroupId] = useState(String(user ? user.group_id || '' : groups.find((group) => group.group_key === 'staff')?.id || ''));
  const [isAdmin, setIsAdmin] = useState(Boolean(user?.is_admin));
  const [isActive, setIsActive] = useState(user ? Boolean(user.is_active) : true);
  const [funds, setFunds] = useState<string[] | null>(user?.fund_permissions ?? null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const group = groups.find((item) => item.id === Number(groupId));
  const fullAccess = isAdmin || Boolean(group?.is_admin);
  // ถ้าได้สิทธิ์ผู้ดูแลจากกลุ่ม การย้ายกลุ่มของตัวเองจะทำให้เข้าหน้านี้ไม่ได้อีก
  const lockOwnGroup = isSelf && !user?.is_admin;
  const name = user?.display_name || user?.username || '';
  const minPassword = user ? 8 : 12;

  const run = async (action: () => Promise<string>, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      onSaved(await action());
    } catch (err) {
      setError(errorText(err, fallback));
      setBusy(false);
    }
  };

  const checkPassword = () => {
    if (password.length < minPassword) return `รหัสผ่านต้องมีอย่างน้อย ${minPassword} ตัวอักษร`;
    return password === confirmPassword ? '' : 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) {
      const problem = checkPassword();
      if (problem) return setError(problem);
      return void run(async () => {
        await createMember({ username, displayName, password, groupId: Number(groupId) || null, isAdmin, fundPermissions: funds });
        return `เพิ่มผู้ใช้ ${displayName || username} แล้ว เข้าสู่ระบบได้ทันที`;
      }, 'เพิ่มผู้ใช้ไม่สำเร็จ');
    }
    void run(async () => {
      await updateMember(user.id, {
        displayName,
        fundPermissions: funds,
        ...(lockOwnGroup ? {} : { groupId: Number(groupId) || null }),
        ...(isSelf ? {} : { isAdmin, isActive }),
        ...(pending && isActive ? { approved: true } : {}),
      });
      return pending && isActive ? `อนุมัติ ${displayName || user.username} แล้ว` : `บันทึกข้อมูลของ ${displayName || user.username} แล้ว`;
    }, 'บันทึกไม่สำเร็จ');
  };

  const savePassword = (event: React.FormEvent) => {
    event.preventDefault();
    const problem = checkPassword();
    if (problem) return setError(problem);
    void run(async () => {
      await resetMemberPassword(user!.id, password);
      return `ตั้งรหัสผ่านใหม่ของ ${name} แล้ว ผู้ใช้ต้องเข้าสู่ระบบใหม่`;
    }, 'ตั้งรหัสผ่านไม่สำเร็จ');
  };

  const passwordFields = (
    <div className="ma-fields">
      <Field label={user ? 'รหัสผ่านใหม่' : 'รหัสผ่าน'}>
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={minPassword} autoComplete="new-password" placeholder={`อย่างน้อย ${minPassword} ตัวอักษร`} required />
      </Field>
      <Field label="พิมพ์รหัสผ่านอีกครั้ง">
        <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={minPassword} autoComplete="new-password" required />
      </Field>
    </div>
  );

  return (
    <RsDialog
      title={!user ? 'เพิ่มผู้ใช้' : pending ? `ตรวจและอนุมัติ ${name}` : `แก้ไข ${name}`}
      subtitle={user ? `ชื่อผู้ใช้ ${user.username}${user.user_hcode ? ` · หน่วยบริการ ${user.user_hcode}` : ''}` : 'บัญชีที่สร้างจากหน้านี้เข้าสู่ระบบได้ทันที'}
      closeLabel="ยกเลิก"
      closeDisabled={busy}
      closeOnBackdrop={false}
      onClose={onClose}
      footer={<button type="submit" form="member-user-form" className="wp-button is-primary" disabled={busy}>{busy ? 'กำลังบันทึก...' : !user ? 'เพิ่มผู้ใช้' : pending && isActive ? 'อนุมัติให้ใช้งาน' : 'บันทึก'}</button>}
    >
      {error && <Notice tone="danger" title={error} />}
      <form id="member-user-form" className="ma-form" onSubmit={save}>
        <div className="ma-fields">
          {!user && (
            <Field label="ชื่อผู้ใช้">
              <input value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} pattern="[a-z0-9._\-]{3,64}" title="a-z 0-9 จุด ขีด หรือขีดล่าง 3-64 ตัว" maxLength={64} autoComplete="off" placeholder="เช่น somchai" required />
            </Field>
          )}
          <Field label="ชื่อที่แสดง">
            <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={191} placeholder="ชื่อ-นามสกุล" />
          </Field>
          <Field label="กลุ่ม (กำหนดเมนูที่เห็น)">
            <select value={groupId} disabled={lockOwnGroup} onChange={(event) => setGroupId(event.target.value)}>
              <option value="">{user ? 'ไม่มีกลุ่ม (ไม่เห็นเมนู)' : 'กลุ่มเริ่มต้นของระบบ'}</option>
              {groups.map((item) => <option key={item.id} value={item.id}>{item.group_name}</option>)}
            </select>
          </Field>
        </div>
        {!user && passwordFields}
        <div className="ma-checks">
          {user && (
            <label className="wp-check">
              <input type="checkbox" checked={isActive} disabled={isSelf} onChange={(event) => setIsActive(event.target.checked)} />
              <span>เปิดให้เข้าใช้งาน<small>เอาเครื่องหมายออกเมื่อลาออกหรือย้ายงาน ข้อมูลเดิมยังอยู่</small></span>
            </label>
          )}
          <label className="wp-check">
            <input type="checkbox" checked={isAdmin} disabled={isSelf} onChange={(event) => setIsAdmin(event.target.checked)} />
            <span>เป็นผู้ดูแลระบบ<small>เห็นทุกเมนูและทุกกองทุน จัดการผู้ใช้และตั้งค่าระบบได้</small></span>
          </label>
        </div>
        {isSelf && <p className="rs-note">นี่คือบัญชีของคุณ จึงปิดใช้งานหรือถอนสิทธิ์ผู้ดูแลจากที่นี่ไม่ได้ เพื่อไม่ให้เข้าหน้านี้ไม่ได้</p>}
        {fullAccess ? <p className="rs-note">ผู้ดูแลระบบเข้าถึงทุกกองทุน จึงไม่ต้องเลือกกองทุน</p> : <MemberFundPicker value={funds} onChange={setFunds} />}
      </form>
      {user && !pending && (
        <details className="wp-panel wp-details">
          <summary>ตั้งรหัสผ่านใหม่</summary>
          <form className="ma-form" onSubmit={savePassword}>
            {passwordFields}
            <p className="rs-note">ผู้ใช้จะออกจากระบบทุกเครื่องและต้องใช้รหัสใหม่ ส่วนข้อมูลด้านบนที่ยังไม่กดบันทึกจะไม่ถูกบันทึก</p>
            <div><button type="submit" className="wp-button" disabled={busy}>ตั้งรหัสผ่านใหม่</button></div>
          </form>
        </details>
      )}
    </RsDialog>
  );
}
