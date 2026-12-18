import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  loadRepErrorCatalog,
  type RepErrorCatalog,
} from '../services/repErrorCatalogService';
import {
  groupEclaimRows,
  parseEclaimFileTextOrWorkbook,
  type EclaimCCodeRow,
  type EclaimGroupBy,
} from '../utils/eclaimCCodeParser';
import './EclaimCCodeUuc2Page.css';

interface HosxpVisitResolution {
  vn: string | null;
  an: string | null;
  foundInHosxp: boolean;
  pttype: string | null;
  pttypeName: string | null;
}

interface RowSendState {
  status: 'SENT' | 'FAILED';
  message: string;
  batchUid?: string;
}

interface BatchRunLog {
  id: string;
  patientType: 'OPD' | 'IPD';
  count: number;
  success: boolean;
  batchUid?: string;
  message: string;
  timestamp: string;
}

interface PreflightSummary {
  valid: boolean;
  patientType: 'OPD' | 'IPD';
  visitCount: number;
  errorCount: number;
  warningCount: number;
  sampleMessages: string[];
}

const GROUP_BY_OPTIONS: Array<{ value: EclaimGroupBy; label: string }> = [
  { value: 'error_group', label: 'รหัสติด C / Deny' },
  { value: 'rep', label: 'เลขที่ REP' },
  { value: 'patient_type', label: 'OPD / IPD' },
  { value: 'recorder', label: 'ผู้บันทึกชดเชย' },
  { value: 'inscl', label: 'สิทธิประโยชน์' },
];

const formatMoney = (val: number) =>
  Number(val || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const extractPrimaryCodesForCatalog = (row: EclaimCCodeRow): string[] => {
  const fromVerify = row.verifyDetail
    .split(/[,;/\s]+/)
    .map((s) => s.trim())
    .filter((s) => s && s.toUpperCase() !== 'DENY');
  return Array.from(new Set([...fromVerify, ...row.denyCodes]));
};

export const EclaimCCodeUuc2Page: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const [rows, setRows] = useState<EclaimCCodeRow[]>([]);
  const [errorCatalog, setErrorCatalog] = useState<RepErrorCatalog>({});
  const [hosxpMap, setHosxpMap] = useState<Record<string, HosxpVisitResolution>>({});
  const [resolvingHosxp, setResolvingHosxp] = useState(false);

  // Grouping & Filters
  const [groupBy, setGroupBy] = useState<EclaimGroupBy>('error_group');
  const [activeGroupKey, setActiveGroupKey] = useState<string>('ALL');
  const [patientTypeFilter, setPatientTypeFilter] = useState<'ALL' | 'OPD' | 'IPD'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'READY' | 'SENT' | 'FAILED' | 'NOT_FOUND'>('ALL');
  const [searchKeyword, setSearchKeyword] = useState('');

  // Selection & API states
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [sendStates, setSendStates] = useState<Record<string, RowSendState>>({});
  const [batchLogs, setBatchLogs] = useState<BatchRunLog[]>([]);
  const [preflightResults, setPreflightResults] = useState<PreflightSummary[] | null>(null);

  const [checkingPreflight, setCheckingPreflight] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadRepErrorCatalog()
      .then(setErrorCatalog)
      .catch(() => {
        // catalog optional
      });
  }, []);

  const resolveAgainstHosxp = async (parsedRows: EclaimCCodeRow[]) => {
    if (parsedRows.length === 0) {
      setHosxpMap({});
      return;
    }
    setResolvingHosxp(true);
    try {
      const nextMap: Record<string, HosxpVisitResolution> = {};
      for (let i = 0; i < parsedRows.length; i += 1000) {
        const chunk = parsedRows.slice(i, i + 1000);
        const resp = await fetch('/api/fdh/resolve-eclaim-visits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: chunk.map((r) => ({
              rowKey: r.rowKey,
              patientType: r.patientType,
              seq: r.seq,
              an: r.an,
              hn: r.hn,
              vstdate: r.vstdate,
            })),
          }),
        });
        const json = await resp.json();
        if (!resp.ok || !json.success) {
          throw new Error(json.error || 'ไม่สามารถตรวจสอบ VN/AN ใน HOSxP ได้');
        }
        Object.assign(nextMap, json.data || {});
      }
      setHosxpMap(nextMap);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบข้อมูลกับ HOSxP ได้',
      });
    } finally {
      setResolvingHosxp(false);
    }
  };

  const applyParsedRows = async (parsedRows: EclaimCCodeRow[], sourceLabel: string) => {
    if (parsedRows.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'ไม่พบตารางข้อมูลติด C ของ e-Claim ในไฟล์หรือข้อความที่นำเข้า กรุณาตรวจสอบหัวตาราง (EClaim No / HN / SEQ / รายละเอียดการตรวจสอบ)',
      });
      return;
    }
    setFileName(sourceLabel);
    setRows(parsedRows);
    setActiveGroupKey('ALL');
    setSelectedKeys({});
    setSendStates({});
    setBatchLogs([]);
    setPreflightResults(null);
    setFeedback({
      kind: 'info',
      text: `นำเข้า ${parsedRows.length.toLocaleString('th-TH')} รายการจาก "${sourceLabel}" กำลังตรวจสอบ VN/AN กับฐาน HOSxP...`,
    });
    await resolveAgainstHosxp(parsedRows);
    setFeedback({
      kind: 'success',
      text: `นำเข้าและตรวจจับคู่ HOSxP เสร็จสิ้น ${parsedRows.length.toLocaleString('th-TH')} รายการ — สามารถเลือกดูเป็นกลุ่มด้านล่างและเลือกเคสที่ต้องการส่งออกเป็น UUC2 ได้ทันที`,
    });
  };

  const handleImportFile = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const utf8Text = new TextDecoder('utf-8').decode(buffer);
      let parsed: EclaimCCodeRow[] = [];

      if (/<table[\s>]/i.test(utf8Text)) {
        parsed = parseEclaimFileTextOrWorkbook(utf8Text);
      } else {
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        if (firstSheet) {
          const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[firstSheet], {
            header: 1,
            raw: false,
            defval: '',
          });
          parsed = parseEclaimFileTextOrWorkbook(null, matrix);
        }
        if (parsed.length === 0) {
          parsed = parseEclaimFileTextOrWorkbook(utf8Text);
        }
      }

      await applyParsedRows(parsed, file.name);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'อ่านไฟล์ไม่สำเร็จ',
      });
    }
  };

  const handleImportPasted = async () => {
    const parsed = parseEclaimFileTextOrWorkbook(pasteText);
    await applyParsedRows(parsed, 'ข้อมูลที่วางโดยตรง');
    if (parsed.length > 0) setShowPasteBox(false);
  };

  const groups = useMemo(() => groupEclaimRows(rows, groupBy), [rows, groupBy]);

  const groupRowKeyLookup = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const g of groups) {
      map.set(g.key, new Set(g.rowKeys));
    }
    return map;
  }, [groups]);

  const describeGroup = (groupKey: string): string => {
    if (groupBy !== 'error_group') return '';
    const cleaned = groupKey.replace(/^DENY:/, '');
    const tokens = cleaned
      .split(/[,;/\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const descriptions = tokens
      .map((code) => {
        const entry = errorCatalog[code];
        return entry ? `${code}: ${entry.description}` : '';
      })
      .filter(Boolean);
    return descriptions.join(' | ');
  };

  const filteredRows = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    const activeSet = activeGroupKey !== 'ALL' ? groupRowKeyLookup.get(activeGroupKey) : null;

    return rows.filter((row) => {
      if (activeSet && !activeSet.has(row.rowKey)) return false;
      if (patientTypeFilter !== 'ALL' && row.patientType !== patientTypeFilter) return false;

      const res = hosxpMap[row.rowKey];
      const st = sendStates[row.rowKey];
      if (statusFilter === 'SENT' && st?.status !== 'SENT') return false;
      if (statusFilter === 'FAILED' && st?.status !== 'FAILED') return false;
      if (statusFilter === 'NOT_FOUND' && res?.foundInHosxp !== false) return false;
      if (statusFilter === 'READY' && (!res?.foundInHosxp || st?.status === 'SENT')) return false;

      if (kw) {
        const hay = [
          row.hn,
          row.cid,
          row.patientName,
          row.seq || '',
          row.an || '',
          row.eclaimNo,
          row.repNo,
          row.verifyDetail,
          row.denyWarning,
          row.recorderName,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [rows, activeGroupKey, groupRowKeyLookup, patientTypeFilter, statusFilter, searchKeyword, hosxpMap, sendStates]);

  const kpi = useMemo(() => {
    let totalAmount = 0;
    let opdCount = 0;
    let ipdCount = 0;
    let foundCount = 0;
    let notFoundCount = 0;
    let selectedCount = 0;
    let selectedAmount = 0;
    let sentCount = 0;

    for (const r of rows) {
      totalAmount += r.claimAmount;
      if (r.patientType === 'IPD') ipdCount += 1;
      else opdCount += 1;

      const res = hosxpMap[r.rowKey];
      if (res?.foundInHosxp) foundCount += 1;
      else if (res && !res.foundInHosxp) notFoundCount += 1;

      if (selectedKeys[r.rowKey] && res?.foundInHosxp && res.vn) {
        selectedCount += 1;
        selectedAmount += r.claimAmount;
      }
      if (sendStates[r.rowKey]?.status === 'SENT') {
        sentCount += 1;
      }
    }

    return {
      totalCount: rows.length,
      totalAmount,
      opdCount,
      ipdCount,
      foundCount,
      notFoundCount,
      selectedCount,
      selectedAmount,
      sentCount,
    };
  }, [rows, hosxpMap, selectedKeys, sendStates]);

  const selectedResolvableRows = useMemo(
    () =>
      rows.filter((r) => {
        if (!selectedKeys[r.rowKey]) return false;
        const res = hosxpMap[r.rowKey];
        return Boolean(res?.foundInHosxp && res.vn);
      }),
    [rows, selectedKeys, hosxpMap]
  );

  const selectedByType = useMemo(() => {
    const opdMap = new Map<string, string[]>();
    const ipdMap = new Map<string, string[]>();
    for (const r of selectedResolvableRows) {
      const vn = hosxpMap[r.rowKey]?.vn;
      if (!vn) continue;
      const bucket = r.patientType === 'IPD' ? ipdMap : opdMap;
      const list = bucket.get(vn) || [];
      list.push(r.rowKey);
      bucket.set(vn, list);
    }
    return {
      opdVns: Array.from(opdMap.keys()),
      ipdVns: Array.from(ipdMap.keys()),
      opdMap,
      ipdMap,
    };
  }, [selectedResolvableRows, hosxpMap]);

  const toggleGroupSelection = (rowKeys: string[], shouldSelect: boolean) => {
    setSelectedKeys((prev) => {
      const next = { ...prev };
      for (const key of rowKeys) {
        const res = hosxpMap[key];
        if (!res?.foundInHosxp || !res.vn) continue;
        if (shouldSelect) next[key] = true;
        else delete next[key];
      }
      return next;
    });
  };

  const handleSelectVisible = (shouldSelect: boolean) => {
    toggleGroupSelection(
      filteredRows.map((r) => r.rowKey),
      shouldSelect
    );
  };

  const handlePreflightCheck = async () => {
    if (selectedResolvableRows.length === 0) return;
    setCheckingPreflight(true);
    setPreflightResults(null);
    setFeedback(null);

    try {
      const summaries: PreflightSummary[] = [];
      const runForType = async (vns: string[], patientType: 'OPD' | 'IPD') => {
        if (vns.length === 0) return;
        const uucByVn = Object.fromEntries(vns.map((vn) => [vn, '2']));
        const resp = await fetch('/api/fdh/preflight', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vns,
            patientType,
            profile: 'standard',
            uucByVn,
          }),
        });
        const json = await resp.json();
        const errors = Array.isArray(json.validation?.errors) ? json.validation.errors : [];
        const warnings = Array.isArray(json.validation?.warnings) ? json.validation.warnings : [];
        summaries.push({
          valid: Boolean(json.success && json.validation?.valid),
          patientType,
          visitCount: vns.length,
          errorCount: errors.length,
          warningCount: warnings.length,
          sampleMessages: [...errors, ...warnings]
            .slice(0, 6)
            .map((issue: { file?: string; key?: string; message?: string }) =>
              `${issue.file ? `[${issue.file}] ` : ''}${issue.key ? `(${issue.key}) ` : ''}${issue.message || ''}`
            ),
        });
      };

      await runForType(selectedByType.opdVns, 'OPD');
      await runForType(selectedByType.ipdVns, 'IPD');
      setPreflightResults(summaries);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ตรวจ Preflight ไม่สำเร็จ',
      });
    } finally {
      setCheckingPreflight(false);
    }
  };

  const executeSubmitUuc2 = async () => {
    setConfirmModalOpen(false);
    if (selectedResolvableRows.length === 0) return;

    setSubmitting(true);
    setFeedback(null);
    let totalSentVns = 0;
    let totalFailedVns = 0;
    const newLogs: BatchRunLog[] = [];

    const sendByType = async (
      vns: string[],
      vnToRowKeys: Map<string, string[]>,
      patientType: 'OPD' | 'IPD'
    ) => {
      for (let i = 0; i < vns.length; i += 50) {
        const chunk = vns.slice(i, i + 50);
        const uucByVn = Object.fromEntries(chunk.map((vn) => [vn, '2']));
        try {
          const resp = await fetch('/api/fdh/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              vns: chunk,
              patientType,
              profile: 'standard',
              uucByVn,
              confirm: true,
            }),
          });
          const json = await resp.json().catch(() => ({}));
          if (!resp.ok || !json.success) {
            const detail =
              Array.isArray(json.validation?.errors) && json.validation.errors.length > 0
                ? `: ${String(json.validation.errors[0]?.message || '')}`
                : '';
            const errMsg = (json.error || `ส่ง ${patientType} เป็น UUC2 ไม่สำเร็จ`) + detail;
            totalFailedVns += chunk.length;
            setSendStates((prev) => {
              const next = { ...prev };
              for (const vn of chunk) {
                for (const key of vnToRowKeys.get(vn) || []) {
                  next[key] = { status: 'FAILED', message: errMsg };
                }
              }
              return next;
            });
            newLogs.push({
              id: `${Date.now()}-${patientType}-${i}`,
              patientType,
              count: chunk.length,
              success: false,
              batchUid: json.batchUid,
              message: errMsg,
              timestamp: new Date().toLocaleTimeString('th-TH'),
            });
            continue;
          }

          totalSentVns += chunk.length;
          const batchUid = json.batchUid ? String(json.batchUid) : undefined;
          setSendStates((prev) => {
            const next = { ...prev };
            for (const vn of chunk) {
              for (const key of vnToRowKeys.get(vn) || []) {
                next[key] = {
                  status: 'SENT',
                  message: batchUid ? `ส่ง UUC2 สำเร็จ (${batchUid.slice(0, 8)})` : 'ส่ง UUC2 สำเร็จ',
                  batchUid,
                };
              }
            }
            return next;
          });
          setSelectedKeys((prev) => {
            const next = { ...prev };
            for (const vn of chunk) {
              for (const key of vnToRowKeys.get(vn) || []) {
                delete next[key];
              }
            }
            return next;
          });
          newLogs.push({
            id: `${Date.now()}-${patientType}-${i}`,
            patientType,
            count: chunk.length,
            success: true,
            batchUid,
            message: String(json.message || 'FDH รับคำขอ UUC2 แล้ว'),
            timestamp: new Date().toLocaleTimeString('th-TH'),
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ';
          totalFailedVns += chunk.length;
          setSendStates((prev) => {
            const next = { ...prev };
            for (const vn of chunk) {
              for (const key of vnToRowKeys.get(vn) || []) {
                next[key] = { status: 'FAILED', message: errMsg };
              }
            }
            return next;
          });
        }
      }
    };

    try {
      await sendByType(selectedByType.opdVns, selectedByType.opdMap, 'OPD');
      await sendByType(selectedByType.ipdVns, selectedByType.ipdMap, 'IPD');
      setBatchLogs((prev) => [...newLogs, ...prev]);

      if (totalFailedVns === 0) {
        setFeedback({
          kind: 'success',
          text: `ส่งรายการเป็น UUC2 (ไม่ประสงค์เบิก) ผ่าน API สำเร็จทั้งหมด ${totalSentVns.toLocaleString('th-TH')} Visit`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: `ส่ง UUC2 สำเร็จ ${totalSentVns} Visit และไม่สำเร็จ ${totalFailedVns} Visit (รายการที่ไม่สำเร็จยังคงถูกเลือกไว้ให้ตรวจสอบและส่งซ้ำได้)`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportZipUuc2 = async () => {
    if (selectedResolvableRows.length === 0) return;
    setExportingZip(true);
    setFeedback(null);
    try {
      const downloadType = async (vns: string[], patientType: 'OPD' | 'IPD') => {
        if (vns.length === 0) return;
        const uucByVn = Object.fromEntries(vns.map((vn) => [vn, '2']));
        const resp = await fetch('/api/fdh/export-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vns,
            patientType,
            profile: 'standard',
            uucByVn,
          }),
        });
        if (!resp.ok) {
          const json = await resp.json().catch(() => ({}));
          throw new Error(json.error || `ส่งออก ZIP ${patientType} ไม่สำเร็จ`);
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `FDH_UUC2_${patientType}_${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      };

      await downloadType(selectedByType.opdVns, 'OPD');
      await downloadType(selectedByType.ipdVns, 'IPD');
      setFeedback({
        kind: 'success',
        text: `ส่งออก ZIP 16 แฟ้ม (UUC=2) เรียบร้อยแล้ว (OPD ${selectedByType.opdVns.length}, IPD ${selectedByType.ipdVns.length})`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ส่งออก ZIP ไม่สำเร็จ',
      });
    } finally {
      setExportingZip(false);
    }
  };

  const handleExportSummaryExcel = () => {
    if (rows.length === 0) return;
    const sheetRows = rows.map((r, idx) => {
      const res = hosxpMap[r.rowKey];
      const st = sendStates[r.rowKey];
      return {
        ลำดับ: idx + 1,
        'EClaim No': r.eclaimNo,
        ประเภท: r.patientType,
        สิทธิประโยชน์: r.inscl,
        HN: r.hn,
        ชื่อผู้ป่วย: r.patientName,
        CID: r.cid,
        'SEQ (e-Claim)': r.seq || '',
        'AN (e-Claim)': r.an || '',
        'VN ใน HOSxP': res?.vn || '',
        'สถานะพบใน HOSxP': res?.foundInHosxp ? 'พบ' : 'ไม่พบ',
        วันที่รับบริการ: r.vstdate,
        REP: r.repNo,
        รายละเอียดตรวจสอบ: r.verifyDetail,
        'Deny/Warning': r.denyWarning,
        กลุ่มรหัส: r.primaryGroupLabel,
        ยอดเรียกเก็บ: r.claimAmount,
        'สถานะส่ง UUC2': st?.status === 'SENT' ? 'ส่งแล้ว' : st?.status === 'FAILED' ? 'ส่งไม่ผ่าน' : 'ยังไม่ส่ง',
        ผลการส่ง: st?.message || '',
      };
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, 'รายการติดC_UUC2');
    XLSX.writeFile(wb, `eclaim_ccode_uuc2_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="eclaim-uuc2-page">
      <div className="eclaim-uuc2-hero">
        <div>
          <h1>🚫 นำเข้ารายการติด C จาก e-Claim เพื่อส่งออก UUC2 (ไม่ประสงค์เบิก)</h1>
          <p>
            นำเข้าไฟล์ส่งออกรายการติด C จาก e-Claim (`.xls` HTML / `.xlsx` / `.csv`) จัดกลุ่มตามรหัสติด C, REP หรือ OPD/IPD
            ตรวจสอบ VN/AN ใน HOSxP แล้วเลือกส่งผ่าน API เป็น <strong>UUC = 2</strong> เฉพาะเคสที่ต้องการ
          </p>
        </div>
        <div className="eclaim-uuc2-badge">
          <span>⚙️</span>
          <span>Override ส่งออก 16 แฟ้ม: UUC = 2 (ไม่ประสงค์เบิก)</span>
        </div>
      </div>

      {/* Import Card */}
      <div className="eclaim-uuc2-card">
        <div
          className={`eclaim-uuc2-dropzone ${dragging ? 'is-dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleImportFile(file);
          }}
        >
          <div>
            <strong>📂 นำเข้าไฟล์รายการติด C จาก e-Claim</strong>
            <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: 2 }}>
              รองรับไฟล์ `.xls` (HTML Table จาก e-Claim), `.xlsx`, `.html`, `.csv`
              {fileName ? ` • ไฟล์ล่าสุด: ${fileName}` : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xls,.xlsx,.html,.htm,.csv"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="eclaim-uuc2-btn is-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={resolvingHosxp || submitting}
            >
              📁 เลือกไฟล์จากเครื่อง
            </button>
            <button
              type="button"
              className="eclaim-uuc2-btn"
              onClick={() => setShowPasteBox((v) => !v)}
            >
              📋 {showPasteBox ? 'ซ่อนช่องวางโค้ด' : 'วาง HTML / ตารางโดยตรง'}
            </button>
          </div>
        </div>

        {showPasteBox && (
          <div className="eclaim-uuc2-paste-box">
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="วางโค้ด HTML <table>...</table> ที่ได้จาก e-Claim ที่นี่..."
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className="eclaim-uuc2-btn is-primary"
                onClick={() => void handleImportPasted()}
                disabled={!pasteText.trim() || resolvingHosxp}
              >
                🔍 แปลงข้อมูลและจับคู่ HOSxP
              </button>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div className={`eclaim-uuc2-alert is-${feedback.kind}`}>
          {feedback.kind === 'success' ? '✅ ' : feedback.kind === 'error' ? '❌ ' : 'ℹ️ '}
          {feedback.text}
        </div>
      )}

      {preflightResults && (
        <div className="eclaim-uuc2-card" style={{ borderColor: '#bae6fd', background: '#f0f9ff' }}>
          <strong style={{ display: 'block', marginBottom: 6 }}>
            🧪 ผลตรวจ Preflight 16 แฟ้ม (UUC = 2)
          </strong>
          {preflightResults.map((pf) => (
            <div key={pf.patientType} style={{ fontSize: '0.82rem', marginBottom: 4 }}>
              <strong>{pf.patientType}</strong> ({pf.visitCount} Visit):{' '}
              {pf.valid ? (
                <span style={{ color: '#15803d', fontWeight: 700 }}>ผ่านพร้อมส่ง</span>
              ) : (
                <span style={{ color: '#b91c1c', fontWeight: 700 }}>พบ Error {pf.errorCount} รายการ</span>
              )}{' '}
              {pf.warningCount > 0 && <span>• Warning {pf.warningCount} รายการ</span>}
              {pf.sampleMessages.length > 0 && (
                <ul style={{ margin: '4px 0 6px 18px', color: '#334155' }}>
                  {pf.sampleMessages.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <>
          {/* KPI Summary */}
          <div className="eclaim-uuc2-kpi-grid">
            <div className="eclaim-uuc2-kpi">
              <span>รายการนำเข้าทั้งหมด</span>
              <strong>{kpi.totalCount.toLocaleString('th-TH')} ราย</strong>
              <small>OPD {kpi.opdCount} • IPD {kpi.ipdCount}</small>
            </div>
            <div className="eclaim-uuc2-kpi">
              <span>ยอดเรียกเก็บตามไฟล์</span>
              <strong>{formatMoney(kpi.totalAmount)} ฿</strong>
              <small>จำนวน {groups.length} กลุ่ม</small>
            </div>
            <div className="eclaim-uuc2-kpi is-teal">
              <span>จับคู่ VN/AN ใน HOSxP</span>
              <strong>
                {resolvingHosxp ? '...' : `${kpi.foundCount.toLocaleString('th-TH')} ราย`}
              </strong>
              <small>
                {kpi.notFoundCount > 0 ? `ไม่พบ ${kpi.notFoundCount} ราย` : 'พร้อมส่งทุกรายที่พบ'}
              </small>
            </div>
            <div className="eclaim-uuc2-kpi is-amber">
              <span>เลือกส่งเป็น UUC2</span>
              <strong>{kpi.selectedCount.toLocaleString('th-TH')} ราย</strong>
              <small>ยอดรวม {formatMoney(kpi.selectedAmount)} ฿</small>
            </div>
            <div className="eclaim-uuc2-kpi is-green">
              <span>ส่ง API UUC2 สำเร็จแล้ว</span>
              <strong>{kpi.sentCount.toLocaleString('th-TH')} ราย</strong>
              <small>{batchLogs.length > 0 ? `ล่าสุด ${batchLogs[0].timestamp}` : 'ยังไม่ได้ส่งรอบนี้'}</small>
            </div>
          </div>

          {/* Group Selector Card */}
          <div className="eclaim-uuc2-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
                marginBottom: '0.75rem',
              }}
            >
              <strong>📊 เลือกดูและจัดการแบบกลุ่ม</strong>
              <div className="eclaim-uuc2-group-tabs">
                {GROUP_BY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`eclaim-uuc2-group-tab ${groupBy === opt.value ? 'is-active' : ''}`}
                    onClick={() => {
                      setGroupBy(opt.value);
                      setActiveGroupKey('ALL');
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="eclaim-uuc2-groups-grid">
              <div
                className={`eclaim-uuc2-group-card ${activeGroupKey === 'ALL' ? 'is-selected' : ''}`}
                onClick={() => setActiveGroupKey('ALL')}
              >
                <div className="eclaim-uuc2-group-card-head">
                  <span className="eclaim-uuc2-group-title">🌐 แสดงทั้งหมดทุกกลุ่ม</span>
                  <span className="eclaim-uuc2-group-count">{rows.length} ราย</span>
                </div>
                <div className="eclaim-uuc2-group-desc">
                  OPD {kpi.opdCount} • IPD {kpi.ipdCount} • รวม {formatMoney(kpi.totalAmount)} ฿
                </div>
              </div>

              {groups.map((grp) => {
                const selectedInGroup = grp.rowKeys.filter((k) => selectedKeys[k]).length;
                const desc = describeGroup(grp.key);
                return (
                  <div
                    key={grp.key}
                    className={`eclaim-uuc2-group-card ${activeGroupKey === grp.key ? 'is-selected' : ''}`}
                    onClick={() => setActiveGroupKey(grp.key)}
                  >
                    <div className="eclaim-uuc2-group-card-head">
                      <span className="eclaim-uuc2-group-title">{grp.label}</span>
                      <span className="eclaim-uuc2-group-count">{grp.count} ราย</span>
                    </div>
                    {desc && <div className="eclaim-uuc2-group-desc">{desc}</div>}
                    <div className="eclaim-uuc2-group-foot">
                      <span>
                        OPD {grp.opdCount} • IPD {grp.ipdCount} • {formatMoney(grp.totalAmount)} ฿
                      </span>
                      <div
                        style={{ display: 'flex', gap: 4 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {selectedInGroup < grp.count ? (
                          <button
                            type="button"
                            className="eclaim-uuc2-mini-btn"
                            onClick={() => toggleGroupSelection(grp.rowKeys, true)}
                          >
                            ☑️ เลือกทั้งกลุ่ม
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="eclaim-uuc2-mini-btn"
                            onClick={() => toggleGroupSelection(grp.rowKeys, false)}
                          >
                            ☐ ยกเลิกกลุ่ม
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Table & Action Toolbar */}
          <div className="eclaim-uuc2-card">
            <div className="eclaim-uuc2-toolbar">
              <div className="eclaim-uuc2-filters">
                <label>
                  <span>ค้นหา (HN / ชื่อ / SEQ / AN / REP / รหัส C)</span>
                  <input
                    type="text"
                    value={searchKeyword}
                    onChange={(e) => setSearchKeyword(e.target.value)}
                    placeholder="พิมพ์คำค้นหา..."
                    style={{ minWidth: 230 }}
                  />
                </label>
                <label>
                  <span>ประเภทผู้ป่วย</span>
                  <select
                    value={patientTypeFilter}
                    onChange={(e) => setPatientTypeFilter(e.target.value as 'ALL' | 'OPD' | 'IPD')}
                  >
                    <option value="ALL">ทั้งหมด</option>
                    <option value="OPD">เฉพาะ OPD</option>
                    <option value="IPD">เฉพาะ IPD</option>
                  </select>
                </label>
                <label>
                  <span>สถานะรายการ</span>
                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as 'ALL' | 'READY' | 'SENT' | 'FAILED' | 'NOT_FOUND')
                    }
                  >
                    <option value="ALL">ทั้งหมด</option>
                    <option value="READY">พร้อมส่ง (พบใน HOSxP)</option>
                    <option value="SENT">ส่ง UUC2 แล้ว</option>
                    <option value="FAILED">ส่งไม่ผ่าน</option>
                    <option value="NOT_FOUND">ไม่พบ VN/AN ใน HOSxP</option>
                  </select>
                </label>
              </div>

              <div className="eclaim-uuc2-actions">
                <button
                  type="button"
                  className="eclaim-uuc2-btn"
                  onClick={() => handleSelectVisible(true)}
                  disabled={resolvingHosxp}
                >
                  ☑️ เลือกที่แสดง ({filteredRows.length})
                </button>
                <button
                  type="button"
                  className="eclaim-uuc2-btn"
                  onClick={() => handleSelectVisible(false)}
                >
                  ☐ ยกเลิกที่แสดง
                </button>
                <button
                  type="button"
                  className="eclaim-uuc2-btn"
                  onClick={handleExportSummaryExcel}
                >
                  📥 Excel สรุป
                </button>
                <button
                  type="button"
                  className="eclaim-uuc2-btn"
                  onClick={() => void handlePreflightCheck()}
                  disabled={selectedResolvableRows.length === 0 || checkingPreflight || submitting}
                >
                  {checkingPreflight ? '⏳ กำลังตรวจ...' : '✅ ตรวจ Preflight'}
                </button>
                <button
                  type="button"
                  className="eclaim-uuc2-btn"
                  onClick={() => void handleExportZipUuc2()}
                  disabled={selectedResolvableRows.length === 0 || exportingZip || submitting}
                >
                  {exportingZip ? '⏳...' : '📦 ZIP (UUC2)'}
                </button>
                <button
                  type="button"
                  className="eclaim-uuc2-btn is-danger"
                  onClick={() => setConfirmModalOpen(true)}
                  disabled={selectedResolvableRows.length === 0 || submitting}
                >
                  {submitting
                    ? '⏳ กำลังส่ง API...'
                    : `🚀 ส่ง API เป็น UUC2 (${selectedResolvableRows.length})`}
                </button>
              </div>
            </div>

            <div className="eclaim-uuc2-table-wrap">
              <table className="eclaim-uuc2-table">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>
                      <input
                        type="checkbox"
                        checked={
                          filteredRows.some((r) => hosxpMap[r.rowKey]?.foundInHosxp) &&
                          filteredRows
                            .filter((r) => hosxpMap[r.rowKey]?.foundInHosxp)
                            .every((r) => Boolean(selectedKeys[r.rowKey]))
                        }
                        onChange={(e) => handleSelectVisible(e.target.checked)}
                      />
                    </th>
                    <th>#</th>
                    <th>ประเภท</th>
                    <th>กลุ่มติด C / คำอธิบาย</th>
                    <th>HN / CID</th>
                    <th>ชื่อผู้ป่วย</th>
                    <th>SEQ / AN &amp; HOSxP</th>
                    <th>วันที่บริการ / REP</th>
                    <th style={{ textAlign: 'right' }}>ยอดเรียกเก็บ</th>
                    <th>สถานะส่ง UUC2</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', padding: '1.5rem', color: '#64748b' }}>
                        ไม่พบรายการตามตัวกรองที่เลือก
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const res = hosxpMap[row.rowKey];
                      const canSelect = Boolean(res?.foundInHosxp && res.vn);
                      const checked = Boolean(selectedKeys[row.rowKey]) && canSelect;
                      const st = sendStates[row.rowKey];
                      const isDeny = row.verifyDetail.toUpperCase() === 'DENY';
                      const codeDescriptions = extractPrimaryCodesForCatalog(row)
                        .map((code) => errorCatalog[code]?.description)
                        .filter(Boolean)
                        .slice(0, 2);

                      return (
                        <tr key={row.rowKey} className={checked ? 'is-checked' : ''}>
                          <td>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canSelect || submitting}
                              onChange={(e) =>
                                setSelectedKeys((prev) => {
                                  const next = { ...prev };
                                  if (e.target.checked) next[row.rowKey] = true;
                                  else delete next[row.rowKey];
                                  return next;
                                })
                              }
                            />
                          </td>
                          <td>{row.rowNo}</td>
                          <td>
                            <span
                              className={`eclaim-uuc2-pill ${row.patientType === 'IPD' ? 'is-ipd' : 'is-opd'}`}
                            >
                              {row.patientType}
                            </span>
                            <div style={{ fontSize: '0.71rem', color: '#64748b', marginTop: 2 }}>
                              {row.inscl}
                            </div>
                          </td>
                          <td style={{ maxWidth: 260 }}>
                            <span className={`eclaim-uuc2-pill ${isDeny ? 'is-deny' : 'is-warn'}`}>
                              {row.primaryGroupLabel}
                            </span>
                            {codeDescriptions.length > 0 && (
                              <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: 3 }}>
                                {codeDescriptions.join(' / ')}
                              </div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <strong>{row.hn}</strong>
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{row.cid || '-'}</div>
                          </td>
                          <td>
                            <strong>{row.patientName}</strong>
                            <div style={{ fontSize: '0.71rem', color: '#64748b' }}>
                              EClaim: {row.eclaimNo}
                            </div>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div>
                              {row.patientType === 'IPD'
                                ? `AN: ${row.an || '-'}`
                                : `SEQ: ${row.seq || '-'}`}
                            </div>
                            {resolvingHosxp ? (
                              <span className="eclaim-uuc2-pill is-muted">กำลังตรวจ...</span>
                            ) : res?.foundInHosxp ? (
                              <span className="eclaim-uuc2-pill is-ok">
                                ✓ HOSxP VN {res.vn}
                              </span>
                            ) : (
                              <span className="eclaim-uuc2-pill is-deny">
                                ไม่พบใน HOSxP
                              </span>
                            )}
                            {res?.pttype && (
                              <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 2 }}>
                                สิทธิ {res.pttype}: {res.pttypeName || ''}
                              </div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div>{row.vstdate || '-'}</div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                              REP: {row.repNo || '-'}
                            </div>
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <strong>{formatMoney(row.claimAmount)}</strong>
                          </td>
                          <td style={{ minWidth: 130 }}>
                            {st?.status === 'SENT' ? (
                              <span className="eclaim-uuc2-pill is-ok" title={st.message}>
                                ✅ ส่ง UUC2 แล้ว
                              </span>
                            ) : st?.status === 'FAILED' ? (
                              <div>
                                <span className="eclaim-uuc2-pill is-deny">❌ ส่งไม่ผ่าน</span>
                                <div style={{ fontSize: '0.7rem', color: '#b91c1c', marginTop: 2 }}>
                                  {st.message}
                                </div>
                              </div>
                            ) : canSelect ? (
                              <span className="eclaim-uuc2-pill is-muted">รอส่ง UUC2</span>
                            ) : (
                              <span className="eclaim-uuc2-pill is-muted">ส่งไม่ได้</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {confirmModalOpen && (
        <div className="eclaim-uuc2-modal-overlay" onClick={() => setConfirmModalOpen(false)}>
          <div className="eclaim-uuc2-modal" onClick={(e) => e.stopPropagation()}>
            <h3>🚫 ยืนยันการส่งออก 16 แฟ้มเข้า FDH API เป็น UUC2</h3>
            <p style={{ fontSize: '0.88rem', color: '#334155', lineHeight: 1.55 }}>
              ระบบจะสร้างแฟ้มข้อมูล 16 แฟ้มจาก HOSxP โดยกำหนดค่า{' '}
              <strong>UUC = 2 (ไม่ประสงค์เบิกเงินชดเชย)</strong> และส่งไปยัง FDH API ทันที:
            </p>
            <ul style={{ fontSize: '0.86rem', color: '#0f172a', margin: '0.6rem 0 1rem 1.25rem' }}>
              <li>
                ผู้ป่วยนอก (OPD): <strong>{selectedByType.opdVns.length} Visit</strong>
              </li>
              <li>
                ผู้ป่วยใน (IPD): <strong>{selectedByType.ipdVns.length} Visit</strong>
              </li>
              <li>
                ยอดเรียกเก็บตามไฟล์นำเข้าที่เลือก:{' '}
                <strong>{formatMoney(kpi.selectedAmount)} บาท</strong>
              </li>
            </ul>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="eclaim-uuc2-btn"
                onClick={() => setConfirmModalOpen(false)}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                className="eclaim-uuc2-btn is-danger"
                onClick={() => void executeSubmitUuc2()}
              >
                ยืนยันส่ง UUC2 ทันที
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
