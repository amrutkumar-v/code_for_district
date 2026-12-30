# ECP Shivamogga — public deployment and fallback verification

**Date:** 30 December 2026 (IST)  
**Environment:** Render HTTPS + Neon PostgreSQL, synthetic sample data only.  
**Public URL:** https://ecp-shivamogga.onrender.com  
**Health URL:** https://ecp-shivamogga.onrender.com/api/health  
**Deployed commit:** `907654e` (deployment handoff reports this commit; GitHub branch was at that commit during the checks; the running revision was not independently obtained from Render).  
**Branch:** `feat/neon-deployment-setup`. No new deployment or tag was made during this follow-up.

## Verified in this follow-up

| Check | Result | Evidence |
| --- | --- | --- |
| HTTPS public app | PASS | GET /login returned HTTP 200 and the browser displayed the authorized sign-in screen and hackathon/non-endorsement disclosure. |
| DB health | PASS | GET /api/health HTTP 200, `{"ok":true,"environment":"sample"}`. The health endpoint checks the server's DB connection. |
| Protected data without authentication | PASS | GET /api/workspace returned HTTP 401 with code UNAUTHORIZED; navigating to /dashboard in a new browser redirected to /login?expired=1. |
| Public security headers | PASS (observed response headers only) | HTTPS response included CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Permissions-Policy; API response Cache-Control: no-store. Not a security assessment. |
| English/Kannada sign-in | PASS | Clicked Kannada in the live browser: translated headings/fields, lang=kn, viewport and document scroll width both 1363 CSS px. |
| Mobile HTTP response | PASS (transport only) | Android mobile user-agent GET /login HTTP 200 with width=device-width, initial-scale=1.0 viewport meta. |
| Mobile/tablet layout and authenticated routes | BLOCKED | The executor's Chromium executable was absent and Playwright's official binary download was denied (HTTP 403). Browser pane supported desktop inspection only. Do not infer a mobile layout pass from the viewport meta or mobile user agent. |
| Typecheck | PASS | `npm run typecheck` on Git commit 907654e, including server types. |
| Production builds | PASS | `npm run build` (1.34 s); `npm run build:backend` (1.25 s); `npm run server:build` (135 ms). |
| Automated existing tests | PASS | `npm test -- --reporter=dot`: 334 of 334 tests, 17 of 17 files (8.26 s). |
| Local UI-only fallback | PASS (HTTP smoke) | Started local DEMO preview, GET /login, JS entry, /sw.js and /ocr/eng.traineddata.gz returned 200. No application-data or login workflow tested on this preview. |
| Actual local Docker/PostGIS fallback | BLOCKED | Docker/Podman, PostgreSQL utilities and local account file were not available in this executor. No local sample or Neon database was reset. |
| Local reset safety | PASS (isolated mocked test) | `node server/tests/local-fallback-guard.mjs`: refuses hosted database URL, conflicting inherited URL and unrelated container; preserves hosted files and removes only local demo evidence/account files inside a throwaway fixture. Shell syntax and Node syntax checks pass. No actual Docker reset tested. |

The local sample reset previously removed the entire `server/.data/` directory, including
private hosted Neon/MFA/account configuration. Cleanup now targets local evidence
and local accounts only, checks the local database URL, refuses conflicting inherited
configuration and checks for an existing listener before loading the local demo.
The demo loader explicitly targets the local API and local accounts file.
Default fallback instructions no longer include a destructive reset.

## Prior deployment handoff, not repeated here

The owner-provided deployment handoff reported 14 authenticated checks against the
Neon-backed local server, then successful supervisor MFA, secure session cookie and
seven check posts on the hosted Render service. No private hosted account credentials
were available to this executor, so these are **previously reported**, not newly
verified. No login was attempted with guessed credentials, and no hosted writes took place.

## Outstanding checks

- Run the new `node server/tests/hosted-public-mobile.mjs` on a laptop with Chromium.
  It is a read-only public login/route smoke script. Syntax checked here, not browser-executed.
- Authenticate as an officer and supervisor on a phone; verify quick inspection,
  attachments, live updates, GIS, rosters and report exports at mobile widths.
- If an additional synthetic write is acceptable, run the existing hosted integration
  script with the private account file; it creates one synthetic inspection with evidence.
- Start the actual local Docker fallback on the owner's laptop and check the health URL
  and sign-in using **local** sample credentials, without running the reset script.
- Confirm the sample loader finished; populated hosted records were not inspected.
- Confirm Render is awake before judging. Database and evidence storage are free-tier
  sample infrastructure; no production readiness or official endorsement is asserted.

See [HOSTED.md](HOSTED.md) for non-destructive startup, fallback, and rerun instructions.
