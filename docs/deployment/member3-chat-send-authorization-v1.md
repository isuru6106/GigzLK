# Chat SEND authorization and latency verification

Review candidate from main `13b453b98f79b668ca035a22cbfae9924672dc11`, branch
`perf/member3-chat-send-authorization`. Runtime defaults, relay enablement and
Marketplace job-filter behavior are unchanged. No requests, process operations or
configuration changes target browser port3000 / PID3216.

## Consolidation without a permission cache

The reviewed local adapter implements optional `authorizeAction` ports on
`ChatSessionPorts` and `ChatAuthority`. Each invocation collects fresh current
session, exact assignment/participant binding and action grant evidence. Composition
and gateway pin that provider once and check the immutable admitted identity;
they do not expand a complete check into additional nested session traversals.
Adapters without this full-check contract keep their existing verification path.

`admittedPrincipal` contains only the original account/service identity, never a
mutable permission, session-valid flag, resource decision or positive grant cache.
It identifies the metadata lookup. No authorization decision is carried through
an IO/lock wait, shared between operations or reused for another action/recipient.
The local compound check validates the admitted handle, reads assignment/grants,
rechecks the current BFF session and DB session registration, and finally rereads
the exact action grant after the resolver waits. The fresh session expiry is checked again after final grant IO. Existing grant-revision fencing
and BFF custody-handle pinning remain in force.

The SEND path retains these distinct fresh authorization checkpoints:

| Checkpoint | Wait preceding the fresh check |
| --- | --- |
| Initial SEND | Conversation metadata lookup |
| Locked SEND | Connection acquisition, BEGIN and conversation row-lock wait |
| Before mutation | Idempotency lookup |
| Before COMMIT | INSERT or saved-result handling |
| Before projection read | COMMIT |
| Before domain disclosure | Tombstone/projection read |
| Before sender ACK | Service return and final conversation-binding lookup |

After a successful final check, principal/health/socket-binding checks and the ACK
are synchronous. No additional policy IO is inserted between that final result
and ACK. Locked assignment identity is compared with the original assignment;
the already locked conversation binding is reused rather than acquiring another
runtime connection to reread it. Tests use a one-connection runtime pool.
Transaction failures roll back. Revocation observed before commit prevents a
durable write. Revocation after a previously authorized commit suppresses disclosure
without deleting history or manufacturing a new operation.

Recipient fanout is scheduled after the sender ACK. Only committed references cross
Redis. Every recipient still independently rereads history and current authority
before disclosure; the sender's decision is never used to authorize delivery.
Redis loss fails closed, and the deferred dispatch catches synchronous failures.
The redaction relay is not enabled or changed.

## Measurement scope and results

The supplied baseline reports describe61 BFF current-session traversals,122 custody
transactions, approximately2888 SQL calls,3976 control-file reads and12.3–21.6s SEND.
The named sanitized JSON files were not present in the current temporary locations;
these are **user-reported baseline figures**, not a freshly reproduced live profile.

The isolated test uses actual Node TLS/Socket.IO with certificate and hostname
verification, real PostgreSQL/Redis, restricted LOGINs, and #355's real BFF custody,
cookie confirmation and current-session implementation. Native Auth receivers and
Contract lookup remain explicit fixture providers. It does not exercise or alter
the running browser/BFF process and is not full live-spine acceptance.

| Per SEND through server ACK | Reported baseline | Measured optimized TLS fixture |
| --- | ---: | ---: |
| BFF current traversals |61 |7 |
| Custody transactions |122 |14 |
| SQL calls | approximately2888 |337 |
| Control-file reads |3976 |448 |
| Single sender client ACK |12.3–21.6s |1002ms |

Two concurrent senders measured2038ms and2338ms. An already-revoked SEND denied
in8ms, with0 BFF traversals,0 custody transactions,2 SQL calls,0 control-file reads
and no new message. These are observed local measurements, not deployment SLOs.
The two-recipient post-ACK fanout separately measured12 BFF checks,24 custody
transactions,552 SQL calls and768 control reads. Including that fanout, the
observed local total was19/38/889/1216; it is not hidden or authorized by the ACK.

`test/send-tls.cjs` uses AsyncLocalStorage **only for counters**, not permissions.
It counts actual BFF calls, actual custody transaction calls, pg Client queries and
protected `control.json` reads in each SEND's async context. Capture ends when its
server ACK packet is created; independently reauthorized post-ACK fanout is excluded
from those critical-path counts. Client latency includes actual TLS transport.
Counter method wrappers and prototypes are restored during fixture cleanup.

ACK waits stay at5000ms; successful and concurrent SEND assertions require less
than4000ms. No sleep/fake clock simulates latency, and no service deadline is raised.
The older packaged startup test's15-second wait is reduced to5000ms as well.

## Verification and reproduction

Run ordinary Chat build/typecheck/lint, `npm test`, `npm run test:socket`, and the
existing restricted-role fixture suite. `npm run test:send-tls` additionally needs
Marketplace's pinned dependencies and the dedicated owner-provisioned fixture
described in [local startup](member3-chat-local-startup-v1.md). Supply the same
private fixture URLs/nonce/epoch plus `CHAT_SEND_TLS_KEY` and `CHAT_SEND_TLS_CERT`,
pointing to ephemeral localhost test material outside Git. No shared credentials,
TLS trust store changes or default accepting providers are introduced.

The TLS regression suite asserts real ACK latency/counters, quick revoked denial,
revocation after idempotency-read and INSERT waits, post-lock refresh, pre-ACK
revocation, concurrent serialization and recipient revocation during delivery.
Paired legacy/compound PostgreSQL cases withdraw/expire SEND during withheld
assignment/session resolution and assert zero INSERT attempts. Existing principal
substitution, cross-node recovery/redaction and relay-denial tests remain required.

Full native Auth/Contract/gateway measurements should be repeated with the reviewed
operator module and private grants. Those external activations and production
acceptance remain separate from this optimization.
