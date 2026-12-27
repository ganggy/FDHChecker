import { bangkokDate } from '../utils/dateUtils';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  fetchRvpClaimList,
  type NonNhsoFundCatalogItem,
  type RvpBenefitType,
  type RvpClaimRequestRecord,
  type RvpClaimStatus,
} from '../services/hosxpService';
import {
  ClaimDocumentsModal,
  type ClaimDocumentsModalTarget,
} from './ClaimDocumentsModal';
import {
  RvpClaimFormModal,
  type RvpClaimModalVisitTarget,
} from './RvpClaimFormModal';

interface RvpClaimRegistryPanelProps {
  rvpFund: NonNhsoFundCatalogItem | null;
  onNavigateToSettle: () => void;
  onError: (msg: string) => void;
}

const formatCurrency = (val: number | null | undefined): string =>
  Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const BENEFIT_SHORT: Record<RvpBenefitType, string> = {
  INITIAL_30K: 'เบื้องต้น ≤ 30,000',
  EXCESS_FAULT: 'ตามจริง ≤ 80,000',
  DEAD_OR_DISABILITY: 'เสียชีวิต/ทุพพลภาพ',
  OTHER: 'อื่นๆ/กปภ.',
};

const STATUS_META: Record<RvpClaimStatus, { label: string; className: string }> = {
  DRAFT: { label: 'ร่างเอกสาร', className: 'is-draft' },
  SUBMITTED: { label: 'ส่งเบิก พ.ร.บ. แล้ว', className: 'is-submitted' },
  PARTIAL_SETTLED: { label: 'ตัดหนี้บางส่วน', className: 'is-partial' },
  SETTLED: { label: 'ตัดลูกหนี้ครบแล้ว', className: 'is-settled' },
  CANCELLED: { label: 'ยกเลิกแล้ว', className: 'is-cancelled' },
};

const compute180DayDeadline = (
  baseDateStr: string | null | undefined
): { elapsedDays: number; remainingDays: number } | null => {
  if (!baseDateStr) return null;
  const clean = String(baseDateStr).slice(0, 10);
  const parsed = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const elapsedDays = Math.floor((todayMidnight.getTime() - parsed.getTime()) / 86_400_000);
  return {
    elapsedDays,
    remainingDays: 180 - elapsedDays,
  };
};

export const RvpClaimRegistryPanel: React.FC<RvpClaimRegistryPanelProps> = ({
  rvpFund,
  onNavigateToSettle,
  onError,
}) => {
  const [claims, setClaims] = useState<RvpClaimRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');

  // Modals
  const [editTarget, setEditTarget] = useState<RvpClaimModalVisitTarget | null>(null);
  const [returnTarget, setReturnTarget] = useState<RvpClaimModalVisitTarget | null>(null);
  const [docModalTarget, setDocModalTarget] = useState<ClaimDocumentsModalTarget | null>(null);

  const loadClaims = useCallback(async () => {
    setLoading(true);
    onError('');
    try {
      const rows = await fetchRvpClaimList({
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        keyword: keyword.trim() || undefined,
        limit: 200,
      });
      setClaims(rows);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'ไม่สามารถโหลดทะเบียนคุมคำขอเบิก พ.ร.บ. ได้');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, startDate, endDate, keyword, onError]);

  useEffect(() => {
    void loadClaims();
  }, [loadClaims]);

  const requiredDocCodes = useMemo(
    () => (rvpFund?.doc_checklist || []).filter((d) => d.required).map((d) => d.code),
    [rvpFund]
  );

  const kpi = useMemo(() => {
    let totalRequested = 0;
    let draftCount = 0;
    let submittedCount = 0;
    let submittedAmount = 0;
    let settledCount = 0;
    let settledAmount = 0;
    let nearDeadlineCount = 0;

    for (const c of claims) {
      totalRequested += Number(c.requested_amount || 0);
      if (c.status === 'DRAFT') {
        draftCount += 1;
      } else if (c.status === 'SUBMITTED') {
        submittedCount += 1;
        submittedAmount += Number(c.requested_amount || 0);
      } else if (c.status === 'PARTIAL_SETTLED' || c.status === 'SETTLED') {
        settledCount += 1;
        settledAmount += Number(c.settled_amount || 0);
      }

      if (c.status === 'DRAFT' || c.status === 'SUBMITTED') {
        const dl = compute180DayDeadline(c.accident_date || c.vstdate);
        if (dl && dl.remainingDays <= 30) {
          nearDeadlineCount += 1;
        }
      }
    }

    return {
      totalCount: claims.length,
      totalRequested,
      draftCount,
      submittedCount,
      submittedAmount,
      settledCount,
      settledAmount,
      nearDeadlineCount,
    };
  }, [claims]);

  const handleOpenDocs = (c: RvpClaimRequestRecord) => {
    setDocModalTarget({
      mode: 'VISIT',
      title: `${c.patient_name} (${c.patient_type} ${c.patient_type === 'IPD' ? c.an : c.vn})`,
      subtitle: `🚑 คำขอเบิก ${c.claim_doc_no} | HN ${c.hn}`,
      fundKey: 'ACT_RVP',
      patientType: c.patient_type,
      vn: c.vn,
      an: c.an,
      hn: c.hn,
      checklist: rvpFund?.doc_checklist || [],
    });
  };

  const handleExportExcel = () => {
    if (claims.length === 0) return;

    const detailRows = claims.map((c, idx) => {
      const dl = compute180DayDeadline(c.accident_date || c.vstdate);
      const docTypes = new Set(c.doc_types || []);
      const doneReq = requiredDocCodes.filter((code) => docTypes.has(code)).length;
      const remainingToSettle = Math.max(
        0,
        Number(c.requested_amount || 0) - Number(c.settled_amount || 0)
      );

      return {
        ลำดับ: idx + 1,
        เลขที่คำขอเบิก: c.claim_doc_no,
        สถานะ: STATUS_META[c.status]?.label || c.status,
        ประเภทผู้ป่วย: c.patient_type,
        HN: c.hn,
        'VN/AN': c.patient_type === 'IPD' ? c.an || '' : c.vn || '',
        ชื่อผู้ประสบภัย: c.patient_name,
        วันที่รับบริการ: c.vstdate || '',
        วันที่เกิดเหตุ: c.accident_date || '',
        'อายุคงเหลือ (180 วัน)': dl ? `${dl.remainingDays} วัน` : '-',
        ทะเบียนรถ: c.vehicle_plate || '',
        บริษัทประกันภัย: c.insurance_company || '',
        เลขกรมธรรม์: c.policy_no || '',
        'เลขรับแจ้ง e-Claim': c.rvp_claim_ref || '',
        ประเภทวงเงิน: BENEFIT_SHORT[c.claim_benefit_type] || c.claim_benefit_type,
        'ยอดค่ารักษา HOSxP': Number(c.total_hospital_charge || 0),
        ยอดขอเบิก: Number(c.requested_amount || 0),
        ยอดอนุมัติ: c.approved_amount !== null ? Number(c.approved_amount) : null,
        ยอดตัดบัญชีลูกหนี้แล้ว: Number(c.settled_amount || 0),
        ยอดคงค้างรอรับโอน: Number(remainingToSettle.toFixed(2)),
        เลขใบสำคัญตัดหนี้: c.settlement_no || '',
        'ความครบถ้วนเอกสารบังคับ':
          requiredDocCodes.length > 0 ? `${doneReq}/${requiredDocCodes.length}` : `${c.doc_count || 0} ไฟล์`,
      };
    });

    const companyMap = new Map<
      string,
      {
        company: string;
        count: number;
        totalCharge: number;
        totalRequested: number;
        totalApproved: number;
        totalSettled: number;
        totalRemaining: number;
      }
    >();

    for (const c of claims) {
      const companyName = (c.insurance_company || '').trim() || 'ไม่ระบุบริษัทประกัน';
      const entry = companyMap.get(companyName) || {
        company: companyName,
        count: 0,
        totalCharge: 0,
        totalRequested: 0,
        totalApproved: 0,
        totalSettled: 0,
        totalRemaining: 0,
      };
      entry.count += 1;
      entry.totalCharge += Number(c.total_hospital_charge || 0);
      entry.totalRequested += Number(c.requested_amount || 0);
      entry.totalApproved += Number(c.approved_amount ?? 0);
      entry.totalSettled += Number(c.settled_amount || 0);
      entry.totalRemaining += Math.max(
        0,
        Number(c.requested_amount || 0) - Number(c.settled_amount || 0)
      );
      companyMap.set(companyName, entry);
    }

    const summaryRows = Array.from(companyMap.values()).map((g, idx) => ({
      ลำดับ: idx + 1,
      'บริษัทประกันภัย / กปภ.': g.company,
      จำนวนราย: g.count,
      รวมค่ารักษาทั้งหมด: Number(g.totalCharge.toFixed(2)),
      รวมยอดขอเบิก: Number(g.totalRequested.toFixed(2)),
      รวมยอดอนุมัติ: Number(g.totalApproved.toFixed(2)),
      รวมตัดลูกหนี้แล้ว: Number(g.totalSettled.toFixed(2)),
      รวมคงค้างรอรับโอน: Number(g.totalRemaining.toFixed(2)),
    }));

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(detailRows);
    const ws2 = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'ทะเบียนคุมเบิก_พรบ');
    XLSX.utils.book_append_sheet(wb, ws2, 'สรุปตามบริษัทประกัน');

    const dateTag = bangkokDate();
    XLSX.writeFile(wb, `ทะเบียนคุมคำขอเบิก_พรบ_${dateTag}.xlsx`);
  };

  return (
    <div className="settlement-card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
          marginBottom: '1rem',
        }}
      >
        <div>
          <h2 className="settlement-card-title" style={{ marginBottom: '0.2rem' }}>
            <span>🚑</span> ทะเบียนคุมคำขอเบิกค่ารักษาพยาบาล พ.ร.บ. (180 วัน &amp; ติดตามรับเงิน)
          </h2>
          <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
            ติดตามสถานะคำขอเบิก พ.ร.บ. รายบุคคล แจ้งเตือนครบกำหนด 180 วันหลังเกิดเหตุ พิมพ์ A4 / หนังสือมอบอำนาจ และส่งออก Excel แยกบริษัทประกัน
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleExportExcel}
            disabled={claims.length === 0}
          >
            📥 Export Excel ทะเบียนคุม พ.ร.บ.
          </button>
          <button type="button" className="btn-primary" onClick={onNavigateToSettle}>
            💳 ไปหน้าตัดลูกหนี้ พ.ร.บ. / สร้างใบเบิกใหม่
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="rvp-kpi-grid">
        <div className="rvp-kpi-card">
          <span className="rvp-kpi-label">คำขอเบิกทั้งหมด</span>
          <strong>{kpi.totalCount.toLocaleString('th-TH')} ราย</strong>
          <small>ยอดขอเบิกรวม {formatCurrency(kpi.totalRequested)} ฿</small>
        </div>
        <div className="rvp-kpi-card is-draft">
          <span className="rvp-kpi-label">ฉบับร่าง (รอส่งเบิก)</span>
          <strong>{kpi.draftCount.toLocaleString('th-TH')} ราย</strong>
          <small>รอตรวจสอบเอกสาร/ส่ง e-Claim</small>
        </div>
        <div className="rvp-kpi-card is-submitted">
          <span className="rvp-kpi-label">ส่งเบิกแล้ว (รอรับเงิน)</span>
          <strong>{kpi.submittedCount.toLocaleString('th-TH')} ราย</strong>
          <small>มูลค่ารอโอน {formatCurrency(kpi.submittedAmount)} ฿</small>
        </div>
        <div className="rvp-kpi-card is-settled">
          <span className="rvp-kpi-label">ตัดลูกหนี้แล้ว (ครบ/บางส่วน)</span>
          <strong>{kpi.settledCount.toLocaleString('th-TH')} ราย</strong>
          <small>รับตัดแล้ว {formatCurrency(kpi.settledAmount)} ฿</small>
        </div>
        <div className={`rvp-kpi-card ${kpi.nearDeadlineCount > 0 ? 'is-alert' : ''}`}>
          <span className="rvp-kpi-label">ใกล้/เกินกำหนด 180 วัน</span>
          <strong>{kpi.nearDeadlineCount.toLocaleString('th-TH')} ราย</strong>
          <small>คงเหลือ ≤ 30 วันหลังวันเกิดเหตุ</small>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rvp-filter-bar">
        <label>
          <span>สถานะเอกสาร</span>
          <select
            className="settlement-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">ทั้งหมด (ไม่รวมยกเลิก)</option>
            <option value="DRAFT">ร่างเอกสาร (DRAFT)</option>
            <option value="SUBMITTED">ส่งเบิกแล้ว (SUBMITTED)</option>
            <option value="PARTIAL_SETTLED">ตัดหนี้บางส่วน</option>
            <option value="SETTLED">ตัดหนี้ครบแล้ว</option>
            <option value="CANCELLED">ยกเลิกแล้ว</option>
          </select>
        </label>
        <label>
          <span>วันที่บริการตั้งแต่</span>
          <input
            type="date"
            className="settlement-input"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </label>
        <label>
          <span>ถึงวันที่</span>
          <input
            type="date"
            className="settlement-input"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </label>
        <label style={{ flex: 1, minWidth: '220px' }}>
          <span>ค้นหา (เลขเอกสาร / HN / VN / ชื่อ / ทะเบียนรถ / บริษัทประกัน / เลขเคลม)</span>
          <input
            type="text"
            className="settlement-input"
            placeholder="พิมพ์คำค้นหา..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadClaims();
            }}
          />
        </label>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void loadClaims()}
          disabled={loading}
          style={{ alignSelf: 'flex-end' }}
        >
          {loading ? '⏳ กำลังโหลด...' : '🔍 ค้นหา / รีเฟรช'}
        </button>
      </div>

      {/* Table */}
      <div className="settlement-table-wrapper">
        <table className="settlement-table">
          <thead>
            <tr>
              <th>เลขที่คำขอเบิก</th>
              <th>สถานะ</th>
              <th>ผู้ป่วย / VN-AN</th>
              <th>เกิดเหตุ / อายุ 180 วัน</th>
              <th>บริษัทประกัน / กรมธรรม์ / ทะเบียน</th>
              <th style={{ textAlign: 'right' }}>ยอดขอเบิก / อนุมัติ</th>
              <th style={{ textAlign: 'right' }}>ตัดหนี้แล้ว / เลขใบสำคัญ</th>
              <th>เอกสารแนบ</th>
              <th>จัดการ</th>
            </tr>
          </thead>
          <tbody>
            {claims.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', padding: '2rem', color: '#64748b' }}>
                  {loading
                    ? '⏳ กำลังโหลดรายการคำขอเบิก พ.ร.บ....'
                    : 'ยังไม่มีรายการคำขอเบิก พ.ร.บ. ตามเงื่อนไขที่เลือก (สามารถสร้างได้จากแท็บ "ตัดลูกหนี้กองทุนอื่น" -> เลือกกองทุน พ.ร.บ. รถ)'}
                </td>
              </tr>
            ) : (
              claims.map((c) => {
                const statusMeta = STATUS_META[c.status] || STATUS_META.DRAFT;
                const dl = compute180DayDeadline(c.accident_date || c.vstdate);
                const docTypes = new Set(c.doc_types || []);
                const doneReq = requiredDocCodes.filter((code) => docTypes.has(code)).length;
                const isDocsComplete =
                  requiredDocCodes.length > 0 && doneReq === requiredDocCodes.length;
                const isPendingClaim = c.status === 'DRAFT' || c.status === 'SUBMITTED';

                let dlPillClass = 'is-ok';
                let dlText = '';
                if (dl) {
                  if (dl.remainingDays < 0) {
                    dlPillClass = 'is-expired';
                    dlText = `เกินกำหนด ${Math.abs(dl.remainingDays)} วัน`;
                  } else if (dl.remainingDays <= 30) {
                    dlPillClass = 'is-warn';
                    dlText = `เหลือ ${dl.remainingDays} วัน`;
                  } else {
                    dlText = `เหลือ ${dl.remainingDays} วัน`;
                  }
                }

                return (
                  <tr key={c.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <strong>{c.claim_doc_no}</strong>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        {BENEFIT_SHORT[c.claim_benefit_type] || c.claim_benefit_type}
                      </div>
                      {c.rvp_claim_ref && (
                        <div style={{ fontSize: '0.72rem', color: '#0369a1' }}>
                          Ref: {c.rvp_claim_ref}
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className={`rvp-status-pill ${statusMeta.className}`}>
                        {statusMeta.label}
                      </span>
                    </td>
                    <td>
                      <div>
                        <strong>{c.patient_name}</strong>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#475569' }}>
                        HN {c.hn} • {c.patient_type}{' '}
                        {c.patient_type === 'IPD' ? `AN ${c.an}` : `VN ${c.vn}`}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        รับบริการ: {c.vstdate || '-'}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ fontSize: '0.78rem' }}>
                        เกิดเหตุ: {c.accident_date || c.vstdate || '-'}
                      </div>
                      {dl && isPendingClaim && (
                        <span className={`rvp-deadline-pill ${dlPillClass}`}>{dlText}</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: '0.78rem', fontWeight: 600 }}>
                        {c.insurance_company || '-'}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#475569' }}>
                        กรมธรรม์: {c.policy_no || '-'} | รถ: {c.vehicle_plate || '-'}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong>{formatCurrency(c.requested_amount)} ฿</strong>
                      {c.approved_amount !== null && (
                        <div style={{ fontSize: '0.72rem', color: '#15803d' }}>
                          อนุมัติ: {formatCurrency(c.approved_amount)} ฿
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong
                        style={{
                          color: c.settled_amount > 0 ? '#15803d' : '#64748b',
                        }}
                      >
                        {formatCurrency(c.settled_amount)} ฿
                      </strong>
                      {c.settlement_no && (
                        <div style={{ fontSize: '0.72rem', color: '#0369a1' }}>
                          {c.settlement_no}
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className={`doc-trigger-btn ${
                          isDocsComplete ? 'is-complete' : (c.doc_count || 0) > 0 ? 'has-files' : ''
                        }`}
                        onClick={() => handleOpenDocs(c)}
                      >
                        <span>{isDocsComplete ? '✅' : '📁'}</span>
                        <span>
                          {requiredDocCodes.length > 0
                            ? `${doneReq}/${requiredDocCodes.length} (${c.doc_count || 0})`
                            : `${c.doc_count || 0} ไฟล์`}
                        </span>
                      </button>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ fontSize: '0.74rem', padding: '4px 8px' }}
                          onClick={() =>
                            setEditTarget({
                              patient_type: c.patient_type,
                              vn: c.vn,
                              an: c.an,
                              hn: c.hn,
                              patient_name: c.patient_name,
                            })
                          }
                        >
                          📋 ฟอร์ม/พิมพ์ A4
                        </button>
                        {c.status !== 'SETTLED' && c.status !== 'CANCELLED' && (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ fontSize: '0.74rem', padding: '4px 8px' }}
                            onClick={onNavigateToSettle}
                          >
                            💳 ตัดหนี้
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <RvpClaimFormModal
        open={Boolean(editTarget)}
        visit={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={() => {
          void loadClaims();
        }}
        onApplyToSettlement={() => {
          setEditTarget(null);
          onNavigateToSettle();
        }}
        onOpenClaimDocs={(visit) => {
          setReturnTarget(visit);
          setEditTarget(null);
          setDocModalTarget({
            mode: 'VISIT',
            title: `${visit.patient_name} (${visit.patient_type} ${visit.patient_type === 'IPD' ? visit.an : visit.vn})`,
            subtitle: `🚑 เอกสารประกอบคำขอเบิก พ.ร.บ. | HN ${visit.hn}`,
            fundKey: 'ACT_RVP',
            patientType: visit.patient_type,
            vn: visit.vn,
            an: visit.an,
            hn: visit.hn,
            checklist: rvpFund?.doc_checklist || [],
          });
        }}
      />

      <ClaimDocumentsModal
        open={Boolean(docModalTarget)}
        target={docModalTarget}
        onClose={() => {
          setDocModalTarget(null);
          void loadClaims();
          if (returnTarget) {
            setEditTarget(returnTarget);
            setReturnTarget(null);
          }
        }}
        onChanged={() => {
          void loadClaims();
        }}
      />
    </div>
  );
};
