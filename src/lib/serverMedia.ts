/** BACKEND mode evidence: private server storage, authorised short-lived download links. */
import { ENV_CONFIG } from '../config/env';
import { apiClient, ApiError } from './apiClient';
import type { MediaKind, StoredMediaRecord } from './mediaDb';

export async function uploadServerMedia(
  id: string,
  file: File,
  kind: MediaKind,
  durationSec?: number
): Promise<StoredMediaRecord> {
  const csrf = /(?:^|; )ecp_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const query = new URLSearchParams({ kind, name: file.name });
  const res = await fetch(`${ENV_CONFIG.apiBaseUrl}/api/media/${id}?${query}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf },
    body: file,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError({ status: res.status, code: body.code, message: body.message ?? 'Upload failed.' });
  return {
    id, kind, name: body.name, mimeType: body.mimeType, size: body.size, blob: file, durationSec,
    sha256: body.sha256, createdAt: new Date().toISOString(),
  };
}

export async function getServerMedia(id: string): Promise<StoredMediaRecord | null> {
  let meta: { downloadUrl: string; name: string; mimeType: string; sizeBytes: number; kind: MediaKind; sha256: string; createdAt: string };
  try {
    meta = await apiClient.get(`/api/media/${encodeURIComponent(id)}/url`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
  const res = await fetch(`${ENV_CONFIG.apiBaseUrl}${meta.downloadUrl}`, { credentials: 'include' });
  if (!res.ok) throw new ApiError({ status: res.status, message: 'Could not download the evidence file.' });
  return {
    id, kind: meta.kind, name: meta.name, mimeType: meta.mimeType, size: meta.sizeBytes,
    blob: await res.blob(), sha256: meta.sha256, createdAt: meta.createdAt,
  };
}
