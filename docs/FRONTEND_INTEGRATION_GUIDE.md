# Frontend Integration Guide — ECP Shivamogga

This guide documents how to connect the **feature-frozen** ECP Shivamogga frontend (Phases 1–4 complete on `feat/vehicle-journeys`) to the centralized backend without major architectural changes.

See [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md) for full relational schemas, PostGIS columns, RBAC rules, and endpoint contracts.

---

## Inspection scope (revised)

Vehicle document verification is outside the inspection scope. `POST /api/inspections` receives `documents: []`, `result` of `cleared` or `suspected`, no `overrideReason`, and a new optional `evidenceIds[]` for PDF evidence, which the backend must persist. Records saved earlier may still hold document data and `result: 'document_issue'`; keep returning them unchanged. The frontend shows those as not a violation. Full table: [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md), "Contract changes to agree with the backend".

## 1. Environment Variables

Copy [.env.example](../.env.example) to `.env.local`. **Never place API keys, storage secrets, or signing credentials in `VITE_*` variables.**

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_DATA_MODE` | `demo` | `demo` (fictional `localStorage` + `IndexedDB`) or `backend` (REST + SSE/WS). |
| `VITE_API_BASE_URL` | `""` | Base URL for backend API calls (empty uses same-origin proxy). |
| `VITE_REALTIME_URL` | `/api/events/stream` | Full URL for SSE (`EventSource`) or WebSocket (`ws://` / `wss://`). |
| `VITE_REALTIME_PROTOCOL` | `sse` | `sse` or `ws`. |
| `VITE_API_TIMEOUT_MS` | `12000` | Per-request timeout in ms (`1000`–`120000`). |
| `VITE_ENABLE_RELEVANT_DOC_CHECKS` | `true` | Configurable Module 3 toggle enabling the collapsed-by-default **Relevant Document Verification** panel on `/inspect` (set `false` to hide without code edits). |

---

## 2. Data-Provider Mode Selection (`demo` vs `backend`)

- **`demo` mode (default):** Hydrates fictional seed data from `src/data/`, persists mutations in `localStorage`, stores evidence binaries in `IndexedDB` (`src/lib/mediaDb.ts`), and enables same-browser `storage` cross-tab sync (`attachCrossTabSync()`).
- **`backend` mode:** Initializes empty arrays until verified backend responses succeed. **Never silently falls back to fictional records on API failure.** Disables the demo account picker, `resetDemoData()`, and cross-tab `localStorage` sync to prevent accidental contamination of production data.

---

## 3. Integration Adapter Locations

| Concern | File | Key Exports / Behavior |
| --- | --- | --- |
| Runtime env config | `src/config/env.ts` | `ENV_CONFIG`, `isBackendMode()`, `isDemoMode()`, `assertDemoModeOnly()` |
| Typed HTTP client | `src/lib/apiClient.ts` | `apiClient`, `ApiError`, `generateIdempotencyKey()`, `credentials: 'include'`, `AbortController` timeouts + caller cancellation, `onUnauthorized` (`401`) listener, GET-only safe retries (never retries mutations without explicit opt-in + `Idempotency-Key`) |
| Backend data provider | `src/lib/dataProvider.ts` | `DataProvider`, `backendDataProvider` wired to every endpoint in `BACKEND_HANDOVER.md` (§4, §7, §8, §9) |
| Real-time stream adapter | `src/lib/realtimeAdapter.ts` | `createRealtimeAdapter()` supporting SSE/WS, bounded exponential backoff (`1s → 30s`, max 10 retries), event-ID deduplication, stale-event rejection per journey, browser offline detection, and `onReconnect` reconciliation |
| Evidence upload adapter | `src/lib/evidenceAdapter.ts` | `evidenceAdapter` wrapping presigned upload flow (`POST /api/media/upload-url` → `PUT` via `XMLHttpRequest` with progress & cancellation → `GET /api/media/:mediaId/url`), preserving 10 MB PDF/photo and 20 MB / 15 s video limits, retaining files on failure |
| App state & auth lifecycle | `src/store.ts` | `dataMode`, `sessionStatus`, `connectionStatus`, `lastSyncError`, `hydrateBackendSnapshot()`, `markSessionExpired()`, `setAuthenticatedUser()` |
| Route guards | `src/components/layout/ProtectedRoute.tsx` | Handles `loading` spinner, `expired` redirect (`/login?expired=1`), and unauthorized role screens |
| Shell status & errors | `src/components/layout/AppLayout.tsx` | Dynamic `DEMO Mode` vs `Backend Mode • <status>` badge + global synchronization error banner |

---

## 4. Integration Points & Remaining Backend Dependencies

1. **Authentication (`src/pages/LoginPage.tsx`, `src/main.tsx`):** `POST /api/auth/login` (HttpOnly cookie default; optional bearer hook via `apiClient.setAccessTokenGetter`), `POST /api/auth/logout`, `GET /api/auth/me`. `401` triggers `markSessionExpired()` globally.
2. **Real-time events:** Instantiate `createRealtimeAdapter` after authenticated hydration in `backend` mode; invoke `hydrateBackendSnapshot()` in `onReconnect` to reconcile missed events.
3. **Unresolved contract items to confirm with backend developer:**
   - First-class `findingDisposition` and `closureReason` fields on `Incident` responses (currently parsed from `timeline[].note`).
   - Unified pagination envelope (`{ items, total, page, pageSize }` vs bare array) across `/api/inspections`, `/api/incidents`, and `/api/journeys`.
   - Exact credential field names on `POST /api/auth/login` (`identifier` + `password` vs SSO token).
   - Authenticated backend routing proxy replacing public `router.project-osrm.org` demo server calls in `src/lib/routingService.ts`.

---

## 5. Local Startup & Production Build Commands

```bash
# Install dependencies
npm install

# Run frontend in DEMO mode (default)
npm run dev

# Typecheck and build production bundle
npm run typecheck
npm run build

# Preview production build locally
npx vite preview --port 4173 --strictPort
```

For `backend` mode testing, set `VITE_DATA_MODE=backend` and `VITE_API_BASE_URL=http://localhost:<port>` in `.env.local` and run `npm run dev`.

---

## 6. Final PS-04 Completion Integration Points (Phases 8–13)

All new frontend adapters are wired into `src/lib/dataProvider.ts`, `src/lib/evidenceAdapter.ts`, and `src/lib/realtimeAdapter.ts` (see [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md) §10 for full schemas and invariants):

| Feature | Frontend Module / Adapter | Backend Endpoint Contract |
| --- | --- | --- |
| Bilingual EN/KN & preference | `src/i18n/` + `src/assets/fonts/noto-sans-kannada-*.woff2` | `PUT /api/users/me/preferences` (`{ language: 'en' \| 'kn', updatedAt }`) |
| SHA-256 hashing & verification | `src/lib/evidenceIntegrity.ts`, `evidenceAdapter.verifyHash()`, `EvidenceGallery.tsx` | `POST /api/evidence/metadata`, `POST /api/media/:mediaId/verify` |
| Inspection corrections & audit | `InspectionCorrectionPanel.tsx`, `dataProvider.requestInspectionCorrection / reviewInspectionCorrection / fetchAuditLogs` | `POST /api/inspections/:id/corrections`, `PATCH /api/inspection-corrections/:id`, `GET /api/audit-logs` |
| Daily consolidated reporting | `src/pages/ReportsPage.tsx` (8 tabs, UTF-8 BOM CSV, zero-truncation print PDF) | `GET /api/reports/consolidated` |
| Digital seizure & custody | `src/components/seizure/SeizureCustodyPanel.tsx` | `GET / POST /api/seizures`, `PATCH /api/seizures/:id` (supervisor/admin auth required for enforcement dispositions) |
| Operational coordination | `src/components/coordination/CoordinationPanel.tsx`, `AppLayout.tsx` notification drawer, `realtimeAdapter` `onDomainEvent` | `GET / POST /api/coordination/messages`, `.../acknowledge`, `.../resolve`, SSE/WS events |
| Module 3 optional doc verification | `RelevantDocumentsPanel.tsx`, `DocumentVerificationList.tsx`, `src/lib/documentUtils.ts`, `Inspection.documents[]` & `transportDocObservation?` | Persist additive `DocumentCheck` fields (`type`, `number`, `expiryDate?`, `status`, `remarks?`, `attachmentIds?[]`, `verifiedBy?`, `verifiedAt?`, `source?`); mask sensitive numbers; append `documents.recorded` audit entry omitting raw numbers; never auto-flag violations |

---

## 7. Phase 15 Integration Points — Dynamic Checkposts, Weekly Deployments & Reinforcement

All Phase 15 methods are already declared on `DataProvider` and wired in `backendDataProvider` (`src/lib/dataProvider.ts`) and `DomainRealtimeEnvelope` (`src/lib/realtimeAdapter.ts`). See [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md) §11 for SQL schemas, GiST overlap constraints, RBAC matrix, and transaction rules.

| Feature | Frontend Module / Component | Backend Endpoint Contract |
| --- | --- | --- |
| Dynamic checkpost fields & date extension | `src/pages/CheckPostsPage.tsx` (`Registry` tab, Add/Edit modal, Extend modal) | `POST /api/checkposts`, `PATCH /api/checkposts/:id`, `PATCH /api/checkposts/:id/extend` (`admin` only) |
| Weekly 7-day officer deployment & overlap guard | `src/components/checkposts/WeeklyDeploymentPanel.tsx` (`/checkposts?tab=weekly`), `src/lib/deploymentEngine.ts` | `GET /api/deployments/assignments`, `POST /api/deployments/assignments` (`409` on overlap unless authorized early reassignment), `POST /api/deployments/assignments/:id/renew` |
| Administrative deployment audit history | `src/pages/CheckPostsPage.tsx` (`Admin Audit History` tab) | `GET /api/audit-logs?entityType=check_post,officer_assignment,reinforcement_request` |
| Reinforcement request lifecycle | `src/components/coordination/ReinforcementRequestsView.tsx` inside `CoordinationPanel.tsx` | `GET / POST /api/coordination/reinforcements`, `PATCH /api/coordination/reinforcements/:id` (supervisor: `acknowledge`/`reject`; admin: `approve`/`fulfill`/`close` + temp assignments) |
| Personnel staffing summary & notifications | `src/components/command/PersonnelAllocationSummary.tsx` (`DashboardPage.tsx`), `AppLayout.tsx` notification bell | `GET /api/deployments/summary` (`supervisor`/`admin` only; never returned to `officer`) + SSE/WS events `assignment.*`, `checkpost.extended`, `reinforcement.*` |

**Important backend invariants:**
1. Never auto-terminate active checkpost coverage when a weekly cycle expires — return expired rows for admin renewal.
2. Never auto-redeploy personnel from traffic or anomaly counts — require human approval with `note`.
3. Hydrate `officerAssignments` and `reinforcementRequests` as part of initial backend snapshot (or parallel fetch) restricted by the authenticated user's role scope.

---

## 8. Phases 16 & 17 Integration Points — Intelligent Inspection Assistant & Operational Insights

| Feature | Frontend Module / Component | Backend Endpoint Contract |
| --- | --- | --- |
| Self-hosted local OCR assets | `public/ocr/` (`worker.min.js`, `tesseract-core-*-lstm.wasm.js`, `eng.traineddata.gz`, Apache-2.0) | Zero server upload — served statically with cache headers |
| Plate & Document OCR review | `src/lib/ocrAssistant.ts`, `PlateOcrPanel.tsx`, `DocumentOcrAssistantModal.tsx`, `RelevantDocumentsPanel.tsx` | `POST /api/inspections/:id/ocr-reviews` (redacted previews, never govt-verified) |
| Configurable duplicate detection | `src/lib/duplicateDetection.ts`, `InspectPage.tsx` duplicate modal | `POST /api/inspections/:id/duplicate-acknowledgement` |
| Explainable operational insights | `src/lib/anomalyAnalytics.ts`, `OperationalInsightsPanel.tsx` (`DashboardPage.tsx`), `AppLayout.tsx` notification bell, `DistrictAnalyticsPanel.tsx` | `GET /api/analytics/insights`, `POST /api/analytics/insights/:dedupKey/review` (`supervisor`/`admin` only) |
| Filtered report deep links | `ReportsPage.tsx` reads `?from=&to=&checkPostId=&category=` | `GET /api/reports/consolidated` |

---

## 9. Phase 18 Integration Points — Multi-Department Shifts & Weekly Rosters *(Feature Freeze)*

All Phase 18 contracts are wired in `src/lib/dataProvider.ts` and documented in [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md) §13.

| Feature | Frontend Module / Component | Backend Endpoint Contract |
| --- | --- | --- |
| Multi-department personnel (6 roles / 4 depts) | `RosterManagementPanel.tsx` (`CheckPostsPage.tsx?tab=rosters`) | `GET / POST /api/rosters/personnel`, `PATCH /api/rosters/personnel/:id` |
| 24-hour shift & 6-role config | `RosterManagementPanel.tsx` (`Shifts & roles` modal), `src/lib/rosterEngine.ts` | `GET / PUT /api/rosters/shifts`, `PUT /api/rosters/role-requirements` |
| Weekly roster calendar, validation & publish | `RosterManagementPanel.tsx`, `src/pages/ReportsPage.tsx` (`Rosters & Shifts` tab) | `GET / POST /api/rosters/weekly`, `POST .../assignments`, `POST .../publish` |
| Personal officer shift card | `src/components/checkposts/OfficerMyDeploymentCard.tsx` (`/inspect`) | Scoped own-row view from `GET /api/rosters/weekly` |
| Role/department reinforcement workflow | `src/components/coordination/ReinforcementRequestsView.tsx` | Extended `POST/PATCH /api/coordination/reinforcements` (`requiredRole`, `requiredDepartment`, `assignedPersonnelIds`, `tempShiftId`) |

---

## 10. Phase 19 Integration Points — Quick & Detailed Inspection Modes *(Final Feature Freeze)*

- **Shared endpoint & state:** Both **Quick Inspection** (`QuickInspectionView.tsx`, default) and **Detailed Inspection** run inside `InspectPage.tsx` and submit via `POST /api/inspections` with the same `Idempotency-Key` header.
- **Policy env flags:**
  - `VITE_REQUIRE_DRIVER_QUICK_MODE` (`false` default — pending organizer confirmation)
  - `VITE_REQUIRE_DOC_NOT_REQUIRED_REASON` (`false` default)
- **Null-safe cash handling:** Consumers of `Inspection.cashAmount` must handle `null` alongside `cashCheckStatus: 'not_checked'` and never coerce unexamined cash to `0`.
- **Reporting compatibility:** `ReportsPage.tsx` displays `uncheckedCashCount` separately in KPI strip details and exports `Cash Status` + nullable `Declared Cash (INR)` in CSV.


---

## 11. Phase 21 Integration Hardening Updates

- **Startup Session Restore (`src/main.tsx`):** In `BACKEND` mode, startup calls `GET /api/auth/me` and fails closed to `/login` on `401`/error with zero demo fallback.
- **Sensitive Storage Wipe:** `clearSensitiveBrowserStorage()` clears `sessionStorage` and all `ecpms_*` `localStorage` keys (except `ecpms_lang_v1`) on `logout()` / `markSessionExpired()` in `BACKEND` mode.
- **Service Worker (`public/sw.js`):** Registered in production builds only; caches static shell, fonts, `/geo/*.geojson`, `/ocr/*`, and `/branding/*`, and explicitly skips `/api/*` and mutations.
- **Policy Flags added in `.env.example`:** `VITE_ALLOW_OFFLINE_BACKEND_QUEUE=false`, `VITE_ALLOW_ROSTER_EXCEPTIONS=false`, `VITE_ENABLE_MFA_UI=true`.
- **Security Headers (`vercel.json`):** Added `Content-Security-Policy` (supporting `'wasm-unsafe-eval'` for local Tesseract WASM), `Strict-Transport-Security`, `Permissions-Policy` (`camera=(self)`), and `Cache-Control: no-cache` for `/sw.js`.
- **See also:** [OFFLINE_SYNC_ARCHITECTURE.md](OFFLINE_SYNC_ARCHITECTURE.md), [SECURITY_REQUIREMENTS_MATRIX.md](SECURITY_REQUIREMENTS_MATRIX.md), and [INTEGRATION_ACCEPTANCE_CHECKLIST.md](INTEGRATION_ACCEPTANCE_CHECKLIST.md).
