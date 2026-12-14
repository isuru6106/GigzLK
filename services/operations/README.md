# GigZLK Operations

Owner: Member 3.

## Docker packaging

Build with docker build -t gigzlk-operations:member3-check services/operations
from the repository root. The Java 21 runtime uses UID/GID 10001, includes a
JRE-based readiness probe and preserves the existing Flyway startup migration
behavior. The image binds to 0.0.0.0; standalone default remains loopback.
See the [container guide](../../docs/deployment/member3-service-containers.md)
for required database configuration and the isolated three-service smoke.
No business route or live authorization adapter is enabled by the image.

## Auth and Contract outbound clients

The authority package provides explicitly constructed Java clients for
POST /internal/v1/auth/session/check and exact-UUID
GET /internal/v1/contracts/assignments/{assignmentId}. These clients are
not Spring beans and are not connected to the scheduling, attendance or
completion authorization ports. All business HTTP routes remain denied.

OperationsAuthorityClients.fromEnvironment(System.getenv()) reads the
configuration names in .env.example and the specified existing PKCS8 RSA
private-key file. It does not create/register keys or load .env files.
Use try-with-resources to close the resulting clients. The issuer,
subject and kid must match each receiver's approved public-key registration.
Auth and Contract service audiences must differ and cannot be the user
token audience marketplace. The same Operations identity/key can be
registered independently at both receivers; another service must not
reuse Operations' identity or permission grant. Container networking
requires HTTPS for non-loopback endpoints with this implementation.

Each call signs a fresh 30-second RS256 service assertion with a new jti.
The user token is sent only in Auth's JSON request body, never to Contract.
No access token or assertion is retained in the returned context or used
as durable command identity. No result is cached or application-level
retry performed. A caller retry generates another service assertion.

Calls have a three-second timeout covering response headers and body,
an 8192-byte response limit, no redirects, strict UTF-8/JSON parsing and
duplicate-field rejection. Responses require JSON, no compression and
Cache-Control: no-store. Success objects reject missing or unexpected
fields. Assignment IDs must match the requested UUID; participant IDs,
state and both distinct revisions are validated. The current supported
state is CONTRACT_ACCEPTED; unsupported future states fail unavailable.

AuthSessionClient returns the account and session independently resolved
by Auth, the session expiry and local checkedAt time. Session expiry is
not a cache deadline or proof of future authorization: the access token
may expire earlier and authority may change immediately after lookup.
AssignmentContextClient returns accepted-contract context and checkedAt;
it does not establish funding, operational readiness or action permission.
No assignment enumeration is offered. Resource scope remains a Contract
policy decision, not something this client grants.

AuthorityClientException distinguishes SESSION_INVALID, SERVICE_AUTH_INVALID,
SERVICE_ACCESS_DENIED, ASSIGNMENT_NOT_FOUND, AUTH_UNAVAILABLE and
CONTRACT_UNAVAILABLE. Unexpected status/code combinations, malformed
responses, timeouts and transport failures become dependency unavailable.
Service-proof failures must not become an Operations user-session 401.
Missing assignment context is not permission and must not trigger creation
of an alternate operation. Errors omit raw response bodies and credentials.

Local HTTP-server tests verify real RSA signatures, separate audiences,
fresh assertions, parsing and failure boundaries. Configuration tests use
temporary synthetic keys. They do not prove receiver-side persistence,
replay rejection or live cross-service acceptance. Public-key registration,
joint Auth/Contract persistence verification, inbound/delegation validation,
action permissions, resource scope and mutation-race coordination remain
required before integrating these clients with business authorization.

Focused verification:

```powershell
.\mvnw.cmd --batch-mode --no-transfer-progress '-Dtest=AuthorityClientsTests,AuthorityConfigurationTests' test
```

Full verify also requires the existing Operations test database and
OPERATIONS_TEST_DB_PASSWORD. No new dependency or migration is introduced.
Local Maven verify passed 243 tests on December 6, including 53 HTTP-client
and 19 configuration cases, with no failures, errors or skips. Existing
HTTP tests confirm business routes remain denied. Hosted CI and joint
Auth/Contract persistence verification are not established by this run.

### Separate cross-service persistence rehearsal

From the repository root, run:

```powershell
node infrastructure/member3/operations-authority-rehearsal.cjs
```

This opt-in runner verifies Java clients against the real Auth application
and Contract HTTP module, with disposable PostgreSQL, temporary test keys,
an explicitly whitelisted synthetic assignment and real session/replay
persistence. It tests receiver recreation, concurrent replay, audience and
permission denial, missing assignments and session revocation. It does not
wire Operations authorization ports or enable business routes.

See [the rehearsal guide](../../docs/deployment/operations-authority-rehearsal.md)
for setup, cleanup and the distinction between fixture verification and live
registration/resource-policy acceptance. Normal Maven verify does not run
AuthorityRehearsalIT; the dedicated runner and workflow invoke it explicitly.

### Request-bound schedule listing authorization

RequestBoundScheduleReadAuthorization implements the existing read port for
one list request. It must be explicitly constructed with an
InboundScheduleReadVerifier, the Auth/Contract clients, a ScheduleReadPolicy
and a clock. It is not a Spring bean. The registered
UnavailableScheduleReadAuthorization and business HTTP denial stay unchanged.

The inbound verifier must independently authenticate the incoming calling
service, verify its permission for this operation/resource, and bind the
delegated proof to the exact query. Never construct its context from unverified
headers or body fields. Its Context constructor validates shape only; its
diagnostic string is redacted. Outbound Operations assertions authenticate
Operations to Auth/Contract, not an incoming BFF. A live verifier and its
proof/transport contract remain pending. Use one request-local verifier and
adapter instance for each request; there is no ThreadLocal/global request state.

The live verifier must distinguish one-time inbound proof admission/replay
consumption from repeated revalidation within that request. Disclosure must
not consume the same single-use assertion again, and admitted authority must
never be reused by another request. That live protocol remains pending.

Before repository lookup, the adapter checks Auth session state and the
requested Contract assignment, restricts this Marketplace boundary to a bound
worker/publisher, and requires explicit query permission. Membership alone
grants nothing. The policy's query and disclosure methods both deny by default;
there is no built-in participant grant or Admin exception. Queries for this
adapter require a canonical lowercase assignment UUID; older opaque internal
queries and other default-denying adapters are not rewritten.

Before returning results, it repeats inbound, Auth and Contract checks,
requires the same service/account/session and assignment/contract/participant
binding, and compares assignment revision and accepted contract revision
separately. Each returned schedule must belong to the requested assignment.
Explicit disclosure permission is required even for an empty result. A changed
binding, revoked proof, dependency failure or denied policy returns no list.
Dependency failures retain their client kinds rather than becoming a false
user-session rejection.

Those exceptions are internal outcomes, not an approved public HTTP mapping.
Before mounting a route, agree concealment for missing versus denied resources
and authorize any existence disclosure. Do not expose dependency errors or
internal context records directly to browsers.

One adapter allows one query and one disclosure attempt; reuse, concurrent
query attempts, different query windows and substituted principals are denied.
Successful and failed disclosure consume the attempt. The adapter retains no
bearer credential between phases and does not close the host-owned clients.
A renewed token for the same session can pass revalidation; different sessions
within one attempt are rejected. Separate requests can use refreshed sessions
without changing the stable service/account principal scope.

This boundary assumes one pinned Marketplace Auth authority. The inbound
verifier must provide a stable, fully namespaced service identity. Multi-issuer
principal namespace rules and existing stored identity compatibility are still
review decisions. No durable identity records are rewritten by this adapter.

Revalidation is point-in-time. Session expiry is checked locally, but it is not
the user token's expiry or a permission lease. No freshness interval is silently
selected and no atomic permission guarantee through lookup/disclosure is
claimed. Live freshness, resource scope, lifecycle and disclosure-race policy
remain pending. No scheduling/attendance/completion mutation is enabled or
changed by this read-only composition.

The unit tests use explicit accepting fixture policies. The opt-in authority
rehearsal also composes this adapter with real Auth/Contract HTTP and persistence,
but its inbound verifier, policy and schedule repository remain fixtures. This
does not establish authenticated browser/BFF delivery or live schedule access.

Local verification on December 6 passed 283 Operations tests, including 39
adapter cases and a runtime default-wiring check, with no failures/errors/skips.
The separate real-receiver rehearsal passed all six check groups in one
integration scenario. These local results do not establish hosted CI or
reviewed live policy.

## Current status

Operations uses Java 21, Spring Boot 4.1.3 and Maven Wrapper.

Implemented and merged:

- Application startup and executable JAR packaging foundation.
- Minimal public GET liveness and readiness probes.
- Denial of all business HTTP requests.
- Stateless security with form login and HTTP Basic disabled.
- PostgreSQL schedule persistence with Flyway V1 and V2 migrations.
- Schedule interval validation and optimistic locking.
- Validated creation commands and deterministic request fingerprints.
- Atomic schedule and creation-request persistence.
- Identical retries return the original schedule ID.
- Conflicting reuse of a request key is rejected.
- PostgreSQL advisory locks serialize creation attempts sharing a key.
- Internal application entry point with default-denial authorization.
- Authorization checks before persistence and after advisory-lock waits.

Historical creation-foundation verification: 38 tests passed, with no failures,
errors or skipped tests. Hosted CI results are not established by this
local test result.

Live authentication, delegated session validation, authoritative
assignment permissions, verified principal encoding, creation/replay
policy and lifecycle rules remain pending.

Authorization may change after revalidation and before commit;
the current checks do not eliminate that race.

Overlap handling, rescheduling workflows, attendance, work completion,
reminders and emergency replacement remain incomplete.

Payment and Notification remain NestJS/TypeScript.
Dispute implementation belongs to Member 4.

References:

- ../../docs/architecture/operations-persistence-v1.md
- ../../docs/api/scheduling-authorization-v1.md

## Isolated cancellation foundation

The internal cancellation service uses Flyway V3 to save cancellation
results atomically with schedule updates and recover them by request key.
The application checks a verified principal and separate attempt, new
cancellation and result disclosure permissions. The runtime adapter
denies all cancellation attempts. Live authorization and lifecycle policy
remain pending review.

## Isolated rescheduling foundation

Flyway V4 stores internal rescheduling requests and their saved versions.
A new attempt may change the time interval and time zone of a scheduled
row at its current version. The runtime authorization adapter denies
rescheduling. Live policy and overlap enforcement remain pending.

## Isolated reminder foundation

The internal reminder service can materialize and read durable reminder
candidates. Set operations.reminders.lead-time to an ISO-8601
whole-second duration from PT1S through P7D. The default is PT30M.
The current schedule version and status determine eligibility.
Automatic materialization is disabled by default. Set
`operations.reminders.materialization.enabled=true` to enable the job.
The fixed delay is configured with
`operations.reminders.materialization.delay` (default `PT30S`).
`operations.reminders.materialization.look-ahead` controls how far ahead
of the reminder due time to prepare candidates (default `PT15M`, range
`PT0S` through `P7D`). Each run creates at most 100 candidates.
Flyway V7 adds internal reminder claims with expiring PostgreSQL leases.
A current token is required for completion or release. Completed
candidates are excluded from due reads.

Recipient preferences, retention, and Notification delivery
remain pending.

## Isolated attendance foundation

Flyway V8 stores internal worker check-in and check-out timestamps.
Each authorized repeat returns the timestamp already recorded. The
runtime adapter denies attendance by default. Live authorization,
attendance evidence, and timing rules remain pending.

The internal worker history read uses a bounded, assignment-scoped
window over recorded check-in times. It includes open and cancelled
records and checks authority before lookup and disclosure. Runtime
access defaults to denial.

The isolated attendance timing evaluator classifies arrivals and elapsed
grace from explicit inputs. Production grace policy and enforcement
remain pending.

Flyway V9 adds proof-consumption receipts for the isolated evidence-backed
attendance path. The proof verifier and recovery policy default to denial.
Live QR/GPS verification and evidence cutover remain pending.

Flyway V10 adds durable local events for new attendance transitions.
The event and transition commit together, including the proof receipt
when evidence is used. Flyway V11 adds publication leases and status.
An internal worker processes one event per call through a supplied
transport. Live broker publishing and consumers remain pending.

## Build and test

Run from services/operations with JDK 21 selected.

Windows:

```powershell
.\mvnw.cmd clean verify
```

Linux:

```bash
bash ./mvnw clean verify
```

## Run locally

After building:

```powershell
java -jar target/operations-0.0.1-SNAPSHOT.jar
```

Defaults:

- Address: 127.0.0.1
- Port: 3020
- Override with OPERATIONS_BIND_ADDRESS and OPERATIONS_PORT.

Health probes:

- GET /actuator/health/liveness
- GET /actuator/health/readiness

Readiness currently reports application readiness only. No database or
external dependency checks have been implemented.

All other requests are denied. Supplying a bearer credential does not
enable access. Real authentication requires a reviewed integration.

## Next milestones

- Review stable verified principal encoding and retry isolation.
- Agree separate creation and saved-result replay policies.
- Review service authentication, delegation and session interfaces.
- Review authoritative assignment permissions, lifecycle and revisions.
- Agree freshness and authorization-change race handling.
- Implement reviewed live adapters and cross-service tests.
- Agree overlap, rescheduling and cancellation policies.
- Build authorized scheduling APIs and frontend integration.
- Add reminders, attendance, work completion and emergency replacement.
- Add authorized Payment and Notification integration.

## Mounted schedule read transport

`GET /internal/v1/operations/assignments/{assignmentId}/schedules` now reaches
the request-bound controller, whose runtime inbound authority defaults to denial.
See [exact shape, errors and remaining gates](../../docs/api/member3-ops-socket-transports-v1.md).
Other business routes remain denied. This supersedes earlier health-only runtime
descriptions for this one read route; it does not activate live grants or mutations.

## Deferred mutation transports

Attendance check-in/out and private emergency-report controllers are mounted behind
admission-bound, default-denying authority and evidence gates. See the [deferred
route/persistence contract](../../docs/api/member3-deferred-transports-v1.md).
These exact stateless service routes supersede the earlier read-only runtime note;
they do not grant browser-cookie authority or activate replacement automation.

## Worker-wide conflicts and Emergency Replacement

See [the overlap/replacement implementation contract](OVERLAP-AND-REPLACEMENT.md)
for worker-wide PostgreSQL constraints, legacy-data quarantine, urgent offer
coordination, first-winner acceptance and durable Contract handoff recovery.
New HTTP handlers remain behind the unchanged denyAll security boundary; all
production worker, incident, eligibility and transport adapters remain unavailable.
No live offer, assignment, Notification or Payment action is activated.

## Phase 2 reviewed non-production runtime boundary

See [the partial Member 3 composition and contract matrix](../../docs/deployment/member3-phase2-runtime-wiring-v1.md).
The default profile is disabled. Selecting a reviewed non-production profile
does not install missing action/resource authority or start a consumer/worker.
Production and unreviewed integration paths remain denied.

## Slice 4 consumer compatibility (partial, not activated)

See [candidate wire clients, exact model gaps and remaining grants](../../docs/deployment/member3-slice4-consumer-wiring-v1.md).
Merged #323 is a candidate transport, not cross-member ratification. Existing
runtime authority, dispatch and production gates remain denying. No replacement
handoff permission, financial authority or private Review disclosure is inferred.

## Remaining backend foundations (isolated)

Flyway V17 persists immutable per-recipient reminder operation preparation. Explicit-policy attendance observations distinguish event and received times. Advisory replacement distance/filter/incentive calculations do not grant authority, start delivery or confirm an assignment.

See [scope, proposed transports, policy gaps and evidence](../../docs/api/member3-remaining-backend-foundations-v1.md).
