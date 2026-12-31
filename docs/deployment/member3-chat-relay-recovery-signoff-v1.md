# Chat redaction relay policy and all-node recovery sign-off pack

December 31, 2026. Reviewed repository baseline: `874c08f`.
Status: **DRAFT FOR JOINT REVIEW — all co-signs pending; activation prohibited**.
This consolidates [implementation and fixture evidence](member3-chat-redaction-relay-readiness-v1.md),
not a second implementation specification. `CHAT_REDACTION_RELAY_ENABLED=false`
remains unchanged. Documentation approval alone cannot enable a runtime gate.

## Verified evidence and its limits

| Evidence | Repository anchor | What it establishes |
| --- | --- | --- |
| Merged [#414](https://github.com/isuru6106/GigzLK/pull/414), merge `f559d6a` | [Ten recovery drills](../../services/chat/test/relay-node-recovery.cjs) | Synthetic authority with real disposable PostgreSQL/Redis, gateway replacement, connection faults, missing/negative ACKs, concurrent workers, uncertain commits and pool/server bounds |
| Durable custody/deadline implementation | [ChatRedactionHandoff.runOnce](../../services/chat/src/redaction-handoff.ts) | Original immutable reference, transactional settlement, five-second total caller deadline and connection discard on uncertainty |
| Reference-only node transport | [ChatSocketGateway.invalidateConversation](../../services/chat/src/socket-gateway.ts) | Exact internal reference, fresh recipient history, tombstone-only projection and discovered-node ACK validation |
| Independent publication boundary | [createPhase3ChatGateway](../../services/chat/src/phase3-composition.ts) | Missing publication authority denies; current readiness/cancellation checks after waits |
| Current startup restriction | [local startup](../../services/chat/src/local-startup.ts), [local bindings](../../services/chat/src/local-bindings.ts) | Existing accepting local composition requires the relay flag false; turning it on is not an activation path |

Historical #414 verification recorded 46 core tests, 20 existing Socket.IO/runtime
tests and ten new drills passing. Those are that run's evidence, not tests rerun
for this documentation change. The Redis fault is a loopback connection fault,
not daemon persistence/failover; gateway replacement is not process/container
rolling orchestration. Fixture pool capacities 1/3 and server timeouts 150/350ms
are experiments, not production settings. No live Auth/Contract/publication
registration, TLS topology, broker ACL or offline browser receipt was accepted.

## Required rollout and recovery invariants

1. Custody remains bound to `{conversationId,sequence}`; moderation and handoff
   commit atomically. Never copy retained text/reason/recipient data into transport.
   Redis carries only `internal:chat:redaction` references. Replayed delivery may
   repeat tombstones; durable original-reference settlement suppresses settled
   work. There is no exactly-once browser event guarantee.
2. Every emitting/receiving node needs current independent publication authority,
   pinned session/service identity and participant/history permission. After waits,
   current checks must precede side effects and ACK. Missing, revoked or changed
   identity cannot fall back to raw content or a cached positive decision.
3. Missing/negative ACK, unavailable Redis, projection error or deadline failure
   leaves custody unresolved. Timed-out COMMIT can have committed: fresh recovery
   reads the same durable reference, skips settled work and replays only pending
   tombstones. No new identity, forced reopening or timeout-as-rollback assumption.
4. ACK covers currently discovered gateway processing only. Offline/undiscovered
   nodes and browsers need current authorized history on return. Deployment
   inventory must be independently reconciled with node discovery; an empty ACK
   set cannot certify the full deployment received a redaction.
5. During rolling replacement, admit a new node only after current authority,
   healthy Redis and authorized tombstone history are verified. Old connections
   latched unhealthy remain denied; reconnect uses fresh composition/admission.
   Do not restore a stale snapshot/browser cache as authoritative history.
6. **Isolated durable quarantine is implemented; live adoption remains pending.**
   The explicitly invoked alternative below retains original custody and stops
   poison retries. Current startup still uses the unchanged legacy composition.
   Before activation, ratify policy, restricted privileges, invocation/monitoring
   and operational escalation. Never delete/settle poison rows, expose bodies in
   tickets or invent a replacement reference.
7. Reserve capacity for held relay transactions and recipient-history queries;
   provision independently reviewed pool, statement/lock/connection deadlines.
   Caller deadline is not distributed cancellation or proof server work stopped.
   Non-cooperative work and uncertain connections must never reenter normal reuse.

## Proposed monitoring and alert policy — not measured production thresholds

The following instrumentation/alerts are acceptance requirements, not claims that
these metrics or dashboards already exist. Member 4 must approve collection,
thresholds, ownership and retention against staging load. Metrics use aggregate
counts/durations only: no bodies, tokens, account/conversation IDs, URLs or raw
SQL/errors as labels. Restricted original-reference investigation needs separate
authorized tooling; it is not a public metric.

| Required signal | Proposed initial action threshold | Evidence/remaining decision |
| --- | --- | --- |
| Disclosure leak or unauthorized projection | Any confirmed event: immediate stop/security escalation | Zero tolerated; not a measured rate |
| Negative/missing ACK or Redis health loss | Any event blocks that settlement; three consecutive runs alert operator | Consecutive-run threshold proposed; scheduler/monitor not installed |
| Pending count/oldest pending age | Oldest >60s or continuously growing for 5min: pause and investigate | Baseline and service objective pending staging |
| Run duration/deadline abort/discard/unknown commit | Any deadline/unknown commit alerts; p95 >4s for 5min warns | Existing caller limit is 5s; proposed warning headroom |
| Pool queued acquisition/history starvation, DB lock/statement timeout | Any starvation/deadline alerts; no capacity increase without review | Fixture capacity/timeout observations only |
| Expected node inventory vs discovered/healthy nodes | Any unexplained missing node blocks rollout; alert immediately | Independent topology inventory and reconciliation pending |
| Original-reference replay/conflict/poison recurrence | Any quarantine alerts; three identical failures pause dispatch and require restricted investigation | Isolated three-attempt policy below; live policy/monitoring ratification pending |
| Reconnect history denial/tombstone schema mismatch | Any schema mismatch stops rollout; auth denials monitored without payload | Authorized/revoked baselines and alert routing pending |

## Immediate stop, rollback and recovery procedure — operator proposal

1. Stop reviewed host invocation/dispatch first. Keep or restore
   `CHAT_REDACTION_RELAY_ENABLED=false` on **every** node and publisher/receiver
   composition; confirm effective configuration, not just a template edit.
   Do not weaken startup validation to make a true flag load successfully.
2. Current composition rechecks readiness around waits; nevertheless a process
   environment change is not automatically propagated to running processes.
   Use reviewed orchestration/restart or stop affected processes, drain/close
   sockets and disable routing if freshness/history safety cannot be guaranteed.
   A kill switch cannot retract data already sent or prove cancellation remotely.
3. Preserve original custody, moderation, retained evidence and unresolved commit
   outcomes. Do not reset `published_at`, truncate rows, bypass current authority
   or perform replacement publications. Inspect only through restricted tooling.
4. Restore an approved known-good disabled composition. Verify false effective
   flag everywhere, deny-only missing authority, private Redis boundaries and
   fresh authorized tombstone history for returning nodes. Never roll back to an
   implementation that can disclose retained pre-redaction content.
5. Reconcile original references on fresh healthy connections under current
   authority. A node/browser that missed delivery must recover through history;
   stale cached content is not proof of successful recovery. Resume only after
   renewed joint acceptance and separate explicit activation authorization.

## Staging and production acceptance record — all pending

- [ ] Member 2/3 approve exact moderation/publication/action/lifecycle/disclosure
  policy, receiver registrations, revocation/freshness and immutable identity.
- [ ] Install reviewed independent host authority; remove no guards implicitly.
  Existing false-only local compositions require a separate reviewed integration.
- [ ] Member 1 verifies actual reconnect/cache invalidation and revoked-session
  UX over TLS; no false browser/offline receipt claims.
- [ ] Member 4 provisions private Redis ACL/network, expected-node inventory,
  independent recovery capacity, bounded DB/pool resources and safe telemetry.
- [ ] Joint staging drill: real rolling/offline nodes, node replacement, Redis
  restart/failover, missing/negative ACK, actual process death/commit uncertainty,
  concurrent workers, poison containment, revocation during waits and full history
  recovery. Record sanitized deployment revisions, outcomes and rollback proof.
- [ ] Review production-specific topology/capacity/security evidence separately;
  staging or fixture acceptance alone never opens production.
- [ ] Explicit activation authorization after implementation, provisioning and
  all co-signs; this PR contains no enablement request or authorization.

| Co-sign owner | Required decision/evidence | Status / approval reference |
| --- | --- | --- |
| Member 1 — BFF/browser | Session custody, TLS reconnect, authorized history/cache recovery and honest receipt UX | **PENDING — none recorded** |
| Member 2 — Auth/Contract | Identity/registration, assignment/lifecycle permissions, freshness/revocation and disclosure policy | **PENDING — none recorded** |
| Member 4 — Platform | Node inventory, Redis/network/ACL, DB/pool bounds, monitoring, quarantine/retry operations and staging/rollback drill | **PENDING — none recorded** |
| Member 3 — Chat | Exact implementation/adapters, evidence reconciliation and safe original-reference recovery | **PENDING — fixture readiness only** |

Keep P3-CHT-01/02 unchecked in the [primary tracker](../project-management/member3-remaining-tasks.md).
Record named approvals with immutable evidence/revision and environment scope;
do not infer co-signs from merged PRs or prior ownership conversations.

## Historical verification of the #422 documentation change

Local file links and named implementation symbols were checked against baseline
`874c08f`; merge records for #414, #418 and #420 were verified in Git history.
The primary tracker retains 46 unique IDs, 33 checked and 13 unchecked. Only this
pack and the tracker changed; runtime/source, migrations, dependencies and all
protected gates are byte-for-byte unchanged against the base. Whitespace checks
passed. No tests or external/broker services were run for this docs-only change;
the test counts above remain explicitly historical fixture evidence.

## Isolated durable quarantine follow-up — not activation

Branch `feat/member3-chat-poison-quarantine`, baseline `f0ca76c` after #422.
[QuarantinedRedactionRelay](../../services/chat/src/quarantined-redaction-relay.ts)
is a separate trusted-host entry point, default-denying with no publisher. It
is not registered, scheduled or substituted into normal startup. **Do not run it
alongside ChatRedactionHandoff:** the legacy relay does not consult retry state.
Adoption requires an independently reviewed exclusive host invocation cutover.

Apply [optional migration 004](../../services/chat/migrations/optional/004_redaction_retry.sql)
only by explicit operator invocation after migrations 001–003 and backup/privilege
review; normal startup/migration lists are unchanged. For an approved offline
database, the SQL file is a separately submitted transaction, not an automatic
service action. No deployment or shared database migration was performed here.
Missing optional schema fails closed, without publication.

The table records original conversation/sequence, attempt count, random per-claim
fencing ID, database-clock last/next attempt times, fixed sanitized reason and
terminal quarantine time. Claim IDs fence workers, never replace the immutable
handoff identity. No text, moderation reason, credentials or raw error is stored.
Retry records reject deletion/truncation, attempt regression and terminal edits.

Candidate policy (synthetic-tested, **not ratified live policy**): one reference
per invocation; reserve/commit before publication, at most three reservations,
30-second claim lease, and 1s/2s backoff after first/second publication failure.
Each invocation retains one five-second deadline across acquisition, SQL,
publication, settlement and cleanup. Timed-out/uncertain connections are discarded.
Failed publication can already have emitted tombstones: replay is expected, not
exactly-once delivery. A fresh process consults original custody and live claim
fences; expired third reservations quarantine without another publication.

Malformed references quarantine on their first reservation (`INVALID_REFERENCE`).
Other failed publications use `PUBLICATION_UNAVAILABLE`; crashes/uncertain claims
that exhaust the lease/attempt budget use `LEASE_EXPIRED`. Readiness loss prevents
further settlement; the already committed claim remains recoverable. Backoff and
quarantine are excluded from selection so healthy references can advance.
Quarantine never marks `published_at`, authorizes disclosure or fabricates receipt.
There is deliberately no automatic/manual reopen API; escalation and any future
authorized repair must preserve evidence and undergo separate review.

Late resolve/reject cannot settle a timed-out invocation. One relay instance
refuses concurrent runs and retains capacity while publication is unsettled.
Across process replacement, the finite lease cannot forcibly cancel a surviving
non-cooperative publisher. Publishers must honor cancellation/current authority;
staging must prove cutover/process fencing, duplicate-safe tombstones and resource
containment. A lease is not proof that remote work stopped.

[Synthetic PostgreSQL tests](../../services/chat/test/poison-quarantine.cjs) exercise
bounded exhaustion/backoff, malformed isolation, healthy progress, concurrent
claims, restart, uncertain claim/settlement commits, revocation and late timeout
settlement. Run `npm run test:quarantine` with an owned disposable loopback
`CHAT_TEST_DATABASE_URL` for database `gigzlk_chat`; no dotenv is loaded. The normal
core test command now includes this suite, which applies optional SQL only to its
own random schema. All co-signs, real multi-node staging and activation remain
pending; `CHAT_REDACTION_RELAY_ENABLED=false` is unchanged.

Current isolated verification: **58 tests passed** through the updated exact
`npm test` command (46 existing core cases plus 12 new quarantine cases), with no
failures/skips. The first combined run stalled in the unchanged legacy blocked
SELECT regression until the outer test-runner deadline; a repeat of the exact
command passed, without changing production deadlines or assertions. Separate
core (46) and new-suite (12) runs also passed. Build, typecheck, configured source
lint, CJS syntax, local documentation links and `git diff --check` passed.
Socket/Redis suites were not rerun; no broker/external endpoint was contacted.
The optional migration was exercised only in owned disposable PostgreSQL schemas;
the temporary cluster/artifacts were removed. Historical #414/#422 evidence stays
separate and does not establish live deployment or policy acceptance.
