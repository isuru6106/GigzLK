# PayHere sandbox readiness and controlled callback drill

Status: **synthetic local checks only; real sandbox tunnel verification pending**.
Base: `296c565` (main after #418). This plan does not authorize a tunnel, install
accepting authority, or open live funding. All credentials stay outside Git,
terminal transcripts, screenshots, callback captures and group messages.

## Preflight checklist — required before separate drill authorization

- [ ] Privately provision sandbox `PAYHERE_MERCHANT_ID` and
  `PAYHERE_MERCHANT_SECRET`; no values belong in this document or test reports.
- [ ] Set `PAYHERE_SANDBOX` to `true`. Explicit local composition also requires
  `PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED`, `PAYMENT_RUNTIME_PROFILE`,
  `CORE_SPINE_RUNTIME_PROFILE` and `NODE_ENV` as specified in the
  [reviewed authority/ingress plan](member3-payhere-sandbox-authority-and-ingress-v1.md).
  Flags alone never grant authority. Production profiles must deny.
- [ ] Review/install independent `PayHereSandboxHostBindings.forRequest` with
  current caller/action/resource grants and separate synchronous callback
  merchant/environment registration. The stock implementation still throws;
  automatic reconciliation remains denied even with the sandbox wrapper.
- [ ] Approve exact HTTPS `PAYHERE_RETURN_URL`, `PAYHERE_CANCEL_URL` and
  `PAYHERE_NOTIFY_URL` origins/ports/paths. These are the existing URL keys;
  there are no runtime `ALLOWED_HOSTS` keys. The offline fixture validator takes
  separately approved origins as inputs, not authority derived from those URLs.
- [ ] Configure an independently reviewed TLS edge/tunnel host allowlist. Reject
  wrong Host/SNI, alternate ports, query/encoded aliases and redirects. Do not
  trust forwarded headers as approval. The current loopback proxy checks exact
  method/path and form content type, **not the external Host**. Its upstream Host
  is loopback, so Payment cannot infer the public host from that request.
- [ ] Use the exact notify path below before creating the original checkout.
  Persisted configuration binding includes URLs; changing a tunnel URL invalidates
  the old binding. Preserve the original operation for manual recovery; never
  mint a replacement checkout because a tunnel rotated or a response was lost.
- [ ] Check Payment bind/firewall and restricted DB permissions. Public/LAN
  access to Payment `3010`, operations lookup/reconcile, health and checkout
  routes must be impossible through this drill ingress.

## Authentication and validation boundaries

Browser checkout/lookup needs independently verified action authority. Browser
return/cancel navigation, cookies and query parameters never prove payment.
The server-to-server callback instead requires PayHere's unmodified form body,
merchant registration and valid `md5sig`. No browser session, bearer header or
IP allowlist substitutes for that proof. Do not require a fabricated PayHere JWT.

The [provider](../../services/payment/src/payhere/payhere.provider.ts) validates
signature syntax and constant-time equality using the configured merchant secret,
merchant ID, supported status, LKR currency and canonical decimal amount/order
syntax. The [collection service](../../services/payment/src/payhere/collection.service.ts)
then checks persisted order/payment identity, exact amount/currency, assignment,
sandbox merchant and configuration binding under locks. A correctly signed wrong
amount/unknown order still fails. Current callback authority is rechecked after
waits and final writes; downstream failure is not successful acknowledgement.
Signatures are not freshness tokens: exact callback replay must be idempotent.

Host approval is **separate** from signature verification. The new
[offline binding validator](../../services/payment/test/payhere-readiness.fixture.ts)
rejects unapproved origins and nonexact notify URLs but is not mounted runtime
security. Until actual edge Host/SNI denial is tested, public ingress is blocked.

## Controlled tunnel procedure — plan only, not run by this change

1. Obtain explicit joint sandbox drill authorization and finish every preflight
   item. Provision credentials privately; disable request/body/header logging at
   every hop. Never print hashes, checkout forms, callback bodies or buyer PII.
2. Build Payment and start the reviewed local host composition on loopback
   `127.0.0.1:3010`. Start compiled
   `dist/src/payhere/sandbox-notify-proxy.js` on `127.0.0.1:18090` with the explicit
   sandbox profile. No dotenv loading or credential command is supplied here.
3. Configure an approved temporary HTTPS tunnel to **18090 only**, never 3010.
   Example operator topology: a named cloudflared ingress with an exact approved
   hostname, service `http://127.0.0.1:18090`, and a catch-all `http_status:404`;
   require independent method/path and Host/SNI tests before real callbacks.
   An unrestricted quick tunnel is not evidence that host binding is enforced.
4. The only public application route may be exact
   `POST /internal/v1/payments/payhere/notify`, form encoded. Probe rejected
   methods, empty/nonempty query strings, encoded paths, trailing slash, health,
   checkout, `/operations/:operationId`, `/reconcile`, alternate Host and HTTP.
   Run probes with nonsecret synthetic data. No bypass of HTTPS checks.
5. Privately configure the exact approved notify URL, create one original
   operation/attempt, and submit its hosted form at most once. Return/cancel
   pages remain informational. Observe durable receipts and sandbox journals via
   authorized local inspection; record sanitized verdicts/counts only.
6. Execute only provider-supported scenarios below. Do not claim synthetic status
   injection establishes actual sandbox ability to produce each outcome.

## Scenario matrix

| Notify status / fault | Required observation |
| --- | --- |
| `2` success | One COLLECTED sandbox journal/event; no live funded/released flag |
| `0` pending | PENDING, no collection; late pending never downgrades success |
| `-1` cancelled | CANCELLED without fabricated refund/release |
| `-2` failed | FAILED, no success from browser return |
| `-3` chargedback | Sticky review; balanced reversal if collected; early chargeback retained until success, then paired atomically |
| Duplicate/concurrent notify | Same acknowledgement, one receipt per status and one financial phase |
| Out-of-order status | No downgrade of COLLECTED/CHARGEDBACK; late success and early chargeback follow persisted rules |
| Missing/invalid signature or changed binding | Rejected; zero receipt/journal/event effects |
| Valid signature, wrong stored amount/currency/order | Conflict; zero financial effects |
| DB failure before commit | No false OK; original callback identity remains recoverable |
| Commit followed by lost ACK | Original callback replay observes durable receipt; no second collection |
| Missing/denied lookup or changed tunnel | Uncertain; preserve original operation/order; no new form or replacement charge |

See existing [PostgreSQL scenarios](../../services/payment/test/payhere-sandbox.integration-spec.ts)
for durable duplicates, lock-wait revocation, signed mismatches, out-of-order
chargebacks and rollback evidence. The new readiness suite checks all five
synthetic signed statuses, tampering and approved-host preflight without a network.
The existing proxy HTTP suite uses disposable loopback fixtures, not PayHere.
No provider retry guarantee, exactly-once charging or automatic recovery is claimed.

## Teardown and evidence

- Stop and remove the tunnel/edge exposure first; confirm the public hostname no
  longer routes to this host. Stop proxy and opt-in Payment composition.
- Remove temporary private provider settings through the approved secret process;
  do not delete unresolved financial/operation records or recreate checkout.
- Inspect operator-controlled artifacts without printing secret contents; remove
  transient captures, shells/history exports and tunnel logs if created. Verify
  Git contains no `.env`, merchant keys, forms or raw callback payloads.
- Retain only sanitized scenario verdicts and original references in approved
  restricted custody. Hand off uncertain outcomes for manual provider recovery.
- Confirm deny-only defaults and all protected gates remain unchanged. Sandbox
  drill acceptance never approves production funding, reconciliation or release.

## Local verification

Run `npm test -- --runInBand`, `npm run test:e2e -- --runInBand`, build,
`tsc --noEmit`, nonmutating ESLint and `git diff --check`. PostgreSQL cases require
an owned disposable `gigzlk_payment_test` database and migrated schema. Never run
them against shared/live data. Real merchant interoperability, public Host/SNI,
provider ACK/retry behavior and real tunnel teardown remain **pending**.

Executed on this branch: **170 unit, 87 HTTP and 142 PostgreSQL cases passed**
(133 across five persistence suites, plus nine Outbox cases rerun in an empty
isolated schema). The first combined run could not run Outbox cases because
other suites had populated its required-empty queue; separate schema isolation
resolved this fixture setup issue. The HTTP total includes 25 new offline
readiness cases. The new PostgreSQL case injects acknowledgement loss after a
real commit and verifies original-callback recovery with one receipt/journal/event,
one attempt, no reissued checkout and no live funding/release.
Build, typecheck, nonmutating lint, local documentation links and whitespace
checks passed. No SMTP/Kafka/provider/tunnel endpoint was contacted. Temporary
PostgreSQL data and fixture artifacts were removed after verification. Kafka
broker integration was not run because it requires a separate broker fixture.
