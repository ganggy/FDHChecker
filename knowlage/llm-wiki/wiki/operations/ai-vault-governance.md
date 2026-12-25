---
id: ai-vault-governance
title: "นโยบายการจัดการความรู้และขอบเขต Read-Only ของ AI"
category: operations
summary: "หลักธรรมาภิบาลของคลังความรู้ LLM Wiki และ KSP Vault, ขอบเขตการอ่าน/เขียนของ AI, การเก็บ revision และการคุ้มครองข้อมูลผู้ป่วย"
tags: ["ai", "governance", "read-only", "vault", "llm-wiki", "safety", "pdpa"]
sources: ["knowlage/ksp-vault/FDHChecker/70_AI_Managed/operations/ksp-vault-ai-governance.md", "knowlage/llm-wiki/SCHEMA.md"]
updated_at: "2026-12-08"
---

# นโยบายการจัดการความรู้และขอบเขต Read-Only ของ AI

นโยบายนี้กำหนดขอบเขตการทำงานของระบบ AI ใน FDH Checker สำหรับการสืบค้นและบำรุงรักษาคลังความรู้ทั้งใน **LLM Wiki (`knowlage/llm-wiki/`)** และ **KSP Vault เดิม (`knowlage/ksp-vault/`)**

## ขอบเขตสิทธิ์ของ AI

1. **การอ่านข้อมูล (Read-Only Query Boundary):**
   - AI อ่านความรู้จากทุกหมวดเพื่อช่วยตอบคำถามและวางแผน SQL Query แบบ **Read-Only** เท่านั้น
   - ห้ามใช้คำสั่งที่แก้ไข/ลบข้อมูลในฐาน HOSxP หรือฐานผลิตของโรงพยาบาล
   - ผลลัพธ์จาก HOSxP Query จำกัดไม่เกิน 200 แถว และต้องระบุช่วงวันที่เสมอเมื่อคำถามเกี่ยวกับเวลา
2. **การบันทึกและปรับปรุงความรู้ (Knowledge Management):**
   - ใน KSP Vault เดิม: AI เพิ่มหรือปรับปรุงบันทึกได้เฉพาะใน `70_AI_Managed/` และห้ามเขียนทับ source snapshot ที่สร้างจากโค้ด/config
   - ใน LLM Wiki: AI เพิ่มหรือปรับปรุงหน้าความรู้ใน `wiki/<category>/<id>.md` พร้อมสร้าง revision backup, อัปเดต `index.md`, และบันทึกประวัติแบบ append-only ใน `log.md`
   - ห้ามแก้ไขหรือลบเอกสารต้นฉบับในชั้น `raw/` หรือคลังเดิม (`knowlage/vault/`, `knowlage/ksp-vault/`)
3. **ความถูกต้องของข้อมูลทางคลินิกและการเงิน:**
   - ห้ามแต่งอัตราจ่าย รหัส ADP เกณฑ์คลินิก หรือชื่อคอลัมน์ฐานข้อมูลขึ้นเอง ต้องอ้างอิงจากเอกสารประกาศและ catalog ที่มีอยู่จริง (ดู [[rules/business-rules-and-screening|กฎธุรกิจหลัก]] และ [[claims/ppfs-2569|PPFS 2569]])
4. **การคุ้มครองข้อมูลส่วนบุคคลและความมั่นคงปลอดภัย (PDPA & Security):**
   - ห้ามจัดเก็บข้อมูลส่วนบุคคลผู้ป่วย (ชื่อ-นามสกุล, CID, HN, VN, AN) หรือข้อมูลความลับระบบ (รหัสผ่าน, API Token) ลงในคลังความรู้และตัวอย่างทดสอบ
   - การจัดการคลังความรู้ไม่ให้สิทธิ์ส่งเคลม ปิดสิทธิ หรือส่งข้อความ LINE โดยอัตโนมัติ

## การตรวจสุขภาพคลังความรู้ (Maintenance)

- รัน `npm run wiki:index` เพื่อสร้าง `index.md` ใหม่จาก frontmatter ของทุกหน้า
- รัน `npm run wiki:lint` เพื่อตรวจสอบลิงก์เสีย (`[[wikilinks]]`), หน้าลอย (orphan pages), frontmatter ที่ขาด และ ID/Title ที่ซ้ำ

## หน้าที่เกี่ยวข้อง

- [[rules/business-rules-and-screening|กฎธุรกิจหลัก รหัส ADP และการคัดกรองใน FDH Checker]]
- [[operations/fdh-export-workflow|ขั้นตอนการส่งออก 16 แฟ้ม FDH และการนำเข้า REP/STM]]
- [[operations/nhso-close-and-authen|การตรวจสอบ Authen สปสช. และการปิดสิทธิ]]
