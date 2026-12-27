import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import './ReceivableAdjustmentPage.css';

type PatientScope = 'ALL' | 'OPD' | 'IPD';
type ChangeType = 'RIGHT_CHANGE' | 'AMOUNT_CHANGE' | 'BOTH_CHANGE' | 'LATE_ADD' | 'REMOVED';

interface PostingPeriod {
  id: number;
  period_code: string;
  period_label: string;
  start_date: string;
  end_date: string;
  patient_scope: PatientScope;
  total_cases: number;
  opd_cases: number;
  ipd_cases: number;
  total_income: number;
  total_paid: number;
  total_net_debt: number;
  status: 'LOCKED' | 'CANCELLED';
  notes: string | null;
  created_by: string;
  created_at: string;
}

interface SnapshotItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string;
  pttype_name: string;
  debtor_code: string;
  debtor_name: string;
  total_income: number;
  paid_amount: number;
  net_debt: number;
}

interface ChangeItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  change_type: ChangeType;
  old_pttype: string | null;
  old_pttype_name: string | null;
  old_debtor_code: string | null;
  old_debtor_name: string | null;
  old_total_income: number;
  old_paid_amount: number;
  old_net_debt: number;
  new_pttype: string | null;
  new_pttype_name: string | null;
  new_debtor_code: string | null;
  new_debtor_name: string | null;
  new_total_income: number;
  new_paid_amount: number;
  new_net_debt: number;
  diff_amount: number;
  reason?: string | null;
}

interface AccountSummaryRow {
  debtor_code: string;
  debtor_name: string;
  decrease_cases: number;
  decrease_amount: number;
  increase_cases: number;
  increase_amount: number;
  net_change: number;
}

interface AdjustmentMemo {
  id: number;
  memo_no: string;
  doc_book_no: string | null;
  memo_date: string;
  period_id: number | null;
  period_label: string | null;
  start_date: string | null;
  end_date: string | null;
  subject: string;
  to_recipient: string;
  department_name: string;
  reason_summary: string | null;
  total_cases: number;
  total_old_debt: number;
  total_new_debt: number;
  net_diff_amount: number;
  summary_by_account: AccountSummaryRow[];
  items: ChangeItem[];
  prepared_by_name: string | null;
  prepared_by_position: string | null;
  reviewer_name: string | null;
  reviewer_position: string | null;
  approver_name: string | null;
  approver_position: string | null;
  status: 'ISSUED' | 'CANCELLED';
  created_by: string;
  created_at: string;
}

interface PttypeOption {
  code: string;
  name: string;
  debtor_opd: string;
  debtor_ipd: string;
}

interface HospitalMeta {
  hospitalCode: string;
  hospitalName: string;
}

const CHANGE_TYPE_META: Record<ChangeType, { label: string; cls: string }> = {
  RIGHT_CHANGE: { label: 'เปลี่ยนสิทธิ์', cls: 'is-right' },
  AMOUNT_CHANGE: { label: 'แก้ยอดเงิน', cls: 'is-amount' },
  BOTH_CHANGE: { label: 'สิทธิ์ + ยอดเงิน', cls: 'is-both' },
  LATE_ADD: { label: 'เพิ่มย้อนหลัง', cls: 'is-add' },
  REMOVED: { label: 'ถูกลบ / ยอด 0', cls: 'is-remove' },
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const currentMonthStr = () => todayIso().slice(0, 7);

const formatMoney = (val: number | null | undefined) =>
  Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatThaiDate = (dateStr?: string | null) => {
  if (!dateStr) return '-';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const months = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];
  return `${Number(parts[2])} ${months[Number(parts[1]) - 1] || parts[1]} ${Number(parts[0]) + 543}`;
};

const monthLabelTh = (ym: string) => {
  const [y, m] = ym.split('-');
  const months = [
    'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
  ];
  return `${months[Number(m) - 1] || m} ${Number(y) + 543}`;
};

const numberToThaiBaht = (num: number): string => {
  const absVal = Math.abs(num);
  if (!Number.isFinite(absVal) || absVal < 0.005) return 'ศูนย์บาทถ้วน';
  const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];
  const readInt = (nStr: string): string => {
    let out = '';
    const len = nStr.length;
    for (let i = 0; i < len; i++) {
      const d = Number(nStr[i]);
      const pos = len - i - 1;
      const unitPos = pos % 6;
      if (pos > 0 && unitPos === 0 && d === 0) {
        out += 'ล้าน';
        continue;
      }
      if (d === 0) continue;
      if (unitPos === 1 && d === 1) out += 'สิบ';
      else if (unitPos === 1 && d === 2) out += 'ยี่สิบ';
      else if (unitPos === 0 && d === 1 && len > 1 && i === len - 1 && nStr[i - 1] !== '0') out += 'เอ็ด';
      else out += digits[d] + units[unitPos];
    }
    return out || 'ศูนย์';
  };
  const [intPart, decPart] = absVal.toFixed(2).split('.');
  const bahtText = `${readInt(intPart)}บาท${decPart === '00' ? 'ถ้วน' : `${readInt(decPart)}สตางค์`}`;
  return num < 0 ? `ลบ${bahtText}` : bahtText;
};

const roundMoney = (val: number) => Math.round((val + Number.EPSILON) * 100) / 100;

const computeLocalAccountSummary = (items: ChangeItem[]) => {
  const map = new Map<string, AccountSummaryRow>();
  const ensure = (code: string, name: string) => {
    const key = code || 'UNMAPPED';
    const ex = map.get(key);
    if (ex) return ex;
    const row: AccountSummaryRow = {
      debtor_code: code || '-',
      debtor_name: name || 'ลูกหนี้ค่ารักษาพยาบาล',
      decrease_cases: 0,
      decrease_amount: 0,
      increase_cases: 0,
      increase_amount: 0,
      net_change: 0,
    };
    map.set(key, row);
    return row;
  };
  let totalOld = 0;
  let totalNew = 0;
  for (const it of items) {
    const oldCode = String(it.old_debtor_code || '').trim();
    const newCode = String(it.new_debtor_code || '').trim();
    const oldAmt = roundMoney(Number(it.old_net_debt || 0));
    const newAmt = roundMoney(Number(it.new_net_debt || 0));
    totalOld = roundMoney(totalOld + oldAmt);
    totalNew = roundMoney(totalNew + newAmt);
    if (oldCode && newCode && oldCode === newCode) {
      const diff = roundMoney(newAmt - oldAmt);
      if (diff < -0.009) {
        const a = ensure(oldCode, it.old_debtor_name || it.new_debtor_name || '');
        a.decrease_cases += 1;
        a.decrease_amount = roundMoney(a.decrease_amount + Math.abs(diff));
      } else if (diff > 0.009) {
        const a = ensure(newCode, it.new_debtor_name || it.old_debtor_name || '');
        a.increase_cases += 1;
        a.increase_amount = roundMoney(a.increase_amount + diff);
      }
    } else {
      if (oldCode && oldAmt > 0.009) {
        const a = ensure(oldCode, it.old_debtor_name || '');
        a.decrease_cases += 1;
        a.decrease_amount = roundMoney(a.decrease_amount + oldAmt);
      }
      if (newCode && newAmt > 0.009) {
        const a = ensure(newCode, it.new_debtor_name || '');
        a.increase_cases += 1;
        a.increase_amount = roundMoney(a.increase_amount + newAmt);
      }
    }
  }
  let totalDecrease = 0;
  let totalIncrease = 0;
  const accountSummary = Array.from(map.values())
    .map((a) => {
      a.net_change = roundMoney(a.increase_amount - a.decrease_amount);
      totalDecrease = roundMoney(totalDecrease + a.decrease_amount);
      totalIncrease = roundMoney(totalIncrease + a.increase_amount);
      return a;
    })
    .sort((a, b) => a.debtor_code.localeCompare(b.debtor_code));

  return {
    accountSummary,
    totalOld,
    totalNew,
    totalDecrease,
    totalIncrease,
    netDiff: roundMoney(totalNew - totalOld),
  };
};

const exportMemoExcel = (
  memoNo: string,
  accountSummary: AccountSummaryRow[],
  items: ChangeItem[]
) => {
  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(
    accountSummary.map((a, idx) => ({
      ลำดับ: idx + 1,
      รหัสบัญชีลูกหนี้: a.debtor_code,
      ชื่อบัญชีลูกหนี้: a.debtor_name,
      จำนวนรายการลด: a.decrease_cases,
      ยอดลดลง_เครดิต: a.decrease_amount,
      จำนวนรายการเพิ่ม: a.increase_cases,
      ยอดเพิ่มขึ้น_เดบิต: a.increase_amount,
      ยอดเปลี่ยนแปลงสุทธิ: a.net_change,
    }))
  );
  const wsItems = XLSX.utils.json_to_sheet(
    items.map((it, idx) => ({
      ลำดับ: idx + 1,
      ประเภท: it.patient_type,
      วันที่บริการ: it.service_date,
      HN: it.hn,
      'VN/AN': it.patient_type === 'IPD' ? it.an || '' : it.vn || '',
      ชื่อผู้ป่วย: it.patient_name,
      ประเภทเปลี่ยนแปลง: CHANGE_TYPE_META[it.change_type]?.label || it.change_type,
      สิทธิ์เดิม: it.old_pttype ? `${it.old_pttype} ${it.old_pttype_name || ''}`.trim() : '-',
      รหัสบัญชีเดิม: it.old_debtor_code || '-',
      ยอดเดิม: it.old_net_debt,
      สิทธิ์ใหม่: it.new_pttype ? `${it.new_pttype} ${it.new_pttype_name || ''}`.trim() : '-',
      รหัสบัญชีใหม่: it.new_debtor_code || '-',
      ยอดใหม่: it.new_net_debt,
      ผลต่าง: it.diff_amount,
      เหตุผลการแก้ไข: it.reason || '',
    }))
  );
  XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปรหัสบัญชี_ใบปะหน้า');
  XLSX.utils.book_append_sheet(wb, wsItems, 'รายตัวแนบท้าย');
  XLSX.writeFile(wb, `หนังสือเปลี่ยนแปลงลูกหนี้_${memoNo || todayIso()}.xlsx`);
};

export const ReceivableAdjustmentPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'periods' | 'memos'>('periods');
  const [hospital, setHospital] = useState<HospitalMeta>({ hospitalCode: '', hospitalName: 'โรงพยาบาล' });
  const [pttypeOptions, setPttypeOptions] = useState<PttypeOption[]>([]);
  const [defaultSigners, setDefaultSigners] = useState<Record<string, { name?: string; position?: string }> | null>(null);

  const [periods, setPeriods] = useState<PostingPeriod[]>([]);
  const [memos, setMemos] = useState<AdjustmentMemo[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Bi-weekly snapshot creation form
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr());
  const [startDate, setStartDate] = useState(`${currentMonthStr()}-01`);
  const [endDate, setEndDate] = useState(`${currentMonthStr()}-15`);
  const [periodLabel, setPeriodLabel] = useState(`งวดที่ 1 เดือน${monthLabelTh(currentMonthStr())} (1–15)`);
  const [patientScope, setPatientScope] = useState<PatientScope>('ALL');
  const [periodNotes, setPeriodNotes] = useState('');
  const [creatingPeriod, setCreatingPeriod] = useState(false);

  // Diff comparison state
  const [comparedPeriod, setComparedPeriod] = useState<PostingPeriod | null>(null);
  const [diffItems, setDiffItems] = useState<ChangeItem[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [reasonsByKey, setReasonsByKey] = useState<Record<string, string>>({});
  const [changeFilter, setChangeFilter] = useState<'ALL' | ChangeType>('ALL');
  const [diffSearch, setDiffSearch] = useState('');
  const [loadingDiff, setLoadingDiff] = useState(false);

  // Ad-hoc manual visit adder
  const [showManualAdder, setShowManualAdder] = useState(false);
  const [lookupKw, setLookupKw] = useState('');
  const [lookupResults, setLookupResults] = useState<SnapshotItem[]>([]);
  const [lookupOldPttype, setLookupOldPttype] = useState('');
  const [lookupOldDebt, setLookupOldDebt] = useState('');
  const [lookupReason, setLookupReason] = useState('แก้ไขสิทธิ์การรักษาย้อนหลัง');
  const [searchingVisit, setSearchingVisit] = useState(false);

  // Memo Composer / Print Preview Modal
  const [memoModalOpen, setMemoModalOpen] = useState(false);
  const [memoModalMode, setMemoModalMode] = useState<'compose' | 'view'>('compose');
  const [activeMemo, setActiveMemo] = useState<AdjustmentMemo | null>(null);
  const [savingMemo, setSavingMemo] = useState(false);

  const [docBookNo, setDocBookNo] = useState('');
  const [memoDate, setMemoDate] = useState(todayIso());
  const [subject, setSubject] = useState('ขอเปลี่ยนแปลงลูกหนี้สิทธิ์การรักษาพยาบาล');
  const [toRecipient, setToRecipient] = useState('หัวหน้างานการเงินและบัญชี');
  const [departmentName, setDepartmentName] = useState('งานประกันสุขภาพและจัดเก็บรายได้');
  const [reasonSummary, setReasonSummary] = useState(
    'เนื่องจากมีการตรวจสอบสิทธิและปรับปรุงข้อมูลค่ารักษาพยาบาลภายหลังจากการส่งตั้งบัญชีลูกหนี้ประจำงวด 2 สัปดาห์ จึงขอแจ้งเปลี่ยนแปลงยอดลูกหนี้สิทธิและรายการรายตัวดังแนบ'
  );
  const [preparedName, setPreparedName] = useState('');
  const [preparedPos, setPreparedPos] = useState('เจ้าพนักงานการเงินและบัญชี / งานประกันสุขภาพ');
  const [reviewerName, setReviewerName] = useState('');
  const [reviewerPos, setReviewerPos] = useState('หัวหน้างานประกันสุขภาพ');
  const [approverName, setApproverName] = useState('');
  const [approverPos, setApproverPos] = useState('ผู้อำนวยการโรงพยาบาล');

  const applyBiWeeklyPreset = (ym: string, half: 1 | 2) => {
    const [yStr, mStr] = ym.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return;
    if (half === 1) {
      setStartDate(`${ym}-01`);
      setEndDate(`${ym}-15`);
      setPeriodLabel(`งวดที่ 1 เดือน${monthLabelTh(ym)} (1–15)`);
    } else {
      const lastDay = new Date(y, m, 0).getDate();
      setStartDate(`${ym}-16`);
      setEndDate(`${ym}-${String(lastDay).padStart(2, '0')}`);
      setPeriodLabel(`งวดที่ 2 เดือน${monthLabelTh(ym)} (16–${lastDay})`);
    }
  };

  const loadInitialData = useCallback(async () => {
    try {
      const [metaRes, periodsRes, memosRes] = await Promise.all([
        fetch('/api/receivables/adjustment/meta'),
        fetch('/api/receivables/adjustment/periods'),
        fetch('/api/receivables/adjustment/memos'),
      ]);
      const metaJson = await metaRes.json();
      if (metaJson.success && metaJson.data) {
        setHospital(metaJson.data.hospital || { hospitalCode: '', hospitalName: 'โรงพยาบาล' });
        setPttypeOptions(metaJson.data.pttypeOptions || []);
        const signers = metaJson.data.signers || null;
        setDefaultSigners(signers);
        if (signers?.prepared) {
          if (signers.prepared.name) setPreparedName(signers.prepared.name);
          if (signers.prepared.position) setPreparedPos(signers.prepared.position);
        }
        if (signers?.reviewer) {
          if (signers.reviewer.name) setReviewerName(signers.reviewer.name);
          if (signers.reviewer.position) setReviewerPos(signers.reviewer.position);
        }
        if (signers?.approver) {
          if (signers.approver.name) setApproverName(signers.approver.name);
          if (signers.approver.position) setApproverPos(signers.approver.position);
        }
      }
      const periodsJson = await periodsRes.json();
      if (periodsJson.success) setPeriods(periodsJson.data || []);
      const memosJson = await memosRes.json();
      if (memosJson.success) setMemos(memosJson.data || []);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้',
      });
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const handleCreatePeriod = async () => {
    setCreatingPeriod(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/receivables/adjustment/periods', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start_date: startDate,
          end_date: endDate,
          period_label: periodLabel,
          patient_scope: patientScope,
          notes: periodNotes || null,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'บันทึก Snapshot งวดตั้งลูกหนี้ไม่สำเร็จ');
      }
      setFeedback({
        kind: 'success',
        text: `ปิดงวดตั้งลูกหนี้ "${json.data.period_label}" (${json.data.period_code}) สำเร็จ จำนวน ${Number(json.data.total_cases).toLocaleString('th-TH')} ราย ยอดตั้งหนี้สุทธิ ${formatMoney(json.data.total_net_debt)} บาท`,
      });
      setPeriodNotes('');
      await loadInitialData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ปิดงวดไม่สำเร็จ',
      });
    } finally {
      setCreatingPeriod(false);
    }
  };

  const handleComparePeriod = async (periodId: number) => {
    setLoadingDiff(true);
    setFeedback(null);
    try {
      const resp = await fetch(`/api/receivables/adjustment/periods/${periodId}/diff`);
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'ตรวจจับรายการเปลี่ยนแปลงไม่สำเร็จ');
      }
      const changes: ChangeItem[] = json.data.changes || [];
      setComparedPeriod(json.data.period);
      setDiffItems(changes);
      const initSel: Record<string, boolean> = {};
      const initReasons: Record<string, string> = {};
      for (const c of changes) {
        initSel[c.visit_key] = true;
        initReasons[c.visit_key] = c.reason || '';
      }
      setSelectedKeys(initSel);
      setReasonsByKey(initReasons);
      setChangeFilter('ALL');
      setFeedback({
        kind: 'success',
        text: `ตรวจเทียบงวด "${json.data.period.period_label}" กับ HOSxP ปัจจุบันเสร็จสิ้น — พบรายการเปลี่ยนแปลง ${changes.length} รายการ`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ตรวจจับการเปลี่ยนแปลงไม่สำเร็จ',
      });
    } finally {
      setLoadingDiff(false);
    }
  };

  const handleCancelPeriod = async (period: PostingPeriod) => {
    if (!window.confirm(`ยืนยันยกเลิกงวด ${period.period_code} (${period.period_label})?`)) return;
    try {
      const resp = await fetch(`/api/receivables/adjustment/periods/${period.id}`, {
        method: 'DELETE',
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'ยกเลิกงวดไม่สำเร็จ');
      if (comparedPeriod?.id === period.id) {
        setComparedPeriod(null);
        setDiffItems([]);
      }
      await loadInitialData();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'ยกเลิกไม่สำเร็จ' });
    }
  };

  const handleLookupVisit = async () => {
    if (!lookupKw.trim()) return;
    setSearchingVisit(true);
    try {
      const resp = await fetch('/api/receivables/adjustment/lookup-visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: lookupKw.trim() }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'ค้นหา Visit ไม่สำเร็จ');
      setLookupResults(json.data || []);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'ค้นหาไม่สำเร็จ' });
    } finally {
      setSearchingVisit(false);
    }
  };

  const handleAddManualItem = (visit: SnapshotItem) => {
    const oldOpt = pttypeOptions.find((p) => p.code === lookupOldPttype);
    const oldDebtorCode = oldOpt
      ? (visit.patient_type === 'IPD' ? oldOpt.debtor_ipd || oldOpt.debtor_opd : oldOpt.debtor_opd || oldOpt.debtor_ipd)
      : visit.debtor_code;
    const oldDebtAmt =
      lookupOldDebt.trim() !== '' ? roundMoney(Number(lookupOldDebt)) : roundMoney(visit.net_debt);
    const rightChanged = Boolean(oldOpt && (oldOpt.code !== visit.pttype || oldDebtorCode !== visit.debtor_code));
    const amountChanged = Math.abs(visit.net_debt - oldDebtAmt) >= 0.01;
    const changeType: ChangeType =
      rightChanged && amountChanged
        ? 'BOTH_CHANGE'
        : rightChanged
          ? 'RIGHT_CHANGE'
          : 'AMOUNT_CHANGE';

    const newItem: ChangeItem = {
      visit_key: visit.visit_key,
      patient_type: visit.patient_type,
      vn: visit.vn,
      an: visit.an,
      hn: visit.hn,
      cid: visit.cid,
      patient_name: visit.patient_name,
      service_date: visit.service_date,
      change_type: changeType,
      old_pttype: oldOpt ? oldOpt.code : visit.pttype,
      old_pttype_name: oldOpt ? oldOpt.name : visit.pttype_name,
      old_debtor_code: oldDebtorCode || visit.debtor_code,
      old_debtor_name: oldOpt ? `ลูกหนี้สิทธิ ${oldOpt.name}` : visit.debtor_name,
      old_total_income: visit.total_income,
      old_paid_amount: visit.paid_amount,
      old_net_debt: oldDebtAmt,
      new_pttype: visit.pttype,
      new_pttype_name: visit.pttype_name,
      new_debtor_code: visit.debtor_code,
      new_debtor_name: visit.debtor_name,
      new_total_income: visit.total_income,
      new_paid_amount: visit.paid_amount,
      new_net_debt: visit.net_debt,
      diff_amount: roundMoney(visit.net_debt - oldDebtAmt),
      reason: lookupReason.trim() || 'แก้ไขสิทธิ์การรักษาย้อนหลัง',
    };

    setDiffItems((prev) => {
      const filtered = prev.filter((p) => p.visit_key !== newItem.visit_key);
      return [newItem, ...filtered];
    });
    setSelectedKeys((prev) => ({ ...prev, [newItem.visit_key]: true }));
    setReasonsByKey((prev) => ({ ...prev, [newItem.visit_key]: newItem.reason || '' }));
    setFeedback({ kind: 'success', text: `เพิ่มรายการ ${visit.patient_name} (${visit.visit_key}) เข้าชุดร่างหนังสือแล้ว` });
  };

  const filteredDiffItems = useMemo(() => {
    const kw = diffSearch.trim().toLowerCase();
    return diffItems.filter((it) => {
      if (changeFilter !== 'ALL' && it.change_type !== changeFilter) return false;
      if (kw) {
        const hay = [
          it.hn,
          it.vn || '',
          it.an || '',
          it.patient_name,
          it.old_pttype || '',
          it.new_pttype || '',
          it.old_debtor_code || '',
          it.new_debtor_code || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [diffItems, changeFilter, diffSearch]);

  const selectedItems = useMemo(
    () =>
      diffItems
        .filter((it) => selectedKeys[it.visit_key])
        .map((it) => ({
          ...it,
          reason: reasonsByKey[it.visit_key] ?? it.reason ?? '',
        })),
    [diffItems, selectedKeys, reasonsByKey]
  );

  const selectedSummary = useMemo(
    () => computeLocalAccountSummary(selectedItems),
    [selectedItems]
  );

  const handleOpenComposeMemo = () => {
    if (selectedItems.length === 0) return;
    setMemoModalMode('compose');
    setActiveMemo(null);
    setSubject(
      comparedPeriod
        ? `ขอเปลี่ยนแปลงลูกหนี้สิทธิ์การรักษาพยาบาล (${comparedPeriod.period_label})`
        : 'ขอเปลี่ยนแปลงลูกหนี้สิทธิ์การรักษาพยาบาล (ย้อนหลัง)'
    );
    if (defaultSigners?.prepared?.name && !preparedName) setPreparedName(defaultSigners.prepared.name);
    setMemoModalOpen(true);
  };

  const handleSaveMemo = async () => {
    setSavingMemo(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/receivables/adjustment/memos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doc_book_no: docBookNo || null,
          memo_date: memoDate,
          period_id: comparedPeriod?.id || null,
          period_label: comparedPeriod?.period_label || null,
          start_date: comparedPeriod?.start_date || null,
          end_date: comparedPeriod?.end_date || null,
          subject,
          to_recipient: toRecipient,
          department_name: departmentName,
          reason_summary: reasonSummary,
          prepared_by_name: preparedName || null,
          prepared_by_position: preparedPos || null,
          reviewer_name: reviewerName || null,
          reviewer_position: reviewerPos || null,
          approver_name: approverName || null,
          approver_position: approverPos || null,
          items: selectedItems,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'บันทึกออกเลขหนังสือไม่สำเร็จ');
      }
      setActiveMemo(json.data);
      setMemoModalMode('view');
      setFeedback({
        kind: 'success',
        text: `ออกหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์เลขที่ ${json.data.memo_no} สำเร็จแล้ว พร้อมพิมพ์ A4 (ใบปะหน้า + รายตัว)`,
      });
      await loadInitialData();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'บันทึกหนังสือไม่สำเร็จ' });
    } finally {
      setSavingMemo(false);
    }
  };

  const handleViewMemo = async (memoId: number) => {
    try {
      const resp = await fetch(`/api/receivables/adjustment/memos/${memoId}`);
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'โหลดหนังสือไม่สำเร็จ');
      const m: AdjustmentMemo = json.data.memo;
      setActiveMemo(m);
      setHospital(json.data.hospital || hospital);
      setMemoModalMode('view');
      setMemoModalOpen(true);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'โหลดหนังสือไม่สำเร็จ' });
    }
  };

  const handleCancelMemo = async (memo: AdjustmentMemo) => {
    const reason = window.prompt(`ระบุเหตุผลการยกเลิกหนังสือ ${memo.memo_no} (อย่างน้อย 3 ตัวอักษร):`, '');
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setFeedback({ kind: 'error', text: 'กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร' });
      return;
    }
    try {
      const resp = await fetch(`/api/receivables/adjustment/memos/${memo.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) throw new Error(json.error || 'ยกเลิกไม่สำเร็จ');
      await loadInitialData();
      const reversal = json.data?.reversal;
      setFeedback({
        kind: 'success',
        text: `ยกเลิกหนังสือ ${memo.memo_no} แล้ว${reversal ? ` งวดเดิมล็อกอยู่ จึงลงรายการกลับในงวด${reversal.reversal_period_label}` : ''}`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'ยกเลิกไม่สำเร็จ' });
    }
  };

  // Current preview data (either saved memo or live composer draft)
  const previewData = memoModalMode === 'view' && activeMemo
    ? {
        memoNo: activeMemo.memo_no,
        docBookNo: activeMemo.doc_book_no || '',
        memoDate: activeMemo.memo_date,
        periodLabel: activeMemo.period_label || '',
        subject: activeMemo.subject,
        toRecipient: activeMemo.to_recipient,
        departmentName: activeMemo.department_name,
        reasonSummary: activeMemo.reason_summary || '',
        items: activeMemo.items,
        accountSummary: activeMemo.summary_by_account,
        totalOld: activeMemo.total_old_debt,
        totalNew: activeMemo.total_new_debt,
        netDiff: activeMemo.net_diff_amount,
        preparedName: activeMemo.prepared_by_name || '',
        preparedPos: activeMemo.prepared_by_position || '',
        reviewerName: activeMemo.reviewer_name || '',
        reviewerPos: activeMemo.reviewer_position || '',
        approverName: activeMemo.approver_name || '',
        approverPos: activeMemo.approver_position || '',
      }
    : {
        memoNo: 'รอออกเลขอัตโนมัติ',
        docBookNo,
        memoDate,
        periodLabel: comparedPeriod?.period_label || '',
        subject,
        toRecipient,
        departmentName,
        reasonSummary,
        items: selectedItems,
        accountSummary: selectedSummary.accountSummary,
        totalOld: selectedSummary.totalOld,
        totalNew: selectedSummary.totalNew,
        netDiff: selectedSummary.netDiff,
        preparedName,
        preparedPos,
        reviewerName,
        reviewerPos,
        approverName,
        approverPos,
      };

  const previewTotals = previewData.accountSummary.reduce(
    (acc, a) => ({
      decCases: acc.decCases + a.decrease_cases,
      decAmt: roundMoney(acc.decAmt + a.decrease_amount),
      incCases: acc.incCases + a.increase_cases,
      incAmt: roundMoney(acc.incAmt + a.increase_amount),
    }),
    { decCases: 0, decAmt: 0, incCases: 0, incAmt: 0 }
  );

  return (
    <div className="radj-page">
      <div className="radj-hero">
        <div>
          <h1>📑 ระบบตั้งลูกหนี้ 2 สัปดาห์ &amp; หนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์</h1>
          <p>
            ปิดงวดบันทึก Snapshot ลูกหนี้ส่งบัญชีทุก 2 สัปดาห์ ตรวจจับรายการแก้ไขสิทธิ์/ยอดเงินย้อนหลังเทียบ HOSxP
            และออก <strong>บันทึกข้อความ (ใบปะหน้า) + บัญชีรายตัวแนบท้าย</strong> พร้อมพิมพ์ A4 และ Excel ส่งงานบัญชี
          </p>
        </div>
      </div>

      <div className="radj-tabs">
        <button
          type="button"
          className={`radj-tab-btn ${activeTab === 'periods' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('periods')}
        >
          🔒 งวดตั้งลูกหนี้ (2 สัปดาห์) &amp; ตรวจจับเปลี่ยนแปลง ({periods.length})
        </button>
        <button
          type="button"
          className={`radj-tab-btn ${activeTab === 'memos' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('memos')}
        >
          📜 ทะเบียนหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ ({memos.length})
        </button>
      </div>

      {feedback && (
        <div className={`radj-alert is-${feedback.kind}`}>
          {feedback.kind === 'success' ? '✅ ' : '❌ '}
          {feedback.text}
        </div>
      )}

      {activeTab === 'periods' ? (
        <>
          {/* Create Bi-Weekly Posting Snapshot */}
          <div className="radj-card">
            <h2 className="radj-card-title">🔒 1. ปิดงวดตั้งบัญชีลูกหนี้ส่งบัญชี (บันทึก Snapshot รอบ 2 สัปดาห์)</h2>
            <div className="radj-quick-cycles">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', fontWeight: 600 }}>
                <span>เลือกเดือน:</span>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => {
                    setSelectedMonth(e.target.value);
                    applyBiWeeklyPreset(e.target.value, 1);
                  }}
                  style={{ padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 6 }}
                />
              </label>
              <button
                type="button"
                className="radj-btn"
                onClick={() => applyBiWeeklyPreset(selectedMonth, 1)}
              >
                📅 งวดที่ 1 (วันที่ 1–15)
              </button>
              <button
                type="button"
                className="radj-btn"
                onClick={() => applyBiWeeklyPreset(selectedMonth, 2)}
              >
                📅 งวดที่ 2 (วันที่ 16–สิ้นเดือน)
              </button>
            </div>

            <div className="radj-form-grid">
              <label>
                <span>วันที่เริ่มต้น</span>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </label>
              <label>
                <span>วันที่สิ้นสุด</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </label>
              <label>
                <span>ประเภทผู้ป่วย</span>
                <select
                  value={patientScope}
                  onChange={(e) => setPatientScope(e.target.value as PatientScope)}
                >
                  <option value="ALL">ทั้งหมด (OPD + IPD)</option>
                  <option value="OPD">เฉพาะ OPD</option>
                  <option value="IPD">เฉพาะ IPD</option>
                </select>
              </label>
              <label style={{ gridColumn: 'span 2' }}>
                <span>ชื่องวดตั้งลูกหนี้</span>
                <input type="text" value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} />
              </label>
              <label>
                <span>หมายเหตุ</span>
                <input
                  type="text"
                  placeholder="เช่น ส่งบัญชีรอบกลางเดือน"
                  value={periodNotes}
                  onChange={(e) => setPeriodNotes(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="radj-btn is-primary"
                onClick={() => void handleCreatePeriod()}
                disabled={creatingPeriod}
              >
                {creatingPeriod ? '⏳ กำลังบันทึก...' : '🔒 ปิดงวด / บันทึก Snapshot'}
              </button>
            </div>
          </div>

          {/* Saved Periods List */}
          <div className="radj-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <h2 className="radj-card-title" style={{ margin: 0 }}>
                📚 2. งวดตั้งลูกหนี้ที่ปิดไว้แล้ว
              </h2>
              <button
                type="button"
                className="radj-btn"
                onClick={() => setShowManualAdder((v) => !v)}
              >
                ➕ {showManualAdder ? 'ซ่อนค้นหา Visit ย้อนหลัง' : 'เพิ่มรายการแก้ไขสิทธิ์เอง (ย้อนหลัง)'}
              </button>
            </div>

            {showManualAdder && (
              <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 9, padding: 12, marginBottom: 12 }}>
                <div className="radj-form-grid">
                  <label>
                    <span>ค้นหา VN / AN / HN ใน HOSxP</span>
                    <input
                      type="text"
                      value={lookupKw}
                      onChange={(e) => setLookupKw(e.target.value)}
                      placeholder="เช่น 691215000100 หรือ HN"
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleLookupVisit(); }}
                    />
                  </label>
                  <label>
                    <span>สิทธิ์เดิมก่อนแก้ไข (pttype)</span>
                    <select value={lookupOldPttype} onChange={(e) => setLookupOldPttype(e.target.value)}>
                      <option value="">-- ใช้สิทธิ์เดียวกับปัจจุบัน --</option>
                      {pttypeOptions.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.code}: {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>ยอดลูกหนี้เดิม (เว้นว่าง=เท่ายอดปัจจุบัน)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={lookupOldDebt}
                      onChange={(e) => setLookupOldDebt(e.target.value)}
                      placeholder="บาท"
                    />
                  </label>
                  <label>
                    <span>เหตุผลการแก้ไข</span>
                    <input
                      type="text"
                      value={lookupReason}
                      onChange={(e) => setLookupReason(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="radj-btn is-primary"
                    onClick={() => void handleLookupVisit()}
                    disabled={searchingVisit}
                  >
                    {searchingVisit ? '⏳ ค้นหา...' : '🔍 ค้นหา Visit'}
                  </button>
                </div>

                {lookupResults.length > 0 && (
                  <div className="radj-table-wrap" style={{ marginTop: 10 }}>
                    <table className="radj-table">
                      <thead>
                        <tr>
                          <th>ประเภท</th>
                          <th>วันที่บริการ</th>
                          <th>HN</th>
                          <th>VN/AN</th>
                          <th>ชื่อผู้ป่วย</th>
                          <th>สิทธิ์ปัจจุบัน / รหัสบัญชี</th>
                          <th className="num">ยอดตั้งหนี้สุทธิ</th>
                          <th>เพิ่มเข้าหนังสือ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lookupResults.map((v) => (
                          <tr key={v.visit_key}>
                            <td>{v.patient_type}</td>
                            <td>{v.service_date}</td>
                            <td>{v.hn}</td>
                            <td>{v.patient_type === 'IPD' ? v.an : v.vn}</td>
                            <td>{v.patient_name}</td>
                            <td>{v.pttype} ({v.debtor_code})</td>
                            <td className="num">{formatMoney(v.net_debt)}</td>
                            <td>
                              <button
                                type="button"
                                className="radj-btn is-success"
                                style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                                onClick={() => handleAddManualItem(v)}
                              >
                                ➕ เพิ่ม
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            <div className="radj-table-wrap">
              <table className="radj-table">
                <thead>
                  <tr>
                    <th>รหัสงวด</th>
                    <th>ชื่องวดตั้งลูกหนี้</th>
                    <th>ช่วงวันที่</th>
                    <th>ขอบเขต</th>
                    <th className="num">จำนวนราย</th>
                    <th className="num">ยอดค่ารักษา</th>
                    <th className="num">ผู้ป่วยชำระ</th>
                    <th className="num">ยอดตั้งหนี้สุทธิ</th>
                    <th>ผู้บันทึก</th>
                    <th>ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', padding: '1.5rem', color: '#64748b' }}>
                        ยังไม่มีงวดตั้งลูกหนี้ที่ปิดไว้ (สามารถกด &ldquo;ปิดงวด / บันทึก Snapshot&rdquo; ด้านบน หรือกด &ldquo;เพิ่มรายการแก้ไขสิทธิ์เอง&rdquo; เพื่อออกหนังสือย้อนหลังได้เลย)
                      </td>
                    </tr>
                  ) : (
                    periods.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.period_code}</strong></td>
                        <td>
                          <strong>{p.period_label}</strong>
                          {p.notes && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{p.notes}</div>}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{p.start_date} – {p.end_date}</td>
                        <td>{p.patient_scope}</td>
                        <td className="num">{p.total_cases.toLocaleString('th-TH')} (OP {p.opd_cases} / IP {p.ipd_cases})</td>
                        <td className="num">{formatMoney(p.total_income)}</td>
                        <td className="num">{formatMoney(p.total_paid)}</td>
                        <td className="num"><strong>{formatMoney(p.total_net_debt)}</strong></td>
                        <td>{p.created_by}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', gap: 5 }}>
                            <button
                              type="button"
                              className="radj-btn is-primary"
                              style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() => void handleComparePeriod(p.id)}
                              disabled={loadingDiff}
                            >
                              🔍 ตรวจเปลี่ยนแปลง
                            </button>
                            <button
                              type="button"
                              className="radj-btn is-danger"
                              style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() => void handleCancelPeriod(p)}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Diff Workspace */}
          {diffItems.length > 0 && (
            <div className="radj-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <div>
                  <h2 className="radj-card-title" style={{ margin: 0 }}>
                    🧾 3. รายการเปลี่ยนแปลงสิทธิ์ / ยอดลูกหนี้
                    {comparedPeriod ? ` (${comparedPeriod.period_label})` : ' (รายการที่เพิ่มเอง)'}
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: '#64748b' }}>
                    เลือก {selectedItems.length} / {diffItems.length} รายการ • ยอดเดิม {formatMoney(selectedSummary.totalOld)} ฿ → ยอดใหม่ {formatMoney(selectedSummary.totalNew)} ฿ (ผลต่างสุทธิ {formatMoney(selectedSummary.netDiff)} ฿)
                  </p>
                </div>
                <button
                  type="button"
                  className="radj-btn is-success"
                  onClick={handleOpenComposeMemo}
                  disabled={selectedItems.length === 0}
                >
                  📝 ออกหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ (ใบปะหน้า + รายตัว)
                </button>
              </div>

              {/* Per-account summary preview */}
              {selectedSummary.accountSummary.length > 0 && (
                <div className="radj-table-wrap" style={{ marginBottom: 12 }}>
                  <table className="radj-table">
                    <thead>
                      <tr>
                        <th>รหัสบัญชีลูกหนี้</th>
                        <th>ชื่อบัญชีลูกหนี้</th>
                        <th className="num">รายการลด (Cr)</th>
                        <th className="num">ยอดลดลง (บาท)</th>
                        <th className="num">รายการเพิ่ม (Dr)</th>
                        <th className="num">ยอดเพิ่มขึ้น (บาท)</th>
                        <th className="num">สุทธิ (บาท)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedSummary.accountSummary.map((acc) => (
                        <tr key={acc.debtor_code}>
                          <td><strong>{acc.debtor_code}</strong></td>
                          <td>{acc.debtor_name}</td>
                          <td className="num">{acc.decrease_cases}</td>
                          <td className="num" style={{ color: '#b91c1c' }}>{formatMoney(acc.decrease_amount)}</td>
                          <td className="num">{acc.increase_cases}</td>
                          <td className="num" style={{ color: '#15803d' }}>{formatMoney(acc.increase_amount)}</td>
                          <td className="num"><strong>{formatMoney(acc.net_change)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="radj-filter-pills">
                <button
                  type="button"
                  className={`radj-filter-pill ${changeFilter === 'ALL' ? 'is-active' : ''}`}
                  onClick={() => setChangeFilter('ALL')}
                >
                  ทั้งหมด ({diffItems.length})
                </button>
                {(Object.keys(CHANGE_TYPE_META) as ChangeType[]).map((ct) => {
                  const cnt = diffItems.filter((it) => it.change_type === ct).length;
                  if (cnt === 0) return null;
                  return (
                    <button
                      key={ct}
                      type="button"
                      className={`radj-filter-pill ${changeFilter === ct ? 'is-active' : ''}`}
                      onClick={() => setChangeFilter(ct)}
                    >
                      {CHANGE_TYPE_META[ct].label} ({cnt})
                    </button>
                  );
                })}
                <input
                  type="text"
                  placeholder="ค้นหา HN / VN / AN / ชื่อ / สิทธิ์..."
                  value={diffSearch}
                  onChange={(e) => setDiffSearch(e.target.value)}
                  style={{ marginLeft: 'auto', padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 7, fontSize: '0.8rem', minWidth: 220 }}
                />
              </div>

              <div className="radj-table-wrap">
                <table className="radj-table">
                  <thead>
                    <tr>
                      <th style={{ width: 32 }}>
                        <input
                          type="checkbox"
                          checked={filteredDiffItems.length > 0 && filteredDiffItems.every((it) => selectedKeys[it.visit_key])}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSelectedKeys((prev) => {
                              const next = { ...prev };
                              for (const it of filteredDiffItems) next[it.visit_key] = checked;
                              return next;
                            });
                          }}
                        />
                      </th>
                      <th>สถานะ</th>
                      <th>ประเภท</th>
                      <th>วันที่บริการ</th>
                      <th>HN / VN-AN</th>
                      <th>ชื่อผู้ป่วย</th>
                      <th>สิทธิ์เดิม / รหัสบัญชีเดิม</th>
                      <th className="num">ยอดเดิม</th>
                      <th>สิทธิ์ใหม่ / รหัสบัญชีใหม่</th>
                      <th className="num">ยอดใหม่</th>
                      <th className="num">ผลต่าง</th>
                      <th>เหตุผล / หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDiffItems.map((it) => {
                      const meta = CHANGE_TYPE_META[it.change_type];
                      return (
                        <tr key={it.visit_key}>
                          <td>
                            <input
                              type="checkbox"
                              checked={Boolean(selectedKeys[it.visit_key])}
                              onChange={(e) =>
                                setSelectedKeys((prev) => ({ ...prev, [it.visit_key]: e.target.checked }))
                              }
                            />
                          </td>
                          <td><span className={`radj-pill ${meta.cls}`}>{meta.label}</span></td>
                          <td>{it.patient_type}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{it.service_date}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <strong>{it.hn}</strong>
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                              {it.patient_type === 'IPD' ? `AN ${it.an}` : `VN ${it.vn}`}
                            </div>
                          </td>
                          <td>{it.patient_name}</td>
                          <td>
                            {it.old_pttype ? (
                              <>
                                <div><strong>{it.old_pttype}</strong> {it.old_pttype_name || ''}</div>
                                <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{it.old_debtor_code}</div>
                              </>
                            ) : '-'}
                          </td>
                          <td className="num">{formatMoney(it.old_net_debt)}</td>
                          <td>
                            {it.new_pttype ? (
                              <>
                                <div><strong>{it.new_pttype}</strong> {it.new_pttype_name || ''}</div>
                                <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{it.new_debtor_code}</div>
                              </>
                            ) : '-'}
                          </td>
                          <td className="num">{formatMoney(it.new_net_debt)}</td>
                          <td className="num" style={{ color: it.diff_amount < 0 ? '#b91c1c' : it.diff_amount > 0 ? '#15803d' : '#475569' }}>
                            <strong>{it.diff_amount > 0 ? `+${formatMoney(it.diff_amount)}` : formatMoney(it.diff_amount)}</strong>
                          </td>
                          <td>
                            <input
                              type="text"
                              value={reasonsByKey[it.visit_key] ?? it.reason ?? ''}
                              onChange={(e) =>
                                setReasonsByKey((prev) => ({ ...prev, [it.visit_key]: e.target.value }))
                              }
                              style={{ width: 170, padding: '3px 6px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: '0.75rem' }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        /* Memos Registry Tab */
        <div className="radj-card">
          <h2 className="radj-card-title">📜 ทะเบียนหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ที่ออกแล้ว</h2>
          <div className="radj-table-wrap">
            <table className="radj-table">
              <thead>
                <tr>
                  <th>เลขที่ระบบ</th>
                  <th>เลขที่หนังสือ (ที่)</th>
                  <th>วันที่ออก</th>
                  <th>เรื่อง / งวดอ้างอิง</th>
                  <th className="num">จำนวนราย</th>
                  <th className="num">ยอดเดิม</th>
                  <th className="num">ยอดใหม่</th>
                  <th className="num">ผลต่างสุทธิ</th>
                  <th>สถานะ</th>
                  <th>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {memos.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ textAlign: 'center', padding: '1.5rem', color: '#64748b' }}>
                      ยังไม่มีหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ในระบบ
                    </td>
                  </tr>
                ) : (
                  memos.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.memo_no}</strong></td>
                      <td>{m.doc_book_no || '-'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{m.memo_date}</td>
                      <td>
                        <strong>{m.subject}</strong>
                        {m.period_label && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{m.period_label}</div>}
                      </td>
                      <td className="num">{m.total_cases}</td>
                      <td className="num">{formatMoney(m.total_old_debt)}</td>
                      <td className="num">{formatMoney(m.total_new_debt)}</td>
                      <td className="num"><strong>{formatMoney(m.net_diff_amount)}</strong></td>
                      <td>
                        <span className={`radj-pill ${m.status === 'ISSUED' ? 'is-add' : 'is-remove'}`}>
                          {m.status === 'ISSUED' ? 'ออกหนังสือแล้ว' : 'ยกเลิกแล้ว'}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="radj-btn is-primary"
                            style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                            onClick={() => void handleViewMemo(m.id)}
                          >
                            🖨️ ดู/พิมพ์ A4
                          </button>
                          <button
                            type="button"
                            className="radj-btn"
                            style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                            onClick={() => exportMemoExcel(m.memo_no, m.summary_by_account, m.items)}
                          >
                            📥 Excel
                          </button>
                          {m.status === 'ISSUED' && (
                            <button
                              type="button"
                              className="radj-btn is-danger"
                              style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                              onClick={() => void handleCancelMemo(m)}
                            >
                              ยกเลิก
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Official Memo Composer & A4 Print Preview Modal */}
      {memoModalOpen && (
        <div className="radj-modal-overlay" onClick={() => setMemoModalOpen(false)}>
          <div className="radj-modal-container" onClick={(e) => e.stopPropagation()}>
            <div className="radj-modal-header no-print">
              <div>
                <h3 style={{ margin: 0 }}>
                  {memoModalMode === 'compose'
                    ? '📝 จัดทำหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ (ใบปะหน้า + บัญชีรายตัวแนบท้าย)'
                    : `🖨️ หนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์ เลขที่ ${previewData.memoNo}`}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: '#475569' }}>
                  จำนวน {previewData.items.length} ราย • กดพิมพ์ A4 จะแยกหน้า 1 (บันทึกข้อความใบปะหน้า) และหน้า 2+ (บัญชีรายตัวแนบท้าย) ให้อัตโนมัติ
                </p>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="radj-btn"
                  onClick={() => exportMemoExcel(previewData.memoNo, previewData.accountSummary, previewData.items)}
                >
                  📥 Export Excel (2 ชีต)
                </button>
                <button
                  type="button"
                  className="radj-btn is-primary"
                  onClick={() => window.print()}
                >
                  🖨️ พิมพ์ A4 (ใบปะหน้า + รายตัว)
                </button>
                <button type="button" className="radj-btn" onClick={() => setMemoModalOpen(false)}>
                  ✕ ปิด
                </button>
              </div>
            </div>

            <div className="radj-modal-body">
              {memoModalMode === 'compose' && (
                <div className="radj-card no-print" style={{ background: '#f8fafc', borderColor: '#cbd5e1', marginBottom: 18 }}>
                  <div className="radj-form-grid">
                    <label>
                      <span>ที่ (เลขที่หนังสือราชการ)</span>
                      <input type="text" placeholder="เช่น สน 0033.301/ว..." value={docBookNo} onChange={(e) => setDocBookNo(e.target.value)} />
                    </label>
                    <label>
                      <span>วันที่</span>
                      <input type="date" value={memoDate} onChange={(e) => setMemoDate(e.target.value)} />
                    </label>
                    <label>
                      <span>ส่วนราชการ / หน่วยงาน</span>
                      <input type="text" value={departmentName} onChange={(e) => setDepartmentName(e.target.value)} />
                    </label>
                    <label>
                      <span>เรียน</span>
                      <input type="text" value={toRecipient} onChange={(e) => setToRecipient(e.target.value)} />
                    </label>
                    <label style={{ gridColumn: 'span 2' }}>
                      <span>เรื่อง</span>
                      <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
                    </label>
                    <label style={{ gridColumn: '1 / -1' }}>
                      <span>ข้อความเหตุผลสรุปบนใบปะหน้า</span>
                      <textarea rows={2} value={reasonSummary} onChange={(e) => setReasonSummary(e.target.value)} />
                    </label>
                    <label>
                      <span>ชื่อผู้จัดทำ</span>
                      <input type="text" value={preparedName} onChange={(e) => setPreparedName(e.target.value)} />
                    </label>
                    <label>
                      <span>ชื่อผู้ตรวจสอบ</span>
                      <input type="text" value={reviewerName} onChange={(e) => setReviewerName(e.target.value)} />
                    </label>
                    <label>
                      <span>ชื่อผู้อนุมัติ</span>
                      <input type="text" value={approverName} onChange={(e) => setApproverName(e.target.value)} />
                    </label>
                  </div>
                </div>
              )}

              {/* PAGE 1: Official Memo Cover Sheet */}
              <div className="radj-print-sheet">
                <div className="radj-memo-title-row">
                  <div className="radj-memo-title">บันทึกข้อความ</div>
                  <div style={{ textAlign: 'right', fontSize: '0.82rem' }}>
                    <div><strong>{hospital.hospitalName || 'โรงพยาบาล'}</strong></div>
                    <div>เลขที่เอกสารระบบ: {previewData.memoNo}</div>
                  </div>
                </div>

                <div className="radj-memo-meta">
                  <div className="full">
                    <strong>ส่วนราชการ:</strong> {previewData.departmentName} ({hospital.hospitalName || 'โรงพยาบาล'})
                  </div>
                  <div>
                    <strong>ที่:</strong> {previewData.docBookNo || '...........................................'}
                  </div>
                  <div>
                    <strong>วันที่:</strong> {formatThaiDate(previewData.memoDate)}
                  </div>
                  <div className="full">
                    <strong>เรื่อง:</strong> {previewData.subject}
                  </div>
                  <div className="full" style={{ borderBottom: '1px solid #94a3b8', paddingBottom: 6 }}>
                    <strong>เรียน:</strong> {previewData.toRecipient}
                  </div>
                </div>

                <p className="radj-memo-paragraph">
                  {previewData.reasonSummary}
                  {previewData.periodLabel ? ` (อ้างอิงงวดตั้งบัญชีลูกหนี้: ${previewData.periodLabel})` : ''}
                </p>
                <p className="radj-memo-paragraph">
                  จึงขอส่งสรุปการเปลี่ยนแปลงลูกหนี้สิทธิแยกตามรหัสบัญชี จำนวนทั้งสิ้น{' '}
                  <strong>{previewData.items.length} รายการ</strong> (รวมบัญชีรายตัวแนบท้ายเอกสารนี้) ดังนี้
                </p>

                <table className="radj-print-table">
                  <thead>
                    <tr>
                      <th style={{ width: 42 }}>ลำดับ</th>
                      <th style={{ width: 120 }}>รหัสบัญชี</th>
                      <th>ชื่อบัญชีลูกหนี้สิทธิ</th>
                      <th className="num" style={{ width: 70 }}>รายการลด</th>
                      <th className="num" style={{ width: 110 }}>ยอดลด (เครดิต)</th>
                      <th className="num" style={{ width: 70 }}>รายการเพิ่ม</th>
                      <th className="num" style={{ width: 110 }}>ยอดเพิ่ม (เดบิต)</th>
                      <th className="num" style={{ width: 110 }}>สุทธิ (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.accountSummary.map((acc, idx) => (
                      <tr key={acc.debtor_code}>
                        <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                        <td style={{ textAlign: 'center' }}>{acc.debtor_code}</td>
                        <td>{acc.debtor_name}</td>
                        <td className="num">{acc.decrease_cases}</td>
                        <td className="num">{formatMoney(acc.decrease_amount)}</td>
                        <td className="num">{acc.increase_cases}</td>
                        <td className="num">{formatMoney(acc.increase_amount)}</td>
                        <td className="num"><strong>{formatMoney(acc.net_change)}</strong></td>
                      </tr>
                    ))}
                    <tr style={{ background: '#f8fafc', fontWeight: 700 }}>
                      <td colSpan={3} style={{ textAlign: 'right' }}>รวมทั้งสิ้น</td>
                      <td className="num">{previewTotals.decCases}</td>
                      <td className="num">{formatMoney(previewTotals.decAmt)}</td>
                      <td className="num">{previewTotals.incCases}</td>
                      <td className="num">{formatMoney(previewTotals.incAmt)}</td>
                      <td className="num">{formatMoney(previewData.netDiff)}</td>
                    </tr>
                  </tbody>
                </table>

                <div style={{ fontSize: '0.84rem', marginBottom: 14 }}>
                  <strong>สรุปยอดรวม:</strong> ยอดลูกหนี้เดิม <strong>{formatMoney(previewData.totalOld)} บาท</strong> →
                  ยอดลูกหนี้ใหม่ <strong>{formatMoney(previewData.totalNew)} บาท</strong>{' '}
                  (ผลต่างสุทธิ <strong>{formatMoney(previewData.netDiff)} บาท</strong> —{' '}
                  <em>{numberToThaiBaht(previewData.netDiff)}</em>)
                </div>

                <p className="radj-memo-paragraph">
                  จึงเรียนมาเพื่อโปรดพิจารณาและดำเนินการปรับปรุงบัญชีลูกหนี้ต่อไป
                </p>

                <div className="radj-sig-grid">
                  <div>
                    <div className="radj-sig-line" />
                    <div>(ลงชื่อ) ..................................................</div>
                    <div>({previewData.preparedName || '........................................'})</div>
                    <div>{previewData.preparedPos || 'ผู้จัดทำ'}</div>
                  </div>
                  <div>
                    <div className="radj-sig-line" />
                    <div>(ลงชื่อ) ..................................................</div>
                    <div>({previewData.reviewerName || '........................................'})</div>
                    <div>{previewData.reviewerPos || 'ผู้ตรวจสอบ'}</div>
                  </div>
                  <div>
                    <div className="radj-sig-line" />
                    <div>(ลงชื่อ) ..................................................</div>
                    <div>({previewData.approverName || '........................................'})</div>
                    <div>{previewData.approverPos || 'ผู้อนุมัติ'}</div>
                  </div>
                </div>
              </div>

              {/* PAGE 2+: Itemized Attachment */}
              <div className="radj-print-sheet radj-page-break">
                <div className="radj-memo-title-row">
                  <div>
                    <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
                      บัญชีรายตัวแนบท้ายหนังสือขอเปลี่ยนแปลงลูกหนี้สิทธิ์
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#334155' }}>
                      เอกสารแนบหนังสือเลขที่: {previewData.memoNo}
                      {previewData.docBookNo ? ` (ที่ ${previewData.docBookNo})` : ''} • วันที่ {formatThaiDate(previewData.memoDate)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', fontSize: '0.8rem' }}>
                    <strong>{hospital.hospitalName || 'โรงพยาบาล'}</strong>
                    <div>รวม {previewData.items.length} รายการ</div>
                  </div>
                </div>

                <table className="radj-print-table is-attachment">
                  <thead>
                    <tr>
                      <th style={{ width: 28 }}>#</th>
                      <th style={{ width: 34 }}>OP/IP</th>
                      <th style={{ width: 68 }}>วันที่บริการ</th>
                      <th style={{ width: 60 }}>HN</th>
                      <th style={{ width: 78 }}>VN / AN</th>
                      <th>ชื่อ-สกุล</th>
                      <th>สิทธิ์เดิม / รหัสบัญชี</th>
                      <th className="num" style={{ width: 66 }}>ยอดเดิม</th>
                      <th>สิทธิ์ใหม่ / รหัสบัญชี</th>
                      <th className="num" style={{ width: 66 }}>ยอดใหม่</th>
                      <th className="num" style={{ width: 66 }}>ผลต่าง</th>
                      <th>เหตุผล</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.items.map((it, idx) => (
                      <tr key={`${it.visit_key}-${idx}`}>
                        <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                        <td style={{ textAlign: 'center' }}>{it.patient_type}</td>
                        <td style={{ textAlign: 'center' }}>{it.service_date}</td>
                        <td style={{ textAlign: 'center' }}>{it.hn}</td>
                        <td style={{ textAlign: 'center' }}>{it.patient_type === 'IPD' ? it.an : it.vn}</td>
                        <td>{it.patient_name}</td>
                        <td>
                          {it.old_pttype ? `${it.old_pttype} (${it.old_debtor_code || '-'})` : '-'}
                        </td>
                        <td className="num">{formatMoney(it.old_net_debt)}</td>
                        <td>
                          {it.new_pttype ? `${it.new_pttype} (${it.new_debtor_code || '-'})` : '-'}
                        </td>
                        <td className="num">{formatMoney(it.new_net_debt)}</td>
                        <td className="num"><strong>{formatMoney(it.diff_amount)}</strong></td>
                        <td>{it.reason || CHANGE_TYPE_META[it.change_type]?.label || ''}</td>
                      </tr>
                    ))}
                    <tr style={{ background: '#f8fafc', fontWeight: 700 }}>
                      <td colSpan={7} style={{ textAlign: 'right' }}>รวมทั้งสิ้น ({previewData.items.length} รายการ)</td>
                      <td className="num">{formatMoney(previewData.totalOld)}</td>
                      <td />
                      <td className="num">{formatMoney(previewData.totalNew)}</td>
                      <td className="num">{formatMoney(previewData.netDiff)}</td>
                      <td />
                    </tr>
                  </tbody>
                </table>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 28, textAlign: 'center', fontSize: '0.82rem' }}>
                  <div style={{ minWidth: 260 }}>
                    <div>(ลงชื่อ) .................................................. ผู้รับรองข้อมูลรายตัว</div>
                    <div style={{ marginTop: 4 }}>({previewData.preparedName || '........................................'})</div>
                    <div>{previewData.preparedPos || 'ผู้จัดทำ'}</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="radj-modal-footer no-print">
              <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                💡 เมื่อกด &ldquo;บันทึกออกเลขหนังสือ&rdquo; ระบบจะเก็บประวัติเลขที่ ADJ-YYYYMM-XXXX และข้อมูลรายตัวไว้พิมพ์ย้อนหลังได้เสมอ
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {memoModalMode === 'compose' && (
                  <button
                    type="button"
                    className="radj-btn is-success"
                    onClick={() => void handleSaveMemo()}
                    disabled={savingMemo || previewData.items.length === 0}
                  >
                    {savingMemo ? '⏳ กำลังบันทึก...' : '💾 บันทึกออกเลขหนังสือ'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
