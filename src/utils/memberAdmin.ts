import { adminOnlyPages, allMenuItems, primaryNavItems, toolNavGroups, type NavItem } from '../config/menuDefinitions';
import type { MemberUser } from '../services/authService';
import type { AppPage } from './navigationState';

/**
 * เมนูที่บางปุ่มเรียกข้อมูลของอีกเมนู ให้สิทธิ์เมนูเดียวแล้วปุ่มนั้นจะแจ้งว่าไม่มีสิทธิ์
 * ต้องตรงกับตาราง "เมนูที่ต้องให้พร้อมกัน" ในคู่มือ และกฎใน server/apiPagePermissions.ts
 */
const MENU_COMPANIONS: Partial<Record<AppPage, AppPage[]>> = {
  ipdExport: ['ipd', 'fdh'],
  ipdClaimMonitor: ['insuranceOverview', 'reconciliation'],
  nhsoClose: ['authenSync'],
  dailyClaimMonitor: ['fdh'],
  uuc1Tracking: ['reconciliation'],
  ppfsVisitMatch: ['reconciliation'],
  repDeny: ['reconciliation', 'fdh'],
  stmZeroAudit: ['reconciliation'],
  repSheetZeroAudit: ['reconciliation'],
  specific: ['reconciliation'],
  fundFdh: ['reconciliation'],
  fund43: ['specific', 'reconciliation'],
  fundKtb: ['specific', 'reconciliation'],
  fundOther: ['specific', 'reconciliation'],
  sssRepStm: ['repstm'],
  hsubPayment: ['pcuHerbal'],
  admin: ['staff', 'reconciliation'],
  revenueOpportunity: ['staff'],
};

/** เมนูที่ยังขาด พร้อมเมนูที่ต้องใช้ */
export const missingCompanions = (pages: AppPage[]): Array<{ page: AppPage; neededBy: AppPage[] }> => {
  const missing = new Map<AppPage, AppPage[]>();
  for (const page of pages) {
    for (const companion of MENU_COMPANIONS[page] || []) {
      if (!pages.includes(companion)) missing.set(companion, [...(missing.get(companion) || []), page]);
    }
  }
  return [...missing].map(([page, neededBy]) => ({ page, neededBy }));
};

/** แต่ละเมนูอยู่หมวดเดียว และไม่รวมเมนูของผู้ดูแลระบบ ซึ่งให้กับกลุ่มทั่วไปไม่ได้ */
export const memberMenuSections: Array<{ label: string; items: NavItem[] }> = (() => {
  const byPage = new Map(allMenuItems.map((item) => [item.page, item]));
  const used = new Set<AppPage>(adminOnlyPages);
  const take = (pages: AppPage[]) => pages.flatMap((page) => {
    const item = byPage.get(page);
    if (!item || used.has(page)) return [];
    used.add(page);
    return [item];
  });
  return [
    { label: 'งานเคลม OPD/IPD', items: take(primaryNavItems.map((item) => item.page)) },
    ...toolNavGroups.map((group) => ({ label: group.label, items: take(group.pages) })),
    { label: 'อื่นๆ', items: take(allMenuItems.map((item) => item.page)) },
  ].filter((section) => section.items.length > 0);
})();

export const grantableMenus = (pages: AppPage[]): AppPage[] => pages.filter((page) => !adminOnlyPages.includes(page));

/** ผู้ดูแลได้จากสิทธิ์ของผู้ใช้เอง หรือจากกลุ่มที่อยู่ */
export const isMemberAdmin = (user: Pick<MemberUser, 'is_admin' | 'group_is_admin'>): boolean =>
  Boolean(user.is_admin) || Boolean(user.group_is_admin);

export type MemberStatus = 'pending' | 'active' | 'inactive';
export const memberStatus = (user: Pick<MemberUser, 'approved' | 'is_active'>): MemberStatus =>
  !user.is_active ? 'inactive' : user.approved ? 'active' : 'pending';

export type MemberView = 'all' | 'admin' | MemberStatus;
export const filterMembers = (users: MemberUser[], filters: { search: string; groupId: string; view: MemberView }): MemberUser[] => {
  const search = filters.search.trim().toLowerCase();
  return users.filter((user) =>
    (!search || [user.username, user.display_name || ''].some((text) => text.toLowerCase().includes(search)))
    && (!filters.groupId || (filters.groupId === 'none' ? !user.group_id : user.group_id === Number(filters.groupId)))
    && (filters.view === 'all' || (filters.view === 'admin' ? isMemberAdmin(user) : memberStatus(user) === filters.view)));
};
