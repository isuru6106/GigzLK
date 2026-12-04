# Operations Persistence Foundation v1

Status: DRAFT — isolated implementation proposal.
Owner: Member 3.
Reviewers: Members 1, 2 and 4.

## Scope

Operations owns scheduling, attendance, work-completion records
and emergency-replacement coordination.

This first persistence milestone covers schedule storage only.
It does not enable public business endpoints or live integration.

Payment retains financial calculations, holds and execution.
Dispute implementation belongs to Member 4.

## Initial schedule model

Each schedule record represents one planned work interval
for an externally owned assignment.

Proposed fields:

- id: Operations-owned UUID.
- assignmentId: opaque external assignment reference.
- startsAt: planned start instant.
- endsAt: planned end instant.
- timeZone: IANA time-zone identifier used for display.
- status: SCHEDULED or CANCELLED.
- version: non-negative integer for concurrent-update protection.
- createdAt: creation instant.
- updatedAt: last modification instant.

An assignment may have multiple schedule intervals.
Assignment references must not be assumed to be UUIDs until
Member 2 confirms the identifier contract.

## Storage rules

- Store instants using PostgreSQL timestamp with time zone.
- Require endsAt to be later than startsAt.
- Require non-empty, bounded assignment references.
- Validate IANA time-zone identifiers in application code.
- Preserve cancelled records.
- Use version checks to prevent lost updates.
- Do not create cross-service database foreign keys.

## Integration boundaries

An assignment reference stored locally does not prove that the
assignment exists or that a caller may access it.

Live creation and updates require authoritative assignment context,
participant authorization and lifecycle validation.

Until those contracts are implemented, persistence tests use
explicitly synthetic assignment references.

No schedule operation authorizes payment release or establishes
work completion.

## Decisions pending review

- Member 2: assignment identifiers, lifecycle, participant resolution
  and authorization contracts.
- Member 1: schedule display, time-zone presentation and user actions.
- Member 3 with Member 2: overlapping intervals, rescheduling,
  cancellation and assignment-change handling.
- Member 4: deployment configuration and service trust integration.

Overlapping intervals are not prevented by this initial schema.
Worker-level conflict detection requires authoritative worker binding
and a reviewed concurrency strategy.

## Verification planned

- Flyway migration succeeds on the dedicated test database.
- Valid schedules can be stored and retrieved.
- Invalid intervals are rejected by database constraints.
- Stale concurrent updates are rejected.
- Existing health and access-denial tests continue to pass.
- GitHub Actions runs verification with PostgreSQL.

This proposal does not establish implemented persistence or integration.

## Isolated cancellation persistence proposal

Flyway V3 adds a cancellation request table keyed by verified caller
scope and request UUID, with a restrictive foreign key to the schedule.
PostgreSQL serializes attempts for the same key with a transaction-scoped
advisory lock. A new key locks the actual schedule row and compares its
version with the expected version after authorization. The schedule
change and saved result commit in one transaction.

A matching version on a scheduled row changes its status to CANCELLED
and increments its version. A matching version on an already cancelled
row saves the outcome under the new key with the existing version and
last-update time. A stale version rejects a new key in either state.
An identical retry returns the saved schedule ID and version. Any change
to the schedule ID or expected version under the same key is a conflict.

Cancellation affects the Operations schedule only. Financial
cancellation and payment release require their own authority and
workflows.

## Isolated rescheduling persistence proposal

Flyway V4 stores rescheduling requests by verified caller scope and
request ID. It preserves the requested interval, time zone, expected
version and saved result version. The schedule update and result commit
in one PostgreSQL transaction. Changes to any of those request inputs
under the original key are conflicts.

A new request locks the schedule row and requires the current version.
It can change the interval and time zone of a scheduled row. An identical
interval and time zone record a result without changing the version or
last-update time. A cancelled row rejects a new rescheduling request.
Cancellation and rescheduling compete on the same schedule version.
Assignment binding stays fixed, and worker-overlap enforcement and
authoritative contract revision rules require review.

## Isolated schedule reminder foundation

Flyway V5 stores reminder candidates by schedule ID, schedule version and
lead time. An internal caller can materialize a candidate for a scheduled
row. PostgreSQL calculates its due instant from the schedule start and
suppresses repeat inserts with the primary key. Candidates contain no
recipient or delivery state.

The lead time is an elapsed duration, with the schedule time zone retained
for display. Due reads use an exclusive lower bound and inclusive upper
bound, exclude work that has started, and match the current schedule
version, status and configured lead time. A changed schedule can be
materialized again. Prior candidates remain stored and become ineligible.

Reads return at most 100 candidates ordered by due instant and schedule ID.
A window with more candidates fails explicitly. A future delivery worker
needs a paging or claim strategy, retention, and a final eligibility check
because schedules can change after a read.

## Automatic reminder materialization

An opt-in Spring job uses the existing lead time and scans upcoming
scheduled rows using the V6 partial start-time index. Each fixed-delay
run inserts up to 100 missing candidates in start-time and schedule-ID
order. It includes reminders already due for work that has yet to start
and reminders due through the configured look-ahead. Each subsequent run
scans again and skips persisted candidates. The unique key suppresses
duplicate inserts from concurrent instances.

A scan can observe a version that changes before or after insertion.
The due read still requires the current version and scheduled status.
The job writes candidate rows only. Notification delivery, retention,
and claim or paging behavior remain separate.

## Isolated reminder claims

Flyway V7 adds claim tokens, expiry and completion time to candidate
rows. An internal caller can claim up to 100 due candidates for the
active lead time and current schedule version. PostgreSQL locks eligible
candidate rows with FOR UPDATE SKIP LOCKED. It issues a fresh token per
row, using the database clock and a lease of 1 to 900 seconds capped at
the planned work start.

An unexpired token can release its row for immediate reprocessing or
complete it if the schedule still qualifies. Expired leases can be
reclaimed while the candidate is eligible. Completed candidates are
excluded from due reads and future claims. A settlement that cannot
lock the row immediately may be retried under the same valid token.

Schedule eligibility is checked within each statement and can change
afterward. The lease controls Operations ownership. A future delivery
integration still needs its own idempotency, retry and uncertainty
handling. No background claim consumer starts with this foundation.

## Isolated attendance foundation

Flyway V8 stores one attendance record per schedule and verified worker.
The internal service locks the schedule row before checking explicit
action permission and recording a transition. PostgreSQL supplies
timestamps. Check-out requires check-in and cannot predate it. An
authorized repeat of either action returns the stored timestamp.

The isolated cancellation rule permits an explicitly authorized worker
to close an existing record after cancellation and blocks new check-ins.
A reschedule keeps attendance attached to the schedule and worker.
The verifier must bind the calling service and delegated worker to the
exact action. The service rechecks the principal after acquiring the
schedule lock. The default runtime adapter denies attendance.

Live assignment authority, approved lifecycle and timing rules, history
access, evidence, corrections, and events remain pending. The local
checks leave a window for authorization changes before commit. Attendance
records carry no authority over completion, payment, or emergency actions.

## Isolated attendance history

The internal worker history read uses the verified delegated account
and one explicitly authorized assignment. It reads stored check-in and
check-out timestamps, including open records and records on cancelled
schedules. The time filter uses the recorded check-in instant, so later
schedule changes do not move a record between history windows.

The check-in window includes its lower bound and excludes its upper
bound. It spans at most 93 days. Results are ordered by check-in instant
and then schedule ID. Queries read at most 101 rows and reject windows
with more than 100 matches after disclosure authorization.

The service authorizes the exact assignment query before lookup. It
rechecks the verified principal and authorizes disclosure of the actual
results, including empty results. Runtime authorization defaults to
denial. Live authorization, publisher and administrator access, and
HTTP exposure remain pending.

## Isolated attendance timing evaluator

The pure timing evaluator accepts a planned start, an observation
instant, an optional recorded check-in, and an explicit non-negative
grace duration. It compares elapsed time between instants. Local clock
changes do not change the duration.

A recorded arrival before the start is early, at the start is on time,
after the start through the inclusive grace deadline is within grace,
and after that deadline is late. With zero grace, only the start instant
qualifies as on time. A later arrival is late.

If no check-in is visible at the observation instant, the evaluation
reports that the work is yet to start, that check-in is awaited, or
that the grace period elapsed. A check-in recorded after the observation
instant does not affect the earlier result. Grace elapsed does not
establish a no-show or trigger a replacement.

The evaluator has no production default and does not constrain
attendance writes. Approved timing values, enforcement, evidence,
and emergency escalation remain separate decisions.

## Isolated attendance outbox

Flyway V10 stores one local outbox event for each newly recorded check-in
or check-out. Both attendance entry points use the same event write.
PostgreSQL commits the attendance transition and event together. For an
evidence-backed action, the proof receipt shares that transaction.
Returning a stored timestamp on retry leaves the outbox unchanged.

Each row has a stable event ID and stores the schedule, worker, action,
schedule version, and recorded timestamp. The schedule version records
the schedule context of the action. Check-in and check-out can share
that version. The unique key covers schedule, worker and action.

Rows are created only for new transitions. Existing attendance records
have no retroactive events. Proof references, digests, and location data
are outside the outbox. Publication, an external event contract,
consumer deduplication, access and retention remain pending.

## Isolated attendance outbox publication

Flyway V11 adds publication state to existing and future outbox rows.
The internal worker claims one event per call with a 60-second lease.
PostgreSQL skips locked rows. Check-out waits for any stored unpublished
check-in for the same schedule and worker. Check-out can proceed if
check-in occurred before outbox events were recorded.

The worker calls a supplied transport outside the database transaction.
Acknowledgment marks the row published only while the claim token is
current. An unacknowledged or uncertain attempt schedules a retry after
30 seconds. Interrupted work can be reclaimed after lease expiry.
Retries reuse the stored event ID. If a send succeeds and local
acknowledgment is lost, a retry may send the event again. A future
consumer must deduplicate by event ID.

The worker has no scheduler or live transport. The internal transport
shape is for this foundation. An external event contract, worker identity
disclosure, broker setup, consumer integration and retention still need
review. A persistently failing check-in blocks its corresponding
check-out until an operational recovery policy is agreed.

## Isolated work submission and approval

Flyway V12 stores a single submission per assignment and verified worker.
The internal submission action records an opaque work reference and a
database timestamp. A repeat with the same reference returns the existing
record. A different reference conflicts. Revision and resubmission
require an agreed workflow.

Approval targets the exact submission ID. Operations verifies the
publisher again after the row lock, rejects self-approval and requires
explicit permission against the locked submission. Authorized repeats by
the recorded publisher return the saved approval. Concurrent approvals
serialize on the submission row. The runtime authorization adapter
denies both actions.

A future Payment handoff needs a reviewed, authenticated way to verify
the approved submission ID and its binding to the authoritative
assignment, worker, publisher, and applicable contract revision. An
opaque work reference carries no evidence authority. Payment retains
funding, holds, and release decisions. Live assignment and session
authorization, evidence storage, HTTP exposure, and Payment integration
remain pending.

## Isolated approved completion lookup

The internal lookup checks a submission ID against the expected assignment,
worker, and publisher. An exact approved match returns only the submission
ID and approval timestamp. Missing, pending, and mismatched rows produce
the same empty result. A different worker's approved submission in the
same assignment cannot satisfy the lookup.

The service authorizes the exact lookup before reading storage. It checks
the principal again and authorizes disclosure even for empty results.
Runtime authorization defaults to denial.

Payment currently stores an assignment UUID and its completion port asks
about that assignment alone. A live handoff needs a reviewed assignment
identity mapping and authoritative expected worker, publisher, submission,
and contract revision. The lookup does not establish contract freshness.
It exposes no HTTP route and leaves Payment's live client fail-closed.
