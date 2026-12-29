import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FileText,
  Image as ImageIcon,
  ShieldAlert,
  Upload,
  Video,
} from 'lucide-react';
import { ENV_CONFIG } from '../../config/env';
import { useI18n } from '../../i18n';
import {
  INCIDENT_CATEGORIES,
  QUICK_FINDING_OPTIONS,
  VEHICLE_TYPES,
  type CashCheckStatus,
  type CheckPost,
  type DocumentType,
  type IncidentCategory,
  type QuickFindingCode,
  type VehicleType,
} from '../../types';
import { Badge, Button, Card, Input, Select } from '../ui';
import { formatFileSize } from '../../lib/mediaDb';
import type { DocumentDraftRow } from './RelevantDocumentsPanel';

const QUICK_DOC_TYPES: DocumentType[] = ['rc', 'licence', 'insurance', 'goods_transport'];

export interface QuickMediaSummary {
  photosCount: number;
  hasVideo: boolean;
  pdfCount: number;
}

export interface QuickInspectionViewProps {
  // Stage 1
  vehicleNo: string;
  onVehicleNoChange: (v: string) => void;
  allowNonStandardPlate: boolean;
  onAllowNonStandardPlateChange: (v: boolean) => void;
  vehicleType: VehicleType;
  onVehicleTypeChange: (v: VehicleType) => void;
  plateOcrSlot: React.ReactNode;
  journeyAlertSlot: React.ReactNode;
  vehicleHistorySlot: React.ReactNode;
  hasJourneyWarning: boolean;

  // Stage 2
  quickFindings: QuickFindingCode[];
  onToggleQuickFinding: (code: QuickFindingCode) => void;
  quickFindingsNote: string;
  onQuickFindingsNoteChange: (v: string) => void;

  // Stage 3
  cashCheckStatus: CashCheckStatus;
  onCashCheckStatusChange: (status: CashCheckStatus) => void;
  cashAmount: string;
  onCashAmountChange: (v: string) => void;
  cashPurpose: string;
  onCashPurposeChange: (v: string) => void;
  cashNote: string;
  onCashNoteChange: (v: string) => void;

  // Stage 4 — Documents & Evidence (reuses parent state & handlers)
  docRows: DocumentDraftRow[];
  onSetQuickDocStatus: (type: DocumentType, status: 'not_checked' | 'not_required' | 'verified') => void;
  onSetQuickDocReason: (type: DocumentType, reason: string) => void;
  onAddVehiclePhotos: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onAddPdfFiles: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onAddVideoFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  photoUploading: boolean;
  pdfUploading: boolean;
  videoUploading: boolean;
  mediaSummary: QuickMediaSummary;
  mediaDetails: { photos: { id: string; name: string; size: number }[]; pdfs: { id: string; name: string; size: number }[]; videoName?: string };
  relevantDocsSlot: React.ReactNode;

  // Expandable Add Details
  make: string;
  onMakeChange: (v: string) => void;
  driverName: string;
  onDriverNameChange: (v: string) => void;
  driverPhone: string;
  onDriverPhoneChange: (v: string) => void;
  purpose: string;
  onPurposeChange: (v: string) => void;
  journeyOrigin: string;
  onJourneyOriginChange: (v: string) => void;
  destination: string;
  onDestinationChange: (v: string) => void;
  expectedNextCheckpostId: string;
  onExpectedNextCheckpostIdChange: (v: string) => void;
  checkPosts: CheckPost[];
  currentCheckPostId: string;
  remarks: string;
  onRemarksChange: (v: string) => void;
  passengerCount: number;
  onSwitchToDetailed: () => void;

  // Stage 5 — Decision & Confirmation
  decision: 'clear' | 'problem' | null;
  onDecisionChange: (d: 'clear' | 'problem') => void;
  selectedIssues: IncidentCategory[];
  onToggleIssue: (issue: IncidentCategory) => void;
  issueDescription: string;
  onIssueDescriptionChange: (v: string) => void;
  quickConfirmed: boolean;
  onQuickConfirmedChange: (v: boolean) => void;
  formErrors: Record<string, string>;
  draftSavedAt: string | null;
  isSubmitting: boolean;
  activeUploadInProgress: boolean;
  onReset: () => void;
}

export function QuickInspectionView(props: QuickInspectionViewProps) {
  const { t, docTypeLabel } = useI18n();
  const [detailsOpen, setDetailsOpen] = useState(false);

  const stage1Done = Boolean(props.vehicleNo.trim());
  const stage2Done = props.quickFindings.length > 0;
  const stage3Done =
    props.cashCheckStatus === 'not_checked' ||
    props.cashCheckStatus === 'checked_none' ||
    (props.cashCheckStatus === 'cash_found' &&
      props.cashAmount.trim() !== '' &&
      Number(props.cashAmount) > 0);
  const stage4HasData =
    props.mediaSummary.photosCount > 0 ||
    props.mediaSummary.pdfCount > 0 ||
    props.mediaSummary.hasVideo ||
    props.docRows.some((d) => d.status !== 'not_checked');
  const stage5Done = Boolean(props.decision) && props.quickConfirmed;

  const stages = [
    { id: 'q-stage-1', label: t('quick.stage1.short'), done: stage1Done, required: true },
    { id: 'q-stage-2', label: t('quick.stage2.short'), done: stage2Done, required: false },
    { id: 'q-stage-3', label: t('quick.stage3.short'), done: stage3Done, required: true },
    { id: 'q-stage-4', label: t('quick.stage4.short'), done: stage4HasData, required: false },
    { id: 'q-stage-5', label: t('quick.stage5.short'), done: stage5Done, required: true },
  ];

  const completedCount = stages.filter((s) => s.done).length;
  const firstIncompleteId = stages.find((s) => s.required && !s.done)?.id ?? 'q-stage-5';
  const scrollToStage = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const quickDocRow = (type: DocumentType) =>
    props.docRows.find((r) => r.type === type);

  const cashSummaryText =
    props.cashCheckStatus === 'not_checked'
      ? t('quick.cash.not_checked')
      : props.cashCheckStatus === 'checked_none'
        ? t('quick.cash.checked_none')
        : props.cashAmount.trim()
          ? `₹${Number(props.cashAmount).toLocaleString('en-IN')}`
          : t('quick.cash.amountMissing');

  const unprovidedItems: string[] = [];
  if (!props.driverName.trim()) unprovidedItems.push(t('quick.opt.driver'));
  if (!props.make.trim()) unprovidedItems.push(t('quick.opt.make'));
  if (!props.purpose.trim()) unprovidedItems.push(t('quick.opt.purpose'));
  if (!props.destination.trim()) unprovidedItems.push(t('quick.opt.destination'));
  if (props.cashCheckStatus === 'not_checked') unprovidedItems.push(t('quick.cash.not_checked'));
  if (!props.docRows.some((d) => d.status !== 'not_checked')) unprovidedItems.push(t('quick.opt.docs'));

  return (
    <div className="space-y-4">
      {/* Compact Progress Strip (5 Stages) */}
      <div className="sticky top-[56px] z-20 -mx-1 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-navy-900">
              {t('quick.progressLabel', { done: completedCount, total: 5 })}
            </span>
            <Badge variant="neutral" dot={false}>
              {t('quick.targetNote')}
            </Badge>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-600">
            {props.draftSavedAt && (
              <span className="text-emerald-700 font-medium">{t('quick.draftSaved')}</span>
            )}
            {firstIncompleteId !== 'q-stage-5' && (
              <button
                type="button"
                onClick={() => scrollToStage(firstIncompleteId)}
                className="cursor-pointer font-semibold text-navy-800 underline underline-offset-2"
              >
                {t('quick.jumpIncomplete')}
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-5 gap-1 sm:gap-1.5">
          {stages.map((st, idx) => (
            <button
              key={st.id}
              type="button"
              onClick={() => scrollToStage(st.id)}
              className={`cursor-pointer rounded-md border px-1 py-1.5 sm:px-2 text-left transition-colors min-w-0 overflow-hidden ${
                st.done
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                  : st.required
                    ? 'border-navy-200 bg-navy-50/60 text-navy-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              <span className="block truncate text-[9.5px] sm:text-[10px] font-bold">
                {idx + 1}. {st.label}
                {st.required ? ' *' : ''}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Stage 1 — Vehicle Identification */}
      <Card
        id="q-stage-1"
        title={`1. ${t('quick.stage1.title')}`}
        subtitle={t('quick.stage1.sub')}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label={`${t('quick.vehicleNoLabel')} *`}
              placeholder="e.g. KA-14-MC-4821"
              value={props.vehicleNo}
              onChange={(e) => props.onVehicleNoChange(e.target.value.toUpperCase())}
              error={props.formErrors.vehicleNo}
              className="min-h-[48px] font-mono text-base font-semibold uppercase"
            />
            <Select
              label={t('quick.vehicleTypeLabel')}
              value={props.vehicleType}
              onChange={(e) => props.onVehicleTypeChange(e.target.value as VehicleType)}
              className="min-h-[48px]"
              options={VEHICLE_TYPES.map((vt) => ({ value: vt, label: vt }))}
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={props.allowNonStandardPlate}
              onChange={(e) => props.onAllowNonStandardPlateChange(e.target.checked)}
              className="h-4 w-4 accent-navy-800"
            />
            <span>{t('quick.nonStandardPlate')}</span>
          </label>

          {props.plateOcrSlot}
          {props.journeyAlertSlot}
          {props.vehicleHistorySlot}
        </div>
      </Card>

      {/* Stage 2 — Inspection Findings (Multi-select, Nothing found mutually exclusive) */}
      <Card
        id="q-stage-2"
        title={`2. ${t('quick.stage2.title')}`}
        subtitle={t('quick.stage2.sub')}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {QUICK_FINDING_OPTIONS.map((opt) => {
              const selected = props.quickFindings.includes(opt.code);
              const isNothing = opt.code === 'nothing_found';
              return (
                <button
                  key={opt.code}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => props.onToggleQuickFinding(opt.code)}
                  className={`min-h-[46px] cursor-pointer rounded-lg border-2 px-3 py-2 text-xs font-semibold transition-colors ${
                    selected
                      ? isNothing
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : 'border-navy-800 bg-navy-900 text-white'
                      : 'border-slate-200 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50'
                  }`}
                >
                  {t(`quick.finding.${opt.code}` as const)}
                </button>
              );
            })}
          </div>
          <Input
            label={t('quick.findingsNoteLabel')}
            placeholder={t('quick.findingsNotePlaceholder')}
            value={props.quickFindingsNote}
            onChange={(e) => props.onQuickFindingsNoteChange(e.target.value)}
            className="min-h-[42px]"
          />
          <p className="text-[11px] text-slate-600">{t('quick.findingsDisclaimer')}</p>
        </div>
      </Card>

      {/* Stage 3 — Cash Declaration (Explicit 3 states) */}
      <Card
        id="q-stage-3"
        title={`3. ${t('quick.stage3.title')}`}
        subtitle={t('quick.stage3.sub')}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(['not_checked', 'checked_none', 'cash_found'] as CashCheckStatus[]).map((st) => {
              const active = props.cashCheckStatus === st;
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  onClick={() => props.onCashCheckStatusChange(st)}
                  className={`min-h-[50px] cursor-pointer rounded-lg border-2 px-3 py-2 text-xs font-semibold text-left transition-colors ${
                    active
                      ? st === 'cash_found'
                        ? 'border-amber-700 bg-amber-50 text-amber-950 ring-2 ring-amber-200'
                        : st === 'checked_none'
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-950 ring-2 ring-emerald-200'
                          : 'border-navy-800 bg-navy-50 text-navy-950 ring-2 ring-navy-200'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t(`quick.cash.${st}` as const)}
                </button>
              );
            })}
          </div>

          {props.cashCheckStatus === 'not_checked' && (
            <p className="text-[11px] text-slate-600">
              {t('quick.cash.notCheckedHint')}
            </p>
          )}

          {props.cashCheckStatus === 'cash_found' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
              <Input
                label={t('quick.cash.amountLabel')}
                type="number"
                min="1"
                step="1"
                required
                placeholder="e.g. 50000"
                value={props.cashAmount}
                onChange={(e) => props.onCashAmountChange(e.target.value)}
                error={props.formErrors.cashAmount}
                className="min-h-[44px]"
              />
              <Input
                label={t('quick.cash.purposeLabel')}
                placeholder="e.g. Business proceeds"
                value={props.cashPurpose}
                onChange={(e) => props.onCashPurposeChange(e.target.value)}
                className="min-h-[44px]"
              />
              <Input
                label={t('quick.cash.noteLabel')}
                placeholder="Optional note"
                value={props.cashNote}
                onChange={(e) => props.onCashNoteChange(e.target.value)}
                className="min-h-[44px]"
              />
            </div>
          )}

          <p className="text-[11px] text-slate-500">{t('quick.cash.distinctionNote')}</p>
        </div>
      </Card>

      {/* Stage 4 — Optional Documents & Evidence */}
      <Card
        id="q-stage-4"
        title={`4. ${t('quick.stage4.title')}`}
        subtitle={t('quick.stage4.sub')}
      >
        <div className="space-y-4">
          {/* Quick 4-document status rows */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {QUICK_DOC_TYPES.map((dt) => {
              const row = quickDocRow(dt);
              const status = row?.status ?? 'not_checked';
              return (
                <div
                  key={dt}
                  className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-navy-900">{docTypeLabel(dt)}</span>
                    <div className="flex flex-wrap gap-1">
                      {(['not_checked', 'not_required', 'verified'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => props.onSetQuickDocStatus(dt, s)}
                          className={`cursor-pointer rounded border px-2 py-1 text-[10.5px] font-medium ${
                            status === s
                              ? s === 'verified'
                                ? 'border-emerald-700 bg-emerald-600 text-white'
                                : 'border-navy-800 bg-navy-900 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {t(`quick.docChip.${s}` as const)}
                        </button>
                      ))}
                    </div>
                  </div>
                  {status === 'not_required' && (
                    <Input
                      label={
                        ENV_CONFIG.requireNotRequiredDocReason
                          ? `${t('quick.notRequiredReasonLabel')} *`
                          : t('quick.notRequiredReasonLabel')
                      }
                      placeholder={t('quick.notRequiredReasonPlaceholder')}
                      value={row?.notRequiredReason ?? ''}
                      onChange={(e) => props.onSetQuickDocReason(dt, e.target.value)}
                      error={props.formErrors[`docReason_${dt}`]}
                      className="min-h-[36px] text-xs"
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Compact evidence upload triggers (reuse existing handlers + SHA-256) */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-navy-900 hover:bg-slate-50">
              <ImageIcon className="h-4 w-4 text-navy-700" aria-hidden="true" />
              {props.photoUploading ? 'Saving…' : `${t('quick.addPhoto')} (${props.mediaSummary.photosCount})`}
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                disabled={props.photoUploading}
                onChange={props.onAddVehiclePhotos}
              />
            </label>
            <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-navy-900 hover:bg-slate-50">
              <FileText className="h-4 w-4 text-navy-700" aria-hidden="true" />
              {props.pdfUploading ? 'Saving…' : `${t('quick.addPdf')} (${props.mediaSummary.pdfCount})`}
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                disabled={props.pdfUploading}
                onChange={props.onAddPdfFiles}
              />
            </label>
            <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-navy-900 hover:bg-slate-50">
              <Video className="h-4 w-4 text-navy-700" aria-hidden="true" />
              {props.videoUploading ? 'Checking…' : `${t('quick.addVideo')} (${props.mediaSummary.hasVideo ? '1/1' : '0/1'})`}
              <input
                type="file"
                accept="video/*"
                className="sr-only"
                disabled={props.videoUploading}
                onChange={props.onAddVideoFile}
              />
            </label>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              SHA-256 local hash
            </span>
          </div>

          {(props.mediaDetails.photos.length > 0 || props.mediaDetails.pdfs.length > 0 || props.mediaDetails.videoName) && (
            <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-700">
              {props.mediaDetails.photos.map((p) => (
                <Badge key={p.id} variant="neutral" dot={false}>
                  {p.name} ({formatFileSize(p.size)})
                </Badge>
              ))}
              {props.mediaDetails.pdfs.map((p) => (
                <Badge key={p.id} variant="neutral" dot={false}>
                  {p.name} ({formatFileSize(p.size)})
                </Badge>
              ))}
              {props.mediaDetails.videoName && (
                <Badge variant="neutral" dot={false}>
                  {props.mediaDetails.videoName}
                </Badge>
              )}
            </div>
          )}

          {/* Full optional document OCR & attachments drawer */}
          {ENV_CONFIG.enableRelevantDocChecks && props.relevantDocsSlot}
        </div>
      </Card>

      {/* Expandable Add Details Section */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((p) => !p)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50 rounded-xl"
        >
          <div>
            <p className="text-sm font-bold text-navy-900">{t('quick.addDetailsTitle')}</p>
            <p className="text-xs text-slate-600">{t('quick.addDetailsSub')}</p>
          </div>
          {detailsOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
          )}
        </button>

        {detailsOpen && (
          <div className="space-y-3 border-t border-slate-200 p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <Input
                label={t('quick.opt.make')}
                value={props.make}
                onChange={(e) => props.onMakeChange(e.target.value)}
                placeholder="e.g. Maruti Swift"
              />
              <Input
                label={
                  ENV_CONFIG.requireDriverInQuickMode
                    ? `${t('quick.opt.driver')} *`
                    : `${t('quick.opt.driver')} (${t('common.optional')})`
                }
                value={props.driverName}
                onChange={(e) => props.onDriverNameChange(e.target.value)}
                error={props.formErrors.driverName}
                placeholder="Full name"
              />
              <Input
                label="Driver Phone"
                type="tel"
                value={props.driverPhone}
                onChange={(e) => props.onDriverPhoneChange(e.target.value)}
                error={props.formErrors.driverPhone}
                placeholder="Optional"
              />
              <Input
                label={t('quick.opt.purpose')}
                value={props.purpose}
                onChange={(e) => props.onPurposeChange(e.target.value)}
                placeholder="e.g. Commercial delivery"
              />
              <Input
                label="Origin"
                value={props.journeyOrigin}
                onChange={(e) => props.onJourneyOriginChange(e.target.value)}
                placeholder="Starting point"
              />
              <Input
                label={t('quick.opt.destination')}
                value={props.destination}
                onChange={(e) => props.onDestinationChange(e.target.value)}
                placeholder="e.g. Sagar Town"
              />
              <Select
                label="Expected Next Checkpost"
                value={props.expectedNextCheckpostId}
                onChange={(e) => props.onExpectedNextCheckpostIdChange(e.target.value)}
                options={[
                  { value: '', label: 'None / Unknown' },
                  ...props.checkPosts
                    .filter((cp) => cp.id !== props.currentCheckPostId && cp.status === 'active')
                    .map((cp) => ({ value: cp.id, label: cp.name })),
                ]}
              />
              <Input
                label="Officer Remarks"
                value={props.remarks}
                onChange={(e) => props.onRemarksChange(e.target.value)}
                wrapperClassName="sm:col-span-2"
                placeholder="Additional observations"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1">
              <span>Passengers recorded: {props.passengerCount}</span>
              <button
                type="button"
                onClick={props.onSwitchToDetailed}
                className="cursor-pointer font-semibold text-navy-800 underline underline-offset-2"
              >
                {t('quick.openDetailedForMore')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Stage 5 — Review and Submit */}
      <Card
        id="q-stage-5"
        title={`5. ${t('quick.stage5.title')}`}
        subtitle={t('quick.stage5.sub')}
      >
        <div className="space-y-4">
          {/* Summary Grid */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.vehicleNoLabel')}</dt>
              <dd className="font-mono font-bold text-navy-900 mt-0.5">
                {props.vehicleNo.trim().toUpperCase() || '—'} ({props.vehicleType})
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.stage2.short')}</dt>
              <dd className="font-semibold text-navy-900 mt-0.5">
                {props.quickFindings.length > 0
                  ? props.quickFindings.map((f) => t(`quick.finding.${f}` as const)).join(', ')
                  : t('quick.noneSelected')}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.stage3.short')}</dt>
              <dd className="font-semibold text-navy-900 mt-0.5">{cashSummaryText}</dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.evidenceSummary')}</dt>
              <dd className="text-slate-800 mt-0.5">
                {props.mediaSummary.photosCount} photo(s), {props.mediaSummary.hasVideo ? '1' : '0'} video, {props.mediaSummary.pdfCount} PDF
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.journeyAlertsLabel')}</dt>
              <dd className="mt-0.5">
                {props.hasJourneyWarning ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    Enquiry required above
                  </span>
                ) : (
                  <span className="text-slate-600">{t('quick.noneSelected')}</span>
                )}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <dt className="text-[10.5px] font-semibold text-slate-500">{t('quick.notCheckedLabel')}</dt>
              <dd className="text-slate-600 mt-0.5 truncate" title={unprovidedItems.join(', ')}>
                {unprovidedItems.length > 0 ? unprovidedItems.join(', ') : 'All key details provided'}
              </dd>
            </div>
          </dl>

          {/* Officer Decision */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              aria-pressed={props.decision === 'clear'}
              onClick={() => props.onDecisionChange('clear')}
              className={`flex min-h-[76px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-4 py-3 text-base font-bold transition-all ${
                props.decision === 'clear'
                  ? 'border-emerald-700 bg-emerald-600 text-white shadow'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
              }`}
            >
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              {t('quick.allClear')}
            </button>
            <button
              type="button"
              aria-pressed={props.decision === 'problem'}
              onClick={() => props.onDecisionChange('problem')}
              className={`flex min-h-[76px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-4 py-3 text-base font-bold transition-all ${
                props.decision === 'problem'
                  ? 'border-red-800 bg-red-600 text-white shadow'
                  : 'border-red-300 bg-red-50 text-red-900 hover:bg-red-100'
              }`}
            >
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              {t('quick.problemFound')}
            </button>
          </div>
          {props.formErrors.decision && (
            <p role="alert" className="text-xs font-medium text-red-700">{props.formErrors.decision}</p>
          )}

          {props.decision === 'problem' && (
            <div className="rounded-xl border border-red-200 bg-red-50/50 p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {INCIDENT_CATEGORIES.map((issue) => {
                  const checked = props.selectedIssues.includes(issue.value);
                  return (
                    <label
                      key={issue.value}
                      className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                        checked ? 'border-red-600 bg-white text-red-900' : 'border-slate-300 bg-white text-slate-800'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => props.onToggleIssue(issue.value)}
                        className="h-4 w-4 accent-red-600"
                      />
                      <span>{issue.label}</span>
                    </label>
                  );
                })}
              </div>
              {props.formErrors.issues && (
                <p role="alert" className="text-xs font-medium text-red-700">{props.formErrors.issues}</p>
              )}
              <textarea
                rows={2}
                value={props.issueDescription}
                onChange={(e) => props.onIssueDescriptionChange(e.target.value)}
                placeholder="Briefly describe the suspected issue..."
                className="w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm"
              />
              {props.formErrors.issueDescription && (
                <p role="alert" className="text-xs font-medium text-red-700">{props.formErrors.issueDescription}</p>
              )}
            </div>
          )}

          <label className="flex items-start gap-2.5 rounded-lg border border-navy-200 bg-navy-50/60 px-3 py-2.5 text-xs text-navy-950 cursor-pointer">
            <input
              type="checkbox"
              checked={props.quickConfirmed}
              onChange={(e) => props.onQuickConfirmedChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-navy-800"
            />
            <span>{t('quick.confirmCheckbox')}</span>
          </label>
          {props.formErrors.quickConfirm && (
            <p role="alert" className="text-xs font-medium text-red-700">{props.formErrors.quickConfirm}</p>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
            <Button type="button" variant="secondary" onClick={props.onReset} disabled={props.activeUploadInProgress || props.isSubmitting}>
              {t('quick.reset')}
            </Button>
            <Button
              type="submit"
              size="lg"
              variant={props.decision === 'clear' ? 'success' : props.decision === 'problem' ? 'danger' : 'primary'}
              disabled={props.activeUploadInProgress || props.isSubmitting || !props.quickConfirmed}
              leftIcon={<ClipboardCheck className="h-5 w-5" />}
            >
              {props.isSubmitting
                ? t('sync.state.saving')
                : props.activeUploadInProgress
                  ? 'Saving media...'
                  : t('quick.submitBtn')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
