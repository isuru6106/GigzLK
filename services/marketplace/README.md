# Marketplace Job publication and Application submission

Application detail: `GET /internal/v1/marketplace/applications/:applicationId`
uses existing current-session `READ_APPLICATIONS` authority and returns a record
only to its applicant or the publisher of that exact job. Missing/nonparticipant
records share 404 `APPLICATION_NOT_FOUND` / `Application is unavailable.`. UUID
validation and no query/account selectors prevent ownership overrides. Output
matches existing application lists: id, jobId, applicantId, message, submittedAt,
state, revision and jobRevision. Existing states/history remain visible to those
participants after job closure; this does not create assignments or prove funding.
Reads are no-store with no authorization cache; database failures return generic
503 `MARKETPLACE_UNAVAILABLE`. Production business routes remain disabled.

Offer inbox: `GET /internal/v1/marketplace/offers?limit=20&after=<uuid>` returns
`{ items, nextCursor }` for offers where the verified account is the worker or
publisher. It uses the same current-session `READ_APPLICATIONS` authority as
exact offer lookup. Limit is 1–100, with 20 as the default; UUID ordering/cursors
match existing list APIs. No account, role or state selector is accepted.

Existing PENDING/ACCEPTED/DECLINED history is retained. `expired` is read-only
metadata computed against PostgreSQL time for pending offers; listing neither
accepts an offer nor changes its state, assignment, capacity or Payment status.
Amounts remain decimal strings and responses use no-store. Production runtime
business routes remain disabled; integration tests use synthetic authority.

Publisher job history: `GET /internal/v1/marketplace/publisher/jobs?limit=20&after=<uuid>`
returns `{ items, nextCursor }` for the verified account's published OPEN/CLOSED
jobs, ordered by UUID. Limit is 1–100; omitted defaults to 20. Drafts use their
existing separate endpoint. No publisher/account selector is accepted.

This private read invokes the current-session authority with `READ_OWN_JOBS`
before storage, independently of publishing/application-review permissions.
An inactive profile does not erase ownership history; current session validation
is still required. Missing/invalid sessions, denied grants and unavailable
authority fail closed. Responses use `Cache-Control: no-store`. Production
runtime business routes remain disabled; HTTP tests use explicit synthetic
authority and real PostgreSQL. The owner read does not establish BFF integration.

This first Member 2 slice implements two NestJS application providers backed
by PostgreSQL. Supply a pool for a marketplace-owned database via
`MarketplaceModule.withPool(pool)`. Apply the SQL migration to that database
before wiring the providers. The host owns the pool lifecycle.

- Job publication records the verified Marketplace account as publisher,
  validates title, description, and a positive proposed LKR budget in minor
  units, and persists the publication time. Pass a stable UUID request ID for
  retries. Reusing it for a different normalized payload returns conflict.
- Application submission derives the applicant from the verified Marketplace
  account. It requires an existing published job, rejects self-application,
  and persists one application per account and job. An identical retry returns
  the original application. A changed message returns conflict.

The caller must supply a principal derived from verified Auth claims through a
trusted adapter. The providers can also be mounted through the internal HTTP adapter below. Publisher and worker
profile eligibility, withdrawal, selection, Contract
creation, funding, and BFF integration are subsequent work. Job and Application
share a database in this slice to enforce the job relationship transactionally.
The service layout, limits, currency, and downstream payloads require team
review before public integration.

## Internal HTTP adapter

A Nest host can import `MarketplaceHttpModule.withOptions({ pool, issuer, keys,
writeAuthority })` to mount:

- `POST /internal/v1/marketplace/jobs` with `requestId`, `title`,
  `description`, and `budgetMinor` in the JSON body.
- `POST /internal/v1/marketplace/jobs/:jobId/applications` with `message`.

Both routes accept a single bearer token in the Auth Marketplace RS256
profile, derive account identity from the verified subject, and return 201
with the persisted record on success, including exact retries. Body-supplied
identities and unexpected fields are rejected. Responses carry
`Cache-Control: no-store`.

Use `new AuthJwksResolver(configuredUrl)` as the host's key resolver. It fetches
the configured Auth discovery URL, validates the bounded public RSA key set,
and coalesces refreshes. Known keys normally refresh after 60 seconds, may
survive a failed refresh for less than 300 seconds, and are never used past
that limit. An authoritative unknown-key result yields 401. Unavailable
discovery or refresh suppression without a usable key yields 503.
The write authority must enforce current account and
session eligibility and operation-specific permission. Token claims alone
do not grant write access. The test uses a local signing key and synthetic
write authority. A live write-authority adapter, route review, and BFF wiring are still
required before deployment.

## Open-job detail increment

`GET /internal/v1/marketplace/jobs/{jobId}` returns the same discovery fields as
job listing: id, publisherId, title, description, budgetMinor, publishedAt, state
and revision. It requires the existing Marketplace access-token verification,
accepts a UUID job ID and no query parameters, and returns only OPEN jobs.
Closed jobs, unpublished drafts and missing IDs have the same 404 response,
including for the publisher; this is not a private owner-history endpoint.
Malformed IDs/queries return 400, invalid access proof 401, and failed storage
lookup 503 MARKETPLACE_UNAVAILABLE without database diagnostics. Responses,
including handled failures, use no-store.

This extends the isolated HTTP module, not the gated standalone runtime. Like
job listing, the verifier establishes signed access proof rather than a live
current-session check. Live session/disclosure policy, BFF wiring and frontend
acceptance remain pending. Tests in test/job-search.cjs use real PostgreSQL and
local signing keys; they do not establish browser or live Auth integration.

## Auth state adapter

Supply `AuthSessionWriteAuthority(endpoint, serviceAssertion, permissions)`
as the HTTP module's write authority. The callback must issue a fresh
Marketplace BFF service assertion for each Auth check. The adapter sends the
access token to the configured private session-check endpoint, checks the
returned account/session binding and deadline, then calls the domain
permission provider. It performs no automatic retries.

Auth rejection returns 401 SESSION_INVALID. Network failures, malformed
responses and unavailable Auth return 503 AUTH_UNAVAILABLE. Retrieval has a
three-second deadline and an 8192-byte response limit. Domain permission
checks still need an implementation backed by profile eligibility.
Service-assertion signing, runtime wiring and gateway routing remain pending.
The Auth check establishes state at the instant of lookup. A later
revocation racing a domain commit still requires an agreed policy.

## Verify

Use Node 24. Set `MARKETPLACE_TEST_DATABASE_URL` to an empty disposable
PostgreSQL database named `gigzlk_marketplace_test`. The integration test
creates the two marketplace tables and fixtures in that database.

```powershell
npm.cmd ci
npm.cmd test
```

## Marketplace service assertions

Create a MarketplaceServiceAssertionSigner with explicit issuer, subject,
audience, kid and an RSA private key supplied by the runtime. Pass
signal => signer.issue(signal) to AuthSessionWriteAuthority. Each call signs
a fresh 30-second assertion with a random replay identifier.

Configure AUTH_MARKETPLACE_SERVICE_ISSUER in Auth and register the matching
public key and exact subject/audience in its trusted assertion key file.
This dedicated identity can call only the private session-check operation.
It must differ from both BFF identities.

Build Auth and Marketplace before running the cross-service assertion test.
Set DATABASE_URL to an empty disposable Auth database named gigzlk_auth_ci,
apply Auth migrations, then run from services/marketplace:

node --test test/service-assertion-auth.cjs

The test checks real Auth assertion validation, caller permission and
PostgreSQL replay storage. Full HTTP deployment, key provisioning and
profile permissions still require runtime integration.

## User profile eligibility

Use UserProfileWriteAuthority(userEligibilityUrl, issueUserAssertion) as
the domain permissions provider passed to AuthSessionWriteAuthority.
This composes the current Auth session check with a role-specific User
lookup. PUBLISH_JOB requires an active PUBLISHER profile and
SUBMIT_APPLICATION requires an active WORKER profile. Hidden active
profiles remain eligible. Missing or withdrawn profiles return
403 PROFILE_INELIGIBLE. Unavailable User or an invalid response returns
503 USER_UNAVAILABLE.

The host must supply a fresh assertion authorized by User for eligibility
reads. Provisioning and verifying that service identity in the User host
still require runtime wiring. The integration test uses the Marketplace signer and User assertion adapter
with a generated RSA key and real PostgreSQL replay storage. The lookup is a point-in-time decision;
withdrawal racing a subsequent Marketplace commit remains an open policy.

Build services/user and services/marketplace, then set USER_TEST_DATABASE_URL
to a fresh disposable gigzlk_user_test database and run from
services/marketplace:

node --test test/user-profile-integration.cjs

This separate integration test is outside the default Marketplace CI job.

## Job browsing and lifecycle

Apply 002_job_lifecycle.sql after the initial migration. Existing jobs become
OPEN at revision 1. The migration snapshots their original publication fields
for request-identity checking. Coordinate the writer rollout because earlier
writers cannot populate the new required snapshot fields.

Authenticated Marketplace callers can GET /internal/v1/marketplace/jobs with
limit (1 to 100, default 20) and an optional after UUID from nextCursor.
Results contain id, publisherId, title, description, budgetMinor, publishedAt,
state and revision. Listing returns OPEN jobs ordered by immutable UUID.
The cursor is a live traversal, so concurrent insertions and closures can
change later pages. Keyword and budget filters are described below;
skill/location filters remain pending.

Publishers can PATCH /internal/v1/marketplace/jobs/:jobId with exactly
expectedRevision, title, description and budgetMinor. They can POST
/internal/v1/marketplace/jobs/:jobId/close with expectedRevision. Both routes
use the existing PUBLISH_JOB authority check plus database owner matching.
Updates increment revision atomically. A stale revision, closed job or wrong
owner returns 409. Closed jobs cannot be reopened or edited in this slice.
After an uncertain write outcome, use the returned revision when available
and reconcile state before issuing another mutation.

A publication retry with its original payload returns the same job ID and
its current state, even after editing or closure. Reuse of the publication
request ID with a different original payload still returns conflict.

Applications store the job revision seen at submission. An exact saved
application retry remains recoverable after closure. New applications to a
closed job return conflict. Submission holds a shared job lock through its
transaction, while closure acquires the update lock. Existing applications
survive closure. Published jobs implement OPEN and CLOSED. Private drafts use
a separate table as described below; cancellation and expiry remain pending.

## Application management

Apply 003_application_management.sql after the job lifecycle migration.
Existing applications become SUBMITTED at revision 1. Submission and saved
submission retries return state, revision and the jobRevision captured when
the application was originally created.

| Method | Internal Marketplace path suffix | Body |
| --- | --- | --- |
| GET | /applications/me | limit and after as optional query parameters |
| GET | /jobs/:jobId/applications | limit and after as optional query parameters |
| POST | /applications/:applicationId/withdraw | expectedRevision |
| POST | /applications/:applicationId/review | expectedRevision and action (SHORTLIST or REJECT) |

Paths have the /internal/v1/marketplace prefix. Lists use the job-list cursor
convention with a default of 20 and maximum of 100 rows. Workers see only
their own applications. Publishers see applications only for jobs they own.
A job that is missing or belongs to another publisher yields an empty list.
Application messages and applicant IDs are disclosed only in those scoped
lists. Successful responses carry no-store.

SUBMITTED can become SHORTLISTED, REJECTED or WITHDRAWN. SHORTLISTED can become
REJECTED or WITHDRAWN. Rejection and withdrawal are terminal in this slice.
The applicant alone can withdraw, and the owning job publisher alone can
shortlist or reject. Both actors must present the current revision.
A stale revision, unavailable record or wrong owner returns 409. Concurrent
review and withdrawal against one revision allow one update. After a lost
response, read the scoped list to recover current state before retrying.
Job closure preserves application history and these management operations.
Reapplying cannot restore a terminal application.

The HTTP layer uses READ_APPLICATIONS, WITHDRAW_APPLICATION and
REVIEW_APPLICATIONS authority operations. Auth session validation applies to
all three. UserProfileWriteAuthority skips profile eligibility for reading
existing records and withdrawing, so profile withdrawal cannot prevent those
operations. Publisher reviews require an active PUBLISHER profile. The
database also checks job ownership for each review. Custom host authorities
must handle the added operation names. Deployment wiring is still pending.

Shortlisting is an expression of publisher interest. Offers, negotiation,
acceptance, capacity reservation, Contract creation, notifications and
transition audit events remain pending.

## Binding offers and Contract handoff

Apply 004_offers.sql after the application management migration. New and
existing jobs have a default capacity of one accepted worker. Capacity is a
persisted server-side value with a supported range of 1 to 1000. Capacity
configuration has no client route in this slice. Keep the default until
multi-worker job requirements are agreed.

| Method | Internal Marketplace offer path | Body |
| --- | --- | --- |
| POST | /offers | requestId, applicationId, expectedJobRevision, expectedApplicationRevision, terms, grossMinor, currency, expiresAt |
| GET | /offers/:offerId | Participant read |
| POST | /offers/:offerId/decision | expectedRevision and action ACCEPT or DECLINE |

All paths use /internal/v1/marketplace. A publisher can offer on their own
job's SUBMITTED or SHORTLISTED application. Amounts are positive integer
minor-unit decimal strings up to 2147483647, with explicit LKR currency.
Terms are trimmed and bounded to 4000 UTF-16 code units. expiresAt is an
explicit timestamp. Reusing requestId with the same normalized terms returns
the original offer; changed terms conflict. Terms cannot be edited in place.

Only the offered worker can accept or decline. Acceptance requires the
current offer, job and application revisions, an open job, an eligible
application and an unexpired offer under PostgreSQL time. Job, application
and offer locks serialize capacity checks. Accepted offers consume job
capacity and move the application to ACCEPTED. Later application withdrawal
or publisher rejection cannot reverse an accepted engagement.

Expired PENDING offers are ineligible for decisions and reads expose expired.
The expiry deadline never moves on retries. The final SQL statement checks
the deadline; physical COMMIT-before-deadline remains outside this guarantee.
DECLINED and ACCEPTED are terminal, and identical decisions with their
original expected revision return the existing result. Read access and
decline use current Auth state without requiring an active profile.
Offer creation requires Publisher eligibility and acceptance Worker
eligibility. Saved-result authorization still follows those host policies.

Acceptance atomically stores immutable evidence in marketplace_contract_handoff.
Contract resolves that evidence through a trusted source adapter and allocates
the assignment in its separate database. Offer acceptance alone returns no
assignment ID and does not claim a Contract import succeeded. Replaying
Contract import recovers the same assignment after an outage or lost commit
acknowledgement. Handoff transport, automatic processing and scheduling are
pending. Accepted handoff records are retained.

Worker schedule overlap, cancellations, replacement, amendments, funding,
source events and downstream permission policies remain open integration work.
New Contract service trust ports must be wired before enabling service lookups.
The cross-service regression command and test limits are documented in
services/contract/README.md. Marketplace CI runs it in the separate
`offer-contract-integration` job when Marketplace, Contract, Auth, User or the
workflow changes. That job builds both services and provisions fresh, separate
Marketplace and Contract PostgreSQL service containers. The test applies its
own migrations and does not share databases with other jobs. It remains outside
the default `npm test` command. Its synthetic authorization and in-process source
adapter do not establish live service integration.

## Standalone runtime foundation

This listener serves the combined Job, Application and Offer persistence slice.
It is separate from the planned browser Marketplace/BFF application and does
not redefine the architecture's separate service ownership or ports.

The runtime mounts health endpoints only. Requests under
`/internal/v1/marketplace` receive `503 AUTH_UNAVAILABLE` with no-store before
domain controllers execute. It does not load accepting test authorities,
authenticate users partially, call Auth/User, process Contract handoff or grant
access through an environment flag. The existing importable HTTP module remains
available for a later reviewed host with complete trust/permission wiring.

| Setting | Behavior |
| --- | --- |
| MARKETPLACE_DATABASE_URL | Required PostgreSQL URL for this slice's own database |
| PORT | Required integer 1-65535; no default, to avoid colliding with BFF/service ports |
| HOST | Defaults to 127.0.0.1; also accepts 0.0.0.0 or ::1 |

The example uses local port 3012 for isolated verification only, not as an agreed
deployment port. Supply environment values explicitly; `.env` is not loaded
automatically. Do not commit credentials or use another service's database.

Run `npm ci`, `npm run build` and then the separate `npm run migrate` command
using authorized migration credentials. Run `npm start` with runtime credentials
and an explicitly configured port. Startup never applies migrations or creates
tables and can start while persistence is unavailable.

| Route | Meaning |
| --- | --- |
| GET /health/live | Listener running; no database requirement |
| GET /health/ready | Expected migration history/checksums and required table columns are available; otherwise 503 |
| /internal/v1/marketplace and descendants | Business integration unavailable, regardless of request method or supplied credential |

Health responses use no-store and safe bodies without credentials/database errors.
Ready responses include `businessRoutes: DISABLED`. Readiness confirms persistence
for this build; it does not establish current user authority, profile eligibility,
funding or operational readiness. The process closes its pool on shutdown.

### Migration history

The explicit migration command applies migrations 001 through 005 in one
PostgreSQL transaction. It serializes concurrent runners with an advisory lock
and records names/SHA-256 checksums in `marketplace_schema_migration`. CRLF is
normalized to LF before hashing so Windows/Linux checkouts agree. Identical
reruns verify history, while changed/unknown history fails. Failed migration work
rolls back, including earlier migrations in the same run.

Readiness needs SELECT on the ledger and required Job, Application, Offer,
handoff and draft columns; it does not need schema-write privileges. Runtime role/grant
provisioning, restore verification and full schema-integrity auditing remain
deployment work.

Existing manually migrated tables are not automatically adopted, reset or
certified by this runner. Use a fresh database for this milestone. Existing
populated data requires a separately reviewed baseline/adoption procedure with
verification and backups. Do not treat a missing ledger as permission to reset.

### Container and tests

Build from `services/marketplace` using
`docker build -t gigzlk-marketplace:dev .`. The runtime image runs as non-root,
starts Node directly and omits npm/npx. It contains compiled code and SQL
migrations, excluding local environment files and private keys.

Explicit migration uses the image command `node dist/migrate.js` with approved
migration configuration. Start the listener separately with runtime credentials,
an explicit PORT, appropriate Docker networking and a loopback host port mapping.
The image defaults HOST to 0.0.0.0; a host environment file must not override it
with loopback when mapped access is intended. The host's loopback database
address is not the container's database address. No Compose or Gateway service is
enabled here. Docker's healthcheck probes readiness and stays unhealthy while
migrations or persistence are unavailable.

Set `MARKETPLACE_RUNTIME_TEST_DATABASE_URL` to a disposable PostgreSQL database
named `gigzlk_marketplace_runtime_test`, then run `npm run test:runtime`. Tests
use unique schemas retained for inspection without removing existing data. They
verify configuration/explicit port, no automatic migration, liveness/readiness,
concurrent/repeated migrations, changed history, rollback when migration 004
collides with a manually created table, unavailable database and blocked business
paths. Child-process startup is checked on Windows; Linux container smoke tests
also verify shutdown without forced kill.

Marketplace CI adds a separate runtime job for these tests and the image smoke
check. Existing provider/Auth/User/Contract integration jobs remain separate.
The HTTP adapter is pinned to the patched 11.2.12 release for the Multer advisory,
matching the already verified User and Contract runtime adapter versions.
Live Auth/JWKS, current-session and profile permission wiring, Gateway/BFF
integration and downstream handoff remain pending.

The [runtime-role isolation rehearsal](../../docs/deployment/member2-runtime-role-isolation.md)
verifies readiness with a separate restricted database login and denial of schema,
data/history writes and connections to the other fixture service databases.
It uses disposable roles/databases and does not provision development/deployment roles.

## Job keyword and budget search

The existing authenticated `GET /internal/v1/marketplace/jobs` accepts these
optional query parameters in addition to `limit` and `after`:

| Parameter | Meaning |
| --- | --- |
| q | Nonblank trimmed text, at most 120 UTF-16 code units; literal case-insensitive substring of title OR description |
| minBudgetMinor | Inclusive minimum proposed LKR budget in integer minor units |
| maxBudgetMinor | Inclusive maximum proposed LKR budget in integer minor units |

Budget filters are positive integers 1 through 2147483647. HTTP values must be
plain decimal digits without leading zeroes, signs, fractions or exponent forms.
If both bounds are supplied, minimum must not exceed maximum. Invalid/repeated
parameters and unknown keys return 400. Omit unused filters rather than sending
empty strings. Malformed Unicode and NUL are rejected by the provider.

For example, `?q=poster&minBudgetMinor=10000&maxBudgetMinor=20000&limit=20`
selects OPEN jobs containing that text within the inclusive proposed-budget
range. Text is one literal substring, not a tokenized/ranked or fuzzy query.
Percent, underscore, exclamation mark and backslash are literal search input,
not wildcard controls. SQL parameters bind all values.

The response fields and immutable-UUID cursor format are unchanged. Filtering
precedes pagination and CLOSED jobs stay excluded. Keep filters unchanged when
following `nextCursor`; reset `after` when changing a filter. The cursor does not
encode/fence a filter set or provide a snapshot. Concurrent edits/publications
and closures can change later pages. Results are not sorted by relevance/budget.

The application interface is `jobs.list(principal, limit, after, filters)`;
existing three-argument calls retain their behavior. This preserves the existing
read-token verification boundary and does not add current-session checks or new
write permissions. The standalone runtime still blocks all business routes.
Browser/BFF wiring remains pending.

The default Marketplace test command now includes `test/job-search.cjs` with real
PostgreSQL filtering/pagination and an HTTP host using generated RSA keys. Test
key lookup and write authority are labelled fixtures, not live Auth integration.
The test creates a unique schema in the disposable `gigzlk_marketplace_test`
database and retains it for inspection. No migration or production data is
changed by this feature. Substring queries can scan OPEN jobs; large-volume
indexing/capacity measurements remain separate work.

## Private Publisher job drafts

Migration `005_job_drafts.sql` adds a separate `marketplace_job_draft` table.
It does not change existing published jobs or their OPEN/CLOSED lifecycle.
The tracked migration command applies it after 004; previously manually migrated
databases still require the reviewed baseline/adoption process described above.
The runtime readiness and disposable role-isolation checks include this table.
Coordinate migration 005 with the new runtime build: older builds intentionally
reject migration history containing versions they do not recognize.

Every draft HTTP operation requires the existing `PUBLISH_JOB` authority chain,
including current session checks and Publisher profile eligibility when using
the supplied Auth/User adapters. Every owner query/mutation also binds the
verified account in SQL. An account ID or a request ID is not authority.
These checks remain required for reads and identical retries; profile withdrawal
can therefore prevent recovery until eligibility/permission is restored.

All paths below are under `/internal/v1/marketplace/job-drafts` and use no-store.

| Method/path | Body or query | Result |
| --- | --- | --- |
| POST / | requestId, title, description, budgetMinor | 201 private DRAFT at revision 1; identical creation retry returns its current record |
| GET / | Optional limit and after, matching existing pagination rules | Current publisher's DRAFT/PUBLISHED history only |
| GET /:draftId | None | Owner draft snapshot; missing/other owner returns 404 |
| PATCH /:draftId | expectedRevision, title, description, budgetMinor | Edit only DRAFT at the matching revision; increment revision |
| POST /:draftId/publish | expectedRevision | 200 published job with the same UUID; concurrent/identical retry creates no second job |

Creation requires a stable UUID requestId. Title/description are nonblank trimmed
strings with the existing 120/4000 UTF-16-unit limits; malformed Unicode and NUL
are rejected. Budget is a positive integer LKR minor-unit value up to 2147483647.
Drafts must contain these complete valid fields; partial drafts are not supported.
HTTP bodies reject unexpected fields, including caller-supplied publisher IDs.

Original normalized creation fields and request identity are immutable. Retrying
the same creation request after edits/publication returns the current draft only
if the original fields match; changed request reuse returns 409. Internal snapshot
and publication request identifiers are not included in draft responses.

Publishing locks the owner draft and inserts the OPEN job using the draft's final
fields and UUID, then marks the draft PUBLISHED in the same transaction. A private
server-generated publication request ID avoids reusing the creation request's
namespace in the existing direct-publication endpoint. A conflicting publication
identity rejects without adopting another job. Row locks and revision checks
serialize edits/publication. Wrong-owner, stale or incompatible mutations return
409 without revealing another publisher's draft contents.

After publication the draft is immutable history with a jobId and publishedAt.
Ordinary published-job editing/closure continues through the existing job APIs.
Repeating publish with its original expectedRevision returns the same job's
current record, which may now be edited or CLOSED; it never reopens or republishes
it. A different publication revision conflicts. After a timeout/lost response,
retain the draft ID and original expectedRevision for authorized recovery. An
edit has no saved-result journal: read the owner draft to reconcile an uncertain
edit before deciding another mutation.

Drafts have no row in `marketplace_job` until publication. They stay out of public
browsing/search, and application submission against an unpublished draft UUID
returns 404. The existing direct job-publication API remains supported. There
is no draft deletion, automatic expiry or cleanup route in this milestone;
PUBLISHED draft history is retained. Listing is a live UUID traversal, not a
snapshot, and includes retained publication history.

The default test command includes real PostgreSQL and generated-key HTTP draft
checks, including upgrade from tracked migration 004, concurrency, ownership,
privacy, invalid inputs, atomic rollback and simulated lost commit acknowledgement.
HTTP key lookup and Publisher policy remain synthetic test fixtures. External
session/profile changes are not atomically fenced through the draft transaction;
the shared authorization freshness/race agreements still apply. The standalone
runtime continues blocking business routes; frontend/live integration is pending.
