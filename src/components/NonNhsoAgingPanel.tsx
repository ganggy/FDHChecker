import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  fetchNonNhsoAgingSummary,
  type NonNhsoAgingSummaryResult,
} from '../services/hosxpService';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const yearAgoIso = () => {
  const d = new Date(Date.now() - 365 * 86400 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatMoney = (val: unknown) => {
  const n = Number(val || 0);
  return Number.isFinite(n)
    ? n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '0.00';
};

interface NonNhsoAgingPanelProps {
  onNavigateToFund: (fundKey: string) => void;
  onError: (msg: string) => void;
}

export const NonNhsoAgingPanel: React.FC<NonNhsoAgingPanelProps> = ({
  onNavigateToFund,
  onError,
}) => {
  const [startDate, setStartDate] = useState<string>(yearAgoIso());
  const [endDate, setEndDate] = useState<string>(todayIso());
  const [asOfDate, setAsOfDate] = useState<string>(todayIso());
  const [viewMode, setViewMode] = useState<'fund' | 'account'>('fund');
  const [data, setData] = useState<NonNhsoAgingSummaryResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const loadSummary = async (sDate: string, eDate: string, aDate: string) => {
    onError('');
    setLoading(true);
    try {
      const res = await fetchNonNhsoAgingSummary({
        startDate: sDate,
        endDate: eDate,
        asOfDate: aDate,
      });
      setData(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ไม่สามารถดึงรายงานอายุหนี้ได้');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary(startDate, endDate, asOfDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = data ? (viewMode === 'fund' ? data.by_fund : data.by_account) : [];
  const settledPercent =
    data && data.totals.total_billed > 0
      ? Number(((data.totals.total_settled / data.totals.total_billed) * 100).toFixed(1))
      : 0;

  const handleExportExcel = () => {
    if (!data) return;
    const exportRows = rows.map((r, idx) => ({
      ลำดับ: idx + 1,
      รหัส: r.key,
      รายการ: r.label,
      รหัสบัญชี: r.debtor_codes.join(', '),
      เคสทั้งหมด: r.total_cases,
      เคสค้างรับ: r.open_cases,
      เคสตัดแล้ว: r.settled_cases,
      ตั้งหนี้รวม: r.total_billed,
      ตัดรับรู้แล้ว: r.total_settled,
      คงเหลือสุทธิ: r.total_remaining,
      'ค้าง 0-30 วัน': r.bucket_0_30,
      'ค้าง 31-60 วัน': r.bucket_31_60,
      'ค้าง 61-90 วัน': r.bucket_61_90,
      'ค้าง 91-180 วัน': r.bucket_91_180,
      'ค้าง >180 วัน': r.bucket_over_180,
    }));
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, viewMode === 'fund' ? 'Aging_By_Fund' : 'Aging_By_Account');
    XLSX.writeFile(wb, `non-nhso-aging-${viewMode}-${data.as_of_date}.xlsx`);
  };

  return (
    <div>
      {/* Filter Card */}
      <div className="settlement-card">
        <h2 className="settlement-card-title">
          <span>📊</span> สรุปยอดคงเหลือลูกหนี้ & อายุหนี้ (Aging Report) กองทุนนอก สปสช.
        </h2>
        <div className="settlement-form-grid">
          <div className="settlement-field">
            <label className="settlement-label">วันที่รับบริการเริ่มต้น</label>
            <input
              type="date"
              className="settlement-input"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div className="settlement-field">
            <label className="settlement-label">วันที่รับบริการสิ้นสุด</label>
            <input
              type="date"
              className="settlement-input"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <div className="settlement-field">
            <label className="settlement-label">ณ วันที่คำนวณอายุหนี้ (As-Of Date)</label>
            <input
              type="date"
              className="settlement-input"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
            />
          </div>
          <div className="settlement-field" style={{ alignSelf: 'flex-end' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => loadSummary(startDate, endDate, asOfDate)}
              disabled={loading}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <span>🔄</span> {loading ? 'กำลังคำนวณ...' : 'โหลดรายงานอายุหนี้'}
            </button>
          </div>
        </div>
      </div>

      {data && (
        <>
          {/* 4 KPI Cards */}
          <div className="settlement-metrics-grid">
            <div className="metric-card accent-blue">
              <div className="metric-label">ยอดตั้งลูกหนี้รวม (HOSxP)</div>
              <div className="metric-value">
                {formatMoney(data.totals.total_billed)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">{data.totals.total_cases.toLocaleString('th-TH')} เคส</div>
            </div>

            <div className="metric-card accent-green">
              <div className="metric-label">ตัดรับรู้ลูกหนี้แล้ว (Active)</div>
              <div className="metric-value">
                {formatMoney(data.totals.total_settled)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">
                คิดเป็น {settledPercent}% ({data.totals.settled_cases.toLocaleString('th-TH')} เคสปิดแล้ว)
              </div>
            </div>

            <div className="metric-card accent-amber">
              <div className="metric-label">คงเหลือค้างรับสุทธิ</div>
              <div className="metric-value">
                {formatMoney(data.totals.total_remaining)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">{data.totals.open_cases.toLocaleString('th-TH')} เคสค้างรับ</div>
            </div>

            <div className="metric-card accent-red">
              <div className="metric-label">ค้างเกิน 180 วัน (เร่งติดตาม)</div>
              <div className="metric-value" style={{ color: data.totals.bucket_over_180 > 0 ? '#dc2626' : '#0f172a' }}>
                {formatMoney(data.totals.bucket_over_180)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">91–180 วัน: {formatMoney(data.totals.bucket_91_180)} บ.</div>
            </div>
          </div>

          {/* View Switch & Table */}
          <div className="settlement-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className={`helper-btn ${viewMode === 'fund' ? 'is-active-filter' : ''}`}
                  onClick={() => setViewMode('fund')}
                >
                  🏦 แยกตามกองทุน (11 กองทุน)
                </button>
                <button
                  type="button"
                  className={`helper-btn ${viewMode === 'account' ? 'is-active-filter' : ''}`}
                  onClick={() => setViewMode('account')}
                >
                  📒 แยกตามรหัสบัญชี สธ. (54 บัญชี)
                </button>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleExportExcel}
                disabled={rows.length === 0}
              >
                <span>📊</span> ส่งออก Excel
              </button>
            </div>

            <div className="settlement-table-wrapper">
              <table className="settlement-table">
                <thead>
                  <tr>
                    <th>{viewMode === 'fund' ? 'กองทุน' : 'รหัสบัญชีลูกหนี้ สธ.'}</th>
                    <th style={{ textAlign: 'right' }}>เคสค้าง/รวม</th>
                    <th style={{ textAlign: 'right' }}>ตั้งหนี้รวม</th>
                    <th style={{ textAlign: 'right' }}>ตัดแล้ว</th>
                    <th style={{ width: '120px' }}>ความคืบหน้า</th>
                    <th style={{ textAlign: 'right' }}>คงเหลือสุทธิ</th>
                    <th style={{ textAlign: 'right' }}>0–30 วัน</th>
                    <th style={{ textAlign: 'right' }}>31–60 วัน</th>
                    <th style={{ textAlign: 'right' }}>61–90 วัน</th>
                    <th style={{ textAlign: 'right' }}>91–180 วัน</th>
                    <th style={{ textAlign: 'right' }}>&gt;180 วัน</th>
                    {viewMode === 'fund' && <th style={{ textAlign: 'center' }}>ดำเนินการ</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={viewMode === 'fund' ? 12 : 11} style={{ textAlign: 'center', color: '#64748b', padding: '1.5rem' }}>
                        ไม่พบข้อมูลลูกหนี้ในระบบช่วงวันที่ที่เลือก
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const pct = r.total_billed > 0 ? Math.min(100, Math.round((r.total_settled / r.total_billed) * 100)) : 0;
                      return (
                        <tr key={r.key}>
                          <td>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>
                              {r.icon ? `${r.icon} ` : ''}
                              {r.label}
                            </div>
                            {viewMode === 'fund' && (
                              <div style={{ fontSize: '0.72rem', fontFamily: 'monospace', color: '#64748b' }}>
                                {r.debtor_codes.join(', ')}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <span style={{ fontWeight: 700, color: r.open_cases > 0 ? '#b45309' : '#15803d' }}>
                              {r.open_cases}
                            </span>
                            <span style={{ color: '#94a3b8' }}> / {r.total_cases}</span>
                          </td>
                          <td style={{ textAlign: 'right' }}>{formatMoney(r.total_billed)}</td>
                          <td style={{ textAlign: 'right', color: '#16a34a', fontWeight: 600 }}>
                            {formatMoney(r.total_settled)}
                          </td>
                          <td>
                            <div className="aging-progress-wrap" title={`ตัดรับรู้แล้ว ${pct}%`}>
                              <div className="aging-progress-bar">
                                <div className="aging-progress-fill" style={{ width: `${pct}%` }} />
                              </div>
                              <span style={{ fontSize: '0.74rem', color: '#475569', minWidth: '34px', textAlign: 'right' }}>
                                {pct}%
                              </span>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: r.total_remaining > 0 ? '#0f172a' : '#94a3b8' }}>
                            {formatMoney(r.total_remaining)}
                          </td>
                          <td style={{ textAlign: 'right' }}>{formatMoney(r.bucket_0_30)}</td>
                          <td style={{ textAlign: 'right' }}>{formatMoney(r.bucket_31_60)}</td>
                          <td style={{ textAlign: 'right' }}>{formatMoney(r.bucket_61_90)}</td>
                          <td style={{ textAlign: 'right', color: r.bucket_91_180 > 0 ? '#b45309' : undefined }}>
                            {formatMoney(r.bucket_91_180)}
                          </td>
                          <td
                            style={{
                              textAlign: 'right',
                              fontWeight: r.bucket_over_180 > 0 ? 700 : 400,
                              color: r.bucket_over_180 > 0 ? '#dc2626' : '#94a3b8',
                              background: r.bucket_over_180 > 0 ? '#fef2f2' : undefined,
                            }}
                          >
                            {formatMoney(r.bucket_over_180)}
                          </td>
                          {viewMode === 'fund' && (
                            <td style={{ textAlign: 'center' }}>
                              <button
                                type="button"
                                className="helper-btn"
                                onClick={() => onNavigateToFund(r.key)}
                              >
                                ไปตัดลูกหนี้ →
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
