# User profiles

This service owns Publisher and Worker profiles in a dedicated PostgreSQL
database. Auth remains authoritative for account and session state. A verified
Auth account UUID owns at most one profile of each kind, and can maintain both.

## Run the isolated verification

Use Node 24. Set USER_TEST_DATABASE_URL to a fresh disposable PostgreSQL
database named gigzlk_user_test, then run npm ci and npm test. The integration
tests apply both SQL migrations and create synthetic fixtures.
Use an empty disposable database for each run.

## Host wiring

Import UserHttpModule.withOptions({ pool, authority }) into a Nest application.
The host owns the PostgreSQL pool and its shutdown, applies the numbered SQL migrations in order
to the User database before starting, and provides UserHttpAuthority.

The authentication adapter must verify credentials and current Auth state
before returning a Marketplace principal. The eligibility-read adapter must
independently verify a service caller and its permission for this operation.
Both adapters are mandatory. Tests use explicitly synthetic adapters. The
module is available for host wiring. The standalone runtime described below
deliberately leaves both authentication paths unavailable.

| Method | Internal path | Behavior |
| --- | --- | --- |
| GET | /internal/v1/users/me/profiles/:kind | Owner profile including visibility and state |
| PUT | /internal/v1/users/me/profiles/:kind | Create or replace the caller's profile |
| GET | /internal/v1/users/profiles/:accountId/:kind | Discoverable active profile, after authentication |
| POST | /internal/v1/users/eligibility | Service-authorized check with accountId and kind |

Kinds are PUBLISHER and WORKER. PUT accepts exactly expectedRevision,
displayName, biography, state and discoverable. expectedRevision 0 creates
a profile. Later updates require the current revision. Competing updates
return 409 without overwriting the winning update. After a lost response,
read the owner profile to recover the current revision before retrying.

Display names are nonblank and at most 100 UTF-16 code units, and biographies
are at most 2000. Input is trimmed and malformed Unicode is rejected. PostgreSQL
also enforces column limits. States are ACTIVE and WITHDRAWN. Withdrawal
requires discoverable false and immediately removes the profile from display
and eligibility queries. Owners can reactivate using the current revision.

Discoverable reads return only displayName, biography, kind and revision.
Missing and hidden profiles both return 404. An active profile is eligible
for its matching role even when hidden from discovery. Eligibility means
self-managed profile readiness, and grants no administrator approval or
verification badge. Auth session eligibility and resource permissions must
also pass before a business operation.

Responses use no-store. Storage failures return 503 USER_UNAVAILABLE.
Unexpected authentication failures return 503 AUTH_UNAVAILABLE. Eligibility
is a point-in-time lookup. Marketplace enforcement and handling of withdrawal
racing a subsequent business commit require integration work.

## Remaining full profile scope

Canonical skill and location identifiers, availability, experience evidence,
moderation, deletion and tombstones, events, ML source contracts, frontend
integration and live runtime authentication adapters remain pending. Runtime
packaging and CI are described below; they do not complete those domain features.
This slice uses NestJS/TypeScript and PostgreSQL following the current
Marketplace implementation. The separate User database preserves domain
ownership and is accessed by other services through the eligibility API.

## Marketplace service authentication

UserServiceAuthority(pool, trustedMarketplaceService, authenticateUser)
implements the HTTP authority. Pass it to UserHttpModule.withOptions.
The trusted configuration contains the exact issuer, subject, audience and
a map of kid to RSA public KeyObject. Keys must be at least 2048 bits.
Provision public keys explicitly through the runtime. Never copy Auth
database credentials into User.

The adapter accepts the service-assertion RS256 profile only for the exact
POST /internal/v1/users/eligibility target. It verifies signature, strict
UTF-8 JSON, canonical encoding, claim identity and timing. Assertions may
last at most 60 seconds with five seconds of clock allowance. The existing
Marketplace signer produces 30-second assertions. Configure its audience
for User and supply fresh assertions for every eligibility call.

Migration 002_service_assertion_replay.sql adds User-owned replay storage.
A unique issuer and jti pair allows one concurrent request to proceed.
Unavailable replay storage returns 503 AUTH_UNAVAILABLE. Invalid, expired
or reused proof returns 401 SERVICE_AUTH_INVALID. The adapter rechecks time
after the replay insert and retains the replay record if that final check
fails. Replay cleanup and scheduling are pending. Retain identifiers through
at least assertion expiry plus 30 seconds if a cleanup path is later added.

The authenticateUser callback remains responsible for user credentials and
current Auth state on owner and discoverable profile routes. A service
assertion does not grant owner profile access. Tests verify real signatures
over HTTP and PostgreSQL replay writes, with a profile lookup spy to confirm
unauthorized requests cannot reach profile lookup.

Runtime trust provisioning, Marketplace host wiring, gateway policy and
rotation procedures remain pending. Restart with an updated trusted public
key map to change the configured keys. This implementation requires reliable
clock synchronization for its assertion timing checks.

## Standalone runtime

The listener provides health checks and keeps all profile and eligibility access
unavailable. It does not use accepting test authorities or treat headers as
identity. There is no environment switch granting access. Live delegated-session
validation and Marketplace service trust must be reviewed and wired separately.

| Setting | Behavior |
| --- | --- |
| USER_DATABASE_URL | Required PostgreSQL URL for User's own database |
| HOST | Defaults to 127.0.0.1; also accepts 0.0.0.0 or ::1 |
| PORT | Integer 1-65535; defaults to the architecture's User port 3002 |

Supply values through the process environment; `.env` is not loaded automatically.
The example contains placeholders only. Do not commit credentials or use Auth's
database credentials for User. After `npm ci` and `npm run build`, run
`npm run migrate` explicitly with authorized migration credentials, then
`npm start` with runtime credentials. Startup never executes migrations.

| Route | Meaning |
| --- | --- |
| GET /health/live | Listener running; database access is not required |
| GET /health/ready | Expected migration history/checksums and required columns are available; otherwise 503 |
| Profile reads/writes and POST /internal/v1/users/eligibility | 503 AUTH_UNAVAILABLE until runtime authentication is enabled |

Ready responses include `businessRoutes: DISABLED`. Readiness checks persistence,
not current user authority, service grants, eligibility or full integration.
Health checks return no-store and do not expose database errors or credentials.
Shutdown signals close the PostgreSQL pool. No Compose or Gateway service is added.

### Explicit migration history

The migration command applies 001 and 002 in one transaction, serializes concurrent
runners with a PostgreSQL transaction advisory lock and records names/SHA-256
checksums in `user_schema_migration`. CRLF is normalized to LF before hashing.
Identical reruns verify history; changed or unknown history fails. Failed work
rolls back. The CLI returns a generic failure without database credentials/errors.

The runtime needs SELECT on the ledger, profile and replay tables to check
readiness, without schema-write privileges. Deployment role/grant provisioning
and backup/restore verification remain pending.

Existing manually migrated tables have no ledger and are not automatically
adopted, reset or certified as matching. Use a fresh database for this milestone.
Populated databases require a separately reviewed baseline/adoption procedure
with verification and backups. Never run this command against another service's
database.

### Container and verification

Build from `services/user` using `docker build -t gigzlk-user:dev .`. The image
runs as non-root, starts Node directly and omits runtime npm/npx. Runtime contents
include compiled code and migrations; local environment files and private keys
are excluded. Explicitly run the image with `node dist/migrate.js` and the
approved migration environment before starting the listener with runtime
credentials.

The container defaults HOST to 0.0.0.0 so a loopback mapping such as
`127.0.0.1:3002:3002` works. Override HOST if a host environment file sets it to
127.0.0.1. Use an appropriate Docker network/database address; the host's loopback
address is not the container's database address. The Docker healthcheck probes
readiness, so an unmigrated/unavailable database keeps the container unhealthy.

Set `USER_RUNTIME_TEST_DATABASE_URL` to a disposable PostgreSQL database named
`gigzlk_user_runtime_test` and run `npm run test:runtime`. Tests create unique
schemas and retain them for inspection, leaving existing data intact. They check
configuration, no automatic migration, liveness/readiness, concurrent and repeated
migration, history mismatch, safe refusal/rollback on manually created tables,
unavailable persistence, blocked profile/eligibility access and real startup.
Windows terminates child processes directly; Linux container smoke checks verify
shutdown without forced kill as well as non-root execution and migrations.

The separate User runtime CI workflow runs these checks and builds/tests the
image. Marketplace CI continues running existing profile, service-assertion and
eligibility integration regressions. Test authorities remain synthetic and
neither workflow establishes deployed identity/network integration.

The HTTP adapter is pinned to the patched 11.2.12 release to address the Multer
advisory found while packaging this runtime. Other service dependencies are
unchanged by this milestone.

The [runtime-role isolation rehearsal](../../docs/deployment/member2-runtime-role-isolation.md)
verifies readiness with a separate restricted database login and denial of schema,
data/history writes and connections to the other fixture service databases.
It uses disposable roles/databases and does not provision development/deployment roles.
