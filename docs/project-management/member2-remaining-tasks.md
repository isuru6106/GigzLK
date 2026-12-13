# Member 2 remaining work

Snapshot: `origin/main` at `1ccd788`, 12 December 2026 (Asia/Colombo).
The [checklist](member2-checklist.md) records completed implementation and evidence.
PR #309, including its concurrency fix, is merged; do not repeat that work.

## Activation decisions and verification

1. Auth browser-custody authority path: **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Members 1/2 must settle accepting context/payload authority, custody/browser
   continuity and delivery/recovery verification; Member 4 reviews deployment/restore.
2. `contract.activated` / `contract.completed` live event publishing:
   **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Members 2/3 must approve lifecycle/funding/readiness and exact completion-approval
   bindings before accepting transition authority or publishing real lifecycle events.
3. Unapproved Kafka topic/schema registrations:
   **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
   Relevant service owners and Member 4 must approve topics, schemas, ACLs, consumer
   deduplication/replay and operational ownership. Synthetic registrations are insufficient.

## Deployment and evidence gaps

- [ ] Complete accepting authority/adapters and joint end-to-end negative-path
  verification for the approved scope before requesting activation.
- [ ] Review deployment privileges, migration rollout and measured capacity/retention
  budgets. Capture controls default disabled and deny writes until explicitly configured.
- [ ] Approve real keys/TLS, protected restore/settlement authority and operational
  ownership. Scoped JNP readiness supplies no general production authority.
- [ ] Obtain a successful additional native JNP PostgreSQL runner execution or
  reviewed equivalent evidence; its recorded Windows startup failure ran no tests.
- [ ] Review session-reference inventory, retention/release and retirement separately;
  no cleanup or session retirement is authorized by the merged outbox implementation.

No source changes, activation or fresh test execution are part of this tracker sync.

## Phase 2 Slice 1a follow-up (13 December 2026)

Native Marketplace Auth/JWKS/User adapter composition is implemented in the current
isolated increment; see [scope and exact dependencies](../deployment/member2-phase2-runtime-wiring-v1.md).
Remaining: reviewed accepting policy and mutation/commit boundary (Members 2/3),
BFF payload/context/continuity authority (Members 1/2), exact accepted-offer handoff
and lifecycle/disclosure transports (Members 2/3), plus provisioning, aggregate
budgets and protected restore review (Member 4 with service owners). User profile
mutation authentication is not supplied by the new Marketplace-only factory.
No normal/production provider, outbox control or Kafka registration is enabled.

Slice 1b adds Offer local lock/commit/disclosure hooks, native Contract Operations
lookup composition and outbox dispatch controls. Still pending: accepted external
policy/fence (Members 2/3), general Jobs/Application lock integration, handoff wire/
exact-operation recovery and canonical revision ownership (Members 2/3), separate
activation/completion/Payment disclosure grants (Members 2/3/4), and reviewed Kafka
registration (Member 4/service owners). No live authority is inferred from test hooks.

Slice 4: existing internal acceptance gets guarded transaction/replay checks, while
new HTTP handoff/replacement/completion/membership actions remain pending. Exact
missing schemas, revision ownership, evidence owner and consumer disclosure decisions
are listed in [the boundary inventory](../api/member2-slice4-cross-service-contracts-v1.md).
Members 2/3 own handoff/evidence binding; Member 3 owns completion evidence; Member 4
and each service owner approve independent registration/disclosure and deployment.
No new accepting adapters, grants, publisher activation or production profile enabled.

The follow-up implements candidate HTTP transport/journal/client and typed read
projections, but not ratified accepting integration. Required before attachment:
Members 2/3 approve expected accepted revision mapping, operation/finality and
replacement/approval associations; each consumer owner approves delegation and
field disclosure; Member 3 supplies expanded authoritative completion lookup;
Member 4 approves independent current grants/key custody, budgets, TLS and restore
fencing. Missing owner/grant providers and replacement remain unavailable.
