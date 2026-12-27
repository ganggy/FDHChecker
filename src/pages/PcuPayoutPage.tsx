import { useHospitalProfile } from '../hooks/useHospitalProfile';
import { EMPTY_PPFS, hosxpCostAfterPpfs, ppfsCostOf, ppfsUrlOf } from '../utils/ppfsCost';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { NetworkNav, OfflineNotice } from '../components/NetworkFinanceParts';
import { RsDialog } from '../components/RepStmParts';
import { Field, Notice, WorkHead } from '../components/WorkPage';
import { baht, count, DRUG_CATEGORIES, minus, signed, type DrugCategory } from '../utils/networkFinance';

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
  total_reimbursed?: number;
  hsub_total_paid: number;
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
    total_reimbursed?: number;
    hsub_total_paid: number;
    ppfs_triferdine_paid?: number;
    ppfs_folic_paid?: number;
    ppfs_total_paid?: number;
    total_revenue?: number;
    gross_profit: number;
    payable_profit: number;
  };
  pcus: PcuHerbalSummary[];
}

export interface PcuPayoutRow {
  code: string;
  name: string;
  host: string;
  dispenseCount: number;
  dispensedQty: number;
  actualCost: number;
  grossReimbursed: number;
  hsubClaimAmt: number;
  hsubHcDrug: number;
  hsubOtherDrug: number;
  hsubDrugPaid: number;
  ppfsTriferdinePaid: number;
  ppfsFolicPaid: number;
  ppfsTotalPaid: number;
  ppfsUrl: string;
  herbalReimbursed: number;
  triferdineReimbursed: number;
  folicReimbursed: number;
  ppfsTrifCost: number;
  ppfsFolicCost: number;
  ppfsTotalCost: number;
  herbalCost: number;
  /** ทุน Triferdine และ Folic ใน HOSxP ที่ไม่นับใน (3) เพราะหักใน (2) แล้ว */
  ppfsOverlap: number;
  deductedCost: number;
  costDeductionLabel: string;
  grossMargin: number;
  /** ส่วนที่ รพ.แม่ข่ายเก็บไว้เมื่อแบ่งให้ รพ.สต. ไม่ถึง 100% */
  retainedAmount: number;
  adminFeeDeducted: number;
  mismatchAtRisk: number;
  withheldAmount: number;
  netPayable: number;
  effectiveRate: number;
}

/** แปลงตัวเลขเป็นคำอ่านภาษาไทยสำหรับใบสำคัญจ่ายเงิน */
export function thaiBahtText(num: number): string {
  if (isNaN(num) || num === 0) return 'ศูนย์บาทถ้วน';
  if (num < 0) return 'ลบ' + thaiBahtText(Math.abs(num));

  num = Math.round(num * 100) / 100;
  const parts = num.toFixed(2).split('.');
  const integerPart = parts[0];
  const decimalPart = parts[1];

  const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const positions = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

  function convertGroup(s: string): string {
    let res = '';
    const len = s.length;
    for (let i = 0; i < len; i++) {
      const digit = parseInt(s[i], 10);
      const pos = len - i - 1;
      if (digit !== 0) {
        if (pos === 1 && digit === 1) {
          res += 'สิบ';
        } else if (pos === 1 && digit === 2) {
          res += 'ยี่สิบ';
        } else if (pos === 0 && digit === 1 && len > 1 && s[len - 2] !== '0') {
          res += 'เอ็ด';
        } else {
          res += digits[digit] + positions[pos];
        }
      }
    }
    return res;
  }

  function convertInteger(s: string): string {
    if (s === '0' || !s) return '';
    let res = '';
    const milGroups: string[] = [];
    while (s.length > 6) {
      milGroups.unshift(s.slice(-6));
      s = s.slice(0, -6);
    }
    milGroups.unshift(s);

    for (let i = 0; i < milGroups.length; i++) {
      const g = milGroups[i];
      const gText = convertGroup(g);
      if (gText) {
        res += gText;
        if (i < milGroups.length - 1) {
          res += 'ล้าน';
        }
      }
    }
    return res;
  }

  let text = convertInteger(integerPart) + 'บาท';
  if (decimalPart === '00' || !decimalPart) {
    text += 'ถ้วน';
  } else {
    const decGroup = convertGroup(decimalPart);
    text += decGroup + 'สตางค์';
  }
  return text;
}

export const PcuPayoutPage: React.FC = () => {
  const { hospital, network } = useHospitalProfile();
  const mainPpfs = network.main_ppfs;
  const mainCost = ppfsCostOf(mainPpfs);
  const mainPpfsUrl = ppfsUrlOf(network.ppfs_url_template, hospital.code);
  const unitPpfs = network.units.reduce((sum, { ppfs }) => ({
    triferdine_qty: sum.triferdine_qty + ppfs.triferdine_qty,
    triferdine_paid: sum.triferdine_paid + ppfs.triferdine_paid,
    folic_qty: sum.folic_qty + ppfs.folic_qty,
    folic_paid: sum.folic_paid + ppfs.folic_paid,
    note: '',
  }), EMPTY_PPFS);
  const unitCost = ppfsCostOf(unitPpfs);

  // Raw data from server
  const [data, setData] = useState<PcuHerbalResponse | null>(null);
  const [auditBreakdown, setAuditBreakdown] = useState<Record<string, number>>({});
  const [auditFailed, setAuditFailed] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filter & Estimation Parameters
  const [startDate, setStartDate] = useState<string>('2025-10-01');
  const [endDate, setEndDate] = useState<string>('2026-10-31');
  const [selectedCategory, setSelectedCategory] = useState<DrugCategory>('all');

  // Cost Deduction Policy:
  // 'actual' = หักตามต้นทุนค่ายาจริงใน HOSxP PCU
  // 'percent' = หักต้นทุนแบบเหมาจ่าย % จากยอดชดเชย (เช่น หัก 40%)
  // 'none' = ไม่หักต้นทุนค่ายา (รพ.สต. รับยอดเต็ม)
  const [costDeductionMode, setCostDeductionMode] = useState<'actual' | 'percent' | 'none'>('actual');
  const [customCostPercent, setCustomCostPercent] = useState<number>(40);

  // PCU Profit Share %: (default 100% คือจ่ายกำไรทั้งหมดให้ รพ.สต.)
  const [pcuProfitSharePercent, setPcuProfitSharePercent] = useState<number>(100);

  // Hospital Admin Fee %: (default 0% คือ รพ.แม่ข่าย ไม่หักค่าบริหาร)
  const [hospitalAdminFeePercent, setHospitalAdminFeePercent] = useState<number>(0);

  // Withhold Mismatch Diag Toggle:
  // หักกันเงินสำรองกรณีตรวจพบว่า Diag ผิดเสี่ยงถูก สปสช. ปฏิเสธ
  const [withholdMismatch, setWithholdMismatch] = useState<boolean>(false);

  // Printable Voucher Modal State
  const [voucherModalOpen, setVoucherModalOpen] = useState<boolean>(false);
  const [selectedVoucherPcuCode, setSelectedVoucherPcuCode] = useState<string>('');
  const [voucherNotes, setVoucherNotes] = useState<string>('เงินชดเชยค่าบริการทางการแพทย์และเวชภัณฑ์สมุนไพร/ธาตุเหล็ก ประจำปีงบประมาณ 2569');

  // Load summary and audit data
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const summaryParams = new URLSearchParams({
        startDate,
        endDate,
        category: selectedCategory,
      });

      // 1. Fetch summary
      const resSummary = await fetch(`/api/pcu-herbal/summary?${summaryParams.toString()}`);
      const jsonSummary = await resSummary.json();
      if (!resSummary.ok || !jsonSummary.success) {
        throw new Error(jsonSummary.error || 'ไม่สามารถโหลดข้อมูลสรุปจ่ายยาได้');
      }
      setData(jsonSummary.data);
      setAuditBreakdown({});
      setAuditFailed(false);

      // 2. Fetch diag audit risk amounts
      try {
        const auditParams = new URLSearchParams({ startDate, endDate, status: 'all', limit: '1' });
        const resAudit = await fetch(`/api/pcu-herbal/diag-audit?${auditParams.toString()}`);
        const jsonAudit = await resAudit.json();
        if (jsonAudit.success && jsonAudit.data?.summary?.pcu_breakdown) {
          const map: Record<string, number> = {};
          for (const b of jsonAudit.data.summary.pcu_breakdown) {
            map[b.pcu_code] = b.at_risk_value_baht || 0;
          }
          setAuditBreakdown(map);
        } else {
          setAuditFailed(true);
        }
      } catch (err) {
        setAuditFailed(true);
        console.warn('Could not load audit breakdown', err);
      }
    } catch (err: any) {
      // ไม่เก็บยอดของช่วงวันที่เดิมไว้ มิฉะนั้นใบสำคัญจะพิมพ์ยอดเก่าคู่กับวันที่ใหม่
      setData(null);
      setError(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedCategory]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Calculate simulated payout table rows
  // Formula: hsub (1) - ทุน PPFS (2) - ทุนยา HOSxP (3) = ยอดจ่ายคืน รพ.สต. สุทธิ
  const payoutRows: PcuPayoutRow[] = useMemo(() => {
    if (!data?.pcus) return [];

    return data.pcus.map((pcu) => {
      const ppfsTriferdinePaid = pcu.ppfs_triferdine_paid || 0;
      const ppfsFolicPaid = pcu.ppfs_folic_paid || 0;
      const ppfsTotalPaid = pcu.ppfs_total_paid || (ppfsTriferdinePaid + ppfsFolicPaid);
      const hsubDrugPaid = pcu.hsub_drug_paid || pcu.hsub_total_paid || 0;
      const ppfsUrl = pcu.ppfs_url || '';

      // PPFS Cost (Triferdine PNC @ 30 ฿ + Ferrofolic @ 6.24 ฿)
      const ppfsCost = ppfsCostOf(network.units.find((unit) => unit.code === pcu.pcu_code)?.ppfs || EMPTY_PPFS);
      const ppfsTrifCost = ppfsCost.trifCost;
      const ppfsFolicCost = ppfsCost.folicCost;
      const ppfsTotalCost = ppfsCost.totalCost;

      // Herbal drug cost from HOSxP PCU
      let herbalCost = 0;
      let ppfsOverlap = 0;
      let costDeductionLabel = '';
      if (costDeductionMode === 'actual') {
        const hosxpCost = hosxpCostAfterPpfs(pcu, ppfsCost);
        herbalCost = hosxpCost.cost;
        ppfsOverlap = hosxpCost.overlap;
        costDeductionLabel = ppfsOverlap > 0 ? 'ทุนจริงใน HOSxP ไม่รวม Triferdine และ Folic ที่หักใน (2) แล้ว' : 'ทุนจริงใน HOSxP';
      } else if (costDeductionMode === 'percent') {
        herbalCost = Math.round(hsubDrugPaid * (customCostPercent / 100) * 100) / 100;
        costDeductionLabel = `เหมาจ่าย ${customCostPercent}% + ทุน PPFS`;
      } else {
        herbalCost = 0;
        costDeductionLabel = 'หักเฉพาะทุน PPFS';
      }

      // Starting reimbursement (1): H-Sub drug reimbursement
      let grossReimbursed = hsubDrugPaid;
      if (selectedCategory === 'iron_folic') {
        grossReimbursed = ppfsTotalPaid;
      }

      const herbalReimbursed = pcu.hsub_hc_drug || 0;
      const otherDrugReimbursed = Math.round(((pcu.hsub_ae_drug || 0) + (pcu.hsub_dmis_drug || 0)) * 100) / 100;
      const hsubClaimAmt = pcu.hsub_claim_amt || 0;

      // Total deducted cost: ทุน PPFS (2) + ทุนยา HOSxP (3)
      const deductedCost = Math.round((ppfsTotalCost + herbalCost) * 100) / 100;

      // Net margin after deducting costs: (1) - (2) - (3)
      const grossMargin = Math.max(0, Math.round((grossReimbursed - deductedCost) * 100) / 100);

      // Hospital admin fee
      const adminFeeDeducted = Math.round(grossMargin * (hospitalAdminFeePercent / 100) * 100) / 100;

      // Diag mismatch withheld
      const mismatchAtRisk = auditBreakdown[pcu.pcu_code] || 0;
      const withheldAmount = withholdMismatch ? mismatchAtRisk : 0;

      // Net payable: hsub - ทุน PPFS - ทุนยา
      const basePayable = Math.round(grossMargin * (pcuProfitSharePercent / 100) * 100) / 100;
      const netPayable = Math.max(0, Math.round((basePayable - adminFeeDeducted - withheldAmount) * 100) / 100);
      const effectiveRate = grossReimbursed > 0 ? Math.round((netPayable / grossReimbursed) * 1000) / 10 : 0;

      return {
        code: pcu.pcu_code,
        name: pcu.pcu_name,
        host: pcu.host_ip,
        dispenseCount: pcu.total_dispense_count,
        dispensedQty: pcu.total_dispensed_qty,
        actualCost: pcu.total_drug_cost,
        grossReimbursed,
        hsubClaimAmt,
        hsubHcDrug: herbalReimbursed,
        hsubOtherDrug: otherDrugReimbursed,
        hsubDrugPaid,
        ppfsTriferdinePaid,
        ppfsFolicPaid,
        ppfsTotalPaid,
        ppfsUrl,
        herbalReimbursed,
        triferdineReimbursed: ppfsTriferdinePaid,
        folicReimbursed: ppfsFolicPaid,
        ppfsTrifCost,
        ppfsFolicCost,
        ppfsTotalCost,
        herbalCost,
        ppfsOverlap,
        deductedCost,
        costDeductionLabel,
        grossMargin,
        retainedAmount: Math.round((grossMargin - basePayable) * 100) / 100,
        adminFeeDeducted,
        mismatchAtRisk,
        withheldAmount,
        netPayable,
        effectiveRate,
      };
    });
  }, [
    data?.pcus,
    network.units,
    selectedCategory,
    costDeductionMode,
    customCostPercent,
    pcuProfitSharePercent,
    hospitalAdminFeePercent,
    withholdMismatch,
    auditBreakdown,
  ]);

  // Grand Totals
  const grandTotals = useMemo(() => {
    return {
      dispenseCount: payoutRows.reduce((a, b) => a + b.dispenseCount, 0),
      dispensedQty: payoutRows.reduce((a, b) => a + b.dispensedQty, 0),
      actualCost: Math.round(payoutRows.reduce((a, b) => a + b.actualCost, 0) * 100) / 100,
      hsubDrugPaid: Math.round(payoutRows.reduce((a, b) => a + b.hsubDrugPaid, 0) * 100) / 100,
      ppfsTriferdinePaid: Math.round(payoutRows.reduce((a, b) => a + b.ppfsTriferdinePaid, 0) * 100) / 100,
      ppfsFolicPaid: Math.round(payoutRows.reduce((a, b) => a + b.ppfsFolicPaid, 0) * 100) / 100,
      ppfsTotalPaid: Math.round(payoutRows.reduce((a, b) => a + b.ppfsTotalPaid, 0) * 100) / 100,
      ppfsTrifCost: Math.round(payoutRows.reduce((a, b) => a + b.ppfsTrifCost, 0) * 100) / 100,
      ppfsFolicCost: Math.round(payoutRows.reduce((a, b) => a + b.ppfsFolicCost, 0) * 100) / 100,
      ppfsTotalCost: Math.round(payoutRows.reduce((a, b) => a + b.ppfsTotalCost, 0) * 100) / 100,
      herbalCost: Math.round(payoutRows.reduce((a, b) => a + b.herbalCost, 0) * 100) / 100,
      grossReimbursed: Math.round(payoutRows.reduce((a, b) => a + b.grossReimbursed, 0) * 100) / 100,
      deductedCost: Math.round(payoutRows.reduce((a, b) => a + b.deductedCost, 0) * 100) / 100,
      grossMargin: Math.round(payoutRows.reduce((a, b) => a + b.grossMargin, 0) * 100) / 100,
      retainedAmount: Math.round(payoutRows.reduce((a, b) => a + b.retainedAmount, 0) * 100) / 100,
      adminFeeDeducted: Math.round(payoutRows.reduce((a, b) => a + b.adminFeeDeducted, 0) * 100) / 100,
      withheldAmount: Math.round(payoutRows.reduce((a, b) => a + b.withheldAmount, 0) * 100) / 100,
      netPayable: Math.round(payoutRows.reduce((a, b) => a + b.netPayable, 0) * 100) / 100,
    };
  }, [payoutRows]);

  // Export Payout Settlement Table to Excel
  const handleExportExcel = () => {
    const grossColumn = `${selectedCategory === 'iron_folic' ? 'ชดเชย PPFS (1)' : 'ชดเชยยา H-Sub (1)'} (บาท)`;
    const retained = (amount: number) => (pcuProfitSharePercent < 100 ? { 'ส่วนที่ รพ.แม่ข่ายเก็บไว้ (บาท)': amount } : {});
    const sheetData = payoutRows.map((row, idx) => ({
      'ลำดับ': idx + 1,
      'รหัส รพ.สต.': row.code,
      'ชื่อหน่วยบริการ': row.name,
      [grossColumn]: row.grossReimbursed,
      'ทุน Triferdine (2.1) (บาท)': row.ppfsTrifCost,
      'ทุน Folic (2.2) (บาท)': row.ppfsFolicCost,
      'รวมทุน PPFS (2) (บาท)': row.ppfsTotalCost,
      'ทุนยาสมุนไพร HOSxP (3) (บาท)': row.herbalCost,
      'รวมต้นทุนที่หัก (2+3) (บาท)': row.deductedCost,
      ...retained(row.retainedAmount),
      'หักค่าบริหาร รพ.แม่ข่าย (บาท)': row.adminFeeDeducted,
      'หักเงินสำรอง Diag ผิด (บาท)': row.withheldAmount,
      'ยอดสุทธิพึงสั่งจ่าย รพ.สต. (1-2-3) (บาท)': row.netPayable,
      'อัตราจ่ายสุทธิ (%)': `${row.effectiveRate}%`,
      'ชดเชย PPFS อ้างอิง (บาท)': row.ppfsTotalPaid,
      'ลิงก์ PPFS MIS': row.ppfsUrl,
    }));

    // Summary row
    sheetData.push({
      'ลำดับ': '' as any,
      'รหัส รพ.สต.': 'รวมทั้งหมด',
      'ชื่อหน่วยบริการ': 'รพ.สต. ในเครือข่าย',
      [grossColumn]: grandTotals.grossReimbursed,
      'ทุน Triferdine (2.1) (บาท)': grandTotals.ppfsTrifCost,
      'ทุน Folic (2.2) (บาท)': grandTotals.ppfsFolicCost,
      'รวมทุน PPFS (2) (บาท)': grandTotals.ppfsTotalCost,
      'ทุนยาสมุนไพร HOSxP (3) (บาท)': grandTotals.herbalCost,
      'รวมต้นทุนที่หัก (2+3) (บาท)': grandTotals.deductedCost,
      ...retained(grandTotals.retainedAmount),
      'หักค่าบริหาร รพ.แม่ข่าย (บาท)': grandTotals.adminFeeDeducted,
      'หักเงินสำรอง Diag ผิด (บาท)': grandTotals.withheldAmount,
      'ยอดสุทธิพึงสั่งจ่าย รพ.สต. (1-2-3) (บาท)': grandTotals.netPayable,
      'อัตราจ่ายสุทธิ (%)': `${grandTotals.grossReimbursed > 0 ? (Math.round((grandTotals.netPayable / grandTotals.grossReimbursed) * 1000) / 10) : 0}%`,
      'ชดเชย PPFS อ้างอิง (บาท)': grandTotals.ppfsTotalPaid,
      'ลิงก์ PPFS MIS': '-',
    } as any);

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, 'สรุปสั่งจ่ายเงิน รพ.สต.');
    XLSX.writeFile(wb, `PCU_Payout_Settlement_${selectedCategory}_${startDate}_to_${endDate}.xlsx`);
  };

  // Open voucher for specific PCU
  const handleOpenVoucher = (pcuCode: string) => {
    setSelectedVoucherPcuCode(pcuCode);
    setVoucherModalOpen(true);
  };

  // Print voucher window
  const handlePrintVoucher = () => {
    window.print();
  };

  const selectedVoucherRow = useMemo(() => {
    return payoutRows.find((p) => p.code === selectedVoucherPcuCode) || payoutRows[0];
  }, [payoutRows, selectedVoucherPcuCode]);

  const isPpfsBase = selectedCategory === 'iron_folic';
  const grossLabel = isPpfsBase ? 'ชดเชย PPFS (1)' : 'ชดเชยยา H-Sub (1)';
  const offlineUnits = (data?.pcus || []).filter((pcu) => !pcu.is_online);
  const costUnknown = (code: string) => costDeductionMode === 'actual' && offlineUnits.some((pcu) => pcu.pcu_code === code);

  // ลำดับที่และยอดในใบสำคัญ ทุกแถวรวมกันแล้วต้องเท่ายอดสุทธิ
  const voucherLines = selectedVoucherRow ? [
    { title: `ยอด${grossLabel}`, sub: isPpfsBase ? 'ชดเชย Triferdine และ Folic Acid ตามผลงาน PPFS MIS' : 'ชดเชยค่ายา Home Care และ AE ตามข้อมูลนำเข้า Statement สปสช.', visits: selectedVoucherRow.dispenseCount, paid: selectedVoucherRow.grossReimbursed, deduct: 0 },
    { title: 'หัก: ต้นทุนยา Triferdine 150 mg PPFS (2.1)', sub: 'ต้นทุนเวชภัณฑ์คอร์สละ 30.00 บาท ตามผลงาน PPFS MIS', deduct: selectedVoucherRow.ppfsTrifCost },
    { title: 'หัก: ต้นทุนยาเม็ด Ferrofolic / Folic Acid PPFS (2.2)', sub: 'ต้นทุนเวชภัณฑ์คอร์สละ 6.24 บาท (52 เม็ด @ 0.12 บาท) ตามผลงาน PPFS MIS', deduct: selectedVoucherRow.ppfsFolicCost },
    { title: 'หัก: ต้นทุนเวชภัณฑ์ยาในคลังยา HOSxP PCU (3)', sub: selectedVoucherRow.costDeductionLabel, deduct: selectedVoucherRow.herbalCost },
    { title: `หัก: ส่วนที่ รพ.แม่ข่ายเก็บไว้ (${100 - pcuProfitSharePercent}% ของยอดหลังหักต้นทุน)`, sub: '', deduct: selectedVoucherRow.retainedAmount },
    { title: `หัก: ค่าบริหารจัดการเครือข่าย รพ.แม่ข่าย (${hospitalAdminFeePercent}%)`, sub: '', deduct: selectedVoucherRow.adminFeeDeducted },
    { title: 'หัก: เงินสำรองกรณีรหัสโรคไม่ตรงข้อบ่งใช้ยา (รอ รพ.สต. แก้ไข)', sub: 'จะโอนจ่ายคืนให้ในงวดถัดไปเมื่อ รพ.สต. ปรับปรุงรหัสโรคใน HOSxP PCU เรียบร้อย', deduct: selectedVoucherRow.withheldAmount },
  ].filter((line) => line.paid !== undefined || line.deduct > 0) : [];
  const voucherShort = selectedVoucherRow
    ? selectedVoucherRow.grossReimbursed - selectedVoucherRow.deductedCost - selectedVoucherRow.retainedAmount - selectedVoucherRow.adminFeeDeducted - selectedVoucherRow.withheldAmount < -0.005
    : false;

  return (
    <div className="wp ar-page">
      <WorkHead title="คำนวณจ่ายเงิน รพ.สต." subtitle="หักต้นทุนจากยอดชดเชย แล้วพิมพ์ใบสำคัญจ่ายของแต่ละแห่ง">
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={loading || payoutRows.length === 0}>ส่งออก Excel</button>
      </WorkHead>
      <NetworkNav current="pcuPayout" />

      <section className="wp-panel" aria-label="เงื่อนไขการคำนวณ">
        <div className="ar-panel-head">
          <div>
            <h2>เงื่อนไขการคำนวณ</h2>
            <p>ยอดจ่าย = {grossLabel} − ทุน PPFS (2) − ทุนยา HOSxP (3)</p>
          </div>
        </div>
        <div className="ar-fields">
          <Field label="วันที่รับบริการ ตั้งแต่"><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label="ถึงวันที่"><input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          <Field label="หมวดยา">
            <select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value as DrugCategory)}>
              {DRUG_CATEGORIES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="วิธีหักทุนยา HOSxP (3)">
            <select value={costDeductionMode} onChange={(e) => setCostDeductionMode(e.target.value as typeof costDeductionMode)}>
              <option value="actual">ตามต้นทุนจริงใน HOSxP PCU</option>
              <option value="percent">เหมาจ่ายเป็น % ของชดเชย H-Sub</option>
              <option value="none">ไม่หัก (หักเฉพาะทุน PPFS)</option>
            </select>
          </Field>
          {costDeductionMode === 'percent' && (
            <label className="nf-choice">
              <span>หักทุนยา {customCostPercent}%</span>
              <input type="range" min="0" max="100" step="5" value={customCostPercent} onChange={(e) => setCustomCostPercent(Number(e.target.value))} />
            </label>
          )}
          <div className="nf-choice">
            <span>ส่วนแบ่งให้ รพ.สต.</span>
            <ArTabs sub label="ส่วนแบ่งให้ รพ.สต." items={[100, 80, 70, 50].map((pct) => ({ key: String(pct), label: `${pct}%` }))} value={String(pcuProfitSharePercent)} onChange={(key) => setPcuProfitSharePercent(Number(key))} />
          </div>
          <div className="nf-choice">
            <span>ค่าบริหาร รพ.แม่ข่าย</span>
            <ArTabs sub label="ค่าบริหาร รพ.แม่ข่าย" items={[0, 5, 10, 20].map((pct) => ({ key: String(pct), label: `${pct}%` }))} value={String(hospitalAdminFeePercent)} onChange={(key) => setHospitalAdminFeePercent(Number(key))} />
          </div>
          <label className="nf-check">
            <input type="checkbox" checked={withholdMismatch} onChange={(e) => setWithholdMismatch(e.target.checked)} />
            <span>กันเงินสำรองรายการที่รหัสโรคไม่ตรงกับยา<small>หักไว้ก่อนจนกว่า รพ.สต. จะแก้รหัสโรค</small></span>
          </label>
        </div>
      </section>

      {error && <Notice tone="danger" title="คำนวณยอดจ่ายไม่สำเร็จ" detail={error} actions={<button type="button" className="wp-button is-small" onClick={loadData}>ลองใหม่</button>} />}
      {!loading && costDeductionMode === 'actual' && <OfflineNotice units={data?.pcus || []} effect="ต้นทุนยาของแห่งเหล่านี้เป็น 0 ยอดจ่ายจึงสูงกว่าความจริง ให้ลองโหลดใหม่ หรือใช้วิธีหักแบบเหมาจ่าย ก่อนพิมพ์ใบสำคัญ" />}
      {!loading && data && network.units.length === 0 && <Notice tone="danger" title="ยังไม่มีผลงาน PPFS ของเครือข่าย" detail="ทุน PPFS (2) เป็น 0 ทุกแห่ง ให้ตรวจที่ ตั้งค่าระบบ › ขอบเขตบริการ ก่อนใช้ยอดนี้" />}
      {!loading && withholdMismatch && auditFailed && <Notice tone="warning" title="อ่านผลตรวจรหัสโรคไม่สำเร็จ" detail="เงินสำรองที่กันไว้จึงเป็น 0 ให้ลองโหลดใหม่ก่อนใช้ยอดนี้" actions={<button type="button" className="wp-button is-small" onClick={loadData}>ลองใหม่</button>} />}

      {loading && <p className="wp-panel wp-empty" role="status">กำลังอ่านข้อมูลจาก รพ.สต. และคำนวณยอดจ่าย...</p>}
      {!loading && !error && payoutRows.length === 0 && <p className="wp-panel wp-empty">ไม่มีหน่วยบริการให้คำนวณ ตรวจรายชื่อที่ ตั้งค่าระบบ › ขอบเขตบริการ</p>}

      {!loading && payoutRows.length > 0 && (
        <>
          <Metrics>
            <Metric label={grossLabel} value={baht(grandTotals.grossReimbursed)} unit="บาท" note={`จ่ายยา ${count(grandTotals.dispenseCount)} ครั้ง`} />
            <Metric label="หักทุน PPFS (2)" value={minus(grandTotals.ppfsTotalCost)} unit="บาท" note={`Triferdine ${baht(grandTotals.ppfsTrifCost)} · Folic ${baht(grandTotals.ppfsFolicCost)}`} />
            <Metric label="หักทุนยา HOSxP (3)" value={minus(grandTotals.herbalCost)} unit="บาท" note={costDeductionMode === 'actual' ? 'ต้นทุนจริงในคลังยา รพ.สต.' : costDeductionMode === 'percent' ? `เหมาจ่าย ${customCostPercent}%` : 'ไม่หัก'} />
            <div className="nf-metric-net"><Metric label="ยอดจ่าย รพ.สต. สุทธิ" value={baht(grandTotals.netPayable)} unit="บาท" note={thaiBahtText(grandTotals.netPayable)} /></div>
          </Metrics>

          <section className="wp-panel" aria-label="ยอดจ่ายราย รพ.สต.">
            <div className="wp-listbar"><strong>ยอดจ่ายราย รพ.สต. {payoutRows.length} แห่ง</strong><span>จำนวนเงินเป็นบาท</span></div>
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>หน่วยบริการ</th>
                    <th className="is-right">{grossLabel}</th>
                    <th className="is-right">ทุน PPFS (2)</th>
                    <th className="is-right">ทุนยา (3)</th>
                    <th className="is-right">รวมทุน (2+3)</th>
                    {pcuProfitSharePercent < 100 && <th className="is-right">รพ.แม่ข่ายเก็บ</th>}
                    {hospitalAdminFeePercent > 0 && <th className="is-right">ค่าบริหาร</th>}
                    {withholdMismatch && <th className="is-right">กันสำรอง</th>}
                    <th className="is-right">ยอดจ่ายสุทธิ</th>
                    <th className="is-right">ชดเชย PPFS (อ้างอิง)</th>
                    <th>เอกสาร</th>
                  </tr>
                </thead>
                <tbody>
                  {payoutRows.map((row) => (
                    <tr key={row.code}>
                      <td data-label="หน่วยบริการ" className="is-name"><strong>{row.name}</strong><small>{row.code}</small></td>
                      <td data-label={grossLabel} className="is-right"><span>{baht(row.grossReimbursed)}</span>{!isPpfsBase && <small>Home Care {baht(row.hsubHcDrug)}</small>}</td>
                      <td data-label="ทุน PPFS (2)" className="is-right"><span>{minus(row.ppfsTotalCost)}</span><small>Triferdine {baht(row.ppfsTrifCost)}</small><small>Folic {baht(row.ppfsFolicCost)}</small></td>
                      <td data-label="ทุนยา (3)" className="is-right"><span>{minus(row.herbalCost)}</span>{row.ppfsOverlap > 0 && <small>ไม่รวม {baht(row.ppfsOverlap)} ที่หักใน (2)</small>}{costUnknown(row.code) && <small className="is-danger">อ่านต้นทุนไม่ได้</small>}</td>
                      <td data-label="รวมทุน (2+3)" className="is-right"><span>{minus(row.deductedCost)}</span>{row.deductedCost > row.grossReimbursed && <small className="is-warning">ทุนสูงกว่าชดเชย</small>}</td>
                      {pcuProfitSharePercent < 100 && <td data-label="รพ.แม่ข่ายเก็บ" className="is-right">{minus(row.retainedAmount)}</td>}
                      {hospitalAdminFeePercent > 0 && <td data-label="ค่าบริหาร" className="is-right">{minus(row.adminFeeDeducted)}</td>}
                      {withholdMismatch && <td data-label="กันสำรอง" className="is-right">{minus(row.withheldAmount)}</td>}
                      <td data-label="ยอดจ่ายสุทธิ" className="is-right nf-net">{baht(row.netPayable)}</td>
                      <td data-label="PPFS อ้างอิง" className="is-right"><span>{baht(row.ppfsTotalPaid)}</span>{row.ppfsUrl && <small><a href={row.ppfsUrl} target="_blank" rel="noopener noreferrer" aria-label={`เปิด PPFS MIS ของ ${row.name}`}>เปิด PPFS MIS</a></small>}</td>
                      <td data-label="เอกสาร"><button type="button" className="wp-button is-small" aria-label={`ใบสำคัญจ่าย ${row.name}`} onClick={() => handleOpenVoucher(row.code)}>ใบสำคัญจ่าย</button></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>รวมทุกแห่ง</td>
                    <td data-label={grossLabel} className="is-right">{baht(grandTotals.grossReimbursed)}</td>
                    <td data-label="ทุน PPFS (2)" className="is-right">{minus(grandTotals.ppfsTotalCost)}</td>
                    <td data-label="ทุนยา (3)" className="is-right">{minus(grandTotals.herbalCost)}</td>
                    <td data-label="รวมทุน (2+3)" className="is-right">{minus(grandTotals.deductedCost)}</td>
                    {pcuProfitSharePercent < 100 && <td data-label="รพ.แม่ข่ายเก็บ" className="is-right">{minus(grandTotals.retainedAmount)}</td>}
                    {hospitalAdminFeePercent > 0 && <td data-label="ค่าบริหาร" className="is-right">{minus(grandTotals.adminFeeDeducted)}</td>}
                    {withholdMismatch && <td data-label="กันสำรอง" className="is-right">{minus(grandTotals.withheldAmount)}</td>}
                    <td data-label="ยอดจ่ายสุทธิ" className="is-right nf-net">{baht(grandTotals.netPayable)}</td>
                    <td data-label="PPFS อ้างอิง" className="is-right">{baht(grandTotals.ppfsTotalPaid)}</td>
                    <td className="is-empty" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </>
      )}

      <details className="wp-panel wp-details">
        <summary>ผลงานและทุน PPFS ที่ใช้คำนวณ</summary>
        <div className="ar-stack">
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr><th>หน่วยบริการ</th><th>รายการ</th><th className="is-right">ครั้ง</th><th className="is-right">ชดเชย (บาท)</th><th className="is-right">ทุน (บาท)</th><th className="is-right">ส่วนต่าง (บาท)</th></tr>
              </thead>
              <tbody>
                {[
                  { unit: `${hospital.name || 'รพ.แม่ข่าย'} (แม่ข่าย)`, item: 'Triferdine', qty: mainPpfs.triferdine_qty, paid: mainPpfs.triferdine_paid, cost: mainCost.trifCost },
                  { unit: `${hospital.name || 'รพ.แม่ข่าย'} (แม่ข่าย)`, item: 'Folic', qty: mainPpfs.folic_qty, paid: mainPpfs.folic_paid, cost: mainCost.folicCost },
                  { unit: 'รวม รพ.สต.', item: 'Triferdine', qty: unitPpfs.triferdine_qty, paid: unitPpfs.triferdine_paid, cost: unitCost.trifCost },
                  { unit: 'รวม รพ.สต.', item: 'Folic', qty: unitPpfs.folic_qty, paid: unitPpfs.folic_paid, cost: unitCost.folicCost },
                ].map((row) => (
                  <tr key={`${row.unit}-${row.item}`}>
                    <td data-label="หน่วยบริการ">{row.unit}</td>
                    <td data-label="รายการ">{row.item}</td>
                    <td data-label="ครั้ง" className="is-right">{count(row.qty)}</td>
                    <td data-label="ชดเชย" className="is-right">{baht(row.paid)}</td>
                    <td data-label="ทุน" className="is-right">{baht(row.cost)}</td>
                    <td data-label="ส่วนต่าง" className="is-right">{signed(row.paid - row.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="rs-note">
            ทุน Triferdine 30 บาท และ Folic 6.24 บาทต่อครั้ง ยอดของ รพ.แม่ข่ายแสดงไว้เทียบเท่านั้น ไม่รวมในยอดจ่าย
            {mainPpfsUrl && <> · <a href={mainPpfsUrl} target="_blank" rel="noopener noreferrer">เปิด PPFS MIS ของ รพ.แม่ข่าย</a></>}
          </p>
        </div>
      </details>

      {voucherModalOpen && selectedVoucherRow && (
        <RsDialog
          title="ใบสำคัญจ่ายเงิน"
          actions={<button type="button" className="wp-button is-primary" onClick={handlePrintVoucher}>พิมพ์ A4</button>}
          onClose={() => setVoucherModalOpen(false)}
        >
          {costUnknown(selectedVoucherRow.code) && <Notice tone="danger" title="ยังไม่ควรพิมพ์ใบนี้" detail="อ่านต้นทุนยาของแห่งนี้ไม่ได้ ยอดในใบจึงสูงกว่าความจริง" />}
          <div className="ar-fields nf-flush">
            <Field label="รพ.สต.">
              <select value={selectedVoucherRow.code} onChange={(e) => setSelectedVoucherPcuCode(e.target.value)}>
                {payoutRows.map((p) => <option key={p.code} value={p.code}>{p.code} {p.name}</option>)}
              </select>
            </Field>
            <Field label="วัตถุประสงค์การจ่าย"><input type="text" value={voucherNotes} onChange={(e) => setVoucherNotes(e.target.value)} /></Field>
          </div>

          <div className="po-paper">
            <header>
              <h3>ใบสำคัญการสั่งจ่ายเงินจัดสรรค่าบริการสาธารณสุขและเวชภัณฑ์</h3>
              <p>{hospital.name || '........................................'} (โรงพยาบาลแม่ข่าย CUP)</p>
            </header>
            <div className="po-meta">
              <span><strong>ประจำงวด:</strong> {startDate} ถึง {endDate}</span>
              <span><strong>วันที่จัดทำ:</strong> {new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
            </div>
            <dl className="po-facts">
              <dt>หน่วยบริการผู้รับเงินจัดสรร:</dt><dd><strong>{selectedVoucherRow.name}</strong></dd>
              <dt>รหัสหน่วยบริการ (HCODE):</dt><dd>{selectedVoucherRow.code}</dd>
              <dt>วัตถุประสงค์การจ่าย:</dt><dd>{voucherNotes}</dd>
            </dl>
            <div className="po-lines">
              <table>
                <thead>
                  <tr><th>ลำดับ</th><th>รายการ</th><th className="is-right">ครั้งที่จ่าย</th><th className="is-right">ยอดชดเชย (บาท)</th><th className="is-right">หัก (บาท)</th></tr>
                </thead>
                <tbody>
                  {voucherLines.map((line, index) => (
                    <tr key={line.title}>
                      <td>{index + 1}</td>
                      <td><strong>{line.title}</strong>{line.sub && <small>{line.sub}</small>}</td>
                      <td className="is-right">{line.visits === undefined ? '-' : count(line.visits)}</td>
                      <td className="is-right">{line.paid === undefined ? '-' : baht(line.paid)}</td>
                      <td className="is-right">{line.deduct > 0 ? minus(line.deduct) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4} className="is-right">รวมยอดเงินสุทธิที่สั่งจ่าย</td>
                    <td className="is-right">{baht(selectedVoucherRow.netPayable)}</td>
                  </tr>
                  <tr><td colSpan={5} className="po-words">( {thaiBahtText(selectedVoucherRow.netPayable)} )</td></tr>
                </tfoot>
              </table>
            </div>
            {voucherShort && <p>หมายเหตุ: ยอดที่ต้องหักสูงกว่ายอดชดเชย จึงไม่มียอดสั่งจ่าย</p>}
            <div className="po-signs">
              {['ผู้จัดทำ / เจ้าหน้าที่การเงิน', 'ผู้ตรวจสอบ / หน.กลุ่มงานประกันสุขภาพ', 'ผู้อนุมัติจ่าย / ผู้อำนวยการโรงพยาบาล'].map((role) => (
                <div key={role}>
                  <p>......................................................................</p>
                  <p>( ..................................................... )</p>
                  <p className="po-role">{role}</p>
                  <p>วันที่ ......./......./...........</p>
                </div>
              ))}
            </div>
          </div>
        </RsDialog>
      )}
    </div>
  );
};
