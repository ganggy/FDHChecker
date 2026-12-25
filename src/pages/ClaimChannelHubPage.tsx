import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import './ClaimChannelHubPage.css';

interface GroupItem {
  key: string;
  orderNo: number;
  priority: number;
  title: string;
  subtitle: string;
  priorityLabel: string;
  accentHex: string;
  bgHex: string;
  primaryCount: number;
  sharePct: number;
}

interface ChannelItem {
  id: number;
  key: string;
  groupKey: string;
  title: string;
  icon: string;
  count: number;
  overlapCount: number;
  unconfiguredNote?: string;
}

interface OtherFundItem {
  key: string;
  title: string;
  icon: string;
  subtitle: string;
  count: number;
}

interface OverviewData {
  mode: 'fiscal' | 'range';
  fiscalYear: number;
  range: { startDate: string; endDate: string };
  hospitalName: string;
  hospitalCode: string;
  asOf: string;
  totals: {
    baseVisits: number;
    opdCount: number;
    ipdCount: number;
    inChannelCount: number;
    nonChannelCount: number;
    exactReconciled: boolean;
  };
  revenue: {
    claimedAmount: number;
    claimedCount: number;
    passedAwaitingAmount: number;
    passedAwaitingCount: number;
    stmPaidAmount: number;
    stmPaidCount: number;
    receivedPct: number;
  };
  actions: {
    denyAmount: number;
    denyCount: number;
    bookedNotSentCount: number;
    incompleteCount: number;
  };
  groups: GroupItem[];
  channels: ChannelItem[];
  otherFunds: OtherFundItem[];
}

interface DeltaBadge {
  text: string;
  direction: 'up' | 'down' | 'flat';
  isImprovement: boolean;
}

interface MonthlyRow {
  monthKey: string;
  thaiLabel: string;
  partialSuffix: string | null;
  isPartialMonth: boolean;
  isRecentStmLag: boolean;
  visits: number;
  claimedAmount: number;
  claimedCount: number;
  stmPaidAmount: number;
  stmPaidCount: number;
  receivedPct: number;
  passedAwaitingAmount: number;
  passedAwaitingCount: number;
  sentAwaitingRepAmount: number;
  sentAwaitingRepCount: number;
  denyCAmount: number;
  denyCCount: number;
  bookedNotSentCount: number;
  incompleteCount: number;
  deltas: {
    visits: DeltaBadge | null;
    claimedAmount: DeltaBadge | null;
    stmPaidAmount: DeltaBadge | null;
    receivedPct: DeltaBadge | null;
    passedAwaitingAmount: DeltaBadge | null;
    denyCAmount: DeltaBadge | null;
    bookedNotSentCount: DeltaBadge | null;
  };
}

interface MonthlyData {
  fiscalYear: number;
  preset: string;
  range: { startDate: string; endDate: string };
  months: MonthlyRow[];
  totals: {
    visits: number;
    claimedAmount: number;
    claimedCount: number;
    stmPaidAmount: number;
    stmPaidCount: number;
    receivedPct: number;
    passedAwaitingAmount: number;
    passedAwaitingCount: number;
    sentAwaitingRepAmount: number;
    sentAwaitingRepCount: number;
    denyCAmount: number;
    denyCCount: number;
    bookedNotSentCount: number;
    incompleteCount: number;
  };
}

interface DrilldownRow {
  visitCode: string;
  hn: string;
  patientName: string;
  serviceDate: string;
  patientType: 'OPD' | 'IPD';
  rightName: string;
  pdx: string;
  income: number;
  isPrimaryMatch: boolean;
  hasEpClose: boolean;
  hasFdhSent: boolean;
  isIncomplete: boolean;
}

interface DenyCRow {
  visitCode: string;
  hn: string;
  patientName: string;
  serviceDate: string;
  maininscl: string;
  errorcode: string;
  errorDescription?: string;
  errorGuide?: string;
  claimedAmount: number;
  filename: string;
}

interface DenyCModalData {
  totalCases: number;
  totalAmount: number;
  topCodes: Array<{
    code: string;
    count: number;
    amount: number;
    description?: string;
    guide?: string;
  }>;
  rows: DenyCRow[];
}

const getDefaultThaiFy = () => {
  const now = new Date();
  return now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0);
};

const formatThaiDateRange = (start: string, end: string) => {
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return `${d} ${months[m - 1]} ${y + 543}`;
  };
  return `${fmt(start)} – ${fmt(end)}`;
};

const formatBahtSmart = (amt: number) => {
  if (Math.abs(amt) >= 1_000_000) {
    return `${(amt / 1_000_000).toFixed(2).replace(/\.00$/, '')} ล้าน`;
  }
  return amt.toLocaleString('th-TH');
};

const Sparkline: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const pts = values.length > 0 ? values : [0, 0];
  const max = Math.max(...pts, 1);
  const w = 86;
  const h = 34;
  const coords = pts.map((v, i) => {
    const x = pts.length === 1 ? w : (i / (pts.length - 1)) * w;
    const y = h - 4 - (v / max) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${h} ${coords.join(' ')} ${w},${h}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ flexShrink: 0 }}>
      <polygon points={area} fill={color} fillOpacity={0.14} />
      <polyline points={coords.join(' ')} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
};

export const ClaimChannelHubPage: React.FC = () => {
  const defaultFy = useMemo(() => getDefaultThaiFy(), []);
  const fyChoices = useMemo(() => [defaultFy, defaultFy - 1, defaultFy - 2, defaultFy - 3], [defaultFy]);

  const [activeScreen, setActiveScreen] = useState<'hub' | 'monthly'>('hub');
  const [filterMode, setFilterMode] = useState<'fiscal' | 'range'>('fiscal');
  const [fiscalYear, setFiscalYear] = useState<number>(defaultFy);
  const [startDate, setStartDate] = useState<string>(`${defaultFy - 544}-10-01`);
  const [endDate, setEndDate] = useState<string>(`${defaultFy - 543}-09-30`);
  const [hubViewStyle, setHubViewStyle] = useState<'summary5' | 'all28'>('all28');
  const [showCalcFormula, setShowCalcFormula] = useState(false);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [loadingHub, setLoadingHub] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);

  const [monthlyPreset, setMonthlyPreset] = useState<string>('last3');
  const [monthlyData, setMonthlyData] = useState<MonthlyData | null>(null);
  const [loadingMonthly, setLoadingMonthly] = useState(false);
  const [monthlyError, setMonthlyError] = useState<string | null>(null);
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);

  const [drilldownTarget, setDrilldownTarget] = useState<{
    key: string;
    title: string;
    isOtherFund: boolean;
  } | null>(null);
  const [drilldownRows, setDrilldownRows] = useState<DrilldownRow[]>([]);
  const [drilldownTotal, setDrilldownTotal] = useState(0);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [drilldownSearch, setDrilldownSearch] = useState('');

  const [denyModalOpen, setDenyModalOpen] = useState(false);
  const [denyModalLoading, setDenyModalLoading] = useState(false);
  const [denyModalData, setDenyModalData] = useState<DenyCModalData | null>(null);
  const [denyCodeFilter, setDenyCodeFilter] = useState<string>('ALL');
  const [denySearch, setDenySearch] = useState('');

  const loadOverview = useCallback(async () => {
    setLoadingHub(true);
    setHubError(null);
    try {
      const qs = new URLSearchParams({
        mode: filterMode,
        fiscalYear: String(fiscalYear),
      });
      if (filterMode === 'range') {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      const res = await fetch(`/api/claim-channel-hub/overview?${qs.toString()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'โหลดข้อมูลแผนผังไม่สำเร็จ');
      setOverview(json.data);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoadingHub(false);
    }
  }, [filterMode, fiscalYear, startDate, endDate]);

  const loadMonthly = useCallback(async (fy = fiscalYear, preset = monthlyPreset) => {
    setLoadingMonthly(true);
    setMonthlyError(null);
    try {
      const qs = new URLSearchParams({ fiscalYear: String(fy), preset });
      const res = await fetch(`/api/claim-channel-hub/monthly?${qs.toString()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'โหลดข้อมูลเปรียบเทียบรายเดือนไม่สำเร็จ');
      setMonthlyData(json.data);
    } catch (err) {
      setMonthlyError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoadingMonthly(false);
    }
  }, [fiscalYear, monthlyPreset]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (activeScreen === 'monthly') {
      void loadMonthly(fiscalYear, monthlyPreset);
    }
  }, [activeScreen, fiscalYear, monthlyPreset, loadMonthly]);

  const openDrilldown = async (key: string, title: string, isOtherFund = false) => {
    const rStart = overview?.range.startDate || startDate;
    const rEnd = overview?.range.endDate || endDate;
    setDrilldownTarget({ key, title, isOtherFund });
    setDrilldownRows([]);
    setDrilldownSearch('');
    setDrilldownLoading(true);
    try {
      const qs = new URLSearchParams({
        channelKey: key,
        isOtherFund: isOtherFund ? '1' : '0',
        startDate: rStart,
        endDate: rEnd,
        limit: '500',
      });
      const res = await fetch(`/api/claim-channel-hub/drilldown?${qs.toString()}`);
      const json = await res.json();
      if (json.success && json.data) {
        setDrilldownRows(json.data.rows || []);
        setDrilldownTotal(Number(json.data.totalMatched || 0));
      }
    } finally {
      setDrilldownLoading(false);
    }
  };

  const filteredDrilldown = useMemo(() => {
    const q = drilldownSearch.trim().toLowerCase();
    if (!q) return drilldownRows;
    return drilldownRows.filter((r) =>
      `${r.visitCode} ${r.hn} ${r.patientName} ${r.pdx} ${r.rightName}`.toLowerCase().includes(q)
    );
  }, [drilldownRows, drilldownSearch]);

  const openDenyCModal = async (rangeOverride?: { startDate: string; endDate: string }) => {
    const rStart = rangeOverride?.startDate || overview?.range.startDate || startDate;
    const rEnd = rangeOverride?.endDate || overview?.range.endDate || endDate;
    setDenyModalOpen(true);
    setDenyModalLoading(true);
    setDenyCodeFilter('ALL');
    setDenySearch('');
    try {
      const qs = new URLSearchParams({ startDate: rStart, endDate: rEnd, limit: '1000' });
      const res = await fetch(`/api/claim-channel-hub/deny-c?${qs.toString()}`);
      const json = await res.json();
      if (json.success && json.data) {
        setDenyModalData(json.data);
      } else {
        setDenyModalData({ totalCases: 0, totalAmount: 0, topCodes: [], rows: [] });
      }
    } finally {
      setDenyModalLoading(false);
    }
  };

  const filteredDenyRows = useMemo(() => {
    const list = denyModalData?.rows || [];
    const byCode = denyCodeFilter === 'ALL'
      ? list
      : list.filter((r) => r.errorcode === denyCodeFilter);
    const q = denySearch.trim().toLowerCase();
    if (!q) return byCode;
    return byCode.filter((r) =>
      `${r.visitCode} ${r.hn} ${r.patientName} ${r.errorcode} ${r.errorDescription || ''} ${r.maininscl} ${r.filename}`.toLowerCase().includes(q)
    );
  }, [denyModalData, denyCodeFilter, denySearch]);

  const selectedDenyCodeInfo = useMemo(() => {
    if (denyCodeFilter === 'ALL' || !denyModalData) return null;
    const chip = denyModalData.topCodes.find((tc) => tc.code === denyCodeFilter);
    const sampleRow = denyModalData.rows.find((r) => r.errorcode === denyCodeFilter && r.errorDescription);
    const description = chip?.description || sampleRow?.errorDescription || '';
    const guide = chip?.guide || sampleRow?.errorGuide || '';
    if (!description && !guide) return null;
    return { code: denyCodeFilter, description, guide };
  }, [denyCodeFilter, denyModalData]);

  const exportDenyExcel = () => {
    if (filteredDenyRows.length === 0) return;
    const ws = XLSX.utils.json_to_sheet(
      filteredDenyRows.map((r) => ({
        VN_AN: r.visitCode,
        HN: r.hn,
        'ชื่อ-สกุล': r.patientName,
        วันที่: r.serviceDate,
        สิทธิ: r.maininscl,
        รหัสError: r.errorcode,
        คำอธิบาย: r.errorDescription || '-',
        แนวทางแก้ไข: r.errorGuide || '-',
        ยอดเรียกเก็บ: r.claimedAmount,
        ไฟล์REP: r.filename,
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DenyC');
    XLSX.writeFile(wb, `true_deny_c_${fiscalYear}.xlsx`);
  };

  const exportDrilldownExcel = () => {
    if (filteredDrilldown.length === 0 || !drilldownTarget) return;
    const ws = XLSX.utils.json_to_sheet(
      filteredDrilldown.map((r) => ({
        VN_AN: r.visitCode,
        ประเภท: r.patientType,
        HN: r.hn,
        'ชื่อ-สกุล': r.patientName,
        วันที่รับบริการ: r.serviceDate,
        สิทธิ: r.rightName,
        PDX: r.pdx,
        ค่าใช้จ่าย: r.income,
        ตรงกลุ่มหลัก: r.isPrimaryMatch ? 'ใช่' : 'ซ้ำช่องอื่น',
        ส่งFDHแล้ว: r.hasFdhSent ? 'ส่งแล้ว' : 'ยังไม่ส่ง',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Drilldown');
    XLSX.writeFile(wb, `channel_${drilldownTarget.key}.xlsx`);
  };

  const groupMap = useMemo(() => {
    const map = new Map<string, GroupItem>();
    overview?.groups.forEach((g) => map.set(g.key, g));
    return map;
  }, [overview]);

  const channelsByGroup = useMemo(() => {
    const map = new Map<string, ChannelItem[]>();
    overview?.channels.forEach((c) => {
      const list = map.get(c.groupKey) || [];
      list.push(c);
      map.set(c.groupKey, list);
    });
    return map;
  }, [overview]);

  const renderGroupPanel = (groupKey: string, cols = 2) => {
    const group = groupMap.get(groupKey);
    const items = channelsByGroup.get(groupKey) || [];
    if (!group) return null;
    const totalBase = overview?.totals.baseVisits || 1;
    return (
      <div className="cch-group-card" key={groupKey}>
        <div
          className="cch-group-header"
          style={{ background: group.bgHex }}
          onClick={() => items[0] && void openDrilldown(items[0].key, `${group.title} (${items[0].title})`, false)}
        >
          <div className="cch-group-title" style={{ color: group.accentHex }}>
            <span className="cch-group-num" style={{ background: group.accentHex }}>{group.orderNo}</span>
            <span>{group.title}</span>
            <span className="cch-group-sub">{group.subtitle} · {group.priorityLabel}</span>
          </div>
          <div className="cch-group-count">
            {group.primaryCount.toLocaleString()} ครั้ง
            <small>{((group.primaryCount / totalBase) * 100).toFixed(1)}%</small>
          </div>
        </div>
        <div className={`cch-channel-grid ${cols === 3 ? 'cols-3' : ''}`}>
          {items.map((ch) => (
            <button
              type="button"
              key={ch.key}
              className={`cch-channel-card ${ch.count === 0 ? 'is-zero' : ''}`}
              onClick={() => void openDrilldown(ch.key, `${ch.id}. ${ch.title}`, false)}
            >
              <span className="cch-ch-no" style={{ background: group.accentHex }}>{ch.id}</span>
              <span className="cch-ch-icon">{ch.icon}</span>
              <div className="cch-ch-body">
                <div className="cch-ch-title" title={ch.title}>{ch.title}</div>
                <div className="cch-ch-metric">
                  <span className={`cch-ch-count ${ch.count > 0 ? 'is-highlight' : ''}`}>
                    {ch.count.toLocaleString()}
                  </span>
                  <span className="cch-ch-note">
                    {ch.overlapCount > 0
                      ? `ซ้ำช่องอื่น ${ch.overlapCount.toLocaleString()}`
                      : ch.count > 0
                        ? 'ครั้ง'
                        : ch.unconfiguredNote || 'ไม่พบข้อมูล'}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  };

  // Monthly Combo Chart SVG computation
  const comboChart = useMemo(() => {
    const months = monthlyData?.months || [];
    const maxAmt = Math.max(
      ...months.map((m) => Math.max(m.claimedAmount, m.stmPaidAmount)),
      1_000_000
    );
    const niceMax = Math.ceil(maxAmt / 1_000_000) * 1_000_000;
    const svgW = 860;
    const svgH = 290;
    const padL = 56;
    const padR = 52;
    const padT = 26;
    const padB = 42;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const slotW = months.length > 0 ? plotW / months.length : plotW;
    return { months, niceMax, svgW, svgH, padL, padR, padT, padB, plotW, plotH, slotW };
  }, [monthlyData]);

  const totalVisitsBase = overview?.totals.baseVisits || 0;
  const inChPct = totalVisitsBase > 0 ? (((overview?.totals.inChannelCount || 0) / totalVisitsBase) * 100).toFixed(1) : '0.0';
  const nonChPct = totalVisitsBase > 0 ? (((overview?.totals.nonChannelCount || 0) / totalVisitsBase) * 100).toFixed(1) : '0.0';

  return (
    <div className="cch-page">
      {/* Top Bar */}
      <div className="cch-topbar">
        <div className="cch-brand">
          <div className="cch-brand-logo">🗺️</div>
          <div>
            <h1>
              Hospital Revenue Care · แผนผัง 28 ช่องทางเคลม
              <span className="cch-tag">5 กลุ่ม · 28 ช่องทาง</span>
            </h1>
            <p>
              {overview?.hospitalName || 'ระบบฐานข้อมูลโรงพยาบาล'} · ปีงบประมาณ {fiscalYear} · เชื่อมต่อ HOSxP + REP/STM
            </p>
          </div>
        </div>

        <div className="cch-controls">
          <div className="cch-seg">
            <button
              type="button"
              className={filterMode === 'fiscal' ? 'is-active' : ''}
              onClick={() => setFilterMode('fiscal')}
            >
              ปีงบประมาณ
            </button>
            <button
              type="button"
              className={filterMode === 'range' ? 'is-active' : ''}
              onClick={() => setFilterMode('range')}
            >
              ช่วงวันที่
            </button>
          </div>

          {filterMode === 'fiscal' ? (
            <select
              className="cch-select"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
            >
              {fyChoices.map((fy) => (
                <option key={fy} value={fy}>
                  ปีงบ {fy} (1 ต.ค. {fy - 1} - 30 ก.ย. {fy})
                </option>
              ))}
            </select>
          ) : (
            <>
              <input
                type="date"
                className="cch-date-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
              <span>–</span>
              <input
                type="date"
                className="cch-date-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </>
          )}

          <button
            type="button"
            className="cch-btn-primary"
            disabled={loadingHub}
            onClick={() => void loadOverview()}
          >
            {loadingHub ? '⏳ กำลังดึงข้อมูล...' : 'แสดงผล'}
          </button>

          <button
            type="button"
            className="cch-btn-monthly"
            onClick={() => setActiveScreen((s) => (s === 'hub' ? 'monthly' : 'hub'))}
          >
            {activeScreen === 'hub' ? '📊 เปรียบเทียบรายเดือน' : '🗺️ กลับแผนผัง 28 ช่องทาง'}
          </button>
        </div>
      </div>

      {activeScreen === 'hub' ? (
        <>
          <div className="cch-subbanner">
            <div>
              ช่วงวันที่ที่เลือก: <strong>{overview ? formatThaiDateRange(overview.range.startDate, overview.range.endDate) : '-'}</strong>
              {overview?.asOf && (
                <span> · อัปเดตจาก HOSxP ณ {new Date(overview.asOf).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.</span>
              )}
            </div>
            <div>กดการ์ดแต่ละช่องทางเพื่อดูรายชื่อ Visit และส่งออก Excel</div>
          </div>

          {hubError && (
            <div style={{ marginTop: 10, padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, color: '#b91c1c', fontSize: 13 }}>
              ❌ {hubError}
            </div>
          )}

          {/* Top Revenue & Action Strips */}
          <div className="cch-top-strips">
            <div className="cch-strip-card">
              <div className="cch-strip-head">
                <div>รายได้</div>
                <span>{overview ? formatThaiDateRange(overview.range.startDate, overview.range.endDate) : ''}</span>
              </div>
              <div className="cch-strip-grid-4">
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">ยอดส่งเบิก</div>
                  <div className="cch-mini-kpi__value is-blue">
                    {formatBahtSmart(overview?.revenue.claimedAmount || 0)}
                  </div>
                  <div className="cch-mini-kpi__sub">
                    {(overview?.revenue.claimedCount || 0).toLocaleString()} ราย
                  </div>
                </div>
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">ผ่านแล้ว รอเงิน</div>
                  <div className="cch-mini-kpi__value">
                    {formatBahtSmart(overview?.revenue.passedAwaitingAmount || 0)}
                  </div>
                  <div className="cch-mini-kpi__sub">
                    {(overview?.revenue.passedAwaitingCount || 0).toLocaleString()} ราย
                  </div>
                </div>
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">ได้รับเงินแล้ว (STM)</div>
                  <div className="cch-mini-kpi__value is-green">
                    {(overview?.revenue.stmPaidAmount || 0).toLocaleString()}
                  </div>
                  <div className="cch-mini-kpi__sub">
                    {(overview?.revenue.stmPaidCount || 0).toLocaleString()} ราย
                  </div>
                </div>
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">ได้รับ ÷ ส่งเบิก</div>
                  <div className="cch-mini-kpi__value is-blue">
                    {(overview?.revenue.receivedPct || 0).toFixed(1)}%
                  </div>
                  <div className="cch-mini-kpi__sub">อัตราได้รับจริง</div>
                </div>
              </div>
            </div>

            <div className="cch-strip-card">
              <div className="cch-strip-head">
                <div>ต้องดำเนินการ</div>
                <span>ติดตามแก้ติด C / ค้างส่ง / ข้อมูลไม่สมบูรณ์</span>
              </div>
              <div className="cch-strip-grid-3">
                <div
                  className="cch-mini-kpi"
                  role="button"
                  tabIndex={0}
                  onClick={() => void openDenyCModal()}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void openDenyCModal(); }}
                  style={{ cursor: 'pointer', borderColor: '#fecaca', background: '#fffbfb' }}
                  title="คลิกดูรายชื่อเคสติด C จริงทั้งหมด"
                >
                  <div className="cch-mini-kpi__label">🔴 ติด C (ไม่ผ่าน)</div>
                  <div className="cch-mini-kpi__value is-red">
                    {(overview?.actions.denyAmount || 0).toLocaleString()}
                  </div>
                  <div className="cch-mini-kpi__sub">
                    {(overview?.actions.denyCount || 0).toLocaleString()} ราย · คลิกดูรายชื่อ
                  </div>
                </div>
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">🟠 จองเคลมแล้ว ยังไม่ส่ง</div>
                  <div className="cch-mini-kpi__value is-amber">
                    {(overview?.actions.bookedNotSentCount || 0).toLocaleString()}
                  </div>
                  <div className="cch-mini-kpi__sub">ราย (EP / จองสิทธิ์)</div>
                </div>
                <div className="cch-mini-kpi">
                  <div className="cch-mini-kpi__label">⚠️ ข้อมูลไม่สมบูรณ์</div>
                  <div className="cch-mini-kpi__value">
                    {(overview?.actions.incompleteCount || 0).toLocaleString()}
                  </div>
                  <div className="cch-mini-kpi__sub">ขาด CID / PDX / ยอด</div>
                </div>
              </div>
            </div>
          </div>

          {/* Channel Map Toolbar */}
          <div className="cch-map-toolbar">
            <div className="cch-map-caption">
              <strong>ช่องทางเคลม</strong> · 5 กลุ่ม · 28 ช่องทาง ·
              ฐานส่งเบิก <strong>{(overview?.totals.baseVisits || 0).toLocaleString()}</strong> ครั้ง ·
              <span className="cch-badge-ok">
                {overview?.totals.exactReconciled ? '✓ ทุกกล่องรวมกันครบพอดี' : 'กำลังคำนวณ'}
              </span> ·
              <span>กดช่องทางเพื่อดูรายชื่อ Visit</span>
            </div>

            <div className="cch-seg">
              <button
                type="button"
                className={hubViewStyle === 'summary5' ? 'is-active' : ''}
                onClick={() => setHubViewStyle('summary5')}
              >
                สรุป 5 กลุ่ม
              </button>
              <button
                type="button"
                className={hubViewStyle === 'all28' ? 'is-active' : ''}
                onClick={() => setHubViewStyle('all28')}
              >
                แผนผังทุกช่องทาง
              </button>
            </div>
          </div>

          {hubViewStyle === 'all28' ? (
            <>
              {/* 3-Column Hub-and-Spoke Map */}
              <div className="cch-hub-grid">
                <div className="cch-col-stack">
                  {renderGroupPanel('files43', 2)}
                  {renderGroupPanel('dmis', 3)}
                </div>

                {/* Center Hospital Hub */}
                <div className="cch-center-hub">
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a' }}>
                      28 ช่องทางเคลม · 5 กลุ่มหลัก
                    </div>
                    <div style={{ fontSize: 11, color: '#64748b' }}>
                      เลขบนการ์ด = ลำดับช่องทาง
                    </div>
                    <div className="cch-hub-hospital-icon">🏥</div>
                    <div style={{ fontSize: 11, color: '#475569' }}>
                      ข้อมูล HOSxP · {overview ? `${overview.range.startDate} – ${overview.range.endDate}` : ''}
                    </div>
                  </div>

                  <div className="cch-hub-base-box">
                    <div className="cch-hub-base-box__label">ฐานส่งเบิก (ครั้ง)</div>
                    <div className="cch-hub-base-box__num">
                      {(overview?.totals.baseVisits || 0).toLocaleString()}
                    </div>
                    <div className="cch-hub-base-box__sub">
                      OPD {(overview?.totals.opdCount || 0).toLocaleString()} + IPD จำหน่าย {(overview?.totals.ipdCount || 0).toLocaleString()}
                    </div>
                    <div className="cch-hub-reconcile-pill">
                      ✓ ทุกกล่องรวมกันครบพอดี
                    </div>
                  </div>

                  <div style={{ width: '100%' }}>
                    <div className="cch-hub-split">
                      <div className="cch-hub-split-box">
                        <small>เข้าช่องทาง</small>
                        <strong>{(overview?.totals.inChannelCount || 0).toLocaleString()}</strong>
                        <span>{inChPct}% ของฐาน</span>
                      </div>
                      <div className="cch-hub-split-box">
                        <small>ไม่เข้าช่องทาง</small>
                        <strong>{(overview?.totals.nonChannelCount || 0).toLocaleString()}</strong>
                        <span>{nonChPct}% · ดูกลุ่มด้านล่าง</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="cch-calc-toggle"
                      onClick={() => setShowCalcFormula((v) => !v)}
                    >
                      {showCalcFormula ? '▾ ซ่อนวิธีคำนวณ' : '▸ ดูวิธีคำนวณ'}
                    </button>

                    {showCalcFormula && (
                      <div className="cch-calc-note">
                        <strong>ลำดับชนะเมื่อซ้ำหลายช่องทาง:</strong><br />
                        1) DMIS → 2) โปรแกรมระดับชาติ → 3) E-Claim → 4) 43 แฟ้ม → 5) แพลตฟอร์มใหม่<br />
                        ทุก Visit นับเป็นยอดหลักเพียง 1 กล่อง และช่องทางอื่นที่เข้าเกณฑ์ร่วมจะแสดงในตัวเลข <em>ซ้ำช่องอื่น</em> ส่วน Visit ที่ไม่เข้าเกณฑ์ทั้ง 28 ช่องทางจะแยกตามสิทธิ์ใน <strong>กองทุนย่อยอื่นๆ</strong> เพื่อให้ผลรวมเท่ากับฐาน 100%
                      </div>
                    )}
                  </div>
                </div>

                <div className="cch-col-stack">
                  {renderGroupPanel('eclaim', 3)}
                  {renderGroupPanel('national', 3)}
                </div>
              </div>

              {/* Bottom 2-Column Row: Group 5 + Other Funds */}
              <div className="cch-bottom-grid">
                {renderGroupPanel('platforms', 3)}

                <div className="cch-group-card">
                  <div className="cch-group-header" style={{ background: '#f8fafc', cursor: 'default' }}>
                    <div className="cch-group-title" style={{ color: '#0f172a' }}>
                      <span>กองทุนย่อยอื่นๆ</span>
                      <span className="cch-group-sub">ไม่เข้าช่องทาง · นอกกลุ่ม 28 ช่องทาง</span>
                    </div>
                    <div className="cch-group-count">
                      {(overview?.totals.nonChannelCount || 0).toLocaleString()} ครั้ง
                      <small>{nonChPct}%</small>
                    </div>
                  </div>
                  <div className="cch-other-grid">
                    {(overview?.otherFunds || []).map((fund) => (
                      <button
                        type="button"
                        key={fund.key}
                        className={`cch-channel-card ${fund.count === 0 ? 'is-zero' : ''}`}
                        onClick={() => void openDrilldown(fund.key, fund.title, true)}
                      >
                        <span className="cch-ch-icon">{fund.icon}</span>
                        <div className="cch-ch-body">
                          <div className="cch-ch-title" title={fund.title}>{fund.title}</div>
                          <div className="cch-ch-metric">
                            <span className="cch-ch-count">{fund.count.toLocaleString()}</span>
                            <span className="cch-ch-note">{fund.subtitle}</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="cch-summary5-grid">
              {(overview?.groups || []).map((g) => (
                <div key={g.key} className="cch-group-card" style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="cch-group-title" style={{ color: g.accentHex }}>
                      <span className="cch-group-num" style={{ background: g.accentHex }}>{g.orderNo}</span>
                      <span>{g.title}</span>
                    </div>
                    <strong>{g.primaryCount.toLocaleString()} ({g.sharePct}%)</strong>
                  </div>
                  <div style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>{g.subtitle} · {g.priorityLabel}</div>
                  <div style={{ marginTop: 10, height: 8, background: '#f1f5f9', borderRadius: 999, overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, g.sharePct)}%`, height: '100%', background: g.accentHex }} />
                  </div>
                </div>
              ))}
              <div className="cch-group-card" style={{ padding: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div className="cch-group-title" style={{ color: '#334155' }}>
                    <span>กองทุนย่อยอื่นๆ</span>
                  </div>
                  <strong>{(overview?.totals.nonChannelCount || 0).toLocaleString()} ({nonChPct}%)</strong>
                </div>
                <div style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>ไม่เข้าช่องทางทั้ง 28 ช่องทาง (รวมตามสิทธิ์หลัก)</div>
              </div>
            </div>
          )}
        </>
      ) : (
        /* VIEW 2: Dark Mode Monthly Comparison (Screenshots 2 & 3) */
        <div className="cch-monthly-dark" style={{ marginTop: 12 }}>
          <div className="cch-dark-hero">
            <div>
              <h2>เปรียบเทียบรายเดือน</h2>
              <p>
                เปรียบเทียบยอดรับบริการ ส่งเบิก ได้รับเงิน STM และติด C รายเดือน · ข้อมูลจริงจาก HOSxP และ REP/STM
              </p>
              <div className="cch-dark-filter-row">
                <span style={{ fontSize: 12, color: '#dbeafe', fontWeight: 600 }}>ปีงบ</span>
                <select
                  className="cch-dark-select"
                  value={fiscalYear}
                  onChange={(e) => setFiscalYear(Number(e.target.value))}
                >
                  {fyChoices.map((fy) => (
                    <option key={fy} value={fy}>{fy}</option>
                  ))}
                </select>
                {[
                  { id: 'q1', label: 'ไตรมาส 1\nต.ค.–ธ.ค.' },
                  { id: 'q2', label: 'ไตรมาส 2\nม.ค.–มี.ค.' },
                  { id: 'q3', label: 'ไตรมาส 3\nเม.ย.–มิ.ย.' },
                  { id: 'q4', label: 'ไตรมาส 4\nก.ค.–ก.ย.' },
                  { id: 'fy', label: 'ทั้งปีงบ\n12 เดือน' },
                  { id: 'last3', label: '3 เดือนล่าสุด\nถึงเดือนนี้' },
                  { id: 'last6', label: '6 เดือนล่าสุด\nถึงเดือนนี้' },
                  { id: 'last12', label: '12 เดือนล่าสุด\nถึงเดือนนี้' },
                ].map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className={`cch-preset-btn ${monthlyPreset === p.id ? 'is-active' : ''}`}
                    style={{ whiteSpace: 'pre-line', textAlign: 'center' }}
                    onClick={() => setMonthlyPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {monthlyError && (
            <div style={{ marginTop: 12, padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, color: '#b91c1c', fontSize: 13 }}>
              ❌ {monthlyError}
            </div>
          )}

          {loadingMonthly && !monthlyData ? (
            <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>⏳ กำลังประมวลผลข้อมูลรายเดือน...</div>
          ) : monthlyData && (
            <>
              <div className="cch-dark-headline">
                {monthlyData.months.length > 0
                  ? `${monthlyData.months[0].thaiLabel} – ${monthlyData.months[monthlyData.months.length - 1].thaiLabel} ส่งเบิก ${formatBahtSmart(monthlyData.totals.claimedAmount)} บาท ได้รับเงินแล้ว ${monthlyData.totals.receivedPct.toFixed(1)}% · ติด C ${monthlyData.totals.denyCAmount.toLocaleString()} บาท (${monthlyData.totals.denyCCount.toLocaleString()} ราย)`
                  : 'ไม่พบข้อมูลในช่วงที่เลือก'}
              </div>

              {/* 4 KPI Cards with Sparklines */}
              <div className="cch-dark-kpis">
                <div className="cch-dark-kpi">
                  <div>
                    <div className="cch-dark-kpi__label">ยอดส่งเบิก</div>
                    <div className="cch-dark-kpi__val is-blue">
                      {formatBahtSmart(monthlyData.totals.claimedAmount)} <small style={{ fontSize: 13 }}>บาท</small>
                    </div>
                    <div className="cch-dark-kpi__sub">
                      เฉลี่ยเดือนละ {formatBahtSmart(Math.round(monthlyData.totals.claimedAmount / Math.max(1, monthlyData.months.length)))}
                    </div>
                  </div>
                  <Sparkline values={monthlyData.months.map((m) => m.claimedAmount)} color="#2563eb" />
                </div>

                <div className="cch-dark-kpi">
                  <div>
                    <div className="cch-dark-kpi__label">ได้รับเงินแล้ว (STM)</div>
                    <div className="cch-dark-kpi__val is-green">
                      {formatBahtSmart(monthlyData.totals.stmPaidAmount)} <small style={{ fontSize: 13 }}>บาท</small>
                    </div>
                    <div className="cch-dark-kpi__sub">
                      เฉลี่ยเดือนละ {formatBahtSmart(Math.round(monthlyData.totals.stmPaidAmount / Math.max(1, monthlyData.months.length)))}
                    </div>
                  </div>
                  <Sparkline values={monthlyData.months.map((m) => m.stmPaidAmount)} color="#059669" />
                </div>

                <div className="cch-dark-kpi">
                  <div>
                    <div className="cch-dark-kpi__label">ได้รับ ÷ ส่งเบิก</div>
                    <div className="cch-dark-kpi__val is-cyan">
                      {monthlyData.totals.receivedPct.toFixed(1)}%
                    </div>
                    <div className="cch-dark-kpi__sub">รวม {monthlyData.months.length} เดือน</div>
                  </div>
                  <Sparkline values={monthlyData.months.map((m) => m.receivedPct)} color="#0284c7" />
                </div>

                <div
                  className="cch-dark-kpi"
                  role="button"
                  tabIndex={0}
                  onClick={() => void openDenyCModal(monthlyData.range)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void openDenyCModal(monthlyData.range); }}
                  style={{ cursor: 'pointer', borderColor: '#fecaca' }}
                  title="คลิกดูรายชื่อเคสติด C จริงในช่วงนี้"
                >
                  <div>
                    <div className="cch-dark-kpi__label">ติด C (ไม่ผ่าน)</div>
                    <div className="cch-dark-kpi__val is-red">
                      {monthlyData.totals.denyCAmount.toLocaleString()} <small style={{ fontSize: 13 }}>บาท</small>
                    </div>
                    <div className="cch-dark-kpi__sub">
                      {monthlyData.totals.denyCCount.toLocaleString()} ราย · คลิกดูรายชื่อ
                    </div>
                  </div>
                  <Sparkline values={monthlyData.months.map((m) => m.denyCAmount)} color="#dc2626" />
                </div>
              </div>

              {/* Combo Bar/Line Chart */}
              <div className="cch-dark-panel">
                <div className="cch-dark-panel__head">
                  <div className="cch-dark-panel__title">▪ ส่งเบิก เทียบ ได้รับเงิน รายเดือน</div>
                  <div className="cch-dark-panel__note">
                    แท่ง = บาท · เส้น = เงินที่ได้รับจริง คิดเป็น % ของยอดส่งเบิก · ยอดแยกตามขั้นดูในตารางด้านล่าง
                  </div>
                </div>
                <div className="cch-dark-legend">
                  <span>🟦 ส่งเบิก</span>
                  <span>🟩 ได้รับเงินแล้ว (STM)</span>
                  <span>🟠 % ได้รับ (แถบบน)</span>
                </div>

                <div style={{ width: '100%', overflowX: 'auto' }}>
                  <svg
                    viewBox={`0 0 ${comboChart.svgW} ${comboChart.svgH}`}
                    style={{ width: '100%', minWidth: 620, height: 'auto', display: 'block' }}
                  >
                    <defs>
                      <linearGradient id="cchBarClaim" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#3b82f6" />
                        <stop offset="100%" stopColor="#1d4ed8" />
                      </linearGradient>
                      <linearGradient id="cchBarStm" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" />
                        <stop offset="100%" stopColor="#047857" />
                      </linearGradient>
                    </defs>

                    {/* Gridlines */}
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = comboChart.padT + comboChart.plotH * (1 - t);
                      const valM = ((comboChart.niceMax * t) / 1_000_000).toFixed(1).replace(/\.0$/, '');
                      return (
                        <g key={t}>
                          <line
                            x1={comboChart.padL}
                            y1={y}
                            x2={comboChart.svgW - comboChart.padR}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeDasharray="3 3"
                          />
                          <text x={comboChart.padL - 8} y={y + 4} textAnchor="end" fontSize={10.5} fill="#64748b">
                            {t === 0 ? '0' : `${valM} ล.`}
                          </text>
                        </g>
                      );
                    })}

                    {/* Bars */}
                    {comboChart.months.map((m, i) => {
                      const cx = comboChart.padL + comboChart.slotW * (i + 0.5);
                      const barW = Math.min(24, comboChart.slotW * 0.24);
                      const claimH = (m.claimedAmount / comboChart.niceMax) * comboChart.plotH;
                      const stmH = (m.stmPaidAmount / comboChart.niceMax) * comboChart.plotH;
                      const baseLineY = comboChart.padT + comboChart.plotH;
                      return (
                        <g
                          key={m.monthKey}
                          onMouseEnter={() => setHoveredMonthIdx(i)}
                          onMouseLeave={() => setHoveredMonthIdx(null)}
                        >
                          {hoveredMonthIdx === i && (
                            <rect
                              x={comboChart.padL + comboChart.slotW * i + 4}
                              y={comboChart.padT}
                              width={Math.max(20, comboChart.slotW - 8)}
                              height={comboChart.plotH}
                              rx={8}
                              fill="#eff6ff"
                            />
                          )}
                          <rect
                            x={cx - barW - 3}
                            y={baseLineY - claimH}
                            width={barW}
                            height={Math.max(2, claimH)}
                            rx={4}
                            fill="url(#cchBarClaim)"
                          />
                          <text
                            x={cx - barW / 2 - 3}
                            y={baseLineY - claimH - 5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fill="#1d4ed8"
                          >
                            {m.claimedAmount > 0 ? formatBahtSmart(m.claimedAmount).replace(' ล้าน', '') : '0'}
                          </text>

                          <rect
                            x={cx + 3}
                            y={baseLineY - stmH}
                            width={barW}
                            height={Math.max(2, stmH)}
                            rx={4}
                            fill="url(#cchBarStm)"
                          />
                          <text
                            x={cx + barW / 2 + 3}
                            y={baseLineY - stmH - 5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fill="#047857"
                          >
                            {m.stmPaidAmount > 0 ? formatBahtSmart(m.stmPaidAmount).replace(' ล้าน', '') : '0'}
                          </text>

                          <text
                            x={cx}
                            y={baseLineY + 18}
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={700}
                            fill="#334155"
                          >
                            {m.thaiLabel}{m.isPartialMonth ? ' (ถึงวันนี้)' : ''}
                          </text>
                        </g>
                      );
                    })}

                    {/* % Received Line */}
                    {comboChart.months.length > 0 && (() => {
                      const pts = comboChart.months.map((m, i) => {
                        const x = comboChart.padL + comboChart.slotW * (i + 0.5);
                        const clamped = Math.max(0, Math.min(100, m.receivedPct));
                        const y = comboChart.padT + 20 + ((100 - clamped) / 100) * 58;
                        return { x, y, pct: m.receivedPct };
                      });
                      return (
                        <g>
                          <polyline
                            points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                            fill="none"
                            stroke="#d97706"
                            strokeWidth={2.5}
                          />
                          {pts.map((p, idx) => (
                            <g key={idx}>
                              <circle cx={p.x} cy={p.y} r={4} fill="#ffffff" stroke="#d97706" strokeWidth={2.2} />
                              <text x={p.x} y={p.y - 8} textAnchor="middle" fontSize={10.5} fontWeight={800} fill="#b45309">
                                {p.pct.toFixed(0)}%
                              </text>
                            </g>
                          ))}
                        </g>
                      );
                    })()}
                  </svg>
                </div>
              </div>

              {/* Monthly Numbers Table (Screenshot 3) */}
              <div className="cch-dark-panel">
                <div className="cch-dark-panel__head">
                  <div className="cch-dark-panel__title">▪ ตัวเลขรายเดือน</div>
                  <div className="cch-dark-panel__note">▲ ▼ เทียบกับเดือนก่อนหน้า · เขียว = ดีขึ้น · แดง = แย่ลง</div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table className="cch-dark-table">
                    <thead>
                      <tr>
                        <th>รายการ</th>
                        {monthlyData.months.map((m) => (
                          <th key={m.monthKey}>
                            {m.thaiLabel}
                            {m.partialSuffix && (
                              <div style={{ fontSize: 10.5, fontWeight: 500, color: '#64748b' }}>
                                {m.partialSuffix}
                              </div>
                            )}
                          </th>
                        ))}
                        <th>รวม</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* Row 1: ผู้รับบริการ */}
                      <tr>
                        <td>
                          <strong>ผู้รับบริการ</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>ครั้ง</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{m.visits.toLocaleString()}</strong>
                            {m.deltas.visits && (
                              <div>
                                <span className={`cch-delta-pill ${m.deltas.visits.isImprovement ? 'is-good' : 'is-bad'}`}>
                                  {m.deltas.visits.text}
                                </span>
                              </div>
                            )}
                          </td>
                        ))}
                        <td><strong>{monthlyData.totals.visits.toLocaleString()}</strong></td>
                      </tr>

                      {/* Row 2: ยอดส่งเบิก */}
                      <tr>
                        <td>
                          <strong>ยอดส่งเบิก</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>บาท</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{formatBahtSmart(m.claimedAmount)}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>{m.claimedCount.toLocaleString()} ราย</div>
                            {m.deltas.claimedAmount && (
                              <span className={`cch-delta-pill ${m.deltas.claimedAmount.isImprovement ? 'is-good' : 'is-bad'}`}>
                                {m.deltas.claimedAmount.text}
                              </span>
                            )}
                          </td>
                        ))}
                        <td>
                          <strong style={{ color: '#1d4ed8' }}>{formatBahtSmart(monthlyData.totals.claimedAmount)}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{monthlyData.totals.claimedCount.toLocaleString()} ราย</div>
                        </td>
                      </tr>

                      {/* Row 3: ได้รับเงินแล้ว (STM) */}
                      <tr>
                        <td>
                          <strong>🟢 ได้รับเงินแล้ว (STM)</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>บาท</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{formatBahtSmart(m.stmPaidAmount)}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>{m.stmPaidCount.toLocaleString()} ราย</div>
                            {m.deltas.stmPaidAmount && (
                              <span className={`cch-delta-pill ${m.deltas.stmPaidAmount.isImprovement ? 'is-good' : 'is-bad'}`}>
                                {m.deltas.stmPaidAmount.text}
                              </span>
                            )}
                          </td>
                        ))}
                        <td>
                          <strong style={{ color: '#059669' }}>{formatBahtSmart(monthlyData.totals.stmPaidAmount)}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{monthlyData.totals.stmPaidCount.toLocaleString()} ราย</div>
                        </td>
                      </tr>

                      {/* Row 4: ได้รับ ÷ ส่งเบิก */}
                      <tr>
                        <td>
                          <strong>ได้รับ ÷ ส่งเบิก</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>%</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong style={{ color: '#059669' }}>
                              {m.receivedPct.toFixed(1)}%{m.isRecentStmLag ? '*' : ''}
                            </strong>
                            {m.deltas.receivedPct && (
                              <div>
                                <span className={`cch-delta-pill ${m.deltas.receivedPct.isImprovement ? 'is-good' : 'is-bad'}`}>
                                  {m.deltas.receivedPct.text}
                                </span>
                              </div>
                            )}
                          </td>
                        ))}
                        <td><strong style={{ color: '#0284c7' }}>{monthlyData.totals.receivedPct.toFixed(1)}%</strong></td>
                      </tr>

                      {/* Row 5: ผ่านแล้ว รอเงิน */}
                      <tr>
                        <td>
                          <strong>🟢 ผ่านแล้ว รอเงิน</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>บาท</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{formatBahtSmart(m.passedAwaitingAmount)}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>{m.passedAwaitingCount.toLocaleString()} ราย</div>
                            {m.deltas.passedAwaitingAmount && (
                              <span className={`cch-delta-pill ${m.deltas.passedAwaitingAmount.isImprovement ? 'is-good' : 'is-bad'}`}>
                                {m.deltas.passedAwaitingAmount.text}
                              </span>
                            )}
                          </td>
                        ))}
                        <td>
                          <strong>{formatBahtSmart(monthlyData.totals.passedAwaitingAmount)}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{monthlyData.totals.passedAwaitingCount.toLocaleString()} ราย</div>
                        </td>
                      </tr>

                      {/* Row 6: ส่งแล้ว รอตรวจสอบ */}
                      <tr>
                        <td>
                          <strong>🔵 ส่งแล้ว รอตรวจสอบ</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>บาท</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{formatBahtSmart(m.sentAwaitingRepAmount)}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>{m.sentAwaitingRepCount.toLocaleString()} ราย</div>
                          </td>
                        ))}
                        <td>
                          <strong>{formatBahtSmart(monthlyData.totals.sentAwaitingRepAmount)}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{monthlyData.totals.sentAwaitingRepCount.toLocaleString()} ราย</div>
                        </td>
                      </tr>

                      {/* Row 7: ติด C (ไม่ผ่าน) */}
                      <tr>
                        <td>
                          <strong>🔴 ติด C (ไม่ผ่าน)</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>บาท</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong style={{ color: '#dc2626' }}>{m.denyCAmount.toLocaleString()}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>{m.denyCCount.toLocaleString()} ราย</div>
                            {m.deltas.denyCAmount && (
                              <span className={`cch-delta-pill ${m.deltas.denyCAmount.isImprovement ? 'is-good' : 'is-bad'}`}>
                                {m.deltas.denyCAmount.text}
                              </span>
                            )}
                          </td>
                        ))}
                        <td>
                          <strong style={{ color: '#dc2626' }}>{monthlyData.totals.denyCAmount.toLocaleString()}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{monthlyData.totals.denyCCount.toLocaleString()} ราย</div>
                        </td>
                      </tr>

                      {/* Row 8: จองเคลมแล้ว ยังไม่ส่ง */}
                      <tr>
                        <td>
                          <strong>🟠 จองเคลมแล้ว ยังไม่ส่ง</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>ราย</div>
                        </td>
                        {monthlyData.months.map((m) => (
                          <td key={m.monthKey}>
                            <strong>{m.bookedNotSentCount.toLocaleString()}</strong>
                            <div style={{ fontSize: 11, color: '#64748b' }}>ไม่สมบูรณ์ {m.incompleteCount.toLocaleString()}</div>
                            {m.deltas.bookedNotSentCount && (
                              <span className={`cch-delta-pill ${m.deltas.bookedNotSentCount.isImprovement ? 'is-good' : 'is-bad'}`}>
                                {m.deltas.bookedNotSentCount.text}
                              </span>
                            )}
                          </td>
                        ))}
                        <td>
                          <strong>{monthlyData.totals.bookedNotSentCount.toLocaleString()}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }}>ไม่สมบูรณ์ {monthlyData.totals.incompleteCount.toLocaleString()}</div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div style={{ marginTop: 12, fontSize: 11.5, color: '#64748b', lineHeight: 1.55 }}>
                  เดือนที่ยังไม่จบไม่เทียบ · * 2 เดือนล่าสุด เงิน STM ยังเข้าไม่ครบ (เข้าช้า 1–3 เดือน) % ได้รับจึงต่ำกว่าความจริง · ยอดเงินนับตามวันรับบริการ (OPD) / วันจำหน่าย (IPD) ของเดือนนั้น
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Drilldown Modal */}
      {drilldownTarget && (
        <div className="cch-modal-backdrop" onClick={() => setDrilldownTarget(null)}>
          <div className="cch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cch-modal-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>{drilldownTarget.title}</h3>
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  พบทั้งหมด {drilldownTotal.toLocaleString()} รายการ (แสดงสูงสุด 500 รายการแรก)
                </div>
              </div>
              <div className="cch-modal-actions">
                <input
                  type="text"
                  placeholder="ค้นหา VN / HN / ชื่อ / รหัสโรค..."
                  className="cch-select"
                  value={drilldownSearch}
                  onChange={(e) => setDrilldownSearch(e.target.value)}
                />
                <button type="button" className="cch-btn-monthly" onClick={exportDrilldownExcel}>
                  📥 Excel
                </button>
                <button type="button" className="cch-btn-primary" onClick={() => setDrilldownTarget(null)}>
                  ปิด
                </button>
              </div>
            </div>
            <div className="cch-modal-body">
              {drilldownLoading ? (
                <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>⏳ กำลังดึงรายการ Visit...</div>
              ) : filteredDrilldown.length === 0 ? (
                <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>ไม่พบรายการที่ตรงเงื่อนไข</div>
              ) : (
                <div className="cch-modal-table-wrap">
                  <table className="cch-modal-table">
                    <thead>
                      <tr>
                        <th>VN / AN</th>
                        <th>ประเภท</th>
                        <th>HN</th>
                        <th>ชื่อ-สกุล</th>
                        <th>วันที่</th>
                        <th>สิทธิ</th>
                        <th>PDX</th>
                        <th style={{ textAlign: 'right' }}>ค่ารักษา</th>
                        <th>สถานะ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDrilldown.map((r) => (
                        <tr key={r.visitCode}>
                          <td className="cch-col-code">{r.visitCode}</td>
                          <td className="cch-col-nowrap">{r.patientType}</td>
                          <td className="cch-col-hn">{r.hn}</td>
                          <td className="cch-col-name">{r.patientName}</td>
                          <td className="cch-col-nowrap">{r.serviceDate}</td>
                          <td>{r.rightName}</td>
                          <td className="cch-col-nowrap"><strong>{r.pdx || '-'}</strong></td>
                          <td className="cch-col-amount">
                            {r.income.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="cch-col-nowrap">
                            {r.isPrimaryMatch ? 'ช่องหลัก' : 'ซ้ำช่องอื่น'}
                            {r.hasFdhSent ? ' · ส่ง FDH' : ''}
                            {r.isIncomplete ? ' · ไม่สมบูรณ์' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Deny C Drilldown Modal */}
      {denyModalOpen && (
        <div className="cch-modal-backdrop" onClick={() => setDenyModalOpen(false)}>
          <div className="cch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cch-modal-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, color: '#b91c1c' }}>
                  🔴 รายการติด C จริง (ไม่ผ่าน · ยังไม่ได้เงิน)
                </h3>
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  คัดเฉพาะเคสที่ยอดเรียกเก็บ &gt; 0 และยังไม่รับเงินชดเชย (ตัดรหัสเตือน W*, CheckCode และ 0 บาทออกแล้ว) · รวม{' '}
                  <strong>{(denyModalData?.totalCases || 0).toLocaleString()}</strong> ราย (
                  <strong>{(denyModalData?.totalAmount || 0).toLocaleString()}</strong> บาท)
                </div>
              </div>
              <div className="cch-modal-actions">
                <input
                  type="text"
                  placeholder="ค้นหา VN / HN / รหัส Error / ไฟล์..."
                  className="cch-select"
                  value={denySearch}
                  onChange={(e) => setDenySearch(e.target.value)}
                />
                <button type="button" className="cch-btn-monthly" onClick={exportDenyExcel}>
                  📥 Excel
                </button>
                <button type="button" className="cch-btn-primary" onClick={() => setDenyModalOpen(false)}>
                  ปิด
                </button>
              </div>
            </div>
            <div className="cch-modal-body">
              {denyModalData && denyModalData.topCodes.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  <button
                    type="button"
                    className={`cch-btn-monthly ${denyCodeFilter === 'ALL' ? 'is-active' : ''}`}
                    style={{
                      height: 28,
                      fontSize: 11.5,
                      background: denyCodeFilter === 'ALL' ? '#1d4ed8' : undefined,
                      color: denyCodeFilter === 'ALL' ? '#ffffff' : undefined,
                    }}
                    onClick={() => setDenyCodeFilter('ALL')}
                  >
                    ทั้งหมด ({denyModalData.totalCases.toLocaleString()})
                  </button>
                  {denyModalData.topCodes.map((tc) => (
                    <button
                      type="button"
                      key={tc.code}
                      title={tc.description || undefined}
                      className="cch-btn-monthly"
                      style={{
                        height: 28,
                        fontSize: 11.5,
                        background: denyCodeFilter === tc.code ? '#dc2626' : '#fef2f2',
                        borderColor: '#fecaca',
                        color: denyCodeFilter === tc.code ? '#ffffff' : '#991b1b',
                      }}
                      onClick={() => setDenyCodeFilter(tc.code)}
                    >
                      {tc.code}: {tc.count.toLocaleString()} ราย ({formatBahtSmart(tc.amount)})
                    </button>
                  ))}
                </div>
              )}

              {selectedDenyCodeInfo && (
                <div
                  style={{
                    background: '#fff7ed',
                    border: '1px solid #fed7aa',
                    borderRadius: 10,
                    padding: '10px 14px',
                    marginBottom: 12,
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    color: '#7c2d12',
                  }}
                >
                  <div>
                    <strong>ติดอะไร (รหัส {selectedDenyCodeInfo.code}):</strong>{' '}
                    {selectedDenyCodeInfo.description || '-'}
                  </div>
                  {selectedDenyCodeInfo.guide && (
                    <div style={{ marginTop: 4, color: '#9a3412' }}>
                      <strong>แนวทางแก้ไข:</strong> {selectedDenyCodeInfo.guide}
                    </div>
                  )}
                </div>
              )}

              {denyModalLoading ? (
                <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>⏳ กำลังดึงรายการติด C จริง...</div>
              ) : filteredDenyRows.length === 0 ? (
                <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>ไม่พบรายการติด C ที่ตรงเงื่อนไข</div>
              ) : (
                <div className="cch-modal-table-wrap">
                  <table className="cch-modal-table">
                    <thead>
                      <tr>
                        <th>VN / AN</th>
                        <th>HN</th>
                        <th>ชื่อ-สกุล</th>
                        <th>วันที่</th>
                        <th>สิทธิ</th>
                        <th>รหัส Error</th>
                        <th>คำอธิบาย (ติดอะไร)</th>
                        <th style={{ textAlign: 'right' }}>ยอดเรียกเก็บ</th>
                        <th>ไฟล์ REP</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDenyRows.map((r) => (
                        <tr key={r.visitCode}>
                          <td className="cch-col-code">{r.visitCode}</td>
                          <td className="cch-col-hn">{r.hn}</td>
                          <td className="cch-col-name">{r.patientName || '-'}</td>
                          <td className="cch-col-nowrap">{r.serviceDate}</td>
                          <td className="cch-col-nowrap">{r.maininscl || '-'}</td>
                          <td className="cch-col-nowrap">
                            <span style={{ background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: 6, fontWeight: 700, fontSize: 11.5, display: 'inline-block' }}>
                              {r.errorcode}
                            </span>
                          </td>
                          <td
                            style={{
                              minWidth: 230,
                              maxWidth: 360,
                              whiteSpace: 'normal',
                              lineHeight: 1.45,
                              fontSize: 12,
                              color: '#334155',
                            }}
                          >
                            <div>{r.errorDescription || '-'}</div>
                            {r.errorGuide && (
                              <div style={{ marginTop: 2, fontSize: 11, color: '#64748b' }}>
                                แนวทาง: {r.errorGuide}
                              </div>
                            )}
                          </td>
                          <td className="cch-col-amount" style={{ color: '#dc2626' }}>
                            {r.claimedAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="cch-col-file">{r.filename}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ClaimChannelHubPage;
