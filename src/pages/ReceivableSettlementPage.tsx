import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  fetchSettlementStatements,
  fetchSettlementCandidates,
  executeSettlement,
  fetchSettlementHistory,
  fetchSettlementVoucher,
  fetchNonNhsoFunds,
  openAttachmentWithAuth,
  voidSettlementBatch,
  type SettlementStatementSummary,
  type SettlementCandidateResult,
  type SettlementBatchHistory,
  type SettlementVoucherDetail,
  type NonNhsoFundCatalogItem,
  type SettlementAttachmentRecord,
} from '../services/hosxpService';
import { NonNhsoSettlementPanel } from '../components/NonNhsoSettlementPanel';
import { RvpClaimRegistryPanel } from '../components/RvpClaimRegistryPanel';
import {
  ClaimDocumentsModal,
  type ClaimDocumentsModalTarget,
} from '../components/ClaimDocumentsModal';
import { consumeArTabIntent, navigateToArPage } from '../utils/navigationState';
import {
  SmtBudgetReconcilePage,
  type SmtSettlementPrefillPayload,
} from './SmtBudgetReconcilePage';
import './ReceivableSettlementPage.css';

const normalizeSmtDateToIso = (raw?: string): string => {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [yStr, m, d] = s.slice(0, 10).split('-');
    let y = Number(yStr);
    if (y > 2400) y -= 543;
    return `${String(y).padStart(4, '0')}-${m}-${d}`;
  }
  const slash = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (slash) {
    const d = slash[1].padStart(2, '0');
    const m = slash[2].padStart(2, '0');
    let y = Number(slash[3]);
    if (y > 2400) y -= 543;
    return `${String(y).padStart(4, '0')}-${m}-${d}`;
  }
  return todayIso();
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatMoney = (val: unknown) => {
  const n = Number(val || 0);
  return Number.isFinite(n)
    ? n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '0.00';
};

export const ReceivableSettlementPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'settle' | 'non_nhso' | 'rvp_registry' | 'smt' | 'history'>('settle');
  const [selectedAgingFundKey, setSelectedAgingFundKey] = useState<string>('ACT_RVP');

  const syncTabFromIntent = useCallback(() => {
    const intent = consumeArTabIntent('receivableSettlement');
    if (!intent?.tab) return;
    if (
      intent.tab === 'settle' ||
      intent.tab === 'non_nhso' ||
      intent.tab === 'rvp_registry' ||
      intent.tab === 'smt' ||
      intent.tab === 'history'
    ) {
      setActiveTab(intent.tab);
    }
  }, []);

  useEffect(() => {
    syncTabFromIntent();
    window.addEventListener('fdh:ar-tab-sync', syncTabFromIntent);
    return () => window.removeEventListener('fdh:ar-tab-sync', syncTabFromIntent);
  }, [syncTabFromIntent]);
  const handlePanelError = useCallback((msg: string) => {
    setErrorMsg(msg);
  }, []);
  const [voidingId, setVoidingId] = useState<number | null>(null);
  const [batchDocTarget, setBatchDocTarget] = useState<ClaimDocumentsModalTarget | null>(null);
  const [batchDocBatchId, setBatchDocBatchId] = useState<number | null>(null);

  // Non-NHSO funds catalog
  const [nonNhsoFunds, setNonNhsoFunds] = useState<NonNhsoFundCatalogItem[]>([]);
  const [loadingNonNhsoFunds, setLoadingNonNhsoFunds] = useState<boolean>(false);

  // Filter & Form state
  const [payerType, setPayerType] = useState<string>('NHSO');
  const [statements, setStatements] = useState<SettlementStatementSummary[]>([]);
  const [selectedStatementNo, setSelectedStatementNo] = useState<string>('');
  const [customStatementNo, setCustomStatementNo] = useState<string>('');
  const [transferDate, setTransferDate] = useState<string>(todayIso());
  const [bankAccount, setBankAccount] = useState<string>('ธนาคารกรุงไทย (บัญชีเงินบำรุงโรงพยาบาล)');
  const [notes, setNotes] = useState<string>('');

  // Variance Reason mapping per MOPH and Fund guidelines
  const VARIANCE_REASONS: Record<string, { label: string; desc: string }> = {
    RATE: { label: 'Base rate/อัตราจ่ายต่ำกว่าที่ตั้งเบิก', desc: 'กองทุนปรับลด Base Rate หรืออัตราจ่ายต่อหน่วย' },
    DRG: { label: 'AdjRW ต่ำกว่าที่คำนวณเบิก (เวชสถิติ)', desc: 'เวชระเบียนรหัสไม่ตรง/สปสช. ปรับลด AdjRW' },
    DENY: { label: 'ติดปฏิเสธจ่าย C-Code/เงื่อนไขกองทุน', desc: 'Rep/STM ตรวจพบเงื่อนไขการเบิกผิด ไม่ผ่านเกณฑ์' },
    DEDUCT: { label: 'หักเงินชดเชยเก่า/เงินทดรอง', desc: 'ถูกหักลบกลบหนี้จากงวดก่อน หรือหักคืนเงินจ่ายล่วงหน้า' },
    DUP: { label: 'ส่งเบิกซ้ำซ้อน/ชดเชยแล้ว', desc: 'รายการนี้เคยเบิกหรือชดเชยไปแล้วในรอบก่อน' },
    OTHER: { label: 'อื่นๆ (ระบุในหมายเหตุ)', desc: 'สาเหตุอื่นๆ นอกเหนือจากข้างต้น' },
  };

  // Candidates & Selection state
  const [candidates, setCandidates] = useState<SettlementCandidateResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<number, boolean>>({});
  const [itemActions, setItemActions] = useState<Record<number, string>>({});
  const [itemReasons, setItemReasons] = useState<Record<number, string>>({});
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'EXACT' | 'STRONG' | 'WEAK_NONE' | 'MATCHED' | 'DIFF' | 'ERROR' | 'UNSETTLED' | 'SETTLED'
  >('ALL');

  // Loading & Alerts
  const [loadingStatements, setLoadingStatements] = useState<boolean>(false);
  const [loadingCandidates, setLoadingCandidates] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // History state
  const [history, setHistory] = useState<SettlementBatchHistory[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  // Voucher Modal
  const [voucherModalOpen, setVoucherModalOpen] = useState<boolean>(false);
  const [voucherData, setVoucherData] = useState<SettlementVoucherDetail | null>(null);
  const [loadingVoucher, setLoadingVoucher] = useState<boolean>(false);

  // Load non-NHSO funds catalog on mount (used by non-NHSO tab and History/Voucher payer labels)
  useEffect(() => {
    setLoadingNonNhsoFunds(true);
    fetchNonNhsoFunds()
      .then(setNonNhsoFunds)
      .catch(() => setNonNhsoFunds([]))
      .finally(() => setLoadingNonNhsoFunds(false));
  }, []);

  const getPayerBadgeInfo = (payerCode: string): { icon: string; label: string; bg: string; color: string } => {
    const code = String(payerCode || '').trim().toUpperCase();
    const matchedFund = nonNhsoFunds.find((f) => f.key === code);
    if (matchedFund) {
      return {
        icon: matchedFund.icon,
        label: matchedFund.shortName,
        bg: '#ede9fe',
        color: '#5b21b6',
      };
    }
    const baseMap: Record<string, { icon: string; label: string; bg: string; color: string }> = {
      NHSO: { icon: '🏥', label: 'สปสช. (NHSO)', bg: '#e0f2fe', color: '#0369a1' },
      OFC: { icon: '🏛️', label: 'กรมบัญชีกลาง (OFC)', bg: '#fef3c7', color: '#b45309' },
      LGO: { icon: '🏘️', label: 'อปท. (LGO)', bg: '#dcfce7', color: '#15803d' },
      SSS: { icon: '🔵', label: 'ประกันสังคม (SSS)', bg: '#dbeafe', color: '#1d4ed8' },
    };
    return baseMap[code] || { icon: '💳', label: code || '-', bg: '#f1f5f9', color: '#334155' };
  };

  // Load available statements on mount or payerType change
  useEffect(() => {
    setLoadingStatements(true);
    fetchSettlementStatements(payerType)
      .then((data) => {
        setStatements(data);
        setSelectedStatementNo(previous => data.some(row => row.statement_no === previous)
          ? previous : (data[0]?.statement_no || ''));
      })
      .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'ดึงรายการ Statement ไม่สำเร็จ'))
      .finally(() => setLoadingStatements(false));
  }, [payerType]);

  const handleVoidBatch = async (batch: SettlementBatchHistory) => {
    const reason = window.prompt(
      `ระบุเหตุผลการยกเลิกใบสำคัญ ${batch.settlement_no} (อย่างน้อย 3 ตัวอักษร):`,
      'บันทึกข้อมูลผิดพลาด / ต้องการตัดลูกหนี้ใหม่'
    );
    if (reason === null) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      setErrorMsg('กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setVoidingId(batch.id);
    try {
      const result = await voidSettlementBatch(batch.id, cleanReason);
      setSuccessMsg(
        `ยกเลิกใบสำคัญ ${batch.settlement_no} เรียบร้อยแล้ว รายการลูกหนี้ถูกคืนกลับเป็นสถานะค้างรับ${
          result?.reversal ? ` งวดเดิมล็อกอยู่ จึงลงรายการกลับในงวด${result.reversal.reversal_period_label}` : ''
        }`
      );
      if (result?.warning) setErrorMsg(result.warning);
      const updated = await fetchSettlementHistory(50);
      setHistory(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ยกเลิกใบสำคัญไม่สำเร็จ');
    } finally {
      setVoidingId(null);
    }
  };

  const handleBatchDocsChanged = useCallback(
    (records: SettlementAttachmentRecord[]) => {
      if (!batchDocBatchId) return;
      setHistory((prev) =>
        prev.map((row) =>
          row.id === batchDocBatchId ? { ...row, attachment_count: records.length } : row
        )
      );
    },
    [batchDocBatchId]
  );

  // Load history when switching to history tab
  useEffect(() => {
    if (activeTab === 'history') {
      setLoadingHistory(true);
      fetchSettlementHistory(50)
        .then(setHistory)
        .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'ดึงประวัติไม่สำเร็จ'))
        .finally(() => setLoadingHistory(false));
    }
  }, [activeTab]);

  // Fetch candidate reconciliation items
  const handleLoadCandidates = async () => {
    const targetStatement = customStatementNo.trim() || selectedStatementNo.trim();
    if (!targetStatement) {
      setErrorMsg('กรุณาเลือกหรือระบุ Statement No.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setLoadingCandidates(true);
    try {
      const result = await fetchSettlementCandidates(targetStatement);
      setCandidates(result);

      // Preselect only rows that are safe to settle: not settled before, not on appeal hold, and matched exact/strong
      const initialSelected: Record<number, boolean> = {};
      const initialActions: Record<number, string> = {};
      const initialReasons: Record<number, string> = {};

      result.items.forEach((item) => {
        initialSelected[item.id] = !item.already_settled
          && item.settle_action !== 'hold_appeal'
          && (item.match_level === undefined || item.match_level === 'exact' || item.match_level === 'strong');
        initialActions[item.id] = item.settle_action;

        // Auto suggest variance reason
        if (item.diff_amount !== 0) {
          if (item.errorcode) {
            initialReasons[item.id] = 'DENY';
          } else if (item.patient_type === 'IPD' && item.diff_amount < 0) {
            initialReasons[item.id] = 'DRG';
          } else if (item.diff_amount < 0) {
            initialReasons[item.id] = 'RATE';
          } else {
            initialReasons[item.id] = 'OTHER';
          }
        }
      });
      setSelectedIds(initialSelected);
      setItemActions(initialActions);
      setItemReasons(initialReasons);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการดึงข้อมูลกระทบยอด');
    } finally {
      setLoadingCandidates(false);
    }
  };

  // Match statistics breakdown across all loaded items
  const matchStats = useMemo(() => {
    if (!candidates) return null;
    let exactCount = 0;
    let exactAmount = 0;
    let strongCount = 0;
    let strongAmount = 0;
    let weakCount = 0;
    let weakAmount = 0;
    let errorCount = 0;
    let errorAmount = 0;
    let settledCount = 0;
    let settledAmount = 0;

    candidates.items.forEach((item) => {
      if (item.already_settled) {
        settledCount += 1;
        settledAmount += item.paid_amount;
      }
      if (item.errorcode) {
        errorCount += 1;
        errorAmount += item.paid_amount;
      }
      if (item.match_level === 'exact') {
        exactCount += 1;
        exactAmount += item.paid_amount;
      } else if (item.match_level === 'strong') {
        strongCount += 1;
        strongAmount += item.paid_amount;
      } else {
        weakCount += 1;
        weakAmount += item.paid_amount;
      }
    });

    return {
      total: candidates.items.length,
      exact: { count: exactCount, amount: exactAmount },
      strong: { count: strongCount, amount: strongAmount },
      weak: { count: weakCount, amount: weakAmount },
      error: { count: errorCount, amount: errorAmount },
      settled: { count: settledCount, amount: settledAmount },
    };
  }, [candidates]);

  // Filtered Items
  const filteredItems = useMemo(() => {
    if (!candidates) return [];
    return candidates.items.filter((item) => {
      const text = `${item.hn || ''} ${item.vn || ''} ${item.an || ''} ${item.cid || ''} ${item.patient_name || ''} ${item.errorcode || ''}`.toLowerCase();
      if (searchTerm && !text.includes(searchTerm.toLowerCase())) return false;

      if (statusFilter === 'EXACT' && item.match_level !== 'exact') return false;
      if (statusFilter === 'STRONG' && item.match_level !== 'strong') return false;
      if (statusFilter === 'WEAK_NONE' && (item.match_level === 'exact' || item.match_level === 'strong')) return false;
      if (statusFilter === 'MATCHED' && item.diff_amount !== 0) return false;
      if (statusFilter === 'DIFF' && item.diff_amount === 0) return false;
      if (statusFilter === 'ERROR' && !item.errorcode) return false;
      if (statusFilter === 'SETTLED' && !item.already_settled) return false;
      if (statusFilter === 'UNSETTLED' && item.already_settled) return false;

      return true;
    });
  }, [candidates, searchTerm, statusFilter]);

  // Toggle select all filtered
  const handleToggleSelectAll = (checked: boolean) => {
    const updated = { ...selectedIds };
    filteredItems.forEach((item) => {
      if (!item.already_settled) {
        updated[item.id] = checked;
      }
    });
    setSelectedIds(updated);
  };

  // Selection helpers
  const handleSelectExactAndStrong = () => {
    if (!candidates) return;
    const updated = { ...selectedIds };
    candidates.items.forEach((item) => {
      if (!item.already_settled && item.settle_action !== 'hold_appeal' && (item.match_level === 'exact' || item.match_level === 'strong')) {
        updated[item.id] = true;
      } else {
        updated[item.id] = false;
      }
    });
    setSelectedIds(updated);
  };

  const handleSelectExactOnly = () => {
    if (!candidates) return;
    const updated = { ...selectedIds };
    candidates.items.forEach((item) => {
      if (!item.already_settled && item.settle_action !== 'hold_appeal' && item.match_level === 'exact') {
        updated[item.id] = true;
      } else {
        updated[item.id] = false;
      }
    });
    setSelectedIds(updated);
  };

  const handleDeselectAll = () => {
    if (!candidates) return;
    const updated: Record<number, boolean> = {};
    candidates.items.forEach((item) => {
      updated[item.id] = false;
    });
    setSelectedIds(updated);
  };

  // Recalculate totals based on currently SELECTED items
  const activeSummary = useMemo(() => {
    if (!candidates) return { claimable: 0, received: 0, diff: 0, disallowance: 0, overpay: 0, count: 0 };
    let claimable = 0;
    let received = 0;
    let diff = 0;
    let disallowance = 0;
    let overpay = 0;
    let count = 0;

    candidates.items.forEach((item) => {
      if (selectedIds[item.id]) {
        count += 1;
        claimable += item.claimable_amount;
        received += item.paid_amount;
        const d = item.diff_amount;
        diff += d;
        if (d < 0) disallowance += Math.abs(d);
        else if (d > 0) overpay += d;
      }
    });

    return {
      claimable: Number(claimable.toFixed(2)),
      received: Number(received.toFixed(2)),
      diff: Number(diff.toFixed(2)),
      disallowance: Number(disallowance.toFixed(2)),
      overpay: Number(overpay.toFixed(2)),
      count,
    };
  }, [candidates, selectedIds]);

  // Dynamic Journal Preview (credits mapped to each debtor account per MOPH standards)
  const activeJournal = useMemo(() => {
    const debit = [
      { code: '1101010104.101', name: 'เงินฝากธนาคารในงบประมาณ/เงินบำรุง', amount: activeSummary.received },
      ...(activeSummary.disallowance > 0
        ? [{ code: '5103010102.101', name: 'ค่ารักษาพยาบาลต่ำกว่าเกณฑ์/ส่วนลดจ่าย', amount: activeSummary.disallowance }]
        : []),
    ];

    const byDebtor = new Map<string, number>();
    if (candidates) {
      candidates.items.forEach((item) => {
        if (selectedIds[item.id]) {
          const code = item.debtor_code || '1102050101.201';
          byDebtor.set(code, (byDebtor.get(code) || 0) + item.claimable_amount);
        }
      });
    }

    const credit: Array<{ code: string; name: string; amount: number }> = [];
    for (const [code, amount] of byDebtor) {
      credit.push({
        code,
        name: code ? 'ลูกหนี้ตาม mapping สิทธิ์' : 'ยังไม่ยืนยันบัญชีลูกหนี้',
        amount: Number(amount.toFixed(2)),
      });
    }

    if (activeSummary.overpay > 0) {
      credit.push({
        code: '4301020105.101',
        name: 'รายได้ค่ารักษาพยาบาลสูงกว่าเกณฑ์/ชดเชยเพิ่ม',
        amount: activeSummary.overpay,
      });
    }

    const totalDebit = debit.reduce((s, e) => s + e.amount, 0);
    const totalCredit = credit.reduce((s, e) => s + e.amount, 0);
    const isBalanced = Math.abs(totalDebit - totalCredit) < 0.05;

    return { debit, credit, totalDebit, totalCredit, isBalanced };
  }, [activeSummary, candidates, selectedIds]);

  // Execute Settlement
  const handleExecuteSettlement = async () => {
    if (!candidates || activeSummary.count === 0) {
      setErrorMsg('กรุณาเลือกรายการที่ต้องการตัดลูกหนี้');
      return;
    }

    const targetStatement = customStatementNo.trim() || selectedStatementNo.trim();
    if (!window.confirm(`ยืนยันการบันทึกตัดรับรู้ลูกหนี้จำนวน ${activeSummary.count} รายการ ยอดเงินรับจริง ${formatMoney(activeSummary.received)} บาท หรือไม่?`)) {
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const selectedItemsPayload = candidates.items
        .filter((item) => selectedIds[item.id])
        .map((item) => ({
          statement_record_id: item.id,
          patient_type: item.patient_type,
          vn: item.vn,
          an: item.an,
          hn: item.hn,
          cid: item.cid,
          patient_name: item.patient_name,
          service_date: item.service_date,
          pttype: item.maininscl,
          hipdata_code: item.maininscl,
          debtor_code: item.debtor_code,
          revenue_code: item.revenue_code,
          claimable_amount: item.claimable_amount,
          paid_amount: item.paid_amount,
          diff_amount: item.diff_amount,
          settle_action: itemActions[item.id] || item.settle_action,
          error_code: item.errorcode,
          notes: [
            item.notes,
            itemReasons[item.id] ? `[สาเหตุผลต่าง: ${VARIANCE_REASONS[itemReasons[item.id]]?.label || itemReasons[item.id]}]` : '',
          ].filter(Boolean).join(' ') || undefined,
        }));

      const res = await executeSettlement({
        payer_type: payerType,
        statement_no: targetStatement,
        transfer_date: transferDate,
        bank_account: bankAccount,
        notes,
        items: selectedItemsPayload,
      });

      setSuccessMsg(
        res.duplicate
          ? `รายการชุดนี้บันทึกไว้แล้วในใบสำคัญ ${res.settlement_no} จึงไม่ได้บันทึกเพิ่ม`
          : `บันทึกตัดรับรู้ลูกหนี้เรียบร้อยแล้ว เลขที่ใบสำคัญ: ${res.settlement_no}`
      );
      if (res.warning) setErrorMsg(res.warning);

      // Open voucher preview modal directly
      if (res.batch_id) {
        handleViewVoucher(res.batch_id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกตัดลูกหนี้');
    } finally {
      setSubmitting(false);
    }
  };

  // View & Print Voucher
  const handleViewVoucher = async (batchId: number) => {
    setLoadingVoucher(true);
    setVoucherModalOpen(true);
    try {
      const voucher = await fetchSettlementVoucher(batchId);
      setVoucherData(voucher);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'โหลดข้อมูลใบสำคัญไม่สำเร็จ');
      setVoucherModalOpen(false);
    } finally {
      setLoadingVoucher(false);
    }
  };

  // Export Candidate list to Excel
  const handleExportExcel = () => {
    if (!candidates || candidates.items.length === 0) return;
    const rows = candidates.items
      .filter((item) => selectedIds[item.id])
      .map((item, index) => ({
        ลำดับ: index + 1,
        ความเชื่อมั่น: item.match_level === 'exact' ? 'ตรงเป๊ะ (Exact)' : item.match_level === 'strong' ? 'เชื่อถือได้ (Strong)' : 'เฝ้าระวัง (Weak/None)',
        สถานะเดิม: item.already_settled ? `ตัดแล้ว (${item.settled_no || ''})` : 'ยังไม่เคยตัด',
        ประเภท: item.patient_type,
        วันที่บริการ: item.service_date || '',
        HN: item.hn || '',
        'VN/AN': item.vn || item.an || '',
        ชื่อผู้ป่วย: item.patient_name || '',
        สิทธิ: item.maininscl || '',
        รหัสลูกหนี้: item.debtor_code,
        รหัสรายได้: item.revenue_code,
        ยอดตั้งหนี้: item.claimable_amount,
        ยอดเงินชดเชย: item.paid_amount,
        ผลต่าง: item.diff_amount,
        สาเหตุผลต่าง: itemReasons[item.id] ? VARIANCE_REASONS[itemReasons[item.id]]?.label : '',
        การตัดหนี้: itemActions[item.id] || item.settle_action,
        ErrorCode: item.errorcode || '',
      }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'รายการตัดลูกหนี้');
    XLSX.writeFile(wb, `settlement-${candidates.statement_no || 'export'}.xlsx`);
  };

  const handleUseSmtForSettlement = useCallback(
    (payload: SmtSettlementPrefillPayload) => {
      setPayerType('NHSO');
      setTransferDate(normalizeSmtDateToIso(payload.transferDate));
      if (payload.bankName) {
        setBankAccount(payload.bankName);
      }
      const refNote = `อ้างอิงงวดโอน SMT Batch ${payload.batchNo}${
        payload.refDocSummary ? ` (${payload.refDocSummary})` : ''
      } ยอดโอนสุทธิ ${formatMoney(payload.totalNet)} บ.`;
      setNotes(refNote);
      if (payload.matchedStatementFile) {
        const cleanStm = payload.matchedStatementFile.replace(/\.(xlsx|xls|csv|zip)$/i, '');
        const matched = statements.find(
          (s) =>
            s.statement_no === payload.matchedStatementFile ||
            s.statement_no === cleanStm ||
            s.statement_no.includes(cleanStm)
        );
        if (matched) {
          setSelectedStatementNo(matched.statement_no);
          setCustomStatementNo('');
        }
      }
      setActiveTab('settle');
      setSuccessMsg(
        `ดึงข้อมูลอ้างอิงจาก SMT Batch ${payload.batchNo} ลงในฟอร์มใบสำคัญตัดลูกหนี้แล้ว กรุณาเลือก Statement และกดโหลดข้อมูลกระทบยอด`
      );
    },
    [statements]
  );

  return (
    <div className="settlement-container">
      {/* Header */}
      <div className="settlement-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#0284c7', marginBottom: 4 }}>
              Unified Accounts Receivable · Step 2 of 3
            </div>
            <h1 className="settlement-title">
              <span>💳</span> 2. รับชำระ &amp; ตัดลูกหนี้ (STM / กองทุน / SMT)
            </h1>
            <p className="settlement-subtitle">
              ออกใบสำคัญรับเงินโอนตัดสมุดคุมลูกหนี้รายตัวชุดเดียวกับงบทดลอง (รองรับจับคู่ VN, AN, HN+วันที่ และ CID สำหรับยอดยกมาจาก Excel) พร้อมบันทึกส่วนสูง/ส่วนต่ำ และกดยกเลิก (Void) คืนยอดได้
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => navigateToArPage('arTrialBalance', 'reports', 'aging')}
            title="เปิดดูรายงานวิเคราะห์อายุลูกหนี้และงบทดลองในหน้า 3"
          >
            📊 ดูอายุหนี้ &amp; งบทดลอง (หน้า 3) →
          </button>
        </div>
      </div>

      {/* Unified 3-Step AR Workflow Navigation Bar */}
      <nav className="receivable-workflow-bar no-print" style={{ marginBottom: '1rem' }} aria-label="ขั้นตอนระบบทะเบียนลูกหนี้ค่ารักษา">
        <button
          type="button"
          className="receivable-workflow-step"
          onClick={() => navigateToArPage('receivable')}
        >
          <span>1. ตั้งลูกหนี้ประจำเดือน &amp; ปรับปรุงสิทธิ</span>
        </button>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <span className="receivable-workflow-step is-active">
          <span>2. รับชำระ &amp; ตัดลูกหนี้ (STM / กองทุน / SMT)</span>
        </span>
        <span className="receivable-workflow-arrow" aria-hidden="true">→</span>
        <button
          type="button"
          className="receivable-workflow-step is-highlight"
          onClick={() => navigateToArPage('arTrialBalance')}
        >
          <span>3. งบทดลอง &amp; ทะเบียนคุมลูกหนี้ (รายงาน / Aging / Excel 3 หมวด)</span>
        </button>
      </nav>

      {/* Tabs (5 Unified Tabs per Blueprint 3.2) */}
      <div className="settlement-tabs">
        <button
          className={`settlement-tab-btn ${activeTab === 'settle' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('settle')}
        >
          <span>📝</span> 1. ตัดหนี้ สปสช. (STM / REP)
        </button>
        <button
          className={`settlement-tab-btn ${activeTab === 'non_nhso' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('non_nhso')}
        >
          <span>🏛️</span> 2. ตัดหนี้กองทุนนอก สปสช. (ขรก./อปท./ปกส./ชำระเงิน)
        </button>
        <button
          className={`settlement-tab-btn ${activeTab === 'rvp_registry' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('rvp_registry')}
        >
          <span>🚑</span> 3. ทะเบียนเคลม พ.ร.บ.
        </button>
        <button
          className={`settlement-tab-btn ${activeTab === 'smt' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('smt')}
        >
          <span>🏦</span> 4. กระทบยอดเงินโอนธนาคาร SMT / e-Budget
        </button>
        <button
          className={`settlement-tab-btn ${activeTab === 'history' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          <span>📜</span> 5. ประวัติใบสำคัญรับชำระ &amp; ยกเลิก (Void)
        </button>
      </div>

      {/* Alerts */}
      {errorMsg && (
        <div style={{ background: '#fee2e2', border: '1px solid #f87171', color: '#b91c1c', padding: '0.75rem 1rem', borderRadius: 8, marginBottom: '1rem' }}>
          ⚠️ {errorMsg}
        </div>
      )}
      {successMsg && (
        <div style={{ background: '#dcfce7', border: '1px solid #4ade80', color: '#15803d', padding: '0.75rem 1rem', borderRadius: 8, marginBottom: '1rem' }}>
          ✅ {successMsg}
        </div>
      )}

      {activeTab === 'settle' ? (
        <div>
          {/* Step 1: Form Header */}
          <div className="settlement-card">
            <h2 className="settlement-card-title">
              <span>📥</span> 1. ข้อมูลการรับเงินและเลือก Statement
            </h2>
            <div className="settlement-form-grid">
              <div className="settlement-field">
                <label className="settlement-label">แหล่งเงิน / กองทุน</label>
                <select
                  className="settlement-select"
                  value={payerType}
                  onChange={(e) => setPayerType(e.target.value)}
                >
                  <option value="NHSO">สปสช. (e-Claim / NHSO)</option>
                  <option value="OFC">กรมบัญชีกลาง (เบิกจ่ายตรง CSCD / OFC)</option>
                  <option value="LGO">อปท. (เบิกจ่ายตรง อปท. / LGO)</option>
                  <option value="SSS">ประกันสังคม (SSS)</option>
                  <option value="ALL">ทั้งหมด</option>
                </select>
              </div>

              <div className="settlement-field">
                <label className="settlement-label">เลือกจาก Statement ที่นำเข้าแล้ว</label>
                <select
                  className="settlement-select"
                  value={selectedStatementNo}
                  onChange={(e) => {
                    setSelectedStatementNo(e.target.value);
                    setCustomStatementNo('');
                  }}
                  disabled={loadingStatements || statements.length === 0}
                >
                  {statements.length === 0 ? (
                    <option value="">{loadingStatements ? 'กำลังโหลด...' : 'ไม่พบ Statement ในระบบ'}</option>
                  ) : (
                    statements.map((s) => (
                      <option key={s.statement_no} value={s.statement_no}>
                        {s.statement_no} ({s.record_count} รายการ | {formatMoney(s.total_paid_amount)} บ.)
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="settlement-field">
                <label className="settlement-label">หรือระบุ Statement No. เอง</label>
                <input
                  type="text"
                  className="settlement-input"
                  placeholder="เช่น STM67-001 หรือพิมพ์ระบุ"
                  value={customStatementNo}
                  onChange={(e) => setCustomStatementNo(e.target.value)}
                />
              </div>

              <div className="settlement-field">
                <label className="settlement-label">วันที่เงินโอนเข้าธนาคาร</label>
                <input
                  type="date"
                  className="settlement-input"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                />
              </div>

              <div className="settlement-field">
                <label className="settlement-label">บัญชีธนาคารรับเงิน</label>
                <input
                  type="text"
                  className="settlement-input"
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                />
              </div>

              <div className="settlement-field">
                <label className="settlement-label">หมายเหตุ / อ้างอิง</label>
                <input
                  type="text"
                  className="settlement-input"
                  placeholder="เช่น เงินโอนงวดที่ 1/2567"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="settlement-field" style={{ alignSelf: 'flex-end' }}>
                <button
                  className="btn-primary"
                  onClick={handleLoadCandidates}
                  disabled={loadingCandidates}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  <span>🔄</span> {loadingCandidates ? 'กำลังโหลด...' : 'โหลดข้อมูลและคำนวณกระทบยอด'}
                </button>
              </div>
            </div>
          </div>

          {/* Step 2: Summary Metrics */}
          {candidates && (
            <>
              <div className="settlement-metrics-grid">
                <div className="metric-card accent-blue">
                  <div className="metric-label">ยอดตั้งลูกหนี้เดิม</div>
                  <div className="metric-value">{formatMoney(activeSummary.claimable)} <span style={{ fontSize: '0.8rem' }}>บาท</span></div>
                  <div className="metric-sub">{activeSummary.count} รายการที่เลือก</div>
                </div>
                <div className="metric-card accent-green">
                  <div className="metric-label">ยอดเงินรับโอนจริง</div>
                  <div className="metric-value">{formatMoney(activeSummary.received)} <span style={{ fontSize: '0.8rem' }}>บาท</span></div>
                  <div className="metric-sub">โอนเข้าธนาคาร</div>
                </div>
                <div className="metric-card accent-red">
                  <div className="metric-label">ยอดตัดจ่าย (ต่ำกว่าเกณฑ์)</div>
                  <div className="metric-value">{formatMoney(activeSummary.disallowance)} <span style={{ fontSize: '0.8rem' }}>บาท</span></div>
                  <div className="metric-sub">ผลต่างที่ถูกตัดจ่าย</div>
                </div>
                <div className="metric-card accent-purple">
                  <div className="metric-label">ยอดชดเชยเกิน (สูงกว่าเกณฑ์)</div>
                  <div className="metric-value">{formatMoney(activeSummary.overpay)} <span style={{ fontSize: '0.8rem' }}>บาท</span></div>
                  <div className="metric-sub">รายได้เงินเพิ่มพิเศษ/On-top</div>
                </div>
              </div>

              {/* Step 3: Journal Preview (ผังบัญชี GFMIS) */}
              <div className="journal-preview-card">
                <div className="journal-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.95rem', color: '#1e293b' }}>
                      📊 พรีวิวการลงบัญชีแยกประเภท (GL Journal Entry - เกณฑ์คงค้าง สธ.)
                    </span>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: '0.76rem', padding: '0.2rem 0.55rem', borderRadius: '6px' }}
                      onClick={() => {
                        window.sessionStorage.setItem('settings_target_tab', 'advanced');
                        window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'settings' } }));
                      }}
                      title="เปิดหน้าจอตั้งค่าจับคู่รหัสสิทธิ (pttype) กับผังบัญชีลูกหนี้ของโรงพยาบาล"
                    >
                      ⚙️ ตั้งค่าผังลูกหนี้สิทธิ
                    </button>
                  </div>
                  {activeJournal.isBalanced ? (
                    <span className="badge-balanced">✓ ดุลบัญชีสมบูรณ์ (Debit = Credit)</span>
                  ) : (
                    <span className="badge-unbalanced">⚠ ดุลบัญชีไม่เท่ากัน</span>
                  )}
                </div>
                <table className="journal-table">
                  <thead>
                    <tr>
                      <th style={{ width: '12%' }}>ประเภท</th>
                      <th style={{ width: '22%' }}>รหัสบัญชี</th>
                      <th style={{ width: '46%' }}>ชื่อบัญชีตามผังมาตรฐาน สธ.</th>
                      <th style={{ width: '20%', textAlign: 'right' }}>จำนวนเงิน (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeJournal.debit.map((d, i) => (
                      <tr key={`dr-${i}`}>
                        <td style={{ fontWeight: 700, color: '#0284c7' }}>เดบิต (Dr.)</td>
                        <td style={{ fontFamily: 'monospace' }}>{d.code}</td>
                        <td>{d.name}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(d.amount)}</td>
                      </tr>
                    ))}
                    {activeJournal.credit.map((c, i) => (
                      <tr key={`cr-${i}`}>
                        <td style={{ fontWeight: 700, color: '#16a34a', paddingLeft: '1.5rem' }}>เครดิต (Cr.)</td>
                        <td style={{ fontFamily: 'monospace' }}>{c.code}</td>
                        <td style={{ paddingLeft: '1.5rem' }}>{c.name}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Step 4: Table Controls & Actions */}
              <div className="settlement-card">
                {/* 3-Way Match Summary Strip */}
                {matchStats && (
                  <div className="match-summary-strip">
                    <div
                      className={`match-summary-chip ${statusFilter === 'ALL' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('ALL')}
                    >
                      <div className="chip-title">
                        <span>📋 ทั้งหมด</span>
                        <span>{matchStats.total}</span>
                      </div>
                      <div className="chip-count">{candidates.items.length} รายการ</div>
                      <div className="chip-amount">{formatMoney(candidates.total_received)} บ.</div>
                    </div>

                    <div
                      className={`match-summary-chip ${statusFilter === 'EXACT' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('EXACT')}
                      style={{ borderLeft: '4px solid #16a34a' }}
                    >
                      <div className="chip-title">
                        <span style={{ color: '#16a34a' }}>🟢 ตรงเป๊ะ (Exact)</span>
                        <span style={{ fontWeight: 700 }}>{matchStats.exact.count}</span>
                      </div>
                      <div className="chip-count" style={{ color: '#16a34a' }}>{matchStats.exact.count} เคส</div>
                      <div className="chip-amount">{formatMoney(matchStats.exact.amount)} บ. (HIS VN/AN เป๊ะ)</div>
                    </div>

                    <div
                      className={`match-summary-chip ${statusFilter === 'STRONG' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('STRONG')}
                      style={{ borderLeft: '4px solid #d97706' }}
                    >
                      <div className="chip-title">
                        <span style={{ color: '#d97706' }}>🟡 เชื่อถือได้ (Strong)</span>
                        <span style={{ fontWeight: 700 }}>{matchStats.strong.count}</span>
                      </div>
                      <div className="chip-count" style={{ color: '#d97706' }}>{matchStats.strong.count} เคส</div>
                      <div className="chip-amount">{formatMoney(matchStats.strong.amount)} บ. (HN/CID+วัน)</div>
                    </div>

                    <div
                      className={`match-summary-chip ${statusFilter === 'WEAK_NONE' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('WEAK_NONE')}
                      style={{ borderLeft: '4px solid #ea580c' }}
                    >
                      <div className="chip-title">
                        <span style={{ color: '#ea580c' }}>🟠 เฝ้าระวัง (Weak)</span>
                        <span style={{ fontWeight: 700 }}>{matchStats.weak.count}</span>
                      </div>
                      <div className="chip-count" style={{ color: '#ea580c' }}>{matchStats.weak.count} เคส</div>
                      <div className="chip-amount">{formatMoney(matchStats.weak.amount)} บ. (ยังไม่พบคู่ HIS)</div>
                    </div>

                    <div
                      className={`match-summary-chip ${statusFilter === 'ERROR' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('ERROR')}
                      style={{ borderLeft: '4px solid #dc2626' }}
                    >
                      <div className="chip-title">
                        <span style={{ color: '#dc2626' }}>🛑 C-Code/Error</span>
                        <span style={{ fontWeight: 700 }}>{matchStats.error.count}</span>
                      </div>
                      <div className="chip-count" style={{ color: '#dc2626' }}>{matchStats.error.count} เคส</div>
                      <div className="chip-amount">ควรพักรออุทธรณ์ 60 วัน</div>
                    </div>

                    <div
                      className={`match-summary-chip ${statusFilter === 'SETTLED' ? 'is-selected' : ''}`}
                      onClick={() => setStatusFilter('SETTLED')}
                      style={{ borderLeft: '4px solid #64748b' }}
                    >
                      <div className="chip-title">
                        <span style={{ color: '#475569' }}>⚠️ ตัดบัญชีแล้ว</span>
                        <span style={{ fontWeight: 700 }}>{matchStats.settled.count}</span>
                      </div>
                      <div className="chip-count" style={{ color: '#475569' }}>{matchStats.settled.count} เคส</div>
                      <div className="chip-amount">{formatMoney(matchStats.settled.amount)} บ. (กันตัดซ้ำ)</div>
                    </div>
                  </div>
                )}

                {/* Filter & Action Controls */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '0.75rem' }}>
                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      className="settlement-input"
                      placeholder="ค้นหา HN / VN / AN / ชื่อ / Error..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{ width: '240px' }}
                    />
                    <select
                      className="settlement-select"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as any)}
                    >
                      <option value="ALL">📋 ทุกรายการ ({candidates.items.length})</option>
                      <option value="EXACT">🟢 เฉพาะตรงเป๊ะ (Exact)</option>
                      <option value="STRONG">🟡 เฉพาะเชื่อถือได้ (Strong)</option>
                      <option value="WEAK_NONE">🟠 เฉพาะเฝ้าระวัง (Weak/None)</option>
                      <option value="MATCHED">✓ เฉพาะยอดตรงกัน 100%</option>
                      <option value="DIFF">⚠ เฉพาะมียอดผลต่าง (ขาด/เกิน)</option>
                      <option value="ERROR">🛑 เฉพาะติด C-Code / Error</option>
                      <option value="UNSETTLED">📄 ยังไม่เคยตัดบัญชี</option>
                      <option value="SETTLED">⚠️ ตัดบัญชีไปแล้ว</option>
                    </select>
                    <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
                      แสดง {filteredItems.length} จาก {candidates.items.length} รายการ
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '0.75rem' }}>
                    <button className="btn-secondary" onClick={handleExportExcel}>
                      <span>📊</span> ส่งออก Excel
                    </button>
                    <button
                      className="btn-primary"
                      onClick={handleExecuteSettlement}
                      disabled={submitting || activeSummary.count === 0}
                    >
                      <span>💾</span> {submitting ? 'กำลังบันทึก...' : `ยืนยันบันทึกตัดลูกหนี้ (${activeSummary.count} รายการ)`}
                    </button>
                  </div>
                </div>

                {/* Quick Selection Helpers */}
                <div className="selection-helpers">
                  <span style={{ fontWeight: 600, color: '#475569' }}>ทางลัดการเลือก:</span>
                  <button className="helper-btn" onClick={handleSelectExactOnly}>
                    🟢 เลือกเฉพาะตรงเป๊ะ ({matchStats?.exact.count || 0})
                  </button>
                  <button className="helper-btn" onClick={handleSelectExactAndStrong}>
                    🎯 เลือกตรงเป๊ะ + เชื่อถือได้ ({(matchStats?.exact.count || 0) + (matchStats?.strong.count || 0)})
                  </button>
                  <button className="helper-btn" onClick={handleDeselectAll}>
                    ❌ ไม่เลือกทั้งหมด
                  </button>
                </div>

                {/* Table */}
                <div className="settlement-table-wrapper">
                  <table className="settlement-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={
                              filteredItems.filter((i) => !i.already_settled).length > 0 &&
                              filteredItems
                                .filter((i) => !i.already_settled)
                                .every((item) => selectedIds[item.id])
                            }
                            onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          />
                        </th>
                        <th>ความเชื่อมั่น 3-Way</th>
                        <th>ประเภท</th>
                        <th>วันที่บริการ</th>
                        <th>HN / CID</th>
                        <th>VN / AN</th>
                        <th>ชื่อผู้ป่วย</th>
                        <th>สิทธิ</th>
                        <th>รหัสลูกหนี้</th>
                        <th style={{ textAlign: 'right' }}>ยอดตั้งหนี้</th>
                        <th style={{ textAlign: 'right' }}>เงินชดเชย</th>
                        <th style={{ textAlign: 'right' }}>ผลต่าง</th>
                        <th>สาเหตุผลต่าง (Account/Stat)</th>
                        <th>ข้อบ่งชี้ / Error</th>
                        <th>การตัดหนี้ (Audit/Appeal)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.map((item) => {
                        const isSelected = Boolean(selectedIds[item.id]);
                        const isSettled = Boolean(item.already_settled);

                        return (
                          <tr
                            key={item.id}
                            style={{
                              opacity: isSettled ? 0.6 : isSelected ? 1 : 0.45,
                              background: isSettled ? '#f8fafc' : undefined,
                            }}
                          >
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                disabled={isSettled}
                                checked={isSelected}
                                onChange={(e) =>
                                  setSelectedIds({ ...selectedIds, [item.id]: e.target.checked })
                                }
                                title={isSettled ? `ตัดบัญชีแล้วในใบสำคัญ ${item.settled_no || ''}` : ''}
                              />
                            </td>
                            <td>
                              {isSettled ? (
                                <span className="badge-match-settled" title={`ตัดบัญชีแล้ว เลขที่ ${item.settled_no || '-'}`}>
                                  ⚠️ ตัดแล้ว ({item.settled_no || 'STL'})
                                </span>
                              ) : item.match_level === 'exact' ? (
                                <span className="badge-match-exact" title="จับคู่สมบูรณ์ด้วย VN/AN, วันที่ และสิทธิ">
                                  🟢 ตรงเป๊ะ
                                </span>
                              ) : item.match_level === 'strong' ? (
                                <span className="badge-match-strong" title="จับคู่ด้วย HN/CID + วันที่บริการ">
                                  🟡 เชื่อถือได้
                                </span>
                              ) : (
                                <span className="badge-match-weak" title="ไม่พบประวัติรับบริการที่ตรงกันใน HIS">
                                  🟠 เฝ้าระวัง
                                </span>
                              )}
                            </td>
                            <td>
                              <span style={{
                                padding: '2px 6px',
                                borderRadius: 4,
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                background: item.patient_type === 'IPD' ? '#ede9fe' : '#e0f2fe',
                                color: item.patient_type === 'IPD' ? '#6d28d9' : '#0369a1',
                              }}>
                                {item.patient_type}
                              </span>
                            </td>
                            <td>{item.service_date || '-'}</td>
                            <td style={{ fontFamily: 'monospace' }}>
                              {item.hn || '-'}
                              {item.cid && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{item.cid}</div>}
                            </td>
                            <td style={{ fontFamily: 'monospace' }}>{item.vn || item.an || '-'}</td>
                            <td>{item.patient_name || '-'}</td>
                            <td>{item.maininscl || '-'}</td>
                            <td style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{item.debtor_code}</td>
                            <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(item.claimable_amount)}</td>
                            <td style={{ textAlign: 'right', fontWeight: 600, color: '#16a34a' }}>{formatMoney(item.paid_amount)}</td>
                            <td style={{ textAlign: 'right' }}>
                              {item.diff_amount === 0 ? (
                                <span className="badge-diff-zero">0.00</span>
                              ) : item.diff_amount < 0 ? (
                                <span className="badge-diff-neg">{formatMoney(item.diff_amount)}</span>
                              ) : (
                                <span className="badge-diff-pos">+{formatMoney(item.diff_amount)}</span>
                              )}
                            </td>
                            <td>
                              {item.diff_amount !== 0 ? (
                                <select
                                  className="settlement-select"
                                  style={{ padding: '0.2rem 0.35rem', fontSize: '0.75rem', maxWidth: '170px' }}
                                  value={itemReasons[item.id] || (item.errorcode ? 'DENY' : 'RATE')}
                                  onChange={(e) => setItemReasons({ ...itemReasons, [item.id]: e.target.value })}
                                  disabled={isSettled}
                                >
                                  {Object.entries(VARIANCE_REASONS).map(([key, info]) => (
                                    <option key={key} value={key} title={info.desc}>
                                      {info.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>-</span>
                              )}
                            </td>
                            <td>
                              {item.errorcode ? (
                                <span style={{ color: '#dc2626', fontSize: '0.78rem', fontWeight: 600 }} title={item.verifycode || ''}>
                                  {item.errorcode}
                                </span>
                              ) : (
                                <span style={{ color: '#94a3b8' }}>-</span>
                              )}
                            </td>
                            <td>
                              <select
                                className="settlement-select"
                                style={{ padding: '0.2rem 0.4rem', fontSize: '0.8rem' }}
                                value={itemActions[item.id] || item.settle_action}
                                onChange={(e) =>
                                  setItemActions({ ...itemActions, [item.id]: e.target.value })
                                }
                                disabled={isSettled}
                              >
                                <option value="full">ตัดรับชำระครบ</option>
                                <option value="writeoff_diff">ตัดผลต่าง/หนี้สูญ</option>
                                <option value="hold_appeal">พักรออุทธรณ์</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      ) : activeTab === 'non_nhso' ? (
        <NonNhsoSettlementPanel
          funds={nonNhsoFunds}
          loadingFunds={loadingNonNhsoFunds}
          initialFundKey={selectedAgingFundKey}
          onFundKeyChange={setSelectedAgingFundKey}
          varianceReasons={VARIANCE_REASONS}
          onError={handlePanelError}
          onSuccessSettlement={(settlementNo, batchId, duplicate) => {
            setErrorMsg('');
            setSuccessMsg(
              duplicate
                ? `รายการชุดนี้บันทึกไว้แล้วในใบสำคัญ ${settlementNo} จึงไม่ได้บันทึกเพิ่ม`
                : `บันทึกตัดรับรู้ลูกหนี้กองทุนอื่นเรียบร้อยแล้ว เลขที่ใบสำคัญ: ${settlementNo}`
            );
            if (batchId) {
              handleViewVoucher(batchId);
            }
          }}
        />
      ) : activeTab === 'rvp_registry' ? (
        <RvpClaimRegistryPanel
          rvpFund={nonNhsoFunds.find((f) => f.key === 'ACT_RVP') || null}
          onError={handlePanelError}
          onNavigateToSettle={() => {
            setSelectedAgingFundKey('ACT_RVP');
            setActiveTab('non_nhso');
          }}
        />
      ) : activeTab === 'smt' ? (
        <SmtBudgetReconcilePage
          embedded
          onUseForSettlement={handleUseSmtForSettlement}
        />
      ) : (
        /* History Tab */
        <div className="settlement-card">
          <h2 className="settlement-card-title">
            <span>📜</span> ประวัติชุดใบสำคัญตัดรับรู้ลูกหนี้
          </h2>
          {loadingHistory ? (
            <p>กำลังโหลดประวัติ...</p>
          ) : history.length === 0 ? (
            <p style={{ color: '#64748b' }}>ยังไม่มีประวัติการตัดลูกหนี้</p>
          ) : (
            <div className="settlement-table-wrapper">
              <table className="settlement-table">
                <thead>
                  <tr>
                    <th>เลขที่ใบสำคัญ</th>
                    <th>สถานะ</th>
                    <th>วันที่โอน</th>
                    <th>กองทุน/สิทธิ</th>
                    <th>Statement No.</th>
                    <th style={{ textAlign: 'right' }}>จำนวนรายการ</th>
                    <th style={{ textAlign: 'right' }}>ยอดตั้งหนี้เดิม</th>
                    <th style={{ textAlign: 'right' }}>ยอดเงินรับจริง</th>
                    <th style={{ textAlign: 'right' }}>ยอดตัดจ่าย (ผลต่าง)</th>
                    <th>วันที่บันทึก</th>
                    <th style={{ textAlign: 'center' }}>การกระทำ</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => {
                    const payerBadge = getPayerBadgeInfo(h.payer_type);
                    const isVoided = String(h.status || 'ACTIVE').toUpperCase() === 'VOIDED';
                    return (
                      <tr key={h.id} style={{ opacity: isVoided ? 0.65 : 1, background: isVoided ? '#fef2f2' : undefined }}>
                        <td style={{ fontWeight: 700, color: isVoided ? '#b91c1c' : '#0284c7', textDecoration: isVoided ? 'line-through' : undefined }}>
                          {h.settlement_no}
                        </td>
                        <td>
                          {isVoided ? (
                            <span
                              className="badge-status-voided"
                              title={`ยกเลิกโดย ${h.voided_by || '-'} เมื่อ ${h.voided_at || '-'}\nเหตุผล: ${h.void_reason || '-'}`}
                            >
                              🚫 ยกเลิกแล้ว
                            </span>
                          ) : (
                            <span className="badge-status-active">✓ ปกติ</span>
                          )}
                        </td>
                        <td>{h.transfer_date}</td>
                        <td>
                          <span
                            className="payer-pill"
                            style={{ background: payerBadge.bg, color: payerBadge.color }}
                            title={h.payer_type}
                          >
                            <span>{payerBadge.icon}</span>
                            <span>{payerBadge.label}</span>
                          </span>
                        </td>
                        <td>{h.statement_no || '-'}</td>
                        <td style={{ textAlign: 'right' }}>{h.item_count}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(h.total_claimable)}</td>
                        <td style={{ textAlign: 'right', color: '#16a34a', fontWeight: 600 }}>{formatMoney(h.total_received)}</td>
                        <td style={{ textAlign: 'right', color: '#dc2626' }}>{formatMoney(h.total_disallowance)}</td>
                        <td>{h.created_at}</td>
                        <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <button
                              className="btn-secondary"
                              style={{ padding: '0.3rem 0.7rem', fontSize: '0.8rem' }}
                              onClick={() => handleViewVoucher(h.id)}
                            >
                              <span>📄</span> ใบสำคัญ (A4)
                            </button>
                            <button
                              type="button"
                              className={`doc-trigger-btn ${Number(h.attachment_count || 0) > 0 ? 'is-complete' : ''}`}
                              onClick={() => {
                                setBatchDocBatchId(h.id);
                                setBatchDocTarget({
                                  mode: 'BATCH',
                                  title: h.settlement_no,
                                  subtitle: `วันที่โอน ${h.transfer_date} | ${payerBadge.label} | ยอดรับ ${formatMoney(h.total_received)} บ.`,
                                  fundKey: h.payer_type,
                                  batchId: h.id,
                                });
                              }}
                              title="ดูหรือแนบไฟล์หลักฐานการโอนเงิน"
                            >
                              <span>📎</span>
                              <span>หลักฐาน ({Number(h.attachment_count || 0)})</span>
                            </button>
                            {!isVoided && (
                              <button
                                className="btn-danger-outline"
                                style={{ padding: '0.3rem 0.65rem', fontSize: '0.8rem' }}
                                disabled={voidingId === h.id}
                                onClick={() => handleVoidBatch(h)}
                                title="ยกเลิกใบสำคัญและคืนสถานะลูกหนี้ค้างรับ"
                              >
                                <span>🚫</span> {voidingId === h.id ? 'กำลังยกเลิก...' : 'ยกเลิก'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Official Voucher Modal (A4 Print Preview) */}
      {voucherModalOpen && (
        <div className="voucher-modal-overlay" onClick={() => setVoucherModalOpen(false)}>
          <div className="voucher-modal-container" onClick={(e) => e.stopPropagation()}>
            <div className="voucher-modal-header">
              <span style={{ fontWeight: 700, fontSize: '1.05rem', color: '#0f172a' }}>
                📄 ใบสำคัญสรุปการตัดรับรู้ลูกหนี้ค่ารักษาพยาบาล (Settlement Voucher)
              </span>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button className="btn-primary" onClick={() => window.print()}>
                  <span>🖨️</span> พิมพ์เอกสาร (A4)
                </button>
                <button className="btn-secondary" onClick={() => setVoucherModalOpen(false)}>
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>

            <div className="voucher-modal-body">
              {loadingVoucher || !voucherData ? (
                <p style={{ textAlign: 'center', padding: '2rem' }}>กำลังโหลดใบสำคัญ...</p>
              ) : (
                <>
                  <div className="voucher-title-section">
                    <div className="voucher-hospital-title">{voucherData.hospital.hospital_name}</div>
                    <div className="voucher-doc-title">ใบสำคัญสรุปการรับเงินและตัดรับรู้ลูกหนี้ค่ารักษาพยาบาล</div>
                    <div style={{ fontSize: '0.85rem', color: '#64748b' }}>
                      ตามมาตรฐานระบบบัญชีเกณฑ์คงค้างภาครัฐ กระทรวงสาธารณสุข
                    </div>
                  </div>

                  {String(voucherData.batch.status || 'ACTIVE').toUpperCase() === 'VOIDED' && (
                    <div className="voucher-void-banner">
                      <strong>🚫 ใบสำคัญนี้ถูกยกเลิกแล้ว (VOIDED)</strong>
                      <div style={{ marginTop: '0.2rem' }}>
                        ยกเลิกโดย: <strong>{voucherData.batch.voided_by || '-'}</strong> | วันที่:{' '}
                        <strong>{voucherData.batch.voided_at || '-'}</strong> | เหตุผล:{' '}
                        {voucherData.batch.void_reason || '-'}
                      </div>
                    </div>
                  )}

                  <div className="voucher-meta-grid">
                    <div><strong>เลขที่ใบสำคัญ:</strong> {voucherData.batch.settlement_no}</div>
                    <div><strong>วันที่รับเงินโอน:</strong> {voucherData.batch.transfer_date}</div>
                    <div>
                      <strong>แหล่งเงิน/กองทุน:</strong>{' '}
                      {(() => {
                        const info = getPayerBadgeInfo(voucherData.batch.payer_type);
                        return `${info.icon} ${info.label} (${voucherData.batch.payer_type})`;
                      })()}
                    </div>
                    <div><strong>เอกสารอ้างอิง / Statement:</strong> {voucherData.batch.statement_no || '-'}</div>
                    <div><strong>บัญชีธนาคาร:</strong> {voucherData.batch.bank_account}</div>
                    <div><strong>จำนวนเคสที่ตัดหนี้:</strong> {voucherData.batch.item_count} รายการ</div>
                  </div>

                  {/* Summary Table */}
                  <div style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: '0.95rem' }}>
                    1. สรุปยอดเงินกระทบยอด (Reconciliation Summary)
                  </div>
                  <table className="voucher-summary-table">
                    <thead>
                      <tr>
                        <th>รายการ</th>
                        <th style={{ textAlign: 'right', width: '25%' }}>จำนวนเงิน (บาท)</th>
                        <th>หมายเหตุ</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>ยอดลูกหนี้ค่ารักษาพยาบาลเดิม (Original AR Billed)</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(voucherData.batch.total_claimable)}</td>
                        <td>ยอดที่เคยตั้งลูกหนี้ไว้</td>
                      </tr>
                      <tr>
                        <td>ยอดเงินที่ได้รับโอนชดเชยจริง (Actual Cash Received)</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: '#16a34a' }}>{formatMoney(voucherData.batch.total_received)}</td>
                        <td>เข้าบัญชีเงินบำรุงโรงพยาบาล</td>
                      </tr>
                      <tr>
                        <td>ยอดผลต่างตัดจ่าย/ต่ำกว่าเกณฑ์ (Disallowance / Deductions)</td>
                        <td style={{ textAlign: 'right', color: '#dc2626' }}>{formatMoney(voucherData.batch.total_disallowance)}</td>
                        <td>ตัดเป็นค่ารักษาต่ำกว่าเกณฑ์/ส่วนลดจ่าย</td>
                      </tr>
                      {Number(voucherData.batch.total_overpay) > 0 && (
                        <tr>
                          <td>ยอดเงินชดเชยสูงกว่าเกณฑ์ (Over-recovery / On-top)</td>
                          <td style={{ textAlign: 'right', color: '#0369a1' }}>{formatMoney(voucherData.batch.total_overpay)}</td>
                          <td>รายได้ค่ารักษาพยาบาลสูงกว่าเกณฑ์</td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* GL Journal Table */}
                  <div style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: '0.95rem', marginTop: '1.5rem' }}>
                    2. การบันทึกบัญชีแยกประเภท (General Ledger Journal Voucher)
                  </div>
                  <table className="voucher-summary-table">
                    <thead>
                      <tr>
                        <th style={{ width: '15%' }}>ประเภท</th>
                        <th style={{ width: '25%' }}>รหัสบัญชี (GFMIS)</th>
                        <th style={{ width: '40%' }}>ชื่อบัญชี</th>
                        <th style={{ textAlign: 'right', width: '20%' }}>เดบิต / เครดิต (บาท)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {voucherData.batch.journal_entries?.map((j, idx) => (
                        <tr key={idx}>
                          <td style={{ fontWeight: 700, color: j.type === 'DEBIT' ? '#0284c7' : '#16a34a', paddingLeft: j.type === 'CREDIT' ? '1rem' : '0.5rem' }}>
                            {j.type === 'DEBIT' ? 'เดบิต (Dr.)' : 'เครดิต (Cr.)'}
                          </td>
                          <td style={{ fontFamily: 'monospace' }}>{j.account_code}</td>
                          <td style={{ paddingLeft: j.type === 'CREDIT' ? '1rem' : '0.5rem' }}>{j.account_name}</td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(j.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Attached Transfer Proofs */}
                  {voucherData.attachments && voucherData.attachments.length > 0 && (
                    <div style={{ marginTop: '1.5rem' }}>
                      <div style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: '0.95rem' }}>
                        3. เอกสารหลักฐานประกอบการโอนเงินที่แนบไว้ ({voucherData.attachments.length} ไฟล์)
                      </div>
                      <table className="voucher-summary-table">
                        <thead>
                          <tr>
                            <th>ประเภทหลักฐาน</th>
                            <th>ชื่อไฟล์</th>
                            <th>ผู้อัปโหลด / วันที่</th>
                            <th>หมายเหตุ</th>
                            <th style={{ width: '90px', textAlign: 'center' }} className="no-print">เปิดดู</th>
                          </tr>
                        </thead>
                        <tbody>
                          {voucherData.attachments.map((att) => (
                            <tr key={att.id}>
                              <td>{att.doc_label || att.doc_type}</td>
                              <td style={{ fontWeight: 600 }}>{att.original_filename}</td>
                              <td>{att.uploaded_by || '-'} ({att.created_at})</td>
                              <td>{att.notes || '-'}</td>
                              <td style={{ textAlign: 'center' }} className="no-print">
                                <button
                                  type="button"
                                  className="helper-btn"
                                  onClick={() =>
                                    openAttachmentWithAuth(att.id, att.original_filename, false).catch(
                                      (err) => setErrorMsg(err instanceof Error ? err.message : 'เปิดไฟล์ไม่สำเร็จ')
                                    )
                                  }
                                >
                                  👁️ ดู
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Signatures */}
                  <div className="voucher-signature-grid">
                    <div className="voucher-signature-box">
                      <div>ลงชื่อ ......................................................</div>
                      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>({voucherData.batch.created_by || '......................................................'})</div>
                      <div style={{ color: '#64748b' }}>ผู้จัดทำ (เจ้าหน้าที่การเงิน)</div>
                    </div>
                    <div className="voucher-signature-box">
                      <div>ลงชื่อ ......................................................</div>
                      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>(......................................................)</div>
                      <div style={{ color: '#64748b' }}>ผู้ตรวจสอบ (หัวหน้ากลุ่มงานประกันฯ)</div>
                    </div>
                    <div className="voucher-signature-box">
                      <div>ลงชื่อ ......................................................</div>
                      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>(......................................................)</div>
                      <div style={{ color: '#64748b' }}>ผู้อนุมัติ (ผู้อำนวยการโรงพยาบาล)</div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <ClaimDocumentsModal
        open={Boolean(batchDocTarget)}
        target={batchDocTarget}
        onClose={() => {
          setBatchDocTarget(null);
          setBatchDocBatchId(null);
        }}
        onChanged={handleBatchDocsChanged}
      />
    </div>
  );
};
