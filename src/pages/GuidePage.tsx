import React, { useState } from 'react';
import { FUND_DEFINITIONS } from '../config/fundDefinitions';
import { buildFundOperationalGuide } from '../config/fundOperationalGuideCatalog';
import { formatPalliativeIcd10, PALLIATIVE_DIAGNOSIS_CODE_COUNT, PALLIATIVE_DIAGNOSIS_GROUPS } from '../config/palliativeDiagnosisCatalog';
import { LlmWikiPanel } from '../components/LlmWikiPanel';
import { copyText } from '../utils/copyText';

interface FundGuide {
    id: string;
    title: string;
    description: string;
    conditions: string[];
    codes: string[];
    payment: string;
    icon: string;
    color: string;
    referencePath?: string;
}

const guides: FundGuide[] = [
    {
        id: 'anemia_screening',
        title: 'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก (หญิง 13-24 ปี CBC+Z138 / เด็ก Hb-Hct+Z130 + 13001)',
        description: 'กองทุนคัดกรองโลหิตจางจากการขาดธาตุเหล็กตามช่วงอายุ โดยหญิง 13-24 ปี (ไม่ตั้งครรภ์) ใช้ CBC + Z138 และเด็ก 6-12 เดือน / 3-6 ปี ใช้ Hb/Hct + Z130',
        conditions: [
            'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก หญิงอายุ 13-24 ปี (ไม่ตั้งครรภ์) Lab CBC Diagnosis Z138 ADP 13001',
            'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก อายุ 6-12 เดือน Lab Hb/Hct Diagnosis Z130 ADP 13001',
            'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก อายุ 3-6 ปี Lab Hb/Hct Diagnosis Z130 ADP 13001'
        ],
        codes: ['ADP 13001', 'Lab CBC (หญิง 13-24 ปี ไม่ตั้งครรภ์: Z138)', 'Hb/Hct (6-12 เดือน / 3-6 ปี: Z130)'],
        payment: 'อัตรา หญิง 13-24 ปี (CBC) 65 บาท / เด็ก (Hb/Hct) 30 บาทต่อครั้งต่อช่วงอายุ ตามคู่มือ PPFS ปีงบประมาณ 2569',
        icon: '🩸',
        color: 'var(--danger)'
    },
    {
        id: 'anc_visit',
        title: 'ตรวจครรภ์คุณภาพ (ANC Visit)',
        description: 'คู่มือสำหรับเคสฝากครรภ์และตรวจครรภ์คุณภาพ เพื่อให้ลงรหัสและสิทธิได้ครบในแต่ละ visit',
        conditions: [
            'หญิงตั้งครรภ์ที่มารับบริการฝากครรภ์ตามเกณฑ์',
            'บันทึก ANC ให้ครบตามครั้งที่กำหนดในระบบ',
            'ลงข้อมูลสิทธิ/หัตถการที่เกี่ยวข้องให้ครบก่อนส่งเบิก'
        ],
        codes: ['กลุ่ม ANC / PP&P', 'รหัสโครงการฝากครรภ์และตรวจครรภ์', 'บันทึกใน OPD visit'],
        payment: 'ใช้ตามรายการค่าบริการของ ANC และ Fee Schedule ที่ สปสช. กำหนด',
        icon: '🤰',
        color: 'var(--danger)'
    },
    {
        id: 'anc_ultrasound',
        title: 'ANC Ultrasound',
        description: 'ตรวจความครบของบริการอัลตราซาวด์หญิงตั้งครรภ์ โดยใช้ ADP 30010 เป็นหลักฐานบริการ ไม่ตรวจ xray_head ซ้ำ',
        conditions: [
            'เป็นผู้รับบริการเพศหญิง',
            'มี Diagnosis ฝากครรภ์ Z34 หรือ Z35',
            'มี ADP 30010 ซึ่งถือเป็นหลักฐานบริการ ANC Ultrasound',
            'visit ฝากครรภ์ทั่วไปที่ไม่มี 30010 จะไม่ถูกแจ้งเป็นข้อผิดพลาดของ ANC Ultrasound'
        ],
        codes: ['ICD-10: Z34 / Z35', 'ADP 30010', 'ไม่ตรวจ xray_head'],
        payment: 'ระบบตรวจความครบจาก ADP 30010 ตามรายการบริการที่บันทึกใน visit และไม่บังคับหลักฐานรังสีซ้ำ',
        icon: '📽️',
        color: 'var(--info)'
    },
    {
        id: 'anc_labs',
        title: 'ANC Lab 1 / 2',
        description: 'ใช้เป็นแนวทางเช็กงานแล็บที่เกี่ยวกับ ANC ว่ามีครบตามช่วงอายุครรภ์หรือยัง',
        conditions: [
            'มีรายการตรวจห้องปฏิบัติการในช่วงฝากครรภ์',
            'เชื่อมกับ visit ของ ANC ให้ถูกต้อง',
            'ตรวจว่ารายการแล็บอยู่ในชุดที่โครงการรองรับ'
        ],
        codes: ['ANC Lab 1', 'ANC Lab 2', 'รายการแล็บตามชุดโครงการฝากครรภ์'],
        payment: 'อ้างอิงตามเงื่อนไขงานฝากครรภ์คุณภาพของหน่วยบริการ',
        icon: '🧪',
        color: 'var(--info)'
    },
    {
        id: 'postpartum',
        title: 'ดูแลหลังคลอด (Postpartum)',
        description: 'คู่มือสำหรับงานหลังคลอด เพื่อให้ตรวจพบเคสในช่วงเวลาที่รับบริการต่อเนื่องได้ครบ',
        conditions: [
            'หญิงหลังคลอดภายในช่วงเวลาที่โครงการกำหนด',
            'มี visit ติดตามหลังคลอดหรือหัตถการที่เกี่ยวข้อง',
            'บันทึกสิทธิและรายการบริการต่อเนื่องให้ครบ'
        ],
        codes: ['ICD-10: Z39', 'หลังคลอด 42 วัน', 'PP&P'],
        payment: 'เบิกจ่ายตามแนวทางดูแลหลังคลอดของ สปสช.',
        icon: '👶',
        color: 'var(--secondary)'
    },
    {
        id: 'dm_screening',
        title: 'คัดกรองเบาหวาน',
        description: 'แนวทางคัดกรองเบาหวานกลุ่มเสี่ยง โดยระบบจะนับเข้าเงื่อนไขเมื่อมี ADP 12003 พร้อมผลแล็บ FPG/FBS อยู่ในช่วงอายุ 35-59 ปี ไม่มีประวัติ Dx. เบาหวาน (E100-E149) และเบิกได้ 1 ครั้ง/ปีงบประมาณ',
        conditions: [
            'อายุ 35-59 ปี ตามเกณฑ์คัดกรอง',
            'ไม่มีประวัติ Dx. เบาหวาน E100-E149 ทั้งใน visit ปัจจุบันและประวัติเดิม',
            'ต้องมี ADP code 12003 ใน visit นั้น (เบิกได้ 1 ครั้ง/ปีงบประมาณ)',
            'ต้องมีผลแล็บ FPG / FBS (Fasting Plasma Glucose / Fasting Blood Sugar) ใน visit เดียวกัน',
            'อัตรา 40 บาทเป็นอัตราค่าชดเชย ไม่ใช่เงื่อนไขให้ติดกองทุน',
            'ควรบันทึกผลตรวจและ diagnosis ให้ครบกับ visit ที่เกี่ยวข้อง'
        ],
        codes: ['ADP 12003', 'FPG / FBS', 'ICD-10: Z131 / Z133 / Z136 (ห้ามมี E100-E149)'],
        payment: 'อัตรา 40 บาทต่อครั้ง ตามประกาศ PPFS ปีงบประมาณ 2569',
        icon: '🧁',
        color: 'var(--success)'
    },
    {
        id: 'lipid_screening',
        title: 'คัดกรองหัวใจและหลอดเลือด',
        description: 'ปี 2568: อายุ 45-70 ปี ตรวจทั้ง Total Cholesterol และ HDL พร้อม Dx Z136 และ ADP 12004',
        conditions: [
            'กลุ่มอายุหรือกลุ่มเสี่ยงตามเกณฑ์คัดกรอง',
            'มีผลตรวจ lipid profile ที่เชื่อมกับ visit ถูกต้อง',
            'ลง diagnosis / code ให้ครบก่อนสรุปกองทุน'
        ],
        codes: ['Total Cholesterol', 'HDL', 'Z136', 'ADP 12004'],
        payment: 'ใช้ตาม Fee Schedule และแนวทางคัดกรองของ สปสช.',
        icon: '🫀',
        color: 'var(--warning)'
    },
    {
        id: 'telemedicine',
        title: 'Telemedicine / Telemed',
        description: 'คู่มือการเช็กงานปรึกษาแพทย์ทางไกลและการลงข้อมูลให้ตรงกับ visit / authen ของระบบ',
        conditions: [
            'มีการให้บริการผ่านช่องทางทางไกลตามโครงการ',
            'บันทึกวันเวลา ผู้ให้บริการ และผู้รับบริการให้ครบ',
            'ลงรหัสหรือ tag ของ telemedicine ให้ถูกต้องในระบบ'
        ],
        codes: ['TELMED / Telemedicine', 'บันทึกช่องทางการให้บริการ', 'เชื่อม visit ให้ถูกต้อง'],
        payment: 'เบิกตามหลักเกณฑ์บริการทางไกลของหน่วยบริการ',
        icon: '📡',
        color: 'var(--primary)'
    },
    {
        id: 'er_qa',
        title: 'บริการผู้ป่วยฉุกเฉินคุณภาพ (ER QA)',
        description: 'ค่าบริการสาธารณสุขสำหรับผู้ป่วยฉุกเฉินที่เข้ารับการรักษาในห้องฉุกเฉิน นอกเวลาทำการ หรือเป็นผู้ป่วยฉุกเฉินวิกฤต/เร่งด่วน',
        conditions: [
            'เป็นผู้ป่วยฉุกเฉินวิกฤต (Triage ระดับ 1-2) หรือ ฉุกเฉินเร่งด่วน (Triage ระดับ 3)',
            'ได้รับการรักษาในแผนกฉุกเฉิน (ER)',
            'อาจมีการสังเกตอาการไม่เกิน 24 ชั่วโมง (Observation) ก่อนกลับบ้าน'
        ],
        codes: ['รหัส ICD-10 กลุ่มอุบัติเหตุ/ฉุกเฉิน (เช่น V, W, X, Y)', 'ต้องระบุ Triage Type ในระบบ HOSxP ให้ถูกต้อง'],
        payment: 'เบิกจ่ายตาม Fee Schedule ของ สปสช. (150 - 300 บาท ตามความรุนแรง)',
        icon: '🚑',
        color: 'var(--danger)'
    },
    {
        id: 'chemo',
        title: 'บริการเคมีบำบัดที่บ้าน (Home Chemo)',
        description: 'สนับสนุนการให้ยาเคมีบำบัดที่บ้าน สำหรับผู้ป่วยมะเร็งลำไส้ใหญ่และมะเร็งปอด เพื่อลดความแออัดในโรงพยาบาล',
        conditions: [
            'ผู้ป่วยมะเร็งลำไส้ใหญ่ หรือ มะเร็งปอด ที่แพทย์ประเมินว่าสามารถรับยาที่บ้านได้',
            'ต้องมีการสั่งจ่ายยาผ่านระบบ HOSxP และจัดส่งยาโดยเภสัชกร/พยาบาล'
        ],
        codes: ['ICD-10: C34 (มะเร็งปอด), C18-C20 (มะเร็งลำไส้ใหญ่)', 'Z51.1 (เคมีบำบัด)'],
        payment: 'ชดเชยค่าบริการส่งยาและการพยาบาล 1,000 - 3,000 บาท/ครั้ง',
        icon: '🏠',
        color: 'var(--primary)'
    },
    {
        id: 'hepc',
        title: 'คัดกรองไวรัสตับอักเสบซี (Anti-HCV)',
        description: 'บริการคัดกรองไวรัสตับอักเสบซีสำหรับผู้ที่เกิดก่อน พ.ศ. 2535',
        conditions: [
            'เกิดก่อน พ.ศ. 2535',
            'Diagnosis Z11.5',
            'มี Lab Anti-HCV'
        ],
        codes: ['ICD-10: Z11.5', 'Lab Anti-HCV'],
        payment: 'ใช้ตาม Fee Schedule/ประกาศกองทุนปัจจุบัน',
        icon: '💊',
        color: 'var(--warning)'
    },
    {
        id: 'hepb',
        title: 'คัดกรองไวรัสตับอักเสบบี (HBsAg)',
        description: 'บริการคัดกรองไวรัสตับอักเสบบีสำหรับผู้ที่เกิดก่อน พ.ศ. 2535',
        conditions: [
            'เกิดก่อน พ.ศ. 2535',
            'Diagnosis Z11.5',
            'มี Lab HBsAg'
        ],
        codes: ['ICD-10: Z11.5', 'Lab HBsAg'],
        payment: 'ใช้ตาม Fee Schedule/ประกาศกองทุนปัจจุบัน',
        icon: '🧫',
        color: 'var(--info)'
    },
    {
        id: 'cxr',
        title: 'คัดกรองวัณโรค (CXR-TB)',
        description: 'บริการถ่ายภาพรังสีทรวงอก (CXR) เพื่อค้นหาผู้ป่วยวัณโรคในกลุ่มเสี่ยง',
        conditions: [
            'เป็นกลุ่มเสี่ยง (ผู้สัมผัสร่วมบ้าน, ผู้ป่วย HIV, ผู้ต้องขัง, ผู้สูงอายุมีโรคร่วม)',
            'มีอาการเข้าข่ายวัณโรคปอด (ไอเรื้อรังเกิน 2 สัปดาห์)'
        ],
        codes: ['รหัสหัตถการ CXR: 87.44, 87.49', 'ICD-10: Z20.1, Z11.1'],
        payment: 'จ่ายตาม Fee Schedule: ค่า X-Ray 100-200 บาท / ค่าตรวจเสมหะ 250 บาท',
        icon: '🩻',
        color: 'var(--info)'
    },
    {
        id: 'rehab',
        title: 'ฟื้นฟูสมรรถภาพ (Rehab ระยะกลาง)',
        description: 'การฟื้นฟูสมรรถภาพทางการแพทย์ระยะกลาง (Intermediate Care - IMC) สำหรับผู้ป่วย Stroke, Traumatic Brain Injury, Spinal Cord Injury',
        conditions: [
            'ผู้ป่วยหลังพ้นวิกฤต (ภายใน 6 เดือน)',
            'Barthel Index < 15 วัน เพื่อเริ่มเข้าสู่กระบวนการฟื้นฟูเข้มข้น'
        ],
        codes: ['ICD-10: I60-I64 (Stroke), S06 (TBI), S14, S24, S34 (SCI)', 'ICD-9 หมวด Physical Therapy'],
        payment: 'เหมาจ่ายตามกลุ่มอาการ (ตั้งแต่ 3,000 - 10,000 บาท)',
        icon: '🦽',
        color: 'var(--teal)'
    },
    {
        id: 'crrt',
        title: 'ล้างไตผ่านช่องท้อง (CRRT/CAPD)',
        description: 'บริการทดแทนไต สำหรับผู้ป่วยไตวายเรื้อรังระยะสุดท้าย (ESRD) แบบต่อเนื่อง',
        conditions: [
            'ผู้ป่วยได้รับการวินิจฉัยเป็น ESRD',
            'เข้ารับการล้างไตผ่านช่องท้อง (CAPD, APD) หรือฟอกเลือดวิกฤต (CRRT)'
        ],
        codes: ['ICD-10: N18.5 (ESRD)', 'Z49.0 - Z49.2 (การเตรียมและให้การบำบัดทดแทนไต)'],
        payment: 'จ่ายค่าน้ำยาล้างไต, ค่าอุปกรณ์ส่งถึงบ้าน, และค่าบริการคลินิก 2,500 บาท/เดือน/ราย',
        icon: '🩸',
        color: 'var(--success)'
    },
    {
        id: 'robot',
        title: 'ผ่าตัดด้วยหุ่นยนต์ (Robotic Surgery)',
        description: 'บริการผ่าตัดมะเร็งต่อมลูกหมาก และมะเร็งอื่นๆ ที่ซับซ้อนด้วยหุ่นยนต์ช่วยผ่าตัด (Da Vinci)',
        conditions: [
            'ผู้ป่วยมะเร็งต่อมลูกหมาก (Prostate Cancer) ระยะที่มีข้อบ่งชี้ผ่าตัด',
            'สถานพยาบาลต้องขึ้นทะเบียนผ่านเกณฑ์ สปสช.'
        ],
        codes: ['ICD-10: C61 (Malignant neoplasm of prostate)', 'ICD-9: 60.5 (Radical prostatectomy) + Robotic Assisted (17.4x)'],
        payment: 'ช่วยค่าใช้จ่ายส่วนเพิ่ม ประมาณ 35,000 - 50,000 บาท/ครั้ง',
        icon: '🤖',
        color: 'var(--secondary)'
    },
    {
        id: 'proton',
        title: 'รังสีรักษาด้วยโปรตอน (Proton Therapy)',
        description: 'เทคนิคการฉายรังสีด้วยอนุภาคโปรตอน สำหรับมะเร็งในเด็กและมะเร็งสมองที่ต้องการความแม่นยำสูง',
        conditions: [
            'ผู้ป่วยมะเร็งสมองเด็ก หรือ มะเร็งที่ติดกับอวัยวะสำคัญที่รังสีปกติอาจทำลายได้',
            'แพทย์เฉพาะทางประเมินและอนุมัติ'
        ],
        codes: ['ICD-10 หมวดมะเร็ง (C00-C97)', 'รหัสหัตถการฉายรังสีโปรตอน'],
        payment: 'เบิกจ่ายตามจริงแต่ไม่เกินเพดานที่ สปสช. กำหนด (ราคาสูงมาก)',
        icon: '☢️',
        color: 'var(--slate)'
    },
    {
        id: 'op_anywhere',
        title: 'บริการปฐมภูมิไปที่ไหนก็ได้ (OP Anywhere)',
        description: 'ผู้มีสิทธิบัตรทองสามารถเข้ารับบริการปฐมภูมิที่หน่วยบริการใดก็ได้ ไม่ต้องใช้ใบส่งตัว',
        conditions: [
            'เข้ารับบริการเป็นผู้ป่วยนอก (OPD)',
            'ไม่ใช่กรณีฉุกเฉินวิกฤต (ถ้าฉุกเฉินจะเป็น UCEP)'
        ],
        codes: ['รหัสโครงการตรวจ OP Anywhere', 'เช็คระบบ Authentication (เช่น เสียบบัตรปชช.)'],
        payment: 'เบิกจ่ายข้ามเขตตาม Fee Schedule ของ สปสช. (ส่วนใหญ่จ่ายเหมาหัวละ 100-150 บาท)',
        icon: '🏥',
        color: 'var(--text-primary)'
    },
    {
        id: 'palliative',
        title: 'ดูแลประคับประคอง (Palliative Care)',
        description: `คู่มือตรวจ Palliative Care พร้อมบัญชีโรคที่เข้าเกณฑ์ ${PALLIATIVE_DIAGNOSIS_CODE_COUNT} รหัส แบ่งเป็น ${PALLIATIVE_DIAGNOSIS_GROUPS.length} กลุ่ม`,
        conditions: [
            'สิทธิ UCS และโรคหลักอยู่ในบัญชี ICD-10 ที่กำหนด',
            'บันทึก Z51.5 สำหรับ Palliative Care',
            'กรณี Advance care planning ให้บันทึก Z71.8 คู่กับ Z51.5',
            'มี ADP 30001 หรือ Cons01 หรือ Eva001',
            'หน้ารายกองทุนแสดง Diag หลักของผู้ป่วยเพื่อช่วยตรวจสอบก่อนส่งเบิก'
        ],
        codes: ['ICD-10: Z51.5', 'ICD-10: Z71.8 (ใช้คู่ Z51.5)', 'ADP 30001 / Cons01 / Eva001', `${PALLIATIVE_DIAGNOSIS_CODE_COUNT} รหัสโรคที่เข้าเกณฑ์`],
        payment: 'ตรวจสอบช่องทาง FDH/e-Claim และ Fee Schedule ล่าสุดก่อนส่งเบิก',
        icon: '🕊️',
        color: 'var(--slate)'
    },
    {
        id: 'line_automation',
        title: 'การแจ้งเตือน LINE อัตโนมัติ',
        description: 'สรุปงานตรวจสอบที่ระบบส่งอัตโนมัติ เพื่อให้หน้าเว็บและข้อความ LINE ใช้เงื่อนไขเดียวกัน',
        conditions: [
            'เวลา 11.00 น. ตรวจนัดหมายวันพรุ่งนี้ที่มี HN ซ้ำในตาราง oapp',
            'เวลา 15.00 น. ส่งรายงานข้อผิดพลาดรายกองทุน/43 แฟ้ม เฉพาะข้อมูลภายในวัน',
            'เวลา 15.00 น. ส่งภาพรวมงานประจำวันเป็นจำนวนผู้รับบริการ',
            'ไม่ส่งรายงานคัดกรองไวรัสตับอักเสบบี/ซีที่ยังจัดทำไม่เสร็จ',
            'ไม่ส่งแจ้งเตือนคัดกรอง Latent TB ซึ่งใช้ช่องทาง NTIP/TB Data Hub'
        ],
        codes: ['11.00 นัดซ้ำ', '15.00 รายกองทุน', '15.00 ภาพรวม', 'ยกเว้น NTIP/TB Data Hub'],
        payment: 'เป็นระบบช่วยตรวจสอบก่อนส่งเบิก ไม่ใช่ผลอนุมัติการจ่ายจากกองทุน',
        icon: '🔔',
        color: 'var(--warning)'
    },
    {
        id: 'thalassemia',
        title: 'ผู้ป่วยธาลัสซีเมีย (Thalassemia)',
        description: 'กองทุนเฉพาะสำหรับการดูแลรักษาผู้ป่วยโรคโลหิตจางธาลัสซีเมียชนิดรุนแรง',
        conditions: [
            'มีประวัติและอาการเข้าข่ายโรคธาลัสซีเมียชนิดรุนแรง (Severe Thalassemia)',
            'ต้องได้รับเลือด (Blood transfusion) หรือยาขับเหล็ก (Iron chelator) เป็นประจำ'
        ],
        codes: ['ICD-10: D56 (Thalassaemia)'],
        payment: 'ชดเชยค่ายาขับเหล็กแบบเหมาจ่าย และค่าตรวจทางห้องปฏิบัติการพิเศษ',
        icon: '🧬',
        color: 'var(--primary)'
    },
    {
        id: 'hiv_arv',
        title: 'ผู้ป่วยเอชไอวี/เอดส์ (NAP / ARV)',
        description: 'บริการดูแลรักษาผู้ติดเชื้อเอชไอวีและผู้ป่วยเอดส์ (National AIDS Program)',
        conditions: [
            'ผลตรวจเลือดพบเชื้อ HIV (Anti-HIV Positive)',
            'รับประทานยาต้านไวรัส (ARV) อย่างต่อเนื่องและตรวจ CD4 / Viral Load'
        ],
        codes: ['ICD-10: Z21 (Asymptomatic HIV), B20-B24 (HIV disease)'],
        payment: 'สนับสนุนยา ARV จากองค์การเภสัชกรรม และชดเชยค่าตรวจ CD4/VL ตามเกณฑ์',
        icon: '🎗️',
        color: 'var(--red-500)'
    },
    {
        id: 'tb',
        title: 'วัณโรคปอด (Tuberculosis - DOTS)',
        description: 'บริการควบคุมและรักษาวัณโรคด้วยระบบ Short-course (DOTS)',
        conditions: [
            'ได้รับการวินิจฉัยว่าเป็นวัณโรค และขึ้นทะเบียนการรักษา',
            'ต้องมีผู้พี่เลี้ยง (DOT) กำกับการกินยาตลอดคอร์ส 6 เดือน'
        ],
        codes: ['ICD-10: A15, A16 (Respiratory tuberculosis)'],
        payment: 'เบิกจ่ายค่ารักษาและสนับสนุนยาวัณโรค (TB Drugs) ตลอดคอร์ส',
        icon: '🫁',
        color: 'var(--teal)'
    },
    {
        id: 'psychiatric',
        title: 'ผู้ป่วยจิตเวชเรื้อรัง (Psychiatric Care)',
        description: 'การดูแลระยะยาวสำหรับผู้ป่วยจิตเวช เช่น โรคจิตเภท (Schizophrenia) ในชุมชน',
        conditions: [
            'ได้รับการวินิจฉัยว่าเป็นโรคจิตเภท หรือจิตเวชเรื้อรัง',
            'ต้องมีการติดตามต่อเนื่อง (Continuous care) และรับยาจิตเวชสม่ำเสมอ'
        ],
        codes: ['ICD-10: F20 (Schizophrenia), F20-F29 (Schizophrenia, schizotypal and delusional disorders)'],
        payment: 'รับยาจิตเวชแบบผู้ป่วยนอก และเบิกจ่ายระบบสุขภาพชุมชน (Community Health)',
        icon: '🧠',
        color: 'var(--info)'
    },
    {
        id: 'drug_delivery',
        title: 'ส่งยาไปรษณีย์ / รับยาที่บ้าน',
        description: 'แนวทางสำหรับผู้ป่วยที่รับยาต่อเนื่องและสามารถส่งยาไปให้ที่บ้านได้ เพื่อลดการมารับยาซ้ำ',
        conditions: [
            'ผู้ป่วยอยู่ในกลุ่มที่หน่วยบริการอนุมัติให้ส่งยาได้',
            'มีการบันทึกชื่อผู้รับยา ที่อยู่ และช่องทางรับยาให้ครบ',
            'เชื่อมกับ visit / prescription ให้ถูกต้อง'
        ],
        codes: ['ส่งยาไปรษณีย์', 'รับยาที่บ้าน', 'ติดตามเลขพัสดุหรือช่องทางส่งยา'],
        payment: 'อ้างอิงค่าบริการส่งยาและหลักเกณฑ์ของโครงการ',
        icon: '📦',
        color: 'var(--secondary)'
    },
    {
        id: 'cervical_screening',
        title: 'คัดกรองมะเร็งปากมดลูก',
        description: 'คู่มือช่วยตรวจเคสที่มักลืมลงรหัสคัดกรองมะเร็งปากมดลูก ให้เห็นเงื่อนไขและรายการที่ต้องมีครบก่อนส่ง',
        conditions: [
            'ผู้รับบริการอยู่ในช่วงอายุและเกณฑ์ที่โครงการกำหนด',
            'มีผลตรวจคัดกรองที่เชื่อมกับ visit ถูกต้อง',
            'บันทึกผลและรหัสโครงการให้ครบก่อนสรุปส่งเบิก'
        ],
        codes: ['Pap smear', 'HPV DNA test', 'คัดกรองมะเร็งปากมดลูก'],
        payment: 'อ้างอิงตามประกาศและ Fee Schedule ของ สปสช. ที่หน่วยบริการใช้จริง',
        icon: '🎗️',
        color: 'var(--danger)'
    },
    {
        id: 'family_planning',
        title: 'วางแผนครอบครัว (FP)',
        description: 'แนวทางตรวจเคสคุมกำเนิดและบริการวางแผนครอบครัวให้ครบก่อนส่งเบิก',
        conditions: [
            'เป็นบริการวางแผนครอบครัวตามเกณฑ์ของหน่วยบริการ',
            'มีบันทึกหัตถการและชนิดบริการครบ',
            'เชื่อมกับสิทธิและวันที่รับบริการให้ถูกต้อง'
        ],
        codes: ['FP', 'วางแผนครอบครัว', 'บริการคุมกำเนิด'],
        payment: 'เบิกจ่ายตามโครงการวางแผนครอบครัวของ สปสช.',
        icon: '👨‍👩‍👧',
        color: 'var(--primary)'
    },
    {
        id: 'fp_pills',
        title: 'ยาคุมกำเนิด (FP)',
        description: 'ใช้กับงานจ่ายยาคุมและติดตามผู้ใช้ยาคุมกำเนิดต่อเนื่องในระบบ',
        conditions: [
            'มีคำสั่งยาหรือบันทึกจ่ายยาคุมครบ',
            'บันทึกการให้คำปรึกษา/ติดตามตามรอบบริการ',
            'ข้อมูล visit และรายการยาเชื่อมกันถูกต้อง'
        ],
        codes: ['ยาคุมกำเนิด', 'FP pill', 'บริการต่อเนื่อง'],
        payment: 'ยึดตามแนวทางบริการคุมกำเนิดของหน่วยบริการ',
        icon: '💊',
        color: 'var(--warning)'
    },
    {
        id: 'fluoride',
        title: 'เคลือบฟลูออไรด์',
        description: 'แนวทางตรวจงานเคลือบฟลูออไรด์สำหรับเด็กและกลุ่มเป้าหมายตามเกณฑ์',
        conditions: [
            'ผู้รับบริการอยู่ในกลุ่มอายุที่โครงการกำหนด',
            'มีการบันทึกรหัสหัตถการหรือบริการเคลือบฟลูออไรด์',
            'เชื่อม visit และสิทธิถูกต้องก่อนส่ง'
        ],
        codes: ['Fluoride varnish', 'เคลือบฟลูออไรด์', 'เด็กเล็ก / กลุ่มเป้าหมาย'],
        payment: 'เบิกตามมาตรฐานบริการส่งเสริมป้องกันของ สปสช.',
        icon: '🦷',
        color: 'var(--info)'
    },
    {
        id: 'thai_herb',
        title: 'สมุนไพร / ยาไทย',
        description: 'คู่มือดูรายการสมุนไพรและยาไทยที่ต้องลงให้ครบก่อนส่งเบิก',
        conditions: [
            'รายการยา/สมุนไพรอยู่ในบัญชีที่หน่วยบริการใช้งาน',
            'มีรหัสรายการและคำสั่งใช้ยาถูกต้อง',
            'บันทึกวันจ่ายและผู้รับบริการให้ครบ'
        ],
        codes: ['สมุนไพรไทย', 'ยาแผนไทย', 'รายการเวชภัณฑ์ที่เกี่ยวข้อง'],
        payment: 'ชดเชยตามรายการและเกณฑ์สมุนไพรของหน่วยบริการ',
        icon: '🌿',
        color: 'var(--success)'
    },
    {
        id: 'clopidogrel',
        title: 'Clopidogrel',
        description: 'ใช้ช่วยตรวจเคสยาที่มักต้องผูกกับสิทธิ/โรคเรื้อรัง และดูว่ามีข้อมูลครบก่อนส่งหรือยัง',
        conditions: [
            'มีคำสั่งยาหรือรายการจ่าย Clopidogrel จริง',
            'เชื่อมกับโรคหัวใจ/หลอดเลือดหรือข้อบ่งชี้ที่ระบบรองรับ',
            'บันทึกข้อมูลการจ่ายและวันที่บริการครบ'
        ],
        codes: ['Clopidogrel', 'ยาต้านเกล็ดเลือด', 'โรคหัวใจ/หลอดเลือด'],
        payment: 'ตรวจสอบตามบัญชียาและแนวทางเบิกของโรงพยาบาล',
        icon: '🫀',
        color: 'var(--slate)'
    },
    {
        id: 'ipd_audit',
        title: 'มาตรฐานการตรวจสอบภายใน (IPD Pre-Audit)',
        description: 'เกณฑ์ความเสี่ยงเบื้องต้นสำหรับการตรวจสอบชาร์ตผู้ป่วยใน ก่อนส่งเบิก 16 แฟ้ม เพื่อลดการถูกเรียกเงินคืน (Denial) และเพิ่ม RW',
        conditions: [
            'Principal Diagnosis (PDx): ต้องระบุโรคหลักที่รักษาระหว่าง Admit (ห้ามว่าง)',
            'RW vs LOS: กรณีวันนอนนาน (> 10 วัน) แต่ RW ต่ำ (< 0.8) เสี่ยงต่อการลืมลงภาวะแทรกซ้อน (CC/MCC)',
            'Procedure Audit: กรณีมีการผ่าตัด (OR) แต่ RW ไม่ขึ้น หรือไม่ได้ลงรหัส ICD-9',
            'Complications (CC): ตรวจสอบผล Lab/บันทึกพยาบาล เพื่อหารหัสโรคแทรกซ้อนที่อาจเพิ่มนํ้าหนักสัมพัทธ์ (RW)'
        ],
        codes: ['เกณฑ์ DRG Ver 6.3 / 7.0', 'ระบบ Auto-Flag ในหน้า IPD Monitoring'],
        payment: 'ช่วยป้องกันการติด C (Coding Error) และลดความเสี่ยงจากการสุ่มตรวจของ สปสช.',
        icon: '🛡️',
        color: 'var(--warning)',
        referencePath: 'D:/myvale/myVale/FDHChecker/funds/36_ipd_pre_audit.md'
    }
];

const ChecklistBlock: React.FC<{ title: string; items: string[]; color: string; background: string }> = ({ title, items, color, background }) => (
    <div style={{ padding: 11, borderRadius: 9, background, borderLeft: `3px solid ${color}` }}>
        <div style={{ fontSize: 11, fontWeight: 800, color, marginBottom: 6 }}>{title}</div>
        {items.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, color: '#334155', fontSize: 11, lineHeight: 1.55 }}>
                {items.map((item) => <li key={item}>{item}</li>)}
            </ul>
        ) : (
            <div style={{ color: '#64748b', fontSize: 11 }}>ตรวจสอบตามประกาศกองทุนล่าสุด</div>
        )}
    </div>
);

export const GuidePage: React.FC = () => {
    const [searchTerm, setSearchTerm] = useState('');
    const [copiedPathGuideId, setCopiedPathGuideId] = useState<string | null>(null);
    const [activeSection, setActiveSection] = useState<'guides' | 'wiki'>('guides');

    const copyReferencePath = async (guideId: string, path: string) => {
        if (!await copyText(path)) {
            alert('คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วกด Ctrl+C');
            return;
        }
        setCopiedPathGuideId(guideId);
        window.setTimeout(() => setCopiedPathGuideId((current) => current === guideId ? null : current), 1500);
    };

    const normalizedSearchTerm = searchTerm.trim().replaceAll('.', '').toLowerCase();
    const operationalGuides = FUND_DEFINITIONS.map(buildFundOperationalGuide);
    const filteredOperationalGuides = operationalGuides.filter((guide) => {
        const searchableText = [
            guide.name,
            guide.description,
            guide.claimChannel,
            guide.recordingSystem,
            ...guide.requiredData,
            ...guide.diagnosisRequirements,
            ...guide.passConditions,
            ...guide.recordingSteps,
            ...guide.manualChecks,
            ...guide.commonErrors,
        ].filter(Boolean).join(' ').replaceAll('.', '').toLowerCase();
        if (searchableText.includes(normalizedSearchTerm)) return true;
        return guide.id === 'palliative' && PALLIATIVE_DIAGNOSIS_GROUPS.some((group) =>
            group.codes.some((code) => code.toLowerCase().includes(normalizedSearchTerm))
        );
    });
    const filteredGuides = guides.filter(g => {
        const regularText = [g.title, g.description, ...g.conditions, ...g.codes].join(' ').replaceAll('.', '').toLowerCase();
        if (regularText.includes(normalizedSearchTerm)) return true;
        return g.id === 'palliative' && PALLIATIVE_DIAGNOSIS_GROUPS.some((group) =>
            group.codes.some((code) => code.toLowerCase().includes(normalizedSearchTerm))
        );
    });

    return (
        <div className="page-container" style={{ padding: '0 16px' }}>
            <div className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                    <h1 className="page-title">📚 คู่มือการใช้งานและเงื่อนไขกองทุน (Knowledge Base)</h1>
                    <p className="page-subtitle">คู่มือการใช้งานระบบ FDH Checker, รหัส Diag, ข้อมูลที่ต้องคีย์ และเงื่อนไขการพิมพ์รายงานบัญชีลูกหนี้สิทธิ์</p>
                    <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} role="tablist" aria-label="หมวดคู่มือและคลังความรู้">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeSection === 'guides'}
                            className={`btn btn-sm ${activeSection === 'guides' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setActiveSection('guides')}
                            style={{ padding: '7px 14px', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}
                        >
                            📖 คู่มือกองทุน &amp; Checklist
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeSection === 'wiki'}
                            className={`btn btn-sm ${activeSection === 'wiki' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setActiveSection('wiki')}
                            style={{ padding: '7px 14px', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}
                        >
                            🧠 คลังความรู้ AI (LLM Wiki)
                        </button>
                    </div>
                    {activeSection === 'guides' && (
                    <>
                    <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <a
                            href="/manual_menu.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-primary btn-sm"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', padding: '6px 14px', borderRadius: 6, fontWeight: 700 }}
                        >
                            📗 คู่มือใช้งานทุกเมนู
                        </a>
                        <a
                            href="/manual_system_overview.html?v=20260930"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-primary btn-sm"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', padding: '6px 14px', borderRadius: 6, fontWeight: 700 }}
                        >
                            📘 เปิดคู่มือทั้งระบบในแท็บใหม่
                        </a>
                        <a
                            href="/manual_system_overview.pdf?v=20260930"
                            download="FDH-Checker-คู่มือทั้งระบบ.pdf"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-success btn-sm"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', padding: '6px 14px', borderRadius: 6, fontWeight: 700 }}
                        >
                            📄 ดาวน์โหลดคู่มือทั้งระบบ (PDF A4)
                        </a>
                        <a
                            href="/manual_accounts_receivable.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-secondary btn-sm"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', padding: '6px 14px', borderRadius: 6 }}
                        >
                            💼 คู่มือเฉพาะบัญชีลูกหนี้ 5 รายงาน
                        </a>
                    </div>
                    <p style={{ margin: '12px 0', color: 'var(--text-secondary)', fontSize: 13 }}>
                        ฉบับ 22 กันยายน 2569 · 42 หน้า · 32 บท ครบ 44 เมนู ตั้งแต่ติดตั้งและตั้งค่าโรงพยาบาล งาน OPD/IPD ส่งเคลม ลูกหนี้ รายงาน จนถึงอัปเดต สำรองและกู้คืนระบบ
                    </p>
                    <details className="card" style={{ marginTop: 12 }}>
                        <summary style={{ padding: 16, cursor: 'pointer', fontWeight: 700, color: 'var(--primary)' }}>
                            อ่านคู่มือทั้งระบบในหน้านี้
                        </summary>
                        <iframe
                            title="คู่มือ FDH Checker ทั้งระบบ 32 บท"
                            src="/manual_system_overview.html?v=20260930"
                            loading="lazy"
                            style={{ width: '100%', height: '75vh', minHeight: 400, border: 0 }}
                        />
                    </details>
                    </>
                    )}
                </div>
                {activeSection === 'guides' && (
                <div style={{ maxWidth: 400 }}>
                    <div style={{ position: 'relative' }}>
                        <span style={{ position: 'absolute', left: 12, top: 10, fontSize: 14 }}>🔍</span>
                        <input
                            type="text"
                            className="form-control"
                            placeholder="ค้นหากองทุน, รหัสโรค, อาการ..."
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            style={{ paddingLeft: 36, width: '100%' }}
                        />
                    </div>
                </div>
                )}
            </div>

            {activeSection === 'wiki' ? (
                <LlmWikiPanel />
            ) : (
            <>
            <section style={{ marginBottom: 28 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
                    <div>
                        <h2 style={{ margin: 0, color: 'var(--primary)', fontSize: 20 }}>✅ Checklist ก่อนส่งเบิกทุกกองทุน</h2>
                        <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>Diag • ข้อมูลที่ต้องคีย์ • ขั้นตอนบันทึก • เงื่อนไขที่ต้องผ่าน • หลักฐานประกอบ</p>
                    </div>
                    <span className="badge badge-primary" style={{ padding: '7px 12px', fontSize: 12 }}>
                        แสดง {filteredOperationalGuides.length} / {operationalGuides.length} กองทุน
                    </span>
                </div>
                <div style={{ padding: 12, marginBottom: 12, borderRadius: 8, background: '#fffbeb', color: '#92400e', fontSize: 12, lineHeight: 1.6 }}>
                    <strong>อ่านก่อนคีย์:</strong> ลง Diag และบริการตามเวชระเบียนจริงเท่านั้น รหัส ICD-10, ICD-9, ICD10TM และ ADP เป็นคนละช่องข้อมูล เครื่องหมาย “หรือ” ให้เลือกตามบริการ ส่วน “และ/คู่กับ” ต้องครบทั้งคู่
                    <br />สถานะ “สมบูรณ์” หมายถึงผ่านเฉพาะข้อมูลที่โปรแกรมตรวจได้ ยังต้องตรวจเอกสาร ความถี่ สิทธิ และผลตอบรับของกองทุน ไม่ใช่ผลอนุมัติจ่าย
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 12 }}>
                    {filteredOperationalGuides.map((guide) => (
                        <details key={guide.id} className="card" style={{ overflow: 'hidden', borderLeft: '4px solid var(--primary)' }}>
                            <summary style={{ cursor: 'pointer', padding: 16, listStylePosition: 'inside' }}>
                                <span style={{ fontWeight: 800, color: 'var(--primary)', fontSize: 15 }}>{guide.name}</span>
                                <span style={{ display: 'inline-block', marginLeft: 8, padding: '2px 7px', borderRadius: 999, background: '#eef2ff', color: '#4338ca', fontSize: 10, fontWeight: 700 }}>
                                    {guide.claimChannel || 'ตรวจสอบช่องทาง'}
                                </span>
                                <div style={{ margin: '5px 0 0 20px', color: 'var(--text-secondary)', fontSize: 11 }}>{guide.description}</div>
                            </summary>
                            <div style={{ padding: '0 16px 16px', display: 'grid', gap: 10 }}>
                                <ChecklistBlock title="🩺 ต้องใช้ Diag อะไร / คู่รหัสที่ต้องมี" items={guide.diagnosisRequirements} color="#9d174d" background="#fdf2f8" />
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
                                    <ChecklistBlock title="📝 ข้อมูลที่ต้องกรอก/ต้องมี" items={guide.requiredData} color="#2563eb" background="#eff6ff" />
                                    <ChecklistBlock title="✅ เงื่อนไขรายการที่ต้องผ่าน" items={guide.passConditions} color="#7c3aed" background="#f5f3ff" />
                                    <ChecklistBlock title="👀 เจ้าหน้าที่ต้องตรวจ" items={guide.manualChecks} color="#047857" background="#ecfdf5" />
                                    <ChecklistBlock title="⚠️ ข้อผิดพลาดที่พบบ่อย" items={guide.commonErrors} color="#c2410c" background="#fff7ed" />
                                </div>
                                <div style={{ padding: 11, borderRadius: 9, background: 'var(--surface-2)', fontSize: 12, lineHeight: 1.6 }}>
                                    <strong>⌨️ คีย์ที่ไหน / ทำตามลำดับ</strong>
                                    <ol style={{ margin: '6px 0 0', paddingLeft: 20 }}>{guide.recordingSteps.map((step) => <li key={step}>{step}</li>)}</ol>
                                </div>
                                {guide.caution && (
                                    <div style={{ padding: '9px 11px', borderRadius: 8, border: '1px solid #fbbf24', background: '#fffbeb', color: '#92400e', fontSize: 11, lineHeight: 1.5 }}>
                                        <strong>ข้อควรระวัง:</strong> {guide.caution}
                                    </div>
                                )}
                                <div style={{ padding: '9px 11px', borderRadius: 8, background: '#f0fdf4', border: '1px solid #86efac', color: '#166534', fontSize: 11, lineHeight: 1.5 }}>
                                    <strong>พร้อมส่งเมื่อ:</strong> ข้อมูลที่ต้องคีย์และเงื่อนไขรายการครบ ตรวจหลักฐานจริงและสิทธิ/Authen ตามช่องทางแล้ว ไม่มีข้อมูลผิด VN/วันหรือรายการซ้ำ กรณีจับคู่ข้ามวันต้องมีหลักฐานเชื่อมโยงตามเกณฑ์ หลังส่งให้ตรวจผลรับข้อมูล/รายการปฏิเสธและติดตามการจ่ายอีกครั้ง
                                </div>
                            </div>
                        </details>
                    ))}
                </div>
                {filteredOperationalGuides.length === 0 && (
                    <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>ไม่พบ Checklist กองทุนที่ตรงกับคำค้นหา</div>
                )}
            </section>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 12px' }}>
                <h2 style={{ margin: 0, color: 'var(--primary)', fontSize: 20 }}>📖 บทความและคำอธิบายเพิ่มเติม</h2>
                <span className="badge">{filteredGuides.length} รายการ</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 20 }}>
                {filteredGuides.map(guide => (
                    <div key={guide.id} className="card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ padding: 20, borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                            <div style={{ fontSize: 32, background: guide.color + '1A', width: 60, height: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 12 }}>
                                {guide.icon}
                            </div>
                            <div>
                                <h3 style={{ margin: '0 0 6px 0', fontSize: 17, color: 'var(--primary)', lineHeight: 1.3 }}>{guide.title}</h3>
                                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                    {guide.description}
                                </p>
                            </div>
                        </div>
                        <div style={{ padding: 20, flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
                            <div>
                                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>✓ จุดเน้น / เงื่อนไขเบิก (Conditions)</div>
                                <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                                    {guide.conditions.map((c, i) => <li key={i}>{c}</li>)}
                                </ul>
                            </div>
                            <div style={{ background: 'var(--surface-2)', padding: 12, borderRadius: 8 }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>👩🏻‍⚕️ รหัสโรค/หัตถการที่เกี่ยวข้อง (ICD)</div>
                                <div style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {guide.codes.map((code, i) => (
                                        <span key={i} style={{ background: '#fff', border: '1px solid var(--border)', padding: '2px 8px', borderRadius: 4 }}>{code}</span>
                                    ))}
                                </div>
                            </div>
                            {guide.id === 'palliative' && (
                                <div style={{ padding: 12, borderRadius: 10, border: '1px solid #c7d2fe', background: '#f8fafc' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                                        <div style={{ fontSize: 12, fontWeight: 800, color: '#312e81' }}>📚 บัญชีโรค Palliative Care</div>
                                        <span style={{ fontSize: 11, fontWeight: 700, color: '#4338ca' }}>{PALLIATIVE_DIAGNOSIS_GROUPS.length} กลุ่ม • {PALLIATIVE_DIAGNOSIS_CODE_COUNT} รหัส</span>
                                    </div>
                                    <div style={{ display: 'grid', gap: 6 }}>
                                        {PALLIATIVE_DIAGNOSIS_GROUPS.map((group) => (
                                            <details key={group.id} open={group.codes.length <= 5} style={{ border: `1px solid ${group.accent}33`, borderLeft: `3px solid ${group.accent}`, borderRadius: 7, background: group.background }}>
                                                <summary style={{ cursor: 'pointer', padding: '7px 9px', color: group.accent, fontWeight: 700, fontSize: 11 }}>
                                                    {group.title} ({group.codes.length} รหัส)
                                                </summary>
                                                <div style={{ padding: '0 9px 9px' }}>
                                                    <div style={{ fontSize: 11, color: '#64748b', marginBottom: 6 }}>{group.summary}</div>
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: group.codes.length > 40 ? 170 : 'none', overflowY: group.codes.length > 40 ? 'auto' : 'visible' }}>
                                                        {group.codes.map((code) => (
                                                            <span key={code} style={{ padding: '2px 6px', borderRadius: 5, border: `1px solid ${group.accent}44`, background: '#fff', fontFamily: 'monospace', fontSize: 10, fontWeight: 700 }}>
                                                                {formatPalliativeIcd10(code)}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            </details>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {guide.referencePath && (
                                <div style={{ background: 'rgba(37, 99, 235, 0.06)', border: '1px solid rgba(37, 99, 235, 0.18)', padding: 12, borderRadius: 8 }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary)', marginBottom: 6 }}>📚 Vale Reference</div>
                                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', wordBreak: 'break-all', marginBottom: 8 }}>{guide.referencePath}</div>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => copyReferencePath(guide.id, guide.referencePath!)}
                                        style={{ border: '1px solid var(--border)', background: '#fff', color: 'var(--primary)', padding: '4px 10px', borderRadius: 6, cursor: 'pointer' }}
                                    >
                                        {copiedPathGuideId === guide.id ? 'Copied path' : 'Copy path'}
                                    </button>
                                </div>
                            )}
                        </div>
                        <div style={{ padding: '12px 20px', background: 'rgba(16, 185, 129, 0.05)', borderTop: '1px solid rgba(16, 185, 129, 0.1)', color: 'var(--success)', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                            <span>💰</span>
                            <span style={{ lineHeight: 1.4 }}>{guide.payment}</span>
                        </div>
                    </div>
                ))}
            </div>

            {filteredGuides.length === 0 && (
                <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)' }}>
                    <div style={{ fontSize: 40, marginBottom: 16 }}>📭</div>
                    <h3>ไม่พบข้อมูลเงื่อนไขกองทุนที่ค้นหา</h3>
                    <p>ลองเปลี่ยนคำค้นหาเป็นชื่อโรค, ตัวย่อ (เช่น CXR, HepC) หรือ รหัส ICD-10 (เช่น C34)</p>
                </div>
            )}
            </>
            )}
        </div>
    );
};
