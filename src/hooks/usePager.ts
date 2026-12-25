import { useState } from 'react';

/** แบ่งหน้าเฉพาะการแสดงผล รายการที่เลือกหรือส่งออกยังคิดจาก rows ทั้งหมด; เปลี่ยน resetKey แล้วกลับไปหน้าแรก */
export const usePager = <T,>(rows: T[], resetKey: string, size = 100) => {
  const [state, setState] = useState({ key: resetKey, page: 0 });
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const page = state.key === resetKey ? Math.min(state.page, pageCount - 1) : 0;
  const offset = page * size;
  return {
    page,
    pageCount,
    offset,
    pageRows: rows.slice(offset, offset + size),
    setPage: (next: number) => setState({ key: resetKey, page: next }),
  };
};
