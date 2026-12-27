import { bangkokDate } from '../../src/utils/dateUtils.js';
import { Router } from 'express';
import {
  applyVisitQuickFix,
  getDailyClaimMonitor,
  getVisitQuickFixContext,
  searchIcd10Suggestions,
} from '../dailyClaimMonitorService.js';
import { validateDateRange } from '../requestSafety.js';

export const dailyClaimMonitorRouter = Router();

// GET /api/daily-claim-monitor/overview
dailyClaimMonitorRouter.get('/overview', async (req, res) => {
  try {
    const today = bangkokDate();
    const startDate = String(req.query.startDate || req.query.date || today).trim();
    const endDate = String(req.query.endDate || req.query.date || startDate).trim();

    const dateVal = validateDateRange(startDate, endDate, 90);
    if (!dateVal.ok) {
      return res.status(400).json({ success: false, error: dateVal.error });
    }

    const report = await getDailyClaimMonitor({
      startDate,
      endDate,
      fund: req.query.fund ? String(req.query.fund) : 'ALL',
      patientType: req.query.patientType ? String(req.query.patientType) : 'ALL',
    });

    return res.json({ success: true, data: report });
  } catch (error) {
    console.error('Error in daily claim monitor:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการดึงข้อมูลมอนิเตอร์งานเคลม',
    });
  }
});

// GET /api/daily-claim-monitor/visit-fix-context
dailyClaimMonitorRouter.get('/visit-fix-context', async (req, res) => {
  try {
    const vn = String(req.query.vn || '').trim();
    const an = String(req.query.an || '').trim();
    const patientType = String(req.query.patientType || 'OPD').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';

    const data = await getVisitQuickFixContext({ vn, an, patientType });
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Error loading visit quick-fix context:', error);
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายละเอียดแก้ไขของ Visit ได้',
    });
  }
});

// GET /api/daily-claim-monitor/search-icd10
dailyClaimMonitorRouter.get('/search-icd10', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Number(req.query.limit || 12);
    const data = await searchIcd10Suggestions(q, limit);
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Error searching ICD-10 suggestions:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถค้นหารหัสโรค ICD-10 ได้',
    });
  }
});

// POST /api/daily-claim-monitor/quick-fix
dailyClaimMonitorRouter.post('/quick-fix', async (req, res) => {
  try {
    const body = req.body || {};
    const actorName = String(
      (req as any).authUser?.display_name || (req as any).authUser?.username || 'admin'
    ).trim();

    const data = await applyVisitQuickFix({
      vn: String(body.vn || ''),
      an: String(body.an || ''),
      hn: String(body.hn || ''),
      patientType: String(body.patientType || 'OPD').toUpperCase() === 'IPD' ? 'IPD' : 'OPD',
      runAutoFix: Boolean(body.runAutoFix),
      cid: body.cid !== undefined ? String(body.cid) : undefined,
      primaryDiag: body.primaryDiag !== undefined ? String(body.primaryDiag) : undefined,
      authCode: body.authCode !== undefined ? String(body.authCode) : undefined,
      closeCode: body.closeCode !== undefined ? String(body.closeCode) : undefined,
      drugDids: Array.isArray(body.drugDids) ? body.drugDids : undefined,
      actorName,
    });

    return res.json({ success: true, data });
  } catch (error) {
    console.error('Error applying visit quick-fix:', error);
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกการแก้ไขข้อมูลไม่สำเร็จ',
    });
  }
});
