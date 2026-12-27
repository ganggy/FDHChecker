import { useState, useEffect, useCallback } from 'react';
import { ModalDialog } from '../components/ModalDialog';
import { DateRangePicker, Field, Notice, Pill, WorkHead } from '../components/WorkPage';
import { formatLocalDateDaysAgo, formatLocalDateInput } from '../utils/dateUtils';
import { formatThaiShortDate } from '../utils/thaiDate';

type QueueTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const QUEUE_STATUSES: Array<{ value: string; label: string; tone: QueueTone }> = [
  { value: 'pending_mr', label: 'รอแก้เวชระเบียน', tone: 'warning' },
  { value: 'pending_authen', label: 'รอ Authen Code', tone: 'warning' },
  { value: 'pending_icd', label: 'รอ ICD/ICD9', tone: 'warning' },
  { value: 'pending_finance', label: 'รอการเงิน', tone: 'warning' },
  { value: 'ready', label: 'พร้อมส่ง', tone: 'success' },
  { value: 'sent', label: 'ส่งแล้ว', tone: 'info' },
  { value: 'rejected', label: 'ตีกลับ', tone: 'danger' },
];

const statusTone = (status: string): QueueTone =>
  QUEUE_STATUSES.find((s) => s.value === status)?.tone || 'neutral';
const statusLabel = (status: string) =>
  QUEUE_STATUSES.find((s) => s.value === status)?.label || status;

interface QueueItem {
  id?: number;
  vn: string;
  hn?: string;
  patient_name?: string;
  fund?: string;
  service_date?: string;
  queue_status: string;
  assigned_to?: string;
  notes?: string;
  updated_at?: string;
}

interface EligibleVisitImportRow {
  vn?: string;
  vstId?: string;
  hn?: string;
  patient_name?: string;
  patientName?: string;
  maininscl?: string;
  fund?: string;
  vstdate?: string;
  serviceDate?: string;
  isBillable?: boolean;
  status?: string;
}

export default function WorkQueuePage() {
  const [startDate, setStartDate] = useState(() => formatLocalDateDaysAgo(14));
  const [endDate, setEndDate] = useState(() => formatLocalDateInput());
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [items, setItems] = useState<QueueItem[]>([]);

  // edit modal state
  const [editItem, setEditItem] = useState<QueueItem | null>(null);
  const [editStatus, setEditStatus] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editAssigned, setEditAssigned] = useState('');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (search.trim()) params.set('search', search.trim());
      params.set('limit', '500');
      const resp = await fetch(`/api/work-queue?${params}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      setItems(Array.isArray(json.data) ? json.data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, statusFilter, search]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleImportFromEligible = async () => {
    if (!startDate || !endDate) return;
    setSaving('import');
    setError('');
    try {
      // Load eligible visits
      const params = new URLSearchParams({ startDate, endDate, limit: '500' });
      const resp = await fetch(`/api/hosxp/eligible-visits?${params}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const visits: EligibleVisitImportRow[] = Array.isArray(json) ? json : json.data || [];
      const workflowItems = visits.filter((item) => item.isBillable !== false && item.status !== 'rejected');

      if (workflowItems.length === 0) {
        throw new Error('ไม่พบรายการที่เข้า workflow สำหรับช่วงวันที่ที่เลือก');
      }

      // Bulk add to queue
      const bulkResp = await fetch('/api/work-queue/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: workflowItems }),
      });
      if (!bulkResp.ok) throw new Error(`HTTP ${bulkResp.status}`);
      const result = await bulkResp.json() as { success?: boolean; count?: number; error?: string };
      if (!result.success) throw new Error(result.error || 'เพิ่ม Work Queue ไม่สำเร็จ');
      alert(`เพิ่ม ${result.count} รายการเข้า Work Queue แล้ว`);
      await loadQueue();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'นำเข้าข้อมูลไม่สำเร็จ');
    } finally {
      setSaving(null);
    }
  };

  const handleEditOpen = (item: QueueItem) => {
    setError('');
    setEditItem(item);
    setEditStatus(item.queue_status);
    setEditNotes(item.notes || '');
    setEditAssigned(item.assigned_to || '');
  };

  const handleEditSave = async () => {
    if (!editItem) return;
    setSaving(editItem.vn);
    try {
      const resp = await fetch(`/api/work-queue/${encodeURIComponent(editItem.vn)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queueStatus: editStatus, notes: editNotes, assignedTo: editAssigned }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const result = await resp.json() as { success?: boolean; error?: string };
      if (!result.success) throw new Error(result.error || 'บันทึกไม่สำเร็จ');
      setItems((prev) =>
        prev.map((i) =>
          i.vn === editItem.vn ? { ...i, queue_status: editStatus, notes: editNotes, assigned_to: editAssigned } : i
        )
      );
      setEditItem(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(null);
    }
  };

  const countOf = (status: string) => items.filter((item) => item.queue_status === status).length;

  return (
    <div className="page-container wp">
      <WorkHead title="คิวงาน (Work Queue)" subtitle="ติดตามงานค้างราย VN ตามทีมที่รับผิดชอบ และบันทึกหมายเหตุได้จากตาราง">
        <button
          type="button"
          className="wp-button"
          onClick={handleImportFromEligible}
          disabled={saving === 'import'}
          title="ดึง visit จากช่วงวันที่ที่เลือกมาเพิ่มในคิว"
        >
          {saving === 'import' ? 'กำลังนำเข้า...' : 'นำเข้าจาก Eligible Visits'}
        </button>
      </WorkHead>

      <div className="wp-panel">
        <div className="wp-toolbar">
          <DateRangePicker startDate={startDate} endDate={endDate} onChange={(range) => { setStartDate(range.startDate); setEndDate(range.endDate); }} />
          <div className="wp-actions">
            <button type="button" className="wp-button is-primary" onClick={loadQueue} disabled={loading}>
              {loading ? 'กำลังโหลด...' : 'โหลดใหม่'}
            </button>
          </div>
        </div>
        <div className="wp-filters">
          <Field label="ค้นหา VN / HN / ชื่อ">
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
        </div>
      </div>

      {error && !editItem && <Notice tone="danger" title="ทำรายการไม่สำเร็จ" detail={error} />}

      <div className="wp-panel">
        <div className="wp-tabs" role="group" aria-label="สถานะงาน">
          {[{ value: 'all', label: 'ทั้งหมด', tone: 'neutral' as QueueTone }, ...QUEUE_STATUSES].map((status) => (
            <button
              key={status.value}
              type="button"
              className={`is-${status.tone}`}
              aria-pressed={statusFilter === status.value}
              onClick={() => setStatusFilter(statusFilter === status.value ? 'all' : status.value)}
            >
              <span>{status.label}</span>
              {/* เมื่อกรองอยู่ เซิร์ฟเวอร์ส่งมาเฉพาะสถานะนั้น จึงไม่รู้จำนวนของสถานะอื่น */}
              <strong>
                {statusFilter === status.value
                  ? items.length.toLocaleString()
                  : statusFilter === 'all' ? countOf(status.value).toLocaleString() : '–'}
              </strong>
            </button>
          ))}
        </div>
        <div className="wp-listbar">
          <div>แสดง <strong>{items.length.toLocaleString()}</strong> รายการ{items.length >= 500 && ' (สูงสุด 500 รายการ ลองย่อช่วงวันที่)'}</div>
        </div>
        {items.length === 0 ? (
          <div className="wp-empty">{loading ? 'กำลังโหลด...' : 'ไม่พบงานในช่วงวันที่และสถานะนี้'}</div>
        ) : (
          <div className="wp-table-wrap">
            <table className="wp-table">
              <thead>
                <tr>
                  <th>VN / HN</th>
                  <th>ผู้ป่วย / สิทธิ์</th>
                  <th>วันที่บริการ</th>
                  <th>สถานะ</th>
                  <th>ผู้รับผิดชอบ</th>
                  <th>หมายเหตุ</th>
                  <th>อัปเดต</th>
                  <th aria-label="จัดการ" />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.vn}>
                    <td data-label="VN / HN" className="is-nowrap"><span className="wp-code">{item.vn}</span><small>HN {item.hn || '-'}</small></td>
                    <td data-label="ผู้ป่วย / สิทธิ์" className="is-name"><span>{item.patient_name || '-'}</span><small>{item.fund || '-'}</small></td>
                    <td data-label="วันที่บริการ" className="is-nowrap"><span>{item.service_date ? formatThaiShortDate(item.service_date.slice(0, 10)) : '-'}</span></td>
                    <td data-label="สถานะ"><Pill tone={statusTone(item.queue_status)}>{statusLabel(item.queue_status)}</Pill></td>
                    <td data-label="ผู้รับผิดชอบ"><span>{item.assigned_to || '-'}</span></td>
                    <td data-label="หมายเหตุ" className="is-wide"><span>{item.notes || '-'}</span></td>
                    <td data-label="อัปเดต" className="is-nowrap"><span className="wp-number">{item.updated_at ? new Date(item.updated_at).toLocaleDateString('th-TH') : '-'}</span></td>
                    <td>
                      <button type="button" className="wp-button is-small" aria-label={`แก้ไข VN ${item.vn}`} onClick={() => handleEditOpen(item)} disabled={saving === item.vn}>แก้ไข</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editItem && (
        <ModalDialog className="workflow-modal-backdrop" labelledBy="queue-edit-title" onClose={() => setEditItem(null)}>
          <div className="workflow-modal">
            <div className="workflow-modal__header">
              <h2 className="workflow-modal__title" id="queue-edit-title">แก้ไขสถานะ VN {editItem.vn}</h2>
            </div>
            <div className="workflow-modal__body wp">
              {error && <Notice tone="danger" title="บันทึกไม่สำเร็จ" detail={error} />}
              <Field label="สถานะ">
                <select value={editStatus} onChange={(event) => setEditStatus(event.target.value)}>
                  {QUEUE_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                </select>
              </Field>
              <Field label="ผู้รับผิดชอบ">
                <input type="text" value={editAssigned} onChange={(event) => setEditAssigned(event.target.value)} placeholder="ชื่อหรือแผนก" />
              </Field>
              <Field label="หมายเหตุ">
                <textarea rows={3} value={editNotes} onChange={(event) => setEditNotes(event.target.value)} />
              </Field>
              <div className="workflow-modal__actions">
                <button type="button" className="wp-button" onClick={() => setEditItem(null)}>ยกเลิก</button>
                <button type="button" className="wp-button is-primary" onClick={handleEditSave} disabled={saving === editItem.vn}>
                  {saving === editItem.vn ? 'กำลังบันทึก...' : 'บันทึก'}
                </button>
              </div>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
