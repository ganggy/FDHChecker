import { useState } from 'react';
import { ArTabs } from '../components/ArPage';
import { StmZeroAuditPanel } from '../components/StmZeroAuditPanel';

export default function StmZeroAuditPage() {
  const [mode, setMode] = useState<'stm' | 'rep-sheet-zero'>('stm');

  return (
    <div className="wp ar-page">
      <ArTabs
        label="แหล่งข้อมูลที่ตรวจ"
        items={[{ key: 'stm', label: 'STM จ่าย 0' }, { key: 'rep-sheet-zero', label: 'REP Data Sheet 0' }]}
        value={mode}
        onChange={setMode}
      />
      {/* key ล้างผลค้นหาเดิมเมื่อสลับแหล่ง ไม่ให้แถว STM ค้างอยู่ใต้ปุ่มแก้ไขของ REP */}
      <StmZeroAuditPanel key={mode} mode={mode} />
    </div>
  );
}
