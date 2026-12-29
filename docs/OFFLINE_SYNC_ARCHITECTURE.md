# ECP Shivamogga — Offline-First Sync Architecture & Conflict Resolution (Phase 21)

**Workspace:** `E:\cfd-field` | **Branch:** `feat/ps04-final-completion`
**Modules:** [`src/lib/syncQueue.ts`](../src/lib/syncQueue.ts), [`public/sw.js`](../public/sw.js), [`src/lib/apiClient.ts`](../src/lib/apiClient.ts)

> **Important Honesty Note:** Actual cross-device backend synchronization is **BLOCKED** pending delivery of centralized backend REST/SSE/WebSocket endpoints. The frontend offline shell, durable queue contract, idempotency, backoff, auth-pause, and conflict-resolution state machine are fully implemented and tested against isolated mocks.

---

## 1. Two-Layer Offline Architecture

| Layer | File | What It Caches / Stores | Strict Privacy Guard |
| --- | --- | --- | --- |
| **Application Shell Service Worker** | `public/sw.js` | Static app shell (`/`, `/index.html`, `/favicon.svg`), hashed `/assets/*`, self-hosted fonts, `/geo/*.geojson`, `/ocr/*`, `/branding/*`. | **NEVER** caches `/api/*`, mutations (`POST`/`PUT`/`PATCH`/`DELETE`), evidence URLs, or cross-origin dynamic responses. Registered only in production builds (`import.meta.env.PROD`). |
| **Durable Scoped Sync Queue** | `src/lib/syncQueue.ts` | Queued mutations (`inspection`, `inspection_amendment`, `incident_update`, `coord_message`, `roster_assignment`) keyed by `mutationId` inside IndexedDB (`ecpms_sync_queue_v1`, with in-memory fallback). | In `BACKEND` mode, **disabled by default** unless `VITE_ALLOW_OFFLINE_BACKEND_QUEUE=true` is explicitly enabled after approving device-security, encryption, retention, and access-control policies. |

---

## 2. Queue State Machine

```text
  enqueue() ──► pending ──► syncing ──► synced
                   ▲           ├── 401 ──► paused_auth ── resumeAfterReauth(sameUserId) ──► pending
                   │           ├── 409 ──► conflict ── resolveConflict(human decision + note) ──► pending | synced
                   │           ├── 0/429/502/503/504 (< maxAttempts) ──► pending (bounded backoff + Retry-After)
                   │           └── 4xx (non-401/409/429) or maxAttempts ──► failed
```

---

## 3. Core Reliability & Security Guarantees

1. **Cross-account isolation:** Every queued record stores `ownerUserId`. `flushForUser(activeUserId)`, `resumeAfterReauth(activeUserId)`, `getSummary(userId)`, and `resolveConflict({ actorUserId })` strictly ignore or reject mutations owned by any other account.
2. **Deduplication & idempotency:** Each item carries a unique `mutationId` and `idempotencyKey` (passed in the `Idempotency-Key` HTTP header). Re-enqueueing the same `(ownerUserId, idempotencyKey)` returns the existing record without creating a duplicate.
3. **Bounded exponential backoff + `Retry-After`:** `computeSyncBackoffMs(attempt)` scales `1s → 2s → 4s → 8s ...` capped at `60s` with bounded jitter. On HTTP `429`, `ApiError.retryAfterMs` takes precedence when larger.
4. **Automatic pause on expired session (`401`):** Halts flushing and transitions all remaining `pending`/`syncing` items for that user to `paused_auth` — never drops offline field work when a token expires.
5. **Human-controlled HTTP `409` conflict resolution:** Captures `serverSnapshot` alongside the local `payload`. Requires an authenticated same-owner actor and a mandatory `note`. Supports:
   - `keep_server` — marks mutation resolved without overwriting server data.
   - `discard_local` — discards local attempt with recorded reason.
   - `retry_local_with_note` — assigns a fresh `idempotencyKey`, clears stale `expectedVersion`, and re-queues for human-reviewed retry.
6. **Backend privacy wipe:** `clearSensitiveBrowserStorage()` clears `sessionStorage` and all `ecpms_*` `localStorage` keys (preserving only non-sensitive `ecpms_lang_v1`) upon `logout()` or `markSessionExpired()` in `BACKEND` mode.

---

## 4. Required Backend API Support

- Enforce unique `Idempotency-Key` per `(user_id, endpoint)` with stored response replay (`200`/`201`) so repeated sync attempts never create duplicate inspections/incidents.
- Return `version` (or `ETag` / `updatedAt`) on mutable resources and accept `expectedVersion` (or `If-Match`) on `PATCH`/`PUT`, responding `409 Conflict` with `{ code: 'CONFLICT', message, details: <currentServerSnapshot> }` on mismatch.
- Return `Retry-After` header (seconds or HTTP-date) on HTTP `429`.
