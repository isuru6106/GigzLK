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
6. **Poisoned reference containment is required; durable quarantine is not yet
   implemented.** Invalid references, non-tombstone projections and failed
   authorization deny emission and preserve pending custody. There is no durable
   dead-letter/quarantine status, retry cap or autonomous relay scheduler here.
   Before activation, agree owner-controlled quarantine/retry/backoff and recovery
   procedures so a poison row cannot create an uncontrolled retry loop/starvation.
   Until then, stop dispatch and escalate; do not delete/settle bad rows, expose
   their bodies in tickets or invent a replacement reference.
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
| Original-reference replay/conflict/poison recurrence | Three identical failures pause dispatch and require restricted investigation | Proposed recurrence threshold; durable quarantine/retry policy open |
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

## Verification of this documentation change

Local file links and named implementation symbols were checked against baseline
`874c08f`; merge records for #414, #418 and #420 were verified in Git history.
The primary tracker retains 46 unique IDs, 33 checked and 13 unchecked. Only this
pack and the tracker changed; runtime/source, migrations, dependencies and all
protected gates are byte-for-byte unchanged against the base. Whitespace checks
passed. No tests or external/broker services were run for this docs-only change;
the test counts above remain explicitly historical fixture evidence.
