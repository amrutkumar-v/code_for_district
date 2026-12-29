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

`npm run server:accept` runs every check in order (type check, unit tests, DEMO browser tests, builds, audit, server, concurrency, backup, and browser suites), reseeding the local sample database between suites. It needs Docker, Google Chrome and no server on port 8797.

Individually: `npm test`, `npm run test:e2e`; with a server on freshly seeded data `npm run server:test`, `node server/tests/{concurrency,writes,scenario,browser,csp}.mjs`. `sh server/scripts/reset-sample.sh` destroys and recreates the sample database.

## Migrations

`node server/scripts/migrate.mjs` (locally `npm run server:migrate`) applies each file in `server/migrations` once, in name order, each in its own transaction, and records it with a checksum in `ecp_ops.schema_migrations`. It refuses an applied file that has changed: add a new one. It needs a database owner that may create roles and the `postgis`, `btree_gist` and `pgcrypto` extensions; superuser was not needed in the clean-install check.

## DEMO and BACKEND builds

`npm run build` produces the DEMO app in `dist/`. `npm run build:backend` produces `dist-backend/`. BACKEND mode has no sample sign-in, no demo reset and no fallback to fictional records.

The offline queue keeps operational data in the browser and is off by default. It works only in a build made with `VITE_ALLOW_OFFLINE_BACKEND_QUEUE=true` talking to a server with `ECP_ENVIRONMENT=sample`. Do not enable it for real data without an approved device-security policy.

## Configuration

| Variable | Purpose |
| --- | --- |
| ECP_ENVIRONMENT | `production` for real installs; `sample` allows seeding, reset and the offline queue |
| ECP_ADMIN_DATABASE_URL | Migrations only; do not give it to the running application |
| ECP_ENGINE_DATABASE_URL, ECP_READER_DATABASE_URL | The two application roles; migration sets their passwords from these URLs. Add `?sslmode=require` for a managed database |
| ECP_MFA_KEY | 32 random bytes, base64. Losing it makes every enrolled authenticator unusable |
| ECP_URL_SECRET | Long random string for evidence links |
| ECP_EVIDENCE_DIR | Private persistent volume |
| ECP_PORT, ECP_HOST, ECP_STATIC_DIR | Listener and web files |
| ECP_SECURE_COOKIES | `true` behind HTTPS |
| ECP_TRUST_PROXY | `true` only behind a proxy that appends X-Forwarded-For |
| ECP_LOGIN_LIMIT_PER_MINUTE | Sign-in attempts per client address |
| ECP_ROUTING_URL, ECP_ROUTING_TOKEN | Authorised road router, optional |

## Deployment (not performed)

`Dockerfile` builds one image with the API and web app. `docker-compose.yml` adds PostGIS and a one-shot migration and publishes the app on loopback for an HTTPS proxy. It was built and run on the development laptop (see the verification report); it has not been run on a hosting provider or behind HTTPS. Set `ECP_IMAGE_TAG` per release so the previous image is still there to roll back to.

With compose, put `ECP_DB_ADMIN_PASSWORD`, `ECP_ENGINE_PASSWORD`, `ECP_READER_PASSWORD`, `ECP_MFA_KEY` and `ECP_URL_SECRET` in an untracked `.env` (letters and digits only for the three passwords, since they are placed in URLs), then:

```powershell
docker compose up -d --build
```

```powershell
docker compose exec app node server/dist/bootstrap-admin.js chief "Administrator Name"
```

The second command prints a temporary password once and works only while there is no active administrator. At first sign-in that account changes it and enrols an authenticator. Health check: `GET /api/health`.

On a managed host: provision PostgreSQL with PostGIS, run `migrate.mjs` as the owner, run one application instance with a private persistent disk, take secrets from the host's secret store.

## Backup and rollback

Back up the database and the evidence directory together.

```powershell
docker compose exec -T db pg_dump -U postgres -d ecp -Fc -f /tmp/ecp.dump
```

```powershell
docker compose cp db:/tmp/ecp.dump ./ecp.dump
```

```powershell
docker compose cp app:/data/evidence ./evidence-backup
```

Take a backup before every upgrade. Migrations only move forward, so to roll back, restore the pre-upgrade backup into a new, empty stack and start the previous image. Stop the old stack first (`docker compose stop`), keep `ECP_MFA_KEY` and `ECP_URL_SECRET` unchanged, and use a new project name so the old volumes stay untouched:

```powershell
docker compose -p ecp-restore up -d db
```

Wait until `docker compose -p ecp-restore ps` shows the database healthy. The two roles must exist before the restore, because the dump does not contain them:

```powershell
docker compose -p ecp-restore exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create role ecp_engine login" -c "create role ecp_reader login" -c "drop database ecp" -c "create database ecp template template0"
```

```powershell
docker compose -p ecp-restore cp ./ecp.dump db:/tmp/ecp.dump
```

```powershell
docker compose -p ecp-restore exec -T db pg_restore -U postgres -d ecp --exit-on-error /tmp/ecp.dump
```

```powershell
docker compose -p ecp-restore create app
```

```powershell
docker compose -p ecp-restore cp ./evidence-backup/. app:/data/evidence
```

```powershell
docker compose -p ecp-restore up -d
```

The `drop database` above acts on the new stack's empty database. These steps were run with synthetic data; the account, its authenticator, a check post and an evidence file came back.

Written authorisation is needed before real police or election data is entered.
