---
id: claim-channels
title: "การจำแนกช่องทางเบิกจ่าย (Claim Channel Classification)"
category: claims
summary: "เกณฑ์การจำแนกช่องทางเบิกจ่ายหลักของ FDH Checker ได้แก่ FDH/e-Claim, 43 แฟ้ม, MOPH Claim, KTB และ NTIP/TB Data Hub"
tags: ["claim-channel", "fdh", "e-claim", "43-files", "moph-claim", "ktb", "ntip"]
sources: ["knowlage/CLAIM_CHANNEL_CLASSIFICATION.md", "docs/FULL_SYSTEM_MANUAL.md"]
updated_at: "2026-12-08"
---

# การจำแนกช่องทางเบิกจ่าย (Claim Channel Classification)

เป้าหมายหลักของการจำแนกช่องทางเบิกจ่ายคือการแยกให้ชัดเจนว่าบริการแต่ละประเภทต้อง **เบิกหรือบันทึกผ่านระบบใด** ก่อนตั้ง rule, หัวบัญชี หรือหน้าตรวจสอบใน FDH Checker

## ช่องทางเบิกจ่ายหลัก

| ช่องทาง | ใช้เมื่อ | ตัวอย่างข้อมูลที่ต้องตรวจ |
| :--- | :--- | :--- |
| **FDH / e-Claim** | รายการที่ส่งเบิกผ่าน FDH หรือ e-Claim ตามประกาศ สปสช. | สิทธิ, Authen/Claim Code, ADP, ICD, ราคา, visit/AN/VN |
| **43 แฟ้ม** | รายการที่ไม่ใช่กองทุนพิเศษแบบ ADP แต่ใช้ความครบของข้อมูลมาตรฐาน 43 แฟ้ม | Dx, procedure, service date, person/visit linkage |
| **MOPH Claim** | รายการที่ส่ง API MOPH Claim โดยตรง | token, authencode, endpoint, payload, lab/vaccine result |
| **KTB** | บริการ PPFS ที่ประกาศให้บันทึกผ่าน Krungthai Digital Health Platform | eligibility, lab/service result, rate, frequency |
| **NTIP / TB Data Hub** | รายการวัณโรค / Latent TB ตามประกาศ | IGRA, specimen, TB screening/treatment data |
| **อื่นๆ** | รายการเฉพาะที่มีระบบกลางหรือ approval workflow แยก | approval, registration, special dataset |

## การจับคู่บริการหลักกับช่องทางเบิกจ่าย

| บริการ / หน้าตรวจสอบ | ช่องทางหลัก | หมายเหตุสำคัญ |
| :--- | :--- | :--- |
| ตรวจสอบและส่งออก FDH | FDH / e-Claim | ใช้สำหรับรายการ claim/export 16 แฟ้ม, [[claims/fds-v3-2569|FDS v3]] และตรวจสถานะ FDH |
| MOPH DMHT Lab | MOPH Claim | endpoint `dmht`, ใช้ผล HbA1C / Potassium / Creatinine |
| MOPH Vaccine EPI/dT/HPV/aP | MOPH Claim | endpoint `epi` / `dt`, ตรวจ lot / dose / expire / vaccine code |
| พอกเข่า | 43 แฟ้ม | อายุ 40 ปีขึ้นไป, Dx ทั้ง `M17` และ `U57.53`, หัตถการพอกเข่า; **ไม่ใช่กองทุนพิเศษ ADP** |
| Hepatitis C | KTB | เกิดก่อน พ.ศ. 2535, Dx `Z11.5`, lab Anti-HCV (ตั้งแต่ 1 มิ.ย. 2568 บันทึกผ่าน KTB) |
| Hepatitis B | KTB | เกิดก่อน พ.ศ. 2535, Dx `Z11.5`, lab HBsAg |
| ซิฟิลิสประชาชนทั่วไปเพศชาย | KTB | lab Treponema/Syphilis/RPR/VDRL/TPHA/TPPA; แยกจาก ANC |
| โลหิตจางเด็ก | KTB | ตรวจ Hb/Hct ช่วงอายุ 6-12 เดือน และ 3-6 ปี |
| ยาเสริมธาตุเหล็กเด็ก (Ferrokid) | KTB | ใน FDH Checker ตรวจเฉพาะเด็กอายุ 6-12 เดือน |
| Latent TB | NTIP / TB Data Hub | ตรวจ IGRA แยกค่าเจาะเลือด/ส่ง specimen/lab |
| ANC / ANC lab / ANC ultrasound / ANC dental | e-Claim | หน่วยบริการเขต 1-12 (เช่น เขต 8) ใช้ e-Claim ตามเงื่อนไขเขต |
| Mental Health Counselling | e-Claim | อายุ 12 ปีขึ้นไป, ประเมิน ST-5/9Q, จำกัดความถี่รายบุคคล |
| Gender affirming hormone service | KTB / VMI | บันทึกผ่าน KTB, ยา/ฮอร์โมนผ่าน VMI |
| Autistic disorder (TDAS) | KTB | เด็กไทยอายุ 12-60 เดือน และบุคลากรผ่านอบรม TDAS |
| Osteoporosis screening | KTB | หญิงหลังหมดประจำเดือน อายุ 60 ปีขึ้นไป, FRAX/DXA ทุก 5 ปี |

## หลักปฏิบัติใน FDH Checker

1. กำหนด `claimChannel` ก่อนเพิ่มกองทุนหรือ rule ใหม่เสมอ
2. รายการช่องทาง `43 แฟ้ม` ให้เน้นความครบของ Dx/หัตถการ/แฟ้มมาตรฐาน ไม่แสดงปะปนกับกองทุนพิเศษ ADP
3. รายการช่องทาง `MOPH Claim` แยกหน้าจอและปุ่มส่งออกจาก FDH เพราะ payload และ endpoint ต่างชุดกัน
4. รายการช่องทาง `KTB` หรือ `NTIP` ให้ FDH Checker ทำหน้าที่ **ตรวจความครบ/แจ้งเตือน** ก่อนนำไปบันทึกในระบบปลายทาง ไม่ส่งเบิกแทนระบบกลาง
5. กรณีประกาศแยกช่องทางตามเขต ให้ยึดเขตของหน่วยบริการตามที่ตั้งค่าไว้ในระบบ (เช่น เขต 1-12 ใช้ `e-Claim`)

## หน้าที่เกี่ยวข้อง

- [[claims/ppfs-2569|หลักเกณฑ์บริการ PPFS ปีงบประมาณ 2569]]
- [[claims/fds-v3-2569|โครงสร้างชุดข้อมูล FDS v3.0.0.59 และ Gap Analysis]]
- [[rules/business-rules-and-screening|กฎธุรกิจหลัก รหัส ADP และการคัดกรองใน FDH Checker]]
- [[operations/fdh-export-workflow|ขั้นตอนการส่งออก 16 แฟ้ม FDH และการนำเข้า REP/STM]]
