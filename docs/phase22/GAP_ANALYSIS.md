# Phase 22 gap analysis (baseline 96bedbb)

## What existed

| Area | Finding |
| --- | --- |
| Backend code | None. `origin/supabase` (0f21688) holds frontend code only. |
| Hosted database | No ECP Supabase project. The connected account has two unrelated projects, which were not touched. |
| Frontend | Complete in DEMO mode. BACKEND mode had login/MFA screens, an API client, a partial data provider, and unwired realtime and evidence adapters. |
| Design documents | Database and system architecture (Phase 21) describe a proposed design with the backend framework left open. |

## Gaps at the start

- Store mutations never called a server; BACKEND mode changed browser memory only.
- The workspace snapshot returned empty arrays for journeys and several other collections.
- No schema, authorization, sessions, evidence storage, audit or realtime source.

## Decision

A Node `node:http` service with PostgreSQL/PostGIS. It reuses the store's existing business actions on the server, inside one database transaction, so demo and backend rules cannot drift apart. The only new runtime dependency is `pg`.

Cost of that choice: each write loads the whole state and writes are serialised. This is adequate for a demonstration and has not been load-tested; replace it with per-record transactions before district-scale use.
