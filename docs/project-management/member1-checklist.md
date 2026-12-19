# Member 1 delivery checklist

## Step C preparation — 18 December 2026

- [x] Rebased existing Draft PR #336 on verified main `512a6ad` including #337–#340,
  preserving root edits, stashes and all other worktrees.
- [x] Audited every Marketplace page and BFF handler against updated guide/code;
  public q/after/limit and protected budget/six-sort contracts remain separate.
- [x] Explicit unsupported-filter errors, cursor/stale-response safeguards and
  accessible Chat tombstones with page-scoped non-resurrection cache.
- [ ] Accepting protected/public coexistence, Auth continuity/CSRF/payload/custody,
  reset delivery and Socket.IO/full-window redaction invalidation remain gated.
- [ ] Production/backend acceptance, Admin redesign and deployment remain pending.

Current [route audit, evidence and owner blockers](../api/member1-step-c-preparation-v1.md)
supersede historical contract-gap statements below. Checkmarks mean local
implementation/verification only, not live integration or deployment.


## Blue Marketplace redesign candidate — 18 December 2026

Branch `feat/gigzlk-marketplace-ui-redesign`, baseline `374188b` (#335).
Local implementation checks below do not mark deployment/backend acceptance.

- [x] Full FRONTEND_API_GUIDE review, runtime verification and classified
  [integration matrix](../api/member1-marketplace-redesign-matrix.md) before app edits.
- [x] Blue landing/header/footer, supported URL search/cursor browse, mobile search
  options, safe listing cards/detail and listing-bound application form.
- [x] Split-screen login/register/reset unavailable states; existing admission
  lockout retained, no credentials collected or invented browser Auth endpoints.
- [x] Money precision, missing-field/error/timeout safeguards, safe return paths,
  aborted stale reads and persistent uncertain-mutation suppression verified.
- [x] Five responsive widths, keyboard/reduced-motion/axe, no-JavaScript public
  content and 200%-equivalent reflow; typecheck/lint/build and regression suites.
- [ ] Review/merge and authorized environment deployment. Backend readiness stays
  separate; normal/default-deny gates remain unchanged.
- [ ] Accepting session/resource/CSRF/disclosure/worker composition, actual public
  gateway, register/reset/verification BFF contracts, richer filters/fields,
  PayHere/inbox/reviews/ML browser mappings and Socket.IO/redaction agreement.

Blue supersedes the earlier Forest/Lime proposal; PR #334/worktree is preserved.
See [implementation and evidence](../api/member1-marketplace-ui-redesign-v1.md).

## Current Auth / Payment / Notification status — 13 December 2026

Verified against `origin/main` at `daf00ec`, including merged #324, #325,
#326 and #327. Checkmarks below mean source/test implementation is present;
they do not establish deployment, production acceptance or live provider evidence.

### Phase 1 / Phase 2 — completed implementation milestones

- [x] Phase 1 core service build/migration foundations are merged, including Auth, Payment and Notification; recorded service verification is separate from unapplied VPS migrations.
- [x] Phase 2 bounded cross-service consumer plumbing (#324/#325): Payment/Chat/Notification candidate Contract reads and Learning/Crew/Dispute membership preflight clients. These are not accepting domain authority providers; ML approved-source authority remains unresolved.
- [x] PayHere Sandbox checkout hash and configured `notify_url` IPN adapter (#326), replacing the executable OnePay provider while preserving historical records.
- [x] PayHere fixed hash/signature vectors, duplicate/idempotency, tamper, reversal and retained-original-operation regression coverage is merged. Callbacks are synthetic; real PayHere domain/merchant acceptance remains unverified.
- [x] Auth spec PEM typing fix (#327): SPKI export is explicitly converted with `.toString()` in trusted assertion issuer fixtures.

Evidence: [consumer wiring](../deployment/member3-slice4-consumer-wiring-v1.md),
[bounded membership inputs](../api/member4-slice4-consumer-inputs-v1.md),
and [PayHere implementation / verification](../../services/payment/PAYHERE.md).
This docs-only update inspects existing code/tests and recorded results; it does
not rerun service suites or apply migrations.

### Phase 3 — unchecked deployment / activation prerequisites

- [ ] VPS PostgreSQL `UTC` lock/configuration and reviewed migration application/verification.
- [ ] Production Kafka outbox/consumer activation with reviewed registrations, budgets and reconciliation ownership.
- [ ] PayHere Lite merchant approval and accepted merchant/domain configuration.
- [ ] Reviewed switch to `PAYHERE_SANDBOX=false`, Live credentials and a public HTTPS `notify_url`; current live runtime remains denied and this is not a toggle-only change.
- [ ] Production frontend deployment and environment-specific security/restore approval.

### Phase 4 — unchecked Member 1 UI next steps

- [ ] Auth login/register UI connected to reviewed accepting custody and browser delivery contracts; existing previews/lockout UI do not complete this journey.
- [ ] PayHere checkout / return / cancel UI. Browser redirects must not confirm payment; authoritative IPN/reconciliation evidence remains separate.
- [ ] Notification inbox UI with current recipient/disclosure authority; invalidation hooks alone are insufficient.
- [ ] Marketplace/Admin UI redesign, public `/` landing page and production SEO metadata/sitemap/robots, carried forward as pending frontend work.

Normal/default-deny gates are unchanged. No deployment, grant provisioning,
production key or provider activation is performed. The dated snapshot below
retains prior evidence; this section supersedes its phase numbering and status.

## Previous merged snapshot — 12 December 2026

## Current merged status — 12 December 2026 (Asia/Colombo)

Synced against `origin/main` at `1ccd788`. PR #307 merged at `cd2a06c`,
including the Crew JOIN / Payment version-zero corrections at `4dc4453`.
The current checklist below supersedes the historical milestone snapshots.
Checked means merged implementation/contract evidence, not live activation.

### Phase 1 / Phase 2 — merged Member 1 scope

- [x] Marketplace and separate Admin frontend foundations, navigation and service forms.
- [x] Typed, bounded HTTP BFF adapters and reviewed API projections for Jobs, assignment Contracts, Payments, Chat, Schedule reads, Learning, Crew and Disputes (#307).
- [x] Marketplace service forms and separate Admin read projections connected to BFF contracts; explicit unavailable states replace unsupported live operations.
- [x] Chat Socket.IO client/hooks and notification invalidation contract; normal pages do not install an accepting gateway profile (#307).
- [x] Crew JOIN membership projection and authorized version-zero Payment read regressions (#307).
- [x] Durable admission-cancellation custody, direct restricted BFF LOGIN evidence, post-lock lease checks and conditional completion (#291).
- [x] Monotonic deadline/lifecycle interfaces and awaited PostgreSQL journal / atomic listing receipt bindings (#294, #299, #300, #303).
- [x] Browser admission cancellation/reconciliation, completion and replacement-readiness contracts; lockout UI contract alignment (#300 / #301).
- [x] Scoped JNP prepared-PostgreSQL verification readiness and BFF budget / terminal-evidence validation (#304); not normal runtime permission.
- [x] BFF/contract, admission UI, real listing and Auth/BFF/TLS integration, frontend build/typecheck/lint and browser regression evidence recorded in the merged handoff.

### Phase 3 — pending Member 1 work

- [ ] **Pending Phase 3:** Marketplace UI redesign.
- [ ] **Pending Phase 3:** Admin UI redesign.
- [ ] **Pending Phase 3:** Public `/` landing-page redesign (the current browse/preview page is not this deliverable).
- [ ] **Pending Phase 3:** Production SEO metadata, sitemap and robots deliverables.
- [ ] **Pending Phase 3:** Production frontend deployment and deployment verification.

### Activation and incomplete contracts — remain open

- [ ] Accepting current-session/CSRF/signing/durable-mutation/disclosure composition and environment-specific joint approval. Both normal BFF runtimes still set `domainAttachmentReady=false`.
- [ ] General Auth login/admission browser delivery, credential custody, replacement-sign-in authority and session retirement acceptance; proposed admission routes remain unmounted.
- [ ] Broader profile/offer/registration flows and deferred attendance mutations, emergency reporting, reviews, notification inbox and ML feed BFF/UI integration. Later owner backend merges alone do not complete Member 1 wiring.
- [ ] Measured deployed budgets/pools, TLS/ingress, role/key provisioning and independent protected restore acceptance.

Details: [current progress](member1-progress.md), [remaining work](member1-remaining-tasks.md),
and [merged route/evidence handoff](../api/member1-phase1-upstream-wiring-v1.md).

## Historical milestone snapshots (status at the recorded revision)

JNP proposal branch: `feat/member1-jnp-deadline`, baseline `eaae90f`.
Implementation `9b8036f`: [draft PR #294](https://github.com/isuru6106/GigzLK/pull/294).

- [x] Proposed server-only phase/receiver hooks, corrected 11000ms profile and pool inventory.
- [x] 77 unit/regression tests and 22 existing PostgreSQL/Auth groups passed.
- [ ] Align Member 2/4 interfaces and bind real operation budgets/receiver instrumentation.
- [ ] Verified settlement/fence/permit integration and complete measured pool catalog.
- [ ] Explicit environment approval; normal runtime stays default-deny.

See [JNP boundary proposal](../api/member1-jnp-boundary-hooks-v1.md).

Latest follow-up: `feat/member1-durable-admission-recovery`, baseline `230f046`
(verified #289 merge). See [durable cancellation scope](../api/member1-durable-admission-custody-v1.md).
Implementation `b440e79`: [draft review PR #291](https://github.com/isuru6106/GigzLK/pull/291).

- [x] Safely fast-forward clean main; preserve prior branch/worktrees/stashes.
- [x] Durable cancellation operation/admission/job and atomic disabling/deletion/claim.
- [x] Persisted leases/fences and conditional completion with exact Auth result.
- [x] Lease freshness sampled after custody row locking; pre-dispatch row-wait expiry regressions.
- [x] Direct restricted BFF LOGIN for custody pools in the 22-group suite; exact identity/permission negatives.
- [ ] Joint deployment-role acceptance with Members 2/4; Auth E6 is separate PR #292 evidence.
- [x] Real PostgreSQL/Auth HTTP/TLS negative/race suite and dedicated CI job.
- [ ] Deployment roles/provisioning, protected restore, measured budgets/ingress approval.
- [ ] General credential custody, browser delivery, live activation and retirement approval.

Current follow-up: 8 December 2026, baseline `752005d`, branch
`feat/member1-bff-admission-cancellation`. Historical milestones below are retained.
Implementation `117998d`: [draft review PR #289](https://github.com/isuru6106/GigzLK/pull/289).

- [x] Preserve prior branch/work; verify merged #286/#287; fast-forward clean main.
- [x] Isolated server-only cancellation adapter with exact original-reference wire.
- [x] Immutable per-invocation worker/grant handoff and typed scoped action mapping.
- [x] Coordinator pending/conditional-completion integration; no new retry identity.
- [x] 65 synthetic BFF tests, typecheck, zero-warning lint and production build.
- [ ] Accepting grant authority/signer, database custody/worker and deployment review.
- [ ] Joint browser/payload/custody/restore approval and live activation; gates deny.

Current mapping/evidence: [adapter review](../api/member1-admission-fence-review-v1.md#cancellation-adapter-follow-up--8-december-2026).

Owner: Member 1. Updated: 7 December 2026 (Asia/Colombo).
Baseline: `595be1f1863ebd3c6bd88cea501a2692b3ec8f5f5a8d51fbbf3b2a1511cc8772`.
Foundation: `feat/member1-marketplace-foundation`, commits `776e5ae` / `d99f767`,
[PR #270](https://github.com/isuru6106/GigzLK/pull/270) merged to main at `1d1fc23`; both hosted frontend
CI jobs passed. BFF implementation `6ef0c8e` was reviewed in
[PR #272](https://github.com/isuru6106/GigzLK/pull/272), then merged by `isuru6106`
into the foundation branch at `9ce0817`, before the foundation's main merge.
Previous follow-up: `feat/member1-bff-pre-admission`, base main `84ba403`.
Published implementation `3a47200`: [review PR #275](https://github.com/isuru6106/GigzLK/pull/275),
created as draft for the proposed sequence.
PR #275 is now merged by the repository owner. Current follow-up:
`feat/member1-admission-fence-recovery`, base main/Auth fence `a27a51f` (PR #280).
Source merge does not establish live integration or approval of security gates.

Statuses: NOT_STARTED / IN_PROGRESS / BLOCKED / MOCKED / LOCALLY_TESTED /
MERGED / LIVE_INTEGRATED. Local checks never establish live integration.

| ID | Task | Priority | Status | Dependency / owner | Acceptance criteria | Verification evidence |
|---|---|---|---|---|---|---|
| M1-SET-01 | Inspect machine and repository | demo-critical | LOCALLY_TESTED | Member 1 | Record baseline, tools, instructions, clean status, conventions | Clean clone; no apps or AGENTS.md; Git/Node/npm/gh versions checked; see progress |
| M1-SET-02 | Reproducible toolchain and app installs | demo-critical | LOCALLY_TESTED | Member 1 | Pinned versions, two lockfiles, clean npm ci | Both clean installs passed; Node/npm/Git/gh versions checked; Windows helper verified |
| M1-SET-03 | Publish foundation review branch | important | MERGED | Repository owner / Member 1 | Relevant diff reviewed, checked, committed, pushed, actual PR URL | PR #270 merged by owner at 1d1fc23; hosted jobs passed; no live integration |
| M1-UI-01 | Marketplace navigation and browse/detail | demo-critical | MOCKED | Member 1 | Responsive searchable samples; details, labels, disabled applications | Clean install/types/lint/build; desktop/mobile browse/detail and empty state passed |
| M1-UI-02 | Worker and Publisher workspace shells | demo-critical | MOCKED | Member 1 | Honest disconnected areas with no account disclosure | Desktop/mobile navigation passed; no live account adapter |
| M1-UI-03 | Shared visual foundations | important | LOCALLY_TESTED | Member 1 | Mobile layouts, focus states, reusable controls/status/loading | Keyboard focus and overflow checks passed; desktop/mobile PNGs visually reviewed |
| M1-ADM-01 | Separate Admin foundation | demo-critical | MOCKED | Member 1 | Independent port/build; no fabricated data or privileges | Clean install/types/lint/build; 2 browser tests passed; 503/no-store/no cookie probe passed |
| M1-ML-01 | Recommendation fixture preview | important | MOCKED | Original fixtures / Member 4; UI / Member 1 | Preserve order, null/zero, unknowns, off-by-default filters, distinct states | Desktop/mobile behavior passed plus unknown-data mapping test; original fixtures unchanged |
| M1-QA-01 | Frontend tests and CI | demo-critical | LOCALLY_TESTED | Member 1 | Clean installs, typecheck, lint, build, desktop/mobile Chromium | Foundation hosted jobs passed; current follow-up clean install/types/lint/build, 40 synthetic BFF tests + 12 Playwright executions passed; hosted follow-up pending |
| M1-AUTH-01 | Explicit login, session lookup, logout BFF | demo-critical | BLOCKED | Members 1/2/4 | Approved browser continuity, payload authority, delivery, storage/recovery and live routes; no transparent refresh | Current reference slice isolated/default-denying; no live BFF |
| M1-AUTH-03 | Candidate BFF orchestration and denial-only routes | demo-critical | LOCALLY_TESTED | Candidate ports / Member 1; accepting adapters blocked by Members 1/2/4 review | Explicit request/response mapping; original operation, context-bound CSRF, uncertainty and disable/reconcile ordering; no cookies or live transport | Clean install/types/lint/build; 25 synthetic model/handler tests + 12 Playwright executions passed; hosted PR #272 jobs pass; no DB atomicity/browser-delivery claim |
| M1-AUTH-04 | Session/reference inventory and Auth review | demo-critical | IN_PROGRESS | Joint review / Members 1/2/4 | Exact sources/stores/writers/retention/recreation gaps; Auth retirement remains gated | Matrix/inventory in PR #272; technical reply posted to PR #266 comment 7481418547; owner approval pending |
| M1-AUTH-05 | Proposed pre-admission interface split | demo-critical | LOCALLY_TESTED | Member 1 implementation; joint sequence/wire/proof review Members 1/2/4 | BFF intent before Auth; namespace/epoch/component before reservation; attempt association before verification; no secret retention/replacement | Clean install/types/lint/build; 40 synthetic tests + 12 Playwright executions pass; no durable implementation or live enablement; joint approval pending |
| M1-AUTH-06 | Isolated admission-fence recovery mapping | demo-critical | LOCALLY_TESTED | Member 1; Auth primitive Member 2; grant/wire/custody/restore joint review | Exact retained original scope confirmation only after separate worker authority, current claim and durable local-disable proof; uncertain work remains pending | Auth PR #280 source reviewed, nine hosted checks verified; clean install/types/lint/build, 51 model/handler tests + 12 Playwright executions pass; adapters deny; no real BFF durability proof |
| M1-AUTH-02 | Registration/email verification UI | important | NOT_STARTED | Reviewed BFF mapping / Members 1/2/4 | Fragment memory-only, removed immediately, explicit submit/retry, no session | Auth source exists; BFF mapping not connected |
| M1-API-01 | Browse/profile/application/offer/contract adapters | demo-critical | BLOCKED | Live authority and routes / Member 2 | Reviewed wire mapping and one authorised journey | Marketplace source exists; production business routes disabled |
| M1-OPS-01 | Schedule/attendance/completion screens | demo-critical | NOT_STARTED | Member 3 schemas/authority; UI can be mocked | Timezone/version/conflict/uncertainty preserved; no evidence uploads | Operations README inspected; business routes denied |
| M1-PAY-01 | Payment display and outcome states | important | NOT_STARTED | Backend-calculated money / Member 3 | Integer minor-unit strings; uncertain outcomes never duplicate | No live adapter |
| M1-COM-01 | Chat/notifications/reviews | important | NOT_STARTED | Reviewed contracts / Member 3 | Explicit delivery/eligibility and synthetic disclosure | No live adapter |
| M1-DIS-01 | Participant/Admin dispute flows | important | BLOCKED | Member 4 + Payment/Notification Member 3 | Server field allowlists; permitted actions; separate decision/payment/delivery | Admin disconnected shell only; summary has no live business HTTP |
| M1-DEMO-01 | Freeze/rehearsal and disclosure | demo-critical | NOT_STARTED | Members 1–4 | Rehearsed available journey; mocked/pending disclosed | Target 18–20 December |

See [progress](member1-progress.md) for actual command results and
[remaining work](member1-remaining-tasks.md) for sequencing and blockers.

## Catalogue and pre-auth contract candidate — 19 December 2026

Baseline main `81f0011` (#344/#345 merged), isolated branch
`feat/member1-catalogues-preauth-contracts`. This is contract implementation
for joint sign-off, not accepting runtime or production approval.

- [x] Versioned exact single-value category/district/shift catalogues shared by
  BFF validation and frontend selects; multi-field selectors retained together.
- [x] Explicit unknown400 / unavailable503 feedback without dropping selections
  or retrying anonymously. Native metadata population still denies.
- [x] Unmounted pre-auth factory/ports: host-only HttpOnly Lax cookie, absolute15m
  context/5m CSRF policy, established-context cross-tab reuse and independent tokens.
- [x] Server-only versioned proof snapshot binds caller, separate audiences,
  context/epoch, original operation, action/path, commitment/deadline and exact
  verification association. Parsing alone grants no payload authority.
- [ ] Member2 native catalogue adoption/population and durable accepting custody.
- [ ] Joint issuer/canonicalization, first-cookie races, durable token retention,
  current authority/restore and environment-specific activation sign-off.

Exact paths/exports and evidence boundaries:
[contract handoff](../api/member1-catalogues-preauth-contracts-v1.md).

## Phase 3 BFF opt-in candidate — 19 December 2026

Baseline `85f16ba`, after #348/#349/#350. Isolated branch
`feat/member1-phase3-bff-wiring`; no root/stash/worktree changes.

- [x] Shared PostgreSQL pre-auth bootstrap mounted behind explicit dev/test opt-in;
  existing cookie confirmation, cross-tab Web Locks and persistent UI uncertainty.
- [x] Shared canonical proof generator/signer consumed directly, with byte-for-byte
  parity against all six unchanged owner golden vectors.
- [x] Per-invocation Auth/account/business composition and pending session-cookie
  receipt boundary; explicit register/verify/login/reset/protected-search navigation.
- [x] Missing receiver, role, current restore and durable custody/delivery host
  stays unavailable. Production/default gates remain disabled; metadata503 unchanged.
- [ ] Reviewed accepting encrypted custody/delivery, receiver/grant provisioning,
  restricted LOGIN roles and independent restore authority; joint local HTTPS E2E.

See [Phase 3 BFF wiring/evidence](../deployment/member1-phase3-bff-wiring-v1.md).
These checkmarks describe reviewable code, not live account or deployment acceptance.
