# Local PayHere Sandbox authority and notify-only ingress draft

**PROPOSED; not an accepting composition or permission to start a tunnel.**
Baseline `b411277` (`origin/main`). This document prepares the two prerequisites
for a jointly authorized sandbox drill; neither prerequisite is installed here.
No live funding, automatic reconciliation, credentials or production activation.

## 1. Sandbox authority proposal

[PayHereHttpFactory](../../services/payment/src/payhere/collection-http.ts) still
constructs [PayHereCollectionAuthority](../../services/payment/src/payhere/collection.ports.ts),
whose `admit`, `check`, `customer` and `callback` deny. Valid signatures alone
therefore cannot establish runtime callback authority. Do not replace this with
an unconditional allow or infer grants from credentials/profile selection.

Proposed trusted local host composition (requires review and implementation):

- Require **all**: new opt-in `PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED=true`,
  `PAYHERE_SANDBOX=true`, `NODE_ENV=test` or `development`, and both existing
  `PAYMENT_RUNTIME_PROFILE` and `CORE_SPINE_RUNTIME_PROFILE` equal to
  `REVIEWED_NON_PRODUCTION`. The new flag is a proposal, not a recognized setting.
  Missing, malformed, changed, production or sandbox=false configuration denies.
- Require independently installed local, current registration/grant ports; an
  environment flag alone never supplies authority. Pin the admitted service/actor,
  exact action/resource and sandbox merchant/configuration registration. Recheck
  current opt-in, identity and authorization at every existing authority callback,
  including after lock waits, before mutation and before disclosure.
- `admit('checkout', paymentId)` must bind a verified local test caller to one
  approved synthetic payment and its persisted assignment/amount/currency, with a
  stable caller scope for operation idempotency. Never use session/assertion IDs
  as retry identity. `customer` supplies only approved synthetic buyer fields.
  `check` must reject identity substitution, foreign attempts and revoked grants.
- Allow `lookup` only for that caller's exact original operation. Keep
  `admit('reconcile', ...)` denied in this drill composition. Unknown outcomes
  require authorized original-operation lookup/manual provider investigation,
  never a replacement checkout or inference that no charge occurred.
- `callback(attempt)` is independent of user-session admission. It must be a local
  synchronous current assertion of the exact persisted PAYHERE/SANDBOX attempt,
  merchant, configuration binding and separately approved drill registration.
  It must not do network I/O under the locked transaction, require a browser
  cookie, accept caller-supplied registration, or grant any financial action.
- Wire this only through an explicitly reviewed host/factory composition, leaving
  stock `PayHereHttpFactory` deny-only when disabled or incomplete. Do not install
  a global allowing provider or expose test-caller authority through the tunnel.

The existing [provider](../../services/payment/src/payhere/payhere.provider.ts)
remains responsible for strict form validation, `md5sig` verification and pinned
sandbox configuration. The [collection service](../../services/payment/src/payhere/collection.service.ts)
must retain persisted merchant/configuration/order/amount/LKR binding, receipt
idempotency, conflict/mismatch rejection, out-of-order handling and final locked
checks. Authority is an additional restriction, never a bypass. Sandbox collection
must not mark live funds available, release escrow, remove holds, pay out, or
approve automatic reconciliation.

**Before wiring:** Member 3 supplies the scoped host implementation/tests; Member 2
reviews caller/resource/current-authority binding; Member 4 reviews registration,
restricted runtime DB access and ingress isolation. Agree the drill's exact
merchant/config registration and synthetic payment/operation scope privately.
A test fixture authority is not an approved host binding.

## 2. Notify-only ingress proposal

Do **not** point cloudflared/ngrok directly at Payment `127.0.0.1:3010`.
Use a separate loopback-only allowlist proxy, and point the temporary HTTPS tunnel
only at that proxy (`127.0.0.1:18090`). Keep Payment inaccessible from public/LAN
interfaces; no alternate tunnel, port forwarding or proxy location may bypass it.
The operator must verify actual bind/firewall rules before exposure.

Example standalone Nginx configuration, for review only; no config is installed:

```nginx
# No request bodies, signatures, query strings or headers in access logs.
events {}
http {
    access_log off;
    server {
        listen 127.0.0.1:18090 default_server;
        server_name _;
        client_max_body_size 4k;
        client_body_timeout 10s;
        location = /internal/v1/payments/payhere/notify {
            # Reject query strings, encoded aliases and normalized-path variants.
            if ($request_uri != "/internal/v1/payments/payhere/notify") { return 404; }
            if ($request_method != POST) { return 404; }
            proxy_pass http://127.0.0.1:3010;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header Authorization "";
            proxy_set_header Cookie "";
            proxy_set_header Host "127.0.0.1:3010";
            proxy_connect_timeout 2s;
            proxy_send_timeout 60s;
            proxy_read_timeout 60s;
            proxy_next_upstream off;
            proxy_intercept_errors off;
        }
        location / { return 404; }
    }
}
```

The proxy does not authenticate PayHere; the application must still validate the
unaltered form body/content type and signature. Do not synthesize `200 OK`, follow
an upstream redirect, retry upstream automatically or rewrite a timeout as success.
A proxy/tunnel timeout is uncertain delivery, not permission to resend checkout.
Time budgets here are bounded proposed drill settings, not provider guarantees.
Review proxy/tunnel diagnostic logging and retention separately: disabling access
logs alone does not prove absence of sensitive data in every component's logs.

Preflight with synthetic nonsecret payloads: exact POST reaches the application
(and remains 503 under stock deny-only startup); GET/HEAD/OPTIONS, query/encoded
aliases, trailing slash, `/checkouts`, `/operations/<id>`,
`/operations/<id>/reconcile`, `/reconcile`, health and every other path must be
blocked by ingress. Run both loopback and public-tunnel probes after authorization.
Set the private `PAYHERE_NOTIFY_URL` to the exact HTTPS tunnel notify path before
creating the original attempt; changing pinned URLs invalidates its config
binding. Never publish configuration values or signatures in Git/group messages.

## Verification and remaining acceptance

Executed existing `src/payhere/payhere.provider.spec.ts` (**42 passed**) and
`test/payhere-http.e2e-spec.ts` (**6 passed**). Five local Markdown links and
`git diff --check` passed. Their verifier, synthetic controller and stock
runtime-denial cases do not establish actual merchant interoperability, accepting
host authority, tunnel filtering or provider retry/acknowledgement semantics.
The proxy snippet has not been exercised against a live tunnel in this PR.
See [PayHere foundation](../../services/payment/PAYHERE.md) for existing limitations.

Before the drill: review/implement the independent sandbox authority, test grant
revocation and every missing/false/production gate, provision private sandbox
credentials through the approved process, validate the proxy configuration and
all denied paths, then obtain explicit joint test authorization. Observe durable
callback acceptance and original-operation recovery without assuming provider
exactly-once charging or guaranteed callback retries. Tear down tunnel/proxy and
opt-in authority after the drill, preserving unresolved operation identity.

Stock deny-only defaults and all protected Phase 2 gates remain unchanged. No
code, migrations, `.env`, secrets or live funding gate changes belong to this PR.
