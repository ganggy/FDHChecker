export type ReceivableRightMapping = {
  hosxp_code: string;
  hosxp_name: string;
  hipdata_code: string;
  finance_code: string;
  finance_name: string;
  debtor_opd: string;
  debtor_ipd: string;
  revenue_opd: string;
  revenue_ipd: string;
  payment_type_code: string;
  payment_type_name: string;
  grouper: string;
  rounding: string;
};

// Mapping from C:/TEMP/1.1.3.สรุป MAPPING สิทธฺิการรักษา.XLS.
// Keep this server-side so production Linux does not depend on a Windows XLS path.
export const RECEIVABLE_RIGHT_MAPPINGS: ReceivableRightMapping[] = [
  {"hosxp_code":"09","hosxp_name":"PP_OFC","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"10","hosxp_name":"ชำระเงินครบ","hipdata_code":"A1","finance_code":"27","finance_name":"ชำระเงิน","debtor_opd":"1102050102.106","debtor_ipd":"1102050102.107","revenue_opd":"4301020104.106","revenue_ipd":"4301020104.107","payment_type_code":"03","payment_type_name":"ชำระเองเบิกไม่ได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"11","hosxp_name":"PP_เบิกได้","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"12","hosxp_name":"Palitive care","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"13","hosxp_name":"PP_อปท.","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"14","hosxp_name":"PP_ประกันสังคมในเครือข่าย","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"15","hosxp_name":"PP_ประกันสังคมนอกเครือข่าย","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"16","hosxp_name":"PP_UC_นอกเขต","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"17","hosxp_name":"[ANC] บัตรประกันสังคม รพ.สกลนคร","hipdata_code":"SSS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"01","payment_type_name":"ชำระเองเบิกได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"18","hosxp_name":"[ANC] บัตรประกันสังคม นอกเครือข่าย","hipdata_code":"SSS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"01","payment_type_name":"ชำระเองเบิกได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"19","hosxp_name":"PP_เบิกไม่ได้","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"20","hosxp_name":"ใช้สิทธิเบิกหน่วยงานต้นสังกัด","hipdata_code":"A2","finance_code":"16","finance_name":"เบิกต้นสังกัด","debtor_opd":"1102050102.108","debtor_ipd":"1102050102.109","revenue_opd":"4301020104.104","revenue_ipd":"4301020104.105","payment_type_code":"01","payment_type_name":"ชำระเองเบิกได้","grouper":"6305","rounding":"N"},
  {"hosxp_code":"21","hosxp_name":"สิทธิกองทุนบุคลากรองค์การปกครองส่วนท้องถิ่น (อปท.)","hipdata_code":"LGO","finance_code":"18","finance_name":"เบิกจ่ายตรง อปท.","debtor_opd":"1102050102.801","debtor_ipd":"1102050102.802","revenue_opd":"4301020104.801","revenue_ipd":"4301020104.802","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"22","hosxp_name":"สิทธิกองทุนบุคลากรองค์การปกครองส่วนท้องถิ่น (พัทยา)","hipdata_code":"PTY","finance_code":"20","finance_name":"เบิกจ่ายตรง อปท.รูปแบบพิเศษ (พัทยา)","debtor_opd":"1102050102.803","debtor_ipd":"1102050102.804","revenue_opd":"4301020104.805","revenue_ipd":"4301020104.806","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"23","hosxp_name":"ต่างด้าวไม่ขึ้นทะเบียน","hipdata_code":"NRD","finance_code":"21","finance_name":"แรงงานต่างด้าว","debtor_opd":"1102050101.501","debtor_ipd":"1102050101.502","revenue_opd":"4301020106.503","revenue_ipd":"4301020106.504","payment_type_code":"03","payment_type_name":"ชำระเองเบิกไม่ได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"24","hosxp_name":"สิทธิเบิกจ่ายตรง (กทม.)","hipdata_code":"BKK","finance_code":"19","finance_name":"เบิกจ่ายตรง อปท.รูปแบบพิเศษ (กทม)","debtor_opd":"1102050102.803","debtor_ipd":"1102050102.804","revenue_opd":"4301020104.805","revenue_ipd":"4301020104.806","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"25","hosxp_name":"ค่าตรวจสุขภาพหน่วยงานภาครัฐ","hipdata_code":"OFC","finance_code":"29","finance_name":"ตรวจสุขภาพหน่วยงานภาครัฐ","debtor_opd":"1102050101.103","debtor_ipd":"","revenue_opd":"4301020102.104","revenue_ipd":"4301020102.104","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"26","hosxp_name":"สวัสดิการเบิกจ่ายตรงกองทุนฟื้นฟูเกษตรกร(กฟก.)","hipdata_code":"OFC","finance_code":"17","finance_name":"เบิกจ่ายตรงกรมบัญชีกลาง","debtor_opd":"1102050101.401","debtor_ipd":"1102050101.402","revenue_opd":"4301020104.401","revenue_ipd":"4301020104.402","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"27","hosxp_name":"สำนักงานคณะกรรมการการเลือกตั้ง (กกต.)","hipdata_code":"OFC","finance_code":"17","finance_name":"เบิกจ่ายตรงกรมบัญชีกลาง","debtor_opd":"1102050101.401","debtor_ipd":"1102050101.402","revenue_opd":"4301020104.401","revenue_ipd":"4301020104.402","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"30","hosxp_name":"CSCD  เบิกหน่วยงานต้นสังกัด ตามโครงการ CSCD","hipdata_code":"OFC","finance_code":"17","finance_name":"เบิกจ่ายตรงกรมบัญชีกลาง","debtor_opd":"1102050101.401","debtor_ipd":"1102050101.402","revenue_opd":"4301020104.401","revenue_ipd":"4301020104.402","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"31","hosxp_name":"บัตรประกันสังคม กรณีทันตกรรม","hipdata_code":"SSS","finance_code":"13","finance_name":"ประกันสังคม กองทุนทดแทน","debtor_opd":"1102050101.307.02","debtor_ipd":"1102050101.307.02","revenue_opd":"4301020106.311","revenue_ipd":"4301020106.311","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"32","hosxp_name":"บัตรประกันสังคมนอกเครือข่าย (72 ชั่วโมงแรก)","hipdata_code":"SSS","finance_code":"14","finance_name":"ประกันสังคม 72 ชั่วโมงแรก","debtor_opd":"","debtor_ipd":"1102050101.308","revenue_opd":"","revenue_ipd":"4301020106.312","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"33","hosxp_name":"ประกันสังคมทุพลภาพ","hipdata_code":"SSI","finance_code":"13","finance_name":"ประกันสังคม กองทุนทดแทน","debtor_opd":"1102050101.307.01","debtor_ipd":"1102050101.307.01","revenue_opd":"4301020106.311","revenue_ipd":"4301020106.311","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"34","hosxp_name":"บัตรประกันสังคม รพ.สกลนคร","hipdata_code":"SSS","finance_code":"10","finance_name":"ประกันสังคม ในเครือข่าย","debtor_opd":"1102050101.301.01","debtor_ipd":"1102050101.302.01","revenue_opd":"4301020106.305","revenue_ipd":"4301020106.306","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"35","hosxp_name":"บัตรประกันสังคมนอกเครือข่าย","hipdata_code":"SSS","finance_code":"11","finance_name":"ประกันสังคม นอกเครือข่าย","debtor_opd":"1102050101.303","debtor_ipd":"1102050101.304","revenue_opd":"4301020106.307","revenue_ipd":"4301020106.308","payment_type_code":"01","payment_type_name":"ชำระเองเบิกได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"36","hosxp_name":"พรบ.ผู้ประสบภัยจากรถ","hipdata_code":"INS","finance_code":"28","finance_name":"พรบ.รถ","debtor_opd":"1102050102.602","debtor_ipd":"1102050102.603","revenue_opd":"4301020104.602","revenue_ipd":"4301020104.603","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"37","hosxp_name":"ประกันสุขภาพแรงงานต่างด้าว(ร่วมจ่าย บัตรทอง 30 บาท)","hipdata_code":"NRD","finance_code":"21","finance_name":"แรงงานต่างด้าว","debtor_opd":"1102050101.501","debtor_ipd":"1102050101.502","revenue_opd":"4301020106.503","revenue_ipd":"4301020106.504","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"38","hosxp_name":"พรบ กองทุนเงินทดแทน(คปภ)","hipdata_code":"A9","finance_code":"28","finance_name":"พรบ.รถ","debtor_opd":"1102050102.602","debtor_ipd":"1102050102.603","revenue_opd":"4301020104.602","revenue_ipd":"4301020104.603","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"39","hosxp_name":"ผู้ประกันตนคนพิการ","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"40","hosxp_name":"บัตรทองนอกเขตฉุกเฉินในจังหวัด (ยกเว้นค่าธรรมเนียม ท.)AE","hipdata_code":"UCS","finance_code":"07","finance_name":"UC นอก CUP ในจังหวัด","debtor_opd":"1102050101.203","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.203","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"41","hosxp_name":"บัตรทองนอกเขตฉุกเฉินในจังหวัด (ร่วมจ่าย 30บาท)AE","hipdata_code":"UCS","finance_code":"07","finance_name":"UC นอก CUP ในจังหวัด","debtor_opd":"1102050101.203","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.203","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"42","hosxp_name":"บัตรทองนอกเขตฉุกเฉินต่างจังหวัด (ยกเว้นค่าธรรมเนียม ท.)AE","hipdata_code":"UCS","finance_code":"03","finance_name":"บริการเฉพาะ(CR)","debtor_opd":"1102050101.216.01","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.244","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"43","hosxp_name":"บัตรทองนอกเขตฉุกเฉินต่างจังหวัด (ร่วมจ่าย 30บาท)AE","hipdata_code":"UCS","finance_code":"03","finance_name":"บริการเฉพาะ(CR)","debtor_opd":"1102050101.216.01","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.244","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"44","hosxp_name":"บัตรทอง รับส่งต่อต่างจังหวัด OP Refer(ยกเว้นค่าธรรมเนียม ท.)","hipdata_code":"UCS","finance_code":"08","finance_name":"UC นอก CUP ต่างจังหวัด","debtor_opd":"1102050101.204","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.205","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"45","hosxp_name":"บัตรทอง รับส่งต่อต่างจังหวัด OP Refer(ร่วมจ่าย 30บาท)","hipdata_code":"UCS","finance_code":"08","finance_name":"UC นอก CUP ต่างจังหวัด","debtor_opd":"1102050101.204","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.205","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"N"},
  {"hosxp_code":"46","hosxp_name":"ผู้มีปัญหาสถานะสิทธิ นอก CUP","hipdata_code":"STP","finance_code":"08","finance_name":"UC นอก CUP ต่างจังหวัด","debtor_opd":"1102050101.204","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.205","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"N"},
  {"hosxp_code":"47","hosxp_name":"บัตรทองนอกเขต ต่างจังหวัด","hipdata_code":"UCS","finance_code":"08","finance_name":"UC นอก CUP ต่างจังหวัด","debtor_opd":"1102050101.204","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.205","revenue_ipd":"4301020105.202","payment_type_code":"03","payment_type_name":"ชำระเองเบิกไม่ได้","grouper":"5103","rounding":"Y"},
  {"hosxp_code":"48","hosxp_name":"บัตรทองนอกเขต ในจังหวัด","hipdata_code":"UCS","finance_code":"07","finance_name":"UC นอก CUP ในจังหวัด","debtor_opd":"1102050101.203","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.203","revenue_ipd":"4301020105.202","payment_type_code":"03","payment_type_name":"ชำระเองเบิกไม่ได้","grouper":"5103","rounding":"Y"},
  {"hosxp_code":"60","hosxp_name":"วัคซีนโควิด ต่างชาติ","hipdata_code":"NRD","finance_code":"27","finance_name":"ชำระเงิน","debtor_opd":"1102050102.106","debtor_ipd":"1102050102.107","revenue_opd":"4301020104.106","revenue_ipd":"4301020104.107","payment_type_code":"03","payment_type_name":"ชำระเองเบิกไม่ได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"67","hosxp_name":"ผู้ได้รับพระราขทานเหรียญพิทักษ์เสรีชน","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"71","hosxp_name":"เด็ก 0-12 ปี","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"72","hosxp_name":"ผู้มีรายได้น้อย","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"73","hosxp_name":"นักเรียนมัธยม (13-15 ปี)","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"74","hosxp_name":"ผู้พิการ","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"75","hosxp_name":"ทหารผ่านศึก","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"76","hosxp_name":"พระภิกษุ สามเณร","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"77","hosxp_name":"ผู้สูงอายุ","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"80","hosxp_name":"บัตรทองบุคคลในครอบครัวทหารผ่านศึก","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"81","hosxp_name":"บัตรทอง ผู้นำชุมชน(เฉพาะเจ้าตัว)","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"82","hosxp_name":"บัตรทอง อสม.(เฉพาะเจ้าตัว)","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"83","hosxp_name":"พรบ.ชำระเงินเอง","hipdata_code":"A9","finance_code":"28","finance_name":"พรบ.รถ","debtor_opd":"1102050102.602","debtor_ipd":"1102050102.603","revenue_opd":"4301020104.602","revenue_ipd":"4301020104.603","payment_type_code":"01","payment_type_name":"ชำระเองเบิกได้","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"84","hosxp_name":"พรบ.ประกันสังคม  รพ.สกลนคร","hipdata_code":"A9","finance_code":"28","finance_name":"พรบ.รถ","debtor_opd":"1102050102.602","debtor_ipd":"1102050102.603","revenue_opd":"4301020104.602","revenue_ipd":"4301020104.603","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"Y"},
  {"hosxp_code":"85","hosxp_name":"พรบ.ประกันสังคม นอกเครือข่าย","hipdata_code":"A9","finance_code":"28","finance_name":"พรบ.รถ","debtor_opd":"1102050102.602","debtor_ipd":"1102050102.603","revenue_opd":"4301020104.602","revenue_ipd":"4301020104.603","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"Y"},
  {"hosxp_code":"87","hosxp_name":"บัตรทองบุคคลในครอบครัวผู้นำชุมชน","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"88","hosxp_name":"บัตรทองบุคคลในครอบครัว อสม.","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"89","hosxp_name":"บัตรประกันสุขภาพ (ร่วมจ่าย30 บาท)","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"90","hosxp_name":"สิทธิว่าง (กำลังดำเนินการ)","hipdata_code":"UCS","finance_code":"07","finance_name":"UC นอก CUP ในจังหวัด","debtor_opd":"1102050101.203","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.203","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"N"},
  {"hosxp_code":"91","hosxp_name":"ผู้ที่พำนักในสถานที่ภายใต้การดูแล","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"93","hosxp_name":"บริการฟอกไต","hipdata_code":"UCS","finance_code":"03","finance_name":"บริการเฉพาะ(CR)","debtor_opd":"1102050101.216.02","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.244","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"94","hosxp_name":"ทหารผ่านศึกระดับชั้น 4 ที่มีบัตรทหารผ่านศึก","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"95","hosxp_name":"บุคคลในครอบครัว ทหารผ่านศึกชั้น 4","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"96","hosxp_name":"ทหารพราน","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"97","hosxp_name":"บัตรประกันสุขภาพ อื่น ๆ","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"N"},
  {"hosxp_code":"98","hosxp_name":"เด็กแรกเกิด","hipdata_code":"UCS","finance_code":"01","finance_name":"UC ใน CUP","debtor_opd":"1102050101.201","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.201","revenue_ipd":"4301020105.202","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"99","hosxp_name":"ฝากครรภ์ทุกที่ฟรีทุกสิทธิ","hipdata_code":"UCS","finance_code":"06","finance_name":"UC-PP Expressed demand สร้างเสริมสุขภาพและป้องกันโรค","debtor_opd":"1102050101.209","debtor_ipd":"1102050101.202","revenue_opd":"4301020105.241","revenue_ipd":"4301020105.241","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"5103","rounding":"N"},
  {"hosxp_code":"A1","hosxp_name":"A1ผู้อพยพภัยสงครามชายแดน","hipdata_code":"UCS","finance_code":"","finance_name":"","debtor_opd":"","debtor_ipd":"","revenue_opd":"","revenue_ipd":"","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"F4","hosxp_name":"ข้าราชการ รถไฟแห่งประเทศไทย","hipdata_code":"SRT","finance_code":"","finance_name":"","debtor_opd":"","debtor_ipd":"","revenue_opd":"","revenue_ipd":"","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"},
  {"hosxp_code":"L2","hosxp_name":"สิทธิรักษาพยาบาลสำหรับครูเอกชน","hipdata_code":"PVT","finance_code":"22","finance_name":"เบิกจ่ายตรงหน่วยงานอื่น","debtor_opd":"1102050102.110","debtor_ipd":"1102050102.111","revenue_opd":"4301020104.110","revenue_ipd":"4301020104.111","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"N"},
  {"hosxp_code":"V1","hosxp_name":"ประกันชีวิต","hipdata_code":"CSH","finance_code":"27","finance_name":"ชำระเงิน","debtor_opd":"1102050102.106","debtor_ipd":"1102050102.107","revenue_opd":"4301020104.106","revenue_ipd":"4301020104.107","payment_type_code":"02","payment_type_name":"ลูกหนี้สิทธิ","grouper":"6305","rounding":"Y"}
];


export const RECEIVABLE_MAPPING_SETTING_KEY = 'receivable_right_mappings';
export function validateReceivableMappings(value: unknown): ReceivableRightMapping[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error('ระบุ mapping ไม่เกิน 500 สิทธิ์');
  const keys = ['hosxp_code','hosxp_name','hipdata_code','finance_code','finance_name','debtor_opd','debtor_ipd','revenue_opd','revenue_ipd','payment_type_code','payment_type_name','grouper','rounding'] as const;
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object') throw new Error('รูปแบบ mapping ไม่ถูกต้อง');
    const row = Object.fromEntries(keys.map(key => [key, String(item[key] ?? '').trim()])) as ReceivableRightMapping;
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(row.hosxp_code) || seen.has(row.hosxp_code.toUpperCase())) throw new Error('รหัสสิทธิ์ไม่ถูกต้องหรือซ้ำ');
    if (keys.some(key => row[key].length > 200)) throw new Error('ข้อความ mapping ยาวเกินกำหนด');
    for (const key of ['debtor_opd','debtor_ipd','revenue_opd','revenue_ipd'] as const) {
      if (row[key] && !/^[0-9]+(?:\.[0-9]+){1,2}$/.test(row[key])) throw new Error('รูปแบบรหัสบัญชีไม่ถูกต้อง');
    }
    seen.add(row.hosxp_code.toUpperCase()); return row;
  });
}
export function applyReceivableMappings(value: unknown) {
  const rows = validateReceivableMappings(value);
  RECEIVABLE_RIGHT_MAPPINGS.splice(0, RECEIVABLE_RIGHT_MAPPINGS.length, ...rows);
}

const LEGACY_SUB_ACCOUNT_UPGRADES: Record<string, {
  debtor_opd?: { from: string; to: string };
  debtor_ipd?: { from: string; to: string };
}> = {
  '93': { debtor_opd: { from: '1102050101.216', to: '1102050101.216.02' } },
  '42': { debtor_opd: { from: '1102050101.216', to: '1102050101.216.01' } },
  '43': { debtor_opd: { from: '1102050101.216', to: '1102050101.216.01' } },
  '34': {
    debtor_opd: { from: '1102050101.301', to: '1102050101.301.01' },
    debtor_ipd: { from: '1102050101.302', to: '1102050101.302.01' },
  },
  '31': {
    debtor_opd: { from: '1102050101.307', to: '1102050101.307.02' },
    debtor_ipd: { from: '1102050101.307', to: '1102050101.307.02' },
  },
  '33': {
    debtor_opd: { from: '1102050101.307', to: '1102050101.307.01' },
    debtor_ipd: { from: '1102050101.307', to: '1102050101.307.01' },
  },
};

export function upgradeLegacySubAccountMappings(rows: ReceivableRightMapping[]): {
  rows: ReceivableRightMapping[];
  changed: boolean;
} {
  let changed = false;
  const upgraded = rows.map((row) => {
    const rule = LEGACY_SUB_ACCOUNT_UPGRADES[String(row.hosxp_code || '').trim()];
    if (!rule) return row;
    let next = row;
    if (rule.debtor_opd && row.debtor_opd === rule.debtor_opd.from) {
      next = { ...next, debtor_opd: rule.debtor_opd.to };
      changed = true;
    }
    if (rule.debtor_ipd && row.debtor_ipd === rule.debtor_ipd.from) {
      next = { ...next, debtor_ipd: rule.debtor_ipd.to };
      changed = true;
    }
    return next;
  });
  return { rows: upgraded, changed };
}
