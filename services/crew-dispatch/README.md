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
