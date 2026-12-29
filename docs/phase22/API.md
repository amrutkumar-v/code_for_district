# Backend API

Base URL: same origin as the web app. JSON unless stated.

## Conventions

- Session: `ecp_session` cookie (HttpOnly, SameSite=Strict, 8 h).
- CSRF: every non-GET call after sign-in sends `X-CSRF-Token` equal to the `ecp_csrf` cookie.
- Writes: `POST /api/commands/:name` with `{ "args": [...] }` returns `{ result, replayed }`.
- `Idempotency-Key`: a repeat with the same data replays the first result; with different data it is rejected (422).
- `X-Record-Version`: **required** on every update to an existing record (428 without it, 409 if the record changed since it was read). Take it from GET-by-id or from `recordVersions` in the workspace; send 0 for a record that must not exist yet.
- Errors: `{ code, message }` with 401, 403, 404, 409, 413, 415, 422, 429 or 500.
- Lists: `?page&pageSize&sortBy&sortDir&from&to` plus equality filters; response `{ items, total, page, pageSize }`.

## Authentication

| Method | Path | Notes |
| --- | --- | --- |
| POST | /api/auth/login | `{identifier,password}`; answers with the next step: `passwordChangeRequired`, `mfaEnrolRequired` or `mfaRequired` (with `challengeId`), else the user |
| POST | /api/auth/mfa/verify | `{challengeId,code}`; code is a TOTP or an unused recovery code |
| POST | /api/auth/mfa/enrol | `{challengeId,code}`; returns recovery codes once |
| POST | /api/auth/password/complete | `{challengeId,newPassword}` replaces a temporary password |
| POST | /api/auth/password | Change own password; ends other sessions |
| GET, POST | /api/admin/accounts | Administrator: list; create with a temporary password |
| POST | /api/admin/accounts/:id/:action | `activate`, `deactivate`, `reset-password`, `reset-mfa`, `revoke-sessions` |
| POST | /api/auth/logout | |
| GET | /api/auth/me | |

## Reads

| Path | Notes |
| --- | --- |
| GET /api/workspace | Everything the caller may see (row-level security) |
| GET /api/{admin/users, checkposts, inspections, incidents, journeys, journey-alerts, travel-time-anomalies, route-estimates, inspection-corrections, seizures, audit-logs} | Lists |
| GET /api/coordination/{messages, reinforcements}, /api/deployments/assignments, /api/rosters/{personnel, shifts} | Lists |
| GET /api/{inspections, incidents, checkposts, journeys}/:id | With `X-Record-Version` |
| GET /api/reports/consolidated?from&to&checkPostId | Admin and supervisor; IST day boundaries |
| GET /api/analytics/geo, /api/analytics/insights, /api/deployments/summary | Computed from the rows the caller may see |
| GET /api/rosters/weekly | |
| GET, PUT /api/users/me/preferences | Interface language |
| GET /api/events/stream | Server-sent events; no record data |
| GET /api/health | No session |

## Writes (REST aliases of commands)

`POST /api/inspections`, `PATCH /api/incidents/:id`, `POST /api/incidents/:id/notes`, `POST /api/checkposts`, `PATCH /api/checkposts/:id[/coordinates]`, `POST /api/checkposts/:id/extend`, `PATCH /api/admin/users/:id`, `PATCH /api/journey-alerts/:id`, `PATCH /api/travel-time-anomalies/:id`, `POST /api/inspections/:id/{corrections,amendments}`, `PATCH /api/inspection-corrections/:id`, `POST|PATCH /api/seizures[/:id]`, `POST /api/coordination/messages[/:id/{acknowledge,resolve}]`, `POST|PATCH /api/coordination/reinforcements[/:id]`, `POST /api/deployments/assignments[/:id/renew]`, `POST|PATCH /api/rosters/personnel[/:id]`, `PUT /api/rosters/{shifts,role-requirements}`, `POST /api/rosters/weekly[/:id/{assignments,publish}]`, `POST /api/analytics/insights/:key/review`, `POST /api/evidence/metadata`, `PUT /api/users/me/preferences`.

Command names and permitted roles: `server/src/commands.ts`.

## Evidence

| Method | Path | Notes |
| --- | --- | --- |
| PUT | /api/media/:id?kind=&name= | Raw bytes, 20 MB limit, type checked from content; never overwrites |
| GET | /api/media/:id/url | Signed link, valid 120 s |
| GET | /api/media/:id/content?exp&sig | Needs the same session; integrity re-checked |

## Other writes

`POST /api/journeys/:id/arrivals`, OCR-review and duplicate-acknowledgement on an inspection, `PUT /api/route-estimates/:origin/:destination`, `POST /api/media/:id/verify` (the server recomputes the hash and records the result).

## Routing

`POST /api/routing/estimate` returns a stored or administrator-entered estimate if there is one, else asks the OSRM-compatible router at `ECP_ROUTING_URL`. With no router configured it answers 503 `ROUTING_NOT_CONFIGURED`.
