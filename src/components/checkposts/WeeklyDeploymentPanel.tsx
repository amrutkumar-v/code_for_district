import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  addDaysToIsoDate,
  computeWeeklyEndDate,
  findConflictingAssignments,
  getEffectiveAssignmentStatus,
  getLocalTodayIso,
  isAssignmentExpiredNeedsRenewal,
  isAssignmentExpiringSoon,
} from '../../lib/deploymentEngine';
import { useAppStore } from '../../store';
import type { OfficerAssignment, OfficerAssignmentStatus } from '../../types';
import { Badge, Button, Card, Input, Modal, Select, Table, type BadgeVariant, type TableColumn } from '../ui';

type AssignmentFilter = 'all' | 'current' | 'upcoming' | 'needs_renewal' | 'completed';

const STATUS_VARIANT: Record<OfficerAssignmentStatus, BadgeVariant> = {
  upcoming: 'navy',
  current: 'cleared',
  completed: 'neutral',
  early_reassigned: 'amber',
};

export function WeeklyDeploymentPanel() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const officerAssignments = useAppStore((s) => s.officerAssignments);
  const createOfficerAssignment = useAppStore((s) => s.createOfficerAssignment);
  const renewOfficerAssignment = useAppStore((s) => s.renewOfficerAssignment);

  const canEdit = currentUser?.role === 'admin';
  const todayIso = getLocalTodayIso();

  const [filter, setFilter] = useState<AssignmentFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [officerId, setOfficerId] = useState(
    () => users.find((u) => u.role === 'officer')?.id ?? ''
  );
  const [checkPostId, setCheckPostId] = useState(
    () => checkPosts.find((p) => p.status === 'active')?.id ?? checkPosts[0]?.id ?? ''
  );
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(() => computeWeeklyEndDate(todayIso));
  const [notes, setNotes] = useState('');
  const [allowEarlyReassignment, setAllowEarlyReassignment] = useState(false);
  const [earlyReassignmentReason, setEarlyReassignmentReason] = useState('');
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const officers = useMemo(
    () => users.filter((u) => u.role === 'officer'),
    [users]
  );
  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );
  const postNameMap = useMemo(
    () => new Map(checkPosts.map((cp) => [cp.id, cp.name])),
    [checkPosts]
  );

  const liveConflicts = useMemo(() => {
    if (!officerId || !startDate || !endDate || endDate < startDate) return [];
    return findConflictingAssignments(officerAssignments, officerId, startDate, endDate, {
      todayIso,
    });
  }, [officerAssignments, officerId, startDate, endDate, todayIso]);

  const enriched = useMemo(() => {
    return officerAssignments
      .map((a) => ({
        assignment: a,
        effectiveStatus: getEffectiveAssignmentStatus(a, todayIso),
        expiringSoon: isAssignmentExpiringSoon(a, todayIso, 2),
        expiredNeedsRenewal: isAssignmentExpiredNeedsRenewal(a, todayIso),
      }))
      .filter((row) => {
        if (filter === 'current') return row.effectiveStatus === 'current' || row.expiredNeedsRenewal;
        if (filter === 'upcoming') return row.effectiveStatus === 'upcoming';
        if (filter === 'needs_renewal') return row.expiredNeedsRenewal || row.expiringSoon;
        if (filter === 'completed') {
          return row.effectiveStatus === 'completed' || row.effectiveStatus === 'early_reassigned';
        }
        return true;
      })
      .sort((a, b) => b.assignment.startDate.localeCompare(a.assignment.startDate));
  }, [officerAssignments, filter, todayIso]);

  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (nextStart) {
      setEndDate(computeWeeklyEndDate(nextStart));
    }
    setFormError('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setFormError('');
    try {
      const created = await createOfficerAssignment({
        officerId,
        checkPostId,
        startDate,
        endDate,
        assignmentKind: 'weekly_cycle',
        notes,
        allowEarlyReassignment,
        earlyReassignmentReason,
      });
      setCreateOpen(false);
      setNotes('');
      setAllowEarlyReassignment(false);
      setEarlyReassignmentReason('');
      setFeedback({
        ok: true,
        text: `Assigned ${userNameMap.get(created.officerId) ?? created.officerId} (${created.startDate} to ${created.endDate}).`,
      });
      window.setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create assignment.');
    }
  };

  const handleRenew = async (assignment: OfficerAssignment) => {
    if (!canEdit) return;
    const nextStart =
      assignment.endDate >= todayIso
        ? addDaysToIsoDate(assignment.endDate, 1)
        : todayIso;
    try {
      const renewed = await renewOfficerAssignment({
        assignmentId: assignment.id,
        newStartDate: nextStart,
        newEndDate: computeWeeklyEndDate(nextStart),
      });
      setFeedback({
        ok: true,
        text: `Renewed 7-day cycle (${renewed.startDate} to ${renewed.endDate}); previous record preserved.`,
      });
      window.setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Renewal failed.',
      });
    }
  };

  const columns: TableColumn<(typeof enriched)[number]>[] = [
    {
      key: 'officer',
      header: t('common.officer'),
      render: ({ assignment }) => (
        <div>
          <p className="font-semibold text-navy-900">
            {userNameMap.get(assignment.officerId) ?? assignment.officerId}
          </p>
          <p className="font-mono text-[10.5px] text-slate-500">{assignment.id}</p>
        </div>
      ),
    },
    {
      key: 'post',
      header: t('common.checkPost'),
      render: ({ assignment }) => (
        <span className="text-xs text-slate-800 font-medium">
          {postNameMap.get(assignment.checkPostId) ?? assignment.checkPostId}
        </span>
      ),
    },
    {
      key: 'kind',
      header: 'Type',
      render: ({ assignment }) => (
        <Badge
          variant={assignment.assignmentKind === 'reinforcement_temporary' ? 'amber' : 'neutral'}
          dot={false}
        >
          {t(`deploy.kind.${assignment.assignmentKind}`)}
        </Badge>
      ),
    },
    {
      key: 'dates',
      header: t('common.date'),
      render: ({ assignment }) => (
        <span className="font-mono text-xs text-slate-800 whitespace-nowrap">
          {assignment.startDate} → {assignment.endDate}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: ({ effectiveStatus, expiredNeedsRenewal, expiringSoon }) => (
        <div className="flex flex-wrap gap-1">
          {expiredNeedsRenewal ? (
            <Badge variant="red">{t('deploy.expiredRenewal')}</Badge>
          ) : (
            <Badge variant={STATUS_VARIANT[effectiveStatus]}>
              {t(`deploy.status.${effectiveStatus}`)}
            </Badge>
          )}
          {expiringSoon && !expiredNeedsRenewal && (
            <Badge variant="amber" dot={false}>{t('deploy.expiringSoon')}</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'notes',
      header: 'Notes / Reason',
      render: ({ assignment }) => (
        <div className="max-w-[260px] text-[11px] text-slate-700 space-y-0.5">
          {assignment.earlyReassignmentReason && (
            <p className="font-medium text-amber-900">
              Early reassignment: {assignment.earlyReassignmentReason}
            </p>
          )}
          {assignment.notes && <p className="text-slate-600">{assignment.notes}</p>}
          {assignment.originatingRequestId && (
            <p className="font-mono text-[10.5px] text-navy-700">
              Ref: {assignment.originatingRequestId}
            </p>
          )}
        </div>
      ),
    },
    ...(canEdit
      ? [
          {
            key: 'action',
            header: 'Action',
            align: 'right' as const,
            render: ({
              assignment,
              expiredNeedsRenewal,
              expiringSoon,
            }: (typeof enriched)[number]) =>
              (expiredNeedsRenewal || expiringSoon) &&
              assignment.assignmentKind === 'weekly_cycle' ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => handleRenew(assignment)}
                >
                  {t('deploy.renewBtn')}
                </Button>
              ) : (
                <span className="text-xs text-slate-400">—</span>
              ),
          },
        ]
      : []),
  ];

  return (
    <Card
      title={t('deploy.tab.weekly')}
      subtitle={t('deploy.weeklyNote')}
      action={
        canEdit ? (
          <Button
            type="button"
            size="sm"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => {
              setFormError('');
              setAllowEarlyReassignment(false);
              setEarlyReassignmentReason('');
              setCreateOpen(true);
            }}
          >
            {t('deploy.assignBtn')}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {feedback && (
          <div
            role={feedback.ok ? 'status' : 'alert'}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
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

        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'all', label: t('deploy.filter.all') },
            { id: 'current', label: t('deploy.filter.current') },
            { id: 'upcoming', label: t('deploy.filter.upcoming') },
            { id: 'needs_renewal', label: t('deploy.filter.needsRenewal') },
            { id: 'completed', label: t('deploy.filter.completed') },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold ${
                filter === tab.id
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <Table
          columns={columns}
          data={enriched}
          keyExtractor={(r) => r.assignment.id}
          emptyMessage={t('deploy.emptyAssignments')}
        />
      </div>

      {/* Create 7-day assignment modal (Admin only) */}
      <Modal
        open={createOpen && canEdit}
        onClose={() => setCreateOpen(false)}
        title={t('deploy.assignTitle')}
        description={t('deploy.weeklyNote')}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="weekly-assign-form">
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="weekly-assign-form" onSubmit={handleCreate} className="space-y-4">
          <Select
            label={t('common.officer')}
            value={officerId}
            onChange={(e) => {
              setOfficerId(e.target.value);
              setFormError('');
            }}
            options={officers.map((u) => ({ value: u.id, label: u.name }))}
          />
          <Select
            label={t('common.checkPost')}
            value={checkPostId}
            onChange={(e) => {
              setCheckPostId(e.target.value);
              setFormError('');
            }}
            options={checkPosts.map((cp) => ({ value: cp.id, label: cp.name }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={t('deploy.startDate')}
              type="date"
              required
              value={startDate}
              onChange={(e) => handleStartDateChange(e.target.value)}
            />
            <Input
              label={t('deploy.endDate')}
              type="date"
              required
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setFormError('');
              }}
            />
          </div>

          {liveConflicts.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs text-amber-950">
              <p className="flex items-start gap-2 font-semibold">
                <CalendarClock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
                <span>
                  Overlap detected with {liveConflicts.length} active/upcoming assignment(s):{' '}
                  {liveConflicts
                    .map(
                      (c) =>
                        `${postNameMap.get(c.checkPostId) ?? c.checkPostId} (${c.startDate}→${c.endDate})`
                    )
                    .join(', ')}
                </span>
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowEarlyReassignment}
                  onChange={(e) => setAllowEarlyReassignment(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-navy-800"
                />
                <span>{t('deploy.earlyReassignLabel')}</span>
              </label>
              {allowEarlyReassignment && (
                <Input
                  label={t('deploy.earlyReassignReason')}
                  required
                  value={earlyReassignmentReason}
                  onChange={(e) => setEarlyReassignmentReason(e.target.value)}
                />
              )}
            </div>
          )}

          <Input
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />

          {formError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {formError}
            </p>
          )}
        </form>
      </Modal>
    </Card>
  );
}
