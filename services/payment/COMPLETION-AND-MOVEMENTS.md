# Exact completion binding and money movements

Status: isolated implementation; **live authority, provider dispatch and business
activation remain default-denying**. This document describes implemented local
behavior, not acceptance of outstanding cross-service or financial policies.

## Approval and release

The completion port returns exact evidence: `assignmentId`, `contractRevision`
(the accepted Contract terms revision), `submissionId`, `submissionRevision`,
`approvalId`, `approvedAt`, `approvedBy`, and `workerAccountId`. IDs are UUIDs;
revisions are positive integers. The approval actor must match the admitted
publisher. An immutable `PaymentCompletionBinding` stores this evidence and worker
binding; the payment's approval request and unique release journal refer to the
same payment. Evidence is not reconstructed from a boolean or an assertion ID.

Approval pins the admitted account immediately, then repeats session, exact
assignment/Contract/action eligibility, and completion checks after acquiring the
operation and Payment locks. Release's authority port must establish current
actor/service identity, session where delegated, action permission, assignment
lifecycle/cancellation eligibility, accepted Contract revision and exact current
completion evidence after those locks. Release compares that evidence to the
immutable stored binding. Holds, funded/approved state, outstanding refunds and
version fences are checked within the same serializable mutation transaction.
Each serialization retry executes the current authority checks again.

An old approval without exact evidence remains historical; it cannot authorize a
new release. The migration does not invent worker IDs or accepted revisions.
Existing release journals are preserved. A database trigger requires completion
binding for every new release journal. Approval retry responses are snapshots,
not new release grants; current authorization and exact evidence are still
required before returning them. Approval service also revalidates disclosure.

Remote point-in-time checks cannot by themselves prevent upstream revocation
after validation and before commit. Stronger owner-supported mutation fencing,
receiver registration, current session verification and policy review remain live
activation gates. `PaymentMutationAuthority`, `authorizeCompletion` and the
completion port deny in the runtime dependency graph. The former unbound local
payment demo therefore cannot authorize release through these production ports.

## Refunds and reversals

`MoneyMovement` stores an immutable service-and-actor-scoped operation ID,
payment/worker binding, integer minor-unit amount and currency. Service/account
identity comes from admission, never request body fields. The same operation and
binding return the stored current state; changing the binding conflicts. Missing
or undisclosable lookup never justifies another operation.

For funded, unreleased payments, partial/full refund reservations serialize on
the Payment row with release and independently owned hold operations. Nonfailed
refund reservations must not exceed gross funds. A refund does not remove any
hold or enable release. Any nonfailed refund prevents release of the original
whole-payment journal. Approval also rejects outstanding/successful refunds.
Refunds after release, clawbacks, partial residual release, commission reversal
after recognition and refund authority over disputed funds need separate reviewed
policy; they are not silently allowed by this implementation.

Each movement has a balanced, append-only journal pair:

| Phase | Debit | Credit |
|---|---|---|
| Refund reservation | PROTECTED_FUNDS | REFUND_RESERVED |
| Withdrawal reservation | WORKER_PAYABLE | WITHDRAWAL_RESERVED |
| Confirmed transfer | Corresponding RESERVED account | PROVIDER_CLEARING |
| Confirmed no-transfer failure | Corresponding RESERVED account | Original source account |

Amounts and currency must match the movement. Deferred database constraints
require the reservation and appropriate terminal settlement/restoration pair.
Journal mutation and movement deletion/truncation are rejected. Existing release
journals and their commission rounding remain unchanged. State changes and
outbox records are atomic with accounting; these events are implementation
envelopes, not newly approved business-topic or delivery contracts.

## Withdrawals, history and recovery

Available LKR balance sums released net earnings with durable exact worker
binding, excludes earnings with retained active restrictions, and subtracts all
`REQUESTED`, `PROCESSING` and `PAID` withdrawals. `FAILED` reservations have a
matching restoration journal. Refund reversals operate only on unreleased funds,
so they cannot contribute worker earnings. Historical releases without worker
binding are excluded rather than assigned to a guessed account. No materialized
balance can drift away from this calculation.

A per-worker transaction lock and serializable retries prevent concurrent
withdrawal overdraft. Stable operation identity is distinct from changing
session/assertion credentials. Authorized history is worker-scoped and bounded
by `offset` (0–10000), `limit` (1–100), ordered by creation time and ID.

Requests reserve funds in `REQUESTED`. The recovery port accepts only verified
provider observations bound to movement, operation, exact amount, currency and
stable provider reference. It can advance `PROCESSING`, `PAID`, or `FAILED`;
direct confirmed payment records PROCESSING then PAID atomically. A terminal
state cannot change. FAILED requires affirmative final no-transfer evidence:
timeout, 404, missing proof, denial or unavailable provider is insufficient.
Unknown outcomes preserve the original identity and balance reservation forever
until authoritative reconciliation; no automatic expiry, reset or resend exists.
Provider I/O occurs outside mutation transactions and serialization retries.

Live inbound service/delegation verification, refund/withdrawal permissions,
restrictions, freshness coordination, provider submission/idempotency, bank
beneficiary ownership, payout fees/limits, recovery custody and retention remain
unapproved/unconfigured. `MoneyMovementAuthority` and `MoneyMovementRecovery`
always deny in runtime; there is no enabled transfer dispatcher. Synthetic
authority and provider observations exist only in tests. PayHere sandbox receipts
do not fund real Payment rows or authorize these movements.

## Mounted but denied HTTP schemas

All routes use `Cache-Control: no-store`. `Authorization: Bearer <service proof>`
is required syntactically; a supplied token does not activate an authority port.

| Method/path under `/internal/v1/payments` | Exact request |
|---|---|
| POST `/refunds` | `{operationId, paymentId, amountMinor}` |
| POST `/withdrawals` | `{operationId, amountMinor}` |
| GET `/withdrawals?offset=0&limit=25` | No body; bounded pagination |
| GET `/movements/:operationId` | No body; caller-scoped lookup |
| POST `/movements/:operationId/reconcile` | `{}`; no caller-supplied provider status |

`operationId`/`paymentId` are UUIDs. `amountMinor` is a positive decimal string,
bounded to JavaScript's safe integer range; currency is server-owned LKR. Unknown
properties, actor/worker IDs and caller-calculated balances/statuses are rejected.
Movement responses expose `operationId`, `kind`, `paymentId` (null for withdrawal),
`amountMinor`, `currency`, `state`, `version`, `createdAt`; no provider credentials
or other caller's identity is disclosed. Authorized unknown lookup returns null
only through a configured authority. History returns `{availableMinor, currency,
items}`. These internal response conventions still require Member 1/2 review
before BFF/browser integration.

Malformed proof returns `401 SERVICE_AUTH_INVALID`; a future verified caller
lacking a grant must return `403 SERVICE_ACCESS_DENIED`. Unconfigured admission
returns `503 AUTH_UNAVAILABLE`; unavailable recovery returns `503
PAYMENT_UNAVAILABLE`. Neither means a user session was rejected. Validation is
`400 INVALID_REQUEST`; conflicting operation/balance/state is `409
PAYMENT_STATE_CONFLICT`. No environment switch grants authority.

## Verification and maintenance

The Payment CI runs the dedicated `payment-movements.integration-spec.ts` after
the empty-outbox Kafka check. It exercises real PostgreSQL locks, serializable
conflicts, exact evidence changes during waits, refund/release races,
over-refund/overdraft, terminal recovery, append-only history, rollback,
principal isolation and disclosure-denial recovery. The HTTP suite verifies
mounted routes remain denied without database writes. Update this contract and
Member 3's checklist with implementation and activation evidence separately.
