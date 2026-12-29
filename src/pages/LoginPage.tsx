import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  LayoutDashboard,
  LogIn,
  LogOut,
  RotateCcw,
  Settings,
} from 'lucide-react';
import { ENV_CONFIG, isBackendMode } from '../config/env';
import { ROLE_HOME } from '../config/routes';
import { useI18n } from '../i18n';
import { backendDataProvider, isMfaChallenge, type MfaChallengeResponse } from '../lib/dataProvider';
import { useAppStore } from '../store';
import type { User, UserRole } from '../types';
import { AccountSteps, isAccountSetupStep, type AccountStep } from '../components/account/AccountSteps';
import { Badge, Button, Input, Select } from '../components/ui';
import { BrandEmblem } from '../components/ui/BrandEmblem';
import { DISTRICT_PATH, DISTRICT_POSTS, DISTRICT_VIEWBOX, TALUK_PATH } from '../data/districtOutline';

const ROLE_ORDER: UserRole[] = ['officer', 'station_roster_manager', 'supervisor', 'admin'];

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
  station_roster_manager: {
    badgeVariant: 'navy',
    description: 'Manage weekly shifts and rosters for authorized police stations',
    icon: ClipboardCheck,
  },
  supervisor: {
    badgeVariant: 'navy',
    description: 'Monitor check posts, incidents, map view, and reports',
    icon: LayoutDashboard,
  },
  revenue_officer: {
    badgeVariant: 'navy',
    description: 'Cash and goods incidents at an assigned check post',
    icon: ClipboardCheck,
  },
  excise_officer: {
    badgeVariant: 'navy',
    description: 'Liquor and drug incidents at an assigned check post',
    icon: ClipboardCheck,
  },
  admin: {
    badgeVariant: 'amber',
    description: 'Manage user roles, check posts, and system settings',
    icon: Settings,
  },
};

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isExpired = searchParams.get('expired') === '1';
  const backendMode = isBackendMode();
  const { t, lang, setLang, roleLabel } = useI18n();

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
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallengeResponse | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [accountStep, setAccountStep] = useState<AccountStep | null>(null);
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
      setError('Unable to sign in with the selected account. Please pick a valid account.');
      return;
    }
    setError('');
    navigate(ROLE_HOME[loggedIn.role], { replace: true });
  };

  const finishSignIn = async (user: User) => {
    setAuthenticatedUser(user, 'authenticated');
    hydrateBackendSnapshot(await backendDataProvider.fetchWorkspaceSnapshot());
    setAccountStep(null);
    navigate(ROLE_HOME[user.role], { replace: true });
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
      const loginRes = await backendDataProvider.login({
        identifier: identifier.trim(),
        password,
      });
      if (isAccountSetupStep(loginRes)) {
        setAccountStep(loginRes as AccountStep);
        setSessionStatus('unauthenticated');
        return;
      }
      if (isMfaChallenge(loginRes)) {
        if (!ENV_CONFIG.enableMfaUi) {
          throw new Error('Server requires MFA verification, but MFA UI is disabled.');
        }
        setMfaChallenge(loginRes);
        setMfaCode('');
        setSessionStatus('unauthenticated');
        return;
      }
      setAuthenticatedUser(loginRes, 'authenticated');
      const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
      hydrateBackendSnapshot(snapshot);
      navigate(ROLE_HOME[loginRes.role], { replace: true });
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

  const handleMfaVerify = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    const cleanCode = mfaCode.replace(/\s+/g, '');
    if (!/^(\d{6}|[0-9a-f]{5}-[0-9a-f]{5})$/.test(cleanCode)) {
      setError('Enter the 6-digit code, or a recovery code.');
      return;
    }
    setSubmittingBackend(true);
    setError('');
    setSessionStatus('loading');
    try {
      const user = await backendDataProvider.verifyMfa({
        challengeId: mfaChallenge.challengeId,
        code: cleanCode,
      });
      setMfaChallenge(null);
      setMfaCode('');
      setAuthenticatedUser(user, 'authenticated');
      const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
      hydrateBackendSnapshot(snapshot);
      navigate(ROLE_HOME[user.role], { replace: true });
    } catch (err) {
      setSessionStatus('unauthenticated');
      const msg =
        err instanceof Error
          ? err.message
          : 'MFA verification failed. Check the code and try again.';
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
      setError('Please select an account before signing in.');
      return;
    }
    signInAs(selectedUserId);
  };

  const handleResetDemo = () => {
    try {
      resetDemoData();
      setError('');
      setResetMessage('Sample records were restored.');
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
    <div className="flex min-h-screen flex-col bg-white lg:flex-row">
      {/* Identity panel: district outline drawn from the same boundaries the GIS uses */}
      <section className="relative flex flex-col overflow-hidden bg-navy-950 px-5 py-5 text-white sm:px-8 lg:sticky lg:top-0 lg:h-screen lg:w-[46%] lg:px-12 lg:py-10">
        <div className="flex items-center gap-4">
          <BrandEmblem size="lg" />
          <div className="leading-tight">
            <p className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">{t('app.brand')}</p>
            <p className="mt-0.5 text-xs sm:text-sm font-medium text-khaki-300">{t('app.org')}</p>
          </div>
        </div>

        <div className="mt-6 lg:mt-12">
          <h1 className="max-w-[14ch] font-display text-3xl font-bold leading-[1.08] sm:text-4xl xl:text-5xl">
            {t('app.fullTitle')}
          </h1>
          <p className="mt-3 max-w-[46ch] text-sm leading-relaxed text-slate-300 lg:text-base">
            {t('login.lead')}
          </p>
        </div>

        <div className="relative mt-8 hidden min-h-0 flex-1 lg:block">
          <svg
            viewBox={DISTRICT_VIEWBOX}
            className="h-full w-full"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Outline of Shivamogga district with check post locations"
          >
            <path d={TALUK_PATH} fill="none" stroke="#2b4a7a" strokeWidth="1.5" />
            <path d={DISTRICT_PATH} fill="none" stroke="#c9a961" strokeWidth="2.5" strokeLinejoin="round" />
            {DISTRICT_POSTS.map(([x, y]) => (
              <g key={`${x}-${y}`}>
                <circle cx={x} cy={y} r="11" fill="#c9a961" opacity="0.18" />
                <circle cx={x} cy={y} r="4.5" fill="#fff" />
              </g>
            ))}
          </svg>
        </div>

        <p className="mt-4 hidden text-xs text-slate-300 lg:block">
          {t('login.osmAttribution')}{backendMode ? '' : ` ${t('login.illustrativePosts')}`}
        </p>
        <p className="mt-1.5 text-[11px] text-slate-300">
          {t('branding.hackathonDisclosure')}
        </p>
      </section>

      <main className="flex flex-1 flex-col justify-center px-4 py-6 sm:px-8 lg:px-12 lg:py-10">
        <div className="mx-auto w-full max-w-md space-y-5">
          <div className="flex items-center justify-end">
            <div
              role="group"
              aria-label={t('app.lang.switch')}
              className="inline-flex items-center rounded-md border border-slate-300 bg-slate-50 p-0.5 text-xs font-semibold"
            >
              <button
                type="button"
                aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}
                className={`cursor-pointer rounded px-2.5 py-1 ${
                  lang === 'en' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {t('app.lang.en')}
              </button>
              <button
                type="button"
                aria-pressed={lang === 'kn'}
                onClick={() => setLang('kn')}
                className={`cursor-pointer rounded px-2.5 py-1 ${
                  lang === 'kn' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {t('app.lang.kn')}
              </button>
            </div>
          </div>

        {/* Session expiration alert */}
        {isExpired && !currentUser && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <p>
              <strong>{t('login.sessionExpired')}</strong> {t('login.sessionExpiredBody')}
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
                  {t('login.signedInAs', { name: currentUser.name, role: roleLabel(currentUser.role) })}
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  {t('login.continueWorkspace')}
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
                {t('login.goTo', { path: ROLE_HOME[currentUser.role] })}
              </Button>
              <Button
                variant="secondary"
                className="min-h-[44px]"
                leftIcon={<LogOut className="h-4 w-4" />}
                onClick={logout}
              >
                {t('app.signOut')}
              </Button>
            </div>
          </div>
        )}


          {backendMode ? (
            <section aria-labelledby="signin-title" className="space-y-4">
              <div>
                <h2 id="signin-title" className="font-display text-2xl font-bold text-navy-900">
                  {mfaChallenge ? t('login.mfaTitle') : t('login.backendTitle')}
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {mfaChallenge
                    ? (mfaChallenge.message || t('login.mfaSubtitle'))
                    : t('login.backendSubtitle')}
                </p>
              </div>
              {accountStep ? (
                <AccountSteps initial={accountStep} onSignedIn={(user) => void finishSignIn(user)} />
              ) : mfaChallenge ? (
                <form onSubmit={(e) => void handleMfaVerify(e)} noValidate className="space-y-4">
                  <Input
                    label={t('login.mfaCodeLabel')}
                    required
                    autoComplete="one-time-code"
                    maxLength={11}
                    placeholder="123456"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.toLowerCase().replace(/[^0-9a-f-]/g, '').slice(0, 11))}
                    className="min-h-[44px] font-mono tracking-widest text-base"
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
                  >
                    {submittingBackend ? t('login.signingIn') : t('login.mfaVerifyBtn')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    fullWidth
                    className="min-h-[44px]"
                    onClick={() => {
                      setMfaChallenge(null);
                      setMfaCode('');
                      setError('');
                    }}
                  >
                    {t('login.mfaBackBtn')}
                  </Button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleBackendSignIn(e)} noValidate className="space-y-4">
                <Input
                  label={t('login.identifierLabel')}
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="min-h-[44px]"
                />
                <Input
                  label={t('login.passwordLabel')}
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
                  {submittingBackend ? t('login.signingIn') : t('login.signIn')}
                </Button>
                <p className="text-[11px] text-slate-500">
                  {t('login.backendNote')}
                </p>
                </form>
              )}
            </section>
          ) : (
            <>
              <section aria-labelledby="roles-title" className="space-y-3">
                <div>
                  <h2 id="roles-title" className="font-display text-2xl font-bold text-navy-900">
                    {t('login.demoTitle')}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {t('login.demoSubtitle')}
                  </p>
                </div>

                <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-300">
                  {featuredDemoUsers.map((user) => {
                    const meta = ROLE_META[user.role];
                    const Icon = meta.icon;
                    const post = getCheckPost(user.checkPostId);

                    return (
                      <button
                        key={user.id}
                        type="button"
                        onClick={() => signInAs(user.id)}
                        className="group flex min-h-[72px] w-full cursor-pointer items-center gap-3.5 bg-white px-4 py-3 text-left hover:bg-navy-50 focus-visible:-outline-offset-2"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-navy-900 text-white">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-navy-900">{roleLabel(user.role)}</span>
                          <span className="block text-xs leading-snug text-slate-600">{t(`login.roleDesc.${user.role}`)}</span>
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {user.name}
                            {post ? `, ${post.policeStation}` : ''}
                          </span>
                        </span>
                        <ArrowRight
                          className="h-5 w-5 shrink-0 text-slate-400 group-hover:text-navy-800"
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
              </section>

              <section aria-labelledby="account-title" className="space-y-3 border-t border-slate-200 pt-5">
                <h2 id="account-title" className="text-sm font-semibold text-navy-900">
                  {t('login.specificAccount')}
                </h2>
                <form onSubmit={handleFormSubmit} noValidate className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Select
                      label={t('login.roleFilter')}
                      value={roleFilter}
                      onChange={handleRoleFilterChange}
                      className="min-h-[44px]"
                      options={[
                        { value: 'all', label: t('login.allRoles', { count: users.length }) },
                        ...ROLE_ORDER.map((role) => ({
                          value: role,
                          label: `${roleLabel(role)} (${users.filter((u) => u.role === role).length})`,
                        })),
                      ]}
                    />
                    <Select
                      label={t('login.accountSelect')}
                      value={selectedUserId}
                      onChange={(e) => {
                        setSelectedUserId(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder={t('login.selectPlaceholder')}
                      className="min-h-[44px]"
                      error={error || undefined}
                      options={filteredUsers.map((u) => ({ value: u.id, label: u.name }))}
                    />
                  </div>
                  {selectedUser && (
                    <p className="text-xs text-slate-600">
                      {roleLabel(selectedUser.role)}
                      {selectedUser.checkPostId
                        ? ` — ${getCheckPost(selectedUser.checkPostId)?.name ?? selectedUser.checkPostId}`
                        : `, ${t('common.districtWide')}`}
                    </p>
                  )}
                  <Button type="submit" fullWidth size="lg" leftIcon={<LogIn className="h-4 w-4" />}>
                    {t('login.demoSignInBtn')}
                  </Button>
                </form>

                <Button
                  variant="ghost"
                  fullWidth
                  className="min-h-[44px] justify-between px-3 text-slate-700"
                  aria-expanded={showAllAccounts}
                  rightIcon={
                    showAllAccounts ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                  }
                  onClick={() => setShowAllAccounts((prev) => !prev)}
                >
                  <span>
                    {showAllAccounts ? t('login.hideAll') : t('login.browseAll', { count: users.length })}
                  </span>
                </Button>

                {showAllAccounts && (
                  <div className="mt-3 space-y-4">
                    {ROLE_ORDER.map((role) => {
                      const roleUsers = users.filter((u) => u.role === role);
                      return (
                        <div key={role} className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-600">
                              {roleLabel(role)}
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
                                        ? t('common.active')
                                        : t('common.inactive')}
                                    </Badge>
                                  ) : (
                                    <Badge variant={ROLE_META[role].badgeVariant}>
                                      {roleLabel(role, true)}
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
              </section>
            </>
          )}

          <footer className="space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-600">
            <p>
              {backendMode ? t('login.footerBackend') : t('login.footerDemo')}
            </p>
            {resetMessage && (
              <p className="font-medium text-emerald-800" role="status">
                {resetMessage}
              </p>
            )}
            {!backendMode && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={handleResetDemo}
              >
                {t('login.resetDemo')}
              </Button>
            )}
          </footer>
        </div>
      </main>
    </div>
  );
}
