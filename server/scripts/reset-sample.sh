#!/bin/sh
# Destroys and recreates the LOCAL SAMPLE database only. Refuses any other environment.
set -e
node server/scripts/assert-local-sample.mjs
docker rm -f ecp-phase22-db >/dev/null 2>&1 || true
docker volume rm ecp-phase22-db_data >/dev/null 2>&1 || true
# Keep hosted Neon setup, account and MFA files under server/.data/hosted intact.
rm -rf server/.data/evidence
rm -f server/.accounts.json
npm run server:setup && npm run server:build && ECP_ACCOUNTS_FILE=server/.accounts.json npm run server:seed
