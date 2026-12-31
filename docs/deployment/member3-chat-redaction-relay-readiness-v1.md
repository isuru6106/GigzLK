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
LOCKED`, batches of 1-100 (default 25) and fresh readiness checks after locking,
publication and before commit. Each entire run has one five-second deadline,
including pool acquisition, SQL, publication, settlement and rollback. Work cannot
reset that budget. Publication receives an `AbortSignal`; trusted publishers must
observe it before side effects after waits. Arbitrary non-cooperative external
work cannot be forcibly cancelled, and the same relay instance refuses another
callback while a previous timed-out callback remains outstanding.

When the deadline expires, the relay aborts publication and discards the held
connection instead of returning an unknown transaction to the pool. A queued
acquisition that completes late also discards its connection. Late SQL resolution
or rejection cannot resume publication, settlement or cleanup. Before the deadline,
ordinary failures attempt rollback within the remaining budget; failed or timed-out
rollback discards the connection. SQL/provider details remain a fixed internal
error and are never logged.

**A timed-out COMMIT is an uncertain outcome, not proof of rollback.** The server
may have committed before its response was lost. Recovery uses only the original
immutable `{conversationId,sequence}` handoff: a subsequent invocation reads durable
custody on a fresh connection. An already published row is not re-published; an
unpublished row may replay the same tombstone reference. No replacement handoff,
new identity, manual reopening, or success inferred from timeout is allowed. If
state is unavailable or still locked, leave recovery unresolved. Disconnecting
is containment, not a claim that the server transaction rolled back.

The deadline bounds relay caller waits; it is not a server-side statement timeout
or a distributed rollback guarantee. Pool sizing, server statement/lock limits,
resource monitoring and stuck acquisition scheduling still require deployment
review. No runtime pool configuration or accepting authority is installed here.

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

## Historical Step 2.3 isolated verification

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

## Bounded DB deadline regression verification

The follow-up on baseline `50adab7` exercises blocked connection acquisition,
BEGIN, selection, settlement UPDATE, COMMIT and rollback. Deterministic fixture
clocks cover late resolution/rejection, discard instead of reuse, no continuation
SQL/publication and a shared SQL/publication budget. All accepting publishers in
these tests are explicitly fixtures, not registered production authority.

Real PostgreSQL tests deliberately withhold the COMMIT response after both known
server outcomes (commit and abort). The caller reports unavailable in both cases;
a later run reconciles durable custody via the same original references, skipping
committed receipts and replaying only still-pending tombstones. These are response-
loss fixtures, not live network fault or provider interoperability acceptance.
Executed on disposable PostgreSQL/Redis: **46 core tests** (including **21 relay
tests**) and **20 Socket.IO/runtime tests** passed. Build, typecheck, lint,
JavaScript syntax and whitespace checks passed. No live authority or relay flag
activation was exercised.

## Isolated node-recovery and pool-capacity drills

Local candidate branch `test/member3-chat-relay-node-recovery`, baseline
`4bb8a57`. Run `npm run test:relay-recovery` in `services/chat` with
explicit disposable loopback `CHAT_TEST_DATABASE_URL` (database `gigzlk_chat`)
and `CHAT_TEST_REDIS_URL`. No dotenv file is loaded. The existing
`test:socket` script also runs these drills after its original transport tests;
no existing test timeout is increased.

[The fixture suite](../../services/chat/test/relay-node-recovery.cjs) uses actual
ChatService, HTTP history, Socket.IO Redis adapters and durable relay code.
Every account/session/action/moderation/publication assertion is synthetic.
It does not install runtime authority, run polling or change the relay flag.
Existing handoff/deadline/gateway implementation and migrations are untouched.

Coverage:

- Offline and rolling gateway replacement uses new adapter identity and fresh
  admission. A settled discovered-node ACK does not mean the offline host or
  browser received anything; returning hosts fetch current authorized tombstones
  through the real HTTP history controller. Revoked fixture participants are denied.
- A loopback TCP fault proxy breaks only this test's Redis connections. Existing
  Redis composition latches denial and disables automatic reconnect; restoration
  requires fresh connection/gateway composition and new admission. This is not
  an actual Redis daemon crash, persistent Redis restore or deployment restart.
- Missing/negative discovered-node ACKs retain pending custody; recovery settles
  only the same immutable reference. Competing relay workers and commit-response
  loss (both real commit and abort outcomes) are exercised across replacement.
- Fixture pools compare one shared connection (bounded history starvation, pending
  custody) with three (successful recipient projection) and independent recovery
  capacity. Those values are test cases, **not production sizing recommendations**.
- Fixture PostgreSQL `lock_timeout=150ms` and `statement_timeout=350ms`
  bound a blocked handoff selection and an injected slow recipient-history query.
  Failure emits no retained text, preserves pending custody, and recovers using
  the original reference after the fault clears. No runtime DB limits are changed.

Executed local verification: **46 core tests**, **20 existing Socket.IO/runtime
tests**, and **10 new recovery drills** passed with zero failures/skips. Build,
typecheck, configured source lint, new CJS syntax and whitespace checks passed.
The new suite was first run independently and then through the updated
`test:socket` script. PostgreSQL reported actual `55P03` lock-timeout and
`57014` statement-timeout denials. Redis outage denied a socket SEND without
another message row. These are fixture observations, not deployment approval.

Every test owns its schema, gateways, browser fixtures and fault connections;
cleanup must not stop the Redis/PostgreSQL supplied by someone else's environment.
These drills do not establish browser comprehension, offline delivery, actual
process/container rolling orchestration, broker failover, live Auth/Contract/
publication authority, Redis ACL acceptance or permission to enable any flag.
`CHAT_REDACTION_RELAY_ENABLED=false` remains the configured default and required
by existing local accepting host bindings. Joint acceptance below stays open.

## Required before any enablement

1. Members 2/3/4 approve exact moderation/publication grants, assignment/lifecycle
   disclosure and current/revoked authority semantics, then install the independent
   host ports. Redis presence or a local profile is not permission.
2. Member 4 reviews all-node relay gates, Redis discovery/ACL/isolation, timeout and
   retry scheduling, monitoring, reconnect recovery and outage/restart acceptance.
   A receiver still default-denying prevents positive settlement.
3. Provision/review DB pool capacity and server statement/connection bounds for the relay's held
   transaction plus recipient history queries. A shared single-connection pool
   cannot service both concurrently; no runtime pool/default is changed here.
4. Jointly test real session/Contract/publication adapters, cancellation during
   waits, rolling/offline nodes and the live TLS path. Keep P3-CHT-01/02 unchecked
   until their acceptance criteria pass. No flag-opening permission follows from
   this Draft PR or its fixture CI.
