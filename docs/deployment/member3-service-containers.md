# Payment, Notification and Operations containers

These images package existing service entrypoints. They do not deploy the
services, register credentials or enable unavailable business authority.
Build from the repository root with Docker running:

```powershell
docker build -t gigzlk-payment:member3-check services/payment
docker build -t gigzlk-notification:member3-check services/notification
docker build -t gigzlk-operations:member3-check services/operations
node infrastructure/member3/service-containers-smoke.cjs
```

The smoke runner needs Node 24 and Docker. It uses a uniquely named network,
temporary PostgreSQL container/databases and a generated test password. It never
loads the shared Docker .env or changes existing database credentials. It builds
the Prisma migration targets, applies each twice, verifies expected tables,
starts all services as non-root, checks their access boundaries, restarts them
and checks Docker health. All three must still respond together at the end.
Normal cleanup removes only generated containers/anonymous volumes/network.
Forced termination can leave test resources behind; inspect the generated names
before manual cleanup. The runner does not publish or delete built images.

## Image behavior

| Service | Runtime / command | Internal port | Docker probe | Migration behavior |
| --- | --- | --- | --- | --- |
| Payment | Node 24; node dist/src/main.js; USER node | 3010 | GET /health/ready | Explicit migrate image; never run implicitly by HTTP startup. |
| Notification | Node 24; node dist/src/main.js; USER node | 3011 | GET /health/live | Explicit migrate image; internal API and worker default to false. |
| Operations | Java 21 JRE; executable JAR; UID/GID 10001 | 3020 | GET /actuator/health/readiness | Existing Flyway startup migrations and Hibernate validation. |

All builds use separate build/runtime stages. Node builds generate the Prisma
client inside Linux from the committed schema. Runtime installation uses
npm ci --omit=dev; npm may retain optional peer tooling required by the lockfile.
No Nest CLI is needed to start the runtime. Migration targets deliberately retain
build tooling and are not the default runtime image. Java uses the repository
Maven wrapper; image packaging skips tests, which remain a separate CI gate.
The small JRE readiness probe requires no curl installation.

Docker contexts allowlist build inputs and exclude root/local environment files,
host generated Prisma output, node_modules, build output and common private-key
formats. Do not store credentials in source or add them through build arguments.

Payment readiness currently checks database connectivity (SELECT 1), not complete
schema readiness; the smoke test checks table migration separately. Notification
has liveness only by default: a healthy container does not prove database
availability, email delivery or worker processing. Operations' readiness includes
the database; startup also applies its Flyway migrations.

## Explicit migration targets

```powershell
docker build --target migrate -t gigzlk-payment-migrate:member3-check services/payment
docker build --target migrate -t gigzlk-notification-migrate:member3-check services/notification
```

Use an approved database, network and untracked environment file. For example,
after replacing YOUR_NETWORK and the database URL with reviewed configuration:

```powershell
docker run --rm --network YOUR_NETWORK --env-file services/payment/.env.container gigzlk-payment-migrate:member3-check
docker run --rm --network YOUR_NETWORK --env-file services/notification/.env.container gigzlk-notification-migrate:member3-check
```

These commands apply real migrations to the supplied database; they are examples,
not executed by the documentation. Prefer an appropriately authorized migration
role. Operations currently needs its existing Flyway permissions during startup;
separating its migration/runtime roles remains shared-platform acceptance work.

## Runtime configuration and local port mapping

Use each service's .env.example as a guide and keep real configuration in an
untracked .env.container or the approved secret store. Environment-file loading
is not automatic. Container DATABASE_URL values must use a reachable hostname;
127.0.0.1 inside an app container means that container itself. Same-network
database addresses and permissions must be coordinated with Member 4.

| Service | Required configuration | Defaults set by image |
| --- | --- | --- |
| Payment | DATABASE_URL | NODE_ENV=production, HOST=0.0.0.0, PORT=3010 |
| Notification | DATABASE_URL for explicit migrations; enabled database-backed features need their separate reviewed configuration | HOST=0.0.0.0, PORT=3011, internal API/worker false |
| Operations | OPERATIONS_DB_URL, OPERATIONS_DB_USERNAME, OPERATIONS_DB_PASSWORD | OPERATIONS_BIND_ADDRESS=0.0.0.0, OPERATIONS_PORT=3020 |

Standalone Payment/Notification still default to HOST=127.0.0.1 and accept only
127.0.0.1 or 0.0.0.0. Do not override the image bind with loopback when publishing
container ports. Existing Operations standalone loopback behavior is preserved.
Use loopback-only host publication for local checks. Example commands use host
ports 3030/3031 to avoid colliding with other services using port 3010:

```powershell
docker run --rm --network YOUR_NETWORK --env-file services/payment/.env.container -p 127.0.0.1:3030:3010 gigzlk-payment:member3-check
docker run --rm --network YOUR_NETWORK --env-file services/notification/.env.container -p 127.0.0.1:3031:3011 gigzlk-notification:member3-check
docker run --rm --network YOUR_NETWORK --env-file services/operations/.env.container -p 127.0.0.1:3020:3020 gigzlk-operations:member3-check
```

Run in separate terminals or use the agreed orchestrator. These examples do not
start Notification delivery or Payment's outbox worker. They do not add services
to shared Compose, expose Gateway routes or authorize business actions.

## Acceptance boundary

The dedicated Member 3 service-containers workflow rebuilds all images and runs
the disposable smoke. Existing service CI remains responsible for unit, HTTP
and repository regressions. Local image/fixture success is not a production
resource/action policy, provider integration or deployment approval. Shared
Compose/database ownership, least-privilege roles, image security review,
operational limits and Member 1 frontend integration remain open DEL-03/04 gates.

Local verification on December 6, 2026 rebuilt all final images and passed the
three-service smoke, including cleanup. A first harness run exposed Docker
reallocating ephemeral host ports during restart; the runner now rediscovers
those bindings and the final run passed. Existing unit/HTTP/repository suites
were not rerun for this packaging milestone. Hosted container/service CI is
pending; no shared deployment or live business acceptance is claimed.
