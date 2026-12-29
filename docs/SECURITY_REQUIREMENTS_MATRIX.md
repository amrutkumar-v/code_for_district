# ECP Shivamogga — Security Requirements Matrix (OWASP ASVS 5.0.0 L2 Alignment)

**Workspace:** `E:\cfd-field` | **Branch:** `feat/ps04-final-completion`
**Target Baseline:** OWASP ASVS 5.0.0 Level 2 (selected higher-assurance controls where appropriate).

> Frontend controls below provide defense-in-depth and integration readiness only. **Backend-enforced controls are mandatory** before any real personal or operational data is stored or processed.

---

| ASVS Domain | Requirement Summary | Frontend Status | Backend Responsibility | Overall |
| --- | --- | --- | --- | --- |
| **V2 / V3 Auth & Session** | Individual accounts, secure password hashing, session expiry, cookie auth | **PASS** (UI + `credentials: 'include'`, `GET /api/auth/me` startup restore, `/login?expired=1`, fail-closed) | Argon2id/bcrypt hashing, `HttpOnly; Secure; SameSite=Strict` cookies, idle/absolute timeouts, lockout | **PARTIAL** (Backend pending) |
| **V2 MFA** | TOTP/WebAuthn MFA challenge & enrollment | **PASS** (Challenge UI wired to `POST /api/auth/mfa/verify` when `mfaRequired: true`; fails closed) | TOTP secret encryption at rest, replay protection, recovery codes, enrollment API | **PARTIAL** (Backend pending) |
| **V4 Access Control** | Role, station & checkpost authorization (least privilege) | **PASS** (Defense-in-depth route & Zustand store guards; SRM bell leak fixed; officer post-scope on amendments/seizures/corrections) | Authoritative server-side RBAC + station-scope + post-scope enforcement on every resource endpoint | **PARTIAL** (Backend pending) |
| **V5 Validation & Encoding** | Strict input validation, XSS, CSV injection, SVG upload block | **PASS** (0 dangerous DOM sinks, XSS Playwright tested, `escapeCsvCell` hardened, `image/svg+xml` rejected, `sanitizeErrorMessage` redacts tokens/HTML) | Server-side schema validation (zod/pydantic/etc.), MIME magic-byte check, antivirus scan | **PASS** (FE) / **PARTIAL** (BE) |
| **V7 Error Handling & Logging** | Redact credentials/tokens/stack traces; no PII in routing/OCR | **PASS** (`sanitizeErrorMessage`, local WASM OCR zero upload, coordinates-only routing, masked ID numbers in audit summaries) | Structured redacting server logger, zero secret leakage in JSON error bodies | **PASS** (FE) / **PARTIAL** (BE) |
| **V8 Data Protection / Offline** | No sensitive offline persistence without device-security approval | **PASS** (`VITE_ALLOW_OFFLINE_BACKEND_QUEUE=false` default; `clearSensitiveBrowserStorage()` on logout/expiry in `BACKEND` mode; `sw.js` excludes `/api/*`) | Encryption at rest (DB/S3), backups, retention schedule, TLS 1.3 in transit | **PASS** (FE) / **PARTIAL** (BE) |
| **V10 / V12 Evidence Integrity** | SHA-256 checksums, private object storage, expiring URLs | **PASS** (Client SHA-256 labeled `client_local` / `local_unverified`; `evidenceAdapter.ts` contract ready) | Recompute SHA-256 server-side in private S3/GCS, signed expiring download URLs, append-only access log | **BLOCKED** (BE/Adapter unwired) |
| **V13 API / CSRF / Rate Limit** | CSRF tokens, `Idempotency-Key`, HTTP `429 Retry-After` | **PASS** (`setCsrfTokenGetter` attaches `X-CSRF-Token` on mutations; `429 Retry-After` parsed; non-JSON HTML `200` rejected) | Issue/verify CSRF tokens, enforce `Idempotency-Key`, per-user/IP rate limits | **PARTIAL** (Backend pending) |
| **V14 Security Headers & CSP** | Restrictive CSP, HSTS, `nosniff`, `DENY`, `Permissions-Policy` | **PASS** (`vercel.json` configured with CSP incl. `'wasm-unsafe-eval'` for local Tesseract WASM, HSTS, `camera=(self)`, `frame-ancestors 'none'`) | Verify matching headers on reverse proxy / API host (`Content-Security-Policy`, CORS allowlist) | **PASS** (FE config) |
| **Dependencies** | Known CVE scanning | **PASS** (`npm audit`: `0` vulnerabilities across `235` audited entries) | Continuous CI scanning + lockfile pinning on backend | **PASS** |
| **Audit Trail** | Tamper-resistant append-only audit logs | **PARTIAL** (DEMO `localStorage` caps at `500` entries; honest `'demo_local'` labeling; immutable original inspection records + `inspection.amended`) | Immutable append-only PostgreSQL/ledger audit table, no `DELETE`/`UPDATE` grant to app role | **BLOCKED** (Backend pending) |
