#!/usr/bin/env bash
# Run against a fresh, isolated Docker Compose project on the CI runner.
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")/../.." && pwd)
example="$root/infrastructure/docker/.env.example"
fixture=$(mktemp)
project="gigzlk-smoke-${BASHPID}-${RANDOM}"
compose=(docker compose --project-name "$project" --env-file "$fixture"
    -f "$root/infrastructure/docker/compose.yaml")

cleanup() {
    local status=$?
    trap - EXIT
    if ((status != 0)); then
        "${compose[@]}" logs --tail 60 || true
    fi
    if ! "${compose[@]}" down --volumes; then
        status=1
    fi
    rm -f -- "$fixture"
    exit "$status"
}
trap cleanup EXIT

# Shell values take precedence over --env-file. Clear only the fixture keys.
while IFS='=' read -r key _; do
    if [[ $key =~ ^[A-Z_]+$ ]]; then
        unset "$key"
    fi
done < "$example"
sed -E 's/^([A-Z_]+_PASSWORD)=$/\1=smoke-only-\1/' "$example" > "$fixture"

"${compose[@]}" up -d --wait --wait-timeout 150 postgres redis kafka

for service in auth user job application contract payment operations chat notification ml; do
    password_key="${service^^}_DB_PASSWORD"
    database="gigzlk_${service}"
    postgres_result=$("${compose[@]}" exec -T postgres sh -ec '
        PGPASSWORD=$(printenv "$1")
        export PGPASSWORD
        exec psql -XAtw -h 127.0.0.1 -U "$2" -d "$2" -v ON_ERROR_STOP=1
    ' sh "$password_key" "$database" <<'SQL'
SELECT current_database() = current_user
    AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    AND NOT EXISTS (
        SELECT FROM pg_database
        WHERE left(datname, 7) = 'gigzlk_'
          AND datname <> current_database()
          AND has_database_privilege(current_user, datname, 'CONNECT')
    )
FROM pg_roles
WHERE rolname = current_user;
SQL
    )
    if [[ $postgres_result != t ]]; then
        echo "PostgreSQL role or database isolation check failed for $database." >&2
        exit 1
    fi
    echo "PostgreSQL login and role isolation passed for $database."
done

postgres_ml() {
    "${compose[@]}" exec -T postgres sh -ec '
        PGPASSWORD="$ML_DB_PASSWORD" exec "$@" -h 127.0.0.1 -U gigzlk_ml -w
    ' sh "$@"
}

postgres_ml psql -Xq -v ON_ERROR_STOP=1 -d gigzlk_ml <<'SQL'
CREATE TABLE public.member4_restore_fixture (id integer PRIMARY KEY, payload text NOT NULL);
INSERT INTO public.member4_restore_fixture VALUES
    (1, 'restore-first'),
    (2, 'restore-second');
SQL

"${compose[@]}" exec -T postgres sh -ec '
    PGPASSWORD="$POSTGRES_PASSWORD" exec createdb -h 127.0.0.1 -U "$POSTGRES_USER" \
        -w --owner gigzlk_ml gigzlk_ml_restore
'

postgres_ml pg_dump --format=custom --table=public.member4_restore_fixture -d gigzlk_ml |
    postgres_ml pg_restore --single-transaction --exit-on-error --no-owner --no-privileges \
        -d gigzlk_ml_restore

restored=$(postgres_ml psql -XAt -v ON_ERROR_STOP=1 -d gigzlk_ml_restore \
    -c 'SELECT id, payload FROM public.member4_restore_fixture ORDER BY id;')
if [[ $restored != $'1|restore-first\n2|restore-second' ]]; then
    echo "PostgreSQL restore did not recover the expected fixture rows." >&2
    exit 1
fi
echo "PostgreSQL restored both fixture rows into a separate database."

redis_authenticated() {
    "${compose[@]}" exec -T redis sh -ec '
        REDISCLI_AUTH="$REDIS_PASSWORD" exec redis-cli --raw "$@"
    ' sh "$@"
}

check_redis_authentication() {
    local anonymous authenticated
    anonymous=$("${compose[@]}" exec -T redis redis-cli --raw ping)
    authenticated=$(redis_authenticated ping)
    if [[ $anonymous != 'NOAUTH Authentication required.' || $authenticated != PONG ]]; then
        echo "Redis authentication check failed." >&2
        exit 1
    fi
}

check_redis_authentication
echo "Redis rejected anonymous access and accepted authenticated PING."

cache_key=gigzlk:ci:restart
cache_value=redis-restart-smoke
if [[ $(redis_authenticated set "$cache_key" "$cache_value") != OK ||
      $(redis_authenticated get "$cache_key") != "$cache_value" ]]; then
    echo "Redis could not round-trip the synthetic cache entry before restart." >&2
    exit 1
fi

"${compose[@]}" stop redis
"${compose[@]}" up -d --no-recreate --wait --wait-timeout 60 redis

check_redis_authentication
if [[ $(redis_authenticated exists "$cache_key") != 0 ]]; then
    echo "Redis retained the synthetic cache entry despite disabled persistence." >&2
    exit 1
fi
echo "Redis recovered authenticated access and discarded the cache entry after restart."

topic=gigzlk.ci.smoke.v1
"${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh \
    --bootstrap-server kafka:29092 --create --topic "$topic" \
    --partitions 1 --replication-factor 1

# Probe the broker's host listener from inside its container.
description=$("${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh \
    --bootstrap-server 127.0.0.1:9092 --describe --topic "$topic")
if ! grep -Eq 'PartitionCount:[[:space:]]+1([[:space:]]|$)' <<< "$description"; then
    echo "Kafka topic or listener check failed." >&2
    exit 1
fi
echo "Kafka topic creation and metadata lookup passed on both listeners."

payload=gigzlk-kafka-restart-smoke
printf '%s\n' "$payload" | "${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-console-producer.sh \
    --bootstrap-server kafka:29092 --topic "$topic" \
    --producer-property acks=all --producer-property delivery.timeout.ms=15000 \
    --producer-property request.timeout.ms=10000 --producer-property max.block.ms=15000

"${compose[@]}" stop kafka
"${compose[@]}" up -d --no-recreate --wait --wait-timeout 150 kafka

received=$("${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-console-consumer.sh \
    --bootstrap-server 127.0.0.1:9092 --topic "$topic" \
    --from-beginning --max-messages 1 --timeout-ms 20000)
if [[ $received != "$payload" ]]; then
    echo "Kafka record did not survive the broker restart." >&2
    exit 1
fi
echo "Kafka delivered the expected record after restarting the broker."
