---
id: business-rules-and-screening
title: "กฎธุรกิจหลัก รหัส ADP และการคัดกรองสำคัญใน FDH Checker"
category: rules
summary: "สรุป Diagnosis patterns, รหัส ADP, กฎคัดกรองหัวใจและหลอดเลือด (Z136 / 12004), กฎไตเทียม และหลักการนับข้อมูลจาก HOSxP"
tags: ["business-rules", "adp", "icd10", "screening", "cardiovascular", "dialysis", "hosxp"]
sources: ["knowlage/ksp-vault/FDHChecker/10_Rules_and_Config/Business Rules Overview.md", "knowlage/vault/CARDIOVASCULAR_SCREENING_2568.md", "knowlage/ksp-vault/FDHChecker/20_Data_Model/HOSxP Semantic Catalog.md"]
updated_at: "2026-12-08"
---

# กฎธุรกิจหลัก รหัส ADP และการคัดกรองสำคัญใน FDH Checker

หน้านี้รวบรวมกฎธุรกิจและรหัสอ้างอิงที่ใช้งานจริงใน `server/config/business_rules.json` และเงื่อนไขคัดกรองเฉพาะทางใน FDH Checker

## รูปแบบรหัสวินิจฉัยหลัก (`diagnosis_patterns`)

| กลุ่มบริการ | รูปแบบ ICD-10 ที่ระบบใช้ตรวจ |
| :--- | :--- |
| Cancer | `C%` หรือ `D0%` |
| ANC | `^Z34` หรือ `^Z35` |
| Cervical Screening (CX) | `^Z124` หรือ `^Z014` |
| Family Planning (FP) | `^Z30` |
| Postpartum (PP) | `^Z39` |
| Palliative Care | `Z515`, `Z718` |
| Chemotherapy | `^Z511` หรือ `^Z512` |
| Hepatitis B / C | `^Z115` |
| Rehab | `^Z50` |
| CRRT / Dialysis | `^Z49`, `N185%` |
| Oral Cancer Screening | `^Z128` |
| NCD (DM / HT) | `^(E1[0-4]\|I1[0-5])` |

## รหัส ADP และหัตถการสำคัญ (`adp_codes` / `procedure_patterns`)

- **Telemedicine / Drug Delivery:** `TELMED`, `DRUGP`
- **ANC:** `30008`, `30009`, `30010`, `30011`, `30012` (ANC Lab 1), `30013` (ANC Lab 2)
  - ANC Dental Exam: procedures `2330011`, `2330010`, ICD-9 `8931`
  - ANC Dental Clean: procedures `2387010`, `2277310`, `2287310`, ICD-9 `9654`
- **Pregnancy Test:** Lab `31101`, Item `30014` (lab pattern `preg|UPT`)
- **Postpartum (PP):** `30015`
- **Palliative Care:** `30001`, `Cons01`, `Eva001`
- **คัดกรองเบาหวาน (FPG):** `12003`
- **คัดกรองหัวใจและหลอดเลือด:** `12004`
- **คัดกรองโลหิตจาง / ยาเสริมธาตุเหล็ก:** `13001`, `14001`
- **Oral Cancer Screening:** `90004`
- **พอกเข่า (43 แฟ้ม):** procedure pattern `87[2-4]7811|8737835` (ใช้ร่วมกับ Dx `M17` และ `U57.53`)

## เงื่อนไขคัดกรองหัวใจและหลอดเลือด (ปี 2568)

อ้างอิงจาก `knowlage/vault/CARDIOVASCULAR_SCREENING_2568.md`:
- **ช่วงอายุ:** 45–70 ปี
- **Diagnosis:** `Z136` (การตรวจคัดกรองพิเศษสำหรับโรคหัวใจและหลอดเลือด)
- **ผลตรวจที่ต้องมีครบทั้ง 2 รายการ:** Total Cholesterol และ HDL
- **รหัส ADP:** `12004`
- **ความถี่ตามหลักเกณฑ์:** 1 ครั้งทุก 5 ปี
- **ช่องทางเขต 1–12:** e-Claim (ดูเพิ่มเติมใน [[claims/claim-channels|การจำแนกช่องทางเบิกจ่าย]])
- **กฎตัดสินสถานะ:** จะถือว่าสมบูรณ์เมื่อครบทั้งอายุ 45–70 ปี, Dx `Z136`, มีผล Total Cholesterol + HDL, และมี ADP `12004`

## หลักการนับและ Query ข้อมูลจาก HOSxP

อ้างอิงจาก `HOSxP Semantic Catalog.md`:
- **จำนวนคน:** `COUNT(DISTINCT hn)`
- **จำนวนครั้ง OPD:** `COUNT(DISTINCT vn)` จากตาราง `ovst` (ใช้ `ovst.vstdate`)
- **จำนวนครั้ง IPD:** `COUNT(DISTINCT an)` จากตาราง `ipt` (ใช้ `ipt.regdate` หรือ `dchdate`)
- **ปีงบประมาณไทย `XXXX`:** ตั้งแต่วันที่ 1 ตุลาคมของปี ค.ศ. `(XXXX - 544)` ถึง 30 กันยายนของปี ค.ศ. `(XXXX - 543)` เช่น ปีงบประมาณ 2569 คือ `2025-10-01` ถึง `2026-09-30`

## หน้าที่เกี่ยวข้อง

- [[claims/claim-channels|การจำแนกช่องทางเบิกจ่าย (Claim Channel Classification)]]
- [[claims/ppfs-2569|หลักเกณฑ์บริการ PPFS ปีงบประมาณ 2569]]
- [[operations/ai-vault-governance|นโยบายการจัดการความรู้และขอบเขต Read-Only ของ AI]]
