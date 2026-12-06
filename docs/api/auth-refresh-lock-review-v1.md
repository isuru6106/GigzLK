# Auth transaction lock inventory and refresh review v1

Status: review packet, not an approved refresh lock order.
Owner: Member 2. Reviewers: Member 1 (BFF), Member 4 (database/platform).
Evidence: 6 December 2026, local source
`c71dbd070ae9aa22d9f4d774cc7bf86d0a1b3d16`.

Companions: [refresh proposal revision 2](marketplace-refresh-v1.md) and
[login issuance](marketplace-login-issuance-v1.md).
This source review changes no runtime, schema, route or approval status. No
database experiments were run for this packet. It completes an inventory step,
not the entire decision-closure milestone.

Follow-up: the [persistence packet](auth-refresh-persistence-review-v1.md) now
adds candidate DDL and a combined existing/proposed graph. It does not supersede
this source inventory or establish a verified engine-level lock order.

## 1. How to read the inventory

A lock makes another transaction wait before changing the protected row. Taking
locks in opposite orders can cause a deadlock. A plain Prisma lookup is not an
explicit row lock; application validation alone does not make a read stable.

Notation: C = admission control, N = namespace, Q = caller quota,
R = reservation, T = login attempt, A = account, S = session, E = email token.
`U(X)` means an explicit SQL FOR UPDATE; `W(X)` means a Prisma/SQL insert,
update or delete that may acquire locks; `read(X)` means an ordinary read.
An arrow describes program order, not every PostgreSQL internal lock.
Foreign keys, unique indexes and cascades also matter; this packet is not a
complete database-engine lock trace. Batch row-lock order requires observation.

## 2. Actual source paths

All admission paths below calling C also execute the
[control helper](../../services/auth/src/sessions/auth-admission-lock.ts):
U(C), database-time read, then on hour rollover W(N) and W(C). The helper can
therefore lock namespaces before the caller continues. Its comment requires C
before reservation, attempt or account locks. The singleton serializes callers
using it; older helpers below do not all use it.

| Operation and source | Acquisition/write sequence after input validation | Important limit |
| --- | --- | --- |
| [Current namespace](../../services/auth/src/sessions/auth-admission-namespace.service.ts), current | C helper; read(N); optionally insert N | No browser authority granted |
| [Reserve](../../services/auth/src/sessions/auth-admission-reservation.service.ts), reserve | C helper; ordinary namespace/reservation/count/quota reads; upsert Q; insert R | Counts are serialized among cooperating C users; not proof of capacity under measured traffic |
| [Consume](../../services/auth/src/sessions/auth-admission-consumption.service.ts), consume | C helper; read(R, N, T); on new admission insert T; W(R) | Duplicate returns no new verification claim |
| [Start verification](../../services/auth/src/sessions/auth-admission-verification.service.ts), start | C helper; read(R, N); U(T); conditional W(T) | Successful return permits one in-process verification, not automatic retries |
| [Admitted session](../../services/auth/src/sessions/auth-admission-session.service.ts), create | C helper; read(R, N); U(T); U(A); insert S; conditional W(T) | Rechecks credential version under A; no complete credential issuance |
| [Admission cancellation](../../services/auth/src/sessions/auth-admission-cancellation.service.ts), cancel | C helper; read(R, N); U(T) if present; read(S); conditional W(S); W(T); W(R) | Reservation is read before T but written after S; no initial U(R) |
| [Reconciliation](../../services/auth/src/sessions/auth-admission-reconciliation.service.ts), runBatch | C helper; read batch R; for each R: U(T), read(S), W(S), W(T), W(R), where applicable | Holds earlier row locks through the whole batch; current take limit 100 |
| [Activation acknowledgement](../../services/auth/src/sessions/auth-activation-acknowledgement.service.ts), acknowledge | C helper; read(R, N); U(T); U(S); conditional W(R) for first acknowledgement | Replay branch still checks current binding/state; acknowledgement means BFF custody |
| [Retention release](../../services/auth/src/sessions/auth-activation-retention.service.ts), release | C helper; read(R, N, T, S); await release authority; conditional W(R) on first release | Default authority rejects; does not lock T/S or delete S |
| [Unacknowledged cleanup](../../services/auth/src/sessions/auth-admission-cleanup.service.ts), runBatch | C helper; U(R) candidates; delete eligible T; delete eligible R | Explicit reservation lock before attempt deletion; no session deletion |
| [Acknowledged cleanup](../../services/auth/src/sessions/auth-activation-cleanup.service.ts), runBatch | C helper; U(R) candidates; delete eligible T; delete R with association rechecks | Requires release, expired retention bounds and no remaining session references |
| [Older attempt session](../../services/auth/src/sessions/attempt-session.service.ts), createForAttempt | U(T); U(A); insert S; W(T) | Rejects attempts with a reservation; no C |
| [Older session creation](../../services/auth/src/sessions/marketplace-session.service.ts), createForAccount | U(A); insert S | No C or attempt binding; not a replacement login orchestrator |
| [Recovery](../../services/auth/src/sessions/auth-session-recovery.service.ts), cancelAttempt | U(T); read(S); conditional W(S); W(T) | No C and no R write; uses process timestamps |
| Same recovery service, revokeSession | read S association; U(T); reread S binding; W(S) | Initial read is not a lock; no C or A |
| [Email verification](../../services/auth/src/email-verification/email-verification.service.ts), verify | read(E); conditional W(A); conditional W(E) | Account update rolls back if token consumption fails |

The [credential verifier](../../services/auth/src/credentials/credentials.service.ts)
reads A and verifies Argon2 outside these transactions. Its credential version
must be rechecked by the session writer; password verification itself holds no
explicit account row lock. The [schema](../../services/auth/prisma/schema.prisma)
links S to A (cascade delete), S to optional T (restrict delete), and T to optional
R (restrict delete). Review these constraints alongside write order.

## 3. Observed ordering graph and limits

The following graph summarizes existing paths. Solid edges describe explicit
lock/write ordering; it does not assert that every path takes every edge.

```mermaid
flowchart LR
  C[Control lock] --> N[Namespace writes on rollover]
  C --> T[Attempt lock]
  C --> Q[Quota write]
  Q --> R[Reservation write or lock]
  C --> R
  T --> A[Account lock]
  A --> S[Session insert or update]
  T --> S
  S --> R
  R --> D[Attempt deletion during cleanup]
```

T and D represent the same record class with different operations. Thus the
class-level graph contains both attempt-to-reservation and reservation-to-attempt
edges. The current C lock serializes the cooperating admission/cleanup paths;
the diagram alone is not evidence of a reproducible deadlock. Older recovery
starts at T but does not subsequently request C or R. Do not silently add those
requests while it holds T. Missing rows, index checks and foreign-key waits need
real PostgreSQL verification before claiming a complete acyclic graph.

The control row is also a contention point: reconciliation/cleanup batches hold
it for their transaction, and retention awaits an authority port while holding
it. That port currently denies. A future accepting adapter must define bounded
execution, failure and fencing semantics before adding network work there.
Do not claim throughput or safe lease budgets without measurement.

## 4. Refresh placement options for review

Refresh family F, credential H and operation O are conceptual records: none is
implemented in the inspected schema. This packet deliberately does not invent a
final total order or an approved migration.

| Choice | Candidate approach | Review required before implementation |
| --- | --- | --- |
| Compatibility baseline | Keep cooperating admission paths under C; discover immutable references before locking, then recheck after locks | Member 2 must identify which refresh/security-change paths need C and how older helpers remain compatible; Member 4 reviews contention |
| Narrower coordination | Use account/session/family coordination instead of a singleton for selected operations | Requires a complete migration of interacting paths, epoch fencing and quota invariants; removing C from one writer alone is unsafe |
| New record placement | Enumerate lock edges for F/H/O, including unique insert conflicts, duplicate lookups, revocation and cleanup | Member 2 proposes exact order after schema design; Member 4 reviews real database traces |
| Multiple records | Define stable ordering and bounded batches for logout-all/password change/reuse revocation | No current bulk security-change implementation proves the order; test both concurrent commit orders |

Required invariants regardless of choice: after waits, recheck current account,
credential version, session eligibility, caller/context binding and operation
identity; stale results cannot revive revoked sessions or disabled BFF contexts.
Auth refresh generation and BFF selection generation stay separate. A BFF lease
expiry does not prove the Auth transaction rolled back. Preserve original
operation identity after an uncertain outcome; missing, undisclosable or
unavailable lookup never authorizes replacement rotation.

Final SQL time predicates in admitted-session creation and acknowledgement
evaluate eligibility in that statement. They cannot prove that physical COMMIT
occurred before a wall-clock deadline. Agree the externally promised
linearization/deadline semantics and test delays before claiming that guarantee.

## 5. Race and failure acceptance matrix

These are required future checks, not results from this source review.

| Concurrent scenario | Evidence required |
| --- | --- |
| Session creation vs cancellation/reconciliation | Exercise both orders; cancellation cannot leave a usable committed successor; no repeated password verification |
| Acknowledgement vs cancellation/revocation | Both orders and blocked-lock case; response describes checked state without claiming browser receipt or permanent validity |
| Cleanup vs older recovery and admission writers | Observe row/index/FK waits; terminal/association checks prevent unsafe deletion; assess the R/T inversion with actual eligible records |
| Rotation vs logout/logout-all/password change | Both orders; current version/status rechecked after waits; stale access/refresh material denied under agreed revocation semantics |
| Same predecessor rotated twice | One authorized outcome; duplicate/conflicting binding and uncertain outcomes handled without a second rotation |
| Restore or stale BFF worker after revocation | Durable fencing survives restore/retries; stale result cannot install credentials or recreate retired references |
| Deadline crossed during a lock wait or before COMMIT | No deadline extension; distinguish statement-time eligibility from physical commit and uncertain acknowledgement |
| Database timeout/deadlock/disconnect | Safe unavailable/uncertain outcome, no raw secrets; no blanket transaction retry that redoes credential verification or rotation |

Use separate database connections, explicit barriers, bounded waits and observed
blocking relationships rather than timing-only sleeps. The existing
[admission](../../services/auth/scripts/check-auth-admission.cjs),
[recovery](../../services/auth/scripts/check-auth-session-recovery.cjs),
[epoch race](../../services/auth/scripts/check-auth-admission-epoch-race.cjs),
[maintenance](../../services/auth/scripts/check-auth-admission-maintenance.cjs) and
[retention](../../services/auth/scripts/check-auth-activation-retention.cjs)
rehearsals are review starting points. Their presence does not establish coverage
of unimplemented refresh or every scenario above. No rehearsals were rerun here.

## 6. Decisions, owners and next step

| Decision | Owner/reviewer | State and consequence |
| --- | --- | --- |
| Inventory of existing lock/write sequences | Member 2 | Recorded here from the stated source revision; engine traces pending |
| Final combined order, transaction boundaries and retry policy | Member 2 / Member 4 | OPEN; no refresh persistence/rotation implementation approved |
| Token format and purpose-separated SHA-256 | Member 2 / Member 4 | Member 4 explicitly supports the isolated primitive in the conversation-supplied review; no HMAC lookup key selected. Persistence uniqueness and collision handling still require review |
| Retention, quotas, exhaustion and restore fencing | Member 2 / Member 4 | OPEN; existing admission constants are not refresh capacity estimates |
| BFF continuity, operation custody and stale-result fencing | Member 1 / Member 2, platform review Member 4 | OPEN complete protocol; no verified BFF implementation inventory |
| No retained Auth response recovery direction | Member 1 decision recorded in refresh revision 2 | Selected direction only; full fencing/revocation/re-login protocol still pending |

Member 2 can next prepare the proposed schema/edge worksheet and enumerate
record-specific retention/exhaustion choices without enabling endpoints. Review
this inventory with Member 4 before accepting a combined order; Member 1 reviews
the resulting BFF binding and recovery effects. Reviewer absence does not count
as acceptance. Live refresh, browser delivery and session retirement stay gated.
