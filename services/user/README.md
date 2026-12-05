# User profiles

This service owns Publisher and Worker profiles in a dedicated PostgreSQL
database. Auth remains authoritative for account and session state. A verified
Auth account UUID owns at most one profile of each kind, and can maintain both.

## Run the isolated verification

Use Node 24. Set USER_TEST_DATABASE_URL to a fresh disposable PostgreSQL
database named gigzlk_user_test, then run npm ci and npm test. The integration
test applies migrations/001_profiles.sql and creates synthetic profiles.
Use an empty disposable database for each run.

## Host wiring

Import UserHttpModule.withOptions({ pool, authority }) into a Nest application.
The host owns the PostgreSQL pool and its shutdown, applies the SQL migration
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
