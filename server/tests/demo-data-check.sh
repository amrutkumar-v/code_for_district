#!/bin/sh
# Reset the LOCAL SAMPLE database, start the server with database evidence storage and load the demo data.
cd "$(dirname "$0")/../.." || exit 1
export ECP_EVIDENCE_STORE=database
sh server/scripts/reset-sample.sh >/dev/null 2>&1 || { echo "reset failed"; exit 1; }
node --env-file=server/.env server/dist/main.js >"${TEMP:-/tmp}/ecp-demo.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null' EXIT INT TERM
for _ in $(seq 1 60); do curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1 && break; sleep 1; done
node server/scripts/demo-data.mjs
