import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  fetchNonNhsoCandidates,
  executeNonNhsoSettlement,
  fileToBase64Content,
  TRANSFER_PROOF_DOC_TYPES,
  uploadSettlementAttachment,
  type NonNhsoFundCatalogItem,
  type NonNhsoCandidateItem,
  type NonNhsoCandidateResult,
  type RvpClaimRequestRecord,
  type RvpClaimSummary,
  type SettlementAttachmentRecord,
} from '../services/hosxpService';
import {
  ClaimDocumentsModal,
  type ClaimDocumentsModalTarget,
} from './ClaimDocumentsModal';
import { RvpClaimFormModal } from './RvpClaimFormModal';
import {
  extractRemittanceRowsFromMatrix,
  matchRemittanceRows,
  type RemittanceMatchResult,
} from '../utils/nonNhsoRemittanceMatcher';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const monthStartIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

const formatMoney = (val: unknown) => {
  const n = Number(val || 0);
  return Number.isFinite(n)
    ? n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '0.00';
};

const parseMoney = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : 0;
};

type NonNhsoAction = 'full' | 'partial' | 'writeoff_diff' | 'bad_debt';

const getEffectiveClaimable = (item: NonNhsoCandidateItem): number =>
  item.partial_settled ? item.remaining_amount : item.claimable_amount;

const computeItemValues = (
  item: NonNhsoCandidateItem,
  paidAmounts: Record<string, string>,
  settleActions: Record<string, NonNhsoAction>
) => {
  const paid = parseMoney(paidAmounts[item.visit_key]);
  const action: NonNhsoAction = settleActions[item.visit_key] || 'full';
  const effectiveClaimable = getEffectiveClaimable(item);
  const diff = action === 'partial' ? 0 : Number((paid - effectiveClaimable).toFixed(2));
  return { paid, action, diff, effectiveClaimable };
};

interface NonNhsoSettlementPanelProps {
  funds: NonNhsoFundCatalogItem[];
  loadingFunds: boolean;
  initialFundKey?: string;
  onFundKeyChange?: (fundKey: string) => void;
  varianceReasons: Record<string, { label: string; desc: string }>;
  onSuccessSettlement: (settlementNo: string, batchId?: number, duplicate?: boolean) => void;
  onError: (msg: string) => void;
}

export const NonNhsoSettlementPanel: React.FC<NonNhsoSettlementPanelProps> = ({
  funds,
  loadingFunds,
  initialFundKey,
  onFundKeyChange,
  varianceReasons,
  onSuccessSettlement,
  onError,
}) => {
  const [selectedFundKey, setSelectedFundKey] = useState<string>(initialFundKey || 'ACT_RVP');
  const [startDate, setStartDate] = useState<string>(monthStartIso());
  const [endDate, setEndDate] = useState<string>(todayIso());
  const [patientType, setPatientType] = useState<'ALL' | 'OPD' | 'IPD'>('ALL');
  const [pttypeFilter, setPttypeFilter] = useState<string>('');
  const [hosxpSearch, setHosxpSearch] = useState<string>('');

  const [referenceDocNo, setReferenceDocNo] = useState<string>('');
  const [autoRefValue, setAutoRefValue] = useState<string>('');
  const [transferDate, setTransferDate] = useState<string>(todayIso());
  const [bankAccount, setBankAccount] = useState<string>('ธนาคารกรุงไทย (บัญชีเงินบำรุงโรงพยาบาล)');
  const [batchNotes, setBatchNotes] = useState<string>('');

  const [result, setResult] = useState<NonNhsoCandidateResult | null>(null);
  const [loadingCandidates, setLoadingCandidates] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [paidAmounts, setPaidAmounts] = useState<Record<string, string>>({});
  const [settleActions, setSettleActions] = useState<Record<string, NonNhsoAction>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [externalRefs, setExternalRefs] = useState<Record<string, string>>({});
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});

  const [matchResult, setMatchResult] = useState<RemittanceMatchResult | null>(null);
  const [matrixMeta, setMatrixMeta] = useState<{ headerRowIndex: number; skippedFooterRows: number } | null>(null);
  const [showUnmatched, setShowUnmatched] = useState<boolean>(false);
  const [tableSearch, setTableSearch] = useState<string>('');
  const [tableFilter, setTableFilter] = useState<
    'ALL' | 'EXCEL_MATCHED' | 'UNSETTLED' | 'SETTLED' | 'DIFF'
  >('ALL');

  // Transfer proof queue (uploaded right after batch creation)
  const [queuedTransferFiles, setQueuedTransferFiles] = useState<
    Array<{ id: string; file: File; doc_type: string; doc_label: string; notes: string }>
  >([]);
  const [queuedDocType, setQueuedDocType] = useState<string>('TRANSFER_SLIP');
  const [queuedDocNotes, setQueuedDocNotes] = useState<string>('');

  // Visit claim documents modal & live counters
  const [docModalTarget, setDocModalTarget] = useState<ClaimDocumentsModalTarget | null>(null);
  const [docModalVisitKey, setDocModalVisitKey] = useState<string | null>(null);
  const [visitDocMeta, setVisitDocMeta] = useState<
    Record<string, { count: number; types: string[] }>
  >({});

  // Individual RVP (พ.ร.บ.) claim request modal & live state
  const [rvpModalVisit, setRvpModalVisit] = useState<NonNhsoCandidateItem | null>(null);
  const [rvpReturnVisit, setRvpReturnVisit] = useState<NonNhsoCandidateItem | null>(null);
  const [rvpClaimsByVisit, setRvpClaimsByVisit] = useState<
    Record<string, RvpClaimSummary | null>
  >({});

  const selectedFund = useMemo(
    () => funds.find((f) => f.key === selectedFundKey) || funds[0] || null,
    [funds, selectedFundKey]
  );

  // Sync when Aging panel navigates into a specific fund
  useEffect(() => {
    if (!initialFundKey) return;
    setSelectedFundKey(initialFundKey);
    setPttypeFilter('');
    setResult(null);
    setMatchResult(null);
    setMatrixMeta(null);
  }, [initialFundKey]);

  // Auto-generate reference prefix when switching fund unless manually edited
  useEffect(() => {
    if (!selectedFund) return;
    const yymm = transferDate.slice(0, 7).replace('-', '');
    const suggested = `${selectedFund.defaultReferencePrefix}${yymm}-001`;
    if (!referenceDocNo || referenceDocNo === autoRefValue) {
      setReferenceDocNo(suggested);
      setAutoRefValue(suggested);
    }
  }, [selectedFund, transferDate, referenceDocNo, autoRefValue]);

  const handleSelectFund = (fundKey: string) => {
    setSelectedFundKey(fundKey);
    onFundKeyChange?.(fundKey);
    setPttypeFilter('');
    setResult(null);
    setMatchResult(null);
    setMatrixMeta(null);
    onError('');
  };

  const handleLoadCandidates = async () => {
    if (!selectedFund) {
      onError('กรุณาเลือกกองทุนที่ต้องการตัดลูกหนี้');
      return;
    }
    onError('');
    setLoadingCandidates(true);
    try {
      const data = await fetchNonNhsoCandidates({
        fundKey: selectedFund.key,
        startDate,
        endDate,
        patientType,
        pttypeFilter: pttypeFilter || undefined,
        search: hosxpSearch.trim() || undefined,
      });
      setResult(data);
      setMatchResult(null);
      setMatrixMeta(null);
      setShowUnmatched(false);

      const nextSelected: Record<string, boolean> = {};
      const nextPaid: Record<string, string> = {};
      const nextActions: Record<string, NonNhsoAction> = {};
      const nextReasons: Record<string, string> = {};
      const nextRefs: Record<string, string> = {};
      const nextNotes: Record<string, string> = {};
      const nextDocMeta: Record<string, { count: number; types: string[] }> = {};
      const nextRvpClaims: Record<string, RvpClaimSummary | null> = {};

      for (const item of data.items) {
        nextSelected[item.visit_key] = !item.already_settled && item.mapping_known;
        nextPaid[item.visit_key] = String(
          item.already_settled ? item.already_settled_amount : getEffectiveClaimable(item)
        );
        nextActions[item.visit_key] = 'full';
        nextRefs[item.visit_key] = item.rvp_claim?.rvp_claim_ref || item.rvp_claim?.claim_doc_no || '';
        nextNotes[item.visit_key] = '';
        nextDocMeta[item.visit_key] = {
          count: item.doc_count || 0,
          types: item.doc_types || [],
        };
        nextRvpClaims[item.visit_key] = item.rvp_claim || null;
      }

      setSelectedKeys(nextSelected);
      setPaidAmounts(nextPaid);
      setSettleActions(nextActions);
      setReasons(nextReasons);
      setExternalRefs(nextRefs);
      setItemNotes(nextNotes);
      setVisitDocMeta(nextDocMeta);
      setRvpClaimsByVisit(nextRvpClaims);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ดึงลูกหนี้ค้างรับจาก HOSxP ไม่สำเร็จ');
    } finally {
      setLoadingCandidates(false);
    }
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        HN: '0001234',
        VN: '691218083001',
        AN: '',
        CID: '1100100123456',
        วันที่บริการ: '2026-12-18',
        ยอดรับโอน: 1500,
        เลขที่อ้างอิง: `${selectedFund?.defaultReferencePrefix || 'REF-'}001`,
        หมายเหตุ: 'ตัวอย่างผู้ป่วยนอก (OPD)',
      },
      {
        HN: '0005678',
        VN: '',
        AN: '690012345',
        CID: '1100100654321',
        วันที่บริการ: '18/12/2569',
        ยอดรับโอน: 12500,
        เลขที่อ้างอิง: `${selectedFund?.defaultReferencePrefix || 'REF-'}002`,
        หมายเหตุ: 'ตัวอย่างผู้ป่วยใน (IPD)',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Remittance_Template');
    XLSX.writeFile(wb, `template-remittance-${selectedFund?.key || 'NON_NHSO'}.xlsx`);
  };

  const handleUploadRemittance = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !result) return;
    onError('');

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!buffer) return;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) {
          onError('ไม่พบข้อมูลชีตในไฟล์ Excel');
          return;
        }
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(
          workbook.Sheets[firstSheet],
          { header: 1, defval: '' }
        );
        const extracted = extractRemittanceRowsFromMatrix(matrix);
        setMatrixMeta({
          headerRowIndex: extracted.headerRowIndex,
          skippedFooterRows: extracted.skippedFooterRows,
        });
        const matched = matchRemittanceRows(extracted.rows, result.items);
        setMatchResult(matched);
        setShowUnmatched(matched.unmatchedRows.length > 0);

        const nextSelected = { ...selectedKeys };
        const nextPaid = { ...paidAmounts };
        const nextActions = { ...settleActions };
        const nextReasons = { ...reasons };
        const nextRefs = { ...externalRefs };
        const nextNotes = { ...itemNotes };

        // Reset selection to matched unsettled rows when remittance sheet has at least one match
        const hasAnyMatch = Object.keys(matched.matchedByVisitKey).length > 0;
        if (hasAnyMatch) {
          for (const item of result.items) {
            nextSelected[item.visit_key] = false;
          }
        }

        for (const item of result.items) {
          const hit = matched.matchedByVisitKey[item.visit_key];
          if (!hit) continue;
          if (!item.already_settled && item.mapping_known) {
            nextSelected[item.visit_key] = true;
          }
          nextPaid[item.visit_key] = String(hit.paid_amount);
          if (hit.external_ref) nextRefs[item.visit_key] = hit.external_ref;
          if (hit.note) nextNotes[item.visit_key] = hit.note;
          if (hit.paid_amount < getEffectiveClaimable(item)) {
            nextActions[item.visit_key] = 'writeoff_diff';
            nextReasons[item.visit_key] = nextReasons[item.visit_key] || 'RATE';
          } else {
            nextActions[item.visit_key] = 'full';
          }
        }

        setSelectedKeys(nextSelected);
        setPaidAmounts(nextPaid);
        setSettleActions(nextActions);
        setReasons(nextReasons);
        setExternalRefs(nextRefs);
        setItemNotes(nextNotes);
      } catch (err) {
        onError(err instanceof Error ? err.message : 'ไม่สามารถอ่านไฟล์ Excel ได้');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const filteredItems = useMemo(() => {
    if (!result) return [];
    return result.items.filter((item) => {
      const text = `${item.hn} ${item.vn || ''} ${item.an || ''} ${item.cid || ''} ${item.patient_name} ${item.pttype} ${item.pttype_name}`.toLowerCase();
      if (tableSearch && !text.includes(tableSearch.toLowerCase())) return false;

      if (tableFilter === 'EXCEL_MATCHED' && !matchResult?.matchedByVisitKey[item.visit_key]) return false;
      if (tableFilter === 'SETTLED' && !item.already_settled) return false;
      if (tableFilter === 'UNSETTLED' && item.already_settled) return false;
      if (tableFilter === 'DIFF') {
        const { diff } = computeItemValues(item, paidAmounts, settleActions);
        if (diff === 0) return false;
      }
      return true;
    });
  }, [result, tableSearch, tableFilter, matchResult, paidAmounts, settleActions]);

  const activeSummary = useMemo(() => {
    if (!result) {
      return {
        count: 0,
        claimable: 0,
        received: 0,
        disallowance: 0,
        badDebt: 0,
        overpay: 0,
        partialCount: 0,
      };
    }

    let count = 0;
    let claimable = 0;
    let received = 0;
    let disallowance = 0;
    let badDebt = 0;
    let overpay = 0;
    let partialCount = 0;

    for (const item of result.items) {
      if (!selectedKeys[item.visit_key]) continue;
      count += 1;
      const { paid, action, diff, effectiveClaimable } = computeItemValues(item, paidAmounts, settleActions);
      claimable += effectiveClaimable;
      received += paid;
      if (action === 'partial') {
        partialCount += 1;
      } else if (diff < 0) {
        if (action === 'bad_debt') badDebt += Math.abs(diff);
        else disallowance += Math.abs(diff);
      } else if (diff > 0) {
        overpay += diff;
      }
    }

    return {
      count,
      claimable: Number(claimable.toFixed(2)),
      received: Number(received.toFixed(2)),
      disallowance: Number(disallowance.toFixed(2)),
      badDebt: Number(badDebt.toFixed(2)),
      overpay: Number(overpay.toFixed(2)),
      partialCount,
    };
  }, [result, selectedKeys, paidAmounts, settleActions]);

  const activeJournal = useMemo(() => {
    const debit: Array<{ code: string; name: string; amount: number }> = [
      {
        code: '1101010104.101',
        name: 'เงินฝากธนาคารในงบประมาณ/เงินบำรุง',
        amount: activeSummary.received,
      },
    ];
    if (activeSummary.disallowance > 0) {
      debit.push({
        code: '5103010102.101',
        name: 'ค่ารักษาพยาบาลต่ำกว่าเกณฑ์/ส่วนลดจ่าย',
        amount: activeSummary.disallowance,
      });
    }
    if (activeSummary.badDebt > 0) {
      debit.push({
        code: '5104010101.101',
        name: 'ค่าเผื่อหนี้สงสัยจะสูญ/ตัดจำหน่ายหนี้สูญ',
        amount: activeSummary.badDebt,
      });
    }

    const byDebtor = new Map<string, { name: string; amount: number }>();
    if (result) {
      for (const item of result.items) {
        if (!selectedKeys[item.visit_key]) continue;
        const { paid, action, effectiveClaimable } = computeItemValues(item, paidAmounts, settleActions);
        const arAmount = action === 'partial' ? paid : effectiveClaimable;
        const code = item.debtor_code || '';
        const prev = byDebtor.get(code) || {
          name: item.debtor_name || (code ? 'ลูกหนี้ตาม mapping สิทธิ์' : 'ยังไม่ยืนยันบัญชีลูกหนี้'),
          amount: 0,
        };
        prev.amount = Number((prev.amount + arAmount).toFixed(2));
        byDebtor.set(code, prev);
      }
    }

    const credit: Array<{ code: string; name: string; amount: number }> = [];
    for (const [code, info] of byDebtor) {
      credit.push({ code, name: info.name, amount: info.amount });
    }
    if (activeSummary.overpay > 0) {
      credit.push({
        code: '4301020105.101',
        name: 'รายได้ค่ารักษาพยาบาลสูงกว่าเกณฑ์/เงินชดเชยเพิ่ม',
        amount: activeSummary.overpay,
      });
    }

    const totalDebit = debit.reduce((s, e) => s + e.amount, 0);
    const totalCredit = credit.reduce((s, e) => s + e.amount, 0);
    const isBalanced = Math.abs(totalDebit - totalCredit) < 0.05;

    return { debit, credit, isBalanced };
  }, [activeSummary, result, selectedKeys, paidAmounts, settleActions]);

  const handleToggleSelectAllFiltered = (checked: boolean) => {
    const updated = { ...selectedKeys };
    for (const item of filteredItems) {
      if (!item.already_settled && item.mapping_known) {
        updated[item.visit_key] = checked;
      }
    }
    setSelectedKeys(updated);
  };

  const handleFillFullClaimable = () => {
    if (!result) return;
    const nextPaid = { ...paidAmounts };
    const nextActions = { ...settleActions };
    for (const item of result.items) {
      if (!item.already_settled) {
        nextPaid[item.visit_key] = String(getEffectiveClaimable(item));
        nextActions[item.visit_key] = 'full';
      }
    }
    setPaidAmounts(nextPaid);
    setSettleActions(nextActions);
  };

  const handleSelectExcelMatchedOnly = () => {
    if (!result || !matchResult) return;
    const updated: Record<string, boolean> = {};
    for (const item of result.items) {
      updated[item.visit_key] = Boolean(
        !item.already_settled && item.mapping_known && matchResult.matchedByVisitKey[item.visit_key]
      );
    }
    setSelectedKeys(updated);
  };

  const handleSelectAllUnsettled = () => {
    if (!result) return;
    const updated: Record<string, boolean> = {};
    for (const item of result.items) {
      updated[item.visit_key] = !item.already_settled && item.mapping_known;
    }
    setSelectedKeys(updated);
  };

  const handleDeselectAll = () => {
    if (!result) return;
    const updated: Record<string, boolean> = {};
    for (const item of result.items) {
      updated[item.visit_key] = false;
    }
    setSelectedKeys(updated);
  };

  const handleExportExcel = () => {
    if (!result) return;
    const exportRows = result.items
      .filter((item) => selectedKeys[item.visit_key])
      .map((item, idx) => {
        const { paid, action, diff } = computeItemValues(item, paidAmounts, settleActions);
        const reasonKey = reasons[item.visit_key];
        return {
          ลำดับ: idx + 1,
          กองทุน: selectedFund?.shortName || selectedFundKey,
          ประเภท: item.patient_type,
          วันที่บริการ: item.service_date,
          HN: item.hn,
          'VN/AN': item.vn || item.an || '',
          CID: item.cid || '',
          ชื่อผู้ป่วย: item.patient_name,
          รหัสสิทธิ: item.pttype,
          ชื่อสิทธิ: item.pttype_name,
          รหัสลูกหนี้: item.debtor_code,
          ชื่อบัญชีลูกหนี้: item.debtor_name,
          ค่ารักษารวม: item.total_income,
          ผู้ป่วยชำระเอง: item.patient_paid_amount,
          ส่วนลด: item.discount_amount || 0,
          ยอดตั้งหนี้สุทธิ: item.claimable_amount,
          ยอดรับโอนจริง: paid,
          ผลต่าง: diff,
          การตัดหนี้: action,
          สาเหตุผลต่าง: reasonKey ? varianceReasons[reasonKey]?.label || reasonKey : '',
          เลขที่อ้างอิง: externalRefs[item.visit_key] || '',
          หมายเหตุ: itemNotes[item.visit_key] || '',
        };
      });

    if (exportRows.length === 0) return;
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'NonNHSO_Settlement');
    XLSX.writeFile(wb, `settlement-${selectedFund?.key || 'non-nhso'}-${referenceDocNo || todayIso()}.xlsx`);
  };

  const handleExecuteSettlement = async () => {
    if (!selectedFund || !result || activeSummary.count === 0) {
      onError('กรุณาเลือกรายการที่ต้องการตัดลูกหนี้');
      return;
    }
    const refDoc = referenceDocNo.trim();
    if (!refDoc) {
      onError('กรุณาระบุเลขที่เอกสารอ้างอิง / ใบแจ้งหนี้ / Transfer Advice');
      return;
    }
    const invalidPartial = result.items.find((item) => {
      if (!selectedKeys[item.visit_key]) return false;
      const { paid, action, effectiveClaimable } = computeItemValues(item, paidAmounts, settleActions);
      return action === 'partial' && effectiveClaimable - paid < 0.005;
    });
    if (invalidPartial) {
      onError(
        `${invalidPartial.an || invalidPartial.vn || ''}: ยอดรับบางส่วนต้องน้อยกว่ายอดค้าง ${formatMoney(getEffectiveClaimable(invalidPartial))} บาท หากรับครบหรือรับเกินให้เลือก "รับชำระครบ"`
      );
      return;
    }
    if (
      !window.confirm(
        `ยืนยันบันทึกตัดลูกหนี้ "${selectedFund.shortName}" จำนวน ${activeSummary.count} รายการ ยอดเงินรับจริง ${formatMoney(activeSummary.received)} บาท หรือไม่?`
      )
    ) {
      return;
    }

    onError('');
    setSubmitting(true);
    try {
      const selectedItemsPayload = result.items
        .filter((item) => selectedKeys[item.visit_key])
        .map((item) => {
          const { paid, action } = computeItemValues(item, paidAmounts, settleActions);
          const reasonKey = reasons[item.visit_key];
          const reasonLabel = reasonKey ? varianceReasons[reasonKey]?.label || reasonKey : '';
          const combinedNote = [
            itemNotes[item.visit_key] || '',
            reasonLabel ? `[สาเหตุผลต่าง: ${reasonLabel}]` : '',
          ]
            .filter(Boolean)
            .join(' ');

          return {
            patient_type: item.patient_type,
            vn: item.vn,
            an: item.an,
            claimable_amount: getEffectiveClaimable(item),
            paid_amount: paid,
            settle_action: action,
            external_ref: externalRefs[item.visit_key] || null,
            notes: combinedNote || null,
          };
        });

      const res = await executeNonNhsoSettlement({
        fund_key: selectedFund.key,
        reference_doc_no: refDoc,
        transfer_date: transferDate,
        bank_account: bankAccount,
        notes: batchNotes || undefined,
        items: selectedItemsPayload,
      });

      const uploadFailures: string[] = [];
      if (res.batch_id && queuedTransferFiles.length > 0) {
        for (const qf of queuedTransferFiles) {
          try {
            const base64 = await fileToBase64Content(qf.file);
            await uploadSettlementAttachment({
              scope: 'BATCH',
              settlement_batch_id: res.batch_id,
              fund_key: selectedFund.key,
              doc_type: qf.doc_type,
              doc_label: qf.doc_label,
              original_filename: qf.file.name,
              mime_type: qf.file.type || 'application/octet-stream',
              content_base64: base64,
              notes: qf.notes || null,
            });
          } catch (uploadErr) {
            uploadFailures.push(
              `${qf.file.name}: ${uploadErr instanceof Error ? uploadErr.message : 'อัปโหลดไม่สำเร็จ'}`
            );
          }
        }
        setQueuedTransferFiles([]);
      }

      onSuccessSettlement(res.settlement_no, res.batch_id, Boolean(res.duplicate));
      const problems = [
        res.warning || '',
        uploadFailures.length > 0
          ? `บันทึกตัดลูกหนี้สำเร็จแล้ว (${res.settlement_no}) แต่แนบไฟล์บางรายการไม่สำเร็จ: ${uploadFailures.join(' | ')}`
          : '',
      ].filter(Boolean);
      await handleLoadCandidates();
      if (problems.length > 0) onError(problems.join(' / '));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'บันทึกตัดลูกหนี้กองทุนอื่นไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQueueTransferFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const docDef = TRANSFER_PROOF_DOC_TYPES.find((d) => d.code === queuedDocType);
    const additions = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      doc_type: queuedDocType,
      doc_label: docDef?.label || queuedDocType,
      notes: queuedDocNotes.trim(),
    }));
    setQueuedTransferFiles((prev) => [...prev, ...additions]);
    setQueuedDocNotes('');
  };

  const handleOpenVisitDocs = (item: NonNhsoCandidateItem) => {
    if (!selectedFund) return;
    setDocModalVisitKey(item.visit_key);
    setDocModalTarget({
      mode: 'VISIT',
      title: `${item.patient_name || item.hn} (${item.patient_type} ${item.vn || item.an})`,
      subtitle: `${selectedFund.icon} ${selectedFund.name} | วันที่บริการ ${item.service_date} | HN ${item.hn}`,
      fundKey: selectedFund.key,
      patientType: item.patient_type,
      vn: item.vn,
      an: item.an,
      hn: item.hn,
      checklist: selectedFund.doc_checklist,
    });
  };

  const handleVisitDocsChanged = useCallback(
    (records: SettlementAttachmentRecord[]) => {
      if (!docModalVisitKey) return;
      setVisitDocMeta((prev) => ({
        ...prev,
        [docModalVisitKey]: {
          count: records.length,
          types: Array.from(new Set(records.map((r) => r.doc_type))),
        },
      }));
    },
    [docModalVisitKey]
  );

  const handleRvpClaimSaved = useCallback((saved: RvpClaimRequestRecord) => {
    const visitKey = `${saved.patient_type}:${saved.patient_type === 'IPD' ? (saved.an || '') : (saved.vn || '')}`;
    setRvpClaimsByVisit((prev) => ({ ...prev, [visitKey]: saved }));
    setExternalRefs((prev) => {
      if (prev[visitKey]) return prev;
      return { ...prev, [visitKey]: saved.rvp_claim_ref || saved.claim_doc_no };
    });
  }, []);

  const handleApplyRvpClaimToSettlement = useCallback(
    (saved: RvpClaimRequestRecord) => {
      const visitKey = `${saved.patient_type}:${saved.patient_type === 'IPD' ? (saved.an || '') : (saved.vn || '')}`;
      setRvpClaimsByVisit((prev) => ({ ...prev, [visitKey]: saved }));
      const targetItem = result?.items.find((it) => it.visit_key === visitKey);
      if (targetItem && !targetItem.already_settled) {
        const remaining = getEffectiveClaimable(targetItem);
        const applyAmt = saved.approved_amount ?? saved.requested_amount;
        if (applyAmt > 0) {
          setPaidAmounts((prev) => ({ ...prev, [visitKey]: String(applyAmt) }));
          setSettleActions((prev) => ({
            ...prev,
            [visitKey]: applyAmt < remaining - 0.01 ? 'partial' : 'full',
          }));
        }
        setSelectedKeys((prev) => ({ ...prev, [visitKey]: true }));
      }
      setExternalRefs((prev) => ({
        ...prev,
        [visitKey]: saved.rvp_claim_ref || saved.claim_doc_no,
      }));
      setRvpModalVisit(null);
    },
    [result]
  );

  return (
    <div>
      {/* Fund Picker Card */}
      <div className="settlement-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.85rem' }}>
          <h2 className="settlement-card-title" style={{ marginBottom: 0 }}>
            <span>🏦</span> 1. เลือกกองทุน / สิทธินอก สปสช. ที่ต้องการตัดลูกหนี้
          </h2>
          <button
            type="button"
            className="btn-secondary"
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
            onClick={() => {
              window.sessionStorage.setItem('settings_target_tab', 'advanced');
              window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'settings' } }));
            }}
          >
            ⚙️ ตั้งค่าผังบัญชีสิทธิ HOSxP
          </button>
        </div>

        {loadingFunds ? (
          <p style={{ color: '#64748b' }}>กำลังโหลดรายการกองทุน...</p>
        ) : (
          <div className="fund-picker-grid">
            {funds.map((fund) => {
              const isActive = selectedFund?.key === fund.key;
              return (
                <button
                  key={fund.key}
                  type="button"
                  className={`fund-card ${isActive ? 'is-active' : ''}`}
                  onClick={() => handleSelectFund(fund.key)}
                >
                  <div className="fund-card-top">
                    <span className="fund-card-title">
                      <span>{fund.icon}</span>
                      <span>{fund.shortName}</span>
                    </span>
                    <span className={`fund-card-count ${fund.mapped_pttypes.length > 0 ? 'has-map' : ''}`}>
                      {fund.mapped_pttypes.length} สิทธิ
                    </span>
                  </div>
                  <div className="fund-card-sub">{fund.name}</div>
                  <div className="fund-card-codes">
                    บัญชี: {fund.debtorCodes.slice(0, 2).join(', ')}
                    {fund.debtorCodes.length > 2 ? ` (+${fund.debtorCodes.length - 2})` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {selectedFund && (
          <div className="fund-info-banner">
            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.92rem' }}>
              {selectedFund.icon} {selectedFund.name}
            </div>
            <div style={{ fontSize: '0.84rem', color: '#334155' }}>{selectedFund.description}</div>
            <div style={{ fontSize: '0.82rem', color: '#0369a1' }}>
              <strong>ช่องทางเบิก/เอกสารอ้างอิง:</strong> {selectedFund.claimChannel}
            </div>
            {selectedFund.mapped_pttypes.length > 0 ? (
              <div className="fund-pttype-chips">
                {selectedFund.mapped_pttypes.map((pt) => (
                  <span key={pt.hosxp_code} className="fund-pttype-chip" title={`OPD: ${pt.debtor_opd || '-'} | IPD: ${pt.debtor_ipd || '-'}`}>
                    <strong>{pt.hosxp_code}</strong>: {pt.hosxp_name}
                  </span>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: '0.82rem', color: '#b45309', fontWeight: 600 }}>
                ⚠️ ยังไม่มีรหัสสิทธิ (pttype) ของ HOSxP ที่ผูกกับผังบัญชีลูกหนี้กองทุนนี้ กรุณาตั้งค่าที่หน้า “ตั้งค่าผังบัญชีสิทธิ HOSxP”
              </div>
            )}
          </div>
        )}

        {/* Search & Payment Metadata Form */}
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
            <label className="settlement-label">ประเภทผู้ป่วย</label>
            <select
              className="settlement-select"
              value={patientType}
              onChange={(e) => setPatientType(e.target.value as 'ALL' | 'OPD' | 'IPD')}
            >
              <option value="ALL">ทั้งหมด (OPD + IPD)</option>
              <option value="OPD">เฉพาะผู้ป่วยนอก (OPD)</option>
              <option value="IPD">เฉพาะผู้ป่วยใน (IPD)</option>
            </select>
          </div>

          <div className="settlement-field">
            <label className="settlement-label">กรองเฉพาะรหัสสิทธิ (pttype)</label>
            <select
              className="settlement-select"
              value={pttypeFilter}
              onChange={(e) => setPttypeFilter(e.target.value)}
            >
              <option value="">ทุกสิทธิในกองทุนนี้ ({selectedFund?.mapped_pttypes.length || 0})</option>
              {selectedFund?.mapped_pttypes.map((pt) => (
                <option key={pt.hosxp_code} value={pt.hosxp_code}>
                  {pt.hosxp_code} — {pt.hosxp_name}
                </option>
              ))}
            </select>
          </div>

          <div className="settlement-field">
            <label className="settlement-label">ค้นหาเบื้องต้นใน HOSxP (ถ้ามี)</label>
            <input
              type="text"
              className="settlement-input"
              placeholder="HN / VN / AN / เลขบัตร / ชื่อ"
              value={hosxpSearch}
              onChange={(e) => setHosxpSearch(e.target.value)}
            />
          </div>

          <div className="settlement-field">
            <label className="settlement-label">เลขที่เอกสารอ้างอิง / ใบโอน / ใบแจ้งหนี้</label>
            <input
              type="text"
              className="settlement-input"
              placeholder="เช่น RVP-202612-001"
              value={referenceDocNo}
              onChange={(e) => setReferenceDocNo(e.target.value)}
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
            <label className="settlement-label">หมายเหตุชุดใบสำคัญ</label>
            <input
              type="text"
              className="settlement-input"
              placeholder="เช่น รับเงินเคลม พ.ร.บ. งวด ธ.ค."
              value={batchNotes}
              onChange={(e) => setBatchNotes(e.target.value)}
            />
          </div>

          <div className="settlement-field" style={{ alignSelf: 'flex-end' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={handleLoadCandidates}
              disabled={loadingCandidates || !selectedFund}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <span>🔍</span> {loadingCandidates ? 'กำลังดึงจาก HOSxP...' : 'ดึงลูกหนี้ค้างรับจาก HOSxP'}
            </button>
          </div>
        </div>

        {/* Batch Transfer Proof Attachment Box */}
        <div className="transfer-proof-box">
          <div className="transfer-proof-header">
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a' }}>
                📎 แนบไฟล์หลักฐานยืนยันการโอนเงินประกอบชุดใบสำคัญ (สลิป / หนังสือแจ้งโอน / สำเนาเช็ค)
              </div>
              <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                ไฟล์ที่เลือกไว้จะถูกอัปโหลดและผูกกับเลขที่ใบสำคัญ (STL) อัตโนมัติเมื่อกดยืนยันบันทึกตัดลูกหนี้ (รองรับ PDF, JPG, PNG, Excel สูงสุด 15 MB/ไฟล์)
              </div>
            </div>
            <span className="payer-pill" style={{ background: '#f1f5f9', color: '#334155' }}>
              รอแนบ {queuedTransferFiles.length} ไฟล์
            </span>
          </div>

          <div className="doc-upload-bar" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
            <div className="settlement-field" style={{ flex: '1 1 220px' }}>
              <label className="settlement-label">ประเภทหลักฐานการโอน</label>
              <select
                className="settlement-select"
                value={queuedDocType}
                onChange={(e) => setQueuedDocType(e.target.value)}
              >
                {TRANSFER_PROOF_DOC_TYPES.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="settlement-field" style={{ flex: '1 1 200px' }}>
              <label className="settlement-label">หมายเหตุไฟล์โอน (ถ้ามี)</label>
              <input
                type="text"
                className="settlement-input"
                placeholder="เช่น เลขอ้างอิงสลิป / เลขที่เช็ค"
                value={queuedDocNotes}
                onChange={(e) => setQueuedDocNotes(e.target.value)}
              />
            </div>
            <div style={{ alignSelf: 'flex-end' }}>
              <label className="btn-secondary" style={{ cursor: 'pointer', padding: '0.52rem 0.95rem', fontSize: '0.84rem' }}>
                <span>📎</span> เลือกไฟล์หลักฐานการโอน
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv"
                  onChange={handleQueueTransferFiles}
                  style={{ display: 'none' }}
                />
              </label>
            </div>
          </div>

          {queuedTransferFiles.length > 0 && (
            <div className="queued-files-list">
              {queuedTransferFiles.map((qf) => (
                <div key={qf.id} className="queued-file-chip">
                  <span>📄</span>
                  <span style={{ fontWeight: 600 }}>{qf.file.name}</span>
                  <span style={{ color: '#0369a1', fontSize: '0.74rem' }}>({qf.doc_label})</span>
                  {qf.notes && <span style={{ color: '#64748b', fontSize: '0.74rem' }}>— {qf.notes}</span>}
                  <button
                    type="button"
                    className="queued-file-remove"
                    onClick={() =>
                      setQueuedTransferFiles((prev) => prev.filter((item) => item.id !== qf.id))
                    }
                    title="นำไฟล์นี้ออก"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Warning if fund has no mapped pttype */}
      {result?.unmapped_notice && (
        <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#92400e', padding: '0.85rem 1rem', borderRadius: 10, marginBottom: '1.25rem' }}>
          ⚠️ {result.unmapped_notice}
        </div>
      )}

      {result && !result.unmapped_notice && (
        <>
          {/* Step 2: Excel/CSV Remittance Auto-Match Bar */}
          <div className="remittance-bar">
            <div className="remittance-bar-header">
              <div>
                <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.95rem' }}>
                  📑 2. จับคู่อัตโนมัติจากไฟล์จ่ายเงิน / Statement Excel-CSV (ไม่บังคับ)
                </div>
                <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: '0.15rem' }}>
                  รองรับไฟล์รายงานจ่ายเงินจาก บริษัทกลางฯ (RVP), ประกันสังคม (SSOP/ทันตกรรม), กรมบัญชีกลาง, บริษัทประกัน หรือทะเบียนวางบิล (จับคู่ด้วย VN/AN, HN+วันที่, CID+วันที่ ทั้ง พ.ศ. และ ค.ศ.)
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem' }}
                  onClick={handleDownloadTemplate}
                >
                  <span>📥</span> ดาวน์โหลดไฟล์ต้นแบบ Excel
                </button>
                <label className="btn-primary" style={{ padding: '0.45rem 0.95rem', fontSize: '0.82rem', cursor: 'pointer' }}>
                  <span>📤</span> อัปโหลด Excel / CSV จับคู่ยอดจ่าย
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleUploadRemittance}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            </div>

            {matchResult && (
              <>
                <div className="remittance-summary-pills">
                  <span style={{ fontSize: '0.82rem', fontWeight: 600, color: '#334155' }}>
                    ผลจับคู่ ({matchResult.summary.totalRows} แถว
                    {matrixMeta ? ` | หัวตารางแถว #${matrixMeta.headerRowIndex + 1}` : ''}
                    {matrixMeta && matrixMeta.skippedFooterRows > 0
                      ? ` | ข้ามแถวรวม ${matrixMeta.skippedFooterRows} แถว`
                      : ''}
                    ):
                  </span>
                  <span className="remittance-pill exact">
                    🟢 Exact (VN/AN): {matchResult.summary.exactCount}
                  </span>
                  <span className="remittance-pill strong">
                    🟡 Strong (HN/CID+วัน): {matchResult.summary.strongCount}
                  </span>
                  <span className="remittance-pill weak">
                    🟠 Weak: {matchResult.summary.weakCount}
                  </span>
                  <span className="remittance-pill unmatched">
                    ❌ ไม่พบคู่: {matchResult.summary.unmatchedCount}
                  </span>
                  <span className="remittance-pill amount">
                    💰 ยอดเงินที่จับคู่ได้: {formatMoney(matchResult.summary.totalMatchedAmount)} บ.
                  </span>
                  {matchResult.unmatchedRows.length > 0 && (
                    <button
                      type="button"
                      className="helper-btn"
                      onClick={() => setShowUnmatched((prev) => !prev)}
                    >
                      {showUnmatched ? 'ซ่อนรายการที่ไม่พบคู่' : `ดูรายการที่ไม่พบคู่ (${matchResult.unmatchedRows.length})`}
                    </button>
                  )}
                </div>

                {showUnmatched && matchResult.unmatchedRows.length > 0 && (
                  <div className="settlement-table-wrapper" style={{ marginTop: '0.75rem', marginBottom: 0, maxHeight: '240px', overflowY: 'auto' }}>
                    <table className="settlement-table">
                      <thead>
                        <tr>
                          <th>แถว Excel</th>
                          <th>VN / AN</th>
                          <th>HN / CID</th>
                          <th>วันที่บริการ</th>
                          <th style={{ textAlign: 'right' }}>ยอดรับโอน</th>
                          <th>เลขที่อ้างอิง</th>
                          <th>สาเหตุที่ไม่พบคู่</th>
                        </tr>
                      </thead>
                      <tbody>
                        {matchResult.unmatchedRows.map((u) => (
                          <tr key={u.row_index}>
                            <td>#{u.row_index}</td>
                            <td style={{ fontFamily: 'monospace' }}>{u.vn || u.an || '-'}</td>
                            <td style={{ fontFamily: 'monospace' }}>{u.hn || u.cid || '-'}</td>
                            <td>{u.service_date || '-'}</td>
                            <td style={{ textAlign: 'right' }}>{formatMoney(u.paid_amount)}</td>
                            <td>{u.external_ref || '-'}</td>
                            <td style={{ color: '#b91c1c' }}>{u.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Step 3: Summary Metrics */}
          <div className="settlement-metrics-grid">
            <div className="metric-card accent-blue">
              <div className="metric-label">ยอดตั้งลูกหนี้ที่เลือก</div>
              <div className="metric-value">
                {formatMoney(activeSummary.claimable)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">
                เลือก {activeSummary.count} จาก {result.total_cases} รายการ (ยังไม่ตัด {result.unsettled_cases})
              </div>
            </div>
            <div className="metric-card accent-green">
              <div className="metric-label">ยอดเงินรับโอนจริง</div>
              <div className="metric-value">
                {formatMoney(activeSummary.received)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">โอนเข้าบัญชีเงินบำรุง</div>
            </div>
            <div className="metric-card accent-red">
              <div className="metric-label">ตัดจ่ายต่ำกว่าเกณฑ์ / หนี้สูญ</div>
              <div className="metric-value">
                {formatMoney(activeSummary.disallowance + activeSummary.badDebt)}{' '}
                <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">
                ต่ำกว่าเกณฑ์ {formatMoney(activeSummary.disallowance)} | หนี้สูญ {formatMoney(activeSummary.badDebt)}
              </div>
            </div>
            <div className="metric-card accent-purple">
              <div className="metric-label">ยอดชดเชยสูงกว่าตั้งหนี้</div>
              <div className="metric-value">
                {formatMoney(activeSummary.overpay)} <span style={{ fontSize: '0.8rem' }}>บาท</span>
              </div>
              <div className="metric-sub">รับรู้รายได้เพิ่มเติม</div>
            </div>
            <div className="metric-card accent-amber">
              <div className="metric-label">รับชำระบางส่วน (Partial)</div>
              <div className="metric-value">
                {activeSummary.partialCount} <span style={{ fontSize: '0.8rem' }}>เคส</span>
              </div>
              <div className="metric-sub">ยอดคงเหลือยังค้างในบัญชีลูกหนี้</div>
            </div>
          </div>

          {/* Step 4: Live GFMIS GL Journal Preview */}
          <div className="journal-preview-card">
            <div className="journal-header">
              <span style={{ fontWeight: 700, fontSize: '0.95rem', color: '#1e293b' }}>
                📊 3. พรีวิวการลงบัญชีแยกประเภท (GL Journal Entry - ผังบัญชีมาตรฐาน 54 บัญชี สธ.)
              </span>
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
                  <th style={{ width: '20%' }}>รหัสบัญชี</th>
                  <th style={{ width: '48%' }}>ชื่อบัญชีตามผังมาตรฐาน สธ.</th>
                  <th style={{ width: '20%', textAlign: 'right' }}>จำนวนเงิน (บาท)</th>
                </tr>
              </thead>
              <tbody>
                {activeJournal.debit.map((d, idx) => (
                  <tr key={`dr-${idx}`}>
                    <td style={{ fontWeight: 700, color: '#0284c7' }}>เดบิต (Dr.)</td>
                    <td style={{ fontFamily: 'monospace' }}>{d.code}</td>
                    <td>{d.name}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(d.amount)}</td>
                  </tr>
                ))}
                {activeJournal.credit.map((c, idx) => (
                  <tr key={`cr-${idx}`}>
                    <td style={{ fontWeight: 700, color: '#16a34a', paddingLeft: '1.5rem' }}>เครดิต (Cr.)</td>
                    <td style={{ fontFamily: 'monospace' }}>{c.code}</td>
                    <td style={{ paddingLeft: '1.5rem' }}>{c.name}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Step 5: Interactive Reconciliation Table */}
          <div className="settlement-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="settlement-input"
                  placeholder="กรองในตาราง HN / VN / AN / ชื่อ..."
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  style={{ width: '240px' }}
                />
                <select
                  className="settlement-select"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value as typeof tableFilter)}
                >
                  <option value="ALL">📋 ทุกรายการ ({result.items.length})</option>
                  {matchResult && (
                    <option value="EXCEL_MATCHED">
                      📑 เฉพาะที่จับคู่ Excel ({Object.keys(matchResult.matchedByVisitKey).length})
                    </option>
                  )}
                  <option value="UNSETTLED">📄 ยังไม่เคยตัดบัญชี ({result.unsettled_cases})</option>
                  <option value="SETTLED">⚠️ ตัดบัญชีแล้ว ({result.total_cases - result.unsettled_cases})</option>
                  <option value="DIFF">⚖️ มียอดผลต่าง (ขาด/เกิน)</option>
                </select>
                <span style={{ fontSize: '0.84rem', color: '#64748b' }}>
                  แสดง {filteredItems.length} จาก {result.items.length} รายการ
                </span>
              </div>

              <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleExportExcel}
                  disabled={activeSummary.count === 0}
                >
                  <span>📊</span> ส่งออก Excel
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleExecuteSettlement}
                  disabled={submitting || activeSummary.count === 0 || !activeJournal.isBalanced}
                >
                  <span>💾</span>{' '}
                  {submitting
                    ? 'กำลังบันทึก...'
                    : `ยืนยันบันทึกตัดลูกหนี้ (${activeSummary.count} รายการ)`}
                </button>
              </div>
            </div>

            <div className="selection-helpers">
              <span style={{ fontWeight: 600, color: '#475569' }}>เครื่องมือช่วยจัดการ:</span>
              <button type="button" className="helper-btn" onClick={handleFillFullClaimable}>
                💵 ตั้งยอดรับโอน = ตั้งหนี้ (เต็มจำนวน)
              </button>
              {matchResult && (
                <button type="button" className="helper-btn" onClick={handleSelectExcelMatchedOnly}>
                  📑 เลือกเฉพาะที่จับคู่ Excel ({Object.keys(matchResult.matchedByVisitKey).length})
                </button>
              )}
              <button type="button" className="helper-btn" onClick={handleSelectAllUnsettled}>
                ✅ เลือกทั้งหมดที่ยังไม่ตัด ({result.unsettled_cases})
              </button>
              <button type="button" className="helper-btn" onClick={handleDeselectAll}>
                ❌ ไม่เลือกทั้งหมด
              </button>
            </div>

            {result.items.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
                ไม่พบลูกหนี้ค้างรับใน HOSxP สำหรับกองทุนและช่วงวันที่ที่เลือก
              </div>
            ) : (
              <div className="settlement-table-wrapper">
                <table className="settlement-table">
                  <thead>
                    <tr>
                      <th style={{ width: '40px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={
                            filteredItems.filter((i) => !i.already_settled && i.mapping_known).length > 0 &&
                            filteredItems
                              .filter((i) => !i.already_settled && i.mapping_known)
                              .every((i) => selectedKeys[i.visit_key])
                          }
                          onChange={(e) => handleToggleSelectAllFiltered(e.target.checked)}
                        />
                      </th>
                      <th>สถานะ / จับคู่</th>
                      <th>ประเภท</th>
                      <th>วันที่บริการ</th>
                      <th>HN / CID</th>
                      <th>VN / AN</th>
                      <th>ชื่อผู้ป่วย</th>
                      <th>สิทธิ (pttype)</th>
                      <th>รหัสลูกหนี้</th>
                      <th style={{ textAlign: 'right' }}>ค่ารักษา / ชำระเอง</th>
                      <th style={{ textAlign: 'right' }}>ยอดตั้งหนี้สุทธิ</th>
                      <th style={{ textAlign: 'right' }}>ยอดรับโอนจริง</th>
                      <th style={{ textAlign: 'right' }}>ผลต่าง</th>
                      <th>การตัดหนี้</th>
                      <th>สาเหตุผลต่าง</th>
                      {selectedFund?.key === 'ACT_RVP' && <th>แบบฟอร์ม พ.ร.บ.</th>}
                      <th>เอกสารขอเบิก</th>
                      <th>เลขอ้างอิง / หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const isSettled = item.already_settled;
                      const isSelected = Boolean(selectedKeys[item.visit_key]);
                      const excelMatch = matchResult?.matchedByVisitKey[item.visit_key];
                      const { paid, action, diff, effectiveClaimable } = computeItemValues(item, paidAmounts, settleActions);

                      return (
                        <tr
                          key={item.visit_key}
                          style={{
                            opacity: isSettled ? 0.62 : isSelected ? 1 : 0.5,
                            background: isSettled ? '#f8fafc' : undefined,
                          }}
                        >
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              disabled={isSettled || !item.mapping_known}
                              checked={isSelected}
                              onChange={(e) =>
                                setSelectedKeys({
                                  ...selectedKeys,
                                  [item.visit_key]: e.target.checked,
                                })
                              }
                              title={
                                isSettled
                                  ? `ตัดบัญชีแล้วใน ${item.settled_no}`
                                  : !item.mapping_known
                                    ? 'ยังไม่พบรหัสบัญชีลูกหนี้/รายได้'
                                    : ''
                              }
                            />
                          </td>
                          <td>
                            {isSettled ? (
                              <span className="badge-match-settled" title={`ตัดแล้ว: ${item.settled_no || ''}`}>
                                ⚠️ ตัดแล้ว ({item.settled_no || 'STL'})
                              </span>
                            ) : excelMatch?.match_level === 'exact' ? (
                              <span className="badge-match-exact">🟢 Excel ตรงเป๊ะ</span>
                            ) : excelMatch?.match_level === 'strong' ? (
                              <span className="badge-match-strong">🟡 Excel เชื่อถือได้</span>
                            ) : excelMatch?.match_level === 'weak' ? (
                              <span className="badge-match-weak">🟠 Excel เฝ้าระวัง</span>
                            ) : item.partial_settled ? (
                              <span className="badge-match-strong" title={`รับบางส่วนแล้วใน ${item.settled_no || ''}`}>
                                ⏳ รับบางส่วน ({item.settled_no || 'งวด 1'})
                              </span>
                            ) : (
                              <span
                                style={{
                                  fontSize: '0.75rem',
                                  fontWeight: 600,
                                  color: '#0369a1',
                                  background: '#e0f2fe',
                                  padding: '0.18rem 0.5rem',
                                  borderRadius: 6,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                📋 HIS ค้างรับ
                              </span>
                            )}
                          </td>
                          <td>
                            <span
                              style={{
                                padding: '2px 6px',
                                borderRadius: 4,
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                background: item.patient_type === 'IPD' ? '#ede9fe' : '#e0f2fe',
                                color: item.patient_type === 'IPD' ? '#6d28d9' : '#0369a1',
                              }}
                            >
                              {item.patient_type}
                            </span>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{item.service_date}</td>
                          <td style={{ fontFamily: 'monospace' }}>
                            {item.hn}
                            {item.cid && (
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{item.cid}</div>
                            )}
                          </td>
                          <td style={{ fontFamily: 'monospace' }}>{item.vn || item.an || '-'}</td>
                          <td>
                            <div>{item.patient_name || '-'}</div>
                            {item.advisory_note && (
                              <span className="advisory-badge">⚠️ {item.advisory_note}</span>
                            )}
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{item.pttype}</div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', maxWidth: '170px' }}>
                              {item.pttype_name}
                            </div>
                          </td>
                          <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }} title={item.debtor_name}>
                            {item.debtor_code || <span style={{ color: '#dc2626' }}>ไม่พบผัง</span>}
                          </td>
                          <td style={{ textAlign: 'right', fontSize: '0.78rem', color: '#475569' }}>
                            <div>{formatMoney(item.total_income)}</div>
                            {item.patient_paid_amount > 0 && (
                              <div style={{ color: '#0369a1' }}>-{formatMoney(item.patient_paid_amount)}</div>
                            )}
                            {(item.discount_amount || 0) > 0 && (
                              <div style={{ color: '#b45309' }}>ส่วนลด -{formatMoney(item.discount_amount || 0)}</div>
                            )}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>
                            <div>{formatMoney(effectiveClaimable)}</div>
                            {item.partial_settled && (
                              <div style={{ fontSize: '0.72rem', color: '#b45309' }}>
                                เดิม {formatMoney(item.claimable_amount)} | ชำระแล้ว {formatMoney(item.already_settled_amount)}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="paid-amount-input"
                              disabled={isSettled}
                              value={paidAmounts[item.visit_key] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPaidAmounts({ ...paidAmounts, [item.visit_key]: val });
                                const num = Number(val);
                                if (Number.isFinite(num) && action === 'full' && num < effectiveClaimable) {
                                  setSettleActions({ ...settleActions, [item.visit_key]: 'writeoff_diff' });
                                  if (!reasons[item.visit_key]) {
                                    setReasons({ ...reasons, [item.visit_key]: 'RATE' });
                                  }
                                }
                              }}
                            />
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {action === 'partial' ? (
                              <span
                                className="badge-diff-pos"
                                title={`คงค้างในบัญชีลูกหนี้ ${formatMoney(Math.max(effectiveClaimable - paid, 0))} บ.`}
                              >
                                ค้าง {formatMoney(Math.max(effectiveClaimable - paid, 0))}
                              </span>
                            ) : diff === 0 ? (
                              <span className="badge-diff-zero">0.00</span>
                            ) : diff < 0 ? (
                              <span className="badge-diff-neg">{formatMoney(diff)}</span>
                            ) : (
                              <span className="badge-diff-pos">+{formatMoney(diff)}</span>
                            )}
                          </td>
                          <td>
                            <select
                              className="settlement-select"
                              style={{ padding: '0.25rem 0.4rem', fontSize: '0.78rem' }}
                              disabled={isSettled}
                              value={action}
                              onChange={(e) =>
                                setSettleActions({
                                  ...settleActions,
                                  [item.visit_key]: e.target.value as NonNhsoAction,
                                })
                              }
                            >
                              <option value="full">รับชำระครบ (Full)</option>
                              <option value="writeoff_diff">ตัดส่วนต่าง (ต่ำกว่าเกณฑ์)</option>
                              <option value="partial">รับบางส่วน (Partial)</option>
                              <option value="bad_debt">ตัดหนี้สูญ (Bad Debt)</option>
                            </select>
                          </td>
                          <td>
                            {diff !== 0 && action !== 'partial' ? (
                              <select
                                className="settlement-select"
                                style={{ padding: '0.22rem 0.35rem', fontSize: '0.75rem', maxWidth: '165px' }}
                                disabled={isSettled}
                                value={reasons[item.visit_key] || 'RATE'}
                                onChange={(e) =>
                                  setReasons({ ...reasons, [item.visit_key]: e.target.value })
                                }
                              >
                                {Object.entries(varianceReasons).map(([k, info]) => (
                                  <option key={k} value={k} title={info.desc}>
                                    {info.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>-</span>
                            )}
                          </td>
                          {selectedFund?.key === 'ACT_RVP' && (
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {(() => {
                                const claim =
                                  rvpClaimsByVisit[item.visit_key] !== undefined
                                    ? rvpClaimsByVisit[item.visit_key]
                                    : item.rvp_claim || null;
                                const statusLabel =
                                  claim?.status === 'SETTLED'
                                    ? 'ตัดหนี้ครบ'
                                    : claim?.status === 'PARTIAL_SETTLED'
                                      ? 'ตัดบางส่วน'
                                      : claim?.status === 'SUBMITTED'
                                        ? 'ส่งเบิกแล้ว'
                                        : claim?.status === 'DRAFT'
                                          ? 'ร่างเอกสาร'
                                          : 'สร้างแบบฟอร์ม';
                                const btnClass = claim
                                  ? claim.status === 'SETTLED'
                                    ? 'is-settled'
                                    : claim.status === 'SUBMITTED' || claim.status === 'PARTIAL_SETTLED'
                                      ? 'is-submitted'
                                      : 'is-draft'
                                  : '';
                                return (
                                  <button
                                    type="button"
                                    className={`rvp-claim-btn ${btnClass}`}
                                    onClick={() => setRvpModalVisit(item)}
                                    title={
                                      claim
                                        ? `เลขที่ ${claim.claim_doc_no} | ขอเบิก ${claim.requested_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`
                                        : 'คลิกเพื่อสร้างแบบฟอร์มขอเบิก พ.ร.บ. รายบุคคลจากข้อมูล HOSxP'
                                    }
                                  >
                                    <span>{claim ? '📋' : '➕'}</span>
                                    <span>
                                      {claim ? `${claim.claim_doc_no} (${statusLabel})` : 'สร้างแบบฟอร์ม พ.ร.บ.'}
                                    </span>
                                  </button>
                                );
                              })()}
                            </td>
                          )}
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {(() => {
                              const meta = visitDocMeta[item.visit_key] || {
                                count: item.doc_count || 0,
                                types: item.doc_types || [],
                              };
                              const reqDocs = (selectedFund?.doc_checklist || []).filter((c) => c.required);
                              const doneReq = reqDocs.filter((c) => meta.types.includes(c.code)).length;
                              const isComplete = reqDocs.length > 0 && doneReq === reqDocs.length;
                              return (
                                <button
                                  type="button"
                                  className={`doc-trigger-btn ${isComplete ? 'is-complete' : meta.count > 0 ? 'has-files' : ''}`}
                                  onClick={() => handleOpenVisitDocs(item)}
                                  title={
                                    reqDocs.length > 0
                                      ? `แนบเอกสารบังคับแล้ว ${doneReq}/${reqDocs.length} หมวด (รวม ${meta.count} ไฟล์)`
                                      : `แนบเอกสารขอเบิกแล้ว ${meta.count} ไฟล์`
                                  }
                                >
                                  <span>{isComplete ? '✅' : '📁'}</span>
                                  <span>
                                    {reqDocs.length > 0
                                      ? `เอกสาร (${doneReq}/${reqDocs.length})`
                                      : `เอกสาร (${meta.count})`}
                                  </span>
                                </button>
                              );
                            })()}
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '140px' }}>
                              <input
                                type="text"
                                className="settlement-input"
                                style={{ padding: '0.22rem 0.45rem', fontSize: '0.75rem' }}
                                placeholder="เลขเคลม/ใบเสร็จ"
                                disabled={isSettled}
                                value={externalRefs[item.visit_key] || ''}
                                onChange={(e) =>
                                  setExternalRefs({ ...externalRefs, [item.visit_key]: e.target.value })
                                }
                              />
                              <input
                                type="text"
                                className="settlement-input"
                                style={{ padding: '0.22rem 0.45rem', fontSize: '0.75rem' }}
                                placeholder="หมายเหตุ"
                                disabled={isSettled}
                                value={itemNotes[item.visit_key] || ''}
                                onChange={(e) =>
                                  setItemNotes({ ...itemNotes, [item.visit_key]: e.target.value })
                                }
                              />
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
        </>
      )}

      <ClaimDocumentsModal
        open={Boolean(docModalTarget)}
        target={docModalTarget}
        onClose={() => {
          setDocModalTarget(null);
          setDocModalVisitKey(null);
          if (rvpReturnVisit) {
            setRvpModalVisit(rvpReturnVisit);
            setRvpReturnVisit(null);
          }
        }}
        onChanged={handleVisitDocsChanged}
      />

      <RvpClaimFormModal
        open={Boolean(rvpModalVisit)}
        visit={rvpModalVisit}
        onClose={() => setRvpModalVisit(null)}
        onSaved={handleRvpClaimSaved}
        onApplyToSettlement={handleApplyRvpClaimToSettlement}
        onOpenClaimDocs={() => {
          const current = rvpModalVisit;
          if (!current) return;
          setRvpReturnVisit(current);
          setRvpModalVisit(null);
          handleOpenVisitDocs(current);
        }}
      />
    </div>
  );
};
