/** Administrator account management (BACKEND mode). */
import { useCallback, useEffect, useState } from 'react';
import { ROLE_LABELS } from '../../config/routes';
import { apiClient } from '../../lib/apiClient';
import { refreshWorkspace } from '../../lib/backendStore';
import { useAppStore } from '../../store';
import type { UserRole } from '../../types';
import { Button, Card, Input, Select } from '../ui';

interface Account {
  id: string;
  name: string;
  role: UserRole;
  username: string;
  active: boolean;
  mfaEnrolled: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  sessions: number;
}

const NEEDS_POST: UserRole[] = ['officer', 'revenue_officer', 'excise_officer'];

export function AccountsPanel() {
  const me = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<UserRole>('officer');
  const [checkPostId, setCheckPostId] = useState('');
  const [station, setStation] = useState('');
  const [error, setError] = useState('');
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts((await apiClient.get<{ items: Account[] }>('/api/admin/accounts')).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accounts could not be loaded.');
    }
  }, []);
  useEffect(() => void load(), [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiClient.post<{ username: string; temporaryPassword: string }>('/api/admin/accounts', {
        name,
        username,
        role,
        checkPostId,
        stationScope: station ? [station] : [],
      });
      setSecret({ username: res.username, password: res.temporaryPassword });
      setName('');
      setUsername('');
      await Promise.all([load(), refreshWorkspace()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The account was not created.');
    }
  };

  const act = async (account: Account, action: string, question: string) => {
    if (!window.confirm(question)) return;
    setError('');
    try {
      const res = await apiClient.post<{ temporaryPassword?: string }>(`/api/admin/accounts/${account.id}/${action}`);
      if (res.temporaryPassword) setSecret({ username: account.username, password: res.temporaryPassword });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The change was not made.');
    }
  };

  const stations = [...new Set(checkPosts.map((p) => p.policeStation))].sort();

  return (
    <Card>
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-navy-900">Sign-in accounts</h2>
        <form onSubmit={(e) => void create(e)} className="grid gap-2 sm:grid-cols-5 sm:items-end">
          <Input label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
          <Select
            label="Account role"
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            options={Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }))}
          />
          {NEEDS_POST.includes(role) ? (
            <Select
              label="Assigned post"
              value={checkPostId}
              onChange={(e) => setCheckPostId(e.target.value)}
              options={[{ value: '', label: 'Choose' }, ...checkPosts.map((p) => ({ value: p.id, label: p.name }))]}
            />
          ) : role === 'station_roster_manager' ? (
            <Select
              label="Police station"
              value={station}
              onChange={(e) => setStation(e.target.value)}
              options={[{ value: '', label: 'Choose' }, ...stations.map((s) => ({ value: s, label: s }))]}
            />
          ) : (
            <span />
          )}
          <Button type="submit">Create account</Button>
        </form>

        {secret && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            Temporary password for <strong>{secret.username}</strong>:{' '}
            <code className="font-mono" data-testid="temporary-password">{secret.password}</code>. Hand it over in person; it is
            not shown again and must be changed at first sign-in.{' '}
            <button type="button" className="font-semibold underline" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs font-medium text-red-700">
            {error}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-slate-500">
                <th className="py-1 pr-2">Account</th>
                <th className="py-1 pr-2">Role</th>
                <th className="py-1 pr-2">State</th>
                <th className="py-1">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t border-slate-200" data-account={a.username}>
                  <td className="py-1.5 pr-2">
                    <span className="font-medium">{a.name}</span> <span className="font-mono text-slate-500">{a.username}</span>
                  </td>
                  <td className="py-1.5 pr-2">{ROLE_LABELS[a.role]}</td>
                  <td className="py-1.5 pr-2">
                    {[
                      a.active ? 'Active' : 'Deactivated',
                      a.locked && 'locked',
                      a.mustChangePassword && 'password change due',
                      a.mfaEnrolled && 'MFA on',
                      `${a.sessions} session(s)`,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </td>
                  <td className="py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {a.active ? (
                        a.id !== me?.id && (
                          <Button size="sm" variant="secondary" onClick={() => void act(a, 'deactivate', `Deactivate ${a.username}?`)}>
                            Deactivate
                          </Button>
                        )
                      ) : (
                        <Button size="sm" variant="secondary" onClick={() => void act(a, 'activate', `Activate ${a.username}?`)}>
                          Activate
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => void act(a, 'reset-password', `Reset the password for ${a.username}?`)}>
                        Reset password
                      </Button>
                      {a.mfaEnrolled && a.id !== me?.id && (
                        <Button size="sm" variant="secondary" onClick={() => void act(a, 'reset-mfa', `Remove the authenticator for ${a.username}?`)}>
                          Reset MFA
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => void act(a, 'revoke-sessions', `Sign ${a.username} out everywhere?`)}>
                        Sign out
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
