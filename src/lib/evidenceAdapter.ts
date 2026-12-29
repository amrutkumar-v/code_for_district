import { isBackendMode } from '../config/env';
import { apiClient, type ApiClient } from './apiClient';
import { computeSha256Hex } from './evidenceIntegrity';
import {
  getMediaFile,
  saveMediaFile,
  validateDocumentFile,
  validateInspectionVideo,
  validateVehiclePhoto,
  type MediaKind,
} from './mediaDb';

export interface PresignedUploadResponse {
  mediaId: string;
  uploadUrl: string;
  expiresAt: string;
}

export interface SignedDownloadResponse {
  downloadUrl: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  sha256?: string;
  serverVerified?: boolean;
  expiresAt: string;
}

export interface VerifyEvidenceHashResponse {
  mediaId: string;
  sha256: string;
  verificationStatus: 'local_unverified' | 'server_verified' | 'mismatch' | 'unavailable';
  verifiedAt: string;
  note?: string;
}

export interface UploadEvidenceResult {
  mediaId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  sha256?: string;
  hashSource: 'client_local' | 'server_authoritative';
  storage: 'indexeddb_demo' | 'object_storage_backend';
}

export interface UploadEvidenceOptions {
  kind: MediaKind;
  file: File;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

async function validateEvidenceFile(kind: MediaKind, file: File): Promise<number | undefined> {
  if (kind === 'video') {
    const res = await validateInspectionVideo(file);
    if (res.error) throw new Error(res.error);
    return res.durationSec;
  }
  const errorMsg =
    kind === 'document' ? validateDocumentFile(file) : validateVehiclePhoto(file);
  if (errorMsg) throw new Error(errorMsg);
  return undefined;
}

/**
 * Uploads binary directly to presigned URL using XMLHttpRequest so progress
 * events and user cancellation work cleanly without exposing storage secrets.
 */
function putWithProgress(
  uploadUrl: string,
  file: File,
  signal: AbortSignal | undefined,
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    const onAbort = () => {
      xhr.abort();
    };
    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled. Your selected file was preserved for retry.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(
          new Error(
            `Evidence upload failed (HTTP ${xhr.status}). File retained locally — please retry.`
          )
        );
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(
        new Error('Network error during evidence upload. File retained — please retry.')
      );
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Upload cancelled. Your selected file was preserved for retry.'));
    };

    xhr.send(file);
  });
}

/**
 * Unified evidence upload/download adapter (§4.4).
 * - DEMO mode: stores locally in browser IndexedDB via existing mediaDb.ts.
 * - BACKEND mode: requests presigned upload URL, PUTs directly with progress & cancellation,
 *   never exposes cloud storage secrets, and never discards evidence on failure.
 */
export function createEvidenceAdapter(client: ApiClient = apiClient) {
  return {
    async upload(opts: UploadEvidenceOptions): Promise<UploadEvidenceResult> {
      const durationSec = await validateEvidenceFile(opts.kind, opts.file);

      if (!isBackendMode()) {
        opts.onProgress?.(25);
        const rec = await saveMediaFile(opts.file, opts.kind, durationSec);
        opts.onProgress?.(100);
        return {
          mediaId: rec.id,
          name: rec.name,
          mimeType: rec.mimeType,
          sizeBytes: rec.size,
          durationSec: rec.durationSec,
          sha256: rec.sha256,
          hashSource: 'client_local',
          storage: 'indexeddb_demo',
        };
      }

      let checksumSha256: string | undefined;
      try {
        checksumSha256 = await computeSha256Hex(opts.file);
      } catch {
        checksumSha256 = undefined;
      }

      const presigned = await client.post<PresignedUploadResponse>(
        '/api/media/upload-url',
        {
          kind: opts.kind,
          fileName: opts.file.name,
          mimeType: opts.file.type || 'application/octet-stream',
          sizeBytes: opts.file.size,
          durationSec,
          checksumSha256,
        },
        { signal: opts.signal }
      );

      await putWithProgress(
        presigned.uploadUrl,
        opts.file,
        opts.signal,
        opts.onProgress
      );

      return {
        mediaId: presigned.mediaId,
        name: opts.file.name,
        mimeType: opts.file.type || 'application/octet-stream',
        sizeBytes: opts.file.size,
        durationSec,
        sha256: checksumSha256,
        hashSource: 'client_local',
        storage: 'object_storage_backend',
      };
    },

    async verifyHash(
      mediaId: string,
      expectedSha256: string,
      signal?: AbortSignal
    ): Promise<VerifyEvidenceHashResponse> {
      if (!isBackendMode()) {
        const rec = await getMediaFile(mediaId);
        if (!rec) {
          return {
            mediaId,
            sha256: '',
            verificationStatus: 'unavailable',
            verifiedAt: new Date().toISOString(),
            note: 'Binary file not available on this device.',
          };
        }
        const computed = await computeSha256Hex(rec.blob);
        const match = computed.toLowerCase() === expectedSha256.toLowerCase();
        return {
          mediaId,
          sha256: computed,
          // Client-side comparison never escalates to authoritative server_verified status.
          verificationStatus: match ? 'local_unverified' : 'mismatch',
          verifiedAt: new Date().toISOString(),
          note: match
            ? 'Local blob matches recorded SHA-256 (not server-verified).'
            : 'Local blob SHA-256 differs from recorded checksum.',
        };
      }

      return client.post<VerifyEvidenceHashResponse>(
        `/api/media/${encodeURIComponent(mediaId)}/verify`,
        { expectedSha256 },
        { signal }
      );
    },

    async resolveDownloadUrl(
      mediaId: string,
      signal?: AbortSignal
    ): Promise<{ url: string; revoke: () => void; name?: string; mimeType?: string } | null> {
      if (!isBackendMode()) {
        const rec = await getMediaFile(mediaId);
        if (!rec) return null;
        const url = URL.createObjectURL(rec.blob);
        return {
          url,
          revoke: () => URL.revokeObjectURL(url),
          name: rec.name,
          mimeType: rec.mimeType,
        };
      }

      const signed = await client.get<SignedDownloadResponse>(
        `/api/media/${encodeURIComponent(mediaId)}/url`,
        { signal }
      );
      return {
        url: signed.downloadUrl,
        revoke: () => {},
        name: signed.name,
        mimeType: signed.mimeType,
      };
    },
  };
}

export const evidenceAdapter = createEvidenceAdapter();
