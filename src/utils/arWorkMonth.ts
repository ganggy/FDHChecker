const KEY = 'fdh-ar-work-month';

/** เดือนที่ผู้ใช้กำลังทำบัญชี จำไว้ให้ทุกหน้าของทะเบียนลูกหนี้เปิดเดือนเดียวกัน (เฉพาะแท็บนี้) */
export const readArWorkMonth = (fallback: string): string => {
  try {
    const saved = window.sessionStorage.getItem(KEY) || '';
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
};

export const saveArWorkMonth = (periodYm: string): void => {
  try {
    window.sessionStorage.setItem(KEY, periodYm);
  } catch {
    // เบราว์เซอร์ไม่ให้เก็บ หน้าถัดไปจะเปิดเดือนปัจจุบันตามเดิม
  }
};
