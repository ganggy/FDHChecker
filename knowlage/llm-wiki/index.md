# FDH Checker LLM Wiki — Master Index

> สารบัญกลางของคลังความรู้ LLM Wiki (สร้างอัตโนมัติด้วย `npm run wiki:index` — อ่านกฎการใช้งานใน [SCHEMA.md](./SCHEMA.md) และประวัติใน [log.md](./log.md))

- **จำนวนหน้าความรู้ทั้งหมด:** 9 หน้า
- **หมวดหมู่:** claims, rules, errors, operations

## Claims & Coverage (สิทธิ ช่องทางเบิก และชุดข้อมูล)

- [[claims/claim-channels|การจำแนกช่องทางเบิกจ่าย (Claim Channel Classification)]] — เกณฑ์การจำแนกช่องทางเบิกจ่ายหลักของ FDH Checker ได้แก่ FDH/e-Claim, 43 แฟ้ม, MOPH Claim, KTB และ NTIP/TB Data Hub *(updated: 2026-12-08)*
- [[claims/fds-v3-2569|โครงสร้างชุดข้อมูล FDS v3.0.0.59 และ Gap Analysis ปีงบ 2569]] — ข้อกำหนดทางเทคนิค Financial Data Set (FDS v3.0.0.59) สำหรับส่งเข้า MOPH FDH Clearing House โมดูลกองทุนเฉพาะทาง และ Pre-flight Guard Rules *(updated: 2026-12-08)*
- [[claims/ppfs-2569|หลักเกณฑ์บริการ PPFS ปีงบประมาณ 2569 (PPFS 2569 Update)]] — สรุปรายการบริการ PPFS ใหม่และที่ปรับปรุงในปีงบประมาณ 2569 เงื่อนไขกลุ่มเป้าหมาย ช่องทางเบิก จุดเสี่ยง และอัตราจ่ายตามประกาศ *(updated: 2026-12-08)*
- [[claims/right-classification-uuc|การจำแนกสิทธิการรักษา การใช้สิทธิ (UUC) และการติดตาม UUC1]] — โครงสร้างรหัสสิทธิการรักษา (inscl/HIPDATA), การ map กลุ่มสิทธิใน business_rules.json, ความหมาย UUC=1/2 และขั้นตอนติดตามเคส UUC1 *(updated: 2026-12-08)*

## Business Rules & Screening (กฎธุรกิจและเกณฑ์คัดกรอง)

- [[rules/business-rules-and-screening|กฎธุรกิจหลัก รหัส ADP และการคัดกรองสำคัญใน FDH Checker]] — สรุป Diagnosis patterns, รหัส ADP, กฎคัดกรองหัวใจและหลอดเลือด (Z136 / 12004), กฎไตเทียม และหลักการนับข้อมูลจาก HOSxP *(updated: 2026-12-08)*

## Error Catalogs (รหัสข้อผิดพลาดและการแก้ไข)

- [[errors/rep-error-catalog|คู่มือรหัสข้อผิดพลาด REP / C-Code และแนวทางแก้ไข]] — สรุปกลุ่มรหัสข้อผิดพลาด REP (C-Code) ที่พบบ่อยจากฐานข้อมูล NHSO Validate 1,022 รหัส และขั้นตอนการติดตามแก้ไข Reject / C-Deny *(updated: 2026-12-08)*

## Operations & Governance (ขั้นตอนปฏิบัติงานและธรรมาภิบาล)

- [[operations/ai-vault-governance|นโยบายการจัดการความรู้และขอบเขต Read-Only ของ AI]] — หลักธรรมาภิบาลของคลังความรู้ LLM Wiki และ KSP Vault, ขอบเขตการอ่าน/เขียนของ AI, การเก็บ revision และการคุ้มครองข้อมูลผู้ป่วย *(updated: 2026-12-08)*
- [[operations/fdh-export-workflow|ขั้นตอนการส่งออก 16 แฟ้ม FDH การตรวจความพร้อม และการนำเข้า REP/STM]] — ขั้นตอนปฏิบัติงานตั้งแต่การตรวจความพร้อม 16 แฟ้ม, การส่งออก OPD/IPD, การดึงสถานะเคลม FDH และการนำเข้ากระทบยอด REP/STM/INV *(updated: 2026-12-08)*
- [[operations/nhso-close-and-authen|การตรวจสอบ Authen สปสช. และการปิดสิทธิอย่างปลอดภัย]] — ขั้นตอนการนำเข้า/จับคู่ Authen Code สปสช., ตาราง HOSxP ที่เกี่ยวข้อง และข้อควรระวังในการดำเนินการปิดสิทธิบนระบบภายนอก *(updated: 2026-12-08)*
