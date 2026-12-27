import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Metric, Metrics } from '../components/ArPage';
import { CountTabs, Field, Filters, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import '../styles/repstm.css';

type ArchiveFileType = 'REP' | 'STM' | 'INV' | 'OTHER';

interface ArchiveFileEntry {
  relativePath: string;
  filename: string;
  extension: string;
  fileType: ArchiveFileType;
  yearMonth: string;
  monthLabel: string;
  fiscalYear: number | null;
  schemeCode: string;
  schemeLabel: string;
  patientType: 'OPD' | 'IPD' | 'ALL';
  sizeBytes: number;
  modifiedAt: string;
  importStatus: 'imported' | 'not_imported' | 'unknown';
}

interface ArchiveMonthSummary {
  yearMonth: string;
  monthLabel: string;
  fiscalYear: number | null;
  totalCount: number;
  repCount: number;
  stmCount: number;
  invCount: number;
  otherCount: number;
  totalBytes: number;
}

interface ArchiveListResponse {
  archiveRoot: string;
  summary: {
    totalFiles: number;
    totalBytes: number;
    repCount: number;
    stmCount: number;
    invCount: number;
    otherCount: number;
    monthCount: number;
    importedCount: number;
    latestModifiedAt: string | null;
  };
  months: ArchiveMonthSummary[];
  files: ArchiveFileEntry[];
}

const PAGE_SIZE = 100;

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const formatThaiDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
};

export const RepStmDownloadPage: React.FC = () => {
  const [data, setData] = useState<ArchiveListResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [fileType, setFileType] = useState<'ALL' | 'REP' | 'STM' | 'INV'>('ALL');
  const [schemeCode, setSchemeCode] = useState<string>('ALL');
  const [patientType, setPatientType] = useState<string>('ALL');
  const [importStatus, setImportStatus] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);

  const loadArchive = useCallback(async () => {
    setLoading(true);
    setBanner(null);
    try {
      const res = await fetch('/api/repstm/archive/files');
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload?.success === false) {
        throw new Error(payload?.error || 'ไม่สามารถโหลดรายการไฟล์จากเซิร์ฟเวอร์ได้');
      }
      setData(payload.data as ArchiveListResponse);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'โหลดรายการไฟล์ไม่สำเร็จ',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  const filteredFiles = useMemo(() => {
    if (!data?.files) return [];
    const q = search.trim().toLowerCase();
    return data.files.filter((file) => {
      if (selectedMonth !== 'ALL' && file.yearMonth !== selectedMonth) return false;
      if (fileType !== 'ALL' && file.fileType !== fileType) return false;
      if (schemeCode !== 'ALL' && file.schemeCode !== schemeCode) return false;
      if (patientType !== 'ALL' && file.patientType !== patientType) return false;
      if (importStatus !== 'all' && file.importStatus !== importStatus) return false;
      if (q) {
        const hay = `${file.filename} ${file.relativePath} ${file.schemeLabel} ${file.monthLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, selectedMonth, fileType, schemeCode, patientType, importStatus, search]);

  useEffect(() => {
    setPage(1);
  }, [selectedMonth, fileType, schemeCode, patientType, importStatus, search]);

  const totalPages = Math.max(1, Math.ceil(filteredFiles.length / PAGE_SIZE));
  const pagedFiles = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredFiles.slice(start, start + PAGE_SIZE);
  }, [filteredFiles, page]);

  const groupedMonths = useMemo(() => {
    const groups = new Map<string, ArchiveMonthSummary[]>();
    for (const m of data?.months || []) {
      const label = m.fiscalYear ? `ปีงบประมาณ ${m.fiscalYear}` : 'อื่นๆ';
      const arr = groups.get(label) || [];
      arr.push(m);
      groups.set(label, arr);
    }
    return [...groups.entries()];
  }, [data]);

  const activeMonthMeta = useMemo(
    () => (data?.months || []).find((m) => m.yearMonth === selectedMonth) || null,
    [data, selectedMonth],
  );

  const allOnPageSelected = useMemo(
    () => pagedFiles.length > 0 && pagedFiles.every((f) => selectedPaths.has(f.relativePath)),
    [pagedFiles, selectedPaths],
  );

  const toggleSelectOne = (relPath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        pagedFiles.forEach((f) => next.delete(f.relativePath));
      } else {
        pagedFiles.forEach((f) => next.add(f.relativePath));
      }
      return next;
    });
  };

  const handleDownloadSingle = async (file: ArchiveFileEntry) => {
    setDownloadingKey(file.relativePath);
    setBanner(null);
    try {
      const res = await fetch(`/api/repstm/archive/download?path=${encodeURIComponent(file.relativePath)}`);
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload?.error || 'ดาวน์โหลดไฟล์ไม่สำเร็จ');
      }
      const blob = await res.blob();
      triggerBlobDownload(blob, file.filename);
      setBanner({ kind: 'success', text: `ดาวน์โหลดไฟล์ ${file.filename} เรียบร้อยแล้ว` });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ดาวน์โหลดไฟล์ไม่สำเร็จ',
      });
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadZip = async (options: { paths?: string[]; yearMonth?: string; fileType?: string; label: string }) => {
    const key = `zip:${options.label}`;
    setDownloadingKey(key);
    setBanner({ kind: 'info', text: `กำลังบีบอัดไฟล์ ZIP (${options.label}) กรุณารอสักครู่...` });
    try {
      const res = await fetch('/api/repstm/archive/download-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paths: options.paths,
          yearMonth: options.yearMonth,
          fileType: options.fileType,
        }),
      });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload?.error || 'สร้างไฟล์ ZIP ไม่สำเร็จ');
      }
      const disposition = res.headers.get('Content-Disposition') || '';
      const nameMatch = disposition.match(/filename="([^"]+)"/i);
      const zipName = nameMatch?.[1] || `REP_STM_INV_${options.label}.zip`;
      const blob = await res.blob();
      triggerBlobDownload(blob, zipName);
      setBanner({ kind: 'success', text: `ดาวน์โหลด ${zipName} สำเร็จแล้ว` });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ดาวน์โหลดไฟล์ ZIP ไม่สำเร็จ',
      });
    } finally {
      setDownloadingKey(null);
    }
  };

  const summary = data?.summary;
  const activeFilterCount = [schemeCode, patientType].filter((value) => value !== 'ALL').length + (importStatus !== 'all' ? 1 : 0);

  return (
    <div className="wp ar-page">
      <WorkHead title="คลังไฟล์ REP / STM / INV" subtitle={`ไฟล์ต้นฉบับที่เก็บไว้บนเซิร์ฟเวอร์${summary?.latestModifiedAt ? ` อัปเดตล่าสุด ${formatThaiDateTime(summary.latestModifiedAt)}` : ''}`}>
        <button type="button" className="wp-button" onClick={() => void loadArchive()} disabled={loading}>{loading ? 'กำลังโหลด...' : 'รีเฟรชรายการ'}</button>
      </WorkHead>

      {banner && (
        <Notice
          tone={banner.kind === 'error' ? 'danger' : banner.kind}
          title={banner.text}
          actions={<button type="button" className="wp-button is-small" onClick={() => setBanner(null)}>ปิดข้อความ</button>}
        />
      )}

      <Metrics>
        <Metric label="ไฟล์ทั้งหมด" value={(summary?.totalFiles ?? 0).toLocaleString()} unit="ไฟล์" note={`${summary?.monthCount ?? 0} เดือน · ${formatBytes(summary?.totalBytes ?? 0)}`} />
        <Metric
          label="นำเข้าฐานข้อมูลแล้ว"
          value={(summary?.importedCount ?? 0).toLocaleString()}
          unit="ไฟล์"
          note={summary?.totalFiles ? `${Math.round(((summary.importedCount || 0) / summary.totalFiles) * 100)}% ของไฟล์ทั้งหมด` : '-'}
        />
      </Metrics>

      <div className="rs-archive">
        <aside className="wp-panel" aria-label="เลือกเดือน">
          <div className="wp-listbar"><strong>เดือน</strong><span>{(data?.months.length ?? 0).toLocaleString()} เดือน</span></div>
          <div className="rs-months">
            <div>
              <button type="button" aria-pressed={selectedMonth === 'ALL'} onClick={() => setSelectedMonth('ALL')}>
                <span>ทุกเดือน<small>{formatBytes(summary?.totalBytes ?? 0)}</small></span>
                <strong>{(summary?.totalFiles ?? 0).toLocaleString()}</strong>
              </button>
            </div>
            {groupedMonths.map(([fyLabel, monthItems]) => (
              <React.Fragment key={fyLabel}>
                <h2>{fyLabel}</h2>
                {monthItems.map((m) => (
                  <div key={m.yearMonth}>
                    <button type="button" aria-pressed={selectedMonth === m.yearMonth} onClick={() => setSelectedMonth(m.yearMonth)}>
                      <span>
                        {m.monthLabel}
                        <small>
                          {[m.repCount > 0 && `REP ${m.repCount}`, m.stmCount > 0 && `STM ${m.stmCount}`, m.invCount > 0 && `INV ${m.invCount}`, formatBytes(m.totalBytes)].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                      <strong>{m.totalCount.toLocaleString()}</strong>
                    </button>
                    <button
                      type="button"
                      className="wp-button is-small"
                      aria-label={`ดาวน์โหลดไฟล์ของเดือน ${m.monthLabel} เป็น ZIP`}
                      title={m.totalCount > 500 ? 'เกิน 500 ไฟล์ ให้เลือกไฟล์แล้วดาวน์โหลดทีละชุด' : undefined}
                      disabled={Boolean(downloadingKey) || m.totalCount > 500}
                      onClick={() => void handleDownloadZip({
                        yearMonth: m.yearMonth,
                        fileType: fileType === 'ALL' ? undefined : fileType,
                        label: m.yearMonth,
                      })}
                    >
                      ZIP
                    </button>
                  </div>
                ))}
              </React.Fragment>
            ))}
          </div>
        </aside>

        <section className="wp-panel" aria-label="รายการไฟล์">
          <CountTabs
            label="ประเภทไฟล์"
            items={[
              { key: 'ALL', label: 'ทุกประเภท', count: summary?.totalFiles ?? 0 },
              { key: 'REP', label: 'REP', count: summary?.repCount ?? 0, note: 'ผลการประมวลผล e-Claim' },
              { key: 'STM', label: 'STM', count: summary?.stmCount ?? 0, note: 'Statement โอนเงินชดเชย' },
              { key: 'INV', label: 'INV', count: summary?.invCount ?? 0, note: 'ใบแจ้งหนี้ / ใบสำคัญรับเงิน' },
            ]}
            value={fileType}
            onChange={setFileType}
          />
          <div className="rs-filter-gap">
            <Filters activeCount={activeFilterCount}>
              <Field label="ค้นหาชื่อไฟล์">
                <input type="text" placeholder="เช่น OPCS, LGO, STM_รหัส รพ." value={search} onChange={(e) => setSearch(e.target.value)} />
              </Field>
              <Field label="สิทธิกองทุน">
                <select value={schemeCode} onChange={(e) => setSchemeCode(e.target.value)}>
                  <option value="ALL">ทุกสิทธิกองทุน</option>
                  <option value="UCS">บัตรทอง (UCS)</option>
                  <option value="OFC">ข้าราชการ (OFC)</option>
                  <option value="LGO">อปท. (LGO)</option>
                  <option value="BKK">กทม. (BKK)</option>
                  <option value="SSS">ประกันสังคม (SSS)</option>
                  <option value="OTHER">อื่นๆ</option>
                </select>
              </Field>
              <Field label="ประเภทผู้ป่วย">
                <select value={patientType} onChange={(e) => setPatientType(e.target.value)}>
                  <option value="ALL">OPD + IPD</option>
                  <option value="OPD">ผู้ป่วยนอก (OPD)</option>
                  <option value="IPD">ผู้ป่วยใน (IPD)</option>
                </select>
              </Field>
              <Field label="การนำเข้า">
                <select value={importStatus} onChange={(e) => setImportStatus(e.target.value)}>
                  <option value="all">ทุกสถานะนำเข้า</option>
                  <option value="imported">นำเข้าฐานข้อมูลแล้ว</option>
                  <option value="not_imported">ยังไม่ได้นำเข้า</option>
                </select>
              </Field>
            </Filters>
          </div>

          <div className="wp-listbar">
            <span className="wp-facts">
              <span><strong>{filteredFiles.length.toLocaleString()}</strong> ไฟล์ · {activeMonthMeta ? activeMonthMeta.monthLabel : 'ทุกเดือน'}</span>
              <span>{selectedPaths.size > 0 ? `เลือกแล้ว ${selectedPaths.size.toLocaleString()} ไฟล์` : 'ติ๊กเลือกไฟล์เพื่อรวมเป็น ZIP'} (ครั้งละไม่เกิน 500 ไฟล์)</span>
            </span>
            <div className="wp-actions">
              {selectedPaths.size > 0 && (
                <button type="button" className="wp-button is-small" onClick={() => setSelectedPaths(new Set())}>ล้างที่เลือก</button>
              )}
              {selectedMonth !== 'ALL' && filteredFiles.length > 0 && filteredFiles.length <= 500 && (
                <button
                  type="button"
                  className="wp-button is-small"
                  disabled={Boolean(downloadingKey)}
                  onClick={() =>
                    void handleDownloadZip({
                      paths: filteredFiles.map((f) => f.relativePath),
                      yearMonth: selectedMonth,
                      fileType: fileType === 'ALL' ? undefined : fileType,
                      label: `${selectedMonth}_${fileType}`,
                    })
                  }
                >
                  ZIP ตามตัวกรอง ({filteredFiles.length.toLocaleString()})
                </button>
              )}
              {selectedPaths.size > 0 && (
                <button
                  type="button"
                  className="wp-button is-small is-primary"
                  disabled={Boolean(downloadingKey) || selectedPaths.size > 500}
                  onClick={() =>
                    void handleDownloadZip({
                      paths: [...selectedPaths],
                      label: `selected_${selectedPaths.size}`,
                    })
                  }
                >
                  {downloadingKey?.startsWith('zip:selected_') ? 'กำลังสร้าง ZIP...' : `ดาวน์โหลดที่เลือกเป็น ZIP (${selectedPaths.size.toLocaleString()})`}
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="wp-empty" role="status">กำลังอ่านรายการไฟล์จากเซิร์ฟเวอร์...</div>
          ) : pagedFiles.length === 0 ? (
            <div className="wp-empty">ไม่พบไฟล์ตามเงื่อนไข ลองเปลี่ยนเดือน ประเภทไฟล์ หรือล้างคำค้นหา</div>
          ) : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th><input type="checkbox" aria-label="เลือกทุกไฟล์ในหน้านี้" checked={allOnPageSelected} onChange={toggleSelectPage} /></th>
                    <th>ชื่อไฟล์</th>
                    <th>ประเภท</th>
                    <th>เดือน</th>
                    <th className="is-right">ขนาด</th>
                    <th>วันที่บนเซิร์ฟเวอร์</th>
                    <th>การนำเข้า</th>
                    <th aria-label="ดาวน์โหลด" />
                  </tr>
                </thead>
                <tbody>
                  {pagedFiles.map((file) => {
                    const checked = selectedPaths.has(file.relativePath);
                    return (
                      <tr key={file.relativePath} className={checked ? 'is-selected' : ''}>
                        <td data-label="เลือก"><input type="checkbox" aria-label={`เลือก ${file.filename}`} checked={checked} onChange={() => toggleSelectOne(file.relativePath)} /></td>
                        <td data-label="ชื่อไฟล์">
                          <div className="rs-file">{file.filename}</div>
                          <small>{file.schemeLabel}{file.patientType !== 'ALL' && ` · ${file.patientType}`}</small>
                          <small className="rs-path">{file.relativePath}</small>
                        </td>
                        <td data-label="ประเภท"><Pill>{file.fileType === 'OTHER' ? 'อื่นๆ' : file.fileType}</Pill></td>
                        <td data-label="เดือน" className="is-nowrap">{file.monthLabel}</td>
                        <td data-label="ขนาด" className="is-right">{formatBytes(file.sizeBytes)}</td>
                        <td data-label="วันที่" className="is-nowrap">{formatThaiDateTime(file.modifiedAt)}</td>
                        <td data-label="การนำเข้า">
                          {file.importStatus === 'imported'
                            ? <Pill tone="success">นำเข้าแล้ว</Pill>
                            : file.importStatus === 'not_imported' ? <Pill tone="warning">ยังไม่นำเข้า</Pill> : '-'}
                        </td>
                        <td data-label="">
                          <button type="button" className="wp-button is-small" aria-label={`ดาวน์โหลด ${file.filename}`} disabled={downloadingKey === file.relativePath} onClick={() => void handleDownloadSingle(file)}>
                            {downloadingKey === file.relativePath ? 'กำลังโหลด...' : 'ดาวน์โหลด'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={page - 1} pageCount={totalPages} setPage={(next) => setPage(next + 1)} />
        </section>
      </div>
    </div>
  );
};
