import type { HospitalConnection } from './hospitalDatabase.js';
import { evaluateIpdPreAudit, type IpdPreAuditResult } from './ipdPreAuditRules.js';

/** หลักฐานที่กฎ Pre-audit ใช้ รายการ IPD และมอนิเตอร์เคลม IPD ต้องใช้ชุดเดียวกัน ผลจึงตรงกัน */
export const IPD_PRE_AUDIT_EVIDENCE_SQL = `(SELECT icd10 FROM iptdiag WHERE an = ipt.an AND diagtype = '1' LIMIT 1) as pdx,
(SELECT GROUP_CONCAT(DISTINCT icd10 ORDER BY diagtype, icd10 SEPARATOR ',') FROM iptdiag WHERE an = ipt.an) as diagnosis_codes,
(SELECT GROUP_CONCAT(icd9) FROM iptoprt WHERE an = ipt.an) as or_codes,
EXISTS(
  SELECT 1
  FROM opitemrece oi
  JOIN s_drugitems sd ON sd.icode = oi.icode
  WHERE oi.an = ipt.an
    AND UPPER(COALESCE(sd.name, '')) REGEXP 'TAMIFLU|OSELTAMIVIR'
) as hasTamiflu,
EXISTS(
  SELECT 1
  FROM lab_head lh
  JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
  JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
  WHERE lh.vn IN (ipt.an, ipt.vn)
    AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP 'INFLUENZA|FLU A|FLU B'
    AND COALESCE(lo.lab_order_result, '') <> ''
) as hasInfluenzaTest,
EXISTS(
  SELECT 1
  FROM opitemrece oi
  JOIN nondrugitems nd ON nd.icode = oi.icode
  WHERE oi.an = ipt.an
    AND (
      UPPER(COALESCE(nd.name, '')) REGEXP '(^|[^A-Z])CT([^A-Z]|$)|COMPUTED TOMOGRAPHY'
      OR COALESCE(nd.name, '') LIKE '%เอกซเรย์คอมพิวเตอร์%'
    )
) as hasCtScan,
(
  EXISTS(SELECT 1 FROM referin ri WHERE ri.vn = ipt.vn)
  OR EXISTS(SELECT 1 FROM referout ro WHERE ro.vn = ipt.vn)
) as hasReferral,
(SELECT CONCAT(DATE_FORMAT(prev.dchdate, '%Y-%m-%d'), ' ', TIME_FORMAT(prev.dchtime, '%H:%i:%s'))
  FROM ipt prev
  WHERE prev.hn = ipt.hn
    AND prev.an <> ipt.an
    AND prev.dchdate IS NOT NULL
    AND TIMESTAMP(prev.dchdate, COALESCE(prev.dchtime, '00:00:00')) <= TIMESTAMP(ipt.regdate, COALESCE(ipt.regtime, '00:00:00'))
  ORDER BY prev.dchdate DESC, prev.dchtime DESC
  LIMIT 1
) as previousDischargeAt`;

const splitCodes = (value: unknown) => String(value || '').split(',').map((code) => code.trim()).filter(Boolean);

export const evaluateIpdPreAuditRow = (row: Record<string, unknown>): IpdPreAuditResult => evaluateIpdPreAudit({
  diagnoses: splitCodes(row.diagnosis_codes),
  procedures: splitCodes(row.or_codes),
  principalDiagnosis: row.pdx,
  sex: row.sex,
  ageDays: row.ageDays,
  wardName: row.ward,
  hasTamiflu: row.hasTamiflu,
  hasInfluenzaTest: row.hasInfluenzaTest,
  hasCtScan: row.hasCtScan,
  hasReferral: row.hasReferral,
  admissionAt: row.admDate ? `${row.admDate} ${row.regTime || '00:00:00'}` : '',
  dischargeAt: row.dchdate ? `${row.dchdate} ${row.dchTime || '00:00:00'}` : '',
  previousDischargeAt: row.previousDischargeAt,
  includeDocumentAudit: true,
});

/** อ่านอย่างเดียว ต่างจาก getEligibleIPD ที่ลบรายการ WALKIN ของผู้ป่วยในไปด้วย */
export const getDischargedIpdPreAudits = async (
  connection: Pick<HospitalConnection, 'query'>,
  startDate: string,
  endDate: string,
): Promise<Array<{ an: string; pre_audit: IpdPreAuditResult }>> => {
  const [rows] = await connection.query(`
    SELECT
      ipt.an,
      pt.sex AS sex,
      DATEDIFF(ipt.regdate, pt.birthday) AS ageDays,
      w.name AS ward,
      DATE_FORMAT(ipt.regdate, '%Y-%m-%d') AS admDate,
      TIME_FORMAT(ipt.regtime, '%H:%i:%s') AS regTime,
      DATE_FORMAT(ipt.dchdate, '%Y-%m-%d') AS dchdate,
      TIME_FORMAT(ipt.dchtime, '%H:%i:%s') AS dchTime,
      ${IPD_PRE_AUDIT_EVIDENCE_SQL}
    FROM ipt
    LEFT JOIN patient pt ON pt.hn = ipt.hn
    LEFT JOIN ward w ON w.ward = ipt.ward
    WHERE ipt.dchdate BETWEEN ? AND ?
  `, [startDate, endDate]);
  return (Array.isArray(rows) ? rows as Record<string, unknown>[] : [])
    .map((row) => ({ an: String(row.an || ''), pre_audit: evaluateIpdPreAuditRow(row) }));
};
