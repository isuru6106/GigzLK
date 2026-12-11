## Current attachment audit — 11 December 2026

#303 is merged at `88401ebe0af615fc849206ff32a3e44d26505cd8`. See [ATTACHMENT-AUDIT.md](ATTACHMENT-AUDIT.md) for current revisions, fixes and exact suite results. Only the explicitly preinitialized owned disposable verification profile can report attachment readiness; environment activation and all normal/production providers remain denied. Cold-start timing, protected authority and deployment contracts remain unresolved; final review stays Draft. Older evidence below is historical.

# JNP-CANCEL-01 disposable wiring — not activation

The next isolated increment is documented in [DOMAIN-PERSISTENCE.md](DOMAIN-PERSISTENCE.md):
PostgreSQL journal/recovery, real clock and native HTTPS components. It preserves
all default-deny gates and explicitly identifies missing async lifecycle, receipt
writer and protected-authority contracts. Historical fixture evidence below does
not establish that new persistent components are attached to live domain services.

This additive Member 4 increment starts at `eaae90f6b8f57d72ecf5b65737b7065daf1e0476`.
Its dependency inspection/composition uses:

- Member 2 #293 `062aee6e9f2d95d592510a596813e05a62b8fac6`, parent `ad42596`.
- Member 1 #294 `f1eead3c2885d3de4c23c821f81e194572a63f0f`, parent `df19e205`.

`loadMemberHooks` consumes the compiled #293 `bindRecoveryLifecycle`,
`createRecoveryDriverExecutor`, Auth-owned `pg.Pool` class and the #294
`PostgresAdmissionCustody` re-export alongside the existing coordinator/profile/
inventory exports. `lifecycle-adapters.mjs` supplies the exact structural
`RecoveryLifecyclePort` and `CustodyTransactionLifecycle` interfaces, without
copying their implementations. The actual Auth SQL-driver boundary is now bound
and exercised in the disposable combined suite. `domainAttachmentReady` remains
false until Members 1 and 2 review this revision and its combined evidence. Both normal
runtime providers remain untouched and default-denying. No new wire fields exist.

## Exported lifecycle bindings

| Dependency hook | Member 4 binding |
|---|---|
| Auth port `enterTransaction(context)` / BFF provider `enterTransaction(context)` | Admission checks, at most 1000 ms permit, permit-minus-margin execution budget, then durable entry BEFORE pool acquisition/BEGIN. |
| Auth `validate(...,'AFTER_ROW_LOCK')` / BFF `afterRowLock()` | Recheck current authority, phase, original ticket and elapsed permit budget. |
| Auth `validate(...,'BEFORE_FINAL_MUTATION')` / BFF `beforeFinalMutation()` | Same checks immediately before the domain's final-write call sites. |
| Auth `validate(...,'BEFORE_COMMIT')` / BFF `beforeCommit()` | Same checks, then mark possible submission, directly before native SQL COMMIT in their actual driver paths. |
| `settleTransaction` | Persist exact authoritative COMMIT/ROLLBACK result even if permit expired afterward. Reject rollback settlement following possible COMMIT submission. BFF `NOT_STARTED` maps to rollback/no-BEGIN evidence with a distinct evidence ID. |
| `uncertain` | Preserve the exact entry, operation identity and capacity; never clear on timeout/disconnect/elapsed observation. |
| BFF `afterCommit` / composition `afterCommit` for bound Auth lifecycle | Require known commit plus current permit/phase/independent disclosure authority. The Auth port has no disclosure method; this composition callback is an explicit additional post-settlement step, not an invented wire contract. |
| Auth `reconcileTransaction` / provider `reconcileRetained` | Fresh independently authorized exact-entry lookup outside application locks; durably persist authoritative settlement. Never replay an uncertain mutation. |

The composition exposes `lifecycleAdapters(phase, authority)` and
`bindAuthLifecycle(grant, phase, authority)`. All three synchronous-current/disclosure
and asynchronous reconciliation authority callbacks are mandatory; no accepting
callback is supplied by default. Async/promise-returning current/disclosure checks
are rejected rather than treated as local authorization. Tests supply explicitly
synthetic callbacks.
Repeated BFF read transactions and fixture calls receive distinct transaction
invocations. Their original business binding/job/fence and stable per-stage operation
identity do not change. Auth's purpose-separated operation key is different from
the BFF operation ID. Both are associated atomically in the external journal with
the allowlisted original claim, exact Auth grant metadata and invocation ownership.
This non-secret association survives reconstruction for fresh-operator reconciliation.

## Auth SQL-driver binding and review (062aee6)

`bindAuthLifecycle` now returns `executionBudget.remainingMs()` in addition to the
bound lifecycle and `afterCommit`. The getter is lazy: before entry it denies;
after entry it queries ONLY that context's ticket and returns the current positive
minimum of phase remaining, permit remaining minus settlement margin, transaction
ceiling and the original captured entry horizon. It never issues a new permit,
resets a clock or borrows a later phase. Known-COMMIT settlement does not invalidate
the getter; post-settlement checks still deny expired/revoked disclosure. Unknown
settlement supplies no authority to resume work.

`authAttachment(phase, driverOptions, authority)` binds the actual #293 factory
with `executionBudget: binding.executionBudget` and `afterCommit: binding.afterCommit`.
Its trusted `attachment.bind(authorization, receiverDeadline)` is supplied explicitly
as the fifth in-process argument to RecoveryRuntimeService.execute. The original
receiver deadline and exact admitted Auth reference/grant are preserved; no body,
header, wire schema or environment variable selects an attachment. Each executor
gets private invocation ownership, not a shared current-request slot.

Review observations:

- The adapter intercepts native PoolClient SQL submission, rechecks immediately before
  COMMIT with no intervening await, and records only actual command acknowledgements.
  Known late commit remains committed; lost ACK retains the entry and receiver slot.
- 062aee6 moves the final budget / independent disclosure / budget checks AFTER
  pending driver work, Prisma disconnect, further pending work and connection
  release, without changing the exported factory or Member 4 port signatures.
  There is no awaited cleanup between the final disclosure barrier and returning
  the result. The separately persisted SQL acknowledgement is never rewritten by
  expiry/revocation during cleanup. No new blocking code finding was identified
  in that focused change; this is not a production activation approval.
- The factory requires `pool instanceof` its own Auth `pg.Pool` class. The loader
  exports `RecoveryDriverPool` from that exact package instance. A structurally
  similar pool from a separate node_modules installation is insufficient.
- Attached transaction errors, including current-grant denial inside the transaction,
  project to 503 AUTH_UNAVAILABLE. The combined revoked-grant case verifies rollback
  and no BFF completion; Member 2 should confirm this classification is intended.
- This is a trusted cancellation executor, not an arbitrary-SQL sandbox. There
  remains a check-to-physical-commit interval; the independent in-flight fence
  blocks restore until acknowledged/authoritatively reconciled settlement.
- Neither Auth nor BFF local quarantine has an automatic recovery/reset API.
  External reconciliation does not mutate private capacity counters.

The combined suite includes two cleanup-barrier regressions. They sequentially
intercept the actual driver Prisma client's `$disconnect`, await its native cleanup
and hold its continuation (never the discovery/revoker clients). The test restores
the prototype in `finally` and runs in its own disposable test process. While held,
the real COMMIT is already acknowledged and the exact SQLite journal entry is
`SETTLED/COMMIT_CONFIRMED`; the disclosure callback has not run and BFF remains pending.
The owner clock is then advanced past its permit budget, or the independent test
disclosure authority is revoked, before releasing cleanup. Final Auth 503 and BFF
recovery-pending are required, with no rollback, second COMMIT, replacement invocation,
automatic reconciliation or altered historical ownership/evidence. A known ACK
does NOT require an invented uncertain entry. The existing lost-ACK test separately
requires an unresolved durable guard/capacity UNTIL fresh explicit reconciliation.
These tests prove the committed-versus-disclosure boundary under synthetic authority,
not a deployment cleanup deadline or atomic external-revocation guarantee.

The adapter captures the initial minimum of transaction ceiling, phase and
permit-minus-margin; later phase changes cannot restart it. It does not shorten
the BFF driver's pool/statement limits by itself. Auth now uses the actual SQL
boundary adapter, never callback return as COMMIT proof. BFF SQL lease predicates remain independent checks;
callbacks do not establish lease validity at physical commit. A lost COMMIT retains
both the external entry and BFF local quarantine. Exact reconciliation can release
the external fence; #294 exposes no local quarantine recovery API, so its local slot
remains held pending separate reviewed capacity recovery. No private counter is reset.

## Fence and trust boundary

`ExperimentFence` journals non-secret operation/invocation/fencing identity,
permit ID, epoch, state and settlement evidence ID in SQLite outside the fixture
application PostgreSQL directory. `BEGIN IMMEDIATE` serializes transaction entry
and authority transition across store instances/processes. At most two unresolved
entries are admitted across those instances. A restore transition requires no
unresolved entries and a never-used next epoch. SQLite contention denies immediately;
there is no network call while application row locks are held.

An active or uncertain entry survives reconstruction and blocks transition. A
reconstructed process cannot reuse old monotonic permits or live entry capabilities.
Exact-entry reconciliation invokes an explicitly supplied test-operator callback;
only authoritative fixture lookup may return settlement evidence. Repeated identical
settlement is safe; mismatched identities/evidence fail. Timeout, lease expiry,
disconnect, elapsed observation and process restart never settle entries.

**This is not independently administered, rollback-protected production authority.**
The host operator owns both files; deleting/restoring the SQLite file can defeat
its history. Losing/corrupting it must prevent resumption, never trigger an automatic
rebuild as proof of safety. A missing file is bootstrap authority ONLY in a newly
created disposable fixture. No deployed adapter or automatic resume exists.
Production needs a separately protected owner/source of truth, authentication,
anti-rollback incarnation storage and restore quiescence/reconciliation protocol.
The supplied callback is trusted test authority, not a cryptographic proof.

## Permit and transaction executor

`protectedTransaction` runs fixture SQL only; it does not duplicate Auth cancellation
or BFF custody logic. It enters the durable fence before acquiring a connection or
starting a transaction. Permits last at most 1000 ms; effective execution is
`min(1500, phase remaining, permit remaining - settlement margin)`, with one elapsed
deadline spanning acquisition and nested statements. Non-positive/equal deadlines deny.
Margin is explicit; fixture values of 100 ms are synthetic, not measured approval.

Callbacks must invoke `afterRowLock` and `beforeFinalMutation`; the executor also
checks before/after each fixture query and immediately before COMMIT submission.
Per-statement SQL limits are positive and bounded by remaining execution, with
750 ms statement/250 ms lock ceilings. These checks do not prove physical commit
before wall-clock expiry. A real commit can cross the final check: known late
commit is recorded committed while timely success is withheld. Submitted COMMIT
without acknowledgement is uncertain; a later ROLLBACK cannot prove it did not
commit. Only confirmed rollback or authoritative same-operation settlement releases
the fence. The fixture does not retry mutations under a new identity.

The executor has no claim to a hard acquisition/rollback settlement deadline. A
pending underlying operation retains its durable entry and capacity. Driver abort,
destroy, promise rejection and socket closure are not database settlement proofs.

## Test-only composition and deadlines

`composition.mjs` dynamically consumes dependency exports in place. It requires
`experiment: 'JNP-CANCEL-01'`, `disposableVerification: true`, `activation: false`,
an explicit margin, claim and fixture authority. No normal app imports it. It
starts Member 1's coordinator before preflight and preserves the frozen business
claim with a new invocation identity. Operation keys use a digest of the binding
plus fixture stage, not credentials.

### P2 identity and independent audience corrections

`identity.mjs` derives `JNP-BINDING-V2` business identity with purpose-separated
SHA-256 over canonical, allowlisted **immutable AdmissionBinding fields** from
#294: callerIssuer, serviceAudience, application, contextBinding, operationId,
bffEpoch, selectionGeneration, operationFence and the original admission's
namespaceId/epoch/attemptComponent. `operationFence` and `selectionGeneration`
are persisted original-operation fields; they are NOT the changing worker
`Claim.fence`. Job ID, worker lease/fence, grant and invocation do not enter the
stable business hash. Their exact historical values remain in ticket ownership.

SQLite now guards the stable business key across ALL unresolved stages/domains,
in the same serialized transaction as entry; the existing operation guard is also
preserved. A new worker or lease cannot bypass an earlier active/uncertain read by
entering `complete` under a different stage key. Confirmed settlement removes that
guard, permitting the next operation only when its existing contract authorization
and SQL lease/fence predicates also pass. Historical rows/associations are never
rebound. Retained reconciliation requires the exact original job/worker fence,
invocation, scope and entry plus fresh independent operator proof; a newer worker
must not reconcile an old ticket by substituting its new lease. A fresh operator
can reconstruct the historical owner from the retained metadata without reusing
expired invocation/grant authority.

The composition requires an explicit server-only `audiencePolicy`, snapshotted
before asynchronous invocation work. It has two independent paths:

| Path | Trusted expectation and membership source |
|---|---|
| `audiencePolicy.bff.expectedAudience` | Match original `bffBinding.serviceAudience`, plus a matching `callerIssuer/serviceAudience` in `audiencePolicy.bff.registrations` (Member 1's original BFF registration metadata). |
| `audiencePolicy.recoveryWorker.expectedAudience` | Match `workerGrant.serviceAudience`, plus matching issuer/subject/audience/grantIssuer in `audiencePolicy.recoveryWorker.registrations` (Member 2's RecoveryRegistration metadata). Require existing POST path, CANCEL_LOGIN, EXACT_ADMISSION and INDEPENDENT_WORKER restrictions. |

These expectations must come from independently reviewed server configuration,
never from the claim/grant being checked. Missing/malformed expectations, empty
registries, unregistered audiences/callers/workers, wrong action/version/resource
or a mismatch deny. The two audiences may be different; they are never compared
to each other as an authorization condition. Registry membership does not provision
anything or replace Auth signature/current-grant checks. The tests use only labelled
`test/support/registrations.ts` synthetic snapshots with DISTINCT audiences. No
production registration/key or new environment switch is added.

### Persisted test-state compatibility

New stores record `fence_format=JNP-BINDING-V2`. Opening a pre-format/old-key store
fails closed BEFORE schema/PRAGMA writes, including with bootstrap requested.
There is no silent migration, deletion, rekeying or release of uncertain evidence.
The regression checks that rejected old-file bytes are unchanged.

For an explicit disposable-state replacement: stop only the identified old
experiment; retain its application cluster AND SQLite/WAL evidence together;
reconcile it with its historical owner/previous reviewed tooling where possible.
Create an entirely NEW owned disposable application cluster and authority file
with a new marker/identities. Do not copy old operations into an empty V2 authority
or attach an old application snapshot to it. Old unresolved evidence stays retained;
starting a new empty fixture does not settle or authorize reuse of the old one.
This repository adds no automatic reset/deletion or production migration.

Option 1 sequential targets are 500 preflight + 1000 transport + 6500 Auth +
1000 validation + 1000 completion + 1000 failure/response reserve = **11000 ms**.
Each transaction is nested within the minimum applicable phase/permit budget.
Receiver markers are trusted local synthetic instrumentation, never inferred from
native fetch. Additional 4000 ms is observation only; neither horizon exhaustion
nor zero locally pending promises proves DB settlement. The fence remains decisive.

The full in-process domain path is exercised, but the 500 ms preflight (including
both custody checks), distributed receiver correlation and deployment phase
feasibility are NOT measured/approved. Synthetic owner clocks and trusted local
receiver markers are explicit test inputs. The bridge does not make legacy BFF
pool/statement limits obey budget hints, and no production latency claim is made.

## Disposable PostgreSQL and roles

The runner creates a fresh password-authenticated PostgreSQL 17 cluster on loopback,
with a random port, ownership marker and unique `jnp_auth_<nonce>` / `jnp_bff_<nonce>`
databases. It ignores inherited database connection variables. Credentials are random,
in-memory and unlogged. The stopped data directory is retained outside Git, never
automatically deleted, so unresolved evidence cannot be erased by cleanup.

`jnp_cluster_bootstrap` exists only to create this new cluster's roles/databases.
`jnp_migration_owner` owns setup DDL and closes before runtime verification.
`jnp_provisioning` can insert fixture grant IDs and, only for `test:combined`,
actual disposable Auth worker-grant rows; it cannot inspect/revoke them.
`bff_joint_runtime`, `auth_runtime`, and `auth_revoker` authenticate directly with
separate credentials, without memberships, owner privileges or `SET ROLE` fallback.
Only restricted runtime/revoker/provisioner configuration reaches the test child.

The BFF SQL schema is the existing immutable source applied as migration owner.
Auth tables prefixed `jnp_fixture_` are labelled synthetic SQL fixtures, **not Auth
domain migrations or worker grants**. Combined tests now attach Member 4 to the
actual BFF custody adapter for repeated reads, conditional completion, mutation
denial and COMMIT uncertainty. The `test:combined` extension deploys unchanged Auth
migrations into the EMPTY owned schema before creating fixture tables, seeds
synthetic committed sessions under the control lock, and then closes the migration
connections. Per-case worker grants are freshly inserted by the separate provisioner.
It runs real RS256/replay/current-grant checks, actual Auth cancellation/session
revocation through the SQL driver, and exact conditional BFF completion with the
SQLite fence. Transport, owner clock, operator/disclosure policy and acknowledgement
faults are explicitly synthetic. Browser/TLS/ingress/live integration is not claimed.
The foundational runtime
fixture pools total 5 connections: Auth 2, BFF 1, revoker 1, provisioner 1. Setup
has 3 one-connection pools, all closed before runtime. Embedded cluster admin calls
are transient setup connections. This is a single-process fixture, not measured
two-replica capacity. Dependency inventory reports every registered runtime pool;
omitted/unregistered pools cannot be discovered automatically.

The combined child separately inventories five real pools: Auth discovery/replay 5,
shared Auth driver 2, BFF 1, revoker 1 and provisioner 1 (configured total 10).
Per-executor Prisma wrappers do not add pools. Actual observed counts are printed
separately; configured maxima and two concurrent in-process service instances do
not establish measured replica/cluster capacity. Revocation uses the existing
control-first RecoveryGrantStore primitive under separate direct LOGIN identity.

## Verification commands and merge ordering

From this directory: `npm ci --ignore-scripts`, `npm run typecheck`, `npm run lint`,
`npm test`, `npm run test:postgres`.

After #293 and #294 are available in a separate composition (or merged first), build
Auth with its repository `npm run build`, then run `npm run test:dependencies` and
`npm run test:postgres -- --dependencies` and `npm run test:combined` here. The latter
runs the 12 foundational cases followed by 10 actual BFF/Auth/fence cases. The script starts/stops only its own
disposable PostgreSQL. No shared service/database, migration or production role is used.

Member 4's feature branch contains only this directory. A separate integration
worktree contains an uncommitted no-commit merge of the exact dependency heads;
dependency implementations are not copied into this feature diff. Merge dependencies
first, review this additive increment and its combined evidence second, before any
separate explicit activation decision. The new verification worktree is
`build/member4-jnp-cleanup-verification`; all earlier worktrees remain untouched.
# Joint listing attachment review

See [JOINT-WIRING.md](JOINT-WIRING.md) for the #300/#302-based PostgreSQL listing
and awaited Auth/BFF settlement adapters, atomic receipts and shared Auth pool.
The former synchronous Auth/SQLite blocker is resolved for the combined flow.
Protected restore, joint review and measured distributed timing remain required;
domain attachment and normal runtime stay disabled.
