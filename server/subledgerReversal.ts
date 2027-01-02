type QueryConnection = { query: (sql: string, values?: unknown[]) => Promise<any> };

const roundMoney = (n: unknown): number => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export const CAPITATION_NOTE = '[ตัดเหมาสิ้นเดือน]';

/** ชุดตัดเร็วที่เคยลงกับลูกหนี้ตามหมายเหตุ เรียงจากเก่าไปใหม่ รวมชุดที่ยกเลิกแล้ว */
const batchesInNotes = (notes: unknown): string[] =>
  [...String(notes || '').matchAll(/\[AutoMatch (\S+) /g)].map((m) => m[1]);

export interface AutoMatchTotals {
  settled: number;
  writeoff: number;
  over: number;
}

/**
 * ยอดตัดเร็วที่มีผลอยู่ของลูกหนี้แต่ละราย เฉพาะรายที่ทุกชุดบันทึกยอดแยกไว้
 * รายที่มีชุดเก่าปนอยู่จะไม่อยู่ในผลลัพธ์ เพราะแยกยอดตัดเร็วออกจากยอดใบสำคัญไม่ได้
 */
export async function loadAutoMatchTotals(
  connection: QueryConnection,
  items: Array<{ id: unknown; notes?: unknown; auto_match_batch_id?: unknown }>
): Promise<Map<number, AutoMatchTotals>> {
  const totals = new Map<number, AutoMatchTotals>();
  const matched = items.filter((item) => item.auto_match_batch_id);
  if (matched.length === 0) return totals;
  const [rows] = await connection.query(
    `SELECT subledger_id, used_by_ref, active_key, settled_amount, writeoff_amount, over_amount
     FROM receivable_payment_usage WHERE used_by_type = 'AUTO_MATCH' AND subledger_id IS NOT NULL`
  );
  const usageByItem = new Map<number, any[]>();
  for (const row of (rows || []) as any[]) {
    const key = Number(row.subledger_id);
    const list = usageByItem.get(key);
    if (list) list.push(row);
    else usageByItem.set(key, [row]);
  }
  for (const item of matched) {
    const usage = usageByItem.get(Number(item.id)) || [];
    const notes = String(item.notes || '');
    const recorded = new Set(usage.filter((row) => row.settled_amount !== null).map((row) => String(row.used_by_ref)));
    const refs = [String(item.auto_match_batch_id), ...usage.filter((row) => row.active_key).map((row) => String(row.used_by_ref)),
      ...batchesInNotes(notes).filter((ref) => !notes.includes(`[VOID ${ref}:`))];
    if (refs.some((ref) => !recorded.has(ref))) continue;
    const active = usage.filter((row) => row.active_key);
    const sum = (key: string) => roundMoney(active.reduce((total, row) => total + (Number(row[key]) || 0), 0));
    totals.set(Number(item.id), { settled: sum('settled_amount'), writeoff: sum('writeoff_amount'), over: sum('over_amount') });
  }
  return totals;
}

const resolveStatus = (remaining: number, settled: number, adjusted: number): 'SETTLED' | 'PARTIAL' | 'OPEN' =>
  remaining <= 0.009 ? 'SETTLED' : settled > 0.009 || adjusted > 0.009 ? 'PARTIAL' : 'OPEN';

/**
 * คืนยอดลูกหนี้รายตัวเฉพาะส่วนที่ชุดตัดเร็วนี้ลงไว้ ชุดอื่นของลูกหนี้รายเดียวกันยังมีผลตามเดิม
 * ต้องเรียกใน transaction ก่อน releasePaymentUsage คืนจำนวนลูกหนี้ที่แก้ยอด
 */
export async function reverseAutoMatchOnSubledger(
  connection: QueryConnection,
  batchRef: string,
  reason: string,
  options?: { alsoVoiding?: string[] }
): Promise<number> {
  const [itemRows] = await connection.query(
    `SELECT id, initial_debt, settled_amount, adjusted_amount, writeoff_amount, over_amount, notes, auto_match_batch_id
     FROM ar_subledger_item
     WHERE auto_match_batch_id = ? OR LOCATE(?, notes) > 0
        OR id IN (SELECT subledger_id FROM receivable_payment_usage
                  WHERE used_by_type = 'AUTO_MATCH' AND used_by_ref = ? AND active_key IS NOT NULL)
     FOR UPDATE`,
    [batchRef, `[AutoMatch ${batchRef} `, batchRef]
  );
  const items = ((itemRows || []) as any[]).filter((row) => !String(row.notes || '').includes(`[VOID ${batchRef}:`));
  if (items.length === 0) return 0;

  const usageByItem = new Map<number, any[]>();
  for (let i = 0; i < items.length; i += 1000) {
    const ids = items.slice(i, i + 1000).map((row) => Number(row.id));
    const [usageRows] = await connection.query(
      `SELECT subledger_id, used_by_ref, settled_amount, writeoff_amount, over_amount
       FROM receivable_payment_usage
       WHERE used_by_type = 'AUTO_MATCH' AND active_key IS NOT NULL
         AND subledger_id IN (${ids.map(() => '?').join(',')})
       ORDER BY id ASC`,
      ids
    );
    for (const row of (usageRows || []) as any[]) {
      const key = Number(row.subledger_id);
      usageByItem.set(key, [...(usageByItem.get(key) || []), row]);
    }
  }

  // หมายเหตุถูกตัดที่ 500 ตัวอักษร จึงดูจากรายการคุมว่าชุดใดยังมีผล
  const noteRefs = [...new Set(items.flatMap((row) => batchesInNotes(row.notes)))].filter((ref) => ref !== batchRef);
  const activeRefs = new Set<string>();
  for (let i = 0; i < noteRefs.length; i += 1000) {
    const part = noteRefs.slice(i, i + 1000);
    const [activeRows] = await connection.query(
      `SELECT DISTINCT auto_match_batch_id AS ref FROM ar_trial_balance_manual_entry
       WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE' AND auto_match_batch_id IN (${part.map(() => '?').join(',')})`,
      part
    );
    for (const row of (activeRows || []) as any[]) activeRefs.add(String(row.ref));
  }

  const ignored = new Set([batchRef, ...(options?.alsoVoiding || [])]);
  for (const item of items) {
    const usage = usageByItem.get(Number(item.id)) || [];
    const own = usage.find((row) => String(row.used_by_ref) === batchRef && row.settled_amount !== null);
    const otherRefs = [
      ...batchesInNotes(item.notes).filter((ref) => activeRefs.has(ref)),
      ...usage.map((row) => String(row.used_by_ref)),
    ].filter((ref) => !ignored.has(ref));
    if (!own && otherRefs.length > 0) {
      throw new Error(
        `ยกเลิกชุด ${batchRef} ไม่ได้ เพราะมีลูกหนี้ที่ถูกตัดด้วยชุดอื่นด้วย และชุดนี้บันทึกก่อนที่ระบบจะเก็บยอดแยกรายชุด กรุณาให้ฝ่ายบัญชีตรวจยอดและลงรายการปรับปรุง`
      );
    }

    // ชุดเก่าที่ไม่มียอดแยก และเป็นชุดเดียวของลูกหนี้: คืนทั้งหมด ยอดจากใบสำคัญจะลงใหม่ตอนคำนวณงวด
    const settled = own ? roundMoney(Math.max(0, roundMoney(item.settled_amount) - roundMoney(own.settled_amount))) : 0;
    const writeoffBack = roundMoney(own ? own.writeoff_amount : item.writeoff_amount);
    const writeoff = roundMoney(Math.max(0, roundMoney(item.writeoff_amount) - writeoffBack));
    const adjusted = roundMoney(Math.max(0, roundMoney(item.adjusted_amount) - writeoffBack));
    const over = own ? roundMoney(Math.max(0, roundMoney(item.over_amount) - roundMoney(own.over_amount))) : 0;
    const remaining = roundMoney(Math.max(0, roundMoney(item.initial_debt) - settled - adjusted));
    await connection.query(
      `UPDATE ar_subledger_item
       SET settled_amount = ?, adjusted_amount = ?, writeoff_amount = ?, over_amount = ?,
           remaining_balance = ?, status = ?, auto_match_batch_id = ?,
           notes = LEFT(CONCAT_WS(' | ', notes, ?), 500)
       WHERE id = ?`,
      [
        settled,
        adjusted,
        writeoff,
        over,
        remaining,
        resolveStatus(remaining, settled, adjusted),
        otherRefs[otherRefs.length - 1] || null,
        `[VOID ${batchRef}: ${reason}]`,
        Number(item.id),
      ]
    );
  }
  return items.length;
}

/**
 * คืนลูกหนี้ที่โอนย้ายบัญชีในงวดนี้กลับไปบัญชีเดิม ใช้ตอนล้างข้อมูลงวด เพราะรายการคู่ Dr./Cr. จะถูกลบ
 * ต้องเรียกใน transaction หลังยกเลิกการตัดหนี้ของงวดนี้แล้ว คืนจำนวนรายการที่โอนกลับ
 */
export async function reverseReclassOfPeriod(
  connection: QueryConnection,
  periodYm: string,
  reason: string
): Promise<number> {
  const [rows] = await connection.query(
    `SELECT id, visit_key FROM ar_subledger_item
     WHERE visit_key LIKE 'RECL:%' AND origin_period_ym = ? ORDER BY id DESC FOR UPDATE`,
    [periodYm]
  );
  let reversed = 0;
  // โอนต่อกันหลายทอดต้องคืนจากทอดสุดท้าย จึงอ่านแถวใหม่ทุกครั้ง
  for (const { id, visit_key: key } of (rows || []) as any[]) {
    const sourceId = Number(String(key).split(':')[2]);
    const [pair] = await connection.query(
      `SELECT id, initial_debt, settled_amount, adjusted_amount, status FROM ar_subledger_item WHERE id IN (?, ?) FOR UPDATE`,
      [Number(id), sourceId]
    );
    const target = ((pair || []) as any[]).find((row) => Number(row.id) === Number(id));
    const source = ((pair || []) as any[]).find((row) => Number(row.id) === sourceId);
    if (!target) continue;
    if (
      !source ||
      String(source.status) !== 'WRITTEN_OFF' ||
      String(target.status) === 'WRITTEN_OFF' ||
      Math.abs(roundMoney(target.settled_amount)) > 0.009 ||
      Math.abs(roundMoney(target.adjusted_amount)) > 0.009
    ) {
      throw new Error('ล้างงวดนี้ไม่ได้ มีลูกหนี้ที่โอนย้ายบัญชีในงวดนี้ แล้วถูกตัดหนี้หรือโอนต่อในภายหลัง กรุณายกเลิกรายการนั้นก่อน');
    }
    const settled = roundMoney(source.settled_amount);
    const adjusted = roundMoney(Math.max(0, roundMoney(source.adjusted_amount) - roundMoney(target.initial_debt)));
    const remaining = roundMoney(Math.max(0, roundMoney(source.initial_debt) - settled - adjusted));
    await connection.query(
      `UPDATE ar_subledger_item
       SET adjusted_amount = ?, remaining_balance = ?, status = ?, notes = LEFT(CONCAT_WS(' | ', notes, ?), 500)
       WHERE id = ?`,
      [adjusted, remaining, resolveStatus(remaining, settled, adjusted), `[คืนการโอนย้าย: ${reason}]`, sourceId]
    );
    await connection.query(`DELETE FROM ar_subledger_item WHERE id = ?`, [Number(id)]);
    reversed += 1;
  }
  return reversed;
}

/**
 * เปิดลูกหนี้ที่ถูกปิดด้วยการตัดเหมาของงวดนี้ เมื่อรายการตัดเหมาในงบทดลองถูกลบ
 * ข้อมูลเก่าไม่มี capitation_amount ถือว่ายอดปรับปรุงทั้งหมดมาจากการตัดเหมา
 * (MySQL กำหนดค่าตามลำดับ บรรทัดถัดไปจึงใช้ adjusted_amount และ remaining_balance ค่าใหม่)
 */
export async function reopenCapitationItems(
  connection: QueryConnection,
  accountCode: string,
  periodEndDate: string
): Promise<number> {
  const [result] = await connection.query(
    `UPDATE ar_subledger_item
     SET adjusted_amount = GREATEST(0, adjusted_amount - COALESCE(capitation_amount, adjusted_amount)),
         remaining_balance = GREATEST(0, initial_debt - settled_amount - adjusted_amount),
         status = CASE
           WHEN remaining_balance <= 0.009 THEN 'SETTLED'
           WHEN settled_amount > 0.009 OR adjusted_amount > 0.009 THEN 'PARTIAL'
           ELSE 'OPEN' END,
         capitation_amount = NULL,
         last_settled_date = IF(settled_amount > 0.009, last_settled_date, NULL),
         notes = NULLIF(TRIM(BOTH ' | ' FROM REPLACE(notes, ?, '')), '')
     WHERE account_code = ? AND last_settled_date = ? AND LOCATE(?, notes) > 0 AND status <> 'WRITTEN_OFF'`,
    [CAPITATION_NOTE, accountCode, periodEndDate, CAPITATION_NOTE]
  );
  return Number(result?.affectedRows || 0);
}
