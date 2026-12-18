import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteSettlementAttachment,
  fetchSettlementAttachments,
  fileToBase64Content,
  openAttachmentWithAuth,
  TRANSFER_PROOF_DOC_TYPES,
  uploadSettlementAttachment,
  type ClaimDocRequirement,
  type SettlementAttachmentRecord,
} from '../services/hosxpService';

const formatFileSize = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export interface ClaimDocumentsModalTarget {
  mode: 'VISIT' | 'BATCH';
  title: string;
  subtitle?: string;
  fundKey?: string;
  batchId?: number;
  patientType?: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
  hn?: string | null;
  checklist?: ClaimDocRequirement[];
}

interface ClaimDocumentsModalProps {
  open: boolean;
  target: ClaimDocumentsModalTarget | null;
  onClose: () => void;
  onChanged?: (records: SettlementAttachmentRecord[]) => void;
}

export const ClaimDocumentsModal: React.FC<ClaimDocumentsModalProps> = ({
  open,
  target,
  onClose,
  onChanged,
}) => {
  const [attachments, setAttachments] = useState<SettlementAttachmentRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const checklist = useMemo<ClaimDocRequirement[]>(() => {
    if (!target) return [];
    if (target.mode === 'BATCH') return TRANSFER_PROOF_DOC_TYPES;
    return target.checklist && target.checklist.length > 0
      ? target.checklist
      : [{ code: 'OTHER', label: 'เอกสารประกอบการขอเบิก', required: false }];
  }, [target]);

  const [selectedDocType, setSelectedDocType] = useState<string>('OTHER');
  const [notes, setNotes] = useState<string>('');
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    if (checklist.length > 0) {
      setSelectedDocType(checklist[0].code);
    } else {
      setSelectedDocType('OTHER');
    }
  }, [checklist]);

  const loadAttachments = useCallback(async () => {
    if (!open || !target) return;
    setErrorMsg('');
    setLoading(true);
    try {
      const list =
        target.mode === 'BATCH'
          ? await fetchSettlementAttachments({ scope: 'BATCH', batchId: target.batchId! })
          : await fetchSettlementAttachments({
              scope: 'VISIT',
              patientType: target.patientType!,
              vn: target.vn,
              an: target.an,
            });
      setAttachments(list);
      onChangedRef.current?.(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถดึงรายการเอกสารแนบได้');
    } finally {
      setLoading(false);
    }
  }, [open, target]);

  useEffect(() => {
    if (open && target) {
      loadAttachments();
    }
  }, [open, target, loadAttachments]);

  const uploadedDocTypeSet = useMemo(
    () => new Set(attachments.map((a) => a.doc_type)),
    [attachments]
  );

  const requiredStats = useMemo(() => {
    const req = checklist.filter((c) => c.required);
    const done = req.filter((c) => uploadedDocTypeSet.has(c.code)).length;
    return { requiredTotal: req.length, requiredDone: done };
  }, [checklist, uploadedDocTypeSet]);

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!target || files.length === 0) return;

    setErrorMsg('');
    setUploading(true);
    try {
      const docDef = checklist.find((c) => c.code === selectedDocType);
      for (const file of files) {
        const base64 = await fileToBase64Content(file);
        await uploadSettlementAttachment({
          scope: target.mode,
          settlement_batch_id: target.mode === 'BATCH' ? target.batchId : null,
          fund_key: target.fundKey || null,
          patient_type: target.mode === 'VISIT' ? target.patientType : null,
          vn: target.mode === 'VISIT' ? target.vn : null,
          an: target.mode === 'VISIT' ? target.an : null,
          hn: target.mode === 'VISIT' ? target.hn : null,
          doc_type: selectedDocType,
          doc_label: docDef?.label || selectedDocType,
          original_filename: file.name,
          mime_type: file.type || 'application/octet-stream',
          content_base64: base64,
          notes: notes.trim() || null,
        });
      }
      setNotes('');
      await loadAttachments();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'อัปโหลดเอกสารไม่สำเร็จ');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (att: SettlementAttachmentRecord) => {
    if (!window.confirm(`ต้องการลบไฟล์ "${att.original_filename}" ออกจากระบบหรือไม่?`)) return;
    setErrorMsg('');
    setDeletingId(att.id);
    try {
      await deleteSettlementAttachment(att.id);
      await loadAttachments();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ลบเอกสารไม่สำเร็จ');
    } finally {
      setDeletingId(null);
    }
  };

  const handleOpenFile = async (att: SettlementAttachmentRecord, download = false) => {
    setErrorMsg('');
    try {
      await openAttachmentWithAuth(att.id, att.original_filename, download);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถเปิดไฟล์ได้');
    }
  };

  if (!open || !target) return null;

  return (
    <div className="voucher-modal-overlay" onClick={onClose}>
      <div
        className="voucher-modal-container"
        style={{ maxWidth: '880px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="voucher-modal-header">
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.02rem', color: '#0f172a' }}>
              {target.mode === 'BATCH' ? '📎 หลักฐานประกอบการโอนเงิน' : '📁 เอกสารหลักฐานประกอบการขอเบิก'} —{' '}
              {target.title}
            </div>
            {target.subtitle && (
              <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '0.15rem' }}>
                {target.subtitle}
              </div>
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={onClose}>
            ปิดหน้าต่าง
          </button>
        </div>

        <div style={{ padding: '1.25rem 1.5rem', maxHeight: '80vh', overflowY: 'auto' }}>
          {errorMsg && (
            <div
              style={{
                background: '#fee2e2',
                border: '1px solid #f87171',
                color: '#b91c1c',
                padding: '0.65rem 0.9rem',
                borderRadius: 8,
                marginBottom: '1rem',
                fontSize: '0.85rem',
              }}
            >
              ⚠️ {errorMsg}
            </div>
          )}

          {/* Checklist Strip (especially helpful for พ.ร.บ. and ประกันชีวิต) */}
          <div className="doc-checklist-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.55rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>
                {target.mode === 'BATCH'
                  ? 'รายการหลักฐานการรับเงิน / โอนเงิน'
                  : 'Checklist เอกสารขอเบิกประจำกองทุน (คลิกเพื่อเลือกประเภทก่อนอัปโหลด)'}
              </strong>
              {requiredStats.requiredTotal > 0 && (
                <span
                  className={
                    requiredStats.requiredDone === requiredStats.requiredTotal
                      ? 'badge-status-active'
                      : 'badge-match-strong'
                  }
                >
                  เอกสารบังคับครบ {requiredStats.requiredDone}/{requiredStats.requiredTotal} รายการ
                </span>
              )}
            </div>

            <div className="doc-checklist-grid">
              {checklist.map((item) => {
                const hasUploaded = uploadedDocTypeSet.has(item.code);
                const isSelected = selectedDocType === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    className={`doc-checklist-pill ${hasUploaded ? 'is-done' : ''} ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedDocType(item.code)}
                  >
                    <span>{hasUploaded ? '✅' : item.required ? '📌' : '📄'}</span>
                    <span>{item.label}</span>
                    {item.required && !hasUploaded && (
                      <span style={{ fontSize: '0.7rem', color: '#b91c1c', fontWeight: 700 }}>
                        *จำเป็น
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Upload Bar */}
          <div className="doc-upload-bar">
            <div className="settlement-field" style={{ flex: '1 1 230px' }}>
              <label className="settlement-label">ประเภทเอกสารที่จะแนบ</label>
              <select
                className="settlement-select"
                value={selectedDocType}
                onChange={(e) => setSelectedDocType(e.target.value)}
              >
                {checklist.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label} {c.required ? '(จำเป็น)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="settlement-field" style={{ flex: '1 1 200px' }}>
              <label className="settlement-label">หมายเหตุเอกสาร (ถ้ามี)</label>
              <input
                type="text"
                className="settlement-input"
                placeholder="เช่น เลขที่กรมธรรม์ / เลขที่ ปจว. / งวดโอน"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div style={{ alignSelf: 'flex-end' }}>
              <label
                className="btn-primary"
                style={{ cursor: uploading ? 'wait' : 'pointer', padding: '0.58rem 1rem' }}
              >
                <span>📤</span> {uploading ? 'กำลังอัปโหลด...' : 'เลือกไฟล์แนบ (PDF/รูป/Excel)'}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv"
                  disabled={uploading}
                  onChange={handleUploadFiles}
                  style={{ display: 'none' }}
                />
              </label>
            </div>
          </div>

          {/* Attached Files List */}
          <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1e293b', marginBottom: '0.5rem' }}>
            ไฟล์ที่แนบไว้แล้ว ({attachments.length} ไฟล์)
          </div>
          {loading ? (
            <p style={{ color: '#64748b' }}>กำลังโหลดรายการไฟล์...</p>
          ) : attachments.length === 0 ? (
            <div style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: 10, border: '1px dashed #cbd5e1' }}>
              ยังไม่มีไฟล์เอกสารแนบสำหรับรายการนี้
            </div>
          ) : (
            <div className="settlement-table-wrapper" style={{ marginBottom: 0 }}>
              <table className="settlement-table">
                <thead>
                  <tr>
                    <th>ประเภทเอกสาร</th>
                    <th>ชื่อไฟล์</th>
                    <th>ขนาด</th>
                    <th>ผู้อัปโหลด / วันที่</th>
                    <th>หมายเหตุ</th>
                    <th style={{ textAlign: 'center' }}>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {attachments.map((att) => (
                    <tr key={att.id}>
                      <td>
                        <span className="payer-pill" style={{ background: '#f0f9ff', color: '#0369a1' }}>
                          {att.doc_label || att.doc_type}
                        </span>
                      </td>
                      <td style={{ fontWeight: 600 }}>{att.original_filename}</td>
                      <td style={{ whiteSpace: 'nowrap', color: '#64748b' }}>
                        {formatFileSize(att.file_size)}
                      </td>
                      <td style={{ fontSize: '0.78rem', color: '#475569' }}>
                        <div>{att.uploaded_by || '-'}</div>
                        <div style={{ color: '#94a3b8' }}>{att.created_at}</div>
                      </td>
                      <td style={{ fontSize: '0.8rem', color: '#475569' }}>{att.notes || '-'}</td>
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '0.35rem' }}>
                          <button
                            type="button"
                            className="helper-btn"
                            onClick={() => handleOpenFile(att, false)}
                            title="เปิดดูไฟล์ในแท็บใหม่"
                          >
                            👁️ ดูไฟล์
                          </button>
                          <button
                            type="button"
                            className="helper-btn"
                            onClick={() => handleOpenFile(att, true)}
                            title="ดาวน์โหลดไฟล์"
                          >
                            ⬇️
                          </button>
                          <button
                            type="button"
                            className="btn-danger-outline"
                            style={{ padding: '0.25rem 0.5rem', fontSize: '0.78rem' }}
                            disabled={deletingId === att.id}
                            onClick={() => handleDelete(att)}
                            title="ลบไฟล์"
                          >
                            🗑️
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
