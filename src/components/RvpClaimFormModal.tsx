import React, { useEffect, useState } from 'react';
import {
  fetchRvpClaimVisitContext,
  openAttachmentWithAuth,
  saveRvpClaimRequest,
  type RvpBenefitType,
  type RvpClaimRequestRecord,
  type RvpClaimStatus,
  type RvpClaimVisitContext,
} from '../services/hosxpService';

export interface RvpClaimModalVisitTarget {
  patient_type: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
  hn: string;
  patient_name: string;
}

interface RvpClaimFormModalProps {
  open: boolean;
  visit: RvpClaimModalVisitTarget | null;
  onClose: () => void;
  onSaved?: (saved: RvpClaimRequestRecord) => void;
  onApplyToSettlement?: (saved: RvpClaimRequestRecord) => void;
  onOpenClaimDocs?: (visit: RvpClaimModalVisitTarget) => void;
}

const BENEFIT_TYPE_LABELS: Record<RvpBenefitType, string> = {
  INITIAL_30K: 'ค่ารักษาเบื้องต้น (ไม่เกิน 30,000 บาท)',
  EXCESS_FAULT: 'ค่ารักษาตามจริง/ฝ่ายถูก (สูงสุด 80,000 บาท)',
  DEAD_OR_DISABILITY: 'ค่าเสียหายเบื้องต้น กรณีเสียชีวิต/ทุพพลภาพ',
  OTHER: 'กรณีอื่นๆ / กองทุนทดแทนผู้ประสบภัย',
};

const CLAIM_STATUS_META: Record<RvpClaimStatus, { label: string; badgeClass: string }> = {
  DRAFT: { label: 'ร่างเอกสาร', badgeClass: 'is-draft' },
  SUBMITTED: { label: 'ส่งเบิก พ.ร.บ. แล้ว', badgeClass: 'is-submitted' },
  PARTIAL_SETTLED: { label: 'ตัดหนี้บางส่วน', badgeClass: 'is-partial' },
  SETTLED: { label: 'ตัดลูกหนี้ครบแล้ว', badgeClass: 'is-settled' },
  CANCELLED: { label: 'ยกเลิกแล้ว', badgeClass: 'is-cancelled' },
};

const formatCurrency = (val: number | null | undefined): string =>
  Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatThaiDate = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return dateStr;
  const year = Number(parts[0]) + 543;
  const monthNames = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  return `${day} ${monthNames[monthIdx] || parts[1]} ${year}`;
};

const numberToThaiBaht = (num: number): string => {
  if (!Number.isFinite(num) || num <= 0) return 'ศูนย์บาทถ้วน';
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
  const fixed = num.toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  const bahtText = `${readInt(intPart)}บาท`;
  if (decPart === '00') return `${bahtText}ถ้วน`;
  return `${bahtText}${readInt(decPart)}สตางค์`;
};

export const RvpClaimFormModal: React.FC<RvpClaimFormModalProps> = ({
  open,
  visit,
  onClose,
  onSaved,
  onApplyToSettlement,
  onOpenClaimDocs,
}) => {
  const [activeTab, setActiveTab] = useState<'form' | 'print'>('form');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [context, setContext] = useState<RvpClaimVisitContext | null>(null);
  const [savedRecord, setSavedRecord] = useState<RvpClaimRequestRecord | null>(null);

  // Form fields
  const [benefitType, setBenefitType] = useState<RvpBenefitType>('INITIAL_30K');
  const [accidentDate, setAccidentDate] = useState('');
  const [accidentPlace, setAccidentPlace] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [policyNo, setPolicyNo] = useState('');
  const [insuranceCompany, setInsuranceCompany] = useState('');
  const [rvpClaimRef, setRvpClaimRef] = useState('');
  const [requestedAmount, setRequestedAmount] = useState('0');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [pdx, setPdx] = useState('');
  const [pdxName, setPdxName] = useState('');
  const [clinicalSummary, setClinicalSummary] = useState('');
  const [note, setNote] = useState('');
  const [showItemDetail, setShowItemDetail] = useState(false);
  const [includePowerOfAttorney, setIncludePowerOfAttorney] = useState(true);

  const patientType = visit?.patient_type;
  const vn = visit?.vn || null;
  const an = visit?.an || null;

  useEffect(() => {
    if (!open || !visit || !patientType) return;
    let active = true;
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    setActiveTab('form');

    fetchRvpClaimVisitContext({ patient_type: patientType, vn, an })
      .then((ctx) => {
        if (!active) return;
        setContext(ctx);
        const existing = ctx.existing_claim;
        setSavedRecord(existing);

        if (existing) {
          setBenefitType(existing.claim_benefit_type || 'INITIAL_30K');
          setAccidentDate(existing.accident_date || ctx.visit.vstdate || '');
          setAccidentPlace(existing.accident_place || '');
          setVehiclePlate(existing.vehicle_plate || '');
          setPolicyNo(existing.policy_no || '');
          setInsuranceCompany(existing.insurance_company || '');
          setRvpClaimRef(existing.rvp_claim_ref || '');
          setRequestedAmount(String(existing.requested_amount ?? ctx.visit.net_debt));
          setApprovedAmount(
            existing.approved_amount !== null && existing.approved_amount !== undefined
              ? String(existing.approved_amount)
              : ''
          );
          setPdx(existing.pdx || ctx.visit.pdx || '');
          setPdxName(existing.pdx_name || ctx.visit.pdx_name || '');
          setClinicalSummary(
            existing.clinical_summary ||
              [ctx.clinical.cc, ctx.clinical.hpi].filter(Boolean).join(' / ') ||
              ''
          );
          setNote(existing.note || '');
        } else {
          const initialCap = Math.min(30000, Math.max(0, ctx.visit.net_debt));
          setBenefitType('INITIAL_30K');
          setAccidentDate(ctx.visit.vstdate || '');
          setAccidentPlace('');
          setVehiclePlate('');
          setPolicyNo('');
          setInsuranceCompany('');
          setRvpClaimRef('');
          setRequestedAmount(String(initialCap));
          setApprovedAmount('');
          setPdx(ctx.visit.pdx || '');
          setPdxName(ctx.visit.pdx_name || '');
          setClinicalSummary([ctx.clinical.cc, ctx.clinical.hpi].filter(Boolean).join(' / ') || '');
          setNote('');
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลผู้ป่วยได้');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, visit, patientType, vn, an]);

  if (!open || !visit) return null;

  const handleSave = async (
    targetStatus: 'DRAFT' | 'SUBMITTED'
  ): Promise<RvpClaimRequestRecord | null> => {
    if (!context) return null;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const saved = await saveRvpClaimRequest({
        patient_type: context.visit.patient_type,
        vn: context.visit.vn,
        an: context.visit.an,
        hn: context.visit.hn,
        cid: context.visit.cid,
        patient_name: context.visit.patient_name,
        vstdate: context.visit.vstdate,
        dchdate: context.visit.dchdate,
        pttype: context.visit.pttype,
        pttype_name: context.visit.pttype_name,
        debtor_account_code: context.visit.debtor_account_code,
        debtor_account_name: context.visit.debtor_account_name,
        accident_date: accidentDate || null,
        accident_place: accidentPlace || null,
        vehicle_plate: vehiclePlate || null,
        policy_no: policyNo || null,
        insurance_company: insuranceCompany || null,
        rvp_claim_ref: rvpClaimRef || null,
        claim_benefit_type: benefitType,
        total_hospital_charge: context.visit.total_hospital_charge,
        paid_by_patient: context.visit.paid_by_patient,
        requested_amount: Number(requestedAmount || 0),
        approved_amount: approvedAmount.trim() !== '' ? Number(approvedAmount) : null,
        pdx: pdx || null,
        pdx_name: pdxName || null,
        clinical_summary: clinicalSummary || null,
        note: note || null,
        status: targetStatus,
      });
      setSavedRecord(saved);
      const missingReqLabels = (context.doc_checklist || [])
        .filter((d) => d.required && !context.attachments.some((a) => a.doc_type === d.code))
        .map((d) => d.label);
      const missingSuffix =
        targetStatus === 'SUBMITTED' && missingReqLabels.length > 0
          ? ` ⚠️ เตือน: ยังขาดเอกสารบังคับ ${missingReqLabels.length} รายการ (${missingReqLabels.join(', ')})`
          : '';
      setSuccessMsg(
        `บันทึกเอกสารขอเบิก พ.ร.บ. เลขที่ ${saved.claim_doc_no} เรียบร้อยแล้ว (${CLAIM_STATUS_META[saved.status]?.label || saved.status})${missingSuffix}`
      );
      onSaved?.(saved);
      return saved;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกคำขอเบิก พ.ร.บ. ไม่สำเร็จ');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    setActiveTab('print');
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleApplySettlementClick = async () => {
    let recordToApply = savedRecord;
    if (!recordToApply) {
      recordToApply = await handleSave('SUBMITTED');
      if (!recordToApply) return;
    }
    onApplyToSettlement?.(recordToApply);
  };

  const currentStatus: RvpClaimStatus = savedRecord?.status || 'DRAFT';
  const statusMeta = CLAIM_STATUS_META[currentStatus] || CLAIM_STATUS_META.DRAFT;
  const parsedRequested = Math.max(0, Number(requestedAmount || 0));
  const displayDocNo = savedRecord?.claim_doc_no || 'รอออกเลขที่อัตโนมัติ (เมื่อบันทึก)';

  const requiredDocs = (context?.doc_checklist || []).filter((d) => d.required);
  const attachedDocTypes = new Set((context?.attachments || []).map((a) => a.doc_type));
  const missingRequiredDocs = requiredDocs.filter((d) => !attachedDocTypes.has(d.code));

  return (
    <div className="voucher-modal-overlay" onClick={onClose}>
      <div
        className="voucher-modal-container"
        style={{ maxWidth: '1040px', width: '96vw' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="voucher-modal-header no-print">
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>🚑 แบบฟอร์มคำขอเบิกค่ารักษาพยาบาล พ.ร.บ. (รายบุคคล)</span>
              <span className={`rvp-status-pill ${statusMeta.badgeClass}`}>{statusMeta.label}</span>
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#475569' }}>
              HN {visit.hn} • {visit.patient_name} ({visit.patient_type}{' '}
              {visit.patient_type === 'IPD' ? `AN ${visit.an}` : `VN ${visit.vn}`}) • เลขเอกสาร:{' '}
              <strong>{displayDocNo}</strong>
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn-secondary ${activeTab === 'form' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('form')}
            >
              ✏️ กรอกข้อมูลคำขอเบิก
            </button>
            <button
              type="button"
              className={`btn-secondary ${activeTab === 'print' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('print')}
            >
              📄 ตัวอย่างเอกสาร A4
            </button>
            <button type="button" className="btn-secondary" onClick={handlePrint} disabled={loading || !context}>
              🖨️ พิมพ์ A4
            </button>
            <button type="button" className="btn-secondary" onClick={onClose}>
              ✕ ปิด
            </button>
          </div>
        </div>

        {error && (
          <div className="settlement-alert is-error no-print" style={{ margin: '12px 20px 0' }}>
            ❌ {error}
          </div>
        )}
        {successMsg && (
          <div className="settlement-alert is-success no-print" style={{ margin: '12px 20px 0' }}>
            ✅ {successMsg}
          </div>
        )}

        <div className="voucher-modal-body">
          {loading && (
            <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
              ⏳ กำลังดึงข้อมูลค่ารักษาและวินิจฉัยจาก HOSxP...
            </div>
          )}

          {!loading && context && activeTab === 'form' && (
            <div className="rvp-form-content">
              {/* Patient & Debt Summary Banner */}
              <div className="rvp-summary-banner">
                <div>
                  <span className="rvp-summary-label">ยอดค่ารักษาทั้งหมด (HOSxP)</span>
                  <strong>{formatCurrency(context.visit.total_hospital_charge)} ฿</strong>
                </div>
                <div>
                  <span className="rvp-summary-label">ผู้ป่วยชำระเอง</span>
                  <strong>{formatCurrency(context.visit.paid_by_patient)} ฿</strong>
                </div>
                <div>
                  <span className="rvp-summary-label">ยอดตั้งหนี้สุทธิ</span>
                  <strong style={{ color: '#0369a1' }}>{formatCurrency(context.visit.net_debt)} ฿</strong>
                </div>
                <div>
                  <span className="rvp-summary-label">ตัดบัญชีลูกหนี้แล้ว</span>
                  <strong style={{ color: '#15803d' }}>
                    {formatCurrency(context.settlement_summary.settled_amount)} ฿
                    {context.settlement_summary.settlement_no ? ` (${context.settlement_summary.settlement_no})` : ''}
                  </strong>
                </div>
              </div>

              {/* Accident & Policy Details */}
              <div className="rvp-section-card">
                <h4>1. ข้อมูลอุบัติเหตุ กรมธรรม์ และวงเงินขอเบิก พ.ร.บ.</h4>
                <div className="rvp-form-grid">
                  <label>
                    <span>ประเภทวงเงินคุ้มครอง พ.ร.บ.</span>
                    <select
                      value={benefitType}
                      onChange={(e) => setBenefitType(e.target.value as RvpBenefitType)}
                    >
                      {Object.entries(BENEFIT_TYPE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>วันที่เกิดอุบัติเหตุ</span>
                    <input
                      type="date"
                      value={accidentDate}
                      onChange={(e) => setAccidentDate(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>เลขทะเบียนรถ / คันที่เกี่ยวข้อง</span>
                    <input
                      type="text"
                      placeholder="เช่น กข 1234 สกลนคร"
                      value={vehiclePlate}
                      onChange={(e) => setVehiclePlate(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>สถานที่เกิดเหตุ</span>
                    <input
                      type="text"
                      placeholder="เช่น ถนนนิตโย ต.โคกศรีสุพรรณ"
                      value={accidentPlace}
                      onChange={(e) => setAccidentPlace(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>บริษัทประกันภัย / กปภ.</span>
                    <input
                      type="text"
                      placeholder="เช่น บริษัท กลางคุ้มครองผู้ประสบภัยจากรถ จำกัด"
                      value={insuranceCompany}
                      onChange={(e) => setInsuranceCompany(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>เลขที่กรมธรรม์ พ.ร.บ.</span>
                    <input
                      type="text"
                      placeholder="ระบุเลขที่กรมธรรม์"
                      value={policyNo}
                      onChange={(e) => setPolicyNo(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>เลขที่เคลม / เลขรับแจ้ง (e-Claim Ref)</span>
                    <input
                      type="text"
                      placeholder="เช่น RVP-EC-69000123"
                      value={rvpClaimRef}
                      onChange={(e) => setRvpClaimRef(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>ยอดเงินขอเบิก พ.ร.บ. (บาท) *</span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={requestedAmount}
                        onChange={(e) => setRequestedAmount(e.target.value)}
                        style={{ flex: 1, fontWeight: 700, color: '#0369a1' }}
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ whiteSpace: 'nowrap', fontSize: '0.75rem', padding: '4px 8px' }}
                        onClick={() =>
                          setRequestedAmount(String(Math.min(30000, context.visit.net_debt)))
                        }
                        title="คำนวณไม่เกิน 30,000 บาท"
                      >
                        30K
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ whiteSpace: 'nowrap', fontSize: '0.75rem', padding: '4px 8px' }}
                        onClick={() => setRequestedAmount(String(context.visit.net_debt))}
                        title="ใช้ยอดตั้งหนี้สุทธิทั้งหมด"
                      >
                        เต็ม
                      </button>
                    </div>
                  </label>
                  <label>
                    <span>ยอดที่บริษัทอนุมัติจ่าย (ถ้าทราบแล้ว)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="เว้นว่างได้"
                      value={approvedAmount}
                      onChange={(e) => setApprovedAmount(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              {/* Clinical Diagnosis Summary */}
              <div className="rvp-section-card">
                <h4>2. ข้อมูลการวินิจฉัยโรคและอาการบาดเจ็บ (ดึงจาก HOSxP)</h4>
                <div className="rvp-form-grid">
                  <label>
                    <span>รหัสวินิจฉัยหลัก (ICD-10 PDX)</span>
                    <input
                      type="text"
                      value={pdx}
                      onChange={(e) => setPdx(e.target.value)}
                      placeholder="เช่น S06.0"
                    />
                  </label>
                  <label style={{ gridColumn: 'span 2' }}>
                    <span>ชื่อการวินิจฉัยหลัก</span>
                    <input
                      type="text"
                      value={pdxName}
                      onChange={(e) => setPdxName(e.target.value)}
                    />
                  </label>
                </div>
                {context.clinical.diagnoses.length > 0 && (
                  <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {context.clinical.diagnoses.map((dx, idx) => (
                      <span key={`${dx.code}-${idx}`} className="rvp-dx-chip">
                        <strong>{dx.code}</strong> {dx.name} ({dx.type})
                      </span>
                    ))}
                  </div>
                )}
                <div className="rvp-form-grid" style={{ marginTop: '10px' }}>
                  <label style={{ gridColumn: 'span 2' }}>
                    <span>สรุปอาการสำคัญ / การรักษาที่ให้</span>
                    <textarea
                      rows={2}
                      value={clinicalSummary}
                      onChange={(e) => setClinicalSummary(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>หมายเหตุเพิ่มเติม (งานประกัน/การเงิน)</span>
                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="เช่น นัดส่งเอกสารเพิ่มเติม / รอใบรับรองแพทย์"
                    />
                  </label>
                </div>
              </div>

              {/* Grouped Expense Summary from HOSxP */}
              <div className="rvp-section-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <h4 style={{ margin: 0 }}>
                    3. สรุปค่ารักษาพยาบาลแยกหมวด ({context.income_groups.length} หมวด • {context.items.length} รายการ)
                  </h4>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                    onClick={() => setShowItemDetail((v) => !v)}
                  >
                    {showItemDetail ? 'ซ่อนรายการย่อย' : 'ดูรายการย่อยทั้งหมด'}
                  </button>
                </div>
                <table className="voucher-summary-table">
                  <thead>
                    <tr>
                      <th>หมวดค่ารักษาพยาบาล</th>
                      <th className="num">จำนวนรายการ</th>
                      <th className="num">ยอดเงิน (บาท)</th>
                      <th className="num">ส่วนลด</th>
                      <th className="num">ยอดสุทธิ (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {context.income_groups.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: '#64748b' }}>
                          ไม่พบรายการค่ารักษาใน HOSxP
                        </td>
                      </tr>
                    ) : (
                      context.income_groups.map((grp, idx) => (
                        <tr key={`${grp.income_name}-${idx}`}>
                          <td>{grp.income_name}</td>
                          <td className="num">{grp.item_count}</td>
                          <td className="num">{formatCurrency(grp.amount)}</td>
                          <td className="num">{formatCurrency(grp.discount)}</td>
                          <td className="num"><strong>{formatCurrency(grp.net_amount)}</strong></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {showItemDetail && context.items.length > 0 && (
                  <div style={{ marginTop: '10px', maxHeight: '220px', overflowY: 'auto' }}>
                    <table className="voucher-summary-table">
                      <thead>
                        <tr>
                          <th>รายการยา / หัตถการ / เวชภัณฑ์</th>
                          <th>หมวด</th>
                          <th className="num">จำนวน</th>
                          <th className="num">ราคา/หน่วย</th>
                          <th className="num">รวมสุทธิ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {context.items.map((item, idx) => (
                          <tr key={`${item.item_name}-${idx}`}>
                            <td>{item.item_name}</td>
                            <td>{item.income_name}</td>
                            <td className="num">{item.qty}</td>
                            <td className="num">{formatCurrency(item.unit_price)}</td>
                            <td className="num">{formatCurrency(item.sum_price - item.discount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Claim Attachments */}
              <div className="rvp-section-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <h4 style={{ margin: 0 }}>
                    4. เอกสารประกอบการขอเบิกที่แนบไว้ ({context.attachments.length} ไฟล์)
                  </h4>
                  {onOpenClaimDocs && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: '0.8rem', padding: '5px 10px' }}
                      onClick={() => onOpenClaimDocs(visit)}
                    >
                      📎 จัดการ/แนบเอกสาร พ.ร.บ.
                    </button>
                  )}
                </div>
                {requiredDocs.length > 0 && missingRequiredDocs.length > 0 && (
                  <div className="rvp-warning-banner">
                    <span>⚠️</span>
                    <div>
                      <strong>แจ้งเตือนเอกสารประกอบการส่งเบิก พ.ร.บ. ยังไม่ครบ ({requiredDocs.length - missingRequiredDocs.length}/{requiredDocs.length} หมวดบังคับ):</strong>{' '}
                      ยังขาด {missingRequiredDocs.map((d) => d.label).join(', ')} (ยังสามารถบันทึกส่งเบิกได้ แต่ควรแนบให้ครบก่อนยื่น e-Claim)
                    </div>
                  </div>
                )}
                {requiredDocs.length > 0 && missingRequiredDocs.length === 0 && (
                  <div className="rvp-doc-complete-banner">
                    ✅ แนบเอกสารบังคับครบทั้ง {requiredDocs.length}/{requiredDocs.length} หมวดแล้ว พร้อมยื่นส่งเบิก e-Claim พ.ร.บ.
                  </div>
                )}
                {context.attachments.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                    ยังไม่มีไฟล์แนบในรายนี้ (สามารถกดปุ่ม &ldquo;จัดการ/แนบเอกสาร พ.ร.บ.&rdquo; เพื่ออัปโหลดใบเสร็จ สำเนาบัตร สำเนา พ.ร.บ. หรือรายงาน ตร. ได้)
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {context.attachments.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        className="btn-secondary"
                        style={{ fontSize: '0.8rem', padding: '5px 10px' }}
                        onClick={() => openAttachmentWithAuth(att.id, att.original_filename)}
                      >
                        📄 {att.doc_label || att.doc_type}: {att.original_filename}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Print Preview A4 Sheet */}
          {!loading && context && activeTab === 'print' && (
            <>
              <div className="rvp-print-toolbar no-print">
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={includePowerOfAttorney}
                    onChange={(e) => setIncludePowerOfAttorney(e.target.checked)}
                  />
                  <span>แนบพิมพ์หน้า 2: หนังสือมอบอำนาจให้โรงพยาบาลรับเงินค่าเสียหายเบื้องต้นแทนผู้ประสบภัย</span>
                </label>
              </div>

              <div className="rvp-print-sheet">
              <div className="rvp-print-header">
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
                    {context.hospital.hospital_name || 'โรงพยาบาล'}
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: '0.85rem', color: '#334155' }}>
                    รหัสสถานพยาบาล: {context.hospital.hospital_code || '-'}
                  </p>
                </div>
                <div style={{ textAlign: 'right', fontSize: '0.85rem' }}>
                  <div>
                    เลขที่คำขอเบิก: <strong>{displayDocNo}</strong>
                  </div>
                  <div>วันที่ออกเอกสาร: {formatThaiDate(new Date().toISOString().slice(0, 10))}</div>
                  {rvpClaimRef && (
                    <div>
                      เลขรับแจ้ง/เคลม: <strong>{rvpClaimRef}</strong>
                    </div>
                  )}
                </div>
              </div>

              <div className="rvp-print-title">
                หนังสือขอเบิกเงินค่ารักษาพยาบาลผู้ประสบภัยจากรถ (พ.ร.บ. พ.ศ. 2535)
              </div>

              <div className="voucher-meta-grid" style={{ marginBottom: '12px' }}>
                <div>
                  <span>ชื่อ-สกุลผู้ประสบภัย:</span>
                  <strong>{context.visit.patient_name}</strong>
                </div>
                <div>
                  <span>HN / เลขบัตรประชาชน:</span>
                  <strong>
                    {context.visit.hn} / {context.visit.cid || '-'}
                  </strong>
                </div>
                <div>
                  <span>ประเภทบริการ / เลขที่:</span>
                  <strong>
                    {context.visit.patient_type}{' '}
                    {context.visit.patient_type === 'IPD'
                      ? `AN ${context.visit.an}`
                      : `VN ${context.visit.vn}`}
                  </strong>
                </div>
                <div>
                  <span>วันที่รับบริการ / จำหน่าย:</span>
                  <strong>
                    {formatThaiDate(context.visit.vstdate)}
                    {context.visit.dchdate ? ` – ${formatThaiDate(context.visit.dchdate)}` : ''}
                  </strong>
                </div>
                <div>
                  <span>บริษัทประกันภัย / กปภ.:</span>
                  <strong>{insuranceCompany || '-'}</strong>
                </div>
                <div>
                  <span>เลขที่กรมธรรม์ / ทะเบียนรถ:</span>
                  <strong>
                    {policyNo || '-'} / {vehiclePlate || '-'}
                  </strong>
                </div>
                <div>
                  <span>วันที่เกิดเหตุ / สถานที่:</span>
                  <strong>
                    {formatThaiDate(accidentDate)} {accidentPlace ? `(${accidentPlace})` : ''}
                  </strong>
                </div>
                <div>
                  <span>ประเภทสิทธิ / วงเงินขอเบิก:</span>
                  <strong>{BENEFIT_TYPE_LABELS[benefitType]}</strong>
                </div>
              </div>

              <div style={{ marginBottom: '12px', fontSize: '0.88rem', lineHeight: 1.5 }}>
                <strong>การวินิจฉัยโรค (ICD-10):</strong>{' '}
                {pdx ? `${pdx} – ${pdxName || ''}` : '-'}
                {clinicalSummary ? (
                  <div>
                    <strong>สรุปอาการและการรักษา:</strong> {clinicalSummary}
                  </div>
                ) : null}
              </div>

              <table className="voucher-summary-table" style={{ marginBottom: '12px' }}>
                <thead>
                  <tr>
                    <th style={{ width: '50px' }}>ลำดับ</th>
                    <th>หมวดรายการค่ารักษาพยาบาล</th>
                    <th className="num">จำนวนรายการ</th>
                    <th className="num">จำนวนเงิน (บาท)</th>
                    <th className="num">ส่วนลด (บาท)</th>
                    <th className="num">สุทธิ (บาท)</th>
                  </tr>
                </thead>
                <tbody>
                  {context.income_groups.map((grp, idx) => (
                    <tr key={`${grp.income_name}-${idx}`}>
                      <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                      <td>{grp.income_name}</td>
                      <td className="num">{grp.item_count}</td>
                      <td className="num">{formatCurrency(grp.amount)}</td>
                      <td className="num">{formatCurrency(grp.discount)}</td>
                      <td className="num">{formatCurrency(grp.net_amount)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'right' }}>
                      <strong>รวมค่ารักษาพยาบาลทั้งสิ้น</strong>
                    </td>
                    <td className="num">
                      <strong>{formatCurrency(context.visit.total_hospital_charge)}</strong>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'right' }}>
                      หัก ผู้ป่วยชำระเอง / สิทธิอื่น
                    </td>
                    <td className="num">{formatCurrency(context.visit.paid_by_patient)}</td>
                  </tr>
                  <tr style={{ background: '#f8fafc' }}>
                    <td colSpan={5} style={{ textAlign: 'right' }}>
                      <strong>ยอดเงินที่ขอเบิกตาม พ.ร.บ. ครั้งนี้ ({numberToThaiBaht(parsedRequested)})</strong>
                    </td>
                    <td className="num">
                      <strong>{formatCurrency(parsedRequested)}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>

              <div style={{ fontSize: '0.84rem', marginBottom: '16px' }}>
                <strong>รหัสบัญชีลูกหนี้:</strong> {context.visit.debtor_account_code || '-'}{' '}
                {context.visit.debtor_account_name || ''}
                {note ? ` • หมายเหตุ: ${note}` : ''}
              </div>

              <div className="voucher-signature-grid">
                <div>
                  <div className="sig-line" />
                  <p>ผู้จัดทำเอกสาร / เจ้าพนักงานการเงิน</p>
                  <span>วันที่ ........../........../..........</span>
                </div>
                <div>
                  <div className="sig-line" />
                  <p>ผู้ตรวจสอบ / หัวหน้างานประกันสุขภาพ</p>
                  <span>วันที่ ........../........../..........</span>
                </div>
                <div>
                  <div className="sig-line" />
                  <p>ผู้อำนวยการ / ผู้มีอำนาจลงนาม</p>
                  <span>วันที่ ........../........../..........</span>
                </div>
              </div>
              </div>

              {includePowerOfAttorney && (
                <div className="rvp-print-sheet rvp-page-break">
                  <div className="rvp-print-header">
                    <div>
                      <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
                        {context.hospital.hospital_name || 'โรงพยาบาล'}
                      </h2>
                      <p style={{ margin: '2px 0 0', fontSize: '0.84rem', color: '#334155' }}>
                        เอกสารแนบคำขอเบิกเลขที่: {displayDocNo} • HN {context.visit.hn}
                      </p>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '0.84rem' }}>
                      <div>เขียนที่ {context.hospital.hospital_name || 'โรงพยาบาล'}</div>
                      <div>วันที่ {formatThaiDate(new Date().toISOString().slice(0, 10))}</div>
                    </div>
                  </div>

                  <div className="rvp-print-title">
                    หนังสือมอบอำนาจให้สถานพยาบาลรับเงินค่าเสียหายเบื้องต้น/ค่ารักษาพยาบาลแทนผู้ประสบภัย (พ.ร.บ. พ.ศ. 2535)
                  </div>

                  <div className="rvp-poa-body">
                    <p>
                      ข้าพเจ้า <strong>{context.visit.patient_name || '....................................................'}</strong>{' '}
                      เลขประจำตัวประชาชน <strong>{context.visit.cid || '........................................'}</strong>{' '}
                      อายุ <strong>{context.visit.age_y !== null && context.visit.age_y !== undefined ? `${context.visit.age_y} ปี` : '...... ปี'}</strong>{' '}
                      อยู่บ้านเลขที่ <strong>{context.visit.address_text || '..................................................................................'}</strong>{' '}
                      โทรศัพท์ <strong>{context.visit.phone || '..............................'}</strong>
                    </p>
                    <p>
                      เป็นผู้ประสบภัยจากรถ / ผู้มีสิทธิรับเงินค่าเสียหายเบื้องต้นตามพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ พ.ศ. 2535{' '}
                      เหตุเกิดเมื่อวันที่ <strong>{formatThaiDate(accidentDate)}</strong>{' '}
                      ณ <strong>{accidentPlace || '....................................................'}</strong>{' '}
                      รถหมายเลขทะเบียน <strong>{vehiclePlate || '..............................'}</strong>{' '}
                      กรมธรรม์เลขที่ <strong>{policyNo || '..............................'}</strong>{' '}
                      ของบริษัท <strong>{insuranceCompany || 'บริษัท กลางคุ้มครองผู้ประสบภัยจากรถ จำกัด'}</strong>
                    </p>
                    <p>
                      ขอมอบอำนาจให้ <strong>{context.hospital.hospital_name || 'โรงพยาบาล'}</strong>{' '}
                      เป็นผู้ดำเนินการยื่นคำขอรับค่าเสียหายเบื้องต้น / ค่ารักษาพยาบาล และรับเงินค่ารักษาพยาบาลแทนข้าพเจ้า{' '}
                      เป็นจำนวนเงินทั้งสิ้น <strong>{formatCurrency(parsedRequested)} บาท</strong>{' '}
                      (<strong>{numberToThaiBaht(parsedRequested)}</strong>){' '}
                      สำหรับการมารับบริการเลขที่ <strong>{context.visit.patient_type} {context.visit.patient_type === 'IPD' ? context.visit.an : context.visit.vn}</strong>{' '}
                      วันที่ <strong>{formatThaiDate(context.visit.vstdate)}</strong>
                    </p>
                    <p>
                      การใดที่ผู้รับมอบอำนาจได้กระทำไปตามขอบเขตแห่งหนังสือมอบอำนาจฉบับนี้ ให้ถือเสมือนหนึ่งว่าข้าพเจ้าได้กระทำด้วยตนเองทุกประการ{' '}
                      เพื่อเป็นหลักฐาน จึงได้ลงลายมือชื่อไว้เป็นสำคัญต่อหน้าพยาน
                    </p>
                  </div>

                  <div className="rvp-poa-sig-grid">
                    <div>
                      <div className="sig-line" />
                      <p>ลงชื่อ ....................................................... ผู้มอบอำนาจ</p>
                      <span>({context.visit.patient_name || 'ผู้ประสบภัย / ผู้มีสิทธิ'})</span>
                    </div>
                    <div>
                      <div className="sig-line" />
                      <p>ลงชื่อ ....................................................... ผู้รับมอบอำนาจ</p>
                      <span>(ผู้แทน {context.hospital.hospital_name || 'โรงพยาบาล'})</span>
                    </div>
                    <div>
                      <div className="sig-line" />
                      <p>ลงชื่อ ....................................................... พยาน 1</p>
                      <span>(.......................................................)</span>
                    </div>
                    <div>
                      <div className="sig-line" />
                      <p>ลงชื่อ ....................................................... พยาน 2</p>
                      <span>(.......................................................)</span>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="voucher-modal-footer no-print">
          <div style={{ fontSize: '0.8rem', color: '#475569' }}>
            {savedRecord?.settlement_no ? (
              <span>
                🔗 เชื่อมโยงใบสำคัญตัดลูกหนี้แล้ว: <strong>{savedRecord.settlement_no}</strong> (ยอดตัด{' '}
                {formatCurrency(savedRecord.settled_amount)} ฿)
              </span>
            ) : (
              <span>💡 บันทึกเอกสารขอเบิก แล้วกด &ldquo;นำไปตัดบัญชีลูกหนี้&rdquo; เพื่อเติมยอดและเลขอ้างอิงเข้าตาราง</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => handleSave('DRAFT')}
              disabled={loading || saving || !context}
            >
              💾 บันทึกร่าง
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => handleSave('SUBMITTED')}
              disabled={loading || saving || !context}
            >
              📨 บันทึกส่งเบิก พ.ร.บ.
            </button>
            {onApplyToSettlement && (
              <button
                type="button"
                className="btn-success"
                onClick={handleApplySettlementClick}
                disabled={loading || saving || !context}
              >
                💳 นำไปตัดบัญชีลูกหนี้
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
