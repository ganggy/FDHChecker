/** รายชื่อไฟล์ที่พบใน e-Claim ก่อนเริ่มดาวน์โหลด */
export type EclaimListedFile = Record<string, unknown>;

export const hasDownloadLink = (file: EclaimListedFile): boolean => Boolean(file.downloadHref || file.downloadOnclick);

export const getEclaimCanonicalDedupKey = (file: EclaimListedFile): string => {
  const dtype = String(file.detectedType || '').trim().toUpperCase();
  const fname = String(file.filename || '').trim();
  const stem = fname
    .replace(/\.(?:ecd|xlsx?|zip|csv|txt)$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/^((?:eclaim|rep|stm)_[a-z0-9_]+_\d{8}_\d{6,9})_\d{1,4}$/i, '$1')
    .toLowerCase();
  const isConcrete = /^(?:eclaim_\d{5}_|\d{5}_|stm_\d{5}_|rep_\d{5}_|dcmh|ddow|ddsa|dmtb|lgo-hd)/i.test(stem);
  if (isConcrete) {
    return `${dtype}__FILE__${stem}`;
  }
  return `${dtype}__${fname}__${String(file.downloadHref || '')}__${String(file.downloadOnclick || '')}`;
};

/** ไฟล์จากหน้า Statement ของเว็บเดิม ต้องกดโหลดบนหน้าเว็บ จึงใช้ได้เฉพาะตอนที่การล็อกอินยังไม่หลุด */
const needsLegacyStatementPage = (file: EclaimListedFile): boolean => (
  /statementUCSAction|StatementReportWebAction/i.test(String(file.sourcePage || ''))
);

/** เรียงให้ไฟล์จากหน้า Statement ของเว็บเดิมโหลดก่อน ที่เหลือคงลำดับเดิม */
export const orderEclaimDownloads = <T extends { file: EclaimListedFile }>(items: T[]): T[] => [
  ...items.filter((item) => needsLegacyStatementPage(item.file)),
  ...items.filter((item) => !needsLegacyStatementPage(item.file)),
];

/** สรุปหน้าที่เปิดไม่ได้เป็นข้อความเดียวต่อหน้า */
export const describeFailedEclaimPages = (periodsByPage: Map<string, string[]>): string[] => (
  Array.from(periodsByPage, ([page, periods]) => (
    `เปิดหน้า ${page} ไม่ได้ ${periods.length > 3 ? `${periods.length} งวด` : `งวด ${periods.join(', ')}`} รายชื่ออาจไม่ครบ`
  ))
);

/**
 * รวมไฟล์ของงวดที่เพิ่งตรวจเข้ากับรายชื่อเดิม โดยไม่ให้ไฟล์เดียวกันซ้ำ
 * ไฟล์ที่พบครั้งแรกโดยไม่มีลิงก์ จะถูกแทนด้วยรายการเดียวกันที่มีลิงก์ดาวน์โหลด ณ ตำแหน่งเดิม
 */
export const mergeEclaimFiles = (
  current: EclaimListedFile[],
  incoming: EclaimListedFile[],
  allowedPeriods: string[],
): { files: EclaimListedFile[]; changedIndexes: number[] } => {
  const files = [...current];
  const indexByKey = new Map(files.map((file, index) => [getEclaimCanonicalDedupKey(file), index] as const));
  const allowed = new Set(allowedPeriods);
  const changed = new Set<number>();

  for (const file of incoming) {
    const period = String(file.period || '');
    if (allowed.size > 1 && /^\d{6}$/.test(period) && !allowed.has(period)) continue;
    const key = getEclaimCanonicalDedupKey(file);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, files.length);
      changed.add(files.length);
      files.push(file);
    } else if (!hasDownloadLink(files[existingIndex]) && hasDownloadLink(file)) {
      files[existingIndex] = file;
      changed.add(existingIndex);
    }
  }
  return { files, changedIndexes: [...changed] };
};

/** นับไฟล์ที่ยังไม่มีในระบบ แยกตามประเภท */
export const summarizeEclaimFiles = (files: EclaimListedFile[]) => {
  const summary = { newCount: 0, existingCount: 0, newByType: { REP: 0, STM: 0, INV: 0 } };
  for (const file of files) {
    if (file.alreadyImported) {
      summary.existingCount += 1;
      continue;
    }
    summary.newCount += 1;
    const type = String(file.detectedType || '').toUpperCase();
    if (type === 'REP' || type === 'STM' || type === 'INV') summary.newByType[type] += 1;
  }
  return summary;
};
