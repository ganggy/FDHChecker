import { useHospitalProfile } from '../hooks/useHospitalProfile';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { RsDialog } from '../components/RepStmParts';
import { CountTabs, Field, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { formatLocalDateDaysAgo } from '../utils/dateUtils';
import { baht, count, signed } from '../utils/networkFinance';
import '../styles/networkFinance.css';

export interface UnitCostItem {
  icode: string;
  name: string;
  category: 'herb_drug' | 'ttm_procedure' | 'pt_procedure' | 'dental_procedure' | 'general_drug' | 'other';
  categoryLabel: string;
  units: string;
  unitCost: number;
  unitPrice: number;
  qty: number;
  totalCost: number;
  totalRevenue: number;
  netProfit: number;
  marginPct: number;
  visitCount: number;
  isCostOverridden: boolean;
  status: 'high_profit' | 'moderate_profit' | 'low_profit' | 'zero_cost' | 'loss';
}

export interface UnitCostSummary {
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  marginPct: number;
  totalVisits: number;
  totalQty: number;
  itemCount: number;
  profitItemCount: number;
  lossItemCount: number;
  zeroCostItemCount: number;
}

export interface UnitCostFundGroup {
  fund: string;
  fundLabel: string;
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  marginPct: number;
  visitCount: number;
}

export interface UnitCostMonthlyTrend {
  month: string;
  monthLabel: string;
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  marginPct: number;
  visitCount: number;
}

export interface UnitCostFacilityGroup {
  hospcode: string;
  name: string;
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  marginPct: number;
  visitCount: number;
  itemCount: number;
}

export interface UnitCostReportResponse {
  department: string;
  departmentLabel: string;
  facility: string;
  facilityLabel: string;
  period: { startDate: string; endDate: string };
  summary: UnitCostSummary;
  items: UnitCostItem[];
  fundBreakdown: UnitCostFundGroup[];
  facilityBreakdown: UnitCostFacilityGroup[];
  monthlyTrend: UnitCostMonthlyTrend[];
}

export interface UnitCostDrillDownRow {
  vstdate: string;
  vn: string;
  hn: string;
  patient_name: string;
  pttype: string;
  pttype_name: string;
  fund: string;
  icode: string;
  item_name: string;
  qty: number;
  unit_cost: number;
  unit_price: number;
  sum_price: number;
  total_cost: number;
  net_profit: number;
}

function formatPercent(val: number | undefined | null): string {
  if (val == null || isNaN(val)) return '0.0%';
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
}

type StatusFilter = 'all' | 'profit' | 'loss' | 'zero_cost' | 'high_margin';

const STATUS_TESTS: Record<StatusFilter, (item: UnitCostItem) => boolean> = {
  all: () => true,
  profit: (item) => item.netProfit > 0,
  loss: (item) => item.netProfit < 0,
  zero_cost: (item) => item.unitCost === 0,
  high_margin: (item) => item.marginPct >= 50,
};

const STATUS_PILLS: Record<UnitCostItem['status'], { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' | 'warning' }> = {
  high_profit: { label: 'กำไรสูง', tone: 'success' },
  moderate_profit: { label: 'กำไรปานกลาง', tone: 'info' },
  low_profit: { label: 'เท่าทุน / กำไรต่ำ', tone: 'neutral' },
  loss: { label: 'ขาดทุน', tone: 'danger' },
  zero_cost: { label: 'ไม่มีต้นทุน', tone: 'warning' },
};

const SORT_CHOICES = [
  { value: 'netProfit:desc', label: 'กำไรมากไปน้อย' },
  { value: 'netProfit:asc', label: 'กำไรน้อยไปมาก' },
  { value: 'totalCost:desc', label: 'ต้นทุนรวมมากไปน้อย' },
  { value: 'qty:desc', label: 'ปริมาณมากไปน้อย' },
  { value: 'name:asc', label: 'ชื่อรายการ' },
];

const PAGE_SIZE = 100;

/** ปีงบประมาณเริ่ม 1 ตุลาคม ปุ่มจึงเลื่อนตามปีเอง ไม่ต้องแก้โค้ดทุกปี */
const getPeriodPresets = () => {
  const [year, month] = formatLocalDateDaysAgo(0).split('-').map(Number);
  const fiscalYear = month >= 10 ? year + 1 : year;
  const monthRange = (y: number, m: number) => {
    const text = `${y}-${String(m).padStart(2, '0')}`;
    return { startDate: `${text}-01`, endDate: `${text}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` };
  };
  return [
    { label: 'เดือนนี้', ...monthRange(year, month) },
    { label: 'เดือนที่แล้ว', ...(month === 1 ? monthRange(year - 1, 12) : monthRange(year, month - 1)) },
    ...[0, 1, 2].map((back) => ({
      label: `ปีงบ ${fiscalYear - back + 543}`,
      startDate: `${fiscalYear - back - 1}-10-01`,
      endDate: `${fiscalYear - back}-09-30`,
    })),
  ];
};

interface ProfitRow {
  key: string;
  label: string;
  sub?: string;
  itemCount?: number;
  visitCount: number;
  totalCost: number;
  totalRevenue: number;
  netProfit: number;
  marginPct: number;
}

const ProfitTable: React.FC<{ title: string; first: string; rows: ProfitRow[]; withItems?: boolean }> = ({ title, first, rows, withItems }) => (
  <section className="wp-panel" aria-label={title}>
    <div className="wp-listbar"><strong>{title}</strong><span>จำนวนเงินเป็นบาท</span></div>
    {rows.length === 0 ? <p className="wp-empty">ไม่มีข้อมูลในช่วงนี้</p> : (
      <div className="wp-table-wrap">
        <table className="wp-table">
          <thead>
            <tr>
              <th>{first}</th>
              {withItems && <th className="is-right">รายการ</th>}
              <th className="is-right">ครั้ง</th><th className="is-right">ต้นทุน</th><th className="is-right">รายรับ</th><th className="is-right">กำไร</th><th className="is-right">อัตรากำไร</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td data-label={first}><strong>{row.label}</strong>{row.sub && <small>{row.sub}</small>}</td>
                {withItems && <td data-label="รายการ" className="is-right">{count(row.itemCount)}</td>}
                <td data-label="ครั้ง" className="is-right">{count(row.visitCount)}</td>
                <td data-label="ต้นทุน" className="is-right">{baht(row.totalCost)}</td>
                <td data-label="รายรับ" className="is-right">{baht(row.totalRevenue)}</td>
                <td data-label="กำไร" className="is-right"><span className={row.netProfit < 0 ? 'nf-loss' : 'nf-gain'}>{signed(row.netProfit)}</span></td>
                <td data-label="อัตรากำไร" className="is-right"><span className={row.marginPct < 0 ? 'nf-loss' : 'nf-gain'}>{formatPercent(row.marginPct)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
);

export const UnitCostProfitPage: React.FC = () => {
  // Default to Fiscal Year 2569
  const [department, setDepartment] = useState<string>('ttm');
  const { hospital, network } = useHospitalProfile();
  const [facility, setFacility] = useState<string>('');
  const [category, setCategory] = useState<string>('all');
  const [fund, setFund] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('2025-10-01');
  const [endDate, setEndDate] = useState<string>('2026-09-30');

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [itemPage, setItemPage] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<'items' | 'funds' | 'facilities' | 'monthly'>('items');
  const [sortBy, setSortBy] = useState<keyof UnitCostItem>('netProfit');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<UnitCostReportResponse | null>(null);

  // Cost Override Modal state
  const [editModalItem, setEditModalItem] = useState<UnitCostItem | null>(null);
  const [overrideCostInput, setOverrideCostInput] = useState<string>('');
  const [overrideNoteInput, setOverrideNoteInput] = useState<string>('');
  const [overrideSaving, setOverrideSaving] = useState<boolean>(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [overrideSuccessMsg, setOverrideSuccessMsg] = useState<string | null>(null);

  // Drilldown Modal state
  const [drillModalItem, setDrillModalItem] = useState<UnitCostItem | null>(null);
  const [drillLoading, setDrillLoading] = useState<boolean>(false);
  const [drillRows, setDrillRows] = useState<UnitCostDrillDownRow[]>([]);
  const [drillError, setDrillError] = useState<string | null>(null);
  const drillRequest = useRef(0);
  const reportRequest = useRef(0);

  const presets = getPeriodPresets();

  const fetchReport = useCallback(async () => {
    // เปลี่ยนตัวกรองเร็วกว่าที่เซิร์ฟเวอร์ตอบ ต้องใช้ผลของคำขอล่าสุดเท่านั้น
    const request = ++reportRequest.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        department,
        facility,
        category,
        fund,
        startDate,
        endDate,
      });

      const res = await fetch(`/api/unit-cost/report?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `เซิร์ฟเวอร์ตอบกลับรหัส ${res.status}`);
      }
      if (request === reportRequest.current) setReport(json.data);
    } catch (err: any) {
      console.error('Fetch unit cost report failed:', err);
      if (request === reportRequest.current) {
        setReport(null);
        setError(err.message || 'ไม่สามารถโหลดข้อมูลรายงานต้นทุนได้');
      }
    } finally {
      if (request === reportRequest.current) setLoading(false);
    }
  }, [department, facility, category, fund, startDate, endDate]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  // Open Cost Override Modal
  const handleOpenEditCost = (item: UnitCostItem) => {
    setEditModalItem(item);
    setOverrideCostInput(String(item.unitCost || ''));
    setOverrideNoteInput('');
    setOverrideError(null);
    setOverrideSuccessMsg(null);
  };

  // Submit Cost Override
  const handleSaveCostOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalItem) return;
    const costNum = parseFloat(overrideCostInput);
    if (isNaN(costNum) || costNum < 0) {
      setOverrideError('กรุณาระบุราคาต้นทุนที่ถูกต้อง (ตัวเลขมากกว่าหรือเท่ากับ 0)');
      return;
    }

    setOverrideSaving(true);
    setOverrideError(null);
    try {
      const res = await fetch('/api/unit-cost/cost-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          icode: editModalItem.icode,
          unitCost: costNum,
          note: overrideNoteInput,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'บันทึกต้นทุนไม่สำเร็จ');
      }

      setOverrideSuccessMsg(`บันทึกต้นทุน ${editModalItem.name} เป็น ${baht(costNum)} บาทแล้ว`);
      setEditModalItem(null);
      void fetchReport();
    } catch (err: any) {
      setOverrideError(`บันทึกต้นทุนไม่สำเร็จ: ${err.message}`);
    } finally {
      setOverrideSaving(false);
    }
  };

  // Open Drilldown Modal
  const handleOpenDrilldown = async (item: UnitCostItem) => {
    const request = ++drillRequest.current;
    setDrillModalItem(item);
    setDrillLoading(true);
    setDrillError(null);
    setDrillRows([]);

    try {
      const params = new URLSearchParams({
        department,
        facility,
        icode: item.icode,
        startDate,
        endDate,
        limit: '150',
      });
      const res = await fetch(`/api/unit-cost/drilldown?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถดึงข้อมูลรายเคสได้');
      }
      if (request === drillRequest.current) setDrillRows(json.data || []);
    } catch (err: any) {
      if (request === drillRequest.current) setDrillError(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูลเคส');
    } finally {
      if (request === drillRequest.current) setDrillLoading(false);
    }
  };

  // Filtered & Sorted items
  const filteredItems = useMemo(() => {
    if (!report?.items) return [];
    let list = [...report.items];

    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      list = list.filter(
        (it) => it.icode.toLowerCase().includes(term) || it.name.toLowerCase().includes(term)
      );
    }

    list = list.filter(STATUS_TESTS[statusFilter]);

    list.sort((a, b) => {
      let valA: any = a[sortBy];
      let valB: any = b[sortBy];
      if (typeof valA === 'string') {
        valA = valA.toLowerCase();
        valB = (valB || '').toLowerCase();
      }
      if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
      if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });

    return list;
  }, [report?.items, searchTerm, statusFilter, sortBy, sortOrder]);

  const handleSort = (field: keyof UnitCostItem) => {
    if (sortBy === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortOrder('desc');
    }
  };

  // Export to Excel
  const handleExportExcel = () => {
    if (!report) return;

    const wb = XLSX.utils.book_new();

    // Sheet 1: Summary & Items
    const summaryData = [
      ['รายงานวิเคราะห์ต้นทุน & กำไรขาดทุนรายหน่วย'],
      ['หน่วยงาน/แผนก', report.departmentLabel],
      ['หน่วยบริการ', report.facilityLabel],
      ['ช่วงวันที่', `${report.period.startDate} ถึง ${report.period.endDate}`],
      [''],
      ['สรุปภาพรวม (KPI Summary)'],
      ['รายรับรวม (บาท)', report.summary.totalRevenue],
      ['ต้นทุนรวม (บาท)', report.summary.totalCost],
      ['กำไรขั้นต้นสุทธิ (บาท)', report.summary.netProfit],
      ['อัตรากำไร (Margin %)', report.summary.marginPct],
      ['จำนวนผู้รับบริการ (ครั้ง)', report.summary.totalVisits],
      ['จำนวนรวมจ่าย/บริการ (หน่วย)', report.summary.totalQty],
      ['จำนวนรายการทั้งหมด', report.summary.itemCount],
      ['รายการที่มีกำไร', report.summary.profitItemCount],
      ['รายการที่ขาดทุน', report.summary.lossItemCount],
      ['รายการที่ต้นทุน 0', report.summary.zeroCostItemCount],
      [''],
      [
        'รหัส (icode)',
        'ชื่อรายการ',
        'หมวดหมู่',
        'หน่วยนับ',
        'ต้นทุน/หน่วย (บาท)',
        'ราคาขาย/หน่วย (บาท)',
        'ปริมาณรวม (หน่วย)',
        'จำนวนครั้ง (Visit)',
        'ต้นทุนรวม (บาท)',
        'รายรับรวม (บาท)',
        'กำไรขั้นต้นสุทธิ (บาท)',
        'อัตรากำไร (%)',
        'สถานะกำไร',
        'ต้นทุนปรับแก้เอง (Override)',
      ],
      ...report.items.map((it) => [
        it.icode,
        it.name,
        it.categoryLabel,
        it.units,
        it.unitCost,
        it.unitPrice,
        it.qty,
        it.visitCount,
        it.totalCost,
        it.totalRevenue,
        it.netProfit,
        it.marginPct,
        it.status === 'high_profit'
          ? 'กำไรสูง (>50%)'
          : it.status === 'moderate_profit'
          ? 'กำไรปานกลาง'
          : it.status === 'loss'
          ? 'ขาดทุน'
          : it.status === 'zero_cost'
          ? 'ต้นทุน 0'
          : 'กำไรต่ำ/เท่าทุน',
        it.isCostOverridden ? 'ใช่' : 'ไม่ใช่',
      ]),
    ];
    const wsItems = XLSX.utils.aoa_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsItems, 'รายการยาและบริการ');

    // Sheet 2: Fund Breakdown
    if (report.fundBreakdown && report.fundBreakdown.length > 0) {
      const fundData = [
        ['สรุปต้นทุนและรายรับแยกตามกองทุนสิทธิการรักษา'],
        [''],
        ['สิทธิการรักษา', 'รายรับรวม (บาท)', 'ต้นทุนรวม (บาท)', 'กำไรสุทธิ (บาท)', 'อัตรากำไร (%)', 'จำนวนครั้ง (Visit)'],
        ...report.fundBreakdown.map((f) => [
          f.fundLabel,
          f.totalRevenue,
          f.totalCost,
          f.netProfit,
          f.marginPct,
          f.visitCount,
        ]),
      ];
      const wsFund = XLSX.utils.aoa_to_sheet(fundData);
      XLSX.utils.book_append_sheet(wb, wsFund, 'แยกตามสิทธิ (Fund)');
    }

    // Sheet 3: Facility Breakdown
    if (report.facilityBreakdown && report.facilityBreakdown.length > 0) {
      const facData = [
        ['สรุปต้นทุนและรายรับแยกตามหน่วยบริการในเครือข่าย'],
        [''],
        ['รหัสหน่วยบริการ', 'ชื่อสถานพยาบาล', 'รายรับรวม (บาท)', 'ต้นทุนรวม (บาท)', 'กำไรสุทธิ (บาท)', 'อัตรากำไร (%)', 'จำนวนรายการ', 'จำนวนครั้ง (Visit)'],
        ...report.facilityBreakdown.map((fc) => [
          fc.hospcode,
          fc.name,
          fc.totalRevenue,
          fc.totalCost,
          fc.netProfit,
          fc.marginPct,
          fc.itemCount,
          fc.visitCount,
        ]),
      ];
      const wsFac = XLSX.utils.aoa_to_sheet(facData);
      XLSX.utils.book_append_sheet(wb, wsFac, 'แยกตามหน่วยบริการ');
    }

    // Sheet 4: Monthly Trend
    if (report.monthlyTrend && report.monthlyTrend.length > 0) {
      const monthData = [
        ['แนวโน้มต้นทุนและรายรับรายเดือน'],
        [''],
        ['เดือน', 'รายรับรวม (บาท)', 'ต้นทุนรวม (บาท)', 'กำไรสุทธิ (บาท)', 'อัตรากำไร (%)', 'จำนวนครั้ง (Visit)'],
        ...report.monthlyTrend.map((m) => [
          m.monthLabel,
          m.totalRevenue,
          m.totalCost,
          m.netProfit,
          m.marginPct,
          m.visitCount,
        ]),
      ];
      const wsMonth = XLSX.utils.aoa_to_sheet(monthData);
      XLSX.utils.book_append_sheet(wb, wsMonth, 'แนวโน้มรายเดือน');
    }

    const safeDept = report.department;
    const filename = `UnitCost_Profit_${safeDept}_${report.period.startDate}_${report.period.endDate}.xlsx`;
    XLSX.writeFile(wb, filename);
  };

  const statusCount = (key: StatusFilter) => (report?.items || []).filter(STATUS_TESTS[key]).length;
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const page = Math.min(itemPage, pageCount - 1);
  const sortHead = (field: keyof UnitCostItem, label: string, right = true) => (
    <th className={right ? 'is-right' : undefined} aria-sort={sortBy === field ? (sortOrder === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="rs-sort" onClick={() => { handleSort(field); setItemPage(0); }}>{label}{sortBy === field && (sortOrder === 'asc' ? ' ▲' : ' ▼')}</button>
    </th>
  );
  const tone = (value: number) => (value < 0 ? 'nf-loss' : 'nf-gain');

  return (
    <div className="wp ar-page">
      <WorkHead title="ต้นทุนและกำไรขาดทุนรายหน่วย" subtitle="เทียบต้นทุนกับยอดเรียกเก็บของยาและบริการแต่ละรายการ">
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={!report || loading}>ส่งออก Excel</button>
      </WorkHead>

      <section className="wp-panel" aria-label="ตัวกรอง">
        <div className="wp-toolbar">
          <div className="wp-presets nf-presets" role="group" aria-label="ช่วงวันที่">
            {presets.map((preset) => (
              <button key={preset.label} type="button" aria-pressed={preset.startDate === startDate && preset.endDate === endDate} onClick={() => { setStartDate(preset.startDate); setEndDate(preset.endDate); }}>{preset.label}</button>
            ))}
          </div>
          <div className="wp-dates">
            <input type="date" aria-label="วันที่เริ่ม" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            ถึง
            <input type="date" aria-label="วันที่สิ้นสุด" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          <div className="wp-actions"><button type="button" className="wp-button" onClick={() => void fetchReport()} disabled={loading}>{loading ? 'กำลังคำนวณ...' : 'คำนวณใหม่'}</button></div>
        </div>
        <div className="ar-fields">
          <Field label="แผนก">
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="ttm">แผนไทยและยาสมุนไพร</option>
              <option value="pt">กายภาพบำบัด</option>
              <option value="dental">ทันตกรรม</option>
              <option value="pharmacy">คลังยาทั้งหมด</option>
              <option value="opd_all">ผู้ป่วยนอกทั้งหมด</option>
            </select>
          </Field>
          <Field label="หน่วยบริการ">
            <select value={facility} onChange={(e) => setFacility(e.target.value)}>
              <option value="">{hospital.code} {hospital.name} (แม่ข่าย)</option>
              <option value="cup_all">ทั้งเครือข่าย (รพ. และ {network.units.length} รพ.สต.)</option>
              {network.units.map((unit) => <option key={unit.code} value={unit.code}>{unit.code} {unit.name}</option>)}
            </select>
          </Field>
          <Field label="หมวดรายการ">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">ยาและหัตถการ</option>
              <option value="herbal">ยาสมุนไพร / ยา</option>
              <option value="procedure">ค่าบริการ / หัตถการ</option>
            </select>
          </Field>
          <Field label="สิทธิการรักษา">
            <select value={fund} onChange={(e) => setFund(e.target.value)}>
              <option value="ALL">ทุกสิทธิ</option>
              <option value="UCS">บัตรทอง (UCS)</option>
              <option value="SSS">ประกันสังคม (SSS)</option>
              <option value="OFC">ข้าราชการ / เบิกตรง (OFC)</option>
              <option value="LGO">องค์กรปกครองส่วนท้องถิ่น (LGO)</option>
              <option value="CASH">ชำระเงินเอง / พรบ.</option>
            </select>
          </Field>
        </div>
      </section>

      {error && <Notice tone="danger" title="คำนวณต้นทุนไม่สำเร็จ" detail={error} actions={<button type="button" className="wp-button is-small" onClick={() => void fetchReport()}>ลองใหม่</button>} />}
      {overrideSuccessMsg && <Notice tone="success" title={overrideSuccessMsg} actions={<button type="button" className="wp-button is-small" onClick={() => setOverrideSuccessMsg(null)}>ปิด</button>} />}
      {loading && <p className="wp-panel wp-empty" role="status">กำลังคำนวณต้นทุน...</p>}

      {!loading && report && (
        <>
          <Metrics>
            <Metric label="รายรับที่เรียกเก็บ" value={baht(report.summary.totalRevenue)} unit="บาท" note="จากยอดเรียกเก็บใน HOSxP ไม่ใช่เงินที่ได้รับ" />
            <Metric label="ต้นทุน" value={baht(report.summary.totalCost)} unit="บาท" note="จาก HOSxP หรือค่าที่ตั้งเอง" />
            <Metric label="กำไรขั้นต้น" value={signed(report.summary.netProfit)} unit="บาท" tone={report.summary.netProfit < 0 ? 'danger' : 'neutral'} note={`อัตรากำไร ${formatPercent(report.summary.marginPct)}`} />
            <Metric label="ผู้รับบริการ" value={count(report.summary.totalVisits)} unit="ครั้ง" note={`${count(report.summary.totalQty)} หน่วย จาก ${count(report.summary.itemCount)} รายการ`} />
          </Metrics>
          {report.summary.zeroCostItemCount > 0 && (
            <Notice
              tone="warning"
              title={`${count(report.summary.zeroCostItemCount)} รายการยังไม่มีต้นทุน กำไรจึงสูงกว่าความจริง`}
              detail="ตั้งต้นทุนของรายการเหล่านี้ก่อนนำตัวเลขไปใช้"
              actions={<button type="button" className="wp-button is-small" onClick={() => { setActiveTab('items'); setStatusFilter('zero_cost'); setItemPage(0); }}>ดูรายการ</button>}
            />
          )}

          <ArTabs
            label="มุมมองข้อมูล"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'items', label: 'รายการยาและบริการ' },
              { key: 'funds', label: 'ตามสิทธิ' },
              { key: 'facilities', label: 'ตามหน่วยบริการ' },
              { key: 'monthly', label: 'รายเดือน' },
            ]}
          />

          {activeTab === 'items' && (
            <section className="wp-panel" aria-label="รายการยาและบริการ">
              <CountTabs
                label="กรองตามกำไร"
                value={statusFilter}
                onChange={(key) => { setStatusFilter(key); setItemPage(0); }}
                items={[
                  { key: 'all', label: 'ทั้งหมด', count: statusCount('all') },
                  { key: 'loss', label: 'ขาดทุน', count: statusCount('loss'), tone: 'danger' },
                  { key: 'zero_cost', label: 'ไม่มีต้นทุน', count: statusCount('zero_cost'), tone: 'warning' },
                  { key: 'profit', label: 'มีกำไร', count: statusCount('profit') },
                  { key: 'high_margin', label: 'กำไร 50% ขึ้นไป', count: statusCount('high_margin') },
                ]}
              />
              <div className="wp-toolbar">
                <input type="search" aria-label="ค้นหารายการ" placeholder="รหัสหรือชื่อรายการ" value={searchTerm} onChange={(e) => { setSearchTerm(e.target.value); setItemPage(0); }} />
                <select
                  className="nf-narrow-only"
                  aria-label="เรียงตาม"
                  value={`${sortBy}:${sortOrder}`}
                  onChange={(e) => { const [field, order] = e.target.value.split(':'); setSortBy(field as keyof UnitCostItem); setSortOrder(order as 'asc' | 'desc'); setItemPage(0); }}
                >
                  {!SORT_CHOICES.some((choice) => choice.value === `${sortBy}:${sortOrder}`) && <option value={`${sortBy}:${sortOrder}`}>เรียงตามหัวตาราง</option>}
                  {SORT_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                </select>
              </div>
              <div className="wp-listbar"><strong>{count(filteredItems.length)} รายการ</strong><span>จำนวนเงินเป็นบาท</span></div>
              {filteredItems.length === 0 ? <p className="wp-empty">ไม่พบรายการตามเงื่อนไขนี้</p> : (
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        {sortHead('name', 'รายการ', false)}
                        {sortHead('unitCost', 'ทุน/หน่วย')}
                        {sortHead('unitPrice', 'ราคา/หน่วย')}
                        {sortHead('qty', 'ปริมาณ')}
                        {sortHead('totalCost', 'ต้นทุนรวม')}
                        {sortHead('totalRevenue', 'รายรับรวม')}
                        {sortHead('netProfit', 'กำไร')}
                        {sortHead('marginPct', 'อัตรากำไร')}
                        <th>สถานะ</th>
                        <th>จัดการ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item) => (
                        <tr key={item.icode}>
                          <td data-label="รายการ" className="is-name"><strong>{item.name}</strong><small>{item.icode} · {item.categoryLabel}</small></td>
                          <td data-label="ทุน/หน่วย" className="is-right"><span>{baht(item.unitCost)}</span>{item.isCostOverridden && <small>ตั้งเอง</small>}</td>
                          <td data-label="ราคา/หน่วย" className="is-right">{baht(item.unitPrice)}</td>
                          <td data-label="ปริมาณ" className="is-right">{count(item.qty)} {item.units}</td>
                          <td data-label="ต้นทุนรวม" className="is-right">{baht(item.totalCost)}</td>
                          <td data-label="รายรับรวม" className="is-right">{baht(item.totalRevenue)}</td>
                          <td data-label="กำไร" className="is-right"><span className={tone(item.netProfit)}>{signed(item.netProfit)}</span></td>
                          <td data-label="อัตรากำไร" className="is-right"><span className={tone(item.marginPct)}>{formatPercent(item.marginPct)}</span></td>
                          <td data-label="สถานะ" className="is-nowrap"><Pill tone={STATUS_PILLS[item.status].tone}>{STATUS_PILLS[item.status].label}</Pill></td>
                          <td data-label="จัดการ">
                            <div className="wp-actions nf-row-actions">
                              <button type="button" className="wp-button is-small" aria-label={`ตั้งต้นทุน ${item.name}`} onClick={() => handleOpenEditCost(item)}>ตั้งต้นทุน</button>
                              <button type="button" className="wp-button is-small" aria-label={`ดูรายคนของ ${item.name} ${count(item.visitCount)} ครั้ง`} onClick={() => void handleOpenDrilldown(item)}>รายคน ({count(item.visitCount)})</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pager page={page} pageCount={pageCount} setPage={setItemPage} />
            </section>
          )}

          {activeTab === 'funds' && <ProfitTable title="กำไรขาดทุนตามสิทธิ" first="สิทธิ" rows={report.fundBreakdown.map((f) => ({ ...f, key: f.fund, label: f.fundLabel, sub: f.fund }))} />}
          {activeTab === 'facilities' && <ProfitTable title="กำไรขาดทุนตามหน่วยบริการ" first="หน่วยบริการ" withItems rows={report.facilityBreakdown.map((fac) => ({ ...fac, key: fac.hospcode, label: fac.name, sub: fac.hospcode }))} />}
          {activeTab === 'monthly' && <ProfitTable title="กำไรขาดทุนรายเดือน" first="เดือน" rows={report.monthlyTrend.map((m) => ({ ...m, key: m.month, label: m.monthLabel }))} />}
        </>
      )}

      {editModalItem && (
        <RsDialog
          title="ตั้งต้นทุนต่อหน่วย"
          subtitle={`${editModalItem.name} (${editModalItem.icode})`}
          size="small"
          closeLabel="ยกเลิก"
          closeDisabled={overrideSaving}
          closeOnBackdrop={false}
          onClose={() => setEditModalItem(null)}
          footer={<button type="submit" form="unit-cost-form" className="wp-button is-primary" disabled={overrideSaving}>{overrideSaving ? 'กำลังบันทึก...' : 'บันทึกต้นทุน'}</button>}
        >
          {overrideError && <Notice tone="danger" title={overrideError} />}
          <dl className="rs-facts">
            <div><dt>หมวด</dt><dd>{editModalItem.categoryLabel}</dd></div>
            <div><dt>ราคาขายต่อหน่วย</dt><dd>{baht(editModalItem.unitPrice)} บาท</dd></div>
            <div><dt>ต้นทุนที่ใช้อยู่</dt><dd>{baht(editModalItem.unitCost)} บาท{editModalItem.isCostOverridden && ' (ตั้งเอง)'}</dd></div>
          </dl>
          <form id="unit-cost-form" className="ar-stack nf-form" onSubmit={handleSaveCostOverride}>
            <Field label="ต้นทุนใหม่ต่อหน่วย (บาท)"><input type="number" step="0.01" min="0" required value={overrideCostInput} onChange={(e) => setOverrideCostInput(e.target.value)} /></Field>
            <Field label="ที่มาของต้นทุน (ไม่บังคับ)"><input type="text" value={overrideNoteInput} onChange={(e) => setOverrideNoteInput(e.target.value)} /></Field>
          </form>
          <p className="rs-note">ใช้คำนวณในหน้านี้ทุกช่วงวันที่ ไม่แก้ต้นทุนใน HOSxP</p>
        </RsDialog>
      )}

      {drillModalItem && (
        <RsDialog title={drillModalItem.name} subtitle={`${drillModalItem.icode} · วันที่ ${startDate} ถึง ${endDate}`} size="wide" onClose={() => setDrillModalItem(null)}>
          {drillLoading ? <p className="wp-empty rs-flat" role="status">กำลังโหลดรายการ...</p> : drillError ? (
            <Notice tone="danger" title="โหลดรายการไม่สำเร็จ" detail={drillError} actions={<button type="button" className="wp-button is-small" onClick={() => void handleOpenDrilldown(drillModalItem)}>ลองใหม่</button>} />
          ) : drillRows.length === 0 ? <p className="wp-empty rs-flat">ไม่พบผู้รับบริการในช่วงนี้</p> : (
            <section className="wp-panel" aria-label="ผู้รับบริการ">
              <div className="wp-listbar"><strong>{count(drillRows.length)} รายการล่าสุด</strong><span>แสดงไม่เกิน 150 รายการ จำนวนเงินเป็นบาท</span></div>
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead><tr><th>วันที่</th><th>ผู้ป่วย</th><th>สิทธิ</th><th className="is-right">จำนวน</th><th className="is-right">ทุน/หน่วย</th><th className="is-right">ราคา/หน่วย</th><th className="is-right">เรียกเก็บ</th><th className="is-right">กำไร</th></tr></thead>
                  <tbody>
                    {drillRows.map((r, idx) => (
                      <tr key={`${r.vn}-${idx}`}>
                        <td data-label="วันที่" className="is-nowrap">{r.vstdate}</td>
                        <td data-label="ผู้ป่วย" className="is-name"><span>{r.patient_name}</span><small>HN {r.hn} · VN {r.vn}</small></td>
                        <td data-label="สิทธิ"><span>{r.pttype_name}</span><small>{r.fund} · {r.pttype}</small></td>
                        <td data-label="จำนวน" className="is-right">{count(r.qty)}</td>
                        <td data-label="ทุน/หน่วย" className="is-right">{baht(r.unit_cost)}</td>
                        <td data-label="ราคา/หน่วย" className="is-right">{baht(r.unit_price)}</td>
                        <td data-label="เรียกเก็บ" className="is-right">{baht(r.sum_price)}</td>
                        <td data-label="กำไร" className="is-right"><span className={tone(r.net_profit)}>{signed(r.net_profit)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </RsDialog>
      )}
    </div>
  );
};

export default UnitCostProfitPage;
