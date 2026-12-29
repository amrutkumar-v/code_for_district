import React, { useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Loader2,
  Plus,
  ScanText,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  findDuplicateEvidenceInScope,
  formatShortHash,
} from '../../lib/evidenceIntegrity';
import {
  deleteMediaFile,
  formatFileSize,
  saveMediaFile,
  validateDocumentFile,
} from '../../lib/mediaDb';
import { runLocalOcr, type OcrExtractionResult } from '../../lib/ocrAssistant';
import { useAppStore } from '../../store';
import {
  DOCUMENT_VERIFICATION_STATUSES,
  RELEVANT_DOCUMENT_TYPES,
  type ConsistencyObservation,
  type DocumentStatus,
  type DocumentType,
  type OcrReviewRecord,
  type SupportedOcrDocType,
} from '../../types';
import { Badge, Button, Input, Select, type BadgeVariant } from '../ui';
import { DocumentOcrAssistantModal } from './DocumentOcrAssistantModal';

export interface DocumentAttachmentPreview {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  sha256?: string;
  duplicateOfMediaId?: string;
  duplicateOfRef?: string;
}

export interface DocumentDraftRow {
  localId: string;
  type: DocumentType;
  number: string;
  expiryDate: string;
  status: DocumentStatus;
  remarks: string;
  notRequiredReason?: string;
  attachments: DocumentAttachmentPreview[];
}

const STATUS_BADGE_VARIANT: Record<DocumentStatus, BadgeVariant> = {
  not_checked: 'neutral',
  not_required: 'neutral',
  verified: 'cleared',
  missing: 'amber',
  expired: 'amber',
  inconsistent: 'red',
  mismatch: 'red',
  not_applicable: 'neutral',
};

export interface RelevantDocumentsPanelProps {
  rows: DocumentDraftRow[];
  onChange: React.Dispatch<React.SetStateAction<DocumentDraftRow[]>>;
  createTrackedObjectUrl: (blob: Blob) => string;
  revokeTrackedObjectUrl: (url: string) => void;
  onUploadingChange?: (uploading: boolean) => void;
  formVehicleNo?: string;
  onOcrReviewRecorded?: (review: OcrReviewRecord, observations: ConsistencyObservation[]) => void;
}

const OCR_SUPPORTED_TYPES: Partial<Record<DocumentType, SupportedOcrDocType>> = {
  rc: 'rc',
  licence: 'licence',
  insurance: 'insurance',
  permit: 'permit',
};

function makeLocalId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `docrow-${crypto.randomUUID().slice(0, 8)}`
    : `docrow-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Compact, collapsed-by-default Relevant Document Verification panel for /inspect (Module 3).
 *
 * Operational rules:
 * - Optional and non-blocking: missing or expired routine vehicle documents never
 *   obstruct election inspection submission or automatically create violations.
 * - Defaults strictly to `not_checked`; never auto-marks documents as verified.
 * - Reuses existing mediaDb + Web Crypto SHA-256 architecture for optional attachments.
 */
export function RelevantDocumentsPanel({
  rows,
  onChange,
  createTrackedObjectUrl,
  revokeTrackedObjectUrl,
  onUploadingChange,
  formVehicleNo = '',
  onOcrReviewRecorded,
}: RelevantDocumentsPanelProps) {
  const { t, docTypeLabel, docStatusLabel } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const evidenceRecords = useAppStore((s) => s.evidenceRecords);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);

  // Strictly collapsed by default so primary election inspection workflow stays fast.
  const [expanded, setExpanded] = useState(false);
  const [addType, setAddType] = useState<DocumentType>('licence');
  const [uploadingRowId, setUploadingRowId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [ocrScanningRowId, setOcrScanningRowId] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState<{ pct: number; stage: string }>({ pct: 0, stage: '' });
  const [ocrModalState, setOcrModalState] = useState<{
    row: DocumentDraftRow;
    docType: SupportedOcrDocType;
    file: File;
    previewUrl: string;
    extraction: OcrExtractionResult;
  } | null>(null);
  const ocrInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const handleScanDocumentOcr = async (
    row: DocumentDraftRow,
    docType: SupportedOcrDocType,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|bmp)$/i.test(file.name)) {
      setRowErrors((prev) => ({
        ...prev,
        [row.localId]: 'OCR supports image files (JPG, PNG, WebP). PDFs can still be attached directly below.',
      }));
      return;
    }

    setOcrScanningRowId(row.localId);
    setOcrProgress({ pct: 5, stage: 'Preparing document locally...' });
    setRowErrors((prev) => ({ ...prev, [row.localId]: '' }));
    const previewUrl = createTrackedObjectUrl(file);
    try {
      const { extraction } = await runLocalOcr(file, {
        docType,
        onProgress: (pct, stage) => setOcrProgress({ pct, stage }),
      });
      setOcrModalState({ row, docType, file, previewUrl, extraction });
    } catch (err) {
      revokeTrackedObjectUrl(previewUrl);
      setRowErrors((prev) => ({
        ...prev,
        [row.localId]:
          err instanceof Error
            ? `${err.message} Manual entry remains available.`
            : 'Document OCR failed. Manual entry remains available.',
      }));
    } finally {
      setOcrScanningRowId(null);
      setOcrProgress({ pct: 0, stage: '' });
    }
  };

  const handleApplyOcrModal = async (payload: {
    appliedDocNumber?: string;
    appliedExpiryDate?: string;
    appliedRemarksNote?: string;
    reviewRecord: OcrReviewRecord;
    observations: ConsistencyObservation[];
    attachSourceImage: boolean;
  }) => {
    if (!ocrModalState) return;
    const targetRowId = ocrModalState.row.localId;
    const sourceFile = ocrModalState.file;
    let attachedPreview: DocumentAttachmentPreview | null = null;
    if (payload.attachSourceImage) {
      try {
        const saved = await saveMediaFile(sourceFile, 'document');
        const scopeCheckPostId =
          currentUser?.role === 'officer' ? currentUser.checkPostId : undefined;
        const dup = saved.sha256
          ? findDuplicateEvidenceInScope({
              sha256: saved.sha256,
              excludeMediaId: saved.id,
              evidenceRecords,
              inspections,
              incidents,
              scopeCheckPostId,
            })
          : null;
        attachedPreview = {
          id: saved.id,
          name: saved.name,
          mimeType: saved.mimeType,
          size: saved.size,
          url: createTrackedObjectUrl(saved.blob),
          sha256: saved.sha256,
          duplicateOfMediaId: dup?.existing.mediaId,
          duplicateOfRef: dup?.matchRef,
        };
      } catch {
        // Non-fatal: still apply confirmed text fields.
      }
    }

    onChange((prev) =>
      prev.map((r) => {
        if (r.localId !== targetRowId) return r;
        const nextRemarks = payload.appliedRemarksNote
          ? [r.remarks.trim(), payload.appliedRemarksNote].filter(Boolean).join(' | ')
          : r.remarks;
        return {
          ...r,
          number: payload.appliedDocNumber ?? r.number,
          expiryDate: payload.appliedExpiryDate ?? r.expiryDate,
          remarks: nextRemarks,
          attachments: attachedPreview ? [...r.attachments, attachedPreview] : r.attachments,
        };
      })
    );

    const reviewWithMedia: OcrReviewRecord = attachedPreview
      ? { ...payload.reviewRecord, mediaId: attachedPreview.id }
      : payload.reviewRecord;
    onOcrReviewRecorded?.(reviewWithMedia, payload.observations);
    revokeTrackedObjectUrl(ocrModalState.previewUrl);
    setOcrModalState(null);
  };

  const setUploading = (id: string | null) => {
    setUploadingRowId(id);
    onUploadingChange?.(Boolean(id));
  };

  const handleAddRow = () => {
    onChange((prev) => [
      ...prev,
      {
        localId: makeLocalId(),
        type: addType,
        number: '',
        expiryDate: '',
        status: 'not_checked', // Default strictly to Not Checked
        remarks: '',
        attachments: [],
      },
    ]);
    setExpanded(true);
  };

  const handleUpdateRow = <K extends keyof DocumentDraftRow>(
    localId: string,
    field: K,
    value: DocumentDraftRow[K]
  ) => {
    onChange((prev) =>
      prev.map((r) => (r.localId === localId ? { ...r, [field]: value } : r))
    );
  };

  const handleRemoveRow = async (row: DocumentDraftRow) => {
    for (const att of row.attachments) {
      revokeTrackedObjectUrl(att.url);
      await deleteMediaFile(att.id).catch(() => {
        // Ignore cleanup failures.
      });
    }
    onChange((prev) => prev.filter((r) => r.localId !== row.localId));
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[row.localId];
      return next;
    });
  };

  const handleAttachFiles = async (
    row: DocumentDraftRow,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setUploading(row.localId);
    setRowErrors((prev) => ({ ...prev, [row.localId]: '' }));

    const errors: string[] = [];
    const saved: DocumentAttachmentPreview[] = [];
    const scopeCheckPostId =
      currentUser?.role === 'officer' ? currentUser.checkPostId : undefined;

    for (const file of files) {
      const errMsg = validateDocumentFile(file);
      if (errMsg) {
        errors.push(errMsg);
        continue;
      }
      try {
        const record = await saveMediaFile(file, 'document');
        const dup = record.sha256
          ? findDuplicateEvidenceInScope({
              sha256: record.sha256,
              excludeMediaId: record.id,
              evidenceRecords,
              inspections,
              incidents,
              scopeCheckPostId,
            })
          : null;
        saved.push({
          id: record.id,
          name: record.name,
          mimeType: record.mimeType,
          size: record.size,
          url: createTrackedObjectUrl(record.blob),
          sha256: record.sha256,
          duplicateOfMediaId: dup?.existing.mediaId,
          duplicateOfRef: dup?.matchRef,
        });
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : `Failed to save "${file.name}".`
        );
      }
    }

    if (saved.length > 0) {
      onChange((prev) =>
        prev.map((r) =>
          r.localId === row.localId
            ? { ...r, attachments: [...r.attachments, ...saved] }
            : r
        )
      );
    }
    if (errors.length > 0) {
      setRowErrors((prev) => ({ ...prev, [row.localId]: errors.join(' ') }));
    }
    setUploading(null);
  };

  const handleRemoveAttachment = async (
    row: DocumentDraftRow,
    att: DocumentAttachmentPreview
  ) => {
    revokeTrackedObjectUrl(att.url);
    await deleteMediaFile(att.id).catch(() => {});
    onChange((prev) =>
      prev.map((r) =>
        r.localId === row.localId
          ? { ...r, attachments: r.attachments.filter((a) => a.id !== att.id) }
          : r
      )
    );
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-100/80 rounded-lg"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <FileCheck2 className="h-4 w-4 shrink-0 text-navy-700" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-navy-900">
                {t('doc.panelTitle')}
              </span>
              <Badge variant="neutral" dot={false}>
                {t('doc.optionalBadge')}
              </Badge>
              <Badge variant={rows.length > 0 ? 'navy' : 'neutral'} dot={false}>
                {rows.length > 0
                  ? t('doc.recordedBadge', { count: rows.length })
                  : t('doc.defaultStatusBadge')}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              {t('doc.panelSubtitle')}
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-slate-200 bg-white p-4 rounded-b-lg">
          {/* Operational & no-government-DB disclaimers */}
          <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950">
            <p className="flex items-start gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
              <span>{t('doc.disclaimer')}</span>
            </p>
            <p className="pl-6 text-[11px] text-amber-900">{t('doc.noGovDisclaimer')}</p>
            <p className="pl-6 text-[11px] text-slate-700">{t('doc.privacyNote')}</p>
          </div>

          {/* Add row bar */}
          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
            <Select
              label={t('doc.typeLabel')}
              value={addType}
              onChange={(e) => setAddType(e.target.value as DocumentType)}
              wrapperClassName="sm:w-72"
              className="min-h-[44px]"
              options={RELEVANT_DOCUMENT_TYPES.map((dt) => ({
                value: dt,
                label: docTypeLabel(dt),
              }))}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[44px]"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={handleAddRow}
            >
              {t('doc.addBtn')}
            </Button>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-center text-xs text-slate-600">
              {t('doc.emptyPanel')}
            </p>
          ) : (
            <ul className="space-y-3">
              {rows.map((row) => {
                const isUploading = uploadingRowId === row.localId;
                return (
                  <li
                    key={row.localId}
                    className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-navy-900">
                          {docTypeLabel(row.type)}
                        </span>
                        <Badge variant={STATUS_BADGE_VARIANT[row.status]}>
                          {docStatusLabel(row.status)}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-700 hover:bg-red-50 hover:text-red-800"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => void handleRemoveRow(row)}
                        aria-label={`${t('doc.removeBtn')}: ${docTypeLabel(row.type)}`}
                      >
                        {t('doc.removeBtn')}
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <Select
                        label={t('doc.typeLabel')}
                        value={row.type}
                        onChange={(e) =>
                          handleUpdateRow(row.localId, 'type', e.target.value as DocumentType)
                        }
                        className="min-h-[44px]"
                        options={RELEVANT_DOCUMENT_TYPES.map((dt) => ({
                          value: dt,
                          label: docTypeLabel(dt),
                        }))}
                      />
                      <Select
                        label={t('doc.statusLabel')}
                        value={row.status === 'mismatch' ? 'inconsistent' : row.status}
                        onChange={(e) =>
                          handleUpdateRow(row.localId, 'status', e.target.value as DocumentStatus)
                        }
                        className="min-h-[44px]"
                        options={DOCUMENT_VERIFICATION_STATUSES.map((st) => ({
                          value: st,
                          label: docStatusLabel(st),
                        }))}
                      />
                      <Input
                        label={t('doc.numberLabel')}
                        placeholder={t('doc.numberPlaceholder')}
                        value={row.number}
                        onChange={(e) =>
                          handleUpdateRow(row.localId, 'number', e.target.value)
                        }
                        className="min-h-[44px]"
                      />
                      <Input
                        label={t('doc.expiryLabel')}
                        type="date"
                        value={row.expiryDate}
                        onChange={(e) =>
                          handleUpdateRow(row.localId, 'expiryDate', e.target.value)
                        }
                        className="min-h-[44px]"
                      />
                    </div>

                    <Input
                      label={t('doc.remarksLabel')}
                      placeholder={t('doc.remarksPlaceholder')}
                      value={row.remarks}
                      onChange={(e) =>
                        handleUpdateRow(row.localId, 'remarks', e.target.value)
                      }
                      className="min-h-[44px]"
                    />

                    {row.status === 'not_required' && (
                      <Input
                        label={t('quick.notRequiredReasonLabel')}
                        placeholder={t('quick.notRequiredReasonPlaceholder')}
                        value={row.notRequiredReason ?? ''}
                        onChange={(e) =>
                          handleUpdateRow(row.localId, 'notRequiredReason', e.target.value)
                        }
                        className="min-h-[40px]"
                      />
                    )}

                    {/* Optional local OCR + photo/PDF evidence attachment (SHA-256 hashed via mediaDb) */}
                    <div className="space-y-2 border-t border-slate-200 pt-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-600">{t('doc.attachHint')}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          {OCR_SUPPORTED_TYPES[row.type] && (
                            <>
                              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-navy-200 bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-navy-100">
                                {ocrScanningRowId === row.localId ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-navy-700" aria-hidden="true" />
                                ) : (
                                  <Camera className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                                )}
                                {ocrScanningRowId === row.localId
                                  ? `${ocrProgress.pct}%`
                                  : t('ocr.scanDocBtn')}
                                <input
                                  type="file"
                                  accept="image/*"
                                  capture="environment"
                                  className="sr-only"
                                  disabled={ocrScanningRowId === row.localId}
                                  onChange={(e) =>
                                    void handleScanDocumentOcr(
                                      row,
                                      OCR_SUPPORTED_TYPES[row.type]!,
                                      e
                                    )
                                  }
                                />
                              </label>
                              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-navy-200 bg-white px-3 py-1.5 text-xs font-medium text-navy-900 hover:bg-navy-50">
                                <ScanText className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                                {t('ocr.uploadDocScanBtn')}
                                <input
                                  ref={(el) => {
                                    ocrInputRefs.current[row.localId] = el;
                                  }}
                                  type="file"
                                  accept="image/*"
                                  className="sr-only"
                                  disabled={ocrScanningRowId === row.localId}
                                  onChange={(e) =>
                                    void handleScanDocumentOcr(
                                      row,
                                      OCR_SUPPORTED_TYPES[row.type]!,
                                      e
                                    )
                                  }
                                />
                              </label>
                            </>
                          )}
                          <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
                            <Upload className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                            {isUploading ? t('doc.attaching') : t('doc.attachBtn')}
                            <input
                              type="file"
                              accept="image/*,application/pdf,.pdf"
                              multiple
                              className="sr-only"
                              disabled={isUploading}
                              onChange={(e) => void handleAttachFiles(row, e)}
                            />
                          </label>
                        </div>
                      </div>
                      {ocrScanningRowId === row.localId && (
                        <p className="text-[11px] text-navy-800">
                          {ocrProgress.stage} ({ocrProgress.pct}%) — local browser WASM processing
                        </p>
                      )}

                      {rowErrors[row.localId] && (
                        <p role="alert" className="text-xs font-medium text-red-700">
                          {rowErrors[row.localId]}
                        </p>
                      )}

                      {row.attachments.length > 0 && (
                        <ul className="space-y-1.5">
                          {row.attachments.map((att) => (
                            <li
                              key={att.id}
                              className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <a
                                  href={att.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block truncate font-medium text-navy-900 underline underline-offset-2"
                                >
                                  {att.name}
                                </a>
                                <p className="text-[10.5px] text-slate-500">
                                  {formatFileSize(att.size)}
                                  {att.sha256 ? ` • SHA-256: ${formatShortHash(att.sha256, 8)}` : ''}
                                </p>
                                {att.duplicateOfRef && (
                                  <p className="text-[10.5px] font-semibold text-amber-800">
                                    {t('inspect.duplicateAttachmentAlert', {
                                      ref: att.duplicateOfRef,
                                    })}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleRemoveAttachment(row, att)}
                                aria-label={`Remove ${att.name}`}
                                className="min-h-[32px] min-w-[32px] inline-flex shrink-0 cursor-pointer items-center justify-center rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <DocumentOcrAssistantModal
        open={Boolean(ocrModalState)}
        onClose={() => {
          if (ocrModalState) revokeTrackedObjectUrl(ocrModalState.previewUrl);
          setOcrModalState(null);
        }}
        docType={ocrModalState?.docType ?? 'licence'}
        previewUrl={ocrModalState?.previewUrl ?? null}
        extraction={ocrModalState?.extraction ?? null}
        formVehicleNo={formVehicleNo}
        currentDocNumber={ocrModalState?.row.number ?? ''}
        currentExpiryDate={ocrModalState?.row.expiryDate ?? ''}
        otherDocs={rows
          .filter((r) => r.localId !== ocrModalState?.row.localId)
          .map((r) => ({ type: r.type, number: r.number, expiryDate: r.expiryDate }))}
        onScanAgain={() => {
          const rowId = ocrModalState?.row.localId;
          if (ocrModalState) revokeTrackedObjectUrl(ocrModalState.previewUrl);
          setOcrModalState(null);
          if (rowId) ocrInputRefs.current[rowId]?.click();
        }}
        onApply={(payload) => void handleApplyOcrModal(payload)}
      />
    </div>
  );
}
