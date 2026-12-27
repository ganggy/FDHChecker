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

/** ลำดับยาใน ALL_DRUG_MASTER (server/pcuHerbalService.ts) ที่มีทุนอยู่ในยอด PPFS ด้วย */
const TRIFERDINE_ID = 47;
const FOLIC_ID = 48;

/**
 * ทุนยาจาก HOSxP ที่ยังต้องหัก หลังตัด Triferdine และ Folic ที่หักในทุน PPFS ไปแล้ว
 * ยาที่ไม่มีทุน PPFS ยังนับจาก HOSxP ตามเดิม ยาแต่ละตัวจึงถูกหักครั้งเดียวเสมอ
 */
export const hosxpCostAfterPpfs = (
  unit: { total_drug_cost: number; item_breakdown?: Array<{ herbal_id: number; total_cost: number }> },
  ppfs: { trifCost: number; folicCost: number },
) => {
  const inPpfs = (id: number) => (id === TRIFERDINE_ID && ppfs.trifCost > 0) || (id === FOLIC_ID && ppfs.folicCost > 0);
  const overlap = round2((unit.item_breakdown || []).reduce((sum, item) => sum + (inPpfs(item.herbal_id) ? item.total_cost : 0), 0));
  return { cost: Math.max(0, round2((unit.total_drug_cost || 0) - overlap)), overlap };
};

export const ppfsUrlOf = (template: string, code: string) => (code ? template.split('{hcode}').join(encodeURIComponent(code)) : '');
