import { Router } from 'express';
import {
  getClaimChannelDrilldown,
  getClaimChannelHubOverview,
  getClaimDenyCDrilldown,
  getClaimMonthlyComparison,
  type MonthlyPreset,
} from '../claimChannelHubService.js';

export const claimChannelHubRouter = Router();

claimChannelHubRouter.get('/overview', async (req, res) => {
  try {
    const mode = req.query.mode === 'range' ? 'range' : 'fiscal';
    const fiscalYear = req.query.fiscalYear ? Number(req.query.fiscalYear) : undefined;
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : undefined;
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : undefined;
    const data = await getClaimChannelHubOverview({ mode, fiscalYear, startDate, endDate });
    res.json({ success: true, data });
  } catch (error) {
    console.error('ClaimChannelHub overview error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

claimChannelHubRouter.get('/drilldown', async (req, res) => {
  try {
    const channelKey = String(req.query.channelKey || '').trim();
    if (!channelKey) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ channelKey' });
    }
    const isOtherFund = req.query.isOtherFund === '1' || req.query.isOtherFund === 'true';
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || startDate).trim();
    const limit = req.query.limit ? Number(req.query.limit) : 500;
    const data = await getClaimChannelDrilldown({
      channelKey,
      isOtherFund,
      startDate,
      endDate,
      limit,
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('ClaimChannelHub drilldown error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

claimChannelHubRouter.get('/monthly', async (req, res) => {
  try {
    const fiscalYear = req.query.fiscalYear ? Number(req.query.fiscalYear) : undefined;
    const preset = (req.query.preset ? String(req.query.preset).trim() : 'last3') as MonthlyPreset;
    const data = await getClaimMonthlyComparison({ fiscalYear, preset });
    res.json({ success: true, data });
  } catch (error) {
    console.error('ClaimChannelHub monthly error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});

claimChannelHubRouter.get('/deny-c', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    if (!startDate) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ startDate' });
    }
    const endDate = String(req.query.endDate || startDate).trim();
    const limit = req.query.limit ? Number(req.query.limit) : 500;
    const data = await getClaimDenyCDrilldown({ startDate, endDate, limit });
    res.json({ success: true, data });
  } catch (error) {
    console.error('ClaimChannelHub deny-c error:', error);
    res.status(500).json({ success: false, error: (error as Error).message });
  }
});
