import React, { useMemo, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ClipboardCheck,
  History,
  Languages,
  LayoutDashboard,
  Newspaper,
  LogOut,
  Map,
  MapPin,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { NAV_ITEMS, type NavItemConfig } from '../../config/routes';
import { useI18n, type TranslationKey } from '../../i18n';
import { computeOperationalInsights } from '../../lib/anomalyAnalytics';
import { isAssignmentExpiredNeedsRenewal, isAssignmentExpiringSoon } from '../../lib/deploymentEngine';
import { useAppStore } from '../../store';
import { Badge } from '../ui';
import { BrandEmblem } from '../ui/BrandEmblem';
import { isBackendMode } from '../../config/env';
import { ChangePassword } from '../account/ChangePassword';
import { SyncStatus } from './SyncStatus';
import { ConflictDialog } from './ConflictDialog';

const ICONS: Record<NavItemConfig['icon'], React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  briefing: Newspaper,
  map: Map,
  incidents: AlertTriangle,
  reports: BarChart3,
  inspect: ClipboardCheck,
  history: History,
  checkposts: MapPin,
  admin: Settings,
};

const NAV_LABEL_KEYS: Record<string, TranslationKey> = {
  '/dashboard': 'app.nav.dashboard',
  '/briefing': 'br.title',
  '/map': 'app.nav.map',
  '/incidents': 'app.nav.incidents',
  '/reports': 'app.nav.reports',
  '/inspect': 'app.nav.inspect',
  '/history': 'app.nav.history',
  '/checkposts': 'app.nav.checkposts',
  '/admin': 'app.nav.admin',
};

const MOBILE_PRIORITY = ['/inspect', '/dashboard', '/briefing', '/map', '/incidents', '/history', '/reports', '/checkposts', '/admin'];

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  React.useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  const navigate = useNavigate();
  const location = useLocation();
  const { t, lang, setLang, roleLabel } = useI18n();

  const currentUser = useAppStore((s) => s.currentUser);
  const sessionStatus = useAppStore((s) => s.sessionStatus);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const incidents = useAppStore((s) => s.incidents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const coordMessages = useAppStore((s) => s.coordMessages);
  const officerAssignments = useAppStore((s) => s.officerAssignments);
  const reinforcementRequests = useAppStore((s) => s.reinforcementRequests);
  const inspections = useAppStore((s) => s.inspections);
  const anomalyConfig = useAppStore((s) => s.anomalyConfig);
  const insightReviews = useAppStore((s) => s.insightReviews);
  const dataMode = useAppStore((s) => s.dataMode);
  const connectionStatus = useAppStore((s) => s.connectionStatus);
  const lastSyncError = useAppStore((s) => s.lastSyncError);
  const setLastSyncError = useAppStore((s) => s.setLastSyncError);
  const logout = useAppStore((s) => s.logout);

  const notificationSummary = useMemo(() => {
    const isOfficer = currentUser?.role === 'officer';
    const isCommandRole =
      currentUser?.role === 'supervisor' || currentUser?.role === 'admin';
    const officerPostId = currentUser?.checkPostId;
    const reportedIncidents = isOfficer || isCommandRole
      ? incidents.filter(
          (i) =>
            i.status === 'reported' &&
            (!isOfficer || !officerPostId || i.checkPostId === officerPostId)
        )
      : [];
    const pendingCoords = coordMessages.filter(
      (m) =>
        !m.resolvedAt &&
        (!isOfficer ||
          !officerPostId ||
          !m.targetCheckPostId ||
          m.targetCheckPostId === officerPostId ||
          m.checkPostId === officerPostId)
    );
    const openJourneys = isCommandRole
      ? journeyAlerts.filter((a) => a.status !== 'RESOLVED')
      : [];
    const pendingReinforcements = isCommandRole
      ? reinforcementRequests.filter((r) => r.status === 'pending')
      : [];
    const renewalDueAssignments =
      currentUser?.role === 'admin'
        ? officerAssignments.filter(
            (a) => isAssignmentExpiredNeedsRenewal(a) || isAssignmentExpiringSoon(a)
          )
        : [];
    const openInsightsCount = isCommandRole
      ? computeOperationalInsights({
          checkPosts,
          inspections,
          incidents,
          config: anomalyConfig,
        }).insights.filter((ins) => (insightReviews[ins.dedupKey]?.status ?? 'open') === 'open')
          .length
      : 0;
    return {
      reportedIncidents,
      pendingCoords,
      openJourneys,
      pendingReinforcements,
      renewalDueAssignments,
      openInsightsCount,
      total:
        reportedIncidents.length +
        pendingCoords.length +
        openJourneys.length +
        pendingReinforcements.length +
        renewalDueAssignments.length +
        openInsightsCount,
    };
  }, [currentUser, checkPosts, inspections, incidents, coordMessages, journeyAlerts, reinforcementRequests, officerAssignments, anomalyConfig, insightReviews]);

  // BACKEND reload: wait for the cookie session to be verified before deciding to redirect.
  if (!currentUser && sessionStatus === 'loading') {
    return (
      <div role="status" aria-live="polite" className="flex min-h-screen items-center justify-center text-sm font-medium text-slate-600">
        {t('auth.verifyingSession')}
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Navigate
        to={sessionStatus === 'expired' ? '/login?expired=1' : '/login'}
        state={{ from: location.pathname }}
        replace
      />
    );
  }

  const assignedCheckPost = currentUser.checkPostId
    ? checkPosts.find((cp) => cp.id === currentUser.checkPostId)
    : undefined;

  const allowedItems = NAV_ITEMS.filter((item) =>
    item.roles.includes(currentUser.role)
  );
  const monitoringItems = allowedItems.filter((i) => i.group === 'monitoring');
  const operationItems = allowedItems.filter((i) => i.group === 'operations');

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const navLabel = (item: NavItemConfig) =>
    NAV_LABEL_KEYS[item.path] ? t(NAV_LABEL_KEYS[item.path]) : item.label;

  const renderNavSection = (title: string, items: NavItemConfig[]) => {
    if (items.length === 0) return null;
    return (
      <div>
        <p className="px-5 pb-1.5 text-xs font-medium text-slate-300">{title}</p>
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          return (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                [
                  'flex min-h-[44px] items-center gap-3 border-l-[3px] pl-[17px] pr-3 text-sm',
                  isActive
                    ? 'border-khaki-400 bg-white/10 font-semibold text-white'
                    : 'border-transparent font-medium text-slate-300 hover:bg-white/5 hover:text-white',
                ].join(' ')
              }
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="truncate">{navLabel(item)}</span>
            </NavLink>
          );
        })}
      </div>
    );
  };

  const initials = currentUser.name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const currentNav = NAV_ITEMS.find((item) => location.pathname.startsWith(item.path));
  const sectionLabel = currentNav ? navLabel(currentNav) : t('app.fullTitle');

  const modeLabel =
    dataMode === 'backend'
      ? t('app.mode.backend', { status: connectionStatus })
      : t('app.mode.demoFooter');

  const primaryItems = [...allowedItems]
    .sort((a, b) => MOBILE_PRIORITY.indexOf(a.path) - MOBILE_PRIORITY.indexOf(b.path))
    .slice(0, 4);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy-950 text-white">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <BrandEmblem size="md" />
          <div className="min-w-0">
            <p className="truncate font-display text-base font-bold leading-tight">{t('app.brand')}</p>
            <p className="truncate text-xs leading-tight text-slate-300">{t('app.tagline')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label={t('app.nav.closeMenu')}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto py-4" aria-label={t('app.nav.mainAria')}>
        {renderNavSection(t('app.nav.group.monitoring'), monitoringItems)}
        {renderNavSection(t('app.nav.group.operations'), operationItems)}
      </nav>

      <div className="space-y-3 border-t border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold"
            aria-hidden="true"
          >
            {initials}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{currentUser.name}</p>
            <p className="truncate text-xs text-slate-300">{roleLabel(currentUser.role)}</p>
          </div>
        </div>
        {assignedCheckPost && (
          <p className="text-xs leading-snug text-slate-400">{assignedCheckPost.name}</p>
        )}
        {isBackendMode() && <ChangePassword />}
        <button
          type="button"
          onClick={handleLogout}
          className="flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-white/20 text-xs font-semibold text-white hover:border-white/40 hover:bg-white/10"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          {t('app.signOut')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen overflow-x-clip bg-slate-50">
      <aside className="hidden print:hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-60 lg:flex-col">
        {sidebarContent}
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-[1100] flex print:hidden lg:hidden">
          <div
            className="fixed inset-0 bg-navy-950/60"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60 print:pl-0">
        <header className="sticky top-0 z-[1000] flex min-h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label={t('app.nav.openMenu')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-md text-navy-900 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <BrandEmblem size="sm" className="lg:hidden" />
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold leading-tight text-navy-900">
                {sectionLabel}
              </p>
              <p className="truncate text-xs leading-tight text-slate-500">
                {assignedCheckPost ? assignedCheckPost.name : t('app.district')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            {/* Language Switcher (English / Kannada) */}
            <div
              role="group"
              aria-label={t('app.lang.switch')}
              className="inline-flex items-center rounded-md border border-slate-300 bg-slate-50 p-0.5 text-[11px] font-semibold"
            >
              <Languages className="ml-1 mr-0.5 hidden h-3.5 w-3.5 text-slate-500 sm:block" aria-hidden="true" />
              <button
                type="button"
                aria-pressed={lang === 'en'}
                aria-label={t('app.lang.switchToEn')}
                onClick={() => setLang('en')}
                className={`cursor-pointer rounded px-2 py-1 ${
                  lang === 'en' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {t('app.lang.en')}
              </button>
              <button
                type="button"
                aria-pressed={lang === 'kn'}
                aria-label={t('app.lang.switchToKn')}
                onClick={() => setLang('kn')}
                className={`cursor-pointer rounded px-2 py-1 ${
                  lang === 'kn' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {t('app.lang.kn')}
              </button>
            </div>

            {/* Notification panel trigger */}
            <div className="relative">
              <button
                type="button"
                aria-label={t('app.notifications.open')}
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-navy-900 hover:bg-slate-100"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {notificationSummary.total > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                    {notificationSummary.total}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  role="dialog"
                  aria-label={t('app.notifications')}
                  className="fixed right-3 top-14 z-[1200] w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-slate-200 bg-white shadow-xl sm:absolute sm:right-0 sm:top-11"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
                    <p className="text-xs font-bold text-navy-900">
                      {t('app.notifications')} ({notificationSummary.total})
                    </p>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label={t('common.close')}
                      className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-80 space-y-3 overflow-y-auto p-3 text-xs">
                    {notificationSummary.total === 0 ? (
                      <p className="py-4 text-center text-slate-500">
                        {t('app.notifications.empty')}
                      </p>
                    ) : (
                      <>
                        {notificationSummary.pendingCoords.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-semibold text-amber-900">
                              {t('app.notifications.coordPending')} (
                              {notificationSummary.pendingCoords.length})
                            </p>
                            {notificationSummary.pendingCoords.slice(0, 3).map((m) => (
                              <div
                                key={m.id}
                                className="rounded border border-amber-200 bg-amber-50/70 px-2.5 py-1.5"
                              >
                                <p className="font-semibold text-slate-900">{m.subject}</p>
                                <p className="truncate text-[11px] text-slate-700">{m.body}</p>
                              </div>
                            ))}
                          </div>
                        )}

                        {notificationSummary.reportedIncidents.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-semibold text-red-900">
                              {t('app.notifications.reportedIncidents')} (
                              {notificationSummary.reportedIncidents.length})
                            </p>
                            {notificationSummary.reportedIncidents.slice(0, 3).map((inc) => (
                              <Link
                                key={inc.id}
                                to={`/incidents/${inc.id}`}
                                onClick={() => setNotifOpen(false)}
                                className="block rounded border border-red-200 bg-red-50/60 px-2.5 py-1.5 hover:bg-red-50"
                              >
                                <p className="font-semibold text-red-950">{inc.id}</p>
                                <p className="line-clamp-2 text-[11px] text-red-900">
                                  {inc.description}
                                </p>
                              </Link>
                            ))}
                          </div>
                        )}

                        {notificationSummary.openJourneys.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-navy-900">
                              {t('app.notifications.journeyAlerts')} (
                              {notificationSummary.openJourneys.length})
                            </p>
                            <p className="text-[11px] text-slate-600">
                              {notificationSummary.openJourneys
                                .slice(0, 3)
                                .map((a) => a.vehicleNumber)
                                .join(', ')}
                            </p>
                          </div>
                        )}

                        {notificationSummary.pendingReinforcements.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-amber-900">
                              {t('app.notifications.reinforcement')} (
                              {notificationSummary.pendingReinforcements.length})
                            </p>
                            {notificationSummary.pendingReinforcements.slice(0, 2).map((rf) => (
                              <Link
                                key={rf.id}
                                to="/dashboard"
                                onClick={() => setNotifOpen(false)}
                                className="block rounded border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 hover:bg-amber-50"
                              >
                                <p className="font-semibold text-slate-900">
                                  {rf.id} (+{rf.additionalOfficersNeeded} • {rf.urgency})
                                </p>
                                <p className="truncate text-[11px] text-slate-700">{rf.reason}</p>
                              </Link>
                            ))}
                          </div>
                        )}

                        {notificationSummary.renewalDueAssignments.length > 0 && (
                          <Link
                            to="/checkposts?tab=weekly"
                            onClick={() => setNotifOpen(false)}
                            className="block rounded border border-red-200 bg-red-50/60 px-2.5 py-1.5 hover:bg-red-50"
                          >
                            <p className="text-[11px] font-semibold text-red-900">
                              {t('app.notifications.renewals')} (
                              {notificationSummary.renewalDueAssignments.length})
                            </p>
                          </Link>
                        )}

                        {notificationSummary.openInsightsCount > 0 && (
                          <Link
                            to="/dashboard#operational-insights"
                            onClick={() => setNotifOpen(false)}
                            className="block rounded border border-navy-200 bg-navy-50/70 px-2.5 py-1.5 hover:bg-navy-50"
                          >
                            <p className="text-[11px] font-semibold text-navy-900">
                              {t('app.notifications.insights')} (
                              {notificationSummary.openInsightsCount})
                            </p>
                          </Link>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
                    {currentUser.role !== 'officer' ? (
                      <>
                        <Link
                          to="/dashboard"
                          onClick={() => setNotifOpen(false)}
                          className="font-semibold text-navy-700 hover:underline"
                        >
                          {t('app.notifications.viewAll')}
                        </Link>
                        <Link
                          to="/incidents"
                          onClick={() => setNotifOpen(false)}
                          className="font-semibold text-navy-700 hover:underline"
                        >
                          {t('app.notifications.viewIncidents')}
                        </Link>
                      </>
                    ) : (
                      <Link
                        to="/inspect"
                        onClick={() => setNotifOpen(false)}
                        className="font-semibold text-navy-700 hover:underline"
                      >
                        {t('app.nav.inspect')}
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </div>

            {(!isOnline || (dataMode === 'backend' && connectionStatus !== 'connected')) && (
              <Badge
                variant="amber"
                aria-label={!isOnline ? t('app.freshness.offline') : t('app.freshness.backendDisconnected')}
                className="hidden sm:inline-flex"
              >
                <span>{!isOnline ? t('app.freshness.offline') : modeLabel}</span>
              </Badge>
            )}

            <div className="hidden border-l border-slate-200 pl-3 text-right md:block">
              <p className="text-sm font-semibold leading-tight text-navy-900">{currentUser.name}</p>
              <p className="text-xs leading-tight text-slate-500">{roleLabel(currentUser.role)}</p>
            </div>
            <span
              className="hidden text-xs font-semibold text-navy-900 sm:inline md:hidden"
              aria-label={`Role: ${roleLabel(currentUser.role)}`}
            >
              {roleLabel(currentUser.role, true)}
            </span>
          </div>
        </header>

        {lastSyncError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 print:hidden"
          >
            <span>
              <strong>{t('app.syncIssue')}</strong> {lastSyncError}
            </span>
            <button
              type="button"
              onClick={() => setLastSyncError(null)}
              className="cursor-pointer font-semibold underline hover:text-red-700"
            >
              {t('app.dismiss')}
            </button>
          </div>
        )}

        <main className="min-w-0 flex-1 p-3 pb-24 sm:p-6 sm:pb-24 lg:p-6 lg:pb-6 xl:px-8 print:p-0 flex flex-col">
          <div className="mx-auto w-full max-w-[1400px] flex-1 print:max-w-none">
            <Outlet />
            <SyncStatus />
        <ConflictDialog />
          </div>
          <footer
            aria-label={t('branding.hackathonDisclosure')}
            className="mx-auto mt-8 w-full max-w-[1400px] border-t border-slate-200 pt-3 text-center text-[11px] text-slate-500 print:hidden"
          >
            {dataMode === 'demo' ? `${t('app.mode.demoFooter')} · ` : ''}
            {t('branding.hackathonDisclosure')}
          </footer>
        </main>

        <nav
          aria-label={t('app.nav.quickAria')}
          className="fixed inset-x-0 bottom-0 z-[1000] flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
        >
          {primaryItems.map((item) => {
            const Icon = ICONS[item.icon];
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  [
                    'flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1 border-t-2 text-[11px] font-medium',
                    isActive ? 'border-navy-900 text-navy-900' : 'border-transparent text-slate-500',
                  ].join(' ')
                }
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="max-w-full truncate px-1">{navLabel(item)}</span>
              </NavLink>
            );
          })}
          {allowedItems.length > primaryItems.length && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="flex min-h-[56px] flex-1 cursor-pointer flex-col items-center justify-center gap-1 border-t-2 border-transparent text-[11px] font-medium text-slate-500"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
              {t('app.nav.more')}
            </button>
          )}
        </nav>
      </div>
    </div>
  );
}
