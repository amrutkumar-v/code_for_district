import { useState } from 'react';
import { apiClient } from '../../lib/apiClient';
import { Button, Input, Modal } from '../ui';

export function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const close = () => {
    setOpen(false);
    setCurrent('');
    setNext('');
    setRepeat('');
    setMessage(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== repeat) return setMessage({ ok: false, text: 'The two new passwords do not match.' });
    try {
      await apiClient.post('/api/auth/password', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setRepeat('');
      setMessage({ ok: true, text: 'Password changed. Your other sessions were signed out.' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'The password was not changed.' });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-10 w-full cursor-pointer items-center justify-center rounded-md border border-white/20 text-xs font-semibold text-white hover:border-white/40 hover:bg-white/10"
      >
        Change password
      </button>
      <Modal open={open} onClose={close} title="Change password">
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <Input label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <Input label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          <Input label="Repeat new password" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          {message && (
            <p role="status" className={`text-xs font-medium ${message.ok ? 'text-green-800' : 'text-red-700'}`}>
              {message.text}
            </p>
          )}
          <Button type="submit" disabled={!current || next.length < 12}>
            Save new password
          </Button>
        </form>
      </Modal>
    </>
  );
}
