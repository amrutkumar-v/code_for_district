import { useState } from 'react';
import { refreshWorkspace } from '../../lib/backendStore';
import { flushQueue, resolveItem, useSyncStore } from '../../lib/offline';
import { Button, Modal } from '../ui';

const STATE_TEXT: Record<string, string> = {
  pending: 'Waiting to send',
  syncing: 'Sending',
  paused_auth: 'Waiting for sign-in',
  conflict: 'Record changed by someone else',
  failed: 'Not accepted by the server',
};
const TITLES: Record<string, string> = {
  inspection: 'Inspection',
  inspection_amendment: 'Inspection amendment',
  incident_update: 'Incident update',
  coord_message: 'Coordination message',
};

export function SyncStatus() {
  const { enabled, items } = useSyncStore();
  const [open, setOpen] = useState(false);
  if (!enabled) return null;
  const attention = items.filter((i) => i.status === 'conflict' || i.status === 'failed').length;
  const label = attention ? `${attention} need attention` : items.length ? `${items.length} waiting to send` : 'All changes sent';

  return (
    <>
      <button
        type="button"
        data-testid="sync-status"
        onClick={() => setOpen(true)}
        className={`fixed bottom-20 right-3 z-30 min-h-10 cursor-pointer rounded-full border px-3 text-xs font-semibold shadow md:bottom-3 ${
          attention
            ? 'border-red-300 bg-red-50 text-red-800'
            : items.length
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : 'border-slate-200 bg-white text-slate-600'
        }`}
      >
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Changes saved on this device">
        <div className="space-y-3">
          {!items.length && <p className="text-sm text-slate-600">Nothing is waiting.</p>}
          {items.map((item) => (
            <div key={item.mutationId} className="rounded-lg border border-slate-200 p-3 text-sm">
              <p className="font-semibold text-navy-900">{TITLES[item.entityType] ?? item.entityType}</p>
              <p className="text-xs text-slate-600">
                {STATE_TEXT[item.status]} since {new Date(item.createdAt).toLocaleTimeString()}
                {item.lastError ? `. ${item.lastError}` : ''}
              </p>
              <div className="mt-2 flex gap-2">
                {item.status === 'conflict' && (
                  <Button size="sm" onClick={() => void resolveItem(item, 'resend', refreshWorkspace)}>
                    Apply my change anyway
                  </Button>
                )}
                {(item.status === 'conflict' || item.status === 'failed') && (
                  <Button size="sm" variant="secondary" onClick={() => window.confirm('Discard this unsent change?') && void resolveItem(item, 'discard', refreshWorkspace)}>
                    Discard
                  </Button>
                )}
              </div>
            </div>
          ))}
          {items.some((i) => i.status === 'pending') && (
            <Button onClick={() => void flushQueue(refreshWorkspace, true)}>Send now</Button>
          )}
        </div>
      </Modal>
    </>
  );
}
