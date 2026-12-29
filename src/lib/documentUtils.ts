import type { DocumentCheck, DocumentStatus } from '../types';

/**
 * Masks sensitive identification or document numbers so only the trailing
 * characters remain visible by default (e.g. `KA1420190012345` -> `•••••••••••2345`).
 * Short strings (<= 4 chars) are masked completely except the last character.
 */
export function maskSensitiveNumber(raw: string | undefined | null): string {
  const clean = (raw ?? '').trim();
  if (!clean) return '—';
  if (clean.length <= 4) {
    return `${'•'.repeat(Math.max(1, clean.length - 1))}${clean.slice(-1)}`;
  }
  const keep = 4;
  return `${'•'.repeat(Math.min(10, clean.length - keep))}${clean.slice(-keep)}`;
}

/**
 * Normalizes legacy `'mismatch'` status to canonical `'inconsistent'` for UI rendering.
 */
export function canonicalDocumentStatus(
  status: DocumentStatus
): Exclude<DocumentStatus, 'mismatch'> {
  return status === 'mismatch' ? 'inconsistent' : status;
}

/**
 * True if an officer recorded any meaningful check on a document row beyond an
 * empty default `not_checked` placeholder.
 */
export function isMeaningfulDocumentCheck(doc: DocumentCheck): boolean {
  return (
    doc.status !== 'not_checked' ||
    doc.number.trim() !== '' ||
    Boolean(doc.expiryDate?.trim()) ||
    Boolean(doc.remarks?.trim()) ||
    Boolean(doc.attachmentIds && doc.attachmentIds.length > 0)
  );
}

/**
 * Builds an audit-safe summary string that NEVER includes raw document/ID numbers.
 */
export function summarizeDocumentChecksForAudit(docs: DocumentCheck[]): string {
  if (docs.length === 0) return 'No optional document checks recorded.';
  return docs
    .map((d) => {
      const attachCount = d.attachmentIds?.length ?? 0;
      const attachPart = attachCount > 0 ? ` (${attachCount} file(s))` : '';
      return `${d.type}:${canonicalDocumentStatus(d.status)}${attachPart}`;
    })
    .join(', ');
}
