# Local PostgreSQL Development

## Scope

This setup runs PostgreSQL for local GigZLK development.
Redis and Kafka are also available, and the ML container is optional under the `ml` profile.

Requirements:
- Docker Desktop running Linux containers
- Docker Compose
- PowerShell 5.1 or later

Run the commands below from the repository root.

## First-time setup

Generate local credentials:

```powershell
.\infrastructure\docker\setup-local.ps1
```

The script creates infrastructure/docker/.env from .env.example.
It generates separate passwords and refuses to overwrite an existing file.
Never commit or share your .env.

Validate configuration without printing resolved passwords:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml config --quiet
```

Start PostgreSQL:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d --wait postgres
```

Check status:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml ps
```

## Configuration checks in CI

The Local Compose checks workflow renders the base configuration with
all profiles enabled. It fills the example password slots with synthetic
values in a temporary file and passes the rendered JSON directly to the
loopback validator without printing it. Each published port must specify a
loopback host IP, and host networking is rejected. Internal `expose` entries
can remain container-only.

The configuration check runs before the runtime smoke test. On the CI runner,
the smoke test starts PostgreSQL, Redis and Kafka in a separate Compose
project using synthetic credentials. It checks the ML database login and
role isolation, confirms Redis rejects unauthenticated PING, and creates
and describes a test topic through the Kafka broker's two listeners. Both
Kafka probes run from inside the broker container. The smoke test removes
only the project it created, including its test volumes.

The PostgreSQL health check targets TCP so the temporary socket used during
database initialization does not count as readiness. The ML service image,
Auth and vector overlays, and real application integrations are outside
this runtime smoke test.

## Connections

From applications running directly on Windows:
- Host: 127.0.0.1
- Port: 5433 by default

From application containers on this Compose network:
- Host: postgres
- Port: 5432

A separate Compose project must explicitly join the network before
it can resolve postgres.

If host port 5433 is occupied, change POSTGRES_HOST_PORT in your
local .env, then recreate the service with the start command.

## Service databases

Each service has its own database and login role.

| Service | Database and role | Local password variable |
|---|---|---|
| Auth | gigzlk_auth | AUTH_DB_PASSWORD |
| User | gigzlk_user | USER_DB_PASSWORD |
| Job | gigzlk_job | JOB_DB_PASSWORD |
| Application | gigzlk_application | APPLICATION_DB_PASSWORD |
| Contract | gigzlk_contract | CONTRACT_DB_PASSWORD |
| Payment | gigzlk_payment | PAYMENT_DB_PASSWORD |
| Operations | gigzlk_operations | OPERATIONS_DB_PASSWORD |
| Chat | gigzlk_chat | CHAT_DB_PASSWORD |
| Notification | gigzlk_notification | NOTIFICATION_DB_PASSWORD |
| ML | gigzlk_ml | ML_DB_PASSWORD |

Use the relevant password from your own local .env.
Do not use gigzlk_admin as an application account.

The admin account remains privileged and can access all databases.
Service accounts have no default access to other service databases.

Service owners manage their own tables and migrations.
Prisma development migrations may need a separately provisioned
shadow database; service accounts intentionally lack CREATEDB.

## Data persistence

Database files are stored in the named volume:
gigzlk-local_postgres_data

Stop containers while retaining data:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml stop
```

Start them again using up -d --wait postgres.

Remove containers and the Compose network while retaining data:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml down
```

Do not add --volumes or -v unless intentionally deleting local data.

Initialization scripts run only when the data directory is empty.
Editing .env does not change passwords already stored in PostgreSQL.
Credential rotation requires updating the database role and local
configuration together.

A Docker volume is persistent storage, not a backup.

## Troubleshooting

Docker API named-pipe error:
Open Docker Desktop and wait for the engine to run.

Missing .env:
Check your working directory and run first-time setup if needed.

Inspect startup logs:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml logs --tail 100 postgres
```

A healthy container confirms server readiness, not every permission.

Verified during initial development:
- Auth authenticated to gigzlk_auth over TCP.
- Auth was denied CONNECT to gigzlk_payment.

Other service combinations have not yet been individually tested.

## Security scope

This is a local development configuration, not a production deployment.
The published database port binds to 127.0.0.1.
Passwords in container environment variables are accessible to Docker
administrators. Keep Docker access and local configuration restricted.

Do not paste .env contents or resolved Compose configuration into
issues, chat messages or logs.

## Redis

Redis holds temporary data such as caches, typing indicators and
rate-limit counters. PostgreSQL remains the durable source of truth.

Fresh setups:
setup-local.ps1 now generates REDIS_PASSWORD as well as database passwords.

Existing setups:
preserve your .env and database passwords. Add REDIS_HOST_PORT=6379
and a locally generated REDIS_PASSWORD before starting Redis.
Do not delete or regenerate working database credentials.

Start Redis from the repository root:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d --wait redis
```

Connection settings:
- Windows applications: 127.0.0.1:6379
- Containers on the Compose network: redis:6379
- Password: REDIS_PASSWORD from your local .env

The current local setup uses one shared Redis password.
Key prefixes organize data; they do not enforce service isolation.
Service-specific ACLs are not configured yet.

Use service-specific keys, for example:
gigzlk:job:details:123
gigzlk:chat:typing:456

Define TTLs and cache invalidation rules in each owning service.
Do not put secrets or personal details in key names.

Persistence is disabled. Redis data is lost when its process restarts.
The dataset memory limit is 128 MB; total process memory can be higher.
The noeviction policy rejects memory-growing writes at the limit
rather than automatically evicting keys.

Services must handle Redis outages and write failures explicitly.
Security controls must not silently allow requests when Redis fails.
Financial balances and durable idempotency remain in PostgreSQL.

Validation completed:
- Authenticated PING returned PONG.
- Unauthenticated PING returned NOAUTH.
- A test value was readable before expiry.
- EXISTS returned 0 after its five-second TTL expired.

The Compose health check authenticates before checking PING.
Passwords in environment variables and startup arguments are visible
to Docker administrators. This is a local development configuration.

## Kafka

The local setup uses Apache Kafka 4.3.1 in combined broker/controller
KRaft mode. No separate ZooKeeper service is required.

Start Kafka:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d --wait kafka
```

Connection addresses:
- Windows clients: 127.0.0.1:9092
- Containers on the Compose network: kafka:29092
- Controller: kafka:9093, internal only

The host listener explicitly advertises IPv4 to avoid localhost
resolving to an unpublished IPv6 address.

This setup uses plaintext without authentication or ACLs.
Only the host listener is published, bound to 127.0.0.1.
Containers on the Compose network can access the internal listener.
Use only local test data. Production security is not configured.

There is one broker and replication factor 1: no broker redundancy.
The named volume gigzlk-local_kafka_data retains logs and metadata.
Keep the configured cluster ID unchanged when reusing that volume.

Default event retention is 24 hours. Cleanup is periodic and
segment-based; this is not an exact per-message expiry timer.
Automatic topic creation is disabled.

Create the infrastructure test topic:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:29092 --create --if-not-exists --topic gigzlk.test.events.v1 --partitions 1 --replication-factor 1
```

This topic is for smoke tests, not an agreed business event contract.

### Windows smoke test

Requires Python 3.13 for the tested setup:

```powershell
py -3.13 -m venv infrastructure/kafka/.venv
.\infrastructure\kafka\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r infrastructure/kafka/requirements.txt
.\infrastructure\kafka\.venv\Scripts\python.exe infrastructure/kafka/smoke_test.py
```

Run environment creation and installation only for initial setup.
The virtual environment is ignored by Git.

The test publishes a unique message, checks delivery confirmation
and consumes the matching message using a new consumer group.
It adds a test record on each run and does not commit consumer offsets.

Expected result:
PASS: Windows produced and consumed the unique test message.

Acks=all means all current in-sync replicas acknowledge the write.
With this single-broker setup, that is only one replica.

Validation completed:
- Broker health check passed.
- Container producer/consumer round trip passed.
- A retained message remained readable after container recreation.
- Windows producer/consumer round trip passed using IPv4.

If Kafka is unhealthy, inspect:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml logs --tail 100 kafka
```

Use normal Compose stop/down commands to retain named volumes.
Do not use down -v unless intentionally deleting persistent local data.

Business topic schemas, producers, consumers, retries and dead-letter
handling remain separate integration work with the domain owners.

## PostgreSQL recovery rehearsal

Use the [PostgreSQL recovery rehearsal](postgres-recovery.md) for the
disposable Compose restore and rollback checks and the staging handover.
