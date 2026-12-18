# Member 2 supported Auth/backend activation increment

Status: IMPLEMENTED_ISOLATED_REVIEW_ONLY. Baseline main dea9b5b729cd2972f461ffcb99a7dbca0559476a
includes merged #336, #337, #338, #339 and #340. No commit, push, PR, deployment,
shared database change or runtime unlock is part of this working-tree increment.
Policy-design approval in auth-continuity-reset-custody-policy-v1.md is not a wire
protocol, accepting authority or environment activation approval.

## Implemented supported scope

- Isolated current/retiring Auth public-key ring, real signature verification and
  public-only JWKS. Signing always uses the existing current private key.
- New unmounted PasswordResetV1Service: exact30-minute database-clock TTL,
  account-serialized supersession and retained supersededAt evidence. Existing
  consumption rejects superseded proofs, changes credentials/generation and revokes
  sessions atomically. Additive migration only; earlier migrations remain untouched.
- Explicit protected/public search dispatch compatible with Member1's required sort
  selector. Anonymous parser/SQL visibility remains unchanged. No accepting private
  provider, authenticated cookie, CSRF bootstrap or new actor/role inference.

## Key ring format and limits

AUTH_ACCESS_VERIFICATION_KEYS_FILE now has an isolated test/development reader.
Its absence preserves existing single-key behavior. Production rejects a configured
ring; this is not production rotation or a hot-reload/revocation mechanism.
Exact manifest keys: version=1, publishedAt, lastSignedAt, retiringKid,
retiringPublicKeyFile. Both timestamps are strict UTC milliseconds; lastSignedAt
must not exceed publishedAt. File and retiring PEM paths must be absolute. The
small metadata file uses the existing strict duplicate-key decoder (2KiB cap).
Only one retiring RSA public key is supported, >=2048 bits, distinct key and kid;
private/concatenated/malformed PEM and unknown fields fail closed.

Current key stays in AUTH_ACCESS_* signing configuration. No retiring private key
is loaded. Signer waits300seconds after declared publishedAt; retirement is
lastSignedAt+600seconds, derived from current access lifetime and zero expiry
leeway. The publication/last-signing times are integrity-critical operator
attestations, NOT proof that replicas actually published or stopped signing.
Before any accepting environment, Member4 must quiesce old signers, establish
actual publication/cache observation, independent restore/fencing and revocation
ordering. A restored manifest cannot authorize itself. Existing downstream JWKS
retrieval/cache limits are preserved (3s/32KiB/8keys, hard freshness300s); the
policy's proposed2s/64KiB/4-key receiver settings are not silently substituted.

## Reset and delivery boundary

PasswordResetV1Service requires explicit independently verified ResetV1Authority;
missing authority denies before storage. It is not mounted in AppModule or the
browser runtime. The existing browser adapter still requires original durable
request/payload/CSRF admission and delivery ownership; do not directly attach this
primitive as an email-selected or automatically retried endpoint.

V1 issuance uses C -> Account ordering, rechecks authority after waits and atomically
supersedes only after eligible new issuance. Consumed proofs retain consumption
history, and invalid/denied issuance cannot supersede old proofs. Consumption uses
existing C/account/session/proof locks and rechecks database time. The legacy
internal issuer remains for existing isolated callers; review every writer and
retire/limit that path before claiming all reset issuance follows v1. No new token
or password is stored in operation metadata or logs. This primitive does not
implement payload idempotency, throttling, uniform email suppression or delivery.

Existing Notification SMTP supports email verification only; no reviewed reset
submission/template/recovery contract is present. Its LOCAL_SANDBOX is test-only,
requires loopback plus configured credentials, and is not a production fallback.
No SMTP adapter is duplicated, no sender/worker enabled, and no email is sent.
A reset email must not be put into the verification template or a plaintext outbox.

## Anonymous and protected search coexistence

Same browser GET /api/v1/jobs, explicit dispatch (selector is NOT authority):

| Selection | Query | Server boundary |
|---|---|---|
| Anonymous | q?, after?, limit? only | Existing createAnonymousJobs -> public OPEN projection; no cookies/assertions forwarded |
| Protected | sort REQUIRED, optional q/after/limit/minPay/maxPay/category/location/shiftType | Existing authenticated business BFF -> native /internal/v1/marketplace/jobs; independently current session/action/disclosure required |

Cookie/header presence never selects protected search: sort is the explicit intent
selector. A public request does not first try Auth; a failed protected request is
never converted into a public one.

Sorts: id_asc,id_desc,pay_asc,pay_desc,newest,oldest. minPay/maxPay are inclusive
integer LKR publisher-budget minor units1..2147483647, min<=max; map to native
minBudgetMinor/maxBudgetMinor. Limits1..100/default20. Canonical UUID cursor is
exclusive; numeric/date sorts tie-break by UUID in matching direction. Changing
selectors/order drops the old cursor in Member1's existing client.

Protected selectors without sort deny400. Invalid auth/permission/unavailability
return existing401/403/503 and NEVER retry/fall back anonymously. Unknown selectors
remain invalid400 in the receiving schema, not a relaxed anonymous allowlist.
category/location/shiftType remain unavailable503 JOB_FILTER_NOT_AVAILABLE because
schema/authoritative population is absent; no fake taxonomy or free-text inference.
That is the native error code; the BFF retains its existing503 AUTH_UNAVAILABLE /
recovery:PENDING mapping rather than forwarding native error bodies.
All responses no-store; there is no shared authenticated response cache.
Normal private provider remains denying503. Gateway's current exact jobs GET route
can retain its destination; Member2/4 must review accepting protected attachment.
No UI source/styling or gateway allowlist/credentials are changed here.

## Actual configuration handoff (names only)

No real env files/keys/SMTP credentials are created. Runtime roles must not own
migrations/provisioning. Paths below refer to each owning container, not host paths.

| Owner / key | Purpose and expected format | Required / default | Classification / restrictions |
|---|---|---|---|
| Auth DATABASE_URL | PostgreSQL URL, service-owned restricted runtime role, reachable database hostname | Required; no default | Secret; migration credentials separate; never BFF/browser |
| Auth AUTH_ACCESS_SIGNING_KID | Current registered kid,1..64 ASCII id chars | Required with signing files; otherwise unavailable | Non-secret, integrity-critical |
| Auth AUTH_ACCESS_PRIVATE_KEY_FILE | Existing current PKCS8 RSA PEM path | Required for signing | Secret file, read-only Auth mount only |
| Auth AUTH_ACCESS_PUBLIC_KEY_FILE | Matching SPKI public PEM path | Required with private file | Public integrity-critical, readable within Auth container |
| Auth AUTH_ACCESS_TOKEN_ISSUER | Exact configured token issuer | Required for validation; no implicit issuer | Non-secret; must match downstream trusted configuration |
| Auth AUTH_ACCESS_VERIFICATION_KEYS_FILE | Absolute strict manifest path described above | Optional; absent=single-key behavior | Public metadata/integrity-critical; test/development only; rejects production |
| Auth NODE_ENV | test or development for isolated ring | No ring enabled implicitly | Non-secret; production denies ring; not a domain permission |
| Auth AUTH_ASSERTION_KEYS_FILE | Existing public-key registration JSON | Unprovisioned default denies | Public integrity-critical; no private assertion key; no inferred domain action |
| Auth AUTH_OPERATIONS_SERVICE_ISSUER | Existing exact Operations session-check registration | Optional; absent no grant | Non-secret; cannot authorize reset or login payloads |
| Auth AUTH_RECOVERY_REGISTRATIONS_FILE | Existing cancellation-only manifest | Absent/unprovisioned by default | Integrity-critical; independent grant/restore checks remain |
| BFF MARKETPLACE_BFF_ORIGIN | Exact browser origin, e.g. gateway loopback origin | Required for mutations, insufficient alone | Non-secret; same origin must be used by browser/CSRF/custody |
| BFF MARKETPLACE_PUBLIC_JOBS_ORIGIN | Fixed trusted native Marketplace origin | Optional; absent disables optional anonymous adapter | Non-secret; HTTPS or explicit loopback HTTP only; container DNS alone does not grant an HTTP exemption |
| Marketplace MARKETPLACE_DATABASE_URL | Own PostgreSQL URL with restricted runtime role | Required | Secret; no cross-service DB credentials |
| Marketplace MARKETPLACE_ANONYMOUS_JOBS_ENABLED | Exact true/false | false | Non-secret; explicit non-production only; no mutation authority |
| Marketplace CORE_SPINE_RUNTIME_PROFILE | Existing DISABLED / REVIEWED_NON_PRODUCTION | DISABLED | Non-secret; profile alone cannot install accepting authority |
| Email owner EMAIL_DELIVERY_ENABLED / NOTIFICATION_WORKER_ENABLED | Existing exact boolean controls | false | Non-secret; remain disabled; neither is set by this increment |
| Email owner SMTP_ADAPTER | Existing SMTP / LOCAL_SANDBOX | No enabled adapter by default | Non-secret; sandbox only NODE_ENV=test and127.0.0.1 |
| Email owner SMTP_HOST / SMTP_PORT | Reachable SMTP hostname and decimal port1..65535 | Required when enabled | Non-secret; local sink hostname must satisfy current adapter constraints |
| Email owner SMTP_USER / SMTP_PASS | Existing SMTP authentication | Required when enabled (including sandbox) | Secret; mounted/injected by owner, never browser/logs/source |
| Email owner SMTP_FROM / SMTP_TLS_MODE | Valid sender and TLS / STARTTLS | Required for SMTP; sandbox explicitly ignores TLS | Sender non-secret; provider TLS validated; EMAIL_FROM alias unsupported |

No BFF_AUTH_*, BFF_CUSTODY_*, bootstrap, payload-proof, SMTP-reset or protected
search activation env variables are invented. Those configurations remain typed
ports/undecided contracts, not implemented env readers. Existing timeouts are code
limits, NOT env knobs: Auth pool5/connection-query-statement2s; Marketplace pool5/
connection2s/query5s/statement4s; native SMTP connection/greeting/socket5s. No timeout
was loosened to make a test pass. Local Docker activation remains a separate review;
this work starts only owned disposable PostgreSQL test containers, never shared DBs.

## Exact remaining decisions / ready-to-share coordination

Members1/4: freeze client-context pre-auth response, cookie name/attributes/TTL,
rotation and cross-tab/replay behavior. Freeze original caller/context/payload
proof issuance/canonicalization/version/lifetime for requirePayloadBinding and
requireVerificationBinding. DTO validation is not that proof. Specify encrypted
credential custody/key/restore and cookie delivery/receipt fencing before accepting
login or register/reset. Current stores/handlers remain denying; no duplicate
credential store or ad-hoc password digest/idempotency encoding was introduced.

Member3 with Members2/4: provide reset mail template/submission/lookup/cancel,
original delivery identity and uncertain acknowledgement recovery, uniform
existing/absent/throttled/outage response rules and reviewed encrypted transient
mail custody if required. Approve exact invalid/used/expired reset and uncertain
commit/lookup errors before browser attachment. No SMTP sink evidence is claimed.

Members2/4: review the explicit protected-sort dispatch and current/retiring
manifest format/operator attestations; approve environment-specific pool/TLS,
publication/cache/retirement and independent restore measurements. Production and
unconfigured providers stay default-denying. Existing session/recovery cookies and
CANCEL_ADMISSION versus CANCEL_LOGIN namespaces are unchanged.


## Verification commands and evidence

- npm.cmd run build --prefix services/auth: Prisma generation and Nest build passed.
- npm.cmd test --prefix services/auth -- --runInBand:895 tests /64 suites passed.
- npm.cmd run test:e2e --prefix services/auth -- --runInBand:86 tests /9 suites passed.
- node services/auth/scripts/check-refresh-persistence-review.cjs:95 isolated real
  PostgreSQL groups passed, including5 new v1 TTL/supersession/revocation/expiry/
  both-order cases. Schema permissions/driver/restore fixtures remain synthetic where
  identified by that harness; no accepting runtime grant or SMTP evidence is implied.
- node infrastructure/member2/check-core-spine.cjs --anonymous-jobs-only:
  Marketplace72 PostgreSQL/HTTP tests and9 runtime tests passed. Owned evidence:
  D:/gigzlk-member2-core-spine-temp-20261212/gigzlk-member2-core-y2V0xU.
- npm.cmd run test:bff --prefix apps/marketplace:206 passed (3 new dispatch cases).
  Dispatch unit authorities are synthetic; existing StepC local HTTP and custody
  suites remain distinctly labelled. No new real authenticated browser custody.
- apps/marketplace typecheck, lint and production build passed. Auth scoped ESLint,
  production tsc and script syntax/whitespace passed. Build keeps all normal gates
  denied and does not establish real origin/session/cookie/delivery readiness.
- An initial v1 ordering test failed due to queue-count synchronization; it was
  replaced with explicit acquired-transaction barriers and actual blocked-writer
  observation. Both commit orders then passed without changing production timeouts.
  Initial scoped lint findings were corrected; final checks are recorded as passed.

Not run/not implemented: SMTP/Mailpit integration and email-provider failure/retry,
accepting pre-auth CSRF/bootstrap or encrypted credential/cookie delivery, payload
proof/canonicalization conformance, UI browser acceptance, combined optional gateway
stack, live key rotation or independent restore activation. No shared/deployed DB,
real email recipient, grant, key, environment or outbox was activated. Requests
needing these unresolved protocols continue to fail closed.
