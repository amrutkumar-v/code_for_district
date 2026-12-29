#!/bin/sh
# Destroys and recreates the LOCAL SAMPLE database only. Refuses any other environment.
set -e
grep -q '^ECP_ENVIRONMENT=sample$' server/.env || { echo "Not a sample environment."; exit 1; }
docker rm -f ecp-phase22-db >/dev/null 2>&1 || true
docker volume rm ecp-phase22-db_data >/dev/null 2>&1 || true
rm -rf server/.data server/.accounts.json
npm run server:setup && npm run server:build && npm run server:seed
