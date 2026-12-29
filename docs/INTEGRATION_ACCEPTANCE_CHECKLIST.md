# ECP Shivamogga — Backend Integration Acceptance Checklist (Phase 21)

Use this checklist during joint frontend ↔ backend ↔ database integration testing before approving any pilot or production deployment.

## A. Authentication, Session & MFA
- [ ] `POST /api/auth/login` accepts official credentials, sets `HttpOnly; Secure; SameSite=Strict` session cookie, and returns `User` or `{ mfaRequired: true, challengeId, method }`.
- [ ] `POST /api/auth/mfa/verify` rejects invalid/replayed 6-digit codes with HTTP `401` and issues session cookie on success.
- [ ] `GET /api/auth/me` restores active session on browser reload; returns `401` when expired/absent (frontend fails closed to `/login`).
- [ ] `POST /api/auth/logout` invalidates server session and triggers frontend `clearSensitiveBrowserStorage()`.
- [ ] CSRF token issued and validated via `X-CSRF-Token` on all `POST`, `PUT`, `PATCH`, and `DELETE` endpoints.

## B. Authorization & Data Scope
- [ ] Every endpoint enforces role + station + checkpost scope server-side (test calling `/api/admin/users` and `/api/rosters/weekly` as `officer`, `station_roster_manager`, and `supervisor`).
- [ ] `station_roster_manager` cannot read or mutate rosters outside `stationScope`, nor access command alerts/insights.
- [ ] `officer` cannot approve own corrections, close incidents, authorize seizures, or amend other checkposts' inspections.
- [ ] Missing or expired routine documents, OCR mismatches, duplicate observations, and timing anomalies never auto-create violations or seizures.

## C. Core API Wiring (Unblocking `BACKEND` Mode)
- [ ] Wire `src/lib/dataProvider.ts` mutations into Zustand store/pages (currently only `LoginPage.tsx` and `main.tsx` invoke `backendDataProvider`).
- [ ] Complete `fetchWorkspaceSnapshot()` pagination envelopes for `journeys`, `journeyEvents`, `journeyLegs`, `travelTimeAnomalies`, and Phase 9–18 collections.
- [ ] Wire `src/lib/evidenceAdapter.ts` for presigned uploads, signed expiring downloads, and server-side SHA-256 verification.
- [ ] Wire `src/lib/realtimeAdapter.ts` SSE/WebSocket connection post-auth with reconnect reconciliation.
- [ ] Replace public OSRM demo server (`router.project-osrm.org`) with self-hosted OSRM/Valhalla or authorized routing proxy.

## D. Offline Sync, Concurrency & Idempotency
- [ ] Repeated `POST` with identical `Idempotency-Key` returns cached original result without creating duplicate records.
- [ ] `PATCH`/`PUT` with stale `expectedVersion` returns HTTP `409 Conflict` including current server snapshot for human-controlled resolution.
- [ ] HTTP `429` returns `Retry-After` header respected by `OfflineSyncQueue`.
- [ ] Keep `VITE_ALLOW_OFFLINE_BACKEND_QUEUE=false` until written device-security, encryption, and retention sign-off is completed.

## E. Data Integrity, Reporting & Legal Readiness
- [ ] `cash_amount` stored as nullable numeric (`NULL` = `not_checked`, never coerced to `0`).
- [ ] `Asia/Kolkata` (`IST`) operational day boundaries match between DB queries and frontend reports.
- [ ] Consolidated report endpoint returns `uncheckedCashCount` and deduplicated incident counts.
- [ ] Immutable `audit_logs` table prevents `UPDATE`/`DELETE` and removes the 500-entry DEMO cap.
- [ ] `VITE_ALLOW_ROSTER_EXCEPTIONS=false` enforced server-side unless explicit policy authorizes admin-only exceptions.
- [ ] Obtain written sign-offs: Module 3 scope clarification, Phase 19 defaults, KSP emblem authorization, native-speaker Kannada review, official checkpost GIS coordinates, and custody SOP approval.
