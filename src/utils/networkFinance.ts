/** รูปแบบตัวเลขที่ใช้ร่วมกันในหน้าการเงิน รพ.สต. และต้นทุน */
export const baht = (value: number | null | undefined) =>
  (Number(value) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const count = (value: number | null | undefined) => (Number(value) || 0).toLocaleString('th-TH');

/** ยอดที่นำไปหัก แสดงเครื่องหมายลบเฉพาะเมื่อมียอด */
export const minus = (value: number) => (value > 0 ? `-${baht(value)}` : baht(value));

export const signed = (value: number) => (value > 0 ? `+${baht(value)}` : baht(value));

export type DrugCategory = 'all' | 'herbal' | 'iron_folic';

export const DRUG_CATEGORIES: Array<{ key: DrugCategory; label: string }> = [
  { key: 'all', label: 'รวมทั้งหมด' },
  { key: 'herbal', label: 'ยาสมุนไพร' },
  { key: 'iron_folic', label: 'Triferdine และ Folic Acid' },
];
