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

## Local fallback

Needs Docker Desktop; no internet once the images and packages are present. Map tiles need the
internet; the built-in vector map does not. `load-local-demo.sh` resets the local sample database.

```powershell
docker start ecp-phase22-db
```
```powershell
npm run server:build
```
```powershell
npm run build:backend
```
```powershell
sh server/scripts/load-local-demo.sh
```
```powershell
npm run server:start
```

Open http://127.0.0.1:8797. Accounts are in `server/.accounts.json`.
