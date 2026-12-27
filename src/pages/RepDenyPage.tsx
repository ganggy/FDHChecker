import React, { useEffect, useMemo, useState } from 'react';
import { postFdhSubmission } from '../services/fdhSubmission';
import { fetchAppSettings, fetchRcmdbData, saveAppSettings } from '../services/hosxpService';
import { loadRepErrorCatalog, type RepErrorCatalogEntry } from '../services/repErrorCatalogService';
import { confirmAutoFix } from '../utils/autoFixConfirm';
import { formatLocalDateStamp } from '../utils/dateUtils';

type RepCategory = 'all' | 'c' | 'deny' | 'other';

interface RepRow {
  id: number;
  rep_no?: string;
  seq_no?: number;
  tran_id?: string;
  hcode?: string;
  hn?: string;
  vn?: string;
  an?: string;
  pid?: string;
  patient_name?: string;
  patient_type?: string;
  department?: string;
  admdate?: string;
  dchdate?: string;
  senddate?: string;
  maininscl?: string;
  subinscl?: string;
  errorcode?: string;
  verifycode?: string;
  projectcode?: string;
  filename?: string;
  income?: number | null;
  compensated?: number | null;
  diff?: number | null;
  raw_data?: Record<string, unknown> | string;
  created_at?: string;
  latest_fdh_status?: string;
  latest_fdh_at?: string;
}

type TrackingStatus = 'unresolved' | 'resolved' | 'cancelled';

interface RepTrackingItem {
  visitKey: string;
  status: TrackingStatus;
  latest: RepRow;
  attempts: RepRow[];
  latestCodes: string[];
}

interface CodeSummary {
  code: string;
  count: number;
  category: Exclude<RepCategory, 'all'>;
  latestAt: string;
  sampleRows: RepRow[];
  description?: string;
  guide?: string;
}

interface RepDenyNotes {
  codeNotes?: Record<string, string>;
}

interface RepDenySettings {
  rep_deny_notes?: RepDenyNotes;
}

interface RepGuide {
  title: string;
  summary: string;
  conditions: string[];
  fixSteps: string[];
  fixData: string[];
  references: string[];
}

const OFFICIAL_REFERENCES = [
  {
    label: 'NHSO ตรวจรหัส C, D และ V',
    url: 'https://twww.nhso.go.th/th/moveorg-7',
  },
  {
    label: 'คู่มือ e-Claim NHSO',
    url: 'https://www.nhso.go.th/files/nhso_Manual-v2.pdf',
  },
  {
    label: 'Claim Book (Thai)',
    url: 'https://media.nhso.go.th/assets/portals/1/files/62-2_Claim_Book%28Thai%29.pdf',
  },
];

const DEFAULT_GUIDE: Record<Exclude<RepCategory, 'all'>, RepGuide> = {
  c: {
    title: 'เงื่อนไขการติด C',
    summary: 'ใช้เมื่อข้อมูลยังไม่ผ่านการตรวจสอบโครงสร้างหรือเงื่อนไขเบื้องต้นของรายการ REP',
    conditions: [
      'รหัสบริการไม่ครบหรือไม่ตรงกับโครงการ',
      'วันที่/สิทธิ/เลข Visit หรือเลข Admit ไม่สัมพันธ์กัน',
      'รหัสโรค หัตถการ แล็บ หรือรายการยาไม่ครบตามที่ระบบต้องการ',
    ],
    fixSteps: [
      'เปิดข้อมูลต้นทางใน HOSxP แล้วดูฟิลด์ที่ติด errorcode เดียวกัน',
      'แก้ข้อมูลใน visit / dx / op / drug / adp / lab ให้ครบตามเงื่อนไข',
      'ส่ง REP/STM/INV ใหม่หลังแก้ต้นทาง',
    ],
    fixData: [
      'HN / VN / AN / CID',
      'วันที่รับบริการ / วันที่จำหน่าย / วันที่ส่ง',
      'สิทธิหลัก / สิทธิย่อย / project code',
      'รหัสโรค / หัตถการ / แล็บ / ยา / รายการเบิก',
    ],
    references: ['อ้างอิงคู่มือ e-Claim ของ NHSO และแนวทางตรวจสอบข้อมูลก่อนส่ง'],
  },
  deny: {
    title: 'เงื่อนไขการติด Deny',
    summary: 'ใช้เมื่อข้อมูลถูกปฏิเสธหลังตรวจรับ หรือไม่ผ่านเกณฑ์จ่ายตามสิทธิ/โครงการ',
    conditions: [
      'เงื่อนไขสิทธิไม่ตรงกับรายการที่เบิก',
      'มีข้อมูลครบ แต่ไม่เข้าเกณฑ์ของโครงการนั้น',
      'ผลตรวจ/รายการเบิกไม่สอดคล้องกับวันที่หรือสิทธิ',
    ],
    fixSteps: [
      'ตรวจรหัสที่ระบบแจ้งและเทียบกับรายการในประวัติ REP',
      'แก้ข้อมูลสิทธิ/การลงรหัส/วันที่บริการ/รายการคิดเงินให้ตรง',
      'ตรวจทานก่อน export และส่งใหม่อีกครั้ง',
    ],
    fixData: [
      'หลักฐานสิทธิและสถานะปิดสิทธิ',
      'รหัสโครงการ / project code / verify code',
      'วันที่บริการและสถานะ visit',
      'ข้อมูลค่าชดเชยและรายการที่นำไปคำนวณ',
    ],
    references: ['อ้างอิงคู่มือ e-Claim และแนวปฏิบัติการแก้รายการถูกปฏิเสธ'],
  },
  other: {
    title: 'รหัสอื่น ๆ ที่พบ',
    summary: 'กรณีรหัสไม่ขึ้นต้น C หรือไม่ได้อยู่ในกลุ่มปฏิเสธตรง ๆ',
    conditions: [
      'อาจเป็นรหัสตรวจสอบเฉพาะรายการ',
      'อาจเป็นรหัสชุด validation หรือรหัสโครงการเฉพาะ',
      'ต้องเปิดข้อความจากระบบหรือคู่มือประกอบ',
    ],
    fixSteps: [
      'ดูข้อความในคอลัมน์ errorcode / verifycode ทั้งก้อน',
      'ตรวจฟิลด์ต้นทางที่เกี่ยวข้อง',
      'จดวิธีแก้เฉพาะหน่วยงานไว้ในช่องบันทึกด้านขวา',
    ],
    fixData: [
      'ข้อความ error ดิบจาก REP',
      'เลข Visit / Admit / File name',
      'ข้อมูลที่ระบบตรวจแล้วไม่ผ่าน',
    ],
    references: ['บันทึกคำอธิบายเฉพาะรหัสของหน่วยงานเพิ่มเติมได้'],
  },
};

const normalizeText = (value: unknown) => String(value ?? '').trim();
const normalizeIdentifier = (value: unknown) => {
  const text = normalizeText(value);
  return ['', '-', 'NULL', 'N/A', '0'].includes(text.toUpperCase()) ? '' : text;
};

const splitCodes = (value?: string) =>
  normalizeText(value)
    .split(/[,|;/\n]+/)
    .map((part) => part.trim().toUpperCase().replace(/\s+/g, ''))
    .filter((code) => Boolean(code) && !['-', 'NULL', 'N/A', '0'].includes(code));

const findCatalogEntry = (catalog: Record<string, RepErrorCatalogEntry>, code: string) => {
  const normalized = code.toUpperCase().replace(/\s+/g, '');
  return catalog[normalized] || (/^C\d+(?:-\d+)?$/.test(normalized) ? catalog[normalized.slice(1)] : undefined);
};

const getCategory = (code: string): Exclude<RepCategory, 'all'> => {
  if (code.startsWith('C')) return 'c';
  if (code.includes('DENY') || code.startsWith('D')) return 'deny';
  return 'other';
};

const getCategoryLabel = (category: Exclude<RepCategory, 'all'>) => {
  switch (category) {
    case 'c':
      return 'C';
    case 'deny':
      return 'Deny';
    default:
      return 'อื่น ๆ';
  }
};

const getBadgeClass = (category: RepCategory) => {
  if (category === 'c') return 'badge-warning';
  if (category === 'deny') return 'badge-danger';
  if (category === 'other') return 'badge-info';
  return 'badge-primary';
};

const getDisplayDate = (value?: string) => (value ? String(value).replace('T', ' ').slice(0, 19) : '-');

const isIpdRow = (row: RepRow): boolean => {
  const ptype = normalizeText(row.patient_type).toUpperCase();
  return Boolean(normalizeText(row.an) && !normalizeText(row.vn))
    || ptype === 'IP'
    || ptype === 'IPD'
    || ptype.includes('ผู้ป่วยใน')
    || Boolean(normalizeText(row.dchdate));
};

interface DetectFixOpportunity {
  fixType: string;
  title: string;
  detail: string;
  autoFixable: boolean;
}

interface DetectFixEntry {
  visitKey: string;
  resolvedVn: string;
  an: string;
  canAutoFix: boolean;
  opportunities: DetectFixOpportunity[];
}

const getGuideForCategory = (category: Exclude<RepCategory, 'all'>): RepGuide => DEFAULT_GUIDE[category];

type TrackingFilter = 'unresolved' | 'urgent_sla' | 'expired_sla' | 'resolved' | 'cancelled' | 'all';

const calculateAppealSla = (dateStr?: string) => {
  if (!dateStr) return null;
  const issueDate = new Date(dateStr);
  if (isNaN(issueDate.getTime())) return null;
  const now = new Date();
  const diffTime = issueDate.getTime() + 60 * 24 * 60 * 60 * 1000 - now.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
};

const renderAppealSlaBadge = (dateStr?: string) => {
  const days = calculateAppealSla(dateStr);
  if (days === null) return <span style={{ color: '#94a3b8' }}>-</span>;
  if (days < 0) {
    return (
      <span
        style={{
          background: '#f1f5f9',
          color: '#64748b',
          padding: '2px 8px',
          borderRadius: 6,
          fontSize: '0.78rem',
          fontWeight: 600,
          whiteSpace: 'nowrap',
        }}
        title={`ส่งมาเกิน 60 วันแล้ว (${Math.abs(days)} วันก่อน)`}
      >
        ❌ ขาดอายุความ
      </span>
    );
  }
  if (days <= 10) {
    return (
      <span
        style={{
          background: '#fee2e2',
          color: '#b91c1c',
          padding: '2px 8px',
          borderRadius: 6,
          fontSize: '0.78rem',
          fontWeight: 800,
          whiteSpace: 'nowrap',
          border: '1px solid #f87171',
        }}
        title="ด่วนมาก! ต้องยื่นอุทธรณ์ภายใน 10 วันนี้"
      >
        🔴 ด่วน! เหลือ {days} วัน
      </span>
    );
  }
  if (days <= 30) {
    return (
      <span
        style={{
          background: '#fef3c7',
          color: '#b45309',
          padding: '2px 8px',
          borderRadius: 6,
          fontSize: '0.78rem',
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
        title="เฝ้าระวัง: เหลือเวลาอุทธรณ์ไม่ถึง 1 เดือน"
      >
        🟡 เหลือ {days} วัน
      </span>
    );
  }
  return (
    <span
      style={{
        background: '#dcfce7',
        color: '#15803d',
        padding: '2px 8px',
        borderRadius: 6,
        fontSize: '0.78rem',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
      title="อยู่ในกรอบเวลาอุทธรณ์ 60 วัน"
    >
      🟢 เหลือ {days} วัน
    </span>
  );
};

export const RepDenyPage: React.FC = () => {
  const [rows, setRows] = useState<RepRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<RepCategory>('all');
  const [trackingStatus, setTrackingStatus] = useState<TrackingFilter>('unresolved');
  const [selectedCode, setSelectedCode] = useState<string>('all');
  const [notes, setNotes] = useState<RepDenyNotes>({});
  const [notesDraft, setNotesDraft] = useState('');
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [errorCatalog, setErrorCatalog] = useState<Record<string, RepErrorCatalogEntry>>({});
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [detectMap, setDetectMap] = useState<Record<string, DetectFixEntry>>({});
  const [detectingBatch, setDetectingBatch] = useState(false);
  const [fixingBatch, setFixingBatch] = useState(false);
  const [fixingKey, setFixingKey] = useState<string | null>(null);
  const [submittingFdh, setSubmittingFdh] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [repResponse, appSettingsResponse] = await Promise.all([
        fetchRcmdbData('REP', 100000),
        fetchAppSettings<RepDenySettings>(),
      ]);

      const repRows = Array.isArray(repResponse?.data) ? (repResponse.data as RepRow[]) : (Array.isArray(repResponse) ? repResponse as RepRow[] : []);
      setRows(repRows);
      const savedNotes = appSettingsResponse.data?.rep_deny_notes?.codeNotes || {};
      setNotes({ codeNotes: savedNotes });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูล C/Deny ไม่สำเร็จ');
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    loadRepErrorCatalog()
      .then(setErrorCatalog)
      .catch(() => setErrorCatalog({}));
  }, []);

  const trackingItems = useMemo<RepTrackingItem[]>(() => {
    const groups = new Map<string, RepRow[]>();
    rows.forEach((row) => {
      const visitKey = normalizeIdentifier(row.an)
        ? `AN:${normalizeIdentifier(row.an)}`
        : normalizeIdentifier(row.vn)
          ? `VN:${normalizeIdentifier(row.vn)}`
          : normalizeIdentifier(row.tran_id)
            ? `TRAN:${normalizeIdentifier(row.tran_id)}`
            : '';
      if (!visitKey) return;
      const current = groups.get(visitKey) || [];
      current.push(row);
      groups.set(visitKey, current);
    });

    return Array.from(groups.entries()).flatMap(([visitKey, attempts]) => {
      const sorted = [...attempts].sort((a, b) => {
        const aTime = normalizeText(a.senddate || a.created_at);
        const bTime = normalizeText(b.senddate || b.created_at);
        return aTime.localeCompare(bTime) || Number(a.id) - Number(b.id);
      });
      const everHadIssue = sorted.some((row) => splitCodes(row.errorcode).length > 0 || splitCodes(row.verifycode).length > 0);
      if (!everHadIssue) return [];
      const latest = sorted[sorted.length - 1];
      const latestCodes = [...splitCodes(latest.errorcode), ...splitCodes(latest.verifycode)];
      const isUnclaim = normalizeText(latest.latest_fdh_status).toLowerCase().includes('unclaim');
      const status: TrackingStatus = isUnclaim ? 'cancelled' : latestCodes.length > 0 ? 'unresolved' : 'resolved';
      return [{ visitKey, status, latest, attempts: sorted, latestCodes }];
    }).sort((a, b) => normalizeText(b.latest.senddate || b.latest.created_at).localeCompare(normalizeText(a.latest.senddate || a.latest.created_at)));
  }, [rows]);

  const codeSummaries = useMemo<CodeSummary[]>(() => {
    const map = new Map<string, CodeSummary>();

    rows.forEach((row) => {
      const codes = splitCodes(row.errorcode);
      if (codes.length === 0) return;

      codes.forEach((code) => {
        const catalogType = findCatalogEntry(errorCatalog, code)?.type.toLowerCase();
        const category = catalogType === 'corrective' ? 'c' : catalogType === 'deny' ? 'deny' : getCategory(code);
        const current = map.get(code);
        if (!current) {
          map.set(code, {
            code,
            count: 1,
            category,
            latestAt: row.created_at || row.senddate || '',
            sampleRows: [row],
            description: findCatalogEntry(errorCatalog, code)?.description,
            guide: findCatalogEntry(errorCatalog, code)?.guide,
          });
          return;
        }

        current.count += 1;
        current.sampleRows = current.sampleRows.length < 3 ? [...current.sampleRows, row] : current.sampleRows;
        if (normalizeText(row.created_at || row.senddate) > normalizeText(current.latestAt)) {
          current.latestAt = row.created_at || row.senddate || current.latestAt;
        }
      });
    });

    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  }, [errorCatalog, rows]);

  const issueRows = useMemo(() => trackingItems.filter((item) => item.status === 'unresolved').map((item) => item.latest), [trackingItems]);

  const filteredSummaries = useMemo(() => {
    return codeSummaries.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!searchTerm.trim()) return true;
      const haystack = [
        item.code,
        item.category,
        item.latestAt,
        ...(item.sampleRows.map((row) => [row.rep_no, row.vn, row.an, row.hn, row.patient_name, row.verifycode, row.projectcode].join(' ')))
      ].join(' ').toLowerCase();
      return haystack.includes(searchTerm.toLowerCase());
    });
  }, [categoryFilter, codeSummaries, searchTerm]);

  useEffect(() => {
    if (selectedCode !== 'all' && !filteredSummaries.some((item) => item.code === selectedCode)) {
      setSelectedCode(filteredSummaries[0]?.code || 'all');
    }
    if (selectedCode === 'all' && filteredSummaries.length > 0 && categoryFilter !== 'all') {
      setSelectedCode(filteredSummaries[0].code);
    }
  }, [categoryFilter, filteredSummaries, selectedCode]);

  useEffect(() => {
    if (selectedCode === 'all') {
      setNotesDraft(notes.codeNotes?.all || '');
      return;
    }
    setNotesDraft(notes.codeNotes?.[selectedCode] || '');
  }, [notes, selectedCode]);

  const selectedSummary = useMemo(() => {
    if (selectedCode === 'all') return null;
    return codeSummaries.find((item) => item.code === selectedCode) || null;
  }, [codeSummaries, selectedCode]);

  const selectedGuide = getGuideForCategory(selectedSummary?.category || (categoryFilter === 'deny' ? 'deny' : categoryFilter === 'c' ? 'c' : 'other'));
  const selectedCatalogEntry = selectedSummary ? findCatalogEntry(errorCatalog, selectedSummary.code) : undefined;

  const visibleRows = useMemo(() => {
    const statusRows = trackingItems.filter((item) => {
      if (trackingStatus === 'all') return true;
      if (trackingStatus === 'urgent_sla') {
        const sla = calculateAppealSla(item.latest.senddate || item.latest.created_at);
        return item.status === 'unresolved' && sla !== null && sla >= 0 && sla <= 15;
      }
      if (trackingStatus === 'expired_sla') {
        const sla = calculateAppealSla(item.latest.senddate || item.latest.created_at);
        return item.status === 'unresolved' && sla !== null && sla < 0;
      }
      return item.status === trackingStatus;
    });

    const baseRows = selectedCode === 'all'
      ? statusRows
      : statusRows.filter((item) => item.attempts.some((row) => (
        [...splitCodes(row.errorcode), ...splitCodes(row.verifycode)].includes(selectedCode)
      )));

    return baseRows.filter((item) => {
      const row = item.latest;
      if (!searchTerm.trim()) return true;
      const haystack = [
        row.rep_no,
        row.tran_id,
        row.vn,
        row.an,
        row.hn,
        row.pid,
        row.patient_name,
        row.patient_type,
        row.department,
        row.admdate,
        row.dchdate,
        row.maininscl,
        row.subinscl,
        row.errorcode,
        row.verifycode,
        row.projectcode,
        row.filename,
      ].map((value) => normalizeText(value)).join(' ').toLowerCase();
      return haystack.includes(searchTerm.toLowerCase());
    });
  }, [searchTerm, selectedCode, trackingItems, trackingStatus]);

  const stats = useMemo(() => ({
    imported: rows.length,
    issueRows: issueRows.length,
    codes: codeSummaries.length,
    cCodes: codeSummaries.filter((item) => item.category === 'c').length,
    denyCodes: codeSummaries.filter((item) => item.category === 'deny').length,
    unresolved: trackingItems.filter((item) => item.status === 'unresolved').length,
    resolved: trackingItems.filter((item) => item.status === 'resolved').length,
    cancelled: trackingItems.filter((item) => item.status === 'cancelled').length,
  }), [codeSummaries, issueRows.length, rows.length, trackingItems]);

  const handleSaveNotes = async () => {
    try {
      setSaving(true);
      setError(null);
      const nextNotes = {
        ...notes,
        codeNotes: {
          ...(notes.codeNotes || {}),
          ...(selectedCode === 'all' ? { all: notesDraft } : { [selectedCode]: notesDraft }),
        },
      };
      await saveAppSettings({
        rep_deny_notes: nextNotes,
      });
      setNotes(nextNotes);
      setLastSaved(formatLocalDateStamp());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกโน้ตไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const clearSelection = () => {
    setSelectedCode('all');
    setNotesDraft(notes.codeNotes?.all || '');
  };

  const selectableRows = useMemo(
    () => visibleRows.filter((item) => item.status === 'unresolved' && Boolean(normalizeText(item.latest.vn) || normalizeText(item.latest.an))),
    [visibleRows],
  );

  const visibleSelectedItems = useMemo(() => {
    const allowed = new Set(selectableRows.map((item) => item.visitKey));
    return selectedKeys.filter((key) => allowed.has(key));
  }, [selectableRows, selectedKeys]);

  const toggleSelectKey = (visitKey: string) => {
    setSelectedKeys((prev) => (prev.includes(visitKey) ? prev.filter((k) => k !== visitKey) : [...prev, visitKey]));
  };

  const toggleSelectFirst50 = () => {
    const first50 = selectableRows.slice(0, 50).map((item) => item.visitKey);
    if (first50.length === 0) return;
    const allSelected = first50.every((key) => visibleSelectedItems.includes(key));
    setSelectedKeys(allSelected ? [] : first50);
  };

  const resolveItemsByVisitKey = async (targetItems: RepTrackingItem[]) => {
    const needResolve = targetItems.filter((item) => !detectMap[item.visitKey]?.resolvedVn);
    let resolvedByBackend: Record<string, string> = {};
    if (needResolve.length > 0) {
      const resp = await fetch('/api/reconciliation/rep-deny/resolve-vns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: needResolve.map((item) => ({
            visitKey: item.visitKey,
            vn: normalizeText(item.latest.vn),
            an: normalizeText(item.latest.an),
          })),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json.success && json.data) {
        resolvedByBackend = json.data as Record<string, string>;
      }
    }
    return targetItems.map((item) => {
      const cached = detectMap[item.visitKey];
      const vn = cached?.resolvedVn || resolvedByBackend[item.visitKey] || normalizeText(item.latest.vn);
      const an = cached?.an || normalizeText(item.latest.an);
      return { item, vn, an, patientType: isIpdRow(item.latest) ? 'IPD' as const : 'OPD' as const };
    });
  };

  const detectAutoFixForItems = async (targetItems: RepTrackingItem[], selectFixable: boolean) => {
    if (targetItems.length === 0) return;
    setDetectingBatch(true);
    setActionFeedback(null);
    try {
      const capped = targetItems.slice(0, 100);
      const resp = await fetch('/api/reconciliation/rep-deny/detect-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: capped.map((item) => ({
            visitKey: item.visitKey,
            vn: normalizeText(item.latest.vn),
            an: normalizeText(item.latest.an),
            hn: normalizeText(item.latest.hn),
            errorcode: normalizeText(item.latest.errorcode),
            verifycode: normalizeText(item.latest.verifycode),
          })),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'ตรวจสอบรายการแก้ Auto ไม่สำเร็จ');
      }
      const nextEntries = (json.data || {}) as Record<string, DetectFixEntry>;
      setDetectMap((prev) => ({ ...prev, ...nextEntries }));
      const fixableKeys = Object.values(nextEntries).filter((entry) => entry.canAutoFix).map((entry) => entry.visitKey);
      if (selectFixable && fixableKeys.length > 0) {
        setSelectedKeys(fixableKeys);
      }
      setActionFeedback({
        kind: fixableKeys.length > 0 ? 'success' : 'info',
        text: `ตรวจสอบ ${capped.length} รายการแล้ว: พบเคสที่แก้ Auto ได้ ${fixableKeys.length} รายการ${selectFixable && fixableKeys.length > 0 ? ' (เลือกให้อัตโนมัติแล้ว)' : ''}`,
      });
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ตรวจสอบรายการแก้ Auto ไม่สำเร็จ',
      });
    } finally {
      setDetectingBatch(false);
    }
  };

  const handleBatchDetect = async () => {
    const selectedSet = new Set(visibleSelectedItems);
    const targets = selectedSet.size > 0
      ? selectableRows.filter((item) => selectedSet.has(item.visitKey))
      : selectableRows.slice(0, 50);
    await detectAutoFixForItems(targets, selectedSet.size === 0);
  };

  const handleSingleAutoFix = async (item: RepTrackingItem) => {
    setFixingKey(item.visitKey);
    setActionFeedback(null);
    try {
      const resolved = (await resolveItemsByVisitKey([item]))[0];
      const found = (detectMap[item.visitKey]?.opportunities || []).filter((o) => o.autoFixable).map((o) => o.fixType);
      if (!confirmAutoFix([{ vn: resolved.vn, an: resolved.an, auto_fix_actions: found }], '')) return;
      const resp = await fetch('/api/reconciliation/rep-sheet-zero/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vn: resolved.vn,
          an: resolved.an || undefined,
          fixType: 'ALL',
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'แก้ไขอัตโนมัติไม่สำเร็จ');
      }
      const result = json.data as { success?: boolean; message?: string; actionsApplied?: string[] };
      setActionFeedback({
        kind: result?.success ? 'success' : 'info',
        text: `${resolved.vn || resolved.an}: ${result?.message || 'ดำเนินการแล้ว'}`,
      });
      await detectAutoFixForItems([item], false);
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'แก้ไขอัตโนมัติไม่สำเร็จ',
      });
    } finally {
      setFixingKey(null);
    }
  };

  const handleBatchAutoFix = async () => {
    const selectedSet = new Set(visibleSelectedItems);
    const targets = selectableRows.filter((item) => selectedSet.has(item.visitKey));
    if (targets.length === 0) return;
    if (!window.confirm(`ยืนยันแก้ไขอัตโนมัติใน HOSxP สำหรับ ${targets.length} รายการที่เลือก?`)) return;

    setFixingBatch(true);
    setActionFeedback(null);
    try {
      const resolvedTargets = await resolveItemsByVisitKey(targets);
      const resp = await fetch('/api/reconciliation/rep-sheet-zero/batch-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: resolvedTargets.map((t) => ({ vn: t.vn, an: t.an || undefined })),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'แก้ไขแบบกลุ่มไม่สำเร็จ');
      }
      const result = json.data as { total?: number; fixedCount?: number };
      setActionFeedback({
        kind: (result?.fixedCount || 0) > 0 ? 'success' : 'info',
        text: `แก้ไขอัตโนมัติสำเร็จ ${result?.fixedCount || 0} จาก ${result?.total || targets.length} รายการ (สามารถกด "ส่งใหม่ FDH" หรือ "ส่งออก 16 แฟ้ม" ต่อได้ทันที)`,
      });
      await detectAutoFixForItems(targets, false);
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'แก้ไขแบบกลุ่มไม่สำเร็จ',
      });
    } finally {
      setFixingBatch(false);
    }
  };

  const handleSubmitFdh = async () => {
    const selectedSet = new Set(visibleSelectedItems);
    const targets = selectableRows.filter((item) => selectedSet.has(item.visitKey));
    if (targets.length === 0) return;

    const expiredCount = targets.filter((t) => {
      const days = calculateAppealSla(t.latest.senddate || t.latest.created_at);
      return days !== null && days < 0;
    }).length;
    const expiredNote = expiredCount > 0 ? `\n⚠️ หมายเหตุ: มี ${expiredCount} รายการที่เกินอายุความอุทธรณ์ 60 วันแล้ว` : '';
    if (!window.confirm(`ยืนยันส่งใหม่ ${targets.length} รายการเข้าสู่ระบบ FDH ผ่าน API?${expiredNote}`)) return;

    setSubmittingFdh(true);
    setActionFeedback(null);
    try {
      const resolved = await resolveItemsByVisitKey(targets);
      const opdVns = Array.from(new Set(resolved.filter((r) => r.patientType === 'OPD' && r.vn).map((r) => r.vn)));
      const ipdVns = Array.from(new Set(resolved.filter((r) => r.patientType === 'IPD' && r.vn).map((r) => r.vn)));
      const unresolvedCount = resolved.filter((r) => !r.vn).length;

      let totalSubmitted = 0;
      const sendByType = async (vns: string[], patientType: 'OPD' | 'IPD') => {
        for (let i = 0; i < vns.length; i += 50) {
          const chunk = vns.slice(i, i + 50);
          const resp = await postFdhSubmission({
            vns: chunk,
            patientType,
            profile: 'standard',
            confirm: true,
          });
          const json = await resp.json().catch(() => ({}));
          if (!resp.ok || !json.success) {
            const detail = Array.isArray(json.validation?.errors) && json.validation.errors.length > 0
              ? `: ${String(json.validation.errors[0]?.message || '')}`
              : '';
            throw new Error((json.error || `ส่ง ${patientType} เข้า FDH ไม่สำเร็จ`) + detail);
          }
          totalSubmitted += Number(json.submittedVisits || chunk.length);
        }
      };

      if (opdVns.length > 0) await sendByType(opdVns, 'OPD');
      if (ipdVns.length > 0) await sendByType(ipdVns, 'IPD');

      setActionFeedback({
        kind: 'success',
        text: `ส่งใหม่เข้า FDH สำเร็จ ${totalSubmitted} รายการ (OPD ${opdVns.length}, IPD ${ipdVns.length}${unresolvedCount > 0 ? `, ไม่พบ VN ใน HOSxP ${unresolvedCount}` : ''})`,
      });
      await loadData();
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ส่งใหม่เข้า FDH ไม่สำเร็จ',
      });
    } finally {
      setSubmittingFdh(false);
    }
  };

  const handleExportZip = async () => {
    const selectedSet = new Set(visibleSelectedItems);
    const targets = selectableRows.filter((item) => selectedSet.has(item.visitKey));
    if (targets.length === 0) return;

    setExportingZip(true);
    setActionFeedback(null);
    try {
      const resolved = await resolveItemsByVisitKey(targets);
      const opdVns = Array.from(new Set(resolved.filter((r) => r.patientType === 'OPD' && r.vn).map((r) => r.vn)));
      const ipdVns = Array.from(new Set(resolved.filter((r) => r.patientType === 'IPD' && r.vn).map((r) => r.vn)));

      const downloadByType = async (vns: string[], patientType: 'OPD' | 'IPD') => {
        const resp = await fetch('/api/fdh/export-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vns, patientType, profile: 'standard' }),
        });
        if (!resp.ok) {
          const json = await resp.json().catch(() => ({}));
          const detail = Array.isArray(json.validation?.errors) && json.validation.errors.length > 0
            ? `: ${String(json.validation.errors[0]?.message || '')}`
            : '';
          throw new Error((json.error || `ส่งออก ZIP ${patientType} ไม่สำเร็จ`) + detail);
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `FDH_RepDeny_${patientType}_${formatLocalDateStamp()}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      };

      if (opdVns.length > 0) await downloadByType(opdVns, 'OPD');
      if (ipdVns.length > 0) await downloadByType(ipdVns, 'IPD');

      setActionFeedback({
        kind: 'success',
        text: `ส่งออก 16 แฟ้ม ZIP สำเร็จ (OPD ${opdVns.length} รายการ, IPD ${ipdVns.length} รายการ)`,
      });
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ส่งออก 16 แฟ้ม ZIP ไม่สำเร็จ',
      });
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header repdeny-hero">
        <h1 className="page-title">⚠️ ตรวจ C / Deny REP</h1>
        <p className="page-subtitle">
          ติดตามผลจากข้อมูล REP ที่นำเข้าทุกครั้ง: ครั้งล่าสุดไม่ติด error = แก้สำเร็จ, ยังติด C/Deny = ยังไม่สำเร็จ และ FDH unclaim = ยกเลิกการเบิก
        </p>
        <div className="repdeny-reference-row">
          {OFFICIAL_REFERENCES.map((item) => (
            <a key={item.url} className="repdeny-reference-pill" href={item.url} target="_blank" rel="noreferrer">
              {item.label}
            </a>
          ))}
        </div>
      </div>

      <div className="repdeny-summary-grid">
        <div className="repdeny-metric-card">
          <div className="repdeny-metric-label">ข้อมูล REP ที่โหลด</div>
          <div className="repdeny-metric-value">{stats.imported.toLocaleString()}</div>
          <div className="repdeny-metric-sub">ทุกครั้งที่นำเข้าในฐาน repstminv</div>
        </div>
        <div className="repdeny-metric-card repdeny-metric-card--warning">
          <div className="repdeny-metric-label">ยังแก้ไม่สำเร็จ</div>
          <div className="repdeny-metric-value">{stats.unresolved.toLocaleString()}</div>
          <div className="repdeny-metric-sub">ครั้งล่าสุดยังติด C/Deny</div>
        </div>
        <div className="repdeny-metric-card repdeny-metric-card--info">
          <div className="repdeny-metric-label">แก้ไขสำเร็จ</div>
          <div className="repdeny-metric-value">{stats.resolved.toLocaleString()}</div>
          <div className="repdeny-metric-sub">REP ครั้งล่าสุดไม่ติด error</div>
        </div>
        <div className="repdeny-metric-card repdeny-metric-card--danger">
          <div className="repdeny-metric-label">ยกเลิกการเบิก</div>
          <div className="repdeny-metric-value">{stats.cancelled.toLocaleString()}</div>
          <div className="repdeny-metric-sub">สถานะล่าสุดจาก FDH เป็น unclaim</div>
        </div>
      </div>

      <div className="card repdeny-filter-card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="repdeny-filter-grid">
            <div className="form-group">
              <label className="form-label">ค้นหา</label>
              <input
                className="form-control"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหา code, VN, HN, ชื่อผู้ป่วย..."
              />
            </div>
            <div className="form-group">
              <label className="form-label">สถานะการติดตาม</label>
              <select className="form-control" value={trackingStatus} onChange={(e) => setTrackingStatus(e.target.value as TrackingFilter)}>
                <option value="unresolved">ยังแก้ไม่สำเร็จ (ทั้งหมด)</option>
                <option value="urgent_sla">🔴 เร่งด่วน! เหลือเวลา &le; 15 วัน</option>
                <option value="expired_sla">⚠️ ขาดอายุความแล้ว (&gt; 60 วัน)</option>
                <option value="resolved">แก้ไขสำเร็จ</option>
                <option value="cancelled">ยกเลิกการเบิก</option>
                <option value="all">ทุกสถานะ</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">กลุ่มรหัส</label>
              <select className="form-control" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as RepCategory)}>
                <option value="all">ทั้งหมด</option>
                <option value="c">C</option>
                <option value="deny">Deny</option>
                <option value="other">อื่น ๆ</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">รหัสที่เลือก</label>
              <select className="form-control" value={selectedCode} onChange={(e) => setSelectedCode(e.target.value)}>
                <option value="all">ภาพรวมทั้งหมด</option>
                {filteredSummaries.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} ({item.count})
                  </option>
                ))}
              </select>
            </div>
            <div className="repdeny-filter-actions">
              <button className="btn btn-primary" type="button" onClick={loadData} disabled={loading}>
                {loading ? '⏳ กำลังโหลด...' : '↻ รีเฟรชข้อมูล'}
              </button>
              <button className="btn btn-outline" type="button" onClick={clearSelection} disabled={selectedCode === 'all'}>
                ✕ ล้างรหัสที่เลือก
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ marginBottom: 16 }}>
          <span>⚠️</span>
          <span>{error}</span>
        </div>
      )}

      <div className="repdeny-main-grid">
        <div className="card repdeny-list-card">
          <div className="card-header">
            <div className="card-title">รหัสที่ติดบ่อย</div>
            <span className="badge badge-info">{filteredSummaries.length} รหัส</span>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {filteredSummaries.length > 0 ? (
              <div className="repdeny-code-list">
                {filteredSummaries.map((item) => {
                  const isActive = item.code === selectedCode;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      className={`repdeny-code-item ${isActive ? 'active' : ''}`}
                      onClick={() => setSelectedCode(item.code)}
                    >
                      <span className="repdeny-code-name">{item.code}</span>
                      <span className="repdeny-code-count">{item.count.toLocaleString()} ครั้ง</span>
                      <span className="repdeny-code-description" title={item.description || 'ยังไม่มีคำอธิบายรหัส'}>
                        {item.description || 'ยังไม่มีคำอธิบายรหัส'}
                      </span>
                      <span className={`badge ${getBadgeClass(item.category)}`}>{getCategoryLabel(item.category)}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="repdeny-empty-state">
                <div className="repdeny-empty-icon">🔎</div>
                <div className="repdeny-empty-title">ยังไม่พบรหัสที่ตรงกับตัวกรอง</div>
                <div className="repdeny-empty-text">ลองเปลี่ยนคำค้นหรือเลือกกลุ่มรหัสใหม่</div>
              </div>
            )}
          </div>
        </div>

        <div className="card repdeny-detail-card">
          <div className="card-header">
            <div className="card-title">
              {selectedCode === 'all' ? 'ภาพรวมการแก้ C / Deny' : `รายละเอียดรหัส ${selectedCode}`}
            </div>
            <span className={`badge ${selectedSummary ? getBadgeClass(selectedSummary.category) : 'badge-primary'}`}>
              {selectedSummary ? getCategoryLabel(selectedSummary.category) : 'ภาพรวม'}
            </span>
          </div>
          <div className="card-body">
            <div className="repdeny-detail-banner">
              <div className="repdeny-detail-banner-title">
                {selectedCatalogEntry ? `${selectedSummary?.code}: ${selectedCatalogEntry.description}` : selectedGuide.title}
              </div>
              <div className="repdeny-detail-banner-subtitle">
                {selectedCatalogEntry?.guide || selectedGuide.summary}
              </div>
            </div>

            <div className="repdeny-detail-columns">
              <section>
                <div className="repdeny-section-title">เงื่อนไขการติด</div>
                <ul className="repdeny-bullet-list">
                  {selectedGuide.conditions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
              <section>
                <div className="repdeny-section-title">วิธีแก้</div>
                <ol className="repdeny-number-list">
                  {selectedGuide.fixSteps.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ol>
              </section>
            </div>

            <section className="repdeny-data-box">
              <div className="repdeny-section-title">ข้อมูลที่ควรแก้ / ตรวจสอบ</div>
              <div className="repdeny-chip-grid">
                {selectedGuide.fixData.map((item) => (
                  <span key={item} className="repdeny-data-chip">{item}</span>
                ))}
              </div>
            </section>

            <section className="repdeny-note-box">
              <div className="repdeny-section-title">ข้อมูลการแก้การติดของหน่วยงาน</div>
              <textarea
                className="form-control repdeny-note-input"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="เช่น ให้ตรวจ ICD, สิทธิหลัก, close status, หรือรายการแล็บที่หาย ..."
              />
              <div className="repdeny-note-actions">
                <button className="btn btn-primary" type="button" onClick={handleSaveNotes} disabled={saving}>
                  {saving ? 'กำลังบันทึก...' : 'บันทึกโน้ต'}
                </button>
                <span className="repdeny-note-meta">
                  {lastSaved ? `บันทึกล่าสุด ${lastSaved}` : 'โน้ตนี้จะเก็บใน app_settings ของระบบ'}
                </span>
              </div>
            </section>

            <section className="repdeny-reference-box">
              <div className="repdeny-section-title">อ้างอิง / หมายเหตุ</div>
              <ul className="repdeny-bullet-list">
                {selectedGuide.references.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="card-title">ประวัติ Visit ที่เคยติด C / Deny</div>
            <span className="badge badge-info">{visibleRows.length.toLocaleString()} รายการ</span>
            {visibleSelectedItems.length > 0 && (
              <span className="badge badge-primary">เลือก {visibleSelectedItems.length.toLocaleString()} รายการ</span>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={selectableRows.length === 0 || detectingBatch || fixingBatch || submittingFdh || exportingZip}
              onClick={toggleSelectFirst50}
            >
              {selectableRows.slice(0, 50).length > 0 && selectableRows.slice(0, 50).every((item) => visibleSelectedItems.includes(item.visitKey))
                ? 'ยกเลิกเลือก'
                : `☑️ เลือกที่ยังไม่สำเร็จ (สูงสุด ${Math.min(50, selectableRows.length)})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={selectableRows.length === 0 || detectingBatch || fixingBatch || submittingFdh || exportingZip}
              onClick={() => void handleBatchDetect()}
            >
              {detectingBatch ? '⏳ กำลังตรวจ...' : '🔍 ตรวจเคสที่แก้ Auto ได้'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={visibleSelectedItems.length === 0 || detectingBatch || fixingBatch || submittingFdh || exportingZip}
              onClick={() => void handleBatchAutoFix()}
            >
              {fixingBatch ? '⏳ กำลังแก้ Auto...' : `⚡ แก้ไขอัตโนมัติ (${visibleSelectedItems.length})`}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ background: '#059669', borderColor: '#059669' }}
              disabled={visibleSelectedItems.length === 0 || detectingBatch || fixingBatch || submittingFdh || exportingZip}
              onClick={() => void handleSubmitFdh()}
            >
              {submittingFdh ? '⏳ กำลังส่ง FDH...' : `🚀 ส่งใหม่ FDH (${visibleSelectedItems.length})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={visibleSelectedItems.length === 0 || detectingBatch || fixingBatch || submittingFdh || exportingZip}
              onClick={() => void handleExportZip()}
            >
              {exportingZip ? '⏳ กำลังสร้าง ZIP...' : '📦 ส่งออก 16 แฟ้ม'}
            </button>
          </div>
        </div>
        {actionFeedback && (
          <div
            className={actionFeedback.kind === 'error' ? 'alert alert-danger' : actionFeedback.kind === 'success' ? 'alert alert-success' : 'alert alert-info'}
            style={{ margin: '12px 16px 0' }}
          >
            {actionFeedback.text}
          </div>
        )}
        <div className="card-body" style={{ padding: 0 }}>
          {visibleRows.length > 0 ? (
            <div className="modal-table-wrap repdeny-table-wrap">
              <table className="data-table workflow-readable-table repdeny-readable-table">
                <thead>
                  <tr>
                    <th style={{ width: 38, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        disabled={selectableRows.length === 0}
                        checked={selectableRows.slice(0, 50).length > 0 && selectableRows.slice(0, 50).every((item) => visibleSelectedItems.includes(item.visitKey))}
                        onChange={toggleSelectFirst50}
                        title="เลือกสูงสุด 50 รายการที่ยังไม่สำเร็จ"
                      />
                    </th>
                    <th>สถานะล่าสุด</th>
                    <th>อายุความอุทธรณ์ (60 วัน)</th>
                    <th>REP</th>
                    <th>จำนวนครั้ง</th>
                    <th>VN / AN</th>
                    <th>HN</th>
                    <th>ชื่อผู้ป่วย</th>
                    <th>สิทธิ</th>
                    <th>วันที่–เวลารับบริการ</th>
                    <th>วันที่ส่ง</th>
                    <th>รหัส Error</th>
                    <th>รหัส Verify</th>
                    <th>รหัสโครงการ</th>
                    <th>สถานะ FDH ล่าสุด</th>
                    <th>ชดเชย (บาท)</th>
                    <th>ยอดเรียกเก็บ</th>
                    <th>ส่วนต่าง</th>
                    <th>จัดการ (Auto-Fix)</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((item) => {
                    const row = item.latest;
                    const codes = splitCodes(row.errorcode);
                    const canSelect = item.status === 'unresolved' && Boolean(normalizeText(row.vn) || normalizeText(row.an));
                    const detected = detectMap[item.visitKey];
                    const oppTooltip = detected?.opportunities?.map((o) => o.title).join(' | ') || '';
                    return (
                      <tr key={item.visitKey}>
                        <td className="table-cell-nowrap" style={{ textAlign: 'center' }}>
                          {canSelect ? (
                            <input
                              type="checkbox"
                              checked={visibleSelectedItems.includes(item.visitKey)}
                              onChange={() => toggleSelectKey(item.visitKey)}
                              aria-label={`เลือกรายการ ${row.vn || row.an || item.visitKey}`}
                            />
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>
                        <td className="table-cell-nowrap">
                          <span className={`badge ${item.status === 'resolved' ? 'badge-success' : item.status === 'cancelled' ? 'badge-secondary' : 'badge-danger'}`}>
                            {item.status === 'resolved' ? 'แก้สำเร็จ' : item.status === 'cancelled' ? 'ยกเลิกเบิก' : 'ยังไม่สำเร็จ'}
                          </span>
                        </td>
                        <td className="table-cell-nowrap">
                          {renderAppealSlaBadge(row.senddate || row.created_at)}
                        </td>
                        <td className="workflow-id-cell">
                          <div className="table-cell-nowrap">{row.rep_no || '-'}</div>
                          <details className="repdeny-timeline">
                            <summary>ดูประวัติ {item.attempts.length} ครั้ง</summary>
                            <div className="repdeny-timeline-list">
                              {item.attempts.map((attempt, attemptIndex) => {
                                const attemptCodes = [...splitCodes(attempt.errorcode), ...splitCodes(attempt.verifycode)];
                                return (
                                  <div className="repdeny-timeline-item" key={`${attempt.id}-${attemptIndex}`}>
                                    <strong>ครั้งที่ {attemptIndex + 1}: {attempt.rep_no || '-'}</strong>
                                    <span>รับบริการ {getDisplayDate(attempt.admdate)}</span>
                                    <span>ส่ง REP {getDisplayDate(attempt.senddate || attempt.created_at)}</span>
                                    <span>{attemptCodes.length > 0 ? `ติด ${attemptCodes.join(', ')}` : 'ไม่ติด error'}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </details>
                        </td>
                        <td className="table-cell-nowrap">{item.attempts.length.toLocaleString()} ครั้ง</td>
                        <td className="table-cell-nowrap workflow-id-cell">{row.vn || row.an || '-'}</td>
                        <td className="table-cell-nowrap workflow-id-cell">{row.hn || '-'}</td>
                        <td className="workflow-person-cell">
                          <div style={{ fontWeight: 700 }}>{row.patient_name || '-'}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{row.pid || '-'}</div>
                        </td>
                        <td className="table-cell-nowrap">{row.maininscl || row.patient_type || '-'}</td>
                        <td className="table-cell-nowrap">
                          <div style={{ fontWeight: 700 }}>{getDisplayDate(row.admdate)}</div>
                          {row.dchdate && <div style={{ marginTop: 2, fontSize: 11, color: 'var(--text-muted)' }}>จำหน่าย {getDisplayDate(row.dchdate)}</div>}
                        </td>
                        <td className="table-cell-nowrap">{getDisplayDate(row.senddate || row.created_at)}</td>
                        <td>
                          <div className="repdeny-cell-tags">
                            {codes.map((code) => (
                              <span key={code} className={`badge ${code.startsWith('C') ? 'badge-warning' : code.includes('DENY') ? 'badge-danger' : 'badge-info'}`}>
                                {code}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="table-cell-nowrap workflow-code-cell">{row.verifycode || '-'}</td>
                        <td className="table-cell-nowrap workflow-code-cell">{row.projectcode || '-'}</td>
                        <td className="table-cell-nowrap workflow-code-cell">{row.latest_fdh_status || '-'}</td>
                        <td className="table-cell-nowrap workflow-money-cell">
                          {row.compensated != null ? Number(row.compensated).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                        <td className="table-cell-nowrap workflow-money-cell">
                          {row.income != null ? Number(row.income).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                        <td
                          className="table-cell-nowrap workflow-money-cell"
                          style={row.diff != null && Number(row.diff) < 0 ? { color: 'var(--danger)' } : undefined}
                        >
                          {row.diff != null ? Number(row.diff).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                        <td className="table-cell-nowrap">
                          {!canSelect ? (
                            <span className="text-muted">-</span>
                          ) : detected ? (
                            detected.canAutoFix ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span className="badge badge-success" title={oppTooltip}>
                                  ⚡ แก้ได้ ({detected.opportunities.filter((o) => o.autoFixable).length})
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  style={{ padding: '2px 8px', fontSize: 11 }}
                                  disabled={fixingKey === item.visitKey || fixingBatch}
                                  onClick={() => void handleSingleAutoFix(item)}
                                  title={oppTooltip}
                                >
                                  {fixingKey === item.visitKey ? '⏳...' : 'แก้เลย'}
                                </button>
                              </div>
                            ) : (
                              <span className="badge badge-secondary" title={detected.opportunities.map((o) => `${o.title} ${o.detail}`).join(' | ') || 'ไม่เข้าเงื่อนไข Auto-Fix ต้องตรวจสอบ/แก้ไขใน HOSxP'}>
                                {detected.opportunities.length > 0 ? 'มีคำแนะนำ — แก้เองใน HOSxP' : 'แก้เองใน HOSxP'}
                              </span>
                            )
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '2px 8px', fontSize: 11 }}
                              disabled={detectingBatch}
                              onClick={() => void detectAutoFixForItems([item], false)}
                            >
                              🔍 ตรวจ
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="repdeny-empty-state" style={{ margin: 20 }}>
              <div className="repdeny-empty-icon">✅</div>
              <div className="repdeny-empty-title">ไม่พบรายการติด C / Deny ตามตัวกรองนี้</div>
              <div className="repdeny-empty-text">ลองเปลี่ยนคำค้น, กลุ่มรหัส หรือเลือกข้อมูลชุดใหม่จาก REP/STM/INV ที่เพิ่งนำเข้า</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
