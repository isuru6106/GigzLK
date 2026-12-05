#!/usr/bin/env bash
set -euo pipefail
runtime_image=${1:-gigzlk-auth:dev}
migration_image=${2:-gigzlk-auth-migrate:dev}
directory=$(cd "$(dirname "$0")" && pwd)
network=$(docker network create --internal "gateway-auth-smoke-$$-$RANDOM")
database=
auth=
gateway=
certificates=$(docker volume create "gateway-auth-certs-$$-$RANDOM")
cleanup() {
    status=$?
    for container in "$gateway" "$auth" "$database"; do
        if [[ -n "$container" ]]; then docker rm -fv "$container" >/dev/null || true; fi
    done
    docker volume rm "$certificates" >/dev/null || true
    docker network rm "$network" >/dev/null || true
    return "$status"
}
trap cleanup EXIT
database_url=postgresql://auth_smoke:auth_smoke@postgres:5432/auth_smoke
database=$(docker run -d --network "$network" --network-alias postgres \
    -e POSTGRES_USER=auth_smoke -e POSTGRES_PASSWORD=auth_smoke -e POSTGRES_DB=auth_smoke postgres:17-bookworm)
for (( attempt=1; attempt<=45; attempt++ )); do
    if docker exec "$database" pg_isready -q -h 127.0.0.1 -U auth_smoke -d auth_smoke; then break; fi
    sleep 1
done
docker run --rm --network "$network" --user node -e DATABASE_URL="$database_url" \
    "$migration_image" ./node_modules/.bin/prisma migrate deploy
auth=$(docker run -d --network "$network" --network-alias mock -e DATABASE_URL="$database_url" "$runtime_image")
for (( attempt=1; attempt<=45; attempt++ )); do
    if docker exec "$auth" node -e "fetch('http://localhost:3006/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
    sleep 1
done
docker exec "$auth" node -e "fetch('http://localhost:3006/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
docker run --rm --network none -v "$certificates:/certs" \
    -v "$directory/generate-dev-certs.cjs:/scripts/generate.cjs:ro" --entrypoint node "$migration_image" /scripts/generate.cjs
docker run --rm --network none --user root -v "$certificates:/certs" --entrypoint chmod "$migration_image" 644 /certs/ca.crt
gateway=$(docker run -d --network "$network" --network-alias gateway \
    -v "$directory/nginx.conf:/etc/nginx/nginx.conf:ro" \
    -v "$certificates:/run/secrets:ro" nginx:stable-bookworm \
    sh -ec 'cp /run/secrets/gateway.crt /tmp/gateway.crt; cp /run/secrets/gateway.key /tmp/gateway.key; sed "s@/run/secrets/gateway_certificate@/tmp/gateway.crt@;s@/run/secrets/gateway_private_key@/tmp/gateway.key@" /etc/nginx/nginx.conf > /tmp/smoke.conf; exec nginx -c /tmp/smoke.conf -g "daemon off;"')
docker run --rm --network "$network" -v "$certificates:/certs:ro" \
    -v "$directory/real-auth-smoke.cjs:/scripts/smoke.cjs:ro" --entrypoint node "$runtime_image" /scripts/smoke.cjs