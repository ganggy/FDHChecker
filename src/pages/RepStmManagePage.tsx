import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RepStmImportDetail } from '../components/RepStmImportDetail';
import { RsDialog } from '../components/RepStmParts';
import { Field, Notice, Pill, WorkHead } from '../components/WorkPage';
import {
  deleteRepstmManagementBatch,
  fetchRepstmBatchDetail,
  searchRepstmManagement,
  type RepstmManagedBatch,
  type RepstmManagementSearchResult,
} from '../services/hosxpService';

type ManageType = 'ALL' | 'REP' | 'STM' | 'INV';

const EMPTY_RESULT: RepstmManagementSearchResult = {
  batches: [],
  total: 0,
  totalRows: 0,
  page: 1,
  pageSize: 50,
};

const collectHeaders = (rows: Record<string, unknown>[]) => {
  const headers = new Set<string>();
  rows.slice(0, 100).forEach((row) => Object.keys(row).forEach((key) => headers.add(key)));
  return [...headers];
};

export const RepStmManagePage: React.FC = () => {
  const [dataType, setDataType] = useState<ManageType>('ALL');
  const [query, setQuery] = useState('');
  const [includeReplaced, setIncludeReplaced] = useState(false);
  const [result, setResult] = useState<RepstmManagementSearchResult>(EMPTY_RESULT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [deleteBatch, setDeleteBatch] = useState<RepstmManagedBatch | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [detailBatch, setDetailBatch] = useState<RepstmManagedBatch | null>(null);
  const [detailRows, setDetailRows] = useState<Record<string, unknown>[]>([]);
  const [detailHeaders, setDetailHeaders] = useState<string[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const searchRequestId = useRef(0);

  const loadBatches = useCallback(async (page = 1) => {
    const requestId = ++searchRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await searchRepstmManagement({ dataType, query, includeReplaced, page, pageSize: 50 });
      if (requestId !== searchRequestId.current) return;
      setResult(data);
    } catch (err) {
      if (requestId !== searchRequestId.current) return;
      setError(err instanceof Error ? err.message : 'ค้นหา Batch ไม่สำเร็จ');
    } finally {
      if (requestId === searchRequestId.current) setLoading(false);
    }
  }, [dataType, includeReplaced, query]);

  useEffect(() => {
    void loadBatches(1);
  }, [loadBatches]);

  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
  const expectedConfirmation = useMemo(
    () => deleteBatch ? `DELETE BATCH #${deleteBatch.id}` : '',
    [deleteBatch],
  );
  const canDelete = deleteReason.trim().length >= 3
    && deleteConfirmation.trim().toUpperCase() === expectedConfirmation;

  const openDelete = (batch: RepstmManagedBatch) => {
    setDeleteBatch(batch);
    setDeleteReason('');
    setDeleteConfirmation('');
    setError(null);
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteBatch(null);
    setDeleteReason('');
    setDeleteConfirmation('');
  };

  const openBatchDetail = async (batch: RepstmManagedBatch) => {
    setDetailBatch(batch);
    setDetailRows([]);
    setDetailHeaders([]);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const detail = await fetchRepstmBatchDetail(batch.id, 5000);
      const rows = detail.rows.map((row) => ({
        'ลำดับ': row.row_no,
        ...(row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}),
      }));
      setDetailRows(rows);
      setDetailHeaders(collectHeaders(rows));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'อ่านข้อมูลภายใน Batch ไม่สำเร็จ');
    } finally {
      setDetailLoading(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteBatch || !canDelete) return;
    setDeleting(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await deleteRepstmManagementBatch({
        batchId: deleteBatch.id,
        reason: deleteReason.trim(),
        confirmation: deleteConfirmation.trim(),
      });
      const restoredText = response.data.restoredBatchId
        ? ` และคืน Batch #${response.data.restoredBatchId} กลับมาใช้งาน`
        : '';
      setSuccess(`${response.message}${restoredText}`);
      setDeleteBatch(null);
      setDeleteReason('');
      setDeleteConfirmation('');
      await loadBatches(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบ Batch ไม่สำเร็จ');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="wp ar-page">
      <WorkHead title="จัดการ Batch REP / STM / INV" subtitle="ค้นหาและลบไฟล์ที่นำเข้าผิดได้ทั้งชุด เฉพาะผู้ดูแลระบบ" />

      {error && !deleteBatch && <Notice tone="danger" title={error} />}
      {success && <Notice tone="success" title={success} />}

      <section className="wp-panel" aria-label="รายการ Batch">
        <form className="wp-toolbar" onSubmit={(event) => { event.preventDefault(); void loadBatches(1); }}>
          <select aria-label="ประเภทข้อมูล" value={dataType} onChange={(event) => setDataType(event.target.value as ManageType)}>
            <option value="ALL">ทุกประเภท</option>
            <option value="REP">REP</option>
            <option value="STM">STM</option>
            <option value="INV">INV</option>
          </select>
          <input
            type="text"
            aria-label="ค้นหา Batch"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="เลข Batch, ชื่อไฟล์, Sheet, ผู้นำเข้า หรือหมายเหตุ"
          />
          <label className="wp-check">
            <input type="checkbox" checked={includeReplaced} onChange={(event) => setIncludeReplaced(event.target.checked)} />
            รวม Batch เก่าที่ถูกแทน
          </label>
          <div className="wp-actions">
            <button type="submit" className="wp-button is-primary" disabled={loading}>{loading ? 'กำลังค้นหา...' : 'ค้นหา'}</button>
          </div>
        </form>
        <div className="wp-listbar">
          <span>พบ <strong>{result.total.toLocaleString('th-TH')}</strong> Batch รวม <strong>{result.totalRows.toLocaleString('th-TH')}</strong> แถว</span>
          <span>การลบจะลบข้อมูลทุกแถวใน Batch นั้น</span>
        </div>
        {result.batches.length === 0 ? (
          <div className="wp-empty">{loading ? 'กำลังค้นหา...' : 'ไม่พบ Batch ตามเงื่อนไข'}</div>
        ) : (
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>ประเภท</th>
                  <th>ไฟล์</th>
                  <th className="is-right">แถว</th>
                  <th>ผู้นำเข้า</th>
                  <th>หมายเหตุ</th>
                  <th>วันที่นำเข้า</th>
                  <th aria-label="จัดการ" />
                </tr>
              </thead>
              <tbody>
                {result.batches.map((batch) => (
                  <tr key={batch.id}>
                    <td data-label="Batch" className="wp-code">#{batch.id}{batch.replaces_batch_id ? <small>แทน #{batch.replaces_batch_id}</small> : null}</td>
                    <td data-label="ประเภท"><div className="ar-stack"><Pill>{batch.data_type}</Pill>{batch.is_replaced ? <Pill tone="warning">ถูกแทนแล้ว</Pill> : null}</div></td>
                    <td data-label="ไฟล์"><div className="rs-file">{batch.source_filename}</div><small>Sheet: {batch.sheet_name || '-'}</small></td>
                    <td data-label="แถว" className="is-right">{Number(batch.row_count || 0).toLocaleString('th-TH')}</td>
                    <td data-label="ผู้นำเข้า">{batch.imported_by || '-'}</td>
                    <td data-label="หมายเหตุ">{batch.notes || '-'}</td>
                    <td data-label="วันที่นำเข้า" className="is-nowrap">{String(batch.created_at || '-')}</td>
                    <td data-label="">
                      <div className="wp-actions">
                        <button className="wp-button is-small" type="button" aria-label={`ดูข้อมูล Batch ${batch.id}`} onClick={() => void openBatchDetail(batch)}>ดูข้อมูล</button>
                        <button className="wp-button is-small is-quiet-danger" type="button" aria-label={`ลบทั้ง Batch ${batch.id}`} onClick={() => openDelete(batch)}>ลบทั้ง Batch</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="wp-pager">
          <button className="wp-button is-small" type="button" disabled={loading || result.page <= 1} onClick={() => void loadBatches(result.page - 1)}>ก่อนหน้า</button>
          <span>หน้า {result.page.toLocaleString('th-TH')} จาก {pageCount.toLocaleString('th-TH')}</span>
          <button className="wp-button is-small" type="button" disabled={loading || result.page >= pageCount} onClick={() => void loadBatches(result.page + 1)}>ถัดไป</button>
        </div>
      </section>

      {detailBatch ? (
        <RepStmImportDetail
          title={`${detailBatch.data_type} · Batch #${detailBatch.id}`}
          subtitle={`${detailBatch.source_filename} · แสดง ${detailRows.length.toLocaleString('th-TH')} จาก ${Number(detailBatch.row_count || 0).toLocaleString('th-TH')} แถว`}
          importerType={detailBatch.data_type}
          headers={detailHeaders}
          rows={detailRows}
          loading={detailLoading}
          error={detailError}
          onClose={() => {
            setDetailBatch(null);
            setDetailRows([]);
            setDetailHeaders([]);
            setDetailError(null);
          }}
        />
      ) : null}

      {deleteBatch ? (
        <RsDialog
          title={`ลบ Batch #${deleteBatch.id}`}
          subtitle={deleteBatch.source_filename}
          size="small"
          closeLabel="ยกเลิก"
          closeDisabled={deleting}
          onClose={closeDelete}
          footer={(
            <button className="wp-button is-danger" type="button" disabled={!canDelete || deleting} onClick={() => void confirmDelete()}>{deleting ? 'กำลังลบ...' : 'ยืนยันลบทั้ง Batch'}</button>
          )}
        >
          <Notice tone="danger" title={`ข้อมูล ${Number(deleteBatch.row_count || 0).toLocaleString('th-TH')} แถวจะถูกลบทั้งชุด`} detail="เลือกลบเป็นรายคนไม่ได้" />
          {error && <Notice tone="danger" title={error} />}
          <Field label="เหตุผลในการลบ">
            <textarea rows={3} maxLength={500} value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} placeholder="เช่น นำเข้าไฟล์ผิดงวด หรือเลือกประเภทข้อมูลผิด" />
          </Field>
          <Field label={`พิมพ์ ${expectedConfirmation} เพื่อยืนยัน`}>
            <input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" />
          </Field>
        </RsDialog>
      ) : null}
    </div>
  );
};
