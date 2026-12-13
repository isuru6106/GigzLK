# GigZLK Dispute service

Owner: Member 4.
Status: isolated scaffold and database foundation, locally tested.
Tracking issue: https://github.com/isuru6106/GigzLK/issues/98

## Technology

- Java 21.
- Spring Boot 4.1.3.
- Spring Security.
- JDBC and the PostgreSQL driver.
- Flyway migrations.
- Maven 3.10.2 through Maven Wrapper.

Spring Boot configures the HTTP service.
Spring Security denies every request except the two GET health probes.
JDBC provides database connections and transactions.
Flyway applies versioned SQL migrations and validates migration history.

## Implemented scope

- Application startup and minimal health probes.
- Denial of all other HTTP requests.
- Stateless security without generated login credentials.
- Non-root container runtime.
- Database-free scaffold profile.
- Explicit persistence profile.
- Temporary isolated PostgreSQL test environment.
- Separate migration and runtime database roles.
- V1 schema-permission migration.
- HTTP security and database permission tests.
- Scaffold and persistence CI workflow definitions.

## Pending functionality

- Case tables, responses, decisions and case history.
- Application transaction and concurrency handling.
- Idempotency and transactional outbox implementation.
- Authentication and assignment-membership integration.
- Financial dispatch and Payment integration.
- Notification delivery.
- Evidence uploads.
- Browser, BFF and WebSocket integration.
- Shared deployment and production database provisioning.

This foundation does not implement the Dispute MVP.

## Profiles

### scaffold

The default profile is scaffold.

It excludes JDBC DataSource and Flyway auto-configuration.
No database credentials are needed.

Readiness indicates scaffold startup only.

### persistence

Activate explicitly with the persistence profile.

Required environment variables:

- DISPUTE_DB_URL
- DISPUTE_DB_USERNAME
- DISPUTE_DB_PASSWORD
- DISPUTE_MIGRATION_USERNAME
- DISPUTE_MIGRATION_PASSWORD

The runtime DataSource uses the application credentials.
Flyway uses separate migration credentials.

Persistence readiness includes database connectivity.
It does not establish readiness of external integrations.

Do not activate scaffold and persistence together.

## Database ownership

Dispute owns its schema and migrations.
No cross-service database access is implemented.

The isolated test bootstrap creates:

- dispute_migrator: owns the dispute schema.
- dispute_runtime: has schema USAGE without schema CREATE permission.

Application-table permissions will be granted explicitly in later migrations.
The runtime role has no access to Flyway history.

The test administrator is used only to provision the isolated test database.
It must not be used as the application's runtime account.

## Migrations

Migration location:

src/main/resources/db/migration

V1__initialize_dispute_schema.sql verifies schema ownership and establishes
schema permissions. It does not create application tables.

Flyway maintains dispute.flyway_schema_history.

Applied migrations must not be edited.
Introduce subsequent schema changes through new versioned migrations.

Automatic baseline and Flyway clean are disabled.
The schema must exist before persistence startup.

## HTTP security tests

From this directory, with JDK 21 selected:

```powershell
.\mvnw.cmd -B -ntp clean test
```

The ordinary test suite contains 20 HTTP security tests.

DisputePersistenceIT is invoked separately and is not included in the
ordinary test command.

On Linux, use ./mvnw instead of .\mvnw.cmd.
The checksum-pinned Wrapper distribution requires unzip.

## Isolated test database

The Compose file is:

compose.persistence-test.yaml

Set DISPUTE_TEST_DB_PASSWORD in the terminal environment before starting:

```powershell
docker compose -f .\compose.persistence-test.yaml up -d --wait
docker compose -f .\compose.persistence-test.yaml port postgres 5432
```

The host port is assigned dynamically and bound to loopback.

Database: gigzlk_dispute_test.
Bootstrap administrator: dispute_test_admin.

The database uses temporary storage. Its contents are disposable and may
be lost when the container stops. Never store real case data in it.

The bootstrap file is:

scripts/test/bootstrap-database.sql

Execute it once against a fresh isolated database using the test administrator.
It requires DISPUTE_MIGRATION_PASSWORD and DISPUTE_DB_PASSWORD in the psql
process environment.

The bootstrap refuses an unexpected database or existing Dispute roles.
Do not regenerate passwords after provisioning without explicitly updating
the corresponding database roles.

## Persistence integration tests

Keep generated credentials available in the terminal environment.

Set DISPUTE_DB_URL using the current mapped PostgreSQL port:

jdbc:postgresql://127.0.0.1:<mapped-port>/gigzlk_dispute_test

Set DISPUTE_DB_USERNAME to dispute_runtime and
DISPUTE_MIGRATION_USERNAME to dispute_migrator.

After bootstrapping the database:

```powershell
.\mvnw.cmd -B -ntp "-Dtest=DisputePersistenceIT" test
```

The six tests verify:

- Restricted runtime identity.
- Denial of runtime table creation.
- Denial of migration-history reads.
- Denial of migration-history updates.
- Denial of switching to the migration role.
- Successful V1 migration history.

The tests start the real application on a random HTTP port.
Flyway runs through application startup.

Run only against the isolated test database.
Use synthetic data only.

Additional SQL permission checks are available in:

scripts/test/verify-runtime-permissions.sql

Execute that file as dispute_runtime using a TCP connection.
It checks privileges and denied operations, then rolls back.

## Running locally

Default scaffold:

```powershell
.\mvnw.cmd spring-boot:run
```

Persistence, with all required credentials configured:

```powershell
.\mvnw.cmd spring-boot:run `
    "-Dspring-boot.run.profiles=persistence" `
    "-Dspring-boot.run.arguments=--server.port=0"
```

The persistence example requests an available HTTP port.
Read the assigned port from the startup log.

Press Ctrl+C to stop the service.

## Health endpoints

Default bind address: 127.0.0.1.
Default HTTP port: 8080.

Allowed GET endpoints:

- /actuator/health/liveness
- /actuator/health/readiness

Healthy responses contain:

```json
{"status":"UP"}
```

All other requests return HTTP 403.
This is temporary scaffold behavior, not the final authentication contract.

## Container

Build from the repository root:

```powershell
docker build -t gigzlk-dispute:scaffold ./services/dispute
```

The build runs the ordinary HTTP security tests.
It does not run the separate persistence integration tests.

The runtime container uses UID/GID 10001.
It binds internally to 0.0.0.0:8080.

The default container uses the database-free scaffold profile.
Persistence requires explicit profile activation and database configuration.

Local scaffold smoke checks passed with a read-only root filesystem,
temporary /tmp storage, dropped capabilities and no-new-privileges.

## Security boundaries

No authentication mechanism or business endpoints are enabled.

CSRF protection is disabled for this deny-all scaffold.
Review CSRF protection before enabling cookie-authenticated mutations.

Forwarded headers are not trusted.
Health details and internal error information are not exposed.

Database-role checks do not establish application-level authorization.
Current assignment membership and administrator authority require reviewed
interfaces and server-side enforcement.

Financial dispatch, Notification delivery and evidence uploads remain disabled.

## Verification evidence

Local verification recorded on 1 December 2026:

- 20 HTTP security tests passed.
- Scaffold container build and smoke checks passed.
- V1 applied successfully to the isolated PostgreSQL database.
- A subsequent persistence startup validated V1 without reapplying it.
- Four SQL permission checks passed.
- Six Java persistence integration tests passed.

Hosted persistence CI remains pending.
Merged code, local tests, hosted CI and live integration are separate evidence.

## CI workflows

- .github/workflows/dispute-service.yml
- .github/workflows/dispute-persistence.yml

The persistence workflow creates a fresh temporary database, provisions roles,
runs the integration tests and SQL permission checks, and removes the database.

## Proposed contracts

- [Foundation](../../docs/architecture/dispute-foundation-v1.md)
- [API and lifecycle](../../docs/api/disputes-v1.md)
- [Data model](../../docs/architecture/dispute-data-model-v1.md)
- [Payment coordination](../../docs/api/dispute-payment-coordination-v1.md)
- [Events](../../docs/events/dispute-events-v1.md)

Proposed contracts and review records do not establish implemented integration.

## Case persistence foundation: V2

V2 adds case, history and minimal outbox tables for the isolated opening
and start-review persistence foundation.

Deferred foreign keys require the current case version to have history
and require each history record to have its matching outbox event.
A unique constraint prevents multiple events for the same case version.

Runtime grants permit case insertion and updates to status, version and
updated_at. History and event records permit SELECT and INSERT only.

Six additional database integration tests passed locally:

- Complete case/history/event transaction commits.
- Explicit rollback leaves no records.
- A case without history cannot commit.
- History without its event cannot commit.
- Mismatched history/event identities cannot commit.
- A second event for the same case version is rejected.

Run both integration classes:

    .\mvnw.cmd -B -ntp "-Dtest=DisputePersistenceIT,DisputeCasePersistenceIT" test

The combined integration suite contains 12 tests.
The separate HTTP security suite contains 20 tests.

These are database-level checks. Application-level lifecycle enforcement,
version checks, idempotency and authorization remain pending.

The schema currently supports OPEN and UNDER_REVIEW only.
Active-case uniqueness remains pending domain agreement.

Outbox envelope construction, publication workers, Notification delivery
and financial dispatch are not implemented.
Hosted verification of V2 remains pending.

## Internal case mutations

DisputeCaseRepository implements two internal persistence operations:

- Open a case at version 1 with matching history and an opened event.
- Start review from OPEN using the expected version, producing the next
  case version, history record and review-started event.

Case, history and event writes share one database transaction.

Starting review checks case ID, expected version and OPEN status in one
SQL update. Missing cases, stale versions and unsupported lifecycle
conditions produce an internal mutation conflict.

External references are preserved without trimming or case normalization.
Reason-code vocabulary and external identifier limits remain subject to
contract review.

The repository is available only under the persistence profile.
It does not authenticate callers or establish assignment membership,
administrator authority or opening eligibility.

Durable request idempotency is not implemented. An identical retry is not
guaranteed to return the original result. No HTTP mutation routes call
this repository.

Eight repository integration tests passed locally:

- Opening preserves references and commits matching records.
- Starting review commits the next version and matching event.
- Stale versions leave state unchanged.
- Repeated review is rejected by the lifecycle condition.
- Missing cases produce no records.
- Simulated event-write failure rolls back opening and history.
- Simulated event-write failure rolls back review and history.
- Two concurrent review attempts commit exactly one review mutation.

Failure-injection tests use a labelled JDBC test double for the event
insert while retaining the real PostgreSQL transaction.

Latest local regression evidence, 1 December 2026:

- 20 HTTP security tests passed.
- 20 database integration tests passed.
- No failures, errors or skipped tests.

Combined database test command:

    .\mvnw.cmd -B -ntp "-Dtest=DisputePersistenceIT,DisputeCasePersistenceIT,DisputeCaseRepositoryIT" test

Hosted CI verification of the repository milestone remains pending.

Business HTTP routes, authorization integration, durable idempotency,
event publication, financial dispatch, Notification delivery and evidence
uploads remain pending.

## Durable internal mutation idempotency: V3

V3 adds committed request bindings and mutation results.

DisputeIdempotentMutations wraps opening and start-review operations in
one transaction containing the case mutation, history, event and saved
idempotency result.

The scoped identity consists of caller scope, operation and UUID key.
UUID keys are an internal choice, not a finalized HTTP contract.

Behavior:

- Identical requests under the same scoped key return the original result.
- Changed target, actor or payload under that key produces a conflict.
- Different callers and operations have independent key scopes.
- Concurrent identical requests coordinate through a transaction-scoped
  PostgreSQL advisory lock.
- Failed mutations or saved-result writes leave no successful result.
- Review retries use their original expected version.

Version 1 fingerprints use SHA-256 over length-prefixed UTF-8 fields.
Text is preserved without trimming or Unicode normalization.
Malformed Unicode is rejected.

Correlation IDs are tracing metadata and do not change request identity.
Replays preserve the original event identity and stored event metadata.

Fingerprints are neither encryption nor authorization.
Do not log request fingerprints, raw case content or saved results.

The component requires its own transaction boundary and rejects an
existing ambient transaction. The underlying repository joins the
component's transaction.

Lock waiting is bounded to five seconds. A timeout does not establish
that another request failed. Recovery must preserve the same scoped key.

Runtime permissions allow SELECT and INSERT on idempotency records.
No automatic expiry, deletion or retention policy is implemented.

Authentication, trusted caller-scope derivation, authorization and
reauthorization before replay remain pending. No business HTTP routes
expose these operations.

Local verification on 1 December 2026:

- V2-to-V3 migration completed successfully.
- 12 fingerprint tests passed.
- 10 idempotency integration tests passed.
- Combined ordinary suite: 32 tests passed.
- Combined database integration suite: 30 tests passed.
- No failures, errors or skipped tests.

Integration coverage includes durable replay across component instances,
changed-request conflicts, caller/operation scoping, concurrent identical
requests, rollback after simulated saved-result failure and absence of
saved success for rejected mutations.

The saved-result failure test uses a labelled JDBC test double while
retaining the real PostgreSQL transaction.

Current commands:

    .\mvnw.cmd -B -ntp test

    .\mvnw.cmd -B -ntp "-Dtest=DisputePersistenceIT,DisputeCasePersistenceIT,DisputeCaseRepositoryIT,DisputeIdempotencyIT" test

This section supersedes earlier statements that internal durable
idempotency is unimplemented. Hosted verification of this milestone
remains pending.

Financial dispatch, Notification delivery, evidence uploads and live
integration remain disabled.

## Internal authorization application boundary

DisputeCaseApplicationService wraps internal case-opening and start-review
operations. It derives actor identity and caller scope from the authorization
adapter.

Every attempt requires current operation/target authorization before
idempotent persistence and current disclosure permission for the actual
returned case after persistence completes.

For a new mutation, authorizeNewMutation runs inside the persistence
transaction after the scoped advisory lock and saved-result lookup,
before business writes.

An identical saved result skips new-mutation prerequisites while retaining
current access and disclosure checks. A new key still requires current
mutation permission. Changed saved request bindings conflict.

The default adapter and default new-mutation method report unavailable.
Accepting adapters exist only inside tests.
Business HTTP routes remain denied.

The repository and idempotency service remain internal persistence
primitives. Legacy overloads without callbacks do not enforce authorization.

A post-commit disclosure failure does not undo a committed mutation.
Recovery must preserve the original operation key.

A PostgreSQL test verifies denial after permission changes during an
observed idempotency advisory-lock wait.

Authorization changes after the callback, including later row-lock waits,
are not atomically fenced. Live freshness, revocation, bounded adapter
calls and commit-time race handling remain unresolved.

Latest local regression: 57 ordinary tests and 45 PostgreSQL integration
tests passed, with zero failures, errors or skipped tests.
Runtime JAR packaging succeeded.

The existing persistence CI selection includes DisputeAuthorizationIT.
Hosted checks passed for the earlier boundary in PR #110, shown against
source commit 641ccf0. Hosted verification of this refinement is pending.

Review draft: ../../docs/api/dispute-authorization-v1.md

Member 2 confirmed alignment of the earlier documentation only.
Implementation acceptance and review of this refinement remain pending.

No live identity/session, assignment-context or Admin MFA adapter exists.
Financial dispatch, Notification delivery, evidence uploads and live
integration remain disabled.

## Internal case summary reads

The persistence profile includes DisputeCaseReadService and an explicit
summary projection containing case ID, assignment reference, status,
version and creation/update instants.

The service requires authorization before lookup and before returning
the exact present or absent outcome. The default authorization adapter
reports unavailable, so no live access is enabled.

The projection excludes descriptions, account identifiers, reason codes,
history, internal notes and evidence. Its financialCapability() method
returns UNAVAILABLE; this is not a statement of Payment's financial state
or an approved serialized HTTP field.

The query performs no mutation and creates no history, outbox or
idempotency record. No database migration is required.

Local regression on 2 December 2026 passed 78 ordinary tests and
52 PostgreSQL integration tests, with no failures, errors or skipped
tests. Packaging succeeded. Hosted verification for this feature remains
pending.

The read contract and remaining disclosure, freshness and integration
requirements are documented in
[the case summary draft](../../docs/api/dispute-case-summary-v1.md).

Business HTTP routes and live integrations remain disabled.
Issue #98 remains open.

## Candidate principal scope encoding

DisputePrincipalScope encodes stable service and account identities into
a versioned ds1: namespace using length-prefixed UTF-8 fields and SHA-256.

The helper excludes token, assertion and session IDs. It does not
authenticate identities or grant access. Live identity naming, trust
domains and adapter adoption remain pending review.

The helper does not change existing AuthorizedCaller values or saved
idempotency records. Adopting a new scope requires an explicit recovery
and compatibility policy for outstanding operation keys.

Local regression passed 88 ordinary tests and 55 PostgreSQL integration
tests, with no failures, errors or skipped tests. Packaging succeeded.
Hosted verification for this change remains pending.

See the candidate encoding section in
[the authorization draft](../../docs/api/dispute-authorization-v1.md).

Business routes and live integrations remain disabled.

## Start-review row-lock authorization

New idempotent start-review mutations acquire the case-row lock before
invoking new-mutation authorization. Permission is therefore checked
after any wait for that lock, while the transaction retains the lock.

Matching saved results replay before the case-row locking step.
Current attempt and result-disclosure checks remain required.

Three PostgreSQL concurrency tests cover denial after an observed wait,
successful mutation after the wait, and replay while the case row is
locked elsewhere.

Full local regression passed 88 ordinary tests and 58 PostgreSQL
integration tests, with no failures, errors or skipped tests.
Packaging succeeded. Hosted verification for this change remains pending.

External authorization changes after the callback remain unresolved.
Business routes and live integrations remain disabled.

## Internal outbox publication tracking

Flyway V4 adds separate publication bookkeeping for durable claims,
retry timing, lease expiry and acknowledgement.

DisputeOutboxPublicationRepository claims one eligible event at a time.
Earlier unpublished case versions block later versions. Completion and
retry require the current unexpired lease token.

Original event facts and case versions remain unchanged.
Database lease fencing does not prevent late external sends or provide
exactly-once broker delivery.

Local verification on 3 December 2026 passed 88 ordinary tests and
66 PostgreSQL integration tests, with no failures, errors or skipped
tests. Packaging succeeded. Hosted verification remains pending.

See [the event proposal](../../docs/events/dispute-events-v1.md)
for implementation details and remaining delivery requirements.

Business routes and live integrations remain disabled.

## Internal single-attempt worker

The persistence profile wires an internal `DisputeOutboxWorker`. An explicit
`processNext()` call claims at most one event for 60 seconds and invokes
`DisputeOutboxTransport` on the calling thread, after the claim transaction
ends. The default adapter reports unavailable. The transport gets the original
event facts and no claim metadata.

Only a confirmed destination acknowledgement triggers a publication write.
Unacknowledged, unavailable and uncertain outcomes schedule a 30-second retry
if the lease still belongs to the worker. A null outcome or transport exception
is uncertain. The result reports delivery and bookkeeping separately. Lease
loss and unconfirmed writes end the attempt without another send. A claim
failure propagates before any send. Interruption preserves the thread's
interrupt flag and leaves any active claim for expiry and recovery.

A future adapter must bound its own delivery time. An expired lease or
interrupted caller cannot cancel a send already accepted by the destination.
Recovery may deliver the same event ID again, and broker arrival order can
differ from database claim order. The 30-second delay is an internal testable
default. Production retry classification, backoff, quarantine and alerting
require review. Scheduling and broker delivery remain disabled.

Local worker verification on 3 December 2026 passed 96 ordinary and 69
PostgreSQL integration tests, with zero failures, errors or skips. The JAR
packaged successfully and the isolated runtime role permission checks passed.
Hosted CI remains pending.

## Internal outbox metrics

Each worker call that returns an outcome increments the Micrometer
counter `dispute.outbox.polls`. Two fixed labels, `delivery` and
`bookkeeping`, use the lower-case outcome names. For example,
`delivery=acknowledged` with `bookkeeping=write_unconfirmed` means the
destination accepted the event and publication bookkeeping is uncertain.
An empty claim counts as `not_attempted` with `no_eligible_event`.
Calls that throw before producing a result are outside this counter.

This counter excludes case and event IDs, payloads and exception messages.
A metrics write failure leaves the worker result available and emits a
generic warning. The registry is internal. It adds no new HTTP endpoint,
exporter, or delivery scheduler.

### Read-only backlog snapshot

The internal outbox repository can count unpublished events that are
untracked, due and pending, delayed and pending, actively leased, or held by
an expired lease. It also reports the oldest unpublished event timestamp when
one exists. One database statement uses a shared timestamp for all counts.
Published events are excluded.

The read leaves tracking rows, event facts and leases untouched. Due pending
events can still be blocked by an earlier case version, locks or exhausted
attempts. The snapshot contains aggregate counts and a timestamp. It adds
no endpoint, background polling or automatic metrics query. Periodic use
requires a performance review because the snapshot scans outbox state.

The PostgreSQL scale test seeds 6,000 and 60,000 synthetic events with
equal groups for the five unpublished states and published events. It
checks the exact counts and prints minimum, median and maximum durations
for seven calls after a warm-up. The measurements include JDBC and
transaction overhead and exclude fixture setup and assertion time.

Use the existing isolated persistence-test database and run from the
Dispute service directory:

```powershell
.\mvnw.cmd -B -ntp "-Dtest=DisputeOutboxPublicationIT#measuresBacklogAtSyntheticScale" test
```

Local PostgreSQL 17 run on 3 December 2026:

| Total events | Unpublished | Minimum | Median | Maximum |
| ---: | ---: | ---: | ---: | ---: |
| 6,000 | 5,000 | 11.5 ms | 16.5 ms | 35.9 ms |
| 60,000 | 50,000 | 82.6 ms | 100.8 ms | 126.8 ms |

The test has no fixed speed threshold. It measures a fresh synthetic
workload without concurrent workers. Review representative data and
concurrency before setting a production collection interval.

A separate concurrency test holds a publication row lock while updating
its lease in an open transaction. Using another connection, the snapshot
completes while the lock is still held and sees the committed lease.
A later snapshot sees the expired lease after the writer commits.
This verifies one row-lock scenario and does not benchmark throughput
or latency under a concurrent workload.

## Private response storage (V5)

### Remaining internal lifecycle (V7)

The application boundary supports respond, resolve, withdraw and close.
Responses on OPEN or UNDER_REVIEW retain state. Answering the current open
request requires its ID and recorded recipient, marks it ANSWERED and returns
the case to UNDER_REVIEW. Resolution requires UNDER_REVIEW and creates one
immutable decision. Withdrawal requires OPEN and the opener. Closure accepts
RESOLVED or WITHDRAWN. Other transitions conflict.

All mutations use an expected version and caller/operation-scoped durable
idempotency. Case changes, response/decision records, history, outbox and
saved results share one transaction. Mutation authorization follows the case
lock, while attempt and result authorization apply to both new work and
replay. Withdrawal and closure rationales are retained in history.

Internal list reads are assignment-scoped, ordered by created_at and ID,
with keyset cursors. History is ordered by case version with an exclusive
afterVersion. Both require an explicit limit from 1 through 100 and current
authorization of the query and exact page, including empty outcomes.
These pages are independent database snapshots. History returns only
version, action and timestamp. Live cursor serialization and disclosure
contracts remain pending.

V7 extends the existing schema without editing V1–V6. Decision records are
append-only through runtime grants. Response text accepts up to 4000 code
points, decision rationale up to 4000, withdrawal/closure rationale up to
2000 and opaque internal outcome codes up to 100. Outcome vocabularies,
deadlines, active-case uniqueness and reopening remain subject to review.
Financial capability remains UNAVAILABLE. Business HTTP, live authority,
Notification delivery and evidence integrations remain disabled.

### Internal response requests (V6)

The internal application service now supports requestResponse from
UNDER_REVIEW to AWAITING_RESPONSE with a matching expected version.
The case update, recipient request, history, event and idempotent result
commit atomically. The request ID equals the newly created event ID, so an
identical retry recovers the same request identity.

V6 permits runtime SELECT/INSERT on request records and enforces one open
request per case. Existing response text remains private. New-mutation and
recipient authorization run after the case-row lock. Attempt and result
disclosure authorization also apply to saved-result replay. The default
recipient adapter reports unavailable.

This internal milestone follows the proposed transition without adding a
deadline or timeout policy. Live administrator/participant authority and
HTTP integration remain subject to reviewed external contracts.

Flyway V5 adds two private tables for response requests and participant
responses. A response may stand alone or reference a request on the same
case. The schema rejects cross-case links, blank or oversized response
text, and inconsistent request answer timestamps. Existing case, event
and publication data remain intact.

Only the migration role owns the tables. The runtime role has no read
or write grants. This milestone leaves response submission and disclosure,
request deadlines, authorized state transitions, and live routes disabled.

Verification on isolated PostgreSQL 17 applied V1 through V5 and passed
all 74 persistence tests, including five new response-storage checks.
The runtime permission checks passed.

## Runtime image vulnerability report

See the [packaged runtime recovery runbook](../../docs/deployment/dispute-runtime-recovery.md)
for the disposable startup, database outage, liveness and restart checks.

After tests and the container smoke check pass, Dispute CI scans the
locally built runtime image with Trivy. The job log lists high and critical
findings for operating-system packages and application libraries, including
findings without a fix. Findings are reported for triage. A scanner error
fails the workflow.

The scan does not publish the image, deploy it, or change the persistence
workflow. The report covers the built runtime image and its installed
packages, so source scanning remains separate.

## Phase 2 partial host composition

See [Member 4 Slice 3 boundaries](../../docs/deployment/member4-phase2-runtime-wiring-v1.md).
The reviewed non-production profile supplies no identity/action grant. Normal
runtime remains default-denying; missing receiving/source contracts remain blocked.
