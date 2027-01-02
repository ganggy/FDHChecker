import React, { useEffect, useMemo, useRef, useState } from 'react';
import { postFdhSubmission } from '../services/fdhSubmission';
import * as XLSX from 'xlsx';
import { IpdWalkinNotice } from '../components/IpdWalkinNotice';
import { CountTabs, DateRangePicker, Field, Filters, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { usePager } from '../hooks/usePager';
import { formatThaiShortDate } from '../utils/thaiDate';
import { FDHPreviewModal } from '../components/FDHPreviewModal';
import { formatLocalDateInput, formatLocalDateStamp } from '../utils/dateUtils';
import { isFailedFdhSubmission, isMissingFdhStatus } from '../utils/fdhClaimProgress';
import { isWaitingOfcApprove } from '../utils/ofcApproveCode';
import { consumeDashboardNavigation } from '../utils/navigationState';

type AuditStatus = 'clear' | 'review' | 'risk';
type FdhStatusFilter = 'all' | 'not-submitted' | 'failed' | 'submitted';
type ReadinessFilter = 'all' | 'ready' | 'pending' | 'waiting-approve';

type IpdExportRow = {
  an: string;
  hn: string;
  vn: string;
  patientName: string;
  ward?: string;
  admDate?: string;
  dchdate?: string;
  los?: number;
  pttype?: string;
  hipdata_code?: string;
  authen_code?: string;
  approve_code?: string;
  authen_datetime?: string;
  authen_source?: string;
  pdx?: string;
  drg?: string;
  rw?: number;
  totalPrice?: number;
  audit_status?: string;
  export_ready?: boolean;
  export_issues?: string[];
  pre_audit?: {
    status: AuditStatus;
    findingCount: number;
    riskCount: number;
    reviewCount: number;
    findings: Array<{ code: string; severity: 'risk' | 'review'; title: string; message: string }>;
  };
  fdh_transaction_uid?: string;
  fdh_status_label?: string;
  fdh_reservation_status?: string;
  fdh_claim_status_message?: string;
  fdh_error_code?: string;
  fdh_updated_at?: string;
  fdh_claim_code?: string;
  fdh_upload_uid?: string;
  fdh_claim_detail_status?: string;
  fdh_claim_detail_sent_at?: string;
};

type ValidationResult = {
  valid: boolean;
  totalRows: number;
  counts?: Record<string, number>;
  errors: Array<{ code: string; file?: string; row?: number; field?: string; message: string }>;
  warnings: Array<{ code: string; file?: string; row?: number; field?: string; message: string }>;
};

const firstDayOfCurrentMonth = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
};

const hasFdhSubmission = (row: IpdExportRow) => {
  if (isFailedFdhSubmission(row)) return false;
  return Boolean(
    row.fdh_transaction_uid
    || row.fdh_claim_code
    || row.fdh_upload_uid
    || row.fdh_claim_detail_sent_at
    || row.fdh_updated_at
    || !isMissingFdhStatus(
      row.fdh_claim_detail_status
      || row.fdh_reservation_status
      || row.fdh_claim_status_message
      || row.fdh_status_label,
    )
  );
};

const fdhLabel = (row: IpdExportRow) => row.fdh_status_label
  || row.fdh_claim_detail_status
  || row.fdh_reservation_status
  || row.fdh_claim_status_message
  || 'ยังไม่พบข้อมูล FDH';

const money = (value: unknown) => Number(value || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const readJsonError = async (response: Response) => {
  const payload = await response.json().catch(() => null);
  const issues = payload?.validation?.errors?.slice(0, 5).map((issue: { message?: string }) => issue.message).filter(Boolean).join('\n');
  return `${payload?.error || payload?.message || `HTTP ${response.status}`}${issues ? `\n\n${issues}` : ''}`;
};

export const IpdFdhExportPage: React.FC = () => {
  const [incoming] = useState(() => consumeDashboardNavigation('ipdExport'));
  const [targetAns, setTargetAns] = useState(incoming?.ipdExport?.targetAns || []);
  const [rows, setRows] = useState<IpdExportRow[]>([]);
  const [listLimit, setListLimit] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [startDate, setStartDate] = useState(incoming?.startDate || firstDayOfCurrentMonth());
  const [endDate, setEndDate] = useState(incoming?.endDate || formatLocalDateInput());
  const [loadedRange, setLoadedRange] = useState<{ startDate: string; endDate: string } | null>(null);
  const [search, setSearch] = useState('');
  const [readinessFilter, setReadinessFilter] = useState<ReadinessFilter>('all');
  const [auditFilter, setAuditFilter] = useState<AuditStatus | 'all'>('all');
  const [fdhStatusFilter, setFdhStatusFilter] = useState<FdhStatusFilter>('all');
  const [selectedAns, setSelectedAns] = useState<string[]>([]);
  const [confirmResend, setConfirmResend] = useState(false);
  const [previewData, setPreviewData] = useState<Record<string, unknown[]> | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [authenSyncing, setAuthenSyncing] = useState(false);
  const [authenNotice, setAuthenNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
  const lastAutoAuthenSyncKey = useRef('');

  const syncAuthen = async (force = false) => {
    setAuthenSyncing(true);
    setAuthenNotice(null);
    try {
      const response = await fetch('/api/fdh/ipd/authen/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startDate, endDate, force }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) throw new Error(payload.error || 'ตรวจ Authen IPD จาก API ไม่สำเร็จ');
      const summary = payload.summary || {};
      setAuthenNotice({
        type: 'success',
        text: `ตรวจ NHSO API แล้ว ${Number(summary.total || 0)} AN — นำเข้าใหม่ ${Number(summary.updated || 0)}, ไม่พบ ${Number(summary.notFound || 0)}, ข้าม ${Number(summary.skipped || 0)}, ผิดพลาด ${Number(summary.errors || 0)}`,
      });
    } catch (syncError) {
      setAuthenNotice({ type: 'warning', text: syncError instanceof Error ? syncError.message : 'ตรวจ Authen IPD จาก API ไม่สำเร็จ' });
    } finally {
      setAuthenSyncing(false);
    }
  };

  const loadRows = async (forceAuthen = false, overrideStart?: string, overrideEnd?: string) => {
    const activeStart = overrideStart ?? startDate;
    const activeEnd = overrideEnd ?? endDate;
    setLoading(true);
    setError('');
    setSelectedAns([]);
    try {
      const syncKey = `${activeStart}:${activeEnd}`;
      if (forceAuthen || (!targetAns.length && lastAutoAuthenSyncKey.current !== syncKey)) {
        lastAutoAuthenSyncKey.current = syncKey;
        await syncAuthen(forceAuthen);
      }
      const query = new URLSearchParams({ startDate: activeStart, endDate: activeEnd, statusFilter: 'discharged' });
      const response = await fetch(`/api/hosxp/ipd-list?${query}`);
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'โหลดรายการ IPD ไม่สำเร็จ');
      setRows(Array.isArray(payload.data) ? payload.data : []);
      setListLimit(payload.truncated ? Number(payload.limit) : 0);
      setLoadedRange({ startDate: activeStart, endDate: activeEnd });
    } catch (loadError) {
      setRows([]);
      setError(loadError instanceof Error ? loadError.message : 'โหลดรายการ IPD ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  const handleExcelImportAns = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const extractedAns = new Set<string>();
      const extractedDates: string[] = [];

      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
        for (const row of jsonRows) {
          for (const [key, val] of Object.entries(row)) {
            const strVal = String(val ?? '').trim();
            if (!strVal) continue;
            const normKey = key.trim().toUpperCase();
            if (
              normKey === 'AN' ||
              normKey === 'ADMISSION' ||
              normKey === 'ADMISSION_NO' ||
              normKey === 'เลขที่ผู้ป่วยใน'
            ) {
              extractedAns.add(strVal);
            } else if (
              normKey === 'วันที่รับบริการ' ||
              normKey === 'SERVICE_DATE' ||
              normKey === 'DCHDATE' ||
              normKey === 'ADMDATE' ||
              normKey === 'DATE'
            ) {
              const dateMatch = strVal.match(/^(\d{4}-\d{2}-\d{2})/);
              if (dateMatch) extractedDates.push(dateMatch[1]);
            } else if (/^\d{7,10}$/.test(strVal) && !normKey.includes('HN') && !normKey.includes('CID') && !normKey.includes('PHONE')) {
              extractedAns.add(strVal);
            }
          }
        }
      }

      const anList = Array.from(extractedAns);
      if (anList.length === 0) {
        alert('ไม่พบคอลัมน์ AN หรือหมายเลข Admission ในไฟล์ Excel ที่เลือก');
        return;
      }

      let newStart = startDate;
      let newEnd = endDate;
      if (extractedDates.length > 0) {
        extractedDates.sort();
        newStart = extractedDates[0];
        newEnd = extractedDates[extractedDates.length - 1];
        setStartDate(newStart);
        setEndDate(newEnd);
      }

      setTargetAns(anList);
      setSelectedAns([]);
      setReadinessFilter('all');
      setFdhStatusFilter('all');
      setAuditFilter('all');
      await loadRows(false, newStart, newEnd);
      alert(`นำเข้าไฟล์ Excel สำเร็จ: พบ ${anList.length} AN และกรองเฉพาะรายการนี้เรียบร้อยแล้ว`);
    } catch (err) {
      alert(`อ่านไฟล์ Excel ไม่สำเร็จ: ${err instanceof Error ? err.message : 'รูปแบบไฟล์ไม่ถูกต้อง'}`);
    } finally {
      e.target.value = '';
    }
  };

  useEffect(() => {
    void loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isSelectable = (row: IpdExportRow) => Boolean(row.export_ready) && !isWaitingOfcApprove(row)
    && (isFailedFdhSubmission(row) || confirmResend || !hasFdhSubmission(row));

  const filteredRows = useMemo(() => rows.filter((row) => {
    if (targetAns.length && !targetAns.includes(row.an)) return false;
    if (readinessFilter === 'waiting-approve' && (!isWaitingOfcApprove(row) || (hasFdhSubmission(row) && !isFailedFdhSubmission(row)))) return false;
    if (readinessFilter === 'ready' && !row.export_ready) return false;
    if (readinessFilter === 'pending' && row.export_ready) return false;
    if (auditFilter !== 'all' && (row.pre_audit?.status || 'clear') !== auditFilter) return false;
    const submitted = hasFdhSubmission(row);
    if (fdhStatusFilter === 'not-submitted' && submitted) return false;
    if (fdhStatusFilter === 'submitted' && !submitted) return false;
    if (fdhStatusFilter === 'failed' && !isFailedFdhSubmission(row)) return false;
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [row.an, row.hn, row.patientName, row.ward, row.pttype, row.hipdata_code, row.authen_code, row.pdx, row.drg, fdhLabel(row)]
      .some((value) => String(value || '').toLowerCase().includes(query));
  }), [rows, readinessFilter, auditFilter, fdhStatusFilter, search, targetAns]);

  const selectableRows = filteredRows.filter(isSelectable);
  const selectedRows = rows.filter((row) => selectedAns.includes(row.an) && isSelectable(row));
  const exportRows = selectedRows.length > 0 ? selectedRows : selectableRows;
  const allVisibleSelected = selectableRows.length > 0 && selectableRows.every((row) => selectedAns.includes(row.an));

  const toggleAll = (checked: boolean) => {
    if (!checked) return setSelectedAns([]);
    setSelectedAns(selectableRows.map((row) => row.an));
  };

  const toggleRow = (an: string) => setSelectedAns((current) => (
    current.includes(an) ? current.filter((value) => value !== an) : [...current, an]
  ));

  const buildPayload = () => ({
    vns: exportRows.map((row) => row.vn),
    patientType: 'IPD',
    profile: 'standard',
    uucByVn: Object.fromEntries(exportRows.map((row) => [row.vn, '1'])),
  });

  const ensureRows = () => {
    if (exportRows.length > 0) return true;
    alert('ไม่มีรายการ IPD พร้อมส่งในตัวกรองปัจจุบัน');
    return false;
  };

  const preview = async () => {
    if (!ensureRows()) return;
    setPreviewing(true);
    try {
      const response = await fetch('/api/fdh/view-data', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildPayload()),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'สร้างตัวอย่างไม่สำเร็จ');
      setPreviewData(payload.data);
      setValidation(payload.validation || null);
      setPreviewOpen(true);
    } catch (previewError) {
      alert(previewError instanceof Error ? previewError.message : 'สร้างตัวอย่างไม่สำเร็จ');
    } finally {
      setPreviewing(false);
    }
  };

  const downloadZip = async () => {
    if (!ensureRows()) return;
    setExporting(true);
    try {
      const response = await fetch('/api/fdh/export-zip', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...buildPayload(), includeHeader: true }),
      });
      if (!response.ok) throw new Error(await readJsonError(response));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `FDH_IPD_16Files_${formatLocalDateStamp()}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      alert(downloadError instanceof Error ? downloadError.message : 'ส่งออก ZIP ไม่สำเร็จ');
    } finally {
      setExporting(false);
    }
  };

  const submit = async () => {
    if (!ensureRows()) return;
    const resendCount = exportRows.filter(hasFdhSubmission).length;
    const confirmation = confirmResend
      ? `ยืนยันส่ง IPD ${exportRows.length} AN ไป FDH API?\nมี ${resendCount} AN ที่เคยส่งและจะถูกส่งซ้ำ`
      : `ยืนยันส่ง IPD ${exportRows.length} AN ที่ยังไม่เคยส่ง/ส่งไม่ผ่าน ไป FDH API?`;
    if (!window.confirm(confirmation)) return;
    setSubmitting(true);
    try {
      const response = await postFdhSubmission({ ...buildPayload(), confirm: true });
      const payload = await response.json();
      if (!response.ok || !payload.success) {
        setValidation(payload.validation || validation);
        throw new Error(payload.error || payload.message || 'FDH API ปฏิเสธข้อมูล');
      }
      alert(`ส่ง IPD ไป FDH สำเร็จ\nBatch: ${payload.batchUid}\n${payload.submittedVisits} admissions / ${payload.submittedFiles?.length || 0} files`);
      setPreviewOpen(false);
      await loadRows();
    } catch (submitError) {
      alert(submitError instanceof Error ? submitError.message : 'ส่ง FDH API ไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const readyCount = rows.filter((row) => row.export_ready).length;
  const notSubmittedCount = rows.filter((row) => !hasFdhSubmission(row)).length;
  const failedCount = rows.filter(isFailedFdhSubmission).length;
  const submittedCount = rows.length - notSubmittedCount;
  const waitingApproveRows = rows.filter((row) => isWaitingOfcApprove(row) && (!hasFdhSubmission(row) || isFailedFdhSubmission(row)));
  const authenRequiredRows = rows.filter((row) => ['UCS', 'LGO', 'WEL'].includes(String(row.hipdata_code || '').trim().toUpperCase()));
  const authenFoundCount = authenRequiredRows.filter((row) => String(row.authen_code || '').trim()).length;
  const authenMissingCount = authenRequiredRows.length - authenFoundCount;

  const pager = usePager(filteredRows, [startDate, endDate, search, readinessFilter, auditFilter, fdhStatusFilter, targetAns.length].join('|'));
  const isStaleRange = Boolean(loadedRange) && (loadedRange?.startDate !== startDate || loadedRange?.endDate !== endDate);

  return (
    <div className="page-container wp">
      <WorkHead title="ส่งออกผู้ป่วยใน (IPD 16 แฟ้ม)" subtitle="เลือก AN ที่พร้อมส่ง ตรวจข้อมูล แล้วดาวน์โหลดหรือส่ง FDH" />

      {targetAns.length > 0 && (
        <Notice
          title={`คัดเฉพาะ ${targetAns.length} AN ${incoming?.contextLabel ? `จาก STM 0: ${incoming.contextLabel}` : 'จากไฟล์ Excel / นำเข้า'}`}
          detail="แสดงเฉพาะผู้ป่วยในที่ตรงกับรายชื่อ AN ที่นำเข้าหรือส่งต่อมา"
          actions={<button type="button" className="wp-button is-small" onClick={() => { setTargetAns([]); setSelectedAns([]); setConfirmResend(false); void loadRows(); }}>ยกเลิกขอบเขตและดูทั้งหมด</button>}
        />
      )}
      {loadedRange && <IpdWalkinNotice startDate={loadedRange.startDate} endDate={loadedRange.endDate} reloadKey={rows} onDeleted={() => void loadRows()} />}
      {listLimit > 0 && !error && (
        <Notice
          tone="warning"
          title={`ดึงได้ ${listLimit.toLocaleString()} รายที่รับเข้าล่าสุด`}
          detail="ช่วงวันที่นี้อาจมี AN ที่ยังไม่แสดง ให้ย่อช่วงวันที่ลงเพื่อส่งออกให้ครบ"
        />
      )}
      {waitingApproveRows.length > 0 && (
        <Notice
          tone="warning"
          title={`OFC รอ Approve code ${waitingApproveRows.length} AN ในช่วงวันที่เลือก`}
          detail="ยังคงอยู่ในคิวและไม่ถูกส่งออกจนกว่าจะนำเข้าและบันทึกรหัส"
          actions={<>
            <button type="button" className="wp-button is-small" onClick={() => { setReadinessFilter('waiting-approve'); setFdhStatusFilter('all'); setAuditFilter('all'); setSearch(''); setSelectedAns([]); }}>ดูรายการรอ Approve</button>
            <button type="button" className="wp-button is-small" onClick={() => window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'ktbApproveCode' } }))}>นำเข้า Approve code</button>
          </>}
        />
      )}

      <div className="wp-panel">
        <div className="wp-toolbar">
          <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
          <div className="wp-actions">
            <button type="button" className="wp-button is-primary" onClick={() => void loadRows()} disabled={loading}>{loading ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูล'}</button>
            <button type="button" className="wp-button" onClick={() => void loadRows(true)} disabled={loading || authenSyncing}>{authenSyncing ? 'กำลังตรวจ Authen...' : 'ตรวจ Authen ใหม่'}</button>
            <label className="wp-button" title="นำเข้าไฟล์ Excel จากหน้า Data Sheet 0 หรือไฟล์รายการ AN เพื่อเลือกส่งออกเฉพาะรายที่มีใน Excel">
              นำเข้า Excel
              <input type="file" accept=".xlsx,.xls,.csv" onChange={(event) => void handleExcelImportAns(event)} />
            </label>
          </div>
        </div>
        <Filters activeCount={[auditFilter, fdhStatusFilter].filter((value) => value !== 'all').length}>
          <Field label="ค้นหา AN / HN / ชื่อ / สิทธิ / PDx">
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field label="IPD Pre-audit">
            <select value={auditFilter} onChange={(event) => setAuditFilter(event.target.value as AuditStatus | 'all')}>
              <option value="all">ทุกผลตรวจ</option>
              <option value="risk">พบความเสี่ยง</option>
              <option value="review">ต้องทบทวน</option>
              <option value="clear">ผ่านอัตโนมัติ</option>
            </select>
          </Field>
          <Field label="สถานะ FDH">
            <select value={fdhStatusFilter} onChange={(event) => setFdhStatusFilter(event.target.value as FdhStatusFilter)}>
              <option value="all">ทั้งหมด ({rows.length.toLocaleString()})</option>
              <option value="not-submitted">ยังไม่ส่ง ({notSubmittedCount.toLocaleString()})</option>
              <option value="failed">ส่งไม่ผ่าน ({failedCount.toLocaleString()})</option>
              <option value="submitted">เคยส่งแล้ว ({submittedCount.toLocaleString()})</option>
            </select>
          </Field>
        </Filters>
      </div>

      {isStaleRange && !loading && (
        <Notice
          tone="warning"
          title="เปลี่ยนวันที่แล้ว แต่ยังไม่ได้ดึงข้อมูล"
          detail={`รายการด้านล่างยังเป็นของ ${formatThaiShortDate(loadedRange?.startDate)} ถึง ${formatThaiShortDate(loadedRange?.endDate)}`}
        />
      )}
      {(authenSyncing || authenNotice) && (
        <Notice tone={authenNotice?.type === 'warning' ? 'warning' : 'info'} title={authenSyncing ? 'กำลังตรวจสอบและนำเข้า Authen Code ของผู้ป่วยในจาก NHSO API...' : authenNotice?.text} />
      )}
      {error && <Notice tone="danger" title="ดึงข้อมูลไม่สำเร็จ" detail={error} />}

      <div className="wp-panel">
        {loading ? (
          <div className="loading-container"><div className="spinner" /><span>กำลังโหลดและประมวลผล IPD Pre-audit...</span></div>
        ) : (
          <>
            <CountTabs
              label="ความพร้อม"
              value={readinessFilter}
              onChange={setReadinessFilter}
              items={[
                { key: 'all', label: 'จำหน่ายแล้ว', count: rows.length },
                { key: 'ready', label: 'พร้อมส่ง', count: readyCount },
                { key: 'pending', label: 'รอแก้ไข', count: rows.length - readyCount, tone: 'warning' },
                { key: 'waiting-approve', label: 'รอ Approve code', count: waitingApproveRows.length, tone: 'warning' },
              ]}
            />
            <div className="wp-listbar">
              <div>แสดง <strong>{filteredRows.length.toLocaleString()}</strong> จาก <strong>{rows.length.toLocaleString()}</strong> AN</div>
              <div className="wp-facts">
                <span>มี Authen <strong>{authenFoundCount.toLocaleString()}</strong></span>
                <span>ไม่มี Authen <strong>{authenMissingCount.toLocaleString()}</strong></span>
              </div>
            </div>
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allVisibleSelected} onChange={(event) => toggleAll(event.target.checked)} /></th>
                    <th>AN / HN</th>
                    <th>ผู้ป่วย / สิทธิ</th>
                    <th>Admit / D/C</th>
                    <th>Authen Code</th>
                    <th>PDx / DRG</th>
                    <th>Pre-audit</th>
                    <th>สถานะ FDH</th>
                    <th>ความพร้อม</th>
                    <th className="is-right">ค่าใช้จ่าย</th>
                  </tr>
                </thead>
                <tbody>
                  {pager.pageRows.map((row) => {
                    const selectable = isSelectable(row);
                    const audit = row.pre_audit;
                    const needsAuthen = ['UCS', 'LGO', 'WEL'].includes(String(row.hipdata_code || '').trim().toUpperCase());
                    return (
                      <tr key={row.an} className={selectedAns.includes(row.an) ? 'is-selected' : ''}>
                        <td data-label="เลือก"><input type="checkbox" aria-label={`เลือก AN ${row.an}`} checked={selectedAns.includes(row.an)} disabled={!selectable} onChange={() => toggleRow(row.an)} /></td>
                        <td data-label="AN / HN" className="is-nowrap"><span className="wp-code">{row.an}</span><small>HN {row.hn}</small></td>
                        <td data-label="ผู้ป่วย / สิทธิ" className="is-name"><span>{row.patientName}</span><small>{row.pttype || row.hipdata_code || '-'} · {row.ward || '-'}</small></td>
                        <td data-label="Admit / D/C" className="is-nowrap"><span>{formatThaiShortDate(row.admDate)}</span><small>D/C {formatThaiShortDate(row.dchdate)} · {row.los ?? '-'} วัน</small></td>
                        <td data-label="Authen Code">
                          {row.authen_code
                            ? <><span className="wp-code">{row.authen_code}</span><small>{row.authen_datetime || row.authen_source || ''}</small></>
                            : needsAuthen ? <Pill tone="danger">ยังไม่พบ</Pill> : <span className="wp-number">ไม่ต้องตรวจ</span>}
                        </td>
                        <td data-label="PDx / DRG"><span className="wp-code">{row.pdx || '-'}</span><small>DRG {row.drg || '-'} · RW {row.rw || '-'}</small></td>
                        <td data-label="Pre-audit" className="is-wide">
                          <Pill tone={audit?.status === 'risk' ? 'danger' : audit?.status === 'review' ? 'warning' : 'success'}>
                            {audit?.status === 'risk' ? `เสี่ยง ${audit.riskCount}` : audit?.status === 'review' ? `ทบทวน ${audit.reviewCount}` : 'ผ่านอัตโนมัติ'}
                          </Pill>
                          {audit?.findings?.length ? (
                            <details>
                              <summary>{audit.findings.map((finding) => finding.code).join(', ')}</summary>
                              <div>{audit.findings.map((finding, index) => <span key={`${finding.code}-${index}`}><strong className={finding.severity === 'risk' ? 'wp-no' : ''}>{finding.code}</strong>: {finding.message}</span>)}</div>
                            </details>
                          ) : null}
                        </td>
                        <td data-label="สถานะ FDH" className="is-status">
                          <Pill tone={isFailedFdhSubmission(row) ? 'danger' : hasFdhSubmission(row) ? 'info' : 'neutral'}>{fdhLabel(row)}</Pill>
                          {row.fdh_error_code ? <small className="is-danger">{row.fdh_error_code}</small> : null}
                        </td>
                        <td data-label="ความพร้อม">
                          <Pill tone={row.export_ready ? 'success' : 'warning'}>{row.export_ready ? 'พร้อมส่ง' : 'รอแก้ไข'}</Pill>
                          {row.export_issues?.length ? <small className="is-danger">{row.export_issues.join(' · ')}</small> : null}
                        </td>
                        <td data-label="ค่าใช้จ่าย" className="is-right"><strong>{money(row.totalPrice)}</strong></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filteredRows.length === 0 && <div className="wp-empty">ไม่พบรายการตามเงื่อนไข</div>}
            <Pager {...pager} />
          </>
        )}
      </div>

      <div className="wp-submit no-print" role="region" aria-label="คำสั่งส่งออก IPD">
        <strong>
          เลือกส่ง {exportRows.length.toLocaleString()} AN
          {selectedRows.length === 0 && exportRows.length > 0 && <small>ทุกรายการที่พร้อมส่งตามตัวกรอง (รวมทุกหน้า)</small>}
        </strong>
        <label className="wp-check" title="เปิดเพื่อเลือกและส่งรายการที่เคยส่งแล้ว">
          <input type="checkbox" checked={confirmResend} onChange={(event) => { setConfirmResend(event.target.checked); setSelectedAns([]); }} />
          ยืนยันส่งซ้ำ
        </label>
        <div className="wp-actions">
          <button type="button" className="wp-button" onClick={preview} disabled={previewing || exportRows.length === 0}>{previewing ? 'กำลังตรวจ...' : 'ตรวจก่อนส่ง (Preflight)'}</button>
          <button type="button" className="wp-button" onClick={downloadZip} disabled={exporting || exportRows.length === 0}>{exporting ? 'กำลังสร้าง ZIP...' : 'ดาวน์โหลด 16 แฟ้ม'}</button>
          <button type="button" className="wp-button is-primary" onClick={submit} disabled={submitting || exportRows.length === 0}>{submitting ? 'กำลังส่ง...' : 'ส่ง FDH'}</button>
        </div>
      </div>

      <FDHPreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} data={previewData} validation={validation} onDownload={downloadZip} isDownloading={exporting} onSubmit={submit} isSubmitting={submitting} />
    </div>
  );
};
