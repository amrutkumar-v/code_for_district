# Phase 23 verification

Run on a Windows 11 workstation against the local sample PostgreSQL/PostGIS database with synthetic data. This is application testing, not production certification.

| Check | Result |
| --- | --- |
| Type check (app and server) | pass |
| Unit tests (Vitest) | 333 passed |
| Demo-mode browser tests (Playwright, Chromium and WebKit) | 26 passed |
| `npm audit` | 0 vulnerabilities |
| Server integration suite | 99 passed |
| Concurrency, backup and restore | pass |
| Screen suites: writes, scenario, conflicts, policy | pass (writes 53, scenario 28) |
| Screen checks for the four Phase 23 features (`server/tests/phase23.mjs`) | pass |
| Demo and backend production builds | pass |
| Docker Compose: build, migrate, start, health check, `/briefing`, microphone header | pass |

The first full run reported 98 passed and 1 failed in the integration suite. The test replayed a one-time code after its 30-second window had moved on, so it was not replaying the spent code. The test now replays the exact code; the integration suite was then rerun on a fresh database (99 passed). Authentication code did not change.

## What these checks do not show

- Speech recognition was driven by a fake recogniser. Real Kannada or English recognition accuracy was not measured, and offline recognition is not claimed.
- The Phase 23 screen checks ran on the seed data plus records they created, which included no inspections. Briefing totals over a populated database are checked in Phase 24.
- Docker was checked for startup and serving, not under load.
