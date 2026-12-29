import { useNavigate } from 'react-router-dom';
import { ArrowRight, Info, RotateCcw } from 'lucide-react';
import { ROLE_HOME, ROLE_LABELS } from '../config/routes';
import { useAppStore } from '../store';
import type { User, UserRole } from '../types';
import { Badge, Button, Card } from '../components/ui';

const ROLE_ORDER: UserRole[] = ['supervisor', 'admin', 'officer'];

const ROLE_BADGE_VARIANT: Record<UserRole, 'navy' | 'amber' | 'active'> = {
  supervisor: 'navy',
  admin: 'amber',
  officer: 'active',
};

export function LoginPage() {
  const navigate = useNavigate();
  const users = useAppStore((s) => s.users);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const login = useAppStore((s) => s.login);
  const resetDemoData = useAppStore((s) => s.resetDemoData);

  const handleSelectUser = (user: User) => {
    const loggedIn = login(user.id);
    if (loggedIn) {
      navigate(ROLE_HOME[loggedIn.role], { replace: true });
    }
  };

  const getCheckPostName = (checkPostId?: string) => {
    if (!checkPostId) return null;
    return checkPosts.find((cp) => cp.id === checkPostId)?.name ?? null;
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* Header — plain typographic monogram, no government logos or emblems */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-white font-bold text-lg tracking-tight shadow-sm">
              EC
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-navy-900 tracking-tight">
                Election Check Post Management System
              </h1>
              <p className="text-sm text-slate-600">
                Shivamogga District Police — Hackathon Prototype
              </p>
            </div>
          </div>
          <Badge variant="amber" dot={false}>
            Temporary Picker • Fictional Data
          </Badge>
        </div>

        {/* Notice */}
        <div className="flex items-start gap-3 rounded-xl border border-navy-100 bg-navy-50 px-4 py-3 text-sm text-navy-900">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-navy-700" aria-hidden="true" />
          <p>
            <strong>Temporary sample-user picker</strong> (to be replaced with
            production authentication). Your selected user is stored in{' '}
            <code className="font-mono text-xs bg-white/80 px-1.5 py-0.5 rounded border border-navy-100">
              sessionStorage
            </code>{' '}
            so you can open two browser tabs with different roles while records
            sync live via{' '}
            <code className="font-mono text-xs bg-white/80 px-1.5 py-0.5 rounded border border-navy-100">
              localStorage
            </code>
            . Document checks are labeled <strong>Simulated</strong>.
          </p>
        </div>

        {/* Grouped user picker */}
        <div className="space-y-4">
          {ROLE_ORDER.map((role) => {
            const roleUsers = users.filter((u) => u.role === role);
            return (
              <Card
                key={role}
                title={ROLE_LABELS[role]}
                subtitle={`Default route: ${ROLE_HOME[role]}`}
                action={
                  <Badge variant={ROLE_BADGE_VARIANT[role]}>
                    {roleUsers.length} {roleUsers.length === 1 ? 'account' : 'accounts'}
                  </Badge>
                }
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {roleUsers.map((user) => {
                    const postName = getCheckPostName(user.checkPostId);
                    return (
                      <button
                        key={user.id}
                        type="button"
                        onClick={() => handleSelectUser(user)}
                        className="group flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5 text-left transition-all hover:border-navy-600 hover:bg-navy-50/50 focus-visible:outline-2 focus-visible:outline-navy-700 cursor-pointer"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-navy-900">
                              {user.name}
                            </p>
                            <ArrowRight
                              className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-navy-700"
                              aria-hidden="true"
                            />
                          </div>
                          <p className="text-xs text-slate-600 font-mono">{user.id}</p>
                          {postName && (
                            <p className="text-xs text-slate-600 line-clamp-1">
                              {postName}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-500">
          <p>All names, vehicles, phone numbers, and incidents are fictional.</p>
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={resetDemoData}
          >
            Reset sample data
          </Button>
        </div>
      </div>
    </div>
  );
}
