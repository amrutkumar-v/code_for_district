#!/bin/sh
# Runs one check against a freshly seeded LOCAL SAMPLE database:  sh server/tests/run-one.sh server/tests/phase24.mjs
cd "$(dirname "$0")/../.." || exit 1
sh server/scripts/reset-sample.sh >/dev/null 2>&1 || { echo "reset failed"; exit 1; }
node --env-file=server/.env server/dist/main.js >"${TEMP:-/tmp}/ecp-run-one.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null' EXIT INT TERM
for _ in $(seq 1 60); do curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1 && break; sleep 1; done
node "$1"
