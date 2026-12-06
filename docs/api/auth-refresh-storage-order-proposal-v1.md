# Auth refresh storage and transaction-order proposal v1

Status: PROPOSED, revision 5, 6 December 2026. Not implementation approval.
Owner: Member 2. Reviewers: Member 4 (database, keys, limits and restore),
Member 1 (BFF binding, custody and uncertainty handling).
Source baseline: `c71dbd070ae9aa22d9f4d774cc7bf86d0a1b3d16`.

Read with the [actual lock inventory](auth-refresh-lock-review-v1.md) and
[refresh protocol revision 2](marketplace-refresh-v1.md). Record names, field
types, constraints and ordering below are candidates. No migration, endpoint,
worker, generated client or runtime configuration is added by this document.

Revision 5 follows Member 4's review of the [concrete DDL/combined-graph packet](auth-refresh-persistence-review-v1.md).
It selects credential/session expiry equality, terminal generation behavior and
C-first legacy-writer coordination as candidates for review, and specifies a
metadata-recovery path and PostgreSQL verification plan. Numeric budgets,
worker disclosure grants, release/deletion and protected restore authority remain
owner-assigned blockers; no database validation or implementation is claimed.
Revision 4 added that packet
and [unapplied candidate SQL](auth-refresh-persistence-review-v1.sql). Member 4's
subsequent conversation-supplied confirmation accepts the purpose-separated
SHA-256 credential primitive under its stated conditions. The local digest
helper implements that primitive; persistence uniqueness/collision handling is
still proposed. Earlier hash-review questions below are superseded by this
limited confirmation, not by approval of persistence or live flows.

## 1. Why three records

A family ties refresh activity to one original session and deadline. Each
credential record identifies one generation using a digest, not the raw token.
An operation record identifies one requested rotation and its non-secret outcome.
Keeping these separate lets Auth distinguish a duplicate operation from another
use of a consumed credential without retaining a recoverable credential response.

The [current schema](../../services/auth/prisma/schema.prisma) has Account,
AuthSession and admission/attempt records, but none of these refresh records.
Existing sessions also have no persisted issuance credential version. Migration
must not infer that missing history makes them eligible for refresh.

## 2. Candidate storage worksheet

All identifiers below grant no authority. Auth derives associations from stored
records and independently validated caller/context proof. A supplied account,
session, generation or context identifier cannot establish ownership.

| Record | Proposed fields | Constraints and questions |
| --- | --- | --- |
| Refresh family F | UUID id; unique sessionId; accountId; MARKETPLACE audience; issuing callerIssuer and contextBinding; issuedCredentialVersion; currentGeneration; original absolute deadline; createdAt; revokedAt/reason | One family per session is the candidate; immutable account/session/caller/context binding. Enforce cross-record account/audience consistency. Generation is bounded, nonnegative and never wraps. Exact integer type and bound need review |
| Refresh credential H | UUID id; familyId; generation; digestAlgorithmVersion; digest; optional lookupKeyId only if keyed lookup is chosen; createdAt; expiresAt; consumedAt; revokedAt; successorId | Unique digest lookup identity including reviewed algorithm/key domain; unique family/generation; at most one successor. Successor must belong to the same family at the next generation. Never store the raw token |
| Refresh operation O | callerIssuer; operationId; immutable audience/context/family/session/sourceCredentialId/sourceGeneration binding; targetGeneration; successorCredentialId; committedAt; non-secret outcome | Candidate unique callerIssuer/operationId, without context in the uniqueness key: the same caller reusing an ID for another context conflicts. Exact operation-ID format remains open. Cross-family and changed-binding duplicates must fail |
| Session issuance binding | Persist the credential version at issuance, or use the family's immutable version with reviewed current-session semantics | Choose one authoritative rule for refresh and access/session checks. Do not backfill an unknown version as current |
| Account/audience security fence | Durable version/epoch for logout-all if selected separately from password credentialVersion | Exact representation remains open. Password changes and audience-scoped logout-all have different scopes; do not accidentally revoke or preserve the wrong audience |

Candidate timestamp invariants: credential expiry equals family/session
expiry, selecting equality from the earlier no-later-than bound; family expiry
equals the original session deadline; successful refresh
does not move authenticatedAt or extend that deadline. Timestamp equality denies
new rotation. Proposed generation advancement is exactly one, conditional on the
expected current generation and active source credential.

Cross-row successor and binding rules may require composite keys, conditional
writes and/or database constraints beyond a Prisma relation. A migration review
must show which mechanism enforces each rule. A unique family/generation alone
does not prove that only one credential is eligible: eligibility also requires
the family's current generation, state, expiry and security fence.

Default deletion proposal is restrictive relationships, not cascade deletion of
unresolved evidence. Final FK/index definitions, digest uniqueness scope and
physical row sizes require schema and execution-plan review before migration.

## 3. Operation atomicity and uncertain outcomes

Initial issuance must insert S/F/H and transition the admitted attempt together,
with bounded access signing before commit. A pre-commit error rolls back all
writes. Only a confirmed commit permits returning a complete server-only envelope.
Do not compose separately committed session and refresh helper calls.

For rotation, propose one transaction that consumes H, inserts its successor,
advances F and inserts a terminal committed O. There is no separately committed
Auth PENDING operation in this candidate; BFF in-flight ownership is separate.
If durable Auth admission of an operation is needed, its state machine and
recovery require a separate revision rather than an implicit partial commit.

An exact duplicate may disclose only a currently authorized non-secret outcome.
It cannot reconstruct the raw successor from its digest or rotate again. With
Member 1's selected no-retained-response direction, an unrecoverable successor
requires durable BFF fencing and reconciliation of reference-based revocation
before explicit re-login. Complete authority and protocol remain open.

Missing O after an uncertain response is not proof that no rotation committed
and never grants permission for a replacement operation. An unavailable or
undisclosable lookup is also not absence. A new service assertion authenticates
a retry, but cannot authorize repeating its business mutation.

## 4. Candidate compatible order

Notation follows the inventory: C control, T attempt, A account, S session,
F family, H credential, O operation. This is a Member 2 proposal for review,
not a verified total order across PostgreSQL internal locks.

For a rotation on a newly issued, attempt-bound session, propose:

1. Authenticate service permission and validate the reviewed context proof.
   Discover candidate immutable associations with ordinary reads only.
2. Acquire C through the existing helper, including its namespace rollover
   behavior. Acquire T, then A, then S, then F, then source H in that order.
3. Re-read the discovered associations and inspect O under this serialization.
   For an existing O, verify its exact immutable binding and independently check
   current result-disclosure authority. Do not rotate again. Source consumption,
   a newer family generation or credential expiry must not be treated as proof
   that the operation never committed; these conditions are not automatically
   barriers to an otherwise authorized metadata lookup. Revocation or permission
   changes may still deny disclosure under the separately reviewed policy.
4. Only for a proposed new mutation, validate current account/session status,
   issuance version/security fence, active source credential, expected family
   generation, expiry and current mutation authority after the lock waits.
5. For an authorized new operation, create successor H and O, conditionally
   consume the predecessor and advance F; sign bounded access proof and recheck
   final deadline/fence predicates before committing atomically.

For initial issuance, preserve C then T then A, insert S/F/H in the same
transaction and perform the attempt transition. Existing admission paths that
write R after T/S remain serialized by C; cleanup's R-before-T deletion order is
not silently reused for refresh cleanup.

Candidate applicability restriction: no refresh family is issued for a legacy
session without the reviewed attempt and issuance-version binding. This is a
proposal, not an existing runtime check. Supporting legacy sessions requires
an explicit protocol change and migration analysis.

All new interacting mutators must acquire C before these rows. Code holding
T/A/S must never subsequently request C. Existing older helpers start at T or A;
their compatibility, FK locks and continued availability require explicit audit
and race tests. Keeping C does not itself prove the entire graph acyclic.

For multiple records, propose a documented stable order within each class,
but do not implement logout-all by locking A and then discovering/locking T:
that would invert existing T-before-A. While holding C, enumerate relevant
attempts, lock them in stable order before accounts/sessions/families, and
recheck membership. Older helpers outside C can still change membership;
either include them in the same coordination protocol or prove a durable
security fence covers such changes before this bulk design is accepted.

This candidate trades throughput for compatibility. Member 4 must review lock
duration, bounded batches, timeout behavior and observed contention; no traffic
or capacity estimate is claimed. No network dependency or password verification
should be introduced while holding these locks without separate review.

The rotation sequence assumes discoverable retained associations. A metadata-only
lookup after source expiry/deletion needs its own reviewed discovery and lock path
from O; it must not require a usable raw refresh credential merely to identify a
known outcome. It still requires independently validated caller/context and
current disclosure authority. Unknown or concealed results remain unresolved,
not permission for another mutation. The exact lookup transport is still open.

Before accepting the order, audit older helpers and actual FK/index waits for
every interacting writer, including account deletion and cleanup. Demonstrate
both commit orders with independent PostgreSQL connections and observed blocking;
source ordering and the singleton lock alone do not establish deadlock freedom.

## 5. Which operation wins

| Commit order | Required outcome under the candidate shared coordination |
| --- | --- |
| Revocation/security change first, rotation second | Rotation rechecks current durable state after waiting and denies; no successor is installed |
| Rotation first, revocation/security change second | Revocation invalidates the same session/family or applicable security fence; earlier issuance cannot undo it. BFF must reject stale installation under its own durable fencing protocol |
| Two rotations for the same source | Only one source consumption and successor; an exact duplicate returns authorized metadata only; a conflicting binding does not mint another successor |
| Cleanup before delayed retry | Cleanup must not make a consumed credential or old operation identity eligible again; required tombstone/fence retention must be reviewed first |

These are acceptance requirements, not test results. Instantaneous invalidation
of previously issued access JWTs is not established by signing or expiry alone;
receivers need the agreed authoritative current-state/freshness contract.
Auth database locks cannot atomically govern BFF storage or browser delivery.
Final SQL time checks establish statement-time eligibility, not that physical
COMMIT completed before a wall-clock deadline.

The current [session-state checker](../../services/auth/src/sessions/marketplace-session-state.service.ts)
checks account status, verified email, session revocation/expiry and token/session
binding, but does not compare an issuance credential version or security epoch.
Adding a version only to F would therefore block refresh without necessarily
invalidating existing access sessions. Before password change/reset or logout-all
is implemented, choose and test a complete rule: persist and compare the applicable
session issuance version/epoch in authoritative checks, or atomically revoke every
affected session under compatible coordination. Define treatment of legacy sessions
with missing issuance history explicitly; never assume their version is current.
Downstream authorization still needs agreed freshness and mutation-race behavior.

## 6. Retention, exhaustion and restore worksheet

| Record class | Must remain available for | Deletion/exhaustion condition still to agree |
| --- | --- | --- |
| Family/security fence | Current eligibility, revocation, outstanding credential and operation associations | No live/unresolved references and reviewed restore/recreation protection; session expiry alone is insufficient |
| Consumed credential | Reuse/duplicate interpretation and predecessor-successor history | Reviewed detection window plus unresolved work; absence must never reactivate a presented old token |
| Operation outcome | Authorized uncertain-outcome lookup and duplicate identity protection | No unresolved BFF work; define durable identity/tombstone boundary so deletion cannot permit operation reuse |
| Revoked credential/family | Denial and historical/reconciliation binding | Reviewed terminal state, reference release and backup/restore rules |
| BFF claims/outboxes/ciphertext | Custody, fencing and revocation reconciliation | Member 1 supplies verified inventory; Member 4 reviews restore and key lifecycle |

Member 2 must propose record-specific storage budgets, admission behavior and
cleanup batches with Member 4. Existing login quotas are not refresh budgets.
Reject new work safely at exhaustion; do not delete unresolved security records
to make room. Whether a known-outcome lookup remains serviceable under write
exhaustion needs an explicit availability contract.

No refresh retention durations, measured traffic or restore guarantees are
invented here. Restoring an older database must not erase newer revocation or
fencing decisions; recovery needs a reviewed external epoch/fence or equivalent
mechanism before traffic resumes. Backups are part of the retention inventory.

## 7. Required decisions before implementation

- Member 2 and Member 4: integer bounds, constraints/indexes and final lock order.
  The SHA-256 primitive is now supported; no HMAC lookup-key lifecycle is selected.
- Member 2 and Member 4: legacy-helper treatment, bulk security-change membership,
  database-time semantics, resource limits, tombstones and restore authority.
- Member 1 and Member 2: accepted context proof, current mutation/disclosure
  authority, operation-ID format and complete fencing/revocation/re-login protocol.
- Member 1 with Member 4: actual BFF implementation and reference inventory,
  durable worker claims, encryption lifecycle and stale-installation checks.

Next review should validate this worksheet against the
[race acceptance matrix](auth-refresh-lock-review-v1.md#5-race-and-failure-acceptance-matrix).
Only after the prerequisite decisions are recorded should Member 2 prepare a
schema/migration and isolated implementation for review. Live refresh, browser
delivery and session retirement remain disabled.

## 8. Revision 2 review clarifications

Member 2's source review identified three design clarifications, recorded here
without claiming Member 1/4 acceptance or runtime implementation:

- Known-outcome disclosure is separate from new-rotation eligibility, including
  consumed/expired sources and newer generations; its lookup path remains open.
- Password/security changes must invalidate the agreed access-session scope,
  not only prevent refresh; current session checks do not implement version fencing.
- Legacy writers, cleanup and database constraint locks require real concurrency
  verification before the proposed ordering can be accepted.

## 9. Member 1 requirements recorded for revision 3

Evidence: Member 1's message supplied by the user in this conversation on
6 December 2026. This is a local review record, not a published PR, implementation
reference or joint protocol approval. Member 1 supports the four requested
boundaries and supplies the following BFF requirements for the draft.

### Durable operation identity

Before dispatch, the BFF must durably record one opaque operation ID with
immutable binding to caller/audience, internal context ID, session/family,
source Auth generation and expected BFF selection generation. Every permitted
retry preserves that identity and binding while using a fresh service assertion.
Changed binding must fail without rotation. Timeout, lease expiry or missing
lookup must not create a replacement operation.

The Auth operation worksheet must distinguish the expected BFF selection
generation from source/target Auth generations. Its representation and whether
each BFF-local field is transmitted, persisted or verified by Auth remain wire/
proof decisions; recording it at the BFF alone does not prove it to Auth.

### Separate context authority

A service assertion proves BFF identity only. Auth must separately verify the
reviewed authority connecting caller/context to session/family and operation.
Request-supplied identifiers, knowledge of an operation ID and an anonymous
cookie alone grant no authority. Exact proof remains OPEN with browser continuity;
synthetic bindings cannot establish live readiness.

### Currently authorized outcome disclosure

An exact retry may return currently authorized, non-secret metadata only. It
must never rotate again or return successor credentials. Disclosure requires
current caller permission and validated context/session association.

Historical operation outcome and current session validity are separate facts.
The permissions and evidence an authorized reconciliation worker may inspect
after session expiry/revocation remain OPEN; do not grant that access by treating
a worker as a valid browser session. Missing, denied, unavailable or undisclosable
results stay unresolved, not proof of failure or permission to replace the operation.

### Atomic stale-result fencing

BFF result installation must atomically check the original operation and its
immutable binding, an enabled/unexpired/unfenced context, expected BFF selection
generation, current durable worker-claim fencing token and expected Auth source/
successor generation relationship. A late response cannot overwrite newer
credentials or reactivate a disabled context. Lease takeover may reconcile the
existing operation; it cannot independently authorize another rotation.

These are BFF transaction requirements, not a claim that the Auth lock order
atomically fences BFF state. The actual conditional-write implementation and
cross-service revocation race semantics still need joint tests.

### Lost successor response and remaining gates

Member 1 confirms no recoverable Auth successor storage. Preserve operation
identity, durably fence/disable the affected context and reconcile reference-based
revocation before explicit re-login. Uncertain fencing/revocation must remain
explicitly uncertain.

No BFF implementation references are available. Browser continuity, proof format,
disclosure grants, retention and recovery remain OPEN; exact wire schemas and the
complete protocol await joint review. This record does not approve the proposed
Auth schema, hash choice or lock order. Live integration remains disabled.
