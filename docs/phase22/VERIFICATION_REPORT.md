# Phase 22 verification report

Branch `feat/phase22-backend-integration`, final completion pass after `91d6b1a`. All runs were on one Windows laptop with synthetic data and local containers. Nothing was deployed to a host.

## Acceptance run

`npm run server:accept`, 30 December 2026. All steps passed.

| Check | Result |
| --- | --- |
| TypeScript, frontend and server | no errors |
| Unit and integration tests | 329 passed |
| DEMO browser tests (Playwright) | 24 passed |
| DEMO and BACKEND builds | pass |
| `npm audit` | 0 vulnerabilities |
| Server integration and authorization checks | 99 passed |
| Simultaneous writes from seven officers | 105 of 105 stored once, unique reference numbers; of ten competing edits one succeeded and nine got 409 |
| Dump and restore into a throwaway database | row counts match |
| Screen write actions (`writes.mjs`) | 47 passed in the run; 53 after account enrolment and reset steps were added and it was rerun on its own |
| Ten-step scenario, departments and offline queue through the screens (`scenario.mjs`) | 28 passed |
| Two-device conflict check (`browser.mjs`) | pass |
| Content-Security-Policy: local OCR and map (`csp.mjs`) | pass |

## Performance

Local machine, loopback network, so these exclude real network and hosting latency.

| Measure | Result |
| --- | --- |
| 700 simultaneous inspection submissions, about 1,700 stored | 85 writes/s; p50 36 ms, p95 236 ms, max 2.3 s |
| 105 submissions on a fresh database (acceptance run) | p50 76 ms, p95 608 ms, max 2.3 s |
| Workspace read | median 48-60 ms |
| Paged list | median 15-17 ms |

## Clean installation

On an empty database owned by a non-superuser with `CREATEROLE`: all four migrations applied, a second run was a no-op, the first administrator was created (a second attempt was refused), changed the temporary password, enrolled an authenticator, added the first check post and loaded the workspace. Cookies were marked Secure and HSTS was sent.

## Container deployment

Run with Docker 29.10.1 on the same laptop, over HTTP on loopback with throwaway secrets.

| Check | Result |
| --- | --- |
| Image build, database, migrations, application health check | pass |
| First administrator, forced password change, MFA enrolment | pass |
| Web app served; browser sign-in and five screens, no policy violations | pass |
| Stop (clean exit) and recreate: account, check post and evidence kept | pass |
| Backup, then restore into a separate empty stack | pass, after the fix below |

The first restore attempt lost the evidence files: `app` and `migrate` built separate images, so the app container could not be created on a fresh host to copy them into. Both now use one tagged image.

## Priorities

| Priority | Status | What is done, and what is not |
| --- | --- | --- |
| 1 Data integrity | PARTIAL | Updates require a record version (428, 409); conflict dialog; each command loads only the rows it needs; serializable transactions with retry replace the global write queue. Not done: `GET /api/workspace` still returns every row the caller may see, so read cost grows with data |
| 2 Account management | PASS | Create, activate, deactivate, password change and reset, MFA enrolment, recovery and reset, session revocation, Revenue and Excise accounts, audit. The department permission set is an assumption awaiting an approved policy |
| 3 Missing endpoints | PASS, routing BLOCKED | GIS analytics, deployment summary, reports, preferences, arrivals, OCR review, duplicate acknowledgement, evidence verification. Road estimates need an authorised router URL; without one the API says so |
| 4 Offline synchronization | PARTIAL | Inspection submit, amendment, incident update and coordination message are queued with idempotency keys and retried; other writes and evidence files are not queued. Off unless the build and a sample server both allow it |
| 5 Browser integration | PARTIAL | Screen tests cover the write actions and the ten steps. Not clicked on screen: travel-time anomaly review and operational insight review (their data needs elapsed time), and roster archive (offered only for completed weeks; checked by API). Desktop width only in BACKEND mode |
| 6 Security and performance | PARTIAL | RBAC, row-level security, CSRF, MFA, lockout, evidence access, append-only audit, headers, load and restore checked. No OWASP ASVS assessment, penetration test or malware scanning |
| 7 Deployment readiness | PARTIAL | Environment configuration, Dockerfile, compose, migrations, health check, first-administrator command, backup and rollback notes. The container stack was built and run locally; no hosting provider, managed database or HTTPS proxy was tried |

## Defects found by the screen tests and fixed

- Pages kept open for Back navigation held their live-update connections; after several the browser ran out of connections and a roster publish timed out.
- Revenue and Excise accounts got a back link to a page they cannot open.
- A live update could let an open form overwrite newer values; forms now send the version they were opened with.

## Readiness

Hackathon demonstration on a local machine: ready, with synthetic data.

Production or real police or election data: not ready. It needs a hosted deployment exercised end to end, an approved device-security and departmental-access policy, a security assessment, and written authorisation.
