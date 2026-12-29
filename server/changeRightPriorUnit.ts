import type { HospitalConnection } from './hospitalDatabase.js';
import { readHospitalSchema } from './hospitalSchema.js';

/**
 * ย้ายหน่วยบริการเกิดสิทธิทันทีเบิกได้เฉพาะคนที่ย้ายมาจากหน่วยบริการนอกเครือข่าย
 * คนที่สิทธิเดิมเป็นของโรงพยาบาลหรือ รพ.สต. ในเครือข่ายอยู่แล้ว วันเริ่มสิทธิใหม่เป็นเพียงการปรับสิทธิ/หน่วยบริการรอง
 * ถ้าส่ง UCAE = C จะติด 936 (ไม่ใช่ผู้ป่วยเปลี่ยนหน่วยบริการได้สิทธิทันที)
 */
export type PriorUnitSource = 'right_check' | 'visit' | 'none';

export interface PriorUnitRecord {
  hospmain: string;
  hospsub: string;
  hipdataCode: string;
  /** right_check = วันเริ่มสิทธิเดิม, visit = วันรับบริการ */
  date: string;
  /** right_check = เวลาที่ตรวจสิทธิ, visit = วันเวลาที่รับบริการ */
  recordedAt: string;
}

export interface PriorUnitVisit {
  vn: string;
  hn: string;
  cid: string;
  beginDate: string;
  serviceDate: string;
  /** HH:mm[:ss] เวลาเปิด visit ใช้เตือนว่าเปิดก่อนเห็นสิทธิใหม่ */
  serviceTime?: string;
}

export interface ServiceNetwork {
  hospitalCode: string;
  units: Array<{ code: string; name: string }>;
}

export interface PriorUnitDecision {
  source: PriorUnitSource;
  hospmain: string;
  hospsub: string;
  hipdataCode: string;
  date: string;
  inNetwork: boolean;
  /** true = ใช้ visit ก่อนหน้าแทน เพราะไม่มีประวัติผลตรวจสิทธิเดิม */
  needsReview: boolean;
  reason: string;
  /** YYYY-MM-DD HH:mm ที่เห็นสิทธิใหม่ครั้งแรก เฉพาะกรณีเห็นหลังเปิด visit */
  lateRightSeenAt?: string;
}

const text = (value: unknown) => String(value ?? '').trim();

const latest = (records: PriorUnitRecord[]) => records.reduce<PriorUnitRecord | null>(
  (best, record) => (!best || record.recordedAt > best.recordedAt ? record : best), null);

export const evaluatePriorUnit = (
  visit: Pick<PriorUnitVisit, 'beginDate' | 'serviceDate'>,
  rightChecks: PriorUnitRecord[],
  visits: PriorUnitRecord[],
  network: ServiceNetwork,
): PriorUnitDecision => {
  // visit หลังวันเริ่มสิทธิใช้สิทธิใหม่แล้ว จึงไม่ใช่หลักฐานของหน่วยบริการเดิม
  const before = visit.beginDate && visit.beginDate < visit.serviceDate ? visit.beginDate : visit.serviceDate;
  const rightCheck = latest(rightChecks.filter((record) => record.date && record.date < before
    && record.recordedAt.slice(0, 10) <= visit.serviceDate));
  const prior = rightCheck ?? latest(visits.filter((record) => record.date && record.date < before));
  const source: PriorUnitSource = rightCheck ? 'right_check' : prior ? 'visit' : 'none';
  if (!prior) {
    return { source, hospmain: '', hospsub: '', hipdataCode: '', date: '', inNetwork: false, needsReview: false, reason: '' };
  }

  const isUc = prior.hipdataCode === 'UCS' || prior.hipdataCode === 'WEL';
  const unitName = (code: string) => network.units.find((unit) => unit.code === code)?.name || '';
  const inNetwork = isUc && Boolean(prior.hospmain)
    && (prior.hospmain === network.hospitalCode || Boolean(unitName(prior.hospmain)));
  const result = {
    source, hospmain: prior.hospmain, hospsub: prior.hospsub, hipdataCode: prior.hipdataCode,
    date: prior.date, inNetwork, needsReview: inNetwork && source === 'visit',
  };
  if (!inNetwork) return { ...result, reason: '' };

  const subCode = prior.hospsub && prior.hospsub !== prior.hospmain ? prior.hospsub : '';
  const unit = [
    `HMAIN ${prior.hospmain}${unitName(prior.hospmain) ? ` ${unitName(prior.hospmain)}` : ''}`,
    subCode ? `HSUB ${subCode}${unitName(subCode) ? ` ${unitName(subCode)}` : ''}` : '',
  ].filter(Boolean).join(' / ');
  return {
    ...result,
    reason: source === 'right_check'
      ? `ไม่เข้าเงื่อนไขย้ายสิทธิทันที: สิทธิเดิมอยู่ในเครือข่ายอยู่แล้ว (${unit}) เสี่ยงติด 936`
      : `ไม่เข้าเงื่อนไขย้ายสิทธิทันที: ไม่พบผลตรวจสิทธิเดิม แต่ครั้งก่อนย้าย (${prior.date}) ใช้สิทธิในเครือข่าย (${unit}) ต้องตรวจสอบก่อนเบิก`,
  };
};

/**
 * เวลาที่ HOSxP เห็นสิทธิใหม่ครั้งแรก ถ้าเห็นหลังเปิด visit คืนเวลานั้น ไม่เช่นนั้นคืนค่าว่าง
 * ใช้เตือนเท่านั้น: ผล REP ต.ค.-ธ.ค. 2569 กลุ่มนอกเครือข่าย เห็นหลังเปิด visit ติด D936 10/10 เห็นก่อนผ่าน 10/10
 * เวลาตรวจสิทธิไม่ใช่เวลาลงทะเบียนย้ายจริง และไม่มีผลตรวจสิทธิใหม่ถือว่าสรุปไม่ได้
 */
export const findLateRightSeenAt = (
  visit: Pick<PriorUnitVisit, 'beginDate' | 'serviceDate' | 'serviceTime'>,
  rightChecks: PriorUnitRecord[],
): string => {
  const openedAt = `${visit.serviceDate} ${text(visit.serviceTime).slice(0, 5)}`;
  if (!visit.beginDate || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(openedAt)) return '';
  const firstSeen = rightChecks
    .filter((record) => record.date === visit.beginDate && record.recordedAt)
    .map((record) => record.recordedAt.slice(0, 16))
    .sort()[0] || '';
  return firstSeen > openedAt ? firstSeen : '';
};

const CHUNK_SIZE = 500;
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

const loadGrouped = async (
  connection: HospitalConnection,
  keys: string[],
  buildSql: (placeholders: string) => string,
) => {
  const grouped = new Map<string, PriorUnitRecord[]>();
  for (let index = 0; index < keys.length; index += CHUNK_SIZE) {
    const chunk = keys.slice(index, index + CHUNK_SIZE);
    const [rows] = await connection.query(buildSql(chunk.map(() => '?').join(',')), chunk);
    for (const row of rows as Array<Record<string, unknown>>) {
      const key = text(row.record_key);
      const list = grouped.get(key) || [];
      list.push({
        hospmain: text(row.hospmain),
        hospsub: text(row.hospsub),
        hipdataCode: text(row.hipdata_code).toUpperCase(),
        date: text(row.record_date),
        recordedAt: text(row.recorded_at),
      });
      grouped.set(key, list);
    }
  }
  return grouped;
};

/** อ่านอย่างเดียว: หาหน่วยบริการเดิมก่อนวันเริ่มสิทธิของแต่ละ visit คืนค่าตาม VN */
export const loadPriorUnitDecisions = async (
  connection: HospitalConnection,
  visits: PriorUnitVisit[],
  network: ServiceNetwork,
): Promise<Map<string, PriorUnitDecision>> => {
  const decisions = new Map<string, PriorUnitDecision>();
  if (visits.length === 0) return decisions;

  const has = await readHospitalSchema(connection, ['nhso_right_check_log']);
  const canReadLog = has('nhso_right_check_log', 'cid', 'check_datetime', 'pttype', 'hospmain', 'hospsub', 'pttype_begin');
  const rightChecks = canReadLog
    ? await loadGrouped(connection, unique(visits.map((visit) => visit.cid)), (placeholders) => `
        SELECT l.cid AS record_key, l.hospmain, l.hospsub, ptt.hipdata_code,
          DATE_FORMAT(l.pttype_begin, '%Y-%m-%d') AS record_date,
          DATE_FORMAT(l.check_datetime, '%Y-%m-%d %H:%i:%s') AS recorded_at
        FROM nhso_right_check_log l
        LEFT JOIN pttype ptt ON ptt.pttype = l.pttype
        WHERE l.cid IN (${placeholders}) AND l.pttype_begin IS NOT NULL AND l.check_datetime IS NOT NULL
      `)
    : new Map<string, PriorUnitRecord[]>();

  const withoutRightCheck: PriorUnitVisit[] = [];
  for (const visit of visits) {
    const checks = rightChecks.get(visit.cid) || [];
    const decision = evaluatePriorUnit(visit, checks, [], network);
    decisions.set(visit.vn, { ...decision, lateRightSeenAt: findLateRightSeenAt(visit, checks) });
    if (decision.source === 'none') withoutRightCheck.push(visit);
  }

  const history = await loadGrouped(connection, unique(withoutRightCheck.map((visit) => visit.hn)), (placeholders) => `
    SELECT o.hn AS record_key, o.hospmain, o.hospsub, ptt.hipdata_code,
      DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS record_date,
      CONCAT(DATE_FORMAT(o.vstdate, '%Y-%m-%d'), ' ', COALESCE(DATE_FORMAT(o.vsttime, '%H:%i:%s'), '00:00:00')) AS recorded_at
    FROM ovst o
    LEFT JOIN pttype ptt ON ptt.pttype = o.pttype
    WHERE o.hn IN (${placeholders})
  `);
  for (const visit of withoutRightCheck) {
    decisions.set(visit.vn, {
      ...evaluatePriorUnit(visit, [], history.get(visit.hn) || [], network),
      lateRightSeenAt: decisions.get(visit.vn)?.lateRightSeenAt,
    });
  }
  return decisions;
};
