import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { ModalDialog } from '../components/ModalDialog';
import { Notice } from '../components/WorkPage';
import './SmtBudgetReconcilePage.css';

interface SmtTransfer {
  id: number;
  hcode: string;
  budget_year: string;
  run_date: string;
  posting_date: string;
  batch_no: string;
  ref_doc_no: string;
  fund_name: string;
  fund_group?: string;
  fund_descr?: string;
  efund_desc?: string;
  budget_source?: string;
  moph_id?: string;
  moph_desc?: string;
  amount: number;
  wait_amount: number;
  debt_amount: number;
  bond_amount: number;
  vat_amount: number;
  net_total: number;
  bank_name?: string;
  reconcile_status: 'settled' | 'stm_imported' | 'unimported';
  matched_statement_file?: string | null;
}

interface MophAccount {
  moph_id: string;
  moph_desc: string;
  account_type: 'receivable_1' | 'revenue_4' | 'other';
  record_count: number;
  sum_amount: number;
  sum_wait: number;
  sum_debt: number;
  sum_vat: number;
  sum_net_total: number;
}

export interface SmtBatchGroup {
  batchKey: string;
  run_date: string;
  posting_date: string;
  batch_no: string;
  bank_name: string;
  ref_doc_summary: string;
  funds_summary: string;
  moph_summary: string;
  total_amount: number;
  total_wait: number;
  total_debt: number;
  total_vat: number;
  total_net: number;
  reconcile_status: 'settled' | 'stm_imported' | 'unimported';
  items: SmtTransfer[];
}

interface SmtSummaryData {
  budget_year: string;
  hcode: string;
  hospital_name: string;
  total_records: number;
  total_batches?: number;
  total_amount: number;
  total_wait: number;
  total_debt: number;
  total_vat: number;
  total_net: number;
  settled_count: number;
  imported_count: number;
  unimported_count: number;
  transfers: SmtTransfer[];
  moph_accounts: MophAccount[];
  unimported_alerts: Array<{
    ref_doc_no: string;
    batch_no: string;
    run_date: string;
    fund_name: string;
    moph_id: string;
    moph_desc: string;
    net_total: number;
    wait_amount: number;
    debt_amount: number;
  }>;
}

export interface SmtSettlementPrefillPayload {
  batchNo: string;
  transferDate: string;
  bankName?: string;
  refDocSummary?: string;
  fundsSummary?: string;
  totalNet: number;
  matchedStatementFile?: string | null;
}

export const SmtBudgetReconcilePage: React.FC<{
  embedded?: boolean;
  onUseForSettlement?: (payload: SmtSettlementPrefillPayload) => void;
}> = ({ embedded = false, onUseForSettlement }) => {
  const currentThaiYear = useMemo(() => {
    const d = new Date();
    return String(d.getFullYear() + 543 + (d.getMonth() >= 9 ? 1 : 0));
  }, []);

  const [selectedYear, setSelectedYear] = useState<string>(currentThaiYear);
  const [data, setData] = useState<SmtSummaryData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // Filters & Views
  const [activeTab, setActiveTab] = useState<'transfers' | 'moph' | 'alerts'>('transfers');
  const [viewMode, setViewMode] = useState<'batches' | 'items'>('batches');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unimported' | 'stm_imported' | 'settled'>('all');
  const [mophFilter, setMophFilter] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(100);
  const [expandedBatches, setExpandedBatches] = useState<Set<string>>(new Set());
  const [smtModalOpen, setSmtModalOpen] = useState(false);
  const [smtBusy, setSmtBusy] = useState(false);
  const [smtSession, setSmtSession] = useState<{
    phase: string;
    currentUrl: string;
    error: string;
    screenshotBase64: string;
    logs: Array<{ time: string; level: string; text: string }>;
    progress: { totalBatches: number; processedBatches: number; downloadedFiles: number; importedRows: number; skippedFiles: number };
  } | null>(null);

  const availableYears = useMemo(() => {
    const base = Number(currentThaiYear);
    return [String(base), String(base - 1), String(base - 2), String(base - 3)];
  }, [currentThaiYear]);

  const loadSummary = async (year: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/smt-budget/summary?budgetYear=${year}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถโหลดข้อมูล SMT ได้');
      }
      setData(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    if (!smtModalOpen) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/smt-budget/browser-status');
        const json = await res.json();
        if (!cancelled && json.success) {
          setSmtSession((prev) => {
            if (prev?.phase === 'downloading' && json.data?.phase === 'done') {
              void loadSummary(selectedYear);
            }
            return json.data;
          });
        }
      } catch {
        // ignore transient polling error
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [smtModalOpen, selectedYear]);

  const openSmtAutoModal = async () => {
    setSmtModalOpen(true);
    setSmtBusy(true);
    setSmtSession(null);
    try {
      const res = await fetch('/api/smt-budget/browser-open', { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        setSmtSession(json.data);
      } else {
        const msg = String(json.error || 'เปิดหน้าต่าง SMT ไม่สำเร็จ').split('\n')[0];
        setSmtSession({
          phase: 'error',
          currentUrl: '',
          error: msg,
          screenshotBase64: '',
          logs: [{ time: new Date().toLocaleTimeString('th-TH', { hour12: false }), level: 'error', text: msg }],
          progress: { totalBatches: 0, processedBatches: 0, downloadedFiles: 0, importedRows: 0, skippedFiles: 0 },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'เปิดหน้าต่าง SMT ไม่สำเร็จ';
      setSmtSession({
        phase: 'error',
        currentUrl: '',
        error: msg,
        screenshotBase64: '',
        logs: [{ time: new Date().toLocaleTimeString('th-TH', { hour12: false }), level: 'error', text: msg }],
        progress: { totalBatches: 0, processedBatches: 0, downloadedFiles: 0, importedRows: 0, skippedFiles: 0 },
      });
    } finally {
      setSmtBusy(false);
    }
  };

  const handleStartSmtDownload = async () => {
    setSmtBusy(true);
    try {
      const res = await fetch('/api/smt-budget/auto-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budgetYear: selectedYear }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) setError(json.error || 'เริ่มดาวน์โหลดไม่สำเร็จ');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เริ่มดาวน์โหลดไม่สำเร็จ');
    } finally {
      setSmtBusy(false);
    }
  };

  const handleSmtPreviewClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 1280;
    const y = ((e.clientY - rect.top) / rect.height) * 800;
    try {
      const res = await fetch('/api/smt-budget/browser-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x, y }),
      });
      const json = await res.json();
      if (json.success) setSmtSession(json.data);
    } catch {
      // ignore
    }
  };

  const closeSmtAutoModal = async () => {
    setSmtModalOpen(false);
    await fetch('/api/smt-budget/browser-close', { method: 'POST' }).catch(() => undefined);
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/smt-budget/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budgetYear: selectedYear }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ดึงข้อมูลไม่สำเร็จ');
      }
      setSyncMessage(json.data.message || 'ดึงข้อมูลสำเร็จ');
      // Reload summary
      await loadSummary(selectedYear);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เชื่อมต่อ SMT สปสช. ล้มเหลว');
    } finally {
      setSyncing(false);
    }
  };

  const filteredTransfers = useMemo(() => {
    if (!data?.transfers) return [];
    return data.transfers.filter((t) => {
      if (statusFilter !== 'all' && t.reconcile_status !== statusFilter) return false;
      if (mophFilter !== 'all') {
        if (mophFilter === '1' && !t.moph_id?.startsWith('1')) return false;
        if (mophFilter === '4' && !t.moph_id?.startsWith('4')) return false;
      }
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const matchDoc = t.ref_doc_no?.toLowerCase().includes(term);
        const matchBatch = t.batch_no?.toLowerCase().includes(term);
        const matchFund = t.fund_name?.toLowerCase().includes(term);
        const matchMoph = t.moph_id?.toLowerCase().includes(term) || t.moph_desc?.toLowerCase().includes(term);
        if (!matchDoc && !matchBatch && !matchFund && !matchMoph) return false;
      }
      return true;
    });
  }, [data, statusFilter, mophFilter, searchTerm]);

  const batchGroups = useMemo<SmtBatchGroup[]>(() => {
    if (!filteredTransfers || filteredTransfers.length === 0) return [];
    const map = new Map<string, SmtBatchGroup>();

    for (const t of filteredTransfers) {
      const key = `${t.run_date || t.posting_date}_${t.batch_no}`;
      let group = map.get(key);
      if (!group) {
        group = {
          batchKey: key,
          run_date: t.run_date,
          posting_date: t.posting_date,
          batch_no: t.batch_no,
          bank_name: t.bank_name || '',
          ref_doc_summary: '',
          funds_summary: '',
          moph_summary: '',
          total_amount: 0,
          total_wait: 0,
          total_debt: 0,
          total_vat: 0,
          total_net: 0,
          reconcile_status: 'settled',
          items: [],
        };
        map.set(key, group);
      }
      group.total_amount += Number(t.amount || 0);
      group.total_wait += Number(t.wait_amount || 0);
      group.total_debt += Number(t.debt_amount || 0);
      group.total_vat += Number(t.vat_amount || 0);
      group.total_net += Number(t.net_total || 0);
      group.items.push(t);
    }

    for (const group of map.values()) {
      const uniqueDocs = Array.from(new Set(group.items.map(i => i.ref_doc_no).filter(Boolean)));
      group.ref_doc_summary = uniqueDocs.length === 1 ? uniqueDocs[0] : `${uniqueDocs.slice(0, 2).join(', ')}${uniqueDocs.length > 2 ? ` (+${uniqueDocs.length - 2})` : ''}`;

      const uniqueFunds = Array.from(new Set(group.items.map(i => i.fund_name).filter(Boolean)));
      group.funds_summary = uniqueFunds.length === 1 ? uniqueFunds[0] : `${uniqueFunds[0]} (+${uniqueFunds.length - 1} กองทุน)`;

      const uniqueMoph = Array.from(new Set(group.items.map(i => i.moph_id).filter((id): id is string => Boolean(id))));
      group.moph_summary = uniqueMoph.length === 1 ? (uniqueMoph[0] || '-') : `${uniqueMoph.length} ผังบัญชี`;

      const hasUnimported = group.items.some(i => i.reconcile_status === 'unimported');
      const hasImported = group.items.some(i => i.reconcile_status === 'stm_imported');
      if (hasUnimported) group.reconcile_status = 'unimported';
      else if (hasImported) group.reconcile_status = 'stm_imported';
      else group.reconcile_status = 'settled';
    }

    return Array.from(map.values());
  }, [filteredTransfers]);

  useEffect(() => {
    setPage(1);
  }, [selectedYear, statusFilter, mophFilter, searchTerm, viewMode]);

  const toggleExpandBatch = (key: string) => {
    setExpandedBatches(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const totalItems = viewMode === 'batches' ? batchGroups.length : filteredTransfers.length;
  const totalPages = pageSize === 0 ? 1 : Math.ceil(totalItems / pageSize) || 1;

  const paginatedBatchGroups = useMemo(() => {
    if (pageSize === 0) return batchGroups;
    const start = (page - 1) * pageSize;
    return batchGroups.slice(start, start + pageSize);
  }, [batchGroups, page, pageSize]);

  const paginatedTransfers = useMemo(() => {
    if (pageSize === 0) return filteredTransfers;
    const start = (page - 1) * pageSize;
    return filteredTransfers.slice(start, start + pageSize);
  }, [filteredTransfers, page, pageSize]);

  const exportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();

    // Sheet 1: สรุปตามงวดการโอน (ตรงกับหน้าเว็บ SMT e-Budget)
    const bRows = batchGroups.map((b, idx) => ({
      ลำดับ: idx + 1,
      วันที่โอน: b.run_date,
      'Batch No': b.batch_no,
      'งวด/เลขที่เบิกจ่าย': b.ref_doc_summary,
      กองทุน: b.funds_summary,
      ผังบัญชี_สปสธ: b.moph_summary,
      จำนวนรายการย่อย: b.items.length,
      ยอดเงินจัดสรร: b.total_amount,
      ชะลอการโอน: b.total_wait,
      หักกลบหนี้: b.total_debt,
      ภาษี: b.total_vat,
      เงินโอนเข้าบัญชี: b.total_net,
      ธนาคาร: b.bank_name,
      สถานะกระทบยอด: b.reconcile_status === 'settled' ? 'ตัดหนี้ครบ' : b.reconcile_status === 'stm_imported' ? 'พบ STM ครบ' : 'ยังไม่พบ Statement',
    }));
    const ws0 = XLSX.utils.json_to_sheet(bRows);
    XLSX.utils.book_append_sheet(wb, ws0, 'สรุปตามงวดโอน (Batches)');

    // Sheet 2: รายการย่อยตามผังบัญชี
    const tRows = data.transfers.map((t, idx) => ({
      ลำดับ: idx + 1,
      วันที่โอน: t.run_date,
      'Batch No': t.batch_no,
      'งวด/เลขที่เบิกจ่าย': t.ref_doc_no,
      กองทุน: t.fund_name,
      กองทุนย่อย: t.efund_desc || t.fund_descr || '',
      รหัสผังบัญชี_สปสธ: t.moph_id || '',
      ชื่อผังบัญชี: t.moph_desc || '',
      จำนวนเงินจัดสรร: t.amount,
      ชะลอการโอน: t.wait_amount,
      หักกลบหนี้: t.debt_amount,
      ภาษี: t.vat_amount,
      เงินโอนเข้าบัญชี: t.net_total,
      ธนาคาร: t.bank_name || '',
      สถานะกระทบยอด: t.reconcile_status === 'settled' ? 'ตัดหนี้แล้ว' : t.reconcile_status === 'stm_imported' ? 'พบ STM รอตัดหนี้' : 'ยังไม่พบ Statement',
    }));
    const ws1 = XLSX.utils.json_to_sheet(tRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'รายการย่อยผังบัญชี (776 รายการ)');

    // Sheet 3: สรุปผังบัญชี
    const mRows = data.moph_accounts.map((m) => ({
      รหัสผังบัญชี: m.moph_id,
      ชื่อผังบัญชี: m.moph_desc,
      หมวดบัญชี: m.account_type === 'receivable_1' ? 'หมวด 1 (ลูกหนี้)' : m.account_type === 'revenue_4' ? 'หมวด 4 (รายได้)' : 'อื่นๆ',
      จำนวนงวด: m.record_count,
      ยอดเงินจัดสรร: m.sum_amount,
      ชะลอการโอน: m.sum_wait,
      หักกลบ: m.sum_debt,
      เงินโอนสุทธิ: m.sum_net_total,
    }));
    const ws2 = XLSX.utils.json_to_sheet(mRows);
    XLSX.utils.book_append_sheet(wb, ws2, 'สรุปผังบัญชี สป.สธ.');

    XLSX.writeFile(wb, `SMT_eBudget_${data.hcode}_ปี${selectedYear}.xlsx`);
  };

  const formatMoney = (val: number) =>
    val.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className={`smt-budget-page wp ${embedded ? '' : 'page-container'}`}>
      <section className="wp-panel">
        <div className="ar-panel-head">
          <div>
            <h2>กระทบยอดเงินโอน SMT / e-Budget สปสช.</h2>
            <p>
              {data ? `${data.hospital_name} (${data.hcode}) · ` : ''}เทียบงวดโอนเข้าธนาคารกับผังบัญชี สป.สธ. แล้วนำเลขงวดไปกรอกใบสำคัญตัดลูกหนี้ได้
            </p>
          </div>
          <div className="wp-actions">
            <label className="smt-year" htmlFor="year-select">
              ปีงบประมาณ
              <select id="year-select" value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)}>
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={handleSync} disabled={syncing} className="wp-button is-primary">
              {syncing ? 'กำลังดึงข้อมูล…' : 'ดึงข้อมูลจาก SMT'}
            </button>
            <button
              type="button"
              onClick={() => void openSmtAutoModal()}
              className="wp-button"
              title="เชื่อมต่อ ThaID เพื่อดาวน์โหลดไฟล์ STM / DMIS รายตัวอัตโนมัติ"
            >
              ดาวน์โหลดรายตัว (ThaID)
            </button>
            {data && data.transfers.length > 0 && (
              <button type="button" onClick={exportExcel} className="wp-button">Excel</button>
            )}
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page: 'hsubPayment' } }));
              }}
              className="wp-button"
              title="เปิดหน้ารายงานพึงจ่าย รพ.สต. ในเครือข่าย CUP"
            >
              พึงจ่าย รพ.สต.
            </button>
          </div>
        </div>
      </section>

      {error && <Notice tone="danger" title={error} />}
      {syncMessage && <Notice tone="success" title={syncMessage} />}

      {data && data.unimported_count > 0 && (
        <Notice
          tone="warning"
          title={`เงินโอนแล้วแต่ยังไม่มี Statement ${data.unimported_count} งวด`}
          detail="นำเข้าไฟล์ REP/STM ของงวดเหล่านี้ก่อน จึงจะตัดลูกหนี้ให้ตรงรอบบัญชีได้"
          actions={<button type="button" className="wp-button is-small" onClick={() => setActiveTab('alerts')}>ดูงวดที่ขาด</button>}
        />
      )}

      {data && (
        <Metrics>
          <Metric label="เงินโอนเข้าบัญชีจริง (สุทธิ)" value={formatMoney(data.total_net)} unit="บาท" note={`ยอดจัดสรร ${formatMoney(data.total_amount)}`} />
          <Metric label="ยอดชะลอการโอน" value={formatMoney(data.total_wait)} unit="บาท" note="สปสช. ระงับโอนรอเอกสาร" />
          <Metric label="หักกลบหนี้เก่า / ภาษี" value={formatMoney(data.total_debt + data.total_vat)} unit="บาท" note={`หักกลบ ${formatMoney(data.total_debt)} · ภาษี ${formatMoney(data.total_vat)}`} />
          <Metric
            label="งวดที่ตัดหนี้แล้ว"
            value={data.settled_count}
            unit={`จาก ${data.total_batches || batchGroups.length} งวด`}
            note={`มี STM รอตัดหนี้ ${data.imported_count} · ยังไม่มี STM ${data.unimported_count} · รวม ${data.total_records} รายการย่อย`}
          />
        </Metrics>
      )}

      <ArTabs
        sub
        label="ส่วนของการกระทบยอดเงินโอน"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'transfers', label: `รายการโอนเงิน (${viewMode === 'batches' ? `${batchGroups.length} งวด` : `${filteredTransfers.length} รายการ`})` },
          { key: 'moph', label: `ผังบัญชี สป.สธ. (${data?.moph_accounts.length || 0})` },
          { key: 'alerts', label: `ยังไม่มี Statement (${data?.unimported_alerts.length || 0})` },
        ]}
      />

      {/* Tab 1: Transfers List */}
      {activeTab === 'transfers' && (
        <div className="smt-tab-content">
          <div className="wp-toolbar">
            <div className="wp-presets" role="group" aria-label="รูปแบบการแสดง">
              <button type="button" aria-pressed={viewMode === 'batches'} onClick={() => setViewMode('batches')} title="จัดกลุ่มตามงวดโอน (Batch) ตรงกับลำดับในเว็บ SMT e-Budget">
                ตามงวดโอน ({batchGroups.length})
              </button>
              <button type="button" aria-pressed={viewMode === 'items'} onClick={() => setViewMode('items')} title="แสดงรายการย่อยตามผังบัญชี สป.สธ. ทั้งหมด">
                ตามผังบัญชี ({filteredTransfers.length})
              </button>
            </div>
            <input
              type="text"
              aria-label="ค้นหางวด เลขที่เบิกจ่าย กองทุน หรือรหัสผังบัญชี"
              placeholder="ค้นหางวด / เลขที่เบิกจ่าย / กองทุน / รหัสผังบัญชี"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <select aria-label="สถานะการกระทบยอด" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)}>
              <option value="all">สถานะทั้งหมด</option>
              <option value="unimported">ยังไม่มี Statement ({data?.unimported_count || 0})</option>
              <option value="stm_imported">มี STM รอตัดหนี้ ({data?.imported_count || 0})</option>
              <option value="settled">ตัดหนี้แล้ว ({data?.settled_count || 0})</option>
            </select>
            <select aria-label="หมวดผังบัญชี" value={mophFilter} onChange={(e) => setMophFilter(e.target.value)}>
              <option value="all">ผังบัญชีทุกหมวด</option>
              <option value="1">หมวด 1 (ลูกหนี้ 1102...)</option>
              <option value="4">หมวด 4 (รายได้ 4301...)</option>
            </select>
          </div>

          {loading ? (
            <div className="smt-loading">กำลังโหลดข้อมูล...</div>
          ) : totalItems === 0 ? (
            <div className="smt-empty">
              {data?.total_records === 0
                ? 'ยังไม่มีข้อมูลการโอนเงินในระบบ กดปุ่ม "ดึงข้อมูลจาก SMT"'
                : 'ไม่พบรายการที่ตรงกับเงื่อนไขการค้นหา'}
            </div>
          ) : (
            <div className="smt-table-wrapper">
              {viewMode === 'batches' ? (
                /* BATCH VIEW (Matches SMT Website 312 Rows) */
                <table className="smt-table">
                  <thead>
                    <tr>
                      <th>ลำดับ</th>
                      <th>วันที่โอน</th>
                      <th>Batch</th>
                      <th>งวด/เลขที่เบิกจ่าย</th>
                      <th>กองทุน</th>
                      <th>ผังบัญชี สป.สธ.</th>
                      <th className="text-right">ยอดจัดสรร</th>
                      <th className="text-right">ชะลอโอน</th>
                      <th className="text-right">หักกลบ</th>
                      <th className="text-right">เงินโอนเข้าบัญชี</th>
                      <th>สถานะกระทบยอด</th>
                      <th className="text-center">รายการย่อย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedBatchGroups.map((b, idx) => {
                      const rowNum = pageSize === 0 ? idx + 1 : (page - 1) * pageSize + idx + 1;
                      const isExpanded = expandedBatches.has(b.batchKey);
                      return (
                        <React.Fragment key={b.batchKey}>
                          <tr>
                            <td>{rowNum}</td>
                            <td>{b.run_date}</td>
                            <td><span className="badge-code">{b.batch_no}</span></td>
                            <td>
                              <strong className="text-doc">{b.ref_doc_summary}</strong>
                            </td>
                            <td>
                              <div>{b.funds_summary}</div>
                              {b.bank_name && <small className="text-muted">{b.bank_name}</small>}
                            </td>
                            <td>
                              <span className="moph-id">{b.moph_summary}</span>
                            </td>
                            <td className="text-right">{formatMoney(b.total_amount)}</td>
                            <td className="text-right">{b.total_wait > 0 ? formatMoney(b.total_wait) : '-'}</td>
                            <td className="text-right">{b.total_debt > 0 ? formatMoney(b.total_debt) : '-'}</td>
                            <td className="text-right font-bold">{formatMoney(b.total_net)}</td>
                            <td>
                              {b.reconcile_status === 'settled' && (
                                <span className="wp-pill is-success">ตัดหนี้ครบ</span>
                              )}
                              {b.reconcile_status === 'stm_imported' && (
                                <span className="wp-pill is-info">มี STM ครบ</span>
                              )}
                              {b.reconcile_status === 'unimported' && (
                                <span className="wp-pill is-warning">รอ STM</span>
                              )}
                            </td>
                            <td className="text-center">
                              <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                                {onUseForSettlement && (
                                  <button
                                    type="button"
                                    className="wp-button is-small"
                                    onClick={() => {
                                      const firstMatched = b.items.find((it) => it.matched_statement_file)?.matched_statement_file || null;
                                      onUseForSettlement({
                                        batchNo: b.batch_no,
                                        transferDate: b.posting_date || b.run_date,
                                        bankName: b.bank_name,
                                        refDocSummary: b.ref_doc_summary,
                                        fundsSummary: b.funds_summary,
                                        totalNet: b.total_net,
                                        matchedStatementFile: firstMatched,
                                      });
                                    }}
                                    title="ดึงวันที่โอน เลขงวด และยอดโอนไปกรอกในใบสำคัญตัดลูกหนี้ STM"
                                  >
                                    นำไปกรอกใบสำคัญ
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="wp-button is-small"
                                  aria-expanded={isExpanded}
                                  aria-label={`รายการย่อยของงวด ${b.batch_no}`}
                                  onClick={() => toggleExpandBatch(b.batchKey)}
                                  title="คลิกเพื่อดูรายการย่อยตามกองทุน/ผังบัญชี"
                                >
                                  {isExpanded ? 'ซ่อน' : `ดูย่อย (${b.items.length})`}
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="smt-expanded-row">
                              <td colSpan={12} style={{ background: '#f8fafc', padding: '0.75rem 1.25rem' }}>
                                <table className="smt-subtable">
                                  <thead>
                                    <tr>
                                      <th>#</th>
                                      <th>งวด/เลขที่เบิกจ่าย</th>
                                      <th>กองทุน</th>
                                      <th>กองทุนย่อย</th>
                                      <th>ผังบัญชี สป.สธ.</th>
                                      <th className="text-right">ยอดจัดสรร</th>
                                      <th className="text-right">ชะลอโอน</th>
                                      <th className="text-right">หักกลบ</th>
                                      <th className="text-right">เงินโอนเข้าบัญชี</th>
                                      <th>สถานะ</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {b.items.map((sub, sIdx) => (
                                      <tr key={sub.id || sIdx}>
                                        <td>{sIdx + 1}</td>
                                        <td><strong className="text-doc">{sub.ref_doc_no}</strong></td>
                                        <td>{sub.fund_name}</td>
                                        <td>{sub.efund_desc || sub.fund_descr || '-'}</td>
                                        <td>
                                          {sub.moph_id ? (
                                            <span className="moph-id">
                                              {sub.moph_id} - {sub.moph_desc}
                                            </span>
                                          ) : '-'}
                                        </td>
                                        <td className="text-right">{formatMoney(sub.amount)}</td>
                                        <td className="text-right">{sub.wait_amount > 0 ? formatMoney(sub.wait_amount) : '-'}</td>
                                        <td className="text-right">{sub.debt_amount > 0 ? formatMoney(sub.debt_amount) : '-'}</td>
                                        <td className="text-right font-bold">{formatMoney(sub.net_total)}</td>
                                        <td>
                                          {sub.reconcile_status === 'settled' && <span className="wp-pill is-success">ตัดหนี้แล้ว</span>}
                                          {sub.reconcile_status === 'stm_imported' && <span className="wp-pill is-info">มี STM</span>}
                                          {sub.reconcile_status === 'unimported' && <span className="wp-pill is-warning">รอ STM</span>}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                /* ITEMS VIEW (Shows all 776 detailed accounts) */
                <table className="smt-table">
                  <thead>
                    <tr>
                      <th>ลำดับ</th>
                      <th>วันที่โอน</th>
                      <th>Batch</th>
                      <th>งวด/เลขที่เบิกจ่าย</th>
                      <th>กองทุน</th>
                      <th>ผังบัญชี สป.สธ.</th>
                      <th className="text-right">ยอดจัดสรร</th>
                      <th className="text-right">ชะลอโอน</th>
                      <th className="text-right">หักกลบ</th>
                      <th className="text-right">เงินโอนเข้าบัญชี</th>
                      <th>ธนาคาร</th>
                      <th>สถานะกระทบยอด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedTransfers.map((t, idx) => {
                      const rowNum = pageSize === 0 ? idx + 1 : (page - 1) * pageSize + idx + 1;
                      return (
                        <tr key={t.id || idx}>
                          <td>{rowNum}</td>
                          <td>{t.run_date}</td>
                          <td><span className="badge-code">{t.batch_no}</span></td>
                          <td>
                            <strong className="text-doc">{t.ref_doc_no}</strong>
                          </td>
                          <td>
                            <div>{t.fund_name}</div>
                            {t.efund_desc && <small className="text-muted">{t.efund_desc}</small>}
                          </td>
                          <td>
                            {t.moph_id ? (
                              <div className="moph-pill">
                                <span className="moph-id">{t.moph_id}</span>
                                <span className="moph-desc">{t.moph_desc}</span>
                              </div>
                            ) : (
                              <span className="text-muted">-</span>
                            )}
                          </td>
                          <td className="text-right">{formatMoney(t.amount)}</td>
                          <td className="text-right">{t.wait_amount > 0 ? formatMoney(t.wait_amount) : '-'}</td>
                          <td className="text-right">{t.debt_amount > 0 ? formatMoney(t.debt_amount) : '-'}</td>
                          <td className="text-right font-bold">{formatMoney(t.net_total)}</td>
                          <td><small>{t.bank_name || '-'}</small></td>
                          <td>
                            {t.reconcile_status === 'settled' && (
                              <span className="wp-pill is-success">ตัดหนี้แล้ว</span>
                            )}
                            {t.reconcile_status === 'stm_imported' && (
                              <span className="wp-pill is-info" title={t.matched_statement_file || ''}>
                                พบ STM แล้ว
                              </span>
                            )}
                            {t.reconcile_status === 'unimported' && (
                              <span className="wp-pill is-warning">รอ Statement</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {/* Dynamic Pagination Bar */}
              <div className="smt-pagination-bar">
                <div>
                  แสดง {totalItems === 0 ? 0 : (page - 1) * (pageSize || totalItems) + 1} -{' '}
                  {pageSize === 0 ? totalItems : Math.min(page * pageSize, totalItems)} จากทั้งหมด{' '}
                  <strong>{totalItems}</strong> {viewMode === 'batches' ? 'งวดการโอน' : 'รายการ'}
                </div>

                <div className="smt-page-controls">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>แสดงหน้าละ:</span>
                    <select
                      className="smt-page-size-select"
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                    >
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={200}>200</option>
                      <option value={0}>ทั้งหมด ({totalItems})</option>
                    </select>
                  </label>

                  {pageSize > 0 && totalPages > 1 && (
                    <>
                      <button
                        type="button"
                        className="wp-button is-small"
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={page <= 1}
                      >
                        ก่อนหน้า
                      </button>
                      <span>
                        หน้า <strong>{page}</strong> / {totalPages}
                      </span>
                      <button
                        type="button"
                        className="wp-button is-small"
                        onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                        disabled={page >= totalPages}
                      >
                        ถัดไป
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: MOPH Accounting Summary */}
      {activeTab === 'moph' && (
        <div className="smt-tab-content">
          <div className="smt-accounting-guide">
            <h3>สรุปการลงบัญชีตามผังมาตรฐาน สป.สธ. สำหรับงบประมาณปี {selectedYear}</h3>
            <p>
              รหัสขึ้นต้นด้วย <strong>หมวด 1</strong> คือสินทรัพย์/ลูกหนี้ (Accounts Receivable) และ{' '}
              <strong>หมวด 4</strong> คือรายได้ (Revenues) สามารถนำยอดรวมด้านล่างไปประกอบการทำใบสำคัญรายวันทั่วไป (JV)
            </p>
          </div>

          <div className="smt-table-wrapper">
            <table className="smt-table">
              <thead>
                <tr>
                  <th>รหัสผังบัญชี</th>
                  <th>ชื่อผังบัญชี สป.สธ.</th>
                  <th>หมวดบัญชี</th>
                  <th className="text-center">จำนวนงวด</th>
                  <th className="text-right">ยอดจัดสรร (฿)</th>
                  <th className="text-right">ชะลอโอน (฿)</th>
                  <th className="text-right">หักกลบ (฿)</th>
                  <th className="text-right">เงินโอนเข้าจริง (Dr. ธนาคาร)</th>
                </tr>
              </thead>
              <tbody>
                {data?.moph_accounts.map((m) => (
                  <tr key={m.moph_id}>
                    <td>
                      <span className="badge-code font-bold">{m.moph_id || '9999999999.999'}</span>
                    </td>
                    <td>{m.moph_desc || 'ไม่ระบุคำอธิบาย'}</td>
                    <td>
                      {m.account_type === 'receivable_1' ? (
                        <span className="wp-pill">หมวด 1 (ลูกหนี้)</span>
                      ) : m.account_type === 'revenue_4' ? (
                        <span className="wp-pill">หมวด 4 (รายได้)</span>
                      ) : (
                        <span className="wp-pill">อื่นๆ</span>
                      )}
                    </td>
                    <td className="text-center">{m.record_count}</td>
                    <td className="text-right">{formatMoney(m.sum_amount)}</td>
                    <td className="text-right">{m.sum_wait > 0 ? formatMoney(m.sum_wait) : '-'}</td>
                    <td className="text-right">{m.sum_debt > 0 ? formatMoney(m.sum_debt) : '-'}</td>
                    <td className="text-right font-bold">{formatMoney(m.sum_net_total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="smt-total-row">
                  <td colSpan={3}><strong>รวมทั้งสิ้น</strong></td>
                  <td className="text-center"><strong>{data?.total_records}</strong></td>
                  <td className="text-right"><strong>{formatMoney(data?.total_amount || 0)}</strong></td>
                  <td className="text-right"><strong>{formatMoney(data?.total_wait || 0)}</strong></td>
                  <td className="text-right"><strong>{formatMoney(data?.total_debt || 0)}</strong></td>
                  <td className="text-right font-bold"><strong>{formatMoney(data?.total_net || 0)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Missing Statements Alerts */}
      {activeTab === 'alerts' && (
        <div className="smt-tab-content">
          <div className="smt-alerts-intro">
            <h3>งวด/เลขที่เบิกจ่าย ที่โอนเงินแล้วแต่ยังไม่ได้นำเข้า Statement ({data?.unimported_alerts.length || 0} งวด)</h3>
            <p>
              รายการเหล่านี้มียอดเงินโอนเข้าบัญชีธนาคารของโรงพยาบาลจริงจากระบบ SMT แล้ว
              แต่ระบบยังไม่พบไฟล์ Statement รายเคส กรุณาดาวน์โหลดไฟล์ STM จากโปรแกรม e-Claim / NHSO แล้วนำเข้าที่หน้า{' '}
              <strong>"นำเข้า REP / STM"</strong> เพื่อให้ระบบตัดลูกหนี้รายบุคคลได้ถูกต้อง
            </p>
          </div>

          <div className="smt-table-wrapper">
            <table className="smt-table">
              <thead>
                <tr>
                  <th>ลำดับ</th>
                  <th>วันที่โอน</th>
                  <th>Batch</th>
                  <th>งวด/เลขที่เบิกจ่าย (Ref Doc No.)</th>
                  <th>กองทุน</th>
                  <th>ผังบัญชี สป.สธ.</th>
                  <th className="text-right">เงินโอนเข้าจริง (฿)</th>
                  <th className="text-right">ชะลอโอน (฿)</th>
                  <th className="text-right">หักกลบ (฿)</th>
                </tr>
              </thead>
              <tbody>
                {data?.unimported_alerts.slice(0, 100).map((a, idx) => (
                  <tr key={idx}>
                    <td>{idx + 1}</td>
                    <td>{a.run_date}</td>
                    <td><span className="badge-code">{a.batch_no}</span></td>
                    <td>
                      <strong>{a.ref_doc_no}</strong>
                    </td>
                    <td>{a.fund_name}</td>
                    <td>
                      <small>{a.moph_id} {a.moph_desc}</small>
                    </td>
                    <td className="text-right font-bold">{formatMoney(a.net_total)}</td>
                    <td className="text-right">{a.wait_amount > 0 ? formatMoney(a.wait_amount) : '-'}</td>
                    <td className="text-right">{a.debt_amount > 0 ? formatMoney(a.debt_amount) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {smtModalOpen && (
        <ModalDialog className="smt-dialog" labelledBy="smt-auto-title" closeOnBackdrop={false} onClose={() => void closeSmtAutoModal()}>
          <div className="smt-dialog-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 id="smt-auto-title">ดาวน์โหลดรายตัวจาก SMT ผ่าน ThaID ปีงบ {selectedYear}</h2>
              <button type="button" className="wp-button" onClick={() => void closeSmtAutoModal()}>ปิด</button>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
              <span className="wp-pill is-info">
                สถานะ: {smtSession?.phase === 'ready' ? 'ยืนยัน ThaID สำเร็จ พร้อมดาวน์โหลด' : smtSession?.phase === 'downloading' ? 'กำลังดาวน์โหลดและนำเข้า...' : smtSession?.phase === 'done' ? 'เสร็จสิ้น' : 'รอยืนยันตัวตน ThaID'}
              </span>
              {smtSession?.progress && smtSession.progress.totalBatches > 0 && (
                <span className="wp-pill">
                  งวด: {smtSession.progress.processedBatches}/{smtSession.progress.totalBatches} | ไฟล์: {smtSession.progress.downloadedFiles} | นำเข้า: {smtSession.progress.importedRows.toLocaleString()} รายการ
                </span>
              )}
              <button
                type="button"
                className="wp-button is-primary"
                disabled={smtBusy || (smtSession?.phase !== 'ready' && smtSession?.phase !== 'done')}
                onClick={() => void handleStartSmtDownload()}
              >
                {smtSession?.phase === 'downloading' ? 'กำลังดาวน์โหลด...' : `เริ่มดาวน์โหลด & นำเข้างวดที่รอ STM (${data?.unimported_count || 0})`}
              </button>
            </div>

            {smtSession?.error && (
              <Notice tone="danger" title={smtSession.error} />
            )}

            <div className="smt-dialog-cols">
              <div style={{ border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden', background: '#0f172a', minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {smtSession?.screenshotBase64 ? (
                  <img
                    src={`data:image/png;base64,${smtSession.screenshotBase64}`}
                    alt="ภาพหน้าเว็บ SMT ที่กำลังเปิดอยู่"
                    onClick={handleSmtPreviewClick}
                    style={{ width: '100%', height: 'auto', cursor: 'pointer', display: 'block' }}
                    title="คลิกบนหน้าจอเพื่อกดปุ่มในหน้าเว็บ SMT"
                  />
                ) : (
                  <span style={{ color: '#cbd5e1' }}>กำลังเปิดหน้าต่าง SMT...</span>
                )}
              </div>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, background: '#f8fafc', maxHeight: 420, overflowY: 'auto', fontSize: 12 }}>
                <strong style={{ display: 'block', marginBottom: 6 }}>บันทึกการทำงาน:</strong>
                {(!smtSession?.logs || smtSession.logs.length === 0) ? (
                  <div style={{ color: 'var(--text-muted)' }}>สแกน QR Code ThaID หรือกดปุ่มเข้าสู่ระบบบนภาพด้านซ้าย</div>
                ) : (
                  smtSession.logs.map((l, idx) => (
                    <div key={idx} style={{ marginBottom: 4, color: l.level === 'error' ? '#b91c1c' : l.level === 'success' ? '#15803d' : l.level === 'warn' ? '#b45309' : '#334155' }}>
                      <span style={{ color: 'var(--text-muted)' }}>[{l.time}]</span> {l.text}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};

export default SmtBudgetReconcilePage;
