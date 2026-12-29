# Setup, migrations and deployment

Needs Node 24, Docker, and the image `public.ecr.aws/supabase/postgres:17.6.1.171`.

## Local sample system (PowerShell)

```powershell
npm install
npm run server:setup
npm run server:build
npm run server:seed
npm run build:backend
npm run server:start
```

Open http://127.0.0.1:8797. Accounts are written to `server/.accounts.json` (ignored by git). For a current MFA code:

```powershell
node server/scripts/totp.mjs sup1
```

The data is synthetic. Seeding refuses to run unless `ECP_ENVIRONMENT=sample` and the database has no users.

## Tests

`npm test` (unit and integration), `npm run test:e2e` (DEMO browser tests). With the server running on a freshly seeded database: `npm run server:test`, `node server/tests/browser.mjs`. `sh server/scripts/backup-restore-check.sh` checks a dump and restore. `sh server/scripts/reset-sample.sh` destroys and recreates the sample database.

## Migrations

SQL files in `server/migrations`, applied in name order by `server:setup`. They are written to be re-runnable and additive. There is no migration history table; add one before maintaining a shared database. Never edit an applied file: add `003_*.sql`.

## DEMO and BACKEND builds

`npm run build` produces the DEMO app in `dist/`. `npm run build:backend` produces `dist-backend/`. BACKEND mode has no sample sign-in, no demo reset, no fallback to fictional records, and keeps no drafts or evidence in the browser.

## Deployment (not performed)

Needed before any hosted use: a managed PostgreSQL with PostGIS and the two restricted roles, private persistent storage for evidence, one application instance (rate limits and event listeners are in memory), HTTPS with `ECP_SECURE_COOKIES=true`, secrets from a secret manager, backups with a tested restore, and written authorisation before real police or election data is entered.
