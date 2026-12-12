# Member 2 Core Spine persistence and delivery

Baseline: `origin/main` at `cd2a06c`, including #307/#308 handoffs. Branch inventory,
architecture/contracts and handoff search found no newer approved Phase 2 policy.
Main remains authoritative. The requested Contract activation/completion semantics,
Kafka registrations and Auth browser-custody authority remain unapproved; this
implementation does not infer them from event names, funding or readiness flags.

## Persistence and runtime mapping

| Domain | Existing durable path | This increment |
| --- | --- | --- |
| Auth | Prisma/PostgreSQL accounts, sessions, replay, admissions, grants and atomic JNP receipts | Preserved; all normal restore/custody/login delivery authority stays denying. No duplicate session store or new browser route. |
| User | PostgreSQL `user_profile` / service replay | Explicit `createUserApp(config, composition)` connects the real store to independently current authority; normal startup denies. |
| Job / Application | PostgreSQL jobs, drafts, applications, offers and durable Contract handoff | Atomic `job.published` / `application.submitted` capture, including draft publication and duplicate commands. |
| Contract | PostgreSQL immutable accepted snapshots and canonical assignment IDs | Durable candidate outbox and exact-party event append port; acceptance remains CONTRACT_ACCEPTED and emits neither activation nor completion. |

The inventory contains real PostgreSQL stores already, so none was replaced with
an alternate/in-memory service. Intentional denying authority ports are policy
boundaries, not sample data. Job/Application remain in Marketplace. No BFF,
Operations, Payment, infrastructure bootstrap or original migration is rewritten.

`CORE_SPINE_RUNTIME_PROFILE` defaults to `DISABLED`. Only
`REVIEWED_NON_PRODUCTION` is additionally recognized; a production-labelled or
unknown profile fails startup. It requires a server-only composition with a
synchronous independently current `assertCurrent` and actual authority providers.
An environment flag alone cannot install providers, signing keys or grants.
Default CLI startup still supplies no accepting composition. Normal production
and unconfigured runtimes remain denying.

Marketplace requires `requireSession` even for discovery, separately from exact
mutation permissions. `AuthSessionCurrentAuthority.requireCurrent` implements the
existing Auth session-check HTTP contract without borrowing a domain grant;
`AuthSessionWriteAuthority` composes it with current domain permission. JWT and
delegated account/session/audience/expiry bindings are retained. Principals passed
to authority are frozen and write callbacks cannot substitute the admitted identity.
Invalid service proof/unavailable Auth does not become an invalid user session.
Contract lookup still uses its independent service assertion/audience/replay and
READ_ASSIGNMENT-only receiver; it grants no recording or participant action permission.

An enabled Marketplace runtime also requires enabled event custody with capacity
for readiness. Revocation is checked on each request/permission call. These checks
are not distributed atomic revocation through a domain COMMIT or a browser policy.

## Transactional events and Kafka

New owner-applied migrations: Marketplace `006_domain_outbox.sql`, Contract
`003_domain_outbox.sql`. Existing migration checksums are unchanged. The service
migration ledger/readiness and Member 2 role rehearsal include the new tables.
Apply with the service's existing owner-only `npm run migrate`; startup never
migrates/provisions automatically.

Both event-control rows default **disabled**, with no retained-record budget.
An independently authorized operator must select a measured retained-record limit
and enable admission before accepting writes. Tests use clearly synthetic budgets
only. Marketplace capture denies new writes with safe 503 when disabled/full;
the domain write and event roll back together. This requires an owner-coordinated
rollout: do not apply the new migration to a live writer without reviewing its
outbox rights, custody budget and activation. Old rows are not silently backfilled.

Job INSERT (including draft publication) and application INSERT capture minimal
events through AFTER INSERT triggers in the SAME transaction. Exact command retries
and application races create no duplicate event. Event identity/content is retained
and immutable; worker claims/sent metadata are distinct. No broker is contacted
under domain locks. Contract's `writeContractEvent` requires independently current
confirmed-transition authority, checks exact accepted assignment/parties/revision,
and appends only on the caller's existing transaction. Its default authority denies.
There is no acceptance trigger pretending to prove funding, readiness or completion.

[Candidate wire schema](../contracts/member2-core-events-v1.candidate.schema.json)
and executable exact-field validators cover all four names. They bind aggregate and
payload IDs/revisions, canonical timestamps, correlation IDs and exact completion
approval fields; raw credentials, terms/messages/contact details are excluded.
Job correlation is the original publication request; application correlation is its
stable application ID. Contract transition/correlation/approval policy remains a
candidate, not an approved Operations/Payment contract or release instruction.

`PostgresDomainOutbox.runOnce` claims one eligible row with database time,
FOR UPDATE SKIP LOCKED and an immutable event ID. Earlier undelivered versions block
later versions of that aggregate. The worker holds local capacity until underlying
publish work settles. Conditional claim+lease acknowledgement prevents stale
workers from marking another claim sent. Broker failure, malformed metadata,
lost acknowledgement or changed authority retain the original event for retry;
they never retry a job/application mutation or allocate a replacement identity.
There is no expiry/delete/reset path; exhaustion denies new admission.

`KafkaDomainPublisher` requires explicit topic mapping, current authority and an
`OWNED_DISPOSABLE_TEST` registration. Without it, and always in NODE_ENV=production,
publishing denies before broker IO. No normal daemon, auto-created production topic
or accepting schema registry is installed. Native sends require acks=-1 and validated
topic/partition/error metadata. Delivery is **at least once**, not SQL/Kafka atomic
or exactly once. Consumers still require durable (producer,eventId)+fingerprint
deduplication and independent current resource/disclosure authorization.

The real-broker fixture uses KafkaJS 2.2.4 and the repository-pinned Kafka image.
Idempotent protocol sends have bounded retries, one in-flight request and an explicit
test lease. Metadata/group bootstrap retries do not retry business operations.
Four synthetic schema envelopes are tested in task-owned topics only; Contract
envelopes there do not represent real funded/approved assignments or live grants.

## Verification and remaining ownership

`node infrastructure/member2/check-core-spine.cjs` creates its own PostgreSQL/Kafka
containers, databases, namespaces, keys and topics. It runs User/Marketplace/Contract
unit/HTTP/runtime checks, real Kafka lost-ACK delivery, Auth's existing persisted
admission/retention/race checks, signed service/profile/offer handoffs and restricted
role isolation. All resources are stopped; evidence is retained outside Git. No
shared service/volume/credential is consumed. Use the exact locked dependencies.

Auth unit/HTTP, Prisma generation/build, production typing and full source/test
ESLint are separate checks; the 90-group Auth PostgreSQL runner remains separate.
Core service source lint uses the installed repository TypeScript ESLint toolchain;
their strict production builds also typecheck every source file. JNP unit/dependency,
type/lint checks are retained separately; no readiness flag from JNP authorizes Core.

Still gated: Members 1/2 browser continuity/custody and recovery delivery; Members
2/3 activation/funding/operational readiness and exact completion authority; Members
3/4 topic/schema/ACL/consumer/replay/poison policy; deployment operators' keys,
least-privilege writer/outbox grants, measured retention/headroom, TLS and protected
restore/settlement authority. No production limits, accepting live grant, cookie or
environment activation is invented by this change.

### Recorded local evidence (2026-12-12)

- Auth: 884 unit tests, 86 HTTP tests and 90 isolated PostgreSQL groups passed;
  Prisma generation/build, production typecheck and source/test lint passed.
- Marketplace: 55 tests and 9 runtime tests; Contract: 14 and 9; User: 3 and 9.
- One real Kafka integration passed, including lost acknowledgement and stable
  event identity; six persisted Auth checks, signed cross-service handoffs and
  three-database/six-role isolation passed in task-owned infrastructure.
- Core source lint: `node infrastructure/member2/lint-core-spine.cjs` passed.
- Unchanged JNP: 47 unit and 11 dependency tests, typecheck and lint passed.
  Its additional native Windows PostgreSQL runner failed during embedded database
  startup before running tests (its error handler dereferences an undefined error).
  This is an outstanding verification limitation, not a PostgreSQL/JNP pass.
  The separate Auth and Core PostgreSQL evidence above does not replace that suite.

These are local execution results, not hosted CI or environment activation approval.
