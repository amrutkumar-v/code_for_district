import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Loader2,
  RefreshCw,
  ScanText,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  formatReadablePlate,
  normalizePlateCompact,
  runLocalOcr,
  type OcrExtractionResult,
} from '../../lib/ocrAssistant';
import { normalizeVehicleNo, useAppStore } from '../../store';
import type { OcrReviewRecord } from '../../types';
import { Badge, Button, Input } from '../ui';

export interface PlateOcrPanelProps {
  currentVehicleNo?: string;
  onApplyPlate: (plate: string) => void;
  onReviewRecorded?: (review: OcrReviewRecord) => void;
}

export function PlateOcrPanel({
  currentVehicleNo = '',
  onApplyPlate,
  onReviewRecorded,
}: PlateOcrPanelProps) {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const [expanded, setExpanded] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [extraction, setExtraction] = useState<OcrExtractionResult | null>(null);
  const [editablePlate, setEditablePlate] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [appliedNotice, setAppliedNotice] = useState('');
  const [rejectedNotice, setRejectedNotice] = useState('');

  const previewUrlRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const runIdRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const handleCancel = () => {
    cancelledRef.current = true;
    runIdRef.current += 1;
    setScanning(false);
    setProgress(0);
    setStage(t('ocr.scanCancelled'));
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|bmp)$/i.test(file.name)) {
      setExpanded(true);
      setError('Please choose an image file (JPG, PNG, or WebP) of the number plate.');
      return;
    }

    setExpanded(true);
    setError('');
    setExtraction(null);
    setEditablePlate('');
    setAppliedNotice('');
    setRejectedNotice('');
    setScanning(true);
    setProgress(5);
    setStage('Preparing image locally...');

    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextPreview = URL.createObjectURL(file);
    previewUrlRef.current = nextPreview;
    setPreviewUrl(nextPreview);

    const currentRun = ++runIdRef.current;
    cancelledRef.current = false;

    try {
      const { extraction: res } = await runLocalOcr(file, {
        docType: 'plate',
        onProgress: (pct, msg) => {
          if (cancelledRef.current || runIdRef.current !== currentRun) return;
          setProgress(pct);
          setStage(msg);
        },
        isCancelled: () => cancelledRef.current || runIdRef.current !== currentRun,
      });

      if (cancelledRef.current || runIdRef.current !== currentRun) return;

      setExtraction(res);
      if (res.plateCandidates.length > 0) {
        setEditablePlate(formatReadablePlate(res.plateCandidates[0]));
      } else {
        setEditablePlate(
          normalizeVehicleNo(res.rawText.replace(/[^A-Za-z0-9]/g, '')).slice(0, 12)
        );
        setError(
          'No clear Indian plate pattern was detected. Edit the text below, scan again, or enter the vehicle number manually.'
        );
      }
      setProgress(100);
      setStage('Scan complete — officer confirmation required');
    } catch (err) {
      if (cancelledRef.current || runIdRef.current !== currentRun) return;
      const msg =
        err instanceof Error ? err.message : 'Local OCR failed to load or read the image.';
      setError(`Unable to scan plate locally: ${msg} Manual entry remains available.`);
      setStage('');
      setProgress(0);
    } finally {
      if (runIdRef.current === currentRun) {
        setScanning(false);
      }
    }
  };

  const emitReview = (decision: 'confirmed' | 'edited' | 'rejected', finalVal: string) => {
    if (!extraction || !onReviewRecorded) return;
    const rawCandidate = extraction.plateCandidates[0]
      ? formatReadablePlate(extraction.plateCandidates[0])
      : '';
    const fieldMeta = extraction.fields[0];
    onReviewRecorded({
      id: `ocr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      docType: 'plate',
      scannedAt: extraction.scannedAt,
      reviewedAt: new Date().toISOString(),
      reviewedBy: currentUser?.id ?? 'system',
      assetMode: extraction.assetMode,
      engineConfidence: extraction.engineConfidence,
      confidenceNote: extraction.confidenceNote,
      verificationSource: 'officer_confirmed_local_ocr',
      fields: [
        {
          field: 'vehicleNo',
          extractedPreview: rawCandidate || undefined,
          finalPreview: decision === 'rejected' ? undefined : finalVal,
          confidenceSource: fieldMeta?.confidenceSource ?? 'unavailable',
          confidenceScore: fieldMeta?.confidenceScore ?? null,
          decision,
        },
      ],
    });
  };

  const handleConfirmPlate = () => {
    const cleaned = normalizeVehicleNo(editablePlate);
    if (!cleaned) {
      setError('Enter or correct the plate number before applying.');
      return;
    }
    const formatted = formatReadablePlate(cleaned);
    const extractedCompact = extraction?.plateCandidates[0]
      ? normalizePlateCompact(extraction.plateCandidates[0])
      : '';
    const decision = extractedCompact && extractedCompact === normalizePlateCompact(cleaned)
      ? 'confirmed'
      : 'edited';
    onApplyPlate(formatted);
    emitReview(decision, formatted);
    setAppliedNotice(
      decision === 'confirmed'
        ? `Confirmed & applied ${formatted} to Vehicle Number.`
        : `Edited & applied ${formatted} to Vehicle Number.`
    );
    setRejectedNotice('');
    setError('');
  };

  const handleReject = () => {
    emitReview('rejected', '');
    setEditablePlate('');
    setAppliedNotice('');
    setRejectedNotice('OCR reading rejected. Enter the vehicle number manually above.');
  };

  const currentCompact = normalizePlateCompact(currentVehicleNo);
  const candidateCompact = normalizePlateCompact(editablePlate);
  const hasMismatchWithForm = Boolean(
    !scanning && currentCompact && candidateCompact && currentCompact !== candidateCompact
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0">
          <ScanText className="h-4 w-4 text-navy-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold text-navy-900">
                {t('ocr.plateTitle')}
              </p>
              <Badge variant="cleared" dot={false}>
                <ShieldCheck className="h-3 w-3 mr-1 inline" aria-hidden="true" />
                {t('ocr.localBadge')}
              </Badge>
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {t('ocr.privacyHint')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-navy-900 hover:bg-navy-50 hover:border-navy-600 transition-colors cursor-pointer">
            <Camera className="h-4 w-4 text-navy-700" aria-hidden="true" />
            <span>{t('ocr.capturePlate')}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={scanning}
              onChange={(e) => void handleFileChange(e)}
            />
          </label>
          <label className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 hover:border-slate-400 transition-colors cursor-pointer">
            <Upload className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <span>{t('ocr.uploadPhoto')}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={scanning}
              onChange={(e) => void handleFileChange(e)}
            />
          </label>
        </div>
      </div>

      {expanded && (previewUrl || scanning || error || extraction || appliedNotice || rejectedNotice) && (
        <div className="space-y-3 pt-2 border-t border-slate-200">
          {scanning && (
            <div className="space-y-2 rounded-lg border border-navy-100 bg-navy-50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-navy-900">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-navy-700" aria-hidden="true" />
                  {stage || 'Scanning number plate locally...'}
                </span>
                <span className="font-mono">{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white border border-navy-100">
                <div
                  className="h-full bg-navy-800 transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px] sm:min-h-[36px]"
                leftIcon={<X className="h-3.5 w-3.5" />}
                onClick={handleCancel}
              >
                {t('ocr.cancelScan')}
              </Button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
              <p>{error}</p>
            </div>
          )}

          {appliedNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
            >
              <Check className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{appliedNotice}</span>
            </div>
          )}

          {rejectedNotice && (
            <div
              role="status"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700"
            >
              {rejectedNotice}
            </div>
          )}

          {!scanning && (previewUrl || extraction) && (
            <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-3 items-start">
              {previewUrl && (
                <img
                  src={previewUrl}
                  alt="Scanned number plate preview"
                  className="h-24 w-full sm:w-[150px] rounded-lg border border-slate-200 object-cover bg-slate-900"
                />
              )}
              <div className="space-y-2.5 min-w-0">
                {extraction && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Badge
                      variant={
                        extraction.engineConfidence !== null && extraction.engineConfidence >= 75
                          ? 'cleared'
                          : 'amber'
                      }
                      dot={false}
                    >
                      {extraction.engineConfidence !== null
                        ? `Engine estimate: ${extraction.engineConfidence}%`
                        : t('ocr.confUnavailable')}
                    </Badge>
                    <Badge variant="neutral" dot={false}>
                      {t('ocr.needsReview')}
                    </Badge>
                  </div>
                )}

                {hasMismatchWithForm && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                    <strong>Discrepancy:</strong> Form has{' '}
                    <span className="font-mono">{formatReadablePlate(currentCompact)}</span> vs
                    OCR <span className="font-mono">{formatReadablePlate(candidateCompact)}</span>.
                    Review observation — not a confirmed violation.
                  </div>
                )}

                {extraction && extraction.plateCandidates.length > 1 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Detected candidates (tap to select)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {extraction.plateCandidates.map((cand) => (
                        <button
                          key={cand}
                          type="button"
                          onClick={() => setEditablePlate(formatReadablePlate(cand))}
                          className="min-h-[36px] rounded-md border border-navy-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-navy-900 hover:bg-navy-50 cursor-pointer"
                        >
                          {formatReadablePlate(cand)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                  <Input
                    label="Confirm or edit plate"
                    value={editablePlate}
                    onChange={(e) => {
                      setEditablePlate(e.target.value);
                      setAppliedNotice('');
                      setRejectedNotice('');
                    }}
                    placeholder="e.g. KA-14-MC-4821"
                    wrapperClassName="flex-1"
                    className="min-h-[44px] font-mono"
                  />
                  <Button
                    type="button"
                    className="min-h-[44px]"
                    leftIcon={<Check className="h-4 w-4" />}
                    onClick={handleConfirmPlate}
                  >
                    {t('ocr.confirmUse')}
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={<X className="h-3.5 w-3.5" />}
                    onClick={handleReject}
                  >
                    {t('ocr.rejectBtn')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t('ocr.scanAgain')}
                  </Button>
                </div>

                {extraction?.rawText && (
                  <p className="text-[11px] text-slate-500 break-words">
                    Raw OCR text: <span className="font-mono">{extraction.rawText}</span>
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
