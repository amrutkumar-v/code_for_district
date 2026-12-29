import { runRemoteCommand } from '../../lib/backendStore';
import { releasePin, useConflictStore } from '../../lib/conflicts';
import { versionTarget } from '../../lib/versionTargets';
import { Button, Modal } from '../ui';

const show = (value: unknown) =>
  value === undefined || value === null || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** A save was refused because someone else changed the record: the person decides what happens. */
export function ConflictDialog() {
  const conflict = useConflictStore((s) => s.conflict);
  const clear = useConflictStore((s) => s.clear);
  if (!conflict) return null;

  // The attempted change is the last plain object among the arguments.
  const mine = [...conflict.args].reverse().find((a) => a && typeof a === 'object' && !Array.isArray(a)) as
    | Record<string, unknown>
    | undefined;
  const rows = Object.entries(mine ?? {}).filter(([key, value]) => !/Id$|^id$/.test(key) && value !== undefined);
  const target = versionTarget(conflict.command, conflict.args);
  const close = () => {
    if (target) releasePin(target);
    clear();
  };

  return (
    <Modal
      open
      onClose={close}
      title="Someone else changed this record"
      description="Your change was not saved. Compare it with the current record, then choose."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep the current record
          </Button>
          <Button
            onClick={() => {
              close();
              // A second conflict reopens this dialog; other errors show in the banner.
              void runRemoteCommand(conflict.command, conflict.args, conflict.currentVersion).catch(() => undefined);
            }}
          >
            Apply my change anyway
          </Button>
        </>
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-slate-700">The record now has newer values. Applying repeats your action on top of them.</p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-slate-500">
              <th className="py-1 pr-3 font-semibold">Field</th>
              <th className="py-1 pr-3 font-semibold">Current</th>
              <th className="py-1 font-semibold">Your change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key} className="border-t border-slate-200 align-top">
                <td className="py-1.5 pr-3 font-medium">{key}</td>
                <td className="break-all py-1.5 pr-3">{show(conflict.current?.[key])}</td>
                <td className="break-all py-1.5">{show(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
