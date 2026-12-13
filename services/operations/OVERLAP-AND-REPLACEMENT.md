# Worker intervals and emergency replacement

Status: isolated implementation with production authority, transport and HTTP
activation gates closed. These are candidate internal contracts, not live policy
acceptance. Operations coordinates scheduling and Emergency Replacement;
Application owns binding offers/acceptance, Contract owns assignment IDs and
accepted terms, Crew owns bulk staffing coordination, Payment owns money, and
Notification owns recipient delivery. No other service's implementation changes.

## Worker-wide interval enforcement

V14 adds a verified `worker_id` to each new schedule and a shared
`worker_interval_claim` table. A PostgreSQL GiST exclusion constraint prohibits
overlapping active ranges for one worker across all assignments and replacement
reservations. Ranges are `[startsAt, endsAt)`: adjacent boundaries are allowed.
`SCHEDULED` rows claim intervals; `CANCELLED` and `RELEASED` rows do not. RELEASED
is an internal capacity state, not Payment release, Contract cancellation or a
new grant to release schedules. Its live lifecycle policy remains gated.

V16 stores immutable assignment/worker registrations for coordinated creation and
confirmed replacement assignment handoff. A reused assignment ID cannot switch
workers; replacement requires a new Contract-owned assignment ID. The schedule's
assignment, worker and schedule ID are immutable. New entities require an explicit
verified worker; the former unbound aggregate factory is private.

Create takes request, assignment-binding and worker transaction locks;
reschedule/cancel take request, schedule-row and worker locks. Current principal,
session/resource/action policy is revalidated after waits. Creation resolves the
authoritative worker again after the worker lock; rescheduling compares current
authoritative worker to the locked schedule. Database triggers maintain the claim
in the same transaction and take the same worker lock, so writers bypassing the
application's optimistic overlap check still cannot persist overlapping claims.
An overlap rejects the whole transaction, including its request/retry record.

The production `ScheduleWorkerAuthority` always denies. A client worker ID is not
used as assignment truth. Immutable request-bound identity verification and
creation/rescheduling/cancellation authority remain independently required.
PostgreSQL btree_gist must be installed/creatable by the migration role; deploying
the migration does not authorize any business action.

### Existing data

Migrations preserve existing schedules, timestamps, versions, assignment strings
and status. They do not guess a worker from assignment/account IDs. The new
worker-required CHECK is NOT VALID for existing rows but applies to new writes.
Any active legacy row without verified worker binding blocks coordinated writes;
the insertion trigger also refuses new schedules in that condition. Existing
unknown-worker rows cannot be silently rescheduled or cancelled through these
mutation paths. Authoritative binding review, conflict reconciliation and an
owner-approved cutover/backfill are live readiness prerequisites. The migration
test upgrades V13 data, proves exact preservation/no inferred identity, verifies
quarantine, then uses an explicit synthetic binding only in its private schema.

## Workflow and authority

An immutable request-bound principal is captured at entry. Each operation checks
it again after operation, assignment, workflow, source-schedule and worker waits,
and before disclosure. Replay is caller-scoped by stable service/account identity
and request UUID, not assertion/session IDs. Changed command bindings conflict;
saved outcomes still require current workflow/resource/disclosure authorization.
Disclosure denial after commit preserves the original request and result for
authorized recovery. No missing/denied lookup creates another operation.

Trigger requires independent verified LATE/NO_SHOW/EMERGENCY evidence, its stable
reference/revision, exact original assignment/schedule/worker and interval, and
current original assignment eligibility. An existing private self-report is not
verified evidence. A workflow is unique per incident; an original assignment has
at most one OPEN/HANDOFF_PENDING/HANDOFF_UNCERTAIN workflow. Original schedule
state and interval are locked and checked again for open-workflow operations;
cancellation or rescheduling prevents a new acceptance on obsolete evidence.

`ReplacementAuthority.Admission` defaults deny for independent incident proof,
workflow lifecycle, candidate/offer eligibility and Contract handoff policy.
`requireHandoff` receives immutable work, receipt and the current locked original
schedule context. It must decide the agreed consequences of cancellation or
supersession during an already uncertain handoff. Remote revocation cannot be
made atomic by a local row lock alone; owner-supported mutation fencing and
freshness policy remain gates before live use.

### Urgent offers and capacity

Offer preparation is caller-idempotent and records an explicit candidate and
expiry. Authority must approve opt-in, permissions, travel/privacy and incentive
policy; those decisions are not inferred from ML rankings. Candidate local
conflicts are checked under the same worker lock used by ordinary schedules.
There is at most one active offer intent per workflow/candidate. Expiry is server
time, must be in the future and no later than the work interval end; approved
maximum TTL, incentives and contact rules remain adapter/policy responsibilities.

PREPARED is a coordination intent, not a binding Application offer. Before any
external offer submission, a transaction marks DISPATCH_UNCERTAIN. The dedicated
transport must supply a matching authoritative Application offer receipt before
the state becomes OFFERED. Every later attempt uses original-ID lookup; an
unknown result retains uncertainty. Dispatch checks candidate conflicts again.
Broker or notification acknowledgement is not that Application receipt or proof
the worker saw an offer. The default transport throws unavailable and sends no
requests or messages.

Only the bound candidate may accept/reject. Acceptance locks the workflow first
(one vacancy), then the worker; it revalidates current authority, eligibility,
source context, expiry and conflicts after the wait. It atomically accepts one
offer, closes competing offers, reserves the worker interval, records
HANDOFF_PENDING and a single stable handoff operation, and appends local outbox
evidence. Other workers, duplicate acceptances and a worker booked after the
offer are rejected. Ordinary schedule creation and acceptance cannot both claim
the same overlapping worker interval.

Explicit reject/expire handlers close unaccepted offers. Accepted capacity never
expires automatically with the offer, resets after a timeout, or moves to another
worker. There is no unapproved background dispatcher/expiry scheduler enabled.

### Linked assignment handoff and uncertain recovery

Dispatch persists HANDOFF_UNCERTAIN before network I/O. After that point, retries
and reconciliation only look up the same durable operation; there is no resend,
replacement ID or local expiry. A read-only reconciliation started before
dispatch also fences later submission. Crashing before the actual send can strand
the operation until authoritative recovery; safety takes precedence over retrying
an unknown side effect. Transport I/O is outside database locks/transactions.

Only a matching authoritative Contract confirmation can supply the new assignment
UUID and positive accepted Contract revision. Confirmation must match operation,
workflow, original assignment, official Application offer, worker and interval.
It cannot identify the original assignment as the replacement. Current handoff
authority is checked with the locked original schedule context before mutation.
In one transaction, confirmation replaces the temporary replacement claim with a
new schedule claim on the new assignment, records the durable link/revision and
outbox observation, and marks CONFIRMED. New schedule timestamps are absolute and
stored in UTC. Original schedules, submissions, approvals, Chat membership and
Payment records are not transferred or modified.

PENDING retains the reservation. REJECTED requires positive final no-assignment
proof and no contradictory assignment ID/revision; only then is that reservation
released. Null, timeout, absence, denial, mismatched proof or contradictory
terminal fields never free capacity. Lost response or a failed result transaction
leaves the existing claim/operation uncertain; recovery uses lookup and cannot
submit twice. Terminal bindings/history are protected against rewrite/deletion.

## Candidate HTTP contracts

Handlers are registered but **all the following new paths remain behind the
existing Spring Security denyAll boundary**. No permitAll/CSRF exception or
Gateway route is added. Handler-level authority also independently denies.
These are internal schemas for joint review, not an instruction for Member 1 to
activate live calls. Paths below share `/internal/v1/operations`.

| Method/path | Exact JSON body |
|---|---|
| POST `/assignments/{assignmentId}/replacements` | `{requestId, incidentId}` |
| POST `/replacements/{workflowId}/offers` | `{requestId, candidateId, expiresAt}` |
| POST `/replacement-offers/{offerId}/dispatch` | `{}` |
| POST `/replacement-offers/{offerId}/accept` | `{requestId}` |
| POST `/replacement-offers/{offerId}/reject` | `{requestId}` |
| POST `/replacement-offers/{offerId}/expire` | `{requestId}` |
| POST `/replacements/{workflowId}/handoff/dispatch` | `{}` |
| POST `/replacements/{workflowId}/handoff/reconcile` | `{}` |
| GET `/replacements/{workflowId}` | No body |

Identifiers are exact UUIDs; `expiresAt` is an ISO instant. Strict UTF-8 JSON is
limited to 8192 bytes and rejects duplicates/trailing content, unknown properties,
wrong types and caller-supplied assignment confirmations/actor credentials.
Domain responses include workflow/offer UUID, coordination state, original
assignment and (only after confirmation) replacement assignment/revision. Incident
descriptions, account credentials and raw upstream errors are not returned.
Handler responses are no-store; candidate handler codes are INVALID_OPERATION_REQUEST
(400), OPERATION_CONFLICT (409), OPS_MUTATION_UNAVAILABLE (503), consistent with
the existing deferred controller. Today the unchanged security filter denies these
paths with 403 before handler admission. Final live proof/session/disclosure error
mapping still needs review; an upstream proof error is not SESSION_INVALID.

Local `replacement.*` outbox facts are durable transaction evidence only. No Kafka
topic, business producer/consumer, Notification recipient delivery or broker ACL
is activated. Topic/schema versions, deduplication, replay, retention and recipient
authority require the existing joint event-contract process.

## Remaining dependencies

- Member 2 + Member 3: reviewed incident/assignment lifecycle and source-evidence
  permissions, worker opt-in/eligibility, Application offer/acceptance receipts,
  Contract submit/lookup and exact accepted-revision proofs, final no-assignment
  semantics, cancellation/reassignment consequences and mutation coordination.
- Member 4 + Member 3: preserve Crew bulk staffing ownership; ML remains advisory.
  Agree registrations, broker topics/ACLs, replay, restore and durable dispatch
  authority. No Crew implementation or capacity record is changed by this PR.
- Member 1 + Members 2/3: approve error/disclosure schemas, candidate consent,
  urgency/expiry UI, location/contact privacy and live route activation tests.
- Member 3 Payment/Notification + relevant owners: review incentives/funding and
  authorized delivery handoffs. Scheduling or replacement confirmation grants no
  Payment release and does not send a notification by itself.

Verification is recorded in Member 3's primary checklist/progress and the PR;
Java 21 main/test compilation supplies static typechecking, and Maven verify runs
domain, PostgreSQL/concurrency, HTTP denial, migration and regression tests plus
packages the Spring Boot application. Synthetic worker/proof/transport fixtures
exist only in test sources. No credentials are generated for live services.
