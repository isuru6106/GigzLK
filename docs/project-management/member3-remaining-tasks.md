# Member 3 milestone checklist

Updated December 31, 2026. Exact backend ownership:
**Payment/PayHere/Ledger, Notification, Chat, Operations and Reviews.** This is the single Member 3 work queue;
[progress](member3-progress.md) records evidence without a second task count.

**Summary: 33 completed / 46 unique backend checklist items; 13 remaining.**

Denominator: every unique checkbox ID in this file, counted once and equally
weighted. An item is a bounded code foundation or a separate integration/deployment
acceptance package, not an equal amount of engineering effort. This is checklist
completion, not end-to-end production readiness. Tests, CI, PRs and dependencies
are supporting evidence, not extra items.

| Service | Completed | Remaining | Total | Checklist completion |
| --- | ---: | ---: | ---: | ---: |
| Payment/PayHere/Ledger | 8 | 4 | 12 | 66.7% |
| Notification | 5 | 3 | 8 | 62.5% |
| Chat | 6 | 2 | 8 | 75.0% |
| Operations | 10 | 2 | 12 | 83.3% |
| Reviews | 4 | 2 | 6 | 66.7% |
| **Total** | **33** | **13** | **46** | **71.7%** |

Pre-#332 baseline: **24/37 = 64.9%**. Updated inventory: **33/46 = 71.7%**.
The nine additions explicitly record #332 foundations previously absent as standalone
checkboxes: financial reporting (1), SMTP (1), Chat watermark/redaction (2),
Operations reminder/timing/replacement calculations (3), Reviews moderation/private
read projections (2). All original 37 IDs retain their identity; the original cohort
is still 24/37 because none of its 13 live/deployment packages is complete. This
denominator expansion is disclosed rather than treating nine foundations as nine
completed live gates. New code is not counted again in Phase 3.

## Current milestone and evidence boundary

Current isolated implementation milestone: durable Chat poison quarantine,
`feat/member3-chat-poison-quarantine`, baseline `f0ca76c` after merged #422.
[Optional migration, explicit invocation and synthetic policy evidence](../deployment/member3-chat-relay-recovery-signoff-v1.md#isolated-durable-quarantine-follow-up--not-activation)
record a terminal reference-only quarantine, three reservations, bounded backoff,
restart/uncertain-commit recovery and healthy-message progress. Normal startup and
legacy relay are unchanged; exclusive host cutover and live policy ratification
remain required. No activation, co-sign, target-environment or checklist package
is completed by this isolated foundation; all 46 IDs and 33/13 totals stay unchanged.

Previous documentation milestone: Chat relay recovery policy and activation
[joint sign-off pack](../deployment/member3-chat-relay-recovery-signoff-v1.md),
baseline `874c08f` after #420. Merged [#414](https://github.com/isuru6106/GigzLK/pull/414)
(`f559d6a`) supplies ten synthetic node-recovery/capacity drills, not live
multi-node staging/production acceptance. All Member 1/2/4 co-signs remain pending.
Poison containment is fail-closed; live quarantine/retry ratification, live authority,
pool sizing, topology inventory, monitoring and rollback drills remain open.
`CHAT_REDACTION_RELAY_ENABLED=false` remains unchanged; P3-CHT-01/02 stay unchecked.

Merged PayHere sandbox readiness [#420](https://github.com/isuru6106/GigzLK/pull/420)
(`874c08f`, feature `75c4253`):
[readiness checklist and callback drill plan](../deployment/member3-payhere-sandbox-readiness-v1.md)
records offline host binding/signature checks and original-callback recovery after
lost database acknowledgement. No real merchant interoperability or public tunnel
was tested. Private sandbox credentials, independent host bindings, external
Host/SNI enforcement and separately authorized real callback/tunnel verification
remain pending; P3-PAY-01 remains unchecked. No live funding authority is granted.

Merged synthetic Notification joint-recovery harness
[#418](https://github.com/isuru6106/GigzLK/pull/418) (`296c565`, feature `cab0783`),
baseline `f559d6a` after #414:
[Broker/provider fault-injection evidence](../api/member3-notification-boundary-v1.md#synthetic-joint-brokerprovider-recovery-harness)
uses real PostgreSQL and abrupt process exits with synthetic broker/provider and
recipient authority. No live SMTP/Kafka, producer schema, Inbox grant or provider
acceptance is installed. Missing/denied recovery never implies a replacement
request; uncertainty remains bound to the original identity. Actual verification
is recorded in the merged evidence document. All 46 IDs and 33/13 completion counts stay unchanged;
P3-NOT-01/02/03 require the existing cross-service and operational approvals.

Previous isolated Reviews sentiment/Inbox authority foundation:
`feat/member3-reviews-and-inbox-phase2`, baseline `cb18649` after #406.
[Candidate source/approval and durable withdrawal mechanics](../api/member3-review-sentiment-disclosure-v1.md#gated-foundation-implementation-not-ratification)
are implemented behind default-denying authority and unchanged HTTP security.
Member 4's field/language/withdrawal requirements remain proposals; no newer joint
ratification was supplied. [Inbox sign-offs](../api/member3-recipient-inbox-authority-signoffs-v1.md)
separate Member 2 resource/identity and producer policy from Member 4 broker
acceptance. No live provider, Inbox authority, ML source or protected gate opens.
All 46 IDs and 33/13 completion counts remain unchanged; fixture mechanics do not
complete P3-REV-02 or P3-NOT-01/02/03. Actual verification is recorded in the PR.

Previous Notification worker-capacity candidate:
`feat/member3-bound-notification-worker-inflight`, baseline `7151557` after #389.
[Bounded outstanding provider work](../api/member3-notification-boundary-v1.md#worker-capacity-hardening--december-28-2026)
reserves a worker before claiming, retains capacity for an unsettled timed-out
send, and releases capacity only on late settlement without rewriting uncertainty
or resending. Unit/PostgreSQL regressions cover concurrent entry, queued attempts
remaining zero, late resolve/reject and normal next-job recovery. This is isolated
per-worker hardening, not provider acceptance or a distributed rate limit.
Business-event/recipient authorities and live providers remain denied. Both
protected flags, all 46 IDs and 33/13 checked/unchecked counts remain unchanged;
P3-NOT-01/02/03 still require contract, provider and operational acceptance.

Previous Step 2.3 Chat relay readiness candidate: `fix/member3-chat-redaction-relay`,
baseline `77367ce` after #372. [Relay readiness and rollout gates](../deployment/member3-chat-redaction-relay-readiness-v1.md)
records bounded publication, default-denying acknowledged Redis custody and
tombstone-only projections with replay/timeout/flag-race regressions.
`CHAT_REDACTION_RELAY_ENABLED=false` remains unchanged. P3-CHT-01/02, all 46 IDs,
33 checked foundations and 13 unchecked packages remain unchanged; no activation
or live authority acceptance is claimed.

Previous Step 2.2 Notification boundary merged in [#372](https://github.com/isuru6106/GigzLK/pull/372): `fix/member3-notification-boundary`,
baseline `8f338ff` after #371. [Bounded delivery and hygiene evidence](../api/member3-notification-boundary-v1.md)
records the provider deadline/uncertainty boundary, exact recipient acknowledgement,
opaque SMTP correlation and retry/replay/rollback regressions. Verification is
isolated; provider/Kafka interoperability and P3-NOT-01/02/03 remain pending.
All 46 IDs, 33 checked foundations and 13 unchecked packages are unchanged.

Previous PayHere webhook verification merged in [#371](https://github.com/isuru6106/GigzLK/pull/371): `fix/member3-payhere-webhook-verification`,
baseline `4fe01f4` after #370. [Final-write transaction evidence](../../services/payment/PAYHERE.md#webhook-final-write-authorization-verification--december-22-2026)
adds pre-commit authority/config checks and real rollback/retry regressions.
No live/provider/deployment checkbox is newly completed. Chat relay readiness
is recorded above; relay enablement remains a separate pending approval.

Previous SEND optimization candidate: `perf/member3-chat-send-authorization`,
baseline `13b453b` after #360. [Fresh authorization and TLS latency evidence](../deployment/member3-chat-send-authorization-v1.md)
records consolidation without mutable decision caching,7 fresh checkpoints and
sub-five-second measured ACKs. Joint live-provider/performance acceptance stays
unchecked; no checklist ID or total changes.

Previous executable-startup candidate: `feat/member3-chat-local-startup`, baseline
`f893093` after #357. [Chat executable attachment](../deployment/member3-chat-local-startup-v1.md)
loads explicitly supplied #355 BFF/assignment ports under #352/#356 restricted
LOGINs. Missing/invalid bindings remain denied. Joint native Auth/Contract/TLS and
performance acceptance remain pending; totals and checkbox states are unchanged.

Previous review candidate: `feat/member3-local-accepting-bindings`, baseline
`0bfaa45` (merged #352), extending #349. [Explicit local bindings](../deployment/member3-local-accepting-bindings-v1.md)
align Notification API/worker column ownership and add separately provisioned
DB-backed producer/replay/action grants. Chat requires independent Member 1/2
cookie/session/assignment resolvers; absent resolvers still deny. Registry
provisioning, shared E2E and production acceptance remain pending. All46 IDs,
checkbox states and totals remain unchanged. PR #353 audit corrections preserve
absolute Notification deadlines and re-read Chat action grants after resolver
waits; deterministic regressions verify denial before message INSERT.


Latest uncommitted review candidate: Notification reset/Mailpit readiness on
`feat/member3-reset-mailpit-readiness`, baseline `2df6e1a`. Reset-specific encrypted
delivery, strict template/DTO and isolated runner are implemented/tested; the
[contract](../api/notification-password-reset-v1.md) records exact gates and
[progress](member3-progress.md) records results. No live/policy/deployment item
is newly checked, and no totals/IDs are added. Auth registration/browser handoff,
Mailpit environment acceptance and production delivery remain pending.


## Step C worktree checkpoint - 18 December 2026

Current review candidate: baseline `dea9b5b729cd2972f461ffcb99a7dbca0559476a`
(merged #336/#337/#338/#339/#340), branch
`feat/marketplace-filters-and-chat-realtime`. No commit/PR/delivery is claimed.
[Step C implementation and exact owner decisions](../api/member3-step-c-chat-recovery-v1.md)
extends P1-CHT-04 evidence with atomic reference-only redaction custody,
default-denying retry handoff, per-recipient Redis invalidation and bounded
full-history reconnect/gap recovery. The source below keeps its stable IDs and
counts: no live/policy/deployment checkbox is newly completed. Live handshake,
moderation grants, runtime relay attachment and gateway remain pending.
Marketplace category/location/shift taxonomy/population and public/protected
attachment remain Member 2/4 decisions; no Marketplace source/schema is changed.
Current verification evidence is recorded in [progress](member3-progress.md).

### Historical post-#332 audit

[PR #332](https://github.com/isuru6106/GigzLK/pull/332) is merged at
`85b3105787be89b19b416391fc7995ceb35510ff`, verified in fetched origin/main and
fast-forwarded local main. Its final source head is
`2d1d7987b9075d111fa734ed9ad78cd755930c8d`; all **10 hosted checks succeeded**.
The source trees at that head and the audited merge are identical. This docs-only
reconciliation is on `docs/sync-member3-post-pr332`; application tests were not rerun.

Nine newly explicit, non-overlapping code-foundation IDs are checked below. All
37 original IDs are preserved. Existing Phase 3 IDs continue to cover separate
live integration/policy/deployment acceptance, not the already counted foundation
implementation. Tests, the reminder race fix, CI runs and merge evidence are not
additional deliverables. See [source scope and limitations](../api/member3-remaining-backend-foundations-v1.md)
and [merge/CI audit](member3-progress.md#post-pr-332-merge-reconciliation).

All 13 Phase 3 rows remain unchecked. SMTP tests are not real recipient delivery;
release statements are not settlement/payout receipts; private projections are not
public/ML approval; reminder preparation/calculations are not authorized dispatch
or assignment confirmation. Independent review sign-off: **Needs verification** (no formal GitHub reviews
were recorded on #332). Merge and CI do not establish policy ratification or
production acceptance.
Frontend and other members' implementation remain outside this backend denominator.

## Phase 1 - completed listed isolated service foundations

### Payment/PayHere/Ledger

- [x] P1-PAY-01 - Protected-funds ledger and commission calculation: balanced release entries, integer rounding and immutable accounting are implemented. This is internal accounting, not a claim of legally regulated escrow. [Commission](../../services/payment/src/payments/commission.ts), [accounting contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-02 - Exact completion binding and locked approval/release: persist assignment/accepted Contract revision/submission revision/approval actor and time; recheck authority after locks. [Contract and PostgreSQL verification](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-03 - Independently owned holds: placement/removal retries, immutable bindings, multiple restrictions and release serialization are implemented; removal never grants release. [Payment service](../../services/payment/src/payments), [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266).
- [x] P1-PAY-04 - Refund reservations and balanced append-only reversal journals prevent over-refund and serialize against release; terminal recovery is persisted. [Movement implementation](../../services/payment/src/payments/money-movements.ts), [limits and tests](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-05 - Worker withdrawal reservations, bounded worker payout history and terminal restoration prevent overdraft; uncertain outcomes retain custody. Provider transfers remain disabled. [Movement contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-06 - PayHere sandbox checkout hash, durable attempt/order custody and notify_url IPN adapter with atomic sandbox receipts/journals are implemented. Executable OnePay integration is retired; historical evidence remains preserved. [PayHere contract](../../services/payment/PAYHERE.md), [adapter](../../services/payment/src/payhere/collection-http.ts), [#326](https://github.com/isuru6106/GigzLK/pull/326).
- [x] P1-PAY-07 - Gated financial reporting foundation: payment/assignment-scoped committed history and printable internal release statements use historical ledger amounts, bounded deterministic refund pagination, immutable document identity and current disclosure checks under synthetic authority. No collection/settlement/payout receipt or tax invoice is claimed. [Implementation](../../services/payment/src/payments/financial-history.ts), [PostgreSQL tests](../../services/payment/test/financial-history.integration-spec.ts), [HTTP denial tests](../../services/payment/test/financial-history.e2e-spec.ts), [#332 Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389263).

### Notification

- [x] P1-NOT-01 - Verification notification worker persists encrypted acceptance, leases, retry/uncertain-outcome recovery and retention boundaries. [Worker process regression](../../services/notification/test/worker-process-smoke.cjs), [service](../../services/notification/README.md). Real email delivery is not enabled.
- [x] P1-NOT-02 - Durable event intake deduplication, held work and conflict quarantine survive process restart; acknowledgement follows durable acceptance. [Inbox persistence](../../services/notification/test/notification-inbox.integration-spec.ts), [restart regression](../../services/notification/test/notification-inbox-process-smoke.cjs). This is not a live Kafka offset implementation.
- [x] P1-NOT-03 - Recipient inbox persistence and strict read/mark-read transports enforce scoped principal and operation bindings. [Persistence regression](../../services/notification/test/recipient-inbox.integration-spec.ts), [HTTP regression](../../services/notification/test/recipient-inbox.e2e-spec.ts).
- [x] P1-NOT-04 - Configurable verification SMTP adapter foundation: strict opt-in/TLS validation, escaped HTML/plain text, bounded sends and uncertain outcomes are implemented; disabled SMTP preserves queued encrypted work without claiming it. Verified with loopback SMTP and process fixtures. Real provider/business delivery is not accepted. [Adapter](../../services/notification/src/email-verification/smtp-delivery.ts), [adapter tests](../../services/notification/src/email-verification/smtp-delivery.spec.ts), [worker custody regression](../../services/notification/test/worker-process-smoke.cjs), [#332 Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389124).

### Chat

- [x] P1-CHT-01 - Persistent assignment-bound conversations/messages, stable send retry identity and cursor history are implemented and verified. [Core](../../services/chat/src/chat.ts), [migration](../../services/chat/migrations/001_chat.sql), [persistence tests](../../services/chat/test/chat.cjs).
- [x] P1-CHT-02 - Socket.IO and Redis multi-node transport, guarded join/send, authorized reference fanout and history recovery are implemented. [Socket gateway](../../services/chat/src/socket-gateway.ts), [transport tests](../../services/chat/test/socket.cjs), [successful Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436496).
- [x] P1-CHT-03 - Authenticated participant read-watermark foundation: conversation-bound targets, monotonic PostgreSQL updates and separate receipt grants reject foreign identity/targets and authority changes during lock waits. Runtime receipt authority remains denying. [Service](../../services/chat/src/chat.ts), [PostgreSQL/admission regressions](../../services/chat/test/read-moderation.cjs), [#332 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389165).
- [x] P1-CHT-04 - Retained redaction foundation: scoped moderation retries and append-only audit evidence mask subsequent history/send retries/socket re-fetches without destroying original content. Readiness verifies the new migration tables. Moderation transport/client invalidation and live policy remain pending. [Migration](../../services/chat/migrations/002_read_and_moderation.sql), [service and redaction tests](../../services/chat/test/read-moderation.cjs), [packaged runtime tests](../../services/chat/test/runtime-transport.cjs), [#332 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389165).

### Operations

- [x] P1-OPS-01 - Schedule persistence/create/reschedule/cancel/revision handling and worker-wide half-open interval coordination are implemented; overlap/adjacency/cancellation concurrency is verified. [Implementation contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md), [overlap tests](../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/WorkerOverlapTests.java).
- [x] P1-OPS-02 - Assignment-bound attendance check-in/out/history and isolated proof/timing/event foundations are implemented. [Attendance tests](../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceServiceTests.java), [service documentation](../../services/operations/README.md).
- [x] P1-OPS-03 - Work submission/approval evidence persistence and atomic retry/authorization foundations are implemented. [Completion tests](../../services/operations/src/test/java/lk/gigzlk/operations/completion/WorkCompletionServiceTests.java), [service documentation](../../services/operations/README.md). External financial acceptance is not supplied by this evidence alone.
- [x] P1-OPS-04 - Isolated emergency/replacement workflow, urgent offer intent, first-winner reservation and uncertain-outcome storage are implemented. [Replacement contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md), [workflow tests](../../services/operations/src/test/java/lk/gigzlk/operations/replacement/ReplacementWorkflowTests.java). Accepting live handoff remains a Phase 3 gate.
- [x] P1-OPS-05 - Durable reminder handoff-preparation foundation: immutable per-recipient operation identity survives concurrent retries, with fresh database-clock/exact claim and worker checks after locks/callbacks and in the guarded insert. Expiry/token changes deny and roll back with zero handoffs. No Notification submit/lookup/cancel or delivery is installed. [Preparation](../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ReminderHandoffPreparation.java), [real PostgreSQL regressions](../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/ScheduleReminderTests.java), [#332 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389032).
- [x] P1-OPS-06 - Attendance timing calculation foundation: explicit synthetic grace policies, trusted schedule revisions, injected clock and event/received-time handling evaluate late/early/missing observations without rewriting evidence or declaring penalties/no-shows. [Evaluator](../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceAssessment.java), [boundary/correction tests](../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceAssessmentTests.java), [#332 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389032).
- [x] P1-OPS-07 - Advisory replacement calculation foundation: verified incident labels, coordinate/radius validation, candidate-snapshot filters, deterministic distance ties and capped integer incentives are implemented. These do not supply live eligibility, Member 4 matching or Contract assignment authority. [Calculations](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementCalculations.java), [boundary/rounding tests](../../services/operations/src/test/java/lk/gigzlk/operations/replacement/ReplacementCalculationsTests.java), [#332 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389032).

### Reviews

- [x] P1-REV-01 - Java 21/Spring Boot, PostgreSQL/Flyway private persistence, minimal probes and strict completion projection are implemented and built. [Service](../../services/reviews/README.md), [projection](../../services/reviews/src/main/java/lk/gigzlk/reviews/CandidateCompletionProjection.java), [successful full Maven/persistence/runtime verification](https://github.com/isuru6106/GigzLK/actions/runs/49105436416): **31 tests**, including four projection tests. Test totals are evidence, not extra checklist items.
- [x] P1-REV-02 - Gated private moderation foundation: append-only versioned transition evidence, caller-scoped retries, concurrent expected-version fencing and current exact-transition checks are implemented under synthetic policy. No live moderation permission or accepted publication policy is installed. [Service](../../services/reviews/src/main/java/lk/gigzlk/reviews/PrivateReviewProjection.java), [migration](../../services/reviews/src/main/resources/db/migration/V3__private_review_moderation.sql), [concurrency/revocation tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/PrivateReviewProjectionTests.java), [#332 Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389146).
- [x] P1-REV-03 - Private read-projection foundation: separately granted bounded listing and rating/count summaries filter explicitly eligible PUBLISHED authoring policies; hiding removes contributions and zero reviews yield no invented average. PUBLISHED grants neither public visibility nor PRIVATE_ML_APPROVED access. [Projection](../../services/reviews/src/main/java/lk/gigzlk/reviews/PrivateReviewProjection.java), [projection tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/PrivateReviewProjectionTests.java), [runtime denial tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/ReviewsRuntimeTests.java), [#332 Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389146).

Operations Java builds/migrations and full Maven checks are supported by
[Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436587);
[container checks](https://github.com/isuru6106/GigzLK/actions/runs/49105436470)
verify packaging, not VPS deployment. These support the milestones above and are
not counted again as separate build, migration or testing milestones.

## Phase 2 - completed isolation and safety verification

### Payment/PayHere/Ledger

- [x] P2-PAY-01 - Idempotency conflicts, tampered callback fields, duplicate receipts, chargeback/reversal ordering, rollback and default-deny runtime behavior have regression verification. Sandbox journals never fund real Payment rows. [PayHere implementation and limitations](../../services/payment/PAYHERE.md), [successful #326 CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266). PayHere payment_id/environment are not authenticated by its documented checksum; no stronger guarantee is claimed.

### Notification

- [x] P2-NOT-01 - Candidate membership facts do not grant recipient/delivery permission; runtime/dispatch defaults deny and worker recovery is isolated. [Membership binding](../../services/notification/src/candidate-membership-context.ts), [candidate regression harness](../../infrastructure/member3/contract-read-consumers.cjs), [Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436502).

### Chat

- [x] P2-CHT-01 - Foreign/non-party accounts, changed principals, wrong assignment/revision and substituted participant bindings are rejected; candidate membership supplies context rather than room/message permission. [Membership client](../../services/chat/src/candidate-membership-context.ts), [consumer regression harness](../../infrastructure/member3/contract-read-consumers.cjs), [#324 candidate CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436509).
- [x] P2-CHT-02 - #327 packaged startup synchronizes on test-only CHAT_LISTENING after actual listen, then verifies live/ready health, HTTP denial, zero writes and socket rejection. [Runtime](../../services/chat/src/main.ts), [packaged test](../../services/chat/test/runtime-transport.cjs), [#327 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076075). No runtime gate is bypassed.

### Operations

- [x] P2-OPS-01 - Request-bound current identity/session/assignment policy, participant schedule-read concealment and post-wait/disclosure checks have isolated verification. [Authority implementation](../../services/operations/src/main/java/lk/gigzlk/operations/authority/ReviewedOperationsComposition.java), [schedule-read policy](../api/schedule-read-policy-v1.md), [real-receiver rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/49105436434). Synthetic inbound/action policy is not live permission.
- [x] P2-OPS-02 - Replacement submit/lookup remains explicitly unavailable where mutation/linkage contracts are unratified; READ_ASSIGNMENT/membership lookup never substitutes for replacement permission. [Denying transport](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementTransport.java), [reviewed boundary specification](../contracts/reviewed-non-prod-cross-service-v1.md).
- [x] P2-OPS-03 - #327 deterministically verifies the shared HTTP response-body deadline and cancellation with a package-private test transport; production retains the native no-redirect client, bounded body subscriber and timeout caps. [Transport](../../services/operations/src/main/java/lk/gigzlk/operations/authority/AuthorityHttp.java), [tests](../../services/operations/src/test/java/lk/gigzlk/operations/authority/AuthorityClientsTests.java), [#327 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076070).

### Reviews

- [x] P2-REV-01 - Private review/PRIVATE_ML_APPROVED disclosure remains denied without accepted policy; completion projections reject extra private fields. [Boundary tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/ReviewsRuntimeBoundaryTests.java), [projection tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java), [verification](https://github.com/isuru6106/GigzLK/actions/runs/49105436416). This completes denial/privacy verification, not accepted ratings, eligibility, moderation, public disclosure or ML authorization.

## Phase 3 - remaining implementation, VPS and production acceptance

### Payment/PayHere/Ledger

- [ ] P3-PAY-01 - Complete approved sandbox merchant/domain registration and actual provider interoperability tests, then separately approve PayHere Live credentials and HTTPS notify_url/return/cancel activation. Verify signature, acknowledgement/retry/order constraints and safe key/config changes; never put secrets in this tracker. Local adapter tests do not establish provider acceptance.
- [ ] P3-PAY-02 - Implement reviewed authoritative provider reconciliation and refund/payout dispatch with beneficiary ownership, limits/fees, durable lookup, original-operation custody and no-transfer failure proof. Agree post-release clawbacks, recognized commission reversals and residual-release policy. Obtain the appropriate evidence/requirements for invoices and collection/settlement/payout documents; P1-PAY-07 covers only the completed internal reporting foundation. Missing lookup never permits another transfer.
- [ ] P3-PAY-03 - Ratify exact completion/Contract bindings, current actor/service/action authority, freshness/revocation and mutation coordination; implement live adapters and joint lock-wait/denial/recovery tests before financial activation.
- [ ] P3-PAY-04 - Verify private container/port/database isolation, resource budgets, migrations, ledger backup/restore, monitoring and disabled-by-default outbox recovery on the target VPS with Member 4.

### Notification

- [ ] P3-NOT-01 - Ratify event vocabulary/envelope/topic access/retention, producer ownership, canonical fingerprint, bootstrap/version-gap and suppression accounting; implement actual Kafka custody/offset/replay integration and joint recovery tests.
- [ ] P3-NOT-02 - Ratify/install recipient/template authority and jointly verify actual provider delivery using the P1-NOT-04 SMTP foundation. Complete business intake/email handoff, retry/reconciliation policy, reminder submit/lookup/cancel and key rotation. SMTP code is counted only in P1-NOT-04; durable acceptance and local SMTP tests are not recipient delivery.
- [ ] P3-NOT-03 - Verify private port/container/database isolation, worker resource limits, secure provider configuration, monitoring and restart/backup recovery on the VPS; activate only approved inbox/consumer/worker profiles.

### Chat

- [ ] P3-CHT-01 - With the platform owner, configure and verify VPS Nginx WebSocket Upgrade/Connection forwarding, proxy timeout/origin behavior, replica connectivity and private Redis/network access. Deliver deployment configuration and actual target-environment handshake/reconnect evidence.
- [ ] P3-CHT-02 - Ratify and install current service/session/membership/action/lifecycle/disclosure authority with joint negative/recovery tests. Agree live receipt/moderation semantics and implement approved socket/client-cache invalidation, secure attachments and typing behavior. P1-CHT-03/04 count the isolated watermark/redaction code only; accepting traffic and production policy remain separate.

### Operations

- [ ] P3-OPS-01 - Set measured VPS JVM `-Xmx`/container memory budgets and distinct ports/container/network/database isolation; verify actual limits, probes, migrations and failure recovery on the target host. Local packaged tests do not complete this milestone.
- [ ] P3-OPS-02 - Ratify/install live identity/action/lifecycle, attendance evidence/grace/correction, completion binding and current replacement eligibility/offer/Contract handoff with post-wait authority and original-operation recovery. Complete Notification reminder submit/lookup/cancel, recipient/storage contracts, time-to-leave and secure evidence support. P1-OPS-05/06/07 count preparation and calculation code only; no dispatch or assignment authority is inferred.

### Reviews

- [ ] P3-REV-01 - Set measured VPS JVM `-Xmx`/container memory limits and verify separate ports/container/network/database ownership, probes, migrations and outage recovery on the target host.
- [ ] P3-REV-02 - Ratify and install completed-work eligibility/reference mapping, reviewer/reviewee direction, rating/text/duplicate/edit policy, permitted moderation transitions, current authority and disclosure audiences. Implement agreed public/reputation/badge/correction flows and live adapters; PRIVATE_ML_APPROVED needs a separate reviewed grant. P1-REV-02/03 count private technical write/read mechanisms only. Complete joint policy/privacy/recovery acceptance before activation.

## External dependencies and UI handoff - excluded from implementation totals

- Member 1 owns frontend/BFF screens for payments, inbox, Chat, scheduling/attendance/completion and Reviews; agree API schemas, authorization/error mapping and recovery UX. No UI checkbox is counted here.
- Member 2 owns Auth/User/Marketplace/Contract, caller registration, current session/assignment/participant facts and exact completion/replacement contracts. Successful lookup is not action permission.
- Member 4 owns Dispute implementation and platform/VPS/proxy infrastructure. Coordinate independently owned Payment restrictions, authorized evidence and Notification handoffs without counting their implementation here.
- PayHere merchant onboarding and provider evidence require the account owner; secrets remain private. Reviews policy ratification and PRIVATE_ML_APPROVED grants remain joint decisions.

## Ordered next priorities

1. P3-CHT-01/02: review the Chat recovery sign-off pack with Members 1/2/4, resolve poison/retry policy and live authority requirements, then obtain separate authorization for multi-node staging/rollback checks. Keep the relay flag false; fixture drills and merged docs do not authorize activation.
2. P3-PAY-01: finish private sandbox provisioning, reviewed host bindings and notify-only HTTPS ingress preflight before requesting a separately authorized tunnel drill; never treat #420 synthetic checks or sandbox receipts as live funding.
3. P3-OPS-02 and P3-PAY-03: ratify exact authority/completion/replacement boundaries with Member 2. Independent documentation and adapter tests may proceed without enabling dispatch.
4. P3-NOT-01/P3-NOT-02: finish producer/recipient policy and broker/provider operational acceptance; #418 synthetic joint recovery does not install RecipientInboxAuthority or approve live delivery.
5. Complete the five services' target-environment isolation checks with Member 4, Chat proxy verification and Reviews policy sign-off before activation.

## Delivery and maintenance rule

A checked code-foundation ID records its bounded implementation, meaningful tests,
scoped documentation, required CI, merged PR and local-main evidence. Required
independent review remains a delivery gate; mark it Needs verification until reviewer
evidence is linked, and never infer it or policy acceptance from a merge. Phase 3
IDs require their own reviewed contracts, live adapters, joint
tests and target-environment acceptance before checking them. Keep all evidence
under the relevant ID rather than counting testing, review or merges again.

Update this checklist in every relevant feature PR, attach exact evidence and
select the next unblocked ID after delivery. No other tracker owns a competing
count. Preserve prior evidence through Git history. This five-service backend queue supersedes the earlier three-service interpretation; Dispute and frontend implementation are excluded.
