# PayHere Checkout collection - reviewed sandbox foundation

Baseline `4235d42a1ce72ef0515be1654b8755c5142d6bce` includes merged #324
(`dfa6e3f84fae88c30294b019bca7726c05c73b79`) and #325. Git ancestry and GitHub
merged metadata were checked before creating the isolated PayHere worktree.
No deployment, merchant approval, real charge or live financial activation.

## Official contract verified on December 13, 2026

- [Checkout API](https://support.payhere.lk/api-%26-mobile-sdk/checkout-api): hosted
  HTML form POST, exact sandbox/live URLs, required buyer/item/callback fields,
  server-generated uppercase MD5 hash, form-urlencoded notify fields and statuses.
- [Sandbox and testing](https://support.payhere.lk/sandbox-and-testing): separate
  sandbox account/deployment and simulated processing; not live settlement evidence.
- [Plans and limits](https://www.payhere.lk/fees/) and
  [limits reference](https://support.payhere.lk/limits-and-fees): Lite/Plus support
  one-time Checkout, subject to individual merchant approval and current limits.
  No Premium/automatic-charging/escrow assumption. Merchant settlement described as
  LKR payouts is not a marketplace worker-disbursement permission.
- [Retrieval API](https://support.payhere.lk/api-%26-mobile-sdk/retrieval-api): separate
  Merchant API credentials, OAuth and permissions/whitelisting; searches may return
  multiple successful payments for an order. No records does not prove no charge.

The inspected Checkout page defines merchant-generated order_id but does not give
an explicit numeric length/charset bound or a unique-order guarantee. This adapter
chooses 26 ASCII alphanumeric characters (`PH` plus 24 random uppercase hex), not
concatenated user identifiers. Exact merchant/provider acceptance of that local
format remains a sandbox acceptance gate; this local choice is not invented
provider documentation. Retrieval explicitly says order IDs are not uniqueness
validated by PayHere. Once exposed, hosted forms can be replayed by a browser;
this integration cannot claim provider-side exactly-once charging. It never
reissues an exposed form or starts a replacement operation on uncertainty.

The public Checkout page inspected does NOT specify a callback retry schedule,
retry limit, acknowledgement response body or guaranteed retry-on-503. The local
endpoint returns HTTP 200 / `OK` only after confirmed durable acceptance (also for
identical retries); this is a local acknowledgement convention, not a documented
PayHere delivery guarantee. Provider confirmation/sandbox callback observation is
required before accepting delivery/recovery. Browser return/cancel are navigation
only, with no application handler that changes financial state.

## Configuration, profiles and registration

`PAYHERE_MERCHANT_ID`, `PAYHERE_MERCHANT_SECRET`, `PAYHERE_SANDBOX`,
`PAYHERE_RETURN_URL`, `PAYHERE_CANCEL_URL`, `PAYHERE_NOTIFY_URL` are required.
Sandbox parses exactly `true` or `false`; missing/other values deny. URLs must be
three distinct trusted HTTPS destinations without userinfo/fragment. Merchant
Secret is scoped to the approved domain/app; never generate hashes in a browser.
Only the outer per-order Checkout hash is returned, never the secret/inner digest.
All startup/HTTP failures use safe error classifications, not payload/config logs.

Runtime use additionally requires `PAYMENT_RUNTIME_PROFILE` AND
`CORE_SPINE_RUNTIME_PROFILE` = `REVIEWED_NON_PRODUCTION`, NODE_ENV test/development,
unchanged pinned configuration, sandbox=true, and separately reviewed current
collection/resource/merchant callback authority. Default CORE/PAYMENT profiles are
DISABLED. `false` can construct a configuration for isolated live URL/hash vectors,
but no runtime method may expose live forms or verify live callbacks in this slice.
There is no provider network dispatcher. No configuration/profile supplies grants.

Normal `PayHereHttpFactory` always supplies default-denying checkout and callback
ports. Tests alone supply synthetic authority. A future approved host must verify
caller/delegated current session/assignment/amount and immutable principal at each
check, and separately verify merchant/environment callback registration. Callback
registration is local synchronous policy, never a browser session. Collection
cannot substitute for PaymentMutationAuthority/MoneyMovementAuthority, Contract
completion permission, Dispute hold removal or a payout/refund transfer grant.

## Persistence and exact Checkout binding

Checkout caller supplies only paymentId and operationId; trusted Payment persistence
supplies assignment, amount and LKR. Authoritative buyer details/items come from an
independent authority port, not request fields. No raw credentials/card data.
Integer bigint minor units produce exact two-decimal strings with no floats.

The original operation and Payment row serialize reservations. A separate PayHere
attempt binds payment/assignment/amount/currency/merchant/SANDBOX/provider/order,
owner-scoped operation and configuration fingerprint immutably. It commits before
customer resolution or form exposure. A second transaction marks checkoutExposed
before returning the form, so concurrent retries expose at most one hosted form.
A lost response or denied result disclosure leaves that operation reserved; status
lookup/reconciliation returns context only, never another form or charge attempt.

## Callback signature and accounting

Only POST `/internal/v1/payments/payhere/notify` consumes raw <=8192-byte
`application/x-www-form-urlencoded` input (optional UTF-8 charset). Strict UTF-8,
percent decoding, duplicate decoded parameter rejection and bounded names/values
apply before mutation. Signature must be 32 hex characters; constant-time comparison
checks the documented digest over the EXACT decoded signed text. Amount syntax is
canonical two decimals and must equal stored integer minor units; currency LKR,
merchant/order/configuration/Payment association must match. Extra provider fields
are ignored and never authorize anything; no card/buyer payload is persisted.

**Signature limitation:** documented md5sig omits payment_id and environment.
The adapter records an observed payment ID, rejects conflicting per-order identity
or cross-order reuse, but cannot cryptographically authenticate that ID. It does
not infer sandbox from an unsigned field. Environment comes from the explicitly
registered secret/configuration and immutable sandbox attempt, so distinct secrets
and reviewed callback registration are prerequisites. These limitations, provider
identity/recovery confirmation and actual sandbox evidence remain live gates.

| Signed status | Local handling |
| --- | --- |
| `2` | COLLECTED sandbox receipt, one balanced COLLECTION journal and one disabled local event; never live fundedAt or recognized commission revenue. |
| `0` | PENDING only for unresolved attempts; never downgrades collected/chargebacked or terminal cancelled/failed state. |
| `-1` | CANCELLED observation; original reservation retained, no automatic new order. |
| `-2` | FAILED observation distinct from cancelled/pending; reservation retained. |
| `-3` | Review required; if collected, append a balanced CHARGEBACK reversal and disabled event. Before success, retain the signed observation without inventing a negative collection; late success atomically records collection plus reversal. |

Late failure/cancel/pending cannot downgrade confirmed collection. A success after
cancelled/failed can establish actual collection; chargeback remains sticky.
Same order/status/fingerprint retries acknowledge without writes/effects. Different
unsigned optional fields do not change receipt identity; changed payment ID or
signed binding conflicts. Callback serialization uses Payment then attempt row
locks and current callback policy after waits and before the final update.

Receipt, state, balanced append-only journal and disabled local event commit in
one serializable transaction with bounded aborted-transaction retries. No network
I/O runs in those transactions. Deferred database constraints verify the atomic
association and journal gross/currency; append-only triggers retain facts. The
10% half-up commission is only a sandbox quote. Chargeback reverses the sandbox
clearing pair, not worker earnings or a live already-settled payment. Existing
legacy/independently owned holds and Payment funding/release/ledger/movement fields
are untouched. Internal held funds are not proof of provider-supported legal escrow.

## Historical compatibility and recovery

No applied migration is edited. The additive migration creates separate PayHere
tables and denies new inserts/updates through retired historical provider attempt
writers, without altering any existing rows. Original OnePay tables/enums/schema
relations and the single read-only reservation check remain deliberately named:
renaming/reinterpreting them would destroy provider binding. No historical record
is presented as PayHere; unresolved historical attempts block new PayHere collection
for that Payment. Existing collected receipts/journals and uncertain operations
remain retained. Migration smoke seeds both states before cutover and verifies
exact preservation, no invented owners, new-provider denial and old-writer denial.

Executable historical provider adapter/configuration/tests are removed and
financial coverage is replaced with PayHere tests. Retired route denial tests,
applied migrations, generated-model schema declarations, read-only history fence
and migration smoke are the narrow remaining historical identifiers. There are
no active ONEPAY_* configuration variables/provider-selection branches.

Checkout credentials alone cannot call Retrieval. No automated search endpoint is
invented and no missing/denied result releases a reservation. Explicit reconcile
returns MANUAL_PROVIDER_RECONCILIATION_REQUIRED under current owner/disclosure
policy, preserving the original identity. Operators must inspect the original
merchant portal/provider evidence and resolve every possible payment, not accept
a screenshot/browser redirect or re-charge blindly. No manual state-changing HTTP
endpoint is supplied. Accepted reconciliation evidence, OAuth capability, retention,
key rotation and protected recovery custody require a reviewed follow-up.

## Routes and acceptance limits

Internal checkouts, owner-scoped operations lookup/reconcile and callback are
mounted but default-denying; no external Gateway route or public tunnel changes.
No broad auth/CSRF/financial endpoint exemption. No outbox/consumer/worker starts;
PayHere local event enabled=false is database-enforced. Simulator payout remains
for deterministic isolated tests, independent of the sandbox collection.

Full Payment unit/HTTP, typed/lint/build, PostgreSQL concurrency/rollback/history
and unchanged ledger/hold/movement/outbox suites must pass. Verification harness
callbacks use test-only signatures, not actual PayHere servers. Native sandbox
Checkout/domain acceptance, reachable callback with registered domain/secret,
acknowledgement/retry policy, multiple-charge reconciliation and provider identity
limitations are not accepted by those tests. Production remains disabled. Any
future live funding/chargeback policy, provider settlement, escrow/legal approval,
refund API/worker payout adapter and individual plan permissions require separate
review, explicit activation and actual sandbox evidence.

## Verification observed for this implementation

- Build, strict full source/test TypeScript check and maintained source/test ESLint passed.
- 152 unit and 51 HTTP cases passed. Fixed vectors are literal standalone-reference
  results, not expected values generated by the implementation being tested.
- Native PostgreSQL 17.12: 25 repository + 8 outbox + 30 holds + 39 money movements
  + 27 PayHere cases passed (129 total); legacy migration/history/provider-separation
  smoke passed. Native binary package @embedded-postgres/windows-x64@17.12.0-beta.19
  was downloaded to ignored build storage and verified against registry SHA-512;
  no application dependency/lockfile changed. The official full archive download
  timed out and was not executed. Docker failed to create the requested new fixture.
- Initial new type/lint/test-fixture issues were corrected. The first concurrency
  barrier assumed direct blocking for both queued row waiters; the actual recursive
  blocker chain passed the affected 27 tests without extending deadlines. These
  initial failures are not counted as passes.
- Test harness: node infrastructure/member3/verify-payhere.cjs creates owned Docker
  PostgreSQL/Kafka fixtures; Windows --native-postgres with explicit
  PAYHERE_NATIVE_TEST_BIN uses a new loopback-only password-protected cluster.
  --persistence-only and --payhere-only are explicit affected-test scopes, not full
  verification claims. Native mode does not run Kafka and reports that limitation.
  Owned resources stop in finally; only generated ignored test data is retained.
- All callbacks are synthetic; actual PayHere browser/domain/notify integration,
  Merchant API capability, legal escrow and worker payouts remain unverified.

## Webhook final-write authorization verification ? December 22, 2026

Focused review candidate on main `4fe01f45491157968c895ab8a2b2cdba38ac3daf`
(after #365?#370), branch `fix/member3-payhere-webhook-verification`.
The existing [official Checkout notification contract](https://support.payhere.lk/api-%26-mobile-sdk/checkout-api)
was rechecked: merchant/order/amount/currency/status are verified before any
callback persistence. Exact LKR minor units and internal attempt/payment binding,
durable duplicate receipts and out-of-order chargeback handling remain unchanged.
No checksum format or cryptographic primitive was changed.

The final attempt UPDATE is now followed by current pinned configuration,
verified-proof provenance and independent callback-registration checks **inside**
the same serializable transaction. If that UPDATE waits while authority/profile/
merchant configuration changes, the callback rolls back its receipt, balanced
sandbox journal, disabled event and state together. A post-commit error alone
would suppress ACK while leaving effects committed; that was insufficient.
The existing final ACK checks remain. Cross-service revocation atomicity beyond
this local synchronous callback authority is not claimed.

Three deterministic PostgreSQL tests pause after the actual final UPDATE, revoke
one of those inputs, then release it. All three failed against the pre-fix code
and now assert no committed receipt/journal/event/provider ID/state change.
They retry the original callback/order after restoring test authority and assert
one effect only. A malformed/signature/duplicate-field regression asserts no
effects; existing signed amount/currency/merchant/order mismatch, replay/conflict,
concurrency, out-of-order and injected-persistence rollback cases are rerun.
HTTP verification checks reject invalid proof before mocked downstream dispatch
and return only no-store409/503 error codes on malformed/unavailable requests,
without fixture secret, recipient or token-bearing error detail.

All signatures/callbacks and authority ports in these tests are synthetic. No
merchant account, secret, public callback route, external delivery or paid funding
was activated. PayHere COLLECTED is sandbox collection evidence only: it cannot
set live Payment fundedAt/releasedAt or authorize escrow release. Existing
provider limitations, merchant/domain acceptance, reconciliation and retention
requirements above remain open. Notification bounded-delivery/dead-letter/leakage
review and Chat durable redaction-relay acceptance are separate follow-ups; no
Notification/Chat source/config or relay flag is changed by this milestone.

Verification for this focused change on December22,2026:154 unit tests,55 HTTP
tests and31 PayHere PostgreSQL cases passed. Broader persistence verification
passed130 cases across five suites (including those31), then8 outbox repository
cases in a fresh owned schema:138 PostgreSQL cases total across six suites.
The first combined run refused a nonempty outbox fixture; the existing guard was
retained, with no user/shared data deleted. Build, full source/test typecheck,
ESLint, compiled-JS syntax and git diff --check passed. Kafka broker integration
was not run locally: no Kafka code changed and no shared broker was used. Existing
Payment CI still runs its broker test; hosted results are reported separately.
