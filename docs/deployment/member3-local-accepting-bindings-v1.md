# Member 3 local accepting host bindings v1

Review candidate based on main `0bfaa45` (merged #352), extending #349.
This is explicit isolated-local composition, not production or joint live acceptance.
Member 1/2 cookie custody, current Auth session and assignment resolvers are not
available. The Chat factory requires these independent ports and denies without
them. Local grant rows alone cannot supply identity or assignment facts.

## Notification: restricted API and worker

[The #352 role packet](../../infrastructure/postgres/local-e2e-login-roles.sql)
is unchanged. API INSERT explicitly names only its twelve permitted metadata
columns. PostgreSQL supplies protected defaults; encrypted payload insertion is
in the same transaction. All deadline columns are `timestamptz`; inserts bind
absolute instants directly, without timezone-less conversion. Returned expiry uses
epoch milliseconds to avoid raw-adapter timezone decoding ambiguity.
Identical concurrent submissions recover the original
caller/request outcome after bounded serialization/unique-conflict retries.

API cancellation locks the caller's row and updates only `cancellationRequested`
and `updatedAt`. Queued payload is removed, but status remains `QUEUED` or
`RETRY_WAIT` until worker recovery settles it. An active claim stays worker-owned;
`SENDING`/`DELIVERY_UNKNOWN` cancellation is not proof that delivery was prevented.
The API never changes status, claims, attempts or provider outcome. Look up the
same request after uncertainty; never mint a replacement token/delivery identity.

`NotificationInternalModule.register(env, admission)` still supports explicit
host ports. Alternatively, its local binding opens a **separate authorizer**
connection when all of these are configured:

| Setting | Required local value |
| --- | --- |
| `NODE_ENV` | `test` or `development`; actual production process also denied |
| `NOTIFICATION_LOCAL_BINDINGS` | `LOCAL_E2E_V1`; absent/false installs nothing |
| `NOTIFICATION_LOCAL_EPOCH` | operator-provisioned control UUID |
| `NOTIFICATION_ACCEPTING_COMPOSITION` | `true` |
| `NOTIFICATION_INTERNAL_API_ENABLED` | `true` |
| `NOTIFICATION_RUNTIME_PROFILE` | `REVIEWED_NON_PRODUCTION` |
| `NOTIFICATION_AUTHORITY_DATABASE_URL` | private separate-authorizer URL described below |

The authorizer URL permits only localhost/127.0.0.1/private Compose `postgres`,
database `gigzlk_notification_test`, LOGIN `local_e2e_notification_authority`,
schema `mailpit_<32 lowercase hex>`, and matching `options=-c search_path=<schema>`.
Supply credentials privately. `DATABASE_URL` remains the restricted API LOGIN;
the worker independently uses its restricted worker LOGIN. No credentials are
selected from request input. Explicit host admission plus local-binding selection
is rejected as ambiguous.

An independent owner first applies existing Prisma migrations, then
[Notification local registry DDL](../../services/notification/local-e2e/authority.sql)
in that dedicated schema. This DDL creates no accepting rows, roles, keys or grants.
Member 4 must separately provision a non-owner authorizer LOGIN: database CONNECT,
schema USAGE, SELECT on the four local registry tables, INSERT only on
`notification_local_replay`, and no API/payload access. Runtime verifies the exact
LOGIN, denies privileged roles/schema CREATE or grant-table mutation permissions,
and never creates its own grants. #352's API and worker roles gain no registry access.

The owner registers exact issuer, subject, stable caller ID, public SPKI PEM, kid,
positive revision, expiry and individual operation grants. Audience must be
`urn:gigzlk:local:notification`; Auth session-check permission grants no Notification
permission. Operations are `SUBMIT_VERIFICATION`, `SUBMIT_PASSWORD_RESET`,
`READ_NOTIFICATION`, and `CANCEL_NOTIFICATION`. Generic recovery remains scoped
to the registered caller, with missing/foreign results concealed identically.

Admission verifies standard RS256 assertions, RSA >=2048 bits, exact
`gigzlk-service-assertion+jwt`, registered kid/subject/audience, fresh lowercase
32-hex jti and at most 60 seconds lifetime. Five seconds future-issued allowance
does not extend expiry. Duplicate JSON members and malformed encodings deny.
Database epoch milliseconds avoid timezone-dependent timestamp decoding. Durable
`(issuer,jti)` consumption survives adapter recreation; a transaction advisory lock
serializes the replay-capacity reservation. Current checks re-read control,
registration, expiry, revocation and exact operation revision before action and
before disclosure. They never consume the original proof again.

Replay capacity is owner-configured (1..100000), denies when full and has no runtime
delete privilege or automatic expiry/reset. Owner maintenance may remove expired
proofs only under an approved clock/retention procedure. Restore/reprovisioning
must rotate and coordinate the pinned epoch; do not silently restore accepting
registrations or replay state. Admission handles are process-local, bounded and
expire; callers retry/recover with fresh proofs and the original request identity.
These checks define point-in-time admission/disclosure, not cross-database atomic
revocation at mutation commit. Stronger coordination remains a joint policy gate.

Missing or invalid proof is denied; verified missing grants deny. Dependency,
replay-storage, capacity or timeout failures never become successful admission.
Each outbound attempt requires a fresh assertion. Do not log bearer proofs,
recipient/link payload, private keys or database URLs.

The [isolated Mailpit runner](notification-worker-local.md) is unchanged: explicit
worker/delivery flags, pinned Mailpit endpoint, synthetic addresses, dedicated
schema and provisioned encryption/fingerprint key IDs are still required.
API opt-in starts no worker. Normal SMTP TLS/STARTTLS, credentials and exact HTTPS
verification/reset origins remain strict; local authority grants cannot bypass them.

## Chat: independent resolvers plus DB action grants

[Local Chat factory](../../services/chat/src/local-bindings.ts) exports
`createLocalChatSessionPorts` and `createLocalChatGateway`. The host supplies the
existing restricted runtime Pool, HTTP server, Redis readiness callback and
`LocalChatResolvers`:

- `resolveCookie(selector, signal)`: Member 1's server-owned custody plus verified
  Member 2 session result; opaque cookie syntax or decoded claims are insufficient.
- `current(session, signal)`: authoritative current Auth/session validation; the
  account/service/session identity must remain identical to admission.
- `assignment(id, signal)`: authoritative exact assignment ID, worker/publisher,
  assignment revision, distinct acceptedContractRevision and lifecycle. No synthetic fallback exists in runtime.

All local flags are required: `CHAT_LOCAL_BINDINGS=LOCAL_E2E_V1`,
`CHAT_LOCAL_EPOCH=<operator control UUID>`, `CHAT_ACCEPTING_COMPOSITION=true`,
`CHAT_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION`, `NODE_ENV=test|development`,
`PORT=3015`, `CHAT_BROWSER_ORIGIN=https://localhost:18444`,
`CHAT_SOCKET_ORIGINS=https://localhost:18444`,
`CHAT_SESSION_COOKIE_NAME=gigzlk-session`, `CHAT_REDACTION_RELAY_ENABLED=false`.
Production and incomplete opt-ins deny. Ordinary executable defaults stay denied;
the joint host must install this factory with real resolvers before accepting users.

`CHAT_AUTHORITY_DATABASE_URL` is a separate private localhost/Compose connection
to `gigzlk_chat`, LOGIN `local_e2e_chat_authority`, no URL query options; factory
pins public search_path. An independent owner applies
[Chat registry DDL](../../services/chat/local-e2e/authority.sql) after existing
Chat migrations. No accepting rows or grants are seeded. Authorizer gets CONNECT,
schema USAGE and SELECT only on the three local registry tables. No runtime
message access, registry writes, schema CREATE or privileged role flags are allowed.
#352's runtime/relay/moderator grants stay unchanged.

Local control/session grants supplement current independent session facts. Exact
`OPEN`, `HISTORY` and `SEND` grants bind assignment, participant pair and accepted
revision; only current `CONTRACT_ACCEPTED` participants qualify. Identity/session
revision is pinned per admission with a private bounded handle, so a new admission
cannot replace an old one's evidence. Session and assignment facts are rechecked
after asynchronous waits and through the existing post-lock domain checks. The
exact action grant is then read again after the final assignment/session waits;
revocation, expiry, changed bindings or a changed grant revision deny before return.
No Chat ID is inferred from a job ID; ordinary conversation/history contracts apply.

The existing gateway remains WebSocket-only with exact origin/cookie guards,
admission-bound principal checks, independent per-action authorization and Redis
readiness/recovery. Host attaches the existing Redis adapter to `gateway.io` and
must close `gateway`/Redis/`closeAuthority()` on shutdown. Cookie HTTP authority is
GET history recovery only; native/browser mutation delegation remains separately
denied. Notification socket recipient authority is not installed. Redaction relay
stays false and cannot publish without independent publication authority.

## Verification and joint handoff

Both services expose `npm run test:local-bindings` after building. Tests require a
fresh dedicated fixture whose owner applied the unchanged #352 packet plus registry
DDL and separately provisioned authorizer LOGINs. Supply secret URLs privately:

- Notification: `LOCAL_TEST_API_URL`, `LOCAL_TEST_WORKER_URL`,
  `LOCAL_TEST_OWNER_URL`, `LOCAL_TEST_AUTHORITY_URL`, `LOCAL_TEST_EPOCH`.
- Chat: `LOCAL_CHAT_OWNER_URL`, `LOCAL_CHAT_RUNTIME_URL`,
  `LOCAL_CHAT_AUTHORITY_URL`, `LOCAL_TEST_EPOCH`.

Notification checks real signatures, replay/recreation/concurrency, wrong audience/
subject/signature, grant revocation and actual API/worker column restrictions.
Chat checks actual restricted LOGIN persistence, session revisions, party isolation
and SEND revocation with explicitly **synthetic** independent resolvers. These do
not prove real browser custody, Auth/Contract registration or shared Mailpit delivery.
Keep CI with fixture provisioning separate from ordinary unit/build checks.

Member 1/2 must supply and review real custody/session/assignment ports and their
permissions. Member 4 must approve/provision separate registry/authorizer ownership,
epoch/restore and retention procedures, gateway/environment readiness. Shared E2E
and production activation remain unchecked until joint evidence exists.
