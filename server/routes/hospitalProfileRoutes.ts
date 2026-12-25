import { Router } from 'express';
import { getHospitalProfile, saveHospitalNetwork } from '../hospitalNetwork.js';

/** ชื่อโรงพยาบาลสำหรับหน้าเข้าสู่ระบบ ไม่ส่งข้อมูลอื่นเพราะยังไม่ได้ยืนยันตัวตน */
export const publicSiteRouter = Router();
publicSiteRouter.get('/', async (_req, res) => {
  try {
    const { hospital } = await getHospitalProfile();
    return res.json({ success: true, data: { name: hospital.name } });
  } catch {
    return res.json({ success: true, data: { name: '' } });
  }
});

/** อยู่ใต้ /api/config: อ่านได้เมื่อเข้าสู่ระบบ แก้ไขได้เฉพาะผู้ดูแลระบบ */
export const hospitalProfileRouter = Router();
hospitalProfileRouter.get('/', async (_req, res) => {
  try {
    return res.json({ success: true, data: await getHospitalProfile() });
  } catch (error) {
    console.error('Error reading hospital profile:', error);
    return res.status(500).json({ success: false, error: 'ไม่สามารถอ่านข้อมูลหน่วยบริการได้' });
  }
});
hospitalProfileRouter.put('/network', async (req, res) => {
  try {
    return res.json({ success: true, data: await saveHospitalNetwork(req.body), message: 'บันทึกเครือข่ายหน่วยบริการแล้ว' });
  } catch (error) {
    return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'บันทึกไม่สำเร็จ' });
  }
});
