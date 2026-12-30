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

## Deployed configuration (30 December 2026)

- Public URL: https://ecp-shivamogga-frontend.vercel.app
- Project: `ecp-shivamogga-frontend`, team `amrutkumar-v1`, Hobby plan.
- Settings: Vite, `npm ci`, `npm run build:backend`, output `dist-backend`, Node 24.x.
- Production branch: `feat/vercel-frontend-deployment`, connected to GitHub.
- Environment variables: none.
- First correct deployment: commit `627d382`, deployed with the CLI from a clean clone. It replaced
  an earlier Git import of `command-centre`, which had no backend mode and no API proxy.

## Verification through the Vercel URL

| Check | Result |
| --- | --- |
| `/api/health`, signed-out `/api/workspace` (401), deep links, no-store API headers | PASS |
| `hosted-public-mobile.mjs` (390, 768, 1440 px, English and Kannada sign-in) | 9 of 9 |
| `hosted-verify.mjs` (MFA, cookies, live update, evidence, permissions) | 17 of 17 |
| `hosted-screens.mjs` (quick and detailed inspection, PDF, dashboard, map, replay, rosters, insights, briefing, three widths) | 22 of 22 |
| `hosted-files.mjs` (photo, video, CSV, Excel, PDF, signed-in Kannada) | 17 of 17 |
| Write without or with a wrong CSRF token | Refused with 403 |
| 19 MB video upload and download through the proxy | PASS, SHA-256 matched |
| Live-update stream held open | Still open after 200 seconds |

The deployed-file list was checked: no `.env` files other than the two public ones, no `server/.data`,
no account files.

## Limitations of the Vercel route

- Every request passes through Vercel and then Render. Render's free instance still sleeps.
- The sign-in limit is per client address (30 a minute). Behind the proxy, users may share one
  allowance; this was not tested.
- No physical phone, camera capture or voice input was tested.
- Some Kannada view text is still English. PDF pages were not reviewed by eye.
- The checks added synthetic records to the shared database.
