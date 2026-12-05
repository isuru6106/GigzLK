#!/usr/bin/env bash
set -euo pipefail
image="${1:-gigzlk-contract:ci}"
: "${CONTRACT_DATABASE_URL:?Use the disposable Contract CI database}"
container="gigzlk-contract-ci-${GITHUB_RUN_ID:-local}-${RANDOM}"
cleanup() { docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run --rm --entrypoint sh "$image" -ec '
  test "$(id -u)" != 0
  ! command -v npm
  ! command -v npx
  node --check dist/main.js
'
# Migration execution is explicit and separate from the runtime listener.
docker run --rm --network host -e CONTRACT_DATABASE_URL "$image" node dist/migrate.js
docker run --rm --network host -e CONTRACT_DATABASE_URL "$image" node dist/migrate.js
docker run -d --name "$container" --network host -e CONTRACT_DATABASE_URL "$image" >/dev/null
ready=false
for attempt in $(seq 1 30); do
  if docker exec "$container" node -e '
    fetch("http://127.0.0.1:3010/health/ready",{signal:AbortSignal.timeout(6000)})
      .then(async r=>{const b=await r.json();if(!r.ok||b.businessRoutes!=="DISABLED")process.exit(1)})
      .catch(()=>process.exit(1))
  '; then ready=true; break; fi
  sleep 1
done
test "$ready" = true
docker exec "$container" node -e '
  fetch("http://127.0.0.1:3010/internal/v1/contracts/assignments/11111111-1111-4111-8111-111111111111")
    .then(async r=>{const b=await r.json();if(r.status!==503||b.code!=="CONTRACT_UNAVAILABLE")process.exit(1)})
    .catch(()=>process.exit(1))
'
docker stop --time 10 "$container" >/dev/null
exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$container")"
test "$exit_code" = 0 || test "$exit_code" = 143
echo 'PASS: non-root image, explicit repeatable migration, readiness, disabled lookup and graceful stop.'
