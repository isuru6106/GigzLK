# Refresh persistence review packet v1

Status: revision 3; candidate DDL locally exercised in isolation, not accepted or implemented production persistence.
Owner: Member 2; reviewers: Members 4 and 1. Date: 6 December 2026.
Local code baseline: `5f640bf`; fetched main reviewed: `30fdc90`.
Auth/Contract source is unchanged between these baselines except the local token
format helper. Follow-up primitive commit `22523cb` is published in draft PR #251;
the four revision-1 review artifacts merged in PR #250 at `30a23f2`. This revision
records Member 4's supplied review; it does not claim another remote-source audit.

Review artifacts:

- [Proposed PostgreSQL DDL](auth-refresh-persistence-review-v1.sql), outside migrations.
- [Actual source lock inventory](auth-refresh-lock-review-v1.md).
- [Storage/recovery proposal and Member 1 record](auth-refresh-storage-order-proposal-v1.md).

Revision 2's SQL had not been executed. The subsequent
[isolated harness and evidence](../deployment/auth-refresh-persistence-review.md)
now report 16 passing local review groups against real Auth base migrations and
candidate SQL SHA-256 `06bf0ddf9136d27b149e99a34f216c4f43a228937d3d92fa8a3c2d3712fea719`.
The DDL still ends in ROLLBACK; only the disposable harness strips that wrapper
in memory for committed concurrency fixtures. No production migration, route or
grant is added. Synthetic transaction/authority limits remain explicit.

## Choices ready for focused review

| Choice | Concrete candidate | Owner / blocker |
| --- | --- | --- |
| Digest | Accepted SHA-256 purpose/zero-byte/token construction, version gr1-sha256-v1; unique version/digest | Primitive supported by Member 4; persistence constraints await review |
| Operation identity | Primary key caller issuer + UUID operation ID; immutable binding, one operation per source | Members 1/2: UUID wire format still proposed |
| Family | One per attempt-bound session; composite FKs bind account, audience, attempt, original expiry and caller/context | Members 2/4: constraints/index cost and populated-schema adoption |
| Credential expiry | Equality with the original family/session expiry; no independent shorter refresh deadline or idle policy in this revision | Member 2 selects this candidate; Member 4 reviews the existing equality FK |
| Generations | Nonnegative integer; generation 2147483647 denies NEW rotation, never wraps or automatically creates another family; authorized lookup/revocation remain possible | Member 2 selects terminal behavior; Member 4 reviews/test evidence pending |
| Successor | Composite source/successor FKs enforce same family and next generation; one predecessor/operation per successor | Members 2/4: deferred checks and implicit waits need tests |
| Security changes | Atomically revoke affected AuthSession rows and refresh families, including legacy sessions in scope | Members 2/4: bulk membership/order and legacy writers remain blockers |
| Retention | No deletion supported in this candidate; preserve all identities and unresolved evidence | Members 1/2/4: bounded retention, quotas and release proof still OPEN |

SHA-256 selection is no longer open. No HMAC key or recoverable Auth credential
storage is proposed. Only digests and non-secret metadata are retained.

## What the DDL does and does not enforce

Composite foreign keys bind family/session/account/audience/expiry/attempt and
caller/context. A deferred family-generation FK requires a credential for the
current generation. Credential/operation FKs link a consumed source to its exact
successor. Triggers preserve bindings, consumed successor links, operation history
and irreversible revocation. All refresh-table deletes are rejected for now.

Application transactions must still enforce initial generation zero, exactly one
eligible active source, one-step advancement with the expected generation,
current credential version, account/session eligibility, authoritative database
time, operation authority and all-or-nothing writes. DDL alone does not prove
these invariants. A family version must match the locked Account at issuance;
the FK does not establish that current-state rule.

If digest uniqueness fails, roll back or generate a new candidate before commit
under an explicitly bounded policy. Never adopt the colliding row or restart
password verification. No automatic retry after an uncertain commit. Parent
composite indexes need a separate populated-database rollout/locking assessment.
Triggers constrain ordinary writes, not a database owner capable of disabling
them; reviewed runtime/migrator roles and restore controls remain necessary.

## Combined graph: existing and proposed paths

Arrows describe program-order edges, including inserts/updates/deletes. They do
not enumerate the database engine's internal waits. T appears in two paths with
different order: existing cleanup R-before-T and admission T-before-R. C currently
serializes cooperating users; no deadlock-freedom claim follows from this diagram.

```mermaid
flowchart LR
  C[Control C] --> N[Namespace N on rollover]
  C --> Q[Quota Q]
  Q --> R[Reservation R]
  C --> R
  R --> T[Attempt T during cleanup]
  C --> T
  T --> A[Account A]
  A --> S[Session S]
  T --> S
  S --> R
  S -. proposed .-> F[Family F]
  F -. proposed .-> H[Source and successor H]
  H -. proposed .-> O[Operation O]
  A --> E[Email verification token E]
  B[Older helpers without C] --> T
  B --> A
```

Proposed rotation: ordinary immutable-association discovery; C helper (including
N rollover writes), T, A, S, F, source H; inspect O; insert successor H/O and
conditionally consume source/advance F. No R lock is silently added after T for
refresh. Existing R writers/cleanup remain under their existing C coordination.

| Interaction | Required analysis/test before acceptance |
| --- | --- |
| Namespace/reservation cleanup | Existing C/N/R/T paths plus new family references; RESTRICT must block unsafe deletion, never cascade away unresolved evidence |
| Older attempt/session/recovery helpers | Current T/A/S paths bypass C; selected prerequisite is C at transaction entry for every affected writer before enabling bulk operations; migration and blocking tests still pending |
| Duplicate rotation | Serialize under C/F and source; exact committed O lookup before new-mutation eligibility; conflicting ID/binding cannot rotate |
| Bulk revocation/password change | C, all relevant T in stable UUID order, A, S in stable order, F in stable order. Recheck membership; older writers bypassing C must be fenced/coordinated before this can be safe |
| FK/index waits | Parent key checks, successor self-FKs, deferred current-generation checks, unique digest and caller/operation conflicts; trace actual locks and both commit orders |
| Account/session deletion | Existing Account-to-Session cascade meets new RESTRICT references; define explicit retention workflow, do not weaken constraints to make deletion pass |

Insert order is not a universal lock order: successor insertion acquires implicit
FK/index locks and deferred checks run near commit. Test the full transaction,
not only explicit FOR UPDATE statements. No password hashing or external network
calls while holding these locks without separate review.

## Existing-operation recovery

Proposed exact metadata path, including after expiry/revocation:

1. Verify/admit the service assertion once. Require separately validated context
   authority and a current outcome-disclosure grant; possession of an operation
   ID is insufficient. Make an ordinary discovery read using callerIssuer and
   operationId, without applying live-credential, expiry or generation eligibility.
2. Copy the stored immutable associations. Acquire C through the existing helper
   (including N rollover), then T, A, S, F, source H and O with FOR UPDATE in that
   order. No lock is held on O during discovery; never acquire C after O.
3. Reread O and all links. Compare the full original binding. Missing/inconsistent
   parents, control disabled, or lock/storage failure produce unresolved/unavailable
   processing, never a replacement rotation. This design deliberately fails
   unavailable if C is disabled; maintenance lookup bypassing C is not approved.
4. Recheck current disclosure permission through the reviewed bounded authority
   adapter. Return only the stored historical outcome and a separately evaluated
   current session status (including expired/revoked), not successor credentials.
   Reconciliation authority after expiry/revocation must be an explicit worker
   grant scoped to caller/context/session/family/operation; it must not require
   pretending the original delegated user session is active.

The worker grant, proof representation and final authorization time boundary are
OPEN with Members 1/2. No accepting worker adapter is implemented. This candidate
must not introduce external network calls while locks are held; if current grant
verification requires them, the transaction/disclosure design needs revision.
Retained F/H/O support the proposed path; post-cleanup lookup needs an approved
tombstone/retention design before deletion is enabled. Generation exhaustion,
source consumption and expiry never trigger new-mutation checks on this path.

A missing, concealed, denied or unavailable O remains unresolved and grants no new
rotation. Reconciliation-worker disclosure after expiry/revocation needs separate
grants; no accepting worker adapter or revocation-operation receipt table is
included here. The latter requires the pending typed adapter contract before DDL.

## Password change and logout-all

Candidate choice: in one compatible transaction, change password and increment
Account.credentialVersion where applicable, revoke all affected sessions and
families, then commit. Logout-all scopes by the agreed audience; password-change
scope across audiences must be explicitly agreed. Legacy sessions in scope are
revoked too; do not invent an issuance version for them.

The existing authoritative session check already denies revoked sessions, so
this choice covers existing access sessions as well as refresh families without
pretending a family-only version check invalidates access. Offline JWT consumers
still need agreed current-state checks/freshness. Rotation-first then revocation
must leave the successor unusable; revocation-first must deny rotation after
waiting. BFF stale-result fencing remains a separate transaction boundary.

Do not commit a partial batch while claiming logout-all/password revocation is
complete. Exact workload limits, membership stability and all older issuance paths
must be reviewed before implementing this candidate bulk transaction.

### Selected coordination prerequisite

Before enabling bulk security changes, bring every affected issuance, cancellation,
revocation and deletion writer into the C-first protocol at transaction entry,
including MarketplaceSessionService, AttemptSessionService and recovery helpers.
Do not acquire C midway through an existing T/A/S transaction. This is a proposed
code prerequisite, not a claim that the older helpers have been changed.

With all relevant writers coordinated, hold C while discovering the affected
account's sessions/attempts, lock all T by UUID, then A, all S by UUID and all F by
UUID, and recheck the complete set before mutation. A writer can then occur only
before or after that C boundary. Reject enabling bulk operations if any active
writer, account-status/password writer or authorized delete path can bypass it.
Direct administrative SQL requires separate reviewed maintenance controls.
Migration of these writers and blocking traces remain Members 2/4's prerequisite;
no stable-membership claim applies to the current code.

## Exact binding and generation/expiry rules

- The immutable request identity is callerIssuer + operationId. Immutable input
  binding is audience, internal contextBinding, sessionId, familyId,
  sourceCredentialId and sourceGeneration. UUID operation IDs remain a wire-format
  candidate. Service subject/key/audience authentication must match the reviewed
  registration; a valid assertion alone does not establish these resource links.
- Immutable committed-result binding adds targetGeneration and successorCredentialId;
  both credential IDs resolve fixed digest versions through their immutable rows.
  Outcome and committedAt are immutable. The BFF cannot supply the successor as
  authority: Auth allocates it atomically. Reused identity with changed input
  binding conflicts without rotation or disclosing the other binding.
- Assertion audience and delegated session audience remain separate protocol
  values. Family/operation audience is MARKETPLACE, not the service-assertion
  receiver audience. BFF selection generation and worker fencing remain local;
  they are not added to Auth's immutable operation input in this revision.
- Credential expiry EQUALS family/session expiry in this candidate. This narrows
  the previous no-later-than bound. A shorter idle/credential policy needs another
  reviewed constraint/protocol revision; rotation never moves the original deadline.
- At generation 2147483647, reject a new rotation before entropy/signing/writes;
  retain the existing family and history. No wrap, reset, replacement family or
  automatic re-login. Authorized metadata lookup and revocation remain available
  subject to their own grants, even at that generation. Capacity exhaustion is
  also separate from maximum-generation handling.

## Retention, exhaustion and restore gates

- Member 2 with Member 4: propose per-record byte/count caps and bounded admission;
  no measured traffic or numeric retention budget is claimed. Keep evidence and
  safe reconciliation lookups available when new mutations are denied at capacity.
- Members 1/2: unresolved operations and revocation work prevent deletion. No
  missing record authorizes identity reuse, reissuance or successful revocation.
- Member 4 with Members 1/2: specify restore epoch/fence authority before reopening
  traffic. Database rollback must not revive consumed credentials or revoked
  sessions. DDL constraints cannot remember history removed by an older backup.
- Member 2: no cleanup SQL/worker until release/tombstone rules are accepted;
  indefinite preservation here is a review-stage gate, not a production capacity plan.

| Required budget/lifecycle decision | Concrete review-stage behavior | Owner / remaining blocker |
| --- | --- | --- |
| Family/credential/operation count and bytes, per caller and global | New persistence writes stay disabled until caps and admission checks are reviewed; no invented traffic values | Member 2 proposes measured row/index estimates; Member 4 supplies capacity budget |
| Unresolved operation/revocation work | Preserve original identities and all necessary associations; deny new work at a future cap rather than evict evidence | Members 1/2 provide unresolved-reference inventory and release proof |
| Lookup under write exhaustion | Reserve execution/storage headroom for authorized reconciliation; do not turn failed lookup into absence | Members 2/4 must specify reserved budget and database failure behavior before enablement |
| Session/attempt/account deletion | Refresh RESTRICT FKs and delete guards deliberately block ordinary linked deletion/cascade; do not disable constraints or promise deletion success | Members 1/2/4 must agree reference release, tombstones and privacy lifecycle before deletion is implemented |
| Restore authority | Traffic stays denied after rollback until independently protected restore fencing is verified; restored C epoch alone is not authority | Member 4 defines external authority/ownership and runbook; Members 1/2 review credential/context invalidation |

No released-record deletion is authorized by this packet. A future release must
cover BFF stores/outboxes/retries/worker claims/backups, preserve duplicate identity
protection and prevent late references from being recreated. Required numeric
budgets and an independently protected restore authority remain explicit blockers,
not decisions silently accepted by merging this document.

## Required verification, not yet performed

1. Use a fresh, uniquely named, loopback-only PostgreSQL 17 database and dedicated
   temporary roles. Apply all real [Auth base migrations](../../services/auth/prisma/migrations)
   from `20261019105617_init_auth` through
   `20261203_pause_new_auth_reservations` in tracked order; verify migration history
   and existing session/account constraints. Do not replace them with lookalike tables.
2. In a disposable harness only, load candidate DDL into an enclosing transaction
   without its review-file transaction wrapper, execute fixtures/negative cases,
   and SET CONSTRAINTS ALL IMMEDIATE to force deferred checks. Isolate negative
   cases with transaction/savepoint rollback so one failure does not mask others.
   Roll back afterward.
   A separate disposable committed setup is required for two-connection races;
   passing a rollback-only run is not evidence for COMMIT behavior.
3. Reject wrong session/attempt/account/context/audience, shorter AND longer
   credential expiry, malformed/duplicate digest version/value, cross-family or
   skipped-generation successors, absent operation for consumed source, changed
   operation binding, illegal updates and deletes. Verify atomic rollback and no
   adoption of colliding rows. Test generation-zero/current-account-version rules
   through transaction code, not by claiming the DDL enforces them.
4. Use independent connections, explicit barriers and bounded waits for identical
   and conflicting rotations (including same operation ID across families), both
   rotation/revocation and rotation/password-change commit orders, older writer
   coordination, namespace rollover, R-before-T cleanup and account cascade deletion.
   Record pg_locks/pg_stat_activity wait relationships, unique-index/FK waits and
   deferred checks. Do not infer the graph from timing-only sleeps.
5. Verify metadata lookup after source consumption, expiry, revocation and maximum
   generation under authorized/denied/unavailable worker policy. Verify new rotation
   at maximum generation performs no mutation and never resets the family.
6. Inject statement failure, deferred-constraint/commit failure, disconnect and
   uncertain acknowledgement. Preserve operation identity; no password-verification
   or rotation retry is inferred. Test deadline-crossing waits separately from
   physical-COMMIT claims and verify no credential appears in reports.
7. Once capacity/release/restore rules are accepted, exercise limits without losing
   unresolved lookup, late work after cleanup, and restore from a pre-revocation
   backup with traffic denied until protected fencing succeeds. Until then these
   scenarios remain blocked rather than being represented by accepting doubles.

The initial [harness](../../services/auth/scripts/check-refresh-persistence-review.cjs)
now exercises a bounded subset of this plan, with exact SQL digest and evidence
limits recorded in its runbook. It does not complete the plan: legacy-writer
coordination, production bulk membership, real grants, capacity/release/restore
and full fault/browser recovery remain pending. Passing isolated evidence is
not acceptance of the complete persistence behavior.
