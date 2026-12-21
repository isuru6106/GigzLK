## Phase 4 container/observability candidate ? pending review

- Separate hardened Compose candidate and non-root multi-stage Learning image;
  private database/service/monitoring networks, TLS ingress with no upstreams and
  business routes still denied. Existing local stacks and privileged grant scripts
  are unchanged. No production cutover or accepting Learning host is enabled.
- Learning health/readiness, redacted JSON request logs, bounded Prometheus metrics
  and private dashboard/rules are implemented. Baseline observes Learning only;
  peer Auth/BFF metrics and alert delivery remain follow-up requirements.
- Verified: Learning 129/129; manifest/policy 5/5; build/typecheck/lint/syntax/diff.
  Core smoke passes five health checks, verified TLS, private/default denial and
  restricted Learning role audit using an explicitly cached Auth fixture.
- Limits: current Auth image build hit npm ECONNRESET; full Prometheus/Grafana smoke
  hit registry download timeout. Neither current Auth build nor monitoring runtime
  is claimed verified. Fresh digest-pinned builds and full smoke remain required.
- Live approvals remain unchecked: custody/delegation, freshness/restore authority,
  secret/role operators, rotation, backups/drills, measured capacity and deployment.
  DOMAIN_ATTACHMENT_READY=False, Chat relay=false, Crew and metadata gates untouched.

## Learning scoped lock provisioning follow-up — pending review

- Additive 005 migration separates the SELECT-only runtime LOGIN from a non-login
  lock-function owner; runtime receives no direct DML/DDL. Shared nine-role defaults
  are unchanged. Exact UUID-only SECURITY DEFINER functions return no data.
- Read host uses the bridge; startup admits only exact reviewed functions. Positive
  progress runs on a real restricted LOGIN with post-lock revocation preserved.
- Evidence: Learning 98/98, build/typecheck/lint and diff checks passed. Synthetic
  authority fixtures are not real Auth/BFF acceptance. Deployment, caller/session/
  delegation/restore bindings and Member 1 BFF composition remain open.
- No live/production activation, Crew dispatch, ML attachment, Chat relay or metadata
  readiness changes. Supersedes #366's deferred DB lock provisioning blocker.

## Pending review: Learning read-only host foundation

Based on main a6b6a852c3cf41a26be13f71f019722f0a1ba8ac after #364/#365.
[Exact scope, verification and Member 1/2 handoff](../deployment/member4-learning-read-host-v1.md).

- [x] Implement an explicitly injected host reusing reviewed composition for only
  known-course summary/progress GETs; deny mutations, storage, draft/archive
  exposure and unsupported paths; preserve default-denying ordinary startup.
- [x] Record 93 Learning tests and 20 gateway tests passing, including actual
  PostgreSQL post-lock/final-disclosure denial and real Nginx/TLS boundaries.
  Positive progress uses explicit synthetic owner/authority fixtures only.
- [x] Demonstrate restricted SELECT-only LOGIN cannot take FOR SHARE: 42501 becomes
  generic 503 without writes or privilege widening. This is expected denial evidence.
- [ ] Resolve the owner-deferred lock provisioning decision in a separate reviewed
  PR. No SECURITY DEFINER functions, UPDATE grants, SQL bridge or migrations here.
- [ ] Member 2/M4 caller/delegation/session/action/restore registrations and policies;
  Member 1 accepting Learning BFF upstream/disclosure binding and joint read E2E.

This does not complete accepting progress, live M4 domain delivery, model validation
or production approval. The existing nine-role packet, Crew dispatch, ML/Chat and
Marketplace readiness gates are unchanged.

## Current Member 4 delivery status — reconciled through #363

Baseline **`22ac497d14a52e2bbb3f0f913d087704364e7d6e`**, reviewed 21 December 2026.
[Merge/evidence reconciliation](phase-delivery-checklist.md) supersedes older
current-status labels. Historical results/draft labels below remain dated records.
The project owner's supplied [final local E2E record](phase-delivery-checklist.md#phase3-local-e2e)
is distinct from production approval and was not rerun by this documentation PR.

### Phase 1 — completed foundations

- [x] Core embeddings: pinned `intfloat/multilingual-e5-small`, normalized 384-dimensional
  vectors and isolated PostgreSQL/`pgvector` storage/retrieval.
- [x] Learning backend courses/enrolments/progress/assessments/badges/media boundaries,
  typed HTTP validation and isolated PostgreSQL persistence (#308).
- [x] Crew Dispatch backend crews/invitations/consent/staffing/progress, typed HTTP
  validation and isolated PostgreSQL persistence (#308). Coordination is not a live
  assignment-creation grant.
- [x] Development/test CI and Docker foundations: shared dependency Compose, ML image
  build/health, vector checks and Learning/Crew Node/PostgreSQL CI. Dedicated
  Learning/Crew images and production Compose are not claimed.

### Phase 2 — completed bounded implementation and verification

- [x] Real Kafka durable acknowledgement/replay and PostgreSQL/pgvector persistence:
  24 integration cases, including pinned E5 execution (#311; recorded joint run on
  `99a13b8`). Normal consumers remain disabled.
- [x] Consent/visibility enforcement, HIDDEN/DELETED tombstone precedence, cached
  embedding/sentiment purging and non-decreasing revision fences (#311).
- [x] Bounded consumer inputs/signing and deadline zero-dispatch regressions (#325).
  #324 supplies peer candidate Contract consumers, not Member 4 permissions.
- [x] ML Ruff import-order fix and exact scoped lint with zero errors (#327).
- [x] ML image build and real non-root live/ready health smoke (#327): HTTP 200,
  UID 10001, no pip/Kafka SDK, isolated network and no consumer launch.
- [x] Joint follow-up (#327): Auth spec 4/4 plus full types/ESLint; Chat 6 domain +
  13 socket/runtime; Operations 396/396; Payment Kafka outbox 1/1. These recorded
  checks do not constitute a complete accepted live cross-service journey.

### Phase 3 local readiness and reported acceptance — bounded scope complete

- [x] Optional local business/Auth gateway, Mailpit, exact-origin socket route
  and restricted Chat grants (#337/#341/#344/#345); local HTTPS readiness (#348).
- [x] Nine LOGIN templates, claim/default-ACL protection and scoped Auth/BFF grants
  (#352/#356/#360); Auth/Notification/Chat/BFF host/custody/startup (#349–#359).
- [x] Fresh SEND, safe renewal-clock ordering and faithful metadata-denial mapping
  (#361/#362/#363), retaining default-denying normal/production wiring.
- [x] Record supplied final **17-stage PASS**, 22ac497d14a52e2bbb3f0f913d087704364e7d6e,
  **2026-12-20T22:33:23.024Z**; browser SEND **1,065.3 ms < 5,000 ms**,
  committedCount 1 and unauthorizedWrites 0. Canonical record contains all supplied
  assertions, flags, diagnostics and caveats; no runtime tests ran in this PR.
- [ ] Separate HMR/dev-memory acceptance and full assignment lifecycle: final
  run used prebuilt Next and an operator-seeded accepted assignment.

Production/VPS boxes below remain unchecked. Project Phase 4 UI/observability and
ML Phase 4 Explainability are separate sequences (see phase checklist). The
recommendation page remains a synthetic preview pending approved source/visibility/
eligibility and retrieval contracts; local Auth acceptance grants no M4 domain action.

### Phase 3 — unchecked deployment and authorization next steps

- [ ] Provision the agreed Ubuntu VPS and domain/DNS after environment approval.
- [ ] Create/review `docker-compose.prod.yml` and remaining deployment packaging.
- [ ] Deploy Nginx routing and SSL/TLS; verify ingress/cross-service boundaries.
- [ ] Agree roles, source/action/delegation contracts, protected restore authority
  and measured budgets; separately authorize any production `CORE_SPINE_RUNTIME_PROFILE`
  or outbox unlock. Current `DISABLED`, `enabled=false`, `DOMAIN_ATTACHMENT_READY=False`
  and default-denying providers remain intact; a flag cannot install authority.

### Phase 4 — unchecked UI delivery and production observability

- [ ] Deliver AI matching/recommendations UI with Member 1 and approved visibility/
  eligibility contracts; offline similarity is not suitability or access authority.
- [ ] Deliver and jointly verify Learning/Crew UI and authorized backend adapters.
- [ ] Deploy Prometheus/Grafana production dashboards and actionable alerts.

Representative permitted data, live source/consent/authority contracts, actual PayHere
sandbox acceptance and production readiness remain separate gaps. Private exploratory
payment work produced **no estimate or accuracy metric**; synthetic tests establish
neither real-world model quality nor future pay. See the [runtime inventory](member4-runtime-inventory.md)
and [consumer mappings/gaps](../api/member4-slice4-consumer-inputs-v1.md).

---

## Historical implementation record — Phase 2 Slice 4 (#325)

Implementation-time baseline: #323 merge f8140afed5074f753b856a4ce0830caf475a3093. The feature branch subsequently merged as #325; its scope remains partial/review-only, not activation.
Learning/Crew add explicit Auth session and Contract READ_ASSIGNMENT_MEMBERSHIP preflight clients; Dispute adds an unattached Java client. Exact assignment/revision/independently known parties, immutable delegated session, current local read bindings, bounded signing/HTTP and strict response validation return facts only. No domain permission, eligibility, admin/MFA, resolution or assignment-creation grant is inferred. Normal authorities stay denied; no unnecessary Learning membership I/O or locked-callback network calls.

Observed verification: Learning80, Crew70; warmed native Auth/Contract/PostgreSQL joint9; Dispute129 unit/security/HTTP-contract +20 focused PostgreSQL integration; ML664 passed/24 unavailable fixture checks skipped. Node builds/types/scoped lint and ML scoped lint/format/types/dependency checks passed. Dispute Maven packaging with the 129 tests also passed. Native joint registrations/grants/owner projections are synthetic; Java peer HTTP fixtures are synthetic. A cold Auth/Prisma attempt exceeded the fixed 3000ms phase and denied; cold-start timing remains unvalidated. Not deployment/TLS or representative-data acceptance.

Still pending: dedicated M4 Auth caller registrations (existing Marketplace/Operations slots are not deployment grants), Contract per-consumer delegation/field grants, authoritative parties and action/disclosure/local freshness policies, ML source/consent contracts, protected restore/provisioning and real TLS/joint acceptance. No generic Auth assertion-verification/source endpoint exists for ML. PRIVATE_ML_APPROVED, withdrawal/tombstone fences, DOMAIN_ATTACHMENT_READY=False and enabled=false consumers/outboxes are unchanged. Payment/Notification and normal/production runtime remain default-deny. No private-pay estimate or accuracy claim.
Hosted CI follow-up: fixed the pre-existing badge uniqueness race using achievement serialization and ISSUE_BADGE revalidation after lock waits. A deterministic two-waiter PostgreSQL case verifies rollback on revocation; the existing winner/replay/revocation tests remain intact. No migration or runtime gate changed.
See [exact mappings, commands, evidence and gaps](../api/member4-slice4-consumer-inputs-v1.md).

## Historical milestone evidence — #308 / #311

## Historical implementation record — Phase 2 Slice 3 (#321)

Baseline origin/main `a8bf62f92cb8c45ae80740d3ba776d7d59b56f83` includes merged #320.
Implementation-time branch `feat/phase2-m4-runtime-wiring` subsequently merged as #321; no activation approval.
Learning/Crew optional module composition now binds existing authority ports using
composition-local opaque proofs, immutable identities and current checks. Crew
attachment permits reads/disclosure only; assignment/staffing mutations still deny.
Learning adds private scoped S3/MinIO-interface thumbnail wiring; default storage
and all normal HTTP/domain authority remain denied. ML explicit bounded attachment
requires independent readiness/source/authority, TLS and SQL registration before
Kafka connect; default start and DOMAIN_ATTACHMENT_READY=False remain unchanged.
Dispute adds configuration validation only; denyAll/proof/financial/dispatch gates
are untouched because accepted receiving contracts are absent.

Observed: ML660 core +1 installed-SDK check +2 focused native PostgreSQL control/lock checks; Learning58,
Crew49 with real PostgreSQL; Dispute114 unit/security/controller. Configured scoped
lint/typechecks/builds passed. These are synthetic authority/storage/source ports,
not live Auth/source acceptance. Real Kafka/pgvector/pinned-E5 and container smoke
are locally blocked (no Docker CLI/native vector extension), not counted passing.
Dispute PostgreSQL: 67 cases in six completed classes passed; the full attempt
exceeded its 15-minute cap during existing 60,000-event fixture cleanup and remains
incomplete. No test was skipped/relaxed to claim a pass.

Still required: accepted per-service issuer/audience/action/delegated-session and
source-owner/disclosure/withdrawal contracts, accepting adapters, private storage
provisioning, worker assets, restricted grants/topics/ACLs, measured budgets/restore
authority and joint negative/recovery verification. #319 Operations lookup and
#320 profiles grant none of these. No production/profile-only or database-toggle
unlock, financial dispatch, representative-data accuracy or payment estimate.
See [exact boundaries, verification and missing interfaces](../deployment/member4-phase2-runtime-wiring-v1.md).


Verified read-only against `origin/main` **`1ccd788033371564b5d19388e0a20c9a0ffb8913`**
on 12 December 2026. This summary governs current #308/#311 status; dated
implementation sections below preserve historical scope/results and are not a
claim that their old feature branches or unchecked items describe current code.
Merged foundation code is complete for its recorded scope; live activation is not.

| Merged milestone | Implemented and verified scope | Recorded implementation evidence (not rerun for this doc-only sync) |
| --- | --- | --- |
| [Phase 1 #308](https://github.com/isuru6106/GigzLK/pull/308), merge `ab46cd09d81225318d44182cdf422135e069096c` | Learning catalog/enrolment/progress/assessment/badge, Crew group/invitation/staffing/assignment/progress, and Dispute lifecycle/read HTTP controllers reuse typed validation and existing isolated PostgreSQL persistence. Mounted routes do not imply authorized live access. | Learning49, Crew44, Dispute111 unit/security/controller +94 PostgreSQL; builds, Node types/HTTP lint and ML607. [Routes and trust](../api/member4-phase1-http-v1.md), [Phase 1 evidence](../api/member4-phase1-verification.md). |
| [Phase 2 #311](https://github.com/isuru6106/GigzLK/pull/311), merge `1ccd788033371564b5d19388e0a20c9a0ffb8913`, final head `f1ff9eba0d1588f967bbfd1b7d42ece782252475` | Disabled durable Kafka inbox/leased workers, strict reference/schema/principal binding, commit-before-ACK idempotency, ownership/revision/lease-fenced pgvector results, pinned E5 and reused advisory quality/risk/sentiment/approved-pay baselines. Authorized HIDDEN/DELETED purge precedes stale classification; deletion/fences cannot regress. | ML638 (607 existing +31 core consumer), consumer PostgreSQL/pgvector/Kafka24 (including seven withdrawal/stale regressions and pinned E5); scoped typecheck/lint/format and dependency checks. Both exact-head hosted ML/vector checks passed. [Consumer contracts](../../ml-service/CONSUMERS.md), [verification and limits](../../ml-service/CONSUMER-VERIFICATION.md). |

### Remaining default-deny Kafka / runtime activation gates

| Gate and actual enforcement on main | Required before activation; still pending |
| --- | --- |
| Consumer composition: `runtime.start()` always calls `DeniedGate`; `DOMAIN_ATTACHMENT_READY=False`; Ingress/Worker default to `DeniedGate`, `DeniedAuthority`, `DeniedSources`, no encoder and abstaining pay evidence. Normal FastAPI startup starts no consumer. | Reviewed current gate, immutable service/grant admission and independently authenticated source/policy adapters, followed by joint Phase 2 sign-off. No environment boolean or database toggle installs accepting providers. [Runtime](../../ml-service/app/event_consumers/runtime.py), [authority](../../ml-service/app/event_consumers/contracts.py). |
| Broker/transport: explicit `TopicBinding` producer/type/source-key checks and manual ACK; connection factory requires verified TLS and an explicit group. Invalid/conflicting messages halt without ACK. | Reviewed topic names, schemas/versions, producer registrations, consumer groups, authentication/ACLs, retention/replay and poison-record recovery. Phase 1 candidates and `ml.processing.requested` remain review-only. No live subscription/publication is approved; Member 3's `review.private.recorded` is not an approved Kafka/ML contract. |
| Sources/privacy: no accepting Job/Worker/Review source resolver; Review processing requires current `PRIVATE_ML_APPROVED` policy. Service checks are local statement boundaries, not commit-time fencing of external authority changes. | Member 2 Job/Worker update/source ownership/version contracts; Member 3 review eligibility/visibility/ML-use/publication policy and authoritative completed-window counts; agreed freshness/revocation/permission-race handling. Event owner IDs and rankings never establish availability, eligibility or disclosure rights. |
| Database admission: owner-applied ML-only migration defaults `control.enabled=false`, `retained_limit=NULL`; retained-capacity exhaustion denies admission. Runtime has no gate/role-provisioning authority. | Owner-controlled pgvector/schema rollout, restricted runtime grants (control UPDATE only on inert `lock_token`), explicit approved retained capacity, private connections and pool budgets. Applying DDL or enabling the database control row alone does not activate consumers. [SQL](../../ml-service/migrations/001_event_consumers.sql). |
| Worker/model deployment: ordinary runtime image omits optional consumer/model dependencies and model manifest/scripts; no automatic model download or worker launch. Explicit SQL budgets require `1 <= lock_timeout_ms <= statement_timeout_ms <= 60000`. | Reviewed worker packaging/pinned local model assets; measured model warmup, CPU/memory, connection/overall deadlines, lease/retry budgets and aggregate process/cluster capacity. Code bounds and synthetic fixture settings are not approved production values. |
| Retention/recovery: immutable replay identities, conditional retry and sticky deletion prevent replacement/resurrection; unknown commit acknowledgement is not rollback. No automatic inbox deletion or restore activation. | Reviewed archive/privacy deletion and replay horizon, source transfer/restore rules, independently protected restore authority and recovery acceptance. Future result readers still need current visibility/eligibility checks; no new retrieval route was enabled. |
| Data/model quality: fair-pay defaults to ABSTAIN without approved source-bound survey evidence; missing risk inputs remain unknown. | Approved representative data, permissible use and evaluation before performance claims. Earlier private pay exploration produced **no estimate or accuracy metric**. Historical received pay is not advertised salary, publisher budget, net earnings or guaranteed future pay. No financial execution or access/assignment authority is granted. |
| Phase 1 business activation remains separate: Learning/Crew HTTP and domain authorities deny; Dispute deny-all security and `DisputeHttpAuthority` remain intact. | Reviewed identity/delegation/session/assignment/MFA and disclosure contracts, Member 3 Payment/Notification coordination, media/evidence delivery, provisioning/TLS and joint live acceptance. #308/#311 do not unlock JNP-CANCEL-01 or any normal/production gate. |

Documentation-only reconciliation: no tests/services/migrations were executed,
no infrastructure/runtime configuration changed and no activation is authorized.

## PR #311 review fix - withdrawal precedence

Authorized HIDDEN/DELETED snapshots now purge cached artifacts and advance the
non-decreasing source/deletion fence before stale-work classification. Seven new
PostgreSQL cases cover embedding/sentiment withdrawal, higher fences, replay and
ordinary stale-visible preservation. Full ML638 and consumer PostgreSQL/pgvector/
Kafka24 passed; scoped typecheck/lint/format and diff checks passed. Normal runtime
and Phase 2 gates remain disabled; live contracts/data limitations below unchanged.

## Phase 2 consumer foundation - 12 December 2026

Merged in #311 at `1ccd788033371564b5d19388e0a20c9a0ffb8913` (final head
`f1ff9eba0d1588f967bbfd1b7d42ece782252475`), based on `9be12fc` with #305-#310.
The implementation used isolated branch `feat/member4-kafka-consumers-and-wiring`.
[Consumer implementation/contracts](../../ml-service/CONSUMERS.md) and
[observed verification](../../ml-service/CONSUMER-VERIFICATION.md).

- Implemented: reference-only strict event validation, immutable producer/event
  replay identity, commit-before-Kafka-ACK inbox, leased background processing,
  owner/revision/tombstone-fenced atomic PostgreSQL/pgvector upserts, bounded SQL
  waits and locally rechecked immutable service/grant authority. No peer DB writes.
- Reused: pinned multilingual E5-small, job quality, private-review sentiment/risk,
  completed-window activity heuristics and approved-source-bound received-pay
  baseline. Missing approved pay data abstains; missing risk inputs stay unknown.
- Observed: ML638 (607 existing +31 new); consumer24 restricted PostgreSQL/Kafka/
  pinned-model integration; Learning49; Crew44; Dispute111 unit/security/controller
  +94 PostgreSQL. Node builds/types/lint, Dispute package, Python scoped types/lint/
  syntax and dependency consistency passed. Fixtures are synthetic, not accuracy.
- Still blocked: reviewed Job/Worker update/source contracts; Member 3 review ML-use,
  visibility and publication policy; authoritative activity windows; approved real
  received-pay evidence; broker topic/ACL/schema approval; measured runtime capacity,
  authority/restore/retention and Phase 2 activation sign-off. No new HTTP exposure.
- `DOMAIN_ATTACHMENT_READY=False`; default-denying providers and normal startup
  unchanged. JNP #304 and other production gates unchanged. New candidate schema
  is a review proposal only, not accepted producer/topic registration.
- Real-data performance is unvalidated. Prior private payment exploration produced
  no estimate or accuracy metric; historical received pay is not guaranteed future
  pay, advertised salary, publisher budget or net earnings. No financial execution,
  worker availability/eligibility or access permission is granted.

## Phase 1 mounted HTTP foundation — 11 December 2026

Merged in #308 at `ab46cd09d81225318d44182cdf422135e069096c`; implementation branch `feat/member4-live-infra-and-domain-wiring` was based on #304/#305 main `e274f19`. [Route/event handoff](../api/member4-phase1-http-v1.md) and [verification](../api/member4-phase1-verification.md).

Learning/Crew executable Nest controllers reuse existing PostgreSQL persistence and strict Zod commands; Dispute persistence controller reuses existing lifecycle/read services with bounded exact DTO fields and precision-safe versions. Normal HTTP/domain authorities and Dispute security remain default-denying. Tests with explicit synthetic authorities do not enable production access. Kafka schema candidates remain unaccepted/unpublished; no new topics or financial dispatch. Shared pgvector/ML evidence is documented without claiming new deployment or real-world accuracy. Binary media/evidence routes, reviewed Member 2 identity/delegation/assignment/MFA and Member 1 BFF disclosure, Member 3 delivery contracts, production provisioning/TLS remain dependencies. JNP #304 gates unchanged.

Observed final local verification: Learning49, Crew44, Dispute111 unit/security/controller +94 PostgreSQL integration, ML607; builds/typechecks/new HTTP lint and dependency checks passed. Docker/pgvector/shared live acceptance not executed. Details and failed-attempt corrections are recorded in the linked verification evidence.

## Current attachment audit — 11 December 2026

Merged #303 verified at `88401ebe0af615fc849206ff32a3e44d26505cd8`; 11 exact-head hosted checks passed, no formal review evidence inferred. Current implementation/evidence: [ATTACHMENT-AUDIT.md](../../infrastructure/experiments/jnp-cancel-01/ATTACHMENT-AUDIT.md).

- Fixed BFF remaining-budget checks after pool waits and per-query/native COMMIT bounds; retained native capacity until settlement.
- Fixed restore-transition stale-counter bypass and terminal evidence NULL/empty acceptance using additive fixture SQL 005.
- Added initialized owned-disposable attachment readiness, separate from activation. Normal/production/unconfigured gates stay denied; no environment activated.
- Observed: unit47, dependency11, restricted PostgreSQL12, combined19, persistence15, listing-journal6, Marketplace46, BFF135, admission UI29, listing25, Auth/BFF/TLS25, Auth884, HTTP86, browser16 passed; builds/typechecks/lint passed. Counts overlap coverage and must not be summed.
- Prepared serial five-flow total228–522ms is fixture evidence only. Two cold-start positive-case failures and one provisioning failure are recorded; cold timing is not accepted.
- Remaining: joint interface review, protected independent restore/settlement authority, provisioning/runtime grants, TLS/ingress and nested timing/aggregate capacity, trusted remote receipt context and private quarantine/no-write/duplicate recovery. Keep final PR Draft; no production or long-lived environment unlock.
- Member 4 offline/ML completion and real-data validation limitations remain unchanged. Synthetic tests establish no real-world accuracy or payment estimate; payment/other live contracts remain separately gated.

# Member 4 remaining work

## Current #303 update after merged #300/#302

Feature-only rebase onto `3683fc2`; current evidence and exact remaining gates:
[JOINT-WIRING.md](../../infrastructure/experiments/jnp-cancel-01/JOINT-WIRING.md).

| Area | Current verified implementation | Remaining dependency |
|---|---|---|
| Auth journal/receipt | #302 awaited exports + actual #297 PostgreSQL store, atomic Auth receipt; former SQLite blocker resolved | Protected settlement/restore authority and reviewed provisioning |
| BFF custody | Awaited persistence, local synchronous checks, same-transaction receipt; 18 PostgreSQL-only combined cases | Member 1 review of additive contract, private quarantine recovery |
| Listing journal | Separate listing namespace, dual receipts, leased recovery; 5 real cases | Real issuer/session/CSRF custody, no-write/duplicate recovery, trusted remote context |
| Deployment | All domain/normal gates deny | Measured deadlines/margins/aggregate capacity, joint environment verification, final scoped audit and explicit unlock |

Observed regressions: experiment 42 unit / 11 dependency; 12 older PostgreSQL,
13 persistence, 46 Marketplace; BFF 132, listing HTTP 25, TLS joint 25;
Auth 884 unit / 86 HTTP. Builds/typechecks/lint/diff checks passed. Legacy SQLite
fixtures remain separate regression tests, never a combined-flow fallback.
All earlier rows below describe historical revisions; the synchronous Auth export
dependency was resolved by #302. No live integration or audit acceptance claimed.

## Current joint wiring — 10 December 2026

#300 `f4f4079` is supported as a default-denying contract foundation. The isolated
Member 4 branch adds real PostgreSQL listing journal/codec, local snapshot authority,
atomic Marketplace stage receipts and positive dual-receipt reconciliation.
Exact evidence/limitations: [JOINT-WIRING.md](../../infrastructure/experiments/jnp-cancel-01/JOINT-WIRING.md).

| Dependency | Current evidence | Still needed |
|---|---|---|
| Listing persistence | 5 new real SQL/BFF/Marketplace cases; 39 unit + 11 dependency | Reviewed no-write/duplicate recovery, real listing issuer/session/custody and transport |
| Shared Auth pool | 10 real Auth/BFF factory cases, including cleanup/revocation | Member 2 awaitable durable Auth lifecycle; settlement remains SQLite fixture |
| Receipt recovery | Exact BFF and distinct Marketplace receipt IDs; leased original-root recovery | Protected settlement oracle, live atomic writer handoff and local quarantined-capacity recovery |
| Restore/deployment | Normal gates deny, candidate additive DDL only | Independent rollback-protected authority/operator, approved migration/grant rollout |
| Timing/capacity | Real clocks/HTTPS; shared Auth pool counted once | Measured settlement margin, phase/ingress bounds, full replica-wide inventory |

Observed additional regressions: 12 PostgreSQL + 13 persistence + 46 Marketplace;
BFF 127, listing HTTP/PostgreSQL 25, Auth/BFF/TLS 25, Auth 879 unit + 86 HTTP.
Build/typecheck/lint checks passed. This is not full live attachment or readiness
for an unlock; finish these contracts and joint verification before final scoped
security review and explicit environment authorization. No audit started here.

## Latest isolated domain-persistence increment - 9 December 2026

Baseline is now main `133b73c8ee19548ec35ef81beb0f0622d45c04db` (merged #293/#294/#295).
Implementation is local in `feat/member4-jnp-cancel-01-domain-persistence`; normal
runtime and `domainAttachmentReady` remain default-denying/false.

| Area | Implemented and observed evidence | Remaining acceptance/dependency |
|---|---|---|
| Durable fence/recovery | Async PostgreSQL store with control-first transaction ordering, immutable ownership/results, retained unknown outcomes, unique unresolved-business guard, caller-scoped operator idempotency, DB-clock leased workers and no replacement mutations. | Jointly reviewed async entry/settlement attachment into Members 1/2's currently synchronous lifecycle ports. |
| Real clocks/transport | System monotonic/wall clocks and existing native HTTPS wire adapter; explicit runtime default-deny. | Real approved signer/current authority, distributed receiver correlation and transport/deadline measurements; no live route/config enabled. |
| Reconciliation source | Positive exact receipt lookup, missing outcome remains pending/manual-review without releasing capacity. Real process-exit and lost-ACK recovery tested over PostgreSQL. | Members 1/2 must approve and write per-ticket receipts in the same real business transaction; current receipt table is a test-only contract proposal. |
| Verification | 37 unit, 11 dependency, 12 existing PostgreSQL, 10 existing combined and 13 new persistence/transport tests passed; Auth 879 unit/86 HTTP and BFF 85, build/typecheck/lint passed. | Synthetic independent policy/receipt writers and one owned test cluster do not establish protected production restore authority or live end-to-end acceptance. |

Exact components and isolation/remaining decisions:
[DOMAIN-PERSISTENCE.md](../../infrastructure/experiments/jnp-cancel-01/DOMAIN-PERSISTENCE.md).
No stashes or unrelated worktrees were removed; merged wiring worktree is retained
because it contains ignored dependency data. Earlier tracker rows below are historical.

Evidence reconciled on 4 December 2026 against main 88a0258 (PR #199). The outbox worker milestone builds
on `c37fb8d` (merged PR #121). Member 4 owns ML, Dispute and shared platform
delivery. See the [delivery checklist](member4-checklist.md) for the detailed
historical requirements and evidence. The milestones below retain the required
scope from the [platform architecture](../architecture/member4-platform.md)
and [unified architecture](../architecture/unified-architecture.md).

## Dispute

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Week 1 · Durable internal core | Implemented with historical local verification. Flyway V1–V4, open case, start review, atomic history and events, replay storage, separate authorization callbacks, review authorization after lock wait, and summary reads. Candidate principal scope exists. | Retain the invariants in regression checks. Review stable scope derivation, HTTP keys, result retention, and recovery before live use. |
| P0 · Week 1 · Isolated outbox worker | Implemented and verified locally on 3 December 2026. The eight targeted tests passed, followed by 96 ordinary and 69 PostgreSQL regression tests. Runtime permissions and JAR packaging passed. Merged in [PR #127](https://github.com/isuru6106/GigzLK/pull/127) at `7251158c3cbd87d1a2f111012b545ba5d1066f5d`. | Hosted [build and smoke](https://github.com/isuru6106/GigzLK/actions/runs/47059365047/job/144090667187) and [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47059365000/job/144090667002) passed on `c83006587cca0247c8dae1b8c150dec1392ae030`. Live adapter and consumer policy remain pending. |
| P0 · Weeks 1–3 · Identity, policy and exposure | Internal authorization boundaries are implemented and tested. Live identity, policy and exposure are blocked by reviewed upstream contracts tracked in Issue #98. Defaults deny unavailable authority. | Review service identity, audience/permissions, delegated session validity, assignment membership/state/revision, admin permission/MFA, and freshness/revocation races with Auth and assignment owners. Verify exact read/replay disclosure, participant/admin allowlists and action permissions. Enable HTTP only after contract and negative-path checks pass. |
| P0 · Weeks 2–3 · Remaining case lifecycle | Open, start-review and summary are implemented. V5 adds private storage and same-case checks for response requests and responses. V1–V5 applied on isolated PostgreSQL 17. All 74 persistence tests, 96 ordinary tests, runtime permission checks and JAR packaging passed. [PR #147](https://github.com/isuru6106/GigzLK/pull/147) merged at `864a013` after hosted [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47123103398/job/144312068642) and [service smoke](https://github.com/isuru6106/GigzLK/actions/runs/47123103448/job/144312068417) passed. PR #202 delivered requestResponse and V6. [PR #203](https://github.com/isuru6106/GigzLK/pull/203) merged respond, resolve, withdraw, close and bounded assignment-list/history reads with V7 at `fba1636`. | Live policy acceptance, reopen rules and frontend disclosure remain pending. |
| P0 · Weeks 2–3 · Financial coordination | Blocked by reviewed Payment contract. Only a proposal exists. | Member 3 owns financial authority and holds. Verify idempotent coordination, unknown-outcome reconciliation and independent payment-release authority. |
| P0 · Weeks 2–3 · Events and notifications | Internal event storage/tracking and worker exist. Live adapter, Notification delivery and production recovery remain blocked. | Review event vocabulary, wire schema, topic, broker permissions, retention, consumer deduplication and version-gap recovery. Test restart around acknowledgement, quarantine, replay and recipient privacy. |
| P1 · Week 3 · Evidence, UI and operations | Evidence upload disabled. Participant/Admin interactions and live Dispute deployment unverified. | Review storage, scanning, authorization and retention. Work with Member 1 on list, detail, history, action, conflict and unavailable flows. Verify database provisioning, recovery, monitoring and complete authorized workflow. |

## AI/ML

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Explainable matching | Implemented in FastAPI rules-v1. The tracked ML suite passed 531 tests locally on 3 December 2026, with historical CI evidence. | Preserve unknown versus explicit zero, warnings and explanations during integration. Score denotes suitability. The live caller and disclosure contract needs review. |
| P0 · Weeks 1–3 · Semantic search and recommendations | Synthetic pgvector, bidirectional assessment, visibility/revision checks, race tests, relevance reports, optional mismatch filters and frontend mocks implemented. Offline no-match reporting added. All 533 tracked ML tests passed locally. The offline v2 run returned results on 2 of 2 no-match queries for both methods. [PR #130](https://github.com/isuru6106/GigzLK/pull/130) merged at `129ac46`. Hosted [test/build](https://github.com/isuru6106/GigzLK/actions/runs/47065253321/job/144110483400) and [vector checks](https://github.com/isuru6106/GigzLK/actions/runs/47065253313/job/144110484174) passed. Offline score floors are available for controlled comparisons. All 537 tracked ML tests passed locally. In the offline v2 run, a 1.0 floor removed results for both no-match queries and all eight queries with judged matches for both methods. [PR #135](https://github.com/isuru6106/GigzLK/pull/135) merged at `2b1ab5c`. The hosted [ML build](https://github.com/isuru6106/GigzLK/actions/runs/47067570771/job/144118401623) and [vector database checks](https://github.com/isuru6106/GigzLK/actions/runs/47067570883/job/144118402146) passed on `87f2a9f`. The offline recommendation decision now reuses assessment and mismatch filters. Live API, ranking policy and ingestion blocked. | Review English/Sinhala judgments independently, add held-out/no-match cases, validate model license/resources and Linux lock, agree ranking, filters, abstention and budgets. Review live IDs, revisions, pagination and freshness. Verify live authorization and disclosure with source owners and Member 1. Member 3 coordinates emergency replacement, while Member 4 retrieves candidates subject to authoritative checks and acceptance. |
| P0 · Weeks 1–3 · Pay data and estimation | Survey import, private review, dataset preparation, policy export and offline received-pay baseline have historical evidence. Production target, independently reviewed data and live estimation blocked. | Resolve provenance, permissible use, categories, retention/deletion and pay-hours interpretation. Collect approved independent records. Separate advertised budget and received-pay labels. Evaluate grouped/time-held-out baselines and regression, subgroup error and range coverage. Define unsupported cases, uncertainty and serving contract before publisher/worker integration. |
| P1 · Weeks 2–3 · Model and source operations | Synthetic source updates/publication checks and #311's disabled durable Kafka inbox, leased processing, fenced upserts and withdrawal recovery are implemented. Real Job/Worker/Review source bindings, initial snapshots/rebuild/switch and production model operation remain pending. | Preserve #311 duplicate/late/stale/withdrawal/lease regressions. Review authoritative source adapters, bulk snapshots/index recovery and the current activation gates above; validate real data, model quality, promotion, drift and rollback before live operation. |
| P1 · Weeks 2–3 · Handbook AI features | Isolated job quality, English review sentiment/themes, fake-review signals and activity risk heuristics implemented. The tracked suite passed 556 tests, including 19 new synthetic cases. Dependency integrity and app creation passed. Local Docker engine was unavailable. | The weekly demand baseline and chronological comparison are implemented offline. Obtain approved point-in-time posting history before measuring real-world performance. Review language coverage, source contracts and threshold calibration before live review use. Structured drafting, admin reporting, optional hiring-likelihood and churn remain outside this plan. |

## Platform engineering

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Local runtime and CI | Shared Compose has PostgreSQL, Redis, Kafka and ML. Auth and Dispute have Dockerfiles. Auth/vector overlays and isolated Dispute/Gateway test stacks exist. Service and vector workflows are tracked. A shared Compose configuration check renders all base profiles with synthetic values and guards loopback-only host bindings. Three validator tests and the four-service render passed locally with Compose v5.4.0. [PR #138](https://github.com/isuru6106/GigzLK/pull/138) merged at `245573a` after its [hosted check](https://github.com/isuru6106/GigzLK/actions/runs/47069952538/job/144126504931) passed. Runtime smoke coverage adds fresh PostgreSQL, Redis and Kafka checks. Bash syntax, three validator tests and the updated Compose render passed locally. Local Docker engine returned HTTP 500. [PR #141](https://github.com/isuru6106/GigzLK/pull/141) merged at `663808f`; hosted [runtime smoke](https://github.com/isuru6106/GigzLK/actions/runs/47072602720/job/144135570684) and [ML test/build](https://github.com/isuru6106/GigzLK/actions/runs/47072602581/job/144135569346) passed. The report-only ML image scan merged in [PR #144](https://github.com/isuru6106/GigzLK/pull/144) at `b38b7e7`. Its hosted baseline reported 36 high and 2 critical OS findings plus 5 high Python package findings. The follow-up changes the ML image to Debian 13 to address the SQLite and zlib reports and adds an image startup smoke test. [PR #145](https://github.com/isuru6106/GigzLK/pull/145) merged at `b61e793`. The [hosted ML job](https://github.com/isuru6106/GigzLK/actions/runs/47117430388/job/144292064958) passed 537 tests, image smoke, and scan. The two targeted findings cleared and the report showed no critical findings, 54 high OS findings and 5 high Python findings. This follow-up upgrades the fixable OS package `libzstd1` and removes the build-time pip installer and its bundled libraries from the final image. [PR #146](https://github.com/isuru6106/GigzLK/pull/146) merged at `1229757`; hosted ML and vector checks passed on `e29e241`. The scan reported 53 high OS findings, zero high Python findings and zero critical findings. Dispute image scanning merged in [PR #159](https://github.com/isuru6106/GigzLK/pull/159) at `97d571f`. Hosted build, smoke, scan and persistence passed. The Dispute baseline reported zero high or critical Ubuntu or JAR findings. Auth CI now adds the same report-only scan, covering the third repository-built runtime image. | Current CI, security-scan, runbook and platform infrastructure phase finished through #199. Further work in this category is outside the current plan. Preserve missing containers, source scanning, vulnerability remediation and live startup/permission acceptance as unfinished requirements. |
| P0 · Weeks 2–3 · Auth, gateway and BFF | Gateway config/test fixtures and Auth contracts exist. Live cross-service acceptance pending. | Review login-attempt recovery and key/storage ownership. Verify approved JWKS and private routes, TLS, filtered headers, no-store, no automatic login retries, replay/permission failures, rotation and emergency recovery against real Auth with its owners. |
| P0 · Weeks 2–3 · Registry and deployment | Complete shared staging and final deployment unverified. | Outside the current work plan. Preserve registry publication, Kubernetes configuration, probes, resources, migration/restore/rollback and deployment requirements. Approved staging and deployment authorization remain dependencies. |
| P1 · Weeks 2–3 · Observability and final delivery | Service health foundations exist. The Dispute outbox worker now counts returned delivery and bookkeeping outcomes in the internal Micrometer registry. All 74 PostgreSQL integration tests and runtime permission checks passed locally. [PR #154](https://github.com/isuru6106/GigzLK/pull/154) merged at `14c6597` and both hosted checks passed. A read-only outbox snapshot counts unpublished states and returns the oldest unpublished timestamp. [PR #155](https://github.com/isuru6106/GigzLK/pull/155) merged at `b75dc1b` after hosted [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47138051802/job/144365512665) and [service smoke](https://github.com/isuru6106/GigzLK/actions/runs/47138051787/job/144365513878) passed. The scale check exercises 6,000 and 60,000 synthetic events. Local PostgreSQL medians were 16.5 ms and 100.8 ms across seven calls per size. All 77 PostgreSQL tests and runtime permission checks passed. [PR #157](https://github.com/isuru6106/GigzLK/pull/157) merged at `48dc2e2` after both hosted checks passed. The concurrency check exercises a read while an uncommitted lease update holds the publication row lock. All 78 local persistence tests and permission checks passed. [PR #158](https://github.com/isuru6106/GigzLK/pull/158) merged at `c12f719` after both hosted checks passed. Exporter, Grafana, alerts and end-to-end delivery remain unverified. | Further observability/platform implementation is outside the current work plan. Preserve dashboards, alerts, redaction, failure/load testing and authorized end-to-end delivery as unfinished. Retain final demo, dataset/model documentation and contribution requirements. |

## Current implementation sequence

The current plan was set on 4 December 2026. The delivery target remains
23 December 2026. Completion depends on implementation and verification.

1. Internal Dispute lifecycle merged in PR #203.
2. Offline job quality, review analysis, fake-review and activity risk heuristics
   merged in PR #204. Root main was fast-forwarded to
   `2137da05bd7b7eb6c74c1876952288d560b5a644`.
3. Weekly demand forecasting and offline job recommendations merged in PR
   #205. Root main was fast-forwarded to `0169485351a451f40e4affdf6747bdbe42f253f9`.
4. Offline payment suggestions and chronological evaluation implemented.

### Offline payment suggestions

The source-bound workflow returns an advisory category median for historical
received pay in LKR per actual hour, with source provenance and abstention.
Evaluation uses a frozen chronological split with submission availability
and duplicate checks. It compares the category and global medians on the
same supported holdout observations.

All 600 tracked ML tests passed, including 20 new synthetic cases. Dependency
integrity passed. The private source-bound survey run at cutoff 2026-11-01
yielded zero training records, zero holdout records and nine late training
candidates. The workflow abstained and produced no accuracy metrics.
There are zero production-approved records. Independent respondents and
employers, representative coverage, calibrated ranges and live approval
remain unresolved. Financial execution remains with Member 3.

### Demand and recommendations milestone

The forecast uses four closed Monday-start weeks to estimate one week of
first job publications per category and location. Missing observations cause
abstention. Chronological evaluation compares trailing mean and last-week
MAE on identical observed targets. Approved point-in-time job history with
coverage and stable taxonomy is pending.

The recommendation decision consumes existing synthetic vector results and
matching assessments. It applies known mismatch filters and independent
relevance and suitability floors, and distinguishes empty, incomplete and
no-match outcomes. Live source revisions, visibility, eligibility, ranking
acceptance and API contracts remain pending.

Local verification passed all 580 tracked tests (24 new synthetic cases)
and dependency integrity. The vector database check includes an end-to-end
synthetic retrieval-to-selection assertion. The synthetic evidence covers
behavior only.

The CI, security-scan, runbook and platform infrastructure phase is finished
for this work plan through PR #199. Further work in that phase is outside
the current plan. Live integration, staging, security remediation and the
preserved additional AI requirements retain their unfinished statuses.

Status terms used in this tracker:

- **Implemented and verified** means code and bounded local or hosted evidence
  support the stated internal, synthetic or disposable-runtime behavior.
- **Implemented, verification pending** means the implementation exists but
  required acceptance evidence is missing, such as real Auth/gateway
  composition and prototype model resource/language acceptance.
- **Not implemented** covers unfinished live features and separate pay targets
  such as advertised pay and publisher budgets.
- **Blocked by a dependency** covers live identity, assignment, financial,
  notification, frontend and source contracts, approved data and staging access.
- **Outside the current work plan** preserves unfinished platform,
  structured-drafting and admin-reporting requirements without scheduling
  new implementation in this phase.

See the [checklist evidence reconciliation](member4-checklist.md#evidence-reconciliation-through-pr-199)
for PRs, merge commits, tested heads and hosted results. Historical local
test counts remain attributed to their milestone. This documentation update
executes no application tests and establishes no live integration.

## Decisions to take to cross-member review

- Auth and assignment owners. Confirm which identity and session assertions
  bind the caller to an operation, how assignment revisions are checked,
  and how mutations and saved-result disclosure handle a revocation that
  races with a commit. Confirm admin MFA freshness and permission scope.
- Dispute and frontend owners. Approve the eligibility and response deadline
  rules, participant/admin field allowlists, and the conditions for withdrawal,
  closure and reopening. Decide how version conflicts are shown in each view.
- Member 3 and Notification owners. Confirm which Payment hold outcomes can
  be displayed and how pending or unknown results are reconciled. Establish
  who resolves recipients and what details can leave the Dispute boundary.
- Platform and event consumers. Agree topic access, delivery timeout, stable
  event-ID deduplication, per-case version gaps, retention and the operator
  action after repeated failures. Test recovery around broker acknowledgement.
- ML source and frontend owners. Agree the canonical identifiers, revisions,
  visibility checks and ranking/empty-result policy. Review what data can be
  collected and the separate user-facing pay targets before live serving.

## Internal lifecycle implementation after PR #202

Root main was fast-forwarded to 3d1a4ae67a157f968656c794ec6b0650b9d47f6e,
the verified merge of PR #202. That milestone completed requestResponse,
recipient authorization, durable replay and the V6 transition to
AWAITING_RESPONSE. Its hosted checks passed 101 ordinary and 83 PostgreSQL
tests, plus runtime permissions.
[PR #202 evidence](https://github.com/isuru6106/GigzLK/pull/202)

Root main was fast-forwarded to the PR #203 merge at
`fba1636a421f5976967f3f3de3a7f8826d0e73fb`.
The merge adds respond, resolve, withdraw, close and bounded
assignment-scoped list/history reads. V7 adds immutable decisions and
withdrawal/closure rationale storage, extends lifecycle constraints, and
grants the response access needed by the internal operations. Applied
migrations remain unchanged. Hosted verification passed on code commit 377e7d3.

The implementation follows the existing proposed transition table. Opaque
outcome codes are bounded to 100 code points. Reopening, deadlines,
active-case uniqueness, live identity/permissions, financial execution,
Notification and evidence integrations remain pending. Business routes
remain disabled. The default authorization adapters report unavailable.

Live Dispute dependencies remain tracked in #98.

Verification for PR #203 passed on code commit 377e7d3. Local Maven verify
passed 105 ordinary tests and packaged the JAR. Hosted persistence passed
92 PostgreSQL tests with zero failures, errors or skips, and runtime permission
checks. Hosted service build and container smoke passed.
[Persistence](https://github.com/isuru6106/GigzLK/actions/runs/47375032343/job/145187755139),
[service](https://github.com/isuru6106/GigzLK/actions/runs/47375032387/job/145187755518)

## Session handover

PR #199 is verified merged at 88a02585fe17cf2bb6051ba5acab725bd83046dd.
Local main was safely fast-forwarded to that baseline in a separate worktree.
The original outbox-worker checkout, its unfinished import cleanups,
uncommitted tracker changes and unrelated ML evaluation report are preserved.

Earlier recovery history remains relevant. PR #184 merged at 7d0a24d,
verifying transactional restore conflict rollback in the disposable
PostgreSQL check. PR #186 merged at 4bcf528 and documented that rehearsal.
Approved staging access and a recovery target remain pending.
[PostgreSQL recovery rehearsal](../deployment/postgres-recovery.md)

The old handover scheduled another runtime check after #186. That phase has
finished under the current plan. Merged milestones #190, #191, #192, #193
and #196 cover packaged startup, database recovery, runtime restart, outage
liveness and invalid migration credentials. The combined hosted persistence
job passed on ba55a99. PR #195 records the recovery runbook.
[Dispute persistence evidence](https://github.com/isuru6106/GigzLK/actions/runs/47362230696/job/145142550861)

PR #198 merged at 11de304 and #199 at 88a0258. All three shared-image jobs
passed on e2f7061, including JSON reports, finding/fixed-version summaries and
14-day artifact uploads. Report-only success records scanner execution.
Vulnerability remediation and production safety remain unverified.
[Shared image report evidence](https://github.com/isuru6106/GigzLK/actions/runs/47364052685)

Material status corrections record internal replay authorization and outbox
tracking/worker behavior as implemented, and separate V5 private response
storage from unimplemented response operations. Internal domain logic and
offline baselines are unblocked. External contracts remain live integration
dependencies. Related to #98, which remains open.

This PR changes only the two progress documents. Wait for the user's merge
confirmation before starting the next code milestone. The next milestone
is internal Dispute lifecycle, followed by the five isolated offline ML
baselines. Do not start further CI, scan, runbook or platform work.

## Review after PR #207

PR #207 merged at 5f57667668d4e2097e36fb19216327e02fd0cb48.
Root main was fast-forwarded to 87a14f61af52b5e077f1dbd067905add68b3bc05.

| Status | Verified scope or remaining requirement |
| --- | --- |
| Implemented internal/offline | Dispute lifecycle and bounded list/history, job quality findings, English sentiment/themes, explainable review/risk signals, weekly forecast and chronological comparison, synthetic job recommendations, received-pay suggestions and holdout. Historical Dispute evidence remains scoped to PR #203. |
| Concrete gap fixed | Large finite payment rates could overflow the median midpoint. Shared Decimal midpoint calculation keeps the category/global baseline and suggestions finite. A synthetic end-to-end holdout regression covers serialization and error metrics. |
| Real-data validation | Language and threshold calibration, representative job relevance judgments, point-in-time demand coverage, and independent approved payment samples remain pending. The private payment run produced no estimate or accuracy metric, with 0 train, 0 holdout and 9 late records. |
| External dependencies | Reviewed identity, assignment, visibility, eligibility, disclosure, source freshness and API contracts, event/notification and Payment coordination remain open. Member 3 retains financial authority. |
| Next decision | Agree approved data collection and reviewed live contracts before live implementation. Structured drafting, admin reporting and optional analytics require new scope authorization. |

The tracked ML suite passed 601 tests and dependency integrity passed.
Synthetic fixtures establish behavior only. This review adds no live exposure.
Both stashes, 40 existing worktrees and the unrelated evaluation report are preserved.

## Offline demand trend milestone

Baseline eaaa788 (PR #254). The handbook's demand-trend output was absent
from the existing point forecast. The offline response now compares the mean
of the latest four closed weeks with the preceding four closed weeks and
returns rising, falling, stable or unknown, plus the prior mean and absolute
change in postings per week. No percentage or confidence interval is inferred.
Missing comparison periods preserve a valid forecast with unknown trend;
missing recent periods preserve forecast abstention. Six synthetic regression
cases cover increase, decrease, zero, incomplete comparison and recent gaps.

Verification: 21 targeted demand tests and 607 tracked ML tests passed.
Dependency integrity passed. These results establish deterministic behavior,
not real-world forecast accuracy. Point-in-time posting coverage and taxonomy,
live source contracts and trend presentation acceptance remain pending.

Current Payment evidence supersedes the historical holdActive-only blocker:
PAY-14.F1 merged in #249 and adds isolated owned holds/operation recovery,
preserving legacy restrictions and default-denying authority. Member 3 owns
that code. Dispute financial dispatch still needs reviewed authority, binding,
reference issuance and recovery semantics. No Payment logic changed here.

Root tracker edits, stashes, existing worktrees and unrelated reports remain
preserved outside this isolated milestone worktree.

## Newly authorized Learning and Crew Dispatch scope

The user authorized two new Member 4 product services on 7 December 2026:
Micro-Learning, Skill Assessments & Badges (services/learning) and Multi-Worker
Crew & Bulk Shift Dispatch (planned services/crew-dispatch). Cross-member
ownership boundaries remain proposed pending confirmation.

Learning owns content, enrolment/progress, objective assessment attempts and
badge evidence. Auth owns identity/session validity and User owns profiles.
No badge-to-profile mutation or hiring eligibility is authorized.

Crew Dispatch will own local staffing requests/slots, consent-based crews,
invitation batches and assignment coordination. Operations retains schedules,
attendance, conflicts and Emergency Replacement; Application/Contract retains
offers, acceptance and assignments; Member 3 retains Payment and Notification.
ML ranking stays advisory. Crew acceptance must not imply assignment.

Milestone sequence:
1. Learning persistent draft/edit/publish/archive catalog, implemented here.
2. Enrolment/progress/prerequisites and immutable assessment versions with
   server-side single-choice grading and attempt limits, planned.
3. Idempotent badge awards, expiry/revocation and authorized summaries, planned.
4. Crew requests/slots/invitations and local capacity, planned after Learning review.
5. Durable uncertain assignment coordination and explicit reconciliation, planned.

The first Learning slice atomically saves course transitions, immutable lesson
publication snapshots, trusted-caller idempotency results and audit. Normal
Nest module wiring denies authority. No business routes or live adapters exist.
Assessment, badge, learner completion, crew and external acceptance are not
implemented by this milestone. Shared deployment/CI wiring remains separate.
See services/learning/README.md for actual interface and test prerequisites.

Local verification for the catalog milestone used Node 24.15.0, npm 11.12.1,
TypeScript build and a fresh loopback-only PostgreSQL 17 cluster. All 10
reported tests passed (8 PostgreSQL subtests, their parent, and one standalone
validation/storage-failure test), with zero failures/skips. Synthetic allowing
authority appears only in tests. Hosted verification is not established.
The isolated test cluster was stopped after verification. No shared runtime,
CI, schema or routing changes were made.

## Version-bound enrolment and self-reported progress

PR #268 merged at 8f23b642e10a094d0f68bb974fd62eb8917720ba.
This follow-up splits the planned progress/assessment milestone into a smaller
reviewable increment: enrolment and lesson acknowledgements now persist against
the exact published course revision. Learner identity is derived through a
default-denying authority. Client learner IDs, scores and completion flags are
rejected. Complete acknowledgement returns SELF_REPORTED_COMPLETE, not watched
content, an assessment pass, badge or qualification.

An additive V2 migration stores enrolment, progress operation results and audit.
Caller-scoped keys bind the exact learner and request. Course shared locks
serialize with archival; enrolment row locks and optimistic revisions serialize
acknowledgements. Archived courses reject new enrolment/progress mutations while
authorized original retries retain their historical outcome. Unknown commit
outcomes require the same operation identity.

Local build and all 19 reported Node tests passed with PostgreSQL 17, including
8 new progress subtests and their parent. Tests use synthetic authorities,
unique disposable schemas and real transaction/concurrency behavior. The
isolated database server was stopped afterward. Hosted verification is pending
shared service wiring, which remains outside this milestone.

Prerequisites and assessment version/grading/retake policy remain planned next,
then idempotent badges and Crew Dispatch. Live learner identity/session grants,
disclosure policy and external profile/eligibility mapping remain unagreed.

## Immutable assessment versions and objective grading

PR #269 verified merged at 67383021eea54664fae33c1b04e9b2bbdf22ad28.
This milestone adds immutable published single-choice question-bank versions
bound to a published course revision. Definitions configure a 1-100 pass
percentage, 1-10 lifetime starts per learner/version, optional exact-course
self-reported acknowledgements and up to 10 exact-version prior-pass requirements.
Publication requires existing prerequisite versions; answer keys stay internal.

Learner-bound starts serialize through the enrolment row to enforce attempt
limits across concurrent callers. Attempts count when started; abandonment
consumes a slot. A new version has its own limit. A retake requires a new operation
identity and remaining quota. No timed reset or automatic retry is implied.
Server-side grading requires one valid option for every question and uses exact
integer threshold comparison. Attempts bind the original immutable definition,
and concurrent identical submissions recover one result. Existing started
attempts may finish after course archival; new starts require a published course.

The additive migration preserves published definitions, submitted attempt
evidence, operation results and audit. Normal module wiring remains denying.
No learner keys, client scores, live routes, badge/profile mutations or financial
actions are exposed. Course acknowledgements remain self-reported and quiz passes
establish no professional accreditation or verified practical skill.

Local TypeScript build and all 29 reported Learning tests passed with PostgreSQL
17 and synthetic authority (8 assessment database subtests plus their parent,
one grading unit test, and the existing 19 tests). Verification covers immutable
versions, threshold boundaries, prerequisites, quota races, identity/disclosure
denial, rollback and uncertain-commit recovery. Hosted Learning CI remains
unconfigured. Badge awards/expiry/revocation and Crew Dispatch remain next.

## Platform badges and course media

PR #271 verified merged at 3c6f53e9d0465c39cc38a30bf94026bdac0e6d9b.
Badge issuance now derives an immutable eligible assessment pass and the enrolled
course's self-reported lesson acknowledgements. A unique learner/assessment/
version achievement prevents duplicate awards across concurrent operations.
The provisional policy is quiz-pass-and-self-reported-course-v1, with 365-day
expiry. Revocation is irreversible with retained reason/audit; it never reissues
the achievement. Verification is authorized and returns a minimal non-public
summary without learner identity. No profile or hiring eligibility changes.

Lesson edits optionally accept canonical HTTPS videoUrl values, rejecting
non-HTTPS schemes, credentials, whitespace and backslashes. URLs are references;
the service does not fetch, play or prove watching videos.

Thumbnail uploads accept actual Uint8Array file bytes with exact allowed MIME,
a 2 MiB maximum and PNG/JPEG/WebP signature/container checks. This validates
signatures, not full image decoding or malware scanning. A typed S3/MinIO-compatible
adapter uses conditional immutable-key writes and optional object version IDs.
Image bytes stay outside PostgreSQL. Draft revisions and immutable publication
snapshots retain content hash, size, MIME and object reference. Upload/storage I/O
runs outside transactions, with authority/version rechecks before attachment.
Published-course retrieval verifies stored hash/size and rechecks disclosure.
Object storage and normal runtime authority deny by default.

An upload that succeeds before a failed/uncertain attachment may leave an orphan.
It is never automatically deleted because attachment may have committed.
Bucket immutability, lifecycle/reference inventory, configured client/credentials,
transport limits and live authorization require review before runtime exposure.
No shared bucket, route, CI or infrastructure change is included.

Build and PostgreSQL verification are recorded in the service README. Synthetic
authority and storage clients establish isolated behavior only, not real S3/MinIO
interoperability or live integration acceptance. Crew Dispatch remains subsequent
to reviewed Learning milestones.

Verification for badges/media: TypeScript build and all 40 reported tests passed
locally against isolated PostgreSQL 17, with zero failures/skips. The 11 additional
reported tests comprise URL/MIME/S3-adapter unit tests, 8 badge/media database
subtests and their parent. Coverage includes denied/default runtime behavior,
concurrent awards/uploads, metadata immutability, storage and integrity failure,
post-upload permission changes, rollback and lost badge commit acknowledgement.
Badge policy version is persisted with immutable evidence. The cluster was
stopped after testing. S3/MinIO transport was tested with a typed client double,
not a configured real bucket. Hosted Learning checks remain unconfigured.

## Crew Dispatch local staffing and invitations

PR #273 verified merged at 84ba40337cfe73171a298b14054ed34926604a27.
The first services/crew-dispatch milestone now implements persistent multi-role
staffing requests and invitation batches referencing Operations-owned shifts.
Role capacity and explicit worker consent are checked under request locks;
one worker cannot reserve multiple roles in a request. Acceptance records
ACCEPTED_PENDING_ASSIGNMENT with assignmentConfirmed=false. Partial summaries
distinguish reserved/unfilled capacity from authoritative assignments (zero).

Owner invitation cancellation, explicit expiry, decline and request cancellation
are implemented. Accepted reservations remain held and cannot be reallocated
by timeout/expiry/cancellation. Request cancellation refuses accepted work.
Operation results, audit and local mutations commit atomically under trusted
caller-scoped identities; identical authorized retries recover original results.
No assignment dispatch, schedule mutation, financial work or notification occurs.
Normal Nest wiring denies all authority.

Bounds are provisional: 10 roles, quantities 1-50, 100 recipients per batch,
1000 lifetime invitations per request, and up to seven-day invitation expiry.
Declined/expired recipients are not reinvited for the same role in this slice.
Crew grouping/consent and durable downstream reconciliation remain subsequent
milestones. Live shift/conflict, offers/acceptance/assignment lookup and cancellation
fencing require Member 2/3 contracts. Team boundaries remain proposed.

Local build and all 10 reported tests passed with isolated PostgreSQL 17:
8 database subtests, their parent, and validation/storage-failure unit coverage.
Tests cover capacity/cancellation races, partial fulfilment, caller/worker denial,
duplicate bindings, expiry, rollback and original-identity recovery after a
lost commit acknowledgement. Synthetic fixtures establish internal behavior only.
Hosted service checks/shared provisioning remain unconfigured dependencies.

## Crew grouping and explicit membership consent

PR #274 verified merged at 30bb034772104ca255e72c871a0afcb7b2ed5f98.
CrewGroups now persists leader-owned groups and member invitations. Only the
derived invited worker can join/decline or leave their joined membership.
Leaders may invite/remove members and archive groups with optimistic revisions,
but cannot consent for another worker. Creation does not silently join the leader.

INVITE_CREW selects only joined members from an active exact-revision crew owned
by the staffing owner. A shared crew lock protects snapshot selection against
membership changes; request locks continue to enforce local staffing capacity.
Snapshots retain crew ID/revision and selected worker references. Crew consent
does not reserve staffing or accept work. Each worker still responds to their
own staffing invitation. Leaving affects future batches without rewriting old
invitations or releasing accepted reservations.

Member changes, immutable operation outcomes and audit commit atomically.
Authorized historical retries remain distinct from new-action prerequisites.
The default Nest module installs denying authority for both staffing and groups.
No live grant, assignment handoff, profile change or notification is enabled.

Provisional policies: up to 100 lifetime member identities per crew, owner-only
member list, same-owner staffing selection, no leadership transfer or delegated
acceptance, and fresh invitation/self-consent to rejoin after decline/leave/removal.
Archival prevents new changes/selections and preserves historical membership.
These internal policies need live product/disclosure review before exposure.

Local TypeScript build and all 19 reported tests passed against isolated
PostgreSQL 17, including 8 new consent/snapshot subtests and their parent.
Coverage includes concurrent duplicates, identity denial, exact revisions,
join/removal race, rollback and uncertain-commit recovery. Fixtures are synthetic.
The isolated database was stopped. Hosted service verification is unconfigured.
Downstream assignment submission/confirmation/rejection/uncertainty and safe
cancellation/reallocation remain the next isolated coordination milestone and
live Member 2/3 contract dependencies.

## Crew assignment coordination evidence (2026-12-07)

PR #276 is merged at b0d893de0183 (crew consent/snapshots). This isolated
milestone starts from main 9d2354b and adds CrewAssignments in
services/crew-dispatch/src/assignments.ts, migration
003_assignment_coordination.sql and test/assignments.cjs.

Implemented internally: one immutable caller-scoped identity per accepted
reservation; atomic preparation/audit; persist-before-send; leased claims and
stale-result fencing; original-identity lookup after uncertainty; matching,
validated confirmation references; separate assigned/reserved summary counts.
Normal module authority and AssignmentTransport deny. No live route, worker,
external API, financial dispatch or Notification integration is enabled.

Observed verification: npm test built TypeScript and passed all 32 reported
Crew tests on isolated PostgreSQL 17, 0 failed/skipped. The 12 coordinator
subtests cover current denial, rollback, duplicate operations, malformed receipts,
lost submission and transaction acknowledgements, pending/rejected retention,
lease concurrency/stale outcomes, disclosure after recorded confirmation and
revision exhaustion. npm ci --ignore-scripts audited 37 packages and reported
0 vulnerabilities. Fixtures/receipts are synthetic. Database stopped afterward.
Hosted checks are reported separately in delivery, not assumed from local tests.

Boundaries: the typed transport is an internal candidate, not a reviewed Contract
API. The 60-second lease is provisional. Missing lookup remains uncertain;
rejection also retains capacity. Confirmation is a historical revision observation.
No automatic resend, identity expiry or cancellation/reallocation is implemented.
Live Members 2/3 authority, current eligibility/conflict checks, submit/lookup
identity/finality/retention/restore contracts remain required. Product routes and
notifications await those dependencies. Real-data ML validation remains open;
private payment exploration produced no estimate or accuracy metric.
Root tracker edits, unrelated report, both stashes and existing worktrees remain
preserved in the root checkout; only isolated milestone evidence is committed here.

## Crew batch-progress milestone (2026-12-07)

Verified PR #277 merged at 7190469ce741809506e0ec098acacffac2e99a9a.
This milestone starts from that main commit in an isolated feature worktree.
Assignment coordination is already complete internally; it was reused unchanged.

Implemented: services/crew-dispatch/src/progress.ts adds owner-only batch pages
(default 20, max 50, exclusive UUID cursor) and bounded recipient detail (max 100).
Counts distinguish invitation states and all assignment observations, including
accepted but NOT_PREPARED. Projections omit operation identities, raw snapshots
and receipt bodies. Shared request locks serialize reads with normal writers.
Current read and both batch/assignment disclosure checks are independent.
Normal CrewModule wiring denies. No HTTP route, migration or live call was added.

Observed verification: npm test builds TypeScript and passes all 41 reported
Crew tests on isolated PostgreSQL 17, 0 failed/skipped. Eight new progress
subtests plus their parent cover mixed/partial fulfilment, minimal deterministic
projection, pagination, cross-request isolation, empty/unknown results, bounds,
denial, storage failure, cancelled history and an actual blocked read returning
the committed writer result. All identities/receipts are synthetic. The isolated
database was stopped. npm ci --ignore-scripts audited 37 packages, 0 reported
vulnerabilities. Hosted verification is reported separately at delivery.

Limitations: each page is a new observation; cursors are UUID boundaries.
requestRevision is not an all-transition coordination version. expiryElapsed is
a read-only subset of INVITED, not an EXPIRED transition. Confirmation remains
historical, and all accepted reservations retain capacity. No private data,
accuracy claims or live acceptance evidence was added.

Next work: accepted-reservation cancellation/reallocation remains blocked on
Members 2/3 finality/cancellation fencing and original-identity recovery rules.
Live authority/disclosure, assignment eligibility/conflict checks, routes,
frontend and notification delivery remain dependencies. Internal progress is
complete; this does not complete live Crew delivery or real-data ML validation.
Root edits, both stashes, existing worktrees and unrelated report are preserved.

## Learning current-progress recovery (2026-12-07)

Verified PR #278 merged at 0fe0314ba5895a914c99bb6a451c9bd06c372204.
This milestone starts from that main commit in an isolated worktree.
Crew batch progress and assignment coordination were reused unchanged.

Concrete gap addressed: original enrolment/acknowledgement retries intentionally
return historical results, and there was no independent current-progress read.
services/learning/src/progress.ts now adds LearnerProgress.read(proof,courseId)
using only the trusted resolved learner identity. A shared projection helper
keeps mutation/read completion rules consistent. No mutation or audit is written
by reads. Course then enrolment shared locks follow existing mutation ordering.

Current local READ_PROGRESS and DISCLOSE checks apply before absence disclosure,
after enrolment waits and before final disclosure. The normal module denies.
The projection retains exact enrolment publication/revision and self-reported
evidence. Archived evidence remains readable under current authority. No answer
keys, content bodies, badges, qualification or eligibility claims are projected.
No migration, live route, accepting adapter or other-service change was added.

Observed verification: npm test built TypeScript and passed all 46 reported
Learning tests on isolated PostgreSQL 17, 0 failed/skipped. Six new progress
subtests cover current/historical distinction, no writes, minimal projection,
learner isolation, absent records, validation/unavailable defaults, independent
grants, late disclosure denial and real lock-wait commit/permission interleavings.
npm ci --ignore-scripts audited 37 packages with 0 reported vulnerabilities.
Fixtures are synthetic. The isolated database was stopped. Hosted verification
is reported separately at delivery.

Remaining dependencies: reviewed live identity/session, READ_PROGRESS/disclosure
grants, archived-record retention/deletion and API/frontend contracts. Current
read does not replace original-identity reconciliation or prove a mutation failed.
Self-reported completion establishes no watched-time or real-world proficiency.
Crew accepted-reservation cancellation/reallocation still needs Members 2/3
fencing/finality contracts. ML real-data validation remains open; private payment
exploration produced no estimate or accuracy metric. Live integrations stay off.
Root tracker edits, both stashes, existing worktrees and unrelated report remain
preserved; only isolated milestone evidence is included here.

## Learning and Crew CI milestone (2026-12-07)

Verified PR #279 merged at 80f216d65f9c20f6482e26cd55a964f862bbd8dc.
Root main was safely fast-forwarded to that commit and both service directories
are present. The two old tracked edits were backed up in stash
3f022de154a32c1734364280e04c26f1a97a39fd. Applying it conflicted with appended
milestone evidence; root now preserves main's complete evidence plus all 119
local lines per tracker under a historical heading. Those root edits remain
unstaged and are excluded from this CI branch. Both older stashes and the
unrelated synthetic evaluation report remain untouched.

.github/workflows/learning-crew-dispatch.yml adds separate service matrix jobs
using Node 24.15.0, locked npm installs, strict builds and all Node/PostgreSQL
tests. Disposable PostgreSQL 17 jobs apply migrations through the existing
private-schema test harnesses. Triggers cover both service trees, workflow and
relevant shared configuration; manual dispatch, read-only permissions,
timeouts and per-ref concurrency are configured. TAP assertions reject zero
tests, failures or skips. No production database, secrets or runtime grants.

Observed locally: Learning build and 46 tests passed; Crew build and 41 tests
passed; both had 0 failures/skips. actionlint 1.7.7 passed structure/context
validation (external shellcheck/pyflakes unavailable). The local test database
was stopped. Hosted evidence is checked and reported for the delivered SHA.
Neither service has a lint script, Dockerfile or health smoke command; none is
claimed. Docker was unavailable locally. No live integration acceptance.

Cleanup removed 24 rechecked clean/merged/inactive temporary worktrees using
git worktree remove without force; 25 with local/ignored files were preserved.
Branches and all stashes remain. Exact local inventory and cleanup report is
build/member4-ci-cleanup-report.md (uncommitted, excluded from this PR).
The new active implementation worktree is build/member4-learning-crew-ci.

This milestone explicitly reopens CI for these two services only. Live
Auth/disclosure, assignment/cancellation fencing, frontend/API, Notification,
storage configuration and real-data validation remain separate dependencies.
Business routes and financial dispatch stay disabled. No deployment.
