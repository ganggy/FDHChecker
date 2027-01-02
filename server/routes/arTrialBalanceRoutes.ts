import { Router, type Request } from 'express';
import {
  addManualEntry,
  applyCapitationZeroOut,
  commitMultiSheetWorkbookImport,
  commitSubledgerAutoMatch,
  deleteManualEntry,
  getAccountSubledger,
  getArAgingReport,
  getCounterpartyStatementReport,
  getStandardWorkbookExport,
  getTrialBalanceMeta,
  getTrialBalancePeriodDetail,
  importOpeningSubledgerItems,
  listTrialBalancePeriods,
  lockTrialBalancePeriod,
  previewMultiSheetWorkbookImport,
  previewSubledgerAutoMatch,
  previewUnsettledHosxpHistory,
  recalculateTrialBalancePeriod,
  getPeriodClosingCheck,
  pullOpeningFromPreviousPeriod,
  reclassifySubledgerItems,
  saveOpeningBalances,
  unlockTrialBalancePeriod,
} from '../arTrialBalanceService.js';
import {
  commitMonthlyReceivablePosting,
  compareLockedMonthlyPeriodWithHosxp,
  getMonthlyPostingCandidates,
  getMonthlyPostingOverview,
  getUnifiedOfficial54Report,
  listAutoMatchBatches,
  resetTrialBalancePeriodData,
  voidAutoMatchBatch,
} from '../arUnifiedWorkflowService.js';

export const arTrialBalanceRouter = Router();

const getActor = (req: Request) =>
  (req as Request & { authUser?: { id: number; username: string; is_admin?: boolean } }).authUser?.username || '';

const isAdminActor = (req: Request) =>
  Boolean((req as Request & { authUser?: { is_admin?: boolean } }).authUser?.is_admin);

const parsePositiveId = (raw: unknown, label = 'รหัสงวด'): number => {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`${label}ไม่ถูกต้อง`);
  }
  return num;
};

arTrialBalanceRouter.get('/meta', async (_req, res) => {
  try {
    const data = await getTrialBalanceMeta();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดข้อมูลผังบัญชีงบทดลองได้',
    });
  }
});

arTrialBalanceRouter.get('/periods', async (_req, res) => {
  try {
    const data = await listTrialBalancePeriods();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายการงวดงบทดลองได้',
    });
  }
});

arTrialBalanceRouter.get('/periods/:periodYm', async (req, res) => {
  try {
    const actor = getActor(req) || 'system';
    const data = await getTrialBalancePeriodDetail(String(req.params.periodYm || ''), actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดข้อมูลงบทดลองลูกหนี้ได้',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/recalculate', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const data = await recalculateTrialBalancePeriod(id, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'คำนวณยอดงบทดลองอัตโนมัติไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/opening-balances', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const data = await saveOpeningBalances(id, items, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกยอดยกมาไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/opening-subledger', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const data = await importOpeningSubledgerItems(id, items, actor, 'OPENING_IMPORT');
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'นำเข้ารายตัวค้างรับเก่าไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/import-workbook/preview', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const sheets = Array.isArray(req.body?.sheets) ? req.body.sheets : [];
    const data = await previewMultiSheetWorkbookImport(id, {
      fileName: req.body?.fileName ? String(req.body.fileName) : undefined,
      sheets,
      sheetAccountOverrides:
        req.body?.sheetAccountOverrides && typeof req.body.sheetAccountOverrides === 'object'
          ? req.body.sheetAccountOverrides
          : undefined,
      includeNegativeBalances: Boolean(req.body?.includeNegativeBalances),
    });
    return res.json({
      success: true,
      data: {
        fileName: data.fileName,
        sheetSummaries: data.sheetSummaries,
        anomalies: data.anomalies,
        totals: data.totals,
      },
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจสอบไฟล์ทะเบียนลูกหนี้หลายชีตไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/import-workbook/commit', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const sheets = Array.isArray(req.body?.sheets) ? req.body.sheets : [];
    const data = await commitMultiSheetWorkbookImport(
      id,
      {
        fileName: req.body?.fileName ? String(req.body.fileName) : undefined,
        sheets,
        sheetAccountOverrides:
          req.body?.sheetAccountOverrides && typeof req.body.sheetAccountOverrides === 'object'
            ? req.body.sheetAccountOverrides
            : undefined,
        includeNegativeBalances: Boolean(req.body?.includeNegativeBalances),
        updateOpeningBalances: Boolean(req.body?.updateOpeningBalances),
      },
      actor
    );
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'นำเข้าทะเบียนลูกหนี้หลายชีตไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/hosxp-history/preview', async (req, res) => {
  try {
    parsePositiveId(req.params.id);
    const data = await previewUnsettledHosxpHistory({
      startDate: String(req.body?.startDate || ''),
      endDate: String(req.body?.endDate || ''),
      accountCode: req.body?.accountCode ? String(req.body.accountCode) : undefined,
      patientScope: req.body?.patientScope || 'ALL',
      limit: req.body?.limit ? Number(req.body.limit) : 500,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ดึง Visit ค้างรับย้อนหลังจาก HOSxP ไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/hosxp-history/import', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const data = await importOpeningSubledgerItems(id, items, actor, 'OPENING_HOSXP');
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'นำเข้า Visit ค้างรับจาก HOSxP ไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/capitation-clear', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const accountCodes = Array.isArray(req.body?.accountCodes) ? req.body.accountCodes : undefined;
    const data = await applyCapitationZeroOut(id, accountCodes, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตัดเหมาสิ้นเดือนไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/manual-entries', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const data = await addManualEntry(id, req.body || {}, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกรายการปรับปรุงไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.delete('/periods/:id/manual-entries/:entryId', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const entryId = parsePositiveId(req.params.entryId, 'รหัสรายการปรับปรุง');
    const data = await deleteManualEntry(id, entryId, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ลบรายการปรับปรุงไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.get('/periods/:id/subledger/:accountCode', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const accountCode = decodeURIComponent(String(req.params.accountCode || ''));
    const data = await getAccountSubledger(id, accountCode);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายตัวลูกหนี้คงเหลือได้',
    });
  }
});

// ตรวจความพร้อมก่อนปิดงวด (อ่านอย่างเดียว)
arTrialBalanceRouter.get('/periods/:id/closing-check', async (req, res) => {
  try {
    const data = await getPeriodClosingCheck(parsePositiveId(req.params.id));
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจความพร้อมก่อนปิดงวดไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/opening-from-previous', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const data = await pullOpeningFromPreviousPeriod(parsePositiveId(req.params.id), actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ดึงยอดยกมาจากเดือนก่อนไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/lock', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const data = await lockTrialBalancePeriod(id, actor, {
      confirmNextOpeningChange: req.body?.confirmNextOpeningChange === true,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ปิดงวดส่งบัญชีไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/unlock', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    const data = await unlockTrialBalancePeriod(id, reason, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ปลดล็อกงวดไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/auto-match/preview', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const data = await previewSubledgerAutoMatch(id, {
      accountCode: req.body?.accountCode ? String(req.body.accountCode) : undefined,
      sources: Array.isArray(req.body?.sources) ? req.body.sources : undefined,
      maxDateDiffDays: req.body?.maxDateDiffDays !== undefined ? Number(req.body.maxDateDiffDays) : undefined,
      limit: req.body?.limit ? Number(req.body.limit) : undefined,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ค้นหาคู่ตัดหนี้อัตโนมัติไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/auto-match/commit', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const data = await commitSubledgerAutoMatch(
      id,
      {
        items: Array.isArray(req.body?.items) ? req.body.items : [],
        closeUnderAsAdjustment: Boolean(req.body?.closeUnderAsAdjustment),
      },
      actor
    );
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ยืนยันตัดรับชำระอัตโนมัติไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/reclassify', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const data = await reclassifySubledgerItems(
      id,
      {
        subledgerIds: Array.isArray(req.body?.subledgerIds) ? req.body.subledgerIds : [],
        targetAccountCode: String(req.body?.targetAccountCode || ''),
        docNo: req.body?.docNo ? String(req.body.docNo) : undefined,
        reason: req.body?.reason ? String(req.body.reason) : undefined,
        entryDate: req.body?.entryDate ? String(req.body.entryDate) : undefined,
      },
      actor
    );
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'โอนย้ายสิทธิข้ามบัญชีไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.get('/periods/:id/aging', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const categoryRaw = String(req.query.category || 'ALL').toUpperCase();
    const category =
      categoryRaw === 'GOV' || categoryRaw === 'EXTERNAL' || categoryRaw === 'INTER_HOSPITAL'
        ? categoryRaw
        : 'ALL';
    const data = await getArAgingReport(id, {
      asOfDate: req.query.asOfDate ? String(req.query.asOfDate) : undefined,
      category,
      onlyDateAnomalies: String(req.query.onlyDateAnomalies || '') === '1',
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถคำนวณรายงานอายุลูกหนี้ได้',
    });
  }
});

arTrialBalanceRouter.get('/periods/:id/counterparty-statement', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const data = await getCounterpartyStatementReport(id, {
      accountCode: req.query.accountCode ? String(req.query.accountCode) : undefined,
      asOfDate: req.query.asOfDate ? String(req.query.asOfDate) : undefined,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายงานลูกหนี้ราย รพ.คู่กรณีได้',
    });
  }
});

arTrialBalanceRouter.get('/periods/:id/export-workbooks', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const catRaw = String(req.query.category || 'GOV').toUpperCase();
    const category =
      catRaw === 'EXTERNAL' || catRaw === 'INTER_HOSPITAL' ? catRaw : 'GOV';
    const data = await getStandardWorkbookExport(id, category);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถเตรียมไฟล์ส่งออกทะเบียนลูกหนี้ได้',
    });
  }
});

// ==========================================
// Unified Monthly Posting, Retroactive Diff, Auto-Match Void, Admin Reset & 54-Account Roll-up
// ==========================================

arTrialBalanceRouter.get('/monthly-posting/:periodYm/overview', async (req, res) => {
  try {
    const actor = getActor(req) || 'system';
    const scopeRaw = String(req.query.patientScope || 'ALL').toUpperCase();
    const scope = scopeRaw === 'OPD' || scopeRaw === 'IPD' ? scopeRaw : 'ALL';
    const data = await getMonthlyPostingOverview(String(req.params.periodYm || ''), scope, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถสรุปสิทธิที่มีข้อมูลประจำเดือนได้',
    });
  }
});

arTrialBalanceRouter.get('/monthly-posting/:periodYm/candidates', async (req, res) => {
  try {
    const scopeRaw = String(req.query.patientScope || 'ALL').toUpperCase();
    const scope = scopeRaw === 'OPD' || scopeRaw === 'IPD' ? scopeRaw : 'ALL';
    const stateRaw = String(req.query.stateFilter || 'ALL').toUpperCase();
    const stateFilter =
      stateRaw === 'NEW' || stateRaw === 'POSTED' || stateRaw === 'CHANGED' ? stateRaw : 'ALL';
    const data = await getMonthlyPostingCandidates(String(req.params.periodYm || ''), {
      patientScope: scope,
      pttype: req.query.pttype ? String(req.query.pttype) : undefined,
      stateFilter,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายการผู้ป่วยสำหรับตั้งลูกหนี้รายเดือนได้',
    });
  }
});

arTrialBalanceRouter.post('/monthly-posting/:periodYm/commit', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const modeRaw = String(req.body?.mode || 'ALL_RIGHTS').toUpperCase();
    const mode =
      modeRaw === 'SELECTED_RIGHT' || modeRaw === 'SELECTED_VISITS' || modeRaw === 'SYNC_UPDATES'
        ? modeRaw
        : 'ALL_RIGHTS';
    const scopeRaw = String(req.body?.patientScope || 'ALL').toUpperCase();
    const patientScope = scopeRaw === 'OPD' || scopeRaw === 'IPD' ? scopeRaw : 'ALL';
    const data = await commitMonthlyReceivablePosting(
      String(req.params.periodYm || ''),
      {
        mode,
        patientScope,
        pttype: req.body?.pttype ? String(req.body.pttype) : undefined,
        visitKeys: Array.isArray(req.body?.visitKeys) ? req.body.visitKeys : undefined,
      },
      actor
    );
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกตั้งลูกหนี้ประจำเดือนไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.get('/monthly-posting/:periodYm/retroactive-diff', async (req, res) => {
  try {
    const data = await compareLockedMonthlyPeriodWithHosxp(String(req.params.periodYm || ''));
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจเปรียบเทียบเคสแก้สิทธิย้อนหลังไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.get('/periods/:id/auto-match/batches', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const data = await listAutoMatchBatches(id);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'โหลดประวัติชุดตัดเร็ว Auto-Match ไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/auto-match/batches/:batchRef/void', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = parsePositiveId(req.params.id);
    const batchRef = decodeURIComponent(String(req.params.batchRef || ''));
    const reason = String(req.body?.reason || '').trim();
    const data = await voidAutoMatchBatch(id, batchRef, reason, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ยกเลิกชุดตัดเร็ว Auto-Match ไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.post('/periods/:id/admin-reset', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    if (!isAdminActor(req)) {
      return res.status(403).json({ success: false, error: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่ล้างข้อมูลงวดได้' });
    }
    const id = parsePositiveId(req.params.id);
    const scopeRaw = String(req.body?.scope || 'POSTING_AND_MANUAL').toUpperCase();
    const scope =
      scopeRaw === 'FULL_PERIOD_INCLUDING_OPENING' ? 'FULL_PERIOD_INCLUDING_OPENING' : 'POSTING_AND_MANUAL';
    const data = await resetTrialBalancePeriodData(
      id,
      {
        confirmPeriodYm: String(req.body?.confirmPeriodYm || ''),
        reason: String(req.body?.reason || ''),
        scope,
      },
      actor
    );
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ล้างข้อมูลรายงวดไม่สำเร็จ',
    });
  }
});

arTrialBalanceRouter.get('/periods/:periodYm/official-54-rollup', async (req, res) => {
  try {
    const compareHosxp = String(req.query.compareHosxp || '') === '1';
    const data = await getUnifiedOfficial54Report(String(req.params.periodYm || ''), { compareHosxp });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'โหลดรายงานผังบัญชีมาตรฐาน 54 บัญชีไม่สำเร็จ',
    });
  }
});
