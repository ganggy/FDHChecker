import { Router, type Request } from 'express';
import {
  cancelAdjustmentMemo,
  cancelPostingPeriod,
  comparePostingPeriodWithHosxp,
  createAdjustmentMemo,
  createPostingPeriodSnapshot,
  getAdjustmentMemoDetail,
  getAdjustmentMeta,
  listAdjustmentMemos,
  listPostingPeriods,
  lookupHosxpVisitsForAdjustment,
} from '../receivableAdjustmentService.js';

export const receivableAdjustmentRouter = Router();

const getActor = (req: Request) =>
  (req as Request & { authUser?: { id: number; username: string } }).authUser?.username || '';

receivableAdjustmentRouter.get('/meta', async (_req, res) => {
  try {
    const data = await getAdjustmentMeta();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดข้อมูลตั้งค่าได้',
    });
  }
});

receivableAdjustmentRouter.get('/periods', async (req, res) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const data = await listPostingPeriods(limit);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายการงวดตั้งลูกหนี้ได้',
    });
  }
});

receivableAdjustmentRouter.post('/periods', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const data = await createPostingPeriodSnapshot(req.body || {}, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ปิดงวดบันทึก Snapshot ลูกหนี้ไม่สำเร็จ',
    });
  }
});

receivableAdjustmentRouter.delete('/periods/:id', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'รหัสงวดไม่ถูกต้อง' });
    }
    await cancelPostingPeriod(id);
    return res.json({ success: true });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ยกเลิกงวดไม่สำเร็จ',
    });
  }
});

receivableAdjustmentRouter.get('/periods/:id/diff', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'รหัสงวดไม่ถูกต้อง' });
    }
    const data = await comparePostingPeriodWithHosxp(id);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ตรวจจับรายการเปลี่ยนแปลงไม่สำเร็จ',
    });
  }
});

receivableAdjustmentRouter.post('/lookup-visit', async (req, res) => {
  try {
    const keyword = String(req.body?.keyword || '').trim();
    const data = await lookupHosxpVisitsForAdjustment(keyword);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ค้นหาข้อมูล Visit ใน HOSxP ไม่สำเร็จ',
    });
  }
});

receivableAdjustmentRouter.get('/memos', async (req, res) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const data = await listAdjustmentMemos(limit);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดทะเบียนหนังสือได้',
    });
  }
});

receivableAdjustmentRouter.get('/memos/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'รหัสหนังสือไม่ถูกต้อง' });
    }
    const data = await getAdjustmentMemoDetail(id);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(404).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่พบหนังสือที่ระบุ',
    });
  }
});

receivableAdjustmentRouter.post('/memos', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const data = await createAdjustmentMemo(req.body || {}, actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกหนังสือขอเปลี่ยนแปลงลูกหนี้ไม่สำเร็จ',
    });
  }
});

receivableAdjustmentRouter.post('/memos/:id/cancel', async (req, res) => {
  try {
    const actor = getActor(req);
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'รหัสหนังสือไม่ถูกต้อง' });
    }
    const data = await cancelAdjustmentMemo(id, String(req.body?.reason || ''), actor);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ยกเลิกหนังสือไม่สำเร็จ',
    });
  }
});
