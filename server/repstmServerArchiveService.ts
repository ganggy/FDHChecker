import { promises as fs } from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';

export type RepstmArchiveFileType = 'REP' | 'STM' | 'INV' | 'OTHER';
export type RepstmArchivePatientType = 'OPD' | 'IPD' | 'ALL';
export type RepstmArchiveImportStatus = 'imported' | 'not_imported' | 'unknown';

export interface RepstmArchiveFileEntry {
  relativePath: string;
  filename: string;
  extension: string;
  fileType: RepstmArchiveFileType;
  yearMonth: string; // e.g. '202612' or 'unknown'
  monthLabel: string; // e.g. 'ธ.ค. 2569'
  fiscalYear: number | null; // Buddhist fiscal year e.g. 2570
  schemeCode: string; // UCS | OFC | LGO | BKK | SSS | OTHER
  schemeLabel: string;
  patientType: RepstmArchivePatientType;
  sizeBytes: number;
  modifiedAt: string;
  importStatus: RepstmArchiveImportStatus;
}

export interface RepstmArchiveMonthSummary {
  yearMonth: string;
  monthLabel: string;
  fiscalYear: number | null;
  totalCount: number;
  repCount: number;
  stmCount: number;
  invCount: number;
  otherCount: number;
  totalBytes: number;
}

export interface RepstmArchiveListResult {
  archiveRoot: string;
  summary: {
    totalFiles: number;
    totalBytes: number;
    repCount: number;
    stmCount: number;
    invCount: number;
    otherCount: number;
    monthCount: number;
    importedCount: number;
    latestModifiedAt: string | null;
  };
  months: RepstmArchiveMonthSummary[];
  files: RepstmArchiveFileEntry[];
}

export interface RepstmArchiveFilterOptions {
  yearMonth?: string;
  fileType?: string;
  schemeCode?: string;
  patientType?: string;
  importStatus?: string;
  search?: string;
}

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

const ALLOWED_EXTENSIONS = new Set(['.xls', '.xlsx', '.xml', '.zip', '.csv', '.pdf', '.txt']);

export const formatThaiYearMonth = (yearMonth: string): { monthLabel: string; fiscalYear: number | null } => {
  const clean = String(yearMonth || '').trim();
  if (!/^\d{6}$/.test(clean)) {
    return { monthLabel: 'ไม่ระบุเดือน', fiscalYear: null };
  }
  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(4, 6));
  if (!Number.isFinite(year) || month < 1 || month > 12) {
    return { monthLabel: clean, fiscalYear: null };
  }
  const beYear = year >= 2400 ? year : year + 543;
  const fiscalYear = month >= 10 ? beYear + 1 : beYear;
  return {
    monthLabel: `${THAI_MONTHS_SHORT[month - 1]} ${beYear}`,
    fiscalYear,
  };
};

export const classifyArchiveFileType = (folderHint: string, filename: string): RepstmArchiveFileType => {
  const folder = String(folderHint || '').trim().toUpperCase();
  const upper = String(filename || '').trim().toUpperCase();
  if (folder === 'REP') return 'REP';
  if (folder === 'STM') return 'STM';
  if (folder === 'INV') return 'INV';
  if (upper.includes('INV_') || upper.startsWith('INV') || upper.includes('INVOICE')) return 'INV';
  if (upper.startsWith('STM_') || upper.includes('_STM_') || upper.includes('STATEMENT')) return 'STM';
  if (upper.startsWith('ECLAIM_') || upper.startsWith('REP_') || upper.includes('_REP_')) return 'REP';
  return 'OTHER';
};

export const parseArchiveFilenameMeta = (
  filename: string,
): { schemeCode: string; schemeLabel: string; patientType: RepstmArchivePatientType } => {
  const upper = String(filename || '').toUpperCase();

  let patientType: RepstmArchivePatientType = 'ALL';
  if (/(?:^|_)(IP|IPD|IPCS|IPLGO|IPBKK|IPUCS|IPOFC|IPSSS)(?:_|\d|$)/.test(upper)) {
    patientType = 'IPD';
  } else if (/(?:^|_)(OP|OPD|OPCS|OPLGO|OPBKK|OPUCS|OPOFC|OPSSS)(?:_|\d|$)/.test(upper)) {
    patientType = 'OPD';
  }

  let schemeCode = 'OTHER';
  let schemeLabel = 'อื่นๆ';
  if (/(?:^|_)(?:OP|IP)?UCS(?:_|\d|$)|ECLAIM_\d+_(?:OP|IP)_/.test(upper)) {
    schemeCode = 'UCS';
    schemeLabel = 'บัตรทอง (UCS)';
  } else if (/(?:^|_)(?:OP|IP)?LGO(?:_|\d|$)/.test(upper)) {
    schemeCode = 'LGO';
    schemeLabel = 'อปท. (LGO)';
  } else if (/(?:^|_)(?:OP|IP)?(?:CS|OFC)(?:_|\d|$)/.test(upper)) {
    schemeCode = 'OFC';
    schemeLabel = 'ข้าราชการ (OFC)';
  } else if (/(?:^|_)(?:OP|IP)?BKK(?:_|\d|$)/.test(upper)) {
    schemeCode = 'BKK';
    schemeLabel = 'กทม. (BKK)';
  } else if (/(?:^|_)(?:OP|IP)?(?:SSS|SSOP)(?:_|\d|$)/.test(upper)) {
    schemeCode = 'SSS';
    schemeLabel = 'ประกันสังคม (SSS)';
  }

  return { schemeCode, schemeLabel, patientType };
};

export const extractYearMonthFromPath = (segments: string[], filename: string): string => {
  for (const seg of segments) {
    if (/^20\d{4}$/.test(seg)) return seg;
  }
  const ceMatch = filename.match(/(20\d{2})(0[1-9]|1[0-2])/);
  if (ceMatch) return `${ceMatch[1]}${ceMatch[2]}`;
  const beMatch = filename.match(/(25\d{2})(0[1-9]|1[0-2])/);
  if (beMatch) {
    const ceYear = Number(beMatch[1]) - 543;
    return `${ceYear}${beMatch[2]}`;
  }
  return 'unknown';
};

export const resolveSafeArchiveFilePath = (archiveRoot: string, relativePath: string): string => {
  const raw = String(relativePath || '').trim();
  if (!raw || raw.includes('\0')) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }
  const normalizedRel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalizedRel.split('/').some((seg) => seg === '..' || seg === '')) {
    throw new Error('เส้นทางไฟล์ไม่อนุญาตให้เข้าถึงนอกโฟลเดอร์จัดเก็บ');
  }
  const resolvedRoot = path.resolve(archiveRoot);
  const resolvedTarget = path.resolve(resolvedRoot, normalizedRel);
  if (resolvedTarget === resolvedRoot || !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error('เส้นทางไฟล์อยู่นอกโฟลเดอร์จัดเก็บ');
  }
  return resolvedTarget;
};

const walkArchiveDirectory = async (
  rootDir: string,
  currentDir: string,
  out: Array<{ relativePath: string; fullPath: string; sizeBytes: number; modifiedAt: string }>,
): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkArchiveDirectory(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) continue;
      try {
        const stat = await fs.stat(fullPath);
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        out.push({
          relativePath: rel,
          fullPath,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      } catch {
        // skip unreadable file
      }
    }
  }
};

export const listRepstmArchiveFiles = async (
  archiveRoot: string,
  filters: RepstmArchiveFilterOptions = {},
  importedFilenames?: Set<string>,
): Promise<RepstmArchiveListResult> => {
  const resolvedRoot = path.resolve(archiveRoot);
  const rawFiles: Array<{ relativePath: string; fullPath: string; sizeBytes: number; modifiedAt: string }> = [];
  await walkArchiveDirectory(resolvedRoot, resolvedRoot, rawFiles);

  const monthMap = new Map<string, RepstmArchiveMonthSummary>();
  let totalBytes = 0;
  let repCount = 0;
  let stmCount = 0;
  let invCount = 0;
  let otherCount = 0;
  let importedCount = 0;
  let latestModifiedAt: string | null = null;

  const allEntries: RepstmArchiveFileEntry[] = rawFiles.map((item) => {
    const segments = item.relativePath.split('/');
    const filename = segments[segments.length - 1] || item.relativePath;
    const parentFolder = segments.length >= 2 ? segments[segments.length - 2] : '';
    const fileType = classifyArchiveFileType(parentFolder, filename);
    const yearMonth = extractYearMonthFromPath(segments.slice(0, -1), filename);
    const { monthLabel, fiscalYear } = formatThaiYearMonth(yearMonth);
    const { schemeCode, schemeLabel, patientType } = parseArchiveFilenameMeta(filename);
    const extension = path.extname(filename).toLowerCase().replace(/^\./, '');

    let importStatus: RepstmArchiveImportStatus = 'unknown';
    if (importedFilenames) {
      importStatus = importedFilenames.has(filename.toLowerCase()) ? 'imported' : 'not_imported';
    }

    totalBytes += item.sizeBytes;
    if (fileType === 'REP') repCount += 1;
    else if (fileType === 'STM') stmCount += 1;
    else if (fileType === 'INV') invCount += 1;
    else otherCount += 1;
    if (importStatus === 'imported') importedCount += 1;
    if (!latestModifiedAt || item.modifiedAt > latestModifiedAt) {
      latestModifiedAt = item.modifiedAt;
    }

    const existingMonth = monthMap.get(yearMonth) || {
      yearMonth,
      monthLabel,
      fiscalYear,
      totalCount: 0,
      repCount: 0,
      stmCount: 0,
      invCount: 0,
      otherCount: 0,
      totalBytes: 0,
    };
    existingMonth.totalCount += 1;
    if (fileType === 'REP') existingMonth.repCount += 1;
    else if (fileType === 'STM') existingMonth.stmCount += 1;
    else if (fileType === 'INV') existingMonth.invCount += 1;
    else existingMonth.otherCount += 1;
    existingMonth.totalBytes += item.sizeBytes;
    monthMap.set(yearMonth, existingMonth);

    return {
      relativePath: item.relativePath,
      filename,
      extension,
      fileType,
      yearMonth,
      monthLabel,
      fiscalYear,
      schemeCode,
      schemeLabel,
      patientType,
      sizeBytes: item.sizeBytes,
      modifiedAt: item.modifiedAt,
      importStatus,
    };
  });

  const months = [...monthMap.values()].sort((a, b) => {
    if (a.yearMonth === 'unknown') return 1;
    if (b.yearMonth === 'unknown') return -1;
    return b.yearMonth.localeCompare(a.yearMonth);
  });

  const filterMonth = String(filters.yearMonth || '').trim();
  const filterType = String(filters.fileType || '').trim().toUpperCase();
  const filterScheme = String(filters.schemeCode || '').trim().toUpperCase();
  const filterPatient = String(filters.patientType || '').trim().toUpperCase();
  const filterImport = String(filters.importStatus || '').trim().toLowerCase();
  const filterSearch = String(filters.search || '').trim().toLowerCase();

  const filtered = allEntries
    .filter((entry) => {
      if (filterMonth && filterMonth !== 'ALL' && entry.yearMonth !== filterMonth) return false;
      if (filterType && filterType !== 'ALL' && entry.fileType !== filterType) return false;
      if (filterScheme && filterScheme !== 'ALL' && entry.schemeCode !== filterScheme) return false;
      if (filterPatient && filterPatient !== 'ALL' && entry.patientType !== filterPatient) return false;
      if (filterImport && filterImport !== 'all' && entry.importStatus !== filterImport) return false;
      if (filterSearch) {
        const hay = `${entry.filename} ${entry.relativePath} ${entry.schemeLabel} ${entry.monthLabel}`.toLowerCase();
        if (!hay.includes(filterSearch)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.yearMonth !== b.yearMonth) {
        if (a.yearMonth === 'unknown') return 1;
        if (b.yearMonth === 'unknown') return -1;
        return b.yearMonth.localeCompare(a.yearMonth);
      }
      if (a.modifiedAt !== b.modifiedAt) return b.modifiedAt.localeCompare(a.modifiedAt);
      return a.filename.localeCompare(b.filename);
    });

  return {
    archiveRoot: resolvedRoot,
    summary: {
      totalFiles: allEntries.length,
      totalBytes,
      repCount,
      stmCount,
      invCount,
      otherCount,
      monthCount: months.length,
      importedCount,
      latestModifiedAt,
    },
    months,
    files: filtered,
  };
};

export const MAX_ARCHIVE_ZIP_FILES = 500;
export const MAX_ARCHIVE_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB

export const buildRepstmArchiveZipBuffer = async (
  archiveRoot: string,
  relativePaths: string[],
): Promise<{ buffer: Buffer; fileCount: number; totalBytes: number }> => {
  const uniquePaths = [...new Set(relativePaths.map((p) => String(p || '').trim()).filter(Boolean))];
  if (uniquePaths.length === 0) {
    throw new Error('กรุณาเลือกไฟล์อย่างน้อย 1 ไฟล์');
  }
  if (uniquePaths.length > MAX_ARCHIVE_ZIP_FILES) {
    throw new Error(`ดาวน์โหลดพร้อมกันได้ไม่เกิน ${MAX_ARCHIVE_ZIP_FILES} ไฟล์ต่อครั้ง`);
  }

  const zip = new AdmZip();
  let totalBytes = 0;
  let fileCount = 0;

  for (const rel of uniquePaths) {
    const absPath = resolveSafeArchiveFilePath(archiveRoot, rel);
    const stat = await fs.stat(absPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      throw new Error(`ไม่พบไฟล์บนเซิร์ฟเวอร์: ${rel}`);
    }
    totalBytes += stat.size;
    if (totalBytes > MAX_ARCHIVE_ZIP_BYTES) {
      throw new Error('ขนาดไฟล์รวมเกิน 250 MB กรุณาแบ่งดาวน์โหลดเป็นรอบย่อย');
    }
    const content = await fs.readFile(absPath);
    const zipEntryPath = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    zip.addFile(zipEntryPath, content);
    fileCount += 1;
  }

  return {
    buffer: zip.toBuffer(),
    fileCount,
    totalBytes,
  };
};
