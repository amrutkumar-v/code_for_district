#!/bin/sh
# One run of every check, each server suite on a freshly seeded LOCAL SAMPLE database.
# Destroys and recreates that sample database several times (reset-sample.sh refuses any other).
# Needs Docker and Google Chrome.   npm run server:accept
cd "$(dirname "$0")/../.." || exit 1
grep -q '^ECP_ENVIRONMENT=sample' server/.env 2>/dev/null || [ ! -f server/.env ] || { echo "Not a sample environment."; exit 1; }
log="${TMPDIR:-${TEMP:-/tmp}}/ecp-acceptance"
mkdir -p "$log"
failed=0
server=""
stop() { [ -n "$server" ] && kill "$server" 2>/dev/null && wait "$server" 2>/dev/null; server=""; }
trap stop EXIT INT TERM
run() { # name, command...
  name="$1"; shift
  if "$@" >"$log/$name.log" 2>&1; then r=PASS; else r=FAIL; failed=1; fi
  echo "$r $name: $(grep -E 'passed|failed|built in|restore|found [0-9]+ vulnerabilities|Tests +' "$log/$name.log" | tail -1 | cut -c1-90)"
}
fresh() { stop; sh server/scripts/reset-sample.sh >"$log/reset.log" 2>&1 || { echo "FAIL reset (see $log/reset.log)"; exit 1; }; start; }
start() {
  node --env-file=server/.env server/dist/main.js >>"$log/server.log" 2>&1 &
  server=$!
  for _ in $(seq 1 60); do curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1 && return; sleep 1; done
  echo "FAIL server did not start"; exit 1
}
if curl -fs http://127.0.0.1:8797/api/health >/dev/null 2>&1; then echo "Stop the server on port 8797 first."; exit 1; fi

run typecheck npm run typecheck
run unit npx vitest run
run e2e-demo npx playwright test
run build-demo npm run build
run audit npm audit
# The browser suites include the offline queue, which only an opted-in build contains.
VITE_ALLOW_OFFLINE_BACKEND_QUEUE=true npm run build:backend >"$log/build-backend-test.log" 2>&1 || { echo "FAIL backend test build"; exit 1; }
fresh; run integration node server/tests/integration.mjs
fresh; run concurrency node server/tests/concurrency.mjs
run backup-restore sh server/scripts/backup-restore-check.sh
fresh; run screens-writes node server/tests/writes.mjs
fresh; run screens-scenario node server/tests/scenario.mjs
fresh; run screens-conflicts node server/tests/browser.mjs
fresh; run screens-policy node server/tests/csp.mjs
fresh; run screens-phase23 node server/tests/phase23.mjs
fresh; run screens-phase24 node server/tests/phase24.mjs
stop
# Leave the default build behind: no offline persistence of operational data.
run build-backend npm run build:backend
# Voice Inspection is checked on the default build, the one that is deployed.
fresh; run screens-voice node server/tests/voice.mjs
stop
[ $failed = 0 ] && echo "ACCEPTANCE PASSED (logs: $log)" || echo "ACCEPTANCE FAILED (logs: $log)"
exit $failed
