import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  ShieldAlert,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { Badge, Button, Modal } from '../ui';
import { useI18n } from '../../i18n';
import { computeSha256Hex, formatShortHash } from '../../lib/evidenceIntegrity';
import { formatFileSize, getMediaFile, type StoredMediaRecord } from '../../lib/mediaDb';
import { useAppStore } from '../../store';
import type { EvidenceMetadataRecord, Incident, Inspection } from '../../types';
import {
  extractMediaIdsFromText,
  formatDateTime,
  isRenderableImageUrl,
} from './commandUtils';

interface MediaDescriptor {
  id: string;
  label: string;
  expectedKind: 'document' | 'vehicle_photo' | 'video' | 'unknown';
}

interface ResolvedMediaItem {
  descriptor: MediaDescriptor;
  status: 'loading' | 'ready' | 'missing' | 'error';
  record?: StoredMediaRecord;
  url?: string;
  errorMessage?: string;
}

export interface EvidenceGalleryProps {
  incident: Incident;
  inspection?: Inspection;
}

export function EvidenceGallery({ incident, inspection }: EvidenceGalleryProps) {
  const { t } = useI18n();
  const evidenceRecords = useAppStore((s) => s.evidenceRecords);
  const users = useAppStore((s) => s.users);
  const recordEvidenceCheck = useAppStore((s) => s.recordEvidenceCheck);

  const [resolvedMap, setResolvedMap] = useState<Record<string, ResolvedMediaItem>>({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    url: string;
    subtitle?: string;
    mimeType: string;
  } | null>(null);

  const objectUrlsRef = useRef<Set<string>>(new Set());

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );

  const metaMap = useMemo(
    () => new Map<string, EvidenceMetadataRecord>(evidenceRecords.map((r) => [r.mediaId, r])),
    [evidenceRecords]
  );

  const mediaDescriptors = useMemo<MediaDescriptor[]>(() => {
    const map = new Map<string, MediaDescriptor>();

    const register = (
      id: string,
      label: string,
      expectedKind: MediaDescriptor['expectedKind']
    ) => {
      if (!id || map.has(id)) return;
      map.set(id, { id, label, expectedKind });
    };

    if (inspection) {
      for (const [idx, fileId] of (inspection.evidenceIds ?? []).entries()) {
        register(fileId, `Evidence PDF ${idx + 1}`, 'document');
      }
      for (const doc of inspection.documents ?? []) {
        for (const attId of doc.attachmentIds ?? []) {
          register(attId, 'Attachment from an earlier record', 'document');
        }
      }
      for (const [idx, photoId] of (inspection.photoIds ?? []).entries()) {
        register(photoId, `Vehicle photo ${idx + 1}`, 'vehicle_photo');
      }
      if (inspection.videoId) {
        register(inspection.videoId, 'Inspection video', 'video');
      }
    }

    for (const evidenceLine of incident.evidence) {
      const ids = extractMediaIdsFromText(evidenceLine);
      for (const id of ids) {
        const expectedKind: MediaDescriptor['expectedKind'] = id.includes('-vid-')
          ? 'video'
          : id.includes('-pho-')
            ? 'vehicle_photo'
            : id.includes('-doc-')
              ? 'document'
              : 'unknown';
        register(id, evidenceLine, expectedKind);
      }
    }

    return Array.from(map.values());
  }, [incident.evidence, inspection]);

  const legacyPhotos = useMemo(() => {
    if (!inspection) return [];
    return inspection.photos.filter((p) => isRenderableImageUrl(p));
  }, [inspection]);

  const textEvidenceItems = useMemo(() => {
    return incident.evidence.filter((line) => extractMediaIdsFromText(line).length === 0);
  }, [incident.evidence]);

  const descriptorKey = useMemo(
    () => mediaDescriptors.map((d) => d.id).join('|'),
    [mediaDescriptors]
  );

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (mediaDescriptors.length === 0) {
      setResolvedMap({});
      return;
    }

    let cancelled = false;
    const createdUrlsThisRun: string[] = [];

    const initial: Record<string, ResolvedMediaItem> = {};
    for (const descriptor of mediaDescriptors) {
      initial[descriptor.id] = { descriptor, status: 'loading' };
    }
    setResolvedMap(initial);

    void Promise.all(
      mediaDescriptors.map(async (descriptor) => {
        try {
          const record = await getMediaFile(descriptor.id);
          if (cancelled) return;
          if (!record) {
            setResolvedMap((prev) => ({
              ...prev,
              [descriptor.id]: {
                descriptor,
                status: 'missing',
              },
            }));
            return;
          }
          const url = URL.createObjectURL(record.blob);
          objectUrlsRef.current.add(url);
          createdUrlsThisRun.push(url);

          setResolvedMap((prev) => ({
            ...prev,
            [descriptor.id]: {
              descriptor,
              status: 'ready',
              record,
              url,
            },
          }));
        } catch (err) {
          if (cancelled) return;
          setResolvedMap((prev) => ({
            ...prev,
            [descriptor.id]: {
              descriptor,
              status: 'error',
              errorMessage:
                err instanceof Error
                  ? err.message
                  : 'Unable to access local browser storage (IndexedDB).',
            },
          }));
        }
      })
    );

    return () => {
      cancelled = true;
      for (const url of createdUrlsThisRun) {
        URL.revokeObjectURL(url);
        objectUrlsRef.current.delete(url);
      }
    };
  }, [descriptorKey, mediaDescriptors]);

  const handleVerifyIntegrity = async (mediaId: string, item: ResolvedMediaItem) => {
    setVerifyingId(mediaId);
    try {
      const meta = metaMap.get(mediaId);
      const expectedHash = meta?.sha256 ?? item.record?.sha256;
      if (!item.record) {
        setVerifyFeedback((prev) => ({
          ...prev,
          [mediaId]: { ok: false, text: t('evidence.verifyUnavailable') },
        }));
        return;
      }
      const computed = await computeSha256Hex(item.record.blob);
      if (!expectedHash) {
        setVerifyFeedback((prev) => ({
          ...prev,
          [mediaId]: {
            ok: true,
            text: `Computed local SHA-256: ${formatShortHash(computed)} (no prior upload hash recorded for comparison).`,
          },
        }));
        return;
      }
      const isMatch = computed.toLowerCase() === expectedHash.toLowerCase();
      if (meta) {
        await recordEvidenceCheck({
          mediaId,
          action: isMatch ? 'verified_local_match' : 'verified_local_mismatch',
          // Never escalate local client check to server_verified!
          verificationStatus: isMatch ? 'local_unverified' : 'mismatch',
          note: isMatch
            ? `Local SHA-256 matched recorded digest (${computed.slice(0, 12)}…); not server-verified.`
            : `HASH MISMATCH: expected ${expectedHash.slice(0, 12)}…, got ${computed.slice(0, 12)}…`,
        });
      }
      setVerifyFeedback((prev) => ({
        ...prev,
        [mediaId]: {
          ok: isMatch,
          text: isMatch ? t('evidence.verifyMatch') : t('evidence.verifyMismatch'),
        },
      }));
    } catch (err) {
      setVerifyFeedback((prev) => ({
        ...prev,
        [mediaId]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to compute SHA-256 checksum.',
        },
      }));
    } finally {
      setVerifyingId(null);
    }
  };

  const hasAnyEvidence =
    mediaDescriptors.length > 0 ||
    legacyPhotos.length > 0 ||
    textEvidenceItems.length > 0;

  if (!hasAnyEvidence) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
        <Paperclip className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-slate-700">
          No evidence items attached
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          No photos, PDFs, videos, or log references were recorded for this incident.
        </p>
      </div>
    );
  }

  const resolvedList = mediaDescriptors.map(
    (d) => resolvedMap[d.id] ?? { descriptor: d, status: 'loading' as const }
  );
  const missingCount = resolvedList.filter((i) => i.status === 'missing').length;

  const renderIntegrityPanel = (item: ResolvedMediaItem) => {
    const meta = metaMap.get(item.descriptor.id);
    const sha256 = meta?.sha256 ?? item.record?.sha256;
    const status = meta?.verificationStatus ?? (sha256 ? 'local_unverified' : undefined);
    const feedback = verifyFeedback[item.descriptor.id];
    const isExpanded = expandedHistoryId === item.descriptor.id;

    return (
      <div className="mt-2 space-y-2 border-t border-slate-100 pt-2 text-[11px]">
        {sha256 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <Badge
                variant={
                  status === 'server_verified'
                    ? 'cleared'
                    : status === 'mismatch'
                      ? 'red'
                      : 'amber'
                }
                dot={false}
              >
                {status === 'server_verified' ? (
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                ) : status === 'mismatch' ? (
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                ) : null}
                {t(`evidence.status.${status ?? 'local_unverified'}`)}
              </Badge>
            </div>
            <p className="font-mono text-[10.5px] text-slate-600 break-all">
              {t('evidence.hashLabel')}: {formatShortHash(sha256, 10)}
            </p>
          </>
        ) : (
          <p className="text-[10.5px] text-slate-500">{t('evidence.noHashDisclaimer')}</p>
        )}

        {meta && (
          <div className="space-y-0.5 text-[10.5px] text-slate-600">
            {meta.description && (
              <p className="break-words">
                <strong>{t('ev.description')}:</strong> {meta.description}
              </p>
            )}
            <p className="truncate">
              <strong>{t('evidence.originalFilename')}:</strong> {meta.originalFilename}
            </p>
            <p>
              <strong>{t('evidence.uploadedAt')}:</strong> {formatDateTime(meta.uploadedAt)}
            </p>
            <p>
              <strong>{t('evidence.uploadedBy')}:</strong>{' '}
              {userNameMap.get(meta.uploadedBy) ?? meta.uploadedBy}
            </p>
          </div>
        )}

        {meta?.duplicateOfRef && (
          <div className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-950">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <span>{t('evidence.duplicateWarning', { ref: meta.duplicateOfRef })}</span>
          </div>
        )}

        {item.status === 'ready' && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="!min-h-7 !px-2 !py-1 !text-[11px]"
              disabled={verifyingId === item.descriptor.id}
              onClick={() => void handleVerifyIntegrity(item.descriptor.id, item)}
            >
              {verifyingId === item.descriptor.id
                ? t('evidence.verifying')
                : t('evidence.verifyBtn')}
            </Button>
            {meta && meta.history.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedHistoryId(isExpanded ? null : item.descriptor.id)
                }
                className="text-[11px] font-semibold text-navy-700 hover:underline cursor-pointer"
              >
                {t('evidence.historyTitle', { count: meta.history.length })}
              </button>
            )}
          </div>
        )}

        {feedback && (
          <div
            role={feedback.ok ? 'status' : 'alert'}
            className={`flex items-start gap-1.5 rounded px-2 py-1.5 text-[10.5px] ${
              feedback.ok
                ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                : 'bg-red-50 text-red-900 border border-red-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {isExpanded && meta && (
          <ul className="space-y-1 rounded border border-slate-200 bg-slate-50 p-2 text-[10px] text-slate-700">
            {meta.history.map((h) => (
              <li key={h.id}>
                <span className="font-semibold text-navy-900">{h.action}</span> •{' '}
                {formatDateTime(h.time)} • {userNameMap.get(h.actorId) ?? h.actorId}
                <p className="text-slate-600">{h.note}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Legal / authenticity disclaimer */}
      <div
        role="note"
        className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
      >
        <ShieldCheck className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
        <p>{t('evidence.legalDisclaimer')}</p>
      </div>

      {/* Device-local storage notice when IndexedDB items exist or are missing */}
      {missingCount > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
        >
          <HardDrive className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              {missingCount} evidence file{missingCount === 1 ? ' is' : 's are'} unavailable on this device
            </p>
            <p className="mt-0.5 text-amber-900">
              Uploaded files are stored in the uploader&apos;s browser IndexedDB. Only file IDs and metadata sync across tabs; backend object storage is required for cross-device evidence access and authoritative verification.
            </p>
          </div>
        </div>
      )}

      {/* IndexedDB Media Items (images, PDFs, videos) */}
      {resolvedList.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-600">
              Uploaded Evidence Media ({resolvedList.length})
            </h3>
            <Badge variant="neutral" dot={false}>
              Local IndexedDB
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {resolvedList.map((item) => {
              const { descriptor } = item;

              if (item.status === 'loading') {
                return (
                  <div
                    key={descriptor.id}
                    className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600"
                  >
                    <Loader2 className="h-4 w-4 animate-spin text-navy-700 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 truncate">{descriptor.label}</p>
                      <p className="font-mono text-[11px] text-slate-500 truncate">{descriptor.id}</p>
                    </div>
                  </div>
                );
              }

              if (item.status === 'missing') {
                return (
                  <div
                    key={descriptor.id}
                    className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-4 space-y-2"
                  >
                    <div className="flex items-center gap-2 text-amber-800">
                      <HardDrive className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold">Unavailable on this device</span>
                    </div>
                    <p className="text-xs text-slate-700 break-words">{descriptor.label}</p>
                    <p className="font-mono text-[11px] text-slate-500 break-all">
                      ID: {descriptor.id}
                    </p>
                    {renderIntegrityPanel(item)}
                  </div>
                );
              }

              if (item.status === 'error') {
                return (
                  <div
                    key={descriptor.id}
                    className="rounded-xl border border-red-200 bg-red-50/60 p-4 space-y-1.5"
                  >
                    <div className="flex items-center gap-2 text-red-800">
                      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold">Storage read error</span>
                    </div>
                    <p className="text-xs text-red-800">{item.errorMessage}</p>
                    <p className="font-mono text-[11px] text-slate-600 break-all">
                      ID: {descriptor.id}
                    </p>
                  </div>
                );
              }

              const record = item.record!;
              const url = item.url!;
              const isImage = record.mimeType.startsWith('image/');
              const isVideo = record.mimeType.startsWith('video/');

              if (isImage) {
                return (
                  <div
                    key={descriptor.id}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewModal({
                          title: record.name,
                          subtitle: `${descriptor.label} • ${formatFileSize(record.size)}`,
                          url,
                          mimeType: record.mimeType,
                        })
                      }
                      className="aspect-video w-full bg-slate-100 overflow-hidden cursor-pointer"
                      title="Click to enlarge image"
                    >
                      <img
                        src={url}
                        alt={`${descriptor.label} — ${record.name}`}
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="p-3 space-y-1 flex-1 flex flex-col">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-navy-800">
                          <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          Image
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {formatFileSize(record.size)}
                        </span>
                      </div>
                      <p className="truncate text-xs font-medium text-slate-900">{record.name}</p>
                      <p className="truncate text-[11px] text-slate-500">{descriptor.label}</p>
                      {renderIntegrityPanel(item)}
                    </div>
                  </div>
                );
              }

              if (isVideo) {
                return (
                  <div
                    key={descriptor.id}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col sm:col-span-2 lg:col-span-1"
                  >
                    <video
                      src={url}
                      controls
                      preload="metadata"
                      className="aspect-video w-full bg-slate-900 object-contain"
                    />
                    <div className="p-3 space-y-1 flex-1 flex flex-col">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-navy-800">
                          <Video className="h-3.5 w-3.5" aria-hidden="true" />
                          Video
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {record.durationSec !== undefined ? `${record.durationSec.toFixed(1)}s • ` : ''}
                          {formatFileSize(record.size)}
                        </span>
                      </div>
                      <p className="truncate text-xs font-medium text-slate-900">{record.name}</p>
                      <p className="truncate text-[11px] text-slate-500">{descriptor.label}</p>
                      {renderIntegrityPanel(item)}
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={descriptor.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy-50 border border-navy-100 text-navy-800">
                      <FileText className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {record.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatFileSize(record.size)} • {record.mimeType === 'application/pdf' ? 'PDF' : 'File'}
                      </p>
                      <p className="truncate text-[11px] text-slate-600">{descriptor.label}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-700 hover:text-navy-900 hover:underline"
                    >
                      Open file
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    {record.mimeType === 'application/pdf' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewModal({
                            title: record.name,
                            subtitle: `${descriptor.label} • ${formatFileSize(record.size)}`,
                            url,
                            mimeType: record.mimeType,
                          })
                        }
                        className="text-xs font-semibold text-slate-600 hover:text-navy-900 cursor-pointer"
                      >
                        Preview
                      </button>
                    )}
                  </div>
                  {renderIntegrityPanel(item)}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Legacy sample/inline photos */}
      {legacyPhotos.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-600">
              Inspection Attachment Previews ({legacyPhotos.length})
            </h3>
            <Badge variant="neutral" dot={false}>
              Inline attachment
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {legacyPhotos.map((src, idx) => (
              <button
                key={`${src.slice(0, 48)}-${idx}`}
                type="button"
                onClick={() =>
                  setPreviewModal({
                    title: `Inspection Attachment ${idx + 1}`,
                    subtitle: 'Inline image attachment stored with the inspection record',
                    url: src,
                    mimeType: 'image/svg+xml',
                  })
                }
                className="group overflow-hidden rounded-xl border border-slate-200 bg-slate-900 text-left cursor-pointer"
              >
                <img
                  src={src}
                  alt={`Inspection attachment ${idx + 1}`}
                  className="aspect-video w-full object-cover transition-opacity group-hover:opacity-90"
                />
                <div className="bg-white px-3 py-2 text-xs font-medium text-slate-800 border-t border-slate-200">
                  Attachment {idx + 1} (click to enlarge)
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Text evidence log references */}
      {textEvidenceItems.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-slate-600">
            Evidence References & Logs ({textEvidenceItems.length})
          </h3>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {textEvidenceItems.map((entry, idx) => (
              <li key={idx} className="flex items-start gap-2.5 px-3.5 py-2.5 text-sm text-slate-800">
                <Paperclip className="h-4 w-4 shrink-0 text-slate-400 mt-0.5" aria-hidden="true" />
                <span>{entry}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal
        open={Boolean(previewModal)}
        onClose={() => setPreviewModal(null)}
        title={previewModal?.title}
        description={previewModal?.subtitle}
        size="xl"
      >
        {previewModal && previewModal.mimeType === 'application/pdf' ? (
          <iframe
            src={previewModal.url}
            title={previewModal.title}
            className="w-full h-[70vh] rounded border border-slate-200 bg-slate-50"
          />
        ) : previewModal ? (
          <div className="flex items-center justify-center rounded-lg bg-slate-900/5 p-2">
            <img
              src={previewModal.url}
              alt={previewModal.title}
              className="max-h-[70vh] w-auto rounded object-contain"
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
