import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Layers,
  Plus,
  Send,
  Settings2,
  Users,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getLocalTodayIso } from '../../lib/deploymentEngine';
import {
  findReplacementCandidates,
  getRequiredRoleCounts,
  getRosterDates,
  getShiftWindow,
  resolveCurrentAndUpcomingShift,
  validateRosterForPublication,
} from '../../lib/rosterEngine';
import { useAppStore } from '../../store';
import {
  ALL_DEPARTMENTS,
  ALL_STAFF_ROLES,
  STAFF_ROLE_META,
  type PersonnelAvailability,
  type PersonnelRecord,
  type RosterShiftAssignment,
  type RosterStatus,
  type ShiftDefinition,
  type StaffDepartment,
  type StaffRoleCode,
} from '../../types';
import { Badge, Button, Card, Input, Modal, Select, type BadgeVariant } from '../ui';
import { useEditVersion } from '../../lib/conflicts';

const ROSTER_BADGE: Record<RosterStatus, BadgeVariant> = {
  draft: 'amber',
  published: 'navy',
  active: 'cleared',
  completed: 'neutral',
  archived: 'neutral',
};

const DEPT_LABEL: Record<StaffDepartment, string> = {
  police: 'Police',
  home_guard: 'Home Guard',
  revenue: 'Revenue',
  excise: 'Excise',
};

/**
 * Phase 18 — Multi-Department Shift, Weekly Rotation & Personnel Management.
 * Reuses CheckPostsPage (?tab=rosters) instead of creating a competing dashboard.
 */
export function RosterManagementPanel() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const personnelRecords = useAppStore((s) => s.personnelRecords);
  const shiftDefinitions = useAppStore((s) => s.shiftDefinitions);
  const roleRequirements = useAppStore((s) => s.roleRequirements);
  const weeklyRosters = useAppStore((s) => s.weeklyRosters);
  const rosterAssignments = useAppStore((s) => s.rosterAssignments);

  const upsertPersonnelRecord = useAppStore((s) => s.upsertPersonnelRecord);
  const updateShiftDefinitions = useAppStore((s) => s.updateShiftDefinitions);
  const updateRoleRequirements = useAppStore((s) => s.updateRoleRequirements);
  const createWeeklyRoster = useAppStore((s) => s.createWeeklyRoster);
  const assignRosterShift = useAppStore((s) => s.assignRosterShift);
  const removeRosterShiftAssignment = useAppStore((s) => s.removeRosterShiftAssignment);
  const publishWeeklyRoster = useAppStore((s) => s.publishWeeklyRoster);
  const prepareNextRotationRoster = useAppStore((s) => s.prepareNextRotationRoster);
  const archiveWeeklyRoster = useAppStore((s) => s.archiveWeeklyRoster);

  const isAdmin = currentUser?.role === 'admin';
  const isManager = currentUser?.role === 'station_roster_manager';
  const stationScope = isManager ? currentUser?.stationScope ?? [] : null;
  const canManageAny = isAdmin || isManager;

  const todayIso = getLocalTodayIso();
  const shiftClock = useMemo(
    () => resolveCurrentAndUpcomingShift(new Date(), shiftDefinitions),
    [shiftDefinitions]
  );

  // Scoped checkposts & rosters (station_roster_manager strictly restricted to stationScope)
  const visibleCheckPosts = useMemo(() => {
    if (!stationScope) return checkPosts;
    return checkPosts.filter((cp) => stationScope.includes(cp.policeStation));
  }, [checkPosts, stationScope]);

  const stations = useMemo(
    () => Array.from(new Set(visibleCheckPosts.map((cp) => cp.policeStation))).sort(),
    [visibleCheckPosts]
  );

  const [stationFilter, setStationFilter] = useState<string>('all');
  const [postFilter, setPostFilter] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<'all' | StaffDepartment>('all');
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day');
  const [selectedDay, setSelectedDay] = useState<string>(todayIso);

  const filteredRosters = useMemo(() => {
    return weeklyRosters
      .filter((r) => {
        if (stationScope && !stationScope.includes(r.policeStation)) return false;
        if (stationFilter !== 'all' && r.policeStation !== stationFilter) return false;
        if (postFilter !== 'all' && r.checkPostId !== postFilter) return false;
        return true;
      })
      .sort((a, b) => b.weekStartDate.localeCompare(a.weekStartDate));
  }, [weeklyRosters, stationScope, stationFilter, postFilter]);

  const [selectedRosterId, setSelectedRosterId] = useState<string>(() => {
    const active = weeklyRosters.find((r) => r.status === 'active');
    return active?.id ?? weeklyRosters[0]?.id ?? '';
  });

  const activeRoster =
    filteredRosters.find((r) => r.id === selectedRosterId) ?? filteredRosters[0] ?? null;

  const rosterDates = useMemo(
    () => (activeRoster ? getRosterDates(activeRoster.weekStartDate, 7) : []),
    [activeRoster]
  );
  const effectiveDay =
    activeRoster && rosterDates.includes(selectedDay)
      ? selectedDay
      : rosterDates[0] ?? todayIso;

  const activePost = activeRoster
    ? checkPosts.find((cp) => cp.id === activeRoster.checkPostId)
    : undefined;
  const reqCounts = useMemo(
    () => getRequiredRoleCounts(activePost, roleRequirements),
    [activePost, roleRequirements]
  );

  const validation = useMemo(() => {
    if (!activeRoster) return null;
    return validateRosterForPublication({
      roster: activeRoster,
      allAssignments: rosterAssignments,
      personnel: personnelRecords,
      checkPosts,
      shifts: shiftDefinitions,
      districtDefaults: roleRequirements,
      authorizedStations: stationScope,
    });
  }, [activeRoster, rosterAssignments, personnelRecords, checkPosts, shiftDefinitions, roleRequirements, stationScope]);

  const personMap = useMemo(
    () => new Map(personnelRecords.map((p) => [p.id, p])),
    [personnelRecords]
  );
  const postNameMap = useMemo(
    () => new Map(checkPosts.map((cp) => [cp.id, cp.name])),
    [checkPosts]
  );

  const canEditSelectedRoster =
    Boolean(activeRoster) &&
    canManageAny &&
    activeRoster?.status !== 'completed' &&
    activeRoster?.status !== 'archived' &&
    (!stationScope || stationScope.includes(activeRoster?.policeStation ?? ''));

  // Feedback & modal states
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const showMsg = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    window.setTimeout(() => setFeedback(null), 5000);
  };

  // New draft roster modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newPostId, setNewPostId] = useState(visibleCheckPosts[0]?.id ?? '');
  const [newWeekStart, setNewWeekStart] = useState(todayIso);
  const [newNotes, setNewNotes] = useState('');

  // Assign / Replace shift slot modal
  const [slotModal, setSlotModal] = useState<{
    date: string;
    shiftId: string;
    roleCode: StaffRoleCode;
    replaceAssignmentId?: string;
  } | null>(null);
  const [assignPersonId, setAssignPersonId] = useState('');
  const [modReason, setModReason] = useState('');
  const [slotError, setSlotError] = useState('');

  // Publish modal
  const [publishOpen, setPublishOpen] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');
  const [publishError, setPublishError] = useState('');

  // Remove / supersede modal
  const [removeTarget, setRemoveTarget] = useState<RosterShiftAssignment | null>(null);
  const [removeReason, setRemoveReason] = useState('');

  // Admin: Personnel Directory & Add/Edit modal
  const [personnelOpen, setPersonnelOpen] = useState(false);
  const [pDraft, setPDraft] = useState<Omit<PersonnelRecord, 'id'> & { id?: string }>({
    name: '',
    department: 'police',
    designation: 'constable',
    policeStation: stations[0] ?? 'Shivamogga Rural PS',
    badgeRef: '',
    active: true,
    availability: 'available',
  });
  useEditVersion(personnelOpen && pDraft.id ? `personnel_records/${pDraft.id}` : null);
  useEditVersion(removeTarget && `roster_assignments/${removeTarget.id}`);
  useEditVersion(publishOpen && selectedRosterId ? `weekly_rosters/${selectedRosterId}` : null);

  // Admin: Shifts & 6-Role Requirements modal
  const [configOpen, setConfigOpen] = useState(false);
  const [shiftDraft, setShiftDraft] = useState<ShiftDefinition[]>(shiftDefinitions);
  const [roleDraft, setRoleDraft] = useState<Record<StaffRoleCode, number>>(roleRequirements.counts);
  useEditVersion(configOpen ? 'settings/roleRequirements' : null);
  useEditVersion(configOpen ? 'shift_definitions/*' : null);
  const [configError, setConfigError] = useState('');

  const visibleRoles = useMemo(
    () =>
      ALL_STAFF_ROLES.filter(
        (r) => deptFilter === 'all' || STAFF_ROLE_META[r].department === deptFilter
      ),
    [deptFilter]
  );

  const handleCreateRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await createWeeklyRoster({
        checkPostId: newPostId || visibleCheckPosts[0]?.id || '',
        weekStartDate: newWeekStart,
        notes: newNotes,
      });
      setSelectedRosterId(created.id);
      setSelectedDay(created.weekStartDate);
      setCreateOpen(false);
      setNewNotes('');
      showMsg(true, `Created draft weekly roster ${created.id} (${created.weekStartDate}..${created.weekEndDate}).`);
    } catch (err) {
      showMsg(false, err instanceof Error ? err.message : 'Unable to create roster.');
    }
  };

  const eligibleReplacements = useMemo(() => {
    if (!slotModal || !activeRoster) return [];
    const currentAssigneeId = slotModal.replaceAssignmentId
      ? rosterAssignments.find((a) => a.id === slotModal.replaceAssignmentId)?.personnelId
      : undefined;
    return findReplacementCandidates({
      targetSlot: {
        checkPostId: activeRoster.checkPostId,
        policeStation: activeRoster.policeStation,
        date: slotModal.date,
        shiftId: slotModal.shiftId,
        roleCode: slotModal.roleCode,
      },
      personnel: personnelRecords,
      checkPosts,
      shifts: shiftDefinitions,
      existingAssignments: rosterAssignments,
      excludePersonnelIds: currentAssigneeId ? [currentAssigneeId] : [],
      authorizedStations: stationScope,
    });
  }, [slotModal, activeRoster, rosterAssignments, personnelRecords, checkPosts, shiftDefinitions, stationScope]);

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoster || !slotModal) return;
    setSlotError('');
    try {
      await assignRosterShift({
        rosterId: activeRoster.id,
        date: slotModal.date,
        shiftId: slotModal.shiftId,
        roleCode: slotModal.roleCode,
        personnelId: assignPersonId,
        replaceAssignmentId: slotModal.replaceAssignmentId,
        modificationReason: modReason,
      });
      setSlotModal(null);
      setModReason('');
      showMsg(true, 'Shift assignment saved and recorded in audit trail.');
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Assignment conflict detected.');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoster) return;
    setPublishError('');
    try {
      const updated = await publishWeeklyRoster({
        rosterId: activeRoster.id,
        exceptionReason,
      });
      setPublishOpen(false);
      setExceptionReason('');
      showMsg(true, `Roster ${updated.id} published as ${updated.status}.`);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Unable to publish roster.');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigError('');
    try {
      await updateShiftDefinitions(shiftDraft);
      await updateRoleRequirements(roleDraft);
      setConfigOpen(false);
      showMsg(true, 'Updated 24-hour shift schedule and required 6-position staffing rules.');
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Invalid shift configuration.');
    }
  };

  const handleSavePersonnel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await upsertPersonnelRecord(pDraft);
      setPDraft({
        name: '',
        department: 'police',
        designation: 'constable',
        policeStation: stations[0] ?? 'Shivamogga Rural PS',
        badgeRef: '',
        active: true,
        availability: 'available',
      });
      showMsg(true, 'Personnel record saved.');
    } catch (err) {
      showMsg(false, err instanceof Error ? err.message : 'Unable to save personnel record.');
    }
  };

  const slotRowsFor = (date: string, shiftId: string, roleCode: StaffRoleCode) =>
    activeRoster
      ? rosterAssignments.filter(
          (a) =>
            a.rosterId === activeRoster.id &&
            a.status !== 'superseded' &&
            a.date === date &&
            a.shiftId === shiftId &&
            a.roleCode === roleCode
        )
      : [];

  return (
    <div className="space-y-4">
      {/* Live 24-hour shift clock banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-navy-100 bg-navy-50/70 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-semibold text-navy-900">
            <Clock className="h-4 w-4 text-navy-700" aria-hidden="true" />
            {t('roster.currentShift')}:{' '}
            {shiftClock.current
              ? `${shiftClock.current.shift.name} (${shiftClock.current.window.startLabel}–${shiftClock.current.window.endLabel})`
              : '—'}
          </span>
          <span className="text-slate-700">
            {t('roster.upcomingShift')}:{' '}
            {shiftClock.upcoming
              ? `${shiftClock.upcoming.shift.name} (${shiftClock.upcoming.date} ${shiftClock.upcoming.window.startLabel})`
              : '—'}
          </span>
        </div>
        {isManager && stationScope && (
          <Badge variant="navy" dot={false}>
            Station scope: {stationScope.join(', ')}
          </Badge>
        )}
      </div>

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            feedback.ok
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Toolbar & Filters */}
      <Card
        title={t('roster.title')}
        subtitle={t('roster.subtitle')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Users className="h-3.5 w-3.5" />}
                  onClick={() => setPersonnelOpen(true)}
                >
                  {t('roster.personnelBtn')} ({personnelRecords.length})
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Settings2 className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setShiftDraft(shiftDefinitions.map((s) => ({ ...s })));
                    setRoleDraft({ ...roleRequirements.counts });
                    setConfigError('');
                    setConfigOpen(true);
                  }}
                >
                  {t('roster.configBtn')}
                </Button>
              </>
            )}
            {canManageAny && visibleCheckPosts.length > 0 && (
              <Button
                type="button"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  setNewPostId(visibleCheckPosts[0].id);
                  setCreateOpen(true);
                }}
              >
                {t('roster.newDraftBtn')}
              </Button>
            )}
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Select
            label="Police Station"
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All authorized stations' },
              ...stations.map((s) => ({ value: s, label: s })),
            ]}
          />
          <Select
            label="Check Post"
            value={postFilter}
            onChange={(e) => setPostFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All check posts' },
              ...visibleCheckPosts
                .filter((cp) => stationFilter === 'all' || cp.policeStation === stationFilter)
                .map((cp) => ({ value: cp.id, label: cp.name.split(',')[0].trim() })),
            ]}
          />
          <Select
            label="Rotation Week / Roster"
            value={activeRoster?.id ?? ''}
            onChange={(e) => setSelectedRosterId(e.target.value)}
            options={
              filteredRosters.length > 0
                ? filteredRosters.map((r) => ({
                    value: r.id,
                    label: `${r.weekStartDate} (${r.status.toUpperCase()}) — ${postNameMap.get(r.checkPostId)?.split(',')[0] ?? r.checkPostId}`,
                  }))
                : [{ value: '', label: 'No rosters found' }]
            }
          />
          <Select
            label="Department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value as 'all' | StaffDepartment)}
            options={[
              { value: 'all', label: 'All 4 departments' },
              ...ALL_DEPARTMENTS.map((d) => ({ value: d, label: DEPT_LABEL[d] })),
            ]}
          />
          <div className="flex items-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'day' ? 'primary' : 'secondary'}
              leftIcon={<Layers className="h-3.5 w-3.5" />}
              onClick={() => setViewMode('day')}
              className="flex-1 min-h-[42px]"
            >
              Day View
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'week' ? 'primary' : 'secondary'}
              leftIcon={<CalendarDays className="h-3.5 w-3.5" />}
              onClick={() => setViewMode('week')}
              className="flex-1 min-h-[42px]"
            >
              Week Grid
            </Button>
          </div>
        </div>
      </Card>

      {!activeRoster ? (
        <Card>
          <p className="py-8 text-center text-sm text-slate-500">
            No weekly rosters match the selected station/checkpost filter.
          </p>
        </Card>
      ) : (
        <Card
          title={`${postNameMap.get(activeRoster.checkPostId) ?? activeRoster.checkPostId} (${activeRoster.weekStartDate} → ${activeRoster.weekEndDate})`}
          subtitle={`${activeRoster.policeStation} • ${validation?.filledSlotCount ?? 0} / ${validation?.requiredSlotCount ?? 0} shift positions filled (${validation?.unfilledSlotCount ?? 0} unfilled)`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={ROSTER_BADGE[activeRoster.status]}>
                {t(`roster.status.${activeRoster.status}`)}
              </Badge>
              {canEditSelectedRoster && activeRoster.status === 'draft' && (
                <Button
                  type="button"
                  size="sm"
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setPublishError('');
                    setExceptionReason('');
                    setPublishOpen(true);
                  }}
                >
                  {t('roster.publishBtn')}
                </Button>
              )}
              {canManageAny && (activeRoster.status === 'active' || activeRoster.status === 'published' || activeRoster.status === 'completed') && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    try {
                      const next = await prepareNextRotationRoster(activeRoster.id);
                      setSelectedRosterId(next.id);
                      setSelectedDay(next.weekStartDate);
                      showMsg(true, `Prepared next rotation draft ${next.id} (${next.weekStartDate}..${next.weekEndDate}). Prior roster preserved.`);
                    } catch (err) {
                      showMsg(false, err instanceof Error ? err.message : 'Unable to prepare next rotation.');
                    }
                  }}
                >
                  {t('roster.prepareNextBtn')}
                </Button>
              )}
              {isAdmin && activeRoster.status !== 'archived' && activeRoster.status === 'completed' && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await archiveWeeklyRoster(activeRoster.id, 'Historical week archived.');
                    showMsg(true, `Archived roster ${activeRoster.id}; historical records retained.`);
                  }}
                >
                  Archive
                </Button>
              )}
            </div>
          }
        >
          <div className="space-y-4">
            {/* Validation summary */}
            {validation && (validation.conflicts.length > 0 || validation.warnings.length > 0) && (
              <div
                className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                  validation.conflicts.length > 0
                    ? 'border-red-300 bg-red-50 text-red-950'
                    : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}
              >
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {validation.conflicts.length > 0
                    ? `${validation.conflicts.length} assignment conflict(s) must be corrected before publishing`
                    : `${validation.warnings.length} staffing / department warning(s) (${validation.unfilledSlotCount} unfilled slot(s))`}
                </p>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px] max-h-28 overflow-y-auto">
                  {[...validation.conflicts, ...validation.warnings].slice(0, 6).map((w, idx) => (
                    <li key={idx}>{w.message}</li>
                  ))}
                  {validation.conflicts.length + validation.warnings.length > 6 && (
                    <li>
                      + {validation.conflicts.length + validation.warnings.length - 6} more observation(s) across the 7-day cycle.
                    </li>
                  )}
                </ul>
              </div>
            )}

            {activeRoster.exceptionReason && (
              <p className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                <strong>Approved publication exception:</strong> {activeRoster.exceptionReason}
              </p>
            )}

            {/* Day-wise selector pills */}
            {viewMode === 'day' && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {rosterDates.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDay(d)}
                      className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                        effectiveDay === d
                          ? 'border-navy-900 bg-navy-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {d}
                      {d === todayIso ? ' (Today)' : ''}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  {shiftDefinitions.map((shift) => {
                    const win = getShiftWindow(effectiveDay, shift);
                    const isCurrentShift =
                      shiftClock.current?.date === effectiveDay &&
                      shiftClock.current.shift.id === shift.id;
                    return (
                      <div
                        key={shift.id}
                        className={`rounded-lg border p-3 space-y-2.5 ${
                          isCurrentShift
                            ? 'border-emerald-400 bg-emerald-50/30'
                            : 'border-slate-200 bg-slate-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
                          <div>
                            <p className="text-xs font-bold text-navy-900">{shift.name}</p>
                            <p className="font-mono text-[10.5px] text-slate-600">
                              {win.startLabel} → {win.endLabel} ({shift.durationHours}h)
                            </p>
                          </div>
                          {isCurrentShift && <Badge variant="cleared">Current</Badge>}
                        </div>

                        <ul className="space-y-2">
                          {visibleRoles.map((role) => {
                            const req = reqCounts[role] ?? 0;
                            const assigned = slotRowsFor(effectiveDay, shift.id, role);
                            const unfilled = Math.max(0, req - assigned.length);
                            return (
                              <li
                                key={role}
                                className="rounded border border-slate-200 bg-white px-2.5 py-2 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-navy-900">
                                    {STAFF_ROLE_META[role].shortLabel}{' '}
                                    <span className="font-normal text-[10.5px] text-slate-500">
                                      ({DEPT_LABEL[STAFF_ROLE_META[role].department]})
                                    </span>
                                  </span>
                                  <Badge variant={unfilled > 0 ? 'amber' : 'cleared'} dot={false}>
                                    {assigned.length}/{req}
                                  </Badge>
                                </div>
                                {assigned.map((a) => {
                                  const person = personMap.get(a.personnelId);
                                  return (
                                    <div key={a.id} className="flex items-center justify-between gap-1 text-[11px]">
                                      <span className="truncate text-slate-800">
                                        {person?.name ?? a.personnelId}
                                      </span>
                                      {canEditSelectedRoster && (
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            className="cursor-pointer text-[10px] font-semibold text-navy-700 hover:underline"
                                            onClick={() => {
                                              setAssignPersonId(a.personnelId);
                                              setModReason('');
                                              setSlotError('');
                                              setSlotModal({
                                                date: effectiveDay,
                                                shiftId: shift.id,
                                                roleCode: role,
                                                replaceAssignmentId: a.id,
                                              });
                                            }}
                                          >
                                            Replace
                                          </button>
                                          <button
                                            type="button"
                                            className="cursor-pointer text-[10px] font-semibold text-red-700 hover:underline"
                                            onClick={() => {
                                              setRemoveTarget(a);
                                              setRemoveReason('');
                                            }}
                                          >
                                            Clear
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                                {unfilled > 0 && (
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-amber-800">
                                    <span>{unfilled} unfilled</span>
                                    {canEditSelectedRoster && (
                                      <button
                                        type="button"
                                        className="cursor-pointer font-semibold text-navy-800 hover:underline"
                                        onClick={() => {
                                          const firstAvail = personnelRecords.find(
                                            (p) =>
                                              p.active &&
                                              p.availability === 'available' &&
                                              p.designation === role &&
                                              p.policeStation === activeRoster.policeStation
                                          );
                                          setAssignPersonId(firstAvail?.id ?? '');
                                          setModReason('');
                                          setSlotError('');
                                          setSlotModal({
                                            date: effectiveDay,
                                            shiftId: shift.id,
                                            roleCode: role,
                                          });
                                        }}
                                      >
                                        + Assign
                                      </button>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* Weekly Roster Calendar Grid */}
            {viewMode === 'week' && (
              <div className="overflow-x-auto">
                <table className="min-w-[780px] w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-[11px] text-slate-600">
                      <th className="border border-slate-200 px-2.5 py-2">Shift</th>
                      {rosterDates.map((d) => (
                        <th key={d} className="border border-slate-200 px-2 py-2 font-mono text-center">
                          {d.slice(5)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shiftDefinitions.map((shift) => (
                      <tr key={shift.id}>
                        <td className="border border-slate-200 px-2.5 py-2 font-semibold text-navy-900 whitespace-nowrap">
                          {shift.name}
                          <div className="font-mono text-[10px] font-normal text-slate-500">
                            {shift.startTime} ({shift.durationHours}h)
                          </div>
                        </td>
                        {rosterDates.map((d) => {
                          const totalReq = ALL_STAFF_ROLES.reduce((s, r) => s + (reqCounts[r] ?? 0), 0);
                          const filled = rosterAssignments.filter(
                            (a) =>
                              a.rosterId === activeRoster.id &&
                              a.status !== 'superseded' &&
                              a.date === d &&
                              a.shiftId === shift.id
                          ).length;
                          return (
                            <td key={d} className="border border-slate-200 p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDay(d);
                                  setViewMode('day');
                                }}
                                className={`w-full cursor-pointer rounded px-2 py-1.5 font-semibold ${
                                  filled >= totalReq
                                    ? 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                    : filled > 0
                                      ? 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                }`}
                              >
                                {filled}/{totalReq}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Temporary reinforcements linked to this checkpost */}
            {rosterAssignments.some(
              (a) => a.checkPostId === activeRoster.checkPostId && a.status === 'reinforcement_temporary'
            ) && (
              <div className="rounded-lg border border-navy-200 bg-navy-50/40 p-3 text-xs space-y-1">
                <p className="font-semibold text-navy-900">
                  Temporary Reinforcement Assignments (weekly roster preserved)
                </p>
                {rosterAssignments
                  .filter(
                    (a) => a.checkPostId === activeRoster.checkPostId && a.status === 'reinforcement_temporary'
                  )
                  .map((a) => (
                    <p key={a.id} className="text-[11px] text-slate-700">
                      • {personMap.get(a.personnelId)?.name ?? a.personnelId} ({STAFF_ROLE_META[a.roleCode].shortLabel}) — {a.date} {a.shiftId} {a.originatingRequestId ? `[${a.originatingRequestId}]` : ''}
                    </p>
                  ))}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Create Draft Roster Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('roster.newDraftBtn')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-roster-form">Create draft</Button>
          </>
        }
      >
        <form id="create-roster-form" onSubmit={handleCreateRoster} className="space-y-3">
          <Select
            label="Check Post"
            value={newPostId}
            onChange={(e) => setNewPostId(e.target.value)}
            options={visibleCheckPosts.map((cp) => ({ value: cp.id, label: `${cp.name} (${cp.policeStation})` }))}
          />
          <Input
            label="Week Start Date (7-day cycle)"
            type="date"
            required
            value={newWeekStart}
            onChange={(e) => setNewWeekStart(e.target.value)}
          />
          <Input
            label="Notes (optional)"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
          />
        </form>
      </Modal>

      {/* Assign / Replace Slot Modal */}
      <Modal
        open={Boolean(slotModal)}
        onClose={() => setSlotModal(null)}
        title={slotModal ? `${slotModal.replaceAssignmentId ? 'Replace' : 'Assign'} ${STAFF_ROLE_META[slotModal.roleCode].shortLabel}` : ''}
        description={slotModal ? `${slotModal.date} • ${shiftDefinitions.find((s) => s.id === slotModal.shiftId)?.name ?? slotModal.shiftId}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSlotModal(null)}>Cancel</Button>
            <Button type="submit" form="assign-slot-form">Save assignment</Button>
          </>
        }
      >
        <form id="assign-slot-form" onSubmit={handleAssignSubmit} className="space-y-3">
          {slotError && (
            <p role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {slotError}
            </p>
          )}
          {slotModal?.replaceAssignmentId && eligibleReplacements.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 space-y-1.5">
              <p className="text-[11px] font-semibold text-emerald-900">
                Eligible replacement candidates ({eligibleReplacements.length}) — zero shift conflicts
              </p>
              <div className="flex flex-wrap gap-1.5">
                {eligibleReplacements.slice(0, 6).map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => {
                      setAssignPersonId(cand.id);
                      setSlotError('');
                    }}
                    className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                      assignPersonId === cand.id
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-emerald-300 bg-white text-emerald-950 hover:bg-emerald-100'
                    }`}
                  >
                    {cand.name} ({STAFF_ROLE_META[cand.designation].shortLabel})
                  </button>
                ))}
              </div>
            </div>
          )}
          <Select
            label="Select Personnel"
            value={assignPersonId}
            onChange={(e) => {
              setAssignPersonId(e.target.value);
              setSlotError('');
            }}
            options={[
              { value: '', label: '— Choose personnel —' },
              ...personnelRecords.map((p) => ({
                value: p.id,
                label: `${p.name} [${STAFF_ROLE_META[p.designation].shortLabel} • ${p.policeStation}]${!p.active ? ' (Inactive)' : p.availability !== 'available' ? ` (${p.availability})` : ''}`,
              })),
            ]}
          />
          {(activeRoster?.status === 'published' || activeRoster?.status === 'active' || slotModal?.replaceAssignmentId) && (
            <Input
              label="Modification reason (required for active/published)"
              required={activeRoster?.status === 'published' || activeRoster?.status === 'active'}
              value={modReason}
              onChange={(e) => setModReason(e.target.value)}
            />
          )}
        </form>
      </Modal>

      {/* Remove / Supersede Modal */}
      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="Clear Shift Assignment (Preserves History)"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveTarget(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!removeTarget || !removeReason.trim()) return;
                try {
                  await removeRosterShiftAssignment({ assignmentId: removeTarget.id, reason: removeReason });
                  setRemoveTarget(null);
                  showMsg(true, 'Assignment superseded and preserved in history.');
                } catch (err) {
                  showMsg(false, err instanceof Error ? err.message : 'Error');
                }
              }}
            >
              Confirm clear
            </Button>
          </>
        }
      >
        <Input
          label="Mandatory reason"
          required
          value={removeReason}
          onChange={(e) => setRemoveReason(e.target.value)}
        />
      </Modal>

      {/* Publish Roster Modal */}
      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Publish Weekly Roster"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPublishOpen(false)}>Cancel</Button>
            <Button type="submit" form="publish-roster-form">Confirm publish</Button>
          </>
        }
      >
        <form id="publish-roster-form" onSubmit={handlePublish} className="space-y-3">
          {publishError && (
            <p role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {publishError}
            </p>
          )}
          <p className="text-xs text-slate-700">
            Conflicts must be resolved before publishing. Incomplete rosters with unfilled roles or department gaps are blocked by default unless policy explicitly enables administrator exception overrides (`VITE_ALLOW_ROSTER_EXCEPTIONS=true`).
          </p>
          {validation && validation.warnings.length > 0 && (
            <Input
              label="Approved exception reason (required for gaps)"
              required
              value={exceptionReason}
              onChange={(e) => setExceptionReason(e.target.value)}
              placeholder="e.g. Revenue dept nominee pending collector order"
            />
          )}
        </form>
      </Modal>

      {/* Admin: Personnel Directory & Add/Edit Modal */}
      <Modal
        open={personnelOpen && isAdmin}
        onClose={() => setPersonnelOpen(false)}
        title="Multi-Department Personnel Directory"
        description="Minimal operational fields only — no phone numbers, home addresses, or IDs stored."
        size="lg"
      >
        <div className="space-y-4">
          <form onSubmit={handleSavePersonnel} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <Input
              label="Name"
              required
              value={pDraft.name}
              onChange={(e) => setPDraft((p) => ({ ...p, name: e.target.value }))}
            />
            <Select
              label="Department"
              value={pDraft.department}
              onChange={(e) => setPDraft((p) => ({ ...p, department: e.target.value as StaffDepartment }))}
              options={ALL_DEPARTMENTS.map((d) => ({ value: d, label: DEPT_LABEL[d] }))}
            />
            <Select
              label="Designation"
              value={pDraft.designation}
              onChange={(e) => {
                const designation = e.target.value as StaffRoleCode;
                setPDraft((p) => ({
                  ...p,
                  designation,
                  department: STAFF_ROLE_META[designation].department,
                }));
              }}
              options={ALL_STAFF_ROLES.map((r) => ({ value: r, label: STAFF_ROLE_META[r].label }))}
            />
            <Input
              label="Police Station"
              required
              value={pDraft.policeStation}
              onChange={(e) => setPDraft((p) => ({ ...p, policeStation: e.target.value }))}
            />
            <Input
              label="Badge / Ref (optional)"
              value={pDraft.badgeRef ?? ''}
              onChange={(e) => setPDraft((p) => ({ ...p, badgeRef: e.target.value }))}
            />
            <Select
              label="Availability"
              value={pDraft.active ? pDraft.availability : 'inactive'}
              onChange={(e) => {
                const v = e.target.value;
                setPDraft((p) => ({
                  ...p,
                  active: v !== 'inactive',
                  availability: v === 'inactive' ? 'unavailable' : (v as PersonnelAvailability),
                }));
              }}
              options={[
                { value: 'available', label: 'Available' },
                { value: 'on_leave', label: 'On leave' },
                { value: 'unavailable', label: 'Unavailable' },
                { value: 'inactive', label: 'Inactive' },
              ]}
            />
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm">Save personnel</Button>
            </div>
          </form>

          <ul className="divide-y divide-slate-200 max-h-64 overflow-y-auto text-xs border border-slate-200 rounded-lg">
            {personnelRecords.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div>
                  <span className="font-semibold text-navy-900">{p.name}</span>{' '}
                  <span className="text-slate-500">
                    ({STAFF_ROLE_META[p.designation].shortLabel} • {DEPT_LABEL[p.department]} • {p.policeStation})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={p.active && p.availability === 'available' ? 'cleared' : 'amber'} dot={false}>
                    {p.active ? p.availability : 'inactive'}
                  </Badge>
                  <button
                    type="button"
                    className="cursor-pointer font-semibold text-navy-700 hover:underline"
                    onClick={() => setPDraft(p)}
                  >
                    Edit
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Modal>

      {/* Admin: Shift Definitions & 6-Role Config Modal */}
      <Modal
        open={configOpen && isAdmin}
        onClose={() => setConfigOpen(false)}
        title="Configure 24-Hour Shifts & Required Roles"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfigOpen(false)}>Cancel</Button>
            <Button type="submit" form="shift-config-form">Save configuration</Button>
          </>
        }
      >
        <form id="shift-config-form" onSubmit={handleSaveConfig} className="space-y-4">
          {configError && (
            <p role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {configError}
            </p>
          )}
          <div className="space-y-2">
            <p className="text-xs font-bold text-navy-900">Three Daily Shifts (must total 24 hours)</p>
            {shiftDraft.map((s, idx) => (
              <div key={s.id} className="grid grid-cols-3 gap-2">
                <Input
                  label="Name"
                  value={s.name}
                  onChange={(e) =>
                    setShiftDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                  }
                />
                <Input
                  label="Start (HH:MM)"
                  type="time"
                  value={s.startTime}
                  onChange={(e) =>
                    setShiftDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, startTime: e.target.value } : x)))
                  }
                />
                <Input
                  label="Hours"
                  type="number"
                  min={1}
                  max={16}
                  value={String(s.durationHours)}
                  onChange={(e) =>
                    setShiftDraft((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, durationHours: Number(e.target.value) || 8 } : x))
                    )
                  }
                />
              </div>
            ))}
          </div>
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <p className="text-xs font-bold text-navy-900">Required Positions per Checkpost Shift</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ALL_STAFF_ROLES.map((r) => (
                <Input
                  key={r}
                  label={STAFF_ROLE_META[r].shortLabel}
                  type="number"
                  min={0}
                  max={10}
                  value={String(roleDraft[r] ?? 0)}
                  onChange={(e) =>
                    setRoleDraft((prev) => ({
                      ...prev,
                      [r]: Math.max(0, Math.min(10, Math.round(Number(e.target.value) || 0))),
                    }))
                  }
                />
              ))}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
