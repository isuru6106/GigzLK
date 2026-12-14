# Member 3 progress and evidence record

Updated December 14, 2026. Exact backend tracking scope: **Payment/PayHere/Ledger, Notification, Chat, Operations and Reviews**. The [primary checklist](member3-remaining-tasks.md)
is the only counted work queue. This record has no duplicate milestone checkboxes,
parallel totals or effort-based completion percentage.

## Verified repository checkpoint

Audited origin/main `ee436a4fcceb22dcc4bfe5073035213a711d8b36` includes merged
[#324](https://github.com/isuru6106/GigzLK/pull/324),
[#325](https://github.com/isuru6106/GigzLK/pull/325),
[#326](https://github.com/isuru6106/GigzLK/pull/326) and
[#327](https://github.com/isuru6106/GigzLK/pull/327). Merge metadata, ancestry,
source/tests and final source-head check results were inspected during PR #329's
reconciliation. Other services' successful jobs are not Member 3 delivery credit.
No application tests were rerun for the earlier PR #329 documentation cleanup; current feature verification is recorded below.

## Evidence by service

**Payment/PayHere/Ledger:** Internal protected accounting, commission, exact locked completion evidence, independently owned holds, refund reversals and worker withdrawal reservations/history are implemented as isolated foundations. [Movement contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md). #326 replaces executable OnePay with [PayHere sandbox checkout/IPN](../../services/payment/PAYHERE.md); historical OnePay custody is preserved. [Successful Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49117835266) supports implementation, not actual provider acceptance. Sandbox receipts never establish live funding. Provider reconciliation/transfer dispatch, live authority and PayHere Live/HTTPS activation remain open.

**Notification:** Verification worker retry/recovery, durable held event intake and recipient inbox read/mark-read persistence are implemented. [Service evidence and limitations](../../services/notification/README.md), [Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436502). Actual business Kafka consumption, approved recipient authority and real provider delivery remain pending. Durable acceptance is not recipient delivery.


**Chat:** PostgreSQL conversations/messages and retry/history persistence, guarded
Socket.IO/Redis multi-node transport, foreign-party/principal/resource isolation
and packaged startup health synchronization are implemented and verified as
isolated foundations. #327 retains test-only IPC after listening, health assertions,
zero-write HTTP denial and socket rejection. Evidence: [core tests](../../services/chat/test/chat.cjs),
[socket tests](../../services/chat/test/socket.cjs), [packaged tests](../../services/chat/test/runtime-transport.cjs),
[candidate regressions](../../infrastructure/member3/contract-read-consumers.cjs),
[successful #327 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076075).
These results do not install live membership/action policy or deliver a product UI.

**Operations:** Scheduling and worker-wide intervals, attendance, work completion
and isolated emergency/replacement coordination have persistence/concurrency
foundations. Live replacement submission/lookup deliberately remains unavailable.
#327's deterministic test verifies bounded response-body waiting/cancellation;
production native HTTP transport and limits remain intact. Evidence:
[service contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md),
[default-denying replacement transport](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementTransport.java),
[deadline implementation](../../services/operations/src/main/java/lk/gigzlk/operations/authority/AuthorityHttp.java),
[deadline tests](../../services/operations/src/test/java/lk/gigzlk/operations/authority/AuthorityClientsTests.java),
[successful #327 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076070).
Real identities, action/lifecycle policy, external handoff and frontend acceptance
remain separate work, not implied by a passing isolated transaction test.

**Reviews:** Separate Java 21/Spring Boot/PostgreSQL/Flyway private persistence,
probes and strict completion projection are verified. The full inspected Maven,
persistence and runtime job passed **31 tests**, including four projection tests.
Evidence: [Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436416),
[projection tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java),
[policy/private-ML denial tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/ReviewsRuntimeBoundaryTests.java).
PRIVATE_ML_APPROVED remains an unresolved disclosure grant; passing denial tests
is not permission to expose private text, publish reviews or update reputation.
The 31 test cases are evidence for existing milestones, not 31 completion items.

## Remaining delivery boundary

Phase 3 covers measured VPS JVM/container/port/proxy/Redis controls and actual
runtime authority, lifecycle, policy and recovery acceptance for these five
services. Outstanding agreed service capabilities remain within their respective
Phase 3 acceptance criteria rather than being silently discarded. Member 1 frontend handoff covers
connected Chat, Operations and Reviews product UIs with Member 1. Every remaining
checkbox and its stable ID lives only in the [primary checklist](member3-remaining-tasks.md).

Member 3 owns Payment and Notification implementation as well as their financial-status, completion, event and reminder handoffs.
Member 4 owns Dispute; only an authorized Operations evidence/status dependency
remains. Its backend suites, production policy and Admin resolution panel are not
Member 3 milestones. Auth/Contract and platform owners retain their own authority
and deployment responsibilities. No external service implementation is counted.

## PR #329 documentation checkpoint and maintenance

[PR #329](https://github.com/isuru6106/GigzLK/pull/329) consolidates duplicated
historical rows into one backend Phase 1-3 structure and removes legacy out-of-scope task
inventories. Earlier records remain available in Git history. The delivery-plan
and unsent team-message files now point to this primary queue instead of repeating
old dates, service ownership or implementation totals.

That documentation-only PR included no application source, configuration, tests, runtime/default-deny gate, credentials,
stashes or unrelated worktree changes. No live integration, provider
execution, production activation or merge is authorized by this documentation.
Update evidence in each relevant feature PR; keep counts only in the checklist.
## Remaining backend foundations: local verification

Worktree: `.worktrees/m3-remaining-backend-features`; branch:
`feat/m3-remaining-backend-features`. Baseline origin/main:
`693d73a442a6d095bfe3ca50d3cbebdb336fb72d`. The [scope and ID mapping](../api/member3-remaining-backend-foundations-v1.md)
distinguishes existing implementation, new isolated functionality and blocked work.
Older IDs for attachments, time-to-leave, reliability/badges and ML are not falsely
closed by implementing different capabilities under the same labels.

New isolated scope: explicit TLS SMTP verification adapter; stable internal release
statements and party-scoped financial history; private Reviews moderation/list and
summary projections; durable reminder operation preparation; explicit-policy attendance
and replacement calculations; authenticated Chat read watermarks, retained redaction
and immutable HTTP admission. Other services' source and authority are unchanged.

| Service | Current local verification |
| --- | --- |
| Payment | Build/typecheck/source+test lint, 154 unit and 54 HTTP tests; 134 real PostgreSQL tests across repository 25, outbox 8, holds 30, movements 39, PayHere 27 and financial reads 5. |
| Notification | Build/typecheck/source+test lint, 123 unit (including loopback SMTP) and 27 HTTP tests; 43 real PostgreSQL tests and both worker/inbox restart process checks, including disabled-SMTP custody preservation. |
| Operations | Java 21 Maven verify/package: 405 tests with real isolated PostgreSQL, including timing, distance/incentive, concurrent reminder identity and the three reminder lease/claim race regressions below. |
| Reviews | Java 21 Maven verify/package: 34 tests with isolated PostgreSQL, including saved-retry transition revocation, concurrent moderation and separate private text/summary grants. Live policy remains denied. |
| Chat | Build/typecheck/lint; 8 unit/persistence and 13 Socket.IO/runtime checks, sequential suite groups with isolated PostgreSQL schemas and loopback Redis. Packaged readiness also verifies the new tables and database-readiness recovery while liveness and business denial remain intact. |

Notification/Payment/Chat runtime dependency audits passed with zero reported
vulnerabilities. Native PostgreSQL uses a dedicated loopback-only cluster with
fresh test credentials, and SMTP uses only a loopback test server. The initial
Notification fixture used the Windows server timezone; rerunning with explicit UTC
matched CI and passed. An initial grouped Payment run encountered the outbox's
empty-fixture precondition; a later grouped process exceeded its runner deadline.
All six suites subsequently passed individually/sequentially without changing an
assertion or test timeout. One original immutable-ledger test also passed unchanged
on sequential rerun after an initial timeout.

Docker's read-only status probe stalled; no shared containers/volumes were changed.
Docker/container smoke and the broker-backed Kafka regression are not locally
verified in this run. Payment's hosted workflow still includes its actual Kafka
regression and now includes financial-history PostgreSQL coverage. Hosted CI,
independent review, merge and real provider sandbox execution are separate evidence;
none is invented here. No real email, payment, production activation or deployment
occurred. Phase 3 boxes remain open pending their full implementation/acceptance.

## Reminder lease race follow-up (PR #332)

Baseline feature head: `eb2d34f8ec6d141aa9211841eeb787d43e741daa`.
Reminder preparation now locks rows by durable identity, then freshly validates
`clock_timestamp()` against exact claim token/expiry, due/start bounds and the
pinned schedule/assignment/worker binding. Recipient callbacks are followed by
fresh validation; the insert repeats the full predicate in its own guarded
`INSERT ... SELECT`. The final in-transaction callback/check can also roll back
an inserted row. No existing operation identity is replaced on denial.

Real PostgreSQL regressions establish that:
- Transaction A holds the schedule/claim row locks without updating either tuple;
  Transaction B is observed waiting via `pg_blocking_pids`. A releases only after
  the database clock reaches the original lease expiry; B denies with zero handoffs.
- Expiry inside the post-lock recipient callback denies before handoff insertion.
- A callback that replaces the claim token causes denial, rolls back that token
  change and leaves zero handoff rows.

All three regressions failed against the original service, demonstrating the gap.
The fixed standalone `ScheduleReminderTests` run passed **18 tests**, and full
Operations Maven `verify` passed **405 tests**, with zero failures/errors/skips
and successful packaging. One earlier focused wrapper attempt timed out; the
standalone rerun and full run passed without relaxing any assertion or test timeout.
Other service results above retain their prior isolated verification scope and
were not rerun for this Operations-only fix.

The API foundation note and primary checklist describe these local validation
boundaries. Live reminder recipient/delivery authority and production default-deny
gates remain unchanged; P3-OPS-02 remains open. This is not live-integration or
production-policy acceptance. PR #332 is updated without merging.
