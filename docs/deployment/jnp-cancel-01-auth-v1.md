# JNP-CANCEL-01: Auth receiver increment

Baseline `eaae90f` (merged #291), 8 December 2026. This is a reviewable Auth increment,
not a deployable non-production composition or activation switch. Normal BFF dependencies and
`RecoveryRestoreAuthority` stay default-denying. No wire fields, identities, migrations or
production configuration defaults are added.

Member 2 agrees to Member 4's nominated provisioning/key-custody and independent restore-fence
ownership for the disposable test scope only. Member 1's agreement, implementation review and
explicit environment activation approval remain separate. This is not production authority.

## Implemented receiver behavior

- [RecoveryDeadline](../../services/auth/src/recovery-runtime/recovery-deadline.ts) uses a
  monotonic process clock. Wall-clock rollback cannot extend the request's elapsed-time budget.
  JWT timing and grant-age checks continue to use their existing wall/DB clocks respectively.
- The deadline starts inside `RecoveryRuntimeService.execute` after route/config/restore/capacity
  checks. It includes runtime parsing, proof validation, replay, grant discovery and cancellation.
  Body receipt and controller-level raw-JSON prevalidation precede it; they are not newly measured
  or bounded by this increment. The joint server-boundary instrumentation must account for that.
- Replay retains its 2000ms ceiling, bounded by the receiver's remaining time. Grant discovery
  and cancellation share the same local deadline. No client-provided timestamp or deadline is trusted.
- Pool acquisition and transaction ceilings fit inside the remaining envelope. After acquisition,
  SQL lock/statement timeouts are recomputed from remaining time. Exhaustion denies work rather
  than setting a zero PostgreSQL timeout, which would disable that limit.
- Callback completion and transaction settlement recheck elapsed time. A late committed result
  is unavailable/unconfirmed to the caller; no rollback or new-operation permission is implied.
  Capacity retention through underlying work/replay settlement remains in force; no retry is added.
- The internal revoker may receive an optional trusted local deadline. It remains independently
  authenticated/authorized; no revoker route or provisioner permission is added.

The local deadline is **not** a restore permit. Checks before callback return cannot prove physical
COMMIT-before-expiry, externally fenced quiescing or current authority through response delivery.
Member 4's enter/settle hooks, permit lifetime minus measured settlement margin, protected source
of truth and final-mutation/commit fencing remain required. No network check is introduced under locks.

## Disposable test parameters and evidence

Only the existing container-owning E6 fixture selects these values:

| Parameter | Value |
|---|---:|
| Auth application `overallMs` | 6500ms |
| Pool `maxWaitMs` | 250ms |
| Transaction ceiling | 1500ms |
| Statement / lock ceilings | 750ms / 250ms |
| Per-instance `maxInFlight` | 1 |
| `maxGrantAgeMs` | 30000ms |

All are experimental inputs, not measured capacity. Parser floor remains 5500ms for these settings.
The [restricted-role harness](../../services/auth/scripts/recovery-restricted-role-checks.cjs)
continues to authenticate runtime and revoker on separate LOGIN connections. It tests grants older
than 30s (with unexpired lifetime) are denied, fresh grants work, independent revocation denies
reconfirmation, and both cancellation/revocation commit orders remain serialized.
Additional checks inspect actual PostgreSQL timeout settings after synthetic elapsed acquisition
and verify expired callback work rolls back a real revocation. Synthetic time is not a latency measurement.

Declared pools in this E6 component: runtime Prisma max 5, revoker Prisma max 5, diagnostic pg pools
max 2 per role, plus parent owner Prisma max 5 and owner pg max 8. These configured maxima are not
observed concurrency. They must not be confused with an approved replica-wide connection budget.
The fixture still provisions using its disposable owner: Member 4's separate provisioner and joint
two-replica BFF/Auth composition are not implemented by this PR.

Run `node services/auth/scripts/check-refresh-persistence-review.cjs` from the repository root.
It generates Prisma, builds Auth and starts/stops only its own PostgreSQL 17 container. Existing CI
already runs it. Unit/HTTP regressions run with `npm test -- --runInBand` and
`npm run test:e2e -- --runInBand` from `services/auth`. See the PR for executed results.

Next dependencies: Member 4's reviewed fixture provisioner, protected fence and composition;
Member 1's 11000ms coordinator/phase instrumentation and pool inventory; then joint negative-path,
settlement and capacity evidence and explicit authorization. No live unlock, refresh, browser delivery,
cleanup or retirement is authorized by this increment.

## Proposed lifecycle exports for joint review

Review inputs: #295 `f10fe56bd7accf9c7073b89def8276afd8553f85` and #294
`82b364a0b6a24fa955fc201fedce4bdc55e258a1`. Their profile reduces the reserve to
1000ms: the earlier six allocations with a 2000ms reserve sum to 12000ms, not 11000ms.
This arithmetic correction is not automatic joint acceptance of phase feasibility.
No #295 scripts were run as part of this source review.

[recovery-lifecycle.ts](../../services/auth/src/recovery-runtime/recovery-lifecycle.ts) exports
`RecoveryLifecycleContext`, `RecoveryLifecyclePort`, `RecoverySettlement`, `DenyRecoveryLifecycle`
and `bindRecoveryLifecycle`. The compiled module is `dist/recovery-runtime/recovery-lifecycle.js`.
No normal module imports or selects it. Default entry/validation/settlement/reconciliation deny.

The bound object snapshots the original six-field Auth reference and admitted worker/grant evidence.
Its stable `operationId` hashes the canonical original reference with purpose separation; it is
independent of retry grant/permit identity. `invocationId` and `ownerFence` come from trusted local
composition, never a new request field. This Auth operation key is not the BFF operation ID or
Member 4's BFF-binding/stage hash: the adapter must explicitly retain their exact association.
Identifiers or construction of this object grant no authority.

| Exported method | Required integration point |
|---|---|
| `enterTransaction()` | Persist the exact external ticket BEFORE acquisition/BEGIN. Entry acknowledgement loss keeps the original identity uncertain and forbids re-entry. |
| `afterRowLock()` | Revalidate current permit/phase after an observed lock wait. |
| `beforeFinalMutation()` | Revalidate before each potentially final write, including control-hour/namespace rollover and absent-reservation fence creation. |
| `beforeCommit()` | Validate immediately at the actual SQL COMMIT dispatch boundary, then conservatively mark submission possible. Never call this only at Prisma callback return. |
| `settleTransaction(evidence)` | Record authoritative same-ticket COMMIT/ROLLBACK acknowledgement. After possible COMMIT submission, later ROLLBACK cannot release the ticket. Late known commit is still recorded committed; disclosure needs separate current authority/deadline checks. |
| `uncertain()` | Retain the external ticket; no replacement, expiry-based release or capacity reset. |
| `reconcileTransaction(freshProof)` | Owner-authorized exact-ticket lookup/settlement OUTSIDE application locks. Original admitted evidence is historical metadata, not a requirement to reuse an expired grant; current independent operator authority is supplied separately. Concurrent local reconciliation/settlement callbacks are rejected. |

`AuthAdmissionCancellationService.cancelForRecovery` accepts optional request-bound phase hooks,
checks their context matches all six original fields before DB work, and snapshots their callables.
Actual control/attempt lock boundaries and cancellation writes invoke them. `lockAdmissionControl`
also guards rollover writes. These checks never replace existing current-grant authorization.
The mounted receiver does not automatically attach a lifecycle or claim physical-COMMIT coverage.

**Historical blocker at a3f81b0** (see the [actual-driver follow-up](jnp-cancel-01-auth-driver-v1.md)):
Prisma 7.10.1 callback return precedes engine COMMIT submission.
The pg adapter's `commit()` method itself performs connection cleanup/release; intercepting that
method alone is not the pre-SQL-COMMIT hook either. A reviewed command-boundary executor must invoke
the port immediately before actual COMMIT, inspect authoritative command acknowledgement, retain
uncertainty on transport/driver failures and validate disclosure afterward. A generic rejected promise,
socket closure or a ROLLBACK after unknown COMMIT is not settlement evidence. No such accepting
executor is installed by this PR, and #295 must keep `domainAttachmentReady=false` until it exists.

The lifecycle unit tests use synthetic owner callbacks; PostgreSQL tests prove phase-hook denial
preserves the original fence/control state, including rollover. They do not prove Member 4 fence
durability, a final driver COMMIT hook, implicit FK/index wait fencing or complete domain attachment.
Next coordination: Member 4 maps exact context/tickets into ExperimentFence and reviews the executor
boundary; Member 1 maps the same event semantics into BFF custody; Member 2 must verify the eventual
Prisma/driver attachment with real Auth transactions before enabling a combined test composition.
