# Observed verification - 9 December 2026

Feature: `feat/member4-jnp-cancel-01-wiring`, based on
`eaae90f6b8f57d72ecf5b65737b7065daf1e0476`, following reviewed Member 4 parent
`bad09fe1f79f30557f0156c3c57b20b26becf886` in Draft PR #295.
This increment binds the Auth SQL-driver budget/disclosure contract; it is not activation.

## Exact dependency composition

New worktree: `build/member4-jnp-driver-verification`, branch
`test/member4-jnp-driver-verification`, HEAD `bad09fe` with an uncommitted no-commit
merge of #293 `ad42596dff7b86d4d97210e88f120e3ced5d6943` and #294
`f1eead3c2885d3de4c23c821f81e194572a63f0f`. Member 4 files are a separate overlay.
No dependency implementation is copied or committed into Member 4's feature branch.
All pre-existing worktrees, root edits/index, original stashes and unrelated files
are preserved. The verification worktree is new; earlier verification worktrees
remain untouched.

## Executed checks

Commands below run from the experiment directory unless an owner directory is named.
All test results have zero failures and zero skips.

| Command | Observed result |
|---|---|
| `npm test` | 33 unit tests passed |
| `npm run test:dependencies` | 11 actual-export compatibility tests passed |
| `npm run test:postgres -- --dependencies` | 12 foundational real-PostgreSQL tests passed |
| `npm run test:combined` | 12 foundational + 8 actual combined-domain tests passed (20 total, not 20 additional cases) |
| `npm run typecheck` / `npm run lint` | Pass in feature and combined experiment |
| Auth: `npm run build` | Pass after Prisma generation |
| Auth: `npm test -- --runInBand` | 59 suites / 879 tests passed |
| Auth: `npm run test:e2e -- --runInBand` | 9 suites / 86 tests passed |
| Marketplace: `npm run test:bff` | 85 tests passed |
| Marketplace: `npm run typecheck` / `npm run lint` | Pass |
| `npm ls --depth=0` | Pass; no invalid/missing dependencies |
| `git diff --check` / `git diff --cached --check` | Pass |

Auth generation used a synthetic build-only loopback URL on port 1. Actual unchanged
Auth migrations were deployed ONLY to the fresh runner-owned application database,
as the separate migration owner. Runtime pools never received those credentials.
Initial combined setup attempts failed due to migration/fixture ordering (exit 1)
and inconsistent synthetic reservation deadlines (23514). The setup order and
fixture timestamps were corrected; no migration/constraint or quality gate was
weakened, and neither failed attempt is counted as passing.

The final combined run stopped its cluster and retained its data and external SQLite
files in OS temp directory `gigzlk-jnp-cancel-01-n0aDm5`; earlier failed/successful
owned resources are also retained. No keys, credentials, databases or generated
reports are committed. No old uncertain store was migrated/reset/deleted.

## Binding and combined evidence

- `authRemainingMs(context)` resolves the exact entered ticket, checks current local
  authority, and returns the positive minimum of phase, permit-minus-margin,
  transaction ceiling and captured initial horizon. It never creates/renews permits.
  Unit tests cover pre-entry denial, each limiting term, equality, wrong ownership,
  later-phase non-extension, known settlement and uncertain-outcome denial.
- `bindAuthLifecycle` exposes this as immutable `executionBudget.remainingMs()`;
  `authAttachment` passes it DIRECTLY to `createRecoveryDriverExecutor`, together
  with `afterCommit: binding.afterCommit` and the receiver's original deadline.
  Each invocation owns its lifecycle/getter/receipt; there is no shared current slot.
- Eight combined cases execute actual restricted BFF custody preflight, real RS256
  validation/replay/current-grant checks, Auth cancellation and associated-session
  revocation through the native SQL driver, and exact conditional BFF completion.
  They cover immediate pre-SQL-COMMIT expiry with confirmed rollback, lost ACK,
  known late commit, denied disclosure, independently authenticated control-first
  revocation, pending ACK and concurrent ownership over a shared driver pool/fence.
- Lost ACK retains the SQLite guard AND Auth receiver capacity. Wrong proof cannot
  reconcile it. Fresh exact-ticket fixture-operator proof records known settlement
  without replaying mutation; neither Auth nor BFF private quarantine counters are
  reset. Known commit is never reclassified as rollback after disclosure failure.
- The observed combined pool inventory has configured maximum 10 (discovery/replay 5,
  driver 2, BFF 1, revoker 1, provisioner 1), with 7 connections sampled in the final
  combined run. Per-executor Prisma wrappers add no pool. These are one-process
  experiment values, not measured cluster/replica capacity or production budgets.
- P2 V2 stable identity, cross-stage takeover denial, exact historical ownership,
  independent BFF/worker registration checks and read-only legacy-store rejection
  remain covered. Distinct synthetic worker/BFF audiences are retained.

## Review observations and limits

1. ad42596 intercepts actual native SQL COMMIT submission, with the lifecycle check
   directly before dispatch; only validated command ACKs settle the ticket. The
   combined event trace confirms that boundary. The unavoidable check-to-physical-
   commit interval is NOT atomic clock-expiry enforcement; the external in-flight
   guard remains necessary through uncertain settlement.
2. Auth requires an instance of its own pg.Pool class. `RecoveryDriverPool` is exported
   from Auth's package instance and used explicitly; a pool-shaped object or a
   different installation's class may fail closed. Discovery/driver pools are
   separately inventoried; a per-executor wrapper is not counted again.
3. Attached in-transaction permission denial projects to 503 AUTH_UNAVAILABLE.
   The revoked-grant case verifies actual rollback and no BFF completion; Member 2
   should confirm this error-classification choice. Normal wire fields are unchanged.
4. Owner/phase clocks, in-process transport and receiver markers, independent operator
   and disclosure authority, and ACK/clock faults are synthetic. Signing/verification,
   PostgreSQL transactions/constraints/roles and SQLite durability are real. The
   controlled fault fixture sees the actual ACK before dropping it; that ground truth
   is not a production reconciliation oracle. The 100 ms margin is not measured.
5. The independent production restore owner/source, rollback protection, deployment
   budgets, distributed receiver correlation, ingress/TLS/browser/live acceptance and
   all-writer restore fencing remain separate. Legacy BFF pool/statement bounds are
   not made phase-aware by these callbacks. No automated quarantine recovery exists.
6. `domainAttachmentReady` remains FALSE pending Members 1 and 2's review of this
   revision and joint evidence. Normal BFF runtime, controller attachment selection
   and production RecoveryRestoreAuthority remain default-denying. No production
   grants/keys, environment activation, refresh, cleanup, retirement, merge or deployment is authorized.

The original Docker-owning Auth E6 harness was not run (Docker unavailable); the new
embedded PostgreSQL composition applies the unchanged Auth migrations to its own
fresh schema and exercises the actual attached cancellation path. No unavailable
check is described as passing. Prior increment counts are not substituted for the
current results above.
