/** BACKEND mode evidence: private server storage, authorised short-lived download links. */
import { ENV_CONFIG } from '../config/env';
import { apiClient, ApiError } from './apiClient';
import type { MediaKind, StoredMediaRecord } from './mediaDb';

export async function uploadServerMedia(
  id: string,
  file: File,
  kind: MediaKind,
  durationSec?: number,
  onProgress?: (percent: number) => void
): Promise<StoredMediaRecord> {
  const csrf = /(?:^|; )ecp_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const query = new URLSearchParams({ kind, name: file.name });
  // XMLHttpRequest, not fetch: only it reports upload progress.
  const body = await new Promise<{ name: string; mimeType: string; size: number; sha256: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${ENV_CONFIG.apiBaseUrl}/api/media/${id}?${query}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => reject(new ApiError({ status: 0, message: 'The server could not be reached. Check the connection and retry.' }));
    xhr.onload = () => {
      let parsed: { code?: string; message?: string } & Record<string, unknown> = {};
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        // A proxy error page is not JSON; the status below still reports the failure.
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(parsed as never);
      else reject(new ApiError({ status: xhr.status, code: parsed.code as never, message: parsed.message ?? 'Upload failed.' }));
    };
    xhr.send(file);
  });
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
