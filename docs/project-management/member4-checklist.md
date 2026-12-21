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

# Member 4 delivery checklist

## Current #303 update - awaited PostgreSQL after #300/#302

Rebased only the feature worktree onto `3683fc216d9478619358b2176dbbe8a030ab6f95`.
See [JOINT-WIRING.md](../../infrastructure/experiments/jnp-cancel-01/JOINT-WIRING.md).

- [x] Actual #302 awaitable journal/binder/receipt exports attached to #297 store;
  receipt and cancellation share the Auth transaction and real shared pool.
- [x] Combined Auth/BFF settlement now PostgreSQL-only, with awaited BFF custody
  persistence and same-transaction receipts. No SQLite settlement fallback.
- [x] Verified 18 combined, 13 persistence, 5 listing-journal, 12 older restricted
  PostgreSQL and 46 Marketplace cases; 42 unit / 11 dependency checks.
- [x] BFF 132, listing HTTP 25, TLS joint 25, Auth 884 unit / 86 HTTP; builds,
  typechecks, lint and diff checks passed. Older evidence below is historical.
- [ ] Joint review of awaited BFF hooks/receipt artifact; real custody/listing
  permissions, protected restore, private quarantine recovery, measured distributed
  budgets/capacity, final scoped audit and explicit environment approval.
  domainAttachmentReady remains false; no production grants or routing enabled.

## 10 December 2026 — isolated joint listing wiring, not activation

Based on Draft #300 `f4f4079`, in `feat/member4-jnp-cancel-01-joint-wiring`.
Evidence: [JOINT-WIRING.md](../../infrastructure/experiments/jnp-cancel-01/JOINT-WIRING.md).

- [x] Dedicated listing codec/local authority port and awaited PostgreSQL journal;
  original ownership, unresolved root guard and distinct Marketplace stage receipt.
- [x] Actual Marketplace close and receipt share one bounded SQL transaction;
  exact dual-receipt lookup and leased recovery preserve lost-ACK settlement.
- [x] Actual #296 shared Auth pool + #300 forwarding helper verified, including
  independent revocation and final post-cleanup disclosure denial.
- [x] Observed 39 unit, 11 dependency, 12 PostgreSQL, 10 shared-pool combined,
  13 persistence, 5 new listing and 46 Marketplace regression cases passed;
  BFF 127, listing HTTP 25, TLS joint 25, Auth 879 unit/86 HTTP passed.
- [x] Historical synchronous Auth/SQLite blocker resolved by the #302-based update
  above; the earlier evidence here describes the prior revision only.
- [ ] Positive no-write/duplicate recovery, live listing grant/custody/transport,
  protected restore, measured distributed deadlines/capacity and joint acceptance.
  domainAttachmentReady stays false; no security-audit or activation claim.

## 9 December 2026 - domain-persistence foundation (local, not activated)

Root main synchronized to `133b73c8ee19548ec35ef81beb0f0622d45c04db`, verified to
include merged #293 (`35a5cf3`), #294 (`cd7928c`) and #295 (`133b73c`).
New isolated branch: `feat/member4-jnp-cancel-01-domain-persistence`.

- [x] Implemented independent async PostgreSQL journal, immutable ownership and
  confirmed results, unresolved-business/capacity guards and idempotent operator recovery.
- [x] Implemented real monotonic/wall clocks, native verified HTTPS wrapper and
  bounded leased reconciliation batches. Receipt absence remains UNKNOWN.
- [x] Observed local evidence: 37 experiment unit, 11 dependency, 12 existing PostgreSQL,
  10 existing combined and 13 new persistence/transport tests passed. Auth build,
  879 unit / 86 HTTP, BFF 85 tests, typecheck and lint passed.
- [ ] Actual Auth/BFF async persistent attachment: existing synchronous lifecycle
  ports require a reviewed durability protocol. No promises/fire-and-forget writes
  are inserted under application locks. Exact per-ticket receipt writers remain a
  proposal, not an applied service migration or accepted live source contract.
- [ ] Independently protected restore authority, deployment/key ownership, measured
  limits and distributed transport timing remain open. Domain readiness stays false.

See [DOMAIN-PERSISTENCE.md](../../infrastructure/experiments/jnp-cancel-01/DOMAIN-PERSISTENCE.md)
for implementation, test assumptions and exact remaining decisions. Test-only
independent authority and receipt producers do not establish production readiness.
Historical evidence below retains its original scope. No CI/security/runbook work restarted.

See the [remaining-work tracker](member4-remaining-tasks.md) for current
implementation status, acceptance gates and the current implementation order.

Owner: Member 4 - AI/ML, Platform Engineering and Dispute

Evidence update: 4 December 2026.

Verified baseline and safely fast-forwarded local main: `88a0258`,
the merge of PR #199. Historical results below retain their original scope.

Hosted ML verification: ML service CI run #39 passed at 012838e.

Historical PR #106 local Dispute verification: 32 ordinary tests and 30 database

integration tests passed.

Hosted Dispute service and persistence checks are verified for PR #127 and
PR #147. The packaged persistence sequence passed at PR #196. See the
evidence reconciliation below for tested commits, merge commits and links.

This checklist tracks the team-handbook scope and agreed follow-up work.

Checked items describe evidence-backed work within the stated scope.

Local verification, merged implementation, hosted CI and live integration

are distinct.

## 1. Verified foundations

- [x] Explainable rule-based job-worker matching API.
- [x] Request validation and missing-data handling.
- [x] Original matching baseline: 67 tests passed.
- [x] Base ML dependency locks, Docker build and health checks.
- [x] Local PostgreSQL, Redis and Kafka foundation.
- [x] Private Auth Compose runtime and controlled migration task.
- [x] ML, Auth and gateway CI foundations.
- [x] Isolated gateway routing, TLS, headers and body forwarding.
- [x] Gateway failure, retry and body-limit checks: 19 tests passed.
- [x] Platform/authentication reviews completed to the recorded stages.
- [x] Verify hosted ML test-and-build execution on main at 012838e
  through successful manually triggered ML service CI run #39.

Historical local ML suite at the earlier baseline: 531 tests passed.
Later score-floor verification recorded 537 tests.

The payment data pipeline includes:

- 32 survey-importer tests.
- 26 offline-baseline tests.
- 52 dataset-preparation tests.
- 57 manual-review validation tests.
- 106 candidate-policy tests.
- 60 candidate-exporter tests.

The hosted workflow installs development dependencies, checks dependency

consistency, runs python -m pytest tests -q and builds the ML runtime image.

The supplied run #39 screenshot confirms job success at 012838e.

It does not display the exact hosted test count.

Hosted CI success does not establish PR review approval, live integration,

production data approval or production model quality.

## 2. Planning and integration contracts

- [x] Merge the delivery checklist through PR #52.
- [x] Create planning Issue #51 with acceptance criteria.
- [x] Document existing matching inputs and limitations.
- [x] Record Members 1-3's recommendation reviews and unresolved decisions.
- [x] Record Member 1's proposed response fields and UI requirements.
- [x] Record the emergency-matching ownership boundary with Member 3.
- [x] Record worker_id as the assessed worker entity, with its mapping
  to an Auth account or separate profile remaining OPEN.
- [ ] Create remaining implementation Issues with acceptance criteria
  and dependencies.
- [ ] Agree final assessed AI scope, priorities and milestones.
- [ ] Confirm Job/User fields, identifiers and authorized API/event contracts.
- [ ] Finalize recommendation/search response schemas, pagination,
  retrieval limits, freshness and failure behavior.
- [ ] Finalize emergency matching inputs, preferences, offers and
  assignment integration contracts.
- [ ] Define supported languages and initial job categories.
- [ ] Agree the live payment prediction target, units and supported categories.
- [ ] Define live data access, permitted uses, retention and deletion.
- [ ] Resolve identifier-comparison rules before live scoring integration.

Additional recorded contract work:

- [x] Merge the proposed recommendation API document through PR #82.
- [x] Record Member 1 and Member 2 confirmations of synthetic mock scope
  and unresolved live decisions through PR #83.
- [x] Record Auth identity/session ownership separately from domain
  disclosure, eligibility, capacity, conflict and action permissions.
- [x] Record support for bounded, non-paginated synthetic mocks and
  default-off known schedule/location mismatch filters.
- [x] Document the offline received-pay target and its distinction from
  advertised salaries, publisher budgets and earnings after work costs.
- [ ] Finalize canonical revision-string range/validation and error
  requestId format/propagation; these remain supported proposals.

Planning Issue #51 remains open.

Recorded support for a direction does not approve unresolved live contracts.

The current rules-v1 scorer normalizes skill/location identifiers.

Opaque canonical identifiers must follow their owning source contract;

the existing normalization must not be assumed valid for live integration.

## 3. Vector search and recommendations

### 3.1 Vector storage and embeddings

- [x] Configure isolated PostgreSQL/pgvector development storage.
- [x] Enable pgvector and verify vector similarity queries.
- [x] Configure restricted application/client database roles.
- [x] Add optional loopback-only host database access.
- [x] Create synthetic source, embedding-model and embedding schemas.
- [x] Prepare seven explicitly synthetic source fixtures.
- [x] Select intfloat/multilingual-e5-small for the prototype.
- [x] Pin the model revision and record preprocessing configuration.
- [x] Verify 384-dimensional, finite, normalized embeddings.
- [x] Generate embeddings for visible synthetic jobs and workers.
- [x] Store entity IDs, source revisions and embedding-model versions.
- [ ] Complete embedding-model licence/resource documentation.
- [ ] Evaluate required language support, including Sinhala/English
  where agreed.
- [ ] Fully lock the embedding-development dependencies.
- [ ] Verify embedding-model execution and resource use on Linux.

The database-check dependency lock is separate from the full

embedding-development environment.

### 3.2 Retrieval and source consistency

- [x] Implement command-line semantic job and worker retrieval.
- [x] Filter retrieval by entity kind, source revision, visibility and model.
- [x] Verify repeat indexing and synthetic demonstration queries.
- [x] Exclude hidden, unknown and deleted sources despite retained vectors.
- [x] Recognize duplicate and stale source updates.
- [x] Reject conflicting equal revisions.
- [x] Remove associated embeddings when applying newer source revisions.
- [x] Remove searchable text and embeddings on synthetic withdrawals.
- [x] Preserve synthetic deletion tombstones against resurrection.
- [x] Verify concurrent source delivery using independent connections.
- [x] Extract shared transactional embedding publication.
- [x] Revalidate source snapshots before publishing embeddings.
- [x] Verify publication versus withdrawal in both commit orders.
- [x] Reject publication against newer source revisions.
- [x] Verify complete publication-batch rollback.
- [ ] Implement validated rebuilding and index switching.
- [ ] Implement source reconciliation.
- [ ] Define tombstone retention and recovery procedures.
- [ ] Integrate authorized live ingestion.

Direct table writes can bypass the update/publication helpers.

Synthetic ordering and tombstone rules do not establish a live source contract.

### 3.3 Retrieved-worker assessments - merged in PR #70

- [x] Attach existing rules-v1 assessments to retrieved synthetic workers.
- [x] Preserve semantic ordering with deterministic worker-ID tie-breaking.
- [x] Keep semantic similarity separate from suitability scores.
- [x] Preserve factor explanations, missing fields and mismatch warnings.
- [x] Reject duplicate candidates and invalid synthetic inputs.
- [x] Bound assessment requests to 100 candidates.
- [x] Pass 34 worker-assessment tests.
- [x] Pass four PostgreSQL worker-assessment integration checks.
- [x] Include worker-assessment database verification in vector CI.
- [x] Merge PR #70 with two checks reported passed.

### 3.4 Retrieved-job assessments - merged in PR #71

- [x] Implement rules-v1 assessments of retrieved jobs for one worker.
- [x] Supply relevant experience separately for each candidate job.
- [x] Reject a shared worker-level experience value.
- [x] Keep known zero experience distinct from unknown experience.
- [x] Preserve semantic ordering, metadata and mismatch warnings.
- [x] Preserve input snapshots without mutation.
- [x] Reject duplicate candidates and invalid synthetic inputs.
- [x] Bound assessment requests to 100 candidates.
- [x] Pass 42 job-assessment tests.
- [x] Pass four PostgreSQL job-assessment integration checks.
- [x] Verify rollback of temporary sources, vectors and model registrations.
- [x] Stage the job-assessment workflow and documentation changes.
- [x] Commit and push the job-assessment branch.
- [x] Open PR #71.
- [x] Record two checks reported passed for PR #71.
- [x] Merge the job-assessment implementation through PR #71.

### 3.5 Automated database verification

- [x] Merge isolated vector database CI through PR #68.
- [x] Use a fresh PostgreSQL/pgvector database in CI.
- [x] Generate temporary database passwords.
- [x] Support non-interactive CI password input and local hidden prompts.
- [x] Use restricted database credentials for Python checks.
- [x] Make retrieval and source-update checks independent of demo embeddings.
- [x] Run database checks without PyTorch or model downloads.
- [x] Verify temporary-record cleanup.
- [x] Add retrieved-worker assessment to automated database verification.
- [x] Include retrieved-job assessment in CI; PR #71 reports two passing checks.

ML service CI run #39 verifies the separate ML test-and-build workflow.

It does not independently confirm a new run of vector-checks.yml.

### 3.6 Relevance evaluation and suitability filters

- [x] Implement tested Precision@K, Recall@K and NDCG@K calculations
  through PR #74; 22 metric tests passed locally.
- [x] Compare synthetic embedding retrieval with a keyword Jaccard baseline
  and record input hashes, model metadata and per-query results.
- [x] Preserve the v1 dataset with 12 candidates and eight queries.
- [x] Expand development evaluation to 20 candidates and ten queries,
  including related alternatives and two no-match cases, through PR #75.
- [x] Record that both retrieval methods still return unrelated candidates
  for no-match cases; semantic abstention remains unimplemented.
- [x] Implement optional known schedule/location mismatch filters for
  assessed synthetic jobs and workers through PR #76.
- [x] Keep filters disabled by default, retain unknown information,
  preserve semantic order and metadata, and renumber remaining ranks.
- [x] Pass 33 synthetic filter tests locally.
- [x] Verify retrieval, assessment and filtering against PostgreSQL for
  workers and jobs through PR #81, including empty filtered pools
  and rollback of temporary records.
- [ ] Obtain independent review of synthetic relevance judgments.
- [ ] Evaluate agreed language coverage and held-out relevance examples.
- [ ] Agree and validate live ranking/filtering policy, including any
  combined ranking score and no-match behavior.

The recorded relevance judgments are DRAFT_UNREVIEWED. These small English

development sets do not establish production accuracy or Sinhala quality.

Current ordering follows semantic similarity. Suitability explanations

remain separate; filters do not establish authoritative eligibility.

### 3.7 Recommendation proposal and frontend mock fixtures

- [x] Document proposed worker/job recommendation operations, validation,
  explanations, optional filters, empty outcomes and failure boundaries.
- [x] Record cross-member acceptance of synthetic mock behavior only.
- [x] Generate synthetic worker/job frontend fixtures through PR #84,
  including complete, mismatched, incomplete, empty, unavailable and
  unauthorized examples.
- [x] Generate mock suitability through the existing rules-v1 scorer.
- [x] Label mock freshness and invented semantic-ordering inputs explicitly.
- [ ] Confirm implementation of Member 1's frontend screens and interactions.
- [ ] Finalize authorized display composition, source freshness,
  error contracts, canonical identifiers and revision serialization.
- [ ] Finalize pagination, retrieval budgets and result-set lifecycle.

Mock fixtures do not implement HTTP response adapters, actual no-store

headers, live visibility checks or authorization. Proposed revision strings

and requestId examples are not finalized live contracts.

### 3.8 Remaining live recommendation delivery

- [ ] Build semantic/natural-language search with agreed structured filters.
- [ ] Implement recommendation HTTP APIs against reviewed contracts.
- [ ] Implement caller authorization and authoritative disclosure checks.
- [ ] Revalidate visibility and freshness before live disclosure.
- [ ] Preserve authoritative backend eligibility checks on submitted actions.
- [ ] Integrate authorized backend source APIs/events.
- [ ] Verify Member 1's frontend integration against real services.
- [ ] Extend retrieval for emergency replacement candidates.

There is no verified completed live recommendation HTTP API or frontend

integration in the evidence recorded here.

Member 4 retrieves and assesses emergency candidates.

Member 3 coordinates the operational workflow with domain owners.

Final assignment requires authoritative checks and worker acceptance.

## 4. Data collection and review

### 4.1 Survey importer - merged in PR #86

- [x] Prepare and publish the bilingual worker survey and collect responses.
- [x] Add actual-payment question Q18a and clarify hours/day questions.
- [x] Change night/weekend/overtime question to multiple selections.
- [x] Implement CSV import mapping by question identifier, independent
  of column order, including Q18a appearing last in exports.
- [x] Require confirmed age, qualifying-work eligibility and consent
  answers before including a response in normalized review output.
- [x] Keep agreed payment and actual received payment separate.
- [x] Preserve unknown numeric values separately from explicit zero.
- [x] Prevent team-only amounts becoming individual payment labels.
- [x] Flag selected inconsistencies and possible duplicate answers.
- [x] Omit timestamps and identifying free text from normalized output.
- [x] Keep normalized records pending review and ineligible for training.
- [x] Pass 32 synthetic importer tests locally and document limitations.
- [x] Keep private survey input/output under ignored ml-service/data/.
- [x] Merge importer, tests and documentation through PR #86.
- [x] Import the original 50-response survey export: 50 eligible,
  consenting records and 42 with an actual individual payment amount.

An available payment amount alone does not make a record suitable for

training. Hours, payment periods, dates, components and other checks apply.

The raw Google Forms CSV and cleaned payment master have different schemas.

The raw survey importer must not accept the cleaned master by renaming it.

Confirmed answers are self-reports, not independent verification.

### 4.2 Private pilot data preparation

- [x] Prepare a website collection schema and spreadsheet template.
- [x] Review the supplied 50-response survey and 50-row website workbook.
- [x] Retain all 100 records in a private cleaned master with source type,
  source row/file hash, payment units and review flags.
- [x] Keep advertised, agreed, received and benchmark payment columns separate.
- [x] Separate 14 uploaded benchmark ranges from observed advertised labels.
- [x] Normalize unambiguous formatting without inventing dates or amounts.
- [x] Review survey job dates, amount availability and payment-period conflicts.
- [x] Prepare an earlier conservative 13-record actual-pay candidate subset
  for offline exploration, not automatic production approval.
- [x] Check 17 original listing detail pages and prepare 16 advertised-only
  candidates; an earnings ceiling remains unsuitable as fixed base pay.
- [x] Collect two additional public-advertisement records separately.
- [x] Preserve current-source differences and link repairs in review evidence.
- [x] Prepare a private review queue, cleaning log and reproducible outputs.
- [ ] Resolve outstanding source provenance and data-quality questions.
- [ ] Independently verify selected pay/hour/date interpretations.
- [ ] Finalize category mappings and supported training categories.
- [ ] Finalize contact, permitted-use, retention and deletion arrangements.
- [ ] Confirm source-specific collection/reuse conditions before expanded use.
- [ ] Request authorized anonymized completed-job records from employers.
- [ ] Review all repost/employer relationships and suspicious listings.
- [ ] Establish sufficient independent coverage for meaningful evaluation.
- [ ] Build an authorized repeatable website/API collector if still needed.
- [ ] Add browser automation or AI-assisted extraction only where justified.
- [ ] Schedule repeat collection after validation and applicable permission checks.

The earlier private pilot subset is historical exploratory evidence.

The newer source-bound export described in Section 4.5 contains nine

candidates under its documented policy. These are different selections.

Private pilot preparation does not establish that a collector is merged into

the repository or that third-party reuse is approved. Advertisement amounts

are not evidence of completed payments. Missing evidence remains unknown.

No personal contacts or application messages are needed for these datasets.

A separately trained AI browsing agent is not currently a deliverable.

### 4.3 Offline dataset preparation - merged in PR #90

- [x] Validate normalized survey schemas and payment-period consistency.
- [x] Preserve unknown values and upstream review flags.
- [x] Generate numeric candidates, a private review queue and quality summary.
- [x] Record the input hash and explicit training/freshness limitations.
- [x] Pass 52 synthetic preparation tests locally.
- [x] Merge preparation code, tests and documentation through PR #90.

The preparation run on the original 50-response normalized import reported

zero numeric candidates because unresolved checks and upstream flags remained.

That output did not approve training or produce baseline input.

Subsequent review validation and policy-based export are separate stages.

### 4.4 Manual review validation - merged in PR #91

- [x] Prepare a private review worksheet bound to the original survey
  and normalized records.
- [x] Preserve original answers separately from proposed corrections.
- [x] Reject changed original answers and mismatched source references.
- [x] Reject missing, duplicate or unexpected records and invalid columns.
- [x] Validate review decisions, required notes and correction formats.
- [x] Restore one accidentally changed original experience cell from its
  bound source in a separate private review copy.
- [x] Verify source binding and review structure for all 50 records.
- [x] Record 28 REVIEWED_FOR_FOLLOWUP, 20 NEEDS_CLARIFICATION
  and two EXCLUDE decisions.
- [x] Record input and importer hashes in validation outputs.
- [x] Pass 57 synthetic validation tests locally.
- [x] Merge validator, tests and documentation through PR #91.

The successful validation reported zero records with structure issues.

It did not apply corrections, verify respondent claims or recency,

approve training, or create baseline input.

REVIEWED_FOR_FOLLOWUP is a review decision, not training approval.

### 4.5 Policy-based candidate export - merged in PR #92

- [x] Document an explicit offline exploratory candidate policy.
- [x] Recheck source binding and review structure before candidate export.
- [x] Apply only accepted meaning-preserving formatting corrections.
- [x] Preserve original source answers and audit proposed corrections.
- [x] Interpret submission timestamps using an explicit supplied format.
- [x] Check work-month recency against the submission-relative
  six-month window.
- [x] Hold boundary months requiring an exact work date.
- [x] Hold unresolved payment components, contradictions and review decisions.
- [x] Preserve optional unknown values without inventing zero values.
- [x] Keep advertisements and benchmarks out of actual-pay candidates.
- [x] Export a baseline-compatible exploratory candidate CSV.
- [x] Produce a per-record audit and input/code/policy hash summary.
- [x] Account for all 50 records: nine exploratory candidates,
  39 held and two excluded.
- [x] Pass 106 policy tests and 60 exporter tests locally.
- [x] Pass the full 531-test ML suite locally.
- [x] Merge policy, exporter, tests and documentation through PR #92.

The private export used timestamp format %m/%d/%Y %H:%M:%S.

Formatting equivalence and submission-relative date checks do not

independently verify respondent statements or current source freshness.

Record IDs do not establish independent respondents or employers.

All exported candidates remain exploratory.

Production-approved records: zero.

The exporter does not start training or live serving.

## 5. Payment estimation

### 5.1 Offline received-pay baseline - merged in PR #88

- [x] Document the exploratory target: self-reported work payment received
  per actual hour, in LKR, and its distinction from gross job budget.
- [x] Use actual hours only as the historical label denominator, not a
  prediction feature available before work.
- [x] Implement a standard-library global median baseline and a category
  median comparison with global fallback for small category groups.
- [x] Reject advertisement/benchmark source types and nonqualifying markers.
- [x] Require finite positive payment/hours and unique input record IDs.
- [x] Run the earlier local baseline on 13 prepared survey candidates.
- [x] Refit leave-one-record-out diagnostics without the held record's label.
- [x] Record model/evaluation metadata, input hash and row-level diagnostics
  privately, and reject existing output directories.
- [x] Pass 26 synthetic baseline tests and the then-current full
  256-test ML suite locally.
- [x] Document target boundaries, data requirements and evaluation limitations.
- [x] Merge script, tests and documentation through PR #88.
- [x] Run the existing baseline on nine source-bound candidates exported
  through the PR #92 policy.
- [x] Record leave-one-record-out evaluation for the nine-record run.
- [x] Verify the current ML test-and-build workflow on main at 012838e
  through successful manually triggered ML service CI run #39.
- [ ] Confirm required PR review evidence for PR #88.

Recorded exploratory diagnostics:

| Candidate selection | Policy | MAE, LKR/hour | Median absolute error, LKR/hour |
|---|---|---:|---:|
| Earlier 13-record private pilot | Global median | 555.3388 | 370.0000 |
| Earlier 13-record private pilot | Category median with global fallback | 576.1722 | 370.0000 |
| Nine source-bound PR #92 candidates | Global median | 354.0741 | 229.1667 |
| Nine source-bound PR #92 candidates | Category median with global fallback | 354.0741 | 229.1667 |

These runs use different candidate selections. Their error differences

do not establish model improvement.

The diagnostics are exploratory error amounts, not accuracy percentages,

held-out population performance or evidence supporting deployment.

Respondent/employer grouping is unavailable.

The trainer trusts prepared candidate markers; it does not independently

verify all source evidence, consent, dates or payment-period consistency.

The source-bound exporter supplies a separate upstream validation stage.

Private fitted outputs remain outside Git history.

Production readiness and allowed live inference remain false.

### 5.2 Remaining payment-model delivery

- [ ] Agree the live user-facing target, units and supported categories.
- [ ] Distinguish publisher gross-budget suggestions from worker received-pay
  estimates in source contracts and response explanations.
- [ ] Resolve private review records and expand comparable independent data.
- [ ] Implement and evaluate a separate advertised-pay baseline if retained
  in scope; never pool advertisement intervals with actual-pay labels.
- [ ] Establish defensible grouped/time-based training, validation and test data.
- [ ] Add location conditioning where data coverage justifies it.
- [ ] Train and compare regression models when sufficient data is available.
- [ ] Evaluate errors by category, location and time.
- [ ] Evaluate predicted-range coverage and width.
- [ ] Define insufficient-data and unsupported-job behavior.
- [ ] Implement an authorized API with range, currency, pay basis,
  model version and limitations.
- [ ] Integrate publisher suggestions and worker explanations.
- [ ] Define serving metrics, drift checks, retraining gates and rollback.

The offline survey-to-baseline workflow has been executed successfully.

Regression comparison, calibrated payment ranges, live serving and production

readiness remain pending.

The nine candidates support pipeline exploration, not a production model.

Estimates are advisory. Payment Service owns actual commission and payouts.

### 5.3 Offline category suggestions and chronological holdout

- [x] Reuse source-bound review and candidate checks, hourly label conversion,
  and the existing category median.
- [x] Validate category, currency and unit. Return provenance and explicit
  abstentions for unsupported or sparse categories.
- [x] Freeze training before the work-month and submission cutoff, check
  duplicate IDs and answers, and evaluate paired held-out targets.
- [x] Keep source data and aggregate reports under ignored private paths.

All 600 tracked ML tests passed locally, including 20 new synthetic cases.
`pip check` found no broken requirements. The existing source-bound survey
run at 2026-11-01 produced 0 training records, 0 holdout records and 9 late
training candidates. It abstained without producing error metrics.
Production approval, representative samples, respondent/employer
independence, calibrated ranges and a live contract remain open.
[Offline payment policy](../ml/payment-baseline-v1.md#offline-category-suggestions-and-chronological-evaluation).

## 6. Remaining handbook AI backlog

- [ ] Job quality checker.
- [ ] AI-assisted structured job creation with publisher review.
- [ ] Review sentiment and themes.
- [ ] Fake-review detection.
- [ ] Fraud/risk signals for administrator review.
- [ ] Demand forecasting by category/location.
- [ ] Admin model-quality reporting.

Current plan agreed on 4 December 2026 follows internal Dispute lifecycle
with isolated offline baselines for job quality, review sentiment/themes,
fake reviews, fraud/risk signals and demand forecasting, including unit tests.
The job quality, review analysis, fake-review and activity risk heuristics
now have offline implementations. Weekly demand forecasting and job
recommendation decisions also have isolated offline implementations.
Structured drafting and admin model-quality reporting remain requirements
outside the current work plan. Live data, serving and integration acceptance
remain separately dependent on reviewed contracts and data.

## 7. ML pipelines and operations

- [x] Record prototype embedding-model and preprocessing versions.
- [x] Verify duplicate and out-of-order synthetic source updates.
- [x] Verify transactional synthetic withdrawals and embedding invalidation.
- [x] Document local prototype execution and database checks.
- [x] Automate synthetic vector database checks.
- [x] Implement the offline survey import and quality-report stage.
- [x] Implement normalized payment dataset preparation.
- [x] Implement source-bound manual review validation.
- [x] Implement policy-based exploratory candidate export.
- [x] Execute the offline survey-to-baseline stages through explicit
  local commands.
- [x] Document and execute the offline baseline training/evaluation command.
- [x] Record offline model version, input hash and evaluation method.
- [x] Record candidate policy version and input/code/policy hashes.
- [x] Keep private datasets, review files and fitted outputs outside Git.
- [x] Verify hosted ML test-and-build execution at 012838e.
- [x] Implement and verify disabled Kafka intake/leased processing with real
  PostgreSQL/pgvector/Kafka fixtures (#311); not live source delivery.
- [x] Verify duplicate/out-of-order intake, lost-ACK retry, authority/lease fencing
  and authoritative withdrawal against retained identities (#311).
- [ ] Activate consumers for reviewed live events/source contracts only after
  the current default-deny gates above are satisfied.
- [ ] Support initial snapshots, reconciliation and rebuilding.
- [ ] Version training datasets, trained models and inference contracts
  across the production lifecycle.
- [ ] Version production training datasets, schemas and lineage across sources.
- [ ] Define authorized completed-job/payment source APIs or events.
- [ ] Implement ML-owned live projections and point-in-time feature snapshots.
- [ ] Automate validated dataset builds and scheduled candidate training.
- [ ] Define evaluation gates, controlled model promotion and serving reloads.
- [ ] Measure inference latency, failures and quality.
- [ ] Define model rollback and index/storage recovery.
- [ ] Propagate authorized live source updates and deletions.

The offline workflow currently uses explicit commands.

It is not an automatic retraining scheduler or production orchestration system.

The earlier helper-only evidence is superseded by #311's real fixture Kafka/
PostgreSQL processing tests. Live ingestion and production orchestration remain
unapproved; fixture delivery does not establish end-to-end business acceptance.

Going live does not automatically train or replace the serving model.

Live collection, retraining, evaluation, release gates, monitoring and rollback

still need implementation. Failed candidates must not replace the serving model.

## 8. Real Auth, gateway and BFF integration

- [x] Provide infrastructure/security feedback on proposed login-attempt,
  recovery, retention and acknowledgement requirements.
- [x] Distinguish isolated gateway verification from real Auth integration.
- [ ] Complete review of the consolidated login-attempt/recovery contract.
- [ ] Resolve proposed credential-storage ownership and encryption/key
  lifecycle requirements.
- [ ] Resolve retention, worker leases, retry bounds, reconciliation,
  backup and restore requirements.
- [ ] Verify relevant Auth implementation and database race-test evidence.
- [ ] Provision separate runtime keys/secrets as required.
- [ ] Connect exact public JWKS routing and approved private operations.
- [ ] Verify TLS, header filtering and no-store behavior with real Auth.
- [ ] Verify no automatic login retries against real Auth.
- [ ] Test assertions, permissions, replay and infrastructure failures.
- [ ] Test JWKS limits, freshness, unknown keys and rotation.
- [ ] Verify complete BFF-gateway-Auth workflows.
- [ ] Document rotation, emergency removal and recovery.

Auth business logic belongs to Member 2.

BFF implementation belongs to Member 1.

Member 4 owns supporting infrastructure and integration verification.

Contract feedback and merged isolated drafts do not approve browser

continuity, credential storage or delivery mechanisms.

## 9. Shared infrastructure and deployment

The CI, security-scan, runbook and platform infrastructure phase is finished
for the current work plan on 4 December 2026. The unchecked requirements below
remain preserved outside this plan. Deployment and integration verification
remain pending. Report-only scan success establishes execution, while
vulnerability remediation remains incomplete.

- [x] Shared Compose rendering, loopback validation and isolated dependency
  smoke/recovery checks implemented.
- [x] Runtime image reports for ML, Auth and Dispute implemented.
- [x] Shared PostgreSQL, Redis and Kafka reports, JSON artifacts and summaries
  verified through PR #199.
- [x] Disposable PostgreSQL logical restore and conflict rollback rehearsals
  implemented, with recovery runbooks recorded.

- [ ] Integrate remaining service and frontend containers.
- [ ] Verify Kafka/Redis access, configuration and failure handling.
- [ ] Add dependency, source-code and container scans.
- [ ] Publish versioned images to the agreed registry.
- [ ] Add staging deployment and validation.
- [ ] Prepare Kubernetes Deployments, Services and Ingress.
- [ ] Configure namespaces, ConfigMaps and runtime secrets.
- [ ] Configure RBAC, network policies and resource requests/limits.
- [ ] Configure readiness/liveness probes for remaining services.
- [ ] Add scaling where justified.
- [ ] Verify controlled migrations and deployment rollback.
- [ ] Test backup restoration and document recovery.
- [ ] Complete the agreed final deployment.

The successful CI Docker build does not establish image publication,

staging deployment or production deployment.

## 10. Monitoring and final delivery

- [ ] Deploy Prometheus/Grafana production dashboards and actionable alerts; internal metrics alone are not production monitoring.
- [ ] Add safe centralized logs and actionable alerts.
- [ ] Monitor APIs, authentication failures, databases, Redis, Kafka and ML.
- [ ] Verify integrated recommendations and payment estimation.
- [ ] Run appropriate security, failure and load tests.
- [ ] Complete technical, dataset, model and operational documentation.
- [ ] Prepare reproducible demo data and an end-to-end demonstration.
- [ ] Prepare viva explanations and contribution evidence.

## 11. Dispute implementation and integration

Member 4 owns Dispute implementation.

Member 3 retains ownership of the Payment/Notification side of integration.

Member 2 coordinates relevant identity and assignment/domain dependencies.

Member 1 owns frontend/BFF implementation.

Completed internal milestones do not establish a completed Dispute MVP.

### 11.1 Foundation documents and cross-member review

- [x] Inspect repository implementation and existing Dispute references.
- [x] Record Dispute ownership and proposed stack allocation.
- [x] Create tracking Issue #98 with proposed scope and dependencies.
- [x] Document initial MVP scope, explicit exclusions and lifecycle proposals.
- [x] Draft API, authorization and idempotency contracts.
- [x] Draft the Dispute-owned data model.
- [x] Draft Payment coordination and reconciliation requirements.
- [x] Draft minimal case-event and Notification integration requirements.
- [x] Document proposed evidence-security requirements.
- [x] Merge foundation and API proposals through PR #96.
- [x] Merge persistence, Payment and event proposals through PR #97.
- [x] Record Member 1's frontend feedback and pending detailed acceptance.
- [x] Record Member 3's Payment/Notification boundaries and integration blockers.
- [x] Record support from Members 1 and 3 for the atomic case-version/event
  invariant, with implementation and integration work still pending.
- [ ] Complete detailed contract acceptance with the relevant owners.
- [ ] Finalize eligibility, deadlines, reason codes and remaining lifecycle rules.
- [ ] Finalize external identifier bounds, version limits and HTTP
  idempotency-key requirements.
- [ ] Finalize evidence storage, scanning, access, disclosure and retention.

Supported event direction: each committed case mutation that increments

the case aggregate version stores exactly one case event atomically.

Rejected requests, reads and identical idempotent retries create no new

case version or event.

Publication retries must reuse the original event identity, version and

payload. Atomic creation does not establish exactly-once Kafka delivery.

Consumers enforcing contiguous case versions require the complete internal

case-event stream. Receipt of an event does not authorize participant

disclosure.

### 11.2 Isolated service scaffold - merged in PR #101

- [x] Create the Java 21 and Spring Boot 4.1.3 service scaffold.
- [x] Add Maven Wrapper 3.10.2 with distribution checksum verification.
- [x] Expose minimal liveness and readiness health responses.
- [x] Deny all other HTTP requests through the scaffold security configuration.
- [x] Disable form login, HTTP Basic and generated development credentials.
- [x] Pass 20 HTTP security tests locally.
- [x] Build and smoke-test the runtime container locally.
- [x] Verify runtime UID/GID 10001 and read-only container execution.
- [x] Add the Dispute service CI workflow.
- [ ] Implement reviewed real authentication.
- [ ] Review CSRF protection before enabling any cookie-authenticated mutation.

Scaffold health and deny-all checks do not establish authenticated business

operations. Business HTTP routes remain unavailable.

### 11.3 PostgreSQL persistence foundation - merged in PR #102

- [x] Add JDBC, PostgreSQL driver and Flyway dependencies.
- [x] Separate scaffold and persistence configuration profiles.
- [x] Configure an isolated temporary PostgreSQL test environment.
- [x] Separate migration and runtime database identities.
- [x] Apply Flyway V1 and verify repeat startup against the migrated schema.
- [x] Verify runtime identity and privilege restrictions.
- [x] Verify runtime CREATE TABLE is denied.
- [x] Verify runtime migration-history reads and updates are denied.
- [x] Pass six persistence-foundation integration tests locally.
- [x] Add fresh-database persistence verification to CI.
- [ ] Provision and verify the agreed deployment database and secrets.

The runtime role does not own the schema, perform DDL or access Flyway

migration history. The temporary test database is separate from shared

service databases.

### 11.4 Case, history and outbox schema - merged in PR #103

- [x] Add Flyway V2 for case, history and minimal outbox records.
- [x] Require the current case version to reference a history record.
- [x] Bind history and outbox events using deferred foreign keys.
- [x] Enforce unique case-version history and outbox event bindings.
- [x] Restrict runtime history/outbox access to SELECT and INSERT.
- [x] Pass six case-schema integration tests locally.
- [x] Verify commit, rollback, missing-record and conflicting-binding behavior.
- [x] Include case-schema tests in persistence CI.
- [ ] Finalize any active-case uniqueness rule with domain owners.
- [x] Implement internal publication state and leases through PR #121 and
  the single-attempt worker through PR #127.
- [ ] Verify live publisher recovery against the agreed external contract.

This schema milestone supports OPEN and UNDER_REVIEW only.

It does not implement the complete proposed lifecycle.

The persisted outbox contains minimal event facts.

Internal tracking and the isolated worker are implemented. Live publication,
complete transport envelopes and Notification delivery remain pending.

### 11.5 Atomic internal case mutations - merged in PR #105

- [x] Implement internal case-opening persistence.
- [x] Implement internal transition from OPEN to UNDER_REVIEW.
- [x] Commit case mutation, history and outbox event in one transaction.
- [x] Require expected version and OPEN status in the review update.
- [x] Preserve supplied opaque references without trimming or normalization.
- [x] Pass eight repository integration tests locally.
- [x] Verify stale versions and invalid lifecycle attempts leave state unchanged.
- [x] Verify concurrent review attempts produce one successful mutation.
- [x] Verify event-write failure rolls back the corresponding case mutation.
- [x] Include repository tests in persistence CI.

An actor-account identifier supplied to these internal methods is not proof

of authentication or authorization.

Assignment eligibility, participant membership and administrator authority

must be enforced through the reviewed application boundary.

### 11.6 Durable internal idempotency - merged in PR #106

- [x] Add Flyway V3 for caller-scoped operation keys and saved results.
- [x] Bind operation keys to immutable request fingerprints and original results.
- [x] Implement versioned SHA-256 request fingerprints.
- [x] Preserve meaningful whitespace and Unicode distinctions in fingerprints.
- [x] Pass 12 fingerprint unit tests locally.
- [x] Coordinate concurrent retries with transaction-scoped advisory locks.
- [x] Replay the original result for an identical retry.
- [x] Reject changed requests under the same caller/operation/key binding.
- [x] Commit mutation, history, event and saved result atomically.
- [x] Pass ten idempotency integration tests locally.
- [x] Verify replay through another application-service instance.
- [x] Verify caller and operation scoping.
- [x] Verify concurrent identical retries return the same saved result.
- [x] Verify saved-result failure rolls back the mutation and permits recovery.
- [x] Include idempotency integration tests in persistence CI.
- [ ] Finalize HTTP key syntax and trusted caller-scope derivation.
- [x] Enforce separate internal attempt, new-mutation and saved-result
  authorization callbacks through PR #110 and PR #111.
- [ ] Connect these callbacks to trusted live identity and authority adapters.
- [ ] Agree idempotency retention, expiry and recovery behavior.

UUID operation-key syntax is currently internal.

The saved result is the original mutation result, not a newly authorized

current-state response.

Idempotency does not replace authentication, authorization, eligibility or

business concurrency checks.

### 11.7 Latest verification and remaining delivery

- [x] Internal attempt/new-mutation/result authorization callbacks and
  review authorization after row-lock waits (#110, #111, #120).
- [x] Authorized internal summary reads and candidate stable principal
  scope encoding (#116, #118), with live authority adapters pending.
- [x] Durable publication tracking and isolated single-attempt outbox
  worker (#121, #127), with live transport pending.
- [x] Private same-case response/request storage in V5 (#147), with runtime
  access and lifecycle operations pending.
- [x] Internal outbox outcome counters, backlog snapshot and synthetic
  scale/concurrent-read checks (#154, #155, #157, #158).

Historical local verification at PR #106:

- [x] Pass 32 ordinary tests: 20 HTTP security and 12 fingerprint tests.
- [x] Pass 30 database integration tests: six persistence-foundation,
  six case-schema, eight repository and ten idempotency tests.
- [x] Record zero failures, errors and skipped tests in these local runs.

Remaining verification and implementation:

- [x] Record hosted service and persistence CI run links, outcomes and
  exact tested commits.
- [ ] Implement trusted authentication and caller context.
- [x] Implement internal per-operation authorization boundaries and
  reauthorization before saved-result disclosure.
- [ ] Integrate authoritative assignment eligibility and live permissions.
- [x] Implement requestResponse with V6 through merged PR #202 at 3d1a4ae.
  Hosted verification passed 101 ordinary and 83 persistence tests.
- [x] Implement and verify respond, resolve, withdraw, close and bounded
  assignment-list/history reads with V7 on code commit 377e7d3.
- [x] Merge the remaining internal lifecycle through [PR #203](https://github.com/isuru6106/GigzLK/pull/203) at `fba1636a421f5976967f3f3de3a7f8826d0e73fb`.
- [ ] Implement participant/admin disclosure allowlists and action permissions.
- [ ] Enable business HTTP operations only after their prerequisites are tested.
- [ ] Complete event-vocabulary coverage, transport envelopes and publication.
- [ ] Define bootstrap, replay, retention and version-gap recovery.
- [ ] Integrate reviewed domain, Payment and Notification interfaces.
- [ ] Verify the complete authorized Dispute workflow.
- [ ] Complete deployment, monitoring, recovery and retention procedures.

Dispute must not directly access or modify Payment's database.

Payment retains financial eligibility, commission, ledger ownership,

concurrency control and financial execution.

Independently owned Payment holds remain an integration dependency.

Removing one dispute hold must not clear another restriction.

Removing a hold does not itself authorize release.

Opening a dispute does not establish a confirmed payment hold.

Recording a decision does not establish an executed refund or release.

Uncertain financial outcomes must be reconciled using the existing

operation identity.

General Dispute notifications require a separate consumer and authorized

recipient-resolution contract. The email-verification endpoint is not a

Dispute notification integration.

Financial dispatch, Notification delivery, evidence uploads and live

integration remain disabled.

Issue #98 remains open. Merged internal milestones do not complete the

Dispute MVP or approve unresolved live contracts.

## Definition of Done

Each feature requires:

- A GitHub Issue and documented contracts.
- Implementation with validation and authorization where applicable.
- Appropriate tests and working container configuration.
- No committed secrets and adequate observability.
- A reviewed PR, passing applicable CI and updated documentation.
- Cross-domain integration verification where applicable.

A completed development subtask does not establish completion of its

entire feature. Checklist counts are not a weighted completion percentage.

## Current implementation order

1. Internal Dispute lifecycle merged in PR #203.
2. Offline job quality, review analysis, fake-review and activity risk heuristics
   merged in PR #204 at `2137da05bd7b7eb6c74c1876952288d560b5a644`.
3. Chronological demand forecasting and offline job recommendations merged
   in PR #205 at `0169485351a451f40e4affdf6747bdbe42f253f9`.
4. Offline payment suggestions and chronological evaluation implemented.

Each ML milestone waits for merge confirmation before the next code milestone.
External contracts and approved data remain dependencies for live integration.

### Offline review heuristics

- [x] Report missing draft fields, invalid schedule order and short descriptions.
- [x] Return English lexicon sentiment and review themes with explicit unknown outcomes.
- [x] Surface copied text, review bursts and rating/text disagreement for review.
- [x] Report activity thresholds and missing fields for a completed 24-hour window.

The existing feature-level boxes retain live scope. Nineteen synthetic cases
exercise these rules. The tracked suite passed 556 tests with Python 3.13.14
and pytest 9.1.1. Dependency integrity and ASGI application creation passed.
Local Docker engine was unavailable. Hosted CI supplies image build and smoke checks.
Approved language and activity samples, threshold calibration, source contracts
and human review acceptance remain pending.
See [offline heuristic behavior](../../ml-service/README.md#offline-review-heuristics).

### Offline demand and job recommendations

- [x] Forecast next-week first publications per category and location using
  four preceding closed weeks. Handle gaps, short history and explicit zero.
- [x] Compare trailing-mean and last-week MAE on common chronological holdouts.
- [x] Reuse candidate assessment and mismatch filters, require separate
  similarity and suitability floors, and preserve deterministic rank.
- [x] Distinguish empty pools, insufficient information and known no-match.

All 580 tracked tests passed locally, including 24 new synthetic cases.
`pip check` found no broken requirements. The existing hosted vector job
assessment script now also checks selection from its retrieved candidate pool.
Real-world forecast accuracy and recommendation quality remain unmeasured.
Approved posting history with coverage metadata and authoritative source,
visibility, eligibility and API contracts remain pending.
See [forecasting and recommendation behavior](../../ml-service/README.md#offline-demand-forecasting).

## Internal lifecycle follow-up after PR #202

PR #202 completed the internal response-request operation. The remaining
lifecycle implementation merged in PR #203 at `fba1636`. Its scope includes
response request answering, immutable resolution, opener withdrawal, closure, durable replay and
bounded authorized list/history pages. External authority and complete
live Dispute acceptance remain pending. Related to #98.

Verification for PR #203 passed on code commit 377e7d3. Local Maven verify
passed 105 ordinary tests and packaged the JAR. Hosted persistence passed
92 PostgreSQL tests with zero failures, errors or skips, and runtime permission
checks. Hosted service build and container smoke passed.
[Persistence](https://github.com/isuru6106/GigzLK/actions/runs/47375032343/job/145187755139),
[service](https://github.com/isuru6106/GigzLK/actions/runs/47375032387/job/145187755518)

## Evidence reconciliation through PR #199

Evidence date is 4 December 2026. Repository inspection at main 88a0258
confirms openCase/startReview and summary reads, Flyway V1–V5, internal
authorization callbacks, caller scope, durable replay, outbox tracking,
worker outcomes and backlog queries. V5 is private storage. The runtime role
has no response-table access. requestResponse, respond, resolve, withdraw,
close and list/history application operations remain unimplemented.

**Implemented and verified** covers the bounded internal and synthetic
milestones below, supported by code and historical test records.
**Implemented, verification pending** covers real-environment acceptance
of the existing prototypes and fixtures, including model Linux resource/
language evaluation and real Auth/gateway composition.
**Not implemented** covers the remaining internal lifecycle and five offline
ML baselines. **Blocked by a dependency** applies to live contracts,
approved data, credentials and integration acceptance. **Outside the current
work plan** applies to further platform work and the preserved additional AI
backlog. Existing implementation does not establish live verification.

Material corrections replace the old blanket replay/outbox pending statuses
with implemented internal boundaries and worker state. The historical
32 ordinary/30 database result remains scoped to PR #106. Later recorded
local worker regression passed 96 ordinary and 69 database tests. V5
verification recorded 74 persistence tests. The backlog concurrency milestone
recorded 78 local persistence tests. These counts are historical records,
not new executions in this documentation update.

Representative hosted evidence independently rechecked through GitHub:

| Milestone | Tested head | Successful hosted evidence |
| --- | --- | --- |
| Worker #127 | c830065 | [service](https://github.com/isuru6106/GigzLK/actions/runs/47059365047/job/144090667187), [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47059365000/job/144090667002) |
| Offline score floors #135 | 87f2a9f | [ML](https://github.com/isuru6106/GigzLK/actions/runs/47067570771/job/144118401623), [vector](https://github.com/isuru6106/GigzLK/actions/runs/47067570883/job/144118402146) |
| Private V5 storage #147 | ea3185c | [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47123103398/job/144312068642), [service](https://github.com/isuru6106/GigzLK/actions/runs/47123103448/job/144312068417) |
| Packaged runtime #196 | ba55a99 | [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47362230696/job/145142550861) covers invalid migration credentials, startup, database outage/recovery, liveness, restart with unchanged Flyway history, API closure and existing persistence/permission checks |
| Shared reports #198 | 15761f8 | [three scan jobs](https://github.com/isuru6106/GigzLK/actions/runs/47363220897) |
| Report artifacts #199 | e2f7061 | [three scan, summary and upload jobs](https://github.com/isuru6106/GigzLK/actions/runs/47364052685) |

Offline no-match reporting and score floors are implemented. The recorded
v2 evaluation returned results for both no-match queries with both methods.
A 1.0 floor removed results for those two queries and all eight queries with
judged matches. This demonstrates a tradeoff in the synthetic development
set. Independent judgments, Sinhala/English quality and live abstention
policy remain pending. Historical full ML verification recorded 537 tests.

The following merge ledger was checked against GitHub PR metadata and local
first-parent history. It records milestones added since the older checklist.
A merge entry alone establishes neither test success nor live acceptance.

| PR | Merge commit | Recorded scope |
| --- | --- | --- |
| [#199](https://github.com/isuru6106/GigzLK/pull/199) | 88a0258 | ci(platform): retain shared image vulnerability reports |
| [#198](https://github.com/isuru6106/GigzLK/pull/198) | 11de304 | ci(platform): report shared dependency image vulnerabilities |
| [#196](https://github.com/isuru6106/GigzLK/pull/196) | 13f4949 | ci(dispute): reject invalid migration credentials |
| [#195](https://github.com/isuru6106/GigzLK/pull/195) | 929e6c3 | docs(dispute): document packaged runtime recovery |
| [#193](https://github.com/isuru6106/GigzLK/pull/193) | 4bed81e | ci(dispute): verify liveness during database outages |
| [#192](https://github.com/isuru6106/GigzLK/pull/192) | 28949ca | ci(dispute): smoke-test packaged runtime restart |
| [#191](https://github.com/isuru6106/GigzLK/pull/191) | 6475e2c | ci(dispute): smoke-test packaged database recovery |
| [#190](https://github.com/isuru6106/GigzLK/pull/190) | 7cefade | ci(dispute): smoke-test the packaged persistence runtime |
| [#186](https://github.com/isuru6106/GigzLK/pull/186) | 4bcf528 | docs(platform): document PostgreSQL recovery rehearsal |
| [#184](https://github.com/isuru6106/GigzLK/pull/184) | 7d0a24d | ci(platform): verify PostgreSQL restore rolls back on conflict |
| [#180](https://github.com/isuru6106/GigzLK/pull/180) | 8701464 | ci(platform): verify full PostgreSQL logical restore |
| [#178](https://github.com/isuru6106/GigzLK/pull/178) | 36200af | ci(platform): exercise PostgreSQL logical restore in Compose |
| [#177](https://github.com/isuru6106/GigzLK/pull/177) | 346269d | ci(platform): validate the private Auth Compose overlay |
| [#175](https://github.com/isuru6106/GigzLK/pull/175) | 5717e62 | ci(platform): verify Redis cache behavior across restart |
| [#174](https://github.com/isuru6106/GigzLK/pull/174) | cda7dc5 | ci(platform): verify PostgreSQL service role isolation |
| [#172](https://github.com/isuru6106/GigzLK/pull/172) | fc164b1 | ci(platform): verify Kafka records survive a local broker restart |
| [#169](https://github.com/isuru6106/GigzLK/pull/169) | da7b479 | ci(auth): verify readiness recovers after PostgreSQL restart |
| [#167](https://github.com/isuru6106/GigzLK/pull/167) | 4ce3ab2 | ci(auth): smoke-test runtime readiness with PostgreSQL |
| [#166](https://github.com/isuru6106/GigzLK/pull/166) | ec422f2 | docs(platform): inventory runtime packaging and hosted checks |
| [#165](https://github.com/isuru6106/GigzLK/pull/165) | 9bdc89b | fix(auth): update NestJS to pick up patched multer |
| [#163](https://github.com/isuru6106/GigzLK/pull/163) | 101d7e2 | fix(auth): update vulnerable transitive Node dependencies |
| [#162](https://github.com/isuru6106/GigzLK/pull/162) | f7af648 | fix(auth): remove npm from the runtime image |
| [#161](https://github.com/isuru6106/GigzLK/pull/161) | f170549 | fix(auth): apply available Bookworm runtime security updates |
| [#160](https://github.com/isuru6106/GigzLK/pull/160) | fc6628b | ci(auth): report runtime image vulnerabilities |
| [#159](https://github.com/isuru6106/GigzLK/pull/159) | 97d571f | ci(dispute): report runtime image vulnerabilities |
| [#158](https://github.com/isuru6106/GigzLK/pull/158) | c12f719 | test(dispute): verify backlog reads during lease updates |
| [#157](https://github.com/isuru6106/GigzLK/pull/157) | 48dc2e2 | test(dispute): measure outbox backlog at scale |
| [#155](https://github.com/isuru6106/GigzLK/pull/155) | b75dc1b | feat(dispute): report unpublished outbox backlog |
| [#154](https://github.com/isuru6106/GigzLK/pull/154) | 14c6597 | feat(dispute): count internal outbox outcomes |
| [#147](https://github.com/isuru6106/GigzLK/pull/147) | 864a013 | feat(dispute): add private response storage |
| [#146](https://github.com/isuru6106/GigzLK/pull/146) | 1229757 | fix(ml): address patchable runtime image findings |
| [#145](https://github.com/isuru6106/GigzLK/pull/145) | b61e793 | fix(ml): move runtime image to Debian 13 |
| [#144](https://github.com/isuru6106/GigzLK/pull/144) | b38b7e7 | ci(ml): report runtime image vulnerabilities |
| [#141](https://github.com/isuru6106/GigzLK/pull/141) | 663808f | ci(platform): smoke-test shared Compose services |
| [#138](https://github.com/isuru6106/GigzLK/pull/138) | 245573a | ci(platform): validate local Compose loopback bindings |
| [#135](https://github.com/isuru6106/GigzLK/pull/135) | 2b1ab5c | test(ml): evaluate offline retrieval score floors |
| [#130](https://github.com/isuru6106/GigzLK/pull/130) | 129ac46 | test(ml): report no-match retrieval outcomes |
| [#127](https://github.com/isuru6106/GigzLK/pull/127) | 7251158 | feat(dispute): add isolated single-attempt outbox worker |
| [#121](https://github.com/isuru6106/GigzLK/pull/121) | c37fb8d | feat(dispute): add durable outbox publication tracking |
| [#120](https://github.com/isuru6106/GigzLK/pull/120) | 9174802 | fix(dispute): authorize review mutations after case row lock waits |
| [#118](https://github.com/isuru6106/GigzLK/pull/118) | e044240 | feat(dispute): add candidate stable principal scope encoding |
| [#116](https://github.com/isuru6106/GigzLK/pull/116) | 1262834 | feat(dispute): add isolated authorized case summary reads |
| [#111](https://github.com/isuru6106/GigzLK/pull/111) | 6f61b6a | feat(dispute): separate new mutation and replay authorization |
| [#110](https://github.com/isuru6106/GigzLK/pull/110) | 08884f2 | feat(dispute): add isolated authorization application boundary |

## Evidence references

- [PR #68: isolated vector checks](https://github.com/isuru6106/GigzLK/pull/68)
- [PR #70: retrieved-worker assessments](https://github.com/isuru6106/GigzLK/pull/70)
- [PR #71: retrieved-job assessments](https://github.com/isuru6106/GigzLK/pull/71)
- [PR #73: checklist recovery](https://github.com/isuru6106/GigzLK/pull/73)
- [PR #74: relevance evaluation](https://github.com/isuru6106/GigzLK/pull/74)
- [PR #75: expanded relevance fixtures](https://github.com/isuru6106/GigzLK/pull/75)
- [PR #76: optional suitability filters](https://github.com/isuru6106/GigzLK/pull/76)
- [PR #81: filtered retrieval checks](https://github.com/isuru6106/GigzLK/pull/81)
- [PR #82: recommendation API proposal](https://github.com/isuru6106/GigzLK/pull/82)
- [PR #83: recorded mock-scope decisions](https://github.com/isuru6106/GigzLK/pull/83)
- [PR #84: synthetic frontend fixtures](https://github.com/isuru6106/GigzLK/pull/84)
- [PR #86: survey importer](https://github.com/isuru6106/GigzLK/pull/86)
- [PR #88: offline payment baseline](https://github.com/isuru6106/GigzLK/pull/88)
- [PR #89: progress after payment baseline](https://github.com/isuru6106/GigzLK/pull/89)
- [PR #90: payment dataset preparation](https://github.com/isuru6106/GigzLK/pull/90)
- [PR #91: payment review validation](https://github.com/isuru6106/GigzLK/pull/91)
- [PR #92: exploratory payment candidate export](https://github.com/isuru6106/GigzLK/pull/92)
- [PR #95: offline payment pipeline progress](https://github.com/isuru6106/GigzLK/pull/95)
- [PR #96: Dispute foundation and API proposal](https://github.com/isuru6106/GigzLK/pull/96)
- [PR #97: Dispute persistence and integration proposals](https://github.com/isuru6106/GigzLK/pull/97)
- [PR #101: isolated Dispute service scaffold](https://github.com/isuru6106/GigzLK/pull/101)
- [PR #102: Dispute PostgreSQL persistence foundation](https://github.com/isuru6106/GigzLK/pull/102)
- [PR #103: case, history and outbox persistence](https://github.com/isuru6106/GigzLK/pull/103)
- [PR #105: atomic internal case mutations](https://github.com/isuru6106/GigzLK/pull/105)
- [PR #106: durable internal mutation idempotency](https://github.com/isuru6106/GigzLK/pull/106)
- [Verified ML CI commit 012838e](https://github.com/isuru6106/GigzLK/commit/012838e)
- [Latest confirmed local main bdf15ca](https://github.com/isuru6106/GigzLK/commit/bdf15ca)
- Hosted ML verification: run #39, manually triggered on main at 012838e;
  successful test-and-build job shown in the supplied screenshot.
- Historical PR #106 local Dispute verification passed 32 ordinary and
  30 database tests. Later hosted evidence is recorded in the reconciliation.
- [Planning Issue #51](https://github.com/isuru6106/GigzLK/issues/51)
- [Dispute tracking Issue #98](https://github.com/isuru6106/GigzLK/issues/98)

Repository documentation:

- docs/api/recommendations-v1.md
- docs/ml/vector-prototype-v1.md
- docs/ml/worker-survey-import-v1.md
- docs/ml/payment-baseline-v1.md
- docs/ml/payment-dataset-preparation-v1.md
- docs/ml/payment-review-validation-v1.md
- docs/ml/payment-candidate-policy-v1.md
- ml-service/evaluation/README.md
- docs/architecture/dispute-foundation-v1.md
- docs/architecture/dispute-data-model-v1.md
- docs/api/disputes-v1.md
- docs/api/dispute-payment-coordination-v1.md
- docs/events/dispute-events-v1.md
- services/dispute/README.md

Workflow definitions:

- .github/workflows/ml-service.yml
- .github/workflows/dispute-service.yml
- .github/workflows/dispute-persistence.yml

References record the supplied PR, terminal, document and CI evidence.

Merge status is not a substitute for required review, passing CI or live tests.

The successful ML main-branch CI run does not establish that each earlier

PR had passing checks or the required review before merge.

Private datasets, review worksheets and fitted outputs must remain outside

Git history.

Login issuance, refresh and live integration are not approved by this checklist.

Their status is governed by the relevant reviewed contracts and implementation.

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
