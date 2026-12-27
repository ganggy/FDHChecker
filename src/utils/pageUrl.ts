import { appPages, type AppPage } from './navigationState';

/**
 * ที่อยู่ของหน้า เช่น #/receivable เก็บเฉพาะชื่อหน้าเท่านั้น
 * ห้ามใส่ HN, VN, AN หรือชื่อผู้ป่วย เพราะที่อยู่ค้างในประวัติเบราว์เซอร์และถูกคัดลอกส่งต่อได้
 */
export const pageToHash = (page: AppPage) => `#/${page}`;

/** คืน null เมื่อไม่ใช่ชื่อหน้าที่มีอยู่จริง ผู้เรียกยังต้องตรวจสิทธิ์เอง */
export const pageFromHash = (hash: string): AppPage | null => {
  const name = hash.replace(/^#\/?/, '');
  return (appPages as readonly string[]).includes(name) ? (name as AppPage) : null;
};
