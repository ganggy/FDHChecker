import { getUTFConnection, getRepstmConnection } from './connection.js';
import { activeHospitalDatabaseConfig } from '../hospitalDatabase.js';
import { FDH_EXPORT_LOG_TABLE_SQL } from '../fdhExportLog.js';

export const FDH_STATUS_IMPORT_LOG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_status_import_log (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    transaction_uid VARCHAR(191) NOT NULL,
    hcode VARCHAR(32) NOT NULL,
    environment VARCHAR(16) NOT NULL,
    response_status INT NULL,
    response_message VARCHAR(255) NULL,
    response_message_th TEXT NULL,
    request_payload JSON NOT NULL,
    response_payload JSON NOT NULL,
    imported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_transaction_uid (transaction_uid),
    INDEX idx_imported_at (imported_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const FDH_SUBMISSION_LOG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_submission_log (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_uid VARCHAR(64) NOT NULL,
    profile VARCHAR(32) NOT NULL,
    hcode VARCHAR(32) NOT NULL,
    environment VARCHAR(16) NOT NULL,
    request_count INT NOT NULL DEFAULT 0,
    record_count INT NOT NULL DEFAULT 0,
    request_digest CHAR(64) NOT NULL,
    response_status INT NULL,
    success TINYINT(1) NOT NULL DEFAULT 0,
    response_payload JSON NOT NULL,
    submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_batch_uid (batch_uid),
    INDEX idx_submitted_at (submitted_at),
    INDEX idx_success (success)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const FDH_CLAIM_STATUS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_claim_status (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vn VARCHAR(25) NULL,
    transaction_uid VARCHAR(191) NOT NULL,
    hcode VARCHAR(32) NULL,
    environment VARCHAR(16) NULL,
    fdh_reservation_status VARCHAR(64) NULL,
    fdh_reservation_datetime DATETIME NULL,
    fdh_claim_status_message VARCHAR(255) NULL,
    error_code VARCHAR(128) NULL,
    raw_payload JSON NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_transaction_uid (transaction_uid),
    INDEX idx_vn (vn),
    INDEX idx_reservation_status (fdh_reservation_status),
    INDEX idx_updated_at (updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/** โครงเดียวกับตารางที่ HOSxP รุ่นใหม่มีมาให้ ใช้เฉพาะโรงพยาบาลที่ฐาน HOSxP ยังไม่มีตารางนี้ */
export const HOSXP_FDH_CLAIM_STATUS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_claim_status (
    fdh_claim_status_id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vn VARCHAR(13) NULL,
    hn VARCHAR(9) NULL,
    fdh_claim_status_datetime DATETIME NULL,
    fdh_claim_status_response TEXT NULL,
    fdh_claim_status_message VARCHAR(100) NULL,
    error_code VARCHAR(128) NULL,
    staff_entry VARCHAR(50) NULL,
    last_update DATETIME NULL,
    transaction_uid VARCHAR(100) NULL,
    hcode VARCHAR(32) NULL,
    environment VARCHAR(16) NULL,
    fdh_reservation_req_message TEXT NULL,
    fdh_reservation_status CHAR(1) NULL,
    fdh_reservation_datetime DATETIME NULL,
    fdh_reservation_resp_message TEXT NULL,
    fdh_cancel_status CHAR(1) NULL,
    fdh_cancel_datetime DATETIME NULL,
    fdh_cancel_staff VARCHAR(100) NULL,
    fdh_act_amt DOUBLE(12,2) NULL,
    fdh_settle_at VARCHAR(255) NULL,
    raw_payload LONGTEXT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    fdh_stm_period VARCHAR(255) NULL,
    UNIQUE KEY vn (vn),
    UNIQUE KEY uk_transaction_uid (transaction_uid),
    KEY idx_vn (vn),
    KEY idx_reservation_status (fdh_reservation_status),
    KEY idx_updated_at (updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=tis620
`;

export const AUTHEN_SYNC_LOG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS authen_sync_log (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vn VARCHAR(25) NOT NULL,
    cid VARCHAR(13) NULL,
    hn VARCHAR(25) NULL,
    vstdate DATE NULL,
    claim_code VARCHAR(100) NULL,
    authen_type VARCHAR(50) NULL,
    authen_datetime DATETIME NULL,
    status VARCHAR(32) NOT NULL,
    message TEXT NULL,
    request_url TEXT NULL,
    response_payload JSON NULL,
    synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_vn (vn),
    INDEX idx_synced_at (synced_at),
    INDEX idx_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const AUTHEN_SYNC_CANCEL_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS authen_sync_cancel (
    vn VARCHAR(25) NOT NULL PRIMARY KEY,
    cid VARCHAR(13) NULL,
    vstdate DATE NULL,
    reason VARCHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_cid (cid),
    INDEX idx_vstdate (vstdate)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const NHSO_CONFIRM_PRIVILEGE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS nhso_confirm_privilege (
    nhso_confirm_privilege_id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vn VARCHAR(25) NOT NULL,
    nhso_seq VARCHAR(100) NULL,
    nhso_authen_code VARCHAR(20) NULL,
    nhso_request_json TEXT NULL,
    nhso_reponse_json TEXT NULL,
    nhso_requst_datetime DATETIME NULL,
    nhso_response_datetime DATETIME NULL,
    confirm_staff VARCHAR(50) NULL,
    nhso_status CHAR(1) NULL,
    debt_id INT NULL,
    nhso_total_amount DOUBLE(18,2) NULL,
    nhso_cancel_response TEXT NULL,
    nhso_cancel_datetime DATETIME NULL,
    cancel_staff VARCHAR(50) NULL,
    nhso_confirm_type_id INT NULL,
    fdh_send_status CHAR(1) NULL,
    fdh_transaction_id VARCHAR(100) NULL,
    pttype CHAR(2) NULL,
    nhso_privilege_amount DOUBLE(18,2) NULL,
    nhso_cash_amount DOUBLE(18,2) NULL,
    testzone VARCHAR(1) NULL,
    sourceID VARCHAR(20) NULL,
    UNIQUE KEY uk_vn (vn)
  ) ENGINE=InnoDB DEFAULT CHARSET=tis620
`;

export const REPSTM_IMPORT_BATCH_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS repstm_import_batch (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    data_type VARCHAR(16) NOT NULL,
    source_filename VARCHAR(255) NOT NULL,
    file_size BIGINT NULL,
    file_hash VARCHAR(64) NULL,
    batch_hash VARCHAR(64) NULL,
    logical_hash VARCHAR(64) NULL,
    completeness_score BIGINT NOT NULL DEFAULT 0,
    distinct_record_count INT NOT NULL DEFAULT 0,
    column_count INT NOT NULL DEFAULT 0,
    non_empty_cell_count INT NOT NULL DEFAULT 0,
    replaces_batch_id BIGINT NULL,
    sheet_name VARCHAR(255) NULL,
    is_subfile TINYINT(1) NOT NULL DEFAULT 0,
    hcode VARCHAR(16) NULL,
    imported_by VARCHAR(128) NULL,
    row_count INT NOT NULL DEFAULT 0,
    notes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_data_type_batch_hash (data_type, batch_hash),
    INDEX idx_data_type_logical_hash (data_type, logical_hash),
    INDEX idx_file_hash (file_hash),
    INDEX idx_source_filename (source_filename),
    INDEX idx_replaces_batch_id (replaces_batch_id),
    INDEX idx_hcode (hcode),
    INDEX idx_data_type_created_at (data_type, created_at),
    INDEX idx_created_at (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const REPSTM_IMPORT_ROW_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS repstm_import_row (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    data_type VARCHAR(16) NOT NULL,
    row_no INT NOT NULL,
    ref_key VARCHAR(191) NULL,
    row_identity VARCHAR(191) NULL,
    hn VARCHAR(32) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    cid VARCHAR(32) NULL,
    amount DECIMAL(15,2) NULL,
    service_date VARCHAR(32) NULL,
    raw_data JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_batch_id (batch_id),
    INDEX idx_data_type_created_at (data_type, created_at),
    INDEX idx_data_type_id (data_type, id),
    INDEX idx_ref_key (ref_key),
    INDEX idx_data_type_row_identity (data_type, row_identity),
    INDEX idx_batch_row_identity (batch_id, row_identity),
    CONSTRAINT fk_repstm_import_row_batch
      FOREIGN KEY (batch_id) REFERENCES repstm_import_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const FDH_CLAIM_DETAIL_BATCH_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_claim_detail_batch (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    source_filename VARCHAR(255) NOT NULL,
    batch_hash VARCHAR(64) NULL,
    sheet_name VARCHAR(255) NULL,
    imported_by VARCHAR(128) NULL,
    row_count INT NOT NULL DEFAULT 0,
    op_count INT NOT NULL DEFAULT 0,
    ip_count INT NOT NULL DEFAULT 0,
    notes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_fdh_claim_detail_hash (batch_hash),
    INDEX idx_created_at (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const FDH_CLAIM_DETAIL_ROW_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS fdh_claim_detail_row (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    row_no INT NOT NULL,
    claim_code VARCHAR(191) NULL,
    hn VARCHAR(32) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    patient_type VARCHAR(16) NULL,
    service_datetime DATETIME NULL,
    admit_datetime DATETIME NULL,
    discharge_datetime DATETIME NULL,
    privilege_use VARCHAR(32) NULL,
    sent_at DATETIME NULL,
    upload_uid VARCHAR(191) NULL,
    maininscl VARCHAR(32) NULL,
    claim_status VARCHAR(128) NULL,
    raw_data JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_claim_code (claim_code),
    INDEX idx_batch_id (batch_id),
    INDEX idx_hn (hn),
    INDEX idx_vn (vn),
    INDEX idx_an (an),
    INDEX idx_patient_type (patient_type),
    INDEX idx_claim_status (claim_status),
    INDEX idx_sent_at (sent_at),
    CONSTRAINT fk_fdh_claim_detail_batch
      FOREIGN KEY (batch_id) REFERENCES fdh_claim_detail_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const REP_DATA_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS rep_data (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    record_uid VARCHAR(191) NOT NULL,
    rep_no VARCHAR(64) NULL,
    seq_no VARCHAR(32) NULL,
    tran_id VARCHAR(191) NULL,
    hcode VARCHAR(16) NULL,
    hn VARCHAR(32) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    pid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NULL,
    patient_type VARCHAR(64) NULL,
    department VARCHAR(8) NULL,
    admdate DATETIME NULL,
    dchdate DATETIME NULL,
    senddate DATETIME NULL,
    maininscl VARCHAR(32) NULL,
    subinscl VARCHAR(32) NULL,
    errorcode VARCHAR(128) NULL,
    verifycode VARCHAR(128) NULL,
    projectcode VARCHAR(128) NULL,
    filename VARCHAR(255) NOT NULL,
    filefrom VARCHAR(32) NOT NULL DEFAULT 'NHSO',
    percentpay DECIMAL(7,2) NULL,
    income DECIMAL(15,2) NULL,
    compensated DECIMAL(15,2) NULL,
    nhso DECIMAL(15,2) NULL,
    agency DECIMAL(15,2) NULL,
    hc DECIMAL(15,2) NULL,
    ae DECIMAL(15,2) NULL,
    inst DECIMAL(15,2) NULL,
    op DECIMAL(15,2) NULL,
    ip DECIMAL(15,2) NULL,
    dmis DECIMAL(15,2) NULL,
    drug DECIMAL(15,2) NULL,
    ontop DECIMAL(15,2) NULL,
    diff DECIMAL(15,2) NULL,
    down_amount DECIMAL(15,2) NULL,
    up_amount DECIMAL(15,2) NULL,
    yymm VARCHAR(4) NULL,
    yearbudget VARCHAR(4) NULL,
    raw_data JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_record_uid (record_uid),
    INDEX idx_batch_id (batch_id),
    INDEX idx_tran_id (tran_id),
    INDEX idx_hn (hn),
    INDEX idx_vn (vn),
    INDEX idx_an (an),
    INDEX idx_filename (filename),
    INDEX idx_department (department),
    CONSTRAINT fk_rep_data_batch
      FOREIGN KEY (batch_id) REFERENCES repstm_import_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const REP_DATA_VERIFY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS rep_data_verify LIKE rep_data
`;

export const REPSTM_STATEMENT_DATA_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS repstm_statement_data (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    data_type VARCHAR(8) NOT NULL,
    record_uid VARCHAR(191) NOT NULL,
    statement_no VARCHAR(128) NULL,
    tran_id VARCHAR(191) NULL,
    hcode VARCHAR(16) NULL,
    hn VARCHAR(32) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    pid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NULL,
    patient_type VARCHAR(64) NULL,
    department VARCHAR(8) NULL,
    service_datetime DATETIME NULL,
    senddate DATETIME NULL,
    maininscl VARCHAR(32) NULL,
    subinscl VARCHAR(32) NULL,
    errorcode VARCHAR(128) NULL,
    verifycode VARCHAR(128) NULL,
    amount DECIMAL(15,2) NULL,
    paid_amount DECIMAL(15,2) NULL,
    invoice_amount DECIMAL(15,2) NULL,
    filename VARCHAR(255) NOT NULL,
    filefrom VARCHAR(32) NOT NULL DEFAULT 'NHSO',
    matched_visit_code VARCHAR(32) NULL,
    matched_status VARCHAR(16) NOT NULL DEFAULT 'unmatched',
    raw_data JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_statement_record (data_type, record_uid),
    INDEX idx_statement_batch_id (batch_id),
    INDEX idx_statement_data_type (data_type),
    INDEX idx_statement_tran_id (tran_id),
    INDEX idx_statement_vn (vn),
    INDEX idx_statement_an (an),
    INDEX idx_statement_hn (hn),
    INDEX idx_statement_errorcode (errorcode),
    INDEX idx_statement_service_datetime (service_datetime),
    CONSTRAINT fk_statement_batch
      FOREIGN KEY (batch_id) REFERENCES repstm_import_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const REPSTM_DELETE_AUDIT_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS repstm_delete_audit (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    delete_scope VARCHAR(16) NOT NULL,
    data_type VARCHAR(16) NULL,
    batch_id BIGINT NULL,
    source_filename VARCHAR(255) NULL,
    deleted_row_count INT NOT NULL DEFAULT 0,
    deleted_row_ids JSON NULL,
    deleted_by VARCHAR(128) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_delete_audit_batch (batch_id),
    INDEX idx_delete_audit_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_BATCH_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_batch (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_no VARCHAR(64) NOT NULL,
    patient_type VARCHAR(8) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_by VARCHAR(128) NULL,
    notes TEXT NULL,
    item_count INT NOT NULL DEFAULT 0,
    total_receivable DECIMAL(15,2) NOT NULL DEFAULT 0,
    opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
    collected_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    closing_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_batch_no (batch_no),
    INDEX idx_created_at (created_at),
    INDEX idx_period (start_date, end_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const CLAIM_WORK_QUEUE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS claim_work_queue (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    vn VARCHAR(25) NOT NULL,
    hn VARCHAR(25) NULL,
    patient_name VARCHAR(255) NULL,
    fund VARCHAR(128) NULL,
    service_date DATE NULL,
    queue_status VARCHAR(32) NOT NULL DEFAULT 'pending_mr',
    assigned_to VARCHAR(128) NULL,
    notes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_vn (vn),
    INDEX idx_queue_status (queue_status),
    INDEX idx_service_date (service_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const CLAIM_REJECT_NOTE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS claim_reject_note (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    rep_data_id BIGINT NULL,
    tran_id VARCHAR(191) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NULL,
    errorcode VARCHAR(128) NULL,
    verifycode VARCHAR(128) NULL,
    resolve_status VARCHAR(32) NOT NULL DEFAULT 'open',
    note TEXT NULL,
    assigned_to VARCHAR(128) NULL,
    resolved_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_tran_id (tran_id),
    INDEX idx_vn (vn),
    INDEX idx_resolve_status (resolve_status),
    INDEX idx_errorcode (errorcode)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_ITEM_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_item (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    patient_type VARCHAR(8) NOT NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NULL,
    cid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NULL,
    pttype VARCHAR(16) NULL,
    pttype_name VARCHAR(255) NULL,
    hipdata_code VARCHAR(32) NULL,
    service_date DATE NULL,
    claimable_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    rep_amount DECIMAL(15,2) NULL,
    diff_amount DECIMAL(15,2) NULL,
    claim_summary TEXT NULL,
    raw_data JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_batch_id (batch_id),
    INDEX idx_vn (vn),
    INDEX idx_an (an),
    INDEX idx_hn (hn),
    CONSTRAINT fk_receivable_item_batch
      FOREIGN KEY (batch_id) REFERENCES receivable_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_SETTLEMENT_BATCH_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_settlement_batch (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    settlement_no VARCHAR(64) NOT NULL,
    payer_type VARCHAR(32) NOT NULL DEFAULT 'NHSO',
    statement_no VARCHAR(128) NULL,
    transfer_date DATE NOT NULL,
    bank_account VARCHAR(128) NULL,
    total_claimable DECIMAL(15,2) NOT NULL DEFAULT 0,
    total_received DECIMAL(15,2) NOT NULL DEFAULT 0,
    total_diff DECIMAL(15,2) NOT NULL DEFAULT 0,
    total_disallowance DECIMAL(15,2) NOT NULL DEFAULT 0,
    total_overpay DECIMAL(15,2) NOT NULL DEFAULT 0,
    item_count INT NOT NULL DEFAULT 0,
    created_by VARCHAR(128) NULL,
    notes TEXT NULL,
    journal_payload JSON NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    voided_by VARCHAR(128) NULL,
    voided_at DATETIME NULL,
    void_reason VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_settlement_no (settlement_no),
    INDEX idx_statement_no (statement_no),
    INDEX idx_transfer_date (transfer_date),
    INDEX idx_created_at (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const ensureSettlementBatchVoidColumns = async (connection: any): Promise<void> => {
  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'receivable_settlement_batch'`
  );
  const existingColumns = new Set(
    (Array.isArray(columnRows) ? columnRows : []).map((row: any) => String(row.COLUMN_NAME || '').toLowerCase())
  );
  const columns: Array<[string, string]> = [
    ['status', "ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' AFTER journal_payload"],
    ['voided_by', 'ADD COLUMN voided_by VARCHAR(128) NULL AFTER status'],
    ['voided_at', 'ADD COLUMN voided_at DATETIME NULL AFTER voided_by'],
    ['void_reason', 'ADD COLUMN void_reason VARCHAR(255) NULL AFTER voided_at'],
  ];
  for (const [colName, alterSql] of columns) {
    if (!existingColumns.has(colName)) {
      try {
        await connection.query(`ALTER TABLE receivable_settlement_batch ${alterSql}`);
        console.log(`[Schema] Added missing column '${colName}' to receivable_settlement_batch`);
      } catch (err) {
        console.warn(`[Schema] Unable to add column '${colName}' to receivable_settlement_batch:`, err);
      }
    }
  }
};

export const RECEIVABLE_SETTLEMENT_ITEM_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_settlement_item (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    settlement_batch_id BIGINT NOT NULL,
    patient_type VARCHAR(8) NOT NULL DEFAULT 'OPD',
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NULL,
    cid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NULL,
    service_date DATE NULL,
    pttype VARCHAR(16) NULL,
    pttype_name VARCHAR(255) NULL,
    hipdata_code VARCHAR(32) NULL,
    debtor_code VARCHAR(32) NULL,
    revenue_code VARCHAR(32) NULL,
    claimable_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    diff_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    settle_action VARCHAR(32) NOT NULL DEFAULT 'full',
    error_code VARCHAR(128) NULL,
    statement_record_id BIGINT NULL,
    notes VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_settlement_batch_id (settlement_batch_id),
    INDEX idx_vn (vn),
    INDEX idx_an (an),
    INDEX idx_hn (hn),
    INDEX idx_statement_record_id (statement_record_id),
    CONSTRAINT fk_settlement_item_batch
      FOREIGN KEY (settlement_batch_id) REFERENCES receivable_settlement_batch(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

const ensureSettlementItemPaymentIndex = async (connection: any): Promise<void> => {
  const [rows] = await connection.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'receivable_settlement_item'
       AND INDEX_NAME = 'idx_statement_record_id' LIMIT 1`
  );
  if (Array.isArray(rows) && rows.length > 0) return;
  try {
    await connection.query(
      'ALTER TABLE receivable_settlement_item ADD INDEX idx_statement_record_id (statement_record_id)'
    );
  } catch (err) {
    console.warn('[Schema] Unable to add idx_statement_record_id to receivable_settlement_item:', err);
  }
};

/** เงินหนึ่งก้อนมี active_key ได้แถวเดียว เมื่อยกเลิกการตัดหนี้จะเป็น NULL และเก็บแถวไว้เป็นประวัติ */
export const RECEIVABLE_PAYMENT_USAGE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_payment_usage (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    active_key VARCHAR(200) NULL,
    payment_source VARCHAR(8) NOT NULL,
    record_uid VARCHAR(191) NOT NULL,
    paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
    used_by_type VARCHAR(16) NOT NULL,
    used_by_ref VARCHAR(64) NOT NULL,
    subledger_id BIGINT NULL,
    settled_amount DECIMAL(15,2) NULL,
    writeoff_amount DECIMAL(15,2) NULL,
    over_amount DECIMAL(15,2) NULL,
    created_by VARCHAR(128) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    released_by VARCHAR(128) NULL,
    released_at DATETIME NULL,
    UNIQUE KEY uk_payment_active (active_key),
    INDEX idx_payment_used_by (used_by_type, used_by_ref),
    INDEX idx_payment_subledger (subledger_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/** ฐานข้อมูลที่สร้างตารางนี้ก่อนมียอดแยกรายชุด */
const ensurePaymentUsageAmountColumns = async (connection: any): Promise<void> => {
  const [rows] = await connection.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'receivable_payment_usage'
       AND COLUMN_NAME IN ('settled_amount', 'writeoff_amount', 'over_amount')`
  );
  if (Array.isArray(rows) && rows.length === 3) return;
  await connection.query(
    `ALTER TABLE receivable_payment_usage
     ADD COLUMN settled_amount DECIMAL(15,2) NULL AFTER subledger_id,
     ADD COLUMN writeoff_amount DECIMAL(15,2) NULL AFTER settled_amount,
     ADD COLUMN over_amount DECIMAL(15,2) NULL AFTER writeoff_amount,
     ADD INDEX idx_payment_subledger (subledger_id)`
  );
};

export const RECEIVABLE_SETTLEMENT_ATTACHMENT_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_settlement_attachment (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    scope VARCHAR(16) NOT NULL,
    settlement_batch_id BIGINT NULL,
    fund_key VARCHAR(32) NULL,
    patient_type VARCHAR(8) NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NULL,
    doc_type VARCHAR(64) NOT NULL DEFAULT 'OTHER',
    doc_label VARCHAR(160) NULL,
    original_filename VARCHAR(255) NOT NULL,
    stored_filename VARCHAR(255) NOT NULL,
    storage_rel_path VARCHAR(512) NOT NULL,
    mime_type VARCHAR(128) NOT NULL,
    file_size BIGINT NOT NULL DEFAULT 0,
    sha256 VARCHAR(64) NOT NULL,
    notes VARCHAR(255) NULL,
    uploaded_by VARCHAR(128) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_attach_batch (settlement_batch_id),
    INDEX idx_attach_visit (patient_type, vn, an),
    INDEX idx_attach_hn (hn),
    INDEX idx_attach_fund (fund_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_RVP_CLAIM_REQUEST_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_rvp_claim_request (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    claim_doc_no VARCHAR(64) NOT NULL,
    patient_type ENUM('OPD', 'IPD') NOT NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NOT NULL,
    cid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NOT NULL,
    vstdate DATE NULL,
    dchdate DATE NULL,
    pttype VARCHAR(16) NULL,
    pttype_name VARCHAR(255) NULL,
    debtor_account_code VARCHAR(32) NULL,
    debtor_account_name VARCHAR(255) NULL,
    accident_date DATE NULL,
    accident_place VARCHAR(255) NULL,
    vehicle_plate VARCHAR(64) NULL,
    policy_no VARCHAR(100) NULL,
    insurance_company VARCHAR(255) NULL,
    rvp_claim_ref VARCHAR(120) NULL,
    claim_benefit_type ENUM('INITIAL_30K', 'EXCESS_FAULT', 'DEAD_OR_DISABILITY', 'OTHER') NOT NULL DEFAULT 'INITIAL_30K',
    total_hospital_charge DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    paid_by_patient DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    requested_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    approved_amount DECIMAL(14,2) NULL,
    settled_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    settlement_batch_id BIGINT NULL,
    settlement_no VARCHAR(64) NULL,
    status ENUM('DRAFT', 'SUBMITTED', 'PARTIAL_SETTLED', 'SETTLED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    pdx VARCHAR(32) NULL,
    pdx_name VARCHAR(500) NULL,
    clinical_summary TEXT NULL,
    note TEXT NULL,
    created_by VARCHAR(64) NOT NULL,
    updated_by VARCHAR(64) NULL,
    submitted_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_rvp_claim_doc_no (claim_doc_no),
    INDEX idx_rvp_visit (patient_type, vn, an),
    INDEX idx_rvp_hn (hn),
    INDEX idx_rvp_status (status),
    INDEX idx_rvp_settlement_batch (settlement_batch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_POSTING_PERIOD_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_posting_period (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_code VARCHAR(64) NOT NULL UNIQUE,
    period_label VARCHAR(255) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    patient_scope ENUM('ALL', 'OPD', 'IPD') NOT NULL DEFAULT 'ALL',
    total_cases INT NOT NULL DEFAULT 0,
    opd_cases INT NOT NULL DEFAULT 0,
    ipd_cases INT NOT NULL DEFAULT 0,
    total_income DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    total_paid DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    total_net_debt DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    status ENUM('LOCKED', 'CANCELLED') NOT NULL DEFAULT 'LOCKED',
    notes TEXT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_post_period_dates (start_date, end_date),
    INDEX idx_post_period_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_POSTING_SNAPSHOT_ITEM_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_posting_snapshot_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_id BIGINT NOT NULL,
    visit_key VARCHAR(64) NOT NULL,
    patient_type ENUM('OPD', 'IPD') NOT NULL,
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NOT NULL,
    cid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NOT NULL,
    service_date DATE NOT NULL,
    pttype VARCHAR(16) NOT NULL,
    pttype_name VARCHAR(255) NULL,
    debtor_code VARCHAR(32) NOT NULL,
    debtor_name VARCHAR(255) NOT NULL,
    total_income DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    net_debt DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    UNIQUE KEY uk_period_visit (period_id, visit_key),
    INDEX idx_period_type (period_id, patient_type)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const RECEIVABLE_ADJUSTMENT_MEMO_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS receivable_adjustment_memo (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    memo_no VARCHAR(64) NOT NULL UNIQUE,
    doc_book_no VARCHAR(128) NULL,
    memo_date DATE NOT NULL,
    period_id BIGINT NULL,
    period_label VARCHAR(255) NULL,
    start_date DATE NULL,
    end_date DATE NULL,
    subject VARCHAR(500) NOT NULL,
    to_recipient VARCHAR(255) NOT NULL,
    department_name VARCHAR(255) NOT NULL,
    reason_summary TEXT NULL,
    total_cases INT NOT NULL DEFAULT 0,
    total_old_debt DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    total_new_debt DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    net_diff_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    summary_by_account_json LONGTEXT NOT NULL,
    items_json LONGTEXT NOT NULL,
    prepared_by_name VARCHAR(255) NULL,
    prepared_by_position VARCHAR(255) NULL,
    reviewer_name VARCHAR(255) NULL,
    reviewer_position VARCHAR(255) NULL,
    approver_name VARCHAR(255) NULL,
    approver_position VARCHAR(255) NULL,
    status ENUM('ISSUED', 'CANCELLED') NOT NULL DEFAULT 'ISSUED',
    cancelled_by VARCHAR(64) NULL,
    cancelled_at DATETIME NULL,
    cancel_reason VARCHAR(255) NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_adj_memo_period (period_id),
    INDEX idx_adj_memo_date (memo_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const ensureAdjustmentMemoCancelColumns = async (connection: any): Promise<void> => {
  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'receivable_adjustment_memo'`
  );
  const existingColumns = new Set(
    (Array.isArray(columnRows) ? columnRows : []).map((row: any) => String(row.COLUMN_NAME || '').toLowerCase())
  );
  const columns: Array<[string, string]> = [
    ['cancelled_by', 'ADD COLUMN cancelled_by VARCHAR(64) NULL AFTER status'],
    ['cancelled_at', 'ADD COLUMN cancelled_at DATETIME NULL AFTER cancelled_by'],
    ['cancel_reason', 'ADD COLUMN cancel_reason VARCHAR(255) NULL AFTER cancelled_at'],
  ];
  for (const [colName, alterSql] of columns) {
    if (existingColumns.has(colName)) continue;
    try {
      await connection.query(`ALTER TABLE receivable_adjustment_memo ${alterSql}`);
      console.log(`[Schema] Added missing column '${colName}' to receivable_adjustment_memo`);
    } catch (err) {
      console.warn(`[Schema] Unable to add column '${colName}' to receivable_adjustment_memo:`, err);
    }
  }
};

export const AR_TRIAL_BALANCE_PERIOD_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ar_trial_balance_period (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_ym CHAR(7) NOT NULL UNIQUE,
    period_label VARCHAR(255) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    due_date DATE NOT NULL,
    status ENUM('OPEN', 'LOCKED') NOT NULL DEFAULT 'OPEN',
    locked_by VARCHAR(64) NULL,
    locked_at DATETIME NULL,
    unlocked_by VARCHAR(64) NULL,
    unlocked_at DATETIME NULL,
    unlock_reason TEXT NULL,
    audit_log_json LONGTEXT NULL,
    dr_source VARCHAR(32) NULL,
    notes TEXT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ar_tb_period_dates (start_date, end_date),
    INDEX idx_ar_tb_period_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const AR_TRIAL_BALANCE_LINE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ar_trial_balance_line (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_id BIGINT NOT NULL,
    account_code VARCHAR(32) NOT NULL,
    account_name VARCHAR(255) NOT NULL,
    opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    debit_posting DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    debit_adjustment DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    credit_settlement DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    credit_adjustment DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    closing_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    itemized_opening_total DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    unmatched_opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    is_capitation_cleared TINYINT(1) NOT NULL DEFAULT 0,
    notes VARCHAR(500) NULL,
    UNIQUE KEY uk_ar_tb_line (period_id, account_code),
    INDEX idx_ar_tb_line_period (period_id),
    INDEX idx_ar_tb_line_account (account_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const AR_TRIAL_BALANCE_MANUAL_ENTRY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ar_trial_balance_manual_entry (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_id BIGINT NOT NULL,
    account_code VARCHAR(32) NOT NULL,
    entry_type ENUM('CAPITATION_CLEAR', 'MANUAL_DEBIT', 'MANUAL_CREDIT', 'UNMATCHED_CLEAR') NOT NULL,
    amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    entry_date DATE NOT NULL,
    ref_no VARCHAR(128) NULL,
    description VARCHAR(500) NULL,
    auto_match_batch_id VARCHAR(64) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    voided_by VARCHAR(64) NULL,
    voided_at DATETIME NULL,
    void_reason VARCHAR(255) NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ar_tb_manual_period (period_id),
    INDEX idx_ar_tb_manual_account (period_id, account_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const AR_SUBLEDGER_ITEM_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ar_subledger_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    visit_key VARCHAR(64) NOT NULL,
    account_code VARCHAR(32) NOT NULL,
    account_name VARCHAR(255) NOT NULL,
    origin_type ENUM('OPENING_IMPORT', 'OPENING_HOSXP', 'MONTHLY_POSTING') NOT NULL,
    origin_period_ym CHAR(7) NOT NULL,
    patient_type ENUM('OPD', 'IPD') NOT NULL DEFAULT 'OPD',
    vn VARCHAR(32) NULL,
    an VARCHAR(32) NULL,
    hn VARCHAR(32) NOT NULL,
    cid VARCHAR(32) NULL,
    patient_name VARCHAR(255) NOT NULL,
    service_date DATE NOT NULL,
    pttype VARCHAR(16) NULL,
    pttype_name VARCHAR(255) NULL,
    initial_debt DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    settled_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    adjusted_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    remaining_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    status ENUM('OPEN', 'PARTIAL', 'SETTLED', 'WRITTEN_OFF') NOT NULL DEFAULT 'OPEN',
    last_settled_date DATE NULL,
    notes VARCHAR(500) NULL,
    counterparty_name VARCHAR(255) NULL,
    doc_no VARCHAR(64) NULL,
    rep_no VARCHAR(64) NULL,
    writeoff_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    over_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    auto_match_batch_id VARCHAR(64) NULL,
    source_sheet VARCHAR(100) NULL,
    date_anomaly VARCHAR(32) NULL,
    capitation_amount DECIMAL(15,2) NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_ar_subledger_visit_acc (visit_key, account_code),
    INDEX idx_ar_subledger_acc_status (account_code, status),
    INDEX idx_ar_subledger_origin (origin_period_ym),
    INDEX idx_ar_subledger_service_date (service_date),
    INDEX idx_ar_subledger_vn (vn),
    INDEX idx_ar_subledger_an (an),
    INDEX idx_ar_subledger_hn (hn)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/** อยู่ในฐาน HOSxP ใช้ชุดอักษรเดียวกับตารางของ HOSxP เพื่อให้เทียบรหัสกับตารางอื่นได้ */
export const MOPHCLAIM_SEND_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS mophclaim_send (
    vn VARCHAR(25) NOT NULL,
    type VARCHAR(10) NOT NULL,
    senddate DATE NULL,
    flag CHAR(1) NULL,
    transaction_uid VARCHAR(100) NULL,
    note VARCHAR(200) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (vn, type),
    INDEX idx_flag (flag),
    INDEX idx_senddate (senddate)
  ) ENGINE=InnoDB DEFAULT CHARSET=tis620
`;

export const SMT_BUDGET_TRANSFER_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS smt_budget_transfers (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    hcode VARCHAR(32) NOT NULL,
    budget_year VARCHAR(10) NOT NULL,
    run_date DATE NOT NULL,
    posting_date VARCHAR(20) NULL,
    batch_no VARCHAR(50) NOT NULL,
    ref_doc_no VARCHAR(100) NOT NULL,
    fund_name VARCHAR(255) NULL,
    fund_group VARCHAR(100) NULL,
    fund_descr VARCHAR(255) NULL,
    efund_desc VARCHAR(255) NULL,
    budget_source VARCHAR(50) NULL,
    moph_id VARCHAR(50) NULL,
    moph_desc VARCHAR(255) NULL,
    amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    wait_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    debt_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    bond_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    vat_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    net_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    bank_name VARCHAR(255) NULL,
    pmnt_stts VARCHAR(20) NOT NULL DEFAULT '',
    mou_grp_code VARCHAR(50) NULL,
    efund_cd VARCHAR(20) NULL,
    sfund_cd VARCHAR(20) NULL,
    raw_payload JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_smt_transfer (hcode, budget_year, batch_no, ref_doc_no, run_date, mou_grp_code, efund_cd, sfund_cd, moph_id, pmnt_stts),
    INDEX idx_hcode_year (hcode, budget_year),
    INDEX idx_ref_doc_no (ref_doc_no),
    INDEX idx_moph_id (moph_id),
    INDEX idx_run_date (run_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const ensureSmtBudgetTransferSchema = async (connection: any): Promise<void> => {
  await connection.query(SMT_BUDGET_TRANSFER_TABLE_SQL);

  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'smt_budget_transfers'`
  );
  const existingColumns = new Set(
    (Array.isArray(columnRows) ? columnRows : [])
      .map((row: any) => String(row.COLUMN_NAME || '').toLowerCase())
  );

  const columns: Array<[string, string]> = [
    ['posting_date', 'ADD COLUMN posting_date VARCHAR(20) NULL AFTER run_date'],
    ['fund_group', 'ADD COLUMN fund_group VARCHAR(100) NULL AFTER fund_name'],
    ['fund_descr', 'ADD COLUMN fund_descr VARCHAR(255) NULL AFTER fund_group'],
    ['efund_desc', 'ADD COLUMN efund_desc VARCHAR(255) NULL AFTER fund_descr'],
    ['budget_source', 'ADD COLUMN budget_source VARCHAR(50) NULL AFTER efund_desc'],
    ['moph_id', 'ADD COLUMN moph_id VARCHAR(50) NULL AFTER budget_source'],
    ['moph_desc', 'ADD COLUMN moph_desc VARCHAR(255) NULL AFTER moph_id'],
    ['wait_amount', 'ADD COLUMN wait_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER amount'],
    ['debt_amount', 'ADD COLUMN debt_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER wait_amount'],
    ['bond_amount', 'ADD COLUMN bond_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER debt_amount'],
    ['vat_amount', 'ADD COLUMN vat_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER bond_amount'],
    ['net_total', 'ADD COLUMN net_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER vat_amount'],
    ['bank_name', 'ADD COLUMN bank_name VARCHAR(255) NULL AFTER net_total'],
    ['pmnt_stts', "ADD COLUMN pmnt_stts VARCHAR(20) NOT NULL DEFAULT '' AFTER bank_name"],
    ['mou_grp_code', 'ADD COLUMN mou_grp_code VARCHAR(50) NULL AFTER pmnt_stts'],
    ['efund_cd', 'ADD COLUMN efund_cd VARCHAR(20) NULL AFTER mou_grp_code'],
    ['sfund_cd', 'ADD COLUMN sfund_cd VARCHAR(20) NULL AFTER efund_cd'],
    ['raw_payload', 'ADD COLUMN raw_payload JSON NULL AFTER sfund_cd'],
  ];

  for (const [colName, alterSql] of columns) {
    if (!existingColumns.has(colName)) {
      try {
        await connection.query(`ALTER TABLE smt_budget_transfers ${alterSql}`);
        console.log(`[Schema] Added missing column '${colName}' to smt_budget_transfers`);
      } catch (err) {
        console.warn(`[Schema] Unable to add column '${colName}' to smt_budget_transfers:`, err);
      }
    }
  }

  // Ensure unique key uk_smt_transfer includes sfund_cd, moph_id, pmnt_stts
  try {
    const [indexRows] = await connection.query(
      `SELECT INDEX_NAME, COLUMN_NAME
       FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'smt_budget_transfers'
         AND INDEX_NAME = 'uk_smt_transfer'`
    );
    const ukCols = new Set(
      (Array.isArray(indexRows) ? indexRows : [])
        .map((r: any) => String(r.COLUMN_NAME || '').toLowerCase())
    );
    if (ukCols.size > 0 && !ukCols.has('pmnt_stts')) {
      await connection.query(`ALTER TABLE smt_budget_transfers DROP INDEX uk_smt_transfer`);
      await connection.query(
        `ALTER TABLE smt_budget_transfers ADD UNIQUE KEY uk_smt_transfer (hcode, budget_year, batch_no, ref_doc_no, run_date, mou_grp_code, efund_cd, sfund_cd, moph_id, pmnt_stts)`
      );
      console.log(`[Schema] Upgraded uk_smt_transfer index on smt_budget_transfers`);
    }
  } catch (err) {
    console.warn(`[Schema] Unable to upgrade uk_smt_transfer index on smt_budget_transfers:`, err);
  }
};

export const HSUB_IMPORT_BATCH_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS hsub_import_batch (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    filename VARCHAR(255) NOT NULL,
    file_path VARCHAR(500) NULL,
    report_date DATETIME NULL,
    total_records INT NOT NULL DEFAULT 0,
    total_claim DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    total_paid DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    hcodes VARCHAR(255) NULL,
    reps TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_hsub_batch_filename (filename)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const HSUB_PAYMENT_ITEM_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS hsub_payment_item (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT NOT NULL,
    filename VARCHAR(255) NOT NULL,
    rep VARCHAR(50) NOT NULL,
    item_no INT NULL,
    tran_id VARCHAR(50) NOT NULL,
    hn VARCHAR(50) NULL,
    an VARCHAR(50) NULL,
    pid VARCHAR(20) NULL,
    patient_name VARCHAR(255) NULL,
    service_date DATETIME NULL,
    discharge_date DATETIME NULL,
    maininscl VARCHAR(50) NULL,
    projcode VARCHAR(50) NULL,
    hcode VARCHAR(20) NOT NULL,
    hcode_paid VARCHAR(20) NULL,
    claim_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ip_net DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    op_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ip_calc DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ip_paid DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    hc_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    hc_drug DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ae_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ae_drug DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    inst_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    dmis_calc DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    dmis_paid DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    dmis_drug DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    palliative_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    dmishd_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    pp_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    fs_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    total_paid DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    section_type VARCHAR(20) NOT NULL DEFAULT 'normal',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_hsub_item (tran_id, rep, hcode),
    INDEX idx_hsub_rep (rep),
    INDEX idx_hsub_hcode (hcode),
    INDEX idx_hsub_service_date (service_date),
    INDEX idx_hsub_batch (batch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const ensureHsubPaymentSchema = async (connection: any): Promise<void> => {
  await connection.query(HSUB_IMPORT_BATCH_TABLE_SQL);
  await connection.query(HSUB_PAYMENT_ITEM_TABLE_SQL);
};

export const MIS_HOS_SNAPSHOT_CACHE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS mis_hos_snapshot_cache (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    hcode VARCHAR(16) NOT NULL,
    budget_year VARCHAR(8) NOT NULL,
    page_key VARCHAR(64) NOT NULL,
    payload_json LONGTEXT NOT NULL,
    fetched_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_mis_hos_cache (hcode, budget_year, page_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

export const ensureMisHosCacheSchema = async (connection: any): Promise<void> => {
  await connection.query(MIS_HOS_SNAPSHOT_CACHE_TABLE_SQL);
};

export const ensureFdhClaimStatusSchema = async (connection: any): Promise<void> => {
  if (activeHospitalDatabaseConfig.type === 'postgresql') {
    await connection.query('SELECT vn, transaction_uid FROM fdh_claim_status LIMIT 0');
    return;
  }
  await connection.query(FDH_CLAIM_STATUS_TABLE_SQL);

  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'fdh_claim_status'`
  );
  const existingColumns = new Set(
    (Array.isArray(columnRows) ? columnRows : [])
      .map((row: any) => String(row.COLUMN_NAME || '').toLowerCase())
  );
  const columns: Array<[string, string]> = [
    ['vn', 'ADD COLUMN vn VARCHAR(25) NULL AFTER id'],
    ['transaction_uid', 'ADD COLUMN transaction_uid VARCHAR(191) NOT NULL AFTER vn'],
    ['hcode', 'ADD COLUMN hcode VARCHAR(32) NULL AFTER transaction_uid'],
    ['environment', 'ADD COLUMN environment VARCHAR(16) NULL AFTER hcode'],
    ['fdh_reservation_status', 'ADD COLUMN fdh_reservation_status VARCHAR(64) NULL AFTER environment'],
    ['fdh_reservation_datetime', 'ADD COLUMN fdh_reservation_datetime DATETIME NULL AFTER fdh_reservation_status'],
    ['fdh_claim_status_message', 'ADD COLUMN fdh_claim_status_message VARCHAR(255) NULL AFTER fdh_reservation_datetime'],
    ['error_code', 'ADD COLUMN error_code VARCHAR(128) NULL AFTER fdh_claim_status_message'],
    ['fdh_stm_period', 'ADD COLUMN fdh_stm_period VARCHAR(200) NULL AFTER error_code'],
    ['fdh_act_amt', 'ADD COLUMN fdh_act_amt DOUBLE(12,2) NULL AFTER fdh_stm_period'],
    ['fdh_settle_at', 'ADD COLUMN fdh_settle_at VARCHAR(200) NULL AFTER fdh_act_amt'],
    ['raw_payload', 'ADD COLUMN raw_payload JSON NULL AFTER fdh_settle_at'],
    ['updated_at', 'ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER raw_payload'],
  ];

  for (const [column, alterSql] of columns) {
    if (!existingColumns.has(column)) {
      await connection.query(`ALTER TABLE fdh_claim_status ${alterSql}`);
    }
  }

  const [indexRows] = await connection.query(
    `SELECT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'fdh_claim_status'`
  );
  const existingIndexes = new Set(
    (Array.isArray(indexRows) ? indexRows : [])
      .map((row: any) => String(row.INDEX_NAME || '').toLowerCase())
  );
  const indexes: Array<[string, string]> = [
    ['uk_transaction_uid', 'ADD UNIQUE KEY uk_transaction_uid (transaction_uid)'],
    ['idx_vn', 'ADD INDEX idx_vn (vn)'],
    ['idx_reservation_status', 'ADD INDEX idx_reservation_status (fdh_reservation_status)'],
    ['idx_updated_at', 'ADD INDEX idx_updated_at (updated_at)'],
  ];

  for (const [indexName, alterSql] of indexes) {
    if (!existingIndexes.has(indexName)) {
      try {
        await connection.query(`ALTER TABLE fdh_claim_status ${alterSql}`);
      } catch (error) {
        console.warn(`Unable to add fdh_claim_status index ${indexName}:`, error);
      }
    }
  }
};

export const ensureFdhClaimStatusTable = async () => {
  const connection = await getUTFConnection();
  try {
    await ensureFdhClaimStatusSchema(connection);
  } finally {
    connection.release();
  }
};

/**
 * ตารางที่หลายหน้าอ่านร่วมกันในฐาน HOSxP ต้องมีตั้งแต่เปิดโปรแกรม
 * ไม่เช่นนั้นโรงพยาบาลใหม่จะเปิดรายการตรวจ OPD และหน้ากองทุนไม่ได้ คำสั่งไม่แก้ตารางที่มีอยู่แล้ว
 * คืนรายชื่อตารางที่สร้างไม่ได้
 */
export const ensureHospitalSharedTables = async (palliativeAuditSql: string): Promise<string[]> => {
  if (activeHospitalDatabaseConfig.type === 'postgresql') return [];
  const failed: string[] = [];
  const connection = await getUTFConnection();
  try {
    for (const [name, sql] of [
      ['nhso_confirm_privilege', NHSO_CONFIRM_PRIVILEGE_TABLE_SQL],
      ['fdh_claim_status', HOSXP_FDH_CLAIM_STATUS_TABLE_SQL],
      ['mophclaim_send', MOPHCLAIM_SEND_TABLE_SQL],
      ['z_fdh_palliative_item_delete_audit', palliativeAuditSql],
    ]) {
      try { await connection.query(sql); } catch { failed.push(name); }
    }
  } finally {
    connection.release();
  }
  return failed;
};

export const ensureNhsoClosePrivilegeTable = async () => {
  const connection = await getUTFConnection();
  try {
    await connection.query(activeHospitalDatabaseConfig.type === 'postgresql'
      ? 'SELECT vn FROM nhso_confirm_privilege LIMIT 0'
      : NHSO_CONFIRM_PRIVILEGE_TABLE_SQL);
  } finally {
    connection.release();
  }
};

const ensureArSubledgerExtendedColumns = async (connection: any) => {
  const [colRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'ar_subledger_item'`
  );
  const existing = new Set(
    (Array.isArray(colRows) ? colRows : []).map((r: any) => String(r.COLUMN_NAME || '').toLowerCase())
  );
  const additions: Array<[string, string]> = [
    ['counterparty_name', 'ADD COLUMN counterparty_name VARCHAR(255) NULL AFTER notes'],
    ['doc_no', 'ADD COLUMN doc_no VARCHAR(64) NULL AFTER counterparty_name'],
    ['rep_no', 'ADD COLUMN rep_no VARCHAR(64) NULL AFTER doc_no'],
    ['writeoff_amount', 'ADD COLUMN writeoff_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER rep_no'],
    ['over_amount', 'ADD COLUMN over_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER writeoff_amount'],
    ['auto_match_batch_id', 'ADD COLUMN auto_match_batch_id VARCHAR(64) NULL AFTER over_amount'],
    ['source_sheet', 'ADD COLUMN source_sheet VARCHAR(100) NULL AFTER auto_match_batch_id'],
    ['date_anomaly', 'ADD COLUMN date_anomaly VARCHAR(32) NULL AFTER source_sheet'],
    ['capitation_amount', 'ADD COLUMN capitation_amount DECIMAL(15,2) NULL AFTER date_anomaly'],
  ];
  for (const [colName, alterSql] of additions) {
    if (!existing.has(colName)) {
      await connection.query(`ALTER TABLE ar_subledger_item ${alterSql}`);
    }
  }

  const [manualColRows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'ar_trial_balance_manual_entry'`
  );
  const existingManual = new Set(
    (Array.isArray(manualColRows) ? manualColRows : []).map((r: any) => String(r.COLUMN_NAME || '').toLowerCase())
  );
  const manualAdditions: Array<[string, string]> = [
    ['auto_match_batch_id', 'ADD COLUMN auto_match_batch_id VARCHAR(64) NULL AFTER description'],
    ['status', "ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' AFTER auto_match_batch_id"],
    ['voided_by', 'ADD COLUMN voided_by VARCHAR(64) NULL AFTER status'],
    ['voided_at', 'ADD COLUMN voided_at DATETIME NULL AFTER voided_by'],
    ['void_reason', 'ADD COLUMN void_reason VARCHAR(255) NULL AFTER voided_at'],
  ];
  for (const [colName, alterSql] of manualAdditions) {
    if (!existingManual.has(colName)) {
      await connection.query(`ALTER TABLE ar_trial_balance_manual_entry ${alterSql}`);
    }
  }
};

let repstmTablesEnsured = false;
let repstmTablesEnsurePromise: Promise<void> | null = null;

const ensureRepstmTablesUncached = async () => {
  const connection = await getRepstmConnection();
  try {
    await connection.query(REPSTM_IMPORT_BATCH_TABLE_SQL);
    await connection.query(REPSTM_IMPORT_ROW_TABLE_SQL);
    await connection.query(FDH_CLAIM_DETAIL_BATCH_TABLE_SQL);
    await connection.query(FDH_CLAIM_DETAIL_ROW_TABLE_SQL);
    await connection.query(REP_DATA_TABLE_SQL);
    await connection.query(REP_DATA_VERIFY_TABLE_SQL);
    await connection.query(REPSTM_STATEMENT_DATA_TABLE_SQL);
    await connection.query(REPSTM_DELETE_AUDIT_TABLE_SQL);
    await connection.query(RECEIVABLE_BATCH_TABLE_SQL);
    await connection.query(RECEIVABLE_ITEM_TABLE_SQL);
    await connection.query(RECEIVABLE_SETTLEMENT_BATCH_TABLE_SQL);
    await ensureSettlementBatchVoidColumns(connection);
    await connection.query(RECEIVABLE_SETTLEMENT_ITEM_TABLE_SQL);
    await ensureSettlementItemPaymentIndex(connection);
    await connection.query(RECEIVABLE_PAYMENT_USAGE_TABLE_SQL);
    await ensurePaymentUsageAmountColumns(connection);
    await connection.query(RECEIVABLE_SETTLEMENT_ATTACHMENT_TABLE_SQL);
    await connection.query(RECEIVABLE_RVP_CLAIM_REQUEST_TABLE_SQL);
    await connection.query(RECEIVABLE_POSTING_PERIOD_TABLE_SQL);
    await connection.query(RECEIVABLE_POSTING_SNAPSHOT_ITEM_TABLE_SQL);
    await connection.query(RECEIVABLE_ADJUSTMENT_MEMO_TABLE_SQL);
    await ensureAdjustmentMemoCancelColumns(connection);
    await connection.query(AR_TRIAL_BALANCE_PERIOD_TABLE_SQL);
    await connection.query(AR_TRIAL_BALANCE_LINE_TABLE_SQL);
    await connection.query(AR_TRIAL_BALANCE_MANUAL_ENTRY_TABLE_SQL);
    await connection.query(AR_SUBLEDGER_ITEM_TABLE_SQL);
    await ensureArSubledgerExtendedColumns(connection);
    await connection.query(MOPHCLAIM_SEND_TABLE_SQL);
    await connection.query(FDH_EXPORT_LOG_TABLE_SQL);
    await ensureSmtBudgetTransferSchema(connection);
    await ensureHsubPaymentSchema(connection);

    const repSeqColumnTables = ['rep_data', 'rep_data_verify'];
    for (const tableName of repSeqColumnTables) {
      const [seqColumnRows] = await connection.query(
        `SELECT COLUMN_TYPE
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = 'seq_no'
         LIMIT 1`,
        [tableName]
      );
      const seqColumnType = Array.isArray(seqColumnRows)
        ? String((seqColumnRows[0] as Record<string, unknown>)?.COLUMN_TYPE || '').toLowerCase()
        : '';
      if (seqColumnType && !seqColumnType.includes('varchar')) {
        await connection.query(`ALTER TABLE ${tableName} MODIFY COLUMN seq_no VARCHAR(32) NULL`);
      }
    }

    const enableHistoricalRepair = process.env.REPSTM_ENABLE_HISTORICAL_REPAIR === '1';
    if (enableHistoricalRepair) {
      // Optional heavy repair for historical data. Keep disabled by default for fast imports.
      const repFixTables = ['rep_data', 'rep_data_verify'];
      const repBatchSize = 2000;
      for (const tableName of repFixTables) {
        let lastId = 0;
        while (true) {
          const [idRows] = await connection.query(
            `SELECT id
             FROM ${tableName}
             WHERE id > ?
               AND NULLIF(TRIM(COALESCE(seq_no, '')), '') IS NOT NULL
             ORDER BY id
             LIMIT ?`,
            [lastId, repBatchSize]
          );
          const ids = (Array.isArray(idRows) ? idRows : [])
            .map((r) => Number((r as Record<string, unknown>).id || 0))
            .filter((id) => Number.isFinite(id) && id > 0);
          if (ids.length === 0) break;

          await connection.query(
            `UPDATE ${tableName}
             SET
               seq_no = CASE
                 WHEN (
                   UPPER(COALESCE(department, '')) = 'OP'
                   OR (
                     UPPER(COALESCE(department, '')) NOT IN ('OP', 'IP')
                     AND NULLIF(TRIM(COALESCE(an, '')), '') IS NULL
                   )
                 )
                   THEN COALESCE(NULLIF(TRIM(COALESCE(vn, '')), ''), NULLIF(TRIM(COALESCE(seq_no, '')), ''))
                 ELSE NULLIF(TRIM(COALESCE(seq_no, '')), '')
               END,
               department = CASE
                 WHEN UPPER(COALESCE(department, '')) IN ('OP', 'IP') THEN UPPER(COALESCE(department, ''))
                 WHEN UPPER(COALESCE(patient_type, '')) IN ('OPD', 'OP') THEN 'OP'
                 WHEN NULLIF(TRIM(COALESCE(an, '')), '') IS NOT NULL THEN 'IP'
                 WHEN UPPER(COALESCE(patient_type, '')) IN ('IPD', 'IP') THEN 'IP'
                 ELSE 'OP'
               END,
               vn = CASE
                 WHEN (
                   UPPER(COALESCE(department, '')) = 'OP'
                   OR (
                     UPPER(COALESCE(department, '')) NOT IN ('OP', 'IP')
                     AND NULLIF(TRIM(COALESCE(an, '')), '') IS NULL
                   )
                 )
                   THEN COALESCE(NULLIF(TRIM(COALESCE(vn, '')), ''), NULLIF(TRIM(COALESCE(seq_no, '')), ''))
                 ELSE NULLIF(TRIM(COALESCE(vn, '')), '')
               END,
               an = CASE
                 WHEN UPPER(COALESCE(patient_type, '')) IN ('OPD', 'OP')
                   THEN NULL
                 WHEN (
                   UPPER(COALESCE(department, '')) = 'IP'
                   OR (
                     UPPER(COALESCE(department, '')) NOT IN ('OP', 'IP')
                     AND (
                       NULLIF(TRIM(COALESCE(an, '')), '') IS NOT NULL
                       OR UPPER(COALESCE(patient_type, '')) IN ('IPD', 'IP')
                     )
                   )
                 )
                   THEN COALESCE(NULLIF(TRIM(COALESCE(an, '')), ''), NULLIF(TRIM(COALESCE(seq_no, '')), ''))
                 WHEN (
                   UPPER(COALESCE(department, '')) = 'OP'
                   OR (
                     UPPER(COALESCE(department, '')) NOT IN ('OP', 'IP')
                     AND NULLIF(TRIM(COALESCE(an, '')), '') IS NULL
                   )
                 )
                   THEN NULL
                 ELSE NULLIF(TRIM(COALESCE(an, '')), '')
               END
             WHERE id IN (${ids.map(() => '?').join(',')})`,
            ids
          );

          lastId = ids[ids.length - 1];
        }
      }

      const stmBatchSize = 2000;
      let stmLastId = 0;
      while (true) {
        const [stmIdRows] = await connection.query(
          `SELECT id
           FROM repstm_statement_data
           WHERE id > ?
             AND data_type IN ('STM', 'INV')
           ORDER BY id
           LIMIT ?`,
          [stmLastId, stmBatchSize]
        );
        const stmIds = (Array.isArray(stmIdRows) ? stmIdRows : [])
          .map((r) => Number((r as Record<string, unknown>).id || 0))
          .filter((id) => Number.isFinite(id) && id > 0);
        if (stmIds.length === 0) break;

        await connection.query(
          `UPDATE repstm_statement_data s
           LEFT JOIN rep_data r
             ON NULLIF(TRIM(COALESCE(r.tran_id, '')), '') = NULLIF(TRIM(COALESCE(s.tran_id, '')), '')
           SET
             s.pid = NULLIF(TRIM(COALESCE(s.pid, '')), ''),
             s.hn = COALESCE(NULLIF(TRIM(COALESCE(s.hn, '')), ''), NULLIF(TRIM(COALESCE(r.hn, '')), '')),
             s.department = CASE
               WHEN UPPER(COALESCE(s.department, '')) IN ('OP', 'IP') THEN UPPER(COALESCE(s.department, ''))
               WHEN UPPER(COALESCE(s.patient_type, '')) IN ('OPD', 'OP') THEN 'OP'
               WHEN NULLIF(TRIM(COALESCE(s.an, '')), '') IS NOT NULL THEN 'IP'
               WHEN UPPER(COALESCE(s.patient_type, '')) IN ('IPD', 'IP') THEN 'IP'
               WHEN NULLIF(TRIM(COALESCE(r.an, '')), '') IS NOT NULL THEN 'IP'
               ELSE 'OP'
             END,
             s.vn = CASE
               WHEN (
                 UPPER(COALESCE(s.department, '')) = 'OP'
                 OR (
                   UPPER(COALESCE(s.department, '')) NOT IN ('OP', 'IP')
                   AND NULLIF(TRIM(COALESCE(s.an, '')), '') IS NULL
                   AND UPPER(COALESCE(s.patient_type, '')) NOT IN ('IPD', 'IP')
                 )
                 OR UPPER(COALESCE(s.patient_type, '')) IN ('OPD', 'OP')
               )
                 THEN COALESCE(
                   NULLIF(TRIM(COALESCE(s.vn, '')), ''),
                   CASE WHEN UPPER(COALESCE(s.department, '')) = 'OP' THEN NULLIF(TRIM(COALESCE(s.matched_visit_code, '')), '') ELSE NULL END,
                   NULLIF(TRIM(COALESCE(r.vn, '')), '')
                 )
               ELSE NULLIF(TRIM(COALESCE(s.vn, '')), '')
             END,
             s.an = CASE
               WHEN UPPER(COALESCE(s.patient_type, '')) IN ('OPD', 'OP')
                 THEN NULL
               WHEN (
                 UPPER(COALESCE(s.department, '')) = 'IP'
                 OR (
                   UPPER(COALESCE(s.department, '')) NOT IN ('OP', 'IP')
                   AND (
                     NULLIF(TRIM(COALESCE(s.an, '')), '') IS NOT NULL
                     OR UPPER(COALESCE(s.patient_type, '')) IN ('IPD', 'IP')
                     OR NULLIF(TRIM(COALESCE(r.an, '')), '') IS NOT NULL
                   )
                 )
               )
                 THEN COALESCE(
                   NULLIF(TRIM(COALESCE(s.an, '')), ''),
                   CASE WHEN UPPER(COALESCE(s.department, '')) = 'IP' THEN NULLIF(TRIM(COALESCE(s.matched_visit_code, '')), '') ELSE NULL END,
                   NULLIF(TRIM(COALESCE(r.an, '')), '')
                 )
               ELSE NULL
             END,
             s.matched_visit_code = COALESCE(
               NULLIF(TRIM(COALESCE(s.matched_visit_code, '')), ''),
               CASE
                 WHEN UPPER(COALESCE(s.department, '')) = 'IP' THEN COALESCE(NULLIF(TRIM(COALESCE(s.an, '')), ''), NULLIF(TRIM(COALESCE(r.an, '')), ''))
                 ELSE COALESCE(NULLIF(TRIM(COALESCE(s.vn, '')), ''), NULLIF(TRIM(COALESCE(r.vn, '')), ''))
               END
             ),
             s.matched_status = CASE
               WHEN NULLIF(TRIM(COALESCE(
                 s.matched_visit_code,
                 CASE
                   WHEN UPPER(COALESCE(s.department, '')) = 'IP' THEN COALESCE(NULLIF(TRIM(COALESCE(s.an, '')), ''), NULLIF(TRIM(COALESCE(r.an, '')), ''))
                   ELSE COALESCE(NULLIF(TRIM(COALESCE(s.vn, '')), ''), NULLIF(TRIM(COALESCE(r.vn, '')), ''))
                 END,
                 ''
               )), '') IS NOT NULL THEN 'matched'
               ELSE 'unmatched'
             END
           WHERE s.id IN (${stmIds.map(() => '?').join(',')})`,
          stmIds
        );

        stmLastId = stmIds[stmIds.length - 1];
      }
    }

    const [batchHashColumns] = await connection.query(
      `SELECT COUNT(*) AS count
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'repstm_import_batch'
         AND COLUMN_NAME = 'batch_hash'`
    );
    const hasBatchHash = Array.isArray(batchHashColumns)
      && Number((batchHashColumns[0] as Record<string, unknown>).count || 0) > 0;
    if (!hasBatchHash) {
      await connection.query(`
        ALTER TABLE repstm_import_batch
        ADD COLUMN batch_hash VARCHAR(64) NULL AFTER source_filename
      `);
    }

    const repstmBatchColumns: Array<[string, string]> = [
      ['file_size', 'ADD COLUMN file_size BIGINT NULL AFTER source_filename'],
      ['file_hash', 'ADD COLUMN file_hash VARCHAR(64) NULL AFTER file_size'],
      ['logical_hash', 'ADD COLUMN logical_hash VARCHAR(64) NULL AFTER batch_hash'],
      ['completeness_score', 'ADD COLUMN completeness_score BIGINT NOT NULL DEFAULT 0 AFTER logical_hash'],
      ['distinct_record_count', 'ADD COLUMN distinct_record_count INT NOT NULL DEFAULT 0 AFTER completeness_score'],
      ['column_count', 'ADD COLUMN column_count INT NOT NULL DEFAULT 0 AFTER distinct_record_count'],
      ['non_empty_cell_count', 'ADD COLUMN non_empty_cell_count INT NOT NULL DEFAULT 0 AFTER column_count'],
      ['replaces_batch_id', 'ADD COLUMN replaces_batch_id BIGINT NULL AFTER non_empty_cell_count'],
      ['is_subfile', 'ADD COLUMN is_subfile TINYINT(1) NOT NULL DEFAULT 0 AFTER sheet_name'],
      ['hcode', 'ADD COLUMN hcode VARCHAR(16) NULL AFTER is_subfile'],
    ];
    for (const [columnName, alterSql] of repstmBatchColumns) {
      const [columnRows] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'repstm_import_batch'
           AND COLUMN_NAME = ?`,
        [columnName]
      );
      const exists = Array.isArray(columnRows)
        && Number((columnRows[0] as Record<string, unknown>).count || 0) > 0;
      if (!exists) {
        await connection.query(`ALTER TABLE repstm_import_batch ${alterSql}`);
      }
    }

    const receivableBatchColumns: Array<[string, string]> = [
      ['opening_balance', 'ADD COLUMN opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER total_receivable'],
      ['collected_amount', 'ADD COLUMN collected_amount DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER opening_balance'],
      ['closing_balance', 'ADD COLUMN closing_balance DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER collected_amount'],
    ];
    for (const [columnName, alterSql] of receivableBatchColumns) {
      const [columnRows] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'receivable_batch'
           AND COLUMN_NAME = ?`,
        [columnName]
      );
      const exists = Array.isArray(columnRows)
        && Number((columnRows[0] as Record<string, unknown>).count || 0) > 0;
      if (!exists) {
        await connection.query(`ALTER TABLE receivable_batch ${alterSql}`);
      }
    }

    const [rowIdentityColumns] = await connection.query(
      `SELECT COUNT(*) AS count
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'repstm_import_row'
         AND COLUMN_NAME = 'row_identity'`
    );
    const hasRowIdentityColumn = Array.isArray(rowIdentityColumns)
      && Number((rowIdentityColumns[0] as Record<string, unknown>).count || 0) > 0;
    if (!hasRowIdentityColumn) {
      await connection.query(`
        ALTER TABLE repstm_import_row
        ADD COLUMN row_identity VARCHAR(191) NULL AFTER ref_key
      `);
    }

    const [batchHashIndexes] = await connection.query(
      `SELECT COUNT(*) AS count
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'repstm_import_batch'
         AND INDEX_NAME = 'uk_data_type_batch_hash'`
    );
    const hasBatchHashIndex = Array.isArray(batchHashIndexes)
      && Number((batchHashIndexes[0] as Record<string, unknown>).count || 0) > 0;
    if (!hasBatchHashIndex) {
      await connection.query(`
        ALTER TABLE repstm_import_batch
        ADD UNIQUE INDEX uk_data_type_batch_hash (data_type, batch_hash)
      `);
    }

    const repstmBatchIndexes: Array<[string, string]> = [
      ['idx_file_hash', 'ADD INDEX idx_file_hash (file_hash)'],
      ['idx_source_filename', 'ADD INDEX idx_source_filename (source_filename)'],
      ['idx_data_type_logical_hash', 'ADD INDEX idx_data_type_logical_hash (data_type, logical_hash)'],
      ['idx_replaces_batch_id', 'ADD INDEX idx_replaces_batch_id (replaces_batch_id)'],
      ['idx_hcode', 'ADD INDEX idx_hcode (hcode)'],
    ];
    for (const [indexName, alterSql] of repstmBatchIndexes) {
      const [indexRows] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'repstm_import_batch'
           AND INDEX_NAME = ?`,
        [indexName]
      );
      const exists = Array.isArray(indexRows)
        && Number((indexRows[0] as Record<string, unknown>).count || 0) > 0;
      if (!exists) {
        await connection.query(`ALTER TABLE repstm_import_batch ${alterSql}`);
      }
    }

    const repstmRowIndexes: Array<[string, string]> = [
      ['idx_data_type_row_identity', 'ADD INDEX idx_data_type_row_identity (data_type, row_identity)'],
      ['idx_batch_row_identity', 'ADD INDEX idx_batch_row_identity (batch_id, row_identity)'],
      ['idx_data_type_id', 'ADD INDEX idx_data_type_id (data_type, id)'],
    ];
    for (const [indexName, alterSql] of repstmRowIndexes) {
      const [indexRows] = await connection.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'repstm_import_row'
           AND INDEX_NAME = ?`,
        [indexName]
      );
      const exists = Array.isArray(indexRows)
        && Number((indexRows[0] as Record<string, unknown>).count || 0) > 0;
      if (!exists) {
        await connection.query(`ALTER TABLE repstm_import_row ${alterSql}`);
      }
    }

    const [filenameUniqueIndexes] = await connection.query(
      `SELECT INDEX_NAME
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'repstm_import_batch'
         AND NON_UNIQUE = 0
         AND INDEX_NAME <> 'PRIMARY'
       GROUP BY INDEX_NAME
       HAVING SUM(CASE WHEN COLUMN_NAME = 'source_filename' THEN 1 ELSE 0 END) > 0
          AND SUM(CASE WHEN COLUMN_NAME = 'batch_hash' THEN 1 ELSE 0 END) = 0`
    );
    if (Array.isArray(filenameUniqueIndexes)) {
      for (const row of filenameUniqueIndexes as Record<string, unknown>[]) {
        const indexName = String(row.INDEX_NAME || '').replace(/`/g, '``');
        if (indexName) {
          await connection.query(`ALTER TABLE repstm_import_batch DROP INDEX \`${indexName}\``);
        }
      }
    }
    await connection.query(AUTHEN_SYNC_LOG_TABLE_SQL);
    await connection.query(AUTHEN_SYNC_CANCEL_TABLE_SQL);
    await connection.query(CLAIM_WORK_QUEUE_TABLE_SQL);
    await connection.query(CLAIM_REJECT_NOTE_TABLE_SQL);
  } finally {
    connection.release();
  }
};

export const ensureRepstmTables = async () => {
  if (repstmTablesEnsured) return;
  if (!repstmTablesEnsurePromise) {
    repstmTablesEnsurePromise = ensureRepstmTablesUncached()
      .then(() => {
        repstmTablesEnsured = true;
      })
      .finally(() => {
        repstmTablesEnsurePromise = null;
      });
  }
  await repstmTablesEnsurePromise;
};
