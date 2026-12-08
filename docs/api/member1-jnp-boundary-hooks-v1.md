# Proposed JNP-CANCEL-01 BFF timing hooks

Baseline `eaae90f6b8f57d72ecf5b65737b7065daf1e0476`, after merged #290/#291/#292.
Member 1 supports Member 4's nomination as provisioning/key-custody and independent
restore-fence owner for this disposable test scope only. Dedicated provisioning,
migration, BFF runtime, Auth runtime and revoker identities remain separate.
No environment unlock, production registration or real signing key is authorized.

Member 4 is implementing enterTransaction/settleTransaction and permit-margin
hooks; no PR revision or frozen interface was available when these proposed BFF
hooks were requested. They are review inputs for alignment, not an accepting
composition or a replacement for Member 4's settlement authority.

## Allocation correction requiring joint review

The original six allocations totalled **12000ms**, despite declaring 11000ms.
The user selected counterproposal 1: retain 11000ms and reduce reserve to 1000ms.
The draft `JNP_CANCEL_01_PROPOSAL` therefore contains:

| Phase | Maximum ms |
|---|---:|
| BFF authority/current-claim preflight | 500 |
| Signing/DNS/connect/TLS/full request receipt | 1000 |
| Auth application, starting at body receipt | 6500 |
| Response receipt and strict validation | 1000 |
| Conditional BFF completion | 1000 |
| Failure/response reserve | 1000 |
| Total response budget | 11000 |
| Additional settlement observation | 4000 |

This corrects arithmetic; it does not establish measured feasibility or joint
activation approval. `validateJnpBudgets` rejects inconsistent totals and requires
an explicit profile. Its structural validation is not an authority/approval check.
No environment variable or normal runtime selects this profile.

## Proposed server-only interface

`apps/marketplace/server/auth/jnp-deadline.ts` exports `JnpDeadline`, `PhaseBudget`,
`ReceiverHooks` and the draft profile. One instance snapshots/freezes the original
admission claim before asynchronous work. A monotonic clock starts on construction,
before snapshot/preflight work; phase and overall deadlines share that origin.

- `preflight(callback)` supplies a remaining-budget accessor, assertion and shared
  AbortSignal. This phase must cover authority and both durable custody checks.
- `exchange(callback)` supplies a request budget and invocation-bound receiver
  markers: `requestBodyReceived`, `applicationStarted`, `applicationFinished`.
  Receipt begins the Auth application allowance; application-start instrumentation
  does not restart it. Application completion begins response allowance. The
  callback must finish strict response validation before returning.
- `complete(callback)` supplies the conditional-completion budget. The existing
  exact Auth result, independent local disabling, current lease and conditional
  write rules still apply; timing hooks do not validate or authorize those facts.
- Each phase is capped by its own allowance and the original global deadline.
  Old phase contexts cannot borrow subsequent time. Missing, duplicate, late or
  out-of-order receiver markers fail closed. Idle gaps and clock rollback deny.
- `timings()` returns frozen phase/elapsed/remaining numbers only, without grant,
  credential, raw HTTP or business-identity fields. There is no raw remote timestamp
  or browser input API. Receiver markers must come from trusted instrumentation
  bound to the exact invocation, not inferred from fetch dispatch/completion.

The proposed markers are local harness callbacks on the BFF monotonic clock.
Cross-process delivery/correlation, its trust boundary and measurement latency
must be reviewed before a distributed composition uses them. They add no request,
response, assertion or cancellation-wire fields. The native-fetch transport must
use the shared signal across receipt/application/response; a captured request-phase
remaining value is not the whole transport's timeout.

## Settlement limits and missing bindings

Expiry aborts and denies progression; it never establishes rollback or receiver
settlement. `pendingOperations()` tracks only callbacks that are still pending
locally, including after timeout. Zero local promises is **not** proof that Auth's
database work has settled. The observation horizon extends to construction time
plus total plus 4000ms. Its expiry never releases capacity or authorizes cleanup.
Failure reserve is bounded by the original response deadline and cannot extend
grant/lease/permit authority. A committed BFF completion can remain unconfirmed.

These hooks are not imported by `runtime.ts`, `MarketplaceAuth.reconcile`, Auth,
or the existing HTTP adapter. No accepting coordinator composition is supplied.
Required next alignment: map PhaseBudget into authority checks, actual pool/SQL
acquisition/execution and the transport/receiver; bind callback identity to each
request; align Member 4's verified settlement/fence proof and enter/settle lifecycle.
Until then, this does not demonstrate enforcement of the complete 11000ms policy
by current BFF/Auth services. Never wrap legacy ports and assume they obey a
remaining-budget hint or that an AbortError proves their transactions stopped.
Permit-minus-margin admission, final mutation/pre-COMMIT checks, cross-replica
capacity/fencing and post-commit disclosure remain separate owner work and review.

## Connection inventory

`jnp-pool-inventory.ts` exports `readPgPool` and `collectPoolInventory`. Entries
identify service/replica and configured maximum, plus an actual counter sample or
explicit null observation. The report aggregates configured maxima; observed
connections remain null if any registered pool is unobserved. IDs must be unique.
Only labels/maxima/total/idle/waiting are copied; no URL/options/password is read
or emitted. All outputs are defensive frozen snapshots.

The composition must register **every** BFF/Auth/revoker/provisioner/admin/shared
pool, including Auth's two five-connection pools. This is not automatic discovery
or a simultaneous distributed snapshot; an omitted pool cannot be discovered by
this helper. It does not enforce aggregate capacity. The existing real PostgreSQL
test observes the two borrowed restricted BFF connections; it is partial inventory
evidence, not the complete two-replica experiment measurement.

## Verification scope

Twelve new unit groups cover allocation arithmetic, immutable identity, boundary
order, each phase timeout, late settlement, isolation/concurrent reuse, clock/idle
expiry and sanitized/incomplete inventory. Fake timers and controlled promises
are synthetic timing evidence. Existing real PostgreSQL/Auth/TLS integration
remains separate; its pool identity test now exercises actual inventory counters.
No real receiver deadline, independently protected permit/fence, complete pool
catalog or accepting joint composition is claimed. Normal providers still deny.
