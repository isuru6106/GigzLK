# Chat redaction relay readiness — Step 2.3

December 23, 2026. Baseline `77367ce`, after merged #372 (and #365–#371).
Branch `fix/member3-chat-redaction-relay`. This is isolated code readiness,
**not approval to enable `CHAT_REDACTION_RELAY_ENABLED`**. Its configured default
remains `false`; no Compose, production, startup registration or worker timer is
added. Missing or malformed enablement remains denied.

## Custody and bounded failure

[Migration 003](../../services/chat/migrations/003_redaction_handoff.sql) is unchanged:
moderation and reference-only custody commit atomically, with a unique immutable
conversation/sequence pair. Original content stays in its restricted retained
table. No body, token, recipient address or moderation reason enters a handoff.

[The relay](../../services/chat/src/redaction-handoff.ts) retains `FOR UPDATE SKIP
LOCKED`, batches of 1–100 (default 25) and fresh readiness checks after locking,
publication and before commit. Each publication callback now has a five-second
deadline and an `AbortSignal`. Failure, timeout or unavailable settlement rolls
back `published_at`. A late callback cannot settle custody, and the same relay
instance refuses another callback while its timed-out callback is still running.
SQL/provider details are replaced with a fixed internal error and are not logged.

The deadline bounds the publication wait, not database connection acquisition,
every SQL query, or cancellation of arbitrary non-cooperative external code.
Trusted publishers must observe the signal before side effects after waits.
Failed rollback discards the connection. Database recovery never converts an
unconfirmed publication into success.

Concurrent workers may publish different sequences out of order. Partial
publication followed by transaction failure can replay a reference. Publication
attempts may repeat; immutable tombstones and fresh database projections make replay
monotonic. No exactly-once socket delivery or durable Redis broker is claimed.

## Reference-only acknowledged transport

[Gateway](../../services/chat/src/socket-gateway.ts) redactions use a separate
internal `internal:chat:redaction {conversationId,sequence}` event. It is not a
browser command or new HTTP endpoint. Redis receivers reject extra fields and
reply only `{ok:true}` or `{ok:false}`, never raw exceptions or message content.
Missing relay readiness denies both publication and receipt by default.

Each subscribed recipient needs its pinned current identity/session and current
history authorization. Before `chat:message`, canonical validation requires the
exact reference's projection to have `body:null, deleted:true`; an ordinary body,
missing projection, schema failure or authority failure cannot fall back to text.
The recipient is disconnected on failure and the publication remains pending.
Flag/readiness are rechecked after recipient waits and before emission/ack.

The sender awaits positive acknowledgements from the other currently discovered
Redis nodes. A negative/missing acknowledgement or Redis failure preserves pending
custody. Local delivery may already have happened; retry repeats only a tombstone.
Acknowledgement means gateway processing, **not browser/user receipt**, broker
durability or receipt by nodes that were offline/outside discovery. Reconnect
still requires full current authorized history. Ordinary SEND transport and ACK
budgets are unchanged.

[Host composition](../../services/chat/src/phase3-composition.ts) still requires
independent publication authority and explicit reviewed non-production selection.
Its two-second publication-authority check is retained. The relay cancellation
signal and current flag/readiness are checked before gateway side effects after
waits. Existing local bindings/startup deliberately require the relay flag false;
this PR does not relax them or install accepting publication policy.

## Executed isolated verification

- **30 core tests passed**, including real PostgreSQL moderation/custody and
  concurrency/replay/settlement rollback cases.
- **20 Socket.IO/runtime tests passed**, using owned PostgreSQL/Redis and synthetic
  authority: duplicate tombstones, masked reconnect history, foreign/changed
  principals, unredacted-projection denial, remote lookup failure, missing-ack
  timeout and flag revocation during both publication and recipient waits.
- **1 browser-host test** and the two-party rehearsal passed.
- Build, typecheck, lint, JavaScript syntax and whitespace checks passed.
- Chat runtime dependency audit passed with zero vulnerabilities; no dependency
  version or lockfile change was needed.
- [New relay tests](../../services/chat/test/redaction-relay.cjs) exercise default
  OFF/malformed flags before SQL, deterministic timeout/late completion, bounded
  outstanding callback capacity and no raw error logging.
- [Socket regressions](../../services/chat/test/socket.cjs) use real Redis node
  acknowledgements; identity/publication inputs remain synthetic. No live Auth,
  Contract or production publication interoperability is accepted by these tests.

## Required before any enablement

1. Members 2/3/4 approve exact moderation/publication grants, assignment/lifecycle
   disclosure and current/revoked authority semantics, then install the independent
   host ports. Redis presence or a local profile is not permission.
2. Member 4 reviews all-node relay gates, Redis discovery/ACL/isolation, timeout and
   retry scheduling, monitoring, reconnect recovery and outage/restart acceptance.
   A receiver still default-denying prevents positive settlement.
3. Provision/review DB pool and statement/connection bounds for the relay's held
   transaction plus recipient history queries. A shared single-connection pool
   cannot service both concurrently; no runtime pool/default is changed here.
4. Jointly test real session/Contract/publication adapters, cancellation during
   waits, rolling/offline nodes and the live TLS path. Keep P3-CHT-01/02 unchecked
   until their acceptance criteria pass. No flag-opening permission follows from
   this Draft PR or its fixture CI.
