#!/bin/sh
# Local fallback: RESETS the local SAMPLE database, then loads the synthetic demonstration data.
# Start the app afterwards with: npm run server:start
cd "$(dirname "$0")/../.." || exit 1
# Never load demo records into an existing server (which might be connected to Neon).
node --input-type=module -e '
import { createConnection } from "node:net";
const client = createConnection({host:"127.0.0.1", port:8797});
client.once("connect", () => { console.error("Stop the server on port 8797 first."); client.destroy(); process.exitCode=1; });
client.once("error", err => { if (err.code !== "ECONNREFUSED") { console.error("Cannot confirm port 8797 is free."); process.exitCode=1; } });
client.setTimeout(2000, () => { console.error("Port check timed out."); client.destroy(); process.exitCode=1; });
' || exit 1
export ECP_EVIDENCE_STORE="${ECP_EVIDENCE_STORE:-filesystem}"
sh server/scripts/reset-sample.sh || { echo "Reset failed"; exit 1; }
node --env-file=server/.env server/dist/main.js >"${TEMP:-/tmp}/ecp-demo.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null' EXIT INT TERM
ready=0
for _ in $(seq 1 60); do
  kill -0 "$server" 2>/dev/null || { echo "Local server exited; see ecp-demo.log."; exit 1; }
  curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1 && { ready=1; break; }
  sleep 1
done
[ "$ready" = 1 ] || { echo "Local server did not become healthy."; exit 1; }
ECP_BASE=http://127.0.0.1:8797 ECP_ACCOUNTS_FILE=server/.accounts.json node server/scripts/demo-data.mjs
