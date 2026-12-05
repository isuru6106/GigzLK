# Contract acceptance foundation

Contract owns canonical assignment IDs and immutable accepted agreement versions
in its own PostgreSQL database. Import ContractModule.withOptions({ pool,
source, authority }) into a trusted host. The host owns pool lifecycle and
applies migrations/001_accepted_contract.sql before use.

Contracts.recordAcceptedOffer(serviceProof, offerId) first requires
RECORD_ACCEPTANCE permission for that offer, then independently resolves
accepted evidence from AcceptedOfferSource. The caller supplies no parties,
price or acceptance flag. The evidence source must authenticate Marketplace
and validate the exact accepted offer binding. Contract allocates contractId
and assignmentId and records one row per offer ID. Exact imports return the
same identifiers, and changed accepted evidence conflicts. Missing source or
permission authority must prevent import.

Contracts.assignment(serviceProof, assignmentId) requires READ_ASSIGNMENT
permission bound to the requested assignment before lookup. The result includes
assignmentId, contractId, offerId, publisherAccountId, workerAccountId,
state CONTRACT_ACCEPTED, revision 1, acceptedContractRevision 1 and immutable
terms containing job/application IDs and revisions, amount as an integer
minor-unit decimal string, currency LKR, offer terms and acceptance time.

This foundation records acceptance only. Funding, operational readiness,
completion, cancellation, amendments, reassignment, Chat membership and Review
eligibility need their respective authoritative interfaces. The record is
not evidence that work can begin or Payment can release funds.

Database triggers reject updates and deletes of accepted versions. Runtime
roles and administrative protections, event publication and deployment are
pending. The lookup-only HTTP adapter below is available; acceptance import
transport remains pending. Authority is required on exact
retries as well as initial calls. Cross-service revocation and permission
freshness must be agreed before live integration.

## Operations lookup transport

`ContractHttpModule.withOptions({ pool, authority })` exposes only
`GET /internal/v1/contracts/assignments/{assignmentId}`. The host must supply a
Contract PostgreSQL pool, apply migrations 001 and 002 once through its migration
process, and supply an `OperationsAssignmentAuthority`. The module itself does
not enable a Gateway route or live Operations connection. The standalone runtime
below deliberately does not wire an accepting authorization adapter.

Construct `OperationsAssignmentAuthority(pool, trusted, allowResource)` with
`trusted = { issuer, subject, audience, keys: new Map([[kid, publicKey]]) }`.
Keys are public RSA KeyObjects of at least 2048 bits; private keys remain with
Operations. Missing/invalid trust configuration prevents construction.

Confirmed local claims:

| Claim | Value |
| --- | --- |
| iss | urn:gigzlk:local:service:operations |
| sub | urn:gigzlk:local:service:operations |
| aud | urn:gigzlk:local:contract |

Contract independently registers these keys and its own audience. An assertion
issued to Auth, or a delegated user access token, does not authorize Contract.
Send one `Authorization: Bearer <assertion>` header. Operations issues fresh
30-second RS256 assertions with `typ: gigzlk-service-assertion+jwt`, a registered
`kid` and a fresh 32-character lowercase hexadecimal `jti` for every attempt.
Validation retains the existing protocol's 60-second maximum lifetime and
5-second clock allowance. PostgreSQL stores consumed `(issuer, jti)` pairs
atomically; replay state survives process recreation. Storage failure prevents
lookup. No replay cleanup job is introduced; retain rows until a separately
reviewed cleanup policy accounts for clock allowance, delayed work and restore.

The adapter grants only `READ_ASSIGNMENT` for the exact GET path. It cannot
authorize `RECORD_ACCEPTANCE`. `allowResource(assignmentId)` is a required
asynchronous policy returning exactly true to allow that assignment. Configure
it to deny until Members 2/3 agree whether assignment-wide service scope is
appropriate or an additional resource restriction is needed. No implicit global
read grant or caller-supplied permission flag is provided.

HTTP identifiers use canonical lowercase UUID strings. Queries, encoded path
aliases and extra parameters are not alternate authorized operations. A 200
response contains exactly `assignmentId`, `contractId`, `workerAccountId`,
`publisherAccountId`, `state`, `revision`, `acceptedContractRevision`. Both
revisions are currently 1 and remain distinct. No accepted terms or payment
details are returned. Inconsistent required context produces 503.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_ASSIGNMENT_ID | Malformed or noncanonical identifier |
| 401 | SERVICE_AUTH_INVALID | Invalid, expired or replayed service proof |
| 403 | SERVICE_ACCESS_DENIED | Verified service lacks operation/resource permission |
| 404 | ASSIGNMENT_NOT_FOUND | Authorized lookup found no assignment |
| 503 | CONTRACT_UNAVAILABLE | Replay, authorization or lookup state unavailable |

Matched lookup responses, including failures, use `Cache-Control: no-store`.
Dependency service-authentication failures are not invalid user sessions.
Operations must prevent dependent mutations when required context is missing,
inconsistent or unavailable. Retries need a new assertion; a lost response may
already have consumed its original assertion.

`CONTRACT_ACCEPTED` establishes acceptance only. Funding, readiness and
action-specific domain permissions remain independent. This immutable snapshot
does not establish current cancellation/reassignment eligibility. Fresh lookup
and revision comparisons alone do not close a race before an Operations write.
Agree lifecycle states, authorization freshness, mutation coordination and
outstanding schedules/approvals before enabling Operations business routes.

## Verify lookup transport

Set `CONTRACT_TEST_DATABASE_URL` to a fresh disposable PostgreSQL database named
`gigzlk_contract_transport_test`, then run `npm ci` and `npm test` here. The test
applies both migrations and seeds accepted context; it does not import a real
Marketplace offer. Reruns require a new empty database or isolated empty schema.
The Contract CI workflow provisions a fresh database for each run.

Tests use real HTTP, generated RSA keys, PostgreSQL assignment lookup and durable
replay storage, including concurrent duplicate requests and a recreated
authority/pool. Scope decisions are explicit test policies. Targeted outage and
inconsistent-state cases use doubles. This does not constitute joint live
Operations or Auth-persistence verification.

## Verify across separate databases

Build services/marketplace and services/contract. Set
MARKETPLACE_TEST_DATABASE_URL to a fresh disposable gigzlk_marketplace_test
database and CONTRACT_TEST_DATABASE_URL to a fresh disposable
gigzlk_contract_test database. From services/marketplace run:

node --test test/offer-contract-integration.cjs

The test applies both services' migrations to their respective databases.
It uses a real Marketplace HTTP server with generated token keys and a
synthetic write authority, plus synthetic Contract service authorization
and an in-process source adapter. It verifies job capacity races, offer
ownership, original terms, expiry, withdrawal and closure checks, immutable
accepted evidence, concurrent Contract imports and commit-acknowledgement
recovery. Production service authentication and transport remain pending.

Marketplace CI runs this existing test as `offer-contract-integration`, with
locked installs and builds for both services. Changes under `services/contract`
also trigger that workflow. The job starts fresh Marketplace and Contract
PostgreSQL service containers on separate ports; no manual migration step is
needed because this test applies its own migrations. Local reruns likewise
require fresh databases or isolated empty schemas in the named test databases.
This CI job is separate from Contract's lookup-transport tests and Marketplace's
default `npm test`. It does not enable handoff workers, network transport or
production authority adapters.

## Standalone runtime

The standalone listener provides persistence health checks and keeps assignment
authorization unavailable. It does not use the optional accepting adapters in
the isolated tests. There is no environment switch to grant all assignments.
Service/public-key registration and the reviewed resource policy must be wired
in a later change before live Operations access.

| Setting | Behavior |
| --- | --- |
| CONTRACT_DATABASE_URL | Required PostgreSQL URL for Contract's own database |
| HOST | Defaults to 127.0.0.1; supports 0.0.0.0 or ::1 explicitly |
| PORT | Integer 1-65535; defaults to 3010 |

Supply these through the process environment; `.env` is not loaded automatically.
`.env.example` documents placeholder configuration only. Do not commit credentials.

After `npm ci` and `npm run build`, run `npm run migrate` explicitly using
authorized migration credentials, then run `npm start` with runtime credentials.
Startup does not execute migrations or create tables. It can start while
persistence is unavailable; readiness remains down until checks pass.

| Route | Meaning |
| --- | --- |
| GET /health/live | Listener is running; no database requirement |
| GET /health/ready | Migration history/checksums and required table columns are available; otherwise 503 |
| GET /internal/v1/contracts/assignments/{assignmentId} | Valid IDs return 503 CONTRACT_UNAVAILABLE because runtime authorization is not enabled |

Health responses use no-store and exclude database errors/credentials. Ready
responses explicitly include `businessRoutes: DISABLED`. Readiness checks
persistence for this build; it is not proof of business authorization, Payment
funding or work readiness. Gateway exposure and live integration remain pending.
The process handles shutdown signals and closes its database pool.

### Migration history and existing databases

The explicit migration command applies the ordered SQL files in one PostgreSQL
transaction, serializes concurrent runners with a transaction advisory lock and
records names/SHA-256 checksums in `contract_schema_migration`. CRLF is normalized
to LF before hashing for consistent Windows/Linux checkouts. Identical reruns
verify history without repeating migrations; changed or unknown history fails.
The command rolls back failed migration work and reports a safe generic error.

The runtime checks the recorded history, not just SELECT 1. It needs SELECT on
the migration ledger and required tables, without schema-write privileges. Role
provisioning/grants and backup/restore verification still need deployment review.

Previously manually migrated databases have no ledger. This command deliberately
does not adopt them automatically, reset them or claim their schema matches.
Use a fresh local database for this milestone. A reviewed baseline/adoption path
with verification and backups is required before using existing populated data.
Do not point the command at another service's database.

### Container

Build from `services/contract` with `docker build -t gigzlk-contract:dev .`.
The image runs as the non-root node user and starts Node directly, without npm
or npx in the runtime image. Source, tests, local environment files and private
keys are excluded from the runtime image. SQL migrations accompany the build.

For explicit migration, run the image with `node dist/migrate.js` and provide
`CONTRACT_DATABASE_URL` through your approved environment setup. Start a separate
container with its default command, an appropriate Docker network, and a
loopback host port mapping such as `127.0.0.1:3010:3010`. The image defaults HOST
to 0.0.0.0 so mapped ports work; if using a host environment file, override its
HOST accordingly. A host's 127.0.0.1 database address is not the container's
database address. No Compose or Gateway service is added by this slice.

The Docker healthcheck probes readiness. A fresh/unmigrated database keeps the
container unhealthy until the separate migration command succeeds.

### Runtime verification

Set `CONTRACT_RUNTIME_TEST_DATABASE_URL` to a disposable PostgreSQL database named
`gigzlk_contract_runtime_test`, then run `npm run test:runtime`. The tests create
unique schemas and retain them for inspection, leaving existing schemas intact.
They verify missing/invalid configuration, no automatic migration, liveness versus
readiness, concurrent/idempotent migration, changed-history refusal, rollback on
pre-existing tables, unavailable database, disabled assignment access, and the
real child-process entry point. Windows terminates test children directly;
Unix shutdown-hook behavior is additionally checked by the container smoke test.

The separate Contract CI runtime job runs these tests and `ci-smoke.sh`, checking
the built image's non-root user, absent npm/npx, explicit repeatable migrations,
readiness, disabled lookup and termination without a forced kill. These checks
do not establish production credential, network or business-integration readiness.

The [runtime-role isolation rehearsal](../../docs/deployment/member2-runtime-role-isolation.md)
verifies readiness with a separate restricted database login and denial of schema,
data/history writes and connections to the other fixture service databases.
It uses disposable roles/databases and does not provision development/deployment roles.
