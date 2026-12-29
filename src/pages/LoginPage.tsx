import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Info,
  LayoutDashboard,
  LogIn,
  LogOut,
  RotateCcw,
  Settings,
} from 'lucide-react';
import { isBackendMode } from '../config/env';
import { ROLE_HOME, ROLE_LABELS } from '../config/routes';
import { backendDataProvider } from '../lib/dataProvider';
import { useAppStore } from '../store';
import type { User, UserRole } from '../types';
import { Badge, Button, Card, Input, Select } from '../components/ui';

const ROLE_ORDER: UserRole[] = ['officer', 'supervisor', 'admin'];

const ROLE_META: Record<
  UserRole,
  {
    badgeVariant: 'active' | 'navy' | 'amber';
    description: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  officer: {
    badgeVariant: 'active',
    description: 'Record vehicle inspections and report suspected violations',
    icon: ClipboardCheck,
  },
  supervisor: {
    badgeVariant: 'navy',
    description: 'Monitor check posts, incidents, map view, and reports',
    icon: LayoutDashboard,
  },
  admin: {
    badgeVariant: 'amber',
    description: 'Manage user roles, check posts, and demo settings',
    icon: Settings,
  },
};

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isExpired = searchParams.get('expired') === '1';
  const backendMode = isBackendMode();

  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const login = useAppStore((s) => s.login);
  const logout = useAppStore((s) => s.logout);
  const setAuthenticatedUser = useAppStore((s) => s.setAuthenticatedUser);
  const setSessionStatus = useAppStore((s) => s.setSessionStatus);
  const hydrateBackendSnapshot = useAppStore((s) => s.hydrateBackendSnapshot);
  const setLastSyncError = useAppStore((s) => s.setLastSyncError);
  const resetDemoData = useAppStore((s) => s.resetDemoData);

  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [selectedUserId, setSelectedUserId] = useState<string>(
    () => users.find((u) => u.role === 'officer')?.id ?? users[0]?.id ?? ''
  );
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submittingBackend, setSubmittingBackend] = useState(false);
  const [error, setError] = useState<string>('');
  const [showAllAccounts, setShowAllAccounts] = useState<boolean>(false);
  const [resetMessage, setResetMessage] = useState<string>('');

  const filteredUsers = useMemo(
    () =>
      roleFilter === 'all' ? users : users.filter((u) => u.role === roleFilter),
    [roleFilter, users]
  );

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) ?? null,
    [selectedUserId, users]
  );

  const featuredDemoUsers = useMemo(() => {
    return ROLE_ORDER.map((role) =>
      users.find((u) => u.role === role)
    ).filter((u): u is User => Boolean(u));
  }, [users]);

  const getCheckPost = (checkPostId?: string) => {
    if (!checkPostId) return undefined;
    return checkPosts.find((cp) => cp.id === checkPostId);
  };

  const signInAs = (userId: string) => {
    const loggedIn = login(userId);
    if (!loggedIn) {
      setError('Unable to sign in with the selected account. Please pick a valid demo user.');
      return;
    }
    setError('');
    navigate(ROLE_HOME[loggedIn.role], { replace: true });
  };

  const handleBackendSignIn = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError('Enter your official user ID / email and password.');
      return;
    }
    setSubmittingBackend(true);
    setError('');
    setSessionStatus('loading');
    try {
      const user = await backendDataProvider.login({
        identifier: identifier.trim(),
        password,
      });
      setAuthenticatedUser(user, 'authenticated');
      const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
      hydrateBackendSnapshot(snapshot);
      navigate(ROLE_HOME[user.role], { replace: true });
    } catch (err) {
      setSessionStatus('unauthenticated');
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to authenticate with the centralized backend server.';
      setError(msg);
      setLastSyncError(msg);
    } finally {
      setSubmittingBackend(false);
    }
  };

  const handleRoleFilterChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextRole = e.target.value as 'all' | UserRole;
    setRoleFilter(nextRole);
    setError('');
    const nextList =
      nextRole === 'all' ? users : users.filter((u) => u.role === nextRole);
    if (!nextList.some((u) => u.id === selectedUserId)) {
      setSelectedUserId(nextList[0]?.id ?? '');
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedUserId) {
      setError('Please select a demo account before signing in.');
      return;
    }
    signInAs(selectedUserId);
  };

  const handleResetDemo = () => {
    try {
      resetDemoData();
      setError('');
      setResetMessage('Sample check posts, inspections, and incidents were restored.');
      window.setTimeout(() => setResetMessage(''), 4000);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to reset sample data in browser storage.'
      );
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        {/* Brand Header — plain typographic monogram only, no government logos/emblems */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-white font-bold text-lg tracking-tight shadow-xs"
              aria-hidden="true"
            >
              EC
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-navy-900 tracking-tight">
                Election Check Post Management System
              </h1>
              <p className="text-sm text-slate-600">
                Shivamogga District Police — Prototype Console
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={backendMode ? 'active' : 'amber'}>
              {backendMode ? 'Backend API Mode' : 'DEMO Mode'}
            </Badge>
            <Badge variant="neutral" dot={false}>
              {backendMode ? 'No fictional fallback' : 'Fictional Data'}
            </Badge>
          </div>
        </header>

        {/* Session expiration alert */}
        {isExpired && !currentUser && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <p>
              <strong>Session expired:</strong> Please sign in again to continue. Unsubmitted local drafts remain preserved on this device.
            </p>
          </div>
        )}

        {/* Existing active-session banner */}
        {currentUser && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3.5">
            <div className="flex items-start gap-2.5 text-sm text-emerald-900 min-w-0">
              <CheckCircle2
                className="h-5 w-5 shrink-0 text-emerald-700 mt-0.5"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="font-semibold">
                  Signed in as {currentUser.name} ({ROLE_LABELS[currentUser.role]})
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Continue to your workspace or choose another demo account below.
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 shrink-0">
              <Button
                variant="success"
                className="min-h-[44px]"
                rightIcon={<ArrowRight className="h-4 w-4" />}
                onClick={() =>
                  navigate(ROLE_HOME[currentUser.role], { replace: true })
                }
              >
                Go to {ROLE_HOME[currentUser.role]}
              </Button>
              <Button
                variant="secondary"
                className="min-h-[44px]"
                leftIcon={<LogOut className="h-4 w-4" />}
                onClick={logout}
              >
                Sign out
              </Button>
            </div>
          </div>
        )}

        {/* Main 1-column (mobile) / 2-column (desktop) layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Backend Credential Sign-in OR Demo Account Picker */}
          {backendMode ? (
            <Card
              title="Authorized Sign-in"
              subtitle="Sign in with your centralized backend credentials. Demo accounts are disabled in BACKEND mode."
              action={<Badge variant="active" dot={false}>POST /api/auth/login</Badge>}
              className="lg:col-span-5"
            >
              <form onSubmit={(e) => void handleBackendSignIn(e)} noValidate className="space-y-4">
                <Input
                  label="Badge / User ID or Email"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="min-h-[44px]"
                />
                <Input
                  label="Password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="min-h-[44px]"
                />
                {error && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {error}
                  </p>
                )}
                <Button
                  type="submit"
                  fullWidth
                  className="min-h-[44px]"
                  disabled={submittingBackend}
                  leftIcon={<LogIn className="h-4 w-4" />}
                >
                  {submittingBackend ? 'Signing in…' : 'Sign in'}
                </Button>
                <p className="text-[11px] text-slate-500">
                  Credentials are sent solely to the configured backend API. Fictional demo records are never substituted on failure.
                </p>
              </form>
            </Card>
          ) : (
          <Card
            title="Demo login"
            subtitle="Pick a role and account to enter the prototype without a password."
            action={<Badge variant="navy" dot={false}>No password</Badge>}
            className="lg:col-span-5"
          >
            <form onSubmit={handleFormSubmit} noValidate className="space-y-4">
              <Select
                label="Role"
                value={roleFilter}
                onChange={handleRoleFilterChange}
                className="min-h-[44px]"
                options={[
                  { value: 'all', label: 'All roles (10 demo accounts)' },
                  { value: 'officer', label: `${ROLE_LABELS.officer} (7)` },
                  { value: 'supervisor', label: `${ROLE_LABELS.supervisor} (2)` },
                  { value: 'admin', label: `${ROLE_LABELS.admin} (1)` },
                ]}
              />

              <Select
                label="Account"
                value={selectedUserId}
                onChange={(e) => {
                  setSelectedUserId(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Select a demo user..."
                className="min-h-[44px]"
                error={error || undefined}
                options={filteredUsers.map((u) => {
                  const post = getCheckPost(u.checkPostId);
                  return {
                    value: u.id,
                    label: post
                      ? `${u.name} — ${ROLE_LABELS[u.role]} (${post.policeStation})`
                      : `${u.name} — ${ROLE_LABELS[u.role]}`,
                  };
                })}
              />

              {selectedUser && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Selected destination
                    </span>
                    <Badge variant={ROLE_META[selectedUser.role].badgeVariant}>
                      {ROLE_LABELS[selectedUser.role]}
                    </Badge>
                  </div>
                  <p className="text-sm font-medium text-navy-900">
                    Redirects to{' '}
                    <code className="font-mono text-xs rounded bg-white border border-slate-200 px-1.5 py-0.5 text-navy-800">
                      {ROLE_HOME[selectedUser.role]}
                    </code>
                  </p>
                  {selectedUser.checkPostId && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-slate-700">
                      <span>
                        Assigned post:{' '}
                        <strong>
                          {getCheckPost(selectedUser.checkPostId)?.name ??
                            selectedUser.checkPostId}
                        </strong>
                      </span>
                      {getCheckPost(selectedUser.checkPostId)?.status && (
                        <Badge
                          variant={
                            getCheckPost(selectedUser.checkPostId)?.status === 'active'
                              ? 'active'
                              : 'inactive'
                          }
                        >
                          {getCheckPost(selectedUser.checkPostId)?.status === 'active'
                            ? 'Active'
                            : 'Inactive'}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
              )}

              <Button
                type="submit"
                fullWidth
                size="lg"
                className="min-h-[48px]"
                leftIcon={<LogIn className="h-4 w-4" />}
              >
                Sign in (Demo login)
              </Button>

              <div className="flex items-start gap-2.5 rounded-lg border border-navy-100 bg-navy-50 px-3 py-2.5 text-xs text-navy-900">
                <Info
                  className="h-4 w-4 shrink-0 text-navy-700 mt-0.5"
                  aria-hidden="true"
                />
                <p>
                  Sessions stay isolated per browser tab (
                  <code className="font-mono">sessionStorage</code>), so open two
                  tabs to test Officer and Supervisor views side by side while
                  shared records sync live.
                </p>
              </div>
            </form>
          </Card>
          )}

          {/* Right: Quick One-Tap Demo Users per Role (DEMO mode only) OR Backend Integration Notice */}
          {backendMode ? (
            <Card
              title="Backend Integration Active"
              subtitle="Connected to centralized authentication and REST API contracts."
              className="lg:col-span-7"
            >
              <div className="space-y-3 text-xs text-slate-700">
                <p>
                  This frontend is configured with <code className="font-mono font-semibold">VITE_DATA_MODE=backend</code>.
                  Quick demo account buttons and fictional sample data resets are strictly disabled to prevent accidental contamination of real records.
                </p>
                <p className="rounded-lg border border-navy-100 bg-navy-50 px-3 py-2 text-navy-900">
                  <strong>Security notice:</strong> Sessions are managed server-side (HttpOnly cookie or configured token adapter). Frontend route guards are for usability only; authorization is enforced by the backend on every request.
                </p>
              </div>
            </Card>
          ) : (
          <Card
            title="Quick access by role"
            subtitle="One-tap Demo login for each role. Document checks are labeled Simulated."
            action={<Badge variant="neutral" dot={false}>3 roles</Badge>}
            className="lg:col-span-7"
          >
            <div className="space-y-3">
              {featuredDemoUsers.map((user) => {
                const meta = ROLE_META[user.role];
                const Icon = meta.icon;
                const post = getCheckPost(user.checkPostId);

                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => signInAs(user.id)}
                    className="group w-full min-h-[64px] rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-navy-600 hover:bg-navy-50/50 focus-visible:outline-2 focus-visible:outline-navy-700 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy-50 border border-navy-100 text-navy-800">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-navy-900">
                              {user.name}
                            </span>
                            <Badge variant={meta.badgeVariant}>
                              {ROLE_LABELS[user.role]}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-600">
                            {meta.description}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                            <span>
                              Opens{' '}
                              <code className="font-mono font-medium text-navy-800">
                                {ROLE_HOME[user.role]}
                              </code>
                            </span>
                            {post && (
                              <span className="inline-flex items-center gap-1.5">
                                <span aria-hidden="true">•</span>
                                <span>{post.policeStation}</span>
                                <Badge
                                  variant={
                                    post.status === 'active' ? 'active' : 'inactive'
                                  }
                                >
                                  {post.status === 'active' ? 'Active' : 'Inactive'}
                                </Badge>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <ArrowRight
                        className="h-5 w-5 shrink-0 text-slate-400 mt-2 transition-transform group-hover:translate-x-0.5 group-hover:text-navy-800"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                );
              })}

              {/* Expandable list of all demo users */}
              <div className="pt-2 border-t border-slate-200">
                <Button
                  variant="ghost"
                  fullWidth
                  className="min-h-[44px] justify-between px-3 text-slate-700"
                  aria-expanded={showAllAccounts}
                  rightIcon={
                    showAllAccounts ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )
                  }
                  onClick={() => setShowAllAccounts((prev) => !prev)}
                >
                  <span>
                    {showAllAccounts
                      ? 'Hide full demo account list'
                      : `Browse all ${users.length} demo accounts`}
                  </span>
                </Button>

                {showAllAccounts && (
                  <div className="mt-3 space-y-4">
                    {ROLE_ORDER.map((role) => {
                      const roleUsers = users.filter((u) => u.role === role);
                      return (
                        <div key={role} className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                              {ROLE_LABELS[role]}
                            </p>
                            <span className="text-xs font-mono text-slate-500">
                              {ROLE_HOME[role]}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {roleUsers.map((user) => {
                              const post = getCheckPost(user.checkPostId);
                              return (
                                <button
                                  key={user.id}
                                  type="button"
                                  onClick={() => signInAs(user.id)}
                                  className="flex min-h-[52px] items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left transition-colors hover:border-navy-600 hover:bg-navy-50 cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-navy-900">
                                      {user.name}
                                    </p>
                                    <p className="truncate text-xs text-slate-600">
                                      {post ? post.policeStation : user.id}
                                    </p>
                                  </div>
                                  {post ? (
                                    <Badge
                                      variant={
                                        post.status === 'active'
                                          ? 'active'
                                          : 'inactive'
                                      }
                                    >
                                      {post.status === 'active'
                                        ? 'Active'
                                        : 'Inactive'}
                                    </Badge>
                                  ) : (
                                    <Badge variant={ROLE_META[role].badgeVariant}>
                                      {role === 'admin' ? 'Admin' : 'Supervisor'}
                                    </Badge>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </Card>
          )}
        </div>

        {/* Footer */}
        <footer className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-xs text-slate-600">
          <div className="space-y-0.5">
            <p>
              {backendMode
                ? 'Centralized backend mode enabled — no fictional fallback records loaded.'
                : (
                  <>
                    Hackathon prototype using fictional names, vehicles, and records.
                    All document checks are <strong>Simulated</strong>.
                  </>
                )}
            </p>
            {resetMessage && (
              <p className="font-medium text-emerald-800" role="status">
                {resetMessage}
              </p>
            )}
          </div>
          {!backendMode && (
            <Button
              variant="secondary"
              size="sm"
              className="min-h-[44px] self-start sm:self-auto"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleResetDemo}
            >
              Reset sample data
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}
