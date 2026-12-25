import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './RepStmDownloadPage.css';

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

  return (
    <div className="rsd-page">
      <div className="rsd-header">
        <div>
          <h2 className="rsd-header-title">
            <span>📂</span>
            <span>คลังดาวน์โหลดไฟล์ REP / STM / INV จากเซิร์ฟเวอร์</span>
          </h2>
          <p className="rsd-header-sub">
            จัดหมวดหมู่ตามปีงบประมาณ เดือน ประเภทไฟล์ และสิทธิการรักษา พร้อมดาวน์โหลดรายไฟล์หรือรวมเป็น ZIP ได้ทันที
          </p>
        </div>
        <div className="rsd-header-actions">
          {summary?.latestModifiedAt && (
            <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>
              อัปเดตล่าสุด: {formatThaiDateTime(summary.latestModifiedAt)}
            </span>
          )}
          <button
            type="button"
            className="rsd-btn-light"
            onClick={() => void loadArchive()}
            disabled={loading}
          >
            {loading ? '⏳ กำลังโหลด...' : '🔄 รีเฟรชรายการ'}
          </button>
        </div>
      </div>

      <div className="rsd-kpi-grid">
        <div className="rsd-kpi-card">
          <div className="rsd-kpi-label">
            <span>ไฟล์ทั้งหมดบนเซิร์ฟเวอร์</span>
            <span>🗂️</span>
          </div>
          <div className="rsd-kpi-value">{(summary?.totalFiles ?? 0).toLocaleString()}</div>
          <div className="rsd-kpi-sub">
            {summary?.monthCount ?? 0} เดือน • {formatBytes(summary?.totalBytes ?? 0)}
          </div>
        </div>
        <div className="rsd-kpi-card is-rep">
          <div className="rsd-kpi-label">
            <span>ไฟล์ REP</span>
            <span>📄</span>
          </div>
          <div className="rsd-kpi-value">{(summary?.repCount ?? 0).toLocaleString()}</div>
          <div className="rsd-kpi-sub">รายงานผลการประมวลผล e-Claim</div>
        </div>
        <div className="rsd-kpi-card is-stm">
          <div className="rsd-kpi-label">
            <span>ไฟล์ STM</span>
            <span>💰</span>
          </div>
          <div className="rsd-kpi-value">{(summary?.stmCount ?? 0).toLocaleString()}</div>
          <div className="rsd-kpi-sub">Statement สรุปโอนเงินชดเชย</div>
        </div>
        <div className="rsd-kpi-card is-inv">
          <div className="rsd-kpi-label">
            <span>ไฟล์ INV</span>
            <span>🧾</span>
          </div>
          <div className="rsd-kpi-value">{(summary?.invCount ?? 0).toLocaleString()}</div>
          <div className="rsd-kpi-sub">ใบแจ้งหนี้ / ใบสำคัญรับเงิน</div>
        </div>
        <div className="rsd-kpi-card is-imported">
          <div className="rsd-kpi-label">
            <span>นำเข้าฐานข้อมูลแล้ว</span>
            <span>✅</span>
          </div>
          <div className="rsd-kpi-value">{(summary?.importedCount ?? 0).toLocaleString()}</div>
          <div className="rsd-kpi-sub">
            {summary?.totalFiles
              ? `${Math.round(((summary.importedCount || 0) / summary.totalFiles) * 100)}% ของไฟล์ทั้งหมด`
              : '-'}
          </div>
        </div>
      </div>

      {banner && (
        <div className={`rsd-status-banner ${banner.kind}`}>
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 800, color: 'inherit' }}
          >
            ✕
          </button>
        </div>
      )}

      <div className="rsd-workspace">
        <aside className="rsd-sidebar">
          <div className="rsd-sidebar-head">
            <span className="rsd-sidebar-title">📅 โฟลเดอร์รายเดือน</span>
            <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 700 }}>
              {data?.months.length ?? 0} เดือน
            </span>
          </div>
          <div className="rsd-sidebar-list">
            <button
              type="button"
              className={`rsd-month-item ${selectedMonth === 'ALL' ? 'active' : ''}`}
              onClick={() => setSelectedMonth('ALL')}
            >
              <div className="rsd-month-main">
                <div className="rsd-month-name">🗂️ ทุกเดือนทั้งหมด</div>
                <div className="rsd-month-meta">
                  <span>{formatBytes(summary?.totalBytes ?? 0)}</span>
                </div>
              </div>
              <span className="rsd-month-count">{(summary?.totalFiles ?? 0).toLocaleString()}</span>
            </button>

            {groupedMonths.map(([fyLabel, monthItems]) => (
              <React.Fragment key={fyLabel}>
                <div className="rsd-fy-divider">{fyLabel}</div>
                {monthItems.map((m) => (
                  <div
                    key={m.yearMonth}
                    role="button"
                    tabIndex={0}
                    className={`rsd-month-item ${selectedMonth === m.yearMonth ? 'active' : ''}`}
                    onClick={() => setSelectedMonth(m.yearMonth)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedMonth(m.yearMonth);
                      }
                    }}
                  >
                    <div className="rsd-month-main">
                      <div className="rsd-month-name">
                        <span>📁</span>
                        <span>{m.monthLabel}</span>
                      </div>
                      <div className="rsd-month-meta">
                        {m.repCount > 0 && <span className="rsd-mini-pill rep">REP {m.repCount}</span>}
                        {m.stmCount > 0 && <span className="rsd-mini-pill stm">STM {m.stmCount}</span>}
                        {m.invCount > 0 && <span className="rsd-mini-pill inv">INV {m.invCount}</span>}
                        <span>{formatBytes(m.totalBytes)}</span>
                      </div>
                    </div>
                    <div className="rsd-month-right">
                      <span className="rsd-month-count">{m.totalCount}</span>
                      <button
                        type="button"
                        className="rsd-month-zip-btn"
                        title={`ดาวน์โหลดไฟล์ทั้งหมดของเดือน ${m.monthLabel} เป็น ZIP`}
                        disabled={Boolean(downloadingKey) || m.totalCount > 500}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadZip({
                            yearMonth: m.yearMonth,
                            fileType: fileType === 'ALL' ? undefined : fileType,
                            label: m.yearMonth,
                          });
                        }}
                      >
                        ZIP
                      </button>
                    </div>
                  </div>
                ))}
              </React.Fragment>
            ))}
          </div>
        </aside>

        <section className="rsd-main">
          <div className="rsd-toolbar">
            <div className="rsd-type-tabs">
              <div className="rsd-tab-group">
                {(['ALL', 'REP', 'STM', 'INV'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`rsd-tab-btn ${fileType === t ? 'active' : ''}`}
                    onClick={() => setFileType(t)}
                  >
                    {t === 'ALL' ? 'ทั้งหมด' : t === 'REP' ? '📄 REP' : t === 'STM' ? '💰 STM' : '🧾 INV'}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 700 }}>
                {activeMonthMeta ? `เดือน ${activeMonthMeta.monthLabel}` : 'ทุกเดือน'} • พบ{' '}
                <span style={{ color: '#1d4ed8' }}>{filteredFiles.length.toLocaleString()}</span> ไฟล์
              </div>
            </div>

            <div className="rsd-filter-row">
              <input
                type="text"
                className="rsd-input"
                placeholder="🔍 ค้นหาชื่อไฟล์ เช่น OPCS, LGO, STM_รหัส รพ. ..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select className="rsd-select" value={schemeCode} onChange={(e) => setSchemeCode(e.target.value)}>
                <option value="ALL">ทุกสิทธิกองทุน</option>
                <option value="UCS">บัตรทอง (UCS)</option>
                <option value="OFC">ข้าราชการ (OFC)</option>
                <option value="LGO">อปท. (LGO)</option>
                <option value="BKK">กทม. (BKK)</option>
                <option value="SSS">ประกันสังคม (SSS)</option>
                <option value="OTHER">อื่นๆ</option>
              </select>
              <select className="rsd-select" value={patientType} onChange={(e) => setPatientType(e.target.value)}>
                <option value="ALL">OPD + IPD</option>
                <option value="OPD">ผู้ป่วยนอก (OPD)</option>
                <option value="IPD">ผู้ป่วยใน (IPD)</option>
              </select>
              <select className="rsd-select" value={importStatus} onChange={(e) => setImportStatus(e.target.value)}>
                <option value="all">ทุกสถานะนำเข้า</option>
                <option value="imported">✅ นำเข้าฐานข้อมูลแล้ว</option>
                <option value="not_imported">⏳ ยังไม่ได้นำเข้า</option>
              </select>
            </div>
          </div>

          <div className="rsd-batch-bar">
            <div>
              {selectedPaths.size > 0 ? (
                <span>
                  เลือกแล้ว <strong>{selectedPaths.size.toLocaleString()}</strong> ไฟล์ (สูงสุด 500 ไฟล์ต่อ ZIP)
                </span>
              ) : (
                <span>ติ๊กเลือกไฟล์เพื่อดาวน์โหลดรวมเป็น ZIP หรือกดดาวน์โหลดทีละไฟล์จากตารางด้านล่าง</span>
              )}
            </div>
            <div className="rsd-batch-actions">
              {selectedPaths.size > 0 && (
                <>
                  <button
                    type="button"
                    className="rsd-btn-secondary"
                    onClick={() => setSelectedPaths(new Set())}
                  >
                    ล้างที่เลือก
                  </button>
                  <button
                    type="button"
                    className="rsd-btn-primary"
                    disabled={Boolean(downloadingKey) || selectedPaths.size > 500}
                    onClick={() =>
                      void handleDownloadZip({
                        paths: [...selectedPaths],
                        label: `selected_${selectedPaths.size}`,
                      })
                    }
                  >
                    {downloadingKey?.startsWith('zip:selected_')
                      ? '⏳ กำลังสร้าง ZIP...'
                      : `📦 ดาวน์โหลดที่เลือกเป็น ZIP (${selectedPaths.size})`}
                  </button>
                </>
              )}
              {selectedMonth !== 'ALL' && filteredFiles.length > 0 && filteredFiles.length <= 500 && (
                <button
                  type="button"
                  className="rsd-btn-secondary"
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
                  📁 ดาวน์โหลดชุดที่กรองเป็น ZIP ({filteredFiles.length})
                </button>
              )}
            </div>
          </div>

          <div className="rsd-table-wrap">
            {loading ? (
              <div className="rsd-empty">⏳ กำลังอ่านรายการไฟล์ REP / STM / INV จากเซิร์ฟเวอร์...</div>
            ) : pagedFiles.length === 0 ? (
              <div className="rsd-empty">
                ไม่พบไฟล์ตามเงื่อนไขที่เลือก ลองเปลี่ยนเดือน ประเภทไฟล์ หรือล้างคำค้นหาครับ
              </div>
            ) : (
              <table className="rsd-table">
                <thead>
                  <tr>
                    <th style={{ width: 38, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        onChange={toggleSelectPage}
                        title="เลือกทั้งหมดในหน้านี้"
                      />
                    </th>
                    <th>ชื่อไฟล์ / รายละเอียด</th>
                    <th style={{ width: 82 }}>ประเภท</th>
                    <th style={{ width: 105 }}>เดือน/ปี</th>
                    <th style={{ width: 95, textAlign: 'right' }}>ขนาด</th>
                    <th style={{ width: 150 }}>วันที่บนเซิร์ฟเวอร์</th>
                    <th style={{ width: 125 }}>สถานะนำเข้า</th>
                    <th style={{ width: 115, textAlign: 'center' }}>ดาวน์โหลด</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedFiles.map((file) => {
                    const checked = selectedPaths.has(file.relativePath);
                    return (
                      <tr key={file.relativePath} className={checked ? 'selected' : ''}>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectOne(file.relativePath)}
                          />
                        </td>
                        <td>
                          <div className="rsd-filename">{file.filename}</div>
                          <div className="rsd-file-meta">
                            <span className="rsd-badge scheme">{file.schemeLabel}</span>
                            {file.patientType !== 'ALL' && (
                              <span className={`rsd-badge ${file.patientType.toLowerCase()}`}>
                                {file.patientType}
                              </span>
                            )}
                            <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                              {file.relativePath}
                            </span>
                          </div>
                        </td>
                        <td>
                          <span className={`rsd-badge ${file.fileType.toLowerCase()}`}>
                            {file.fileType}
                          </span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{file.monthLabel}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {formatBytes(file.sizeBytes)}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.79rem', color: '#475569' }}>
                          {formatThaiDateTime(file.modifiedAt)}
                        </td>
                        <td>
                          {file.importStatus === 'imported' ? (
                            <span className="rsd-badge imported">✅ นำเข้าแล้ว</span>
                          ) : file.importStatus === 'not_imported' ? (
                            <span className="rsd-badge pending">⏳ ยังไม่นำเข้า</span>
                          ) : (
                            <span className="rsd-badge other">-</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            className="rsd-dl-btn"
                            disabled={downloadingKey === file.relativePath}
                            onClick={() => void handleDownloadSingle(file)}
                          >
                            {downloadingKey === file.relativePath ? '⏳...' : '⬇️ โหลด'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {filteredFiles.length > PAGE_SIZE && (
            <div className="rsd-pagination">
              <span>
                แสดง {((page - 1) * PAGE_SIZE + 1).toLocaleString()}–
                {Math.min(page * PAGE_SIZE, filteredFiles.length).toLocaleString()} จาก{' '}
                {filteredFiles.length.toLocaleString()} ไฟล์ (หน้า {page}/{totalPages})
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="rsd-btn-secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  ◀ ก่อนหน้า
                </button>
                <button
                  type="button"
                  className="rsd-btn-secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  ถัดไป ▶
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
