# JNP-CANCEL-01 disposable wiring — not activation

This additive Member 4 increment starts at `eaae90f6b8f57d72ecf5b65737b7065daf1e0476`.
Its dependency inspection/composition uses:

- Member 2 #293 `ee2694833501a23ef7f798e63d75744f08bc63e8`, parent `eaae90f`.
- Member 1 #294 `82b364a0b6a24fa955fc201fedce4bdc55e258a1`, parent
  `9b8036f94a5f0e8258deb840ac8faa6122614dcd`, based on `eaae90f`.

Neither dependency exports `enterTransaction`/`settleTransaction`. Member 1 exports
`JnpDeadline`, `PhaseBudget`, `ReceiverHooks`, `JNP_CANCEL_01_PROPOSAL`,
`readPgPool` and `collectPoolInventory`; Member 2 exports receiver-local
`RecoveryDeadline`. Their exact domain transaction wrappers have no final-mutation,
physical COMMIT-submission, or authoritative settlement lifecycle port. Therefore
this increment supplies a **test abstraction**, not a silently accepting replacement
for either domain store. `domainAttachmentReady` is always false. Both normal
runtime providers remain untouched and default-denying. No new wire fields exist.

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

Option 1 sequential targets are 500 preflight + 1000 transport + 6500 Auth +
1000 validation + 1000 completion + 1000 failure/response reserve = **11000 ms**.
Each transaction is nested within the minimum applicable phase/permit budget.
Receiver markers are trusted local synthetic instrumentation, never inferred from
native fetch. Additional 4000 ms is observation only; neither horizon exhaustion
nor zero locally pending promises proves DB settlement. The fence remains decisive.

Missing domain attachment means the 500 ms preflight (including both custody
checks), all receiver boundaries and whole-service budget propagation are **not
verified by this fixture**. The bridge validates the profile and actual dependency
API compatibility; it does not make legacy ports obey budget hints.

## Disposable PostgreSQL and roles

The runner creates a fresh password-authenticated PostgreSQL 17 cluster on loopback,
with a random port, ownership marker and unique `jnp_auth_<nonce>` / `jnp_bff_<nonce>`
databases. It ignores inherited database connection variables. Credentials are random,
in-memory and unlogged. The stopped data directory is retained outside Git, never
automatically deleted, so unresolved evidence cannot be erased by cleanup.

`jnp_cluster_bootstrap` exists only to create this new cluster's roles/databases.
`jnp_migration_owner` owns setup DDL and closes before runtime verification.
`jnp_provisioning` can insert fixture grant IDs only, not inspect/revoke them.
`bff_joint_runtime`, `auth_runtime`, and `auth_revoker` authenticate directly with
separate credentials, without memberships, owner privileges or `SET ROLE` fallback.
Only restricted runtime/revoker/provisioner configuration reaches the test child.

The BFF SQL schema is the existing immutable source applied as migration owner.
Auth tables prefixed `jnp_fixture_` are labelled synthetic SQL fixtures, **not Auth
domain migrations or worker grants**. These permission tests establish direct LOGIN
and fixture SQL boundaries, not the full E6/Auth+BFF cancellation path. Runtime
fixture pools total 5 connections: Auth 2, BFF 1, revoker 1, provisioner 1. Setup
has 3 one-connection pools, all closed before runtime. Embedded cluster admin calls
are transient setup connections. This is a single-process fixture, not measured
two-replica capacity. Dependency inventory reports every registered runtime pool;
omitted/unregistered pools cannot be discovered automatically.

## Verification commands and merge ordering

From this directory: `npm ci --ignore-scripts`, `npm run typecheck`, `npm run lint`,
`npm test`, `npm run test:postgres`.

After #293 and #294 are available in a separate composition (or merged first), build
Auth with its repository `npm run build`, then run `npm run test:dependencies` and
`npm run test:postgres -- --dependencies` here. The script starts/stops only its own
disposable PostgreSQL. No shared service/database, migration or production role is used.

Member 4's feature branch contains only this directory. A separate integration
worktree contains an uncommitted no-commit merge of the exact dependency heads;
dependency implementations are not copied into this feature diff. Merge dependencies
first, review this additive increment second, then agree missing domain hooks and
verify them before any separate explicit activation decision.
