/** ใช้ getRandomValues เพราะ crypto.randomUUID ไม่มีเมื่อเปิดเว็บผ่าน http://<IP> */
export const createSubmissionId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};

/**
 * ส่งเคลมไป FDH หนึ่งชุด แนบรหัสใหม่ทุกครั้งที่ผู้ใช้สั่งส่ง
 * ถ้าคำขอเดิมไปถึงเซิร์ฟเวอร์ซ้ำ เซิร์ฟเวอร์จะตอบผลเดิมโดยไม่ส่งไป FDH อีก
 */
export const postFdhSubmission = (payload: Record<string, unknown>) =>
  fetch('/api/fdh/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, submissionId: createSubmissionId() }),
  });
