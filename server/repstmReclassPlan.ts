/**
 * Works out how eclaim_* rows wrongly stored as STM should be moved to REP.
 * Pure rules only: nothing here reads or writes a database.
 */
export interface SourceRow { tranId: string; batchId: number; fileDate: string }
export interface StatementRow { tranId: string; fromEclaim: boolean; paid: number; group: string; visitHasOfficialStm: boolean }

export interface ReclassPlan {
  /** REP rows to add or refresh, by the batch holding the newest copy. */
  repUpsert: Map<number, Set<string>>;
  repMissing: number;
  repOutdated: number;
  repAlreadyCurrent: number;
  /** Real STM rows an eclaim_* file overwrote, by the batch that can restore them. */
  statementRestore: Map<number, Set<string>>;
  restoreCount: number;
  restorePaidNow: number;
  /** Real STM rows that are not in the statement table at all. */
  officialMissing: number;
  /** eclaim_* rows with no real STM row for the same TRAN_ID. */
  removeCount: number;
  removePaid: number;
  removeByGroup: Map<string, { count: number; paid: number; overlapCount: number; overlapPaid: number }>;
  rowsWithoutTranId: number;
}

/** Date in names such as eclaim_00000_OP_25691217_1.xls, as YYYYMMDD in the Buddhist era. */
export const eclaimFileDate = (fileName: string): string => (
  /(?:^|_)(25\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=_|\.|$)/.exec(fileName)?.[1] || ''
);

const isNewer = (candidate: SourceRow, current: SourceRow) => (
  candidate.fileDate > current.fileDate
  || (candidate.fileDate === current.fileDate && candidate.batchId > current.batchId)
);

const newestByTran = (rows: SourceRow[]) => {
  const newest = new Map<string, SourceRow>();
  for (const row of rows) {
    if (!row.tranId) continue;
    const current = newest.get(row.tranId);
    if (!current || isNewer(row, current)) newest.set(row.tranId, row);
  }
  return newest;
};

const addTo = (target: Map<number, Set<string>>, row: SourceRow) => {
  const set = target.get(row.batchId) || new Set<string>();
  set.add(row.tranId);
  target.set(row.batchId, set);
};

export const buildReclassPlan = (input: {
  eclaimRows: SourceRow[];
  /** fileDate is not needed here: the latest imported batch is the one in use. */
  officialRows: SourceRow[];
  repDates: Map<string, string>;
  statementRows: StatementRow[];
}): ReclassPlan => {
  const plan: ReclassPlan = {
    repUpsert: new Map(), repMissing: 0, repOutdated: 0, repAlreadyCurrent: 0,
    statementRestore: new Map(), restoreCount: 0, restorePaidNow: 0, officialMissing: 0,
    removeCount: 0, removePaid: 0, removeByGroup: new Map(),
    rowsWithoutTranId: input.eclaimRows.filter((row) => !row.tranId).length,
  };

  for (const [tranId, row] of newestByTran(input.eclaimRows)) {
    const existing = input.repDates.get(tranId);
    if (existing === undefined) plan.repMissing += 1;
    else if (existing < row.fileDate) plan.repOutdated += 1;
    else { plan.repAlreadyCurrent += 1; continue; }
    addTo(plan.repUpsert, row);
  }

  const official = newestByTran(input.officialRows);
  const stored = new Set<string>();
  for (const row of input.statementRows) {
    if (row.tranId) stored.add(row.tranId);
    if (!row.fromEclaim) continue;
    const source = official.get(row.tranId);
    if (source) {
      addTo(plan.statementRestore, source);
      plan.restoreCount += 1;
      plan.restorePaidNow += row.paid;
      continue;
    }
    plan.removeCount += 1;
    plan.removePaid += row.paid;
    const group = plan.removeByGroup.get(row.group) || { count: 0, paid: 0, overlapCount: 0, overlapPaid: 0 };
    group.count += 1;
    group.paid += row.paid;
    if (row.visitHasOfficialStm) {
      group.overlapCount += 1;
      group.overlapPaid += row.paid;
    }
    plan.removeByGroup.set(row.group, group);
  }
  for (const tranId of official.keys()) if (!stored.has(tranId)) plan.officialMissing += 1;
  return plan;
};

export interface ChainBatch {
  id: number; type: string; file: string; sheet: string; subfile: boolean; active: boolean; eclaim: boolean; replaces: number;
}

/**
 * Some eclaim_* files are stored twice, as STM and as REP. This lists how the STM copy can sit
 * behind the REP one in the replacement history without bringing an older batch back to life.
 * Batches that supplied rows to rep_data are left active.
 */
export const planTwinChain = (batches: ChainBatch[], inUse: Set<number>) => {
  const byId = new Map(batches.map((batch) => [batch.id, batch]));
  const keyOf = (batch: ChainBatch) => [batch.file, batch.sheet, batch.subfile].join('\u0000');
  const twins = new Map<string, ChainBatch>();
  for (const batch of batches) {
    if (!batch.eclaim || batch.type !== 'REP' || !batch.active) continue;
    const current = twins.get(keyOf(batch));
    if (!current || batch.id > current.id) twins.set(keyOf(batch), batch);
  }
  const links: { batchId: number; twinId: number; tailId: number; tailReplaces: number }[] = [];
  const usedTwins = new Set<number>();
  for (const batch of batches) {
    if (!batch.eclaim || batch.type !== 'STM' || !batch.active || inUse.has(batch.id)) continue;
    const twin = twins.get(keyOf(batch));
    if (!twin || usedTwins.has(twin.id)) continue;
    let tail = batch;
    const seen = new Set([batch.id]);
    while (tail.replaces && byId.has(tail.replaces) && !seen.has(tail.replaces)) {
      tail = byId.get(tail.replaces) as ChainBatch;
      seen.add(tail.id);
    }
    if (seen.has(twin.id) || seen.has(twin.replaces)) continue;
    usedTwins.add(twin.id);
    links.push({ batchId: batch.id, twinId: twin.id, tailId: tail.id, tailReplaces: twin.replaces });
  }
  return links;
};

/** Stage B changes reported money, so it runs only on the exact figures accounting approved. */
export const assertStageBApproved = (
  plan: Pick<ReclassPlan, 'repMissing' | 'repOutdated' | 'restoreCount' | 'removeCount' | 'removePaid'>,
  rows: string,
  amount: string,
) => {
  if (plan.repMissing || plan.repOutdated || plan.restoreCount) throw new Error('ต้องทำระยะ A ให้ครบก่อน');
  if (!/^\d+$/.test(rows) || !/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error('ระบุ --approved-rows และ --approved-amount ตามที่ฝ่ายบัญชีเห็นชอบ');
  }
  if (Number(rows) !== plan.removeCount || Math.round(Number(amount) * 100) !== Math.round(plan.removePaid * 100)) {
    throw new Error(`ตัวเลขที่เห็นชอบไม่ตรงกับฐานจริง (ตอนนี้ ${plan.removeCount} แถว ยอด ${plan.removePaid.toFixed(2)})`);
  }
};
