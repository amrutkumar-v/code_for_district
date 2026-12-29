# ECP Shivamogga — Independent Security & Privacy Audit (Phase 20)

**Workspace:** `E:\cfd-field` | **Branch:** `feat/ps04-final-completion` | **Baseline:** `b8ba7dd`
**Scope:** Controlled static review, dependency audit, automated negative testing, browser XSS testing, and backend-isolation review.

---

## 1. Dependency Vulnerability Audit (`npm audit`)

- **Command:** `npm audit --json` (both before and after installing dev test tools)
- **Production dependencies (`65`):** `0` vulnerabilities (`0` info / low / moderate / high / critical)
- **Total dependencies (`235` audited entries incl. Vitest/Playwright/fast-check/axe-core devDeps):** `0` vulnerabilities
- **Note:** `tesseract.js@7.0.0` includes an upstream `opencollective-postinstall` script warning under npm's allow-scripts policy; no malware or CVE reported.

---

## 2. Findings Discovered & Remediated in Phase 20

| ID | Severity | Area | Finding | Fix Applied | Verification |
| --- | --- | --- | --- | --- | --- |
| SEC-00 | **CRITICAL (P0)** | `src/config/env.ts` | Dynamic `meta.env?.[key]` prevented Vite/Rolldown from statically inlining **all 8 `VITE_*` build-time env vars**. Even when built with `VITE_DATA_MODE=backend`, production bundles silently booted in **`DEMO` mode** showing the fictional account picker! | Replaced dynamic lookup with literal static `import.meta.env?.VITE_*` member accesses on all 8 flags. | Rebuilt `VITE_DATA_MODE=backend` & verified via Playwright (`hasDemoPicker: false, inputs: 2, showedError: true, stayedOnLogin: true, demoSeededStorage: null`) + `securityAndConcurrency.test.ts` regression PASS |
| SEC-01 | **HIGH** | `src/store.ts` (`updateUser`, `addCheckPost`, `updateCheckPost`, `updateIncident`, `addSeizureItem`) | Client-side store lacked auth/role checks on `updateUser` (any caller could promote self to `admin`) and `updateIncident` (officers/unauthenticated could close incidents), and allowed `actor === null` to bypass `addCheckPost`/`updateCheckPost`/`addSeizureItem`. | Added strict role & authenticated-actor checks (`!actor \|\| actor.role !== 'admin'`, supervisor/admin for `updateIncident`, officer post-scope for `addSeizureItem`). | `storeIntegrity.test.ts` PASS |
| SEC-02 | **HIGH** | `src/components/layout/AppLayout.tsx` | Notification bell checked `role === 'officer'`, leaking command alerts (`openJourneys`, `pendingReinforcements`, `openInsightsCount`) to `station_roster_manager`. | Restricted command alerts/insights strictly to `isCommandRole = supervisor \|\| admin`. | Playwright Test `02` (Chromium + WebKit) PASS |
| SEC-03 | **HIGH** | `src/store.ts` (25 audit log sites) | Audit trail stamped `source: isBackendMode() ? 'server_authoritative' : 'demo_local'` on purely client-side local mutations not verified by any server. | Replaced with `'demo_local'` until server-confirmed API mutations are wired. | `storeIntegrity.test.ts` PASS |
| SEC-04 | **MEDIUM** | `src/lib/mediaDb.ts` | `file.type.startsWith('image/')` accepted `image/svg+xml` / `.svg`, risking stored XSS if opened via `blob:` preview tab. | Explicitly rejected `image/svg+xml` and `.svg`/`.svgz` in both `validateDocumentFile` and `validateVehiclePhoto`. | `evidenceAndDocs.test.ts`, `securityAndConcurrency.test.ts` PASS |
| SEC-05 | **MEDIUM** | `src/components/command/commandUtils.ts` (`escapeCsvCell`) | Formula-injection guard missed leading spaces/newlines before `=`, `+`, `-`, `@` (e.g. `" =HYPERLINK(...)"` or `"\n=1+1"`). | Tightened regex to `/^[\s\t\r\n]*[=+\-@]/ \|\| /^[\t\r\n]/` for string cells while preserving numeric literals (`-42`). | `i18nAndUtils.test.ts`, `propertyBased.test.ts` (100 runs) PASS |
| SEC-06 | **MEDIUM** | `src/components/command/commandUtils.ts` (`isRenderableImageUrl`) | Allowed `data:image/svg+xml` and plain `http://` URLs. | Blocked `data:image/svg+xml` and restricted to raster `data:image/*`, `blob:`, and `https://`. | `i18nAndUtils.test.ts`, `edgeAndRegression.test.ts` PASS |
| SEC-07 | **MEDIUM** | `src/lib/apiClient.ts` | Non-JSON HTTP `200` HTML responses (e.g. SPA fallback error page) silently resolved as typed `T`. | Added explicit check throwing `ApiError({ code: 'INVALID_RESPONSE' })` on HTML bodies. | `apiAndAdapters.test.ts` PASS |
| SEC-08 | **MEDIUM** | `src/store.ts` (`readSessionUser`) | Fallback session parser omitted `station_roster_manager`, dropping valid sessions before `users` hydration. | Added `parsed.role === 'station_roster_manager'`. | Code verified + `npm run typecheck` PASS |

---

## 3. Verified Security & Privacy Controls

- **Zero dangerous DOM sinks:** Repository scan found **0** uses of `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, or `new Function`.
- **Browser XSS test (Playwright `07`):** `<img src=x onerror="window.__xss=1">` submitted in inspection details rendered as escaped plain text on `/history`; `window.__xss` remained `undefined` in both **Chromium** and **WebKit**.
- **External link hygiene:** All 5 `target="_blank"` links across `EvidenceGallery.tsx`, `MediaEvidenceList.tsx`, `RelevantDocumentsPanel.tsx`, `InspectPage.tsx`, and `MapPage.tsx` include `rel="noreferrer"`.
- **Sensitive-data masking & audit minimization:** `maskSensitiveNumber` hides ID prefixes; `summarizeDocumentChecksForAudit` omits all raw document/ID numbers. Verified across 4 synthetic Aadhaar/PAN/DL/Passport patterns.
- **Zero-PII OCR & routing:** OCR executes locally using self-hosted `public/ocr/` WASM assets (`HTTP 200`, zero external upload). `routingService` and `backendDataProvider.requestRouteEstimate` send coordinates or checkpoint IDs only — never vehicle numbers or driver names.
- **Human-in-the-loop safeguards:** OCR results, timing anomalies, missing/expired documents, and aggregate analytics **never** automatically establish violations, generate incidents, or authorize seizures.
- **No secrets in frontend:** `.env.example` contains only non-secret public configuration flags (`VITE_*`).

---

## 4. Residual Security Risks & Mandatory Server-Side Requirements

> **CRITICAL:** Client-side authorization (React Router guards and Zustand store checks) is strictly a UX and defense-in-depth layer. It **CANNOT** secure a production deployment.

| Risk / Gap | Severity | Required Server-Side Control |
| --- | --- | --- |
| No Content-Security-Policy (CSP) or HSTS headers in `vercel.json` | **MEDIUM** | Add strict `Content-Security-Policy` (allowing `'self'`, `'wasm-unsafe-eval'` for local Tesseract WASM, `blob:`, `data:` raster, OSM tile host if enabled), `Strict-Transport-Security`, and `Permissions-Policy`. |
| Demo `localStorage` / `sessionStorage` stores unencrypted fictional JSON | **LOW** (DEMO) / **BLOCKER** (Prod) | Never store real citizen PII, vehicle data, or auth tokens in `localStorage`. Use `HttpOnly; Secure; SameSite=Strict` cookies and server DB encryption at rest. |
| Client-side SHA-256 hashing cannot prove authenticity or legal admissibility | **HIGH** (Prod) | Backend must recompute SHA-256 over uploaded objects inside private S3/GCS storage, store append-only hash + access logs, and support legal chain-of-custody controls. |
| `auditLogs` caps at `500` entries in browser `localStorage` | **MEDIUM** (Prod) | Implement immutable, append-only PostgreSQL/ledger audit tables with retention policies and actor attribution from verified session tokens. |
| `CSRF` protection for cookie-authenticated mutations | **MEDIUM** (Prod) | Implement `SameSite=Strict` + double-submit or synchronizer CSRF token header validation on all `POST`/`PUT`/`PATCH`/`DELETE` endpoints. |
| Rate limiting (`429 Retry-After`) & file magic-byte scanning | **MEDIUM** (Prod) | Validate uploaded binary MIME via magic bytes + antivirus scan server-side; enforce per-user/IP rate limits and `Idempotency-Key` deduplication. |
| Public OSRM server (`router.project-osrm.org`) receives checkpost coordinates | **LOW** | Migrate production routing to self-hosted OSRM/Valhalla or an authorized government routing proxy. |
