import type { AppPage } from '../utils/navigationState';

export const AUTH_TOKEN_KEY = 'fdh-auth-token';

export type AuthUser = {
  id: number;
  username: string;
  display_name: string | null;
  group_id: number | null;
  group_key: string | null;
  group_name: string | null;
  approved: boolean;
  is_active: boolean;
  is_admin: boolean;
  menu_permissions: AppPage[];
  fund_permissions: string[] | null;
  hcode?: string | null;
  user_hcode?: string | null;
  group_hcode?: string | null;
  group_is_admin?: boolean | number;
  facility_db_configured?: boolean;
  last_login_at: string | null;
};

export type AuthSession = {
  token: string;
  user: AuthUser;
};

export type MemberGroup = {
  id: number;
  group_key: string;
  group_name: string;
  is_admin: number;
  menu_permissions: AppPage[];
  hcode?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type MemberUser = AuthUser & {
  created_at?: string | null;
};

export type MemberAdminData = {
  users: MemberUser[];
  groups: MemberGroup[];
  menu_pages: AppPage[];
};

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const jsonOrThrow = async <T>(response: Response): Promise<T> => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    throw new Error(data?.error || data?.message || response.statusText);
  }
  return data as T;
};

export const login = async (username: string, password: string): Promise<AuthSession> => {
  const data = await jsonOrThrow<{ success: true; token: string; user: AuthUser }>(
    await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
  );
  localStorage.setItem(AUTH_TOKEN_KEY, data.token);
  return { token: data.token, user: data.user };
};

export const register = async (payload: { username: string; password: string; displayName?: string }) => {
  return jsonOrThrow<{ success: true; message: string }>(
    await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
};

export const fetchMe = async (): Promise<AuthSession | null> => {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) return null;
  const response = await fetch('/api/auth/me', { headers: authHeaders() });
  if (response.status === 401) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    return null;
  }
  const data = await jsonOrThrow<{ success: true; user: AuthUser }>(response);
  return { token, user: data.user };
};

export const logout = async () => {
  await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() }).catch(() => undefined);
  localStorage.removeItem(AUTH_TOKEN_KEY);
};

export const changePassword = async (currentPassword: string, newPassword: string) => {
  const data = await jsonOrThrow<{ success: true; message: string }>(
    await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ currentPassword, newPassword }),
    })
  );
  localStorage.removeItem(AUTH_TOKEN_KEY);
  return data;
};

export const fetchMemberAdminData = async () => {
  const data = await jsonOrThrow<{ success: true; data: MemberAdminData }>(
    await fetch('/api/admin/members', { headers: authHeaders() })
  );
  return data.data;
};

export const createMember = async (payload: {
  username: string;
  password: string;
  displayName?: string;
  groupId?: number | null;
  isAdmin?: boolean;
  fundPermissions?: string[] | null;
  hcode?: string | null;
}) => {
  const data = await jsonOrThrow<{ success: true; user: MemberUser | null }>(
    await fetch('/api/admin/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
  return data.user;
};

export const updateMember = async (
  userId: number,
  payload: {
    approved?: boolean;
    isActive?: boolean;
    isAdmin?: boolean;
    groupId?: number | null;
    displayName?: string;
    fundPermissions?: string[] | null;
    hcode?: string | null;
    password?: string;
  }
) => {
  const data = await jsonOrThrow<{ success: true; user: MemberUser | null }>(
    await fetch(`/api/admin/members/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
  return data.user;
};

export const resetMemberPassword = async (userId: number, newPassword: string) => {
  return jsonOrThrow<{ success: true; message: string; user: MemberUser | null }>(
    await fetch(`/api/admin/members/${userId}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ password: newPassword }),
    })
  );
};

export const saveGroup = async (payload: {
  id?: number | null;
  groupName: string;
  isAdmin: boolean;
  menuPermissions: AppPage[];
  hcode?: string | null;
}) => {
  const data = await jsonOrThrow<{ success: true; data: MemberAdminData }>(
    await fetch('/api/admin/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
  return data.data;
};

export type LoginLockItem = {
  ip: string;
  hostname?: string;
  deviceInfo?: string;
  userAgent?: string;
  count: number;
  max: number;
  isLocked: boolean;
  resetAt: number;
  remainingSeconds: number;
  lastAttemptAt?: string;
  lastUsername?: string;
};

export const fetchLoginLocks = async (): Promise<LoginLockItem[]> => {
  const data = await jsonOrThrow<{ success: true; data: LoginLockItem[] }>(
    await fetch('/api/admin/login-locks', { headers: authHeaders() })
  );
  return data.data || [];
};

export const unlockLoginLock = async (payload: { ip?: string; all?: boolean }) => {
  return jsonOrThrow<{ success: true; message: string }>(
    await fetch('/api/admin/login-locks/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
};

export type FacilityDatabaseItem = {
  hcode: string;
  type: 'mysql' | 'postgresql';
  host: string;
  port: number;
  database: string;
  schema?: string;
  user: string;
  passwordConfigured: boolean;
  ssl: boolean;
};

export const fetchFacilityDatabases = async (): Promise<FacilityDatabaseItem[]> => {
  const data = await jsonOrThrow<{ success: true; data: FacilityDatabaseItem[] }>(
    await fetch('/api/config/facility-databases', { headers: authHeaders() })
  );
  return data.data || [];
};

export const testFacilityDatabase = async (
  hcode: string,
  payload: Partial<FacilityDatabaseItem> & { password?: string }
): Promise<{
  connected: boolean;
  compatible: boolean;
  missing: string[];
  message: string;
}> => {
  const data = await jsonOrThrow<{ success: true; data: any }>(
    await fetch(`/api/config/facility-databases/${hcode}/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
  return data.data;
};

export const saveFacilityDatabase = async (
  hcode: string,
  payload: Partial<FacilityDatabaseItem> & { password?: string }
) => {
  return jsonOrThrow<{ success: true; data: FacilityDatabaseItem; test: any }>(
    await fetch(`/api/config/facility-databases/${hcode}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    })
  );
};

export const deleteFacilityDatabase = async (hcode: string) => {
  return jsonOrThrow<{ success: true; deleted: boolean }>(
    await fetch(`/api/config/facility-databases/${hcode}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
  );
};


