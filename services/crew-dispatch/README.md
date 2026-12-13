## Current HTTP transport foundation

Mounted controllers and standalone start commands now exist; normal authority remains default-denying. See [Phase 1 handoff](../../docs/api/member4-phase1-http-v1.md) and [verification](../../docs/api/member4-phase1-verification.md). Earlier no-controller notes below describe prior milestones.

# Crew Dispatch staffing foundation

New Member 4 product scope. Team interface boundaries remain proposed.
NestJS/TypeScript and PostgreSQL use the repository's pinned service versions.

This service owns local staffing coordination. Operations owns authoritative
shifts, conflicts, attendance and Emergency Replacement. Application/Contract
owns offers, acceptance and assignments. Payment owns financial execution;
Notification owns delivery/recipient resolution. ML ranking is advisory.

## Internal behavior

CrewStaffing.mutate(proof,operationId,command) accepts:

- CREATE with requestId, shiftId, opaque shiftRevision and roles. Each role has
  its own UUID, name and quantity. Bounds are 1-10 roles and 1-50 workers per role.
  Shift references are supplied context requiring future authoritative validation.
- INVITE with requestId, expectedRevision, roleId, workerIds and expiresAt.
  A batch has 1-100 distinct workers and an explicit canonical UTC expiry in the
  next seven days. Recipient snapshots record owner-selected worker references.
  There is no notification send or eligibility assertion.
- ACCEPT or DECLINE with requestId/invitationId. Derived worker identity must
  match the invitation; a requester/leader cannot consent for other workers.
- CANCEL_INVITATION, EXPIRE and CANCEL_REQUEST are owner operations.

Request row locks serialize all capacity-changing actions. Acceptance checks
per-role capacity, prohibits one worker reserving multiple roles in the same
request, and checks expiry again in the final update. It records
ACCEPTED_PENDING_ASSIGNMENT with assignmentConfirmed=false. It creates no offer,
schedule or Contract assignment and proves no schedule availability.

Accepted reservations cannot be expired, cancelled or reallocated by this slice.
Request cancellation is refused while any accepted reservation exists. This
retains capacity until an explicitly reviewed assignment/cancellation protocol
can establish safe disposition. EXPIRE affects only outstanding invitations.
No background job or external call is installed.

CrewStaffing.summary(proof,requestId) is an owner-authorized, bounded aggregate
over at most 10 roles and 1000 lifetime invitations. It reports local reserved
and unfilled counts plus confirmed assignment counts from the isolated coordinator.
It does not establish current authoritative staffing or worker availability.
Invitation counts are deterministically ordered by role/state.

The trusted authority derives account identity and caller scope. ATTEMPT and
DISCLOSE govern original-result recovery separately from creation prerequisites.
Changed bindings conflict. Operation result, local state and audit commit
atomically. A lost commit acknowledgement returns unavailable; reconcile with
the original identity. Missing/unavailable lookup cannot justify another operation.

Limits and rules are provisional internal policies. Declined/expired/cancelled
recipients cannot be reinvited for the same role in this slice. Historical
recipient snapshots and immutable audit are retained. Retention/deletion and
future re-invitation require review.

## Wiring and verification

Apply migrations/001_staffing.sql, 002_crews.sql and 003_assignment_coordination.sql
in order, once in a Crew-owned PostgreSQL database.
CrewModule.withPool(pool) installs only the denying CrewAuthority. No standalone
server, business HTTP controller, shared database provisioning or CI wiring is
included. Accepting authority objects are synthetic tests only.

Use Node 24 and the lockfile, then run:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
# Set CREW_TEST_DATABASE_URL privately to a disposable loopback database
# named gigzlk_crew_test before running tests.
npm.cmd test
```

Tests create unique schemas without deleting existing data. They cover capacity
and cancellation races, duplicate invitations, consent/owner denial, rollback,
expiry, partial reservation summaries and uncertain-commit recovery.

Next milestones are consent-based crew grouping and durable assignment
coordination. Current identity/session grants, shift/conflict checks,
offer/acceptance/assignment submission/lookup and cancellation fencing remain
external contracts. No Operations-only service grant is reused.

Local verification passed the TypeScript build and all 10 reported tests using
Node 24.15.0, npm 11.12.1 and isolated PostgreSQL 17. The test server was stopped
after the run. Hosted verification and live integration are not established.

## Crew membership consent

Apply migrations/002_crews.sql after 001. CrewGroups.mutate accepts CREATE_CREW
(crewId/name), INVITE_MEMBER or REMOVE_MEMBER (crewId/expectedRevision/workerId),
JOIN_CREW, DECLINE_CREW or LEAVE_CREW (crewId only), and ARCHIVE_CREW
(crewId/expectedRevision). Identity always comes from the authority. Supplying
another workerId to a self-action is invalid. Crew creation does not imply
membership or work consent, including for its leader.

Group row locks serialize membership and revision changes. Each crew retains at
most 100 lifetime worker references. Reinvitations after decline/leave/removal
require a fresh worker join. No membership expiry or leadership transfer is
implemented. Archived groups cannot change or supply new staffing batches.
Historical membership and audit remain retained.

CrewGroups.members is a leader-only, authorized deterministic list bounded to
100 identities. It remains available after archival under current disclosure
authority. No public membership projection or live grant is defined.

CrewStaffing INVITE_CREW accepts requestId/expectedRevision/roleId/crewId/
crewRevision/expiresAt. Both crew and staffing owner must match the derived
account. Only joined workers are selected, under a shared crew lock, and the
batch stores crewId/crewRevision in each recipient snapshot. Pending, declined,
left and removed members are excluded. This does not accept work: each selected
worker must separately accept their staffing invitation.

Leaving or removing membership prevents future selection. It does not cancel an
already created staffing invitation or release an accepted reservation. An old
staffing invitation still requires the worker's independent response and all
eventual authoritative eligibility checks. Group retries return saved historical
outcomes and require current attempt/disclosure grants.

The default CrewModule wires CrewGroups with a denying authority. No live Auth,
Operations, Contract or Notification call occurs. All authority checks under
locks must be local and bounded when accepting adapters are later reviewed.

Build and all 19 reported tests passed with isolated PostgreSQL 17. The new
synthetic consent tests cover duplicate operations, self-consent, stale snapshot
selection, leave/reinvite, join/removal concurrency, disclosure rollback,
archival and lost-commit recovery. Hosted CI remains a separate dependency.

## Isolated assignment coordination (2026-12-07)

CrewAssignments.prepare records one caller-scoped operation per accepted
reservation. Work references are derived from the locked invitation/request;
workers cannot be substituted through input. The operation, immutable binding,
preparation audit and initial history commit atomically. Exact authorized
preparation retries return the saved PREPARED result; inspect reads current state.

CrewAssignments.process claims work under request then operation locks, records
possible submission before transport, and releases database locks before the
external call. The internal candidate AssignmentTransport has submit/lookup only;
its default implementation is unavailable. The normal Nest module denies all
authority. There is no HTTP route, worker loop or live Contract adapter.

The provisional 60-second lease fences stale result writers. One possible
submission is permitted; every subsequent attempt uses original-identity lookup.
Lost commit acknowledgements, thrown transport errors, absent lookup, invalid
receipts and mismatched work remain uncertain. This deliberately can strand work
if a process dies before sending; reviewed lookup/recovery is required.
PENDING permits lookup, CONFIRMED and REJECTED are terminal local observations.
REJECTED requires an authoritative final no-assignment outcome in any future
adapter. No status authorizes capacity release or a replacement operation.

Confirmation requires matching work plus assignment/contract UUIDs and opaque
assignment/accepted-contract revisions. A unique assignment receipt identity
prevents counting the same assignment twice. Receipt conflicts fail closed,
retaining the uncertain operation for reconciliation. Confirmation is an
observation at the returned revision, not proof of current eligibility or
continuing assignment status. Staffing summaries separate assigned from reserved
counts; both consume capacity. Results and request summary revisions serialize
under the same request lock. No financial or notification action occurs.

ATTEMPT, PREPARE_ASSIGNMENT, DISPATCH_ASSIGNMENT, RECORD_ASSIGNMENT_OUTCOME,
LOOKUP_ASSIGNMENT and DISCLOSE_ASSIGNMENT are internal policy names only.
Future authority adapters must perform bounded local checks under locks and
derive caller scope securely. These names register no service permission.

Build and all 32 reported Crew tests passed on isolated PostgreSQL 17, with
zero failures/skips (12 new coordinator subtests plus their parent). Synthetic
fixtures cover denial, rollback, exact retries, owner/acceptance prerequisites,
persist-before-send, lost submission/claim/result acknowledgements, pending and
rejected outcomes, malformed receipts, competing/stale workers, disclosure
after commit and revision exhaustion. The local test database was stopped.
npm ci --ignore-scripts audited 37 packages with zero reported vulnerabilities.

Live acceptance still needs Members 2/3 to agree authority/assignment binding,
current eligibility/conflicts, caller-scoped durable submission/lookup identities,
final rejection semantics, retention, restore and recovery. Lease/time budgets
are provisional, not production measurements. Accepted reservation
cancellation/release/reallocation, durable scheduling, user-facing routes,
notifications and current assignment status reconciliation remain separate
unimplemented milestones. Synthetic tests establish no live integration.

## Owner batch progress (2026-12-07)

CrewProgress.batches(proof,requestId,{limit?,afterBatchId?}) returns batch totals
and invitation/assignment-state counts. Limit defaults to 20, accepts 1-50 and
uses exclusive batch-UUID keyset ordering. nextAfterBatchId is null on the final
page. The cursor is a validated UUID boundary, not a credential or a persistent
snapshot. New batches inserted below a cursor require a fresh traversal.

CrewProgress.batch(proof,requestId,batchId) returns the same counts plus up to
100 recipients ordered by worker UUID then invitation UUID. Only invitation,
worker and role references, stored invitation state, expiry time, expiryElapsed
and assignmentState are projected. No raw recipient snapshot, caller scope,
operation identity, contract reference or confirmation body is disclosed.
Unknown batch under an owned request returns 404; unknown/unowned request
returns 403. Empty request lists return an empty page.

READ_BATCH_PROGRESS and DISCLOSE_BATCH_PROGRESS are candidate local action names,
not registered live permissions. DISCLOSE_ASSIGNMENT is independently required
for both reads. Owner identity and current local authority are checked after the
request lock wait. CrewModule installs denying authority for CrewProgress.

A shared request lock serializes each read with normal invitation/assignment
writers. Individual reads are coherent; pages are separate observations.
requestRevision is the existing request/capacity revision, not a version of every
coordination transition or an HTTP ETag. Batch aggregates are scoped to the
selected request and its bounded 1000 lifetime invitations. No new schema or
migration is needed.

Assignment counts cover accepted invitations only: NOT_PREPARED, PREPARED,
PENDING, UNKNOWN, CONFIRMED and REJECTED. All accepted reservations still consume
capacity, including rejected/uncertain observations. CONFIRMED is a historical
receipt observation, not current eligibility, availability or assignment validity.
expiryElapsed counts INVITED rows whose deadline has passed, a subset of INVITED;
it does not change their persisted state. EXPIRE remains an explicit mutation.
Reads dispatch no work and write no operation/audit/state records.

Verification: TypeScript build and all 41 reported Crew tests passed on isolated
PostgreSQL 17 (0 failed/skipped). Eight new progress subtests plus their parent
cover mixed invitation/assignment states, deterministic minimal projections,
pagination/cross-request isolation, empty/unknown pools, input bounds, independent
read/disclosure denial, unavailable storage, current cancelled-request history,
and a real blocked-read/committed-writer interleaving. Fixtures are synthetic.
The isolated database was stopped. Pinned dependency installation audited 37
packages with zero reported vulnerabilities. Hosted checks are separate.

Still pending: reviewed Auth/disclosure grants, frontend/API integration,
authoritative assignment/eligibility contracts, cancellation fencing and safe
reallocation. No live integration, background dispatch or financial action is
enabled by these reads.

## GitHub Actions coverage (2026-12-07)

.github/workflows/learning-crew-dispatch.yml runs separate Learning and Crew
matrix jobs for pull requests, main pushes and manual dispatch. Service paths,
the workflow, .gitattributes and root .npmrc trigger both jobs. Read-only GitHub
permissions, disabled checkout credentials, a 10-minute job timeout and
per-ref concurrency bound this workflow.

Each job uses Node 24.15.0, the committed npm lockfile and PostgreSQL 17-bookworm,
following repository action versions checkout@v7/setup-node@v6. npm ci
--ignore-scripts --no-audit --no-fund precedes npm run build (strict TypeScript
checking) and the same Node test glob as npm test, with explicit TAP reporting.
CI fails on zero tests, any test failure or any skip. Each job has its own
disposable database and test-only ci credentials. Tests create private schemas
and apply their service's migrations. These isolated harnesses require schema
creation rights; they are not a production runtime-role/grant rehearsal.

Local verification of the workflow commands passed Learning 46/46 and Crew
41/41 tests, zero failures/skips, against isolated native PostgreSQL 17. Both
strict builds passed. actionlint 1.7.7 validated workflow structure and contexts
(shellcheck/pyflakes were unavailable and disabled). The temporary validator was
checksum-verified from its official release. The test cluster was stopped.
Hosted results must be observed for each PR's current commit separately.

Neither service provides lint scripts, a Dockerfile, a standalone server/health
smoke script or runtime migration-role wiring. CI adds none of those capabilities.
Docker was unavailable locally; no container or health smoke is claimed.
Normal authority/storage/assignment adapters retain their denying/unavailable
defaults. No route, live dispatch, Payment action, notification or deployment
is enabled. Synthetic integration fixtures establish internal behavior only.

## Phase 2 partial host composition

See [Member 4 Slice 3 boundaries](../../docs/deployment/member4-phase2-runtime-wiring-v1.md).
The reviewed non-production profile supplies no identity/action grant. Normal
runtime remains default-denying; missing receiving/source contracts remain blocked.
