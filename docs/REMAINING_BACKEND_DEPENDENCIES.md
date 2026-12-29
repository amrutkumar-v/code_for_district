# ECP Shivamogga — Remaining Backend & Database Dependencies (Phase 20)

**Workspace:** `E:\cfd-field` | **Branch:** `feat/ps04-final-completion` | **Baseline:** `b8ba7dd`
**Detailed Contracts:** See [BACKEND_HANDOVER.md](BACKEND_HANDOVER.md) and [FRONTEND_INTEGRATION_GUIDE.md](FRONTEND_INTEGRATION_GUIDE.md).

---

## 1. Critical Integration Blockers (Frontend ↔ Backend Wiring)

| Priority | Gap | Current State | Required Action |
| --- | --- | --- | --- |
| **P0** | Store mutations never call `backendDataProvider` | Only `src/pages/LoginPage.tsx` calls `backendDataProvider` (`login`, `fetchWorkspaceSnapshot`). All other routes mutate Zustand client memory only. | Wire store/page mutations to `backendDataProvider` in `BACKEND` mode with optimistic/confirmed rollback and `Idempotency-Key` headers. |
| **P0** | Incomplete `fetchWorkspaceSnapshot()` | `src/lib/dataProvider.ts` hardcodes `journeys`, `journeyEvents`, `journeyLegs`, `travelTimeAnomalies` to `[]` and omits Phase 9–18 collections (evidence, corrections, seizures, coordination, audit, deployments, reinforcements, insights, personnel, shifts, rosters). | Finalize pagination envelopes (`{ items, total, page, pageSize }`) and wire paginated fetches for all active domains. |
| **P0** | Session restore on reload in `BACKEND` mode | `src/main.tsx` registers `onUnauthorized` handler but does not call `backendDataProvider.getCurrentUser()` on startup. | Hydrate HttpOnly cookie session via `GET /api/auth/me` before clearing protected routes. |
| **P0** | `src/lib/evidenceAdapter.ts` is unwired | Zero UI components import `evidenceAdapter`; uploads call browser `mediaDb.ts` directly even in `BACKEND` mode. | Route photo/PDF/video uploads, signed downloads, and server hash verification through `evidenceAdapter` in `BACKEND` mode. |
| **P0** | `src/lib/realtimeAdapter.ts` is unwired | Zero UI components connect `createRealtimeAdapter`; sync uses DEMO-only `localStorage` storage events. | Connect SSE/WebSocket adapter after authentication in `BACKEND` mode with reconnect reconciliation. |
| **P0** | `auditLogs` retention & authoritativeness | Local demo caps `auditLogs` at `500` entries and stamps `'demo_local'`. | Backend must maintain immutable, append-only DB audit tables and return server-verified actor/timestamp/source metadata. |

---

## 2. Backend API & Schema Dependencies

1. **Auth & RBAC:** `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, server-side enforcement of `officer`, `station_roster_manager` (station-scoped!), `supervisor`, and `admin` permissions across every endpoint.
2. **Inspections (Phase 19 fields):** Persist nullable `cash_amount` (NULL = `not_checked`, NEVER coerce to `0`), `inspection_mode` (`quick | detailed`), `cash_check_status`, `quick_findings` (validate `nothing_found` mutual exclusivity), `optional_fields_status`, `documents[].notRequiredReason`, `Idempotency-Key`, and atomic DB-generated `SHV-YYYY-NNNN` refNos.
3. **Journeys & TTAD:** `GET/POST /api/journeys`, `POST /api/journeys/:id/arrivals`, `PATCH /api/journey-alerts/:id`, `PATCH /api/travel-time-anomalies/:id`.
4. **Routing Proxy:** `POST /api/routing/estimate` (self-hosted OSRM/Valhalla or authorized proxy; zero PII).
5. **Incidents, Seizures & Corrections:** First-class `findingDisposition` and `closureReason` fields on `Incident`; transactional custody ledger for `SeizureItemRecord`; immutable original inspection records + correction approval history.
6. **Evidence Storage:** `POST /api/media/upload-url`, `GET /api/media/:id/url`, `POST /api/media/:id/verify` (server-side SHA-256 verification, MIME magic-byte check, SVG rejection, antivirus scan).
7. **Coordination & Reinforcements:** Scoped `/api/coordination/messages`, `/acknowledge`, `/resolve`, `/api/coordination/reinforcements`, transactional temporary assignment creation preventing overlaps.
8. **Multi-Department Rosters (Phase 18):** `/api/rosters/personnel`, `/shifts`, `/role-requirements`, `/weekly`, `/:id/assignments`, `/:id/publish` with transactional overlap checks across overnight shifts and station-scoped permissions.
9. **Consolidated Reporting & Insights:** `GET /api/reports/consolidated` (must include `uncheckedCashCount` and deduplicated incident totals); `GET /api/analytics/insights` (aggregate-only SQL views, zero individual scoring).
10. **Error & Rate-Limit Contract:** Standard JSON error envelope `{ code, message, details }`, `Retry-After` on HTTP `429`, CSRF protection for cookie auth.

---

## 3. Non-Code / Policy Approvals Pending

- **Module 3 Scope Clarification:** Written confirmation reconciling official PS-04 document verification wording vs police officer request to keep routine RC/DL/insurance optional.
- **Phase 19 Defaults:** Sign-off on `VITE_REQUIRE_DRIVER_QUICK_MODE` and `VITE_REQUIRE_DOC_NOT_REQUIRED_REASON` (currently both `false`).
- **KSP Emblem Authorization:** Written organizer approval for displaying the supplied Karnataka State Police emblem asset (`public/branding/ksp-emblem.jpg`).
- **Native-Speaker Kannada Review:** Verify terms listed in `KANNADA_TERMS_PENDING_REVIEW` (`src/i18n/kn.ts`).
- **Verified Checkpost Coordinates:** Replace illustrative `DEMO` pins with official district police coordinates.
- **Legal/SOP Custody Review:** Confirm authorized seizure/custody statuses and retention rules.
