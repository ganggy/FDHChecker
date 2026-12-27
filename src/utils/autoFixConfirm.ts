const AUTO_FIX_LABELS: Record<string, string> = {
    LINK_AUTHEN: 'ผูก Authen Code ที่พบแล้ว',
    REMOVE_NUMERIC_DX: 'ลบรหัสวินิจฉัยที่ขึ้นต้นด้วยตัวเลข',
    SET_PRIMARY_DX: 'ตั้งรหัสที่มีอยู่รหัสแรกเป็นโรคหลัก',
    ADD_DENTAL_EXAM: 'เพิ่มบันทึกตรวจช่องปาก (dtmain)',
};

/** การแก้ Auto เขียนลง HOSxP ทันที จึงบอกจำนวนและสิ่งที่พบให้ผู้ใช้ยืนยันก่อนทุกครั้ง */
export const confirmAutoFix = (visits: Array<{ vn: string; an?: string; auto_fix_actions?: string[] }>, scope: string) => {
    const counts = new Map<string, number>();
    visits.forEach((visit) => new Set(visit.auto_fix_actions).forEach((action) => counts.set(action, (counts.get(action) || 0) + 1)));
    const found = Array.from(counts, ([action, count]) => `• ${AUTO_FIX_LABELS[action] || action}: ${count} รายการ`).join('\n');
    const target = visits.length === 1 ? (visits[0].vn ? `VN ${visits[0].vn}` : `AN ${visits[0].an || '-'}`) : `${visits.length} รายการ${scope}`;
    return window.confirm(`แก้ข้อมูลใน HOSxP จริง: ${target}\n\n${found}\n\nระบบจะแก้ทุกเรื่องที่ตรวจพบในแต่ละรายการ อาจลบหรือเปลี่ยนลำดับรหัสวินิจฉัยเดิม แต่ไม่เพิ่มรหัสใหม่ และไม่มีปุ่มย้อนกลับ\nยืนยันหรือไม่?`);
};
