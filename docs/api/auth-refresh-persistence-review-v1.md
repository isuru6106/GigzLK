# Refresh persistence review packet v1

Status: candidate DDL and ordering, not accepted or implemented persistence.
Owner: Member 2; reviewers: Members 4 and 1. Date: 6 December 2026.
Local code baseline: `5f640bf`; fetched main reviewed: `30fdc90`.
Auth/Contract source is unchanged between these baselines except the local token
format helper. The digest helper is additional uncommitted work.

Review artifacts:

- [Proposed PostgreSQL DDL](auth-refresh-persistence-review-v1.sql), outside migrations.
- [Actual source lock inventory](auth-refresh-lock-review-v1.md).
- [Storage/recovery proposal and Member 1 record](auth-refresh-storage-order-proposal-v1.md).

No SQL was executed for this packet. The DDL is not parser-, migration- or
concurrency-validated. It ends in ROLLBACK as an additional guard, not permission
to run it against a shared database. No route, grant, migration or cleanup is added.

## Choices ready for focused review

| Choice | Concrete candidate | Owner / blocker |
| --- | --- | --- |
| Digest | Accepted SHA-256 purpose/zero-byte/token construction, version gr1-sha256-v1; unique version/digest | Primitive supported by Member 4; persistence constraints await review |
| Operation identity | Primary key caller issuer + UUID operation ID; immutable binding, one operation per source | Members 1/2: UUID wire format still proposed |
| Family | One per attempt-bound session; composite FKs bind account, audience, attempt, original expiry and caller/context | Members 2/4: constraints/index cost and populated-schema adoption |
| Generations | Nonnegative PostgreSQL integer, no wrap; source must be below 2147483647, target exactly source+1 | Members 2/4: bound and exhaustion review |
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
| Older attempt/session/recovery helpers | T/A/S without C; never request C after holding those rows. Decide coordination adoption or explicit compatible exclusion |
| Duplicate rotation | Serialize under C/F and source; exact committed O lookup before new-mutation eligibility; conflicting ID/binding cannot rotate |
| Bulk revocation/password change | C, all relevant T in stable UUID order, A, S in stable order, F in stable order. Recheck membership; older writers bypassing C must be fenced/coordinated before this can be safe |
| FK/index waits | Parent key checks, successor self-FKs, deferred current-generation checks, unique digest and caller/operation conflicts; trace actual locks and both commit orders |
| Account/session deletion | Existing Account-to-Session cascade meets new RESTRICT references; define explicit retention workflow, do not weaken constraints to make deletion pass |

Insert order is not a universal lock order: successor insertion acquires implicit
FK/index locks and deferred checks run near commit. Test the full transaction,
not only explicit FOR UPDATE statements. No password hashing or external network
calls while holding these locks without separate review.

## Existing-operation recovery

Discover O by caller-scoped identity, validate current caller/context disclosure
authority and its immutable binding, then acquire the compatible locks for its
stored associations and reread. Return historical non-secret metadata separately
from current session validity. Do not require the source to remain active, current
or unexpired; it was consumed by the committed operation. Never replay successor
credentials. Retained F/H/O rows support this candidate; post-cleanup lookup needs
an approved tombstone/retention design before deletion is enabled.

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

## Required verification, not yet performed

Apply candidate DDL only in an explicitly authorized disposable review database
against real base migrations; test constraints and rollback. Then use independent
connections and barriers for cleanup, bulk revocation, password change, duplicate
rotations, digest collisions, failures and both commit orders. Observe FK/index
blocking, deferred-constraint failure and deadline-crossing waits. Test exact
outcome lookup after source consumption and distinguish unavailable state from
absence. This packet claims none of those results.
