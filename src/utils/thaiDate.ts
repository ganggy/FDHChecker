const THAI_SHORT_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

/** 2026-12-25 → 25 ธ.ค. 2569; ค่าที่ไม่ใช่วันที่รูปแบบนี้คืนตามเดิม */
export const formatThaiShortDate = (value?: string | null) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const month = match && THAI_SHORT_MONTHS[Number(match[2]) - 1];
  return match && month ? `${Number(match[3])} ${month} ${Number(match[1]) + 543}` : value || '-';
};
