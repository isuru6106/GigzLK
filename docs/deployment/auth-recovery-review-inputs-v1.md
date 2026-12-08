# Auth recovery privileges, freshness, budgets and restore review inputs

Status: proposal for review, 2026-12-08. Baseline: `752005d73fb75383e634c5c9ae0fd0e7cf1957d6`.
All activation gates remain locked, including isolated-environment activation.
No SQL grants, identities, manifests, migrations or accepting adapters are installed by this document.
`RecoveryRestoreAuthority.assertCurrent()` continues to deny unconditionally.

## 1. Scope and evidence labels

The runtime below means only admission cancellation at
`POST /internal/v1/auth/login/admissions/cancel`, its readiness query and durable assertion replay.
It is not the complete Auth application's database role. Normal Auth account/login/session-check
and maintenance paths need separately reviewed privileges. Installing this narrow role as the
shared AppModule database identity would deny those other paths; do not deploy it that way.

**T** means an existing test explicitly exercises the stated permission; it does not mean
that test was rerun for this document. **P** means proposed deployment permission inferred from
the implementation, awaiting a complete restricted-role PostgreSQL rehearsal. A successful
owner-connected functional test is not restricted-role evidence.

Source inventory:

- [Prisma schema](../../services/auth/prisma/schema.prisma).
- [Grant migration and immutable-history triggers](../../services/auth/prisma/migrations/20261207_recovery_worker_grant/migration.sql).
- [Fence migration, reservation guard and restrictive namespace FK](../../services/auth/prisma/migrations/20261207_admission_cancellation_fence/migration.sql).
- [Control rollover helper](../../services/auth/src/sessions/auth-admission-lock.ts).
- [Cancellation writer](../../services/auth/src/sessions/auth-admission-cancellation.service.ts).
- [Grant store and default-denying restore stub](../../services/auth/src/recovery-runtime/recovery-store.ts).
- [Readiness and request execution](../../services/auth/src/recovery-runtime/recovery-runtime.service.ts).
- [Replay insertion](../../services/auth/src/service-auth/assertion-replay.service.ts).

## 2. Complete slice privilege matrix

Three separate identities: `migration-owner`, `runtime`, `admin`. Names are conceptual, not
provisioned PostgreSQL roles. Runtime/admin must not inherit or SET ROLE to the owner or one another.
Neither gets SUPERUSER, CREATEDB, CREATEROLE, BYPASSRLS, replication, object ownership, schema CREATE,
DDL, trigger alteration, session-replication-role changes, grant option or application cleanup rights.
Proposed hardening also denies database CREATE/TEMP and unsafe inherited/PUBLIC privileges; verify
effective privileges rather than assuming NOINHERIT alone prevents SET ROLE through membership.
Use an independently authenticated operator channel for admin; no application endpoint is added.

`S` means SELECT; `I` INSERT; `U(columns)` column UPDATE. All unlisted rights are denied.
Whole-row S below is needed by current Prisma reads/RETURNING; it is not permission to disclose rows.
DB rights alone do not enforce per-worker resource scope. Keep current application authorization.

| Object / capability | migration-owner | runtime | admin | Evidence / limitation |
|---|---|---|---|---|
| Database CONNECT; target schema USAGE | Deployment-time connection and schema ownership | CONNECT, USAGE | CONNECT, USAGE | P explicit CONNECT/ACL policy; T schema USAGE in E1. Revoke inappropriate PUBLIC/inherited rights before testing. |
| Tables, enums, indexes, FKs, trigger functions and triggers | Own/create/alter through reviewed migrations, including migration history | No ownership/DDL | No ownership/DDL | Migrations exist; complete owner/runtime/admin separation is P. Migration ownership does not require a superuser application account. |
| `AuthRecoveryWorkerGrant` | DDL/controlled provisioning capability; never an application connection | S + U(id) solely for row locking; no I or U(revokedAt/version/binding) | S + U(revokedAt), one-way revocation only | T E1. Trigger rejects even permitted-column identity edits. Provisioning is not granted to runtime/admin; a separately approved owner-controlled procedure/operator is still required. |
| `AuthAdmissionControl` | Own; bootstrap/rollout under separate approval | S + U(activeHour, closedThroughHour, updatedAt) | Same narrow rights for existing revoke helper | P corrected deployment proposal. E1 historically supplied the unnecessarily broad U(id); it is not evidence for this narrower proposal. Required existing column updates permit row locking/rollover without U(id). E6 must prove both roles cannot mutate id. No U(enabled, epoch, newReservationsPaused). |
| `AuthAdmissionNamespace` | Own | S + U(closedAt) | S + U(closedAt) for revoke helper's hour rollover | T permissions supplied in E1; boundary-crossing behavior as restricted identities is P. No I/delete/epoch changes. |
| `AuthAdmissionCancellationFence` | Own; preserve evidence | S + I (all defined columns); no U/delete/truncate | No direct table right; proposed redacted audit view only | P full runtime path. Counts, exact lookup and INSERT RETURNING require S. INSERT trigger also locks C. |
| `AuthAdmissionReservation` | Own | S + U(state, cancelledAt, reconciliationPending) | No direct right; proposed redacted audit view only | P full runtime path. Current findUnique/include reads the full row, including authorizationHash; narrow projections would require a separate code change. No reservation creation/consumption/activation rights. |
| `AuthLoginAttempt` | Own | S + U(state, cancelledAt) | No direct right; proposed redacted audit view only | P full runtime path. These updates also satisfy FOR UPDATE; no verification-start or issuance rights. S currently includes claim hash, not raw proof. |
| `AuthSession` | Own | S + U(revokedAt) | No direct right; proposed redacted audit view only | P full runtime path. Current cancellation reads selected identifiers and updateMany revokes only the bound session. No I or session-expiry changes. |
| `ServiceAssertionReplay` | Own | I + S for ORM return projection; no delete/update | No direct right; proposed redacted audit view only | P restricted-role path; real replay functional tests E3 are not full role evidence. Retention/cleanup belongs to a separately reviewed maintenance identity. |
| `_prisma_migrations` | Migration bookkeeping/DDL | S only for readiness | None | P restricted-role readiness. No runtime migration execution. |
| `pg_catalog` metadata, clock/current_setting/set_config | Controlled migration connection | Read metadata needed by readiness; transaction-local lock/statement timeout settings only | Same transaction timeout settings for revoke helper | P complete hardened-environment ACL rehearsal. No pg_monitor/pg_read_all_data/pg_signal_backend membership is proposed. |
| Trigger functions `auth_admission_fence_guard`, `auth_recovery_grant_history` | Own/manage; safe schema/search_path rollout | No ownership/alteration/direct function grant proposed | Same | Invoker functions, not SECURITY DEFINER; callers need underlying table rights. Verify hardened schema, PUBLIC function ACLs and trigger behavior in E6 before deployment. |
| Sequences | Own only if migration introduces one | None | None | Inspected checked-in migrations have no SERIAL/IDENTITY/nextval sequence dependency; IDs are UUIDs/client generated. Re-inventory after schema changes. |
| `Account`, `EmailVerificationToken`, `PasswordResetProof`, `AuthAdmissionCallerQuota` | Own | None | None | Cancellation does not read password hashes, email/reset proofs or quotas. Manual investigation uses separately approved redacted exports/views, not blanket SELECT. |
| Refresh review candidate tables | No production activation through this packet | None | None | Review SQL is not an enabled migration or live runtime permission. |
| All tables: DELETE/TRUNCATE, FK/trigger bypass | Owner technically powerful; operationally prohibited absent reviewed lifecycle | Denied | Denied | T grant negatives E1; fence/history retention E2. Owner compromise is outside runtime ACL protection. |

Admin audit views are **not implemented**. Define allowlisted columns for exact grant/reference,
revocation/fence timestamps and uncertainty, omitting credentials/proof hashes and unrelated accounts.
Until separately reviewed views or an audited export exist, admin has only the direct reads listed above.
Its broad grant-table S is sensitive backend metadata, never browser disclosure permission.
The current admin revoke primitive requires an independently reviewed authority callback; the test
uses a synthetic accepting callback and does not establish operational admin authorization.

### Exact existing tests and missing verification

All E1–E4 names below are `check(...)` groups in
[check-refresh-persistence-review.cjs](../../services/auth/scripts/check-refresh-persistence-review.cjs).

| ID | Exact existing test name | What it proves / does not prove |
|---|---|---|
| E1 | `non-owner runtime locks grant IDs without revocation privilege; separate admin role alone revokes` | Separate LOGIN connections; current_user=session_user; SELECT-only lock fails 42501; U(id) permits real store lock; runtime cannot provision/revoke/version-change/delete/truncate/disable grant triggers; ID edit fails 23514. Admin store revokes; reactivation/version edit denied. Does not execute full runtime cancellation as restricted runtime. |
| E2 | `absent-reservation cancellation persists exact retained scope and rejects delayed or changed-binding admission` | Retained exact fence and late-insert guard. Owner-connected functional evidence, not complete restricted-role ACL proof. |
| E3 | `runtime grant revocation serializes with cancellation in both commit orders, including after the check` | Cooperating C-first writers serialize, including cancellation holding locks after authorization. Not external restore-authority atomicity. |
| E4 | `recovery readiness accepts origin/always triggers and rejects replica-only, disabled and replica-session modes` | O/A trigger + origin checked on that connection; R/D and replica sessions rejected. Not all pool connections, future privileged changes or ACL completeness. |
| E5 | `holds concurrency until underlying timed-out work settles and never retries`; `times out durable replay without dispatching grant lookup or mutation` | [recovery-runtime.service.spec.ts](../../services/auth/src/recovery-runtime/recovery-runtime.service.spec.ts), synthetic dependency/timeout evidence; include parameterized late replay resolve/reject cases. No measured server settlement bound. |

E6 acceptance scope: run the entire private cancellation request using the matrix's restricted
runtime identity against actual migrations, including replay INSERT/RETURNING, absent and consumed
reservations, duplicate fences, capacity exhaustion, hourly rollover, readiness on every pool connection,
stale grants, admin revocation and both commit orders. Verify effective ACLs and all forbidden table,
schema, role, function and parameter operations, including PUBLIC grants/default privileges/role memberships.
Use restricted non-owner admin with real operator authorization doubles explicitly labelled synthetic.
Check schema-qualified resolution, safe search_path and trigger modes on all protected objects, not only
the single trigger currently inspected by readiness. Migration owner must never be used by the request.
Verify neither table-level UPDATE, PUBLIC privileges nor inherited/SET ROLE membership defeats
the column restriction. Both runtime and admin must receive SQLSTATE 42501 for control-ID UPDATE,
while control locking, hour rollover and complete cancellation/revocation paths succeed.
No restricted deployment role is accepted until this succeeds in an approved disposable rehearsal.

Follow-up local evidence, not deployment approval: [Draft PR #292](https://github.com/isuru6106/GigzLK/pull/292)
at `0086deca7a5e79a4a37caac46b2f097f2ef0b728` implements E6. The final local PostgreSQL 17 run
passed 68 groups, including 10 E6 groups, using separate runtime/revoker LOGIN connections. See its
[tested matrix and exact test names](https://github.com/isuru6106/GigzLK/blob/0086deca7a5e79a4a37caac46b2f097f2ef0b728/docs/deployment/auth-recovery-restricted-role-evidence-v1.md).
The T/P matrix above records baseline evidence; the linked follow-up supplies local full-path,
rollover, readiness, effective ACL, control-ID denial and concurrency evidence for its tested scope.
It does not prove a full Auth deployment role, production provisioning, protected restore or measured budgets.

## 3. Freshness and concurrency contract (proposed acceptance boundary)

1. Validate service assertion crypto/issuer/subject/service audience before cancellation locks.
   Consume its replay identity once. Every new HTTP attempt uses a fresh assertion; original admission
   reference and business identity remain fixed. Service audience and `MARKETPLACE` are separate.
2. Read grant discovery data, then open the bounded cancellation transaction. Acquire C first using
   `lockAdmissionControl`; read DB time after waiting and perform namespace rollover if needed.
   A disabled/missing/inconsistent C or rolled-back DB hour denies work.
3. Check original namespace/epoch association, then recheck local restore authority/assertion timing
   and execute `RecoveryGrantStore.requireCurrent` under C. The grant SELECT FOR UPDATE checks exact
   immutable worker/grant ID/version, caller/context/namespace/component, manifest restore epoch,
   issued/expiry/max-age and unrevoked state using PostgreSQL `clock_timestamp()`.
   The grant row lock G is retained until transaction end. A further local restore/deadline check follows.
   This is a series of under-lock observations, not one external-DB atomic snapshot or physical commit check.
4. Only then inspect/create the retained fence and lock/update the original attempt/session/reservation.
   Order is C -> G -> fence/attempt/session work (plus FK/index waits); reservation is read under C.
   Cooperating reservation/issuance/cancellation and grant-revocation writers must acquire C first.
5. Revoker wins C: cancellation waits, then sees revoked state and denies. Cancellation wins C:
   revoker waits through cancellation commit/rollback; a later revocation does not retroactively undo
   the committed cancellation. Expiry can occur after the authorization statement. This policy accepts
   that point-in-time boundary only as a **proposal requiring Members 2/4 agreement**, not approval here.
6. Scope epoch is the original admission namespace epoch; restore epoch is independently gated.
   Recovery can legitimately address retained historical namespaces: it must not substitute the current
   namespace or operation. Grant ID/version and associations must still match exactly after waits.
7. External disable/epoch changes after the last local check are NOT fenced through COMMIT by present
   code. No network call is allowed under these locks. Stronger restore coordination requires section 5.
8. Success follows confirmed transaction acknowledgement only. Timeout/disconnect/uncertain commit,
   missing/denied/unavailable evidence preserve the original reference and pending recovery. They do
   not permit another login attempt, verification or replacement operation. Auth success says nothing
   about BFF disabling, browser delivery or session retirement.

## 4. Isolated measurement plan and proposed numeric starting values

These are **unmeasured experiment inputs**, not defaults, accepted capacity or permission to activate.
Use only a disposable PostgreSQL harness with synthetic authority and no real grants/browser traffic.
Production values remain unset. Existing test fixture values (15s overall, 3s transaction, 1s statement,
0.5s lock, 2 in-flight) are synthetic too; they are not measurement evidence.

| Setting | Proposed first experiment | Reason / measurement required |
|---|---|---|
| Replicas / `maxInFlight` | 2 replicas, 1 per replica; aggregate at most 2 recovery requests | C globally serializes mutation. Test admission at both replicas; process limits do not bound unrelated workloads or receipt before admission. |
| DB pools | Existing max 5 per replica; at most 10 configured connections across these 2 instances | Reserve separate measured capacity for admin, harness and all other Auth workloads; not a dedicated recovery reservation. |
| `bodyBytes` | 4096 | Existing raw-parser hard ceiling; test smaller configured limit independently. |
| `maxWaitMs` / `lockMs` | 250 / 250 | Bound pool acquisition in interactive tx and lock contention; measure actual driver interactions. |
| `statementMs` / `transactionMs` | 750 / 1500 | Below inherited 2000ms query/statement timeout; measure rollback settlement, including multi-statement transaction exhaustion. |
| Replay deadline | Existing fixed 2000 | Cannot be changed by manifest; preserve slot until actual replay settles after timeout. |
| `overallMs` | 8000 | Parser minimum is 2000 + 2*(250+1500) = 5500; 2500ms extra response/processing allowance. Not proof of a hard settlement bound. |
| `maxGrantAgeMs` | 30000 | Experiment-only current grant age ceiling; grant expiry must independently pass. Fresh assertion per request; existing assertion limits remain 60s lifetime / 65s age / 5s leeway. |
| `fenceGlobal` / `fencePerCaller` | 1000 / 100 | Small synthetic caps to exercise denial; retained evidence never auto-deleted at capacity. Measure bytes/index/WAL before allocating real headroom. |
| BFF adapter timeout | 11000ms | Proposed allocation 1000 + 8000 + 2000ms, detailed below. The current adapter enforces only the encompassing deadline, not three independent phase budgets. |
| Private ingress experiment | Total header/body receipt <=1000ms each; upstream connect <=1000ms; total upstream interval <=10000ms | Proposed harness/proxy bounds, not existing deployed settings. Bound TLS handshake/socket separately (1000ms initial target). Inactivity timers alone do not enforce total deadlines. |
| Outer worker observation deadline | 15000ms | Leaves 4000ms after adapter timeout for observing settlement; expiry of this observation must NOT release a still-running slot or create replacement work. |
| Settlement target | p99 <=1000ms after error; observe for at least 4000ms | A measurement target, not a guaranteed cancellation/rollback deadline. If work remains pending, retain capacity, report failure and investigate. |

Record monotonic request/admission, pool acquisition, C/G wait, statement, commit acknowledgement,
response timeout, underlying promise settlement and slot-release times. Count every pending operation
even after client timeout. Capture pg_blocking_pids/pg_locks, active connections, CPU/RSS, table+index
bytes, WAL delta and retained replay/grant/fence rows; report p50/p95/p99/max and errors, not just means.
Use 1000 sequential successes, 1000 competing two-replica requests and at least 100 samples each of
lock contention, replay timeout/late resolve/reject, client disconnect, uncertain commit and revocation.
No throughput claim until measured. Fresh synthetic fixtures/reset of the entire disposable database
are needed between trials; never delete retained evidence in a shared environment to make space.

Accept only if aggregate in-flight <=2, pool bounds hold, no timed-out pending operation releases its
slot early, no duplicate business mutation occurs, and matching-fence reconfirmation works at capacity.
Publish raw sanitized samples, machine/DB versions, workload, row sizes and replica count. A target
miss blocks adopting the numbers; it does not justify silently raising limits. Owners: Member 2 harness,
Member 4 deployment/DB allocation/ingress, Member 1 caller/signing and durable worker measurements.

### Proposed adapter phase accounting (not an accepted/enforced allocation)

At PR #289 `8270f41`, `createAdmissionCancellationAdapter` starts one timeout immediately before
`work()`: that deadline includes asynchronous assertion signing, fetch and complete response parsing.
It does not expose DNS/connect/TLS phase timers. Auth's `overallMs` starts after body receipt.
The 11000ms total is an experimental ceiling, not permission to spend another 1000ms outside it.

Proposed **sequential accounting**, subject to Member 1/4 review:

| Phase | Start -> end | Included work |
|---|---|---|
| A: <=1000ms | Adapter work starts -> Auth receives the full request body | Signing, DNS, connect/TLS negotiation, request transmission and server body receipt. A 1000ms connection limit is a sub-limit of A, not an extra allowance. |
| B: <=8000ms | Auth receives body / enters application -> application produces confirmed result or safe error | Auth processing including admission, replay, DB acquisition/locks/mutation/acknowledgement. Actual application timing must be correlated; the client cannot observe both boundaries directly. |
| C: <=2000ms | Application finishes -> adapter has fully received, parsed and validated response | Response emission/network/body receipt and validation; not another transaction, retry or signing phase. |

Client/server work can physically overlap (e.g. transport buffering); the table allocates elapsed
time once and does not imply independently observable phase timers exist. Earliest deadline wins:
the 11000ms adapter deadline, Auth overall/sub-deadlines or ingress/worker bounds. Unused time in
one phase does not extend assertions, grants or permits. Current fetch/signing injection cannot
enforce A/B/C independently. Smallest proposed correction is instrumented signer/transport and
server timestamps plus bounded phase enforcement in an explicitly reviewed accepting adapter;
until that exists, label only the total as enforced and phase values as measurement targets.
Abort/timeout is unconfirmed, not proof of remote rollback. Preserve original scope and durable
pending work through underlying settlement. No automatic retry; later authorized reconciliation
uses the same business identity and a fresh assertion.

## 5. Non-activating external restore adapter design

Existing executable stub remains [RecoveryRestoreAuthority](../../services/auth/src/recovery-runtime/recovery-store.ts):
every `assertCurrent(epoch)` throws AUTH_UNAVAILABLE. Do not replace it with a manifest/DB epoch check.
This document adds no accepting provider or DI registration.

Proposed typed boundary, **design only, not a wire or implemented interface**:

```ts
type RestoreAdmission = Readonly<{
  authorityId: string; environmentId: string; databaseIncarnation: string;
  epoch: string; revision: bigint; permitId: string;
  notAfterMonotonicMs: number;
}>;
interface IndependentRestoreFence {
  // No network, bounded local execution; immutable permit or deny.
  // Source state is independently authenticated and rollback protected.
  assertCurrent(expectedEpoch: string): RestoreAdmission;
  // Proposed lifecycle integration; not provided by today's assertCurrent stub.
  enterTransaction(permit: RestoreAdmission): void;
  settleTransaction(permit: RestoreAdmission): void;
}
```

The independent owner is **not designated**. Members 4/2/1 must designate an operator outside the Auth/BFF
restore domain. Authority identity, signature/key rotation, maximum local execution (initial target <=5ms),
permit lifetime (initial experiment <=1000ms), stream freshness and disconnected behavior require review.
Never renew a permit from restored DB data. Cold start, unknown revision/incarnation, expired permit,
untrusted signature, rollback or unreachable authority denies admission. Local caches cannot self-renew.
An interface plus a signed permit alone is insufficient to guarantee commit fencing.

Required restore protocol before an accepting adapter can exist:

1. Independently transition environment to QUIESCING with monotonic revision. Fence ingress, stop
   admission and workers across **all** replicas; prevent new application DB connections independently
   of restored state. Invalidate outstanding permits and identify all open transactions.
2. Drain or terminate old connections and confirm all old transactions have settled before restore.
   A coordinator must prove every participant stopped; absent/partitioned acknowledgements keep the
   environment denied. Today's local gate cannot provide this distributed guarantee.
3. Restore offline. Advance externally protected database incarnation/restore epoch without rollback.
   Treat all restored grant/session/admission and BFF context state as potentially stale. Fence old
   credentials/contexts at every accepting receiver; cancellation-only Auth gating is insufficient.
4. Reconcile original references against independently retained revocation/cancellation evidence or
   terminally invalidate pre-restore scope under a reviewed policy. Never regenerate an attempt from
   missing lookup. Preserve unresolved identities; fence evidence cannot be silently discarded.
5. Revalidate migrations, complete writer/role rollout, triggers and origin settings on every connection,
   fresh grants and BFF custody state. Resume only with explicit environment approval and new authority
   permits; old snapshots, manifests, keys or operator DB rows cannot authorize their own resumption.

Transaction lifecycle/connection fencing must bridge check-to-commit; merely calling assertCurrent
again before COMMIT still races an external transition. If distributed quiescing cannot be proved,
keep denying. Existing under-lock local revocation semantics remain distinct from this stronger protocol.

### Permit expiry vs transaction duration (unresolved acceptance blocker)

The <=1000ms permit and 1500ms transaction numbers are experiment proposals, not compatible
authorization guarantees by themselves. Transaction timeout is not permit validity. Today's
production stub denies everything; it has no permit, final-mutation or disclosure validation.
The runtime checks a synthetic/local epoch before admission and after waits around grant validation,
but not at every later mutation, physical COMMIT or HTTP disclosure. No such coverage is claimed.

| Expiry point | Proposed behavior; not implemented by the current stub |
|---|---|
| Before admission | Deny without dispatch; no expired permit can start work. |
| During a lock wait | Revalidate after waiting; reject/roll back if expired. Never silently renew under locks. |
| Before final state-changing statement | Check current permit eligibility immediately before that statement; deny/roll back if expired. Current runtime lacks this permit-aware hook. |
| After final mutation, before physical commit | A precommit local check cannot prove physical commit-before-expiry. If expiry is observed before commit submission, roll back. If COMMIT is submitted or outcome is uncertain, preserve original identity as unconfirmed; do not claim rollback. Stronger external fencing/transaction settlement coordination remains required. |
| After commit, before response delivery | A committed mutation remains committed. Proposed response-disclosure gate must withhold success if authority has expired; report recovery pending, then reconcile original scope with fresh independently authorized disclosure/cancellation authority. No new attempt or credential replay. |

Do not automatically extend a permit to 1500ms or treat 1500ms as authorized work. Options requiring
joint review are a shorter transaction/remaining-lifetime admission margin with a proven settlement
fence, or a separately defined enter/settle protocol whose authority explicitly covers in-flight
transactions during quiescing. Neither makes the current code enforce physical commit-before-expiry.
Until that design is accepted and tested, restore runtime activation remains blocked.

Required future non-activating tests: stale signed snapshot; restored lower revision; old incarnation;
expired/missing permit; unavailable authority; epoch transition during C wait and after final check;
partitioned replica refusing quiescence; late transaction during restore; revoked-grant/cancelled-scope
snapshot resurrection; BFF stale-worker installation; crash during reconciliation/resume. Demonstrate
default provider still denies and no synthetic provider is imported into AppModule. None of these
design-specific tests or accepting adapters is claimed implemented by this packet.

## 6. Ready-to-share update

> Members 1 and 4: Auth's recovery review packet now separates the existing grant-role tests from the
> proposed full cancellation privilege matrix. Draft #292 now supplies 68 passing local PostgreSQL
> groups, including 10 E6 groups under separate restricted runtime/revoker logins. Migration-owner,
> runtime and bounded admin remain distinct; runtime cannot provision
> or revoke grants. The freshness proposal is an under-lock authorization boundary, not commit-time
> expiry or external-revocation atomicity. Concrete disposable-harness budgets and measurements are
> specified, but unmeasured and unapproved. Restore design requires an independent owner, protected
> incarnation/revision, quiescing and receiver/BFF reconciliation; no accepting implementation exists.
> PR #289 was source-reviewed at 8270f41; its transport/custody tests remain synthetic. All isolated and
> production activation gates stay locked. Next dependencies: review the E6 full-path evidence
> (Members 2/4), actual BFF custody/joint failure evidence (Member 1), and deployment/restore ownership,
> measured budgets and explicit environment approval (Member 4 with Members 1/2).
