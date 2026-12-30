/**
 * Photo and video capture for one inspection. The same attachments are kept whether the finding is
 * a suspected violation or not; only the prominence of the section changes.
 */
import { AlertTriangle, Camera, ImageIcon, RotateCcw, Trash2, Video, Film, ChevronDown } from 'lucide-react';
import { useI18n } from '../../i18n';
import { formatFileSize } from '../../lib/mediaDb';
import { isBackendMode } from '../../config/env';
import { Button } from '../ui/Button';

export interface EvidenceItem {
  id: string;
  name: string;
  size: number;
  url: string;
  sha256?: string;
  durationSec?: number;
  duplicateOfRef?: string;
}
export interface PendingUpload {
  id: string;
  name: string;
  size: number;
  kind: 'vehicle_photo' | 'video';
  status: 'uploading' | 'failed';
  progress: number;
  error?: string;
}
export interface EvidenceCaptureProps {
  suspected: boolean;
  photos: EvidenceItem[];
  video: EvidenceItem | null;
  pending: PendingUpload[];
  errors: string[];
  notes: Record<string, string>;
  remarks: string;
  onPhotos: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onVideo: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemovePhoto: (item: EvidenceItem) => void;
  onRemoveVideo: () => void;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  onNote: (id: string, text: string) => void;
  onRemarks: (text: string) => void;
  onPreview: (item: EvidenceItem, mimeType: string) => void;
}

function Pick({ label, icon: Icon, accept, capture, multiple, onChange, testId }: {
  label: string; icon: typeof Camera; accept: string; capture?: boolean; multiple?: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; testId: string;
}) {
  return (
    <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-center text-xs font-semibold text-navy-900 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-navy-700">
      <Icon className="h-4 w-4 shrink-0 text-navy-700" aria-hidden="true" />
      {label}
      <input data-testid={testId} type="file" className="sr-only" accept={accept} multiple={multiple} capture={capture ? 'environment' : undefined} onChange={onChange} />
    </label>
  );
}

export function EvidenceCapture(props: EvidenceCaptureProps) {
  const { t } = useI18n();
  const { suspected, photos, video, pending, errors, notes } = props;
  const count = photos.length + (video ? 1 : 0);

  const note = (item: EvidenceItem) => (
    <input
      type="text"
      value={notes[item.id] ?? ''}
      maxLength={300}
      onChange={(e) => props.onNote(item.id, e.target.value)}
      aria-label={`${t('ev.description')} — ${item.name}`}
      placeholder={t('ev.description')}
      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
    />
  );
  const meta = (item: EvidenceItem) => (
    <>
      <p className="truncate text-xs font-medium text-slate-900">{item.name}</p>
      <p className="text-[11px] text-slate-500">
        {item.durationSec !== undefined ? `${item.durationSec.toFixed(1)}s · ` : ''}
        {formatFileSize(item.size)} · <span className="font-semibold text-emerald-700">{t(isBackendMode() ? 'ev.uploaded' : 'ev.savedLocal')}</span>
      </p>
      {item.sha256 && <p className="truncate font-mono text-[10px] text-slate-500">SHA-256: {item.sha256.slice(0, 16)}…</p>}
      {item.duplicateOfRef && <p className="text-[10.5px] font-semibold text-amber-800">{t('inspect.duplicateAttachmentAlert', { ref: item.duplicateOfRef })}</p>}
    </>
  );

  const body = (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Pick testId="ev-capture-photo" label={t('ev.capturePhoto')} icon={Camera} accept="image/*" capture onChange={props.onPhotos} />
        <Pick testId="ev-upload-photo" label={t('ev.uploadPhoto')} icon={ImageIcon} accept="image/*" multiple onChange={props.onPhotos} />
        <Pick testId="ev-record-video" label={t('ev.recordVideo')} icon={Video} accept="video/*" capture onChange={props.onVideo} />
        <Pick testId="ev-upload-video" label={t(video ? 'ev.replaceVideo' : 'ev.uploadVideo')} icon={Film} accept="video/*" onChange={props.onVideo} />
      </div>
      <p className="text-[11px] text-slate-500">{t('ev.limits')}</p>

      {errors.filter(Boolean).map((message) => (
        <p key={message} role="alert" className="text-xs font-medium text-red-700">{message}</p>
      ))}

      {pending.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {pending.map((u) => (
            <li key={u.id} data-testid="ev-pending" className={`rounded-lg border p-2.5 text-xs ${u.status === 'failed' ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{u.name} · {formatFileSize(u.size)}</span>
                <span className={`shrink-0 font-semibold ${u.status === 'failed' ? 'text-red-700' : 'text-slate-600'}`}>
                  {u.status === 'failed' ? t('ev.failed') : `${t('ev.uploading')} ${u.progress}%`}
                </span>
              </div>
              {u.status === 'uploading' ? (
                <progress className="mt-1 h-1.5 w-full" max={100} value={u.progress} aria-label={u.name} />
              ) : (
                <>
                  <p className="mt-1 text-red-800">{u.error}</p>
                  <p className="text-slate-700">{t('ev.notSynced')}</p>
                  <div className="mt-2 flex gap-2">
                    <Button type="button" size="sm" leftIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => props.onRetry(u.id)}>{t('ev.retry')}</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => props.onDiscard(u.id)}>{t('ev.discard')}</Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {photos.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {photos.map((photo) => (
            <li key={photo.id} data-testid="ev-photo" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <button type="button" className="block aspect-video w-full cursor-pointer bg-slate-100" onClick={() => props.onPreview(photo, 'image/jpeg')}>
                <img src={photo.url} alt={notes[photo.id] || photo.name} className="h-full w-full object-cover" />
              </button>
              <div className="space-y-1.5 p-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">{meta(photo)}</div>
                  <button type="button" aria-label={`${t('ev.remove')} ${photo.name}`} onClick={() => props.onRemovePhoto(photo)} className="inline-flex min-h-[36px] min-w-[36px] shrink-0 cursor-pointer items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-700">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {note(photo)}
              </div>
            </li>
          ))}
        </ul>
      )}

      {video && (
        <div data-testid="ev-video" className="max-w-md space-y-2 rounded-lg border border-slate-200 bg-white p-2">
          <video src={video.url} controls preload="metadata" className="max-h-60 w-full rounded bg-slate-900" />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">{meta(video)}</div>
            <button type="button" aria-label={`${t('ev.remove')} ${video.name}`} onClick={props.onRemoveVideo} className="inline-flex min-h-[36px] min-w-[36px] shrink-0 cursor-pointer items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-700">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          {note(video)}
        </div>
      )}

      <label className="block space-y-1 text-xs font-semibold text-slate-800">
        {t('ev.remarks')}
        <textarea rows={2} maxLength={1000} value={props.remarks} onChange={(e) => props.onRemarks(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />
      </label>
      <p className="text-[11px] text-slate-500">{t('ev.offline')}</p>
    </div>
  );

  if (suspected) {
    return (
      <section data-testid="violation-evidence" aria-label={t('ev.violationTitle')} className="space-y-3 rounded-xl border-2 border-red-700 bg-red-50/40 p-4">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-navy-900">{t('ev.violationTitle')} ({count})</h2>
            <p className="text-xs text-slate-700">{t('ev.violationHint')}</p>
          </div>
        </div>
        {body}
      </section>
    );
  }
  return (
    <details data-testid="optional-evidence" open={count > 0 || pending.length > 0 || undefined} className="group rounded-xl border border-slate-200 bg-white p-4">
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-navy-900">
        <span>{t('ev.optionalTitle')} ({count})</span>
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="pt-3">{body}</div>
    </details>
  );
}
