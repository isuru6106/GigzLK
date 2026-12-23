# Chat foundation

Chat uses Node 24, NestJS 11.2.12, TypeScript and PostgreSQL.
The host process listens on loopback port 3012 by default. Set
DATABASE_URL and optionally PORT before starting it.

## Build and verify

Run npm ci and npm run build from services/chat. Apply
migrations/001_chat.sql, migrations/002_read_and_moderation.sql and migrations/003_redaction_handoff.sql to an empty Chat schema before startup.
Run npm start and check GET /health/live and GET /health/ready.
Internal HTTP transports and Socket.IO are mounted with default-denying
authority. See [exact routes/events and live gates](../../docs/api/member3-ops-socket-transports-v1.md).
Other HTTP paths return 403. Readiness returns 503 when the database
or required schema is unavailable; liveness remains available during a
database outage and readiness recovers when PostgreSQL returns.

For PostgreSQL tests set CHAT_TEST_DATABASE_URL to the local gigzlk_chat
database and run npm test. Tests create and remove only a random schema.
Keep credentials outside tracked files.

## Internal behavior

ChatService accepts a pg Pool and a ChatAuthority implementation.
The authority independently verifies the calling service and account,
then resolves explicit conversation access and assignment participants.
Constructed principal objects carry no authentication proof.
UnavailableChatAuthority denies access by default.

One conversation belongs to an assignment and its worker and publisher.
Participant changes deny access until a reviewed rebinding policy exists.
Messages are limited to 4000 Unicode code points. Retries use a sender
and request UUID within a conversation. Changed text under the same
request key conflicts. Conversation row locks serialize message inserts
so sequence cursors follow commit order within the conversation.
History returns up to 50 messages after a numeric cursor. Repeat with
the last returned sequence to read the next page.
Post-commit disclosure denial preserves the sent message for recovery
with the original request key.

The PostgreSQL test verifies two-party messaging, outsider denial,
permission revocation, concurrent retries, conflicts and pagination.
Live authorized HTTP polling, live Auth and
assignment adapters, frontend integration, WebSocket delivery, attachments,
moderation and message retention remain pending.
## Internal HTTP adapter

A trusted Nest host can import ChatHttpModule.withOptions(pool, authority).
The authority factory receives each HTTP request and must return a
request-local ChatAuthority that independently verifies its credentials
and resolves current participant access on every check.

- POST /internal/v1/chat/conversations accepts only assignmentId.
- POST /internal/v1/chat/conversations/:id/messages accepts only requestId
  and text. The verified account supplies the sender identity.
- GET /internal/v1/chat/conversations/:id/messages accepts an optional
  after sequence cursor. Responses contain at most 50 messages.
  Poll again using the last returned sequence.

Responses carry Cache-Control: no-store. Invalid bodies and cursors return
400, denied access returns 403, conflicting request reuse returns 409,
and unexpected operation failures return a safe 503.
The default executable now mounts this module with a request-local default-denying guard. Live credential
verification, assignment authority and frontend wiring are still pending.
The PostgreSQL test mounts a real Nest HTTP server with synthetic request
credentials to verify sends, polling, retries and denial.

## Two-participant rehearsal

With dependencies installed, set CHAT_TEST_DATABASE_URL to the local
gigzlk_chat database, then run from services/chat:

```powershell
npm.cmd run demo:chat
```

The runner builds Chat, applies the migration to a random temporary
schema, and mounts the HTTP adapter on an ephemeral loopback port.
It prints the worker send, publisher reply, cursor polling, duplicate
retry and outsider denial steps. Finally it stops the host and removes
only the generated schema. Verified December 5, 2026.

This is an automated backend demonstration with synthetic request
credentials and assignment context. The product browser interface and live
identity and participant adapters remain pending.

## Container startup

Build from the repository root:

```powershell
docker build -t gigzlk-chat:member3-check services/chat
./services/chat/test/container-smoke.ps1
```

The smoke test requires Docker and PowerShell. It creates a uniquely named
network and PostgreSQL container with its own temporary volume, applies the migration,
and checks HTTP health, business-route denial, non-root execution,
database outage/recovery and the Docker healthcheck. It cleans up only
its generated containers, anonymous database volume and network. Chat CI runs this check too.

For a persistent local instance, provision a separate Chat database and
apply migrations/001_chat.sql, migrations/002_read_and_moderation.sql and migrations/003_redaction_handoff.sql to an empty schema before starting Chat.
The image includes the SQL but does not run migrations automatically.
Create an untracked environment file using .env.example as a guide. Supply
DATABASE_URL with a database hostname reachable from the container (not
the container's own localhost). Set HOST=0.0.0.0 in that file for Docker.

```powershell
docker run --rm --name gigzlk-chat --env-file services/chat/.env.docker -p 127.0.0.1:3012:3012 gigzlk-chat:member3-check
```

The image uses production dependencies and a non-root user. It defaults
to HOST=0.0.0.0 so port mapping works; standalone Node keeps its loopback
default. HOST accepts only 127.0.0.1 or 0.0.0.0. Publish ports on loopback
for local use. Environment files and local build output are excluded
from the Docker build context.

This packages the health-only executable. It does not enable live Chat
business routes or establish reviewed authentication/assignment policy.
Shared Compose integration, deployment and live browser messaging remain pending.

## Isolated browser demonstration

Set CHAT_TEST_DATABASE_URL to the local gigzlk_chat database, then run
from services/chat with dependencies installed:

```powershell
npm.cmd run demo:browser
```

Open the printed URL (default http://127.0.0.1:3013). The worker and
publisher panels share a synthetic assignment. Send in either panel;
the other receives replies through two-second polling. History drains
50-message pages and reconnects automatically after temporary failures.
Messages render as plain text and allow at most 4000 Unicode code points.
An unconfirmed send retains its original request ID and text: use Retry
original send to avoid duplicates. It survives page reload in the same
tab using session storage. Use demonstration text only; both synthetic
identities are available to anyone who can access this local page.

The separate host binds only to 127.0.0.1, checks Host and Origin, uses
fresh random demo credentials each run and serves only bundled assets.
It creates a random schema and removes that schema on normal shutdown
with Ctrl+C. A process crash can leave its generated schema behind.
No shared tables are migrated or removed. Restarting starts a new demo.
CHAT_DEMO_PORT can choose another port. The runner is excluded from the
runtime image and is not started by npm start. Normal business routes
remain denied. This is separate from Member 1's product frontend and
establishes no live authentication or assignment policy.

After building, verify the demo host with node --test test/browser-demo.cjs.
The optional real-browser test uses an existing Chrome/Edge executable:

```powershell
$env:CHAT_DEMO_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node --test test/browser-ui.cjs
```

It verifies sends, polling, safe text rendering and recovery of a lost
send response after reload. It creates and removes its own browser
profile. Without CHAT_DEMO_BROWSER this optional test skips. The demo-host
HTTP test runs in CI. No additional npm dependency is required.

The essential isolated text-chat demo is implemented. Live Auth and
assignment adapters, frontend/BFF integration, deployment, attachments,
WebSockets, read receipts, moderation and notifications remain pending.
This milestone does not mark the full Chat/files scope done.

## Phase 2 reviewed non-production runtime boundary

See [the partial Member 3 composition and contract matrix](../../docs/deployment/member3-phase2-runtime-wiring-v1.md).
The default profile is disabled. Selecting a reviewed non-production profile
does not install missing action/resource authority or start a consumer/worker.
Production and unreviewed integration paths remain denied.

## Slice 4 consumer compatibility (partial, not activated)

See [candidate wire clients, exact model gaps and remaining grants](../../docs/deployment/member3-slice4-consumer-wiring-v1.md).
Merged #323 is a candidate transport, not cross-member ratification. Existing
runtime authority, dispatch and production gates remain denying. No replacement
handoff permission, financial authority or private Review disclosure is inferred.

## Remaining backend foundations (isolated)

Apply migrations 001 then 002. Per-participant read watermarks require a separate policy. Service-only moderation retains original content and redacts subsequent history/send retries/socket re-fetches. Live moderation and client/cache invalidation remain unapproved; production/default authority stays denying.

See [scope, proposed transports, policy gaps and evidence](../../docs/api/member3-remaining-backend-foundations-v1.md).

## Step C redaction custody

Migration003 atomically queues reference-only invalidation for retained tombstones,
including an upgrade backfill. The default-denying ChatRedactionHandoff port can
retry through the existing gateway/Redis recipient-authorized message path. No
worker timer or accepting moderation/handshake policy is installed. Publication
is not delivery; reconnect/missed-event recovery requires full authorized history.
See [contract, bounds and open dependencies](../../docs/api/member3-step-c-chat-recovery-v1.md).

[Step 2.3 relay readiness](../../docs/deployment/member3-chat-redaction-relay-readiness-v1.md)
adds bounded publication, acknowledged reference-only Redis invalidation and
tombstone-only recipient projection. Failure preserves pending custody; replay
cannot restore text. `CHAT_REDACTION_RELAY_ENABLED=false` remains unchanged and
the readiness tests do not approve enabling it.

When running beside Marketplace on3012, explicitly set Chat PORT=3015 (the
example uses3015). The executable default remains3012 for compatibility. This
port selection neither installs socket admission nor enables the redaction relay.

## Explicit local host binding

See [local accepting bindings](../../docs/deployment/member3-local-accepting-bindings-v1.md).
The exported factory requires real independently installed cookie/Auth/Contract
resolvers plus separate read-only local authorization grants. Missing resolvers
remain denied. Default flags and the redaction relay remain false.

## Local executable startup

[Startup binding contract](../../docs/deployment/member3-chat-local-startup-v1.md)
connects an explicit operator module to #355 BFF session ports and a current
assignment reader. Missing/invalid bindings keep denied authority. Defaults and
redaction relay remain disabled; no private configuration is loaded automatically.

## SEND authorization and performance

[Fresh checkpoints and TLS measurements](../../docs/deployment/member3-chat-send-authorization-v1.md)
describe the opt-in compound adapter, preserved lock/commit/disclosure checks,
independent post-ACK recipient authorization and unchanged5000ms browser budget.
Run `npm run test:send-tls` only with the separately owned restricted-role/TLS fixture.
