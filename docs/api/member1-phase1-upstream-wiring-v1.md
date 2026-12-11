# Member 1 Phase 1 HTTP/BFF/frontend wiring

Baseline `d24c8f7` includes merged #304. This branch implements typed clients,
browser fetchers/forms and an explicitly injected BFF composition for the HTTP
contracts actually present on main. It does not deploy services or grant service
permissions. All normal Marketplace/Admin providers remain default-denying.
The owned JNP prepared-verification readiness flag is not authority for these
other operations and is not consumed as an enable switch here.

## Implemented route inventory

| Browser BFF route | Method | Canonical upstream | UI |
|---|---|---|---|
| `/api/v1/jobs` | GET | `/internal/v1/marketplace/jobs` | Current listings search on `/` |
| `/api/v1/jobs/:id` | GET | `/internal/v1/marketplace/jobs/:id` | UUID `/jobs/:id` details |
| `/api/v1/jobs` | POST | `/internal/v1/marketplace/jobs` | Publish form on `/services` |
| `/api/v1/jobs/:id/applications` | POST | `/internal/v1/marketplace/jobs/:id/applications` | Application form on details/workspace |
| `/api/v1/contracts/assignments/:id` | GET | `/internal/v1/contracts/assignments/:id` | Marketplace workspace; separately denied Admin lookup |
| `/api/v1/payments/:id` | GET | `/api/v1/payments/:id` | Payment status form |
| `/api/v1/payments/:id/approve` | POST | `/api/v1/payments/:id/approve` | Completion confirmation/approval form |
| `/api/v1/chat/conversations` | POST | `/internal/v1/chat/conversations` | Open assignment conversation |
| `/api/v1/chat/conversations/:id/messages` | GET/POST | `/internal/v1/chat/conversations/:id/messages` | Explicit history refresh/message form |
| `/api/v1/client-context` | GET | Server-owned BFF custody/CSRF port, no upstream | Pre-write CSRF retrieval |

Additionally, server-only `auth.check` calls the mounted
`POST /internal/v1/auth/session/check` with `{accessToken}` and separately
selected service credentials. `createAuthCurrentAdapter` implements only the
existing `AuthPort.current` contract. It checks the exact server-selected session;
401 becomes INVALID for that session, unavailable authority never does. There
is no browser route for private token checking or token body exposure.

Existing explicit `/api/v1/auth/login`, `/logout`, `/session` and listing
`/api/v1/jobs/:jobId/cancel` retain their own unchanged handlers. The catch-all
excludes `/auth/*`: all proposed admission/bootstrap/reconcile/replacement paths
remain 404, preserving #300/#301. Listing cancellation remains separate from
Auth CANCEL_LOGIN grants and JOB_CLOSED cannot unlock admission/replacement.

## Trusted composition and custody

`packages/bff/service-contracts.ts` contains exact operation inputs, path builders
and output projections; URLs, actor identities and credential headers are never
selected by browser input. `internal-http.ts` exports `createInternalClients`.
`http.ts` exports `createServiceBff` and the mandatory `BffAuthority` ports.
Both app wrappers use `createServiceBff()` with NO dependencies and literal
`domainAttachmentReady=false`; setting an origin/environment variable cannot
enable them. No accepting environment loader is added.

An owner-reviewed in-process composition must supply current readiness, canonical
origin, application audience, clients and independently implemented custody:

- `resolve`: authenticated server-owned context, current Auth/session/quarantine
  checks; Admin needs separate Admin audience, authority and recent MFA.
- `requireCsrf` / `csrfToken`: context-bound CSRF issuance/validation. POST also
  enforces exact configured Origin and same-origin Fetch Metadata when supplied.
- `credentials`: service-registered assertion/user proof for this exact
  caller/application/operation/resource/payload. Browser Authorization/Cookie,
  actor IDs and roles are NEVER forwarded. Service assertion audience remains
  distinct from application audience. The library does not invent a signer,
  assertion format for Chat/Contracts, grant registration or Admin permission.
- `beginMutation`: independently bounded DURABLE original-context/payload/
  idempotency intent, including uncertain entry ownership, before HTTP dispatch.
  Its local current check is captured; `confirmed`/`uncertain` writes are awaited.
  Lost ACK, timeout or journal failure retains the original guard. This new port
  is NOT implemented by an in-memory production map or by the Auth admission
  namespace. Test doubles establish ordering only. A caller must not install an
  accepting write composition until its real domain custody is reviewed.
- `requireDisclosure`: current independent permission rechecked after upstream
  completion and any durable intent settlement, before returning allowlisted data.

Pre-dispatch authentication/authorization failures remain 401/403. An uncertain
or post-dispatch mutation remains 503 AUTH_UNAVAILABLE/recovery-pending; no
claim that abort rolled back or authorizes replacement. Confirmed work is never
rewritten as rollback when later disclosure fails. General-purpose mutation
reconciliation is an owner handoff, not an invented browser reset endpoint.

## Budgets, circuits and data

The trusted caller explicitly configures per-service origin, timeout, max in-flight,
failure threshold and cooldown. There are no production defaults. Native HTTPS
validates certificates/hostname, uses no redirects, accepts bounded strict JSON
(128 KiB), and caps total connection/receipt/execution by min(service limit,
current invocation remainder). The BFF invocation ceiling is 11000ms and each
service timeout is at most 6500ms, with current checks after asynchronous work.
Readonly authority/signing waits are abort-bounded; a late credential resolution
cannot dispatch. Durable entry/settlement remains owned/counted until underlying
work settles, rather than releasing capacity on response timeout.

Each explicitly configured service has a concurrency counter and circuit state.
Circuit rejection is 503, with no automatic retry, stale cache, synthetic data or
cross-service fallback. Sockets use no persistent agent pool; inventory reports
configured in-flight caps. These counters are NOT business settlement evidence;
durable mutation guards remain separately owned. Replica/shared workload totals
and production phase allocations still need measurements and owner agreement.
Fixture limits are test inputs, not adopted deployment settings.

Response allowlists omit upstream publisher/account/private fields and tokens;
errors never forward backend bodies. Payments use decimal minor-unit strings,
and approval/release never claims external payout. Contract lookup is not a new
contract acceptance. Message timestamps are explicit UTC milliseconds; message
sequence and cursor values remain decimal strings. No credentials, CSRF tokens,
message text or payload snapshots enter browser storage/logs.

The browser uses same-origin BFF fetch, no-store, error-on-redirect, bounded body
reads and one deadline covering CSRF/fetch/body validation. It does not retry
mutations. It persists only a non-secret operation/resource pending lock. A lost
result locks the control across reload and changed payload until separate
authoritative recovery exists. Session storage is UI suppression only; server
custody must enforce cross-tab/device/original-operation ownership independently.

## Explicitly not fabricated on this main

| Owner | Missing interface / next input |
|---|---|
| Member 2 | Accepting login/admission/reference custody and browser delivery; real service signer/registration and general business intent ownership; Admin audience/MFA permission mappings |
| Member 3 | Reviewed Socket.IO gateway URL/handshake/room/events/reconnect-replay contract; general notification feed/delivery acknowledgement. Current Notification routes are **email-verification service operations**, not a user feed. Payment authorization clients still deny without their owner dependencies. |
| Member 4 | Mounted Ops/Disputes/Learning/Crew business transports and their authority/response schemas. Dispute paths in docs are explicitly proposals; Learning/Crew are isolated domain logic. ML exposes `/api/v1/ml/match`, but that is an assessment over trusted source profiles, not an authorized recommendation feed. Live recommendation retrieval and payload authority are still required. |

No gRPC definitions or Socket.IO server contract was found for these absent
transports. The branch does not guess routes, join browser-selected rooms,
invent notification events or send browser-authored worker qualifications to ML.
An asynchronous question requesting owner revisions was raised during work;
only OnePay sandbox PR #305 was open at the initial inventory. Unsupported paths
stay unavailable and are not listed as wired frontend flows.

Existing synthetic browse/recommendation examples remain explicitly labelled
preview fixtures. Current-listing requests NEVER fall back to them, and their
IDs never become live listing/application authority. Full removal of those
previews awaits the missing authorized source contracts, not an empty-success
projection of service failure.

## Verification boundaries

New adapter tests use real HTTP sockets with synthetic proof/data; real listing
integration additionally calls actual Marketplace HTTP/JWT/PostgreSQL through
the new BFF/client/projection. The Auth/BFF/TLS suite retains all original real
SQL/recovery tests and adds a separately labelled native TLS transport fixture
for the new Auth client. The fixture is not an accepting Auth login composition.

Playwright exercises actual unconfigured Next routes/403/503/no-cookie behavior
and browser form wiring. Successful browser response cases intercept BFF JSON:
they are browser contract tests, not deployed end-to-end service authority.
No accepting service credentials, production grants/keys, deployment, physical
restore authority or browser activation is provided or claimed by this branch.

Local verification: **165** BFF unit/regression tests, **29** admission-UI tests,
**26** real listing integration groups, **26** Auth/BFF/TLS groups,
**24** Marketplace and **6** Admin Playwright executions passed. Both apps passed
typecheck, zero-warning lint and production build. Shared package TypeScript is
included in app compilation and the Marketplace lint command; CI path filters
include `packages/bff/**` so shared-only changes also trigger both frontend jobs.

The local native TCP TLS probe failed even outside the new client. Verification
therefore uses the pre-existing `--local-socket` owned harness: native HTTPS/TLS,
explicit CA and hostname checks remain enabled, including untrusted-CA denial.
The optional disposable socket path requires the explicit fixture flag and a
localhost HTTPS origin; it is not a browser option or production enable switch.
Hosted Linux CI runs its standard TCP profile separately. Initial failing runs
are not counted as passing evidence. The catch-all's initial 503 interception of
unmounted admission paths was corrected to 404 and the complete browser suite
then passed; existing admission source/contracts were not altered.
