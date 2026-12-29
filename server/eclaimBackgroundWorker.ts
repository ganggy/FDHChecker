/**
 * server/eclaimBackgroundWorker.ts
 *
 * Dedicated background worker for NHSO e-Claim automatic download and sync.
 * Runs autonomously in the background without blocking the HTTP request or UI,
 * allowing the user to navigate anywhere in the application.
 */

import path from 'path';
import fs from 'fs';
import * as xlsx from 'xlsx';
import { getEclaimBrowserSession, isEclaimPageBusy, markEclaimSessionExpired, openEclaimPageWithLogin } from './index.js';
import { getRepstmConnection } from './db/connection.js';
import { importRepstmRows } from './repositories/receivables.repository.js';
import { analyzeRepstmArchive } from './repstmArchive.js';
import {
  buildTypedFilenameCacheKey,
  getFilenameStemAliases,
  IMPORTED_BATCH_NAMES_SQL,
  selectKnownImportedBatches,
  type ImportedBatchRow,
  inferDetectedTypeFromFilename,
  isIncompleteEclaimRowStatus,
  validateDownloadedRepstmBuffer,
} from './eclaimScrapingUtils.js';
import {
  isEclaimLoginPage,
  resolveEclaimWorkerMaxPages,
  summarizeEclaimWorkerOutcome,
} from './eclaimWorkerOutcome.js';
import { parseWorksheetRows } from '../src/utils/repstmWorksheetParsing.js';

export interface EclaimWorkerProgress {
  jobId: string | null;
  running: boolean;
  phase: 'idle' | 'starting' | 'navigating' | 'scraping' | 'downloading' | 'importing' | 'completed' | 'incomplete' | 'stopped' | 'error';
  message: string;
  portal: 'new_client' | 'legacy_webcomponent' | 'both' | 'none';
  currentPage: number;
  totalPages: number;
  totalFound: number;
  downloadedCount: number;
  importedCount: number;
  skippedCount: number;
  errorCount: number;
  currentFilename: string | null;
  startTime: string | null;
  endTime: string | null;
  logs: Array<{ time: string; type: 'info' | 'success' | 'warning' | 'error'; text: string }>;
}

let workerState: EclaimWorkerProgress = {
  jobId: null,
  running: false,
  phase: 'idle',
  message: 'ไม่มีงานที่กำลังประมวลผล',
  portal: 'none',
  currentPage: 0,
  totalPages: 0,
  totalFound: 0,
  downloadedCount: 0,
  importedCount: 0,
  skippedCount: 0,
  errorCount: 0,
  currentFilename: null,
  startTime: null,
  endTime: null,
  logs: [],
};

let stopRequested = false;

const MAX_LOG_HISTORY = 100;

const addLog = (type: 'info' | 'success' | 'warning' | 'error', text: string) => {
  const time = new Date().toLocaleTimeString('th-TH', { hour12: false });
  workerState.logs.unshift({ time, type, text });
  if (workerState.logs.length > MAX_LOG_HISTORY) {
    workerState.logs.pop();
  }
};

export const getEclaimWorkerStatus = (): EclaimWorkerProgress => ({
  ...workerState,
  logs: [...workerState.logs],
});

export const stopEclaimWorker = (): boolean => {
  if (workerState.running) {
    stopRequested = true;
    workerState.message = 'กำลังส่งคำสั่งหยุดการทำงาน...';
    addLog('warning', '⚠️ ได้รับคำสั่งให้หยุดการทำงานในพื้นหลัง');
    return true;
  }
  return false;
};

class EclaimSessionExpiredError extends Error {}

/** Stops the run when e-Claim has sent the browser back to its login page. */
const assertEclaimLoggedIn = async (page: any): Promise<void> => {
  if (page.isClosed()) throw new Error('Browser e-Claim ถูกปิดระหว่างซิงค์ กรุณาเชื่อมต่อใหม่');
  const snapshot = await page.evaluate(() => ({
    title: document.title || '',
    bodyText: document.body?.innerText || '',
    hasLoginForm: Boolean(document.querySelector('form[action*="LoginSSOAction"], button.btn-sso, #social-thaid'))
      || Array.from(document.querySelectorAll<HTMLElement>('input[type="password"]')).some((el) => el.offsetParent !== null),
  })).catch(() => ({ title: '', bodyText: '', hasLoginForm: false }));
  if (isEclaimLoginPage({ url: page.url(), ...snapshot })) {
    throw new EclaimSessionExpiredError('เซสชัน e-Claim หมดอายุระหว่างซิงค์ ข้อมูลยังไม่ครบ กรุณาสแกน ThaID ใหม่แล้วซิงค์อีกครั้ง');
  }
};

const addFileError = (text: string) => {
  workerState.errorCount += 1;
  addLog('error', `❌ ${text}`);
};

const describeImportFailure = (result: { message?: string; error?: unknown }): string => (
  result.message || (result.error instanceof Error ? result.error.message : 'ไม่ทราบสาเหตุ')
);

let importedCache: Set<string> | null = null;

const loadImportedFilesCache = async (): Promise<Set<string>> => {
  const set = new Set<string>();
  try {
    const conn = await getRepstmConnection();
    try {
      const [rows] = await conn.query(IMPORTED_BATCH_NAMES_SQL);
      if (Array.isArray(rows)) {
        for (const r of selectKnownImportedBatches(rows as ImportedBatchRow[])) {
          const fn = String(r.source_filename || '').trim().toLowerCase();
          const dt = String(r.data_type || '').trim().toUpperCase();
          if (!fn || !dt) continue;
          set.add(buildTypedFilenameCacheKey(dt, fn));
          for (const alias of getFilenameStemAliases(fn)) {
            set.add(buildTypedFilenameCacheKey(dt, alias));
          }
        }
      }
    } finally {
      conn.release();
    }
  } catch { /* best effort */ }
  importedCache = set;
  return set;
};

const isFileAlreadyImported = async (filename: string, dataType: 'REP' | 'STM' | 'INV'): Promise<boolean> => {
  if (!importedCache) {
    await loadImportedFilesCache();
  }
  const lower = filename.trim().toLowerCase();
  const aliases = getFilenameStemAliases(lower);
  const checkType = (dt: string) => (
    Boolean(importedCache?.has(buildTypedFilenameCacheKey(dt, lower)))
    || aliases.some((alias) => importedCache?.has(buildTypedFilenameCacheKey(dt, alias)))
  );
  if (checkType(dataType)) return true;
  if (/^eclaim_/i.test(lower)) {
    return checkType(dataType === 'REP' ? 'STM' : 'REP');
  }
  return false;
};

const registerImportedFileInCache = (filename: string, dataType: 'REP' | 'STM' | 'INV') => {
  if (!importedCache) importedCache = new Set<string>();
  const lower = filename.trim().toLowerCase();
  importedCache.add(buildTypedFilenameCacheKey(dataType, lower));
  for (const alias of getFilenameStemAliases(lower)) {
    importedCache.add(buildTypedFilenameCacheKey(dataType, alias));
  }
};

const parseWorkerExcelSheet = (buffer: Buffer, dataType: 'REP' | 'STM' | 'INV'): {
  sheetName: string;
  rows: Record<string, unknown>[];
} => {
  const wb = xlsx.read(buffer, { type: 'buffer' });
  const sheetNames = wb.SheetNames || [];
  const isSupplementary = (name: string) => {
    const compact = name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    return /^data\b/.test(compact) || compact.includes('sheet 0') || compact === 'sheet0' || compact === '0';
  };
  const primaryMatch = sheetNames.find((name) => {
    if (isSupplementary(name)) return false;
    const compact = name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    if (dataType === 'STM') {
      return compact.includes('รายละเอียด')
        || compact === 'พึงรับ'
        || compact === 'statement'
        || /^(detail|individual|eclaim|repdata|repeclaim)$/.test(compact);
    }
    return /^(detail|individual|eclaim|repdata|repeclaim|invoice|inv)$/.test(compact) || compact.includes('รายละเอียด');
  });
  const sheetName = primaryMatch || sheetNames.find((name) => !isSupplementary(name)) || sheetNames[0] || '';
  if (!sheetName || !wb.Sheets[sheetName]) {
    return { sheetName, rows: [] };
  }
  const parsed = parseWorksheetRows(wb.Sheets[sheetName], dataType);
  if (parsed.rows.length > 0) {
    return { sheetName, rows: parsed.rows };
  }
  return {
    sheetName,
    rows: xlsx.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName]),
  };
};

/**
 * Click the [ค้นหา] (Search) button on the new e-Claim Client portal pages
 * so that the table actually populates with records (otherwise shows "ไม่มีข้อมูล").
 */
const triggerSearchOnPage = async (pageInstance: any, pageName: string): Promise<boolean> => {
  try {
    // 1. Wait a moment for Angular to settle after navigation
    await pageInstance.waitForTimeout(1500);

    // 2. Wait for the real [ค้นหา] button to mount in DOM
    const searchBtn = pageInstance.locator('button').filter({ hasText: /^ค้นหา$/ }).first();
    const isReady = await searchBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);

    if (!isReady) {
      // Fallback: check button with ant-btn-primary and text ค้นหา
      const fallbackBtn = pageInstance.locator('button.ant-btn-primary').filter({ hasText: 'ค้นหา' }).first();
      const isFallbackReady = await fallbackBtn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
      if (!isFallbackReady) {
        addLog('warning', `⚠️ ไม่พบปุ่ม [ค้นหา] บนหน้า ${pageName}`);
        return false;
      }
    }

    // 3. On REP page, try to filter "สถานะข้อมูล: ประมวลผลแล้ว"
    if (pageName === 'REP') {
      try {
        const statusItem = pageInstance.locator('nz-form-item, .ant-form-item, div.ant-row, div')
          .filter({ hasText: 'สถานะข้อมูล' })
          .locator('.ant-select-selector, nz-select, .ant-select')
          .first();

        if (await statusItem.isVisible({ timeout: 2000 }).catch(() => false)) {
          await statusItem.click().catch(() => null);
          await pageInstance.waitForTimeout(400);

          const chosen = await pageInstance.evaluate(() => {
            const options = Array.from(document.querySelectorAll<HTMLElement>(
              '.cdk-overlay-container .ant-select-item-option, nz-option-item, .ant-select-dropdown .ant-select-item-option'
            ));
            const target = options.find((o) => {
              const t = (o.textContent || '').trim();
              return t === 'ประมวลผลแล้ว' || (t.includes('ประมวลผล') && !t.includes('รอ'));
            });
            if (target) {
              target.click();
              return target.textContent?.trim();
            }
            return null;
          }).catch(() => null);

          if (chosen) {
            addLog('info', `🎯 ตัวกรองสถานะ REP: เลือก [${chosen}] สำเร็จ`);
          }
        }
      } catch { /* ignore filter error */ }
    }

    // 4. Click the search button
    let clicked = false;
    try {
      const targetBtn = pageInstance.locator('button').filter({ hasText: /^ค้นหา$/ }).first();
      await targetBtn.click({ timeout: 5000 });
      clicked = true;
    } catch {
      clicked = await pageInstance.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'));
        const btn = buttons.find((b) => (b.textContent || '').trim() === 'ค้นหา' && !b.closest('.ant-collapse-header'));
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      }).catch(() => false);
    }

    if (!clicked) {
      addLog('warning', `⚠️ ไม่สามารถกดปุ่ม [ค้นหา] บนหน้า ${pageName}`);
      return false;
    }

    addLog('info', `✅ กดปุ่ม [ค้นหา] หน้า ${pageName} สำเร็จ กำลังรอผลลัพธ์จาก สปสช...`);

    // 5. Wait for the table rows to populate
    await pageInstance.waitForTimeout(2000);
    const loaded = await pageInstance.waitForFunction(() => {
      const isSpinning = document.querySelector('.ant-spin-spinning') !== null;
      const trs = document.querySelectorAll('table tbody tr');
      const hasDataRows = trs.length > 0 && !trs[0]?.textContent?.includes('ไม่มีข้อมูล');
      const hasPagination = document.querySelector('nz-pagination, ul.ant-pagination, ul.pagination, .ant-pagination-item') !== null;
      return !isSpinning && (hasPagination || hasDataRows);
    }, { timeout: 20000 }).catch(() => false);

    await pageInstance.waitForTimeout(1000);
    return Boolean(loaded);
  } catch (err: any) {
    addLog('warning', `เกิดข้อผิดพลาดในการกดค้นหา: ${err.message}`);
    return false;
  }
};

export const startEclaimBackgroundSync = async (options: {
  maxPages?: number;
  downloadLimit?: number;
  importedBy?: string;
}): Promise<{ success: boolean; message: string; jobId?: string }> => {
  if (workerState.running) {
    return { success: false, message: 'มีงานดาวน์โหลดพื้นหลังกำลังทำงานอยู่แล้ว' };
  }

  const session = getEclaimBrowserSession();
  if (!session || !session.ready) {
    return { success: false, message: 'Browser ยังไม่พร้อม กรุณาสแกน QR ThaID เข้าสู่ระบบก่อน' };
  }

  if (isEclaimPageBusy()) {
    return { success: false, message: 'ปุ่ม All-in-One กำลังใช้ e-Claim อยู่ กรุณารอให้เสร็จหรือกดหยุดก่อน' };
  }

  const jobId = `sync_${Date.now()}`;
  stopRequested = false;

  const maxPagesLimit = resolveEclaimWorkerMaxPages(options.maxPages);

  workerState = {
    jobId,
    running: true,
    phase: 'starting',
    message: 'กำลังเริ่มต้นเชื่อมต่อหน้าเว็บ e-Claim...',
    portal: 'new_client',
    currentPage: 1,
    totalPages: 1,
    totalFound: 0,
    downloadedCount: 0,
    importedCount: 0,
    skippedCount: 0,
    errorCount: 0,
    currentFilename: null,
    startTime: new Date().toLocaleTimeString('th-TH', { hour12: false }),
    endTime: null,
    logs: [],
  };

  addLog('info', `🚀 เริ่มงานซิงค์ข้อมูล e-Claim ในพื้นหลัง (เป้าหมายสูงสุด ${maxPagesLimit} หน้า)`);

  // Run in background asynchronously without blocking the response
  void (async () => {
    const incompleteReasons: string[] = [];
    let repRowsSeen = 0;
    let repRowsRecognized = 0;
    let oldestRepDate = '';
    try {
      const page = session.page;
      const downloadArchiveDir = path.join(process.cwd(), 'downloads', 'nhso-repstm');
      if (!fs.existsSync(downloadArchiveDir)) {
        fs.mkdirSync(downloadArchiveDir, { recursive: true });
      }

      // Preload imported files cache for instant duplicate checks
      await loadImportedFilesCache();

      // ─────────────────────────────────────────────────────────────
      // PART 1: REP - รับชุดข้อมูลผลการตรวจสอบ (REP) จากเว็บใหม่ (/Client/service/download-validated)
      // ─────────────────────────────────────────────────────────────
      workerState.phase = 'navigating';
      workerState.message = 'กำลังเปิดหน้ารับชุดข้อมูลผลการตรวจสอบ (REP)...';
      addLog('info', 'กำลังเปิด https://eclaim.nhso.go.th/Client/service/download-validated');

      await page.goto('https://eclaim.nhso.go.th/Client/service/download-validated', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      }).catch((e) => {
        addLog('warning', `เข้า URL ตรงไม่สำเร็จ: ${e.message} กำลังลองใหม่...`);
      });

      await page.waitForTimeout(2000);

      // Trigger [ค้นหา] button so the table populates!
      addLog('info', '🔍 กำลังกดปุ่ม [ค้นหา] เพื่อดึงตารางผลตรวจ REP ทั้งหมด...');
      await assertEclaimLoggedIn(page);
      await triggerSearchOnPage(page, 'REP');

      // Scrape total pages robustly from text & pagination buttons
      const paginationInfo = await page.evaluate(() => {
        const bodyText = document.body?.innerText || '';
        const match = bodyText.match(/([\d,]+)\s*(?:-|ถึง)\s*([\d,]+)\s*จาก(?:ทั้งหมด)?\s*([\d,]+)\s*รายการ/);
        let totalItems = 0;
        let pageItems = 20;
        let totalPages = 1;

        if (match) {
          const from = parseInt(match[1].replace(/,/g, ''), 10) || 1;
          const to = parseInt(match[2].replace(/,/g, ''), 10) || 20;
          totalItems = parseInt(match[3].replace(/,/g, ''), 10) || 0;
          pageItems = Math.max(1, to - from + 1);
          totalPages = Math.ceil(totalItems / pageItems);
        }

        // Also inspect numeric pagination buttons directly (e.g. [1, 2, 3 ... 577])
        const btnNumbers = Array.from(document.querySelectorAll(
          'nz-pagination li, .ant-pagination-item, ul.pagination li, [class*="pagination"] li, [class*="pagination"] button, [class*="pagination"] a'
        )).map((el) => parseInt((el.textContent || '').trim(), 10)).filter((n) => !isNaN(n) && n > 0);

        if (btnNumbers.length > 0) {
          const maxBtn = Math.max(...btnNumbers);
          if (maxBtn > totalPages) totalPages = maxBtn;
        }

        return { totalItems: totalItems || totalPages * pageItems, totalPages, pageItems };
      }).catch(() => ({ totalItems: 0, totalPages: 1, pageItems: 20 }));

      workerState.totalPages = Math.min(paginationInfo.totalPages || 1, maxPagesLimit);
      addLog('info', `พบผลตรวจทั้งหมด ${paginationInfo.totalItems.toLocaleString()} รายการ (${paginationInfo.totalPages} หน้า) — ระบบจะตรวจสอบ ${workerState.totalPages} หน้า`);

      for (let p = 1; p <= workerState.totalPages; p++) {
        if (stopRequested) break;
        workerState.currentPage = p;
        workerState.phase = 'scraping';
        workerState.message = `กำลังตรวจสอบผลตรวจหน้าที่ ${p} / ${workerState.totalPages}...`;
        addLog('info', `📄 กำลังตรวจหน้าที่ ${p}...`);

        // Wait for table rows to appear
        await page.waitForSelector('table tbody tr', { timeout: 10000 }).catch(() => undefined);
        await page.waitForTimeout(1000);
        await assertEclaimLoggedIn(page);

        // Scrape metadata of all rows on this page
        const rowsMeta = await page.evaluate(() => {
          const tableRows = Array.from(document.querySelectorAll('table tbody tr'));
          return tableRows.map((tr, index) => {
            const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim());
            const text = cells.join(' ');
            if (cells.length <= 1 || text.includes('ไม่มีข้อมูล')) {
              return {
                index,
                isEmpty: true,
                isProcessed: false,
                isPending: false,
                repNo: '',
                sender: '',
                sendDate: '',
                status: '',
                rawFileName: '',
                hasDownloadBtn: false,
              };
            }

            const repNo = cells[0] || '';
            const sender = cells[2] || '';
            const sendDate = cells[3] || '';
            const rawFileName = cells[9] || '';
            const statusCol = cells[10] || ''; // Column 11: สถานะ

            const isPending = statusCol.includes('รอประมวลผล') || text.includes('รอประมวลผล');
            const isProcessed = statusCol.includes('ประมวลผลแล้ว') || (text.includes('ประมวลผลแล้ว') && !isPending);

            // Find all download elements in row
            const allElements = Array.from(tr.querySelectorAll<HTMLElement>('a, button, span, [role="button"]'));
            const dlElements = allElements.filter((el) => {
              const txt = (el.textContent || '').trim().toLowerCase();
              const title = (el.getAttribute('title') || '').toLowerCase();
              return txt === 'download' || txt === 'ดาวน์โหลด' || txt.includes('download') || txt.includes('excel') || title.includes('excel');
            });

            // The last download element is EXCEL or Column 14 / last cell
            const hasDownloadBtn = dlElements.length > 0
              || Boolean(tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button, td:nth-child(14) a'));

            return {
              index,
              isEmpty: false,
              isProcessed,
              isPending,
              repNo,
              sender,
              sendDate,
              status: statusCol || (isPending ? 'รอประมวลผล' : (isProcessed ? 'ประมวลผลแล้ว' : '-')),
              rawFileName,
              hasDownloadBtn,
            };
          });
        }).catch(() => []);

        const validRows = rowsMeta.filter((r) => !r.isEmpty);
        const datedRows = validRows.filter((r) => r.sendDate);
        repRowsSeen += datedRows.length;
        oldestRepDate = datedRows[datedRows.length - 1]?.sendDate || oldestRepDate;
        const readyRows = validRows.filter((r) => (
          r.isProcessed
          && r.hasDownloadBtn
          && !r.isPending
          && !isIncompleteEclaimRowStatus([r.status])
        ));
        const pendingCount = validRows.filter((r) => r.isPending || isIncompleteEclaimRowStatus([r.status])).length;

        const firstRow = validRows[0];
        const firstRowDesc = firstRow
          ? `[Rep #${firstRow.repNo}] วันที่ ${firstRow.sendDate} สถานะ: "${firstRow.status}"`
          : 'ไม่มีข้อมูล';

        repRowsRecognized += readyRows.length + pendingCount;

        if (readyRows.length > 0) {
          addLog('info', `หน้า ${p}: พบพร้อมดาวน์โหลด ${readyRows.length} รายการ (แถวแรก: ${firstRowDesc})`);
        } else if (pendingCount > 0) {
          addLog('info', `หน้า ${p}: พบ ${validRows.length} รายการ (เป็น 'รอประมวลผล' ${pendingCount} รายการ — สปสช. ยังไม่ออกผลตรวจ, แถวแรก: ${firstRowDesc})`);
        } else {
          addLog('info', `หน้า ${p}: ${firstRowDesc} (ไม่พบรายการที่พร้อมดาวน์โหลด)`);
        }

        // Pre-filter ready rows: quickly skip already imported files in memory
        const unimportedRows: typeof readyRows = [];
        for (const rowMeta of readyRows) {
          const baseFilename = rowMeta.rawFileName || `REP_${rowMeta.repNo}.xls`;
          const expectedExcelName = baseFilename.replace(/\.ecd$/i, '.xls');
          if (await isFileAlreadyImported(expectedExcelName, 'REP')) {
            workerState.skippedCount += 1;
          } else {
            unimportedRows.push(rowMeta);
          }
        }

        if (readyRows.length > 0 && unimportedRows.length === 0) {
          addLog('info', `⏭️ หน้า ${p}: ทั้ง ${readyRows.length} รายการมีในระบบแล้ว (ข้ามหน้าทันที)`);
        } else if (unimportedRows.length > 0) {
          const skippedCount = readyRows.length - unimportedRows.length;
          if (skippedCount > 0) {
            addLog('info', `หน้า ${p}: มีในระบบแล้ว ${skippedCount} รายการ (ข้าม) — กำลังดาวน์โหลด ${unimportedRows.length} ไฟล์ใหม่...`);
          }
        }

        if (p === workerState.totalPages && paginationInfo.totalPages > p && unimportedRows.length > 0) {
          const reason = `ตรวจครบ ${p} หน้าแล้ว แต่หน้าสุดท้ายยังมีไฟล์ใหม่ ควรเลือกจำนวนหน้าเพิ่ม`;
          incompleteReasons.push(reason);
          addLog('warning', `⚠️ ${reason}`);
        }

        for (const rowMeta of unimportedRows) {
          if (stopRequested) break;

          const baseFilename = rowMeta.rawFileName || `REP_${rowMeta.repNo}.xls`;
          const expectedExcelName = baseFilename.replace(/\.ecd$/i, '.xls');
          workerState.currentFilename = expectedExcelName;
          workerState.totalFound += 1;

          // Trigger download in Playwright
          workerState.phase = 'downloading';
          workerState.message = `กำลังดาวน์โหลด ${expectedExcelName}...`;
          addLog('info', `⬇️ กำลังดาวน์โหลด: ${expectedExcelName} (${rowMeta.sendDate})`);

          try {
            const [download] = await Promise.all([
              page.waitForEvent('download', { timeout: 30000 }),
              page.evaluate((idx) => {
                const tr = document.querySelectorAll('table tbody tr')[idx];
                if (!tr) return;
                const allElements = Array.from(tr.querySelectorAll<HTMLElement>('a, button, span, [role="button"]'));
                const dlElements = allElements.filter((el) => {
                  const txt = (el.textContent || '').trim().toLowerCase();
                  const title = (el.getAttribute('title') || '').toLowerCase();
                  return txt === 'download' || txt === 'ดาวน์โหลด' || txt.includes('download') || txt.includes('excel') || title.includes('excel');
                });
                const btn = dlElements[dlElements.length - 1]
                  || tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button, td:nth-child(14) a') as HTMLElement | null;
                btn?.click();
              }, rowMeta.index),
            ]);

            const downloadedPath = await download.path();
            if (!downloadedPath || !fs.existsSync(downloadedPath)) {
              throw new Error('ไม่พบไฟล์ที่ดาวน์โหลด');
            }

            const fileBuffer = fs.readFileSync(downloadedPath);
            const actualName = download.suggestedFilename() || expectedExcelName;
            const validation = validateDownloadedRepstmBuffer(fileBuffer, actualName);
            if (!validation.valid) {
              workerState.errorCount += 1;
              addLog('warning', `⚠️ ข้ามไฟล์ไม่สมบูรณ์ ${actualName}: ${validation.reason || 'รูปแบบไม่ถูกต้อง'}`);
              continue;
            }
            if (await isFileAlreadyImported(actualName, 'REP')) {
              registerImportedFileInCache(expectedExcelName, 'REP');
              workerState.skippedCount += 1;
              addLog('info', `⏭️ ข้าม ${actualName} (มีในระบบแล้ว)`);
              continue;
            }
            const targetSavePath = path.join(downloadArchiveDir, actualName);
            fs.copyFileSync(downloadedPath, targetSavePath);

            workerState.downloadedCount += 1;
            addLog('success', `📥 ดาวน์โหลดสำเร็จ: ${actualName} (${(fileBuffer.length / 1024).toFixed(1)} KB)`);

            // Parse and Import into database
            workerState.phase = 'importing';
            workerState.message = `กำลังนำเข้า ${actualName} ลงฐานข้อมูล...`;

            const { sheetName, rows: parsedRows } = parseWorkerExcelSheet(fileBuffer, 'REP');

            if (parsedRows.length > 0) {
              const importRes = await importRepstmRows({
                dataType: 'REP',
                sourceFilename: actualName,
                fileSize: fileBuffer.length,
                sheetName,
                isSubfile: false,
                importedBy: options.importedBy || 'eclaim_background_sync',
                notes: `Auto-Sync from e-Claim Client (Rep #${rowMeta.repNo})`,
                rows: parsedRows,
                forceReimport: false,
              });

              if (importRes.success) {
                if (importRes.duplicate) {
                  workerState.skippedCount += 1;
                  registerImportedFileInCache(actualName, 'REP');
                  registerImportedFileInCache(expectedExcelName, 'REP');
                  addLog('info', `⏭️ ข้ามซ้ำ: ${actualName} (${importRes.message || 'มีในระบบแล้ว'})`);
                } else {
                  workerState.importedCount += 1;
                  registerImportedFileInCache(actualName, 'REP');
                  registerImportedFileInCache(expectedExcelName, 'REP');
                  addLog('success', `✅ นำเข้าสำเร็จ: ${actualName} (+${parsedRows.length} รายการ)`);
                }
              } else {
                addFileError(`นำเข้า ${actualName} ไม่สำเร็จ: ${describeImportFailure(importRes)}`);
              }
            } else {
              addFileError(`อ่านข้อมูลในไฟล์ ${actualName} ไม่ได้ (ไม่พบแถวข้อมูล)`);
            }
          } catch (dlErr: any) {
            addFileError(`เกิดข้อผิดพลาดกับ ${expectedExcelName}: ${dlErr.message}`);
            await assertEclaimLoggedIn(page);
          }

          await page.waitForTimeout(600);
        }

        // Navigate to next page if more pages remain
        if (p < workerState.totalPages && !stopRequested) {
          const currentFirstRepNo = validRows[0]?.repNo || '';
          const targetPage = p + 1;

          let clickedNext = false;

          // Attempt 1: Click the specific numeric page button (e.g. [2], [3]) via Playwright locator
          try {
            const pageItem = page.locator(
              `li.ant-pagination-item-${targetPage}, li.ant-pagination-item[title="${targetPage}"], .ant-pagination-item:has-text("${targetPage}")`
            ).first();
            if (await pageItem.isVisible({ timeout: 1200 }).catch(() => false)) {
              await pageItem.click();
              clickedNext = true;
            }
          } catch { /* try next button */ }

          // Attempt 2: Click the Next Page button via Playwright locator
          if (!clickedNext) {
            try {
              const nextBtn = page.locator(
                '.ant-pagination-next:not(.ant-pagination-disabled), li[title="Next Page"]:not(.ant-pagination-disabled), li[title="ถัดไป"]:not(.ant-pagination-disabled)'
              ).first();
              if (await nextBtn.isVisible({ timeout: 1200 }).catch(() => false)) {
                await nextBtn.click();
                clickedNext = true;
              }
            } catch { /* try evaluate */ }
          }

          // Attempt 3: JavaScript evaluate
          if (!clickedNext) {
            clickedNext = await page.evaluate((tgt) => {
              const items = Array.from(document.querySelectorAll<HTMLElement>('.ant-pagination-item'));
              const match = items.find((it) => (it.textContent || '').trim() === String(tgt));
              if (match) {
                match.click();
                return true;
              }
              const antNext = document.querySelector<HTMLElement>('.ant-pagination-next:not(.ant-pagination-disabled)');
              if (antNext) {
                const btn = (antNext.querySelector('button, a') as HTMLElement) || antNext;
                btn.click();
                return true;
              }
              return false;
            }, targetPage).catch(() => false);
          }

          if (clickedNext) {
            // Wait for the table row to actually change
            if (currentFirstRepNo) {
              const rowChanged = await page.waitForFunction((oldRep) => {
                const firstTr = document.querySelector('table tbody tr');
                const firstTd = firstTr?.querySelector('td')?.textContent?.trim() || '';
                return firstTd !== '' && firstTd !== oldRep;
              }, currentFirstRepNo, { timeout: 20000 }).catch(() => false);

              if (!rowChanged) {
                incompleteReasons.push(`REP หน้า ${targetPage} เปลี่ยนหน้าไม่ทัน`);
                addLog('warning', `⚠️ ตารางอาจยังไม่สลับไปหน้า ${targetPage} (รายการแถวแรกยังเป็น [Rep #${currentFirstRepNo}])`);
              }
            } else {
              await page.waitForTimeout(2000);
            }
          } else {
            incompleteReasons.push(`ไปต่อ REP หน้า ${targetPage} ไม่ได้`);
            addLog('warning', `⚠️ หยุดที่ REP หน้า ${p} (ไม่พบปุ่มไปหน้า ${targetPage})`);
            break;
          }
        }
      }

      // ─────────────────────────────────────────────────────────────
      // PART 2: Statement (STM) - รับชุดข้อมูลสรุปผลการเบิกจ่ายรายเดือน (/Client/service/download-statement)
      // ─────────────────────────────────────────────────────────────
      if (!stopRequested) {
        workerState.phase = 'navigating';
        workerState.message = 'กำลังเปิดหน้ารับชุดข้อมูลสรุปผลการเบิกจ่าย (Statement)...';
        addLog('info', 'กำลังเปิด https://eclaim.nhso.go.th/Client/service/download-statement');

        await page.goto('https://eclaim.nhso.go.th/Client/service/download-statement', {
          waitUntil: 'domcontentloaded',
          timeout: 45000,
        }).catch((e) => {
          incompleteReasons.push('เปิดหน้า Statement ไม่ได้');
          addLog('warning', `เข้าหน้า Statement ไม่สำเร็จ: ${e.message}`);
        });

        await page.waitForTimeout(2000);
        await assertEclaimLoggedIn(page);

        // Trigger [ค้นหา] on Statement page!
        addLog('info', '🔍 กำลังกดปุ่ม [ค้นหา] เพื่อดึงตาราง Statement ทั้งหมด...');
        await triggerSearchOnPage(page, 'Statement');

        // Scrape pagination for Statement
        const stmPagination = await page.evaluate(() => {
          const bodyText = document.body?.innerText || '';
          const match = bodyText.match(/([\d,]+)\s*(?:-|ถึง)\s*([\d,]+)\s*จาก(?:ทั้งหมด)?\s*([\d,]+)\s*รายการ/);
          let totalItems = 0;
          let totalPages = 1;

          if (match) {
            const from = parseInt(match[1].replace(/,/g, ''), 10) || 1;
            const to = parseInt(match[2].replace(/,/g, ''), 10) || 20;
            totalItems = parseInt(match[3].replace(/,/g, ''), 10) || 0;
            totalPages = Math.ceil(totalItems / Math.max(1, to - from + 1));
          }

          const btnNumbers = Array.from(document.querySelectorAll(
            'nz-pagination li, .ant-pagination-item, ul.pagination li, [class*="pagination"] li, [class*="pagination"] button, [class*="pagination"] a'
          )).map((el) => parseInt((el.textContent || '').trim(), 10)).filter((n) => !isNaN(n) && n > 0);

          if (btnNumbers.length > 0) {
            const maxBtn = Math.max(...btnNumbers);
            if (maxBtn > totalPages) totalPages = maxBtn;
          }

          return { totalItems: totalItems || totalPages * 20, totalPages };
        }).catch(() => ({ totalItems: 0, totalPages: 1 }));

        const stmTotalPages = Math.min(stmPagination.totalPages || 1, maxPagesLimit);
        addLog('info', `หน้า Statement: พบข้อมูลทั้งหมด ${stmPagination.totalItems.toLocaleString()} รายการ (${stmPagination.totalPages} หน้า) — ตรวจสอบ ${stmTotalPages} หน้า`);

        for (let sp = 1; sp <= stmTotalPages; sp++) {
          if (stopRequested) break;
          addLog('info', `📊 ตรวจ Statement หน้าที่ ${sp} / ${stmTotalPages}...`);

          await page.waitForSelector('table tbody tr', { timeout: 8000 }).catch(() => undefined);
          await page.waitForTimeout(800);
          await assertEclaimLoggedIn(page);

          const stmRowsMeta = await page.evaluate(() => {
            const trs = Array.from(document.querySelectorAll('table tbody tr'));
            return trs.map((tr, idx) => {
              const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim());
              const text = cells.join(' ');
              if (text.includes('ไม่มีข้อมูล') || cells.length <= 1) {
                return { idx, stmNo: '', stmDate: '', rawFileName: '', hasDl: false, isEmpty: true, summary: '' };
              }
              const stmNo = cells[0] || '';
              const stmDate = cells[1] || '';
              const rawFileName = cells.find((c) => /\.(xlsx?|zip|csv|ecd)/i.test(c)) || '';
              
              // Find any download element or button in row
              const allClickables = Array.from(tr.querySelectorAll<HTMLElement>('a, button, [role="button"], span'));
              const dlAnchor = allClickables.find((el) => {
                const t = (el.textContent || '').toLowerCase().trim();
                const title = (el.getAttribute('title') || '').toLowerCase();
                const aria = (el.getAttribute('aria-label') || '').toLowerCase();
                return t.includes('download') || t.includes('ดาวน์โหลด') || t.includes('excel') ||
                       title.includes('download') || title.includes('excel') ||
                       aria.includes('download') || el.classList.contains('ant-btn');
              }) || tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button, td:nth-last-child(2) a, td:nth-last-child(2) button');

              return {
                idx,
                stmNo,
                stmDate,
                rawFileName,
                hasDl: Boolean(dlAnchor),
                isEmpty: false,
                summary: cells.slice(0, 3).join(' | '),
              };
            });
          }).catch(() => []);

          const validStm = stmRowsMeta.filter((r) => !r.isEmpty);
          const downloadableStm = validStm.filter((r) => r.hasDl && !isIncompleteEclaimRowStatus(r.summary));
          const firstStm = validStm[0];

          addLog('info', `Statement หน้า ${sp}: พบ ${validStm.length} รายการ (แถวแรก: [${firstStm?.summary || '-'}]) — พร้อมดาวน์โหลด ${downloadableStm.length} รายการ`);

          // Pre-filter Statement rows: quickly skip already imported files in memory
          const unimportedStm: typeof downloadableStm = [];
          for (const sRow of downloadableStm) {
            const baseName = sRow.rawFileName || `STM_${sRow.stmNo || sp}_${sRow.idx}.xls`;
            const expectedName = baseName.replace(/\.ecd$/i, '.xls');
            if (await isFileAlreadyImported(expectedName, 'STM')) {
              workerState.skippedCount += 1;
            } else {
              unimportedStm.push(sRow);
            }
          }

          if (downloadableStm.length > 0 && unimportedStm.length === 0) {
            addLog('info', `⏭️ Statement หน้า ${sp}: ทั้ง ${downloadableStm.length} รายการมีในระบบแล้ว (ข้ามหน้าทันที)`);
          } else if (unimportedStm.length > 0) {
            const stmSkipped = downloadableStm.length - unimportedStm.length;
            if (stmSkipped > 0) {
              addLog('info', `Statement หน้า ${sp}: มีในระบบแล้ว ${stmSkipped} รายการ (ข้าม) — กำลังดาวน์โหลด ${unimportedStm.length} ไฟล์ใหม่...`);
            }
          }

          for (const sRow of unimportedStm) {
            if (stopRequested) break;
            const baseName = sRow.rawFileName || `STM_${sRow.stmNo || sp}_${sRow.idx}.xls`;
            const expectedName = baseName.replace(/\.ecd$/i, '.xls');

            try {
              addLog('info', `⬇️ กำลังดาวน์โหลด Statement: ${expectedName}`);
              const [download] = await Promise.all([
                page.waitForEvent('download', { timeout: 30000 }),
                page.evaluate((idx) => {
                  const tr = document.querySelectorAll('table tbody tr')[idx];
                  if (!tr) return;
                  const allClickables = Array.from(tr.querySelectorAll<HTMLElement>('a, button, [role="button"], span'));
                  const dlBtn = allClickables.find((el) => {
                    const t = (el.textContent || '').toLowerCase().trim();
                    const title = (el.getAttribute('title') || '').toLowerCase();
                    return t.includes('download') || t.includes('ดาวน์โหลด') || t.includes('excel') || title.includes('excel');
                  }) || tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button, td:nth-last-child(2) a, td:nth-last-child(2) button') as HTMLElement | null;
                  dlBtn?.click();
                }, sRow.idx),
              ]);

              const dlPath = await download.path();
              if (dlPath && fs.existsSync(dlPath)) {
                const fBuffer = fs.readFileSync(dlPath);
                const actualName = download.suggestedFilename() || expectedName;
                const stmValidation = validateDownloadedRepstmBuffer(fBuffer, actualName);
                if (!stmValidation.valid) {
                  workerState.errorCount += 1;
                  addLog('warning', `⚠️ ข้าม Statement ไม่สมบูรณ์ ${actualName}: ${stmValidation.reason || 'รูปแบบไม่ถูกต้อง'}`);
                  continue;
                }
                if (await isFileAlreadyImported(actualName, 'STM')) {
                  registerImportedFileInCache(expectedName, 'STM');
                  workerState.skippedCount += 1;
                  addLog('info', `⏭️ ข้าม Statement ${actualName} (มีในระบบแล้ว)`);
                  continue;
                }
                const savePath = path.join(downloadArchiveDir, actualName);
                fs.copyFileSync(dlPath, savePath);

                workerState.downloadedCount += 1;
                addLog('success', `📥 ดาวน์โหลด Statement สำเร็จ: ${actualName}`);

                // Import
                const { sheetName: sName, rows: parsed } = parseWorkerExcelSheet(fBuffer, 'STM');

                if (parsed.length > 0) {
                  const importRes = await importRepstmRows({
                    dataType: 'STM',
                    sourceFilename: actualName,
                    fileSize: fBuffer.length,
                    sheetName: sName,
                    isSubfile: false,
                    importedBy: options.importedBy || 'eclaim_background_sync',
                    notes: `Auto-Sync from e-Claim Client Statement (#${sRow.stmNo})`,
                    rows: parsed,
                    forceReimport: false,
                  });

                  if (importRes.success) {
                    if (importRes.duplicate) {
                      workerState.skippedCount += 1;
                      registerImportedFileInCache(actualName, 'STM');
                      registerImportedFileInCache(expectedName, 'STM');
                      addLog('info', `⏭️ ข้าม STM ซ้ำ: ${actualName}`);
                    } else {
                      workerState.importedCount += 1;
                      registerImportedFileInCache(actualName, 'STM');
                      registerImportedFileInCache(expectedName, 'STM');
                      addLog('success', `✅ นำเข้า STM สำเร็จ: ${actualName} (+${parsed.length} รายการ)`);
                    }
                  } else {
                    addFileError(`นำเข้า STM ${actualName} ไม่สำเร็จ: ${describeImportFailure(importRes)}`);
                  }
                } else {
                  addFileError(`อ่านข้อมูลในไฟล์ ${actualName} ไม่ได้ (ไม่พบแถวข้อมูล)`);
                }
              } else {
                addFileError(`ไม่พบไฟล์ที่ดาวน์โหลด ${expectedName}`);
              }
            } catch (err: any) {
              addFileError(`ดาวน์โหลด Statement ${expectedName} ไม่สำเร็จ: ${err.message}`);
              await assertEclaimLoggedIn(page);
            }
          }

          // Next page on Statement
          if (sp < stmTotalPages && !stopRequested) {
            const currentFirstStmNo = validStm[0]?.stmNo || '';
            const targetStmPage = sp + 1;

            let stmNavigated = false;
            try {
              const pageItem = page.locator(
                `li.ant-pagination-item-${targetStmPage}, li.ant-pagination-item[title="${targetStmPage}"], .ant-pagination-item:has-text("${targetStmPage}")`
              ).first();
              if (await pageItem.isVisible({ timeout: 1200 }).catch(() => false)) {
                await pageItem.click();
                stmNavigated = true;
              }
            } catch { /* try next */ }

            if (!stmNavigated) {
              try {
                const nextBtn = page.locator('.ant-pagination-next:not(.ant-pagination-disabled)').first();
                if (await nextBtn.isVisible({ timeout: 1200 }).catch(() => false)) {
                  await nextBtn.click();
                  stmNavigated = true;
                }
              } catch { /* try evaluate */ }
            }

            if (!stmNavigated) {
              stmNavigated = await page.evaluate((tgt) => {
                const items = Array.from(document.querySelectorAll<HTMLElement>('.ant-pagination-item'));
                const match = items.find((it) => (it.textContent || '').trim() === String(tgt));
                if (match) {
                  match.click();
                  return true;
                }
                const antNext = document.querySelector<HTMLElement>('.ant-pagination-next:not(.ant-pagination-disabled)');
                if (antNext) {
                  const btn = (antNext.querySelector('button, a') as HTMLElement) || antNext;
                  btn.click();
                  return true;
                }
                return false;
              }, targetStmPage).catch(() => false);
            }

            if (stmNavigated) {
              if (currentFirstStmNo) {
                await page.waitForFunction((oldStm) => {
                  const firstTd = document.querySelector('table tbody tr td')?.textContent?.trim() || '';
                  return firstTd !== '' && firstTd !== oldStm;
                }, currentFirstStmNo, { timeout: 8000 }).catch(() => undefined);
              } else {
                await page.waitForTimeout(2000);
              }
            } else {
              break;
            }
          }
        }
      }

      // ─────────────────────────────────────────────────────────────
      // PART 3: OFC / LGO Statement จากเว็บระบบเดิม (StatementReportWebAction.do & FinanceReportMainWebAction.do?maininscl=lgo)
      // ─────────────────────────────────────────────────────────────
      if (!stopRequested) {
        const legacyStmSources = [
          {
            label: 'UCS (statementUCSAction)',
            url: 'https://eclaim.nhso.go.th/webComponent/ucs/statementUCSAction.do?dynamicMenuFunctionUnitId=1578',
          },
          {
            label: 'OFC/NCH (StatementReportWebAction)',
            url: 'https://eclaim.nhso.go.th/webComponent/nch/StatementReportWebAction.do?dynamicMenuFunctionUnitId=995',
          },
          {
            label: 'UCS (FinanceReport)',
            url: 'https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=ucs',
          },
          {
            label: 'OFC (FinanceReport)',
            url: 'https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=ofc',
          },
          {
            label: 'LGO (FinanceReport)',
            url: 'https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=lgo',
          },
          {
            label: 'BKK (FinanceReport)',
            url: 'https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=bkk',
          },
          {
            label: 'SSS (FinanceReport)',
            url: 'https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=sss',
          },
        ];

        for (const legacySource of legacyStmSources) {
          if (stopRequested) break;
          addLog('info', `กำลังตรวจสอบ STM สิทธิ ${legacySource.label}...`);
          try {
            const opened = await openEclaimPageWithLogin(session, legacySource.url, { timeout: 30000, settleMs: 1200 });
            if (opened === 'expired') {
              throw new EclaimSessionExpiredError('เซสชัน e-Claim หลุดระหว่างตรวจ Statement ข้อมูลยังไม่ครบ กรุณาสแกน ThaID ใหม่แล้วซิงค์อีกครั้ง');
            }
            if (opened === 'page_blocked') {
              incompleteReasons.push(`เปิดหน้า ${legacySource.label} ไม่ได้`);
              addLog('warning', `⚠️ เปิดหน้า ${legacySource.label} ไม่ได้ เว็บแจ้งว่าไม่มีสิทธิ์`);
              continue;
            }

            const legacyTitle = await page.title().catch(() => '');
            const isLegacyErr = legacyTitle.toLowerCase().includes('error')
              || await page.evaluate(() => (document.body?.textContent || '').includes('has no explicit mapping for /error')).catch(() => false);
            if (isLegacyErr) {
              addLog('info', `⏭️ ข้าม ${legacySource.label} (หน้าไม่พร้อมใช้งานบน e-Claim)`);
              continue;
            }

            const hasInitialRows = await page.evaluate(() => document.querySelectorAll('table tbody tr').length > 0).catch(() => false);
            if (!hasInitialRows) {
              const submitBtn = await page.$('input[type="submit"], button[type="submit"], button:text-matches("แสดง|ค้นหา|Search", "i")').catch(() => null);
              if (submitBtn) {
                await submitBtn.click().catch(() => null);
                await page.waitForTimeout(1500);
              }
            }

            if (legacySource.url.includes('FinanceReportMainWebAction')) {
              const showAllClicked = await page.evaluate(() => {
                const candidates = Array.from(document.querySelectorAll<HTMLElement>('a, button, input[type="button"], span[onclick]'));
                const btn = candidates.find((el) => {
                  const text = (el.textContent || el.getAttribute('value') || '').replace(/\s+/g, ' ').trim();
                  return text.includes('แสดงทั้งหมด');
                });
                if (btn) {
                  btn.click();
                  return true;
                }
                return false;
              }).catch(() => false);
              if (showAllClicked) {
                await page.waitForTimeout(1200);
              }
            }

            const legacyRows = await page.evaluate(() => {
              const headerRow = document.querySelector('table thead tr:last-child, table tr');
              const headers = headerRow
                ? Array.from(headerRow.querySelectorAll('th, td')).map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                : [];
              const trs = Array.from(document.querySelectorAll('table tbody tr'));
              return trs.map((tr, idx) => {
                const tds = Array.from(tr.querySelectorAll('td'));
                const cells = tds.map((td) => (td.textContent || '').trim());
                const text = cells.join(' ');
                const rawFileName = cells.find((c) => /\.(xlsx?|zip|csv|ecd)/i.test(c) || /^\d{5}_(?:OP|IP)\d{6}_\d+/i.test(c)) || '';
                const allClickables = Array.from(tr.querySelectorAll<HTMLElement>('a, button, [role="button"]'));
                const nonPdfClickables = allClickables.filter((el) => {
                  const td = el.closest('td');
                  const colIdx = td ? tds.indexOf(td) : -1;
                  const colHeader = colIdx >= 0 ? (headers[colIdx] || '') : '';
                  const linkText = `${el.textContent || ''} ${el.getAttribute('title') || ''} ${colHeader}`;
                  const isExplicitExcel = /download\s*excel|excel\s*file|ดาวน์โหลด\s*excel/i.test(linkText);
                  const combined = `${colHeader} ${el.getAttribute('href') || ''} ${el.getAttribute('onclick') || ''} ${el.textContent || ''} ${el.getAttribute('title') || ''}`;
                  const isPdf = /7119|7106|หนังสือแจ้งการโอน|คำขอเบิก|ใบสรุป|ใบสำคัญรับเงิน|printpdf|reportpdf|\.pdf|\bpdf\b/i.test(combined);
                  const isRawEcd = !isExplicitExcel && /\.ecd(?:$|[?#'"\s])/i.test(combined);
                  return !isPdf && !isRawEcd;
                });
                const pool = nonPdfClickables;
                const excelBtn = pool.find((el) => {
                  const href = el.getAttribute('href') || '';
                  const onclick = el.getAttribute('onclick') || '';
                  const t = (el.textContent || '').toLowerCase().trim();
                  const title = (el.getAttribute('title') || '').toLowerCase();
                  return (href && href !== '#') || onclick.length > 0 || t.includes('download') || t.includes('excel') || t.includes('ดาวน์โหลด') || title.includes('excel');
                }) || pool[0] || null;
                return {
                  idx,
                  text,
                  rawFileName,
                  hasExcel: Boolean(excelBtn),
                  onclick: excelBtn?.getAttribute('onclick') || '',
                };
              });
            }).catch(() => []);

            const readyRows = legacyRows.filter((r) => (
              r.hasExcel
              && !isIncompleteEclaimRowStatus(r.text)
              && (/\b\d{5}_(?:OP|IP)/i.test(r.text) || r.rawFileName !== '' || /\.(xlsx?|zip|ecd)/i.test(r.onclick))
            ));
            if (readyRows.length === 0) {
              addLog('info', `ไม่พบรายการ STM ที่พร้อมดาวน์โหลดใน ${legacySource.label}`);
              continue;
            }

            addLog('info', `พบ Statement ${legacySource.label} ${readyRows.length} รายการ — กำลังตรวจไฟล์ใหม่...`);

            const isFinanceReportSource = legacySource.url.includes('FinanceReportMainWebAction');
            let importedHere = 0;
            for (const rowMeta of readyRows) {
              if (stopRequested) break;
              const baseName = rowMeta.rawFileName || `STM_LEGACY_${legacySource.label.startsWith('LGO') ? 'LGO' : 'OFC'}_${rowMeta.idx}.xls`;
              const expectedName = baseName.replace(/\.ecd$/i, '.xls');

              if (rowMeta.rawFileName && await isFileAlreadyImported(expectedName, 'STM')) {
                workerState.skippedCount += 1;
                continue;
              }

              try {
                const [download] = await Promise.all([
                  page.waitForEvent('download', { timeout: 30000 }),
                  page.evaluate((idx) => {
                    const tr = document.querySelectorAll('table tbody tr')[idx];
                    if (!tr) return;
                    const tds = Array.from(tr.querySelectorAll('td'));
                    const table = tr.closest('table');
                    const headerRow = table?.querySelector('thead tr:last-child, tr');
                    const headers = headerRow
                      ? Array.from(headerRow.querySelectorAll('th, td')).map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                      : [];
                    const allClickables = Array.from(tr.querySelectorAll<HTMLElement>('a, button, [role="button"]'));
                    const nonPdfClickables = allClickables.filter((el) => {
                      const td = el.closest('td');
                      const colIdx = td ? tds.indexOf(td) : -1;
                      const colHeader = colIdx >= 0 ? (headers[colIdx] || '') : '';
                      const linkText = `${el.textContent || ''} ${el.getAttribute('title') || ''} ${colHeader}`;
                      const isExplicitExcel = /download\s*excel|excel\s*file|ดาวน์โหลด\s*excel/i.test(linkText);
                      const combined = `${colHeader} ${el.getAttribute('href') || ''} ${el.getAttribute('onclick') || ''} ${el.textContent || ''} ${el.getAttribute('title') || ''}`;
                      const isPdf = /7119|7106|หนังสือแจ้งการโอน|คำขอเบิก|ใบสรุป|ใบสำคัญรับเงิน|printpdf|reportpdf|\.pdf|\bpdf\b/i.test(combined);
                      const isRawEcd = !isExplicitExcel && /\.ecd(?:$|[?#'"\s])/i.test(combined);
                      return !isPdf && !isRawEcd;
                    });
                    const pool = nonPdfClickables.length > 0 ? nonPdfClickables : allClickables;
                    const dlBtn = pool.find((el) => {
                      const href = el.getAttribute('href') || '';
                      const onclick = el.getAttribute('onclick') || '';
                      const t = (el.textContent || '').toLowerCase().trim();
                      const title = (el.getAttribute('title') || '').toLowerCase();
                      return (href && href !== '#') || onclick.length > 0 || t.includes('download') || t.includes('excel') || t.includes('ดาวน์โหลด') || title.includes('excel');
                    }) || pool[0] as HTMLElement | undefined;
                    dlBtn?.click();
                  }, rowMeta.idx),
                ]);

                const dlPath = await download.path();
                if (dlPath && fs.existsSync(dlPath)) {
                  const fBuffer = fs.readFileSync(dlPath);
                  const actualName = (download.suggestedFilename() || expectedName).replace(/\.ecd$/i, '.xls');
                  const legacyValidation = validateDownloadedRepstmBuffer(fBuffer, actualName);
                  if (!legacyValidation.valid) {
                    workerState.errorCount += 1;
                    addLog('warning', `⚠️ ข้ามไฟล์ไม่สมบูรณ์ ${actualName}: ${legacyValidation.reason || 'รูปแบบไม่ถูกต้อง'}`);
                    continue;
                  }
                  const resolvedLegacyType = inferDetectedTypeFromFilename(actualName, 'STM');

                  if (await isFileAlreadyImported(actualName, resolvedLegacyType)) {
                    registerImportedFileInCache(expectedName, resolvedLegacyType);
                    workerState.skippedCount += 1;
                    continue;
                  }

                  const savePath = path.join(downloadArchiveDir, actualName);
                  fs.copyFileSync(dlPath, savePath);
                  workerState.downloadedCount += 1;
                  addLog('success', `📥 ดาวน์โหลด ${legacySource.label}: ${actualName}`);

                  if (/\.zip$/i.test(actualName)) {
                    const analysis = analyzeRepstmArchive(fBuffer, actualName);
                    const errorsBeforeZip = workerState.errorCount;
                    if (analysis.datasets.length === 0) {
                      addFileError(`ไม่พบข้อมูลที่นำเข้าได้ในไฟล์ ${actualName}`);
                    }
                    for (const ds of analysis.datasets) {
                      const importRes = await importRepstmRows({
                        dataType: isFinanceReportSource && resolvedLegacyType === 'STM' ? 'STM' : (ds.detectedType || resolvedLegacyType),
                        sourceFilename: ds.sheetName || actualName,
                        fileSize: fBuffer.length,
                        sheetName: ds.sheetName,
                        isSubfile: analysis.datasets.length > 1,
                        importedBy: options.importedBy || 'eclaim_background_sync',
                        notes: `Auto-Sync ${legacySource.label}`,
                        rows: ds.rows,
                        forceReimport: false,
                      });
                      if (importRes.success && !importRes.duplicate) {
                        workerState.importedCount += 1;
                        importedHere += 1;
                        registerImportedFileInCache(ds.sheetName || actualName, resolvedLegacyType);
                      } else if (importRes.duplicate) {
                        workerState.skippedCount += 1;
                        registerImportedFileInCache(ds.sheetName || actualName, resolvedLegacyType);
                      } else {
                        addFileError(`นำเข้า ${ds.sheetName || actualName} ไม่สำเร็จ: ${describeImportFailure(importRes)}`);
                      }
                    }
                    if (workerState.errorCount === errorsBeforeZip) {
                      registerImportedFileInCache(actualName, resolvedLegacyType);
                      addLog('success', `✅ นำเข้า ZIP ${resolvedLegacyType} สำเร็จ: ${actualName}`);
                    }
                  } else {
                    const { sheetName: sName, rows: parsed } = parseWorkerExcelSheet(fBuffer, resolvedLegacyType);
                    if (parsed.length > 0) {
                      const importRes = await importRepstmRows({
                        dataType: resolvedLegacyType,
                        sourceFilename: actualName,
                        fileSize: fBuffer.length,
                        sheetName: sName,
                        isSubfile: false,
                        importedBy: options.importedBy || 'eclaim_background_sync',
                        notes: `Auto-Sync ${legacySource.label}`,
                        rows: parsed,
                        forceReimport: false,
                      });
                      if (importRes.success && !importRes.duplicate) {
                        workerState.importedCount += 1;
                        importedHere += 1;
                        registerImportedFileInCache(actualName, resolvedLegacyType);
                        registerImportedFileInCache(expectedName, resolvedLegacyType);
                        addLog('success', `✅ นำเข้า ${resolvedLegacyType} สำเร็จ: ${actualName} (+${parsed.length} รายการ)`);
                      } else if (importRes.duplicate) {
                        workerState.skippedCount += 1;
                        registerImportedFileInCache(actualName, resolvedLegacyType);
                        registerImportedFileInCache(expectedName, resolvedLegacyType);
                      } else {
                        addFileError(`นำเข้า ${actualName} ไม่สำเร็จ: ${describeImportFailure(importRes)}`);
                      }
                    } else {
                      addFileError(`อ่านข้อมูลในไฟล์ ${actualName} ไม่ได้ (ไม่พบแถวข้อมูล)`);
                    }
                  }
                } else {
                  addFileError(`ไม่พบไฟล์ที่ดาวน์โหลด ${expectedName}`);
                }
              } catch (dlErr: any) {
                addFileError(`ดาวน์โหลด ${legacySource.label} แถวที่ ${rowMeta.idx + 1} ไม่สำเร็จ: ${dlErr.message}`);
                await assertEclaimLoggedIn(page);
              }
            }
            if (importedHere === 0) {
              addLog('info', `ℹ️ ${legacySource.label}: ไม่พบไฟล์ใหม่เพิ่มเติม`);
            }
          } catch (err: any) {
            if (err instanceof EclaimSessionExpiredError || page.isClosed()) throw err;
            incompleteReasons.push(`ตรวจ ${legacySource.label} ไม่สำเร็จ`);
            addLog('warning', `⚠️ ตรวจสอบ ${legacySource.label} ไม่สำเร็จ: ${err.message}`);
          }
        }
      }

      if (stopRequested) {
        workerState.phase = 'stopped';
        workerState.message = 'หยุดการทำงานตามคำสั่ง';
        addLog('warning', '🛑 การทำงานในพื้นหลังถูกหยุดแล้ว');
      } else {
        const outcome = summarizeEclaimWorkerOutcome({
          repRowsSeen,
          repRowsRecognized,
          oldestRepDate,
          incompleteReasons,
          importedCount: workerState.importedCount,
          skippedCount: workerState.skippedCount,
          errorCount: workerState.errorCount,
        });
        workerState.phase = outcome.phase;
        workerState.message = outcome.message;
        if (outcome.phase === 'completed') addLog('success', `🎉 ${outcome.message}`);
        else addLog(outcome.phase === 'error' ? 'error' : 'warning', `⚠️ ${outcome.message}`);
      }
    } catch (globalErr: any) {
      workerState.phase = 'error';
      workerState.message = `ขัดข้อง: ${globalErr.message}`;
      addLog('error', `💥 ข้อผิดพลาดร้ายแรง: ${globalErr.message}`);
      if (globalErr instanceof EclaimSessionExpiredError) {
        await markEclaimSessionExpired(session).catch(() => undefined);
      }
    } finally {
      workerState.running = false;
      workerState.currentFilename = null;
      workerState.endTime = new Date().toLocaleTimeString('th-TH', { hour12: false });
    }
  })();

  return { success: true, message: 'เริ่มงานซิงค์ข้อมูลในพื้นหลังเรียบร้อย', jobId };
};
