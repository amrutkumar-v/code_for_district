import type { EvidenceMetadataRecord, Incident, Inspection } from '../types';

/**
 * Computes lowercase hexadecimal SHA-256 checksum for a Blob/File using the
 * browser Web Crypto API.
 *
 * IMPORTANT: Client-side hashing detects accidental or local tampering only.
 * It does NOT prove origin authenticity or legal admissibility without
 * authoritative server-side verification, private object storage, and
 * append-only access logs.
 */
export async function computeSha256Hex(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      'Web Crypto SHA-256 is unavailable in this browser context (HTTPS or localhost required).'
    );
  }
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function formatShortHash(hash: string | undefined, visible = 12): string {
  if (!hash) return '—';
  if (hash.length <= visible * 2 + 1) return hash;
  return `${hash.slice(0, visible)}…${hash.slice(-visible)}`;
}

export interface DuplicateMatchResult {
  existing: EvidenceMetadataRecord;
  matchRef: string;
}

/**
 * Finds duplicate attachments matching `sha256` strictly within the caller's
 * permitted record scope (officer = assigned check post only; supervisor/admin = district-wide).
 */
export function findDuplicateEvidenceInScope(params: {
  sha256: string;
  excludeMediaId?: string;
  evidenceRecords: EvidenceMetadataRecord[];
  inspections: Inspection[];
  incidents: Incident[];
  scopeCheckPostId?: string;
}): DuplicateMatchResult | null {
  const {
    sha256,
    excludeMediaId,
    evidenceRecords,
    inspections,
    incidents,
    scopeCheckPostId,
  } = params;
  if (!sha256) return null;

  const inspectionRefMap = new Map(inspections.map((i) => [i.id, i.refNo]));
  const incidentSet = new Set(incidents.map((i) => i.id));

  for (const rec of evidenceRecords) {
    if (excludeMediaId && rec.mediaId === excludeMediaId) continue;
    if (rec.sha256.toLowerCase() !== sha256.toLowerCase()) continue;
    if (scopeCheckPostId && rec.checkPostId !== scopeCheckPostId) continue;

    const matchRef =
      (rec.incidentId && incidentSet.has(rec.incidentId) ? rec.incidentId : undefined) ??
      (rec.inspectionId ? inspectionRefMap.get(rec.inspectionId) : undefined) ??
      rec.originalFilename ??
      rec.mediaId;

    return { existing: rec, matchRef };
  }

  return null;
}
