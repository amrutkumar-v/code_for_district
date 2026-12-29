import { useMemo } from 'react';
import { Clock } from 'lucide-react';
import { getLocalTodayIso } from '../../lib/deploymentEngine';
import { resolveCurrentAndUpcomingShift } from '../../lib/rosterEngine';
import { useAppStore } from '../../store';
import { STAFF_ROLE_META } from '../../types';
import { Badge } from '../ui';

/**
 * Compact read-only personal deployment card shown to Field Officers on /inspect.
 * Never exposes district-wide staffing shortages, other personnel schedules, or coverage gaps.
 */
export function OfficerMyDeploymentCard() {
  const currentUser = useAppStore((s) => s.currentUser);
  const personnelRecords = useAppStore((s) => s.personnelRecords);
  const rosterAssignments = useAppStore((s) => s.rosterAssignments);
  const shiftDefinitions = useAppStore((s) => s.shiftDefinitions);
  const checkPosts = useAppStore((s) => s.checkPosts);

  const info = useMemo(() => {
    if (!currentUser || currentUser.role !== 'officer') return null;
    const person = personnelRecords.find((p) => p.userId === currentUser.id);
    if (!person) return null;
    const todayIso = getLocalTodayIso();
    const myShifts = rosterAssignments
      .filter(
        (a) =>
          a.personnelId === person.id &&
          a.status !== 'superseded' &&
          a.date >= todayIso
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    const clock = resolveCurrentAndUpcomingShift(new Date(), shiftDefinitions);
    return { person, nextShift: myShifts[0] ?? null, clock };
  }, [currentUser, personnelRecords, rosterAssignments, shiftDefinitions]);

  if (!info) return null;
  const postName = info.nextShift
    ? checkPosts.find((cp) => cp.id === info.nextShift!.checkPostId)?.name ?? info.nextShift.checkPostId
    : null;
  const shiftDef = info.nextShift
    ? shiftDefinitions.find((s) => s.id === info.nextShift!.shiftId)
    : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy-100 bg-navy-50/70 px-3.5 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Clock className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
        <span className="font-semibold text-navy-900">My Deployment:</span>
        <Badge variant="navy" dot={false}>
          {STAFF_ROLE_META[info.person.designation].shortLabel}
        </Badge>
        {info.nextShift && shiftDef ? (
          <span className="text-slate-700">
            {info.nextShift.date} • {shiftDef.name} ({shiftDef.startTime}, {shiftDef.durationHours}h) — {postName}
          </span>
        ) : (
          <span className="text-slate-600">No upcoming shift scheduled yet.</span>
        )}
      </div>
      {info.clock.current && (
        <span className="text-[11px] text-slate-600">
          Active shift now: {info.clock.current.shift.name}
        </span>
      )}
    </div>
  );
}
