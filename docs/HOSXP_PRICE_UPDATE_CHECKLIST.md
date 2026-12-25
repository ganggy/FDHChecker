# คู่มือและ Checklist การตรวจสอบเมื่อมีการแก้ไขราคาในระบบ HOSxP
**หน่วยบริการ:** โรงพยาบาลโคกศรีสุพรรณ (11101)  
**ขอบเขต:** โครงสร้างตารางราคาจริงใน HOSxP สำหรับทุกจุดบริการ (OPD / IPD / ER / Lab / X-ray / ทันตกรรม / ผ่าตัด / กายภาพฯ / แผนไทย / คลังเลือด)

---

## 1. โครงสร้างการดึงราคาใน HOSxP (ทำไมแก้ที่เดียวแล้วราคาไม่ออก?)

ใน HOSxP การคิดราคาค่าบริการ **ไม่ได้ดึงจาก `nondrugitems` ที่เดียวเสมอไป** หลายจุดบริการมีตารางลูกที่เก็บช่องราคาของตัวเองแยกต่างหาก หากแก้เฉพาะ `nondrugitems` แล้วไม่ซิงค์ตารางลูก ราคาที่ออกในใบสั่งยา/ค่ารักษาจะยังคงเป็นราคาเก่า

```mermaid
flowchart TD
    PT["pttype.price_type (0=P1, 1=P2, 2=P3)"] --> ORDER["การสั่งรายการใน HOSxP"]
    ORDER -->|"สั่งตรง OPD / ค่ารักษา"| ND["nondrugitems (price / price2 / price3 + ipd_price*)"]
    ORDER -->|"สั่งยา"| DR["drugitems (unitprice / price2 / price3 + ipd_price*)"]
    ORDER -->|"หน้าหัตถการ ER"| ER["er_oper_code (price / price2 / price3)"]
    ORDER -->|"หน้าหัตถการ IPD"| IPT["ipt_oper_code (price / price2 / price3)"]
    ORDER -->|"ห้องผ่าตัด OR"| ORT["operation_item (price* + price_ipd*)"]
    ORDER -->|"สั่ง Lab เดี่ยว / ชุด"| LAB["lab_items + lab_items_sub_group"]
    ORDER -->|"สั่ง X-ray / US"| XR["xray_items (service_price* + service_price_ipd*)"]
    ORDER -->|"สั่งทันตกรรม"| DT["dttm (opd_price1-3 + ipd_price1-3)"]
    ORDER -->|"กายภาพฯ / แผนไทย"| PT_T["physic_items / health_med_operation_item"]
```

---

## 2. โครงสร้างระดับราคาตามสิทธิ (`pttype.price_type`)

ก่อนแก้ราคาทุกครั้ง ต้องตรวจสอบให้ชัดเจนว่าจะแก้ช่องราคาไหน (`P1`, `P2`, หรือ `P3`) เพราะแต่ละช่องผูกกับกลุ่มสิทธิไม่เหมือนกัน:

| ค่า `pttype.price_type` | ช่องราคา OPD | ช่องราคา IPD | กลุ่มสิทธิหลักของ รพ.โคกศรีสุพรรณ |
| :---: | :--- | :--- | :--- |
| **`0` (P1)** | `price` / `service_price` / `opd_price1` | `ipd_price` / `service_price_ipd` / `ipd_price1` | ชำระเงินเอง, บัตรทอง (UC), กฟก., แรงงานต่างด้าวร่วมจ่าย |
| **`1` (P2)** | `price2` / `service_price2` / `opd_price2` | `ipd_price2` / `service_price_ipd2` / `ipd_price2` | ข้าราชการ (OFC), อปท. (LGO), ประกันสังคมบางกลุ่ม |
| **`2` (P3)** | `price3` / `service_price3` / `opd_price3` | `ipd_price3` / `service_price_ipd3` / `ipd_price3` | **พ.ร.บ.** (`36`, `38`, `83`, `84`, `85`), ประกันสังคม (`31`, `33`, `34`, `35`), ต่างด้าวไม่ขึ้นทะเบียน (`23`), ครูเอกชน (`L2`), วัคซีนต่างชาติ (`60`) |

> [!IMPORTANT]
> หากต้องการแก้ราคา **เฉพาะสิทธิ พ.ร.บ. และกลุ่มที่ใช้ P3** ต้องอัปเดตเฉพาะคอลัมน์ลงท้ายด้วย `3` เท่านั้น และตรวจยืนยันหลังอัปเดตว่าคอลัมน์ P1 และ P2 ไม่มีการเปลี่ยนแปลง (`frozenDiffs = 0`)

---

## 3. Checklist ตารางทั้งหมดที่ต้องตรวจสอบและซิงค์

### กลุ่ม A: ตารางรายการหลัก (Master Tables)
- [ ] **`nondrugitems`** (ค่าบริการ / หัตถการ / Lab / X-ray / ทันตกรรม / ห้อง-อาหาร)
  - คอลัมน์ราคา OPD: `price`, `price2`, `price3`
  - คอลัมน์ราคา IPD: `ipd_price`, `ipd_price2`, `ipd_price3`
  - คอลัมน์อ้างอิงประกาศ สธ.: `moph_price_item_code`, `billcode`, `nhso_adp_code`
  - คอลัมน์ควบคุม: `istatus` (`Y`/`N`), `price_lock`, `lockprice`, `max_price`, `sks_coverage_price`
- [ ] **`drugitems`** (กรณีมีการปรับราคายา)
  - คอลัมน์ราคา: `unitprice`, `price2`, `price3`, `ipd_price`, `ipd_price2`, `ipd_price3`
  - คอลัมน์ควบคุม: `lockprice`, `price_lock`, `stdprice`, `sks_price`, `sks_reimb_price`

### กลุ่ม B: ตารางลูกตามจุดบริการ (ต้องซิงค์ให้ตรงกับ `nondrugitems`!)
| ลำดับ | จุดบริการ | ชื่อตาราง | คอลัมน์ราคาที่ต้องเช็ก/ซิงค์ | จุดที่ต้องระวังเป็นพิเศษ |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **ห้องฉุกเฉิน (ER)** | `er_oper_code` | `price`, `price2`, `price3` | **พบบ่อยที่สุด!** แม้แก้ `nondrugitems` แล้ว แต่ถ้าคีย์ผ่านหน้า ER จะดึงราคาจาก `er_oper_code` (ดูฟิลด์ `use_opi_price`) |
| 2 | **หัตถการผู้ป่วยใน (IPD)** | `ipt_oper_code` | `price`, `price2`, `price3` | ต้องซิงค์จาก **`nondrugitems.ipd_price*`** (ไม่ใช่ `price*` เพราะรายการ IPD-only มี `price = 0`) |
| 3 | **ห้องผ่าตัด (OR)** | `operation_item` | `price`, `price2`, `price3`, `price_ipd`, `price_ipd2`, `price_ipd3` | มีทั้งชุด OPD และ IPD แยกกัน ต้องอัปเดตทั้ง 2 ฝั่ง |
| 4 | **ห้องปฏิบัติการ (Lab เดี่ยว)** | `lab_items` | `service_price`, `service_price2`, `service_price3`, `service_price_ipd`, `service_price_ipd2`, `service_price_ipd3` | ระวัง **รายการย่อยภายใต้ชุดใหญ่** (เช่น `Metamyelocyte`, `wbc dif`, `Ketones`) ที่ผูก `icode` เดียวกับ `CBC`/`UA` แต่ตั้งราคาถูกกว่า อย่าเหมาทับให้ราคาพุ่ง |
| 5 | **ห้องปฏิบัติการ (Lab ชุด)** | `lab_items_sub_group` | `group_price`, `group_price2`, `group_price3`, `group_price_ipd`, `group_price_ipd2`, `group_price_ipd3` | ใช้เมื่อสั่ง Lab เป็น Profile/Group ที่คิดราคาเหมากลุ่ม |
| 6 | **รังสีวิทยา / อัลตราซาวด์** | `xray_items` | `service_price`, `service_price2`, `service_price3`, `service_price_ipd`, `service_price_ipd2`, `service_price_ipd3` | ระวังรายการหลาย exposure (2 ท่า / 3 ท่า) และตรวจสอบฟิลด์ `fixed_price`, `use_film_price` |
| 7 | **ทันตกรรม** | `dttm` | `opd_price1`, `opd_price2`, `opd_price3`, `ipd_price1`, `ipd_price2`, `ipd_price3` | ชื่อคอลัมน์ต่างจากตารางอื่น (`opd_price1..3` / `ipd_price1..3`) |
| 8 | **กายภาพบำบัด** | `physic_items` | `price`, `price2`, `price3` | เช็กฟิลด์ `price_nondrug` ด้วย |
| 9 | **แพทย์แผนไทย** | `health_med_operation_item` | `price` | มีช่อง `price` เดียว (เชื่อมด้วย `icode`) หากแก้ P1 ต้องเช็กที่นี่ด้วย |
| 10 | **ธนาคารเลือด / คลังเลือด** | `blood_request_item` | `service_price1..3`, `service_ipd_price1..3` | เช็กเมื่อมีการปรับราคาบริการธนาคารเลือด |
| 11 | **คลื่นไฟฟ้าหัวใจ / จิตเวช** | `ekg_item`, `psych_items` | `price1..3`, `ipd_price1..3` / `price`, `price2`, `price3` | เช็กเมื่อมีการใช้โมดูล EKG หรือจิตเวชโดยตรง |

---

## 4. จุดที่มักพลาดในทางปฏิบัติ (Pitfalls)

> [!WARNING]
> **1. รายการที่ปิดใช้งานใน `nondrugitems` (`istatus = 'N'`) แต่ยังผูกอยู่ใน `er_oper_code` / `ipt_oper_code`**  
> เช่น `3000060` (สวนปัสสาวะคาสาย) หรือ `3010573` (US Abdomen) ซึ่งใน `nondrugitems` เป็น `istatus = 'N'` แต่เจ้าหน้าที่ ER ยังกดเลือกหัตถการที่ผูก `icode` เดิมอยู่ จึงต้องตรวจสอบทั้ง `istatus = 'Y'` และ `'N'` ที่ยังถูกอ้างอิงจากตารางลูกเสมอ

> [!CAUTION]
> **2. รายการ OPD-only และ IPD-only**  
> - รายการ OPD-only (เช่น ค่าบริการผู้ป่วยนอก `3000047`) ต้องคง `ipd_price* = 0`  
> - รายการ IPD-only (เช่น ค่าบริการพยาบาลทั่วไป IPD `3000515`) ต้องคง `price* = 0` และซิงค์ `ipt_oper_code` จาก `ipd_price*`

- **3. รายการชุดรวม / หลายหน่วย (Composite / Multi-unit):**  
  เช่น ค่าห้อง+อาหารสามัญ (`G01069` + `G01070`), X-ray 2–3 exposure (`2x`/`3x` ของ `X01003`), Hemoculture 2–3 ขวด (`2x`/`3x` ของ `L04006`) — ห้ามใช้ราคา 1 หน่วยไปทับ
- **4. รหัส CS/Billcode เดิมใน HOSxP ไม่ตรงกับชื่อรายการจริง:**  
  เช่น รายการ Barium/IVP/US เก่าที่ใส่ `41003`, Slab ปูนที่ใส่รหัสเฝือกพลาสติก, หรือ Coomb test ที่ใส่รหัส Salmonella — ต้องตรวจทานชื่อรายการเทียบกับราคาใหม่ทุกครั้งก่อนรันจริง (Spot-check รายการที่ราคาเปลี่ยนเกิน 4 เท่า หรือลดลงเกิน 60%)

---

## 5. ชุด SQL ตรวจสอบราคาไม่ตรงกัน (Read-Only)

ใช้รันตรวจสอบหลังแก้ราคา เพื่อดูว่ายังมีตารางลูกไหนที่ช่อง `P3` ไม่ตรงกับ `nondrugitems` หรือไม่:

```sql
-- 1. ตรวจ er_oper_code ที่ price3 ไม่ตรงกับ nondrugitems.price3
SELECT e.er_oper_code, e.name, e.icode, e.price3 AS er_p3, n.price3 AS nd_p3, n.moph_price_item_code
FROM er_oper_code e
JOIN nondrugitems n ON e.icode = n.icode
WHERE n.moph_price_item_code IS NOT NULL AND n.moph_price_item_code <> ''
  AND COALESCE(e.price3, 0) <> COALESCE(n.price3, 0);

-- 2. ตรวจ ipt_oper_code ที่ price3 ไม่ตรงกับ nondrugitems.ipd_price3
SELECT i.ipt_oper_code, i.name, i.icode, i.price3 AS ipt_p3, n.ipd_price3 AS nd_ipd3, n.moph_price_item_code
FROM ipt_oper_code i
JOIN nondrugitems n ON i.icode = n.icode
WHERE n.moph_price_item_code IS NOT NULL AND n.moph_price_item_code <> ''
  AND COALESCE(i.price3, 0) <> COALESCE(n.ipd_price3, 0);

-- 3. ตรวจ lab_items, xray_items, dttm, operation_item, physic_items
SELECT 'lab_items' AS tbl, COUNT(*) AS diff_cnt
FROM lab_items l JOIN nondrugitems n ON l.icode = n.icode
WHERE n.moph_price_item_code <> '' AND (COALESCE(l.service_price3,0) <> COALESCE(n.price3,0) OR COALESCE(l.service_price_ipd3,0) <> COALESCE(n.ipd_price3,0))
UNION ALL
SELECT 'xray_items', COUNT(*)
FROM xray_items x JOIN nondrugitems n ON x.icode = n.icode
WHERE n.moph_price_item_code <> '' AND (COALESCE(x.service_price3,0) <> COALESCE(n.price3,0) OR COALESCE(x.service_price_ipd3,0) <> COALESCE(n.ipd_price3,0))
UNION ALL
SELECT 'dttm', COUNT(*)
FROM dttm d JOIN nondrugitems n ON d.icode = n.icode
WHERE n.moph_price_item_code <> '' AND (COALESCE(d.opd_price3,0) <> COALESCE(n.price3,0) OR COALESCE(d.ipd_price3,0) <> COALESCE(n.ipd_price3,0))
UNION ALL
SELECT 'operation_item', COUNT(*)
FROM operation_item o JOIN nondrugitems n ON o.icode = n.icode
WHERE n.moph_price_item_code <> '' AND (COALESCE(o.price3,0) <> COALESCE(n.price3,0) OR COALESCE(o.price_ipd3,0) <> COALESCE(n.ipd_price3,0))
UNION ALL
SELECT 'physic_items', COUNT(*)
FROM physic_items p JOIN nondrugitems n ON p.icode = n.icode
WHERE n.moph_price_item_code <> '' AND COALESCE(p.price3,0) <> COALESCE(n.price3,0);
```

---

## 6. ขั้นตอนปฏิบัติมาตรฐาน (SOP) เมื่อต้องแก้ไขราคาใน HOSxP

1. **ยืนยันขอบเขตและแหล่งราคา**
   - ระบุให้ชัดว่าจะแก้ช่องไหน (`P1`, `P2`, `P3`) และใช้ราคาจากคอลัมน์ใดของไฟล์ประกาศ (คนไทย / ต่างชาติ / ราคาหน่วยบริการ / ราคาประกาศ สธ.)
   - ระบุว่าจะผูก `moph_price_item_code` ด้วยหรือไม่
2. **สำรองข้อมูลสด + สร้างไฟล์ Rollback ก่อนแก้ทุกครั้ง**
   - Export ค่าเดิมของทุกแถวที่จะแก้เป็น `.json` และสร้าง `rollback.sql` ที่สามารถคืนค่าเดิมได้ทันทีใน Transaction เดียว
3. **Dry-run & Audit**
   - ตรวจรายการที่ราคาเปลี่ยนมากผิดปกติ (`>= 4x` หรือ `< 0.4x`) และตรวจรายการชุดรวม/หลาย exposure
4. **อัปเดตแบบ Single Transaction**
   - รัน `UPDATE` ทั้งตารางหลักและตารางลูกใน `START TRANSACTION ... COMMIT` (หากแถวใดผิดพลาดให้ `ROLLBACK` ทั้งหมด)
5. **Post-verify ฐานข้อมูล**
   - ยืนยันว่าคอลัมน์ที่ไม่ได้สั่งแก้ไม่เปลี่ยน (`frozenDiffs = 0`) และทุกตารางลูกซิงค์ตรงกัน (`diff_cnt = 0`)
6. **ทดสอบคีย์จริงหน้างาน (UAT) ก่อนปิดงาน**
   - ทดลองคีย์ทดสอบ **อย่างน้อย 5 จุดบริการ:** หน้า OPD ทั่วไป, หน้าหัตถการ ER (`er_oper_code`), สั่ง Lab (`lab_items`), สั่ง X-ray (`xray_items`), และทันตกรรม (`dttm`)
   - ทดสอบกับสิทธิแต่ละกลุ่มราคา: **P1** (เช่น บัตรทอง/ชำระเงิน), **P2** (เช่น ข้าราชการ), และ **P3** (เช่น `83 พรบ.ชำระเงินเอง` / `36 พรบ.ผู้ประสบภัยจากรถ`) แล้วลบ visit ทดสอบออกหลังตรวจเสร็จ
   - *หมายเหตุ:* หากมีการปรับราคาแล้วหน้าจอ HOSxP บนเครื่องลูกข่ายยังแสดงราคาเก่า ให้ปิด-เปิดโปรแกรม HOSxP ใหม่เพื่อล้าง local cache ของตารางรายการ
