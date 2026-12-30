import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { computeWorkload, type WorkloadFilter } from '../../lib/workload';
import { istDate } from '../../lib/ist';
import { addDaysToIsoDate } from '../../lib/deploymentEngine';

/** A clock that moves, so day boundaries and ageing congestion reports update without a reload. */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return [now, () => setNow(new Date())] as const;
}

export function useWorkloadData() {
  return {
    checkPosts: useAppStore((s) => s.checkPosts),
    inspections: useAppStore((s) => s.inspections),
    incidents: useAppStore((s) => s.incidents),
    officerAssignments: useAppStore((s) => s.officerAssignments),
    reinforcementRequests: useAppStore((s) => s.reinforcementRequests),
    weeklyRosters: useAppStore((s) => s.weeklyRosters),
    rosterAssignments: useAppStore((s) => s.rosterAssignments),
    shiftDefinitions: useAppStore((s) => s.shiftDefinitions),
    roleRequirements: useAppStore((s) => s.roleRequirements),
    coordMessages: useAppStore((s) => s.coordMessages),
  };
}

export function useWorkload() {
  const data = useWorkloadData();
  const [now] = useNow();
  const today = istDate(now);
  const [filter, setFilter] = useState<WorkloadFilter>(() => ({
    from: addDaysToIsoDate(istDate(new Date()), -6),
    to: istDate(new Date()),
    shiftId: 'all',
    station: 'all',
    taluk: 'all',
  }));
  const rows = useMemo(
    () => computeWorkload(data, filter, now),
    // The store replaces an array when it changes, so these identities are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.checkPosts, data.inspections, data.incidents, data.officerAssignments, data.reinforcementRequests, data.weeklyRosters, data.rosterAssignments, data.shiftDefinitions, data.roleRequirements, data.coordMessages, filter, now]
  );
  return { rows, filter, setFilter, data, today };
}
