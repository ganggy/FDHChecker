import { useEffect, useState } from 'react';
import { formatThaiShortDate } from '../utils/thaiDate';
import { Notice } from './WorkPage';

type WalkinItem = { hos_guid: string; an: string; vn: string; hn: string; item_name: string; rxdate: string; sum_price: number };

const MAX_PER_DELETE = 1000;
const baht = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** แจ้งรายการ WALKIN ที่ค้างอยู่ของผู้ป่วยใน และลบออกจาก HOSxP เมื่อผู้ใช้ยืนยันเท่านั้น */
export const IpdWalkinNotice = ({ startDate, endDate, reloadKey, onDeleted }: {
  startDate: string;
  endDate: string;
  /** เปลี่ยนค่าเมื่อหน้าโหลดข้อมูลใหม่ เพื่อตรวจรายการซ้ำ */
  reloadKey: unknown;
  onDeleted: () => void;
}) => {
  const [items, setItems] = useState<WalkinItem[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    if (!startDate || !endDate) return;
    const controller = new AbortController();
    fetch(`/api/hosxp/ipd/walkin-items?${new URLSearchParams({ startDate, endDate })}`, { signal: controller.signal })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok || !json.success) throw new Error(json.error);
        setItems(json.data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setItems([]);
        setMessage({ tone: 'danger', text: error instanceof Error && error.message ? error.message : 'อ่านรายการ WALKIN ของผู้ป่วยในไม่สำเร็จ' });
      });
    return () => controller.abort();
  }, [startDate, endDate, reloadKey]);

  const batch = items.filter((item) => item.hos_guid).slice(0, MAX_PER_DELETE);
  const total = (rows: WalkinItem[]) => rows.reduce((sum, item) => sum + Number(item.sum_price || 0), 0);

  const handleDelete = async () => {
    if (!window.confirm([
      `ลบรายการ WALKIN ของผู้ป่วยใน ${batch.length.toLocaleString()} รายการ รวม ${baht(total(batch))} บาท ออกจาก HOSxP?`,
      '',
      'ระบบเก็บสำเนาไว้ แต่ไม่มีปุ่มกู้คืน ถ้าต้องการรายการกลับมา ต้องแจ้งผู้ดูแลระบบ',
    ].join('\n'))) return;
    setDeleting(true);
    setMessage(null);
    try {
      const response = await fetch('/api/hosxp/ipd/clean-walkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hosGuids: batch.map((item) => item.hos_guid) }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error);
      setMessage({ tone: 'success', text: `ลบรายการ WALKIN แล้ว ${Number(json.data.deletedCount).toLocaleString()} จาก ${batch.length.toLocaleString()} รายการ` });
      onDeleted();
    } catch (error) {
      setMessage({ tone: 'danger', text: error instanceof Error && error.message ? error.message : 'ลบรายการ WALKIN ไม่สำเร็จ' });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      {message && <Notice tone={message.tone} title={message.text} actions={<button type="button" className="wp-button is-small" onClick={() => setMessage(null)}>ปิด</button>} />}
      {items.length > 0 && (
        <Notice
          tone="warning"
          title={`พบรายการ WALKIN ของผู้ป่วยใน ${items.length.toLocaleString()} รายการ รวม ${baht(total(items))} บาท`}
          detail="WALKIN ใช้เบิกเฉพาะผู้ป่วยนอก แฟ้มส่งออก IPD ไม่ใส่รายการนี้ให้อยู่แล้ว ถ้าตรวจแล้วว่าบันทึกเกินมา จึงค่อยลบออกจาก HOSxP"
          actions={<button type="button" className="wp-button is-small" onClick={() => void handleDelete()} disabled={deleting || batch.length === 0}>{deleting ? 'กำลังลบ...' : `ลบ ${batch.length.toLocaleString()} รายการ`}</button>}
        >
          <details style={{ flexBasis: '100%' }}>
            <summary>ดูรายการ</summary>
            <div className="wp-table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
              <table className="wp-table">
                <thead><tr><th>AN / VN</th><th>HN</th><th>วันที่</th><th>รายการ</th><th>ราคา</th></tr></thead>
                <tbody>
                  {items.map((item, index) => (
                    <tr key={item.hos_guid || index}>
                      <td>{item.an || item.vn}</td><td>{item.hn}</td><td>{formatThaiShortDate(item.rxdate)}</td><td>{item.item_name}</td><td>{baht(Number(item.sum_price || 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Notice>
      )}
    </>
  );
};
