export type PaymentMatchSource = 'STM' | 'REP';
export type PaymentMatchRule = 'EXACT_AN' | 'REP_NO_HN' | 'HN_DATE' | 'CID_DATE';
export type PaymentMatchConfidence = 'HIGH' | 'MEDIUM';

export interface AutoMatchSubledgerInput {
  id: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  patient_type: 'OPD' | 'IPD';
  hn: string;
  an: string | null;
  vn: string | null;
  cid: string | null;
  patient_name: string;
  service_date: string;
  rep_no: string | null;
  initial_debt: number;
  settled_amount: number;
  adjusted_amount: number;
  remaining_balance: number;
}

export interface PaymentMatchCandidate {
  source: PaymentMatchSource;
  source_id: number;
  /** รหัสเงินก้อนเดียวกันข้ามเอกสาร STM/INV/REP เพื่อไม่เสนอเงินก้อนเดียวให้ลูกหนี้สองรายการ */
  payment_key?: string;
  ref_no: string;
  hn: string | null;
  an: string | null;
  vn: string | null;
  cid: string | null;
  service_date: string;
  paid_amount: number;
  transfer_date: string;
  filename: string;
}

export interface AutoMatchProposal {
  subledger_id: number;
  visit_key: string;
  account_code: string;
  account_name: string;
  patient_type: 'OPD' | 'IPD';
  hn: string;
  an: string | null;
  patient_name: string;
  service_date: string;
  remaining_balance: number;
  source: PaymentMatchSource;
  source_id: number;
  ref_no: string;
  transfer_date: string;
  filename: string;
  paid_amount: number;
  settled_to_apply: number;
  over_amount: number;
  under_amount: number;
  match_rule: PaymentMatchRule;
  confidence: PaymentMatchConfidence;
  score: number;
  date_diff_days: number | null;
}

export interface AutoMatchSummary {
  total_open_items: number;
  matched_count: number;
  unmatched_count: number;
  high_confidence_count: number;
  medium_confidence_count: number;
  total_remaining_matched: number;
  total_paid_matched: number;
  total_over_amount: number;
  total_under_amount: number;
  /** รายการค้างรับที่พบเอกสารแต่ยอดจ่ายว่างหรือเป็นศูนย์ จึงไม่เสนอตัด */
  awaiting_payment_count?: number;
  /** รายการค้างรับที่พบเฉพาะเงินซึ่งใช้ตัดหนี้ไปแล้ว จึงไม่เสนอตัด */
  used_payment_count?: number;
  /** ลูกหนี้ที่ Auto-Match รุ่นแรกเคยตัดและเครดิตยังอยู่ จึงไม่เสนอตัดซ้ำ */
  legacy_credit_count?: number;
  legacy_credit_amount?: number;
  proposals: AutoMatchProposal[];
}

const roundMoney = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * ยอดจ่ายที่ทราบจริงของแถว STM/INV: ว่างคือยังไม่ทราบ และศูนย์คือไม่ได้จ่าย
 * ห้ามใช้ยอดเรียกเก็บ (amount) แทน
 */
export const resolveStatementPaidAmount = (row: { paid_amount?: unknown }): number | null =>
  row.paid_amount === null || row.paid_amount === undefined || row.paid_amount === ''
    ? null
    : roundMoney(Number(row.paid_amount) || 0);

/** ยอดชดเชยของแถว REP: ใช้ยอด สปสช. แทนเฉพาะเมื่อไม่มีชดเชยสุทธิ (กติกาเดียวกับตอนนำเข้า) */
export const resolveRepPaidAmount = (row: { compensated?: unknown; nhso?: unknown }): number | null =>
  resolveStatementPaidAmount({ paid_amount: row.compensated ?? row.nhso });

/** นับรายการค้างรับที่พบเอกสารตรงกัน แต่เอกสารไม่มียอดจ่าย (ว่างหรือศูนย์) ให้เจ้าหน้าที่ตรวจเอง */
export const countItemsAwaitingPayment = (
  items: AutoMatchSubledgerInput[],
  proposals: AutoMatchProposal[],
  unpaidCandidates: PaymentMatchCandidate[],
  options?: { maxDateDiffDays?: number }
): number => {
  const proposed = new Set(proposals.map((p) => p.subledger_id));
  return matchSubledgerWithPayments(
    items.filter((i) => !proposed.has(i.id)),
    // ใส่ยอดสมมติเพื่อใช้เฉพาะเงื่อนไขการจับคู่ ไม่นำยอดไปใช้
    unpaidCandidates.map((c) => ({ ...c, paid_amount: 1 })),
    options
  ).matched_count;
};

export const normalizeHnKey = (hn: string | null | undefined): string => {
  const s = String(hn || '').trim().replace(/\s+/g, '');
  if (!s || s === '-' || s.startsWith('BATCH-')) return '';
  const stripped = s.replace(/^0+/, '');
  return stripped || '0';
};

export const normalizeIdentifier = (val: string | null | undefined): string => {
  const s = String(val || '').trim().replace(/[\s-]+/g, '').toUpperCase();
  if (!s || s === '-') return '';
  return s;
};

const parseUtcDayMs = (dateStr: string | null | undefined): number | null => {
  if (!dateStr) return null;
  const m = String(dateStr).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};

const diffDays = (a: string | null | undefined, b: string | null | undefined): number | null => {
  const msA = parseUtcDayMs(a);
  const msB = parseUtcDayMs(b);
  if (msA === null || msB === null) return null;
  return Math.round(Math.abs(msA - msB) / 86400000);
};

interface ScoredPair {
  item: AutoMatchSubledgerInput;
  cand: PaymentMatchCandidate;
  rule: PaymentMatchRule;
  confidence: PaymentMatchConfidence;
  score: number;
  dateDiff: number | null;
}

export function matchSubledgerWithPayments(
  subledgerItems: AutoMatchSubledgerInput[],
  paymentCandidates: PaymentMatchCandidate[],
  options?: { maxDateDiffDays?: number }
): AutoMatchSummary {
  const maxDateDiff = options?.maxDateDiffDays ?? 1;
  const validCandidates = (paymentCandidates || []).filter((c) => Number(c.paid_amount) > 0.005);

  // Build fast lookup indices on candidates
  const byAn = new Map<string, PaymentMatchCandidate[]>();
  const byHn = new Map<string, PaymentMatchCandidate[]>();
  const byCid = new Map<string, PaymentMatchCandidate[]>();

  const pushMap = (map: Map<string, PaymentMatchCandidate[]>, key: string, cand: PaymentMatchCandidate) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(cand);
    else map.set(key, [cand]);
  };

  for (const cand of validCandidates) {
    pushMap(byAn, normalizeIdentifier(cand.an), cand);
    pushMap(byHn, normalizeHnKey(cand.hn), cand);
    pushMap(byCid, normalizeIdentifier(cand.cid), cand);
  }

  const allPairs: ScoredPair[] = [];

  for (const item of subledgerItems || []) {
    if (item.remaining_balance <= 0.005) continue;
    const seenCandidateKey = new Set<string>();
    const itemAn = normalizeIdentifier(item.an);
    const itemHn = normalizeHnKey(item.hn);
    const itemCid = normalizeIdentifier(item.cid);
    const itemRep = normalizeIdentifier(item.rep_no);

    const evaluate = (cand: PaymentMatchCandidate) => {
      const cKey = `${cand.source}:${cand.source_id}`;
      if (seenCandidateKey.has(cKey)) return;
      seenCandidateKey.add(cKey);

      const candAn = normalizeIdentifier(cand.an);
      const candHn = normalizeHnKey(cand.hn);
      const candCid = normalizeIdentifier(cand.cid);
      const candRef = normalizeIdentifier(cand.ref_no);
      const dDiff = diffDays(item.service_date, cand.service_date);

      let rule: PaymentMatchRule | null = null;
      let confidence: PaymentMatchConfidence = 'MEDIUM';
      let baseScore = 0;

      if (itemAn && candAn && itemAn === candAn) {
        rule = 'EXACT_AN';
        confidence = 'HIGH';
        baseScore = 100;
      } else if (itemRep && candRef && itemRep === candRef && itemHn && candHn && itemHn === candHn) {
        rule = 'REP_NO_HN';
        confidence = 'HIGH';
        baseScore = 95;
      } else if (itemHn && candHn && itemHn === candHn && dDiff !== null && dDiff <= maxDateDiff) {
        rule = 'HN_DATE';
        confidence = dDiff === 0 ? 'HIGH' : 'MEDIUM';
        baseScore = dDiff === 0 ? 85 : 75;
      } else if (itemCid && candCid && itemCid === candCid && dDiff !== null && dDiff <= maxDateDiff) {
        rule = 'CID_DATE';
        confidence = dDiff === 0 ? 'HIGH' : 'MEDIUM';
        baseScore = dDiff === 0 ? 80 : 70;
      }

      if (!rule) return;

      // Prefer STM (actual transfer) over REP, and prefer closer amount match
      const sourceBonus = cand.source === 'STM' ? 8 : 0;
      const amtDiffRatio =
        item.remaining_balance > 0
          ? Math.abs(cand.paid_amount - item.remaining_balance) / item.remaining_balance
          : 1;
      const amountBonus = amtDiffRatio <= 0.005 ? 6 : amtDiffRatio <= 0.15 ? 3 : 0;

      allPairs.push({
        item,
        cand,
        rule,
        confidence,
        score: baseScore + sourceBonus + amountBonus,
        dateDiff: dDiff,
      });
    };

    if (itemAn) (byAn.get(itemAn) || []).forEach(evaluate);
    if (itemHn) (byHn.get(itemHn) || []).forEach(evaluate);
    if (itemCid) (byCid.get(itemCid) || []).forEach(evaluate);
  }

  // Greedy 1-to-1 assignment by highest score
  allPairs.sort((a, b) => b.score - a.score || a.item.id - b.item.id);
  const usedItems = new Set<number>();
  const usedCandidates = new Set<string>();
  const proposals: AutoMatchProposal[] = [];

  for (const pair of allPairs) {
    const cKey = pair.cand.payment_key || `${pair.cand.source}:${pair.cand.source_id}`;
    if (usedItems.has(pair.item.id) || usedCandidates.has(cKey)) continue;
    usedItems.add(pair.item.id);
    usedCandidates.add(cKey);

    const remaining = roundMoney(pair.item.remaining_balance);
    const paid = roundMoney(pair.cand.paid_amount);
    const settledToApply = roundMoney(Math.min(remaining, paid));
    const overAmount = roundMoney(Math.max(0, paid - remaining));
    const underAmount = roundMoney(Math.max(0, remaining - paid));

    proposals.push({
      subledger_id: pair.item.id,
      visit_key: pair.item.visit_key,
      account_code: pair.item.account_code,
      account_name: pair.item.account_name,
      patient_type: pair.item.patient_type,
      hn: pair.item.hn,
      an: pair.item.an,
      patient_name: pair.item.patient_name,
      service_date: pair.item.service_date,
      remaining_balance: remaining,
      source: pair.cand.source,
      source_id: pair.cand.source_id,
      ref_no: pair.cand.ref_no,
      transfer_date: pair.cand.transfer_date || pair.cand.service_date,
      filename: pair.cand.filename,
      paid_amount: paid,
      settled_to_apply: settledToApply,
      over_amount: overAmount,
      under_amount: underAmount,
      match_rule: pair.rule,
      confidence: pair.confidence,
      score: pair.score,
      date_diff_days: pair.dateDiff,
    });
  }

  const totalOpen = (subledgerItems || []).filter((i) => i.remaining_balance > 0.005).length;
  const highCount = proposals.filter((p) => p.confidence === 'HIGH').length;
  const mediumCount = proposals.filter((p) => p.confidence === 'MEDIUM').length;

  return {
    total_open_items: totalOpen,
    matched_count: proposals.length,
    unmatched_count: Math.max(0, totalOpen - proposals.length),
    high_confidence_count: highCount,
    medium_confidence_count: mediumCount,
    total_remaining_matched: roundMoney(proposals.reduce((s, p) => s + p.remaining_balance, 0)),
    total_paid_matched: roundMoney(proposals.reduce((s, p) => s + p.paid_amount, 0)),
    total_over_amount: roundMoney(proposals.reduce((s, p) => s + p.over_amount, 0)),
    total_under_amount: roundMoney(proposals.reduce((s, p) => s + p.under_amount, 0)),
    proposals,
  };
}
