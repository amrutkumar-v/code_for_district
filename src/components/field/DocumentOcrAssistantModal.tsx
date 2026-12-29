import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getLocalTodayIso } from '../../lib/deploymentEngine';
import { maskSensitiveNumber } from '../../lib/documentUtils';
import {
  checkInspectionConsistency,
  type OcrExtractionResult,
  type OcrFieldExtraction,
} from '../../lib/ocrAssistant';
import { useAppStore } from '../../store';
import type {
  ConsistencyObservation,
  DocumentCheck,
  OcrFieldDecision,
  OcrReviewRecord,
  SupportedOcrDocType,
} from '../../types';
import { Badge, Button, Input, Modal } from '../ui';

export interface DocumentOcrAssistantModalProps {
  open: boolean;
  onClose: () => void;
  docType: SupportedOcrDocType;
  previewUrl: string | null;
  extraction: OcrExtractionResult | null;
  formVehicleNo: string;
  currentDocNumber: string;
  currentExpiryDate: string;
  otherDocs: Pick<DocumentCheck, 'type' | 'number' | 'expiryDate'>[];
  onScanAgain: () => void;
  onApply: (payload: {
    appliedDocNumber?: string;
    appliedExpiryDate?: string;
    appliedRemarksNote?: string;
    reviewRecord: OcrReviewRecord;
    observations: ConsistencyObservation[];
    attachSourceImage: boolean;
  }) => void;
}

interface FieldState {
  decision: OcrFieldDecision | 'pending';
  value: string;
  editing: boolean;
}

export function DocumentOcrAssistantModal({
  open,
  onClose,
  docType,
  previewUrl,
  extraction,
  formVehicleNo,
  currentDocNumber,
  currentExpiryDate,
  otherDocs,
  onScanAgain,
  onApply,
}: DocumentOcrAssistantModalProps) {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const [attachSourceImage, setAttachSourceImage] = useState(true);
  const [dismissedIds, setDismissedIds] = useState<Record<string, string>>({});
  const [dismissInputId, setDismissInputId] = useState<string | null>(null);
  const [dismissText, setDismissText] = useState('');

  const [fieldStates, setFieldStates] = useState<Record<string, FieldState>>({});

  // Sync per-field review state whenever a new extraction loads
  const initKey = extraction?.scannedAt ?? '';
  const activeFieldStates = useMemo(() => {
    if (!extraction) return {};
    const out: Record<string, FieldState> = {};
    for (const f of extraction.fields) {
      out[f.key] = fieldStates[f.key] ?? {
        decision: f.status === 'unavailable' ? 'manual' : 'pending',
        value: f.value,
        editing: false,
      };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initKey, fieldStates, extraction]);

  const extractedValuesForChecks = useMemo(() => {
    const map: Partial<Record<OcrFieldExtraction['key'], string>> = {};
    if (!extraction) return map;
    for (const f of extraction.fields) {
      const st = activeFieldStates[f.key];
      if (st?.decision === 'rejected') continue;
      map[f.key] = st?.value ?? f.value;
    }
    return map;
  }, [extraction, activeFieldStates]);

  const consistencyWarnings = useMemo(() => {
    if (!extraction) return [];
    return checkInspectionConsistency({
      docType,
      formVehicleNo,
      currentDocNumber,
      currentExpiryDate,
      extractedValues: extractedValuesForChecks,
      inspectionDateIso: getLocalTodayIso(),
      otherDocs,
    });
  }, [
    extraction,
    docType,
    formVehicleNo,
    currentDocNumber,
    currentExpiryDate,
    extractedValuesForChecks,
    otherDocs,
  ]);

  const updateField = (key: string, patch: Partial<FieldState>) => {
    setFieldStates((prev) => {
      const base = activeFieldStates[key] ?? { decision: 'pending', value: '', editing: false };
      return {
        ...prev,
        [key]: { ...base, ...patch },
      };
    });
  };

  const handleConfirmApply = () => {
    if (!extraction) return;

    const numState = activeFieldStates.documentNumber;
    const expState = activeFieldStates.expiryDate;
    const holderState = activeFieldStates.holderName;
    const issueState = activeFieldStates.issueDate;

    const appliedDocNumber =
      numState && (numState.decision === 'confirmed' || numState.decision === 'edited') && numState.value.trim()
        ? numState.value.trim()
        : undefined;
    const appliedExpiryDate =
      expState && (expState.decision === 'confirmed' || expState.decision === 'edited') && /^\d{4}-\d{2}-\d{2}$/.test(expState.value.trim())
        ? expState.value.trim()
        : undefined;

    const remarkParts: string[] = [];
    if (issueState && (issueState.decision === 'confirmed' || issueState.decision === 'edited') && issueState.value.trim()) {
      remarkParts.push(`Issue date (officer-confirmed OCR): ${issueState.value.trim()}`);
    }
    if (holderState && (holderState.decision === 'confirmed' || holderState.decision === 'edited') && holderState.value.trim()) {
      remarkParts.push(`Holder (officer-confirmed): ${holderState.value.trim()}`);
    }

    const nowIso = new Date().toISOString();
    const reviewer = currentUser?.id ?? 'system';

    const reviewRecord: OcrReviewRecord = {
      id: `ocr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      docType,
      scannedAt: extraction.scannedAt,
      reviewedAt: nowIso,
      reviewedBy: reviewer,
      assetMode: extraction.assetMode,
      engineConfidence: extraction.engineConfidence,
      confidenceNote: extraction.confidenceNote,
      verificationSource: 'officer_confirmed_local_ocr',
      fields: extraction.fields.map((f) => {
        const st = activeFieldStates[f.key];
        const decision: OcrFieldDecision =
          st?.decision === 'confirmed' || st?.decision === 'edited' || st?.decision === 'rejected'
            ? st.decision
            : 'manual';
        const isSensitive = f.key === 'documentNumber';
        return {
          field: f.key,
          extractedPreview: f.value
            ? isSensitive
              ? maskSensitiveNumber(f.value)
              : f.value
            : undefined,
          finalPreview:
            decision === 'rejected' || !st?.value.trim()
              ? undefined
              : isSensitive
                ? maskSensitiveNumber(st.value)
                : st.value.trim(),
          confidenceSource: f.confidenceSource,
          confidenceScore: f.confidenceScore,
          decision,
        };
      }),
    };

    const observations: ConsistencyObservation[] = consistencyWarnings.map((w) => {
      if (dismissedIds[w.id]) {
        return {
          ...w,
          status: 'dismissed',
          dismissalRemark: dismissedIds[w.id],
          reviewedBy: reviewer,
          reviewedAt: nowIso,
        };
      }
      return w;
    });

    onApply({
      appliedDocNumber,
      appliedExpiryDate,
      appliedRemarksNote: remarkParts.length > 0 ? remarkParts.join(' • ') : undefined,
      reviewRecord,
      observations,
      attachSourceImage,
    });
    setFieldStates({});
    setDismissedIds({});
    setDismissInputId(null);
    setDismissText('');
  };

  const renderConfidenceBadge = (f: OcrFieldExtraction) => {
    if (f.confidenceSource === 'unavailable' || f.confidenceScore === null) {
      return (
        <Badge variant="neutral" dot={false}>
          {t('ocr.confUnavailable')}
        </Badge>
      );
    }
    const labelPrefix =
      f.confidenceSource === 'word_level'
        ? 'Word'
        : f.confidenceSource === 'line_level'
          ? 'Line'
          : 'Doc estimate';
    const variant = f.confidenceScore >= 80 ? 'cleared' : 'amber';
    return (
      <Badge variant={variant} dot={false}>
        {labelPrefix}: {f.confidenceScore}%
      </Badge>
    );
  };

  const getCurrentFormValue = (key: OcrFieldExtraction['key']) => {
    if (key === 'vehicleNo') return formVehicleNo || '—';
    if (key === 'documentNumber') return currentDocNumber ? maskSensitiveNumber(currentDocNumber) : '—';
    if (key === 'expiryDate') return currentExpiryDate || '—';
    return '—';
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('ocr.assistantTitle')}
      description={t('ocr.assistantSub')}
      size="xl"
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onScanAgain}
          >
            {t('ocr.scanAgain')}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('ocr.enterManually')}
          </Button>
          <Button
            type="button"
            leftIcon={<CheckCircle2 className="h-4 w-4" />}
            onClick={handleConfirmApply}
          >
            {t('ocr.applyConfirmed')}
          </Button>
        </>
      }
    >
      {extraction && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>
              <strong>{t('ocr.localBadge')}:</strong> {extraction.confidenceNote}{' '}
              {t('ocr.noGovDb')}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4 items-start">
            {/* Source image preview */}
            <div className="space-y-2">
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-900">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Uploaded document source for local OCR review"
                    className="max-h-72 w-full object-contain"
                  />
                ) : (
                  <div className="p-6 text-center text-xs text-slate-300">No preview</div>
                )}
              </div>
              <label className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={attachSourceImage}
                  onChange={(e) => setAttachSourceImage(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-navy-800"
                />
                <span>Attach source image to this document row (SHA-256 local hash)</span>
              </label>
              {extraction.warnings.length > 0 && (
                <div className="space-y-1 rounded border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950">
                  {extraction.warnings.map((w, i) => (
                    <p key={i}>• {w}</p>
                  ))}
                </div>
              )}
            </div>

            {/* Per-field review controls */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-700">
                Review each field individually before applying (no value is silently auto-populated):
              </p>
              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                {extraction.fields.map((f) => {
                  const st = activeFieldStates[f.key] ?? {
                    decision: 'pending',
                    value: f.value,
                    editing: false,
                  };
                  const canApplyField = f.key !== 'documentCategory';
                  return (
                    <div key={f.key} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-navy-900">{f.label}</span>
                          {renderConfidenceBadge(f)}
                          {f.status === 'needs_review' && (
                            <Badge variant="amber" dot={false}>
                              {t('ocr.needsReview')}
                            </Badge>
                          )}
                          {f.status === 'unavailable' && (
                            <Badge variant="neutral" dot={false}>
                              {t('ocr.unavailable')}
                            </Badge>
                          )}
                          {st.decision === 'confirmed' && (
                            <Badge variant="cleared" dot={false}>Confirmed</Badge>
                          )}
                          {st.decision === 'edited' && (
                            <Badge variant="navy" dot={false}>Edited</Badge>
                          )}
                          {st.decision === 'rejected' && (
                            <Badge variant="red" dot={false}>Rejected</Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          Form: <span className="font-mono">{getCurrentFormValue(f.key)}</span>
                        </span>
                      </div>

                      {st.editing ? (
                        <div className="flex flex-col sm:flex-row gap-2 items-end">
                          <Input
                            label={`Edit ${f.label}`}
                            value={st.value}
                            type={f.key === 'expiryDate' || f.key === 'issueDate' ? 'text' : 'text'}
                            placeholder={f.key.includes('Date') ? 'YYYY-MM-DD' : 'Enter value'}
                            onChange={(e) => updateField(f.key, { value: e.target.value })}
                            wrapperClassName="flex-1"
                            className="min-h-[38px] font-mono text-xs"
                          />
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => updateField(f.key, { editing: false, decision: 'edited' })}
                          >
                            Save edit
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-mono text-xs text-slate-900">
                            {st.decision === 'rejected'
                              ? '(rejected)'
                              : st.value || '—'}
                          </p>
                          {canApplyField && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant={st.decision === 'confirmed' ? 'success' : 'secondary'}
                                leftIcon={<Check className="h-3 w-3" />}
                                disabled={!st.value.trim()}
                                onClick={() => updateField(f.key, { decision: 'confirmed' })}
                              >
                                Confirm
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                leftIcon={<Edit3 className="h-3 w-3" />}
                                onClick={() => updateField(f.key, { editing: true })}
                              >
                                Edit
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                leftIcon={<X className="h-3 w-3" />}
                                onClick={() => updateField(f.key, { decision: 'rejected', editing: false })}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      )}

                      {f.reason && (
                        <p className="text-[11px] text-slate-500">{f.reason}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Explainable Consistency Checks */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-900">
                <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                {t('ocr.consistencyTitle')} ({consistencyWarnings.length})
              </p>
              <span className="text-[11px] text-slate-600">
                {t('ocr.consistencyDisclaimer')}
              </span>
            </div>

            {consistencyWarnings.length === 0 ? (
              <p className="text-xs text-emerald-800">
                No inconsistencies flagged between extracted fields and current inspection values.
              </p>
            ) : (
              <ul className="space-y-2">
                {consistencyWarnings.map((w) => {
                  const dismissedRemark = dismissedIds[w.id];
                  return (
                    <li
                      key={w.id}
                      className={`rounded-md border p-2.5 text-xs space-y-1.5 ${
                        dismissedRemark
                          ? 'border-slate-200 bg-white text-slate-500'
                          : w.severity === 'warning'
                            ? 'border-amber-300 bg-amber-50/70 text-amber-950'
                            : 'border-slate-200 bg-white text-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold">{w.message}</p>
                          <p className="font-mono text-[11px] mt-0.5">
                            {w.comparedLeft} &nbsp;↔&nbsp; {w.comparedRight}
                          </p>
                          <p className="text-[11px] opacity-90 mt-0.5">{w.reason}</p>
                          {dismissedRemark && (
                            <p className="text-[11px] italic mt-1">
                              Dismissed: {dismissedRemark}
                            </p>
                          )}
                        </div>
                        {!dismissedRemark && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setDismissInputId(w.id);
                              setDismissText('');
                            }}
                          >
                            Dismiss
                          </Button>
                        )}
                      </div>
                      {dismissInputId === w.id && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <Input
                            label="Officer dismissal remark"
                            placeholder="e.g. Verified physical document directly"
                            value={dismissText}
                            onChange={(e) => setDismissText(e.target.value)}
                            wrapperClassName="flex-1"
                            className="min-h-[36px] text-xs"
                          />
                          <div className="flex items-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                if (!dismissText.trim()) return;
                                setDismissedIds((prev) => ({
                                  ...prev,
                                  [w.id]: dismissText.trim(),
                                }));
                                setDismissInputId(null);
                                setDismissText('');
                              }}
                            >
                              Save
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setDismissInputId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
