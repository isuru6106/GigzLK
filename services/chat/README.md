# Chat foundation

Chat uses Node 24, NestJS 11.2.12, TypeScript and PostgreSQL.
The host process listens on loopback port 3012 by default. Set
DATABASE_URL and optionally PORT before starting it.

## Build and verify

Run npm ci and npm run build from services/chat. Apply
migrations/001_chat.sql once to an empty Chat schema before startup.
Run npm start and check GET /health/live and GET /health/ready.
All other HTTP paths return 403. Readiness returns 503 when the database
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
The runtime exposes health only. Authorized HTTP polling, live Auth and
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
The default executable continues to expose health only. Live credential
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
credentials and assignment context. A browser interface and live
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
apply migrations/001_chat.sql once to an empty schema before starting Chat.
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
Shared Compose integration, deployment and browser messaging remain pending.
