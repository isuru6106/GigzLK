# Member 2 Step 3.3 Learning bridge status

Baseline origin/main18d3c12, including #365-#376. Receiving bridge implementation/readiness only; normal and production activation remain denied.

- [x] Add strict retained BFF ticket/delegation/custody bridge to existing LearningReadAdmission, with mandatory native Auth verifier and durable original-invocation admission ports.
- [x] Add bounded lookup/capacity handling and protected-local-control owner/epoch/revision/freshness checks; current independent authority remains a mandatory synchronous host input, never application self-attestation.
- [x] Verify162 Learning tests (33 focused bridge),10 native integration,975 Auth unit and95 HTTP; builds/types/lint/syntax/links/whitespace passed. Learning production audit retains3 inherited high findings; dependency files unchanged.
- [ ] Review/install actual encrypted BFF custody/issuance and durable receiving grant/replay registrations. Test providers are fixtures, not production approval.
- [ ] Designate/provide and accept independently protected local revocation/freshness/restore authority and rollback/reconciliation procedures.
- [ ] Agree budgets/keys/TLS and provision/audit reviewed005 with separate owner/runtime identities; run joint BFF/Auth/Learning verification and obtain explicit activation approval.

[Exact bridge exports/ports and remaining gates](../api/member2-learning-read-authority-v1.md#step-33-receiving-bridge-baseline-main18d3c12). Crew dependencies/boundaries, nine-role defaults and protected flags are unchanged.

## Earlier snapshots (historical, retained)

# Member 2 Step 3.2 Crew assignment-handoff status

Snapshot: baseline origin/main eb949a0, after merged #365-#374. Candidate contract hardening only; not live assignment transport approval.

- [x] Strict internal work/outcome/confirmation schemas; byte-limited duplicate-key-safe parsing; exact owner/worker/request/role/shift/revision binding.
- [x] Post-lock and final pre-COMMIT local authorization checks; bounded transport waits; original-operation-only reconciliation; no replacement submission or invitation-as-assignment fallback.
- [x] Verify95 Crew unit/HTTP/contract/PostgreSQL cases, build/types/lint/syntax/links/whitespace. Production audit completed:3 inherited high dependency findings; lockfile unchanged, no clean-audit claim.
- [ ] Members 2/4 accept actual shift-to-Job/accepted-offer mapping, revision mapping, scoped producer/service/worker-consent grants and authoritative Contract transport. Default transport and mutation host remain denied.
- [ ] Learning accepting delegation/custody bridge and protected local freshness/revocation/restore authority.
- [ ] Reviewed provisioning, budgets, joint native verification and explicit activation approval. All protected defaults and nine-role provisioning stay unchanged.

[Exact handoff contract and evidence](../api/member2-crew-assignment-handoff-v1.md). Formal acceptance, implementation evidence and runtime activation are separate checkpoints.

## Earlier snapshots (historical, retained)

# Member 2 Step 3 current checklist

Snapshot: 23 December 2026, baseline origin/main 69271ec (#365-#373 merged). This bounded increment separates implementation from live activation.

- [x] Inspect Job/Worker role contracts, Crew candidate handoff, nine-role defaults and merged Learning delegation/freshness/restore references.
- [x] Tighten exact account/kind eligibility response schema and authority-lookup deadline; no new role, grant, endpoint or default activation.
- [x] Verify 102 Marketplace tests, 9 Marketplace runtime, 3 User tests, 9 User runtime and 1 native eligibility integration; builds/types/lint/syntax/links/audits/whitespace passed. Learning readiness was source-reviewed, not activated.
- [ ] Review actual Crew offer/acceptance/assignment handoff and string/integer revision mapping with Member 4; denied AssignmentTransport remains unchanged.
- [ ] Supply and jointly review Learning receiving invocation/delegation/custody bridge plus protected local revocation/freshness/restore authority and measured budgets. Merged core/BFF code is not live approval.
- [ ] Provision/audit reviewed Learning 005 lock bridge with separate owner/runtime identities in the approved environment, then run joint native BFF/Auth/Learning verification and obtain explicit activation approval.

[Exact contract, boundaries and evidence](../api/member2-step3-job-worker-readiness-v1.md). Source review of readiness is not a new live test. All production/unconfigured gates and unrelated workstreams remain unchanged.

## Earlier snapshots (historical; dates and open statuses below retained)

# Member 2 delivery checklist

Owner: Member 2 ? Auth, User, Job, Application and Contract.
Snapshot: 13 December 2026 (Asia/Colombo), origin/main at `eab3452e8012ecad09129cc91974a4db00e61957`.
Merged: #323 (f8140af), #324 (dfa6e3f), #325 (4235d42), #326 (99a13b8), #327 (eab3452).
Completed below means implemented/tested non-production scope, not production activation.

## Phase 1 ? completed core implementation

- [x] Auth NestJS persistence/migrations, session/admission/replay/recovery foundations;
  isolated JNP-CANCEL-01 settlement/receipt and disclosure barriers preserved.
- [x] User PostgreSQL profile service build/migrations and controlled HTTP composition.
- [x] Marketplace Job/Application PostgreSQL builds/migrations, principal-bound APIs,
  durable accepted-offer custody, transactional outbox and bounded retry implementation.
  Job/Application remain in Marketplace; no duplicate services.
- [x] Contract build/migrations, immutable accepted snapshots, assignment lookup,
  retained handoff journal and candidate outbox persistence.

## Phase 2 ? completed bounded non-production implementation

- [x] Auth -> User -> Marketplace native HTTP adapter composition: JWKS/session
  validation, User eligibility and independent local domain/restore checks.
- [x] Marketplace -> Contract accepted-offer HTTP handoff and original-key result
  reconciliation (#323): immutable caller/offer/revision binding, native replay,
  post-signing current-authority recheck and retained uncertain-operation identity.
- [x] Bounded independently scoped consumer assertions/read transports (#324): fresh
  assertions per explicit attempt, exact caller/audience/action/resource bindings,
  signing/HTTP/body deadline enforcement and post-signing revocation checks.
  #325 adds Learning/Crew bounded signing/read inputs; #327 fixes joint verification
  boundaries. These candidate adapters do not install accepting production authority.
- [x] Exact five-field APPROVED completion binding in Payment/Reviews candidate
  projections: assignmentId, contractRevision, submissionId, submissionRevision,
  approvalId. Status is a separate response discriminator. This is not the complete
  Payment release evidence (approvedAt/approvedBy/worker) or Reviews eligibility.
- [x] Restricted PostgreSQL database-role isolation for User/Marketplace/Contract:
  separate migrator/runtime LOGIN roles, explicit grants and cross-database/DDL
  denial are covered by the existing owned fixture. Verified on the #325-inclusive
  snapshot; #325 itself adds consumer wiring, not a production DB role deployment.
- [x] Membership participant/recipient UUIDs bound to persisted assignment parties;
  foreign IDs/duplicates rejected, authorised subsets and cross-collection overlap kept.
- [x] Contract outbox authority revalidation after real lock waits; original identities,
  rollback on revocation and disabled database/outbox defaults preserved.

## Phase 3 ? next steps (not complete)

- [ ] VPS production database schema/migration and least-privilege role deployment,
  including separate provisioning/revocation ownership and migration rollout review.
- [ ] Production runtime consumer authority ratification: issuer/key/audience/action,
  delegation, resource/disclosure scope, freshness, budgets/TLS and protected restore.
  Browser/context/payload custody and accepting Auth authority still require review.
- [ ] Live VPS job-to-contract end-to-end smoke test using deployed dependencies,
  reviewed authority and captured negative-path/reconciliation evidence.
- [ ] Complete accepting replacement workflow/linkage and expanded authoritative
  completion/Payment/Reviews policies. A candidate projection is not business authority.
- [ ] Approve Contract activation/completion event semantics and real Kafka topic/schema
  registrations/ACLs before enabling their implemented default-denying boundaries.
- [ ] Review retention/release, session-reference inventory and retirement independently.

## Phase 4 ? shared project next steps (not complete)

These are tracked dependencies, not a reassignment of Member 1/3/4 ownership.
Member 2 supplies backend/API coordination where needed.

- [ ] Public Landing Page.
- [ ] Technical SEO.
- [ ] PayHere mandatory legal pages: Terms, Privacy, Refund and Contact; review and
  publish actual pages. Merged #326's gated PayHere adapter does not complete them.
- [ ] Marketplace UI screens and their reviewed backend/BFF integration.

## Evidence and limits

- [Native Auth/User composition](../deployment/member2-phase2-runtime-wiring-v1.md),
  [HTTP handoff specification](../contracts/reviewed-non-prod-cross-service-v1.md),
  [handoff/client regression](../../services/marketplace/test/contract-http-handoff.cjs),
  [deferred-signing regression](../../services/marketplace/test/accepted-offer-http-client.cjs).
- [#324 consumer boundary evidence](../deployment/member3-slice4-consumer-wiring-v1.md),
  [bounded consumer regression](../../infrastructure/member3/contract-read-consumers.cjs),
  [Payment exact completion checks](../../services/payment/src/payments/candidate-completion-context.ts),
  [Reviews exact binding tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java).
- [#325 consumer evidence](../api/member4-slice4-consumer-inputs-v1.md),
  [Learning bounded-signing tests](../../services/learning/test/consumer-clients.cjs),
  [Crew bounded-signing tests](../../services/crew-dispatch/test/consumer-clients.cjs),
  [restricted-role fixture](../../infrastructure/member2/check-database-isolation.cjs).
- Earlier #323 correction run: Marketplace 64, Contract 23, runtime 9 each,
  focused client 4 and HTTP/PostgreSQL 8 passed, with Kafka and role isolation.
  Those are historical recorded results, not newly executed tests at this snapshot.
- This documentation sync inspects merged code/tests and merge ancestry only;
  no service tests rerun, environments activated, production grants provisioned,
  source/config/test changes or deployment approval. Default-deny remains intact.

See [remaining work](member2-remaining-tasks.md) and [progress](member2-progress.md).

## Historical checklist — retained from 8 December 2026

The entries below are historical snapshots. Their old open-PR statuses, local heads,
and blockers do not override the current completed-work inventory above.

# Member 2 delivery checklist

Owner: Member 2 - Core Marketplace: Auth, User, Job, Application and Contract.
Evidence reviewed: 8 December 2026 (Asia/Colombo).
Current local head: `eeb8286c1bafa58c816ef53c2dec846154b1556b` (application-detail PR #288).
Verified latest merged Auth milestone: PR #287 at `752005d73fb75383e634c5c9ae0fd0e7cf1957d6`.
Branch: `feat/member2-application-detail` (independent Marketplace milestone).
Remote: `https://github.com/isuru6106/GigzLK`.

Use the [remaining-work tracker](member2-remaining-tasks.md) for delivery order,
prerequisites and acceptance criteria. The [older progress file](member2-progress.md)
is preserved as historical evidence, not a third active tracker.

## 1. Evidence boundaries and legend

- [x] **I/L/ISO, pushed; PR #288 open** Exact application-detail API using existing
  current-session READ_APPLICATIONS and persisted applicant/job-publisher
  membership. Missing/nonparticipant references share concealed 404; existing
  states/history/revisions are preserved. Build and all 46 Marketplace tests
  passed with disposable PostgreSQL/HTTP, including closed-job history, current
  revisions, invalid inputs, unavailable authority and route compatibility.
  No new grant, lifecycle, assignment, Payment or production runtime activation.
  Review: https://github.com/isuru6106/GigzLK/pull/288 at `eeb8286`.
  Hosted CI and merge remain separate checkpoints.

- [x] **I/L/ISO, merged #287** Recovery readiness requires the fence trigger
  in O/A mode and an origin-mode connection; replica-only R and disabled D are
  rejected. Real PostgreSQL trigger-mode regression passed. Checks: 865 unit,
  86 HTTP tests, 58 PostgreSQL groups, lint/types/whitespace. Production gates
  remain unchanged; no trigger setting was changed outside the disposable DB.
  Review: https://github.com/isuru6106/GigzLK/pull/287 at `a78831e`.
  All nine hosted checks passed at `a78831e`, verified 8 December. Merge verified
  at `752005d`; the existing local branch is already checked out at the exact
  PR head. Member 4 reports no blocking finding
  in the focused fix, without rerunning tests. Member 1 acknowledges but has not
  independently reviewed it. Readiness is checked per connection, not pool-wide
  or against later privileged changes. Runtime acceptance remains pending.
- **Member 1 review:** cancellation wire/result mapping is structurally confirmed;
  an accepting BFF adapter and immutable grant/worker handoff remain incomplete.
  BFF CANCEL_ADMISSION must explicitly map to Auth CANCEL_LOGIN, without merging
  grant identities. This is not browser delivery or runtime acceptance.

- [x] **I/L/ISO, merged #286 including both P2 fixes** Recovery cancellation
  runtime: exact worker registration/key/action/scope validation, durable assertion
  replay, immutable local grants with one-way revocation, strict server-only wire,
  bounded DB/processing/concurrency and separate unavailable-by-default readiness.
  Local checks: 863 unit, 86 HTTP tests, 56 PostgreSQL groups. Real HTTP/crypto/
  replay and C-serialized revocation tested; registry provisioning and restore
  gate are synthetic in acceptance tests. Production gate always denies.
  [Runtime contract and blockers](../api/auth-admission-cancellation-fence-v1.md).
  No login/browser/other-service grants activated; remaining seven transports,
  grant provisioner/freshness boundary, measured budgets, protected restore and
  real custody/browser delivery remain joint owner decisions.
  Review: https://github.com/isuru6106/GigzLK/pull/286 at `bbc6661`.
  Dedicated branch excludes the still-open Marketplace PR #285. Local tracker
  hashes were preserved across the unpublished branch-base adjustment; no stashes
  were changed. Merge is verified; joint authority/wire review and activation
  remain separate. All nine hosted checks passed at merged head `bbc6661`.
  Review follow-up: replay-timeout capacity is retained through underlying
  settlement. Non-owner runtime/admin grant locking/column privileges are tested.
  Updated local checks: 865 unit/86 HTTP tests, 57 PostgreSQL groups. Production
  least-privilege deployment proposal still needs review; no grants activated.
  Verified `bbc6661` is an ancestor of current main at merge `e7781b3`; relevant
  fix source/tests/contracts match exactly. No follow-up PR is needed for these
  fixes. Production restore authority still always denies; activation is not approved.

- [x] **I/L/ISO, pushed; PR #285 open** Marketplace participant offer inbox:
  paginated worker/publisher-owned offers under existing `READ_APPLICATIONS`
  current-session authority. Existing states and amount representation preserved;
  expiry metadata is read-only. Build and all 40 Marketplace tests passed against
  disposable PostgreSQL, including participant isolation and HTTP denial cases.
  No new grant, lifecycle, Contract assignment or Payment mutation enabled.
  Review: https://github.com/isuru6106/GigzLK/pull/285 at `1b9f81f`.
  Hosted CI and merge remain separate checkpoints.
- **Review checkpoint:** Member 4 reported #284's finding resolved for the
  isolated implementation and verified its merge/nine hosted checks. No tests
  were rerun by the reviewer. Revocation after the check, runtime registration,
  freshness, budgets/timeouts, rollout and protected restore remain open.

- [x] **I/L/ISO, merged #284** Recovery authority now carries immutable
  per-request worker/grant identity separately from cancellation scope. Current
  checks receive exact issuer/subject/audience, grant ID/version/action/interval.
  822 unit/82 HTTP tests and 50 PostgreSQL groups; synthetic registry tests two
  independently revocable grants for the same worker/scope during lock waits.
  No accepting registry, freshness policy, runtime grant or live adapter enabled.
  Review: https://github.com/isuru6106/GigzLK/pull/284 at `7825751`.
  Merge verified at `ea7ed2b`; all nine hosted checks passed at `7825751`.

- [x] **I/L/ISO, merged #280** Durable absent-admission cancellation fence:
  immutable caller/context/namespace/epoch/component scope, restrictive FK,
  reservation insert guard, separately authorized post-deadline cancellation
  reusing the existing writer, no credentials or accepting route. Local checks:
  815 unit/82 HTTP tests and 49 PostgreSQL groups (synthetic authority/budgets).
  Scope/evidence: [admission fence](../api/auth-admission-cancellation-fence-v1.md).
  Grant registration, wire mapping, production headroom/timeout/restore and
  rollout remain open; no session retirement is approved.
  Review: https://github.com/isuru6106/GigzLK/pull/280 at `0a62ab9`.
  Merge verified at `a27a51f`; all nine hosted checks passed at `0a62ab9`.
  Joint live acceptance remains incomplete.

- [x] **I/L/ISO, merged #267** Marketplace publisher-owned job list:
  current-session `READ_OWN_JOBS` authority, account-derived owner filter,
  OPEN/CLOSED history and bounded UUID pagination; no new lifecycle or write
  permission. Marketplace build and 34 tests passed with disposable PostgreSQL.
  New tests cover cross-owner isolation, pagination, bad input and denied/
  unavailable authority. Runtime business routes remain disabled.
  Review: https://github.com/isuru6106/GigzLK/pull/267 at `37d9cc5`.
  Merge verified at `595be1f`; live runtime integration remains separate.
- **Review checkpoint:** Member 1 supports #264–#266's isolated contract direction;
  Member 4 reported no blocking defect in that reviewed scope through `ea7cfec`.
  Neither reviewer reran/reproduced all reported test totals. Live grants,
  context/payload proof, BFF continuity, budgets and restore authority remain open.

- [x] **I/L/ISO, merged #266** One-time verification-to-issuance workflow:
  resolves one binding, spends the durable claim before password work outside
  locks, then signs/commits using that same binding. No automatic retries and no
  live wiring. 811 unit/82 HTTP tests and 44 PostgreSQL groups passed, including
  duplicate, invalid-password, uncertain acknowledgement and replica races.
  Live context/payload authority, abuse controls and browser recovery remain open.
  Review: https://github.com/isuru6106/GigzLK/pull/266 at `ea7cfec`.
  Merge verified at `cee78b0`; all nine hosted checks passed at `ea7cfec`.
  Live acceptance remains incomplete.

- [x] **I/L/ISO, merged #265** Access-only login issuance: local signing,
  session insertion and COMMITTED transition share the existing transaction.
  Default-denying authority, final token deadline check, no token replay/storage
  or refresh issuance. 799 unit/82 HTTP tests and 41 PostgreSQL groups passed;
  real RSA verification, rollback, uncertain commit and both logout orders tested.
  No live endpoint or browser integration. Workflow follow-up is recorded above.
  Review: https://github.com/isuru6106/GigzLK/pull/265 at `b78f0f2`.
  Merge verified at `fa167e8`; local verification evidence remains distinct from live acceptance.

- [x] **I/L/ISO, merged #264** Login-reference adapter and shared types:
  separately authorized caller/context-bound metadata lookup and exact-attempt
  logout reuse existing terminal cancellation. No credential issuance, refresh,
  browser delivery or accepting runtime wiring is enabled. Review contract:
  [login reference slice](../api/marketplace-login-reference-slice-v1.md).
  Local evidence: 790 unit and 82 HTTP tests; production/focused-spec typing and
  focused lint passed. All 38 disposable PostgreSQL groups passed, including
  current permission loss after observed lock waits for lookup and logout.
  Review: https://github.com/isuru6106/GigzLK/pull/264 at `47f8fc4`.
  Merge verified at `47d85bf`; all nine hosted checks passed at `47f8fc4`.
  Live credential issuance and browser integration remain incomplete.

- [x] **I/L/ISO, merged #263** Single-use reset-proof migration and internal
  issue/consume service: digest-only storage, explicit expiry, current caller
  permission and account/email/version binding. Atomic consumption updates the
  password and both versions and revokes Marketplace sessions. 778 unit tests,
  33 PostgreSQL groups and 82 HTTP tests passed, including rollback, replay and concurrent use.
  Candidate proof format, live delivery, TTL, retention, abuse controls and result
  recovery remain open; default authority denies and no endpoint is mounted.
  Review: https://github.com/isuru6106/GigzLK/pull/263 at `8b73b84`.
  GitHub verification on 7 December: all nine checks passed at `8b73b84`.
  Merge verified on 7 December at `a884a9c`; live integration remains incomplete.

- [x] **I/L/ISO, merged #262** Internal password-change transaction replaces
  the hash, advances credentialVersion/Marketplace generation and revokes current
  Marketplace sessions atomically, with deny-by-default proof/action ports.
  Fresh evidence: 757 unit, 82 HTTP and 28 PostgreSQL groups passed; static checks
  passed. No endpoint/reset flow; recent-auth, global audience policy, result
  recovery and future refresh-family invalidation remain open.

- [x] **I/L/ISO, merged #260** Marketplace authentication-generation fence:
  counter captured before password verification, required by all three session
  writers and advanced atomically by internal session revocation. Fresh checks:
  731 unit tests, 82 HTTP tests, 24 PostgreSQL groups, focused static checks and
  Java-to-Auth/Contract rehearsal passed. Migration tested only in disposable
  fresh/populated databases; password credentialVersion remains separate.
- [ ] **B** Live migration/rollout must coordinate every issuance replica. Full
  logout-all still needs current authority, audience/action acceptance, uncertain
  result recovery and future refresh-family participation; no endpoint enabled.

- [x] **I/L/ISO, local/uncommitted** Internal Marketplace session revocation
  implemented with deny-by-default identity/current-permission ports, C/A/ordered-S
  locking and atomic statement-time eligibility/revocation. Fresh evidence:
  701 unit tests and 21 PostgreSQL groups passed, including rollback, scope,
  permission changes during waits and both creation/revocation orders.
- [ ] **B** This is not complete logout-all: no accepting endpoint/grant, durable
  result receipt or future refresh-family invalidation. The new generation fence
  supersedes the earlier in-flight-issuance gap; exact action/scope still needs review.

Current status reconciled after PR #256. The earlier c71dbd0/5f640bf snapshots
are historical; they are not current HEAD. The tracker itself remains local and
untracked, but code marked merged below is published. No checks were rerun for
this reconciliation.

- [x] **I/M** Refresh generator/parser merged in #244; purpose-separated SHA-256
  digest and open-job detail API merged in #251. Earlier local primitive evidence:
  49 refresh tests; Marketplace build and 29 default regression tests passed.
- [x] **I/M/L/ISO** Candidate persistence harness merged in #253. Its initial
  16-group run used real base migrations/candidate DDL in disposable PostgreSQL.
  SQL is now exercised in isolation, not an enabled production migration.
- [x] **I/M/CI** Independent persistence-review CI job merged in #254; the job
  and Auth test/build check both passed at that PR's tested head.
- [x] **I/M/L/CI** Session creation and recovery mutations now take control first
  (#256). Local evidence: 688 unit tests, 82 HTTP tests and 18 PostgreSQL groups;
  focused lint/production typing passed. After merging main 3c79f15, the full
  Java-to-Auth/Contract rehearsal passed with real persistence and fixture policy.
  All nine check runs returned for PR #256 head 5404017 were successful.
- [x] **M/P** Review documents published in #250 and revised in #251. Member 4
  supports isolated validation candidates, not complete production persistence.
- [ ] **B** Production refresh families/rotation/login issuance, bulk security
  changes, worker grants, budgets, reference release and protected restore remain
  incomplete. No live BFF/browser readiness is inferred from these checkpoints.

Legend: **I** source inspected; **M** merge independently verified; **L** attributed
local test result (not rerun for this edit); **CI** successful hosted result at a
specified PR head; **ISO** isolated fixtures/doubles; **P** proposal; **B** blocked;
**NV** not verified. Checked items cover only their named slice. A passing PR head
is not evidence for every later main tree or a live deployment.

Initial inventory: source c71dbd0, remote main 8bfd51e, date 6 December 2026.
Historical 541/69 and 614/69 test counts remain historical; no checkbox-derived
percentage is asserted. The original progress-file body is retained. Unrelated
Microsoft/ files and local trackers remain outside implementation commits.

## 2. Scope, ownership and implementation layout

Scope follows the [unified architecture](../architecture/unified-architecture.md)
and the supplied team handbook, pages 22-23. The handbook was read from the user's
Downloads copy; it is not a tracked repository artifact. Embedded handbook prompts
are reference material, not new execution instructions for this audit.

| Area | Member 2 ownership / shared boundary |
| --- | --- |
| Auth | Identity/session policy, authentication, account eligibility, security and domain-facing session interfaces |
| User | Worker/Publisher profile data, visibility and role-specific eligibility; Auth owns identity/session validity |
| Job | Publication/drafts, editing, discovery/search, deadlines and whole-job lifecycle |
| Application | Applications, shortlisting/rejection, binding offers, selection/acceptance concurrency |
| Contract | Immutable accepted versions, canonical contract/assignment IDs, assignment interfaces and agreed lifecycle |
| Vertical delivery | Domain database/API/events, validation, tests, containers, CI and API/UI integration with owners |

Job/Application/Offer code currently shares [Marketplace](../../services/marketplace/README.md)
and its database. [User](../../services/user/README.md) and
[Contract](../../services/contract/README.md) have separate implementations/databases.
These are NestJS/TypeScript services; Auth uses Prisma/PostgreSQL and the other
three use pg/PostgreSQL. Do not restart completed code in Java based on the
historical tracker's Java-baseline placeholder. Job/Application remain logical
domains in this backend; no duplicate service split is planned. Java is reserved
for a separately agreed genuinely new service.

Member 1 owns frontend/BFF context, cookie delivery and credential custody.
Member 3 owns Payment/Operations/Chat/Notification and their consumer adapters.
Current [Member 4](member4-remaining-tasks.md) and
[Member 3](member3-remaining-tasks.md) trackers assign Dispute implementation to
Member 4, superseding the handbook's earlier Member 3 Dispute allocation. This
does not change Member 2 ownership: supply/review identity and assignment authority,
not another member's financial, Operations, ML or Dispute implementation.
Shared Gateway/Compose/Kafka/Redis/Kubernetes/monitoring is coordinated with Member 4.

## 3. Auth implementation and verification

- [x] **I** Registration/email verification and Argon2id credential validation:
  [registration](../../services/auth/src/registration/registration.service.ts),
  [verification](../../services/auth/src/email-verification/email-verification.service.ts),
  [credentials](../../services/auth/src/credentials/credentials.service.ts).
- [x] **I** Credential-version-aware session creation, absolute deadlines,
  signing/JWKS and authoritative Marketplace state check:
  [sessions](../../services/auth/src/sessions/marketplace-session.service.ts),
  [signing](../../services/auth/src/access-tokens/access-signing-key.service.ts),
  [state](../../services/auth/src/sessions/marketplace-session-state.service.ts).
- [x] **I/ISO** Service assertion identity/audience/operation admission and durable
  replay: [HTTP authority](../../services/auth/src/service-auth/internal-auth-http.service.ts),
  [replay](../../services/auth/src/service-auth/assertion-replay.service.ts).
- [x] **I/M/ISO** Operations receives only session-check permission (#228), not
  login/refresh/logout or domain-action authority. [HTTP tests](../../services/auth/test/operations-session-check.e2e-spec.ts)
  use state/replay doubles; distinguish them from the real-persistence check below.
- [x] **I/M/CI/ISO** [Operations HTTP PostgreSQL check](../../services/auth/scripts/check-operations-session-http.cjs)
  uses real Nest/key loaders/session/replay storage (#231). Controlled table-lock
  timeouts simulate unavailability; it is not deployed Operations integration.
- [x] **I/ISO** Admission/reservation/verification/session, attempt cancellation and
  recovery primitives: [reservation](../../services/auth/src/sessions/auth-admission-reservation.service.ts),
  [verification ownership](../../services/auth/src/sessions/auth-admission-verification.service.ts),
  [session](../../services/auth/src/sessions/auth-admission-session.service.ts),
  [cancellation](../../services/auth/src/sessions/auth-admission-cancellation.service.ts),
  [recovery](../../services/auth/src/sessions/auth-session-recovery.service.ts).
- [x] **I/M/ISO** Activation acknowledgement and race protection supersede the old
  unfinished-draft label: [service](../../services/auth/src/sessions/auth-activation-acknowledgement.service.ts),
  [unit cases](../../services/auth/src/sessions/auth-activation-acknowledgement.service.spec.ts),
  [PostgreSQL race checks](../../services/auth/scripts/check-auth-activation-races.cjs), #119.
- [x] **I/M/ISO** Retention release/cleanup hardening exists (#132):
  [authority/service](../../services/auth/src/sessions/auth-activation-retention.service.ts),
  [cleanup](../../services/auth/src/sessions/auth-activation-cleanup.service.ts),
  [PostgreSQL scenarios](../../services/auth/scripts/check-auth-activation-retention.cjs).
  Default release authority is unavailable; tests include synthetic authority/session removal.
- [x] **I** Namespace/epoch, quota and isolated maintenance logic with test/scripts:
  [namespace](../../services/auth/src/sessions/auth-admission-namespace.service.ts),
  [maintenance checks](../../services/auth/scripts/check-auth-admission-maintenance.cjs),
  [epoch-race checks](../../services/auth/scripts/check-auth-admission-epoch-race.cjs).
- [ ] **P/B** Complete admitted login orchestration and one atomic session + refresh
  hash + signing + COMMITTED issuance path. The [mounted module](../../services/auth/src/app.module.ts)
  and [schema](../../services/auth/prisma/schema.prisma) do not establish it.
- [x] **I/M/ISO** Canonical refresh token format and versioned SHA-256 digest helper:
  [implementation](../../services/auth/src/refresh/refresh-token-digest.ts), #244/#251.
  Parsing/digest calculation does not authenticate a current credential.
- [ ] **P/B** Refresh family/operation persistence, rotation/reuse policy, token-based logout,
  logout-all, password change/reset revocation, account RBAC and complete abuse controls.
- [ ] **P/B** Independent Admin identity/session lifecycle, scoped permissions,
  MFA enrollment/challenge/recovery/reset and step-up freshness. A BFF permission
  entry or profile kind is not an implemented Admin/RBAC system.
- [ ] **B** Live reference-resolution/permanent-fencing authority, associated-session
  retirement and end-to-end bounded retention. Cleanup preserves associated sessions;
  synthetic removal is not an implemented retirement operation.
- [ ] **P/B** Strict physical acknowledgement/issuance COMMIT-before-deadline guarantee;
  final SQL clock checks do not prove it. Byte budgets, unresolved-reference bounds,
  protected restore authority and production maintenance scheduling remain open.

## 4. User profile implementation and integration

- [x] **I/M/ISO** Separate profile database, canonical Auth account UUID mapping,
  Worker/Publisher kinds, display name/bio, visibility and ACTIVE/WITHDRAWN state:
  [profiles](../../services/user/src/profiles.ts),
  [migration](../../services/user/migrations/001_profiles.sql), #217.
- [x] **I/ISO** Owner revision-controlled updates, discovery allowlist, hidden/missing
  concealment and role-specific eligibility:
  [HTTP module](../../services/user/src/user-http.module.ts),
  [PostgreSQL/HTTP cases](../../services/user/test/profiles.cjs).
- [x] **I/M/ISO** Marketplace eligibility service assertion/replay adapter (#220):
  [authority](../../services/user/src/user-service-authority.ts),
  [tests](../../services/user/test/service-authority.cjs).
  Its user-authentication callback still needs a live implementation.
- [x] **I/M/ISO** Signed Marketplace/User eligibility integration (#222):
  [test](../../services/marketplace/test/user-profile-integration.cjs),
  [permission adapter](../../services/marketplace/src/user-profile-write-authority.ts).
- [ ] **B** Wire live user-session/delegation verification, eligibility callers,
  withdrawal-versus-mutation freshness and field-level disclosure policy.
- [ ] **Remaining** Photo/secure portfolio, canonical skills, experience/education/
  certifications/languages, availability, preferred locations/pay, verification,
  reputation references and Publisher business/history/spending/preferred workers.
- [ ] **Remaining** Reviewed moderation, deletion/tombstones, source revisions/events,
  ML source interface and frontend profile delivery. Do not treat profile readiness
  as independent verification or an Admin badge.

## 5. Jobs, drafts and discovery

- [x] **I/M/ISO** Publication/idempotency, Publisher ownership, revision edits,
  OPEN/CLOSED lifecycle and UUID pagination:
  [provider](../../services/marketplace/src/marketplace.ts),
  [HTTP](../../services/marketplace/src/marketplace-http.module.ts), #181/#225.
- [x] **I/M/CI/ISO** Literal keyword and inclusive LKR minor-unit budget filters,
  OPEN-only results, validation and pagination (#237):
  [search tests](../../services/marketplace/test/job-search.cjs).
- [x] **I/M/CI/ISO** Private Publisher drafts, owner list/read/edit, revision checks
  and atomic same-UUID publication/retry recovery (#238):
  [provider](../../services/marketplace/src/job-drafts.ts),
  [migration 005](../../services/marketplace/migrations/005_job_drafts.sql),
  [concurrency/HTTP cases](../../services/marketplace/test/job-drafts.cjs).
- [ ] **Remaining** Category/skills/location, work date/start/end, distinct application
  deadline, detailed worker requirements and configurable capacity interfaces.
  Capacity persistence exists, but its configuration UI/API is not complete.
- [ ] **P/Remaining** Deadline/expiry/archive/cancellation and whole-job completion
  rules. Map the handbook ACTIVE/APPLICATIONS_CLOSED/EXPIRED/ARCHIVED vocabulary
  explicitly to current OPEN/CLOSED; do not silently rename persisted states.
- [ ] **Remaining** Additional filters/sorting, approved semantic-search integration,
  draft deletion/expiry policy, audit/event publication and frontend job flows.

## 6. Applications, offers and Contract authority

- [x] **I/M/ISO** Application submission, one application per worker/job, exact retries,
  withdrawal, Publisher shortlist/rejection, owner lists and revision conflicts
  (#181/#226): [providers](../../services/marketplace/src/marketplace.ts),
  [PostgreSQL/HTTP cases](../../services/marketplace/test/marketplace.cjs).
- [x] **I/M/ISO** Binding offers/accept-or-decline, immutable terms, expiry checks,
  serialized capacity reservation and accepted evidence (#227):
  [offers](../../services/marketplace/src/offers.ts),
  [migration 004](../../services/marketplace/migrations/004_offers.sql).
- [x] **I/M/CI/ISO** Offer-to-Contract regression in CI (#232):
  [separate-database test](../../services/marketplace/test/offer-contract-integration.cjs).
  Marketplace HTTP is real; write/service authority is synthetic and the source
  adapter is in-process. Final expiry SQL is not physical COMMIT-before-expiry proof.
- [x] **I/M/ISO** Contract-owned immutable accepted snapshots, separate stable
  contract/assignment UUIDs and idempotent imports (#227):
  [Contracts](../../services/contract/src/contracts.ts),
  [immutable storage](../../services/contract/migrations/001_accepted_contract.sql).
- [x] **I/M/ISO** Lookup-only Operations service authority with durable replay,
  distinct Contract audience and required resource-scope policy (#229):
  [HTTP transport](../../services/contract/src/contract-http.module.ts),
  [authority](../../services/contract/src/operations-assignment-authority.ts),
  [real PostgreSQL tests](../../services/contract/test/assignment-http.cjs).
- [ ] **B** Live source/import handoff, reviewed acceptance-recording authority,
  worker dispatch and live Operations integration. Java consumer clients and an
  isolated real-persistence rehearsal exist (#240/#242/#243); their runtime grants
  and inbound/action policy wiring remain pending. Persisted handoff is not a
  running delivery worker or a published Kafka event.
- [ ] **Remaining** Full selection/negotiation/offer-change policy and explicit
  handbook/current application lifecycle mapping; do not invent SELECTED or
  CONTRACT_CREATED transitions where they are not implemented.
- [ ] **P/B** Contract schedule/location/deliverables/cancellation/revision/platform
  terms, amendments and lifecycle transitions. Preserve accepted versions/history.
- [ ] **B** Action-specific membership/disclosure rules and resource scope; distinct
  assignment and accepted-contract revisions, freshness and mutation/disclosure races.
  Both revisions currently equal 1; CONTRACT_ACCEPTED proves neither funding nor readiness.
- [ ] **B** Operations scheduling/attendance/submission/approval, exact approval-to-
  Payment binding, Chat participants, Reviews eligibility and replacement link rules.
  Reassignment must not silently transfer schedules, approvals or membership.

## 7. Cross-member contracts, events and frontend

- [x] **M/P** [Dispute cross-service authority proposal](../api/dispute-cross-service-authority-v1.md)
  published in #230; implementation/grants/Admin-MFA/disclosure remain pending.
- [x] **M/P** [Refresh revision 2](../api/marketplace-refresh-v1.md) published in #241.
  Member 1 selected no retained Auth credential responses and BFF custody/cookie
  direction; complete continuity/storage/recovery protocol is not approved.
  Member 4 supports further design subject to hash/key/ordering/retention decisions.
  SHA-256 was subsequently explicitly supported for the isolated primitive and
  implemented/merged in #251; production persistence approval remains separate.
- [ ] **B** Verified BFF implementation PR, bootstrap/reload/tab continuity proof,
  original-attempt recovery, durable cross-replica claims and stale-result rejection.
- [ ] **B** Separate service/delegated/async-worker authority for Payment, Dispute
  and Notification. Operations' session-check/Contract permissions grant none of these.
- [ ] **P/B** Review [Operations assignment revisions](../api/scheduling-assignment-revisions-v1.md),
  [completion/Payment contract](../api/payment-v1.md),
  [Notification/dispute authority](../api/dispute-cross-service-authority-v1.md) and
  [ML source/disclosure contract](../api/recommendations-v1.md) with their owners.
- [ ] **NV/Remaining** Domain outboxes/producers and versioned Auth/User/Job/
  Application/Contract events were not found in inspected service implementations.
  Agree schemas/topics/ACLs/retention/replay with producer/consumer owners before coding.
  Handbook event examples are not deployed topics or approved financial commands.
- [ ] **B/Remaining** Frontend/BFF integration, role-aware error/conflict/uncertainty
  flows and a complete authorized browser-to-contract workflow. No verified
  Marketplace BFF implementation reference was supplied; other members' demos are
  not Member 2 integrated-delivery evidence.

## 8. Documentation, tests and operational readiness

| Runtime | Inspected configuration | Deployment limit |
| --- | --- | --- |
| Auth | [Private Compose overlay](../../infrastructure/docker/compose.auth.yaml): port 3006 and DATABASE_URL from a mounted secret | Shared platform evidence, not credit for Member 2 implementing the Gateway/Compose stack |
| User | [Config](../../services/user/src/runtime-config.ts): USER_DATABASE_URL, default port 3002 | Live user/service authority still unavailable |
| Contract | [Config](../../services/contract/src/runtime-config.ts): CONTRACT_DATABASE_URL, default port 3010 | Architecture proposes host port 3005; reconcile mapping/override before shared startup |
| Combined Marketplace | [Config](../../services/marketplace/src/runtime-config.ts): MARKETPLACE_DATABASE_URL and required PORT; sample 3012 | Separate from the BFF; sample overlaps the architecture's proposed Chat host port |

Architecture ports are host proposals, not necessarily container listener ports.
Contract's isolated default also overlaps proposed Payment host port 3010. These
are mapping decisions, not proof of a currently deployed collision. The
[shared database bootstrap](../../infrastructure/docker/postgres/01-create-service-databases.sh)
defines Job/Application databases separately, not a combined Marketplace database;
agree provisioning/ownership for the current combined slice before shared wiring.

- [x] **I/M/CI/ISO** User/Marketplace/Contract startup, explicit tracked migrations,
  health, safe unavailable defaults, non-root Docker and smoke tests (#233-#235):
  [User runtime](../../services/user/src/runtime.ts),
  [Marketplace runtime](../../services/marketplace/src/runtime.ts),
  [Contract runtime](../../services/contract/src/runtime.ts).
- [x] **I/M/CI/ISO** [Role-isolation rehearsal](../../infrastructure/member2/check-database-isolation.cjs)
  and [runbook](../deployment/member2-runtime-role-isolation.md) (#236), extended for
  draft storage in #238. Actual restricted logins, readiness grant revocation,
  denied DDL/DML/history changes and cross-fixture database connections are tested.
  This does not deploy restricted production/development roles or approve business writes.
- [x] **I/CI** Existing [Auth CI](../../.github/workflows/auth-service.yml),
  [Marketplace CI](../../.github/workflows/marketplace-service.yml),
  [User runtime CI](../../.github/workflows/user-service.yml),
  [Contract CI](../../.github/workflows/contract-service.yml) and
  [isolation CI](../../.github/workflows/member2-database-isolation.yml) contain the
  relevant automated checks. Historical hosted evidence is listed below.
- [ ] **Remaining** Deployment roles/grants, populated-database migration adoption,
  shared Compose/network/port wiring, deployed key registration and rotation.
  Marketplace requires an explicit port; sample 3012 is not a deployment agreement.
- [ ] **B/Remaining** Restore/revocation fences, bounded cleanup/worker references,
  load/byte budgets, monitoring/overdue-work alerts, audit logging, security findings
  and staging recovery/cutover evidence. Report-only scans are not zero findings.
- [ ] **B** User/Marketplace/Contract standalone business access remains disabled;
  health/readiness does not establish live domain authority. Auth session checking
  is not a complete login/refresh/logout browser flow.

## 9. Verified merge and hosted evidence register

GitHub metadata was read during this audit. Short merge IDs identify the verified
merge commits; CI links identify the tested PR-head job/run, not the merge tree.
Checks not queried/returned are not invented. Empty check-run results do not prove
that no historical verification ever occurred.

| Milestone / verified PR | Merge | Verification scope |
| --- | --- | --- |
| [#119 acknowledgement races](https://github.com/isuru6106/GigzLK/pull/119) | 83b96b8 | M; no check runs returned for queried historical head |
| [#132 retention hardening](https://github.com/isuru6106/GigzLK/pull/132) | afbc795 | M; historical local results retain their original attribution |
| [#181 jobs/applications](https://github.com/isuru6106/GigzLK/pull/181) | 426f468 | M; implementation/test definitions inspected |
| [#217 profiles](https://github.com/isuru6106/GigzLK/pull/217) | aef4a86 | M; isolated profile slice |
| [#220 eligibility authority](https://github.com/isuru6106/GigzLK/pull/220) / [#222 integration](https://github.com/isuru6106/GigzLK/pull/222) | 87a14f6 / 0d21a36 | M; real signatures/replay, synthetic user authority |
| [#225 job lifecycle](https://github.com/isuru6106/GigzLK/pull/225) / [#226 applications](https://github.com/isuru6106/GigzLK/pull/226) | 6a0593a / 644f0d1 | M; isolated domain/HTTP slices |
| [#227 offers/Contract](https://github.com/isuru6106/GigzLK/pull/227) | 9bda612 | M; source and authority ports are not live transport |
| [#228 Operations Auth](https://github.com/isuru6106/GigzLK/pull/228) / [#229 assignment lookup](https://github.com/isuru6106/GigzLK/pull/229) | 64bde65 / 2738e64 | M; receiver foundations, no enabled consumer integration |
| [#230 authority proposal](https://github.com/isuru6106/GigzLK/pull/230) | 1ae82d8 | M/P; document publication, not policy acceptance |
| [#231 real Auth HTTP persistence](https://github.com/isuru6106/GigzLK/pull/231) | b21c872 | CI: [Auth job](https://github.com/isuru6106/GigzLK/actions/runs/47557389605/job/145790643825), PR head 725ad33 |
| [#232 offer/Contract CI](https://github.com/isuru6106/GigzLK/pull/232) | 7d4a202 | CI: [handoff job](https://github.com/isuru6106/GigzLK/actions/runs/47558324064/job/145793567625), c6c38e6 |
| [#233 Contract runtime](https://github.com/isuru6106/GigzLK/pull/233) | 5fdda63 | CI: [runtime job](https://github.com/isuru6106/GigzLK/actions/runs/47559561226/job/145797437405), 85f1dd8 |
| [#234 User runtime](https://github.com/isuru6106/GigzLK/pull/234) | e5c9083 | CI: [runtime job](https://github.com/isuru6106/GigzLK/actions/runs/47560753935/job/145801213831), 511a069 |
| [#235 Marketplace runtime](https://github.com/isuru6106/GigzLK/pull/235) | 7b92ab0 | CI: [runtime job](https://github.com/isuru6106/GigzLK/actions/runs/47561765298/job/145804418841), e7ce1a9 |
| [#236 database isolation](https://github.com/isuru6106/GigzLK/pull/236) | 08afce0 | CI: [isolation job](https://github.com/isuru6106/GigzLK/actions/runs/47562972303/job/145808243190), db68683 |
| [#237 search](https://github.com/isuru6106/GigzLK/pull/237) | 0816f56 | CI: [Marketplace checks](https://github.com/isuru6106/GigzLK/actions/runs/47564112619/job/145811862305), 7dac436 |
| [#238 drafts](https://github.com/isuru6106/GigzLK/pull/238) | b0b55bc | CI: [tests](https://github.com/isuru6106/GigzLK/actions/runs/47565755831/job/145817028910), [runtime](https://github.com/isuru6106/GigzLK/actions/runs/47565755831/job/145817028823), [isolation](https://github.com/isuru6106/GigzLK/actions/runs/47565755834/job/145817028860), a66a3e7 |
| [#239 refresh v1](https://github.com/isuru6106/GigzLK/pull/239) / [#241 review record v2](https://github.com/isuru6106/GigzLK/pull/241) | 647c1e4 / 8bfd51e | M/P; #241 head c71dbd0 has no returned check runs; documentation only |
| [#244 token format](https://github.com/isuru6106/GigzLK/pull/244) | 4cd1fb9 | M; isolated format helper |
| [#250 persistence review](https://github.com/isuru6106/GigzLK/pull/250) | 30a23f2 | M/P; candidate documents, not persistence approval |
| [#251 digest, job detail and review revisions](https://github.com/isuru6106/GigzLK/pull/251) | 05c19f6 | M; nine successful checks at eb2ca92 |
| [#253 persistence harness](https://github.com/isuru6106/GigzLK/pull/253) | 79149ff | M; eight successful checks at cd9ffda; new runner initially local-only |
| [#254 persistence CI](https://github.com/isuru6106/GigzLK/pull/254) | eaaa788 | M/CI; Auth and new persistence-review jobs successful at dea0843 |
| [#256 control-first session writers](https://github.com/isuru6106/GigzLK/pull/256) | b1a88de | M/CI; nine successful checks at 5404017 |

## 10. Current milestone

Completed checkpoint: Auth control-first session writers merged in #256. All nine
returned checks passed. Candidate DDL has isolated validation and hosted coverage;
complete production persistence is still not approved.

Internal Marketplace session revocation merged in #258 (d3ec0fc, nine successful
checks at 6cc5373). Its separate authentication-generation fence is now locally
implemented/tested. Before an accepting logout-all route, settle current authority,
exact audience/action scope, coordinated rollout and future refresh-family
invalidation. Result-replay and uncertain outcome handling need their own contract.
No public/live flow is authorized here.

Remaining gates:

- Members 1/2: browser/context proof, exact typed adapter, disclosure/revocation
  grants and complete uncertain-outcome/re-login protocol. Synthetic bindings
  establish isolated coordination only; no verified live BFF is claimed.
- Members 2/4: complete writer inventory, bulk membership and password-change/
  logout-all scope, numeric headroom, release/tombstones and protected restore.
- Members 2/3/4: live keys/registration, SCH-07.P1 implementation/error mapping,
  inbound admission and current authorization, followed by joint verification.
- All domains retain full User/Job/Application/Contract/event/frontend/operational
  scope from the remaining-work tracker. Operations grants do not authorize
  Dispute, Payment or Notification.

## Latest review and E6 update — 8 December 2026

- PR #290: documentation corrections published, `5e18b54` -> `e9a4b4c5ada54aed2179ba2d7ee85d520ce9328e`; remains Draft. Control UPDATE(id) removed from both proposed roles; 11000ms phase accounting and <=1000ms permit vs 1500ms transaction/commit/disclosure blockers made explicit. Links the separate E6 evidence.
- Draft PR #292: https://github.com/isuru6106/GigzLK/pull/292; branch `test/member2-recovery-restricted-role`, head `0086deca7a5e79a4a37caac46b2f097f2ef0b728`, main baseline `230f046`. No merge/code dependency on #290.
- Final local E6 verification: `node services/auth/scripts/check-refresh-persistence-review.cjs` passed 68 groups including 10 E6 groups, actual migrations/build, separate restricted runtime/admin LOGIN pools, SQLSTATE 42501 control-ID denial, real HTTP cancellation/replay/fence/session work, rollover, O/A readiness, stale authority, observed wait/revocation races, rollback/permission failure, lost-commit acknowledgement and scoped cleanup. Both CJS syntax checks, document links and whitespace passed. No runtime source or production privileges changed.
- Hosted #292 at last inspection: eight checks successful, one build check running; refresh-persistence-review passed. These are separate from local results.
- PR #291 source-only reviewed at `d5cf41a1161f62a6c7905029fca3bb4c21449895`, base `230f046`; three hosted checks passed. No blocking implementation defect found within the reviewed scope. Evidence limitation: BFF joint pools use owner-authenticated sessions with a NOLOGIN current role (durable-joint.test.ts:51/119/229); Auth uses test-owner credentials. A separate-login BFF boundary rehearsal remains pending. No #291 code executed, branch modified or approval posted.
- Status comments: https://github.com/isuru6106/GigzLK/pull/290#issuecomment-7512855074 and https://github.com/isuru6106/GigzLK/pull/292#issuecomment-7512855926.
- Next owners: Members 2/4 review deployment ACL/provisioner policy and E6; Member 1 supplies BFF credential-boundary evidence; Members 1/4 agree measured budgets and nested ingress deadlines. Independent restore owner is still undesignated; permit/freshness/commit/disclosure semantics remain unapproved. All isolated/production activation gates remain default-deny.
- Root checkout preserved on `docs/member2-recovery-review-inputs` at `5e18b54`; packet/E6 work used two separate temporary worktrees. Existing local tracker contents are preserved; this entry is appended. No stashes applied/dropped, untracked files deleted, PRs merged or auto-merge enabled.
### Merge verification — 8 December 2026

GitHub confirms both PRs merged with the exact reviewed heads:
- #290: head e9a4b4c5ada54aed2179ba2d7ee85d520ce9328e; merge ffaadf3ce917e417efe56c7ae14b275c2eb37dfb.
- #292: head 0086deca7a5e79a4a37caac46b2f097f2ef0b728; merge 1add328040aec3884add73af990b376ec1f99a42.

These merge statuses supersede the earlier Draft/open entries. The E6 restricted-role evidence is now merged; all nine hosted checks passed at its reviewed head. Both members reported no merge blocker for the isolated documentation/test scopes. This does not accept production deployment roles or unlock runtime.

Root checkout remains unchanged at 5e18b54; no branch switch, stash action, deployment, provisioning or activation occurred. Remaining gates: BFF separate-LOGIN evidence and current #291 review; approved freshness/permit/disclosure semantics, measured budgets/ingress deadlines and independently owned protected restore fencing/reconciliation.
### JNP-CANCEL-01 Auth receiver increment — 8 December 2026

Member 2 agrees to Member 4's provisioning/key-custody and independent restore-fence nomination for the disposable test scope only; Member 1/joint review and activation authorization remain separate.

Draft PR #293: https://github.com/isuru6106/GigzLK/pull/293; branch feat/member2-jnp-auth-budgets, head ee2694833501a23ef7f798e63d75744f08bc63e8, main baseline eaae90f6b8f57d72ecf5b65737b7065daf1e0476 (merged #291).

Implemented receiver-local monotonic remaining-time budgets across replay/discovery/cancellation, nested acquisition/transaction/SQL ceilings and late-settlement withholding. Optional local deadline supported by the independent revoker. No wire fields or accepting restore provider added. Disposable E6 Auth configuration now tests overall 6500ms, wait 250ms, transaction 1500ms, statement 750ms, lock 250ms, maxInFlight 1, maxGrantAgeMs 30000.

Final local checks: 872 unit tests / 58 suites, 86 HTTP tests / 9 suites, 70 isolated PostgreSQL groups passed. Changed-file ESLint, strict typecheck of the two changed specs, production TypeScript check, CJS syntax, document links and whitespace passed. Hosted CI is separate; no hosted result claimed here.

Remaining: Member 4's dedicated provisioner and protected enter/settle fence/composition, Member 1's coordinator/receipt phase instrumentation, joint restricted BFF/Auth run, measured margins and explicit environment approval. This increment is not a permit-lifetime or physical-commit fence and does not constitute combined runtime verification. All isolated/production activation stays default-deny. Root checkout and existing files/worktrees/stashes preserved; implementation used an additional isolated temporary worktree. No merge or external teammate message was sent.
### Lifecycle coordination with #294/#295 — 8 December 2026

Source-reviewed #295 README/composition at f10fe56bd7accf9c7073b89def8276afd8553f85 and #294 timing exports at 82b364a0b6a24fa955fc201fedce4bdc55e258a1. No peer code executed or modified. Their 1000ms reserve corrects the earlier 12000ms sum; joint allocation acceptance remains separate.

Updated existing Draft PR #293 to a3f81b0c952b5c05ab4273f47e656481d8c3a583. Exports server-only RecoveryLifecycleContext/Port/Settlement, DenyRecoveryLifecycle and bindRecoveryLifecycle from services/auth/src/recovery-runtime/recovery-lifecycle.ts. Immutable original Auth scope remains stable across grant replacement; entry/COMMIT uncertainty retains identity, rollback after possible COMMIT cannot release it, and fresh exact-ticket reconciliation is separate. Actual cancellation/control-rollover phase hooks deny mismatched scope and guard known lock/write boundaries.

Final local verification: 879 unit tests / 59 suites; 86 HTTP tests / 9 suites; 71 disposable PostgreSQL groups passed, including real restricted-role fence/rollover denial. Changed-file lint, strict lifecycle-spec typecheck, CJS syntax, links and whitespace passed. No hosted result is claimed for this new head yet.

Critical remaining attachment blocker (Members 2/4): Prisma callback return is not immediate SQL COMMIT submission, and its pg adapter commit() method only performs cleanup/release. The exported beforeCommit/settlement methods are proposed ports, not a wired accepting command-boundary executor. Need actual driver submission/acknowledgement integration and tests before #295 domainAttachmentReady can change. Member 1 must map BFF custody lifecycle; Member 4 maps exact context/tickets to its independent fixture fence and reviewed provisioner. All normal providers, production grants and activation remain unchanged/default-deny. Root checkout, existing worktrees, stashes and unrelated untracked files preserved; no peer PR comment or review was posted.
### Actual Auth SQL-driver boundary update — 8 December 2026

Published existing Draft PR #293 at ad42596dff7b86d4d97210e88f120e3ced5d6943 (runtime implementation 8b9ae4283c13bfa8eaf5e3cf7d5bb25d85d58eeb; final test-only acknowledgement-barrier follow-up ad42596). No merge.

createRecoveryDriverExecutor in services/auth/src/recovery-runtime/recovery-driver.ts now binds one immutable lifecycle/transaction to a supplied direct restricted pg LOGIN pool, checks expected role/database and effective privilege boundary, validates immediately before native SQL COMMIT, and records PostgreSQL command acknowledgements rather than Prisma callback/cleanup events. Supports trusted in-process optional RecoveryCancellationAttachment; normal controller still supplies four arguments and normal restore remains default-denying. No wire selector, environment unlock, production grants or migrations.

Unknown COMMIT retains the exact external ticket and Auth local in-flight quarantine; fresh independent reconciliation does not silently reset the local slot. Late known commit remains committed while disclosure is withheld. No automatic retry/reset. Member 4 must supply the per-ticket current min(phase, permit-minus-margin, initial horizon) execution-budget getter after entry, bind the afterCommit callback and actual receiver pool, and perform joint #294/#295 verification before changing domainAttachmentReady. Auth/BFF local quarantine recovery remains separately reviewable.

Final relevant checks: 879 unit tests / 59 suites, 86 HTTP tests / 9 suites; final 79-group disposable PostgreSQL harness passed including 8 real-driver groups for COMMIT timing, actual session revocation, denied writes/precommit, rollback, lost/held ACKs, retained local capacity, fresh original-scope reconciliation, late commit/disclosure, command-tag/connection faults, concurrent immutable invocations, scope/restore denial and unchanged HTTP. Lint, production typecheck, CJS syntax, links and whitespace passed. Authority/permit callbacks and fault injections remain synthetic around real PostgreSQL; no #295 persistent-fence joint run is claimed. Hosted checks for the latest head remain separate/pending.

Prior static clearance at bad09fe covered PR #295's reviewed correction scope only; it was not blanket approval of #293/#294/#295. The new Auth driver revision requires review. Root checkout, index, existing stashes/worktrees and unrelated untracked files preserved. No external teammate comment/review, merge, deployment or activation was performed.
### 2026-12-09 � Auth #293 cleanup disclosure barrier
- Implemented final owner-budget/disclosure checks after asynchronous SQL-driver cleanup; known COMMIT_CONFIRMED is retained when success is withheld.
- Real PostgreSQL regression covers cleanup-time expiry and independent disclosure revocation, persisted cancellation and session revocation.
- Verification: 80 PostgreSQL groups, 879 Auth unit tests, 86 HTTP tests; changed-file lint and syntax/whitespace checks passed.
- Next: publish #293 update; Member 4 adds combined cleanup-barrier case to #295. All activation gates remain default-deny.


### 2026-12-09 � Auth service-owned pool domain attachment (#296)
- Updated-main baseline: 133b73c; isolated branch feat/member2-jnp-cancel-01-auth-domain, clean worktree ../GigzLK-member2-auth-domain. Original checkout/stashes/worktrees preserved.
- PR: https://github.com/isuru6106/GigzLK/pull/296 (draft), head 4a87479af9d67cb179342e730bfbfef38430ca84.
- DatabaseService owns the actual shared pg.Pool; explicit RecoveryDomainAttachmentFactory captures that pool and per-invocation independent lifecycle/budget/disclosure ports. Normal wiring remains default-denying.
- Passed 879 unit / 86 HTTP / 83 PostgreSQL groups, production typecheck, maintained source/test ESLint (generated Prisma excluded), script syntax and whitespace. Broad lint found generated Prisma formatting; generated files untouched.
- Remaining: Member 4 composes factory with persistent ticket/disclosure ports; Member 1 verifies BFF path and joint pool/deadline inventory. Authority/fault fixtures are synthetic. domainAttachmentReady=false; no activation or production provisioning.

## Phase 2 Slice 1a — native runtime adapter increment (13 December 2026)

- [x] Implement native Marketplace composition for real Auth JWKS/session-check
  and User eligibility clients, separate audiences and immutable invocation bindings.
- [x] Preserve independent local domain/restore authority: missing policy, malformed
  configuration, production profile and asynchronous local checks fail closed.
- [x] Add actual dependency readiness probes and real-controller/SQL composition
  regressions, plus a dedicated isolated CI job. See the [bounded-scope evidence](../deployment/member2-phase2-runtime-wiring-v1.md).
- [ ] Accept non-production configuration/domain policy and shared deadline/commit
  boundaries. Synthetic authority in tests does not implement these decisions.
- [ ] Complete the remaining Slice 1 Auth/User accepting authority, Contract handoff/
  lifecycle lookups and reviewed Kafka composition. Default-deny gates remain.

Adapter implementation, real transport verification, configuration review and
production activation are distinct checkpoints. No deployment approval is asserted.
- Verification at this increment: Auth 884 unit / 86 HTTP / 90 PostgreSQL groups;
  new native composition 9 tests; User 3+9, Marketplace 55+9, Contract 15+9,
  actual Kafka and separate role isolation passed. Combined transport uses owner
  fixture connections and synthetic domain/restore policy, not reviewed live grants.

### Slice 1b bounded continuation (13 December 2026)

- [x] Offer local authority hooks after real locks, before writes/COMMIT and for
  current saved-result disclosure; exact retry does not create a second handoff.
- [x] Native Contract Operations lookup composition with one-time cryptographic/
  replay admission and independent post-query current disclosure checks.
- [x] Both outboxes check disabled dispatch controls at claim/send/settlement;
  no registration, control, worker or production runtime is activated.
- [x] Add public-only Operations key template and actual-parser regression.
- [ ] Complete general Jobs/Application mutation fencing, full saved-result policy,
  accepted-offer HTTP/reconciliation contract, activation/completion/Payment lookup
  grants and reviewed Kafka registration. Slice 1b is not claimed complete.

See the [Slice 1b boundary and owner decisions](../deployment/member2-phase2-runtime-wiring-v1.md).
- Slice 1b local evidence: Auth 885 unit / 86 HTTP / 90 PostgreSQL groups;
  Marketplace 60, Contract 17, User 3 plus runtime suites and native/broker/role
  checks. Synthetic local policy and owner-fixture limitations remain explicit.
- Hosted checkpoint: all 13 checks passed at `071967d` (exact implementation head);
  later test-runner/documentation follow-ups require their own hosted result.

## Phase 2 Slice 4 — supported boundary increment (13 December 2026)

- [x] Verify merged #319–#321 by GitHub metadata and ancestry; new isolated branch
  based on `f9229e6`. Reuse existing native lookup/runtime and durable handoff code.
- [x] Add internal acceptance snapshot-bound transaction/fence hooks and exact-result
  recovery/concurrency tests; this is not a reviewed accepting HTTP handoff.
- [x] Explicitly reject pending action aliases/unregistered consumers on existing
  Operations lookup; preserve response fields, replay and production/default-deny.
- [ ] Accepted-offer HTTP submit/result lookup and caller-scoped idempotency contract.
- [ ] Replacement authority/linkage and exact original/replacement revision schema.
- [ ] Operations-owned expanded completion/approval evidence and Payment/Reviews grants.
- [ ] Consumer-specific membership/disclosure policy for Chat, Notification, Dispute,
  Learning/Crew and any explicitly required ML use.

See [Slice 4 evidence/owners](../api/member2-slice4-cross-service-contracts-v1.md).
Unresolved or synthetic integration is not complete; no activation is authorized.
- Slice 4 checks: Contract 23 final unit/HTTP/PostgreSQL; Auth 885 unit / 86 HTTP;
  Marketplace 60 and existing native composition 9 passed. The fixture-isolated
  guarded handoff rerun passed after correcting test schema reuse. Builds, types,
  lint and whitespace passed. No new HTTP acceptance, synthetic grant or skipped
  external/unchanged suite is marked complete.

## Slice 4 candidate HTTP transport increment (13 December 2026)

- [x] Candidate accepted-offer POST, retained caller-scoped request journal and
  READ_HANDOFF_RESULT GET; native client preserves original binding on uncertainty.
- [x] Reuse #322 guarded recording, independent persisted-owner snapshot verification,
  native RSA/replay and immutable current grant/key/version evidence; no Auth method widening.
- [x] Candidate completion/membership HTTP projections with strict associations and
  per-consumer field limits; owner providers remain default-denying, not live integrations.
- [x] Mount replacement intake as explicitly unavailable after its separate scope
  check. This is not a completed accepting replacement workflow.
- [ ] Cross-member approval of issuer/action/delegation bindings, revision mapping,
  replacement linkage, evidence/membership policy, owner adapters, budgets/restore.

Spec/review status: [candidate non-production HTTP contract](../contracts/reviewed-non-prod-cross-service-v1.md).
No production, restore, database-control or event dispatch activation approved.

Verification for this candidate: Auth 885 unit and 86 HTTP tests passed;
Contract 23 regression tests passed in the owned PostgreSQL harness; candidate
HTTP tests 7/7 passed (fixture gigzlk-member2-core-PZvHam). The complete Core
Spine harness also passed User/Marketplace/Contract runtime, native assertion,
Kafka and restricted-role database-isolation checks. Both affected service
builds/typechecks, source lint and whitespace checks passed. The final direct
Contract npm test invocation lacked its fixture URL and could not run; the
fixture-managed regression run above supplies that evidence. No external
consumer suites or complete JNP rerun is claimed. Owner/grant fixtures are
synthetic; these results do not ratify cross-member policies or activate runtime.
