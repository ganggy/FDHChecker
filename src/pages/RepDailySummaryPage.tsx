import { bangkokDate, bangkokMonthRange } from '../utils/dateUtils';
import { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  fetchRepDailyVisitDetail,
  fetchRepDailyVisits,
  fetchRepDailySummary,
  type RepDailyRecommendedReport,
  type RepDailySummary,
  type RepDailySummaryRow,
  type RepDailyVisitDetail,
  type RepDailyVisitRow,
} from '../services/hosxpService';
import { Metric, Metrics } from '../components/ArPage';
import { RsDialog, SourceTable } from '../components/RepStmParts';
import { DateRangePicker, Field, Filters, Notice, Pill, WorkHead } from '../components/WorkPage';

const todayIso = () => bangkokDate();

const firstOfMonth = () => {
  return bangkokMonthRange().start;
};

const toNumber = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const formatCount = (value: unknown) => toNumber(value).toLocaleString('th-TH');

const formatMoney = (value: unknown) =>
  toNumber(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatDateTime = (value?: string | null) => {
  if (!value) return '-';
  return String(value).replace('T', ' ').slice(0, 19);
};

const textValue = (value: unknown) => {
  if (value == null || value === '') return '-';
  return String(value);
};

const moneyOrDash = (value: unknown) => (value == null ? '-' : formatMoney(value));

const uucRate = (summary: RepDailySummary | null) => {
  const total = toNumber(summary?.total_visits);
  if (total === 0) return 0;
  return Math.round((toNumber(summary?.uuc1_visits) / total) * 100);
};

export const RepDailySummaryPage = () => {
  const [startDate, setStartDate] = useState(firstOfMonth());
  const [endDate, setEndDate] = useState(todayIso());
  const [patientType, setPatientType] = useState('ALL');
  const [claimStatus, setClaimStatus] = useState('ALL');
  const [rows, setRows] = useState<RepDailySummaryRow[]>([]);
  const [summary, setSummary] = useState<RepDailySummary | null>(null);
  const [reports, setReports] = useState<RepDailyRecommendedReport[]>([]);
  const [selectedDate, setSelectedDate] = useState('');
  const [dailyVisits, setDailyVisits] = useState<RepDailyVisitRow[]>([]);
  const [dailyVisitSummary, setDailyVisitSummary] = useState<Record<string, number> | null>(null);
  const [visitLoading, setVisitLoading] = useState(false);
  const [visitError, setVisitError] = useState('');
  const [detail, setDetail] = useState<RepDailyVisitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchRepDailySummary({
        startDate,
        endDate,
        patientType: patientType === 'ALL' ? undefined : patientType,
        claimStatus: claimStatus === 'ALL' ? undefined : claimStatus,
      });
      setRows(result.data || []);
      setSummary(result.summary || null);
      setReports(result.recommended_reports || []);
      setSelectedDate('');
      setDailyVisits([]);
      setDailyVisitSummary(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDate = async (claimDate: string) => {
    setSelectedDate(claimDate);
    setVisitLoading(true);
    setVisitError('');
    setDailyVisits([]);
    setDailyVisitSummary(null);
    try {
      const result = await fetchRepDailyVisits({
        claimDate,
        patientType: patientType === 'ALL' ? undefined : patientType,
        claimStatus: claimStatus === 'ALL' ? undefined : claimStatus,
      });
      setDailyVisits(result.data || []);
      setDailyVisitSummary(result.summary || null);
    } catch (err) {
      setVisitError(err instanceof Error ? err.message : 'โหลดรายการ visit ไม่สำเร็จ');
    } finally {
      setVisitLoading(false);
    }
  };

  const visitsRef = useRef<HTMLElement>(null);
  // รายการ Visit อยู่ใต้ตารางรายวัน จึงเลื่อนไปให้เห็นเมื่อเลือกวันที่
  useEffect(() => {
    if (selectedDate) visitsRef.current?.scrollIntoView({ block: 'start' });
  }, [selectedDate]);

  const openVisitDetail = async (visit: RepDailyVisitRow) => {
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const result = await fetchRepDailyVisitDetail({
        patientType: visit.patient_type,
        visitCode: visit.visit_code,
      });
      setDetail(result);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'โหลดรายละเอียด visit ไม่สำเร็จ');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExport = () => {
    if (rows.length === 0) return;
    const worksheet = XLSX.utils.json_to_sheet(rows.map((row) => ({
      วันที่: row.claim_date,
      Visit_ทั้งหมด: row.total_visits,
      OPD: row.opd_visits,
      IPD: row.ipd_visits,
      UUC1_พบ_REP: row.uuc1_visits,
      UUC2_ยังไม่พบ_REP: row.uuc2_visits,
      OPD_UUC1: row.opd_uuc1,
      OPD_UUC2: row.opd_uuc2,
      IPD_UUC1: row.ipd_uuc1,
      IPD_UUC2: row.ipd_uuc2,
      REP_Records: row.rep_records,
      REP_ปกติ: row.rep_clean_cases,
      REP_C_Deny: row.rep_error_cases,
      ยอด_REP: row.rep_amount,
      พบ_STM: row.stm_visits,
      รอ_STM: row.pending_stm_visits,
      STM_จ่าย_0: row.stm_zero_cases,
      STM_Records: row.stm_records,
      ยอดตั้ง_STM: row.stm_amount,
      ยอดรับ_STM: row.stm_paid_amount,
      เลข_STM_ล่าสุด: row.latest_stm_statement_no || '',
      นำเข้า_STM_ล่าสุด: row.latest_stm_import_at || '',
      REP_Senddate_ล่าสุด: row.latest_rep_senddate || '',
      นำเข้า_REP_ล่าสุด: row.latest_rep_import_at || '',
    })));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'REP Daily');
    XLSX.writeFile(workbook, `rep_daily_summary_${startDate}_${endDate}.xlsx`);
  };

  const closeVisits = () => {
    setSelectedDate('');
    setDailyVisits([]);
    setDailyVisitSummary(null);
  };

  return (
    <div className="wp ar-page">
      <WorkHead title="สรุป REP / STM รายวัน" subtitle={`REP ล่าสุด ${formatDateTime(summary?.latest_rep_import_at)} · STM ล่าสุด ${formatDateTime(summary?.latest_stm_import_at)}`}>
        <button type="button" className="wp-button" onClick={handleExport} disabled={rows.length === 0}>ส่งออก Excel</button>
      </WorkHead>

      <section className="wp-panel" aria-label="เงื่อนไข">
        <div className="wp-toolbar">
          <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
          <div className="wp-actions">
            <button type="button" className="wp-button is-primary" onClick={() => void loadData()} disabled={loading}>{loading ? 'กำลังโหลด...' : 'โหลดข้อมูล'}</button>
          </div>
        </div>
        <Filters activeCount={claimStatus === 'ALL' ? 0 : 1}>
          <Field label="ประเภทผู้ป่วย">
            <select value={patientType} onChange={(event) => setPatientType(event.target.value)}>
              <option value="ALL">ทั้งหมด</option>
              <option value="OPD">ผู้ป่วยนอก</option>
              <option value="IPD">ผู้ป่วยใน</option>
            </select>
          </Field>
          <Field label="สถานะ REP">
            <select value={claimStatus} onChange={(event) => setClaimStatus(event.target.value)}>
              <option value="ALL">ทั้งหมด</option>
              <option value="UUC1">พบ REP แล้ว (UUC1)</option>
              <option value="UUC2">ยังไม่พบ REP (UUC2)</option>
            </select>
          </Field>
        </Filters>
      </section>

      {error && <Notice tone="danger" title={error} />}

      <Metrics>
        <Metric label="Visit ทั้งหมด" value={formatCount(summary?.total_visits)} note={`OPD ${formatCount(summary?.opd_visits)} · IPD ${formatCount(summary?.ipd_visits)}`} />
        <Metric label="พบ REP (UUC1)" value={formatCount(summary?.uuc1_visits)} note={`${uucRate(summary)}% ของ Visit`} />
        <Metric label="ยังไม่พบ REP (UUC2)" value={formatCount(summary?.uuc2_visits)} note={`OPD ${formatCount(summary?.opd_uuc2)} · IPD ${formatCount(summary?.ipd_uuc2)}`} tone={toNumber(summary?.uuc2_visits) > 0 ? 'warning' : 'neutral'} />
        <Metric label="REP ติด C / Deny" value={formatCount(summary?.rep_error_cases)} note={`ปกติ ${formatCount(summary?.rep_clean_cases)}`} tone={toNumber(summary?.rep_error_cases) > 0 ? 'danger' : 'neutral'} />
        <Metric label="ยอด REP" value={formatMoney(summary?.total_rep_amount)} unit="บาท" note={`${formatCount(summary?.rep_records)} รายการ`} />
        <Metric label="พบ STM" value={formatCount(summary?.stm_visits)} note={`รอ STM ${formatCount(summary?.pending_stm_visits)} Visit`} />
        <Metric label="ยอดรับ STM" value={formatMoney(summary?.stm_paid_amount)} unit="บาท" />
        <Metric label="STM จ่าย 0" value={formatCount(summary?.stm_zero_cases)} tone={toNumber(summary?.stm_zero_cases) > 0 ? 'danger' : 'neutral'} />
      </Metrics>

      <section className="wp-panel" aria-label="สรุปรายวัน">
        <div className="ar-panel-head">
          <div>
            <h2>สรุปรายวัน {rows.length.toLocaleString('th-TH')} วัน</h2>
            <p>ยึดวันที่รับบริการหรือจำหน่ายจาก HOSxP แล้วตรวจว่ามี REP / STM ที่ตรงกับ VN / AN หรือไม่ คลิกวันที่เพื่อดูราย Visit</p>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="wp-empty" role="status">{loading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบข้อมูลตามช่วงวันที่ที่เลือก'}</div>
        ) : (
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr>
                  <th>วันที่</th>
                  <th className="is-right">Visit</th>
                  <th className="is-right">พบ REP</th>
                  <th className="is-right">ยังไม่พบ REP</th>
                  <th className="is-right">รายการ REP</th>
                  <th className="is-right">ยอด REP</th>
                  <th className="is-right">พบ STM</th>
                  <th className="is-right">STM จ่าย 0</th>
                  <th className="is-right">ยอดรับ STM</th>
                  <th>REP ล่าสุด</th>
                  <th>STM ล่าสุด</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.claim_date} className={row.claim_date === selectedDate ? 'is-selected' : ''}>
                    <td data-label="วันที่" className="is-nowrap"><button type="button" className="wp-link" onClick={() => void openDate(row.claim_date)}>{row.claim_date}</button></td>
                    <td data-label="Visit" className="is-right">{formatCount(row.total_visits)}<small>OPD {formatCount(row.opd_visits)} · IPD {formatCount(row.ipd_visits)}</small></td>
                    <td data-label="พบ REP" className="is-right">{formatCount(row.uuc1_visits)}<small>OPD {formatCount(row.opd_uuc1)} · IPD {formatCount(row.ipd_uuc1)}</small></td>
                    <td data-label="ยังไม่พบ REP" className="is-right"><span className={toNumber(row.uuc2_visits) > 0 ? 'wp-no' : undefined}>{formatCount(row.uuc2_visits)}</span><small>OPD {formatCount(row.opd_uuc2)} · IPD {formatCount(row.ipd_uuc2)}</small></td>
                    <td data-label="รายการ REP" className="is-right">{formatCount(row.rep_records)}{toNumber(row.rep_error_cases) > 0 && <small className="is-danger">C / Deny {formatCount(row.rep_error_cases)}</small>}</td>
                    <td data-label="ยอด REP" className="is-right">{formatMoney(row.rep_amount)}</td>
                    <td data-label="พบ STM" className="is-right">{formatCount(row.stm_visits)}<small>รอ {formatCount(row.pending_stm_visits)}</small></td>
                    <td data-label="STM จ่าย 0" className="is-right"><span className={toNumber(row.stm_zero_cases) > 0 ? 'wp-no' : undefined}>{formatCount(row.stm_zero_cases)}</span></td>
                    <td data-label="ยอดรับ STM" className="is-right">{formatMoney(row.stm_paid_amount)}</td>
                    <td data-label="REP ล่าสุด">{formatDateTime(row.latest_rep_senddate)}<small>นำเข้า {formatDateTime(row.latest_rep_import_at)}</small></td>
                    <td data-label="STM ล่าสุด">{row.latest_stm_statement_no || '-'}<small>นำเข้า {formatDateTime(row.latest_stm_import_at)}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedDate && (
        <section ref={visitsRef} className="wp-panel rs-anchor" aria-label={`Visit วันที่ ${selectedDate}`}>
          <div className="ar-panel-head">
            <div>
              <h2>Visit วันที่ {selectedDate}</h2>
              <p>
                {dailyVisitSummary
                  ? `${formatCount(dailyVisitSummary.total)} Visit · พบ REP ${formatCount(dailyVisitSummary.rep)} · พบ STM ${formatCount(dailyVisitSummary.stm)} · รอ STM ${formatCount(dailyVisitSummary.pending_stm)}`
                  : 'คลิก VN / AN เพื่อดูวินิจฉัย หัตถการ แล็บ ค่าใช้จ่าย REP และ STM'}
              </p>
            </div>
            <div className="wp-actions"><button type="button" className="wp-button" onClick={closeVisits}>ปิดรายการ</button></div>
          </div>
          {visitError && <div className="rs-body"><Notice tone="danger" title={visitError} /></div>}
          {dailyVisits.length === 0 ? (
            <div className="wp-empty" role="status">{visitLoading ? 'กำลังโหลดรายการ Visit...' : 'ไม่พบ Visit ในวันที่เลือก'}</div>
          ) : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>VN / AN</th>
                    <th>ผู้ป่วย</th>
                    <th>สิทธิ</th>
                    <th>แผนก / คลินิก</th>
                    <th className="is-right">ยอดตั้ง</th>
                    <th className="is-right">REP</th>
                    <th className="is-right">รับ STM</th>
                    <th>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyVisits.map((visit) => (
                    <tr key={`${visit.patient_type}:${visit.visit_code}`}>
                      <td data-label="VN / AN" className="is-nowrap"><button type="button" className="wp-link" onClick={() => void openVisitDetail(visit)}>{visit.visit_code}</button><small>{visit.patient_type}</small></td>
                      <td data-label="ผู้ป่วย" className="is-name">{visit.patient_name || '-'}<small>HN {visit.hn || '-'} · {visit.age || '-'}</small><small>{visit.cid || '-'}</small></td>
                      <td data-label="สิทธิ">{visit.pttype_name || '-'}<small>{visit.pttype || '-'}</small></td>
                      <td data-label="แผนก / คลินิก">{visit.department || '-'}<small>{visit.clinic || '-'}</small></td>
                      <td data-label="ยอดตั้ง" className="is-right">{formatMoney(visit.claimable_amount)}</td>
                      <td data-label="REP" className="is-right">{moneyOrDash(visit.rep_amount)}</td>
                      <td data-label="รับ STM" className="is-right">{moneyOrDash(visit.stm_paid_amount)}</td>
                      <td data-label="สถานะ">
                        <div className="rs-pills">
                          <Pill tone={visit.has_rep ? 'success' : 'warning'}>{visit.has_rep ? 'พบ REP' : 'ยังไม่พบ REP'}</Pill>
                          <Pill tone={visit.has_stm ? 'success' : 'warning'}>{visit.has_stm ? 'พบ STM' : 'รอ STM'}</Pill>
                          {visit.rep_issue && <Pill tone="danger">C / Deny</Pill>}
                          {visit.stm_zero && <Pill tone="danger">STM 0</Pill>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {reports.length > 0 && (
        <details className="wp-panel wp-details">
          <summary>รายงานที่ใช้ต่อจากหน้านี้ ({reports.length.toLocaleString('th-TH')})</summary>
          <div>
            <dl className="rs-facts">{reports.map((report) => <div key={report.key}><dd>{report.title}</dd><dt>{report.description}</dt></div>)}</dl>
          </div>
        </details>
      )}

      {(detailLoading || detailError || detail) && (
        <RsDialog
          title={detail ? `${detail.patient_type} ${detail.visit_code}` : 'รายละเอียด Visit'}
          subtitle={detail ? textValue(detail.patient?.patient_name) : undefined}
          size="wide"
          closeDisabled={detailLoading}
          onClose={() => {
            setDetail(null);
            setDetailError('');
          }}
        >
          {detailLoading && <div className="wp-empty rs-flat" role="status">กำลังโหลดรายละเอียด...</div>}
          {detailError && <Notice tone="danger" title={detailError} />}
          {detail && !detailLoading && (
            <>
              <dl className="rs-facts">
                <div><dt>HN / เลขบัตรประชาชน</dt><dd>{textValue(detail.patient?.hn)} / {textValue(detail.patient?.cid)}</dd></div>
                <div><dt>สิทธิ</dt><dd>{textValue(detail.patient?.pttype_name)}</dd></div>
                <div><dt>แผนก</dt><dd>{textValue(detail.patient?.department)}</dd></div>
                <div><dt>คลินิก</dt><dd>{textValue(detail.patient?.clinic)}</dd></div>
                <div><dt>อาการสำคัญ (CC)</dt><dd>{textValue(detail.patient?.cc)}</dd></div>
              </dl>
              <div className="rs-split">
                <SourceTable title="REP" rows={detail.rep} columns={[['rep_no', 'REP'], ['tran_id', 'Tran ID'], ['compensated', 'ชดเชย', true], ['errorcode', 'Error'], ['verifycode', 'Verify']]} />
                <SourceTable title="STM / INV" rows={detail.stm} columns={[['data_type', 'ชนิด'], ['statement_no', 'STM'], ['paid_amount', 'ยอดรับ', true], ['errorcode', 'Error'], ['verifycode', 'Verify']]} />
                <SourceTable title="วินิจฉัย (ICD-10)" rows={detail.diagnoses} columns={[['diagtype', 'ชนิด'], ['icd10', 'ICD10'], ['code_name', 'ชื่อโรค']]} />
                <SourceTable title="หัตถการ (ICD-9)" rows={detail.procedures} columns={[['icd9', 'ICD9'], ['code_name', 'ชื่อหัตถการ'], ['source', 'แหล่ง']]} />
              </div>
              <SourceTable title="แล็บ" rows={detail.labs} columns={[['order_date', 'วันที่'], ['lab_items_name', 'รายการ'], ['lab_order_result', 'ผล'], ['lab_items_normal_value', 'ค่าปกติ']]} />
              <SourceTable title="ยา / ค่าใช้จ่าย / ADP" rows={detail.receipts} columns={[['icode', 'รหัส'], ['item_name', 'รายการ'], ['income_name', 'หมวด'], ['qty', 'จำนวน', true], ['unitprice', 'ราคา', true], ['sum_price', 'รวม', true], ['nhso_adp_code', 'ADP'], ['ttmt_code', 'TTMT'], ['tmlt_code', 'TMLT']]} />
            </>
          )}
        </RsDialog>
      )}
    </div>
  );
};

export default RepDailySummaryPage;
