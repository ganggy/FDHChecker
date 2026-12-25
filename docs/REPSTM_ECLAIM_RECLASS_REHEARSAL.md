# ซ้อมย้ายไฟล์ eclaim จาก STM ไป REP

ใช้กับฐานสำเนาบนเครื่องทดสอบเท่านั้น สคริปต์ซ้อมจะหยุดเองถ้าชื่อฐานไม่ลงท้ายด้วย `_rehearsal`
หรือพบว่าฐานซ้อมกับฐาน HOSxP เป็นเครื่องเดียวกัน

## ต้องมี

- เครื่องทดสอบในเครือข่ายโรงพยาบาล ติดตั้ง MariaDB 10.11 (รุ่นเดียวกับฐานจริง) หรือ MySQL 8.0 และมีที่ว่างอย่างน้อย 6 GB (เผื่อ binary log)
- เครื่องที่รันสคริปต์ต้องต่อได้ทั้งเครื่องทดสอบและฐาน HOSxP (HOSxP ใช้ค้น visit แบบอ่านอย่างเดียว)
- ไฟล์สำเนามีข้อมูลผู้ป่วย ห้ามนำออกนอกเครือข่ายโรงพยาบาล และให้ลบเมื่อซ้อมเสร็จ

แทนค่าใน `<...>` เอง และพิมพ์รหัสผ่านเมื่อโปรแกรมถาม อย่าใส่รหัสผ่านไว้ในคำสั่ง

## วิธีอัตโนมัติ (แนะนำ)

กรอก `.env.rehearsal` ตามข้อ 3 โดยใช้ผู้ใช้ที่มีสิทธิสร้างฐาน แล้วรัน:

```powershell
npx tsx scripts/maintenance/copy_repstm_to_rehearsal.ts --schema=hos
```

ตัวคัดลอกอ่านฐานจริงอย่างเดียว สร้างฐานซ้อม และเทียบจำนวนแถวกับค่าตรวจสอบทุกตาราง
ถ้าฐานซ้อมมีตารางอยู่แล้วจะหยุดโดยไม่แก้อะไร เมื่อสำเร็จให้ข้ามไปข้อ 4

## 1. คัดลอก 4 ตารางจากฐานจริง (อ่านอย่างเดียว ทำนอกเวลาบริการ)

```powershell
mariadb-dump --host=<เครื่องฐานจริง> --user=<ผู้ใช้> -p --single-transaction --quick --skip-lock-tables --default-character-set=utf8mb4 --result-file=D:\repstm_copy.sql hos repstm_import_batch repstm_import_row repstm_statement_data rep_data
```

## 2. สร้างฐานซ้อมบนเครื่องทดสอบ

เปิด `mariadb -u root -p` บนเครื่องทดสอบ แล้วรัน:

```sql
CREATE DATABASE hos_rehearsal CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'rehearsal'@'<IP เครื่องที่รันสคริปต์>' IDENTIFIED BY '<รหัสผ่านใหม่>';
GRANT ALL ON hos_rehearsal.* TO 'rehearsal'@'<IP เครื่องที่รันสคริปต์>';
USE hos_rehearsal;
SOURCE D:/repstm_copy.sql;
```

## 3. ตั้งค่า `.env.rehearsal` ที่โฟลเดอร์โครงการ

Git ไม่เก็บไฟล์นี้

```ini
REHEARSAL_DB_HOST=<IP เครื่องทดสอบ>
REHEARSAL_DB_PORT=3306
REHEARSAL_DB_NAME=hos_rehearsal
REHEARSAL_DB_USER=rehearsal
REHEARSAL_DB_PASSWORD=<รหัสผ่านใหม่>
```

## 4. ซ้อม

ดูแผนจากฐานจริง (อ่านอย่างเดียว):

```powershell
npx tsx scripts/maintenance/plan_repstm_eclaim_reclass.ts --schema=hos
```

ระยะ A เติม REP กู้ STM จริง และเติมรหัส Deny โดยยังไม่เปลี่ยนหมวดไฟล์:

```powershell
npx tsx scripts/maintenance/rehearse_repstm_eclaim_reclass.ts --stage=A
```

ระยะ B เอา `eclaim_` ที่เหลือออกจาก STM แล้วเปลี่ยนหมวดไฟล์เป็น REP (ทำได้เมื่อระยะ A ผ่าน)
การเปลี่ยนหมวดอยู่ในระยะ B เพราะรายงานข้ามไฟล์ที่ถูกแทนแล้ว ยอด STM จึงลดทันที:

```powershell
npx tsx scripts/maintenance/rehearse_repstm_eclaim_reclass.ts --stage=B
```

ระยะ A ค้น visit ทีละแถว จึงเพิ่มงานอ่านให้ฐาน HOSxP ให้รันนอกเวลาบริการ
ถ้าหยุดกลางทาง รันระยะเดิมซ้ำได้ ถ้าต้องการเริ่มใหม่ ให้ลบเฉพาะฐาน `hos_rehearsal` แล้วทำข้อ 2 อีกครั้ง

## เกณฑ์ผ่าน

- ทั้งสองระยะขึ้นว่า "ผ่าน"
- ยอด STM ก่อนและหลังตรงกับผลของสคริปต์แผนที่รันในช่วงเวลาเดียวกับการคัดลอก
- เคสสิทธิ์เกิดทันทีที่ถูกปฏิเสธมีรหัส D936 ใน REP

ผ่านการซ้อมแล้วยังไม่ถือว่าอนุญาตให้แก้ฐานจริง ต้องสำรองข้อมูลและขออนุมัติแยกทีละระยะ

## แก้ฐานจริงเฉพาะระยะ A

ทำนอกเวลาบริการ หลังได้รับอนุมัติ และหยุดนำเข้าไฟล์ REP/STM/INV ตั้งแต่ข้อ 1 จนจบข้อ 3
แทน `YYYYMMDD` ด้วยวันที่สำรอง ฐานสำรองอยู่บนเครื่องเดียวกับฐานซ้อม ต้องมีที่ว่างเพิ่มอีกอย่างน้อย 6 GB

1. สำรอง 4 ตารางและเทียบกับฐานจริง

```powershell
npx tsx scripts/maintenance/copy_repstm_to_rehearsal.ts --schema=hos --backup=hos_backup_YYYYMMDD
```

2. ตรวจความพร้อม (ไม่เขียนฐานจริง)

```powershell
npx tsx scripts/maintenance/apply_repstm_stage_a_live.ts --schema=hos --backup=hos_backup_YYYYMMDD
```

3. แก้ฐานจริงระยะ A

```powershell
npx tsx scripts/maintenance/apply_repstm_stage_a_live.ts --schema=hos --backup=hos_backup_YYYYMMDD --run --confirm=APPLY-A-hos
```

สคริปต์จะหยุดก่อนเขียนถ้าฐานสำรองไม่ตรงกับฐานจริง หรือมีการนำเข้าไฟล์ใน 10 นาทีที่ผ่านมา

## แก้ฐานจริงระยะ B

ระยะนี้ทำให้ยอด STM ในรายงานลดลง ทำได้เมื่อระยะ A เสร็จและฝ่ายบัญชีเห็นชอบตัวเลขแล้วเท่านั้น
ใช้ชื่อฐานสำรองใหม่ (เช่น `hos_b_backup_YYYYMMDD`) และเก็บฐานสำรองของระยะ A ไว้ หยุดนำเข้าไฟล์จนจบ

1. สำรองใหม่

```powershell
npx tsx scripts/maintenance/copy_repstm_to_rehearsal.ts --schema=hos --backup=hos_b_backup_YYYYMMDD
```

2. ตรวจความพร้อมและดูตัวเลขล่าสุด (ไม่เขียนฐานจริง)

```powershell
npx tsx scripts/maintenance/apply_repstm_stage_b_live.ts --schema=hos --backup=hos_b_backup_YYYYMMDD
```

3. ใส่จำนวนแถวและยอดที่ฝ่ายบัญชีเห็นชอบ ถ้าไม่ตรงกับฐานจริงสคริปต์จะหยุด

```powershell
npx tsx scripts/maintenance/apply_repstm_stage_b_live.ts --schema=hos --backup=hos_b_backup_YYYYMMDD --run --confirm=APPLY-B-hos --approved-rows=<จำนวนแถว> --approved-amount=<ยอดเงิน>
```

## กู้คืน

ถ้าต้องกู้คืน ให้ดูผลก่อนโดยไม่ใส่ `--run` และ `--confirm` แล้วจึงรัน
ฐานสำรองของระยะ B พากลับไปหลังระยะ A ส่วนของระยะ A พากลับไปก่อนแก้ทั้งหมด:

```powershell
npx tsx scripts/maintenance/undo_repstm_reclass.ts --target=live --schema=hos --backup=hos_backup_YYYYMMDD --run --confirm=UNDO-hos
```

การกู้คืนไม่แตะไฟล์ที่นำเข้าหลังการสำรอง
