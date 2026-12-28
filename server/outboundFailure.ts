/**
 * แยกว่าคำขอที่ล้มเหลวออกจากเครื่องไปแล้วหรือยัง
 * ใช้ตัดสินว่าส่งใหม่ได้ทันที หรือต้องตรวจสถานะกับปลายทางก่อนเพราะอาจรับข้อมูลไว้แล้ว
 */

/** ต่อปลายทางไม่ติด ข้อมูลจึงยังไม่ถูกส่ง */
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);

export const wasRequestNotSent = (error: unknown): boolean => {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return NOT_SENT_CODES.has(String(cause?.code || ''));
};

/** ตัวกลางตอบแทนเพราะรอปลายทางไม่ได้ ปลายทางอาจรับคำขอไว้แล้ว */
export const isGatewayWithoutReply = (httpStatus: number) => httpStatus === 502 || httpStatus === 504;

/** หยุดส่งรายการที่เหลือเมื่อปลายทางไม่ตอบติดกันครบจำนวนนี้ เพื่อไม่ให้ทั้งชุดกลายเป็นรายการที่ไม่ทราบผล */
export const MAX_CONSECUTIVE_NO_REPLY = 2;
