/** BACKEND sign-in steps after the password: choose a new password, or enrol an authenticator. */
import { useState } from 'react';
import { apiClient } from '../../lib/apiClient';
import type { User } from '../../types';
import { Button, Input } from '../ui';

export type AccountStep =
  | { passwordChangeRequired: true; challengeId: string }
  | { mfaEnrolRequired: true; challengeId: string; secret: string; otpauthUri: string }
  | { mfaRequired: true; challengeId: string; message?: string };

export const isAccountSetupStep = (value: unknown): value is AccountStep =>
  Boolean(value && typeof value === 'object' && ('passwordChangeRequired' in value || 'mfaEnrolRequired' in value));

export function AccountSteps({ initial, onSignedIn }: { initial: AccountStep; onSignedIn: (user: User) => void }) {
  const [step, setStep] = useState<AccountStep>(initial);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<{ codes: string[]; user: User } | null>(null);

  const changing = 'passwordChangeRequired' in step;
  const enrolling = 'mfaEnrolRequired' in step;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (changing && first !== second) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const path = changing ? '/api/auth/password/complete' : enrolling ? '/api/auth/mfa/enrol' : '/api/auth/mfa/verify';
      const body = changing
        ? { challengeId: step.challengeId, newPassword: first }
        : { challengeId: step.challengeId, code: first.trim() };
      const res = await apiClient.post<Record<string, unknown>>(path, body);
      setFirst('');
      setSecond('');
      if ('recoveryCodes' in res) {
        const { recoveryCodes, ...user } = res;
        setRecovery({ codes: recoveryCodes as string[], user: user as unknown as User });
      } else if ('role' in res) {
        onSignedIn(res as unknown as User);
      } else {
        setStep(res as unknown as AccountStep);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Sign in again.');
    } finally {
      setBusy(false);
    }
  };

  if (recovery) {
    return (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-navy-900">Save your recovery codes</h3>
        <p className="text-xs text-slate-600">Each code signs you in once if you lose the authenticator. They are not shown again.</p>
        <ul className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-sm">
          {recovery.codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button fullWidth className="min-h-[44px]" onClick={() => onSignedIn(recovery.user)}>
          I have saved them
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
      {changing && <p className="text-sm text-slate-600">Choose your own password (at least 12 characters).</p>}
      {enrolling && (
        <div className="space-y-2 text-sm text-slate-600">
          <p>Add this key to an authenticator app, then enter the 6-digit code it shows.</p>
          <code className="block break-all rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs" data-testid="mfa-secret">
            {step.secret}
          </code>
          <a className="text-xs font-semibold underline" href={step.otpauthUri}>
            Open in authenticator app
          </a>
        </div>
      )}
      <Input
        label={changing ? 'New password' : 'Verification code'}
        type={changing ? 'password' : 'text'}
        autoComplete={changing ? 'new-password' : 'one-time-code'}
        value={first}
        onChange={(e) => setFirst(e.target.value)}
      />
      {changing && (
        <Input
          label="Repeat new password"
          type="password"
          autoComplete="new-password"
          value={second}
          onChange={(e) => setSecond(e.target.value)}
        />
      )}
      {error && (
        <p role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      )}
      <Button type="submit" fullWidth className="min-h-[44px]" disabled={busy || !first}>
        Continue
      </Button>
    </form>
  );
}
