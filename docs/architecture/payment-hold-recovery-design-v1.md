# Payment independent holds and recovery — isolated design

Status: Member 3 design proposal, revision 1, December 6, 2026.
Milestone: PAY-14.D1. Baseline: `6e90950` (PR #247 merge).
The original D1 design record is retained below. F1 now implements isolated
persistence as described in the supplement; neither stage establishes accepted
cross-service policy or permission to dispatch live financial work.

## PAY-14.F1 isolated implementation supplement

Implementation baseline: `aa76ee0` (#248 merge). The original D1 sections below
are the design record; this supplement records the user's subsequently authorized
isolated semantics. Cross-service review/live acceptance remains pending.

- `PaymentHold` is keyed by verified owning service plus a stable UUID reference
  supplied on placement. This refines D1's proposed Payment-generated reference:
  no reviewed wire contract fixed issuance, and the user explicitly authorized
  stable owner/reference identity for isolated work. A reference is accepted and
  permanently reserved by Payment only when placement commits. Exact live issuance
  and transport remain open with Member 4.
- The immutable resource binding contains payment, assignment, Contract, distinct
  assignment/accepted-Contract revisions, case and placement decision reference.
  A removal's decision is saved in its operation binding, not substituted for the
  original placement decision. Later lifecycle revisions must be revalidated by
  future authority adapters; they must not overwrite the original bound context.
- `PaymentHoldOperation` persists `(ownerScope, operationId)`, binding version 1,
  immutable scalar business fields and the terminal execution snapshot. Updated
  assertions/session IDs/transport credentials are neither persisted nor retry keys.
  Durable delegated/background identity and approved renewal mechanisms remain
  live-contract dependencies; the foundation implements service-owned scope only.
- Exact operation retries recover saved results after current attempt/disclosure
  checks. A new identical placement on an active reference is a no-op `PLACED`;
  different resource/placement bindings conflict. A new placement on a removed
  reference returns `HOLD_REMOVED`; a new hold requires a new reference.
- Exact removal retries recover their saved result. New removal of a removed hold
  returns `ALREADY_REMOVED` after current mutation checks. Unknown removal returns
  `HOLD_NOT_FOUND`, saves only that operation's result and creates no hold tombstone.
  Its later exact retry still returns the historical result, even after placement.
- `PLACED`/`REMOVED` are isolated outcome codes, not approved HTTP vocabulary.
  `PAYMENT_RELEASED` and `PAYMENT_BINDING_NOT_FOUND` do not confirm any hold change.
  Historical saved outcomes never assert current hold state or release eligibility.
- Reference bindings/removal history and operation outcomes are protected by
  database triggers, including truncation protection. No expiry/purge is added.
  Payment version changes only when an owned restriction actually changes.
- Operation advisory lock then Payment row lock, serializable transactions,
  three bounded conflict attempts and current checks after both lock waits protect
  local atomicity. Prisma raw-lock serialization/deadlock SQLSTATEs are explicitly
  classified. This is not external authorization atomicity through commit.
- Release, approval, legacy approval primitive and simulated payout now account
  for active owned holds as well as the unchanged legacy boolean. Read responses
  preserve their existing shape and show the effective restriction. Removing an
  owned hold never clears the legacy field or invokes release/refund/payout.
- Runtime registers only a default-denying `PaymentHoldAuthority`; the accepting
  authority exists only in tests. There is no hold HTTP controller or dispatcher.
  The migration is additive; shared deployment/migration and mixed-binary cutover
  remain gated. Never roll back to writers that only inspect the legacy boolean.

Verification evidence is maintained in the primary Member 3 checklist. The
future-test matrix in D1 below is not a claim that every live contract is tested.

### PAY-14.F1 verification follow-up

Baseline `8ca06da` (#261 merge) already contains F1's implementation from #249
(`e6cbb90`, merge `e56a8da`). The requested follow-up continues that work; it
does not introduce duplicate hold tables, rewrite Payment or modify applied SQL.

Operation identity is one shared `(verified owner, operationId)` namespace for
both actions. The action is part of the immutable saved binding: changing PLACE
to REMOVE or the reverse conflicts, and removal requires a distinct operation ID.
Same-owner hold-reference reuse is permanently bound to its original resources.
New tests explicitly cover identical concurrent removal, removal-write rollback,
post-removal disclosure recovery, different callers' same operation IDs, rejecting
supplied ownership/rotating credential fields and final-hold removal without
release/approval/payout effects. Existing both-winner release races, live-denial
ports, legacy-preservation migration smoke and retry tests remain in the suite.

Inspection found no implemented refund execution path. Existing release and
simulated-payout paths check legacy plus owned restrictions; no new refund/release
HTTP action is exposed. Future refunds must join the same payment serialization
and independently reviewed financial authority before implementation/dispatch.

The Dispute coordination/authority documents remain proposals. Stable local
owner/reference semantics follow the user's explicit isolated authorization;
Payment-issued live reference wording and final wire action/identifier mapping
still need Member 4 agreement. No newly reviewed contradiction was found, and
no open live policy was enabled. Lock-wait rechecks do not establish distributed
commit-time authority; registration, binding/freshness/renewal, retention/recovery,
joint tests and coordinated writer cutover remain gated. No migration is added.

Current local follow-up verification on December 6 passed 30 hold integration
cases plus 88 unit, 33 HTTP, 25 Payment repository and 8 outbox repository tests,
Prisma validation/generation/deploy, build, full source/test lint and the legacy
migration smoke on disposable PostgreSQL. This is not hosted CI evidence for
the follow-up branch or live financial integration acceptance.

Related proposals: [coordination](../api/dispute-payment-coordination-v1.md)
and [authority revision 1](../api/dispute-cross-service-authority-v1.md).

## Inspected behavior and scope

- [Payment schema](../../services/payment/prisma/schema.prisma) stores one
  `holdActive` boolean and an integer payment version.
- [PaymentRepository](../../services/payment/src/payments/payment.repository.ts)
  toggles that boolean without hold ownership or operation recovery.
- [Release](../../services/payment/src/payments/payment-release.service.ts)
  uses serializable transactions, version-conditional updates and atomic
  journal/ledger/outbox writes. It currently checks only the boolean for holds.
- Approval and simulated payout also depend on the boolean; they are migration
  participants, not unrelated callers that can be ignored.
- [Dispute persistence](../../services/dispute/src/main/java/lk/gigzlk/dispute/DisputeIdempotentMutations.java)
  coordinates Dispute case mutations. It is not a Payment hold receiver.
- Payment's current Auth/assignment adapters report unavailable. No Dispute
  service grant, live hold endpoint or refund implementation is established.

The next implementation can test isolated persistence with explicitly synthetic
authority. Auth/Contract grants do not block those tests. Real caller admission,
binding, background authority and mutation-race coordination remain live gates.

## Proposed records and invariants

Names below are design labels, not final Prisma models or wire fields.

| Record | Proposed durable information and constraints |
| --- | --- |
| Owned hold | Payment-generated UUID reference; payment FK; authenticated owner scope; dispute reference; placement operation; creation and removal metadata. Placement binding is immutable; removal is monotonic and retained. Never cascade-delete financial history. |
| Hold operation | Unique `(callerScope, operationId)` across both actions; canonical immutable business binding; canonicalization version; terminal outcome/reason; hold reference; payment version at execution; timestamps. Store binding fields as well as any fingerprint so conflicts are auditable. |
| Legacy restriction | Existing boolean is retained as an independent, unattributed restriction during the first cutover. It is never assigned to a Dispute owner by inference. |

Effective restriction is `legacy holdActive OR any active owned hold`.
The old boolean is not a count or a cache of new owned holds. Removing an owned
hold never writes it false. Removal requires the exact reference, matching owner,
payment and dispute. A new placement operation creates its own reference; whether
multiple operations for the same dispute may create holds needs Member 4 agreement
before implementation. Concurrent holds from different disputes must coexist.

No amounts, commission, release authorization or refund authority are accepted
from the hold request. Hold changes do not create money movements or journal
entries. No new business event vocabulary is invented in this milestone.

The immutable operation binding includes action, payment/assignment, dispute,
decision when applicable and targeted hold reference. Contract/revision and
durable delegated/background context must be added according to the reviewed
authority contract before live use. Fresh JWTs, request IDs and renewed proof
bytes are not the operation identity. Exact identifier bounds and authority
renewal representation remain review decisions.

## Transaction and retry algorithm

1. Validate shape and obtain request-bound verified caller identity. Authorize
   current attempt access before idempotency or business reads. Synthetic test
   adapters are not production authentication.
2. Begin one bounded transaction. Acquire a transaction-scoped operation lock
   keyed by caller and operation ID, independent of the submitted payment ID.
   A unique operation constraint remains the final correctness guard. Hash
   collisions may serialize requests but cannot share identity or results.
3. Revalidate mutable attempt authority after that wait. Read the saved
   operation: identical binding recovers its recorded outcome; changed binding
   conflicts. Recovery does not require the original pre-mutation lifecycle.
4. For a new operation, lock the Payment row next, in that fixed order.
   Revalidate new-mutation authority and authoritative binding after this second
   wait. Lock the exact hold if removal requires it; all hold mutation paths
   first hold the Payment row lock, preventing inverted lock order.
5. Re-read current Payment/restrictions under the lock. A committed release
   rejects a new placement; it must not be described as retroactively frozen.
   A removal after release is not silently supported: leave it denied pending
   an explicit cleanup policy. Validate exact ownership and removal state.
6. Mutate only the targeted hold, increment Payment version for an actual
   restriction change, and insert the terminal operation result in the same
   transaction. Deterministic eligible business rejection may be recorded
   atomically without a hold change; dependency failure is not durable rejection.
7. Commit, then authorize disclosure of the actual result. Denial/unavailability
   after commit cannot roll the mutation back. Keep the original operation
   identity for recovery and do not translate this into a financial rejection.

Every successful retry returns the saved execution snapshot, including its
original payment version; it does not claim that version is still current.
Every new attempt reauthorizes access and final disclosure. Bounded retries of
serialization/deadlock/unique-conflict races restart the whole transaction and
repeat current checks; they never change the operation ID or overwrite binding.
Do not blindly retry every database error. Persistent exhaustion is unavailable
or uncertain to the caller, never proof that no transaction committed.

These rechecks do not make external Auth/Contract atomic through commit.
Member 2/4-supported coordination and its linearization point are still required
before live mutations. No authorization lease/fence is claimed here.

## Release, approval, payout and future refunds

All financial eligibility paths must use the same effective-restriction rule.
Release must acquire the Payment lock before evaluating it, retain version/CAS
guards and commit journal/ledger/outbox atomically as today. A hold transaction
increments that same version. Both commit orders require real database tests:

- Hold commits first: release re-reads and refuses execution.
- Release commits first: placement records a defined late-hold rejection with
  no owned hold; no retroactive freeze is claimed.
- Removal commits: unrelated active holds and the legacy restriction still block
  release. Removal never schedules, authorizes or invokes release.

Approval must not become possible through a boolean-only predicate while an
owned hold exists. Simulated payout retains its own existing prerequisites;
tests must verify that the new restriction query does not bypass them. Future
refunds must join the same serialization/restriction protocol before enabling;
this design does not implement or authorize refunds.

## Lookup, uncertainty and retention

Initial isolated execution is synchronous and terminal-only: no asynchronous
worker and no durable PENDING state are required. Before commit, ordinary reads
cannot see its uncommitted operation. An absent result therefore does not prove
that an admitted request cannot still commit. A lookup may return the same
concealed absent/undisclosable outcome; exact HTTP codes remain a contract choice.
It must never reveal another caller's binding, hold or result.

Submission retry under the same scoped operation lock serializes with the
original attempt and recovers a terminal result after commit. Connection loss,
hidden/absent lookup, dependency failure and retry exhaustion all preserve the
original identity and binding. Never create a replacement operation or an
automatic inverse action to resolve uncertainty. A crash before commit leaves
neither effect nor terminal result; a crash after commit leaves both.

Proposed safe initial retention: no automatic deletion of hold history or
operation identities/results. This is a conservative implementation default,
not an agreed legal/operational retention period. Member 3/4 must agree windows,
archive lookup and restore behavior before live operation. Unresolved identities
must never expire into permission to execute again; any later compaction must
retain sufficient binding/outcome tombstones and an authorized recovery path.

## Legacy migration and rollback plan

1. Add tables/constraints without changing existing boolean values or deleting
   history. A true boolean remains an unattributed block, including ambiguous
   old records. A false boolean does not prove absence of future owned holds.
2. Stop financial writers for coordinated cutover. Update release, approval,
   simulated payout, read projection and internal legacy hold writers together.
   Do not allow mixed old/new binaries to write: old release sees only a boolean
   and old `setHold(false)` cannot safely manage independently owned restrictions.
3. Keep legacy mutation internal and disconnected from Dispute. No automatic
   legacy clearing or conversion is allowed. Any future clearance requires a
   separately reviewed authority and audited reconciliation workflow.
4. Verify effective restrictions and payment versions on pre-existing fixtures,
   including true/false legacy values, then enable only isolated test callers.
   Shared deployment and real data migration require separate authorization.
5. Once owned holds exist, rollback to boolean-only writers is unsafe. Disable
   financial writes and retain all tables/data until a reviewed compatible
   forward repair or migration is available. Do not drop tables to roll back.

No migration is executed by this design milestone.

## Implementation acceptance matrix

These are required future tests, not claimed results:

- Two owners/disputes, exact removal, foreign-scope lookup/removal denial, wrong
  payment/dispute binding, repeated removal and changed-payload reuse.
- Same-ID concurrent placement/removal, same ID across different callers,
  cross-payment conflicting reuse and fresh adapter/process recovery.
- Fault injection between hold/version/result writes proves complete rollback;
  response loss after commit recovers the same result without another effect.
- Authorization denial/unavailability after each lock wait, before new mutation
  and at disclosure; committed-but-hidden outcomes remain recoverable.
- Both hold/release commit orders, two removals, preserved unrelated/legacy
  holds, version conflicts and bounded transaction retry exhaustion.
- Legacy true/false migration fixtures, mixed-writer prevention, approval and
  payout guards, absent/in-flight lookup and retained identity after restart.
- Default-denying runtime wiring and no new business routes or financial dispatch.

## Decisions and next deliverable

| Owner | Decision needed |
| --- | --- |
| Member 3 with Member 4 | Confirm synchronous terminal-only lookup semantics, duplicate placement/removal behavior, exact operation fields/error vocabulary and retention/recovery ownership. |
| Member 2 with Members 3/4 | Exact assignment/Contract and decision binding, current action/disclosure authority, background permission, freshness and mutation-race coordination. |
| Member 4 with Member 3 | Independent registrations/audiences/grants, key process, bounded caller reconciliation and restore procedures. |
| Member 1 | Concealed/unavailable/uncertain UI behavior; never equate hold removal to release. |

Next milestone: PAY-14.F1, isolated schema/repository and concurrency tests,
after resolving the storage-affecting duplicate/action-binding decisions above.
Do not gate design/unit fixtures on unimplemented live credentials, and do not
pretend those fixtures approve the live policy. Keep production adapters denied.
