# Member 1 remaining work

Updated: 12 December 2026 (Asia/Colombo). Reviewed `origin/main` at `1ccd788`,
including PR #307 merge `cd2a06c` and contract correction `4dc4453`.
This tracker supersedes the earlier pre-merge sequencing; historical evidence
remains in [progress](member1-progress.md).

## Phase 1 / Phase 2 — merged implementation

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

## Phase 3 — pending Member 1 deliverables

- [ ] **Pending Phase 3:** Marketplace UI redesign, responsive/accessibility review
  and verified redesigned flows.
- [ ] **Pending Phase 3:** Admin UI redesign with separate audience/MFA boundaries.
- [ ] **Pending Phase 3:** Public `/` landing page; the existing browse/preview
  homepage does not complete the requested landing-page redesign.
- [ ] **Pending Phase 3:** Production SEO metadata, sitemap and robots coverage.
  Existing baseline metadata does not establish completion of this deliverable.
- [ ] **Pending Phase 3:** Production frontend deployment, environment configuration
  and post-deployment verification after the required authority/activation review.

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
