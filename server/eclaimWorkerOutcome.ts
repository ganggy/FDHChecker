/**
 * Pure rules that decide how a background e-Claim sync is reported, so a run
 * that lost its login or missed files is never shown as a clean success.
 */

export const DEFAULT_ECLAIM_WORKER_MAX_PAGES = 50;
const MAX_ECLAIM_WORKER_PAGES = 500;

export const resolveEclaimWorkerMaxPages = (requested: unknown): number => {
  const pages = Number(requested);
  return Number.isInteger(pages) && pages > 0
    ? Math.min(pages, MAX_ECLAIM_WORKER_PAGES)
    : DEFAULT_ECLAIM_WORKER_MAX_PAGES;
};

export interface EclaimPageSnapshot {
  url: string;
  title: string;
  bodyText: string;
  hasLoginForm: boolean;
}

/**
 * True only for real login/SSO pages. A "no permission" page for a single menu is
 * not a lost session, so it is deliberately not matched here.
 */
export const isEclaimLoginPage = (page: EclaimPageSnapshot): boolean => (
  /iam\.nhso\.go\.th|bora\.dopa\.go\.th|LoginSSOAction\.do|\/Client\/login(?:[/?#]|$)/i.test(page.url)
  || page.title.includes('ประกาศใช้งานระบบ SSO')
  || page.bodyText.includes('เข้าสู่ระบบผ่าน OSS สปสช')
  || page.hasLoginForm
);

export interface EclaimWorkerOutcomeInput {
  repRowsSeen: number;
  /** Rows whose status was understood: ready to download or still being processed. */
  repRowsRecognized: number;
  importedCount: number;
  skippedCount: number;
  errorCount: number;
  oldestRepDate: string;
  /** Reasons the run may have missed files, already worded for the user. */
  incompleteReasons: string[];
}

export const summarizeEclaimWorkerOutcome = (input: EclaimWorkerOutcomeInput): {
  phase: 'completed' | 'incomplete' | 'error';
  message: string;
} => {
  const counts = `นำเข้าใหม่ +${input.importedCount} ไฟล์ (ข้าม ${input.skippedCount} ไฟล์)`;
  if (input.repRowsSeen === 0) {
    return {
      phase: 'error',
      message: `อ่านรายการ REP จาก e-Claim ไม่ได้เลย — ${counts} กรุณาเชื่อมต่อ e-Claim ใหม่แล้วซิงค์อีกครั้ง`,
    };
  }

  const reasons = Array.from(new Set(input.incompleteReasons));
  if (input.repRowsRecognized === 0) {
    reasons.unshift(`พบ REP ${input.repRowsSeen} รายการ แต่อ่านสถานะหรือปุ่มดาวน์โหลดไม่ได้`);
  }
  if (input.errorCount > 0) reasons.unshift(`ไม่สำเร็จ ${input.errorCount} ไฟล์`);
  const reach = input.oldestRepDate ? ` · ตรวจ REP ย้อนถึง ${input.oldestRepDate}` : '';
  if (reasons.length > 0) {
    return { phase: 'incomplete', message: `ข้อมูลอาจไม่ครบ: ${reasons.join(' / ')} — ${counts}${reach}` };
  }
  return { phase: 'completed', message: `ซิงค์ข้อมูลเสร็จสิ้น ${counts}${reach}` };
};
