import { getFundRule } from './fundRuleCatalog';

export interface FundDefinition {
    id: string;
    name: string;
    description: string;
    claimChannel?: string;
    recordingSystem?: string;
    claimChannelNote?: string;
    conditions?: string[];
    caution?: string;
}

const anemiaRule = getFundRule('anemia_screening');

export const FUND_DEFINITIONS: FundDefinition[] = [
    {
        id: 'palliative',
        name: 'Palliative Care',
        description: 'ผู้ป่วยระยะประคับประคอง / เยี่ยมบ้าน',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH หรือ e-Claim ตามช่องทางที่หน่วยบริการใช้',
        conditions: [
            'สิทธิ UCS',
            'กรณีจ่ายยามอร์ฟีน: ต้องมี Z51.5 & Z71.8 คู่กับยากลุ่มมอร์ฟีน (ไม่จำเป็นต้องมี ADP หรือเยี่ยมบ้าน)',
            'กรณีบริการประคับประคอง/เยี่ยมบ้าน: โรคหลักตรงตามเกณฑ์ + Z51.5 & Z71.8 + ADP (30001/Cons01/Eva001)',
        ],
        caution: 'กรณีจ่ายยามอร์ฟีนพร้อม Z51.5 และ Z71.8 ถือว่าสมบูรณ์โดยไม่ต้องลงรหัส ADP และไม่ต้องเป็น visit เยี่ยมบ้าน'
    },
    {
        id: 'telemedicine',
        name: 'Telemedicine',
        description: 'บริการแพทย์ทางไกล / Telemed',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim',
        conditions: ['สิทธิ UCS', 'ADP TELMED หรือ export code 5']
    },
    {
        id: 'change_right',
        name: 'เปลี่ยนสิทธิทันที (HC16)',
        description: 'นโยบายย้ายหน่วยบริการเกิดสิทธิทันที (UCAE = C)',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim (16 แฟ้ม — AER.UCAE = C, OPD.OPTYPE เว้นว่าง, UUC = 1)',
        conditions: [
            'ผู้ป่วยนอก (OPD) สิทธิ UCS / WEL ที่ย้ายหน่วยบริการประจำเข้ามาที่โรงพยาบาล (HMAIN = รพ.ตนเอง) และมารับบริการภายใน 23.59 น. ของวันถัดจากวันลงทะเบียนย้าย (โปรแกรมเทียบจากวันเริ่มสิทธิใน HOSxP)',
            'สิทธิเดิมก่อนย้ายต้องอยู่นอกเครือข่าย หากเดิม HMAIN เป็นโรงพยาบาลนี้หรือหน่วยบริการในเครือข่าย (รวมคนที่ขึ้นกับ รพ.สต. ในเครือข่าย) ไม่เข้าเงื่อนไข เสี่ยงติด 936',
            'บันทึก visit_pttype.nhso_ucae_type_code = C (ย้ายหน่วยบริการเกิดสิทธิทันที) เพื่อให้ 16 แฟ้มส่ง AER.UCAE = C โดยเว้นว่าง OPD.OPTYPE',
            'ส่งเบิกเป็น UUC = 1 และต้องไม่ส่งรหัส WALKIN ซ้ำซ้อน (หากมี WALKIN จะถูกตีเป็น WALKIN_ONE-ID = 0 บาท)',
            'มีรหัสยืนยันตัวตน/ปิดสิทธิ (Authen / EP) และรายการค่าบริการ/ยาตามเกณฑ์ FS',
        ],
        caution: 'ก่อนตั้ง UCAE = C ต้องตรวจสิทธิ สปสช. ณ วันรับบริการ และพบข้อความ “เปลี่ยนหน่วยบริการเกิดสิทธิทันที” ทุกเคส และควรย้ายสิทธิให้เสร็จก่อนเปิด visit เพราะเคสที่เปิด visit ก่อนสิทธิใหม่ขึ้นเสี่ยงติด 936 ส่วนเคส refer หรือ ER (A/E) 16 แฟ้มจะไม่ส่ง UCAE = C'
    },
    {
        id: 'drugp',
        name: 'ส่งยาไปรษณีย์',
        description: 'ยา EMS / ส่งยาถึงบ้าน',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim',
        conditions: ['สิทธิ UCS', 'ADP DRUGP']
    },
    {
        id: 'herb',
        name: 'สมุนไพร / ยาไทย',
        description: 'รายการสมุนไพรและยาไทย',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือระบบที่ประกาศกำหนด',
        conditions: ['สิทธิ UCS/WEL', 'มียาสมุนไพรหรือยาไทย', 'มียอดราคามากกว่า 0 บาท', 'ชื่อยาสมุนไพรสัมพันธ์กับ Diagnosis ตามตารางตรวจสอบ']
    },
    {
        id: 'knee',
        name: 'ยาพอกเข่า',
        description: 'บริการพอกเข่าในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม',
        claimChannelNote: 'ไม่ใช่กองทุนพิเศษแบบ ADP/FDH ให้ตรวจความครบของ Dx/หัตถการเพื่อออก 43 แฟ้ม',
        conditions: [
            'ดึงผู้ป่วยอายุ 40 ปีขึ้นไปและต้องมี Diagnosis ทั้ง M17 และ U57.53 ขึ้นมาตรวจ แม้ยังไม่มีหัตถการ',
            'มีหัตถการครบ 4 รายการ: 872-78-11, 873-78-11, 874-78-11, 873-78-35',
            'ไม่เกินวันละ 1 ครั้ง รวมไม่เกิน 5 ครั้งภายใน 2 สัปดาห์'
        ],
        caution: 'รายการนี้เป็นบริการที่ใช้ตรวจความพร้อมสำหรับการส่ง 43 แฟ้ม ไม่จัดเป็นกองทุนพิเศษแบบ ADP'
    },
    {
        id: 'instrument',
        name: 'อวัยวะเทียม',
        description: 'วัสดุ/อุปกรณ์เบิกได้',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim',
        conditions: [
            'มีอุปกรณ์กลุ่ม ADP Type 2 และมียอดรายการอุปกรณ์ใน visit',
            'รหัส 4511 (4.5.11) แผ่นปิดหน้าอกกระตุ้นหัวใจ (2 แผ่น/ชุด): เบิกได้อัตรา UCS/LGO 2,850 บาท/ชุด, OFC/SSS 3,000 บาท/ชุด',
            'ข้อบ่งชี้รหัส 4511: 1) กระตุกหัวใจชั่วคราวฉุกเฉิน (99.60-99.62/99.64/99.69) หรือ 2) ตรวจ EPS (37.26) หรือ 3) Monitor ระหว่างทำ PCI (00.66/36.0x) เฉพาะผู้ป่วยที่มี Cardiovascular Instability (R57/I46/I49.0) เท่านั้น',
        ],
        caution: 'รหัส 4511 หากใช้ monitor ระหว่างทำ PCI แต่ไม่มีภาวะ Cardiovascular Instability จะไม่เข้าเกณฑ์เบิกจ่าย',
    },
    {
        id: 'preg_test',
        name: 'ตรวจครรภ์ (UPT)',
        description: 'คัดกรองการตั้งครรภ์',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามประกาศ',
        conditions: ['ADP 30014', 'Diagnosis Z320 หรือ Z321', 'มีรายการ 31101 / Lab UPT']
    },
    {
        id: 'anc',
        name: 'ANC Visit',
        description: 'ตรวจครรภ์คุณภาพ / ฝากครรภ์',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30011']
    },
    {
        id: 'anc_ultrasound',
        name: 'ANC Ultrasound',
        description: 'อัลตราซาวนด์ระหว่างตั้งครรภ์',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30010 (ถือเป็นหลักฐานบริการ ANC Ultrasound)']
    },
    {
        id: 'anc_lab_1',
        name: 'ANC Lab 1',
        description: 'ห้องแล็บชุดที่ 1 ของ ANC',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30012', 'CBC และ/หรือ DCIP', 'ABO group cell grouping', 'Rh grouping tube method', 'HBs Ag', 'Treponema Pallidum Antibody', 'HIV-Ab Screening rapid test', 'ห้ามเบิก 30012 และ 30013 ใน visit เดียวกัน']
    },
    {
        id: 'anc_lab_2',
        name: 'ANC Lab 2',
        description: 'ห้องแล็บชุดที่ 2 ของ ANC',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30013', 'Anti-HIV ANC 2 (Screening) Rapid', 'Treponema Pallidum Antibody (ANC 2)', 'ห้ามเบิก 30013 และ 30012 ใน visit เดียวกัน']
    },
    {
        id: 'anc_dental_exam',
        name: 'ANC ตรวจฟัน',
        description: 'ตรวจสุขภาพช่องปากหญิงตั้งครรภ์ (30008)',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30008', 'ICD10TM 2330011 หรือ 2330010 ต้องคู่กับหัตถการ ICD-9 8931']
    },
    {
        id: 'anc_dental_clean',
        name: 'ANC ขัดทำความสะอาดฟัน',
        description: 'ขูดหินปูน/ทำความสะอาดฟันหญิงตั้งครรภ์ (30009)',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim',
        conditions: ['Diagnosis ฝากครรภ์ Z34 หรือ Z35', 'ADP 30009', 'ICD10TM 2387010 หรือรหัส Scaling 2277310/2287310 ต้องคู่กับหัตถการ ICD-9 9654']
    },
    {
        id: 'postnatal_care',
        name: 'ดูแลหลังคลอด',
        description: 'ติดตาม/ตรวจหลังคลอด',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามประกาศ',
        conditions: ['Diagnosis Z390 หรือ Z391 หรือ Z392', 'ADP 30015']
    },
    {
        id: 'postnatal_supplements',
        name: 'เสริมธาตุเหล็กหลังคลอด',
        description: 'ยาเสริมธาตุเหล็กหลังคลอด',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามประกาศ',
        conditions: ['Diagnosis Z391 หรือ Z392', 'ADP 30016', 'มีรายการยาเสริมธาตุเหล็กตามเกณฑ์']
    },
    {
        id: 'fluoride',
        name: 'เคลือบฟลูออไรด์',
        description: 'ทันตกรรมป้องกันฟันผุ',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim หรือระบบที่ประกาศกำหนด',
        conditions: ['ADP 15001', 'อยู่ในช่วงอายุหรือสิทธิที่หน่วยบริการใช้เบิก']
    },
    {
        id: 'fp',
        name: 'วางแผนครอบครัว',
        description: 'บริการคุมกำเนิดและวางแผนครอบครัว',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามรายการย่อย',
        conditions: ['FP002_2: Z308 + ICD-9 8605 · 350 บาท', 'FP003_1/FP003_2/FP003_3/FP003_4: Diagnosis Z304', 'อัตราตามบริการ 40/80/50/60 บาท']
    },
    {
        id: 'contraceptive_pill',
        name: 'ยาเม็ดคุมกำเนิด',
        description: 'Anna / Lynestrenol / ยาคุมฉุกเฉิน',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามรายการย่อย',
        conditions: ['Diagnosis Z304 (การเฝ้าระวังการใช้ยาคุมกำเนิด)', 'FP003_1 Anna 40 บาท / FP003_2 Lynestrenol 80 บาท / FP003_3 ยาคุมฉุกเฉิน 50 บาท']
    },
    {
        // Legacy id retained for saved settings/API compatibility; FP003_4 is injection contraception.
        id: 'condom',
        name: 'ยาฉีดคุมกำเนิด',
        description: 'บริการยาฉีดคุมกำเนิด อัตรา 60 บาท',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim ตามรายการย่อย',
        conditions: ['Diagnosis Z304', 'ADP FP003_4', 'อัตรา 60 บาทต่อเข็ม (ไม่เกิน 5 ครั้ง/ปี)']
    },
    {
        id: 'cacervix',
        name: 'คัดกรองมะเร็งปากมดลูก',
        description: 'Pap smear / Cervix screening',
        claimChannel: 'KTB/FDH',
        recordingSystem: 'KTB หรือช่องทางที่ประกาศกำหนด',
        conditions: ['Diagnosis/บริการคัดกรองมะเร็งปากมดลูก', 'ADP กลุ่ม 1B004 หรือ 1B005']
    },
    {
        id: 'er_emergency',
        name: 'ฉุกเฉิน (ER)',
        description: 'ผู้ป่วยฉุกเฉินและนอกเขต',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim',
        conditions: ['มีโครงการ OP AE หรือสิทธินอกเขต/ฉุกเฉินที่เบิกได้']
    },
    {
        id: 'fpg_screening',
        name: 'คัดกรองเบาหวาน',
        description: 'กลุ่มเสี่ยงอายุ 35-59 ปี ด้วย FPG/FBS (ห้ามมีประวัติ Dx. E100-E149, เบิกได้ 1 ครั้ง/ปีงบประมาณ)',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim หรือช่องทาง PPFS ที่ประกาศกำหนด',
        conditions: ['อายุ 35-59 ปี', 'Lab FPG/FBS', 'ไม่มีประวัติ Dx. E100-E149', 'Diagnosis Z131 หรือ Z133 หรือ Z136', 'ADP 12003 (1 ครั้ง/ปีงบประมาณ)', 'อัตรา 40 บาทต่อครั้ง']
    },
    {
        id: 'cholesterol_screening',
        name: 'คัดกรองหัวใจหลอดเลือด',
        description: 'ตรวจ Total Cholesterol และ HDL ตามเกณฑ์ปี 2569',
        claimChannel: 'e-Claim',
        recordingSystem: 'ช่องทางที่ตั้งค่าไว้: ผ่าน e-Claim หรือช่องทาง PPFS ที่ประกาศกำหนด',
        conditions: ['อายุ 45-70 ปี', 'Lab Total Cholesterol และ HDL', 'Diagnosis Z136', 'ADP 12004', 'อัตรา 160 บาทต่อครั้ง']
    },
    {
        id: 'anemia_screening',
        name: 'คัดกรองโลหิตจาง',
        description: anemiaRule?.summary || 'คัดกรองโลหิตจางจากการขาดธาตุเหล็กตามช่วงอายุและชนิดแลปที่กำหนด',
        claimChannel: 'e-Claim (หญิง 13-24 ปี) / KTB (เด็ก)',
        recordingSystem: 'หญิง 13-24 ปี (CBC) บันทึก e-Claim; เด็ก (Hb/Hct) บันทึก KTB ตามคู่มือ PPFS 2569',
        conditions: anemiaRule?.conditions || [
            'หญิงอายุ 13-24 ปี (ไม่ตั้งครรภ์) ต้องมี Lab CBC + Diagnosis Z138 + ADP 13001',
            'อายุ 6-12 เดือน ต้องมี Lab Hb/Hct + Diagnosis Z130 + ADP 13001',
            'อายุ 3-6 ปี ต้องมี Lab Hb/Hct + Diagnosis Z130 + ADP 13001',
            'อัตรา หญิง 13-24 ปี (CBC) 65 บาท / เด็ก (Hb/Hct) 30 บาทต่อครั้งต่อช่วงอายุ'
        ],
        caution: anemiaRule?.caution || 'กองทุนนี้ต้องดู “ช่วงอายุ + ชนิดแลป” ให้ตรงกับเกณฑ์ก่อน'
      },
    {
        id: 'syphilis_screening_male',
        name: 'คัดกรองซิฟิลิส (ชาย)',
        description: 'บริการคัดกรองโรคซิฟิลิสในประชาชนทั่วไปเพศชาย',
        claimChannel: 'KTB',
        recordingSystem: 'KTB; รายงาน/เชื่อมข้อมูลบางส่วนผ่าน Seamless/DMIS ตามพื้นที่',
        conditions: [
            'ประชาชนทั่วไปเพศชาย',
            'มีผล Lab Treponema Pallidum Antibody/RPR หรือรายการตรวจซิฟิลิส',
            'รหัสบริการ 36003 (VDRL/RPR) หรือ 36006 (TPHA); ชื่อยาหรือข้อความทั่วไปไม่นับเป็นผลตรวจ'
        ],
        caution: 'ตรวจสอบความเหมาะสมของกลุ่มเป้าหมายตามประกาศกองทุน และผลตรวจที่ผูกกับ visit ให้ถูกต้อง'
    },
    {
        id: 'iron_supplement',
        name: 'เสริมธาตุเหล็ก',
        description: 'ยาเสริมธาตุเหล็ก',
        claimChannel: 'e-Claim',
        recordingSystem: 'e-Claim (เขต 1-12) ตามคู่มือ PPFS 2569',
        conditions: ['หญิงอายุ 13-45 ปี', 'Diagnosis Z130', 'ADP 14001']
    },
    {
        id: 'ferrokid_child',
        name: 'เสริมธาตุเหล็กเด็ก (Ferrokid)',
        description: 'กองทุนเด็ก 6-12 เดือน (PP-B FS)',
        claimChannel: 'KTB',
        recordingSystem: 'KTB ตามประกาศ PPFS 2569',
        conditions: ['อายุ 6-12 เดือน', 'Diagnosis Z130', 'มียา Ferrokid']
    },
    {
        id: 'mental_health_counselling',
        name: 'ปรึกษาสุขภาพจิต',
        description: 'Mental Health Counselling รายบุคคล',
        claimChannel: 'e-Claim',
        recordingSystem: 'e-Claim ตามประกาศ PPFS 2569',
        conditions: [
            'อายุ 12 ปีขึ้นไปและมีปัญหาสุขภาพจิตเร่งด่วน',
            'มีผลประเมิน ST-5 และ/หรือ 9Q และ/หรือ 8Q',
            'ให้คำปรึกษารายบุคคลครั้งละ 30-45 นาที อัตรา 153 บาทต่อครั้ง',
            'ไม่เกิน 2 รอบต่อปีงบประมาณ รอบละ 14 วัน ไม่เกิน 3 ครั้งต่อรอบ',
            'รอบถัดไปต้องห่างจากรอบก่อนอย่างน้อย 30 วัน'
        ],
        caution: 'ต้องมีหลักฐานการประเมิน ระยะเวลาให้คำปรึกษา และนับรอบบริการตามปีงบประมาณให้ครบ'
    },
    {
        id: 'gender_affirming_hormone',
        name: 'ฮอร์โมนยืนยันเพศสภาพ',
        description: 'บริการฮอร์โมนเพื่อการยืนยันเพศสภาพ',
        claimChannel: 'KTB/VMI',
        recordingSystem: 'บันทึก KTB; รายการยา/ฮอร์โมนผ่าน VMI',
        conditions: ['ผู้รับบริการตาม protocol 1-4', 'มี lab/บริการ/ยา hormone ตามความถี่ของ protocol', 'แยกบันทึกบริการกับการจ่ายยาให้ชัดเจน'],
        caution: 'รายการยา/ฮอร์โมนไม่ใช่ FDH ปกติ ต้องตรวจช่องทาง VMI ประกอบ'
    },
    {
        id: 'latent_tb_screening',
        name: 'คัดกรอง Latent TB',
        description: 'คัดกรองวัณโรคระยะแฝงด้วย IGRA',
        claimChannel: 'NTIP/TB Data Hub',
        recordingSystem: 'NTIP หรือ TB Data Hub ตามประกาศ',
        conditions: ['มีบริการเจาะเลือด/ส่ง specimen/ตรวจ IGRA', 'กลุ่มเสี่ยงตามแนวทางวัณโรคระยะแฝง', 'แยกค่าบริการเก็บตัวอย่าง ส่งตรวจ และค่า lab IGRA'],
        caution: 'ไม่ใช่ FDH/e-Claim ปกติ ต้องบันทึกระบบวัณโรคที่กำหนด'
    },
    {
        id: 'osteoporosis_screening',
        name: 'คัดกรองกระดูกพรุน',
        description: 'คัดกรอง osteoporosis ด้วย FRAX/DXA/BMD',
        claimChannel: 'KTB',
        recordingSystem: 'KTB ตามประกาศ PPFS 2569',
        conditions: ['หญิงหลังหมดประจำเดือน', 'อายุ 60 ปีขึ้นไป', 'ตรวจได้ทุก 5 ปี', 'มี FRAX/DXA/BMD หรือบริการคัดกรองกระดูกพรุน']
    },
    {
        id: 'autism_tdas_screening',
        name: 'คัดกรอง TDAS',
        description: 'คัดกรอง Autistic disorder ด้วยเครื่องมือ TDAS',
        claimChannel: 'KTB',
        recordingSystem: 'KTB ตามประกาศ PPFS 2569',
        conditions: ['เด็กไทยอายุ 12-60 เดือน', 'DSPM ล่าช้าหรือผิดปกติชัดเจน', 'ผู้ให้บริการผ่านอบรม TDAS']
    },
    {
        id: 'chemo',
        name: 'เคมีบำบัด',
        description: 'ผู้ป่วยเคมีบำบัด',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim',
        conditions: ['Diagnosis Z511 หรือ Z512']
    },
    {
        id: 'hepc',
        name: 'ไวรัสตับอักเสบซี',
        description: 'คัดกรองไวรัสตับอักเสบซี / Anti-HCV',
        claimChannel: 'KTB',
        recordingSystem: 'KTB ตั้งแต่ 1 มิ.ย. 2568 ตามเอกสาร',
        conditions: ['เกิดก่อน พ.ศ. 2535', 'Diagnosis Z11.5', 'Lab Anti-HCV']
    },
    {
        id: 'hepb',
        name: 'ไวรัสตับอักเสบบี',
        description: 'คัดกรองไวรัสตับอักเสบบี / HBsAg',
        claimChannel: 'KTB',
        recordingSystem: 'KTB ตามประกาศ PPFS',
        conditions: ['เกิดก่อน พ.ศ. 2535', 'Diagnosis Z11.5', 'Lab HBsAg']
    },
    {
        id: 'rehab',
        name: 'ฟื้นฟูสมรรถภาพ',
        description: 'งานฟื้นฟู / กายภาพ',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือระบบฟื้นฟูตามประกาศ',
        conditions: ['Diagnosis Z50']
    },
    {
        id: 'crrt',
        name: 'ฟอกเลือด (CRRT)',
        description: 'ผู้ป่วยฟอกเลือด / ไต',
        claimChannel: 'อื่นๆ',
        recordingSystem: 'ระบบ renal/รายการเฉพาะตามประกาศ สปสช.',
        conditions: ['Diagnosis Z49']
    },
    {
        id: 'robot',
        name: 'ผ่าตัดหุ่นยนต์',
        description: 'Robotic surgery',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือ approval เฉพาะรายการ',
        conditions: ['มีรายการหรือหัตถการที่ระบุ Robot']
    },
    {
        id: 'proton',
        name: 'รังสีรักษา (Proton)',
        description: 'ฉายแสงโปรตอน',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือ approval เฉพาะรายการ',
        conditions: ['Diagnosis Z51.0']
    },
    {
        id: 'cxr',
        name: 'อ่านฟิล์ม CXR',
        description: 'อ่านฟิล์มทรวงอก',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือระบบคัดกรองที่ประกาศกำหนด',
        conditions: ['มีรายการอ่านฟิล์มทรวงอก / CXR']
    },
    {
        id: 'clopidogrel',
        name: 'Clopidogrel',
        description: 'ยาต้านเกล็ดเลือด',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH/e-Claim หรือระบบยาตามประกาศ',
        conditions: ['มียา Clopidogrel ใน visit']
    },
    {
        id: 'ttm_massage',
        name: 'นวดไทยเพื่อการรักษา',
        description: 'บริการนวดรักษาและฟื้นฟูสภาพด้วยการแพทย์แผนไทย ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/OPPP)',
        claimChannelNote: 'ส่งออกแฟ้ม PROCEDURE_OPD ตรวจรหัสหัตถการนวด 900-78-1x, ผู้ให้บริการ และเวลาบริการ',
        conditions: [
            'มีหัตถการนวดรักษา ICD-10-TM 900-78-10, 900-78-11, 900-78-12, 900-78-18, 900-78-19 หรือ 871-78-10 ถึง 874-78-10',
            'มี Diagnosis กลุ่มอาการปวดกล้ามเนื้อ/กระดูก/ข้อ หรืออัมพฤกษ์อัมพาต (เช่น M54.5, M79.1, G81 หรือ U53-U77)',
            'ผู้ให้บริการ (PROVIDER) ต้องมีเลขที่ใบประกอบวิชาชีพแพทย์แผนไทย',
            'บันทึกเวลาเริ่มและสิ้นสุดบริการ (ตรวจระยะเวลารับบริการอย่างน้อย 45 นาที)'
        ],
        caution: 'ตรวจสอบเลขที่ใบประกอบวิชาชีพของผู้ให้บริการแพทย์แผนไทย และเวลาเริ่ม-สิ้นสุดบริการให้ครบถ้วนเพื่อไม่ให้ถูกตัดเงิน OPPP'
    },
    {
        id: 'ttm_compress',
        name: 'ประคบสมุนไพรเพื่อการรักษา',
        description: 'บริการประคบสมุนไพรเพื่อการรักษา ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/OPPP)',
        claimChannelNote: 'ส่งออกแฟ้ม PROCEDURE_OPD ตรวจรหัสหัตถการประคบ 900-78-20 และผู้ให้บริการ',
        conditions: [
            'มีหัตถการประคบสมุนไพร ICD-10-TM 900-78-20 หรือ 871-78-20 ถึง 874-78-20',
            'มี Diagnosis ที่สอดคล้องกับอาการปวดเมื่อย/การอักเสบกล้ามเนื้อ',
            'ระบุผู้ให้บริการแพทย์แผนไทย (PROVIDER)'
        ],
        caution: 'มักบันทึกควบคู่กับการนวดรักษาเพื่อเพิ่มผลการบำบัด'
    },
    {
        id: 'ttm_steam',
        name: 'อบไอน้ำสมุนไพรเพื่อการรักษา',
        description: 'บริการอบไอน้ำสมุนไพรเพื่อการรักษา ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/OPPP)',
        claimChannelNote: 'ส่งออกแฟ้ม PROCEDURE_OPD ตรวจรหัสหัตถการอบไอน้ำ 900-78-00 และข้อบ่งชี้การรักษา',
        conditions: [
            'มีหัตถการอบสมุนไพร ICD-10-TM 900-78-00 หรือ 870-78-30',
            'มี Diagnosis กลุ่มโรคทางเดินหายใจ ภูมิแพ้ หรือปวดเมื่อยเรื้อรัง',
            'ระบุผู้ให้บริการ (PROVIDER)'
        ],
        caution: 'ตรวจวัดสัญญาณชีพก่อนและหลังการอบสมุนไพรเพื่อความปลอดภัยของผู้รับบริการ'
    },
    {
        id: 'ttm_postnatal',
        name: 'ฟื้นฟูมารดาหลังคลอด (แพทย์แผนไทย)',
        description: 'บริการฟื้นฟูสภาพมารดาหลังคลอด (ทับหม้อเกลือ/นวดประคบ) ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/OPPP)',
        claimChannelNote: 'ส่งออกแฟ้ม PROCEDURE_OPD ตรวจรหัสหัตถการหลังคลอด 900-77-xx คู่กับ Diagnosis หลังคลอด',
        conditions: [
            'มีหัตถการฟื้นฟูมารดาหลังคลอด: ทับหม้อเกลือ (900-77-12), นวด (900-77-13), ประคบ (900-77-14), อบไอน้ำ (900-77-16) หรือรหัสบริบาลหญิงหลังคลอดอื่นในกลุ่ม 900-77',
            'มี Diagnosis การดูแลหลังคลอด Z39.1 หรือ Z39.2 หรือรหัสแพทย์แผนไทยที่เกี่ยวข้อง',
            'ระบุผู้ให้บริการแพทย์แผนไทย (PROVIDER)'
        ],
        caution: 'บริการนี้เป็นสิทธิประโยชน์สำหรับหญิงหลังคลอดที่คลอดปกติครบกำหนด'
    },
    {
        id: 'fecal_fit_test',
        name: 'คัดกรองมะเร็งลำไส้ใหญ่ (Fit Test)',
        description: 'บริการตรวจคัดกรองมะเร็งลำไส้ใหญ่และไส้ตรงด้วย Fit Test',
        claimChannel: 'e-Claim',
        recordingSystem: 'เบิก e-Claim (เขต 1-12) และบันทึก 43 แฟ้ม SPECIALPP',
        claimChannelNote: 'เบิกด้วย ADP 90005 ส่วนแฟ้ม SPECIALPP ใช้ 1B0060 (ผลลบ) / 1B0061 (ผลบวก)',
        conditions: [
            'ประชาชนสิทธิหลักประกันสุขภาพ อายุ 50-70 ปีบริบูรณ์',
            'มีรหัสบริการ 1B0060/1B0061 หรือผลตรวจ Fit Test (Fecal Immunochemical Test)',
            'ADP 90005 อัตรา 60 บาทต่อครั้ง',
            'ความถี่การรับบริการ: ตรวจคัดกรอง 1 ครั้ง ทุก 2 ปี'
        ],
        caution: 'หากผลตรวจเป็นบวก (Positive) ต้องส่งต่อส่องกล้อง Colonoscopy ต่อไป'
    },
    {
        id: 'ncd_screening',
        name: 'คัดกรองเบาหวานและความดัน (NCDSCREEN)',
        description: 'บริการคัดกรองความเสี่ยงโรคเบาหวานและความดันโลหิตสูง ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/NCDSCREEN)',
        claimChannelNote: 'ส่งออกแฟ้ม NCDSCREEN ตรวจความครบของค่าความดัน, BMI, น้ำตาลในเลือด และ CVD Risk',
        conditions: [
            'ประชาชนอายุ 35 ปีขึ้นไปที่ยังไม่ได้รับการวินิจฉัยเป็นเบาหวานหรือความดันโลหิตสูง',
            'บันทึกค่าความดันโลหิต (SBP, DBP) และค่าดัชนีมวลกาย (Weight, Height, BMI) ครบถ้วน',
            'บันทึกผลตรวจระดับน้ำตาลในเลือด (FPG หรือ Fasting Blood Glucose / DTX)',
            'มีการประเมินโอกาสเสี่ยงต่อโรคหัวใจและหลอดเลือด (CVD Risk)'
        ],
        caution: 'แฟ้ม NCDSCREEN ต้องบันทึกข้อมูลให้ครบทุกช่อง มิฉะนั้นจะติด Error รหัส 43 แฟ้มบน HDC'
    },
    {
        id: 'dspm_screening',
        name: 'คัดกรองพัฒนาการเด็ก (DSPM/DAIM)',
        description: 'บริการคัดกรองพัฒนาการเด็กปฐมวัยด้วยเครื่องมือ DSPM/DAIM ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/SPECIALPP)',
        claimChannelNote: 'ส่งออกแฟ้ม SPECIALPP รหัส 1B260, 1B261, 1B262, 1B263',
        conditions: [
            'เด็กไทยอายุช่วงเป้าหมาย (9, 18, 30, 42 เดือน หรือเด็ก 0-5 ปี)',
            'มีรหัสประเมินพัฒนาการ: 1B260 (สมวัย), 1B261 (สงสัยล่าช้า), 1B262 (กระตุ้นพัฒนาการ), 1B263 (ติดตามผล)',
            'ระบุผู้ให้บริการ (PROVIDER)'
        ],
        caution: 'กรณีผลสงสัยล่าช้า (1B261) ต้องมีการนัดติดตามกระตุ้นพัฒนาการและประเมินซ้ำภายใน 30 วัน'
    },
    {
        id: 'retinopathy_screening',
        name: 'คัดกรองจอประสาทตาเบาหวาน',
        description: 'บริการตรวจคัดกรองภาวะแทรกซ้อนทางจอประสาทตาในผู้ป่วยเบาหวาน ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/SPECIALPP)',
        claimChannelNote: 'ส่งออกแฟ้ม SPECIALPP รหัส 1B0120 หรือแฟ้ม CHRONICFU',
        conditions: [
            'ผู้ป่วยที่ได้รับการวินิจฉัยเป็นโรคเบาหวาน (ICD-10 E10-E14) หรือลงทะเบียนในคลินิกเบาหวาน',
            'มีรหัสบริการตรวจจอประสาทตา 1B0120 หรือผลการตรวจ Fundus Camera / Opthalmologist exam',
            'ความถี่การรับบริการ: อย่างน้อยปีละ 1 ครั้ง'
        ],
        caution: 'เป็นตัวชี้วัดสำคัญของงบ QOF และการดูแลผู้ป่วยโรคเรื้อรัง (NCD Quality)'
    },
    {
        id: 'foot_screening',
        name: 'คัดกรองสุขภาพเท้าเบาหวาน',
        description: 'บริการตรวจคัดกรองภาวะแทรกซ้อนทางเท้าในผู้ป่วยเบาหวาน ในชุดข้อมูล 43 แฟ้ม',
        claimChannel: '43 แฟ้ม',
        recordingSystem: 'ส่งข้อมูลมาตรฐาน 43 แฟ้ม (HDC/SPECIALPP)',
        claimChannelNote: 'ส่งออกแฟ้ม CHRONICFU; รหัส SPECIALPP สำหรับตรวจเท้ารอยืนยัน (1B0110 เป็นรหัสไวรัสตับอักเสบซี)',
        conditions: [
            'ผู้ป่วยที่ได้รับการวินิจฉัยเป็นโรคเบาหวาน (ICD-10 E10-E14) หรือลงทะเบียนในคลินิกเบาหวาน',
            'มีบันทึกการตรวจสุขภาพเท้า (การตรวจ Monofilament, ชีพจรหลังเท้า, แผลเบาหวาน)',
            'ความถี่การรับบริการ: อย่างน้อยปีละ 1 ครั้ง'
        ],
        caution: 'เป็นตัวชี้วัดคุณภาพบริการเพื่อป้องกันการถูกตัดขาในผู้ป่วยเบาหวาน'
    },
    {
        id: 'cataract',
        name: 'ผ่าตัดต้อกระจก (Cataract)',
        description: 'บริการผ่าตัดต้อกระจกพร้อมใส่เลนส์แก้วตาเทียม (IOL)',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH หรือ e-Claim สปสช. (ระบบลงทะเบียนต้อกระจก Cataract Pre-authorization)',
        conditions: [
            'มีหัตถการ ICD-9 ผ่าตัดต้อกระจก: 13.41 (Phacoemulsification), 13.59 (Extracapsular cataract extraction - ECCE), 13.19/13.2',
            'มีหัตถการใส่เลนส์แก้วตาเทียม ICD-9: 13.71 (Insertion of intraocular lens prosthesis at time of cataract extraction)',
            'มี Diagnosis ต้อกระจก ICD-10 กลุ่ม H25 (Senile cataract) หรือ H26',
            'ขอรหัสอนุมัติ Pre-authorization จากระบบสปสช. ก่อนหรือหลังทำตามเกณฑ์'
        ],
        caution: 'ต้องตรวจสอบการบันทึกตาข้างที่ทำ (Left/Right) ในใบผ่าตัดและการส่งข้อมูล Pre-auth ต้อกระจก'
    },
    {
        id: 'endoscopy',
        name: 'ส่องกล้องระบบทางเดินอาหาร (GI Endoscopy)',
        description: 'บริการส่องกล้องทางเดินอาหารส่วนต้น (EGD/Gastroscopy) และลำไส้ใหญ่ (Colonoscopy)',
        claimChannel: 'FDH/e-Claim',
        recordingSystem: 'FDH หรือ e-Claim ตามระบบ Fast track / Fee Schedule',
        conditions: [
            'หัตถการส่องกล้องลำไส้ใหญ่ Colonoscopy: ICD-9 45.23 (Total colonoscopy), 45.24 (Flexible sigmoidoscopy)',
            'หัตถการส่องกล้องหลอดอาหารและกระเพาะอาหาร: ICD-9 44.13 (Gastroscopy), 42.23 (Esophagoscopy)',
            'กรณีตัดชิ้นเนื้อ (Biopsy): ICD-9 45.25 (Endoscopic biopsy of large intestine) หรือ 44.14 (Endoscopic biopsy of stomach)',
            'กรณีผู้ป่วยผลคัดกรอง Fit Test Positive ให้ระบุรหัสส่งต่อหรือตรวจยืนยันมะเร็งลำไส้ใหญ่'
        ],
        caution: 'ตรวจสอบภาพถ่ายการส่องกล้อง (Endoscopic Photos) และผลพยาธิวิทยา (Pathology Report) ในเวชระเบียน'
    },
];

/** กองทุนผู้ป่วยนอกและส่งเสริมป้องกันโรคที่หน่วยบริการปฐมภูมิ (รพ.สต.) สามารถให้บริการได้ */
export const PCU_ELIGIBLE_FUND_IDS: string[] = [
    'palliative',
    'telemedicine',
    'drugp',
    'herb',
    'knee',
    'preg_test',
    'anc',
    'anc_ultrasound',
    'anc_lab_1',
    'anc_lab_2',
    'anc_dental_exam',
    'anc_dental_clean',
    'postnatal_care',
    'postnatal_supplements',
    'fluoride',
    'fp',
    'contraceptive_pill',
    'condom',
    'cacervix',
    'er_emergency',
    'fpg_screening',
    'cholesterol_screening',
    'anemia_screening',
    'syphilis_screening_male',
    'iron_supplement',
    'ferrokid_child',
    'mental_health_counselling',
    'autism_tdas_screening',
    'hepc',
    'hepb',
    'rehab',
    'ttm_massage',
    'ttm_compress',
    'ttm_steam',
    'ttm_postnatal',
    'fecal_fit_test',
    'ncd_screening',
    'dspm_screening',
    'retinopathy_screening',
    'foot_screening',
];
