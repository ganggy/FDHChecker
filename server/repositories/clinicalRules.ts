import businessRules from '../config/business_rules.json';
import { SYPHILIS_SCREENING_NAME_PATTERN, SYPHILIS_SCREENING_ADP_CODES } from '../../src/utils/syphilisScreeningRules.js';
import { PALLIATIVE_DIAGNOSIS_GROUPS } from '../../src/config/palliativeDiagnosisCatalog.js';

export const ANEMIA_CBC_REGEX = 'CBC|COMPLETE BLOOD COUNT|FULL BLOOD COUNT|CBC WITHOUT SMEAR|CBC NO SMEAR|CBC W/O SMEAR|CBC W/O DIFF|ซีบีซี|ความสมบูรณ์ของเม็ดเลือด|เม็ดเลือดสมบูรณ์';
export const ANEMIA_HBHCT_REGEX = 'HB/HCT|HBHCT|HB HCT|HB-HCT|HB|HGB|HEMOGLOBIN|HCT|HEMATOCRIT|ฮีโมโกลบิน|ฮีมาโตคริต|ความเข้มข้นเลือด';
export const SYPHILIS_SCREENING_REGEX = SYPHILIS_SCREENING_NAME_PATTERN;
export const HEP_C_SCREENING_REGEX = 'ANTI[- ]?HCV|HCV[ -]?(AB|ANTIBODY)|HEPATITIS C.*(AB|ANTIBODY)|ไวรัสตับอักเสบซี';
export const HEP_B_SCREENING_REGEX = 'HBS[- ]?AG|HBsAg|HEPATITIS B SURFACE ANTIGEN|HEPATITIS B ANTIGEN|ไวรัสตับอักเสบบี';
export const MENTAL_HEALTH_COUNSELLING_REGEX = 'MENTAL|COUNSELL?ING|ST[- ]?5|9Q|สุขภาพจิต|ปรึกษา.*สุขภาพจิต|ความเครียด|ซึมเศร้า';
export const GENDER_AFFIRMING_HORMONE_REGEX = 'GENDER|HORMONE|ESTRADIOL|ESTROGEN|TESTOSTERONE|เพศสภาพ|ฮอร์โมน';
export const LATENT_TB_SCREENING_REGEX = 'IGRA|INTERFERON|QUANTIFERON|T[- ]?SPOT|LATENT TB|วัณโรคระยะแฝง';
export const OSTEOPOROSIS_SCREENING_REGEX = 'FRAX|DXA|DEXA|BMD|BONE DENS|OSTEOPOROSIS|กระดูกพรุน|มวลกระดูก';
export const TDAS_SCREENING_REGEX = 'TDAS|AUTIS|ออทิส|ออทิสติก';
export const TELEMED_ADP_CODE = String((businessRules as any)?.adp_codes?.telmed || 'TELMED').trim().toUpperCase();
export const TELEMED_EXPORT_CODE = String((businessRules as any)?.project_codes?.ovstist_tele || '5').trim();
export const ANC_DENTAL_EXAM_PROCEDURE_CODES = ((businessRules as any)?.adp_codes?.anc_dental_exam_procedures || ['2330011', '2330010']) as string[];
export const ANC_DENTAL_CLEAN_PROCEDURE_CODES = ((businessRules as any)?.adp_codes?.anc_dental_clean_procedures || ['2387010']) as string[];
export const ANC_DENTAL_EXAM_ICD9 = String((businessRules as any)?.adp_codes?.anc_dental_exam_icd9 || '8931').replace(/\./g, '').trim();
export const ANC_DENTAL_CLEAN_ICD9 = String((businessRules as any)?.adp_codes?.anc_dental_clean_icd9 || '9654').replace(/\./g, '').trim();
export const toSqlCodeList = (codes: string[]) => codes.map((code) => `'${String(code).replace(/'/g, "''")}'`).join(', ');
export const SYPHILIS_SCREENING_ADP_CODES_SQL = toSqlCodeList([...SYPHILIS_SCREENING_ADP_CODES]);
export const ANC_DENTAL_EXAM_PROCEDURE_CODES_SQL = toSqlCodeList(ANC_DENTAL_EXAM_PROCEDURE_CODES);
export const ANC_DENTAL_CLEAN_PROCEDURE_CODES_SQL = toSqlCodeList(ANC_DENTAL_CLEAN_PROCEDURE_CODES);

export const buildAnemiaLabExistsSql = (alias: string, labKind: 'cbc' | 'hbhct' | 'any' = 'any') => {
  const regex = labKind === 'cbc'
    ? ANEMIA_CBC_REGEX
    : labKind === 'hbhct'
      ? ANEMIA_HBHCT_REGEX
      : `${ANEMIA_CBC_REGEX}|${ANEMIA_HBHCT_REGEX}`;

  return `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      LEFT JOIN nondrugitems ndi ON ndi.icode = oo.icode
      LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
      WHERE oo.vn = ${alias}.vn
        AND (
          UPPER(COALESCE(ndi.name, sd.name, oo.icode)) REGEXP '${regex}'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM lab_head h
      JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
      JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
      WHERE h.vn = ${alias}.vn
        AND lo.lab_order_result IS NOT NULL
        AND lo.lab_order_result <> ''
        AND (
          UPPER(COALESCE(li.lab_items_name, '')) REGEXP '${regex}'
        )
    )
  )
`;
};

export const buildAnemiaCbcExistsSql = (alias: string) => buildAnemiaLabExistsSql(alias, 'cbc');
export const buildAnemiaHbHctExistsSql = (alias: string) => buildAnemiaLabExistsSql(alias, 'hbhct');

export const ANEMIA_CHILD_DX_CODES = ['Z130'];
export const ANEMIA_ADOLESCENT_DX_CODES = ['Z138'];
export const ANEMIA_PREGNANCY_DX_REGEX = '^(O[0-9]{2}|Z321|Z33|Z34|Z35|Z36)';

export const buildAnemiaPregnantSql = (ovstAlias: string, vnStatAlias: string = 'v') => `
  (
    EXISTS (
      SELECT 1
      FROM ovstdiag dx_preg
      WHERE dx_preg.vn = ${ovstAlias}.vn
        AND REPLACE(UPPER(COALESCE(dx_preg.icd10, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    )
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.pdx, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx0, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx1, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx2, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx3, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx4, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
    OR REPLACE(UPPER(COALESCE(${vnStatAlias}.dx5, '')), '.', '') REGEXP '${ANEMIA_PREGNANCY_DX_REGEX}'
  )
`;

export const buildAnemiaFallbackSql = (
  alias: string,
  labKind: 'cbc' | 'hbhct' | 'any' = 'hbhct',
  dxCodes: string[] = ['Z130', 'Z138'],
) => `
  EXISTS (
    SELECT 1
    FROM ovstdiag dx
    WHERE dx.vn = ${alias}.vn
      AND REPLACE(UPPER(dx.icd10), '.', '') IN (${toSqlCodeList(dxCodes)})
  )
  AND ${buildAnemiaLabExistsSql(alias, labKind)}
`;

export const buildAnemiaAgeBandSql = (visitAlias: string, vnStatAlias: string = 'v') => `
  CASE
    WHEN ${vnStatAlias}.age_y BETWEEN 13 AND 24
      AND COALESCE(${vnStatAlias}.sex, pt.sex) = '2'
      AND NOT (${buildAnemiaPregnantSql(visitAlias, vnStatAlias)})
      THEN '13-24 ปี'
    WHEN TIMESTAMPDIFF(MONTH, pt.birthday, ${visitAlias}.vstdate) BETWEEN 6 AND 12 THEN '6-12 เดือน'
    WHEN ${vnStatAlias}.age_y BETWEEN 3 AND 6 THEN '3-6 ปี'
    ELSE NULL
  END
`;

export const buildAnemiaAgeEligibleSql = (visitAlias: string, vnStatAlias: string = 'v') => `
  (
    (
      ${vnStatAlias}.age_y BETWEEN 13 AND 24
      AND COALESCE(${vnStatAlias}.sex, pt.sex) = '2'
      AND NOT (${buildAnemiaPregnantSql(visitAlias, vnStatAlias)})
    )
    OR TIMESTAMPDIFF(MONTH, pt.birthday, ${visitAlias}.vstdate) BETWEEN 6 AND 12
    OR ${vnStatAlias}.age_y BETWEEN 3 AND 6
  )
`;

export const buildAnemiaBandDiagMatchSql = (ovstAlias: string, vnStatAlias: string = 'v') => `
  (
    CASE
      WHEN ${vnStatAlias}.age_y BETWEEN 13 AND 24
        THEN ${buildDiagnosisMatchSql(ovstAlias, vnStatAlias, ANEMIA_ADOLESCENT_DX_CODES)}
      WHEN TIMESTAMPDIFF(MONTH, pt.birthday, ${ovstAlias}.vstdate) BETWEEN 6 AND 12
        OR ${vnStatAlias}.age_y BETWEEN 3 AND 6
        THEN ${buildDiagnosisMatchSql(ovstAlias, vnStatAlias, ANEMIA_CHILD_DX_CODES)}
      ELSE ${buildDiagnosisMatchSql(ovstAlias, vnStatAlias, ANEMIA_DX_CODES)}
    END
  )
`;

export const buildNoDmDiagnosisSql = (ovstAlias: string, vnStatAlias: string) => `
  (
    NOT EXISTS (
      SELECT 1
      FROM ovstdiag dx_dm
      WHERE dx_dm.vn = ${ovstAlias}.vn
        AND REPLACE(UPPER(COALESCE(dx_dm.icd10, '')), '.', '') REGEXP '^E1[0-4]'
    )
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.pdx, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx0, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx1, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx2, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx3, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx4, '')), '.', '') NOT REGEXP '^E1[0-4]'
    AND REPLACE(UPPER(COALESCE(${vnStatAlias}.dx5, '')), '.', '') NOT REGEXP '^E1[0-4]'
  )
`;

export const buildFpgLabExistsSql = (alias: string) => `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      LEFT JOIN nondrugitems ndi ON ndi.icode = oo.icode
      LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
      WHERE oo.vn = ${alias}.vn
        AND UPPER(COALESCE(ndi.name, sd.name, oo.icode)) REGEXP '(^|[^A-Z])(FPG|FBS)([^A-Z]|$)|FASTING PLASMA GLUCOSE|FASTING BLOOD SUGAR|GLUCOSE FASTING'
    )
    OR EXISTS (
      SELECT 1
      FROM lab_head h
      JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
      JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
      WHERE h.vn = ${alias}.vn
        AND lo.lab_order_result IS NOT NULL
        AND lo.lab_order_result <> ''
        AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '(^|[^A-Z])(FPG|FBS)([^A-Z]|$)|FASTING PLASMA GLUCOSE|FASTING BLOOD SUGAR|GLUCOSE FASTING'
    )
  )
`;

export const buildServiceOrLabNameExistsSql = (alias: string, regex: string) => `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      LEFT JOIN nondrugitems ndi ON ndi.icode = oo.icode
      LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
      WHERE oo.vn = ${alias}.vn
        AND UPPER(COALESCE(ndi.name, sd.name, oo.icode)) REGEXP '${regex}'
    )
    OR EXISTS (
      SELECT 1
      FROM lab_head h
      JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
      JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
      WHERE h.vn = ${alias}.vn
        AND lo.lab_order_result IS NOT NULL
        AND lo.lab_order_result <> ''
        AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '${regex}'
    )
  )
`;

export const buildTelemedExistsSql = (visitAlias: string, ovstistAlias: string) => `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      JOIN s_drugitems d ON d.icode = oo.icode
      WHERE oo.vn = ${visitAlias}.vn
        AND UPPER(COALESCE(d.nhso_adp_code, '')) = '${TELEMED_ADP_CODE}'
      LIMIT 1
    )
    OR COALESCE(${ovstistAlias}.export_code, '') = '${TELEMED_EXPORT_CODE}'
  )
`;

export const buildPregLabExistsSql = (alias: string) => `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      LEFT JOIN nondrugitems ndi ON ndi.icode = oo.icode
      LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
      WHERE oo.vn = ${alias}.vn
        AND (
          UPPER(COALESCE(ndi.name, sd.name, oo.icode)) REGEXP '(^|[^A-Z])(UPT|URINE PREGNANCY TEST|PREG TEST|PREGNANCY TEST|HCG|BETA HCG)([^A-Z]|$)'
          OR COALESCE(sd.nhso_adp_code, '') = '31101'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM lab_head h
      JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
      JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
      WHERE h.vn = ${alias}.vn
        AND lo.lab_order_result IS NOT NULL
        AND lo.lab_order_result <> ''
        AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '(^|[^A-Z])(UPT|URINE PREGNANCY TEST|PREG TEST|PREGNANCY TEST|HCG|BETA HCG)([^A-Z]|$)'
    )
  )
`;

export const buildPostIronMedExistsSql = (alias: string) => `
  EXISTS (
    SELECT 1
    FROM opitemrece oo
    LEFT JOIN drugitems di ON di.icode = oo.icode
    LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
    WHERE oo.vn = ${alias}.vn
      AND UPPER(CONCAT_WS(' ', COALESCE(di.name, ''), COALESCE(sd.name, ''))) REGEXP 'FERROUS|TRIFERDINE|FEROFOLIC|FOLIC|IRON'
  )
`;

export const buildFerrokidMedExistsSql = (alias: string) => `
  EXISTS (
    SELECT 1
    FROM opitemrece oo
    LEFT JOIN drugitems di ON di.icode = oo.icode
    LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
    WHERE oo.vn = ${alias}.vn
      AND UPPER(CONCAT_WS(' ', COALESCE(di.name, ''), COALESCE(sd.name, ''))) REGEXP 'FERROKID|FERRO KID|FERRO-KID|KID.*IRON|IRON.*KID'
  )
`;

export const IRON_SUPPLEMENT_DIDS = [
  '202030120137819920381422', '100488000004203120381169', '100489000004320121881267',
  '100488000004203121781674', '100488000004203120381442', '100488000004203120381013',
  '100488000004203121781144', '100488000004203120381053', '100488000004203120381144',
  '100488000004203120381271', '100488000004203120381341', '100488000004203120381626',
  '100488000004203121881626', '100488000004203121881442', '100488000004203121881553',
  '100489000004192121881506', '100489000004320120381122', '100489000004320120381506',
  '100489000004203120381555', '100489000004203120381084', '100489000004203120381144',
  '100489000004203120381619', '100489000004203120381477', '100489000004203120381544',
  '100489000004203120381546',
] as const;

export const IRON_SUPPLEMENT_DIDS_SQL = IRON_SUPPLEMENT_DIDS.map((id) => `'${id}'`).join(',');

export const buildIronSupplementMedExistsSql = (alias: string) => `
  EXISTS (
    SELECT 1
    FROM opitemrece oo
    LEFT JOIN drugitems d ON d.icode = oo.icode
    WHERE oo.vn = ${alias}.vn
      AND (
        d.did IN (${IRON_SUPPLEMENT_DIDS_SQL})
        OR UPPER(COALESCE(d.name, '')) LIKE '%FERROUS%'
        OR UPPER(COALESCE(d.name, '')) LIKE '%F-TAB%'
      )
  )
`;

export const UPT_DX_CODES = ['Z320', 'Z321'];
export const FPG_DX_CODES = ['Z131', 'Z133', 'Z136'];
export const CHOL_DX_CODES = ['Z136'];
export const ANEMIA_DX_CODES = ['Z130', 'Z138'];
export const IRON_DX_CODES = ['Z130'];
export const POSTNATAL_CARE_DX_CODES = ['Z390', 'Z391', 'Z392'];
export const POSTNATAL_SUPPLEMENT_DX_CODES = ['Z391', 'Z392'];
export const PILL_DX_CODES = ['Z304'];
export const PALLIATIVE_SERVICE_DX_CODES = ['Z515', 'Z718'];
export const PALLIATIVE_ELIGIBLE_DX_CODES = PALLIATIVE_DIAGNOSIS_GROUPS
  .filter((group) => group.id !== 'palliative-service')
  .flatMap((group) => group.codes)
  .map((code) => code.replace(/\./g, '').toUpperCase());
export const PALLIATIVE_ELIGIBLE_DX_CODES_SQL = toSqlCodeList(PALLIATIVE_ELIGIBLE_DX_CODES);

export const ANC_LAB_1_REGEX = {
  cbc: 'CBC|COMPLETE BLOOD COUNT',
  dcip: '(^|[^A-Z])DCIP([^A-Z]|$)',
  abo: 'ABO|ABO/RH|BLOOD GROUP|CELL GROUPING',
  rh: '(^|[^A-Z])RH([^A-Z]|$)|RH GROUP|GROUPING TUBE METHOD',
  hbsag: 'HBS[- ]?AG|HEPATITIS B SURFACE ANTIGEN|HBSAG',
  syphilis: SYPHILIS_SCREENING_REGEX,
  hiv: 'ANTI-?HIV|HIV-AB|HIV AB|HIV.*RAPID|RAPID.*HIV',
};

export const ANC_LAB_2_REGEX = {
  hiv: 'ANTI-?HIV|HIV-AB|HIV AB|HIV.*RAPID|RAPID.*HIV',
  syphilis: SYPHILIS_SCREENING_REGEX,
  cbc: 'CBC|COMPLETE BLOOD COUNT',
};


// รหัสหัตถการแพทย์แผนไทยตาม health_med_operation_item ของ HOSxP (900-77-xx / 900-78-xx)
// U59-U62 เป็นรหัสวินิจฉัย ไม่ใช่หัตถการ; ชุดพอกเข่า 87x-78-11 ตรวจแยกในกองทุน knee
export const TTM_OPERATION_REGEX = {
  massage: '^90078(1[0-2]|18|19)$|^87[1-4]7810$',
  compress: '^9007820$|^87[1-4]7820$',
  steam: '^9007800$|^8707830$',
  postnatal: '^90077(1[0-7]|2[0-2]|30|48|49)$',
};

export const buildTtmOperationMatchSql = (field: string, kind: keyof typeof TTM_OPERATION_REGEX) =>
  `REPLACE(${field}, '-', '') REGEXP '${TTM_OPERATION_REGEX[kind]}'`;

// 1B0060 = ผลลบ, 1B0061 = ผลบวก; ADP 90005 คือรายการเบิก Fit test
export const FIT_TEST_PP_CODES_SQL = "'1B0060', '1B0061'";
export const FIT_TEST_ADP_CODE = '90005';
export const FIT_TEST_NAME_REGEX = '(^|[^A-Z])FIT([^A-Z]|$)';

export const buildAncLab1CompleteSql = (alias: string) => `
  (${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.cbc)}
    OR ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.dcip)})
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.abo)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.rh)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.hbsag)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.syphilis)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_1_REGEX.hiv)}
`;

export const buildAncLab1IdentifySql = (alias: string) => `
  ${buildAncLab1CompleteSql(alias)}
`;

export const buildAncLab2CompleteSql = (alias: string) => `
  ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_2_REGEX.hiv)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_2_REGEX.syphilis)}
`;

export const buildAncLab2IdentifySql = (alias: string) => `
  ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_2_REGEX.hiv)}
  AND ${buildServiceOrLabNameExistsSql(alias, ANC_LAB_2_REGEX.syphilis)}
`;

export const buildDxInSql = (expr: string, codes: string[]) =>
  `REPLACE(UPPER(COALESCE(${expr}, '')), '.', '') IN (${codes.map(code => `'${code}'`).join(',')})`;

export const buildVisitDiagnosisExistsSql = (alias: string, codes: string[]) => `
  EXISTS (
    SELECT 1
    FROM ovstdiag dx
    WHERE dx.vn = ${alias}.vn
      AND REPLACE(UPPER(dx.icd10), '.', '') IN (${codes.map(code => `'${code}'`).join(',')})
  )
`;

export const buildDiagnosisMatchSql = (alias: string, vnStatAlias: string, codes: string[]) => `
  (
    ${buildVisitDiagnosisExistsSql(alias, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.pdx`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx0`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx1`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx2`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx3`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx4`, codes)}
    OR ${buildDxInSql(`${vnStatAlias}.dx5`, codes)}
  )
`;

export const buildCholNamedLabExistsSql = (alias: string, nameRegex: string) => `
  (
    EXISTS (
      SELECT 1
      FROM opitemrece oo
      LEFT JOIN nondrugitems ndi ON ndi.icode = oo.icode
      LEFT JOIN s_drugitems sd ON sd.icode = oo.icode
      WHERE oo.vn = ${alias}.vn
        AND UPPER(COALESCE(ndi.name, sd.name, oo.icode)) REGEXP '${nameRegex}'
    )
    OR EXISTS (
      SELECT 1
      FROM lab_head h
      JOIN lab_order lo ON h.lab_order_number = lo.lab_order_number
      JOIN lab_items li ON lo.lab_items_code = li.lab_items_code
      WHERE h.vn = ${alias}.vn
        AND lo.lab_order_result IS NOT NULL
        AND lo.lab_order_result <> ''
        AND UPPER(COALESCE(li.lab_items_name, '')) REGEXP '${nameRegex}'
    )
  )
`;

// PPFS 2568 requires evidence for both Total Cholesterol and HDL, not either one.
export const buildCholLabExistsSql = (alias: string) => `
  (
    ${buildCholNamedLabExistsSql(alias, 'TOTAL.*CHOLESTEROL|CHOLESTEROL.*TOTAL|^CHOLESTEROL$')}
    AND ${buildCholNamedLabExistsSql(alias, 'HDL|HIGH[[:space:]_-]*DENSITY[[:space:]_-]*LIPOPROTEIN')}
  )
`;

