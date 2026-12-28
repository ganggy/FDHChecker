/** สถานะ MOPH ที่ส่งออกไปแล้วแต่ยังไม่ทราบผล ตรงกับ mophclaim_send.flag */
const MOPH_UNKNOWN_FLAG = 'U';

export const isMophUnknown = (flag?: string | null) => String(flag || '').trim().toUpperCase() === MOPH_UNKNOWN_FLAG;

export const MOPH_UNKNOWN_LABEL = 'ไม่ทราบผล';
export const MOPH_CHECK_FIRST_MESSAGE = 'รายการที่ไม่ทราบผลต้องกดตรวจสอบสถานะก่อนส่งซ้ำ';

export interface MophActionOutcome {
  outcome?: string;
  flag?: string;
  message?: string;
  transaction_uid?: string;
}

/** นำผลรายแถวมาปรับสถานะในตาราง รายการที่ตรวจแล้วส่งใหม่ได้ต้องกลับเป็นยังไม่ส่ง */
export const mergeMophResult = <T extends { moph?: string | null; transaction_uid?: string | null; note?: string | null }>(
  row: T,
  result: MophActionOutcome,
): T => ({
  ...row,
  moph: result.outcome === 'resendable' ? '' : result.flag || row.moph,
  transaction_uid: result.transaction_uid || row.transaction_uid,
  note: result.message || row.note,
});

/** ตรวจไม่สำเร็จให้คงการเลือกไว้เพื่อกดตรวจอีกครั้งได้ */
export const shouldDeselectMophRow = (result: MophActionOutcome) =>
  Boolean(String(result.flag || '').trim()) && result.outcome !== 'failed';

export const summarizeMophResults = (actionLabel: string, results: MophActionOutcome[]) => {
  const count = (test: (result: MophActionOutcome) => boolean) => results.filter(test).length;
  const text = (value: number) => value.toLocaleString('th-TH');
  const saved = count((result) => result.outcome === 'saved');
  const unknown = count((result) => result.outcome === 'unknown' || (result.outcome === 'failed' && isMophUnknown(result.flag)));
  const resendable = count((result) => result.outcome === 'resendable');
  const others = results.length - saved - unknown - resendable;
  return {
    notice: [
      `${actionLabel}: บันทึกสถานะ ${text(saved)} จาก ${text(results.length)} รายการ`,
      resendable > 0 ? `ตรวจแล้วส่งใหม่ได้ ${text(resendable)} รายการ` : '',
      others > 0 ? `ไม่สำเร็จหรือข้าม ${text(others)} รายการ ดูเหตุผลในช่องหมายเหตุ` : '',
    ].filter(Boolean).join(' · '),
    warning: unknown > 0 ? `ไม่ทราบผล ${text(unknown)} รายการ เพราะไม่ได้คำตอบจาก MOPH ${MOPH_CHECK_FIRST_MESSAGE}` : '',
  };
};
