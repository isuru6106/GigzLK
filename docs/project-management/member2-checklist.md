# Member 2 delivery checklist

Owner: Member 2 — Auth, User, Job, Application and Contract.
Evidence snapshot: 12 December 2026 (Asia/Colombo), `origin/main` at `1ccd788`.
PR #309 merged at `1261d4e`, including implementation `5b1c898` and concurrency
fix `1cd8c0b`. This checklist records implemented scope, not production activation.

## Completed implementation

- [x] Auth PostgreSQL persistence: accounts, sessions, admissions, replay,
  grants and atomic recovery receipts. Existing NestJS implementation preserved.
- [x] User PostgreSQL profile persistence and explicitly controlled runtime composition.
- [x] Job PostgreSQL persistence, publication/drafts and principal-bound APIs.
- [x] Application PostgreSQL persistence, submissions/offers and durable Contract handoff.
- [x] Contract PostgreSQL accepted snapshots, assignment lookup and candidate event storage.
  Job/Application remain within Marketplace; no duplicate services were created.
- [x] Transactional outbox: same-transaction Job/Application event capture,
  immutable identities, capacity denial, leased claims and retained retry history.
- [x] Kafka publisher/retry implementation: schema validation, acknowledged sends,
  stable lost-acknowledgement retry identity and stale-worker acknowledgement fencing.
  Real-broker evidence is limited to owned disposable topics and synthetic registration.
- [x] JNP-CANCEL-01 owned PostgreSQL attachment, awaited settlement/atomic receipts,
  pre-COMMIT checks and post-cleanup disclosure barrier. Scoped verification readiness
  does not authorize normal runtime, browser delivery or production activation.
- [x] TOCTOU lock-wait correction: Contract transition authority is checked initially,
  after control/accepted-contract locks and immediately before outbox insertion.
  Real PostgreSQL regression revokes authority during a confirmed lock wait and
  verifies rejection, transaction rollback and zero outbox rows.

## Remaining runtime switches

These implementation items are complete; their activation is not complete.

- [x] Auth browser-custody authority path — **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
  Accepting browser/context authority and complete custody/delivery remain unapproved;
  the denying boundary is implemented, not a claim of a complete accepting adapter.
- [x] `contract.activated` / `contract.completed` live event publishing — **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
  Candidate schema/storage/publisher ports exist; accepted contracts do not prove
  activation, funding or approved completion. Live lifecycle authority remains pending.
- [x] Unapproved Kafka topic/schema registrations — **Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off**.
  Registration checks deny absent authority; disposable test registration is not
  approval of production topics, schemas, ACLs or consumers.

## Evidence and limits

- [Core persistence/delivery evidence](../deployment/member2-core-spine-v1.md),
  [PR #309](https://github.com/isuru6106/GigzLK/pull/309).
- [Contract lock checks](../../services/contract/src/contract-events.ts) and
  [PostgreSQL regression](../../services/contract/test/domain-outbox.cjs), test
  `authority revoked during a real control-row lock wait rolls back without an event`.
- Recorded local checks: Auth 884 unit / 86 HTTP / 90 PostgreSQL groups;
  Marketplace 55 tests + 9 runtime; User 3 + 9; Contract **15 + 9 after the fix**.
  Owned Core PostgreSQL/HTTP/Kafka, cross-service handoffs, restricted-role isolation,
  strict builds/typechecks and lint passed. This sync reran no service tests.
- JNP 47 unit / 11 dependency checks, typecheck and lint passed. An additional
  native Windows JNP PostgreSQL runner failed before tests during embedded database
  startup; that extra run remains unverified and is not counted as passing.
- New outbox migrations require coordinated rollout, writer privileges and explicit
  capacity configuration. No deployment, grant provisioning, cleanup or retirement
  approval follows from a checked implementation item.

See [remaining work](member2-remaining-tasks.md) and [progress](member2-progress.md).
