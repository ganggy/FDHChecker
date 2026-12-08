# FDH Checker LLM Wiki — Schema & Operating Rules

> **สถาปัตยกรรมคลังความรู้แบบ LLM Wiki (Karpathy Pattern)**  
> ออกแบบให้ใช้งานร่วมกับ **Obsidian** (`[[wikilinks]]`), **FDH Checker AI**, และ **CLI (`npm run wiki:index` / `npm run wiki:lint`)** ได้ 100%

---

## 1. โครงสร้าง 3 ชั้น (Three-Layer Architecture)

```text
knowlage/llm-wiki/
├── SCHEMA.md          # กฎ โครงสร้าง frontmatter และขั้นตอนทำงาน (ไฟล์นี้)
├── index.md           # สารบัญกลาง (สร้างอัตโนมัติจาก frontmatter ของ wiki/**)
├── log.md             # บันทึกเหตุการณ์แบบ append-only ตามลำดับเวลา
├── raw/               # ชั้นที่ 1: แหล่งข้อมูลดิบ (Immutable Sources — ห้ามแก้ไข)
└── wiki/              # ชั้นที่ 2: หน้าความรู้ที่ LLM/ทีมงานสังเคราะห์และเชื่อมโยงกัน
    ├── claims/        # ช่องทางเบิกจ่าย, PPFS, FDS v3, สิทธิและ UUC
    ├── rules/         # กฎธุรกิจ, รหัส ADP, เกณฑ์คัดกรอง
    ├── errors/        # รหัสข้อผิดพลาด REP / C-Code และแนวทางแก้ไข
    ├── operations/    # ขั้นตอนปฏิบัติงาน FDH, Authen/ปิดสิทธิ, นโยบาย AI
    └── general/       # ความรู้ทั่วไปเพิ่มเติม
```

### หน้าที่ของแต่ละชั้น
1. **Layer 1 — `raw/` (Immutable Sources)**  
   เก็บหรืออ้างอิงเอกสารต้นฉบับจากประกาศ สปสช. / สป.สธ. / ฐานข้อมูลเอกสารเดิมใน `knowlage/vault/`, `knowlage/ksp-vault/`, `knowlage/CLAIM_CHANNEL_CLASSIFICATION.md`, และ `knowlage/PPFS_2569_UPDATE_NOTES.md`  
   - **กฎ:** ห้ามแก้ไขหรือลบเอกสารต้นฉบับใน `raw/` หรือคลังเดิม (`knowlage/vault/`, `knowlage/ksp-vault/`) เพื่อคงความสามารถในการตรวจสอบย้อนกลับ (auditability) และ backwards compatibility
2. **Layer 2 — `wiki/` (LLM-Maintained Interlinked Pages)**  
   หน้าความรู้ Markdown ที่สรุป สังเคราะห์ และเชื่อมโยงข้ามเรื่องด้วย `[[category/id|ชื่อหน้า]]`  
   - ทุกหน้าต้องมี YAML frontmatter ครบถ้วน และอ้างอิงแหล่งที่มาใน `sources`
3. **Layer 3 — `index.md` + `log.md` (Navigation & Chronological Audit)**  
   - `index.md`: สารบัญกลางจัดหมวดตาม `category` พร้อมลิงก์ `[[path|title]]` และคำอธิบายสั้น 1 บรรทัด เพื่อให้ทั้งมนุษย์และ AI ค้นหาแบบ index-first ได้รวดเร็ว
   - `log.md`: บันทึกประวัติการเปลี่ยนแปลงแบบ append-only (`ingest`, `update`, `lint`, `query`) ห้ามลบรายการเก่า

---

## 2. มาตรฐาน YAML Frontmatter

ทุกไฟล์ใน `knowlage/llm-wiki/wiki/**/*.md` **ต้อง** มี YAML frontmatter ที่ส่วนบนสุดของไฟล์ครบทุกฟิลด์ต่อไปนี้:

```yaml
---
id: claim-channels
title: "การจำแนกช่องทางเบิกจ่าย (Claim Channel Classification)"
category: claims
summary: "สรุป 1 บรรทัด อธิบายขอบเขตของหน้านี้"
tags: ["claim-channel", "fdh", "e-claim"]
sources: ["knowlage/CLAIM_CHANNEL_CLASSIFICATION.md"]
updated_at: "2026-12-08"
---
```

| ฟิลด์ | ประเภท | บังคับ | คำอธิบาย |
| :--- | :--- | :---: | :--- |
| `id` | String (`kebab-case`) | **Y** | รหัสเฉพาะของหน้า (ไม่ซ้ำทั้งคลัง และควรตรงกับชื่อไฟล์โดยไม่มี `.md`) |
| `title` | String | **Y** | ชื่อเรื่องภาษาไทย/อังกฤษที่ชัดเจน (ไม่ซ้ำทั้งคลัง) |
| `category` | String | **Y** | หมวดหมู่หลัก: `claims`, `rules`, `errors`, `operations`, `general` |
| `summary` | String | **Y** | สรุปเนื้อหา 1 บรรทัดภาษาไทย (ใช้สร้าง `index.md` และช่วย AI จัดอันดับความเกี่ยวข้อง) |
| `tags` | String[] | **Y** | คำค้น/แท็กสำหรับกรองและค้นหา |
| `sources` | String[] | **Y** | รายการไฟล์ต้นทางหรือประกาศอ้างอิง |
| `updated_at` | String (`YYYY-MM-DD`) | **Y** | วันที่ปรับปรุงเนื้อหาล่าสุด |

### รูปแบบลิงก์ (Obsidian-Compatible Wikilinks)
- ใช้รูปแบบ `[[category/id|ข้อความแสดงผล]]` เช่น `[[claims/claim-channels|การจำแนกช่องทางเบิกจ่าย]]`
- ทุกหน้าใน `wiki/` ควรมีหัวข้อ `## หน้าที่เกี่ยวข้อง` เพื่อเชื่อมโยงกับหน้าอื่นที่เกี่ยวข้องและป้องกันหน้าลอย (orphan pages)

---

## 3. กระบวนการทำงานหลัก (Ingest / Query / Lint Workflows)

### 3.1 Ingest (นำเข้าและสังเคราะห์ความรู้ใหม่)
1. ตรวจสอบแหล่งข้อมูลต้นฉบับ (ประกาศ สปสช., คู่มือ FDH, โค้ด/config ปัจจุบัน) — **ห้ามเดาหรือสร้างอัตราจ่าย/เกณฑ์คลินิกขึ้นเอง**
2. สร้างหรือปรับปรุงไฟล์ใน `wiki/<category>/<id>.md` พร้อม YAML frontmatter ครบถ้วน
3. เชื่อมโยง `[[wikilinks]]` ไปยังหน้าเดิมที่เกี่ยวข้อง และอัปเดตลิงก์ย้อนกลับหากจำเป็น
4. รัน `npm run wiki:index` เพื่อสร้าง `index.md` ใหม่ให้เป็นปัจจุบัน
5. เพิ่มรายการต่อท้ายใน `log.md` รูปแบบ `## [YYYY-MM-DD] ingest | <สรุปสั้น>`
6. รัน `npm run wiki:lint` เพื่อตรวจว่าไม่มีลิงก์เสีย หน้าลอย หรือ frontmatter ขาด

### 3.2 Query (การค้นและตอบคำถามแบบ Index-First)
1. อ่าน `index.md` ก่อนเพื่อคัดเลือกหน้าที่เกี่ยวข้องจาก `category`, `title`, และ `summary`
2. เปิดอ่านเฉพาะหน้าใน `wiki/` ที่ตรงประเด็น และไล่ตาม `[[wikilinks]]` เมื่อจำเป็น
3. หากไม่พบข้อมูลใน `wiki/` ให้ค้นต่อในคลังเดิม (`knowlage/vault/`, `knowlage/ksp-vault/`) และโค้ด/schema จริง
4. อ้างอิงชื่อหน้า/แหล่งที่มาในคำตอบเสมอ

### 3.3 Lint (ตรวจสุขภาพคลังความรู้)
รันคำสั่ง:
```bash
npm run wiki:lint
```
รายการที่ระบบตรวจอัตโนมัติ:
- **Broken Wikilinks:** `[[target]]` ที่ไม่มีหน้าปลายทางอยู่จริง
- **Orphan Pages:** หน้าใน `wiki/` ที่ไม่มีหน้าอื่นใดใน `wiki/` ลิงก์เข้ามาหาเลย
- **Missing Frontmatter / Summary:** ขาดฟิลด์บังคับ (`id`, `title`, `category`, `summary`, `tags`, `sources`, `updated_at`)
- **Duplicate IDs / Titles:** พบ `id` หรือ `title` ซ้ำกันระหว่างไฟล์

---

## 4. กฎความปลอดภัยข้อมูลโรงพยาบาล (Strict Hospital Safety Rules)

> [!CAUTION]
> **ห้ามจัดเก็บข้อมูลต่อไปนี้ในคลัง Wiki โดยเด็ดขาด**
> 1. **ข้อมูลส่วนบุคคลผู้ป่วย (Patient PII):** ชื่อ-นามสกุลผู้ป่วย, เลขบัตรประชาชน 13 หลัก (CID), HN, VN, AN, เบอร์โทรศัพท์, ที่อยู่ หรือประวัติการรักษาจริงของผู้ป่วยรายบุคคล
> 2. **ข้อมูลความลับระบบ (Credentials & Secrets):** รหัสผ่านฐานข้อมูล, API Token, `client_secret`, `hisSecret`, `hisSourceKey`, Bearer Token, หรือ LINE Channel Token
> 3. **ข้อมูลที่แต่งขึ้นเอง (Fabricated Clinical/Claim Rules):** ห้ามคิดอัตราจ่าย รหัส ADP รหัส ICD หรือเงื่อนไขสิทธิเองโดยไม่มีเอกสารประกาศหรือโค้ด/catalog อ้างอิง
> 4. **ขอบเขต Read-Only:** การปรับปรุงความรู้ใน `knowlage/llm-wiki/` ไม่มีสิทธิ์แก้ไขข้อมูลผู้ป่วยใน HOSxP, ไม่ส่งเคลม, ไม่ปิดสิทธิ และไม่ส่งข้อความ LINE อัตโนมัติ
