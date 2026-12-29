import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FilePenLine,
  History,
  Lock,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '../ui';
import { formatDateTime } from '../command/commandUtils';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import type {
  CorrectableInspectionField,
  Inspection,
  InspectionCorrection,
} from '../../types';

const FIELD_OPTIONS: { value: CorrectableInspectionField; label: string }[] = [
  { value: 'vehicleNo', label: 'Vehicle Registration No' },
  { value: 'vehicleType', label: 'Vehicle Type' },
  { value: 'make', label: 'Make / Model' },
  { value: 'purpose', label: 'Trip Purpose' },
  { value: 'destination', label: 'Destination' },
  { value: 'cashAmount', label: 'Declared Cash Amount (INR)' },
  { value: 'cashPurpose', label: 'Cash Purpose' },
  { value: 'goods', label: 'Goods / Cargo' },
  { value: 'remarks', label: 'Officer Remarks' },
  { value: 'transportDocObservation', label: 'Transport Documentation Observation' },
];

export interface InspectionCorrectionPanelProps {
  inspection: Inspection;
}

export function InspectionCorrectionPanel({ inspection }: InspectionCorrectionPanelProps) {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);
  const inspectionCorrections = useAppStore((s) => s.inspectionCorrections);
  const auditLogs = useAppStore((s) => s.auditLogs);
  const requestInspectionCorrection = useAppStore((s) => s.requestInspectionCorrection);
  const reviewInspectionCorrection = useAppStore((s) => s.reviewInspectionCorrection);
  const addInspectionAmendment = useAppStore((s) => s.addInspectionAmendment);

  const [requestOpen, setRequestOpen] = useState(false);
  const [amendOpen, setAmendOpen] = useState(false);
  const [amendNote, setAmendNote] = useState('');
  const [amendEvidenceRef, setAmendEvidenceRef] = useState('');
  const [amendError, setAmendError] = useState('');
  const [field, setField] = useState<CorrectableInspectionField>('remarks');
  const [correctedValue, setCorrectedValue] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string>('');

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );

  const corrections = useMemo(
    () =>
      inspectionCorrections
        .filter((c) => c.inspectionId === inspection.id)
        .sort(
          (a, b) =>
            new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
        ),
    [inspectionCorrections, inspection.id]
  );

  const amendments = useMemo(
    () =>
      auditLogs
        .filter(
          (a) =>
            a.entityType === 'inspection' &&
            a.entityId === inspection.id &&
            a.action === 'inspection.amended'
        )
        .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()),
    [auditLogs, inspection.id]
  );

  const handleSubmitAmendment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const refs = amendEvidenceRef
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      await addInspectionAmendment({
        inspectionId: inspection.id,
        note: amendNote,
        evidenceIds: refs,
      });
      setAmendOpen(false);
      setAmendNote('');
      setAmendEvidenceRef('');
      setAmendError('');
      setFeedback('Supplementary amendment appended (original record preserved).');
    } catch (err) {
      setAmendError(err instanceof Error ? err.message : 'Unable to save amendment.');
    }
  };

  const canReview =
    currentUser?.role === 'supervisor' || currentUser?.role === 'admin';
  const canRequest =
    canReview ||
    (currentUser?.role === 'officer' &&
      (!currentUser.checkPostId || currentUser.checkPostId === inspection.checkPostId));

  const currentOriginalValue = useMemo(() => {
    const raw = inspection[field];
    return raw === undefined || raw === null ? '' : String(raw);
  }, [inspection, field]);

  const handleOpenRequest = () => {
    setFormError('');
    setField('remarks');
    setCorrectedValue(inspection.remarks ?? '');
    setReason('');
    setRequestOpen(true);
  };

  const handleFieldChange = (nextField: CorrectableInspectionField) => {
    setField(nextField);
    const raw = inspection[nextField];
    setCorrectedValue(raw === undefined || raw === null ? '' : String(raw));
    setFormError('');
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setFormError(t('correction.reasonRequired'));
      return;
    }
    if (correctedValue.trim() === currentOriginalValue.trim()) {
      setFormError(t('correction.valueRequired'));
      return;
    }
    try {
      await requestInspectionCorrection({
        inspectionId: inspection.id,
        field,
        correctedValue: correctedValue.trim(),
        reason: reason.trim(),
      });
      setRequestOpen(false);
      setFeedback('Correction request submitted for supervisory approval.');
      window.setTimeout(() => setFeedback(''), 4000);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit correction request.');
    }
  };

  const handleReview = async (cor: InspectionCorrection, decision: 'approved' | 'rejected') => {
    try {
      await reviewInspectionCorrection({
        correctionId: cor.id,
        decision,
        approvalNote: reviewNotes[cor.id] ?? '',
      });
      setFeedback(
        decision === 'approved'
          ? 'Correction approved. Original value remains preserved.'
          : 'Correction request rejected.'
      );
      window.setTimeout(() => setFeedback(''), 4000);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  return (
    <Card
      title={t('correction.title')}
      subtitle={t('correction.sub')}
      action={
        canRequest ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<FilePenLine className="h-3.5 w-3.5" />}
            onClick={handleOpenRequest}
          >
            {t('correction.requestBtn')}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <Lock className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
          <p>{t('correction.noOverwriteNote')}</p>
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

        {corrections.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            {t('correction.empty')}
          </p>
        ) : (
          <ul className="space-y-3">
            {corrections.map((cor) => (
              <li
                key={cor.id}
                className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        cor.approvalStatus === 'approved'
                          ? 'cleared'
                          : cor.approvalStatus === 'rejected'
                            ? 'red'
                            : 'amber'
                      }
                    >
                      {t(`correction.status.${cor.approvalStatus}`)}
                    </Badge>
                    <span className="font-mono text-[11px] font-semibold text-navy-900">
                      {cor.field}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {formatDateTime(cor.submittedAt)} •{' '}
                    {userNameMap.get(cor.submittedBy) ?? cor.submittedBy}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded border border-slate-200 bg-slate-50 p-2">
                    <p className="text-[10.5px] font-semibold text-slate-500">
                      {t('correction.originalValue')}
                    </p>
                    <p className="mt-0.5 text-slate-800 whitespace-pre-wrap break-words">
                      {cor.originalValue || '—'}
                    </p>
                  </div>
                  <div className="rounded border border-navy-100 bg-navy-50/50 p-2">
                    <p className="text-[10.5px] font-semibold text-navy-800">
                      {t('correction.proposedValue')}
                    </p>
                    <p className="mt-0.5 text-navy-950 font-medium whitespace-pre-wrap break-words">
                      {cor.correctedValue}
                    </p>
                  </div>
                </div>

                <p className="text-slate-700">
                  <strong>{t('correction.reasonLabel')}:</strong> {cor.reason}
                </p>

                {cor.approvalStatus !== 'pending_review' && (
                  <p className="text-[11px] text-slate-600 flex items-center gap-1.5 border-t border-slate-100 pt-2">
                    <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>
                      {userNameMap.get(cor.approvedBy ?? '') ?? cor.approvedBy} •{' '}
                      {cor.approvedAt ? formatDateTime(cor.approvedAt) : ''} —{' '}
                      {cor.approvalNote}
                    </span>
                  </p>
                )}

                {canReview && cor.approvalStatus === 'pending_review' && (
                  <div className="flex flex-col sm:flex-row gap-2 border-t border-slate-100 pt-2.5">
                    <input
                      type="text"
                      value={reviewNotes[cor.id] ?? ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [cor.id]: e.target.value }))
                      }
                      placeholder={t('correction.notePlaceholder')}
                      className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <div className="flex gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="success"
                        size="sm"
                        leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                        onClick={() => handleReview(cor, 'approved')}
                      >
                        {t('correction.approve')}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        leftIcon={<XCircle className="h-3.5 w-3.5" />}
                        onClick={() => handleReview(cor, 'rejected')}
                      >
                        {t('correction.reject')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Phase 21: Append-only post-submission supplementary amendments */}
      <div className="mt-4 pt-3 border-t border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-navy-900">
            Supplementary Amendments ({amendments.length})
          </p>
          {canRequest && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setAmendError('');
                setAmendOpen(true);
              }}
            >
              Add amendment
            </Button>
          )}
        </div>
        {amendments.length === 0 ? (
          <p className="text-xs text-slate-600">
            No post-submission amendments recorded. Original inspection details remain immutable.
          </p>
        ) : (
          <ul className="space-y-2">
            {amendments.map((am) => (
              <li
                key={am.id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-navy-900">
                    {userNameMap.get(am.actorId) ?? am.actorId}
                  </span>
                  <span className="text-slate-600">{formatDateTime(am.time)}</span>
                </div>
                <p className="text-slate-800 whitespace-pre-wrap break-words">
                  {am.newValue || am.reason}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={amendOpen}
        onClose={() => setAmendOpen(false)}
        title="Add Supplementary Amendment"
        description={`${inspection.refNo} — appended without altering original inspection values.`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAmendOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="amendment-form">
              Append amendment
            </Button>
          </>
        }
      >
        <form id="amendment-form" onSubmit={handleSubmitAmendment} className="space-y-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="amend-note" className="text-xs font-semibold text-slate-800">
              Supplementary details / remarks *
            </label>
            <textarea
              id="amend-note"
              rows={3}
              value={amendNote}
              onChange={(e) => {
                setAmendNote(e.target.value);
                setAmendError('');
              }}
              placeholder="e.g. Follow-up receipt verified after shift handover"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <Input
            label="Additional evidence ref IDs (optional, comma-separated)"
            placeholder="e.g. media-doc-12ab, media-pho-34cd"
            value={amendEvidenceRef}
            onChange={(e) => setAmendEvidenceRef(e.target.value)}
          />
          {amendError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {amendError}
            </p>
          )}
        </form>
      </Modal>

      <Modal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title={t('correction.requestBtn')}
        description={`${inspection.refNo} • ${inspection.vehicleNo}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRequestOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="correction-request-form">
              {t('correction.submitRequest')}
            </Button>
          </>
        }
      >
        <form id="correction-request-form" onSubmit={handleSubmitCorrection} className="space-y-4">
          <Select
            label={t('correction.fieldLabel')}
            value={field}
            onChange={(e) => handleFieldChange(e.target.value as CorrectableInspectionField)}
            options={FIELD_OPTIONS}
          />
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <p className="font-semibold text-slate-500">{t('correction.originalValue')}</p>
            <p className="mt-0.5 text-slate-800 whitespace-pre-wrap break-words">
              {currentOriginalValue || '—'}
            </p>
          </div>
          <Input
            label={t('correction.proposedValue')}
            required
            value={correctedValue}
            onChange={(e) => {
              setCorrectedValue(e.target.value);
              setFormError('');
            }}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="correction-reason" className="text-xs font-semibold text-slate-800">
              {t('correction.reasonLabel')} *
            </label>
            <textarea
              id="correction-reason"
              rows={3}
              required
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setFormError('');
              }}
              placeholder={t('correction.reasonPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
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
