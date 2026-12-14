# Member 3 milestone checklist

Updated December 14, 2026. Exact backend ownership:
**Payment/PayHere/Ledger, Notification, Chat, Operations and Reviews.** This is the single Member 3 work queue;
[progress](member3-progress.md) records evidence without a second task count.

**Summary: 24 completed / 37 unique backend deliverables.**

Each stable ID occurs once. The percentage is checked deliverables divided by all listed deliverables, equally weighted; it is not engineering effort or end-to-end production readiness. Tests, PRs, CI, documentation and external dependencies are evidence, not extra items. Checked Phase 1/2 foundations do not complete unchecked live acceptance.

| Service | Completed | Remaining | Total | Checklist completion |
| --- | ---: | ---: | ---: | ---: |
| Payment/PayHere/Ledger | 7 | 4 | 11 | 63.6% |
| Notification | 4 | 3 | 7 | 57.1% |
| Chat | 4 | 2 | 6 | 66.7% |
| Operations | 7 | 2 | 9 | 77.8% |
| Reviews | 2 | 2 | 4 | 50.0% |
| **Total** | **24** | **13** | **37** | **64.9%** |

## Current milestone and evidence boundary

Current work: isolated remaining backend foundations on
`feat/m3-remaining-backend-features`, based on fetched origin/main
`693d73a442a6d095bfe3ca50d3cbebdb336fb72d` (merged #329, including #324-#327).
See the [requested-ID mapping, implemented scope and open contracts](../api/member3-remaining-backend-foundations-v1.md)
and [actual local verification](member3-progress.md#remaining-backend-foundations-local-verification).
New code is pending PR review/CI/merge. It adds partial acceptance criteria under
existing Phase 3 IDs, not duplicate counted milestones or completed live delivery.
The 24/37 baseline count is therefore unchanged; this is not a claim that the new
feature PR or its remaining integrations have been delivered.

PR #332 follow-up: reminder preparation now revalidates database-clock expiry and
exact claim/assignment/worker binding after the row-lock wait, after recipient
callbacks and in the guarded insert. The regression/evidence update is recorded
in [progress](member3-progress.md#reminder-lease-race-follow-up-pr-332).
This isolated race fix does not complete P3-OPS-02 or enable reminder delivery.

Completed Phase 1/2 items mean isolated implementation or tested denial/privacy
boundaries. They do not mean accepted live identities, production policy, enabled
business dispatch or delivered frontend. Phase 3 remains open; frontend delivery is not counted. Existing default-deny
controls must remain until separately reviewed implementation and acceptance.

## Phase 1 - completed isolated service foundations

### Payment/PayHere/Ledger

- [x] P1-PAY-01 - Protected-funds ledger and commission calculation: balanced release entries, integer rounding and immutable accounting are implemented. This is internal accounting, not a claim of legally regulated escrow. [Commission](../../services/payment/src/payments/commission.ts), [accounting contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-02 - Exact completion binding and locked approval/release: persist assignment/accepted Contract revision/submission revision/approval actor and time; recheck authority after locks. [Contract and PostgreSQL verification](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-03 - Independently owned holds: placement/removal retries, immutable bindings, multiple restrictions and release serialization are implemented; removal never grants release. [Payment service](../../services/payment/src/payments), [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266).
- [x] P1-PAY-04 - Refund reservations and balanced append-only reversal journals prevent over-refund and serialize against release; terminal recovery is persisted. [Movement implementation](../../services/payment/src/payments/money-movements.ts), [limits and tests](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-05 - Worker withdrawal reservations, bounded worker payout history and terminal restoration prevent overdraft; uncertain outcomes retain custody. Provider transfers remain disabled. [Movement contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md).
- [x] P1-PAY-06 - PayHere sandbox checkout hash, durable attempt/order custody and notify_url IPN adapter with atomic sandbox receipts/journals are implemented. Executable OnePay integration is retired; historical evidence remains preserved. [PayHere contract](../../services/payment/PAYHERE.md), [adapter](../../services/payment/src/payhere/collection-http.ts), [#326](https://github.com/isuru6106/GigzLK/pull/326).

### Notification

- [x] P1-NOT-01 - Verification notification worker persists encrypted acceptance, leases, retry/uncertain-outcome recovery and retention boundaries. [Worker process regression](../../services/notification/test/worker-process-smoke.cjs), [service](../../services/notification/README.md). Real email delivery is not enabled.
- [x] P1-NOT-02 - Durable event intake deduplication, held work and conflict quarantine survive process restart; acknowledgement follows durable acceptance. [Inbox persistence](../../services/notification/test/notification-inbox.integration-spec.ts), [restart regression](../../services/notification/test/notification-inbox-process-smoke.cjs). This is not a live Kafka offset implementation.
- [x] P1-NOT-03 - Recipient inbox persistence and strict read/mark-read transports enforce scoped principal and operation bindings. [Persistence regression](../../services/notification/test/recipient-inbox.integration-spec.ts), [HTTP regression](../../services/notification/test/recipient-inbox.e2e-spec.ts).

### Chat

- [x] P1-CHT-01 - Persistent assignment-bound conversations/messages, stable send retry identity and cursor history are implemented and verified. [Core](../../services/chat/src/chat.ts), [migration](../../services/chat/migrations/001_chat.sql), [persistence tests](../../services/chat/test/chat.cjs).
- [x] P1-CHT-02 - Socket.IO and Redis multi-node transport, guarded join/send, authorized reference fanout and history recovery are implemented. [Socket gateway](../../services/chat/src/socket-gateway.ts), [transport tests](../../services/chat/test/socket.cjs), [successful Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436496).

### Operations

- [x] P1-OPS-01 - Schedule persistence/create/reschedule/cancel/revision handling and worker-wide half-open interval coordination are implemented; overlap/adjacency/cancellation concurrency is verified. [Implementation contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md), [overlap tests](../../services/operations/src/test/java/lk/gigzlk/operations/scheduling/WorkerOverlapTests.java).
- [x] P1-OPS-02 - Assignment-bound attendance check-in/out/history and isolated proof/timing/event foundations are implemented. [Attendance tests](../../services/operations/src/test/java/lk/gigzlk/operations/attendance/AttendanceServiceTests.java), [service documentation](../../services/operations/README.md).
- [x] P1-OPS-03 - Work submission/approval evidence persistence and atomic retry/authorization foundations are implemented. [Completion tests](../../services/operations/src/test/java/lk/gigzlk/operations/completion/WorkCompletionServiceTests.java), [service documentation](../../services/operations/README.md). External financial acceptance is not supplied by this evidence alone.
- [x] P1-OPS-04 - Isolated emergency/replacement workflow, urgent offer intent, first-winner reservation and uncertain-outcome storage are implemented. [Replacement contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md), [workflow tests](../../services/operations/src/test/java/lk/gigzlk/operations/replacement/ReplacementWorkflowTests.java). Accepting live handoff remains a Phase 3 gate.

### Reviews

- [x] P1-REV-01 - Java 21/Spring Boot, PostgreSQL/Flyway private persistence, minimal probes and strict completion projection are implemented and built. [Service](../../services/reviews/README.md), [projection](../../services/reviews/src/main/java/lk/gigzlk/reviews/CandidateCompletionProjection.java), [successful full Maven/persistence/runtime verification](https://github.com/isuru6106/GigzLK/actions/runs/49105436416): **31 tests**, including four projection tests. Test totals are evidence, not extra checklist items.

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
- [ ] P3-PAY-02 - Implement reviewed authoritative provider reconciliation and refund/payout dispatch with beneficiary ownership, limits/fees, durable lookup, original-operation custody and no-transfer failure proof. Missing lookup must not cause a new transfer. Agree post-release clawbacks, recognized commission reversals and residual-release policy before implementing those paths.
- [ ] P3-PAY-03 - Ratify exact completion/Contract bindings, current actor/service/action authority, freshness/revocation and mutation coordination; implement live adapters and joint lock-wait/denial/recovery tests before financial activation.
- [ ] P3-PAY-04 - Verify private container/port/database isolation, resource budgets, migrations, ledger backup/restore, monitoring and disabled-by-default outbox recovery on the target VPS with Member 4.

### Notification

- [ ] P3-NOT-01 - Ratify event vocabulary/envelope/topic access/retention, producer ownership, canonical fingerprint, bootstrap/version-gap and suppression accounting; implement actual Kafka custody/offset/replay integration and joint recovery tests.
- [ ] P3-NOT-02 - Implement approved recipient/template authority and actual delivery provider integration, retry limits, uncertain-outcome reconciliation, reminder lookup/cancellation and key rotation. Durable acceptance alone is not recipient delivery.
- [ ] P3-NOT-03 - Verify private port/container/database isolation, worker resource limits, secure provider configuration, monitoring and restart/backup recovery on the VPS; activate only approved inbox/consumer/worker profiles.

### Chat

- [ ] P3-CHT-01 - With the platform owner, configure and verify VPS Nginx WebSocket Upgrade/Connection forwarding, proxy timeout/origin behavior, replica connectivity and private Redis/network access. Deliver deployment configuration and actual target-environment handshake/reconnect evidence.
- [ ] P3-CHT-02 - Ratify and implement current service/session/membership/action/lifecycle/disclosure authority and joint negative/recovery tests before accepting traffic. Resolve the retained Chat capability requirements for secure attachments, read/typing behavior and moderation; do not infer them from working sockets or silently mark them delivered.

### Operations

- [ ] P3-OPS-01 - Set measured VPS JVM `-Xmx`/container memory budgets and distinct ports/container/network/database isolation; verify actual limits, probes, migrations and failure recovery on the target host. Local packaged tests do not complete this milestone.
- [ ] P3-OPS-02 - Ratify and implement live identity/action/lifecycle, attendance evidence/timing, completion binding and replacement offer/Contract handoff with post-wait/current authority and uncertain-outcome recovery. Retain reminder/time-to-leave and secure evidence requirements in this service's acceptance scope; finish owner/recipient/storage contracts and joint tests before activation.

### Reviews

- [ ] P3-REV-01 - Set measured VPS JVM `-Xmx`/container memory limits and verify separate ports/container/network/database ownership, probes, migrations and outage recovery on the target host.
- [ ] P3-REV-02 - Ratify and implement completion eligibility/reference mapping, reviewer/reviewee direction, rating/text/duplicate/edit/moderation/visibility and current authority. Resolve reputation/badge formulas and correction rules; PRIVATE_ML_APPROVED disclosure needs its own reviewed grant. Complete joint policy/privacy/recovery tests before production activation.

## External dependencies and UI handoff - excluded from implementation totals

- Member 1 owns frontend/BFF screens for payments, inbox, Chat, scheduling/attendance/completion and Reviews; agree API schemas, authorization/error mapping and recovery UX. No UI checkbox is counted here.
- Member 2 owns Auth/User/Marketplace/Contract, caller registration, current session/assignment/participant facts and exact completion/replacement contracts. Successful lookup is not action permission.
- Member 4 owns Dispute implementation and platform/VPS/proxy infrastructure. Coordinate independently owned Payment restrictions, authorized evidence and Notification handoffs without counting their implementation here.
- PayHere merchant onboarding and provider evidence require the account owner; secrets remain private. Reviews policy ratification and PRIVATE_ML_APPROVED grants remain joint decisions.

## Ordered next priorities

1. Review the current feature PR and its unresolved contracts; keep all Phase 3 acceptance boxes open until their full criteria and review/CI/merge evidence are satisfied.
2. P3-PAY-01: establish provider sandbox evidence before requesting Live activation; never treat sandbox receipts as live funding.
3. P3-OPS-02 and P3-PAY-03: ratify exact authority/completion/replacement boundaries with Member 2. Independent documentation and adapter tests may proceed without enabling dispatch.
4. P3-NOT-01/P3-NOT-02: finish event, recipient and provider recovery contracts.
5. Complete the five services' target-environment isolation checks with Member 4, Chat proxy verification and Reviews policy sign-off before activation.

## Delivery and maintenance rule

For each implementation milestone, require its implementation, meaningful tests,
service documentation, independent review/required CI, merged PR and authorized
local-main update. Record those as evidence under that same ID, not extra counted
checkboxes. Phase 1/2 results above are verified isolated foundations; Phase 3
acceptance stays unchecked. An isolated implementation PR is not production acceptance.

Update this checklist in every relevant feature PR, attach exact evidence and
select the next unblocked ID after delivery. No other tracker owns a competing
count. Preserve prior evidence through Git history. This five-service backend queue supersedes the earlier three-service interpretation; Dispute and frontend implementation are excluded.
