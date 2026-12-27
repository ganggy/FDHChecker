import React, { useState } from 'react';
import type { CheckRecord } from '../mockData';
import { useHOSxPData } from '../hooks/useHOSxPData';
import { CheckTable } from '../components/CheckTable';
import { DetailModal } from '../components/DetailModal';
import { IssuesPanel } from '../components/IssuesPanel';
import { FundSummaryBar } from '../components/FundSummaryBar';
import { CountTabs, DateRangePicker, Field, Filters, Notice, Pager, WorkHead } from '../components/WorkPage';
import { usePager } from '../hooks/usePager';
import * as XLSX from 'xlsx';
import { evaluateBillingLogic } from '../utils/billingUtils';
import { formatLocalDateInput, formatLocalDateStamp } from '../utils/dateUtils';
import { consumeDashboardNavigation } from '../utils/navigationState';

export const StaffPage: React.FC = () => {
  const [selectedFund, setSelectedFund] = useState<string>('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [uucFilter, setUucFilter] = useState<'all' | 'UUC1' | 'UUC2'>('all');
  const [specialFilter, setSpecialFilter] = useState<'all' | 'special_only'>('all');
  const [opdAuditFilter, setOpdAuditFilter] = useState<'all' | 'blocking' | 'review' | 'clear'>('all');
  const [selectedRecord, setSelectedRecord] = useState<CheckRecord | null>(null);
  const [dashboardContextItems, setDashboardContextItems] = useState<string[]>([]);

  const todayStr = formatLocalDateInput();
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);

  React.useEffect(() => {
    const incoming = consumeDashboardNavigation('staff');
    if (!incoming) return;

    if (incoming.startDate) setStartDate(incoming.startDate);
    if (incoming.endDate) setEndDate(incoming.endDate);
    if (incoming.staff?.statusFilter) setStatusFilter(incoming.staff.statusFilter);
    if (incoming.staff?.uucFilter) setUucFilter(incoming.staff.uucFilter);
    if (incoming.staff?.specialFilter) setSpecialFilter(incoming.staff.specialFilter);
    if (incoming.staff?.selectedFund !== undefined) setSelectedFund(incoming.staff.selectedFund);
    if (incoming.staff?.search !== undefined) setSearch(incoming.staff.search);

    const noteParts: string[] = [];
    if (incoming.contextLabel) noteParts.push(incoming.contextLabel);
    if (incoming.startDate || incoming.endDate) {
      noteParts.push(`ช่วงวันที่ ${incoming.startDate || todayStr} ถึง ${incoming.endDate || todayStr}`);
    }
    if (incoming.staff?.statusFilter && incoming.staff.statusFilter !== 'all') {
      noteParts.push(`สถานะ ${incoming.staff.statusFilter === 'complete' ? 'พร้อมส่ง' : 'รอแก้ไข'}`);
    }
    if (incoming.staff?.uucFilter && incoming.staff.uucFilter !== 'all') {
      noteParts.push(`กลุ่ม ${incoming.staff.uucFilter}`);
    }
    if (incoming.staff?.specialFilter === 'special_only') {
      noteParts.push('เฉพาะสิทธิ์พิเศษ');
    }
    if (incoming.staff?.selectedFund) {
      noteParts.push(`สิทธิ์ ${incoming.staff.selectedFund}`);
    }
    if (incoming.staff?.search) {
      noteParts.push(`ค้นหา ${incoming.staff.search}`);
    }
    setDashboardContextItems(noteParts);
  }, [todayStr]);

  // ดึงข้อมูลทั้งหมดตามช่วงวันที่ (ไม่กรอง fund ฝั่ง server)
  const { data, totalFromDB, loaded, loading, error, refresh } = useHOSxPData({
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  });

  // ตัวเลือกสิทธิ์จากข้อมูลจริงที่ดึงมาได้
  const availableFunds = React.useMemo(() => {
    const counts = new Map<string, number>();
    data.forEach(({ fund }) => { if (fund) counts.set(fund, (counts.get(fund) || 0) + 1); });
    return Array.from(counts, ([fund, count]) => ({ fund, count })).sort((a, b) => a.fund.localeCompare(b.fund, 'th'));
  }, [data]);

  // กรองข้อมูล client-side
  let filtered = selectedFund ? data.filter(item => item.fund === selectedFund) : data;

  if (search) {
    filtered = filtered.filter(item =>
      item.hn.includes(search) ||
      item.patientName.toLowerCase().includes(search.toLowerCase())
    );
  }

  if (uucFilter !== 'all') {
    filtered = filtered.filter(item => {
      const logic = evaluateBillingLogic(item);
      return uucFilter === 'UUC1' ? logic.isUUC1 : !logic.isUUC1;
    });
  }

  if (specialFilter === 'special_only') {
    filtered = filtered.filter(item => {
      const logic = evaluateBillingLogic(item);
      return logic.incompleteFund || logic.specialFundNotes.length > 0;
    });
  }

  // จำนวนบนแท็บสถานะต้องนับก่อนกรองสถานะ ไม่เช่นนั้นแท็บที่ไม่ได้เลือกจะเป็น 0
  const anyStatus = opdAuditFilter === 'all' ? filtered : filtered.filter(item => item.opd_pre_audit?.status === opdAuditFilter);

  if (statusFilter === 'complete') {
    filtered = filtered.filter(item => item.status === 'ready');
  } else if (statusFilter === 'incomplete') {
    filtered = filtered.filter(item => item.status === 'pending');
  }

  const opdAuditCounts = filtered.reduce((counts, item) => {
    const status = item.opd_pre_audit?.status;
    if (status) counts[status] += 1;
    return counts;
  }, { blocking: 0, review: 0, clear: 0 });

  if (opdAuditFilter !== 'all') {
    filtered = filtered.filter(item => item.opd_pre_audit?.status === opdAuditFilter);
  }

  // เปลี่ยนวันที่ → ล้างสิทธิ์ที่เลือก เพราะวันใหม่อาจไม่มีสิทธิ์นั้น
  const handleRangeChange = (range: { startDate: string; endDate: string }) => {
    setStartDate(range.startDate);
    setEndDate(range.endDate);
    setSelectedFund('');
  };

  const billableValue = filtered.filter(r => (r as any).isBillable).reduce((sum, r) => sum + r.price, 0);
  const nonBillableValue = filtered.filter(r => !(r as any).isBillable).reduce((sum, r) => sum + r.price, 0);
  const totalValue = filtered.reduce((sum, r) => sum + r.price, 0);

  // Export CSV
  const handleExportCSV = () => {
    const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const headers = ['#', 'VN', 'HN', 'ชื่อผู้ป่วย', 'สิทธิ์', 'ECLAIM', 'สถานะ FDH', 'วันที่รับบริการ', 'เวลารับบริการ', 'ประเภท', 'DIAG', 'สถานะกองทุน', 'OPD Pre-audit', 'รหัสที่พบ', 'รายละเอียด OPD Pre-audit', 'สถานะข้อมูล', 'ราคา (บาท)'].map(csvCell).join(',');
    const rows = filtered.map((item, index) => {
      const logic = evaluateBillingLogic(item);
      const eclaimCode = String(item.pttype_eclaim_id || '').trim();
      const eclaimName = String(item.pttype_eclaim_name || '').trim();
      const eclaimLabel = eclaimCode
        ? `${eclaimCode}${eclaimName ? `: ${eclaimName}` : ''}`
        : '-';
      const fdhLabel = item.fdh_status_label
        || (item.has_close ? 'ปิดสิทธิแล้ว (EP)' : item.has_authen ? 'มี Authen (PP)' : 'ยังไม่มีสถานะ FDH');
      const opdAudit = item.opd_pre_audit;
      return [
        index + 1,
        item.vn || '-',
        item.hn,
        item.patientName,
        item.fund || item.hipdata_code,
        eclaimLabel,
        fdhLabel,
        item.serviceDate,
        item.serviceTime || '',
        item.serviceType,
        item.pdx || item.main_diag || '-',
        logic.isUUC1 ? 'UUC1' : 'UUC2',
        opdAudit ? (opdAudit.status === 'clear' ? 'ผ่าน' : opdAudit.status === 'blocking' ? 'ห้ามส่ง' : 'ควรตรวจ') : '-',
        opdAudit?.findings.map(finding => finding.code).join(' | ') || '-',
        opdAudit?.findings.map(finding => `${finding.code}: ${finding.message}`).join(' | ') || '-',
        item.status === 'ready' ? 'พร้อมส่ง' : item.status === 'pending' ? 'รอแก้ไข' : 'ไม่ส่ง',
        item.price
      ].map(csvCell).join(',')
    });
    const csv = [headers, ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `fund-check-${formatLocalDateStamp()}.csv`;
    link.click();
  };

  const handleExportExcel = () => {
    const dataForExcel = filtered.map((item, index) => {
      const logic = evaluateBillingLogic(item);
      const eclaimCode = String(item.pttype_eclaim_id || '').trim();
      const eclaimName = String(item.pttype_eclaim_name || '').trim();
      const eclaimLabel = eclaimCode
        ? `${eclaimCode}${eclaimName ? `: ${eclaimName}` : ''}`
        : '-';
      const fdhLabel = item.fdh_status_label
        || (item.has_close ? 'ปิดสิทธิแล้ว (EP)' : item.has_authen ? 'มี Authen (PP)' : 'ยังไม่มีสถานะ FDH');
      const opdAudit = item.opd_pre_audit;
      return {
        '#': index + 1,
        'VN': item.vn || '-',
        'HN': item.hn,
        'ชื่อผู้ป่วย': item.patientName,
        'สิทธิ์': item.fund || item.hipdata_code,
        'ECLAIM': eclaimLabel,
        'สถานะ FDH': fdhLabel,
        'วันที่รับบริการ': item.serviceDate,
        'เวลารับบริการ': item.serviceTime || '',
        'ประเภท': item.serviceType,
        'DIAG': item.pdx || item.main_diag || '-',
        'สถานะกองทุน': logic.isUUC1 ? 'UUC1' : 'UUC2',
        'OPD Pre-audit': opdAudit ? (opdAudit.status === 'clear' ? 'ผ่าน' : opdAudit.status === 'blocking' ? 'ห้ามส่ง' : 'ควรตรวจ') : '-',
        'รหัสที่พบ': opdAudit?.findings.map(finding => finding.code).join(' | ') || '-',
        'รายละเอียด OPD Pre-audit': opdAudit?.findings.map(finding => `${finding.code}: ${finding.message}`).join(' | ') || '-',
        'สถานะข้อมูล': item.status === 'ready' ? 'พร้อมส่ง' : item.status === 'pending' ? 'รอแก้ไข' : 'ไม่ส่ง',
        'ราคา (บาท)': item.price
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "FDH Data");

    // Auto-size columns slightly
    const colWidths = [
      { wch: 5 }, { wch: 15 }, { wch: 12 }, { wch: 30 },
      { wch: 12 }, { wch: 24 }, { wch: 15 }, { wch: 15 },
      { wch: 12 }, { wch: 10 }, { wch: 15 }, { wch: 12 },
      { wch: 16 }, { wch: 28 }, { wch: 48 }, { wch: 14 }, { wch: 12 }
    ];
    worksheet['!cols'] = colWidths;

    XLSX.writeFile(workbook, `fund-check-${formatLocalDateStamp()}.xlsx`);
  };

  const pager = usePager(filtered, [startDate, endDate, selectedFund, search, statusFilter, uucFilter, specialFilter, opdAuditFilter].join('|'));

  return (
    <div className="page-container wp">
      <WorkHead title="รายการผู้ป่วยนอก (OPD)" subtitle="ตรวจความครบถ้วนของข้อมูลก่อนส่งเบิก กดที่แถวเพื่อดูรายละเอียด">
        <button type="button" className="wp-button" onClick={handleExportCSV} disabled={loading || filtered.length === 0}>CSV</button>
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={loading || filtered.length === 0}>Excel</button>
      </WorkHead>

      {dashboardContextItems.length > 0 && (
        <Notice
          title="เปิดมาจากแดชบอร์ดผู้บริหาร"
          detail={dashboardContextItems.join(' · ')}
          actions={<button type="button" className="wp-button is-small" onClick={() => setDashboardContextItems([])}>ซ่อน</button>}
        />
      )}

      <div className="wp-panel">
        <div className="wp-toolbar">
          <DateRangePicker startDate={startDate} endDate={endDate} onChange={handleRangeChange} />
          <div className="wp-actions">
            <button type="button" className="wp-button is-primary" onClick={refresh} disabled={loading}>
              {loading ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูลใหม่'}
            </button>
          </div>
        </div>
        <Filters activeCount={[selectedFund !== '', uucFilter !== 'all', specialFilter !== 'all', opdAuditFilter !== 'all'].filter(Boolean).length}>
          <Field label="ค้นหา HN / ชื่อ">
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field label="สิทธิ์">
            <select value={selectedFund} onChange={(event) => setSelectedFund(event.target.value)}>
              <option value="">ทุกสิทธิ์ ({(totalFromDB > 0 ? totalFromDB : data.length).toLocaleString()})</option>
              {availableFunds.map(({ fund, count }) => <option key={fund} value={fund}>{fund} ({count.toLocaleString()})</option>)}
            </select>
          </Field>
          <Field label="ประเภทกองทุน (UUC)">
            <select value={uucFilter} onChange={(event) => setUucFilter(event.target.value as typeof uucFilter)}>
              <option value="all">ทั้งหมด</option>
              <option value="UUC1">UUC1 (เบิกได้)</option>
              <option value="UUC2">UUC2 (ไม่เบิก)</option>
            </select>
          </Field>
          <Field label="สิทธิ์พิเศษ">
            <select value={specialFilter} onChange={(event) => setSpecialFilter(event.target.value as typeof specialFilter)}>
              <option value="all">ทั้งหมด</option>
              <option value="special_only">ตรวจสอบสิทธิ์พิเศษ</option>
            </select>
          </Field>
          <Field label="OPD Pre-audit">
            <select value={opdAuditFilter} onChange={(event) => setOpdAuditFilter(event.target.value as typeof opdAuditFilter)}>
              <option value="all">ทั้งหมด</option>
              <option value="blocking">ห้ามส่ง ({opdAuditCounts.blocking.toLocaleString()})</option>
              <option value="review">ควรตรวจ ({opdAuditCounts.review.toLocaleString()})</option>
              <option value="clear">ผ่านกฎ OPD ({opdAuditCounts.clear.toLocaleString()})</option>
            </select>
          </Field>
        </Filters>
      </div>

      {error && !loading && <Notice tone="danger" title="ดึงข้อมูลไม่สำเร็จ" detail={error} />}

      {!loading && data.length > 0 && (
        <FundSummaryBar data={data} selectedFund={selectedFund} onSelectFund={setSelectedFund} />
      )}

      {!loading && filtered.length > 0 && <IssuesPanel items={filtered} />}

      <div className="wp-panel">
        {loading ? (
          <div className="loading-container">
            <div className="spinner" />
            <span>กำลังโหลดข้อมูลและประมวลผล OPD Pre-audit...</span>
          </div>
        ) : (
          <>
            <CountTabs
              label="สถานะข้อมูล"
              value={statusFilter}
              onChange={setStatusFilter}
              items={[
                { key: 'all', label: 'ทั้งหมด', count: anyStatus.length },
                { key: 'complete', label: 'พร้อมส่งเบิก', count: anyStatus.filter((item) => item.status === 'ready').length },
                { key: 'incomplete', label: 'รอแก้ไข', count: anyStatus.filter((item) => item.status === 'pending').length, tone: 'warning' },
              ]}
            />
            <div className="wp-listbar">
              <div>
                แสดง <strong>{filtered.length.toLocaleString()}</strong> จาก <strong>{data.length.toLocaleString()}</strong> รายการ
                {totalFromDB > data.length && ` (ฐานข้อมูลมี ${totalFromDB.toLocaleString()})`}
              </div>
              <div className="wp-facts">
                <span>OPD ห้ามส่ง <strong>{opdAuditCounts.blocking.toLocaleString()}</strong></span>
                <span>ควรตรวจ <strong>{opdAuditCounts.review.toLocaleString()}</strong></span>
                <span>ผ่าน <strong>{opdAuditCounts.clear.toLocaleString()}</strong></span>
                <span>ประสงค์เบิก <strong>{billableValue.toLocaleString()}</strong> บาท</span>
                <span>ไม่ประสงค์เบิก <strong>{nonBillableValue.toLocaleString()}</strong> บาท</span>
                <span>รวม <strong>{totalValue.toLocaleString()}</strong> บาท</span>
              </div>
            </div>
            {filtered.length > 0 ? (
              <>
                <CheckTable items={pager.pageRows} startIndex={pager.offset} onRowClick={setSelectedRecord} />
                <Pager {...pager} />
              </>
            ) : (
              <div className="wp-empty">
                {!loaded ? 'ยังไม่มีข้อมูลของช่วงวันที่นี้ ตรวจวันที่แล้วกด “ดึงข้อมูลใหม่”' : data.length === 0 ? 'ไม่มีข้อมูลในช่วงวันที่นี้ ลองเลือกวันที่อื่น' : 'ไม่พบรายการ ลองปรับตัวกรองใหม่'}
              </div>
            )}
          </>
        )}
      </div>

      <DetailModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />
    </div>
  );
};
