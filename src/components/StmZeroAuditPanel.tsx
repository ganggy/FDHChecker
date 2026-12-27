import { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { formatLocalDateInput } from '../utils/dateUtils';
import { navigateFromDashboard } from '../utils/navigationState';
import { ZERO_ACTION_LABELS, type StmZeroRow } from '../utils/stmZeroAudit';
import { Metric, Metrics } from './ArPage';
import { RsDialog, SourceTable } from './RepStmParts';
import { CountTabs, Field, Filters, Notice, Pill, WorkHead } from './WorkPage';
import { loadRepErrorCatalog, type RepErrorCatalog } from '../services/repErrorCatalogService';
import { repSheetZeroReasons } from '../utils/repSheetZeroAudit';

type Summary = { total: number; confirmedZero: number; unknownPayment: number; matched: number; unmatched: number;
  paidElsewhere: number; prepareCandidates: number; requestedAmount: number; groups: Array<{ action: string; label: string; count: number }>;
  fdh?: { unsent: number; sentToday: number; sentAny: number; total: number };
  lifecycle?: { actionRequired: number; pending: number; resolved: number; total: number } };
type Snapshot = { data: StmZeroRow[]; total: number; summary: Summary; snapshot: string };
const money = (n: number | null) => n == null ? 'ไม่ระบุ' : n.toLocaleString('th-TH', { minimumFractionDigits: 2 });
const writeWorkbook = (name: string, sheets: Array<[string, Record<string, unknown>[]]>) => {
  const wb = XLSX.utils.book_new();
  for (const [label, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), label);
  XLSX.writeFile(wb, `${name}.xlsx`);
};

export function StmZeroAuditPanel({ mode = 'stm' }: { mode?: 'stm' | 'rep-sheet-zero' }) {
  const isRep = mode === 'rep-sheet-zero';
  const title = isRep ? 'REP Data Sheet 0' : 'STM 0';
  const endpoint = `/api/reconciliation/${isRep ? 'rep-sheet-zero' : 'stm-zero'}`;
  const [catalog, setCatalog] = useState<RepErrorCatalog>({});
  const [catalogError, setCatalogError] = useState('');
  useEffect(() => {
    if (!isRep) return;
    let active = true;
    loadRepErrorCatalog().then(data => { if (active) setCatalog(data); }).catch(() => { if (active) setCatalogError('โหลดคำอธิบายรหัสไม่สำเร็จ ยังดูข้อความต้นฉบับ REP และข้อมูล HIS ได้'); });
    return () => { active = false; };
  }, [isRep]);
  const reasons = (row: StmZeroRow) => {
    const { original, explanations } = repSheetZeroReasons(row, catalog);
    return <div className="rs-reasons">{original.map(r => <p key={r.label}><strong>{r.label}:</strong> {r.text}</p>)}{explanations.map(r => <p key={r.code}><strong>{r.code}</strong> · {r.description}{r.guide && <small>แนวทางตรวจ/แก้ไข: {r.guide}</small>}</p>)}{!original.length && !explanations.length && <p>ไม่พบเหตุผลหรือรหัสในแถวนี้ ต้องตรวจไฟล์ REP ต้นฉบับเพิ่มเติม</p>}</div>;
  };
  const [start, setStart] = useState(() => `${formatLocalDateInput().slice(0, 7)}-01`);
  const [end, setEnd] = useState(formatLocalDateInput);
  const [action, setAction] = useState(''); const [match, setMatch] = useState(''); const [search, setSearch] = useState('');
  const [fdhStatus, setFdhStatus] = useState<string>(isRep ? 'unsent' : 'all');
  const [lifecycleTab, setLifecycleTab] = useState<'all' | 'action_required' | 'pending' | 'resolved'>('all');
  const [result, setResult] = useState<Snapshot | null>(null); const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState({ start: '', end: '', action: '', match: '', search: '', fdhStatus: isRep ? 'unsent' : 'all', lifecycle: 'all' });
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [selected, setSelected] = useState<Record<string, StmZeroRow>>({});
  const [detail, setDetail] = useState<StmZeroRow | null>(null);
  const [source, setSource] = useState<{ diagnoses: Record<string, unknown>[]; procedures: Record<string, unknown>[]; items: Record<string, unknown>[]; warnings: string[]; warning: string } | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false); const [sourceError, setSourceError] = useState('');
  const detailRequest = useRef(0);
  const [reviewed, setReviewed] = useState(false); const [note, setNote] = useState('');
  const [channel, setChannel] = useState('fdh');
  const [fixingVn, setFixingVn] = useState<string | null>(null);
  const [batchFixing, setBatchFixing] = useState(false);
  const [syncingResolve, setSyncingResolve] = useState(false);
  const [resolvingBatch, setResolvingBatch] = useState(false);
  const [fixNotification, setFixNotification] = useState<{ type: 'success' | 'error'; message: string; details?: string[] } | null>(null);
  const load = async (nextPage = 1, overrides: Partial<typeof loaded> = {}) => {
    setLoading(true); setError(''); setResult(null); setSelected({}); setReviewed(false);
    const filters = { ...(nextPage === 1 ? { start, end, action, match, search, fdhStatus, lifecycle: lifecycleTab } : loaded), ...overrides };
    try {
      const query = new URLSearchParams({ startDate: filters.start, endDate: filters.end, action: filters.action,
        match: filters.match, search: filters.search, fdhStatus: filters.fdhStatus || '', lifecycle: filters.lifecycle || 'all', page: String(nextPage) });
      const response = await fetch(`${endpoint}?${query}`);
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'โหลด audit ไม่สำเร็จ');
      setResult(payload); setPage(nextPage); setLoaded(filters);
    } catch (err) { setError(err instanceof Error ? err.message : 'โหลด audit ไม่สำเร็จ'); }
    finally { setLoading(false); }
  };
  const openDetail = async (row: StmZeroRow) => {
    const requestId = ++detailRequest.current;
    setDetail(row); setSource(null); setSourceError(''); setSourceLoading(true);
    try {
      const query = new URLSearchParams({ startDate: loaded.start, endDate: loaded.end, sourceId: row.id });
      const response = await fetch(`${endpoint}?${query}`);
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'อ่านข้อมูล HIS ไม่สำเร็จ');
      if (detailRequest.current === requestId) setSource(payload.data);
    } catch (err) { if (detailRequest.current === requestId) setSourceError(err instanceof Error ? err.message : 'อ่านข้อมูล HIS ไม่สำเร็จ'); }
    finally { if (detailRequest.current === requestId) setSourceLoading(false); }
  };
  const exportExecutive = () => {
    if (!result) return;
    const s = result.summary;
    writeWorkbook(`audit_${isRep ? 'REP_DataSheet0' : 'STM0'}_${loaded.start}_${loaded.end}`, [['สรุปผู้บริหาร', [
      { หัวข้อ: 'แหล่งข้อมูล', ค่า: title },
      { หัวข้อ: 'ช่วงวันที่นำเข้า', ค่า: `${loaded.start} ถึง ${loaded.end}` },
      { หัวข้อ: 'เวลาประมวลผล', ค่า: result.snapshot },
      { หัวข้อ: 'ตัวกรอง', ค่า: `${ZERO_ACTION_LABELS[loaded.action as keyof typeof ZERO_ACTION_LABELS] || 'ทุกเหตุผล'} / ${loaded.match || 'ทุกสถานะจับคู่'} / ${loaded.search || 'ไม่มีคำค้น'}` },
      { หัวข้อ: 'แถวทั้งหมดตามตัวกรอง', ค่า: s.total }, { หัวข้อ: isRep ? 'ระบุยอดชดเชย 0 ใน REP' : 'ยืนยันยอดจ่าย 0 บาท', ค่า: s.confirmedZero },
      { หัวข้อ: 'ยอดจ่ายไม่ทราบค่า', ค่า: s.unknownPayment }, { หัวข้อ: 'จับคู่ HIS ได้', ค่า: s.matched },
      { หัวข้อ: 'ยังจับคู่ HIS ไม่ได้', ค่า: s.unmatched }, { หัวข้อ: 'พบยอดจ่ายใน Visit เดียวกัน', ค่า: s.paidElsewhere },
      { หัวข้อ: 'แถวที่เลือกเตรียมตรวจส่งใหม่ได้ (ยังไม่อนุมัติส่ง)', ค่า: s.prepareCandidates },
      { หัวข้อ: 'หมายเหตุ', ค่า: `นับแถว ${title} ไม่ใช่จำนวนผู้ป่วยหรือ Visit; ข้อมูลเฉพาะไฟล์ที่นำเข้า ยังไม่ใช่รายได้ที่เรียกคืนได้${isRep ? '; REP ไม่ใช่หลักฐานยอดจ่าย STM' : ''}` },
    ]], ['ประเด็นที่ต้องติดตาม', s.groups.map(g => ({ ประเด็น: g.label, จำนวนแถว: g.count }))]]);
  };
  const chosen = Object.values(selected);
  const exportFdhExcel = async (onlySelected = false) => {
    let listToExport = onlySelected && chosen.length > 0 ? chosen : [];
    if (!listToExport.length) {
      setLoading(true);
      try {
        const query = new URLSearchParams({
          startDate: loaded.start,
          endDate: loaded.end,
          action: loaded.action,
          match: loaded.match,
          search: loaded.search,
          exportAll: 'true',
          ...(isRep && loaded.fdhStatus ? { fdhStatus: loaded.fdhStatus } : {}),
        });
        const res = await fetch(`${endpoint}?${query}`);
        const json = await res.json();
        listToExport = json.success && Array.isArray(json.data) ? json.data : (result?.data || []);
      } catch {
        listToExport = result?.data || [];
      } finally {
        setLoading(false);
      }
    }

    if (!listToExport.length) {
      alert('ไม่มีรายการสำหรับส่งออก');
      return;
    }

    const opdRows = listToExport.filter(r => !r.an && r.vn);
    const ipdRows = listToExport.filter(r => Boolean(r.an));

    const formatRow = (r: StmZeroRow) => ({
      'ประเภท': r.an ? 'IPD' : 'OPD',
      'VN': r.vn || '',
      'AN': r.an || '',
      'HN': r.hn || '',
      'ชื่อ-สกุล': r.patient_name || '',
      'วันที่รับบริการ': r.service_date || '',
      'สิทธิ/กองทุน': r.maininscl || '',
      'ยอดเรียกเก็บ': r.amount ?? '',
      'ยอดชดเชยใน REP': r.paid_amount ?? 0,
      'รหัสเหตุผล': `${r.errorcode || ''} ${r.verifycode || ''}`.trim(),
      'ขั้นตอน': ZERO_ACTION_LABELS[r.action] || r.action,
      'สถานะส่ง FDH': r.fdh_sent_today ? 'ส่งวันนี้แล้ว' : (r.last_fdh_sent_at ? `เคยส่งเมื่อ ${r.last_fdh_sent_at.slice(0, 10)}` : 'ยังไม่เคยส่ง'),
      'วันที่ส่ง FDH ล่าสุด': r.last_fdh_sent_at || '',
      'TRAN_ID': r.tran_id || '',
      'ชื่อไฟล์ REP': r.source_filename || '',
      'ชีต': r.sheet_name || 'Data Sheet 0',
    });

    const sheets: Array<[string, Record<string, unknown>[]]> = [];
    if (opdRows.length) sheets.push(['OPD (ผู้ป่วยนอก)', opdRows.map(formatRow)]);
    if (ipdRows.length) sheets.push(['IPD (ผู้ป่วยใน)', ipdRows.map(formatRow)]);
    if (!sheets.length) sheets.push(['รวมทั้งหมด', listToExport.map(formatRow)]);

    writeWorkbook(`REP_DataSheet0_FDH_Target_${loaded.start}_${loaded.end}`, sheets);
  };

  const handleSelectAllPages = async () => {
    if (!result) return;
    setLoading(true);
    try {
      const query = new URLSearchParams({
        startDate: loaded.start,
        endDate: loaded.end,
        action: loaded.action,
        match: loaded.match,
        search: loaded.search,
        exportAll: 'true',
        ...(isRep && loaded.fdhStatus ? { fdhStatus: loaded.fdhStatus } : {}),
      });
      const res = await fetch(`${endpoint}?${query}`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const next: Record<string, StmZeroRow> = {};
        json.data.forEach((r: StmZeroRow) => { next[r.id] = r; });
        setSelected(next);
        setReviewed(false);
        setFixNotification({
          type: 'success',
          message: `เลือกครบทุกหน้าแล้วทั้งหมด ${json.data.length.toLocaleString('th-TH')} รายการ`,
        });
      }
    } catch {
      alert('เลือกทุกหน้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
    }
  };

  const handleExcelImportFilter = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const extractedVns = new Set<string>();
      const extractedAns = new Set<string>();
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
        for (const row of jsonRows) {
          for (const [key, val] of Object.entries(row)) {
            const strVal = String(val ?? '').trim();
            const normKey = key.trim().toUpperCase();
            if (normKey === 'VN' || normKey === 'VISIT' || normKey === 'VISIT_NO') {
              if (strVal) extractedVns.add(strVal);
            } else if (normKey === 'AN' || normKey === 'ADMISSION' || normKey === 'ADMISSION_NO') {
              if (strVal) extractedAns.add(strVal);
            } else {
              if (/^\d{12}$/.test(strVal)) extractedVns.add(strVal);
              else if (/^\d{9}$/.test(strVal)) extractedAns.add(strVal);
            }
          }
        }
      }
      if (extractedVns.size === 0 && extractedAns.size === 0) {
        alert('ไม่พบคอลัมน์ VN หรือ AN ในไฟล์ Excel ที่เลือก');
        return;
      }
      if (result) {
        const nextSelected = { ...selected };
        let matchedCount = 0;
        for (const row of result.data) {
          if ((row.vn && extractedVns.has(row.vn)) || (row.an && extractedAns.has(row.an))) {
            nextSelected[row.id] = row;
            matchedCount++;
          }
        }
        setSelected(nextSelected);
        setReviewed(false);
        setFixNotification({
          type: 'success',
          message: `นำเข้าไฟล์ Excel สำเร็จ: พบ ${extractedVns.size} VN และ ${extractedAns.size} AN (ตรงกับรายการในหน้านี้ ${matchedCount} แถว และเลือกให้เรียบร้อยแล้ว)`
        });
      }
    } catch (err) {
      alert(`อ่านไฟล์ Excel ไม่สำเร็จ: ${err instanceof Error ? err.message : 'รูปแบบไฟล์ไม่ถูกต้อง'}`);
    } finally {
      e.target.value = '';
    }
  };

  const exportQueue = () => writeWorkbook(`STM0_เตรียมแก้ไข_${loaded.start}_${loaded.end}`, [['รายการตรวจส่งใหม่', chosen.map(r => ({
    รหัสแถว: r.id, Batch: r.batch_id, ไฟล์: r.source_filename, ชีต: r.sheet_name, แถวข้อมูลนำเข้า: r.row_no ?? '',
    HN: r.hn, VN: r.vn, AN: r.an, TRAN_ID: r.tran_id, วันที่บริการ: r.service_date,
    ยอดจ่าย: r.paid_amount, รหัสเหตุผล: `${r.errorcode} ${r.verifycode}`, ขั้นตอน: ZERO_ACTION_LABELS[r.action],
    ช่องทาง: channel === 'fdh' ? 'FDH (ผู้ใช้ยืนยันช่องทางเดิม)' : 'eClaim / OSR', บันทึกตรวจสอบ: note, เวลาข้อมูลAudit: result?.snapshot || '',
    ยืนยันตรวจข้อมูล: reviewed ? 'ตรวจแล้ว; ต้องยืนยันสิทธิแก้ไขกับระบบปลายทางอีกครั้ง' : 'ยังไม่ยืนยัน',
  }))]]);
  // ต้องตรงกับสิ่งที่ applyRepSheetZeroFix เขียนลง HOSxP เมื่อส่ง fixType 'ALL'
  const autoFixSteps =
    '• ผูกรหัส Claim/Authen Code ที่ยังว่าง\n' +
    '• ลบรหัสหัตถการตัวเลขที่ค้างใน ovstdiag\n' +
    '• ตั้งรหัสโรคหลักจากรหัสที่มีอยู่\n' +
    '• สร้างรายการทันตกรรม (dtmain) ถ้ามีรหัสโรคฟันแต่ยังไม่มีรายการ\n\n' +
    'ระบบแก้เฉพาะส่วนที่พบปัญหา ไม่เพิ่มรหัสวินิจฉัยใหม่ และย้อนกลับจากหน้านี้ไม่ได้';

  const handleSingleAutoFix = async (row: StmZeroRow) => {
    if (!row.vn && !row.an) return;
    if (!window.confirm(`ยืนยันแก้ไขข้อมูลใน HOSxP ของ ${row.vn ? `VN ${row.vn}` : `AN ${row.an}`} (HN ${row.hn || 'ไม่พบ'})?\n\n${autoFixSteps}`)) return;
    const targetKey = row.vn || row.an;
    setFixingVn(targetKey);
    setFixNotification(null);
    try {
      const res = await fetch('/api/reconciliation/rep-sheet-zero/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vn: row.vn, an: row.an, fixType: 'ALL' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'แก้ไขอัตโนมัติไม่สำเร็จ');
      setFixNotification({
        type: json.data.success === false ? 'error' : 'success',
        message: `${row.vn ? `VN ${row.vn}` : `AN ${row.an}`}: ${json.data.message}`,
        details: json.data.actionsApplied,
      });
      if (detail && detail.id === row.id) {
        void openDetail(row);
      }
    } catch (err) {
      setFixNotification({
        type: 'error',
        message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการแก้ไขอัตโนมัติ',
      });
    } finally {
      setFixingVn(null);
    }
  };

  const handleBatchAutoFix = async (fixAll = false) => {
    const eligible = chosen.filter(r => r.vn || r.an);
    if (!fixAll && !eligible.length) return;

    if (fixAll) {
      const confirmRun = window.confirm(
        `ยืนยันการดำเนินการแก้ไขอัตโนมัติ "ทุกรายการใน Data Sheet 0" (${result?.total?.toLocaleString('th-TH') || 0} รายการ)?\n\n` +
        `ระบบจะตรวจและแก้ไขรหัส Claim/Authen Code, ลบรหัสหัตถการตัวเลขตกค้างใน ovstdiag, ตั้งรหัสโรคหลักจากรหัสที่มีอยู่ และตรวจสร้าง dtmain สำหรับทันตกรรมใน HOSxP ให้อัตโนมัติ (ไม่เพิ่มรหัสวินิจฉัยใหม่)`
      );
      if (!confirmRun) return;
    } else if (!window.confirm(`ยืนยันแก้ไขข้อมูลใน HOSxP ของรายการที่เลือก ${eligible.length.toLocaleString('th-TH')} รายการ?\n\n${autoFixSteps}`)) {
      return;
    }

    setBatchFixing(true);
    setFixNotification(null);
    try {
      const payload = fixAll
        ? {
            all: true,
            startDate: loaded.start,
            endDate: loaded.end,
            action: loaded.action,
            match: loaded.match,
            search: loaded.search,
            fdhStatus: loaded.fdhStatus,
          }
        : {
            items: eligible.map(r => ({ vn: r.vn, an: r.an })),
          };

      const res = await fetch('/api/reconciliation/rep-sheet-zero/batch-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'แก้ไขอัตโนมัติแบบกลุ่มไม่สำเร็จ');
      const { fixedCount, total, results } = json.data;
      const allActions = results.flatMap((r: any) => r.actionsApplied || []);
      setFixNotification({
        type: 'success',
        message: `ดำเนินการแก้ไขอัตโนมัติสำเร็จ ${fixedCount} จาก ${total} รายการ`,
        details: allActions.slice(0, 15),
      });
      await load(page);
    } catch (err) {
      setFixNotification({
        type: 'error',
        message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการแก้ไขอัตโนมัติแบบกลุ่ม',
      });
    } finally {
      setBatchFixing(false);
    }
  };

  const handleAutoSyncResolve = async () => {
    if (!loaded.start || !loaded.end) return;
    setSyncingResolve(true);
    try {
      const res = await fetch('/api/reconciliation/rep-sheet-zero/auto-sync-resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate: loaded.start, endDate: loaded.end }),
      });
      const json = await res.json();
      if (json.success) {
        setFixNotification({
          type: 'success',
          message: `ซิงค์ตัดยอดสำเร็จ! ตัดยอดให้อัตโนมัติ ${json.data?.resolvedCount?.toLocaleString('th-TH') || 0} รายการ (พบผลส่ง FDH ผ่าน หรือได้รับการชดเชยแล้วใน STM)`,
        });
        void load(page);
      } else {
        alert(json.error || 'ซิงค์ตัดยอดไม่สำเร็จ');
      }
    } catch {
      alert('เชื่อมต่อเซิร์ฟเวอร์เพื่อซิงค์ตัดยอดไม่สำเร็จ');
    } finally {
      setSyncingResolve(false);
    }
  };

  const handleBatchResolve = async () => {
    if (!chosen.length) {
      alert('กรุณาเลือกรายการที่ต้องการตัดยอด');
      return;
    }
    const defaultReason = chosen.some(r => r.fdh_passed) ? 'ส่ง FDH ผ่านแล้ว' : 'ตรวจสอบผ่านแล้ว / ปิดเคส';
    const reason = prompt('ระบุเหตุผลการตัดยอด (เช่น ส่ง FDH ผ่านแล้ว / ยอมรับการตัดจ่าย / ได้รับเงินใน STM แล้ว):', defaultReason);
    if (reason === null) return;
    setResolvingBatch(true);
    try {
      const res = await fetch('/api/reconciliation/rep-sheet-zero/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: chosen.map(r => ({
            audit_id: r.id,
            vn: r.vn,
            an: r.an,
            hn: r.hn,
            tran_id: r.tran_id,
          })),
          reason: reason.trim() || 'ตัดยอดโดยเจ้าหน้าที่',
        }),
      });
      const json = await res.json();
      if (json.success) {
        setFixNotification({
          type: 'success',
          message: `ตัดยอดสำเร็จทั้งหมด ${json.data?.count || chosen.length} รายการ (ย้ายเข้าแท็บ "ตัดยอด / ผ่านแล้ว")`,
        });
        setSelected({});
        void load(page);
      } else {
        alert(json.error || 'ตัดยอดไม่สำเร็จ');
      }
    } catch {
      alert('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ');
    } finally {
      setResolvingBatch(false);
    }
  };

  const handleSingleResolve = async (row: StmZeroRow) => {
    try {
      const reason = row.fdh_passed ? 'ส่ง FDH ประมวลผลผ่าน' : (row.has_payment ? 'ได้รับเงินใน STM แล้ว' : 'ตัดยอดโดยเจ้าหน้าที่');
      const res = await fetch('/api/reconciliation/rep-sheet-zero/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ audit_id: row.id, vn: row.vn, an: row.an, hn: row.hn, tran_id: row.tran_id }],
          reason,
        }),
      });
      const json = await res.json();
      if (json.success) {
        void load(page);
      } else {
        alert(json.error || 'ตัดยอดไม่สำเร็จ');
      }
    } catch {
      alert('ตัดยอดไม่สำเร็จ');
    }
  };

  const handleSingleUnresolve = async (row: StmZeroRow) => {
    if (!confirm(`ต้องการยกเลิกการตัดยอดของ ${row.vn || row.an || row.hn} และนำกลับมาคิวรอตรวจหรือไม่?`)) return;
    try {
      const res = await fetch('/api/reconciliation/rep-sheet-zero/unresolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auditIds: [row.id] }),
      });
      const json = await res.json();
      if (json.success) {
        void load(page);
      } else {
        alert(json.error || 'ยกเลิกการตัดยอดไม่สำเร็จ');
      }
    } catch {
      alert('ยกเลิกการตัดยอดไม่สำเร็จ');
    }
  };

  const handoff = async (ipd: boolean) => {
    let rows = chosen.filter(r => ipd ? Boolean(r.an) : !r.an && r.vn);
    if (!rows.length || !reviewed || !note.trim()) return;

    if (isRep) {
      const alreadySent = rows.filter(r => r.last_fdh_sent_at);
      if (alreadySent.length > 0) {
        const proceedWithExclusion = window.confirm(
          `มี ${alreadySent.length} จาก ${rows.length} รายการที่เคยส่งออก FDH ไปแล้ว (หากส่งซ้ำ FDH จะปฏิเสธ 409 Duplicate Visit)!\n\n` +
          `• กด [ตกลง (OK)] เพื่อ "ข้ามรายการที่เคยส่งแล้ว" และเปิดส่งเฉพาะ ${rows.length - alreadySent.length} รายการที่ยังไม่เคยส่ง\n` +
          `• กด [ยกเลิก (Cancel)] เพื่อยกเลิกและตรวจรายการใหม่อีกครั้ง`
        );
        if (!proceedWithExclusion) return;
        rows = rows.filter(r => !r.last_fdh_sent_at);
        if (!rows.length) {
          setError('ทุกรายการที่เลือกเคยส่งออก FDH แล้ว ระบบป้องกันการส่งซ้ำ');
          return;
        }
      }
    }

    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ startDate: loaded.start, endDate: loaded.end, checkIds: rows.map(r => r.id).join(',') });
      const response = await fetch(`${endpoint}?${query}`);
      const payload = await response.json();
      const refreshed: StmZeroRow[] = payload.data || [];
      const matchFn = isRep
        ? (r: StmZeroRow, current: StmZeroRow) => current.id === r.id && current.vn === r.vn && current.an === r.an && current.hn === r.hn
        : (r: StmZeroRow, current: StmZeroRow) => current.id === r.id && current.vn === r.vn && current.an === r.an && current.hn === r.hn && current.service_date === r.service_date;
      if (!response.ok || !payload.success || rows.some(r => !refreshed.some(current => matchFn(r, current)))) {
        setError('ข้อมูลเปลี่ยนหรือยังยืนยันส่งใหม่ไม่ได้ กรุณาโหลด audit และตรวจรายการอีกครั้ง'); setReviewed(false); return;
      }
    const dates = rows.map(r => r.service_date.slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (dates.length !== rows.length) { setError('บางรายการไม่มีวันที่บริการ กรุณาตรวจต้นทางก่อนส่งต่อ'); return; }
    navigateFromDashboard(ipd ? 'ipdExport' : 'fdh', { contextLabel: `${title}: ${note.trim()} — ตรวจสิทธิแก้ไขและยืนยันส่งซ้ำก่อนส่งจริง`,
      startDate: dates[0], endDate: dates[dates.length - 1],
      ...(ipd ? { ipdExport: { targetAns: [...new Set(rows.map(r => r.an))] } } : { fdh: { statusFilter: 'all', targetVns: [...new Set(rows.map(r => r.vn))] } }),
    });
    } catch { setError('ตรวจสถานะล่าสุดไม่สำเร็จ กรุณาลองใหม่ก่อนเปิดส่งออก'); }
    finally { setLoading(false); }
  };
  const chosenRef = useRef<HTMLElement>(null);
  const tableRows = result?.data || [];
  const allRowsSelected = Boolean(tableRows.length && tableRows.every(r => Boolean(selected[r.id])));
  const selectPage = () => {
    setReviewed(false);
    const next = { ...selected };
    tableRows.forEach(r => { next[r.id] = r; });
    setSelected(next);
  };
  const fixableCount = chosen.filter(r => r.vn || r.an).length;
  const opdCount = chosen.filter(r => !r.an && r.vn).length;
  const ipdCount = chosen.filter(r => r.an).length;
  const changeFdhStatus = (value: string) => { setFdhStatus(value); void load(1, { fdhStatus: value }); };
  const lifecyclePill = (r: StmZeroRow) => {
    if (r.is_resolved) return <><Pill tone="success">ตัดยอดแล้ว</Pill>{r.resolution_reason && <small>{r.resolution_reason}</small>}</>;
    if (r.has_payment) return <Pill tone="success">ชดเชยใน STM แล้ว</Pill>;
    if (r.fdh_passed) return <><Pill tone="success">FDH ผ่านแล้ว</Pill>{r.fdh_status_message && <small>{r.fdh_status_message}</small>}</>;
    if (r.lifecycle_status === 'pending') return <><Pill tone="warning">ส่งแล้ว รอผล</Pill>{r.last_fdh_sent_at && <small>ส่งเมื่อ {r.last_fdh_sent_at}{r.fdh_sent_today && ' (วันนี้)'}</small>}</>;
    return <Pill tone="danger">รอจัดการ</Pill>;
  };

  return <section className="wp ar-page" aria-label={`ตรวจ ${title}`}>
    <WorkHead title={`ตรวจ ${title}`} subtitle={isRep ? 'ดูเหตุผลใน REP แก้ข้อมูลใน HOSxP และเตรียมส่งเบิกซ้ำเข้า FDH / e-Claim' : 'ค้นรายการจ่าย 0 บาท เทียบกับ HIS และเตรียมแก้ไขส่งใหม่'}>
      {isRep && (
        <>
          <button type="button" className="wp-button" onClick={() => navigateFromDashboard('repstm', {})}>นำเข้าไฟล์ REP</button>
          <button type="button" className="wp-button" disabled={!result || loading || !tableRows.length} onClick={() => exportFdhExcel(false)}>Excel สำหรับส่ง FDH</button>
        </>
      )}
      <button type="button" className="wp-button" disabled={!result || loading} onClick={exportExecutive}>Excel สรุปผู้บริหาร</button>
    </WorkHead>
    {catalogError && <Notice tone="warning" title={catalogError} />}

    <section className="wp-panel" aria-label={`ตัวกรอง ${title}`}>
      <form className="wp-toolbar" onSubmit={e => { e.preventDefault(); void load(); }}>
        <div className="wp-dates rs-dates">
          <span>นำเข้าไฟล์ตั้งแต่</span>
          <input type="date" aria-label="นำเข้าตั้งแต่" value={start} onChange={e => setStart(e.target.value)} />
          ถึง
          <input type="date" aria-label="นำเข้าถึง" value={end} onChange={e => setEnd(e.target.value)} />
        </div>
        <input type="text" aria-label="ค้น HN / VN / AN / รหัส / ไฟล์" placeholder="ค้น HN / VN / AN / รหัส / ไฟล์" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="wp-actions">
          <button type="submit" className="wp-button is-primary" disabled={loading}>{loading ? 'กำลังตรวจ...' : `ค้นหา ${title}`}</button>
        </div>
      </form>
      <Filters activeCount={match ? 1 : 0}>
        <Field label="ขั้นตอนติดตาม">
          <select value={action} onChange={e => setAction(e.target.value)}><option value="">ทุกขั้นตอน</option>{Object.entries(ZERO_ACTION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </Field>
        <Field label="การจับคู่กับ HIS">
          <select value={match} onChange={e => setMatch(e.target.value)}><option value="">ทั้งหมด</option><option value="matched">จับคู่ HIS แล้ว</option><option value="unmatched">ยังจับคู่ไม่ได้</option></select>
        </Field>
        {isRep && (
          <Field label="สถานะส่ง FDH">
            <select value={fdhStatus} onChange={e => changeFdhStatus(e.target.value)}>
              <option value="unsent">ยังไม่เคยส่ง FDH (แนะนำ)</option>
              <option value="sent_previously">เคยส่ง FDH แล้ว (ทุกรอบ)</option>
              <option value="sent_today">ส่ง FDH แล้ววันนี้</option>
              <option value="all">ทั้งหมด (รวมที่เคยส่งแล้ว)</option>
            </select>
          </Field>
        )}
      </Filters>
      {isRep && (
        <div className="rs-tabs-end">
          <CountTabs
            label="สถานะการจัดการ"
            items={[
              { key: 'all', label: 'ทั้งหมด', count: result?.summary?.lifecycle?.total ?? result?.total ?? 0 },
              { key: 'action_required', label: 'รอจัดการ', note: 'ยังไม่ส่งหรือยังไม่ผ่าน', count: result?.summary?.lifecycle?.actionRequired ?? 0, tone: 'danger' },
              { key: 'pending', label: 'ส่งแล้ว รอผล', count: result?.summary?.lifecycle?.pending ?? 0, tone: 'warning' },
              { key: 'resolved', label: 'ตัดยอด / ผ่านแล้ว', count: result?.summary?.lifecycle?.resolved ?? 0 },
            ]}
            value={lifecycleTab}
            onChange={key => { setLifecycleTab(key); void load(1, { lifecycle: key }); }}
          />
        </div>
      )}
    </section>

    {error && <Notice tone="danger" title={error} />}
    {fixNotification && (
      <Notice tone={fixNotification.type === 'success' ? 'success' : 'danger'} title={fixNotification.message}>
        {fixNotification.details && fixNotification.details.length > 0 && <ul className="rs-list">{fixNotification.details.map((d, idx) => <li key={idx}>{d}</li>)}</ul>}
      </Notice>
    )}

    {loading && <div className="wp-panel"><div className="wp-empty rs-flat" role="status">กำลังเทียบ {isRep ? 'REP' : 'STM'} กับข้อมูล HIS...</div></div>}
    {!result && !loading && !error && (
      <div className="wp-panel">
        <div className="wp-empty rs-flat">
          เลือกช่วงวันที่นำเข้าไฟล์ (ไม่ใช่วันที่บริการ) แล้วกด “ค้นหา {title}”<br />
          {isRep ? 'ระบบเก็บ Data Sheet 0 ให้อัตโนมัติตอนนำเข้า REP ถ้าเคยนำเข้าเฉพาะชีตหลัก ให้นำเข้าไฟล์เดิมอีกครั้งเพื่อเพิ่มชีตนี้' : 'ถ้ายังไม่มีข้อมูล ให้นำเข้า STM จากเมนูนำเข้า REP / STM ก่อน'}
        </div>
      </div>
    )}

    {result && <>
      <Metrics>
        <Metric label={isRep ? 'รายการ Data Sheet 0' : 'ยืนยันจ่าย 0 บาท'} value={(isRep ? result.summary.total : result.summary.confirmedZero).toLocaleString('th-TH')} unit="แถว" note={isRep ? 'ทุกแถวตามตัวกรอง' : 'ไฟล์ระบุยอดจ่ายเป็น 0 ชัดเจน'} />
        <Metric label="ยังจับคู่ HIS ไม่ได้" value={result.summary.unmatched.toLocaleString('th-TH')} unit="แถว" note="ต้องตรวจ VN / AN และ HN" tone={result.summary.unmatched > 0 ? 'warning' : 'neutral'} />
        {isRep
          ? <Metric label="จับคู่ HIS แล้ว" value={result.summary.matched.toLocaleString('th-TH')} unit="แถว" note="เปิดเทียบข้อมูลต้นทางได้" />
          : <Metric label="ไม่ทราบยอดจ่าย" value={result.summary.unknownPayment.toLocaleString('th-TH')} unit="แถว" note="ไม่ถือเป็นรายการจ่าย 0" />}
        <Metric label="พบยอดจ่ายใน Visit เดียวกัน" value={result.summary.paidElsewhere.toLocaleString('th-TH')} unit="แถว" note="ตรวจระดับรายการก่อนส่งซ้ำ" />
      </Metrics>

      <section className="wp-panel" aria-label="รายการตรวจสอบ">
        <div className="ar-panel-head">
          <div>
            <h2>รายการตรวจสอบ {result.total.toLocaleString('th-TH')} แถว</h2>
            <p>นับเป็นแถว ไม่ใช่จำนวน Visit · นำเข้า {loaded.start} ถึง {loaded.end} · ประมวลผล {new Date(result.snapshot).toLocaleString('th-TH')}{!isRep && ' · แถว 0 อาจเป็นเพียงบางรายการของ Visit ที่ได้รับเงินแล้ว จึงไม่ใช่ยอดเสียหาย'}</p>
          </div>
          {isRep && (
            <div className="wp-actions">
              <button type="button" className="wp-button" disabled={loading || syncingResolve} onClick={() => void handleAutoSyncResolve()} title="ตัดยอดให้รายการที่ส่ง FDH ผ่าน หรือได้รับเงินใน STM แล้ว">
                {syncingResolve ? 'กำลังซิงค์ตัดยอด...' : 'ซิงค์ตัดยอดอัตโนมัติ'}
              </button>
              <button type="button" className="wp-button" disabled={loading || batchFixing || !tableRows.length} onClick={() => void handleBatchAutoFix(true)} title="แก้ข้อมูลใน HOSxP ทุกรายการตามตัวกรองปัจจุบัน">
                {batchFixing ? 'กำลังแก้ไขใน HOSxP...' : `แก้ไขอัตโนมัติทุกรายการ (${result.total.toLocaleString('th-TH')})`}
              </button>
            </div>
          )}
        </div>

        <div className="ar-chips" role="group" aria-label="กรองขั้นตอน">
          <button type="button" disabled={loading} aria-pressed={loaded.action === ''} onClick={() => { setAction(''); void load(1, { action: '' }); }}>ทุกขั้นตอน</button>
          {result.summary.groups.filter(g => g.count).map(g => <button type="button" disabled={loading} aria-pressed={loaded.action === g.action} key={g.action} onClick={() => { setAction(g.action); void load(1, { action: g.action }); }}>{g.label} <strong>{g.count.toLocaleString('th-TH')}</strong></button>)}
        </div>
        {isRep && result.summary.fdh && (
          <div className="ar-chips" role="group" aria-label="กรองสถานะการส่ง FDH">
            {([
              ['unsent', 'ยังไม่เคยส่ง FDH', result.summary.fdh.unsent],
              ['sent_previously', 'เคยส่ง FDH แล้ว', result.summary.fdh.sentAny],
              ['sent_today', 'ส่ง FDH วันนี้', result.summary.fdh.sentToday],
              ['all', 'ทั้งหมด', result.summary.fdh.total],
            ] as const).map(([key, label, total]) => (
              <button key={key} type="button" aria-pressed={loaded.fdhStatus === key || (key === 'all' && !loaded.fdhStatus)} onClick={() => changeFdhStatus(key)}>{label} <strong>{total.toLocaleString('th-TH')}</strong></button>
            ))}
          </div>
        )}
        {isRep && (loaded.fdhStatus === 'all' || loaded.fdhStatus === 'sent_previously') && result.summary.fdh && result.summary.fdh.sentAny > 0 && (
          <div className="rs-body">
            <Notice
              tone="warning"
              title={`มีรายการที่เคยส่ง FDH แล้ว ${result.summary.fdh.sentAny.toLocaleString('th-TH')} รายการ`}
              detail="ส่งซ้ำจะถูกปฏิเสธ (409 Duplicate Visit) ควรส่งจากรายการที่ยังไม่เคยส่ง"
              actions={<button type="button" className="wp-button is-small" onClick={() => changeFdhStatus('unsent')}>ดูเฉพาะที่ยังไม่เคยส่ง ({result.summary.fdh.unsent.toLocaleString('th-TH')})</button>}
            />
          </div>
        )}

        <div className="wp-listbar">
          <span>{chosen.length > 0 ? <>เลือกแล้ว <strong>{chosen.length.toLocaleString('th-TH')}</strong> แถว</> : 'ติ๊กเลือกแถวเพื่อแก้ไขหรือเตรียมส่งใหม่'}</span>
          <div className="wp-actions">
            {chosen.length > 0 && <button type="button" className="wp-button is-small is-primary" onClick={() => chosenRef.current?.scrollIntoView({ block: 'start' })}>ไปที่ปุ่มดำเนินการ</button>}
            <button type="button" className="wp-button is-small" onClick={selectPage}>เลือกทั้งหน้า ({tableRows.length})</button>
            {result.total > tableRows.length && <button type="button" className="wp-button is-small" disabled={loading} onClick={() => void handleSelectAllPages()}>เลือกทุกหน้า ({result.total.toLocaleString('th-TH')})</button>}
            {isRep && (
              <label className="wp-button is-small">
                เลือกจากไฟล์ Excel
                <input type="file" accept=".xlsx,.xls,.csv" onChange={e => void handleExcelImportFilter(e)} />
              </label>
            )}
            {chosen.length > 0 && <button type="button" className="wp-button is-small" onClick={() => setSelected({})}>ล้างที่เลือก</button>}
          </div>
        </div>

        {tableRows.length === 0 ? (
          <div className="wp-empty">ไม่พบรายการตามเงื่อนไข {isRep && loaded.fdhStatus === 'unsent' ? 'ไม่มีรายการค้างส่ง' : 'ลองปรับตัวกรอง'}</div>
        ) : (
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead><tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="เลือกแถวทั้งหมดในหน้านี้"
                    checked={allRowsSelected}
                    onChange={e => {
                      if (e.target.checked) {
                        selectPage();
                      } else {
                        setReviewed(false);
                        const currentIds = new Set(tableRows.map(r => r.id));
                        const next = { ...selected };
                        Object.keys(next).forEach(k => { if (currentIds.has(k)) delete next[k]; });
                        setSelected(next);
                      }
                    }}
                  />
                </th>
                <th>Visit</th><th>ไฟล์ต้นทาง</th><th className="is-right">{isRep ? 'ชดเชยใน REP' : 'ยอดจ่าย'}</th><th>เหตุผล / ขั้นตอน</th><th>สถานะ</th><th aria-label="ดำเนินการ" />
              </tr></thead>
              <tbody>
                {tableRows.map(r => {
                  const visitName = r.an || r.vn || r.tran_id || r.id;
                  return <tr key={r.id} className={selected[r.id] ? 'is-selected' : ''}>
                    <td data-label="เลือก"><input aria-label={`เลือก ${visitName}`} type="checkbox" checked={Boolean(selected[r.id])} onChange={e => { setReviewed(false); setSelected(prev => { const next = { ...prev }; if (e.target.checked) next[r.id] = r; else delete next[r.id]; return next; }); }} /></td>
                    <td data-label="Visit" className="is-nowrap">
                      <span className="wp-code">{r.an ? `AN ${r.an}` : r.vn ? `VN ${r.vn}` : 'รอจับคู่ HIS'}</span>
                      <small>{r.an ? 'IPD' : r.vn ? 'OPD' : r.encounter_type === 'OP' ? 'OPD' : r.encounter_type === 'IP' ? 'IPD' : 'ไม่ทราบประเภท'} · HN {r.hn || 'ไม่พบ'}</small>
                      <small>{r.service_date || 'ไม่ระบุวันที่'}{r.tran_id && ` · TRAN_ID ${r.tran_id}`}</small>
                    </td>
                    <td data-label="ไฟล์ต้นทาง" className="is-wide"><span className="rs-path">{r.source_filename}</span><small>{r.sheet_name || 'STM'} · {r.statement_no || r.tran_id || r.id}</small></td>
                    <td data-label={isRep ? 'ชดเชยใน REP' : 'ยอดจ่าย'} className="is-right">{money(r.paid_amount)}</td>
                    <td data-label="เหตุผล" className="is-wide">{isRep ? reasons(r) : <b>{r.errorcode} {r.verifycode}</b>}<small>ขั้นตอน: {ZERO_ACTION_LABELS[r.action]}</small></td>
                    <td data-label="สถานะ">
                      {isRep ? lifecyclePill(r) : r.matched ? <Pill tone="success">จับคู่ HIS แล้ว</Pill> : <Pill tone="warning">รอจับคู่ HIS</Pill>}
                      {isRep && <small className={r.matched ? undefined : 'is-warning'}>{r.matched ? 'จับคู่ HIS แล้ว' : 'ยังจับคู่ HIS ไม่ได้'}</small>}
                      {r.payment_uncertain && <small className="is-warning">Visit มียอดจ่ายที่ไม่ทราบค่า</small>}
                    </td>
                    <td data-label="">
                      <div className="ar-stack">
                        <button type="button" className="wp-button is-small" aria-label={`ดูหลักฐาน ${visitName}`} onClick={() => void openDetail(r)}>ดูหลักฐาน</button>
                        {isRep && r.matched && Boolean(r.vn) && !r.is_resolved && (
                          <button type="button" className="wp-button is-small" aria-label={`แก้ไขอัตโนมัติ ${visitName}`} disabled={fixingVn === r.vn} onClick={() => void handleSingleAutoFix(r)} title="แก้ข้อมูลใน HOSxP (Authen, ทันตกรรม, ตารางโรค)">
                            {fixingVn === r.vn ? 'กำลังแก้...' : 'แก้ไขอัตโนมัติ'}
                          </button>
                        )}
                        {isRep && (r.is_resolved
                          ? <button type="button" className="wp-button is-small is-quiet-danger" aria-label={`ยกเลิกตัดยอด ${visitName}`} onClick={() => void handleSingleUnresolve(r)}>ยกเลิกตัดยอด</button>
                          : <button type="button" className="wp-button is-small" aria-label={`ตัดยอด ${visitName}`} onClick={() => void handleSingleResolve(r)}>ตัดยอด</button>)}
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="wp-pager">
          <button type="button" className="wp-button is-small" disabled={loading || page <= 1} onClick={() => void load(page - 1)}>ก่อนหน้า</button>
          <span>หน้า {page} จาก {Math.max(1, Math.ceil(result.total / 50))}</span>
          <button type="button" className="wp-button is-small" disabled={loading || page * 50 >= result.total} onClick={() => void load(page + 1)}>ถัดไป</button>
        </div>
      </section>

      {chosen.length > 0 && (
        <section ref={chosenRef} className="wp-panel rs-anchor" aria-label="รายการที่เลือก">
          <div className="ar-panel-head">
            <div>
              <h2>รายการที่เลือก {chosen.length.toLocaleString('th-TH')} แถว</h2>
              <p>เปลี่ยนหน้าหรือค้นหาใหม่จะล้างรายการที่เลือกและการยืนยัน</p>
            </div>
            {isRep && (
              <div className="wp-actions">
                <button type="button" className="wp-button" disabled={batchFixing || !fixableCount} onClick={() => void handleBatchAutoFix(false)}>{batchFixing ? 'กำลังแก้ไขใน HOSxP...' : `แก้ไขอัตโนมัติที่เลือก (${fixableCount})`}</button>
                <button type="button" className="wp-button" disabled={resolvingBatch || !chosen.length} onClick={() => void handleBatchResolve()}>{resolvingBatch ? 'กำลังตัดยอด...' : `ตัดยอดที่เลือก (${chosen.length})`}</button>
                <button type="button" className="wp-button" disabled={!chosen.length} onClick={() => exportFdhExcel(true)}>Excel ที่เลือก ({chosen.length})</button>
              </div>
            )}
          </div>
          <div className="rs-body">
            <p className="rs-note">
              {isRep
                ? 'แก้ไขอัตโนมัติจะแก้ใน HOSxP โดยตรง: ผูกรหัส Claim/Authen Code, ลบรหัสหัตถการตัวเลขที่ค้างใน ovstdiag และสร้าง dtmain'
                : 'ตรวจเหตุผลของแถว 0 ให้ครบก่อนส่งใหม่ โดยเฉพาะรายการที่รออนุมัติ รอรอบจ่าย ยังจับคู่ไม่ได้ หรือพบยอดจ่ายแล้ว'}
            </p>
            <Field label="ช่องทางส่งต่อ">
              <select value={channel} onChange={e => { setChannel(e.target.value); setReviewed(false); }}><option value="fdh">FDH — เปิดหน้าส่งออก (OPD / IPD)</option><option value="eclaim">eClaim / OSR — ดาวน์โหลดรายการไปดำเนินการ</option></select>
            </Field>
            <Field label="ผลการตรวจ / สิ่งที่แก้ไข">
              <textarea rows={3} value={note} onChange={e => { setNote(e.target.value); setReviewed(false); }} placeholder="ระบุเหตุผล หลักฐานที่ตรวจ และสิ่งที่แก้ไขในระบบ" />
            </Field>
            <label className="wp-check"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> ตรวจข้อมูลต้นทาง แก้ไขในระบบงาน และยืนยันสิทธิแก้ไขส่งใหม่ตามกองทุนแล้ว</label>
            <div className="wp-actions">
              <button type="button" className="wp-button" disabled={!chosen.length || !reviewed || !note.trim()} onClick={exportQueue}>Excel รายการที่ตรวจแล้ว</button>
              {channel === 'fdh' && <>
                <button type="button" className="wp-button is-primary" disabled={loading || !reviewed || !note.trim() || !opdCount} onClick={() => void handoff(false)}>เปิดหน้าส่งออก OPD ({opdCount})</button>
                <button type="button" className="wp-button is-primary" disabled={loading || !reviewed || !note.trim() || !ipdCount} onClick={() => void handoff(true)}>เปิดหน้าส่งออก IPD ({ipdCount})</button>
              </>}
            </div>
            <p className="rs-note">{!reviewed || !note.trim() ? 'กรอกผลการตรวจและติ๊กยืนยันก่อน ปุ่มจึงจะกดได้ · ' : ''}ระบบไม่ได้ส่งเคลมให้เอง ต้องตรวจความพร้อมและยืนยันอีกครั้งในหน้าส่งออก</p>
          </div>
        </section>
      )}
    </>}

    {!isRep && <details className="wp-panel wp-details"><summary>แนวทางตรวจ Sheet 0</summary><div>
      <p className="rs-note">เอกสารชี้แจง สปสช. แสดง Sheet 0 เป็นรายการจ่าย 0 พร้อมเหตุผล กองทุน HERB_GB อาจอยู่ระหว่างรอประมวลผล ส่วน W305 ต้องตรวจการอนุมัติ และ D011 ต้องตรวจการเปิดแก้ไขใน eClaim/OSR คำแนะนำนี้ไม่ใช่การรับรองสิทธิส่งใหม่หรือกำหนดเวลาทักท้วงปัจจุบัน</p>
      <p className="rs-note"><a href="https://www.kpnhospital.com/wp-content/uploads/2025/09/ระบบโปรแกรม_e-Claim_ยาสมุนไพร_HERBFS_25680523.pdf" target="_blank" rel="noreferrer">เอกสารชี้แจง eClaim ยาสมุนไพร (เผยแพร่ผ่านโรงพยาบาล)</a></p>
      <p className="rs-note"><a href="https://fliphtml5.com/cxuqh/kzfq/9_Provider_Center_Claim_30_ตค_68/" target="_blank" rel="noreferrer">เอกสารชี้แจง Provider Center Claim (สำเนาเผยแพร่)</a></p>
    </div></details>}

    {detail && (
      <RsDialog
        title={`หลักฐาน ${detail.an ? `AN ${detail.an}` : detail.vn ? `VN ${detail.vn}` : detail.id}`}
        subtitle={`${detail.source_filename} · ${detail.sheet_name} · Batch ${detail.batch_id}${detail.row_no != null ? ` · แถวข้อมูลนำเข้า ${detail.row_no}` : ''}`}
        size="wide"
        onClose={() => setDetail(null)}
        actions={isRep && detail.matched && Boolean(detail.vn) && (
          <button type="button" className="wp-button" disabled={fixingVn === detail.vn} onClick={() => void handleSingleAutoFix(detail)} title="ผูกรหัส Claim/Authen Code ลบรหัสหัตถการตัวเลขที่ค้างในตารางโรค หรือสร้าง dtmain ใน HOSxP">
            {fixingVn === detail.vn ? 'กำลังแก้ไข...' : 'แก้ไขอัตโนมัติใน HOSxP'}
          </button>
        )}
      >
        {fixNotification && <Notice tone={fixNotification.type === 'success' ? 'success' : 'danger'} title={fixNotification.message} />}
        <p>{detail.reason} · {ZERO_ACTION_LABELS[detail.action]}</p>
        {isRep && <div><h3>เหตุผลจาก REP</h3>{reasons(detail)}<p className="rs-note">ข้อความจากไฟล์เป็นหลักฐานต้นฉบับ คำอธิบายรหัสเป็นแนวทางตรวจ ไม่ใช่ผลยืนยันจาก HIS</p></div>}
        <h3>แถวต้นฉบับจากไฟล์นำเข้า</h3>
        <dl className="rs-facts">{Object.entries(detail.raw_data).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')}</dd></div>)}</dl>
        <h3>ข้อมูล HIS ปัจจุบัน</h3>
        {sourceLoading && <p role="status">กำลังอ่าน...</p>}
        {sourceError && <Notice tone="danger" title={sourceError} />}
        {source && <>
          <p className="rs-note">{source.warning} {source.warnings.join(' / ')}</p>
          {!source.diagnoses.length && !source.items.length && <Notice tone="warning" title="ไม่มีข้อมูลที่อ่านได้ใน HIS" detail="ไม่ถือว่าผ่านการตรวจ" />}
          <SourceTable title="วินิจฉัย" rows={source.diagnoses} columns={[['code', 'ICD10'], ['name', 'ชื่อ'], ['type', 'ประเภท']]} />
          <SourceTable title="หัตถการ" rows={source.procedures} columns={[['code', 'รหัส'], ['name', 'ชื่อ'], ['type', 'แหล่งบันทึก']]} />
          <SourceTable title="ยา / ค่าใช้จ่าย" rows={source.items.map(r => ({ ...r, price: money(Number(r.price || 0)) }))} columns={[['icode', 'รหัส'], ['item_name', 'รายการ'], ['qty', 'จำนวน', true], ['price', 'ยอด', true], ['nhso_adp_code', 'ADP']]} />
        </>}
      </RsDialog>
    )}
  </section>;
}
