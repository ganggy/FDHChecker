import type { RowDataPacket } from 'mysql2/promise';
import { activeHospitalDatabaseConfig, type HospitalConnection } from './hospitalDatabase.js';
import { getUTFConnection } from './db.js';
import { getThaiFiscalYearRange, toIsoDate } from './fundEligibility.js';
import {
  ANEMIA_ADOLESCENT_DX_CODES,
  ANEMIA_CHILD_DX_CODES,
  ANEMIA_DX_CODES,
  IRON_DX_CODES,
  SYPHILIS_SCREENING_ADP_CODES_SQL,
  SYPHILIS_SCREENING_REGEX,
  buildAnemiaBandDiagMatchSql,
  buildAnemiaCbcExistsSql,
  buildAnemiaHbHctExistsSql,
  buildAnemiaPregnantSql,
  buildDiagnosisMatchSql,
  buildFerrokidMedExistsSql,
  buildIronSupplementMedExistsSql,
} from './repositories/clinicalRules.js';
import { SYPHILIS_SCREENING_ADP_CODES } from '../src/utils/syphilisScreeningRules.js';

export const PPFS_COMPLETION_FUND_TYPES = [
  'anemia_screening',
  'syphilis_screening_male',
  'iron_supplement',
  'ferrokid_child',
] as const;

export type PpfsCompletionFundType = (typeof PPFS_COMPLETION_FUND_TYPES)[number];

export const isPpfsCompletionFundType = (value: unknown): value is PpfsCompletionFundType =>
  PPFS_COMPLETION_FUND_TYPES.includes(String(value ?? '').trim() as PpfsCompletionFundType);

export type AnemiaAgeBand = '13-24 ปี' | '6-12 เดือน' | '3-6 ปี';

export type PpfsCatalogItem = {
  icode: string;
  name: string;
  adpCode: string;
  unitprice: number;
  income: string;
  usageCount: number;
  istatus?: string;
};

export type PpfsScreeningCompletionSnapshot = {
  fundType: PpfsCompletionFundType;
  vn: string;
  hn: string;
  serviceDate: string;
  sex: string;
  age: number | null;
  ageMonths: number | null;
  anemiaAgeBand?: AnemiaAgeBand | null;
  isPregnant?: boolean;
  hasAnemiaCbc?: boolean;
  hasAnemiaHbHct?: boolean;
  hasSyphilisLabResult?: boolean;
  syphilisLabNames?: string;
  hasIronMed?: boolean;
  hasFerrokidMed?: boolean;
  hasDiag: boolean;
  hasAdp: boolean;
  priorFiscalYearAdp?: { vn: string; vstdate: string } | null;
  catalogItems: PpfsCatalogItem[];
  requestedDiagCode?: unknown;
  requestedAdpCode?: unknown;
};

export type PpfsScreeningCompletionAssessment = PpfsScreeningCompletionSnapshot & {
  ageEligible: boolean;
  sexEligible: boolean;
  hasClinicalEvidence: boolean;
  requiresDiag: boolean;
  requiresAdp: boolean;
  targetDiagCode: string | null;
  existingDiagCodes: string[];
  targetAdpCode: string | null;
  allowedAdpCodes: string[];
  ready: boolean;
  canComplete: boolean;
  missing: string[];
  blockers: string[];
  selectedCatalogItem: PpfsCatalogItem | null;
};

const sqlDate = (value: unknown) => toIsoDate(value);

const normalizeAnemiaDiagCode = (value: unknown, ageBand?: AnemiaAgeBand | null): 'Z130' | 'Z138' => {
  if (ageBand === '13-24 ปี') {
    return 'Z138';
  }
  if (ageBand === '6-12 เดือน' || ageBand === '3-6 ปี') {
    return 'Z130';
  }
  const code = String(value ?? 'Z130').trim().toUpperCase().replace(/\./g, '');
  return code === 'Z138' ? 'Z138' : 'Z130';
};

export const pickSyphilisAdpCode = (
  labNames: unknown,
  requestedAdpCode?: unknown,
  catalogItems: PpfsCatalogItem[] = [],
): '36003' | '36006' => {
  const reqCode = String(requestedAdpCode ?? '').trim();
  const catalogCodes = new Set(catalogItems.map((item) => item.adpCode));
  if ((reqCode === '36003' || reqCode === '36006') && (catalogCodes.size === 0 || catalogCodes.has(reqCode))) {
    return reqCode;
  }

  const upper = String(labNames ?? '').toUpperCase();
  const hasVdrlRpr = /(^|[^A-Z0-9])(VDRL|RPR)([^A-Z0-9]|$)/.test(upper);
  const hasTreponema = /TREPONEMA|TREPONEMAL|PALLIDUM|(^|[^A-Z0-9])(TPHA|TPPA)([^A-Z0-9]|$)/.test(upper);
  const preferred: '36003' | '36006' = hasVdrlRpr && !hasTreponema ? '36003' : '36006';

  if (catalogCodes.size === 0 || catalogCodes.has(preferred)) {
    return preferred;
  }
  const firstCatalogCode = catalogItems[0]?.adpCode;
  if (firstCatalogCode === '36003' || firstCatalogCode === '36006') {
    return firstCatalogCode;
  }
  return preferred;
};

const selectBestCatalogItem = (
  catalogItems: PpfsCatalogItem[],
  preferredAdpCode: string | null,
): PpfsCatalogItem | null => {
  if (!preferredAdpCode) return null;
  const matching = catalogItems.filter((item) => item.adpCode === preferredAdpCode);
  const activeMatching = matching.find((item) => String(item.istatus || 'Y').toUpperCase() === 'Y');
  if (activeMatching) return activeMatching;
  if (matching[0]) return matching[0];
  const activeAny = catalogItems.find((item) => String(item.istatus || 'Y').toUpperCase() === 'Y');
  return activeAny || catalogItems[0] || null;
};

const resolveAnemiaAgeBand = (snapshot: PpfsScreeningCompletionSnapshot): AnemiaAgeBand | null => {
  if (snapshot.anemiaAgeBand === '13-24 ปี' || snapshot.anemiaAgeBand === '6-12 เดือน' || snapshot.anemiaAgeBand === '3-6 ปี') {
    return snapshot.anemiaAgeBand;
  }
  if (snapshot.age != null && snapshot.age >= 13 && snapshot.age <= 24) return '13-24 ปี';
  if (snapshot.ageMonths != null && snapshot.ageMonths >= 6 && snapshot.ageMonths <= 12) return '6-12 เดือน';
  if (snapshot.age != null && snapshot.age >= 3 && snapshot.age <= 6) return '3-6 ปี';
  return null;
};

export const assessPpfsScreeningCompletion = (
  snapshot: PpfsScreeningCompletionSnapshot,
): PpfsScreeningCompletionAssessment => {
  const sex = String(snapshot.sex ?? '').trim();

  if (snapshot.fundType === 'anemia_screening') {
    const anemiaAgeBand = resolveAnemiaAgeBand(snapshot);
    const isAdolescentBand = anemiaAgeBand === '13-24 ปี';
    const ageEligible = Boolean(anemiaAgeBand);
    const sexEligible = isAdolescentBand ? sex === '2' : true;
    const isPregnantBlocked = isAdolescentBand && Boolean(snapshot.isPregnant);
    const hasRequiredLab =
      isAdolescentBand
        ? Boolean(snapshot.hasAnemiaCbc)
        : anemiaAgeBand
          ? Boolean(snapshot.hasAnemiaHbHct)
          : false;
    const targetDiagCode = normalizeAnemiaDiagCode(snapshot.requestedDiagCode, anemiaAgeBand);
    const existingDiagCodes = isAdolescentBand
      ? [...ANEMIA_ADOLESCENT_DX_CODES]
      : anemiaAgeBand
        ? [...ANEMIA_CHILD_DX_CODES]
        : [...ANEMIA_DX_CODES];
    const targetAdpCode = '13001';
    const selectedCatalogItem = selectBestCatalogItem(snapshot.catalogItems, targetAdpCode);
    const missingDiagLabel = isAdolescentBand
      ? 'Diagnosis Z138'
      : anemiaAgeBand
        ? 'Diagnosis Z130'
        : 'Diagnosis Z130/Z138';
    const missing = [
      snapshot.hasDiag ? '' : missingDiagLabel,
      snapshot.hasAdp ? '' : 'ADP 13001',
    ].filter(Boolean);

    const blockers: string[] = [];
    if (!ageEligible) {
      blockers.push('ไม่ผ่านเงื่อนไขช่วงอายุ (ต้องอายุ 6-12 เดือน, 3-6 ปี หรือหญิง 13-24 ปี ที่ไม่ตั้งครรภ์)');
    } else {
      if (isAdolescentBand && !sexEligible) {
        blockers.push('ไม่ผ่านเงื่อนไขเพศ (คัดกรองโลหิตจางช่วงอายุ 13-24 ปี เฉพาะเพศหญิงเท่านั้น)');
      }
      if (isPregnantBlocked) {
        blockers.push('ไม่เข้าเกณฑ์คัดกรองโลหิตจาง 13-24 ปี (ยกเว้นหญิงตั้งครรภ์)');
      }
      if (!hasRequiredLab) {
        blockers.push(
          isAdolescentBand
            ? 'ไม่พบผลตรวจ Lab CBC ตามเกณฑ์ช่วงอายุ 13-24 ปี'
            : 'ไม่พบผลตรวจ Lab Hb/Hct ตามเกณฑ์ช่วงอายุ 6-12 เดือน / 3-6 ปี',
        );
      }
    }
    if (!snapshot.hasAdp && snapshot.priorFiscalYearAdp) {
      blockers.push(
        `ไม่ผ่านเกณฑ์ 1 ครั้ง/ปีงบประมาณ: เคยได้รับ ADP 13001 แล้วในปีงบประมาณนี้ (VN ${snapshot.priorFiscalYearAdp.vn} วันที่ ${snapshot.priorFiscalYearAdp.vstdate})`,
      );
    }
    if (!snapshot.hasAdp && !selectedCatalogItem) {
      blockers.push('ไม่พบรายการค่าบริการที่ผูก ADP 13001 ใน s_drugitems ของโรงพยาบาล');
    }

    const ready =
      ageEligible &&
      sexEligible &&
      !isPregnantBlocked &&
      hasRequiredLab &&
      snapshot.hasDiag &&
      snapshot.hasAdp;

    return {
      ...snapshot,
      anemiaAgeBand,
      ageEligible,
      sexEligible,
      hasClinicalEvidence: hasRequiredLab,
      requiresDiag: true,
      requiresAdp: true,
      targetDiagCode,
      existingDiagCodes,
      targetAdpCode,
      allowedAdpCodes: ['13001'],
      ready,
      canComplete: !ready && blockers.length === 0,
      missing,
      blockers,
      selectedCatalogItem,
    };
  }

  if (snapshot.fundType === 'syphilis_screening_male') {
    const sexEligible = sex === '1';
    const hasLabResult = Boolean(snapshot.hasSyphilisLabResult);
    const targetAdpCode = pickSyphilisAdpCode(
      snapshot.syphilisLabNames,
      snapshot.requestedAdpCode,
      snapshot.catalogItems,
    );
    const selectedCatalogItem = selectBestCatalogItem(snapshot.catalogItems, targetAdpCode);
    const missing = [snapshot.hasAdp ? '' : `ADP ${targetAdpCode}`].filter(Boolean);

    const blockers: string[] = [];
    if (!sexEligible) {
      blockers.push('ไม่ผ่านเงื่อนไขเพศ (กองทุนนี้สำหรับประชาชนทั่วไปเพศชายเท่านั้น)');
    }
    if (!hasLabResult && !snapshot.hasAdp) {
      blockers.push('ไม่พบผลตรวจ Lab ซิฟิลิส (Treponema/TPHA/VDRL/RPR) ใน visit นี้');
    }
    if (!snapshot.hasAdp && !selectedCatalogItem) {
      blockers.push('ไม่พบรายการค่าบริการที่ผูก ADP 36003 หรือ 36006 ใน s_drugitems ของโรงพยาบาล');
    }

    const ready = sexEligible && (hasLabResult || snapshot.hasAdp) && snapshot.hasAdp;
    return {
      ...snapshot,
      ageEligible: true,
      sexEligible,
      hasClinicalEvidence: hasLabResult,
      requiresDiag: false,
      requiresAdp: true,
      targetDiagCode: null,
      existingDiagCodes: [],
      targetAdpCode: selectedCatalogItem?.adpCode || targetAdpCode,
      allowedAdpCodes: [...SYPHILIS_SCREENING_ADP_CODES],
      ready,
      canComplete: !ready && blockers.length === 0,
      missing,
      blockers,
      selectedCatalogItem,
    };
  }

  if (snapshot.fundType === 'iron_supplement') {
    const ageEligible = sex === '2' && snapshot.age != null && snapshot.age >= 13 && snapshot.age <= 45;
    const hasIronMed = Boolean(snapshot.hasIronMed);
    const targetAdpCode = '14001';
    const selectedCatalogItem = selectBestCatalogItem(snapshot.catalogItems, targetAdpCode);
    const missing = [
      snapshot.hasDiag ? '' : 'Diagnosis Z130',
      snapshot.hasAdp ? '' : 'ADP 14001',
    ].filter(Boolean);

    const blockers: string[] = [];
    if (!ageEligible) {
      blockers.push('ไม่ผ่านเงื่อนไขกลุ่มเป้าหมาย (ต้องเป็นเพศหญิง อายุ 13-45 ปี)');
    }
    if (!hasIronMed) {
      blockers.push('ไม่พบรายการยาเสริมธาตุเหล็กใน visit นี้');
    }
    if (!snapshot.hasAdp && !selectedCatalogItem) {
      blockers.push('ไม่พบรายการค่าบริการที่ผูก ADP 14001 ใน s_drugitems ของโรงพยาบาล');
    }

    const ready = ageEligible && hasIronMed && snapshot.hasDiag && snapshot.hasAdp;
    return {
      ...snapshot,
      ageEligible,
      sexEligible: sex === '2',
      hasClinicalEvidence: hasIronMed,
      requiresDiag: true,
      requiresAdp: true,
      targetDiagCode: 'Z130',
      existingDiagCodes: [...IRON_DX_CODES],
      targetAdpCode,
      allowedAdpCodes: ['14001'],
      ready,
      canComplete: !ready && blockers.length === 0,
      missing,
      blockers,
      selectedCatalogItem,
    };
  }

  // ferrokid_child
  const ageEligible = snapshot.ageMonths != null && snapshot.ageMonths >= 6 && snapshot.ageMonths <= 12;
  const hasFerrokidMed = Boolean(snapshot.hasFerrokidMed);
  const missing = [snapshot.hasDiag ? '' : 'Diagnosis Z130'].filter(Boolean);
  const blockers: string[] = [];
  if (!ageEligible) {
    blockers.push('ไม่ผ่านเงื่อนไขช่วงอายุ (ต้องอายุ 6-12 เดือน ณ วันรับบริการ)');
  }
  if (!hasFerrokidMed) {
    blockers.push('ไม่พบรายการยา Ferrokid ใน visit นี้');
  }

  const ready = ageEligible && hasFerrokidMed && snapshot.hasDiag;
  return {
    ...snapshot,
    ageEligible,
    sexEligible: true,
    hasClinicalEvidence: hasFerrokidMed,
    requiresDiag: true,
    requiresAdp: false,
    targetDiagCode: 'Z130',
    existingDiagCodes: [...IRON_DX_CODES],
    targetAdpCode: null,
    allowedAdpCodes: [],
    ready,
    canComplete: !ready && blockers.length === 0,
    missing,
    blockers,
    selectedCatalogItem: null,
  };
};

const FUND_DEFAULT_PRICE_AND_INCOME: Record<
  PpfsCompletionFundType,
  { adpCodes: string[]; defaultPrice: number; defaultIncome: string }
> = {
  anemia_screening: { adpCodes: ['13001'], defaultPrice: 65, defaultIncome: '22' },
  syphilis_screening_male: { adpCodes: ['36003', '36006'], defaultPrice: 100, defaultIncome: '05' },
  iron_supplement: { adpCodes: ['14001'], defaultPrice: 80, defaultIncome: '22' },
  ferrokid_child: { adpCodes: [], defaultPrice: 0, defaultIncome: '03' },
};

const loadCatalogItemsForFund = async (
  connection: HospitalConnection,
  fundType: PpfsCompletionFundType,
): Promise<PpfsCatalogItem[]> => {
  const cfg = FUND_DEFAULT_PRICE_AND_INCOME[fundType];
  if (cfg.adpCodes.length === 0) return [];
  const placeholders = cfg.adpCodes.map(() => '?').join(',');

  const [catalogRows] = await connection.query<RowDataPacket[]>(
    `
    SELECT sd.icode,
      COALESCE(NULLIF(TRIM(sd.name), ''), sd.icode) AS item_name,
      TRIM(sd.nhso_adp_code) AS adp_code,
      COALESCE(NULLIF(TRIM(sd.istatus), ''), 'Y') AS istatus,
      COALESCE(
        (
          SELECT recent.unitprice
          FROM opitemrece recent
          WHERE recent.icode = sd.icode
          ORDER BY recent.vstdate DESC, recent.vsttime DESC, recent.item_no DESC
          LIMIT 1
        ),
        ?
      ) AS unitprice,
      COALESCE(
        (
          SELECT NULLIF(recent.income, '')
          FROM opitemrece recent
          WHERE recent.icode = sd.icode
          ORDER BY recent.vstdate DESC, recent.vsttime DESC, recent.item_no DESC
          LIMIT 1
        ),
        NULLIF(TRIM(sd.income), ''),
        ?
      ) AS income,
      (
        SELECT COUNT(*)
        FROM opitemrece recent
        WHERE recent.icode = sd.icode
          AND recent.vstdate >= DATE_SUB(CURDATE(), INTERVAL 365 DAY)
      ) AS usage_count
    FROM s_drugitems sd
    WHERE TRIM(sd.nhso_adp_code) IN (${placeholders})
    ORDER BY CASE WHEN UPPER(COALESCE(sd.istatus, 'Y')) = 'Y' THEN 0 ELSE 1 END,
      usage_count DESC,
      sd.icode ASC
    LIMIT 20
    `,
    [cfg.defaultPrice, cfg.defaultIncome, ...cfg.adpCodes],
  );

  return catalogRows.map((row) => ({
    icode: String(row.icode || ''),
    name: String(row.item_name || ''),
    adpCode: String(row.adp_code || ''),
    istatus: String(row.istatus || 'Y'),
    unitprice: Number(row.unitprice ?? cfg.defaultPrice),
    income: String(row.income || cfg.defaultIncome),
    usageCount: Number(row.usage_count || 0),
  }));
};

const loadSnapshot = async (
  connection: HospitalConnection,
  fundType: PpfsCompletionFundType,
  vn: string,
  catalogItemsCache?: PpfsCatalogItem[],
  lock = false,
  options: { diagCode?: unknown; adpCode?: unknown } = {},
): Promise<PpfsScreeningCompletionSnapshot> => {
  const [visitRows] = await connection.query<RowDataPacket[]>(
    `
    SELECT
      o.vn,
      o.hn,
      o.vstdate,
      COALESCE(v.sex, pt.sex) AS sex,
      v.age_y AS age,
      TIMESTAMPDIFF(MONTH, pt.birthday, o.vstdate) AS age_month,
      CASE WHEN ${buildAnemiaPregnantSql('o', 'v')} THEN 1 ELSE 0 END AS is_pregnant,
      CASE WHEN ${buildAnemiaCbcExistsSql('o')} THEN 1 ELSE 0 END AS has_anemia_cbc,
      CASE WHEN ${buildAnemiaHbHctExistsSql('o')} THEN 1 ELSE 0 END AS has_anemia_hbhct,
      CASE WHEN ${buildAnemiaBandDiagMatchSql('o', 'v')} THEN 1 ELSE 0 END AS has_anemia_diag,
      CASE WHEN EXISTS (
        SELECT 1 FROM opitemrece oo
        JOIN s_drugitems sd ON sd.icode = oo.icode
        WHERE oo.vn = o.vn AND TRIM(sd.nhso_adp_code) = '13001'
        LIMIT 1
      ) THEN 1 ELSE 0 END AS has_anemia_adp,
      CASE WHEN EXISTS (
        SELECT 1
        FROM lab_head h
        JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
        JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
        WHERE h.vn = o.vn
          AND lo.lab_order_result IS NOT NULL
          AND lo.lab_order_result <> ''
          AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '${SYPHILIS_SCREENING_REGEX}'
        LIMIT 1
      ) THEN 1 ELSE 0 END AS has_syphilis_lab_result,
      (
        SELECT GROUP_CONCAT(DISTINCT li.lab_items_name ORDER BY li.lab_items_name SEPARATOR ', ')
        FROM lab_head h
        JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
        JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
        WHERE h.vn = o.vn
          AND lo.lab_order_result IS NOT NULL
          AND lo.lab_order_result <> ''
          AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '${SYPHILIS_SCREENING_REGEX}'
      ) AS syphilis_lab_names,
      CASE WHEN EXISTS (
        SELECT 1 FROM opitemrece oo
        JOIN s_drugitems sd ON sd.icode = oo.icode
        WHERE oo.vn = o.vn AND TRIM(COALESCE(sd.nhso_adp_code, '')) IN (${SYPHILIS_SCREENING_ADP_CODES_SQL})
        LIMIT 1
      ) THEN 1 ELSE 0 END AS has_syphilis_adp,
      CASE WHEN ${buildIronSupplementMedExistsSql('o')} THEN 1 ELSE 0 END AS has_iron_med,
      CASE WHEN ${buildDiagnosisMatchSql('o', 'v', IRON_DX_CODES)} THEN 1 ELSE 0 END AS has_iron_diag,
      CASE WHEN EXISTS (
        SELECT 1 FROM opitemrece oo
        JOIN s_drugitems sd ON sd.icode = oo.icode
        WHERE oo.vn = o.vn AND TRIM(sd.nhso_adp_code) = '14001'
        LIMIT 1
      ) THEN 1 ELSE 0 END AS has_iron_adp,
      CASE WHEN ${buildFerrokidMedExistsSql('o')} THEN 1 ELSE 0 END AS has_ferrokid_med
    FROM ovst o
    JOIN patient pt ON pt.hn = o.hn
    LEFT JOIN vn_stat v ON v.vn = o.vn
    WHERE o.vn = ?
    LIMIT 1
    ${lock ? 'FOR UPDATE' : ''}
    `,
    [vn],
  );

  const visit = visitRows[0];
  if (!visit) throw new Error(`ไม่พบ visit ${vn} ใน HOSxP`);

  const catalogItems = catalogItemsCache ?? (await loadCatalogItemsForFund(connection, fundType));
  const hn = String(visit.hn);
  const serviceDate = sqlDate(visit.vstdate);
  const age = visit.age == null ? null : Number(visit.age);
  const ageMonths = visit.age_month == null ? null : Number(visit.age_month);

  let priorFiscalYearAdp: { vn: string; vstdate: string } | null = null;
  if (fundType === 'anemia_screening') {
    const fyRange = getThaiFiscalYearRange(serviceDate);
    if (fyRange) {
      const [fyRows] = await connection.query<RowDataPacket[]>(
        `SELECT v.vn, DATE_FORMAT(v.vstdate, '%Y-%m-%d') AS vstdate
         FROM opitemrece oo
         JOIN s_drugitems sd ON sd.icode = oo.icode
         JOIN ovst v ON v.vn = oo.vn
         WHERE v.hn = ?
           AND v.vn <> ?
           AND TRIM(sd.nhso_adp_code) = '13001'
           AND v.vstdate BETWEEN ? AND ?
           AND (v.vstdate < ? OR (v.vstdate = ? AND v.vn < ?))
         ORDER BY v.vstdate ASC, v.vn ASC
         LIMIT 1`,
        [hn, String(visit.vn), fyRange.start, fyRange.end, serviceDate, serviceDate, String(visit.vn)],
      );
      if (fyRows[0]) {
        priorFiscalYearAdp = {
          vn: String(fyRows[0].vn),
          vstdate: sqlDate(fyRows[0].vstdate),
        };
      }
    }
  }

  const hasDiag =
    fundType === 'anemia_screening'
      ? Boolean(Number(visit.has_anemia_diag || 0))
      : fundType === 'syphilis_screening_male'
        ? true
        : Boolean(Number(visit.has_iron_diag || 0));

  const hasAdp =
    fundType === 'anemia_screening'
      ? Boolean(Number(visit.has_anemia_adp || 0))
      : fundType === 'syphilis_screening_male'
        ? Boolean(Number(visit.has_syphilis_adp || 0))
        : fundType === 'iron_supplement'
          ? Boolean(Number(visit.has_iron_adp || 0))
          : true;

  return {
    fundType,
    vn: String(visit.vn),
    hn,
    serviceDate,
    sex: String(visit.sex || '').trim(),
    age,
    ageMonths,
    isPregnant: Boolean(Number(visit.is_pregnant || 0)),
    hasAnemiaCbc: Boolean(Number(visit.has_anemia_cbc || 0)),
    hasAnemiaHbHct: Boolean(Number(visit.has_anemia_hbhct || 0)),
    hasSyphilisLabResult: Boolean(Number(visit.has_syphilis_lab_result || 0)),
    syphilisLabNames: visit.syphilis_lab_names ? String(visit.syphilis_lab_names) : '',
    hasIronMed: Boolean(Number(visit.has_iron_med || 0)),
    hasFerrokidMed: Boolean(Number(visit.has_ferrokid_med || 0)),
    hasDiag,
    hasAdp,
    priorFiscalYearAdp,
    catalogItems,
    requestedDiagCode: options.diagCode,
    requestedAdpCode: options.adpCode,
  };
};

const ensureAuditTable = async (connection: HospitalConnection) => {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS z_fdh_ppfs_screening_completion_audit (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      fund_type VARCHAR(64) NOT NULL,
      vn VARCHAR(13) NOT NULL,
      actor_user_id VARCHAR(64) NULL,
      actor_name VARCHAR(191) NULL,
      before_json LONGTEXT NOT NULL,
      action_json LONGTEXT NOT NULL,
      after_json LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ppfs_audit_fund_vn (fund_type, vn),
      KEY idx_ppfs_audit_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
};

const syncVnStatDxSlot = async (
  connection: HospitalConnection,
  vn: string,
  diagCode: string,
  existingDiagCodes: string[],
) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT pdx, dx0, dx1, dx2, dx3, dx4, dx5 FROM vn_stat WHERE vn = ? LIMIT 1`,
    [vn],
  );
  const v = rows[0];
  if (!v) return;
  const existing = [v.pdx, v.dx0, v.dx1, v.dx2, v.dx3, v.dx4, v.dx5]
    .map((c) => String(c || '').trim().toUpperCase().replace(/\./g, ''));
  if (existing.some((c) => existingDiagCodes.includes(c))) return;

  const slots = ['dx0', 'dx1', 'dx2', 'dx3', 'dx4', 'dx5'] as const;
  const emptySlot = slots.find((slot) => !String(v[slot] || '').trim());
  if (!emptySlot) return;

  await connection.query(`UPDATE vn_stat SET ${emptySlot} = ? WHERE vn = ? LIMIT 1`, [diagCode, vn]);
};

const runCompleteSingleOnConnection = async (
  connection: HospitalConnection,
  fundType: PpfsCompletionFundType,
  vn: string,
  actor: { id?: number | string | null; name?: string | null },
  catalogItemsCache: PpfsCatalogItem[],
  hospitalCode: string,
  options: { diagCode?: unknown; adpCode?: unknown } = {},
) => {
  let lockAcquired = false;
  const lockKey = `fdh-ppfs-completion:${fundType}:${vn}`;
  try {
    const [lockRows] = await connection.query<RowDataPacket[]>('SELECT GET_LOCK(?, 10) AS acquired', [lockKey]);
    lockAcquired = Number(lockRows[0]?.acquired || 0) === 1;
    if (!lockAcquired) throw new Error('visit นี้กำลังถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่');

    await connection.beginTransaction();
    const before = assessPpfsScreeningCompletion(
      await loadSnapshot(connection, fundType, vn, catalogItemsCache, true, options),
    );
    if (before.ready) {
      await connection.rollback();
      return {
        fundType,
        vn,
        changed: false,
        insertedDiag: null as string | null,
        insertedAdp: null as { icode: string; adpCode: string; name: string } | null,
        assessment: before,
      };
    }
    if (!before.canComplete) {
      await connection.rollback();
      throw new Error(before.blockers.join(' | '));
    }

    let insertedDiag: string | null = null;
    if (before.requiresDiag && !before.hasDiag && before.targetDiagCode) {
      const diagPlaceholders = before.existingDiagCodes.map(() => '?').join(',');
      const [diagResult] = await connection.query(
        `
        INSERT IGNORE INTO ovstdiag
          (ovst_diag_id, vn, icd10, hn, vstdate, vsttime, diagtype, icd103, hcode, doctor, hos_guid, dx_guid, update_datetime)
        SELECT Get_SerialNumber('ovst_diag_id'), o.vn, ?, o.hn, o.vstdate, o.vsttime, '2', LEFT(?, 3),
          COALESCE((SELECT NULLIF(hcode, '') FROM ovstdiag WHERE vn = o.vn LIMIT 1), ?),
          COALESCE((SELECT NULLIF(doctor, '') FROM ovstdiag WHERE vn = o.vn LIMIT 1), NULLIF(o.doctor, '')),
          UPPER(CONCAT('{', UUID(), '}')), UPPER(CONCAT('{', UUID(), '}')), NOW()
        FROM ovst o
        WHERE o.vn = ?
          AND NOT EXISTS (
            SELECT 1 FROM ovstdiag dx
            WHERE dx.vn = o.vn AND REPLACE(UPPER(dx.icd10), '.', '') IN (${diagPlaceholders})
          )
        `,
        [before.targetDiagCode, before.targetDiagCode, hospitalCode, vn, ...before.existingDiagCodes],
      );
      if (Number((diagResult as { affectedRows?: number }).affectedRows || 0) > 0) {
        insertedDiag = before.targetDiagCode;
        await syncVnStatDxSlot(connection, vn, before.targetDiagCode, before.existingDiagCodes);
      }
    }

    let insertedAdp: { icode: string; adpCode: string; name: string } | null = null;
    if (before.requiresAdp && !before.hasAdp && before.selectedCatalogItem) {
      const item = before.selectedCatalogItem;
      const adpPlaceholders = before.allowedAdpCodes.map(() => '?').join(',');
      const [insertResult] = await connection.query(
        `
        INSERT INTO opitemrece (
          hos_guid, vn, hn, an, icode, qty, drugusage, idr, iperday, iperdose, unitprice,
          vstdate, vsttime, doctor, rxdate, rxtime, sp_use, hcode, print, dep_code,
          finance_number, discount, use_right, node_id, order_no, sub_type, pttype, income,
          item_type, staff, paidst, item_no, last_modified, sum_price, cost,
          stock_department_id, command_doctor, opi_doctor_finance_type_id
        )
        SELECT UPPER(CONCAT('{', UUID(), '}')), o.vn, o.hn, NULL, ?, 1, '', 'N/A', 0, 0, ?,
          o.vstdate, o.vsttime, COALESCE(NULLIF(base.doctor, ''), o.doctor, ''), o.vstdate, o.vsttime,
          '', ?, 'N', COALESCE(NULLIF(base.dep_code, ''), NULLIF(o.main_dep, ''), '000'),
          base.finance_number, 0, base.use_right, '', NULL, '3', o.pttype, ?, '',
          COALESCE(NULLIF(base.staff, ''), o.staff, ''), COALESCE(NULLIF(base.paidst, ''), '02'),
          COALESCE((SELECT MAX(COALESCE(i.item_no, 0)) + 1 FROM opitemrece i WHERE i.vn = o.vn), 1),
          NOW(), ?, 0, NULL, NULL, NULL
        FROM ovst o
        LEFT JOIN opitemrece base ON base.hos_guid = (SELECT MIN(b.hos_guid) FROM opitemrece b WHERE b.vn = o.vn)
        WHERE o.vn = ?
          AND NOT EXISTS (
            SELECT 1 FROM opitemrece existing JOIN s_drugitems sd ON sd.icode = existing.icode
            WHERE existing.vn = o.vn AND TRIM(COALESCE(sd.nhso_adp_code, '')) IN (${adpPlaceholders})
          )
        `,
        [item.icode, item.unitprice, hospitalCode, item.income, item.unitprice, vn, ...before.allowedAdpCodes],
      );
      if (Number((insertResult as { affectedRows?: number }).affectedRows || 0) !== 1) {
        throw new Error(`เพิ่ม ADP ${item.adpCode} ไม่สำเร็จหรือมีรายการถูกเพิ่มพร้อมกัน`);
      }
      insertedAdp = { icode: item.icode, adpCode: item.adpCode, name: item.name };
    }

    const after = assessPpfsScreeningCompletion(
      await loadSnapshot(connection, fundType, vn, catalogItemsCache, true, options),
    );
    if (!after.ready) {
      throw new Error('ตรวจซ้ำหลังเติมข้อมูลแล้วยังไม่ครบ ระบบยกเลิกการบันทึกทั้งหมด');
    }

    await connection.query(
      `INSERT INTO z_fdh_ppfs_screening_completion_audit
         (fund_type, vn, actor_user_id, actor_name, before_json, action_json, after_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        fundType,
        vn,
        actor.id == null ? null : String(actor.id),
        String(actor.name || '').slice(0, 191) || null,
        JSON.stringify(before),
        JSON.stringify({ insertedDiag, insertedAdp, targetDiagCode: before.targetDiagCode, targetAdpCode: before.targetAdpCode }),
        JSON.stringify(after),
      ],
    );
    await connection.commit();
    return {
      fundType,
      vn,
      changed: Boolean(insertedDiag || insertedAdp),
      insertedDiag,
      insertedAdp,
      assessment: after,
    };
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    if (lockAcquired) {
      await connection.query('SELECT RELEASE_LOCK(?)', [lockKey]).catch(() => undefined);
    }
  }
};

export const completePpfsScreeningVisit = async (
  fundType: PpfsCompletionFundType,
  vn: string,
  actor: { id?: number | string | null; name?: string | null },
  options: { diagCode?: unknown; adpCode?: unknown } = {},
) => {
  if (activeHospitalDatabaseConfig.type !== 'mysql') {
    throw new Error('ฐาน HIS PostgreSQL เปิดใช้งานแบบอ่านอย่างเดียว จึงไม่สามารถเติมข้อมูลอัตโนมัติได้');
  }
  const cleanVn = String(vn || '').trim();
  if (!cleanVn) throw new Error('กรุณาระบุ VN');

  const connection = await getUTFConnection();
  try {
    await ensureAuditTable(connection);
    const [configRows] = await connection.query<RowDataPacket[]>('SELECT hospitalcode FROM opdconfig LIMIT 1');
    const hospitalCode = String(configRows[0]?.hospitalcode || '') || '00000';
    const catalogItems = await loadCatalogItemsForFund(connection, fundType);
    return await runCompleteSingleOnConnection(
      connection,
      fundType,
      cleanVn,
      actor,
      catalogItems,
      hospitalCode,
      options,
    );
  } finally {
    connection.release();
  }
};

export const completePpfsScreeningVisitsBulk = async (
  fundType: PpfsCompletionFundType,
  vns: string[],
  actor: { id?: number | string | null; name?: string | null },
  options: { diagCode?: unknown; adpCode?: unknown } = {},
) => {
  if (activeHospitalDatabaseConfig.type !== 'mysql') {
    throw new Error('ฐาน HIS PostgreSQL เปิดใช้งานแบบอ่านอย่างเดียว จึงไม่สามารถเติมข้อมูลอัตโนมัติได้');
  }
  const uniqueVns = [...new Set(vns.map((v) => String(v || '').trim()).filter(Boolean))].slice(0, 500);
  if (uniqueVns.length === 0) throw new Error('ไม่พบรายการ VN ที่ต้องการเติมข้อมูล');

  const connection = await getUTFConnection();
  try {
    await ensureAuditTable(connection);
    const [configRows] = await connection.query<RowDataPacket[]>('SELECT hospitalcode FROM opdconfig LIMIT 1');
    const hospitalCode = String(configRows[0]?.hospitalcode || '') || '00000';
    const catalogItems = await loadCatalogItemsForFund(connection, fundType);

    let updatedCount = 0;
    let diagAddedCount = 0;
    let adpAddedCount = 0;
    let skippedCount = 0;
    const failed: Array<{ vn: string; error: string }> = [];

    for (const vn of uniqueVns) {
      try {
        const res = await runCompleteSingleOnConnection(
          connection,
          fundType,
          vn,
          actor,
          catalogItems,
          hospitalCode,
          options,
        );
        if (res.changed) {
          updatedCount += 1;
          if (res.insertedDiag) diagAddedCount += 1;
          if (res.insertedAdp) adpAddedCount += 1;
        } else {
          skippedCount += 1;
        }
      } catch (err) {
        failed.push({ vn, error: err instanceof Error ? err.message : 'เติมข้อมูลไม่สำเร็จ' });
      }
    }

    return {
      fundType,
      totalRequested: uniqueVns.length,
      updatedCount,
      diagAddedCount,
      adpAddedCount,
      skippedCount,
      failedCount: failed.length,
      failed: failed.slice(0, 20),
    };
  } finally {
    connection.release();
  }
};
