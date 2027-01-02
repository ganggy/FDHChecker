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
  type SettlementCandidateItem,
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
import { ArHead, ArTabs, Metric, Metrics } from '../components/ArPage';
import { ModalDialog } from '../components/ModalDialog';
import { CountTabs, Field, Notice, Pill } from '../components/WorkPage';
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

/** ตัดได้เฉพาะแถวที่ยังไม่เคยตัดและผูกกับหนี้ค้างในทะเบียนแล้ว */
const canSettle = (item: SettlementCandidateItem): boolean =>
  !item.already_settled && !item.ledger_note && item.claimable_amount > 0;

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
  const [transferDate, setTransferDate] = useState<string>('');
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
        initialSelected[item.id] = canSettle(item)
          && item.settle_action !== 'hold_appeal'
          && (item.match_level === undefined || item.match_level === 'exact' || item.match_level === 'strong');
        initialActions[item.id] = item.settle_action;

        // เติมให้เฉพาะเมื่อไฟล์มีรหัสปฏิเสธ นอกนั้นผู้ใช้ต้องเลือกเอง เพราะสาเหตุจะบันทึกลงใบสำคัญ
        if (item.diff_amount !== 0 && item.errorcode) initialReasons[item.id] = 'DENY';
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
      if (canSettle(item)) {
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
      if (canSettle(item) && item.settle_action !== 'hold_appeal' && (item.match_level === 'exact' || item.match_level === 'strong')) {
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
      if (canSettle(item) && item.settle_action !== 'hold_appeal' && item.match_level === 'exact') {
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
    if (!candidates) return { claimable: 0, received: 0, diff: 0, disallowance: 0, overpay: 0, outstanding: 0, closed: 0, count: 0 };
    let outstanding = 0;
    let closed = 0;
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
        if ((itemActions[item.id] || item.settle_action) === 'partial') {
          outstanding += Math.max(0, -d);
          return;
        }
        closed += 1;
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
      outstanding: Number(outstanding.toFixed(2)),
      closed,
      count,
    };
  }, [candidates, selectedIds, itemActions]);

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
          const code = item.debtor_code || '';
          const isPartial = (itemActions[item.id] || item.settle_action) === 'partial';
          byDebtor.set(code, (byDebtor.get(code) || 0) + (isPartial ? item.paid_amount : item.claimable_amount));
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
  }, [activeSummary, candidates, selectedIds, itemActions]);

  // Execute Settlement
  const handleExecuteSettlement = async () => {
    if (!candidates || activeSummary.count === 0) {
      setErrorMsg('กรุณาเลือกรายการที่ต้องการตัดลูกหนี้');
      return;
    }

    const targetStatement = customStatementNo.trim() || selectedStatementNo.trim();
    if (!transferDate) {
      setErrorMsg('กรุณาระบุวันที่เงินโอนเข้าธนาคาร');
      return;
    }
    if (!window.confirm([
      `ออกใบสำคัญตัดลูกหนี้ ${activeSummary.count} ราย วันที่รับโอน ${transferDate}`,
      '',
      `รับเงินเข้าธนาคาร ${formatMoney(activeSummary.received)} บาท`,
      `ตัดส่วนต่ำทิ้งถาวร ${formatMoney(activeSummary.disallowance)} บาท`,
      `รับเกินเป็นรายได้ ${formatMoney(activeSummary.overpay)} บาท`,
      `คงเป็นหนี้ค้างต่อ ${formatMoney(activeSummary.outstanding)} บาท`,
      '',
      'งบทดลองของเดือนที่รับโอนจะเปลี่ยนทันที ยกเลิกใบสำคัญได้ที่แท็บประวัติใบสำคัญ',
    ].join('\n'))) {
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
      // รายการที่โหลดไว้เป็นยอดก่อนตัด จึงต้องโหลดใหม่ก่อนตัดเพิ่ม
      setCandidates(null);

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

  const voucherOutstanding = Number((voucherData?.items || [])
    .filter((item) => item.settle_action === 'partial')
    .reduce((sum, item) => sum + Math.max(0, Number(item.claimable_amount) - Number(item.paid_amount)), 0)
    .toFixed(2));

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
        หนี้คงค้างในทะเบียน: item.claimable_amount,
        ยอดเรียกเก็บในไฟล์: item.billed_amount ?? '',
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
    <div className="settlement-container page-container wp ar-page">
      <ArHead
        step={2}
        title="รับชำระและตัดลูกหนี้"
        subtitle="ใช้เมื่อเงินเข้าบัญชีแล้ว ระบบจะออกใบสำคัญ ลดหนี้รายตัว และลดยอดในงบทดลองของเดือนที่รับโอน"
      >
        <button type="button" className="wp-button" onClick={() => navigateToArPage('arTrialBalance', 'reports', 'aging')}>ดูอายุหนี้</button>
      </ArHead>
      <ArTabs
        label="งานในขั้นตอนรับชำระ"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'settle', label: 'ตัดหนี้ สปสช. (STM / REP)' },
          { key: 'non_nhso', label: 'กองทุนนอก สปสช.' },
          { key: 'rvp_registry', label: 'ทะเบียนเคลม พ.ร.บ.' },
          { key: 'smt', label: 'กระทบยอดเงินโอน SMT / e-Budget' },
          { key: 'history', label: 'ประวัติใบสำคัญ' },
        ]}
      />

      {errorMsg && <Notice tone="danger" title={errorMsg} />}
      {successMsg && <Notice tone="success" title={successMsg} />}

      {activeTab === 'settle' ? (
        <>
          <section className="wp-panel">
            <div className="ar-panel-head"><div><h2>เลือก Statement และข้อมูลการรับเงิน</h2><p>วันที่โอนเป็นตัวกำหนดว่าเครดิตจะลงงวดเดือนใด ใช้วันที่ในรายการเดินบัญชีธนาคาร</p></div></div>
            <div className="ar-fields">
              <Field label="แหล่งเงิน / กองทุน">
                <select value={payerType} onChange={(e) => setPayerType(e.target.value)}>
                  <option value="NHSO">สปสช. (e-Claim / NHSO)</option>
                  <option value="OFC">กรมบัญชีกลาง (เบิกจ่ายตรง CSCD / OFC)</option>
                  <option value="LGO">อปท. (เบิกจ่ายตรง อปท. / LGO)</option>
                  <option value="SSS">ประกันสังคม (SSS)</option>
                  <option value="ALL">ทั้งหมด</option>
                </select>
              </Field>
              <Field label="Statement ที่นำเข้าแล้ว">
                <select
                  value={selectedStatementNo}
                  onChange={(e) => {
                    setSelectedStatementNo(e.target.value);
                    setCustomStatementNo('');
                  }}
                  disabled={loadingStatements || statements.length === 0}
                >
                  {statements.length === 0 ? (
                    <option value="">{loadingStatements ? 'กำลังโหลด…' : 'ไม่พบ Statement ในระบบ'}</option>
                  ) : (
                    statements.map((s) => (
                      <option key={s.statement_no} value={s.statement_no}>
                        {s.statement_no} ({s.record_count} รายการ | {formatMoney(s.total_paid_amount)} บ.)
                      </option>
                    ))
                  )}
                </select>
              </Field>
              <Field label="หรือระบุ Statement No. เอง">
                <input type="text" placeholder="เช่น STM67-001" value={customStatementNo} onChange={(e) => setCustomStatementNo(e.target.value)} />
              </Field>
              <Field label="วันที่เงินโอนเข้าธนาคาร">
                <input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} />
              </Field>
              <Field label="บัญชีธนาคารรับเงิน">
                <input type="text" value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} />
              </Field>
              <Field label="หมายเหตุ / อ้างอิง">
                <input type="text" placeholder="เช่น เงินโอนงวดที่ 1/2567" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <button type="button" className={`wp-button ${candidates ? '' : 'is-primary'}`} onClick={handleLoadCandidates} disabled={loadingCandidates}>
                {loadingCandidates ? 'กำลังโหลด…' : 'โหลดรายการและกระทบยอด'}
              </button>
            </div>
          </section>

          {candidates && (
            <>
              <Metrics>
                <Metric label="หนี้คงค้างของรายที่เลือก" value={formatMoney(activeSummary.claimable)} unit="บาท" note={`${activeSummary.count} รายที่เลือก · ผูกกับทะเบียนได้ ${candidates.linked_cases ?? 0} จาก ${candidates.items.length} แถว`} />
                <Metric label="เงินชดเชยของรายที่เลือก" value={formatMoney(activeSummary.received)} unit="บาท" note="ต้องเท่ากับเงินที่เข้าธนาคารจริง" />
                <Metric label="ส่วนต่ำที่จะตัดทิ้ง" value={formatMoney(activeSummary.disallowance)} unit="บาท" tone={activeSummary.disallowance > 0 ? 'danger' : 'neutral'} note={`คงเป็นหนี้ค้างต่อ ${formatMoney(activeSummary.outstanding)} บาท`} />
                <Metric label="ส่วนที่รับเกินหนี้" value={formatMoney(activeSummary.overpay)} unit="บาท" note="ลงเป็นรายได้ ไม่ทำให้ลูกหนี้ติดลบ" />
              </Metrics>

              <section className="wp-panel">
                <div className="ar-panel-head">
                  <div>
                    <h2>พรีวิวการลงบัญชีแยกประเภท</h2>
                    <p>คำนวณจากรายการที่เลือก รายที่รับบางส่วนจะเครดิตลูกหนี้เท่าเงินที่รับเท่านั้น</p>
                    <p>รหัสบัญชีเงินฝากและบัญชีส่วนต่างเป็นค่าตั้งต้นของโปรแกรม ให้งานบัญชียืนยันกับผังบัญชีปีปัจจุบันก่อนนำไปลงบัญชี</p>
                  </div>
                  <div className="wp-actions">
                    <Pill tone={activeJournal.isBalanced ? 'success' : 'danger'}>
                      {activeJournal.isBalanced ? 'เดบิตเท่ากับเครดิต' : 'เดบิตไม่เท่ากับเครดิต'}
                    </Pill>
                    <button
                      type="button"
                      className="wp-button is-small"
                      onClick={() => {
                        window.sessionStorage.setItem('settings_target_tab', 'advanced');
                        window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'settings' } }));
                      }}
                      title="เปิดหน้าตั้งค่าจับคู่รหัสสิทธิ (pttype) กับผังบัญชีลูกหนี้"
                    >
                      ตั้งค่าผังลูกหนี้สิทธิ
                    </button>
                  </div>
                </div>
                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead><tr><th>ประเภท</th><th>รหัสบัญชี</th><th>ชื่อบัญชี</th><th className="is-right">จำนวนเงิน (บาท)</th></tr></thead>
                    <tbody>
                      {activeJournal.debit.map((d, i) => (
                        <tr key={`dr-${i}`}>
                          <td data-label="ประเภท"><strong>เดบิต (Dr.)</strong></td>
                          <td data-label="รหัสบัญชี"><span className="wp-code">{d.code}</span></td>
                          <td data-label="ชื่อบัญชี">{d.name}</td>
                          <td data-label="จำนวนเงิน" className="is-right"><strong>{formatMoney(d.amount)}</strong></td>
                        </tr>
                      ))}
                      {activeJournal.credit.map((c, i) => (
                        <tr key={`cr-${i}`}>
                          <td data-label="ประเภท"><strong>เครดิต (Cr.)</strong></td>
                          <td data-label="รหัสบัญชี"><span className="wp-code">{c.code}</span></td>
                          <td data-label="ชื่อบัญชี">{c.name}</td>
                          <td data-label="จำนวนเงิน" className="is-right"><strong>{formatMoney(c.amount)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="wp-panel">
                {matchStats && (
                  <CountTabs
                    label="ระดับความเชื่อมั่นของการจับคู่"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    items={[
                      { key: 'ALL', label: 'ทั้งหมด', count: matchStats.total, note: `${formatMoney(candidates.total_received)} บ.` },
                      { key: 'EXACT', label: 'ตรงกัน', count: matchStats.exact.count, note: `${formatMoney(matchStats.exact.amount)} บ. · พบหนี้ในทะเบียน` },
                      { key: 'STRONG', label: 'เชื่อถือได้', count: matchStats.strong.count, note: `${formatMoney(matchStats.strong.amount)} บ. · HN/CID+วัน` },
                      { key: 'WEAK_NONE', label: 'ยังตัดไม่ได้', count: matchStats.weak.count, tone: 'warning', note: `${formatMoney(matchStats.weak.amount)} บ. · ควรตรวจก่อน` },
                      { key: 'ERROR', label: 'ติด C-Code', count: matchStats.error.count, tone: 'danger', note: 'ควรพักรออุทธรณ์ 60 วัน' },
                      { key: 'SETTLED', label: 'ตัดบัญชีแล้ว', count: matchStats.settled.count, note: `${formatMoney(matchStats.settled.amount)} บ. · กันตัดซ้ำ` },
                    ]}
                  />
                )}

                <div className="wp-toolbar">
                  <input
                    type="text"
                    aria-label="ค้นหา HN, VN, AN, ชื่อ หรือ Error"
                    placeholder="ค้นหา HN / VN / AN / ชื่อ / Error"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                  <select aria-label="สถานะรายการ" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                    <option value="ALL">ทุกรายการ ({candidates.items.length})</option>
                    <option value="EXACT">จับคู่ตรงกัน (Exact)</option>
                    <option value="STRONG">จับคู่เชื่อถือได้ (Strong)</option>
                    <option value="WEAK_NONE">ยังตัดไม่ได้หรือต้องตรวจ</option>
                    <option value="MATCHED">ยอดตรงกันพอดี</option>
                    <option value="DIFF">มียอดผลต่าง (ขาด/เกิน)</option>
                    <option value="ERROR">ติด C-Code / Error</option>
                    <option value="UNSETTLED">ยังไม่เคยตัดบัญชี</option>
                    <option value="SETTLED">ตัดบัญชีไปแล้ว</option>
                  </select>
                  <div className="wp-actions">
                    <button type="button" className="wp-button" onClick={handleExportExcel}>Excel</button>
                  </div>
                </div>

                <div className="wp-listbar">
                  <span>แสดง <strong>{filteredItems.length}</strong> จาก <strong>{candidates.items.length}</strong> รายการ</span>
                  <span className="wp-actions">
                    <button type="button" className="wp-button is-small" onClick={handleSelectExactOnly}>เลือกเฉพาะที่ตรงกัน ({matchStats?.exact.count || 0})</button>
                    <button type="button" className="wp-button is-small" onClick={handleSelectExactAndStrong}>
                      เลือกตรงกันและเชื่อถือได้ ({(matchStats?.exact.count || 0) + (matchStats?.strong.count || 0)})
                    </button>
                    <button type="button" className="wp-button is-small" onClick={handleDeselectAll}>ไม่เลือกทั้งหมด</button>
                  </span>
                </div>

                <div className="wp-table-wrap">
                  <table className="wp-table">
                    <thead>
                      <tr>
                        <th>
                          <input
                            type="checkbox"
                            aria-label="เลือกทุกรายการที่แสดงและยังไม่ตัดบัญชี"
                            checked={
                              filteredItems.some(canSettle) &&
                              filteredItems
                                .filter(canSettle)
                                .every((item) => selectedIds[item.id])
                            }
                            onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          />
                        </th>
                        <th>การจับคู่</th>
                        <th>ผู้ป่วย</th>
                        <th>VN / AN</th>
                        <th>วันที่บริการ</th>
                        <th>สิทธิ / บัญชี</th>
                        <th className="is-right">หนี้คงค้าง</th>
                        <th className="is-right">เงินชดเชย</th>
                        <th className="is-right">ผลต่าง</th>
                        <th>การตัดหนี้</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.map((item) => {
                        const isSelected = Boolean(selectedIds[item.id]);
                        const isSettled = Boolean(item.already_settled);
                        const isBlocked = !canSettle(item);

                        const who = `HN ${item.hn || '-'} ${item.vn || item.an || ''}`.trim();

                        return (
                          <tr key={item.id} className={isSettled ? 'is-muted' : isSelected ? 'is-selected' : ''}>
                            <td data-label="เลือก">
                              <input
                                type="checkbox"
                                aria-label={`เลือก ${who}`}
                                disabled={isBlocked}
                                checked={isSelected}
                                onChange={(e) => setSelectedIds({ ...selectedIds, [item.id]: e.target.checked })}
                                title={isSettled ? `ตัดบัญชีแล้วในใบสำคัญ ${item.settled_no || ''}` : item.ledger_note || ''}
                              />
                            </td>
                            <td data-label="การจับคู่" className="is-status">
                              {isSettled ? (
                                <><Pill>ตัดบัญชีแล้ว</Pill><small>{item.settled_no || 'STL'}</small></>
                              ) : isBlocked ? (
                                <><Pill tone="warning">ยังตัดไม่ได้</Pill><small>{item.ledger_note || 'ไม่พบหนี้ค้างในทะเบียน'}</small></>
                              ) : item.match_level === 'exact' ? (
                                <><Pill tone="success">ตรงกัน</Pill><small>AN หรือ VN ตรงกับทะเบียน</small></>
                              ) : item.match_level === 'strong' ? (
                                <><Pill tone="info">เชื่อถือได้</Pill><small>HN และวันที่ตรงกับทะเบียน</small></>
                              ) : (
                                <><Pill tone="warning">ควรตรวจก่อน</Pill><small>HN ตรง แต่วันที่ไม่ตรงกัน</small></>
                              )}
                              {item.errorcode && <small className="is-danger" title={item.verifycode || ''}>Error {item.errorcode}</small>}
                            </td>
                            <td data-label="ผู้ป่วย" className="is-name">
                              <span>{item.patient_name || '-'}</span>
                              <small>HN {item.hn || '-'}{item.cid && ` · ${item.cid}`}</small>
                            </td>
                            <td data-label="VN / AN"><span className="wp-code">{item.vn || item.an || '-'}</span><small>{item.patient_type}</small></td>
                            <td data-label="วันที่บริการ" className="is-nowrap">{item.service_date || '-'}</td>
                            <td data-label="สิทธิ / บัญชี"><span>{item.maininscl || '-'}</span><small>{item.debtor_code}</small></td>
                            <td data-label="หนี้คงค้าง" className="is-right">{isBlocked ? '-' : formatMoney(item.claimable_amount)}{item.billed_amount !== undefined && <small>ในไฟล์ {formatMoney(item.billed_amount)}</small>}</td>
                            <td data-label="เงินชดเชย" className="is-right"><strong>{formatMoney(item.paid_amount)}</strong></td>
                            <td data-label="ผลต่าง" className="is-right">
                              {isBlocked ? '-' : <span className={item.diff_amount < 0 ? 'wp-no' : undefined}>{item.diff_amount > 0 ? '+' : ''}{formatMoney(item.diff_amount)}</span>}
                            </td>
                            <td data-label="การตัดหนี้">
                              <div className="ar-stack">
                                <select
                                  aria-label={`วิธีตัดหนี้ของ ${who}`}
                                  value={itemActions[item.id] || item.settle_action}
                                  onChange={(e) => {
                                    setItemActions({ ...itemActions, [item.id]: e.target.value });
                                    if (e.target.value === 'hold_appeal') setSelectedIds({ ...selectedIds, [item.id]: false });
                                  }}
                                  disabled={isBlocked}
                                >
                                  {item.diff_amount >= 0 && <option value="full">รับครบ ปิดหนี้</option>}
                                  {item.diff_amount < 0 && <option value="partial">รับบางส่วน คงหนี้ที่เหลือ</option>}
                                  {item.diff_amount < 0 && <option value="writeoff_diff">ปิดหนี้ ตัดส่วนต่ำทิ้ง</option>}
                                  <option value="hold_appeal">ยังไม่ตัด รออุทธรณ์</option>
                                </select>
                                {!isBlocked && item.diff_amount !== 0 && (
                                  <select
                                    aria-label={`สาเหตุผลต่างของ ${who}`}
                                    value={itemReasons[item.id] || ''}
                                    onChange={(e) => setItemReasons({ ...itemReasons, [item.id]: e.target.value })}
                                    disabled={isSettled}
                                  >
                                    <option value="">สาเหตุผลต่าง (ไม่ระบุ)</option>
                                    {Object.entries(VARIANCE_REASONS).map(([key, info]) => (
                                      <option key={key} value={key} title={info.desc}>{info.label}</option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {filteredItems.length === 0 && <div className="wp-empty">ไม่พบรายการตามตัวกรองที่เลือก</div>}
              </section>

              <div className="wp-submit no-print">
                <strong>
                  เลือกไว้ {activeSummary.count.toLocaleString('th-TH')} ราย · รับเงิน {formatMoney(activeSummary.received)} บาท
                  <small>ปิดหนี้ {activeSummary.closed.toLocaleString('th-TH')} ราย · รับบางส่วน {(activeSummary.count - activeSummary.closed).toLocaleString('th-TH')} ราย · กดแล้วจะออกใบสำคัญและลดยอดในงบทดลอง</small>
                </strong>
                <button type="button" className="wp-button is-primary" onClick={handleExecuteSettlement} disabled={submitting || activeSummary.count === 0}>
                  {submitting ? 'กำลังบันทึก…' : 'บันทึกตัดลูกหนี้'}
                </button>
              </div>
            </>
          )}
        </>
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
        <section className="wp-panel">
          <div className="ar-panel-head">
            <div>
              <h2>ใบสำคัญตัดลูกหนี้</h2>
              <p>แสดง 50 ใบล่าสุด</p>
            </div>
          </div>
          {loadingHistory ? (
            <div className="wp-empty" role="status">กำลังโหลดประวัติ…</div>
          ) : history.length === 0 ? (
            <div className="wp-empty">{errorMsg ? 'ยังไม่มีข้อมูลให้แสดง' : 'ยังไม่มีประวัติการตัดลูกหนี้'}</div>
          ) : (
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead>
                  <tr>
                    <th>ใบสำคัญ</th>
                    <th>วันที่โอน</th>
                    <th>กองทุน / Statement</th>
                    <th className="is-right">รายการ</th>
                    <th className="is-right">ยอดตั้งหนี้เดิม</th>
                    <th className="is-right">รับจริง</th>
                    <th className="is-right">ตัดจ่าย</th>
                    <th>บันทึกเมื่อ</th>
                    <th>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => {
                    const payerBadge = getPayerBadgeInfo(h.payer_type);
                    const isVoided = String(h.status || 'ACTIVE').toUpperCase() === 'VOIDED';
                    return (
                      <tr key={h.id} className={isVoided ? 'is-muted' : ''}>
                        <td data-label="ใบสำคัญ">
                          <span className="wp-code">{h.settlement_no}</span>
                          <small><Pill tone={isVoided ? 'danger' : 'success'}>{isVoided ? 'ยกเลิกแล้ว' : 'ปกติ'}</Pill></small>
                          {isVoided && <small>{h.void_reason || '-'} · {h.voided_by || '-'} {h.voided_at || ''}</small>}
                        </td>
                        <td data-label="วันที่โอน" className="is-nowrap">{h.transfer_date}</td>
                        <td data-label="กองทุน"><span title={h.payer_type}>{payerBadge.label}</span><small>{h.statement_no || '-'}</small></td>
                        <td data-label="รายการ" className="is-right">{h.item_count}</td>
                        <td data-label="ยอดตั้งหนี้เดิม" className="is-right">{formatMoney(h.total_claimable)}</td>
                        <td data-label="รับจริง" className="is-right"><strong>{formatMoney(h.total_received)}</strong></td>
                        <td data-label="ตัดจ่าย" className="is-right">{formatMoney(h.total_disallowance)}</td>
                        <td data-label="บันทึกเมื่อ">{h.created_at}</td>
                        <td data-label="จัดการ">
                          <div className="wp-actions">
                            <button type="button" className="wp-button is-small" aria-label={`ใบสำคัญ ${h.settlement_no} แบบ A4`} onClick={() => handleViewVoucher(h.id)}>ใบสำคัญ A4</button>
                            <button
                              type="button"
                              className="wp-button is-small"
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
                              หลักฐาน ({Number(h.attachment_count || 0)})
                            </button>
                            {!isVoided && (
                              <button
                                type="button"
                                className="wp-button is-small is-quiet-danger"
                                aria-label={`ยกเลิกใบสำคัญ ${h.settlement_no}`}
                                disabled={voidingId === h.id}
                                onClick={() => handleVoidBatch(h)}
                                title="ยกเลิกใบสำคัญและคืนสถานะลูกหนี้ค้างรับ"
                              >
                                {voidingId === h.id ? 'กำลังยกเลิก…' : 'ยกเลิก'}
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
        </section>
      )}

      {/* Official Voucher Modal (A4 Print Preview) */}
      {voucherModalOpen && (
        <ModalDialog className="voucher-modal-overlay" labelledBy="voucher-dialog-title" onClose={() => setVoucherModalOpen(false)}>
          <div className="voucher-modal-container">
            <div className="voucher-modal-header">
              <h2 id="voucher-dialog-title">ใบสำคัญตัดลูกหนี้ค่ารักษา</h2>
              <div className="wp-actions">
                <button type="button" className="wp-button is-primary" onClick={() => window.print()}>พิมพ์ A4</button>
                <button type="button" className="wp-button" onClick={() => setVoucherModalOpen(false)}>ปิด</button>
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
                    <div style={{ fontSize: '0.85rem', color: '#475569' }}>
                      เอกสารประกอบการบันทึกบัญชีลูกหนี้รายตัว (ให้งานบัญชีตรวจรหัสบัญชีก่อนลงบัญชีแยกประเภท)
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
                        return `${info.label} (${voucherData.batch.payer_type})`;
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
                        <td style={{ textAlign: 'right', fontWeight: 700, color: '#15803d' }}>{formatMoney(voucherData.batch.total_received)}</td>
                        <td>เข้าบัญชีเงินบำรุงโรงพยาบาล</td>
                      </tr>
                      <tr>
                        <td>ยอดผลต่างตัดจ่าย/ต่ำกว่าเกณฑ์ (Disallowance / Deductions)</td>
                        <td style={{ textAlign: 'right', color: '#b91c1c' }}>{formatMoney(voucherData.batch.total_disallowance)}</td>
                        <td>ตัดเป็นค่ารักษาต่ำกว่าเกณฑ์/ส่วนลดจ่าย</td>
                      </tr>
                      {voucherOutstanding > 0 && (
                        <tr>
                          <td>ยอดที่ยังคงเป็นลูกหนี้ (รับบางส่วน)</td>
                          <td style={{ textAlign: 'right' }}>{formatMoney(voucherOutstanding)}</td>
                          <td>ยังไม่ตัด คงค้างในทะเบียน</td>
                        </tr>
                      )}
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
                          <td style={{ fontWeight: 700, color: j.type === 'DEBIT' ? '#0369a1' : '#15803d', paddingLeft: j.type === 'CREDIT' ? '1rem' : '0.5rem' }}>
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
                      <div style={{ color: '#475569' }}>ผู้จัดทำ (เจ้าหน้าที่การเงิน)</div>
                    </div>
                    <div className="voucher-signature-box">
                      <div>ลงชื่อ ......................................................</div>
                      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>(......................................................)</div>
                      <div style={{ color: '#475569' }}>ผู้ตรวจสอบ (หัวหน้ากลุ่มงานประกันฯ)</div>
                    </div>
                    <div className="voucher-signature-box">
                      <div>ลงชื่อ ......................................................</div>
                      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>(......................................................)</div>
                      <div style={{ color: '#475569' }}>ผู้อนุมัติ (ผู้อำนวยการโรงพยาบาล)</div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </ModalDialog>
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
