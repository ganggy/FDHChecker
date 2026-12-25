import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { formatLocalDateInput } from '../utils/dateUtils';
import './RightsServiceDashboardPage.css';

type PeriodMode = 'day' | 'month' | 'year';
type PatientType = 'ALL' | 'OPD' | 'IPD';
type ActiveTab = 'pttype' | 'timeline' | 'fund';

interface RightsPttypeRow {
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  fundGroup: string;
  fundGroupLabel: string;
  opdVisits: number;
  opdPatients: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdPatients: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
}

interface RightsFundGroupRow {
  fundGroup: string;
  fundGroupLabel: string;
  pttypeCount: number;
  opdVisits: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
  incomeSharePct: number;
}

interface RightsTimelineRow {
  periodKey: string;
  periodLabel: string;
  opdVisits: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
}

interface RightsDashboardResponse {
  query: {
    startDate: string;
    endDate: string;
    periodMode: PeriodMode;
    patientType: PatientType;
    fundGroup: string;
  };
  summary: {
    totalVisits: number;
    totalIncome: number;
    totalReceiptAmount: number;
    totalClaimableAmount: number;
    claimablePct: number;
    opd: { visits: number; totalIncome: number; receiptAmount: number; claimableAmount: number };
    ipd: {
      visits: number;
      totalIncome: number;
      receiptAmount: number;
      claimableAmount: number;
      totalAdjrw: number;
      cmi: number;
      totalLos: number;
    };
  };
  byFundGroup: RightsFundGroupRow[];
  byPttype: RightsPttypeRow[];
  timeline: RightsTimelineRow[];
}

const fmtInt = (n: number | undefined | null) => Number(n || 0).toLocaleString('th-TH');
const fmtMoney = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtRw = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

const getMonthRange = () => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: formatLocalDateInput(start), end: formatLocalDateInput(now) };
};

export const RightsServiceDashboardPage: React.FC = () => {
  const initial = useMemo(() => getMonthRange(), []);
  const [startDate, setStartDate] = useState<string>(initial.start);
  const [endDate, setEndDate] = useState<string>(initial.end);
  const [periodMode, setPeriodMode] = useState<PeriodMode>('day');
  const [patientType, setPatientType] = useState<PatientType>('ALL');
  const [fundGroup, setFundGroup] = useState<string>('ALL');
  const [activeTab, setActiveTab] = useState<ActiveTab>('pttype');
  const [searchPttype, setSearchPttype] = useState<string>('');
  const [data, setData] = useState<RightsDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (override?: { start?: string; end?: string; mode?: PeriodMode; pt?: PatientType; fg?: string }) => {
      const s = override?.start ?? startDate;
      const e = override?.end ?? endDate;
      const m = override?.mode ?? periodMode;
      const pt = override?.pt ?? patientType;
      const fg = override?.fg ?? fundGroup;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          startDate: s,
          endDate: e,
          periodMode: m,
          patientType: pt,
          fundGroup: fg,
        });
        const res = await fetch(`/api/dashboard/rights-service?${qs.toString()}`);
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || payload?.success === false) {
          throw new Error(payload?.error || 'โหลดข้อมูลแดชบอร์ดสิทธิรับบริการไม่สำเร็จ');
        }
        setData(payload.data as RightsDashboardResponse);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
      } finally {
        setLoading(false);
      }
    },
    [startDate, endDate, periodMode, patientType, fundGroup],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const applyPreset = (preset: 'today' | 'yesterday' | '7d' | 'month' | 'fy' | 'year') => {
    const now = new Date();
    let s = new Date(now);
    let e = new Date(now);
    let nextMode: PeriodMode = 'day';

    if (preset === 'yesterday') {
      s.setDate(s.getDate() - 1);
      e = new Date(s);
    } else if (preset === '7d') {
      s.setDate(s.getDate() - 6);
    } else if (preset === 'month') {
      s = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (preset === 'fy') {
      const fyStartYear = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
      s = new Date(fyStartYear, 9, 1);
      nextMode = 'month';
    } else if (preset === 'year') {
      s = new Date(now.getFullYear(), 0, 1);
      nextMode = 'month';
    }

    const sStr = formatLocalDateInput(s);
    const eStr = formatLocalDateInput(e);
    setStartDate(sStr);
    setEndDate(eStr);
    setPeriodMode(nextMode);
  };

  const filteredPttypes = useMemo(() => {
    const rows = data?.byPttype || [];
    const q = searchPttype.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.pttype} ${r.pttypeName} ${r.hipdataCode} ${r.fundGroupLabel}`.toLowerCase().includes(q),
    );
  }, [data, searchPttype]);

  const maxTimelineIncome = useMemo(() => {
    const vals = (data?.timeline || []).map((t) => t.totalIncome);
    return Math.max(1, ...vals);
  }, [data]);

  const handleExportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();

    const pttypeSheet = XLSX.utils.json_to_sheet(
      filteredPttypes.map((r) => ({
        รหัสสิทธิ: r.pttype,
        ชื่อสิทธิ: r.pttypeName,
        รหัสกลุ่มสิทธิ: r.hipdataCode,
        กองทุน: r.fundGroupLabel,
        'OPD (ครั้ง)': r.opdVisits,
        'OPD ค่ารักษาทั้งหมด': r.opdIncome,
        'OPD ยอดใบเสร็จ': r.opdReceipt,
        'OPD ยอดเบิกได้': r.opdClaimable,
        'IPD (ครั้ง)': r.ipdVisits,
        'IPD ค่ารักษาทั้งหมด': r.ipdIncome,
        'IPD ยอดใบเสร็จ': r.ipdReceipt,
        'IPD ยอดเบิกได้': r.ipdClaimable,
        'IPD AdjRW': r.ipdAdjrw,
        'IPD CMI': r.ipdCmi,
        'IPD วันนอนรวม': r.ipdLos,
        'รวมครั้ง': r.totalVisits,
        'รวมค่ารักษาทั้งหมด': r.totalIncome,
        'รวมยอดใบเสร็จ': r.totalReceipt,
        'รวมยอดเบิกได้': r.totalClaimable,
      })),
    );
    XLSX.utils.book_append_sheet(wb, pttypeSheet, 'แยกตามสิทธิ');

    const timelineSheet = XLSX.utils.json_to_sheet(
      data.timeline.map((t) => ({
        ช่วงเวลา: t.periodLabel,
        'OPD (ครั้ง)': t.opdVisits,
        'OPD ค่ารักษา': t.opdIncome,
        'OPD ยอดใบเสร็จ': t.opdReceipt,
        'OPD ยอดเบิกได้': t.opdClaimable,
        'IPD (ครั้ง)': t.ipdVisits,
        'IPD ค่ารักษา': t.ipdIncome,
        'IPD ยอดใบเสร็จ': t.ipdReceipt,
        'IPD ยอดเบิกได้': t.ipdClaimable,
        'IPD AdjRW': t.ipdAdjrw,
        'IPD CMI': t.ipdCmi,
        'รวมค่ารักษา': t.totalIncome,
        'รวมใบเสร็จ': t.totalReceipt,
        'รวมเบิกได้': t.totalClaimable,
      })),
    );
    XLSX.utils.book_append_sheet(wb, timelineSheet, 'แนวโน้มตามช่วงเวลา');

    XLSX.writeFile(wb, `rights_service_dashboard_${startDate}_${endDate}.xlsx`);
  };

  const summary = data?.summary;

  return (
    <div className="rsdb-page">
      <div className="rsdb-hero">
        <div>
          <h2 className="rsdb-hero-title">
            <span>🏥</span>
            <span>แดชบอร์ดผู้รับบริการแยกตามสิทธิ (OPD / IPD · ใบเสร็จ · เบิกได้ · AdjRW)</span>
          </h2>
          <p className="rsdb-hero-sub">
            สรุปจำนวนผู้รับบริการรายวัน รายเดือน และรายปี แยกผู้ป่วยนอก–ผู้ป่วยใน ค่าใช้จ่ายทั้งหมด ยอดใบเสร็จ ยอดเบิกได้ และผลรวม AdjRW / CMI
          </p>
        </div>
        <div className="rsdb-hero-actions">
          <button type="button" className="rsdb-btn-hero" onClick={handleExportExcel} disabled={!data}>
            📥 ส่งออก Excel
          </button>
          <button type="button" className="rsdb-btn-hero" onClick={() => void loadData()} disabled={loading}>
            {loading ? '⏳ กำลังโหลด...' : '🔄 รีเฟรช'}
          </button>
        </div>
      </div>

      <div className="rsdb-controls">
        <div className="rsdb-controls-row">
          <div className="rsdb-pill-group">
            {([
              ['day', '📅 รายวัน'],
              ['month', '📆 รายเดือน'],
              ['year', '🗓️ รายปี'],
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`rsdb-pill-btn ${periodMode === mode ? 'active' : ''}`}
                onClick={() => setPeriodMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="rsdb-preset-group">
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('today')}>วันนี้</button>
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('yesterday')}>เมื่อวาน</button>
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('7d')}>7 วันล่าสุด</button>
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('month')}>เดือนนี้</button>
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('fy')}>ปีงบประมาณนี้</button>
            <button type="button" className="rsdb-preset-btn" onClick={() => applyPreset('year')}>ปีปฏิทินนี้</button>
          </div>
        </div>

        <div className="rsdb-filter-inputs">
          <input type="date" className="rsdb-input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <span style={{ color: '#64748b', fontWeight: 700 }}>ถึง</span>
          <input type="date" className="rsdb-input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          <select
            className="rsdb-select"
            value={patientType}
            onChange={(e) => setPatientType(e.target.value as PatientType)}
          >
            <option value="ALL">ทั้งหมด (OPD + IPD)</option>
            <option value="OPD">เฉพาะผู้ป่วยนอก (OPD)</option>
            <option value="IPD">เฉพาะผู้ป่วยใน (IPD)</option>
          </select>
          <select className="rsdb-select" value={fundGroup} onChange={(e) => setFundGroup(e.target.value)}>
            <option value="ALL">ทุกกลุ่มกองทุนสิทธิ</option>
            <option value="UCS">บัตรทอง (UCS)</option>
            <option value="OFC">ข้าราชการ (OFC)</option>
            <option value="LGO">อปท. (LGO)</option>
            <option value="SSS">ประกันสังคม (SSS)</option>
            <option value="CASH">ชำระเงินเอง / พรบ.</option>
            <option value="OTHER">สิทธิอื่นๆ</option>
          </select>
          <button type="button" className="rsdb-btn-primary" onClick={() => void loadData()} disabled={loading}>
            🔎 ดึงข้อมูล
          </button>
        </div>
      </div>

      {error && <div className="rsdb-error">⚠️ {error}</div>}

      <div className="rsdb-kpi-grid">
        <div className="rsdb-kpi">
          <div className="rsdb-kpi-label"><span>ผู้รับบริการรวม</span><span>👥</span></div>
          <div className="rsdb-kpi-value">{fmtInt(summary?.totalVisits)} ครั้ง</div>
          <div className="rsdb-kpi-sub">
            OPD {fmtInt(summary?.opd.visits)} • IPD {fmtInt(summary?.ipd.visits)}
          </div>
        </div>
        <div className="rsdb-kpi is-income">
          <div className="rsdb-kpi-label"><span>ค่ารักษาทั้งหมด</span><span>💳</span></div>
          <div className="rsdb-kpi-value">{fmtMoney(summary?.totalIncome)} ฿</div>
          <div className="rsdb-kpi-sub">
            OPD {fmtMoney(summary?.opd.totalIncome)} • IPD {fmtMoney(summary?.ipd.totalIncome)}
          </div>
        </div>
        <div className="rsdb-kpi is-receipt">
          <div className="rsdb-kpi-label"><span>ยอดใบเสร็จ (ชำระเงิน)</span><span>🧾</span></div>
          <div className="rsdb-kpi-value">{fmtMoney(summary?.totalReceiptAmount)} ฿</div>
          <div className="rsdb-kpi-sub">
            OPD {fmtMoney(summary?.opd.receiptAmount)} • IPD {fmtMoney(summary?.ipd.receiptAmount)}
          </div>
        </div>
        <div className="rsdb-kpi is-claimable">
          <div className="rsdb-kpi-label"><span>ยอดที่สามารถเบิกได้</span><span>✅</span></div>
          <div className="rsdb-kpi-value">{fmtMoney(summary?.totalClaimableAmount)} ฿</div>
          <div className="rsdb-kpi-sub">
            คิดเป็น {summary?.claimablePct ?? 0}% ของค่ารักษาทั้งหมด
          </div>
        </div>
        <div className="rsdb-kpi is-ipd">
          <div className="rsdb-kpi-label"><span>ผู้ป่วยในจำหน่าย (IPD)</span><span>🛏️</span></div>
          <div className="rsdb-kpi-value">{fmtInt(summary?.ipd.visits)} ราย</div>
          <div className="rsdb-kpi-sub">วันนอนรวม {fmtInt(summary?.ipd.totalLos)} วัน</div>
        </div>
        <div className="rsdb-kpi is-adjrw">
          <div className="rsdb-kpi-label"><span>ผลรวม AdjRW (IPD)</span><span>⚖️</span></div>
          <div className="rsdb-kpi-value">{fmtRw(summary?.ipd.totalAdjrw)}</div>
          <div className="rsdb-kpi-sub">CMI เฉลี่ย: {fmtRw(summary?.ipd.cmi)}</div>
        </div>
      </div>

      {data && data.byFundGroup.length > 0 && (
        <div className="rsdb-card">
          <div className="rsdb-card-head">
            <h3 className="rsdb-card-title">📊 สัดส่วนค่ารักษาตามกลุ่มกองทุนสิทธิ (เขียว = เบิกได้ / ส้ม = ใบเสร็จ)</h3>
            <span style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 700 }}>
              {data.byFundGroup.length} กลุ่มกองทุน • {data.byPttype.length} รหัสสิทธิย่อย
            </span>
          </div>
          <div className="rsdb-fund-bars">
            {data.byFundGroup.map((fg) => {
              const denom = Math.max(1, fg.totalClaimable + fg.totalReceipt);
              const claimPct = Math.round((fg.totalClaimable / denom) * 100);
              const rcptPct = 100 - claimPct;
              return (
                <div key={fg.fundGroup} className="rsdb-fund-bar-item">
                  <div className="rsdb-fund-bar-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className={`rsdb-badge ${fg.fundGroup.toLowerCase()}`}>{fg.fundGroupLabel}</span>
                      <span style={{ fontSize: '0.77rem', color: '#64748b' }}>
                        {fmtInt(fg.totalVisits)} ครั้ง ({fg.incomeSharePct}%)
                      </span>
                    </div>
                    <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>{fmtMoney(fg.totalIncome)} ฿</strong>
                  </div>
                  <div className="rsdb-bar-track">
                    <div className="rsdb-bar-claim" style={{ width: `${claimPct}%` }} title={`เบิกได้ ${fmtMoney(fg.totalClaimable)}`} />
                    <div className="rsdb-bar-receipt" style={{ width: `${rcptPct}%` }} title={`ใบเสร็จ ${fmtMoney(fg.totalReceipt)}`} />
                  </div>
                  <div className="rsdb-fund-bar-stats">
                    <span>เบิกได้: <strong style={{ color: '#047857' }}>{fmtMoney(fg.totalClaimable)} ฿</strong></span>
                    <span>ใบเสร็จ: <strong style={{ color: '#b45309' }}>{fmtMoney(fg.totalReceipt)} ฿</strong></span>
                    {fg.ipdVisits > 0 && (
                      <span className="rsdb-badge adjrw">
                        IPD {fmtInt(fg.ipdVisits)} • AdjRW {fmtRw(fg.ipdAdjrw)} (CMI {fmtRw(fg.ipdCmi)})
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="rsdb-card">
        <div className="rsdb-card-head">
          <div className="rsdb-tabs">
            <button
              type="button"
              className={`rsdb-tab ${activeTab === 'pttype' ? 'active' : ''}`}
              onClick={() => setActiveTab('pttype')}
            >
              🪪 แยกตามแต่ละสิทธิ ({data?.byPttype.length ?? 0})
            </button>
            <button
              type="button"
              className={`rsdb-tab ${activeTab === 'timeline' ? 'active' : ''}`}
              onClick={() => setActiveTab('timeline')}
            >
              📈 แนวโน้ม{periodMode === 'day' ? 'รายวัน' : periodMode === 'month' ? 'รายเดือน' : 'รายปี'} ({data?.timeline.length ?? 0})
            </button>
            <button
              type="button"
              className={`rsdb-tab ${activeTab === 'fund' ? 'active' : ''}`}
              onClick={() => setActiveTab('fund')}
            >
              🏛️ สรุปกลุ่มกองทุน ({data?.byFundGroup.length ?? 0})
            </button>
          </div>
          {activeTab === 'pttype' && (
            <input
              type="text"
              className="rsdb-input"
              style={{ minWidth: 240 }}
              placeholder="🔍 ค้นหารหัสสิทธิ หรือชื่อสิทธิ..."
              value={searchPttype}
              onChange={(e) => setSearchPttype(e.target.value)}
            />
          )}
        </div>

        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: '#64748b' }}>
            ⏳ กำลังประมวลผลข้อมูลผู้รับบริการ OPD / IPD และ AdjRW จาก HOSxP...
          </div>
        ) : activeTab === 'pttype' ? (
          <div className="rsdb-table-wrap">
            <table className="rsdb-table">
              <thead>
                <tr>
                  <th>รหัสสิทธิ / ชื่อสิทธิ</th>
                  <th>กลุ่มสิทธิ</th>
                  <th className="rsdb-num">OPD (ครั้ง)</th>
                  <th className="rsdb-num">OPD ใบเสร็จ</th>
                  <th className="rsdb-num">OPD เบิกได้</th>
                  <th className="rsdb-num">IPD (ราย)</th>
                  <th className="rsdb-num">IPD ใบเสร็จ</th>
                  <th className="rsdb-num">IPD เบิกได้</th>
                  <th className="rsdb-num">AdjRW (IPD)</th>
                  <th className="rsdb-num">CMI</th>
                  <th className="rsdb-num">รวมค่ารักษา</th>
                </tr>
              </thead>
              <tbody>
                {filteredPttypes.map((r) => (
                  <tr key={r.pttype}>
                    <td>
                      <strong>{r.pttype}</strong> — {r.pttypeName}
                    </td>
                    <td>
                      <span className={`rsdb-badge ${r.fundGroup.toLowerCase()}`}>{r.fundGroupLabel}</span>
                    </td>
                    <td className="rsdb-num">{fmtInt(r.opdVisits)}</td>
                    <td className="rsdb-num" style={{ color: '#b45309' }}>{fmtMoney(r.opdReceipt)}</td>
                    <td className="rsdb-num" style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(r.opdClaimable)}</td>
                    <td className="rsdb-num">{fmtInt(r.ipdVisits)}</td>
                    <td className="rsdb-num" style={{ color: '#b45309' }}>{fmtMoney(r.ipdReceipt)}</td>
                    <td className="rsdb-num" style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(r.ipdClaimable)}</td>
                    <td className="rsdb-num" style={{ color: '#5b21b6', fontWeight: 800 }}>
                      {r.ipdVisits > 0 ? fmtRw(r.ipdAdjrw) : '-'}
                    </td>
                    <td className="rsdb-num" style={{ color: '#475569' }}>
                      {r.ipdVisits > 0 ? fmtRw(r.ipdCmi) : '-'}
                    </td>
                    <td className="rsdb-num" style={{ fontWeight: 800 }}>{fmtMoney(r.totalIncome)}</td>
                  </tr>
                ))}
              </tbody>
              {summary && (
                <tfoot>
                  <tr>
                    <td colSpan={2}>รวมทั้งหมด ({filteredPttypes.length} สิทธิ)</td>
                    <td className="rsdb-num">{fmtInt(summary.opd.visits)}</td>
                    <td className="rsdb-num">{fmtMoney(summary.opd.receiptAmount)}</td>
                    <td className="rsdb-num">{fmtMoney(summary.opd.claimableAmount)}</td>
                    <td className="rsdb-num">{fmtInt(summary.ipd.visits)}</td>
                    <td className="rsdb-num">{fmtMoney(summary.ipd.receiptAmount)}</td>
                    <td className="rsdb-num">{fmtMoney(summary.ipd.claimableAmount)}</td>
                    <td className="rsdb-num">{fmtRw(summary.ipd.totalAdjrw)}</td>
                    <td className="rsdb-num">{fmtRw(summary.ipd.cmi)}</td>
                    <td className="rsdb-num">{fmtMoney(summary.totalIncome)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : activeTab === 'timeline' ? (
          <>
            <div className="rsdb-chart-list">
              {(data?.timeline || []).map((t) => {
                const widthPct = Math.max(2, Math.round((t.totalIncome / maxTimelineIncome) * 100));
                const claimRatio = t.totalIncome > 0 ? Math.min(100, Math.round((t.totalClaimable / t.totalIncome) * 100)) : 0;
                return (
                  <div key={t.periodKey} className="rsdb-chart-row">
                    <strong>{t.periodLabel}</strong>
                    <div className="rsdb-bar-track" style={{ height: 14 }}>
                      <div
                        className="rsdb-bar-claim"
                        style={{ width: `${Math.round((widthPct * claimRatio) / 100)}%` }}
                        title={`เบิกได้ ${fmtMoney(t.totalClaimable)}`}
                      />
                      <div
                        className="rsdb-bar-receipt"
                        style={{ width: `${Math.max(0, widthPct - Math.round((widthPct * claimRatio) / 100))}%` }}
                        title={`ใบเสร็จ/อื่นๆ ${fmtMoney(t.totalReceipt)}`}
                      />
                    </div>
                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong>{fmtMoney(t.totalIncome)} ฿</strong>
                      {t.ipdVisits > 0 && (
                        <span style={{ marginLeft: 6, color: '#5b21b6', fontWeight: 700 }}>
                          RW {fmtRw(t.ipdAdjrw)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="rsdb-table-wrap">
              <table className="rsdb-table">
                <thead>
                  <tr>
                    <th>ช่วงเวลา</th>
                    <th className="rsdb-num">OPD (ครั้ง)</th>
                    <th className="rsdb-num">IPD (ราย)</th>
                    <th className="rsdb-num">ค่ารักษาทั้งหมด</th>
                    <th className="rsdb-num">ยอดใบเสร็จ</th>
                    <th className="rsdb-num">ยอดเบิกได้</th>
                    <th className="rsdb-num">IPD AdjRW</th>
                    <th className="rsdb-num">IPD CMI</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.timeline || []).map((t) => (
                    <tr key={t.periodKey}>
                      <td><strong>{t.periodLabel}</strong></td>
                      <td className="rsdb-num">{fmtInt(t.opdVisits)}</td>
                      <td className="rsdb-num">{fmtInt(t.ipdVisits)}</td>
                      <td className="rsdb-num" style={{ fontWeight: 700 }}>{fmtMoney(t.totalIncome)}</td>
                      <td className="rsdb-num" style={{ color: '#b45309' }}>{fmtMoney(t.totalReceipt)}</td>
                      <td className="rsdb-num" style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(t.totalClaimable)}</td>
                      <td className="rsdb-num" style={{ color: '#5b21b6', fontWeight: 800 }}>
                        {t.ipdVisits > 0 ? fmtRw(t.ipdAdjrw) : '-'}
                      </td>
                      <td className="rsdb-num">{t.ipdVisits > 0 ? fmtRw(t.ipdCmi) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="rsdb-table-wrap">
            <table className="rsdb-table">
              <thead>
                <tr>
                  <th>กลุ่มกองทุนสิทธิ</th>
                  <th className="rsdb-num">จำนวนสิทธิย่อย</th>
                  <th className="rsdb-num">OPD (ครั้ง)</th>
                  <th className="rsdb-num">IPD (ราย)</th>
                  <th className="rsdb-num">ค่ารักษาทั้งหมด</th>
                  <th className="rsdb-num">ยอดใบเสร็จ</th>
                  <th className="rsdb-num">ยอดเบิกได้</th>
                  <th className="rsdb-num">IPD AdjRW</th>
                  <th className="rsdb-num">IPD CMI</th>
                  <th className="rsdb-num">วันนอนรวม</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byFundGroup || []).map((fg) => (
                  <tr key={fg.fundGroup}>
                    <td>
                      <span className={`rsdb-badge ${fg.fundGroup.toLowerCase()}`}>{fg.fundGroupLabel}</span>
                    </td>
                    <td className="rsdb-num">{fmtInt(fg.pttypeCount)}</td>
                    <td className="rsdb-num">{fmtInt(fg.opdVisits)}</td>
                    <td className="rsdb-num">{fmtInt(fg.ipdVisits)}</td>
                    <td className="rsdb-num" style={{ fontWeight: 800 }}>{fmtMoney(fg.totalIncome)}</td>
                    <td className="rsdb-num" style={{ color: '#b45309' }}>{fmtMoney(fg.totalReceipt)}</td>
                    <td className="rsdb-num" style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(fg.totalClaimable)}</td>
                    <td className="rsdb-num" style={{ color: '#5b21b6', fontWeight: 800 }}>
                      {fg.ipdVisits > 0 ? fmtRw(fg.ipdAdjrw) : '-'}
                    </td>
                    <td className="rsdb-num">{fg.ipdVisits > 0 ? fmtRw(fg.ipdCmi) : '-'}</td>
                    <td className="rsdb-num">{fmtInt(fg.ipdLos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
