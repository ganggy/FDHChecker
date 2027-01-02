/** อายุเป็นข้อความ เช่น "45 ปี" ได้ผลเท่ากับฟังก์ชัน thaiage ของ HOSxP แต่ไม่ต้องมีฟังก์ชันหรือสิทธิ์ EXECUTE ในฐาน */
export const thaiAgeSql = (birthday: string, onDate: string) => {
  const from = `LEAST(${birthday}, DATE(${onDate}))`;
  const to = `GREATEST(${birthday}, DATE(${onDate}))`;
  const months = `TIMESTAMPDIFF(MONTH, ${from}, ${to})`;
  return `CONCAT(IF(${birthday} > DATE(${onDate}), '-', ''), CASE
    WHEN ${months} >= 12 THEN CONCAT(FLOOR(${months} / 12), ' ปี')
    WHEN ${months} > 0 THEN CONCAT(${months}, ' เดือน')
    ELSE CONCAT(DATEDIFF(${to}, ${from}), ' วัน')
  END)`;
};
