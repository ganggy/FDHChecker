import { bangkokDate } from '../utils/dateUtils';
import { useHospitalProfile } from '../hooks/useHospitalProfile';
import { hosxpCostAfterPpfs, ppfsCostOf, ppfsUrlOf } from '../utils/ppfsCost';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { NetworkNav, OfflineNotice, SearchBox } from '../components/NetworkFinanceParts';
import { Progress, RsDialog } from '../components/RepStmParts';
import { Field, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { baht, count, minus } from '../utils/networkFinance';

interface HsubHospitalSummary {
  hcode: string;
  hospital_name: string;
  record_count: number;
  claim_total: number;
  hc_drug_total: number;
  ae_total: number;
  ae_drug_total: number;
  inst_total: number;
  pp_total: number;
  fs_total: number;
  op_total: number;
  ip_total: number;
  dmis_total: number;
  palliative_total: number;
  total_paid: number;
}

interface HsubFundCategorySummary {
  category_key: string;
  category_name: string;
  description: string;
  moph_account_suggested: string;
  moph_desc_suggested: string;
  record_count: number;
  total_amount: number;
  percentage: number;
}

interface HsubEbudgetMatchRow {
  rep: string;
  hsub_record_count: number;
  hsub_total_paid: number;
  hsub_hcodes: string[];
  hsub_fund_tags: string[];
  ebudget_matched: boolean;
  match_type: 'exact_rep' | 'fiscal_group' | 'unmatched';
  ebudget_batch_no?: string;
  ebudget_ref_doc_no?: string;
  ebudget_fund_name?: string;
  ebudget_moph_id?: string;
  ebudget_moph_desc?: string;
  ebudget_net_total?: number;
  ebudget_posting_date?: string;
  explanation: string;
}

interface HsubDashboardSummary {
  total_files: number;
  total_records: number;
  total_claim: number;
  total_paid: number;
  hospital_count: number;
  hospitals: HsubHospitalSummary[];
  fund_categories: HsubFundCategorySummary[];
  ebudget_matches: HsubEbudgetMatchRow[];
  latest_import_date?: string;
}

interface HsubPaymentItem {
  id?: number;
  filename: string;
  rep: string;
  item_no?: number | null;
  tran_id: string;
  hn?: string | null;
  an?: string | null;
  pid?: string | null;
  patient_name?: string | null;
  service_date?: string | null;
  discharge_date?: string | null;
  maininscl?: string | null;
  projcode?: string | null;
  hcode: string;
  claim_amt: number;
  hc_drug: number;
  ae_amt: number;
  ae_drug: number;
  inst_amt: number;
  pp_amt: number;
  fs_amt: number;
  total_paid: number;
  section_type: 'normal' | 'appeal';
}

export const HsubPaymentReconcilePage: React.FC = () => {
  const { hospital, network } = useHospitalProfile();
  const [summary, setSummary] = useState<HsubDashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [importResult, setImportResult] = useState<{ title: string; detail?: string; imported: number; errors: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // File upload & drag-drop state
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    filename: string;
    percentage: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [showServerModal, setShowServerModal] = useState<boolean>(false);
  const [serverPath, setServerPath] = useState<string>('D:\\hsub');

  // Tabs: 'hospitals' | 'settlement' | 'ebudget' | 'transactions'
  const [activeTab, setActiveTab] = useState<'hospitals' | 'settlement' | 'ebudget' | 'transactions'>('hospitals');

  // Filters
  const [selectedHcode, setSelectedHcode] = useState<string>('all');
  const [selectedRep, setSelectedRep] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Transactions pagination
  const [transactions, setTransactions] = useState<HsubPaymentItem[]>([]);
  const [txTotal, setTxTotal] = useState<number>(0);
  const [txPage, setTxPage] = useState<number>(1);
  const [txLimit] = useState<number>(50);
  const [txLoading, setTxLoading] = useState<boolean>(false);
  const [txError, setTxError] = useState<string | null>(null);
  // ทุนยาจาก รพ.สต. ต้องรู้ว่าอ่านครบหรือไม่ เพราะแห่งที่อ่านไม่ได้จะมีทุนเป็น 0
  const [herbal, setHerbal] = useState<{
    ready: boolean;
    failed: boolean;
    period: string;
    units: Array<{ pcu_code: string; pcu_name: string; is_online: boolean; total_drug_cost: number; item_breakdown?: Array<{ herbal_id: number; total_cost: number }> }>;
  }>({ ready: false, failed: false, period: '', units: [] });

  // Load summary
  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedHcode !== 'all') params.append('hcode', selectedHcode);
      if (selectedRep !== 'all') params.append('rep', selectedRep);

      const res = await fetch(`/api/hsub/summary?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลสรุปพึงจ่าย รพ.สต. ได้');
      }
      setSummary(json.data);

      // Fetch herbal costs from HOSxP PCU
      setHerbal({ ready: false, failed: false, period: '', units: [] });
      try {
        const resHerbal = await fetch('/api/pcu-herbal/summary');
        const jsonHerbal = await resHerbal.json();
        if (!jsonHerbal.success || !jsonHerbal.data?.pcus) throw new Error(jsonHerbal.error || 'ไม่มีข้อมูลทุนยา');
        const { period, pcus } = jsonHerbal.data;
        setHerbal({ ready: true, failed: false, period: period?.startDate ? `${period.startDate} ถึง ${period.endDate}` : '', units: pcus });
      } catch (err) {
        console.warn('Herbal cost summary skipped', err);
        setHerbal({ ready: true, failed: true, period: '', units: [] });
      }
    } catch (err: any) {
      setSummary(null);
      setError(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setLoading(false);
    }
  }, [selectedHcode, selectedRep]);

  // Load transactions
  const loadTransactions = useCallback(async () => {
    setTxLoading(true);
    setTxError(null);
    try {
      const params = new URLSearchParams({
        page: String(txPage),
        limit: String(txLimit),
      });
      if (selectedHcode !== 'all') params.append('hcode', selectedHcode);
      if (selectedRep !== 'all') params.append('rep', selectedRep);
      if (searchQuery.trim()) params.append('search', searchQuery.trim());

      const res = await fetch(`/api/hsub/transactions?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'โหลดรายการไม่สำเร็จ');
      setTransactions(json.data.rows || []);
      setTxTotal(json.data.total || 0);
    } catch (err) {
      console.error('Error loading transactions:', err);
      setTransactions([]);
      setTxTotal(0);
      setTxError(err instanceof Error ? err.message : 'โหลดรายการไม่สำเร็จ');
    } finally {
      setTxLoading(false);
    }
  }, [txPage, txLimit, selectedHcode, selectedRep, searchQuery]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (activeTab === 'transactions') {
      loadTransactions();
    }
  }, [activeTab, loadTransactions]);

  // Client-side Excel File Processing
  const processFiles = async (files: File[]) => {
    // ลากไฟล์มาวางซ้ำระหว่างนำเข้าต้องไม่เริ่มรอบใหม่ซ้อน
    if (importing) return;
    const excelFiles = files.filter((f) => {
      const name = f.name.toLowerCase();
      return name.endsWith('.xls') || name.endsWith('.xlsx') || name.endsWith('.csv');
    });

    if (excelFiles.length === 0) {
      setError('กรุณาเลือกไฟล์ Excel หรือ CSV (.xls, .xlsx, .csv)');
      return;
    }

    setImporting(true);
    setError(null);
    setImportResult(null);

    let totalImported = 0;
    let totalRecords = 0;
    let totalPaid = 0;
    const errors: string[] = [];

    for (let i = 0; i < excelFiles.length; i++) {
      const file = excelFiles[i];
      const percent = Math.round(((i + 1) / excelFiles.length) * 100);
      setUploadProgress({
        current: i + 1,
        total: excelFiles.length,
        filename: file.name,
        percentage: percent,
      });

      try {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const targetSheetName = workbook.SheetNames.find(s => s.includes('รายละเอียด(ข้อมูลปกติ)') || s.includes('รายละเอียด') || s.includes('รายงานพึงจ่าย') || s.includes('Sheet1')) || workbook.SheetNames[0];
        if (!targetSheetName) {
          throw new Error('ไม่พบแผ่นงาน (Sheet) ในไฟล์');
        }
        const sheet = workbook.Sheets[targetSheetName];
        const rawData = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }) as any[][];

        const res = await fetch('/api/hsub/import-raw', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            data: rawData,
          }),
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || 'นำเข้าไม่สำเร็จ');
        }

        const d = json.data;
        totalImported += d.imported_files || 1;
        totalRecords += d.total_records || 0;
        totalPaid += d.total_paid || 0;
      } catch (err: any) {
        errors.push(`${file.name}: ${err.message}`);
      }
    }

    setUploadProgress(null);
    setImporting(false);

    setImportResult({
      title: totalImported > 0 ? `นำเข้าแล้ว ${totalImported} จาก ${excelFiles.length} ไฟล์` : 'นำเข้าไม่สำเร็จ',
      detail: totalImported > 0 ? `${count(totalRecords)} รายการ ยอดพึงจ่าย ${baht(totalPaid)} บาท` : undefined,
      imported: totalImported,
      errors,
    });

    await loadSummary();
    if (activeTab === 'transactions') {
      await loadTransactions();
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      processFiles(files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const files = Array.from(e.dataTransfer.files);
      processFiles(files);
    }
  };

  // Handle Import from server directory
  const handleImportDir = async () => {
    if (importing) return;
    setImporting(true);
    setImportResult(null);
    setError(null);
    setShowServerModal(false);
    try {
      const res = await fetch('/api/hsub/import-dir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: serverPath.trim() || 'D:\\hsub' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'นำเข้าไฟล์ล้มเหลว');
      }
      const d = json.data;
      setImportResult({
        title: `นำเข้าแล้ว ${d.imported_files} จาก ${d.total_files} ไฟล์`,
        detail: `${count(d.total_records)} รายการ ยอดพึงจ่าย ${baht(d.total_paid)} บาท`,
        imported: d.imported_files,
        errors: d.imported_files < d.total_files ? [`มี ${d.total_files - d.imported_files} ไฟล์ที่ไม่ได้นำเข้า`] : [],
      });
      await loadSummary();
      if (activeTab === 'transactions') {
        await loadTransactions();
      }
    } catch (err: any) {
      setError(err.message || 'นำเข้าข้อมูลไม่สำเร็จ');
    } finally {
      setImporting(false);
    }
  };


  // Export Excel
  const handleExportExcel = () => {
    if (!summary) return;
    const wb = XLSX.utils.book_new();

    // 1. Sheet สรุปจัดสรร รพ.สต.
    const hospData = summary.hospitals.map((h) => ({
      'รหัส รพ.สต.': h.hcode,
      'ชื่อหน่วยบริการ': h.hospital_name,
      'จำนวนรายการ': h.record_count,
      'ยอดเรียกเก็บ (บาท)': h.claim_total,
      'ค่ายา Home Care (บาท)': h.hc_drug_total,
      'อุบัติเหตุฉุกเฉิน AE (บาท)': h.ae_total,
      'ยาฉุกเฉิน AE (บาท)': h.ae_drug_total,
      'อุปกรณ์ INST (บาท)': h.inst_total,
      'ส่งเสริม PP (บาท)': h.pp_total,
      'ยอดชดเชยสุทธิ (บาท)': h.total_paid,
      'สัดส่วน (%)': summary.total_paid > 0 ? Number(((h.total_paid / summary.total_paid) * 100).toFixed(2)) : 0,
    }));
    const wsHosp = XLSX.utils.json_to_sheet(hospData);
    XLSX.utils.book_append_sheet(wb, wsHosp, 'สรุปจัดสรร รพ.สต.');

    // 2. Sheet เทียบหมวดเงิน e-Budget
    const matchData = summary.ebudget_matches.map((m) => ({
      'เลขหนังสือ REP': m.rep,
      'จำนวนรายการ': m.hsub_record_count,
      'ยอดพึงจ่าย H-Sub': m.hsub_total_paid,
      'รพ.สต. ที่ได้รับ': m.hsub_hcodes.join(', '),
      'หมวดเงินในรายงาน': m.hsub_fund_tags.join(', '),
      'สถานะจับคู่': m.match_type === 'exact_rep' ? 'ตรงตัวใน e-Budget' : m.match_type === 'fiscal_group' ? 'งวดโอนงบเหมาจ่าย' : 'งบปฐมภูมิ/รอโอน',
      'Batch e-Budget': m.ebudget_batch_no || '-',
      'Ref Doc e-Budget': m.ebudget_ref_doc_no || '-',
      'กองทุน e-Budget': m.ebudget_fund_name || '-',
      'รหัสบัญชี สธ.': m.ebudget_moph_id || '-',
      'ชื่อบัญชี สธ.': m.ebudget_moph_desc || '-',
      'คำอธิบาย': m.explanation,
    }));
    const wsMatch = XLSX.utils.json_to_sheet(matchData);
    XLSX.utils.book_append_sheet(wb, wsMatch, 'เทียบ e-Budget');

    // 3. Sheet หมวดเงิน
    const fundData = summary.fund_categories.map((c) => ({
      'หมวดเงิน': c.category_name,
      'คำอธิบาย': c.description,
      'ผังบัญชี สธ. ที่แนะนำ': c.moph_account_suggested,
      'ชื่อบัญชี สธ.': c.moph_desc_suggested,
      'จำนวนรายการ': c.record_count,
      'ยอดเงิน (บาท)': c.total_amount,
      'สัดส่วน (%)': c.percentage,
    }));
    const wsFund = XLSX.utils.json_to_sheet(fundData);
    XLSX.utils.book_append_sheet(wb, wsFund, 'หมวดเงิน');

    XLSX.writeFile(wb, `รายงานพึงจ่าย_รพสต_CUP_${bangkokDate()}.xlsx`);
  };

  // Unique REPs for filter dropdown
  const uniqueReps = useMemo(() => {
    if (!summary?.ebudget_matches) return [];
    return summary.ebudget_matches.map((m) => m.rep);
  }, [summary]);

  // Settlement rows combining H-Sub and PPFS MIS (5 PCUs)
  // Formula requested: hsub - ทุน PPFS - ทุนยา = ยอดจ่ายคืน รพสตสุทธิ
  const settlementRows = useMemo(() => {
    return network.units.map((item) => {
      const h = summary?.hospitals.find((x) => x.hcode === item.code);
      const { ppfs } = item;

      const hsubHcDrug = h ? h.hc_drug_total : 0;
      const hsubAeDrug = h ? h.ae_drug_total : 0;
      const hsubDrugTotal = Math.round((hsubHcDrug + hsubAeDrug) * 100) / 100;
      const hsubTotalPaid = h ? h.total_paid : 0;

      const { trifCost, folicCost } = ppfsCostOf(ppfs);
      const trifQty = ppfs.triferdine_qty;
      const trifPaid = ppfs.triferdine_paid;
      const folicQty = ppfs.folic_qty;
      const folicPaid = ppfs.folic_paid;

      // ทุน PPFS = ทุน Triferdine + ทุน Folic
      const ppfsCost = Math.round((trifCost + folicCost) * 100) / 100;
      // ทุนยา = ทุนจริงจาก HOSxP PCU ไม่รวม Triferdine และ Folic ที่หักในทุน PPFS แล้ว
      const unit = herbal.units.find((entry) => entry.pcu_code === item.code);
      const { cost: herbalCost, overlap: ppfsOverlap } = unit ? hosxpCostAfterPpfs(unit, { trifCost, folicCost }) : { cost: 0, overlap: 0 };
      const totalDeductedCost = Math.round((ppfsCost + herbalCost) * 100) / 100;

      // FORMULA: hsub - ทุน PPFS - ทุนยา = ยอดจ่ายคืน รพสตสุทธิ
      const netPayable = Math.max(0, Math.round((hsubDrugTotal - ppfsCost - herbalCost) * 100) / 100);
      const netPayableAllFunds = Math.max(0, Math.round((hsubTotalPaid - ppfsCost - herbalCost) * 100) / 100);

      return {
        hcode: item.code,
        name: h?.hospital_name || item.name,
        isMotherHospital: false,
        hsubHcDrug,
        hsubAeDrug,
        hsubDrugTotal,
        hsubTotalPaid,
        trifQty,
        trifPaid,
        trifCost,
        folicQty,
        folicPaid,
        folicCost,
        ppfsCost,
        herbalCost,
        ppfsOverlap,
        totalDeductedCost,
        netPayable,
        netPayableAllFunds,
        ppfsUrl: ppfsUrlOf(network.ppfs_url_template, item.code),
      };
    });
  }, [summary, herbal.units, network]);

  // Mother hospital row
  const motherHospitalRow = useMemo(() => {
    const ppfs = network.main_ppfs;
    const { trifCost, folicCost, totalCost: ppfsCost } = ppfsCostOf(ppfs);
    const trifQty = ppfs.triferdine_qty;
    const trifPaid = ppfs.triferdine_paid;
    const folicQty = ppfs.folic_qty;
    const folicPaid = ppfs.folic_paid;

    return {
      hcode: hospital.code,
      name: `${hospital.name} (รพ.แม่ข่าย CUP)`,
      isMotherHospital: true,
      hsubHcDrug: 0,
      hsubAeDrug: 0,
      hsubDrugTotal: 0,
      hsubTotalPaid: 0,
      trifQty,
      trifPaid,
      trifCost,
      folicQty,
      folicPaid,
      folicCost,
      ppfsCost,
      herbalCost: 0,
      totalDeductedCost: ppfsCost,
      netPayable: 0,
      netPayableAllFunds: 0,
      ppfsUrl: ppfsUrlOf(network.ppfs_url_template, hospital.code),
      note: ppfs.note || 'ยอดชดเชยของโรงพยาบาลแม่ข่ายเอง (แยกออกจาก รพ.สต. ในเครือข่าย)',
    };
  }, [hospital, network]);

  // Grand totals across 5 PCUs
  const settlementGrandTotals = useMemo(() => {
    return {
      hsubHcDrug: Math.round(settlementRows.reduce((a, b) => a + b.hsubHcDrug, 0) * 100) / 100,
      hsubAeDrug: Math.round(settlementRows.reduce((a, b) => a + b.hsubAeDrug, 0) * 100) / 100,
      hsubDrugTotal: Math.round(settlementRows.reduce((a, b) => a + b.hsubDrugTotal, 0) * 100) / 100,
      hsubTotalPaid: Math.round(settlementRows.reduce((a, b) => a + b.hsubTotalPaid, 0) * 100) / 100,
      trifQty: settlementRows.reduce((a, b) => a + b.trifQty, 0),
      trifPaid: Math.round(settlementRows.reduce((a, b) => a + b.trifPaid, 0) * 100) / 100,
      trifCost: Math.round(settlementRows.reduce((a, b) => a + b.trifCost, 0) * 100) / 100,
      folicQty: settlementRows.reduce((a, b) => a + b.folicQty, 0),
      folicPaid: Math.round(settlementRows.reduce((a, b) => a + b.folicPaid, 0) * 100) / 100,
      folicCost: Math.round(settlementRows.reduce((a, b) => a + b.folicCost, 0) * 100) / 100,
      ppfsCost: Math.round(settlementRows.reduce((a, b) => a + b.ppfsCost, 0) * 100) / 100,
      herbalCost: Math.round(settlementRows.reduce((a, b) => a + b.herbalCost, 0) * 100) / 100,
      totalDeductedCost: Math.round(settlementRows.reduce((a, b) => a + b.totalDeductedCost, 0) * 100) / 100,
      netPayable: Math.round(settlementRows.reduce((a, b) => a + b.netPayable, 0) * 100) / 100,
      netPayableAllFunds: Math.round(settlementRows.reduce((a, b) => a + b.netPayableAllFunds, 0) * 100) / 100,
    };
  }, [settlementRows]);

  // Export Settlement & Cross-Reconcile Excel
  const handleExportSettlementExcel = () => {
    const data = settlementRows.map((r, idx) => ({
      'ลำดับ': idx + 1,
      'รหัสหน่วยบริการ': r.hcode,
      'ชื่อหน่วยบริการ': r.name,
      'ชดเชยยา H-Sub (1 บาท)': r.hsubDrugTotal,
      'ยอดชดเชยรวม H-Sub (บาท)': r.hsubTotalPaid,
      'ทุน PPFS Triferdine (2.1 บาท)': r.trifCost,
      'ทุน PPFS Folic (2.2 บาท)': r.folicCost,
      'รวมทุน PPFS (2 บาท)': r.ppfsCost,
      'ทุนยาสมุนไพร HOSxP (3 บาท)': r.herbalCost,
      'รวมต้นทุนที่หัก (2+3 บาท)': r.totalDeductedCost,
      'ยอดจ่ายคืน รพ.สต. สุทธิ (1 - 2 - 3 บาท)': r.netPayable,
      'ชดเชย PPFS จาก MIS (อ้างอิง บาท)': r.trifPaid + r.folicPaid,
      'ลิงก์ PPFS MIS': r.ppfsUrl,
    }));

    // Row for 5 PCUs Total
    data.push({
      'ลำดับ': '' as any,
      'รหัสหน่วยบริการ': 'รวม CUP รพ.สต.',
      'ชื่อหน่วยบริการ': 'รพ.สต. ในเครือข่าย',
      'ชดเชยยา H-Sub (1 บาท)': settlementGrandTotals.hsubDrugTotal,
      'ยอดชดเชยรวม H-Sub (บาท)': settlementGrandTotals.hsubTotalPaid,
      'ทุน PPFS Triferdine (2.1 บาท)': settlementGrandTotals.trifCost,
      'ทุน PPFS Folic (2.2 บาท)': settlementGrandTotals.folicCost,
      'รวมทุน PPFS (2 บาท)': settlementGrandTotals.ppfsCost,
      'ทุนยาสมุนไพร HOSxP (3 บาท)': settlementGrandTotals.herbalCost,
      'รวมต้นทุนที่หัก (2+3 บาท)': settlementGrandTotals.totalDeductedCost,
      'ยอดจ่ายคืน รพ.สต. สุทธิ (1 - 2 - 3 บาท)': settlementGrandTotals.netPayable,
      'ชดเชย PPFS จาก MIS (อ้างอิง บาท)': settlementGrandTotals.trifPaid + settlementGrandTotals.folicPaid,
      'ลิงก์ PPFS MIS': '-',
    } as any);

    // Row for Mother Hospital
    data.push({
      'ลำดับ': '*' as any,
      'รหัสหน่วยบริการ': motherHospitalRow.hcode,
      'ชื่อหน่วยบริการ': `${motherHospitalRow.name} [รพ.แม่ข่าย]`,
      'ชดเชยยา H-Sub (1 บาท)': 0,
      'ยอดชดเชยรวม H-Sub (บาท)': 0,
      'ทุน PPFS Triferdine (2.1 บาท)': motherHospitalRow.trifCost,
      'ทุน PPFS Folic (2.2 บาท)': motherHospitalRow.folicCost,
      'รวมทุน PPFS (2 บาท)': motherHospitalRow.ppfsCost,
      'ทุนยาสมุนไพร HOSxP (3 บาท)': 0,
      'รวมต้นทุนที่หัก (2+3 บาท)': motherHospitalRow.ppfsCost,
      'ยอดจ่ายคืน รพ.สต. สุทธิ (1 - 2 - 3 บาท)': 0,
      'ชดเชย PPFS จาก MIS (อ้างอิง บาท)': motherHospitalRow.trifPaid + motherHospitalRow.folicPaid,
      'ลิงก์ PPFS MIS': motherHospitalRow.ppfsUrl,
    } as any);

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, 'กระทบยอดจ่ายคืน รพสต');
    XLSX.writeFile(wb, `สรุปจ่ายคืน_รพสต_หักทุนPPFS_ทุนยา_${bangkokDate()}.xlsx`);
  };

  const totalPages = Math.ceil(txTotal / txLimit);

  const fundTotal = (key: string) => summary?.fund_categories.find((f) => f.category_key === key)?.total_amount || 0;
  const homeCare = summary?.fund_categories.find((f) => f.category_key === 'hc_drug');
  const sumHospitals = (key: 'hc_drug_total' | 'ae_total' | 'ae_drug_total' | 'inst_total' | 'pp_total') =>
    summary?.hospitals.reduce((total, h) => total + h[key], 0) || 0;
  // รายการในสรุปถูกกรองตามที่เลือกแล้ว จึงรวมกับรายชื่อหน่วยในเครือข่าย ให้เปลี่ยนไปหน่วยอื่นได้เลย
  const hospitalOptions = [...new Map([
    ...network.units.map((unit) => [unit.code, unit.name] as const),
    ...(summary?.hospitals || []).map((h) => [h.hcode, h.hospital_name] as const),
  ])];
  const isFiltered = selectedHcode !== 'all' || selectedRep !== 'all';
  const clearFilters = () => { setSelectedHcode('all'); setSelectedRep('all'); setTxPage(1); };
  const amount = (value: number) => (value > 0 ? baht(value) : '-');

  return (
    <div className="wp ar-page">
      <WorkHead title="พึงจ่าย รพ.สต. (H-Sub)" subtitle="นำเข้า Statement พึงจ่ายของ รพ.สต. ดูยอดราย รพ.สต. และเทียบกับเงินโอน e-Budget">
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={!summary || summary.total_records === 0}>ส่งออก Excel</button>
      </WorkHead>
      <NetworkNav current="hsubPayment" />

      <section className="wp-panel" aria-label="นำเข้า Statement">
        <div className="ar-panel-head"><h2>นำเข้า Statement</h2></div>
        <div
          className={`nf-drop ${isDragging ? 'is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <div>
            <strong>ลากไฟล์ Excel หรือ CSV มาวางที่นี่</strong>
            <p>เลือกได้หลายไฟล์พร้อมกัน (.xls, .xlsx, .csv)</p>
          </div>
          <div className="wp-actions">
            <label className={`wp-button is-primary ${importing ? 'is-disabled' : ''}`}>
              {importing ? 'กำลังนำเข้า...' : 'เลือกไฟล์'}
              <input type="file" multiple accept=".xls,.xlsx,.csv" disabled={importing} onChange={handleFileInputChange} />
            </label>
            <button type="button" className="wp-button" onClick={() => setShowServerModal(true)} disabled={importing}>จากโฟลเดอร์บนเซิร์ฟเวอร์</button>
          </div>
        </div>
        {uploadProgress && (
          <div className="rs-body" role="status">
            <div className="rs-overall"><span>กำลังนำเข้า {uploadProgress.filename}</span><span>ไฟล์ที่ {uploadProgress.current} จาก {uploadProgress.total}</span></div>
            <Progress percent={uploadProgress.percentage} label="ความคืบหน้าการนำเข้า" />
          </div>
        )}
      </section>

      {importResult && (
        <Notice tone={importResult.errors.length === 0 ? 'success' : importResult.imported > 0 ? 'warning' : 'danger'} title={importResult.title} detail={importResult.detail}>
          {importResult.errors.length > 0 && <ul className="rs-list">{importResult.errors.map((message) => <li key={message}>{message}</li>)}</ul>}
        </Notice>
      )}
      {error && <Notice tone="danger" title="ทำรายการไม่สำเร็จ" detail={error} actions={<button type="button" className="wp-button is-small" onClick={loadSummary}>โหลดข้อมูลใหม่</button>} />}

      <section className="wp-panel" aria-label="ตัวกรอง">
        <div className="wp-toolbar nf-bar">
          <Field label="รพ.สต.">
            <select value={selectedHcode} onChange={(e) => { setSelectedHcode(e.target.value); setTxPage(1); }}>
              <option value="all">ทั้งหมด</option>
              {hospitalOptions.map(([code, name]) => <option key={code} value={code}>{code} {name}</option>)}
            </select>
          </Field>
          <Field label="หนังสือ REP">
            <select value={selectedRep} onChange={(e) => { setSelectedRep(e.target.value); setTxPage(1); }}>
              <option value="all">ทุกฉบับ</option>
              {uniqueReps.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          {isFiltered && <button type="button" className="wp-button" onClick={clearFilters}>ล้างตัวกรอง</button>}
        </div>
      </section>

      {!summary && loading && <p className="wp-panel wp-empty" role="status">กำลังโหลดยอดพึงจ่าย...</p>}
      {summary && (
        <Metrics>
          <Metric label="ยอดพึงจ่ายรวม" value={baht(summary.total_paid)} unit="บาท" note={summary.total_claim > 0 ? `${((summary.total_paid / summary.total_claim) * 100).toFixed(1)}% ของยอดเรียกเก็บ` : undefined} />
          <Metric label="ยอดเรียกเก็บรวม" value={baht(summary.total_claim)} unit="บาท" note={`${count(summary.total_records)} รายการ จาก ${count(summary.total_files)} ไฟล์`} />
          <Metric label="ค่ายา Home Care" value={baht(homeCare?.total_amount)} unit="บาท" note={homeCare ? `${homeCare.percentage}% ของยอดพึงจ่าย` : undefined} />
          <Metric label="ส่งเสริม PP และฉุกเฉิน AE" value={baht(fundTotal('pp_amt') + fundTotal('ae_amt') + fundTotal('ae_drug'))} unit="บาท" note="รวมยาฉุกเฉิน" />
        </Metrics>
      )}

      <ArTabs
        label="มุมมองข้อมูล"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'hospitals', label: 'ยอดราย รพ.สต.' },
          { key: 'settlement', label: 'หักทุนและยอดจ่ายคืน' },
          { key: 'ebudget', label: 'เทียบ e-Budget' },
          { key: 'transactions', label: 'รายบุคคล' },
        ]}
      />

      {activeTab === 'hospitals' && summary && (
        <section className="wp-panel" aria-label="ยอดพึงจ่ายราย รพ.สต.">
          <div className="wp-listbar"><strong>{summary.hospitals.length} แห่ง</strong><span>จำนวนเงินเป็นบาท</span></div>
          {summary.hospitals.length === 0 ? <p className="wp-empty">ยังไม่มียอดพึงจ่ายตามเงื่อนไขนี้</p> : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>หน่วยบริการ</th><th className="is-right">รายการ</th><th className="is-right">เรียกเก็บ</th><th className="is-right">ยา Home Care</th><th className="is-right">ฉุกเฉิน AE</th>
                    <th className="is-right">ยาฉุกเฉิน</th><th className="is-right">อุปกรณ์</th><th className="is-right">ส่งเสริม PP</th><th className="is-right">พึงจ่าย</th><th>สัดส่วน</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.hospitals.map((h) => {
                    const pct = summary.total_paid > 0 ? (h.total_paid / summary.total_paid) * 100 : 0;
                    return (
                      <tr key={h.hcode}>
                        <td data-label="หน่วยบริการ" className="is-name"><strong>{h.hospital_name}</strong><small>{h.hcode}</small></td>
                        <td data-label="รายการ" className="is-right">{count(h.record_count)}</td>
                        <td data-label="เรียกเก็บ" className="is-right">{baht(h.claim_total)}</td>
                        <td data-label="ยา Home Care" className="is-right">{amount(h.hc_drug_total)}</td>
                        <td data-label="ฉุกเฉิน AE" className="is-right">{amount(h.ae_total)}</td>
                        <td data-label="ยาฉุกเฉิน" className="is-right">{amount(h.ae_drug_total)}</td>
                        <td data-label="อุปกรณ์" className="is-right">{amount(h.inst_total)}</td>
                        <td data-label="ส่งเสริม PP" className="is-right">{amount(h.pp_total)}</td>
                        <td data-label="พึงจ่าย" className="is-right"><strong>{baht(h.total_paid)}</strong></td>
                        <td data-label="สัดส่วน"><span>{pct.toFixed(1)}%</span></td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>รวม</td>
                    <td data-label="รายการ" className="is-right">{count(summary.total_records)}</td>
                    <td data-label="เรียกเก็บ" className="is-right">{baht(summary.total_claim)}</td>
                    <td data-label="ยา Home Care" className="is-right">{baht(sumHospitals('hc_drug_total'))}</td>
                    <td data-label="ฉุกเฉิน AE" className="is-right">{baht(sumHospitals('ae_total'))}</td>
                    <td data-label="ยาฉุกเฉิน" className="is-right">{baht(sumHospitals('ae_drug_total'))}</td>
                    <td data-label="อุปกรณ์" className="is-right">{baht(sumHospitals('inst_total'))}</td>
                    <td data-label="ส่งเสริม PP" className="is-right">{baht(sumHospitals('pp_total'))}</td>
                    <td data-label="พึงจ่าย" className="is-right">{baht(summary.total_paid)}</td>
                    <td className="is-empty" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'settlement' && summary && (
        <>
          {isFiltered && <Notice tone="warning" title="กำลังใช้ตัวกรอง ยอดนี้ยังใช้จ่ายไม่ได้" detail="ยอดชดเชยแสดงเฉพาะที่กรอง แต่ทุนถูกหักเต็มจำนวนทุกแห่ง" actions={<button type="button" className="wp-button is-small" onClick={clearFilters}>ล้างตัวกรอง</button>} />}
          {herbal.failed && <Notice tone="danger" title="อ่านทุนยาจาก รพ.สต. ไม่สำเร็จ" detail="ทุนยา (3) เป็น 0 ทุกแห่ง ยอดจ่ายคืนจึงสูงกว่าความจริง" actions={<button type="button" className="wp-button is-small" onClick={loadSummary}>ลองใหม่</button>} />}
          <OfflineNotice units={herbal.units} effect="ทุนยาของแห่งเหล่านี้เป็น 0 ยอดจ่ายคืนจึงสูงกว่าความจริง" />
          {!herbal.ready ? <p className="wp-panel wp-empty" role="status">กำลังอ่านทุนยาจาก รพ.สต. ...</p> : (
            <section className="wp-panel" aria-label="หักทุนและยอดจ่ายคืน">
              <div className="ar-panel-head">
                <div>
                  <h2>หักทุนและยอดจ่ายคืน</h2>
                  <p>ยอดจ่ายคืน = ชดเชยยา H-Sub (1) − ทุน PPFS (2) − ทุนยา (3) จำนวนเงินเป็นบาท{herbal.period && ` ทุนยานับวันที่ ${herbal.period}`}</p>
                </div>
                <div className="wp-actions"><button type="button" className="wp-button" onClick={handleExportSettlementExcel}>ส่งออก Excel ตารางนี้</button></div>
              </div>
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead>
                    <tr>
                      <th>หน่วยบริการ</th><th className="is-right">ชดเชยยา H-Sub (1)</th><th className="is-right">ทุน Triferdine</th><th className="is-right">ทุน Folic</th><th className="is-right">รวมทุน PPFS (2)</th>
                      <th className="is-right">ทุนยา (3)</th><th className="is-right">รวมทุน (2+3)</th><th className="is-right">ยอดจ่ายคืน</th><th className="is-right">ชดเชย PPFS (อ้างอิง)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlementRows.map((r) => (
                      <tr key={r.hcode}>
                        <td data-label="หน่วยบริการ" className="is-name"><strong>{r.name}</strong><small>{r.hcode}</small></td>
                        <td data-label="ชดเชยยา (1)" className="is-right"><span>{baht(r.hsubDrugTotal)}</span><small>ทั้ง Statement {baht(r.hsubTotalPaid)}</small></td>
                        <td data-label="ทุน Triferdine" className="is-right"><span>{minus(r.trifCost)}</span><small>{count(r.trifQty)} ครั้ง</small></td>
                        <td data-label="ทุน Folic" className="is-right"><span>{minus(r.folicCost)}</span><small>{count(r.folicQty)} ครั้ง</small></td>
                        <td data-label="รวมทุน PPFS (2)" className="is-right">{minus(r.ppfsCost)}</td>
                        <td data-label="ทุนยา (3)" className="is-right"><span>{minus(r.herbalCost)}</span>{r.ppfsOverlap > 0 && <small>ไม่รวม {baht(r.ppfsOverlap)} ที่หักใน (2)</small>}</td>
                        <td data-label="รวมทุน (2+3)" className="is-right"><span>{minus(r.totalDeductedCost)}</span>{r.totalDeductedCost > r.hsubDrugTotal && <small className="is-warning">ทุนสูงกว่าชดเชย</small>}</td>
                        <td data-label="ยอดจ่ายคืน" className="is-right nf-net">{baht(r.netPayable)}</td>
                        <td data-label="PPFS อ้างอิง" className="is-right"><span>{baht(r.trifPaid + r.folicPaid)}</span>{r.ppfsUrl && <small><a href={r.ppfsUrl} target="_blank" rel="noopener noreferrer" aria-label={`เปิด PPFS MIS ของ ${r.name}`}>เปิด PPFS MIS</a></small>}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>รวม รพ.สต. {settlementRows.length} แห่ง</td>
                      <td data-label="ชดเชยยา (1)" className="is-right">{baht(settlementGrandTotals.hsubDrugTotal)}</td>
                      <td data-label="ทุน Triferdine" className="is-right">{minus(settlementGrandTotals.trifCost)}</td>
                      <td data-label="ทุน Folic" className="is-right">{minus(settlementGrandTotals.folicCost)}</td>
                      <td data-label="รวมทุน PPFS (2)" className="is-right">{minus(settlementGrandTotals.ppfsCost)}</td>
                      <td data-label="ทุนยา (3)" className="is-right">{minus(settlementGrandTotals.herbalCost)}</td>
                      <td data-label="รวมทุน (2+3)" className="is-right">{minus(settlementGrandTotals.totalDeductedCost)}</td>
                      <td data-label="ยอดจ่ายคืน" className="is-right nf-net">{baht(settlementGrandTotals.netPayable)}</td>
                      <td data-label="PPFS อ้างอิง" className="is-right">{baht(settlementGrandTotals.trifPaid + settlementGrandTotals.folicPaid)}</td>
                    </tr>
                    <tr className="is-apart">
                      <td data-label="แม่ข่าย"><span>{motherHospitalRow.name}</span><small>แสดงเทียบ ไม่รวมในยอด รพ.สต.</small></td>
                      <td className="is-empty is-right">-</td>
                      <td data-label="ทุน Triferdine" className="is-right"><span>{minus(motherHospitalRow.trifCost)}</span><small>{count(motherHospitalRow.trifQty)} ครั้ง</small></td>
                      <td data-label="ทุน Folic" className="is-right"><span>{minus(motherHospitalRow.folicCost)}</span><small>{count(motherHospitalRow.folicQty)} ครั้ง</small></td>
                      <td data-label="รวมทุน PPFS (2)" className="is-right">{minus(motherHospitalRow.ppfsCost)}</td>
                      <td className="is-empty is-right">-</td>
                      <td className="is-empty is-right">-</td>
                      <td className="is-empty is-right">-</td>
                      <td data-label="PPFS อ้างอิง" className="is-right"><span>{baht(motherHospitalRow.trifPaid + motherHospitalRow.folicPaid)}</span>{motherHospitalRow.ppfsUrl && <small><a href={motherHospitalRow.ppfsUrl} target="_blank" rel="noopener noreferrer" aria-label="เปิด PPFS MIS ของ รพ.แม่ข่าย">เปิด PPFS MIS</a></small>}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {activeTab === 'ebudget' && summary && (
        <>
          <section className="wp-panel" aria-label="แยกตามหมวดเงิน">
            <div className="wp-listbar"><strong>แยกตามหมวดเงิน</strong><span>บัญชีที่แสดงเป็นคำแนะนำ</span></div>
            {summary.fund_categories.length === 0 ? <p className="wp-empty">ยังไม่มีข้อมูล</p> : (
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead><tr><th>หมวดเงิน</th><th>บัญชี สธ. ที่เกี่ยวข้อง</th><th className="is-right">รายการ</th><th className="is-right">ยอดเงิน (บาท)</th><th className="is-right">สัดส่วน</th></tr></thead>
                  <tbody>
                    {summary.fund_categories.map((cat) => (
                      <tr key={cat.category_key}>
                        <td data-label="หมวดเงิน"><strong>{cat.category_name}</strong><small>{cat.description}</small></td>
                        <td data-label="บัญชี สธ."><span className="wp-code">{cat.moph_account_suggested}</span><small>{cat.moph_desc_suggested}</small></td>
                        <td data-label="รายการ" className="is-right">{count(cat.record_count)}</td>
                        <td data-label="ยอดเงิน" className="is-right">{baht(cat.total_amount)}</td>
                        <td data-label="สัดส่วน" className="is-right">{cat.percentage}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="wp-panel" aria-label="เทียบหนังสือ REP กับเงินโอน e-Budget">
            <div className="wp-listbar"><strong>เทียบหนังสือ REP กับเงินโอน e-Budget</strong><span>{count(summary.ebudget_matches.length)} ฉบับ</span></div>
            {summary.ebudget_matches.length === 0 ? <p className="wp-empty">ยังไม่มีหนังสือ REP ตามเงื่อนไขนี้</p> : (
              <div className="wp-table-wrap">
                <table className="wp-table">
                  <thead><tr><th>หนังสือ REP</th><th className="is-right">พึงจ่าย (บาท)</th><th>รพ.สต.</th><th>หมวดเงิน</th><th>ผลเทียบ</th><th>กองทุนและบัญชี สธ.</th><th>คำอธิบาย</th></tr></thead>
                  <tbody>
                    {summary.ebudget_matches.map((m) => (
                      <tr key={m.rep}>
                        <td data-label="หนังสือ REP" className="is-nowrap"><span className="wp-code">{m.rep}</span><small>{count(m.hsub_record_count)} รายการ</small></td>
                        <td data-label="พึงจ่าย" className="is-right">{baht(m.hsub_total_paid)}</td>
                        <td data-label="รพ.สต.">{m.hsub_hcodes.join(', ') || '-'}</td>
                        <td data-label="หมวดเงิน">{m.hsub_fund_tags.join(', ') || '-'}</td>
                        <td data-label="ผลเทียบ" className="is-status">
                          {m.match_type === 'exact_rep' ? <Pill tone="success">ตรงกับ e-Budget</Pill> : m.match_type === 'fiscal_group' ? <Pill tone="info">งวดโอนงบเหมาจ่าย</Pill> : <Pill tone="warning">งบปฐมภูมิ / รอโอน</Pill>}
                          {m.ebudget_batch_no && <small>Batch {m.ebudget_batch_no}</small>}
                        </td>
                        <td data-label="กองทุน / บัญชี"><span>{m.ebudget_fund_name || '-'}</span>{m.ebudget_moph_id && <small>{m.ebudget_moph_id} {m.ebudget_moph_desc}</small>}</td>
                        <td data-label="คำอธิบาย" className="is-wide">{m.explanation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {activeTab === 'transactions' && (
        <section className="wp-panel" aria-label="รายการรายบุคคล">
          <div className="wp-toolbar">
            <SearchBox label="ค้นหารายการ" placeholder="HN, เลขบัตรประชาชน, ชื่อ หรือ TRAN ID" value={searchQuery} onSearch={(text) => { setSearchQuery(text); setTxPage(1); }} />
          </div>
          <div className="wp-listbar"><strong>{count(txTotal)} รายการ</strong><span>จำนวนเงินเป็นบาท</span></div>
          {txError && <div className="nf-pad"><Notice tone="danger" title="โหลดรายการไม่สำเร็จ" detail={txError} actions={<button type="button" className="wp-button is-small" onClick={loadTransactions}>ลองใหม่</button>} /></div>}
          {txLoading ? <p className="wp-empty" role="status">กำลังโหลดรายการ...</p> : transactions.length === 0 ? (!txError && <p className="wp-empty">ไม่พบรายการตามเงื่อนไขนี้</p>) : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>REP / TRAN ID</th><th>ผู้ป่วย</th><th>วันที่รับบริการ</th><th>สิทธิ</th><th>รพ.สต.</th><th className="is-right">เรียกเก็บ</th>
                    <th className="is-right">ยา Home Care</th><th className="is-right">ฉุกเฉิน AE</th><th className="is-right">ส่งเสริม PP</th><th className="is-right">อุปกรณ์</th><th className="is-right">ชดเชย</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr key={`${tx.tran_id}_${tx.rep}_${tx.hcode}`}>
                      <td data-label="REP / TRAN ID" className="is-nowrap"><span className="wp-code">{tx.rep}</span><small>{tx.tran_id}</small></td>
                      <td data-label="ผู้ป่วย" className="is-name"><span>{tx.patient_name || '-'}</span><small>HN {tx.hn || '-'}</small><small>{tx.pid || '-'}</small></td>
                      <td data-label="วันที่" className="is-nowrap">{tx.service_date ? tx.service_date.slice(0, 16) : '-'}</td>
                      <td data-label="สิทธิ">{tx.maininscl || 'UCS'}</td>
                      <td data-label="รพ.สต.">{tx.hcode}</td>
                      <td data-label="เรียกเก็บ" className="is-right">{baht(tx.claim_amt)}</td>
                      <td data-label="ยา Home Care" className="is-right">{amount(tx.hc_drug)}</td>
                      <td data-label="ฉุกเฉิน AE" className="is-right">{amount(Number(tx.ae_amt) + Number(tx.ae_drug))}</td>
                      <td data-label="ส่งเสริม PP" className="is-right">{amount(tx.pp_amt)}</td>
                      <td data-label="อุปกรณ์" className="is-right">{amount(tx.inst_amt)}</td>
                      <td data-label="ชดเชย" className="is-right"><strong>{baht(tx.total_paid)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={txPage - 1} pageCount={totalPages} setPage={(value) => setTxPage(value + 1)} />
        </section>
      )}

      {showServerModal && (
        <RsDialog
          title="นำเข้าจากโฟลเดอร์บนเซิร์ฟเวอร์"
          subtitle="ใช้เมื่อไฟล์ Statement อยู่บนเครื่องที่รันโปรแกรม"
          size="small"
          closeLabel="ยกเลิก"
          onClose={() => setShowServerModal(false)}
          footer={<button type="button" className="wp-button is-primary" onClick={handleImportDir} disabled={importing}>นำเข้าทุกไฟล์ในโฟลเดอร์</button>}
        >
          <Field label="ตำแหน่งโฟลเดอร์"><input type="text" value={serverPath} onChange={(e) => setServerPath(e.target.value)} placeholder="D:\hsub" /></Field>
        </RsDialog>
      )}
    </div>
  );
};

export default HsubPaymentReconcilePage;
