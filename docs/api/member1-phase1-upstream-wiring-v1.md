# Member 1 Phase 1 service and frontend wiring

This feature branch starts from main d24c8f7 (#304), then cleanly merges main
52c8742 (#305/#308/#306). Member 3's final gateway revision is ba5ef7c; Member 4's
HTTP revision is 7967caf. Only this feature worktree was modified. No deployment,
production grants/keys or accepting runtime authority is installed.

## Exact wired HTTP routes

| Browser BFF route | Method | Canonical upstream | Frontend |
|---|---|---|---|
| /api/v1/jobs | GET/POST | /internal/v1/marketplace/jobs | Current discovery / publish |
| /api/v1/jobs/:id | GET | /internal/v1/marketplace/jobs/:id | UUID details |
| /api/v1/jobs/:id/applications | POST | corresponding private Marketplace route | Application form |
| /api/v1/contracts/assignments/:id | GET | /internal/v1/contracts/assignments/:id | Marketplace and separate Admin lookup |
| /api/v1/payments/:id | GET | /api/v1/payments/:id | Payment status |
| /api/v1/payments/:id/approve | POST | corresponding Payment route, Idempotency-Key header | Completion confirmation |
| /api/v1/chat/conversations | POST | /internal/v1/chat/conversations | Assignment conversation |
| /api/v1/chat/conversations/:id/messages | GET/POST | corresponding internal Chat route | Explicit history / message |
| /api/v1/operations/assignments/:id/schedules | GET | /internal/v1/operations/assignments/:id/schedules | Bounded time-window view |
| /api/v1/learning/courses/:id | GET | same Learning route | Safe course summary, no answer keys |
| /api/v1/learning/courses/:id/progress | GET | same Learning route | Self progress |
| /api/v1/learning/badges/:id | GET | same Learning route | Platform badge, not external qualification |
| /api/v1/learning/enrolments | POST | /api/v1/learning/enrolments/commands, action ENROL | Enrolment |
| /api/v1/learning/courses/:id/progress | POST | /api/v1/learning/enrolments/commands, action ACKNOWLEDGE | Lesson acknowledgement |
| /api/v1/crew/groups/:id/members | GET | same Crew route | Member count only |
| /api/v1/crew/staffing/:id | GET | same Crew route | Local staffing status |
| /api/v1/crew/assignments/:id | GET | same Crew route | Original assignment-operation status |
| /api/v1/crew/groups | POST | /api/v1/crew/groups/commands, action CREATE_CREW | Crew creation |
| /api/v1/crew/groups/:id/join | POST | /api/v1/crew/groups/commands, action JOIN_CREW | Consent-based join |
| /api/v1/disputes/:id | GET | same Dispute route | Participant/Admin safe summary |
| /api/v1/disputes/:id/history | GET | same Dispute route | Bounded history, no private notes |
| /api/v1/disputes | POST | same Dispute route | Participant opens assignment dispute |
| /api/v1/client-context | GET | protected BFF custody/CSRF port only | Pre-write CSRF retrieval |

Learning/Crew mutation identities become exact UUID Idempotency-Key headers;
Dispute opening additionally maps its UUID correlation selector to X-Correlation-ID.
These are original-operation selectors, not authority. Browser extra actor/grant
fields are rejected. Dispute and Schedule versions remain decimal strings; no
Java-long/JavaScript precision loss. Schedule windows retain exact UTC inputs,
positive <=93-day bounds and no duplicate/unknown query fields.

Server-only auth.check calls POST /internal/v1/auth/session/check. The additive
createAuthCurrentAdapter implements AuthPort.current and checks the original
server-selected session. Only stable SESSION_INVALID establishes invalidity;
SERVICE_AUTH_INVALID, SERVICE_ACCESS_DENIED or unknown 401 remains unavailable,
not invalid/anonymous. An empty Dispute security-chain 403 remains forbidden.
No private token-check browser route exists.

Existing explicit Auth login/logout/session and listing cancellation handlers are
unchanged. The catch-all excludes /auth/*: proposed admission/bootstrap/reconcile/
replacement endpoints remain404. #300/#301/#304 custody/lockout contracts are not
repurposed. JOB_CLOSED never confirms admission cancellation or replacement login.

## Socket.IO and notification hooks

Marketplace uses socket.io-client4.8.4, matching #306. createChatRealtime and
useChatRealtime implement /socket.io, default namespace, WebSocket only,
acknowledged chat:join and chat:message, and server notification:push invalidation.
See the official [client options](https://socket.io/docs/v4/client-options/) and
[acknowledgement API](https://socket.io/docs/v4/client-api/).

Normal pages supply NO profile; uiEnabled/handshakeReviewed default false.
A reviewed same-origin authenticated gateway/proxy composition is still required.
No service credential, JWT, actor ID or guessed handshake auth field enters a
browser Socket.IO query/auth payload. Browser WebSocket extraHeaders are not used.
Server-side admission/membership and #306's pinned principal remain authoritative;
a browser readiness flag grants nothing. No BFF WebSocket proxy is fabricated.

Connections use forceNew, no automatic reconnect and retries0. Reconnect/join is
explicit and requires fresh current checks. Messages are deduplicated by sequence,
conflicting duplicate data disconnects, and gaps/out-of-order arrival require
authorised HTTP history. Message bodies stay only in bounded memory; scope changes
hide old messages and close the old controller. Notification push is content-free
INBOX_CHANGED only, never inbox content or recipient-delivery acknowledgement.

Before sending, a pending record retains conversationId/requestId ONLY. No text,
credentials or CSRF token enters storage. Lost ACK/timeout leaves the same pending
record across reload/controller recreation and changed request IDs; no auto resend
or local reset. Independent original-request lookup/settlement is still required
to clear uncertainty. History alone does not prove whether that request committed.
A successful send ACK means local commit, not recipient delivery or durable socket
history. Admin sockets require a separate recipient/MFA contract and remain absent.

## Trusted runtime composition, security and budgets

packages/bff contains typed request builders, bounded strict JSON HTTP clients,
response projections and createServiceBff. Both normal app wrappers use
createServiceBff() with NO dependencies and literal domainAttachmentReady=false.
Origin/environment/Redis configuration alone cannot enable custody or authority.
The owned JNP prepared-verification readiness profile is not reused as permission.

An accepting owner-reviewed composition must independently implement BffAuthority:
resolve (current server custody, session/quarantine, separate ADMIN audience/MFA),
requireCsrf/csrfToken, exact operation/resource/payload credentials, durable original
beginMutation, and current requireDisclosure. Browser Authorization/Cookie/actor
claims never become upstream authority. Service assertion and application audiences
remain separate. There is no production signer, token vault or shortcut identity map.

POST requires exact Origin and context-bound CSRF; same-origin Fetch Metadata is
checked when supplied. Reads require current resource permission and final disclosure,
including authorised empty lists. Mutations durably enter before dispatch. Terminal
completion/uncertainty writes are awaited; ambiguous entry remains owner-held until
settlement. Lost ACK/timeout never proves rollback, releases protected business
capacity or authorises a replacement operation. Later disclosure denial never
rewrites an acknowledged commit. Test doubles establish lifecycle order only.

Trusted configuration explicitly provides per-service HTTPS origin, timeout,
concurrency cap, failure threshold and cooldown. No production defaults exist.
Native certificate/hostname validation, no redirects,128KiB strict response bound,
32KiB BFF request bound and total connection/body deadline apply. Service timeout
is <=6500ms, invocation <=11000ms; remaining-budget checks cover signing/read-only
authority, transport and final disclosure. Unknown error bodies are never forwarded.
Circuits return unavailable, without stale/sample fallback or automatic write retries.
Connection counters do not substitute for durable business-settlement ownership.
Replica-wide capacity and deployment-specific phase allocations remain unapproved.

The browser uses same-origin/no-store/error-on-redirect fetch, bounded strict JSON,
CSRF and one total deadline. It stores only non-secret UI pending state/selectors.
Server custody must independently enforce ownership across tabs, devices, cleared
storage and changed payloads. Session storage is not security authority.

## Deliberately gated scope

Normal Learning/Crew continue503; Dispute's independent deny-all/403 security chain,
Socket.IO admission denial, Auth custody/browser delivery and Admin MFA gates remain
unchanged. Attendance mutations, emergency reporting, reviews and notification
inbox/content stay unavailable. No guessed endpoints or source profiles are sent
to ML: /api/v1/ml/match is assessment, not an authorised recommendation feed.

Course authoring/assessment administration/badge issuance/revocation, bulk staffing
mutations/assignment reconciliation and Dispute decisions are NOT exposed through
a generic JSON proxy. Their browser policy/disclosure workflows need separate owner
review. Only the named read/participation operations above are claimed wired.
No Kafka event candidates become accepted topics, grants or business mutations.

Remaining live gates: real service/delegation/current-session registrations and
signing, current resource/recipient/Admin policies, concrete general business-intent
custody and authoritative uncertain recovery, approved same-origin socket handshake,
notification inbox and ML source contracts, measured budgets/TLS/restore/ingress,
then joint positive/negative environment verification and explicit activation.
No granting identity or production key is introduced by this PR.

## Evidence boundaries

Adapter tests use real HTTP sockets with synthetic accepted proof/data. Real
listing integration also calls actual Marketplace HTTP/JWT/PostgreSQL through
the new client/BFF projection. The existing real Auth/BFF/TLS SQL/recovery suite
is retained, with a separate native TLS transport fixture for the new Auth client.
Socket tests use a real Socket.IO server/client with synthetic authority. They do
not replace #306's owner Redis/PostgreSQL/pinned-principal evidence or establish
accepted gateway authority. Domain request/projection tests exercise merged DTO
contracts, not successful Learning/Crew/Dispute live authorization.

Playwright covers actual denying Next routes, no-cookie behavior and disabled
socket startup, plus successful form flows using explicit BFF JSON fixtures.
Those are browser contract tests, not deployed end-to-end acceptance. Synthetic
browse/recommendation examples remain labelled previews, never live fallbacks.
Local native TCP TLS failed even outside the new client; the existing owned
--local-socket profile passes with CA/hostname checks and untrusted-CA denial.
Hosted Linux runs ordinary TCP independently; no verification bypass is used.
Initial failing attempts are excluded from passing counts. Tests inside each BFF
file retain concurrency/race assertions; files are serialized to avoid artificial
parallel-process deadline contention. Shared package code is typechecked/linted,
and CI triggers include packages/bff/**.

Final local results on the synced branch: **187** BFF tests (including real
HTTP/Socket.IO contract cases), **29** admission-UI tests, **26** real listing
HTTP/JWT/PostgreSQL groups, **26** Auth/BFF/TLS groups, **32** Marketplace and
**8** Admin Playwright executions passed. Both app builds, typechecks and lints
passed, including the shared package lint. The browser navigation checks now
explicitly await the expected route and distinguish the HTTP conversation field
from the separate realtime conversation field. No production timeout, permit or
authority assertion was removed to obtain those results.

## P2 contract alignment follow-up

Crew JOIN responses use the merged `membership: "JOINED"` and
`acceptsWork: false` contract, not the CREATE response's `state: "ACTIVE"`.
The BFF projects membership to browser summary state while withholding worker
identity. Payment versions accept integer zero with their own bounded validator;
positive amount and other revision validators remain unchanged.

Regression coverage includes the actual JOIN payload through HTTP/BFF/browser
projection, malformed membership rejection, authorized version-zero Payment
reads, invalid versions and unchanged positive monetary bounds. The combined
Playwright regression uses explicit BFF fixtures; it is not live Crew/Payment
authorization evidence. No runtime provider or activation gate changes.
