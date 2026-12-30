# Phase 24 verification

Run on a Windows 11 workstation against the local sample PostgreSQL/PostGIS database with
synthetic data. This is application testing, not production certification.

| Check | Result |
| --- | --- |
| Type check (app and server) | pass |
| Unit tests (Vitest) | 334 passed |
| Demo-mode browser tests (Playwright, Chromium and WebKit) | 26 passed |
| `npm audit` | 0 vulnerabilities |
| Server integration suite | 99 passed |
| Concurrency, backup and restore | pass |
| Screen suites: writes, scenario, conflicts, policy, Phase 23 | pass (writes 53, scenario 28) |
| Phase 24 screen checks (`server/tests/phase24.mjs`) | pass |
| Demo and backend production builds | pass |
| Docker Compose: build, migrate, start, health check, security headers | pass |

The exported workbooks were also opened in Microsoft Excel 16: nine native charts with valid
references, detail tables, and typed text such as `=SUM(...)` kept as text. PDF pages in English
and Kannada were inspected as images.

The Phase 24 checks cover evidence submission with and without media, retry without duplicates,
authorised and refused access, export totals against stored records, and the Phase 23 workload,
briefing cash total and journey replay over the same populated database.

## Fixed during this phase

- A Quick inspection with cash "not checked" could be refused by the database.
- Journey replay left out an off-route sighting recorded without an inspection.

## What these checks do not show

- Camera capture and recording on a physical phone were not tested.
- Voice recognition was driven by a fake recogniser (in the Phase 23 checks).
- Docker was checked for startup and serving, not under load.
