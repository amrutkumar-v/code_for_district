#!/bin/sh
# Local fallback: RESETS the local SAMPLE database, then loads the synthetic demonstration data.
# Start the app afterwards with: npm run server:start
cd "$(dirname "$0")/../.." || exit 1
export ECP_EVIDENCE_STORE="${ECP_EVIDENCE_STORE:-filesystem}"
sh server/scripts/reset-sample.sh >/dev/null 2>&1 || { echo "reset failed"; exit 1; }
node --env-file=server/.env server/dist/main.js >"${TEMP:-/tmp}/ecp-demo.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null' EXIT INT TERM
for _ in $(seq 1 60); do curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1 && break; sleep 1; done
node server/scripts/demo-data.mjs
