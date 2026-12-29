import { Router, type Request, type RequestHandler } from 'express';
import {
  getPcuHerbalReconciliation,
  getPcuHerbalDrillDown,
  getPcuHerbalDiagAudit,
  HERBAL_MASTER_46,
  IRON_FOLIC_MASTER,
  ALL_DRUG_MASTER,
  getActivePcuConfigs,
  savePcuConfigs,
  publicPcuConfig,
  keepExistingPassword,
  testSinglePcuConnection,
  type PcuConfig,
} from '../pcuHerbalService.js';
import { getHospitalProfile } from '../hospitalNetwork.js';

export const pcuHerbalRouter = Router();

const isAdminActor = (req: Request) => {
  const actor = (req as Request & { authUser?: { is_admin?: boolean | number; group_is_admin?: boolean | number } }).authUser;
  return Boolean(actor?.is_admin || actor?.group_is_admin);
};

const requirePcuAdmin: RequestHandler = (req, res, next) => {
  if (isAdminActor(req)) return next();
  return res.status(403).json({ success: false, error: 'ต้องเป็นผู้ดูแลระบบ' });
};

// GET /api/pcu-herbal/master-items - รายการยาเวชภัณฑ์สมุนไพร 46 รายการ และ Triferdine/Folic
pcuHerbalRouter.get('/master-items', async (req, res) => {
  const category = req.query.category as string | undefined;
  const [{ hospital }, pcus] = await Promise.all([getHospitalProfile(), getActivePcuConfigs()]);
  const data = category === 'herbal'
    ? HERBAL_MASTER_46
    : category === 'iron_folic'
      ? IRON_FOLIC_MASTER
      : ALL_DRUG_MASTER;

  return res.json({
    success: true,
    data,
    pcus: [
      { code: hospital.code, name: `${hospital.name} (รพ.แม่ข่าย)`, host: 'HOSxP Main DB' },
      ...pcus.map(p => ({ code: p.code, name: p.name, host: p.host })),
    ],
  });
});

// GET /api/pcu-herbal/config - ดูค่าคอนฟิกการเชื่อมต่อ รพ.สต.
pcuHerbalRouter.get('/config', requirePcuAdmin, async (_req, res) => {
  try {
    const configs = await getActivePcuConfigs();
    return res.json({
      success: true,
      data: configs.map(publicPcuConfig),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงการตั้งค่าได้',
    });
  }
});

// POST /api/pcu-herbal/config - บันทึกค่าคอนฟิกการเชื่อมต่อ รพ.สต.
pcuHerbalRouter.post('/config', requirePcuAdmin, async (req, res) => {
  try {
    const { configs } = req.body as { configs: PcuConfig[] };
    if (!Array.isArray(configs) || configs.length === 0) {
      return res.status(400).json({ success: false, error: 'ข้อมูลการตั้งค่าไม่ถูกต้อง' });
    }
    await savePcuConfigs(configs);
    return res.json({ success: true, message: 'บันทึกการตั้งค่าการเชื่อมต่อ รพ.สต. สำเร็จ' });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถบันทึกการตั้งค่าได้',
    });
  }
});

// POST /api/pcu-herbal/test-single - ทดสอบการเชื่อมต่อ รพ.สต. แห่งเดียว
pcuHerbalRouter.post('/test-single', requirePcuAdmin, async (req, res) => {
  try {
    const config = req.body as PcuConfig;
    if (!config || !config.host) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุข้อมูลการเชื่อมต่อ' });
    }
    const result = await testSinglePcuConnection(keepExistingPassword(config, await getActivePcuConfigs()));
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ทดสอบการเชื่อมต่อล้มเหลว',
    });
  }
});

// POST /api/pcu-herbal/test-connections - ทดสอบสถานะการเชื่อมต่อทั้งหมด
pcuHerbalRouter.post('/test-connections', async (req, res) => {
  try {
    const active = await getActivePcuConfigs();
    // ทดสอบปลายทางที่ส่งมาเองได้เฉพาะผู้ดูแลระบบ ผู้ใช้อื่นทดสอบค่าที่บันทึกไว้เท่านั้น
    const mayUseCustomTarget = isAdminActor(req);
    const targetConfigs: PcuConfig[] = (mayUseCustomTarget && req.body?.configs && Array.isArray(req.body.configs) && req.body.configs.length > 0)
      ? (req.body.configs as PcuConfig[]).map((item) => keepExistingPassword(item, active))
      : active;

    const connectionStatuses = await Promise.all(
      targetConfigs.map(pcu => testSinglePcuConnection(pcu))
    );

    return res.json({ success: true, data: connectionStatuses });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถทดสอบการเชื่อมต่อได้',
    });
  }
});

// GET /api/pcu-herbal/summary - สรุปการจ่ายยา เปรียบเทียบ H-Sub และส่วนแบ่งกำไร
pcuHerbalRouter.get('/summary', async (req, res) => {
  try {
    const hcode = req.query.hcode ? String(req.query.hcode).trim() : undefined;
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : '2025-10-01';
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : '2026-10-31';
    const category = (req.query.category as ('all' | 'herbal' | 'iron_folic')) || 'all';

    const result = await getPcuHerbalReconciliation({ hcode, startDate, endDate, category });
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('[PcuHerbalRoutes] Error fetching summary:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูลสรุปจ่ายยาสมุนไพรได้',
    });
  }
});

// GET /api/pcu-herbal/drill-down - รายละเอียดรายการจ่ายยาและผู้ป่วย
pcuHerbalRouter.get('/drill-down', async (req, res) => {
  try {
    const hcode = req.query.hcode ? String(req.query.hcode).trim() : (await getHospitalProfile()).hospital.code;
    const herbalId = req.query.herbalId ? Number(req.query.herbalId) : undefined;
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : '2025-10-01';
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : '2026-10-31';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const category = (req.query.category as ('all' | 'herbal' | 'iron_folic')) || 'all';

    const result = await getPcuHerbalDrillDown({
      hcode,
      herbalId,
      category,
      startDate,
      endDate,
      search,
      page,
      limit,
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('[PcuHerbalRoutes] Error fetching drill-down:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูลรายละเอียดจ่ายยาได้',
    });
  }
});

// GET /api/pcu-herbal/diag-audit - ตรวจสอบความถูกต้องของการวินิจฉัย (ICD-10) กับยาที่จ่าย
pcuHerbalRouter.get('/diag-audit', async (req, res) => {
  try {
    const hcode = req.query.hcode ? String(req.query.hcode).trim() : undefined;
    const status = (req.query.status as ('all' | 'mismatch' | 'missing' | 'valid')) || 'all';
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : '2025-10-01';
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : '2026-10-31';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 50;

    const result = await getPcuHerbalDiagAudit({
      hcode,
      statusFilter: status,
      startDate,
      endDate,
      search,
      page,
      limit,
    });
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('[PcuHerbalRoutes] Error fetching diag audit:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถตรวจสอบการวินิจฉัยโรคได้',
    });
  }
});

