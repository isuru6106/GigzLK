#!/usr/bin/env bash
set -euo pipefail

runtime_image=${1:?runtime image required}
migration_image=${2:?migration image required}
network=$(docker network create --internal "auth-smoke-$$-$RANDOM")
database=
auth=

cleanup() {
    local status=$?
    if (( status != 0 )); then
        if [[ -n "$auth" ]]; then docker logs "$auth" >&2 || true; fi
        if [[ -n "$database" ]]; then docker logs "$database" >&2 || true; fi
    fi
    if [[ -n "$auth" ]]; then docker rm -fv "$auth" >/dev/null || true; fi
    if [[ -n "$database" ]]; then docker rm -fv "$database" >/dev/null || true; fi
    docker network rm "$network" >/dev/null || true
}
trap cleanup EXIT

database_url=postgresql://auth_smoke:auth_smoke@postgres:5432/auth_smoke
database=$(docker run -d --network "$network" --network-alias postgres \
    -e POSTGRES_USER=auth_smoke -e POSTGRES_PASSWORD=auth_smoke -e POSTGRES_DB=auth_smoke \
    postgres:17-bookworm)

wait_for() {
    for (( attempt = 1; attempt <= 30; attempt++ )); do
        if "$@"; then return 0; fi
        sleep 1
    done
    echo "Timed out waiting for $1" >&2
    return 1
}

probe() {
    docker exec "$auth" node -e '
      const [path, expectedCode, expectedStatus] = process.argv.slice(1);
      (async () => {
        const response = await fetch("http://127.0.0.1:3006/health/" + path, {
          signal: AbortSignal.timeout(3000),
        });
        const body = await response.json();
        if (response.status !== Number(expectedCode) ||
            body.status !== expectedStatus || body.service !== "auth") {
          throw new Error(path + " returned " + response.status + " " + JSON.stringify(body));
        }
        console.log(path + " returned " + response.status + " " + body.status);
      })().catch(error => { console.error(error.message); process.exitCode = 1; });
    ' "$@"
}

wait_for docker exec "$database" pg_isready -q -h 127.0.0.1 -U auth_smoke -d auth_smoke
auth=$(docker run -d --network "$network" -e DATABASE_URL="$database_url" "$runtime_image")

wait_for probe live 200 UP
probe ready 503 DOWN

docker run --rm --network "$network" --user node -e DATABASE_URL="$database_url" \
    "$migration_image" ./node_modules/.bin/prisma migrate deploy

probe ready 200 UP

echo 'Stopping disposable PostgreSQL'
docker stop --time 5 "$database" >/dev/null
probe live 200 UP
probe ready 503 DOWN

echo 'Restarting disposable PostgreSQL'
docker start "$database" >/dev/null
wait_for docker exec "$database" pg_isready -q -h 127.0.0.1 -U auth_smoke -d auth_smoke
wait_for probe ready 200 UP
probe live 200 UP
