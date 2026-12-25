export interface FundRuleCondition {
    id: string;
    label: string;
    detail?: string;
}

export interface FundRuleBand {
    id: string;
    label: string;
    ageLabel: string;
    labLabel: string;
    diagnosisLabel: string;
    adpLabel: string;
    fullCondition: string;
    shortLabel: string;
}

export interface FundRuleCatalogItem {
    id: string;
    name: string;
    summary: string;
    conditions: string[];
    caution?: string;
    bands?: FundRuleBand[];
}

export const FUND_RULE_CATALOG: Record<string, FundRuleCatalogItem> = {
    anemia_screening: {
        id: 'anemia_screening',
        name: 'คัดกรองโลหิตจาง',
        summary: 'คัดกรองโลหิตจางจากการขาดธาตุเหล็กตามช่วงอายุและชนิด Lab ที่กำหนด',
        conditions: [
            'หญิงอายุ 13-24 ปี (ไม่ตั้งครรภ์) ต้องมี Lab CBC + Diagnosis Z138 + ADP 13001',
            'อายุ 6-12 เดือน ต้องมี Lab Hb/Hct + Diagnosis Z130 + ADP 13001',
            'อายุ 3-6 ปี ต้องมี Lab Hb/Hct + Diagnosis Z130 + ADP 13001',
            'อัตรา หญิง 13-24 ปี (CBC) 65 บาท / เด็ก (Hb/Hct) 30 บาทต่อครั้งต่อช่วงอายุ ตามคู่มือ PPFS ปีงบประมาณ 2569',
        ],
        caution: 'ระบบจะแจ้งเฉพาะ visit ที่มีหลักฐานใกล้เข้าเงื่อนไข เช่น มี Lab, Diagnosis หรือ ADP อย่างใดอย่างหนึ่ง โดยกลุ่ม 13-24 ปีต้องเป็นเพศหญิงที่ไม่ตั้งครรภ์และใช้ Diagnosis Z138',
        bands: [
            {
                id: 'cbc_13_24y',
                label: 'CBC หญิง 13-24 ปี (ไม่ตั้งครรภ์)',
                ageLabel: 'หญิง 13-24 ปี (ไม่ตั้งครรภ์)',
                labLabel: 'Lab CBC',
                diagnosisLabel: 'Diagnosis Z138',
                adpLabel: 'ADP 13001',
                fullCondition: 'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก Lab CBC หญิง 13-24 ปี (ไม่ตั้งครรภ์) Diagnosis Z138 ADP 13001',
                shortLabel: 'คัดกรองโลหิตจาง CBC หญิง 13-24 ปี',
            },
            {
                id: 'hbhct_6_12m',
                label: 'Hb/Hct 6-12 เดือน',
                ageLabel: '6-12 เดือน',
                labLabel: 'Lab Hb/Hct',
                diagnosisLabel: 'Diagnosis Z130',
                adpLabel: 'ADP 13001',
                fullCondition: 'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก Lab Hb/Hct 6-12 เดือน Diagnosis Z130 ADP 13001',
                shortLabel: 'คัดกรองโลหิตจาง Hb/Hct 6-12 เดือน',
            },
            {
                id: 'hbhct_3_6y',
                label: 'Hb/Hct 3-6 ปี',
                ageLabel: '3-6 ปี',
                labLabel: 'Lab Hb/Hct',
                diagnosisLabel: 'Diagnosis Z130',
                adpLabel: 'ADP 13001',
                fullCondition: 'คัดกรองโลหิตจางจากการขาดธาตุเหล็ก Lab Hb/Hct 3-6 ปี Diagnosis Z130 ADP 13001',
                shortLabel: 'คัดกรองโลหิตจาง Hb/Hct 3-6 ปี',
            },
        ],
    },
};

export const getFundRule = (fundId: string) => FUND_RULE_CATALOG[fundId];

export const getAnemiaRuleBand = (item: any): FundRuleBand | undefined => {
    const bands = FUND_RULE_CATALOG.anemia_screening?.bands || [];
    const source = String(item?.anemia_match_source ?? '').toUpperCase();
    const backendBand = String(item?.anemia_age_band ?? '').trim();
    const ageMonths = Number(item?.age_month ?? item?.ageMonths ?? item?.age_months ?? -1);
    const ageYears = Number(item?.age_y ?? item?.age ?? -1);

    if (source.includes('13-24') || backendBand === '13-24 ปี' || (ageYears >= 13 && ageYears <= 24)) {
        return bands.find((band) => band.id === 'cbc_13_24y');
    }
    if (source.includes('6-12') || backendBand === '6-12 เดือน' || (ageMonths >= 6 && ageMonths <= 12)) {
        return bands.find((band) => band.id === 'hbhct_6_12m');
    }
    if (source.includes('3-6') || backendBand === '3-6 ปี' || (ageYears >= 3 && ageYears <= 6)) {
        return bands.find((band) => band.id === 'hbhct_3_6y');
    }

    return undefined;
};
