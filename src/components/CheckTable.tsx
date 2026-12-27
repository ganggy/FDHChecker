import React from 'react';
import type { CheckRecord } from '../mockData';
import { evaluateBillingLogic } from '../utils/billingUtils';
import { formatThaiShortDate } from '../utils/thaiDate';
import { Pill } from './WorkPage';

interface CheckTableProps {
  items: CheckRecord[];
  /** ลำดับของแถวแรก เมื่อแสดงทีละหน้า */
  startIndex?: number;
  onRowClick?: (record: CheckRecord) => void;
}

const formatServiceTime = (value?: string) => {
  const match = String(value || '').match(/^(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]} น.` : '-';
};

export const CheckTable: React.FC<CheckTableProps> = ({ items, startIndex = 0, onRowClick }) => {
  if (items.length === 0) return null;

  return (
    <div className="wp-table-wrap">
      <table className="wp-table">
        <thead>
          <tr>
            <th>#</th>
            <th>VN / HN</th>
            <th>ผู้ป่วย / สิทธิ์</th>
            <th>รับบริการ</th>
            <th>Diag</th>
            <th>สถานะกองทุน</th>
            <th>FDH / ECLAIM</th>
            <th>OPD Pre-audit</th>
            <th>สถานะข้อมูล</th>
            <th className="is-right">ราคา (บาท)</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => {
            const logic = evaluateBillingLogic(item);
            const specialFundNotes = logic.specialFundNotes.filter((note) => !note.includes('ปิดสิทธิ'));
            const epNotes = logic.specialFundNotes.filter((note) => note.includes('ปิดสิทธิ'));
            const specialSummary = logic.matchedFund
              ? 'เข้าเงื่อนไขกองทุนพิเศษ'
              : logic.incompleteFund
                ? 'ใกล้เข้าเงื่อนไขกองทุนพิเศษ'
                : '';
            const fundSecondaryText = [
              specialSummary,
              ...specialFundNotes,
              ...epNotes,
            ].filter(Boolean).join(' • ');
            const eclaimCode = String(item.pttype_eclaim_id || '').trim();
            const eclaimName = String(item.pttype_eclaim_name || '').trim();
            const eclaimLabel = eclaimCode
              ? `${eclaimCode}${eclaimName ? `: ${eclaimName}` : ''}`
              : 'ไม่ระบุ';
            const fdhLabel = item.fdh_status_label
              || (item.has_close ? 'ปิดสิทธิแล้ว (EP)' : item.has_authen ? 'มี Authen (PP)' : 'ยังไม่มีสถานะ FDH');
            const opdAudit = item.opd_pre_audit;
            const isOfcOrLgo = logic.isUUC1 && (
              logic.billingStatusLabel?.includes('OFC') ||
              logic.billingStatusLabel?.includes('LGO') ||
              item.hipdata_code === 'OFC' ||
              item.hipdata_code === 'LGO' ||
              item.hipdata_code === 'CSCD'
            );
            return (
              <tr key={item.id} className="is-clickable" onClick={() => onRowClick?.(item)}>
                <td data-label="ลำดับ"><span className="wp-number">{startIndex + index + 1}</span></td>
                <td data-label="VN / HN" className="is-nowrap">
                  {/* ไม่มี onClick เอง: การกดปุ่มส่งต่อไปที่ onClick ของแถว */}
                  <button type="button" className="row-open wp-code" aria-label={`ดูรายละเอียด VN ${item.vn}`}>{item.vn}</button>
                  <small>HN {item.hn}</small>
                </td>
                <td data-label="ผู้ป่วย / สิทธิ์" className="is-name">
                  <span>{item.patientName}</span>
                  <small>{item.sex === '2' ? 'หญิง' : item.sex === '1' ? 'ชาย' : ''} {item.age || item.age_y || '-'} ปี · {item.fund || item.hipdata_code}</small>
                </td>
                <td data-label="รับบริการ" className="is-nowrap">
                  <span>{formatThaiShortDate(item.serviceDate)}</span>
                  <small>{formatServiceTime(item.serviceTime)} · {item.serviceType}</small>
                </td>
                <td data-label="Diag" className="is-nowrap">
                  {logic.hasNoDiagnosis
                    ? <span className="wp-no">ใส่ ICD10</span>
                    : <span className="wp-code">{item.pdx || item.main_diag || '-'}</span>}
                </td>
                <td data-label="สถานะกองทุน" className="is-wide">
                  <span>{logic.billingStatusLabel}</span>
                  <small className={fundSecondaryText ? (logic.matchedFund ? 'is-success' : 'is-warning') : ''}>{fundSecondaryText || '—'}</small>
                </td>
                <td data-label="FDH / ECLAIM" className="is-status">
                  <Pill tone={item.has_close ? 'success' : item.has_authen ? 'info' : 'neutral'}>{fdhLabel}</Pill>
                  <small>ECLAIM: {eclaimLabel}</small>
                </td>
                <td data-label="OPD Pre-audit" className="is-wide" onClick={(event) => event.stopPropagation()}>
                  {!opdAudit ? (
                    <span className="wp-number">
                      {item.serviceType === 'ผู้ป่วยใน' || item.serviceType === 'IPD' ? 'ไม่ใช่รายการ OPD' : 'ยังไม่ได้ประมวลผล Pre-audit'}
                    </span>
                  ) : (
                    <>
                      <Pill tone={opdAudit.status === 'clear' ? 'success' : opdAudit.status === 'blocking' ? 'danger' : 'warning'}>
                        {opdAudit.status === 'clear' ? 'ผ่านกฎ OPD' : opdAudit.status === 'blocking' ? `ห้ามส่ง ${opdAudit.blockingCount} จุด` : `ควรตรวจ ${opdAudit.reviewCount} จุด`}
                      </Pill>
                      {opdAudit.findings.length > 0 && (
                        <details>
                          <summary>
                            {opdAudit.findings.slice(0, 2).map((finding) => finding.code).join(', ')}
                            {opdAudit.findings.length > 2 ? ` +${opdAudit.findings.length - 2}` : ''}
                          </summary>
                          <div>
                            {opdAudit.findings.map((finding) => (
                              <span key={finding.code}><strong className={finding.severity === 'blocking' ? 'wp-no' : ''}>{finding.code}</strong>: {finding.message}</span>
                            ))}
                          </div>
                        </details>
                      )}
                    </>
                  )}
                </td>
                <td data-label="สถานะข้อมูล" className="is-nowrap">
                  <Pill tone={item.status === 'ready' ? 'success' : item.status === 'pending' ? 'warning' : 'danger'}>
                    {item.status === 'ready' ? 'พร้อมส่ง' : item.status === 'pending' ? (isOfcOrLgo ? 'รอแก้ไข' : 'รอปิดสิทธิ/แก้ไข') : 'ไม่ส่ง'}
                  </Pill>
                  <small>ปิดสิทธิ (EP) {item.has_close ? '✓' : isOfcOrLgo ? '—' : '✗'}</small>
                </td>
                <td data-label="ราคา (บาท)" className="is-right"><strong>{item.price?.toLocaleString() || '0'}</strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
