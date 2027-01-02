import { bangkokDate } from './utils/dateUtils';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { LoginPage } from './pages/LoginPage';
import { adminOnlyPages, menuLabelByPage, primaryNavItems, toolNavGroups, toolNavItems } from './config/menuDefinitions';
import { changePassword, fetchMe, logout, type AuthSession } from './services/authService';
import { checkSystemUpdateQuick, type QuickUpdateInfo } from './services/systemUpdateStatus';
import { LocalAiAssistant } from './components/LocalAiAssistant';
import { TableScrollNavigator } from './components/TableScrollNavigator';
import { GlobalEclaimSyncWidget } from './components/GlobalEclaimSyncWidget';
import { OneClickUpdateModal } from './components/OneClickUpdateModal';
import { ModalDialog } from './components/ModalDialog';
import ErrorBoundary from './ErrorBoundary';
import { eclaimGlobalSyncState } from './services/eclaimGlobalSyncState';
import { isConsolidatedArPage, resolveConsolidatedArNavigation, type AppPage } from './utils/navigationState';
import { pageFromHash, pageToHash } from './utils/pageUrl';

import './App.css';
import './styles/mobile.css';
import './styles/navbar.css';

const lazyNamed = <T extends Record<string, unknown>, K extends keyof T>(
  loader: () => Promise<T>,
  name: K,
) => lazy(async () => ({ default: (await loader())[name] as ComponentType<Record<string, never>> }));

const StaffPage = lazyNamed(() => import('./pages/StaffPage'), 'StaffPage');
const IPDPage = lazyNamed(() => import('./pages/IPDPage'), 'IPDPage');
const IpdFdhExportPage = lazyNamed(() => import('./pages/IpdFdhExportPage'), 'IpdFdhExportPage');
const IpdClaimMonitorPage = lazyNamed(() => import('./pages/IpdClaimMonitorPage'), 'IpdClaimMonitorPage');
const CollaborationHubPage = lazy(() => import('./pages/CollaborationHubPage'));
const AiReportWorkspacePage = lazyNamed(() => import('./pages/AiReportWorkspacePage'), 'AiReportWorkspacePage');
const HospitalReportHubPage = lazyNamed(() => import('./pages/HospitalReportHubPage'), 'HospitalReportHubPage');
const AdminDashboard = lazyNamed(() => import('./pages/AdminDashboard'), 'AdminDashboard');
const FDHCheckerPage = lazyNamed(() => import('./pages/FDHCheckerPage'), 'FDHCheckerPage');
const FDHImportStatusPage = lazyNamed(() => import('./pages/FDHImportStatusPage'), 'FDHImportStatusPage');
const FdhClaimDetailImportPage = lazy(() => import('./pages/FdhClaimDetailImportPage').then((module) => ({ default: module.FdhClaimDetailImportPage })));
const NhsoClosePage = lazyNamed(() => import('./pages/NhsoClosePage'), 'NhsoClosePage');
const RepStmImportPage = lazy(() => import('./pages/RepStmImportPage').then((module) => ({ default: module.RepStmImportPage })));
const RepStmDownloadPage = lazyNamed(() => import('./pages/RepStmDownloadPage'), 'RepStmDownloadPage');
const RightsServiceDashboardPage = lazyNamed(() => import('./pages/RightsServiceDashboardPage'), 'RightsServiceDashboardPage');
const RepStmManagePage = lazyNamed(() => import('./pages/RepStmManagePage'), 'RepStmManagePage');
const SssExportPage = lazyNamed(() => import('./pages/SssExportPage'), 'SssExportPage');
const SssRepStmPage = lazyNamed(() => import('./pages/SssRepStmPage'), 'SssRepStmPage');
const DrugCatalogPage = lazyNamed(() => import('./pages/DrugCatalogPage'), 'DrugCatalogPage');
const AuthenSyncPage = lazyNamed(() => import('./pages/AuthenSyncPage'), 'AuthenSyncPage');
const ReceivablePage = lazyNamed(() => import('./pages/ReceivablePage'), 'ReceivablePage');
const ReceivableSettlementPage = lazyNamed(() => import('./pages/ReceivableSettlementPage'), 'ReceivableSettlementPage');
const ReceivableAdjustmentPage = lazyNamed(() => import('./pages/ReceivableAdjustmentPage'), 'ReceivableAdjustmentPage');
const ArTrialBalancePage = lazyNamed(() => import('./pages/ArTrialBalancePage'), 'ArTrialBalancePage');
const InsuranceOverviewPage = lazyNamed(() => import('./pages/InsuranceOverviewPage'), 'InsuranceOverviewPage');
const ExecutiveMonitorPage = lazyNamed(() => import('./pages/ExecutiveMonitorPage'), 'ExecutiveMonitorPage');
const ClaimChannelHubPage = lazyNamed(() => import('./pages/ClaimChannelHubPage'), 'ClaimChannelHubPage');
const AccountingRevenueBudgetPage = lazyNamed(() => import('./pages/AccountingRevenueBudgetPage'), 'AccountingRevenueBudgetPage');
const SmtBudgetReconcilePage = lazyNamed(() => import('./pages/SmtBudgetReconcilePage'), 'SmtBudgetReconcilePage');
const MisHosComparePage = lazyNamed(() => import('./pages/MisHosComparePage'), 'MisHosComparePage');
const HsubPaymentReconcilePage = lazyNamed(() => import('./pages/HsubPaymentReconcilePage'), 'HsubPaymentReconcilePage');
const PcuHerbalReconcilePage = lazyNamed(() => import('./pages/PcuHerbalReconcilePage'), 'PcuHerbalReconcilePage');
const PcuPayoutPage = lazyNamed(() => import('./pages/PcuPayoutPage'), 'PcuPayoutPage');
const PcuCaseCostReportPage = lazyNamed(() => import('./pages/PcuCaseCostReportPage'), 'PcuCaseCostReportPage');
const UnitCostProfitPage = lazyNamed(() => import('./pages/UnitCostProfitPage'), 'UnitCostProfitPage');
const DailyClaimMonitorPage = lazyNamed(() => import('./pages/DailyClaimMonitorPage'), 'DailyClaimMonitorPage');
const UcOutsideCupPage = lazyNamed(() => import('./pages/UcOutsideCupPage'), 'UcOutsideCupPage');
const DentalAuditPage = lazyNamed(() => import('./pages/DentalAuditPage'), 'DentalAuditPage');
const KtbApproveCodeImportPage = lazyNamed(() => import('./pages/KtbApproveCodeImportPage'), 'KtbApproveCodeImportPage');
const VisitReconciliationPage = lazy(() => import('./pages/VisitReconciliationPage'));
const StmZeroAuditPage = lazy(() => import('./pages/StmZeroAuditPage'));
const RepSheetZeroAuditPage = lazy(() => import('./pages/RepSheetZeroAuditPage'));
const RepDailySummaryPage = lazy(() => import('./pages/RepDailySummaryPage'));
const PpfsBenchmarkPage = lazy(() => import('./pages/PpfsBenchmarkPage'));
const PpfsVisitMatchPage = lazy(() => import('./pages/PpfsVisitMatchPage'));
const RepDenyPage = lazyNamed(() => import('./pages/RepDenyPage'), 'RepDenyPage');
const EclaimCCodeUuc2Page = lazyNamed(() => import('./pages/EclaimCCodeUuc2Page'), 'EclaimCCodeUuc2Page');
const PreSubmitValidatorPage = lazy(() => import('./pages/PreSubmitValidatorPage'));
const WorkQueuePage = lazy(() => import('./pages/WorkQueuePage'));
const RejectedClaimTrackingPage = lazy(() => import('./pages/RejectedClaimTrackingPage'));
const Uuc1TrackingPage = lazy(() => import('./pages/Uuc1TrackingPage'));
const SpecificFundPage = lazy(() => import('./pages/SpecificFundPage').then((module) => ({ default: module.SpecificFundPage })));
const SpecialMonitorPage = lazyNamed(() => import('./pages/SpecialMonitorPage'), 'SpecialMonitorPage');
const FsMonitorPage = lazyNamed(() => import('./pages/FsMonitorPage'), 'FsMonitorPage');
const RevenueOpportunityPage = lazyNamed(() => import('./pages/RevenueOpportunityPage'), 'RevenueOpportunityPage');
const MophDmhtClaimPage = lazyNamed(() => import('./pages/MophDmhtClaimPage'), 'MophDmhtClaimPage');
const MophVaccineClaimPage = lazyNamed(() => import('./pages/MophVaccineClaimPage'), 'MophVaccineClaimPage');
const GuidePage = lazyNamed(() => import('./pages/GuidePage'), 'GuidePage');
const Icd9LookupPage = lazyNamed(() => import('./pages/Icd9LookupPage'), 'Icd9LookupPage');
const SettingsPage = lazyNamed(() => import('./pages/SettingsPage'), 'SettingsPage');
const MemberAdminPage = lazy(async () => ({ default: (await import('./pages/MemberAdminPage')).MemberAdminPage }));
const AnnualHealthCheckupReportPage = lazyNamed(() => import('./pages/AnnualHealthCheckupReportPage'), 'AnnualHealthCheckupReportPage');
const SsjRawServReportPage = lazyNamed(() => import('./pages/SsjRawServReportPage'), 'SsjRawServReportPage');
const OfficialReceivablePage = lazyNamed(() => import('./pages/OfficialReceivablePage'), 'OfficialReceivablePage');
const ReceivableStandardReportPage = lazyNamed(() => import('./pages/ReceivableStandardReportPage'), 'ReceivableStandardReportPage');

const pageLoading = <div className="page-loading" role="status">กำลังโหลดหน้าจอ...</div>;

function App() {
  const [requestedPage, setCurrentPage] = useState<AppPage>(() => pageFromHash(window.location.hash) ?? 'staff');
  const [navPanel, setNavPanel] = useState<'tools' | 'user' | null>(null);
  const [menuQuery, setMenuQuery] = useState('');
  const [menuGroupFilter, setMenuGroupFilter] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const navMenuRef = useRef<HTMLElement | null>(null);
  const userButtonRef = useRef<HTMLButtonElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const urlWrittenRef = useRef(false);
  const closeNavPanel = useCallback(() => {
    setNavPanel(null);
    setMenuQuery('');
    setMenuGroupFilter('');
  }, []);
  const [repstmEverVisited, setRepstmEverVisited] = useState(false);
  const [siteSettings, setSiteSettings] = useState<{ hospital_name?: string; nhso_region?: string }>({});
  useEffect(() => {
    let active = true;
    if (authSession) fetch('/api/config/app-settings').then(response => response.json()).then(result => {
      if (active && result.success) setSiteSettings(result.data || {});
    }).catch(() => { if (active) setSiteSettings({}); });
    else setSiteSettings({});
    return () => { active = false; };
  }, [authSession]);

  const [updateInfo, setUpdateInfo] = useState<QuickUpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateSuccessToast, setUpdateSuccessToast] = useState<string | null>(() => {
    try {
      const msg = window.sessionStorage.getItem('fdh-update-success-banner');
      if (msg) window.sessionStorage.removeItem('fdh-update-success-banner');
      return msg;
    } catch {
      return null;
    }
  });
  const autoPromptedUpdateRef = useRef(false);

  useEffect(() => {
    if (!updateSuccessToast) return;
    const t = window.setTimeout(() => setUpdateSuccessToast(null), 10000);
    return () => window.clearTimeout(t);
  }, [updateSuccessToast]);

  useEffect(() => {
    if (!authSession) {
      setUpdateInfo(null);
      setUpdateModalOpen(false);
      autoPromptedUpdateRef.current = false;
      return;
    }
    let active = true;
    const checkUpdate = async (refresh = false) => {
      try {
        const result = await checkSystemUpdateQuick(refresh);
        if (!active) return;
        setUpdateInfo(result);
        if (result.available && authSession.user.is_admin && !autoPromptedUpdateRef.current) {
          autoPromptedUpdateRef.current = true;
          try {
            const today = bangkokDate();
            const snoozedDate = window.localStorage.getItem('fdh_update_snooze_date');
            if (snoozedDate !== today) {
              setUpdateModalOpen(true);
            }
          } catch {
            setUpdateModalOpen(true);
          }
        }
      } catch {
        // silent check error
      }
    };

    void checkUpdate(false);
    const timer = window.setInterval(() => void checkUpdate(false), 10 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authSession]);

  const handleSnoozeUpdateToday = () => {
    try {
      window.localStorage.setItem('fdh_update_snooze_date', bangkokDate());
    } catch {
      // ignore
    }
    setUpdateModalOpen(false);
  };

  const hospitalLabel = siteSettings.hospital_name || 'FDH Checker';
  const regionLabel = siteSettings.nhso_region ? `เขต ${siteSettings.nhso_region}` : '';
  const isAdmin = Boolean(authSession?.user.is_admin);
  const allowedPageSet = useMemo(() => {
    const pages = new Set<AppPage>(isAdmin
    ? [...primaryNavItems, ...toolNavItems].map((item) => item.page).concat(adminOnlyPages)
    : (authSession?.user.menu_permissions || []).filter((page) => !adminOnlyPages.includes(page)));
    // Same read workspace as the former reconciliation tab.
    if (pages.has('reconciliation') || pages.has('repSheetZeroAudit')) { pages.add('stmZeroAudit'); pages.add('repSheetZeroAudit'); }
    if (pages.has('fundFdh') || pages.has('fund43') || pages.has('fundKtb') || pages.has('fundOther')) { pages.add('specific'); }
    if (pages.has('fsMonitor')) { pages.add('monitor'); }
    if (pages.has('hsubPayment') || pages.has('pcuHerbal') || pages.has('receivable')) { pages.add('pcuHerbal'); pages.add('pcuPayout'); pages.add('pcuCaseCost'); pages.add('unitCostProfit'); }
    // Consolidated 3-page AR workspace compatibility: legacy page permissions map to unified parent pages
    if (pages.has('receivableAdjustment') || pages.has('receivable')) {
      pages.add('receivable');
      pages.add('receivableAdjustment');
    }
    if (pages.has('smtBudget') || pages.has('receivableSettlement')) {
      pages.add('receivableSettlement');
      pages.add('smtBudget');
    }
    if (pages.has('officialReceivable') || pages.has('receivableStandardReport') || pages.has('arTrialBalance')) {
      pages.add('arTrialBalance');
      pages.add('officialReceivable');
      pages.add('receivableStandardReport');
    }
    if (pages.has('staff') || pages.has('workQueue') || pages.has('executiveMonitor')) { pages.add('dailyClaimMonitor'); }
    if (pages.has('executiveMonitor') || pages.has('insuranceOverview')) { pages.add('claimChannelHub'); }
    return pages;
  }, [authSession, isAdmin]);
  const hasAnyAllowedPage = allowedPageSet.size > 0;
  const visiblePrimaryNavItems = primaryNavItems.filter((item) => allowedPageSet.has(item.page));
  const visibleToolNavGroups = toolNavGroups
    .map((group) => ({ ...group, pages: group.pages.filter((page) => allowedPageSet.has(page)) }))
    .filter((group) => group.pages.length > 0);
  const toolNavItemByPage = new Map(toolNavItems.map((item) => [item.page, item]));

  useEffect(() => {
    fetchMe()
      .then((session) => setAuthSession(session))
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const previousOverflow = document.body.style.overflow;
    // เมนูนี้มีเฉพาะจอแคบ ถ้าหมุนจอจนกว้างแล้วไม่ปิด กล่องที่มองไม่เห็นจะบังทั้งหน้า
    const wideScreen = window.matchMedia('(min-width: 981px)');
    const closeOnWideScreen = () => { if (wideScreen.matches) setMobileMenuOpen(false); };
    document.body.style.overflow = 'hidden';
    wideScreen.addEventListener('change', closeOnWideScreen);
    return () => {
      document.body.style.overflow = previousOverflow;
      wideScreen.removeEventListener('change', closeOnWideScreen);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handleUnauthorized = () => {
      setAuthSession(null);
      setCurrentPage('staff');
    };
    window.addEventListener('fdh:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('fdh:unauthorized', handleUnauthorized);
  }, []);

  useEffect(() => {
    if (!authSession) return;
    void fetch('/api/ai/session/auto', { method: 'POST' }).catch(() => undefined);
  }, [authSession]);

  const canOpenPage = useCallback((page: AppPage) => allowedPageSet.has(page), [allowedPageSet]);

  const firstAllowedPage = visiblePrimaryNavItems[0]?.page || visibleToolNavGroups[0]?.pages[0];
  const currentPage = canOpenPage(requestedPage) ? requestedPage : firstAllowedPage;

  useEffect(() => {
    if (currentPage === 'repstm') {
      setRepstmEverVisited(true);
    }
  }, [currentPage]);

  // ที่อยู่ในแถบเบราว์เซอร์ตามหน้าที่เปิด เพื่อให้รีเฟรช ปุ่มย้อนกลับ และบุ๊กมาร์กใช้ได้
  useEffect(() => {
    if (!authSession) {
      urlWrittenRef.current = false;
      return;
    }
    if (!currentPage || isConsolidatedArPage(currentPage)) return;
    const hash = pageToHash(currentPage);
    if (window.location.hash !== hash) {
      // ครั้งแรก และเมื่อถูกพาออกจากหน้าที่ไม่มีสิทธิ์ ต้องไม่ทิ้งที่อยู่เดิมไว้ให้ย้อนกลับไปเจอ
      if (urlWrittenRef.current && currentPage === requestedPage) window.history.pushState(null, '', hash);
      else window.history.replaceState(null, '', hash);
    }
    urlWrittenRef.current = true;
  }, [authSession, currentPage, requestedPage]);

  useEffect(() => {
    if (!authSession) return;
    const followAddress = () => {
      const page = pageFromHash(window.location.hash);
      const target = page && resolveConsolidatedArNavigation(page).targetPage;
      if (!target || !canOpenPage(target)) {
        if (currentPage) window.history.replaceState(null, '', pageToHash(currentPage));
        return;
      }
      if (target !== page) window.history.replaceState(null, '', pageToHash(target));
      setCurrentPage(target);
      window.dispatchEvent(new CustomEvent('fdh:ar-tab-sync'));
      closeNavPanel();
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', followAddress);
    return () => window.removeEventListener('popstate', followAddress);
  }, [authSession, canOpenPage, closeNavPanel, currentPage]);

  useEffect(() => {
    const pageName = authSession && currentPage ? menuLabelByPage[currentPage] : '';
    document.title = pageName ? `${pageName} · FDH Checker` : 'FDH Checker';
  }, [authSession, currentPage]);

  useEffect(() => {
    return eclaimGlobalSyncState.subscribe((st) => {
      if (st.isWorking || st.isModalOpen) {
        setRepstmEverVisited(true);
      }
    });
  }, []);

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const customEvent = event as CustomEvent<{ page?: AppPage; tab?: string; subTab?: string }>;
      if (customEvent.detail?.page) {
        const resolved = resolveConsolidatedArNavigation(
          customEvent.detail.page,
          customEvent.detail.tab,
          customEvent.detail.subTab
        );
        if (canOpenPage(resolved.targetPage)) {
          setCurrentPage(resolved.targetPage);
          window.dispatchEvent(new CustomEvent('fdh:ar-tab-sync'));
        }
      }
    };

    window.addEventListener('fdh:navigate', handleNavigate as EventListener);
    return () => window.removeEventListener('fdh:navigate', handleNavigate as EventListener);
  }, [canOpenPage]);

  // Auto-redirect if requestedPage starts on one of the 4 consolidated legacy AR routes
  useEffect(() => {
    if (currentPage && isConsolidatedArPage(currentPage)) {
      const resolved = resolveConsolidatedArNavigation(currentPage);
      if (resolved.redirected && canOpenPage(resolved.targetPage)) {
        setCurrentPage(resolved.targetPage);
      }
    }
  }, [currentPage, canOpenPage]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!navMenuRef.current) return;
      if (!navMenuRef.current.contains(event.target as Node)) {
        closeNavPanel();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setNavPanel('tools');
      } else if (event.key === 'Escape') {
        closeNavPanel();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeNavPanel]);

  const goToPage = (page: AppPage) => {
    const resolved = resolveConsolidatedArNavigation(page);
    if (!canOpenPage(resolved.targetPage)) return;
    setCurrentPage(resolved.targetPage);
    window.dispatchEvent(new CustomEvent('fdh:ar-tab-sync'));
    closeNavPanel();
    setMobileMenuOpen(false);
  };

  const handleLogout = async () => {
    await logout();
    setAuthSession(null);
    setCurrentPage('staff');
  };

  const closePasswordDialog = () => {
    if (passwordSaving) return;
    setPasswordDialogOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError('');
  };

  const handleChangePassword = async () => {
    setPasswordError('');
    if (newPassword.length < 12) {
      setPasswordError('รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('ยืนยันรหัสผ่านใหม่ไม่ตรงกัน');
      return;
    }
    try {
      setPasswordSaving(true);
      await changePassword(currentPassword, newPassword);
      setPasswordDialogOpen(false);
      setAuthSession(null);
      setCurrentPage('staff');
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
    } finally {
      setPasswordSaving(false);
    }
  };

  if (authLoading) {
    return (
      <div className="auth-page">
        <div className="auth-card auth-card--loading">กำลังตรวจสอบสิทธิ์การเข้าใช้งาน...</div>
      </div>
    );
  }

  if (!authSession) {
    return <LoginPage onAuthenticated={setAuthSession} />;
  }

  if (!hasAnyAllowedPage) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-brand">
            <div className="brand-icon">🏥</div>
            <div>
              <h1>ยังไม่มีสิทธิ์เมนู</h1>
              <p>บัญชีนี้ได้รับอนุมัติแล้ว แต่ยังไม่ได้ถูกกำหนดเมนูให้ใช้งาน กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดกลุ่มหรือสิทธิ์เมนู</p>
            </div>
          </div>
          <button className="auth-submit" type="button" onClick={handleLogout}>ออกจากระบบ</button>
        </div>
      </div>
    );
  }

  const mobilePagePriority: AppPage[] = ['collaboration', 'staff', 'ipd', 'ipdClaimMonitor'];
  const mobilePageRank = new Map(mobilePagePriority.map((page, index) => [page, index]));
  const mobileCandidates = [
    ...toolNavItems.filter((item) => item.page === 'collaboration' && allowedPageSet.has(item.page)),
    ...visiblePrimaryNavItems,
  ];
  const mobilePrimaryItems = [...mobileCandidates]
    .sort((left, right) => (mobilePageRank.get(left.page) ?? 99) - (mobilePageRank.get(right.page) ?? 99))
    .slice(0, 4);
  const mobilePrimaryPageSet = new Set(mobilePrimaryItems.map((item) => item.page));
  const mobileMoreActive = Boolean(currentPage && !mobilePrimaryPageSet.has(currentPage));

  const userDisplayName = authSession.user.display_name || authSession.user.username;
  const activeToolGroup = visibleToolNavGroups.find((group) => group.pages.includes(currentPage));
  const visibleToolCount = visibleToolNavGroups.reduce((sum, group) => sum + group.pages.length, 0);
  const menuKeyword = menuQuery.trim().toLowerCase();
  const megaSections = [
    // งานประจำแสดงในผลค้นหาเท่านั้น เพราะมีแท็บอยู่บนแถบเมนูแล้ว
    ...(menuKeyword && !menuGroupFilter ? [{ label: 'งานประจำ', icon: '📋', items: visiblePrimaryNavItems }] : []),
    ...visibleToolNavGroups
      .filter((group) => !menuGroupFilter || group.label === menuGroupFilter)
      .map((group) => ({
        label: group.label,
        icon: group.icon,
        items: group.pages.flatMap((page) => {
          const item = toolNavItemByPage.get(page);
          return item ? [item] : [];
        }),
      })),
  ]
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !menuKeyword || `${item.label} ${section.label}`.toLowerCase().includes(menuKeyword)),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <div className="app-shell">
      {/* ปุ่ม ไม่ใช่ลิงก์ เพราะส่วน # ของที่อยู่ใช้เก็บชื่อหน้า */}
      <button type="button" className="skip-link" onClick={() => mainRef.current?.focus()}>ข้ามเมนูไปเนื้อหา</button>
      <nav className="navbar" ref={navMenuRef}>
        <div className="navbar-top">
          <div className="navbar-brand">
            <div className="brand-icon">🏥</div>
            <div className="navbar-brand-copy">
              <span className="navbar-brand-title">FDH Checker</span>
              <span className="navbar-brand-subtitle">ระบบตรวจสอบเบิกจ่ายและปิดสิทธิ</span>
            </div>
          </div>

          <button
            type="button"
            className="nav2-search"
            onClick={() => setNavPanel('tools')}
            title="ค้นหาเมนู (Ctrl+K)"
          >
            <span aria-hidden="true">🔍</span>
            <span className="nav2-search-text">ค้นหาเมนู เช่น REP, ลูกหนี้, 16 แฟ้ม</span>
            <kbd>Ctrl K</kbd>
          </button>

          <div className="navbar-end">
            <div className="nav2-meta">
              <strong>{hospitalLabel}{regionLabel ? ` · ${regionLabel}` : ''}</strong>
              <span>v{__APP_VERSION__} · {new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
            </div>
            <GlobalEclaimSyncWidget />
            <a
              className="nav2-help"
              href={`/manual_menu.html#${currentPage || 'login'}`}
              target="_blank"
              rel="noopener noreferrer"
              title="เปิดวิธีใช้ของหน้านี้ในแท็บใหม่"
            >
              <span aria-hidden="true">❔</span>
              <span>คู่มือหน้านี้</span>
            </a>
            {updateInfo?.available && (
              <button
                type="button"
                className="nav-update-badge"
                onClick={() => setUpdateModalOpen(true)}
                title={`มีอัปเดตใหม่ (${updateInfo.behind} รายการ) — คลิกเพื่ออัปเดตทันที 1 คลิก`}
              >
                <span className="update-pulse-dot" />
                <span>อัปเดตทันที ({updateInfo.behind})</span>
              </button>
            )}
            <div className="nav2-user">
              <button
                ref={userButtonRef}
                type="button"
                className={`nav2-user-btn ${navPanel === 'user' ? 'is-open' : ''}`}
                onClick={() => (navPanel === 'user' ? closeNavPanel() : setNavPanel('user'))}
                aria-haspopup="menu"
                aria-expanded={navPanel === 'user'}
              >
                <span className="nav2-avatar" aria-hidden="true">{userDisplayName.charAt(0).toUpperCase()}</span>
                <span className="nav2-user-copy">
                  <strong>{userDisplayName}</strong>
                  <span>{authSession.user.group_name || (authSession.user.is_admin ? 'ผู้ดูแลระบบ' : 'ผู้ใช้งาน')}</span>
                </span>
                <span className="nav2-chevron" aria-hidden="true">▾</span>
              </button>
              {navPanel === 'user' && (
                <div className="nav2-user-menu" role="menu">
                  <div className="nav2-menu-caption">บัญชีและระบบ</div>
                  <a
                    href="/manual_system_overview.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    className="nav2-user-item"
                    onClick={closeNavPanel}
                  >
                    <span aria-hidden="true">📖</span>
                    <span>คู่มือการใช้งานระบบ</span>
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    className="nav2-user-item"
                    onClick={() => {
                      // รายการนี้หายไปพร้อมเมนู จึงย้ายโฟกัสก่อนให้กล่องคืนโฟกัสได้ถูกที่
                      userButtonRef.current?.focus();
                      closeNavPanel();
                      setPasswordDialogOpen(true);
                    }}
                  >
                    <span aria-hidden="true">🔑</span>
                    <span>เปลี่ยนรหัสผ่าน</span>
                  </button>
                  {canOpenPage('settings') && (
                    <button
                      type="button"
                      role="menuitem"
                      className={`nav2-user-item ${currentPage === 'settings' ? 'active' : ''}`}
                      onClick={() => {
                        if (updateInfo?.available) window.sessionStorage.setItem('settings_target_tab', 'update');
                        goToPage('settings');
                      }}
                    >
                      <span aria-hidden="true">⚙️</span>
                      <span>ตั้งค่าระบบ</span>
                      {updateInfo?.available && <span className="nav2-item-badge">อัปเดต {updateInfo.behind}</span>}
                    </button>
                  )}
                  <div className="nav2-menu-divider" />
                  <button type="button" role="menuitem" className="nav2-user-item nav2-user-item--danger" onClick={handleLogout}>
                    <span aria-hidden="true">⏻</span>
                    <span>ออกจากระบบ</span>
                  </button>
                </div>
              )}
            </div>
            <button
              className="nav-btn nav-icon-btn mobile-menu-toggle"
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="เปิดเมนูทั้งหมด"
              aria-expanded={mobileMenuOpen}
            >
              <span aria-hidden="true">☰</span>
              {updateInfo?.available && <span className="nav-icon-badge-dot" />}
            </button>
          </div>
        </div>

        <div className="navbar-menu-shell nav2-bar">
          {visiblePrimaryNavItems.length > 0 && <div className="nav2-label">งานประจำ</div>}
          <div className="nav2-tabs" aria-label="งานประจำ">
            {visiblePrimaryNavItems.map((item) => (
              <button
                key={item.page}
                type="button"
                className={`nav2-tab ${currentPage === item.page ? 'active' : ''}`}
                aria-current={currentPage === item.page ? 'page' : undefined}
                onClick={() => goToPage(item.page)}
              >
                <span className="nav2-tab-icon" aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          {visibleToolCount > 0 && (
            <button
              type="button"
              className={`nav2-tools-btn ${navPanel === 'tools' ? 'is-open' : ''} ${activeToolGroup ? 'has-active' : ''}`}
              onClick={() => (navPanel === 'tools' ? closeNavPanel() : setNavPanel('tools'))}
              aria-expanded={navPanel === 'tools'}
              title="เครื่องมือทั้งหมด (Ctrl+K)"
            >
              <span aria-hidden="true">{activeToolGroup ? activeToolGroup.icon : '▦'}</span>
              <span>{activeToolGroup ? activeToolGroup.label : 'เครื่องมือทั้งหมด'}</span>
              {!activeToolGroup && <span className="nav2-count">{visibleToolCount}</span>}
              <span className="nav2-chevron" aria-hidden="true">▾</span>
            </button>
          )}
        </div>

        {navPanel === 'tools' && (
          <div className="nav2-mega">
            <div className="nav2-mega-head">
              <input
                type="search"
                className="nav2-mega-search"
                placeholder="🔍 พิมพ์ชื่อเมนูเพื่อค้นหา แล้วกด Enter"
                value={menuQuery}
                autoFocus
                onChange={(event) => setMenuQuery(event.target.value)}
                onKeyDown={(event) => {
                  const firstMatch = megaSections[0]?.items[0];
                  if (event.key === 'Enter' && firstMatch) goToPage(firstMatch.page);
                }}
                aria-label="ค้นหาเมนู"
              />
              <div className="nav2-chips">
                <button
                  type="button"
                  className={`nav2-chip ${menuGroupFilter === '' ? 'active' : ''}`}
                  onClick={() => setMenuGroupFilter('')}
                >
                  ทั้งหมด
                </button>
                {visibleToolNavGroups.map((group) => (
                  <button
                    key={group.label}
                    type="button"
                    className={`nav2-chip ${menuGroupFilter === group.label ? 'active' : ''}`}
                    onClick={() => setMenuGroupFilter(group.label)}
                  >
                    {group.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="nav2-mega-scroll">
              {megaSections.length === 0 ? (
                <div className="nav2-mega-empty">ไม่พบเมนูที่ตรงกับคำค้น</div>
              ) : (
                <div className="nav2-mega-body">
                  {megaSections.map((section) => (
                    <section className="nav2-mega-section" key={section.label}>
                      <h3>
                        <span className="nav2-mega-section-icon" aria-hidden="true">{section.icon}</span>
                        <span>{section.label}</span>
                        <span className="nav2-mega-section-count">{section.items.length}</span>
                      </h3>
                      {section.items.map((item) => (
                        <button
                          key={item.page}
                          type="button"
                          className={`nav2-mega-item ${currentPage === item.page ? 'active' : ''}`}
                          onClick={() => goToPage(item.page)}
                        >
                          <span className="nav2-mega-item-icon" aria-hidden="true">{item.icon}</span>
                          <span>{item.label}</span>
                        </button>
                      ))}
                    </section>
                  ))}
                </div>
              )}
            </div>
            <div className="nav2-mega-foot">
              <span><kbd>Ctrl K</kbd> เปิดค้นหา</span>
              <span><kbd>Enter</kbd> เปิดเมนูแรกที่พบ</span>
              <span><kbd>Esc</kbd> ปิด</span>
            </div>
          </div>
        )}
      </nav>
      {navPanel === 'tools' && <div className="nav2-scrim" aria-hidden="true" />}

      {mobileMenuOpen && (
        <ModalDialog className="mobile-nav-layer" label="เมนูทั้งหมด" onClose={() => setMobileMenuOpen(false)}>
          <div className="mobile-nav-backdrop" onClick={() => setMobileMenuOpen(false)} />
          <aside className="mobile-nav-drawer" aria-label="เมนูหลัก">
            <header className="mobile-nav-header">
              <div className="mobile-nav-brand">
                <span className="mobile-nav-brand-icon">🏥</span>
                <div>
                  <strong>FDH Checker</strong>
                  <span>{hospitalLabel}{regionLabel ? ` · ${regionLabel}` : ''}</span>
                </div>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="ปิดเมนู">✕</button>
            </header>

            <div className="mobile-nav-profile">
              <span className="mobile-nav-avatar" aria-hidden="true">👤</span>
              <div>
                <strong>{authSession.user.display_name || authSession.user.username}</strong>
                <span>{authSession.user.group_name || (authSession.user.is_admin ? 'ผู้ดูแลระบบ' : 'ผู้ใช้งาน')}</span>
              </div>
            </div>

            <div className="mobile-nav-scroll">
              <section className="mobile-nav-section">
                <h2>งานประจำ</h2>
                <div className="mobile-nav-grid">
                  {visiblePrimaryNavItems.map((item) => (
                    <button
                      key={item.page}
                      type="button"
                      className={currentPage === item.page ? 'active' : ''}
                      onClick={() => goToPage(item.page)}
                    >
                      <span aria-hidden="true">{item.icon}</span>
                      <b>{item.label}</b>
                    </button>
                  ))}
                </div>
              </section>

              {visibleToolNavGroups.map((group) => (
                <section className="mobile-nav-section" key={group.label}>
                  <h2><span aria-hidden="true">{group.icon}</span>{group.label}</h2>
                  <div className="mobile-nav-list">
                    {group.pages.map((page) => {
                      const item = toolNavItemByPage.get(page);
                      if (!item) return null;
                      return (
                        <button
                          key={item.page}
                          type="button"
                          className={currentPage === item.page ? 'active' : ''}
                          onClick={() => goToPage(item.page)}
                        >
                          <span aria-hidden="true">{item.icon}</span>
                          <b>{item.label}</b>
                          <span aria-hidden="true">›</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            <footer className="mobile-nav-actions">
              <a href={`/manual_menu.html#${currentPage || 'login'}`} target="_blank" rel="noopener noreferrer" onClick={() => setMobileMenuOpen(false)}>❔ คู่มือหน้านี้</a>
              <button type="button" onClick={() => { setMobileMenuOpen(false); setPasswordDialogOpen(true); }}>🔑 เปลี่ยนรหัสผ่าน</button>
              {canOpenPage('settings') && (
                <button type="button" onClick={() => {
                  if (updateInfo?.available) window.sessionStorage.setItem('settings_target_tab', 'update');
                  setMobileMenuOpen(false);
                  goToPage('settings');
                }}>
                  ⚙️ ตั้งค่าระบบ {updateInfo?.available ? `🔔 (มีอัปเดตใหม่ ${updateInfo.behind})` : ''}
                </button>
              )}
              <button type="button" className="is-danger" onClick={() => void handleLogout()}>⏻ ออกจากระบบ</button>
            </footer>
          </aside>
        </ModalDialog>
      )}

      <main className="app-main" ref={mainRef} tabIndex={-1}>
        {/* แยกจากหน้าอื่น เพราะงานนำเข้าที่ค้างอยู่ต้องไม่หายเมื่อหน้าอื่นพัง */}
        {(repstmEverVisited || currentPage === 'repstm') && (
          <div style={{ display: currentPage === 'repstm' ? 'contents' : 'none' }}>
            <ErrorBoundary resetKey={currentPage}>
              <Suspense fallback={pageLoading}>
                <RepStmImportPage currentUserName={userDisplayName} />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
        <ErrorBoundary resetKey={currentPage}>
        <Suspense fallback={pageLoading}>
        {currentPage === 'staff' && <StaffPage />}
        {currentPage === 'ipd' && <IPDPage />}
        {currentPage === 'ipdExport' && <IpdFdhExportPage />}
        {currentPage === 'ipdClaimMonitor' && <IpdClaimMonitorPage />}
        {currentPage === 'collaboration' && <CollaborationHubPage currentUser={authSession.user} />}
        {currentPage === 'aiReports' && <AiReportWorkspacePage />}
        {currentPage === 'hospitalReports' && <HospitalReportHubPage />}
        {currentPage === 'ssjRawServ' && <SsjRawServReportPage />}
        {currentPage === 'annualCheckupReport' && <AnnualHealthCheckupReportPage />}
        {currentPage === 'officialReceivable' && <OfficialReceivablePage />}
        {currentPage === 'receivableStandardReport' && <ReceivableStandardReportPage />}
        {currentPage === 'fdh' && <FDHCheckerPage />}
        {currentPage === 'fdhImport' && <FDHImportStatusPage />}
        {currentPage === 'fdhClaimDetail' && <FdhClaimDetailImportPage currentUserName={userDisplayName} />}
        {currentPage === 'nhsoClose' && <NhsoClosePage />}
        {currentPage === 'repstmDownload' && <RepStmDownloadPage />}
        {currentPage === 'rightsServiceDashboard' && <RightsServiceDashboardPage />}
        {currentPage === 'repstmManage' && <RepStmManagePage />}
        {currentPage === 'sssExport' && <SssExportPage />}
        {currentPage === 'sssRepStm' && <SssRepStmPage />}
        {currentPage === 'drugCatalog' && <DrugCatalogPage />}
        {currentPage === 'authenSync' && <AuthenSyncPage />}
        {currentPage === 'receivable' && <ReceivablePage />}
        {currentPage === 'receivableSettlement' && <ReceivableSettlementPage />}
        {currentPage === 'receivableAdjustment' && <ReceivableAdjustmentPage />}
        {currentPage === 'arTrialBalance' && <ArTrialBalancePage />}
        {currentPage === 'insuranceOverview' && <InsuranceOverviewPage />}
        {currentPage === 'executiveMonitor' && <ExecutiveMonitorPage />}
        {currentPage === 'claimChannelHub' && <ClaimChannelHubPage />}
        {currentPage === 'accountingRevenueBudget' && <AccountingRevenueBudgetPage />}
        {currentPage === 'smtBudget' && <SmtBudgetReconcilePage />}
        {currentPage === 'misCompare' && <MisHosComparePage />}
        {currentPage === 'hsubPayment' && <HsubPaymentReconcilePage />}
        {currentPage === 'pcuHerbal' && <PcuHerbalReconcilePage />}
        {currentPage === 'pcuPayout' && <PcuPayoutPage />}
        {currentPage === 'pcuCaseCost' && <PcuCaseCostReportPage />}
        {currentPage === 'unitCostProfit' && <UnitCostProfitPage />}
        {currentPage === 'dailyClaimMonitor' && <DailyClaimMonitorPage />}
        {currentPage === 'ucOutsideCup' && <UcOutsideCupPage />}
        {currentPage === 'dentalAudit' && <DentalAuditPage />}
        {currentPage === 'ktbApproveCode' && <KtbApproveCodeImportPage />}
        {currentPage === 'reconciliation' && <VisitReconciliationPage />}
        {currentPage === 'stmZeroAudit' && <StmZeroAuditPage />}
        {currentPage === 'repSheetZeroAudit' && <RepSheetZeroAuditPage />}
        {currentPage === 'repDailySummary' && <RepDailySummaryPage />}
        {currentPage === 'ppfsBenchmark' && <PpfsBenchmarkPage />}
        {currentPage === 'ppfsVisitMatch' && <PpfsVisitMatchPage />}
        {currentPage === 'repDeny' && <RepDenyPage />}
        {currentPage === 'eclaimUuc2' && <EclaimCCodeUuc2Page />}
        {currentPage === 'admin' && <AdminDashboard />}
        {currentPage === 'specific' && <SpecificFundPage allowedFundIds={authSession.user.fund_permissions} />}
        {currentPage === 'fundFdh' && <SpecificFundPage channelView="fdh" allowedFundIds={authSession.user.fund_permissions} />}
        {currentPage === 'fund43' && <SpecificFundPage channelView="43" allowedFundIds={authSession.user.fund_permissions} />}
        {currentPage === 'fundKtb' && <SpecificFundPage channelView="ktb" allowedFundIds={authSession.user.fund_permissions} />}
        {currentPage === 'fundOther' && <SpecificFundPage channelView="other" allowedFundIds={authSession.user.fund_permissions} />}
        {currentPage === 'monitor' && <SpecialMonitorPage />}
        {currentPage === 'fsMonitor' && <FsMonitorPage />}
        {currentPage === 'revenueOpportunity' && <RevenueOpportunityPage />}
        {currentPage === 'mophDmht' && <MophDmhtClaimPage />}
        {currentPage === 'mophVaccine' && <MophVaccineClaimPage />}
        {currentPage === 'preValidator' && <PreSubmitValidatorPage />}
        {currentPage === 'workQueue' && <WorkQueuePage />}
        {currentPage === 'rejectTracking' && <RejectedClaimTrackingPage />}
        {currentPage === 'uuc1Tracking' && <Uuc1TrackingPage />}
        {currentPage === 'guide' && <GuidePage />}
        {currentPage === 'icd9Lookup' && <Icd9LookupPage />}
        {currentPage === 'settings' && <SettingsPage />}
        {currentPage === 'memberAdmin' && <MemberAdminPage currentUserId={authSession.user.id} />}
        </Suspense>
        </ErrorBoundary>
      </main>
      <nav className="mobile-bottom-nav" aria-label="เมนูลัด">
        {mobilePrimaryItems.map((item) => (
          <button
            key={item.page}
            type="button"
            className={currentPage === item.page ? 'active' : ''}
            onClick={() => goToPage(item.page)}
            aria-current={currentPage === item.page ? 'page' : undefined}
            aria-label={item.label}
          >
            <span aria-hidden="true">{item.icon}</span>
            <b>{item.shortLabel || item.label}</b>
          </button>
        ))}
        <button
          type="button"
          className={mobileMoreActive ? 'active' : ''}
          onClick={() => setMobileMenuOpen(true)}
          aria-label={`เมนูทั้งหมด หน้าปัจจุบัน ${currentPage ? menuLabelByPage[currentPage] || '' : ''}`}
        >
          <span aria-hidden="true">☰</span>
          <b>เมนู</b>
        </button>
      </nav>
      {passwordDialogOpen && (
        <ModalDialog className="password-dialog-backdrop" labelledBy="password-dialog-title" onClose={closePasswordDialog}>
          <section className="password-dialog">
            <header>
              <div>
                <h2 id="password-dialog-title">เปลี่ยนรหัสผ่าน</h2>
                <p>ระบบจะออกจากทุกอุปกรณ์หลังเปลี่ยนสำเร็จ</p>
              </div>
              <button type="button" onClick={closePasswordDialog} aria-label="ปิด">✕</button>
            </header>
            <div className="password-dialog-body">
              <label>รหัสผ่านปัจจุบัน<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
              <label>รหัสผ่านใหม่<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
              <label>ยืนยันรหัสผ่านใหม่<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
              <small>อย่างน้อย 12 ตัวอักษร และต้องไม่ซ้ำกับรหัสผ่านเดิม</small>
              {passwordError && <div className="alert alert-danger" role="alert">{passwordError}</div>}
            </div>
            <footer>
              <button type="button" className="btn" onClick={closePasswordDialog} disabled={passwordSaving}>ยกเลิก</button>
              <button type="button" className="btn btn-primary" onClick={() => void handleChangePassword()} disabled={passwordSaving || !currentPassword || !newPassword || !confirmPassword}>{passwordSaving ? 'กำลังบันทึก…' : 'เปลี่ยนรหัสผ่าน'}</button>
            </footer>
          </section>
        </ModalDialog>
      )}
      {!mobileMenuOpen && currentPage !== 'aiReports' && canOpenPage('aiReports') && (
        <LocalAiAssistant avoidBottomActionBar={currentPage === 'fdh' || currentPage === 'ipdExport'} />
      )}
      {!mobileMenuOpen && <TableScrollNavigator />}
      {updateSuccessToast && (
        <div
          style={{
            position: 'fixed',
            top: 16,
            right: 16,
            zIndex: 2500,
            background: '#16a34a',
            color: '#fff',
            padding: '12px 16px',
            borderRadius: 12,
            boxShadow: '0 10px 30px rgba(22, 163, 74, 0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontWeight: 600,
            fontSize: 13.5,
          }}
        >
          <span>✅ {updateSuccessToast} (v{__APP_VERSION__})</span>
          <button
            type="button"
            onClick={() => setUpdateSuccessToast(null)}
            style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: 15 }}
          >
            ✕
          </button>
        </div>
      )}
      <OneClickUpdateModal
        open={updateModalOpen}
        isAdmin={isAdmin}
        behindHint={updateInfo?.behind || 0}
        onClose={() => setUpdateModalOpen(false)}
        onSnoozeToday={handleSnoozeUpdateToday}
        onOpenAdvancedSettings={() => {
          window.sessionStorage.setItem('settings_target_tab', 'update');
          goToPage('settings');
        }}
      />
    </div>
  );
}


export default App;
