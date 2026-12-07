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
and unfilled counts plus assigned=0. It does not establish authoritative staffing.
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

Apply migrations/001_staffing.sql once in a Crew-owned PostgreSQL database.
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
