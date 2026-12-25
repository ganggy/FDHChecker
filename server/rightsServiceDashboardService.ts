import { getUTFConnection } from './db.js';
import { readHospitalSchema } from './hospitalSchema.js';

export type RightsDashboardPeriodMode = 'day' | 'month' | 'year';
export type RightsDashboardPatientType = 'ALL' | 'OPD' | 'IPD';
export type RightsDashboardFundGroup = 'UCS' | 'OFC' | 'LGO' | 'SSS' | 'CASH' | 'OTHER';

export interface RightsDashboardQuery {
  startDate: string;
  endDate: string;
  periodMode?: RightsDashboardPeriodMode;
  patientType?: RightsDashboardPatientType;
  fundGroup?: string;
}

export interface RawServiceAggregateRow {
  period_key: string;
  pttype: string;
  pttype_name: string;
  hipdata_code: string;
  visits: number;
  patients: number;
  total_income: number;
  receipt_amount: number;
  claimable_amount: number;
  paid_money: number;
  total_adjrw: number;
  total_los: number;
}

export interface RightsPttypeBreakdownRow {
  pttype: string;
  pttypeName: string;
  hipdataCode: string;
  fundGroup: RightsDashboardFundGroup;
  fundGroupLabel: string;
  opdVisits: number;
  opdPatients: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdPatients: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
}

export interface RightsFundGroupRow {
  fundGroup: RightsDashboardFundGroup;
  fundGroupLabel: string;
  pttypeCount: number;
  opdVisits: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
  incomeSharePct: number;
}

export interface RightsTimelineRow {
  periodKey: string;
  periodLabel: string;
  opdVisits: number;
  opdIncome: number;
  opdReceipt: number;
  opdClaimable: number;
  ipdVisits: number;
  ipdIncome: number;
  ipdReceipt: number;
  ipdClaimable: number;
  ipdAdjrw: number;
  ipdCmi: number;
  ipdLos: number;
  totalVisits: number;
  totalIncome: number;
  totalReceipt: number;
  totalClaimable: number;
}

export interface RightsServiceDashboardResponse {
  query: {
    startDate: string;
    endDate: string;
    periodMode: RightsDashboardPeriodMode;
    patientType: RightsDashboardPatientType;
    fundGroup: string;
  };
  summary: {
    totalVisits: number;
    totalIncome: number;
    totalReceiptAmount: number;
    totalClaimableAmount: number;
    claimablePct: number;
    opd: {
      visits: number;
      totalIncome: number;
      receiptAmount: number;
      claimableAmount: number;
    };
    ipd: {
      visits: number;
      totalIncome: number;
      receiptAmount: number;
      claimableAmount: number;
      totalAdjrw: number;
      cmi: number;
      totalLos: number;
    };
  };
  byFundGroup: RightsFundGroupRow[];
  byPttype: RightsPttypeBreakdownRow[];
  timeline: RightsTimelineRow[];
}

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

const FUND_GROUP_LABELS: Record<RightsDashboardFundGroup, string> = {
  UCS: 'บัตรทอง (UCS)',
  OFC: 'ข้าราชการ (OFC)',
  LGO: 'อปท. (LGO)',
  SSS: 'ประกันสังคม (SSS)',
  CASH: 'ชำระเงินเอง / พรบ.',
  OTHER: 'สิทธิอื่นๆ',
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const round4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

export const classifyRightsFundGroup = (hipdataCode: unknown, pttypeName: unknown): RightsDashboardFundGroup => {
  const hip = String(hipdataCode ?? '').trim().toUpperCase();
  const name = String(pttypeName ?? '').trim().toUpperCase();

  if (hip === 'UCS' || hip === 'UC' || hip === 'WEL' || hip.startsWith('UC') || name.includes('บัตรทอง') || name.includes('ประกันสุขภาพถ้วนหน้า')) {
    return 'UCS';
  }
  if (hip === 'OFC' || hip === 'CS' || hip === 'CSCD' || name.includes('ข้าราชการ') || name.includes('กรมบัญชีกลาง') || name.includes('รัฐวิสาหกิจ')) {
    return 'OFC';
  }
  if (hip === 'LGO' || hip === 'BKK' || name.includes('อปท') || name.includes('ท้องถิ่น')) {
    return 'LGO';
  }
  if (hip === 'SSS' || hip === 'SSI' || name.includes('ประกันสังคม')) {
    return 'SSS';
  }
  if (hip === 'A1' || hip === 'A9' || hip === 'PAY' || name.includes('ชำระเงิน') || name.includes('เงินสด') || name.includes('พ.ร.บ.') || name.includes('พรบ')) {
    return 'CASH';
  }
  return 'OTHER';
};

export const formatThaiPeriodLabel = (periodKey: string, mode: RightsDashboardPeriodMode): string => {
  const clean = String(periodKey || '').trim();
  if (mode === 'year' && /^\d{4}$/.test(clean)) {
    return `พ.ศ. ${Number(clean) + 543}`;
  }
  if (mode === 'month' && /^\d{4}-\d{2}$/.test(clean)) {
    const [y, m] = clean.split('-').map(Number);
    if (m >= 1 && m <= 12) return `${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
  }
  if (mode === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-').map(Number);
    if (m >= 1 && m <= 12) return `${String(d).padStart(2, '0')} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
  }
  return clean || '-';
};

export const aggregateRightsDashboardData = (
  opdRows: RawServiceAggregateRow[],
  ipdRows: RawServiceAggregateRow[],
  query: {
    startDate: string;
    endDate: string;
    periodMode: RightsDashboardPeriodMode;
    patientType: RightsDashboardPatientType;
    fundGroup: string;
  },
): RightsServiceDashboardResponse => {
  const filterFund = String(query.fundGroup || 'ALL').trim().toUpperCase();
  const pttypeMap = new Map<string, RightsPttypeBreakdownRow>();
  const timelineMap = new Map<string, RightsTimelineRow>();

  const ensurePttype = (pttype: string, pttypeName: string, hipdataCode: string, fg: RightsDashboardFundGroup) => {
    const key = pttype || 'UNKNOWN';
    let row = pttypeMap.get(key);
    if (!row) {
      row = {
        pttype: key,
        pttypeName: pttypeName || `สิทธิ ${key}`,
        hipdataCode: hipdataCode || '-',
        fundGroup: fg,
        fundGroupLabel: FUND_GROUP_LABELS[fg],
        opdVisits: 0,
        opdPatients: 0,
        opdIncome: 0,
        opdReceipt: 0,
        opdClaimable: 0,
        ipdVisits: 0,
        ipdPatients: 0,
        ipdIncome: 0,
        ipdReceipt: 0,
        ipdClaimable: 0,
        ipdAdjrw: 0,
        ipdCmi: 0,
        ipdLos: 0,
        totalVisits: 0,
        totalIncome: 0,
        totalReceipt: 0,
        totalClaimable: 0,
      };
      pttypeMap.set(key, row);
    }
    return row;
  };

  const ensurePeriod = (periodKey: string) => {
    let row = timelineMap.get(periodKey);
    if (!row) {
      row = {
        periodKey,
        periodLabel: formatThaiPeriodLabel(periodKey, query.periodMode),
        opdVisits: 0,
        opdIncome: 0,
        opdReceipt: 0,
        opdClaimable: 0,
        ipdVisits: 0,
        ipdIncome: 0,
        ipdReceipt: 0,
        ipdClaimable: 0,
        ipdAdjrw: 0,
        ipdCmi: 0,
        ipdLos: 0,
        totalVisits: 0,
        totalIncome: 0,
        totalReceipt: 0,
        totalClaimable: 0,
      };
      timelineMap.set(periodKey, row);
    }
    return row;
  };

  if (query.patientType !== 'IPD') {
    for (const r of opdRows) {
      const fg = classifyRightsFundGroup(r.hipdata_code, r.pttype_name);
      if (filterFund !== 'ALL' && fg !== filterFund) continue;
      const visits = Number(r.visits || 0);
      const patients = Number(r.patients || 0);
      const income = Number(r.total_income || 0);
      const receipt = Number(r.receipt_amount || 0);
      const claimable = Number(r.claimable_amount || 0);

      const pt = ensurePttype(String(r.pttype || ''), String(r.pttype_name || ''), String(r.hipdata_code || ''), fg);
      pt.opdVisits += visits;
      pt.opdPatients += patients;
      pt.opdIncome += income;
      pt.opdReceipt += receipt;
      pt.opdClaimable += claimable;

      const tl = ensurePeriod(String(r.period_key || ''));
      tl.opdVisits += visits;
      tl.opdIncome += income;
      tl.opdReceipt += receipt;
      tl.opdClaimable += claimable;
    }
  }

  if (query.patientType !== 'OPD') {
    for (const r of ipdRows) {
      const fg = classifyRightsFundGroup(r.hipdata_code, r.pttype_name);
      if (filterFund !== 'ALL' && fg !== filterFund) continue;
      const visits = Number(r.visits || 0);
      const patients = Number(r.patients || 0);
      const income = Number(r.total_income || 0);
      const receipt = Number(r.receipt_amount || 0);
      const claimable = Number(r.claimable_amount || 0);
      const adjrw = Number(r.total_adjrw || 0);
      const los = Number(r.total_los || 0);

      const pt = ensurePttype(String(r.pttype || ''), String(r.pttype_name || ''), String(r.hipdata_code || ''), fg);
      pt.ipdVisits += visits;
      pt.ipdPatients += patients;
      pt.ipdIncome += income;
      pt.ipdReceipt += receipt;
      pt.ipdClaimable += claimable;
      pt.ipdAdjrw += adjrw;
      pt.ipdLos += los;

      const tl = ensurePeriod(String(r.period_key || ''));
      tl.ipdVisits += visits;
      tl.ipdIncome += income;
      tl.ipdReceipt += receipt;
      tl.ipdClaimable += claimable;
      tl.ipdAdjrw += adjrw;
      tl.ipdLos += los;
    }
  }

  const byPttype = [...pttypeMap.values()]
    .map((row) => ({
      ...row,
      opdIncome: round2(row.opdIncome),
      opdReceipt: round2(row.opdReceipt),
      opdClaimable: round2(row.opdClaimable),
      ipdIncome: round2(row.ipdIncome),
      ipdReceipt: round2(row.ipdReceipt),
      ipdClaimable: round2(row.ipdClaimable),
      ipdAdjrw: round4(row.ipdAdjrw),
      ipdCmi: row.ipdVisits > 0 ? round4(row.ipdAdjrw / row.ipdVisits) : 0,
      totalVisits: row.opdVisits + row.ipdVisits,
      totalIncome: round2(row.opdIncome + row.ipdIncome),
      totalReceipt: round2(row.opdReceipt + row.ipdReceipt),
      totalClaimable: round2(row.opdClaimable + row.ipdClaimable),
    }))
    .sort((a, b) => b.totalIncome - a.totalIncome || b.totalVisits - a.totalVisits);

  const summary = {
    totalVisits: 0,
    totalIncome: 0,
    totalReceiptAmount: 0,
    totalClaimableAmount: 0,
    claimablePct: 0,
    opd: { visits: 0, totalIncome: 0, receiptAmount: 0, claimableAmount: 0 },
    ipd: { visits: 0, totalIncome: 0, receiptAmount: 0, claimableAmount: 0, totalAdjrw: 0, cmi: 0, totalLos: 0 },
  };

  const fgMap = new Map<RightsDashboardFundGroup, RightsFundGroupRow>();
  for (const row of byPttype) {
    summary.opd.visits += row.opdVisits;
    summary.opd.totalIncome += row.opdIncome;
    summary.opd.receiptAmount += row.opdReceipt;
    summary.opd.claimableAmount += row.opdClaimable;
    summary.ipd.visits += row.ipdVisits;
    summary.ipd.totalIncome += row.ipdIncome;
    summary.ipd.receiptAmount += row.ipdReceipt;
    summary.ipd.claimableAmount += row.ipdClaimable;
    summary.ipd.totalAdjrw += row.ipdAdjrw;
    summary.ipd.totalLos += row.ipdLos;

    let fgRow = fgMap.get(row.fundGroup);
    if (!fgRow) {
      fgRow = {
        fundGroup: row.fundGroup,
        fundGroupLabel: row.fundGroupLabel,
        pttypeCount: 0,
        opdVisits: 0,
        opdIncome: 0,
        opdReceipt: 0,
        opdClaimable: 0,
        ipdVisits: 0,
        ipdIncome: 0,
        ipdReceipt: 0,
        ipdClaimable: 0,
        ipdAdjrw: 0,
        ipdCmi: 0,
        ipdLos: 0,
        totalVisits: 0,
        totalIncome: 0,
        totalReceipt: 0,
        totalClaimable: 0,
        incomeSharePct: 0,
      };
      fgMap.set(row.fundGroup, fgRow);
    }
    fgRow.pttypeCount += 1;
    fgRow.opdVisits += row.opdVisits;
    fgRow.opdIncome += row.opdIncome;
    fgRow.opdReceipt += row.opdReceipt;
    fgRow.opdClaimable += row.opdClaimable;
    fgRow.ipdVisits += row.ipdVisits;
    fgRow.ipdIncome += row.ipdIncome;
    fgRow.ipdReceipt += row.ipdReceipt;
    fgRow.ipdClaimable += row.ipdClaimable;
    fgRow.ipdAdjrw += row.ipdAdjrw;
    fgRow.ipdLos += row.ipdLos;
  }

  summary.opd.totalIncome = round2(summary.opd.totalIncome);
  summary.opd.receiptAmount = round2(summary.opd.receiptAmount);
  summary.opd.claimableAmount = round2(summary.opd.claimableAmount);
  summary.ipd.totalIncome = round2(summary.ipd.totalIncome);
  summary.ipd.receiptAmount = round2(summary.ipd.receiptAmount);
  summary.ipd.claimableAmount = round2(summary.ipd.claimableAmount);
  summary.ipd.totalAdjrw = round4(summary.ipd.totalAdjrw);
  summary.ipd.cmi = summary.ipd.visits > 0 ? round4(summary.ipd.totalAdjrw / summary.ipd.visits) : 0;

  summary.totalVisits = summary.opd.visits + summary.ipd.visits;
  summary.totalIncome = round2(summary.opd.totalIncome + summary.ipd.totalIncome);
  summary.totalReceiptAmount = round2(summary.opd.receiptAmount + summary.ipd.receiptAmount);
  summary.totalClaimableAmount = round2(summary.opd.claimableAmount + summary.ipd.claimableAmount);
  summary.claimablePct = summary.totalIncome > 0 ? round2((summary.totalClaimableAmount / summary.totalIncome) * 100) : 0;

  const byFundGroup = [...fgMap.values()]
    .map((fg) => {
      const totalIncome = round2(fg.opdIncome + fg.ipdIncome);
      return {
        ...fg,
        opdIncome: round2(fg.opdIncome),
        opdReceipt: round2(fg.opdReceipt),
        opdClaimable: round2(fg.opdClaimable),
        ipdIncome: round2(fg.ipdIncome),
        ipdReceipt: round2(fg.ipdReceipt),
        ipdClaimable: round2(fg.ipdClaimable),
        ipdAdjrw: round4(fg.ipdAdjrw),
        ipdCmi: fg.ipdVisits > 0 ? round4(fg.ipdAdjrw / fg.ipdVisits) : 0,
        totalVisits: fg.opdVisits + fg.ipdVisits,
        totalIncome,
        totalReceipt: round2(fg.opdReceipt + fg.ipdReceipt),
        totalClaimable: round2(fg.opdClaimable + fg.ipdClaimable),
        incomeSharePct: summary.totalIncome > 0 ? round2((totalIncome / summary.totalIncome) * 100) : 0,
      };
    })
    .sort((a, b) => b.totalIncome - a.totalIncome);

  const timeline = [...timelineMap.values()]
    .map((tl) => ({
      ...tl,
      opdIncome: round2(tl.opdIncome),
      opdReceipt: round2(tl.opdReceipt),
      opdClaimable: round2(tl.opdClaimable),
      ipdIncome: round2(tl.ipdIncome),
      ipdReceipt: round2(tl.ipdReceipt),
      ipdClaimable: round2(tl.ipdClaimable),
      ipdAdjrw: round4(tl.ipdAdjrw),
      ipdCmi: tl.ipdVisits > 0 ? round4(tl.ipdAdjrw / tl.ipdVisits) : 0,
      totalVisits: tl.opdVisits + tl.ipdVisits,
      totalIncome: round2(tl.opdIncome + tl.ipdIncome),
      totalReceipt: round2(tl.opdReceipt + tl.ipdReceipt),
      totalClaimable: round2(tl.opdClaimable + tl.ipdClaimable),
    }))
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

  return {
    query,
    summary,
    byFundGroup,
    byPttype,
    timeline,
  };
};

export const getRightsServiceDashboard = async (
  params: RightsDashboardQuery,
): Promise<RightsServiceDashboardResponse> => {
  const startDate = String(params.startDate || '').trim();
  const endDate = String(params.endDate || startDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new Error('กรุณาระบุวันที่เริ่มต้นและสิ้นสุดในรูปแบบ YYYY-MM-DD');
  }
  const periodMode: RightsDashboardPeriodMode =
    params.periodMode === 'month' || params.periodMode === 'year' ? params.periodMode : 'day';
  const patientType: RightsDashboardPatientType =
    params.patientType === 'OPD' || params.patientType === 'IPD' ? params.patientType : 'ALL';
  const fundGroup = String(params.fundGroup || 'ALL').trim().toUpperCase();

  const dateFmt = periodMode === 'year' ? '%Y' : periodMode === 'month' ? '%Y-%m' : '%Y-%m-%d';

  const conn = await getUTFConnection();
  try {
    const has = await readHospitalSchema(conn, ['ovst', 'vn_stat', 'ipt', 'an_stat', 'pttype']);

    const vnIncomeCol = has('vn_stat', 'income') ? 'COALESCE(v.income, 0)' : '0';
    const vnRcptCol = has('vn_stat', 'rcpt_money') ? 'COALESCE(v.rcpt_money, 0)' : '0';
    const vnUcCol = has('vn_stat', 'uc_money') ? 'COALESCE(v.uc_money, 0)' : '0';
    const vnPaidCol = has('vn_stat', 'paid_money') ? 'COALESCE(v.paid_money, 0)' : '0';

    const anIncomeCol = has('an_stat', 'income') ? 'COALESCE(a.income, 0)' : '0';
    const anRcptCol = has('an_stat', 'rcpt_money') ? 'COALESCE(a.rcpt_money, 0)' : '0';
    const anUcCol = has('an_stat', 'uc_money') ? 'COALESCE(a.uc_money, 0)' : '0';
    const anPaidCol = has('an_stat', 'paid_money') ? 'COALESCE(a.paid_money, 0)' : '0';
    const anLosCol = has('an_stat', 'admdate') ? 'COALESCE(a.admdate, 0)' : '0';
    const adjrwExpr = has('ipt', 'adjrw')
      ? 'COALESCE(i.adjrw, 0)'
      : has('an_stat', 'adjrw')
        ? 'COALESCE(a.adjrw, 0)'
        : '0';

    let opdRows: RawServiceAggregateRow[] = [];
    if (patientType !== 'IPD') {
      const [rows] = (await conn.query(
        `
        SELECT
          DATE_FORMAT(o.vstdate, ?) AS period_key,
          COALESCE(v.pttype, o.pttype, '') AS pttype,
          COALESCE(p.name, '') AS pttype_name,
          COALESCE(p.hipdata_code, '') AS hipdata_code,
          COUNT(DISTINCT o.vn) AS visits,
          COUNT(DISTINCT o.hn) AS patients,
          SUM(${vnIncomeCol}) AS total_income,
          SUM(${vnRcptCol}) AS receipt_amount,
          SUM(${vnUcCol}) AS claimable_amount,
          SUM(${vnPaidCol}) AS paid_money,
          0 AS total_adjrw,
          0 AS total_los
        FROM ovst o
        LEFT JOIN vn_stat v ON v.vn = o.vn
        LEFT JOIN pttype p ON p.pttype = COALESCE(v.pttype, o.pttype)
        WHERE o.vstdate BETWEEN ? AND ?
        GROUP BY period_key, pttype, pttype_name, hipdata_code
        `,
        [dateFmt, startDate, endDate],
      )) as [RawServiceAggregateRow[], unknown];
      opdRows = rows || [];
    }

    let ipdRows: RawServiceAggregateRow[] = [];
    if (patientType !== 'OPD') {
      const [rows] = (await conn.query(
        `
        SELECT
          DATE_FORMAT(i.dchdate, ?) AS period_key,
          COALESCE(a.pttype, i.pttype, '') AS pttype,
          COALESCE(p.name, '') AS pttype_name,
          COALESCE(p.hipdata_code, '') AS hipdata_code,
          COUNT(DISTINCT i.an) AS visits,
          COUNT(DISTINCT i.hn) AS patients,
          SUM(${anIncomeCol}) AS total_income,
          SUM(${anRcptCol}) AS receipt_amount,
          SUM(${anUcCol}) AS claimable_amount,
          SUM(${anPaidCol}) AS paid_money,
          SUM(${adjrwExpr}) AS total_adjrw,
          SUM(${anLosCol}) AS total_los
        FROM ipt i
        LEFT JOIN an_stat a ON a.an = i.an
        LEFT JOIN pttype p ON p.pttype = COALESCE(a.pttype, i.pttype)
        WHERE i.dchdate BETWEEN ? AND ?
        GROUP BY period_key, pttype, pttype_name, hipdata_code
        `,
        [dateFmt, startDate, endDate],
      )) as [RawServiceAggregateRow[], unknown];
      ipdRows = rows || [];
    }

    return aggregateRightsDashboardData(opdRows, ipdRows, {
      startDate,
      endDate,
      periodMode,
      patientType,
      fundGroup,
    });
  } finally {
    conn.release();
  }
};
