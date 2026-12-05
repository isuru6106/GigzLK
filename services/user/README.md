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
module is available for host wiring and has no standalone listener.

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
integration, runtime authentication adapters, Docker and CI remain pending.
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
