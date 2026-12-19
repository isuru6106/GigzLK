# Member 1 progress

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


## Blue Marketplace implementation — 18 December 2026

- Inspected root/origin, main, worktrees/stashes and frontend PRs. Baseline
  `374188ba83ef1cc4e57676bbc9cfb5bf10cab65e` includes #335. Root main has unrelated
  generated edits, so it was left untouched and a new clean worktree created.
- Read FRONTEND_API_GUIDE fully before app changes; inspected actual runtime,
  routes/schemas and gateway. Documented disconnected integrations and Chat null
  redaction conflict; no native URL promoted to a browser endpoint.
- Implemented the blue design with local Space Grotesk/Plus Jakarta Sans and
  Lucide, original CSS work artwork, accessible header/tabs and no invented figures.
  Latest blue instruction supersedes open Forest/Lime PR #334 without modifying it.
- Browse uses only documented q/after/limit and current no-store BFF clients.
  Back/reload/Next URL state, cursor reset, stale abort/generation protection,
  explicit safe retry and separate empty/denied/unavailable states are tested.
  Synthetic browsing stays at `/jobs/samples`, never a live failure fallback.
- Detail binds the original job ID to its application form, preserves pending
  operations, blocks duplicate clicks and closed listings, and confirms only a
  validated response. Money formatting uses integer strings, not floating point.
  Unknown schedule/location/pay unit/publisher/rating fields are not invented.
- Auth pages are honest unavailable layouts with validated local navigation and
  no credential forms; admission lockout persists. No new socket events or live
  handshake are wired. Normal providers and backend/financial authority are unchanged.
- Local suites: 190 BFF, 29 admission UI, 4 UI contract/origin unit groups and
  62 Chromium browser executions passed. Five widths (1440/1024/768/390/360), axe,
  keyboard, reduced motion, no-JavaScript public content and 720-CSS-pixel equivalent
  200% reflow checked. Typecheck, zero-warning lint and production build passed.
  Initial search input semantics and ambiguous old sample-test locator were fixed;
  obsolete failing attempts are not counted as passing evidence.
- Screenshots, exact endpoint matrix, test boundaries and launch dependencies are
  in [the handoff](../api/member1-marketplace-ui-redesign-v1.md). Review candidate
  only; no merge, deployment, production grants or runtime acceptance.
- Local mobile Lighthouse13.8/Chromium159: 100 Performance/100 Accessibility/63 SEO,
  LCP0.768s, CLS0, TBT84ms; initial transfer221,127 bytes. One lab sample with4x CPU
  simulation, not field INP/CWV or production SEO acceptance. Demo noindex remains
  deliberate. The initial networkidle measurement attempt timed out; later sample
  uses actual result/font readiness, with speculative public prefetch disabled.

## Auth / Payment / Notification tracker sync — 13 December 2026

- [x] Fetched origin, cleanly fast-forwarded local `main` to `daf00ec`, and created
  `docs/update-member1-checklist` from `origin/main`. Existing worktrees/stashes
  and unrelated branches were preserved.
- [x] Inspected merged #324/#325 bounded consumer implementations and their
  contract/verification notes: Payment/Chat/Notification Contract-read plumbing
  and Learning/Crew/Dispute membership preflights are present, without accepting
  domain authority or production activation. Phase 1 core service build/migration
  foundations are merged; VPS application remains a separate unchecked task.
- [x] Inspected #326 PayHere provider, checkout/IPN transport, migration and tests.
  Hash vectors, exact order/environment binding, duplicate/idempotency, tamper
  and reversal regressions are present. The owner records 152 unit / 51 HTTP and
  129 PostgreSQL cases, including 27 PayHere cases, plus migration/history smoke.
  These are recorded owner results, not new runs or real PayHere callback evidence.
- [x] Inspected #327 Auth trusted-issuer fixture's explicit PEM `.toString()` fix.
- [ ] **Phase 3:** VPS PostgreSQL UTC lock and migrations, production Kafka outbox
  activation, PayHere Lite merchant approval, Live credentials with reviewed
  `PAYHERE_SANDBOX=false` and public HTTPS `notify_url`, and deployment acceptance.
- [ ] **Phase 4:** Auth login/register, PayHere checkout/return/cancel and
  Notification inbox UI. Redesign, public landing page and SEO remain pending.
- Validation for this increment is markdown scope/whitespace and evidence-link
  review only. No code/config/test or default-deny gate is changed; no service
  suite, migration, deployment or activation is performed.

Earlier progress below is historical evidence, not current activation permission.

## Merged tracker synchronization — 12 December 2026 (Asia/Colombo)

- [x] Inspected `origin/main` at `1ccd788`, including PR #307 merge `cd2a06c`
  and its contract corrections `4dc4453`. No runtime activation is inferred.
- [x] Phase 1 / Phase 2 Member 1 implementation is merged: typed service clients,
  BFF request/response projections, Marketplace forms, separate Admin reads,
  Chat realtime hooks, durable cancellation custody, listing lifecycle/receipts,
  admission browser contracts and scoped prepared-verification attachment.
  Exact route scope and synthetic versus real integration boundaries remain in
  [the API handoff](../api/member1-phase1-upstream-wiring-v1.md).
- [x] The #307 correction revision recorded 190 BFF/contract tests, 29 admission
  UI tests, 26 listing integration groups, 26 Auth/BFF/TLS groups and 34 Marketplace
  Playwright executions passing. Marketplace typecheck/lint/build and Admin
  typecheck/lint passed. These are recorded implementation results, not tests
  rerun by this documentation-only synchronization. One initial listing connection
  timeout passed on the isolated rerun.
- [ ] **Pending Phase 3:** Marketplace and Admin UI redesign, public `/` landing
  page, production SEO metadata/sitemap/robots and production frontend deployment.
- Normal Marketplace/Admin BFF wrappers remain `domainAttachmentReady=false`;
  the #304 owned preinitialized PostgreSQL verification profile is separately
  scoped. Auth admission delivery, accepting runtime authority, broader/deferred
  frontend integrations and production deployment are not completed by #307 or
  the later upstream-owner backend merges #309/#310/#311.
- This synchronization edits only Member 1 markdown trackers in a new isolated
  branch/worktree; root checkout, stashes and existing worktrees are preserved.

## Historical progress (claims apply to the recorded revision)

## Marketplace listing cancellation attachment — 9 December 2026

- Fetched main `133b73c` (merged #293/#294/#295), read applicable instructions
  (no AGENTS.md found), and created the new isolated branch/worktree
  `feat/member1-jnp-cancel-01-domain-wiring` at
  `build/member1-jnp-cancel-01-domain-wiring`. Original checkout/stashes preserved.
- User clarified that cancellation targets a publisher's Marketplace listing.
  Added default-denying `POST /api/v1/jobs/:jobId/cancel`, mapping expectedRevision
  to the existing Marketplace listing-close API. No Auth admission-cancellation
  grant is repurposed to close a listing or revoke its publisher's session.
- Added durable bounded listing intent, exact original-session association,
  server-only selection/quarantine bridge, protected disclosure, explicit listing
  ticket and strict internal transport. Uncertain responses/commits remain pending;
  original identity is retained and no automatic retry/replacement occurs.
- New owned integration harness uses actual Marketplace HTTP/JWT/SQL, restricted
  direct PostgreSQL LOGINs, durable BFF intent/admission quarantine reader and the
  merged generic fence. Auth session/selection, permission, CSRF, ticket authority
  and clocks remain labelled fixtures, not full joint runtime acceptance.
- Normal runtimes are unchanged; new `domainAttachmentReady` stays false with no
  enable switch. Joint listing-specific authority, real session custody, restore,
  measured budgets and reconciliation interfaces remain prerequisites. Draft
  publication was authorized on 10 December. No production grant/key or migration,
  activation, merge or deployment is performed.
- Local verification: 104 BFF unit/regression groups (19 new listing/session
  groups), 15 new actual listing HTTP/PostgreSQL/fence groups, 25 existing real
  Auth/BFF/PostgreSQL/TLS groups, typecheck, zero-warning lint and Next production
  build passed. Browser route-denial checks passed for desktop/mobile; the broader
  run had 10 passes and two pre-existing desktop failures, both passed on targeted
  rerun without UI changes. Hosted CI must be checked at the published review head.
- Member 4 supports a separate listing namespace on its #297 PostgreSQL journal /
  leased-reconciliation pattern. This branch does not contain that adapter or claim
  its verification; current listing fence authority remains a labelled fixture.
- Published Draft PR #299 on 10 December. Refreshed the feature branch with main
  `4d75d6c` after #298; resolved only the package-script conflict by retaining both
  Member 3's admission UI suite and the BFF/listing test commands. No other member's
  checkout or branch is modified. Domain attachment and activation remain denied.
- The first listing fixture attempt failed with 23502 because its seed omitted
  lifecycle migration's original_* columns. Corrected fixture only; final runs
  pass without weakening migrations. Owned listing/fence databases are stopped
  and retained outside Git, including pending/lost-ACK evidence.

## JNP lifecycle alignment with #293 / #295 — 8 December 2026

- Reviewed #295 README/composition at `f10fe56bd7accf9c7073b89def8276afd8553f85`
  against #293 `ee2694833501a23ef7f798e63d75744f08bc63e8` and #294. No blocker
  identified in the requested files for additive fixture scope; domain attachment
  remains false and no environment activation is approved.
- Exported optional server-only custody lifecycle context/hooks, with frozen
  original binding/claim, entry before acquisition, post-lock/final-mutation and
  immediate pre-COMMIT checks, authoritative acknowledgement callbacks, late
  disclosure check and uncertainty retention. Normal runtime wiring is untouched.
- Corrected submitted-COMMIT ambiguity: a later rollback acknowledgement cannot
  release its local capacity or prove rollback. Unknown settlement/journal failure
  quarantines; known late commit remains committed while success is withheld.
- Local verification: 85 unit/regression tests (eight new driver-double lifecycle
  groups), 25 real PostgreSQL/Auth/TLS joint groups (three new restricted-LOGIN
  callback groups), 12 browser tests, typecheck, lint and production build passed.
  Lifecycle authority callbacks are fixtures; no Member 4 durable fence attachment
  or complete coordinator/receiver budget enforcement is claimed.
- Pending joint decisions: actual Auth writer hooks, independent provider adapter,
  per-transaction invocation/stage mapping, NOT_STARTED evidence, disclosure policy,
  real remaining-budget bindings and simultaneous full domain verification.

## JNP-CANCEL-01 proposed boundary hooks — 8 December 2026

- Published implementation `9b8036f94a5f0e8258deb840ac8faa6122614dcd` on
  `feat/member1-jnp-deadline` in [draft PR #294](https://github.com/isuru6106/GigzLK/pull/294).
  No accepting composition or activation is requested. Hosted evidence must be
  checked at the actual review head; the twelve timing groups are synthetic.

- Confirmed Member 4's nomination for disposable test-only provisioning/key
  custody and independent restore-fence ownership; production authority/unlock
  remains unauthorized. Started clean at merged main `eaae90f`, with one worktree,
  no stashes/untracked work and no applicable AGENTS.md. Preserved prior branch
  and created `feat/member1-jnp-deadline` from origin/main; no unrelated branch moved.
- Member 4 confirmed no frozen fence/instrumentation symbols or PR revision yet
  and explicitly requested proposed server-only BFF hooks for joint alignment,
  without new wire fields or an accepting composition.
- Found and corrected the earlier arithmetic error: the original six allocations
  summed to 12000ms. User chose counterproposal 1: keep 11000ms and reduce reserve
  to 1000ms, retaining additional 4000ms observation. This is an unmeasured draft
  for joint review, not activation approval. Invalid totals are rejected.
- Added `jnp-deadline.ts`: explicit immutable budget profile/claim, monotonic
  origin before preflight, remaining-budget/signal contexts, invocation-bound
  body-receipt/application start/end markers, phase/overall caps and sanitized
  frozen timing samples. Missing/late/out-of-order markers, concurrent reuse,
  idle expiry or monotonic rollback deny. Local pending work remains observable
  after timeout; observation expiry never establishes backend settlement.
- Added `jnp-pool-inventory.ts`: counter-only PG snapshots, configured aggregate,
  explicit missing observations, duplicate/invalid entry rejection and frozen
  reports without URLs/credentials. Real BFF LOGIN pool test verifies two actual
  borrowed connections; complete Auth/admin/shared pool registration remains a
  composition requirement, not automatically discovered or measured here.
- Twelve new synthetic clock/barrier groups bring unit/regression coverage to
  **77 passing tests**. Existing **22 real PostgreSQL/Auth joint groups** pass;
  those do not exercise the proposed coordinator phase policy or Member 4's new
  fence. [Interface and evidence limits](../api/member1-jnp-boundary-hooks-v1.md).
- Also passed local typecheck, zero-warning lint, production build, **12 browser/
  default-deny checks** and whitespace checks. Client assets contain no new JNP
  server-hook or synthetic-identity markers. Hosted results must be checked at
  the published head; local fake-clock tests do not establish receiver enforcement.
- Normal runtime/coordinator, HTTP wire/adapter, custody SQL/adapter, Auth source
  and providers are unchanged. Remaining-budget bindings to real authority,
  SQL/pool/transport ports, trusted receiver correlation, verified settlement and
  permit-margin enforcement remain joint review/implementation dependencies.
  No accepting composition, grants/keys, environment unlock or retirement added.

## Direct restricted BFF LOGIN follow-up — 8 December 2026

- Started at clean `9d674396f2edb35f2419141e770b2628a8f21521` on PR #291's
  existing feature branch. Verified PR remains open/draft at that head; one
  worktree, no stashes/untracked edits, no applicable AGENTS.md. Preserved all
  workspace state and made no main/worktree/stash changes.
- Converted the entire joint suite's custody pool factory from owner credentials
  plus startup role switching to direct `bff_joint_runtime` LOGIN URLs with a fresh
  disposable test password. Owner setup hardens PUBLIC database/schema rights and
  grants only CONNECT/USAGE, custody SELECT plus exact INSERT/UPDATE columns and
  control SELECT/UPDATE(id) for locking. No sequence privileges, role memberships,
  ownership or elevated role flags. Runtime cannot connect to Auth's database.
- Added exact groups `restricted BFF LOGIN authenticates directly on separate
  pooled connections with minimal custody privileges` and `restricted BFF LOGIN
  rejects DDL, ownership changes, role escalation and non-BFF mutations`.
  Both physical connection identities must match the restricted LOGIN. Permission
  negatives require 42501 under that same authenticated identity and roll back;
  unrelated sentinel data must remain unchanged. No owner-switched custody suite
  is retained: all prior 20 groups remain, with every custody path using the direct
  LOGIN, including both row-wait/expiry tests and full completion/reconciliation.
- Fixture/observation/fault SQL remains explicitly owner-connected. Auth also
  remains owner-connected here; Member 2's PR #292 supplies its separate E6 tests,
  not a combined deployment acceptance. Teardown revokes test ACLs and drops the
  role without deleting original custody records before whole-cluster disposal.
- Runtime, durable adapter/lease code, production migrations, Auth source, browser
  routes and activation gates remain unchanged. No real grant/key/provisioner or
  accepting restore authority was introduced. PR remains Draft pending Members
  2/4 review of the new commit. Final verification is recorded below/in the PR.
- Passed locally: **22 joint groups**, including the two new direct LOGIN tests,
  password rejection 28P01 and permission rejection 42501; **65 regression tests**,
  **12 browser/default-deny checks**, typecheck, zero-warning lint, production build
  and whitespace checks. Local joint transport remains validated TLS over a named
  pipe because of Avast TCP interception; hosted CI uses TCP/native fetch and must
  be verified at the new head. No deployment or activation evidence is implied.

## Lease row-wait review correction — 8 December 2026

- Follow-up to static review of PR #291 at `d5cf41a1161f62a6c7905029fca3bb4c21449895`.
  Clean feature branch, one worktree, no stashes/untracked work; PR remains open
  and draft. No main update or unrelated branch changes were necessary.
- Corrected `PostgresAdmissionCustody.row`: acquire the custody row lock first,
  then sample its persisted lease against the database clock in a separate
  statement. A locking SELECT projection can cache validity before waiting.
  Existing completion UPDATE retains its fresh expiry predicate.
- Added two real PostgreSQL pre-dispatch row-wait regressions, covering current
  claim and durable-disable checks. Backend lock-state observation proves the
  wait began before expiry; the blocker releases only after the actual DB lease
  deadline. Expired checks must return false with zero Auth calls/completions,
  retaining original binding/admission/job/fence and pending disabled state.
- Both new cases reproduced the cached-true bug against the reviewed lease
  implementation (18 pass, 2 fail). Restoring the fix passes all **20 joint tests**
  over local TLS sockets with real PostgreSQL/Auth. Also passed **65 regression
  tests**, typecheck, zero-warning lint, production build, **12 Playwright checks**
  and whitespace checks. Hosted TCP results must be verified at the new PR head.
- Qualified role evidence: BFF connections authenticate as owner and select an
  effective non-owner role; tests now assert both session_user and current_user.
  This is not separate restricted LOGIN authentication evidence. Auth uses test
  owner credentials. Separate BFF LOGIN coverage and Member 2's Auth E6, control-ID
  privileges, deadline allocations and restore-permit expiry remain open gates.
- Production/default runtime wiring, Auth contract/source and browser routes
  remain unchanged. No activation, deployment, signing/grant provisioning or
  session retirement is authorized. Final verification is recorded in the PR.

## Durable admission cancellation custody — 8 December 2026

- Published implementation `b440e7997076289f6f749636a61e5cf244db70d7` on
  `feat/member1-durable-admission-recovery` in [draft PR #291](https://github.com/isuru6106/GigzLK/pull/291).
  Verified open/draft status and exact implementation head. Marketplace, Admin and
  new durable-cancellation hosted jobs were running at publication; no hosted TCP
  success is inferred from local named-pipe evidence. No merge/activation requested.

- Inspected actual root/origin, clean status, one worktree, no stashes or
  untracked files, and main divergence (0 local / 5 remote commits). No applicable
  AGENTS.md found. Verified #289 merged at `230f04691907b344c1c9ba72c5b09529d7c589ca`;
  fetched and fast-forwarded main there. Preserved prior branch at `8270f41` and
  all local work. Created previously absent `feat/member1-durable-admission-recovery`
  from that baseline. No destructive Git action or service start for Git sync.
- Added `PostgresAdmissionCustody` and `admission-custody.sql`. Original operation,
  admission and job are retained; disabling/deletion/lease acquisition can commit
  atomically. Control-first transactions, independent default-denying restore
  fence, immutable identities, retained-record bounds, lease expiry/fencing and
  conditional completion prevent replacement/recreation. Unsupported login and
  known-attempt credential ports still deny. Runtime wiring is unchanged.
- `CustodyStore.complete` additionally receives the exact validated admission
  confirmation. Auth success still requires independent local disabling/deletion
  and a current lease before terminal BFF state can commit. No record/fence is
  deleted; no credentials, grant selectors or assertions are written to custody.
  Existing per-invocation authority snapshots remain intact across database waits.
- In-flight capacity remains held until confirmed database settlement; an unknown
  rollback/commit settlement quarantines the slot. Lost completion acknowledgement
  returns false even if the terminal write committed. Original row/job/fence remain
  available for explicit idempotent reconciliation; rollback is never inferred.
- Added pinned `pg` / `@types/pg` 8.23.1 and dev-only disposable PostgreSQL
  `embedded-postgres` 17.12.0-beta.19. Added `npm run test:joint` and dedicated
  `durable-cancellation` CI job. Runner owns fresh databases/cluster, applies
  migrations only there, generates ephemeral TLS/signing material and verifies
  its fresh temporary path before cleanup; no external database URL is accepted.
- Local evidence: **18 durable/joint test groups** exercise actual PostgreSQL,
  Auth controller, assertion verification/replay/grant/fence writers and BFF
  coordinator/storage. Tests cover real rollback, lease/capacity/fencing, under-lock
  revocation races, independent grant retry, immutable handoff mutation, associated
  session revocation, malformed/wrong/late/disconnected HTTP and uncertain local
  acknowledgement. BFF queries run as a restricted non-owner test role; Auth uses
  test-owner credentials, not proposed production runtime privileges.
- TCP TLS on this Windows machine was intercepted by Avast's untrusted root.
  Kept certificate validation enabled and added explicit test-only `--local-socket`
  mode. Executed joint tests with real HTTP/TLS over a fresh named pipe, native
  HTTPS and ephemeral CA/hostname verification; untrusted CA and wrong hostname
  are rejected. Default CI mode keeps TCP/native fetch. Local named-pipe results
  do not establish deployed TLS ingress or stand in for hosted TCP results.
- Also passed **65 existing synthetic BFF unit/model tests**, typecheck,
  zero-warning lint, production build and **12 Playwright executions** on isolated
  port 3002 (8 browser journeys, 2 mapping checks, 2 production denial checks).
  The old model remains fast regression coverage; it is not used as persistence
  in the new joint suite. New suite's remaining fixtures are explicit authority/
  restore gates, opaque encrypted-byte placeholders, ephemeral registration/keys,
  response fault injection and simulated acknowledgement loss after real COMMIT.
- [Contract, privilege scope and evidence limits](../api/member1-durable-admission-custody-v1.md).
  No Auth source, browser routes, real keys/grants, production migration or runtime
  activation is changed. General credential custody/encryption, deployment roles,
  measured aggregate budgets/ingress, independent protected restore, browser
  payload/delivery and session/reference retirement remain joint gates.

## BFF admission cancellation adapter — 8 December 2026

- Published implementation `117998dc6af7ba5f60b27f18aba674a035d7ed8c` on
  `feat/member1-bff-admission-cancellation` in [draft PR #289](https://github.com/isuru6106/GigzLK/pull/289).
  Verified open/draft status, main base and exact implementation head. Hosted
  Marketplace/Admin checks were running at publication; local results below do
  not claim hosted success. Joint review only, no merge or activation requested.

- Inspected root/origin, clean tracked/untracked status, worktrees, branches,
  stashes and main divergence before editing. One existing worktree and no
  stashes. Existing `feat/member1-admission-fence-recovery` at `64b04ef` preserved.
  Local main was 46 commits behind with zero divergent commits; fetched and
  fast-forwarded it to `752005d73fb75383e634c5c9ae0fd0e7cf1957d6`. GitHub confirms
  #286 merged at `e7781b3` and #287 at `752005d`. Created the previously absent
  `feat/member1-bff-admission-cancellation`. No reset, cleanup, stash manipulation
  or main push; no service was started for Git synchronization.
- Inspected merged Auth recovery controller/wire/config/authority and tests,
  service-assertion and gateway TLS/redirect conventions, existing BFF coordinator
  and ports, model tests and Member 1 trackers. Auth cancellation is mounted but
  protected restore authority still denies. No Auth contract/schema changes.
- Added `admission-cancellation-adapter.ts: createAdmissionCancellationAdapter`
  and `admission-recovery.ts: registrationFor/admissionReference/snapshotAdmissionRecovery`.
  Added server-only `AdmissionRecoveryAuthorization`, explicit pending result and
  `Authority.admissionRecovery`; the production implementation denies. Wired the
  coordinator's unassociated recovery path to snapshot independently resolved
  authority before further store waits and hand it to `AuthPort.cancelAdmission`.
- Request is fixed HTTPS POST to `/internal/v1/auth/login/admissions/cancel`,
  exact `{grantId, grantVersion, reference}`. Original reference is the persisted
  caller/MARKETPLACE/context/namespace/epoch/component, not a replacement identity.
  Local CANCEL_ADMISSION maps to fixed scoped CANCEL_LOGIN registration. Bearer
  worker assertion is separately injected; no production signer or grant exists.
- Frozen defensive copies include original operation/job/fences, admission,
  worker identity, grant issuer/ID/version and registration. Overlapping calls
  have separate snapshots. An explicit retry may resolve another grant while
  retaining the same original business reference. No shared current-grant field.
- Exact seven-field Auth result is runtime-validated. Invalid/unknown/denied,
  timeout/network/parse errors return RECOVERY_PENDING; coordinator remains false
  and does not complete. Confirmed Auth cancellation only attempts conditional
  local completion; stale/uncertain local writes remain pending. No reservations,
  fences, credentials, disabled contexts or replacement permissions are released.
- Verification passed: **65 Node BFF tests** (14 new synthetic test groups),
  `npm run typecheck`, zero-warning `npm run lint`, `npm run build` and **12
  Playwright executions** (8 browser journeys, 2 mapping checks, 2 production HTTP
  denial checks). Browser run used ignored local configuration on port 3002 to
  preserve prior previews. All assertions passed; Windows server cleanup needed
  explicit termination of the verified test-only process tree; runner exited 0.
  Controlled promises/fake timers cover concurrency, mutation, signer/fetch/body
  deadlines, original-reference retention and local completion uncertainty.
- Tests mock fetch/signing and use the existing synthetic custody model. No real
  Auth/database/TLS/grant, hosted runtime or protected restore verification is
  claimed. Test fixture Auth namespace/epoch/component now use canonical UUIDs.
  Built client assets contain no grantVersion/worker-registration/synthetic-secret
  markers. Runtime/browser routes, Auth and infrastructure are unchanged against
  baseline; no generated output or dependencies are included.
- Updated checklist, remaining tasks, login slice and reference inventory; current
  [mapping and remaining gates](../api/member1-admission-fence-review-v1.md#cancellation-adapter-follow-up--8-december-2026).
  Real custody/worker, independently verified grant provisioning/signer, numeric
  budgets/CA/ingress, protected restore and browser/payload/delivery approval remain
  pending. Default-denying runtime is unchanged. No activation, deployment, merge
  or session/reference retirement is approved by this milestone.

Current update: 7 December 2026. Repository owner merged foundation
[PR #270](https://github.com/isuru6106/GigzLK/pull/270) into main at `1d1fc23`.
Current branch: `feat/member1-admission-fence-recovery`, based on main `a27a51f`.
PR #275's pre-admission candidate is now merged by the repository owner. The
latest section records review of Auth PR #280 and isolated BFF fence recovery.
Source merge does not approve live Auth or session retirement.

## Starting baseline — 7 December 2026

- Workspace initially empty. Windows/PowerShell and VS Code were available;
  Git, Node/npm and gh were absent from PATH and common install locations.
- Cloned the specified repository into the empty workspace, without git init.
- Inspected commit: `595be1f1863ebd3c6bd88cea501a2692b3ec8f5f5a8d51fbbf3b2a1511cc8772`.
  Clean `main...origin/main`; recent merge PR #267. Fetched remote references.
- No applicable AGENTS.md, root README, apps/, packages/, Member 1 trackers or
  existing frontend lockfiles found. Existing service installs use separate npm
  locks and Node 24. No other member's service or workflow was changed.
- Current branch: `feat/member1-marketplace-foundation` (created locally).
  Git identity supplied by user and configured repository-locally.
- Reviewed repository architecture, service and workflow conventions, Member 4
  checklist, Auth login reference/browser-delivery documents, ML API/docs and
  original fixtures, Operations README and Dispute API/summary/coordination/events.
- Auth reference workflow remains isolated and default-denying. Older issuance
  documents lag its source description; neither establishes browser delivery.
  Operations is Java 21 and denies business routes; existing Member 2 services
  remain NestJS. No backend rewrite or backend test execution was undertaken.
- Test totals printed in other members' documents are reported historical
  evidence only, not tests rerun by Member 1.

## Foundation implementation

- Independent Marketplace and Admin Next.js App Router apps with TypeScript,
  Tailwind integration, shared CSS theme, independent manifests and lockfiles.
- Marketplace: responsive navigation, sample browse/filter/empty/detail,
  Worker/Publisher shells, explicit disconnected sign-in, loading helper.
- ML preview reads original fixtures unchanged through explicit wire-to-UI
  mapping. Preserves ordering, null/zero and unknowns; both mismatch filters off
  by default. Loading/empty/unavailable/unauthorized are distinct demo states.
- Admin: independent overview and disconnected dispute-review shell. No records,
  statistics, privileged commands, localStorage roles, cookies or credentials.
- Node-runtime readiness routes return 503/no-store. No live service adapters,
  Auth session implementation, automatic retries or financial calculations.
- Added scoped frontend CI, Chromium desktop/mobile tests, Windows setup guide
  and terminal environment helper. Domains are planning assumptions only.

## Commands/checks actually executed

- Environment: PowerShell version, OS version, Get-Location, Get-Command,
  common executable paths, directory listing, VS Code extension listing.
- `winget install --id Git.Git --exact --source winget ...` and GitHub.cli
  succeeded; installer hashes verified by winget.
- Node official release metadata, ZIP and SHASUMS256 checked; `node --version`
  = 24.23.0, `npm --version` = 11.21.3. `git --version` = 2.56.1.windows.2.
  GitHub CLI installed version 2.106.1; `gh auth status` not signed in.
- `git clone`, status, log, remotes, branch inventory, fetch and feature branch.
- Official npm metadata checked for versions, Next engine/React peers and lint
  compatibility; TypeScript kept at 5.9.3 instead of incompatible latest 7.x.
- First npm installs stalled on UNABLE_TO_VERIFY_LEAF_SIGNATURE. Stopped only
  those npm processes. Node fetch with NODE_USE_SYSTEM_CA=1 returned HTTP 200;
  restarted installs with system CA trust, TLS verification still enabled.
- `npm ci` passed independently in both apps; each reported zero audited
  vulnerabilities. Both apps passed `npm run typecheck`, `npm run lint`
  (zero warnings) and `npm run build`.
- Initial typecheck caught an incorrect relative fixture path, corrected.
  Initial lint caught anonymous PostCSS exports, corrected in both apps.
- Playwright 1.65.2 installed Chromium 159.0.8154.6 (revision 1255), headless
  shell, FFmpeg and Winldd into ignored `.local-tools/playwright/`.
- Initial full-Chromium/concurrent runs timed out during navigation. A later
  concurrent standard-headless run exposed the job filter's ambiguous exact
  label lookup and intermittent pending RSC navigation. Added explicit field
  IDs/labels, used standard headless Chromium and one worker per suite, then
  ran the two apps sequentially. No timeouts were increased or assertions
  skipped; the underlying concurrent browser/RSC issue was not established.
- Final Marketplace: **10 tests passed** (8 browser journeys + the mapping
  test repeated in desktop/mobile projects). Admin: **2 browser tests passed**.
  Includes navigation, browse/filter/empty/detail, disconnected workspaces,
  keyboard focus, 390px mobile overflow, recommendation null/zero/order/unknown
  handling and all preview states; Admin readiness 503/no-store/no cookie.
- Desktop/mobile Marketplace and Admin PNGs and recommendation PNGs captured
  under ignored app `test-results/` directories. Marketplace desktop/mobile,
  recommendation desktop and Admin mobile layouts visually reviewed.
- PowerShell initially disabled scripts. Verified process-scoped RemoteSigned
  plus the terminal helper, with no persistent policy change. Commands use
  npm.cmd/npx.cmd. No browser or database integration is inferred from builds.
- `git diff --check` and staged whitespace checks passed. Staged scope inspected:
  only Member 1 apps, theme, helper, ignore rules, trackers/setup and frontend CI;
  no secrets, generated builds, node_modules or other member changes staged.

## Publishing and resume — historical foundation session

No push or PR yet. No merged frontend or live integration.

- Marketplace foundation milestone: `776e5ae`.
- Separate Admin foundation and frontend CI: the commit containing this entry,
  titled `feat(admin-web): add separate admin foundation and frontend CI`.
- Both commits use branch `feat/member1-marketplace-foundation`; neither is
  remotely available yet. `gh auth status` still reported not signed in after
  final checks. No push was attempted without authentication.
GitHub sign-in is manual: `gh auth login --web` in the user's terminal.

Resume: use the process-scoped script-policy step in the setup guide and
dot-source `scripts/member1-env.ps1`. Both apps are installed and checked.
Start dev servers with `npm.cmd run dev` from each app. Run suites sequentially
after production builds; stop existing servers on their ports first.
Push/open review PR only after authentication, then record its actual URL
and hosted CI results. Keep MOCKED statuses until real integration exists.
Next independent milestone: profile/application/offer/contract UI mocks and
memory-only email verification UI against reviewed contract.

## Publishing and minimum BFF follow-up — 7 December 2026

This section supersedes the historical publishing/resume status above.

- Reinspected clean branch `d99f767`, origin, worktrees and local/remote refs;
  no applicable AGENTS.md. Fetched origin/main `8f23b64` (new learning catalog);
  preserved it. Auth subtree is unchanged against the inspected baseline.
- Ran interactive `gh auth login --web`; user completed browser/device flow.
  CLI's final Git setup initially could not find Git on PATH. Set this process's
  PATH, verified authenticated account and ran `gh auth setup-git` successfully.
  No passwords or raw tokens requested or printed.
- Reran **both foundation apps**: locked `npm ci`, typecheck, zero-warning lint,
  production build; Marketplace 10 tests and Admin 2 passed. Stopped only the
  two earlier preview processes before running suites. Published existing
  foundation branch unchanged and opened PR #270 against main.
- Hosted foundation run [47813890475](https://github.com/isuru6106/GigzLK/actions/runs/47813890475):
  Marketplace and Admin jobs both SUCCESS, verified through gh PR JSON.
  No merge/deployment performed.
- Created separate `feat/member1-bff-login-slice` from foundation `d99f767`.
  It must target `feat/member1-marketplace-foundation` while PR #270 is open;
  rebase/retarget after reviewed foundation merge, not duplicate its changes.
- Inspected Auth workflow/issuance/reference/recovery, AppModule/controllers,
  admission/acknowledgement/retention/cleanup writers, schema and relevant unit
  specs/API docs. Current `/internal/v1/auth/session/check` is registered;
  login and reference lookup/logout remain internal/default-denying. Older
  design implementation summaries lag source. No Member 2 source changed.
- Added BFF candidate `server/auth/{ports,orchestrator,http,denied,runtime}.ts`
  and Node login/session/logout routes. Production ports all deny; no cookie,
  accepted CSRF/bootstrap, admission, live transport/signer or persistent store.
  The candidate starts from an already-admitted binding; pre-admission interface
  and trustworthy browser continuity still need review before new-login wiring.
- Synthetic ordering covers one original reservation before credential dispatch,
  same-context CSRF before body reads, payload-authority gate, metadata-only
  duplicates, authoritative current-state checks and local recheck after IO,
  disable-before-revoke with pending reconciliation and fenced worker completion.
  Missing/denied/unavailable lookup never creates a replacement. No refresh or
  mutation replay. No production fallback/mock adapter exists.
- Added exact candidate matrix, reference inventory and copyable Member 2 review
  in docs/api. Inventory explicitly marks absent BFF stores/acks/outboxes/leases/
  cleanup/restore. Auth retirement remains blocked pending both owners' review.
- Pinned `server-only@0.0.1` and `jsonc-parser@3.3.1`, verified via official npm
  metadata; no crypto/database/auth-library installation or backend upgrades.
- BFF 25 synthetic state-model/in-process handler tests passed; typecheck,
  strict lint and production build passed. Initial test-only TS narrowing error
  corrected. Original 23-test pass was broadened for exact context-bound CSRF,
  malformed UTF-8 and body selector rejection; no failure was skipped.
- Final BFF clean `npm ci` passed (zero audit vulnerabilities), followed by
  typecheck, zero-warning lint, production build and `npm test`: **25 synthetic
  model/handler tests and 12 Playwright executions passed** (8 browser journeys,
  2 mapping executions, 2 actual Next-route HTTP denial checks). The HTTP checks
  also verify unsupported methods return 405/no-store. No authenticated browser
  journey is claimed.
- No BFF database/concurrency, cryptographic key, Auth database/integration,
  browser cookie-ordering or restore test was run. Test-only memory state and
  synthetic grants do not prove those properties. No live login is enabled.
- Published implementation commit `6ef0c8e`; [draft PR #272](https://github.com/isuru6106/GigzLK/pull/272)
  targets the foundation branch. Hosted run
  [47816151561](https://github.com/isuru6106/GigzLK/actions/runs/47816151561) passed
  Marketplace (including BFF tests) and Admin jobs at that code commit.
- Posted the explicitly authorised narrow Member 2 technical review on
  [Auth PR #266](https://github.com/isuru6106/GigzLK/pull/266#issuecomment-7481418547).
  Copyable source: `docs/api/member1-auth-review-2026-12-07.md`. No email/chat sent.
- Refetched main `67383021eea54664fae33c1b04e9b2bbdf22ad28`; Member 4 learning
  progressed, but Auth diff against inspected `8f23b64` is empty. No backend,
  infrastructure, ML or Admin source changed by this BFF increment.
- Checked production client assets for BFF server/test markers; none found.
  Staged scope and whitespace inspected; generated assets, dependency directories
  and local tools remain ignored. Documentation evidence follow-up is separate
  from the tested implementation commit. No deployment or PR merge performed.

- During final publication, `isuru6106` marked PR #272 ready and merged it into
  **the foundation branch**, merge `9ce0817` (GitHub timestamp
  `2026-12-07T12:05:41Z`). This agent performed no merge. PR #270 remains open
  against main. Preserved that merge by fast-forwarding the local foundation;
  applied the documentation-only evidence follow-up there and updated PR #270's
  title/body to describe the combined final scope. The old BFF branch retains
  its pushed documentation commit `faf028e`; it is not an additional reviewed
  code increment. Source/tests are unchanged against `6ef0c8e`.

Resume on foundation branch after loading `scripts/member1-env.ps1`. Check PR #270;
PR #272 is merged into its branch, not main. Do not merge automatically. Next priority is review
of the admission/wire/authority/continuity/store/key/restore gates, followed by
real disposable persistence tests once the mechanism is approved. Additional
mock screens are lower priority under the user's latest instruction.

## Proposed pre-admission follow-up — 7 December 2026

- Reinspected clean branch, instructions, refs and PR state. PR #270 is now merged
  by the repository owner; new main `84ba403` also includes Member 4 badge/media
  work. Created `feat/member1-bff-pre-admission` from that main, with no overwrite
  or backend edits. Previous progress sections retain their historical evidence.
- Member 2 supports default denial but calls the sequence **proposed for joint
  review**, not enablement. No proof, cookie, transport or retirement gate waived.
- Split pre-admission BFF operation (`PreAdmissionBinding`) from prepared Auth
  admission (`AdmissionBinding`) and returned attempt association (`Binding`).
  BFF operationId/bffEpoch/selectionGeneration/operationFence are distinct from
  Auth namespaceId/epoch/attemptComponent/attemptId.
- Candidate `login` now orders: BFF reserve with recovery intent; Auth namespace;
  one original component; persist namespace/epoch/component; Auth reservation;
  consume once; persist returned attempt association; separate payload authority;
  verification/issuance. Each uncertain step stops without replacing/retrying.
- Admission authorization and verificationClaim remain separate transient
  server-only adapter results. Neither enters store/claim inputs. Explicit
  snapshots strip extra metadata fields and prevent adapter result mutation
  during association from redirecting verification. No new Date wire mapping.
- Historical disclosure and CANCEL_LOGIN have distinct authority checks;
  unassociated reconciliation remains unresolved with no invented status lookup,
  reconsumption, cancellation confirmation or new attempt. Independent worker
  identity/issuer/scope/freshness/revocation still needs an accepting review.
- Extracted test-only model to `server/auth/test-model.ts`; added focused
  `pre-admission.test.ts`. Final **40** synthetic model/handler tests pass,
  plus typecheck, zero-warning lint, production build and 12 Playwright executions
  (8 browser journeys, 2 mapping tests, 2 real Next-route denial HTTP checks).
  Clean `npm ci` passed with zero audit vulnerabilities. Initial test-only union
  narrowing errors were corrected; no tests skipped. Added a final custody
  allowlist case, then reran all source checks. No real database atomicity,
  cryptography, transport or browser
  ordering guarantee is established by this single-process model.
- Updated matrix, reference inventory, setup and trackers. Real persistence,
  accepting caller/context/payload proof, Auth transports/Date serialization,
  browser delivery, workers/keys/restore remain blocked for joint review.
- Production client-asset scan found no BFF server or synthetic secret markers.
  Auth subtree is unchanged against the reviewed `8f23b64`; no backend, Admin,
  infrastructure, ML or dependency versions changed in this follow-up.
  Relevant staged scope and whitespace were inspected before commit.
- Published implementation `3a47200` on `feat/member1-bff-pre-admission` as
  [draft review PR #275](https://github.com/isuru6106/GigzLK/pull/275), against
  main. This is a proposed interface sequence, not joint acceptance or live
  enablement. Hosted follow-up results must be checked against the actual head;
  local evidence above does not stand in for hosted CI.

Resume on the pre-admission branch; use the existing Windows environment helper
and Marketplace checks. Review this proposed sequence before implementing real
storage/transport. The partial inventory still cannot approve session retirement.

## Admission cancellation fence review/follow-up — 7 December 2026

- Clean starting tree; no applicable AGENTS.md. Fetched main
  `a27a51f3a07328c5c3ac4ecefb3f15f1dc55f031`. GitHub confirms PR #275 merged and
  PR #280 merged. All **nine PR #280 checks SUCCESS** verified via gh JSON.
  Created `feat/member1-admission-fence-recovery` from main; no backend edits.
- Reviewed `auth-admission-cancellation-fence-v1.md`, AuthAdmissionFenceService,
  default-denying authority, shared cancellation writer, retained-fence SQL/FK/
  triggers, schema/unit specs and runtime registration. No fence controller or
  accepting worker registration exists. Did not apply migrations or rerun Auth's
  database/unit/HTTP suites; published totals remain owner/hosted evidence.
- Added isolated `AuthPort.cancelAdmission` domain mapping for persisted original
  scope with no attempt ID. Exact six-field echo + AUTH_ADMISSION_CANCELLED is
  required. Known attempt keeps separate AUTH_ATTEMPT_CANCELLED mapping.
- Reconciliation requires separate CANCEL_ADMISSION authority, current claim and
  independent authoritative local disabling proof via `isDisabledForRecovery`.
  Auth confirmation cannot supply BFF fencing/deletion/intent. Conditional
  completion must recheck binding/lease/local state; uncertainty stays pending.
- Unknown namespace/component still cannot dispatch. No new component, lookup
  inference, admission consumption, password verification, credential/cookie
  installation, implicit anonymous fencing or automatic retries added.
- Added eleven synthetic mapping tests, including wrong/partial/extra status/
  scope, denied grants, stale workers, retained old epoch, absent local fence,
  capacity exhaustion, lost acknowledgement/reconfirmation and uncertain/stale
  completion. Clean `npm ci` passed with zero audit vulnerabilities, followed by
  typecheck, zero-warning lint, production build, **51 model/handler tests** and
  **12 Playwright executions** (8 browser journeys, 2 mapping tests, 2 actual
  production-route HTTP denial checks). No Auth database tests rerun here.
- All production ports still deny. Real BFF persistence/worker/transport, worker
  issuer/proof/freshness/revocation, wire/canonical-reference schema, deployment
  of compatible migration/writers, capacity/headroom/timeouts and independent
  custody/browser/restore review remain gates. No session/reference retirement
  is approved. See `docs/api/member1-admission-fence-review-v1.md` for full review
  and copyable Member 2 reply.

Resume on the admission-fence branch with the existing environment helper. The
candidate is for review only; next step is agreement on wire/grants/budgets and
real durable local-fencing/worker implementation, then disposable persistence
tests. Do not interpret hosted Auth race evidence as BFF persistence proof.

Published implementation b6ed558 on feat/member1-admission-fence-recovery: https://github.com/isuru6106/GigzLK/pull/283 (created for draft joint review; all production ports deny). Hosted checks are visible on that PR; local model results are not durability or live-integration evidence.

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
