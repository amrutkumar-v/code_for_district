# Vercel frontend — existing Render + Neon backend

This isolated branch is for an optional Vercel-hosted synthetic hackathon frontend.
It leaves the already working Render full-stack application, database and release tag unchanged.

Architecture: browser → Vercel static React/Vite frontend → same-origin `/api/*`
external rewrite to `https://ecp-shivamogga.onrender.com/api/*` → existing Neon database.

Do not put Neon connection strings, MFA secrets, account passwords, object storage
credentials or backend environment variables in Vercel. The only routing destination is
the existing public Render HTTPS API. Both login and the SSE stream use relative paths,
keeping the browser session cookie scoped to the Vercel origin. Separate login sessions
are expected on Render and Vercel. API responses must not be cached (all API routes use
private/no-store response and CDN headers). Preserve backend CSRF, authentication and
post-scoped access controls; no CORS relaxation is needed.

## Vercel project setup

- Git repository: `amrutkumar-v/code_for_district`
- Branch: `feat/vercel-frontend-deployment` (do not change Render's deployment branch).
- Framework: Vite; project root is the repository root.
- Build command: `npm run build:backend`.
- Install command: `npm ci`.
- Output directory: `dist-backend`.
- Node.js: 24.x if the project settings request a version.
- Hobby/free project only; do not upgrade or configure paid services.
- No environment variables required. Do not set `VITE_API_BASE_URL` or
  `VITE_REALTIME_URL` to an absolute origin: the relative route keeps session
  and CSRF cookies same-origin. The committed `.env.backend` provides backend mode.

`vercel.json` forwards API routes first and preserves the SPA fallback for deep
links, static files, OCR assets, maps and service worker. PDFs and local media previews
use blob URLs allowed by the CSP.

## Acceptance before using the Vercel URL

1. Open the original Render health endpoint first to wake the free backend:
   https://ecp-shivamogga.onrender.com/api/health.
2. Open the Vercel URL; confirm `/api/health` returns `{"ok":true,"environment":"sample"}`,
   `/api/workspace` returns HTTP 401 when signed out, and `/login` and deep
   links load the backend-mode app. Verify API responses are no-store.
3. Sign in using the existing private synthetic account file on the owner laptop.
   Check officer and supervisor MFA, session restoration, logout, protected routes
   and CSRF-protected writes. Do not paste passwords into chat or commit credentials.
4. Check two independently authenticated sessions for live SSE updates; upload and
   download synthetic image/PDF/video evidence, verify file integrity, PDF preview,
   mobile layout, both languages and export downloads. Test a large permitted upload
   because an external reverse proxy can have different limits than Render directly.
5. Existing `server/tests/hosted-public-mobile.mjs` can be run with `ECP_BASE` set
   to the Vercel origin; do not run the destructive local reset.

A successful build and public health check alone do not establish authenticated
workflow parity through the additional proxy. If any test fails or the proxy stalls,
use the verified original Render URL for the demonstration. No real operational data.
