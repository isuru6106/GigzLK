# Auth actual SQL-driver boundary — isolated review increment

This extends #293's receiver/lifecycle contract. It exports
[`createRecoveryDriverExecutor`](../../services/auth/src/recovery-runtime/recovery-driver.ts)
from `dist/recovery-runtime/recovery-driver.js`. No normal module selects this factory.
`DatabaseService`, cancellation wire schemas and default-denying `RecoveryRestoreAuthority`
are unchanged. Neither existence of this adapter nor its tests authorize activation.

## Exact boundary and ownership

One executor binds one immutable lifecycle/invocation and one Prisma transaction. It wraps
an explicitly supplied restricted `pg.Pool`, without changing pool/client methods in place.
Every invocation has its own proxy and state; there is no shared current-request slot.
It enters the lifecycle BEFORE acquisition/BEGIN, then verifies the physical connection's
direct LOGIN identity, expected database, lack of elevated flags/memberships/ownership and
schema/database creation/TEMP privileges. It does not provision identities or read credentials.

The executor supplies that pool to PrismaPg. It intercepts the actual PoolClient SQL command,
not Prisma's transaction-callback return or its adapter's connection-release `commit()` method.
It recomputes positive SQL timeout settings before each domain statement and COMMIT, then runs
the current permit check immediately before native `client.query(COMMIT)`, with no intervening
await. Final domain writes/rollover also use the existing resource-bound phase hooks.
After each successful ordinary statement it revalidates the remaining budget and lifecycle;
implicit waits cannot silently authorize a later commit after eligibility expires.

Only a native PostgreSQL `COMMIT` acknowledgement records COMMIT_CONFIRMED. Before possible
submission, acknowledged ROLLBACK or proven no-BEGIN can record rollback/no-start. A COMMIT
returning a ROLLBACK tag is NOT success and remains conservatively unconfirmed. After possible
COMMIT submission, a subsequent ROLLBACK, rejected promise, timeout or destroyed connection
cannot record rollback settlement. Known late COMMIT stays committed even when response is denied.
Settlement write failure also preserves uncertainty. Driver errors are projected as AUTH_UNAVAILABLE;
no SQL, credentials or raw errors become wire fields.

Actual connections are retained until tracked driver work and Prisma cleanup finish. Unknown
connections are destroyed as hygiene, never as proof. The executor is one-shot with no reset API.
For an attached transaction with unconfirmed SQL settlement, the Auth receiver retains its local
in-flight slot too. External reconciliation does not automatically reset that local quarantine;
any recovery API/process-resumption policy needs separate review, just as BFF quarantine does.
Process restart alone is not authority to resume; Member 4's durable guard remains decisive.

## Explicit composition API

`RecoveryRuntimeService.execute(method, target, headers, body, attachment?)` accepts an optional
**trusted in-process** `RecoveryCancellationAttachment`. The normal controller supplies only the
existing four arguments. No body/header/environment flag can select the fifth argument.

`attachment.bind(authorization, receiverDeadline)` runs after real RS256/replay and grant discovery.
It returns a RecoveryDriverExecutor; the receiver compares its exact reference and admitted grant
evidence against the independently validated request before allowing any transaction. The actual
cancellation still rechecks current grant state under C/G locks using the attached transaction.
The executor's lifecycle is passed to known lock/final-write hooks. No authority check is replaced.

Factory inputs:

| Input | Owner / rule |
|---|---|
| `pool`, `expectedRole`, `expectedDatabase` | Reviewed restricted Auth runtime pool and exact fixture metadata; no SET ROLE fallback. |
| `config` | Existing validated RecoveryConfig; no new defaults. |
| `lifecycle` | Bound original Auth context/ticket from the independent composition. |
| `receiverDeadline` | The receiver's original monotonic deadline supplied to bind; do not restart it. |
| `executionBudget.remainingMs()` | Synchronous owner getter for current min(phase, permit minus margin, initial transaction horizon). Called AFTER lifecycle entry creates the permit, then repeatedly through work and disclosure; it must not renew or extend it. A bare phase/receiver deadline is insufficient. |
| `afterCommit()` | Synchronous independently current disclosure authority, e.g. the composition's bound Auth afterCommit. Promise-returning checks fail closed. Known settlement is recorded first even if this check denies. |

The effective transaction horizon captures the initial owner budget and configured transaction cap;
acquisition and Prisma transaction limits fit inside it. Rechecks cannot borrow from later phases.
There is still no claim of physical commit-before-expiry: the external ticket must block restore
through unknown settlement, and late results are withheld. The supplied pool is never ended here;
the fixture/operator owns its lifecycle and inventory.

## Remaining joint attachment work

#295 `400d822` supplies the lifecycle/disclosure ports and per-ticket execution-budget getter,
bound to the real restricted Auth receiver in its isolated composition. Its synchronous getter
must remain valid for post-settlement checks
without treating an expired permit as authorization. Register the shared driver pool once, plus
the receiver/discovery/revoker and other real pools; a per-executor Prisma wrapper is not a new pool.

Then run the combined BFF/Auth cancellation -> exact confirmation -> conditional BFF completion
and negative-path tests with the actual #295 persistent fence and #294 custody. This increment's
Auth HTTP fixture uses synthetic independent owner callbacks, not Member 4's SQLite adapter.
Thus #295 must keep `domainAttachmentReady=false` pending adapter review and that joint run.
The proposed 11000ms profile, measured margins/capacity, protected restore and explicit activation
authorization remain separate. No automatic local-quarantine recovery is added.

## Verification

The follow-up [service-owned pool attachment](jnp-cancel-01-auth-domain-v1.md)
provides an explicit domain factory using DatabaseService's existing pool. The
restricted PostgreSQL driver checks now exercise that factory; normal controller
wiring remains default-denying pending joint composition review.

Run `node services/auth/scripts/check-refresh-persistence-review.cjs` from repository root.
It builds final Auth and uses only its own PostgreSQL 17 container and temporary restricted roles.
[`recovery-driver-checks.cjs`](../../services/auth/scripts/recovery-driver-checks.cjs) exercises:

- actual C/G-authorized cancellation and associated-session revocation, with permit check directly
  preceding native COMMIT and its command acknowledgement;
- mutation/precommit/role/budget denial, actual rollback/no-start, no false fence success;
- real COMMIT followed by injected acknowledgement loss, retained ticket/local capacity and fresh
  exact-scope fixture-operator reconciliation (never inferring rollback from missing data);
- known late commit, independently denied disclosure, promise-returning authority, connection-error
  injection and ROLLBACK command tags;
- budget expiry or disclosure revocation while actual asynchronous disconnect cleanup is held:
  the final disclosure barrier runs after cleanup, withholds success with 503 AUTH_UNAVAILABLE,
  and preserves COMMIT_CONFIRMED, the original fence and associated-session revocation;
- concurrent invocations over one restricted pool, pending acknowledgement, one-shot refusal,
  mismatched-scope/default-deny rejection and unchanged actual HTTP request/result fields.

Acknowledgement/connection faults and owner clock/authority are explicitly synthetic around real
PostgreSQL work. Their ground truth does not establish a general production reconciliation oracle.
Unit/HTTP regression commands remain `npm test -- --runInBand` and
`npm run test:e2e -- --runInBand`. Exact executed counts belong to the PR evidence.
