import { canAccessApiPage } from './apiPagePermissions.js';
import { getAuthenRightGroup, parseAuthenRightGroups, type AuthenRightGroup } from './nhsoAuthenHelpers.js';
import { clearHospitalProfileCache, parseTbReportSettings } from './hospitalNetwork.js';
import { hospitalProfileRouter, publicSiteRouter } from './routes/hospitalProfileRoutes.js';
import { RECEIVABLE_RIGHT_MAPPINGS, RECEIVABLE_MAPPING_SETTING_KEY, validateReceivableMappings, applyReceivableMappings, upgradeLegacySubAccountMappings } from './receivableMapping.js';
import { readHospitalIdentity, parseSiteWalkinSettings, parseVillageScope } from './siteProfile.js';
import { isLgoRight, isOfcLgoRight, isPpServiceRight, isWaitingOfcApprove } from '../src/utils/ofcApproveCode.js';
import { findThaiMedSameDayConflict, suggestCombinedThaiMedCode, THAI_MED_CATALOG } from '../src/utils/thaiTraditionalMedicineRules.js';
import { readStmZeroRows, readStmZeroSource, resolveRepSheetZeroItems, unresolveRepSheetZeroItems, autoSyncResolveRepSheetZero } from './repositories/stmZero.repository.js';
import { canPrepareZeroResend, ZERO_ACTION_LABELS } from '../src/utils/stmZeroAudit.js';
import { detectRepSheetZeroFix, applyRepSheetZeroFix, batchApplyRepSheetZeroFix } from './repSheetZeroAutoFix.js';
import { getHerbalPreSubmitIssue } from '../src/utils/herbalMedicationRules.js';
import {
  startNhsoAutoCloseScheduler,
  stopNhsoAutoCloseScheduler,
  getNhsoAutoCloseStatus,
  runNhsoAutoCloseCycle,
} from './nhsoAutoCloseService.js';
import { isNhsoAuthRejection, validateNhsoCloseBaseUrl } from './nhsoClosePolicy.js';
import {
  buildTypedFilenameCacheKey,
  getFilenameStemAliases,
  inferDetectedTypeFromFilename,
  inferFundFromBenefitLabel,
  inferFundFromFilenameOrRow,
  isConcreteEclaimFilename,
  isIncompleteEclaimRowStatus,
  resolveFinanceReportImportType,
  scoreEclaimDownloadLink,
  validateDownloadedRepstmBuffer,
} from './eclaimScrapingUtils.js';
import {
  getUcWalkinBatchStatus,
  saveUcWalkinBatchConfig,
  runUcWalkinBatchJob,
  startUcWalkinBatchScheduler,
  stopUcWalkinBatchScheduler,
} from './ucWalkinAutoBatchService.js';
// Backend API Server สำหรับเชื่อมต่อ HOSxP
// ใช้ Node.js + Express

import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { createRateLimiter, getClientIp } from './rateLimiter.js';
import cors from 'cors';
import dotenv from 'dotenv';
import AdmZip from 'adm-zip';
import crypto from 'crypto';
import { createHospitalDatabaseRouter } from './routes/hospitalDatabaseRoutes.js';
import { createFacilityDatabaseRouter } from './routes/facilityDatabaseRoutes.js';
import { activeHospitalDatabaseConfig } from './hospitalDatabase.js';
import { hospitalDatabaseResponseGuard, setRequestFacilityHcode } from './hospitalDatabaseContext.js';
import { hasFacilityDatabaseConfig, normalizeFacilityHcode } from './hospitalDatabaseConfig.js';
import { clearCache, getVisitsCached } from './cacheManager.js';
import {
  getCheckData,
  testDatabaseConnection,
  getExportData,
  getReceiptItems,
  getDrugPrices,
  getPatientData,
  getVisitChargeItems,
  getServiceADPCodes,
  getKidneyMonitorDetailed,
  getFsMonitor,
  getEligibleVisits,
  getUTFConnection,
  getAppSetting,
  setAppSetting,
  setAppSettingsBundle,
  ensureAuthTables,
  getAuthUserByToken,
  getMemberAdminData,
  loginAppUser,
  logoutAppUser,
  changeAppUserPassword,
  createMemberUser,
  registerAppUser,
  saveMemberGroup,
  updateMemberUser,
  adminResetUserPassword,
  saveFdhStatusImportLog,
  reserveFdhSubmission,
  saveFdhSubmissionLog,
  recordFdhExportSend,
  getFdhSubmissionLogs,
  getFdhStatusImportLogs,
  ensureRepstmTables,
  getRepstmConnection,
  repairMisclassifiedEclaimRepImports,
  importRepstmRows,
  importFdhClaimDetailRows,
  getFdhClaimDetailBatches,
  getFdhClaimDetailSummary,
  getFdhClaimDetailRows,
  getRepstmImportBatches,
  getRepstmImportBatchDetail,
  searchRepstmManagedBatches,
  deleteRepstmManagedBatch,
  preflightRepstmImportFiles,
  getRepstmImportedRows,
  getRepDataRows,
  getStatementVisitRows,
  getReceivableCandidates,
  getReceivableBatches,
  getReceivableLatestBalance,
  getReceivableFilterOptions,
  getReceivableRightsSummary,
  auditReceivableBatchAccounts,
  fixReceivableBatchAccounts,
  getMophDmhtCandidates,
  getMophVaccineCandidates,
  getMophClaimDashboardSummary,
  getInsuranceOverview,
  getValeImportStatus,
  getVisitRepStmComparison,
  getUcOutsideCupDashboard,
  getUuc1RepStmTracking,
  getRepDailyClaimSummary,
  getRepDailyVisitsForDate,
  getRepDailyVisitDetail,
  saveReceivableBatch,
  syncNhsoAuthenCodes,
  syncNhsoIpdAuthenCodes,
  getAuthenSyncLogs,
  getVisitRightsByVn,
  ensureNhsoClosePrivilegeTable,
  getNhsoClosePrivilegeCandidates,
  getNhsoClosePrivilegeHistory,
  testNhsoClosePrivilegeToken,
  submitNhsoClosePrivileges,
  importFdhStatusForDateRange,
  listFdhTrackCandidates,
  trackFdhStatusForVns,
  deleteNonQualifyingPalliativeDiagnoses,
  deleteNonQualifyingPalliativeItems,
  markPalliativeVisitAsHomeVisit,
  getPalliativeMorphineRestorableVisits,
  restorePalliativeMorphineVisit,
  batchRestorePalliativeMorphineVisits,
  closeDatabasePools,
} from './db.js';
import businessRules from './config/business_rules.json';
import { promises as fs, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getPpfsNhsoReport } from './ppfsReport.js';
import { fetchWithTimeout } from './httpClient.js';
import {
  anonymousApiWriteGuard,
  apiErrorHandler,
  apiNotFoundHandler,
  dateRangeGuard,
  jsonBodyParserMiddleware,
  requestTracingMiddleware,
  validateDateRange,
} from './requestSafety.js';
import { claimTrackingRouter } from './routes/claimTrackingRoutes.js';
import { aiRouter } from './aiRoutes.js';
import {
  ingestWikiPage,
  lintWiki,
  queryWiki,
  readWikiIndex,
  readWikiLog,
  readWikiPage,
} from './llmWikiService.js';
import { hospitalReportRouter } from './hospitalReportRoutes.js';
import { accountingRevenueRouter } from './accountingRevenueRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { sssRouter } from './routes/sssRoutes.js';
import { drugCatalogRouter } from './routes/drugCatalogRoutes.js';
import { icd9Router } from './routes/icd9Routes.js';
import { receivableReportRouter } from './routes/receivableReportRoutes.js';
import { officialReceivableRouter } from './routes/officialReceivableRoutes.js';
import { receivableSettlementRouter } from './routes/receivableSettlementRoutes.js';
import { receivableAdjustmentRouter } from './routes/receivableAdjustmentRoutes.js';
import { arTrialBalanceRouter } from './routes/arTrialBalanceRoutes.js';
import { smtBudgetRouter } from './routes/smtBudgetRoutes.js';
import { misCompareRouter } from './routes/misCompareRoutes.js';
import { hsubRouter } from './routes/hsubRoutes.js';
import { pcuHerbalRouter } from './routes/pcuHerbalRoutes.js';
import { executiveMonitorRouter } from './routes/executiveMonitorRoutes.js';
import { claimChannelHubRouter } from './routes/claimChannelHubRoutes.js';
import { ssjRawServRouter } from './routes/ssjRawServRoutes.js';
import { unitCostRouter } from './routes/unitCostRoutes.js';
import { dailyClaimMonitorRouter } from './routes/dailyClaimMonitorRoutes.js';
import { getQuickUpdateCheck, getSystemUpdateInfo, resetSystemUpdateLock, startDirectSystemUpdate, startSystemRollback, startSystemUpdate } from './systemUpdate.js';
import { buildRevenueOpportunityMonitor } from './revenueOpportunityMonitor.js';
import { validateApVaccineEligibility } from './mophVaccineRules.js';
import {
  buildFdhFiles,
  buildFdhPasswordHashCandidates,
  normalizeFdhProfile,
  projectFdhData,
  scopeFdhData,
  selectFdhUploadFiles,
  uploadFdhFiles,
  validateFdhData,
} from './fdhExport.js';
import {
  createSubmissionGuard,
  replyFromSubmissionLog,
  resolveSubmissionId,
  UNKNOWN_SUBMISSION_ERROR,
  type SubmissionReply,
} from './fdhSubmissionGuard.js';
import {
  buildFdsV3PayloadFrom16Files,
  validateFdsV3Payload,
  generateFdsV3TransactionId,
} from './fdsV3ExportService.js';
import { analyzeRepstmArchive } from './repstmArchive.js';
import { detectTypeFromFileName } from '../src/utils/repstmImportClassification.js';
import {
  buildRepstmArchiveZipBuffer,
  listRepstmArchiveFiles,
  resolveSafeArchiveFilePath,
} from './repstmServerArchiveService.js';
import { createMcpRouter } from './mcpServer.js';
import { getRightsServiceDashboard } from './rightsServiceDashboardService.js';
import {
  normalizeRepstmSearchFilters,
  validateRepstmBatchDeletion,
} from './repstmManagement.js';
import {
  getLineIdCommandReply,
  getLineWebhookTarget,
  parseLineWebhookPayload,
  pushLineMessages,
  replyLineMessages,
  verifyLineWebhookSignature,
} from './lineMessaging.js';
import { isMissingFdhStatus } from '../src/utils/fdhClaimProgress.js';
import { hasPalliativeAuthenReady } from '../src/utils/billingUtils.js';
import { buildOpdPreAuditResult } from './opdPreAuditRules.js';
import { evaluateIpdPreAudit } from './ipdPreAuditRules.js';
import { assessIpdLos, DEFAULT_IPD_LOS_RULES, normalizeIpdLosRules, validateIpdLosRules } from './ipdLosRules.js';
import { collaborationRouter } from './routes/collaborationRoutes.js';
import { inspectHospitalReadiness } from './hospitalDiagnostics.js';
import {
  queryHospitalMasterData,
  saveMasterDataOverrides,
  generateHosxpUpdateSql,
  syncMasterDataToHosxp,
} from './hospitalMasterData.js';
import { getAiStatus } from './aiService.js';
import {
  batchFixWalkinClinicalIssues,
  fixWalkinClinicalIssueSingle,
  getUcOutsideCupClinicalAudit,
  getUcOutsideCupWalkinAudit,
  insertMissingUcOutsideCupWalkin,
} from './ucOutsideCupWalkin.js';
import {
  batchFixDentalClinicalVisits,
  fixDentalClinicalVisit,
  getDentalClinicalAudit,
} from './dentalAudit.js';
import {
  parseKtbFile,
  matchKtbRowsWithHosxp,
  applyKtbApproveCodes,
} from './ktbApproveCode.js';
import { completeKneeOpppVisit, getKneeOpppProviders, previewKneeOpppCompletion } from './kneeOpppCompletion.js';
import {
  completeAncDentalVisit,
  isAncDentalServiceKind,
  previewAncDentalCompletion,
} from './ancDentalCompletion.js';
import { completeHerbalDiagnoses, previewHerbalDiagnosisCompletion } from './herbalDiagnosisCompletion.js';
import { completeFpgScreeningVisit, completeFpgScreeningVisitsBulk } from './fpgScreeningCompletion.js';
import { completePpfsScreeningVisit, completePpfsScreeningVisitsBulk, isPpfsCompletionFundType } from './ppfsScreeningCompletion.js';
import { completeChangeRightVisit, completeChangeRightVisitsBulk } from './changeRightCompletion.js';
import { annualHealthCheckupRouter } from './annualHealthCheckup.js';
import {
  getEclaimWorkerStatus,
  startEclaimBackgroundSync,
  stopEclaimWorker,
} from './eclaimBackgroundWorker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const app = express();
const submitFdhOnce = createSubmissionGuard();
app.use('/api', hospitalDatabaseResponseGuard);
app.disable('x-powered-by');
if (String(process.env.TRUST_PROXY || '') === '1') app.set('trust proxy', 1);

const configuredCorsOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const developmentCorsOrigins = String(process.env.NODE_ENV || '').toLowerCase() === 'production'
  ? []
  : ['http://localhost:3507', 'http://127.0.0.1:3507'];
const allowedCorsOrigins = new Set([...configuredCorsOrigins, ...developmentCorsOrigins]);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedCorsOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['X-FDH-Auth-Status'],
  maxAge: 600,
}));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(requestTracingMiddleware);

type LastLineWebhookTarget = {
  targetId: string;
  sourceType: 'user' | 'group' | 'room';
  receivedAt: string;
};

let lastLineWebhookTarget: LastLineWebhookTarget | null = null;

// LINE signatures must be checked against the exact, unparsed request bytes.
// Keep this route before the global JSON parser and outside /api authentication.
app.post('/webhooks/line', express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
  const channelSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
  if (!channelSecret) {
    return res.status(503).json({ success: false, error: 'LINE webhook is not configured' });
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signature = String(req.headers['x-line-signature'] || '');
  if (!verifyLineWebhookSignature(rawBody, signature, channelSecret)) {
    return res.status(401).json({ success: false, error: 'Invalid LINE webhook signature' });
  }

  try {
    const payload = parseLineWebhookPayload(rawBody);
    for (const event of payload.events || []) {
      const target = getLineWebhookTarget(event.source);
      if (target) {
        lastLineWebhookTarget = { ...target, receivedAt: new Date().toISOString() };
      }
      const idCommand = getLineIdCommandReply(event);
      if (idCommand && process.env.LINE_CHANNEL_ACCESS_TOKEN) {
        void replyLineMessages(idCommand.replyToken, [{
          type: 'text',
          text: `FDH Target ID: ${idCommand.target.targetId}\nตั้งค่านี้เป็น LINE_TARGET_ID บนเซิร์ฟเวอร์`,
        }]).catch((error) => console.error('LINE command reply failed:', (error as Error).message));
      }
    }
    return res.status(200).json({ success: true });
  } catch {
    return res.status(400).json({ success: false, error: 'Invalid LINE webhook payload' });
  }
});

// Separate LINE bot used by the daily operational overview report.
app.post('/webhooks/line-overview', express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
  const channelSecret = String(process.env.LINE_OVERVIEW_CHANNEL_SECRET || '').trim();
  const accessToken = String(process.env.LINE_OVERVIEW_CHANNEL_ACCESS_TOKEN || '').trim();
  if (!channelSecret) {
    return res.status(503).json({ success: false, error: 'LINE overview webhook is not configured' });
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signature = String(req.headers['x-line-signature'] || '');
  if (!verifyLineWebhookSignature(rawBody, signature, channelSecret)) {
    return res.status(401).json({ success: false, error: 'Invalid LINE overview webhook signature' });
  }
  try {
    const payload = parseLineWebhookPayload(rawBody);
    for (const event of payload.events || []) {
      const idCommand = getLineIdCommandReply(event);
      if (idCommand && accessToken) {
        void replyLineMessages(idCommand.replyToken, [{
          type: 'text',
          text: `Daily Overview Target ID: ${idCommand.target.targetId}\nตั้งค่านี้เป็น LINE_OVERVIEW_TARGET_ID บนเซิร์ฟเวอร์`,
        }], accessToken).catch((error) => console.error('LINE overview command reply failed:', (error as Error).message));
      }
    }
    return res.status(200).json({ success: true });
  } catch {
    return res.status(400).json({ success: false, error: 'Invalid LINE overview webhook payload' });
  }
});

// Reject anonymous write payloads before parsing them. Full token validation still happens below.
app.use('/api', anonymousApiWriteGuard);
app.use(jsonBodyParserMiddleware);

type AuthenticatedRequest = Request & {
  authUser?: Awaited<ReturnType<typeof getAuthUserByToken>>;
  authToken?: string;
};

const extractBearerToken = (req: Request) => {
  const header = String(req.headers.authorization || '').trim();
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return '';
};

const publicUserPayload = (user: NonNullable<Awaited<ReturnType<typeof getAuthUserByToken>>>) => ({
  id: user.id,
  username: user.username,
  display_name: user.display_name,
  group_id: user.group_id,
  group_key: user.group_key,
  group_name: user.group_name,
  approved: Boolean(user.approved),
  is_active: Boolean(user.is_active),
  is_admin: Boolean(user.is_admin || user.group_is_admin),
  menu_permissions: user.menu_permissions,
  fund_permissions: user.is_admin || user.group_is_admin ? null : user.fund_permissions,
  last_login_at: user.last_login_at,
});

const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const token = extractBearerToken(req);
    const user = await getAuthUserByToken(token);
    if (!user || !user.approved || !user.is_active) {
      res.setHeader('X-FDH-Auth-Status', 'invalid');
      return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    }
    req.authToken = token;
    req.authUser = user;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ success: false, error: 'Cannot verify session' });
  }
};

const requireAdmin = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const verifyAdmin = () => {
    const user = req.authUser;
    if (!user || !(user.is_admin || user.group_is_admin)) {
      return res.status(403).json({ success: false, error: 'ต้องเป็นผู้ดูแลระบบ' });
    }
    next();
  };
  if (req.authUser) {
    verifyAdmin();
    return;
  }
  await requireAuth(req, res, verifyAdmin);
};


const loginRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'เข้าสู่ระบบผิดพลาดหลายครั้งเกินไป กรุณารอ 15 นาที',
});
const registerRateLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'สมัครสมาชิกหลายครั้งเกินไป กรุณารอ 1 ชั่วโมง',
});

const CONFIG_SETTING_KEY = 'business_rules';
const APP_SETTINGS_KEY = 'site_settings';
const FDH_API_SETTINGS_KEY = 'fdh_api_settings';
const SYSTEM_SETTINGS_META_KEY = 'system_settings_meta';
const NHSO_AUTHEN_SETTINGS_KEY = 'nhso_authen_settings';
const NHSO_CLOSE_SETTINGS_KEY = 'nhso_close_settings';
const NHSO_ECLAIM_SETTINGS_KEY = 'nhso_eclaim_settings';
const MOPH_CLAIM_SETTINGS_KEY = 'moph_claim_settings';
const IPD_LOS_SETTINGS_KEY = 'ipd_los_settings';

ensureAuthTables().catch((error) => {
  console.error('Cannot prepare member auth tables:', error);
});

// Global Playwright browser session for NHSO eclaim — kept alive between requests so
// the JSESSIONID session cookie is never sent via server-side fetch (IP-binding workaround).
type EclaimBrowserSession = {
  browser: import('playwright').Browser;
  context: import('playwright').BrowserContext;
  page: import('playwright').Page;
  ready: boolean;
  phase: 'opening' | 'logging_in' | 'waiting_thaid' | 'ready' | 'expired' | 'error';
  message: string;
  lastError?: string;
  repPageUrl: string;
  createdAt: number;
  loginMode?: 'auto' | 'password' | 'thaid';
};
let eclaimBrowserSession: EclaimBrowserSession | null = null;
export const getEclaimBrowserSession = () => eclaimBrowserSession;

const withPromiseTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const attachEclaimDialogGuard = (targetPage: import('playwright').Page) => {
  targetPage.on('dialog', (dialog) => {
    dialog.dismiss().catch(() => undefined);
  });
};

let eclaimPageMutex: Promise<void> = Promise.resolve();
let eclaimPageBusy = false;
export const isEclaimPageBusy = () => eclaimPageBusy;
const ECLAIM_WORKER_BUSY_MESSAGE = 'กำลังซิงค์ e-Claim ในพื้นหลังอยู่ กรุณารอให้เสร็จหรือกดหยุดก่อน';
const withEclaimPageLock = async <T>(fn: () => Promise<T>): Promise<T> => {
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const prev = eclaimPageMutex;
  eclaimPageMutex = prev.then(() => next).catch(() => next);
  await prev;
  eclaimPageBusy = true;
  try {
    return await fn();
  } finally {
    eclaimPageBusy = false;
    release();
  }
};

let eclaimKeepAliveTimer: NodeJS.Timeout | null = null;

const startEclaimSessionKeepAlive = () => {
  if (eclaimKeepAliveTimer) return;
  eclaimKeepAliveTimer = setInterval(async () => {
    if (!eclaimBrowserSession?.ready || !eclaimBrowserSession.browser.isConnected()) return;
    try {
      // Ping e-claim via browser context request every 2 mins to prevent idle session timeout
      await eclaimBrowserSession.context.request.get(
        'https://eclaim.nhso.go.th/webComponent/main/MainWebAction.do',
        { timeout: 10000 }
      ).catch(() => undefined);
    } catch { /* best effort */ }
  }, 2 * 60 * 1000);
};

const stopEclaimSessionKeepAlive = () => {
  if (eclaimKeepAliveTimer) {
    clearInterval(eclaimKeepAliveTimer);
    eclaimKeepAliveTimer = null;
  }
};

const tryPasswordLoginOnEclaim = async (
  page: import('playwright').Page,
  username: string,
  password: string,
): Promise<{ submitted: boolean; error?: string }> => {
  if (!username || !password) return { submitted: false };
  try {
    for (const frame of [page.mainFrame(), ...page.frames()]) {
      const userLocator = frame.locator(
        'input[name="username"], input#username, input[name="j_username"], input[name="user"]'
      ).first();
      const passLocator = frame.locator(
        'input[name="password"], input#password, input[name="j_password"], input[type="password"]'
      ).first();

      const hasUser = await userLocator.isVisible({ timeout: 1500 }).catch(() => false);
      const hasPass = await passLocator.isVisible({ timeout: 1500 }).catch(() => false);
      if (!hasUser || !hasPass) continue;

      await userLocator.fill(username);
      await passLocator.fill(password);

      const submitLocator = frame.locator(
        '#kc-login, button[type="submit"], input[type="submit"], button:has-text("เข้าสู่ระบบ"), button:has-text("Sign In"), button:has-text("Login")'
      ).first();
      if (await submitLocator.isVisible({ timeout: 1500 }).catch(() => false)) {
        await submitLocator.click({ timeout: 5000 });
      } else {
        await passLocator.press('Enter');
      }

      await page.waitForTimeout(2500);
      const alertText = await frame.locator(
        '.alert-error, .kc-feedback-text, #input-error, .error-message, .text-danger'
      ).first().textContent().catch(() => '');
      if (alertText && alertText.trim()) {
        return { submitted: true, error: alertText.trim() };
      }
      return { submitted: true };
    }
    return { submitted: false };
  } catch (err) {
    return { submitted: false, error: (err as Error).message };
  }
};

const tryOpenThaIdLogin = async (page: import('playwright').Page, forceRefresh = false): Promise<boolean> => {
  try {
    const currentUrl = page.url();
    const pageCheck = await page.evaluate(() => {
      const title = (document.title || '').trim();
      const bodyText = (document.body?.innerText || '').trim();
      const hasSsoAnnouncement = Boolean(
        document.querySelector('form[action*="LoginSSOAction"], button.btn-sso, a[href*="LoginSSOAction"], a[href*="iam.nhso.go.th"]')
        || title.includes('ประกาศใช้งานระบบ SSO')
        || bodyText.includes('เข้าสู่ระบบผ่าน OSS สปสช')
      );
      const isGdccBlocked = bodyText.includes('GDCC Security Center') || bodyText.includes('This content has been suspended');
      const qrExpired = bodyText.includes('หมดเวลาใน : 00:00') || bodyText.includes('หมดเวลาใน: 00:00');
      return { hasSsoAnnouncement, isGdccBlocked, qrExpired };
    }).catch(() => ({ hasSsoAnnouncement: false, isGdccBlocked: false, qrExpired: false }));

    const needFreshSsoEntry =
      forceRefresh
      || pageCheck.hasSsoAnnouncement
      || pageCheck.isGdccBlocked
      || pageCheck.qrExpired
      || (currentUrl.includes('eclaim.nhso.go.th') && !currentUrl.includes('iam.nhso.go.th'));

    if (needFreshSsoEntry) {
      // Navigate to LoginSSOAction.do (redirects to iam.nhso.go.th OAuth SSO for e-Claim)
      await page.goto('https://eclaim.nhso.go.th/webComponent/LoginSSOAction.do', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      }).catch(() => undefined);
      await page.waitForSelector('#social-thaid, a[href*="broker/thaid/login"], input#username', { timeout: 7000 }).catch(() => undefined);
    }

    // Direct Keycloak ThaID social login button (#social-thaid on iam.nhso.go.th)
    const directSelectors = [
      'a#social-thaid',
      '#social-thaid',
      'a[href*="broker/thaid/login"]',
      'a:has(span.social-label:has-text("ThaiD"))',
      'a:has-text("ThaiD")',
      'a:has-text("ThaID")',
      'button:has-text("ThaiD")',
      'button:has-text("ThaID")',
    ];
    for (const sel of directSelectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 800 }).catch(() => false)) {
        await Promise.all([
          page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined),
          loc.click({ timeout: 5000 }).catch(() => undefined),
        ]);
        // Wait for DOPA ThaID QR image (.div-qrcode img) to finish rendering
        await page.waitForSelector('.div-qrcode img, img[src^="data:image/png;base64,"], img[src*="qr" i], canvas', { timeout: 6000 }).catch(() => undefined);
        await page.waitForTimeout(1200);
        return true;
      }
    }

    // Fallback across frames if embedded
    const patterns = [/ThaiD/i, /ThaID/i, /Thai\s*ID/i, /ดิจิทัลไอดี/i, /เข้าสู่ระบบ.*ไทยดี/i];
    for (const frame of page.frames()) {
      for (const pattern of patterns) {
        const candidates = [
          frame.getByRole('link', { name: pattern }),
          frame.getByRole('button', { name: pattern }),
        ];
        for (const candidate of candidates) {
          try {
            if (await candidate.first().isVisible({ timeout: 500 })) {
              await candidate.first().click({ timeout: 3000 });
              await page.waitForTimeout(1800);
              return true;
            }
          } catch { /* try another selector */ }
        }
      }
    }

    if (page.url().includes('bora.dopa.go.th') || page.url().includes('thaid')) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
};

const checkEclaimSessionReady = async (session: EclaimBrowserSession): Promise<boolean> => {
  const currentUrl = session.page.url();
  if (!currentUrl.includes('eclaim.nhso.go.th')) return false;
  if (
    currentUrl.includes('iam.nhso.go.th')
    || currentUrl.includes('bora.dopa.go.th')
    || currentUrl.includes('LoginSSOAction.do')
    || currentUrl.includes('/Client/login?')
    || currentUrl.endsWith('/Client/login')
  ) {
    return false;
  }

  // If user landed on the new /Client/ portal after SSO:
  if (currentUrl.includes('/Client/') && !currentUrl.includes('/Client/login')) {
    const isReadyOnClient = await session.page.evaluate(() => {
      const bodyText = (document.body?.innerText || document.body?.textContent || '').trim();
      const hasNewMenu = Boolean(
        document.querySelector('a[href*="download-validated"], a[href*="download-statement"], a[href*="/service/"], .sidebar, [class*="eclaim"]')
        || bodyText.includes('รับชุดข้อมูลผลการตรวจสอบ')
        || bodyText.includes('รับชุดข้อมูลสรุปผล')
        || bodyText.includes('ผู้ป่วยนอก')
        || bodyText.includes('ผู้ป่วยใน')
        || bodyText.includes('บริการ')
        || bodyText.includes('E-CLAIM')
        || bodyText.includes('ออกจากระบบ')
      );
      const isLoginOrError = bodyText.includes('เข้าสู่ระบบ') && bodyText.includes('รหัสผ่าน');
      return hasNewMenu && !isLoginOrError;
    }).catch(() => false);

    if (isReadyOnClient) {
      session.repPageUrl = currentUrl.includes('download-validated')
        ? currentUrl
        : 'https://eclaim.nhso.go.th/Client/service/download-validated';
      return true;
    }
  }

  const cookies = await session.context.cookies().catch(() => []);
  const hasSession = cookies.some((cookie) => cookie.name.toUpperCase() === 'JSESSIONID');
  if (!hasSession) return false;

  const postUrl = session.page.url();
  if (!postUrl.includes('eclaim.nhso.go.th') || postUrl.includes('iam.nhso.go.th') || postUrl.includes('bora.dopa.go.th')) {
    return false;
  }

  // Inspect actual DOM across all frames on eclaim.nhso.go.th to ensure we are NOT on the SSO announcement page or Error Page
  let hasAnyMenuOrContent = false;
  for (const frame of session.page.frames()) {
    const frameCheck = await frame.evaluate(() => {
      const title = (document.title || '').trim();
      const bodyText = (document.body?.innerText || document.body?.textContent || '').trim();

      if (
        title.includes('ประกาศใช้งานระบบ SSO')
        || bodyText.includes('เข้าสู่ระบบผ่าน OSS สปสช')
        || Boolean(document.querySelector('form[action*="LoginSSOAction"], button.btn-sso'))
      ) {
        return { blocked: true, reason: 'sso_announcement', hasMenu: false };
      }

      if (
        title.toLowerCase().includes('error page')
        || bodyText.includes('คุณไม่มีสิทธิ์เข้าใช้งานหน้าจอดังกล่าว')
        || bodyText.includes('กรุณาเข้าสู่ระบบ')
        || bodyText.includes('GDCC Security Center')
        || Boolean(document.querySelector('form[name="frmErr"]'))
      ) {
        return { blocked: true, reason: 'unauthorized_or_error', hasMenu: false };
      }

      if (document.querySelector('input[type="password"], input[name="username"], #social-thaid')) {
        return { blocked: true, reason: 'login_inputs', hasMenu: false };
      }

      const hasEclaimMenuOrContent = Boolean(
        document.querySelector(
          'a[href*="ValidationMainAction"], a[href*="statement"], a[href*="FinanceReport"], a[href*="dynamicMenuFunctionUnitId"], a[href*="Logout"], a[href*="logout"], frameset, frame'
        )
        || bodyText.includes('ออกจากระบบ')
        || bodyText.includes('ตรวจสอบข้อมูล')
        || bodyText.includes('รายงานการเงิน')
        || bodyText.includes('ข้อมูลการส่งเบิก')
        || bodyText.includes('ยินดีต้อนรับ')
        || bodyText.includes('ผู้ใช้งาน')
      );

      return { blocked: false, reason: 'ok', hasMenu: hasEclaimMenuOrContent };
    }).catch(() => ({ blocked: false, reason: 'eval_error', hasMenu: false }));

    if (frameCheck.blocked) {
      return false;
    }
    if (frameCheck.hasMenu) {
      hasAnyMenuOrContent = true;
    }
  }

  return hasAnyMenuOrContent;
};

const monitorEclaimThaIdLogin = async (session: EclaimBrowserSession) => {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline && eclaimBrowserSession === session) {
    try {
      await session.page.waitForTimeout(1500);
      const url = session.page.url();

      // Auto-recover if on SSO announcement page, GDCC block page, or if the 60s ThaID QR code expired (00:00)
      const needAutoRefresh = await session.page.evaluate(() => {
        const title = (document.title || '').trim();
        const bodyText = (document.body?.innerText || '').trim();
        return Boolean(
          document.querySelector('form[action*="LoginSSOAction"], button.btn-sso')
          || title.includes('ประกาศใช้งานระบบ SSO')
          || bodyText.includes('GDCC Security Center')
          || bodyText.includes('หมดเวลาใน : 00:00')
          || bodyText.includes('หมดเวลาใน: 00:00')
        );
      }).catch(() => false);

      if (needAutoRefresh) {
        session.message = 'กำลังรีเฟรช QR Code แอป ThaID ให้อัตโนมัติ...';
        await tryOpenThaIdLogin(session.page, true);
        continue;
      }

      if (await checkEclaimSessionReady(session)) {
        session.ready = true;
        session.phase = 'ready';
        session.message = 'เข้าสู่ระบบ NHSO e-Claim สำเร็จ พร้อมค้นหาและดาวน์โหลดไฟล์อัตโนมัติ';
        session.repPageUrl = session.page.url();
        startEclaimSessionKeepAlive();
        return;
      }

      if (session.phase !== 'logging_in') {
        session.phase = 'waiting_thaid';
        const onThaIdPage = url.includes('bora.dopa.go.th') || url.includes('thaid');
        session.message = onThaIdPage
          ? 'สแกน QR Code ด้านล่างด้วยแอป ThaID บนมือถือเพื่อเข้าสู่ระบบ NHSO e-Claim'
          : 'กรุณาสแกน QR แอป ThaID หรือเข้าสู่ระบบบนหน้าจอด้านล่าง';
      }
    } catch (error) {
      session.ready = false;
      session.phase = 'error';
      session.lastError = (error as Error).message;
      session.message = 'Browser สำหรับเชื่อมต่อ e-Claim หยุดทำงาน';
      return;
    }
  }
  if (eclaimBrowserSession === session && !session.ready) {
    session.phase = 'expired';
    session.message = 'QR/Session หมดเวลา กรุณาเริ่มเข้าสู่ระบบใหม่';
  }
};

/** Puts a session that lost its login back to the ThaID step so the user can scan again. */
export const markEclaimSessionExpired = async (session: EclaimBrowserSession): Promise<void> => {
  if (eclaimBrowserSession !== session) return;
  session.ready = false;
  session.phase = 'waiting_thaid';
  session.message = 'เซสชัน e-Claim หมดอายุ กรุณาสแกน QR Code แอป ThaID ใหม่';
  await tryOpenThaIdLogin(session.page);
  void monitorEclaimThaIdLogin(session);
};

const isTruthyFlag= (value: unknown) => (
  value === true ||
  value === 1 ||
  value === '1' ||
  String(value ?? '').trim().toUpperCase() === 'Y'
);

const hasDrugpWithoutDrugItems = (record: Record<string, unknown>) => (
  isTruthyFlag(record.has_drugp) && Number(record.drug_count ?? 0) <= 0
);

const readJsonConfigFile = async (filePath: string) => {
  const data = await fs.readFile(filePath, 'utf8');
  return JSON.parse(data);
};

const readConfigWithFallback = async (filePath: string) => {
  const dbConfig = await getAppSetting(CONFIG_SETTING_KEY);
  if (dbConfig) return { ...dbConfig, _source: 'database' };
  return { ...(await readJsonConfigFile(filePath)), _source: 'file' };
};

const getDefaultFdhApiConfig = () => ({
  environment: 'prd',
  hcode: String((businessRules as Record<string, unknown>)?.site_settings && typeof (businessRules as Record<string, unknown>).site_settings === 'object'
    ? ((businessRules as Record<string, unknown>).site_settings as Record<string, unknown>).hospital_code || ''
    : ''),
  tokenUrl: 'https://fdh.moph.go.th/token?Action=get_moph_access_token',
  apiBaseUrl: 'https://fdh.moph.go.th',
  upload16Url: 'https://fdh.moph.go.th/api/v2/data_hub/16_files',
  preScreenUrl: 'https://fdh.moph.go.th/api/v1/auth/open_api/fda/file',
  username: '',
  password: '',
  hisSecret: '',
  hisSourceKey: '',
  fdsUatUrl: 'https://uat-fdh.inet.co.th/fdh_api/v1/dataset/import',
  fdsPrdUrl: 'https://fdh.inet.co.th/fdh_api/v1/dataset/import',
});

const getDefaultNhsoAuthenConfig = () => ({
  environment: 'prd',
  token: '',
  apiBaseUrl: 'https://authenucws.nhso.go.th',
  maxDays: 4,
});

const getDefaultNhsoCloseConfig = () => ({
  environment: 'prd',
  token: '',
  apiBaseUrl: 'https://nhsoapi.nhso.go.th/nhsoendpoint',
  sourceId: 'KSPAPI',
  claimServiceCode: 'PG0060001',
  recorderPid: '',
  maxDays: 4,
  autoCloseEnabled: false,
  autoCloseDelayMinutes: 20,
  autoCloseIntervalMinutes: 3,
  autoCloseScope: 'all',
});

const getDefaultNhsoEclaimConfig = () => ({
  // Keycloak SSO token endpoint (grant_type=password, client_id=eclaim)
  authUrl: 'https://iam.nhso.go.th/realms/nhso/protocol/openid-connect/token',
  clientId: 'eclaim',
  fileListUrl: 'https://eclaim.nhso.go.th/Client/backend/api/center/m-uploads/search',
  downloadUrl: 'https://eclaim.nhso.go.th/Client/ec2/backend/api/transaction/rep-downloads/exec-download',
  username: '',
  password: '',
  loginMode: 'auto' as 'auto' | 'password' | 'thaid',
  saveLocalArchive: true,
  archiveSubdir: 'downloads/nhso-repstm',
  autoSyncIntervalMinutes: 0,
  skipExistingFiles: true,
  syncSmtBudgetOnRun: true,
});

const getDefaultMophClaimConfig = () => ({
  environment: 'prd',
  tokenUrl: 'https://cvp1.moph.go.th/token',
  apiBaseUrl: 'https://claim-nhso.moph.go.th',
  uatApiBaseUrl: 'https://uat-moph-nhso.inet.co.th',
  username: '',
  password: '',
  hcode: '',
});

const SECRET_PLACEHOLDER = '***';
const maskConfigSecrets = (config: Record<string, unknown>, fields: string[]) => {
  const masked = { ...config };
  fields.forEach((field) => {
    masked[field] = String(config[field] || '') ? SECRET_PLACEHOLDER : '';
  });
  return masked;
};

const preserveSecret = (incoming: unknown, current: unknown) => {
  if (incoming == null || incoming === '' || incoming === SECRET_PLACEHOLDER) return String(current || '');
  return String(incoming);
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

const validateNonNegativeCostTree = (value: unknown, path: string): string | null => {
  if (isPlainRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      const error = validateNonNegativeCostTree(child, `${path}.${key}`);
      if (error) return error;
    }
    return null;
  }
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0
    ? null
    : `ต้นทุน ${path} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`;
};

const validateBusinessRulesConfig = (value: unknown) => {
  if (!isPlainRecord(value)) return 'Business rules ต้องเป็น JSON object';
  if (value.costs != null && !isPlainRecord(value.costs)) return 'ข้อมูลต้นทุนไม่ถูกต้อง';
  if (isPlainRecord(value.costs)) {
    for (const [key, raw] of Object.entries(value.costs)) {
      const error = validateNonNegativeCostTree(raw, key);
      if (error) return error;
    }
  }
  return null;
};

const validateSiteSettings = (value: unknown) => {
  if (!isPlainRecord(value)) return 'Site settings ต้องเป็น JSON object';
  const hospitalCode = String(value.hospital_code || '').trim();
  if (hospitalCode && !/^\d{5}$/.test(hospitalCode)) return 'รหัสหน่วยบริการต้องเป็นตัวเลข 5 หลัก';
  try {
    if (value.uc_walkin_pttypes !== undefined || value.uc_walkin_icode !== undefined) parseSiteWalkinSettings(value);
    if (value.pcu_village_ids !== undefined && (!Array.isArray(value.pcu_village_ids) || value.pcu_village_ids.length)) parseVillageScope(value.pcu_village_ids);
    parseTbReportSettings(value.tb_report);
  } catch (error) { return error instanceof Error ? error.message : 'การตั้งค่าโรงพยาบาลไม่ถูกต้อง'; }
  return null;
};

const validateConfiguredUrl = (value: unknown, label: string, requireHttps: boolean) => {
  const normalized = String(value || '').trim();
  if (!normalized) throw new Error(`${label} ห้ามเป็นค่าว่าง`);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`${label} ไม่ใช่ URL ที่ถูกต้อง`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${label} ต้องใช้ http หรือ https เท่านั้น`);
  }
  if (requireHttps && parsed.protocol !== 'https:') {
    throw new Error(`${label} ของ Production ต้องใช้ https`);
  }
  return parsed.toString();
};

const buildFdhApiSettingsPayload = async (incoming: Record<string, unknown>) => {
  const resolvedHospitalCode = await getResolvedHospitalCode();
  const current = await getResolvedFdhApiConfig();
  const environment = incoming.environment === 'uat' ? 'uat' : 'prd';
  const merged = {
    ...getDefaultFdhApiConfig(),
    ...current,
    ...incoming,
    environment,
    password: preserveSecret(incoming.password, current.password),
    hisSecret: preserveSecret(incoming.hisSecret, current.hisSecret),
    hisSourceKey: preserveSecret(incoming.hisSourceKey, current.hisSourceKey),
    hcode: resolvedHospitalCode || String(incoming.hcode || ''),
  } as Record<string, unknown>;
  const requireHttps = environment === 'prd';
  merged.tokenUrl = validateConfiguredUrl(merged.tokenUrl, 'URL Token', requireHttps);
  merged.apiBaseUrl = validateConfiguredUrl(merged.apiBaseUrl, 'API Base URL', requireHttps);
  merged.upload16Url = validateConfiguredUrl(merged.upload16Url, 'URL ส่งข้อมูล 16 แฟ้ม', requireHttps);
  merged.preScreenUrl = validateConfiguredUrl(merged.preScreenUrl, 'URL PreScreen', requireHttps);
  if (merged.fdsUatUrl) merged.fdsUatUrl = validateConfiguredUrl(merged.fdsUatUrl, 'URL FDS v3 UAT', false);
  if (merged.fdsPrdUrl) merged.fdsPrdUrl = validateConfiguredUrl(merged.fdsPrdUrl, 'URL FDS v3 Production', true);
  merged.username = String(merged.username || '').trim().slice(0, 191);
  return merged;
};

app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  try {
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    const result = await loginAppUser(username, password);
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    if (!result.user || !result.token) {
      return res.status(500).json({ success: false, error: 'Login result is incomplete' });
    }
    loginRateLimit.unlock(getClientIp(req));
    res.json({ success: true, token: result.token, user: publicUserPayload(result.user) });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, error: 'Cannot login' });
  }
});

app.post('/api/auth/register', registerRateLimit, async (req, res) => {
  try {
    const result = await registerAppUser({
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      displayName: String(req.body?.displayName || ''),
    });
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    res.json({ success: true, message: 'สมัครสมาชิกแล้ว กรุณารอ admin อนุมัติ' });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ success: false, error: 'Cannot register user' });
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  res.json({ success: true, user: publicUserPayload(req.authUser!) });
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  try {
    await logoutAppUser(extractBearerToken(req));
    res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ success: false, error: 'Cannot logout' });
  }
});

app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await changeAppUserPassword(
      Number(req.authUser?.id || 0),
      String(req.body?.currentPassword || ''),
      String(req.body?.newPassword || ''),
    );
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    res.json({ success: true, message: 'เปลี่ยนรหัสผ่านแล้ว กรุณาเข้าสู่ระบบใหม่' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ success: false, error: 'Cannot change password' });
  }
});

app.get('/api/admin/members', requireAdmin, async (_req, res) => {
  try {
    const data = await getMemberAdminData();
    res.json({ success: true, data });
  } catch (error) {
    console.error('Member admin data error:', error);
    res.status(500).json({ success: false, error: 'Cannot read member data' });
  }
});

app.post('/api/admin/members', requireAdmin, async (req, res) => {
  try {
    const result = await createMemberUser({
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      displayName: String(req.body?.displayName || ''),
      groupId: req.body?.groupId ? Number(req.body.groupId) : null,
      isAdmin: Boolean(req.body?.isAdmin),
      fundPermissions: req.body?.fundPermissions == null
        ? null
        : Array.isArray(req.body.fundPermissions) ? req.body.fundPermissions.map(String) : [],
      hcode: req.body?.hcode ?? null,
    });
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    res.status(201).json({ success: true, user: result.user ? publicUserPayload(result.user) : null });
  } catch (error) {
    console.error('Create member error:', error);
    res.status(500).json({ success: false, error: 'Cannot create member' });
  }
});

app.patch('/api/admin/members/:id', requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id || 0);
    if (!userId) return res.status(400).json({ success: false, error: 'Invalid user id' });
    const user = await updateMemberUser(userId, {
      approved: typeof req.body?.approved === 'boolean' ? req.body.approved : undefined,
      isActive: typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined,
      isAdmin: typeof req.body?.isAdmin === 'boolean' ? req.body.isAdmin : undefined,
      groupId: Object.prototype.hasOwnProperty.call(req.body || {}, 'groupId') ? Number(req.body.groupId || 0) || null : undefined,
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
      fundPermissions: Object.prototype.hasOwnProperty.call(req.body || {}, 'fundPermissions')
        ? req.body.fundPermissions == null
          ? null
          : Array.isArray(req.body.fundPermissions) ? req.body.fundPermissions.map(String) : []
        : undefined,
      hcode: Object.prototype.hasOwnProperty.call(req.body || {}, 'hcode')
        ? (req.body.hcode ? String(req.body.hcode) : null)
        : undefined,
      password: typeof req.body?.password === 'string' ? req.body.password : undefined,
    });
    res.json({ success: true, user: user ? publicUserPayload(user) : null });
  } catch (error) {
    console.error('Update member error:', error);
    const message = error instanceof Error && error.message.includes('5 หลัก') ? error.message : 'Cannot update member';
    const status = error instanceof Error && error.message.includes('5 หลัก') ? 400 : 500;
    res.status(status).json({ success: false, error: message });
  }
});

app.post('/api/admin/members/:id/reset-password', requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id || 0);
    if (!userId) return res.status(400).json({ success: false, error: 'Invalid user id' });
    const password = String(req.body?.password || req.body?.newPassword || '');
    const result = await adminResetUserPassword(userId, password);
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    res.json({
      success: true,
      message: 'เปลี่ยนรหัสผ่านให้ผู้ใช้เรียบร้อยแล้ว',
      user: result.user ? publicUserPayload(result.user) : null,
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, error: 'Cannot reset user password' });
  }
});

app.post('/api/admin/groups', requireAdmin, async (req, res) => {
  try {
    const result = await saveMemberGroup({
      id: req.body?.id ? Number(req.body.id) : null,
      groupName: String(req.body?.groupName || ''),
      isAdmin: Boolean(req.body?.isAdmin),
      menuPermissions: Array.isArray(req.body?.menuPermissions) ? req.body.menuPermissions : [],
      hcode: req.body?.hcode ?? null,
    });
    if (!result.success) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    const data = await getMemberAdminData();
    res.json({ success: true, data });
  } catch (error) {
    console.error('Save group error:', error);
    res.status(500).json({ success: false, error: 'Cannot save group' });
  }
});

app.get('/api/admin/login-locks', requireAdmin, async (_req, res) => {
  try {
    const list = loginRateLimit.getLocked();
    res.json({ success: true, data: list });
  } catch (error) {
    console.error('Cannot get login locks:', error);
    res.status(500).json({ success: false, error: 'Cannot read login locks' });
  }
});

app.post('/api/admin/login-locks/unlock', requireAdmin, async (req, res) => {
  try {
    const { ip, all } = req.body || {};
    if (all) {
      const cleared = loginRateLimit.unlockAll();
      return res.json({ success: true, message: `ปลดล็อกเครื่องทั้งหมดเรียบร้อยแล้ว (${cleared} รายการ)` });
    }
    const targetIp = String(ip || '').trim();
    if (!targetIp) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ IP ที่ต้องการปลดล็อก' });
    }
    const unlocked = loginRateLimit.unlock(targetIp);
    if (unlocked) {
      return res.json({ success: true, message: `ปลดล็อกเครื่อง IP ${targetIp} เรียบร้อยแล้ว` });
    }
    return res.json({ success: true, message: `ไม่พบประวัติการระงับของ IP ${targetIp} หรือหมดเวลาแล้ว` });
  } catch (error) {
    console.error('Cannot unlock client:', error);
    res.status(500).json({ success: false, error: 'Cannot unlock client' });
  }
});

app.get('/api/admin/line/status', requireAdmin, (_req, res) => {
  const targetId = String(process.env.LINE_TARGET_ID || '').trim();
  res.json({
    success: true,
    data: {
      channelId: String(process.env.LINE_CHANNEL_ID || '').trim(),
      channelSecretConfigured: Boolean(String(process.env.LINE_CHANNEL_SECRET || '').trim()),
      channelAccessTokenConfigured: Boolean(String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim()),
      targetId: targetId || null,
      lastWebhookTarget: lastLineWebhookTarget,
      webhookPath: '/webhooks/line',
    },
  });
});

app.post('/api/admin/line/test', requireAdmin, async (req, res) => {
  try {
    const targetId = String(req.body?.targetId || process.env.LINE_TARGET_ID || '').trim();
    if (!targetId) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า LINE_TARGET_ID' });
    }
    await pushLineMessages(targetId, [{
      type: 'text',
      text: String(req.body?.message || 'ทดสอบการเชื่อมต่อ FDH Checker กับ LINE สำเร็จ').slice(0, 5000),
    }]);
    return res.json({ success: true, message: 'ส่งข้อความทดสอบไป LINE แล้ว' });
  } catch (error) {
    console.error('LINE test message failed:', (error as Error).message);
    return res.status(502).json({ success: false, error: (error as Error).message });
  }
});

app.get('/api/admin/system-update', requireAdmin, async (req, res) => {
  try {
    const refreshRemote = String(req.query.refresh || '') === '1';
    const data = await getSystemUpdateInfo(refreshRemote);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, data });
  } catch (error) {
    console.error('System update status failed:', error);
    return res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'ตรวจสอบรุ่นไม่สำเร็จ' });
  }
});

app.post('/api/admin/system-update/start', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const expectedRemoteCommit = String(req.body?.expectedRemoteCommit || '').trim();
    const actor = String(req.authUser?.username || 'admin');
    const data = await startSystemUpdate(expectedRemoteCommit, actor);
    return res.status(202).json({ success: true, data });
  } catch (error) {
    console.error('System update start failed:', error);
    const message = error instanceof Error ? error.message : 'เริ่มอัปเดตไม่สำเร็จ';
    const status = /กำลังทำงาน|รุ่นล่าสุด|รุ่นใหม่กว่าใบยืนยัน/.test(message) ? 409 : 400;
    return res.status(status).json({ success: false, error: message });
  }
});

app.post('/api/admin/system-update/direct', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const actor = String(req.authUser?.username || 'admin');
    const force = Boolean(req.body?.force);
    const expectedRemoteCommit = req.body?.expectedRemoteCommit ? String(req.body.expectedRemoteCommit).trim() : undefined;
    const data = await startDirectSystemUpdate({ force, actor, expectedRemoteCommit });
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Direct system update failed:', error);
    const message = error instanceof Error ? error.message : 'อัปเดตตรงไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/system-update/reset-lock', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const actor = String(req.authUser?.username || 'admin');
    const data = await resetSystemUpdateLock(actor);
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Reset system update lock failed:', error);
    return res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'ปลดล็อกสถานะไม่สำเร็จ' });
  }
});

// Read-only MCP Streamable HTTP server for local AI clients (authenticated via FDH_MCP_API_KEY / FDH_AI_ACCESS_KEY)
app.use('/api/mcp', createMcpRouter());

// All API routes declared below this point require an approved, active user.
// Health remains public for PM2/reverse-proxy readiness checks and contains no infrastructure details.
app.use('/api/public/site', publicSiteRouter);

const publicHealthPaths = new Set(['/health', '/live', '/ready']);

app.use('/api', (req: AuthenticatedRequest, res, next) => {
  if (publicHealthPaths.has(req.path)) return next();
  return void requireAuth(req, res, next);
});

app.get('/api/system/update-check', async (req: AuthenticatedRequest, res) => {
  try {
    const force = String(req.query.refresh || '') === '1';
    const data = await getQuickUpdateCheck(force);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, data });
  } catch (error) {
    return res.json({ success: true, data: { available: false, behind: 0, checkedAt: new Date().toISOString() } });
  }
});

// Configuration may be read by authenticated workflow pages, but only admins may change it.
app.use('/api/config', (req: AuthenticatedRequest, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return void requireAdmin(req, res, next);
});

app.use('/api/config/hospital-profile', hospitalProfileRouter);
app.use('/api/config/hospital-database', requireAdmin, createHospitalDatabaseRouter());
app.use('/api/config/facility-databases', requireAdmin, createFacilityDatabaseRouter());


app.use('/api', (req: AuthenticatedRequest, res, next) => {
  if (publicHealthPaths.has(req.path)) return next();
  const user = req.authUser;
  if (!user) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
  if (canAccessApiPage(req.path, req.method, user)) return next();
  return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์ใช้งานส่วนนี้' });
});

app.get('/api/system/hospital-readiness', async (req: AuthenticatedRequest, res) => {
  let connection: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
  try {
    try {
      connection = await getUTFConnection();
    } catch (dbError) {
      return res.status(503).json({
        success: false,
        error: 'ไม่สามารถเชื่อมต่อฐานข้อมูล HOSxP ได้ กรุณาตรวจสอบการตั้งค่าฐานข้อมูล',
        details: (dbError as Error).message,
      });
    }

    const [fdhConfig, siteSettings, aiHealth] = await Promise.all([
      getAppSetting<Record<string, unknown>>(FDH_API_SETTINGS_KEY),
      getAppSetting<Record<string, unknown>>(APP_SETTINGS_KEY),
      getAiStatus().catch(() => ({ configured: false })),
    ]);

    const fdhApiConfigured = Boolean(
      (fdhConfig?.username && fdhConfig?.password) ||
      (process.env.FDH_API_USERNAME && process.env.FDH_API_PASSWORD)
    );

    const report = await inspectHospitalReadiness(connection, {
      fdhApiConfigured,
      localAiAvailable: Boolean(aiHealth.configured),
      siteSettings: siteSettings || {},
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, data: report });
  } catch (error) {
    console.error('Error running hospital readiness diagnostics:', error);
    const message = error instanceof Error ? error.message : 'ไม่สามารถตรวจสอบความพร้อมของระบบได้';
    return res.status(500).json({ success: false, error: message });
  } finally {
    connection?.release();
  }
});

app.get('/api/system/hospital-master-data', async (req: AuthenticatedRequest, res) => {
  let connection: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
  try {
    try {
      connection = await getUTFConnection();
    } catch (dbError) {
      return res.status(503).json({
        success: false,
        error: 'ไม่สามารถเชื่อมต่อฐานข้อมูล HOSxP ได้',
        details: (dbError as Error).message,
      });
    }

    const catalog = (req.query.catalog as any) || 'drugs';
    const filter = (req.query.filter as any) || 'incomplete';
    const search = String(req.query.search || '');
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const result = await queryHospitalMasterData(connection, {
      catalog,
      filter,
      search,
      limit,
      offset,
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error querying hospital master data:', error);
    const message = error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูล Master Data ได้';
    return res.status(500).json({ success: false, error: message });
  } finally {
    connection?.release();
  }
});

app.post('/api/system/hospital-master-data/override', async (req: AuthenticatedRequest, res) => {
  try {
    const { catalog, updates } = req.body || {};
    if (!catalog || !Array.isArray(updates)) {
      return res.status(400).json({ success: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง (ต้องการ catalog และ updates)' });
    }

    const username = req.authUser?.username || 'system';
    const store = await saveMasterDataOverrides(catalog, updates, username);
    return res.json({ success: true, message: 'บันทึกข้อมูลเรียบร้อยแล้ว', data: store[catalog] });
  } catch (error) {
    console.error('Error saving master data overrides:', error);
    const message = error instanceof Error ? error.message : 'ไม่สามารถบันทึกข้อมูลได้';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/system/hospital-master-data/export-sql', async (req: AuthenticatedRequest, res) => {
  try {
    const { catalog, updates } = req.body || {};
    if (!catalog || !Array.isArray(updates)) {
      return res.status(400).json({ success: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' });
    }

    const sql = generateHosxpUpdateSql(catalog, updates);
    return res.json({ success: true, sql });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ไม่สามารถสร้าง SQL Script ได้';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/system/hospital-master-data/sync-hosxp', async (req: AuthenticatedRequest, res) => {
  let connection: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
  try {
    const { catalog, updates } = req.body || {};
    if (!catalog || !Array.isArray(updates)) {
      return res.status(400).json({ success: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' });
    }

    try {
      connection = await getUTFConnection();
    } catch (dbError) {
      return res.status(503).json({ success: false, error: 'ไม่สามารถเชื่อมต่อฐานข้อมูล HOSxP ได้' });
    }

    const result = await syncMasterDataToHosxp(connection, catalog, updates);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error syncing master data to HOSxP:', error);
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการซิงค์ข้อมูลกับ HOSxP';
    return res.status(500).json({ success: false, error: message });
  } finally {
    connection?.release();
  }
});

// AI endpoints inherit the approved FDHChecker user session above. The
// separate HttpOnly AI cookie limits direct model use and is issued silently.
app.use('/api/ai', aiRouter);

// LLM Wiki endpoints (protected by canAccessApiPage above)
app.get('/api/wiki/index', async (_req, res) => {
  try {
    const data = await readWikiIndex();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.get('/api/wiki/page', async (req, res) => {
  const requestedPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!requestedPath) {
    return res.status(400).json({ success: false, error: 'กรุณาระบุ path ของหน้า Wiki' });
  }
  try {
    const data = await readWikiPage(requestedPath);
    return res.json({ success: true, data });
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return res.status(404).json({ success: false, error: 'ไม่พบหน้า Wiki ที่ระบุ' });
    }
    if (/Invalid wiki page path/i.test(err.message)) {
      return res.status(400).json({ success: false, error: 'path ของหน้า Wiki ไม่ถูกต้อง' });
    }
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/wiki/log', async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 50;
    const data = await readWikiLog(limit);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/wiki/query', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!query) {
    return res.status(400).json({ success: false, error: 'กรุณาระบุคำค้นหา (query)' });
  }
  try {
    const limit = Math.max(1, Math.min(20, Number(req.body?.limit) || 5));
    const category = typeof req.body?.category === 'string' && req.body.category.trim()
      ? req.body.category.trim()
      : undefined;
    const data = await queryWiki(query, { limit, category, includeLegacy: true });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/wiki/ingest', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await ingestWikiPage({
      title: String(req.body?.title || ''),
      category: typeof req.body?.category === 'string' ? req.body.category : undefined,
      summary: typeof req.body?.summary === 'string' ? req.body.summary : undefined,
      content: String(req.body?.content || ''),
      tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined,
      sources: Array.isArray(req.body?.sources) ? req.body.sources.map(String) : undefined,
      links: Array.isArray(req.body?.links) ? req.body.links.map(String) : undefined,
      stableId: typeof req.body?.stableId === 'string' ? req.body.stableId : undefined,
      actor: req.authUser?.username || 'user',
    });
    return res.json({ success: true, data });
  } catch (error) {
    const message = (error as Error).message;
    const isValidation = /ห้ามว่าง|Invalid wiki page path/i.test(message);
    return res.status(isValidation ? 400 : 500).json({ success: false, error: message });
  }
});

app.post('/api/wiki/lint', async (_req, res) => {
  try {
    const data = await lintWiki();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});
app.use('/api/hospital-reports', hospitalReportRouter);
app.use('/api/accounting', accountingRevenueRouter);
app.use('/api/icd9', icd9Router);
app.use('/api/receivables/reports', receivableReportRouter);
app.use('/api/official-receivable', officialReceivableRouter);
app.use('/api/receivables/settlement', receivableSettlementRouter);
app.use('/api/receivables/adjustment', receivableAdjustmentRouter);
app.use('/api/receivables/trial-balance', arTrialBalanceRouter);
app.use('/api/smt-budget', smtBudgetRouter);
app.use('/api/mis-compare', misCompareRouter);
app.use('/api/hsub', hsubRouter);
app.use('/api/pcu-herbal', pcuHerbalRouter);
app.use('/api/executive-monitor', executiveMonitorRouter);
app.use('/api/claim-channel-hub', claimChannelHubRouter);
app.use('/api/ssj-rawserv', ssjRawServRouter);
app.use('/api/unit-cost', unitCostRouter);
app.post('/api/daily-claim-monitor/close-privilege', async (req, res) => {
  try {
    const body = req.body || {};
    const vn = String(body.vn || '').trim();
    const cid = String(body.cid || '').trim();
    if (!vn) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ VN สำหรับปิดสิทธิ์' });
    }
    if (!/^\d{13}$/.test(cid)) {
      return res.status(400).json({ success: false, error: 'กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้องก่อนปิดสิทธิ์' });
    }

    const settings = await getResolvedNhsoCloseConfig();
    const token = String(settings.token || '').trim();
    const apiBaseUrl = String(settings.apiBaseUrl || '').trim();
    const recorderPid = String(settings.recorderPid || '').trim();
    const sourceId = String(settings.sourceId || 'KSPAPI').trim() || 'KSPAPI';
    const claimServiceCode = String(settings.claimServiceCode || 'PG0060001').trim() || 'PG0060001';
    const hospitalCode = await getResolvedHospitalCode();
    const environment = String(settings.environment || 'prd') === 'uat' ? 'uat' : 'prd';

    if (!token) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Token สำหรับปิดสิทธิ NHSO' });
    }
    if (!recorderPid) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Recorder PID' });
    }
    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code' });
    }

    const summary = await submitNhsoClosePrivileges({
      token,
      baseUrl: apiBaseUrl,
      hospitalCode,
      recorderPid,
      sourceId,
      claimServiceCode,
      environment,
      items: [{ vn, cid }],
    });

    const firstResult = (summary.results?.[0] || {}) as Record<string, unknown>;
    if (summary.errors > 0 || firstResult.status === 'skipped') {
      return res.status(400).json({
        success: false,
        error: String(firstResult.message || 'ยิงปิดสิทธิ์ NHSO ไม่สำเร็จ'),
        summary,
      });
    }
    return res.json({ success: true, summary, data: firstResult });
  } catch (error) {
    console.error('Error closing privilege from daily claim monitor:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการยิงปิดสิทธิ์ NHSO',
    });
  }
});
app.use('/api/daily-claim-monitor', dailyClaimMonitorRouter);

// Protect HOSxP from accidental multi-year scans while retaining fiscal-year reports elsewhere.
app.use('/api', dateRangeGuard);
app.use('/api/sss', sssRouter);
app.use('/api/drug-catalog', drugCatalogRouter);

const getResolvedHospitalCode = async (): Promise<string> => {
  const connection = await getUTFConnection();
  try {
    const code = (await readHospitalIdentity(connection)).hospital_code;
    if (!/^\d{5}$/.test(code) || code === '00000') throw new Error('ไม่พบรหัสหน่วยบริการที่ถูกต้องใน opdconfig');
    return code;
  }
  finally { connection.release(); }
};

const getResolvedFdhApiConfig = async (overrides?: Record<string, unknown>) => {
  const savedConfig = await getAppSetting<Record<string, unknown>>(FDH_API_SETTINGS_KEY);
  const resolvedHospitalCode = await getResolvedHospitalCode();
  const mergedConfig = {
    ...getDefaultFdhApiConfig(),
    ...(savedConfig || {}),
    ...(overrides || {})
  } as Record<string, unknown>;

  if (!String(mergedConfig.hcode || '').trim()) {
    mergedConfig.hcode = resolvedHospitalCode;
  }

  // Fallback: read API_FDH_User / API_FDH_Password from HosXP opdconfig
  // when not configured in app settings
  if (!String(mergedConfig.username || '').trim() || !String(mergedConfig.password || '').trim()) {
    let conn: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
    try {
      conn = await getUTFConnection();
      const [rows] = await conn.query('SELECT API_FDH_User, API_FDH_Password FROM opdconfig LIMIT 1');
      const conf = (rows as any)?.[0];
      if (conf) {
        if (!String(mergedConfig.username || '').trim() && conf.API_FDH_User) {
          mergedConfig.username = String(conf.API_FDH_User).trim();
        }
        if (!String(mergedConfig.password || '').trim() && conf.API_FDH_Password) {
          mergedConfig.password = String(conf.API_FDH_Password).trim();
        }
      }
    } catch {
      // opdconfig not available or columns don't exist — that's OK
    } finally {
      conn?.release();
    }
  }

  return mergedConfig;
};

const getResolvedNhsoAuthenConfig = async (overrides?: Record<string, unknown>) => {
  const savedConfig = await getAppSetting<Record<string, unknown>>(NHSO_AUTHEN_SETTINGS_KEY);
  return {
    ...getDefaultNhsoAuthenConfig(),
    ...(savedConfig || {}),
    ...(overrides || {}),
  } as Record<string, unknown>;
};

const getResolvedNhsoCloseConfig = async (overrides?: Record<string, unknown>) => {
  const savedConfig = await getAppSetting<Record<string, unknown>>(NHSO_CLOSE_SETTINGS_KEY);
  return {
    ...getDefaultNhsoCloseConfig(),
    ...(savedConfig || {}),
    ...(overrides || {}),
  } as Record<string, unknown>;
};

const getResolvedNhsoEclaimConfig = async (overrides?: Record<string, unknown>) => {
  const savedConfig = await getAppSetting<Record<string, unknown>>(NHSO_ECLAIM_SETTINGS_KEY);
  return {
    ...getDefaultNhsoEclaimConfig(),
    ...(savedConfig || {}),
    ...(overrides || {}),
  } as Record<string, unknown>;
};

const getResolvedMophClaimConfig = async (overrides?: Record<string, unknown>) => {
  const savedConfig = await getAppSetting<Record<string, unknown>>(MOPH_CLAIM_SETTINGS_KEY);
  const resolvedHospitalCode = await getResolvedHospitalCode();
  const config = {
    ...getDefaultMophClaimConfig(),
    ...(savedConfig || {}),
    ...(overrides || {}),
  } as Record<string, unknown>;

  if (!String(config.hcode || '').trim()) {
    config.hcode = resolvedHospitalCode;
  }

  if (!String(config.username || '').trim() || !String(config.password || '').trim()) {
    try {
      const connection = await getUTFConnection();
      try {
        const [rows] = await connection.query(
          `SELECT sys_name, sys_value
           FROM sys_var
           WHERE sys_name IN ('MOPH_Claim_User', 'MOPH_Claim_Password')`
        );
        for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
          if (row.sys_name === 'MOPH_Claim_User' && !String(config.username || '').trim()) {
            config.username = String(row.sys_value || '').trim();
          }
          if (row.sys_name === 'MOPH_Claim_Password' && !String(config.password || '').trim()) {
            config.password = String(row.sys_value || '').trim();
          }
        }
      } finally {
        connection.release();
      }
    } catch {
      // sys_var may not exist on some installs. The UI can still pass settings later.
    }
  }

  return config;
};

const getFdhTokenEndpoint = (tokenUrlInput: string) => {
  const tokenUrl = tokenUrlInput.trim();
  if (!tokenUrl) return '';

  try {
    const parsed = new URL(tokenUrl);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${parsed.origin}/token`;
    }
    if (parsed.pathname.endsWith('/token')) {
      return `${parsed.origin}${parsed.pathname}`;
    }
    if (parsed.pathname.endsWith('/token/') || parsed.pathname.includes('/token')) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    return `${parsed.origin}/token`;
  } catch {
    return tokenUrl.replace(/\/+$/, '');
  }
};

const getPasswordHashCandidates = (password: string) =>
  buildFdhPasswordHashCandidates(password);

type FdhConnectionTestResult = {
  token: string;
  responseTimeMs: number;
};

const requestFdhAccessTokenForConnectionTest = async (
  config: Record<string, unknown>,
): Promise<FdhConnectionTestResult> => {
  const tokenUrl = String(config.tokenUrl || '').trim();
  const username = String(config.username || '').trim();
  const password = String(config.password || '');
  const hospitalCode = String(config.hcode || '').trim();

  if (!tokenUrl) throw new Error('ยังไม่ได้บันทึก URL Token ของ FDH');
  if (!username || !password) throw new Error('ยังไม่ได้บันทึก username/password สำหรับ FDH API');
  if (!hospitalCode) throw new Error('ยังไม่ได้บันทึกรหัสหน่วยบริการ (HCODE)');

  const tokenEndpoint = getFdhTokenEndpoint(tokenUrl);
  const startedAt = Date.now();
  let reachedFdh = false;
  let rejectedCredentials = false;
  let serviceUnavailable = false;
  let timedOut = false;

  let lastFdhMessage = '';

  for (const passwordHash of getPasswordHashCandidates(password)) {
    const query = new URLSearchParams({
      Action: 'get_moph_access_token',
      user: username,
      password_hash: passwordHash,
      hospital_code: hospitalCode,
    }).toString();

    try {
      const response = await fetchWithTimeout(`${tokenEndpoint}?${query}`, { method: 'POST' }, 30_000);
      reachedFdh = true;
      if (response.status === 401 || response.status === 403) rejectedCredentials = true;
      if (response.status >= 500) serviceUnavailable = true;

      const rawText = await response.text();
      let parsedPayload: unknown = {};
      try {
        parsedPayload = JSON.parse(rawText);
      } catch {
        parsedPayload = { raw: rawText };
      }

      const payloadRecord = isPlainRecord(parsedPayload) ? parsedPayload : {};
      const messageCode = Number(payloadRecord.MessageCode ?? payloadRecord.status ?? 0);
      if (typeof payloadRecord.Message === 'string' && payloadRecord.Message) {
        lastFdhMessage = payloadRecord.Message;
      }
      if (messageCode !== 0) rejectedCredentials = true;
      const token = extractTokenFromPayload(parsedPayload)
        || (response.ok && messageCode === 0 && rawText.trim() && !rawText.trim().startsWith('{')
          ? rawText.trim()
          : null);
      if (response.ok && token) {
        return { token, responseTimeMs: Date.now() - startedAt };
      }
    } catch (error) {
      const errorName = error instanceof Error ? error.name : '';
      const errorMessage = error instanceof Error ? error.message : '';
      if (errorName === 'TimeoutError' || /timeout/i.test(errorMessage)) timedOut = true;
    }
  }

  if (timedOut && !reachedFdh) {
    throw new Error('FDH API ไม่ตอบกลับภายในเวลาที่กำหนด กรุณาตรวจสอบเครือข่ายหรือทดลองใหม่');
  }
  if (rejectedCredentials) {
    if (/Too many failed login attempts/i.test(lastFdhMessage)) {
      throw new Error('FDH ล็อกบัญชีชั่วคราวเนื่องจากใส่รหัสผิดเกินจำนวนที่กำหนด กรุณารอ 15 นาที แล้วลองใหม่อีกครั้ง');
    }
    throw new Error(lastFdhMessage ? `FDH แจ้งเตือน: ${lastFdhMessage}` : 'FDH ไม่ยอมรับข้อมูลเข้าสู่ระบบ กรุณาตรวจสอบ username/password และ HCODE');
  }
  if (serviceUnavailable) {
    throw new Error('บริการ FDH API ขัดข้องชั่วคราว กรุณาทดลองใหม่ภายหลัง');
  }
  if (reachedFdh) {
    throw new Error('เชื่อมต่อถึง FDH API ได้ แต่ไม่ได้รับ access token กรุณาตรวจสอบค่าที่บันทึกไว้');
  }
  throw new Error('เชื่อมต่อ FDH API ไม่สำเร็จ กรุณาตรวจสอบ URL และเครือข่ายของเซิร์ฟเวอร์');
};

const getMophClaimToken = async (config: Record<string, unknown>) => {
  const username = String(config.username || '').trim();
  const password = String(config.password || '');
  const hcode = String(config.hcode || '').trim();
  if (!username || !password || !hcode) {
    throw new Error('ยังไม่ได้ตั้งค่า MOPH Claim user/password/hcode');
  }

  const passwordHash = crypto
    .createHmac('sha256', '$jwt@moph#')
    .update(password, 'utf8')
    .digest('hex');
  const tokenUrl = new URL(String(config.tokenUrl || 'https://cvp1.moph.go.th/token'));
  tokenUrl.searchParams.set('Action', 'get_moph_access_token');
  tokenUrl.searchParams.set('user', username);
  tokenUrl.searchParams.set('password_hash', passwordHash);
  tokenUrl.searchParams.set('hospital_code', hcode);

  const response = await fetchWithTimeout(tokenUrl.toString(), { method: 'POST' });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`MOPH token ไม่สำเร็จ: ${text.slice(0, 300)}`);
  }
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed);
    const token = String(json.access_token || json.token || json.jwt || json.data?.token || '').trim();
    if (token) return token;
    throw new Error(String(json.message_th || json.message || 'MOPH token ไม่สำเร็จ'));
  }
  return trimmed;
};

const getMophClaimApiBaseUrl = (config: Record<string, unknown>, testZone?: boolean) => {
  const env = String(config.environment || '').toLowerCase();
  if (testZone || env === 'uat' || env === 'test') {
    return String(config.uatApiBaseUrl || 'https://uat-moph-nhso.inet.co.th').replace(/\/+$/, '');
  }
  return String(config.apiBaseUrl || 'https://claim-nhso.moph.go.th').replace(/\/+$/, '');
};

const postMophClaimJson = async (
  url: string,
  token: string,
  payload: Record<string, unknown>,
) => {
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }
  return { ok: response.ok, status: response.status, json };
};

const normalizeMophRowType = (row: Record<string, unknown>) => {
  const diag = String(row.diag || '').trim().toUpperCase();
  return diag === 'HT' ? 'ht' : 'dm';
};

const normalizeMophVaccineType = (row: Record<string, unknown>) => {
  const type = String(row.type || '').trim().toLowerCase();
  return type === 'dt' ? 'dt' : 'epi';
};

const findInvalidApVaccineRow = (rows: Array<Record<string, unknown>>) => {
  for (const row of rows) {
    const error = validateApVaccineEligibility({
      vaccineCode: row.vaccine_code,
      serviceDate: row.service_date || row.visit_datetime,
      pregNo: row.preg_no,
      ga: row.ga,
    });
    if (error) return { row, error };
  }
  return null;
};

const sendApVaccineValidationError = (
  res: Response,
  invalid: ReturnType<typeof findInvalidApVaccineRow>,
) => {
  if (!invalid) return false;
  const vn = String(invalid.row.vn || '').trim();
  const message = invalid.error.replace(/^Error:/, '');
  res.status(400).json({
    success: false,
    error: `${vn ? `VN ${vn}: ` : ''}${message}`,
    code: 'AP_VACCINE_ELIGIBILITY_FAILED',
  });
  return true;
};

const parseMophDiagnosis = (row: Record<string, unknown>) => {
  const visitDateTime = formatMophVisitDateTime(row.visit_datetime || row.service_date);
  return String(row.diag || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = item.match(/^([A-Z0-9.]+)(?:\(([^)]+)\))?/i);
      return {
        dx_date_time: visitDateTime,
        icd10: match?.[1] || item,
        dx_type: match?.[2] || '1',
      };
    });
};

const formatMophVisitDateTime = (value: unknown) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const normalized = raw.replace('T', ' ');
  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?/);
  if (match) {
    return `${match[1]} ${match[2] || '00:00'}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    const hours = String(parsed.getHours()).padStart(2, '0');
    const minutes = String(parsed.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  }
  return normalized.slice(0, 16);
};

const shouldPersistMophResult = (statusNo: number, message: string) => {
  const normalizedMessage = message.toLowerCase();
  return (
    statusNo === 200 ||
    normalizedMessage.includes("don't have authen_code") ||
    normalizedMessage.includes('dm patient unable to claim') ||
    normalizedMessage.includes('dm patient received service less than 3 months') ||
    normalizedMessage.includes('ht patient unable to claim') ||
    normalizedMessage.includes('vaccine patient unable to claim') ||
    normalizedMessage.includes('dt patient unable to claim') ||
    normalizedMessage.includes('patient not new ht')
  );
};

const extractTokenFromPayload = (payload: unknown): string | null => {
  if (!payload || typeof payload !== 'object') return null;

  const directPayload = payload as Record<string, unknown>;
  const directCandidates = [
    directPayload.access_token,
    directPayload.token,
    directPayload.jwt,
    directPayload.JWT,
    directPayload.jwt_token,
    directPayload.id_token,
    directPayload.Token,
  ];

  for (const candidate of directCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  const nestedData = directPayload.data;
  if (typeof nestedData === 'string' && nestedData.trim()) return nestedData.trim();
  if (nestedData && typeof nestedData === 'object') {
    return extractTokenFromPayload(nestedData);
  }

  return null;
};

const requestFdhAccessToken = async (config: Record<string, unknown>) => {
  const tokenEndpoint = getFdhTokenEndpoint(String(config.tokenUrl || ''));
  const username = String(config.username || '').trim();
  const password = String(config.password || '');
  const hospitalCode = String(config.hcode || '').trim();
  if (!tokenEndpoint) throw new Error('ยังไม่ได้ตั้งค่า Token URL');
  if (!username || !password) throw new Error('ยังไม่ได้ตั้งค่า username/password สำหรับ FDH API');
  if (!/^\d{5}$/.test(hospitalCode)) throw new Error('Hospital Code (HCODE) ต้องเป็นตัวเลข 5 หลัก');

  const failures: string[] = [];
  for (const passwordHash of getPasswordHashCandidates(password)) {
    const query = new URLSearchParams({
      Action: 'get_moph_access_token',
      user: username,
      password_hash: passwordHash,
      hospital_code: hospitalCode,
    });
    try {
      const response = await fetchWithTimeout(`${tokenEndpoint}?${query}`, { method: 'POST' });
      const rawText = await response.text();
      let payload: unknown = {};
      try { payload = rawText ? JSON.parse(rawText) : {}; } catch { payload = {}; }
      const token = extractTokenFromPayload(payload)
        || (!rawText.trim().startsWith('{') && rawText.trim() ? rawText.trim() : null);
      if (response.ok && token) return token;
      const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      failures.push(String(record.Message || record.message || `HTTP ${response.status}`));
    } catch (error) {
      failures.push((error as Error).message);
    }
  }
  throw new Error(`ไม่สามารถขอ FDH token ได้: ${failures.filter(Boolean).join('; ').slice(0, 300)}`);
};

// Enhanced connection test on startup
testDatabaseConnection().then(result => {
  if (result.isConnected) {
    console.log('✅ HOSxP Database Connected Successfully');
    console.log(`📊 Tables: ${result.tableCount}, Recent records: ${result.sampleRecordCount}`);
    console.log(`🔄 Using REAL DATABASE DATA as primary source`);
  } else {
    console.error('❌ HOSxP Database Connection Failed:', result.error);
    console.error('⛔ HOSxP-dependent APIs will report service unavailable until the connection recovers');
  }
});

// API สำหรับดึงข้อมูลตรวจสอบจาก HOSxP - ใช้ข้อมูลจริงเป็นหลัก
app.get('/api/hosxp/checks', async (req, res) => {
  try {
    const { fund, startDate, endDate } = req.query;

    console.log(`🔍 Fetching REAL HOSxP data - Fund: ${fund || 'All'}, Date: ${startDate} to ${endDate}`);

    // ===== ขั้นตอนที่ 1: ลองดึงข้อมูลจริงจากฐานข้อมูล HOSxP =====
    let data = await getCheckData(
      fund as string | undefined,
      startDate as string | undefined,
      endDate as string | undefined
    );

    // ตรวจสอบว่าได้ข้อมูลจริงหรือไม่
    if (Array.isArray(data) && data.length > 0) {
      console.log(`✅ SUCCESS: Got ${data.length} REAL records from HOSxP database`);
    } else {
      console.log(`⚠️ No real data available - trying database connection test...`);

      // ตรวจสอบการเชื่อมต่อฐานข้อมูล
      const dbStatus = await testDatabaseConnection();

      if (dbStatus.isConnected && dbStatus.hasData) {
        console.log('✅ Database connected with data - empty result likely due to date/fund filters');
        // ถ้าฐานข้อมูลเชื่อมต่อได้แต่ไม่มีข้อมูลในช่วงที่กรอง ให้ return array ว่าง
        data = [];
      } else {
        console.error(`❌ Database connection failed: ${dbStatus.error || 'Unknown error'}`);
        return res.status(503).json({
          success: false,
          dataSource: 'HOSxP-Database',
          totalRecords: 0,
          data: [],
          error: 'ไม่สามารถเชื่อมต่อฐานข้อมูล HOSxP ได้ กรุณาลองใหม่ภายหลัง',
        });
      }
    }
    // ===== ขั้นตอนที่ 3: เพิ่มสถานะให้ทุกรายการ =====
    const dataWithStatus = data.map((record: Record<string, unknown>) => {
      // Enhanced validation for real data
      const hasHN = record.hn && String(record.hn).trim().length > 0;
      const hasVN = record.vn && String(record.vn).trim().length > 0;
      const hasPatientName = record.patientName && String(record.patientName).trim().length > 0;
      const hasPrice = record.price && Number(record.price) > 0;
      const hasFund = record.fund && String(record.fund).trim().length > 0;
      const hasServiceDate = record.serviceDate && String(record.serviceDate).trim().length > 0;

      const isIPD = record.serviceType === 'ผู้ป่วยใน';

      const issues: string[] = [];
      if (!hasHN) issues.push('ขาด HN');
      if (!hasVN) issues.push('ขาด VN');
      if (!hasPatientName) issues.push('ขาดชื่อผู้ป่วย');
      if (!hasFund) issues.push('ขาดข้อมูลกองทุน');
      if (!hasServiceDate) issues.push('ขาดวันที่บริการ');

      // ตรวจสอบราคาเฉพาะ OPD
      if (!isIPD && !hasPrice) {
        issues.push('ขาดข้อมูลราคา');
      }
      const rec = record as any;
      if (hasDrugpWithoutDrugItems(rec)) {
        issues.push('ส่งยาไปรษณีย์ (DRUGP) ต้องมีรายการยา');
      }
      const isUCS = isPpServiceRight(rec);
      const isLGO = isLgoRight(rec);
      const isOFC_CSCD_LGO = isOfcLgoRight(rec);
      const mainDiag = String(rec.main_diag || '');
      const fundName = String(rec.fund || '');

      const dialysisRegex = new RegExp(businessRules.diagnosis_patterns.dialysis_regex);
      const hasFerrokidSignal = isTruthyFlag(rec.has_ferrokid) || (
        isTruthyFlag(rec.ferrokid_age_eligible) &&
        (isTruthyFlag(rec.has_ferrokid_med) || isTruthyFlag(rec.has_ferrokid_diag))
      );

      const isSpecialFund = !isIPD && (
        rec.has_anc_diag || rec.has_anc_adp ||
        rec.has_cx_diag || rec.has_cx_adp ||
        rec.has_fp_diag || rec.has_fp_adp ||
        rec.has_pp_diag || rec.has_pp_adp ||
        rec.has_preg_lab || rec.has_preg_item ||
        rec.has_pal_diag || rec.has_pal_adp ||
        rec.has_herb || rec.has_telmed || rec.has_drugp ||
        rec.has_instrument || rec.has_knee_oper ||
        rec.has_fpg || rec.has_chol || rec.has_anemia || rec.has_iron ||
        hasFerrokidSignal ||
        rec.fpg_age_eligible || rec.has_fpg_adp || rec.has_fpg_lab || rec.has_fpg_diag ||
        rec.chol_age_eligible || rec.has_chol_adp || rec.has_chol_lab || rec.has_chol_diag ||
        rec.anemia_age_eligible || rec.has_anemia_adp || rec.has_anemia_lab || rec.has_anemia_diag ||
        rec.iron_age_eligible || rec.has_iron_adp || rec.has_iron_diag ||
        rec.has_upt || rec.has_anc_visit || rec.has_anc_us || rec.has_anc_lab1 || rec.has_anc_lab2 ||
        rec.has_anc_dental_exam || rec.has_anc_dental_clean ||
        rec.has_post_care || rec.has_post_supp || rec.has_fluoride ||
        rec.has_fp_pill || rec.has_fp_condom ||
        rec.has_chemo_diag || rec.has_hepc_diag || rec.has_rehab_diag || rec.has_crrt_diag ||
        rec.has_robot_item || rec.has_proton_diag || rec.has_cxr_item || rec.has_clopidogrel ||
        dialysisRegex.test(mainDiag) ||
        rec.project_code === businessRules.project_codes.er_emergency ||
        fundName.includes('ฉุกเฉิน') ||
        fundName.endsWith('AE') ||
        fundName.includes('OP Refer')
      );

      const isBillable = !isIPD && (isOFC_CSCD_LGO || (isUCS && isSpecialFund));
      const hasCloseEp = !!rec.has_close_ep;
      const hasAuthenPp = !!rec.has_authen_pp;
      const palliativeAuthenReady = !isIPD && hasPalliativeAuthenReady(rec);

      // สิทธิ OFC/CSCD ไม่ต้องปิดสิทธิ EP; สิทธิ LGO และบัตรทอง (UCS) กองทุนพิเศษต้องปิดสิทธิ EP ก่อนส่งออก
      const requiresCloseEp = !isIPD && (isLGO || (isUCS && isSpecialFund && !palliativeAuthenReady));
      if (requiresCloseEp && !hasCloseEp) {
        issues.push('ยังไม่ปิดสิทธิ (EP)');
      }

      const isComplete = issues.length === 0;

      return {
        ...record,
        opd_pre_audit: buildOpdPreAuditResult({
          ...record,
          has_close: hasCloseEp ? 1 : 0,
          is_special_fund: isSpecialFund ? 1 : 0,
          requires_close_ep: requiresCloseEp ? 1 : 0,
          palliative_authen_ready: palliativeAuthenReady ? 1 : 0,
        }),
        status: isComplete ? 'ready' : 'pending',
        isBillable,
        issues: issues,
        has_authen: hasAuthenPp ? 1 : 0,
        has_close: hasCloseEp ? 1 : 0,
        fdh_status_label: hasCloseEp
          ? 'ปิดสิทธิแล้ว (EP)'
          : isLGO
            ? 'รอปิดสิทธิ (EP)'
            : isOFC_CSCD_LGO
              ? 'พร้อมส่ง (เบิกตรง/OFC)'
              : hasAuthenPp
                ? 'มี Authen (PP)'
                : 'ยังไม่มีสถานะ FDH',
        _dataSource: 'HOSxP-Database'
      };
    });

    // ===== ขั้นตอนที่ 4: ส่งผลลัพธ์พร้อมข้อมูลการทำงาน =====
    const responseData = {
      success: true,
      dataSource: 'HOSxP-Database',
      totalRecords: dataWithStatus.length,
      filters: {
        fund: fund || 'ทั้งหมด',
        startDate: startDate || null,
        endDate: endDate || null
      },
      data: dataWithStatus,
      timestamp: new Date().toISOString()
    }; console.log(`✅ RESPONSE: ${dataWithStatus.length} records from HOSxP database`);
    res.json(responseData);
  } catch (error) {
    console.error('Error fetching checks:', error);
    res.status(503).json({
      success: false,
      dataSource: 'HOSxP-Database',
      totalRecords: 0,
      data: [],
      error: 'ไม่สามารถอ่านข้อมูล HOSxP ได้ กรุณาลองใหม่ภายหลัง',
    });
  }
});

// API สำหรับดึงข้อมูลรายการใบเสร็จจาก opitemrece (ข้อมูลจริง)
app.get('/api/hosxp/receipt/:vn', async (req, res) => {
  try {
    const { vn } = req.params;
    console.log(`🧾 Fetching REAL receipt items for VN: ${vn} from opitemrece table`);
    // ดึงข้อมูลจาก opitemrece table โดยตรง
    const receiptItems = await getReceiptItems(vn, typeof req.query.an === 'string' ? req.query.an.trim() || undefined : undefined); if (Array.isArray(receiptItems) && receiptItems.length > 0) {
      console.log(`✅ Found ${receiptItems.length} receipt items from opitemrece with s_drugitems mapping`);

      // คำนวณสถิติเชิงลึก
      const totalItems = receiptItems.length;
      const totalAmount = receiptItems.reduce((sum, item) => {
        const itemSum = Number(item.sum_price) || Number(item.qty) * Number(item.unitprice) || 0;
        return sum + itemSum;
      }, 0);

      // สถิติการเบิก/เคลม
      const nhsoClaimableItems = receiptItems.filter(item => item.has_nhso_adp === 1).length;
      const tmltClaimableItems = receiptItems.filter(item => item.has_tmlt === 1).length;
      const ttmtClaimableItems = receiptItems.filter(item => item.has_ttmt === 1).length;

      // สถิติตามประเภทรายการ
      const drugItems = receiptItems.filter(item =>
        String(item.item_type).includes('ยา')
      ).length;
      const labItems = receiptItems.filter(item =>
        String(item.item_type).includes('การตรวจ')
      ).length;
      const serviceItems = receiptItems.filter(item =>
        String(item.item_type).includes('บริการ')
      ).length;

      res.json({
        success: true,
        dataSource: 'opitemrece+s_drugitems',
        vn: vn,
        totalItems: totalItems,
        totalAmount: totalAmount,
        statistics: {
          byClaimType: {
            nhsoAdp: nhsoClaimableItems,
            tmlt: tmltClaimableItems,
            ttmt: ttmtClaimableItems,
            nhsoAdpPercentage: totalItems > 0 ? Math.round((nhsoClaimableItems / totalItems) * 100) : 0,
            tmltPercentage: totalItems > 0 ? Math.round((tmltClaimableItems / totalItems) * 100) : 0,
            ttmtPercentage: totalItems > 0 ? Math.round((ttmtClaimableItems / totalItems) * 100) : 0
          },
          byItemType: {
            drugs: drugItems,
            lab: labItems,
            services: serviceItems
          }
        },
        items: receiptItems,
        timestamp: new Date().toISOString()
      });
    } else {
      console.log(`⚠️ No receipt items found for VN: ${vn}`);
      res.json({
        success: false,
        dataSource: 'opitemrece-table',
        vn: vn,
        totalItems: 0,
        totalAmount: 0,
        items: [],
        message: `ไม่พบรายการใบเสร็จสำหรับ VN: ${vn}`,
        timestamp: new Date().toISOString()
      });
    }
  } catch (error) {
    console.error('Error fetching receipt items:', error);
    res.status(500).json({
      success: false,
      error: 'เกิดข้อผิดพลาดในการดึงข้อมูลใบเสร็จ',
      vn: req.params.vn
    });
  }
});

// API สำหรับดึงข้อมูลการวินิจฉัยและหัตถการ
app.get('/api/hosxp/visit/:vn/diags', async (req, res) => {
  try {
    const { vn } = req.params;
    console.log(`🩺 Fetching diags and procedures for VN: ${vn}`);
    const { getDiagsAndProcedures } = await import('./db.js');
    const data = await getDiagsAndProcedures(vn, typeof req.query.an === 'string' ? req.query.an.trim() || undefined : undefined);

    res.json({
      success: true,
      data,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching diags and procedures:', error);
    res.status(500).json({
      success: false,
      error: 'เกิดข้อผิดพลาดในการดึงข้อมูลวินิจฉัยและหัตถการ'
    });
  }
});

// API สำหรับดึงข้อมูลยาและการรักษา
app.get('/api/hosxp/prescriptions/:vn', async (req, res) => {
  try {
    const { vn } = req.params;
    console.log(`📊 Fetching REAL prescriptions for VN: ${vn}`);

    // Always fetch from database
    const prescriptions = await getDrugPrices(vn, typeof req.query.an === 'string' ? req.query.an.trim() || undefined : undefined);

    console.log(`✅ Returning ${prescriptions.length} prescription items`);
    res.json(prescriptions);
  } catch (error) {
    console.error('Error fetching prescriptions:', error);
    // Return empty array on error, don't use mock fallback
    res.status(500).json([]);
  }
});

app.get('/api/hosxp/visit-items/:vn', async (req, res) => {
  try {
    const { vn } = req.params;
    const items = await getVisitChargeItems(vn, typeof req.query.an === 'string' ? req.query.an.trim() || undefined : undefined);
    res.json(items);
  } catch (error) {
    console.error('Error fetching visit charge items:', error);
    res.status(500).json({ error: 'ไม่สามารถอ่านรายการค่าใช้จ่ายของ visit ได้' });
  }
});

// API สำหรับดึงข้อมูลค่าบริการ ADP Code
app.get('/api/hosxp/services/:vn', async (req, res) => {
  try {
    const { vn } = req.params;
    console.log(`🏥 Fetching REAL ADP services for VN: ${vn}`);

    // Always try to fetch from database first
    const services = await getServiceADPCodes(vn, typeof req.query.an === 'string' ? req.query.an.trim() || undefined : undefined);

    console.log(`✅ Returning ${services.length} ADP service items`);
    res.json(services);
  } catch (error) {
    console.error('Error fetching ADP services:', error);
    res.json([]);
  }
});

// API สำหรับดึงข้อมูลผู้ป่วย
app.get('/api/hosxp/patients/:hn', async (req, res) => {
  try {
    const { hn } = req.params;
    const patient = await getPatientData(hn);

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    res.json({
      ...patient,
    });
  } catch (error) {
    console.error('Error fetching patient:', error);
    res.status(503).json({ success: false, error: 'ไม่สามารถอ่านข้อมูลผู้ป่วยจาก HOSxP ได้' });
  }
});

// API สำหรับดึงข้อมูล IPD
app.get('/api/hosxp/ipd-list', async (req, res) => {
  try {
    const { startDate, endDate, statusFilter } = req.query;
    console.log(`🛏️ Fetching IPD List: ${startDate} to ${endDate}, Status: ${statusFilter || 'All'}`);
    const { getEligibleIPD } = await import('./db.js');
    const [data, storedLosRules] = await Promise.all([
      getEligibleIPD(startDate as string, endDate as string, statusFilter as string),
      getAppSetting<unknown>(IPD_LOS_SETTINGS_KEY),
    ]);
    const losRules = storedLosRules == null ? DEFAULT_IPD_LOS_RULES : normalizeIpdLosRules(storedLosRules);
    const enrichedData = data.map((row: Record<string, unknown>) => {
      const diagnoses = String(row.diagnosis_codes || '').split(',').map((code) => code.trim()).filter(Boolean);
      const procedures = String(row.or_codes || '').split(',').map((code) => code.trim()).filter(Boolean);
      const admissionAt = row.admDate ? `${row.admDate} ${row.regTime || '00:00:00'}` : '';
      const dischargeAt = row.dchdate ? `${row.dchdate} ${row.dchTime || '00:00:00'}` : '';
      const preAudit = evaluateIpdPreAudit({
        diagnoses,
        procedures,
        principalDiagnosis: row.pdx,
        sex: row.sex,
        ageDays: row.ageDays,
        wardName: row.ward,
        hasTamiflu: row.hasTamiflu,
        hasInfluenzaTest: row.hasInfluenzaTest,
        hasCtScan: row.hasCtScan,
        hasReferral: row.hasReferral,
        admissionAt,
        dischargeAt,
        previousDischargeAt: row.previousDischargeAt,
        includeDocumentAudit: true,
      });
      const exportIssues: string[] = [];
      if (isWaitingOfcApprove(row)) exportIssues.push('รอ Approve code OFC — นำเข้าและบันทึกรหัสก่อนส่งออก');
      if (!row.dchdate) exportIssues.push('ยังไม่จำหน่าย');
      if (!String(row.pdx || '').trim()) exportIssues.push('ไม่พบ Principal diagnosis');
      if (Number(row.totalPrice || 0) <= 0) exportIssues.push('ไม่พบยอดค่าใช้จ่าย');
      if (preAudit.status === 'risk' && String(row.audit_status || '').toUpperCase() !== 'AUDITED') {
        exportIssues.push(`ติดความเสี่ยง Pre-audit ${preAudit.riskCount} จุด (ต้องตรวจชาร์ตก่อน)`);
      }
      return {
        ...row,
        ...assessIpdLos(row.pdx, row.los, losRules),
        pre_audit: preAudit,
        export_ready: exportIssues.length === 0,
        export_issues: exportIssues,
      };
    });
    res.json({ success: true, data: enrichedData });
  } catch (error) {
    console.error('Error fetching IPD list:', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
});

// API สำหรับลบรายการค่าบริการ WALKIN ออกจากผู้ป่วยใน (opitemrece) ทันที
app.post('/api/hosxp/ipd/clean-walkin', async (req, res) => {
  try {
    const { deleteIpdWalkinFees } = await import('./ipdWalkinClean.js');
    const connection = await getUTFConnection();
    try {
      const result = await deleteIpdWalkinFees(connection, {
        ans: Array.isArray(req.body?.ans) ? req.body.ans : undefined,
        vns: Array.isArray(req.body?.vns) ? req.body.vns : undefined,
        startDate: req.body?.startDate ? String(req.body.startDate) : undefined,
        endDate: req.body?.endDate ? String(req.body.endDate) : undefined,
        actor: String((req as any).authUser?.username || 'clean_walkin_endpoint'),
      });
      return res.json({ success: true, data: result });
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error('Error cleaning IPD walkin fees:', error);
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/fdh/ipd/authen/sync', async (req, res) => {
  try {
    const startDate = String(req.body?.startDate || '').trim();
    const endDate = String(req.body?.endDate || '').trim();
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุช่วงวันที่ Admit/D/C' });
    }
    const authenConfig = await getResolvedNhsoAuthenConfig();
    const token = String(authenConfig.token || '').trim();
    if (!token) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า NHSO Token สำหรับตรวจ Authen Code' });
    }
    const summary = await syncNhsoIpdAuthenCodes({
      token,
      baseUrl: String(authenConfig.apiBaseUrl || '').trim(),
      hospitalCode: await getResolvedHospitalCode(),
      startDate,
      endDate,
      maxDays: 31,
      force: Boolean(req.body?.force),
      fundCodes: ['UCS', 'LGO', 'WEL'],
    });
    if (summary.updated > 0) clearCache();
    return res.json({ success: true, summary });
  } catch (error) {
    console.error('Error auto-syncing FDH IPD Authen Code:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจ Authen Code ผู้ป่วยในจาก API ไม่สำเร็จ',
    });
  }
});

// API สำหรับดึงข้อมูลรายกองทุน
app.get('/api/hosxp/specific-funds', async (req, res) => {
  try {
    const { fundType, startDate, endDate } = req.query;
    if (!fundType || !startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'Missing parameters' });
    }
    const user = (req as AuthenticatedRequest).authUser;
    const requestedFund = String(fundType);
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions)
      && !user.fund_permissions.includes(requestedFund)) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนที่เลือก' });
    }
    console.log(`🔍 Fetching Specific Fund Data: ${fundType} from ${startDate} to ${endDate}`);
    const { getSpecificFundData } = await import('./db.js');
    const data = await getSpecificFundData(fundType as string, startDate as string, endDate as string);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching specific fund data:', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
});

app.delete('/api/hosxp/palliative-diagnoses/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (req.body?.confirmRemovePalliativeDiagnosis !== true) {
      return res.status(400).json({ success: false, error: 'กรุณายืนยันการลบ Diagnosis Palliative' });
    }
    const result = await deleteNonQualifyingPalliativeDiagnoses(vn, {
      userId: req.authUser?.id,
      username: req.authUser?.username,
    });
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to remove non-qualifying palliative diagnoses:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ลบ Diagnosis Palliative ไม่สำเร็จ',
    });
  }
});

app.delete('/api/hosxp/palliative-items/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (req.body?.confirmRemovePalliativeItems !== true) {
      return res.status(400).json({
        success: false,
        error: 'กรุณายืนยันการลบ Diagnosis และรายการบริการ Palliative',
      });
    }
    const result = await deleteNonQualifyingPalliativeItems(vn, {
      userId: req.authUser?.id,
      username: req.authUser?.username,
    });
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to remove non-qualifying palliative items:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ลบรายการ Palliative ไม่สำเร็จ',
    });
  }
});

app.patch('/api/hosxp/palliative-home-visit/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (req.body?.confirmActualHomeVisit !== true) {
      return res.status(400).json({ success: false, error: 'กรุณายืนยันว่า visit นี้มีการเยี่ยมบ้านจริง' });
    }
    const result = await markPalliativeVisitAsHomeVisit(vn, {
      userId: req.authUser?.id,
      username: req.authUser?.username,
    });
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to mark palliative visit as home visit:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ปรับประเภท visit เป็นเยี่ยมบ้านไม่สำเร็จ',
    });
  }
});

// API รายการที่สามารถกู้คืนรหัสวินิจฉัยสำหรับผู้ป่วยที่ได้รับยากลุ่มมอร์ฟีน
app.get('/api/hosxp/palliative-morphine-restorable', async (req, res) => {
  try {
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : undefined;
    const data = await getPalliativeMorphineRestorableVisits({ startDate, endDate });
    return res.json({ success: true, data, count: data.length });
  } catch (error) {
    console.error('Unable to get restorable palliative morphine visits:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถอ่านรายการกู้คืนมอร์ฟีนได้',
    });
  }
});

// API กู้คืนรหัสวินิจฉัยสำหรับผู้ป่วยที่ได้รับยากลุ่มมอร์ฟีนราย Visit
app.post('/api/hosxp/palliative-morphine-restore/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const result = await restorePalliativeMorphineVisit(vn, {
      userId: req.authUser?.id,
      username: req.authUser?.username,
    });
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to restore palliative morphine visit:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'กู้คืนรหัสวินิจฉัยมอร์ฟีนไม่สำเร็จ',
    });
  }
});

// API กู้คืนรหัสวินิจฉัยสำหรับผู้ป่วยที่ได้รับยากลุ่มมอร์ฟีนแบบกลุ่ม (Batch)
app.post('/api/hosxp/palliative-morphine-restore-batch', async (req: AuthenticatedRequest, res) => {
  try {
    const vns = Array.isArray(req.body?.vns) ? req.body.vns : [];
    if (vns.length === 0) return res.status(400).json({ success: false, error: 'กรุณาระบุรายการ VN ที่ต้องการกู้คืน' });
    const result = await batchRestorePalliativeMorphineVisits(vns, {
      userId: req.authUser?.id,
      username: req.authUser?.username,
    });
    clearCache();
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error('Unable to batch restore palliative morphine visits:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'กู้คืนกลุ่มรหัสวินิจฉัยมอร์ฟีนไม่สำเร็จ',
    });
  }
});

app.get('/api/hosxp/knee-oppp-completion/:vn', async (req, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const assessment = await previewKneeOpppCompletion(vn);
    return res.json({ success: true, assessment });
  } catch (error) {
    console.error('Unable to preview knee OPPP completion:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจความครบถ้วนพอกเข่าไม่สำเร็จ',
    });
  }
});

app.get('/api/hosxp/knee-oppp-providers', async (_req, res) => {
  try {
    return res.json({ success: true, data: await getKneeOpppProviders() });
  } catch (error) {
    console.error('Unable to load knee OPPP providers:', error);
    return res.status(500).json({ success: false, error: 'ไม่สามารถอ่านรายชื่อผู้ให้บริการแพทย์แผนไทยได้' });
  }
});

app.post('/api/hosxp/knee-oppp-completion/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const result = await completeKneeOpppVisit(vn, {
      id: req.authUser?.id,
      name: req.authUser?.display_name || req.authUser?.username,
    }, req.body?.confirmClinicalEvidence === true, {
      createMissingService: req.body?.createMissingService === true,
      providerId: req.body?.providerId == null ? null : Number(req.body.providerId),
    });
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete knee OPPP data:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เพิ่มข้อมูลพอกเข่าไม่สำเร็จ',
    });
  }
});

app.get('/api/hosxp/anc-dental-completion/:kind/:vn', async (req, res) => {
  try {
    const kind = String(req.params.kind || '').trim();
    const vn = String(req.params.vn || '').trim();
    if (!isAncDentalServiceKind(kind)) return res.status(400).json({ success: false, error: 'ประเภทบริการ ANC ทันตกรรมไม่ถูกต้อง' });
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    return res.json({ success: true, assessment: await previewAncDentalCompletion(kind, vn) });
  } catch (error) {
    console.error('Unable to preview ANC dental completion:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจความครบถ้วน ANC ทันตกรรมไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/anc-dental-completion/:kind/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const kind = String(req.params.kind || '').trim();
    const vn = String(req.params.vn || '').trim();
    if (!isAncDentalServiceKind(kind)) return res.status(400).json({ success: false, error: 'ประเภทบริการ ANC ทันตกรรมไม่ถูกต้อง' });
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const result = await completeAncDentalVisit(kind, vn, {
      id: req.authUser?.id,
      name: req.authUser?.display_name || req.authUser?.username,
    }, req.body?.confirmClinicalEvidence === true);
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete ANC dental data:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติมข้อมูล ANC ทันตกรรมไม่สำเร็จ',
    });
  }
});

app.post('/api/admin/system-update/rollback', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const targetCommit = String(req.body?.targetCommit || '').trim();
    const actor = String(req.authUser?.username || 'admin');
    const data = await startSystemRollback(targetCommit, actor);
    return res.status(202).json({ success: true, data });
  } catch (error) {
    console.error('System rollback start failed:', error);
    const message = error instanceof Error ? error.message : 'เริ่มย้อนเวอร์ชันไม่สำเร็จ';
    const status = /กำลังทำงาน|ใช้งานเวอร์ชันนี้/.test(message) ? 409 : 400;
    return res.status(status).json({ success: false, error: message });
  }
});

app.get('/api/hosxp/herbal-diagnosis-completion/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('herb')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนสมุนไพร' });
    }
    return res.json({ success: true, assessment: await previewHerbalDiagnosisCompletion(vn) });
  } catch (error) {
    console.error('Unable to preview herbal diagnosis completion:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจข้อมูลยาสมุนไพรไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/herbal-diagnosis-completion/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('herb')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนสมุนไพร' });
    }
    const result = await completeHerbalDiagnoses(
      vn,
      Array.isArray(req.body?.diagnosisCodes) ? req.body.diagnosisCodes.map(String) : [],
      { id: user?.id, name: user?.display_name || user?.username },
      req.body?.confirmClinicalEvidence === true,
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete herbal diagnoses:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติม Diagnosis ยาสมุนไพรไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/fpg-screening-completion/bulk', async (req: AuthenticatedRequest, res) => {
  try {
    const vns = Array.isArray(req.body?.vns) ? req.body.vns.map((v: unknown) => String(v || '').trim()).filter((v: string) => /^\d{1,13}$/.test(v)) : [];
    if (vns.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการ VN ที่ถูกต้องสำหรับเติมข้อมูล' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('fpg_screening')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนคัดกรองเบาหวาน' });
    }
    const result = await completeFpgScreeningVisitsBulk(
      vns,
      { id: user?.id, name: user?.display_name || user?.username },
      { diagCode: req.body?.diagCode },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to bulk complete FPG screening visits:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติมข้อมูลคัดกรองเบาหวานอัตโนมัติไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/fpg-screening-completion/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('fpg_screening')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนคัดกรองเบาหวาน' });
    }
    const result = await completeFpgScreeningVisit(
      vn,
      { id: user?.id, name: user?.display_name || user?.username },
      { diagCode: req.body?.diagCode },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete FPG screening visit:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติมข้อมูลคัดกรองเบาหวานอัตโนมัติไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/ppfs-screening-completion/:fundType/bulk', async (req: AuthenticatedRequest, res) => {
  try {
    const fundType = String(req.params.fundType || '').trim();
    if (!isPpfsCompletionFundType(fundType)) {
      return res.status(400).json({ success: false, error: 'ไม่รองรับการเติมข้อมูลอัตโนมัติสำหรับกองทุนนี้' });
    }
    const vns = Array.isArray(req.body?.vns)
      ? req.body.vns.map((v: unknown) => String(v || '').trim()).filter((v: string) => /^\d{8,15}$/.test(v))
      : [];
    if (vns.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการ VN ที่ถูกต้องสำหรับเติมข้อมูล' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes(fundType)) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนที่เลือก' });
    }
    const result = await completePpfsScreeningVisitsBulk(
      fundType,
      vns,
      { id: user?.id, name: user?.display_name || user?.username },
      { diagCode: req.body?.diagCode, adpCode: req.body?.adpCode },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to bulk complete PPFS screening visits:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติมข้อมูลอัตโนมัติไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/ppfs-screening-completion/:fundType/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const fundType = String(req.params.fundType || '').trim();
    if (!isPpfsCompletionFundType(fundType)) {
      return res.status(400).json({ success: false, error: 'ไม่รองรับการเติมข้อมูลอัตโนมัติสำหรับกองทุนนี้' });
    }
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{8,15}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes(fundType)) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนที่เลือก' });
    }
    const result = await completePpfsScreeningVisit(
      fundType,
      vn,
      { id: user?.id, name: user?.display_name || user?.username },
      { diagCode: req.body?.diagCode, adpCode: req.body?.adpCode },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete PPFS screening visit:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'เติมข้อมูลอัตโนมัติไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/change-right-completion/bulk', async (req: AuthenticatedRequest, res) => {
  try {
    const vns = Array.isArray(req.body?.vns) ? req.body.vns.map((v: unknown) => String(v || '').trim()).filter((v: string) => /^\d{1,13}$/.test(v)) : [];
    if (vns.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการ VN ที่ถูกต้องสำหรับแก้ไขข้อมูลเปลี่ยนสิทธิทันที' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('change_right')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนเปลี่ยนสิทธิทันที' });
    }
    const result = await completeChangeRightVisitsBulk(
      vns,
      { id: user?.id, name: user?.display_name || user?.username },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to bulk complete CHANGE_RIGHT visits:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'แก้ไขข้อมูลเปลี่ยนสิทธิทันทีอัตโนมัติไม่สำเร็จ',
    });
  }
});

app.post('/api/hosxp/change-right-completion/:vn', async (req: AuthenticatedRequest, res) => {
  try {
    const vn = String(req.params.vn || '').trim();
    if (!/^\d{1,13}$/.test(vn)) return res.status(400).json({ success: false, error: 'รูปแบบ VN ไม่ถูกต้อง' });
    const user = req.authUser;
    if (user && !(user.is_admin || user.group_is_admin)
      && Array.isArray(user.fund_permissions) && !user.fund_permissions.includes('change_right')) {
      return res.status(403).json({ success: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงกองทุนเปลี่ยนสิทธิทันที' });
    }
    const result = await completeChangeRightVisit(
      vn,
      { id: user?.id, name: user?.display_name || user?.username },
      { nhsoRightConfirmed: req.body?.nhsoRightConfirmed === true },
    );
    clearCache();
    return res.json({ success: true, result });
  } catch (error) {
    console.error('Unable to complete CHANGE_RIGHT visit:', error);
    return res.status(422).json({
      success: false,
      error: error instanceof Error ? error.message : 'แก้ไขข้อมูลเปลี่ยนสิทธิทันทีอัตโนมัติไม่สำเร็จ',
    });
  }
});
// มอนิเตอร์โอกาสรายได้: แยกยอดค่าบริการ ยอดเคลม และยอดรับจริง
// พร้อมชี้รายการที่ต้องตรวจเวชระเบียน โดยไม่สรุปว่า "ยอดต่ำ = ลงข้อมูลผิด"
app.get('/api/hosxp/revenue-opportunity-monitor', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ startDate และ endDate รูปแบบ YYYY-MM-DD' });
    }
    if (startDate > endDate) {
      return res.status(400).json({ success: false, error: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' });
    }
    const { getRevenueOpportunitySourceRows, getSpecificFundData } = await import('./db.js');
    const [palliativeRows, instrumentRows, focusedRows] = await Promise.all([
      getSpecificFundData('palliative', startDate, endDate),
      getSpecificFundData('instrument', startDate, endDate),
      getRevenueOpportunitySourceRows(startDate, endDate),
    ]);
    const data = buildRevenueOpportunityMonitor({
      startDate,
      endDate,
      palliativeRows,
      instrumentRows,
      opdRows: focusedRows.opdRows,
      ipdRows: focusedRows.ipdRows,
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error building revenue opportunity monitor:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถวิเคราะห์โอกาสรายได้จากฐานข้อมูลได้' });
  }
});

// API สำหรับดึงข้อมูลรายละเอียดชาร์ต IPD
app.get('/api/hosxp/ipd-chart', async (req, res) => {
  try {
    const { an } = req.query;
    if (!an) return res.status(400).json({ success: false, error: 'Missing an parameter' });

    console.log(`📋 Fetching IPD Chart details for AN: ${an}`);
    const { getIPDChartDetails } = await import('./db.js');
    const data = await getIPDChartDetails(an as string);
    if (!data) return res.status(404).json({ success: false, error: 'Cannot fetch chart data' });

    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching IPD Chart details:', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
});

// Audit events are append-only; identity comes from the authenticated session.
app.post('/api/hosxp/audit', express.json(), async (req, res) => {
  const actor = (req as AuthenticatedRequest).authUser?.username;
  if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
  const { appendIpdAudit, validateIpdAudit } = await import('./ipdAuditService.js');
  try { validateIpdAudit(req.body || {}, actor); }
  catch { return res.status(400).json({ success: false, error: 'ข้อมูลการตรวจสอบไม่ถูกต้อง' }); }
  try { res.json(await appendIpdAudit(req.body, actor)); }
  catch { res.status(500).json({ success: false, error: 'บันทึกประวัติการตรวจสอบไม่สำเร็จ' }); }
});

// API สำหรับดึงข้อมูล Visit ที่เข้าข่ายเบิก FDH
app.all('/api/hosxp/eligible-visits', async (req, res) => {
  try {
    const startDate = (req.method === 'POST' ? req.body?.startDate : req.query.startDate) as string | undefined;
    const endDate = (req.method === 'POST' ? req.body?.endDate : req.query.endDate) as string | undefined;
    const fund = (req.method === 'POST' ? req.body?.fund : req.query.fund) as string | undefined;
    const rawVns = req.method === 'POST' ? (req.body?.vns || req.body?.targetVns) : req.query.vns;
    const targetVns = typeof rawVns === 'string'
      ? rawVns.split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(rawVns)
      ? rawVns.map(String).map((s) => s.trim()).filter(Boolean)
      : [];

    console.log(`🔍 Checking FDH eligibility (${req.method}) - Dates: ${startDate} to ${endDate}, Fund: ${fund || 'All'}, Targets: ${targetVns.length} VNs`);

    let data: Record<string, unknown>[] = [];
    if (targetVns.length > 0) {
      data = await getEligibleVisits(
        startDate as string,
        endDate as string,
        fund as string,
        false,
        targetVns
      );
    } else {
      // Try real database first
      data = await getVisitsCached(
        startDate as string,
        endDate as string,
        fund as string
      );
    }

    if (!Array.isArray(data) || data.length === 0) {
      console.log(`⚠️ No eligible visits found for the given criteria.`);
      data = []; // Ensure data is an empty array if nothing found
    } else {
      console.log(`✅ Found ${data.length} eligible visits (from cache or database).`);
    }
    const enrichedData = data.map((item: any) => {
      const issues: string[] = [];
      const serviceType = item.an ? 'ผู้ป่วยใน' : 'ผู้ป่วยนอก';

      const dialysisRegex = new RegExp(businessRules.diagnosis_patterns.dialysis_regex);

      // Smart Check logic based on 6 core conditions from manual
      if (!item.has_cid) issues.push('ER101: ขาดเลข CID หรือ CID ไม่ถูกต้อง');
      if (!item.has_diagnosis) issues.push('ER102: ขาดรหัสวินิจฉัย (ICD-10)');

      // ผู้ป่วยใน ไม่ต้องตรวจสอบราคาในหน้านี้ (เพราะเป็นระบบ OPD)
      if (!item.an && !item.has_receipt) {
        issues.push('ER103: ขาดข้อมูลค่าบริการหรือราคาเป็น 0');
      }

      const hasCloseEp = !!item.has_close;

      if (!item.fund || item.fund === 'สิทธิว่าง') issues.push('ER105: ไม่ระบุสิทธิ์การรักษา');

      // Additional MDS (Minimal Data Set) checks
      if (!item.serviceDate) issues.push('ER106: ขาดวันที่รับบริการ');
      if (!item.vn) issues.push('ER107: ขาดเลขที่บริการ (VN)');

      // --- 8 Special Fund Checks (ก้อนเงินพิเศษ) ---
      // ... (Rest of the special fund checks)
      if (item.has_anc_diag && !item.has_anc_adp) issues.push('ER201: ตรวจพบรหัส ANC แต่ขาดรายการค่าบริการเบิก');
      if (!item.has_anc_diag && item.has_anc_adp) issues.push('ER202: มีรายการเบิก ANC แต่ขาดรหัสวินิจฉัย (ICD-10)');
      if (item.has_cx_diag && !item.has_cx_adp) issues.push('ER203: ตรวจพบรหัส CA Cervix แต่ขาดรายการค่าบริการเบิก');
      if (!item.has_cx_diag && item.has_cx_adp) issues.push('ER204: มีรายการเบิก CA Cervix แต่ขาดรหัสวินิจฉัย (ICD-10)');
      if (item.has_fp_diag && !item.has_fp_adp) issues.push('ER205: ตรวจพบรหัสคุมกำเนิดแต่ขาดรายการค่าบริการเบิก');
      if (!item.has_fp_diag && item.has_fp_adp) issues.push('ER206: มีรายการเบิกคุมกำเนิดแต่ขาดรหัสวินิจฉัย (ICD-10)');
      if (item.has_pp_diag && !item.has_pp_adp) issues.push('ER207: ตรวจพบรหัสหลังคลอดแต่ขาดรายการค่าบริการเบิก');
      if (!item.has_pp_diag && item.has_pp_adp) issues.push('ER208: มีรายการเบิกหลังคลอดแต่ขาดรหัสวินิจฉัย (ICD-10)');
      if (item.has_preg_lab && !item.has_preg_item) issues.push('ER209: ตรวจพบ Lab ตรวจครรภ์แต่ขาดรหัสเบิกจ่าย สปสช.');
      if (!item.has_preg_lab && item.has_preg_item) issues.push('ER210: มีรหัสเบิกตรวจครรภ์แต่ขาดข้อมูลการส่ง Lab');
      if (item.has_knee_oper && (item.age_y || 0) < 40) issues.push('ER211: ตรวจพบการพอกเข่าแต่อายุไม่ถึงเกณฑ์ (40 ปี)');
      if (item.has_pal_diag && !item.has_pal_adp) issues.push('ER212: ตรวจพบวินิจฉัย Palliative แต่ขาดรายการเบิก');
      if (!item.has_pal_diag && item.has_pal_adp) issues.push('ER213: มีรายการเบิก Palliative แต่ขาดรหัสวินิจฉัยสภาวะ');
      if (hasDrugpWithoutDrugItems(item)) issues.push('ER214: ส่งยาไปรษณีย์ (DRUGP) ต้องมีรายการยา');
      if (isTruthyFlag(item.is_walkin_pttype) && !isTruthyFlag(item.has_walkin)) {
        issues.push('WRN-WALKIN: สิทธิ WALKIN แต่วิสิตยังไม่มีรายการค่าบริการ WALKIN (เพิ่มได้จากเมนู UC นอก CUP)');
      }

      // Logic for status
      let status: 'ready' | 'pending' | 'rejected' = 'ready';

      // หากเป็น IPD จะไม่เบิกในช่องทาง OPD นี้
      if (item.an) {
        status = 'rejected';
        if (item.has_receipt) {
          issues.push('WRN-IPD: พบข้อมูล IPD (AN) กรุณาโอนค่าใช้จ่ายไปยังหน้าชำระเงิน IPD');
        }
      } else {
        // นับเฉพาะที่เป็น Error จริงๆ (เว้น WRN ไว้)
        const criticalErrors = issues.filter(iss => iss.startsWith('ER'));
        if (criticalErrors.length > 0) {
          // ถ้าขาด CID หรือ Diagnosis หรือ Fund จะถือว่า Rejected (ส่งไม่ได้)
          if (!item.has_cid || !item.has_diagnosis || !item.fund) {
            status = 'rejected';
          } else {
            status = 'pending';
          }
        }
      }

      // เช็คว่าเข้าเกณฑ์กองทุนพิเศษแต่ข้อมูลยังไม่ครบหรือไม่
      const hasFerrokidSignal = isTruthyFlag(item.has_ferrokid) || (
        isTruthyFlag(item.ferrokid_age_eligible) &&
        (isTruthyFlag(item.has_ferrokid_med) || isTruthyFlag(item.has_ferrokid_diag))
      );
      const isSpecialFund = !item.an && (
        isTruthyFlag(item.has_walkin) || isTruthyFlag(item.is_walkin_pttype) ||
        item.has_anc_diag || item.has_anc_adp ||
        item.has_cx_diag || item.has_cx_adp ||
        item.has_fp_diag || item.has_fp_adp ||
        item.has_pp_diag || item.has_pp_adp ||
        item.has_preg_lab || item.has_preg_item ||
        item.has_pal_diag || item.has_pal_adp ||
        item.has_herb || item.has_telmed || item.has_drugp ||
        item.has_instrument || item.has_knee_oper ||
        item.has_fpg || item.has_chol || item.has_anemia || item.has_iron ||
        hasFerrokidSignal ||
        item.fpg_age_eligible || item.has_fpg_adp || item.has_fpg_lab || item.has_fpg_diag ||
        item.chol_age_eligible || item.has_chol_adp || item.has_chol_lab || item.has_chol_diag ||
        item.anemia_age_eligible || item.has_anemia_adp || item.has_anemia_lab || item.has_anemia_diag ||
        item.iron_age_eligible || item.has_iron_adp || item.has_iron_diag ||
        item.has_upt || item.has_anc_visit || item.has_anc_us || item.has_anc_lab1 || item.has_anc_lab2 ||
        item.has_anc_dental_exam || item.has_anc_dental_clean ||
        item.has_post_care || item.has_post_supp || item.has_fluoride ||
        item.has_fp_pill || item.has_fp_condom ||
        item.has_chemo_diag || item.has_hepc_diag || item.has_rehab_diag || item.has_crrt_diag ||
        item.has_robot_item || item.has_proton_diag || item.has_cxr_item || item.has_clopidogrel ||
        dialysisRegex.test(item.main_diag || '') ||   // Dialysis
        item.project_code === businessRules.project_codes.er_emergency ||
        (item.fund || '').includes('ฉุกเฉิน') ||
        (item.fund || '').endsWith('AE') ||
        (item.fund || '').includes('OP Refer')
      );

      const isUCS = isPpServiceRight(item);
      const isLGO = isLgoRight(item);
      const isOFC_CSCD_LGO = isOfcLgoRight(item);
      const isBillable = !item.an && (isOFC_CSCD_LGO || (isUCS && isSpecialFund));
      const palliativeAuthenReady = !item.an && hasPalliativeAuthenReady(item);

      if (!item.an && isWaitingOfcApprove(item)) {
        issues.push('ER-OFC-APPROVE: รอ Approve code OFC (นำเข้า Approve Code KTB ก่อนส่งออก — ป้องกันติด C-305)');
        if (status === 'ready') status = 'pending';
      }
      if (Number(item.missing_drug_did_count || 0) > 0) {
        issues.push(`ER-C565: พบยา ${Number(item.missing_drug_did_count)} รายการขาดรหัส 24 หลัก (drugitems.did) ใน HOSxP — เสี่ยงติด C-565`);
        if (status === 'ready') status = 'pending';
      }
      // OFC requires approval; LGO and special-fund UCS require NHSO EP close-right for OPD.
      const requiresCloseEp = !item.an && (isLGO || (isUCS && isSpecialFund && !palliativeAuthenReady));
      if (requiresCloseEp && !hasCloseEp) {
        issues.push('ER108: ยังไม่ปิดสิทธิ NHSO (EP)');
        if (status === 'ready') status = 'pending';
      }

      const autoFixableActions: string[] = [];

      // Pre-submit audits based on REP Data Sheet 0 reject conditions:
      const hasCurrentAuth = Boolean(item.current_auth_code || item.authen_code || item.approve_code);
      if (!item.an && !hasCurrentAuth && isTruthyFlag(item.has_candidate_authen)) {
        issues.push('ER-AUTHEN-UNLINKED: พบรหัส Authen ในระบบแต่ยังไม่ได้ผูกเข้ากับ Visit (กดแก้ไข Auto ได้)');
        autoFixableActions.push('LINK_AUTHEN');
        if (status === 'ready') status = 'pending';
      }

      if (isTruthyFlag(item.has_numeric_diag)) {
        issues.push('ER-NUMERIC-DX: พบรหัสหัตถการตัวเลขตกค้างในตารางวินิจฉัยโรค (กดแก้ไข Auto ได้)');
        autoFixableActions.push('REMOVE_NUMERIC_DX');
        if (status === 'ready') status = 'pending';
      }

      if (isTruthyFlag(item.has_dental_diag) && !isTruthyFlag(item.has_dtmain)) {
        issues.push('ER-DENTAL-MISSING-DTMAIN: มีรหัสโรคทันตกรรมแต่ขาดข้อมูลหัตถการใน dtmain (กดแก้ไข Auto ได้)');
        autoFixableActions.push('ADD_DENTAL_EXAM');
        if (status === 'ready') status = 'pending';
      }

      if (Number(item.diag_count || 0) > 0 && !item.main_diag) {
        issues.push('ER-MISSING-PDX: มีการลงรหัสโรคแต่ขาดรหัสโรคหลัก diagtype=1 (กดแก้ไข Auto ได้)');
        autoFixableActions.push('SET_PRIMARY_DX');
        if (status === 'ready') status = 'pending';
      }

      const herbIssue = isTruthyFlag(item.has_herb)
        ? getHerbalPreSubmitIssue(`${item.hipdata_code || ''} ${item.fund || ''}`, [item.herb_diag_codes, item.main_diag], item.herb_names)
        : '';
      if (herbIssue) {
        issues.push(`ER-HERB-MISSING-DX: ${herbIssue}`);
        if (status === 'ready') status = 'pending';
      }

      if (isTruthyFlag(item.has_morphine) && !isTruthyFlag(item.has_pal_diag) && isTruthyFlag(item.has_prior_palliative)) {
        const morphDesc = item.morphine_names ? ` (${item.morphine_names})` : '';
        const priorDateDesc = item.prior_palliative_date ? ` (ประวัติเดิมเมื่อ ${item.prior_palliative_date})` : '';
        issues.push(`ER-PALLIATIVE-MORPHINE-MISSING-DX: ผู้ป่วยมีประวัติ Palliative Care${priorDateDesc} และได้รับยากลุ่มมอร์ฟีน${morphDesc} แต่ไม่มีรหัสวินิจฉัย Z51.5 / Z71.8 ให้แพทย์/เวชระเบียนตรวจ`);
        if (status === 'ready') status = 'pending';
      }

      // หนังสือกรมบัญชีกลาง ด่วนที่สุด ที่ กค 0422.2/ว 447 ลว. 12 พ.ย. 58: สิทธิ LGO หรือ OFC
      // เบิกรหัส 58101, 58102, 58130, 58131 และ 58201 ใน 1 วัน ให้เบิกได้เพียงรหัสเดียว (REP 853)
      if (!item.an && isOFC_CSCD_LGO) {
        const rawTmCodes = Array.isArray(item.thai_med_codes)
          ? item.thai_med_codes
          : String(item.thai_med_codes ?? '').split(/[\s,;|]+/);
        const tmConflicts = findThaiMedSameDayConflict(rawTmCodes);
        if (tmConflicts.length > 1) {
          const suggested = suggestCombinedThaiMedCode(tmConflicts);
          const suggestionText = suggested ? ` — แนะนำใช้รหัสรวม ${suggested} (${THAI_MED_CATALOG[suggested]?.name})` : '';
          issues.push(`ER-853: สิทธิ OFC/LGO เบิกรหัสนวด/ประคบสมุนไพร (${tmConflicts.join(', ')}) ในวันเดียวกันเกิน 1 รหัส (ตามหนังสือ กค 0422.2/ว 447)${suggestionText}`);
          if (status === 'ready') status = 'pending';
        }
      }

      return {
        ...item,
        has_authen: item.has_authen ? 1 : 0,
        has_close: hasCloseEp ? 1 : 0,
        palliative_authen_ready: palliativeAuthenReady ? 1 : 0,
        serviceType,
        missing: issues.map(iss => iss.split(': ')[1] || iss), // Extract display label
        issues, // Combined error codes
        can_auto_fix: autoFixableActions.length > 0,
        auto_fix_actions: autoFixableActions,
        status,
        isPotentialClaim: isSpecialFund,
        isBillable,
        // Keep this separate from EP/Authen.  The export screen uses it to
        // exclude visits that already have evidence of an FDH submission,
        // unless the operator explicitly confirms a resend.
        fdh_has_submission: Boolean(
          item.fdh_claim_code ||
          item.fdh_upload_uid ||
          item.fdh_sent_at ||
          item.fdh_error_code ||
          !isMissingFdhStatus(
            item.fdh_claim_detail_status ||
            item.fdh_reservation_status ||
            item.fdh_claim_status_message
          )
        ),
        _dataSource: 'HOSxP-Database'
      };
    });

    res.json({
      success: true,
      dataSource: 'HOSxP-Database',
      totalRecords: enrichedData.length,
      data: enrichedData,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching eligible visits:', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
});

// Pre-submit Auto-Fix API endpoints
app.post('/api/hosxp/auto-fix-visit', async (req, res) => {
  try {
    const { vn, an, fixType } = req.body || {};
    const actorName = (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin';
    const result = await applyRepSheetZeroFix({ vn, an, fixType: fixType || 'ALL', actorName });
    if (result.success) {
      clearCache();
    }
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขอัตโนมัติไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/hosxp/batch-auto-fix-visits', async (req, res) => {
  try {
    const { vns } = req.body || {};
    const actorName = (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin';
    const items = (Array.isArray(vns) ? vns : []).map((vn: string) => ({ vn }));
    const result = await batchApplyRepSheetZeroFix({ items, actorName });
    if (result.fixedCount > 0) {
      clearCache();
    }
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขแบบกลุ่มไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});


const MAX_FDH_VISITS_PER_REQUEST = 1_000;
const MAX_FDH_UPLOAD_BYTES = 50 * 1024 * 1024;

const normalizeFdhExportRequest = (body: Record<string, unknown>) => {
  const rawVns = Array.isArray(body.vns) ? body.vns : [];
  const vns = Array.from(new Set(rawVns.map((item) => String(item || '').trim()).filter(Boolean)));
  if (!vns.length) throw new Error('กรุณาระบุรายการที่ต้องการส่งออก');
  if (vns.length > MAX_FDH_VISITS_PER_REQUEST) throw new Error(`ส่งได้ครั้งละไม่เกิน ${MAX_FDH_VISITS_PER_REQUEST.toLocaleString('th-TH')} visits`);
  if (vns.some((vn) => !/^[A-Za-z0-9._/-]{1,25}$/.test(vn))) throw new Error('พบ VN ที่มีรูปแบบไม่ถูกต้อง');
  const stringMap = (input: unknown, maxLength: number) => Object.fromEntries(
    Object.entries(input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {})
      .slice(0, MAX_FDH_VISITS_PER_REQUEST)
      .map(([key, value]) => [String(key).slice(0, 25), String(value || '').trim().slice(0, maxLength)]),
  );
  const rawProfile = String(body.profile || 'standard').trim().toLowerCase();
  if (!['standard', 'fwf-migrants'].includes(rawProfile)) throw new Error('profile ต้องเป็น standard หรือ fwf-migrants');
  const patientType = String(body.patientType || 'ALL').trim().toUpperCase();
  if (!['ALL', 'OPD', 'IPD'].includes(patientType)) throw new Error('patientType ต้องเป็น OPD หรือ IPD');
  return {
    vns,
    profile: normalizeFdhProfile(rawProfile),
    fcodeByHn: stringMap(body.fcodeByHn, 16),
    uucByVn: stringMap(body.uucByVn, 1),
    patientType: patientType as 'ALL' | 'OPD' | 'IPD',
  };
};

const prepareFdhExport = async (body: Record<string, unknown>) => {
  const request = normalizeFdhExportRequest(body);
  const config = await getResolvedFdhApiConfig();
  const hcode = String(config.hcode || '').trim();
  const rawData = await getExportData(request.vns, request);
  if (!rawData) throw new Error('ไม่สามารถดึงข้อมูล 16 แฟ้มจากฐานข้อมูลได้');
  const data = scopeFdhData(projectFdhData(rawData, request.profile), request.patientType);
  const validation = validateFdhData(scopeFdhData(rawData, request.patientType), request.profile, hcode);
  const exportMeta = (rawData as typeof rawData & {
    _meta?: { oopDuplicateGroups?: number; oopMergedRows?: number };
  })._meta;
  const oopMergedRows = Number(exportMeta?.oopMergedRows || 0);
  const oopDuplicateGroups = Number(exportMeta?.oopDuplicateGroups || 0);
  if (oopMergedRows > 0) {
    validation.warnings.push({
      severity: 'warning',
      code: 'OOP_DUPLICATE_MERGED',
      file: 'OOP',
      message: `รวม OOP ซ้ำจากหลายแหล่ง ${oopDuplicateGroups.toLocaleString('th-TH')} คีย์ ตัดแถวซ้ำ ${oopMergedRows.toLocaleString('th-TH')} แถวแล้ว`,
    });
  }
  const splitBatchesRequested = body?.splitBatches === true || (body?.splitBatches !== false && (request.vns?.length || 0) > 500);
  const estimatedBytes = buildFdhFiles(data, request.profile, true, process.env.FDH_EXPORT_ENCODING)
    .reduce((sum, file) => sum + file.content.length, 0);
  if (estimatedBytes > MAX_FDH_UPLOAD_BYTES) {
    if (splitBatchesRequested) {
      validation.warnings.push({
        severity: 'warning',
        code: 'MAX_UPLOAD_SIZE_SPLIT',
        message: `ข้อมูลรวม ${(estimatedBytes / 1024 / 1024).toFixed(2)} MB เกิน 50 MB ระบบจะแบ่งเป็นชุดส่งออก (Batches ละไม่เกิน 500 วิสิต) ให้อัตโนมัติ`,
      });
    } else {
      validation.errors.push({
        severity: 'error',
        code: 'MAX_UPLOAD_SIZE',
        message: `ข้อมูลรวม ${(estimatedBytes / 1024 / 1024).toFixed(2)} MB เกินขนาดสูงสุด 50 MB แนะนำให้เปิดตัวเลือกแบ่งชุดส่งออกอัตโนมัติ`,
      });
      validation.valid = false;
    }
  }
  return { ...request, config, hcode, data, validation };
};

const fdhPayloadSucceeded = (payload: unknown) => {
  if (!payload || typeof payload !== 'object') return true;
  const record = payload as Record<string, unknown>;
  if (record.success === false) return false;
  const rawStatus = record.MessageCode ?? record.messageCode ?? record.statusCode ?? record.status;
  if (rawStatus == null || rawStatus === '') return true;
  if (typeof rawStatus === 'string' && ['success', 'ok'].includes(rawStatus.toLowerCase())) return true;
  const numeric = Number(rawStatus);
  return Number.isFinite(numeric) ? numeric === 0 || (numeric >= 200 && numeric < 300) : true;
};

// ค้นหา VN / AN ใน HOSxP สำหรับรายการที่นำเข้าจากไฟล์ติด C ของ e-Claim
app.post('/api/fdh/resolve-eclaim-visits', async (req, res) => {
  try {
    const rawItems = Array.isArray(req.body?.items)
      ? (req.body.items as Array<{
          rowKey?: string;
          patientType?: string;
          seq?: string | null;
          an?: string | null;
          hn?: string | null;
          vstdate?: string | null;
        }>)
      : [];
    const items = rawItems.slice(0, 2000);
    if (items.length === 0) {
      return res.json({ success: true, data: {} });
    }

    const candidateAns = Array.from(
      new Set(items.map((it) => String(it.an || '').trim()).filter(Boolean))
    );
    const candidateVns = Array.from(
      new Set(items.map((it) => String(it.seq || '').trim()).filter(Boolean))
    );

    const anInfoMap = new Map<string, { vn: string; pttype: string | null; pttypeName: string | null }>();
    const ovstInfoMap = new Map<string, { vn: string; pttype: string | null; pttypeName: string | null }>();

    if (candidateAns.length > 0 || candidateVns.length > 0) {
      const connection = await getUTFConnection();
      try {
        for (let i = 0; i < candidateAns.length; i += 500) {
          const chunk = candidateAns.slice(i, i + 500);
          const [iptRows] = await connection.query(
            `SELECT i.an, i.vn, i.pttype, pt.name AS pttype_name
             FROM ipt i
             LEFT JOIN pttype pt ON pt.pttype = i.pttype
             WHERE i.an IN (?) AND i.vn IS NOT NULL AND TRIM(i.vn) <> ''`,
            [chunk]
          );
          if (Array.isArray(iptRows)) {
            for (const row of iptRows as Array<{ an?: string; vn?: string; pttype?: string; pttype_name?: string }>) {
              const an = String(row.an || '').trim();
              const vn = String(row.vn || '').trim();
              if (an && vn) {
                anInfoMap.set(an, {
                  vn,
                  pttype: row.pttype ? String(row.pttype).trim() : null,
                  pttypeName: row.pttype_name ? String(row.pttype_name).trim() : null,
                });
              }
            }
          }
        }

        for (let i = 0; i < candidateVns.length; i += 500) {
          const chunk = candidateVns.slice(i, i + 500);
          const [ovstRows] = await connection.query(
            `SELECT o.vn, o.pttype, pt.name AS pttype_name
             FROM ovst o
             LEFT JOIN pttype pt ON pt.pttype = o.pttype
             WHERE o.vn IN (?)`,
            [chunk]
          );
          if (Array.isArray(ovstRows)) {
            for (const row of ovstRows as Array<{ vn?: string; pttype?: string; pttype_name?: string }>) {
              const vn = String(row.vn || '').trim();
              if (vn) {
                ovstInfoMap.set(vn, {
                  vn,
                  pttype: row.pttype ? String(row.pttype).trim() : null,
                  pttypeName: row.pttype_name ? String(row.pttype_name).trim() : null,
                });
              }
            }
          }
        }
      } finally {
        connection.release();
      }
    }

    const resolved: Record<
      string,
      {
        vn: string | null;
        an: string | null;
        foundInHosxp: boolean;
        pttype: string | null;
        pttypeName: string | null;
      }
    > = {};

    for (const item of items) {
      const rowKey = String(item.rowKey || '').trim();
      if (!rowKey) continue;
      const rawAn = String(item.an || '').trim();
      const rawSeq = String(item.seq || '').trim();
      const ipdMatch = rawAn ? anInfoMap.get(rawAn) : undefined;
      const opdMatch = rawSeq ? ovstInfoMap.get(rawSeq) : undefined;

      if (ipdMatch) {
        resolved[rowKey] = {
          vn: ipdMatch.vn,
          an: rawAn,
          foundInHosxp: true,
          pttype: ipdMatch.pttype,
          pttypeName: ipdMatch.pttypeName,
        };
      } else if (opdMatch) {
        resolved[rowKey] = {
          vn: opdMatch.vn,
          an: rawAn || null,
          foundInHosxp: true,
          pttype: opdMatch.pttype,
          pttypeName: opdMatch.pttypeName,
        };
      } else {
        resolved[rowKey] = {
          vn: null,
          an: rawAn || null,
          foundInHosxp: false,
          pttype: null,
          pttypeName: null,
        };
      }
    }

    return res.json({ success: true, data: resolved });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ค้นหา VN/AN จาก HOSxP ไม่สำเร็จ',
    });
  }
});

// Preflight และ Preview ใช้ schema/validator เดียวกับการส่ง API จริง
app.post('/api/fdh/preflight', async (req, res) => {
  try {
    const prepared = await prepareFdhExport(req.body || {});
    res.status(prepared.validation.valid ? 200 : 422).json({
      success: prepared.validation.valid,
      profile: prepared.profile,
      patientType: prepared.patientType,
      validation: prepared.validation,
    });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/fdh/view-data', async (req, res) => {
  try {
    const prepared = await prepareFdhExport(req.body || {});
    res.json({ success: true, profile: prepared.profile, data: prepared.data, validation: prepared.validation });
  } catch (error) {
    console.error('Error viewing FDH data:', error);
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/fdh/export-zip', async (req, res) => {
  try {
    const prepared = await prepareFdhExport(req.body || {});
    if (!prepared.validation.valid) {
      return res.status(422).json({ success: false, error: 'ข้อมูลยังไม่ผ่าน Preflight', validation: prepared.validation });
    }
    const includeHeader = req.body?.includeHeader !== false;
    const splitBatches = req.body?.splitBatches === true || (req.body?.splitBatches !== false && (prepared.vns?.length || 0) > 500);
    const batchSize = Math.max(50, Math.min(1000, Number(req.body?.batchSize) || 500));
    const totalVns = prepared.vns?.length || 0;

    if (splitBatches && totalVns > batchSize) {
      const masterZip = new AdmZip();
      const chunks: string[][] = [];
      for (let i = 0; i < prepared.vns.length; i += batchSize) {
        chunks.push(prepared.vns.slice(i, i + batchSize));
      }

      const summaryRows: Array<{ batch: number; vns: number; patients: number; zipName: string }> = [];

      chunks.forEach((chunkVns, chunkIdx) => {
        const batchNum = chunkIdx + 1;
        const vnSet = new Set(chunkVns.map(String));
        const batchOpd = (prepared.data.OPD || []).filter((r) => vnSet.has(String(r.SEQ ?? '')));
        const batchHnSet = new Set(batchOpd.map((r) => String(r.HN ?? '')));
        const batchIns = (prepared.data.INS || []).filter((r) => vnSet.has(String(r.SEQ ?? '')));
        batchIns.forEach((r) => { if (r.HN) batchHnSet.add(String(r.HN)); });

        const batchData = {
          INS: batchIns,
          PAT: (prepared.data.PAT || []).filter((r) => batchHnSet.has(String(r.HN ?? ''))),
          OPD: batchOpd,
          ORF: (prepared.data.ORF || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          ODX: (prepared.data.ODX || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          OOP: (prepared.data.OOP || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          IPD: (prepared.data.IPD || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          IRF: (prepared.data.IRF || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          IDX: (prepared.data.IDX || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          IOP: (prepared.data.IOP || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          CHT: (prepared.data.CHT || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          CHA: (prepared.data.CHA || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          AER: (prepared.data.AER || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          ADP: (prepared.data.ADP || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          LVD: (prepared.data.LVD || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
          DRU: (prepared.data.DRU || []).filter((r) => vnSet.has(String(r.SEQ ?? ''))),
        };

        const batchScoped = scopeFdhData(batchData, prepared.patientType || 'OPD');
        const batchFiles = buildFdhFiles(batchScoped, prepared.profile, includeHeader, process.env.FDH_EXPORT_ENCODING);
        const batchZip = new AdmZip();
        batchFiles.forEach((file) => batchZip.addFile(file.filename, file.content));

        const batchZipName = `Batch_${String(batchNum).padStart(2, '0')}_Visits_${chunkVns.length}.zip`;
        masterZip.addFile(batchZipName, batchZip.toBuffer());
        summaryRows.push({
          batch: batchNum,
          vns: chunkVns.length,
          patients: batchHnSet.size,
          zipName: batchZipName,
        });
      });

      const manifestContent = [
        '========================================================================',
        'FDH 16-File Export Batch Package (ชุดส่งออกแบ่งย่อยตามมาตรฐาน MOPH FDH)',
        `สร้างเมื่อ: ${new Date().toLocaleString('th-TH')}`,
        `จำนวนวิสิตรวม: ${totalVns.toLocaleString('th-TH')} รายการ`,
        `จำนวนชุดย่อย: ${chunks.length} ชุด (Batches)`,
        `ขนาดแต่ละชุด: ไม่เกิน ${batchSize} รายการ (ขนาดไฟล์ < 50 MB)`,
        '========================================================================',
        '',
        'คำแนะนำการนำเข้าหน้าเว็บ MOPH FDH Portal (https://fdh.moph.go.th):',
        '1. แตกไฟล์ Master ZIP นี้ลงในคอมพิวเตอร์ของท่าน',
        `2. ท่านจะพบไฟล์ Batch ZIP จำนวน ${chunks.length} ไฟล์`,
        '3. นำเข้า Batch ZIP ทีละไฟล์เข้าสู่เว็บ FDH ตามลำดับ',
        '',
        'รายละเอียดของแต่ละชุด:',
        ...summaryRows.map((r) => `  - ชุดที่ ${r.batch}: ${r.vns} วิสิต (${r.patients} ผู้ป่วย) -> ${r.zipName}`),
      ].join('\r\n');

      masterZip.addFile('README_FDH_IMPORT.txt', Buffer.from(manifestContent, 'utf8'));

      if (prepared.vns && prepared.vns.length > 0) {
        void recordFdhExportSend({
          vns: prepared.vns,
          patientType: prepared.patientType || 'OPD',
          note: `ส่งออก 16 แฟ้มแบบแบ่งชุด (${chunks.length} Batches / ${totalVns} วิสิต)`,
        });
      }

      const masterZipBuffer = masterZip.toBuffer();
      const filename = `FDH_Export_Batches_Total_${totalVns}_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      return res.send(masterZipBuffer);
    }

    const files = buildFdhFiles(prepared.data, prepared.profile, includeHeader, process.env.FDH_EXPORT_ENCODING);
    const zip = new AdmZip();
    files.forEach((file) => zip.addFile(file.filename, file.content));
    if (prepared.vns && prepared.vns.length > 0) {
      void recordFdhExportSend({
        vns: prepared.vns,
        patientType: prepared.patientType || 'OPD',
        note: 'ส่งออก 16 แฟ้ม (ZIP)',
      });
    }
    const zipBuffer = zip.toBuffer();
    const filename = `FDH_${prepared.profile}_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.send(zipBuffer);
  } catch (error) {
    console.error('Error exporting FDH ZIP:', error);
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// FDS v3 (Financial Data Set ปีงบ 2569) Preview & Validation API
app.post('/api/fdh/v3/preview', async (req, res) => {
  try {
    const prepared = await prepareFdhExport(req.body || {});
    const config = await getResolvedFdhApiConfig();
    const hospitalName = String((businessRules as Record<string, unknown>)?.site_settings && typeof (businessRules as Record<string, unknown>).site_settings === 'object'
      ? ((businessRules as Record<string, unknown>).site_settings as Record<string, unknown>).hospital_name || 'โรงพยาบาล'
      : 'โรงพยาบาล');
    const payload = buildFdsV3PayloadFrom16Files(prepared.data, config, hospitalName);
    const validation = validateFdsV3Payload(payload);
    res.json({
      success: true,
      payload,
      validation,
    });
  } catch (error) {
    console.error('Error previewing FDS v3:', error);
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// FDS v3 (Financial Data Set ปีงบ 2569) Export JSON File API
app.post('/api/fdh/v3/export-json', async (req, res) => {
  try {
    const prepared = await prepareFdhExport(req.body || {});
    const config = await getResolvedFdhApiConfig();
    const hospitalName = String((businessRules as Record<string, unknown>)?.site_settings && typeof (businessRules as Record<string, unknown>).site_settings === 'object'
      ? ((businessRules as Record<string, unknown>).site_settings as Record<string, unknown>).hospital_name || 'โรงพยาบาล'
      : 'โรงพยาบาล');
    const payload = buildFdsV3PayloadFrom16Files(prepared.data, config, hospitalName);
    const jsonContent = JSON.stringify(payload, null, 2);
    const filename = `FDS_v3_${payload.hcode}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

    if (prepared.vns && prepared.vns.length > 0) {
      void recordFdhExportSend({
        vns: prepared.vns,
        patientType: prepared.patientType || 'OPD',
        note: 'ส่งออก FDS v3 (JSON)',
      });
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.send(Buffer.from(jsonContent, 'utf8'));
  } catch (error) {
    console.error('Error exporting FDS v3 JSON:', error);
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Test connection to MOPH FDS UAT API
app.post('/api/settings/fds-v3/test-connection', async (_req, res) => {
  try {
    const config = await getResolvedFdhApiConfig();
    const targetUrl = String(config.fdsUatUrl || 'https://uat-fdh.inet.co.th/fdh_api/v1/dataset/import');
    const startTime = Date.now();
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(10_000),
    });
    const responseTimeMs = Date.now() - startTime;
    // Status 400, 401, or 422 indicates the endpoint is up and processing JSON payloads
    if ([200, 400, 401, 403, 422].includes(response.status)) {
      res.json({
        success: true,
        message: `เชื่อมต่อไปยัง FDS v3 UAT (${targetUrl}) สำเร็จ (HTTP ${response.status})`,
        data: { responseTimeMs, status: response.status },
      });
    } else {
      res.status(502).json({
        success: false,
        error: `FDS v3 UAT ตอบกลับด้วยสถานะ HTTP ${response.status}`,
        data: { responseTimeMs },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ FDS v3 UAT';
    res.status(504).json({ success: false, error: message });
  }
});

app.get('/api/fdh/download-batch-zip', async (req, res) => {
  try {
    const rawFile = String(req.query.file || 'FDH_Sheet0_ALL_BATCHES.zip').trim();
    const safeName = path.basename(rawFile);
    const directPath = path.join(process.cwd(), 'exports', safeName);
    const batchPath = path.join(process.cwd(), 'exports', 'FDH_DataSheet0_Batches', safeName);
    const targetPath = existsSync(directPath) ? directPath : existsSync(batchPath) ? batchPath : null;
    if (!targetPath) {
      return res.status(404).json({ success: false, error: 'ไม่พบไฟล์ที่ระบุ' });
    }
    return res.download(targetPath);
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

// ส่ง multipart/form-data: type=txt และ file ซ้ำตามจำนวนแฟ้ม ไป FDH v1/v2 จริง
app.post('/api/fdh/submit', async (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ success: false, error: 'ต้องยืนยันการส่งข้อมูลก่อน (confirm=true)' });
  }
  const batchUid = resolveSubmissionId(req.body.submissionId);
  if (!batchUid) {
    return res.status(400).json({ success: false, error: 'รหัสการส่ง (submissionId) ไม่ถูกต้อง' });
  }
  const reply = await submitFdhOnce(batchUid, req.body, () => submitFdhBatch(batchUid, req.body));
  return res.status(reply.status).json(reply.body);
});

const submitFdhBatch = async (
  batchUid: string,
  body: Parameters<typeof prepareFdhExport>[0],
): Promise<SubmissionReply> => {
  try {
    const prepared = await prepareFdhExport(body);
    if (!prepared.validation.valid) {
      return { status: 422, body: { success: false, error: 'ข้อมูลยังไม่ผ่าน Preflight จึงไม่ถูกส่งไป FDH', validation: prepared.validation } };
    }

    const environment = String(prepared.config.environment || 'prd').toLowerCase() === 'uat' ? 'uat' : 'prd';
    const uploadUrl = validateConfiguredUrl(prepared.config.upload16Url, 'URL ส่งข้อมูล 16 แฟ้ม', true);
    const uploadHost = new URL(uploadUrl).hostname.toLowerCase();
    const allowedHosts = environment === 'prd' ? ['fdh.moph.go.th'] : ['uat-fdh.inet.co.th'];
    if (!allowedHosts.includes(uploadHost)) throw new Error(`URL ส่งข้อมูลไม่ตรงกับ environment ${environment.toUpperCase()}`);

    // คู่มือกำหนด v1 ไม่มี header และ v2 มี header
    const includeHeader = /\/api\/v1\//i.test(uploadUrl) ? false : true;
    const files = selectFdhUploadFiles(buildFdhFiles(
      prepared.data,
      prepared.profile,
      includeHeader,
      process.env.FDH_EXPORT_ENCODING,
    ));
    const totalBytes = files.reduce((sum, file) => sum + file.content.length, 0);
    if (files.length > 16) throw new Error('จำนวนแฟ้มเกิน 16 แฟ้ม');
    if (totalBytes > MAX_FDH_UPLOAD_BYTES) throw new Error('ขนาดข้อมูลรวมเกิน 50 MB');

    const token = await requestFdhAccessToken(prepared.config);
    const requestDigest = crypto.createHash('sha256').update(JSON.stringify({
      vns: [...prepared.vns].sort(),
      profile: prepared.profile,
      patientType: prepared.patientType,
      counts: prepared.validation.counts,
    })).digest('hex');
    const logEntry = {
      batchUid,
      profile: prepared.profile,
      hcode: prepared.hcode,
      environment,
      requestCount: prepared.vns.length,
      recordCount: prepared.validation.totalRows,
      requestDigest,
    };
    const reservation = await reserveFdhSubmission(logEntry);
    if (reservation.state === 'duplicate') return replyFromSubmissionLog(reservation.row, requestDigest);

    let upstream: Awaited<ReturnType<typeof uploadFdhFiles>>;
    try {
      upstream = await uploadFdhFiles(uploadUrl, token, files);
    } catch (error) {
      // หมดเวลาหรือหลุดระหว่างส่ง FDH อาจรับไว้แล้ว จึงคงรหัสไว้ว่ายังไม่ทราบผล
      console.error('FDH upload result unknown:', { batchUid, error: (error as Error).message });
      await saveFdhSubmissionLog({
        ...logEntry,
        responseStatus: null,
        success: false,
        responsePayload: { state: 'UNKNOWN', error: (error as Error).message },
      });
      return { status: 504, body: { success: false, batchUid, error: UNKNOWN_SUBMISSION_ERROR } };
    }
    const success = upstream.ok && fdhPayloadSucceeded(upstream.payload);
    // FDH ปฏิเสธคำขอแปลว่ายังไม่ได้ส่ง ถ้าบันทึกว่าส่งแล้วหน้าตรวจจะกันไม่ให้ส่งใหม่
    if (success && prepared.vns && prepared.vns.length > 0) {
      const isUuc2Batch =
        prepared.vns.every((vn) => prepared.uucByVn?.[vn] === '2');
      const note = isUuc2Batch
        ? 'ส่งออก FDH (UUC2 ไม่ประสงค์เบิก) สำเร็จ (API)'
        : 'ส่งออก FDH สำเร็จ (API)';
      void recordFdhExportSend({
        vns: prepared.vns,
        patientType: prepared.patientType || 'OPD',
        note,
      });
    }
    await saveFdhSubmissionLog({
      ...logEntry,
      responseStatus: upstream.status,
      success,
      responsePayload: upstream.payload,
    });
    return {
      status: success ? 200 : 502,
      body: {
        success,
        batchUid,
        profile: prepared.profile,
        submittedVisits: prepared.vns.length,
        submittedFiles: files.map((file) => ({ name: file.filename, rows: file.rowCount, bytes: file.content.length })),
        validation: prepared.validation,
        upstreamStatus: upstream.status,
        upstream: upstream.payload,
        message: success ? 'FDH รับคำขอแล้ว' : 'FDH ปฏิเสธคำขอหรือส่งผลลัพธ์ผิดพลาด',
      },
    };
  } catch (error) {
    console.error('Error submitting data to FDH:', { batchUid, error: (error as Error).message });
    return { status: 400, body: { success: false, batchUid, error: (error as Error).message } };
  }
};

app.get('/api/fdh/submission-logs', async (req, res) => {
  try {
    const logs = await getFdhSubmissionLogs(Number(req.query.limit || 50));
    res.json({ success: true, data: logs });
  } catch (error) {
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

// API สำหรับดึงรายการกองทุนทั้งหมด
app.get('/api/hosxp/funds', async (req, res) => {
  try {
    // Get all unique funds from the database
    const allData = await getCheckData();

    if (Array.isArray(allData) && allData.length > 0) {
      // Extract unique funds and sort them
      const fundsSet = new Set<string>();
      allData.forEach((record: Record<string, unknown>) => {
        if (record.fund) {
          fundsSet.add(String(record.fund));
        }
      });
      const funds = Array.from(fundsSet).sort().map((fundName) => ({
        id: fundName,    // ใช้ชื่อกองทุนจริงเป็น id เช่น "UCS", "บัตรทอง"
        name: fundName,
      }));

      res.json(funds);
    } else {
      res.json([]);
    }
  } catch (error) {
    console.error('Error fetching funds:', error);
    res.status(503).json({ success: false, error: 'ไม่สามารถอ่านรายการกองทุนจาก HOSxP ได้' });
  }
});

// API สำหรับตรวจสอบความถูกต้องของข้อมูลแบบละเอียด
app.post('/api/hosxp/validate', (req, res) => {
  try {
    const { records } = req.body;

    if (!Array.isArray(records)) {
      return res.status(400).json({ error: 'Invalid input' });
    }

    const validated = records.map((record: Record<string, unknown>) => {
      const issues: string[] = [];

      // ตรวจสอบ HN
      if (!record.hn || String(record.hn).trim().length === 0) {
        issues.push('❌ ขาดเลขประจำตัวผู้ป่วย (HN)');
      }

      // ตรวจสอบชื่อผู้ป่วย
      if (!record.patientName || String(record.patientName).trim().length === 0) {
        issues.push('❌ ขาดชื่อผู้ป่วย');
      }

      // ตรวจสอบกองทุน
      if (!record.fund || String(record.fund).trim().length === 0) {
        issues.push('❌ ขาดข้อมูลกองทุน');
      }

      // ตรวจสอบราคา
      if (!record.price || Number(record.price) <= 0) {
        issues.push('❌ ราคาไม่ถูกต้องหรือไม่ได้กำหนด');
      }

      // ตรวจสอบวันที่บริการ
      if (!record.serviceDate || String(record.serviceDate).trim().length === 0) {
        issues.push('❌ ขาดวันที่บริการ');
      }

      // ตรวจสอบประเภทบริการ
      if (!record.serviceType || String(record.serviceType).trim().length === 0) {
        issues.push('❌ ขาดประเภทบริการ');
      }

      return {
        ...record,
        status: issues.length === 0 ? 'สมบูรณ์' : 'ไม่สมบูรณ์',
        issues,
      };
    });

    res.json(validated);
  } catch (error) {
    console.error('Error validating records:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// API สำหรับตรวจสอบความถูกต้องของข้อมูลแบบเชิงลึก
app.post('/api/hosxp/validate-detailed', async (req, res) => {
  try {
    const { records, validationMode } = req.body;

    if (!Array.isArray(records)) {
      return res.status(400).json({ error: 'Invalid input' });
    }

    const validated = records.map((record: Record<string, unknown>) => {
      const issues: string[] = [];
      const details: Record<string, unknown> = {};

      // ===== ตรวจสอบฟิลด์พื้นฐาน =====

      // 1. HN
      if (!record.hn || String(record.hn).trim().length === 0) {
        issues.push('❌ ขาดเลขประจำตัวผู้ป่วย (HN)');
      } else {
        details.hn_status = '✓';
      }

      // 2. ชื่อผู้ป่วย
      if (!record.patientName || String(record.patientName).trim().length === 0) {
        issues.push('❌ ขาดชื่อผู้ป่วย');
      } else {
        details.name_status = '✓';
      }

      // 3. กองทุน
      if (!record.fund || String(record.fund).trim().length === 0) {
        issues.push('❌ ขาดข้อมูลกองทุน');
      } else {
        details.fund_status = '✓';
        // ตรวจสอบว่าเป็นกองทุนย่อย
        const fundName = String(record.fund);
        if (fundName.includes('AE') || fundName.includes('ร่วมจ่าย')) {
          details.fund_type = 'sub-fund';
          details.note = 'เป็นกองทุนย่อย';
        }
      }

      // 4. ราคา
      if (!record.price || Number(record.price) <= 0) {
        issues.push('❌ ราคาไม่ถูกต้องหรือไม่ได้กำหนด');
      } else {
        details.price_status = '✓';
        details.price_value = record.price;
      }

      // 5. วันที่บริการ
      if (!record.serviceDate || String(record.serviceDate).trim().length === 0) {
        issues.push('❌ ขาดวันที่บริการ');
      } else {
        details.date_status = '✓';
      }

      // 6. ประเภทบริการ
      if (!record.serviceType || String(record.serviceType).trim().length === 0) {
        issues.push('❌ ขาดประเภทบริการ');
      } else {
        const serviceType = String(record.serviceType);
        if (serviceType === 'OPD') {
          details.service_type_detail = 'ผู้ป่วยนอก';
        } else if (serviceType === 'IPD') {
          details.service_type_detail = 'ผู้ป่วยใน';
        }
        details.serviceType_status = '✓';
      }

      // ===== ตรวจสอบเพิ่มเติม (ถ้า validationMode = 'detailed') =====
      if (validationMode === 'detailed') {
        // 7. รหัสยา
        if (!record.drugCode || String(record.drugCode).trim().length === 0) {
          issues.push('⚠️ ไม่มีรหัสยา (Drug Code)');
          details.drug_warning = true;
        } else {
          details.drug_code = record.drugCode;
        }

        // 8. รหัสหัตถการ
        if (!record.procedureCode || String(record.procedureCode).trim().length === 0) {
          issues.push('⚠️ ไม่มีรหัสหัตถการ (Procedure Code)');
          details.procedure_warning = true;
        } else {
          details.procedure_code = record.procedureCode;
        }

        // 9. รหัสสิทธิ์
        if (!record.rightCode || String(record.rightCode).trim().length === 0) {
          issues.push('⚠️ ไม่มีรหัสสิทธิ์ (Right Code)');
          details.right_warning = true;
        } else {
          details.right_code = record.rightCode;
        }
      }

      return {
        ...record,
        status: issues.filter(i => i.includes('❌')).length === 0 ? 'สมบูรณ์' : 'ไม่สมบูรณ์',
        issues,
        details,
      };
    });

    res.json(validated);
  } catch (error) {
    console.error('Error validating records:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// API ตรวจความพร้อมก่อนส่งเคลม (อ้างอิง checklist จาก PDF NHSO e-Claim + IPD audit)
app.post('/api/hosxp/pre-submit-check', (req, res) => {
  try {
    const payload = (req.body || {}) as Record<string, unknown>;
    const eclaim = (payload.eclaim || {}) as Record<string, unknown>;
    const documents = (payload.documents || {}) as Record<string, unknown>;

    const toText = (value: unknown) => String(value ?? '').trim();
    const toBool = (value: unknown) => (
      value === true
      || value === 1
      || value === '1'
      || String(value ?? '').trim().toLowerCase() === 'true'
      || String(value ?? '').trim().toUpperCase() === 'Y'
    );

    const checks: Array<{
      code: string;
      category: string;
      severity: 'block' | 'warn';
      passed: boolean;
      message: string;
      expected: string;
      actual: unknown;
    }> = [];

    const addCheck = (
      code: string,
      category: string,
      severity: 'block' | 'warn',
      passed: boolean,
      message: string,
      expected: string,
      actual: unknown,
    ) => {
      checks.push({ code, category, severity, passed, message, expected, actual });
    };

    const fileType = toText(eclaim.fileType).toLowerCase();
    addCheck(
      'EC001',
      'eclaim',
      'block',
      fileType === 'txt' || fileType === 'dbf',
      'ต้องระบุ fileType ให้ถูกต้อง',
      'txt หรือ dbf',
      eclaim.fileType,
    );

    const maininscl = toText(eclaim.maininscl).toUpperCase();
    const allowedMaininscl = ['UCS', 'OFC', 'LGO', 'SSS'];
    addCheck(
      'EC002',
      'eclaim',
      'block',
      allowedMaininscl.includes(maininscl),
      'ต้องระบุ maininscl ตามสิทธิที่รองรับ',
      'UCS/OFC/LGO/SSS',
      eclaim.maininscl,
    );

    const dataTypes = Array.isArray(eclaim.dataTypes)
      ? eclaim.dataTypes.map((item) => toText(item).toUpperCase()).filter(Boolean)
      : [];
    addCheck(
      'EC003',
      'eclaim',
      'block',
      dataTypes.length > 0 && dataTypes.every((item) => item === 'IP' || item === 'OP'),
      'ต้องระบุ dataTypes อย่างน้อย 1 ค่า',
      "array ของ 'IP' หรือ 'OP'",
      eclaim.dataTypes,
    );

    addCheck(
      'EC004',
      'eclaim',
      'block',
      typeof eclaim.opRefer === 'boolean',
      'ต้องระบุ opRefer',
      'boolean',
      eclaim.opRefer,
    );

    addCheck(
      'EC005',
      'eclaim',
      'block',
      typeof eclaim.importDup === 'boolean',
      'ต้องระบุ importDup',
      'boolean',
      eclaim.importDup,
    );

    addCheck(
      'EC006',
      'eclaim',
      'block',
      typeof eclaim.assignToMe === 'boolean',
      'ต้องระบุ assignToMe',
      'boolean',
      eclaim.assignToMe,
    );

    const hasAuthToken = toBool(eclaim.hasToken) || toText(eclaim.token).length > 0;
    addCheck(
      'EC007',
      'eclaim',
      'block',
      hasAuthToken,
      'ต้องมี token สำหรับ Authorization: Bearer <token>',
      'hasToken=true หรือ token ไม่ว่าง',
      eclaim.hasToken || eclaim.token || null,
    );

    const shouldCheckIpdDocs = dataTypes.includes('IP') || toBool(payload.ipdCase);
    if (shouldCheckIpdDocs) {
      addCheck(
        'IPD001',
        'ipd_document',
        'warn',
        toBool(documents.hasDischargeSummary),
        'ควรมี Discharge Summary ก่อนส่งเคลม IPD',
        'hasDischargeSummary=true',
        documents.hasDischargeSummary,
      );

      addCheck(
        'IPD002',
        'ipd_document',
        'warn',
        toBool(documents.hasDiagnosisCoding),
        'ควรระบุรหัสวินิจฉัยตาม ICD-10',
        'hasDiagnosisCoding=true',
        documents.hasDiagnosisCoding,
      );

      addCheck(
        'IPD003',
        'ipd_document',
        'warn',
        toBool(documents.hasProcedureCoding),
        'กรณีมีหัตถการ ควรระบุรหัสตาม ICD-9-CM',
        'hasProcedureCoding=true',
        documents.hasProcedureCoding,
      );

      addCheck(
        'IPD004',
        'ipd_document',
        'warn',
        toBool(documents.hasKeyInvestigation),
        'ควรมีผล Investigation สำคัญประกอบการรักษา',
        'hasKeyInvestigation=true',
        documents.hasKeyInvestigation,
      );

      addCheck(
        'IPD005',
        'ipd_document',
        'warn',
        toBool(documents.hasConsultOrOperativeReport),
        'เคสซับซ้อนควรมี Consultation/Operative report',
        'hasConsultOrOperativeReport=true',
        documents.hasConsultOrOperativeReport,
      );
    }

    const blockFailed = checks.filter((item) => item.severity === 'block' && !item.passed);
    const warnFailed = checks.filter((item) => item.severity === 'warn' && !item.passed);
    const passed = checks.filter((item) => item.passed).length;

    res.json({
      success: true,
      readyToSubmit: blockFailed.length === 0,
      summary: {
        total: checks.length,
        passed,
        blockFailed: blockFailed.length,
        warnFailed: warnFailed.length,
      },
      checks,
      guidance: {
        blocking: 'ต้องแก้ก่อนส่งเคลม',
        warning: 'ควรทบทวนเพื่อลดความเสี่ยงถูกตีกลับ',
      },
    });
  } catch (error) {
    console.error('Error pre-submit check:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการตรวจ pre-submit',
    });
  }
});

// API สำหรับตรวจสอบสถานะฐานข้อมูล
app.get('/api/hosxp/status', async (req, res) => {
  try {
    const dbStatus = await testDatabaseConnection();
    res.json({
      database: {
        connected: dbStatus.isConnected,
        hasData: dbStatus.hasData,
        tables: dbStatus.tableCount,
        recentRecords: dbStatus.sampleRecordCount,
        error: dbStatus.error || null,
      },
      server: {
        status: dbStatus.isConnected ? 'running' : 'degraded',
        mode: dbStatus.isConnected ? 'real-data' : 'database-unavailable',
        timestamp: new Date().toISOString(),
      },
    });
  } catch {
    res.status(500).json({
      database: { connected: false, error: 'Connection test failed' },
      server: { status: 'error', mode: 'database-unavailable' },
    });
  }
});

// API ทดสอบโครงสร้างตาราง s_drugitems
app.get('/api/test/s-drugitems-structure', async (req, res) => {
  try {
    const { testSDrugitemsStructure } = await import('./db.js');
    const structure = await testSDrugitemsStructure();

    res.json({
      success: true,
      message: 'ตรวจสอบโครงสร้างตาราง s_drugitems เรียบร้อย',
      columns: structure,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error testing s_drugitems structure:', error);
    res.status(500).json({
      success: false,
      error: 'เกิดข้อผิดพลาดในการตรวจสอบโครงสร้างตาราง',
      message: (error as Error).message
    });
  }
});

// API ทดสอบการ JOIN ระหว่าง opitemrece และ s_drugitems
app.get('/api/test/receipt-join/:vn', async (req, res) => {
  try {
    const { testReceiptJoin } = await import('./db.js');
    const vn = req.params.vn;
    const joinResult = await testReceiptJoin(vn);

    res.json({
      success: true,
      message: `ทดสอบการ JOIN สำหรับ VN: ${vn} เรียบร้อย`,
      vn: vn,
      items: joinResult,
      count: joinResult.length,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error testing receipt join:', error);
    res.status(500).json({
      success: false,
      error: 'เกิดข้อผิดพลาดในการทดสอบ JOIN',
      message: (error as Error).message,
      vn: req.params.vn
    });
  }
});

// API ทดสอบค่า ovstost ที่มีในระบบ
app.get('/api/test/ovstost-values', async (req, res) => {
  try {
    const { testDatabaseConnection } = await import('./db.js');
    const dbStatus = await testDatabaseConnection();

    if (!dbStatus.isConnected) {
      return res.json({
        success: false,
        error: 'Database not connected',
        message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้'
      });
    }

    // ดึงค่า ovstost ที่มีในระบบพร้อมจำนวน
    const connection = await getUTFConnection();
    try {

    // ดึงค่า ovstost ที่แตกต่างกันพร้อมจำนวนและตัวอย่าง
    const [ovstostValues] = await connection.query(`
      SELECT 
        ovst.ovstost,
        COUNT(*) as count,
        MIN(ovst.vstdate) as earliest_date,
        MAX(ovst.vstdate) as latest_date,
        GROUP_CONCAT(DISTINCT ovst.vn ORDER BY ovst.vstdate DESC LIMIT 3) as sample_vns
      FROM ovst 
      WHERE DATE(ovst.vstdate) >= '2026-03-01'
      GROUP BY ovst.ovstost 
      ORDER BY count DESC
      LIMIT 20
    `);

    // ดึงข้อมูลตัวอย่างจาก ovstost แต่ละประเภท
    const [sampleData] = await connection.query(`
      SELECT 
        ovst.vn,
        ovst.ovstost,
        ovst.vstdate,
        CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, '')) as patientName
      FROM ovst
      LEFT JOIN patient pt ON ovst.hn = pt.hn
      WHERE DATE(ovst.vstdate) >= '2026-03-01'
      ORDER BY ovst.vstdate DESC
      LIMIT 10
    `);



    res.json({
      success: true,
      message: 'ตรวจสอบค่า ovstost ในระบบเรียบร้อย',
      ovstost_summary: ovstostValues,
      sample_records: sampleData,
      current_mapping: {
        'OPD': "ovstost IN ('1', '01')",
        'IPD': "ovstost IN ('2', '02')",
        'OTHER': 'กรณีอื่นๆ'
      },
      timestamp: new Date().toISOString()
    });

    } finally { connection.release(); }
  } catch (error) {
    console.error('Error checking ovstost values:', error);
    res.status(500).json({
      success: false,
      error: 'เกิดข้อผิดพลาดในการตรวจสอบค่า ovstost',
      message: (error as Error).message
    });
  }
});

// API สำหรับดึงข้อมูล Monitor หน่วยไต (N185) พร้อม ROI Analysis
app.get('/api/hosxp/kidney-monitor', async (req, res) => {
  try {    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'Missing date parameters' });
    }
    console.log(`🏥 Fetching Kidney Monitor Data (Detailed ROI) from ${startDate} to ${endDate}`);

    // ใช้ function ใหม่ที่คำนวณ ROI ละเอียด
    const result = await getKidneyMonitorDetailed(startDate as string, endDate as string);

    console.log(`✅ Found ${result.returned}/${result.totalCount} kidney cases with ROI analysis${result.truncated ? ' ⚠️ TRUNCATED' : ''}`);
    res.json({
      success: true,
      data: result.data,
      total: result.totalCount,
      meta: {
        total: result.totalCount,
        returned: result.returned,
        truncated: result.truncated,
        limit: result.totalCount,
        candidateTotal: result.candidateCount,
        excludedWithoutEvidence: result.excludedCount,
        trackingSummary: result.trackingSummary,
        trackingIssues: result.trackingIssues,
        repstmSummary: result.repstmSummary,
      }
    });
  } catch (error) {
    console.error('Error fetching kidney monitor data:', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
});

// API สำหรับมอนิเตอร์กองทุน FS จากรายการค่าใช้จ่ายจริง
app.get('/api/hosxp/fs-monitor', async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'Missing date parameters' });
    }

    console.log(`💰 Fetching FS monitor data from ${startDate} to ${endDate}`);
    const result = await getFsMonitor(startDate as string, endDate as string);
    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error('Error fetching FS monitor data:', error);
    res.status(500).json({
      success: false,
      error: 'Internal Server Error',
      message: (error as Error).message,
    });
  }
});

// Debug endpoint for kidney monitor queries
app.get('/api/debug/kidney-monitor', async (req, res) => {
  let conn: Awaited<ReturnType<typeof getUTFConnection>> | null = null;
  try {
    conn = await getUTFConnection();
    const { startDate = '2026-03-01', endDate = '2026-03-21' } = req.query;

    console.log(`\n🔍 DEBUG: Testing kidney monitor queries from ${startDate} to ${endDate}`);    // Test 1: Check N185/Z49 patients
    console.log('\n--- Test 1: N185/Z49 patients ---');
    const [test1] = await conn.query(`
      SELECT COUNT(DISTINCT o.vn) as count
      FROM ovst o
      JOIN ovstdiag d ON o.vn = d.vn
      WHERE DATE(o.vstdate) BETWEEN ? AND ?
        AND (d.icd10 LIKE 'N185%' OR d.icd10 LIKE 'Z49%')
    ` as string, [startDate, endDate]);
    console.log('N185/Z49 record count:', test1);

    // Test 2: Get sample dialysis patients
    console.log('\n--- Test 2: Sample dialysis patients (LIMIT 3) ---');
    const [test2] = await conn.query(`
      SELECT 
        o.vn, o.hn, o.vstdate,
        pt.pname, pt.fname, pt.lname,
        ptt.name as pttname,
        d.icd10
      FROM ovst o
      LEFT JOIN patient pt ON o.hn = pt.hn
      LEFT JOIN pttype ptt ON pt.pttype = ptt.pttype
      JOIN ovstdiag d ON o.vn = d.vn
      WHERE DATE(o.vstdate) BETWEEN ? AND ?
        AND (d.icd10 LIKE 'N185%' OR d.icd10 LIKE 'Z49%')
      ORDER BY o.vstdate DESC
      LIMIT 3
    ` as string, [startDate, endDate]);
    console.log('Sample dialysis rows:', Array.isArray(test2) ? test2.length : 0);    // Test 3: Check opitemrece columns
    console.log('\n--- Test 3: OPITEMRECE columns ---');
    const [test3] = await conn.query(`DESCRIBE opitemrece` as string);
    const columns = (test3 as Record<string, unknown>[]).map(c => c.Field);
    console.log('Columns:', columns);

    // Test 4: Get sample opitemrece data for one patient
    let sampleVN = '';
    if (Array.isArray(test2) && test2.length > 0) {
      sampleVN = (test2[0] as Record<string, unknown>).vn as string;
    }

    console.log(`\n--- Test 4: OPITEMRECE data for VN ${sampleVN} ---`);
    const [test4] = await conn.query(`
      SELECT *
      FROM opitemrece
      WHERE vn = ?
      LIMIT 10
    ` as string, [sampleVN]);

    // Log the data for inspection
    if (Array.isArray(test4) && test4.length > 0) {
      console.log(`Found ${test4.length} items for this visit`);
      console.log('First item:', JSON.stringify(test4[0], null, 2));
      console.log('All items summary:');
      (test4 as Record<string, unknown>[]).forEach((item: Record<string, unknown>, idx: number) => {
        console.log(`  Item ${idx}: icode=${item.icode}, income=${item.income}, qty=${item.qty}, unitprice=${item.unitprice}, sum_price=${item.sum_price}`);
      });
    }

    res.json({
      success: true,
      debug: {
        test1,
        test2_count: Array.isArray(test2) ? test2.length : 0,
        test2_sample: Array.isArray(test2) ? test2.slice(0, 2) : [],
        opitemrece_columns: columns,
        sample_vn: sampleVN,
        sample_opitemrece_items: Array.isArray(test4) ? test4.slice(0, 3) : [],
      }
    });
  } catch (error) {
    console.error('Debug error:', error);
    res.json({ success: false, error: String(error) });
  } finally {
    conn?.release();
  }
});

// Health check endpoint
// --- Configuration API ---

// GET: ดึงข้อมูลการตั้งค่าธุรกิจ (Backend)
app.get('/api/config/receivable-mappings', async (_req, res) => {
  res.json({ success: true, data: RECEIVABLE_RIGHT_MAPPINGS });
});
app.post('/api/config/receivable-mappings', async (req, res) => {
  let rows;
  try { rows = validateReceivableMappings(req.body?.data); }
  catch (error) { return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'Mapping ไม่ถูกต้อง' }); }
  try {
    await setAppSetting(RECEIVABLE_MAPPING_SETTING_KEY, rows);
    applyReceivableMappings(rows);
    clearCache();
    res.json({ success: true });
  } catch { res.status(500).json({ success: false, error: 'บันทึก mapping ไม่สำเร็จ' }); }
});

app.get('/api/config/business-rules/backend', async (req, res) => {
  try {
    const configPath = path.join(__dirname, 'config', 'business_rules.json');
    const data = await readConfigWithFallback(configPath);
    res.json(data);
  } catch (error) {
    console.error('Error reading backend config:', error);
    res.status(500).json({ success: false, error: 'Cannot read backend configuration' });
  }
});

ensureRepstmTables()
  .then(async () => {
    console.log('✅ REP/STM/INV import tables ready in repstminv');
    const repair = await repairMisclassifiedEclaimRepImports();
    if (repair.found > 0) {
      console.log(`✅ REP/INV classification repair: found ${repair.found}, repaired ${repair.repaired}, failed ${repair.failed}`);
    }
  })
  .catch((error) => {
    console.error('❌ REP/STM/INV table setup failed:', error);
  });

ensureNhsoClosePrivilegeTable()
  .then(() => {
    console.log('✅ NHSO close privilege table ready in HOSxP');
  })
  .catch((error) => {
    console.error('❌ NHSO close privilege table setup failed:', error);
  });

app.post('/api/fdh/import-status', async (req, res) => {
  try {
    const { jwtToken, hcode, environment, transactionUids } = req.body as {
      jwtToken?: string;
      hcode?: string;
      environment?: 'prd' | 'uat';
      transactionUids?: string[];
    };

    const mergedConfig = await getResolvedFdhApiConfig({
      ...(environment ? { environment } : {}),
      ...(hcode ? { hcode } : {})
    });

    const token = jwtToken?.trim();
    const finalHcode = String(hcode || mergedConfig.hcode || '').trim();
    const finalEnvironment = String(environment || mergedConfig.environment || 'prd') as 'prd' | 'uat';
    const apiBaseUrl = String(mergedConfig.apiBaseUrl || '').replace(/\/+$/, '');

    if (!token) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ JWT token' });
    }

    if (!finalHcode) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ HCODE' });
    }

    if (!transactionUids || !Array.isArray(transactionUids) || transactionUids.length === 0) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ transaction_uid อย่างน้อย 1 รายการ' });
    }

    const uniqueTransactionUids = Array.from(new Set(transactionUids.map(item => String(item).trim()).filter(Boolean)));
    const endpoint = `${apiBaseUrl.replace(/\/+$/, '')}/api/v2/reservation/get`;

    const responses = await Promise.all(uniqueTransactionUids.map(async (transactionUid) => {
      const requestPayload = {
        transaction_uid: transactionUid,
        hcode: finalHcode
      };

      try {
        const response = await fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(requestPayload)
        });

        const responseJson = await response.json().catch(() => ({}));
        await saveFdhStatusImportLog({
          transactionUid,
          hcode: finalHcode,
          environment: finalEnvironment,
          responseStatus: Number(responseJson.status || response.status) || response.status,
          responseMessage: String(responseJson.message || ''),
          responseMessageTh: String(responseJson.message_th || ''),
          requestPayload,
          responsePayload: responseJson
        });

        return {
          transaction_uid: transactionUid,
          request_payload: requestPayload,
          response_payload: responseJson,
          response_status: Number(responseJson.status || response.status) || response.status,
          response_message: responseJson.message || response.statusText,
          response_message_th: responseJson.message_th || ''
        };
      } catch (error) {
        const errorPayload = {
          status: 500,
          message: 'request failed',
          message_th: (error as Error).message
        };

        await saveFdhStatusImportLog({
          transactionUid,
          hcode: finalHcode,
          environment: finalEnvironment,
          responseStatus: 500,
          responseMessage: 'request failed',
          responseMessageTh: (error as Error).message,
          requestPayload,
          responsePayload: errorPayload
        });

        return {
          transaction_uid: transactionUid,
          request_payload: requestPayload,
          response_payload: errorPayload,
          response_status: 500,
          response_message: 'request failed',
          response_message_th: (error as Error).message
        };
      }
    }));

    res.json({
      success: true,
      endpoint,
      imported: responses.length,
      data: responses
    });
  } catch (error) {
    console.error('Error importing FDH status:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการนำเข้าสถานะจาก FDH' });
  }
});

app.get('/api/fdh/import-status/logs', async (req, res) => {
  try {
    const limit = Number(req.query.limit || 50);
    const data = await getFdhStatusImportLogs(limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching FDH import logs:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านประวัติการนำเข้าสถานะ' });
  }
});

app.post(
  '/api/repstm/analyze-archive',
  express.raw({ type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'], limit: '50mb' }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ success: false, error: 'ไม่พบข้อมูลไฟล์ ZIP' });
      }
      const encodedName = String(req.headers['x-source-filename'] || 'archive.zip');
      let sourceFilename = 'archive.zip';
      try {
        sourceFilename = decodeURIComponent(encodedName).trim() || 'archive.zip';
      } catch {
        sourceFilename = encodedName.trim() || 'archive.zip';
      }
      if (!/\.zip$/i.test(sourceFilename)) {
        return res.status(400).json({ success: false, error: 'รองรับเฉพาะไฟล์ ZIP' });
      }
      const analysis = analyzeRepstmArchive(req.body, sourceFilename);
      res.json({ success: true, data: analysis });
    } catch (error) {
      console.error('Error analyzing REP/STM ZIP:', error);
      res.status(422).json({ success: false, error: (error as Error).message || 'อ่าน ZIP ไม่สำเร็จ' });
    }
  },
);

app.post('/api/repstm/import', async (req, res) => {
  try {
    const { dataType, sourceFilename, fileSize, fileHash, sheetName, isSubfile, importedBy, notes, rows, forceReimport } = req.body as {
      dataType?: 'REP' | 'STM' | 'INV';
      sourceFilename?: string;
      fileSize?: number;
      fileHash?: string;
      sheetName?: string;
      isSubfile?: boolean;
      importedBy?: string;
      notes?: string;
      rows?: Record<string, unknown>[];
      forceReimport?: boolean;
    };

    const normalizedType = String(dataType || '').toUpperCase() as 'REP' | 'STM' | 'INV';
    if (!['REP', 'STM', 'INV'].includes(normalizedType)) {
      return res.status(400).json({ success: false, error: 'dataType ต้องเป็น REP, STM หรือ INV' });
    }

    if (!sourceFilename || !String(sourceFilename).trim()) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุชื่อไฟล์ต้นทาง' });
    }

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, error: 'ไม่พบข้อมูลสำหรับนำเข้า' });
    }

    const sanitizedRows = rows
      .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
      .map((row) => Object.fromEntries(
        Object.entries(row).map(([key, value]) => [String(key).trim(), value ?? ''])
      ));

    if (sanitizedRows.length === 0) {
      return res.status(400).json({ success: false, error: 'ข้อมูลหลังแปลงไฟล์ไม่อยู่ในรูปแบบตาราง' });
    }

    const filenameDetectedType = detectTypeFromFileName(String(sourceFilename).trim());
    const effectiveDataType: 'REP' | 'STM' | 'INV' =
      (filenameDetectedType === 'STM' || filenameDetectedType === 'INV') && normalizedType === 'REP'
        ? filenameDetectedType
        : normalizedType;

    const result = await importRepstmRows({
      dataType: effectiveDataType,
      sourceFilename: String(sourceFilename).trim(),
      fileSize: Number.isFinite(fileSize) ? Number(fileSize) : undefined,
      fileHash: /^[a-f0-9]{64}$/i.test(String(fileHash || '')) ? String(fileHash).toLowerCase() : undefined,
      sheetName: sheetName ? String(sheetName).trim() : undefined,
      isSubfile: isSubfile === true,
      importedBy: importedBy ? String(importedBy).trim() : undefined,
      notes: notes ? String(notes).trim() : undefined,
      rows: sanitizedRows,
      forceReimport: forceReimport === true,
    });

    if (!result.success) {
      throw result.error || new Error('Import failed');
    }

    res.json({
      success: true,
      duplicate: Boolean((result as Record<string, unknown>).duplicate),
      skipped: Boolean((result as Record<string, unknown>).skipped),
      replaced: Boolean((result as Record<string, unknown>).replaced),
      replacedBatchId: (result as Record<string, unknown>).replacedBatchId || null,
      forced: Boolean((result as Record<string, unknown>).forced),
      message: typeof (result as Record<string, unknown>).message === 'string'
        ? String((result as Record<string, unknown>).message)
        : `นำเข้า ${normalizedType} สำเร็จ`,
      batchId: result.batchId,
      rowCount: result.rowCount,
    });
  } catch (error) {
    console.error('Error importing REP/STM/INV:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการนำเข้า REP/STM/INV' });
  }
});

app.post('/api/repstm/preflight', async (req, res) => {
  try {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    if (files.length === 0 || files.length > 1000) {
      return res.status(400).json({ success: false, error: 'กรุณาส่งรายการไฟล์ 1-1,000 ไฟล์' });
    }
    const data = await preflightRepstmImportFiles(files.map((file: Record<string, unknown>) => ({
      filename: String(file?.filename || ''),
      size: Number(file?.size),
      hash: String(file?.hash || ''),
    })));
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error checking REP/STM/INV import files:', error);
    res.status(500).json({ success: false, error: 'ตรวจสอบไฟล์ที่เคยนำเข้าไม่สำเร็จ' });
  }
});

app.get('/api/repstm/batches', async (req, res) => {
  try {
    const dataType = req.query.dataType ? String(req.query.dataType).toUpperCase() as 'REP' | 'STM' | 'INV' : undefined;
    const limit = Number(req.query.limit || 20);
    const data = await getRepstmImportBatches(dataType, limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching REP/STM/INV batches:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านประวัติการนำเข้า REP/STM/INV' });
  }
});

app.get('/api/repstm/batches/:batchId', async (req, res) => {
  try {
    const batchId = Number(req.params.batchId);
    if (!Number.isInteger(batchId) || batchId <= 0) {
      return res.status(400).json({ success: false, error: 'หมายเลข batch ไม่ถูกต้อง' });
    }
    const data = await getRepstmImportBatchDetail(batchId, Number(req.query.limit || 2000));
    if (!data) return res.status(404).json({ success: false, error: 'ไม่พบ batch ที่ต้องการ' });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching REP/STM batch detail:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านรายละเอียด batch' });
  }
});

app.get('/api/repstm/manage/search', async (req, res) => {
  try {
    const filters = normalizeRepstmSearchFilters(req.query as Record<string, unknown>);
    const data = await searchRepstmManagedBatches(filters);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error searching REP/STM/INV management rows:', error);
    res.status(500).json({ success: false, error: 'ค้นหาข้อมูล REP/STM/INV ไม่สำเร็จ' });
  }
});

app.delete('/api/repstm/manage/batches/:batchId', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const validation = validateRepstmBatchDeletion(req.params.batchId, req.body as Record<string, unknown>);
    if (!validation.valid) return res.status(400).json({ success: false, error: validation.error });
    const result = await deleteRepstmManagedBatch({
      batchId: validation.batchId,
      reason: validation.reason,
      deletedBy: String(req.authUser?.display_name || req.authUser?.username || 'admin'),
    });
    res.json({ success: true, data: result, message: `ลบ batch #${result.batchId} แล้ว` });
  } catch (error) {
    console.error('Error deleting REP/STM/INV batch:', error);
    res.status(500).json({ success: false, error: (error as Error).message || 'ลบ batch ไม่สำเร็จ' });
  }
});

app.get('/api/dashboard/rights-service', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || startDate).trim();
    const periodMode = String(req.query.periodMode || 'day').trim().toLowerCase() as 'day' | 'month' | 'year';
    const patientType = String(req.query.patientType || 'ALL').trim().toUpperCase() as 'ALL' | 'OPD' | 'IPD';
    const fundGroup = String(req.query.fundGroup || 'ALL').trim().toUpperCase();
    const data = await getRightsServiceDashboard({
      startDate,
      endDate,
      periodMode,
      patientType,
      fundGroup,
    });
    res.json({ success: true, data });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูลแดชบอร์ดสิทธิรับบริการได้';
    res.status(400).json({ success: false, error: msg });
  }
});

app.get('/api/repstm/archive/files', async (req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const subdir = String(cfg.archiveSubdir || 'downloads/nhso-repstm')
      .replace(/\.\./g, '')
      .replace(/^[\\/]+/, '');
    const rootDir = path.resolve(process.cwd(), subdir);

    let importedFilenames: Set<string> | undefined;
    let repstmConn;
    try {
      repstmConn = await getRepstmConnection();
      const [rows] = (await repstmConn.query(
        `SELECT DISTINCT source_filename FROM repstm_import_batch WHERE source_filename IS NOT NULL AND source_filename <> ''`,
      )) as [Array<{ source_filename?: string }>, unknown];
      importedFilenames = new Set(
        rows.map((r) => String(r.source_filename || '').trim().toLowerCase()).filter(Boolean),
      );
    } catch {
      importedFilenames = undefined;
    } finally {
      if (repstmConn) repstmConn.release();
    }

    const data = await listRepstmArchiveFiles(
      rootDir,
      {
        yearMonth: String(req.query.yearMonth || '').trim() || undefined,
        fileType: String(req.query.fileType || '').trim() || undefined,
        schemeCode: String(req.query.schemeCode || '').trim() || undefined,
        patientType: String(req.query.patientType || '').trim() || undefined,
        importStatus: String(req.query.importStatus || '').trim() || undefined,
        search: String(req.query.search || '').trim() || undefined,
      },
      importedFilenames,
    );

    res.json({ success: true, data });
  } catch (error) {
    console.error('Error listing REP/STM/INV archive files:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถอ่านรายการไฟล์ REP/STM/INV บนเซิร์ฟเวอร์ได้' });
  }
});

app.get('/api/repstm/archive/download', async (req, res) => {
  try {
    const relPath = String(req.query.path || '').trim();
    if (!relPath) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ path ของไฟล์ที่ต้องการดาวน์โหลด' });
    }
    const cfg = await getResolvedNhsoEclaimConfig();
    const subdir = String(cfg.archiveSubdir || 'downloads/nhso-repstm')
      .replace(/\.\./g, '')
      .replace(/^[\\/]+/, '');
    const rootDir = path.resolve(process.cwd(), subdir);
    const absPath = resolveSafeArchiveFilePath(rootDir, relPath);
    const stat = await fs.stat(absPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      return res.status(404).json({ success: false, error: 'ไม่พบไฟล์ที่ต้องการบนเซิร์ฟเวอร์' });
    }
    const filename = path.basename(absPath);
    const encodedName = encodeURIComponent(filename);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodedName}`);
    const content = await fs.readFile(absPath);
    res.send(content);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'ดาวน์โหลดไฟล์ไม่สำเร็จ';
    res.status(400).json({ success: false, error: msg });
  }
});

app.post('/api/repstm/archive/download-zip', async (req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const subdir = String(cfg.archiveSubdir || 'downloads/nhso-repstm')
      .replace(/\.\./g, '')
      .replace(/^[\\/]+/, '');
    const rootDir = path.resolve(process.cwd(), subdir);

    let paths: string[] = Array.isArray(req.body?.paths)
      ? req.body.paths.map((p: unknown) => String(p || '').trim()).filter(Boolean)
      : [];
    const yearMonth = String(req.body?.yearMonth || '').trim();
    const fileType = String(req.body?.fileType || '').trim().toUpperCase();

    if (paths.length === 0 && yearMonth) {
      const listed = await listRepstmArchiveFiles(rootDir, {
        yearMonth,
        fileType: fileType && fileType !== 'ALL' ? fileType : undefined,
      });
      paths = listed.files.map((f) => f.relativePath);
    }

    const { buffer, fileCount } = await buildRepstmArchiveZipBuffer(rootDir, paths);
    const labelParts = [
      'REP_STM_INV',
      yearMonth && yearMonth !== 'ALL' ? yearMonth : '',
      fileType && fileType !== 'ALL' ? fileType : '',
      `${fileCount}files`,
    ].filter(Boolean);
    const zipFilename = `${labelParts.join('_')}.zip`;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
    res.send(buffer);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'สร้างไฟล์ ZIP ไม่สำเร็จ';
    res.status(400).json({ success: false, error: msg });
  }
});

app.get('/api/repstm/:dataType', async (req, res) => {
  try {
    const dataType = String(req.params.dataType || '').toUpperCase() as 'REP' | 'STM' | 'INV';
    if (!['REP', 'STM', 'INV'].includes(dataType)) {
      return res.status(400).json({ success: false, error: 'dataType ต้องเป็น REP, STM หรือ INV' });
    }

    const limit = Number(req.query.limit || 200);
    const visit = {
      vn: String(req.query.vn || '').trim() || undefined,
      an: String(req.query.an || '').trim() || undefined,
      hn: String(req.query.hn || '').trim() || undefined,
    };
    if (String(req.query.visitOnly || '') === 'true' && !visit.vn && !visit.an) {
      return res.json({ success: true, data: [] });
    }
    const data = dataType === 'REP'
      ? await getRepDataRows(limit, visit)
      : String(req.query.visitOnly || '') === 'true'
        ? await getStatementVisitRows(dataType, limit, visit)
        : await getRepstmImportedRows(dataType, limit, visit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching REP/STM/INV rows:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านข้อมูล REP/STM/INV' });
  }
});

app.post('/api/fdh/claim-detail/import', async (req, res) => {
  try {
    const { sourceFilename, sheetName, importedBy, sentAt, notes, rows } = req.body as {
      sourceFilename?: string;
      sheetName?: string;
      importedBy?: string;
      sentAt?: string;
      notes?: string;
      rows?: Record<string, unknown>[];
    };

    if (!sourceFilename || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, error: 'กรุณาเลือกไฟล์ FDH ClaimDetail ที่มีข้อมูล' });
    }

    const result = await importFdhClaimDetailRows({
      sourceFilename: String(sourceFilename).trim(),
      sheetName: sheetName ? String(sheetName).trim() : undefined,
      importedBy: importedBy ? String(importedBy).trim() : undefined,
      sentAt: sentAt ? String(sentAt).trim() : undefined,
      notes: notes ? String(notes).trim() : undefined,
      rows,
    });

    if (!result.success) {
      throw result.error || new Error('Import FDH ClaimDetail failed');
    }

    return res.json({
      success: true,
      duplicate: result.duplicate,
      batchId: result.batchId,
      rowCount: result.rowCount,
      opCount: result.opCount || 0,
      ipCount: result.ipCount || 0,
      message: result.message,
    });
  } catch (error) {
    console.error('Error importing FDH ClaimDetail:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการนำเข้า FDH ClaimDetail' });
  }
});

app.get('/api/fdh/claim-detail/batches', async (req, res) => {
  try {
    const limit = Number(req.query.limit || 20);
    const data = await getFdhClaimDetailBatches(limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching FDH ClaimDetail batches:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านประวัตินำเข้า FDH ClaimDetail' });
  }
});

app.get('/api/fdh/claim-detail/summary', async (_req, res) => {
  try {
    const data = await getFdhClaimDetailSummary();
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching FDH ClaimDetail summary:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านยอดรวมนำเข้า FDH ClaimDetail' });
  }
});

app.get('/api/fdh/claim-detail/rows', async (req, res) => {
  try {
    const data = await getFdhClaimDetailRows({
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching FDH ClaimDetail rows:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านข้อมูล FDH ClaimDetail' });
  }
});

app.get(['/api/reconciliation/stm-zero', '/api/reconciliation/rep-sheet-zero'], async (req, res) => {
  const repSheetZero = req.path.endsWith('/rep-sheet-zero');
  const startDate = String(req.query.startDate || '');
  const endDate = String(req.query.endDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
    return res.status(400).json({ success: false, error: 'กรุณาระบุช่วงวันที่นำเข้าให้ถูกต้อง' });
  }
  try {
    const selectedIds = req.query.sourceId ? [String(req.query.sourceId)]
      : req.query.checkIds ? String(req.query.checkIds).split(',').filter(Boolean) : undefined;
    if (selectedIds && (selectedIds.length > 200 || selectedIds.some(id => !/^(stm|raw)-[1-9]\d*$/.test(id)))) {
      return res.status(400).json({ success: false, error: 'ระบุรหัสแถวให้ถูกต้อง ครั้งละไม่เกิน 200 แถว' });
    }
    const rows = await readStmZeroRows(startDate, endDate, repSheetZero ? 'rep-sheet-zero' : 'stm', selectedIds);
    if (req.query.checkIds) {
      const ids = String(req.query.checkIds).split(',').filter(Boolean);
      if (ids.length > 200) return res.status(400).json({ success: false, error: 'ตรวจได้ครั้งละไม่เกิน 200 แถว' });
      const eligible = repSheetZero
        ? rows.filter(r => ids.includes(r.id) && r.matched && Boolean(r.vn || r.an))
        : rows.filter(r => ids.includes(r.id) && canPrepareZeroResend(r));
      return res.json({ success: true, data: eligible });
    }
    if (req.query.sourceId) {
      const row = rows.find(r => r.id === String(req.query.sourceId));
      if (!row) return res.status(404).json({ success: false, error: 'ไม่พบแถวในช่วงวันที่นำเข้า' });
      return res.json({ success: true, data: await readStmZeroSource(row) });
    }
    const search = String(req.query.search || '').trim().toLowerCase();
    const fdhStatus = String(req.query.fdhStatus || '').trim().toLowerCase();
    const lifecycle = String(req.query.lifecycle || 'all').trim().toLowerCase();
    const filtered = rows.filter(r => (!req.query.action || r.action === req.query.action)
      && (!search || [r.hn, r.vn, r.an, r.tran_id, r.errorcode, r.verifycode, r.source_filename, r.statement_no, ...Object.values(r.raw_data).filter(v => typeof v === 'string') as string[]].some(v => v.toLowerCase().includes(search)))
      && (req.query.match !== 'unmatched' || !r.matched) && (req.query.match !== 'matched' || r.matched)
      && (!fdhStatus || fdhStatus === 'all'
        || (fdhStatus === 'unsent' && !r.last_fdh_sent_at)
        || (fdhStatus === 'sent_today' && Boolean(r.fdh_sent_today))
        || ((fdhStatus === 'sent_previously' || fdhStatus === 'sent_any') && Boolean(r.last_fdh_sent_at)))
      && (!lifecycle || lifecycle === 'all' || r.lifecycle_status === lifecycle));
    const exportAll = req.query.exportAll === 'true' || req.query.all === 'true';
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = exportAll ? filtered.length : Math.min(200, Math.max(10, Math.floor(Number(req.query.pageSize) || 50)));
    const groups = Object.entries(ZERO_ACTION_LABELS).map(([action, label]) => ({ action, label, count: filtered.filter(r => r.action === action).length }));
    res.json({ success: true, data: exportAll ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length,
      summary: { total: filtered.length, confirmedZero: filtered.filter(r => r.paid_amount === 0).length,
        unknownPayment: filtered.filter(r => r.paid_amount == null).length,
        matched: filtered.filter(r => r.matched).length, unmatched: filtered.filter(r => !r.matched).length,
        paidElsewhere: filtered.filter(r => r.has_payment).length,
        prepareCandidates: repSheetZero ? filtered.filter(r => r.matched && Boolean(r.vn || r.an)).length : filtered.filter(canPrepareZeroResend).length,
        requestedAmount: filtered.reduce((sum, r) => sum + (r.amount || 0), 0), groups,
        fdh: {
          unsent: rows.filter(r => !r.last_fdh_sent_at).length,
          sentToday: rows.filter(r => r.fdh_sent_today).length,
          sentAny: rows.filter(r => Boolean(r.last_fdh_sent_at)).length,
          total: rows.length,
        },
        lifecycle: {
          actionRequired: rows.filter(r => r.lifecycle_status === 'action_required').length,
          pending: rows.filter(r => r.lifecycle_status === 'pending').length,
          resolved: rows.filter(r => r.lifecycle_status === 'resolved').length,
          total: rows.length,
        } },
      snapshot: new Date().toISOString(), page, pageSize });
  } catch (error) {
    // Do not log imported rows or patient identifiers.
    res.status(500).json({ success: false, error: 'อ่านข้อมูล audit ไม่สำเร็จ กรุณาตรวจฐาน STM และ HIS' });
  }
});

// Auto-Fix endpoints for REP Data Sheet 0
app.post('/api/reconciliation/rep-sheet-zero/detect-fix', async (req, res) => {
  try {
    const { vn, an, hn, errorcode, verifycode, reason } = req.body || {};
    const result = await detectRepSheetZeroFix({ vn, an, hn, errorcode, verifycode, reason });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ตรวจหาข้อผิดพลาดไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/reconciliation/rep-sheet-zero/apply-fix', async (req, res) => {
  try {
    const { vn, an, fixType } = req.body || {};
    const actorName = (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin';
    const result = await applyRepSheetZeroFix({ vn, an, fixType, actorName });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขอัตโนมัติไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/reconciliation/rep-sheet-zero/batch-fix', async (req, res) => {
  try {
    const { items, all, startDate, endDate, fdhStatus, lifecycle, action, match, search } = req.body || {};
    const actorName = (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin';
    let targetItems: Array<{ vn: string; an?: string; hn?: string }> = items || [];
    if (all) {
      const rows = await readStmZeroRows(startDate, endDate, 'rep-sheet-zero');
      const filtered = rows.filter(r => (!action || r.action === action)
        && (!search || [r.hn, r.vn, r.an, r.tran_id, r.errorcode, r.verifycode, r.source_filename, r.statement_no, ...Object.values(r.raw_data).filter(v => typeof v === 'string') as string[]].some(v => v.toLowerCase().includes(String(search).toLowerCase())))
        && (match !== 'unmatched' || !r.matched) && (match !== 'matched' || r.matched)
        && (!fdhStatus || fdhStatus === 'all'
          || (fdhStatus === 'unsent' && !r.last_fdh_sent_at)
          || (fdhStatus === 'sent_today' && Boolean(r.fdh_sent_today))
          || ((fdhStatus === 'sent_previously' || fdhStatus === 'sent_any') && Boolean(r.last_fdh_sent_at)))
        && (!lifecycle || lifecycle === 'all' || r.lifecycle_status === lifecycle));
      targetItems = filtered
        .filter(r => Boolean(r.vn || r.an))
        .map(r => ({ vn: r.vn, an: r.an, hn: r.hn }));
    }
    const result = await batchApplyRepSheetZeroFix({ items: targetItems, actorName });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขแบบกลุ่มไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

// Helper to resolve ovst.vn for REP/Deny rows (handles AN-only IPD rows or AN stored in vn column)
const resolveRepDenyVisitIds = async <T extends { visitKey?: string; vn?: string; an?: string }>(
  rawItems: T[],
) => {
  const capped = rawItems.slice(0, 100);
  const candidateAns = Array.from(new Set(
    capped.flatMap((it) => [String(it.an || '').trim(), String(it.vn || '').trim()]).filter(Boolean),
  ));
  const candidateVns = Array.from(new Set(
    capped.map((it) => String(it.vn || '').trim()).filter(Boolean),
  ));

  const anToVn = new Map<string, string>();
  const existingVns = new Set<string>();
  if (candidateAns.length > 0 || candidateVns.length > 0) {
    const connection = await getUTFConnection();
    try {
      if (candidateAns.length > 0) {
        const [iptRows] = await connection.query(
          `SELECT an, vn FROM ipt WHERE an IN (?) AND vn IS NOT NULL AND TRIM(vn) <> ''`,
          [candidateAns],
        );
        if (Array.isArray(iptRows)) {
          for (const row of iptRows as Array<{ an?: string; vn?: string }>) {
            const an = String(row.an || '').trim();
            const vn = String(row.vn || '').trim();
            if (an && vn) anToVn.set(an, vn);
          }
        }
      }
      if (candidateVns.length > 0) {
        const [ovstRows] = await connection.query(
          `SELECT vn FROM ovst WHERE vn IN (?)`,
          [candidateVns],
        );
        if (Array.isArray(ovstRows)) {
          for (const row of ovstRows as Array<{ vn?: string }>) {
            const vn = String(row.vn || '').trim();
            if (vn) existingVns.add(vn);
          }
        }
      }
    } finally {
      connection.release();
    }
  }

  return { capped, anToVn, existingVns };
};

app.post('/api/reconciliation/rep-deny/resolve-vns', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items as Array<{ visitKey: string; vn?: string; an?: string }> : [];
    const { capped, anToVn, existingVns } = await resolveRepDenyVisitIds(items);
    const resolved: Record<string, string> = {};
    for (const item of capped) {
      const visitKey = String(item.visitKey || '').trim();
      const rawAn = String(item.an || '').trim();
      const rawVn = String(item.vn || '').trim();
      const vn = (rawAn && anToVn.get(rawAn))
        || (rawVn && existingVns.has(rawVn) ? rawVn : '')
        || (rawVn && anToVn.get(rawVn))
        || rawVn;
      if (visitKey && vn) resolved[visitKey] = vn;
    }
    return res.json({ success: true, data: resolved });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ค้นหา VN จาก HOSxP ไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/reconciliation/rep-deny/detect-batch', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items)
      ? req.body.items as Array<{ visitKey: string; vn?: string; an?: string; hn?: string; errorcode?: string; verifycode?: string }>
      : [];
    const { capped, anToVn, existingVns } = await resolveRepDenyVisitIds(items);
    const resultsByVisitKey: Record<string, {
      visitKey: string;
      resolvedVn: string;
      an: string;
      canAutoFix: boolean;
      opportunities: Array<{ fixType: string; title: string; detail: string; autoFixable: boolean }>;
    }> = {};

    for (const item of capped) {
      const visitKey = String(item.visitKey || '').trim();
      if (!visitKey) continue;
      const rawAn = String(item.an || '').trim();
      const rawVn = String(item.vn || '').trim();
      const resolvedVn = (rawAn && anToVn.get(rawAn))
        || (rawVn && existingVns.has(rawVn) ? rawVn : '')
        || (rawVn && anToVn.get(rawVn))
        || rawVn;
      const effectiveAn = rawAn || (rawVn && anToVn.has(rawVn) ? rawVn : '');

      const detected = await detectRepSheetZeroFix({
        vn: resolvedVn,
        an: effectiveAn || undefined,
        hn: item.hn,
        errorcode: item.errorcode,
        verifycode: item.verifycode,
      });

      resultsByVisitKey[visitKey] = {
        visitKey,
        resolvedVn: detected.vn || resolvedVn,
        an: effectiveAn,
        canAutoFix: detected.canAutoFix,
        opportunities: detected.opportunities,
      };
    }

    return res.json({ success: true, data: resultsByVisitKey });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ตรวจหาแนวทางแก้ไขอัตโนมัติไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

// Resolution endpoints for REP Data Sheet 0
app.post('/api/reconciliation/rep-sheet-zero/resolve', async (req, res) => {
  try {
    const { items, status, reason, note } = req.body || {};
    const actorName = (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin';
    const result = await resolveRepSheetZeroItems({
      items: Array.isArray(items) ? items : [],
      status: status || 'resolved',
      reason: reason || 'ตัดยอด / ตรวจสอบผ่านแล้ว',
      user: actorName,
      note,
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'บันทึกตัดยอดไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/reconciliation/rep-sheet-zero/unresolve', async (req, res) => {
  try {
    const { auditIds } = req.body || {};
    const result = await unresolveRepSheetZeroItems(Array.isArray(auditIds) ? auditIds : []);
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ยกเลิกการตัดยอดไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/reconciliation/rep-sheet-zero/auto-sync-resolve', async (req, res) => {
  try {
    const { startDate, endDate } = req.body || {};
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุช่วงวันที่' });
    }
    const result = await autoSyncResolveRepSheetZero(String(startDate), String(endDate));
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ซิงค์ตัดยอดอัตโนมัติไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/receivables/reconciliation', async (req, res) => {
  try {
    const page = req.query.page ? Math.max(1, Number(req.query.page)) : 1;
    const rawPageSize = req.query.pageSize !== undefined ? String(req.query.pageSize).trim().toLowerCase() : '100';
    const isFetchAll = rawPageSize === '0' || rawPageSize === 'all';
    const pageSize = isFetchAll ? 0 : Math.min(50000, Math.max(10, Number(rawPageSize) || 100));
    const result = await getVisitRepStmComparison({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      claimStatus: req.query.claimStatus ? String(req.query.claimStatus) : undefined,
      patientRight: req.query.patientRight ? String(req.query.patientRight) : undefined,
      hosxpRight: req.query.hosxpRight ? String(req.query.hosxpRight) : undefined,
      financeRight: req.query.financeRight ? String(req.query.financeRight) : undefined,
      compareStatus: req.query.compareStatus ? String(req.query.compareStatus) : undefined,
      page,
      pageSize,
    });
    res.json({ success: true, ...result, page, pageSize });
  } catch {
    console.error('Reconciliation database read failed');
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดข้อมูลกระทบยอด REP/STM' });
  }
});

app.get('/api/uc-outside-cup/dashboard', async (req, res) => {
  try {
    const page = req.query.page ? Math.max(1, Number(req.query.page)) : 1;
    const rawPageSize = req.query.pageSize !== undefined ? String(req.query.pageSize).trim().toLowerCase() : '100';
    const isFetchAll = rawPageSize === '0' || rawPageSize === 'all';
    const pageSize = isFetchAll ? 0 : Math.min(50000, Math.max(10, Number(rawPageSize) || 100));
    const result = await getUcOutsideCupDashboard({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      compareStatus: req.query.compareStatus ? String(req.query.compareStatus) : undefined,
      hmain: req.query.hmain ? String(req.query.hmain) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page,
      pageSize,
    });
    res.json({ success: true, ...result, page, pageSize });
  } catch (error) {
    console.error('Error fetching UC outside CUP dashboard:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดข้อมูล UC นอก CUP ในจังหวัด' });
  }
});

app.get('/api/uc-outside-cup/walkin-audit', async (req, res) => {
  try {
    const data = await getUcOutsideCupWalkinAudit({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 100,
      missingOnly: String(req.query.missingOnly || 'true') !== 'false',
    });
    return res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ตรวจสอบ WALKIN ไม่สำเร็จ';
    return res.status(/วันที่|ปีงบประมาณ/.test(message) ? 400 : 500).json({ success: false, error: message });
  }
});

app.get('/api/uc-outside-cup/walkin-clinical-audit', async (req, res) => {
  try {
    const data = await getUcOutsideCupClinicalAudit({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      serviceCategory: req.query.serviceCategory === 'DENTAL' || req.query.serviceCategory === 'GENERAL' ? req.query.serviceCategory : 'ALL',
      auditStatus: req.query.auditStatus === 'CRITICAL' || req.query.auditStatus === 'WARNING' || req.query.auditStatus === 'VALID' ? req.query.auditStatus : 'ALL',
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 50,
    });
    return res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ตรวจสอบเวชระเบียน WALKIN ไม่สำเร็จ';
    return res.status(/วันที่|ปีงบประมาณ/.test(message) ? 400 : 500).json({ success: false, error: message });
  }
});

app.post('/api/uc-outside-cup/walkin-insert', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser;
    const isAuto = Boolean(req.body?.auto) || req.body?.confirmation === 'AUTO';
    const data = await insertMissingUcOutsideCupWalkin({
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      configurationKey: req.body?.configurationKey ? String(req.body.configurationKey) : undefined,
      expectedCount: Number(req.body?.expectedCount || 0),
      confirmation: String(req.body?.confirmation || (isAuto ? 'AUTO' : '')),
      auto: isAuto,
      actorUserId: Number(user?.id || 0) || null,
      actorName: String(user?.display_name || user?.username || 'admin'),
    });
    return res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'เพิ่มรายการ WALKIN ไม่สำเร็จ';
    const status = /ยืนยัน|ไม่พบรายการ|วันที่|ปีงบประมาณ/.test(message) ? 400 : message.includes('จำนวนรายการเปลี่ยน') ? 409 : 500;
    console.error('Insert UC outside CUP WALKIN failed:', message);
    return res.status(status).json({ success: false, error: message });
  }
});

app.post('/api/uc-outside-cup/walkin-clinical-fix-single', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser;
    const vn = String(req.body?.vn || '').trim();
    if (!vn) return res.status(400).json({ success: false, error: 'ระบุ VN ไม่ถูกต้อง' });
    const result = await fixWalkinClinicalIssueSingle({
      vn,
      actorUserId: Number(user?.id || 0) || null,
      actorName: String(user?.display_name || user?.username || 'admin'),
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขข้อมูลทางคลินิกไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/uc-outside-cup/walkin-clinical-fix-batch', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser;
    const vns = Array.isArray(req.body?.vns) ? req.body.vns : [];
    if (!vns.length) return res.status(400).json({ success: false, error: 'ไม่พบรายการ VN ที่ต้องการแก้ไข' });
    const result = await batchFixWalkinClinicalIssues({
      vns,
      actorUserId: Number(user?.id || 0) || null,
      actorName: String(user?.display_name || user?.username || 'admin'),
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขข้อมูลทางคลินิกแบบกลุ่มไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/uc-outside-cup/batch-status', async (_req, res) => {
  try {
    const status = await getUcWalkinBatchStatus();
    return res.json({ success: true, data: status });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ไม่สามารถอ่านสถานะ Batch ได้';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/uc-outside-cup/batch-config', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const updated = await saveUcWalkinBatchConfig(req.body || {});
    return res.json({ success: true, data: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'บันทึกการตั้งค่า Batch ไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/uc-outside-cup/batch-run-now', requireAdmin, async (_req: AuthenticatedRequest, res) => {
  try {
    const summary = await runUcWalkinBatchJob('manual');
    return res.json({ success: true, data: summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'รัน Batch ไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/dental-audit/visits', async (req, res) => {
  try {
    const data = await getDentalClinicalAudit({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      scheme: (req.query.scheme as any) || 'ALL',
      category: (req.query.category as any) || 'ALL',
      auditStatus: (req.query.auditStatus as any) || 'ALL',
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 50,
    });
    return res.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ตรวจสอบเวชระเบียนทันตกรรมไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/dental-audit/fix-single', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser;
    const vn = String(req.body?.vn || '').trim();
    if (!vn) return res.status(400).json({ success: false, error: 'ระบุ VN ไม่ถูกต้อง' });
    const result = await fixDentalClinicalVisit({
      vn,
      actorUserId: Number(user?.id || 0) || null,
      actorName: String(user?.display_name || user?.username || 'admin'),
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขข้อมูลทันตกรรมไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/dental-audit/fix-batch', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser;
    const vns = Array.isArray(req.body?.vns) ? req.body.vns : [];
    if (!vns.length) return res.status(400).json({ success: false, error: 'ไม่พบรายการ VN ที่ต้องการแก้ไข' });
    const result = await batchFixDentalClinicalVisits({
      vns,
      actorUserId: Number(user?.id || 0) || null,
      actorName: String(user?.display_name || user?.username || 'admin'),
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'แก้ไขข้อมูลทันตกรรมแบบกลุ่มไม่สำเร็จ';
    return res.status(500).json({ success: false, error: message });
  }
});

// ============================================================================
// KTB EDC Approve Code Import & Matching Routes
// ============================================================================

app.post('/api/ktb-approve/upload-and-match', async (req, res) => {
  try {
    const { filename, fileBase64, fileContent } = req.body as {
      filename?: string;
      fileBase64?: string;
      fileContent?: string;
    };

    let buffer: Buffer;
    if (fileBase64) {
      const base64Clean = fileBase64.replace(/^data:.*?;base64,/, '');
      buffer = Buffer.from(base64Clean, 'base64');
    } else if (fileContent) {
      buffer = Buffer.from(fileContent, 'utf8');
    } else {
      return res.status(400).json({ success: false, error: 'กรุณาอัปโหลดไฟล์ ZIP หรือ TXT ของ KTB' });
    }

    const rows = parseKtbFile(buffer, filename || '');
    if (rows.length === 0) {
      return res.status(400).json({ success: false, error: 'ไม่พบรายการข้อมูลในไฟล์ที่อัปโหลด' });
    }

    const connection = await getUTFConnection();
    try {
      const matchResult = await matchKtbRowsWithHosxp(rows, connection);
      return res.json({ success: true, data: matchResult });
    } finally {
      connection.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการประมวลผลไฟล์ KTB';
    console.error('Error in /api/ktb-approve/upload-and-match:', error);
    return res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/ktb-approve/apply', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (entries.length === 0) {
      return res.status(400).json({ success: false, error: 'ไม่พบรายการที่ต้องการบันทึก' });
    }

    const connection = await getUTFConnection();
    try {
      const result = await applyKtbApproveCodes(entries, connection);
      return res.json({ success: true, data: result });
    } finally {
      connection.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการบันทึกข้อมูล Approve Code';
    console.error('Error in /api/ktb-approve/apply:', error);
    return res.status(500).json({ success: false, error: message });
  }
});


app.get('/api/ppfs/nhso-report', async (req, res) => {
  try {
    const data = await getPpfsNhsoReport({
      hcode: req.query.hcode ? String(req.query.hcode) : undefined,
      metric: req.query.metric ? String(req.query.metric) : undefined,
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching NHSO PPFS report:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดรายงาน PPFS จาก สปสช.' });
  }
});

app.get('/api/ppfs/visit-match', async (req, res) => {
  try {
    const page = req.query.page ? Math.max(1, Number(req.query.page)) : 1;
    const rawPageSize = req.query.pageSize !== undefined ? String(req.query.pageSize).trim().toLowerCase() : '100';
    const isFetchAll = rawPageSize === '0' || rawPageSize === 'all';
    const pageSize = isFetchAll ? 0 : Math.min(50000, Math.max(10, Number(rawPageSize) || 100));
    const result = await getVisitRepStmComparison({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      hosxpRight: req.query.hosxpRight ? String(req.query.hosxpRight) : undefined,
      compareStatus: req.query.compareStatus ? String(req.query.compareStatus) : undefined,
      paymentSource: 'PPFS',
      page,
      pageSize,
    });
    res.json({ success: true, ...result, page, pageSize });
  } catch (error) {
    console.error('Error fetching PPFS visit match data:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการ match PPFS กับข้อมูล HOSxP' });
  }
});

app.get('/api/uuc1-tracking', async (req, res) => {
  try {
    const result = await getUuc1RepStmTracking({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      patientRight: req.query.patientRight ? String(req.query.patientRight) : undefined,
      hosxpRight: req.query.hosxpRight ? String(req.query.hosxpRight) : undefined,
      financeRight: req.query.financeRight ? String(req.query.financeRight) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Error fetching UUC1 tracking data:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดข้อมูลติดตาม UUC1 REP/STM' });
  }
});

app.get('/api/rep-daily-summary', async (req, res) => {
  try {
    const result = await getRepDailyClaimSummary({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Error fetching daily REP summary:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดสรุป REP รายวัน' });
  }
});

app.get('/api/rep-daily-summary/visits', async (req, res) => {
  try {
    const result = await getRepDailyVisitsForDate({
      claimDate: req.query.claimDate ? String(req.query.claimDate) : '',
      patientType: req.query.patientType ? String(req.query.patientType) : undefined,
      claimStatus: req.query.claimStatus ? String(req.query.claimStatus) : undefined,
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Error fetching REP daily visits:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดรายการ visit ของวัน' });
  }
});

app.get('/api/rep-daily-summary/visit-detail', async (req, res) => {
  try {
    const data = await getRepDailyVisitDetail({
      patientType: req.query.patientType ? String(req.query.patientType) : '',
      visitCode: req.query.visitCode ? String(req.query.visitCode) : '',
    });
    if (!data) {
      return res.status(404).json({ success: false, error: 'ไม่พบรายละเอียด visit' });
    }
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching REP daily visit detail:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการโหลดรายละเอียด visit' });
  }
});

app.get('/api/receivables/candidates', async (req, res) => {
  try {
    const startDate = req.query.startDate ? String(req.query.startDate).slice(0, 10) : '';
    const endDate = req.query.endDate ? String(req.query.endDate).slice(0, 10) : '';
    const patientType = req.query.patientType ? String(req.query.patientType).toUpperCase() : 'ALL';
    const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
    const isValidIsoDate = (value: string) => {
      if (!isoDatePattern.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate) {
      return res.status(400).json({ success: false, error: 'ช่วงวันที่ไม่ถูกต้อง' });
    }
    if (!['ALL', 'OPD', 'IPD'].includes(patientType)) {
      return res.status(400).json({ success: false, error: 'ประเภทผู้ป่วยไม่ถูกต้อง' });
    }
    const data = await getReceivableCandidates({
      startDate,
      endDate,
      patientType,
      patientRight: req.query.patientRight ? String(req.query.patientRight) : undefined,
      hosxpRight: req.query.hosxpRight ? String(req.query.hosxpRight) : undefined,
      financeRight: req.query.financeRight ? String(req.query.financeRight) : undefined,
    });
    res.json({ success: true, data, totalRecords: data.length });
  } catch (error) {
    console.error('Error fetching receivable candidates:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านข้อมูลตั้งลูกหนี้สิทธิ์' });
  }
});

app.get('/api/moph-claim/dmht/candidates', async (req, res) => {
  try {
    const data = await getMophDmhtCandidates({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      diag: req.query.diag ? String(req.query.diag) : undefined,
      ucOnly: isTruthyFlag(req.query.ucOnly),
      authenOnly: isTruthyFlag(req.query.authenOnly),
      search: req.query.search ? String(req.query.search) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ success: true, data, count: data.length });
  } catch (error) {
    console.error('Error loading MOPH DMHT candidates:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/moph-claim/dmht/check', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows)
      ? (req.body.rows as Array<Record<string, unknown>>)
      : [];
    if (rows.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการที่เลือก' });

    const config = await getResolvedMophClaimConfig(req.body?.config || {});
    const token = await getMophClaimToken(config);
    const apiBaseUrl = getMophClaimApiBaseUrl(config, isTruthyFlag(req.body?.testZone));
    const hcode = String(config.hcode || '').trim();
    const connection = await getUTFConnection();
    const results: Record<string, unknown>[] = [];
    try {
      await connection.query(`CREATE TABLE IF NOT EXISTS mophclaim_send (
        vn VARCHAR(25) NOT NULL,
        type VARCHAR(10) NOT NULL,
        senddate DATE NULL,
        flag CHAR(1) NULL,
        transaction_uid VARCHAR(100) NULL,
        note VARCHAR(200) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (vn, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

      for (const row of rows) {
        const type = normalizeMophRowType(row);
        const payload = {
          pid: String(row.cid || ''),
          id_type: '1',
          hcode,
          visit_date_time: formatMophVisitDateTime(row.visit_datetime || row.service_date),
        };
        const result = await postMophClaimJson(`${apiBaseUrl}/api/v1/opd/${type}`, token, payload);
        const json = result.json;
        const statusNo = Number(json.code || json.status || result.status || 0);
        const messageTh = String(json.message_th || '');
        const messageEn = String(json.message || '');
        const message = `${messageTh}${messageTh && messageEn ? '(' : ''}${messageEn}${messageTh && messageEn ? ')' : ''}`;
        const transactionUid = String((json.data as Record<string, unknown> | undefined)?.transaction_uid || '');
        let flag = '';
        if (shouldPersistMophResult(statusNo, `${messageTh} ${messageEn}`)) {
          flag = `${messageTh} ${messageEn}`.toLowerCase().includes('patient not new ht') ? 'C' : 'Y';
          await connection.query(
            `REPLACE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
             VALUES (?, ?, CURDATE(), ?, ?, ?)`,
            [String(row.vn || ''), type.toUpperCase(), flag, transactionUid, flag === 'C' ? messageEn.slice(0, 200) : '']
          );
        }
        results.push({ vn: row.vn, diag: type.toUpperCase(), statusNo, message, transaction_uid: transactionUid, flag });
      }
    } finally {
      connection.release();
    }
    res.json({ success: true, results });
  } catch (error) {
    console.error('MOPH DMHT check error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/moph-claim/dmht/send', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows)
      ? (req.body.rows as Array<Record<string, unknown>>)
      : [];
    if (rows.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการที่เลือก' });

    const config = await getResolvedMophClaimConfig(req.body?.config || {});
    const token = await getMophClaimToken(config);
    const apiBaseUrl = getMophClaimApiBaseUrl(config, isTruthyFlag(req.body?.testZone));
    const hcode = String(config.hcode || '').trim();
    const appSettings = await getAppSetting<Record<string, unknown>>(APP_SETTINGS_KEY);
    const identityConnection = await getUTFConnection();
    let hospitalName: string;
    try { hospitalName = (await readHospitalIdentity(identityConnection)).hospital_name; }
    finally { identityConnection.release(); }
    const connection = await getUTFConnection();
    const results: Record<string, unknown>[] = [];
    try {
      await connection.query(`CREATE TABLE IF NOT EXISTS mophclaim_send (
        vn VARCHAR(25) NOT NULL,
        type VARCHAR(10) NOT NULL,
        senddate DATE NULL,
        flag CHAR(1) NULL,
        transaction_uid VARCHAR(100) NULL,
        note VARCHAR(200) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (vn, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

      for (const row of rows) {
        const type = normalizeMophRowType(row);
        const dx = type === 'dm' ? 'E119' : 'I10';
        const claimServices: Record<string, unknown>[] = [];
        if (type === 'dm' && String(row.result_hba1c || '').trim()) {
          claimServices.push({ name: 'HbA1C', code: '32401', lab_result: String(row.result_hba1c) });
        }
        if (type === 'ht' && String(row.result_creatinine || '').trim()) {
          claimServices.push({ name: 'Creatinine (Cr)', code: '32202', lab_result: String(row.result_creatinine) });
        }
        if (type === 'ht' && String(row.result_potassium || '').trim()) {
          claimServices.push({ name: 'Potassium (K)', code: '32103', lab_result: String(row.result_potassium) });
        }
        if (claimServices.length === 0) {
          results.push({ vn: row.vn, diag: type.toUpperCase(), statusNo: 0, message: 'ไม่มีผล Lab สำหรับส่ง', flag: '' });
          continue;
        }

        const payload = {
          seq: String(row.vn || ''),
          hn: String(row.hn || ''),
          pid: String(row.cid || ''),
          id_type: '1',
          title: String(row.pname || ''),
          fname: String(row.fname || ''),
          lname: String(row.lname || ''),
          occupa: String(row.occupation || ''),
          marriage: String(row.marrystatus || ''),
          dob: String(row.dob || '').slice(0, 10),
          sex: String(row.sex || ''),
          nation: String(row.nation || ''),
          uuc: '1',
          hcode,
          hospital_name: hospitalName,
          visit_date_time: formatMophVisitDateTime(row.visit_datetime || row.service_date),
          is_used_dm: type === 'dm' ? '1' : '0',
          is_used_ht: type === 'ht' ? '1' : '0',
          diagnosis: [{ dx_date_time: formatMophVisitDateTime(row.visit_datetime || row.service_date), icd10: dx, dx_type: '1' }],
          claim_services: claimServices,
        };

        const result = await postMophClaimJson(`${apiBaseUrl}/api/v1/opd/service-admissions/dmht`, token, payload);
        const json = result.json;
        const statusNo = Number(json.code || json.status || result.status || 0);
        const messageTh = String(json.message_th || '');
        const messageEn = String(json.message || '');
        const message = `${messageTh}${messageTh && messageEn ? '(' : ''}${messageEn}${messageTh && messageEn ? ')' : ''}`;
        const transactionUid = String((json.data as Record<string, unknown> | undefined)?.transaction_uid || '');
        let flag = '';
        if (shouldPersistMophResult(statusNo, `${messageTh} ${messageEn}`)) {
          flag = `${messageTh} ${messageEn}`.toLowerCase().includes('patient not new ht') ? 'C' : 'Y';
          await connection.query(
            `REPLACE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
             VALUES (?, ?, CURDATE(), ?, ?, ?)`,
            [String(row.vn || ''), type.toUpperCase(), flag, transactionUid, flag === 'C' ? messageEn.slice(0, 200) : '']
          );
        }
        results.push({ vn: row.vn, diag: type.toUpperCase(), statusNo, message, transaction_uid: transactionUid, flag });
      }
    } finally {
      connection.release();
    }
    res.json({ success: true, results });
  } catch (error) {
    console.error('MOPH DMHT send error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.get('/api/moph-claim/vaccine/candidates', async (req, res) => {
  try {
    const types = String(req.query.types || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const data = await getMophVaccineCandidates({
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      types,
      ucOnly: isTruthyFlag(req.query.ucOnly),
      authenOnly: isTruthyFlag(req.query.authenOnly),
      errorFilter: req.query.errorFilter ? String(req.query.errorFilter) : undefined,
      sendFilter: req.query.sendFilter ? String(req.query.sendFilter) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ success: true, data, count: data.length });
  } catch (error) {
    console.error('Error loading MOPH vaccine candidates:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/moph-claim/vaccine/check', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows)
      ? (req.body.rows as Array<Record<string, unknown>>)
      : [];
    if (rows.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการที่เลือก' });
    if (sendApVaccineValidationError(res, findInvalidApVaccineRow(rows))) return;

    const config = await getResolvedMophClaimConfig(req.body?.config || {});
    const token = await getMophClaimToken(config);
    const apiBaseUrl = getMophClaimApiBaseUrl(config, isTruthyFlag(req.body?.testZone));
    const hcode = String(config.hcode || '').trim();
    const connection = await getUTFConnection();
    const results: Record<string, unknown>[] = [];
    try {
      await connection.query(`CREATE TABLE IF NOT EXISTS mophclaim_send (
        vn VARCHAR(25) NOT NULL,
        type VARCHAR(10) NOT NULL,
        senddate DATE NULL,
        flag CHAR(1) NULL,
        transaction_uid VARCHAR(100) NULL,
        note VARCHAR(200) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (vn, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

      for (const row of rows) {
        const endpointType = normalizeMophVaccineType(row);
        const vaccineCode = String(row.vaccine_code || '').trim();
        const payload = {
          pid: String(row.cid || ''),
          id_type: '1',
          hcode,
          visit_date_time: formatMophVisitDateTime(row.visit_datetime || row.service_date),
          vaccine_code: vaccineCode,
          dob: String(row.dob || '').slice(0, 10),
        };
        const result = await postMophClaimJson(`${apiBaseUrl}/api/v1/opd/${endpointType}`, token, payload);
        const json = result.json;
        const statusNo = Number(json.code || json.status || result.status || 0);
        const messageTh = String(json.message_th || '');
        const messageEn = String(json.message || '');
        const message = `${messageTh}${messageTh && messageEn ? '(' : ''}${messageEn}${messageTh && messageEn ? ')' : ''}`;
        const transactionUid = String((json.data as Record<string, unknown> | undefined)?.transaction_uid || '');
        let flag = '';
        if (shouldPersistMophResult(statusNo, `${messageTh} ${messageEn}`)) {
          flag = 'Y';
          await connection.query(
            `REPLACE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
             VALUES (?, ?, CURDATE(), ?, ?, ?)`,
            [String(row.vn || ''), vaccineCode, flag, transactionUid, '']
          );
        }
        results.push({ vn: row.vn, vaccine_code: vaccineCode, type: row.type, statusNo, message, transaction_uid: transactionUid, flag });
      }
    } finally {
      connection.release();
    }
    res.json({ success: true, results });
  } catch (error) {
    console.error('MOPH vaccine check error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/moph-claim/vaccine/send', async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows)
      ? (req.body.rows as Array<Record<string, unknown>>)
      : [];
    if (rows.length === 0) return res.status(400).json({ success: false, error: 'ไม่พบรายการที่เลือก' });
    if (sendApVaccineValidationError(res, findInvalidApVaccineRow(rows))) return;

    const config = await getResolvedMophClaimConfig(req.body?.config || {});
    const token = await getMophClaimToken(config);
    const apiBaseUrl = getMophClaimApiBaseUrl(config, isTruthyFlag(req.body?.testZone));
    const hcode = String(config.hcode || '').trim();
    const appSettings = await getAppSetting<Record<string, unknown>>(APP_SETTINGS_KEY);
    const identityConnection = await getUTFConnection();
    let hospitalName: string;
    try { hospitalName = (await readHospitalIdentity(identityConnection)).hospital_name; }
    finally { identityConnection.release(); }
    const connection = await getUTFConnection();
    const results: Record<string, unknown>[] = [];
    try {
      await connection.query(`CREATE TABLE IF NOT EXISTS mophclaim_send (
        vn VARCHAR(25) NOT NULL,
        type VARCHAR(10) NOT NULL,
        senddate DATE NULL,
        flag CHAR(1) NULL,
        transaction_uid VARCHAR(100) NULL,
        note VARCHAR(200) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (vn, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

      for (const row of rows) {
        const endpointType = normalizeMophVaccineType(row);
        const vaccineCode = String(row.vaccine_code || '').trim();
        const noteParts = String(row.vaccine_note || '').split('#');
        const diagnosis = parseMophDiagnosis(row);
        const payload: Record<string, unknown> = {
          seq: String(row.vn || ''),
          hn: String(row.hn || ''),
          pid: String(row.cid || ''),
          id_type: '1',
          title: String(row.pname || ''),
          fname: String(row.fname || ''),
          lname: String(row.lname || ''),
          occupa: String(row.occupation || ''),
          marriage: String(row.marrystatus || ''),
          dob: String(row.dob || '').slice(0, 10),
          sex: String(row.sex || ''),
          nation: String(row.nation || ''),
          uuc: '1',
          hcode,
          hospital_name: hospitalName,
          visit_date_time: formatMophVisitDateTime(row.visit_datetime || row.service_date),
          vaccine: [{
            code: noteParts[0] || vaccineCode,
            lot_number: noteParts[1] || String(row.lot || ''),
            dose_quantity: noteParts[2] || String(row.dose || ''),
            manufacturer: noteParts[3] || String(row.company || ''),
            expiration_date: noteParts[4] || String(row.dateexp || '').slice(0, 10),
            occurence_date_time: noteParts[5] || formatMophVisitDateTime(row.visit_datetime || row.service_date),
            site_code: noteParts[6] || String(row.site || 'LA'),
            route_code: noteParts[7] || String(row.drugusage || 'IM'),
            license_no: noteParts[8] || String(row.doctorlicense || ''),
            name: noteParts[9] || String(row.doctorname || ''),
            note: '',
          }],
        };
        if (vaccineCode.toUpperCase() === 'P41') {
          payload.prenatal = {
            gravida: String(row.preg_no || ''),
            ga_week: String(row.ga || ''),
          };
        }
        if (diagnosis.length > 0) {
          payload.diagnosis = diagnosis;
        }

        const result = await postMophClaimJson(`${apiBaseUrl}/api/v1/opd/service-admissions/${endpointType}`, token, payload);
        const json = result.json;
        const statusNo = Number(json.code || json.status || result.status || 0);
        const messageTh = String(json.message_th || '');
        const messageEn = String(json.message || '');
        const message = `${messageTh}${messageTh && messageEn ? '(' : ''}${messageEn}${messageTh && messageEn ? ')' : ''}`;
        const transactionUid = String((json.data as Record<string, unknown> | undefined)?.transaction_uid || '');
        let flag = '';
        if (shouldPersistMophResult(statusNo, `${messageTh} ${messageEn}`)) {
          flag = 'Y';
          await connection.query(
            `REPLACE INTO mophclaim_send (vn, type, senddate, flag, transaction_uid, note)
             VALUES (?, ?, CURDATE(), ?, ?, ?)`,
            [String(row.vn || ''), vaccineCode, flag, transactionUid, '']
          );
        }
        results.push({ vn: row.vn, vaccine_code: vaccineCode, type: row.type, statusNo, message, transaction_uid: transactionUid, flag });
      }
    } finally {
      connection.release();
    }
    res.json({ success: true, results });
  } catch (error) {
    console.error('MOPH vaccine send error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.get('/api/receivables/filter-options', async (_req, res) => {
  try {
    const data = await getReceivableFilterOptions();
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching receivable filter options:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านตัวเลือกสิทธิ์บัญชีลูกหนี้' });
  }
});

app.get('/api/receivables/rights-summary', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').slice(0, 10);
    const endDate = String(req.query.endDate || '').slice(0, 10);
    const patientType = String(req.query.patientType || 'ALL').toUpperCase();
    const data = await getReceivableRightsSummary({ startDate, endDate, patientType });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching receivable rights summary:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถสรุปสิทธิที่มีข้อมูลในช่วงวันที่เลือกได้' });
  }
});

app.get('/api/receivables/batches/account-audit', async (req, res) => {
  try {
    const limit = Number(req.query.limit || 5000);
    const data = await auditReceivableBatchAccounts(limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error auditing receivable batch accounts:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถตรวจความถูกต้องรหัสบัญชีย้อนหลังได้' });
  }
});

app.post('/api/receivables/batches/account-audit/fix', async (_req, res) => {
  try {
    const data = await fixReceivableBatchAccounts(5000);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fixing receivable batch accounts:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถปรับแก้รหัสบัญชีย้อนหลังได้' });
  }
});

app.get('/api/receivables/batches', async (req, res) => {
  try {
    const parsedLimit = Number(req.query.limit || 50);
    const limit = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, Math.floor(parsedLimit))) : 50;
    const data = await getReceivableBatches(limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching receivable batches:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการอ่านประวัติบัญชีลูกหนี้' });
  }
});

app.get('/api/receivables/balance-overview', async (req, res) => {
  try {
    const data = await getReceivableLatestBalance({
      beforeDate: String(req.query.beforeDate || req.query.startDate || ''),
      patientType: String(req.query.patientType || 'ALL'),
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching receivable balance overview:', error);
    res.json({ success: true, data: { suggestedOpeningBalance: 0 } });
  }
});

app.get('/api/insurance/overview', async (req, res) => {
  try {
    const data = await getInsuranceOverview({
      startDate: String(req.query.startDate || ''),
      endDate: String(req.query.endDate || ''),
      accountCode: String(req.query.accountCode || ''),
      valeTargetFilename: String(req.query.valeTargetFilename || ''),
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching insurance overview:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายงานภาพรวมงานประกันได้',
    });
  }
});

app.get('/api/insurance/vale-status', async (req, res) => {
  try {
    const data = await getValeImportStatus({
      valeTargetFilename: String(req.query.valeTargetFilename || ''),
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error refreshing Vale import status:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถอัปเดทข้อมูล Vale ได้',
    });
  }
});

app.get('/api/dashboard/moph-claim-summary', async (req, res) => {
  try {
    const data = await getMophClaimDashboardSummary({
      startDate: String(req.query.startDate || ''),
      endDate: String(req.query.endDate || ''),
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching MOPH claim dashboard summary:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดสรุป MOPH Claim ได้',
    });
  }
});

app.post('/api/receivables/batches', async (req, res) => {
  try {
    const authUser = (req as express.Request & { authUser?: { username?: string } }).authUser;
    const payload = {
      ...(req.body || {}),
      createdBy: authUser?.username || (req.body?.createdBy ? String(req.body.createdBy) : 'system'),
    };
    const result = await saveReceivableBatch(payload);
    if (!result.success) {
      const statusCode = Number(result.statusCode || 500);
      return res.status(statusCode).json({ success: false, error: result.error });
    }
    res.json(result);
  } catch (error) {
    console.error('Error saving receivable batch:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการบันทึกชุดบัญชีลูกหนี้' });
  }
});

// GET: ดึงข้อมูลการตั้งค่าธุรกิจ (Frontend)
app.get('/api/config/business-rules/frontend', async (req, res) => {
  try {
    // Keep the source fallback stable in both tsx development and compiled production layouts.
    const configPath = path.resolve(process.cwd(), 'src', 'config', 'business_rules.json');
    const data = await readConfigWithFallback(configPath);
    res.json(data);
  } catch (error) {
    console.error('Error reading frontend config:', error);
    res.status(500).json({ success: false, error: 'Cannot read frontend configuration' });
  }
});

// POST: บันทึกการตั้งค่าธุรกิจ (Backend)
app.post('/api/config/business-rules/backend', async (req, res) => {
  try {
    const newConfig = req.body;
    const validationError = validateBusinessRulesConfig(newConfig);
    if (validationError) return res.status(400).json({ success: false, error: validationError });
    await setAppSetting(CONFIG_SETTING_KEY, newConfig);
    console.log('✅ Business rules updated in database via backend compatibility endpoint');
    res.json({ success: true, message: 'Business rules updated successfully', source: 'database' });
  } catch (error) {
    console.error('Error updating backend config:', error);
    res.status(500).json({ success: false, error: 'Cannot update backend configuration' });
  }
});

// POST: บันทึกการตั้งค่าธุรกิจ (Frontend)
app.post('/api/config/business-rules/frontend', async (req, res) => {
  try {
    const newConfig = req.body;
    const validationError = validateBusinessRulesConfig(newConfig);
    if (validationError) return res.status(400).json({ success: false, error: validationError });
    await setAppSetting(CONFIG_SETTING_KEY, newConfig);
    console.log('✅ Business rules updated in database via frontend compatibility endpoint');
    res.json({ success: true, message: 'Business rules updated successfully', source: 'database' });
  } catch (error) {
    console.error('Error updating frontend config:', error);
    res.status(500).json({ success: false, error: 'Cannot update frontend configuration' });
  }
});

app.get('/api/config/hospital-options', async (_req, res) => {
  let connection;
  try {
    connection = await getUTFConnection();
    const [villages] = await connection.query('SELECT village_id, village_moo, village_name, address_id FROM village ORDER BY village_id');
    const [pttypes] = await connection.query('SELECT pttype, name FROM pttype ORDER BY pttype');
    res.json({ success: true, villages, pttypes });
  } catch { res.status(500).json({ success: false, error: 'ไม่สามารถอ่าน village/pttype จาก HIS ได้' }); }
  finally { connection?.release(); }
});

app.get('/api/config/app-settings', async (req, res) => {
  try {
    const saved = await getAppSetting<Record<string, unknown>>(APP_SETTINGS_KEY);
    const connection = await getUTFConnection();
    let config;
    try {
      const hisIdentity = await readHospitalIdentity(connection);
      const customHospitalName = String(saved?.hospital_name || '').trim();
      const customHospitalCode = String(saved?.hospital_code || '').trim();
      config = {
        ...businessRules.site_settings,
        ...hisIdentity,
        ...(saved || {}),
        hospital_name: customHospitalName || hisIdentity.hospital_name || '',
        hospital_code: customHospitalCode || hisIdentity.hospital_code || '',
      };
    }
    finally { connection.release(); }
    res.json({
      success: true,
      data: config || null,
      source: config ? 'database' : 'empty'
    });
  } catch (error) {
    console.error('Error reading app settings:', error);
    res.status(500).json({ success: false, error: 'Cannot read app settings' });
  }
});

app.post('/api/config/app-settings', async (req, res) => {
  try {
    const newSettings = req.body;
    const validationError = validateSiteSettings(newSettings);
    if (validationError) return res.status(400).json({ success: false, error: validationError });
    await setAppSetting(APP_SETTINGS_KEY, newSettings);
    clearHospitalProfileCache();
    console.log('✅ App settings updated via API');
    res.json({ success: true, message: 'App settings updated successfully' });
  } catch (error) {
    console.error('Error updating app settings:', error);
    res.status(500).json({ success: false, error: 'Cannot update app settings' });
  }
});

app.get('/api/config/ipd-los-settings', async (_req, res) => {
  try {
    const storedRules = await getAppSetting<unknown>(IPD_LOS_SETTINGS_KEY);
    const rules = storedRules == null ? DEFAULT_IPD_LOS_RULES : normalizeIpdLosRules(storedRules);
    return res.json({ success: true, data: rules, source: storedRules == null ? 'document-default' : 'database' });
  } catch (error) {
    console.error('Error reading IPD LOS settings:', error);
    return res.status(500).json({ success: false, error: 'ไม่สามารถอ่านค่ามาตรฐาน LOS ได้' });
  }
});

app.post('/api/config/ipd-los-settings', async (req, res) => {
  try {
    const validation = validateIpdLosRules(req.body?.rules);
    if (!validation.ok) return res.status(400).json({ success: false, error: validation.error });
    await setAppSetting(IPD_LOS_SETTINGS_KEY, validation.rules);
    return res.json({ success: true, data: validation.rules, message: 'บันทึกค่ามาตรฐาน LOS เรียบร้อยแล้ว' });
  } catch (error) {
    console.error('Error saving IPD LOS settings:', error);
    return res.status(500).json({ success: false, error: 'ไม่สามารถบันทึกค่ามาตรฐาน LOS ได้' });
  }
});

app.get('/api/config/fdh-api-settings', async (req, res) => {
  try {
    const config = await getAppSetting(FDH_API_SETTINGS_KEY);
    const resolvedConfig = await getResolvedFdhApiConfig();
    res.json({
      success: true,
      data: maskConfigSecrets(resolvedConfig, ['password', 'hisSecret', 'hisSourceKey']),
      source: config ? 'database' : 'default'
    });
  } catch (error) {
    console.error('Error reading FDH API settings:', error);
    res.status(500).json({ success: false, error: 'Cannot read FDH API settings' });
  }
});

app.post('/api/config/fdh-api-settings', async (req, res) => {
  try {
    if (!isPlainRecord(req.body)) return res.status(400).json({ success: false, error: 'FDH API settings ต้องเป็น JSON object' });
    const payload = await buildFdhApiSettingsPayload(req.body);
    await setAppSetting(FDH_API_SETTINGS_KEY, payload);
    res.json({ success: true, message: 'FDH API settings updated successfully' });
  } catch (error) {
    console.error('Error updating FDH API settings:', error);
    const message = error instanceof Error ? error.message : 'Cannot update FDH API settings';
    const status = message.includes('URL') || message.includes('Production') ? 400 : 500;
    res.status(status).json({ success: false, error: message });
  }
});

app.get('/api/config/system-settings/status', async (_req, res) => {
  try {
    const meta = await getAppSetting<Record<string, unknown>>(SYSTEM_SETTINGS_META_KEY);
    res.json({ success: true, data: meta || null });
  } catch (error) {
    console.error('Error reading system settings status:', error);
    res.status(500).json({ success: false, error: 'Cannot read system settings status' });
  }
});

app.post('/api/config/system-settings', async (req: AuthenticatedRequest, res) => {
  try {
    const businessRulesConfig = req.body?.businessRules;
    const siteSettings = req.body?.siteSettings;
    const fdhApiInput = req.body?.fdhApiSettings;
    const businessRulesError = validateBusinessRulesConfig(businessRulesConfig);
    if (businessRulesError) return res.status(400).json({ success: false, error: businessRulesError });
    const siteSettingsError = validateSiteSettings(siteSettings);
    if (siteSettingsError) return res.status(400).json({ success: false, error: siteSettingsError });
    if (!isPlainRecord(fdhApiInput)) {
      return res.status(400).json({ success: false, error: 'FDH API settings ต้องเป็น JSON object' });
    }

    const fdhApiSettingsPayload = await buildFdhApiSettingsPayload(fdhApiInput);
    const sanitizedBusinessRules = { ...businessRulesConfig };
    delete sanitizedBusinessRules._source;
    const canonicalBusinessRules = {
      ...sanitizedBusinessRules,
      site_settings: siteSettings,
    };
    const changedAt = new Date().toISOString();
    const meta = {
      updatedAt: changedAt,
      updatedBy: {
        id: Number(req.authUser?.id || 0),
        username: String(req.authUser?.username || ''),
      },
    };
    await setAppSettingsBundle([
      { settingKey: CONFIG_SETTING_KEY, settingValue: canonicalBusinessRules },
      { settingKey: APP_SETTINGS_KEY, settingValue: siteSettings },
      { settingKey: FDH_API_SETTINGS_KEY, settingValue: fdhApiSettingsPayload },
      { settingKey: SYSTEM_SETTINGS_META_KEY, settingValue: meta },
    ]);
    clearHospitalProfileCache();
    res.json({ success: true, message: 'System settings updated successfully', data: meta });
  } catch (error) {
    console.error('Error updating system settings:', error);
    const message = error instanceof Error ? error.message : 'Cannot update system settings';
    const status = message.includes('URL') || message.includes('Production') ? 400 : 500;
    res.status(status).json({ success: false, error: message });
  }
});

app.post('/api/settings/fdh-api/test-connection', async (_req, res) => {
  try {
    // Deliberately load credentials from server-side storage. This endpoint accepts
    // no username/password and never returns the access token to the browser.
    const savedConfig = await getResolvedFdhApiConfig();
    const result = await requestFdhAccessTokenForConnectionTest(savedConfig);
    res.json({
      success: true,
      message: 'เชื่อมต่อ FDH API สำเร็จ และได้รับ access token แล้ว',
      data: { responseTimeMs: result.responseTimeMs },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการทดสอบการเชื่อมต่อ FDH API';
    const status = message.includes('ยังไม่ได้บันทึก') || message.includes('ไม่ยอมรับ') || message.includes('ไม่ได้รับ access token')
      ? 400
      : message.includes('ไม่ตอบกลับ')
        ? 504
        : 502;
    console.error('FDH API connection test failed:', message);
    res.status(status).json({ success: false, error: message });
  }
});

app.get('/api/config/nhso-authen-settings', async (_req, res) => {
  try {
    const data = await getResolvedNhsoAuthenConfig();
    res.json({ success: true, data: maskConfigSecrets(data, ['token']) });
  } catch (error) {
    console.error('Error reading NHSO authen settings:', error);
    res.status(500).json({ success: false, error: 'Cannot read NHSO authen settings' });
  }
});

app.post('/api/config/nhso-authen-settings', async (req, res) => {
  try {
    const current = await getResolvedNhsoAuthenConfig();
    const rawMaxDays = req.body?.maxDays;
    const parsedMaxDays = rawMaxDays === '' || rawMaxDays == null ? 0 : Math.max(0, Number(rawMaxDays) || 0);
    const payload = {
      ...current,
      environment: req.body?.environment === 'uat' ? 'uat' : 'prd',
      token: preserveSecret(req.body?.token, current.token),
      apiBaseUrl: String(req.body?.apiBaseUrl || current.apiBaseUrl || ''),
      maxDays: parsedMaxDays,
    };
    await setAppSetting(NHSO_AUTHEN_SETTINGS_KEY, payload);
    res.json({ success: true, message: 'NHSO authen settings updated successfully' });
  } catch (error) {
    console.error('Error saving NHSO authen settings:', error);
    res.status(500).json({ success: false, error: 'Cannot save NHSO authen settings' });
  }
});

interface AuthenSyncJobState {
  rightGroups: AuthenRightGroup[];
  running: boolean;
  cancelRequested: boolean;
  cancelled: boolean;
  startDate: string;
  endDate: string;
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  processed: number;
  updated: number;
  skipped: number;
  duplicates: number;
  errors: number;
  currentVn: string | null;
  currentVstdate: string | null;
  lastMessage: string | null;
  error: string | null;
}

const authenSyncJobState: AuthenSyncJobState = {
  rightGroups: [],
  running: false,
  cancelRequested: false,
  cancelled: false,
  startDate: '',
  endDate: '',
  startedAt: null,
  finishedAt: null,
  total: 0,
  processed: 0,
  updated: 0,
  skipped: 0,
  duplicates: 0,
  errors: 0,
  currentVn: null,
  currentVstdate: null,
  lastMessage: null,
  error: null,
};

app.get('/api/nhso/authen/status', (_req, res) => {
  res.json({ success: true, status: authenSyncJobState });
});

app.post('/api/nhso/authen/stop', (_req, res) => {
  if (authenSyncJobState.running) {
    authenSyncJobState.cancelRequested = true;
    authenSyncJobState.lastMessage = 'กำลังส่งคำสั่งหยุดการนำเข้า...';
  }
  res.json({ success: true, status: authenSyncJobState });
});

app.post('/api/nhso/authen/sync', async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);
  try {
    const { startDate, endDate, async: runAsync, retryNotFound, rightGroups: requestedRights } = req.body as {
      startDate?: string;
      endDate?: string;
      async?: boolean;
      retryNotFound?: boolean;
      rightGroups?: unknown;
    };
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุวันที่เริ่มต้นและสิ้นสุด' });
    }
    let rightGroups: AuthenRightGroup[];
    try {
      rightGroups = parseAuthenRightGroups(requestedRights);
    } catch (error) {
      return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'กลุ่มสิทธิไม่ถูกต้อง' });
    }
    if (authenSyncJobState.running) {
      return res.status(409).json({
        success: false,
        error: 'กำลังนำเข้า Authen Code อยู่แล้ว กรุณารอให้เสร็จหรือกดหยุดก่อน',
        status: authenSyncJobState,
      });
    }

    // Reserve the lock synchronously before any awaits to prevent TOCTOU double-starts.
    authenSyncJobState.running = true;
    let authenConfig: Record<string, unknown>;
    let hospitalCode: string;
    try {
      authenConfig = await getResolvedNhsoAuthenConfig();
      hospitalCode = await getResolvedHospitalCode();
    } catch (setupError) {
      authenSyncJobState.running = false;
      throw setupError;
    }
    const token = String(authenConfig.token || '').trim();
    const apiBaseUrl = String(authenConfig.apiBaseUrl || '').trim();

    if (!token) {
      authenSyncJobState.running = false;
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า NHSO Token' });
    }

    Object.assign(authenSyncJobState, {
      rightGroups,
      running: true,
      cancelRequested: false,
      cancelled: false,
      startDate,
      endDate,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      total: 0,
      processed: 0,
      updated: 0,
      skipped: 0,
      duplicates: 0,
      errors: 0,
      currentVn: null,
      currentVstdate: null,
      lastMessage: 'กำลังค้นหารายการที่ยังไม่มี Authen Code จาก HOSxP...',
      error: null,
    });

    const runSync = async () => {
      try {
        const summary = await syncNhsoAuthenCodes({
          token,
          baseUrl: apiBaseUrl,
          hospitalCode,
          startDate,
          endDate,
          maxDays: 0,
          retryNotFound: Boolean(retryNotFound),
          rightGroups,
          shouldStop: () => authenSyncJobState.cancelRequested,
          onProgress: (p) => {
            authenSyncJobState.total = p.total;
            authenSyncJobState.processed = p.processed;
            authenSyncJobState.updated = p.updated;
            authenSyncJobState.skipped = p.skipped;
            authenSyncJobState.duplicates = p.duplicates;
            authenSyncJobState.errors = p.errors;
            authenSyncJobState.currentVn = p.currentVn;
            authenSyncJobState.currentVstdate = p.currentVstdate;
            authenSyncJobState.lastMessage = p.lastMessage;
            authenSyncJobState.cancelled = Boolean(p.cancelled);
          },
        });
        authenSyncJobState.total = summary.total;
        authenSyncJobState.processed = summary.processed;
        authenSyncJobState.updated = summary.updated;
        authenSyncJobState.skipped = summary.skipped;
        authenSyncJobState.duplicates = summary.duplicates;
        authenSyncJobState.errors = summary.errors;
        authenSyncJobState.cancelled = Boolean(summary.cancelled);
        authenSyncJobState.lastMessage = summary.cancelled
          ? `หยุดการนำเข้าแล้ว (${summary.processed}/${summary.total} รายการ)`
          : `นำเข้า Authen Code เสร็จสิ้น (${summary.processed}/${summary.total} รายการ)`;
        return summary;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการ sync Authen Code';
        authenSyncJobState.error = message;
        authenSyncJobState.lastMessage = `ผิดพลาด: ${message}`;
        throw err;
      } finally {
        authenSyncJobState.running = false;
        authenSyncJobState.cancelRequested = false;
        authenSyncJobState.finishedAt = new Date().toISOString();
      }
    };

    if (runAsync) {
      void runSync().catch((error) => {
        console.error('Background NHSO authen sync failed:', error);
      });
      return res.status(202).json({ success: true, started: true, status: authenSyncJobState });
    }

    const summary = await runSync();
    res.json({ success: true, summary, status: authenSyncJobState });
  } catch (error) {
    console.error('Error syncing NHSO authen codes:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการ sync Authen Code' });
  }
});

app.get('/api/nhso/authen/logs', async (req, res) => {
  try {
    const limit = Number(req.query.limit || 100);
    const logs = await getAuthenSyncLogs(limit);
    const vns = [...new Set(logs.map((row) => String(row.vn || '')).filter(Boolean))];
    // อ่านสิทธิไม่ได้ก็ยังแสดงประวัติได้
    const rights = await getVisitRightsByVn(vns).catch((error) => {
      console.error('Error reading visit rights for authen logs:', error);
      return new Map<string, { hipdataCode: string; pttypeName: string }>();
    });
    const data = logs.map((row) => {
      const right = rights.get(String(row.vn || ''));
      return {
        ...row,
        right_group: right ? getAuthenRightGroup(right.hipdataCode) : null,
        pttype_name: right?.pttypeName || null,
      };
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error reading NHSO authen sync logs:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถอ่านประวัติการนำเข้า Authen Code ได้' });
  }
});

app.get('/api/config/nhso-close-settings', async (_req, res) => {
  try {
    const data = await getResolvedNhsoCloseConfig();
    res.json({ success: true, data: maskConfigSecrets(data, ['token', 'recorderPid']) });
  } catch (error) {
    console.error('Error reading NHSO close settings:', error);
    res.status(500).json({ success: false, error: 'Cannot read NHSO close settings' });
  }
});

app.post('/api/config/nhso-close-settings', async (req, res) => {
  try {
    const current = await getResolvedNhsoCloseConfig();
    const urlError = validateNhsoCloseBaseUrl(String(req.body?.apiBaseUrl || current.apiBaseUrl || ''));
    if (urlError) return res.status(400).json({ success: false, error: urlError });
    const payload = {
      ...current,
      environment: req.body?.environment === 'uat' ? 'uat' : 'prd',
      token: preserveSecret(req.body?.token, current.token),
      apiBaseUrl: String(req.body?.apiBaseUrl || current.apiBaseUrl || ''),
      sourceId: String(req.body?.sourceId || current.sourceId || 'KSPAPI'),
      claimServiceCode: String(req.body?.claimServiceCode || current.claimServiceCode || 'PG0060001'),
      recorderPid: preserveSecret(req.body?.recorderPid, current.recorderPid),
      maxDays: Number(req.body?.maxDays || current.maxDays || 4),
      autoCloseEnabled: typeof req.body?.autoCloseEnabled === 'boolean'
        ? req.body.autoCloseEnabled
        : (current.autoCloseEnabled === true),
      autoCloseDelayMinutes: Math.max(1, Number(req.body?.autoCloseDelayMinutes || current.autoCloseDelayMinutes || 20)),
      autoCloseIntervalMinutes: Math.max(1, Number(req.body?.autoCloseIntervalMinutes || current.autoCloseIntervalMinutes || 3)),
      autoCloseScope: ['all', 'dressing_injection_only'].includes(req.body?.autoCloseScope) ? req.body.autoCloseScope : (current.autoCloseScope || 'all'),
    };
    await setAppSetting(NHSO_CLOSE_SETTINGS_KEY, payload);
    void startNhsoAutoCloseScheduler().catch((err) => {
    console.error('[NhsoAutoClose] Failed to start scheduler:', err);
  });
    res.json({ success: true, message: 'NHSO close settings updated successfully' });
  } catch (error) {
    console.error('Error saving NHSO close settings:', error);
    res.status(500).json({ success: false, error: 'Cannot save NHSO close settings' });
  }
});

app.get('/api/nhso/close/auto-status', async (_req, res) => {
  try {
    const status = await getNhsoAutoCloseStatus();
    res.json({ success: true, data: status });
  } catch (error) {
    console.error('Error fetching NHSO auto-close status:', error);
    res.status(500).json({ success: false, error: 'Cannot fetch auto-close status' });
  }
});

app.post('/api/nhso/close/auto-run', async (_req, res) => {
  try {
    const result = await runNhsoAutoCloseCycle('manual');
    res.json(result);
  } catch (error) {
    console.error('Error triggering NHSO auto-close cycle:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Error running auto-close cycle' });
  }
});

app.get('/api/nhso/close/candidates', async (req, res) => {
  try {
    await ensureNhsoClosePrivilegeTable();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุวันที่เริ่มต้นและสิ้นสุด' });
    }

    const settings = await getResolvedNhsoCloseConfig();
    const maxDays = Number(settings.maxDays || 4);
    const start = new Date(startDate);
    const end = new Date(endDate);
    const diffDays = Math.floor((end.getTime() - start.getTime()) / 86400000);
    if (Number.isNaN(diffDays) || diffDays < 0) {
      return res.status(400).json({ success: false, error: 'ช่วงวันที่ไม่ถูกต้อง' });
    }
    if (diffDays > maxDays) {
      return res.status(400).json({ success: false, error: `ช่วงวันที่มากเกินไป ระบบนี้รองรับไม่เกิน ${maxDays} วัน` });
    }

    const data = await getNhsoClosePrivilegeCandidates({
      startDate,
      endDate,
      closeStatus: ['pending', 'ok', 'cancel', 'error'].includes(String(req.query.closeStatus || '')) ? String(req.query.closeStatus) as 'pending' | 'ok' | 'cancel' | 'error' : 'all',
      authenStatus: ['has_authen', 'missing_authen'].includes(String(req.query.authenStatus || '')) ? String(req.query.authenStatus) as 'has_authen' | 'missing_authen' : 'all',
      mainInscl: String(req.query.mainInscl || 'all'),
      search: String(req.query.search || ''),
      limit: Number(req.query.limit || 300),
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error loading NHSO close candidates:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการอ่านรายการปิดสิทธิ' });
  }
});

app.post('/api/nhso/close/submit', async (req, res) => {
  try {
    const { items } = req.body as {
      items?: Array<{ vn: string }>;
    };

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'กรุณาเลือกรายการที่จะปิดสิทธิอย่างน้อย 1 รายการ' });
    }

    const settings = await getResolvedNhsoCloseConfig();
    const token = String(settings.token || '').trim();
    const apiBaseUrl = String(settings.apiBaseUrl || '').trim();
    const recorderPid = String(settings.recorderPid || '').trim();
    const sourceId = String(settings.sourceId || 'KSPAPI').trim() || 'KSPAPI';
    const claimServiceCode = String(settings.claimServiceCode || 'PG0060001').trim() || 'PG0060001';
    const hospitalCode = await getResolvedHospitalCode();
    const environment = String(settings.environment || 'prd') === 'uat' ? 'uat' : 'prd';

    if (!token) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Token สำหรับปิดสิทธิ NHSO' });
    }
    if (!recorderPid) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Recorder PID' });
    }
    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code' });
    }

    const summary = await submitNhsoClosePrivileges({
      token,
      baseUrl: apiBaseUrl,
      hospitalCode,
      recorderPid,
      sourceId,
      claimServiceCode,
      environment,
      items: items.map((item) => ({ vn: String(item?.vn || '').trim() })).filter((item) => item.vn),
    });
    res.json({ success: true, summary });
  } catch (error) {
    console.error('Error submitting NHSO close privilege:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการปิดสิทธิ NHSO' });
  }
});

app.get('/api/nhso/close/history', async (req, res) => {
  try {
    const limit = Number(req.query.limit || 100);
    const data = await getNhsoClosePrivilegeHistory(limit);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error loading NHSO close history:', error);
    res.status(500).json({ success: false, error: 'ไม่สามารถอ่านประวัติการปิดสิทธิ NHSO ได้' });
  }
});

app.post('/api/nhso/close/test-token', async (_req, res) => {
  try {
    const settings = await getResolvedNhsoCloseConfig();
    const token = String(settings.token || '').trim();
    const apiBaseUrl = String(settings.apiBaseUrl || '').trim();
    const recorderPid = String(settings.recorderPid || '').trim();
    const sourceId = String(settings.sourceId || 'KSPAPI').trim() || 'KSPAPI';
    const claimServiceCode = String(settings.claimServiceCode || 'PG0060001').trim() || 'PG0060001';
    const hospitalCode = await getResolvedHospitalCode();
    const environment = String(settings.environment || 'prd') === 'uat' ? 'uat' : 'prd';

    if (!token) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Token สำหรับปิดสิทธิ NHSO' });
    }
    if (!recorderPid) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Recorder PID' });
    }
    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code' });
    }

    const result = await testNhsoClosePrivilegeToken({
      token,
      baseUrl: apiBaseUrl,
      hospitalCode,
      recorderPid,
      sourceId,
      claimServiceCode,
      environment,
    });

    res.json({
      success: true,
      data: {
        ...result,
        tokenLooksInvalid: isNhsoAuthRejection(result.responseStatus, String(result.errorMessage || '')),
      },
    });
  } catch (error) {
    console.error('Error testing NHSO close token:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการทดสอบ token' });
  }
});

app.post('/api/fdh/request-token', async (req, res) => {
  try {
    const mergedConfig = await getResolvedFdhApiConfig(req.body || {});

    const tokenUrl = String(mergedConfig.tokenUrl || '').trim();
    const username = String(mergedConfig.username || '').trim();
    const password = String(mergedConfig.password || '');
    const hospitalCode = String(mergedConfig.hcode || '').trim();

    if (!tokenUrl) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า Token URL' });
    }

    if (!username || !password) {
      return res.status(400).json({ success: false, error: 'กรุณาตั้งค่า username/password สำหรับ FDH API ก่อน' });
    }

    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code (HCODE)' });
    }

    const tokenEndpoint = getFdhTokenEndpoint(tokenUrl);
    const passwordHashCandidates = getPasswordHashCandidates(password);
    const attempts: Array<{
      label: string;
      url: string;
      init: RequestInit;
    }> = [];

    for (const passwordHash of passwordHashCandidates) {
      const query = new URLSearchParams({
        Action: 'get_moph_access_token',
        user: username,
        password_hash: passwordHash,
        hospital_code: hospitalCode
      }).toString();

      attempts.push({
        label: passwordHash === password ? 'POST query + raw password' : `POST query + password_hash (${passwordHash === passwordHash.toUpperCase() ? 'SHA256 upper' : 'SHA256 lower'})`,
        url: `${tokenEndpoint}?${query}`,
        init: {
          method: 'POST'
        }
      });
    }

    const debugAttempts: Array<Record<string, unknown>> = [];

    for (const attempt of attempts) {
      try {
        const response = await fetchWithTimeout(attempt.url, attempt.init);
        const rawText = await response.text();
        let parsedPayload: unknown = {};
        try {
          parsedPayload = JSON.parse(rawText);
        } catch {
          parsedPayload = { raw: rawText };
        }

        const payloadRecord = parsedPayload && typeof parsedPayload === 'object'
          ? parsedPayload as Record<string, unknown>
          : {};
        const payloadMessageCode = Number(payloadRecord.MessageCode ?? payloadRecord.status ?? 0);
        const token = extractTokenFromPayload(parsedPayload)
          || (payloadMessageCode === 0 && rawText.trim() ? rawText.trim() : null);
        debugAttempts.push({
          label: attempt.label,
          httpStatus: response.status,
          messageCode: payloadMessageCode || undefined,
          hasToken: !!token,
          responseMessage: payloadRecord.Message || payloadRecord.message || null
        });

        if (token) {
          return res.json({
            success: true,
            token,
            method: attempt.label,
            tokenUrl: attempt.url.replace(/password_hash=[^&]+/, 'password_hash=***'),
            debugAttempts
          });
        }
      } catch (error) {
        debugAttempts.push({
          label: attempt.label,
          url: attempt.url.replace(/password_hash=[^&]+/, 'password_hash=***'),
          httpStatus: 500,
          hasToken: false,
          error: (error as Error).message
        });
      }
    }

    return res.status(400).json({
      success: false,
      error: 'ไม่สามารถขอ token อัตโนมัติได้จากรูปแบบที่ระบบลองให้',
      debugAttempts
    });
  } catch (error) {
    console.error('Error requesting FDH token:', error);
    res.status(500).json({ success: false, error: 'เกิดข้อผิดพลาดในการขอ token จาก FDH' });
  }
});

app.post('/api/fdh/import-status-by-date', async (req, res) => {
  try {
    const { startDate, endDate } = req.body as { startDate?: string; endDate?: string };
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ startDate และ endDate' });
    }

    const fdhConfig = await getResolvedFdhApiConfig();
    const tokenUrl = String(fdhConfig.tokenUrl || '').trim();
    const username = String(fdhConfig.username || '').trim();
    const password = String(fdhConfig.password || '');
    const hospitalCode = String(fdhConfig.hcode || '').trim();
    const apiBaseUrl = String(fdhConfig.apiBaseUrl || 'https://fdh.moph.go.th').trim();

    if (!username || !password) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า username/password สำหรับ FDH API (ตั้งค่าที่เมนู FDH API Settings)' });
    }
    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code' });
    }

    // Get FDH token
    const tokenEndpoint = getFdhTokenEndpoint(tokenUrl);
    const passwordHashCandidates = getPasswordHashCandidates(password);
    let fdhToken: string | null = null;

    for (const passwordHash of passwordHashCandidates) {
      if (fdhToken) break;
      try {
        const query = new URLSearchParams({
          Action: 'get_moph_access_token',
          user: username,
          password_hash: passwordHash,
          hospital_code: hospitalCode
        }).toString();
        const tokenRes = await fetchWithTimeout(`${tokenEndpoint}?${query}`, { method: 'POST' });
        const rawText = await tokenRes.text();
        let parsed: unknown = {};
        try { parsed = JSON.parse(rawText); } catch { /* raw */ }
        fdhToken = extractTokenFromPayload(parsed) || (rawText.trim().startsWith('{') ? null : rawText.trim() || null);
      } catch { /* try next */ }
    }

    if (!fdhToken) {
      return res.status(400).json({ success: false, error: 'ไม่สามารถขอ FDH token ได้ — กรุณาตรวจสอบ username/password ในการตั้งค่า FDH API' });
    }

    const summary = await importFdhStatusForDateRange({
      token: fdhToken,
      apiBaseUrl,
      hospitalCode,
      startDate,
      endDate,
    });

    return res.json({ success: true, summary });
  } catch (error) {
    console.error('Error importing FDH status:', error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการนำเข้าสถานะ FDH' });
  }
});

// ─── FDH track-vns (on-demand single/bulk VN tracking) ───────────────────────

const fdhAccessTokenCache = new Map<string, { token: string; expiresAt: number }>();

const getCachedFdhAccessToken = async (fdhConfig: Record<string, unknown>, forceRenew = false): Promise<string> => {
  const tokenUrl = String(fdhConfig.tokenUrl || '').trim();
  const username = String(fdhConfig.username || '').trim();
  const password = String(fdhConfig.password || '');
  const hospitalCode = String(fdhConfig.hcode || '').trim();
  const passDigest = crypto.createHash('sha256').update(password, 'utf8').digest('hex').slice(0, 16);
  const cacheKey = `${tokenUrl}|${username}|${hospitalCode}|${passDigest}`;
  const cached = fdhAccessTokenCache.get(cacheKey);
  if (!forceRenew && cached && Date.now() < cached.expiresAt) {
    return cached.token;
  }

  const tokenEndpoint = getFdhTokenEndpoint(tokenUrl);
  const passwordHashCandidates = getPasswordHashCandidates(password);
  for (const passwordHash of passwordHashCandidates) {
    try {
      const query = new URLSearchParams({
        Action: 'get_moph_access_token',
        user: username,
        password_hash: passwordHash,
        hospital_code: hospitalCode,
      }).toString();
      const tokenRes = await fetchWithTimeout(`${tokenEndpoint}?${query}`, { method: 'POST' });
      const rawText = await tokenRes.text();
      let parsed: unknown = {};
      try { parsed = JSON.parse(rawText); } catch { /* raw */ }
      const token = extractTokenFromPayload(parsed) || (rawText.trim().startsWith('{') ? null : rawText.trim() || null);
      if (tokenRes.ok && token) {
        fdhAccessTokenCache.set(cacheKey, { token, expiresAt: Date.now() + 10 * 60 * 1000 });
        return token;
      }
    } catch { /* try next */ }
  }
  throw new Error('ไม่สามารถขอ FDH token ได้ — กรุณาตรวจสอบ username/password ในการตั้งค่า FDH API');
};

/** GET /api/fdh/import-status/candidates — list visits in date range for chunked progress import */
app.get('/api/fdh/import-status/candidates', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const scope = String(req.query.scope || 'uc').trim().toLowerCase() === 'all' ? 'all' : 'uc';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ startDate และ endDate ในรูปแบบ YYYY-MM-DD' });
    }
    const items = await listFdhTrackCandidates({ startDate, endDate, scope });
    return res.json({ success: true, total: items.length, scope, items });
  } catch (error) {
    console.error('Error listing FDH import candidates:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายชื่อเคสสำหรับตรวจสอบสถานะได้',
    });
  }
});

/** POST /api/fdh/track-vns — check FDH claim status for given list of VNs */
app.post('/api/fdh/track-vns', async (req, res) => {
  try {
    const { vns } = req.body as { vns?: string[] };
    if (!Array.isArray(vns) || vns.length === 0) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุรายการ VN (vns[])' });
    }
    if (vns.length > 500) {
      return res.status(400).json({ success: false, error: 'ตรวจสอบได้ครั้งละไม่เกิน 500 รายการ' });
    }

    const fdhConfig = await getResolvedFdhApiConfig();
    const tokenUrl = String(fdhConfig.tokenUrl || '').trim();
    const username = String(fdhConfig.username || '').trim();
    const password = String(fdhConfig.password || '');
    const hospitalCode = String(fdhConfig.hcode || '').trim();
    const apiBaseUrl = String(fdhConfig.apiBaseUrl || 'https://fdh.moph.go.th').trim();

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        error: 'ยังไม่ได้ตั้งค่า username/password สำหรับ FDH API (ตั้งค่าที่เมนู FDH API Settings)',
      });
    }
    if (!hospitalCode) {
      return res.status(400).json({ success: false, error: 'ยังไม่พบ Hospital Code' });
    }

    let fdhToken: string;
    try {
      fdhToken = await getCachedFdhAccessToken(fdhConfig);
    } catch (tokenErr) {
      return res.status(400).json({
        success: false,
        error: tokenErr instanceof Error ? tokenErr.message : 'ไม่สามารถขอ FDH token ได้',
      });
    }
    const summary = await trackFdhStatusForVns({
      token: fdhToken,
      refreshToken: () => getCachedFdhAccessToken(fdhConfig, true),
      apiBaseUrl,
      hospitalCode,
      vns,
    });

    return res.json({ success: true, summary });
  } catch (error) {
    console.error('Error in /api/fdh/track-vns:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการตรวจสอบสถานะ FDH',
    });
  }
});

// ─── NHSO eclaim download endpoints ──────────────────────────────────────────

/** GET /api/config/nhso-eclaim-settings */
app.get('/api/config/nhso-eclaim-settings', async (_req, res) => {
  try {
    const data = await getResolvedNhsoEclaimConfig();
    res.json({
      success: true,
      data: {
        ...maskConfigSecrets(data, ['password']),
        hasPassword: Boolean(String(data.password || '').trim()),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

/** POST /api/config/nhso-eclaim-settings */
app.post('/api/config/nhso-eclaim-settings', async (req, res) => {
  try {
    const current = await getResolvedNhsoEclaimConfig();
    const rawLoginMode = String(req.body?.loginMode ?? current.loginMode ?? 'auto').trim().toLowerCase();
    const loginMode = (['auto', 'password', 'thaid'].includes(rawLoginMode) ? rawLoginMode : 'auto') as 'auto' | 'password' | 'thaid';
    const payload = {
      ...current,
      username: String(req.body?.username ?? current.username ?? '').trim(),
      password: preserveSecret(req.body?.password, current.password),
      authUrl: String(req.body?.authUrl ?? current.authUrl),
      fileListUrl: String(req.body?.fileListUrl ?? current.fileListUrl),
      downloadUrl: String(req.body?.downloadUrl ?? current.downloadUrl),
      loginMode,
      saveLocalArchive: req.body?.saveLocalArchive !== undefined ? Boolean(req.body.saveLocalArchive) : Boolean(current.saveLocalArchive ?? true),
      archiveSubdir: String(req.body?.archiveSubdir ?? current.archiveSubdir ?? 'downloads/nhso-repstm').trim() || 'downloads/nhso-repstm',
      autoSyncIntervalMinutes: Math.max(0, Number(req.body?.autoSyncIntervalMinutes ?? current.autoSyncIntervalMinutes ?? 0) || 0),
      skipExistingFiles: req.body?.skipExistingFiles !== undefined ? Boolean(req.body.skipExistingFiles) : Boolean(current.skipExistingFiles ?? true),
      syncSmtBudgetOnRun: req.body?.syncSmtBudgetOnRun !== undefined ? Boolean(req.body.syncSmtBudgetOnRun) : Boolean(current.syncSmtBudgetOnRun ?? true),
    };
    await setAppSetting(NHSO_ECLAIM_SETTINGS_KEY, payload);
    res.json({
      success: true,
      message: 'บันทึกตั้งค่า NHSO All-in-One Auto Download เรียบร้อยแล้ว',
      data: {
        ...maskConfigSecrets(payload, ['password']),
        hasPassword: Boolean(String(payload.password || '').trim()),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

/** GET /api/nhso-eclaim/archive-files — list locally archived REP/STM files */
app.get('/api/nhso-eclaim/archive-files', async (_req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const subdir = String(cfg.archiveSubdir || 'downloads/nhso-repstm')
      .replace(/\.\./g, '')
      .replace(/^[\\/]+/, '');
    const rootDir = path.resolve(process.cwd(), subdir);
    const items: Array<{ relativePath: string; filename: string; size: number; modifiedAt: string }> = [];

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile() && /\.(xls|xlsx|zip|csv|ecd)$/i.test(entry.name)) {
          const stat = await fs.stat(fullPath).catch(() => null);
          if (stat) {
            items.push({
              relativePath: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
              filename: entry.name,
              size: stat.size,
              modifiedAt: stat.mtime.toISOString(),
            });
          }
        }
      }
    };

    await walk(rootDir);
    items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    res.json({
      success: true,
      archiveDir: rootDir,
      total: items.length,
      files: items.slice(0, 100),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

let eclaimLaunchState: {
  launching: boolean;
  phase: string;
  message: string;
  error: string | null;
} = {
  launching: false,
  phase: 'closed',
  message: 'ยังไม่ได้เริ่มเชื่อมต่อ NHSO e-Claim',
  error: null,
};

interface EclaimVisualState {
  screenshotDataUrl: string | null;
  qrCodeDataUrl: string | null;
  qrTimerText: string | null;
  qrRefCode: string | null;
}

const captureEclaimVisualState = async (session: EclaimBrowserSession | null): Promise<EclaimVisualState> => {
  if (!session || !session.browser.isConnected()) {
    return { screenshotDataUrl: null, qrCodeDataUrl: null, qrTimerText: null, qrRefCode: null };
  }
  let screenshotDataUrl: string | null = null;
  try {
    const png = await session.page.screenshot({ type: 'png', fullPage: false });
    screenshotDataUrl = `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    screenshotDataUrl = null;
  }

  const qrMeta = await session.page.evaluate(() => {
    const qrImg = document.querySelector<HTMLImageElement>('.div-qrcode img, img[src^="data:image/png;base64,"]');
    const qrSrc = qrImg?.src && qrImg.src.startsWith('data:image/') ? qrImg.src : null;
    const bodyText = document.body?.innerText || '';
    const timerMatch = bodyText.match(/หมดเวลาใน\s*:\s*([0-9]{1,2}:[0-9]{2})/);
    const refMatch = bodyText.match(/หมายเลขอ้างอิง\s*:\s*([A-Z0-9]+)/i);
    return {
      qrCodeDataUrl: qrSrc,
      qrTimerText: timerMatch ? timerMatch[1] : null,
      qrRefCode: refMatch ? refMatch[1] : null,
    };
  }).catch(() => ({ qrCodeDataUrl: null, qrTimerText: null, qrRefCode: null }));

  return {
    screenshotDataUrl,
    qrCodeDataUrl: qrMeta.qrCodeDataUrl,
    qrTimerText: qrMeta.qrTimerText,
    qrRefCode: qrMeta.qrRefCode,
  };
};

/** GET /api/nhso-eclaim/worker-status — live progress of background sync worker */
app.get('/api/nhso-eclaim/worker-status', (_req, res) => {
  return res.json({ success: true, ...getEclaimWorkerStatus() });
});

/** POST /api/nhso-eclaim/worker-start — start the background sync job */
app.post('/api/nhso-eclaim/worker-start', async (req, res) => {
  const result = await startEclaimBackgroundSync(req.body || {});
  return res.json(result);
});

/** POST /api/nhso-eclaim/worker-stop — stop the background sync job */
app.post('/api/nhso-eclaim/worker-stop', (_req, res) => {
  const stopped = stopEclaimWorker();
  return res.json({ success: stopped, message: stopped ? 'สั่งหยุดการทำงานแล้ว' : 'ไม่มีงานที่กำลังรัน' });
});

/** GET /api/nhso-eclaim/browser-status — check if browser session is alive and ready */
app.get('/api/nhso-eclaim/browser-status', async (_req, res) => {
  if (!eclaimBrowserSession) {
    return res.json({
      alive: false,
      launching: eclaimLaunchState.launching,
      ready: false,
      phase: eclaimLaunchState.phase,
      message: eclaimLaunchState.message,
      error: eclaimLaunchState.error,
      screenshotDataUrl: null,
      qrCodeDataUrl: null,
      qrTimerText: null,
      qrRefCode: null,
    });
  }
  try {
    const alive = eclaimBrowserSession.browser.isConnected();
    const shouldInspectPage = alive && !eclaimBrowserSession.ready && !eclaimPageBusy;
    const url = eclaimPageBusy ? '' : eclaimBrowserSession.page.url();
    const title = shouldInspectPage ? await eclaimBrowserSession.page.title().catch(() => '') : '';
    const visual = shouldInspectPage
      ? await captureEclaimVisualState(eclaimBrowserSession)
      : { screenshotDataUrl: null, qrCodeDataUrl: null, qrTimerText: null, qrRefCode: null };
    return res.json({
      alive,
      launching: false,
      ready: eclaimBrowserSession.ready,
      phase: eclaimBrowserSession.phase,
      message: eclaimBrowserSession.message,
      error: eclaimBrowserSession.lastError || eclaimLaunchState.error || null,
      url,
      title,
      repPageUrl: eclaimBrowserSession.repPageUrl,
      createdAt: eclaimBrowserSession.createdAt,
      loginMode: eclaimBrowserSession.loginMode || 'auto',
      ...visual,
    });
  } catch {
    eclaimBrowserSession = null;
    return res.json({
      alive: false,
      launching: false,
      ready: false,
      phase: 'closed',
      message: 'Browser ถูกปิดแล้ว',
      error: null,
      screenshotDataUrl: null,
      qrCodeDataUrl: null,
      qrTimerText: null,
      qrRefCode: null,
    });
  }
});

/** GET /api/nhso-eclaim/browser-screenshot — QR/login screen rendered by Alma browser */
app.get('/api/nhso-eclaim/browser-screenshot', async (_req, res) => {
  if (!eclaimBrowserSession) return res.status(404).json({ success: false, error: 'ยังไม่ได้เริ่มเชื่อมต่อ NHSO e-Claim' });
  try {
    const png = await eclaimBrowserSession.page.screenshot({ type: 'png', fullPage: false });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.send(png);
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

/** POST /api/nhso-eclaim/browser-thaid — click the ThaID option in the remote login page (or refresh QR) */
app.post('/api/nhso-eclaim/browser-thaid', async (_req, res) => {
  if (getEclaimWorkerStatus().running) {
    return res.status(409).json({ success: false, workerBusy: true, error: ECLAIM_WORKER_BUSY_MESSAGE });
  }
  if (!eclaimBrowserSession) return res.status(400).json({ success: false, error: 'ยังไม่ได้เริ่ม Browser' });
  try {
    const clicked = await tryOpenThaIdLogin(eclaimBrowserSession.page, true);
    await eclaimBrowserSession.page.waitForTimeout(1000).catch(() => undefined);
    eclaimBrowserSession.phase = 'waiting_thaid';
    eclaimBrowserSession.message = clicked
      ? 'เปิดหน้า ThaID แล้ว กรุณาสแกน QR ด้านล่าง'
      : 'แสดงหน้าจอ Login แล้ว หากยังไม่เห็น QR กดปุ่มนี้อีกครั้ง';
    const visual = await captureEclaimVisualState(eclaimBrowserSession);
    return res.json({ success: true, clicked, message: eclaimBrowserSession.message, ...visual });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

/** POST /api/nhso-eclaim/browser-close — close the alive browser session */
app.post('/api/nhso-eclaim/browser-close', async (_req, res) => {
  eclaimLaunchState = {
    launching: false,
    phase: 'closed',
    message: 'ปิด Browser แล้ว',
    error: null,
  };
  if (eclaimBrowserSession) {
    stopEclaimSessionKeepAlive();
    try { await eclaimBrowserSession.browser.close(); } catch { /* ignore */ }
    eclaimBrowserSession = null;
  }
  return res.json({ success: true });
});

/** POST /api/nhso-eclaim/browser-login — start a non-blocking browser session (supports Username/Password Auto-Login + ThaID QR) */
app.post('/api/nhso-eclaim/browser-login', async (req, res) => {
  if (getEclaimWorkerStatus().running) {
    return res.status(409).json({ success: false, workerBusy: true, error: ECLAIM_WORKER_BUSY_MESSAGE });
  }
  // Close any existing session first
  if (eclaimBrowserSession) {
    stopEclaimSessionKeepAlive();
    try { await eclaimBrowserSession.browser.close(); } catch { /* ignore */ }
    eclaimBrowserSession = null;
  }
  eclaimLaunchState = {
    launching: true,
    phase: 'opening',
    message: 'กำลังเตรียม Browser บนเซิร์ฟเวอร์...',
    error: null,
  };

  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const requestedMode = String(req.body?.loginMode || cfg.loginMode || 'auto').trim().toLowerCase();
    const loginMode = (['auto', 'password', 'thaid'].includes(requestedMode) ? requestedMode : 'auto') as 'auto' | 'password' | 'thaid';
    const username = String(req.body?.username || cfg.username || '').trim();
    const rawPass = req.body?.password;
    const password = (rawPass && rawPass !== SECRET_PLACEHOLDER)
      ? String(rawPass)
      : String(cfg.password || '');

    const { chromium } = await import('playwright');
    const fsSync = await import('fs');
    const osMod = await import('os');

    const findBrowserExecutable = (): string | undefined => {
      const configuredExecutable = String(process.env.ECLAIM_BROWSER_EXECUTABLE || '').trim();
      const candidates: string[] = [
        ...(configuredExecutable ? [configuredExecutable] : []),
        // Windows system browsers
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        // Linux system browsers
        '/usr/bin/google-chrome-stable',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
        '/usr/bin/microsoft-edge-stable',
        '/usr/bin/microsoft-edge',
      ];
      for (const candidate of candidates) {
        if (candidate && fsSync.existsSync(candidate)) return candidate;
      }
      // Also scan ~/.cache/ms-playwright for any already-installed chromium or headless_shell binary
      try {
        const cacheDir = path.join(osMod.homedir(), '.cache', 'ms-playwright');
        if (fsSync.existsSync(cacheDir)) {
          const dirs = fsSync.readdirSync(cacheDir)
            .filter((d) => d.startsWith('chromium'))
            .sort()
            .reverse();
          for (const dir of dirs) {
            const subCandidates = [
              path.join(cacheDir, dir, 'chrome-linux', 'chrome'),
              path.join(cacheDir, dir, 'chrome-linux64', 'chrome'),
              path.join(cacheDir, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
              path.join(cacheDir, dir, 'chrome-win', 'chrome.exe'),
            ];
            for (const sub of subCandidates) {
              if (fsSync.existsSync(sub)) return sub;
            }
          }
        }
      } catch {
        // ignore cache scan errors
      }
      return undefined;
    };

    const forceHeadless = String(process.env.ECLAIM_BROWSER_HEADLESS || '').trim().toLowerCase();
    const headless = forceHeadless
      ? !['0', 'false', 'no'].includes(forceHeadless)
      : process.platform !== 'win32';
    const launchArgs = headless
      ? [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--disable-blink-features=AutomationControlled',
        ]
      : ['--start-maximized', '--disable-blink-features=AutomationControlled'];

    const userLibsBase = path.join(osMod.homedir(), '.cache', 'ms-playwright', 'user-libs');
    const userLibFlatDir = path.join(userLibsBase, 'lib');
    const userLibRootDir = path.join(userLibsBase, 'root');

    const buildBrowserLaunchEnv = (): NodeJS.ProcessEnv => {
      const env: NodeJS.ProcessEnv = { ...process.env } as NodeJS.ProcessEnv;
      if (process.platform === 'linux' && fsSync.existsSync(userLibsBase)) {
        const extraDirs = [
          userLibFlatDir,
          path.join(userLibRootDir, 'usr', 'lib', 'x86_64-linux-gnu'),
          path.join(userLibRootDir, 'lib', 'x86_64-linux-gnu'),
          path.join(userLibRootDir, 'usr', 'lib64'),
          path.join(userLibRootDir, 'lib64'),
          path.join(userLibRootDir, 'usr', 'lib'),
          path.join(userLibRootDir, 'lib'),
        ].filter((d) => fsSync.existsSync(d));
        if (extraDirs.length > 0) {
          const existingLd = String(process.env.LD_LIBRARY_PATH || '').trim();
          const combinedLd = [...extraDirs, ...(existingLd ? [existingLd] : [])].join(':');
          env.LD_LIBRARY_PATH = combinedLd;
          process.env.LD_LIBRARY_PATH = combinedLd;
        }
      }
      return env;
    };

    const installMissingLinuxSharedLibs = async (binPath?: string) => {
      if (process.platform !== 'linux') return;
      const { execFile } = await import('child_process');
      const script = `
        export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
        BASE_DIR="$HOME/.cache/ms-playwright/user-libs"
        DEB_DIR="$BASE_DIR/debs"
        ROOT_DIR="$BASE_DIR/root"
        LIB_DIR="$BASE_DIR/lib"
        mkdir -p "$DEB_DIR" "$ROOT_DIR" "$LIB_DIR"

        # 1. Try passwordless sudo first if available
        sudo -n npx playwright install-deps chromium >/dev/null 2>&1 || true

        cd "$DEB_DIR" || exit 0
        if command -v apt-get >/dev/null 2>&1 && command -v dpkg-deb >/dev/null 2>&1; then
          CORE_PKGS="libgbm1 libnss3 libnspr4 libatk1.0-0 libatk1.0-0t64 libatk-bridge2.0-0 libatk-bridge2.0-0t64 libcups2 libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libasound2 libasound2t64 libatspi2.0-0 libatspi2.0-0t64 libxshmfence1 libx11-xcb1 libxcb-dri3-0 libxcb-randr0 libwayland-server0 libwayland-client0 libpciaccess0 libx11-6 libxext6 libxi6 libxtst6 libxcb1 libexpat1 libpixman-1-0 libxcb-shm0 libxcb-render0 libxrender1"
          ALL_PKGS=$(apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts --no-breaks --no-replaces --no-enhances $CORE_PKGS 2>/dev/null | grep "^[a-z0-9]" | grep -v -E "^(libc6|libgcc|gcc|multiarch|debconf|dpkg|coreutils|passwd|adduser|ucf|tzdata)" | sort -u)
          if [ -z "$ALL_PKGS" ]; then
            ALL_PKGS="$CORE_PKGS"
          fi
          apt-get download $ALL_PKGS >/dev/null 2>&1 || {
            for p in $CORE_PKGS; do
              apt-get download "$p" >/dev/null 2>&1 || true
            done
          }
          for deb in "$DEB_DIR"/*.deb; do
            [ -f "$deb" ] && dpkg-deb -x "$deb" "$ROOT_DIR" 2>/dev/null || true
          done
        elif command -v dnf >/dev/null 2>&1; then
          dnf download --destdir="$DEB_DIR" mesa-libgbm nss nspr atk at-spi2-atk cups-libs libdrm libxkbcommon libXcomposite libXdamage libXfixes libXrandr pango cairo alsa-lib at-spi2-core libxshmfence libwayland-server libwayland-client libpciaccess libX11 libX11-xcb libxcb >/dev/null 2>&1 || true
          cd "$ROOT_DIR" || exit 0
          for rpm in "$DEB_DIR"/*.rpm; do
            [ -f "$rpm" ] && (rpm2cpio "$rpm" | cpio -idmv >/dev/null 2>&1 || true)
          done
        elif command -v yumdownloader >/dev/null 2>&1; then
          yumdownloader --destdir="$DEB_DIR" mesa-libgbm nss nspr atk at-spi2-atk cups-libs libdrm libxkbcommon libXcomposite libXdamage libXfixes libXrandr pango cairo alsa-lib at-spi2-core libxshmfence libwayland-server libwayland-client libpciaccess libX11 libX11-xcb libxcb >/dev/null 2>&1 || true
          cd "$ROOT_DIR" || exit 0
          for rpm in "$DEB_DIR"/*.rpm; do
            [ -f "$rpm" ] && (rpm2cpio "$rpm" | cpio -idmv >/dev/null 2>&1 || true)
          done
        fi

        # Copy/link all extracted .so* files into flat LIB_DIR
        find "$ROOT_DIR" \\( -type f -o -type l \\) -name "*.so*" -exec cp -Pf {} "$LIB_DIR/" \\; 2>/dev/null || true

        # If binary path is known, inspect ldd for any remaining missing libraries and fetch them
        if [ -n "${binPath || ''}" ] && [ -f "${binPath || ''}" ] && command -v ldd >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
          cd "$DEB_DIR" || exit 0
          MISSING_LIBS=$(LD_LIBRARY_PATH="$LIB_DIR:$LD_LIBRARY_PATH" ldd "${binPath || ''}" 2>/dev/null | awk '/not found/ {print $1}' | sort -u)
          for so in $MISSING_LIBS; do
            GUESS=$(echo "$so" | sed -E 's/\\.so\\.([0-9]+)$/\\1/; s/\\.so$//')
            for cand in "$GUESS" "\${GUESS}t64" "\${GUESS}-0"; do
              apt-get download "$cand" >/dev/null 2>&1 || true
            done
          done
          for deb in "$DEB_DIR"/*.deb; do
            [ -f "$deb" ] && dpkg-deb -x "$deb" "$ROOT_DIR" 2>/dev/null || true
          done
          find "$ROOT_DIR" \\( -type f -o -type l \\) -name "*.so*" -exec cp -Pf {} "$LIB_DIR/" \\; 2>/dev/null || true
        fi
      `;
      await new Promise<void>((resolve) => {
        execFile('bash', ['-c', script], { timeout: 240_000 }, () => resolve());
      });
    };

    let executablePath = findBrowserExecutable();
    let browser;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        browser = await chromium.launch({
          executablePath,
          headless,
          args: launchArgs,
          env: buildBrowserLaunchEnv() as Record<string, string>,
        });
        break;
      } catch (launchErr) {
        const errMsg = String((launchErr as Error)?.message || launchErr);
        if (attempt < 3 && /Executable doesn't exist|playwright install/i.test(errMsg)) {
          eclaimLaunchState.message = 'กำลังดาวน์โหลด Browser Chromium บนเซิร์ฟเวอร์อัตโนมัติ (ครั้งแรกประมาณ 20–40 วินาที)...';
          console.log('[nhso-eclaim] Browser executable missing; running automatic npx playwright install chromium...');
          const { execFile } = await import('child_process');
          const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
          await new Promise<void>((resolve, reject) => {
            execFile(
              npxCmd,
              ['playwright', 'install', 'chromium'],
              { cwd: process.cwd(), timeout: 240_000 },
              (error, stdout, stderr) => {
                if (error) {
                  reject(new Error(`ติดตั้ง Browser อัตโนมัติไม่สำเร็จ: ${stderr || stdout || error.message}`));
                } else {
                  resolve();
                }
              }
            );
          });
          executablePath = findBrowserExecutable();
          continue;
        }
        if (attempt < 3 && /error while loading shared libraries|cannot open shared object file|Target page, context or browser has been closed/i.test(errMsg)) {
          eclaimLaunchState.message = 'กำลังเตรียมไลบรารีระบบ Linux (libgbm1, libnss3) อัตโนมัติ (ครั้งแรกประมาณ 15–30 วินาที)...';
          console.log('[nhso-eclaim] Missing Linux shared libraries (e.g. libgbm.so.1); extracting user-space libraries automatically...');
          await installMissingLinuxSharedLibs(executablePath);
          executablePath = findBrowserExecutable();
          continue;
        }
        throw launchErr;
      }
    }
    if (!browser) {
      throw new Error('ไม่สามารถเปิด Browser สำหรับเชื่อมต่อ NHSO e-Claim ได้');
    }
    // Use standard desktop Chrome User-Agent so GDCC Security Center WAF on iam.nhso.go.th does not block HeadlessChrome
    const standardDesktopUserAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const context = await browser.newContext({
      viewport: { width: 1365, height: 900 },
      locale: 'th-TH',
      userAgent: standardDesktopUserAgent,
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    const page = await context.newPage();
    attachEclaimDialogGuard(page);

    // Store session immediately (browser stays alive after this request returns)
    const session: EclaimBrowserSession = {
      browser,
      context,
      page,
      ready: false,
      phase: 'opening',
      message: 'กำลังเปิดหน้า Login NHSO e-Claim (SSO)...',
      repPageUrl: '',
      createdAt: Date.now(),
      loginMode,
    };
    context.on('page', async (newPage) => {
      try {
        attachEclaimDialogGuard(newPage);
        await newPage.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => undefined);
        if (!session.ready && !newPage.isClosed()) {
          session.page = newPage;
        }
      } catch { /* ignore */ }
    });
    eclaimBrowserSession = session;
    eclaimLaunchState = {
      launching: false,
      phase: 'opening',
      message: session.message,
      error: null,
    };

    // Navigate directly to LoginSSOAction.do (bypasses the new MainWebAction.do SSO announcement page and redirects straight to iam.nhso.go.th)
    await page.goto('https://eclaim.nhso.go.th/webComponent/LoginSSOAction.do', {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForSelector(
      '#social-thaid, a[href*="broker/thaid/login"], input[name="username"], input#username, #kc-login',
      { timeout: 6000 }
    ).catch(() => undefined);
    await page.waitForTimeout(600);

    // Step A: Try automatic Username/Password login if configured and mode is 'auto' or 'password'
    if ((loginMode === 'auto' || loginMode === 'password') && username && password) {
      session.phase = 'logging_in';
      session.message = `กำลังเข้าสู่ระบบอัตโนมัติด้วยบัญชี ${username}...`;
      const pwResult = await tryPasswordLoginOnEclaim(session.page, username, password);
      if (pwResult.submitted) {
        await session.page.waitForTimeout(1800);
        if (await checkEclaimSessionReady(session)) {
          session.ready = true;
          session.phase = 'ready';
          session.message = `เข้าสู่ระบบอัตโนมัติสำเร็จ (${username}) พร้อมดาวน์โหลด REP/STM`;
          session.repPageUrl = session.page.url();
          return res.status(200).json({
            success: true,
            ready: true,
            phase: session.phase,
            message: session.message,
          });
        }
        if (pwResult.error) {
          session.lastError = `รหัสผ่านไม่ผ่านหรือต้องยืนยัน ThaID เพิ่มเติม: ${pwResult.error}`;
        }
      }
    }

    // Step B: Open ThaID QR option (either chosen directly or fallback/2FA after password)
    session.phase = 'waiting_thaid';
    session.message = 'กำลังเปิดหน้าสแกน QR แอป ThaID...';
    const clicked = await tryOpenThaIdLogin(session.page);
    if (clicked) {
      await session.page.waitForTimeout(1000).catch(() => undefined);
    }
    session.message = clicked
      ? 'สแกน QR Code ด้านล่างด้วยแอป ThaID บนมือถือเพื่อยืนยันตัวตน'
      : 'แสดงหน้าจอ Login แล้ว — กรุณาสแกน QR หรือกด “สลับไปแสดง QR ThaID”';
    void monitorEclaimThaIdLogin(session);
    const visual = await captureEclaimVisualState(session);
    return res.status(202).json({
      success: true,
      ready: false,
      phase: session.phase,
      message: session.message,
      ...visual,
      error: session.lastError || undefined,
    });
  } catch (error) {
    if (eclaimBrowserSession) {
      try { await eclaimBrowserSession.browser.close(); } catch { /* ignore */ }
      eclaimBrowserSession = null;
    }
    const errMsg = (error as Error).message || 'เชื่อมต่อ NHSO e-Claim ไม่สำเร็จ';
    eclaimLaunchState = {
      launching: false,
      phase: 'error',
      message: `เกิดข้อผิดพลาด: ${errMsg}`,
      error: errMsg,
    };
    console.error('browser-login error:', error);
    return res.status(500).json({ success: false, error: errMsg });
  }
});

const inferPeriodFromFilenameOrCells = (filename: string, cells: string[], fallbackPeriod: string): string => {
  const text = `${filename} ${cells.join(' ')}`;
  // 1. YYYYMMDD in CE (e.g. _20261015_ or 20251203)
  const ceMatch = text.match(/(?:^|[^0-9])(202[3-9])(0[1-9]|1[0-2])(?:[0-3][0-9])?(?:[^0-9]|$)/);
  if (ceMatch) return `${ceMatch[1]}${ceMatch[2]}`;
  // 2. YYYYMMDD in BE (e.g. _25691015_ or 256812)
  const beMatch = text.match(/(?:^|[^0-9])(25[6-7][0-9])(0[1-9]|1[0-2])(?:[0-3][0-9])?(?:[^0-9]|$)/);
  if (beMatch) return `${Number(beMatch[1]) - 543}${beMatch[2]}`;
  // 3. Thai date DD/MM/2569 or DD/MM/2026 in cells
  const dateMatch = text.match(/\b([0-3]?\d)\/(0?[1-9]|1[0-2])\/(25[6-7]\d|202\d)\b/);
  if (dateMatch) {
    const rawYr = Number(dateMatch[3]);
    const ceYr = rawYr > 2400 ? rawYr - 543 : rawYr;
    const mm = String(Number(dateMatch[2])).padStart(2, '0');
    return `${ceYr}${mm}`;
  }
  return fallbackPeriod;
};

/** POST /api/nhso-eclaim/browser-search — navigate in the alive browser and scrape file list across all funds & pages */
app.post('/api/nhso-eclaim/browser-search', async (req, res) => {
  if (getEclaimWorkerStatus().running) {
    return res.status(409).json({ success: false, workerBusy: true, error: ECLAIM_WORKER_BUSY_MESSAGE });
  }
  if (!eclaimBrowserSession?.ready) {
    return res.status(400).json({ success: false, error: 'Browser ยังไม่พร้อม กรุณาเข้าสู่ระบบ NHSO e-Claim ก่อน' });
  }
  const activeSession = eclaimBrowserSession;

  const {
    periods: periodsBody,
    fileType = 'ALL',
    funds: fundsBody,
    maxPagesPerSource = 20,
    skipRep = false,
    oldestPeriod,
  } = req.body as {
    periods?: string[];
    fileType?: string;
    funds?: string[];
    maxPagesPerSource?: number;
    skipRep?: boolean;
    oldestPeriod?: string;
  };
  const periods = Array.isArray(periodsBody) && periodsBody.length > 0 ? periodsBody : [];
  if (periods.length === 0) return res.status(400).json({ success: false, error: 'กรุณาระบุงวด' });

  const requestedFunds = Array.isArray(fundsBody) && fundsBody.length > 0
    ? new Set(fundsBody.map((f) => String(f).trim().toUpperCase()).filter(Boolean))
    : null;
  const maxPages = Math.max(1, Math.min(Number(maxPagesPerSource) || 20, 50));

  const page = eclaimBrowserSession.page;
  const allFiles: Record<string, unknown>[] = [];
  const debugLog: { period: string; url: string; title: string; rowCount: number; htmlSnippet: string }[] = [];
  const scrapedGlobalRepUrls = new Set<string>();

  // Convert YYYYMM (CE) → { year: พ.ศ., monthNum: 1-12, monthTh: Thai name }
  const thaiMonths = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
  const parsePeriod = (period: string) => {
    const y = parseInt(period.slice(0, 4), 10);
    const m = parseInt(period.slice(4, 6), 10);
    return { yearCE: y, yearBE: y + 543, monthNum: m, monthTh: thaiMonths[m - 1] };
  };

  const clickAndWaitForLegacyReload = async (
    clickAction: () => Promise<boolean>,
    settleMs = 700,
    navTimeoutMs = 15000,
  ): Promise<boolean> => {
    const navPromise = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navTimeoutMs }).catch(() => null);
    const didClick = await clickAction().catch(() => false);
    if (!didClick) return false;
    await Promise.race([navPromise, page.waitForTimeout(5000)]);
    await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
    await page.waitForTimeout(settleMs);
    return true;
  };

  // Generic table scraper — called after page is already loaded (retries once if context reloads mid-scrape)
  const scrapeFilesFromPage = async (periodStr: string): Promise<Record<string, unknown>[]> => {
    const runEvaluate = () => page.evaluate((pStr) => {
      const rows: Record<string, unknown>[] = [];
      const currentCanonicalUrl = window.location.href.split('#')[0];
      const isStatementReportPage = currentCanonicalUrl.includes('StatementReportWebAction');
      const cleanCellText = (el: Element): string => {
        const clone = el.cloneNode(true) as Element;
        for (const junk of Array.from(clone.querySelectorAll('style, script, noscript'))) {
          junk.remove();
        }
        return (clone.textContent || '').replace(/\s+/g, ' ').trim();
      };
      const isGenericLabel = (txt: string): boolean => (
        /^(?:download|ดาวน์โหลด|คลิก|click|เลือก|view|แสดง|ดูรายละเอียด|รายละเอียด|export|ไฟล์|file|-|\d{1,3})$/i.test(txt.trim())
      );
      const getTableHeaders = (table: HTMLTableElement): string[] => {
        const theadRows = Array.from(table.querySelectorAll<HTMLTableRowElement>('thead tr'));
        const headerRow = theadRows[theadRows.length - 1]
          || Array.from(table.querySelectorAll<HTMLTableRowElement>('tr')).find((r) => r.querySelectorAll('th').length > 0);
        if (!headerRow) return [];
        return Array.from(headerRow.querySelectorAll<HTMLElement>('th, td')).map((el) => cleanCellText(el));
      };
      const extractFilenameFromCode = (raw: string): string => {
        const fileMatch = raw.match(/([A-Za-z0-9_-]{4,}\.(?:xlsx?|zip|csv|txt|rep|stm))/i);
        if (fileMatch?.[1]) return fileMatch[1];
        const paramMatch = raw.match(/(?:file(?:name)?|name|doc(?:No|Id)?|stm(?:No|Id)?|rep(?:No|Id)?)\s*=\s*['"]?([A-Za-z0-9_.-]{5,})/i);
        if (paramMatch?.[1] && !/^(?:download|true|false|null)$/i.test(paramMatch[1])) return paramMatch[1];
        const argMatch = raw.match(/['"]((?:\d{5}|REP|STM|INV|OP|IP)[A-Za-z0-9_.-]{4,})['"]/i);
        if (argMatch?.[1]) return argMatch[1];
        return '';
      };
      const buildRowFilename = (cells: string[], href: string, onclick: string, p: string): string => {
        // 1. Explicit filename with supported extension in cell text (including .ecd which downloads as .xls)
        const extCell = cells.find((t) => /\.(?:xlsx?|zip|csv|txt|rep|stm|ecd)$/i.test(t));
        if (extCell) return extCell.replace(/\.ecd$/i, '.xls');
        // 2. Extracted from href or onclick arguments
        const fromCode = extractFilenameFromCode(`${href} ${onclick}`);
        if (fromCode) return fromCode;
        // 3. Statement / REP document identifier in cells (e.g. 11101_OP202601..., REP..., STM...)
        const idCell = cells.find((t) => (
          /^(?:\d{5}_[A-Za-z0-9_.-]+|(?:REP|STM|INV)[A-Za-z0-9_.-]{4,}|[A-Za-z0-9]+_[A-Za-z0-9]+_\d{6,})$/i.test(t)
        ));
        if (idCell) return idCell;
        // 4. Construct a unique descriptive name from non-generic cells (e.g. UCS Statement: 6810 | 04/11/2568 | ...)
        const meaningful = cells
          .filter((t) => t && !isGenericLabel(t) && !t.includes('.qmmc'))
          .map((t) => t.replace(/[\\/]+/g, '-').replace(/\s+/g, '_').replace(/[^A-Za-z0-9ก-๙_.-]/g, ''))
          .filter(Boolean);
        if (meaningful.length > 0) {
          return `STM_${p}_${meaningful.slice(0, 3).join('_')}`.slice(0, 100);
        }
        return `NHSO_${p}`;
      };

      for (const table of Array.from(document.querySelectorAll<HTMLTableElement>('table'))) {
        const tableHeaders = getTableHeaders(table);
        for (const tr of Array.from(table.querySelectorAll<HTMLTableRowElement>('tr'))) {
          // Skip outer layout <tr> elements that contain nested tables
          if (tr.querySelector('table')) continue;
          const tds = Array.from(tr.querySelectorAll<HTMLTableCellElement>(':scope > td'));
          if (tds.length < 1) continue;
          const cellTexts = tds.map((td) => cleanCellText(td));
          if (cellTexts.some((t) => t.includes('.qmmc') || t.includes('function('))) continue;
          if (cellTexts.every((t) => !t)) continue;
          const joinedRowText = cellTexts.join(' ');
          if (/หน้าหลัก.*(?:ข่าว|ดาวน์โหลด|ออกจากระบบ|คู่มือ)/.test(joinedRowText)) continue;

          const links = Array.from(tr.querySelectorAll<HTMLAnchorElement>('a'));
          const dlLinks = links.filter((a) =>
            /download|ดาวน์โหลด|\.zip|\.xlsx|\.xls|\.txt|\.ecd|export/i.test(
              `${a.href} ${a.textContent || ''} ${a.getAttribute('onclick') || ''} ${a.getAttribute('title') || ''}`
            )
          );
          if (dlLinks.length > 0) {
            const scored = dlLinks.map((link, idx) => {
              const href = link.href || '';
              const onclick = link.getAttribute('onclick') || '';
              const label = cleanCellText(link);
              const title = link.getAttribute('title') || '';
              const aria = link.getAttribute('aria-label') || '';
              const td = link.closest('td');
              const tdIdx = td ? tds.indexOf(td) : -1;
              const colHeader = tdIdx >= 0 ? (tableHeaders[tdIdx] || '') : '';
              const combined = `${href} ${onclick} ${label} ${title} ${aria} ${colHeader}`;
              const isStatementHeader = /download\s*statement|ดาวน์โหลด\s*statement|^statement$/i.test(colHeader);
              const isExcelExplicit = /download\s*excel|excel\s*file|ดาวน์โหลด\s*excel/i.test(`${label} ${title} ${aria} ${colHeader}`) || isStatementHeader;
              const isEcd = !isExcelExplicit && /\.ecd(?:$|[?#'"\s])/i.test(`${href} ${onclick} ${label} ${title}`);
              const isPdf = /7119|7106|หนังสือแจ้งการโอน|คำขอเบิก|ใบสรุป|ใบสำคัญรับเงิน|รายงานสรุป|printpdf|reportpdf|\.pdf(?:$|[?#'"\s])|\bpdf\b/i.test(
                `${colHeader} ${href} ${onclick} ${label} ${title}`
              );
              const isExcelOrZip = /excel|\.xlsx?|\.zip|\.csv|export|detail|รายละเอียด|rep_|stm_|statement/i.test(combined);
              const score = (isEcd ? -500 : 0)
                + (isPdf ? -350 : 0)
                + (isStatementHeader ? 240 : 0)
                + (isExcelExplicit ? 150 : 0)
                + (isExcelOrZip ? 100 : 0)
                + (isStatementReportPage ? (idx === 0 && !isPdf && !isEcd ? 120 : 0) : (idx * 10));
              return { link, href, onclick, label, isEcd, isPdf, isExcelExplicit, isExcelOrZip, score };
            }).sort((a, b) => b.score - a.score);

            const nonPdfCandidates = scored.filter((item) => !item.isEcd && !item.isPdf);
            if (nonPdfCandidates.length === 0) continue;
            const best = nonPdfCandidates[0];
            const candidates = nonPdfCandidates
              .map((item) => ({ href: item.href, onclick: item.onclick, label: item.label }));
            const rowFilename = buildRowFilename(cellTexts, best.href, best.onclick, pStr);

            rows.push({
              filename: rowFilename,
              downloadHref: best.href,
              downloadOnclick: best.onclick,
              downloadLabel: best.label,
              downloadKind: best.isExcelExplicit || best.isExcelOrZip ? 'EXCEL' : 'FILE',
              downloadCandidates: candidates,
              sourcePage: currentCanonicalUrl,
              cells: cellTexts,
              period: pStr,
            });
          } else if (tds.some((td) => /REP|STM|INV|\.zip|\.xlsx|\.ecd/i.test(cleanCellText(td)))) {
            const candidate = links.find((a) => Boolean(a.getAttribute('onclick')))
              || links.find((a) => Boolean(a.getAttribute('href')));
            if (candidate) {
              const href = candidate.href || '';
              const onclick = candidate.getAttribute('onclick') || '';
              const label = cleanCellText(candidate);
              rows.push({
                filename: buildRowFilename(cellTexts, href, onclick, pStr),
                downloadHref: href,
                downloadOnclick: onclick,
                downloadLabel: label,
                downloadCandidates: [{ href, onclick, label }],
                sourcePage: currentCanonicalUrl,
                cells: cellTexts,
                period: pStr,
              });
            }
          }
        }
      }
      return rows;
    }, periodStr);
    try {
      return await runEvaluate();
    } catch (evalErr) {
      const msg = (evalErr as Error)?.message || '';
      if (/Execution context was destroyed|Cannot find context/i.test(msg)) {
        await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
        await page.waitForTimeout(700);
        return await runEvaluate();
      }
      throw evalErr;
    }
  };

  // Multi-page pagination scraper — automatically expands "แสดงทั้งหมด" if present, else traverses DisplayTag pagination links
  const scrapeFilesAcrossPages = async (periodStr: string): Promise<Record<string, unknown>[]> => {
    await clickAndWaitForLegacyReload(
      () => page.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll<HTMLElement>(
          'a, button, input[type="button"], input[type="submit"], span[onclick]'
        ));
        const showAllEl = candidates.find((el) => {
          const txt = (el.textContent || el.getAttribute('value') || '').replace(/\s+/g, ' ').trim();
          return txt === 'แสดงทั้งหมด' || txt === 'Show All' || txt.includes('แสดงทั้งหมด');
        });
        if (showAllEl) {
          showAllEl.click();
          return true;
        }
        return false;
      }),
      850,
      15000,
    );

    const collected: Record<string, unknown>[] = [];
    const firstPageRows = await scrapeFilesFromPage(periodStr);
    collected.push(...firstPageRows);
    if (firstPageRows.length === 0 || maxPages <= 1) return collected;

    const visitedUrls = new Set<string>([page.url()]);
    let currentPage = 1;

    while (currentPage < maxPages) {
      const nextPageNum = currentPage + 1;

      // Locate the next page target from current page's DOM
      const nextTarget = await page.evaluate((targetPage) => {
        const clean = (t: string) => t.trim().toLowerCase();
        const isNextLabel = (txt: string, title: string) => (
          /^(?:next|ถัดไป|>)$/i.test(txt) || /^(?:next|ถัดไป|>)$/i.test(title)
        );
        const isLastLabel = (txt: string, title: string) => (
          /^(?:last|หน้าสุดท้าย|>>)$/i.test(txt) || /last|หน้าสุดท้าย/i.test(title)
        );

        const candidates = Array.from(document.querySelectorAll<HTMLAnchorElement>(
          '.pagelinks a, span.pagelinks a, .pagination a, a[href*="d-"][href*="-p="], a[href*="page="], a[onclick*="page"], a[href*="javascript:"]'
        ));

        // 1. Try to find link explicitly with text matching targetPage number (e.g. "2", "3")
        for (const a of candidates) {
          const txt = clean(a.textContent || '');
          if (txt === String(targetPage)) {
            const href = a.getAttribute('href') || '';
            const onclick = a.getAttribute('onclick') || '';
            return {
              href: a.href || '',
              rawHref: href,
              isJs: Boolean(onclick || href.startsWith('javascript:')),
              pageNumber: targetPage,
            };
          }
        }

        // 2. Try to find link with -p=targetPage or page=targetPage in href
        const targetParamRegex = new RegExp(`(?:-p=|page=)${targetPage}(?:&|$)`, 'i');
        for (const a of candidates) {
          const href = a.getAttribute('href') || '';
          if (targetParamRegex.test(href)) {
            const onclick = a.getAttribute('onclick') || '';
            return {
              href: a.href || '',
              rawHref: href,
              isJs: Boolean(onclick || href.startsWith('javascript:')),
              pageNumber: targetPage,
            };
          }
        }

        // 3. Try to find "Next" / "ถัดไป" / ">" link (explicitly NOT "Last" / "หน้าสุดท้าย")
        for (const a of candidates) {
          const txt = clean(a.textContent || '');
          const title = clean(a.getAttribute('title') || '');
          if (isLastLabel(txt, title)) continue;
          if (isNextLabel(txt, title)) {
            const href = a.getAttribute('href') || '';
            const onclick = a.getAttribute('onclick') || '';
            return {
              href: a.href || '',
              rawHref: href,
              isJs: Boolean(onclick || href.startsWith('javascript:')),
              pageNumber: targetPage,
            };
          }
        }

        return null;
      }, nextPageNum).catch(() => null);

      if (!nextTarget) {
        // No further pages found
        break;
      }

      // Check if we've already visited this exact URL
      if (nextTarget.href && !nextTarget.isJs && visitedUrls.has(nextTarget.href)) {
        break;
      }

      let navigated = false;
      try {
        if (nextTarget.isJs || !nextTarget.href || nextTarget.href.startsWith('javascript:')) {
          // Trigger click inside browser context
          await page.evaluate((targetPage) => {
            const clean = (t: string) => t.trim().toLowerCase();
            const candidates = Array.from(document.querySelectorAll<HTMLAnchorElement>(
              '.pagelinks a, span.pagelinks a, .pagination a, a[href*="d-"][href*="-p="], a[href*="page="], a[onclick*="page"], a[href*="javascript:"]'
            ));
            const targetParamRegex = new RegExp(`(?:-p=|page=)${targetPage}(?:&|$)`, 'i');
            const target = candidates.find((a) => clean(a.textContent || '') === String(targetPage))
              || candidates.find((a) => targetParamRegex.test(a.getAttribute('href') || ''))
              || candidates.find((a) => /^(?:next|ถัดไป|>)$/i.test(clean(a.textContent || '')) || /next|ถัดไป/i.test(clean(a.getAttribute('title') || '')));
            if (target) {
              target.click();
            }
          }, nextPageNum);
          await page.waitForTimeout(650);
          navigated = true;
        } else {
          await page.goto(nextTarget.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
          await page.waitForTimeout(450);
          navigated = true;
        }
      } catch {
        break;
      }

      if (!navigated) break;

      const currentSignature = `${page.url()}#page=${nextPageNum}`;
      if (visitedUrls.has(currentSignature)) {
        break;
      }
      visitedUrls.add(currentSignature);
      if (nextTarget.href) visitedUrls.add(nextTarget.href);

      const subRows = await scrapeFilesFromPage(periodStr);
      if (subRows.length === 0) {
        break;
      }

      collected.push(...subRows);
      currentPage++;
    }

    return collected;
  };

  // Smart Year/Month selector — inspects <select> options directly in DOM (fast & works regardless of select name attribute)
  const selectYearAndMonthOnPage = async (yearBE: number, yearCE: number, monthNum: number, monthTh: string): Promise<boolean> => {
    const matched = await page.evaluate(({ yBE, yCE, mNum, mTh }) => {
      const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select'));
      let yearChanged = false;
      let monthChanged = false;
      const mPadded = String(mNum).padStart(2, '0');

      for (const sel of selects) {
        const options = Array.from(sel.options);
        if (!yearChanged) {
          const yearOpt = options.find((o) => {
            const val = o.value.trim();
            const txt = (o.textContent || '').trim();
            return val === String(yBE) || txt === String(yBE) || val === String(yCE) || txt === String(yCE);
          });
          if (yearOpt) {
            sel.value = yearOpt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            yearChanged = true;
            continue;
          }
        }
        if (!monthChanged && options.some((o) => (o.textContent || '').includes('มกราคม'))) {
          const monthOpt = options.find((o) => {
            const val = o.value.trim();
            const txt = (o.textContent || '').trim();
            return txt === mTh || txt.includes(mTh) || val === String(mNum) || val === mPadded;
          });
          if (monthOpt) {
            sel.value = monthOpt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            monthChanged = true;
          }
        }
      }
      return yearChanged || monthChanged;
    }, { yBE: yearBE, yCE: yearCE, mNum: monthNum, mTh: monthTh }).catch(() => false);

    if (matched) {
      await page.waitForTimeout(200);
      await clickAndWaitForLegacyReload(
        async () => {
          const submitBtn = await page.$(
            'input[type="submit"], button[type="submit"], input[type="button"][value*="ค้นหา"], input[type="button"][value*="แสดง"], button:text-matches("แสดง|ค้นหา|Search", "i")'
          ).catch(() => null);
          if (!submitBtn) return false;
          await submitBtn.evaluate((el) => (el as HTMLElement).click()).catch(() => submitBtn.click());
          return true;
        },
        850,
        15000,
      );
    }
    return matched;
  };

  let repHasPeriodFilter = false;
  let repMayBeIncomplete = false;
  let scrapedClientStatement = false;
  const cachedClientStatementFiles: Record<string, unknown>[] = [];

  try {
    await withEclaimPageLock(async () => {
    for (const period of periods) {
      const { yearCE, yearBE, monthNum, monthTh } = parsePeriod(period);
      const periodFiles: Record<string, unknown>[] = [];
      const scraped: Record<string, unknown>[] = [];
      let usedUrl = '';
      let pageTitle = '';
      let clientRepCutOff = false;

      // --- Strategy 0: New e-Claim Client portal (REP: /Client/service/download-validated) ---
      if (!skipRep && (fileType === 'ALL' || fileType === 'REP')) {
        const newRepUrl = 'https://eclaim.nhso.go.th/Client/service/download-validated';
        try {
          await page.goto(newRepUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => undefined);
          await page.waitForTimeout(2000);
          // Click [ค้นหา] on the new portal so the records populate!
          await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, input[type="button"], input[type="submit"], .btn, a'));
            const searchBtn = buttons.find((b) => {
              const txt = (b.textContent || '').trim();
              const val = (b.getAttribute('value') || '').trim();
              return txt === 'ค้นหา' || val === 'ค้นหา' || (txt.includes('ค้นหา') && !txt.includes('ล้าง'));
            });
            if (searchBtn) searchBtn.click();
          }).catch(() => undefined);
          await page.waitForTimeout(2500);

          const clientPagesToScan = Math.min(maxPages, 10);
          for (let cp = 1; cp <= clientPagesToScan; cp += 1) {
            const clientRows = await page.evaluate(() => {
              const tableRows = Array.from(document.querySelectorAll('table tbody tr'));
              return tableRows.map((tr, index) => {
                const text = (tr.textContent || '').trim();
                const isProcessed = text.includes('ประมวลผลแล้ว');
                const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim());
                const repNo = cells[0] || '';
                const sender = cells[2] || '';
                const sendDate = cells[3] || '';
                const rawFileName = cells[9] || '';
                const excelAnchor = tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button, td:nth-child(14) a');
                return {
                  index,
                  isProcessed,
                  repNo,
                  sender,
                  sendDate,
                  rawFileName,
                  hasExcel: Boolean(excelAnchor),
                  excelHref: (excelAnchor as HTMLAnchorElement)?.href || '',
                  excelOnclick: (excelAnchor as HTMLElement)?.getAttribute('onclick') || '',
                };
              });
            }).catch(() => []);

            if (cp === clientPagesToScan) {
              const hasNextPage = await page.evaluate(() => (
                document.querySelector('.ant-pagination-next:not(.ant-pagination-disabled)') !== null
              )).catch(() => false);
              const lastRow = clientRows.filter((r) => r.sendDate).pop();
              // Newest rows come first: reaching the last page while still inside the requested range means older files were not read.
              clientRepCutOff = hasNextPage && Boolean(lastRow)
                && inferPeriodFromFilenameOrCells('', [lastRow?.sendDate || ''], period) >= (oldestPeriod || period);
            }

            const processed = clientRows.filter((r) => r.isProcessed && (r.hasExcel || r.rawFileName));
            for (const item of processed) {
              const base = (item.rawFileName || `REP_${item.repNo}.xls`).replace(/\.ecd$/i, '.xls');
              const cells = [item.repNo, item.sender, item.sendDate, item.rawFileName, 'ประมวลผลแล้ว'];
              periodFiles.push({
                filename: base,
                downloadHref: item.excelHref,
                downloadOnclick: item.excelOnclick,
                detectedType: 'REP',
                period: inferPeriodFromFilenameOrCells(base, cells, period),
                fund: inferFundFromFilenameOrRow(base, cells, 'UCS'),
                cells,
                sourcePage: newRepUrl,
              });
            }

            if (cp < clientPagesToScan) {
              const movedNext = await page.evaluate(() => {
                const antNext = document.querySelector<HTMLElement>('.ant-pagination-next:not(.ant-pagination-disabled)');
                if (antNext) {
                  const btn = (antNext.querySelector('button, a') as HTMLElement) || antNext;
                  btn.click();
                  return true;
                }
                const ariaNext = document.querySelector<HTMLElement>('[aria-label="Next" i], [title="Next Page" i], [title="ถัดไป" i]');
                if (ariaNext && !ariaNext.classList.contains('disabled')) {
                  ariaNext.click();
                  return true;
                }
                const candidates = Array.from(document.querySelectorAll<HTMLElement>('a, button, li'));
                for (const el of candidates) {
                  const txt = (el.textContent || '').trim();
                  if ((txt === '>' || txt === '›') && !el.classList.contains('disabled')) {
                    el.click();
                    return true;
                  }
                }
                return false;
              }).catch(() => false);

              if (movedNext) {
                await page.waitForTimeout(1800);
              } else {
                break;
              }
            }
          }
          if (periodFiles.length > 0) {
            usedUrl = newRepUrl;
          }
        } catch { /* continue to legacy strategies */ }
      }

      const isLegacyErrorPage = async (titleStr: string) => (
        titleStr.toLowerCase().includes('error')
        || await page.evaluate(() => (document.body?.textContent || '').includes('has no explicit mapping for /error')).catch(() => false)
      );

      // --- Strategy 1: Finance Report page (FinanceReportMainWebAction.do) ครบทุกกองทุน (LGO, SSS, BKK, OFC, UCS) ---
      const visitedFinanceFunds = new Set<string>();
      const scrapeFinanceReportForFunds = async (
        targetType: 'STM' | 'INV' = resolveFinanceReportImportType(fileType) === 'INV' ? 'INV' : 'STM'
      ) => {
        const allFinanceFunds = ['lgo', 'sss', 'bkk', 'ofc', 'ucs'];
        const targetFinanceFunds = requestedFunds
          ? allFinanceFunds.filter((f) => requestedFunds.has(f.toUpperCase()))
          : allFinanceFunds;

        for (const fundCode of targetFinanceFunds) {
          const upperFund = fundCode.toUpperCase();
          if (visitedFinanceFunds.has(upperFund)) continue;
          visitedFinanceFunds.add(upperFund);
          const url = `https://eclaim.nhso.go.th/webComponent/finance_report/FinanceReportMainWebAction.do?maininscl=${fundCode}`;
          try {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.waitForTimeout(450);
            pageTitle = await page.title().catch(() => '');
            if (await isLegacyErrorPage(pageTitle)) continue;
            await selectYearAndMonthOnPage(yearBE, yearCE, monthNum, monthTh);

            const found = await scrapeFilesAcrossPages(period);
            let keptCount = 0;
            for (const file of found) {
              const fname = String(file.filename || '');
              const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
              if (isIncompleteEclaimRowStatus(cells)) continue;
              const resolvedType = inferDetectedTypeFromFilename(fname, targetType);
              if (fileType !== 'ALL' && resolvedType !== fileType) continue;
              periodFiles.push({
                ...file,
                period: inferPeriodFromFilenameOrCells(fname, cells, period),
                detectedType: resolvedType,
                forceImportType: resolvedType === targetType ? targetType : undefined,
                sourceOrigin: 'finance_report',
                fund: inferFundFromFilenameOrRow(fname, cells, upperFund),
              });
              keptCount += 1;
            }
            const snippet = keptCount === 0
              ? await page.evaluate(() => document.body?.innerHTML?.slice(0, 1500) || '').catch(() => '')
              : '';
            console.log(`[eclaim-search] FinanceReport(${upperFund}) period=${period}: found=${keptCount} title="${pageTitle}"`);
            debugLog.push({ period, url, title: pageTitle, rowCount: keptCount, htmlSnippet: snippet });
            usedUrl = url;
          } catch (err) {
            console.warn('[eclaim-search] FinanceReport error:', upperFund, period, (err as Error)?.message || err);
          }
        }
      };

      if (fileType === 'INV') {
        await scrapeFinanceReportForFunds('INV');
      }

      // --- Strategy 2: All Statement pages ครบทุกกองทุน (FinanceReport FIRST + statementUCSAction + StatementReportWebAction + New Client Statement LAST) ---
      if (fileType === 'ALL' || fileType === 'STM') {
        // 2A. FinanceReportMainWebAction across all requested funds (LGO, SSS, BKK, OFC, UCS) — run FIRST while legacy session is fresh
        await scrapeFinanceReportForFunds('STM');

        // 2B. UCS legacy statementUCSAction
        if (!requestedFunds || requestedFunds.has('UCS')) {
          const ucsUrl = 'https://eclaim.nhso.go.th/webComponent/ucs/statementUCSAction.do?dynamicMenuFunctionUnitId=1578';
          try {
            await page.goto(ucsUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
            await page.waitForTimeout(450);
            pageTitle = await page.title().catch(() => '');
            if (!(await isLegacyErrorPage(pageTitle))) {
              await selectYearAndMonthOnPage(yearBE, yearCE, monthNum, monthTh);
              const statementFiles = await scrapeFilesAcrossPages(period);
              for (const file of statementFiles) {
                const fname = String(file.filename || '');
                const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                if (isIncompleteEclaimRowStatus(cells)) continue;
                periodFiles.push({
                  ...file,
                  period: inferPeriodFromFilenameOrCells(fname, cells, period),
                  detectedType: 'STM',
                  forceImportType: 'STM',
                  fund: inferFundFromFilenameOrRow(fname, cells, 'UCS'),
                });
              }
              debugLog.push({ period, url: ucsUrl, title: pageTitle, rowCount: statementFiles.length, htmlSnippet: '' });
              usedUrl = ucsUrl;
            }
          } catch { /* ignore */ }
        }

        // 2C. StatementReportWebAction.do (OFC / ทุกสิทธิประโยชน์ x OP/IP)
        const statementReportUrl = 'https://eclaim.nhso.go.th/webComponent/nch/StatementReportWebAction.do?dynamicMenuFunctionUnitId=995';
        try {
          await page.goto(statementReportUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
          await page.waitForTimeout(450);
          pageTitle = await page.title().catch(() => '');
          if (!(await isLegacyErrorPage(pageTitle))) {
            const filterMeta = await page.evaluate(() => {
              const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select'));
              const benefitOptions: Array<{ value: string; label: string }> = [];
              const patientTypeOptions: Array<{ value: string; label: string }> = [];
              for (const sel of selects) {
                const opts = Array.from(sel.options).map((o) => ({
                  value: o.value.trim(),
                  label: (o.textContent || '').trim(),
                }));
                if (opts.some((o) => /ข้าราชการ|อปท|กทม|ประกันสังคม|บัตรทอง|CSMBS|OFC|LGO|BKK|SSS|UCS/i.test(o.label))) {
                  if (benefitOptions.length === 0) {
                    benefitOptions.push(
                      ...opts.filter((o) => o.label && !/^เลือก/.test(o.label))
                    );
                  }
                } else if (opts.some((o) => /ผู้ป่วยนอก|ผู้ป่วยใน|\bOPD\b|\bIPD\b/i.test(o.label))) {
                  if (patientTypeOptions.length === 0) {
                    patientTypeOptions.push(
                      ...opts.filter((o) => /ผู้ป่วยนอก|ผู้ป่วยใน|\bOPD\b|\bIPD\b/i.test(o.label))
                    );
                  }
                }
              }
              return { benefitOptions, patientTypeOptions };
            }).catch(() => ({ benefitOptions: [], patientTypeOptions: [] }));

            const rawBenefits = filterMeta.benefitOptions.length > 0
              ? filterMeta.benefitOptions
              : [{ value: '', label: 'ข้าราชการ' }];
            const targetBenefits = requestedFunds
              ? rawBenefits.filter((b) => {
                  const mapped = inferFundFromBenefitLabel(b.label);
                  return !mapped || requestedFunds.has(mapped);
                })
              : rawBenefits;
            const targetPatientTypes = filterMeta.patientTypeOptions.length > 0
              ? filterMeta.patientTypeOptions
              : [{ value: '', label: 'ผู้ป่วยนอก' }];

            for (const ben of targetBenefits) {
              const mappedFund = inferFundFromBenefitLabel(ben.label, 'OFC');
              for (const pt of targetPatientTypes) {
                try {
                  const applyFiltersAndSubmit = async (useMonthFilter: boolean) => {
                    await page.evaluate(({ yBE, yCE, mNum, mTh, benVal, benLbl, ptVal, ptLbl, applyMonth }) => {
                      const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select'));
                      let yearSet = false;
                      let monthSet = false;
                      const mPadded = String(mNum).padStart(2, '0');
                      for (const sel of selects) {
                        const opts = Array.from(sel.options);
                        const hasBen = opts.some((o) => /ข้าราชการ|อปท|กทม|ประกันสังคม|บัตรทอง|CSMBS|OFC|LGO|BKK|SSS|UCS/i.test(o.textContent || ''));
                        if (hasBen && (benVal || benLbl)) {
                          const target = opts.find((o) => (benVal && o.value.trim() === benVal) || (benLbl && (o.textContent || '').trim() === benLbl));
                          if (target) {
                            sel.value = target.value;
                            sel.dispatchEvent(new Event('change', { bubbles: true }));
                          }
                          continue;
                        }
                        const hasPt = opts.some((o) => /ผู้ป่วยนอก|ผู้ป่วยใน|\bOPD\b|\bIPD\b/i.test(o.textContent || ''));
                        if (hasPt && (ptVal || ptLbl)) {
                          const target = opts.find((o) => (ptVal && o.value.trim() === ptVal) || (ptLbl && (o.textContent || '').trim() === ptLbl));
                          if (target) {
                            sel.value = target.value;
                            sel.dispatchEvent(new Event('change', { bubbles: true }));
                          }
                          continue;
                        }
                        if (!yearSet) {
                          const yOpt = opts.find((o) => {
                            const v = o.value.trim();
                            const t = (o.textContent || '').trim();
                            return v === String(yBE) || t === String(yBE) || v === String(yCE) || t === String(yCE);
                          });
                          if (yOpt) {
                            sel.value = yOpt.value;
                            sel.dispatchEvent(new Event('change', { bubbles: true }));
                            yearSet = true;
                            continue;
                          }
                        }
                        if (!monthSet && opts.some((o) => (o.textContent || '').includes('มกราคม'))) {
                          if (applyMonth) {
                            const mOpt = opts.find((o) => {
                              const v = o.value.trim();
                              const t = (o.textContent || '').trim();
                              return t === mTh || (mTh && t.includes(mTh)) || v === String(mNum) || v === mPadded;
                            });
                            if (mOpt) {
                              sel.value = mOpt.value;
                              sel.dispatchEvent(new Event('change', { bubbles: true }));
                              monthSet = true;
                            }
                          } else if (opts[0]) {
                            sel.value = opts[0].value;
                            sel.dispatchEvent(new Event('change', { bubbles: true }));
                            monthSet = true;
                          }
                        }
                      }
                    }, {
                      yBE: yearBE,
                      yCE: yearCE,
                      mNum: monthNum,
                      mTh: monthTh,
                      benVal: ben.value,
                      benLbl: ben.label,
                      ptVal: pt.value,
                      ptLbl: pt.label,
                      applyMonth: useMonthFilter,
                    });
                    await page.waitForTimeout(200);
                    await clickAndWaitForLegacyReload(
                      async () => {
                        const submitBtn = await page.$(
                          'input[type="submit"], button[type="submit"], input[type="button"][value*="แสดง"], input[type="button"][value*="ค้นหา"], button:text-matches("แสดง|ค้นหา|Search", "i")'
                        ).catch(() => null);
                        if (!submitBtn) return false;
                        await submitBtn.evaluate((el) => (el as HTMLElement).click()).catch(() => submitBtn.click());
                        return true;
                      },
                      800,
                      15000,
                    );
                  };

                  await applyFiltersAndSubmit(true);
                  let stmRows = await scrapeFilesAcrossPages(period);
                  if (stmRows.length === 0 && monthNum >= 10) {
                    // On StatementReportWebAction, Oct-Dec rows may sit under next fiscal year when filtered strictly by month; retry with "เลือกเดือน"
                    await applyFiltersAndSubmit(false);
                    stmRows = await scrapeFilesAcrossPages(period);
                  }

                  periodFiles.push(...stmRows
                    .filter((file) => {
                      const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                      return !isIncompleteEclaimRowStatus(cells);
                    })
                    .map((file) => {
                    const fname = String(file.filename || '');
                    const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                    const inferredPeriod = inferPeriodFromFilenameOrCells(fname, cells, period);
                    return {
                      ...file,
                      period: inferredPeriod,
                      detectedType: 'STM',
                      forceImportType: 'STM',
                      fund: inferFundFromFilenameOrRow(fname, cells, mappedFund),
                      filterState: {
                        benefitValue: ben.value,
                        benefitLabel: ben.label,
                        patientTypeValue: pt.value,
                        patientTypeLabel: pt.label,
                      },
                    };
                  }));
                  usedUrl = statementReportUrl;
                } catch { /* try next benefit/patient filter */ }
              }
            }
          }
        } catch { /* fallback to other statement sources */ }

        // 2D. New e-Claim Client portal Statement (/Client/service/download-statement) — run LAST with tighter timeouts
        if (!scrapedClientStatement) {
          scrapedClientStatement = true;
          const clientStmUrl = 'https://eclaim.nhso.go.th/Client/service/download-statement';
          try {
            await page.goto(clientStmUrl, { waitUntil: 'domcontentloaded', timeout: 12000 }).catch(() => undefined);
            await page.waitForTimeout(1000);
            const currentClientUrl = page.url().toLowerCase();
            if (!/login|sso|auth/.test(currentClientUrl)) {
              const hasSearchBtn = await page.waitForFunction(() => {
                const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, input[type="button"], input[type="submit"], .btn, a'));
                return buttons.some((b) => {
                  const txt = (b.textContent || '').trim();
                  const val = (b.getAttribute('value') || '').trim();
                  return txt === 'ค้นหา' || val === 'ค้นหา' || (txt.includes('ค้นหา') && !txt.includes('ล้าง'));
                });
              }, { timeout: 3000 }).then(() => true).catch(() => false);

              if (hasSearchBtn) {
                await page.evaluate(() => {
                  const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, input[type="button"], input[type="submit"], .btn, a'));
                  const searchBtn = buttons.find((b) => {
                    const txt = (b.textContent || '').trim();
                    const val = (b.getAttribute('value') || '').trim();
                    return txt === 'ค้นหา' || val === 'ค้นหา' || (txt.includes('ค้นหา') && !txt.includes('ล้าง'));
                  });
                  if (searchBtn) searchBtn.click();
                }).catch(() => undefined);
                await page.waitForTimeout(1800);

                const clientStmPages = Math.min(maxPages, 5);
                for (let cp = 1; cp <= clientStmPages; cp += 1) {
                  const clientRows = await page.evaluate(() => {
                    const tableRows = Array.from(document.querySelectorAll('table tbody tr'));
                    return tableRows.map((tr) => {
                      const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim());
                      const text = cells.join(' ');
                      if (cells.length <= 1 || text.includes('ไม่มีข้อมูล')) return null;
                      const rawFileName = cells.find((c) => /\.(xlsx?|zip|csv|ecd)/i.test(c))
                        || cells.find((c) => /(?:STM|SIGNSTM|COCD|SOCD|FOCD|\d{5}_)/i.test(c))
                        || cells[0]
                        || '';
                      const dlAnchor = Array.from(tr.querySelectorAll<HTMLElement>('a, button')).find((el) => {
                        const t = (el.textContent || '').toLowerCase();
                        const title = (el.getAttribute('title') || '').toLowerCase();
                        return t.includes('download') || t.includes('ดาวน์โหลด') || t.includes('excel') || title.includes('download') || title.includes('excel');
                      }) || tr.querySelector('td:nth-last-child(1) a, td:nth-last-child(1) button');
                      return {
                        rawFileName,
                        cells,
                        href: (dlAnchor as HTMLAnchorElement)?.href || '',
                        onclick: dlAnchor?.getAttribute('onclick') || '',
                      };
                    }).filter(Boolean);
                  }).catch(() => []);

                  for (const item of clientRows as Array<{ rawFileName: string; cells: string[]; href: string; onclick: string }>) {
                    if (isIncompleteEclaimRowStatus(item.cells)) continue;
                    if (!item.href && !item.onclick && !isConcreteEclaimFilename(item.rawFileName)) continue;
                    const base = (item.rawFileName || 'STM_CLIENT.xls').replace(/\.ecd$/i, '.xls');
                    const inferredFund = inferFundFromFilenameOrRow(base, item.cells, 'UCS');
                    cachedClientStatementFiles.push({
                      filename: base,
                      downloadHref: item.href,
                      downloadOnclick: item.onclick,
                      detectedType: 'STM',
                      period: inferPeriodFromFilenameOrCells(base, item.cells, period),
                      fund: inferredFund,
                      cells: item.cells,
                      sourcePage: clientStmUrl,
                    });
                  }

                  if (cp < clientStmPages) {
                    const movedNext = await page.evaluate(() => {
                      const antNext = document.querySelector<HTMLElement>('.ant-pagination-next:not(.ant-pagination-disabled)');
                      if (antNext) {
                        ((antNext.querySelector('button, a') as HTMLElement) || antNext).click();
                        return true;
                      }
                      return false;
                    }).catch(() => false);
                    if (movedNext) {
                      await page.waitForTimeout(1400);
                    } else {
                      break;
                    }
                  }
                }
              }
            }
          } catch { /* fallback / ignore client statement timeout */ }
        }
        for (const cachedFile of cachedClientStatementFiles) {
          const cfFund = String(cachedFile.fund || '').toUpperCase();
          if (requestedFunds && cfFund && !requestedFunds.has(cfFund)) continue;
          periodFiles.push(cachedFile);
        }
      }

      // --- Strategy 3: REP ทุกสิทธิ (ValidationMainAction / RepAction) ---
      if (!skipRep && (fileType === 'ALL' || fileType === 'REP')) {
        const allInsuranceCodes = ['ucs', 'ofc', 'lgo', 'bkk', 'sss'];
        const insuranceCodes = requestedFunds
          ? allInsuranceCodes.filter((c) => requestedFunds.has(c.toUpperCase()))
          : allInsuranceCodes;
        const repSources = insuranceCodes.map((fund) => ({
          fund: fund.toUpperCase(),
          url: `https://eclaim.nhso.go.th/webComponent/validation/ValidationMainAction.do?maininscl=${fund}`,
        }));

        let foundRepInValidation = false;
        let filteredRepInValidation = false;
        for (const source of repSources) {
          if (scrapedGlobalRepUrls.has(source.url)) continue;
          try {
            await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
            await page.waitForTimeout(450);
            pageTitle = await page.title().catch(() => '');

            const isErrorPage = pageTitle.toLowerCase().includes('error') || await page.evaluate(() =>
              (document.body?.textContent || '').includes('has no explicit mapping for /error')
            ).catch(() => false);
            if (isErrorPage) {
              scrapedGlobalRepUrls.add(source.url);
              continue;
            }

            const hasFilter = await selectYearAndMonthOnPage(yearBE, yearCE, monthNum, monthTh);
            if (hasFilter) {
              repHasPeriodFilter = true;
              filteredRepInValidation = true;
            } else {
              // ValidationMainAction.do lists recent files across dates without period dropdown — scrape once!
              scrapedGlobalRepUrls.add(source.url);
            }

            const sourceFiles = await scrapeFilesAcrossPages(period);
            if (sourceFiles.length > 0) foundRepInValidation = true;
            periodFiles.push(...sourceFiles
              .filter((file) => {
                const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                return !isIncompleteEclaimRowStatus(cells);
              })
              .map((file) => {
              const fname = String(file.filename || '');
              const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
              return {
                ...file,
                period: inferPeriodFromFilenameOrCells(fname, cells, period),
                detectedType: 'REP',
                fund: inferFundFromFilenameOrRow(fname, cells, source.fund),
                sourcePage: file.sourcePage || source.url,
              };
            }));
            usedUrl = source.url;
          } catch { /* try next */ }
        }

        if (clientRepCutOff && !(foundRepInValidation && filteredRepInValidation)) {
          repMayBeIncomplete = true;
        }

        // Only try legacy RepAction.do if ValidationMainAction returned nothing
        if (!foundRepInValidation && scrapedGlobalRepUrls.size === 0) {
          const fallbackUrl = `https://eclaim.nhso.go.th/webComponent/rep/RepAction.do?method=list&period=${period}`;
          try {
            await page.goto(fallbackUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForTimeout(450);
            const sourceFiles = await scrapeFilesAcrossPages(period);
            periodFiles.push(...sourceFiles
              .filter((file) => {
                const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
                return !isIncompleteEclaimRowStatus(cells);
              })
              .map((file) => {
              const fname = String(file.filename || '');
              const cells = Array.isArray(file.cells) ? (file.cells as string[]) : [];
              return {
                ...file,
                period: inferPeriodFromFilenameOrCells(fname, cells, period),
                detectedType: 'REP',
                fund: inferFundFromFilenameOrRow(fname, cells, 'REP'),
                sourcePage: file.sourcePage || fallbackUrl,
              };
            }));
          } catch { /* ignore */ }
        }
      }

      // Filter by requestedFunds if provided
      const filteredPeriodFiles = requestedFunds
        ? periodFiles.filter((file) => {
            const f = String(file.fund || '').toUpperCase();
            return !f || requestedFunds.has(f) || Array.from(requestedFunds).some((rf) => f.includes(rf));
          })
        : periodFiles;

      allFiles.push(...filteredPeriodFiles);

      // Debug: snapshot of current page HTML
      const htmlSnippet = await page.evaluate(() => document.body?.innerHTML?.slice(0, 3000) || '').catch(() => '');
      debugLog.push({ period, url: usedUrl || 'none', title: pageTitle, rowCount: filteredPeriodFiles.length, htmlSnippet });

      // If 0 files were found and the page indicates unauthorized / SSO announcement, check if the whole session is unauthenticated
      if (
        filteredPeriodFiles.length === 0
        && (
          pageTitle.toLowerCase().includes('error page')
          || pageTitle.includes('ประกาศใช้งานระบบ SSO')
          || htmlSnippet.includes('คุณไม่มีสิทธิ์เข้าใช้งานหน้าจอดังกล่าว')
          || htmlSnippet.includes('LoginSSOAction')
        )
      ) {
        await page.goto('https://eclaim.nhso.go.th/webComponent/main/MainWebAction.do', {
          waitUntil: 'domcontentloaded',
          timeout: 15000,
        }).catch(() => undefined);
        const stillAuthenticated = await checkEclaimSessionReady(activeSession);
        if (!stillAuthenticated) {
          activeSession.ready = false;
          activeSession.phase = 'waiting_thaid';
          activeSession.message = 'กำลังเปิดหน้าสแกน QR Code แอป ThaID...';
          const opened = await tryOpenThaIdLogin(activeSession.page);
          activeSession.message = opened
            ? 'สแกน QR Code ด้านล่างด้วยแอป ThaID บนมือถือเพื่อยืนยันตัวตน'
            : 'กรุณาสแกน QR Code แอป ThaID ด้านล่างเพื่อเข้าสู่ระบบ';
          void monitorEclaimThaIdLogin(activeSession);
          return res.status(401).json({
            success: false,
            needRelogin: true,
            error: 'ยังไม่ได้ยืนยันตัวตนด้วยแอป ThaID (หรือเซสชันหมดอายุ) — ระบบได้เปิดหน้า QR Code ThaID ให้ด้านบนแล้ว กรุณาสแกน QR ก่อนกดค้นหาอีกครั้งครับ',
            debug: debugLog,
          });
        }
      }
    }
    });
    if (res.headersSent) return;

    const uniqueFiles = Array.from(new Map(allFiles.map((file) => {
      const fname = String(file.filename || '').trim();
      const dtype = String(file.detectedType || '').trim().toUpperCase();
      if (isConcreteEclaimFilename(fname)) {
        const canonicalStem = getFilenameStemAliases(fname)[0] || fname.toLowerCase();
        return [`${dtype}|${canonicalStem}`, file] as const;
      }
      const key = [file.period, dtype, file.fund, fname, file.downloadHref, file.downloadOnclick]
        .map((value) => String(value || '')).join('|');
      return [key, file] as const;
    })).values());

    // Cross-reference against repstm_import_batch to flag files already imported (scoped by data_type)
    const importedByTypedExactName = new Map<string, { id: number; created_at: string }>();
    const importedByTypedStem = new Map<string, { id: number; created_at: string; source_filename: string }>();
    const importedByExactName = new Map<string, { id: number; created_at: string }>();
    const importedByStem = new Map<string, { id: number; created_at: string; source_filename: string }>();
    try {
      await ensureRepstmTables();
      const repConn = await getRepstmConnection();
      try {
        const [batchRows] = await repConn.query(
          `SELECT id, data_type, source_filename, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_str
           FROM repstm_import_batch b
           WHERE NOT EXISTS (
             SELECT 1 FROM repstm_import_batch r2 WHERE r2.replaces_batch_id = b.id
           )
           ORDER BY id DESC`
        );
        for (const row of (batchRows as Array<{ id: number; data_type?: string; source_filename: string; created_str: string }>)) {
          const rawName = String(row.source_filename || '').trim();
          if (!rawName) continue;
          const lower = rawName.toLowerCase();
          const rowType = String(row.data_type || '').trim().toUpperCase();
          if (rowType) {
            const typedExactKey = buildTypedFilenameCacheKey(rowType, lower);
            if (!importedByTypedExactName.has(typedExactKey)) {
              importedByTypedExactName.set(typedExactKey, { id: row.id, created_at: row.created_str });
            }
          }
          if (!importedByExactName.has(lower)) {
            importedByExactName.set(lower, { id: row.id, created_at: row.created_str });
          }
          for (const alias of getFilenameStemAliases(rawName)) {
            if (rowType) {
              const typedStemKey = buildTypedFilenameCacheKey(rowType, alias);
              if (!importedByTypedStem.has(typedStemKey)) {
                importedByTypedStem.set(typedStemKey, { id: row.id, created_at: row.created_str, source_filename: rawName });
              }
            }
            if (!importedByStem.has(alias)) {
              importedByStem.set(alias, { id: row.id, created_at: row.created_str, source_filename: rawName });
            }
          }
        }
      } finally {
        repConn.release();
      }
    } catch (dbErr) {
      console.warn('Unable to cross-check repstm_import_batch during browser-search:', dbErr);
    }

    let newCount = 0;
    let existingCount = 0;
    const enrichedFiles = uniqueFiles.map((file) => {
      const fname = String(file.filename || '').trim();
      const lower = fname.toLowerCase();
      const fileTypeKey = String(file.detectedType || '').trim().toUpperCase();
      const aliases = getFilenameStemAliases(fname);
      const isEclaimNamed = /^eclaim_/i.test(fname);
      const match = fileTypeKey
        ? (
            importedByTypedExactName.get(buildTypedFilenameCacheKey(fileTypeKey, lower))
            || aliases
              .map((alias) => importedByTypedStem.get(buildTypedFilenameCacheKey(fileTypeKey, alias)))
              .find(Boolean)
            || (isEclaimNamed
              ? (
                  importedByExactName.get(lower)
                  || aliases.map((alias) => importedByStem.get(alias)).find(Boolean)
                )
              : undefined)
          )
        : (
            importedByExactName.get(lower)
            || aliases
              .map((alias) => importedByStem.get(alias))
              .find(Boolean)
          );
      if (match) {
        existingCount += 1;
      } else {
        newCount += 1;
      }
      return {
        ...file,
        alreadyImported: Boolean(match),
        importedBatchId: match?.id || null,
        importedAt: match?.created_at || null,
      };
    });

    const fundCounts = enrichedFiles.reduce<Record<string, number>>((acc, item) => {
      const f = String((item as Record<string, unknown>).fund || 'UNKNOWN').toUpperCase();
      acc[f] = (acc[f] || 0) + 1;
      return acc;
    }, {});
    console.log(
      `[eclaim-search] summary periods=${periods.join(',')} fileType=${fileType} total=${enrichedFiles.length} new=${newCount} existing=${existingCount} funds=${JSON.stringify(fundCounts)}`
    );

    return res.json({
      success: true,
      data: enrichedFiles,
      total: enrichedFiles.length,
      newCount,
      existingCount,
      repHasPeriodFilter,
      repMayBeIncomplete,
      debug: debugLog,
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: (error as Error).message, debug: debugLog });
  }
});

/** POST /api/nhso-eclaim/browser-download — download a file via the alive browser, save local archive, return base64 */
app.post('/api/nhso-eclaim/browser-download', async (req, res) => {
  if (getEclaimWorkerStatus().running) {
    return res.status(409).json({ success: false, workerBusy: true, error: ECLAIM_WORKER_BUSY_MESSAGE });
  }
  if (!eclaimBrowserSession?.ready || !eclaimBrowserSession.browser.isConnected() || eclaimBrowserSession.page.isClosed()) {
    return res.status(400).json({ success: false, error: 'Browser ยังไม่พร้อมหรือปิดไปแล้ว กรุณาเชื่อมต่อ e-Claim ใหม่' });
  }

  const {
    downloadHref,
    downloadOnclick,
    downloadLabel,
    downloadCandidates,
    cells,
    filename,
    sourcePage,
    period,
    detectedType,
    filterState,
    skipExisting = true,
    forceRedownload = false,
  } = req.body as {
    downloadHref?: string;
    downloadOnclick?: string;
    downloadLabel?: string;
    downloadCandidates?: Array<{ href?: string; onclick?: string; label?: string }>;
    cells?: string[];
    filename?: string;
    sourcePage?: string;
    period?: string;
    detectedType?: string;
    filterState?: {
      benefitValue?: string;
      benefitLabel?: string;
      patientTypeValue?: string;
      patientTypeLabel?: string;
    };
    skipExisting?: boolean;
    forceRedownload?: boolean;
  };

  const page = eclaimBrowserSession.page;
  const context = eclaimBrowserSession.context;
  const cfg = await getResolvedNhsoEclaimConfig().catch(() => getDefaultNhsoEclaimConfig());

  const isAllowedEclaimUrl = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === 'https:' && (parsed.hostname === 'nhso.go.th' || parsed.hostname.endsWith('.nhso.go.th'));
    } catch {
      return false;
    }
  };

  const filenameFromDisposition = (disposition: string) => {
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match?.[1]) {
      try { return decodeURIComponent(utf8Match[1].replace(/["']/g, '')); } catch { /* use normal filename */ }
    }
    return disposition.match(/filename\s*=\s*["']?([^;"']+)/i)?.[1]?.trim() || '';
  };

  const sanitizeFileBase = (rawName: string) => {
    const fallback = filename && !/^(?:download|ดาวน์โหลด|file)$/i.test(filename.trim())
      ? filename.trim()
      : `eclaim_${period || 'file'}`;
    const candidate = String(rawName || '').trim();
    const baseName = (!candidate || /^(?:download|ดาวน์โหลด|file)(?:\.[a-z0-9]+)?$/i.test(candidate) || /\.do$/i.test(candidate))
      ? fallback
      : (candidate.split(/[\\/]/).pop() || fallback);
    return Array.from(baseName)
      .map((character) => character.charCodeAt(0) < 32 ? '_' : character)
      .join('')
      .replace(/[<>:"|?*]/g, '_');
  };

  const replaceExt = (name: string, ext: string) => (
    /\.[a-z0-9]{1,6}$/i.test(name) ? name.replace(/\.[a-z0-9]{1,6}$/i, ext) : `${name}${ext}`
  );

  const findExistingImportedBatch = async (
    candidateName: string,
    candidateType?: string
  ): Promise<{ id: number; created_at: string; source_filename: string } | null> => {
    const trimmed = String(candidateName || '').trim();
    if (!trimmed || !isConcreteEclaimFilename(trimmed)) return null;
    const aliases = new Set<string>([trimmed.toLowerCase(), ...getFilenameStemAliases(trimmed)]);
    const typeKey = String(candidateType || '').trim().toUpperCase();
    const isEclaimNamed = /^eclaim_/i.test(trimmed);
    try {
      await ensureRepstmTables();
      const repConn = await getRepstmConnection();
      try {
        const stemHint = getFilenameStemAliases(trimmed)[0] || trimmed.toLowerCase();
        const likePattern = `%${stemHint.replace(/[%_]/g, '\\$&')}%`;
        const [rows] = await repConn.query(
          `SELECT id, data_type, source_filename, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_str
           FROM repstm_import_batch b
           WHERE NOT EXISTS (
             SELECT 1 FROM repstm_import_batch r2 WHERE r2.replaces_batch_id = b.id
           )
             AND LOWER(b.source_filename) LIKE ?
           ORDER BY b.id DESC
           LIMIT 25`,
          [likePattern]
        );
        for (const row of (rows as Array<{ id: number; data_type?: string; source_filename: string; created_str: string }>)) {
          const rowType = String(row.data_type || '').trim().toUpperCase();
          if (typeKey && !isEclaimNamed && rowType && rowType !== typeKey) continue;
          const rowName = String(row.source_filename || '').trim();
          const rowAliases = [rowName.toLowerCase(), ...getFilenameStemAliases(rowName)];
          if (rowAliases.some((a) => aliases.has(a))) {
            return { id: row.id, created_at: row.created_str, source_filename: rowName };
          }
        }
      } finally {
        repConn.release();
      }
    } catch {
      return null;
    }
    return null;
  };

  const resolveArchiveTargetDir = (actualFilename?: string) => {
    const subdir = String(cfg.archiveSubdir || 'downloads/nhso-repstm')
      .replace(/\.\./g, '')
      .replace(/^[\\/]+/, '');
    const safePeriod = String(period || 'general').replace(/[^a-zA-Z0-9_-]/g, '');
    const upperName = String(actualFilename || filename || '').trim().toUpperCase();
    const inferredFromName = /(?:^|[_\s.-])STM(?=[_\s.-]|$)|STATEMENT/.test(upperName)
      ? 'STM'
      : /(?:^|[_\s.-])INV(?=[_\s.-]|$)|INVOICE/.test(upperName)
        ? 'INV'
        : '';
    const safeType = (inferredFromName || String(detectedType || 'OTHER')).replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
    return path.resolve(process.cwd(), subdir, safePeriod || 'general', safeType || 'OTHER');
  };

  const prepareDownloadedPayload = (rawBuffer: Buffer, rawName: string, rawContentType: string): {
    kind: 'ok' | 'pdf' | 'invalid';
    buffer: Buffer;
    filename: string;
    contentType: string;
    reason?: string;
  } => {
    const safeName = sanitizeFileBase(rawName);
    const validation = validateDownloadedRepstmBuffer(rawBuffer, safeName, rawContentType);
    if (!validation.valid) {
      if (validation.kind === 'pdf') {
        return { kind: 'pdf', buffer: rawBuffer, filename: replaceExt(safeName, '.pdf'), contentType: 'application/pdf', reason: validation.reason };
      }
      return { kind: 'invalid', buffer: rawBuffer, filename: safeName, contentType: rawContentType || 'application/octet-stream', reason: validation.reason };
    }

    const oleExcel = rawBuffer.length >= 8
      && rawBuffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    if (oleExcel) {
      return { kind: 'ok', buffer: rawBuffer, filename: replaceExt(safeName, '.xls'), contentType: 'application/vnd.ms-excel' };
    }

    const zipFile = rawBuffer.length >= 4 && rawBuffer[0] === 0x50 && rawBuffer[1] === 0x4b;
    if (zipFile) {
      try {
        const archive = new AdmZip(rawBuffer);
        if (archive.getEntry('xl/workbook.xml')) {
          return {
            kind: 'ok',
            buffer: rawBuffer,
            filename: replaceExt(safeName, '.xlsx'),
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          };
        }
        const entries = archive.getEntries().filter((e) => !e.isDirectory);
        if (entries.length === 0) {
          return { kind: 'invalid', buffer: rawBuffer, filename: replaceExt(safeName, '.zip'), contentType: 'application/zip', reason: 'ไฟล์ ZIP ว่าง ไม่มีข้อมูลภายใน' };
        }
        if (entries.every((e) => /\.pdf$/i.test(e.entryName))) {
          return { kind: 'pdf', buffer: rawBuffer, filename: replaceExt(safeName, '.zip'), contentType: 'application/zip' };
        }
        const hasNativeArchiveFormat = entries.some((e) => /\.(bil|dbf|rep)$/i.test(e.entryName))
          || entries.some((e) => {
            if (!/\.xml$/i.test(e.entryName)) return false;
            const head = e.getData().subarray(0, 1024).toString('utf8');
            return /<(?:STMSTM|STMLIST)\b/i.test(head);
          });
        const excelEntry = entries.find((e) => /\.(xlsx|xls|csv)$/i.test(e.entryName) && !/summary|สรุป/i.test(e.entryName))
          || entries.find((e) => /\.(xlsx|xls|csv)$/i.test(e.entryName));
        if (!hasNativeArchiveFormat && excelEntry) {
          const extracted = excelEntry.getData();
          const entryBase = sanitizeFileBase(path.basename(excelEntry.entryName));
          const extMatch = excelEntry.entryName.match(/\.(xlsx|xls|csv)$/i);
          const ext = extMatch ? extMatch[0].toLowerCase() : '.xls';
          return {
            kind: 'ok',
            buffer: extracted,
            filename: /\.(xlsx|xls|csv)$/i.test(entryBase) ? entryBase : replaceExt(entryBase, ext),
            contentType: ext === '.xlsx'
              ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
              : ext === '.csv'
                ? 'text/csv'
                : 'application/vnd.ms-excel',
          };
        }
      } catch {
        return { kind: 'invalid', buffer: rawBuffer, filename: replaceExt(safeName, '.zip'), contentType: 'application/zip', reason: 'ไฟล์ ZIP เสียหาย ไม่สามารถแตกไฟล์ได้' };
      }
      return { kind: 'ok', buffer: rawBuffer, filename: replaceExt(safeName, '.zip'), contentType: 'application/zip' };
    }

    if (!/\.(xlsx?|csv|zip)$/i.test(safeName)) {
      return { kind: 'ok', buffer: rawBuffer, filename: replaceExt(safeName, '.xls'), contentType: rawContentType || 'application/vnd.ms-excel' };
    }
    return { kind: 'ok', buffer: rawBuffer, filename: safeName, contentType: rawContentType || 'application/octet-stream' };
  };

  const sendPrepared = async (prepared: { buffer: Buffer; filename: string; contentType: string }, reusedArchivePath?: string | null) => {
    if (skipExisting !== false) {
      const existingBatch = await findExistingImportedBatch(prepared.filename, detectedType);
      if (existingBatch) {
        return res.json({
          success: true,
          skipped: true,
          alreadyImported: true,
          importedBatchId: existingBatch.id,
          importedAt: existingBatch.created_at,
          filename: prepared.filename,
          message: `มีในระบบแล้ว (Batch #${existingBatch.id}${existingBatch.created_at ? ` · ${existingBatch.created_at}` : ''}) — ข้ามการนำเข้าซ้ำ`,
        });
      }
    }

    let savedArchivePath: string | null = reusedArchivePath || null;
    if (!savedArchivePath && cfg.saveLocalArchive !== false) {
      try {
        const targetDir = resolveArchiveTargetDir(prepared.filename);
        await fs.mkdir(targetDir, { recursive: true });
        const fullFilePath = path.join(targetDir, prepared.filename);
        await fs.writeFile(fullFilePath, prepared.buffer);
        savedArchivePath = fullFilePath;
      } catch (archiveErr) {
        console.warn('Unable to save local archive copy:', archiveErr);
      }
    }
    return res.json({
      success: true,
      base64: prepared.buffer.toString('base64'),
      filename: prepared.filename,
      contentType: prepared.contentType,
      savedArchivePath,
      reusedFromArchive: Boolean(reusedArchivePath),
    });
  };

  // Pre-download duplicate check against repstm_import_batch (avoids hitting NHSO for already-imported files)
  if (skipExisting !== false && filename && isConcreteEclaimFilename(filename)) {
    const preExisting = await findExistingImportedBatch(filename, detectedType);
    if (preExisting) {
      return res.json({
        success: true,
        skipped: true,
        alreadyImported: true,
        importedBatchId: preExisting.id,
        importedAt: preExisting.created_at,
        filename: sanitizeFileBase(filename),
        message: `มีในระบบแล้ว (Batch #${preExisting.id}${preExisting.created_at ? ` · ${preExisting.created_at}` : ''}) — ข้ามการดาวน์โหลดซ้ำ`,
      });
    }
  }

  // Reuse valid file already archived on server disk instead of re-downloading from NHSO
  if (!forceRedownload && filename && isConcreteEclaimFilename(filename)) {
    try {
      const targetDir = resolveArchiveTargetDir();
      const safeCandidate = sanitizeFileBase(filename);
      const candidateNames = Array.from(new Set([
        safeCandidate,
        replaceExt(safeCandidate, '.xls'),
        replaceExt(safeCandidate, '.xlsx'),
        replaceExt(safeCandidate, '.zip'),
      ]));
      for (const candidateName of candidateNames) {
        const archivedPath = path.join(targetDir, candidateName);
        const archivedBuf = await fs.readFile(archivedPath).catch(() => null);
        if (!archivedBuf) continue;
        const preparedArchive = prepareDownloadedPayload(archivedBuf, candidateName, 'application/octet-stream');
        if (preparedArchive.kind === 'ok') {
          return await sendPrepared(preparedArchive, archivedPath);
        }
      }
    } catch { /* fall through to live NHSO download */ }
  }

  // Build deduplicated list of candidate links for this row
  const candidates: Array<{ href: string; onclick: string; label: string }> = [];
  const seenCand = new Set<string>();
  const pushCand = (c?: { href?: string; onclick?: string; label?: string }) => {
    if (!c) return;
    const href = String(c.href || '').trim();
    const onclick = String(c.onclick || '').trim();
    const label = String(c.label || '').trim();
    if (!href && !onclick) return;
    const key = `${href}|${onclick}`;
    if (seenCand.has(key)) return;
    seenCand.add(key);
    candidates.push({ href, onclick, label });
  };
  pushCand({ href: downloadHref, onclick: downloadOnclick, label: downloadLabel });
  if (Array.isArray(downloadCandidates)) {
    downloadCandidates.forEach((c) => pushCand(c));
  }

  const rowHints = (Array.isArray(cells) ? cells : [])
    .map((c) => String(c || '').trim())
    .filter((c) => c.length >= 2 && !/^(?:download|ดาวน์โหลด|คลิก|click|\d{1,2})$/i.test(c));

  try {
    await withEclaimPageLock(async () => {
    // 1. Try direct HTTP request first for any candidate with a non-generic HTTP URL
    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i];
      const isDirectHttp = Boolean(cand.href)
        && /^https?:\/\//i.test(cand.href)
        && !/(?:#|javascript:\s*(?:void\(0\))?)$/i.test(cand.href)
        && isAllowedEclaimUrl(cand.href);
      if (!isDirectHttp) continue;

      const directResponse = await context.request.get(cand.href, {
        failOnStatusCode: false,
        timeout: 60000,
        headers: { Referer: sourcePage && isAllowedEclaimUrl(sourcePage) ? sourcePage : page.url() },
      }).catch(() => null);

      if (directResponse) {
        const contentType = String(directResponse.headers()['content-type'] || '').toLowerCase();
        const disposition = String(directResponse.headers()['content-disposition'] || '');
        const buffer = await withPromiseTimeout(
          directResponse.body(),
          45000,
          'หมดเวลารอข้อมูลไฟล์จาก สปสช.'
        ).catch(() => Buffer.alloc(0));
        const prefix = buffer.subarray(0, 250).toString('utf8').trim().toLowerCase();
        const looksLikeLoginOrError = contentType.includes('text/html')
          || contentType.includes('application/json')
          || prefix.startsWith('<!doctype html')
          || prefix.startsWith('<html');
        const downloadable = directResponse.ok() && buffer.length > 0
          && (!looksLikeLoginOrError || /attachment|filename=/i.test(disposition));

        await directResponse.dispose().catch(() => undefined);
        if (downloadable) {
          const responseName = filenameFromDisposition(disposition) || filename || 'eclaim-download';
          const prepared = prepareDownloadedPayload(buffer, responseName, contentType || 'application/octet-stream');
          if (prepared.kind === 'pdf' || prepared.kind === 'invalid') {
            // Skip PDF or invalid/incomplete HTML payload and try next candidate or DOM click
            continue;
          }
          return await sendPrepared(prepared);
        }
      }
    }

    // 2. onclick/form links depend on the sourcePage DOM & period/benefit/patientType filter state
    let targetUrl = sourcePage && isAllowedEclaimUrl(sourcePage) ? sourcePage.split('#')[0] : '';
    if (!targetUrl && candidates.some((c) => /getReportNCH/i.test(c.onclick))) {
      targetUrl = 'https://eclaim.nhso.go.th/webComponent/nch/StatementReportWebAction.do?dynamicMenuFunctionUnitId=995';
    }
    if (targetUrl && page.url().split('#')[0] !== targetUrl) {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(600);
    }

    const fnameStem = String(filename || '').replace(/\.(ecd|xlsx?|zip|csv)$/i, '');
    const checkHasTargetOnPage = async () => page.evaluate(({ hints, fname, fStem, onclicks }) => {
      const bodyText = document.body?.textContent || '';
      if (fname && !/^(?:download|ดาวน์โหลด|file)$/i.test(fname) && (bodyText.includes(fname) || (fStem.length >= 6 && bodyText.includes(fStem)))) return true;
      if (hints.length > 0 && hints.every((h) => bodyText.includes(h))) return true;
      if (onclicks.some((oc) => oc && Array.from(document.querySelectorAll('a')).some((a) => a.getAttribute('onclick') === oc))) {
        return true;
      }
      return false;
    }, {
      hints: rowHints.slice(0, 2),
      fname: String(filename || ''),
      fStem: fnameStem,
      onclicks: candidates.map((c) => c.onclick).filter(Boolean),
    }).catch(() => false);

    let hasTargetOnPage = await checkHasTargetOnPage();

    if (!hasTargetOnPage && (period && /^\d{6}$/.test(period) || filterState)) {
      const thaiMonthsList = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
      const pValid = period && /^\d{6}$/.test(period) ? period : '';
      const yCE = pValid ? parseInt(pValid.slice(0, 4), 10) : 0;
      const yBE = yCE ? yCE + 543 : 0;
      const mNum = pValid ? parseInt(pValid.slice(4, 6), 10) : 0;
      const mTh = mNum ? (thaiMonthsList[mNum - 1] || '') : '';
      const inferredPt = /_IP|IP20\d{4}/i.test(String(filename || ''))
        ? 'ผู้ป่วยใน'
        : /_OP|OP20\d{4}/i.test(String(filename || ''))
          ? 'ผู้ป่วยนอก'
          : '';
      const ptTargetVal = filterState?.patientTypeValue || '';
      const ptTargetLbl = filterState?.patientTypeLabel || inferredPt;
      const benTargetVal = filterState?.benefitValue || '';
      const benTargetLbl = filterState?.benefitLabel || '';

      const restoreFilterAndSubmit = async (applyMonth: boolean) => {
        const matchedFilter = await page.evaluate(({ yBEVal, yCEVal, mNumVal, mThVal, benVal, benLbl, ptVal, ptLbl, useMonth }) => {
          const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select'));
          let changed = false;
          let yearChanged = false;
          let monthChanged = false;
          const mPadded = mNumVal ? String(mNumVal).padStart(2, '0') : '';
          for (const sel of selects) {
            const options = Array.from(sel.options);
            const hasBen = options.some((o) => /ข้าราชการ|อปท|กทม|ประกันสังคม|บัตรทอง|CSMBS|OFC|LGO|BKK|SSS|UCS/i.test(o.textContent || ''));
            if (hasBen && (benVal || benLbl)) {
              const bOpt = options.find((o) => (benVal && o.value.trim() === benVal) || (benLbl && (o.textContent || '').trim().includes(benLbl)));
              if (bOpt) {
                sel.value = bOpt.value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                changed = true;
              }
              continue;
            }
            const hasPt = options.some((o) => /ผู้ป่วยนอก|ผู้ป่วยใน|\bOPD\b|\bIPD\b/i.test(o.textContent || ''));
            if (hasPt && (ptVal || ptLbl)) {
              const pOpt = options.find((o) => (ptVal && o.value.trim() === ptVal) || (ptLbl && (o.textContent || '').trim().includes(ptLbl)));
              if (pOpt) {
                sel.value = pOpt.value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                changed = true;
              }
              continue;
            }
            if (!yearChanged && yBEVal) {
              const yearOpt = options.find((o) => {
                const val = o.value.trim();
                const txt = (o.textContent || '').trim();
                return val === String(yBEVal) || txt === String(yBEVal) || val === String(yCEVal) || txt === String(yCEVal);
              });
              if (yearOpt) {
                sel.value = yearOpt.value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                yearChanged = true;
                changed = true;
                continue;
              }
            }
            if (!monthChanged && options.some((o) => (o.textContent || '').includes('มกราคม'))) {
              if (useMonth && mNumVal) {
                const monthOpt = options.find((o) => {
                  const val = o.value.trim();
                  const txt = (o.textContent || '').trim();
                  return txt === mThVal || (mThVal && txt.includes(mThVal)) || val === String(mNumVal) || val === mPadded;
                });
                if (monthOpt) {
                  sel.value = monthOpt.value;
                  sel.dispatchEvent(new Event('change', { bubbles: true }));
                  monthChanged = true;
                  changed = true;
                }
              } else if (options[0]) {
                sel.value = options[0].value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                monthChanged = true;
                changed = true;
              }
            }
          }
          return changed;
        }, {
          yBEVal: yBE,
          yCEVal: yCE,
          mNumVal: mNum,
          mThVal: mTh,
          benVal: benTargetVal,
          benLbl: benTargetLbl,
          ptVal: ptTargetVal,
          ptLbl: ptTargetLbl,
          useMonth: applyMonth,
        }).catch(() => false);

        if (matchedFilter) {
          await page.waitForTimeout(200);
          const submitBtn = await page.$(
            'input[type="submit"], button[type="submit"], input[type="button"][value*="ค้นหา"], input[type="button"][value*="แสดง"], button:text-matches("แสดง|ค้นหา|Search", "i")'
          ).catch(() => null);
          if (submitBtn) {
            await submitBtn.evaluate((el) => (el as HTMLElement).click()).catch(() => submitBtn.click().catch(() => {/* ignore */}));
            await page.waitForTimeout(900);
          }
          const expanded = await page.evaluate(() => {
            const els = Array.from(document.querySelectorAll<HTMLElement>('a, button, input[type="button"], input[type="submit"]'));
            const showAll = els.find((el) => /^(?:แสดงทั้งหมด|Show All)$/i.test((el.textContent || el.getAttribute('value') || '').trim()));
            if (showAll) {
              showAll.click();
              return true;
            }
            return false;
          }).catch(() => false);
          if (expanded) {
            await page.waitForTimeout(800);
          }
        }
      };

      await restoreFilterAndSubmit(true);
      hasTargetOnPage = await checkHasTargetOnPage();
      if (!hasTargetOnPage) {
        // Fallback when StatementReportWebAction splits Oct-Dec rows across fiscal/calendar year dropdowns
        await restoreFilterAndSubmit(false);
        hasTargetOnPage = await checkHasTargetOnPage();
      }
    }

    const isStatementReportPage = page.url().includes('StatementReportWebAction');
    const anchorInfos = await page.evaluate(() => {
      const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
      const allAnchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a'));
      return allAnchors.map((el, domIndex) => {
        const tr = el.closest('tr');
        const td = el.closest('td');
        const tds = tr ? Array.from(tr.querySelectorAll<HTMLTableCellElement>(':scope > td')) : [];
        const tdIdx = td ? tds.indexOf(td) : -1;
        const table = tr?.closest('table');
        const theadRows = table ? Array.from(table.querySelectorAll<HTMLTableRowElement>('thead tr')) : [];
        const headerRow = theadRows[theadRows.length - 1]
          || (table ? Array.from(table.querySelectorAll<HTMLTableRowElement>('tr')).find((r) => r.querySelectorAll('th').length > 0) : null);
        const headers = headerRow
          ? Array.from(headerRow.querySelectorAll<HTMLElement>('th, td')).map((h) => clean(h.textContent || ''))
          : [];
        const rowAnchors = tr ? Array.from(tr.querySelectorAll<HTMLAnchorElement>('a')) : [];
        return {
          domIndex,
          href: el.href || '',
          onclick: el.getAttribute('onclick') || '',
          text: clean(el.textContent || ''),
          title: el.getAttribute('title') || '',
          colHeader: tdIdx >= 0 ? (headers[tdIdx] || '') : '',
          rowText: clean(tr?.textContent || ''),
          linkIndex: rowAnchors.indexOf(el),
        };
      });
    }).catch(() => []);

    let sawPdfOnly = false;
    let sawJsError = false;
    const anchors = page.locator('a');
    for (let candIdx = 0; candIdx < Math.max(candidates.length, 1); candIdx += 1) {
      const cand = candidates[candIdx] || { href: downloadHref || '', onclick: downloadOnclick || '', label: downloadLabel || '' };
      const popupRef: { current: import('playwright').Page | null } = { current: null };
      const closePopupIfNeeded = async () => {
        const popup = popupRef.current;
        popupRef.current = null;
        if (popup && popup !== page && !popup.isClosed()) {
          await popup.close().catch(() => undefined);
        }
      };
      const downloadWaiters = context.pages().map((candidatePage) =>
        candidatePage.waitForEvent('download', { timeout: 35000 }).catch(() => null)
      );
      downloadWaiters.push(
        context.waitForEvent('page', { timeout: 35000 })
          .then((popup) => {
            popupRef.current = popup;
            attachEclaimDialogGuard(popup);
            return popup.waitForEvent('download', { timeout: 35000 });
          })
          .catch(() => null)
      );

      let bestAnchorIndex = -1;
      let bestAnchorScore = 0;
      for (const info of anchorInfos) {
        const linkEval = scoreEclaimDownloadLink({
          href: info.href,
          onclick: info.onclick,
          label: info.text,
          title: info.title,
          colHeader: info.colHeader,
          linkIndex: Math.max(0, info.linkIndex),
          isStatementReportPage,
        });
        if (linkEval.isPdf || linkEval.isEcd) continue;

        const sameHref = Boolean(cand.href) && info.href === cand.href;
        const sameOnclick = Boolean(cand.onclick) && info.onclick === cand.onclick;
        const isGenericText = /^(?:download|ดาวน์โหลด|คลิก|click)$/i.test(cand.label || '');
        const sameLabel = Boolean(cand.label) && !isGenericText && info.text.toLowerCase() === cand.label.toLowerCase();
        const sameFilename = Boolean(filename)
          && !/^(?:download|ดาวน์โหลด|file)$/i.test(String(filename))
          && (info.rowText.includes(String(filename)) || (fnameStem.length >= 6 && info.rowText.includes(fnameStem)));
        const matchedRowHints = rowHints.filter((h) => info.rowText.includes(h)).length;
        const genericHref = /(?:#|javascript:\s*(?:void\(0\))?)$/i.test(info.href);

        const score = (sameOnclick ? 200 : 0)
          + (sameHref && !genericHref ? 140 : 0)
          + (sameLabel ? 60 : 0)
          + (sameFilename ? 80 : 0)
          + (matchedRowHints * 45)
          + Math.max(0, Math.round(linkEval.score / 10));
        if (score > bestAnchorScore) {
          bestAnchorScore = score;
          bestAnchorIndex = info.domIndex;
        }
      }

      let clicked = false;
      if (bestAnchorIndex >= 0 && bestAnchorScore >= 40) {
        const bestAnchor = anchors.nth(bestAnchorIndex);
        try {
          await withPromiseTimeout(
            bestAnchor.evaluate((el) => {
              try { (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' }); } catch { /* ignore */ }
              (el as HTMLElement).click();
            }),
            15000,
            'หน้า e-Claim ไม่ตอบสนองคำสั่งคลิกดาวน์โหลด'
          );
        } catch {
          try {
            await withPromiseTimeout(
              bestAnchor.dispatchEvent('click'),
              10000,
              'หน้า e-Claim ไม่ตอบสนองคำสั่งคลิกดาวน์โหลด'
            );
          } catch {
            await bestAnchor.click({ force: true, timeout: 5000 }).catch(() => undefined);
          }
        }
        clicked = true;
      } else if (cand.onclick) {
        const fnMatch = cand.onclick.match(/^\s*([A-Za-z_$][\w$]*)\s*\(/);
        const fnAvailable = await withPromiseTimeout(
          page.evaluate((fnName) => (
            !fnName || typeof (window as unknown as Record<string, unknown>)[fnName] === 'function'
          ), fnMatch?.[1] || ''),
          10000,
          'ตรวจสอบฟังก์ชันดาวน์โหลดไม่สำเร็จ'
        ).catch(() => false);
        if (fnAvailable) {
          try {
            await withPromiseTimeout(
              page.evaluate((onclick) => { (new Function(onclick))(); }, cand.onclick),
              15000,
              'หน้า e-Claim ไม่ตอบสนองคำสั่ง onclick ดาวน์โหลด'
            );
            clicked = true;
          } catch (onclickErr) {
            if (/is not defined/i.test((onclickErr as Error)?.message || '')) {
              sawJsError = true;
            }
          }
        } else {
          sawJsError = true;
        }
      } else if (cand.href && isAllowedEclaimUrl(cand.href) && !/(?:#|javascript:)/i.test(cand.href)) {
        try {
          await page.goto(cand.href, { waitUntil: 'commit', timeout: 30000 }).catch((error) => {
            if (!String((error as Error).message || error).toLowerCase().includes('download is starting')) throw error;
          });
          clicked = true;
        } catch {
          clicked = false;
        }
      }

      if (!clicked) {
        await closePopupIfNeeded();
        continue;
      }

      let downloadPath: string | null = null;
      let suggestedName = filename || 'eclaim-download';
      try {
        const download = await Promise.race(downloadWaiters);
        if (!download) continue;
        suggestedName = download.suggestedFilename() || filename || 'eclaim-download';
        downloadPath = await withPromiseTimeout(
          download.path(),
          60000,
          `หมดเวลารอดาวน์โหลดไฟล์ ${suggestedName} จาก สปสช.`
        ).catch(async (dlErr) => {
          await download.cancel().catch(() => undefined);
          throw dlErr;
        });
      } finally {
        await closePopupIfNeeded();
      }
      if (!downloadPath) continue;
      const buffer = await fs.readFile(downloadPath);
      const prepared = prepareDownloadedPayload(buffer, suggestedName, 'application/octet-stream');
      if (prepared.kind === 'pdf') {
        sawPdfOnly = true;
        continue;
      }
      if (prepared.kind === 'invalid') {
        throw new Error(prepared.reason || 'ไฟล์ที่ดาวน์โหลดไม่สมบูรณ์ (ไม่ใช่ไฟล์ Excel/ZIP ที่ถูกต้อง)');
      }
      return await sendPrepared(prepared);
    }

    if (sawPdfOnly) {
      throw new Error('รายการนี้มีเฉพาะไฟล์สรุป PDF (ไม่มีไฟล์รายละเอียด Excel/ZIP สำหรับนำเข้า)');
    }
    if (sawJsError) {
      throw new Error('หน้า e-Claim ยังโหลดสคริปต์ดาวน์โหลดไม่สมบูรณ์ กรุณารอสักครู่หรือรีเฟรชเซสชันแล้วลองใหม่');
    }
    throw new Error('ไม่พบไฟล์ดาวน์โหลดสำหรับรายการนี้บนหน้า e-Claim');
    });
    if (res.headersSent) return;
  } catch (error) {
    console.error('eClaim browser download error:', {
      filename,
      downloadHref,
      sourcePage,
      error: (error as Error).message,
    });
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.post('/api/nhso-eclaim/auth', async (req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const username = String(req.body?.username || cfg.username || '');
    const password = String(req.body?.password || cfg.password || '');
    const authUrl = String(cfg.authUrl);
    const clientId = String(cfg.clientId || 'eclaim');

    if (!username || !password) {
      return res.status(400).json({ success: false, error: 'ยังไม่ได้ตั้งค่า username/password สำหรับ NHSO eclaim' });
    }

    // Keycloak Resource Owner Password Credentials grant
    // Pass URLSearchParams object directly so fetch sets Content-Type without ;charset=UTF-8
    const formBody = new URLSearchParams({
      grant_type: 'password',
      client_id: clientId,
      username,
      password,
    });

    const authRes = await fetchWithTimeout(authUrl, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: formBody, // URLSearchParams → auto Content-Type: application/x-www-form-urlencoded
    });
    const authJson = await authRes.json() as Record<string, unknown>;

    // Keycloak returns { access_token, token_type, ... } on success
    const token = String(authJson?.access_token || authJson?.token || authJson?.accessToken || '').trim();
    if (!token) {
      const errMsg = String(authJson?.error_description || authJson?.error || JSON.stringify(authJson)).slice(0, 300);
      return res.status(401).json({ success: false, error: `NHSO eclaim auth ไม่สำเร็จ: ${errMsg}` });
    }
    return res.json({ success: true, token, tokenType: authJson?.token_type || 'Bearer' });
  } catch (error) {
    console.error('NHSO eclaim auth error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

const extractEclaimFileArray = (json: unknown): unknown[] => {
  if (Array.isArray(json)) return json;
  const j = json as Record<string, unknown>;
  if (Array.isArray(j?.data)) return j.data as unknown[];
  if (Array.isArray(j?.files)) return j.files as unknown[];
  if (Array.isArray(j?.content)) return j.content as unknown[];
  if (Array.isArray(j?.result)) return j.result as unknown[];
  if (Array.isArray(j?.items)) return j.items as unknown[];
  if (Array.isArray(j?.list)) return j.list as unknown[];
  return [];
};

/** GET /api/nhso-eclaim/file-list?period=202512&fileType=REP */
app.get('/api/nhso-eclaim/file-list', async (req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const period = String(req.query.period || '').trim();
    const fileType = String(req.query.fileType || '').trim().toUpperCase();
    const token = String(req.query.token || '').trim();

    if (!token && !req.query.sessionCookie) return res.status(400).json({ success: false, error: 'กรุณาส่ง token หรือ sessionCookie ก่อน' });

    const sessionCookie = String(req.query.sessionCookie || '').trim();
    // repUrl: a discovered URL from browser-login that we know works with this session
    const repUrl = String(req.query.repUrl || '').trim();

    // Build auth headers — Bearer token (new system) or Cookie session (old system)
    const makeAuthHeaders = (extra: Record<string, string> = {}) => {
      if (token) return { Authorization: `Bearer ${token}`, Accept: 'application/json', ...extra };
      return {
        Cookie: sessionCookie,
        Accept: 'application/json, text/html, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        Referer: 'https://eclaim.nhso.go.th/webComponent/main/MainWebAction.do',
        ...extra,
      };
    };

    // URL candidates: repUrl from browser first, then custom URL, then known patterns
    const urlsToTry = [
      repUrl, // discovered from browser session — most likely to work
      String(cfg.fileListUrl),
      'https://eclaim.nhso.go.th/Client/ec2/backend/api/center/m-uploads/search',
      'https://eclaim.nhso.go.th/Client/backend/api/center/m-uploads/search',
      // Old Java system REP action URLs — method=list works; method=search often fails
      `https://eclaim.nhso.go.th/webComponent/rep/RepAction.do?method=list&period=${period}`,
      `https://eclaim.nhso.go.th/webComponent/rep/RepAction.do?method=search&period=${period}&type=${fileType}`,
      `https://eclaim.nhso.go.th/webComponent/rep/RepAction.do`,
    ].filter((u, i, arr) => u && arr.indexOf(u) === i);

    const debugLog: { url: string; status: number; body: unknown }[] = [];

    for (const baseUrl of urlsToTry) {
      const searchUrl = new URL(baseUrl);
      // Only add params if not already present in the URL
      if (period && !searchUrl.searchParams.has('period') && !searchUrl.searchParams.has('repPeriod')) {
        searchUrl.searchParams.set('period', period);
      }
      if (fileType && fileType !== 'ALL' && !searchUrl.searchParams.has('type') && !searchUrl.searchParams.has('fileType')) {
        searchUrl.searchParams.set('type', fileType);
      }

      try {
        const listRes = await fetchWithTimeout(searchUrl.toString(), {
          headers: makeAuthHeaders(),
        });
        const statusCode = listRes.status;
        const text = await listRes.text();
        let listJson: unknown;
        try { listJson = JSON.parse(text); } catch { listJson = text; }
        debugLog.push({ url: searchUrl.toString(), status: statusCode, body: listJson });

        if (listRes.ok) {
          const files = extractEclaimFileArray(listJson);
          if (files.length > 0) {
            return res.json({ success: true, data: files, raw: listJson, url: searchUrl.toString(), statusCode, debug: debugLog });
          }
        }
      } catch (fetchErr) {
        debugLog.push({ url: baseUrl, status: 0, body: String(fetchErr) });
      }
    }

    // All URLs returned empty — return last result with full debug info
    const last = debugLog[debugLog.length - 1];
    return res.json({ success: true, data: [], raw: last?.body ?? null, url: last?.url ?? '', statusCode: last?.status ?? 0, debug: debugLog });
  } catch (error) {
    console.error('NHSO eclaim file-list error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

/** POST /api/nhso-eclaim/download — proxy download, return base64 */
app.post('/api/nhso-eclaim/download', async (req, res) => {
  try {
    const cfg = await getResolvedNhsoEclaimConfig();
    const { token, sessionCookie, filename, period, hcode, downloadPayload, downloadUrl } = req.body as {
      token?: string; sessionCookie?: string; filename?: string; period?: string; hcode?: string;
      downloadPayload?: Record<string, unknown>; downloadUrl?: string;
    };

    if (!token && !sessionCookie) return res.status(400).json({ success: false, error: 'กรุณาส่ง token หรือ sessionCookie' });

    const targetUrl = downloadUrl || String(cfg.downloadUrl);
    const body = downloadPayload || { filename, period, hcode };

    const dlHeaders: Record<string, string> = token
      ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/octet-stream, application/json, */*' }
      : { Cookie: sessionCookie!, Accept: 'application/octet-stream, */*' };

    const dlRes = await fetchWithTimeout(targetUrl, {
      method: 'POST',
      headers: dlHeaders,
      body: token ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString(),
    });

    if (!dlRes.ok) {
      const errText = await dlRes.text();
      return res.status(dlRes.status).json({ success: false, error: `NHSO eclaim download ไม่สำเร็จ: ${errText.slice(0, 300)}` });
    }

    const contentType = dlRes.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await dlRes.arrayBuffer());
    return res.json({
      success: true,
      filename: filename || 'download.xlsx',
      contentType,
      base64: buffer.toString('base64'),
    });
  } catch (error) {
    console.error('NHSO eclaim download error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

app.use('/api', createHealthRouter(async () => {
  const { testConnection } = await import('./db.js');
  return testConnection();
}));

app.use('/api', claimTrackingRouter);
app.use('/api', collaborationRouter);
app.use('/api/reports/checkup', annualHealthCheckupRouter);
app.use('/api/annual-checkup', annualHealthCheckupRouter);

app.use('/api', apiNotFoundHandler);
app.use(apiErrorHandler);

const PORT = Number(process.env.PORT) || 3506;
const startServer = async () => {
const savedReceivableMappings = await getAppSetting(RECEIVABLE_MAPPING_SETTING_KEY).catch(() => {
  applyReceivableMappings([]);
  console.error('Cannot load site accounting mappings; settlement disabled until settings are restored');
  return null;
});
if (savedReceivableMappings !== null) {
  const validatedMappings = validateReceivableMappings(savedReceivableMappings);
  const upgraded = upgradeLegacySubAccountMappings(validatedMappings);
  if (upgraded.changed) {
    await setAppSetting(RECEIVABLE_MAPPING_SETTING_KEY, upgraded.rows).catch((err) => {
      console.warn('[ReceivableMapping] Failed to persist upgraded sub-account mappings:', err);
    });
    console.log('[ReceivableMapping] Auto-upgraded legacy 3-digit codes to 4th-level sub-accounts (.01/.02)');
  }
  applyReceivableMappings(upgraded.rows);
}

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ FDH Checker Server running on port ${PORT}`);
  console.log(`📡 Listening on all interfaces (0.0.0.0)`);
  console.log(`🌐 API Endpoint: http://localhost:${PORT}/api`);
  void startNhsoAutoCloseScheduler().catch((err) => {
    console.error('[NhsoAutoClose] Failed to start scheduler:', err);
  });
  void startUcWalkinBatchScheduler();
});

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received; stopping new requests`);
  stopNhsoAutoCloseScheduler();
  stopUcWalkinBatchScheduler();

  const forceExitTimer = setTimeout(() => {
    console.error('[shutdown] graceful shutdown timed out');
    process.exit(1);
  }, 30_000);
  forceExitTimer.unref();

  server.close(async (error) => {
    if (eclaimBrowserSession) {
      try { await eclaimBrowserSession.browser.close(); } catch { /* best effort */ }
      eclaimBrowserSession = null;
    }
    await closeDatabasePools();
    clearTimeout(forceExitTimer);
    if (error) {
      console.error('[shutdown] HTTP server close failed:', error);
      process.exit(1);
    }
    console.log('[shutdown] complete');
    process.exit(0);
  });
};

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

};
void startServer().catch(() => { console.error('Server startup failed: verify application settings'); process.exit(1); });
