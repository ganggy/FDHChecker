import { useState } from 'react';
import { menuLabelByPage, rolePresets } from '../config/menuDefinitions';
import { saveGroup, type MemberAdminData, type MemberGroup } from '../services/authService';
import { grantableMenus, memberMenuSections, missingCompanions } from '../utils/memberAdmin';
import type { AppPage } from '../utils/navigationState';
import { Field, Notice, Pill } from './WorkPage';

type Draft = { id: number | null; groupName: string; isAdmin: boolean; menus: AppPage[]; hcode: string | null };
const draftOf = (group: MemberGroup): Draft => ({
  id: group.id, groupName: group.group_name, isAdmin: Boolean(group.is_admin), menus: group.menu_permissions, hcode: group.hcode ?? null,
});
const newDraft: Draft = { id: null, groupName: '', isAdmin: false, menus: ['guide'], hcode: null };
const sameMenus = (a: AppPage[], b: AppPage[]) => a.length === b.length && a.every((page) => b.includes(page));
// ชื่อชุดมีอีโมจินำหน้า ในรายการเลือกแสดงเฉพาะชื่อ
const presetLabel = (label: string) => label.replace(/^[^\p{L}]+/u, '');

export function MemberGroupsPanel({ data, ownGroupId, onSaved, onDirtyChange }: {
  data: MemberAdminData;
  /** กลุ่มที่ทำให้ผู้ใช้ปัจจุบันเป็นผู้ดูแล ห้ามถอนสิทธิ์ผู้ดูแลของกลุ่มนี้ */
  ownGroupId: number | null;
  onSaved: (data: MemberAdminData, message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const first = data.groups.find((group) => !group.is_admin) || data.groups[0];
  const [saved, setSaved] = useState<Draft>(first ? draftOf(first) : newDraft);
  const [draft, setDraft] = useState<Draft>(saved);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isDirty = (next: Draft, base: Draft) => next.groupName !== base.groupName || next.isAdmin !== base.isAdmin || !sameMenus(next.menus, base.menus);
  const dirty = isDirty(draft, saved);
  const change = (next: Partial<Draft>) => {
    const value = { ...draft, ...next };
    setDraft(value);
    onDirtyChange(isDirty(value, saved));
  };
  const open = (next: Draft) => {
    if (dirty && !window.confirm('ยังไม่ได้บันทึกการแก้ไขกลุ่มนี้ ทิ้งการแก้ไขแล้วไปต่อไหม')) return;
    setSaved(next);
    setDraft(next);
    setSearch('');
    setError('');
    onDirtyChange(false);
  };
  const toggle = (pages: AppPage[], on: boolean) => change({
    menus: on ? Array.from(new Set([...draft.menus, ...pages])) : draft.menus.filter((page) => !pages.includes(page)),
  });

  const members = data.users.filter((user) => draft.id !== null && user.group_id === draft.id);
  const granted = grantableMenus(draft.menus);
  const before = grantableMenus(saved.menus);
  const stale = draft.menus.filter((page) => !granted.includes(page));
  const added = granted.filter((page) => !before.includes(page)).length;
  const removed = before.filter((page) => !granted.includes(page)).length;
  const missing = draft.isAdmin ? [] : missingCompanions(granted);
  const text = search.trim().toLowerCase();
  const sections = memberMenuSections
    .map((section) => ({ ...section, shown: section.items.filter((item) => !text || item.label.toLowerCase().includes(text)) }))
    .filter((section) => section.shown.length > 0);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await saveGroup({ id: draft.id, groupName: draft.groupName.trim(), isAdmin: draft.isAdmin, menuPermissions: granted, hcode: draft.hcode });
      const group = draft.id !== null
        ? next.groups.find((item) => item.id === draft.id)
        : next.groups.find((item) => !data.groups.some((old) => old.id === item.id));
      if (group) {
        setSaved(draftOf(group));
        setDraft(draftOf(group));
      }
      onDirtyChange(false);
      onSaved(next, `บันทึกกลุ่ม ${draft.groupName.trim()} แล้ว ผู้ใช้ที่เปิดอยู่จะเห็นเมนูใหม่เมื่อรีเฟรชหน้า`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกกลุ่มไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ma-groups">
      <section className="wp-panel ma-group-list" aria-label="รายชื่อกลุ่ม">
        <div className="wp-listbar"><strong>กลุ่ม {data.groups.length}</strong><button type="button" className="wp-button is-small" onClick={() => open(newDraft)}>สร้างกลุ่ม</button></div>
        {draft.id === null && <button type="button" aria-pressed="true"><strong>{draft.groupName || 'กลุ่มใหม่'}</strong><small>ยังไม่ได้บันทึก</small></button>}
        {data.groups.map((group) => (
          <button key={group.id} type="button" aria-pressed={draft.id === group.id} onClick={() => { if (draft.id !== group.id) open(draftOf(group)); }}>
            <strong>{group.group_name}</strong>
            <small>{group.is_admin ? 'ทุกเมนู' : `${grantableMenus(group.menu_permissions).length} เมนู`} · {data.users.filter((user) => user.group_id === group.id).length} คน{group.hcode && ` · หน่วยบริการ ${group.hcode}`}</small>
          </button>
        ))}
      </section>

      <form className="ma-group-editor" onSubmit={save}>
        {error && <Notice tone="danger" title={error} />}
        <section className="wp-panel ma-group-basic">
          <div className="ma-fields">
            <Field label="ชื่อกลุ่ม">
              <input value={draft.groupName} onChange={(event) => change({ groupName: event.target.value })} maxLength={191} placeholder="เช่น งานประกันสุขภาพ" required />
            </Field>
            {!draft.isAdmin && (
              <Field label="เริ่มจากชุดสำเร็จรูป (แทนเมนูที่เลือกไว้)">
                <select value="" onChange={(event) => {
                  const preset = rolePresets.find((item) => item.key === event.target.value);
                  if (preset) change({ menus: Array.from(new Set(preset.pages)) });
                }}>
                  <option value="">เลือกชุดเมนู</option>
                  {rolePresets.map((preset) => <option key={preset.key} value={preset.key}>{presetLabel(preset.label)} ({grantableMenus(Array.from(new Set(preset.pages))).length} เมนู)</option>)}
                </select>
              </Field>
            )}
          </div>
          <label className="wp-check">
            <input type="checkbox" checked={draft.isAdmin} disabled={draft.id !== null && draft.id === ownGroupId} onChange={(event) => change({ isAdmin: event.target.checked })} />
            <span>กลุ่มผู้ดูแลระบบ<small>ทุกคนในกลุ่มเห็นทุกเมนู จัดการผู้ใช้และตั้งค่าระบบได้</small></span>
          </label>
          {members.length > 0 && <p className="rs-note">คนในกลุ่ม: {members.map((user) => user.display_name || user.username).join(', ')}</p>}
        </section>

        {stale.length > 0 && !draft.isAdmin && <Notice tone="warning" title={`เมนู ${stale.map((page) => menuLabelByPage[page]).join(', ')} ใช้ได้เฉพาะผู้ดูแลระบบ`} detail="กลุ่มนี้เคยถูกติ๊กไว้ เมื่อบันทึกระบบจะเอาออกให้" />}
        {missing.length > 0 && (
          <Notice
            tone="warning"
            title={`ควรให้เมนูเพิ่มอีก ${missing.length} เมนู ไม่เช่นนั้นบางปุ่มจะแจ้งว่าไม่มีสิทธิ์`}
            detail={missing.map(({ page, neededBy }) => `${menuLabelByPage[page]} (ใช้กับ ${neededBy.map((item) => menuLabelByPage[item]).join(', ')})`).join(' · ')}
            actions={<button type="button" className="wp-button is-small" onClick={() => toggle(missing.map((item) => item.page), true)}>เพิ่มให้ครบ</button>}
          />
        )}

        {!draft.isAdmin && (
          <section className="wp-panel" aria-label="เมนูของกลุ่ม">
            <div className="wp-toolbar">
              <strong>เมนูที่กลุ่มนี้เห็น</strong>
              <input type="search" aria-label="ค้นหาเมนู" placeholder="ค้นหาเมนู" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            {sections.map((section) => {
              const pages = section.items.map((item) => item.page);
              const count = pages.filter((page) => draft.menus.includes(page)).length;
              return (
                <fieldset key={section.label} className="ma-section">
                  <legend>{section.label}</legend>
                  <div className="ma-section-head">
                    <span><Pill tone={count ? 'info' : 'neutral'}>{count}/{pages.length}</Pill></span>
                    {!text && <button type="button" className="wp-link" aria-label={`${count === pages.length ? 'เอาออกทั้งหมวด' : 'เลือกทั้งหมวด'} ${section.label}`} onClick={() => toggle(pages, count !== pages.length)}>{count === pages.length ? 'เอาออกทั้งหมวด' : 'เลือกทั้งหมวด'}</button>}
                  </div>
                  <div className="ma-options">
                    {section.shown.map((item) => (
                      <label key={item.page} className="wp-check">
                        <input type="checkbox" checked={draft.menus.includes(item.page)} onChange={(event) => toggle([item.page], event.target.checked)} />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            {sections.length === 0 && <div className="wp-empty">ไม่พบเมนูที่ค้นหา</div>}
          </section>
        )}

        <div className="wp-submit">
          <strong>
            {draft.isAdmin ? 'เห็นทุกเมนู' : `เลือกไว้ ${granted.length} เมนู`}
            <small>{!dirty ? (draft.id === null ? 'ตั้งชื่อกลุ่มและเลือกเมนูก่อนบันทึก' : 'ไม่มีการแก้ไขค้างอยู่') : `ยังไม่ได้บันทึก${draft.isAdmin ? '' : ` · เพิ่ม ${added} เอาออก ${removed}`}${members.length ? ` · มีผลกับ ${members.length} คน` : ''}`}</small>
          </strong>
          {dirty && <button type="button" className="wp-button" disabled={busy} onClick={() => { setDraft(saved); onDirtyChange(false); }}>ยกเลิกการแก้ไข</button>}
          <button type="submit" className="wp-button is-primary" disabled={busy || (!dirty && (draft.isAdmin || stale.length === 0))}>{busy ? 'กำลังบันทึก...' : 'บันทึกกลุ่ม'}</button>
        </div>
      </form>
    </div>
  );
}
