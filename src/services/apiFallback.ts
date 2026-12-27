const isHtml = (response: Response) =>
  (response.headers.get('content-type') || '').toLowerCase().includes('text/html');

export const isReadOnlyMethod = (method: string) => ['GET', 'HEAD'].includes(method.toUpperCase());

export const UNKNOWN_WRITE_RESULT_MESSAGE =
  'การเชื่อมต่อขาดหายระหว่างส่งข้อมูล ไม่ทราบว่าเซิร์ฟเวอร์ดำเนินการแล้วหรือไม่ กรุณาตรวจผลก่อนส่งซ้ำ';

/**
 * ตัดสินว่าลองที่อยู่ API ถัดไปได้หรือไม่ (response เป็น null เมื่อเชื่อมต่อไม่ได้)
 *
 * คำขอเขียนอาจถูกประมวลผลไปแล้วแม้ได้ 502/503 หรือการเชื่อมต่อหลุด เช่น /api/fdh/submit
 * ตอบ 502 เมื่อ FDH ปฏิเสธ จึงลองต่อได้เฉพาะเมื่อได้หน้า HTML ที่แปลว่ายังไม่ถึง API
 */
export const canTryNextServer = (method: string, response: Response | null) => {
  if (isReadOnlyMethod(method)) {
    return !response || [404, 502, 503].includes(response.status) || (response.ok && isHtml(response));
  }
  return !!response && isHtml(response) && (response.ok || response.status === 404);
};
