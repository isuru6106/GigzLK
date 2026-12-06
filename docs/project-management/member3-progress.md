# Member 3 delivery checklist — baseline v2

Owner: Member 3. Updated: 2 December 2026 (Asia/Colombo).
Repository target: `docs/project-management/member3-progress.md`.

## Current position

**Implementation milestones: 31/95 points = 32.6%.**
**User-confirmed merged milestones: 31/95 points = 32.6%.**
This is a weighted planning estimate, not an official grade, effort measurement or production-readiness percentage. No complete live scheduling flow is claimed.

Dispute implementation is owned by Member 4 and excluded from the denominator. Member 3 retains relevant Payment/Operations integration responsibilities.

Evidence is the code, test output and merge confirmations supplied in this conversation. This is not an independent repository audit. Historical evidence must be supplemented with exact PR/commit links; no links or identifiers have been invented.

## Baseline change — transparent partial credit

| Baseline | Completed | Scope | Score |
|---|---:|---:|---:|
| Original full-team rubric | 29 | 100 | 29.0% |
| Dispute removed, same coarse milestones | 29 | 95 | 30.5% |
| v2: scheduling foundations split into explicit deliverables | 31 | 95 | 32.6% |

The increase of two points reflects an explicit rubric revision recognizing already completed scheduling foundations, not new implementation since the last test run. Scheduling retains its eight-point ceiling. Other domain totals and existing earned credit are preserved. Adopt this baseline in the tracking PR; do not silently compare scores across versions.

## Summary

| Area | Total | Tested implementation | User-confirmed merged |
|---|---:|---:|---:|
| Payment lifecycle | 30 | 12 | 12 |
| Commission | 5 | 5 | 5 |
| Ledger and audit | 10 | 6 | 6 |
| Notifications | 10 | 5 | 5 |
| Scheduling and work completion | 8 | 2 | 2 |
| Attendance | 7 | 0 | 0 |
| Emergency replacement | 5 | 0 | 0 |
| Chat and files | 10 | 0 | 0 |
| Reviews and reputation | 5 | 0 | 0 |
| Shared delivery and integration | 5 | 1 | 1 |
| **Total** | **95** | **31** | **31** |

## Status and scoring rules

- `[x]` means the entire narrowly stated milestone is implemented, relevant tests passed and merge was confirmed by the user. It does not imply hosted CI or independent review was verified here.
- `[ ]` means unfinished or insufficiently evidenced. Unknown work is unverified, not proven absent.
- For tested but unmerged work, keep the checkbox open and record `TESTED — branch/commit` in the evidence ledger. Add its weight only to tested implementation, not merged.
- Award each ID once. Integrations earn their own points only when their separate acceptance conditions are met; do not double-count the underlying foundation.
- A deferral earns no automatic credit. A reviewed scope change must explicitly update the baseline, denominator and history.
- Synthetic tests earn foundation credit only. They do not establish live identity, provider, financial or cross-service integration.

## Milestones

### Payment lifecycle — 12/30

- [x] **PAY-01 (3)** Persist internal funding, approval and hold transitions; verify concurrency.
- [x] **PAY-02 (3)** Atomic release eligibility and caller-scoped release retries with rollback tests.
- [x] **PAY-03 (2)** Approval HTTP/repository foundation with durable retries and default-denial access clients.
- [x] **PAY-04 (2)** Internal payout simulator with terminal retry protection; no real transfer.
- [x] **PAY-05 (2)** Transactional payment outbox, Kafka publisher and local runner.
- [ ] **PAY-06 (4)** Live service/session/assignment/work-completion authority, including reauthorized retries.
- [ ] **PAY-07 (3)** Trusted contract-bound payment creation and verified, deduplicated funding callbacks.
- [ ] **PAY-08 (3)** Provider sandbox funding/payout and uncertain-result reconciliation, or reviewed simulator-only scope.
- [ ] **PAY-09 (3)** Authorized refunds and financial cancellation with accounting consequences.
- [ ] **PAY-10 (2)** Worker withdrawals and authorized payout history.
- [ ] **PAY-11 (1)** Receipts and invoices.
- [ ] **PAY-12 (1)** Milestone payments or reviewed scope change.
- [ ] **PAY-13 (1)** Authorized financial history and reports.

### Commission — 5/5

- [x] **COM-01 (3)** 10% commission in integer minor units with rounding/boundary tests.
- [x] **COM-02 (2)** Persist gross, commission and net in release journals; test zero-rounded commission.

### Ledger and audit — 6/10

- [x] **LED-01 (3)** Balanced release journal stored atomically with release.
- [x] **LED-02 (3)** Database mutation protections and complete-entry validation with integration tests.
- [ ] **LED-03 (2)** Refund, reversal and actual-settlement accounting.
- [ ] **LED-04 (1)** Reviewed end-to-end job/publisher/worker/transaction linkage.
- [ ] **LED-05 (1)** Authorized administrator audit, reconciliation and reporting.

### Notifications — 5/10

- [x] **NOT-01 (2)** Durable acceptance, validation, encrypted payloads, fingerprints and PostgreSQL tests.
- [x] **NOT-02 (2)** Simulated worker, exclusive claims, retries, uncertain delivery, recovery and cancellation.
- [x] **NOT-03 (1)** Retention cleanup, maintenance execution, dispatch checks and local runner.
- [ ] **NOT-04 (1)** Live authenticated internal submission/status/by-request/cancellation routes and operation scopes.
- [ ] **NOT-05 (1)** Complete key-ring configuration, rotation and operational setup documentation.
- [ ] **NOT-06 (1)** Reviewed Auth/verification URL integration and real email or approved simulator scope.
- [ ] **NOT-07 (1)** Deduplicated Kafka consumers for marketplace, Payment and Operations.
- [ ] **NOT-08 (1)** Authorized in-app notifications/read state and agreed push support.

### Scheduling and work completion — 2/8

- [x] **SCH-01 (0.5)** Schedule schema/entity/repository, interval constraints and optimistic-lock tests.
- [x] **SCH-02 (0.5)** Validated creation command, timestamp bounds and deterministic fingerprints.
- [x] **SCH-03 (0.5)** Atomic idempotent creation, key conflict handling, concurrent retries and rollback tests.
- [x] **SCH-04 (0.5)** Isolated default-denial boundary, lock-wait revalidation, creation/replay separation and disclosure recovery.
- [ ] **SCH-05 (1)** Reviewed verified principal encoding/isolation and live service/session/assignment authority.
- [ ] **SCH-06 (1)** Accepted-contract lifecycle/revisions, rescheduling/cancellation and agreed overlap concurrency enforcement.
- [ ] **SCH-07 (1)** Authorized calendar API and location/map contract with Member 1.
- [ ] **SCH-08 (1)** Configurable timezone-correct reminders with duplicate suppression.
- [ ] **SCH-09 (0.5)** Time-to-leave implementation or explicit reviewed scope change.
- [ ] **SCH-10 (0.75)** Authorized work submission/evidence and revisions.
- [ ] **SCH-11 (0.75)** Trusted completion approval/handoff and integration tests with Members 2 and 3 Payment.

### Attendance — 0/7

- [ ] **ATT-01 (2)** Authorized assignment-bound check-in/out and history.
- [ ] **ATT-02 (2)** Reviewed QR/GPS evidence, replay protection, consent and minimization.
- [ ] **ATT-03 (1)** Arrival/late/grace rules and timezone tests.
- [ ] **ATT-04 (1)** Attendance events and scheduling/emergency integration.
- [ ] **ATT-05 (1)** Authorization, duplicate, fraud/edge and end-to-end tests.

### Emergency replacement — 0/5

- [ ] **EMR-01 (1)** Evidence-based late/no-show detection, grace period and response prompt.
- [ ] **EMR-02 (1)** Publisher alert and authorized replacement request.
- [ ] **EMR-03 (1)** Reviewed availability/travel/minimum-payment/incentive contracts.
- [ ] **EMR-04 (1)** Matching/offers, explicit acceptance and race-safe final confirmation.
- [ ] **EMR-05 (1)** Reviewed consequences, genuine-emergency handling, audit and integration tests.

### Chat and files — 0/10

- [ ] **CHT-01 (3)** Assignment/job-scoped persistent text chat, membership authorization and pagination.
- [ ] **CHT-02 (2)** Secure files/images, validation, limits and signed authorized access.
- [ ] **CHT-03 (2)** Authenticated real-time delivery, reconnect, read receipts and typing.
- [ ] **CHT-04 (2)** Contact/payment warnings, reviewed moderation, escalation and audit.
- [ ] **CHT-05 (1)** Notification events and access/failure/integration tests.

### Reviews and reputation — 0/5

- [ ] **REV-01 (2)** Eligible post-work reviews, permission/duplicate rules and moderation.
- [ ] **REV-02 (1)** Transparent completion/reliability metrics and reputation events, separate from matching.
- [ ] **REV-03 (1)** Reviewed badges that treat new workers fairly.
- [ ] **REV-04 (1)** Member 4 sentiment/risk and Member 1 display integration with tests.

### Shared delivery and integration — 1/5

- [x] **DEL-01 (1)** Payment CI, reviewed merges, documentation and local demonstration foundations.
- [ ] **DEL-02 (1)** Notification/domain CI evidence and documented machine-readable API/event contracts.
- [ ] **DEL-03 (1)** Service Dockerfiles, safe examples, Compose runtime/probes with Member 4.
- [ ] **DEL-04 (1)** Observability, deployment/secrets and relevant security/failure/load verification.
- [ ] **DEL-05 (1)** Member 1 frontend and cross-service tests plus documented end-to-end demonstration.

## Evidence ledger

| IDs | Evidence available | Merge state | Follow-up evidence |
|---|---|---|---|
| PAY-01–05, COM-01–02, LED-01–02, DEL-01 | Previously supplied Payment tests and merge confirmations | User-confirmed merged | Add exact historical PR/commit and CI links |
| NOT-01–03 | Acceptance, delivery, worker, cleanup and runner evidence supplied earlier | User-confirmed merged | Add exact historical PR/commit and CI links |
| SCH-01 | PostgreSQL/Flyway, interval rejection and stale-update tests supplied | User-confirmed merged | Add persistence PR link |
| SCH-02 | Commit `aaae357`; 15 selected tests and 25 full-suite tests passed | User-confirmed merged | Add PR link |
| SCH-03 | Main `8b97fc3` included creation service; 30 local tests passed | User-confirmed merged | Add PR link |
| SCH-04 | Authorization foundations followed by creation/replay refinement; latest full local suite: 46 passed, zero failures/errors/skips | Latest refinement user-confirmed merged | Record latest merge SHA, PR and hosted CI URL |
| Documentation | Main `0cff02d` contained prior README/progress update | User-confirmed merged | This v2 tracking PR supersedes coarse current scoring |

## Scheduling behavior now evidenced

- Schedule and request records commit atomically; identical keys/payloads recover the original schedule ID.
- Conflicting key reuse is rejected; request-key advisory locks serialize matching concurrent attempts.
- Attempt authorization occurs before persistence and after the advisory-lock wait.
- New-creation permission runs only after confirming no saved result exists.
- Actual returned schedule ID is passed to disclosure authorization after transaction commit.
- Disclosure denial does not undo a committed schedule. Recovery uses the original caller scope and request ID; a new key needs creation permission.
- Runtime authorization denies access; business HTTP routes remain denied.
- The one-argument creation service is an internal persistence primitive, not an authorized entry point.

## Explicit integration blockers

- Stable verified service/account namespace encoding, isolation and compatibility with stored caller IDs.
- Live service authentication, delegation, current-session validation/revocation and authoritative assignment/contract adapters.
- Detailed creation, replay and actual-resource disclosure policy; eligible lifecycle states and revision/freshness rules.
- Authorization changes after callbacks and later database waits are not atomically prevented by current revalidation.
- Distinct request keys are not deduplicated; overlap protection needs its own reviewed policy and authoritative worker binding.
- Member 2 requirements alignment is not live adapter or implementation acceptance. Hosted CI must be recorded separately from local tests.

## Update after EVERY milestone

1. Select the stable ID before starting; link/create the tracking Issue using real repository identifiers.
2. Work on a feature branch. Agree the row's acceptance criteria before changing its weight.
3. Record implementation commit and relevant test results, including important failure/concurrency cases.
4. Update that row and the evidence ledger in the same feature PR. Label unfinished work `IN PROGRESS`, `BLOCKED` or `TESTED` without checking it prematurely.
5. Recalculate tested and merged column sums independently. Percentage = earned points / 95 × 100, rounded to one decimal.
6. Include docs/contracts, relevant frontend states, operational configuration and CI evidence where the milestone requires them.
7. After merge, record the actual PR/merge revision, check the completed row and move its weight into merged credit. Do not add it twice.
8. Update the date, next actions and change log. If work is reverted, remove its credit and explain why.

Updates occur during active work and PRs. No automatic/background repository synchronization is configured. Use one authoritative tracker at the repository target above; avoid competing copies.

## Definition of integrated delivery

A foundation checkbox is not an integrated-feature Done label. Before declaring a live feature delivered, verify its Issue/branch, reviewed contracts, authorization and validation, important tests, relevant UI states, Docker/configuration, no committed secrets, logs/metrics, CI, review, cross-service demonstration and documentation.

## Next actions

1. Record the latest scheduling refinement merge SHA/PR and hosted CI result in SCH-04.
2. Review and implement stable verified principal encoding/isolation (SCH-05); keep live business routes denied.
3. Obtain reviewed live identity/session and authoritative assignment interfaces, then implement integration against them.
4. Agree lifecycle/revision/overlap and update policy (SCH-06).
5. Deliver a thin authorized contract → schedule → attendance → completion → approval → release flow.
6. Continue remaining financial, Notification, chat/review and operational milestones without claiming unavailable integrations.

## Change log

| Date | Change | Scoring consequence |
|---|---|---|
| 2026-12-02 | Latest supplied Operations suite passed 46 tests; creation/replay refinement confirmed merged | Foundation evidence recorded |
| 2026-12-02 | Baseline v2 excludes Member 4 Dispute scope and subdivides scheduling into independently verifiable milestones | 29/95 coarse baseline becomes 31/95; scheduling 2/8; no other credit increased |


## SCH-05 partial update — 2026-12-02

State: TESTED on feat/member3-scheduling-principal-scope; not yet merged.

Implemented:
- Versioned sc1: principal scope using SHA-256 over length-prefixed UTF-8 fields.
- Separate service/account identity components; no session or assertion IDs.
- Strict encoding validation and bounded inputs.
- PostgreSQL tests for stable retries and isolation across service/account scopes.

Local regression: 59 tests passed, with no failures, errors or skips.

This helper encodes supplied identities; it does not authenticate them.
It is not yet connected to a live verified identity adapter.
Existing caller IDs are unchanged.

Encoding review, trusted identity derivation and live authorization
integration remain pending. SCH-05 stays unchecked.
Score remains 31/95 (32.6%).

## Chat isolated demo evidence — December 5, 2026

CHT-01 remains partially implemented under the existing weighted rubric.
Persistent text messages, synthetic participant authorization, HTTP sends,
cursor history, duplicate protection and the two-participant rehearsal are
implemented. Chat CI in merged PR #216 passed. Non-root Docker packaging,
health and database outage recovery in merged PR #218 passed hosted CI.

The browser-demo milestone adds a separate loopback-only host with worker
and publisher views, polling, plain-text rendering and retained original
send requests after an uncertain response or page reload. Local regression,
demo-host HTTP and real Chrome interaction tests passed. This milestone is
not yet merged at the time of writing; hosted verification remains pending.

Live identity/session checks, reviewed assignment membership, frontend/BFF
integration, attachments and other Chat/files requirements remain open.
This entry does not award the full CHT-01 weight or recalculate the overall
score. The 32.6% figure above is the December 2 baseline, not an updated
estimate of all implemented work.

## Operations outbound authority clients — December 6, 2026

SCH-05 remains partial. Explicit Java clients now consume the Auth session
check and Contract exact-assignment lookup shapes from merged PRs #228
and #229. The clients sign fresh audience-specific RS256 assertions and
validate bounded HTTP responses. They are not wired into Spring or the
business authorization ports; business routes still deny access.

Verification uses local HTTP servers, generated test keys and synthetic
responses. It checks real RSA signatures and client failure behavior,
not real Auth/Contract state or replay persistence. Configuration examples
contain no keys or credentials. Public-key registration, joint persistence
verification, resource scope, action policy and commit-time authorization
coordination remain pending. This milestone does not complete SCH-05 or
recalculate the weighted score.

Local Maven verify passed 243 tests, including 72 new authority-client and
configuration cases, with no failures, errors or skips. Existing HTTP
denial checks passed. Hosted CI and merge verification remain pending.

## Operations cross-service rehearsal — December 6, 2026

PR #240 merged with successful Operations CI. The subsequent opt-in
AuthorityRehearsalIT exercises those Java clients against the real Auth
application and Contract HTTP module using disposable PostgreSQL. It checks
fresh signed calls, persisted assignment/session bindings, concurrent
assertion replay and replay after receiver recreation, audience separation,
denied service/resource grants, authorized missing lookup and revocation.

Temporary test keys and trust configuration are generated only for the
rehearsal. Accepted offers and the Contract resource whitelist are synthetic;
session/replay validation uses the receivers' actual persistence adapters.
The runner and dedicated CI workflow do not change service source, credentials,
production registrations or Operations business-route denial.

This is fixture-bound cross-service verification, not acceptance of live
resource scope, action/lifecycle policy, funding readiness, delegation or
authorization through commit. SCH-05 remains partial and the weighted score
is unchanged. Live registration and joint policy decisions remain pending.

The clean-install local run passed all five check groups in one integration
scenario, with zero failures, errors or skips. Temporary-resource cleanup,
runner syntax checks, workflow YAML parsing and git diff --check passed.
Hosted rehearsal CI and this milestone's merge remain pending.

## Request-bound schedule read authorization — December 6, 2026

PR #242 merged with both Operations and rehearsal CI passing. The next
adapter composes the existing ScheduleReadAuthorization port with explicit
request-local inbound verification, the outbound Auth/Contract clients and
separate query/disclosure policy. Inbound verification and policy deny by
default; no live provider is registered and business routes remain denied.

The adapter rechecks service/account/session and assignment bindings before
disclosure, including both revisions, and rejects cross-assignment results,
outsiders, query/principal substitution and adapter reuse. It retains no
bearer proof between phases and grants no Admin or mutation capability.
Read checks remain point-in-time; live namespaces, resource/action policy,
freshness and disclosure-race behavior still require agreement.

Tests cover accepting and denying fixture policies; the cross-service
rehearsal extends the composition to real Auth/Contract persistence while
keeping the inbound verifier, read policy and schedule repository synthetic.
This does not complete SCH-05/SCH-07 or change the weighted score.

Local Maven verify passed 283 tests with no failures, errors or skips,
including 39 adapter cases and a new runtime default-wiring regression.
The separate opt-in rehearsal passed all six check groups (one integration
scenario) using rebuilt receivers and previously locked-installed dependencies.
Temporary-resource cleanup and git diff --check passed. Hosted CI and merge
verification remain pending for this adapter milestone.
