import { TRIAL_BALANCE_ACCOUNTS, normalizeAccountCode } from './officialReceivableConstants.js';
import { loadLegacyMatchedDebts } from './paymentUsage.js';
import { computeLedgerRegisterRow, loadLedgerDebts } from './arLedgerHistory.js';

type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

/** BLOCK = ปิดงวดไม่ได้, WARN = ปิดได้แต่ต้องตรวจก่อน, INFO = ควรทราบ */
export type ClosingCheckLevel = 'OK' | 'INFO' | 'WARN' | 'BLOCK';

export type ClosingCheckId =
  | 'PREVIOUS_PERIOD'
  | 'OPENING_CARRY_FORWARD'
  | 'MONTHLY_POSTING'
  | 'DUPLICATE_POSTING'
  | 'CONTROL_VS_ITEMS'
  | 'NEGATIVE_BALANCE'
  | 'CAPITATION'
  | 'LEGACY_AUTO_MATCH'
  | 'NEXT_OPENING';

export interface ClosingCheckAccountRow {
  account_code: string;
  account_name: string;
  /** ค่าที่ควรเป็น หรือยอดในงบทดลอง แล้วแต่ข้อที่ตรวจ */
  expected: number;
  actual: number;
  difference: number;
}

export interface ClosingCheckResult {
  id: ClosingCheckId;
  level: ClosingCheckLevel;
  title: string;
  detail: string;
  /** วิธีแก้ เว้นว่างเมื่อไม่ต้องทำอะไร */
  action: string;
  amount: number | null;
  count: number | null;
  accounts: ClosingCheckAccountRow[];
}

export interface PeriodClosingCheck {
  period_id: number;
  period_ym: string;
  period_label: string;
  status: 'OPEN' | 'LOCKED';
  can_lock: boolean;
  warning_count: number;
  checks: ClosingCheckResult[];
  /** ยอดยกมาของเดือนถัดไปที่จะเปลี่ยนเมื่อปิดงวดนี้ null = ไม่เปลี่ยน */
  next_opening_change: { period_ym: string; period_label: string; before: number; after: number } | null;
}

export interface ClosingCheckLine {
  account_code: string;
  account_name: string;
  opening_balance: number;
  debit_posting: number;
  closing_balance: number;
}

export interface ClosingCheckInput {
  period: { id: number; period_ym: string; period_label: string; status: 'OPEN' | 'LOCKED' };
  lines: ClosingCheckLine[];
  /** เดือนก่อนหน้าตามปฏิทิน null = ไม่มีงวดนั้นในระบบ */
  previous: { period_label: string; status: 'OPEN' | 'LOCKED'; lines: ClosingCheckLine[] } | null;
  /** งวดที่มียอดก่อนเดือนก่อนหน้า ใช้บอกว่าข้ามเดือนหรือไม่ */
  earlier_with_balance_label: string | null;
  next: { period_ym: string; period_label: string; status: 'OPEN' | 'LOCKED'; lines: ClosingCheckLine[] } | null;
  /** ยอดตั้งหนี้รายตัวของงวดนี้ */
  posted: { count: number; amount: number };
  duplicates: { visit_count: number; amount: number };
  /** ผลรวมยอดคงเหลือรายตัว ณ สิ้นงวดต่อบัญชี */
  items_at_end: Map<string, number>;
  capitation_codes: Set<string>;
  legacy: { count: number; amount: number };
}

const roundMoney = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round((num + Number.EPSILON) * 100) / 100 : 0;
};
const baht = (value: number): string =>
  value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sumOf = (rows: ClosingCheckLine[], key: 'opening_balance' | 'closing_balance'): number =>
  roundMoney(rows.reduce((total, row) => total + row[key], 0));
const isDifferent = (a: number, b: number): boolean => Math.abs(a - b) >= 0.01;

export const getPreviousPeriodYm = (periodYm: string): string => {
  const [year, month] = periodYm.split('-').map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
};

const compareAccounts = (
  expected: Map<string, number>,
  actual: Map<string, number>,
  names: Map<string, string>
): ClosingCheckAccountRow[] =>
  [...new Set([...expected.keys(), ...actual.keys()])]
    .map((code) => {
      const exp = roundMoney(expected.get(code));
      const act = roundMoney(actual.get(code));
      return {
        account_code: code,
        account_name: names.get(code) || code,
        expected: exp,
        actual: act,
        difference: roundMoney(act - exp),
      };
    })
    .filter((row) => Math.abs(row.difference) >= 0.01)
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));

const totalGap = (rows: ClosingCheckAccountRow[]): number =>
  roundMoney(rows.reduce((total, row) => total + Math.abs(row.difference), 0));

/** ตรวจความพร้อมก่อนปิดงวด ไม่แก้ข้อมูลใด ๆ */
export function buildPeriodClosingCheck(input: ClosingCheckInput): PeriodClosingCheck {
  const checks: ClosingCheckResult[] = [];
  const add = (check: Omit<ClosingCheckResult, 'amount' | 'count' | 'accounts'> & Partial<ClosingCheckResult>) =>
    checks.push({ amount: null, count: null, accounts: [], ...check });
  const names = new Map<string, string>();
  for (const list of [input.next?.lines || [], input.previous?.lines || [], input.lines]) {
    for (const line of list) names.set(line.account_code, line.account_name);
  }
  const byCode = (rows: ClosingCheckLine[], key: 'opening_balance' | 'closing_balance') =>
    new Map(rows.map((row) => [row.account_code, row[key]]));
  const closing = byCode(input.lines, 'closing_balance');

  // 1) งวดก่อนหน้า
  if (!input.previous) {
    add(
      input.earlier_with_balance_label
        ? {
            id: 'PREVIOUS_PERIOD',
            level: 'BLOCK',
            title: 'มีเดือนที่ข้ามไป',
            detail: `ยังไม่มีงวดของเดือนก่อนหน้า แต่งวด${input.earlier_with_balance_label} มียอดค้างอยู่`,
            action: 'เปิดงวดของเดือนที่ข้ามไปและปิดงวดตามลำดับก่อน',
          }
        : {
            id: 'PREVIOUS_PERIOD',
            level: 'INFO',
            title: 'งวดแรกของระบบ',
            detail: 'ไม่มีงวดก่อนหน้าให้ยกยอดมา',
            action: 'ตรวจว่าบันทึกยอดยกมาจากบัญชีเดิมครบแล้ว',
          }
    );
  } else if (input.previous.status === 'OPEN' && input.previous.lines.some((l) => l.closing_balance || l.opening_balance || l.debit_posting)) {
    add({
      id: 'PREVIOUS_PERIOD',
      level: 'BLOCK',
      title: 'งวดก่อนหน้ายังไม่ปิด',
      detail: `${input.previous.period_label} ยังเปิดอยู่ ยอดยกมาของงวดนี้จึงยังเปลี่ยนได้`,
      action: 'ปิดงวดก่อนหน้าให้เรียบร้อยก่อน',
    });
  } else {
    add({
      id: 'PREVIOUS_PERIOD',
      level: 'OK',
      title: 'งวดก่อนหน้าเรียบร้อย',
      detail: input.previous.status === 'LOCKED' ? `${input.previous.period_label} ปิดแล้ว` : `${input.previous.period_label} ไม่มียอด`,
      action: '',
    });
  }

  // 2) ยอดยกมา = ยอดคงเหลือเดือนก่อน
  if (input.previous) {
    const rows = compareAccounts(
      byCode(input.previous.lines, 'closing_balance'),
      byCode(input.lines, 'opening_balance'),
      names
    );
    const before = sumOf(input.previous.lines, 'closing_balance');
    const opening = sumOf(input.lines, 'opening_balance');
    add({
      id: 'OPENING_CARRY_FORWARD',
      level: rows.length ? 'WARN' : 'OK',
      title: rows.length ? 'ยอดยกมาไม่ตรงกับยอดคงเหลือเดือนก่อน' : 'ยอดยกมาตรงกับยอดคงเหลือเดือนก่อน',
      detail: rows.length
        ? `เดือนก่อนเหลือ ${baht(before)} บาท แต่งวดนี้ยกมา ${baht(opening)} บาท`
        : `${baht(opening)} บาท`,
      action: rows.length
        ? 'ถ้ายอดเดือนก่อนถูกต้อง ให้กด "ดึงยอดยกมาจากเดือนก่อน" ถ้ายอดที่กรอกไว้ถูก ให้แก้เดือนก่อนให้ตรง'
        : '',
      amount: roundMoney(opening - before),
      count: rows.length,
      accounts: rows,
    });
  }

  // 3) ตั้งหนี้ประจำเดือน
  const postedInLines = roundMoney(input.lines.reduce((total, line) => total + line.debit_posting, 0));
  const stale = input.posted.count > 0 && isDifferent(postedInLines, input.posted.amount);
  add({
    id: 'MONTHLY_POSTING',
    level: input.posted.count === 0 || stale ? 'WARN' : 'OK',
    title:
      input.posted.count === 0
        ? 'ยังไม่ได้ตั้งลูกหนี้ของเดือนนี้'
        : stale
          ? 'ตั้งลูกหนี้แล้ว แต่งบทดลองยังไม่คำนวณใหม่'
          : 'ตั้งลูกหนี้ของเดือนนี้แล้ว',
    detail: stale
      ? `รายตัวรวม ${baht(input.posted.amount)} บาท งบทดลองแสดง ${baht(postedInLines)} บาท`
      : `${input.posted.count.toLocaleString('th-TH')} รายการ ${baht(input.posted.amount)} บาท`,
    action: input.posted.count === 0 ? 'ไปที่ขั้นตอน 1 แล้วกด "ตั้งลูกหนี้ทุกสิทธิ"' : stale ? 'กด "คำนวณยอดใหม่"' : '',
    amount: input.posted.amount,
    count: input.posted.count,
  });

  // 4) visit เดียวตั้งสองบัญชี
  add({
    id: 'DUPLICATE_POSTING',
    level: input.duplicates.visit_count > 0 ? 'WARN' : 'OK',
    title: input.duplicates.visit_count > 0 ? 'มีรายการที่ตั้งหนี้ซ้ำสองบัญชี' : 'ไม่มีรายการตั้งหนี้ซ้ำ',
    detail:
      input.duplicates.visit_count > 0
        ? `${input.duplicates.visit_count.toLocaleString('th-TH')} visit ทำให้ลูกหนี้สูงเกินจริง ${baht(input.duplicates.amount)} บาท`
        : 'หนึ่ง visit มีหนี้บัญชีเดียว',
    action:
      input.duplicates.visit_count > 0
        ? 'ไปที่ขั้นตอน 1 แล้วกด "ซิงก์ยอดที่แก้ใน HOSxP" ระบบจะเก็บบัญชีที่ตรงสิทธิไว้ รายการที่ออกหนังสือปรับสิทธิแล้วต้องยกเลิกหนังสือก่อน'
        : '',
    amount: input.duplicates.amount,
    count: input.duplicates.visit_count,
  });

  // 5) ยอดคุม = ผลรวมรายตัว ณ สิ้นงวด
  const gaps = compareAccounts(closing, input.items_at_end, names);
  const closingTotal = sumOf(input.lines, 'closing_balance');
  const itemTotal = roundMoney([...input.items_at_end.values()].reduce((total, value) => total + value, 0));
  add({
    id: 'CONTROL_VS_ITEMS',
    level: gaps.length ? 'WARN' : 'OK',
    title: gaps.length ? 'ยอดในงบทดลองไม่ตรงกับผลรวมรายตัว' : 'ยอดในงบทดลองตรงกับผลรวมรายตัว',
    detail: gaps.length
      ? `งบทดลอง ${baht(closingTotal)} บาท รายตัว ${baht(itemTotal)} บาท ต่างกัน ${gaps.length} บัญชี`
      : `${baht(closingTotal)} บาท`,
    action: gaps.length
      ? 'บัญชีที่รายตัวน้อยกว่า มักเป็นยอดยกมาที่ยังไม่มีรายชื่อผู้ป่วย บัญชีที่รายตัวมากกว่า ให้ตรวจยอดยกมาและรายการตั้งซ้ำ'
      : '',
    amount: totalGap(gaps),
    count: gaps.length,
    accounts: gaps,
  });

  // 6) ยอดติดลบ
  const negatives = input.lines
    .filter((line) => line.closing_balance < -0.009)
    .map((line) => ({
      account_code: line.account_code,
      account_name: line.account_name,
      expected: 0,
      actual: line.closing_balance,
      difference: line.closing_balance,
    }));
  add({
    id: 'NEGATIVE_BALANCE',
    level: negatives.length ? 'WARN' : 'OK',
    title: negatives.length ? 'มีบัญชีลูกหนี้ติดลบ' : 'ไม่มีบัญชีติดลบ',
    detail: negatives.length ? `${negatives.length} บัญชี แปลว่าตัดหนี้มากกว่าที่ตั้งไว้` : 'ลูกหนี้เป็นยอดด้านเดบิตทุกบัญชี',
    action: negatives.length ? 'ตรวจใบสำคัญและรายการปรับปรุงของบัญชีนั้น หรือยอดยกมาที่ยังไม่ครบ' : '',
    amount: roundMoney(negatives.reduce((total, row) => total + row.difference, 0)),
    count: negatives.length,
    accounts: negatives,
  });

  // 7) บัญชีที่ตั้งค่าให้ตัดเหมาสิ้นเดือน
  const capitation = input.lines
    .filter((line) => input.capitation_codes.has(line.account_code) && line.closing_balance > 0.009)
    .map((line) => ({
      account_code: line.account_code,
      account_name: line.account_name,
      expected: 0,
      actual: line.closing_balance,
      difference: line.closing_balance,
    }));
  add({
    id: 'CAPITATION',
    level: capitation.length ? 'WARN' : 'OK',
    title: capitation.length ? 'บัญชีเหมาจ่ายยังมียอดคงเหลือ' : 'บัญชีเหมาจ่ายไม่มียอดคงเหลือ',
    detail: capitation.length
      ? `${capitation.length} บัญชี รวม ${baht(capitation.reduce((total, row) => total + row.actual, 0))} บาท`
      : 'ปรับปรุงครบแล้ว',
    action: capitation.length ? 'ถ้าเป็นหนี้ที่เหมาจ่ายจริง ให้กด "ตัดเหมาสิ้นเดือน" ก่อนปิดงวด' : '',
    amount: roundMoney(capitation.reduce((total, row) => total + row.actual, 0)),
    count: capitation.length,
    accounts: capitation,
  });

  // 8) Auto-Match รุ่นแรก
  if (input.legacy.count > 0) {
    add({
      id: 'LEGACY_AUTO_MATCH',
      level: 'WARN',
      title: 'มีหนี้ที่ตัดด้วย Auto-Match รุ่นแรกค้างอยู่',
      detail: `${input.legacy.count.toLocaleString('th-TH')} รายการ ${baht(input.legacy.amount)} บาท งบทดลองตัดแล้ว แต่รายตัวยังเปิดอยู่`,
      action: 'ให้ฝ่ายบัญชีตรวจ แล้วยกเลิกชุดเดิมที่แท็บ "จับคู่ตัดหนี้ REP/STM" และตัดใหม่',
      amount: input.legacy.amount,
      count: input.legacy.count,
    });
  }

  // 9) ผลต่อเดือนถัดไป
  let nextChange: PeriodClosingCheck['next_opening_change'] = null;
  if (input.next && input.next.status === 'OPEN') {
    const rows = compareAccounts(closing, byCode(input.next.lines, 'opening_balance'), names);
    if (rows.length > 0) {
      const before = sumOf(input.next.lines, 'opening_balance');
      nextChange = { period_ym: input.next.period_ym, period_label: input.next.period_label, before, after: closingTotal };
      add({
        id: 'NEXT_OPENING',
        level: 'INFO',
        title: 'การปิดงวดจะเปลี่ยนยอดยกมาของเดือนถัดไป',
        detail: `${input.next.period_label} ยกมา ${baht(before)} บาท จะเป็น ${baht(closingTotal)} บาท`,
        action: 'ถ้ายอดยกมาเดือนถัดไปกรอกจากบัญชีเดิม ให้ยืนยันกับฝ่ายบัญชีก่อน',
        amount: roundMoney(closingTotal - before),
        count: rows.length,
        accounts: rows,
      });
    }
  }

  return {
    period_id: input.period.id,
    period_ym: input.period.period_ym,
    period_label: input.period.period_label,
    status: input.period.status,
    can_lock: input.period.status === 'OPEN' && !checks.some((check) => check.level === 'BLOCK'),
    warning_count: checks.filter((check) => check.level === 'WARN').length,
    checks,
    next_opening_change: nextChange,
  };
}

const loadLines = async (connection: QueryConnection, periodId: number): Promise<ClosingCheckLine[]> => {
  const [rows] = await connection.query(
    `SELECT account_code, account_name, opening_balance, debit_posting, closing_balance
     FROM ar_trial_balance_line WHERE period_id = ?`,
    [periodId]
  );
  return ((rows || []) as any[]).map((row) => ({
    account_code: normalizeAccountCode(String(row.account_code || '')),
    account_name: String(row.account_name || ''),
    opening_balance: roundMoney(row.opening_balance),
    debit_posting: roundMoney(row.debit_posting),
    closing_balance: roundMoney(row.closing_balance),
  }));
};

/** อ่านอย่างเดียว ใช้ยอดที่คำนวณล่าสุด */
export async function loadPeriodClosingCheck(
  connection: QueryConnection,
  period: {
    id: number;
    period_ym: string;
    period_label: string;
    start_date: string;
    end_date: string;
    status: 'OPEN' | 'LOCKED';
  },
  nextPeriodYm: string
): Promise<PeriodClosingCheck> {
  const previousYm = getPreviousPeriodYm(period.period_ym);
  const [periodRows] = await connection.query(
    `SELECT p.id, p.period_ym, p.period_label, p.status,
            EXISTS (SELECT 1 FROM ar_trial_balance_line l
                    WHERE l.period_id = p.id AND (l.closing_balance <> 0 OR l.opening_balance <> 0 OR l.debit_posting <> 0)) AS has_balance
     FROM ar_trial_balance_period p ORDER BY p.period_ym ASC`
  );
  const periods = ((periodRows || []) as any[]).map((row) => ({
    id: Number(row.id),
    period_ym: String(row.period_ym),
    period_label: String(row.period_label || ''),
    status: String(row.status) === 'LOCKED' ? ('LOCKED' as const) : ('OPEN' as const),
    has_balance: Boolean(Number(row.has_balance)),
  }));
  const previous = periods.find((p) => p.period_ym === previousYm);
  const next = periods.find((p) => p.period_ym === nextPeriodYm);
  const earlier = periods.filter((p) => p.period_ym < previousYm && p.has_balance).pop();

  const [postedRows] = await connection.query(
    `SELECT COUNT(*) AS item_count, SUM(initial_debt) AS amount FROM ar_subledger_item
     WHERE origin_type = 'MONTHLY_POSTING' AND origin_period_ym = ?`,
    [period.period_ym]
  );
  const [duplicateRows] = await connection.query(
    `SELECT COUNT(*) AS visit_count, SUM(total - keep_amount) AS amount FROM (
       SELECT visit_key, SUM(initial_debt) AS total, MAX(initial_debt) AS keep_amount
       FROM ar_subledger_item
       WHERE origin_type = 'MONTHLY_POSTING' AND origin_period_ym = ? AND status <> 'WRITTEN_OFF'
       GROUP BY visit_key HAVING COUNT(*) > 1) d`,
    [period.period_ym]
  );
  const itemsAtEnd = new Map<string, number>();
  for (const debt of await loadLedgerDebts(connection, period.period_ym)) {
    const row = computeLedgerRegisterRow(debt, { start: period.start_date, end: period.end_date });
    if (row) itemsAtEnd.set(debt.account_code, roundMoney((itemsAtEnd.get(debt.account_code) || 0) + row.closing));
  }
  const legacyIds = (await loadLegacyMatchedDebts(connection))
    .filter((debt) => String(debt.origin_period_ym) <= period.period_ym)
    .map((debt) => Number(debt.id));
  let legacyAmount = 0;
  let legacyCount = 0;
  for (let start = 0; start < legacyIds.length; start += 1000) {
    const [rows] = await connection.query(
      `SELECT COUNT(*) AS item_count, SUM(remaining_balance) AS amount FROM ar_subledger_item
       WHERE id IN (?) AND status IN ('OPEN', 'PARTIAL') AND remaining_balance > 0.005`,
      [legacyIds.slice(start, start + 1000)]
    );
    legacyAmount = roundMoney(legacyAmount + roundMoney(rows?.[0]?.amount));
    legacyCount += Number(rows?.[0]?.item_count || 0);
  }

  return buildPeriodClosingCheck({
    period,
    lines: await loadLines(connection, period.id),
    previous: previous
      ? { period_label: previous.period_label, status: previous.status, lines: await loadLines(connection, previous.id) }
      : null,
    earlier_with_balance_label: earlier?.period_label || null,
    next: next
      ? {
          period_ym: next.period_ym,
          period_label: next.period_label,
          status: next.status,
          lines: await loadLines(connection, next.id),
        }
      : null,
    posted: { count: Number(postedRows?.[0]?.item_count || 0), amount: roundMoney(postedRows?.[0]?.amount) },
    duplicates: {
      visit_count: Number(duplicateRows?.[0]?.visit_count || 0),
      amount: roundMoney(duplicateRows?.[0]?.amount),
    },
    items_at_end: itemsAtEnd,
    capitation_codes: new Set(TRIAL_BALANCE_ACCOUNTS.filter((a) => a.isCapitationZeroOut).map((a) => a.code)),
    legacy: { count: legacyCount, amount: legacyAmount },
  });
}
