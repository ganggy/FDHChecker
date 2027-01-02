-- สิทธิ์บัญชี HOSxP (MySQL/MariaDB) สำหรับ FDH Checker
-- ให้ผู้ดูแลฐานข้อมูลของโรงพยาบาลตรวจและรันเอง แก้ชื่อฐาน hos ชื่อบัญชี และที่อยู่เครื่องให้ตรงก่อน
-- CREATE USER 'fdh_hosxp'@'IP_เครื่อง_FDH' IDENTIFIED BY 'ตั้งรหัสผ่านเอง';

-- ส่วนที่ 1 จำเป็น: อ่านข้อมูล และใช้ตารางของโปรแกรมเองในฐาน HOSxP
GRANT SELECT, CREATE TEMPORARY TABLES ON `hos`.* TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`nhso_confirm_privilege` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`fdh_claim_status` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`mophclaim_send` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_palliative_item_delete_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';

-- ส่วนที่ 2 เลือกเปิด: งานที่แก้ข้อมูลใน HOSxP ไม่ให้สิทธิ์ส่วนนี้ โปรแกรมจะยังอ่าน ตรวจ และส่งออกได้
-- ตารางบันทึกร่องรอยก่อนแก้ข้อมูล ต้องให้พร้อมกับตารางใดๆ ในส่วนนี้
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`uc_walkin_insert_log` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`uc_walkin_clinical_fix_log` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_anc_dental_completion_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_audit_log` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_audit_history` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_change_right_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_fpg_screening_completion_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_herbal_diagnosis_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_ipd_walkin_delete_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_knee_completion_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_palliative_diag_delete_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_palliative_home_visit_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_palliative_restore_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT CREATE, ALTER, INDEX, INSERT, UPDATE, DELETE ON `hos`.`z_fdh_ppfs_screening_completion_audit` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- Authen Code และปิดสิทธิ
-- GRANT INSERT, DELETE ON `hos`.`authenhos` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`visit_pttype` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- ทันตกรรม
-- GRANT INSERT, UPDATE ON `hos`.`dtmain` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT INSERT, UPDATE, DELETE ON `hos`.`dental_icd` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT DELETE ON `hos`.`doctor_operation` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- การวินิจฉัยและรายการค่ารักษา
-- GRANT UPDATE ON `hos`.`ovst` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT INSERT, UPDATE, DELETE ON `hos`.`ovstdiag` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT INSERT, DELETE ON `hos`.`opitemrece` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`vn_stat` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- ผู้ป่วยในและข้อมูลผู้ป่วย
-- GRANT INSERT, UPDATE ON `hos`.`iptdiag` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`an_stat` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`patient` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- แพทย์แผนไทย
-- GRANT INSERT, UPDATE ON `hos`.`health_med_service` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT INSERT, UPDATE ON `hos`.`health_med_service_operation` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- รหัสมาตรฐานของรายการ (Master Data)
-- GRANT UPDATE ON `hos`.`drugitems` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`nondrugitems` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`s_drugitems` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- GRANT UPDATE ON `hos`.`pttype` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
-- เลขลำดับของ HOSxP ที่ใช้ตอนเพิ่มรายการ
-- GRANT INSERT, UPDATE ON `hos`.`serial` TO 'fdh_hosxp'@'IP_เครื่อง_FDH';
