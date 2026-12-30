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

1. Create a free Neon project (region Singapore). Copy its connection string (direct, not pooled)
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
