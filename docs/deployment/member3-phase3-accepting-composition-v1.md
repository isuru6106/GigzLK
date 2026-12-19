# Member 3 Phase 3 host composition

19 December 2026. Baseline main `0b4f8a2` (including #344–#347).
Branch `feat/member3-phase3-accepting`; no production activation.

## What is accepting, and what is still blocked

This implements accepting **host composition ports** and exercises them against
real HTTP/PostgreSQL/Redis with explicitly synthetic identity adapters in tests.
The user confirmed no additional cookie-custody/Chat registration contracts exist:
missing authority must remain denied. There is no new fake signer, bearer secret,
account-selected room permission, private credential database or accepting default.
An environment flag cannot materialize an adapter or establish policy approval.

Normal Notification and Chat executables retain denial. Explicit opt-in without
installed independent ports fails startup rather than quietly exposing business
routes. Actual Auth/browser attachment, grants/rotation/restore custody and local
environment acceptance remain pending Members 1/2/4. This is not a complete live
browser login/reset/Chat deployment or a claim that local Mailpit received email.

## Notification host

`NotificationInternalModule.register(env, admissionPorts)` now accepts separately
provided `NotificationAdmissionPorts`, backed by a deployment-owned service
assertion verifier/registry and durable replay consumption. No ports are installed
by `AppModule`, which continues to use the denying registration.

| Configuration | Requirement |
| --- | --- |
| `NOTIFICATION_ACCEPTING_COMPOSITION` | exactly `true` to request acceptance; absent/`false` denies |
| `NOTIFICATION_INTERNAL_API_ENABLED` | exactly `true`; internal routes otherwise unmounted |
| `NOTIFICATION_RUNTIME_PROFILE` | `REVIEWED_NON_PRODUCTION` |
| `NODE_ENV` | `test` or `development`; actual production process also rejects |

The existing HTTPS verification/reset URL policies, independent encryption and
fingerprint key settings and service-owned PostgreSQL schema remain required.
No credentials are generated or source controlled.

Required independently implemented ports:

- `admit(proof, operation, signal)`: validate the exact registered service
  signature/issuer/subject/audience/time and permission, consume durable replay
  exactly once, then return only `{callerId,registrationRevision,expiresAt}` (UTC epoch milliseconds).
- `current(admission, operation, signal)`: recheck current registration/revocation
  and exact operation grant against the immutable admission snapshot. Do not
  consume the same service assertion a second time.

`SUBMIT_VERIFICATION`, `SUBMIT_PASSWORD_RESET`, `READ_NOTIFICATION` and
`CANCEL_NOTIFICATION` are separate grants. Verification or Auth session-check
permission never implies reset/read/cancel permission. Caller scope comes only
from verified admission. Current checks occur before repository work and before
result disclosure; no cross-request authorization cache is introduced.

Authority/action work has a two-second bound and at most16 outstanding operations.
A timed-out callback that ignores cancellation retains its capacity slot until
it actually settles. Failure cannot cause unbounded replacement work or an
unhandled rejection. Native domain errors keep the existing safe filter mappings;
provider diagnostics are not rendered into HTTP responses.

If a mutation commits before timeout/revocation at final disclosure, recover by
the **original** caller/request identity. No response denial proves rollback.
This does not claim cross-service atomic revocation at database commit. Stronger
transaction-coordinated policy remains a separate gate.

Internal endpoint DTOs/statuses are unchanged:
[verification](../api/notification-email-verification-v1.md),
[password reset](../api/notification-password-reset-v1.md).
Existing Auth `ResetNotificationClient` supplies the matching reset/submission/
lookup/cancel wire, but its signer/current-authority ports are still independently
owned by Member 2. No Auth service code or browser handler is changed here.

## Isolated Mailpit worker

The existing [Mailpit runner](notification-worker-local.md) remains the explicit
local delivery composition: `start:notification:mailpit`, synthetic recipients,
private `mailpit:1025` or loopback `127.0.0.1:11025`, dedicated
`gigzlk_notification_test` / `mailpit_<32hex>` schema and matching PostgreSQL
search_path. Supply both delivery flags and `MAILPIT_LOCAL` adapter selections,
development profile, `LOCAL_PLAINTEXT`, private encryption key and approved HTTPS
email-link policies as documented there. Do not point it at application/public
schemas or run it alongside tests against the same schema.

The host can mount the authorized module against the same dedicated schema/key,
then run that worker separately. Do not share migration-owner credentials. No
worker starts from the API module or from the accepting flag. Normal SMTP still
requires credentials and TLS/STARTTLS; production plaintext/fallback remains denied.
No shared Mailpit container, queue, key or role was touched by this PR.

## Chat host and cookie/session ports

`phase3ChatComposition(env, ports)` and `createPhase3ChatGateway(server,pool,env,
redisReady,ports)` reuse the existing Socket.IO stack and Redis adapter. The host
must attach the existing adapter to the returned gateway. Missing Redis readiness
continues to reject admission/actions; reconnect is a new admission, not recovery
of an old authenticated room.

| Configuration | Requirement |
| --- | --- |
| `CHAT_ACCEPTING_COMPOSITION` | exactly `true`; absent/`false` retains denying authority |
| `CHAT_RUNTIME_PROFILE` | `REVIEWED_NON_PRODUCTION` |
| `NODE_ENV` | `test`/`development`; actual production also rejects |
| `PORT` | exactly `3015`, separate from Marketplace3012 |
| `CHAT_SESSION_COOKIE_NAME` | separately approved host-only opaque **session** selector name; no preauth/recovery cookie |
| `CHAT_BROWSER_ORIGIN` | exact approved browser origin, HTTPS or explicit loopback HTTP |
| `CHAT_SOCKET_ORIGINS` | existing exact allowlist must contain that same origin |
| `CHAT_REDIS_URL` / `DATABASE_URL` | private environment infrastructure, restricted runtime role |

Required ports are captured/bound when composed:

- `admitCookie(selector, signal)`: resolve encrypted/server-owned cookie custody,
  verify current Auth session through a registered backend identity; return
  `{accountId,serviceId,sessionId,expiresAt}` (expiry in UTC epoch milliseconds). No cookie bytes or client account ID
  are authentication evidence without that independent check.
- `current(session, signal)`: revalidate session/revocation, with unchanged account,
  service and session IDs and no expiry extension beyond admission. No reconsumption
  of the initial proof. Session replacement requires new admission.
- `conversation(session, assignmentId, action, signal)`: independently authorize
  `OPEN`, `HISTORY` or `SEND` and return the exact current bound worker/publisher.
  Candidate membership facts alone do not grant these actions.

Cookie syntax is bounded4096 bytes, exactly one header and one configured selector,
32..256 base64url characters; duplicate/malformed cookies deny. Browser socket
auth payloads and token/account query fields deny. Origin must match exactly.
No new token transport, browser credential storage or query/log disclosure exists.
Ports have two-second deadlines and at most32 outstanding callbacks; uncooperative
callbacks keep capacity occupied until settlement.

The existing gateway still pins the admitted account/service. A new optional
`requireAction` authority hook is preserved through both pinned socket and HTTP
wrappers and enforced in Chat's domain authorization, including checks after
conversation-row lock waits and before disclosure. Read/membership alone cannot
authorize send. Moderation, read-receipt and Notification push grants are not
added by cookie/session admission.

The returned cookie HTTP authority supports **same-Origin history GET recovery
only**. It denies HTTP mutation routes; browser/native POST authorization still
needs the independently reviewed CSRF/delegation contracts. The normal executable
does not auto-load ports; opt-in without them fails startup. `main.ts` never
replaces its default denying adapters using environment data alone.

## Redaction and recovery

Chat migrations001–003, monotonic tombstones, full bounded history reconnect
recovery and reference-only Redis fanout remain as described in the
[Step C contract](../api/member3-step-c-chat-recovery-v1.md).
The host factory returns a `ChatRedactionHandoff` using that same gateway. Running
it additionally requires `CHAT_REDACTION_RELAY_ENABLED=true` and a separate
`requireRedactionPublication(signal)` port. A session/room grant never supplies
publication authority. Missing port, disabled flag, failed publication authority,
Redis loss or profile change rolls back custody; no timer/worker is auto-enabled.
The reviewed host owns scheduling and retries. Publication is not recipient
delivery, and unknown results retain the original reference.

## Remaining owners and acceptance

- Member 2: accepting encrypted cookie custody/current-session implementation,
  Chat session-check service registration, exact lifecycle/action decisions,
  Notification assertion/signing/replay and current grant adapters. No private
  keys are requested in group messages or committed files.
- Member 1: approved session-cookie issuance/attributes, BFF delegation/current
  authority and recovery-history attachment. No new browser form or styling.
- Member 4: existing #344 exact gateway Upgrade route, Origin/private network,
  Redis ACLs, separate restricted migration/runtime roles and relay worker custody.
- Joint tests must exercise actual registered identities and real custody. Current
  integration tests use labelled synthetic authority ports with real PostgreSQL,
  HTTP, Socket.IO and Redis; they are not signature/replay-store deployment acceptance.

Actual local verification is recorded in Member 3 progress. Production and missing
authority remain disabled; no shared infrastructure or live user/provider traffic.

Local results: Notification136 unit/27 HTTP/32 PostgreSQL plus process smoke;
Chat17 core/domain/composition and15 Socket.IO/runtime passed. Both services
build/typecheck/lint passed. See progress for corrected initial regressions and
synthetic authority limitations. Hosted CI and actual Auth/Mailpit/gateway
environment acceptance remain separate.
