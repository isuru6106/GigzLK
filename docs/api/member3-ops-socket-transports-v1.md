# Member 3 Ops and Socket.IO transports — DEL-05.T1

December 11, 2026. Base: main `e274f19` (merged #305). This document distinguishes
mounted, default-denying transports from live/jointly accepted integration.
Member 1 can build clients against these versioned transport shapes; successful
live traffic still requires the authority registrations/adapters below. No
Gateway/BFF route or live financial behavior is activated by this change.

## Exact mounted HTTP routes

| Service | Method and path | Input | Output / runtime gate |
| --- | --- | --- | --- |
| Operations | GET `/internal/v1/operations/assignments/{assignmentId}/schedules` | UUID assignment; exactly one `from` and `until` ISO instant each | `{schedules: ScheduleItem[]}`; current runtime returns 401 `SERVICE_AUTH_INVALID` because inbound registration/verifier is unavailable |
| Chat | POST `/internal/v1/chat/conversations` | Exactly `{assignmentId: string}` | `{conversationId: UUID}`; default authority denies 403 |
| Chat | POST `/internal/v1/chat/conversations/{id}/messages` | Exactly `{requestId: UUID, text: string}` | Existing durable Message; default authority denies 403 |
| Chat | GET `/internal/v1/chat/conversations/{id}/messages?after=0` | Optional nonnegative decimal int64 cursor | Up to 50 Messages; default authority denies 403 |

Operations `ScheduleItem`: UUID `id`, string `assignmentId`, ISO instant
`startsAt`/`endsAt`, IANA `timeZone`, `status` (`SCHEDULED` or `CANCELLED`), and
decimal **string** `version` (no JavaScript integer truncation). The window must
be positive, at most 93 days, years 1–9999 and at most microsecond precision.
Duplicate/unknown query parameters are rejected. The 93-day and 100-result bounds
are existing internal limits, not a newly accepted frontend pagination policy.
No filtering by row status is added: the reviewed assignment eligibility policy
remains `CONTRACT_ACCEPTED`, explicit `READ_SCHEDULES`, bound worker/publisher only.

Request-bound `ScheduleHttpAuthority` is the composition point for independent
inbound admission, current Auth, Contract and permission checks. Its runtime
implementation denies; outbound Operations assertion keys do not grant inbound
or user permissions. The existing request-bound adapter performs current checks
before storage and final disclosure, including authorized empty lists. The
controller never accepts account/caller identity as query input.

Existing reviewed schedule failure mappings remain: inbound 401
`SERVICE_AUTH_INVALID`, inbound grant 403 `SERVICE_ACCESS_DENIED`, delegated
401 `SESSION_INVALID`, dependency 503 `AUTH_UNAVAILABLE`/`CONTRACT_UNAVAILABLE`,
and concealed 404 `SCHEDULES_NOT_FOUND` only after session validation. Authorized
empty results return 200. The newly introduced structural 400
`INVALID_SCHEDULE_QUERY` and fallback 503 `OPERATIONS_UNAVAILABLE` are transport
proposals pending Member 1/2 review; generic failures never become SESSION_INVALID
or reveal stored data. Every controller response carries `Cache-Control: no-store`.

Chat's request-local guard authenticates before DTO validation; it retains that
authority only on the current request. Domain operations independently revalidate
identity/participant binding and disclosure. Existing 400/403/409/503 conventions,
caller-scoped message retries and `Cache-Control: no-store` are preserved.
No browser token forwarding header, new service grant or cookie policy is guessed.

## Socket.IO v1 schema

Engine path `/socket.io`, default namespace `/`, **WebSocket transport only**.
The trusted BFF/service handshake proof format is intentionally still an authority
adapter dependency: no user-supplied account ID authenticates a socket. Runtime
`DeniedSocketAuthority` rejects even with a healthy Redis connection and approved
Origin. `CHAT_SOCKET_ORIGINS` is an exact origin allowlist; empty denies all.
`CHAT_REDIS_URL` enables the Redis adapter, not authorization. Missing/unavailable
Redis denies socket business operations. Configured dependency loss also makes
readiness fail. No credential or message payload is logged.

Canonical implemented schemas/types are exported from
[`transport-schemas.ts`](../../services/chat/src/transport-schemas.ts).
They are transport version 1; this is not approval of missing live identity policy.

| Event | Direction | Exact payload / result |
| --- | --- | --- |
| `chat:join` | Client → server, acknowledgement required | `{conversationId: UUID}` → `{ok:true,data:{conversationId}}` after current history/membership authorization |
| `chat:message` | Client → server, acknowledgement required | `{conversationId: UUID,requestId: UUID,text: string}` → `{ok:true,data:Message}`; join required, sender comes from verified authority |
| `chat:message` | Server → authorized recipient | `{conversationId: UUID,message: Message}` |
| `notification:push` | Server → authorized recipient only | `{notificationId: UUID,kind:"INBOX_CHANGED"}`; content-free invalidation, not notification content or delivery acknowledgement |

Message shape is `{sequence:string,sender_id:string,body:string,created_at:ISOInstant}`.
Sequence is positive int64 encoded as text; body is nonblank, no NUL and at most
4000 Unicode code points. Socket messages share PostgreSQL sender/request retry
identity with HTTP. Conflicting retries fail; unknown outcomes recover through
authorized history and the original request ID, not a replacement send identity.

Failure acknowledgements are `{ok:false,code:"SOCKET_BUSY"}` or
`{ok:false,code:"SOCKET_OPERATION_UNAVAILABLE"}`. Admission errors expose only
`SOCKET_ACCESS_DENIED`. These new transport labels require Member 1 review and
do not represent accepted Auth HTTP error mappings. Operation failure disconnects
the socket rather than keeping a usable stale membership. Only one client
operation runs per socket at once. Unknown events never call domain operations.

No message bodies are broadcast to rooms. Cross-node Redis notifications contain
only committed conversation/sequence references. Each receiving node re-fetches
history through that recipient's current authority before emitting a message.
Notification invalidation similarly rechecks each local recipient. Room membership
is a routing hint, never authority. Redis requires private per-environment access,
ACLs and trusted service nodes; the fixed adapter prefix is `gigzlk:chat:socketio:v1`.
No external Redis emitter or public publish endpoint is installed.

The [official Redis-adapter documentation](https://socket.io/docs/v4/redis-adapter/)
does not support connection-state recovery. It can otherwise fall back to local
delivery on dependency loss; this implementation instead gates operations on
Redis readiness. There is no durable WebSocket delivery guarantee. Reconnect
requires new admission and join; HTTP history is the durable recovery source.
Clients deduplicate by conversation/sequence and use history for gaps/out-of-order
events. No read-receipt, typing or recipient-delivery acceptance is inferred.

## Deliberately blocked requested scope

| Requested work | Current evidence / owner dependency |
| --- | --- |
| Live schedule reads | Member 3 inbound verifier/transport composition and mutable permission source; Members 2/4 registration and joint Auth/Contract tests remain pending |
| Schedule writes and automatic provisioning | Existing isolated SQL/application services remain, but exact action/lifecycle grants and mutation-race coordination are not accepted; Members 2/3 must agree |
| Geo/QR check-in/out | Isolated evidence-reference consumption exists; verified QR issuer, geolocation accuracy/freshness/consent and attendance policy remain unresolved; raw GPS is not accepted as proof |
| Emergency incident/report/replace | No emergency application persistence service exists on this base. Member 3 owns workflow; Members 2/4 own assignment/availability/ML handoff. No dummy accepted incident or automatic replacement is created |
| Post-job Reviews | Separate `services/reviews`, not an Ops table. Reviewed rating bounds, eligible completion, reviewer/reviewee direction, duplicates and moderation/visibility remain open; Members 1/2/3 decisions required |
| Notification HTTP inbox/history | Current Notification inbox is durable internal event acceptance, not a user-readable recipient inbox. Member 3 recipient-resolution/read/disclosure contracts remain required; no fake endpoint or recipient content is exposed |
| Live Chat/notification sockets | Member 3 live admission/current membership/notification-recipient adapters and Members 2/4 service/delegation registration remain required. Origin allowlisting and Redis alone grant nothing |

## Kafka topics and events

**No Kafka topic is newly subscribed or published by this change.** The requested
`contract.activated`, `emergency.triggered` and `review.submitted` are proposed
event names, not existing approved topics/schemas. They cannot be called canonical
live event contracts yet. In particular `CONTRACT_ACCEPTED` is not operational
activation/funding and does not provide authoritative shift intervals.

Before wiring: Member 2 must supply activation semantics, assignment/Contract
binding/revisions and schedule source; Members 3/4 must agree producer identity,
topic ACLs, stable event IDs, partition/aggregate ordering, schema versions,
retention, durable deduplication, retry/poison handling and replay recovery.
Emergency/Review producers also need their domain persistence and authority.
The existing default-denying NotificationInboxProfile is unchanged; broker ACK
does not mean Notification acceptance or recipient delivery. Existing attendance
outbox foundations are not repurposed as these unrelated events.

Payment/OnePay code, routes and funding gates from #305 are untouched. No shared
Gateway routes, credentials, deployment or other member's service is changed.

## Local verification

Tests use only task-owned disposable PostgreSQL/Redis and synthetic accepted
identity in test code. Socket tests cover two real nodes, durable retries,
recipient revocation, origin/handshake denial, principal substitution, server-only
notification invalidation and real Redis-client disconnection. They do not
prove live Auth/Contract registration, actual broker contracts or full Phase 1
acceptance. The executable smoke verifies actual default-denying HTTP/socket
mounts. CI runs these tests with its own PostgreSQL and Redis services.

Actual local results: 346 Operations tests and Maven `verify` passed (12 existing
Flyway migrations); 9 Socket.IO/runtime cases, 1 Chat PostgreSQL integration case
and 1 existing browser-host case passed. Chat typecheck, ESLint, build and dependency
audit passed with zero audit findings. Notification's unchanged implementation
passed 112 unit, 23 HTTP and 38 PostgreSQL persistence tests, its two migrations,
typecheck, ESLint and build. An initial Operations run failed one unchanged
200 ms Auth-client timing fixture; that 53-case suite then passed separately and
all 346 passed in the full rerun. Socket teardown initially exposed unawaited Redis
adapter commands; guarded commands now latch readiness off and handle rejected
promises, with real client-loss and shutdown tests passing. Hosted CI is pending.

## PR #306 principal-binding security correction

Member 4's review of `bf6e4c3` found that a mutable verifier could substitute the
admitted account/service before ChatService captured its own initial principal.
The gateway now gives ChatService a frozen authority wrapper: every verification
checks the underlying current identity against the immutable admission snapshot
and returns that snapshot. Conversation authorization receives only that admitted
identity and rechecks it before/after current resource resolution. No identity or
permission decision is cached as authority. A preflight on each service execution
also rejects substitution before entering the domain method.

Four deterministic regressions switch account or service identity immediately
after the gateway check or at the first domain verification. They assert rejection,
zero domain SQL/transaction calls, zero attempted inserts/updates/deletes and no
message row. All four fail against the reviewed vulnerable gateway and pass with
the fix. The socket/runtime suite now contains 13 passing cases. These are synthetic
authority tests against real PostgreSQL/Redis; live authority remains denied.

Fix verification rerun: 346 Operations tests/build; 13 socket/runtime cases,
1 Chat persistence case and 1 browser-host case; Notification 112 unit, 23 HTTP
and 38 persistence tests all passed. Chat/Notification typecheck, lint and build
passed. Restarted disposable Docker fixtures received new loopback ports; initial
stale-port attempts were corrected before the successful verification runs.
