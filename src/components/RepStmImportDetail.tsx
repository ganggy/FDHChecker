import React, { useMemo, useState } from 'react';
import { RsDialog } from './RepStmParts';
import { Notice, Pager, Pill } from './WorkPage';

interface ArchiveEntry {
  name: string;
  size: number;
  kind: string;
}

interface RepStmImportDetailProps {
  title: string;
  subtitle?: string;
  importerType?: string;
  importerLabel?: string;
  headers: string[];
  rows: Record<string, unknown>[];
  summaries?: Record<string, unknown>[];
  archiveEntries?: ArchiveEntry[];
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
}

const SUMMARY_LABELS: Record<string, string> = {
  accountId: 'ระบบบัญชี',
  hcode: 'รหัสหน่วยบริการ',
  hospitalName: 'หน่วยบริการ',
  accountingPeriod: 'งวดบัญชี',
  statementNo: 'เลขที่เอกสาร',
  responseNo: 'เลขที่ตอบรับ CHI',
  detailDocument: 'เอกสารรายละเอียด',
  dateStart: 'เริ่มงวด',
  dateEnd: 'สิ้นสุดงวด',
  dateDue: 'กำหนดตอบกลับ',
  dateIssue: 'วันที่ออกเอกสาร',
  fundCode: 'รหัสกองทุน',
  fundName: 'ชื่อกองทุน',
  description: 'ประเภทบริการ',
  rowCount: 'จำนวนรายการ',
  patientCount: 'จำนวนผู้ป่วย',
  acceptedCount: 'ตรวจผ่าน',
  rejectedCount: 'ตรวจไม่ผ่าน',
  csmbsCount: 'กรมบัญชีกลาง',
  sssCount: 'ประกันสังคม',
  submissionPeriods: 'งวดส่งของ รพ.',
  totalAmount: 'ยอดรวม',
};

const formatSummaryValue = (key: string, value: unknown) => {
  if (key === 'totalAmount') return Number(value || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (['rowCount', 'patientCount', 'acceptedCount', 'rejectedCount', 'csmbsCount', 'sssCount'].includes(key)) {
    return Number(value || 0).toLocaleString('th-TH');
  }
  return String(value ?? '-');
};

const buildSearchText = (row: Record<string, unknown>) => Object.values(row)
  .map((value) => String(value ?? ''))
  .join(' ')
  .toLowerCase();

export const RepStmImportDetail: React.FC<RepStmImportDetailProps> = ({
  title,
  subtitle,
  importerType,
  importerLabel,
  headers,
  rows,
  summaries = [],
  archiveEntries = [],
  loading = false,
  error,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => buildSearchText(row).includes(query));
  }, [rows, search]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = filteredRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const visibleHeaders = headers.length > 0 ? headers : Object.keys(rows[0] || {});

  return (
    <RsDialog
      title={title}
      subtitle={subtitle || 'ตรวจข้อมูลต้นทางก่อนนำเข้า และตรวจสอบย้อนหลังได้'}
      size="wide"
      onClose={onClose}
      actions={(
        <>
          {importerType && <Pill tone="info">{importerType}</Pill>}
          {importerLabel && <Pill>{importerLabel}</Pill>}
        </>
      )}
    >
      {loading && <div className="wp-empty" role="status">กำลังอ่านรายละเอียด...</div>}
      {error && <Notice tone="danger" title={error} />}

      {!loading && !error && (
        <>
          {summaries.map((summary, index) => (
            <article className="rs-card" key={`${String(summary.entryName || 'summary')}-${index}`}>
              <div>
                <strong>
                  {summary.documentKind === 'summary'
                    ? 'เอกสารสรุป'
                    : summary.documentKind === 'chi-hd-rep' ? 'REP ไต CHI' : 'เอกสารรายละเอียด'}
                </strong>
                <span>{String(summary.entryName || '')}</span>
              </div>
              <dl className="rs-facts">
                {Object.entries(SUMMARY_LABELS).map(([key, label]) => {
                  const value = summary[key];
                  if (value == null || value === '') return null;
                  return <div key={key}><dt>{label}</dt><dd>{formatSummaryValue(key, value)}</dd></div>;
                })}
              </dl>
            </article>
          ))}

          {archiveEntries.length > 0 && (
            <details className="wp-details wp-panel">
              <summary>ไฟล์ทั้งหมดใน ZIP ({archiveEntries.length.toLocaleString('th-TH')} ไฟล์)</summary>
              <div>
                {archiveEntries.map((entry) => (
                  <p className="rs-note" key={entry.name}>{entry.name} · {entry.kind} · {Number(entry.size || 0).toLocaleString('th-TH')} bytes</p>
                ))}
              </div>
            </details>
          )}

          <section className="wp-panel" aria-label="ข้อมูลรายการ">
            <div className="wp-toolbar">
              <input
                type="text"
                aria-label="ค้นหาในข้อมูลรายการ"
                value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                placeholder="ค้นหา HN, ชื่อ, เลขเอกสาร หรือจำนวนเงิน"
              />
              <span className="rs-note">{filteredRows.length.toLocaleString('th-TH')} จาก {rows.length.toLocaleString('th-TH')} แถว</span>
            </div>
            {visibleRows.length === 0 ? (
              <div className="wp-empty">ไม่พบข้อมูลตามคำค้น</div>
            ) : (
              <div className="wp-table-wrap rs-scroll rs-raw" tabIndex={0} role="region" aria-label="ตารางข้อมูลรายการ">
                <table className="wp-table">
                  <thead><tr>{visibleHeaders.map((header) => <th key={header}>{header}</th>)}</tr></thead>
                  <tbody>
                    {visibleRows.map((row, index) => (
                      <tr key={`${String(row.id || row['ลำดับ'] || index)}-${index}`}>
                        {visibleHeaders.map((header) => <td key={`${header}-${index}`}>{String(row[header] ?? '-')}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={currentPage - 1} pageCount={pageCount} setPage={(next) => setPage(next + 1)} />
          </section>
        </>
      )}
    </RsDialog>
  );
};
