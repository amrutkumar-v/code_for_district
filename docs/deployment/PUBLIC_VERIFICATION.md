# ECP Shivamogga: hosted acceptance check

**Date:** 30 December 2026 (IST)
**Environment:** Render free web service and Neon free PostgreSQL, synthetic sample data only.
**URL:** https://ecp-shivamogga.onrender.com (health: `/api/health`)
**Application build tested:** `58df135`, deployed manually from the Render dashboard.

This is a demonstration check. It is not a security assessment or a production certification, and it
does not imply official government endorsement.

## Results

| Check | Result | Notes |
| --- | --- | --- |
| Deploy of `58df135` | PASS | Render reported "Live". |
| `hosted-public-mobile.mjs` | 9 of 9 | 390, 768 and 1440 px, English and Kannada sign-in, protected route redirect. |
| `hosted-verify.mjs` | 17 of 17 | Health, signed-out refusal, security headers, officer and supervisor MFA sign-in, secure cookies, live update between two sessions, evidence hash and download, access refused to another post's officer. |
| `hosted-screens.mjs` | 20 of 23 on its full run | Detailed inspection with PDF, live dashboard, check post creation, map, journey replay, insights, briefing, main screens at three widths, no page errors. The 3 failures were mistakes in the test (wrong page, wrong wording expected). Weekly rosters and reinforcement requests were then checked separately and worked; the corrected script has not been rerun as a whole. |
| Quick inspection with photo and video | PASS | Uploaded through the form; supervisor downloaded both and the SHA-256 matched. |
| Exports from the Reports screen | PASS | CSV, XLSX and PDF files produced. The XLSX opened in Excel with native charts. PDF pages were not reviewed by eye in this round. |
| Signed-in Kannada | PASS with gaps | Dashboard, map, incidents, briefing, reports, check posts; no sideways overflow. See limitations. |
| Demo data | PASS | 7 published rosters for 7 post/week pairs, 882 distinct slots, 128 distinct personnel, distinct plates and reference numbers. Counted before the screen checks added test records. |
| Local Docker fallback | PASS | Existing `ecp-phase22-db`, no reset: health, officer and supervisor sign-in, evidence download (run on port 8798). |
| Typecheck, unit tests, frontend build | PASS | 334 of 334 tests. |

The full `npm run server:accept` suite was not rerun, because it resets the local sample database.

## Test records left in the hosted data

The checks added synthetic records that were not removed: inspections with plates starting `KA14ZY`,
`KA14ZX` and `KA14ZV`, two posts named `Synthetic Check Post 6659` and `1778`, and one
reinforcement request.

## Limitations

- No physical smartphone was used. Phone widths were emulated in desktop Chrome.
- Camera capture and live voice recognition were not tested.
- Some text stays English in the Kannada view, for example "Change password", status chips such as
  "Cleared" and "Reported", and relative times. New Kannada wording still needs review by a reader.
- PDF exports are page images and cap at 600 rows.
- Render's free instance sleeps after 15 idle minutes; the first request then takes about a minute.
- Live updates do not pass between the hosted app and a laptop server, even on the same database.
- Sign-in rate limiting behind Render's proxy has not been verified.

See [HOSTED.md](HOSTED.md) for startup, fallback and rerun instructions.
