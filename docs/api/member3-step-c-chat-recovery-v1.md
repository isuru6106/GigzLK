# Member 3 Step C: filters and durable Chat recovery

18 December 2026. Reviewable implementation, not live integration acceptance.
Baseline `dea9b5b729cd2972f461ffcb99a7dbca0559476a` includes merged #336,
#337, #338, #339 and #340. Branch `feat/marketplace-filters-and-chat-realtime`.
Root main was dirty and preserved; implementation uses a separate worktree.

## Marketplace: existing implementation and exact missing decisions

Marketplace belongs to Member 2. This change does not alter its source, schema,
permissions, or anonymous API. Existing protected filtering retains inclusive
`minPay`/`maxPay` integer LKR minor units (1..2147483647), mapped to native
`minBudgetMinor`/`maxBudgetMinor`, keyword matching and bounded UUID pagination.
Sorts remain `id_asc`, `id_desc`, `pay_asc`, `pay_desc`, `newest`, `oldest`, with
same-direction UUID tie-breaking. Changing selectors/order resets the cursor.

| Selector | Current DTO / cardinality | Authoritative values / matching | Status |
| --- | --- | --- | --- |
| `category` | Optional single string <=120, nonblank, trimmed, no controls; duplicate keys invalid | No category column, canonical taxonomy or population contract | Unsupported; native 503 `JOB_FILTER_NOT_AVAILABLE` before SQL |
| `location` | Same single-string validation | No authoritative place ID, coordinates or geographical matching contract | Unsupported; same explicit failure |
| `shiftType` | Same single-string validation | No accepted shift enum or listing shift field | Unsupported; same explicit failure |

Combined unsupported selectors still fail; none are silently ignored or inferred
from title/description. Frontend protected/discovery parsers reject these before
network. Sample location controls are local mock data, not a domain taxonomy.
No canonical values or multi-select behavior are established by those controls.

**Minimal Member 2 decision/change:** supply the canonical source and exact value
type for each field, write/population authority, existing-job backfill/unknown
representation, exact equality versus hierarchy/radius matching, AND/OR behavior
across fields, single versus multiple values, and unknown-value error semantics.
Then add agreed fields through a new additive migration and publish/update/draft
DTOs, bounded validation and public/private projections as explicitly agreed.
Add parameterized predicates/indexes after those semantics are reviewed. No UUID,
enum vocabulary, null meaning, or backfill value is invented in this change.

**Current composition (merged #342):** GET `/api/v1/jobs` with an explicit `sort`
selects the authenticated BFF path; protected selectors without `sort` deny400.
Anonymous reads accept only `q`, `after`, `limit`. Protected denial/unavailability
never retries anonymously. This selector dispatch is implemented, but accepting
session/CSRF/payload/custody and disclosure composition remains blocked. Native
unsupported metadata filters still deny; query selection is not authority.

## Durable moderation-to-socket handoff

Apply Chat migration `003_redaction_handoff.sql` after 001 and 002. It creates a
reference-only queue with a foreign key to retained moderation evidence. An
AFTER INSERT trigger enqueues `{conversationId,sequence}` in the *same transaction*
as the tombstone; rollback publishes nothing. Upgrade backfills existing retained
tombstones. Queue references cannot be rebound/deleted and completed custody
cannot be reopened. Original message text and actor/reason evidence remain in
their existing access-controlled append-only tables, never in socket references.

`ChatRedactionHandoff.runOnce(limit=25)` is an internal composition port, not an
HTTP endpoint or browser/socket command. Its default publisher denies before SQL.
An independently reviewed host must provide current publication readiness and
invoke it; no timer, automatic registration or production activation is installed.
Bounded batches use `FOR UPDATE SKIP LOCKED`; concurrent workers do not publish
the same pending row concurrently. Publisher failure or readiness loss rolls
back acknowledgement and preserves the original reference for retry. Partial
publication followed by rollback can replay earlier references: tombstones are
idempotent. Publication now has a five-second wait bound and a cancellation signal;
timeouts roll back custody and late completion cannot settle it. Non-cooperative
callbacks remain counted as outstanding until they settle. Database waits require
their separately reviewed host bounds.

The existing gateway's trusted `invalidateConversation` method emits only
`internal:chat:redaction {conversationId,sequence}` through the existing Redis
adapter, requires positive node acknowledgements and refetches locally. Unlike
ordinary SEND invalidation, this path requires canonical tombstones and independent
relay readiness on receivers. Each receiving node uses each recipient's pinned
authority and authoritative history before `chat:message`; stale room membership
is never disclosure authority. Redis must be healthy before/after publication.
No new external event or client-supplied moderation action exists.

Queue `published_at` means the configured publication callback completed; the
gateway callback now awaits currently discovered node processing acknowledgements.
It does **not** mean broker durability, offline-node receipt, client receipt or
user delivery. Redis
pub/sub and Socket.IO remain non-durable. Missed references recover from history.
Accepted callback implementations and runtime scheduling remain integration gates.
See [Step 2.3 readiness, exact fixture evidence and enablement prerequisites](../deployment/member3-chat-redaction-relay-readiness-v1.md).
`CHAT_REDACTION_RELAY_ENABLED=false` remains the default; readiness is not rollout
approval.

## Wire and browser recovery

Native messages keep `{sequence,sender_id,body:string|null,created_at,deleted?:true}`.
BFF maps `body:null` to `text:null,deleted:true`; identity/time remain stable and
reason/actor/original body are never projected. This change adds no message revision
or unredact operation: null is monotonic for a known conversation/sequence.

The existing controller retains tombstones across explicit rejoin, scoped by
conversation and sequence; delayed original ACKs cannot restore them. Successful
joins, sequence gaps and unexpected disconnects request a full authorized refresh.
The existing React hook uses the BFF browser client, starts at `after=0`, and
continues 50-row pages to the end, bounded to 1000 messages/21 requests. It merges
only a complete snapshot through Member 1's shared monotonic cache. Current-scope
checks reject abandoned/revoked contexts and failed/over-capacity reads leave
recovery required; no partial snapshot, new send identity, auto-resend or credential
reset is inferred. A fresh reload reconstructs state from authoritative HTTP,
not persistent plaintext or a local deletion flag. Very large histories remain
unavailable until bounded-window/version semantics are agreed.

Socket fanout still sends a tombstone through `chat:message`, with no new public
invalidation event. Concurrent stale HTTP/socket/ACK results cannot overwrite an
observed tombstone in the retained client scope. There is no cross-service atomic
revocation/disclosure guarantee: a response already authorized/in flight can precede
the moderation commit. Redis loss or missed events require full refresh; this is
not a guarantee of immediate erasure in every open tab while disconnected.

## Admission and remaining owners

- Member 3: `UnavailableChatAuthority`/`DeniedSocketAuthority` remain installed in
  normal startup. `CHAT_RUNTIME_PROFILE` defaults `DISABLED`; reviewed non-production
  profile selection does not install credentials or action grants. Runtime readiness
  checks the added handoff table. No moderation HTTP transport is mounted.
- Member 2: exact verified session/service proof, current resource/lifecycle and
  moderation policy, registration, metadata sources and protected/public routing
  agreement remain required. Candidate membership facts do not grant Chat actions.
- Member 1: consume nullable messages/shared cache and bounded recovery; no UI
  styling is changed. Socket readiness flags remain false. No job ID is treated
  as a conversation ID; use the authorized assignment/open-conversation result.
- Member 4: reviewed Socket.IO gateway Upgrade/Origin/session custody, private
  Redis ACLs/isolation and deployment. A Redis URL grants no conversation access.

The current handshake still admits once, pins account/service identity and
revalidates before every service execution and recipient disclosure. Reconnect
is a new admission; arbitrary account IDs/room names are not proof. The browser
uses the existing same-origin credentials path without tokens in URLs or logs.
There is no accepted browser cookie/proxy admission adapter to activate. Synthetic
test proof is confined to tests. Default and production denial remain unchanged.

## Verification

Executed results: 205 BFF/client, 13 UI-contract, 29 admission UI, 72 Marketplace
PostgreSQL/HTTP plus 9 runtime, 10 Chat domain/persistence plus 14 Socket.IO/runtime
tests passed; 12 desktop/mobile Step C Chromium executions passed. Frontend
typecheck/lint/build, Chat build/typecheck/lint and Marketplace build passed.
[Detailed verification and initial corrected failures](../project-management/member3-progress.md).
Tests use new task-owned loopback PostgreSQL/Redis instances and synthetic authority;
they do not establish live session, policy, gateway or provider acceptance. Review,
hosted CI and PR delivery have not occurred for this worktree.
