import crypto from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import type { PoolConnection } from 'mysql2/promise';
import { getRepstmConnection } from './db/connection.js';
import { ensureRepstmTables } from './db/schema.js';

export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALLOWED_ATTACHMENT_MIMES: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-excel': '.xls',
  'text/csv': '.csv',
};

export interface SettlementAttachmentRecord {
  id: number;
  scope: 'BATCH' | 'VISIT';
  settlement_batch_id: number | null;
  fund_key: string | null;
  patient_type: 'OPD' | 'IPD' | null;
  vn: string | null;
  an: string | null;
  hn: string | null;
  doc_type: string;
  doc_label: string | null;
  original_filename: string;
  stored_filename: string;
  storage_rel_path: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  notes: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface UploadAttachmentInput {
  scope: 'BATCH' | 'VISIT';
  settlement_batch_id?: number | null;
  fund_key?: string | null;
  patient_type?: 'OPD' | 'IPD' | null;
  vn?: string | null;
  an?: string | null;
  hn?: string | null;
  doc_type?: string | null;
  doc_label?: string | null;
  original_filename: string;
  mime_type: string;
  content_base64: string;
  notes?: string | null;
}

export const getSettlementUploadRoot = (): string =>
  path.resolve(process.cwd(), 'uploads', 'settlement-attachments');

const normalizeSafeFilename = (name: string): string => {
  const base = path.basename(String(name || '').replace(/\\/g, '/')).trim();
  const withoutControl = Array.from(base)
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('');
  return withoutControl.replace(/[<>:"/\\|?*]/g, '_').slice(0, 255);
};

export function validateAttachmentUploadInput(input: UploadAttachmentInput) {
  const scope = String(input?.scope || '').trim().toUpperCase();
  if (scope !== 'BATCH' && scope !== 'VISIT') {
    throw new Error('ระบุ scope ของเอกสารไม่ถูกต้อง (ต้องเป็น BATCH หรือ VISIT)');
  }

  let batchId: number | null = null;
  let patientType: 'OPD' | 'IPD' | null = null;
  let vn: string | null = null;
  let an: string | null = null;
  const hn = input?.hn ? String(input.hn).trim().slice(0, 32) : null;
  const fundKey = input?.fund_key ? String(input.fund_key).trim().toUpperCase().slice(0, 32) : null;

  if (scope === 'BATCH') {
    batchId = Number(input.settlement_batch_id);
    if (!Number.isSafeInteger(batchId) || batchId <= 0) {
      throw new Error('กรุณาระบุรหัสใบสำคัญตัดลูกหนี้ที่ต้องการแนบไฟล์');
    }
  } else {
    const pt = String(input.patient_type || '').trim().toUpperCase();
    if (pt !== 'OPD' && pt !== 'IPD') {
      throw new Error('กรุณาระบุประเภทผู้ป่วย OPD หรือ IPD');
    }
    patientType = pt;
    vn = input.vn ? String(input.vn).trim().slice(0, 32) : null;
    an = input.an ? String(input.an).trim().slice(0, 32) : null;
    const visitId = pt === 'IPD' ? an : vn;
    if (!visitId) {
      throw new Error(`กรุณาระบุเลขที่ ${pt === 'IPD' ? 'AN' : 'VN'} ของผู้รับบริการ`);
    }
  }

  const originalFilename = normalizeSafeFilename(input?.original_filename || '');
  if (!originalFilename) {
    throw new Error('กรุณาระบุชื่อไฟล์ที่อัปโหลด');
  }

  const mimeType = String(input?.mime_type || '').trim().toLowerCase().split(';')[0].trim();
  const ext = ALLOWED_ATTACHMENT_MIMES[mimeType];
  if (!ext) {
    throw new Error('รองรับเฉพาะไฟล์ PDF, รูปภาพ (JPG/PNG/WEBP), หรือ Excel/CSV เท่านั้น');
  }

  const rawBase64 = String(input?.content_base64 || '').trim();
  if (!rawBase64) {
    throw new Error('ไม่พบเนื้อหาไฟล์ที่อัปโหลด');
  }
  const strippedBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const buffer = Buffer.from(strippedBase64, 'base64');
  if (buffer.length === 0) {
    throw new Error('ไฟล์มีขนาด 0 ไบต์หรือรูปแบบ Base64 ไม่ถูกต้อง');
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error(`ขนาดไฟล์เกิน ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB`);
  }

  const rawDocType = String(input?.doc_type || 'OTHER').trim().toUpperCase();
  const docType = /^[A-Z0-9_]{1,64}$/.test(rawDocType) ? rawDocType : 'OTHER';
  const docLabel = input?.doc_label ? String(input.doc_label).trim().slice(0, 160) : null;
  const notes = input?.notes ? String(input.notes).trim().slice(0, 255) : null;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    scope: scope as 'BATCH' | 'VISIT',
    settlement_batch_id: batchId,
    fund_key: fundKey,
    patient_type: patientType,
    vn,
    an,
    hn,
    doc_type: docType,
    doc_label: docLabel,
    original_filename: originalFilename,
    mime_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
    ext,
    buffer,
    file_size: buffer.length,
    sha256,
    notes,
  };
}

export type AttachmentServiceDeps = {
  getRepstmConnection: () => Promise<PoolConnection>;
  ensureTables: () => Promise<void>;
  uploadRoot?: string;
};

const defaultDeps = (): AttachmentServiceDeps => ({
  getRepstmConnection,
  ensureTables: ensureRepstmTables,
  uploadRoot: getSettlementUploadRoot(),
});

const mapAttachmentRow = (r: Record<string, unknown>): SettlementAttachmentRecord => ({
  id: Number(r.id),
  scope: String(r.scope || 'VISIT').toUpperCase() === 'BATCH' ? 'BATCH' : 'VISIT',
  settlement_batch_id: r.settlement_batch_id != null ? Number(r.settlement_batch_id) : null,
  fund_key: r.fund_key ? String(r.fund_key) : null,
  patient_type:
    r.patient_type != null
      ? String(r.patient_type).toUpperCase() === 'IPD'
        ? 'IPD'
        : 'OPD'
      : null,
  vn: r.vn ? String(r.vn) : null,
  an: r.an ? String(r.an) : null,
  hn: r.hn ? String(r.hn) : null,
  doc_type: String(r.doc_type || 'OTHER'),
  doc_label: r.doc_label ? String(r.doc_label) : null,
  original_filename: String(r.original_filename || ''),
  stored_filename: String(r.stored_filename || ''),
  storage_rel_path: String(r.storage_rel_path || ''),
  mime_type: String(r.mime_type || 'application/octet-stream'),
  file_size: Number(r.file_size || 0),
  sha256: String(r.sha256 || ''),
  notes: r.notes ? String(r.notes) : null,
  uploaded_by: r.uploaded_by ? String(r.uploaded_by) : null,
  created_at: String(r.created_at || ''),
});

const SELECT_ATTACHMENT_COLS = `
  id,
  scope,
  settlement_batch_id,
  fund_key,
  patient_type,
  vn,
  an,
  hn,
  doc_type,
  doc_label,
  original_filename,
  stored_filename,
  storage_rel_path,
  mime_type,
  file_size,
  sha256,
  notes,
  uploaded_by,
  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_at
`;

export const saveSettlementAttachment = async (
  input: UploadAttachmentInput,
  actor = '',
  deps: AttachmentServiceDeps = defaultDeps()
): Promise<SettlementAttachmentRecord> => {
  if (!actor.trim() || actor.length > 128) {
    throw new Error('ไม่พบผู้บันทึกจากการเข้าสู่ระบบ');
  }
  const validated = validateAttachmentUploadInput(input);
  const uploadRoot = path.resolve(deps.uploadRoot || getSettlementUploadRoot());
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const storedFilename = `${crypto.randomUUID()}${validated.ext}`;
  const relPath = path.posix.join(year, month, storedFilename);
  const absDir = path.join(uploadRoot, year, month);
  const absPath = path.join(absDir, storedFilename);

  await deps.ensureTables();
  const connection = await deps.getRepstmConnection();
  let fileWritten = false;

  try {
    if (validated.scope === 'BATCH') {
      const [batchRows] = await connection.query(
        'SELECT id FROM receivable_settlement_batch WHERE id = ? LIMIT 1',
        [validated.settlement_batch_id]
      );
      if (!Array.isArray(batchRows) || batchRows.length === 0) {
        throw new Error(`ไม่พบใบสำคัญตัดลูกหนี้รหัส ${validated.settlement_batch_id}`);
      }
    }

    await fs.mkdir(absDir, { recursive: true });
    await fs.writeFile(absPath, validated.buffer);
    fileWritten = true;

    const [insertRes] = await connection.query(
      `INSERT INTO receivable_settlement_attachment (
         scope, settlement_batch_id, fund_key, patient_type, vn, an, hn,
         doc_type, doc_label, original_filename, stored_filename, storage_rel_path,
         mime_type, file_size, sha256, notes, uploaded_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        validated.scope,
        validated.settlement_batch_id,
        validated.fund_key,
        validated.patient_type,
        validated.vn,
        validated.an,
        validated.hn,
        validated.doc_type,
        validated.doc_label,
        validated.original_filename,
        storedFilename,
        relPath,
        validated.mime_type,
        validated.file_size,
        validated.sha256,
        validated.notes,
        actor.trim(),
      ]
    );

    const newId = Number((insertRes as { insertId?: number }).insertId || 0);
    const [savedRows] = await connection.query(
      `SELECT ${SELECT_ATTACHMENT_COLS} FROM receivable_settlement_attachment WHERE id = ?`,
      [newId]
    );
    const row = (Array.isArray(savedRows) ? savedRows : [])[0] as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('ไม่สามารถอ่านข้อมูลเอกสารที่บันทึกได้');
    }
    return mapAttachmentRow(row);
  } catch (err) {
    if (fileWritten) {
      await fs.unlink(absPath).catch(() => {});
    }
    throw err;
  } finally {
    connection.release();
  }
};

export const listBatchAttachments = async (
  batchId: number,
  deps: AttachmentServiceDeps = defaultDeps()
): Promise<SettlementAttachmentRecord[]> => {
  if (!Number.isSafeInteger(batchId) || batchId <= 0) {
    throw new Error('รหัสใบสำคัญไม่ถูกต้อง');
  }
  await deps.ensureTables();
  const connection = await deps.getRepstmConnection();
  try {
    const [rows] = await connection.query(
      `SELECT ${SELECT_ATTACHMENT_COLS}
       FROM receivable_settlement_attachment
       WHERE scope = 'BATCH' AND settlement_batch_id = ?
       ORDER BY id DESC`,
      [batchId]
    );
    return ((Array.isArray(rows) ? rows : []) as Record<string, unknown>[]).map(mapAttachmentRow);
  } finally {
    connection.release();
  }
};

export const listVisitAttachments = async (
  params: { patientType: 'OPD' | 'IPD'; vn?: string | null; an?: string | null },
  deps: AttachmentServiceDeps = defaultDeps()
): Promise<SettlementAttachmentRecord[]> => {
  const pt = String(params.patientType || '').toUpperCase();
  if (pt !== 'OPD' && pt !== 'IPD') {
    throw new Error('ประเภทผู้ป่วยต้องเป็น OPD หรือ IPD');
  }
  const visitId = pt === 'IPD' ? String(params.an || '').trim() : String(params.vn || '').trim();
  if (!visitId) {
    throw new Error(`กรุณาระบุเลขที่ ${pt === 'IPD' ? 'AN' : 'VN'}`);
  }

  await deps.ensureTables();
  const connection = await deps.getRepstmConnection();
  try {
    const col = pt === 'IPD' ? 'an' : 'vn';
    const [rows] = await connection.query(
      `SELECT ${SELECT_ATTACHMENT_COLS}
       FROM receivable_settlement_attachment
       WHERE scope = 'VISIT' AND patient_type = ? AND ${col} = ?
       ORDER BY id DESC`,
      [pt, visitId]
    );
    return ((Array.isArray(rows) ? rows : []) as Record<string, unknown>[]).map(mapAttachmentRow);
  } finally {
    connection.release();
  }
};

export const getSettlementAttachmentFile = async (
  id: number,
  deps: AttachmentServiceDeps = defaultDeps()
): Promise<{ record: SettlementAttachmentRecord; absolutePath: string }> => {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('รหัสเอกสารไม่ถูกต้อง');
  }
  await deps.ensureTables();
  const connection = await deps.getRepstmConnection();
  let record: SettlementAttachmentRecord;
  try {
    const [rows] = await connection.query(
      `SELECT ${SELECT_ATTACHMENT_COLS}
       FROM receivable_settlement_attachment
       WHERE id = ? LIMIT 1`,
      [id]
    );
    const row = (Array.isArray(rows) ? rows : [])[0] as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`ไม่พบเอกสารรหัส ${id}`);
    }
    record = mapAttachmentRow(row);
  } finally {
    connection.release();
  }

  const uploadRoot = path.resolve(deps.uploadRoot || getSettlementUploadRoot());
  const absPath = path.resolve(uploadRoot, record.storage_rel_path);
  if (!absPath.startsWith(uploadRoot + path.sep)) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }

  try {
    await fs.access(absPath);
  } catch {
    throw new Error('ไม่พบไฟล์เอกสารบนเซิร์ฟเวอร์');
  }

  return { record, absolutePath: absPath };
};

export const deleteSettlementAttachment = async (
  id: number,
  actor = '',
  deps: AttachmentServiceDeps = defaultDeps()
): Promise<{ success: true; id: number }> => {
  if (!actor.trim() || actor.length > 128) {
    throw new Error('ไม่พบผู้บันทึกจากการเข้าสู่ระบบ');
  }
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('รหัสเอกสารไม่ถูกต้อง');
  }

  await deps.ensureTables();
  const connection = await deps.getRepstmConnection();
  let storageRelPath = '';
  try {
    const [rows] = await connection.query(
      'SELECT id, storage_rel_path FROM receivable_settlement_attachment WHERE id = ? LIMIT 1',
      [id]
    );
    const row = (Array.isArray(rows) ? rows : [])[0] as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`ไม่พบเอกสารรหัส ${id}`);
    }
    storageRelPath = String(row.storage_rel_path || '');
    await connection.query('DELETE FROM receivable_settlement_attachment WHERE id = ?', [id]);
  } finally {
    connection.release();
  }

  if (storageRelPath) {
    const uploadRoot = path.resolve(deps.uploadRoot || getSettlementUploadRoot());
    const absPath = path.resolve(uploadRoot, storageRelPath);
    if (absPath.startsWith(uploadRoot + path.sep)) {
      await fs.unlink(absPath).catch(() => {});
    }
  }

  return { success: true, id };
};
