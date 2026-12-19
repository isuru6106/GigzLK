# Member 2 pre-auth and reset increment

Status: implemented isolated components, not live browser acceptance. Base main:
81f00115238f35db30301c0721fbd1f1ac69ba83. Member1 Phase2A catalogues and proof
encoding are not available at this base. No normal provider, production gate,
RecoveryRestoreAuthority or domainAttachmentReady value is changed.

## Implemented components

- apps/marketplace/server/auth/postgres-preauth-context.ts and postgres-preauth-context.sql:
  PostgreSQL context15m absolute, CSRF5m bounded by context, random32-byte selectors
  and CSRF tokens stored as SHA-256 digests only. Explicit non-production profile,
  independent current-epoch check and disabled database control are required.
  Bootstrap returns only csrfToken. Cookie is gigzlk-preauth, host-only HttpOnly,
  SameSite=Lax, Path=/, fixed Expires, Secure on HTTPS. Loopback HTTP is explicit
  test-only configuration. Existing-cookie tabs share context, not replacement
  authority; old unexpired CSRF tokens survive another tab's bootstrap. Concurrent
  fresh contexts remain independent. Expired/unknown cookies deny without renewal.
  Lost COMMIT acknowledgement returns no cookie and does not roll back known or
  possibly committed work. Retained capacity denies new tokens without deleting
  existing context evidence. No cleanup worker is introduced.
- services/auth/src/credentials/password-reset-rate.service.ts and additive
  migration20261219_reset_rate_admission: C-first serialized rolling-hour admission,
  five per normalized email and twenty per independently trusted client IP.
  Email suppression counts toward IP admission; IP-throttled work does not issue.
  Counts include absent addresses. Email/IP use purpose-separated HMAC-SHA256 with
  an explicitly supplied32-byte key and matching persisted key fingerprint.
  Caller/operation identity is immutable; exact retries return the retained result,
  changed binding conflicts, capacity blocks new work. No raw address/IP is stored.
  Control defaults disabled. No env reader, live authority, key rotation, deletion
  or production limits are supplied. Changing key/version requires separate review
  preserving both rate continuity and unresolved identities.
- browser-account-adapter.ts: explicit v1 issuer policy marker; legacy issue port
  removed from browser composition. Availability checked before account lookup.
  Rate decisions precede reserve/issue. Reservations must echo the rate operation;
  retained reservations never issue again. Account-specific uncertainty preserves
  original work and yields generic202 processing acceptance, never delivery proof.
  Existing reset consumption performs password/session changes atomically.
- account-http.ts: invalid/expired/used/superseded token400 INVALID_RESET_TOKEN;
  trusted-IP exhaustion429 RATE_LIMITED; uncertain confirmation503
  PASSWORD_RESET_UNCONFIRMED with recovery:PENDING. Password/DTO errors remain
  INVALID_REQUEST. No native IDs, tokens or credentials are disclosed.
- reset-notification.client.ts: exact Member3 v1 POST body, Idempotency-Key=requestId,
  original-request GET and notification-ID cancellation POST. Separate submit/read/
  cancel authority bindings, fresh assertion for each explicit invocation,5s total
  local deadline, strict bounded metadata-only responses, no redirects or automatic
  retries. Missing/mismatched/denied/unavailable outcomes remain recovery-pending;
  none permits replacement issuance. No SMTP transport is duplicated or activated.

## Extension points and owners

| Owner | Required input / code attachment | Current boundary |
|---|---|---|
| Member1 + Member2 | ReviewedPreauthProofVerifier.verify and proofProtocolVersion; canonical commitment and encoding of BoundPreauthProof | Missing verifier/version returns503 PAYLOAD_PROOF_UNAVAILABLE. Typed binding alone is not a wire proof. Fixture codec is labelled synthetic. |
| Member1 | Mount reviewed bootstrap into client-context runtime, durable operation/payload association, cookie ordering and encrypted authenticated custody | preauth handler is unmounted; old admission custody/orchestrator accepting blockers remain unchanged. Anonymous selectors cannot select authenticated credentials. |
| Member1 + Member2 | Versioned category/location/shiftType values, population authority/schema | packages/bff/job-filters.ts syntax port and services/marketplace/src/marketplace.ts explicit denial remain unchanged. No guessed values or partial matching. |
| Member2 + Member4 | ResetRateAuthority resolving original operation and trusted ingress IP, current local grants, HMAC custody, bounded retained budget, restricted roles | No default authority or production configuration. Incoming headers alone are insufficient. Admission decisions do not grant account/payload authority. |
| Member1 + Member2 | BrowserResetRequestAuthority requireAvailable/reserve/uncertain/deliver and resetRateProof | Must preserve original durable intent across timeouts; no automatic issue/replacement. Joint account-enumeration/timing tests required before accepting composition. |
| Member2 + Member3 + Member4 | ResetNotificationAuthority; separately registered submit/read/cancel proof; exact approved resetOrigin/resetPath and sender | Matches docs/api/notification-password-reset-v1.md. Tested loopback HTTP uses synthetic assertions; real Notification authority, SMTP/Mailpit and deployment TLS are not verified here. |

BoundPreauthProof includes version, caller, separate service/application audiences,
context/epoch, operation ID, action, POST path, payload commitment and deadline.
Verification rechecks context/CSRF after asynchronous proof validation. It does not
supply replay consumption, canonical payload encoding or browser continuity. The
accepting adapter must compose these independently; matching request fields is not
authority. Historical recovery and cancellation require their own grants.

BFF pre-auth SQL must be applied explicitly to a dedicated BFF database/schema;
Auth migration belongs to Auth only. Tests use disposable owner fixtures and do
not establish new least-privilege deployment grants. Existing JNP restricted-role
regressions remain in the Auth harness. Session/recovery cookie delivery, durable
AEAD credentials and logout remain gated pending Phase2A. No authenticated cookie
is emitted by the new pre-auth component; it is not __Host-gigzlk-recovery.

## Verification

- Auth unit: npm test --prefix services/auth -- --runInBand:903 tests/65 suites passed.
- Auth HTTP: npm run test:e2e --prefix services/auth -- --runInBand:86 tests/9 suites passed.
- Auth build and tsc --noEmit passed. Prisma generation used a dummy non-routable
  DATABASE_URL; no connection is made by generate/build.
- Auth PostgreSQL: node services/auth/scripts/check-refresh-persistence-review.cjs:
  100 groups passed, including five new reset-rate groups and existing JNP/E6 coverage.
- BFF: npm run test:bff --prefix apps/marketplace:210 tests passed.
- Pre-auth: node apps/marketplace/scripts/run-preauth-tests.mjs:11 tests passed
  (one parent plus ten nested cases), actual PostgreSQL storage and synthetic epoch/proof authority.
- BFF typecheck/lint passed. Auth authored-source lint passed with generated Prisma
  output excluded. The broad raw lint glob initially reported generated-code formatting
  and new-file formatting; changed files were fixed without editing generated files.
- Initial embedded-PostgreSQL startup and a Node strip-only syntax check failed;
  the runner now uses Docker like the existing Auth harness, and the class uses
  erasable TypeScript syntax. TCP readiness now waits for the final server rather
  than the transient initialization server. Final reruns pass.
- Not run: actual Notification service grants/SMTP/Mailpit, accepting browser custody,
  end-to-end login/logout, catalogue population, or production activation.

The pre-auth runner creates and destroys only its own Docker PostgreSQL container;
the Auth persistence harness owns a separate disposable cluster and actual migrations.
No shared developer database or mail provider is used.

## PR346 review follow-up

Exact head b155423840f615578f7e614f37ece1fc0c7029ce now supplies the candidate
shared catalogue. Its exact pure source is included as a dependency; explicit
Marketplace composition may pass that module as jobCatalogue for unknown400
versus known-but-unpopulated503 validation. No normal runtime provider is changed.
See [exact differences and review evidence](../api/member2-pr346-alignment-review-v1.md)
for opaque ID/store-port, proof, first-cookie and cookie-expiry gaps. The renamed
postgres-preauth-context.ts/sql are isolated implementation files; Member1 retains
preauth-context.ts as the proposed contract/factory location. No accepting Auth
adapter or production activation is claimed.

## Re-audit: uniform durable reset acceptance

Browser requestReset now awaits only global readiness, account-independent rate
admission and PasswordResetRequestService.record acknowledgement. Neither account
reservation, v1 issuance, mail delivery nor uncertain worker settlement is invoked
or awaited on the browser path. Suppressed addresses are durably recorded too.
The generic202 acknowledges processing custody only, not account existence, reset
issuance or email delivery. Missing/unconfirmed durable ACK remains uniformly
unavailable; it cannot fabricate202 or create a replacement identity.

The additive20261219_reset_request_queue migration creates a disabled control and
retained request table. A separately supplied request-custody key derives distinct
AES-256-GCM and HMAC-SHA256 subkeys using HKDF domain labels. Email is encrypted
with caller/operation/key-version AAD; no raw reset token, password or account ID
is persisted. The request references its exact rate admission, not Account.
Changes to immutable binding/ciphertext and DELETE/TRUNCATE are denied. The table
has a configured retained limit; unresolved and terminal identities have no auto
cleanup. Production key custody, rotation/retention/deletion and restricted new
worker grants remain unconfigured/default-denying and require review.

CLAIM is an independent local permission and moves PENDING to PROCESSING once.
Suppressed requests cannot be claimed. PROCESSING, UNCERTAIN and DONE are never
automatically reclaimed. A lost claim acknowledgement retains PROCESSING, not
permission to issue again. Explicit worker processing uses its own signal/current
authority and the same operation ID. Existing issuance requires reconciliation,
never another issue. SETTLE requires independent authorization; UNCERTAIN remains
retained, and DONE means worker processing ended, not browser/provider receipt.
No worker loop, production module binding, accepting proof or mail sender is started.

BrowserResetRequestAuthority.record must bind the already verified original
payload/operation to the queue. PasswordResetRequestService takes independent
RECORD/CLAIM/SETTLE proofs and rechecks current local grant evidence under C/control
locks. Browser-grant reuse does not grant worker authority. The current-authority
ports remain abstract/default-denying in runtime; test bindings are synthetic.

Cross-layer regressions load the real BFF handler and built Auth adapter using
virtual timers. Known and absent addresses return the same202 before advancing
the five-second deadline while independent reservation, issue, delivery or
uncertain settlement is withheld; the original request remains retained beyond
six seconds. That bridge uses a labelled request-store model. The five new real
PostgreSQL groups separately verify actual encrypted custody, one claim, changed
binding rejection, lost COMMIT ACK, suppression/capacity and lock-wait revocation.

Build Auth before running the bridge explicitly:

    node --conditions=react-server --test apps/marketplace/server/auth/reset-acceptance.integration.ts

The ratified four alignment decisions and exact deferred diffs are in
[the post-346 re-audit](../api/member2-pr346-alignment-review-v1.md). No inferred
UUID conversion, unreviewed payload encoder or unsafely accepted first cookie is
introduced to finish this timeout fix.

## Re-audit verification on rebased main a6a94aa

- Auth unit912 tests/65 suites; HTTP86/9 suites: passed.
- Auth PostgreSQL105 groups: passed, including5 new actual durable-request groups.
- Marketplace72 PostgreSQL/HTTP tests plus9 runtime tests: passed.
- BFF221 tests, pre-auth PostgreSQL11 tests, and real BFF/native reset-acceptance
  bridge8 deterministic cases: passed. The bridge's store/authority are synthetic;
  the real encrypted queue and PostgreSQL transaction evidence are separate.
- Auth build, Auth/BFF typecheck, Auth authored-source lint (generated Prisma code
  excluded), BFF lint and whitespace checks: passed. Marketplace build is part of
  its test runner and passed. No environment activation or real mail was exercised.
- The real BFF/native bridge covers both account classes with withheld reservation,
  issuance, delivery and uncertain settlement, without advancing the browser timer
  before202. It also verifies retained original work after6seconds.

New request RECORD/CLAIM/SETTLE capabilities are internal isolated ports, not new
registered production service grants. Production module/worker wiring, key custody,
restricted-role grants and independent restore protection for this retained queue
remain unconfigured/default-denying.
