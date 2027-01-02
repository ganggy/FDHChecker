import React, { useState, useEffect, useRef } from 'react';
import { formatLocalDateInput } from '../utils/dateUtils';
import { IpdWalkinNotice } from '../components/IpdWalkinNotice';
import { DateRangePicker, Field, Filters, Notice, Pager, Pill, WorkHead } from '../components/WorkPage';
import { ModalDialog } from '../components/ModalDialog';
import { usePager } from '../hooks/usePager';
import { formatThaiShortDate } from '../utils/thaiDate';
import * as XLSX from 'xlsx';

type IpdPreAuditFinding = {
    code: string;
    severity: 'risk' | 'review';
    title: string;
    message: string;
    evidence?: string[];
};

type IpdPreAuditResult = {
    status: 'clear' | 'review' | 'risk';
    findingCount: number;
    riskCount: number;
    reviewCount: number;
    findings: IpdPreAuditFinding[];
};

const IPD_PRE_AUDIT_RULES = [
    { code: 'IPD-DOC01', title: 'Principal diagnosis', condition: 'จำหน่ายแล้วแต่ไม่พบ PDx', result: 'เสี่ยง' },
    { code: 'IPD-DOC02', title: 'Admit / Discharge', condition: 'วันเวลา Admit หรือ D/C ไม่ครบ หรือ D/C ก่อน Admit', result: 'เสี่ยง' },
    { code: 'IPD-DOC03', title: 'Short stay', condition: 'จำหน่ายภายใน 24 ชั่วโมง', result: 'ทบทวน Chart' },
    { code: 'IPD-DOC04', title: 'Split admission', condition: 'รับไว้ซ้ำภายใน 24 ชั่วโมงจากการจำหน่ายครั้งก่อน', result: 'เสี่ยง' },
    { code: 'IPD-DOC05', title: 'Procedure evidence', condition: 'พบ ICD-9 procedure ต้องมี operative/procedure note สนับสนุน', result: 'ทบทวน Chart' },
    { code: 'IPD-DOC06', title: 'Active cancer', condition: 'พบ ICD-10 กลุ่ม Cxx ต้องมี pathology/radiology และรายละเอียดระยะโรค', result: 'ทบทวน Chart' },
    { code: 'CR1 / CR37', title: 'Sepsis / Septic shock', condition: 'A40-A41 หรือ R57.2; septic shock ต้องพบรหัส sepsis และหลักฐาน organ dysfunction', result: 'ทบทวน/เสี่ยง' },
    { code: 'CR13_1', title: 'COPD', condition: 'J44.0 ต้องมีรหัสติดเชื้อทางเดินหายใจร่วม หรือ J44.9 เป็น PDx', result: 'ทบทวน/เสี่ยง' },
    { code: 'CR19', title: 'Wound / Necrotizing fasciitis', condition: 'T79.3 ต้องมี external cause; M72.6 ตรวจ 86.22 และรหัสแผลซ้ำ', result: 'ทบทวน/เสี่ยง' },
    { code: 'CR39', title: 'Aplastic anemia / Pancytopenia', condition: 'D61.- หรือชุด D64.9+D70+D69.6 ร่วม D73.1', result: 'ทบทวน/เสี่ยง' },
    { code: 'CR44_1', title: 'Substance use / Rehabilitation', condition: 'ตรวจ F19 ซ้ำ F10-F18, Z50.3 คู่ Z71.5 หรือ F15.2 ที่ขาด Z50.3', result: 'ทบทวน/เสี่ยง' },
    { code: 'CR45', title: 'Ischemic heart disease', condition: 'I25.1/I25.5 ต้องมี CAG/imaging, stenosis, LVEF หรือประวัติสนับสนุน', result: 'ทบทวน Chart' },
    { code: 'CR58', title: 'PCI / Stent coding', condition: '00.66 ต้องมี 00.40-00.44 และจำนวน stent 00.45-00.48 ต้องครบคู่ 36.06/36.07', result: 'เสี่ยง' },
    { code: 'CR5 / CR8', title: 'Acidosis / Volume overload', condition: 'E87.2 ต้องมีผล lab สนับสนุน; E87.7 ร่วม I50.- อาจเป็นรหัสซ้ำ', result: 'ทบทวน/เสี่ยง' },
    { code: 'INS-IPD03', title: 'รหัสเฉพาะเพศหญิง', condition: 'ตรวจรายการ A34, B37.3, C51-C58, C79.6, D06/D07.0-D07.3, D25-D28, D39, E28, E89.4, F52.5, F53, I86.3, L29.2, L70.5, M80.0-M81.1, M83.0, N70-N98, N99.2-N99.3, O00-O99, P54.6, Q50/Q52, R87, S31.4, S37.4-S37.6, T19.2-T19.3, T83.3, Y76 และกลุ่ม Z ที่กำหนด', result: 'เสี่ยง' },
    { code: 'INS-IPD04 / 04A / 06', title: 'Injury / Burn coding', condition: 'S/T ต้องมี external cause V/W/X/Y; รหัส S/T/V/W/X/Y ต้องมีอย่างน้อย 5 หลักหลังตัดจุด; ห้าม T31.0-T31.9 เป็น PDx; T36-T50 ต้องมีอักขระตำแหน่งที่ 5', result: 'เสี่ยง' },
    { code: 'INS-IPD05', title: 'Delivery PDx', condition: 'O80.0-O84.9 เป็น PDx ต้องไม่มีรหัส O อื่นร่วม', result: 'เสี่ยง' },
    { code: 'INS-IPD07 / 08', title: 'รหัสคู่และรหัสห้ามร่วม', condition: 'B45.1 ต้องคู่ G02.1; R75/Z21/B20-B24 เลือกได้เพียงสถานะเดียว', result: 'เสี่ยง' },
    { code: 'INS-IPD09 / 12', title: 'Diabetes coding', condition: 'DM ใช้กลุ่ม E10-E14 และเมื่อมี E10-E14 ต้องไม่มี R73.-', result: 'เสี่ยง' },
    { code: 'INS-IPD10 / 11', title: 'Z38.0 / Z37.0', condition: 'Z38.0 เฉพาะอายุ 0-15 วัน; Z37.0 เฉพาะเพศหญิงและต้องคู่ O80.0', result: 'เสี่ยง' },
    { code: 'INS-T01-T06', title: 'กฎคู่รหัสจากงานประกัน', condition: 'ตรวจ D68+Y44.2, F10-F18 หลายกลุ่ม, N10+N20.0 และ A15-A19 ร่วม B24 ตามตารางงานประกัน', result: 'ทบทวน/เสี่ยง' },
    { code: 'INS-T07-T09', title: 'I69.3 / Pressure ulcer', condition: 'I69.3 ห้ามเป็น PDx; L89 ต้องระบุหลักให้ครบ; L89.3 ห้าม Admit Home ward', result: 'เสี่ยง' },
    { code: 'INS-T10-T14', title: 'หลักฐานยา Lab Imaging และ Refer', condition: 'J11.1 ตรวจ Tamiflu, J10 ตรวจ Influenza, I60-I63 ตรวจ CT scan และ I64 ต้องมี Refer', result: 'ทบทวน/เสี่ยง' },
    { code: 'INS-T15 / 16', title: 'A41.9 / R57.2 ตามเกณฑ์ท้องถิ่น', condition: 'งานประกันกำหนดทบทวน A41.9 และ R57.2 ต้องมี A41.9 ร่วม', result: 'เสี่ยง' },
    { code: 'INS-T17 / 19', title: 'เพศชายและทารกแรกเกิด', condition: 'N40-N51 เฉพาะเพศชาย; O00-O99 เฉพาะเพศหญิง; P00-P96 เฉพาะอายุ 0-28 วัน', result: 'เสี่ยง' },
    { code: 'INS-T20', title: 'Blood transfusion 99.04', condition: 'หัตถการ 99.04 ต้องมี PDx/SDx D56, D64, D62, D63.0 หรือ D63.8', result: 'เสี่ยง' },
] as const;

const readResponseError = async (response: Response) => {
    const contentType = response.headers.get('content-type') || '';
    const rawText = await response.text().catch(() => '');

    if (contentType.toLowerCase().includes('application/json')) {
        try {
            const parsed = JSON.parse(rawText);
            const message = parsed?.error || parsed?.message || rawText;
            return message ? String(message) : `HTTP ${response.status}`;
        } catch {
            // fall through to raw text
        }
    }

    const snippet = rawText.trim().slice(0, 240);
    return snippet ? `HTTP ${response.status}: ${snippet}` : `HTTP ${response.status}`;
};

const fetchJsonOrThrow = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init);

    if (!response.ok) {
        throw new Error(await readResponseError(response));
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('application/json')) {
        return response.json();
    }

    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch {
        throw new Error(text.trim() ? text.trim().slice(0, 240) : 'Response is not JSON');
    }
};

// Skeleton row used while loading
const SkeletonRows: React.FC<{ cols: number; rows?: number }> = ({ cols, rows = 3 }) => (
    <>
        {Array.from({ length: rows }).map((_, i) => (
            <tr key={i}>
                {Array.from({ length: cols }).map((_, j) => (
                    <td key={j}>
                        <div style={{
                            height: 14, borderRadius: 6,
                            background: 'linear-gradient(90deg, #e5e7eb 25%, #f3f4f6 50%, #e5e7eb 75%)',
                            backgroundSize: '200% 100%',
                            animation: 'shimmer 1.4s infinite',
                            width: j === 0 ? '60%' : '80%',
                        }} />
                    </td>
                ))}
            </tr>
        ))}
    </>
);

const firstDayOfCurrentMonth = () => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
};

const ChartDetailModal: React.FC<{ an: string; preAudit?: IpdPreAuditResult | null; onClose: () => void; onAuditComplete?: () => void }> = ({ an, preAudit, onClose, onAuditComplete }) => {
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isAuditing, setIsAuditing] = useState(false);

    const handleAudit = async () => {
        setIsAuditing(true);
        try {
            const response = await fetch('/api/hosxp/audit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ an, status: 'AUDITED', notes: 'ตรวจสอบผ่าน Dashboard' })
            });
            const result = await response.json();
            if (result.success) {
                if (onAuditComplete) onAuditComplete();
                onClose();
            } else {
                alert('เกิดข้อผิดพลาดในการบันทึก: ' + result.error);
            }
        } catch (e) {
            alert('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
        } finally {
            setIsAuditing(false);
        }
    };

    useEffect(() => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 s hard timeout

        setLoading(true);
        setLoadError(null);

        fetchJsonOrThrow(`/api/hosxp/ipd-chart?an=${encodeURIComponent(an)}`, { signal: controller.signal })
            .then(res => {
                if (res.success) {
                    setData(res.data);
                } else {
                    setLoadError(res.error || 'ไม่สามารถดึงข้อมูลชาร์ตได้');
                }
            })
            .catch(err => {
                if (err.name !== 'AbortError') {
                    setLoadError(err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
                }
            })
            .finally(() => {
                clearTimeout(timeoutId);
                setLoading(false);
            });

        return () => { clearTimeout(timeoutId); controller.abort(); };
    }, [an]);

    return (
        <ModalDialog className="modal-overlay" label="รายละเอียดชาร์ตผู้ป่วยใน" onClose={onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <div className="modal-content" style={{ background: '#fff', width: '100%', maxWidth: 800, maxHeight: '90vh', overflowY: 'auto', borderRadius: 12, padding: '24px 32px', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, borderBottom: '1px solid var(--border)', paddingBottom: 16 }}>
                    <h2 style={{ margin: 0, color: 'var(--primary)', fontSize: 20 }}>📋 รายละเอียดชาร์ตเวชระเบียนผู้ป่วยใน</h2>
                    <button type="button" aria-label="ปิด" onClick={onClose} style={{ background: 'var(--surface-2)', border: 'none', width: 32, height: 32, borderRadius: '50%', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>&times;</button>
                </div>                {loading ? (
                    <div>
                        {/* Patient info skeleton */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 24, padding: '16px 20px', borderRadius: 8, border: '1px solid #e5e7eb', background: 'rgba(37,99,235,0.03)' }}>
                            {[70, 90, 60].map((w, i) => (
                                <div key={i}>
                                    <div style={{ height: 10, width: '40%', borderRadius: 4, background: '#e5e7eb', marginBottom: 8 }} />
                                    <div style={{ height: 16, width: `${w}%`, borderRadius: 4, background: 'linear-gradient(90deg,#e5e7eb 25%,#f3f4f6 50%,#e5e7eb 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                                </div>
                            ))}
                        </div>
                        {/* Section skeletons */}
                        {[
                            { label: '🔴 การวินิจฉัยโรค (Diagnosis ICD-10)', cols: 3, rows: 3 },
                            { label: '🟢 หัตถการและผ่าตัด (Procedure ICD-9)', cols: 2, rows: 2 },
                            { label: '🟡 ผลการตรวจทางห้องปฏิบัติการ', cols: 4, rows: 4 },
                            { label: '🔵 รายการยา', cols: 3, rows: 4 },
                        ].map(({ label, cols, rows }) => (
                            <div key={label} style={{ marginBottom: 28 }}>
                                <div style={{ height: 15, width: '40%', borderRadius: 4, background: '#d1d5db', marginBottom: 12 }} />
                                <table className="data-table" style={{ fontSize: 13 }}>
                                    <tbody><SkeletonRows cols={cols} rows={rows} /></tbody>
                                </table>
                            </div>
                        ))}
                        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13, marginTop: 8, paddingBottom: 8 }}>
                            ⏳ กำลังดึงข้อมูลชาร์ตจาก HOSxP... (ประมวลผลแบบขนาน)
                        </div>
                    </div>
                ) : loadError ? (
                    <div style={{ padding: '40px 0', textAlign: 'center' }}>
                        <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
                        <div style={{ color: 'var(--danger)', fontWeight: 600, marginBottom: 8 }}>เกิดข้อผิดพลาดในการดึงข้อมูล</div>
                        <div style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 20 }}>{loadError}</div>
                        <button className="btn btn-primary" onClick={() => {
                            setLoading(true);
                            setLoadError(null);
                            fetchJsonOrThrow(`/api/hosxp/ipd-chart?an=${encodeURIComponent(an)}`)
                                .then(res => {
                                    if (res.success) setData(res.data);
                                    else setLoadError(res.error || 'error');
                                })
                                .catch((err) => setLoadError(err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้'))
                                .finally(() => setLoading(false));
                        }}>
                            🔄 ลองใหม่อีกครั้ง
                        </button>
                    </div>
                ) : !data ? (
                    <div className="alert alert-danger">ไม่พบข้อมูลชาร์ต หรือเกิดข้อผิดพลาดในการดึงข้อมูล</div>
                ) : (
                    <div>
                        <section className={`ipd-preaudit-summary ipd-preaudit-summary--${preAudit?.status || 'clear'}`}>
                            <div className="ipd-preaudit-summary__header">
                                <strong>ผล Pre-audit ของ AN {an}</strong>
                                <span>{preAudit?.status === 'risk' ? `พบความเสี่ยง ${preAudit.riskCount}` : preAudit?.status === 'review' ? `ต้องทบทวน Chart ${preAudit.reviewCount}` : 'ผ่านกฎอัตโนมัติ'}</span>
                            </div>
                            {preAudit?.findings?.length ? (
                                <div className="ipd-preaudit-summary__findings">
                                    {preAudit.findings.map((finding, index) => (
                                        <article key={`${finding.code}-${index}`} className={`ipd-preaudit-finding ipd-preaudit-finding--${finding.severity}`}>
                                            <strong>{finding.code} · {finding.title}</strong>
                                            <span>{finding.message}</span>
                                            {finding.evidence?.length ? <small>ข้อมูลที่พบ: {finding.evidence.join(', ')}</small> : null}
                                        </article>
                                    ))}
                                </div>
                            ) : <small>AN นี้ไม่ติดเงื่อนไข error หรือเงื่อนไขที่ต้องทบทวนจากกฎปัจจุบัน</small>}
                        </section>

                        {Array.isArray(data.warnings) && data.warnings.length > 0 && (
                            <div className="alert alert-warning" style={{ marginBottom: 16 }}>
                                <div style={{ fontWeight: 700, marginBottom: 6 }}>ดึงข้อมูลได้บางส่วน</div>
                                <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                                    {data.warnings.map((warning: string, index: number) => (
                                        <div key={`${warning}-${index}`}>{warning}</div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginBottom: 24, background: 'linear-gradient(to right, rgba(37, 99, 235, 0.05), rgba(37, 99, 235, 0.02))', padding: '16px 20px', borderRadius: 8, border: '1px solid rgba(37, 99, 235, 0.1)' }}>
                            <div>
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>ชื่อผู้ป่วย (Patient Name)</div>
                                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>{data.patient?.patientName}</div>
                            </div>
                            <div>
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>AN / HN</div>
                                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}><span style={{ color: 'var(--primary)' }}>{data.patient?.an}</span> / {data.patient?.hn}</div>
                            </div>
                            <div>
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>ตึกผู้ป่วย (Ward)</div>
                                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>{data.patient?.ward || '-'}</div>
                            </div>
                        </div>

                        <h3 style={{ fontSize: 15, marginTop: 0, marginBottom: 12, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ display: 'inline-block', width: 4, height: 16, background: 'var(--danger)', borderRadius: 2 }}></span>
                            การวินิจฉัยโรค (Diagnosis ICD-10)
                        </h3>
                        <table className="data-table detail-modal-table detail-modal-table--diagnoses" style={{ marginBottom: 28, fontSize: 13 }}>
                            <thead>
                                <tr style={{ background: 'var(--surface-2)' }}>
                                    <th style={{ width: 100, textAlign: 'center' }}>ประเภท</th>
                                    <th style={{ width: 120 }}>รหัส ICD-10</th>
                                    <th>ชื่อโรค (Description)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.diags?.length ? data.diags.map((d: any, i: number) => (
                                    <tr key={i}>
                                        <td style={{ textAlign: 'center' }}>
                                            <span className={`badge ${d.diagtype === '1' ? 'badge-danger' : d.diagtype === '2' ? 'badge-warning' : 'badge-primary'}`} style={{ width: '100%', display: 'inline-block' }}>
                                                {d.diagtype === '1' ? 'PDX (หลัก)' : d.diagtype === '2' ? 'Comorbid' : d.diagtype === '3' ? 'Complication' : 'Other'}
                                            </span>
                                        </td>
                                        <td style={{ fontWeight: 700, color: d.diagtype === '1' ? 'var(--danger)' : 'var(--text-primary)' }}>{d.icd10}</td>
                                        <td style={{ color: 'var(--text-secondary)' }}>{d.codeName || '-'}</td>
                                    </tr>
                                )) : <tr><td colSpan={3} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>ไม่พบข้อมูลรหัสโรค</td></tr>}
                            </tbody>
                        </table>

                        <h3 style={{ fontSize: 15, marginTop: 0, marginBottom: 12, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ display: 'inline-block', width: 4, height: 16, background: 'var(--success)', borderRadius: 2 }}></span>
                            หัตถการและผ่าตัด (Procedure ICD-9)
                        </h3>
                        <table className="data-table detail-modal-table detail-modal-table--procedures" style={{ marginBottom: 28, fontSize: 13 }}>
                            <thead>
                                <tr style={{ background: 'var(--surface-2)' }}>
                                    <th style={{ width: 120 }}>รหัส ICD-9</th>
                                    <th>ชื่อหัตถการ (Description)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.opers?.length ? data.opers.map((o: any, i: number) => (
                                    <tr key={i}>
                                        <td style={{ fontWeight: 700, color: 'var(--success)' }}>{o.icd9}</td>
                                        <td style={{ color: 'var(--text-secondary)' }}>{o.opName || '-'}</td>
                                    </tr>
                                )) : <tr><td colSpan={2} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>ไม่พบข้อมูลรหัสหัตถการ (ICD-9)</td></tr>}
                            </tbody>
                        </table>

                        <h3 style={{ fontSize: 15, marginTop: 0, marginBottom: 12, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ display: 'inline-block', width: 4, height: 16, background: 'var(--warning)', borderRadius: 2 }}></span>
                            ผลการตรวจทางห้องปฏิบัติการ (Lab Results ล่าสุด)
                        </h3>
                        <table className="data-table detail-modal-table detail-modal-table--labs" style={{ marginBottom: 28, fontSize: 13 }}>
                            <thead>
                                <tr style={{ background: 'var(--surface-2)' }}>
                                    <th style={{ width: 150 }}>วันที่-เวลา</th>
                                    <th>รายการตรวจ (Lab Item)</th>
                                    <th style={{ width: 120, textAlign: 'center' }}>ผลลัพธ์ (Result)</th>
                                    <th style={{ width: 120, textAlign: 'center' }}>ค่าปกติ (Normal)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.labs?.length ? data.labs.map((l: any, i: number) => {
                                    return (
                                        <tr key={i}>
                                            <td className="detail-modal-date-cell">{new Date(l.order_date).toLocaleString('th-TH')}</td>
                                            <td className="detail-modal-primary-cell">{l.lab_items_name || '-'}</td>
                                            <td style={{ textAlign: 'center', fontWeight: 'bold', color: 'var(--primary)' }}>{l.lab_order_result || '-'}</td>
                                            <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{l.lab_items_normal_value || '-'}</td>
                                        </tr>
                                    );
                                }) : <tr><td colSpan={4} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>ไม่พบข้อมูลผลแล็บ</td></tr>}
                            </tbody>
                        </table>

                        <h3 style={{ fontSize: 15, marginTop: 0, marginBottom: 12, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ display: 'inline-block', width: 4, height: 16, background: 'var(--primary)', borderRadius: 2 }}></span>
                            รายการยาราคาแพง 10 อันดับแรก (Top High-Cost Drugs)
                        </h3>
                        <table className="data-table detail-modal-table detail-modal-table--drugs" style={{ marginBottom: 28, fontSize: 13 }}>
                            <thead>
                                <tr style={{ background: 'var(--surface-2)' }}>
                                    <th>ชื่อยา (Drug Name)</th>
                                    <th style={{ width: 100, textAlign: 'center' }}>จำนวน</th>
                                    <th style={{ width: 120, textAlign: 'right' }}>มูลค่ารวม (บาท)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.drugs?.length ? data.drugs.map((d: any, i: number) => (
                                    <tr key={i}>
                                        <td style={{ fontWeight: 600 }}>{d.name || '-'}</td>
                                        <td style={{ textAlign: 'center' }}>{Number(d.total_qty).toLocaleString()}</td>
                                        <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--teal)' }}>{Number(d.total_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                    </tr>
                                )) : <tr><td colSpan={3} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>ไม่พบข้อมูลสั่งจ่ายยา</td></tr>}
                            </tbody>
                        </table>

                        <h3 style={{ fontSize: 15, marginTop: 0, marginBottom: 12, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ display: 'inline-block', width: 4, height: 16, background: 'var(--teal)', borderRadius: 2 }}></span>
                            สรุปค่าใช้จ่ายตามหมวดหมู่ (Cost Summary)
                        </h3>
                        <table className="data-table detail-modal-table detail-modal-table--costs" style={{ fontSize: 13 }}>
                            <thead>
                                <tr style={{ background: 'var(--surface-2)' }}>
                                    <th>หมวดหมู่ค่าใช้จ่าย (Income Group)</th>
                                    <th style={{ textAlign: 'right', width: 150 }}>จำนวนเงิน (บาท)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.costSummary?.length ? data.costSummary.map((c: any, i: number) => (
                                    <tr key={i}>
                                        <td style={{ color: 'var(--text-secondary)' }}>{c.incomeGroup || 'ไม่ระบุหมวด'}</td>
                                        <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-primary)' }}>{Number(c.sumPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                )) : <tr><td colSpan={2} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>ไม่พบข้อมูลค่าใช้จ่าย</td></tr>}
                            </tbody>
                            {data.costSummary?.length > 0 && (
                                <tfoot>
                                    <tr style={{ background: 'rgba(20, 184, 166, 0.1)' }}>
                                        <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--teal)' }}>ยอดรวมทั้งหมด (Total Cost)</td>
                                        <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--teal)', fontSize: 15 }}>
                                            {data.costSummary.reduce((sum: number, c: any) => sum + Number(c.sumPrice || 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>

                        <div style={{ marginTop: 24, padding: 16, background: 'rgba(16, 185, 129, 0.05)', borderRadius: 8, border: '1px solid rgba(16, 185, 129, 0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <h4 style={{ margin: '0 0 4px 0', color: 'var(--success)' }}>ยืนยันการตรวจสอบชาร์ต (Audit)</h4>
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>เมื่อตรวจสอบรหัสโรคและค่าใช้จ่ายครบถ้วนแล้ว ให้กดปุ่มนี้เพื่อบันทึกสถานะให้ทีมงานทราบว่าตรวจสอบแล้ว</div>
                            </div>
                            <button className="btn btn-success" onClick={handleAudit} disabled={isAuditing} style={{ padding: '8px 24px', fontSize: 14 }}>
                                {isAuditing ? 'กำลังบันทึก...' : '✅ บันทึกว่าตรวจสอบแล้ว'}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </ModalDialog>
    );
};

export const IPDPage: React.FC = () => {
    const [data, setData] = useState<any[]>([]);
    const [listLimit, setListLimit] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const todayStr = formatLocalDateInput();
    const [startDate, setStartDate] = useState(firstDayOfCurrentMonth());
    const [endDate, setEndDate] = useState(todayStr);
    const [statusFilter, setStatusFilter] = useState('all');
    const [preAuditFilter, setPreAuditFilter] = useState<'all' | 'risk' | 'review' | 'clear'>('all');
    const [losFilter, setLosFilter] = useState<'all' | 'over' | 'within' | 'no_rule'>('all');
    const [wardFilter, setWardFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [selectedAN, setSelectedAN] = useState<string | null>(null);
    const [showPreAuditRules, setShowPreAuditRules] = useState(false);
    const [authenSyncing, setAuthenSyncing] = useState(false);
    const [authenSyncNotice, setAuthenSyncNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
    const lastAutoAuthenSyncKey = useRef('');

    const syncIpdAuthen = async (force = false) => {
        setAuthenSyncing(true);
        setAuthenSyncNotice(null);
        try {
            const response = await fetch('/api/fdh/ipd/authen/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ startDate, endDate, force }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || 'ตรวจ Authen Code จาก API ไม่สำเร็จ');
            const summary = result.summary || {};
            setAuthenSyncNotice({
                type: 'success',
                text: `ตรวจ NHSO API สำหรับ FDH IPD แล้ว ${Number(summary.total || 0)} AN — นำเข้าใหม่ ${Number(summary.updated || 0)}, ไม่พบ ${Number(summary.notFound || 0)}, ข้าม ${Number(summary.skipped || 0)}, ผิดพลาด ${Number(summary.errors || 0)}`,
            });
        } catch (err) {
            setAuthenSyncNotice({ type: 'warning', text: err instanceof Error ? err.message : 'ตรวจ Authen Code จาก API ไม่สำเร็จ' });
        } finally {
            setAuthenSyncing(false);
        }
    };

    const fetchIPDData = async (options: { forceAuthen?: boolean } = {}) => {
        setLoading(true);
        setError(null);
        try {
            const syncKey = `${startDate}:${endDate}`;
            if (options.forceAuthen || lastAutoAuthenSyncKey.current !== syncKey) {
                lastAutoAuthenSyncKey.current = syncKey;
                await syncIpdAuthen(Boolean(options.forceAuthen));
            }
            const result = await fetchJsonOrThrow(`/api/hosxp/ipd-list?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}&statusFilter=${encodeURIComponent(statusFilter)}`);
            if (result.success) {
                setData(result.data);
                setListLimit(result.truncated ? Number(result.limit) : 0);
            } else {
                setError(result.error || 'Failed to fetch IPD data');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Error connecting to server');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchIPDData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statusFilter, startDate, endDate]);

    const exportToCSV = () => {
        if (!data || data.length === 0) {
            alert('ไม่พบข้อมูลสำหรับส่งออก');
            return;
        }

        const headers = ['ลำดับ', 'AN', 'HN', 'ชื่อ-สกุล', 'ตึกผู้ป่วย', 'สิทธิ', 'Authen Code', 'วันที่ Authen', 'วันที่ Admit', 'วันที่ D/C', 'วันนอน (LOS)', 'LOS เป้าหมาย', 'ส่วนต่าง LOS', 'ผลเทียบ LOS', 'กฎ LOS', 'รหัสโรค (PDx)', 'รหัสหัตถการ (OR)', 'DRG', 'RW', 'ค่าใช้จ่าย', 'สถานะ FDH', 'วันที่ส่ง FDH', 'วันหลัง D/C ถึง FDH', 'Error FDH', 'สถานะ', 'ผล IPD Pre-audit', 'รหัสที่พบ', 'รายละเอียด'];

        const rows = filteredData.map((item, index) => {
            const statusStr = !item.pdx || item.pdx === '-' ? 'รอสรุปชาร์ต' : (item.dchdate ? 'จำหน่าย (D/C)' : 'กำลังรักษา');
            return [
                index + 1,
                item.an || '',
                item.hn || '',
                item.patientName || '',
                item.ward || '-',
                item.pttype || item.hipdata_code || '',
                item.authen_code || '',
                item.authen_datetime || '',
                item.regdate || '',
                item.dchdate || '',
                item.los || '0',
                item.los_target ?? '',
                item.los_variance ?? '',
                item.los_status === 'over' ? 'เกินเป้าหมาย' : item.los_status === 'within' ? 'อยู่ในเป้าหมาย' : 'ยังไม่มีกฎ',
                item.los_rule_code || '',
                (item.pdx || '').replace(/,/g, ' '),
                (item.or_codes || '').replace(/,/g, ' '),
                item.drg || '',
                item.rw || '',
                item.totalPrice || '0',
                getFdhStatusLabel(item),
                item.fdh_reservation_datetime || item.fdh_updated_at || '',
                formatFdhDays(item),
                item.fdh_error_code || '',
                statusStr,
                item.pre_audit?.status === 'risk' ? 'พบความเสี่ยง' : item.pre_audit?.status === 'review' ? 'ทบทวนเวชระเบียน' : 'ผ่านกฎอัตโนมัติ',
                item.pre_audit?.findings?.map((finding: any) => finding.code).join(' ') || '',
                item.pre_audit?.findings?.map((finding: any) => finding.message).join(' | ') || ''
            ].map(cell => `"${cell}"`).join(',');
        });

        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', `IPD_Report_${startDate}_to_${endDate}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const exportToExcel = () => {
        if (!filteredData || filteredData.length === 0) {
            alert('ไม่พบข้อมูลสำหรับส่งออก');
            return;
        }

        const dataForExcel = filteredData.map((item, index) => {
            const statusStr = !item.pdx || item.pdx === '-' ? 'รอสรุปชาร์ต' : (item.dchdate ? 'จำหน่าย (D/C)' : 'กำลังรักษา');
            return {
                'ลำดับ': index + 1,
                'AN': item.an || '',
                'HN': item.hn || '',
                'ชื่อ-สกุล': item.patientName || '',
                'ตึกผู้ป่วย': item.ward || '-',
                'สิทธิ': item.pttype || item.hipdata_code || '',
                'Authen Code': item.authen_code || '',
                'วันที่ Authen': item.authen_datetime || '',
                'วันที่ Admit': item.regdate || '',
                'วันที่ D/C': item.dchdate || '',
                'วันนอน (LOS)': item.los || '0',
                'LOS เป้าหมาย': item.los_target ?? '',
                'ส่วนต่าง LOS': item.los_variance ?? '',
                'ผลเทียบ LOS': item.los_status === 'over' ? 'เกินเป้าหมาย' : item.los_status === 'within' ? 'อยู่ในเป้าหมาย' : 'ยังไม่มีกฎ',
                'กฎ LOS': item.los_rule_code || '',
                'รหัสโรค (PDx)': item.pdx || '',
                'รหัสหัตถการ (OR)': item.or_codes || '',
                'DRG': item.drg || '',
                'RW': item.rw || '',
                'ค่าใช้จ่าย': item.totalPrice || '0',
                'สถานะ FDH': getFdhStatusLabel(item),
                'วันที่ส่ง FDH': item.fdh_reservation_datetime || item.fdh_updated_at || '',
                'วันหลัง D/C ถึง FDH': formatFdhDays(item),
                'Error FDH': item.fdh_error_code || '',
                'สถานะ': statusStr,
                'ผล IPD Pre-audit': item.pre_audit?.status === 'risk' ? 'พบความเสี่ยง' : item.pre_audit?.status === 'review' ? 'ทบทวนเวชระเบียน' : 'ผ่านกฎอัตโนมัติ',
                'รหัส Pre-audit': item.pre_audit?.findings?.map((finding: any) => finding.code).join(', ') || '',
                'รายละเอียด Pre-audit': item.pre_audit?.findings?.map((finding: any) => finding.message).join(' | ') || ''
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "IPD Data");

        const colWidths = [
            { wch: 8 }, { wch: 15 }, { wch: 12 }, { wch: 25 },
            { wch: 15 }, { wch: 15 }, { wch: 12 }, { wch: 12 },
            { wch: 10 }, { wch: 12 }, { wch: 20 }, { wch: 10 },
            { wch: 10 }, { wch: 15 }, { wch: 18 }, { wch: 18 },
            { wch: 18 }, { wch: 14 }, { wch: 15 }
        ];
        worksheet['!cols'] = colWidths;

        XLSX.writeFile(workbook, `IPD_Report_${startDate}_to_${endDate}.xlsx`);
    };

    const uniqueWards = Array.from(new Set(data.map(item => item.ward))).filter(Boolean).sort();

    const filteredData = data.filter(item => {
        if (wardFilter !== 'all' && item.ward !== wardFilter) return false;
        if (preAuditFilter !== 'all' && (item.pre_audit?.status || 'clear') !== preAuditFilter) return false;
        if (losFilter !== 'all' && (item.los_status || 'no_rule') !== losFilter) return false;

        if (!search) return true;
        const q = search.toLowerCase();
        return (
            (item.an && item.an.toLowerCase().includes(q)) ||
            (item.hn && item.hn.toLowerCase().includes(q)) ||
            (item.patientName && item.patientName.toLowerCase().includes(q))
        );
    });

    const admittedCount = data.filter(i => i.status === 'Admitted').length;
    const dischargedCount = data.filter(i => i.status === 'Discharged').length;
    const pendingChartCount = data.filter(i => i.chartStatus === 'รอแพทย์สรุปชาร์ต').length;
    const auditedCount = data.filter(i => i.audit_status === 'AUDITED').length;
    const fdhSubmittedCount = data.filter(i => i.fdh_transaction_uid || i.fdh_reservation_status || i.fdh_updated_at).length;
    const authenRequiredRows = data.filter(i => ['UCS', 'LGO', 'WEL'].includes(String(i.hipdata_code || '').trim().toUpperCase()));
    const authenFoundCount = authenRequiredRows.filter(i => String(i.authen_code || '').trim()).length;
    const authenMissingCount = authenRequiredRows.length - authenFoundCount;
    const preAuditRiskCount = data.filter(i => i.pre_audit?.status === 'risk').length;
    const preAuditReviewCount = data.filter(i => i.pre_audit?.status === 'review').length;
    const losOverCount = data.filter(i => i.los_status === 'over').length;
    const losRuleCount = data.filter(i => i.los_status !== 'no_rule').length;
    const selectedVisit = selectedAN ? data.find((item) => item.an === selectedAN) : null;

    const getFdhStatusTone = (item: any) => {
        const text = String(item.fdh_status_label || item.fdh_reservation_status || item.fdh_claim_status_message || '').toLowerCase();
        if (item.fdh_error_code || text.includes('reject') || text.includes('error') || text.includes('fail') || text.includes('ปฏิเสธ')) return 'danger';
        if (!item.fdh_transaction_uid && !item.fdh_reservation_status && !item.fdh_claim_status_message && !item.fdh_updated_at) return 'muted';
        if (text.includes('unclaimed') || text.includes('ไม่มีรายการนี้') || text.includes('รับข้อมูลรอ') || text.includes('รอ') || text.includes('pending')) return 'warning';
        return 'success';
    };

    const formatFdhDisplayStatus = (value: unknown) => {
        const raw = String(value || '').trim();
        const normalized = raw.toLowerCase();
        if (!raw) return '';
        if (normalized === 'received') return 'รับข้อมูลรอประมวลผล';
        if (normalized === 'unclaimed') return 'ไม่มีรายการนี้ส่งเข้ามาในระบบ';
        if (normalized.includes('unclaimed') && raw.includes('ไม่ประสงค์')) return 'ไม่ประสงค์เบิก สปสช.';
        if (normalized === 'cut_off_batch') return 'ตัดรอบการเบิกจ่าย';
        if (normalized.includes('cut_off_batch')) return raw.includes('ตัดรอบ') ? raw : 'ตัดรอบการเบิกจ่าย';
        if (normalized.includes('processed') || normalized.includes('process_pass') || normalized.includes('approved')) return 'ประมวลผลผ่าน';
        return raw;
    };

    const getFdhStatusLabel = (item: any) => {
        if (item.fdh_status_label) {
            return formatFdhDisplayStatus(item.fdh_status_label);
        }
        if (item.fdh_reservation_status) return formatFdhDisplayStatus(item.fdh_reservation_status);
        if (item.fdh_claim_status_message) return formatFdhDisplayStatus(item.fdh_claim_status_message);
        if (item.fdh_transaction_uid || item.fdh_updated_at) return 'พบสถานะ FDH';
        return 'ยังไม่พบในรายการส่งเคลม FDH';
    };

    const formatFdhDays = (item: any) => {
        if (item.fdh_days_from_discharge == null || item.fdh_days_from_discharge === '') {
            return item.status === 'Admitted' ? 'ยังไม่จำหน่าย' : '-';
        }
        const days = Number(item.fdh_days_from_discharge);
        if (Number.isNaN(days)) return '-';
        const note = String(item.fdh_days_note || '').trim();
        return note ? `${days} วัน (${note})` : `${days} วัน`;
    };

    const pager = usePager(filteredData, [startDate, endDate, statusFilter, preAuditFilter, losFilter, wardFilter, search].join('|'));

    return (
        <div className="page-container wp">
            <WorkHead title="รายการผู้ป่วยใน (IPD)" subtitle="ติดตามชาร์ต DRG วันนอน และสถานะเบิก กดที่แถวเพื่อดูชาร์ต">
                <button className="wp-button" type="button" onClick={() => setShowPreAuditRules(true)}>เงื่อนไข Pre-audit</button>
                <button className="wp-button" type="button" onClick={() => window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'ipdClaimMonitor' } }))}>มอนิเตอร์ FDH / REP / STM</button>
                <button className="wp-button" type="button" onClick={exportToCSV} disabled={loading || filteredData.length === 0}>CSV</button>
                <button className="wp-button" type="button" onClick={exportToExcel} disabled={loading || filteredData.length === 0}>Excel</button>
            </WorkHead>

            <div className="wp-panel">
                <div className="wp-toolbar">
                    <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
                    <div className="wp-actions">
                        <button className="wp-button is-primary" type="button" onClick={() => void fetchIPDData()} disabled={loading}>{loading ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูลใหม่'}</button>
                        <button className="wp-button" type="button" onClick={() => void fetchIPDData({ forceAuthen: true })} disabled={loading || authenSyncing}>{authenSyncing ? 'กำลังตรวจ Authen...' : 'ตรวจ Authen ใหม่'}</button>
                    </div>
                </div>
                <Filters activeCount={[wardFilter, statusFilter, preAuditFilter, losFilter].filter((value) => value !== 'all').length}>
                    <Field label="ค้นหา AN / HN / ชื่อ">
                        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
                    </Field>
                    <Field label="ตึกผู้ป่วย">
                        <select value={wardFilter} onChange={(event) => setWardFilter(event.target.value)}>
                            <option value="all">ทั้งหมด</option>
                            {uniqueWards.map((ward) => <option key={ward as string} value={ward as string}>{ward as string}</option>)}
                        </select>
                    </Field>
                    <Field label="สถานะผู้ป่วย">
                        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                            <option value="all">ทั้งหมด</option>
                            <option value="admitted">กำลังรักษา</option>
                            <option value="discharged">จำหน่ายแล้ว</option>
                        </select>
                    </Field>
                    <Field label="IPD Pre-audit">
                        <select value={preAuditFilter} onChange={(event) => setPreAuditFilter(event.target.value as typeof preAuditFilter)}>
                            <option value="all">ทุกผลตรวจ</option>
                            <option value="risk">พบความเสี่ยง</option>
                            <option value="review">ต้องทบทวนเวชระเบียน</option>
                            <option value="clear">ผ่านกฎอัตโนมัติ</option>
                        </select>
                    </Field>
                    <Field label="LOS ตามรหัสโรค">
                        <select value={losFilter} onChange={(event) => setLosFilter(event.target.value as typeof losFilter)}>
                            <option value="all">ทุกสถานะ LOS</option>
                            <option value="over">เกินเป้าหมาย</option>
                            <option value="within">อยู่ในเป้าหมาย</option>
                            <option value="no_rule">ยังไม่มีกฎ</option>
                        </select>
                    </Field>
                </Filters>
            </div>

            {(authenSyncing || authenSyncNotice) && (
                <Notice tone={authenSyncNotice?.type === 'warning' ? 'warning' : 'info'} title={authenSyncing ? 'กำลังตรวจสอบและนำเข้า Authen Code สำหรับผู้ป่วยในที่จะส่ง FDH จาก NHSO API...' : authenSyncNotice?.text} />
            )}
            {error && <Notice tone="danger" title="ดึงข้อมูลไม่สำเร็จ" detail={error} />}
            <IpdWalkinNotice startDate={startDate} endDate={endDate} reloadKey={data} onDeleted={() => void fetchIPDData()} />
            {listLimit > 0 && !error && <Notice tone="warning" title={`แสดงได้ ${listLimit.toLocaleString()} รายที่รับเข้าล่าสุด`} detail="ผู้ป่วยในของช่วงวันที่นี้อาจมีมากกว่าที่เห็น ให้ย่อช่วงวันที่ลงเพื่อดูให้ครบ" />}

            <div className="wp-panel">
                <div className="wp-tabs">
                    <div><span>กำลังรักษา</span><strong>{admittedCount.toLocaleString()}</strong></div>
                    <div><span>จำหน่ายแล้ว</span><strong>{dischargedCount.toLocaleString()}</strong></div>
                    <div className="is-warning"><span>รอสรุปชาร์ต</span><strong>{pendingChartCount.toLocaleString()}</strong></div>
                    <div><span>ตรวจชาร์ตแล้ว</span><strong>{auditedCount.toLocaleString()}</strong></div>
                    <div><span>มีสถานะ FDH</span><strong>{fdhSubmittedCount.toLocaleString()}</strong></div>
                    <button type="button" className="is-danger" aria-pressed={preAuditFilter === 'risk'} onClick={() => setPreAuditFilter(preAuditFilter === 'risk' ? 'all' : 'risk')}><span>Pre-audit เสี่ยง</span><strong>{preAuditRiskCount.toLocaleString()}</strong></button>
                    <button type="button" className="is-warning" aria-pressed={preAuditFilter === 'review'} onClick={() => setPreAuditFilter(preAuditFilter === 'review' ? 'all' : 'review')}><span>ต้องทบทวน</span><strong>{preAuditReviewCount.toLocaleString()}</strong></button>
                    <button type="button" className="is-danger" aria-pressed={losFilter === 'over'} onClick={() => setLosFilter(losFilter === 'over' ? 'all' : 'over')}><span>LOS เกินเป้า</span><strong>{losOverCount.toLocaleString()}</strong></button>
                </div>
                <div className="wp-listbar">
                    <div>แสดง <strong>{filteredData.length.toLocaleString()}</strong> จาก <strong>{data.length.toLocaleString()}</strong> ราย</div>
                    <div className="wp-facts">
                        <span>มี Authen <strong>{authenFoundCount.toLocaleString()}</strong></span>
                        <span>ขาด Authen <strong>{authenMissingCount.toLocaleString()}</strong></span>
                        <span>มีกฎ LOS <strong>{losRuleCount.toLocaleString()}/{data.length.toLocaleString()}</strong></span>
                    </div>
                </div>
                {loading ? (
                    <div className="loading-container"><div className="spinner" /><span>กำลังดึงข้อมูลจากระบบ HOSxP...</span></div>
                ) : filteredData.length === 0 ? (
                    <div className="wp-empty">ไม่พบข้อมูลผู้ป่วยใน ตามเงื่อนไขที่ระบุ</div>
                ) : (
                    <div className="wp-table-wrap">
                        <table className="wp-table">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    <th>AN / HN</th>
                                    <th>ผู้ป่วย / สิทธิ</th>
                                    <th>Admit / วันนอน</th>
                                    <th>PDx / หัตถการ</th>
                                    <th>RW / ค่าใช้จ่าย</th>
                                    <th>Authen Code</th>
                                    <th>สถานะ FDH</th>
                                    <th>ผู้ป่วย / ชาร์ต</th>
                                    <th>Pre-audit</th>
                                    <th aria-label="จัดการ" />
                                </tr>
                            </thead>
                            <tbody>
                                {pager.pageRows.map((item, index) => {
                                    const needsAuthen = ['UCS', 'LGO', 'WEL'].includes(String(item.hipdata_code || '').trim().toUpperCase());
                                    const fdhTone = getFdhStatusTone(item);
                                    return (
                                        <tr key={item.an || index} className="is-clickable" onClick={() => setSelectedAN(item.an)}>
                                            <td data-label="ลำดับ"><span className="wp-number">{pager.offset + index + 1}</span></td>
                                            <td data-label="AN / HN" className="is-nowrap"><button type="button" className="row-open wp-code" aria-label={`ดูรายละเอียด AN ${item.an}`}>{item.an}</button><small>HN {item.hn}</small></td>
                                            <td data-label="ผู้ป่วย / สิทธิ" className="is-name"><span>{item.patientName}</span><small>{item.pttype || item.hipdata_code} · {item.ward || '-'}</small></td>
                                            <td data-label="Admit / วันนอน" className="is-nowrap">
                                                <span>{formatThaiShortDate(item.admDate)}</span>
                                                <small className={item.los_status === 'over' ? 'is-danger' : ''}>
                                                    นอน {item.los || 0} วัน{item.los_target != null && ` · เป้า ${item.los_target}`}{item.los_status === 'over' && ` · เกิน ${item.los_variance}`}
                                                </small>
                                                <small title={item.los_rule_note || ''}>{item.los_target != null ? `กฎ ${item.los_rule_code}${item.los_rule_match_type === 'prefix' ? '*' : ''}` : 'ยังไม่มีกฎ LOS'}</small>
                                            </td>
                                            <td data-label="PDx / หัตถการ">
                                                {item.pdx ? <span className="wp-code">{item.pdx}</span> : <span className="wp-no">ยังไม่ระบุ</span>}
                                                <small>OR {item.or_codes || '-'}</small>
                                            </td>
                                            <td data-label="RW / ค่าใช้จ่าย" className="is-nowrap">
                                                <span className="wp-code">{item.rw ? Number(item.rw).toFixed(4) : '-'}</span>
                                                {item.drg && <small>DRG {item.drg}</small>}
                                                <small>{Number(item.totalPrice || 0).toLocaleString()} บาท</small>
                                            </td>
                                            <td data-label="Authen Code">
                                                {item.authen_code
                                                    ? <><span className="wp-code">{item.authen_code}</span><small>{item.authen_datetime || item.authen_source || ''}</small></>
                                                    : needsAuthen ? <Pill tone="danger">ยังไม่พบ</Pill> : <span className="wp-number">ไม่ต้องตรวจ</span>}
                                            </td>
                                            <td data-label="สถานะ FDH" className="is-status">
                                                <Pill tone={fdhTone === 'muted' ? 'neutral' : fdhTone}>{getFdhStatusLabel(item)}</Pill>
                                                {(item.fdh_reservation_datetime || item.fdh_updated_at) && <small>{item.fdh_reservation_datetime || item.fdh_updated_at}</small>}
                                                <small>{item.fdh_days_from_discharge == null ? '' : `${item.fdh_days_from_discharge} วันหลัง D/C · `}{item.fdh_days_note || (item.status === 'Admitted' ? 'ยังไม่จำหน่าย' : 'ยังไม่พบวันส่ง')}</small>
                                                {item.fdh_error_code ? <small className="is-danger">ERR {item.fdh_error_code}</small> : null}
                                                {item.fdh_stm_period ? <small>STM {item.fdh_stm_period}</small> : null}
                                                {item.fdh_act_amt ? <small>{Number(item.fdh_act_amt).toLocaleString()} บาท</small> : null}
                                            </td>
                                            <td data-label="ผู้ป่วย / ชาร์ต" className="is-nowrap">
                                                <span>{item.status === 'Admitted' ? 'กำลังรักษา' : 'จำหน่ายแล้ว'}</span>
                                                {item.audit_status === 'AUDITED'
                                                    ? <small className="is-success">ตรวจสอบแล้ว {item.audit_date ? new Date(item.audit_date).toLocaleDateString('th-TH') : ''}</small>
                                                    : <small className={item.chartStatus === 'รอแพทย์สรุปชาร์ต' ? 'is-danger' : ''}>{item.chartStatus}</small>}
                                            </td>
                                            <td data-label="Pre-audit" className="is-wide">
                                                <Pill tone={item.pre_audit?.status === 'risk' ? 'danger' : item.pre_audit?.status === 'review' ? 'warning' : 'success'}>
                                                    {item.pre_audit?.status === 'risk' ? `เสี่ยง ${item.pre_audit?.riskCount || 0}` : item.pre_audit?.status === 'review' ? `ทบทวน ${item.pre_audit?.reviewCount || 0}` : 'ผ่านอัตโนมัติ'}
                                                </Pill>
                                                {item.pre_audit?.findings?.length > 0 && (
                                                    <details onClick={(event) => event.stopPropagation()}>
                                                        <summary>{item.pre_audit.findings.slice(0, 2).map((finding: any) => `${finding.code} ${finding.title}`).join(', ')}{item.pre_audit.findings.length > 2 && ` +${item.pre_audit.findings.length - 2}`}</summary>
                                                        <div>
                                                            {item.pre_audit.findings.map((finding: any, findingIndex: number) => (
                                                                <span key={`${finding.code}-${findingIndex}`}><strong className={finding.severity === 'risk' ? 'wp-no' : ''}>{finding.code} · {finding.title}</strong><br />{finding.message}</span>
                                                            ))}
                                                        </div>
                                                    </details>
                                                )}
                                                {item.or_codes && item.or_codes !== '-' && (!item.rw || Number(item.rw) === 0) && <small className="is-warning">มีหัตถการแต่ RW = 0</small>}
                                                {item.los_status === 'over' && (!item.rw || Number(item.rw) < 0.8) && <small className="is-warning">LOS เกินเป้า / RW ต่ำ</small>}
                                            </td>
                                            <td data-label="">
                                                <button type="button" className="wp-button is-small" aria-label={`ดูชาร์ต AN ${item.an}`} onClick={(event) => { event.stopPropagation(); setSelectedAN(item.an); }}>ดู</button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
                {!loading && <Pager {...pager} />}
            </div>

            {showPreAuditRules && (
                <ModalDialog className="modal-overlay" label="เงื่อนไข IPD Pre-audit ที่ระบบใช้" onClose={() => setShowPreAuditRules(false)}>
                    <div className="modal-content ipd-rules-modal">
                        <div className="ipd-rules-modal__header">
                            <div><h2>เงื่อนไข IPD Pre-audit ที่ระบบใช้</h2><small>กฎจาก Auditor โรงพยาบาล งานประกัน Diagnosis, Procedure, เพศ, อายุ และหลักฐานบริการ</small></div>
                            <button type="button" aria-label="ปิด" onClick={() => setShowPreAuditRules(false)}>&times;</button>
                        </div>
                        <div className="ipd-rules-modal__grid">
                            {IPD_PRE_AUDIT_RULES.map((rule) => (
                                <article key={rule.code}>
                                    <div><strong>{rule.code}</strong><span>{rule.result}</span></div>
                                    <h3>{rule.title}</h3>
                                    <p>{rule.condition}</p>
                                </article>
                            ))}
                        </div>
                    </div>
                </ModalDialog>
            )}

            {selectedAN && (
                <ChartDetailModal an={selectedAN} preAudit={selectedVisit?.pre_audit} onClose={() => setSelectedAN(null)} onAuditComplete={fetchIPDData} />
            )}
        </div>
    );
};
