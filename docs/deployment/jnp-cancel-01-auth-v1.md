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
