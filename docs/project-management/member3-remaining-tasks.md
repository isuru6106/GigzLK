# Member 3 milestone checklist

Owner: Member 3. Merged-state sync: December 13, 2026 (Asia/Colombo).
Earlier domain evidence retains its recorded audit scope; the separate full
DEL-06.R1 documentation reconciliation remains in the original worktree.
This existing file is the **primary work queue**. The [progress record](member3-progress.md)
holds supporting evidence, not another checklist. The [delivery plan](member3-december-delivery-plan.md)
provides planning context, not proof of implementation or agreed scope changes.

Scope: Payment, Commission, Ledger, Notification, Chat/files, Scheduling,
Work Completion, Attendance, Emergency Replacement and Reviews/reputation.
Dispute implementation and Member 4's ML/platform implementation are excluded
from Member 3 delivery totals. Member 3 still owns the relevant Payment holds,
Notification consumers and Operations integration dependencies.

## Current milestone - DEL-06.R2: verified Phase 1/2 checkpoint and Phase 3/4 queue

Verified December 13, 2026 against `origin/main`
`eab3452e8012ecad09129cc91974a4db00e61957`. GitHub merge metadata, Git ancestry,
current source/tests and final source-head check runs were inspected; no application
suite was rerun by this documentation-only reconciliation. This checkpoint governs
older dated "pending PR/CI" labels below; those sections retain historical evidence.

| PR | Verified merge | Final source head / observed hosted checks |
| --- | --- | --- |
| [#324](https://github.com/isuru6106/GigzLK/pull/324) | `dfa6e3f84fae88c30294b019bca7726c05c73b79` | `d0139894f364233c83488f05dec6276004cd1e70`; 10 checks successful. |
| [#325](https://github.com/isuru6106/GigzLK/pull/325) | `4235d42a1ce72ef0515be1654b8755c5142d6bce` | `8291bf5ccec37c5f4edffa43746ecd93a3642aa1`; 6 checks successful, including the signing-deadline review fix. |
| [#326](https://github.com/isuru6106/GigzLK/pull/326) | `99a13b8d848becfc422d3dac52dced79b2850131` | `37cbb5c206594ef6435009c350ea1a46a6b61c60`; 5 checks successful. PayHere replaced executable OnePay; historical records remain retained. |
| [#327](https://github.com/isuru6106/GigzLK/pull/327) | `eab3452e8012ecad09129cc91974a4db00e61957` | `15fb9e1bb756ee2c5438ada1719cdcc5cbf6b321`; 18 checks successful. |

Successful jobs are observed verification, not an inferred formal required-review
policy, provider approval or live acceptance. These phases organize the next work;
the existing domain IDs below retain the complete scope and do not receive duplicate
implementation credit. Dispute remains Member 4 implementation, excluded from
Member 3 totals; its checks below record cross-service dependency evidence only.

### Phase 1 - isolated core builds, migrations and transport foundations

- [x] P1-NODE: Payment/Notification Node build, Prisma/PostgreSQL migrations and isolated persistence checks passed. Evidence: [#326 Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266), [#324 Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436502), [Payment migrations](../../services/payment/prisma/migrations), [Notification migrations](../../services/notification/prisma/migrations). Provider delivery/funding and production dispatch remain separate gates.

- [x] P1-CHAT: Node/TypeScript Chat build and PostgreSQL migration/persistence foundation; Socket.IO + Redis composition, guarded room/send and cross-node transport verified. Evidence: [Chat sources/tests](../../services/chat/test/socket.cjs), [migration](../../services/chat/migrations/001_chat.sql), [#324 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436496), [#327 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076075). This is transport verification, not live membership/UI acceptance.
- [x] P1-JAVA: Operations/Reviews Java 21 Spring Boot packaging, Flyway/PostgreSQL foundation and runtime-denial checks verified. Evidence: [Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436587), [Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436416), [container checks](https://github.com/isuru6106/GigzLK/actions/runs/49105436470), [service packaging notes](../deployment/member3-service-containers.md). Existing migration/build success does not establish VPS configuration.
- [x] P1-DISPUTE-DEP (Member 4): Dispute Java packaging and PostgreSQL/security foundation are available as dependency evidence. [#325 service/security CI](https://github.com/isuru6106/GigzLK/actions/runs/49112495401) and [PostgreSQL persistence CI](https://github.com/isuru6106/GigzLK/actions/runs/49112495402) passed. No ownership transfer or Member 3 implementation credit.

### Phase 2 - verified isolation, privacy and denial boundaries

- [x] P2-CHAT: #324 candidate membership rejects foreign/non-party accounts, assignment/revision/participant substitutions and unavailable results; successful lookup returns context only. Evidence: [candidate client](../../services/chat/src/candidate-membership-context.ts), [consumer regressions](../../infrastructure/member3/contract-read-consumers.cjs), [hosted candidate Chat checks](https://github.com/isuru6106/GigzLK/actions/runs/49105436509). Runtime admission/action grants remain independently denied.
- [x] P2-REVIEWS: Private Reviews and PRIVATE_ML_APPROVED boundary remain enforced by denying unapproved policy/disclosure, with strict completion projection rejecting extra private fields. Evidence: [runtime boundary/tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/ReviewsRuntimeBoundaryTests.java), [projection tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java), [ML private-source gate](../../ml-service/app/event_consumers/composition.py), [Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436416), [#325 ML CI](https://github.com/isuru6106/GigzLK/actions/runs/49112495396). This completes the deny/privacy foundation, not accepted Review eligibility, a private-ML grant, public feed or reputation activation.
- [x] P2-OPS: Unratified replacement handoff remains unavailable, separate from READ_ASSIGNMENT/membership context. Evidence: [ReplacementTransport](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementTransport.java), [candidate Contract specification](../contracts/reviewed-non-prod-cross-service-v1.md), [#324 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436587). No assignment creation/financial permission is inferred.
- [x] P2-DISPUTE-DEP (Member 4): #325 Auth/membership clients provide policy inputs only; current service/delegation/assignment, case/Admin/MFA and Payment/Notification permissions remain separate and denied. [Current contract/evidence limits](../api/member4-slice4-consumer-inputs-v1.md), [Dispute authority](../../services/dispute/src/main/java/lk/gigzlk/dispute/DisputeHttpAuthority.java), [security tests](../../services/dispute/src/test/java/lk/gigzlk/dispute/DisputeMembershipInputsTest.java) and the successful service/persistence jobs above support this dependency checkpoint. They do not accept production Dispute policy.
- [x] P2-JOINT-327.CHAT: Packaged startup synchronizes through a test-only CHAT_LISTENING IPC signal after actual listening, then still checks live/ready health, HTTP denial, zero conversation writes and socket rejection. Evidence: [packaged test](../../services/chat/test/runtime-transport.cjs), [runtime](../../services/chat/src/main.ts), [#327 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076075). Runtime profile and denying authority are unchanged.
- [x] P2-JOINT-327.OPS: Deterministic response-body deadline test injects a package-private transport, withholds body completion and verifies timed wait/cancellation. Production still uses the native no-redirect client and bounded body subscriber; no timeout cap was relaxed. Evidence: [AuthorityHttp](../../services/operations/src/main/java/lk/gigzlk/operations/authority/AuthorityHttp.java), [AuthorityClientsTests](../../services/operations/src/test/java/lk/gigzlk/operations/authority/AuthorityClientsTests.java), [#327 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076070).
- [x] P2-JOINT-327.HYGIENE: Auth change is PEM-to-string typing in a test; ML change is import ordering only. [#327 exact diff](https://github.com/isuru6106/GigzLK/pull/327/files) and passing source-head checks show no profile, grant, migration or activation change. CORE_SPINE defaults DISABLED and database/outbox enabled=false boundaries remain unchanged.
- [x] P2-PAYHERE: #326 sandbox-only Checkout/notify replacement, historical reservation protection, balanced sandbox accounting and existing completion/hold/release separation are merged; its full Payment and container checks passed. [PayHere contract and remaining provider gates](../../services/payment/PAYHERE.md), [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266), [container CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835272). No actual provider sandbox transaction, escrow/settlement or payout approval is inferred.

### Phase 3 - deployment and approved runtime policy (next; not delivered)

- [ ] P3-JVM: Members 3/4: set and verify measured VPS/container JVM heap and memory limits for Operations/Reviews; Member 4 owns Dispute limits. Document startup/resource budgets and verify actual runtime limits under the approved workload.
- [ ] P3-ISOLATION: Members 3/4: verify distinct ports, container/network/database ownership, restricted ingress and health checks for Operations/Reviews/Dispute on the target VPS. Local packaging/smoke success is insufficient.
- [ ] P3-CHAT-PROXY: Member 4 with Members 1/3: configure and verify Nginx Socket.IO WebSocket Upgrade/Connection forwarding, proxy timeouts/origin handling and private Redis access across the intended replicas. Do not activate it merely from this checklist.
- [ ] P3-REVIEWS-POLICY: Members 2/3 with Member 1: approve/implement live eligibility, reviewer/reviewee binding, duplicate/moderation/visibility and disclosure policy, registrations and joint tests before any production Reviews or PRIVATE_ML_APPROVED activation.
- [ ] P3-DISPUTE-POLICY (Member 4 owner): Members 2/4 with Member 3 Payment/Notification dependencies: approve live Dispute participant/Admin/MFA/action/resource/freshness and recovery policy; jointly verify financial holds and recipient disclosure before activation. Removing a hold never grants release.
- [ ] P3-LIVE-GATES: retain production/profile, callback/provider, mutation/outbox/consumer/dispatch denial until each separate contract, identity, recovery and operational acceptance gate is met. This phase label does not shorten the complete domain backlog.

### Phase 4 - connected product frontend delivery (next; not delivered)

- [ ] P4-CHAT-UI: Member 1 with Member 3: integrate product real-time Chat UI through reviewed BFF/session/room authority; verify reconnect/history, account isolation and error handling. Existing transport and isolated browser demo are not the product UI acceptance.
- [ ] P4-OPS-UI: Member 1 with Member 3: integrate schedule/calendar, attendance check-in/out and recovery/error states using reviewed lifecycle/evidence permissions; jointly test worker/publisher isolation and uncertain outcomes.
- [ ] P4-REVIEWS-UI: Member 1 with Member 3: deliver eligible review submission/display/moderation UI only after accepted rating/visibility/direction policies and real disclosure tests. No public content or reputation switch is implied.
- [ ] P4-DISPUTE-ADMIN-UI (Members 1/4): deliver authorized Admin dispute-resolution panel with current role/MFA, audit, concealed errors and independent Payment/Notification coordination. Member 3 supplies only its agreed integration dependencies.

Ordered next work: resolve unblocked per-service registration/model/policy gates;
prepare measured P3 deployment configuration with Member 4; then jointly deliver
P4 product flows with Member 1. Preserve all existing financial, recovery and
cross-service tasks below. Update this primary queue with evidence in each PR.

Documentation delivery checks: link/checkbox validation and git diff --check passed;
application tests were not rerun. Independent review, this PR's hosted status and
merge remain separate gates; local root-main fast-forward is explicitly blocked
by preserved pre-existing edits, not marked complete.

Workspace note: requested root `git checkout main` succeeded (already main), but
`git pull --ff-only origin main` safely aborted because the two pre-existing local
tracker edits would be overwritten. They were not stashed/reset/committed here.
This doc branch is cleanly based on the latest origin/main in a new worktree;
root main remains at `4d75d6c` until those local edits are resolved separately.

## Previous milestone - PAY-08.PH1: PayHere Checkout and verified sandbox notifications

Baseline `4235d42a1ce72ef0515be1654b8755c5142d6bce` includes GitHub-confirmed
merged #324 (`dfa6e3f8`) and #325; both merge commits are ancestors. New worktree:
`.worktrees/phase2-slice4-payhere-adapter`, branch `feat/phase2-slice4-payhere-adapter`.
[Exact provider contract, history fence and activation gates](../../services/payment/PAYHERE.md).

- [x] Inspect official Checkout, notify signature/status, sandbox, plan limits and Retrieval documentation; record unspecified order-length/acknowledgement/retry details as provider acceptance gates, not invented guarantees.
- [x] Replace executable historical provider adapters/configuration with strictly configured PayHere hosted form/hash and raw form-urlencoded callback verification; keep simulator payout and all financial authority separation.
- [x] Add provider-separated immutable orders, durable original operations, one-time form exposure, exact integer amounts, strict constant-time callback checks and post-lock authority revalidation. No exposed form is reissued on uncertainty.
- [x] Add atomic sandbox receipt/journal/local-event persistence, distinct pending/cancelled/failed states, no confirmed-state downgrade, balanced chargeback reversal and concurrent retry handling. No live fundedAt, settlement, recognized commission, hold removal or payout change.
- [x] Preserve applied migrations and historical collected/uncertain attempts. Add a read-only historical reservation fence, additive writer retirement and migration coverage; never reinterpret old operations as PayHere.
- [x] Keep CORE/PAYMENT runtime profiles disabled by default; callback admission independently default-denies. Live configuration can be constructed for isolated vectors but no live runtime form/callback processing is accepted.
- [x] Record independent fixed hash vectors and synthetic unit/HTTP tests: 152 unit and 51 HTTP cases passed. New deterministic PostgreSQL concurrency/rollback/migration suites are implemented; actual results recorded below after verification.
- [x] Verify final build, full source/test typecheck/lint, 152 unit / 51 HTTP and 129 real PostgreSQL cases, historical migration smoke, documentation links/CI YAML and preservation of all twelve prior worktree HEADs/indexes/statuses/stash IDs. Correct the test-only waiter-chain barrier and rerun affected 27/27 without relaxing guards/deadlines.
- [x] Inspect intended tracked/new/deleted files and pass staged git diff --check; verify owned native fixture shutdown and preservation of root contents/index, all twelve pre-existing worktrees and stash IDs. No shared container/data/credentials changed.
- [x] Commit/push implementation 458c978e0af4640105378a13a493841530ae54d5 and open [Draft PR #326](https://github.com/isuru6106/GigzLK/pull/326), targeting main. Three candidate-wire hosted checks passed on that implementation head; Payment/container checks were still running when this record was written. Local Kafka was not run after Docker fixture creation failed; hosted results are recorded separately in the PR.
- [ ] Independent review and required CI accepted; PR merged only on separate instruction, root main updated only with explicit authorization.
- [ ] Provider/Member 3: approved sandbox merchant/domain and independent merchant/environment callback registration, actual hosted Checkout/notify acceptance, payment-ID/environment signature limitations, callback acknowledgement/retry guarantee and duplicate-payment recovery.
- [ ] Members 2/3/4: live collection/action/custody grants, native completion fields and separate future funding/refund/chargeback/settlement/worker payout policy. Ordinary Checkout does not establish legal escrow, split payments or worker payout approval.
- [ ] Retrieval OAuth credentials/merchant capability, authoritative multi-payment reconciliation and retention/key-rotation contracts before automated/manual financial recovery can mutate state. Current reconcile is read-only and preserves reservations.

Next: review this provider replacement as a sandbox-only foundation; obtain actual
provider/authority evidence before a separately authorized activation milestone.

## Previous milestone - P2-M3.CW1: Slice 4 candidate Contract-read consumers (partial)

Baseline `f8140afed5074f753b856a4ce0830caf475a3093` is the #323 merge;
its second parent `5c9348f9f2821a11738d6e74325c6b51299fe0cd` is the post-signing
revalidation/stored-party review fix. #317/#318/#320/#321/#322 are ancestors.
The root checkout remains preserved at its original HEAD, not silently updated.
[Exact candidate scope and blocking contracts](../deployment/member3-slice4-consumer-wiring-v1.md).

- [x] Record root branch/HEAD/index/status, stash IDs and existing worktree identities; fetch and create only `feat/phase2-slice4-m3-consumer-wiring` in a new worktree.
- [x] Inspect #323's actual method/path/action/schema/error contracts and corrections. Record that they explicitly remain candidate, not ratified consumer grants or activation.
- [x] Add explicit non-production candidate GET transports for Payment/Chat/Notification, immutable invocation bindings, current checks after signing, total deadlines, redirect denial, strict bounded responses and source-aware internal errors. No accepting runtime provider is installed.
- [x] Validate exact completion references and membership candidate projections. Require independent party binding; preserve separate financial, room/action, producer/recipient and disclosure authority.
- [x] Add strict Java Reviews completion projection tests without fabricating contractId, completionId or participant/direction policy. Keep its eligibility/HTTP adapter denied while that essential model mapping is missing.
- [x] Preserve Operations READ_ASSIGNMENT composition and default-denying replacement handoff; no new Operations source or mutation grant.
- [x] Add deterministic synthetic transport/revocation/deadline tests and scoped CI. Real loopback redirect tests are not a composed Contract/RSA/replay/session acceptance claim.
- [x] Record local evidence: Payment 137 unit / 49 HTTP / 119 PostgreSQL + 1 Kafka and migration smoke; Notification 118 unit / 27 HTTP / 43 PostgreSQL + both process smokes. Builds/typechecks/lint passed for those services and Chat. Focused candidate transport tests 45/45; Reviews new Java tests 4/4.
- [ ] Complete remaining local Chat/Socket.IO, Operations full Maven and Reviews full PostgreSQL/runtime regression verification. Chat's attempted npm test and concurrent extra rebuilds hit local memory-allocation failures; do not count them passing.
- [ ] Confirm owned fixture teardown after Docker cleanup stalls; preserve all shared containers/volumes. Final workspace preservation comparison and publication evidence remain required.
- [ ] Required hosted CI and independent review accepted; Draft PR merged only with separate authorization. Update root main only when explicitly authorized.
- [ ] Members 2/3/4: ratify exact consumer caller/audience/action/delegation/field/disclosure registrations and current lifecycle/restore/freshness boundaries. Native receiver/replay tests and joint real HTTP acceptance remain required.
- [ ] Members 2/3: extend/agree Payment completion actor/time/worker binding and Reviews contract/completion/participant reference mapping before domain attachment. Do not weaken existing evidence models.
- [ ] Members 1/2/3/4: approve Chat room/action and Notification event-recipient policies, Review visibility/direction/moderation, public error mappings and replacement finality. No profile or successful lookup enables dispatch, financial mutation or private disclosure.

Next unblocked milestone: joint review of these exact model/grant gaps with Members 2/4,
then implement only the ratified adapters and real receiver tests. This partial slice
must not be marked as completed live integration or included in invented percentages.

## Previous milestone — P2-M3.RW1: reviewed non-production runtime composition (partial)

Baseline origin/main `c0b8f83cba5eef96865bcc639a8f4306dacb22bb` is the verified
merge of #319; includes merged Member 3 #317/#318. Branch `feat/phase2-m3-runtime-wiring`.
[Exact implemented scope, configuration and missing contracts](../deployment/member3-phase2-runtime-wiring-v1.md).

- [x] Record pre-fetch root/index/status hashes, all stash IDs and all ten existing worktrees; use a new isolated worktree only.
- [x] Review actual #319 receiver contracts and distinguish Operations READ_ASSIGNMENT from action, completion, financial, membership and recipient permissions.
- [x] P2-M3.RW1.O: explicit non-production Java Auth/Contract lookup-only composition with immutable service/account/token/resource invocation context, independent current local policy, separate audiences, fresh assertions and safe dependency error classification.
- [x] Rehearse the actual #319 native Contract composition and real Auth persistence/replay/session receiver, including concurrent invocation isolation, audience/resource denial, grant withdrawal, receiver recreation and session revocation. Inbound admission/local policy remain test fixtures.
- [x] P2-M3.RW1.P: explicitly gated OnePay sandbox-provider selection; conflicting/incomplete/changed controls deny. Collection authority/callback verification, live funding and payouts remain denied.
- [x] Add deterministic PostgreSQL commit-order tests for competing refunds, refund/release, withdrawals, failure restoration and worker-lock revocation; fix the narrowly identified serializable-COMMIT adapter retry gap.
- [x] Add startup/default/production-negative profile checks across Payment, Operations, Chat, Notification and Reviews without installing unsupported accepting authority or starting workers/consumers.
- [x] Local checks: Payment 137 unit / 49 HTTP / 119 PostgreSQL plus migration smoke; Operations 396 plus real receiver rehearsal; Chat 6 foundation/profile plus 13 socket/runtime; Notification 118 unit / 27 HTTP / 43 PostgreSQL plus both process smokes; Reviews 27. Builds/typechecks/lint applicable to each toolchain passed; final diff review pending below.
- [x] Final source/contract review and git diff --check passed; this partial increment is for Draft PR review only.
- [x] Published [Draft PR #320](https://github.com/isuru6106/GigzLK/pull/320); implementation commit `ebccf7278ef5b97d518d7df07fbc255a83f2d137`. Hosted CI is pending; no acceptance/merge is claimed.
- [ ] Required hosted CI and independent review accepted; PR merged; local root main updated only when separately authorized.
- [ ] Members 2/3: Payment receiver registrations and exact approval/completion authority; financial action/disclosure and commit/revocation coordination. #319 supplies none.
- [ ] Members 2/3: Operations accepting inbound/action permissions, Application/Contract linked-replacement submit/lookup receipts and current mutation fencing; preserve lookup-only boundary.
- [ ] Members 2/3/4: Chat authoritative membership, Notification recipient/producer namespace grants, Reviews exact completion/reviewer/reviewee/moderation/private visibility contracts and live registration/custody/retention.
- [ ] OnePay: approved sandbox access and actual v3 callback/lost-create recovery evidence; no actual provider transaction has been executed.

Next: review this partial Draft increment and obtain those exact receiver contracts before attaching an accepting mutation adapter. Runtime selectors and passing tests are not production activation or complete Slice 2 delivery.

## Previous milestone — SCH-06.F2 / EMR-03.F1 / EMR-04.F1: overlap and replacement

Base fetched origin/main `6cddfc9` includes merged Payment PR #317. Isolated branch
`feat/ops-overlap-prevention-and-emergency-replacement` preserves root checkout,
stashes and all existing worktrees. [Implementation and live gates](../../services/operations/OVERLAP-AND-REPLACEMENT.md).

- [x] SCH-06.F2: verified worker binding, immutable coordinated assignment ownership, shared half-open interval claims, database exclusion and locks across create/reschedule/cancel/replacement handoff.
- [x] Revalidate current authorization and worker/source context after waits; allow adjacent ranges and exclude cancelled/released capacity; quarantine unknown-worker legacy active rows without fabricating identity.
- [x] EMR-03.F1: local candidate-conflict enforcement and default-denying eligibility/incident/offer/handoff policy ports. Distance, incentives and live opt-in policy remain open.
- [x] EMR-04.F1: durable urgent offer intents, original-ID Application receipt recovery, first-winner worker acceptance, capacity reservation, Contract-owned linked-assignment confirmation and conservative uncertain-outcome handling.
- [x] Preserve original schedules, attendance, submissions, approvals, Chat membership and Payment history. No automatic transfer or funding action.
- [x] Keep new HTTP paths behind existing denyAll and runtime authority/transport gates closed; document strict candidate schemas and member-owned dependencies.
- [x] Local verification: full Maven verify passed 393 tests with zero failures/errors/skips; Java 21 main/test compilation and packaged build passed; legacy V13-to-V16 migration and git diff checks passed.
- [ ] Required independent review and hosted CI accepted.
- [ ] Implementation PR merged into main.
- [ ] Local root main updated only when separately authorized; preserve its existing changes.
- [ ] Members 2/3: approve incident evidence, lifecycle/eligibility, opt-in, Application offers, Contract receipts/submission/lookup, cancellation effects and mutation fencing.
- [ ] Members 1/3/4: review UI/error/privacy, Crew/ML handoff, Notification recipients, broker contracts and live registrations before activation.

Next: deliver/review this isolated milestone, then resolve the specific authority/transport/legacy-cutover gates before any live acceptance. No percentage is inferred from test counts.

## Previous milestone — PAY-06.F2 / PAY-09.F1 / PAY-10.F1: completion binding and movements

Base origin/main `5094c99`; branch `feat/payment-completion-binding-and-payouts`.
[Implemented accounting and remaining gates](../../services/payment/COMPLETION-AND-MOVEMENTS.md).

- [x] Persist exact accepted-Contract/submission/approval/worker evidence; revalidate authority after Payment locks and approval disclosure. Legacy unbound approvals cannot grant new releases.
- [x] Implement full/partial funded-unreleased refunds, balanced append-only reversals, release/refund serialization and conservative verified-observation recovery.
- [x] Implement exact-worker released balance, atomic withdrawal reservations, bounded history and explicit no-transfer restoration.
- [x] Keep authority/provider ports default-denying and document internal schemas and unresolved live policy.
- [x] Local verification: 109 unit, 47 HTTP, 110 PostgreSQL and one real Kafka case; migration smoke, Prisma validation, typecheck, lint and build. Final affected PostgreSQL rerun: 55/55.
- [ ] Required review and hosted CI accepted.
- [ ] Implementation PR merged into main.
- [ ] Local root main updated only when separately authorized; preserve existing root edits/stashes/worktrees.
- [ ] Members 2/3: approve exact completion transport, Payment grants, cancellation lifecycle and mutation coordination.
- [ ] Members 2/3/4: approve refund/withdrawal authority, provider submission/recovery, retention and restrictions. Member 1: review response mappings before UI integration.

Next: complete this PR's verification and review; then resolve those exact authority/provider gates before live acceptance. Released-fund clawbacks, commission reversal after recognition and partial residual release need separate policy.

## Previous milestone — DEL-05.T2 / PAY-08.S2.F1: gated deferred transports

Verified main `1ccd788` includes [#305](https://github.com/isuru6106/GigzLK/pull/305) (`e274f19`),
[#306](https://github.com/isuru6106/GigzLK/pull/306) (`52c8742`) and
[#310](https://github.com/isuru6106/GigzLK/pull/310) (`9be12fc`). This sync records
merged implementation, not Phase 2 activation or a local root-main update. [Exact route/event/state contract](../api/member3-deferred-transports-v1.md).

- [x] Mount evidence-bound attendance check-in/out using existing PostgreSQL
  transaction/outbox and immutable request admission; raw geo/QR is not proof.
- [x] Implement private emergency self-report persistence, stable retries,
  authorization after locks, immutable local outbox and original-result recovery.
- [x] Implement separate Reviews private submission persistence, policy-supplied
  bounds/eligibility/duplicate scope and transactional local event. No accepted
  rating, visibility, moderation or reputation policy is invented.
- [x] Implement recipient inbox read/mark-read/internal event intake with strict
  schemas, explicit service/account pinning, immutable outcomes and server time.
- [x] Mount OnePay checkout/lookup/reconcile/raw callback ports with default-denying
  admission/proof. Atomically record balanced sandbox journals and 10% half-up
  quotes; preserve live Payment/ledger/holds and fail old unjournaled writers closed.
- [x] Add candidate machine-readable request shapes, docs and affected CI coverage.
- [x] Final local verification: Ops 353; Reviews 25 plus packaged outage/recovery;
  Payment 98 unit, 37 HTTP, 80 PostgreSQL and 1 real Kafka case; Notification
  112 unit, 25 HTTP, 43 PostgreSQL plus both process-smoke checks; unchanged Chat
  persistence/browser checks and 13 socket/runtime cases. Types/lint/builds passed.
- [x] Implementation PR #310 is merged into origin/main (`9be12fc`).
- [x] OnePay foundation #305 and Chat/Socket.IO #306 are merged into origin/main.
- [ ] Needs verification: required-review/hosted-check policy acceptance; merge history alone is not that evidence.
- [ ] Update the preserved root checkout only when authorized; this docs worktree does not update it.
- [ ] Members 2/3/4: live admission, service grants, lifecycle/evidence/recipient
  resolution, resource policy, registration and joint tests.
- [ ] Members 1/2/3: accept Review scale/eligibility/visibility and transport/error
  mappings before enabling submissions or changing public/reputation state.
- [ ] PAY-08.S2: obtain OnePay v3 callback authentication and lost-create recovery
  evidence, approved sandbox access/wire verification and live accounting authority.
- [ ] Members 2/3/4: approve business event topics/profiles/ACLs/replay/ordering;
  local private facts and smoke-test broker success do not approve dispatch.

**Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off:**
OnePay v3 callback/live-credential paths and Review rating/eligibility/visibility
paths have installed denying boundaries. This labels the implemented gate and
transport/persistence, not completed provider cryptography, available credentials
or accepted business policy. The unresolved evidence/decisions above remain open.

Next priorities: review merged candidate shapes with Member 1;
resolve authority/policy/provider gates with the named owners; then run joint live
acceptance. No automatic replacement, public review, event dispatch or live funding
is enabled. Update this primary checklist with evidence in every relevant PR and
select only the next unblocked milestone after delivery.

## Previous checkpoint — DEL-05.T1: gated Ops/Socket.IO transports

December 11, 2026. Branch `feat/member3-live-ops-and-socketio-wiring` from
`e274f19`, including merged #305. Partial transport implementation, not full
Phase 1 live delivery. [Exact route/event schemas and gates](../api/member3-ops-socket-transports-v1.md).

- [x] Mount the schedule-list HTTP controller using existing request-bound
  authorization/error mapping and PostgreSQL repository; default inbound denial.
- [x] Mount Chat's HTTP adapter with request-local admission before validation.
- [x] Implement real Socket.IO and Redis adapter, strict Zod wire schemas,
  guarded join/send, cross-node reference fanout and recipient revalidation.
- [x] Implement server-only authorized notification invalidation transport;
  it neither exposes a user inbox nor proves recipient delivery.
- [x] Verify 346 Operations tests/build and real PostgreSQL migrations; verify
  cross-node sockets/runtime denial, Chat persistence, lint/typecheck/build.
- [x] Update documentation and CI with isolated Redis/PostgreSQL socket tests.
- [x] Address Member 4's PR #306 P2 finding: pin every service verification and
  execution to immutable admitted account/service identity. Four deterministic
  substitution regressions fail on `bf6e4c3` and pass with zero SQL/write attempts
  on the fix; the Socket.IO/runtime suite now has 13 cases.
- [x] Local verification: 9 socket/runtime cases, 1 Chat PostgreSQL case and
  1 browser-host case passed; unchanged Notification passed 112 unit, 23 HTTP
  and 38 PostgreSQL tests. Typecheck/lint/build and migration checks passed.
- [ ] Members 2/3/4: implement/register live inbound/session/participant/recipient
  authority and run joint tests before enabling successful production traffic.
- [ ] Members 2/3: agree mutation/lifecycle/race policies before mounting writes
  or provisioning schedules from activation. No geo/QR trust is inferred.
- [ ] Members 1/2/3: agree Review eligibility/rating/duplicate/visibility rules;
  keep authored Reviews in its separate service, not an Ops duplicate table.
- [ ] Members 2/3/4: review activation/emergency/review event contracts, durable
  delivery/replay and topic ACLs before installing Kafka subscriptions/producers.
- [x] PR #306 merged at `52c8742`, including the immutable-principal fix.
- [ ] Verify formal review/required-check acceptance separately; preserved root-main update is not part of this sync.

Next unblocked work: joint review of the published route/event schemas with
Member 1 and implementation of a reviewed live admission/permission source.
Notification recipient inbox and private emergency persistence were subsequently merged in #310; their live authority/integration remains gated.
Payment funding/routes remain default-denying. Maintain evidence in every
relevant feature PR; select the next unblocked milestone after delivery.

## Previous checkpoint — PAY-08.S1: gated OnePay sandbox collection

December 11, 2026. Isolated branch `feat/member3-onepay-sandbox-collection`
from `88401eb`. OnePay provisionally confirmed; actual provider sandbox/live
acceptance remains pending. Root checkout and its separate documentation audit
are preserved. Earlier AUTH-UI.2 evidence remains below as historical context.

- [x] Implement hosted-checkout/status adapter with exact integer money, bounded
  transport and private configuration; no card data or invented callback proof.
- [x] Persist immutable caller-scoped attempts before dispatch; suppress duplicate
  charges and preserve original identity after uncertain outcomes.
- [x] Implement atomic sandbox receipts/local events and default-denying authority.
  Preserve legacy/owned holds, commission, ledger and live funding separation.
- [x] Add unit, PostgreSQL concurrency/recovery and runtime-denial coverage.
- [x] Local verification: 98 unit, 34 HTTP and 78 PostgreSQL integration tests;
  migration smoke, ESLint, Prisma and build passed. Full test typecheck needs
  verification/fix of the then-existing approval mock's Promise return type; #310 subsequently corrected it and passed full typecheck.
- [x] Document provider evidence, unresolved recovery/authentication and safe config
  in [PAY-08.S1 notes](../api/onepay-sandbox-collection-v1.md).
- [ ] Verify actual OnePay sandbox app and full v3 request/response envelopes.
- [ ] Obtain approved v3 callback-token verification and unknown-ID recovery.
- [ ] Review live terms/authority/accounting and integration with Members 1/2/4.
- [x] PR #305 merged at `e274f19`; later checkout/sandbox-journal transport merged in #310.
- [ ] Verify formal required-check/review acceptance separately and update root main only when authorized.

Next priorities after the verified merges: (1) review activation contracts; (2) obtain approved OnePay sandbox
access privately and resolve provider gaps; (3) run real sandbox acceptance before
any funding activation. Worker payouts, refunds and settlement remain separate.
Update this checklist with evidence in every relevant feature PR, then select
only the next unblocked milestone after delivery.

## Previous milestone evidence
## Previous checkpoint — AUTH-UI.2: isolated #300 admission schema wiring

Branch `feat/member3-jnp-auth-ui-wiring`, based on Draft #300 source
`f4f4079f65ecda31590a5256ac3f3f8c052bb6f9` after #299 (`c50721d`), now rebased
onto #300's main merge `a24c531`, then main `3683fc2` after #302. Root main,
its separate pending documentation audit and both earlier worktrees are untouched.

- [x] Review the exact Member 1 browser contract and schemas against #298:
  PASS for all five proposal questions; not live/joint acceptance.
- [x] Use exact GET bootstrap and separate POST cancel/reconcile/replacement
  schemas, strict bounded decoding, opaque scope and memory-only CSRF.
- [x] Require combined `ADMISSION_RECOVERY_COMPLETE`; reject Auth-only,
  bare 200 and `JOB_CLOSED`. Reconcile is read-only, never a retry mutation.
- [x] Retain readiness selector/expiry only in memory; expire the view and
  recheck at handoff. Reserve next quarantine before notifying its parent.
- [x] Recover lost handoff acknowledgement through original GET association;
  deny duplicate POST/login, wrong scopes, missing evidence and 401/403/503 reset.
- [x] Keep all admission routes unmounted, readiness false and normal runtime
  default-denying. No Marketplace listing or other member's service changes.
- [x] Update [exact props/client contract and review](../api/member3-auth-admission-lockout-ui-v1.md).
- [x] Local verification: 29 admission UI/client/controller cases, 127 BFF
  cases and 16 desktop/mobile Playwright checks passed. Typecheck, lint and
  production build passed; no admission endpoint or live custody enabled.
- [x] Verify final documentation targets, `git diff --check` and isolated eight-file
  diff; shared schemas, server/routes and Marketplace job files remain unchanged.
- [x] Publish isolated Draft PR #301, originally stacked on #300. After parent
  merge, the user authorized rebase, lease-protected push, retarget to main,
  ready-for-review and merge only after local verification and hosted CI pass.
- [ ] Joint sign-off: Members 1/2 replacement authority/numeric freshness;
  Members 1/2/4 custody/rotation, terminal retention and durable settlement.
- [ ] Independent review, required CI, parent/feature merge and local-main update.

Next: verify the rebased head, await hosted CI, then ready/merge under the user's
authorization. Numeric policy/custody and live integration remain open. Root's
separate DEL-06.R1 audit is not included here; root checkout must remain untouched.

### Previous milestone — AUTH-UI.1: admission cancellation and quarantine controls

December 10 baseline: `origin/main` at `133b73c`, including #293/#294/#295,
in isolated branch `feat/member3-auth-admission-lockout-ui`. The original main
and earlier worktree are preserved. This Member 3 frontend contribution depends
on Member 1's BFF and Member 2's Auth authority; Marketplace job cancellation is
excluded from this milestone.

- [x] Inspect current Auth preview, browser routes, BFF coordinator, cancellation
  adapter and merged admission-fence/lifecycle contracts.
- [x] Implement reusable confirmation UI, client/controller and quarantine
  handling for 200, 401/403, 503 and network/body deadlines.
- [x] Persist pending tracking before dispatch; deny duplicate cancellation and
  replacement-login triggers; use read-only original-operation recovery.
- [x] Keep cancellation confirmation separate from replacement readiness; fence
  stale callbacks and persist a one-shot login handoff before invoking its owner.
- [x] Add synthetic client/controller/component tests and desktop/mobile checks
  of the disabled Auth preview. No credentials or accepting adapter introduced.
- [x] Document exact props/client contracts and ownership gates in the
  [Auth UI boundary notes](../api/member3-auth-admission-lockout-ui-v1.md).
- [x] Local verification: 22 admission UI/client/controller tests, 85 existing
  BFF tests and 14 desktop/mobile Playwright checks passed. Typecheck, lint,
  production build and final diff whitespace checks passed. The temporary Windows
  test server required explicit scoped shutdown after all browser assertions.
- [ ] Complete review and required hosted CI; local evidence is not live acceptance.
- [ ] Member 1: reviewed browser cancel/reconciliation wire mapping, original
  operation/bootstrap scope, completed BFF recovery and next-login handoff.
- [ ] Member 2 + Member 1: current replacement-login authority and disclosure
  semantics; Member 4: registration/provisioning and shared lifecycle acceptance.
- [ ] Attach live adapters only after joint acceptance; `domainAttachmentReady`
  remains false. No live registration or business-route activation here.
- [ ] PR merged and local main updated after explicit user authorization.

Next priorities: review the isolated UI/port with Member 1; agree the browser
recovery contract and readiness evidence; jointly test before enabling it.
This foundation does not count as live Auth integration or a delivered job
cancellation feature. No completion percentage is inferred.

### Previous milestone — PAY-14.F1: existing hold foundation verification follow-up

Baseline/local main `8ca06da` (#261 merge) already includes PAY-14.F1 from #249
(implementation `e6cbb90`, merge `e56a8da`). Continue existing implementation;
do not scaffold or migrate a second hold model. Requested branch:
`feat/member3-payment-holds`. Reviews F1 is merged separately in #261; its source
CI passed and local main includes it. Unrelated local files remain preserved.

- [x] Inspect current Payment schema/transactions, merged design and Member 4
  proposals. Newer fetched main does not change the inspected Payment/Dispute paths.
- [x] Reuse existing verified-owner/reference binding, caller-scoped operation
  records, exact removal, payment-row serialization and default-denying authority.
- [x] Add missing tests for identical concurrent removals, action/key separation,
  removal rollback and disclosure recovery, caller-isolated same-ID resources,
  untrusted owner/token fields and final removal without release/approval effects.
- [x] Inspect refund/payout/release interactions; no refund execution exists.
  Keep hold/release/refund transports absent and existing financial guards intact.
- [x] Current local verification on December 6: Prisma validate/generate/deploy,
  build, full source/test lint, 88 unit, 33 HTTP, 25 Payment repository, 8 outbox
  repository and 30 hold integration tests passed against disposable PostgreSQL.
  Legacy-migration smoke preserved all true/false fixture fields without owners.
- [x] Validate local documentation links and final tracked/new-file whitespace/
  diff; only test-owned containers/volumes removed. No runtime or SQL migration edit.
- [ ] Follow-up review, hosted CI, commit/merge and local-main delivery gates.
- [ ] Live identity/authority/disclosure, reference issuance/wire mapping, retention,
  coordinated writer cutover and joint cross-service tests remain pending.

No application code or schema change was needed by the inspected coverage gaps.
See the [implementation follow-up](../architecture/payment-hold-recovery-design-v1.md).

### Previous milestone — REV-01.F1: Reviews independent service foundation

Baseline/local main: `f5b498c` (#259 merge). #259's three source-head checks passed
and its merge/local-main update are verified. No existing Reviews service or
confirmed eligibility/rating/binding/duplicate/moderation policy was found in
the inspected tracked repository. The earlier suggested defaults remain proposals.

- [x] Create separate `services/reviews` using Operations-compatible Spring Boot
  4.1.3, Java 21, PostgreSQL/Flyway/JPA and the same Maven Wrapper/Maven versions.
- [x] Add minimal public liveness/readiness only; deny every business HTTP verb,
  untrusted bearer access, aggregate actuator access, login/session behavior.
- [x] Add V1 technical metadata persistence and structural identity/time/version
  validation. These records are not authored, eligible or public reviews.
- [x] Add default-denying authorization/eligibility ports and internal metadata
  lookup/disclosure checks. No accepting runtime adapters or submission API.
- [x] Add domain/persistence/runtime tests and a disposable PostgreSQL/JAR harness
  checking database-down readiness, live-process liveness and recovery.
- [x] Add README, safe environment example and read-only isolated CI workflow.
- [x] Final local verification: 17 tests (9 domain/denial, 4 PostgreSQL persistence,
  4 runtime/security) passed with zero failures/errors/skips; Maven verify packaged
  the JAR. Packaged smoke verified database-down readiness 503, liveness 200 and
  readiness recovery, including isolation from an inherited datasource setting.
- [x] Validate runner syntax/CI YAML/local documentation targets and inspect
  tracked/new-file whitespace/diff. Temporary resources cleaned up; no shared data touched.
- [x] REV-01.F1 merged as #261 (`8ca06da`); its Reviews CI passed and local main
  includes it. Required independent review/policy acceptance Needs verification.
- [ ] Confirm real review eligibility/directions/rating/text/duplicate/edit/
  moderation/visibility rules before business fields, payloads or constraints.
- [ ] Live Auth/Contract/eligibility/permission contracts and registration, actual
  submission/disclosure, Member 1 UI and reviewed reputation delivery remain pending.

See [Reviews README and exact owner-specific decisions](../../services/reviews/README.md).
No other member's service, shared database, credentials or reputation state changes.

### Previous milestone — SCH-07.P2: source-aware schedule-read errors

Baseline/local main: `c765eab` (#257 merge). All three #257 source-head checks
passed (Operations, real-authority rehearsal and containers); merge/local-main
are verified. The user's forwarded Member 2 reply and authorization establish
the focused error distinctions, not live verification or registration acceptance.

- [x] Add typed inbound proof/grant errors and source-attributed outbound proof
  failures; retain upstream enum codes internally without credentials or bodies.
- [x] Implement explicit 401/403/503 mappings and no-store error responses;
  permit concealed 404 only after valid inbound admission and user-session validation.
- [x] Reset request-local stage before disclosure revalidation; resolve current
  authority before concealed mixed-row checks. Keep authorized empty success.
- [x] Add test-only HTTP mapping tests and update policy/adapter regression tests;
  leave runtime default-denying and add no controller, advice or business route.
- [x] Final local Maven verify/packaging: 338 tests, zero failures/errors/skips,
  including 20 mapping cases with a test-only HTTP host, safe diagnostics and
  disclosure error precedence; PostgreSQL resources were newly created/disposable.
- [x] Update policy/progress, validate local documentation links and inspect
  tracked/new-file diff/whitespace. Unrelated files and shared services are preserved.
- [x] SCH-07.P2 merged in #259 (`f5b498c`), all three hosted checks passed and
  local main includes it. Required independent review/policy acceptance Needs verification.
- [ ] Live inbound admission/permission adapters, registration and joint tests;
  unresolved generic/local-context/storage mappings and alert/retry runbooks.

Current response boundary: [policy/error mapping](../api/schedule-read-policy-v1.md).

### Previous milestone — SCH-07.P1: isolated schedule-read policy

Baseline/local main: `f9f9ec3` (#252 merge). #252's Notification and container
checks passed and its merge/local-main update are verified. Newer fetched main
#251 changes Auth review documentation, not the schedule-read contracts; this
focused branch remains on #252. No application grants/registration are inferred.

- [x] Compare Member 2's forwarded reply with current Auth/Contract clients,
  request-bound listing, default authorization wiring and HTTP denial conventions.
- [x] Implement participant-only, assignment-scoped `READ_SCHEDULES` for
  `CONTRACT_ACCEPTED`, with no historical/Admin exception or membership-only grant.
- [x] Unify missing/unauthorized resource outcomes as `SCHEDULES_NOT_FOUND` /
  `Schedules are unavailable.`; keep authorized empty results successful.
- [x] Recheck identity/session/binding/permission/eligibility before disclosure;
  preserve dependency/service-proof error kinds independently of user-session errors.
- [x] Add synthetic-policy tests and runtime non-registration assertions; retain
  the unavailable runtime authorization bean and disabled business routes.
- [x] Final local Maven verify: 318 tests passed with zero failures/errors/skips,
  including 36 new policy cases, 38 request-bound cases and default-denial wiring/
  business HTTP tests. Packaging succeeded against disposable PostgreSQL on December 6.
- [x] Validate local documentation links and inspect final tracked/new-file
  whitespace/diff; preserve unrelated files and shared services/volumes.
- [x] SCH-07.P1 merged as #257 (`c765eab`), all three hosted checks passed and
  local main includes it; formal required review/policy acceptance Needs verification.
- [ ] Live inbound admission/revalidation, permission source, registration and
  remaining HTTP error-source mappings; joint Auth/Contract/Gateway/BFF tests.

Policy and response gates: [schedule-read policy](../api/schedule-read-policy-v1.md).
Point-in-time disclosure applies only to listing, never to mutation authorization.

### Previous foundation — NOT-07.F1: isolated durable inbox and held work

Baseline/local main: `e56a8da` (#249 merge). PAY-14.F1's Payment and container
source-head checks passed; its merge and local-main update are verified. No live
Payment or Notification integration acceptance is inferred from those results.

- [x] Inspect producer proposals and current verification-only Notification
  persistence; keep unresolved Dispute wire vocabulary and sequential policy open.
- [x] Add `(verified producer, eventId)` inbox identity, versioned canonical
  fingerprints, atomic single held-work creation and durable conflict quarantine.
- [x] Add an acknowledgement-after-commit transport port; default-denying profile,
  no runtime subscription, no business mapping and no recipient dispatch.
- [x] Verify concurrent duplicates/conflicts, producer isolation, work/acceptance
  rollback, failed quarantine, lost acknowledgement/client recreation and immutable
  history against disposable PostgreSQL (12 integration tests).
- [x] Final local verification: schema/client/migrations/build, 112 unit, 23 HTTP,
  26 existing repository and 12 inbox integration tests passed on disposable
  PostgreSQL. Verification-worker smoke and abrupt post-commit process exit/
  restart inbox recovery both passed. Full source/test lint passed.
- [x] Update foundation/README/progress, validate workflow YAML/local links and
  inspect final diff/whitespace, including newly created files.
- [x] NOT-07.F1 merged as #252 (`f9f9ec3`); both hosted checks and local-main
  update verified. Required independent review/policy acceptance Needs verification.
- [ ] Live Kafka offset/rebalance integration, reviewed schemas/ACLs/retention,
  bootstrap/gap/suppression rules, recipient authority and operational alerts.

See the [foundation boundary](../architecture/notification-inbox-foundation-v1.md).
Every accepted work item remains held. This does not complete all of NOT-07.

### Previous foundation — PAY-14.F1: isolated owned holds and recovery

Implementation baseline: `aa76ee0` (PR #248 design merge). #248 had no reported
hosted checks. PR #247's three source-head checks passed; its merge and
local-main update are verified. Required review/branch-policy acceptance is
Needs verification. F1 is isolated implementation, not live contract acceptance.

- [x] Inspect Payment boolean holds, release/approval/payout transaction paths,
  Member 4 Dispute persistence and the coordination/authority proposals.
- [x] Write the [isolated hold/recovery design](../architecture/payment-hold-recovery-design-v1.md):
  exact owner/reference removal, atomic operation recovery, lock ordering,
  legacy preservation, coordinated writer cutover and rollback constraints.
- [x] Separate proposed isolated persistence from live authority and define the
  concurrency/failure acceptance matrix and owner-specific open decisions.
- [x] PAY-14.D1 documentation verification: check local links, inspect final diff
  and run git diff --check. No application tests apply to this design-only change.
- [x] PAY-14.D1 merged as #248; local main includes it. Independent review and
  required policy acceptance remain Needs verification, not implied by merge.
- [x] PAY-14.F1: implement additive owned-hold and caller-scoped operation tables,
  immutable bindings/history, exact removal and durable terminal retry results.
- [x] Implement the user's isolated duplicate/removal semantics; preserve the
  original operation identity and retain legacy restrictions without attribution.
- [x] Serialize owned changes against release and update approval/payout/read
  restriction checks. Register default-denying authority; add no hold routes.
- [x] Meaningful local verification: schema validation/client generation/build,
  88 unit, 32 HTTP, 25 existing Payment repository, 8 outbox repository and 24
  hold integration tests passed against disposable PostgreSQL on December 6.
  Legacy migration smoke preserved all pre-existing true/false fixture fields.
- [x] Update design supplement/README/checklist/progress; full source/test lint,
  workflow YAML, migration-smoke syntax, local links and final whitespace checks.
- [ ] Independent review and live policy acceptance remain pending.
- [x] PAY-14.F1 merged in #249 (`e56a8da`); both hosted checks passed and local
  main includes it. Required independent policy/review acceptance Needs verification.
  Do not enable live authority, routes, dispatch or shared migration/cutover.

### Previous milestone — PAY-05.CI / NOT-03.CI

Local migrated repository/broker and rebuilt standalone worker checks passed.
PR #247 merged as `6e90950`; all three hosted checks passed. Local main now
includes #246 and #247. Historical verification and remaining live dependencies
are retained in their domain sections. No new implementation milestone is
authorized for commit/push by the current request.

### DEL-03 packaging foundation evidence

- [x] Add three non-root multi-stage Dockerfiles, build-context exclusions,
  explicit Prisma migration targets and health probes.
- [x] Preserve standalone loopback defaults while making container binding
  explicit; keep Notification's API/worker disabled and Operations routes denied.
- [x] Verify all three images, migrations, non-root execution, access boundaries,
  restart and Docker health together in a disposable PostgreSQL/network smoke.
- [x] Finish container usage/configuration documentation and validation evidence.
- [x] Verify PR #246 merged and all five source-head CI checks succeeded.
- [ ] Complete required-review-policy verification; local main includes #246 and #247.
  Shared Compose deployment and live business integration remain separate work.

DEL-06 checklist reconciliation merged in [PR #245](https://github.com/isuru6106/GigzLK/pull/245).
The delivered packaging branch started from main `0ae33de`, including #243
and #245. The earlier checklist audit inspected `fa6a38b` and its merge
`30fdc90`; its source-head CI evidence is retained below with that boundary.
Packaging source `bf476e9` passed all five hosted checks before #246 merged. No existing
credentials or shared database configuration are changed; unrelated files stay excluded.

## Status, evidence and delivery rules

- `[x]` means the **narrowly stated subtask** is backed by inspected implementation,
  documentation or observed verification. It does not close its containing feature.
- `[ ]` means pending. **Needs verification** means evidence is insufficient:
  do not treat unknown work as either delivered or conclusively absent.
- A proposal, merged proposal or supported direction is not an accepted policy,
  live adapter, successful delivery or permission to expose a route.
- Synthetic authority and repository fixtures demonstrate their stated boundary
  only. An immutable accepted Contract is not funding/readiness. Provider/broker
  acceptance is not recipient delivery or external settlement.
- Each milestone must satisfy **all applicable tasks and its delivery-gate row**
  before being called delivered. Partial foundations retain their own checked items.
- Preserve stable IDs. New work receives a new ID or a named child task such as
  SCH-07.P1; do not renumber older milestones or count the same foundation twice.
- No current percentage is asserted. Milestones/checkboxes are unequal work units;
  source lines, test counts and proposal counts are not progress denominators.
  Implementation evidence and end-to-end acceptance are recorded separately.

## Ordered next priorities

### Post-DEL-03 dependency assessment (December 6)

| Item | Readiness and repository evidence | Safe scope, dependency owner and rework risk |
| --- | --- | --- |
| PAY-05.CI / NOT-03.CI | Ready now: `services/payment/test/outbox.kafka.integration-spec.ts` and `services/notification/test/worker-process-smoke.cjs` already exercise real broker publication and a standalone simulated worker. | Member 3 owns workflow integration. No new Member 2 permission is needed for these synthetic fixtures. Keep resources job-local, migrate before execution, propagate failures and bound execution. This does not establish external delivery. |
| PAY-14 | Partial foundation: F1 now adds owned holds/operation recovery alongside untouched legacy `holdActive`. The coordination/authority documents remain PROPOSED; Member 4's case persistence is not a Payment receiver. | The user supplied isolated owner/reference and retry/removal semantics. PostgreSQL fixtures verify atomicity/concurrency and legacy preservation; no live Auth permission is needed for them. Members 2/4 still own the joint action/binding/freshness contract and Dispute handoff. Runtime authority denies, and reference issuance, retention and coordinated writer cutover are not accepted live policy. |
| NOT-07 | Partial isolated foundation: F1 now implements the generic durable inbox/held-work boundary and internal fingerprint v1, separate from verification persistence. Dispute vocabulary still differs from the PROPOSED wire contract. | No new Member 2 grant is needed for synthetic inbox tests. Members 2/3/4 still own reviewed producer mappings, exact bounds, sequential/bootstrap/suppression policy and recipient authority; Member 4 owns broker ACL/retention. Kafka offset/rebalance integration, operational alerts and dispatch stay pending. No unreviewed mapping is enabled. |
| REV-01 | REV-01.F1 adds metadata/denial; T2 adds gated private submission persistence. Accepted business policy and live integration remain pending. | Member 2 owns authoritative eligibility/binding; Members 1/3 decide rating/text, duplicate/edit and visibility/moderation rules; Member 4's offline heuristics are not policy. Current technical UUID uniqueness is not a business duplicate limit. No real review payload/publication or reputation rule is invented. |
| EMR-01 | Blocked for detection/escalation implementation: `AttendanceTiming.java` is an isolated evaluator, not authoritative no-show evidence or a durable prompt workflow. | Members 2/3 must agree timing evidence, grace, correction and escalation; Member 1 owns prompts and Member 4 matching. A Member 2 adapter does not block a policy draft, but unsupported no-show semantics would encode consequential decisions prematurely. Keep replacement acceptance and assignment confirmation separate. |

PAY-05.CI / NOT-03.CI merged in #247; PAY-14.D1 merged in #248. Current
checkpoint: PAY-14.F1 existing-foundation verification; do not automatically enable
the pending event, Reviews or Emergency Replacement policies. SCH-07.P1's team
conversation supports participant-only accepted-assignment reads, concealed
missing/unauthorized responses and final point-in-time disclosure. P1/P2 now record
the exact permission and source-aware response identifiers. Live registration and
joint acceptance remain pending; mutation races and business routes are not authorized.

1. **PAY-14.F1 follow-up (current):** verify the existing implementation and new
   concurrency/recovery coverage; pause before commit. Live authority stays gated.
2. **NOT-07 live gates:** resolve wire/authority/version policy before subscription
   or dispatch; its isolated inbox foundation is merged in #252.
3. **SCH-05 + SCH-07:** agree inbound admission/delegation and service namespaces
   with Members 2/4, register approved public keys and implement live read policy.
   Verify joint access/revocation before Member 1 BFF/calendar exposure.
4. **SCH-06 + ATT-01–03:** agree action/lifecycle/timing/evidence rules and
   authorization races; implement authoritative schedule creation/conflicts and
   authorized attendance without transferring old records to replacement assignments.
5. **SCH-10/11 + PAY-06/07:** deliver exact revisioned submission/approval evidence
   and independently verified Payment eligibility with Member 2.
6. **PAY-14, PAY-08–13, LED-03–05, NOT-04–08, SCH-12:** complete financial/provider,
   independently owned hold, notification/event and recipient integration contracts
   and implementations. Member 4 owns Dispute, not our Payment/Notification side.
7. **EMR-01–05, CHT-01–05, REV-01–04:** progress remaining replacement, Chat/files
   and Reviews scope using the approved authority boundaries; keep all open scope visible.
8. **DEL-02–05:** continuously integrate Member 1 screens, service packaging and
   operational checks, then run the complete authorized user journey. Do not wait
   until every isolated feature exists before testing integration.

## 1. Payment

Dependencies/ownership: Member 2: current sessions, authoritative assignment/Contract and action permissions. Member 4: service trust, broker/Gateway and Dispute authority. Member 1: financial screens/BFF. Member 3: financial execution and provider integration.

### PAY-01 — Internal funding, approval and hold transitions

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [repository][pay-repo], [repository tests][pay-tests]; E-PAY.

- [x] Isolated: persist one payment per assignment, validate amounts/IDs and use conditional versioned funding/approval/boolean-hold transitions.
- [x] Verify duplicate funding, held/unfunded approval and released-state rejection through the repository suite covered by E-PAY.

### PAY-02 — Atomic release and durable retry foundation

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [release service][pay-release], [repository tests][pay-tests]; E-PAY.

- [x] Isolated: commit release, journal, entries and release outbox event atomically; recover caller/key-scoped saved outcomes.
- [x] Verify concurrent retries, cross-payment key conflicts and rollback on journal/outbox failure in E-PAY.

### PAY-03 — Approval and payment-read HTTP foundations

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [approval service][pay-approval], [controller][pay-controller], [read service][pay-read], [HTTP tests][pay-http]; E-PAY; [PR #78](https://github.com/isuru6106/GigzLK/pull/78).

- [x] Isolated: approval repository retries and protected read/approval controllers, safe response mapping, no-store and safe errors exist.
- [x] Verify HTTP behavior with synthetic access dependencies in E-PAY.

### PAY-04 — Durable payout simulator

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [simulated payout][pay-payout], [repository tests][pay-tests]; E-PAY; [PR #79](https://github.com/isuru6106/GigzLK/pull/79).

- [x] Isolated: persist simulated terminal payout outcomes and outbox records with retry conflict and rollback protection.
- [x] Verify simulator success/failure/uncertainty and duplicate behavior in E-PAY; simulated payout transfers no funds.

### PAY-05 — Payment outbox and broker publication

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [outbox worker][pay-outbox], [Kafka adapter][pay-kafka], [broker test][pay-broker-test], [runner guide][pay-outbox-doc]; E-PAY; [PR #69](https://github.com/isuru6106/GigzLK/pull/69).

- [x] Isolated: transactional event storage, claimed publication worker, Kafka adapter and opt-in standalone runner exist.
- [x] Verify durable claims/repository behavior in E-PAY.
- [x] PAY-05.CI implementation: invoke the existing broker test in Payment CI with
  a job-local Kafka broker, health check, explicit topic and command timeout.
- [x] PAY-05.CI local verification/documentation: migrated outbox repository and
  real-broker publication suites passed; runner guide updated (current evidence above).
- [ ] PAY-05.CI delivery: required independent review/branch-policy acceptance Needs verification; hosted CI, #247 merge and local-main update are verified.
- [ ] Agree business topics, wire version types, ACLs, retention, acknowledgement/retry and recovery with Member 4; verify downstream consumers. Broker acknowledgement is not user notification delivery.

### PAY-06 — Live Payment identity, permissions and completion authority

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [unavailable access clients][pay-access], [payment contract][payment-api], [authority proposal][cross-authority]; E-PAY.

- [x] Isolated: session, assignment and completion client defaults report unavailable; HTTP tests exercise synthetic authority.
- [ ] Implement Payment-specific service registrations and current delegated-session/resource/action adapters; do not copy Operations' grants.
- [x] PAY-06.F2 isolated: exact completion binding and locked eligibility checks replace the assignment-only boolean; runtime adapters and reviewed cross-service mutation coordination remain pending (see current milestone).
- [ ] Reauthorize attempts, retries and actual-result disclosure; agree stable principal namespaces, concealment, expiry/revocation and mutation-race handling.
- [ ] Test real authority, cross-account denial, unavailable dependencies, refreshed credentials and post-commit disclosure-denial recovery before live exposure.

### PAY-07 — Contract-bound payment creation and funding callbacks

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [current repository][pay-repo], [payment contract][payment-api].

- [x] Isolated: internal createForAssignment and markFunded primitives exist; they are not trusted contract or provider callbacks.
- [ ] Create payments from independently resolved accepted terms, currency, parties and revisions, not caller-calculated financial truth.
- [ ] Implement provider callback signature validation, event/amount/currency binding and durable duplicate/conflict handling.
- [ ] Verify concurrent callbacks, forged signatures, wrong amounts and uncertain/lost responses without duplicate funding.

### PAY-08 — Provider sandbox funding, payout and reconciliation

**State:** PayHere sandbox implementation merged in #326; actual provider acceptance, live funding/settlement/payout and recovery policy remain pending. Historical #305/#310 OnePay evidence is retained only as retired-provider history. **Evidence:** [PayHere contract and verified tests](../../services/payment/PAYHERE.md), [#326](https://github.com/isuru6106/GigzLK/pull/326), [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266).

- [x] Replace executable historical provider/configuration with PayHere Checkout and strict signed form notifications; preserve old tables, immutable history and unresolved reservation bindings without recollection.
- [x] Verify durable original-operation/one-time form exposure, exact integer amounts, atomic sandbox receipt/balanced collection/chargeback journal/local event, duplicate/conflict/lock-wait denial and historical migration smoke in #326. Live funding and worker payouts remain separate.
- [ ] Obtain approved sandbox/domain/secret and independent callback registration; verify actual Checkout/notify and chosen order format, delivery/acknowledgement/retry guarantees and unsigned payment-ID/environment limitations.
- [ ] Agree separate Merchant API/OAuth capability, multiple-payment reconciliation, retention/key rotation and protected recovery; manual/read-only recovery must preserve original identity and reservations.
- [ ] Accept reviewed live funding, chargeback/refund, settlement and worker-payout authority/adapters. Internal held funds and commission quotes are not legal escrow, provider settlement, revenue or release permission.
- [ ] Verify actual provider cancellation/retry/crash and uncertain/lost responses, distinguishing internal release, worker payable, provider acceptance and settlement.
- [ ] Run joint provider/identity/frontend/operational acceptance. Simulator-only or other scope decisions require explicit team agreement; no original domain scope is removed.

### PAY-09 — Refunds and financial cancellation

**State:** Isolated foundation implemented; final policy/live integration and delivery gates remain pending. **Evidence:** [payment contract][payment-api]; LED-03 and PAY-14 dependencies.

- [ ] Agree refundable amounts, authorities and lifecycle rules, including independent holds and already released/paid funds.
- [ ] Implement authorized, idempotent refunds/cancellation with provider reconciliation and atomic accounting/outbox changes.
- [ ] Test partial/full reversal, conflicting retries, concurrent release/refund and rollback; expose safe statuses to Member 1.

- [x] PAY-09.F1 isolated foundation: funded-unreleased partial/full reservations, duplicate/over-refund fencing, append-only balanced reversal journals and verified-observation recovery. See current milestone and Payment contract.

### PAY-10 — Worker withdrawals and payout history

**State:** Isolated foundation implemented; final policy/live integration and delivery gates remain pending. **Evidence:** [current payout simulator][pay-payout]; PAY-06, PAY-08 and LED-03 dependencies.

- [ ] Implement worker-authorized withdrawal requests against actual eligible balances and independently owned restrictions.
- [ ] Provide authorized paginated payout/withdrawal history with pending, failed and uncertain outcomes.
- [ ] Test over-withdrawal, concurrent requests, duplicate identity, cross-worker access and provider recovery.

- [x] PAY-10.F1 isolated foundation: exact-worker eligible balance, atomic withdrawal reservations, scoped history, terminal reconciliation and conservative unknown-outcome recovery. See current milestone and Payment contract.

### PAY-11 — Receipts and invoices

**State:** Pending implementation and policy review. **Evidence:** [safe payment response][pay-response]; PAY-06 and LED-04 dependencies.

- [ ] Agree receipt/invoice fields, numbering, currency, recipient access and retention.
- [ ] Generate documents from committed financial records and expose authorized retrieval/download.
- [ ] Verify amounts, duplicate issuance/retrieval and protection of another account's documents.

### PAY-12 — Milestone payments

**State:** Pending implementation and policy review. **Evidence:** [payment contract][payment-api]; Member 2 Contract terms and Member 1 UI required.

- [ ] Agree milestone amounts, accepted revisions, eligibility and completion/approval binding.
- [ ] Implement milestone funding/release/remaining-balance accounting and safe retries; prevent over-release.
- [ ] Test mixed completion, cancellation/refund and concurrent milestone actions. A proposed scope change is not completion without explicit review.

### PAY-13 — User/admin financial history and reports

**State:** Pending implementation and policy review. **Evidence:** [existing single-payment read][pay-read]; PAY-06, LED-04 and LED-05 dependencies.

- [ ] Define separate user and administrator permissions, filters, pagination and disclosure rules.
- [ ] Implement trusted financial history/reports with distinct approval, hold, release, payout and settlement states.
- [ ] Integrate Member 1 screens and test totals, restricted fields, unavailable state and cross-account denial.

### PAY-14 — Independently owned Dispute holds and operation recovery

**State:** Partial isolated foundation; live policy/integration pending. **Evidence:** [owned-hold service](../../services/payment/src/payments/payment-hold.service.ts), [legacy hold primitive][pay-repo], [coordination proposal][dispute-payment], [authority proposal][cross-authority]; Member 4 Dispute and Member 2 action/binding agreement required.

- [x] Existing F1 is merged in #249; this requested follow-up reuses it and adds
  focused concurrency/removal/recovery coverage without another schema or migration.
- [x] Current follow-up tests/build/lint/migration smoke passed: 30 hold cases,
  88 unit, 33 HTTP, 25 Payment repository and 8 outbox repository tests. This is
  fresh local evidence, not a historical/hosted CI result for the new branch.
- [ ] Follow-up review/CI/merge/local-main gates. Live integration remains unaccepted.

- [x] PAY-14.D1 design foundation: document inspected transaction paths,
  [proposed storage/recovery and legacy cutover](../architecture/payment-hold-recovery-design-v1.md),
  concurrency/failure acceptance checks and decisions by owner. This is design
  evidence only; no schema, live adapter or concurrency test is implemented here.

- [x] PAY-14.F1 isolated persistence: owner/reference holds and caller/operation
  identities, binding-versioned resource context, monotonic removal and saved outcomes.
- [x] Isolated concurrency/failure coverage: multiple owners/holds, identical and
  conflicting retries, reference rebinding, concurrent placement/removal, exact/unknown/
  already-removed outcomes, both release race orders, rollback and post-commit
  disclosure recovery; actual lock waits revalidate authority with synthetic adapters.
- [x] Preserve legacy flags through additive migration; account for owned holds
  in release/approval/payout/read paths. Removing a hold never invokes release.
- [ ] Final F1 review/hosted CI/merge/local-main gates; live action/binding and
  authorization-race contracts, registrations, retention and cutover acceptance.

- [x] Implement isolated owner-scoped stable references per the user's explicit
  semantics; live reference issuance and coordinated writer cutover remain unaccepted.
- [x] Implement isolated caller-scoped immutable operation identity, current
  lookup/disclosure hooks and atomic hold/operation persistence; default runtime denies.
- [ ] Specify in-flight visibility, hidden/missing lookup, uncertain reconciliation and retention; preserve unresolved operation identities and never create replacement operations to recover a missing result.
- [x] Serialize local hold placement/removal with release; real PostgreSQL tests
  cover both commit orders and preservation of other restrictions. Live external
  authority coordination still requires agreement; removal never authorizes release.
- [ ] Review service/delegated/background authority and assignment/payment/dispute/decision binding jointly; Dispute service implementation remains Member 4's scope.

## 2. Commission

Dependencies/ownership: Member 3 owns arithmetic/accounting; Member 2 supplies trusted Contract amounts and currency; Member 1 displays backend-calculated values.

### COM-01 — Integer 10% commission and boundary behavior

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [calculation][commission], [unit tests][commission-tests]; E-PAY.

- [x] Isolated: use integer minor units, half-up rounding and a conserved gross = commission + net split in LKR.
- [x] Verify invalid inputs, rounding boundaries and maximum supported inputs in E-PAY; do not use floating-point client calculations.

### COM-02 — Persisted gross, commission and net

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [release service][pay-release], [journal validation][ledger-validation], [repository tests][pay-tests]; E-PAY.

- [x] Isolated: persist the calculated split in the same release transaction as the journal.
- [x] Verify balanced entries and the zero-rounded-commission case in E-PAY. Live creation, refunds and financial UI remain gated by PAY-06–13/LED-03–05.

## 3. Ledger and audit

Dependencies/ownership: Member 3 owns financial records; Member 2 supplies authoritative identity/Contract links; Member 1 owns user/admin reports; Member 4 supports infrastructure recovery.

### LED-01 — Balanced atomic release journal

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [ledger rules][ledger], [release service][pay-release], [repository tests][pay-tests]; E-PAY.

- [x] Isolated: balance protected funds, worker payable and commission entries and commit them atomically with release.
- [x] Verify amount/currency constraints and rollback when entries or the outbox cannot be saved in E-PAY.

### LED-02 — Database journal integrity and mutation protections

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [protection migration][ledger-protection], [complete-entry migration][ledger-validation], [repository tests][pay-tests]; E-PAY; [PR #77](https://github.com/isuru6106/GigzLK/pull/77).

- [x] Isolated: reject journal/entry updates, deletes and truncation through the recorded database protections.
- [x] Verify complete entry counts, amounts, ordering and rollback of invalid/incomplete journals in E-PAY.

### LED-03 — Settlement, refunds and reversal accounting

**State:** Isolated refund/withdrawal journal foundation implemented; actual provider settlement and policy/live acceptance remain pending. **Evidence:** [current ledger][ledger], [payment contract][payment-api]; PAY-08–10 and PAY-14 dependencies.

- [ ] Define immutable entries and reconciliation for actual settlement, refunds, reversals and withdrawals.
- [ ] Preserve original journals; link compensating entries to the exact operation/provider reference.
- [ ] Verify conservation, concurrent reversal/release, repeat reconciliation and failure rollback.

- [x] LED-03.F1: preserve original journals and record exact-operation balanced reservation/settlement/restoration pairs with deferred consistency and append-only protections; verify rollback and reconciliation in Payment tests.

### LED-04 — Authoritative job/assignment/party/transaction linkage

**State:** Pending implementation and policy review. **Evidence:** [current Payment schema][payment-schema], [approved lookup][approved-query]; Member 2 Contract and SCH-11 required.

- [ ] Link job, assignment, accepted Contract revision, participants, approved submission and financial operations through reviewed identifiers.
- [ ] Define handling of cancellation/replacement without transferring old financial authority.
- [ ] Test wrong-party/revision bindings, historical access and immutable audit references.

### LED-05 — Authorized audit, reconciliation and reporting

**State:** Pending implementation and policy review. **Evidence:** [current ledger][ledger]; Member 2 Admin/MFA and Member 1 admin UI required.

- [ ] Implement permissioned audit/reconciliation queries with bounded filters, pagination and safe export.
- [ ] Compare internal records to provider settlement without treating unknown outcomes as success/failure.
- [ ] Test restricted fields, balanced reports, least-privilege access and restore/reconciliation procedures with Member 4.

## 4. Notification

Dependencies/ownership: Member 3 owns acceptance/workers/consumers. Member 2 owns Auth/contact inputs; Member 4 owns Dispute case authority and platform; Member 1 reviews URLs, templates and in-app UI. Final recipient-resolver ownership/transport needs joint agreement.

### NOT-01 — Encrypted verification acceptance foundation

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [acceptance repository][not-repo], [payload crypto][not-crypto], [repository tests][not-tests], [API proposal][not-api]; E-NOT; [PR #85](https://github.com/isuru6106/GigzLK/pull/85).

- [x] Isolated: validate bounded verification inputs and URL policy; scope durable request identity to the caller and reject changed bindings.
- [x] Encrypt sensitive payloads with authenticated context and use separate fingerprint/encryption keys.
- [x] Verify concurrent acceptance, conflicts, ciphertext binding and safe response behavior in E-NOT.

### NOT-02 — Leased delivery worker and uncertain outcomes

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [worker][not-worker], [delivery port/simulator][not-delivery], [delivery repository tests][not-delivery-tests]; E-NOT; [PR #87](https://github.com/isuru6106/GigzLK/pull/87).

- [x] Isolated: claim work with leases, fence stale completion, handle definite failures and preserve uncertain outcomes.
- [x] Verify duplicate suppression, cancellation/claim races and expired-claim recovery in E-NOT; LocalVerificationDelivery sends no email.

### NOT-03 — Retention and standalone worker operation

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [worker guide][not-worker-doc], [process smoke][not-process], [worker entrypoint][not-main]; E-NOT; [PR #200](https://github.com/isuru6106/GigzLK/pull/200).

- [x] Isolated: implement opt-in polling worker, sensitive-payload cleanup and terminal metadata retention; document simulator behavior.
- [x] Implement a standalone process smoke script; repository/worker unit coverage passes in E-NOT.
- [x] NOT-03.CI implementation: invoke the existing standalone process smoke after
  build/migrations in Notification CI with a bounded command and test database.
- [x] NOT-03.CI local verification/documentation: rebuilt process smoke passed
  with encrypted payload processing, duplicate recovery and graceful shutdown;
  runner guide updated (current evidence above).
- [ ] NOT-03.CI delivery: required independent review/branch-policy acceptance Needs verification; hosted CI, #247 merge and local-main update are verified.
- [ ] Review retention periods, unresolved deliveries, operational alerts and maintenance ownership before live processing.

### NOT-04 — Live service-authenticated internal HTTP API

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [controllers][not-controller], [default-denying service auth][not-auth], [module tests][not-module-test]; E-NOT; [PR #93](https://github.com/isuru6106/GigzLK/pull/93).

- [x] Isolated: submit/status/by-request/cancel handlers, validation, no-store and synthetic HTTP tests exist; service auth reports unavailable.
- [ ] Agree Notification-specific service identities, audiences, operation grants and replay protection with Members 2/4.
- [ ] Implement current caller-scoped submission/read/cancellation authority and reauthorization of retries/disclosure.
- [ ] Verify real registrations, wrong audiences/grants and unavailability before enabling internal routes.

### NOT-05 — Runtime key rings and rotation

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [crypto key map][not-crypto], [runtime config][not-config]; E-NOT.

- [x] Isolated: crypto supports keyed decryption and validates key sizes; runtime config requires distinct active encryption and fingerprint keys.
- [ ] Complete reviewed runtime key-ring loading and safe active/old-key rotation for stored payloads and request fingerprints.
- [ ] Document key distribution, retention, backup/restore and emergency revocation without logging secrets.
- [ ] Test decrypting retained records, unchanged retry binding across rotation and unavailable/retired keys.

### NOT-06 — Auth verification handoff and real email delivery

**State:** Pending implementation and policy review. **Evidence:** [verification API proposal][not-api], [current simulator][not-delivery]; Member 2 Auth and Member 1 URL ownership required.

- [ ] Agree verification-page origin/path, token handoff, destination authority, templates and channel preferences.
- [ ] Integrate real email provider delivery with definite/uncertain outcomes and reconciliation; distinguish acceptance from recipient delivery.
- [ ] Test Auth-to-Notification requests and verification links with current service trust. Simulator-only delivery requires explicit scope acceptance, not an assumed completion.

### NOT-07 — Marketplace/Payment/Operations/Dispute consumers

**State:** Partial isolated foundation; live implementation/policy review pending. **Evidence:** [inbox boundary](../architecture/notification-inbox-foundation-v1.md), [Dispute event proposal][dispute-events], [authority proposal][cross-authority], [reminder handoff][reminder-api]; producers: Members 2/3/4.

- [x] NOT-07.F1 isolated foundation: implement durable inbox/held work, canonical
  fingerprint v1, conflicting-reuse quarantine and acknowledgement-after-commit port.
  See [implementation boundary](../architecture/notification-inbox-foundation-v1.md).
- [x] Default event profile denies; accepting fictional profiles exist only in
  tests. No live Kafka client, business mapping or dispatch worker is enabled.
- [x] F1 meaningful local tests, regression checks and documentation completed;
  process exit/restart recovers one held work item without another acceptance.
- [ ] Complete F1 review/hosted CI/merge/local-main delivery gates.

- [ ] Agree each producer's exact vocabulary, envelope/schema, event/version IDs, partition key, topic ACLs, retention and replay.
- [x] Implement isolated producer/eventId deduplication and canonical fingerprints
  with atomic durable held work before acknowledgement; verify live Kafka offset
  integration separately before claiming broker acceptance end to end.
- [ ] Define bootstrap, version-gap recovery, bounded retries/quarantine and how terminal suppression advances contiguous version accounting.
- [ ] Resolve recipients, channel/contact, disclosure and approved templates from authoritative owners; unavailable authority holds/retries, authoritative obsolete events are suppressed with a reason.
- [ ] Agree the DISPUTE_RESOLVED versus DISPUTE_DECISION_RECORDED mapping and numeric-to-wire-version conversion; do not fabricate missing envelope facts.
- [ ] Test duplicates/conflicts, gaps, restart/uncertain provider outcomes and withdrawn disclosure. A Dispute decision must not execute Payment implicitly.

### NOT-08 — In-app notifications, read state and agreed push delivery

**State:** Gated recipient-inbox persistence/read/mark-read implemented; live policy/integration pending. **Evidence:** [deferred transport contract](../api/member3-deferred-transports-v1.md); Member 1 UI and Member 2 current recipient authority required.

- [x] Isolated: recipient listing, immutable mark-read operation recovery and authenticated-profile event-intake port; runtime defaults to denial.
- [ ] Accept live recipient/disclosure policy and implement any reviewed unread transition; mark-read does not imply an unread/reset operation.
- [ ] Define and implement agreed push transport, device subscription ownership, preferences and revocation.
- [ ] Test account isolation, ordering, reconnect/read-state consistency and current disclosure before user delivery.

## 5. Chat and files

Dependencies/ownership: Member 2: current assignment participants, lifecycle and Auth; Member 1: product frontend/BFF; Member 3: Chat/storage; Member 4: platform, broker and reviewed moderation/risk inputs.

### CHT-01 — Persistent assignment-bound text chat

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [Chat core][chat-core], [HTTP adapter][chat-http], [database/HTTP tests][chat-tests]; E-CHAT; [PR #209](https://github.com/isuru6106/GigzLK/pull/209), [PR #211](https://github.com/isuru6106/GigzLK/pull/211).

- [x] Isolated: store conversations/messages, freeze the worker/publisher binding, serialize sends and preserve sender/request retries.
- [x] Implement and verify cursor pagination, conflicts, outsider/revocation denial and internal send/history HTTP through E-CHAT.
- [ ] Agree conversation boundaries, identity namespaces and cancellation/reassignment/history policy.
- [ ] Implement live inbound identity/current membership adapters and authorized conversation discovery; frozen synthetic membership is not live permission.
- [x] Mount Chat HTTP conversation/send/history routes in the normal executable with default-denying request-local admission (#306).
- [ ] Complete live HTTP/BFF authority and joint frontend access acceptance; mounted transport alone grants no permission.

### CHT-02 — Secure files/images and evidence storage

**State:** Pending implementation and policy review. **Evidence:** [current Chat scope][chat-doc]; SCH-10 evidence requirements and Members 1/2/4 required.

- [ ] Agree storage ownership, file types/count/size limits, validation/scanning, encryption, retention and upload capability rules.
- [ ] Implement authorized uploads and downloads/signed access scoped to current conversation/evidence membership.
- [ ] Test path/content spoofing, expired access, revoked membership and unauthorized downloads; do not trust arbitrary public URLs.

### CHT-03 — Live delivery and reconnect/read/typing behavior

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [browser client][chat-browser], [optional browser test][chat-browser-test]; E-CHAT; [PR #224](https://github.com/isuru6106/GigzLK/pull/224).

- [x] Isolated: implement the two-panel browser demo, two-second polling, history catch-up and original-send recovery across reload.
- [ ] Needs verification: rerun the optional Chrome/Edge interaction test with CHAT_DEMO_BROWSER; the inspected workflow runs the demo-host test, not this optional UI test.
- [x] Merge Redis-backed Socket.IO join/send, cross-node authorized recipient delivery, HTTP history recovery and immutable admitted-principal checks (#306).
- [ ] Activate reviewed live handshake/membership adapters and agree read-receipt/typing semantics; these are not implied by the transport.
- [ ] Integrate the product frontend; clearly separate demo identities from real users.

### CHT-04 — Contact/payment warnings and moderation

**State:** Pending implementation and policy review. **Evidence:** [current Chat scope][chat-doc]; Member 1 user wording and Member 4 review/risk inputs required.

- [ ] Agree off-platform contact/payment warning policy and accessible user explanations.
- [ ] Implement reviewed moderation/escalation actions with authorized access, audit records and appeal/correction handling.
- [ ] Verify false-positive behavior, restricted content disclosure and moderator permissions; ML signals alone grant no action authority.

### CHT-05 — Chat notification events and delivery readiness

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [Chat CI][chat-ci], [container smoke][chat-container-test], [demo host tests][chat-demo-tests]; E-CHAT and E-CHAT-IMAGE.

- [x] Isolated: verify text/HTTP/rehearsal/demo-host behavior and non-root image startup/database recovery in the observed CI runs.
- [x] Keep the normal executable's business routes denied; package safe configuration examples and an explicitly local demo.
- [ ] Publish durable message events and integrate NOT-07 without duplicate or unauthorized notifications.
- [ ] Complete live access/failure/frontend tests, load/rate limits, retention and operational recovery; distinguish delivery/read acknowledgements.
- [ ] Review required CI and visual/browser acceptance independently of the isolated demo's successful HTTP tests.

## 6. Scheduling

Dependencies/ownership: Member 2: accepted assignment/Contract, Auth and lifecycle policy; Member 1: calendar/BFF/location inputs; Member 4: service trust, platform and event transport. SCH-10/11 keep their legacy IDs under Work Completion below.

### SCH-01 — Schedule persistence foundation

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [entity][schedule-entity], [migrations][ops-migrations], [repository tests][schedule-repo-tests]; E-OPS; [PR #104](https://github.com/isuru6106/GigzLK/pull/104).

- [x] Isolated: implement PostgreSQL schema/entity/repository, valid intervals and optimistic schedule versions.
- [x] Verify persistence, interval rejection and stale version updates in E-OPS.

### SCH-02 — Validated create commands and fingerprints

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [create command][schedule-command], [fingerprints][schedule-fingerprint]; E-OPS; [PR #108](https://github.com/isuru6106/GigzLK/pull/108).

- [x] Isolated: validate references, timestamp precision/bounds, IANA timezone and deterministic request fingerprints.
- [x] Verify command/fingerprint boundary behavior in the current Operations suite.

### SCH-03 — Atomic idempotent creation

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [creation service][schedule-create], [creation tests][schedule-create-tests]; E-OPS; [PR #109](https://github.com/isuru6106/GigzLK/pull/109).

- [x] Isolated: save schedule and scoped creation-request outcome atomically under advisory request-key locking.
- [x] Verify identical retry recovery, conflicting payloads, concurrent attempts and rollback in E-OPS.

### SCH-04 — Creation attempt/replay/disclosure boundary

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [application service][schedule-app], [authorization port][schedule-auth], [lock tests][schedule-lock-tests]; E-OPS; [PR #112](https://github.com/isuru6106/GigzLK/pull/112), [PR #114](https://github.com/isuru6106/GigzLK/pull/114).

- [x] Isolated: separate attempt, new-creation and actual-result disclosure authority; runtime defaults deny.
- [x] Verify lock-wait revalidation, stable principal and saved-result recovery after disclosure denial in E-OPS. This does not close external authorization races.

### SCH-05 — Live identity/session/assignment composition

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [authority clients][ops-authority], [principal scope][principal-scope], [rehearsal][rehearsal-doc]; E-OPS/E-REAL; [PR #240](https://github.com/isuru6106/GigzLK/pull/240), [PR #242](https://github.com/isuru6106/GigzLK/pull/242).

- [x] Isolated: derive stable service/account scope, reject command identity substitution and test service/account isolation.
- [x] Implement fresh audience-specific outbound assertions, bounded Auth/Contract clients and a real-receiver persistence rehearsal using temporary trust and fixture scope.
- [ ] Agree namespaces and stored caller-ID compatibility; record actual reviewed service/account identity derivation, not caller-supplied IDs.
- [ ] Specify one-time inbound assertion admission versus immutable request identity and repeated current permission checks; implement real service/delegation verification.
- [ ] Register approved public keys and grants separately at Auth/Contract/Operations; verify current sessions, revocation, audience separation and refreshed-session retries in approved live configuration.
- [ ] Agree resource scope, freshness, timeout/error/concealment and action-specific authorization-race boundaries before replacing unavailable adapters.

### SCH-06 — Rescheduling/cancellation, revisions and conflict enforcement

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [rescheduling service][reschedule], [cancellation service][cancel], [revision proposal][revision-api]; E-OPS; [PR #128](https://github.com/isuru6106/GigzLK/pull/128), [PR #129](https://github.com/isuru6106/GigzLK/pull/129).

- [x] Isolated: persist cancellation/rescheduling retry outcomes atomically with versioned schedule changes.
- [x] Verify expected-version conflicts, rollback, retries and authorization/disclosure callbacks in E-OPS.
- [ ] Agree creation/rescheduling/cancellation roles, exact eligible states, attendance/completion boundaries and historical disclosure with Member 2.
- [ ] Implement creation from authoritative accepted Contracts with separately reviewed funding/readiness prerequisites; acceptance alone is insufficient.
- [ ] Bind authoritative Contract/assignment revisions and implement change/cancellation/replacement handling without silently transferring records.
- [ ] Agree worker overlap rules and enforce them race-safely across different request IDs/assignments, not just same-key retry locks.
- [ ] Implement live mutation adapters and test permission/lifecycle changes after both lock waits and through the agreed commit boundary.

- [x] SCH-06.F2 isolated: shared worker interval claims/exclusion, immutable assignment-worker registration, current checks after lock waits and migration quarantine. See current milestone.

### SCH-07 — Authorized calendar/listing and frontend delivery

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [list service][schedule-list], [request-bound adapter][read-adapter], [adapter tests][read-tests]; E-OPS/E-REAL; [PR #125](https://github.com/isuru6106/GigzLK/pull/125), [PR #243](https://github.com/isuru6106/GigzLK/pull/243).

- [x] Isolated: implement assignment/window listing and single-request Auth/Contract/query/disclosure composition with default-denying verifier/policy ports.
- [x] Verify changed sessions/bindings, participant denial, empty results, query/principal substitution, expiry and adapter reuse; runtime keeps the unavailable read bean.
- [x] SCH-07.P1 isolated policy implements the user-authorized Member 2 direction:
  explicit assignment-scoped permission, accepted participants only, concealed
  missing/denied resource outcome and point-in-time final disclosure for listing.
- [x] Test missing permissions, wrong scopes/participants/assignments, lifecycle
  denial, empty listings, permission loss during lookup, session/identity/binding
  changes before disclosure and preserved upstream failure classifications.
- [x] Document [intended responses and unresolved mapping gates](../api/schedule-read-policy-v1.md);
  no schedule HTTP mapper/controller or accepting runtime policy is installed.
- [x] SCH-07.P1 local verification: full Maven verify/packaging passed (318 tests,
  including 36 real-policy cases with synthetic authority). No live acceptance claimed.
- [x] SCH-07.P1 merge #257, hosted checks and local-main delivery verified; formal
  required review/policy acceptance Needs verification.
- [x] SCH-07.P2 isolated error mapper distinguishes inbound service authority,
  user-session rejection, outbound dependency proof failures and concealed resources;
  a test-only HTTP host verifies actual response status/code/no-store behavior.
- [x] SCH-07.P2 local verification/documentation passed (338 Operations tests and
  packaging, including 20 mapping cases); runtime routes remain denied.
- [ ] SCH-07.P2 review/CI/merge/local-main delivery gates.
- [ ] Implement approved live inbound verifier/read policy and joint tests; service lookup or membership alone must not grant user access.
- [ ] Agree list/detail DTOs, permitted actions, timezone/version/error handling and location/map contract with Member 1; mount reviewed HTTP/BFF/calendar actions.
- [x] Update local main through PR #245 (`0ae33de`), including PR #243, before starting the container branch.

### SCH-08 — Reminder candidates, materialization and leased claims

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [reminder service][reminders], [reminder tests][reminder-tests], [operations guide][ops-doc]; E-OPS; [PR #133](https://github.com/isuru6106/GigzLK/pull/133), [#139](https://github.com/isuru6106/GigzLK/pull/139), [#143](https://github.com/isuru6106/GigzLK/pull/143).

- [x] Isolated: configure lead time, UTC due lookup, duplicate suppression and schedule-version eligibility.
- [x] Implement opt-in bounded materialization and durable claims with leases, stale-token rejection and completion/release behavior.
- [x] Verify timezone/boundary, schedule-change and claim concurrency behavior in E-OPS. Recipient delivery is tracked separately in SCH-12.

### SCH-09 — Time-to-leave support

**State:** Pending implementation and policy review. **Evidence:** [reminder handoff proposal][reminder-api]; Member 1 location consent/UI and reviewed travel inputs required.

- [ ] Agree location/map inputs, travel-time authority, timezone/freshness, preferences and unavailable-data behavior.
- [ ] Implement and test time-to-leave advice/reminders with minimization and accessible fallbacks.
- [ ] Any scope adjustment must be explicitly reviewed; a proposal alone does not close this task.

### SCH-12 — Reminder recipient and Notification handoff

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [handoff proposal][reminder-api]; Member 2 participant/contact authority; Member 3 Operations/Notification implementation; Member 1 preferences.

- [x] Contract draft: document stable per-candidate/recipient/channel identity and uncertain-outcome recovery requirements; this is not accepted live policy.
- [ ] Agree recipient eligibility/preferences/verified destinations and precise submission, lookup, cancellation and retention contracts.
- [ ] Persist immutable request identity/payload before first handoff; reconcile uncertain acceptance with the original identity and fence stale claims.
- [ ] Implement accepted/terminal-skip/uncertain dispositions per recipient and define accepted-but-unsent cancellation/rescheduling races.
- [ ] Verify duplicate delivery suppression, lookup consistency, authority unavailability, opt-out and schedule-version changes across both services.

## 7. Work Completion

Dependencies/ownership: Member 3 owns submission/completion evidence and Payment verification; Member 2 owns assignment/Contract authority; Member 1 owns submission/review UI; Member 4 supports event transport. Legacy SCH-10/11 IDs are retained.

### SCH-10 — Authorized work submission, secure evidence and revisions

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [submission service][work-service], [submission record][work-record], [tests][work-tests]; E-OPS; [PR #182](https://github.com/isuru6106/GigzLK/pull/182).

- [x] Isolated: persist assignment/worker work references, serialize submissions and recover identical repeats; changed work conflicts.
- [x] Verify default-denial authority and the implemented submission/approval foundation in E-OPS.
- [ ] Bind submission to the exact authoritative assignment, applicable schedule and accepted Contract revision.
- [ ] Implement current worker authority, safe completion notes and authorized private evidence access; arbitrary references/URLs are not trusted evidence.
- [ ] Implement revision history, request-changes/resubmission and lifecycle/race rules with Member 2; define late/cancelled/replaced assignment behavior.
- [ ] Deliver HTTP/BFF forms, evidence validation feedback and uncertain-response recovery with Member 1.

### SCH-11 — Trusted publisher approval and Payment completion handoff

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [approved lookup][approved-service], [lookup query][approved-query], [current result][approved-result], [fixture runner][completion-runner]; E-OPS; [PR #185](https://github.com/isuru6106/GigzLK/pull/185), [#189](https://github.com/isuru6106/GigzLK/pull/189).

- [x] Isolated: persist publisher approval and query an exact submission/assignment/worker/publisher binding with default-denying authority.
- [x] Implement the fixture-backed Operations-to-Payment rehearsal runner; the ordinary lookup tests pass in E-OPS.
- [ ] Needs verification: rerun the optional completion-to-Payment rehearsal and retain evidence; Payment's ordinary CI does not set MEMBER3_COMPLETION_FIXTURE.
- [ ] Add durable approval identity, Contract/accepted revision, exact submission revision, approving publisher and approval time. The current result contains only submissionId and approvedAt.
- [ ] Implement current publisher approval/disclosure and Payment-side independent eligibility checks; test duplicate/rejected/concurrent approvals, withdrawal/cancellation and replacement races.
- [ ] Publish required completion/approval events atomically with transitions; agree wire contract and durable consumers under NOT-07.
- [ ] Integrate Member 1 approval/request-changes UI and verify approval is never presented as confirmed Payment release.

## 8. Attendance

Dependencies/ownership: Member 2: worker/assignment/current-session authority. Member 1: timing/evidence/consent UI. Member 3: attendance, proof consumption and producer. Member 4: broker, platform and matching integration.

### ATT-01 — Assignment-bound check-in/out and history

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [attendance service][attendance], [history service][attendance-history], [tests][attendance-tests]; E-OPS; [PR #149](https://github.com/isuru6106/GigzLK/pull/149), [#150](https://github.com/isuru6106/GigzLK/pull/150).

- [x] Isolated: save check-in/out with server timestamps, duplicate recovery and bounded worker history; runtime authority denies.
- [x] Verify the implemented transitions/history and isolation boundaries in E-OPS.
- [ ] Agree eligible assignment/schedule states and worker/publisher/admin history access.
- [ ] Implement live current-session/assignment/evidence adapters and permission rechecks after waits.
- [x] Merge proof-bound check-in/out HTTP controllers and reuse PostgreSQL attendance/evidence/outbox persistence (#310).
- [ ] Complete BFF controls/history, live evidence/authority and end-to-end pending/denied/review-required acceptance.

### ATT-02 — QR/GPS evidence, proof replay and privacy

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [evidence proposal][attendance-api], [evidence command][attendance-evidence], [attendance tests][attendance-tests]; E-OPS; [PR #153](https://github.com/isuru6106/GigzLK/pull/153).

- [x] Isolated: atomically consume issuer-scoped proof identity with the attendance transition; recover matching repeats and reject conflicting reuse.
- [x] Verify proof binding, rollback and replay behavior against PostgreSQL in E-OPS.
- [ ] Agree QR/GPS requirements, trusted issuers, action/worker/schedule/version binding, validity, revocation and correction/legacy cutover.
- [ ] Implement trusted proof verification, permitted recovery after expiry and issuer retention rules.
- [ ] Implement explicit location consent, accuracy/distance/freshness rules, data minimization, denial/accessibility alternatives and restricted retention.
- [ ] Test spoofing, cross-worker/action reuse, unavailable verification and sensitive-data exclusion; QR/GPS alone is not guaranteed attendance proof.

### ATT-03 — Arrival, grace and timing policy

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [timing evaluator][attendance-timing], [timing tests][attendance-timing-tests]; E-OPS; [PR #151](https://github.com/isuru6106/GigzLK/pull/151).

- [x] Isolated: evaluate arrival/grace from explicit instants and timing inputs; verify the current pure evaluator in E-OPS.
- [ ] Agree and implement production check-in/out windows, grace values, late/correction authority and no-show evidence.
- [ ] Verify timezone, exact-boundary, daylight-saving and unavailable-clock/evidence behavior against the agreed rules.

### ATT-04 — Durable attendance events and service integration

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [outbox worker][attendance-outbox], [internal event port][attendance-transport], [publication tests][attendance-outbox-tests]; E-OPS; [PR #156](https://github.com/isuru6106/GigzLK/pull/156), [#164](https://github.com/isuru6106/GigzLK/pull/164).

- [x] Isolated: commit outbox facts with attendance and publish through leased retries/stale-token fencing with a test transport.
- [x] Verify transaction boundaries, acknowledgement/bookkeeping failure and restart/retry primitives in E-OPS.
- [ ] Agree complete wire envelope, stable event/version types, topics, ACLs and retention; the current internal record is not an approved business envelope.
- [ ] Implement the live broker transport, runner and durable consumers; verify acknowledgement/crash/gap recovery with Member 4.
- [ ] Integrate scheduling, Notification and emergency workflows without treating an event as current action/disclosure authority.

### ATT-05 — Attendance access, fraud/edge and end-to-end acceptance

**State:** Pending implementation and policy review. **Evidence:** [attendance tests][attendance-tests], [evidence proposal][attendance-api]; ATT-01–04 and DEL-05 dependencies.

- [ ] Complete tests for current permission/revocation, duplicate/concurrent attempts, fraudulent evidence, corrections and recovery under the final policy.
- [ ] Verify frontend consent, pending/unavailable/review-required states and the complete assignment-to-attendance journey.
- [ ] Record reviewed policy, required CI and operational evidence before enabling live attendance.

## 9. Emergency Replacement

Dependencies/ownership: Member 3 owns detection/prompts/requests/orchestration; Member 4 owns candidate assessment/matching; Member 2 owns authoritative availability/eligibility/Contract/assignment; Member 1 owns prompts, alerts and offers UI.

### EMR-01 — Evidence-based late/no-show detection and worker prompt

**State:** Pending implementation and policy review. **Evidence:** [isolated timing evaluator][attendance-timing]; ATT-02/03 live rules required.

- [ ] Agree late/no-show evidence, grace policy and correction/review path; the timing evaluator alone is not a no-show workflow.
- [ ] Implement durable detection state and a worker response prompt with bounded retry/expiry handling.
- [ ] Test timezone/boundary, unavailable evidence, worker responses and false escalation.

### EMR-02 — Publisher alerts and authorized replacement requests

**State:** Pending implementation and policy review. **Evidence:** [attendance event foundation][attendance-outbox]; NOT-07/08 and Member 2 action policy required.

- [ ] Implement authorized publisher alerts and idempotent replacement requests tied to exact assignment/schedule/evidence.
- [ ] Keep unknown delivery separate from acknowledged alerts and replacement approval.
- [ ] Test duplicate requests, cancellation, late worker arrival and permission changes.

### EMR-03 — Availability, distance and incentive contracts

**State:** Isolated coordination foundation implemented; reviewed policy, live integration and delivery gates remain pending. **Evidence:** [Member 4 remaining-work dependencies](member4-remaining-tasks.md); Members 1/2/4 agreement required.

- [ ] Agree worker opt-in availability, authoritative eligibility/conflicts, travel-distance inputs and contact/location permissions.
- [ ] Agree minimum payment, incentive funding and cancellation rules with Payment and Contract owners.
- [ ] Document exact request/response, freshness, unavailability and consent contracts before consuming matching.

- [x] EMR-03.F1 isolated implementation: see the current milestone and Operations overlap/replacement contract for verified local scope and explicit remaining gates.

### EMR-04 — Urgent offers, acceptance and final assignment confirmation

**State:** Isolated coordination foundation implemented; reviewed policy, live integration and delivery gates remain pending. **Evidence:** [assignment authority proposal][revision-api]; Member 4 matching and Member 2 Application/Contract handoff required.

- [ ] Consume reviewed matching output without treating scores as current availability or permission.
- [ ] Implement bounded urgent offers and explicit worker acceptance, expiry and withdrawal.
- [ ] Race-safely confirm a new linked assignment through the authoritative owner; do not transfer old schedules, approvals or Chat membership.
- [ ] Verify competing acceptances, stale candidates, conflict changes and uncertain finalization.

- [x] EMR-04.F1 isolated implementation: see the current milestone and Operations overlap/replacement contract for verified local scope and explicit remaining gates.

### EMR-05 — Genuine emergencies, consequences and audit

**State:** Private report transport/PostgreSQL persistence implemented and merged in #310; genuine-emergency policy and live replacement acceptance pending. **Evidence:** [deferred contract](../api/member3-deferred-transports-v1.md), [attendance evidence proposal][attendance-api]; Member 2 policy and Member 1 explanations required.

- [x] Isolated: persist private self-reports with stable retry identity and atomic local outbox; no automatic genuine-emergency determination.
- [ ] Agree genuine-emergency review, exceptions, consequences and fair correction/appeal behavior.
- [ ] Persist restricted audit history and test no-show/replacement/Payment/Notification interactions.
- [ ] Verify authorized user/admin UI and end-to-end recovery before live replacement.

## 10. Reviews and reputation

Dependencies/ownership: Member 3 owns reviews/reputation. Member 2 supplies post-work eligibility and account/assignment authority; Member 4 supplies reviewed sentiment/risk outputs; Member 1 owns displays/moderation UI. REV-01.F1 now adds a separate service foundation; real review and reputation delivery remain pending.

### REV-01 — Eligible ratings/reviews and moderation

**State:** Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off for rating/eligibility/visibility. Private transport/PostgreSQL persistence is merged in #310; public/moderation/reputation delivery is not accepted. **Evidence:** [Reviews service](../../services/reviews/README.md), [completion binding boundary][approved-query]; SCH-11 and Member 2 lifecycle agreement required.

- [x] REV-01.F1: implement independent startup/probes, Flyway/JPA technical
  persistence, version protection and unavailable authorization/eligibility ports.
- [x] F1 historical scope: health-only HTTP and metadata-only storage; accepting
  authority existed only in synthetic tests. The later T2 private submission is separate.
- [x] F1 local evidence: full Maven verify (17 tests) and packaged startup/
  degraded-readiness/recovery passed against disposable PostgreSQL; README updated.
- [ ] F1 review, hosted CI, commit/merge and local-main delivery gates.

- [ ] Agree who may review whom, exact completed-assignment eligibility, allowed rating values and cancellation/replacement rules.
- [x] T2 isolated: private submission storage, immutable principal/Contract/completion/policy bindings, duplicate scope, atomic local event and 25-test packaged verification.
- [ ] Accept live Review policy/current adapters and implement reviewed moderation/publication transitions.
- [ ] Test self/cross-assignment review, duplicate/concurrent submission, edits/removal, disclosure and moderator access.

### REV-02 — Transparent reliability/completion metrics and events

**State:** Pending implementation and policy review. **Evidence:** [Member 4 review/risk boundary](member4-remaining-tasks.md); approved authoritative event inputs required.

- [ ] Define visible metric formulas, denominators, provenance and correction/recompute rules independently of matching scores.
- [ ] Implement reliable completion/reputation aggregation and versioned durable events.
- [ ] Test late/duplicate/reversed facts, newcomers and authorized disclosure; do not present heuristic risk as established misconduct.

### REV-03 — Fair badges

**State:** Pending implementation and policy review. **Evidence:** [Member 4 review/risk boundary](member4-remaining-tasks.md); Members 1/2/4 policy review required.

- [ ] Agree transparent badge criteria, treatment of new workers, revocation and appeal/correction rules.
- [ ] Implement badges from authoritative eligible facts with explainable user-facing wording.
- [ ] Test thresholds, event replays and correction without unfair automatic penalties.

### REV-04 — Sentiment/risk and frontend integration

**State:** Pending implementation and policy review. **Evidence:** [Member 4 checklist](member4-checklist.md); Member 1 review/reputation screens required.

- [ ] Agree Member 4 input/output/version/language contracts, unknown outcomes and moderation use; their offline heuristics are not our Reviews implementation.
- [ ] Integrate authorized review/reputation displays and moderated findings without exposing restricted analysis.
- [ ] Verify access, unavailable/unsupported-language behavior, duplicate events and the full post-work review journey.

## 11. Shared delivery, testing and operational readiness

Dependencies/ownership: Member 3 owns its services and evidence; Member 1 owns product frontend/BFF; Member 2 owns Auth/Contract; Member 4 owns shared platform/Gateway/broker and recovery support.

### DEL-01 — Payment CI and local demonstration foundations

**State:** Isolated implementation evidenced; final gates remain. **Evidence:** [Payment workflow][payment-ci], [local demo guide][pay-demo-doc]; E-PAY; [PR #72](https://github.com/isuru6106/GigzLK/pull/72).

- [x] Implement Payment build/lint/unit/synthetic-HTTP/PostgreSQL checks and document the opt-in local simulator.
- [x] Verify observed hosted Payment CI for the unchanged source/workflow at E-PAY; local simulation is not live financial delivery.

### DEL-02 — Domain CI and machine-readable contracts

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [Notification CI][notification-ci], [Chat CI][chat-ci], [Operations CI][ops-ci], [rehearsal CI][real-ci]; E-NOT/E-CHAT/E-OPS/E-REAL.

- [x] Implement per-domain CI plus the separate real Auth/Contract rehearsal workflow; observed cited jobs succeeded.
- [ ] Complete reviewed machine-readable API/event schemas for each delivered operation, limits, errors, safe fields and lifecycle/version types.
- [ ] Verify required check sets and review policy for each service; retain exact source head/run links instead of historical test counts.
- [ ] Track implementation Issues/PR acceptance for remaining milestones; do not invent issue identifiers.

### DEL-03 — Service packaging and joint startup

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [Chat Dockerfile][chat-image], [Chat container test][chat-container-test], [Payment Dockerfile][payment-image], [Notification Dockerfile][notification-image], [Operations Dockerfile][operations-image], [container guide][containers-doc], [smoke runner][containers-smoke]; E-CHAT-IMAGE.

- [x] Implement/verify Chat non-root image, safe example configuration, health and database outage/recovery smoke in E-CHAT-IMAGE.
- [x] Add Payment/Notification/Operations non-root Dockerfiles, context exclusions and safe examples; Node Prisma migrations use explicit targets and Operations keeps Flyway startup.
- [x] Verify all three final images with the disposable smoke: explicit Prisma migrations applied twice, Flyway startup, expected tables, non-root users, existing access restrictions, invalid Node HOST rejection, restart and Docker health. All three remain healthy concurrently.
- [ ] Verify the new container workflow and existing affected service CI on the packaging PR; no hosted result is claimed yet.
- [ ] Verify migrations, database ownership, Compose startup/probes/network addresses jointly with Member 4.
- [ ] Needs verification: rerun the documented concurrent service startup; earlier notes do not prove the current local stack is running.

### DEL-04 — Deployment, secrets, observability and failure readiness

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [authority rehearsal guide][rehearsal-doc], [local stack guide][local-doc]; Member 4 platform support required.

- [x] Isolated: document safe configuration and temporary-key/test-database boundaries in existing runners.
- [ ] Configure approved environments, least-privilege roles, service keys/rotation and secret distribution without committing credentials.
- [ ] Add useful minimal logs/metrics/alerts, relevant rate limits and file/security controls.
- [ ] Run service failure/load tests and rehearse backup/restore, replay-state and uncertain-operation recovery; distinguish report-only scans from remediation.
- [ ] Verify graceful shutdown, deployment rollback and operational ownership with Member 4.

### DEL-05 — Product frontend and connected end-to-end delivery

**State:** Partial foundation / integration or acceptance pending. **Evidence:** [fixture completion runner][completion-runner], [authority rehearsal][rehearsal-doc], [Chat demo guide][chat-doc]; Members 1/2/4 required.

- [x] Isolated: implement a browser Chat demo and fixture-backed backend rehearsal tools; they are not the product frontend.
- [ ] Integrate reviewed browser → BFF → service identity/session/resource flow with Member 1.
- [ ] Verify accepted Contract → schedule → attendance → submission → exact publisher approval → Payment release, then authoritative Notification outcomes.
- [ ] Include Chat, Reviews and the remaining financial/emergency workflows as their milestones become accepted; do not silently drop scope.
- [ ] Record reproducible setup, migrations, roles, UI failure/retry states and an authorized end-to-end demonstration with clearly labelled fixtures/simulators.

### DEL-06 — Checklist reconciliation and ongoing milestone control

**State:** Partial foundation / integration or acceptance pending. **Evidence:** This document, [evidence record](member3-progress.md), the gate ledger and evidence register below.

- [x] Inspect applicable instructions, Member 4 formatting, Member 3 source/tests/contracts and relevant Git history.
- [x] Reconcile current CI/source-head evidence and separate scoped foundations from live delivery; preserve the full task scope.
- [x] Merge the documentation reconciliation through PR #245 (`0ae33de`) after the authorized review workflow.
- [x] Update local main through #245 and select DEL-03 at the user's request; preserve the SCH-07.P1 policy priority for subsequent integration.
- [ ] Needs verification: confirm formal required review/check policy; observed merges and absent check reports do not establish that policy.

## 12. Per-milestone delivery gates

Use this ledger alongside each milestone's actionable tasks. A checked
foundation above is not an automatic pass for any other gate.

| Gate | Completion criterion |
| --- | --- |
| I — Implementation | All implementation/contract integration required by that milestone's stated scope exists; isolated-only scope must be explicit. |
| T — Meaningful tests | Applicable positive/negative, authorization, concurrency, retry and failure tests passed at a verifiable source revision; not just a test file's existence. |
| D — Documentation | Contracts, configuration, behavior, limits and operating instructions reflect the implementation and label unresolved live policy. |
| R — Review | Required code/domain/security/frontend reviews and acceptance decisions are evidenced; merge alone is insufficient. |
| C — Required CI | Confirm the required check set and that all checks passed on the delivered revision. Successful observed jobs alone do not establish branch-policy requirements. |
| M — PR merged | Relevant milestone PR(s) are verifiably merged; a merged foundation does not merge its pending integration. |
| L — Local main | Local main contains those delivered merge revisions; fetching origin/main or staying on a feature branch is insufficient. |

Cell key: **V** = verified within the stated scope; **F** = foundation/partial
evidence only, milestone not complete; **P** = pending; **NV** = Needs verification.
For historical implemented foundations, R/C remain NV because this audit did
not establish required independent review and protected-check policy. Observed
successful jobs are linked in section 13; their success is not being discarded.
Historical matrix baseline was `8ca06da`, including #249/#252/#257/#259/#261; newer checkpoints above supersede it and do not claim the preserved root checkout was updated. PAY-14.F1 follow-up
starts from this verified merge baseline; its own delivery gates remain pending.

| Milestone | I | T | D | R | C | M | L |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PAY-01 | V | V | V | NV | NV | V | V |
| PAY-02 | V | V | V | NV | NV | V | V |
| PAY-03 | V | V | V | NV | NV | V | V |
| PAY-04 | V | V | V | NV | NV | V | V |
| PAY-05 | F | F | F | P | P | F | F |
| PAY-06 | F | F | F | P | P | F | F |
| PAY-07 | F | F | F | P | P | F | F |
| PAY-08 | F | F | F | P | P | F | P |
| PAY-09 | F | F | F | P | P | P | P |
| PAY-10 | F | F | F | P | P | P | P |
| PAY-11 | P | P | P | P | P | P | P |
| PAY-12 | P | P | P | P | P | P | P |
| PAY-13 | P | P | P | P | P | P | P |
| PAY-14 | F | F | F | P | P | P | P |
| COM-01 | V | V | V | NV | NV | V | V |
| COM-02 | V | V | V | NV | NV | V | V |
| LED-01 | V | V | V | NV | NV | V | V |
| LED-02 | V | V | V | NV | NV | V | V |
| LED-03 | F | F | F | P | P | P | P |
| LED-04 | P | P | P | P | P | P | P |
| LED-05 | P | P | P | P | P | P | P |
| NOT-01 | V | V | V | NV | NV | V | V |
| NOT-02 | V | V | V | NV | NV | V | V |
| NOT-03 | F | F | F | P | P | F | F |
| NOT-04 | F | F | F | P | P | F | F |
| NOT-05 | F | F | F | P | P | F | F |
| NOT-06 | P | P | P | P | P | P | P |
| NOT-07 | F | F | F | P | P | P | P |
| NOT-08 | F | F | F | P | P | F | P |
| CHT-01 | F | F | F | P | P | F | F |
| CHT-02 | P | P | P | P | P | P | P |
| CHT-03 | F | F | F | P | P | F | F |
| CHT-04 | P | P | P | P | P | P | P |
| CHT-05 | F | F | F | P | P | F | F |
| SCH-01 | V | V | V | NV | NV | V | V |
| SCH-02 | V | V | V | NV | NV | V | V |
| SCH-03 | V | V | V | NV | NV | V | V |
| SCH-04 | V | V | V | NV | NV | V | V |
| SCH-05 | F | F | F | P | P | F | F |
| SCH-06 | F | F | F | P | P | F | F |
| SCH-07 | F | F | F | P | P | F | F |
| SCH-08 | V | V | V | NV | NV | V | V |
| SCH-09 | P | P | P | P | P | P | P |
| SCH-12 | F | F | F | P | P | F | F |
| SCH-10 | F | F | F | P | P | F | F |
| SCH-11 | F | F | F | P | P | F | F |
| ATT-01 | F | F | F | P | P | F | F |
| ATT-02 | F | F | F | P | P | F | F |
| ATT-03 | F | F | F | P | P | F | F |
| ATT-04 | F | F | F | P | P | F | F |
| ATT-05 | P | P | P | P | P | P | P |
| EMR-01 | P | P | P | P | P | P | P |
| EMR-02 | P | P | P | P | P | P | P |
| EMR-03 | F | F | F | P | P | P | P |
| EMR-04 | F | F | F | P | P | P | P |
| EMR-05 | P | P | P | P | P | P | P |
| REV-01 | F | F | F | P | P | P | P |
| REV-02 | P | P | P | P | P | P | P |
| REV-03 | P | P | P | P | P | P | P |
| REV-04 | P | P | P | P | P | P | P |
| DEL-01 | V | V | V | NV | NV | V | V |
| DEL-02 | F | F | F | P | P | F | F |
| DEL-03 | F | F | F | P | P | F | F |
| DEL-04 | F | F | F | P | P | F | F |
| DEL-05 | F | F | F | P | P | F | F |
| DEL-06 | V | V | V | NV | NV | V | V |

Before closing a milestone, complete these actions using its ledger row:

- [ ] Verify all scope-specific implementation items and distinguish any remaining integration.
- [ ] Record exact meaningful test commands, result boundary and source/CI evidence.
- [ ] Update relevant documentation and this queue in the feature PR.
- [ ] Record required review acceptance and confirm the applicable CI check set/results.
- [ ] Verify the PR merge revision and update its M cell.
- [ ] Safely update local main, verify ancestry and update its L cell.

This repeated closure procedure applies to **every ID** above; it is not a
separate feature or progress denominator.

## 13. Evidence register and audit limits

The following GitHub metadata was read during DEL-06 reconciliation. At that
baseline, Git comparison verified unchanged Payment/Notification/Chat source
and workflow paths against the cited heads; that documentation audit reran no
application suite. DEL-03 now changes Node bootstrap binding and adds packaging,
so older successful jobs are not CI evidence for the new container revision.
No historical test count is used as a progress measure.

DEL-03 local verification on December 6 rebuilt all three final images and
passed the [disposable container smoke][containers-smoke]. It uses generated
credentials, isolated databases/network and fixture database roles; cleanup
succeeded. Notification health is liveness-only, and Payment readiness does not
validate its schema (the smoke checks tables separately). Node syntax, workflow
YAML and whitespace checks passed. Existing unit/HTTP/repository suites were
not rerun locally for this packaging change; affected hosted jobs remain pending.

| Evidence | Verified source/merge | Observed checks and scope |
| --- | --- | --- |
| E-PAY | `e7f9950`, [PR #189](https://github.com/isuru6106/GigzLK/pull/189), merge `31602df` | [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/47353961267/job/145113414842) succeeded: unit, synthetic HTTP, migrated Payment/outbox repository suites, build/lint/audit. No Kafka broker test or optional completion fixture is invoked by this workflow. |
| E-NOT | `4b02f4b`, [PR #200](https://github.com/isuru6106/GigzLK/pull/200), merge `9461037` | [Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/47365922985/job/145155544058) succeeded: unit, synthetic HTTP, migrated repositories and build/lint/audit. Standalone worker-process smoke is not a workflow step. |
| E-CHAT | `38be82f`, [PR #224](https://github.com/isuru6106/GigzLK/pull/224), merge `c42398a` | [Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/47528124920/job/145699117893) succeeded: PostgreSQL/HTTP tests, rehearsal, demo host, container health/recovery and audit. Optional real-browser test requires separate evidence. |
| E-CHAT-IMAGE | `046ea05`, [PR #218](https://github.com/isuru6106/GigzLK/pull/218), merge `4cff68b` | [Image milestone CI](https://github.com/isuru6106/GigzLK/actions/runs/47488446250/job/145575424795) succeeded. The same packaging/smoke is also included in E-CHAT. |
| E-OPS | `fa6a38b`, [PR #243](https://github.com/isuru6106/GigzLK/pull/243), merge `30fdc90` | [Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/47618104987/job/145982790011) succeeded: full Maven verify against PostgreSQL, including HTTP denial and current adapter/unit/repository tests. |
| E-REAL | `fa6a38b`, [PR #243](https://github.com/isuru6106/GigzLK/pull/243) | [Real-authority rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/47618104889/job/145982789752) succeeded: Java → real Auth/Contract HTTP and session/replay persistence. Temporary trust, accepted offers, inbound policy and schedule repository are fixtures. |
| Earlier Operations client/rehearsal delivery | [#240](https://github.com/isuru6106/GigzLK/pull/240), merge `2d61657`; [#242](https://github.com/isuru6106/GigzLK/pull/242), merge `16c5040` | Merge/check metadata verified; [#240 CI](https://github.com/isuru6106/GigzLK/actions/runs/47614232144/job/145970596376), [#242 Operations](https://github.com/isuru6106/GigzLK/actions/runs/47616367130/job/145977297050), [#242 rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/47616367136/job/145977296907) succeeded. |
| Upstream dependencies, not Member 3 implementation credit | Member 2 [#227](https://github.com/isuru6106/GigzLK/pull/227), [#228](https://github.com/isuru6106/GigzLK/pull/228), [#229](https://github.com/isuru6106/GigzLK/pull/229), [#230](https://github.com/isuru6106/GigzLK/pull/230) are in fetched main | Accepted Contract lookup and Operations-only Auth permission are foundations. The cross-service authority document is a proposal; review, production registration and live resource/lifecycle policy remain distinct gates. |

Earlier foundation PR links in the domain sections are matched to the fetched
main merge history, not invented from test counts. Formal required reviews,
protected-branch rules and all operational environments were not audited.
Standalone broker/process/browser/optional-fixture executions are **Needs
verification** unless a current scoped result is attached. Third-party scope,
infrastructure availability and a proposal file do not establish integration.

The earlier audit found no tracked Member 3 Reviews/reputation/emergency service
implementation or product `apps/` frontend. Payment/Notification/Operations
Dockerfiles are now implemented under DEL-03. These scoped findings make no
claim about another member's unshared branch or external environment.

## Maintenance

Update this checklist in **every relevant feature PR**: select stable IDs,
record source/PR/CI links and the test boundary, update scoped checkboxes and
each affected delivery-gate cell, and retain unresolved dependencies with owners.
Verify merge and local-main ancestry separately. Never close a live milestone
because its proposal or isolated foundation merged. After delivery, select the
next unblocked milestone from the ordered priorities; do not create a competing
checklist. Revise scope/acceptance only through explicit team review.

## Repository evidence links

[pay-repo]: ../../services/payment/src/payments/payment.repository.ts
[pay-tests]: ../../services/payment/test/payment.repository.integration-spec.ts
[pay-release]: ../../services/payment/src/payments/payment-release.service.ts
[pay-approval]: ../../services/payment/src/payments/payment-approval.service.ts
[pay-controller]: ../../services/payment/src/payments/payment.controller.ts
[pay-read]: ../../services/payment/src/payments/payment-read.service.ts
[pay-http]: ../../services/payment/test/
[pay-payout]: ../../services/payment/src/payments/simulated-payout.service.ts
[pay-outbox]: ../../services/payment/src/outbox/outbox.worker.ts
[pay-kafka]: ../../services/payment/src/outbox/kafka-event.publisher.ts
[pay-broker-test]: ../../services/payment/test/outbox.kafka.integration-spec.ts
[pay-outbox-doc]: ../deployment/payment-outbox-local.md
[pay-access]: ../../services/payment/src/payments/payment-access.clients.ts
[payment-api]: ../api/payment-v1.md
[cross-authority]: ../api/dispute-cross-service-authority-v1.md
[pay-demo-doc]: ../deployment/payment-demo-local.md
[pay-response]: ../../services/payment/src/payments/payment-response.ts
[payment-schema]: ../../services/payment/prisma/schema.prisma
[dispute-payment]: ../api/dispute-payment-coordination-v1.md
[commission]: ../../services/payment/src/payments/commission.ts
[commission-tests]: ../../services/payment/src/payments/commission.spec.ts
[ledger]: ../../services/payment/src/ledger/ledger.ts
[ledger-protection]: ../../services/payment/prisma/migrations/20261123080000_protect_release_ledger/migration.sql
[ledger-validation]: ../../services/payment/prisma/migrations/20261123090000_validate_release_journal/migration.sql
[not-repo]: ../../services/notification/src/email-verification/verification-notification.repository.ts
[not-crypto]: ../../services/notification/src/email-verification/verification-payload.crypto.ts
[not-tests]: ../../services/notification/test/verification-notification.repository.integration-spec.ts
[not-api]: ../api/notification-email-verification-v1.md
[not-worker]: ../../services/notification/src/email-verification/verification-delivery.worker.ts
[not-delivery]: ../../services/notification/src/email-verification/verification-delivery.ts
[not-delivery-tests]: ../../services/notification/test/verification-delivery.repository.integration-spec.ts
[not-worker-doc]: ../deployment/notification-worker-local.md
[not-process]: ../../services/notification/test/worker-process-smoke.cjs
[not-main]: ../../services/notification/src/email-verification/main.ts
[not-controller]: ../../services/notification/src/email-verification/notification-internal.controller.ts
[not-auth]: ../../services/notification/src/email-verification/notification-service-auth.ts
[not-module-test]: ../../services/notification/test/notification-internal-module.e2e-spec.ts
[not-config]: ../../services/notification/src/email-verification/notification-internal.config.ts
[dispute-events]: ../events/dispute-events-v1.md
[reminder-api]: ../api/schedule-reminder-delivery-handoff-v1.md
[chat-core]: ../../services/chat/src/chat.ts
[chat-http]: ../../services/chat/src/chat-http.module.ts
[chat-tests]: ../../services/chat/test/chat.cjs
[chat-doc]: ../../services/chat/README.md
[chat-browser]: ../../services/chat/demo/client.js
[chat-browser-test]: ../../services/chat/test/browser-ui.cjs
[chat-ci]: ../../.github/workflows/chat-service.yml
[chat-container-test]: ../../services/chat/test/container-smoke.ps1
[chat-demo-tests]: ../../services/chat/test/browser-demo.cjs
[chat-image]: ../../services/chat/Dockerfile
[schedule-entity]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/WorkSchedule.java
[ops-migrations]: ../../services/operations/src/main/resources/db/migration/
[schedule-repo-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/WorkScheduleRepositoryTests.java
[schedule-command]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/CreateScheduleCommand.java
[schedule-fingerprint]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleCreationFingerprint.java
[schedule-create]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleCreationService.java
[schedule-create-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/ScheduleCreationServiceTests.java
[schedule-app]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleApplicationService.java
[schedule-auth]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleAuthorization.java
[schedule-lock-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/ScheduleAuthorizationLockTests.java
[ops-authority]: ../../services/operations/src/main/java/lk/gigzlk/operations/authority/
[principal-scope]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/SchedulePrincipalScope.java
[rehearsal-doc]: ../deployment/operations-authority-rehearsal.md
[reschedule]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleReschedulingService.java
[cancel]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleCancellationService.java
[revision-api]: ../api/scheduling-assignment-revisions-v1.md
[schedule-list]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleReadService.java
[read-adapter]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/RequestBoundScheduleReadAuthorization.java
[read-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/RequestBoundScheduleReadAuthorizationTests.java
[reminders]: ../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ScheduleReminderService.java
[reminder-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/ScheduleReminderTests.java
[ops-doc]: ../../services/operations/README.md
[work-service]: ../../services/operations/src/main/java/lk/gigzlk/operations/completion/WorkCompletionService.java
[work-record]: ../../services/operations/src/main/java/lk/gigzlk/operations/completion/WorkSubmission.java
[work-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/completion/WorkCompletionServiceTests.java
[approved-service]: ../../services/operations/src/main/java/lk/gigzlk/operations/completion/ApprovedCompletionService.java
[approved-query]: ../../services/operations/src/main/java/lk/gigzlk/operations/completion/ApprovedCompletionQuery.java
[approved-result]: ../../services/operations/src/main/java/lk/gigzlk/operations/completion/ApprovedCompletion.java
[completion-runner]: ../../infrastructure/member3/completion-payment-rehearsal.ps1
[attendance]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceService.java
[attendance-history]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceHistoryService.java
[attendance-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceServiceTests.java
[attendance-api]: ../api/attendance-evidence-v1.md
[attendance-evidence]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceEvidenceCommand.java
[attendance-timing]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceTiming.java
[attendance-timing-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceTimingTests.java
[attendance-outbox]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceOutboxWorker.java
[attendance-transport]: ../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceEventTransport.java
[attendance-outbox-tests]: ../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceOutboxPublicationTests.java
[payment-ci]: ../../.github/workflows/payment-service.yml
[notification-ci]: ../../.github/workflows/notification-service.yml
[ops-ci]: ../../.github/workflows/operations-service.yml
[real-ci]: ../../.github/workflows/operations-authority-rehearsal.yml
[local-doc]: ../deployment/local-development.md
[payment-image]: ../../services/payment/Dockerfile
[notification-image]: ../../services/notification/Dockerfile
[operations-image]: ../../services/operations/Dockerfile
[containers-doc]: ../deployment/member3-service-containers.md
[containers-smoke]: ../../infrastructure/member3/service-containers-smoke.cjs
