import { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Metric, Metrics } from '../components/ArPage';
import { DateRangePicker, Field, Filters, Notice, Pill, WorkHead } from '../components/WorkPage';
import '../styles/repstm.css';
import {
  fetchReceivableReconciliation,
  fetchReceivableFilterOptions,
  type ReconciliationRow,
  type ReconciliationSummary,
  type ReceivableFilterOptions,
} from '../services/hosxpService';
import { consumeDashboardNavigation, navigateFromDashboard } from '../utils/navigationState';
import { formatLocalDateInput } from '../utils/dateUtils';

const todayIso = () => formatLocalDateInput();

const firstOfMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

const toNumber = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const formatMoney = (value: unknown) =>
  toNumber(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const COMPARE_STATUS_OPTIONS = [
  { value: '', label: 'ทั้งหมด' },
  { value: 'เสร็จสิ้น (INV)', label: 'เสร็จสิ้น (มีเงิน INV)' },
  { value: 'ตรงกัน', label: 'ตรงกัน' },
  { value: 'ยอดต่าง', label: 'ยอดต่าง' },
  { value: 'รอ REP', label: 'รอ REP' },
  { value: 'รอ STM/INV', label: 'รอ STM/INV' },
  { value: 'ไม่มีข้อมูล', label: 'ไม่มีข้อมูล' },
];

const STATUS_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  'เสร็จสิ้น (INV)': 'success',
  'ตรงกัน': 'success',
  'ยอดต่าง': 'danger',
  'รอ REP': 'warning',
  'รอ STM/INV': 'info',
};

const SORT_OPTIONS: Array<{ value: keyof ReconciliationRow; label: string }> = [
  { value: 'service_date', label: 'วันที่บริการ' },
  { value: 'patient_type', label: 'ประเภทผู้ป่วย' },
  { value: 'hn', label: 'HN' },
  { value: 'patient_name', label: 'ชื่อผู้ป่วย' },
  { value: 'pttype_name', label: 'สิทธิ' },
  { value: 'vn', label: 'VN / AN' },
  { value: 'claimable_amount', label: 'ยอดตั้งลูกหนี้' },
  { value: 'rep_amount', label: 'ยอด REP' },
  { value: 'stm_amount', label: 'ยอด STM' },
  { value: 'stm_paid_amount', label: 'รับ STM' },
  { value: 'inv_amount', label: 'รับสุทธิ INV' },
  { value: 'diff_rep', label: 'ส่วนต่าง REP' },
  { value: 'diff_stm_paid', label: 'ส่วนต่างรับ STM' },
  { value: 'rep_no', label: 'เลขที่ REP' },
  { value: 'stm_statement_no', label: 'เลขที่ STM' },
  { value: 'issue_status', label: 'ประเด็น' },
  { value: 'compare_status', label: 'สถานะ' },
  { value: 'days_to_rep', label: 'วันถึง REP' },
];

const PAGE_SIZE_OPTIONS = [
  { value: 50, label: '50 รายการ' },
  { value: 100, label: '100 รายการ' },
  { value: 200, label: '200 รายการ' },
  { value: 500, label: '500 รายการ' },
  { value: 1000, label: '1,000 รายการ' },
  { value: 2000, label: '2,000 รายการ' },
  { value: 5000, label: '5,000 รายการ' },
  { value: 0, label: 'ทั้งหมดตามช่วงเวลา (ไม่จำกัด)' },
];

export const VisitReconciliationPage = () => {
  const [dashboardNavigation] = useState(() => consumeDashboardNavigation('reconciliation'));
  const [startDate, setStartDate] = useState(dashboardNavigation?.startDate || firstOfMonth());
  const [endDate, setEndDate] = useState(dashboardNavigation?.endDate || todayIso());
  const [patientType, setPatientType] = useState('ALL');
  const [hosxpRight, setHosxpRight] = useState('ALL');
  const [compareStatus, setCompareStatus] = useState('');
  const [pageSize, setPageSize] = useState(100);
  const [page, setPage] = useState(1);

  const [filterOptions, setFilterOptions] = useState<ReceivableFilterOptions>({ hosxpRights: [], financeRights: [] });
  const [rows, setRows] = useState<ReconciliationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<ReconciliationSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [auditScope, setAuditScope] = useState({ startDate: '', endDate: '', patientType: '', hosxpRight: '', compareStatus: '', snapshot: '' });

  // Sort state
  const [sortCol, setSortCol] = useState<keyof ReconciliationRow>('service_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    fetchReceivableFilterOptions()
      .then(setFilterOptions)
      .catch(() => {});
  }, []);

  const handleLoad = async (newPage = 1, overridePageSize?: number) => {
    const currentSize = overridePageSize !== undefined ? overridePageSize : pageSize;
    setLoading(true);
    setError('');
    setRows([]); setSummary(null);
    try {
      const result = await fetchReceivableReconciliation({
        startDate,
        endDate,
        patientType: patientType === 'ALL' ? undefined : patientType,
        hosxpRight: hosxpRight === 'ALL' ? undefined : hosxpRight,
        compareStatus: compareStatus || undefined,
        page: newPage,
        pageSize: currentSize,
      });
      setRows(result.data || []);
      setTotal(result.total || 0);
      setSummary(result.summary || null);
      setPage(newPage);
      setAuditScope({ startDate, endDate, patientType, hosxpRight, compareStatus, snapshot: new Date().toISOString() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoading(false);
    }
  };

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    if (rows.length > 0 || summary) {
      void handleLoad(1, newSize);
    }
  };

  const handleSort = (col: keyof ReconciliationRow) => {
    if (sortCol === col) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const sortedRows = [...rows].sort((a, b) => {
    const av = a[sortCol];
    const bv = b[sortCol];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    const aStr = String(av);
    const bStr = String(bv);
    const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : aStr.localeCompare(bStr, 'th');
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const isAll = pageSize === 0;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(total / (pageSize || 1)));

  const handleExport = () => {
    if (rows.length === 0) return;
    const ws = XLSX.utils.json_to_sheet(rows.map(r => ({
      'ประเภทผู้ป่วย': r.patient_type,
      'VN': r.vn || '',
      'AN': r.an || '',
      'HN': r.hn,
      'ชื่อผู้ป่วย': r.patient_name,
      'สิทธิ์': r.pttype_name || r.pttype,
      'รหัส NHSO': r.hipdata_code,
      'วันที่รับบริการ': r.service_date,
      'ยอดตั้งลูกหนี้': r.claimable_amount,
      'ยอด REP': r.rep_amount ?? '',
      'เลขที่ REP': r.rep_no || '',
      'Tran ID': r.rep_tran_id || '',
      'REP SendDate': r.rep_senddate || '',
      'REP Imported': r.rep_imported_at || '',
      'REP Error': [r.rep_errorcode, r.rep_verifycode].filter(Boolean).join(' / '),
      'ยอด STM': r.stm_amount ?? '',
      'ชำระ STM': r.stm_paid_amount ?? '',
      'เลขที่ STM': r.stm_statement_no || '',
      'STM Imported': r.stm_imported_at || '',
      'STM Error': [r.stm_errorcode, r.stm_verifycode].filter(Boolean).join(' / '),
      'ยอดรับสุทธิ INV': r.inv_amount ?? '',
      'เบิก INV': r.inv_invoice_amount ?? '',
      'ส่วนต่าง REP': r.diff_rep ?? '',
      'ส่วนต่าง STM': r.diff_stm ?? '',
      'ส่วนต่างยอดรับ STM': r.diff_stm_paid ?? '',
      'ส่วนต่าง INV': r.diff_inv ?? '',
      'สถานะ': r.compare_status,
      'ประเด็น': r.issue_status,
      'วันถึง REP': r.days_to_rep ?? '',
      'วันถึง STM': r.days_to_stm ?? '',
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Reconciliation');
    const fileSuffix = isAll || rows.length === total ? 'all' : `page${page}`;
    XLSX.writeFile(wb, `reconciliation_${fileSuffix}_${auditScope.startDate}_${auditScope.endDate}.xlsx`);
  };

  const exportAuditSummary = () => {
    if (!summary) return;
    const wb = XLSX.utils.book_new();
    const entries = [
      ['ช่วงวันที่บริการ', `${auditScope.startDate} ถึง ${auditScope.endDate}`], ['ประมวลผลเมื่อ', auditScope.snapshot],
      ['ขอบเขต', `${auditScope.patientType} / สิทธิ ${auditScope.hosxpRight} / ${auditScope.compareStatus || 'ทุกสถานะ'}`],
      ['Visit ทั้งหมดตามตัวกรอง', summary.total_visits], ['เสร็จสิ้น INV', summary.completed_inv], ['ยอดตรงกัน', summary.matched],
      ['ยอดต่าง', summary.mismatched], ['รอ REP', summary.pending_rep], ['รอ STM/INV', summary.pending_stm],
      ['ไม่มีข้อมูลตอบกลับ', summary.no_data], ['REP มีประเด็น', summary.rep_issue], ['Visit ยอดจ่าย STM รวมเป็น 0', summary.stm_zero],
      ['Visit มี STM แต่ยอดจ่ายไม่ครบ/ไม่ระบุ', summary.stm_unknown || 0],
      ['ลูกหนี้ตามข้อมูล HIS', summary.total_claimable], ['ยอด REP', summary.total_rep], ['ยอด STM จ่ายที่ระบุครบ', summary.total_stm_paid], ['ยอดรับ INV', summary.total_inv],
      ['หมายเหตุ', 'รวมทุก Visit ตามตัวกรอง ไม่ใช่เฉพาะหน้าตาราง; STM และ INV อาจอ้างเงินเดียวกัน ห้ามบวกรวมเป็นรายรับ; ข้อมูลตอบกลับเฉพาะที่นำเข้า'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(entries.map(([หัวข้อ, ค่า]) => ({ หัวข้อ, ค่า }))), 'Audit ผู้บริหาร');
    XLSX.writeFile(wb, `audit_visits_${auditScope.startDate}_${auditScope.endDate}.xlsx`);
  };

  const sortHeader = (label: string, col: keyof ReconciliationRow, right = false) => (
    <th className={right ? 'is-right' : undefined} aria-sort={sortCol === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="rs-sort" onClick={() => handleSort(col)}>{label}{sortCol === col && (sortDir === 'asc' ? ' ↑' : ' ↓')}</button>
    </th>
  );

  const diffCell = (value: number | null) => (
    value == null ? '-' : <span className={Math.abs(toNumber(value)) < 0.01 ? undefined : 'wp-no'}>{formatMoney(value)}</span>
  );

  const count = (value: number | undefined) => (value || 0).toLocaleString('th-TH');

  return (
    <div className="wp ar-page">
      <WorkHead title="กระทบยอด REP / STM / INV" subtitle="เทียบยอดตั้งลูกหนี้ราย Visit กับผลตอบรับ REP, ยอดโอน STM และใบแจ้งหนี้ INV">
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('stmZeroAudit', {})}>ตรวจ STM 0</button>
        <button type="button" className="wp-button" onClick={() => navigateFromDashboard('repSheetZeroAudit', {})}>ตรวจ REP Data Sheet 0</button>
      </WorkHead>

      <section className="wp-panel" aria-label="เงื่อนไขการกระทบยอด">
        <div className="wp-toolbar">
          <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
          <div className="wp-actions">
            <button type="button" className="wp-button is-primary" onClick={() => handleLoad(1)} disabled={loading}>{loading ? 'กำลังโหลด...' : 'โหลดข้อมูล'}</button>
          </div>
        </div>
        <Filters activeCount={(hosxpRight !== 'ALL' ? 1 : 0) + (compareStatus ? 1 : 0)}>
          <Field label="ประเภทผู้ป่วย">
            <select value={patientType} onChange={(e) => setPatientType(e.target.value)}>
              <option value="ALL">ทั้งหมด (OPD / IPD)</option>
              <option value="OPD">ผู้ป่วยนอก (OPD)</option>
              <option value="IPD">ผู้ป่วยใน (IPD)</option>
            </select>
          </Field>
          <Field label="สิทธิใน HOSxP">
            <select value={hosxpRight} onChange={(e) => setHosxpRight(e.target.value)}>
              <option value="ALL">ทุกสิทธิ</option>
              {filterOptions.hosxpRights.map((r) => <option key={r.code} value={r.code}>{r.code}: {r.name}</option>)}
            </select>
          </Field>
          <Field label="สถานะกระทบยอด">
            <select value={compareStatus} onChange={(e) => setCompareStatus(e.target.value)}>
              {COMPARE_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
          <Field label="แสดงต่อหน้า">
            <select value={pageSize} onChange={(e) => handlePageSizeChange(Number(e.target.value))}>
              {PAGE_SIZE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </Field>
        </Filters>
      </section>

      {error && <Notice tone="danger" title={error} />}

      {summary && (
        <>
          <div className="wp-listbar rs-flush">
            <span>
              วันที่บริการ {auditScope.startDate} ถึง {auditScope.endDate} · ประมวลผล {new Date(auditScope.snapshot).toLocaleString('th-TH')} · ตัวเลขสรุปรวมทุก Visit ตามตัวกรอง
            </span>
            <div className="wp-actions">
              <button type="button" className="wp-button is-small" onClick={exportAuditSummary}>Excel สรุปผู้บริหาร (ทุก Visit)</button>
              {rows.length > 0 && <button type="button" className="wp-button is-small" onClick={handleExport}>Excel รายการที่แสดง ({count(rows.length)})</button>}
            </div>
          </div>
          <section className="wp-panel" aria-label="ผลการจับคู่ Visit">
            <div className="rs-tabs-pad wp-tabs">
              <div><span>Visit ทั้งหมด<small>ตรงกันหรือเสร็จสิ้น {summary.total_visits > 0 ? Math.round(((summary.completed_inv + summary.matched) / summary.total_visits) * 100) : 0}%</small></span><strong>{count(summary.total_visits)}</strong></div>
              <div><span>เสร็จสิ้นจาก INV<small>มีเงิน INV เข้าแล้ว</small></span><strong>{count(summary.completed_inv)}</strong></div>
              <div><span>ยอดตรงกัน<small>ลูกหนี้ = REP / STM</small></span><strong>{count(summary.matched)}</strong></div>
              <div className={summary.mismatched > 0 ? 'is-danger' : ''}><span>ยอดต่าง<small>ขาด {count(summary.underpaid)} · เกิน {count(summary.overpaid)}</small></span><strong>{count(summary.mismatched)}</strong></div>
              <div className={summary.pending_rep > 0 ? 'is-warning' : ''}><span>รอ REP<small>ยังไม่พบผลตอบรับ</small></span><strong>{count(summary.pending_rep)}</strong></div>
              <div className={summary.pending_stm > 0 ? 'is-warning' : ''}><span>รอ STM / INV<small>รอรับชำระเงิน</small></span><strong>{count(summary.pending_stm)}</strong></div>
              <div><span>ไม่มีข้อมูล<small>ยังไม่ส่งตรวจ</small></span><strong>{count(summary.no_data)}</strong></div>
              <div className={summary.rep_issue > 0 ? 'is-danger' : ''}><span>REP ติด C / Deny</span><strong>{count(summary.rep_issue)}</strong></div>
              <div className={summary.stm_zero > 0 ? 'is-danger' : ''}><span>STM จ่าย 0 บาท</span><strong>{count(summary.stm_zero)}</strong></div>
              <div className={summary.stm_unknown ? 'is-warning' : ''}><span>STM ไม่ระบุยอดจ่าย<small>ไม่นับเป็น 0 และไม่รวมในยอดจ่าย</small></span><strong>{count(summary.stm_unknown)}</strong></div>
            </div>
          </section>
          <Metrics>
            <Metric label="ยอดตั้งลูกหนี้" value={formatMoney(summary.total_claimable)} unit="บาท" />
            <Metric label="ยอด REP" value={formatMoney(summary.total_rep)} unit="บาท" />
            <Metric label="ยอด STM ที่แจ้งโอน" value={formatMoney(summary.total_stm)} unit="บาท" />
            <Metric label="ยอดชดเชย STM ที่ระบุครบ" value={formatMoney(summary.total_stm_paid)} unit="บาท" note="ต้องเทียบกับหลักฐานโอน" />
            <Metric label="ยอดรับสุทธิ INV" value={formatMoney(summary.total_inv)} unit="บาท" note="อาจเป็นเงินก้อนเดียวกับ STM ห้ามบวกรวม" />
          </Metrics>
        </>
      )}

      {loading && <div className="wp-panel"><div className="wp-empty rs-flat" role="status">กำลังดึงข้อมูลกระทบยอด...</div></div>}

      {rows.length > 0 && (
        <section className="wp-panel" aria-label="รายการกระทบยอด">
          <div className="wp-listbar">
            <span>
              {isAll
                ? <>แสดงทั้งหมด <strong>{total.toLocaleString('th-TH')}</strong> รายการ</>
                : <>แสดง <strong>{((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, total)}</strong> จาก {total.toLocaleString('th-TH')} รายการ</>}
            </span>
            <div className="wp-actions">
              <select aria-label="เรียงรายการในหน้านี้ตาม" value={sortCol} onChange={(e) => setSortCol(e.target.value as keyof ReconciliationRow)}>
                {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>เรียงตาม {o.label}</option>)}
              </select>
              <button type="button" className="wp-button is-small" onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}>{sortDir === 'asc' ? 'น้อยไปมาก' : 'มากไปน้อย'}</button>
            </div>
          </div>
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr>
                  {sortHeader('วันที่ / Visit', 'service_date')}
                  {sortHeader('ผู้ป่วย', 'patient_name')}
                  {sortHeader('สิทธิ', 'pttype_name')}
                  {sortHeader('ตั้งลูกหนี้', 'claimable_amount', true)}
                  {sortHeader('REP', 'rep_amount', true)}
                  {sortHeader('STM', 'stm_amount', true)}
                  {sortHeader('รับ STM', 'stm_paid_amount', true)}
                  {sortHeader('รับสุทธิ INV', 'inv_amount', true)}
                  {sortHeader('ต่าง REP', 'diff_rep', true)}
                  {sortHeader('ต่างรับ STM', 'diff_stm_paid', true)}
                  {sortHeader('สถานะ', 'compare_status')}
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row, idx) => (
                  <tr key={`${row.visit_key}:${idx}`}>
                    <td data-label="Visit" className="is-nowrap">{row.service_date || '-'}<small>{row.patient_type} · {row.vn || row.an || '-'}</small></td>
                    <td data-label="ผู้ป่วย" className="is-name">{row.patient_name}<small>HN {row.hn}</small></td>
                    <td data-label="สิทธิ">{row.pttype_name || row.pttype}</td>
                    <td data-label="ตั้งลูกหนี้" className="is-right">{formatMoney(row.claimable_amount)}</td>
                    <td data-label="REP" className="is-right">
                      {row.has_rep ? formatMoney(row.rep_amount) : '-'}
                      {row.rep_no && <small>{row.rep_no}</small>}
                      {row.rep_senddate && <small>ส่ง {row.rep_senddate}</small>}
                    </td>
                    <td data-label="STM" className="is-right">
                      {row.has_stm ? formatMoney(row.stm_amount) : '-'}
                      {row.stm_statement_no && <small>{row.stm_statement_no}</small>}
                      {row.stm_imported_at && <small>นำเข้า {row.stm_imported_at}</small>}
                    </td>
                    <td data-label="รับ STM" className="is-right"><strong>{row.has_stm ? formatMoney(row.stm_paid_amount) : '-'}</strong></td>
                    <td data-label="รับสุทธิ INV" className="is-right">{row.has_inv ? formatMoney(row.inv_amount) : '-'}</td>
                    <td data-label="ต่าง REP" className="is-right">{diffCell(row.diff_rep)}</td>
                    <td data-label="ต่างรับ STM" className="is-right">{diffCell(row.diff_stm_paid)}</td>
                    <td data-label="สถานะ">
                      <Pill tone={STATUS_TONE[row.compare_status]}>{row.compare_status}</Pill>
                      {row.issue_status && row.issue_status !== 'ปกติ' && <small className="is-danger">{row.issue_status}</small>}
                      <small>ถึง REP {row.days_to_rep ?? '-'} วัน · STM {row.days_to_stm ?? '-'} วัน</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isAll && totalPages > 1 && (
            <div className="wp-pager">
              <button type="button" className="wp-button is-small" onClick={() => handleLoad(1)} disabled={page === 1 || loading}>หน้าแรก</button>
              <button type="button" className="wp-button is-small" onClick={() => handleLoad(page - 1)} disabled={page === 1 || loading}>ก่อนหน้า</button>
              <span>หน้า {page} จาก {totalPages}</span>
              <button type="button" className="wp-button is-small" onClick={() => handleLoad(page + 1)} disabled={page >= totalPages || loading}>ถัดไป</button>
              <button type="button" className="wp-button is-small" onClick={() => handleLoad(totalPages)} disabled={page >= totalPages || loading}>หน้าสุดท้าย</button>
            </div>
          )}
        </section>
      )}

      {!loading && rows.length === 0 && (
        <div className="wp-panel">
          <div className="wp-empty rs-flat">
            {summary
              ? `ไม่พบรายการของวันที่ ${auditScope.startDate} ถึง ${auditScope.endDate} ตามเงื่อนไขที่เลือก ลองปรับช่วงวันที่หรือสถานะ`
              : 'เลือกช่วงวันที่และสิทธิ แล้วกด “โหลดข้อมูล” เพื่อหายอดต่างและรายการที่ยังไม่ได้รับชดเชย'}
          </div>
        </div>
      )}
    </div>
  );
};

export default VisitReconciliationPage;
