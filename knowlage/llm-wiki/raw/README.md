# Raw Sources Layer (Immutable)

โฟลเดอร์ `raw/` เป็นชั้นเก็บแหล่งข้อมูลดิบ (Layer 1) ตามสถาปัตยกรรม LLM Wiki

- **กฎการใช้งาน:** ไฟล์ในชั้นนี้เป็นแบบ **อ่านอย่างเดียว (Immutable)** ห้ามแก้ไขเนื้อหาต้นฉบับหลังนำเข้า
- **แหล่งข้อมูลดิบเดิมในโปรเจกต์ที่ยังคงใช้งานร่วมกัน (ไม่ลบและไม่ย้ายเพื่อรักษา Backwards Compatibility):**
  - `knowlage/CLAIM_CHANNEL_CLASSIFICATION.md`
  - `knowlage/PPFS_2569_UPDATE_NOTES.md`
  - `knowlage/vault/MOPH_FDH_MANUAL_V3.md`
  - `knowlage/vault/MOPH_FDS_DATASET_V3_REVISION_2569.md`
  - `knowlage/vault/FDS_V3_IMPLEMENTATION_AND_GAP_ANALYSIS.md`
  - `knowlage/vault/REP_ERROR_CODE_CATALOG.md`
  - `knowlage/vault/CARDIOVASCULAR_SCREENING_2568.md`
  - `knowlage/ksp-vault/FDHChecker/`
  - `docs/FULL_SYSTEM_MANUAL.md`
- **ความปลอดภัย:** ห้ามนำไฟล์ที่มีข้อมูลส่วนบุคคลผู้ป่วย (HN, VN, AN, CID, ชื่อผู้ป่วย) หรือรหัสผ่าน/Token มาวางในโฟลเดอร์นี้
