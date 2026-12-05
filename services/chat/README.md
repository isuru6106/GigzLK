# Chat foundation

Chat uses Node 24, NestJS 11.2.12, TypeScript and PostgreSQL.
The host process listens on loopback port 3012 by default. Set
DATABASE_URL and optionally PORT before starting it.

## Build and verify

Run npm ci and npm run build from services/chat. Apply
migrations/001_chat.sql once to an empty Chat schema before startup.
Run npm start and check GET /health/live and GET /health/ready.
All other HTTP paths return 403.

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
