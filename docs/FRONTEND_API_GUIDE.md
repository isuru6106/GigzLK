# Frontend API integration and endpoint reference

Source snapshot: `origin/main` at `f5c4c75f7ac933b9251efab23e1629756a2d23a8` (14 December 2026). This is a static code reference, not an activation approval or a claim that a deployment has passed end-to-end acceptance. Examples below use synthetic identifiers and data. Responses described as conditional require the corresponding authority, persistence and runtime composition to be installed and reviewed.

Quick links: [setup](#2-frontend-setup-environment-cors-and-addresses), [browser BFF](#3-browser-bff-reference), [Auth/User](#5-native-auth-and-user-services), [Marketplace](#6-native-marketplace-jobs-applications-and-offers), [Contract](#7-contract-cross-service-interfaces), [Payment/PayHere](#8-payment-ledger-refunds-and-payhere-sandbox), [Chat/Notifications](#9-chat-http-socketio-and-notification-inbox), [Operations](#10-operations-schedules-attendance-and-emergency-replacement), [Reviews](#11-reviews-private-policy-gates), [Learning](#12-learning-courses-progress-assessments-and-badges), [Crew](#13-crew-dispatch-groups-invitations-staffing-and-batches), [Disputes](#14-disputes-case-lifecycle-and-reads), [ML](#15-aiml-matching-embeddings-and-offline-outputs), [events](#16-backend-event-catalogue-not-browser-subscriptions), [integration gaps](#17-integration-checklist-and-unresolved-contracts).

## 1. Read this before integrating

There are three different HTTP surfaces. They must not be treated as interchangeable:

| Surface | Current behavior | Frontend use |
| --- | --- | --- |
| Next.js Marketplace BFF, same origin, `/api/v1/...` | Explicit Auth handlers, listing cancellation handler and generic business catch-all exist. Normal dependency providers deny; generic business requests return `503 {"code":"AUTH_UNAVAILABLE","recovery":"PENDING"}`. | Use the declared browser paths below when reviewed wiring is supplied. Never forward client-supplied principal, role or service-assertion headers as authority. |
| Native backend controllers | Mounted service paths are catalogued below; most business authorities deny by default. Some routes exist only under a module flag/profile. | Backend/BFF implementers only unless a separately reviewed public route is installed. A native `/api/v1` prefix does not make it a gateway route. |
| Nginx gateway | Public listener `8080` returns **404 for every path**. Private TLS `8443` has an isolated Auth allowlist forwarding to `mock:3006`. | **No full public gateway business path is configured at this snapshot.** Do not prefix native paths with a guessed gateway URL. |

The gateway's only permitted private paths are exact POSTs to `/internal/v1/auth/login`, `/internal/v1/auth/refresh`, `/internal/v1/auth/session/check`, `/internal/v1/auth/logout`, `/internal/v1/auth/logout-all` and `/internal/v1/auth/mfa/challenge`, with no query string. It forwards the URI unchanged, requires a bounded Bearer assertion, does not retry, and suppresses upstream `Set-Cookie`. This is an isolated mock configuration, not evidence that these Auth business controllers are mounted in the normal Auth application. Admission cancellation, registration, JWKS, WebSocket and all other business routes have **no gateway mapping**.

Sources: [gateway](../infrastructure/gateway/nginx.conf), [gateway test composition](../infrastructure/gateway/compose.test.yaml), [normal BFF wiring](../apps/marketplace/server/upstreams/runtime.ts), [normal Auth BFF wiring](../apps/marketplace/server/auth/runtime.ts), [BFF dispatcher](../packages/bff/http.ts).

### Authentication and roles

Browser calls use same-origin BFF session custody. There is no approved instruction to store an access token in localStorage, manufacture a cookie, submit `userId`/`role` headers, or mint service assertions in the browser. The current normal BFF providers cannot complete login/session delivery.

Native service calls use the authority specified by each controller: a verified user credential, an action-scoped service assertion/delegation, or a request-bound domain proof. `WORKER`, `PUBLISHER` and `ADMIN` are product roles, **not trusted request fields**. An active role alone does not authorize a resource. Resource ownership, current session, action, audience, revision and disclosure checks still apply. Admin audience/MFA is separate from Marketplace audience. Contract read scopes cannot mutate contracts or release payments. Auth login admission cancellation grants cannot close Marketplace listings.

### Conventions

- Paths in the BFF table are browser paths; paths in every native table are full service-local paths. **Gateway path: not configured** applies to every native business row, except the isolated private Auth allowlist explicitly described above.
- `UUID` means the identifier validator for that service; Learning/Crew and several cross-service wires require canonical lowercase. `ISO` means a timezone-bearing timestamp; use UTC millisecond `Z` form where a wire requires it.
- JSON examples are examples of shapes, not real records. Tables use `?` for optional fields, `null` for explicitly nullable values and `A | B` for a union. This is a compact schema notation, not an OpenAPI document.
- Money `*Minor` strings are integer minor units; never parse through floating point. Marketplace's original `budgetMinor` is a JSON integer. PayHere form amounts use exactly two decimal places. Do not silently interchange these types.
- Keep original operation/idempotency identities and payload bindings after timeouts. An uncertain response does not prove rollback and does not permit a replacement operation or automatic retry of a hosted checkout form.
- Successful native Nest POSTs are `201` unless overridden below; Spring business routes and explicit overrides are `200`. BFF generic operations project successful upstream results to `200`.

## 2. Frontend setup, environment, CORS and addresses

From the repository root, with the repository-pinned Node/npm versions installed:

```powershell
npm --prefix apps/marketplace ci
npm --prefix apps/marketplace run dev
```

The script binds `127.0.0.1:3000`. These commands start the frontend only; they do not enable backend transports or authorize runtime adapters.

| Setting | Where it is consumed | Current requirement |
| --- | --- | --- |
| `MARKETPLACE_BFF_ORIGIN` | Marketplace **server-side** Auth runtime | Canonical browser origin, for example `http://localhost:3000` if that is the address actually used. `http://127.0.0.1:3000` is a different origin. Setting it alone does not replace denying dependencies. |
| API Gateway base URL | No Marketplace `.env.local` consumer is implemented for this | Do not invent `NEXT_PUBLIC_API_GATEWAY_URL`; browser business clients use relative BFF paths. Internal client origins are typed server configuration. |
| WebSocket base URL | Reviewed realtime profile supplies `origin` programmatically | No implemented Marketplace `NEXT_PUBLIC_SOCKET_URL` variable. Normal realtime profile remains disabled. |
| PayHere merchant ID / sandbox flag | Payment server configuration, not Marketplace `.env.local` | Returned checkout form contains the public merchant ID and sandbox action only after server authorization. No frontend env key is required by current code. |
| `PAYHERE_MERCHANT_SECRET` | Payment server only | Never put in `.env.local` exposed through `NEXT_PUBLIC_*`, a browser bundle, response or log. |

There is no `apps/marketplace/.env.example` at this revision. Do not copy service database credentials, signing private keys, SMTP credentials or PayHere secrets into the frontend. See [frontend scripts](../apps/marketplace/package.json), [Auth runtime](../apps/marketplace/server/auth/runtime.ts), [realtime client](../apps/marketplace/lib/realtime/chat.ts) and [Payment example](../services/payment/.env.example).

**CORS:** no general backend/gateway CORS allowance for `http://localhost:3000` is configured. The BFF enforces same-origin `Origin`/`Sec-Fetch-Site`; mutations also require a separately verified CSRF token. That is not cross-origin CORS permission. Chat uses the explicit `CHAT_SOCKET_ORIGINS` allowlist; do not assume localhost is included. The realtime client uses `withCredentials: true`, but an accepting cookie handshake is still a separate unmet contract.

### Shared development infrastructure versus isolated tests

| Configuration | Actual addresses / scope |
| --- | --- |
| [`infrastructure/docker/compose.yaml`](../infrastructure/docker/compose.yaml) | Project `gigzlk-local`; `postgres`, `redis`, `kafka`, optional `ml-service`. PostgreSQL host `127.0.0.1:${POSTGRES_HOST_PORT:-5433}` -> container `postgres:5432`; Redis host `127.0.0.1:${REDIS_HOST_PORT:-6379}` -> `redis:6379`; Kafka host `127.0.0.1:9092`, container clients `kafka:29092`. Default Compose network is project-scoped. |
| Same file, profile `ml` | Host `127.0.0.1:8001` -> ML container `8000`. The base PostgreSQL image is `postgres:17-bookworm`, **not automatically pgvector-enabled**. |
| [`compose.vector-dev.yaml`](../infrastructure/docker/compose.vector-dev.yaml), [`compose.vector-host.yaml`](../infrastructure/docker/compose.vector-host.yaml) | Separate vector-development overlays; inspect before use. Synthetic vector bootstrap is not real-data validation or an application migration. |
| [`compose.auth.yaml`](../infrastructure/docker/compose.auth.yaml) | Auth-specific composition; not a browser authentication activation switch. |
| [`infrastructure/gateway/compose.test.yaml`](../infrastructure/gateway/compose.test.yaml) | Isolated gateway/mock tests, not a shared business gateway. |

If the shared development stack is intentionally wanted and the required local secrets have already been provisioned, its non-destructive startup command is:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d postgres redis kafka
```

This command is documented for setup, **was not run for this guide**, and is not sufficient to start business services. PostgreSQL bootstrap scripts run on initial volume creation; do not reset an existing database to rerun them. Services own their schemas/migrations; use their README migration instructions and restricted runtime identities. Never substitute migration-owner access for runtime access. There is no single Compose command that enables every business service.

Service example ports are not a collision-free all-services plan: Payment and Contract examples both use `3010`; Marketplace and Chat examples both use `3012`. Override explicitly before running concurrently. Learning defaults `3013`, Crew `3014`, Notification `3011`, Operations `3020`, Reviews `3021`, Dispute `8080` (also conflicts with public gateway). User example uses `3002`. Read each service's `.env.example`/startup validator; do not infer a gateway upstream from these numbers.

## 3. Browser BFF reference

All generic business rows below are **declared but normally disconnected**: current response is `503 AUTH_UNAVAILABLE / recovery:PENDING`. The success examples in section 4 apply only to reviewed composition. GETs carry no body. JSON mutations require `Content-Type: application/json`, same-origin admission, `x-csrf-token` and server-side session/resource verification; maximum body is 32,768 bytes, with duplicate JSON keys and unsupported fields rejected. IDs are path selectors, never authority. Successful responses are `Cache-Control: no-store`.

Sources: [HTTP dispatcher](../packages/bff/http.ts), [base request/response schemas](../packages/bff/service-contracts.ts), [domain reads](../packages/bff/owner-contracts.ts), [domain mutations](../packages/bff/owner-actions.ts).

| Method and browser path | Query / exact request body | Required current authority | Conditional success |
| --- | --- | --- | --- |
| GET `/api/v1/client-context` | No query | Independently verified session/pre-auth continuity and audience; normal pre-auth bootstrap remains unavailable; isolated PostgreSQL lifecycle component now exists | `200 {"csrfToken":"..."}`; opaque token, not session proof |
| GET `/api/v1/jobs` | `q?` <=120, `after?` canonical lowercase UUID, `limit?` 1..100; no budget filters in BFF | Optional anonymous OPEN-job read composition (below) | `200 JobPage` |
| GET `/api/v1/jobs/:id` | Canonical lowercase UUID; no query | Optional anonymous OPEN-job read composition (below) | `200 Job` |
| POST `/api/v1/jobs` | `{requestId:UUID,title,description,budgetMinor:int}` | Current publisher publish permission | `200 Job` |
| POST `/api/v1/jobs/:id/applications` | `{message:string}` | Current worker/application permission | `200 Application` |
| GET `/api/v1/contracts/assignments/:id` | UUID | Assignment lookup permission | `200 Assignment` |
| GET `/api/v1/payments/:id` | UUID | Payment participant read permission | `200 Payment` |
| POST `/api/v1/payments/:id/approve` | `{idempotencyKey:string}` | Current completion/approval authority | `200 Payment`; no bank payout claim |
| POST `/api/v1/chat/conversations` | `{assignmentId:UUID}` | Current assignment membership | `200 {conversationId:UUID}` |
| GET `/api/v1/chat/conversations/:id/messages` | `after?` nonnegative decimal string | Current conversation membership | `200 MessageView[]`; nullable tombstones preserved |
| POST `/api/v1/chat/conversations/:id/messages` | `{requestId:UUID,text:string}` | Current membership and send permission | `200 MessageView` |
| GET `/api/v1/operations/assignments/:id/schedules` | Required `from`, `until` ISO | Delegated assignment schedule read | `200 {schedules:Schedule[]}` |
| GET `/api/v1/learning/courses/:id` | UUID | Course read/disclosure | `200 DomainSummary` |
| GET `/api/v1/learning/courses/:id/progress` | UUID | Own learner progress/disclosure | `200 DomainSummary` |
| GET `/api/v1/learning/badges/:id` | UUID | Badge verification/disclosure | `200 DomainSummary` |
| POST `/api/v1/learning/enrolments` | `{operationId:UUID,courseId:UUID,publishedRevision:int}` | Enrol permission for exact published version | `200 DomainSummary` |
| POST `/api/v1/learning/courses/:id/progress` | `{operationId:UUID,courseId:UUID,lessonId:UUID,expectedRevision:int}`; course IDs must agree | Own acknowledgement permission | `200 DomainSummary` |
| GET `/api/v1/crew/groups/:id/members` | UUID | Crew leader read/disclosure | `200 DomainSummary` |
| GET `/api/v1/crew/staffing/:id` | UUID | Staffing owner read/disclosure | `200 DomainSummary` |
| GET `/api/v1/crew/assignments/:id` | Operation UUID | Assignment operation read/disclosure | `200 DomainSummary` |
| POST `/api/v1/crew/groups` | `{operationId:UUID,crewId:UUID,name:string}` | Crew creation permission | `200 DomainSummary` |
| POST `/api/v1/crew/groups/:id/join` | `{operationId:UUID,crewId:UUID}`; IDs agree | Invited worker join permission | `200 DomainSummary`, state `JOINED`; not work acceptance |
| GET `/api/v1/disputes/:id` | UUID | Case read/disclosure | `200 DomainSummary` |
| GET `/api/v1/disputes/:id/history` | `afterVersion?` nonnegative decimal; `limit?` must be `25` | Case history permission | `200 DomainSummary[]` |
| POST `/api/v1/disputes` | `{operationId:UUID,correlationId:UUID,assignmentId:string,reasonCode:string,description:string}` | Participant open-case permission | `200 DomainSummary` |

The BFF maps `operationId` to domain `Idempotency-Key`, Dispute `correlationId` to `X-Correlation-ID`, and command bodies to native action discriminators. Payment approval moves `idempotencyKey` to the native header and sends `{}`; do not send browser `idempotencyKey` as a native approval field. Do not call native command URLs through the BFF catch-all and expect passthrough.

### Anonymous Jobs ? Member 2 implementation, 18 December 2026

**IMPLEMENTED_AND_AVAILABLE in explicitly configured non-production composition.**
Normal/unconfigured and production profiles stay unavailable. This is code and
isolated verification availability, not a claim that the shared gateway is running.
Only GET list/detail are anonymous; client-context, applications and other mutations
retain independent session, CSRF and durable authority. No session is manufactured.

- Backend: set server-only `MARKETPLACE_ANONYMOUS_JOBS_ENABLED=true` for the explicit
  non-production Marketplace process. Native GET `/public/v1/marketplace/jobs` and
  GET `/public/v1/marketplace/jobs/:id` select only OPEN rows and public columns.
- BFF: set server-only `MARKETPLACE_PUBLIC_JOBS_ORIGIN` to the fixed trusted native
  Marketplace origin (HTTPS, or loopback HTTP for local use). Browser uses the
  existing relative `/api/v1/jobs` paths. No browser service URL/token is needed.
- List accepts only `q` (nonblank <=120), `after` (canonical lowercase UUID),
  `limit` (decimal1..100, default20). Duplicate/unknown query fields deny400.
  Keyword matching treats %, _ and ! literally. Cursor is exclusive ascending UUID.
- Exact Job DTO: `{id,title,description,budgetMinor,state:"OPEN",revision,publishedAt}`;
  page: `{items:Job[],nextCursor:UUID|null}`. No publisher/account ID, request ID,
  applications, internal evidence or credentials. Dates use UTC ISO serialization.
- Browser results: 200; 400 `INVALID_REQUEST`; 404 `NOT_FOUND` for absent/CLOSED
  detail; 503 `JOBS_UNAVAILABLE` for disabled/malformed/dependency failure. No-store;
  no credential/cookie/service-header forwarding, redirects or automatic retries.
  BFF total fetch/body bound5seconds and response limit1MiB. HEAD/POST are not a
  grant to anonymous access. Gateway receipt/ingress limits are separate.
- Member 4's #337 optional gateway already selects GET jobs list/detail to BFF.
  Member 1 can retain the exact existing browser client/DTOs. Configure the BFF
  origin consistently with that gateway; no gateway, TLS or UI styling changes here.

### Explicit Auth, status and listing cancellation BFF handlers

| Method/path | Request / authorization | Actual or conditional result |
| --- | --- | --- |
| GET `/api/v1/status` | No body | **503** `{"code":"INTEGRATION_NOT_CONNECTED"}`; frontend readiness diagnostic |
| POST `/api/v1/auth/login` | Strict `{email:string,password:string}`, email <=254/password <=1024; body <=4096 bytes; Origin/CSRF/custody checks | Normal `503 AUTH_UNAVAILABLE`. Invalid credentials can return `401 INVALID_CREDENTIALS`; recovery conflict `409 SIGN_IN_RECOVERY_REQUIRED`; uncertain `503 SIGN_IN_UNCONFIRMED`. Isolated issuance does not authorize browser delivery (`AUTH_DELIVERY_NOT_ENABLED`). No documented live `200` token response. |
| GET `/api/v1/auth/session` | Verified server session custody | Conditional `200 {"code":"AUTHENTICATED"}`; `401 SESSION_UNAVAILABLE`, `503 AUTH_UNAVAILABLE` |
| POST `/api/v1/auth/logout` | Verified custody; no business body fields | Conditional `200 {"code":"LOGOUT_COMPLETE"}`; `202 {"code":"BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING"}`; `503 LOGOUT_UNCONFIRMED` or `AUTH_UNAVAILABLE` |
| POST `/api/v1/jobs/:jobId/cancel` | Listing-specific custody/ticket/authority and CSRF; exact `{expectedRevision:int[1..2147483646]}`, <=512 bytes, no query; original identity derived server-side | Conditional `200 {code:"JOB_CLOSED",job:{id,state:"CLOSED",revision:int}}`; normal `503 AUTH_UNAVAILABLE`. Unconfirmed intent retains `recovery:"PENDING",session:"UNCONFIRMED"\|"QUARANTINED"`; `401 SESSION_INVALID`, `403 ORIGIN_DENIED`/`FORBIDDEN`, `409 REVISION_CONFLICT`. Confirmed closure is never silently rolled back. Not an Auth `CANCEL_LOGIN` grant. |

### Auth browser account contracts ? implemented, accepting runtime gated

This increment aligns with Member 4 proposal #338 at
`ecf0b0bd48e676c44f634024d3448e9959e8fb44`, path
`docs/api/auth-continuity-reset-custody-policy-v1.md` on
`docs/member4-auth-continuity-policy`. Status remains
**APPROVED — policy-design only; no runtime activation**. Approval does not install accepting runtime authority.
The normal handlers below return503 `AUTH_UNAVAILABLE`: no accepting provider
is installed by an origin setting. Conditional results require independently
admitted same-context CSRF/payload authority and a durable original mutation intent.

| Browser method/path | Exact JSON DTO (<=4096 bytes; unknown/duplicate keys deny) | Conditional safe result |
|---|---|---|
| POST `/api/v1/auth/register` | `{email,password}`; native email normalization/validation, <=254; password15..128 | 201 `{code:"REGISTERED"}`; pending verification only, no account/session/token |
| POST `/api/v1/auth/verify-email` | `{token}`;64 lowercase hex | 200 `{code:"VERIFIED"}`; no login/session grant |
| POST `/api/v1/auth/password-reset/request` | `{email}`; trimmed ASCII email<=254 | 202 `{code:"RESET_REQUEST_ACCEPTED"}`; policy-processing acknowledgement only, never email-delivery evidence |
| POST `/api/v1/auth/password-reset/confirm` | `{token,newPassword}`; canonical `gpr1.` +43 unpadded base64url chars encoding32bytes; new password15..128 codepoints, <=256 UTF-16 units | 200 `{code:"PASSWORD_RESET_COMPLETE"}` only after confirmed native reset and durable result |

Member 4's current #337 gateway allowlist does not yet forward register, verify-email
or password-reset paths; it must add reviewed exact routes separately. Direct BFF
route availability does not imply gateway availability.

All require POST JSON, exact configured Origin/Fetch Metadata, independently
verified X-CSRF-Token for that original context/action, and current durable intent.
Missing providers return503; pre-dispatch invalid DTO400 `INVALID_REQUEST`,
foreign origin403 `ORIGIN_DENIED`, rejected CSRF403 `FORBIDDEN`. Reset proof syntax or
authoritatively invalid/expired/used/superseded proof returns400 `INVALID_RESET_TOKEN`;
trusted-client-IP exhaustion returns429 `RATE_LIMITED`. Uncertain reset confirmation
returns503 `PASSWORD_RESET_UNCONFIRMED` with `recovery:PENDING`. Other uncertain
native commits/results return503 `AUTH_UNAVAILABLE` while preserving the
original intent; no replacement request, implicit issue retry or token replay.
Native errors/IDs/passwords/reset tokens are never echoed. Confirmed registration
is not email delivery. The controllerless Auth bridge reuses RegistrationService,
EmailVerificationService and MarketplacePasswordResetService; it does not expose
internal proof-issuance endpoints or install a mail provider.

**Member 2 isolated reset/pre-auth increment (baseline main81f0011):** PostgreSQL
pre-auth context lifetime is15minutes absolute; independently minted CSRF tokens
last at most5minutes and never outlive their context. Successful isolated bootstrap
returns exactly200 {"csrfToken":"..."}; gigzlk-preauth is host-only HttpOnly,
SameSite=Lax, Path=/, Secure on HTTPS, with fixed Expires. Tabs sharing an established
cookie retain the same context; issuing another CSRF token does not invalidate an
unexpired token in another tab. Unknown/expired selectors deny without replacement.
This component is not mounted into normal client-context routing and grants no
session authority. No accepting proof codec or authenticated custody is supplied.

The browser account bridge requires the v1 issuer; the legacy issuer cannot be
selected by that bridge. Atomic PostgreSQL rate admission enforces5/email/rolling
hour with generic202 acceptance and20/trusted-client-IP/rolling hour with429.
These limits apply before account lookup, including absent addresses. IP authority
must be supplied independently; raw forwarded headers do not qualify. Exact original
operation decisions are retained; no automatic deletion or key rotation is enabled.
The new rate control is disabled by default and runtime composition remains absent.

Durable account-independent request recording precedes generic202 acceptance.
Account reservation, proof issuance, delivery and uncertain settlement run only
in a separate explicitly authorized worker; the browser never awaits them.
Worker failures retain the original request and never change202 into an
account-dependent timeout or claim email-delivery success. Global dependency
readiness is checked before lookup. Reset confirmation uncertainty remains503
PASSWORD_RESET_UNCONFIRMED/PENDING. The new server-only Notification v1 client
supports exact submission, original-request lookup and cancellation, with separate
scoped authority and fresh assertions; it does not install a sender or grant.
Member3 owns Notification/SMTP. Uniform timing, durable delivery handoff and actual
mail transport still require joint verification.

**Still gated:** Member1 Phase2A proof encoding and catalogue population, accepting
session/encrypted credential custody, authenticated/recovery cookie confirmation,
atomic logout delivery and production provisioning. Category/location/shiftType
remain503 when their authoritative population/schema is unavailable; there is no
invented catalogue or anonymous fallback. The exact PR346 GIGZLK_JOB_FILTERS_V1
candidate is now available to explicit native jobCatalogue composition: unknown
IDs400 INVALID_REQUEST; valid IDs503 JOB_FILTER_NOT_AVAILABLE until population
is ready. Missing/unreviewed composition still denies. See
[extension points and verification](deployment/member2-ratified-auth-reset-v1.md).

**Session/signing status:** existing session-check and Auth-only RS256 signing
remain implemented. The isolated current/retiring public-only JWKS reader is
implemented in merged#342; production ring configuration still denies. Private
keys remain in Auth only. Existing isolated custody does not deliver login cookies
and still returns AUTH_DELIVERY_NOT_ENABLED. The new pre-auth component does not
change that boundary.
Phase3 server components now align opaque IDs/store ports and share a fixed-vector
UTF-8 PayloadProofV1 encoder with independently registered RSA proof/current grants.
Auth/login/session/verification and reset RECORD/worker composition are opt-in, not
browser-delivery readiness. Missing Member1 custody and Member3 receiver bindings
remain unavailable. Local link origin is https://localhost:18444 (Draft348); no
reviewed page path is guessed. See
[Phase3 configuration, evidence and owner dependencies](deployment/member2-phase3-accepting-wiring-v1.md).

RecoveryRestoreAuthority and normal production gates remain default-denying.

Historical verification for the earlier Member 2 browser-contract increment: Auth889 unit/86 HTTP, Marketplace69
PostgreSQL/HTTP plus9 runtime, BFF198, frontend typecheck/lint, Core source lint,
scoped Auth lint and production typing passed. The anonymous regression has5 real
HTTP/PostgreSQL cases; the8 new browser cases and4 native account-bridge cases use
labelled authority/transport/service doubles. Earlier owned fixture setup failures
were corrected; resource-contended broader runs did not complete, followed by a
successful clean fixture run (gigzlk-member2-core-gUBFkt). No SMTP delivery, browser
continuity, dual-key rotation, combined #337 gateway deployment, full JNP or UI
browser/build acceptance was run or claimed. These are separate remaining gates.

Wrong methods can return `405 METHOD_NOT_ALLOWED`; explicit Auth origin rejection is `403 ORIGIN_DENIED`. The new register/verify/reset contracts above remain normally unavailable. No refresh, logout-all, MFA, PayHere, Notification inbox, Reviews, offers/drafts or ML browser mapping is installed merely because a backend controller exists.

Sources: [Auth handlers and orchestration](../apps/marketplace/server/auth), [listing handler](../apps/marketplace/server/jobs/cancel-listing.ts), [listing route](../apps/marketplace/app/api/v1/jobs/[jobId]/cancel/route.ts), [status](../apps/marketplace/app/api/v1/status/route.ts).

## 4. Browser response shapes and errors

These are conditional safe projections, not raw database entities. Representative examples:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "title": "Synthetic listing",
  "description": "Example only",
  "budgetMinor": 10000,
  "state": "OPEN",
  "revision": 1,
  "publishedAt": "2026-12-14T00:00:00.000Z"
}
```

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "assignmentId": "22222222-2222-4222-8222-222222222222",
  "grossMinor": "10000",
  "currency": "LKR",
  "fundedAt": null,
  "approvedAt": null,
  "releasedAt": null,
  "holdActive": false,
  "version": 0
}
```

| Shape | Fields |
| --- | --- |
| `JobPage` | `{items:Job[],nextCursor:UUID\|null}` |
| `Application` | `{id:UUID,jobId:UUID,state:string,revision:int}`; the BFF omits applicant identity and message content from this mutation result. |
| `Assignment` | `{assignmentId,contractId,state:"CONTRACT_ACCEPTED",revision:int,acceptedContractRevision:int}`; no worker/publisher IDs in BFF projection |
| `MessageView` | `{sequence:string,senderId:string,text:string|null,createdAt:ISO,deleted?:true}`; null text is a tombstone and normalizes to `deleted:true` |
| `Schedule` | `{id,assignmentId,startsAt:ISO,endsAt:ISO,timeZone,status:"SCHEDULED"\|"CANCELLED",version:string}` |
| `DomainSummary` | `{id:string,state:string,revision:string,title?:string,count?:int,evidence?:string}`. Native lesson bodies, answer keys, member identities and raw dispute details are not exposed by this summary. |

**Chat schema status: IMPLEMENTED_AND_AVAILABLE for code/conditional composition.** Native HTTP/Socket.IO, BFF validation and the browser adapter share [one pure canonical validator](../services/chat/src/message-contract.ts). Native `body:null` maps to browser `text:null,deleted:true`; never convert it to an empty string, deleted plaintext or an error/empty history. Explicit `deleted:true` with non-null text is invalid. Normal message bodies remain nonblank strings of at most 4000 Unicode code points; null is never a send request. Unknown message fields, malformed timestamps and out-of-range sequence values are rejected. Runtime/session/handshake activation is still pending.

Generic BFF errors are JSON, for example `400 {"code":"INVALID_REQUEST"}`, `401 {"code":"SESSION_INVALID"}`, `403 {"code":"FORBIDDEN"}`, `404 {"code":"NOT_FOUND"}`, `409 {"code":"CONFLICT"}`. Dependency failure or an admitted but uncertain mutation returns `503 {"code":"AUTH_UNAVAILABLE","recovery":"PENDING"}`. A raw upstream error is not forwarded verbatim. There is no universal `422` BFF response; ML validation uses `422` separately.

## 5. Native Auth and User services

### Auth

Sources: [mounted modules](../services/auth/src/app.module.ts), [registration](../services/auth/src/registration), [email verification](../services/auth/src/email-verification), [session state](../services/auth/src/sessions/marketplace-session-state.service.ts), [recovery wire](../services/auth/src/recovery-runtime/recovery-wire.ts). These are native paths, not public gateway aliases.

| Method/path | Auth; body/parameters | Success | Common errors |
| --- | --- | --- | --- |
| POST `/api/v1/auth/register` | Public registration; exact `{email,password}`. ASCII valid email, trimmed, <=254; password 15..128 | `201 {id:UUID,status:"PENDING_VERIFICATION"}` | `400` DTO validation; `409 ACCOUNT_ALREADY_EXISTS`; `503 REGISTRATION_UNAVAILABLE` |
| POST `/api/v1/auth/verify-email` | Exact `{token:string}`; 64 lowercase hexadecimal characters | `200 {"status":"VERIFIED"}` | `400 INVALID_VERIFICATION_TOKEN`; `503 EMAIL_VERIFICATION_UNAVAILABLE` |
| GET `/.well-known/jwks.json` | Public; exact path/method, no query | `200 {keys:[<public JWK>]}` | Guard/config failure; no private key response |
| POST `/internal/v1/auth/session/check` | Action/audience-scoped service assertion in `Authorization: Bearer <service assertion>`; exact `{accessToken:string}` is the separately presented user access credential | `200 {status:"ACTIVE",accountId,sessionId,audience:"marketplace",sessionExpiresAt:ISO,authenticationMethods:["PASSWORD"]}` | Invalid/expired/revoked session denied; service admission unavailable fails closed |
| POST `/internal/v1/auth/login/admissions/cancel` | Internal cancellation assertion/grant, **not browser API**; strict wire below, raw body <=4096 | Durable cancellation evidence only after reviewed confirmation/disclosure barriers | `400 INVALID_RECOVERY_REQUEST`; authority/uncertain outcome unavailable; do not reinterpret as rollback |

Cancellation body schema: `{grantId:UUID,grantVersion:int[1..2147483647],reference:{callerIssuer:string,audience:"MARKETPLACE",contextBinding:string,namespaceId:UUID,epoch:UUID,attemptComponent:UUID}}`. Reference strings are bounded/nonblank and must match original retained identity. Conditional `200` returns those reference fields plus `status:"AUTH_ADMISSION_CANCELLED"`; it does not return the grant or a user session. Errors are `{code,outcome:"UNCONFIRMED"}`: `400 INVALID_RECOVERY_REQUEST`, `401 SERVICE_AUTH_INVALID`, `403 RECOVERY_ACCESS_DENIED`, `404 NOT_FOUND`, `503 AUTH_UNAVAILABLE`. Frontend must not consume this internal recovery evidence as a user login success.

Normal Auth does **not** mount login/refresh/logout/logout-all/MFA controllers solely by listing those paths in the gateway/HTTP allowlist. Isolated factories and tests are not browser endpoints. `RecoveryRestoreAuthority` remains denying. Health routes are GET `/health/live`, `/health/ready`, `/health/recovery`; readiness/recovery can return `503`, and recovery unavailability includes `{status:"UNAVAILABLE",integration:"ADMISSION_CANCELLATION"}`. A health response is not session/permission evidence.

### User profiles

Sources: [HTTP controller](../services/user/src/user-http.module.ts), [profile validation/results](../services/user/src/profiles.ts). All rows require verified current identity/action; service eligibility is separately scoped. Kind is `WORKER` or `PUBLISHER`; account ID comes from verification for own-profile paths.

| Method/path | Query/body | `200` response |
| --- | --- | --- |
| GET `/internal/v1/users/me/profiles/:kind` | Kind path; no body | `Profile` |
| PUT `/internal/v1/users/me/profiles/:kind` | `{expectedRevision:int[0..2147483646],displayName:string,biography:string,state:"ACTIVE"\|"WITHDRAWN",discoverable:boolean}` | `Profile` |
| GET `/internal/v1/users/profiles/:accountId/:kind` | Account UUID/kind; discoverable active records only | `{displayName,biography,kind,revision}` |
| POST `/internal/v1/users/eligibility` | Service-only exact `{accountId:UUID,kind}` | `{accountId,kind,eligible:boolean,revision:int\|null}` |

`Profile` = `{accountId,kind,displayName,biography,state,discoverable,revision,updatedAt}`. Example PUT: `{"expectedRevision":0,"displayName":"Synthetic Worker","biography":"Example","state":"ACTIVE","discoverable":false}`. Display name trims to nonblank <=100; biography <=2000 may be empty; withdrawn profiles must not be discoverable. Errors include `400` invalid input, `401/403` current identity/action denial, `404` absent/non-discoverable profile, `409` revision conflict, `503` unavailable authority/storage. Do not assume Nest's standard `{statusCode,message,error}` equals another service's `{code}` envelope.

## 6. Native Marketplace, jobs, applications and offers

The merged anonymous read-only `GET /api/v1/jobs` accepts **only `q`, `after`, and `limit`**; it rejects richer selectors. The pay-range/sort contract below belongs to protected reviewed composition and does not widen anonymous admission.

### Browser discovery filter contract (18 December 2026)

**IMPLEMENTED_AND_AVAILABLE:** query parsing/serialization and native authenticated
search support `q`, `after`, `limit`, `minPay`, `maxPay`, `sort` in conditional
BFF composition. Normal BFF dependencies still deny; this change does not supply
the merged anonymous OPEN-job endpoint (q/after/limit only) or change admission/signing.

| Browser query | Exact meaning / status |
| --- | --- |
| `q` | Existing optional keyword (<=120); native trims and searches title/description with literal wildcard characters. |
| `after`, `limit` | Existing UUID cursor, default20/1..100. Omission preserves UUID ascending order. |
| `minPay`, `maxPay` | Optional positive integer **LKR minor units**, inclusive1..2147483647; min<=max. Browser names map to native `minBudgetMinor`/`maxBudgetMinor`. These filter publisher budget, not hourly wage, actual pay or net earnings. No float/decimal/leading-zero syntax. |
| `sort` | Optional `id_asc` (default), `id_desc`, `pay_asc`, `pay_desc`, `newest`, `oldest`. Pay sorts use budget; newest/oldest use publication time. All ties use UUID in the same direction. |
| `category`, `location`, `shiftType` | **PENDING:** selector validation/forwarding exists, but authoritative metadata/taxonomy/shift fields and population contracts do not. Bounded nonblank strings<=120, no surrounding whitespace/control characters. Native returns503 `JOB_FILTER_NOT_AVAILABLE` before SQL; BFF exposes safe503, never an unfiltered200. Do not enable these controls until Member 2 supplies the domain contract. |

Duplicate/unknown selectors, malformed values, invalid sort and inverted ranges
are400 under configured admission. Default-denied runtime may reject earlier.
Changing any filter/order must reset `after`; subsequent pages retain the identical
filters/order. Sorting uses the UUID to resolve a tuple anchor; a missing/closed
anchor for non-ID sorts yields an empty page, not an invented replacement cursor.
Pagination is not a snapshot across separate requests: edits/closure can change
results. No totals/page numbers or category/location semantics are fabricated.
Example: `/api/v1/jobs?q=painting&minPay=10000&maxPay=50000&sort=pay_asc&limit=20`.
The original q/after/limit-only browser path and UUID pagination remain compatible.
Metadata and public/protected attachment decisions remain blocked; the exact minimal
Member 2 schema/DTO decisions are listed in the [Step C handoff](api/member3-step-c-chat-recovery-v1.md).


Sources: [controller](../services/marketplace/src/marketplace-http.module.ts), [jobs/applications](../services/marketplace/src/marketplace.ts), [drafts](../services/marketplace/src/job-drafts.ts), [offers](../services/marketplace/src/offers.ts). The mounted domain backend is Marketplace; separate Job/Application repository components do not create additional public routes.

Prefix in every row below is the literal `/internal/v1/marketplace` (not a gateway rewrite). User credentials are verified against the current Marketplace session, profile and resource action. Publisher operations and worker operations require their respective current permissions, not caller-supplied role names.

| Method/full path | Query or exact body | Authority / success |
| --- | --- | --- |
| GET `/internal/v1/marketplace/jobs` | `q?`, `after?` UUID, `limit?` default20/1..100; native `minBudgetMinor?`, `maxBudgetMinor?` positive integer strings; `sort?` enum above; metadata selectors explicitly pending | Authorized open discovery; `200 {items:Job[],nextCursor:UUID\|null}` |
| GET `/internal/v1/marketplace/jobs/:jobId` | UUID; no query | Open discovery; `200 Job` |
| POST `/internal/v1/marketplace/jobs` | `PublishJob` | Publisher `PUBLISH_JOB`; `201 Job` |
| PATCH `/internal/v1/marketplace/jobs/:jobId` | `{expectedRevision:int,title,description,budgetMinor:int}` | Current owner edit; `200 Job` |
| POST `/internal/v1/marketplace/jobs/:jobId/close` | `{expectedRevision:int}` | Current owner close; `200 Job` |
| GET `/internal/v1/marketplace/publisher/jobs` | `after?`, `limit?` | `READ_OWN_JOBS`; `200` paginated own jobs |
| POST `/internal/v1/marketplace/job-drafts` | `PublishJob` | Publisher draft create; `201 Draft` |
| GET `/internal/v1/marketplace/job-drafts` | `after?`, `limit?` | Owner; `200` draft page |
| GET `/internal/v1/marketplace/job-drafts/:draftId` | UUID | Owner; `200 Draft` |
| PATCH `/internal/v1/marketplace/job-drafts/:draftId` | Same edit fields as job PATCH | Owner; `200 Draft` |
| POST `/internal/v1/marketplace/job-drafts/:draftId/publish` | `{expectedRevision:int}` | Publisher; `200 Job` |
| POST `/internal/v1/marketplace/jobs/:jobId/applications` | `{message:string}` <=2000 | Worker `SUBMIT_APPLICATION`; `201 Application` |
| GET `/internal/v1/marketplace/applications/me` | `after?`, `limit?` | Current worker's applications; `200` application page |
| GET `/internal/v1/marketplace/jobs/:jobId/applications` | `after?`, `limit?` | Publisher `READ_APPLICATIONS` on own job; `200` application page |
| GET `/internal/v1/marketplace/applications/:applicationId` | UUID | Authorized party; `200 Application` |
| POST `/internal/v1/marketplace/applications/:applicationId/withdraw` | `{expectedRevision:int}` | Current worker; `200 Application` |
| POST `/internal/v1/marketplace/applications/:applicationId/review` | `{expectedRevision:int,action:"SHORTLIST"\|"REJECT"}` | Current publisher; `200 Application` |
| POST `/internal/v1/marketplace/offers` | `CreateOffer` below | Current publisher/application binding; `201 Offer` |
| GET `/internal/v1/marketplace/offers` | `after?`, `limit?` | Current party; `200` offer page |
| GET `/internal/v1/marketplace/offers/:offerId` | UUID | Current party; `200 Offer` with `expired` calculation |
| POST `/internal/v1/marketplace/offers/:offerId/decision` | `{expectedRevision:int,action:"ACCEPT"\|"DECLINE"}` | Bound worker, current permission; `200 Offer` |

```json
{"requestId":"11111111-1111-4111-8111-111111111111","title":"Synthetic listing","description":"Example only","budgetMinor":10000}
```

`PublishJob` is the above exact object: title <=120, description <=4000, positive integer `budgetMinor` <=2147483647. `CreateOffer` is exact `{requestId:UUID,applicationId:UUID,expectedJobRevision:int,expectedApplicationRevision:int,terms:string<=4000,grossMinor:positive decimal string,currency:"LKR",expiresAt:ISO}`; gross bound is 2147483647 minor units and expiry must be future.

Native `Application` = `{id,jobId,applicantId,message,submittedAt:ISO,state,revision,jobRevision}`; states `SUBMITTED`, `SHORTLISTED`, `REJECTED`, `WITHDRAWN`, `ACCEPTED`. `Draft` = `{id,publisherId,title,description,budgetMinor,state:"DRAFT"|"PUBLISHED",revision,jobId:UUID|null,publishedAt:ISO|null,createdAt:ISO,updatedAt:ISO}`. Native Job additionally includes `publisherId` (the BFF omits it). Pages use `{items:[<row>],nextCursor:UUID|null}` with default20, limit1..100 and UUID `after`.

`Offer` fields are `{id,requestId,jobId,applicationId,publisherId,workerId,jobRevision,applicationRevision,terms,grossMinor,currency,expiresAt,state,revision,acceptedAt}`; states are `PENDING`, `ACCEPTED`, `DECLINED`; acceptedAt may be null. `expired` is a read projection, not an extra decision action. Acceptance alone is not confirmed Contract handoff. Do not cast Draft/Application/Offer responses into Job or treat their native paths as browser BFF aliases.

Common native errors: invalid body/query `400`, missing/current session failure `401/403`, inaccessible/absent record `404`, revision/binding/decision conflict `409`, authority/storage unavailable `503`. Preserve the backend error family; do not expose raw database exceptions. Owner views and non-open jobs are not publicly discoverable.

## 7. Contract cross-service interfaces

Sources: [Operations read authority](../services/contract/src/operations-assignment-authority.ts), [wire/grants](../services/contract/src/cross-service-wire.ts), [controller](../services/contract/src/cross-service-http.module.ts). These are service assertion interfaces, not browser mutation routes. The service assertion binds issuer, audience, action, method, exact resource and current grant. Lookup-only callers cannot invoke recording/approval.

| Method/full native path | Required scope and input | `200` result |
| --- | --- | --- |
| GET `/internal/v1/contracts/assignments/:assignmentId` | `READ_ASSIGNMENT`; exact UUID | Assignment lookup for authorized Operations/BFF composition |
| POST `/internal/contracts/handoff/accepted-offer` | `ACCEPTED_OFFER_HANDOFF`; `Idempotency-Key` UUID; `{offerId:UUID,offerRevision:int,contractRevision:int}` | Original guarded handoff result; changed binding conflicts |
| GET `/internal/contracts/handoff/results/:requestKey` | `READ_HANDOFF_RESULT`; original UUID identity | Original handoff result or withheld/pending outcome |
| POST `/internal/contracts/handoff/replacement` | `REPLACEMENT_CONTRACT_HANDOFF`; `{originalAssignmentId,originalContractId,originalContractRevision,replacementRequestId,offerId,offerRevision,contractRevision}` | **No enabled success:** `503 REPLACEMENT_POLICY_PENDING` |
| GET `/internal/contracts/assignments/:assignmentId/completion-evidence` | `READ_COMPLETION_EVIDENCE`; `X-Contract-Revision` positive int | Evidence below |
| GET `/internal/contracts/assignments/:assignmentId/membership` | `READ_ASSIGNMENT_MEMBERSHIP`; `X-Contract-Revision` positive int; field grant | Membership below |

```json
{"assignmentId":"11111111-1111-4111-8111-111111111111","contractRevision":1,"status":"APPROVED","submissionId":"22222222-2222-4222-8222-222222222222","submissionRevision":1,"approvalId":"33333333-3333-4333-8333-333333333333"}
```

Non-approved evidence statuses `PENDING`, `MISSING`, `REJECTED`, `REVOKED` do not contain approval binding. All five fields (`assignmentId`, `contractRevision`, `submissionId`, `submissionRevision`, `approvalId`) must match the expected completion; lookup success alone is not Payment release authority. Full Payment evidence additionally needs its reviewed owner/approval context; never invent it from this response.

Membership response is `{assignmentId,contractRevision,fields:{eligible?,participantAccountIds?,recipientAccountIds?}}`, only granted fields, strictly bound to persisted assignment parties. It is neither a public directory nor a permission to send email/push.

Handoff submission/lookup result = `{status:"RECORDED",requestKey,offerId,offerRevision,contractRevision,contractId,assignmentId}` or `{status:"UNKNOWN",requestKey}`. Native assignment lookup additionally returns `workerAccountId` and `publisherAccountId` alongside the BFF Assignment fields; these are not public-directory data.

Errors include `400 CONTRACT_REQUEST_INVALID` (assignment lookup uses `INVALID_ASSIGNMENT_ID`), `401/403` assertion/scope denial, `404 CONTRACT_CONTEXT_NOT_FOUND` or `ASSIGNMENT_NOT_FOUND`, `409 HANDOFF_BINDING_CONFLICT`, `503 CONTRACT_AUTHORITY_UNAVAILABLE`, `OWNER_AUTHORITY_UNAVAILABLE` or `CONTRACT_UNAVAILABLE` depending on path. Outbox controls remain disabled by default; recording does not imply Kafka delivery.

## 8. Payment, ledger, refunds and PayHere sandbox

**BFF mapping status: PENDING for PayHere checkout, operation recovery and IPN.**
This pass changes no Payment route or authority. Existing browser Payment read and
approval projections remain conditional/denied by normal composition. Exact native
DTOs below are implemented sandbox adapters, not `/api/v1/payhere` aliases.
`notify_url` is a server-to-server form callback, never a browser JSON mutation or
CSRF-exempt BFF passthrough. Member 4's optional local gateway #337 does not route
Payment or the callback. An approved HTTPS provider callback route, credentials,
callback authority and actual sandbox acceptance remain pending; return/cancel URLs
never confirm funding. No live collection/payout or shared-secret exposure is enabled.


Sources: [Payment controllers](../services/payment/src/payments), [PayHere controller](../services/payment/src/payhere/collection-http.ts), [provider verification](../services/payment/src/payhere/payhere.provider.ts), [collection journal](../services/payment/src/payhere/collection.service.ts), [server setup/limitations](../services/payment/PAYHERE.md).

| Method/full native path | Exact request / query | Auth and conditional success |
| --- | --- | --- |
| GET `/api/v1/payments/:paymentId` | UUID | Current participant read; `200 Payment` (section 4) |
| POST `/api/v1/payments/:paymentId/approve` | Empty `{}` or absent body; `Idempotency-Key` printable 1..128 | Current publisher/completion authority, lock revalidation; `200 Payment` |
| POST `/internal/v1/payments/refunds` | `{operationId:UUID,paymentId:UUID,amountMinor:positive decimal string}` | Refund authority; `200` durable money movement |
| POST `/internal/v1/payments/withdrawals` | `{operationId:UUID,amountMinor:positive decimal string}`; worker derived from admission | Withdrawal authority/reservation; `200` durable money movement |
| GET `/internal/v1/payments/withdrawals` | `offset?`, `limit?` | Current worker/financial read; `200` paginated movements |
| GET `/internal/v1/payments/movements/:operationId` | Original UUID | Caller-scoped read; `200` original movement |
| POST `/internal/v1/payments/movements/:operationId/reconcile` | `{}` | Original operation authority; `200` reconciled/original movement, not automatic payout |
| GET `/internal/v1/payments/:paymentId/financial-history` | `offset?`, `limit?` | Current restricted financial read; `200 FinancialHistory` |
| GET `/internal/v1/payments/:paymentId/release-statement` | No query | Current restricted financial read; `200 ReleaseStatement` |
| POST `/internal/v1/payments/payhere/checkouts` | `{paymentId:UUID,operationId:UUID}` | Collection authority + trusted buyer/config; `200 CollectionResult` with form **only on first authorized exposure** |
| GET `/internal/v1/payments/payhere/operations/:operationId` | UUID, original identity | Caller-scoped collection lookup; `200 CollectionResult` without redisclosed form |
| POST `/internal/v1/payments/payhere/operations/:operationId/reconcile` | Exact `{}` | Caller-scoped reconcile; `200 CollectionResult` |
| POST `/internal/v1/payments/payhere/notify` | Provider form URL encoding, not JSON; <=8192 bytes | Provider signature + configured callback authority; `200` `OK` on accepted notification |

`CollectionResult` = `{attemptId,paymentId,orderId,environment:"SANDBOX",state:string,reviewRequired:boolean,checkout?:{action,method:"POST",fields}}`. It is not a funded Payment view. JSON collection request limit is 4096 bytes. Collection controller maps invalid/conflicting work to `409 {"code":"INVALID_OR_CONFLICTING_COLLECTION_REQUEST"}` and unavailable/denied work to `503 {"code":"COLLECTION_UNAVAILABLE"}`; do not assume those errors use the BFF `401` envelope. IPN form fields are `merchant_id`, `order_id`, `payment_id`, `payhere_amount`, `payhere_currency`, `status_code`, `md5sig` as validated by the provider; use exactly these names rather than checkout's `amount`/`currency` fields.

Money movement = `{operationId,kind:"REFUND"|"WITHDRAWAL",paymentId:UUID|null,amountMinor:string,currency,state,version,createdAt:ISO}`; lookup can return null. Withdrawal history = `{availableMinor:string,currency:"LKR",items:[<movement>]}`. Both financial pagination inputs default to offset0/limit25 and are bounded to offset0..10000/limit1..100. Native financial/movement requests require `Authorization: Bearer <verified credential>` and their own current action authority. Payment filter payload = `{code,message,requestId}`: `400 INVALID_REQUEST`, `401 SESSION_INVALID`/`SERVICE_AUTH_INVALID`, `403 SERVICE_ACCESS_DENIED`, `404 PAYMENT_NOT_FOUND`, `409 PAYMENT_STATE_CONFLICT`/`IDEMPOTENCY_CONFLICT`, `503 AUTH_UNAVAILABLE`/`ASSIGNMENT_UNAVAILABLE`/`COMPLETION_UNAVAILABLE`/`PAYMENT_UNAVAILABLE`. This differs from collection-controller errors.

Financial history shape:

```text
{paymentId,assignmentId,currency:"LKR",
 collection:{confirmedFundedAt:ISO|null,grossMinor:string},
 release:null|{transactionId,grossMinor,commissionMinor,workerPayableMinor,at},
 currentRestrictions:{legacyHold:boolean,activeOwnedHoldCount:int},
 totals:{confirmedRefundMinor:string,retainedFundingMinor:string},
 refunds:[{transactionId,amountMinor,state,at}],offset,limit}
```

Release statement shape: `{metadata:{type:"INTERNAL_RELEASE_STATEMENT",documentNumber,transactionId,assignmentId,acceptedContractRevision,currency,grossMinor,commissionMinor,netMinor,netMeaning,issuedAt,taxInvoice:false},printableHtml}`. `netMeaning` explicitly says worker payable from internal release, **not confirmed bank payout or merchant settlement**. Render only the generated safe statement; do not label it a tax invoice. Financial authority defaults deny, even for a known payment UUID. Money-movement errors and state fields are defined in the linked controller/service; they are not PayHere collection states.

### Exact PayHere sequence and its current stopping points

1. A trusted backend must already have a valid assignment-bound Payment intent. **No public create-Payment endpoint exists here.** Browser code may not provide its own amount, currency, publisher, worker or buyer authority.
2. Under an explicitly reviewed sandbox composition, call the collection checkout route with the original `paymentId` and `operationId`. The service locks the Payment/operation, persists a unique attempt/order binding and obtains buyer fields from trusted authority. Normal factory authority still denies even if merchant credentials exist.
3. A first authorized result may include this server-generated form shape:

   ```json
   {
     "action":"https://sandbox.payhere.lk/pay/checkout",
     "method":"POST",
     "fields":{
       "merchant_id":"<configured public merchant id>",
       "order_id":"<persisted PH-prefixed order>",
       "amount":"100.00","currency":"LKR",
       "return_url":"<configured return URL>",
       "cancel_url":"<configured cancel URL>",
       "notify_url":"<configured server callback URL>",
       "first_name":"<authorized buyer>","last_name":"<authorized buyer>",
       "email":"<authorized buyer>","phone":"<authorized buyer>",
       "address":"<authorized buyer>","city":"<authorized buyer>",
       "country":"<authorized buyer>","items":"<server-generated description>",
       "hash":"<server-generated uppercase MD5>"
     }
   }
   ```

   Hash: `UPPER(MD5(merchant_id + order_id + amount + currency + UPPER(MD5(merchant_secret))))`. This is the adapter's PayHere protocol, not a reusable password hash. The secret never leaves the server. Do not recompute a hash in browser code.
4. Hosted return/cancel redirects are **not payment evidence**. PayHere sends form data to `notify_url`. The server verifies `md5sig` using constant-time comparison against `UPPER(MD5(merchant_id + order_id + payhere_amount + payhere_currency + status_code + UPPER(MD5(merchant_secret))))`, plus exact persisted order, merchant, `LKR`, canonical expected amount, provider ID/configuration binding and authorized callback admission.
5. Signed status `2` records a balanced **sandbox COLLECTION journal**, not `Payment.fundedAt` and not commission revenue. `0` means pending, `-1` cancelled, `-2` failed. `-3` records review-required chargeback; if collection exists it appends the balanced reversal. An early chargeback is retained and paired if success arrives later. Duplicate receipts are idempotent; changed fingerprint/provider binding conflicts.
6. Use original operation lookup/reconciliation for uncertain outcomes. Previously exposed forms are not returned again. The adapter cannot promise PayHere deduplicates a manually replayed hosted form. Unsigned callback fields/redirects cannot establish environment or funding.
7. Business escrow funding, approved completion, independent holds and eventual release remain separate authority-controlled transitions. Approval uses exact current completion binding. **There is no mounted generic release, hold-removal, bank-payout or commission HTTP API to append to this frontend sequence.** Removing one dispute hold never authorizes release or removes other restrictions. Withdrawal reservation is not provider-confirmed payout.

Server-only settings: `PAYHERE_MERCHANT_ID`, `PAYHERE_MERCHANT_SECRET`, `PAYHERE_SANDBOX`, `PAYHERE_RETURN_URL`, `PAYHERE_CANCEL_URL`, `PAYHERE_NOTIFY_URL`; also the reviewed Payment/Core Spine non-production profiles and their authority requirements. Production live collection/payout remains denied. Historical OnePay records/migrations do not define executable OnePay endpoints.

## 9. Chat HTTP, Socket.IO and Notification inbox

### Chat HTTP

Phase3 adds [opt-in host composition](deployment/member3-phase3-accepting-composition-v1.md)
for independently verified cookie/session and exact action ports. Missing ports
remain denied; no real browser/Auth attachment is installed by flags. Cookie HTTP
composition is recovery GET-only, with mutations still behind separate authority.


Sources: [HTTP transport](../services/chat/src/chat-http.module.ts), [Chat service](../services/chat/src/chat.ts), [Socket gateway](../services/chat/src/socket-gateway.ts), [normal startup](../services/chat/src/main.ts). Current request-bound authorities deny; Redis readiness is not authorization. Chat HTTP errors use Nest's `{statusCode,message,error}` envelope (400 validation, 403 denied, 503 unavailable); they are not socket acknowledgement payloads.

| Method/full native path | Body/query | Current authority / conditional response |
| --- | --- | --- |
| POST `/internal/v1/chat/conversations` | `{assignmentId:string}` nonblank <=200 | Current assignment membership; `201 {conversationId:UUID}` |
| GET `/internal/v1/chat/conversations/:conversationId/messages` | `after?` nonnegative sequence decimal string | Current conversation member; `200 NativeMessage[]` |
| POST `/internal/v1/chat/conversations/:conversationId/messages` | `{requestId:UUID,text:string}` nonblank, <=4000 Unicode code points, no NUL | Current member/send; `201 NativeMessage` |
| POST `/internal/v1/chat/conversations/:conversationId/read-receipts` | `{sequence:positive int64 decimal string}` | Independent read-receipt authority; `201 {sequence:string}` |

**Canonical NativeMessage / redaction (IMPLEMENTED_AND_AVAILABLE in code):**
`{sequence:positive int64 decimal string,sender_id:opaque participant reference,body:string|null,created_at:canonical UTC millisecond ISO,deleted?:true}`. Null normalizes to `deleted:true`; a flag paired with non-null content is rejected by both backend and BFF. Example: `{"sequence":"1","sender_id":"11111111-1111-4111-8111-111111111111","body":"Synthetic message","created_at":"2026-12-14T00:00:00.000Z"}`. Retained redaction returns `body:null,deleted:true` for both history and a deleted send replay. Older null-only responses remain readable and normalize to the same tombstone. Do not infer a deletion transport from this representation: moderation/deletion operations are service-only, not mounted browser endpoints. Chat admission/membership failures deny before read/write; dependency errors remain unavailable. Never turn missing membership into empty successful history.

### Step C durable redaction and recovery (review candidate)

See [Member 3 Step C contract](api/member3-step-c-chat-recovery-v1.md). Migration003
atomically queues retained moderation references; the default-denying internal
handoff retries through the existing Redis reference event and per-recipient
history authorization. No moderation endpoint, accepting handshake or runtime
worker is activated. Queue publication is not recipient delivery.

The realtime controller retains conversation-scoped tombstones over rejoin and
requests full authorized history on joins/gaps/disconnects. The existing hook reads
from after=0 through 50-row pages, bounded to1000 messages, merging a complete
snapshot into the shared monotonic cache. Failures/scope changes keep recovery
required. Fresh reloads use authoritative HTTP; after-only polling cannot reveal
old deletions. No revision field or new external socket event is added.

### Socket.IO exact wire

**Session handshake status: PENDING; no accepting browser handshake is installed.**
The implemented gateway policy requires exact allowlisted Origin, healthy Redis,
server-verified admission to an immutable account/service identity, current session
and per-assignment/conversation action/disclosure checks. Browser clients must not
choose an account, role, room name, service assertion, JWT query parameter or test
`auth.proof`. Existing frontend composition uses same-origin `withCredentials`
with no `auth` credential payload; that expresses the future custody handoff, not
proof that a cookie verifier exists. Member 2/Member 4 must review trusted session
resolution/proxy custody before enabling it. This change does not alter that logic.

Resolve `assignmentId` using the authorized assignment flow, call BFF
`POST /api/v1/chat/conversations` with `{assignmentId}`, and use only the returned
`conversationId` for join/history/send. A Marketplace job UUID is neither an
assignment UUID nor conversation authority, even if all three have UUID syntax.
Member 4's #337 gateway currently denies Socket.IO and all Member 3 business paths;
it needs a separately reviewed exact WebSocket Upgrade/origin/session route.

On every fresh/reconnected socket, re-admit, explicitly join the same authorized
conversation, then retrieve bounded no-store HTTP history starting at `after=0`;
page until the authorized page is drained, within the 1000-message recovery bound. Sequence values are global
identities and gaps do not prove a missing message in that conversation. Re-fetch
on invalidation/gap/error; deduplicate by conversation+sequence. Preserve null
bodies as tombstones, including an old sequence redacted after it was displayed.
The client cache permits text->null only, never restores text from a delayed ACK,
and rejoin retains conversation-scoped tombstones. An `after=last` fetch cannot
discover an older deletion by itself: the implemented bounded full-history refresh
and durable reference handoff still require live moderation/worker acceptance. No new deletion/read/typing event is approved here.


Native server origin is the explicitly configured Chat origin (`PORT` default `3012`), path **`/socket.io`**, default namespace `/`, transport **WebSocket only**. No Nginx WebSocket mapping is configured. An Engine.IO URL is generated by `socket.io-client`; it is not a raw WebSocket JSON protocol.

Normal server `SocketAuthority.admit(socket)` denies; immutable admitted identity must be reverified before writes and delivery. There is **no accepted browser credential handshake** to document as live. Test `auth.proof` values are synthetic and must not become production credentials. The frontend realtime client is also disabled by `uiEnabled:false` and `handshakeReviewed:false`.

| Direction/event | Exact payload | Acknowledgement / behavior |
| --- | --- | --- |
| Client -> `chat:join` | `{conversationId:UUID}` | `{ok:true,data:{conversationId}}`; server independently resolves membership/room |
| Client -> `chat:message` | `{conversationId:UUID,requestId:UUID,text:string}` | `{ok:true,data:NativeMessage}` only after authorized persistence; must have joined |
| Server -> `chat:message` | `{conversationId:UUID,message:NativeMessage}` | Per-recipient current membership/disclosure; deduplicate sequence and recover gaps with authorized HTTP history |
| Server -> `notification:push` | `{notificationId:UUID,kind:"INBOX_CHANGED"}` | Invalidation only; fetch authorized inbox, not private content from push |

Handshake failures use `SOCKET_ACCESS_DENIED`. Negative operation acknowledgements include `{ok:false,code:"SOCKET_BUSY"}` or `{ok:false,code:"SOCKET_OPERATION_UNAVAILABLE"}`; an unavailable operation can disconnect. A missing ack callback does not authorize work. On lost send ACK, retain original `requestId` and recover; do not automatically mint another message request. There are no approved typing, read-receipt, moderation, browser room-name join, or arbitrary user-target notification emit events.

Redis adapter events `internal:chat:available` (`{conversationId,sequence}`) and `internal:notification:available` (`{notificationId,kind:"INBOX_CHANGED"}`) are server-side references, not browser events or content broadcasts. Server recipients re-fetch/re-authorize. Configure `CHAT_REDIS_URL` and explicit comma-separated `CHAT_SOCKET_ORIGINS` server-side; Redis uses separate adapter connections. Socket limits include 32,768-byte payloads, no per-message compression and no connection-state recovery. Reconnect requires new admission; client does not assume replay continuity.

### Member 3 handoff and verification (18 December 2026)

- **Member 1:** consume `MessageView.text:string|null`; render null as a removed
  message without retaining/displaying old text. Resolve the returned conversation
  ID from the assignment flow. Keep realtime readiness gates false. Use
  `minPay`/`maxPay` in integer LKR minor units and the documented sort enum;
  reset cursors on filter/order changes. Keep category/location/shift controls
  unavailable while their native selectors explicitly fail. No visual styling is
  changed in this pass.
- **Member 2:** the merged anonymous jobs handler remains limited to `q`/`after`/`limit`;
  richer selectors apply only to protected reviewed composition. Preserve `requestSpec` budget-name mapping.
  Only the existing protected list selector parser was changed in the generic
  dispatcher; origin/session/CSRF/assertion/JWKS logic and runtime factories were
  untouched. Agree authoritative metadata and population before accepting those
  selectors. The native list still uses its existing verified principal.
- **Member 4:** #337 is optional local routing and currently allows only its listed
  jobs/Auth paths. No new backend endpoint in this pass is public through that
  gateway. Socket.IO needs a separately reviewed exact `/socket.io` Upgrade,
  Origin, trusted session-custody and current-member boundary. Inbox/PayHere IPN/
  Reviews/ML mappings require explicit grants/routes and accepted BFF projections;
  a native controller alone does not supply one.

Local verification after rebasing onto `70b13b2`: **202 BFF unit/HTTP/realtime tests**, **5 native anonymous-job regression tests**, **24 native Marketplace
PostgreSQL/search/runtime checks**, **9 native Chat schema/persistence checks** and
**13 Chat Socket.IO/runtime checks** passed. Frontend typecheck/lint/production
build, native Chat build/lint and Marketplace build/typecheck passed. Database and
Redis fixtures used dedicated loopback ports; no real email/payment or runtime
activation occurred. Initial harness failures (missing runtime database variable,
legacy fixture table reuse and a null-sort test failure) were corrected with
separate test database/schema configuration and explicit null-sort rejection;
assertions were retained. Playwright/UI visual tests, Docker/gateway end-to-end,
real browser/session handshake, provider sandbox callbacks and other service
regressions were not run for this pass. Marketplace has no configured lint script;
TypeScript compile and persistence tests cover its changed read path. Hosted CI
status belongs to the PR; these local results do not claim hosted acceptance.

### Notifications

Phase3 [host composition](deployment/member3-phase3-accepting-composition-v1.md)
accepts separately provided service-admission/replay/current-grant ports for existing
verification/reset and caller-scoped recovery. Normal runtime remains denying;
Mailpit runner selection neither installs Auth signing nor opens production routes.


Password-reset delivery now has an [internal isolated contract](api/notification-password-reset-v1.md)
and an opt-in development Mailpit runner. This adds no browser reset/inbox alias,
service registration or production worker activation. Existing frontend/SMTP gates
remain denying; Auth owns enumeration-safe request responses and token issuance.


**BFF mapping status: PENDING.** No inbox list/mark-read browser alias is added in
this pass. The native DTOs and statuses below are the exact current boundary;
Member 1 must not send `recipientAccountId` as inbox authority. Native producer
intake is server-only. `notification:push` remains a content-free invalidation
and does not establish recipient/read authority. #337 routes neither inbox nor
Socket.IO; independently reviewed BFF recipient custody and gateway routes are needed.


Sources: [recipient inbox](../services/notification/src/recipient-inbox.ts), [email verification module](../services/notification/src/email-verification), [normal modules](../services/notification/src/app.module.ts). No BFF inbox alias, SSE feed or external push-send API is installed.

| Method/full native path | Input / authorization | Success |
| --- | --- | --- |
| GET `/internal/v1/notifications/recipient-inbox` | `after?` UUID; verified recipient, not query-selected account | `200 {items:[{id,kind,resourceId,createdAt,readAt:ISO\|null}],nextAfter:UUID\|null}`; up to50 |
| POST `/internal/v1/notifications/recipient-inbox/:id/read` | `{operationId:UUID}`; current recipient | `200 {id,readAt:ISO}` |
| POST `/internal/v1/notifications/recipient-inbox/events` | `{eventId:UUID,recipientAccountId:UUID,kind:string,resourceId:UUID}`; authorized producer only | `200 {id:UUID}`; kind uppercase pattern `[A-Z][A-Z0-9_]{0,99}` |
| POST `/internal/v1/notifications/email-verification` | Exact email request below; authenticated scoped Auth service, `Idempotency-Key` = `requestId` | First `202`, identical retained retry `200`, `VerificationStatus` |
| GET `/internal/v1/notifications/by-request/:requestId` | Original request UUID, authorized service | `200 VerificationStatus` |
| GET `/internal/v1/notifications/:notificationId` | UUID, authorized service | `200 VerificationStatus` |
| POST `/internal/v1/notifications/:notificationId/cancel` | Empty/absent `{}`, authorized service | `200 VerificationStatus` |

Email routes are conditionally mounted by `NOTIFICATION_INTERNAL_API_ENABLED=true`; normal email delivery is not enabled by mounting them. Request is `{requestId:UUID,recipientEmail:string<=254,verificationUrl:string<=2048,expiresAt:ISO,templateId:"email-verification-v1"}`. URL must be HTTPS and match configured origin/path rules; expiry and delivery-window policy apply. `VerificationStatus` = `{notificationId,requestId,status,deliveryOutcome,expiresAt,attempts,cancellationRequested}`; no token/recipient is returned in lookup. Do not send email requests from the browser. SMTP worker admission, recipients, uncertain provider delivery and cancellation are independent server contracts. Inbox read/mark/ingest authority defaults deny.

Inbox errors use `{code}`: `400 INVALID_REQUEST`, `409 OPERATION_CONFLICT`, `503 INBOX_UNAVAILABLE`. Email errors use `{code,message,requestId}`: `400 INVALID_REQUEST`, `401 SERVICE_AUTH_INVALID`, `403 SERVICE_ACCESS_DENIED`, `404 NOTIFICATION_NOT_FOUND`, `409 IDEMPOTENCY_CONFLICT`, `422 INVALID_VERIFICATION_REQUEST`/`DELIVERY_WINDOW_CLOSED`, `429 RATE_LIMITED`, `503 NOTIFICATION_UNAVAILABLE`/`SERVICE_AUTH_UNAVAILABLE`. Preserve their distinct semantics.

## 10. Operations: schedules, attendance and emergency replacement

Sources: [schedule controller/query](../services/operations/src/main/java/lk/gigzlk/operations/scheduling), [mutation transport](../services/operations/src/main/java/lk/gigzlk/operations/transport), [replacement service](../services/operations/src/main/java/lk/gigzlk/operations/replacement), [runtime wiring](deployment/member3-slice4-consumer-wiring-v1.md). Verified admission captures identity; actor/worker selection cannot come from an untrusted body.

| Method/full native path | Exact body / query | Conditional `200` response |
| --- | --- | --- |
| GET `/internal/v1/operations/assignments/:assignmentId/schedules` | Required `from`, `until` ISO; no other/duplicate keys; until>from; <=93 days, <=microsecond precision | `{schedules:Schedule[]}` (section4); exact assignment read delegation |
| POST `/internal/v1/operations/schedules/:scheduleId/attendance/:action` | `action=check-in\|check-out`; `{scheduleVersion:string,issuer:string,proofId:UUID,payloadDigest:64-character digest}` | `{scheduleId,action:"CHECK_IN"\|"CHECK_OUT",recordedAt:ISO}` |
| POST `/internal/v1/operations/assignments/:assignmentId/emergencies` | `{requestId:UUID,description:string<=2000}` | `{incidentId,requestId,state:"REPORT_RECORDED"}` |
| POST `/internal/v1/operations/assignments/:assignmentId/replacements` | `{requestId:UUID,incidentId:UUID}` | Replacement workflow view |
| POST `/internal/v1/operations/replacements/:workflowId/offers` | `{requestId:UUID,candidateId:UUID,expiresAt:ISO}` | `{offerId,state:"OFFERED"}` |
| POST `/internal/v1/operations/replacement-offers/:offerId/:action` | `action=accept\|reject\|expire`; `{requestId:UUID}` | `{workflowId,offerId,state:"HANDOFF_PENDING"\|"REJECTED"\|"EXPIRED"}`; acceptance is not a new assignment |
| POST `/internal/v1/operations/replacements/:workflowId/handoff/:action` | `action=dispatch\|reconcile`; exact `{}` | Linked handoff result only if separately authorized; normal transport denies |
| GET `/internal/v1/operations/replacements/:workflowId` | No query/body | `{workflowId,originalAssignmentId,state,replacementAssignmentId:UUID\|null,contractRevision:int\|null}` |

Attendance is based on admitted proof/issuer binding, not a client timestamp, forged actor ID or GPS claim alone. The domain serializes worker-wide schedule intervals and rechecks authorization after waits; adjacent half-open intervals are allowed. Replacement serializes winner acceptance and retains handoff identity, but current Contract replacement mutation authority/transport remains denied. ML ranking is not proof of current eligibility/availability. There are no mounted schedule-create/reschedule, reminder dispatch, generic completion-approval or attendance-history frontend routes in these controllers.

Errors: schedule query `400 {code:"INVALID_SCHEDULE_QUERY",message:...}`; failed service/session admission `401/403` according to stage; unavailable `503 {code:"OPERATIONS_UNAVAILABLE",message:...}`. Mutation controllers use `400 INVALID_OPERATION_REQUEST`, `409 OPERATION_CONFLICT`, `503 OPS_MUTATION_UNAVAILABLE`. Do not translate a denied replacement into confirmed staffing.

## 11. Reviews: private policy gates

**BFF/public mapping status: PENDING.** This pass adds no Reviews browser operation.
Native submission and private projection DTOs below remain behind their current
security/policy gates; do not invent a public star score, approved rating scale or
`/api/v1/reviews` browser alias. A private PUBLISHED projection is not public or
PRIVATE_ML_APPROVED permission. Member 1 needs accepted eligibility/direction/scale,
moderation and audience policy plus Member 4's separately reviewed gateway route.


Sources: [Reviews transport/service](../services/reviews/src/main/java/lk/gigzlk/reviews), [Member3 deferred transport contract](api/member3-deferred-transports-v1.md). Submission, direction, scale, completion eligibility and disclosure require reviewed policies; the default authorities deny. Do not assume a public 1..5-star reputation feed.

| Method/full native path | Exact body/query and auth | Conditional `200` result |
| --- | --- | --- |
| POST `/internal/v1/reviews/assignments/:assignmentId/submissions` | `{requestId:UUID,rating:int32,text:string}`; verified party/completion/eligibility; body <=20000 bytes, domain text bound<=4000 | `{reviewId,requestId,state:"RECORDED_PRIVATE"}` |
| GET `/internal/v1/reviews/reviewees/:reviewee/private-summary` | No query; independent authorized private audience | `{count:int,average:decimal\|null}` |
| GET `/internal/v1/reviews/reviewees/:reviewee/private-reviews` | `offset?` default0/0..10000, `limit?` default25/1..100; independent audience grant | Array `{reviewId,rating,text,createdAt}` |

`400 INVALID_REVIEW_REQUEST`, `409 REVIEW_CONFLICT`, `503 REVIEW_POLICY_UNAVAILABLE`; Spring security may reject ungranted reads with `403` before controller execution. `RECORDED_PRIVATE`, moderated visibility and `PRIVATE_ML_APPROVED` are distinct. Public listing or ML ingestion is never implied by submission. Moderation is service-only; no mounted browser moderation/public-rating route exists.

## 12. Learning: courses, progress, assessments and badges

Sources: [exact Zod schemas and controller](../services/learning/src/http.controller.ts), [catalog](../services/learning/src/catalog.ts), [progress](../services/learning/src/progress.ts), [assessments](../services/learning/src/assessments.ts), [badges](../services/learning/src/badges.ts), [media](../services/learning/src/media.ts). Native domain guard/request proof defaults deny. Mutation requests below require `Idempotency-Key: <canonical UUID>`; body schemas are strict and revision integers are 1..2147483646.

| Method/full native path | Request schema / permission | Success |
| --- | --- | --- |
| POST `/api/v1/learning/courses/commands` | `CatalogCommand`; course author action | `201 Course` |
| GET `/api/v1/learning/courses/:courseId` | Course read/disclosure | `200 Course` |
| POST `/api/v1/learning/enrolments/commands` | `ProgressCommand`; verified learner | `201 Progress` |
| GET `/api/v1/learning/courses/:courseId/progress` | Own progress/disclosure | `200 Progress` |
| POST `/api/v1/learning/assessments` | `AssessmentDefinition`; author publish permission | `201 {assessmentId,version,courseId,courseRevision}` |
| POST `/api/v1/learning/attempts` | `{assessmentId:UUID,version:int}`; exact `START_ASSESSMENT`, including after enrolment lock | `201 {attemptId,assessmentId,version,questions:[{id,prompt,options:[{id,text}]}]}`; no answer key |
| POST `/api/v1/learning/attempts/:attemptId/answers` | `{answers:[{questionId:UUID,optionId:UUID}]}` 1..50; own submit | `201 {attemptId,assessmentId,version,correct:int,total:int,passed:boolean}` |
| POST `/api/v1/learning/badges` | `{attemptId:UUID}`; own qualifying achievement + issue/disclose | `201 {badgeId,policy:"quiz-pass-and-self-reported-course-v1"}` |
| GET `/api/v1/learning/badges/:badgeId` | Verify/disclose permission | `200 Badge` |
| POST `/api/v1/learning/badges/:badgeId/revocation` | `{reason:"ISSUED_IN_ERROR"\|"CONTENT_WITHDRAWN"}`; author revoke permission | `201 {badgeId,status:"REVOKED"}` |

CatalogCommand is one of:

```text
{action:"CREATE",courseId:UUID,title:string<=200}
{action:"EDIT",courseId:UUID,expectedRevision:int,title:string<=200,
 lessons:[{id:UUID,title:string<=200,body:string<=20000,videoUrl?:https URL}]}
{action:"PUBLISH"|"ARCHIVE",courseId:UUID,expectedRevision:int}
```

Titles/body use nonblank trimmed text; lessons <=50. Optional `videoUrl` accepts HTTPS URLs without username/password; reject javascript/data/http URLs. `Course` = `{id,revision,state:"DRAFT"|"PUBLISHED"|"ARCHIVED",title,lessons,publishedRevision:int|null,thumbnail:asset metadata|null}`. Published course snapshots retain their immutable asset reference; binary image bytes do not belong in PostgreSQL. **Image upload and authorized thumbnail domain/storage functions exist but no HTTP upload/retrieval controller is mounted in this route set.** Do not invent `/thumbnail`, external-URL upload or public object storage access.

ProgressCommand = `{action:"ENROL",courseId:UUID,publishedRevision:int}` or `{action:"ACKNOWLEDGE",courseId:UUID,expectedRevision:int,lessonId:UUID}`. `Progress` = `{courseId,learnerId,publishedRevision,revision,acknowledgedLessons:UUID[],lessonCount,status:"IN_PROGRESS"|"SELF_REPORTED_COMPLETE",evidence:"SELF_REPORTED_LESSON_ACKNOWLEDGEMENT"}`. It is self-reported learning, not verified job eligibility.

AssessmentDefinition (author-only):

```text
{id:UUID,version:int,courseId:UUID,courseRevision:int,
 passPercent:int[1..100],maxAttempts:int[1..10],requireCourseAcknowledgements:boolean,
 prerequisitePasses:[{assessmentId:UUID,version:int}],
 questions:[{id:UUID,prompt:string<=2000,
             options:[{id:UUID,text:string<=2000}],correctOptionId:UUID}]}
```

Prerequisites <=10, questions1..50, options2..8; every object strict. Correct option IDs stay on the author/server side. Attempts require exact-version enrolment, prerequisites and remaining allocation. Badge issuance requires a submitted passing attempt and course acknowledgements; one achievement per learner/assessment version, including after revocation. `Badge` = `{badgeId,assessmentId,assessmentVersion,issuedAt:ISO,expiresAt:ISO,status:"ACTIVE"|"EXPIRED"|"REVOKED",policy}`; expiry policy is 365 days, not a permanent certification.

HTTP boundary errors: `400 {code:"INVALID_REQUEST"}`, `403 {code:"FORBIDDEN"}`, `404 {code:"NOT_FOUND"}`, `409 {code:"CONFLICT"}`, unavailable `{code:"DOMAIN_UNAVAILABLE"}` (typically503). The default authority returns unavailable, not an accepting test double.

## 13. Crew Dispatch: groups, invitations, staffing and batches

Sources: [controller/Zod schemas](../services/crew-dispatch/src/http.controller.ts), [groups](../services/crew-dispatch/src/groups.ts), [staffing](../services/crew-dispatch/src/staffing.ts), [assignments](../services/crew-dispatch/src/assignments.ts), [batch views](../services/crew-dispatch/src/progress.ts). Same strict UUID/revision/idempotency/error conventions as Learning; request-bound leader/worker permissions and current disclosure are required, not a body-selected actor.

| Method/full native path | Exact input | Success |
| --- | --- | --- |
| POST `/api/v1/crew/groups/commands` | `GroupCommand`; UUID Idempotency-Key | `201` group/membership command result |
| GET `/api/v1/crew/groups/:crewId/members` | Current leader permission | `200 {crewId,revision,state,members:[{workerId,state}]}` |
| POST `/api/v1/crew/staffing/commands` | `StaffingCommand`; UUID Idempotency-Key | `201` durable staffing/invitation result |
| GET `/api/v1/crew/staffing/:requestId` | Staffing owner read | `200 StaffingSummary` |
| POST `/api/v1/crew/assignments` | `{requestId:UUID,invitationId:UUID}`; UUID Idempotency-Key is operation ID | `201 {operationId,requestId,invitationId,status:"PREPARED"}` |
| GET `/api/v1/crew/assignments/:operationId` | Current operation owner read | `200 AssignmentOperation` |
| POST `/api/v1/crew/assignments/:operationId/reconcile` | Exact `{}`; no new idempotency key required | `201 AssignmentOperation`; external assignment transport still denies |
| GET `/api/v1/crew/staffing/:requestId/batches` | `limit?` default20/1..50, `afterBatchId?` UUID | `200 {requestId,requestRevision,batches:Batch[],nextAfterBatchId:UUID\|null}` |
| GET `/api/v1/crew/staffing/:requestId/batches/:batchId` | Authorized owner/detail read | `200` batch detail with recipient states |

```text
GroupCommand:
 {action:"CREATE_CREW",crewId:UUID,name:string<=200}
 {action:"INVITE_MEMBER"|"REMOVE_MEMBER",crewId:UUID,expectedRevision:int,workerId:UUID}
 {action:"JOIN_CREW"|"DECLINE_CREW"|"LEAVE_CREW",crewId:UUID}
 {action:"ARCHIVE_CREW",crewId:UUID,expectedRevision:int}

StaffingCommand:
 {action:"CREATE",requestId:UUID,shiftId:UUID,shiftRevision:string<=100,
  roles:[{id:UUID,name:string,quantity:int[1..50]}]}
 {action:"INVITE",requestId:UUID,expectedRevision:int,roleId:UUID,
  workerIds:UUID[],expiresAt:ISO}
 {action:"INVITE_CREW",requestId:UUID,expectedRevision:int,roleId:UUID,
  crewId:UUID,crewRevision:int,expiresAt:ISO}
 {action:"ACCEPT"|"DECLINE"|"CANCEL_INVITATION",requestId:UUID,invitationId:UUID}
 {action:"EXPIRE"|"CANCEL_REQUEST",requestId:UUID}
```

Role names are bounded to100 in domain validation (HTTP permits up to200); use <=100. Roles1..10, workerIds1..100; invitation expiry must be future and within seven days. Group create/archive returns `{crewId,revision,state:"ACTIVE"|"ARCHIVED"}`; membership operations return `{crewId,workerId,revision,membership,acceptsWork:false}`. JOIN_CREW yields `membership:"JOINED"`, never employment consent. Staffing CREATE returns `{requestId,revision:1,state:"OPEN"}`; INVITE/INVITE_CREW returns `{requestId,batchId,invitations:[{invitationId,workerId}]}`; EXPIRE returns `{requestId,expired:int}`; CANCEL_REQUEST returns `{requestId,state:"CANCELLED"}`. Invitation transitions return `{requestId,invitationId,state,assignmentConfirmed:false}`; ACCEPT state is `ACCEPTED_PENDING_ASSIGNMENT`, not an assignment.

`StaffingSummary` = `{requestId,revision,state,assignmentConfirmed,roles:[{id,name,quantity,reserved,unfilled,assigned}],invitationCounts:[{role_id,state,n}]}`. `AssignmentOperation` = `{operationId,status,confirmation,revision}`. Status is `PREPARED`, `PENDING`, `UNKNOWN`, `CONFIRMED` or `REJECTED`; do not turn UNKNOWN into denial/replacement work. `Batch` includes `batchId,total,invitations` counts, `assignments` counts and `expiryElapsed`; detail adds recipients `{invitationId,workerId,roleId,invitationState,expiresAt,expiryElapsed,assignmentState}`. Prepared/accepted counts are not confirmed assignments. Cross-domain assignment creation and live eligibility remain separately gated.

## 14. Disputes: case lifecycle and reads

Sources: [controller](../services/dispute/src/main/java/lk/gigzlk/dispute/DisputeHttpController.java), [errors](../services/dispute/src/main/java/lk/gigzlk/dispute/DisputeHttpErrors.java), [Payment proposal](api/dispute-payment-coordination-v1.md), [events proposal](events/dispute-events-v1.md). Controller is profile `persistence`; Spring security/domain authority normally deny. Participant/admin/session/assignment and disclosure permissions are separately verified; an `ADMIN` header is not authority.

All mutations below return conditional `200 {caseId,version:string,status,eventId}` and require both `Idempotency-Key: UUID` and `X-Correlation-ID: UUID`. Expected versions are positive decimal strings; do not convert long versions through JavaScript Number.

| Method/full native path | Exact input / query |
| --- | --- |
| POST `/api/v1/disputes` | `{assignmentId:string<=200,reasonCode:string<=100,description:string<=4000}` |
| GET `/api/v1/disputes` | Required `assignmentId`; `limit?` default25/1..100; cursor `afterCreatedAt` and `afterCaseId` supplied together; `200 Summary[]` |
| GET `/api/v1/disputes/:caseId` | No body; conditional `200` authorized summary or null |
| GET `/api/v1/disputes/:caseId/history` | `afterVersion?` default`0`, `limit?` default25/1..100; `200 History[]` |
| POST `/api/v1/disputes/:caseId/review` | `{expectedVersion:string}` |
| POST `/api/v1/disputes/:caseId/response-requests` | `{expectedVersion:string,requestedAccountId:string<=200}` |
| POST `/api/v1/disputes/:caseId/responses` | `{expectedVersion:string,responseRequestId:UUID\|null,text:string<=4000}`; nullable field must still be present |
| POST `/api/v1/disputes/:caseId/decisions` | `{expectedVersion:string,outcomeCode:string<=100,rationale:string<=4000}` |
| POST `/api/v1/disputes/:caseId/withdrawal` | `{expectedVersion:string,rationale:string<=2000}` |
| POST `/api/v1/disputes/:caseId/closure` | `{expectedVersion:string,rationale:string<=2000}` |

Summary = `{caseId,assignmentId,version:string,status,createdAt:ISO,updatedAt:ISO}`; history = `[{version:string,action,createdAt:ISO}]`. List/history are authorized bounded reads, not raw evidence disclosure. The current transport has no evidence upload/download route and no Payment hold/release or Notification-send route. Removing a dispute hold cannot authorize a financial release. Independently owned holds, recipient resolution and delivery are not supplied by case lifecycle persistence.

Errors from controller advice: `400 {code:"INVALID_REQUEST"}`, `403 {code:"FORBIDDEN"}`, `409 {code:"CONFLICT"}`, `503 {code:"DISPUTE_UNAVAILABLE"}`. Security may deny before advice. Do not assume a `404` for every absent case: summary reads can return null.

## 15. AI/ML matching, embeddings and offline outputs

**Recommendation BFF mapping status: PENDING.** The exact native implemented
request/response is `POST /api/v1/ml/match` below. No authenticated browser
recommendation list/search DTO or BFF operation is installed in this pass.
`apps/marketplace/lib/recommendation-wire.ts` is a proposed synthetic UI fixture
using camelCase; it is not the snake_case native rules-v1 wire and must not be
silently cast or mapped into live recommendations. Member 4 must supply reviewed
input/source visibility, response projection, current discovery/eligibility and
gateway authority; public Reviews visibility never supplies private ML permission.
Do not expose the unauthenticated native matching app through the optional gateway.


Sources: [FastAPI application](../ml-service/app/main.py), [matching models](../ml-service/app/matching_schemas.py), [matching implementation](../ml-service/app/matching_service.py), [response models](../ml-service/app/matching_response.py), [consumer contracts](../ml-service/app/event_consumers/contracts.py), [consumer runtime](../ml-service/app/event_consumers/runtime.py).

Native **POST `/api/v1/ml/match`**, `200`, is the mounted **rules-v1 baseline**, not an E5 vector search/recommendation endpoint. It has no configured HTTP authentication middleware in this application; do not expose it publicly without a reviewed boundary. No gateway or BFF mapping exists.

```json
{
  "job": {
    "job_id":"synthetic-job", "required_skills":["painting"],
    "minimum_experience_months":6,
    "starts_at":"2026-12-15T10:00:00Z", "ends_at":"2026-12-15T12:00:00Z",
    "remote":true, "location_id":null
  },
  "worker": {
    "worker_id":"synthetic-worker", "skills":["painting"],
    "relevant_experience_months":12,
    "available_from":"2026-12-15T09:00:00Z", "available_until":"2026-12-15T13:00:00Z",
    "location_id":null
  }
}
```

Pydantic forbids extra fields. IDs/skills are nonempty strings, required skills nonempty; experience is a strict nonnegative integer. Job end must follow start, timestamps must be timezone-aware. Onsite jobs require location. Worker skills, experience and location may be null; availability endpoints must be supplied together or both null, with end after start.

Response shape:

```text
{scoring_version:"rules-v1",method:"RULE_BASED",job_id,worker_id,
 assessment_status:"COMPLETE"|"INCOMPLETE",overall_score:number|null,
 factors:{skills:Factor,experience:Factor,availability:Factor,location:Factor},
 missing_fields:string[],warnings:string[]}
Factor = {score:number[0..100]|null,weight:number,reason_code:string,explanation:string}
```

Warnings include `RULE_BASED_SCORE_NOT_HIRING_PROBABILITY` and `DOMAIN_ELIGIBILITY_NOT_CHECKED`. Missing required evidence can produce null overall score; do not interpret it as zero or eligibility. Validation error is FastAPI `422 {detail:[{loc,...,msg,type,...}]}`; this differs from Nest/Spring errors. GET `/health/live` and `/health/ready` are diagnostic. `ML_DOCS_ENABLED` controls `/docs` and `/openapi.json`; default is disabled unless configured (development example enables it).

`intfloat/multilingual-e5-small`, pgvector retrieval, offline recommendations, demand forecasts, historical received-pay suggestions, job quality, sentiment and risk have offline/internal implementations. **No additional HTTP `/recommendations`, `/forecast`, `/predict-pay`, `/sentiment` or `/embed` route is mounted by their presence.** Semantic similarity does not establish suitability, current availability, permission to view/apply, or a replacement offer. Historical received pay is not advertised salary, publisher budget, net earnings or guaranteed future pay. Synthetic evaluations do not establish real-world accuracy.

Kafka consumer activation, approved source/consent/visibility/eligibility and model/data configuration remain separate default-denying gates. Hidden/deleted authoritative snapshots invalidate caches and retain non-decreasing tombstones; frontend must not use a stale cached score to bypass withdrawal.

## 16. Backend event catalogue (not browser subscriptions)

Kafka is not exposed to browser clients. An event name/schema file is not proof of an active producer, topic ACL, consumer authority, delivery or Notification routing. Keep topic provisioning and outbox enablement separate from HTTP availability.

| Contract | Exact names / payload | State and consumption boundary |
| --- | --- | --- |
| [Member2 candidate envelope](contracts/member2-core-events-v1.candidate.schema.json) | Includes `job.published` source contract used by ML; canonical envelope fields below | Review candidate; producer/outbox switches default disabled. Do not infer automatic live delivery. |
| [Member4 candidate envelope](contracts/member4-events-v1.candidate.schema.json) | `dispute.opened` / `dispute.resolved`: `{disputeId}`; `crew.assigned`: `{requestId,invitationId,assignmentId}`; `badge.awarded`: `{badgeId}`; `ml.embedding.requested`: `{sourceId,sourceRevision}` | **Review-only candidates**, not enabled Kafka contracts. Existing uppercase Dispute outbox types are unchanged. No frontend socket aliases. |
| [ML decoder](../ml-service/app/event_consumers/contracts.py) | `job.published`, producer `marketplace`, data `{jobId,publisherAccountId,revision}` | Source/job/revision binding must agree with envelope; approved authoritative snapshot is still required |
| Same ML decoder | `ml.processing.requested`, producer `ml-service`, data `{sourceDomain,entityKind,sourceId,sourceRevision,ownerAccountId,purposes}` | Member4-only candidate; no peer producer/live topic claimed. Allowed purpose sets depend on source kind. This is **not** interchangeable with `ml.embedding.requested`. |
| [Dispute events proposal](events/dispute-events-v1.md) | Existing Dispute-owned envelope/event lifecycle and `disputeId` partitioning proposal | Payment/Notification consumer, deduplication, recipient/disclosure and topic decisions remain separate; do not publish candidate lowercase names as existing uppercase events |

ML decoder envelope has exactly `eventId`, `eventType`, `schemaVersion:1`, `producer`, `aggregateId`, `aggregateVersion`, `correlationId`, `occurredAt`, `data`. IDs are UUIDs; decoder revisions are **JSON integers**, bounded to2147483647 and non-decreasing; occurredAt is canonical UTC milliseconds. The review-only Member4 schema instead specifies a string aggregate version; these contracts are not interchangeable. Example **decoder candidate**, not a message to publish without activation:

```json
{
  "eventId":"11111111-1111-4111-8111-111111111111",
  "eventType":"job.published","schemaVersion":1,"producer":"marketplace",
  "aggregateId":"22222222-2222-4222-8222-222222222222","aggregateVersion":1,
  "correlationId":"33333333-3333-4333-8333-333333333333",
  "occurredAt":"2026-12-14T00:00:00.000Z",
  "data":{"jobId":"22222222-2222-4222-8222-222222222222","publisherAccountId":"44444444-4444-4444-8444-444444444444","revision":1}
}
```

ML purpose sets: job `embedding/job_quality/fair_pay/risk`; worker `embedding/risk`; review `sentiment/review_risk`; payment `fair_pay/risk`. Decoder schema acceptance does not authorize any source. `PRIVATE_ML_APPROVED` review disclosure must be obtained from its owner. Durable identity/fingerprint handling, replay and PostgreSQL persistence are backend responsibilities; do not implement frontend Kafka acknowledgements.

## 17. Integration checklist and unresolved contracts

- Supply reviewed BFF session custody, immutable principal/delegation, CSRF, internal client origins/assertions and current resource/disclosure authority. Normal providers stay denying until then; no new env flag alone completes this.
- Configure an actual public gateway route/TLS/CORS plan and resolve native port collisions. The current gateway mock and shared infrastructure Compose do not mount business upstreams.
- Chat null-redaction validation/projection is implemented; accepting Socket.IO session handshake, gateway Upgrade/origin/session review and live moderation/worker acceptance remain pending. Keep arbitrary room/principal/recipient selection rejected.
- Add reviewed browser mappings for offers/drafts, Notification inbox, Reviews, PayHere and richer Learning/Crew/Dispute views where needed. Native controller existence does not make a BFF endpoint.
- Resolve Payment sandbox-to-business-funding, complete current completion evidence/authority, release and provider payout contracts. Do not fabricate a working initiation-to-payout frontend sequence.
- Keep Review scale/eligibility/audience and ML source/consent/visibility contracts denied until accepted. Representative-data validation and accuracy remain independent of synthetic tests.
- Retain `CORE_SPINE_RUNTIME_PROFILE=DISABLED`, service-specific default-denying providers and database/outbox `enabled=false` defaults. Reviewed non-production composition is distinct from production authorization.
- `JNP-CANCEL-01` is scoped cancellation/reconciliation evidence. Its protected restore authority, per-ticket identity, budget/settlement retention and reviewed attachment gates cannot be bypassed to enable ordinary browser delivery, refresh, cleanup or session retirement.

## 18. Diagnostic routes

These are native operational endpoints, with no gateway business mapping. They accept no business JSON or role parameters. Health/readiness does not grant access or prove that business integration is active.

| Services | Method and full native paths | Success / failure representation |
| --- | --- | --- |
| Auth, Payment | GET `/health/live`, GET `/health/ready` | `200 {status:"UP",service:"auth"\|"payment"}`; DB readiness failure `503 {status:"DOWN",service:...}` |
| User, Marketplace, Contract | GET `/health/live`, GET `/health/ready` | `200 {status:"UP",service:<name>}`; ready also includes `businessRoutes`; failure503 DOWN |
| Chat | GET `/health/live`, GET `/health/ready` | `200 {status:"UP",service:"chat"}`; ready verifies schema/Redis where configured, failure503 |
| Notification | GET `/health/live` | `200 {status:"UP",service:"notification"}`; no readiness controller in this module |
| Auth recovery | GET `/health/recovery` | Reviewed internal readiness or503 UNAVAILABLE; section5 |
| ML | GET `/health/live`, GET `/health/ready` | `200 {status:"UP",service:"ml-service"}` / `{status:"READY",service:"ml-service"}`; not-ready503 `{status:"NOT_READY",service:"ml-service"}` |
| Operations, Reviews, Dispute | GET `/actuator/health`, GET `/actuator/health/liveness`, GET `/actuator/health/readiness` | Spring health/probes, minimal `{status:"UP"}` or non-UP status; readiness DB/profile configuration applies, security access may deny |
| Payment, Notification | GET `/` | Scaffold greeting, not a business API or readiness check |

Learning/Crew's controller set does not mount a `/health` endpoint; do not infer one from other Nest services. ML docs are conditional GET `/docs`, `/openapi.json` (and FastAPI's docs OAuth redirect helper), not business endpoints. See each service's `runtime.ts`, `main.ts`, health controller or Spring `application.properties` for these diagnostic definitions.

## 19. Synthetic response examples for native clients

The schemas in each route table define exact request fields and the response type. The following examples supplement those tables; they are conditional authorized successes, not observed live records. Repeated UUIDs below are synthetic selectors. Do not copy them as authority or expect these resources to exist.

Auth registration (`201`) and User own profile (`200`):

```json
{"id":"11111111-1111-4111-8111-111111111111","status":"PENDING_VERIFICATION"}
```

```json
{"accountId":"11111111-1111-4111-8111-111111111111","kind":"WORKER","displayName":"Synthetic Worker","biography":"Example","state":"ACTIVE","discoverable":false,"revision":1,"updatedAt":"2026-12-14T00:00:00.000Z"}
```

Native application (`201` submit / `200` read or transition); native pages wrap rows in `items` and `nextCursor`:

```json
{"id":"11111111-1111-4111-8111-111111111111","jobId":"22222222-2222-4222-8222-222222222222","applicantId":"33333333-3333-4333-8333-333333333333","message":"Synthetic application","submittedAt":"2026-12-14T00:00:00.000Z","state":"SUBMITTED","revision":1,"jobRevision":1}
```

Durable money-movement request (`200`; no live provider payout implied), original lookup/reconciliation use the same shape:

```json
{"operationId":"11111111-1111-4111-8111-111111111111","kind":"WITHDRAWAL","paymentId":null,"amountMinor":"10000","currency":"LKR","state":"REQUESTED","version":0,"createdAt":"2026-12-14T00:00:00.000Z"}
```

Email submission/lookup/cancel representation (`202` first submit, otherwise `200`):

```json
{"notificationId":"11111111-1111-4111-8111-111111111111","requestId":"22222222-2222-4222-8222-222222222222","status":"QUEUED","deliveryOutcome":"NOT_SENT","expiresAt":"2026-12-14T01:00:00.000Z","attempts":0,"cancellationRequested":false}
```

Status enum: `QUEUED`, `SENDING`, `RETRY_WAIT`, `SENT`, `FAILED`, `CANCELLED`, `EXPIRED`, `DELIVERY_UNKNOWN`; outcome enum: `NOT_SENT`, `ACCEPTED`, `MAY_HAVE_BEEN_SENT`. Provider acceptance is not proof of recipient receipt.

Learning CREATE/read (`201` / `200`) and Crew CREATE (`201`):

```json
{"id":"11111111-1111-4111-8111-111111111111","revision":1,"state":"DRAFT","title":"Synthetic course","lessons":[],"publishedRevision":null,"thumbnail":null}
```

```json
{"crewId":"11111111-1111-4111-8111-111111111111","revision":1,"state":"ACTIVE"}
```

When present, thumbnail metadata is `{key,versionId,contentType:"image/jpeg"|"image/png"|"image/webp",size:int,sha256:string}`. Existing domain validation requires 12 bytes..2MiB and matching magic bytes/container structure; this does not create a mounted multipart endpoint.

Request examples can be constructed directly from the exact schemas without adding identity fields. For example, native course creation is `{"action":"CREATE","courseId":"11111111-1111-4111-8111-111111111111","title":"Synthetic course"}` plus the UUID idempotency header; its BFF equivalent is not a generic passthrough route. Native review submission is `{"requestId":"11111111-1111-4111-8111-111111111111","rating":1,"text":"Synthetic feedback"}` **only if an independently accepted scale/eligibility policy permits that value**. Neither example activates a denied provider.

## 20. Reference maintenance and verification

This document was assembled from controllers, DTOs/Zod/Pydantic models, response projections, runtime factories, gateway and example environment/Compose files at the source snapshot above. No services, migrations, Docker stack, credentials or runtime flags were activated to write it. No runtime test execution or hosted-CI result is claimed by this documentation change.

When changing an endpoint, update both its native and BFF entries, input/output schema, authority boundary and mounted/gated state. Treat controller return types and safe response projections as authoritative over historical proposals. Keep examples synthetic and credentials out of this guide.

### Member 1 catalogue/pre-auth contract candidate — 19 December 2026

See [versioned catalogue and pre-auth exports](api/member1-catalogues-preauth-contracts-v1.md).
`GIGZLK_JOB_FILTERS_V1` now supplies exact BFF/UI category, district and shift IDs;
unknown values reject400 in configured BFF admission. Native metadata/schema
population remains unavailable503 until Member2 adopts the catalogue. No filters
are ignored. Anonymous discovery remains q/after/limit only; metadata stays protected.

`GIGZLK_PREAUTH_CONTEXT_V1` and `GIGZLK_BFF_PAYLOAD_PROOF_V1` are server-only
review contracts, not accepting runtime providers. The bootstrap factory is
unmounted; the normal client-context route/custody gates remain unchanged.
Absolute15m context/5m CSRF validity and established-cookie cross-tab reuse have
synthetic port tests. Durable store, first-contact races and proof issuer/
canonicalization need joint sign-off before attachment; parsing is not authority.
### Member 1 Phase 3 BFF opt-in candidate — 19 December 2026

[Exact composition and browser protocol](deployment/member1-phase3-bff-wiring-v1.md).
Explicit GET `/api/v1/client-context` now routes to the shared PostgreSQL/bootstrap
factory ONLY under reviewed dev/test opt-in with installed role/restore/pool host
bindings. Default/production still deny503. Conditional response remains exactly
`{csrfToken}`/no-store; first cookie is Expires-only and must be confirmed by a
second existing-cookie request before credential submission. BFF-local
`X-Gigzlk-Context-Mode` is bootstrap/confirm/reconcile, not proof authority.

Conditional login delivery adds202 SIGN_IN_COOKIE_PENDING, never login success:
a separate GET auth/session must confirm the exact durable cookie association and
current session before200 AUTHENTICATED. Other exact account201/202/200 mappings
are unchanged. Uncertain/nonconforming results retain original ownership; no
replacement/automatic retry. `/verify-email` and `/password-reset` use fragment-only
transient tokens, no-referrer and explicit submission. Native metadata population
still returns JOB_FILTER_NOT_AVAILABLE503; no anonymous filter widening.

Flags do not install accepting custody, receivers, roles or protected restore.
The project owner confirmed those host bindings remain pending; no activation or
end-to-end accepting account/SMTP/HTTPS claim is made by this increment.