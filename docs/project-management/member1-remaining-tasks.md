# Member 1 remaining work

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


## Blue UI review milestone — 18 December 2026

The blue Marketplace redesign is implemented locally on
`feat/gigzlk-marketplace-ui-redesign` from main `374188b`; review/merge and actual
deployment remain pending. Landing, browse, detail/apply and unavailable Auth
layouts are complete for the documented browser surface. This supersedes the
earlier visual direction, without claiming accepting backend integration.

Remaining: live Auth/custody and gateway review; browser registration/reset/
verification contracts; richer filters/listing fields; inbox/PayHere/reviews/ML
BFF mappings; current role navigation and accepted Socket.IO/redaction boundary.
Admin redesign and production approval remain separate. No frontend can close
these gaps by exposing service credentials or bypassing default-deny gates.
See [matrix](../api/member1-marketplace-redesign-matrix.md) and
[implementation/evidence](../api/member1-marketplace-ui-redesign-v1.md).

## Prior merged tracker snapshot

Updated: 13 December 2026 (Asia/Colombo). Reviewed `origin/main` at `daf00ec`,
including merged #324/#325 consumer wiring, #326 PayHere and #327 Auth typing fix,
as well as PR #307 merge `cd2a06c` and contract correction `4dc4453`.
This tracker supersedes the earlier pre-merge sequencing; historical evidence
remains in [progress](member1-progress.md).

## Phase 1 / Phase 2 — merged implementation

- [x] Core service build/migration foundations, including Auth, Payment and
  Notification; this does not mean VPS migrations were applied.
- [x] Bounded candidate cross-service consumer plumbing (#324/#325), preserving
  denied/unavailable results and independent authority/disclosure requirements.
- [x] PayHere Sandbox checkout hash and configured `notify_url` IPN adapter,
  idempotency/tamper/reversal tests and historical provider separation (#326).
  Verification uses synthetic callbacks, not accepted real merchant integration.
- [x] Auth spec PEM string typing fix (#327).

- [x] Marketplace and separate Admin foundations and BFF-facing service forms.
- [x] Typed HTTP clients, strict response projections, deadlines/circuits and
  current authority/CSRF/disclosure ports for the implemented #307 route inventory.
- [x] Jobs discovery/detail/publication/application, assignment Contract lookup,
  Payment read/approval, Chat HTTP/history, Schedule reads, Learning, Crew and
  Dispute contract wiring; Marketplace forms and separate Admin read projections.
- [x] Chat Socket.IO hooks, bounded in-memory messages, uncertainty retention and
  notification invalidation contract, without an accepting normal gateway profile.
- [x] Actual Crew JOIN membership projection and version-zero Payment validation.
- [x] Durable admission cancellation, immutable original identities, direct
  restricted BFF LOGIN tests, post-lock lease checks and conditional completion.
- [x] Listing cancellation endpoint, awaitable lifecycle, PostgreSQL journal and
  atomic business receipt contracts, budget/terminal-evidence checks and scoped
  owned-preinitialized verification readiness (#299/#300/#303/#304).
- [x] Auth admission browser recovery/completion/replacement-readiness contract
  and lockout UI alignment (#300/#301), separate from Marketplace listing closure.

Checked items represent merged code/contracts and their recorded verification,
not deployed or universally accepting operations. See the exact routes and test
boundaries in [the merged handoff](../api/member1-phase1-upstream-wiring-v1.md).
`JOB_CLOSED` never confirms Auth admission cancellation or replacement readiness.

## Phase 3 — pending deployment / activation

- [ ] VPS PostgreSQL `UTC` lock/configuration and reviewed migrations.
- [ ] Production Kafka outbox/consumer activation with reviewed authority,
  capacity, operational ownership and reconciliation.
- [ ] PayHere Lite merchant approval and accepted merchant/domain setup.
- [ ] Reviewed Live switch (`PAYHERE_SANDBOX=false`), Live credentials and public
  HTTPS `notify_url`. Current provider runtime denies live use; configuration
  changes alone are insufficient and no live credentials are introduced here.
- [ ] Production frontend deployment and post-deployment/security verification.

## Phase 4 — pending Member 1 UI work

- [ ] Auth login/register UI with accepting custody, CSRF/Origin and browser
  delivery; existing preview/lockout components do not complete sign-in.
- [ ] PayHere checkout, return and cancel UI with original-operation recovery;
  browser return/cancel is not authoritative financial confirmation.
- [ ] Notification inbox UI with recipient/disclosure checks; push invalidation
  is not inbox content or delivery confirmation.

- [ ] **Pending Phase 4:** Marketplace UI redesign, responsive/accessibility review
  and verified redesigned flows.
- [ ] **Pending Phase 4:** Admin UI redesign with separate audience/MFA boundaries.
- [ ] **Pending Phase 4:** Public `/` landing page; the existing browse/preview
  homepage does not complete the requested landing-page redesign.
- [ ] **Pending Phase 4:** Production SEO metadata, sitemap and robots coverage.
  Existing baseline metadata does not establish completion of this deliverable.

## Remaining integration and activation gates

- [ ] Reviewed accepting BFF runtime composition: server-owned session/custody,
  CSRF/Origin, service signing, durable mutation ownership and final disclosure.
  Normal Marketplace/Admin wrappers remain `domainAttachmentReady=false`.
- [ ] General Auth login/admission transport and browser credential delivery,
  current replacement-sign-in authority and complete recovery acceptance.
  Proposed admission bootstrap/cancel/reconcile/replacement routes remain unmounted.
- [ ] Broader profile/offer/registration and deferred attendance mutations,
  emergency reporting, reviews, notification inbox and ML feed BFF/UI integration.
  Merged owner PRs #309/#310/#311 are upstream evidence, not proof these frontend
  journeys or all missing transports are connected.
- [ ] Accepted gateway/proxy and current pinned-principal authority for real
  browser Socket.IO use; Admin sockets need their separate reviewed contract.
- [ ] Joint environment-specific role/key provisioning, measured aggregate
  pools/deadlines/capacity, CA/TLS/ingress and independently protected restore
  fencing/reconciliation verification before accepting runtime traffic.
- [ ] Production activation and frontend deployment authorization. The scoped
  #304 verification profile does not authorize production or normal runtime.

No outstanding item permits direct browser access to private service credentials,
replacement of uncertain operations, automatic timeout-based capacity release or
session retirement. Unsupported operations stay explicitly unavailable. Production
and unconfigured runtime remain default-denying.
