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