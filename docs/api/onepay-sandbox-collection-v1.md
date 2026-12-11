# PAY-08.S1: gated OnePay sandbox collection

December 11, 2026. OnePay is provisionally selected by Member 3. This is an
isolated implementation, not reviewed live funding or actual sandbox acceptance.
No provider account, credentials, public callback or real transaction was used.

## Implemented boundary

The Payment service retains NestJS/TypeScript, Prisma and PostgreSQL. Explicitly
composed application classes support hosted checkout and server-side status
lookup. Runtime installs only default-denying authority/callback ports: no
checkout, callback, reconcile or return business route is mounted. Environment
flags alone cannot enable traffic. Synthetic authority exists only in tests.

An authorized caller supplies payment and stable operation UUIDs. Amount,
assignment and currency come from the stored Payment; customer details come
from a trusted authority port. Integer minor units become exact two-decimal
numeric wire tokens without floating-point rounding. No card data is handled.

Before network I/O, a serializable transaction reserves the original operation,
bound immutably to caller scope, payment, assignment, app, amount and currency.
One payment has at most one sandbox attempt. A retry cannot dispatch checkout
again, including after an unknown outcome. Assertions/session IDs are not retry
identities. Authorization is checked after both operation/payment lock waits,
before dispatch/recording and before disclosure. Only local DB work retries.

Known provider transaction IDs support status reconciliation. Matching paid
evidence atomically creates one immutable sandbox receipt and one local sandbox
event with the collected transition. Duplicates do not duplicate evidence;
pending/delayed messages cannot reverse collection. Amount mismatch requires
review. A denied response after commit preserves the original recoverable result.
Callbacks can only trigger server lookup for an already bound app/transaction;
callback payloads, browser returns and additional_data never establish payment.

Sandbox receipts/events do **not** set fundedAt, create live ledger/outbox entries,
authorize release, clear holds or transfer money. Legacy holdActive and independently
owned holds remain intact. Merchant collection, merchant-bank settlement, internal
release, worker payable and actual worker payout remain separate milestones.
Existing 10% commission accounting is unchanged; provider charges are not silently
deducted from it. Reviewed live accounting/authority is still required.

## Provider evidence and unresolved gates

- [Official v3 payment API](https://docs.onepay.lk/api-documentation/payment-api):
  checkout link and transaction status endpoints, LKR, app/reference/customer
  fields and paid evidence. Hash follows the documented SHA256 concatenation of
  app ID, currency, two-decimal amount and salt; no invented v4 HMAC is used.
- [Integration guide](https://docs.onepay.lk/guide/integration-guide): App Token
  is the Authorization value. Requests use the fixed HTTPS api.onepay.lk host,
  bounded timeout/body, no automatic retries and no followed redirects. Hosted
  checkout redirects must match an explicitly approved HTTPS origin allowlist.
- [Official sample](https://github.com/onepay-srilanka/onepay-php/blob/main/payment.php)
  supports data.gateway.redirect_url. The implemented conservative creation
  fixture also requires data.ipg_transaction_id and numeric status 200. Confirm
  the complete envelope and actual sandbox parity before approving the wire gate.
  Public sample credentials were not copied or used.
- [User guide](https://docs.onepay.lk/user-guide) mentions callback-token setup,
  but the exact v3 token transport/authentication proof is unresolved. The runtime
  verifier therefore always denies. Fictional test proofs are not provider proof.
- Public v3 documentation does not establish safe create idempotency or lookup
  by our reference after a lost creation acknowledgement. An attempt without a
  provider ID remains unresolved indefinitely: no replacement operation, charge,
  inferred success, automatic expiry or adoption of callback IDs. A reviewed
  provider-supported recovery procedure remains required.
- The sandbox/live API hostname alone proves neither app mode nor financial
  safety. Approved sandbox credentials, app binding, trusted accepted terms and
  current principal authority are independent gates. No live mode is implemented.
- [Payout documentation](https://docs.onepay.lk/api-documentation/payouts) describes
  merchant settlement, not worker transfers or escrow. Refunds, worker payouts,
  settlement accounting and fees require separate reviewed contracts.

Checkout URLs and customer details stay in memory and are not stored/logged.
The URL is disclosed once; if that response is lost, lookup recovers original
status without recreating checkout. Resuming the redirect itself is not supported.
Secrets belong in private approved configuration, never messages or Git. Blank
safe keys are in the Payment .env.example. Both confirmation flags default false
and do not replace default-denying app/authority policy or install routes.

## Verification and delivery

Provider-adapter unit tests use synthetic fetch responses, never OnePay. PostgreSQL
tests use a task-owned loopback disposable database and synthetic authority/provider.
They cover reservation-before-I/O, conflicts, concurrent retries/callbacks, unknown
creation outcomes, lost DB acknowledgements, owner isolation, mismatch review,
atomic rollback, immutable evidence, lock-wait revocation and disclosure recovery.
Runtime tests assert the proposed business URLs remain 404. The additive migration
smoke checks every subsequent migration preserves legacy Payment rows and holds.
CI gains the isolated persistence suite without provider secrets.

Local verification on December 11: 98 unit tests, 34 HTTP tests and 78 PostgreSQL
integration tests passed (15 OnePay, 8 outbox, 55 existing Payment/hold cases).
The legacy migration smoke, ESLint, Prisma validation/generation and Nest build
passed. Fresh test schemas require both the Prisma schema parameter and PostgreSQL
search_path for raw SQL; an earlier combined run against reused fixtures failed,
then passed with fully isolated fixture state. The rollback test now removes its
own trigger function as well as its trigger.

Full `tsc --noEmit` remains blocked by the pre-existing boolean-returning
canApprovePayment mock at test/payment.repository.integration-spec.ts:165
(the interface requires Promise<boolean>); that unchanged code exists in the
base commit. Source compilation passes through the Nest production build.
Kafka broker checks were not rerun: the new dedicated sandbox event never enters
the live outbox, and broker code is unchanged. Hosted CI/review are not run yet.

Actual provider sandbox verification, approved callback authentication, app/wire
registration, customer/terms authority and live funding acceptance are pending.
Member 3 owns Payment implementation; Member 2 owns authoritative user/assignment
and accepted-contract agreements; Member 4 coordinates approved deployment/secrets
and callback reachability; Member 1 owns future frontend/BFF delivery. No deadline
or live readiness is inferred from this foundation.
