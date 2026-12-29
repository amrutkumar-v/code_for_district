# Phase 22 verification report

Branch `feat/phase22-backend-integration`, from 96bedbb. All runs were on one Windows laptop with synthetic data and a local PostGIS container.

## Test results

| Check | Result |
| --- | --- |
| TypeScript check (frontend) | pass; `server/` is built by Vite and not type-checked |
| Unit and integration tests | 326 passed |
| DEMO browser tests (Playwright) | 24 passed |
| DEMO, BACKEND and server builds | pass |
| Server integration and authorization checks | 63 passed |
| Two-device BACKEND browser check | 19 passed |
| Dump and restore into a throwaway database | row counts match |
| `npm audit` | 0 vulnerabilities |

One snapshot contract test in `tests/unit/apiAndAdapters.test.ts` was rewritten because BACKEND mode now reads `/api/workspace` in one request.

## Requirements

| # | Requirement | Status | Notes |
| --- | --- | --- | --- |
| 1 | Discover existing infrastructure | PASS | No backend existed |
| 2 | Integration branch and gap analysis | PASS | |
| 3 | PostgreSQL/PostGIS schema | PARTIAL | Document columns with generated, constrained fields. No separate tables for departments, police stations and jurisdiction, notifications, OCR reviews, duplicate acknowledgements or consistency observations |
| 4 | Authentication and authorization | PARTIAL | No Revenue or Excise login roles; no account provisioning, password change or MFA enrolment |
| 5 | Endpoints | PARTIAL | Geo analytics, deployment summary and routing estimate are missing |
| 6 | Frontend in BACKEND mode | PARTIAL | All store mutations go to the server. Inspection, evidence, incident and page loading were exercised in a browser; other screens' write buttons were checked only through the API |
| 7 | Realtime | PASS | Across two isolated sessions, one server instance. Reconnect recovery is implemented but not tested |
| 8 | Private evidence storage | PARTIAL | No encryption at rest, malware scan or upload progress bar |
| 9 | Offline sync and concurrency | PARTIAL | Idempotency and 409 conflicts work for incidents, check posts and users. No offline queue (disabled pending policy), no draft recovery in BACKEND mode, no merge screen |
| 10 | Business rules on the server | PASS | Same code as DEMO, plus database constraints |
| 11 | DEMO/BACKEND isolation | PASS | |
| 12 | Reports and analytics | PARTIAL | Server report covers totals, cash, posts and incidents; other breakdowns are computed in the browser from permitted records |
| 13 | Testing and security baseline | PARTIAL | No ASVS assessment, penetration or load test |
| 14 | Demonstration scenario | PASS | All ten steps through the API; steps 3, 4, 7, 8, 9 also through the UI |
| - | Hosted database and deployment | BLOCKED | Needs a decision on hosting and authorisation |

## Reused and new

Reused: the React screens, store business rules, API client, data provider, realtime adapter, roster, journey and anomaly engines. New: `server/`, `src/lib/backendStore.ts`, `src/lib/serverMedia.ts`, two migrations, `docs/phase22/`.

## Readiness

Hackathon demonstration: ready on a local machine, with the limits above stated.

Production or real police data: not ready. See the open items in `SECURITY_MATRIX.md`; also each write loads the full state and writes are serialised.

## Known behaviour

A rejected action shows in the error banner; some buttons also log the rejection in the browser console. A screen refreshed by a live update while a form is open can still overwrite the newer values when that form is saved.
