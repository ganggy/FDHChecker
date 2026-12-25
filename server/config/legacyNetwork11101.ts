import type { HospitalNetwork, TbReportSettings } from '../hospitalNetwork.js';

/**
 * ค่าเดิมของโรงพยาบาลแรกที่ใช้ระบบ ใช้เฉพาะเมื่อรหัสโรงพยาบาลเป็น 11101 และยังไม่เคยบันทึกเครือข่ายในหน้าตั้งค่า
 * ลบไฟล์นี้ได้หลังบันทึกในหน้าตั้งค่าแล้ว ห้ามใส่รหัสผ่านหรือที่อยู่เซิร์ฟเวอร์
 */
const ppfs = (triferdine_qty: number, triferdine_paid: number, folic_qty: number, folic_paid: number, note = '') =>
  ({ triferdine_qty, triferdine_paid, folic_qty, folic_paid, note });

export const LEGACY_NETWORK_11101: HospitalNetwork = {
  ppfs_url_template: 'https://khonkaen2.nhso.go.th/mis/ppfs2569/hcode.php?hcode={hcode}&metric=SUM_PAID',
  main_ppfs: ppfs(133, 17955, 376, 30080),
  units: [
    { code: '05570', name: 'รพ.สต.บ้านโพนค้อ', ppfs: ppfs(4, 540, 0, 0, 'รอบปี 2568 ได้รับชดเชย Folic 9,360 บาท (117 ครั้ง), Triferdine 405 บาท (3 ครั้ง)') },
    { code: '05572', name: 'รพ.สต.บ้านโคกนาดี', ppfs: ppfs(36, 4860, 2934, 195920) },
    { code: '05573', name: 'รพ.สต.บ้านโพนทองวัฒนา', ppfs: ppfs(140, 12960, 267, 21360) },
    { code: '05571', name: 'รพ.สต.บ้านม่วงไข่น้อย', ppfs: ppfs(58, 7290, 390, 27040) },
    { code: '05569', name: 'รพ.สต.บ้านห้วยหีบรุ่งอรุณ', ppfs: ppfs(4, 540, 576, 45760) },
  ],
};

export const LEGACY_TB_REPORT_11101: TbReportSettings = {
  drugIcodes: [
    '1000129', '1000157', '1000258', '1000264', '1000265', '1430104', '1460340',
    '1460539', '1510011', '1530014', '1530021', '1540007', '1680002',
  ],
  afbItemCodes: [617, 619, 621, 641],
  clinic: '009',
};
