/** ต้นทุนต่อหน่วยที่หน้าเทียบยอด PPFS ใช้คำนวณ (Triferdine 30 บาท, Ferrofolic 6.24 บาท) */
export const PPFS_UNIT_COST = { triferdine: 30, folic: 6.24 };

const round2 = (value: number) => Math.round(value * 100) / 100;

export type PpfsFigures = {
  triferdine_qty: number;
  triferdine_paid: number;
  folic_qty: number;
  folic_paid: number;
  note: string;
};

export const EMPTY_PPFS: PpfsFigures = { triferdine_qty: 0, triferdine_paid: 0, folic_qty: 0, folic_paid: 0, note: '' };

export const ppfsCostOf = (figures: PpfsFigures) => {
  const trifCost = round2(figures.triferdine_qty * PPFS_UNIT_COST.triferdine);
  const folicCost = round2(figures.folic_qty * PPFS_UNIT_COST.folic);
  return { trifCost, folicCost, totalCost: round2(trifCost + folicCost) };
};

export const ppfsUrlOf = (template: string, code: string) => (code ? template.split('{hcode}').join(encodeURIComponent(code)) : '');
