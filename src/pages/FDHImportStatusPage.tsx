import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FdhTransactionLookup } from '../components/FdhTransactionLookup';
import { formatLocalDateDaysAgo, formatLocalDateInput } from '../utils/dateUtils';
import './FDHImportStatusPage.css';

type View = 'range' | 'transaction' | 'history';
type Outcome = 'found' | 'attention' | 'missing' | 'error';
type Filter = 'all' | Outcome;
type Phase = 'idle' | 'listing' | 'running' | 'done' | 'stopped' | 'failed';

interface Candidate {
  vn: string;
  an: string;
  vstdate: string;
  hipdataCode: string;
  pttypeName: string;
  skipReason: 'settled' | 'recent' | null;
}

interface TrackResult {
  vn: string;
  found: boolean;
  ok: boolean;
  message: string;
  rejectReasons?: string[];
  stmPeriod?: string;
  actAmt?: number | null;
}

interface ResultRow extends Omit<TrackResult, 'ok'> {
  visit: Candidate;
  outcome: Outcome;
}

interface ImportLogItem {
  id: number | string;
  transaction_uid: string;
  response_status?: number;
  response_message?: string;
  response_message_th?: string;
  imported_at: string;
  source?: string;
}

const CHUNK_SIZE = 50;
const PAGE_SIZE = 50;
const MAX_FAILED_CHUNKS = 3;

const count = (value: number) => value.toLocaleString('th-TH');
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const thaiDate = (value: string) => {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
};

const duration = (seconds: number) => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} วินาที` : `${Math.ceil(seconds / 60)} นาที`);

const monthRange = (offset: number) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const end = offset === 0 ? now : new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { start: formatLocalDateInput(start), end: formatLocalDateInput(end) };
};

const PRESETS = [
  { label: '7 วันล่าสุด', range: () => ({ start: formatLocalDateDaysAgo(6), end: formatLocalDateInput() }) },
  { label: 'เดือนนี้', range: () => monthRange(0) },
  { label: 'เดือนก่อน', range: () => monthRange(-1) },
];

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: 'ตรวจแล้ว' },
  { value: 'found', label: 'พบใน FDH' },
  { value: 'attention', label: 'ต้องแก้ไข' },
  { value: 'missing', label: 'ไม่พบ' },
  { value: 'error', label: 'ดึงไม่สำเร็จ' },
];

const getOutcome = (result: TrackResult): Outcome => {
  if (!result.ok) return 'error';
  if (!result.found) return 'missing';
  return result.rejectReasons?.length || /ปฏิเสธ|ไม่สมบูรณ์|reject|incomplete/i.test(result.message) ? 'attention' : 'found';
};

/** สีเขียวใช้เฉพาะสถานะที่อนุมัติหรือโอนเงินแล้ว; "ไม่ประสงค์เบิก" และรายการที่ยังรอผลเป็นสีกลาง */
const getPill = (row: ResultRow) => (row.outcome === 'found' && /^(อนุมัติ|โอนเงิน|approved|settled)/i.test(row.message) ? 'success' : row.outcome);

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

const readJson = async (response: Response, fallback: string) => {
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error || fallback);
  return json;
};

export const FDHImportStatusPage: React.FC = () => {
  const [view, setView] = useState<View>('range');
  const [range, setRange] = useState(() => monthRange(0));
  const [scope, setScope] = useState<'uc' | 'all'>('uc');
  const [skipFinished, setSkipFinished] = useState(true);

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [skipped, setSkipped] = useState({ settled: 0, recent: 0 });
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState<ImportLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const running = phase === 'listing' || phase === 'running';

  useEffect(() => () => abortRef.current?.abort(), []);

  const loadLogs = useCallback(async () => {
    try {
      setLogsLoading(true);
      setLogsError(null);
      const json = await readJson(await fetch('/api/fdh/import-status/logs?limit=100'), 'อ่านประวัติไม่สำเร็จ');
      setLogs(json.data || []);
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'อ่านประวัติไม่สำเร็จ');
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const openView = (next: View) => {
    setView(next);
    if (next === 'history') void loadLogs();
  };

  /** ดึงสถานะทีละชุด ชุดที่เรียกไม่สำเร็จจะนับเป็น "ดึงไม่สำเร็จ" แล้วทำชุดถัดไปต่อ */
  const trackVisits = async (visits: Candidate[], signal: AbortSignal, previous: ResultRow[]) => {
    const startedAt = Date.now();
    let collected = previous;
    let failedInARow = 0;
    for (let index = 0; index < visits.length; index += CHUNK_SIZE) {
      const chunk = visits.slice(index, index + CHUNK_SIZE);
      let results: TrackResult[];
      try {
        const json = await readJson(await fetch('/api/fdh/track-vns', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vns: chunk.map((visit) => visit.vn) }),
          signal,
        }), 'เรียกข้อมูลจากเซิร์ฟเวอร์ไม่สำเร็จ');
        results = Array.isArray(json.summary?.results) ? json.summary.results : [];
        failedInARow = 0;
      } catch (err) {
        if (isAbort(err) || signal.aborted) throw err;
        failedInARow += 1;
        if (failedInARow >= MAX_FAILED_CHUNKS || visits.length <= CHUNK_SIZE) throw err;
        const message = err instanceof Error ? err.message : 'เรียกข้อมูลไม่สำเร็จ';
        results = chunk.map((visit) => ({ vn: visit.vn, found: false, ok: false, message }));
      }

      const byVn = new Map(results.map((result) => [result.vn, result]));
      const chunkRows = chunk.map((visit): ResultRow => {
        const result = byVn.get(visit.vn) ?? { vn: visit.vn, found: false, ok: false, message: 'เซิร์ฟเวอร์ไม่ได้ส่งผลกลับมา' };
        return { ...result, visit, outcome: getOutcome(result) };
      });
      collected = [...collected, ...chunkRows];
      setRows(collected);
      const done = Math.min(index + CHUNK_SIZE, visits.length);
      setEtaSeconds(((Date.now() - startedAt) / 1000 / done) * (visits.length - done));
    }
  };

  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setEtaSeconds(null);
    setPage(1);
    try {
      await work(controller.signal);
      setPhase('done');
    } catch (err) {
      if (isAbort(err) || controller.signal.aborted) {
        setPhase('stopped');
      } else {
        setError(err instanceof Error ? err.message : 'ดึงสถานะไม่สำเร็จ');
        setPhase('failed');
      }
    } finally {
      abortRef.current = null;
    }
  };

  const startImport = () => run(async (signal) => {
    setPhase('listing');
    setRows([]);
    setFilter('all');
    setTotal(0);
    setSkipped({ settled: 0, recent: 0 });
    const query = new URLSearchParams({ startDate: range.start, endDate: range.end, scope });
    const json = await readJson(
      await fetch(`/api/fdh/import-status/candidates?${query}`, { signal }),
      'อ่านรายชื่อเคสจาก HOSxP ไม่สำเร็จ',
    );
    const all: Candidate[] = Array.isArray(json.items) ? json.items : [];
    const visits = skipFinished ? all.filter((visit) => !visit.skipReason) : all;
    if (skipFinished) {
      setSkipped({
        settled: all.filter((visit) => visit.skipReason === 'settled').length,
        recent: all.filter((visit) => visit.skipReason === 'recent').length,
      });
    }
    setTotal(visits.length);
    setPhase('running');
    await trackVisits(visits, signal, []);
  });

  const retryFailed = () => run(async (signal) => {
    const failed = rows.filter((row) => row.outcome === 'error');
    const kept = rows.filter((row) => row.outcome !== 'error');
    setTotal(rows.length);
    setFilter('all');
    setRows(kept);
    setPhase('running');
    await trackVisits(failed.map((row) => row.visit), signal, kept);
  });

  const totals = useMemo(() => {
    const result: Record<Filter, number> = { all: rows.length, found: 0, attention: 0, missing: 0, error: 0 };
    rows.forEach((row) => { result[row.outcome] += 1; });
    return result;
  }, [rows]);

  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => (filter === 'all' || row.outcome === filter)
      && (!term || `${row.vn} ${row.visit.an} ${row.message} ${(row.rejectReasons || []).join(' ')}`.toLowerCase().includes(term)));
  }, [rows, filter, search]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visibleRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const invalidRange = !range.start || !range.end || range.start > range.end;
  const percent = total > 0 ? Math.min(100, Math.floor((rows.length / total) * 100)) : 0;
  const skippedTotal = skipped.settled + skipped.recent;
  const skippedText = [
    skipped.settled ? `โอนเงินแล้ว ${count(skipped.settled)}` : '',
    skipped.recent ? `เพิ่งตรวจ ${count(skipped.recent)}` : '',
  ].filter(Boolean).join(' · ');

  const progressTitle = {
    idle: '',
    listing: 'กำลังอ่านรายชื่อเคสจาก HOSxP',
    running: 'กำลังดึงสถานะจาก FDH',
    done: total === 0
      ? (skippedTotal ? 'ไม่มีรายการที่ต้องตรวจเพิ่ม' : 'ไม่มีเคสในช่วงวันที่นี้')
      : totals.error ? 'ดึงครบแล้ว แต่มีบางรายการไม่สำเร็จ' : 'ดึงสถานะครบแล้ว',
    stopped: 'หยุดแล้ว รายการที่ตรวจไปแล้วบันทึกไว้เรียบร้อย',
    failed: 'ดึงสถานะไม่สำเร็จ',
  }[phase];

  return (
    <div className="page-container fdhs">
      <header className="fdhs-head">
        <h1>ดึงสถานะเคลมจาก FDH</h1>
        <p>อัปเดตผลการส่งเบิกล่าสุดจาก FDH ลงใน HOSxP</p>
      </header>

      <section className="fdhs-panel">
        <nav className="fdhs-views" aria-label="วิธีดึงสถานะ">
          <button type="button" aria-pressed={view === 'range'} onClick={() => openView('range')}>ตามช่วงวันที่</button>
          <button type="button" aria-pressed={view === 'transaction'} onClick={() => openView('transaction')}>ด้วย Transaction UID</button>
          <button type="button" aria-pressed={view === 'history'} onClick={() => openView('history')}>ประวัติ</button>
        </nav>

        {view === 'range' && (
          <>
            <div className="fdhs-toolbar">
              <div className="fdhs-presets" role="group" aria-label="ช่วงวันที่สำเร็จรูป">
                {PRESETS.map((preset) => {
                  const value = preset.range();
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={running}
                      aria-pressed={value.start === range.start && value.end === range.end}
                      onClick={() => setRange(value)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="fdhs-dates">
                <input type="date" aria-label="วันที่เริ่มต้น" value={range.start} disabled={running} onChange={(event) => setRange((prev) => ({ ...prev, start: event.target.value }))} />
                <span>ถึง</span>
                <input type="date" aria-label="วันที่สิ้นสุด" value={range.end} disabled={running} onChange={(event) => setRange((prev) => ({ ...prev, end: event.target.value }))} />
              </div>
              <select aria-label="สิทธิ" value={scope} disabled={running} onChange={(event) => setScope(event.target.value as 'uc' | 'all')}>
                <option value="uc">บัตรทอง (UC / WEL)</option>
                <option value="all">ทุกสิทธิ</option>
              </select>
              {running ? (
                <button type="button" className="fdhs-button" onClick={() => abortRef.current?.abort()}>หยุด</button>
              ) : (
                <button type="button" className="fdhs-button is-primary" disabled={invalidRange} onClick={() => void startImport()}>ดึงสถานะ</button>
              )}
            </div>

            <label className="fdhs-option">
              <input type="checkbox" checked={skipFinished} disabled={running} onChange={(event) => setSkipFinished(event.target.checked)} />
              <span>ข้ามรายการที่โอนเงินแล้ว หรือเพิ่งตรวจภายใน 1 ชั่วโมง<small>ถ้าเพิ่งส่งเคลมใหม่และต้องการผลทันที ให้เอาเครื่องหมายออก</small></span>
            </label>

            {invalidRange && <p className="fdhs-message is-error">วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด</p>}

            {phase !== 'idle' && (
              <div className={`fdhs-progress is-${phase}`} role="status">
                <div className="fdhs-progress-text">
                  <strong>{progressTitle}</strong>
                  <span>
                    {total > 0 && `${count(rows.length)} จาก ${count(total)} รายการ`}
                    {phase === 'running' && etaSeconds != null && etaSeconds > 0 && ` · เหลือประมาณ ${duration(etaSeconds)}`}
                  </span>
                </div>
                {total > 0 && (
                  <div className="fdhs-bar" role="progressbar" aria-label="ความคืบหน้า" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${percent}%` }} />
                  </div>
                )}
                {skippedTotal > 0 && <small>ข้าม {count(skippedTotal)} รายการ ({skippedText})</small>}
                {running && <small>เปิดหน้านี้ไว้จนเสร็จ{skipFinished && ' ถ้าหยุดกลางทาง ให้กดดึงใหม่ภายใน 1 ชั่วโมงเพื่อทำต่อจากเดิม'}</small>}
                {error && <small className="is-error">{error}</small>}
              </div>
            )}

            {rows.length > 0 ? (
              <>
                <div className="fdhs-tabs" role="group" aria-label="กรองผลลัพธ์">
                  {FILTERS.map((item) => (
                    <button key={item.value} type="button" className={`is-${item.value}`} aria-pressed={filter === item.value} onClick={() => { setFilter(item.value); setPage(1); }}>
                      <span>{item.label}</span><strong>{count(totals[item.value])}</strong>
                    </button>
                  ))}
                </div>
                <div className="fdhs-listbar">
                  <input type="search" aria-label="ค้นหา" placeholder="ค้นหา VN, AN หรือรหัสปฏิเสธ" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                  {totals.error > 0 && !running && (
                    <button type="button" className="fdhs-button" onClick={() => void retryFailed()}>ลองใหม่ {count(totals.error)} รายการ</button>
                  )}
                </div>
                <div className="fdhs-table-wrap">
                  <table className="fdhs-table">
                    <thead><tr><th>VN</th><th>วันที่รับบริการ</th><th>สิทธิ</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead>
                    <tbody>
                      {pageRows.map((row) => (
                        <tr key={row.vn}>
                          <td data-label="VN"><span className="fdhs-code">{row.vn}</span>{row.visit.an && <small>AN {row.visit.an}</small>}</td>
                          <td data-label="วันที่">{thaiDate(row.visit.vstdate)}</td>
                          <td data-label="สิทธิ" title={row.visit.pttypeName || undefined}>{row.visit.hipdataCode || '-'}</td>
                          <td data-label="สถานะ"><span className={`fdhs-pill is-${getPill(row)}`}>{row.outcome === 'error' ? 'ดึงไม่สำเร็จ' : row.message}</span></td>
                          <td data-label="รายละเอียด">
                            {row.outcome === 'error' ? row.message : (
                              <>
                                {(row.rejectReasons || []).map((reason) => <div key={reason}>{reason}</div>)}
                                {row.actAmt != null && <div>{money(row.actAmt)} บาท</div>}
                                {row.stmPeriod && <small>งวด {row.stmPeriod}</small>}
                                {!row.rejectReasons?.length && row.actAmt == null && !row.stmPeriod && '-'}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {visibleRows.length === 0 && <p className="fdhs-empty">ไม่มีรายการตามตัวกรองนี้</p>}
                {pageCount > 1 && (
                  <div className="fdhs-pager">
                    <button type="button" className="fdhs-button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>ก่อนหน้า</button>
                    <span>หน้า {count(currentPage)} จาก {count(pageCount)}</span>
                    <button type="button" className="fdhs-button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>ถัดไป</button>
                  </div>
                )}
              </>
            ) : phase === 'idle' && (
              <p className="fdhs-empty">เลือกช่วงวันที่ แล้วกด “ดึงสถานะ” ผลจะแสดงที่นี่</p>
            )}
          </>
        )}

        {view === 'transaction' && <FdhTransactionLookup />}

        {view === 'history' && (
          <>
            <div className="fdhs-listbar">
              <span>{logsLoading ? 'กำลังโหลด…' : `ล่าสุด ${count(logs.length)} รายการ`}</span>
              <button type="button" className="fdhs-button" disabled={logsLoading} onClick={() => void loadLogs()}>รีเฟรช</button>
            </div>
            {logsError && <p className="fdhs-message is-error">{logsError}</p>}
            {logs.length > 0 ? (
              <div className="fdhs-table-wrap">
                <table className="fdhs-table">
                  <thead><tr><th>เวลา</th><th>VN / Transaction UID</th><th>สถานะ</th><th>วิธีดึง</th></tr></thead>
                  <tbody>
                    {logs.map((item) => (
                      <tr key={item.id}>
                        <td data-label="เวลา" className="is-nowrap">{item.imported_at || '-'}</td>
                        <td data-label="รายการ"><span className="fdhs-code">{item.transaction_uid}</span></td>
                        <td data-label="สถานะ"><span className={`fdhs-pill is-${item.response_status === 200 ? 'neutral' : item.response_status === 404 ? 'missing' : 'error'}`}>{item.response_message_th || item.response_message || '-'}</span></td>
                        <td data-label="วิธีดึง">{item.source === 'track_trans' ? 'ตาม VN' : 'Transaction UID'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : !logsLoading && !logsError && <p className="fdhs-empty">ยังไม่มีประวัติการดึงสถานะ</p>}
          </>
        )}
      </section>
    </div>
  );
};
