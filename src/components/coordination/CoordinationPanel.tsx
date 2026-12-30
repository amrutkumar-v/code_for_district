import React, { useMemo, useState } from 'react';
import { VoiceInput, appendSpoken } from '../voice/VoiceInput';
import { Link } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  MessageSquarePlus,
  Radio,
  Send,
} from 'lucide-react';
import { Badge, Button, Card, Input, Select, type BadgeVariant } from '../ui';
import { formatDateTime } from '../command/commandUtils';
import { isBackendMode } from '../../config/env';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import { ReinforcementRequestsView } from './ReinforcementRequestsView';
import type {
  CongestionLevel,
  CoordMessagePriority,
  CoordMessageType,
} from '../../types';

const MSG_TYPE_BADGE: Record<CoordMessageType, BadgeVariant> = {
  operational_update: 'navy',
  assistance_request: 'red',
  incident_comm: 'amber',
  supervisory_instruction: 'pending',
};

export interface CoordinationPanelProps {
  /** When set, scopes thread and default new messages to a specific incident. */
  incidentId?: string;
  /** Compact mode for field pages (/inspect). */
  compact?: boolean;
}

export function CoordinationPanel({ incidentId, compact = false }: CoordinationPanelProps) {
  const { t, coordTypeLabel, roleLabel } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const incidents = useAppStore((s) => s.incidents);
  const coordMessages = useAppStore((s) => s.coordMessages);
  const reinforcementRequests = useAppStore((s) => s.reinforcementRequests);
  const sendCoordMessage = useAppStore((s) => s.sendCoordMessage);
  const acknowledgeCoordMessage = useAppStore((s) => s.acknowledgeCoordMessage);
  const resolveCoordMessage = useAppStore((s) => s.resolveCoordMessage);

  const [panelTab, setPanelTab] = useState<'messages' | 'reinforcements'>('messages');

  const [unresolvedOnly, setUnresolvedOnly] = useState(false);
  const [pendingAckOnly, setPendingAckOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | CoordMessageType>('all');
  const [postFilter, setPostFilter] = useState('all');

  const [composeOpen, setComposeOpen] = useState(Boolean(incidentId));
  const [msgType, setMsgType] = useState<CoordMessageType>(
    incidentId
      ? 'incident_comm'
      : currentUser?.role === 'supervisor' || currentUser?.role === 'admin'
        ? 'supervisory_instruction'
        : 'assistance_request'
  );
  const [priority, setPriority] = useState<CoordMessagePriority>('normal');
  const [targetPostId, setTargetPostId] = useState<string>(
    currentUser?.checkPostId ?? ''
  );
  const [refIncidentId, setRefIncidentId] = useState<string>(incidentId ?? '');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [congestion, setCongestion] = useState<CongestionLevel | ''>('');
  const reportsOwnPost = currentUser?.role === 'officer' && Boolean(currentUser.checkPostId);
  const [requireAck, setRequireAck] = useState(true);
  const [formError, setFormError] = useState('');
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );
  const checkPostMap = useMemo(
    () => new Map(checkPosts.map((cp) => [cp.id, cp])),
    [checkPosts]
  );

  const filteredMessages = useMemo(() => {
    return coordMessages
      .filter((m) => {
        if (incidentId && m.incidentId !== incidentId) return false;
        if (unresolvedOnly && m.resolvedAt) return false;
        if (pendingAckOnly) {
          const ackedByMe = m.acknowledgements.some((a) => a.userId === currentUser?.id);
          if (!m.requiresAcknowledgement || ackedByMe || m.resolvedAt) return false;
        }
        if (typeFilter !== 'all' && m.type !== typeFilter) return false;
        if (
          postFilter !== 'all' &&
          m.checkPostId !== postFilter &&
          m.targetCheckPostId !== postFilter
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [
    coordMessages,
    incidentId,
    unresolvedOnly,
    pendingAckOnly,
    typeFilter,
    postFilter,
    currentUser?.id,
  ]);

  const postStatusSummary = useMemo(() => {
    return checkPosts.map((cp) => {
      const unresolved = coordMessages.filter(
        (m) =>
          !m.resolvedAt &&
          (m.checkPostId === cp.id || m.targetCheckPostId === cp.id)
      ).length;
      const openInc = incidents.filter(
        (i) => i.checkPostId === cp.id && i.status !== 'closed'
      ).length;
      return { cp, unresolved, openInc };
    });
  }, [checkPosts, coordMessages, incidents]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) {
      setFormError('Subject and message body are required.');
      return;
    }
    try {
      await sendCoordMessage({
        type: msgType,
        priority,
        targetCheckPostId: targetPostId || undefined,
        incidentId: (incidentId || refIncidentId) || undefined,
        subject: subject.trim(),
        body: body.trim(),
        requiresAcknowledgement: congestion ? false : requireAck,
        congestionLevel: congestion || undefined,
      });
      setCongestion('');
      setSubject('');
      setBody('');
      setFormError('');
      setFeedback('Communication sent (synced across tabs in this browser profile).');
      window.setTimeout(() => setFeedback(''), 4000);
      if (!incidentId) setComposeOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  const handleAcknowledge = async (messageId: string) => {
    await acknowledgeCoordMessage({
      messageId,
      responseNote: ackNotes[messageId] ?? undefined,
    });
    setAckNotes((prev) => ({ ...prev, [messageId]: '' }));
    setFeedback('Acknowledgement recorded.');
    window.setTimeout(() => setFeedback(''), 3000);
  };

  const handleResolve = async (messageId: string) => {
    await resolveCoordMessage({
      messageId,
      resolutionNote: ackNotes[messageId]?.trim() || 'Resolved via coordination panel.',
    });
    setAckNotes((prev) => ({ ...prev, [messageId]: '' }));
    setFeedback('Communication marked resolved.');
    window.setTimeout(() => setFeedback(''), 3000);
  };

  const unresolvedTotal = coordMessages.filter(
    (m) => !m.resolvedAt && (!incidentId || m.incidentId === incidentId)
  ).length;
  const openReinforcements = reinforcementRequests.filter(
    (r) => r.status === 'pending' || r.status === 'acknowledged'
  ).length;

  return (
    <Card
      title={t('coord.title')}
      subtitle={t('coord.sub')}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={unresolvedTotal > 0 ? 'amber' : 'cleared'}>
            <Bell className="h-3 w-3" aria-hidden="true" />
            {unresolvedTotal} open
          </Badge>
          {panelTab === 'messages' && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<MessageSquarePlus className="h-3.5 w-3.5" />}
              onClick={() => setComposeOpen((p) => !p)}
            >
              {t('coord.newMessage')}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {!incidentId && (
          <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
            <button
              type="button"
              onClick={() => setPanelTab('messages')}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold ${
                panelTab === 'messages'
                  ? 'bg-navy-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t('rf.tab.messages')} ({unresolvedTotal})
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('reinforcements')}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold ${
                panelTab === 'reinforcements'
                  ? 'bg-navy-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t('rf.tab.requests')} ({openReinforcements})
            </button>
          </div>
        )}

        {!incidentId && panelTab === 'reinforcements' ? (
          <ReinforcementRequestsView />
        ) : (
        <>
        {!isBackendMode() && (
          <p role="note" className="flex items-start gap-2 text-xs text-slate-600">
            <Radio className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
            <span>{t('coord.demoNotice')}</span>
          </p>
        )}

        {/* Checkpost operational status strip (hidden in compact/incident view) */}
        {!incidentId && !compact && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-600">
              {t('coord.postStatusTitle')}
            </p>
            <div className="flex flex-wrap gap-2">
              {postStatusSummary.map(({ cp, unresolved, openInc }) => (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() =>
                    setPostFilter((prev) => (prev === cp.id ? 'all' : cp.id))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] cursor-pointer ${
                    postFilter === cp.id
                      ? 'border-navy-900 bg-navy-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      cp.status === 'active' ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-medium">
                    {cp.policeStation.replace(/\s+(Town|Rural|Old Town)?\s*PS$/i, '')}
                  </span>
                  {unresolved > 0 && (
                    <span className="rounded bg-amber-200 px-1 text-[10px] font-bold text-amber-950">
                      {unresolved} msg
                    </span>
                  )}
                  {openInc > 0 && (
                    <span className="rounded bg-red-200 px-1 text-[10px] font-bold text-red-950">
                      {openInc} inc
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Compose form */}
        {composeOpen && (
          <form
            onSubmit={handleSend}
            className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Select
                label={t('coord.type')}
                value={msgType}
                onChange={(e) => setMsgType(e.target.value as CoordMessageType)}
                options={[
                  { value: 'operational_update', label: coordTypeLabel('operational_update') },
                  { value: 'assistance_request', label: coordTypeLabel('assistance_request') },
                  { value: 'incident_comm', label: coordTypeLabel('incident_comm') },
                  { value: 'supervisory_instruction', label: coordTypeLabel('supervisory_instruction') },
                ]}
              />
              <Select
                label={t('coord.priority')}
                value={priority}
                onChange={(e) => setPriority(e.target.value as CoordMessagePriority)}
                options={[
                  { value: 'normal', label: t('coord.priority.normal') },
                  { value: 'urgent', label: t('coord.priority.urgent') },
                ]}
              />
              {!incidentId && (
                <>
                  <Select
                    label={t('coord.targetPost')}
                    value={targetPostId}
                    onChange={(e) => setTargetPostId(e.target.value)}
                    options={[
                      { value: '', label: t('coord.allPosts') },
                      ...checkPosts.map((cp) => ({ value: cp.id, label: cp.name })),
                    ]}
                  />
                  <Select
                    label={t('coord.incidentRef')}
                    value={refIncidentId}
                    onChange={(e) => setRefIncidentId(e.target.value)}
                    options={[
                      { value: '', label: t('common.none') },
                      ...incidents.map((inc) => ({
                        value: inc.id,
                        label: `${inc.id} (${inc.category})`,
                      })),
                    ]}
                  />
                </>
              )}
            </div>
            <Input
              label={t('coord.subject')}
              required
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                setFormError('');
              }}
            />
            {reportsOwnPost && !incidentId && (
              <Select
                label={t('wl.report')}
                value={congestion}
                onChange={(e) => {
                  const level = e.target.value as CongestionLevel | '';
                  setCongestion(level);
                  if (!level) return;
                  const text = `${t('wl.congestion')}: ${t(`wl.cong.${level}`)}`;
                  setSubject((v) => v || text);
                  setBody((v) => v || text);
                }}
                options={[
                  { value: '', label: t('wl.reportNot') },
                  ...(['none', 'moderate', 'heavy'] as const).map((level) => ({ value: level, label: t(`wl.cong.${level}`) })),
                ]}
              />
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`coord-body-${incidentId ?? 'global'}`} className="text-xs font-semibold text-slate-800">
                {t('coord.body')} *
              </label>
              <div className="space-y-1.5">
                <textarea
                  id={`coord-body-${incidentId ?? 'global'}`}
                  rows={2}
                  required
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    setFormError('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <VoiceInput onInsert={(spoken) => setBody((v) => appendSpoken(v, spoken))} />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireAck}
                  onChange={(e) => setRequireAck(e.target.checked)}
                  className="h-4 w-4 accent-navy-800 rounded"
                />
                {t('coord.requireAck')}
              </label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setComposeOpen(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                >
                  {t('coord.send')}
                </Button>
              </div>
            </div>
            {formError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {formError}
              </p>
            )}
          </form>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 text-xs">
          <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={unresolvedOnly}
              onChange={(e) => setUnresolvedOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-navy-800"
            />
            {t('coord.filterUnresolved')}
          </label>
          <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={pendingAckOnly}
              onChange={(e) => setPendingAckOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-navy-800"
            />
            {t('coord.filterPendingAck')}
          </label>
          <select
            aria-label={t('coord.type')}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | CoordMessageType)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="all">{t('common.all')}</option>
            <option value="operational_update">{coordTypeLabel('operational_update')}</option>
            <option value="assistance_request">{coordTypeLabel('assistance_request')}</option>
            <option value="incident_comm">{coordTypeLabel('incident_comm')}</option>
            <option value="supervisory_instruction">{coordTypeLabel('supervisory_instruction')}</option>
          </select>
          <span className="ml-auto text-[11px] font-medium text-slate-500">
            {t('coord.historyTitle', { count: filteredMessages.length })}
          </span>
        </div>

        {/* Message history */}
        {filteredMessages.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">{t('coord.empty')}</p>
        ) : (
          <ul className="space-y-2.5 max-h-[540px] overflow-y-auto pr-0.5">
            {filteredMessages.map((msg) => {
              const senderName = userNameMap.get(msg.senderId) ?? msg.senderId;
              const targetPost = msg.targetCheckPostId
                ? checkPostMap.get(msg.targetCheckPostId)?.name ?? msg.targetCheckPostId
                : t('coord.allPosts');
              const isResolved = Boolean(msg.resolvedAt);
              const needsResponse =
                msg.requiresAcknowledgement && !isResolved && msg.acknowledgements.length === 0;

              return (
                <li
                  key={msg.id}
                  className={`rounded-lg border p-3.5 space-y-2 text-xs ${
                    isResolved
                      ? 'border-slate-200 bg-slate-50/70'
                      : msg.priority === 'urgent'
                        ? 'border-red-300 bg-red-50/40'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={MSG_TYPE_BADGE[msg.type]} dot={false}>
                        {coordTypeLabel(msg.type)}
                      </Badge>
                      {msg.priority === 'urgent' && !isResolved && (
                        <Badge variant="red">{t('coord.priority.urgent')}</Badge>
                      )}
                      {isResolved ? (
                        <Badge variant="cleared">{t('coord.resolved')}</Badge>
                      ) : needsResponse ? (
                        <Badge variant="amber">{t('coord.pendingResponse')}</Badge>
                      ) : null}
                      {msg.incidentId && (
                        <Link
                          to={`/incidents/${msg.incidentId}`}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-navy-700 hover:underline"
                        >
                          {msg.incidentId}
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">
                      {formatDateTime(msg.createdAt)}
                    </span>
                  </div>

                  <div>
                    <p className="text-sm font-semibold text-navy-900">{msg.subject}</p>
                    <p className="mt-0.5 text-slate-800 whitespace-pre-wrap break-words">
                      {msg.body}
                    </p>
                  </div>

                  <p className="text-[11px] text-slate-500">
                    {senderName} ({roleLabel(msg.senderRole, true)}) → {targetPost}
                  </p>

                  {msg.acknowledgements.length > 0 && (
                    <div className="space-y-1 rounded border border-emerald-200 bg-emerald-50/60 px-2.5 py-1.5 text-[11px] text-emerald-950">
                      <p className="font-semibold">
                        {t('coord.acknowledgedCount', { count: msg.acknowledgements.length })}
                      </p>
                      {msg.acknowledgements.map((ack) => (
                        <p key={`${ack.userId}-${ack.acknowledgedAt}`}>
                          {userNameMap.get(ack.userId) ?? ack.userId} (
                          {formatDateTime(ack.acknowledgedAt)})
                          {ack.responseNote ? ` — "${ack.responseNote}"` : ''}
                        </p>
                      ))}
                    </div>
                  )}

                  {isResolved && msg.resolutionNote && (
                    <p className="text-[11px] text-slate-600">
                      <strong>{t('coord.resolved')}:</strong> {msg.resolutionNote} (
                      {userNameMap.get(msg.resolvedBy ?? '') ?? msg.resolvedBy})
                    </p>
                  )}

                  {!isResolved && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1.5 border-t border-slate-100">
                      <input
                        type="text"
                        value={ackNotes[msg.id] ?? ''}
                        onChange={(e) =>
                          setAckNotes((prev) => ({ ...prev, [msg.id]: e.target.value }))
                        }
                        placeholder={t('coord.responseNote')}
                        className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleAcknowledge(msg.id)}
                        >
                          {t('coord.acknowledge')}
                        </Button>
                        <Button
                          type="button"
                          variant="success"
                          size="sm"
                          onClick={() => handleResolve(msg.id)}
                        >
                          {t('coord.markResolved')}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        </>
        )}
      </div>
    </Card>
  );
}
