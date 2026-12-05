# GigZLK Operations

Owner: Member 3.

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

Latest local pre-merge verification: 38 tests passed, with no failures,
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