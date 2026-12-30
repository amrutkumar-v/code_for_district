import React, { useMemo, useState } from 'react';
import { VoiceInput, appendSpoken } from '../voice/VoiceInput';
import { CheckCircle2, Info, Plus, UserPlus } from 'lucide-react';
import { useI18n } from '../../i18n';
import { computeWeeklyEndDate, getLocalTodayIso } from '../../lib/deploymentEngine';
import { useAppStore } from '../../store';
import {
  ALL_STAFF_ROLES,
  STAFF_ROLE_META,
  type ReinforcementRequest,
  type ReinforcementRequestStatus,
  type ReinforcementUrgency,
  type StaffRoleCode,
} from '../../types';
import { formatDateTime } from '../command/commandUtils';
import { Badge, Button, Input, Modal, Select, type BadgeVariant } from '../ui';
import { useEditVersion } from '../../lib/conflicts';

const STATUS_BADGE: Record<ReinforcementRequestStatus, BadgeVariant> = {
  pending: 'amber',
  acknowledged: 'pending',
  approved: 'navy',
  rejected: 'red',
  fulfilled: 'cleared',
  closed: 'neutral',
};

const URGENCY_BADGE: Record<ReinforcementUrgency, BadgeVariant> = {
  normal: 'neutral',
  high: 'amber',
  urgent: 'red',
};

export function ReinforcementRequestsView() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const personnelRecords = useAppStore((s) => s.personnelRecords);
  const shiftDefinitions = useAppStore((s) => s.shiftDefinitions);
  const reinforcementRequests = useAppStore((s) => s.reinforcementRequests);
  const submitReinforcementRequest = useAppStore((s) => s.submitReinforcementRequest);
  const updateReinforcementRequestStatus = useAppStore(
    (s) => s.updateReinforcementRequestStatus
  );

  const isOfficer = currentUser?.role === 'officer';
  const isSupervisor = currentUser?.role === 'supervisor';
  const isAdmin = currentUser?.role === 'admin';
  const todayIso = getLocalTodayIso();

  const [statusFilter, setStatusFilter] = useState<'all' | ReinforcementRequestStatus>('all');
  const [composeOpen, setComposeOpen] = useState(false);
  const [reqPostId, setReqPostId] = useState(
    () => currentUser?.checkPostId ?? checkPosts[0]?.id ?? ''
  );
  const [countNeeded, setCountNeeded] = useState('1');
  const [requiredRole, setRequiredRole] = useState<'' | StaffRoleCode>('');
  const [reason, setReason] = useState('');
  const [urgency, setUrgency] = useState<ReinforcementUrgency>('high');
  const [expectedDuration, setExpectedDuration] = useState('8 hours');
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Approval / assignment modal state
  const [actionTarget, setActionTarget] = useState<ReinforcementRequest | null>(null);
  useEditVersion(actionTarget && `reinforcement_requests/${actionTarget.id}`);
  const [targetNextStatus, setTargetNextStatus] = useState<ReinforcementRequestStatus>('acknowledged');
  const [actionNote, setActionNote] = useState('');
  const [selectedOfficerIds, setSelectedOfficerIds] = useState<string[]>([]);
  const [selectedPersonnelIds, setSelectedPersonnelIds] = useState<string[]>([]);
  const [tempShiftId, setTempShiftId] = useState<string>(() => shiftDefinitions[0]?.id ?? 'shift-a');
  const [tempStartDate, setTempStartDate] = useState(todayIso);
  const [tempEndDate, setTempEndDate] = useState(() => computeWeeklyEndDate(todayIso, 2));
  const [actionError, setActionError] = useState('');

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

  const visibleRequests = useMemo(() => {
    return reinforcementRequests
      .filter((r) => {
        if (isOfficer && currentUser?.checkPostId && r.checkPostId !== currentUser.checkPostId) {
          return false;
        }
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime()
      );
  }, [reinforcementRequests, isOfficer, currentUser?.checkPostId, statusFilter]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    try {
      await submitReinforcementRequest({
        checkPostId: isOfficer && currentUser?.checkPostId ? currentUser.checkPostId : reqPostId,
        additionalOfficersNeeded: Number(countNeeded) || 1,
        requiredRole: requiredRole || undefined,
        requiredDepartment: requiredRole ? STAFF_ROLE_META[requiredRole].department : undefined,
        reason,
        urgency,
        expectedDuration,
        remarks,
      });
      setComposeOpen(false);
      setReason('');
      setRemarks('');
      setRequiredRole('');
      setCountNeeded('1');
      setFeedback('Reinforcement request submitted for supervisory review.');
      window.setTimeout(() => setFeedback(''), 4500);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit request.');
    }
  };

  const openActionModal = (req: ReinforcementRequest, next: ReinforcementRequestStatus) => {
    setActionTarget(req);
    setTargetNextStatus(next);
    setActionNote('');
    setSelectedOfficerIds(req.assignedOfficerIds ?? []);
    setSelectedPersonnelIds(req.assignedPersonnelIds ?? []);
    setTempShiftId(req.tempShiftId ?? shiftDefinitions[0]?.id ?? 'shift-a');
    setTempStartDate(todayIso);
    setTempEndDate(computeWeeklyEndDate(todayIso, 2));
    setActionError('');
  };

  const handleToggleTempOfficer = (id: string) => {
    setSelectedOfficerIds((prev) =>
      prev.includes(id) ? prev.filter((o) => o !== id) : [...prev, id]
    );
  };

  const handleApplyAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget) return;
    setActionError('');
    try {
      await updateReinforcementRequestStatus({
        requestId: actionTarget.id,
        nextStatus: targetNextStatus,
        note: actionNote,
        assignedOfficerIds:
          targetNextStatus === 'approved' || targetNextStatus === 'fulfilled'
            ? selectedOfficerIds
            : undefined,
        assignedPersonnelIds:
          targetNextStatus === 'approved' || targetNextStatus === 'fulfilled'
            ? selectedPersonnelIds
            : undefined,
        tempStartDate,
        tempEndDate,
        tempShiftId,
      });
      setActionTarget(null);
      setFeedback(`Request updated to ${targetNextStatus}.`);
      window.setTimeout(() => setFeedback(''), 4500);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update request.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-start gap-2 text-xs text-slate-600 max-w-2xl">
          <Info className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
          <span>{t('rf.humanAuthNote')}</span>
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<Plus className="h-3.5 w-3.5" />}
          onClick={() => {
            setFormError('');
            setComposeOpen((p) => !p);
          }}
        >
          {t('rf.newBtn')}
        </Button>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {composeOpen && (
        <form
          onSubmit={handleSubmitRequest}
          className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {!isOfficer && (
              <Select
                label={t('common.checkPost')}
                value={reqPostId}
                onChange={(e) => setReqPostId(e.target.value)}
                options={checkPosts.map((cp) => ({ value: cp.id, label: cp.name }))}
              />
            )}
            <Input
              label={t('rf.countNeeded')}
              type="number"
              min="1"
              max="20"
              required
              value={countNeeded}
              onChange={(e) => setCountNeeded(e.target.value)}
            />
            <Select
              label={t('rf.urgency')}
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as ReinforcementUrgency)}
              options={[
                { value: 'normal', label: t('rf.urgency.normal') },
                { value: 'high', label: t('rf.urgency.high') },
                { value: 'urgent', label: t('rf.urgency.urgent') },
              ]}
            />
            <Input
              label={t('rf.duration')}
              required
              placeholder="e.g. 6 hours, 2 days"
              value={expectedDuration}
              onChange={(e) => setExpectedDuration(e.target.value)}
            />
            <Select
              label="Required Role / Dept (optional)"
              value={requiredRole}
              onChange={(e) => setRequiredRole(e.target.value as '' | StaffRoleCode)}
              options={[
                { value: '', label: 'Any department / role' },
                ...ALL_STAFF_ROLES.map((r) => ({
                  value: r,
                  label: `${STAFF_ROLE_META[r].shortLabel} — ${STAFF_ROLE_META[r].department.replace('_', ' ')}`,
                })),
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Input
              label={t('rf.reason')}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <VoiceInput onInsert={(spoken) => setReason((v) => appendSpoken(v, spoken))} />
          </div>
          <div className="space-y-1.5">
            <Input
              label={t('rf.remarks')}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
            <VoiceInput onInsert={(spoken) => setRemarks((v) => appendSpoken(v, spoken))} />
          </div>
          {formError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setComposeOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" leftIcon={<UserPlus className="h-3.5 w-3.5" />}>
              {t('rf.submit')}
            </Button>
          </div>
        </form>
      )}

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {(['all', 'pending', 'acknowledged', 'approved', 'fulfilled', 'rejected', 'closed'] as const).map(
          (st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`cursor-pointer rounded-md border px-2.5 py-1 font-medium ${
                statusFilter === st
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st === 'all' ? t('common.all') : t(`rf.status.${st}`)}
            </button>
          )
        )}
      </div>

      {!isOfficer && (
        <p className="text-[11px] text-slate-500">{t('rf.adminOnlyNote')}</p>
      )}

      {visibleRequests.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">{t('rf.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {visibleRequests.map((req) => (
            <li
              key={req.id}
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-bold text-navy-900">
                    {req.id}
                  </span>
                  <Badge variant={STATUS_BADGE[req.status]}>
                    {t(`rf.status.${req.status}`)}
                  </Badge>
                  <Badge variant={URGENCY_BADGE[req.urgency]} dot={false}>
                    {t(`rf.urgency.${req.urgency}`)}
                  </Badge>
                  <Badge variant="navy" dot={false}>
                    +{req.additionalOfficersNeeded} officer(s) • {req.expectedDuration}
                  </Badge>
                  {req.requiredRole && (
                    <Badge variant="neutral" dot={false}>
                      Role: {STAFF_ROLE_META[req.requiredRole].shortLabel} ({req.requiredDepartment?.replace('_', ' ') ?? STAFF_ROLE_META[req.requiredRole].department})
                    </Badge>
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  {formatDateTime(req.requestedAt)}
                </span>
              </div>

              <div>
                <p className="font-semibold text-navy-900">
                  {postNameMap.get(req.checkPostId) ?? req.checkPostId}
                </p>
                <p className="mt-0.5 text-slate-800">{req.reason}</p>
                {req.remarks && <p className="mt-0.5 text-slate-600">{req.remarks}</p>}
                <p className="mt-1 text-[11px] text-slate-500">
                  Requested by {userNameMap.get(req.requestedBy) ?? req.requestedBy}
                </p>
              </div>

              {req.assignedOfficerIds && req.assignedOfficerIds.length > 0 && (
                <p className="rounded border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-950">
                  <strong>Assigned (temporary):</strong>{' '}
                  {req.assignedOfficerIds.map((id) => userNameMap.get(id) ?? id).join(', ')}
                </p>
              )}

              {(isSupervisor || isAdmin) && req.status !== 'closed' && req.status !== 'rejected' && (
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                  {req.status === 'pending' && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => openActionModal(req, 'acknowledged')}
                    >
                      {t('rf.ackBtn')}
                    </Button>
                  )}
                  {isAdmin && (req.status === 'pending' || req.status === 'acknowledged') && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => openActionModal(req, 'fulfilled')}
                    >
                      {t('rf.approveFulfillBtn')}
                    </Button>
                  )}
                  {isAdmin && req.status === 'approved' && (
                    <Button
                      type="button"
                      variant="success"
                      size="sm"
                      onClick={() => openActionModal(req, 'fulfilled')}
                    >
                      {t('rf.approveFulfillBtn')}
                    </Button>
                  )}
                  {isAdmin && req.status === 'fulfilled' && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => openActionModal(req, 'closed')}
                    >
                      {t('rf.closeBtn')}
                    </Button>
                  )}
                  {(req.status === 'pending' || req.status === 'acknowledged') && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => openActionModal(req, 'rejected')}
                    >
                      {t('rf.rejectBtn')}
                    </Button>
                  )}
                </div>
              )}

              <ol className="space-y-1 border-t border-slate-100 pt-2 text-[10.5px] text-slate-600">
                {req.history.map((h) => (
                  <li key={h.id}>
                    <span className="font-semibold text-navy-900">{h.action}</span> •{' '}
                    {formatDateTime(h.time)} • {userNameMap.get(h.actorId) ?? h.actorId} — {h.note}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}

      {/* Action / Temporary Assignment Modal */}
      <Modal
        open={Boolean(actionTarget)}
        onClose={() => setActionTarget(null)}
        title={
          actionTarget
            ? `${actionTarget.id} → ${t(`rf.status.${targetNextStatus}`)}`
            : undefined
        }
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setActionTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="rf-action-form">
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="rf-action-form" onSubmit={handleApplyAction} className="space-y-4">
          {isAdmin &&
            (targetNextStatus === 'approved' || targetNextStatus === 'fulfilled') && (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-navy-900">
                  {t('rf.tempOfficers')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                  {officers.map((u) => (
                    <label
                      key={u.id}
                      className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedOfficerIds.includes(u.id)}
                        onChange={() => handleToggleTempOfficer(u.id)}
                        className="h-3.5 w-3.5 accent-navy-800"
                      />
                      <span>{u.name}</span>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label={t('rf.tempStart')}
                    type="date"
                    value={tempStartDate}
                    onChange={(e) => setTempStartDate(e.target.value)}
                  />
                  <Input
                    label={t('rf.tempEnd')}
                    type="date"
                    value={tempEndDate}
                    onChange={(e) => setTempEndDate(e.target.value)}
                  />
                </div>
                {personnelRecords.length > 0 && (
                  <div className="space-y-1.5 border-t border-slate-200 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-navy-900">
                        Multi-department roster personnel (availability & shift overlap checked)
                      </span>
                      <select
                        value={tempShiftId}
                        onChange={(e) => setTempShiftId(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      >
                        {shiftDefinitions.map((sh) => (
                          <option key={sh.id} value={sh.id}>{sh.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-32 overflow-y-auto">
                      {personnelRecords
                        .filter((p) => p.active && p.availability === 'available')
                        .map((p) => (
                          <label key={p.id} className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedPersonnelIds.includes(p.id)}
                              onChange={() =>
                                setSelectedPersonnelIds((prev) =>
                                  prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                                )
                              }
                              className="h-3.5 w-3.5 accent-navy-800"
                            />
                            <span className="truncate">{p.name} ({STAFF_ROLE_META[p.designation].shortLabel})</span>
                          </label>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="rf-note" className="text-xs font-semibold text-slate-800">
              {t('rf.reviewNote')} *
            </label>
            <textarea
              id="rf-note"
              rows={2}
              required
              value={actionNote}
              onChange={(e) => {
                setActionNote(e.target.value);
                setActionError('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>

          {actionError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {actionError}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
