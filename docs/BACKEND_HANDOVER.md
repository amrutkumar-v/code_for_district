# Backend Handover — Election Check Post Management System (Integrated Frontend)

This document defines the frontend data contracts, store integration points, authentication/RBAC expectations, evidence storage contracts, module-level API requirements, OCR notes, and prototype limitations for the **integrated application** (`field-operations` fast-forwarded to `senior-side` at `467722b`).

> **Scope note:** No backend services, Supabase SDKs, or real government vehicle/ID API integrations are implemented in this repository. All persistence currently runs in the browser using `localStorage`, `sessionStorage`, and `IndexedDB`. All sample locations, vehicles, and incidents are **fictional prototype data**.

---

## Inspection scope (revised)

Routine vehicle document verification (RC Book, Driving Licence, Insurance, other permits) is **not** part of the election check post inspection, following direct police officer feedback. The frontend collects no document numbers, expiry dates, statuses, remarks or routine document uploads.

The inspection has six sections: vehicle (with OCR); driver and passengers; journey; cash, goods and remarks; photos, video and PDF evidence; decision.

### Contract changes to agree with the backend

No existing field or enum value was removed from the data model, so stored records stay readable. The behaviour changes are:

| Contract item | Frontend now | Backend action needed |
| --- | --- | --- |
| `Inspection.documents` | Always sends `[]` | Accept an empty array; do not require document entries |
| `Inspection.result` | Writes only `cleared` or `suspected` | Keep accepting `document_issue` on stored records; treat it as not a violation (counted with `cleared`, including in `result=cleared` filters) |
| `Inspection.issues` | Never includes `document_issue` | Keep accepting it on stored records |
| `Inspection.overrideReason` | Never sent | Remove the rule that required it for flagged documents |
| `Inspection.evidenceIds?` | **New, optional.** Media IDs of PDF evidence | **Persist this field.** Without it, PDFs on cleared inspections are lost (suspected ones are also listed in `Incident.evidence`) |
| Vehicle history `flaggedDocCount` | Not read or shown | May be dropped |
| Report `category=document_issue` | Not offered | May be dropped |

---

## 1. Existing Data Contracts (`src/types.ts`)

| Entity | Key Fields | Notes |
| --- | --- | --- |
| `User` | `id`, `name`, `role` (`officer \| supervisor \| admin`), `checkPostId?` | Kept bi-directionally synced with `CheckPost.officerIds` in `src/store.ts`. |
| `CheckPost` | `id`, `name`, `lat`, `lng`, `policeStation`, `category`, `status` (`active \| inactive`), `officerIds[]` | Coordinates are fictional Shivamogga sample positions. |
| `DocumentCheck` | `type`, `number`, `expiryDate?`, `status`, `remarks?`, `attachmentIds?` | **Deprecated, read-only.** Kept so earlier records parse; new inspections send `documents: []`. |
| `Inspection` | `id`, `refNo`, `checkPostId`, `officerId`, `createdAt`, `vehicleNo`, `vehicleType`, `make`, `driver`, `passengers[]`, `purpose`, `destination`, `documents[]` (always `[]` now), `cashAmount`, `cashPurpose?`, `goods`, `photos[]`, `photoIds?`, `videoId?`, `evidenceIds?`, `issues?`, `issueDescription?`, `remarks`, `result` (`cleared \| suspected`; `document_issue` on earlier records only) | `photos[]` retains legacy inline SVG placeholders from sample data; new uploads store IndexedDB IDs in `photoIds[]`, `videoId`, and `evidenceIds[]`. |
| `Incident` | `id`, `inspectionId`, `checkPostId`, `category` (`cash \| liquor \| drugs \| weapons \| other`), `description`, `evidence[]`, `status` (`reported \| acknowledged \| investigating \| closed`), `assignedTo?`, `createdAt`, `timeline[]` | Created atomically with an inspection when a problem is reported. Currently has **no** dedicated `lat`/`lng`, `closureReason`, `findingDisposition`, or structured `evidenceItems[]`. |

---

## 2. Implemented Demo Functionality vs Backend-Dependent Functionality

| Module / Route | Implemented in Frontend Prototype (Demo) | Requires Backend Integration for Production |
| --- | --- | --- |
| **Login** (`/login`) | Role-filtered demo account picker; per-tab session in `sessionStorage`; role-based redirect (`officer` → `/inspect`, `supervisor` → `/dashboard`, `admin` → `/admin`); demo data reset. | Credential/SSO authentication, password hashing/MFA, HttpOnly session cookie or JWT, refresh/revocation, login audit log, rate limiting. |
| **Vehicle Inspection** (`/inspect`) | Manual form, client-side Tesseract.js OCR assist (confirm/edit/cancel), normalized repeat-vehicle history (`normalizeVehicleNo`), per-doc/photo/video upload to IndexedDB (10 MB docs/photos, 1 video ≤ 15 s & ≤ 20 MB), device-local auto-saved draft + discard modal, green `All clear` (override warning/reason for flagged docs) vs red `Problem found` (multi-issue rules), duplicate check (5-min window), atomic `submitInspection`. | Server-generated sequential `refNo` & timestamps, `Idempotency-Key` deduplication, signed object-storage upload URLs, server-side file type/size/duration verification, optional Vahan/government lookup via authorized proxy, cross-device vehicle history query, cross-device draft sync (optional). |
| **Inspection History** (`/history`) | Officer scoped to assigned `checkPostId`; supervisor/admin district-wide; normalized plate/ref/driver search; date/post/vehicle-type/outcome filters; detail modal with `MediaEvidenceList` and repeat-vehicle summary. | Server-enforced RBAC scoping on `GET /api/inspections`, server-side pagination/sorting, signed download URLs for cross-device evidence. |
| **Command Dashboard** (`/dashboard`) | Real-time KPI cards (`cleared`, `suspected`, cash), Recharts stacked breakdowns by check post and vehicle type, unacknowledged reported alert queue with inline Acknowledge, live cross-tab arrival banners (`storage` event), full-width Check Post Summary table linking to `/map?post=...`, Live Activity Feed. | WebSocket/SSE push stream across devices, server-aggregated KPI/chart endpoints for large datasets, server-verified incident acknowledgement timestamps. |
| **GIS Command Map** (`/map`) | Interactive Leaflet + OpenStreetMap map with `Active`/`Inactive` text-labeled check post pins, linked incident pins staggered below parent check post with dashed connectors and disclaimer, filters (status, police station, incident status, search), custom zoom/fit/reset controls, offline tile-error notice, `?post=` deep-link. | Exact optional `incidentLat`/`incidentLng` coordinates (if GPS capture is required), live WebSocket updates, optional self-hosted/cached map tiles for offline command rooms. |
| **Incidents Queue** (`/incidents`) | Clickable status summary cards (`reported`, `acknowledged`, `investigating`, `closed`), search, multi-filter (category, status, check post, officer, date range), sortable columns, responsive mobile cards, finding badge sync (`Confirmed violation` / `Not confirmed` / `Suspected violation`) parsed from timeline. | Server-side search/filter/sort/pagination, first-class `findingDisposition` column so UI does not parse timeline text. |
| **Incident Detail** (`/incidents/:id`) | Linked inspection summary, `EvidenceGallery` (IndexedDB images/PDFs/videos + legacy inline SVGs + text log refs + missing-device fallback), supervisor/admin assignment & status transitions (read-only for `officer`), supervisory review notes, chronological timeline with sort toggle, **Closure Confirmation Modal** requiring finding disposition + closure reason. | Server-enforced RBAC, immutable append-only audit log table, first-class `findingDisposition` / `closureReason` / `supervisoryNotes[]`, signed evidence URLs, legal escalation/workflow notifications. |
| **Reports & Export** (`/reports`) | Four views (`Checkpost-wise`, `Vehicle-wise` normalized, `Suspected violations`, `Cash & Goods`) separating `cleared` and `suspected`; date/category/post/search/cash filters; Recharts summaries; RFC-4180 CSV export with formula-injection neutralization; print-friendly landscape PDF via `window.print()`. | Server-side aggregation endpoints for historical scale, streaming CSV export, server-generated signed/archived PDF reports, audit trail of report exports. |
| **Check Posts** (`/checkposts`) | Admin CRUD + Activate/Deactivate + interactive Leaflet coordinate picker + officer assignment (bi-directionally synced with `users`), supervisor read-only view, filters & overview map, responsive mobile cards. | Admin-only transactional API (`POST`/`PATCH`), historical deactivation (soft delete so old inspections remain linked), district geofence validation. |
| **Administration** (`/admin`) | User directory with search/role/assignment filters, role & check post reassignment with confirmation modal, client-side **self-demotion & last-admin protection**, demo data reset button, responsive mobile cards. | User creation/invitation/deactivation, password reset, server-enforced self-demotion & last-admin transaction guards, immutable admin audit logs; remove `resetDemoData` in production. |

---

## 3. Authentication & RBAC Matrix (`src/config/routes.ts`)

| Route | `officer` | `supervisor` | `admin` | Default Home |
| --- | :---: | :---: | :---: | --- |
| `/login` | Public | Public | Public | — |
| `/inspect` | Allow | Deny | Allow | `officer` |
| `/history` | Allow (assigned post only) | Allow (all) | Allow (all) | — |
| `/dashboard` | Deny | Allow | Allow | `supervisor` |
| `/map` | Deny | Allow | Allow | — |
| `/incidents` | Deny | Allow | Allow | — |
| `/incidents/:id` | Read-only | Allow (manage) | Allow (manage) | — |
| `/reports` | Deny | Allow | Allow | — |
| `/checkposts` | Deny | Read-only | Allow (edit) | — |
| `/admin` | Deny | Deny | Allow | `admin` |

> **Security requirement:** Route guards in `ProtectedRoute.tsx` and button hiding in pages are **UX only**. The backend must verify session identity, role, and check-post scope on every endpoint.

---

## 4. Store Integration Points & Recommended API Endpoints (`src/store.ts`)

Replace the `localStorage` / `sessionStorage` helpers in `src/store.ts` while preserving the Zustand hook surface so page components require minimal changes:

### 4.1 Authentication
- `POST /api/auth/login` — Replaces `login(userId)`. Accepts credentials/SSO token; sets HttpOnly session cookie (or returns short-lived JWT + refresh token) and returns `User`.
- `POST /api/auth/logout` — Replaces `logout()`. Invalidates server session/refresh token.
- `GET /api/auth/me` — Hydrates `currentUser` on app load (replaces `readSessionUser`).

### 4.2 Inspections & Vehicle History
- `POST /api/inspections` — Replaces `addInspection` & `submitInspection`.
  - Support `Idempotency-Key` header to prevent duplicate submissions on retry.
  - Execute in **one DB transaction**: insert `inspections` row (server assigns `id`, sequential `refNo`, `createdAt`, `officerId` from session) and, if `incident` payload is included, insert the single linked `incidents` row + initial `timeline` event + publish real-time event.
  - Validate business rules server-side: `result === 'suspected'` requires at least one issue and one linked incident whose `category` is the first issue; `result === 'cleared'` creates no incident. New writes of `document_issue` should be rejected; stored ones stay readable.
- `GET /api/inspections` — Query params: `checkPostId`, `vehicleNo` (normalized), `result` (`cleared | suspected`; `cleared` includes earlier `document_issue` records), `vehicleType`, `from`, `to`, `q`, `page`, `pageSize`. Server restricts `officer` role to their assigned `checkPostId`.
- `GET /api/vehicles/:normalizedPlate/history` — Returns `{ totalInspections, checkPostCount, pastIssues[], lastThreeVisits[] }` matching `getVehicleHistory()` ignoring spaces, hyphens, and case.

### 4.3 Incidents, Supervisory Review & Closure
- `GET /api/incidents` — Query params: `status`, `category`, `checkPostId`, `assignedTo` (supports `unassigned`), `from`, `to`, `q`, `sortBy`, `sortDir`, `page`, `pageSize`. Returns paginated rows + status summary counts (`reported`, `acknowledged`, `investigating`, `closed`).
- `GET /api/incidents/:id` — Returns full `Incident`, linked `Inspection`, `CheckPost`, resolved officer names, and signed evidence metadata/URLs.
- `PATCH /api/incidents/:id` — Replaces `updateIncident`. Restricted to `supervisor | admin`. Server derives actor ID and timestamp from session. Supports:
  - Assigning/unassigning `assignedTo`
  - Transitioning `status` (`reported → acknowledged → investigating → closed`, or reopening `closed → investigating`)
  - Rejecting `status: 'closed'` unless `closureReason` (non-empty) and `findingDisposition` (`cleared_on_review | referred_action | confirmed_violation`) are provided.
- `POST /api/incidents/:id/notes` — Appends an immutable supervisory review remark (`action: 'Supervisory review note'`) to the audit timeline.

### 4.4 Evidence & Media Storage (`src/lib/mediaDb.ts`)
1. `POST /api/media/upload-url` — Body: `{ kind: 'document' | 'vehicle_photo' | 'video', fileName, mimeType, sizeBytes, durationSec?, checksumSha256? }`. Server validates MIME allowlist, size caps (10 MB images/PDFs, 20 MB video), video duration (≤ 15 s), and auth. Returns `{ mediaId, uploadUrl, expiresAt }`.
2. Direct `PUT uploadUrl` from client to object storage (S3/GCS/R2/Supabase Storage).
3. Submit `mediaId` values in `photoIds`, `videoId`, and `evidenceIds` (PDF evidence uses `kind: 'document'`) on `POST /api/inspections`.
4. `GET /api/media/:mediaId/url` — Enforces RBAC + check post scope; returns short-lived signed `{ downloadUrl, name, mimeType, sizeBytes, durationSec?, expiresAt }`.
5. Periodic cleanup job deleting orphaned media objects not linked to any submitted inspection after 24 hours.

### 4.5 Reports & Exports
- `GET /api/reports/summary` — Query params: `from`, `to`, `category` (`all | cash | liquor | drugs | weapons | other`), `checkPostId`, `q`. Returns totals separated across `cleared` and `suspected`, cash totals, and issue-category counts.
- `GET /api/reports/checkposts`, `GET /api/reports/vehicles`, `GET /api/reports/issues`, `GET /api/reports/cash-goods` — Paginated JSON backing each tab on `/reports`.
- `GET /api/reports/:reportType/export.csv` — Streaming RFC-4180 CSV with formula-injection neutralization (matching `escapeCsvCell`).
- `GET /api/reports/:reportType/export.pdf` *(optional)* — Server-rendered PDF for official archival/signing; prototype currently uses `window.print()` with scoped `@media print` CSS.

### 4.6 Check Posts & Administration
- `GET /api/checkposts` — All authenticated roles (with counts for command centre views).
- `POST /api/checkposts` / `PATCH /api/checkposts/:id` — Admin-only; transactional update keeping `CheckPost.officerIds` and `User.checkPostId` bi-directionally synchronized.
- `GET /api/admin/users` / `PATCH /api/admin/users/:id` — Admin-only; transactional role & check post assignment update. Server **must** reject self-demotion and demoting/deactivating the last active administrator.
- `WS /api/events` (or `GET /api/events/stream` SSE) — Replaces `attachCrossTabSync()` `window.storage` listener for real-time cross-device updates to inspections, incidents, check posts, and user assignments.

---

## 5. Number Plate OCR (`src/components/field/PlateOcrPanel.tsx`)

- **Implementation:** Lazy-loaded client-side **Tesseract.js v7** (`import('tesseract.js')`) with grayscale + contrast (`1.45×`) canvas preprocessing, Indian standard & BH-series pattern coercion, explicit officer confirmation/edit, cancel control, and always-available manual fallback.
- **No government verification:** OCR only assists reading characters from a photo. It does **not** query Vahan or any government vehicle registration API.
- **Observed acceptance test results (fictional generated plates, Tesseract.js v7):**

| Fictional Sample | Condition | Raw OCR Text | Normalized Candidate | Result |
| --- | --- | --- | --- | --- |
| `plate_clear.png` | Clear daylight (`KA 14 MC 4821`) | `MW KA 14 MC 4821` | `KA-14-MC-4821` | **Pass** |
| `plate_lowlight.png` | Low light + noise (`KA 15 EQ 7712`) | `KA 15 EQ 7712` | `KA-15-EQ-7712` | **Pass** (conf 75 vs 47 raw) |
| `plate_tilted.png` | ~10° tilt (`KA 14 P 2041`) | `KA 14 P 2041` | `KA-14-P-2041` | **Pass** (raw misread extra `4`) |
| `plate_blurred.png` | Slight blur r=2.2 (`KA 17 AB 3390`) | `HW KA 17 AB 3390` | `KA-17-AB-3390` | **Pass** |
| `plate_verydark.png` | Very dark night (`KA 14 N 9085`) | `- KA 14 N 9085` | `KA-14-N-9085` | **Pass** (Node test, conf 75) |
| `plate_blur_heavy.png` | Heavy blur r=3.5 (`KA 19 D 5541`) | `NH KA 19 D 5541` | `KA-19-D-5541` | **Pass** (Node test, conf 75) |
| `plate_tilt18.png` | Steep ~18° tilt (`KA 14 T 6408`) | `A WA A A 1 6A00` | None matched | **Expected fail** — warning shown; manual entry worked |

> Note: Dynamic percentile stretching + `PSM.AUTO` improved dark-plate confidence in isolated testing, but returned empty text on `plate_tilted.png` (10°). The existing grayscale + `1.45×` contrast preprocessing was therefore retained.

- **Asset / offline limitation:** By default, Tesseract.js fetches WASM binaries and `eng.traineddata` from a CDN on first scan. For offline or low-connectivity check posts, self-host the worker, core WASM, and `eng.traineddata` under `public/ocr/` and configure `workerPath`, `corePath`, and `langPath`.

---

## 6. Recommended Shared Schema Additions & Known Prototype Limitations

### Recommended Shared Contract Additions (Not Modified in This Branch)
1. **`Incident` review/closure fields**: Add `findingDisposition?: 'suspected' | 'cleared_on_review' | 'referred_action' | 'confirmed_violation'`, `closureReason?: string`, `closedAt?: string`, `closedBy?: string`, and `supervisoryNotes?: { id, time, userId, note }[]`. Currently stored as structured `TimelineEntry` items and parsed by `parseIncidentReviewSummary`.
2. **Incident GPS coordinates**: Add optional `incidentLat?: number`, `incidentLng?: number` if exact incident coordinates are required independently of check post coordinates.
3. **Structured media metadata**: Replace `Incident.evidence: string[]` ID-parsing with `evidenceItems?: MediaDescriptor[]` and return signed URLs directly from the API.
4. **User fields**: Add `badgeNo?`, `phone?`, `isActive` (soft deactivation), and server-side `passwordHash`.
5. **Audit & timestamps**: Add `updatedAt`, `updatedBy`, and a dedicated server-side `auditLogs` table covering logins, role changes, check post edits, and report exports.

### Known Frontend / Prototype Limitations
1. **Device-local media (`IndexedDB`)**: Files uploaded in `/inspect` stay in the uploader's browser IndexedDB (`ecpms_media_db_v1`). Other browsers/devices see `"Unavailable on this device"` / `"File not available on this device"` with the opaque media ID.
2. **Device-local drafts**: Unsubmitted `/inspect` drafts persist per user under `localStorage["ecpms_inspect_draft_v1:<userId>"]` and do not roam across devices.
3. **Same-origin cross-tab sync only**: Live updates use `window.storage` events across tabs on the same browser profile, not cross-device push.
4. **External map tiles & OCR CDN assets**: OpenStreetMap tiles (`tile.openstreetmap.org`) and first-run Tesseract.js assets require internet access unless self-hosted.
5. **Browser-print PDF**: `/reports` exports PDF via `window.print()` with scoped `@media print` CSS rather than a server-side PDF generator.
6. **Global shared UI items (outside field-operations ownership)**: On `390×844` mobile, the top bar title in `src/components/layout/AppLayout.tsx` truncates sharply between the menu button and badges; `src/components/ui/Select.tsx` displays native browser `<select>` arrows alongside the custom chevron in some browsers.

*(Note: Both global shared UI items above plus route-level lazy loading were resolved in the merged `command-centre` polish commit `941662b` on `feat/vehicle-journeys`.)*

---

## 7. P0 District-Wide Vehicle Journey Monitoring & Intelligence

Added additively on branch `feat/vehicle-journeys` without modifying existing `Inspection`, `Incident`, `CheckPost`, or `User` contracts. All existing saved `localStorage` data loads cleanly (missing journey keys seed from `src/data/sampleJourneys.ts`).

### 7.1 Shared Data Contracts (`src/types.ts`)

- **`JourneyStatus`**: `'ACTIVE' | 'ARRIVED' | 'OVERDUE' | 'DISCREPANCY' | 'COMPLETED' | 'CANCELLED'`
- **`JourneyEventType`**: `'JOURNEY_STARTED' | 'CHECKPOINT_ARRIVED' | 'ROUTE_DISCREPANCY' | 'JOURNEY_OVERDUE' | 'ROUTE_MODIFIED' | 'DISCREPANCY_ACKNOWLEDGED' | 'ALERT_REVIEWED' | 'JOURNEY_COMPLETED' | 'JOURNEY_CANCELLED'`
- **`JourneyAlertType`**: `'ROUTE_DISCREPANCY' | 'OVERDUE_ARRIVAL'`
- **`JourneyAlertStatus`**: `'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'`
- **`VehicleJourney`**: `{ id, vehicleNumber, displayVehicleNumber?, origin, declaredDestination, purposeOfTravel, originCheckpostId, expectedNextCheckpostId: string | null, expectedArrivalAt: string | null, estimatedDurationMinutes?, routeNotes?, passengerCount?, officerRemarks?, startedAt, lastSeenAt, lastSeenCheckpostId, status, createdBy, createdAt, updatedAt, closedAt: string | null, closureReason: string | null }`
- **`JourneyEvent`** *(immutable append-only history)*: `{ id, journeyId, inspectionId: string | null, checkpostId, officerId, observedAt, eventType, previousExpectedCheckpostId: string | null, actualCheckpostId: string | null, previousDestination?, newDestination?, newExpectedCheckpostId?, explanation: string | null, createdAt }`
- **`JourneyAlert`**: `{ id, journeyId, vehicleNumber, alertType, expectedCheckpostId: string | null, actualCheckpostId: string | null, expectedArrivalAt: string | null, observedAt, status, driverExplanation?, flaggedForSupervisoryReview?, reviewedBy: string | null, reviewedAt: string | null, resolutionNotes: string | null, createdAt }`
- **`JourneyRealtimeEvent`**: `{ id, type, journeyId, vehicleNumber, alertId?, checkpostId?, occurredAt, summary }`

> **Operational principle:** A route discrepancy or overdue arrival is **an observation requiring human verification, not proof of wrongdoing**. Missing checkpoint records do not establish a vehicle's actual location. No criminality scoring or detention recommendations are implemented.

### 7.2 Proposed Backend API Operations

1. **Create journey**: `POST /api/journeys` (or atomically via `POST /api/inspections` with optional `journeyAction`)
   - Request:
     ```json
     {
       "vehicleNumber": "KA-14-JR-5005",
       "origin": "Shivamogga Bypass",
       "declaredDestination": "Jog Falls Tourist Point",
       "purposeOfTravel": "Inter-town passenger travel",
       "originCheckpostId": "cp-1",
       "expectedNextCheckpostId": "cp-3",
       "expectedArrivalAt": "2026-12-29T12:00:00.000Z",
       "estimatedDurationMinutes": 120,
       "routeNotes": "Direct via NH-206",
       "passengerCount": 3
     }
     ```
   - Response (`201 Created`): `{ "journey": { ... }, "event": { "eventType": "JOURNEY_STARTED", ... } }`
   - Conflict (`409 Conflict`): returned if an active journey already exists for normalized `vehicleNumber`.

2. **Retrieve active journey by normalized vehicle number**: `GET /api/vehicles/:normalizedPlate/active-journey`
   - Response (`200 OK`): `{ "activeJourney": { ... } | null, "events": [ ... ], "alerts": [ ... ], "previousInspection": { ... } | null, "unresolvedIncidents": [ ... ] }`

3. **Retrieve journey details & immutable event history**: `GET /api/journeys/:id`
   - Response (`200 OK`): `{ "journey": { ... }, "events": [ ... ], "alerts": [ ... ] }`

4. **Record checkpoint arrival**: `POST /api/journeys/:id/arrivals`
   - Headers: `Idempotency-Key`
   - Request: `{ "inspectionId": "ins-...", "checkpostId": "cp-2", "observedAt": "...", "acknowledgeDiscrepancy": true, "driverExplanation": "Detour due to maintenance", "flagForSupervisoryReview": true }`
   - Server compares `checkpostId` vs `expectedNextCheckpostId` in one DB transaction. If mismatched, inserts immutable `ROUTE_DISCREPANCY` event + `OPEN`/`ACKNOWLEDGED` `JourneyAlert` (+ optional `DISCREPANCY_ACKNOWLEDGED` event) and publishes `journey.discrepancy`. If matched, inserts `CHECKPOINT_ARRIVED` and publishes `journey.arrived`.

5. **Modify declared journey**: `PATCH /api/journeys/:id/route`
   - Request: `{ "checkpostId": "cp-1", "declaredDestination": "Thirthahalli Town", "expectedNextCheckpostId": "cp-6", "expectedArrivalAt": "...", "reason": "Highway maintenance detour" }`
   - Server rejects empty `reason`, never overwrites prior `JourneyEvent` rows, appends `ROUTE_MODIFIED`, and publishes `journey.updated`.

6. **Complete or cancel journey**: `POST /api/journeys/:id/complete` | `POST /api/journeys/:id/cancel`
   - Request: `{ "checkpostId": "cp-5", "closureReason": "Arrived at destination normally" }`
   - Appends `JOURNEY_COMPLETED` / `JOURNEY_CANCELLED`, sets `closedAt` & `closureReason`, publishes `journey.completed` / `journey.updated`.

7. **Retrieve journey alerts**: `GET /api/journey-alerts?status=OPEN&alertType=ROUTE_DISCREPANCY&checkpostId=...`
   - Returns `{ "alerts": [ ... ], "counts": { "open": 2, "acknowledged": 0, "resolved": 1 } }`.

8. **Review & resolve alert**: `PATCH /api/journey-alerts/:id` (supervisor/admin only)
   - Request: `{ "status": "RESOLVED", "resolutionNotes": "Verified delivery challan." }`
   - Requires non-empty `resolutionNotes` when resolving; records `reviewedBy` & `reviewedAt` from session; appends `ALERT_REVIEWED`; publishes `journey.alert.reviewed`.

9. **Retrieve journey monitoring statistics**: `GET /api/journeys/stats?from=...&to=...&graceMinutes=30`
   - Response (`200 OK`): `{ "active": 5, "expectedArrivals": 4, "overdue": 1, "discrepancies": 1, "completed": 1, "openAlerts": 2 }`.

### 7.3 Real-Time Event Contract

Replace the browser-local `localStorage` `storage` event adapter (`attachCrossTabSync`) with WebSocket/SSE emitting:
- `journey.created`
- `journey.updated`
- `journey.arrived`
- `journey.overdue`
- `journey.discrepancy`
- `journey.alert.reviewed`
- `journey.completed`

> **Limitation:** Browser-local cross-tab synchronization demonstrates these events inside tabs sharing one browser profile only. It must **not** be treated as cross-device synchronization until connected and verified against the centralized backend WebSocket/SSE broker.

### 7.4 Mandatory Server-Side Guarantees
- Authentication & RBAC enforcement (restrict personal info & alert resolution to authorized roles).
- Checkpost assignment enforcement for `role === 'officer'`.
- Single DB transaction for inspection + linked incident + journey event/alert creation.
- `Idempotency-Key` deduplication and unique partial index enforcing at most **one** active journey per normalized `vehicleNumber`.
- Server-generated timestamps and immutable append-only `journey_events` audit history.
- Scheduled background worker running overdue-arrival detection (configurable grace period, default `30` minutes) and publishing `journey.overdue`.
- PII access audit logging and defined retention policy.
- **No GPS tracking claimed**: Map polylines on `/map` strictly distinguish observed checkpoint sequences (solid navy) from declared next checkpoints (dashed amber) and never claim live vehicle GPS tracking.

---

## 8. P0 Real Shivamogga District GIS, Routing & Spatial Analytics

Upgraded `/map`, `/checkposts`, and local geographical assets on branch `feat/vehicle-journeys` using **verified WGS84 OpenStreetMap data** (cached locally under `public/geo/`).

### 8.1 Data Provenance Matrix (Verified vs Demo vs Fictional)

| Category | Dataset / Records | Source & License | Status |
| --- | --- | --- | --- |
| **Verified real geography** | Shivamogga district boundary (`osm/relation/2020649`, LGD `547`, Wikidata `Q2981389`), 7 taluk boundaries (`Shivamogga`, `Bhadravati`, `Sagar`, `Shikaripura`, `Soraba`, `Thirthahalli`, `Hosanagara`), 5 neighbouring districts (`Uttara Kannada`, `Haveri`, `Davanagere`, `Chikkamagaluru`, `Udupi`), 26 major cities/towns/villages, 1,853 road segments (`NH`, `SH`, `MDR`), 58 rivers & reservoirs | OpenStreetMap via Overpass API, **ODbL 1.0** (`© OpenStreetMap contributors`), fetched `2026-12-29T10:25:16Z`, CRS `EPSG:4326 (WGS84)` — see `public/geo/manifest.json` | **Real public GIS data** (modestly simplified `0.0006°–0.004°` for offline speed; not survey/cadastral legal boundaries) |
| **Cached road estimates** | 16 checkpoint-pair road distances, durations, and simplified route polylines (`src/data/cachedRoadRoutes.ts`) | OSRM Public Demo Server (`router.project-osrm.org`), coordinates only (zero PII), fetched `2026-12-29T10:28:00Z` | **Real road-network baseline** (free-flow demo server; replace with self-hosted OSRM/Valhalla or authorized proxy in production) |
| **Demo checkpost installations** | `cp-1` .. `cp-7` snapped onto verified real OSM roads inside each matching taluk | Snapped to verified OSM ways (`way/231726963`, `way/1022328783`, `way/122442447`, `way/384785262`, `way/156780881`, `way/902667872`, `way/167174351`) | **Demonstration placeholder (`verificationStatus: 'demo_placeholder'`) — NOT official police installations** |
| **Fictional operational data** | Users, inspections, incidents, vehicle journeys, route discrepancies, travel time anomalies | Synthetic hackathon seed (`src/data/sample.ts`, `sampleJourneys.ts`, `sampleRouteEstimates.ts`) | **Fictional demo data only** |

### 8.2 Extended Geographical Data Contracts & PostGIS-Compatible Schema

Additive optional fields added to `CheckPost` in `src/types.ts`:
- `taluk?: string` (one of the 7 canonical Shivamogga taluks or border zone)
- `roadName?: string` (e.g., `NH69 (Sagar Road)`, `SH62 (Sagar)`)
- `verificationStatus?: 'verified_official' | 'demo_placeholder' | 'unverified'`
- `coordinateSource?: string`
- `updatedAt?: string`, `updatedBy?: string`

Recommended PostGIS-compatible columns in the existing relational database (**do not introduce a competing database**):
- `admin_boundaries`: `id TEXT PK`, `level TEXT CHECK (level IN ('district','taluk','neighbour'))`, `name TEXT`, `lgd_code TEXT`, `osm_id BIGINT`, `geom GEOMETRY(MultiPolygon, 4326)`, `source_license TEXT`, `fetched_at TIMESTAMPTZ` (with `GIST(geom)` index).
- `check_posts`: add `location GEOGRAPHY(Point, 4326)` generated/maintained alongside `lat DOUBLE PRECISION`, `lng DOUBLE PRECISION`, `taluk TEXT`, `road_name TEXT`, `verification_status TEXT`, `coordinate_source TEXT`, `updated_at TIMESTAMPTZ`, `updated_by TEXT`.
- `checkpost_route_estimates`: `id TEXT PK`, `origin_checkpost_id TEXT FK`, `destination_checkpost_id TEXT FK`, `road_distance_km NUMERIC(6,1)`, `estimated_duration_minutes INT`, `source TEXT`, `calculated_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`, `estimate_quality TEXT`, `route_geom GEOMETRY(LineString, 4326)` *(nullable — estimated road path, NOT GPS track)*, `early_tolerance_minutes INT`, `late_tolerance_minutes INT`, `configured_by TEXT`, `override_reason TEXT`, `UNIQUE(origin_checkpost_id, destination_checkpost_id)`.
- `route_estimate_audit`: immutable append-only audit log of every `CREATED | OVERRIDDEN | REFRESHED | TOLERANCES_UPDATED` change.

### 8.3 GIS, Checkpost Coordinate & Routing API Requirements

- `GET /api/geo/layers/:layer` — Returns cached GeoJSON (`district`, `taluks`, `neighbours`, `roads`, `water`, `places`) with `ETag`/`Cache-Control` for authenticated command-centre sessions.
- `GET /api/geo/checkposts?taluk=...&status=...` — Authenticated operational endpoint. **Never expose operational checkpoint coordinates or layouts through public unauthenticated endpoints.**
- `PATCH /api/checkposts/:id/coordinates` — **Admin-only.** Validates WGS84 bounds (`-90..90`, `-180..180`), optionally verifies containment via `ST_Contains(district.geom, ST_SetSRID(ST_MakePoint(lng, lat), 4326))`, auto-derives `taluk`, sets `verification_status` and `updated_by`/`updated_at` from session, appends immutable audit entry, and marks affected `checkpost_route_estimates` as stale for refresh.
- `POST /api/routing/estimate` — Authenticated backend routing proxy forwarding **strictly origin/destination WGS84 coordinates** (never vehicle registration numbers, driver names, phones, or inspection records!) to self-hosted OSRM/Valhalla or an authorized routing provider. Caches responses in `checkpost_route_estimates` with configurable TTL (default 7 days). On provider failure/timeout, falls back to stale cache or `admin_configured` estimate — **never substitutes straight-line distance for road distance**.
- `PUT /api/routing/estimates/:originId/:destId` — **Admin-only** fallback/override with required `overrideReason` and audit log entry.
- **Safety restriction:** Routing endpoints and UI must **never** provide route-avoidance recommendations, enforcement coverage gap maps, or checkpoint-evasion tooling.

### 8.4 Aggregate Geographical Analytics API & Privacy Safeguards

- `GET /api/analytics/geo?from=...&to=...&taluk=...&checkPostId=...&category=...` — Restricted to `supervisor | admin`. Returns strictly **aggregate counts** (`byTaluk[]`, `byCheckPost[]`, `totals`) covering inspections, open/total incidents, expected vs recorded arrivals, overdue journeys, route discrepancies, and travel time anomalies.
- **Privacy rule:** Zero driver names, phone numbers, ID numbers, or vehicle plates returned in aggregate geographical analytics endpoints.
- **Non-inference rule:** Discrepancy and anomaly aggregates must be presented as operational observations requiring human verification — never criminality scores or predictive profiling from geographical patterns.

### 8.5 Authorization, Audit Logging & Dataset Update Procedure

1. **Server-side RBAC:** Every `/api/geo/*`, `/api/routing/*`, `/api/analytics/geo`, and `/api/checkposts/*` endpoint enforces session authentication and role scope (`officer` restricted to assigned checkpost only; `supervisor` read-only GIS/analytics; `admin` coordinate/registry & fallback estimate mutations).
2. **Audit logging:** Log actor ID, role, IP, timestamp, before/after coordinates, `verificationStatus`, and reason for every checkpost relocation, routing override, and analytics export.
3. **Dataset update procedure:** Re-run the OSM Overpass extraction script quarterly (or after official Karnataka government boundary notifications), verify `osmRelationId` (`2020649`) and LGD code (`547`), inspect diff polygon areas/taluk counts (must remain 7 taluks unless officially reorganized), update `public/geo/manifest.json` (`fetchedAt`, `sizeBytes`, `featureCount`), regenerate cached OSRM baseline estimates only after official checkpoint coordinates are approved, and verify offline vector rendering in a clean production build.
4. **Offline tile compliance:** Local `public/geo/*.geojson` assets are bundled for offline vector fallback without bulk-downloading public `tile.openstreetmap.org` raster tiles (which violates OSM tile usage policies). For air-gapped deployments, host licensed vector tiles (PMTiles / OpenMapTiles) internally.

---

## 9. Phase 3 — Travel Time Anomaly Detection (TTAD) Backend Contract & Feature Freeze

All frontend capabilities for Phases 1–4 are complete and **feature-frozen** on branch `feat/vehicle-journeys`. Phase 3 extends Section 7 (Journey Monitoring) and Section 8 (Real GIS & Routing) additively without introducing a competing store, alert queue, or database.

### 9.1 Canonical Relational Contracts (`src/types.ts`)

| Table / Entity | Key Columns & Constraints | Immutability / Semantics |
| --- | --- | --- |
| `checkpost_route_estimates` | `id`, `origin_checkpost_id`, `destination_checkpost_id`, `road_distance_km` (nullable), `estimated_duration_minutes`, `source` (`osrm \| valhalla \| authorized_provider \| admin_configured \| cached_road \| fictional_demo \| manual_duration \| unavailable`), `calculated_at`, `expires_at` (nullable), `estimate_quality`, `route_geom GEOMETRY(LineString, 4326)`, `early_tolerance_minutes`, `late_tolerance_minutes`, `vehicle_category_tolerances JSONB`, `configured_by`, `override_reason`, `UNIQUE(origin_checkpost_id, destination_checkpost_id)` | Cache updated on refresh or admin override; every change appends to `route_estimate_audit`. |
| `route_estimate_audit` | `id`, `route_estimate_id`, `origin_checkpost_id`, `destination_checkpost_id`, `action` (`CREATED \| OVERRIDDEN \| REFRESHED \| TOLERANCES_UPDATED`), `previous_distance_km`, `previous_duration_minutes`, `new_distance_km`, `new_duration_minutes`, `source`, `reason`, `actor_id`, `created_at` | **Append-only.** Never update or delete. |
| `journey_legs` | `id`, `journey_id`, `origin_checkpost_id`, `expected_destination_checkpost_id`, `actual_destination_checkpost_id`, `departure_at`, `departure_time_source` (`inspection_completion \| recorded_departure \| manual`), `estimated_distance_km`, `estimated_duration_minutes`, `system_expected_arrival_at`, `driver_declared_arrival_at`, `effective_expected_arrival_at`, `duration_override_reason`, `actual_arrival_at`, `actual_duration_minutes`, `time_deviation_minutes`, `early_tolerance_minutes`, `late_tolerance_minutes`, `estimate_source`, `route_estimate_snapshot JSONB`, `arrival_classification` (`ON_TIME \| EARLY_ARRIVAL \| LATE_ARRIVAL \| OVERDUE_NOT_ARRIVED \| INSUFFICIENT_DATA`), `explanation_category`, `officer_explanation`, `reviewed_by`, `reviewed_at`, `created_at`, `updated_at` | Preserves original `route_estimate_snapshot` and separate `driver_declared_arrival_at` vs `system_expected_arrival_at`. Legitimate route changes insert a **new** leg row without modifying earlier legs. |
| `travel_time_anomalies` | `id`, `journey_id`, `journey_leg_id`, `inspection_id`, `vehicle_number`, `anomaly_type` (`EARLY_ARRIVAL \| LATE_ARRIVAL`), `expected_duration_minutes`, `actual_duration_minutes`, `deviation_minutes` (negative = early, positive = late), `expected_arrival_at`, `actual_arrival_at`, `origin_checkpost_id`, `expected_checkpost_id`, `actual_checkpost_id`, `estimate_source`, `early_tolerance_minutes`, `late_tolerance_minutes`, `explanation_category` (`traffic_congestion \| road_closure_diversion \| vehicle_breakdown \| intermediate_stop \| passenger_requirement \| business_personal_stop \| alternative_route \| incorrect_initial_estimate \| incorrect_departure_time \| explanation_unavailable \| other`), `explanation_notes`, `officer_id`, `review_status` (`OPEN \| EXPLANATION_RECORDED \| REFERRED_FOR_REVIEW \| ACKNOWLEDGED \| RESOLVED`), `reviewed_by`, `resolution_notes`, `created_at`, `resolved_at` | **Permanent audit record.** Resolution updates `review_status`/`resolution_notes` only — never deletes or rewrites original deviations. **UNIQUE(`journey_leg_id`, `anomaly_type`, `actual_checkpost_id`)** and **UNIQUE(`journey_leg_id`, `inspection_id`)** enforce duplicate prevention. |

> **Prototype threshold disclaimer:** Default tolerances (`late = 30 min`, `early = max(5 min, 25% of expected duration)`) are configurable demonstration defaults, **not** validated police standards. An early or late arrival is an operational observation requiring verification — **not** proof of speeding or criminal activity.

### 9.2 Server-Authoritative Calculation & Classification Rules

The backend **must** recompute all timings and classifications server-side (ignoring client-computed deviations):
1. **Departure timestamp:** Use server-recorded `inspection_completion` or `recorded_departure` timestamp in UTC (ISO-8601). All arithmetic runs in epoch milliseconds (timezone- and midnight-safe).
2. **Expected pair matching:** Never compare an arrival at an unexpected checkpoint against the duration estimate for a different declared checkpoint. If `actualCheckpostId !== expectedCheckpostId`, resolve the estimate strictly for `(originCheckpostId, actualCheckpostId)`.
3. **Missing / invalid data (`INSUFFICIENT_DATA`):** Emit when departure or arrival timestamp is missing/invalid, duration is `< 0` or `> 10080 min` (7 days), estimate source is `unavailable`, or no estimate exists for the actual checkpoint pair. **Never substitute straight-line distance.**
4. **Overdue without arrival (`OVERDUE_NOT_ARRIVED`):** When `actualArrivalAt IS NULL` and `now > expectedArrivalAt + lateToleranceMinutes`.
5. **Deviation:** `deviationMinutes = round(actualDurationMinutes - expectedDurationMinutes)`.
   - `deviationMinutes < -earlyToleranceMinutes` → `EARLY_ARRIVAL`
   - `deviationMinutes > lateToleranceMinutes` → `LATE_ARRIVAL`
   - Otherwise → `ON_TIME` (no anomaly row created).
6. **Mandatory officer enquiry:** API rejects arrival submissions where classification is `EARLY_ARRIVAL` or `LATE_ARRIVAL` unless `explanationCategory` is supplied (explicit `explanation_unavailable` is accepted when the driver declines or cannot explain; `other` requires non-empty `explanationNotes`).

### 9.3 TTAD API Extensions & Real-Time Events

- `GET /api/route-estimates?originId=...&destId=...` — Returns stored estimate, source, freshness (`expiresAt`), tolerances, and optional simplified geometry (authenticated roles only).
- `PUT /api/route-estimates/:originId/:destId` — Admin-only override/tolerance update with mandatory `reason` → writes `route_estimate_audit` row and publishes `journey.estimate.updated`.
- `POST /api/journeys/:id/arrivals` *(extended from §7.2)* — Single DB transaction accepting `Idempotency-Key`, optional `explanationCategory`, `explanationNotes`, `referForReview`, `vehicleType`. Creates/updates `journey_legs`, inserts immutable `travel_time_anomalies` + linked `journey_alerts` row (unified queue, no duplicate alert system) + `EARLY_ARRIVAL`/`LATE_ARRIVAL` + `ANOMALY_EXPLAINED` events.
- `PATCH /api/travel-time-anomalies/:id` *(supervisor/admin only)* — Transitions `reviewStatus` to `ACKNOWLEDGED` or `RESOLVED` (requires non-empty `resolutionNotes` to resolve). Synchronizes the corresponding `journey_alerts` row and stamps `journey_legs.reviewed_by`/`reviewed_at` in the same transaction; appends `ALERT_REVIEWED`.
- **Scheduled worker:** Runs every 1–5 minutes, detects `ACTIVE` journeys past `expected_arrival_at + late_tolerance_minutes`, transitions status to `OVERDUE`, deduplicates open `OVERDUE_ARRIVAL` alerts, appends `JOURNEY_OVERDUE`, and emits `journey.overdue`.
- **Real-time event types (`WS /api/events` / SSE):**
  - `journey.estimate.updated`
  - `journey.early_arrival`
  - `journey.late_arrival`
  - `journey.explanation.recorded`
  - `journey.alert.reviewed` (shared with route/overdue alerts)

### 9.4 Browser-Local Demo vs Centralized Backend Boundary

- **Implemented in this frontend prototype (verified):** Automatic cached OSRM road lookup + manual fallback on `/inspect`, separate system ETA vs driver-declared arrival, live TTAD classification & mandatory enquiry UI, immutable `journey_legs` snapshots, unified alert/anomaly review sync in `JourneyMonitoringSection` & `JourneyDetailsModal`, real Shivamogga GIS display with offline vector fallback, and same-browser `localStorage` cross-tab event sync.
- **Requires Phase 5 centralized backend:** Cross-device persistence, server-authoritative UTC clocks & deviation calculations, authenticated routing proxy (self-hosted OSRM/Valhalla), PostGIS spatial validation, `Idempotency-Key` & DB unique-constraint enforcement, scheduled background overdue worker, WebSocket/SSE push broker, object storage for evidence media, server-enforced RBAC/audit logs.

> **Frontend Integration Readiness (Phase 5):** See [FRONTEND_INTEGRATION_GUIDE.md](FRONTEND_INTEGRATION_GUIDE.md) for environment variables (`VITE_DATA_MODE=demo|backend`), typed API/provider/realtime/evidence adapter paths (`src/config/env.ts`, `src/lib/apiClient.ts`, `src/lib/dataProvider.ts`, `src/lib/realtimeAdapter.ts`, `src/lib/evidenceAdapter.ts`), and the 3 unresolved contract items to finalize with the backend developer (`Incident` first-class closure fields, pagination envelope, and `POST /api/auth/login` credential payload shape).

---

## 10. Final PS-04 Completion Contracts (Phases 8–13)

All additions below are **strictly additive**; no existing field, enum value, or endpoint contract was removed or broken.

### 10.1 Phase 8 — Bilingual Localization & Language Preference
- **Client-side:** `src/i18n/` (`en.ts`, `kn.ts`, `index.tsx`) with self-hosted **Noto Sans Kannada** (400/500/600/700 `.woff2`, SIL OFL 1.1) in `src/assets/fonts/`. Persisted locally under `localStorage["ecpms_lang_v1"]` and synced across tabs.
- **Original data preserved:** Officer-entered remarks, vehicle registration numbers, driver names, police station names, filenames, and identifiers are never auto-translated or mutated.
- **Proposed API contract:** `PUT /api/users/me/preferences` — Body: `{ "language": "en" | "kn", "updatedAt": "<ISO-8601>" }`.
- **Native-speaker review required:** See `KANNADA_TERMS_PENDING_REVIEW` in `src/i18n/kn.ts` (9 operational/legal terms including `seized`, `detained`, `referred_for_examination`, `cleared`, `suspected violation`, `confirmed violation`, `static surveillance`, and `supervisory instruction`).

### 10.2 Phase 9 — Evidence Integrity, Inspection Corrections & Append-Only Audit
- **Client-side SHA-256 (`src/lib/evidenceIntegrity.ts`, `src/lib/mediaDb.ts`):** Computes lowercase hex SHA-256 at upload time for photos, videos, and PDFs via Web Crypto API; checks duplicates within permitted scope (`officer` = assigned check post only; `supervisor/admin` = district-wide).
- **Honest verification labeling:** Client-calculated checksums are strictly marked `hashSource: 'client_local'` / `verificationStatus: 'local_unverified'`. Re-verifying locally never escalates status to `server_verified`. **Hashing alone does not prove authenticity or legal admissibility.**
- **Proposed DB tables & APIs:**
  - `evidence_metadata`: `media_id PK`, `original_filename`, `mime_type`, `size_bytes`, `duration_sec`, `kind`, `sha256`, `hash_source`, `verification_status` (`local_unverified | server_verified | mismatch | unavailable`), `uploaded_at`, `uploaded_by`, `check_post_id`, `inspection_id`, `incident_id`, `duplicate_of_media_id`, `last_verified_at`, `last_verified_by`.
  - `evidence_access_history` (**append-only**): `id`, `media_id FK`, `time`, `actor_id`, `action`, `ip_address`, `note`.
  - `POST /api/evidence/metadata` — registers upload metadata & checks scope-limited duplicates.
  - `POST /api/media/:mediaId/verify` — **authoritative server-side re-hash** against private object storage (S3/GCS/R2/Supabase Storage), returning `{ mediaId, sha256, verificationStatus: 'server_verified' | 'mismatch' | 'unavailable', verifiedAt }`.
  - `inspection_corrections`: `id`, `inspection_id FK`, `check_post_id`, `field`, `original_value` (immutable snapshot), `corrected_value`, `reason` (NOT NULL), `submitted_by`, `submitted_at`, `approval_status` (`pending_review | approved | rejected`), `approved_by`, `approved_at`, `approval_note`. Original `inspections` rows are never overwritten silently.
  - `POST /api/inspections/:id/corrections` (officer scoped to post, or supervisor/admin) & `PATCH /api/inspection-corrections/:id` (supervisor/admin only).
  - `audit_logs` (**strictly append-only, no UPDATE/DELETE grants**): `id`, `time`, `actor_id`, `actor_role`, `entity_type`, `entity_id`, `check_post_id`, `action`, `summary`, `previous_value`, `new_value`, `reason`, `source` (`server_authoritative`). Endpoint: `GET /api/audit-logs?entityType=&entityId=&checkPostId=&from=&to=`.

### 10.3 Phase 10 — Daily & Consolidated Election Reports
- **Proposed API:** `GET /api/reports/consolidated?from=&to=&checkPostId=&policeStation=&category=&q=&language=en|kn`.
- **Mandatory accounting invariants:**
  1. Never conflate **declared/reported inspection cash**, **cash in suspected cases**, **detained/referred item value**, **authorized seized value**, and **confirmed violation incidents**.
  2. Never double-count incidents that carry multiple violation tags: return both `uniqueIncidents` (deduplicated by `incident.id`) and `totalTagMentions`.
  3. Support single-day (`from === to`) and date-range queries, check post & police station filtering, vehicle-category breakdowns, pending/resolved incident counts, supervisory action history, and journey discrepancy statistics.
  4. Server CSV exports must emit UTF-8 BOM (`\uFEFF`) so Kannada script opens properly in Excel, with RFC-4180 quoting and formula-injection neutralization.

### 10.4 Phase 11 — Digital Seizure and Custody Management (Configurable Prototype)
> **Legal/scope disclaimer:** Workflow is a **configurable prototype requiring police/election authority approval**, not a binding legal procedure. A suspected violation **never** automatically creates a seizure.
- **Proposed DB tables:**
  - `seizure_items`: `id`, `incident_id FK`, `inspection_id FK`, `check_post_id`, `item_category`, `description`, `quantity`, `unit`, `reported_amount_or_value` (nullable INR), `currency`, `disposition` (`reported | referred_for_examination | detained | seized | released | transferred`), `authorization_status` (`pending_authorization | authorized | rejected`), `evidence_ids[]`, `recorded_by`, `recorded_at`, `authorized_by`, `authorized_at`, `authorization_note`, `custody_location`, `receipt_ref_no`, `subsequent_action`, `final_disposition`, `closure_notes`, `updated_at`.
  - `seizure_custody_events` (**append-only**): `id`, `seizure_id FK`, `time`, `actor_id`, `action`, `from_disposition`, `to_disposition`, `location`, `reference_no`, `note`.
- **Mandatory server guard:** `POST /api/seizures` accepts only `reported` or `referred_for_examination` (`pending_authorization`). Transitioning via `PATCH /api/seizures/:id` to `detained`, `seized`, `released`, or `transferred` **must** require verified `supervisor` or `admin` role + non-empty `note` + append to `seizure_custody_events`, `incident_timeline`, and `audit_logs` in a single transaction.

### 10.5 Phase 12 — Real-Time Operational Coordination
- **Proposed DB tables:**
  - `coordination_messages`: `id`, `type` (`operational_update | assistance_request | incident_comm | supervisory_instruction`), `priority` (`normal | urgent`), `sender_id`, `sender_role`, `check_post_id`, `target_check_post_id`, `incident_id`, `subject`, `body`, `created_at`, `requires_acknowledgement`, `resolved_at`, `resolved_by`, `resolution_note`.
  - `coordination_acknowledgements`: `message_id FK`, `user_id`, `acknowledged_at`, `response_note`, `PRIMARY KEY(message_id, user_id)`.
- **Proposed APIs:**
  - `GET /api/coordination/messages?unresolvedOnly=&checkPostId=&incidentId=` (scoped by authenticated user role & assigned checkpost).
  - `POST /api/coordination/messages` (`Idempotency-Key` supported).
  - `POST /api/coordination/messages/:id/acknowledge` — `{ "responseNote"?: string }`.
  - `POST /api/coordination/messages/:id/resolve` — `{ "resolutionNote": string }`.
- **Real-time events (`WS /api/events` / SSE, `DomainRealtimeEnvelope` in `src/lib/realtimeAdapter.ts`):**
  - `coord.message.created`, `coord.message.acknowledged`, `coord.message.resolved`
  - `evidence.verified`, `correction.submitted`, `correction.reviewed`
  - `seizure.recorded`, `seizure.updated`
- **Limitation:** Cross-tab sync in DEMO mode runs only inside one browser profile. Separate-device delivery requires the live backend SSE/WebSocket server.

### 10.6 Module 3 — Optional Relevant Document Verification (Additive, Configurable)
- **Context:** Following police officer feedback, routine vehicle document verification is **not** the primary election inspection activity. To preserve official PS-04 coverage without obstructing field inspections, Module 3 is implemented as a **compact, collapsed-by-default, optional panel** inside `/inspect` Section 2 (`RelevantDocumentsPanel.tsx`), gated by `VITE_ENABLE_RELEVANT_DOC_CHECKS` (default `true`; configurable pending organizer confirmation).
- **Additive shared contracts (`src/types.ts`):**
  - `DocumentType`: `'identity' | 'licence' | 'rc' | 'insurance' | 'permit' | 'goods_transport' | 'other'` (preserves all legacy values).
  - `DocumentStatus`: `'not_checked' | 'verified' | 'missing' | 'expired' | 'inconsistent' | 'mismatch' | 'not_applicable'` (defaults strictly to `'not_checked'`; legacy `'mismatch'` stays parseable and renders as `'Inconsistent'`).
  - `DocumentCheck`: `{ type, number, expiryDate?, status, remarks?, attachmentIds?[], verifiedBy?, verifiedAt?, source?: 'officer_recorded' | 'legacy_record' }`.
  - `Inspection.transportDocObservation?: string` remains preserved alongside `documents[]`.
- **Mandatory server-side invariants:**
  1. **Non-blocking & non-violation rule:** Accepting `documents: []` or rows with `missing`, `expired`, `inconsistent`, or `not_checked` **must never** block submission or automatically set `result: 'suspected'` / create an `Incident`.
  2. **No government verification claimed:** Never label officer-recorded checks as Vahan, Parivahan, or government-verified. Reserve any future automated verification for a separate authorized proxy contract.
  3. **Sensitive ID masking & access control:** Mask `driver.idNumber` and `DocumentCheck.number` by default in list/audit responses; restrict unmasked retrieval to authorized roles (`supervisor`, `admin`, or owning checkpost `officer`) and log unmasked access.
  4. **Attributable audit history:** Append `audit_logs` entry (`entity_type: 'inspection'`, `action: 'documents.recorded'`) capturing actor, role, timestamp, document types, and statuses — **without writing raw sensitive document/ID numbers into audit summaries**.
  5. **Evidence SHA-256 reuse:** Optional photo/PDF attachments in `DocumentCheck.attachmentIds[]` reuse `POST /api/media/upload-url` and `evidence_metadata` (client-computed SHA-256 remains `local_unverified` until server-verified).
- **Pending organizer confirmation:** Final policy on whether routine RC/DL/insurance/permit checks are required, optional, or disabled (`VITE_ENABLE_RELEVANT_DOC_CHECKS=false`) remains subject to organizer/police confirmation.

---

## 11. Phase 15 — Dynamic Checkpost Management, Weekly Deployments & Reinforcement Requests

All Phase 15 additions extend existing checkpost administration, coordination, and command dashboard contracts **additively** — no competing module or database is introduced.

### 11.1 Extended `check_posts` Schema (Additive Columns)

| Column | Type | Notes |
| --- | --- | --- |
| `deployment_type` | `TEXT CHECK (deployment_type IN ('permanent','temporary')) DEFAULT 'permanent'` | Distinguishes standing vs. election-window temporary check posts. |
| `jurisdiction` | `TEXT NULL` | Sub-division / circle / jurisdictional area (distinct from `police_station`). |
| `operational_start_date` | `DATE NULL` | First active date (`YYYY-MM-DD`). |
| `operational_end_date` | `DATE NULL` | Optional planned end date (`YYYY-MM-DD`); extendable via audited admin endpoint. |
| `required_personnel_strength` | `INT CHECK (required_personnel_strength >= 1) DEFAULT 2` | Target staffed officer count used for shortfall calculations. |

**Rule:** Operational end dates and expired weekly assignments **never automatically terminate** active checkpost coverage; the backend flags posts and assignments for admin review and renewal.

### 11.2 Weekly Officer Deployments (`officer_assignments`)

```sql
CREATE TABLE officer_assignments (
  id TEXT PRIMARY KEY,
  officer_id TEXT NOT NULL REFERENCES users(id),
  check_post_id TEXT NOT NULL REFERENCES check_posts(id),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK (end_date >= start_date),
  assignment_kind TEXT NOT NULL CHECK (assignment_kind IN ('weekly_cycle','reinforcement_temporary')),
  status TEXT NOT NULL CHECK (status IN ('upcoming','current','completed','early_reassigned')),
  originating_request_id TEXT NULL REFERENCES reinforcement_requests(id),
  assigned_by TEXT NOT NULL REFERENCES users(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT NULL,
  early_reassignment_reason TEXT NULL,
  reassigned_by TEXT NULL REFERENCES users(id),
  reassigned_at TIMESTAMPTZ NULL,
  superseded_by_assignment_id TEXT NULL REFERENCES officer_assignments(id)
);

-- Enforce non-overlapping active weekly cycles AND non-overlapping active temporary reinforcements
-- (while allowing a temporary reinforcement alongside an officer's preserved weekly cycle)
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE officer_assignments
  ADD CONSTRAINT no_overlapping_active_assignments_per_kind
  EXCLUDE USING gist (
    officer_id WITH =,
    assignment_kind WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  )
  WHERE (status IN ('upcoming', 'current'));
```

- **Default 7-day cycle:** `end_date = start_date + INTERVAL '6 days'` (inclusive).
- **Conflict prevention (server-enforced):** Reject any creation overlapping an existing `upcoming` or `current` assignment of the same `assignment_kind` (and for `weekly_cycle`, any overlapping active assignment unless explicitly early-reassigned) for the same `officer_id` with HTTP `409 Conflict`. Temporary reinforcement assignments explicitly preserve the officer's underlying `weekly_cycle` row.
- **Authorized early reassignment:** Only `role = 'admin'` may pass `allowEarlyReassignment: true` with a non-empty `earlyReassignmentReason`. Executed in a **single serializable DB transaction**: marks superseded row(s) `status = 'early_reassigned'`, stamps `reassigned_by`, `reassigned_at`, `early_reassignment_reason`, `superseded_by_assignment_id`, inserts the new row, and appends `audit_logs` (`entity_type: 'officer_assignment'`, `action: 'assignment.early_reassigned'`). Superseded rows are **never deleted**.
- **Renewal without auto-termination:** Expired `weekly_cycle` rows remain surfaced as `expired_needs_renewal` until renewed or explicitly closed by an admin.

### 11.3 Reinforcement Requests (`reinforcement_requests` & `reinforcement_request_history`)

```sql
CREATE TABLE reinforcement_requests (
  id TEXT PRIMARY KEY,
  check_post_id TEXT NOT NULL REFERENCES check_posts(id),
  requested_by TEXT NOT NULL REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  additional_officers_needed INT NOT NULL CHECK (additional_officers_needed >= 1 AND additional_officers_needed <= 20),
  reason TEXT NOT NULL,
  urgency TEXT NOT NULL CHECK (urgency IN ('normal','high','urgent')),
  expected_duration TEXT NOT NULL,
  remarks TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','acknowledged','approved','rejected','fulfilled','closed')),
  reviewed_by TEXT NULL REFERENCES users(id),
  reviewed_at TIMESTAMPTZ NULL,
  review_note TEXT NULL,
  assigned_officer_ids TEXT[] NOT NULL DEFAULT '{}',
  assigned_temp_assignment_ids TEXT[] NOT NULL DEFAULT '{}',
  temp_start_date DATE NULL,
  temp_end_date DATE NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reinforcement_request_history (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES reinforcement_requests(id),
  time TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id TEXT NOT NULL REFERENCES users(id),
  actor_role TEXT NOT NULL,
  from_status TEXT NULL,
  to_status TEXT NOT NULL,
  note TEXT NOT NULL
);
```

- **Human authorization invariant:** Traffic volumes, vehicle counts, or anomalies **never automatically redeploy personnel**. All status transitions require an authenticated human actor.
- **Transactional approval & temporary assignment:** Approving/fulfilling with `assignedOfficerIds[]` runs in a **single DB transaction** that:
  1. Validates every selected officer for overlapping active assignments (`409 Conflict` unless admin passes `allowEarlyReassignment` + reason).
  2. Inserts `reinforcement_temporary` rows in `officer_assignments` linked via `originating_request_id` **without deleting or mutating existing `weekly_cycle` rows** (unless explicitly early-reassigned).
  3. Updates `reinforcement_requests.status`, `assigned_officer_ids`, `assigned_temp_assignment_ids`.
  4. Appends to `reinforcement_request_history` and `audit_logs`.

### 11.4 API Endpoints & Server-Side Authorization

| Method & Path | Allowed Roles | Contract & Transaction Notes |
| --- | --- | --- |
| `PATCH /api/checkposts/:id/extend` | `admin` only | Body: `{ newEndDate, reason }` (`reason` required). Validates `newEndDate >= operational_start_date` and appends `audit_logs` (`check_post.extended`). |
| `GET /api/deployments/assignments` | `admin`, `supervisor` (all); `officer` (own rows only) | Query: `officerId`, `checkPostId`, `status`, `from`, `to`. Never expose district-wide personnel rosters to `officer`. |
| `POST /api/deployments/assignments` | `admin` only | Body: `CreateOfficerAssignmentRequest`. Supports `Idempotency-Key`. Returns `409` on overlap unless authorized early reassignment. |
| `POST /api/deployments/assignments/:id/renew` | `admin` only | Body: `{ newStartDate, newEndDate?, notes? }`. Marks prior expired cycle `completed` and creates the new 7-day cycle atomically. |
| `GET /api/deployments/summary` | `admin`, `supervisor` only (`403` for `officer`) | Returns `DistrictStaffingSummary` (aggregate required/assigned/shortfall, active/upcoming cycles, expiring/renewal-due counts, pending reinforcements, per-post breakdown). |
| `GET /api/coordination/reinforcements` | `admin`, `supervisor` (all); `officer` (assigned checkpost only) | Query: `checkPostId`, `status`. |
| `POST /api/coordination/reinforcements` | `officer` (own assigned post), `supervisor`, `admin` | Body: `{ checkPostId, additionalOfficersNeeded, reason, urgency, expectedDuration, remarks? }`. Always starts as `pending`. |
| `PATCH /api/coordination/reinforcements/:id` | `supervisor` (`acknowledged`, `rejected`); `admin` (all transitions incl. `approved`, `fulfilled`, `closed`) | Body: `{ nextStatus, note, assignedOfficerIds?, tempStartDate?, tempEndDate?, allowEarlyReassignment?, earlyReassignmentReason? }`. Non-empty `note` required; executes atomically with conflict check. |

### 11.5 Real-Time Events (`WS /api/events` / SSE)

Extend `DomainRealtimeEnvelope` with:
- `checkpost.extended` — notifies admins & supervisors when a post's operational end date changes.
- `assignment.created` — notifies assigned officer, supervisors, and admins.
- `assignment.reassigned` — notifies affected officer(s), supervisors, and admins with audit reference.
- `reinforcement.created` — pushes urgent/normal alert into Command Dashboard Notification Bell.
- `reinforcement.updated` — synchronizes lifecycle badge, history, and staffing summary across connected command consoles.

Scheduled worker recommendation: run daily (e.g., `06:00 IST`) to emit renewal-due notifications for weekly cycles expiring within `2 days`, expired cycles still active (`expired_needs_renewal`), and temporary checkposts ending within `3 days`.

---

## 12. Phases 16 & 17 — Intelligent Inspection Assistant & Explainable Operational Analytics

All additions below are **strictly additive** and preserve every prior contract (Modules 1–7, Phases 1–15).

### 12.1 Phase 16 — Local OCR Review, Consistency & Duplicate Window Contracts

- **Client-side OCR privacy:** Worker (`worker.min.js`), WASM cores (`tesseract-core-*-lstm.wasm.js`), and Apache-2.0 `eng.traineddata.gz` are self-hosted in `public/ocr/`. No document photos, IDs, or plates are sent to external AI/OCR services.
- **Additive optional fields on `inspections`:**
  - `ocr_reviews JSONB` (`OcrReviewRecord[]`): `{ id, docType, mediaId?, scannedAt, reviewedAt, reviewedBy, assetMode, engineConfidence, confidenceNote, fields[], verificationSource: 'officer_confirmed_local_ocr' }`. **Never** label as `government_verified` or Vahan-verified.
  - `consistency_observations JSONB` (`ConsistencyObservation[]`): `{ id, code, severity, field, comparedLeft, comparedRight, message, reason, status, dismissalRemark?, reviewedBy?, reviewedAt? }`.
  - `duplicate_review JSONB` (`DuplicateReviewAcknowledgement`): `{ previousInspectionIds[], previousRefNos[], windowMinutes, classification: 'accidental_repeat_risk' | 'legitimate_subsequent_candidate', acknowledgedBy, acknowledgedAt, remark? }`.
- **Sensitive identifier handling:** Persist full document numbers only in access-controlled `inspections.documents`; redact/mask document numbers in `ocr_reviews.fields[].extractedPreview` / `finalPreview` and `audit_logs` summaries.
- **Proposed API endpoints:**
  - `POST /api/inspections/:id/ocr-reviews` (`Idempotency-Key` supported) — validates officer role + checkpost scope, persists redacted review metadata & consistency observations, appends `audit_logs` (`ocr.reviewed`, `consistency.reviewed`).
  - `POST /api/inspections/:id/duplicate-acknowledgement` — records acknowledged legitimate repeat inspection inside configurable `duplicate_window_minutes` (default `30` min; accidental double-submit guard `≤ 5` min).
- **Non-violation invariant:** Missing, expired, ambiguous, or inconsistent OCR results **must never** automatically create an `Incident` or set `result = 'suspected'`.

### 12.2 Phase 17 — Explainable Aggregate Operational Insights Contracts

- **No predictive policing / individual scoring:** Compute strictly over aggregate period counts normalized by inspection volume and active operating days. Never rank or score individual officers, drivers, passengers, or vehicles, never expose staffing/coverage vulnerabilities, and never recommend detention/seizure/searches.
- **Proposed DB tables:**
  - `operational_insight_reviews`: `dedup_key TEXT PK`, `status TEXT CHECK (status IN ('open','reviewed','dismissed','resolved'))`, `reviewed_by TEXT FK`, `reviewed_at TIMESTAMPTZ`, `note TEXT`, `dismissal_reason TEXT`, `follow_up_notes TEXT[]`, `updated_at TIMESTAMPTZ`.
  - `operational_insight_review_history` (**append-only**): `id PK`, `dedup_key FK`, `time`, `actor_id`, `status`, `note`, `reason`.
  - `anomaly_rule_config`: single row / district-scoped config mirroring `AnomalyRuleConfig` (`min_baseline_inspections`, `min_current_inspections`, `incident_rate_change_pct`, `incident_abs_min_delta`, `volume_change_pct`, `category_share_delta_pts`, `min_category_period_incidents`, `missing_data_threshold_pct`, `default_period_days`).
- **Deterministic deduplication key:** `${ruleCode}:${scopeType}:${scopeId}:${periodStart}:${periodEnd}` guarantees no duplicate insights for the same metric, scope, and window.
- **Proposed API endpoints (`supervisor | admin` ONLY — return `403` for `officer`):**
  - `GET /api/analytics/insights?periodDays=7|14|30&from=&to=&taluk=&checkPostId=` → `{ insights: OperationalInsight[], reviews: Record<string, InsightReviewRecord> }`.
  - `POST /api/analytics/insights/:dedupKey/review` → validates non-empty `dismissalReason` when `status === 'dismissed'`, appends `operational_insight_review_history` & `audit_logs` (`entity_type: 'operational_insight'`).
- **Real-time event types:** `ocr.reviewed`, `insight.reviewed` (scoped strictly to authorized `supervisor`/`admin` channels for insights).

---

## 13. Phase 18 — Multi-Department Shift, Weekly Rotation & Personnel Management *(Feature Freeze Baseline)*

All Phases 1–18 are **feature-frozen** on branch `feat/ps04-final-completion`. Subsequent work should be strictly critical defect fixes and coordinated live backend integration.

### 13.1 Additive Schema Contracts

| Table | Key Columns & Constraints |
| --- | --- |
| `personnel_records` | `id PK`, `name`, `department` (`police \| home_guard \| revenue \| excise`), `designation` (`asi \| head_constable \| constable \| home_guard \| revenue_rep \| excise_rep`), `police_station`, `badge_ref NULL`, `active BOOLEAN`, `availability` (`available \| on_leave \| unavailable`), `user_id NULL FK` (minimal operational fields — no unnecessary PII) |
| `shift_definitions` | `id PK`, `code` (`morning \| afternoon \| night`), `name`, `start_time TIME`, `duration_hours NUMERIC(4,2)` — exactly 3 active shifts summing to `24h` |
| `role_requirements_config` | `scope_id PK`, `counts JSONB` (`asi, head_constable, constable, home_guard, revenue_rep, excise_rep` integer requirements per shift; optional `check_posts.required_roles_by_shift JSONB` override) |
| `weekly_rosters` | `id PK`, `week_start_date DATE`, `week_end_date DATE` (`+6d`), `police_station`, `check_post_id FK`, `status` (`draft \| published \| active \| completed \| archived`), `created_by`, `created_at`, `published_by`, `published_at`, `archived_at`, `exception_reason`, `exception_approved_by`, `notes` |
| `roster_shift_assignments` | `id PK`, `roster_id FK`, `check_post_id FK`, `police_station`, `date DATE`, `shift_id FK`, `role_code`, `personnel_id FK`, `status` (`assigned \| superseded \| reinforcement_temporary`), `originating_request_id NULL FK`, `assigned_by`, `assigned_at`, `modification_reason`, `previous_personnel_id`, `superseded_by_id` |
| `reinforcement_requests` *(extended)* | Additive columns: `required_role`, `required_department`, `assigned_personnel_ids TEXT[]`, `temp_start_date`, `temp_end_date`, `temp_shift_id` |

### 13.2 Server-Side Invariants & Transactional Rules

1. **Station-scoped RBAC (`station_roster_manager`):** Add `station_scope TEXT[]` on `users`. Server MUST reject any read/write outside `station_scope` with HTTP `403`. `admin` manages district-wide checkposts, personnel, shift/role configs, and rosters; `supervisor` has district-wide read-only roster visibility and supervisory reinforcement review; `officer` sees ONLY own personal assignment + assigned checkpost and may submit reinforcement requests.
2. **Midnight-safe overlap exclusion:** Convert `(date, start_time, duration_hours)` into `tstzrange` in district timezone (`Asia/Kolkata`) and enforce GiST exclusion across `personnel_id` where `status <> 'superseded'`, preventing both overlapping shifts (including overnight crossings `22:00 → 06:00+1`) and simultaneous multi-checkpost double-booking (`409 Conflict`).
3. **Transactional roster publication:** `POST /api/rosters/weekly/:id/publish` runs in a single serializable transaction checking all 7 rules (overlaps, multi-post simultaneous, unfilled positions, missing departments, station jurisdiction, checkpost operational dates, inactive/unavailable personnel). Hard conflicts always block; staffing/department gaps require explicit `exceptionReason` + audit record.
4. **Immutable historical rosters & rotations:** Completed/archived rosters cannot be mutated; editing published/active rosters requires non-empty `modificationReason` and marks old rows `superseded` with `superseded_by_id` (never DELETE). Preparing next week creates a fresh `draft` row preserving prior history.
5. **No automated redeployment:** Personnel are never auto-rotated or redeployed from traffic or anomaly metrics.
6. **Non-public operational confidentiality:** Never expose roster schedules, unfilled roles, or department shortages on unauthenticated endpoints.

### 13.3 Endpoints & Real-Time Events

- `GET / POST /api/rosters/personnel`, `PATCH /api/rosters/personnel/:id` (`admin` write; scoped read)
- `GET / PUT /api/rosters/shifts` (`admin` write, must sum to `24h`)
- `PUT /api/rosters/role-requirements` (`admin` only)
- `GET / POST /api/rosters/weekly`, `POST /api/rosters/weekly/:id/assignments`, `POST /api/rosters/weekly/:id/publish` (`admin` or station-scoped `station_roster_manager`)
- **Real-time events:** `roster.published`, `roster.updated`, `shift.assigned` (strictly scoped to authorized internal roles/stations).

---

## 14. Phase 19 — Rapid Inspection Workflow & Progressive Data Entry *(Final Feature Freeze)*

Both **Quick Inspection** (default) and **Detailed Inspection** use the exact same `/api/inspections` endpoint, validation pipeline, SHA-256 evidence upload flow, duplicate detection, journey/TTAD engine, and append-only audit trail.

### 14.1 Additive `inspections` Columns

| Column | Type | Notes |
| --- | --- | --- |
| `inspection_mode` | `TEXT CHECK (inspection_mode IN ('quick','detailed')) NULL` | Records which UI workflow captured the inspection. |
| `cash_check_status` | `TEXT CHECK (cash_check_status IN ('not_checked','checked_none','cash_found')) NULL` | Explicitly separates unexamined cash (`not_checked`) from verified zero (`checked_none`). |
| `cash_amount` | `NUMERIC(14,2) NULL` | **Nullable** — MUST be `NULL` when `cash_check_status = 'not_checked'`. Never coerce unexamined cash to `0`. |
| `quick_findings` | `TEXT[] NULL` | Subset of `nothing_found`, `commercial_goods`, `cash`, `liquor`, `drugs`, `weapons`, `campaign_materials`, `other`. Server MUST enforce mutual exclusivity of `nothing_found`. |
| `quick_findings_note` | `TEXT NULL` | Optional factual observation note. |
| `optional_fields_status` | `JSONB NULL` | `{ driverProvided, journeyProvided, documentsProvided, evidenceProvided }`. |
| `documents[].notRequiredReason` | `TEXT NULL` | Additive field on `DocumentCheck` when `status = 'not_required'`. |

### 14.2 Policy Defaults Pending Organizer Confirmation

- **`requireDriverInQuickMode` (`VITE_REQUIRE_DRIVER_QUICK_MODE`, default `false`):** Proposed quick-inspection default allows submitting essential vehicle + cash-state + officer-decision checks without forcing driver identity entry on routine clearances; flip to `true` if Shivamogga Police / ECI requires driver names on every stop.
- **`requireNotRequiredDocReason` (`VITE_REQUIRE_DOC_NOT_REQUIRED_REASON`, default `false`):** Set `true` when policy mandates a written reason for marking a document `not_required`.
- **Non-violation invariant:** Selecting any finding in `quick_findings` (e.g., `cash`, `commercial_goods`, `liquor`) records an **observation only**; incident creation still requires explicit officer selection of `result = 'suspected'`.
- **Reporting invariant:** Consolidated reports and cash summaries MUST count `cash_check_status = 'not_checked'` / `cash_amount IS NULL` separately (`uncheckedCashCount`) and never fold them into confirmed `₹0` checks.
- **Audit trail:** Append `audit_logs` entry (`entity_type: 'inspection'`, `action: 'inspection.submitted'`) capturing `inspection_mode`, `cash_check_status`, `quick_findings`, and `result`.

*(Feature development is frozen across Phases 1–19; only critical defect fixes and coordinated backend integration changes should follow.)*


---

## 15. Phase 21 — Offline Sync, MFA, CSRF, Amendments & Strict Roster Policy Contracts

- **Offline Sync & Conflict Resolution (`src/lib/syncQueue.ts`):**
  - Mutations carry `Idempotency-Key` (header) and optional `expectedVersion` (body/`If-Match`).
  - Backend should return HTTP `409 Conflict` with `{ code: 'CONFLICT', message, details: <currentServerSnapshot> }` on concurrent edit mismatch.
  - Backend should return `Retry-After` header (seconds or HTTP-date) on HTTP `429`.
  - Keep `VITE_ALLOW_OFFLINE_BACKEND_QUEUE=false` in production until device encryption/retention policies are signed off.
- **MFA Challenge Contract (`src/lib/dataProvider.ts`):**
  - `POST /api/auth/login` may return either `User` or `{ mfaRequired: true, challengeId: string, method?: 'totp' | 'webauthn', message?: string }`.
  - `POST /api/auth/mfa/verify` accepts `{ challengeId, code }` and returns `User` (setting secure session cookie) or HTTP `401`.
- **CSRF Header (`src/lib/apiClient.ts`):**
  - Frontend attaches `X-CSRF-Token` on all mutating requests (`POST`/`PUT`/`PATCH`/`DELETE`) once configured via `apiClient.setCsrfTokenGetter(...)`.
- **Post-Submission Inspection Amendments (`addInspectionAmendment`):**
  - Proposed endpoint: `POST /api/inspections/:id/amendments` accepting `{ note, evidenceIds? }`, storing an append-only `inspection.amended` audit event while keeping the original inspection record immutable.
- **Incomplete Roster Publication Gate (`VITE_ALLOW_ROSTER_EXCEPTIONS=false`):**
  - Incomplete rosters are blocked by default. Backend must reject publication with HTTP `400`/`422` unless policy explicitly enables administrator-only exception overrides with a mandatory reason.
- **Asia/Kolkata Operational Timezone:**
  - All daily/date-range election reporting must normalize timestamps in `Asia/Kolkata` (`IST`, UTC+05:30).
