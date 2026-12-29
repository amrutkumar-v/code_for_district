import React from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Loader2, Lock } from 'lucide-react';
import { ROLE_HOME } from '../../config/routes';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import type { UserRole } from '../../types';
import { Button, Card } from '../ui';

export interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children: React.ReactNode;
}

export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const sessionStatus = useAppStore((s) => s.sessionStatus);
  const location = useLocation();
  const navigate = useNavigate();
  const { t, roleLabel } = useI18n();

  if (sessionStatus === 'loading') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="min-h-[40vh] flex flex-col items-center justify-center gap-3 text-navy-900"
      >
        <Loader2 className="h-6 w-6 animate-spin text-navy-700" aria-hidden="true" />
        <p className="text-sm font-medium text-slate-600">{t('auth.verifyingSession')}</p>
      </div>
    );
  }

  if (sessionStatus === 'expired') {
    return (
      <Navigate
        to="/login?expired=1"
        state={{ from: location.pathname }}
        replace
      />
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!allowedRoles.includes(currentUser.role)) {
    const home = ROLE_HOME[currentUser.role];
    return (
      <div className="max-w-lg mx-auto py-8 sm:py-12 px-1">
        <Card>
          <div className="flex flex-col items-center text-center gap-3 py-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 border border-red-200 text-red-700">
              <Lock className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-bold text-navy-900">{t('auth.accessRestricted')}</h1>
            <p className="text-sm text-slate-600">
              {t('auth.accessRestrictedBody', { role: roleLabel(currentUser.role) })}{' '}
              <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded break-all">
                {location.pathname}
              </code>
            </p>
            <Button
              onClick={() => navigate(home, { replace: true })}
              className="mt-2 min-h-[44px]"
            >
              {t('auth.returnWorkspace')}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
