import { useMemo, useState } from 'react';
import { Eye, EyeOff, FileCheck2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  canonicalDocumentStatus,
  maskSensitiveNumber,
} from '../../lib/documentUtils';
import { useAppStore } from '../../store';
import type { DocumentCheck, DocumentStatus } from '../../types';
import { formatDateTime } from '../command/commandUtils';
import { Badge, type BadgeVariant } from '../ui';
import { MediaEvidenceList } from './MediaEvidenceList';

const STATUS_BADGE: Record<DocumentStatus, BadgeVariant> = {
  not_checked: 'neutral',
  not_required: 'neutral',
  verified: 'cleared',
  missing: 'amber',
  expired: 'amber',
  inconsistent: 'red',
  mismatch: 'red',
  not_applicable: 'neutral',
};

export interface MaskedSensitiveValueProps {
  value?: string;
  allowReveal?: boolean;
  className?: string;
}

/**
 * Displays a sensitive ID or document number masked by default (`••••1234`),
 * with an optional accessible Show/Hide button for authorized roles.
 */
export function MaskedSensitiveValue({
  value,
  allowReveal = false,
  className = '',
}: MaskedSensitiveValueProps) {
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const clean = (value ?? '').trim();
  if (!clean) return <span className={className}>—</span>;

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 font-mono ${className}`}>
      <span>{revealed && allowReveal ? clean : maskSensitiveNumber(clean)}</span>
      {allowReveal && (
        <button
          type="button"
          onClick={() => setRevealed((p) => !p)}
          aria-label={t('doc.maskAria')}
          className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-navy-800 hover:bg-slate-100"
        >
          {revealed ? (
            <>
              <EyeOff className="h-3 w-3" aria-hidden="true" />
              {t('doc.maskHide')}
            </>
          ) : (
            <>
              <Eye className="h-3 w-3" aria-hidden="true" />
              {t('doc.maskShow')}
            </>
          )}
        </button>
      )}
    </span>
  );
}

export interface DocumentVerificationListProps {
  documents: DocumentCheck[] | undefined;
  checkPostId: string;
}

/**
 * Read-only display of officer-recorded (or legacy) document verification entries
 * for /history and /incidents/:id. Always distinguishes officer-recorded checks
 * from independent government verification and masks document numbers by default.
 */
export function DocumentVerificationList({
  documents,
  checkPostId,
}: DocumentVerificationListProps) {
  const { t, docTypeLabel, docStatusLabel } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );

  const allowReveal =
    currentUser?.role === 'supervisor' ||
    currentUser?.role === 'admin' ||
    (currentUser?.role === 'officer' && currentUser.checkPostId === checkPostId);

  const list = documents ?? [];

  if (list.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
        {t('doc.emptyHistory')}
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <FileCheck2 className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
          {t('doc.sectionTitle')} ({list.length})
        </p>
        <Badge variant="amber" dot={false}>
          {t('doc.officerRecordedBadge')}
        </Badge>
      </div>

      <p className="text-[11px] text-slate-600">{t('doc.noGovDisclaimer')}</p>

      <ul className="space-y-2">
        {list.map((doc, idx) => {
          const canonical = canonicalDocumentStatus(doc.status);
          const recorder = doc.verifiedBy
            ? userNameMap.get(doc.verifiedBy) ?? doc.verifiedBy
            : null;
          return (
            <li
              key={`${doc.type}-${idx}`}
              className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-navy-900">
                    {docTypeLabel(doc.type)}
                  </span>
                  <Badge variant={STATUS_BADGE[canonical]}>
                    {docStatusLabel(canonical)}
                  </Badge>
                  {doc.source === 'legacy_record' && (
                    <Badge variant="neutral" dot={false}>
                      {t('doc.legacyBadge')}
                    </Badge>
                  )}
                </div>
                {doc.expiryDate && (
                  <span className="text-[11px] text-slate-600">
                    Exp: {doc.expiryDate}
                  </span>
                )}
              </div>

              {doc.number && (
                <p className="text-[11px] text-slate-700">
                  <strong className="font-sans">{t('doc.numberLabel')}:</strong>{' '}
                  <MaskedSensitiveValue value={doc.number} allowReveal={allowReveal} />
                </p>
              )}

              {doc.remarks && (
                <p className="text-xs text-slate-800 whitespace-pre-wrap break-words">
                  {doc.remarks}
                </p>
              )}

              {recorder && (
                <p className="text-[10.5px] text-slate-500">
                  {t('doc.recordedByMeta', {
                    officer: recorder,
                    time: doc.verifiedAt ? formatDateTime(doc.verifiedAt) : '—',
                  })}
                </p>
              )}

              {doc.attachmentIds && doc.attachmentIds.length > 0 && (
                <div className="border-t border-slate-100 pt-2">
                  <MediaEvidenceList
                    mediaIds={doc.attachmentIds}
                    kindHint="document"
                    compact
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
