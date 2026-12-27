export const appPages = [
  'staff', 'ipd', 'ipdExport', 'ipdClaimMonitor', 'dailyClaimMonitor', 'rightsServiceDashboard',
  'collaboration', 'aiReports', 'hospitalReports', 'ssjRawServ', 'annualCheckupReport', 'officialReceivable',
  'receivableStandardReport', 'admin', 'fdh', 'fdhImport', 'fdhClaimDetail', 'nhsoClose', 'repstm',
  'repstmDownload', 'repstmManage', 'sssExport', 'sssRepStm', 'drugCatalog', 'receivable',
  'receivableSettlement', 'receivableAdjustment', 'arTrialBalance', 'insuranceOverview',
  'accountingRevenueBudget', 'smtBudget', 'misCompare', 'hsubPayment', 'pcuHerbal', 'pcuPayout',
  'pcuCaseCost', 'unitCostProfit', 'repDeny', 'eclaimUuc2', 'specific', 'fundFdh', 'fund43', 'fundKtb',
  'fundOther', 'monitor', 'fsMonitor', 'revenueOpportunity', 'mophDmht', 'mophVaccine', 'guide', 'settings',
  'memberAdmin', 'authenSync', 'preValidator', 'workQueue', 'rejectTracking', 'reconciliation',
  'stmZeroAudit', 'repSheetZeroAudit', 'repDailySummary', 'ppfsBenchmark', 'ppfsVisitMatch', 'uuc1Tracking',
  'ucOutsideCup', 'dentalAudit', 'ktbApproveCode', 'icd9Lookup', 'executiveMonitor', 'claimChannelHub',
] as const;

export type AppPage = (typeof appPages)[number];

export interface DashboardNavigationPayload {
  source?: 'dashboard';
  contextLabel?: string;
  startDate?: string;
  endDate?: string;
  staff?: {
    statusFilter?: 'all' | 'complete' | 'incomplete';
    uucFilter?: 'all' | 'UUC1' | 'UUC2';
    specialFilter?: 'all' | 'special_only';
    selectedFund?: string;
    search?: string;
  };
  fdh?: {
    statusFilter?: 'all' | 'ready' | 'pending';
    search?: string;
    targetVns?: string[];
  };
  ipdExport?: { targetAns?: string[] };
  specific?: {
    activeFund?: string;
    showIncompleteOnly?: boolean;
  };
}

/** หน้าเดิมที่ย้ายไปเป็นแท็บของหน้าอื่นแล้ว เปิดเมื่อใดจะถูกพาไปหน้าใหม่เสมอ */
export const isConsolidatedArPage = (page: AppPage) =>
  page === 'receivableAdjustment' || page === 'smtBudget' || page === 'officialReceivable' || page === 'receivableStandardReport';

const STORAGE_KEY = 'fdh-dashboard-navigation';
const AR_TAB_INTENT_KEY = 'fdh-ar-tab-intent';

export type UnifiedArPage = 'receivable' | 'receivableSettlement' | 'arTrialBalance';

export interface ArTabIntent {
  targetPage: UnifiedArPage;
  tab: string;
  subTab?: string;
}

export const setArTabIntent = (intent: ArTabIntent) => {
  try {
    sessionStorage.setItem(AR_TAB_INTENT_KEY, JSON.stringify(intent));
  } catch {
    // ignore storage errors
  }
};

export const consumeArTabIntent = (targetPage: UnifiedArPage): ArTabIntent | null => {
  try {
    const raw = sessionStorage.getItem(AR_TAB_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ArTabIntent;
    if (parsed?.targetPage !== targetPage) return null;
    sessionStorage.removeItem(AR_TAB_INTENT_KEY);
    return parsed;
  } catch {
    sessionStorage.removeItem(AR_TAB_INTENT_KEY);
    return null;
  }
};

export const resolveConsolidatedArNavigation = (
  page: AppPage,
  explicitTab?: string,
  explicitSubTab?: string
): { targetPage: AppPage; redirected: boolean } => {
  if (page === 'receivableAdjustment') {
    setArTabIntent({ targetPage: 'receivable', tab: explicitTab || 'adjustment', subTab: explicitSubTab });
    return { targetPage: 'receivable', redirected: true };
  }
  if (page === 'smtBudget') {
    setArTabIntent({ targetPage: 'receivableSettlement', tab: explicitTab || 'smt', subTab: explicitSubTab });
    return { targetPage: 'receivableSettlement', redirected: true };
  }
  if (page === 'officialReceivable') {
    setArTabIntent({
      targetPage: 'arTrialBalance',
      tab: explicitTab || 'reports',
      subTab: explicitSubTab || 'official4',
    });
    return { targetPage: 'arTrialBalance', redirected: true };
  }
  if (page === 'receivableStandardReport') {
    setArTabIntent({
      targetPage: 'arTrialBalance',
      tab: explicitTab || 'reports',
      subTab: explicitSubTab || 'standard6',
    });
    return { targetPage: 'arTrialBalance', redirected: true };
  }
  if (
    explicitTab &&
    (page === 'receivable' || page === 'receivableSettlement' || page === 'arTrialBalance')
  ) {
    setArTabIntent({ targetPage: page, tab: explicitTab, subTab: explicitSubTab });
  }
  return { targetPage: page, redirected: false };
};

export const navigateToArPage = (
  page: AppPage,
  tab?: string,
  subTab?: string
) => {
  window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page, tab, subTab } }));
};

export const navigateFromDashboard = (page: AppPage, payload: DashboardNavigationPayload) => {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ page, payload }));
  window.dispatchEvent(new CustomEvent('fdh:navigate', { detail: { page } }));
};

export const consumeDashboardNavigation = (page: AppPage): DashboardNavigationPayload | null => {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as { page?: AppPage; payload?: DashboardNavigationPayload };
    if (parsed.page !== page) return null;
    sessionStorage.removeItem(STORAGE_KEY);
    return parsed.payload || null;
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }
};
