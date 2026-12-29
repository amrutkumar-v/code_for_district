import React, { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  ClipboardCheck,
  History,
  LayoutDashboard,
  LogOut,
  Map,
  MapPin,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { NAV_ITEMS, ROLE_LABELS, type NavItemConfig } from '../../config/routes';
import { useAppStore } from '../../store';
import { Badge } from '../ui';

const ROLE_SHORT_LABELS: Record<keyof typeof ROLE_LABELS, string> = {
  officer: 'Officer',
  supervisor: 'Supervisor',
  admin: 'Admin',
};

const ICONS: Record<NavItemConfig['icon'], React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  map: Map,
  incidents: AlertTriangle,
  reports: BarChart3,
  inspect: ClipboardCheck,
  history: History,
  checkposts: MapPin,
  admin: Settings,
};

const MOBILE_PRIORITY = ['/inspect', '/dashboard', '/map', '/incidents', '/history', '/reports', '/checkposts', '/admin'];

const MOBILE_LABELS: Record<string, string> = {
  '/inspect': 'Inspect',
  '/map': 'Map',
  '/history': 'History',
};

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const dataMode = useAppStore((s) => s.dataMode);
  const connectionStatus = useAppStore((s) => s.connectionStatus);
  const lastSyncError = useAppStore((s) => s.lastSyncError);
  const setLastSyncError = useAppStore((s) => s.setLastSyncError);
  const logout = useAppStore((s) => s.logout);

  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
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

  const renderNavSection = (title: string, items: NavItemConfig[]) => {
    if (items.length === 0) return null;
    return (
      <div>
        <p className="px-5 pb-1.5 text-xs font-medium text-slate-400">{title}</p>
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
              <span className="truncate">{item.label}</span>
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

  const sectionLabel =
    NAV_ITEMS.find((item) => location.pathname.startsWith(item.path))?.label ??
    'Election Check Post';

  const modeLabel = dataMode === 'backend' ? `Backend mode, ${connectionStatus}` : 'DEMO mode, fictional data';
  const modeShort = dataMode === 'backend' ? 'Backend' : 'DEMO';

  // Phone bottom bar: the four most used destinations, the rest stay in the drawer.
  const primaryItems = [...allowedItems]
    .sort((a, b) => MOBILE_PRIORITY.indexOf(a.path) - MOBILE_PRIORITY.indexOf(b.path))
    .slice(0, 4);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy-950 text-white">
      {/* Brand: typographic monogram only, no government logos or emblems */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-2 border-khaki-400 font-display text-sm font-bold text-khaki-300">
            ECP
          </div>
          <div className="min-w-0">
            <p className="truncate font-display text-base font-bold leading-tight">ECP Shivamogga</p>
            <p className="truncate text-xs leading-tight text-slate-300">Check post command</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto py-4" aria-label="Main">
        {renderNavSection('Command', monitoringItems)}
        {renderNavSection('Field operations', operationItems)}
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
            <p className="truncate text-xs text-slate-300">{ROLE_LABELS[currentUser.role]}</p>
          </div>
        </div>
        {assignedCheckPost && (
          <p className="text-xs leading-snug text-slate-400">{assignedCheckPost.name}</p>
        )}
        <button
          type="button"
          onClick={handleLogout}
          className="flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-white/20 text-xs font-semibold text-white hover:border-white/40 hover:bg-white/10"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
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
        <header className="sticky top-0 z-[1000] flex min-h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-md text-navy-900 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold leading-tight text-navy-900">
                {sectionLabel}
              </p>
              <p className="truncate text-xs leading-tight text-slate-500">
                {assignedCheckPost ? assignedCheckPost.name : 'Shivamogga district'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <Badge variant={dataMode === 'backend' ? 'active' : 'amber'} aria-label={modeLabel}>
              <span className="sm:hidden">{modeShort}</span>
              <span className="hidden sm:inline">{modeLabel}</span>
            </Badge>
            <div className="hidden border-l border-slate-200 pl-4 text-right md:block">
              <p className="text-sm font-semibold leading-tight text-navy-900">{currentUser.name}</p>
              <p className="text-xs leading-tight text-slate-500">{ROLE_LABELS[currentUser.role]}</p>
            </div>
            <span className="text-xs font-semibold text-navy-900 md:hidden" aria-label={`Role: ${ROLE_LABELS[currentUser.role]}`}>
              {ROLE_SHORT_LABELS[currentUser.role]}
            </span>
          </div>
        </header>

        {lastSyncError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 print:hidden"
          >
            <span>
              <strong>Synchronization issue:</strong> {lastSyncError}
            </span>
            <button
              type="button"
              onClick={() => setLastSyncError(null)}
              className="cursor-pointer font-semibold underline hover:text-red-700"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="min-w-0 flex-1 p-3 pb-24 sm:p-6 sm:pb-24 lg:p-6 xl:px-8 print:p-0">
          <div className="mx-auto max-w-[1400px] print:max-w-none">
            <Outlet />
          </div>
        </main>

        <nav
          aria-label="Quick navigation"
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
                <span className="max-w-full truncate px-1">{MOBILE_LABELS[item.path] ?? item.label}</span>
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
              More
            </button>
          )}
        </nav>
      </div>
    </div>
  );
}
