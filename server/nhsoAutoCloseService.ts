import { getUTFConnection, getAppSetting } from './db.js';
import { readHospitalIdentity } from './siteProfile.js';
import { isValidThaiCid, NHSO_CLOSE_UNKNOWN_SQL } from './nhsoClosePolicy.js';
import { codeInSql, getSiteCodes, SiteSetupRequiredError } from './siteCodes.js';
import { submitNhsoClosePrivileges } from './repositories/claims.repository.js';

export const NHSO_CLOSE_SETTINGS_KEY = 'nhso_close_settings';

export interface NhsoCloseConfig {
  environment?: 'prd' | 'uat';
  token?: string;
  apiBaseUrl?: string;
  sourceId?: string;
  claimServiceCode?: string;
  recorderPid?: string;
  maxDays?: number;
  autoCloseEnabled?: boolean;
  autoCloseDelayMinutes?: number;
  autoCloseIntervalMinutes?: number;
  autoCloseScope?: 'all' | 'dressing_injection_only';
}

export interface NhsoAutoCloseSummary {
  total: number;
  submitted: number;
  skipped: number;
  errors: number;
  timestamp: string;
  triggeredBy: 'scheduler' | 'manual' | 'startup';
}

export interface NhsoAutoCloseStatus {
  enabled: boolean;
  delayMinutes: number;
  intervalMinutes: number;
  scope: 'all' | 'dressing_injection_only';
  isRunning: boolean;
  isSchedulerActive: boolean;
  lastRunAt: string | null;
  lastSummary: NhsoAutoCloseSummary | null;
  lastError: string | null;
  todayCount: number;
}

// Runtime State
let schedulerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let isExecuting = false;
let lastRunAt: string | null = null;
let lastSummary: NhsoAutoCloseSummary | null = null;
let lastError: string | null = null;
let todayCount = 0;

const getTodayDateString = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());

let todayDate = getTodayDateString();

/**
 * ดึงรายการผู้ป่วยที่เข้าเกณฑ์ปิดสิทธิ์อัตโนมัติ:
 * 1. สถานะ = กลับบ้าน
 * 2. เป็นผู้ป่วยนอก (OPD: an IS NULL OR an = '')
 * 3. มีเลขประจำตัวประชาชน 13 หลัก
 * 4. ยังไม่มีการปิดสิทธิ์ (ยังไม่มี EP... หรือ nhso_status <> 'Y')
 * 5. เวลาจำหน่าย/การเงิน/ตรวจเสร็จ ผ่านไปแล้วเกิน delayMinutes (ค่าเริ่มต้น 20 นาที)
 * 6. ไม่ปิดซ้ำรายการที่ถูกยกเลิก (C) และเว้น 30 นาทีก่อนลองรายการที่ผิดพลาด (E) อีกครั้ง
 * 7. ไม่หยิบรายการที่ส่งไปแล้วแต่ไม่ทราบผล ต้องให้ผู้ใช้ตรวจสถานะกับ สปสช. ก่อน
 * 8. รองรับการคัดกรองหรือจัดลำดับเคสล้างแผล ฉีดยาต่อเนื่อง ที่ไม่ได้พบแพทย์ก่อนเป็นพิเศษ
 */
export const getNhsoAutoCloseCandidates = async (options: {
  delayMinutes: number;
  limit?: number;
  scope?: 'all' | 'dressing_injection_only';
}): Promise<Record<string, unknown>[]> => {
  const connection = await getUTFConnection();
  try {
    const delayMinutes = Math.max(1, Number(options.delayMinutes || 20));
    const limit = Math.max(1, Math.min(Number(options.limit || 50), 200));
    const scope = options.scope === 'dressing_injection_only' ? 'dressing_injection_only' : 'all';

    const dressingCondition = `
      AND (
        (
          EXISTS (
            SELECT 1 FROM ovstdiag od
            WHERE od.vn = o.vn
              AND (
                od.icd10 IN ('Z480', 'Z519', 'Z488', 'Z489', 'Z48.0', 'Z51.9', 'Z518', 'Z51.8', 'Z242', 'Z24.2', '9357', '9929')
                OR od.icd10 LIKE 'Z48%'
                OR od.icd10 LIKE 'Z51%'
              )
          )
          OR o.ovstist = '07'
        )
        AND (
          IFNULL((SELECT licenseno FROM doctor WHERE code = o.doctor), '') NOT LIKE 'ว%'
          OR o.doctor IS NULL
          OR o.doctor = ''
        )
      )
    `;

    const siteCodes = await getSiteCodes();
    // ไม่มีรหัสนี้จะแยกผู้ป่วยชำระเงินเองไม่ได้ จึงไม่ส่งปิดสิทธิอัตโนมัติ
    if (!siteCodes.self_pay_pttypes.length) {
      throw new SiteSetupRequiredError('ยังไม่ได้ตั้งรหัสสิทธิ์ชำระเงินเอง กรุณาตั้งที่ ตั้งค่าระบบ › ขอบเขตบริการ ก่อนเปิดปิดสิทธิอัตโนมัติ');
    }
    const [rows] = await connection.query(
      `SELECT
         o.vn,
         pt.cid,
         TIMESTAMP(o.vstdate, o.vsttime) AS vst_datetime,
         DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS service_date,
         TIME_FORMAT(o.vsttime, '%H:%i:%s') AS service_time,
         IFNULL(ptt.hipdata_code, '') AS maininscl,
         CONCAT(o.pttype, ':', COALESCE(ptt.name, '')) AS pttypename,
         IFNULL(v.income, 0) AS income,
         IFNULL(v.uc_money, 0) AS uc_money,
         IFNULL(v.rcpt_money, 0) AS rcpt_money,
         IFNULL(v.debt_id_list, '') AS invno,
         COALESCE(
           NULLIF((SELECT claim_code FROM authenhos ah2 WHERE ah2.vn = o.vn AND ah2.claim_code REGEXP '^PP' LIMIT 1), ''),
           NULLIF((SELECT auth_code FROM visit_pttype vp2 WHERE vp2.vn = o.vn AND vp2.auth_code REGEXP '^PP' LIMIT 1), ''),
           ''
         ) AS authencode_web,
         COALESCE(
           (SELECT MAX(rp.bill_date_time) FROM rcpt_print rp WHERE rp.vn = o.vn),
           TIMESTAMP(o.vstdate, COALESCE(o.cur_dep_time, o.vsttime))
         ) AS discharge_datetime,
         TIMESTAMPDIFF(
           MINUTE,
           COALESCE(
             (SELECT MAX(rp.bill_date_time) FROM rcpt_print rp WHERE rp.vn = o.vn),
             TIMESTAMP(o.vstdate, COALESCE(o.cur_dep_time, o.vsttime))
           ),
           NOW()
         ) AS minutes_since_dismiss,
         CASE
           WHEN (
             EXISTS (
               SELECT 1 FROM ovstdiag od
               WHERE od.vn = o.vn
                 AND (
                   od.icd10 IN ('Z480', 'Z519', 'Z488', 'Z489', 'Z48.0', 'Z51.9', 'Z518', 'Z51.8', 'Z242', 'Z24.2', '9357', '9929')
                   OR od.icd10 LIKE 'Z48%'
                   OR od.icd10 LIKE 'Z51%'
                 )
             )
             OR o.ovstist = '07'
           ) AND (
             IFNULL((SELECT licenseno FROM doctor WHERE code = o.doctor), '') NOT LIKE 'ว%'
             OR o.doctor IS NULL
             OR o.doctor = ''
           ) THEN 1
           ELSE 0
         END AS is_dressing_nurse
       FROM ovst o
       LEFT JOIN patient pt ON pt.hn = o.hn
       LEFT JOIN pttype ptt ON ptt.pttype = o.pttype
       LEFT JOIN vn_stat v ON v.vn = o.vn
       LEFT JOIN ovstost ost ON ost.ovstost = o.ovstost
       LEFT JOIN nhso_confirm_privilege ncp ON ncp.vn = o.vn
       WHERE o.vstdate BETWEEN DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND CURDATE()
         AND (o.an IS NULL OR o.an = '')
         AND UPPER(TRIM(IFNULL(ptt.hipdata_code, ''))) IN ('UCS', 'LGO', 'WEL')
         AND NOT ${codeInSql('o.pttype', siteCodes.self_pay_pttypes)}
         AND (TRIM(COALESCE(ost.name, '')) IN ('กลับบ้าน', 'ตรวจแล้ว') OR o.ovstost IN ('99', '999') OR o.cur_dep = '999')
         AND o.ovstost NOT IN ('01', '02', '03', '04', '05', '09', '52', '54')
         AND IFNULL(v.income, 0) > 0
         AND (
           IFNULL(ncp.nhso_status, '') <> 'E'
           OR ncp.nhso_requst_datetime IS NULL
           OR TIMESTAMPDIFF(MINUTE, ncp.nhso_requst_datetime, NOW()) >= 30
         )
         AND NOT ${NHSO_CLOSE_UNKNOWN_SQL}
         AND pt.cid IS NOT NULL AND CHAR_LENGTH(TRIM(pt.cid)) = 13
         AND (
           IFNULL(ncp.nhso_status, '') NOT IN ('Y', 'C')
           AND IFNULL(ncp.nhso_authen_code, '') NOT REGEXP '^EP'
           AND IFNULL((SELECT claim_code FROM authenhos ah2 WHERE ah2.vn = o.vn AND ah2.claim_code REGEXP '^EP' LIMIT 1), '') = ''
           AND IFNULL((SELECT auth_code FROM visit_pttype vp2 WHERE vp2.vn = o.vn AND vp2.auth_code REGEXP '^EP' LIMIT 1), '') = ''
         )
         ${scope === 'dressing_injection_only' ? dressingCondition : ''}
         AND TIMESTAMPDIFF(
           MINUTE,
           COALESCE(
             (SELECT MAX(rp.bill_date_time) FROM rcpt_print rp WHERE rp.vn = o.vn),
             TIMESTAMP(o.vstdate, COALESCE(o.cur_dep_time, o.vsttime))
           ),
           NOW()
         ) >= CASE
           WHEN (
             EXISTS (
               SELECT 1 FROM ovstdiag od
               WHERE od.vn = o.vn
                 AND (
                   od.icd10 IN ('Z480', 'Z519', 'Z488', 'Z489', 'Z48.0', 'Z51.9', 'Z518', 'Z51.8', 'Z242', 'Z24.2', '9357', '9929')
                   OR od.icd10 LIKE 'Z48%'
                   OR od.icd10 LIKE 'Z51%'
                 )
             )
             OR o.ovstist = '07'
           ) AND (
             IFNULL((SELECT licenseno FROM doctor WHERE code = o.doctor), '') NOT LIKE 'ว%'
             OR o.doctor IS NULL
             OR o.doctor = ''
           ) THEN 20
           ELSE ?
         END
       ORDER BY CASE WHEN ncp.nhso_status = 'E' THEN 1 ELSE 0 END, is_dressing_nurse DESC, o.vstdate ASC, o.vsttime ASC
       LIMIT ?`,
      [delayMinutes, limit]
    );

    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  } finally {
    connection.release();
  }
};

/**
 * รันรอบประมวลผลปิดสิทธิ์อัตโนมัติ 1 รอบ
 */
export const runNhsoAutoCloseCycle = async (
  triggeredBy: 'scheduler' | 'manual' | 'startup' = 'scheduler'
): Promise<{
  success: boolean;
  candidatesCount: number;
  submittedCount: number;
  summary: NhsoAutoCloseSummary | null;
  message: string;
}> => {
  if (isExecuting) {
    return {
      success: false,
      candidatesCount: 0,
      submittedCount: 0,
      summary: lastSummary,
      message: 'ระบบกำลังประมวลผลปิดสิทธิ์อัตโนมัติอยู่แล้ว',
    };
  }
  isExecuting = true;
  try {
  const currentToday = getTodayDateString();
  if (currentToday !== todayDate) {
    todayDate = currentToday;
    todayCount = 0;
  }

  const savedConfig = (await getAppSetting<Record<string, unknown>>(NHSO_CLOSE_SETTINGS_KEY)) || {};
  const enabled = savedConfig.autoCloseEnabled === true;

  if (triggeredBy === 'scheduler' && !enabled) {
    return {
      success: true,
      candidatesCount: 0,
      submittedCount: 0,
      summary: null,
      message: 'ระบบปิดสิทธิ์อัตโนมัติไม่ได้เปิดใช้งาน',
    };
  }

  const token = String(savedConfig.token || '').trim();
  const apiBaseUrl = String(savedConfig.apiBaseUrl || 'https://nhsoapi.nhso.go.th/nhsoendpoint').trim();
  const recorderPid = String(savedConfig.recorderPid || '').trim();
  const sourceId = String(savedConfig.sourceId || 'KSPAPI').trim() || 'KSPAPI';
  const claimServiceCode = String(savedConfig.claimServiceCode || 'PG0060001').trim() || 'PG0060001';
  const environment = String(savedConfig.environment || 'prd') === 'uat' ? 'uat' : 'prd';
  const delayMinutes = Math.max(1, Number(savedConfig.autoCloseDelayMinutes || 20));
  const scope = savedConfig.autoCloseScope === 'dressing_injection_only' ? 'dressing_injection_only' : 'all';

  if (!token || !recorderPid) {
    lastError = 'ยังไม่ได้ตั้งค่า Token หรือ Recorder PID ในการปิดสิทธิ์ NHSO';
    return {
      success: false,
      candidatesCount: 0,
      submittedCount: 0,
      summary: null,
      message: lastError,
    };
  }

  // ดึง Hospital Code
  let hospitalCode = '';
  try {
    const connection = await getUTFConnection();
    try {
      hospitalCode = (await readHospitalIdentity(connection)).hospital_code;
    } finally {
      connection.release();
    }
  } catch (err: any) {
    lastError = `ไม่สามารถอ่าน Hospital Code จาก opdconfig: ${err.message}`;
    return {
      success: false,
      candidatesCount: 0,
      submittedCount: 0,
      summary: null,
      message: lastError,
    };
  }

  try {
    // ตัดเลขบัตรที่ไม่ถูกต้องออกก่อน เพื่อไม่ให้กินโควตาของรอบจนรายการอื่นไม่ได้ส่ง
    const candidates = (await getNhsoAutoCloseCandidates({ delayMinutes, limit: 200, scope }))
      .filter((row) => isValidThaiCid(String(row.cid || '').trim()))
      .slice(0, 50);

    const nowIso = new Date().toISOString();
    lastRunAt = nowIso;
    lastError = null;

    if (candidates.length === 0) {
      const emptySummary: NhsoAutoCloseSummary = {
        total: 0,
        submitted: 0,
        skipped: 0,
        errors: 0,
        timestamp: nowIso,
        triggeredBy,
      };
      lastSummary = emptySummary;
      return {
        success: true,
        candidatesCount: 0,
        submittedCount: 0,
        summary: emptySummary,
        message: 'ไม่มีรายการที่รอปิดสิทธิ์ในรอบนี้',
      };
    }

    const items = candidates.map((c) => ({ vn: String(c.vn || '') }));

    const result = await submitNhsoClosePrivileges({
      token,
      baseUrl: apiBaseUrl,
      hospitalCode,
      recorderPid,
      sourceId,
      claimServiceCode,
      environment,
      items,
    });

    todayCount += result.submitted;

    const roundSummary: NhsoAutoCloseSummary = {
      total: result.total,
      submitted: result.submitted,
      skipped: result.skipped,
      errors: result.errors,
      timestamp: nowIso,
      triggeredBy,
    };
    lastSummary = roundSummary;

    console.log(
      `[NhsoAutoClose] ${triggeredBy} cycle done: candidates=${candidates.length}, submitted=${result.submitted}, skipped=${result.skipped}, errors=${result.errors}`
    );

    return {
      success: true,
      candidatesCount: candidates.length,
      submittedCount: result.submitted,
      summary: roundSummary,
      message: `ประมวลผลเรียบร้อย: ปิดสิทธิ์สำเร็จ ${result.submitted}/${candidates.length} รายการ`,
    };
  } catch (err: any) {
    lastError = err?.message || 'เกิดข้อผิดพลาดในการประมวลผลปิดสิทธิ์อัตโนมัติ';
    console.error('[NhsoAutoClose] Cycle error:', err);
    return {
      success: false,
      candidatesCount: 0,
      submittedCount: 0,
      summary: null,
      message: lastError || 'เกิดข้อผิดพลาดในการประมวลผลปิดสิทธิ์อัตโนมัติ',
    };
  }
  } finally {
    isExecuting = false;
  }
};

/**
 * ดึงสถานะปัจจุบันของระบบปิดสิทธิ์อัตโนมัติ
 */
export const getNhsoAutoCloseStatus = async (): Promise<NhsoAutoCloseStatus> => {
  const savedConfig = (await getAppSetting<Record<string, unknown>>(NHSO_CLOSE_SETTINGS_KEY)) || {};
  return {
    enabled: savedConfig.autoCloseEnabled === true,
    delayMinutes: Math.max(1, Number(savedConfig.autoCloseDelayMinutes || 20)),
    intervalMinutes: Math.max(1, Number(savedConfig.autoCloseIntervalMinutes || 3)),
    scope: (savedConfig.autoCloseScope === 'dressing_injection_only' ? 'dressing_injection_only' : 'all'),
    isRunning: isExecuting,
    isSchedulerActive: schedulerTimer !== null,
    lastRunAt,
    lastSummary,
    lastError,
    todayCount,
  };
};

/**
 * เริ่มหรือรีสตาร์ทตัวตั้งเวลา (Scheduler)
 */
export const startNhsoAutoCloseScheduler = async () => {
  stopNhsoAutoCloseScheduler();

  const savedConfig = (await getAppSetting<Record<string, unknown>>(NHSO_CLOSE_SETTINGS_KEY)) || {};
  const enabled = savedConfig.autoCloseEnabled === true;
  if (!enabled) {
    return;
  }

  const intervalMinutes = Math.max(1, Number(savedConfig.autoCloseIntervalMinutes || 3));
  const intervalMs = intervalMinutes * 60 * 1000;
  const scope = savedConfig.autoCloseScope === 'dressing_injection_only' ? 'dressing_injection_only' : 'all';

  console.log(`[NhsoAutoClose] Scheduler started: check every ${intervalMinutes} min, delay >= ${savedConfig.autoCloseDelayMinutes || 20} min, scope=${scope}`);

  schedulerTimer = setInterval(async () => {
    try {
      await runNhsoAutoCloseCycle('scheduler');
    } catch (err: any) {
      console.error('[NhsoAutoClose] Scheduled run failure:', err.message);
    }
  }, intervalMs);

  schedulerTimer.unref();

  // รันรอบแรกแบบ background หลังจากเปิดระบบ 15 วินาที
  startupTimer = setTimeout(async () => {
    startupTimer = null;
    try {
      await runNhsoAutoCloseCycle('startup');
    } catch (err: any) {
      console.error('[NhsoAutoClose] Startup run failure:', err.message);
    }
  }, 15_000);
  startupTimer.unref();
};

/**
 * หยุดการทำงานของ Scheduler
 */
export const stopNhsoAutoCloseScheduler = () => {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
    console.log('[NhsoAutoClose] Scheduler stopped');
  }
};
