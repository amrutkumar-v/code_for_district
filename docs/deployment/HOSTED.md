# Hosted demonstration and local fallback

Synthetic data only. This is a hackathon demonstration, not a production or official deployment.

## Architecture

| Part | Choice |
| --- | --- |
| Web app and API | One Render free web service built from the `Dockerfile`, HTTPS by Render |
| Database | Neon free PostgreSQL with PostGIS |
| Evidence | Private table in the same database (`ECP_EVIDENCE_STORE=database`); Render's free disk is wiped on restart |
| Realtime | Server-Sent Events from the single instance |

## Free-tier limits

- Render: 0.1 CPU, 512 MB. Sleeps after 15 minutes without requests; the next visit waits about a
  minute. 750 instance hours a month. Open the site a few minutes before judging.
- Neon: 1 GB storage, 100 compute-unit hours a month, compute suspends after 5 idle minutes.
  Evidence files count towards the 1 GB.
- No payment card is needed for either. Do not upgrade without approval.

## Deploy

### Neon CLI setup (existing dedicated ECP project)

Use the original Phase 24 hosted setup with the CLI-provided environment variables. Authenticate on your own laptop if necessary. Never paste the database password into chat or commit it.

```powershell
npm i -g neon@latest
neon login
neon init -y --org-id org-restless-mud-90715470 --project-id proud-sky-04857031 --branch production --services postgres
neon deploy
npm ci
npm run build
npm run build:backend
npm run server:build
npm run server:setup:neon
npm run server:start:neon
```

The setup command reads `DATABASE_URL_UNPOOLED` first, then `DATABASE_URL`, then the original private URL file described below. It uses the direct owner connection only for migrations and role initialization. The runtime uses separate `ecp_engine` and `ecp_reader` database credentials, not the owner. Existing app-managed authentication and private database-backed evidence remain unchanged. `.env`, `.env.local`, `.neon`, and `server/.data/hosted/` are excluded from Git and the Docker context. Keep the generated `render.env` private, including the original MFA encryption key; setup refuses to regenerate secrets against a database already containing accounts. The local runtime is bound to loopback on port 8797, while Render uses HTTPS.

Verify `http://127.0.0.1:8797/api/health` returns HTTP 200, sign in using the private `server/.data/hosted/accounts.json`, then test inspection creation and evidence upload/download. No real operational data may be used.

### Existing manual setup alternative

1. Create a free Neon project (Render and Neon in the same region; the current project is in US East, Ohio). Copy its connection string (direct, not pooled)
   into `server/.data/hosted/database-url.txt`. That folder is ignored by git.
2. Run:

```powershell
npm run server:build
```
```powershell
node server/scripts/hosted-setup.mjs
```

3. In Render: New, Blueprint, choose this repository. When asked for the four secret variables,
   copy them from `server/.data/hosted/render.env`.
4. Load the demonstration records (needs `ffmpeg`):

```powershell
$env:ECP_BASE="https://YOUR-SERVICE.onrender.com"; $env:ECP_ACCOUNTS_FILE="server/.data/hosted/accounts.json"; node server/scripts/demo-data.mjs
```

The private account handover is `server/.data/hosted/accounts.json`. Keep it off the repository.
Supervisor and administrator sign-in also needs a 6-digit code. Either add the `totpSecretHex` to an
authenticator app or print the current code:

```powershell
$env:ECP_ACCOUNTS_FILE="server/.data/hosted/accounts.json"; node server/scripts/totp.mjs sup1
```

## Backup and rollback

- Backup (evidence included):
  `docker run --rm postgis/postgis:17-3.5 pg_dump --no-owner -Fc "<connection string>" > ecp-hosted.dump`
  (run it from Git Bash so the binary file is not re-encoded).
- Application rollback: in Render, open Events and roll back to an earlier deploy.
- Database: migrations only add. To undo one, restore the dump taken before it.

## Local fallback (preserve existing data)

Use Docker Desktop, the dedicated local `ecp-phase22-db` container and `server/.env`.
This is separate from the Neon-backed local runtime started by `server:start:neon`. Stop
that runtime (Ctrl+C in its terminal) **before** starting the local fallback on port 8797.
Do not point `server/.env` at Neon or pass the hosted environment variables into the local scripts.

**Existing initialized sample database:** from the project root in PowerShell:

```powershell
docker start ecp-phase22-db
npm run build:backend
npm run server:build
npm run server:start
```

Open http://127.0.0.1:8797 and check http://127.0.0.1:8797/api/health for
`{"ok":true,"environment":"sample"}`. Use the local private `server/.accounts.json` credentials.
Never copy the hosted accounts file over it.

**First-time local Docker install only:** run `npm ci`, `npm run server:setup`,
`npm run build:backend`, `npm run server:build`, then `npm run server:seed` before
`npm run server:start`. Seeding an already populated database fails closed; do not reset
an existing database to solve missing credentials. The frontend, local OCR and vector
map can run offline once packages/images are installed, but live map tiles need internet.

### Optional clean synthetic demonstration reset (destructive, not necessary for startup)

Back up the local sample database and evidence first if you need them. From Git Bash
with Docker available and **both servers stopped**:

```bash
sh server/scripts/load-local-demo.sh
```

This recreates the **local** sample database and local evidence only, generates new
local sample credentials, and populates synthetic data. The guard refuses nonlocal
database URLs or conflicting inherited database settings. The script preserves
`server/.data/hosted/` (Neon URL, runtime settings, account and MFA secrets).
It explicitly targets the local server and local accounts for loading demo records.
It will not start when port 8797 already has a listener. Never use this reset on
the hosted database. After the loader completes, run `npm run server:start`.

### Last-resort UI-only fallback

For a sample-data presentation without the database, run `npm run build` and
`npm run preview -- --host 127.0.0.1`, then open the printed localhost URL.
This is DEMO mode: it is not connected to Neon, does not prove server authorization
or cross-device sync, and must never be used for real operational data.

## Temporary MFA bypass (sample data only)

Setting `ECP_MFA_BYPASS_UNTIL` on the Render service to an ISO time, such as
`2026-12-31T04:00:00Z`, lets privileged accounts sign in with the password alone until then. It
works only when `ECP_ENVIRONMENT=sample`, is ignored if the time is more than 72 hours ahead, and
lapses without a redeploy. To end it early, delete the variable and redeploy. Sessions opened
while it was on stay signed in for up to 8 hours. `hosted-verify.mjs` expects MFA and reports a
failure while the bypass is on.

## Public deployment and repeatable verification

- Public demo URL: https://ecp-shivamogga.onrender.com
- Health: https://ecp-shivamogga.onrender.com/api/health
- Render branch: `feat/neon-deployment-setup`; the tested version is in the verification report.
- Hosted private account handover: `server/.data/hosted/accounts.json`, never committed.
- The free Render instance may take time to wake. Warm it before judging and check
  health. Auto-deploy is disabled; subsequent Git commits do not change the running app.
- Keep only synthetic records in this environment. No real police data or public credentials.

Repeat the read-only public responsive login/permission checks from a laptop with
Playwright Chromium available:

```powershell
$env:ECP_BASE="https://ecp-shivamogga.onrender.com"
npx playwright install chromium
node server/tests/hosted-public-mobile.mjs
```

If Chrome is already installed, you can set `$env:CHROME_PATH` to its executable
instead of downloading Playwright Chromium. The script checks the login at
390×844, 768×1024 and 1440×900 in both languages, uncaught page errors, health,
and the sign-in redirect for protected dashboard access. It does not create records.

For the authenticated integration test, use the private hosted credentials with
`server/tests/hosted-verify.mjs`. **Each run adds one synthetic inspection, incident and
photo**; avoid rerunning it needlessly. For authenticated mobile verification, separately
sign in as officer and supervisor and check inspection, evidence, dashboard, map,
rosters, history and reporting on a real phone. Keep credentials and MFA secrets private.

See [deployment verification report](PUBLIC_VERIFICATION.md) for the exact evidence
and outstanding checks.
