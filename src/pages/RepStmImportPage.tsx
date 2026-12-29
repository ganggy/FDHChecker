import { bangkokDate, bangkokMonthRange } from '../utils/dateUtils';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { eclaimGlobalSyncState } from '../services/eclaimGlobalSyncState';
import * as XLSX from 'xlsx';
import {
  analyzeRepstmArchiveFile,
  fetchRcmdbData,
  fetchRepstmBatchDetail,
  fetchRepstmBatches,
  importRepstmData,
  preflightRepstmFiles,
} from '../services/hosxpService';
import { navigateFromDashboard } from '../utils/navigationState';
import {
  detectRepstmImportType,
  detectTypeFromFileName,
  detectTypeFromSheetName,
  isEclaimResponseFileName,
  isDataSheetZero,
  includeAuditSupplement,
  type RepstmImportType,
} from '../utils/repstmImportClassification';
import { RepStmImportDetail } from '../components/RepStmImportDetail';
import { ArTabs } from '../components/ArPage';
import { Progress, RsDialog } from '../components/RepStmParts';
import { CountTabs, Field, Notice, Pill, WorkHead } from '../components/WorkPage';
import { describeFailedEclaimPages, hasDownloadLink, mergeEclaimFiles, orderEclaimDownloads, summarizeEclaimFiles } from '../utils/eclaimFileList';
import { collectRowHeaders, parseWorksheetRows } from '../utils/repstmWorksheetParsing';

type ImportType = RepstmImportType;

interface ImportBatch {
  id: number;
  data_type: ImportType;
  source_filename: string;
  sheet_name?: string;
  is_subfile?: number | boolean;
  imported_by?: string;
  row_count: number;
  notes?: string;
  replaces_batch_id?: number | null;
  completeness_score?: number;
  distinct_record_count?: number;
  created_at: string;
}

interface ImportedRow {
  id: number;
  batch_id: number;
  rep_no?: string;
  seq_no?: number;
  tran_id?: string;
  hcode?: string;
  row_no: number;
  ref_key?: string;
  hn?: string;
  vn?: string;
  an?: string;
  pid?: string;
  patient_name?: string;
  department?: string;
  amount?: number;
  income?: number;
  compensated?: number;
  diff?: number;
  service_date?: string;
  source_filename?: string;
  raw_data: Record<string, unknown> | string;
  created_at: string;
}

type QueueStatus = 'parsing' | 'ready' | 'importing' | 'success' | 'duplicate' | 'error';

interface ImportQueueItem {
  id: string;
  file: File;
  fileName: string;
  fileHash?: string;
  fileSize?: number;
  relativePath?: string;
  forcedType?: ImportType;
  detectedType?: ImportType;
  sheetName: string;
  isSubfile?: boolean;
  headers: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  status: QueueStatus;
  progress?: number;
  message?: string;
  importerId?: string;
  importerLabel?: string;
  summary?: Record<string, unknown>;
  archiveSummaries?: Record<string, unknown>[];
  archiveEntries?: Array<{ name: string; size: number; kind: string }>;
  sourceEntryName?: string;
}

interface DetailViewState {
  title: string;
  subtitle?: string;
  importerType?: ImportType;
  importerLabel?: string;
  headers: string[];
  rows: Record<string, unknown>[];
  summaries?: Record<string, unknown>[];
  archiveEntries?: Array<{ name: string; size: number; kind: string }>;
}

type EclaimPipelineStatus = 'downloading' | 'downloaded' | 'importing' | 'success' | 'duplicate' | 'error';

interface EclaimPipelineState {
  status: EclaimPipelineStatus;
  message: string;
}

/** สถานะที่ใช้ร่วมกันเมื่อหนึ่งรอบการดึงแบ่งโหลดหลายชุดตามงวด */
interface EclaimDownloadRun {
  usedFilenames: Set<string>;
  errors: string[];
  started: boolean;
  importedFiles: number;
  failedFiles: number;
  /** จำนวนครั้งที่รอสแกน ThaID ใหม่ในรอบนี้ */
  relogins: number;
  loginLost: boolean;
}

/** กันไม่ให้ขอสแกนวนไม่จบ หากสแกนแล้วเว็บยังไม่ยอมให้เข้า */
const MAX_ECLAIM_RELOGINS = 3;

const createEclaimDownloadRun = (): EclaimDownloadRun => ({ usedFilenames: new Set(), errors: [], started: false, importedFiles: 0, failedFiles: 0, relogins: 0, loginLost: false });

const getEclaimFileKey = (file: Record<string, unknown>, index = 0) => [
  String(file.period || file._period || ''),
  String(file.detectedType || ''),
  String(file.filename || file.fileName || file.name || ''),
  String(file.downloadHref || ''),
  String(file.downloadOnclick || ''),
  String(index),
].join('|');

const getEclaimStableSignature = (file: Record<string, unknown>) => [
  String(file.detectedType || ''),
  String(file.filename || file.fileName || file.name || ''),
  String(file.downloadHref || ''),
  String(file.downloadOnclick || ''),
].join('|');

const isPermanentEclaimDownloadError = (message: string) =>
  /มีเฉพาะไฟล์สรุป PDF|ไม่พบไฟล์ดาวน์โหลด|is not defined|รูปแบบไฟล์ยังไม่รองรับ|โหลดสคริปต์ดาวน์โหลดไม่สมบูรณ์|ไฟล์ว่างหรือไม่สมบูรณ์|ไฟล์ที่ดาวน์โหลดไม่สมบูรณ์|หน้าเว็บ Error\/Login|ไฟล์ ZIP เสียหาย|ไฟล์ ZIP ว่าง|รูปแบบไฟล์ไม่ถูกต้อง/i.test(message);

const detectImportType = detectRepstmImportType;

const yieldToBrowser = () => new Promise<void>((resolve) => {
  window.requestAnimationFrame(() => resolve());
});

const statusLabelMap: Record<QueueStatus, string> = {
  parsing: 'กำลังอ่านไฟล์',
  ready: 'พร้อมนำเข้า',
  importing: 'กำลังนำเข้า',
  success: 'สำเร็จ',
  duplicate: 'ข้าม/เข้าแล้ว',
  error: 'ผิดพลาด',
};

const statusPercentMap: Record<QueueStatus, number> = {
  parsing: 20,
  ready: 40,
  importing: 75,
  success: 100,
  duplicate: 100,
  error: 100,
};

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const queueTone: Record<QueueStatus, Tone> = {
  parsing: 'warning',
  ready: 'info',
  importing: 'warning',
  success: 'success',
  duplicate: 'neutral',
  error: 'danger',
};

const pipelineTone: Record<EclaimPipelineStatus, Tone> = {
  downloading: 'warning',
  downloaded: 'info',
  importing: 'warning',
  success: 'success',
  duplicate: 'neutral',
  error: 'danger',
};

const pipelineLabel: Record<EclaimPipelineStatus, string> = {
  downloading: 'กำลังดาวน์โหลด',
  downloaded: 'ดาวน์โหลดแล้ว',
  importing: 'กำลังนำเข้า',
  success: 'นำเข้าแล้ว',
  duplicate: 'มีข้อมูลแล้ว',
  error: 'ผิดพลาด',
};

const categoryTone: Record<'active' | 'ready' | 'success' | 'duplicate' | 'error', Tone> = {
  active: 'warning',
  ready: 'info',
  success: 'success',
  duplicate: 'neutral',
  error: 'danger',
};

interface ParsedSheet {
  sheetName: string;
  rows: Record<string, unknown>[];
  headers: string[];
  hintType: ImportType | null;
  isSubfile: boolean;
  importerId?: string;
  importerLabel?: string;
  summary?: Record<string, unknown>;
  archiveSummaries?: Record<string, unknown>[];
  archiveEntries?: Array<{ name: string; size: number; kind: string }>;
  sourceEntryName?: string;
}

/** Scans all sheets in a workbook; returns one ParsedSheet per sheet that has data.
 *  Priority sheet names (from Auto4Rep.EXE) are checked first. */
const readWorkbook = async (
  file: File,
  includeSubfiles = false,
  sourceBuffer?: ArrayBuffer,
  onProgress?: (progress: number, message: string) => void,
  forcedType?: ImportType,
): Promise<ParsedSheet[]> => {
  const buffer = sourceBuffer ?? await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  onProgress?.(44, `เปิดไฟล์แล้ว พบ ${workbook.SheetNames.length.toLocaleString()} Sheet`);
  await yieldToBrowser();
  const fileHint = forcedType || detectTypeFromFileName(file.name);

  const priorityNames = ['statement', 'eclaim', 'invoice', 'individual', 'detail', 'repdata', 'repeclaim'];
  const ordered = [
    ...workbook.SheetNames.filter((s) => priorityNames.some((p) => s.toLowerCase().replace(/[^a-z]/g, '') === p || s.toLowerCase().replace(/[^a-z]/g, '').startsWith(p))),
    ...workbook.SheetNames.filter((s) => !priorityNames.some((p) => s.toLowerCase().replace(/[^a-z]/g, '') === p || s.toLowerCase().replace(/[^a-z]/g, '').startsWith(p))),
  ];

  const results: ParsedSheet[] = [];
  for (let sheetIndex = 0; sheetIndex < ordered.length; sheetIndex += 1) {
    const sheetName = ordered[sheetIndex];
    const progress = 45 + Math.round(((sheetIndex + 1) / Math.max(ordered.length, 1)) * 12);
    onProgress?.(progress, `กำลังอ่าน Sheet ${sheetIndex + 1}/${ordered.length}: ${sheetName}`);
    await yieldToBrowser();
    // ใช้ชนิดจากชื่อไฟล์เป็น hint สำหรับหา header เท่านั้น แล้วตรวจชนิดจริงจาก header อีกครั้ง
    const hintType = fileHint || detectTypeFromSheetName(sheetName);
    const parsed = parseWorksheetRows(workbook.Sheets[sheetName], hintType);
    if (parsed.rows.length > 0) {
      results.push({ sheetName, rows: parsed.rows, headers: parsed.headers, hintType, isSubfile: false });
    }
  }

  const isSupplementarySheet = (sheetName: string, hintType: ImportType | null) => {
    if (isDataSheetZero(sheetName)) return true;
    const compact = sheetName.toLowerCase().replace(/\s+/g, ' ').trim();
    if (/^data\b/.test(compact)) return true;
    if (hintType === 'STM' && (compact.includes('อุทธรณ์') || compact.includes('ผู้พิการ d1'))) return true;
    return false;
  };
  const classifiedResults = results.map((item) => ({
    ...item,
    isSubfile: isSupplementarySheet(item.sheetName, item.hintType),
  }));
  const primaryResults = classifiedResults.filter(({ sheetName, hintType, isSubfile }) => {
    if (isSubfile) return false;
    const compact = sheetName.toLowerCase().replace(/\s+/g, ' ').trim();
    if (hintType === 'REP') return /^(detail|individual|eclaim|repdata|repeclaim)$/.test(compact) || compact.includes('รายละเอียด');
    if (hintType === 'STM') {
      return compact.includes('รายละเอียด')
        || compact === 'พึงรับ'
        || compact === 'statement'
        || /^(detail|individual|eclaim|repdata|repeclaim)$/.test(compact);
    }
    if (hintType === 'INV') return /^(detail|individual|eclaim|inv|invoice)$/.test(compact) || compact.includes('รายละเอียด');
    return false;
  });
  if (primaryResults.length > 0) {
    return [...primaryResults, ...classifiedResults.filter(item => item.isSubfile && includeAuditSupplement(item.sheetName, item.hintType, includeSubfiles))];
  }

  // Fallback: try first sheet without a hint if nothing matched
  if (results.length === 0 && workbook.SheetNames.length > 0) {
    const firstSheet = workbook.SheetNames[0];
    const parsed = parseWorksheetRows(workbook.Sheets[firstSheet], null);
    if (parsed.rows.length > 0) {
      results.push({ sheetName: firstSheet, rows: parsed.rows, headers: parsed.headers, hintType: null, isSubfile: false });
    }
  }

  return classifiedResults.length ? classifiedResults : results;
};

const readImportSource = async (
  file: File,
  includeSubfiles = false,
  sourceBuffer?: ArrayBuffer,
  onProgress?: (progress: number, message: string) => void,
  forcedType?: ImportType,
): Promise<ParsedSheet[]> => {
  if (!/\.zip$/i.test(file.name)) return readWorkbook(file, includeSubfiles, sourceBuffer, onProgress, forcedType);
  onProgress?.(42, 'กำลังส่ง ZIP ไปวิเคราะห์โครงสร้างและข้อมูล');
  await yieldToBrowser();
  const archive = await analyzeRepstmArchiveFile(file);
  return archive.datasets.map((dataset) => ({
    sheetName: dataset.sheetName,
    rows: dataset.rows,
    headers: dataset.headers,
    hintType: dataset.detectedType,
    isSubfile: false,
    importerId: dataset.importerId,
    importerLabel: dataset.importerLabel,
    summary: dataset.summary,
    archiveSummaries: archive.summaries,
    archiveEntries: archive.entries,
    sourceEntryName: dataset.entryName,
  }));
};

export const RepStmImportPage: React.FC<{ currentUserName: string }> = ({ currentUserName }) => {
  const [dataType, setDataType] = useState<ImportType>('REP');
  // ยังไม่ได้พิมพ์เอง (null) ให้ใช้ชื่อผู้ที่ล็อกอิน
  const [importedByInput, setImportedByInput] = useState<string | null>(null);
  const importedBy = importedByInput ?? currentUserName;
  const [notes, setNotes] = useState('');
  const [includeSubfiles, setIncludeSubfiles] = useState(false);
  const [queueItems, setQueueItems] = useState<ImportQueueItem[]>([]);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [rows, setRows] = useState<ImportedRow[]>([]);
  const [detailView, setDetailView] = useState<DetailViewState | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // NHSO eclaim All-in-One Auto Download state
  const today = new Date();
  const currentFiscalStartYearCE = today.getMonth() >= 9 ? today.getFullYear() : today.getFullYear() - 1;
  const prevFiscalStartYearCE = currentFiscalStartYearCE - 1;
  const currentFiscalStart = `${currentFiscalStartYearCE}-10-01`;
  const prevFiscalStart = `${prevFiscalStartYearCE}-10-01`;
  const firstOfMonth = bangkokMonthRange(0, today).start;
  const todayStr = bangkokDate(today);
  const [importSourceTab, setImportSourceTab] = useState<'eclaim' | 'manual'>('eclaim');
  const [eclaimShowSettings, setEclaimShowSettings] = useState(false);
  const [eclaimShowArchive, setEclaimShowArchive] = useState(false);
  const [eclaimUsername, setEclaimUsername] = useState('');
  const [eclaimPassword, setEclaimPassword] = useState('');
  const [eclaimHasPassword, setEclaimHasPassword] = useState(false);
  const [eclaimLoginMode, setEclaimLoginMode] = useState<'auto' | 'password' | 'thaid'>('auto');
  const [eclaimSaveLocalArchive, setEclaimSaveLocalArchive] = useState(true);
  const [eclaimSkipExisting, setEclaimSkipExisting] = useState(true);
  const [eclaimSyncSmtBudget, setEclaimSyncSmtBudget] = useState(true);
  const [eclaimAutoSyncInterval, setEclaimAutoSyncInterval] = useState(0);
  const [eclaimSavingSettings, setEclaimSavingSettings] = useState(false);
  const [eclaimSettingsMsg, setEclaimSettingsMsg] = useState<string | null>(null);
  const [eclaimFunds, setEclaimFunds] = useState<string[]>(['UCS', 'OFC', 'LGO', 'BKK', 'SSS']);
  const [eclaimStartDate, setEclaimStartDate] = useState(prevFiscalStart);
  const [eclaimEndDate, setEclaimEndDate] = useState(todayStr);
  const [eclaimFileType, setEclaimFileType] = useState<'REP' | 'STM' | 'INV' | 'ALL'>('ALL');
  const [workerMaxPages, setWorkerMaxPages] = useState<number>(50);
  const [eclaimBrowserLoading, setEclaimBrowserLoading] = useState(false);
  const [eclaimBrowserReady, setEclaimBrowserReady] = useState(false);
  const [eclaimBrowserAlive, setEclaimBrowserAlive] = useState(false);
  const [eclaimBrowserPhase, setEclaimBrowserPhase] = useState('closed');
  const [eclaimBrowserMessage, setEclaimBrowserMessage] = useState('ยังไม่ได้เริ่มเชื่อมต่อ NHSO e-Claim');
  const [eclaimScreenshotDataUrl, setEclaimScreenshotDataUrl] = useState<string | null>(null);
  const [eclaimQrCodeDataUrl, setEclaimQrCodeDataUrl] = useState<string | null>(null);
  const [eclaimQrTimerText, setEclaimQrTimerText] = useState<string | null>(null);
  const [eclaimQrRefCode, setEclaimQrRefCode] = useState<string | null>(null);
  const [eclaimQrModalOpen, setEclaimQrModalOpen] = useState(false);
  const [eclaimLoading, setEclaimLoading] = useState(false);
  const [eclaimSearchProgress, setEclaimSearchProgress] = useState<string | null>(null);
  const eclaimStopSearchRef = useRef(false);
  const eclaimDownloadAbortRef = useRef<AbortController | null>(null);
  const [eclaimError, setEclaimError] = useState<string | null>(null);
  const [eclaimFiles, setEclaimFiles] = useState<Record<string, unknown>[]>([]);
  const [eclaimSelected, setEclaimSelected] = useState<Set<string>>(new Set());
  const [eclaimDownloading, setEclaimDownloading] = useState(false);
  const [eclaimAutoDownload, setEclaimAutoDownload] = useState(true);
  const [eclaimListedIn, setEclaimListedIn] = useState<string | null>(null);
  const [eclaimAutoImport, setEclaimAutoImport] = useState(true);
  const [eclaimPipeline, setEclaimPipeline] = useState<Record<string, EclaimPipelineState>>({});
  const [eclaimDebugLog, setEclaimDebugLog] = useState<{ period: string; url: string; title: string; rowCount: number; htmlSnippet: string }[]>([]);
  const [eclaimShowDebug, setEclaimShowDebug] = useState(false);
  const [eclaimSmtSyncMessage, setEclaimSmtSyncMessage] = useState<string | null>(null);
  const [eclaimArchiveDir, setEclaimArchiveDir] = useState('');
  const [eclaimArchiveFiles, setEclaimArchiveFiles] = useState<Array<{ relativePath: string; filename: string; size: number; modifiedAt: string }>>([]);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importModalTab, setImportModalTab] = useState<'all' | 'active' | 'success' | 'error' | 'duplicate'>('all');
  const [eclaimTableFilter, setEclaimTableFilter] = useState<'all' | 'new' | 'success' | 'error' | 'duplicate'>('new');
  const [queueTableFilter, setQueueTableFilter] = useState<'all' | 'ready' | 'success' | 'error' | 'duplicate'>('all');
  const [currentActiveFileLabel, setCurrentActiveFileLabel] = useState<string | null>(null);
  const [currentActiveFileType, setCurrentActiveFileType] = useState<string | null>(null);
  const [currentActiveFileFund, setCurrentActiveFileFund] = useState<string | null>(null);
  const [currentActiveStepLabel, setCurrentActiveStepLabel] = useState<string | null>(null);
  const [eclaimPeriodProgress, setEclaimPeriodProgress] = useState<{ current: number; total: number; period: string } | null>(null);
  const failedEclaimFilesRef = useRef<Map<string, { count: number; permanent: boolean; message: string }>>(new Map());
  const autoSyncInFlightRef = useRef(false);

  /** Returns all YYYYMM periods between two ISO date strings (inclusive) */
  const getPeriodsInRange = (startDate: string, endDate: string): string[] => {
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return [];
    const periods: string[] = [];
    const cur = new Date(start.getFullYear(), start.getMonth(), 1);
    const last = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cur <= last) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, '0');
      periods.push(`${y}${m}`);
      cur.setMonth(cur.getMonth() + 1);
    }
    return periods;
  };

  const eclaimPeriods = useMemo(
    () => getPeriodsInRange(eclaimStartDate, eclaimEndDate),
    [eclaimStartDate, eclaimEndDate]
  );

  const activePreview = useMemo(
    () => queueItems.find((item) => item.id === activePreviewId) || queueItems.find((item) => item.status !== 'error') || null,
    [activePreviewId, queueItems]
  );
  const previewRows = useMemo(() => activePreview?.rows || [], [activePreview]);
  const previewHeaders = useMemo(
    () => (activePreview?.headers?.length ? activePreview.headers : Object.keys(previewRows[0] || {})),
    [activePreview, previewRows]
  );
  const latestHeaders = useMemo(() => {
    const raw = rows[0]?.raw_data;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    return Object.keys(raw);
  }, [rows]);

  const isRepType = dataType === 'REP';
  const readyItems = queueItems.filter((item) => item.status === 'ready');
  const successItems = queueItems.filter((item) => item.status === 'success');
  const duplicateItems = queueItems.filter((item) => item.status === 'duplicate');
  const errorItems = queueItems.filter((item) => item.status === 'error');
  const overallProgress = useMemo(() => {
    if (queueItems.length === 0) return 0;
    const total = queueItems.reduce(
      (sum, item) => sum + (item.progress ?? statusPercentMap[item.status]),
      0,
    );
    return Math.round(total / queueItems.length);
  }, [queueItems]);
  const typeSummary = useMemo(() => {
    return queueItems.reduce<Record<ImportType, number>>((acc, item) => {
      if (item.detectedType) acc[item.detectedType] += 1;
      return acc;
    }, { REP: 0, STM: 0, INV: 0 });
  }, [queueItems]);

  const liveDashboardStats = useMemo(() => {
    const isWorking = eclaimLoading || eclaimDownloading || importing || queueItems.some((item) => item.status === 'parsing' || item.status === 'importing');
    const byType: Record<'REP' | 'STM' | 'INV', { total: number; newCount: number; active: number; success: number; duplicate: number; error: number; rows: number }> = {
      REP: { total: 0, newCount: 0, active: 0, success: 0, duplicate: 0, error: 0, rows: 0 },
      STM: { total: 0, newCount: 0, active: 0, success: 0, duplicate: 0, error: 0, rows: 0 },
      INV: { total: 0, newCount: 0, active: 0, success: 0, duplicate: 0, error: 0, rows: 0 },
    };

    type UnifiedItem = {
      id: string;
      filename: string;
      type: 'REP' | 'STM' | 'INV' | 'OTHER';
      fund: string;
      period: string;
      category: 'active' | 'ready' | 'success' | 'duplicate' | 'error';
      badgeLabel: string;
      detail: string;
      rowCount: number;
    };
    const unifiedItems: UnifiedItem[] = [];

    let totalFiles = 0;
    let newFilesCount = 0;
    let downloadingCount = 0;
    let importingCount = 0;
    let activeCount = 0;
    let successCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;
    const totalImportedRows = queueItems
      .filter((q) => q.status === 'success')
      .reduce((sum, q) => sum + Number(q.rowCount || 0), 0);

    // Map queue items by stem for row count enrichment
    const queueRowsByStem = new Map<string, number>();
    for (const q of queueItems) {
      const stem = q.fileName.replace(/\.(xlsx?|csv|zip)$/i, '').toLowerCase();
      queueRowsByStem.set(stem, (queueRowsByStem.get(stem) || 0) + Number(q.rowCount || 0));
      if (q.detectedType && byType[q.detectedType] && q.status === 'success') {
        byType[q.detectedType].rows += Number(q.rowCount || 0);
      }
    }

    if (eclaimFiles.length > 0 || eclaimLoading || eclaimDownloading) {
      totalFiles = eclaimFiles.length;
      eclaimFiles.forEach((file, idx) => {
        const key = getEclaimFileKey(file, idx);
        const fname = String(file.filename || file.fileName || file.name || `file_${idx + 1}`);
        const rawType = String(file.detectedType || '').toUpperCase();
        const fType: 'REP' | 'STM' | 'INV' | 'OTHER' = rawType === 'REP' || rawType === 'STM' || rawType === 'INV' ? rawType : 'OTHER';
        const fund = String(file.fund || '-');
        const period = String(file.period || file._period || '-');
        const alreadyImported = Boolean(file.alreadyImported);
        const pipe = eclaimPipeline[key];
        const stem = fname.replace(/\.(xlsx?|csv|zip)$/i, '').toLowerCase();
        const matchedRows = queueRowsByStem.get(stem) || 0;

        if (!alreadyImported) newFilesCount += 1;
        if (fType !== 'OTHER') {
          byType[fType].total += 1;
          if (!alreadyImported) byType[fType].newCount += 1;
        }

        let category: UnifiedItem['category'] = 'ready';
        let badgeLabel = alreadyImported ? 'มีในระบบแล้ว' : 'รอดำเนินการ';
        const detail = pipe?.message || (alreadyImported ? `มีในระบบแล้ว #${String(file.importedBatchId || '-')}` : 'พร้อมดาวน์โหลด');

        if (pipe) {
          if (pipe.status === 'downloading' || pipe.status === 'downloaded') {
            category = 'active';
            downloadingCount += 1;
            activeCount += 1;
            badgeLabel = pipe.status === 'downloading' ? 'กำลังโหลด' : 'โหลดแล้ว/รอตรวจ';
            if (fType !== 'OTHER') byType[fType].active += 1;
          } else if (pipe.status === 'importing') {
            category = 'active';
            importingCount += 1;
            activeCount += 1;
            badgeLabel = 'กำลังนำเข้า';
            if (fType !== 'OTHER') byType[fType].active += 1;
          } else if (pipe.status === 'success') {
            category = 'success';
            successCount += 1;
            badgeLabel = 'นำเข้าสำเร็จ';
            if (fType !== 'OTHER') byType[fType].success += 1;
          } else if (pipe.status === 'duplicate') {
            category = 'duplicate';
            duplicateCount += 1;
            badgeLabel = 'มีข้อมูลแล้ว';
            if (fType !== 'OTHER') byType[fType].duplicate += 1;
          } else if (pipe.status === 'error') {
            category = 'error';
            errorCount += 1;
            badgeLabel = 'ผิดพลาด';
            if (fType !== 'OTHER') byType[fType].error += 1;
          }
        } else if (alreadyImported) {
          category = 'duplicate';
          duplicateCount += 1;
          if (fType !== 'OTHER') byType[fType].duplicate += 1;
        }

        unifiedItems.push({
          id: key,
          filename: fname,
          type: fType,
          fund,
          period,
          category,
          badgeLabel,
          detail,
          rowCount: matchedRows,
        });
      });
    } else {
      totalFiles = queueItems.length;
      newFilesCount = queueItems.length;
      queueItems.forEach((item) => {
        const fType: 'REP' | 'STM' | 'INV' | 'OTHER' = item.detectedType || 'OTHER';
        if (fType !== 'OTHER') {
          byType[fType].total += 1;
          byType[fType].newCount += 1;
        }
        let category: UnifiedItem['category'] = 'ready';
        let badgeLabel = statusLabelMap[item.status] || item.status;
        if (item.status === 'parsing' || item.status === 'importing') {
          category = 'active';
          activeCount += 1;
          if (item.status === 'parsing') downloadingCount += 1;
          else importingCount += 1;
          badgeLabel = item.status === 'parsing' ? 'กำลังอ่านไฟล์' : 'กำลังนำเข้า';
          if (fType !== 'OTHER') byType[fType].active += 1;
        } else if (item.status === 'success') {
          category = 'success';
          successCount += 1;
          badgeLabel = 'นำเข้าสำเร็จ';
          if (fType !== 'OTHER') byType[fType].success += 1;
        } else if (item.status === 'duplicate') {
          category = 'duplicate';
          duplicateCount += 1;
          badgeLabel = 'มีข้อมูลแล้ว';
          if (fType !== 'OTHER') byType[fType].duplicate += 1;
        } else if (item.status === 'error') {
          category = 'error';
          errorCount += 1;
          badgeLabel = 'ผิดพลาด';
          if (fType !== 'OTHER') byType[fType].error += 1;
        }

        unifiedItems.push({
          id: item.id,
          filename: item.fileName,
          type: fType,
          fund: item.importerLabel || '-',
          period: item.sheetName || '-',
          category,
          badgeLabel,
          detail: item.message || '-',
          rowCount: item.rowCount,
        });
      });
    }

    // ไฟล์ที่พบหรืออ่านแล้วแต่ยังไม่ได้ดาวน์โหลดหรือนำเข้า ถ้ายังมีอยู่จะไม่แสดงว่าเสร็จ
    const waitingCount = unifiedItems.filter((item) => item.category === 'ready').length;

    // Calculate smooth overall progress percentage
    let progressPercent = overallProgress;
    if (eclaimFiles.length > 0 || eclaimLoading || eclaimDownloading) {
      const targetWorkCount = Math.max(newFilesCount, successCount + errorCount + activeCount, 1);
      const finishedWorkCount = successCount + errorCount;
      const fileRatio = Math.min(1, (finishedWorkCount + activeCount * 0.45) / targetWorkCount);
      if (eclaimLoading && eclaimPeriodProgress && eclaimPeriodProgress.total > 0) {
        // ตรวจและโหลดสลับกันทีละงวด จึงนับงวดที่จบแล้ว บวกสัดส่วนไฟล์ที่กำลังโหลดของงวดปัจจุบัน
        const finishedPeriods = eclaimPeriodProgress.current - 1 + (eclaimDownloading ? fileRatio : 0);
        progressPercent = Math.min(98, Math.round((finishedPeriods / eclaimPeriodProgress.total) * 100));
      } else if (eclaimDownloading || importing) {
        progressPercent = Math.min(98, Math.max(10, Math.round(fileRatio * 100)));
      } else if (waitingCount > 0) {
        progressPercent = Math.round((finishedWorkCount / targetWorkCount) * 100);
      } else if (finishedWorkCount > 0 || duplicateCount > 0) {
        progressPercent = 100;
      } else {
        progressPercent = 0;
      }
    }

    // Sort unifiedItems so active -> error -> success -> ready -> duplicate appear in the most helpful order
    const orderWeight: Record<UnifiedItem['category'], number> = {
      active: 1,
      error: 2,
      success: 3,
      ready: 4,
      duplicate: 5,
    };
    const sortedUnified = [...unifiedItems].sort((a, b) => orderWeight[a.category] - orderWeight[b.category]);

    return {
      isWorking,
      byType,
      totalFiles,
      newFilesCount,
      waitingCount,
      downloadingCount,
      importingCount,
      activeCount,
      successCount,
      duplicateCount,
      errorCount,
      totalImportedRows,
      progressPercent,
      unifiedItems: sortedUnified,
    };
  }, [eclaimFiles, eclaimPipeline, eclaimLoading, eclaimDownloading, importing, queueItems, overallProgress, eclaimPeriodProgress]);

  useEffect(() => {
    eclaimGlobalSyncState.set({
      isWorking: liveDashboardStats.isWorking,
      progress: liveDashboardStats.progressPercent,
      currentStep: currentActiveStepLabel || eclaimSearchProgress || null,
      totalFiles: liveDashboardStats.totalFiles,
      newFilesCount: liveDashboardStats.newFilesCount,
      waitingCount: liveDashboardStats.waitingCount,
      downloadedCount: liveDashboardStats.successCount,
      importedCount: liveDashboardStats.successCount,
      alreadyCount: liveDashboardStats.duplicateCount,
      errorCount: liveDashboardStats.errorCount,
      isModalOpen: importModalOpen,
      completed: !liveDashboardStats.isWorking && liveDashboardStats.totalFiles > 0 && liveDashboardStats.errorCount === 0,
    });
  }, [liveDashboardStats, importModalOpen, currentActiveStepLabel, eclaimSearchProgress]);

  useEffect(() => {
    const unsub = eclaimGlobalSyncState.subscribe((st) => {
      setImportModalOpen((prev) => (prev !== st.isModalOpen ? st.isModalOpen : prev));
    });
    return unsub;
  }, []);

  const loadData = async (type: ImportType) => {
    try {
      setLoadingRows(true);
      setLoadingBatches(true);
      const [batchData, rowData] = await Promise.all([
        fetchRepstmBatches(type, 10),
        fetchRcmdbData(type),
      ]);
      setBatches(batchData || []);
      setRows((rowData?.data || rowData || []) as ImportedRow[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูล REP/STM/INV');
    } finally {
      setLoadingRows(false);
      setLoadingBatches(false);
    }
  };

  useEffect(() => {
    void loadData(dataType);
  }, [dataType]);

  const loadEclaimArchiveFiles = async () => {
    try {
      const res = await fetch('/api/nhso-eclaim/archive-files');
      const json = await res.json() as {
        success?: boolean;
        archiveDir?: string;
        files?: Array<{ relativePath: string; filename: string; size: number; modifiedAt: string }>;
      };
      if (json.success) {
        setEclaimArchiveDir(String(json.archiveDir || ''));
        setEclaimArchiveFiles(Array.isArray(json.files) ? json.files : []);
      }
    } catch {
      // ignore
    }
  };

  // Load saved NHSO All-in-One settings on mount
  useEffect(() => {
    fetch('/api/config/nhso-eclaim-settings')
      .then((r) => r.json())
      .then((json: {
        success?: boolean;
        data?: {
          username?: string;
          hasPassword?: boolean;
          loginMode?: 'auto' | 'password' | 'thaid';
          saveLocalArchive?: boolean;
          skipExistingFiles?: boolean;
          syncSmtBudgetOnRun?: boolean;
          autoSyncIntervalMinutes?: number;
        };
      }) => {
        if (!json?.success || !json.data) return;
        const d = json.data;
        if (d.username !== undefined) setEclaimUsername(String(d.username || ''));
        setEclaimHasPassword(Boolean(d.hasPassword));
        if (d.loginMode && ['auto', 'password', 'thaid'].includes(d.loginMode)) {
          setEclaimLoginMode(d.loginMode);
        }
        if (d.saveLocalArchive !== undefined) setEclaimSaveLocalArchive(Boolean(d.saveLocalArchive));
        if (d.skipExistingFiles !== undefined) setEclaimSkipExisting(Boolean(d.skipExistingFiles));
        if (d.syncSmtBudgetOnRun !== undefined) setEclaimSyncSmtBudget(Boolean(d.syncSmtBudgetOnRun));
        if (d.autoSyncIntervalMinutes !== undefined) setEclaimAutoSyncInterval(Number(d.autoSyncIntervalMinutes) || 0);
      })
      .catch(() => {/* ignore */});
    void loadEclaimArchiveFiles();
  }, []);

  const handleSaveEclaimSettings = async () => {
    setEclaimSavingSettings(true);
    setEclaimSettingsMsg(null);
    setEclaimError(null);
    try {
      const res = await fetch('/api/config/nhso-eclaim-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: eclaimUsername.trim(),
          password: eclaimPassword ? eclaimPassword : '********',
          loginMode: eclaimLoginMode,
          saveLocalArchive: eclaimSaveLocalArchive,
          skipExistingFiles: eclaimSkipExisting,
          syncSmtBudgetOnRun: eclaimSyncSmtBudget,
          autoSyncIntervalMinutes: eclaimAutoSyncInterval,
        }),
      });
      const json = await res.json() as { success?: boolean; message?: string; error?: string; data?: { hasPassword?: boolean } };
      if (!json.success) throw new Error(json.error || 'บันทึกการตั้งค่าไม่สำเร็จ');
      if (json.data?.hasPassword !== undefined) setEclaimHasPassword(Boolean(json.data.hasPassword));
      setEclaimPassword('');
      setEclaimSettingsMsg(json.message || 'บันทึกการตั้งค่า NHSO All-in-One สำเร็จ');
    } catch (err) {
      setEclaimError(err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ');
    } finally {
      setEclaimSavingSettings(false);
    }
  };

  const eclaimLoginInFlightRef = useRef(false);

  useEffect(() => {
    let active = true;
    const pollStatus = async () => {
      try {
        const response = await fetch('/api/nhso-eclaim/browser-status', { cache: 'no-store' });
        const status = await response.json() as {
          alive?: boolean;
          launching?: boolean;
          ready?: boolean;
          phase?: string;
          message?: string;
          error?: string | null;
          screenshotDataUrl?: string | null;
          qrCodeDataUrl?: string | null;
          qrTimerText?: string | null;
          qrRefCode?: string | null;
        };
        if (!active) return;
        const phase = String(status.phase || 'closed');
        // Do not overwrite loading state if browser-login request just started and server status hasn't flipped yet
        if (eclaimLoginInFlightRef.current && phase === 'closed' && !status.launching && !status.error) {
          return;
        }
        setEclaimBrowserAlive(Boolean(status.alive));
        setEclaimBrowserReady(Boolean(status.ready));
        setEclaimBrowserPhase(phase);
        if (status.message) setEclaimBrowserMessage(String(status.message));
        if (status.error) setEclaimError(status.error);
        if (status.screenshotDataUrl) {
          setEclaimScreenshotDataUrl(status.screenshotDataUrl);
        } else if (status.ready || !status.alive) {
          setEclaimScreenshotDataUrl(null);
        }
        setEclaimQrCodeDataUrl(status.qrCodeDataUrl || null);
        setEclaimQrTimerText(status.qrTimerText || null);
        setEclaimQrRefCode(status.qrRefCode || null);
        if (status.ready) {
          setEclaimQrModalOpen(false);
        }
        if (status.launching) {
          setEclaimBrowserLoading(true);
        } else if (!eclaimLoginInFlightRef.current && (status.ready || status.alive || ['closed', 'expired', 'error'].includes(phase))) {
          setEclaimBrowserLoading(false);
        }
      } catch { /* backend may be restarting */ }
    };
    void pollStatus();
    const timer = window.setInterval(() => void pollStatus(), 1500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const resetQueue = () => {
    setQueueItems([]);
    setActivePreviewId(null);
    setError(null);
    setSuccessMessage(null);
  };

  const updateQueueItem = (id: string, updater: (item: ImportQueueItem) => ImportQueueItem) => {
    setQueueItems((current) => current.map((item) => (item.id === id ? updater(item) : item)));
  };

  const changeQueueImporter = (id: string, importerType: ImportType) => {
    updateQueueItem(id, (item) => ({
      ...item,
      detectedType: importerType,
      status: item.rows.length > 0 && item.status !== 'importing' && item.status !== 'success' ? 'ready' : item.status,
      message: item.rows.length > 0
        ? `เลือกตัวนำเข้า ${importerType} โดยผู้ใช้ · ${item.rows.length.toLocaleString()} แถวพร้อมนำเข้า`
        : item.message,
    }));
  };

  const changeAllQueueImporters = (importerType: ImportType) => {
    setQueueItems((current) =>
      current.map((item) => {
        if (item.status === 'importing' || item.status === 'success') return item;
        return {
          ...item,
          detectedType: importerType,
          status: item.rows.length > 0 ? 'ready' : item.status,
          message: item.rows.length > 0
            ? `เลือกตัวนำเข้า ${importerType} โดยผู้ใช้ · ${item.rows.length.toLocaleString()} แถวพร้อมนำเข้า`
            : item.message,
        };
      })
    );
  };

  const openQueueDetail = (item: ImportQueueItem) => {
    setDetailLoading(false);
    setDetailError(null);
    setDetailView({
      title: item.fileName,
      subtitle: [item.relativePath, item.sheetName].filter(Boolean).join(' · '),
      importerType: item.detectedType,
      importerLabel: item.importerLabel,
      headers: collectRowHeaders(item.rows, item.headers),
      rows: item.rows,
      summaries: item.archiveSummaries || (item.summary ? [item.summary] : []),
      archiveEntries: item.archiveEntries,
    });
  };

  const openBatchDetail = async (batch: ImportBatch) => {
    setDetailLoading(true);
    setDetailError(null);
    setDetailView({
      title: batch.source_filename,
      subtitle: `Batch #${batch.id} · ${batch.sheet_name || 'ข้อมูลนำเข้า'}`,
      importerType: batch.data_type,
      headers: [],
      rows: [],
    });
    try {
      const detail = await fetchRepstmBatchDetail(batch.id);
      const detailRows = detail.rows.map((row) => ({
        'ลำดับ': row.row_no,
        ...(row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}),
      }));
      setDetailView({
        title: String(detail.batch.source_filename || batch.source_filename),
        subtitle: `Batch #${batch.id} · ${String(detail.batch.sheet_name || batch.sheet_name || 'ข้อมูลนำเข้า')} · นำเข้าโดย ${String(detail.batch.imported_by || batch.imported_by || '-')}`,
        importerType: String(detail.batch.data_type || batch.data_type) as ImportType,
        headers: collectRowHeaders(detailRows),
        rows: detailRows,
      });
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'อ่านรายละเอียด batch ไม่สำเร็จ');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleBrowserLogin = async () => {
    eclaimLoginInFlightRef.current = true;
    setEclaimError(null);
    setEclaimBrowserReady(false);
    setEclaimBrowserLoading(true);
    setEclaimBrowserPhase('opening');
    setEclaimBrowserMessage('กำลังเตรียม Browser และเปิดหน้า Login NHSO e-Claim...');
    try {
      const res = await fetch('/api/nhso-eclaim/browser-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loginMode: eclaimLoginMode,
          username: eclaimUsername.trim() || undefined,
          password: eclaimPassword || undefined,
        }),
      });
      const json = await res.json() as {
        success: boolean;
        ready?: boolean;
        phase?: string;
        message?: string;
        screenshotDataUrl?: string | null;
        qrCodeDataUrl?: string | null;
        qrTimerText?: string | null;
        qrRefCode?: string | null;
        error?: string;
      };
      if (!json.success) throw new Error(json.error || 'Login ไม่สำเร็จ');
      setEclaimBrowserAlive(true);
      setEclaimBrowserReady(Boolean(json.ready));
      setEclaimBrowserPhase(String(json.phase || 'waiting_thaid'));
      setEclaimBrowserMessage(String(json.message || 'กำลังเชื่อมต่อ NHSO e-Claim'));
      setEclaimBrowserLoading(false);
      if (json.screenshotDataUrl) {
        setEclaimScreenshotDataUrl(json.screenshotDataUrl);
      }
      setEclaimQrCodeDataUrl(json.qrCodeDataUrl || null);
      setEclaimQrTimerText(json.qrTimerText || null);
      setEclaimQrRefCode(json.qrRefCode || null);
      if (json.ready) {
        setEclaimQrModalOpen(false);
      } else {
        setEclaimQrModalOpen(true);
      }
    } catch (err) {
      setEclaimError((err as Error).message);
      setEclaimBrowserLoading(false);
    } finally {
      eclaimLoginInFlightRef.current = false;
    }
  };

  const handleThaIdSelect = async () => {
    setEclaimError(null);
    try {
      const response = await fetch('/api/nhso-eclaim/browser-thaid', { method: 'POST' });
      const json = await response.json() as {
        success?: boolean;
        message?: string;
        screenshotDataUrl?: string | null;
        qrCodeDataUrl?: string | null;
        qrTimerText?: string | null;
        qrRefCode?: string | null;
        error?: string;
      };
      setEclaimBrowserMessage(String(json.message || 'กรุณาสแกน QR ด้วยแอป ThaID'));
      if (!response.ok) throw new Error(json.error || 'เปิดหน้า ThaID ไม่สำเร็จ');
      if (json.screenshotDataUrl) {
        setEclaimScreenshotDataUrl(json.screenshotDataUrl);
      }
      setEclaimQrCodeDataUrl(json.qrCodeDataUrl || null);
      setEclaimQrTimerText(json.qrTimerText || null);
      setEclaimQrRefCode(json.qrRefCode || null);
      setEclaimQrModalOpen(true);
    } catch (err) {
      setEclaimError(err instanceof Error ? err.message : 'เปิดหน้า ThaID ไม่สำเร็จ');
    }
  };

  const handleBrowserClose = async () => {
    await fetch('/api/nhso-eclaim/browser-close', { method: 'POST' }).catch(() => {/* ignore */});
    setEclaimBrowserReady(false);
    setEclaimBrowserAlive(false);
    setEclaimBrowserPhase('closed');
    setEclaimBrowserMessage('ปิด Browser แล้ว');
    setEclaimBrowserLoading(false);
    setEclaimScreenshotDataUrl(null);
    setEclaimQrCodeDataUrl(null);
    setEclaimQrTimerText(null);
    setEclaimQrRefCode(null);
    setEclaimQrModalOpen(false);
  };

  const triggerSmtBudgetSync = async (periodsToCover: string[] = eclaimPeriods) => {
    if (!eclaimSyncSmtBudget) return;
    try {
      const fiscalYearsSet = new Set<string>();
      for (const p of periodsToCover) {
        if (/^\d{6}$/.test(p)) {
          const yCE = Number(p.slice(0, 4));
          const mNum = Number(p.slice(4, 6));
          const fyBE = yCE + 543 + (mNum >= 10 ? 1 : 0);
          fiscalYearsSet.add(String(fyBE));
        }
      }
      const fiscalYears = fiscalYearsSet.size > 0
        ? Array.from(fiscalYearsSet).sort((a, b) => Number(b) - Number(a))
        : [String(currentFiscalStartYearCE + 544), String(prevFiscalStartYearCE + 544)];

      let totalSynced = 0;
      const syncedYears: string[] = [];
      for (const budgetYear of fiscalYears) {
        setEclaimSmtSyncMessage(`กำลังซิงค์ข้อมูลงบโอนเงิน สปสช. (SMT Budget) ปีงบประมาณ ${budgetYear}...`);
        const res = await fetch('/api/smt-budget/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ budgetYear }),
        });
        const json = await res.json() as {
          success?: boolean;
          data?: { syncedRecords?: number; total_fetched?: number; inserted_or_updated?: number; budgetYear?: string };
          error?: string;
        };
        if (json.success) {
          const count = Number(json.data?.inserted_or_updated ?? json.data?.total_fetched ?? json.data?.syncedRecords ?? 0);
          totalSynced += count;
          syncedYears.push(budgetYear);
        }
      }
      if (syncedYears.length > 0) {
        setEclaimSmtSyncMessage(
          `ซิงค์งบโอนเงิน สปสช. (SMT Budget ปีงบ ${syncedYears.join(', ')}) สำเร็จ (${totalSynced.toLocaleString()} รายการ)`
        );
      } else {
        setEclaimSmtSyncMessage('ซิงค์ SMT Budget ไม่สำเร็จ: ไม่สามารถเชื่อมต่อ SMT ได้');
      }
    } catch (err) {
      setEclaimSmtSyncMessage(`ซิงค์ SMT Budget ไม่สำเร็จ: ${err instanceof Error ? err.message : 'เกิดข้อผิดพลาด'}`);
    }
  };

  const runEclaimSearch = async (isAutoSync = false) => {
    if (isAutoSync && autoSyncInFlightRef.current) return;
    if (isAutoSync) autoSyncInFlightRef.current = true;
    setEclaimError(null);
    setEclaimSmtSyncMessage(null);
    setEclaimFiles([]);
    setEclaimSelected(new Set());
    setEclaimPipeline({});
    setEclaimDebugLog([]);
    setEclaimListedIn(null);
    setEclaimTableFilter('new');
    eclaimStopSearchRef.current = false;

    if (eclaimPeriods.length === 0) {
      if (isAutoSync) autoSyncInFlightRef.current = false;
      setEclaimError('ช่วงวันที่ไม่ถูกต้อง');
      return;
    }
    if (!eclaimBrowserReady) {
      if (isAutoSync) autoSyncInFlightRef.current = false;
      setEclaimError('กรุณาเชื่อมต่อ / Login เข้าสู่ระบบ NHSO e-Claim ก่อน');
      return;
    }

    try {
      setEclaimLoading(true);
      setImportModalTab('all');
      const startedAt = Date.now();
      if (eclaimSyncSmtBudget) {
        void triggerSmtBudgetSync(eclaimPeriods);
      }

      // Walk backwards from newest month first (e.g. 202610 -> 202609 -> ... -> previous fiscal year)
      const orderedPeriods = [...eclaimPeriods].reverse();
      let accumulatedFiles: Record<string, unknown>[] = [];
      const keysToDownload = new Set<string>();
      // ตาราง REP และ Statement ของเว็บใหม่ไม่ได้แยกตามเดือน จึงอ่านครั้งเดียวต่อรอบ
      let clientRepScanned = false;
      let clientRepCutOff = false;
      let clientStatementScanned = false;
      let loginLost = false;
      let repSupportsPeriodFilter = true;
      let repMayBeIncomplete = false;
      let workerBusyMessage = '';
      // เก็บไว้แสดงต่อหลังโหลดและนำเข้าอัตโนมัติ ไม่ให้งวดที่ตรวจไม่สำเร็จหายไปเงียบ ๆ
      const searchNotices: string[] = [];
      const downloadRun = createEclaimDownloadRun();
      const failedPages = new Map<string, string[]>();
      let downloadMs = 0;
      const showNotices = () => setEclaimError([...searchNotices, ...downloadRun.errors].join(' | ') || null);
      const downloadNow = async (keys: Set<string>) => {
        if (!(isAutoSync || eclaimAutoDownload) || keys.size === 0 || eclaimStopSearchRef.current) return;
        const downloadStartedAt = Date.now();
        await handleEclaimDownloadFiles(accumulatedFiles, keys, searchNotices, downloadRun);
        downloadMs += Date.now() - downloadStartedAt;
      };

      for (let idx = 0; idx < orderedPeriods.length; idx++) {
        if (eclaimStopSearchRef.current) break;
        const period = orderedPeriods[idx];
        setEclaimPeriodProgress({ current: idx + 1, total: orderedPeriods.length, period });
        setCurrentActiveStepLabel(`กำลังตรวจรายชื่อไฟล์จาก สปสช. งวด ${period} (เดือนที่ ${idx + 1}/${orderedPeriods.length})`);
        setEclaimSearchProgress(
          `งวด ${period} (${idx + 1}/${orderedPeriods.length}): กำลังตรวจรายชื่อไฟล์${accumulatedFiles.length > 0 ? ` (พบสะสม ${accumulatedFiles.length} ไฟล์)` : ''}...`
        );

        const res = await fetch('/api/nhso-eclaim/browser-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            periods: [period],
            oldestPeriod: orderedPeriods[orderedPeriods.length - 1],
            fileType: eclaimFileType,
            funds: eclaimFunds,
            // If ValidationMainAction.do has no month/year filter, scrape it deeply on the first pass (idx === 0) and skip on idx > 0
            skipRep: idx > 0 && !repSupportsPeriodFilter,
            maxPagesPerSource: 25,
            skipClientRep: clientRepScanned,
            knownClientRepCutOff: clientRepCutOff,
            skipClientStatement: clientStatementScanned,
          }),
        });
        const json = await res.json() as {
          success: boolean;
          data?: Record<string, unknown>[];
          newCount?: number;
          existingCount?: number;
          repHasPeriodFilter?: boolean;
          repMayBeIncomplete?: boolean;
          clientRepScanned?: boolean;
          clientRepCutOff?: boolean;
          clientStatementScanned?: boolean;
          failedPages?: string[];
          workerBusy?: boolean;
          needRelogin?: boolean;
          debug?: typeof eclaimDebugLog;
          error?: string;
        };
        if (!json.success) {
          if (json.workerBusy) {
            workerBusyMessage = json.error || 'กำลังซิงค์ e-Claim ในพื้นหลังอยู่';
            break;
          }
          if (json.needRelogin) {
            if (await waitForEclaimRelogin(downloadRun, `ตรวจงวด ${period}`)) {
              idx -= 1; // ตรวจงวดเดิมต่อ
              continue;
            } else {
              loginLost = true;
              searchNotices.push(`ยังไม่ได้สแกน ThaID ใหม่ หยุดตรวจที่งวด ${period} (พบแล้ว ${accumulatedFiles.length} ไฟล์)`);
              break;
            }
          }
          // Non-auth error on this specific period: warn and continue to next period!
          searchNotices.push(`งวด ${period}: ${json.error || 'ค้นหาไม่สำเร็จ'} (ข้ามงวดนี้)`);
          showNotices();
          continue;
        }
        if (json.repMayBeIncomplete) repMayBeIncomplete = true;
        (json.failedPages || []).forEach((label) => failedPages.set(label, [...(failedPages.get(label) || []), period]));
        if (idx === 0 && json.repHasPeriodFilter !== undefined) {
          repSupportsPeriodFilter = Boolean(json.repHasPeriodFilter);
        }
        if (json.debug && json.debug.length > 0) {
          setEclaimDebugLog((prev) => [...prev, ...(json.debug || [])]);
        }

        if (json.clientRepScanned) {
          clientRepScanned = true;
          clientRepCutOff = Boolean(json.clientRepCutOff);
        }
        if (json.clientStatementScanned) clientStatementScanned = true;

        const previousFiles = accumulatedFiles;
        const merged = mergeEclaimFiles(previousFiles, json.data || [], eclaimPeriods);
        accumulatedFiles = merged.files;
        if (merged.changedIndexes.length === 0) continue;

        const listedPipeline: Record<string, EclaimPipelineState> = {};
        const replacedKeys: string[] = [];
        const newKeys: string[] = [];
        for (const fileIdx of merged.changedIndexes) {
          const file = accumulatedFiles[fileIdx];
          const key = getEclaimFileKey(file, fileIdx);
          if (previousFiles[fileIdx]) replacedKeys.push(getEclaimFileKey(previousFiles[fileIdx], fileIdx));
          const priorFailure = failedEclaimFilesRef.current.get(getEclaimStableSignature(file));
          const skipBecauseFailed = isAutoSync && Boolean(priorFailure && (priorFailure.permanent || priorFailure.count >= 2));

          if (file.alreadyImported) {
            listedPipeline[key] = {
              status: 'duplicate',
              message: `มีในระบบแล้ว (Batch #${String(file.importedBatchId || '-')}${file.importedAt ? ` · ${String(file.importedAt)}` : ''})`,
            };
          } else if (skipBecauseFailed && priorFailure) {
            listedPipeline[key] = {
              status: 'error',
              message: `ข้ามในรอบ Auto-Sync (${priorFailure.message})`,
            };
          }
          if ((!eclaimSkipExisting || !file.alreadyImported) && !skipBecauseFailed) newKeys.push(key);
        }
        replacedKeys.forEach((key) => keysToDownload.delete(key));
        newKeys.forEach((key) => keysToDownload.add(key));

        setEclaimFiles(accumulatedFiles);
        setEclaimPipeline((current) => {
          const next = { ...current, ...listedPipeline };
          replacedKeys.forEach((key) => { if (!listedPipeline[key]) delete next[key]; });
          return next;
        });
        setEclaimSelected((current) => {
          const next = new Set(current);
          replacedKeys.forEach((key) => next.delete(key));
          newKeys.forEach((key) => next.add(key));
          return next;
        });

        // โหลดไฟล์ใหม่ของงวดนี้ทันที แล้วค่อยตรวจงวดถัดไป (ใช้หน้าเว็บ e-Claim หน้าเดียวกัน จึงสลับกัน ไม่ทำพร้อมกัน)
        // ไฟล์ที่ยังไม่มีลิงก์รอไว้ท้ายรอบ เพราะงวดถัดไปอาจพบรายการเดียวกันที่มีลิงก์
        const readyKeys = new Set(merged.changedIndexes
          .filter((fileIdx) => hasDownloadLink(accumulatedFiles[fileIdx]))
          .map((fileIdx) => getEclaimFileKey(accumulatedFiles[fileIdx], fileIdx))
          .filter((key) => keysToDownload.has(key)));
        if (readyKeys.size > 0 && (isAutoSync || eclaimAutoDownload) && !eclaimStopSearchRef.current) {
          setEclaimSearchProgress(`งวด ${period} (${idx + 1}/${orderedPeriods.length}): พบไฟล์ใหม่ ${readyKeys.size} ไฟล์ กำลังโหลดก่อนตรวจงวดถัดไป...`);
          await downloadNow(readyKeys);
          readyKeys.forEach((key) => keysToDownload.delete(key));
          if (downloadRun.loginLost) {
            loginLost = true;
            break;
          }
        }
      }

      setEclaimSearchProgress(null);
      searchNotices.push(...describeFailedEclaimPages(failedPages));

      if (workerBusyMessage) {
        searchNotices.push(workerBusyMessage);
      } else if (accumulatedFiles.length === 0) {
        searchNotices.push(`ไม่พบไฟล์สำหรับงวด ${eclaimPeriods.join(', ')} ประเภท ${eclaimFileType}`);
        setEclaimShowDebug(true);
      } else if (repMayBeIncomplete) {
        searchNotices.push('รายการ REP อาจไม่ครบ เพราะอ่านจากเว็บใหม่ได้จำกัดจำนวนหน้า กรุณากด “เริ่มซิงค์ในพื้นหลัง” เพื่อดึงส่วนที่เหลือ');
      }
      showNotices();

      const elapsedSeconds = Math.round((Date.now() - startedAt - downloadMs) / 1000);
      setEclaimListedIn(elapsedSeconds >= 60 ? `${Math.floor(elapsedSeconds / 60)} นาที ${elapsedSeconds % 60} วินาที` : `${elapsedSeconds} วินาที`);
      setEclaimPeriodProgress(null);
      setEclaimLoading(false);

      // เหลือเฉพาะไฟล์ที่ไม่พบลิงก์ในงวดใดเลย ถ้าถูกหยุดกลางทางให้ผู้ใช้ตรวจรายชื่อแล้วกดโหลดเอง
      if (!workerBusyMessage && !loginLost) await downloadNow(keysToDownload);
    } catch (err) {
      setEclaimError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      if (isAutoSync) autoSyncInFlightRef.current = false;
      setEclaimLoading(false);
      setEclaimSearchProgress(null);
      setCurrentActiveFileLabel(null);
      setCurrentActiveStepLabel(null);
    }
  };

  /** เปิดหน้าต่าง QR แล้วรอให้ผู้ใช้สแกน ThaID สูงสุด 3 นาที คืน true เมื่อเข้าสู่ระบบได้ */
  const waitForEclaimRelogin = async (run: EclaimDownloadRun, workLabel: string): Promise<boolean> => {
    if (run.relogins >= MAX_ECLAIM_RELOGINS) return false;
    run.relogins += 1;
    setEclaimBrowserReady(false);
    setEclaimBrowserAlive(true);
    setEclaimBrowserPhase('waiting_thaid');
    setEclaimBrowserMessage('สแกน QR Code ด้านล่างด้วยแอป ThaID บนมือถือเพื่อยืนยันตัวตน');
    setEclaimQrModalOpen(true);
    const waitingLabel = `เซสชัน e-Claim หลุดระหว่าง${workLabel} กรุณาสแกน QR ThaID เพื่อทำงานต่ออัตโนมัติ...`;
    setEclaimSearchProgress(waitingLabel);
    setCurrentActiveStepLabel(waitingLabel);

    const deadline = Date.now() + 180000;
    while (Date.now() < deadline && !eclaimStopSearchRef.current) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const checkRes = await fetch('/api/nhso-eclaim/browser-status', { cache: 'no-store' });
        const checkData = await checkRes.json() as { ready?: boolean };
        if (checkData.ready) {
          setEclaimQrModalOpen(false);
          setEclaimBrowserReady(true);
          setEclaimSearchProgress(`ยืนยันตัวตนสำเร็จ กำลัง${workLabel}ต่อ...`);
          return true;
        }
      } catch { /* retry */ }
    }
    return false;
  };

  const handleEclaimSearch = () => {
    void runEclaimSearch(false);
  };

  /** Core download logic — accepts files + selected set directly so it can be called from auto-download */
  const handleEclaimDownloadFiles = async (filesToProcess: Record<string, unknown>[], selectedKeys: Set<string>, priorNotices: string[] = [], run: EclaimDownloadRun = createEclaimDownloadRun()) => {
    if (selectedKeys.size === 0 || !eclaimBrowserReady) return;
    setEclaimDownloading(true);
    // เปิดหน้าต่างเฉพาะชุดแรกของรอบ ถ้าผู้ใช้ย่อไว้แล้วงวดถัดไปจะไม่เด้งขึ้นมาอีก
    if (!run.started) setImportModalOpen(true);
    run.started = true;
    setEclaimError([...priorNotices, ...run.errors].join(' | ') || null);
    const filesToDownload = orderEclaimDownloads(filesToProcess
      .map((file, index) => ({ file, key: getEclaimFileKey(file, index) }))
      .filter(({ key }) => selectedKeys.has(key)));
    setEclaimPipeline((current) => {
      const next = { ...current };
      filesToDownload.forEach(({ key }) => { delete next[key]; });
      return next;
    });

    const DOWNLOAD_TIMEOUT_MS = 90_000;
    const DOWNLOAD_IMPORT_BATCH_SIZE = 10;
    let batchTransfer = new DataTransfer();
    let batchKeysByName = new Map<string, string[]>();
    let batchSigByKey = new Map<string, string>();
    let batchForcedTypes = new Map<string, ImportType>();
    const { usedFilenames, errors: downloadErrors } = run;
    let anyDownloaded = false;

    const recordFileFailure = (sig: string, message: string) => {
      if (!sig) return;
      const prev = failedEclaimFilesRef.current.get(sig);
      failedEclaimFilesRef.current.set(sig, {
        count: (prev?.count || 0) + 1,
        permanent: Boolean(prev?.permanent) || isPermanentEclaimDownloadError(message),
        message,
      });
    };

    const flushDownloadedBatch = async (downloadedSoFar: number) => {
      if (batchTransfer.files.length === 0) return;
      const filesToParse = batchTransfer.files;
      const keysSnapshot = batchKeysByName;
      const sigSnapshot = batchSigByKey;
      const forcedSnapshot = batchForcedTypes;
      batchTransfer = new DataTransfer();
      batchKeysByName = new Map<string, string[]>();
      batchSigByKey = new Map<string, string>();
      batchForcedTypes = new Map<string, ImportType>();

      setCurrentActiveStepLabel(
        `กำลังตรวจสอบและนำเข้าชุดไฟล์ (${filesToParse.length} ไฟล์ · โหลดแล้ว ${downloadedSoFar}/${filesToDownload.length})`
      );
      const parsedItems = await handleFileChange(filesToParse, true, false, forcedSnapshot);
      const readyForImport = parsedItems.filter((item) => item.status === 'ready' && item.detectedType);
      const parseFailures = parsedItems.filter((item) => item.status === 'error');
      const preflightDuplicates = parsedItems.filter((item) => item.status === 'duplicate');

      preflightDuplicates.forEach((item) => {
        (keysSnapshot.get(item.file.name) || []).forEach((key) => {
          const sig = sigSnapshot.get(key);
          if (sig) failedEclaimFilesRef.current.delete(sig);
          setEclaimPipeline((current) => ({
            ...current,
            [key]: { status: 'duplicate', message: item.message || 'มีข้อมูลชุดนี้แล้ว' },
          }));
        });
      });

      parseFailures.forEach((item) => {
        (keysSnapshot.get(item.file.name) || []).forEach((key) => {
          const sig = sigSnapshot.get(key);
          if (sig) recordFileFailure(sig, item.message || 'อ่านไฟล์ไม่สำเร็จ');
          setEclaimPipeline((current) => ({
            ...current,
            [key]: { status: 'error', message: item.message || 'อ่านไฟล์ไม่สำเร็จ' },
          }));
        });
      });

      if (eclaimAutoImport && readyForImport.length > 0) {
        readyForImport.forEach((item) => {
          (keysSnapshot.get(item.file.name) || []).forEach((key) => {
            setEclaimPipeline((current) => ({
              ...current,
              [key]: { status: 'importing', message: `กำลังนำเข้า ${item.detectedType}` },
            }));
          });
        });
        const outcomes = await importQueueItems(readyForImport, false, false);
        Object.entries(outcomes).forEach(([downloadedFilename, outcome]) => {
          (keysSnapshot.get(downloadedFilename) || []).forEach((key) => {
            const sig = sigSnapshot.get(key);
            if (sig) {
              if (outcome.status === 'error') {
                recordFileFailure(sig, outcome.message || 'นำเข้าไม่สำเร็จ');
              } else if (outcome.status === 'success' || outcome.status === 'duplicate') {
                failedEclaimFilesRef.current.delete(sig);
              }
            }
            setEclaimPipeline((current) => ({ ...current, [key]: outcome }));
          });
        });
        const statuses = Object.values(outcomes).map((outcome) => outcome.status);
        run.importedFiles += statuses.filter((status) => status === 'success').length;
        run.failedFiles += statuses.filter((status) => status === 'error').length;
      }

      // importQueueItems สรุปเฉพาะชุดล่าสุด จึงแสดงยอดรวมของทั้งรอบแทน
      if (run.failedFiles > 0) {
        setSuccessMessage(null);
        setError(`นำเข้าไม่สมบูรณ์ (ยังไม่ถือว่าสำเร็จ): สำเร็จ ${run.importedFiles.toLocaleString()} ไฟล์, ผิดพลาด ${run.failedFiles.toLocaleString()} ไฟล์`);
      } else if (run.importedFiles > 0) {
        setSuccessMessage(`นำเข้าสำเร็จ ${run.importedFiles.toLocaleString()} ไฟล์ในรอบนี้`);
      }
    };

    for (let rowIdx = 0; rowIdx < filesToDownload.length; rowIdx += 1) {
      if (eclaimStopSearchRef.current) break;
      const { file: fileObj, key } = filesToDownload[rowIdx];
      // ไฟล์ที่ยังไม่ถึงคิวคงสถานะรอและยังถูกเลือกไว้ เพื่อกดโหลดต่อได้หากหยุดกลางทาง
      setEclaimPipeline((current) => ({ ...current, [key]: { status: 'downloading', message: 'กำลังดาวน์โหลด Excel' } }));
      setEclaimSelected((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      const fileSig = getEclaimStableSignature(fileObj);
      const filename = String(fileObj.filename || fileObj.fileName || fileObj.name || `download_${rowIdx + 1}.xlsx`);
      setCurrentActiveFileLabel(filename);
      setCurrentActiveFileType(String(fileObj.detectedType || ''));
      setCurrentActiveFileFund(String(fileObj.fund || ''));
      setCurrentActiveStepLabel(`กำลังดาวน์โหลดไฟล์จาก สปสช. (${rowIdx + 1}/${filesToDownload.length})`);

      const controller = new AbortController();
      eclaimDownloadAbortRef.current = controller;
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, DOWNLOAD_TIMEOUT_MS);

      try {
        const dlRes = await fetch('/api/nhso-eclaim/browser-download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            downloadHref: String(fileObj.downloadHref || ''),
            downloadOnclick: String(fileObj.downloadOnclick || ''),
            downloadLabel: String(fileObj.downloadLabel || ''),
            downloadCandidates: Array.isArray(fileObj.downloadCandidates) ? fileObj.downloadCandidates : undefined,
            cells: Array.isArray(fileObj.cells) ? fileObj.cells : undefined,
            sourcePage: String(fileObj.sourcePage || ''),
            period: String(fileObj.period || fileObj._period || ''),
            detectedType: String(fileObj.detectedType || ''),
            filterState: fileObj.filterState && typeof fileObj.filterState === 'object' ? fileObj.filterState : undefined,
            skipExisting: eclaimSkipExisting,
            filename,
          }),
        });
        const dlJson = await dlRes.json() as {
          success: boolean;
          skipped?: boolean;
          alreadyImported?: boolean;
          importedBatchId?: number | null;
          importedAt?: string | null;
          message?: string;
          base64?: string;
          filename?: string;
          contentType?: string;
          savedArchivePath?: string | null;
          reusedFromArchive?: boolean;
          needRelogin?: boolean;
          error?: string;
        };
        if (dlJson.needRelogin) {
          window.clearTimeout(timeoutId);
          if (await waitForEclaimRelogin(run, 'ดาวน์โหลด')) {
            rowIdx -= 1; // โหลดไฟล์เดิมต่อ
            continue;
          }
          // ไฟล์นี้และไฟล์ที่เหลือยังไม่ได้โหลด คงสถานะรอและเลือกไว้ให้กดโหลดต่อ
          run.loginLost = true;
          downloadErrors.push(`ยังไม่ได้สแกน ThaID ใหม่ เหลือไฟล์ที่ยังไม่โหลด ${filesToDownload.length - rowIdx} ไฟล์ในชุดนี้`);
          setEclaimPipeline((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
          setEclaimSelected((current) => new Set(current).add(key));
          break;
        }
        if (dlJson.success && (dlJson.skipped || dlJson.alreadyImported)) {
          failedEclaimFilesRef.current.delete(fileSig);
          setEclaimPipeline((current) => ({
            ...current,
            [key]: {
              status: 'duplicate',
              message: dlJson.message || `มีในระบบแล้ว (Batch #${String(dlJson.importedBatchId || '-')}) — ข้ามการดาวน์โหลดซ้ำ`,
            },
          }));
          continue;
        }
        if (!dlJson.success || !dlJson.base64) throw new Error(dlJson.error || `ดาวน์โหลด ${filename} ไม่สำเร็จ`);
        const binaryStr = atob(dlJson.base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
        const blob = new Blob([bytes], { type: dlJson.contentType || 'application/octet-stream' });
        let downloadedFilename = dlJson.filename || filename;
        if (!/\.(xlsx|xls|csv|zip)$/i.test(downloadedFilename)) {
          downloadedFilename = `${downloadedFilename}.xls`;
        }
        if (usedFilenames.has(downloadedFilename.toLowerCase())) {
          failedEclaimFilesRef.current.delete(fileSig);
          setEclaimPipeline((current) => ({
            ...current,
            [key]: {
              status: 'duplicate',
              message: `ข้ามซ้ำ: โหลดไฟล์ ${downloadedFilename} ไปแล้วในรอบนี้`,
            },
          }));
          continue;
        }
        usedFilenames.add(downloadedFilename.toLowerCase());
        const actualFilenameType = detectTypeFromFileName(downloadedFilename);
        const rawForced = String(fileObj.forceImportType || (fileObj.sourceOrigin === 'finance_report' ? fileObj.detectedType : '') || '').toUpperCase();
        if (isEclaimResponseFileName(downloadedFilename)) {
          batchForcedTypes.set(downloadedFilename.toLowerCase(), 'REP');
        } else if (actualFilenameType === 'STM' || actualFilenameType === 'INV') {
          batchForcedTypes.set(downloadedFilename.toLowerCase(), actualFilenameType);
        } else if (rawForced === 'STM' || rawForced === 'REP' || rawForced === 'INV') {
          batchForcedTypes.set(downloadedFilename.toLowerCase(), rawForced as ImportType);
        }
        const dlFile = new File([blob], downloadedFilename, { type: dlJson.contentType || 'application/octet-stream' });
        batchTransfer.items.add(dlFile);
        anyDownloaded = true;
        batchKeysByName.set(downloadedFilename, [...(batchKeysByName.get(downloadedFilename) || []), key]);
        batchSigByKey.set(key, fileSig);
        setEclaimPipeline((current) => ({
          ...current,
          [key]: {
            status: 'downloaded',
            message: dlJson.savedArchivePath
              ? `ดาวน์โหลดและสำรองไฟล์แล้ว (${dlJson.savedArchivePath})`
              : 'ดาวน์โหลดไฟล์แล้ว รอตรวจและนำเข้า',
          },
        }));
      } catch (err) {
        if (eclaimStopSearchRef.current && !timedOut) {
          setEclaimPipeline((current) => ({
            ...current,
            [key]: { status: 'error', message: 'หยุดดาวน์โหลดโดยผู้ใช้' },
          }));
          break;
        }
        const message = timedOut
          ? `หมดเวลารอดาวน์โหลด ${filename} (เกิน ${Math.round(DOWNLOAD_TIMEOUT_MS / 1000)} วินาที) — ข้ามไปไฟล์ถัดไป`
          : (err instanceof Error ? err.message : `ดาวน์โหลด ${filename} ไม่สำเร็จ`);
        recordFileFailure(fileSig, message);
        downloadErrors.push(message);
        setEclaimPipeline((current) => ({ ...current, [key]: { status: 'error', message } }));
      } finally {
        window.clearTimeout(timeoutId);
        if (eclaimDownloadAbortRef.current === controller) {
          eclaimDownloadAbortRef.current = null;
        }
      }

      if (batchTransfer.files.length >= DOWNLOAD_IMPORT_BATCH_SIZE) {
        await flushDownloadedBatch(rowIdx + 1);
      }
    }

    if (batchTransfer.files.length > 0) {
      await flushDownloadedBatch(filesToDownload.length);
    }
    if (anyDownloaded) {
      void loadEclaimArchiveFiles();
    }
    if (downloadErrors.length > 0) setEclaimError([...priorNotices, ...downloadErrors].join(' | '));
    setEclaimDownloading(false);
    setEclaimSearchProgress(null);
    if (!eclaimLoading) {
      setCurrentActiveFileLabel(null);
      setCurrentActiveStepLabel(null);
    }
  };

  const handleEclaimDownload = async () => {
    eclaimStopSearchRef.current = false;
    await handleEclaimDownloadFiles(eclaimFiles, eclaimSelected);
  };

  const handleRetryFailedEclaimDownloads = async () => {
    eclaimStopSearchRef.current = false;
    const failedKeys = new Set<string>();
    eclaimFiles.forEach((file, index) => {
      const key = getEclaimFileKey(file, index);
      if (eclaimPipeline[key]?.status === 'error') {
        failedEclaimFilesRef.current.delete(getEclaimStableSignature(file));
        failedKeys.add(key);
      }
    });
    if (failedKeys.size > 0) {
      await handleEclaimDownloadFiles(eclaimFiles, failedKeys);
    }
  };

  // Optional periodic auto-sync timer while session is ready
  useEffect(() => {
    if (!eclaimBrowserReady || eclaimAutoSyncInterval <= 0) return;
    const intervalMs = eclaimAutoSyncInterval * 60_000;
    const timer = window.setInterval(() => {
      if (!eclaimLoading && !eclaimDownloading && !autoSyncInFlightRef.current) {
        void runEclaimSearch(true);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [eclaimBrowserReady, eclaimAutoSyncInterval, eclaimLoading, eclaimDownloading, eclaimStartDate, eclaimEndDate, eclaimFileType, eclaimFunds]);

  const handleFileChange = async (
    files: FileList | null,
    append = false,
    bypassPreflight = false,
    forcedTypesByName?: Map<string, ImportType>,
  ): Promise<ImportQueueItem[]> => {
    if (!append) {
      resetQueue();
    } else {
      setError(null);
      setSuccessMessage(null);
    }

    if (!files || files.length === 0) return [];

    const selectedFiles = Array.from(files).filter((file) => /\.(xlsx|xls|csv|zip)$/i.test(file.name));
    if (selectedFiles.length === 0) {
      const receivedNames = Array.from(files).map((file) => file.name).filter(Boolean).join(', ');
      setError(`รูปแบบไฟล์ยังไม่รองรับ ต้องเป็น Excel, CSV หรือ ZIP ที่มี BIL+DBF/XML จากระบบจ่ายเงิน${receivedNames ? ` (${receivedNames})` : ''}`);
      return [];
    }
    const initialQueue: ImportQueueItem[] = selectedFiles.map((file, index) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${index}`,
      file,
      fileName: file.name,
      fileSize: file.size,
      relativePath: 'webkitRelativePath' in file ? (file as File & { webkitRelativePath?: string }).webkitRelativePath : '',
      forcedType: forcedTypesByName?.get(file.name.toLowerCase()),
      sheetName: '',
      headers: [],
      rows: [],
      rowCount: 0,
      status: 'parsing' as QueueStatus,
      progress: 5,
      message: 'เตรียมอ่านไฟล์',
    }));

    setQueueItems((current) => {
      const existingIds = new Set(current.map((item) => item.id));
      const merged = append
        ? [...current, ...initialQueue.filter((item) => !existingIds.has(item.id))]
        : initialQueue;
      return merged;
    });
    if (!append) {
      setActivePreviewId(initialQueue[0]?.id || null);
      setImportModalOpen(true);
      setImportModalTab('all');
    } else if (!activePreviewId && initialQueue[0]) {
      setActivePreviewId(initialQueue[0].id);
    }

    const bufferById = new Map<string, ArrayBuffer>();
    let nextReadIndex = 0;
    const readNext = async () => {
      while (nextReadIndex < initialQueue.length) {
        const queueItem = initialQueue[nextReadIndex++];
        setCurrentActiveFileLabel(queueItem.fileName);
        setCurrentActiveStepLabel('กำลังอ่านไฟล์และตรวจสอบประวัติ...');
        updateQueueItem(queueItem.id, (item) => ({
          ...item,
          progress: 10,
          message: 'กำลังอ่านไฟล์จากเครื่อง',
        }));
        const buffer = await queueItem.file.arrayBuffer();
        bufferById.set(queueItem.id, buffer);
        updateQueueItem(queueItem.id, (item) => ({
          ...item,
          progress: 28,
          message: 'กำลังตรวจว่าเคยนำเข้าไฟล์นี้หรือไม่',
        }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, initialQueue.length) }, () => readNext()));

    const preflightByName = new Map<string, Awaited<ReturnType<typeof preflightRepstmFiles>>[number]>();
    if (!bypassPreflight && !includeSubfiles) {
      try {
        const preflight = await preflightRepstmFiles(initialQueue.map((item) => ({
          filename: item.file.name,
          size: item.file.size,
          // ไม่บังคับ SHA-256 ฝั่ง browser เพราะ Web Crypto บางเครื่องค้างนาน
          // หลังเปิดไฟล์ server จะตรวจข้อมูลซ้ำจาก contentBatchHash อีกครั้งก่อนบันทึก
          hash: '',
        })));
        preflight.forEach((result) => preflightByName.set(result.filename.toLowerCase(), result));
      } catch (preflightError) {
        console.warn('REP/STM preflight unavailable; continuing with full validation', preflightError);
      }
    }

    const parsedItems: ImportQueueItem[] = [];
    const parseQueue: ImportQueueItem[] = [];
    for (const queueItem of initialQueue) {
      const preflight = preflightByName.get(queueItem.file.name.toLowerCase());
      const expectedType = queueItem.forcedType || detectTypeFromFileName(queueItem.file.name);
      const preflightTypeMatches = !expectedType || !preflight?.dataType || preflight.dataType === expectedType;
      // Read REP workbooks even when the primary sheet exists: an older import may lack Data Sheet 0.
      if (expectedType !== 'REP' && preflight && preflightTypeMatches && ['exact', 'name_match', 'content_match'].includes(preflight.status)) {
        const reason = preflight.status === 'name_match'
          ? 'พบชื่อไฟล์นี้ในประวัติเดิม'
          : preflight.status === 'content_match'
            ? `เนื้อหาไฟล์ตรงกับ ${preflight.importedFilename || 'ไฟล์ที่เคยนำเข้า'}`
            : 'ชื่อและเนื้อหาไฟล์ตรงกับรายการเดิม';
        const skippedItem: ImportQueueItem = {
          ...queueItem,
          detectedType: preflight.dataType || undefined,
          rowCount: Number(preflight.rowCount || 0),
          status: 'duplicate',
          progress: 100,
          message: `${reason} · ข้ามก่อนเปิด Excel`,
        };
        parsedItems.push(skippedItem);
        updateQueueItem(queueItem.id, () => skippedItem);
      } else {
        if (preflight?.status === 'changed') {
          updateQueueItem(queueItem.id, (item) => ({
            ...item,
            progress: 35,
            message: 'ชื่อเดิมแต่เนื้อหาเปลี่ยน กำลังเปิดไฟล์แก้ไข',
          }));
        } else {
          updateQueueItem(queueItem.id, (item) => ({
            ...item,
            progress: 35,
            message: 'ตรวจประวัติแล้ว กำลังเปิดไฟล์',
          }));
        }
        parseQueue.push(queueItem);
      }
    }

    let nextParseIndex = 0;
    const parseNext = async () => {
      while (nextParseIndex < parseQueue.length) {
        const queueItem = parseQueue[nextParseIndex++];
      try {
        await yieldToBrowser();
        setCurrentActiveFileLabel(queueItem.fileName);
        setCurrentActiveStepLabel('กำลังวิเคราะห์โครงสร้าง Sheet / ตารางข้อมูล...');
        const parsedSheets = await readImportSource(
          queueItem.file,
          includeSubfiles,
          bufferById.get(queueItem.id),
          (progress, message) => updateQueueItem(queueItem.id, (item) => ({
            ...item,
            progress,
            message,
          })),
          queueItem.forcedType,
        );
        bufferById.delete(queueItem.id);

        if (parsedSheets.length === 0) {
          const failedItem: ImportQueueItem = {
            ...queueItem,
            status: 'error',
            progress: 100,
            message: 'ไม่พบข้อมูลในไฟล์',
          };
          parsedItems.push(failedItem);
          updateQueueItem(queueItem.id, (item) => ({
            ...item,
            ...failedItem,
          }));
          continue;
        }

        if (parsedSheets.length === 1) {
          const { sheetName, rows, headers, hintType, isSubfile, importerId, importerLabel, summary, archiveSummaries, archiveEntries, sourceEntryName } = parsedSheets[0];
          // Server-side archive importers know the source schema exactly. Keep their
          // declared type authoritative; generic column detection sees invoice fields
          // inside STM and would otherwise misclassify CHI STM ZIPs as INV.
          const detectedType = queueItem.forcedType
            || (importerId && hintType
              ? hintType
              : isSubfile
                ? hintType || detectImportType(queueItem.relativePath || queueItem.fileName, headers, rows)
                : detectImportType(queueItem.relativePath || queueItem.fileName, headers, rows) || hintType);
          const parsedItem: ImportQueueItem = {
            ...queueItem,
            sheetName,
            isSubfile,
            headers,
            rows,
            rowCount: rows.length,
            detectedType: detectedType || undefined,
            importerId,
            importerLabel,
            summary,
            archiveSummaries,
            archiveEntries,
            relativePath: sourceEntryName || queueItem.relativePath,
            status: rows.length > 0 && detectedType ? 'ready' : 'error',
            progress: rows.length > 0 && detectedType ? 60 : 100,
            message: rows.length === 0
              ? 'ไม่พบข้อมูลในไฟล์'
              : detectedType
                ? `ตรวจพบเป็น ${detectedType} (Sheet: ${sheetName}) พร้อมนำเข้า ${rows.length.toLocaleString()} แถว`
                : 'ไม่สามารถระบุประเภทไฟล์ได้',
          };
          parsedItems.push(parsedItem);
          updateQueueItem(queueItem.id, (item) => ({
            ...item,
            ...parsedItem,
          }));
        } else {
          // Multiple relevant sheets – expand one file into multiple queue items
          const expandedItems: ImportQueueItem[] = parsedSheets.map(({ sheetName, rows, headers, hintType, isSubfile, importerId, importerLabel, summary, archiveSummaries, archiveEntries, sourceEntryName }, i) => {
            const detectedType = queueItem.forcedType
              || (importerId && hintType
                ? hintType
                : isSubfile
                  ? hintType || detectImportType(queueItem.relativePath || queueItem.fileName, headers, rows)
                  : detectImportType(queueItem.relativePath || queueItem.fileName, headers, rows) || hintType);
            return {
              id: `${queueItem.id}-sh${i}`,
              file: queueItem.file,
              fileName: queueItem.fileName,
              relativePath: sourceEntryName || queueItem.relativePath,
              sheetName,
              isSubfile,
              headers,
              rows,
              rowCount: rows.length,
              detectedType: detectedType || undefined,
              importerId,
              importerLabel,
              summary,
              archiveSummaries,
              archiveEntries,
              status: (rows.length > 0 && detectedType ? 'ready' : 'error') as QueueStatus,
              progress: rows.length > 0 && detectedType ? 60 : 100,
              message: rows.length === 0
                ? `Sheet "${sheetName}": ไม่พบข้อมูล`
                : detectedType
                  ? `${isSubfile ? 'Sub file ข้อมูลประกอบ' : `ตรวจพบเป็น ${detectedType}`} พร้อมนำเข้า ${rows.length.toLocaleString()} แถว`
                  : `Sheet "${sheetName}": ไม่สามารถระบุประเภท`,
            };
          });
          parsedItems.push(...expandedItems);
          setQueueItems((current) => {
            const without = current.filter((item) => item.id !== queueItem.id);
            return [...without, ...expandedItems];
          });
        }
      } catch (err) {
        const failedItem: ImportQueueItem = {
          ...queueItem,
          status: 'error',
          progress: 100,
          message: err instanceof Error ? err.message : 'อ่านไฟล์ไม่สำเร็จ',
        };
        parsedItems.push(failedItem);
        updateQueueItem(queueItem.id, (item) => ({
          ...item,
          ...failedItem,
        }));
      }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, parseQueue.length) }, () => parseNext()));
    if (!eclaimLoading && !eclaimDownloading) {
      setCurrentActiveFileLabel(null);
      setCurrentActiveStepLabel(null);
    }
    return parsedItems;
  };

  const importQueueItems = async (
    targetItems: ImportQueueItem[],
    forceReimport = false,
    requireConfirmation = false,
  ): Promise<Record<string, EclaimPipelineState>> => {
    if (targetItems.length === 0) {
      setError(forceReimport ? 'ไม่มีไฟล์ที่ถูกข้ามให้ทำรายการนำเข้าซ้ำ' : 'ยังไม่มีไฟล์ที่พร้อมนำเข้า');
      return {};
    }
    if (forceReimport && requireConfirmation && !window.confirm(`ยืนยันนำเข้าซ้ำ ${targetItems.length.toLocaleString()} ไฟล์ และแทนข้อมูล batch เดิม?`)) return {};

    const outcomes: Record<string, EclaimPipelineState> = {};
    try {
      setImporting(true);
      if (requireConfirmation) setImportModalOpen(true);
      setError(null);
      setSuccessMessage(null);

      let importedCount = 0;
      let importedRows = 0;
      let duplicateCount = 0;
      let replacedCount = 0;
      let failedCount = 0;

      for (let i = 0; i < targetItems.length; i += 1) {
        const item = targetItems[i];
        if (!item.detectedType) {
          updateQueueItem(item.id, (current) => ({
            ...current,
            status: 'error',
            progress: 100,
            message: 'ไม่สามารถระบุประเภทไฟล์ได้',
          }));
          failedCount += 1;
          outcomes[item.file.name] = { status: 'error', message: 'ระบุประเภทไฟล์ไม่ได้' };
          continue;
        }

        setCurrentActiveFileLabel(item.fileName);
        setCurrentActiveFileType(item.detectedType);
        setCurrentActiveFileFund(item.importerLabel || '');
        setCurrentActiveStepLabel(`กำลังนำเข้า ${item.detectedType} เข้าฐานข้อมูล (${i + 1}/${targetItems.length} · ${item.rowCount.toLocaleString()} แถว)`);

        updateQueueItem(item.id, (current) => ({
          ...current,
          status: 'importing',
          progress: 75,
          message: 'กำลังนำเข้า',
        }));

        try {
          const result = await importRepstmData({
            dataType: item.detectedType,
            sourceFilename: item.archiveEntries?.length
              ? `${item.fileName} [${item.relativePath || item.sheetName}]`
              : item.fileName,
            fileSize: item.fileSize ?? item.file.size,
            fileHash: item.fileHash,
            sheetName: item.sheetName,
            isSubfile: Boolean(item.isSubfile),
            importedBy: importedBy.trim() || undefined,
            notes: [item.importerLabel ? `Importer: ${item.importerLabel}` : '', notes.trim()].filter(Boolean).join(' · ') || undefined,
            rows: item.rows,
            forceReimport,
          });

          if (result.duplicate || result.skipped) {
            duplicateCount += 1;
            outcomes[item.file.name] = { status: 'duplicate', message: result.message || 'มีข้อมูลชุดนี้แล้ว' };
            updateQueueItem(item.id, (current) => ({
              ...current,
              status: 'duplicate',
              progress: 100,
              message: result.message || `ไฟล์ ${item.detectedType} นี้ถูกนำเข้าแล้ว`,
            }));
          } else {
            importedCount += 1;
            importedRows += Number(result.rowCount || 0);
            if (result.replaced) replacedCount += 1;
            outcomes[item.file.name] = { status: 'success', message: result.message || `นำเข้า ${item.detectedType} แล้ว` };
            updateQueueItem(item.id, (current) => ({
              ...current,
              status: 'success',
              progress: 100,
              message: result.message || `นำเข้า ${item.detectedType} สำเร็จ ${Number(result.rowCount || 0).toLocaleString()} แถว`,
            }));
          }
        } catch (err) {
          failedCount += 1;
          outcomes[item.file.name] = { status: 'error', message: err instanceof Error ? err.message : 'นำเข้าไม่สำเร็จ' };
          updateQueueItem(item.id, (current) => ({
            ...current,
            status: 'error',
            progress: 100,
            message: err instanceof Error ? err.message : 'นำเข้าไม่สำเร็จ',
          }));
        }
      }

      if (failedCount > 0) {
        setSuccessMessage(null);
        setError(
          `นำเข้าไม่สมบูรณ์ (ยังไม่ถือว่าสำเร็จ): สำเร็จ ${importedCount.toLocaleString()} ไฟล์ รวม ${importedRows.toLocaleString()} แถว, ผิดพลาด ${failedCount.toLocaleString()} ไฟล์`
        );
      } else {
        setSuccessMessage(
          `${forceReimport ? 'นำเข้าซ้ำ' : 'นำเข้า'}สำเร็จ ${importedCount.toLocaleString()} ไฟล์ รวม ${importedRows.toLocaleString()} แถว${replacedCount > 0 ? `, แทนชุดเดิม ${replacedCount.toLocaleString()} ไฟล์` : ''}${duplicateCount > 0 ? `, ข้าม/เข้าแล้ว ${duplicateCount.toLocaleString()} ไฟล์` : ''}`
        );
      }
      await loadData(dataType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'นำเข้า REP/STM/INV ไม่สำเร็จ');
    } finally {
      setImporting(false);
      if (!eclaimLoading && !eclaimDownloading) {
        setCurrentActiveFileLabel(null);
        setCurrentActiveStepLabel(null);
      }
    }
    return outcomes;
  };

  const handleImport = async (forceReimport = false) => {
    if (forceReimport && duplicateItems.some((item) => item.rows.length === 0)) {
      const transfer = new DataTransfer();
      const seen = new Set<string>();
      duplicateItems.forEach((item) => {
        const key = `${item.file.name}|${item.file.size}|${item.file.lastModified}`;
        if (!seen.has(key)) {
          seen.add(key);
          transfer.items.add(item.file);
        }
      });
      const reparsed = await handleFileChange(transfer.files, false, true);
      const reparsedReady = reparsed.filter((item) => item.status === 'ready');
      await importQueueItems(reparsedReady, true, true);
      return;
    }
    const targetItems = forceReimport ? duplicateItems : readyItems;
    await importQueueItems(targetItems, forceReimport, true);
  };

  const queueFilterStatuses: Record<typeof queueTableFilter, QueueStatus[] | null> = {
    all: null,
    ready: ['ready', 'parsing', 'importing'],
    success: ['success'],
    duplicate: ['duplicate'],
    error: ['error'],
  };
  const visibleQueueItems = queueItems.filter((item) => queueFilterStatuses[queueTableFilter]?.includes(item.status) ?? true);
  const eclaimRows = eclaimFiles
    .map((file, idx) => ({ file, idx, key: getEclaimFileKey(file, idx) }))
    .filter(({ file, key }) => {
      const pipe = eclaimPipeline[key];
      const already = Boolean(file.alreadyImported);
      if (eclaimTableFilter === 'new') return !already || (pipe && pipe.status !== 'duplicate');
      if (eclaimTableFilter === 'success') return pipe?.status === 'success';
      if (eclaimTableFilter === 'error') return pipe?.status === 'error';
      if (eclaimTableFilter === 'duplicate') return already || pipe?.status === 'duplicate';
      return true;
    });
  const toggleEclaimFile = (key: string) => setEclaimSelected((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const popupRows = liveDashboardStats.unifiedItems
    .filter((item) => {
      if (importModalTab === 'active') return item.category === 'active' || item.category === 'ready';
      if (importModalTab === 'success') return item.category === 'success';
      if (importModalTab === 'error') return item.category === 'error';
      if (importModalTab === 'duplicate') return item.category === 'duplicate';
      return true;
    })
    .slice(0, 150);

  const handleBackgroundSync = async () => {
    try {
      const res = await fetch('/api/nhso-eclaim/worker-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxPages: workerMaxPages, importedBy }),
      });
      const data = await res.json() as { success: boolean; message: string };
      if (data.success) {
        alert(`เริ่มซิงค์เบื้องหลัง ${workerMaxPages} หน้าแล้ว\nเปลี่ยนไปทำงานหน้าอื่นได้ทันที และดูความคืบหน้าได้ที่แถบมุมบนขวา`);
      } else {
        alert(data.message || 'เริ่มงานไม่สำเร็จ');
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'เริ่มงานไม่สำเร็จ');
    }
  };

  const listedSummary = summarizeEclaimFiles(eclaimFiles);
  const eclaimErrorNotice = eclaimError ? <Notice tone="danger" title={eclaimError} /> : null;
  const { isWorking, errorCount } = liveDashboardStats;
  const importButton = (
    <button type="button" className="wp-button is-primary" onClick={() => void handleImport(false)} disabled={importing || readyItems.length === 0}>
      {importing ? 'กำลังนำเข้า...' : `นำเข้ารายการที่พร้อม (${readyItems.length.toLocaleString()})`}
    </button>
  );
  const smtSyncTone = eclaimSmtSyncMessage?.includes('ไม่สำเร็จ') ? 'warning' : 'info';

  return (
    <div className="wp ar-page">
      <WorkHead title="นำเข้า REP / STM" subtitle="ดึงไฟล์จาก e-Claim สปสช. หรืออัปโหลดเอง ระบบตรวจชนิดไฟล์แล้วบันทึกเข้าฐาน repstminv">
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('repDeny', { source: 'dashboard', contextLabel: 'จากหน้ารับ REP/STM' })}>ตรวจ C / Deny</button>
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('reconciliation', { source: 'dashboard', contextLabel: 'จากหน้ารับ REP/STM' })}>กระทบยอด Visit</button>
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('stmZeroAudit', {})}>ตรวจ STM 0</button>
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('repSheetZeroAudit', {})}>ตรวจ REP Data Sheet 0</button>
      </WorkHead>

      <ArTabs
        label="แหล่งไฟล์"
        items={[
          { key: 'eclaim', label: 'ดึงจาก e-Claim สปสช.' },
          { key: 'manual', label: `อัปโหลดไฟล์เอง${queueItems.length > 0 ? ` (ในคิว ${queueItems.length.toLocaleString()})` : ''}` },
        ]}
        value={importSourceTab}
        onChange={setImportSourceTab}
      />

      {importSourceTab === 'manual' && (
        <section className="wp-panel" aria-label="อัปโหลดไฟล์เอง">
          <div className="ar-panel-head">
            <div>
              <h2>เลือกไฟล์จากเครื่อง</h2>
              <p>รองรับ Excel, CSV และ ZIP ของ UCS, LGO, OFC (CSMBS), REP ไต CHI (BIL+DBF) และ COCDSTM (XML)</p>
            </div>
            <div className="wp-actions">
              <button type="button" className="wp-button is-primary" onClick={() => fileInputRef.current?.click()}>เลือกไฟล์</button>
              <button type="button" className="wp-button" onClick={() => folderInputRef.current?.click()}>เลือกทั้งโฟลเดอร์</button>
            </div>
          </div>
          <input
            ref={fileInputRef}
            aria-label="เลือกไฟล์ REP / STM / INV"
            hidden
            type="file"
            multiple
            accept=".xlsx,.xls,.csv,.zip,application/zip"
            onChange={(e) => {
              void handleFileChange(e.target.files);
              if (e.target) e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            aria-label="เลือกโฟลเดอร์ REP / STM / INV"
            hidden
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as unknown as React.InputHTMLAttributes<HTMLInputElement>)}
            accept=".xlsx,.xls,.csv,.zip,application/zip"
            onChange={(e) => {
              void handleFileChange(e.target.files);
              if (e.target) e.target.value = '';
            }}
          />
          <div className="ar-fields">
            <Field label="ผู้นำเข้า">
              <input value={importedBy} onChange={(e) => setImportedByInput(e.target.value)} />
            </Field>
            <Field label="หมายเหตุ">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="เช่น งวดมีนาคม 2569" />
            </Field>
          </div>
          <div className="rs-body">
            <label className="wp-check">
              <input
                type="checkbox"
                checked={includeSubfiles}
                onChange={(event) => {
                  setIncludeSubfiles(event.target.checked);
                  resetQueue();
                }}
              />
              รวม Sub file / ชีตข้อมูลประกอบ (เปลี่ยนตัวเลือกนี้แล้วคิวเดิมจะถูกล้าง)
            </label>
            <p className="rs-note">
              ชีตประกอบ เช่น Data Drug, Data Instrument, ข้อมูลอุทธรณ์ และผู้พิการ D1 ส่วน Data Sheet 0 ใน REP เก็บให้อัตโนมัติแม้ไม่เลือกช่องนี้ และไม่บวกยอดซ้ำกับไฟล์หลัก
              ระบบแนะนำชนิดไฟล์ให้ และเปลี่ยนเป็น REP / STM / INV ได้ก่อนยืนยันนำเข้า
            </p>
          </div>
        </section>
      )}

      {importSourceTab === 'eclaim' && (
        <>
          <section className="wp-panel" aria-label="เชื่อมต่อ e-Claim">
            <div className="ar-panel-head">
              <div>
                <h2>1. เชื่อมต่อ e-Claim</h2>
                <p>{eclaimLoginMode === 'password' ? 'เข้าสู่ระบบด้วยรหัสผ่านที่บันทึกไว้' : eclaimLoginMode === 'thaid' ? 'เข้าสู่ระบบด้วยการสแกน QR ThaID' : 'ใช้รหัสผ่านที่บันทึกไว้ก่อน ถ้าเข้าไม่ได้ให้สแกน QR ThaID'}</p>
              </div>
              <div className="wp-actions">
                <button type="button" className="wp-button is-small" aria-expanded={eclaimShowSettings} onClick={() => setEclaimShowSettings((v) => !v)}>
                  ตั้งค่าบัญชีและการดึงอัตโนมัติ
                </button>
                <button
                  type="button"
                  className="wp-button is-small"
                  aria-expanded={eclaimShowArchive}
                  onClick={() => {
                    setEclaimShowArchive((v) => !v);
                    void loadEclaimArchiveFiles();
                  }}
                >
                  ไฟล์สำรองบน Server ({eclaimArchiveFiles.length.toLocaleString()})
                </button>
              </div>
            </div>

            <div className="rs-body">
              <div className="wp-facts" role="status">
                <Pill tone={eclaimBrowserReady ? 'success' : eclaimBrowserAlive ? 'warning' : 'neutral'}>
                  {eclaimBrowserReady ? 'พร้อมใช้งาน' : eclaimBrowserAlive ? 'รอยืนยันตัวตน' : 'ยังไม่เชื่อมต่อ'}
                </Pill>
                <span className="rs-note">{eclaimBrowserMessage} ({eclaimBrowserPhase})</span>
                {eclaimAutoSyncInterval > 0 && eclaimBrowserReady && <Pill tone="info">ดึงอัตโนมัติทุก {eclaimAutoSyncInterval} นาที</Pill>}
              </div>
              <div className="wp-actions">
                <button type="button" className={`wp-button ${eclaimBrowserReady ? '' : 'is-primary'}`} onClick={handleBrowserLogin} disabled={eclaimBrowserLoading}>
                  {eclaimBrowserLoading
                    ? 'กำลังเตรียมหน้าจอ Login...'
                    : eclaimBrowserAlive && !eclaimBrowserReady
                      ? 'เปิดหน้า Login / ขอ QR ใหม่'
                      : eclaimBrowserReady
                        ? 'เชื่อมต่อใหม่'
                        : eclaimLoginMode !== 'thaid' && (eclaimUsername || eclaimHasPassword)
                          ? 'เชื่อมต่อ e-Claim'
                          : 'เข้าสู่ระบบด้วย ThaID'}
                </button>
                {eclaimBrowserAlive && !eclaimBrowserReady && (
                  <>
                    <button type="button" className="wp-button" onClick={() => setEclaimQrModalOpen(true)}>เปิดหน้าต่างสแกน QR</button>
                    <button type="button" className="wp-button" onClick={() => void handleThaIdSelect()}>สลับไปใช้ QR ThaID</button>
                    <button type="button" className="wp-button is-quiet-danger" onClick={handleBrowserClose}>ยกเลิกการเชื่อมต่อ</button>
                  </>
                )}
                {eclaimBrowserReady && !eclaimBrowserLoading && (
                  <button type="button" className="wp-button" onClick={handleBrowserClose}>ปิดการเชื่อมต่อ</button>
                )}
              </div>
              {eclaimBrowserAlive && !eclaimBrowserReady && eclaimScreenshotDataUrl && (
                <button type="button" className="rs-shot" aria-label="ขยายภาพหน้าจอเข้าสู่ระบบ" onClick={() => setEclaimQrModalOpen(true)}>
                  <img src={eclaimScreenshotDataUrl} alt="หน้าจอสแกน QR ThaID ของ e-Claim" />
                </button>
              )}
            </div>

            {eclaimShowSettings && (
              <div className="rs-body rs-divided">
                <h3 className="wp-code">ตั้งค่าบัญชีและการดึงอัตโนมัติ</h3>
                <div className="ar-fields" style={{ padding: 0 }}>
                  <Field label="วิธีเข้าสู่ระบบ">
                    <select value={eclaimLoginMode} onChange={(e) => setEclaimLoginMode(e.target.value as 'auto' | 'password' | 'thaid')}>
                      <option value="auto">อัตโนมัติ (รหัสผ่านก่อน แล้วจึง ThaID)</option>
                      <option value="password">ชื่อผู้ใช้และรหัสผ่าน e-Claim</option>
                      <option value="thaid">สแกน QR ThaID เท่านั้น</option>
                    </select>
                  </Field>
                  <Field label="ชื่อผู้ใช้ e-Claim">
                    <input type="text" autoComplete="off" value={eclaimUsername} onChange={(e) => setEclaimUsername(e.target.value)} />
                  </Field>
                  <Field label={eclaimHasPassword ? 'รหัสผ่าน (บันทึกไว้แล้ว)' : 'รหัสผ่าน'}>
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder={eclaimHasPassword ? 'เว้นว่างหากไม่เปลี่ยน' : ''}
                      value={eclaimPassword}
                      onChange={(e) => setEclaimPassword(e.target.value)}
                    />
                  </Field>
                  <Field label="ดึงอัตโนมัติขณะเชื่อมต่ออยู่">
                    <select value={eclaimAutoSyncInterval} onChange={(e) => setEclaimAutoSyncInterval(Number(e.target.value) || 0)}>
                      <option value={0}>ปิด (กดดึงเอง)</option>
                      <option value={30}>ทุก 30 นาที</option>
                      <option value={60}>ทุก 1 ชั่วโมง</option>
                      <option value={120}>ทุก 2 ชั่วโมง</option>
                    </select>
                  </Field>
                </div>
                <div className="rs-checks">
                  <label className="wp-check">
                    <input type="checkbox" checked={eclaimSkipExisting} onChange={(e) => setEclaimSkipExisting(e.target.checked)} />
                    ข้ามไฟล์ที่มีในระบบแล้ว
                  </label>
                  <label className="wp-check">
                    <input type="checkbox" checked={eclaimSaveLocalArchive} onChange={(e) => setEclaimSaveLocalArchive(e.target.checked)} />
                    เก็บไฟล์ต้นฉบับไว้บน Server
                  </label>
                  <label className="wp-check">
                    <input type="checkbox" checked={eclaimSyncSmtBudget} onChange={(e) => setEclaimSyncSmtBudget(e.target.checked)} />
                    ซิงค์งบโอนเงิน สปสช. (SMT Budget) พร้อมกัน
                  </label>
                </div>
                <div className="wp-actions">
                  <button type="button" className="wp-button is-primary" onClick={() => void handleSaveEclaimSettings()} disabled={eclaimSavingSettings}>
                    {eclaimSavingSettings ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
                  </button>
                  {eclaimSettingsMsg && <span className="wp-yes" role="status">{eclaimSettingsMsg}</span>}
                </div>
              </div>
            )}

            {eclaimShowArchive && (
              <div className="rs-divided">
                <div className="wp-listbar">
                  <span><strong>ไฟล์สำรองล่าสุด {eclaimArchiveFiles.length.toLocaleString()} ไฟล์</strong>{eclaimArchiveDir && ` · ${eclaimArchiveDir}`}</span>
                  <button type="button" className="wp-button is-small" onClick={() => void loadEclaimArchiveFiles()}>รีเฟรช</button>
                </div>
                {eclaimArchiveFiles.length === 0 ? (
                  <div className="wp-empty">ยังไม่มีไฟล์สำรองบน Server</div>
                ) : (
                  <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label="ไฟล์สำรองบน Server">
                    <table className="wp-table">
                      <thead><tr><th>งวด / ประเภท / ชื่อไฟล์</th><th className="is-right">ขนาด</th><th>เวลาที่บันทึก</th></tr></thead>
                      <tbody>
                        {eclaimArchiveFiles.map((f) => (
                          <tr key={f.relativePath}>
                            <td data-label="ไฟล์"><span className="rs-file">{f.relativePath}</span></td>
                            <td data-label="ขนาด" className="is-right">{(f.size / 1024).toFixed(1)} KB</td>
                            <td data-label="เวลาที่บันทึก" className="is-nowrap">{new Date(f.modifiedAt).toLocaleString('th-TH')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>

          {!eclaimBrowserReady && eclaimErrorNotice}

          <section className="wp-panel" aria-label="ดึงไฟล์">
            <div className="ar-panel-head">
              <div>
                <h2>2. เลือกช่วงและตรวจรายชื่อไฟล์</h2>
                <p>ตรวจจากเดือนล่าสุดย้อนหลังทีละเดือน รวม {eclaimPeriods.length.toLocaleString()} งวด{eclaimPeriods.length > 0 && ` (${eclaimPeriods[0]} ถึง ${eclaimPeriods[eclaimPeriods.length - 1]})`}</p>
              </div>
              <div className="wp-presets" role="group" aria-label="ช่วงวันที่">
                {[
                  { label: 'ปีงบนี้และปีก่อน', start: prevFiscalStart },
                  { label: 'ปีงบนี้', start: currentFiscalStart },
                  { label: 'เดือนนี้', start: firstOfMonth },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={eclaimStartDate === preset.start && eclaimEndDate === todayStr}
                    onClick={() => {
                      setEclaimStartDate(preset.start);
                      setEclaimEndDate(todayStr);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="ar-fields">
              <Field label="วันที่เริ่มต้น">
                <input type="date" value={eclaimStartDate} onChange={(e) => setEclaimStartDate(e.target.value)} />
              </Field>
              <Field label="วันที่สิ้นสุด">
                <input type="date" value={eclaimEndDate} onChange={(e) => setEclaimEndDate(e.target.value)} />
              </Field>
              <Field label="ประเภทไฟล์">
                <select value={eclaimFileType} onChange={(e) => setEclaimFileType(e.target.value as typeof eclaimFileType)}>
                  <option value="ALL">ทุกประเภท (REP + STM)</option>
                  <option value="REP">REP (ผลการตรวจข้อมูล)</option>
                  <option value="STM">STM (Statement โอนเงิน)</option>
                </select>
              </Field>
            </div>
            <div className="rs-body">
              <fieldset className="rs-checks">
                <legend>กองทุน</legend>
                {[
                  { code: 'UCS', label: 'บัตรทอง (UCS)' },
                  { code: 'OFC', label: 'ข้าราชการ (OFC)' },
                  { code: 'LGO', label: 'อปท. (LGO)' },
                  { code: 'BKK', label: 'กทม. (BKK)' },
                  { code: 'SSS', label: 'ประกันสังคม (SSS)' },
                ].map((fundItem) => (
                  <label key={fundItem.code} className="wp-check">
                    <input
                      type="checkbox"
                      checked={eclaimFunds.includes(fundItem.code)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEclaimFunds((prev) => Array.from(new Set([...prev, fundItem.code])));
                        } else {
                          setEclaimFunds((prev) => prev.filter((f) => f !== fundItem.code));
                        }
                      }}
                    />
                    {fundItem.label}
                  </label>
                ))}
              </fieldset>
              <fieldset className="rs-checks">
                <legend>เมื่อพบไฟล์</legend>
                <label className="wp-check">
                  <input type="checkbox" checked={eclaimSkipExisting} onChange={(e) => setEclaimSkipExisting(e.target.checked)} />
                  เฉพาะไฟล์ที่ยังไม่มีในระบบ
                </label>
                <label className="wp-check">
                  <input type="checkbox" checked={eclaimAutoDownload} onChange={(e) => setEclaimAutoDownload(e.target.checked)} />
                  โหลดเองทันทีที่พบไฟล์ ไม่ต้องรอตรวจครบทุกงวด
                </label>
                <label className="wp-check">
                  <input type="checkbox" checked={eclaimAutoImport} onChange={(e) => setEclaimAutoImport(e.target.checked)} />
                  นำเข้าฐานข้อมูลหลังโหลดเสร็จ
                </label>
              </fieldset>
              <div className="wp-actions">
                <button type="button" className="wp-button is-primary" onClick={handleEclaimSearch} disabled={eclaimLoading || eclaimDownloading || !eclaimBrowserReady}>
                  {eclaimLoading ? (eclaimDownloading ? 'กำลังโหลดไฟล์ที่พบ...' : 'กำลังตรวจรายชื่อไฟล์...') : eclaimAutoDownload ? (eclaimAutoImport ? 'ตรวจ ดาวน์โหลด และนำเข้าเลย' : 'ตรวจรายชื่อแล้วดาวน์โหลดเลย') : 'ตรวจรายชื่อไฟล์ที่ต้องโหลด'}
                </button>
                {eclaimLoading && (
                  <button
                    type="button"
                    className="wp-button is-danger rs-stop"
                    onClick={() => {
                      eclaimStopSearchRef.current = true;
                      eclaimDownloadAbortRef.current?.abort();
                      setEclaimSearchProgress(eclaimDownloading ? 'กำลังหยุดดาวน์โหลด...' : 'กำลังหยุดหลังตรวจงวดนี้เสร็จ...');
                    }}
                  >
                    {eclaimDownloading ? 'หยุดการทำงาน' : 'หยุดตรวจงวดถัดไป'}
                  </button>
                )}
                {eclaimLoading && eclaimSearchProgress && <span className="rs-note" role="status">{eclaimSearchProgress}</span>}
                {!eclaimBrowserReady && <span className="rs-note">เชื่อมต่อ e-Claim ในขั้นที่ 1 ก่อนจึงจะดึงไฟล์ได้</span>}
              </div>
              {eclaimLoading && <Progress percent={liveDashboardStats.progressPercent} label="ความคืบหน้าการตรวจรายชื่อไฟล์" />}
            </div>
            <div className="rs-body rs-divided">
              <p className="rs-note"><strong>หรือให้ทำงานเบื้องหลัง</strong> แล้วไปทำงานหน้าอื่นได้ทันที ดูความคืบหน้าที่แถบมุมบนขวา</p>
              <div className="wp-field">
                <div className="wp-actions">
                  <select aria-label="จำนวนหน้าที่ตรวจเบื้องหลัง" style={{ width: 'auto' }} value={workerMaxPages} onChange={(e) => setWorkerMaxPages(Number(e.target.value))}>
                    <option value={5}>5 หน้าล่าสุด (100 รายการ)</option>
                    <option value={15}>15 หน้าล่าสุด (300 รายการ)</option>
                    <option value={30}>30 หน้าล่าสุด (600 รายการ)</option>
                    <option value={50}>50 หน้าล่าสุด (1,000 รายการ)</option>
                    <option value={100}>100 หน้าล่าสุด (2,000 รายการ)</option>
                  </select>
                  <button type="button" className="wp-button" disabled={!eclaimBrowserReady || eclaimLoading || eclaimDownloading} onClick={() => void handleBackgroundSync()}>
                    เริ่มซิงค์เบื้องหลัง
                  </button>
                </div>
              </div>
            </div>
          </section>

          {eclaimSmtSyncMessage && <Notice tone={smtSyncTone} title={eclaimSmtSyncMessage} />}
          {eclaimBrowserReady && eclaimErrorNotice}

          {eclaimFiles.length > 0 && (
            <section className="wp-panel" aria-label="ไฟล์ที่พบ">
              <div className="ar-panel-head">
                <div>
                  <h2>3. รายชื่อไฟล์ที่ต้องโหลด{eclaimLoading ? ' (กำลังตรวจ ยังไม่ครบ)' : ''}</h2>
                  <p>
                    ไฟล์ใหม่ {listedSummary.newCount.toLocaleString()} (REP {listedSummary.newByType.REP.toLocaleString()} · STM {listedSummary.newByType.STM.toLocaleString()}{listedSummary.newByType.INV > 0 ? ` · INV ${listedSummary.newByType.INV.toLocaleString()}` : ''}) · มีในระบบแล้ว {listedSummary.existingCount.toLocaleString()} · เลือกไว้ {eclaimSelected.size.toLocaleString()} ไฟล์
                    {eclaimListedIn && ` · ใช้เวลาตรวจ ${eclaimListedIn}`}
                  </p>
                </div>
                <div className="wp-actions">
                  <button type="button" className="wp-button" onClick={() => setImportModalOpen(true)}>ดูความคืบหน้า ({liveDashboardStats.progressPercent}%)</button>
                  <button type="button" className="wp-button is-primary" onClick={handleEclaimDownload} disabled={eclaimLoading || eclaimDownloading || eclaimSelected.size === 0 || !eclaimBrowserReady}>
                    {eclaimDownloading
                      ? (importing ? 'กำลังนำเข้าข้อมูล...' : 'กำลังดาวน์โหลดและตรวจไฟล์...')
                      : `ดาวน์โหลด${eclaimAutoImport ? 'และนำเข้า' : 'เข้าคิว'} (${eclaimSelected.size.toLocaleString()} ไฟล์)`}
                  </button>
                </div>
              </div>
              <CountTabs
                label="กรองไฟล์ที่พบ"
                items={[
                  { key: 'new', label: 'ไฟล์ใหม่', count: listedSummary.newCount },
                  { key: 'success', label: 'นำเข้าแล้ว', count: liveDashboardStats.successCount },
                  { key: 'error', label: 'ผิดพลาด', count: errorCount, tone: errorCount > 0 ? 'danger' : 'neutral' },
                  { key: 'duplicate', label: 'มีในระบบแล้ว', count: liveDashboardStats.duplicateCount },
                  { key: 'all', label: 'ทั้งหมด', count: eclaimFiles.length },
                ]}
                value={eclaimTableFilter}
                onChange={setEclaimTableFilter}
              />
              <div className="wp-listbar">
                <span>คลิกแถวเพื่อเลือกหรือยกเลิก</span>
                <div className="wp-actions">
                  <button
                    type="button"
                    className="wp-button is-small"
                    onClick={() => {
                      setEclaimSelected(
                        new Set(
                          eclaimFiles
                            .map((f, idx) => ({ f, key: getEclaimFileKey(f, idx) }))
                            .filter(({ f }) => !f.alreadyImported)
                            .map(({ key }) => key)
                        )
                      );
                    }}
                  >
                    เลือกเฉพาะไฟล์ใหม่
                  </button>
                  <button type="button" className="wp-button is-small" onClick={() => setEclaimSelected(new Set(eclaimFiles.map((f, idx) => getEclaimFileKey(f, idx))))}>เลือกทั้งหมด</button>
                  <button type="button" className="wp-button is-small" onClick={() => setEclaimSelected(new Set())}>ล้างที่เลือก</button>
                </div>
              </div>
              {eclaimRows.length === 0 ? (
                <div className="wp-empty">{eclaimTableFilter === 'new' ? (eclaimLoading ? 'ยังไม่พบไฟล์ใหม่ กำลังตรวจงวดถัดไป' : 'ไม่มีไฟล์ใหม่ที่ต้องโหลด ไฟล์ที่พบมีในระบบครบแล้ว') : 'ไม่มีไฟล์ในหมวดนี้ กด “ทั้งหมด” เพื่อดูทุกไฟล์'}</div>
              ) : (
                <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label="รายการไฟล์ที่พบ">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>
                          <input
                            type="checkbox"
                            aria-label="เลือกไฟล์ทั้งหมด"
                            checked={eclaimSelected.size === eclaimFiles.length && eclaimFiles.length > 0}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setEclaimSelected(new Set(eclaimFiles.map((file, index) => getEclaimFileKey(file, index))));
                              } else {
                                setEclaimSelected(new Set());
                              }
                            }}
                          />
                        </th>
                        <th>ชื่อไฟล์</th>
                        <th>ประเภท</th>
                        <th>กองทุน</th>
                        <th>งวด</th>
                        <th>ในระบบ</th>
                        <th>การดาวน์โหลดและนำเข้า</th>
                      </tr>
                    </thead>
                    <tbody>
                      {eclaimRows.map(({ file, idx, key }) => {
                        const displayName = String(file.filename || file.fileName || file.name || idx);
                        const checked = eclaimSelected.has(key);
                        const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                        const cellText = cells.filter(Boolean).slice(0, 4).join(' | ');
                        const pipeline = eclaimPipeline[key];
                        return (
                          <tr key={key} onClick={() => toggleEclaimFile(key)} className={`is-clickable ${checked ? 'is-selected' : ''}`}>
                            <td data-label="เลือก" onClick={(e) => e.stopPropagation()}>
                              <input type="checkbox" aria-label={`เลือก ${displayName}`} checked={checked} onChange={() => toggleEclaimFile(key)} />
                            </td>
                            <td data-label="ชื่อไฟล์"><div className="rs-file">{displayName}</div>{cellText && <small>{cellText}</small>}</td>
                            <td data-label="ประเภท"><Pill>{String(file.detectedType || '-')}</Pill></td>
                            <td data-label="กองทุน">{String(file.fund || '-')}</td>
                            <td data-label="งวด">{String(file.period || file._period || '-')}</td>
                            <td data-label="ในระบบ">
                              {file.alreadyImported
                                ? <><Pill>มีแล้ว</Pill><small>Batch #{String(file.importedBatchId || '-')}{file.importedAt ? ` · ${String(file.importedAt)}` : ''}</small></>
                                : <Pill tone="info">ไฟล์ใหม่</Pill>}
                            </td>
                            <td data-label="ผล" className="is-wide">
                              {pipeline ? (
                                <>
                                  <Pill tone={pipelineTone[pipeline.status]}>{pipelineLabel[pipeline.status]}</Pill>
                                  {pipeline.message && <small className={pipeline.status === 'error' ? 'is-danger' : undefined}>{pipeline.message}</small>}
                                </>
                              ) : file.downloadHref || file.downloadOnclick ? 'พร้อมดาวน์โหลด' : 'ไม่พบลิงก์ดาวน์โหลด'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {eclaimDebugLog.length > 0 && (
            <div>
              <button type="button" className="wp-button is-small" aria-expanded={eclaimShowDebug} onClick={() => setEclaimShowDebug((v) => !v)}>
                {eclaimShowDebug ? 'ซ่อน' : 'แสดง'}ข้อมูลสำหรับผู้ดูแลระบบ ({eclaimDebugLog.length.toLocaleString()} งวด)
              </button>
              {eclaimShowDebug && (
                <div className="rs-debug" style={{ marginTop: 8 }} tabIndex={0} role="region" aria-label="ข้อมูลสำหรับผู้ดูแลระบบ">
                  {eclaimDebugLog.map((d, i) => (
                    <div key={i}>
                      <div>งวด {d.period} · rows={d.rowCount} · {d.url}</div>
                      {d.title && <div>title: {d.title}</div>}
                      {d.htmlSnippet && <pre>{d.htmlSnippet.slice(0, 1200)}</pre>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {error && <Notice tone="danger" title={error} />}
      {successMessage && <Notice tone="success" title={successMessage} />}

      {(importSourceTab === 'manual' || queueItems.length > 0) && (
        <section className="wp-panel" aria-label="คิวนำเข้า">
          <div className="ar-panel-head">
            <div>
              <h2>คิวนำเข้า</h2>
              <p>REP {typeSummary.REP.toLocaleString()} · STM {typeSummary.STM.toLocaleString()} · INV {typeSummary.INV.toLocaleString()} · คืบหน้ารวม {overallProgress}%</p>
            </div>
            {queueItems.length > 0 && (
              <div className="wp-actions">
                <button type="button" className="wp-button" onClick={resetQueue} disabled={importing}>ล้างคิว</button>
                <button type="button" className="wp-button" onClick={() => setImportModalOpen(true)}>ดูความคืบหน้า ({liveDashboardStats.progressPercent}%)</button>
                {duplicateItems.length > 0 && (
                  <button type="button" className="wp-button is-quiet-danger" onClick={() => void handleImport(true)} disabled={importing}>
                    นำเข้าซ้ำ ({duplicateItems.length.toLocaleString()} ไฟล์)
                  </button>
                )}
                {importButton}
              </div>
            )}
          </div>

          {queueItems.length === 0 ? (
            <div className="wp-empty">ยังไม่มีไฟล์ในคิว กด “เลือกไฟล์” ด้านบนเพื่อเริ่ม</div>
          ) : (
            <>
              <div className="rs-body"><Progress percent={overallProgress} label="ความคืบหน้ารวมของคิว" tone={overallProgress === 100 && errorItems.length === 0 ? 'success' : undefined} /></div>
              <CountTabs
                label="กรองคิวนำเข้า"
                items={[
                  { key: 'all', label: 'ทั้งหมด', count: queueItems.length },
                  { key: 'ready', label: 'พร้อมนำเข้า', count: readyItems.length },
                  { key: 'success', label: 'สำเร็จ', count: successItems.length },
                  { key: 'duplicate', label: 'เข้าแล้ว', count: duplicateItems.length },
                  { key: 'error', label: 'ผิดพลาด', count: errorItems.length, tone: errorItems.length > 0 ? 'danger' : 'neutral' },
                ]}
                value={queueTableFilter}
                onChange={setQueueTableFilter}
              />
              <div className="wp-listbar">
                <span>คลิกแถวเพื่อดูตัวอย่างข้อมูลด้านล่าง</span>
                <div className="wp-actions" role="group" aria-label="เปลี่ยนชนิดทั้งคิว">
                  เปลี่ยนชนิดทั้งคิวเป็น
                  {(['REP', 'STM', 'INV'] as const).map((type) => (
                    <button key={type} type="button" className="wp-button is-small" onClick={() => changeAllQueueImporters(type)} disabled={importing}>{type}</button>
                  ))}
                </div>
              </div>
              {visibleQueueItems.length === 0 ? (
                <div className="wp-empty">ไม่มีไฟล์ในหมวดนี้</div>
              ) : (
                <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label="รายการในคิว">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>ไฟล์</th>
                        <th>ชนิด</th>
                        <th>Sheet</th>
                        <th className="is-right">แถว</th>
                        <th>สถานะ</th>
                        <th>รายละเอียด</th>
                        <th aria-label="ดูข้อมูล" />
                      </tr>
                    </thead>
                    <tbody>
                      {visibleQueueItems.map((item) => {
                        const itemProgress = item.progress ?? statusPercentMap[item.status];
                        const running = item.status === 'parsing' || item.status === 'importing';
                        return (
                          <tr key={item.id} onClick={() => setActivePreviewId(item.id)} className={`is-clickable ${item.id === activePreview?.id ? 'is-selected' : ''}`}>
                            <td data-label="ไฟล์">
                              <div className="rs-file"><button type="button" className="row-open">{item.fileName}</button></div>
                              {item.relativePath && <small>{item.relativePath}</small>}
                            </td>
                            <td data-label="ชนิด" onClick={(event) => event.stopPropagation()}>
                              <select
                                value={item.detectedType || ''}
                                disabled={item.status === 'importing' || item.status === 'success'}
                                onChange={(event) => changeQueueImporter(item.id, event.target.value as ImportType)}
                                aria-label={`เลือกชนิดสำหรับ ${item.fileName}`}
                              >
                                <option value="" disabled>เลือกชนิด</option>
                                <option value="REP">REP</option>
                                <option value="STM">STM</option>
                                <option value="INV">INV</option>
                              </select>
                              {item.importerLabel && <small>แนะนำ: {item.importerLabel}</small>}
                            </td>
                            <td data-label="Sheet">{item.sheetName || '-'}{item.isSubfile && <small>ชีตประกอบ</small>}</td>
                            <td data-label="แถว" className="is-right">{item.rowCount.toLocaleString()}</td>
                            <td data-label="สถานะ">
                              <Pill tone={queueTone[item.status]}>{statusLabelMap[item.status]}</Pill>
                              {running && <Progress percent={itemProgress} label={`ความคืบหน้า ${item.fileName}`} />}
                            </td>
                            <td data-label="รายละเอียด" className="is-wide">{item.message || '-'}</td>
                            <td data-label="" onClick={(event) => event.stopPropagation()}>
                              <button type="button" className="wp-button is-small" disabled={item.rows.length === 0} onClick={() => openQueueDetail(item)}>ดูข้อมูล</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {previewRows.length > 0 && activePreview && (
        <section className="wp-panel" aria-label="ตัวอย่างข้อมูลก่อนนำเข้า">
          <div className="ar-panel-head">
            <div>
              <h2>ตัวอย่างข้อมูลก่อนนำเข้า</h2>
              <p>{activePreview.fileName} · {activePreview.detectedType || 'ยังไม่ระบุชนิด'} · {activePreview.sheetName || '-'} · แสดง {Math.min(10, previewRows.length)} จาก {previewRows.length.toLocaleString()} แถว</p>
            </div>
            <div className="wp-actions">
              <button type="button" className="wp-button" onClick={() => openQueueDetail(activePreview)}>ดูข้อมูลทั้งหมด</button>
            </div>
          </div>
          <div className="wp-table-wrap rs-raw" tabIndex={0} role="region" aria-label="ตารางตัวอย่างข้อมูล">
            <table className="wp-table">
              <thead><tr>{previewHeaders.slice(0, 10).map((header) => <th key={header}>{header}</th>)}</tr></thead>
              <tbody>
                {previewRows.slice(0, 10).map((row, index) => (
                  <tr key={`preview-${index}`}>
                    {previewHeaders.slice(0, 10).map((header) => <td key={`${header}-${index}`}>{String(row[header] ?? '-')}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="wp-panel" aria-label="ข้อมูลที่นำเข้าแล้ว">
        <div className="ar-panel-head">
          <div>
            <h2>ข้อมูลที่นำเข้าแล้ว</h2>
            <p>{loadingBatches ? 'กำลังโหลด...' : `ประวัตินำเข้า ${dataType} ล่าสุด ${batches.length.toLocaleString()} รายการ`}</p>
          </div>
          <ArTabs
            sub
            label="ชนิดข้อมูลที่นำเข้าแล้ว"
            items={[{ key: 'REP', label: 'REP' }, { key: 'STM', label: 'STM' }, { key: 'INV', label: 'INV' }]}
            value={dataType}
            onChange={setDataType}
          />
        </div>
        {batches.length > 0 ? (
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead><tr><th>ไฟล์</th><th>ผู้นำเข้า</th><th className="is-right">แถว</th><th>หมายเหตุ</th><th>เวลา</th><th aria-label="ดูข้อมูล" /></tr></thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.id}>
                    <td data-label="ไฟล์">
                      <div className="rs-file">{batch.source_filename}</div>
                      <small>Sheet: {batch.sheet_name || '-'}{batch.is_subfile ? ' (ชีตประกอบ)' : ''}{batch.replaces_batch_id ? ` · แทน Batch #${batch.replaces_batch_id}` : ''}</small>
                    </td>
                    <td data-label="ผู้นำเข้า">{batch.imported_by || '-'}</td>
                    <td data-label="แถว" className="is-right">{Number(batch.row_count || 0).toLocaleString()}</td>
                    <td data-label="หมายเหตุ">{batch.notes || '-'}</td>
                    <td data-label="เวลา" className="is-nowrap">{String(batch.created_at || '-')}</td>
                    <td data-label=""><button type="button" className="wp-button is-small" aria-label={`ดูข้อมูล ${batch.source_filename}`} onClick={() => void openBatchDetail(batch)}>ดูข้อมูล</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="wp-empty">{loadingBatches ? 'กำลังโหลดประวัตินำเข้า...' : `ยังไม่มีประวัติการนำเข้า ${dataType}`}</div>
        )}

        <div className="wp-listbar"><strong>ข้อมูล {dataType} ล่าสุดในฐาน</strong><span>{loadingRows ? 'กำลังโหลด...' : `แสดง ${Math.min(50, rows.length).toLocaleString()} จาก ${rows.length.toLocaleString()} แถวที่โหลด`}</span></div>
        {rows.length > 0 ? (
          <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label={`ข้อมูล ${dataType} ล่าสุด`}>
            <table className="wp-table">
              <thead>
                {isRepType ? (
                  <tr><th>TRAN_ID</th><th>REP</th><th>HN</th><th>VN / AN</th><th>ชื่อ-สกุล</th><th>ประเภท</th><th className="is-right">ชดเชย</th><th className="is-right">ค่ารักษา</th><th className="is-right">ส่วนต่าง</th></tr>
                ) : (
                  <tr><th>Ref</th><th>HN</th><th>VN / AN</th><th className="is-right">จำนวนเงิน</th>{latestHeaders.slice(0, 4).map((header) => <th key={header}>{header}</th>)}</tr>
                )}
              </thead>
              <tbody>
                {rows.slice(0, 50).map((row) => {
                  const raw = row.raw_data && typeof row.raw_data === 'object' && !Array.isArray(row.raw_data)
                    ? row.raw_data as Record<string, unknown>
                    : {};
                  if (isRepType) {
                    return (
                      <tr key={row.id}>
                        <td data-label="TRAN_ID" className="wp-number">{row.tran_id || '-'}</td>
                        <td data-label="REP" className="wp-number">{row.rep_no || '-'}</td>
                        <td data-label="HN" className="wp-number">{row.hn || '-'}</td>
                        <td data-label="VN / AN" className="wp-code">{row.vn || row.an || '-'}</td>
                        <td data-label="ชื่อ-สกุล" className="is-name">{row.patient_name || String(raw['ชื่อ-สกุล'] ?? '-')}</td>
                        <td data-label="ประเภท">{row.department || '-'}</td>
                        <td data-label="ชดเชย" className="is-right">{row.compensated != null ? Number(row.compensated).toLocaleString() : '-'}</td>
                        <td data-label="ค่ารักษา" className="is-right">{row.income != null ? Number(row.income).toLocaleString() : '-'}</td>
                        <td data-label="ส่วนต่าง" className="is-right">{row.diff != null ? Number(row.diff).toLocaleString() : '-'}</td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={row.id}>
                      <td data-label="Ref" className="wp-number">{row.ref_key || '-'}</td>
                      <td data-label="HN" className="wp-number">{row.hn || '-'}</td>
                      <td data-label="VN / AN" className="wp-code">{row.vn || row.an || '-'}</td>
                      <td data-label="จำนวนเงิน" className="is-right">{row.amount != null ? Number(row.amount).toLocaleString() : '-'}</td>
                      {latestHeaders.slice(0, 4).map((header) => <td key={`${row.id}-${header}`} data-label={header}>{String(raw[header] ?? '-')}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="wp-empty">{loadingRows ? 'กำลังโหลดข้อมูล...' : `ยังไม่มีข้อมูล ${dataType} ในฐาน repstminv`}</div>
        )}
      </section>

      {!importModalOpen && (isWorking || liveDashboardStats.totalFiles > 0) && (
        <button type="button" className={`rs-float ${isWorking ? 'is-working' : errorCount > 0 ? 'is-danger' : ''}`} onClick={() => setImportModalOpen(true)}>
          {isWorking
            ? eclaimLoading && !eclaimDownloading ? `กำลังตรวจรายชื่อไฟล์ ${liveDashboardStats.progressPercent}% (พบใหม่ ${listedSummary.newCount.toLocaleString()})` : `กำลังนำเข้า ${liveDashboardStats.progressPercent}% (สำเร็จ ${liveDashboardStats.successCount.toLocaleString()})`
            : errorCount > 0
              ? `ไม่สมบูรณ์: ผิดพลาด ${errorCount.toLocaleString()} ไฟล์ · สำเร็จ ${liveDashboardStats.successCount.toLocaleString()}`
              : liveDashboardStats.waitingCount > 0
                ? `รอดำเนินการ ${liveDashboardStats.waitingCount.toLocaleString()} ไฟล์ · สำเร็จ ${liveDashboardStats.successCount.toLocaleString()}`
                : `สรุปนำเข้า: สำเร็จ ${liveDashboardStats.successCount.toLocaleString()} · REP ${liveDashboardStats.byType.REP.total.toLocaleString()} · STM ${liveDashboardStats.byType.STM.total.toLocaleString()}`}
        </button>
      )}

      {/* หน้านี้ถูกซ่อนแต่ไม่ถูกปิดเมื่อไปเมนูอื่น และแถบมุมบนขวาสั่งเปิดกล่องนี้จากหน้าอื่นได้ จึงต้องวางไว้ที่ body */}
      {importModalOpen && createPortal(
        <RsDialog
          title={isWorking
            ? eclaimLoading ? (eclaimDownloading ? 'กำลังทยอยโหลดและนำเข้า REP / STM' : 'กำลังตรวจรายชื่อไฟล์ REP / STM') : 'กำลังดึงและนำเข้าข้อมูล REP / STM'
            : readyItems.length > 0
              ? `อ่านไฟล์เสร็จแล้ว พร้อมนำเข้า ${readyItems.length.toLocaleString()} ไฟล์${errorCount > 0 ? ` (อ่านไม่ได้ ${errorCount.toLocaleString()} ไฟล์)` : ''}`
              : errorCount > 0
                ? `นำเข้าไม่ครบ ผิดพลาด ${errorCount.toLocaleString()} ไฟล์`
                : liveDashboardStats.totalFiles === 0
                  ? 'ยังไม่มีไฟล์ในรอบนี้'
                  : liveDashboardStats.waitingCount > 0
                    ? `${liveDashboardStats.successCount > 0 ? `นำเข้าสำเร็จ ${liveDashboardStats.successCount.toLocaleString()} ไฟล์` : 'ค้นหาเสร็จแล้ว'} รอดาวน์โหลด ${liveDashboardStats.waitingCount.toLocaleString()} ไฟล์`
                    : 'นำเข้าข้อมูล REP / STM เสร็จแล้ว'}
          subtitle={currentActiveStepLabel
            || eclaimSearchProgress
            || (isWorking
              ? 'กำลังประมวลผลไฟล์และบันทึกเข้าฐานข้อมูล...'
              : readyItems.length > 0
                ? 'กด “นำเข้ารายการที่พร้อม” เพื่อบันทึกเข้าฐานข้อมูล ไฟล์ที่อ่านไม่ได้จะถูกข้าม'
                : errorCount > 0
                  ? 'รอบนี้ยังไม่ถือว่าสำเร็จ กดลองใหม่ หรือดูสาเหตุในแท็บผิดพลาด'
                  : `พบทั้งหมด ${liveDashboardStats.totalFiles.toLocaleString()} ไฟล์ เป็นไฟล์ใหม่ ${liveDashboardStats.newFilesCount.toLocaleString()} ไฟล์`)}
          closeOnBackdrop={!isWorking}
          closeLabel={isWorking ? 'ย่อหน้าต่าง (ทำงานต่อ)' : 'ปิด'}
          onClose={() => setImportModalOpen(false)}
          actions={(
            <>
              {!isWorking && readyItems.length > 0 && importButton}
              {!isWorking && errorCount > 0 && eclaimFiles.length > 0 && (
                <button type="button" className="wp-button" onClick={() => void handleRetryFailedEclaimDownloads()}>ลองใหม่ ({errorCount.toLocaleString()} ไฟล์ที่ผิดพลาด)</button>
              )}
              {(eclaimLoading || eclaimDownloading) && (
                <button
                  type="button"
                  className="wp-button is-danger"
                  onClick={() => {
                    eclaimStopSearchRef.current = true;
                    eclaimDownloadAbortRef.current?.abort();
                    setEclaimSearchProgress('กำลังหยุดดาวน์โหลดและค้นหา...');
                  }}
                >
                  หยุดการทำงาน
                </button>
              )}
            </>
          )}
        >
          <div>
            <div className="rs-overall">
              <span>
                พบ {liveDashboardStats.totalFiles.toLocaleString()} ไฟล์ · ไฟล์ใหม่ {liveDashboardStats.newFilesCount.toLocaleString()}
                {eclaimPeriodProgress ? ` · งวด ${eclaimPeriodProgress.period} (${eclaimPeriodProgress.current}/${eclaimPeriodProgress.total})` : ''}
              </span>
              <strong>{liveDashboardStats.progressPercent}%</strong>
            </div>
            <Progress
              percent={Math.max(isWorking ? 6 : 0, liveDashboardStats.progressPercent)}
              label="ความคืบหน้าการนำเข้า"
              tone={isWorking ? undefined : errorCount > 0 ? 'danger' : liveDashboardStats.waitingCount > 0 ? undefined : 'success'}
            />
          </div>
          {(currentActiveFileLabel || isWorking) && (
            <Notice
              title={currentActiveFileLabel || 'กำลังค้นหารายการไฟล์จากหน้าเว็บ สปสช.'}
              detail={[currentActiveFileType, currentActiveFileFund].filter(Boolean).join(' · ')}
            />
          )}
          {eclaimSmtSyncMessage && <Notice tone={smtSyncTone} title={eclaimSmtSyncMessage} />}
          {!isWorking && eclaimErrorNotice}
          <div className="rs-split">
            {(['REP', 'STM'] as const).map((key) => {
              const stat = liveDashboardStats.byType[key];
              const done = stat.success + stat.duplicate + stat.error;
              return (
                <div key={key} className="rs-card">
                  <div><strong>{key === 'REP' ? 'REP (ใบตอบรับ)' : 'STM (Statement)'}</strong><strong>{stat.total.toLocaleString()} ไฟล์</strong></div>
                  <Progress percent={stat.total > 0 ? Math.round((done / stat.total) * 100) : 0} label={`ความคืบหน้า ${key}`} />
                  <span>สำเร็จ {stat.success} · กำลังทำ {stat.active} · มีแล้ว {stat.duplicate}{stat.error > 0 && <b className="wp-no"> · ผิดพลาด {stat.error}</b>}</span>
                </div>
              );
            })}
          </div>
          <div>
            <CountTabs
              label="กรองไฟล์ในรอบนี้"
              items={[
                { key: 'all', label: 'ทั้งหมด', count: liveDashboardStats.unifiedItems.length },
                { key: 'active', label: 'กำลังทำ', count: liveDashboardStats.activeCount, note: `โหลด ${liveDashboardStats.downloadingCount} · นำเข้า ${liveDashboardStats.importingCount}` },
                { key: 'success', label: 'สำเร็จ', count: liveDashboardStats.successCount, note: `${liveDashboardStats.totalImportedRows.toLocaleString()} แถว` },
                { key: 'error', label: 'ผิดพลาด', count: errorCount, tone: errorCount > 0 ? 'danger' : 'neutral' },
                { key: 'duplicate', label: 'มีแล้ว (ข้าม)', count: liveDashboardStats.duplicateCount },
              ]}
              value={importModalTab}
              onChange={setImportModalTab}
            />
            {popupRows.length === 0 ? (
              <div className="wp-empty">{isWorking ? 'กำลังค้นหาและดึงรายการไฟล์...' : 'ไม่มีรายการในหมวดนี้'}</div>
            ) : (
              <div className="wp-table-wrap rs-scroll" tabIndex={0} role="region" aria-label="ไฟล์ในรอบนี้">
                <table className="wp-table">
                  <thead><tr><th>ชื่อไฟล์</th><th>ประเภท</th><th>กองทุน / Sheet</th><th>งวด</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead>
                  <tbody>
                    {popupRows.map((item) => (
                      <tr key={item.id}>
                        <td data-label="ชื่อไฟล์"><div className="rs-file">{item.filename}</div></td>
                        <td data-label="ประเภท"><Pill>{item.type}</Pill></td>
                        <td data-label="กองทุน / Sheet">{item.fund}</td>
                        <td data-label="งวด">{item.period}</td>
                        <td data-label="สถานะ"><Pill tone={categoryTone[item.category]}>{item.badgeLabel}</Pill></td>
                        <td data-label="รายละเอียด" className="is-wide">{item.rowCount > 0 ? `${item.rowCount.toLocaleString()} แถว · ` : ''}{item.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </RsDialog>,
        document.body
      )}

      {eclaimQrModalOpen && eclaimBrowserAlive && !eclaimBrowserReady && createPortal(
        <RsDialog
          title="สแกน QR ด้วยแอป ThaID"
          subtitle={`${eclaimBrowserMessage} (${eclaimBrowserPhase}) เมื่อสแกนสำเร็จ หน้าต่างนี้จะปิดเอง`}
          closeLabel="ย่อหน้าต่าง"
          onClose={() => setEclaimQrModalOpen(false)}
          actions={<button type="button" className="wp-button" onClick={() => void handleThaIdSelect()}>ขอ QR ใหม่</button>}
        >
          <div className="rs-qr">
            {eclaimQrCodeDataUrl ? (
              <>
                {eclaimQrTimerText && <Pill tone="warning">หมดเวลาใน {eclaimQrTimerText}</Pill>}
                <img src={eclaimQrCodeDataUrl} alt="QR Code ThaID" />
                {eclaimQrRefCode && <span>หมายเลขอ้างอิง <strong>{eclaimQrRefCode}</strong></span>}
                <span className="rs-note">เปิดแอป ThaID บนมือถือ แล้วสแกน QR ด้านบน รหัสจะเปลี่ยนเองเมื่อครบเวลา</span>
              </>
            ) : eclaimScreenshotDataUrl ? (
              <img className="is-shot" src={eclaimScreenshotDataUrl} alt="หน้าจอ QR Code ThaID ของ e-Claim" />
            ) : (
              <span className="rs-note" role="status">กำลังโหลด QR Code จากหน้า e-Claim...</span>
            )}
          </div>
        </RsDialog>,
        document.body
      )}

      {detailView ? (
        <RepStmImportDetail
          title={detailView.title}
          subtitle={detailView.subtitle}
          importerType={detailView.importerType}
          importerLabel={detailView.importerLabel}
          headers={detailView.headers}
          rows={detailView.rows}
          summaries={detailView.summaries}
          archiveEntries={detailView.archiveEntries}
          loading={detailLoading}
          error={detailError}
          onClose={() => { setDetailView(null); setDetailError(null); }}
        />
      ) : null}
    </div>
  );
};
