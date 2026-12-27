import { useHospitalProfile } from '../hooks/useHospitalProfile';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { NetworkNav, OfflineNotice, PcuDrillDialog, SearchBox, type DrillTarget } from '../components/NetworkFinanceParts';
import { RsDialog } from '../components/RepStmParts';
import { CountTabs, Field, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { baht, count, DRUG_CATEGORIES, signed, type DrugCategory } from '../utils/networkFinance';

export interface HerbalMasterItem {
  id: number;
  name: string;
  size: string;
  cost: number;
  unitCost: number;
  keywords: string[];
  category?: 'herbal' | 'iron_folic';
  monthlyRateNote?: string;
}

export interface PcuHerbalSummary {
  pcu_code: string;
  pcu_name: string;
  host_ip: string;
  is_online: boolean;
  total_dispense_count: number;
  total_dispensed_qty: number;
  total_drug_cost: number;
  total_charge_amt: number;
  hsub_claim_amt: number;
  hsub_hc_drug: number;
  hsub_ae_drug?: number;
  hsub_dmis_drug?: number;
  hsub_drug_paid?: number;
  hsub_total_paid: number;
  total_reimbursed?: number;
  ppfs_triferdine_paid?: number;
  ppfs_folic_paid?: number;
  ppfs_total_paid?: number;
  ppfs_url?: string;
  total_revenue?: number;
  triferdine_reimbursed?: number;
  folic_reimbursed?: number;
  gross_profit: number;
  payable_profit: number;
  margin_percentage: number;
  item_breakdown: Array<{
    herbal_id: number;
    herbal_name: string;
    size: string;
    cost_price: number;
    dispense_count: number;
    dispensed_qty: number;
    total_cost: number;
    total_charge: number;
    category?: string;
  }>;
}

export interface PcuHerbalResponse {
  period: { startDate: string; endDate: string };
  grand_total: {
    total_dispense_count: number;
    total_dispensed_qty: number;
    total_drug_cost: number;
    total_charge_amt: number;
    hsub_claim_amt: number;
    hsub_hc_drug: number;
    hsub_ae_drug?: number;
    hsub_dmis_drug?: number;
    hsub_drug_paid?: number;
    hsub_total_paid: number;
    total_reimbursed?: number;
    ppfs_triferdine_paid?: number;
    ppfs_folic_paid?: number;
    ppfs_total_paid?: number;
    total_revenue?: number;
    gross_profit: number;
    payable_profit: number;
  };
  pcus: PcuHerbalSummary[];
  hospital?: PcuHerbalSummary;
  hospital_ppfs?: any;
  master_items: HerbalMasterItem[];
}

export interface DiagAuditItem {
  vn: string;
  hn: string;
  vstdate: string;
  patient_name: string;
  pcu_code: string;
  pcu_name: string;
  drug_name: string;
  qty: number;
  sum_price: number;
  pdx: string;
  all_diags: string[];
  audit_status: 'valid' | 'mismatch' | 'missing';
  indication_group: string;
  issue_reason: string;
  recommended_diags: string[];
}

export interface DiagAuditPcuBreakdown {
  pcu_code: string;
  pcu_name: string;
  total_prescriptions: number;
  valid_cnt: number;
  mismatch_cnt: number;
  missing_cnt: number;
  error_rate_pct: number;
  at_risk_value_baht: number;
}

export interface DiagAuditResponse {
  period: { startDate: string; endDate: string };
  summary: {
    total_prescriptions: number;
    valid_cnt: number;
    mismatch_cnt: number;
    missing_cnt: number;
    error_rate_pct: number;
    at_risk_value_baht: number;
    pcu_breakdown: DiagAuditPcuBreakdown[];
  };
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: DiagAuditItem[];
}

export interface PcuConfigItem {
  code: string;
  name: string;
  host: string;
  port: number;
  user: string;
  pass: string;
  hasPassword?: boolean;
  db: string;
  vpnNote?: string;
}

export interface PcuTestStatus {
  code: string;
  name: string;
  host: string;
  port: number;
  db: string;
  user: string;
  connected: boolean;
  latencyMs?: number;
  error?: string;
  diagnostics?: string;
}

export const TRIFERDINE_MONTHLY_TIERS = [
  { month: 'ก.ย. 69 (2026-09)', priceBox: 38.52, priceTab: 1.2840 },
  { month: 'ส.ค. 69 (2026-08)', priceBox: 38.52, priceTab: 1.2840 },
  { month: 'ก.ค. 69 (2026-07)', priceBox: 38.52, priceTab: 1.2840 },
  { month: 'ต.ค. 68 – มิ.ย. 69 (9 เดือน)', priceBox: 26.75, priceTab: 0.89167 },
];

export const PcuHerbalReconcilePage: React.FC = () => {
  const { hospital, network } = useHospitalProfile();
  const mainLabel = `${hospital.name || 'รพ.แม่ข่าย'} (รพ.แม่ข่าย)`;
  const [data, setData] = useState<PcuHerbalResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Filters
  const [selectedHcode, setSelectedHcode] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<DrugCategory>('all');
  const [startDate, setStartDate] = useState<string>('2025-10-01');
  const [endDate, setEndDate] = useState<string>('2026-10-31');
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Active Tab: 'summary' | 'master_items' | 'diag_audit' | 'rates_info'
  const [activeTab, setActiveTab] = useState<'summary' | 'master_items' | 'diag_audit' | 'rates_info'>('summary');

  // Diagnosis Audit State
  const [auditData, setAuditData] = useState<DiagAuditResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState<boolean>(false);
  const [auditHcode, setAuditHcode] = useState<string>('all');
  const [auditStatusFilter, setAuditStatusFilter] = useState<'all' | 'mismatch' | 'missing' | 'valid'>('mismatch');
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [auditPage, setAuditPage] = useState<number>(1);
  const [auditError, setAuditError] = useState<string | null>(null);
  const auditRequest = useRef(0);
  const [exportingAudit, setExportingAudit] = useState<boolean>(false);

  // Connection status testing
  const [testingConn, setTestingConn] = useState<boolean>(false);
  const [connStatus, setConnStatus] = useState<PcuTestStatus[] | null>(null);

  // Config Modal State
  const [configModalOpen, setConfigModalOpen] = useState<boolean>(false);
  const [pcuConfigs, setPcuConfigs] = useState<PcuConfigItem[]>([]);
  const [showPasswords, setShowPasswords] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, PcuTestStatus>>({});
  const [testingCode, setTestingCode] = useState<string | null>(null);
  const [testingAllConfigs, setTestingAllConfigs] = useState<boolean>(false);
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [configError, setConfigError] = useState<string | null>(null);

  const [drill, setDrill] = useState<DrillTarget | null>(null);

  // Load summary data
  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        category: selectedCategory,
      });
      if (selectedHcode !== 'all') {
        params.append('hcode', selectedHcode);
      }
      const res = await fetch(`/api/pcu-herbal/summary?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลสรุปจ่ายยาได้');
      }
      setData(json.data);
    } catch (err: any) {
      setData(null);
      setError(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedHcode, selectedCategory]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  // Load diagnosis audit data
  const loadDiagAudit = useCallback(async () => {
    // เปลี่ยนตัวกรองเร็วกว่าที่เซิร์ฟเวอร์ตอบ ต้องใช้ผลของคำขอล่าสุดเท่านั้น
    const request = ++auditRequest.current;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        status: auditStatusFilter,
        search: auditSearch,
        page: String(auditPage),
        limit: '50',
      });
      if (auditHcode !== 'all') {
        params.append('hcode', auditHcode);
      }
      const res = await fetch(`/api/pcu-herbal/diag-audit?${params.toString()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'ตรวจรหัสโรคไม่สำเร็จ');
      if (request === auditRequest.current) setAuditData(json.data);
    } catch (err) {
      console.error('Error fetching diag audit:', err);
      if (request === auditRequest.current) {
        setAuditData(null);
        setAuditError(`ตรวจรหัสโรคไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`);
      }
    } finally {
      if (request === auditRequest.current) setAuditLoading(false);
    }
  }, [startDate, endDate, auditHcode, auditStatusFilter, auditSearch, auditPage]);

  useEffect(() => {
    if (activeTab === 'diag_audit') {
      loadDiagAudit();
    }
  }, [activeTab, loadDiagAudit]);

  // Test connections from header
  const handleTestConnections = async () => {
    setTestingConn(true);
    setActionError(null);
    setConnStatus(null);
    try {
      const res = await fetch('/api/pcu-herbal/test-connections', { method: 'POST' });
      const json = await res.json();
      if (!json.success || !Array.isArray(json.data)) throw new Error(json.error || 'ไม่ได้รับผลทดสอบ');
      setConnStatus(json.data);
    } catch (err) {
      console.error('Error testing connections:', err);
      setActionError(`ทดสอบการเชื่อมต่อไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`);
    } finally {
      setTestingConn(false);
    }
  };

  // Open config modal
  const openConfigModal = async () => {
    setActionError(null);
    setConfigError(null);
    setTestResults({});
    try {
      const res = await fetch('/api/pcu-herbal/config');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(res.status === 403 ? 'เฉพาะผู้ดูแลระบบเท่านั้น' : json.error);
      setPcuConfigs(json.data);
    } catch (err: any) {
      setActionError('เปิดการตั้งค่าการเชื่อมต่อไม่ได้: ' + (err.message || 'เกิดข้อผิดพลาด'));
      return;
    }
    setConfigModalOpen(true);
  };

  // Test single PCU
  const handleTestSingle = async (pcu: PcuConfigItem) => {
    setTestingCode(pcu.code);
    setConfigError(null);
    try {
      const res = await fetch('/api/pcu-herbal/test-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pcu),
      });
      const json = await res.json();
      if (!json.success || !json.data) throw new Error(json.error || 'ไม่ได้รับผลทดสอบ');
      setTestResults(prev => ({ ...prev, [pcu.code]: json.data }));
    } catch (err: any) {
      setTestResults(prev => ({
        ...prev,
        [pcu.code]: {
          code: pcu.code,
          name: pcu.name,
          host: pcu.host,
          port: pcu.port,
          db: pcu.db,
          user: pcu.user,
          connected: false,
          diagnostics: 'เกิดข้อผิดพลาดในการเชื่อมต่อ: ' + err.message,
        },
      }));
    } finally {
      setTestingCode(null);
    }
  };

  // Test all configs
  const handleTestAllConfigs = async () => {
    setTestingAllConfigs(true);
    setConfigError(null);
    try {
      const res = await fetch('/api/pcu-herbal/test-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configs: pcuConfigs }),
      });
      const json = await res.json();
      if (!json.success || !Array.isArray(json.data)) throw new Error(json.error || 'ไม่ได้รับผลทดสอบ');
      const map: Record<string, PcuTestStatus> = {};
      json.data.forEach((item: PcuTestStatus) => {
        map[item.code] = item;
      });
      setTestResults(map);
    } catch (err) {
      setConfigError(`ทดสอบไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`);
    } finally {
      setTestingAllConfigs(false);
    }
  };

  // Save configs
  const handleSaveConfigs = async () => {
    setSavingConfig(true);
    setConfigError(null);
    try {
      const res = await fetch('/api/pcu-herbal/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configs: pcuConfigs }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'บันทึกการตั้งค่าไม่สำเร็จ');
      }
      setConfigModalOpen(false);
      loadSummary();
    } catch (err: any) {
      setConfigError('บันทึกการตั้งค่าไม่สำเร็จ: ' + err.message);
    } finally {
      setSavingConfig(false);
    }
  };

  // Filter 46 items
  const filteredMasterItems = useMemo(() => {
    if (!data?.master_items) return [];
    if (!searchTerm.trim()) return data.master_items;
    const term = searchTerm.toLowerCase().trim();
    return data.master_items.filter(item =>
      item.name.toLowerCase().includes(term) ||
      String(item.id).includes(term) ||
      item.size.toLowerCase().includes(term)
    );
  }, [data?.master_items, searchTerm]);

  // Aggregate master item stats across all or selected PCUs (and Hospital)
  const masterItemAggregates = useMemo(() => {
    if (!data?.master_items) return new Map<number, { qty: number; cost: number; charge: number; count: number; hospQty: number; hospCost: number; hospCharge: number }>();
    const map = new Map<number, { qty: number; cost: number; charge: number; count: number; hospQty: number; hospCost: number; hospCharge: number }>();

    for (const item of data.master_items) {
      map.set(item.id, { qty: 0, cost: 0, charge: 0, count: 0, hospQty: 0, hospCost: 0, hospCharge: 0 });
    }

    const pcusToUse = selectedHcode === 'all'
      ? data.pcus
      : (data.pcus ? data.pcus.filter(p => p.pcu_code === selectedHcode) : []);

    for (const pcu of pcusToUse) {
      for (const breakdown of (pcu.item_breakdown || [])) {
        const current = map.get(breakdown.herbal_id) || { qty: 0, cost: 0, charge: 0, count: 0, hospQty: 0, hospCost: 0, hospCharge: 0 };
        current.qty += breakdown.dispensed_qty;
        current.cost += breakdown.total_cost;
        current.charge += breakdown.total_charge;
        current.count += breakdown.dispense_count;
        map.set(breakdown.herbal_id, current);
      }
    }

    if (data.hospital && data.hospital.item_breakdown) {
      for (const breakdown of data.hospital.item_breakdown) {
        const current = map.get(breakdown.herbal_id);
        if (current) {
          current.hospQty = breakdown.dispensed_qty;
          current.hospCost = breakdown.total_cost;
          current.hospCharge = breakdown.total_charge;
        }
      }
    }

    return map;
  }, [data?.pcus, data?.hospital, data?.master_items, selectedHcode]);

  // Export to Excel
  const handleExportExcel = () => {
    if (!data) return;

    // Sheet 1: PCU and Hospital Summary
    const pcuSheetData = [
      ...(data.hospital ? [{
        'รหัส รพ.สต./รพ.': data.hospital.pcu_code,
        'ชื่อหน่วยบริการ': `${data.hospital.pcu_name} (แม่ข่าย)`,
        'IP Host': data.hospital.host_ip,
        'สถานะเชื่อมต่อ': data.hospital.is_online ? 'ออนไลน์' : 'ออฟไลน์',
        'จำนวนครั้งจ่ายยา': data.hospital.total_dispense_count,
        'ปริมาณยาที่จ่าย (หน่วย)': data.hospital.total_dispensed_qty,
        'ยอดต้นทุนค่ายา (บาท)': data.hospital.total_drug_cost,
        'ยอดเรียกเก็บ รพ.สต./รพ. (บาท)': data.hospital.total_charge_amt,
        'ยอดส่งเบิก สปสช. (บาท)': 0,
        'ยอดชดเชยสมุนไพร hc_drug (บาท)': 0,
        'ยอดชดเชยยาอื่นๆ ae+dmis (บาท)': 0,
        'รวมยาทั้งหมดที่ได้รับชดเชย H-Sub (บาท)': 0,
        'ยอดชดเชย PPFS (บาท)': data.hospital.ppfs_total_paid || 0,
        'กำไรส่วนต่าง (บาท)': data.hospital.gross_profit,
        'ส่วนแบ่งกำไรพึงจ่าย รพ.สต. (บาท)': 0,
        'อัตรากำไร (%)': data.hospital.margin_percentage,
      }] : []),
      ...data.pcus.map(p => ({
        'รหัส รพ.สต./รพ.': p.pcu_code,
        'ชื่อหน่วยบริการ': p.pcu_name,
        'IP Host': p.host_ip,
        'สถานะเชื่อมต่อ': p.is_online ? 'ออนไลน์' : 'ออฟไลน์',
        'จำนวนครั้งจ่ายยา': p.total_dispense_count,
        'ปริมาณยาที่จ่าย (หน่วย)': p.total_dispensed_qty,
        'ยอดต้นทุนค่ายา (บาท)': p.total_drug_cost,
        'ยอดเรียกเก็บ รพ.สต./รพ. (บาท)': p.total_charge_amt,
        'ยอดส่งเบิก สปสช. (บาท)': p.hsub_claim_amt,
        'ยอดชดเชยสมุนไพร hc_drug (บาท)': p.hsub_hc_drug,
        'ยอดชดเชยยาอื่นๆ ae+dmis (บาท)': ((p.hsub_ae_drug || 0) + (p.hsub_dmis_drug || 0)),
        'รวมยาทั้งหมดที่ได้รับชดเชย H-Sub (บาท)': p.hsub_total_paid,
        'ยอดชดเชย PPFS (บาท)': p.ppfs_total_paid || 0,
        'กำไรส่วนต่าง (บาท)': p.gross_profit,
        'ส่วนแบ่งกำไรพึงจ่าย รพ.สต. (บาท)': p.payable_profit,
        'อัตรากำไร (%)': p.margin_percentage,
      }))
    ];

    // Sheet 2: Master Items
    const masterSheetData = data.master_items.map(m => {
      const agg = masterItemAggregates.get(m.id) || { qty: 0, cost: 0, charge: 0, count: 0, hospQty: 0, hospCost: 0, hospCharge: 0 };
      return {
        'ลำดับ': m.id,
        'หมวดหมู่': m.category === 'iron_folic' ? 'Triferdine & Folic Acid' : 'เวชภัณฑ์สมุนไพร 46 รายการ',
        'รายการยา': m.name,
        'ขนาดบรรจุ': m.size,
        'ราคาต้นทุนมาตรฐาน (บาท)': m.cost,
        'ต้นทุนต่อหน่วย (บาท)': m.unitCost,
        'จำนวนจ่าย รพ.สต. ในเครือข่าย (หน่วย)': agg.qty,
        'จำนวนจ่าย รพ.แม่ข่าย (หน่วย)': agg.hospQty || 0,
        'รวมจ่ายทั้งสิ้นทั้งอำเภอ (หน่วย)': agg.qty + (agg.hospQty || 0),
        'รวมต้นทุนจ่ายยา รพ.สต. (บาท)': Math.round(agg.cost * 100) / 100,
        'ยอดเรียกเก็บ รพ.สต. (บาท)': Math.round(agg.charge * 100) / 100,
        'ส่วนต่างกำไรประมาณการ (บาท)': Math.round((agg.charge - agg.cost) * 100) / 100,
        'หมายเหตุอัตรา/เงื่อนไข': m.monthlyRateNote || '-',
      };
    });

    // Sheet 3: ยอดชดเชย PPFS ตามหน้าตั้งค่าเครือข่าย
    const ppfsSheetData = network.units.map(item => ({
      'รหัส รพ.สต.': item.code,
      'ชื่อ รพ.สต.': item.name,
      'ชดเชย Triferdine (บาท)': item.ppfs.triferdine_paid,
      'ชดเชย Folic (บาท)': item.ppfs.folic_paid,
    }));

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(pcuSheetData);
    const ws2 = XLSX.utils.json_to_sheet(masterSheetData);
    const ws3 = XLSX.utils.json_to_sheet(ppfsSheetData);
    XLSX.utils.book_append_sheet(wb, ws1, 'สรุปจัดสรรกำไร รพ.สต.');
    XLSX.utils.book_append_sheet(wb, ws2, 'รายการยาและเวชภัณฑ์');
    XLSX.utils.book_append_sheet(wb, ws3, 'ชดเชย PPFS');

    XLSX.writeFile(wb, `PCU_Drug_Profit_Reconciliation_${selectedCategory}_${startDate}_to_${endDate}.xlsx`);
  };

  // Export Diag Audit to Excel
  const handleExportAuditExcel = async () => {
    setExportingAudit(true);
    try {
      setAuditError(null);
      const params = new URLSearchParams({
        startDate,
        endDate,
        status: auditStatusFilter,
        search: auditSearch,
        page: '1',
        limit: '10000',
      });
      if (auditHcode !== 'all') {
        params.append('hcode', auditHcode);
      }
      const res = await fetch(`/api/pcu-herbal/diag-audit?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success || !json.data?.items) throw new Error(json.error || 'อ่านรายการไม่สำเร็จ');
      const exportItems: DiagAuditItem[] = json.data.items;

      const rows = exportItems.map((item, idx) => ({
        'ลำดับ': idx + 1,
        'วันที่รับบริการ': item.vstdate,
        'รหัส รพ.สต.': item.pcu_code,
        'ชื่อ รพ.สต.': item.pcu_name,
        'VN': item.vn,
        'HN': item.hn,
        'ชื่อ-สกุล ผู้ป่วย': item.patient_name,
        'รายการยา': item.drug_name,
        'จำนวนที่จ่าย': item.qty,
        'มูลค่า (บาท)': item.sum_price,
        'PDX (รหัสโรคหลัก)': item.pdx,
        'รหัสโรคทั้งหมด': item.all_diags.join(', '),
        'สถานะการตรวจ': item.audit_status === 'valid' ? 'ถูกต้อง' : item.audit_status === 'mismatch' ? 'ยาไม่สัมพันธ์กับโรค (เสี่ยงติด C / ชดเชย 0 บาท)' : 'ไม่ระบุรหัสโรค/มีแต่รหัสตรวจสุขภาพ',
        'กลุ่มข้อบ่งใช้ยา': item.indication_group,
        'ปัญหา/สาเหตุ': item.issue_reason,
        'รหัส ICD-10 แนะนำให้แก้ไข': item.recommended_diags.join(', '),
      }));

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, 'ผลตรวจวินิจฉัยยาสมุนไพร');
      XLSX.writeFile(wb, `PCU_Herbal_Diag_Audit_${auditHcode}_${auditStatusFilter}_${startDate}_to_${endDate}.xlsx`);
    } catch (err) {
      console.error('Export error:', err);
      setAuditError(`ส่งออก Excel ไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`);
    } finally {
      setExportingAudit(false);
    }
  };

  const otherDrug = (row: { hsub_ae_drug?: number; hsub_dmis_drug?: number }) => (row.hsub_ae_drug || 0) + (row.hsub_dmis_drug || 0);
  // ยอดรวมจากเซิร์ฟเวอร์ไม่มียาอื่น (AE และ DMIS) จึงรวมจากแต่ละแห่ง
  const otherDrugTotal = (data?.pcus || []).reduce((sum, pcu) => sum + otherDrug(pcu), 0);
  const isMainOnly = Boolean(hospital.code) && selectedHcode === hospital.code;
  const mainUnit = { code: hospital.code, name: mainLabel };
  const unitsWithItem = (herbalId: number) => (data?.pcus || [])
    .filter((pcu) => pcu.item_breakdown?.some((entry) => entry.herbal_id === herbalId && entry.dispense_count > 0))
    .map((pcu) => ({ code: pcu.pcu_code, name: pcu.pcu_name }));
  const setConfig = (code: string, patch: Partial<PcuConfigItem>) =>
    setPcuConfigs((prev) => prev.map((item) => (item.code === code ? { ...item, ...patch } : item)));
  const auditUnitName = auditHcode === 'all' ? '' : auditHcode === hospital.code ? mainLabel : network.units.find((unit) => unit.code === auditHcode)?.name || auditHcode;

  return (
    <div className="wp ar-page">
      <WorkHead title="ตรวจการจ่ายยา รพ.สต." subtitle="เทียบยาสมุนไพร Triferdine และ Folic ที่จ่ายจริงกับยอดชดเชย และตรวจรหัสโรคที่ทำให้เบิกไม่ได้">
        <button type="button" className="wp-button" onClick={openConfigModal}>ตั้งค่าการเชื่อมต่อ</button>
        <button type="button" className="wp-button" onClick={handleTestConnections} disabled={testingConn}>{testingConn ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ'}</button>
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={!data || loading}>ส่งออก Excel</button>
      </WorkHead>
      <NetworkNav current="pcuHerbal" />

      <section className="wp-panel" aria-label="ตัวกรอง">
        <div className="ar-fields is-first">
          <Field label="หน่วยบริการ">
            <select value={selectedHcode} onChange={(e) => setSelectedHcode(e.target.value)}>
              <option value="all">ทุก รพ.สต. และ รพ.แม่ข่าย</option>
              {hospital.code && <option value={hospital.code}>{hospital.code} {mainLabel}</option>}
              {network.units.map((unit) => <option key={unit.code} value={unit.code}>{unit.code} {unit.name}</option>)}
            </select>
          </Field>
          <Field label="หมวดยา">
            <select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value as DrugCategory)}>
              {DRUG_CATEGORIES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="ตั้งแต่วันที่"><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label="ถึงวันที่"><input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          <button type="button" className="wp-button" onClick={loadSummary} disabled={loading}>{loading ? 'กำลังโหลด...' : 'โหลดใหม่'}</button>
        </div>
      </section>

      {actionError && <Notice tone="danger" title={actionError} actions={<button type="button" className="wp-button is-small" onClick={() => setActionError(null)}>ปิด</button>} />}
      {connStatus && (
        <Notice
          tone={connStatus.every((unit) => unit.connected) ? 'success' : 'danger'}
          title={`ผลทดสอบการเชื่อมต่อ: ต่อได้ ${connStatus.filter((unit) => unit.connected).length} จาก ${connStatus.length} แห่ง`}
          actions={<button type="button" className="wp-button is-small" onClick={() => setConnStatus(null)}>ปิด</button>}
        >
          {connStatus.some((unit) => !unit.connected) && (
            <ul className="rs-list">{connStatus.filter((unit) => !unit.connected).map((unit) => <li key={unit.code}>{unit.name} ({unit.code}): {unit.diagnostics || unit.error}</li>)}</ul>
          )}
        </Notice>
      )}
      {error && <Notice tone="danger" title="โหลดข้อมูลจ่ายยาไม่สำเร็จ" detail={error} actions={<button type="button" className="wp-button is-small" onClick={loadSummary}>ลองใหม่</button>} />}
      {!loading && <OfflineNotice units={data?.pcus || []} effect="จำนวนและทุนของแห่งเหล่านี้เป็น 0 ยอดกำไรและพึงจ่ายจึงสูงกว่าความจริง" />}
      {loading && <p className="wp-panel wp-empty" role="status">กำลังอ่านข้อมูลจ่ายยาจาก รพ.สต. ...</p>}

      {!loading && data && (
        <>
          <Metrics>
            <Metric label="จำนวนครั้งจ่ายยา" value={count(data.grand_total.total_dispense_count)} unit="ครั้ง" note={`${count(data.grand_total.total_dispensed_qty)} หน่วย`} />
            <Metric label="ทุนยา" value={baht(data.grand_total.total_drug_cost)} unit="บาท" note={`เรียกเก็บ ${baht(data.grand_total.total_charge_amt)}`} />
            <Metric label="ชดเชย H-Sub" value={baht(data.grand_total.hsub_total_paid)} unit="บาท" note={`สมุนไพร ${baht(data.grand_total.hsub_hc_drug)} · ยาอื่น ${baht(otherDrugTotal)}`} />
            <Metric label="กำไรหลังหักทุนยา" value={baht(data.grand_total.gross_profit)} unit="บาท" note="ยังไม่หักทุน PPFS ยอดจ่ายจริงดูที่หน้าคำนวณจ่ายเงิน" />
          </Metrics>

          <ArTabs
            label="มุมมองข้อมูล"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'summary', label: 'สรุปราย รพ.สต.' },
              { key: 'master_items', label: 'รายการยา' },
              { key: 'diag_audit', label: 'ตรวจรหัสโรคกับยา' },
              { key: 'rates_info', label: 'เกณฑ์ Triferdine และ Folic' },
            ]}
          />

          {activeTab === 'summary' && (
            <>
              <section className="wp-panel" aria-label="สรุปราย รพ.สต.">
                <div className="wp-listbar"><strong>{data.pcus.length} แห่ง</strong><span>จำนวนเงินเป็นบาท</span></div>
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>หน่วยบริการ</th><th className="is-right">ครั้งที่จ่าย</th><th className="is-right">ปริมาณ (หน่วย)</th><th className="is-right">ทุนยา</th><th className="is-right">ส่งเบิก</th>
                        <th className="is-right">ชดเชยสมุนไพร</th><th className="is-right">ชดเชยยาอื่น</th><th className="is-right">ชดเชย H-Sub</th><th className="is-right">กำไร</th><th className="is-right">อัตรากำไร</th><th>ผู้ป่วย</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.pcus.map((pcu) => (
                        <tr key={pcu.pcu_code}>
                          <td data-label="หน่วยบริการ" className="is-name"><strong>{pcu.pcu_name}</strong><small>{pcu.pcu_code}</small>{!pcu.is_online && <small className="is-danger">ต่อฐานข้อมูลไม่ได้</small>}</td>
                          <td data-label="ครั้งที่จ่าย" className="is-right">{count(pcu.total_dispense_count)}</td>
                          <td data-label="ปริมาณ" className="is-right">{count(pcu.total_dispensed_qty)}</td>
                          <td data-label="ทุนยา" className="is-right">{baht(pcu.total_drug_cost)}</td>
                          <td data-label="ส่งเบิก" className="is-right">{baht(pcu.hsub_claim_amt)}</td>
                          <td data-label="ชดเชยสมุนไพร" className="is-right">{baht(pcu.hsub_hc_drug)}</td>
                          <td data-label="ชดเชยยาอื่น" className="is-right">{baht(otherDrug(pcu))}</td>
                          <td data-label="ชดเชย H-Sub" className="is-right"><strong>{baht(pcu.hsub_total_paid)}</strong></td>
                          <td data-label="กำไร" className="is-right">{signed(pcu.gross_profit)}</td>
                          <td data-label="อัตรากำไร" className="is-right">{pcu.margin_percentage}%</td>
                          <td data-label="ผู้ป่วย"><button type="button" className="wp-button is-small" aria-label={`ดูผู้ป่วยของ ${pcu.pcu_name}`} onClick={() => setDrill({ title: 'รายการจ่ายยา', units: [{ code: pcu.pcu_code, name: pcu.pcu_name }] })}>ดูรายคน</button></td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>รวม</td>
                        <td data-label="ครั้งที่จ่าย" className="is-right">{count(data.grand_total.total_dispense_count)}</td>
                        <td data-label="ปริมาณ" className="is-right">{count(data.grand_total.total_dispensed_qty)}</td>
                        <td data-label="ทุนยา" className="is-right">{baht(data.grand_total.total_drug_cost)}</td>
                        <td data-label="ส่งเบิก" className="is-right">{baht(data.grand_total.hsub_claim_amt)}</td>
                        <td data-label="ชดเชยสมุนไพร" className="is-right">{baht(data.grand_total.hsub_hc_drug)}</td>
                        <td data-label="ชดเชยยาอื่น" className="is-right">{baht(otherDrugTotal)}</td>
                        <td data-label="ชดเชย H-Sub" className="is-right">{baht(data.grand_total.hsub_total_paid)}</td>
                        <td data-label="กำไร" className="is-right">{signed(data.grand_total.gross_profit)}</td>
                        <td data-label="อัตรากำไร" className="is-right">{data.grand_total.hsub_total_paid > 0 ? ((data.grand_total.gross_profit / data.grand_total.hsub_total_paid) * 100).toFixed(1) : 0}%</td>
                        <td className="is-empty" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              {data.hospital && !isMainOnly && (
                <section className="wp-panel" aria-label="เทียบ รพ.แม่ข่ายกับ รพ.สต.">
                  <div className="ar-panel-head">
                    <div><h2>เทียบ รพ.แม่ข่ายกับ รพ.สต.</h2><p>ยอดของ รพ.แม่ข่ายไม่รวมในตารางด้านบน</p></div>
                    <div className="wp-actions"><button type="button" className="wp-button" onClick={() => setDrill({ title: 'รายการจ่ายยา', units: [mainUnit] })}>ดูรายคนของ รพ.แม่ข่าย</button></div>
                  </div>
                  <div className="wp-table-wrap">
                    <table className="wp-table">
                      <thead><tr><th>รายการ</th><th className="is-right">รพ.แม่ข่าย</th><th className="is-right">รพ.สต. ที่แสดง</th><th className="is-right">รวม</th></tr></thead>
                      <tbody>
                        {[
                          { label: 'ครั้งที่จ่ายยา', main: data.hospital.total_dispense_count, units: data.grand_total.total_dispense_count, format: count },
                          { label: 'ปริมาณยา (หน่วย)', main: data.hospital.total_dispensed_qty, units: data.grand_total.total_dispensed_qty, format: count },
                          { label: 'ทุนยา (บาท)', main: data.hospital.total_drug_cost, units: data.grand_total.total_drug_cost, format: baht },
                          { label: 'เรียกเก็บ (บาท)', main: data.hospital.total_charge_amt, units: data.grand_total.total_charge_amt, format: baht },
                          { label: 'ชดเชย PPFS (บาท)', main: data.hospital.ppfs_total_paid || 0, units: data.grand_total.ppfs_total_paid || 0, format: baht },
                        ].map((row) => (
                          <tr key={row.label}>
                            <td data-label="รายการ">{row.label}</td>
                            <td data-label="รพ.แม่ข่าย" className="is-right">{row.format(row.main)}</td>
                            <td data-label="รพ.สต." className="is-right">{row.format(row.units)}</td>
                            <td data-label="รวม" className="is-right">{row.format(row.main + row.units)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {data.hospital.ppfs_url && <p className="rs-note nf-pad"><a href={data.hospital.ppfs_url} target="_blank" rel="noopener noreferrer">เปิด PPFS MIS ของ รพ.แม่ข่าย</a></p>}
                </section>
              )}
            </>
          )}

          {activeTab === 'master_items' && (
            <section className="wp-panel" aria-label="รายการยา">
              <div className="wp-toolbar">
                <input type="search" aria-label="ค้นหายา" placeholder="ชื่อยา ขนาด หรือลำดับ" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
              </div>
              <div className="wp-listbar"><strong>{count(filteredMasterItems.length)} รายการ</strong><span>จำนวนเงินเป็นบาท</span></div>
              {filteredMasterItems.length === 0 ? <p className="wp-empty">ไม่พบยาตามคำค้นนี้</p> : (
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>รายการยา</th><th className="is-right">ทุน/ขนาดบรรจุ</th><th className="is-right">ทุน/หน่วย</th><th className="is-right">{isMainOnly ? 'รพ.แม่ข่ายจ่าย' : 'รพ.สต. จ่าย'}</th>
                        {selectedHcode === 'all' && <th className="is-right">รพ.แม่ข่ายจ่าย</th>}
                        <th className="is-right">ทุนรวม</th><th className="is-right">เรียกเก็บ</th><th className="is-right">ส่วนต่าง</th><th>ผู้ป่วย</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMasterItems.map((item) => {
                        const agg = masterItemAggregates.get(item.id) || { qty: 0, cost: 0, charge: 0, count: 0, hospQty: 0, hospCost: 0, hospCharge: 0 };
                        const margin = agg.charge - agg.cost;
                        const drillTitle = `${item.name} (ขนาด ${item.size})`;
                        return (
                          <tr key={item.id}>
                            <td data-label="รายการยา" className="is-name">
                              <strong>{item.name}</strong>
                              <small>ลำดับ {item.id} · {item.category === 'iron_folic' ? 'เหล็กและโฟลิก' : 'สมุนไพร'} · ขนาด {item.size}</small>
                              {item.monthlyRateNote && <small>{item.monthlyRateNote}</small>}
                            </td>
                            <td data-label="ทุน/บรรจุ" className="is-right">{baht(item.cost)}</td>
                            <td data-label="ทุน/หน่วย" className="is-right">{item.unitCost.toFixed(3)}</td>
                            <td data-label={isMainOnly ? 'แม่ข่ายจ่าย' : 'รพ.สต. จ่าย'} className="is-right">{count(agg.qty)}</td>
                            {selectedHcode === 'all' && <td data-label="แม่ข่ายจ่าย" className="is-right">{count(agg.hospQty)}</td>}
                            <td data-label="ทุนรวม" className="is-right">{baht(agg.cost)}</td>
                            <td data-label="เรียกเก็บ" className="is-right">{baht(agg.charge)}</td>
                            <td data-label="ส่วนต่าง" className="is-right"><span className={margin < 0 ? 'nf-loss' : undefined}>{signed(margin)}</span></td>
                            <td data-label="ผู้ป่วย">
                              <div className="wp-actions">
                                {agg.count > 0 && <button type="button" className="wp-button is-small" aria-label={`ดูผู้ป่วยที่ได้ ${item.name} จาก${isMainOnly ? ' รพ.แม่ข่าย' : ' รพ.สต.'}`} onClick={() => setDrill({ title: drillTitle, herbalId: item.id, units: isMainOnly ? [mainUnit] : unitsWithItem(item.id) })}>{isMainOnly ? 'รพ.แม่ข่าย' : 'รพ.สต.'}</button>}
                                {selectedHcode === 'all' && agg.hospQty > 0 && <button type="button" className="wp-button is-small" aria-label={`ดูผู้ป่วยที่ได้ ${item.name} จาก รพ.แม่ข่าย`} onClick={() => setDrill({ title: drillTitle, herbalId: item.id, units: [mainUnit] })}>รพ.แม่ข่าย</button>}
                                {agg.count === 0 && agg.hospQty === 0 && <span className="wp-number">ไม่มีจ่าย</span>}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === 'rates_info' && (
            <div className="rs-split">
              <section className="wp-panel" aria-label="ชดเชย PPFS ราย รพ.สต.">
                <div className="ar-panel-head"><div><h2>ชดเชย PPFS ราย รพ.สต.</h2><p>ตามที่บันทึกไว้ที่ ตั้งค่าระบบ › ขอบเขตบริการ</p></div></div>
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead><tr><th>หน่วยบริการ</th><th className="is-right">Triferdine (บาท)</th><th className="is-right">Folic (บาท)</th></tr></thead>
                    <tbody>
                      {network.units.map((item) => (
                        <tr key={item.code}>
                          <td data-label="หน่วยบริการ"><span>{item.name}</span><small>{item.code}</small></td>
                          <td data-label="Triferdine" className="is-right">{baht(item.ppfs.triferdine_paid)}</td>
                          <td data-label="Folic" className="is-right">{baht(item.ppfs.folic_paid)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>รวม</td>
                        <td data-label="Triferdine" className="is-right">{baht(network.units.reduce((sum, item) => sum + item.ppfs.triferdine_paid, 0))}</td>
                        <td data-label="Folic" className="is-right">{baht(network.units.reduce((sum, item) => sum + item.ppfs.folic_paid, 0))}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
              <section className="wp-panel" aria-label="ทุน Triferdine และเกณฑ์ Folic">
                <div className="ar-panel-head"><div><h2>ทุน Triferdine 150 mg รายเดือน</h2><p>กล่องละ 30 เม็ด คิดตามเดือนที่มารับบริการ</p></div></div>
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead><tr><th>ช่วงเดือน</th><th className="is-right">ต่อกล่อง (บาท)</th><th className="is-right">ต่อเม็ด (บาท)</th></tr></thead>
                    <tbody>
                      {TRIFERDINE_MONTHLY_TIERS.map((tier) => (
                        <tr key={tier.month}>
                          <td data-label="ช่วงเดือน">{tier.month}</td>
                          <td data-label="ต่อกล่อง" className="is-right">{tier.priceBox.toFixed(2)}</td>
                          <td data-label="ต่อเม็ด" className="is-right">{tier.priceTab.toFixed(5)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="ar-panel-head"><h2>เกณฑ์ Folic Acid</h2></div>
                <dl className="rs-facts nf-pad">
                  <div><dt>ทุน</dt><dd>0.12 บาทต่อเม็ด</dd></div>
                  <div><dt>1 คอร์ส</dt><dd>52 เม็ด ทุน 6.24 บาท</dd></div>
                  <div><dt>ชดเชย</dt><dd>80.00 บาทต่อคอร์ส</dd></div>
                  <div><dt>ส่วนต่าง</dt><dd>73.76 บาทต่อคอร์ส</dd></div>
                </dl>
              </section>
            </div>
          )}

          {activeTab === 'diag_audit' && (
            <>
              <details className="wp-panel wp-details">
                <summary>ทำไมจ่ายยาแล้วได้ชดเชย 0 บาท</summary>
                <div className="rs-note">
                  ยาสมุนไพรต้องมีรหัสโรค (ICD-10 หรือ U-Code) ที่สัมพันธ์กับสรรพคุณยา หากรหัสไม่ตรง เช่น จ่ายครีมไพลแต่ลงฟันผุ (K020)
                  จ่ายขมิ้นชันแต่ลงปวดกล้ามเนื้อ (M791) หรือมีแต่รหัสตรวจสุขภาพ (Z000) สปสช. จะไม่จ่ายชดเชย
                </div>
              </details>
              {auditError && <Notice tone="danger" title={auditError} actions={<button type="button" className="wp-button is-small" onClick={() => void loadDiagAudit()}>ลองใหม่</button>} />}

              {auditData?.summary && (
                <section className="wp-panel" aria-label="ผลตรวจราย รพ.สต.">
                  <div className="wp-listbar">
                    <span>มูลค่าที่เสี่ยงไม่ได้ชดเชย <strong>{baht(auditData.summary.at_risk_value_baht)} บาท</strong></span>
                    <span>รหัสโรคมีปัญหา <strong>{auditData.summary.error_rate_pct}%</strong> จาก {count(auditData.summary.total_prescriptions)} ครั้ง</span>
                  </div>
                  <div className="wp-table-wrap">
                    <table className="wp-table">
                      <thead><tr><th>หน่วยบริการ</th><th className="is-right">จ่ายทั้งหมด</th><th className="is-right">รหัสโรคมีปัญหา</th><th className="is-right">อัตรา</th><th className="is-right">เสี่ยงไม่ได้ชดเชย (บาท)</th><th>กรอง</th></tr></thead>
                      <tbody>
                        {auditData.summary.pcu_breakdown.map((pcu) => {
                          const isSelected = auditHcode === pcu.pcu_code;
                          return (
                            <tr key={pcu.pcu_code} className={isSelected ? 'is-selected' : undefined}>
                              <td data-label="หน่วยบริการ"><span>{pcu.pcu_name}</span><small>{pcu.pcu_code}</small></td>
                              <td data-label="จ่ายทั้งหมด" className="is-right">{count(pcu.total_prescriptions)}</td>
                              <td data-label="มีปัญหา" className="is-right">{count(pcu.mismatch_cnt + pcu.missing_cnt)}</td>
                              <td data-label="อัตรา" className="is-right"><Pill tone={pcu.error_rate_pct > 10 ? 'danger' : pcu.error_rate_pct > 5 ? 'warning' : 'success'}>{pcu.error_rate_pct}%</Pill></td>
                              <td data-label="เสี่ยง (บาท)" className="is-right">{baht(pcu.at_risk_value_baht)}</td>
                              <td data-label="กรอง"><button type="button" className="wp-button is-small" aria-pressed={isSelected} aria-label={`${isSelected ? 'เลิกกรอง' : 'ดูเฉพาะ'} ${pcu.pcu_name}`} onClick={() => { setAuditHcode(isSelected ? 'all' : pcu.pcu_code); setAuditPage(1); }}>{isSelected ? 'เลิกกรอง' : 'ดูแห่งนี้'}</button></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <section className="wp-panel" aria-label="รายการที่ตรวจ">
                <CountTabs
                  label="ผลตรวจ"
                  value={auditStatusFilter}
                  onChange={(key) => { setAuditStatusFilter(key); setAuditPage(1); }}
                  items={[
                    { key: 'mismatch', label: 'ยาไม่ตรงกับโรค', count: auditData?.summary.mismatch_cnt || 0, tone: 'danger' },
                    { key: 'missing', label: 'ขาดรหัสโรค', count: auditData?.summary.missing_cnt || 0, tone: 'warning' },
                    { key: 'valid', label: 'ถูกต้อง', count: auditData?.summary.valid_cnt || 0 },
                    { key: 'all', label: 'ทั้งหมด', count: auditData?.summary.total_prescriptions || 0 },
                  ]}
                />
                <div className="wp-toolbar nf-bar">
                  <Field label="หน่วยบริการ">
                    <select value={auditHcode} onChange={(e) => { setAuditHcode(e.target.value); setAuditPage(1); }}>
                      <option value="all">ทุก รพ.สต. และ รพ.แม่ข่าย</option>
                      {hospital.code && <option value={hospital.code}>{hospital.code} {mainLabel}</option>}
                      {network.units.map((unit) => <option key={unit.code} value={unit.code}>{unit.code} {unit.name}</option>)}
                    </select>
                  </Field>
                  <SearchBox label="ค้นหารายการ" placeholder="ชื่อผู้ป่วย, HN, VN, ชื่อยา หรือรหัสโรค" value={auditSearch} onSearch={(text) => { setAuditSearch(text); setAuditPage(1); }} />
                  <div className="wp-actions"><button type="button" className="wp-button" onClick={handleExportAuditExcel} disabled={exportingAudit || !auditData?.items?.length}>{exportingAudit ? 'กำลังสร้างไฟล์...' : 'ส่งออก Excel ที่กรองไว้'}</button></div>
                </div>
                <div className="wp-listbar"><strong>{count(auditData?.total)} รายการ</strong>{auditUnitName && <span>เฉพาะ {auditUnitName}</span>}</div>
                {auditLoading ? <p className="wp-empty" role="status">กำลังตรวจรหัสโรคกับยา...</p> : !auditData || auditData.items.length === 0 ? (!auditError && <p className="wp-empty">ไม่พบรายการตามเงื่อนไขนี้</p>) : (
                  <div className="wp-table-wrap">
                    <table className="wp-table">
                      <thead><tr><th>วันที่</th><th>รพ.สต.</th><th>ผู้ป่วย</th><th>ยา</th><th className="is-right">มูลค่า (บาท)</th><th>รหัสโรคที่บันทึก</th><th>ผลตรวจ</th><th>รหัสที่แนะนำ</th></tr></thead>
                      <tbody>
                        {auditData.items.map((item, idx) => (
                          <tr key={`${item.vn}-${item.drug_name}-${idx}`}>
                            <td data-label="วันที่" className="is-nowrap">{item.vstdate}</td>
                            <td data-label="รพ.สต."><span>{item.pcu_name.replace('รพ.สต.บ้าน', '').replace('รพ.สต.', '')}</span><small>{item.pcu_code}</small></td>
                            <td data-label="ผู้ป่วย" className="is-name"><span>{item.patient_name}</span><small>HN {item.hn} · VN {item.vn}</small></td>
                            <td data-label="ยา" className="is-name"><span>{item.drug_name}</span><small>จำนวน {count(item.qty)} · {item.indication_group}</small></td>
                            <td data-label="มูลค่า" className="is-right">{baht(item.sum_price)}</td>
                            <td data-label="รหัสโรค">
                              {item.all_diags.length === 0 ? <span className="wp-number">ไม่มีรหัสโรค</span> : (
                                <div className="rs-pills">{item.all_diags.map((d) => <Pill key={d} tone={d === item.pdx ? 'info' : 'neutral'}>{d}{d === item.pdx && ' หลัก'}</Pill>)}</div>
                              )}
                            </td>
                            <td data-label="ผลตรวจ" className="is-status">
                              {item.audit_status === 'valid' ? <Pill tone="success">ถูกต้อง</Pill> : item.audit_status === 'mismatch' ? <Pill tone="danger">ยาไม่ตรงกับโรค</Pill> : <Pill tone="warning">ขาดรหัสโรค</Pill>}
                              {item.audit_status !== 'valid' && <small>{item.issue_reason}</small>}
                            </td>
                            <td data-label="รหัสที่แนะนำ">{item.recommended_diags.length > 0 ? item.recommended_diags.join(', ') : '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {auditData && <Pager page={auditPage - 1} pageCount={auditData.totalPages} setPage={(value) => setAuditPage(value + 1)} />}
              </section>
            </>
          )}
        </>
      )}

      {drill && <PcuDrillDialog target={drill} startDate={startDate} endDate={endDate} category={selectedCategory} onClose={() => setDrill(null)} />}

      {configModalOpen && (
        <RsDialog
          title="ตั้งค่าการเชื่อมต่อฐานข้อมูล รพ.สต."
          subtitle="เพิ่มหรือแก้รายชื่อหน่วยบริการที่ ตั้งค่าระบบ › ขอบเขตบริการ"
          size="wide"
          closeOnBackdrop={false}
          closeDisabled={savingConfig}
          onClose={() => setConfigModalOpen(false)}
          footer={
            <>
              <button type="button" className="wp-button" onClick={handleTestAllConfigs} disabled={savingConfig || testingAllConfigs}>{testingAllConfigs ? 'กำลังทดสอบ...' : 'ทดสอบทุกแห่ง'}</button>
              <button type="button" className="wp-button is-primary" onClick={handleSaveConfigs} disabled={savingConfig}>{savingConfig ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}</button>
            </>
          }
        >
          {configError && <Notice tone="danger" title={configError} />}
          <p className="rs-note">หากทดสอบแล้วขึ้น Timeout (ETIMEDOUT) แปลว่าเครื่องเซิร์ฟเวอร์ยังไม่ได้ต่อวงเครือข่าย GDCC ให้ต่อ VPN pho4701.health หรือตรวจเส้นทางไปยัง IP ของ รพ.สต.</p>
          <div className="wp-table-wrap">
            <table className="wp-table nf-config">
              <thead><tr><th>รพ.สต.</th><th>Host / IP</th><th>Port</th><th>Database</th><th>Username</th><th>Password</th><th>ทดสอบ</th></tr></thead>
              <tbody>
                {pcuConfigs.map((pcu) => {
                  const testRes = testResults[pcu.code];
                  const showPwd = showPasswords[pcu.code] || false;
                  return (
                    <tr key={pcu.code}>
                      <td data-label="รพ.สต."><strong>{pcu.name}</strong><small>{pcu.code}</small></td>
                      <td data-label="Host / IP"><input aria-label={`Host ของ ${pcu.name}`} value={pcu.host} onChange={(e) => setConfig(pcu.code, { host: e.target.value })} /></td>
                      <td data-label="Port" className="is-port"><input aria-label={`Port ของ ${pcu.name}`} type="number" value={pcu.port} onChange={(e) => setConfig(pcu.code, { port: Number(e.target.value) || 3306 })} /></td>
                      <td data-label="Database"><input aria-label={`Database ของ ${pcu.name}`} value={pcu.db} onChange={(e) => setConfig(pcu.code, { db: e.target.value })} /></td>
                      <td data-label="Username"><input aria-label={`Username ของ ${pcu.name}`} autoComplete="off" value={pcu.user} onChange={(e) => setConfig(pcu.code, { user: e.target.value })} /></td>
                      <td data-label="Password">
                        <div className="nf-pass">
                          <input aria-label={`Password ของ ${pcu.name}`} type={showPwd ? 'text' : 'password'} autoComplete="new-password" value={pcu.pass} placeholder={pcu.hasPassword ? 'เว้นว่าง = ใช้รหัสเดิม' : 'รหัสผ่าน MySQL'} onChange={(e) => setConfig(pcu.code, { pass: e.target.value })} />
                          <button type="button" className="wp-button is-small" aria-label={`${showPwd ? 'ซ่อน' : 'แสดง'}รหัสผ่านของ ${pcu.name}`} onClick={() => setShowPasswords((prev) => ({ ...prev, [pcu.code]: !showPwd }))}>{showPwd ? 'ซ่อน' : 'แสดง'}</button>
                        </div>
                      </td>
                      <td data-label="ทดสอบ">
                        <button type="button" className="wp-button is-small" aria-label={`ทดสอบ ${pcu.name}`} disabled={testingCode === pcu.code} onClick={() => handleTestSingle(pcu)}>{testingCode === pcu.code ? 'กำลังทดสอบ' : 'ทดสอบ'}</button>
                        {testRes && <small className={testRes.connected ? 'is-success' : 'is-danger'} role="status">{testRes.connected ? 'ต่อได้' : `ต่อไม่ได้: ${testRes.diagnostics || testRes.error}`}</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </RsDialog>
      )}
    </div>
  );
};

export default PcuHerbalReconcilePage;
