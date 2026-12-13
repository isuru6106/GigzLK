# Member 3 milestone checklist

Updated December 13, 2026. Current scope, per the owner's instruction:
**Chat, Operations and Reviews only.** This is the single Member 3 work queue;
[progress](member3-progress.md) records evidence without a second task count.

**Summary: 13 completed milestones / 22 unique milestones; 9 remaining.**
Each stable ID below occurs once. Test cases, migrations, PRs, CI jobs, evidence
links and cross-service dependencies are not additional milestones. This is an
unweighted milestone count, not a percentage of engineering effort or live delivery.

| Phase | Completed | Remaining | Total |
| --- | ---: | ---: | ---: |
| 1 - isolated service foundations | 7 | 0 | 7 |
| 2 - verified isolation and safety boundaries | 6 | 0 | 6 |
| 3 - VPS and approved runtime activation | 0 | 6 | 6 |
| 4 - connected frontend UI | 0 | 3 | 3 |
| **Total** | **13** | **9** | **22** |

| Service | Completed | Remaining | Total |
| --- | ---: | ---: | ---: |
| Chat | 4 | 3 | 7 |
| Operations | 7 | 3 | 10 |
| Reviews | 2 | 3 | 5 |

## Current milestone and evidence boundary

Documentation cleanup on `docs/update-member3-checklist`, updating
[PR #329](https://github.com/isuru6106/GigzLK/pull/329). Repository evidence baseline:
`eab3452e8012ecad09129cc91974a4db00e61957`, including merged
[#324](https://github.com/isuru6106/GigzLK/pull/324),
[#325](https://github.com/isuru6106/GigzLK/pull/325),
[#326](https://github.com/isuru6106/GigzLK/pull/326) and
[#327](https://github.com/isuru6106/GigzLK/pull/327).
Only relevant Chat/Operations/Reviews evidence contributes below. Other members'
merged work is not Member 3 implementation credit. Application tests were not
rerun for this documentation-only cleanup; linked results retain their actual scope.

Completed Phase 1/2 items mean isolated implementation or tested denial/privacy
boundaries. They do not mean accepted live identities, production policy, enabled
business dispatch or delivered frontend. Phase 3/4 remain open. Existing default-deny
controls must remain until separately reviewed implementation and acceptance.

## Phase 1 - completed isolated service foundations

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

### Chat

- [x] P2-CHT-01 - Foreign/non-party accounts, changed principals, wrong assignment/revision and substituted participant bindings are rejected; candidate membership supplies context rather than room/message permission. [Membership client](../../services/chat/src/candidate-membership-context.ts), [consumer regression harness](../../infrastructure/member3/contract-read-consumers.cjs), [#324 candidate CI](https://github.com/isuru6106/GigzLK/actions/runs/49105436509).
- [x] P2-CHT-02 - #327 packaged startup synchronizes on test-only CHAT_LISTENING after actual listen, then verifies live/ready health, HTTP denial, zero writes and socket rejection. [Runtime](../../services/chat/src/main.ts), [packaged test](../../services/chat/test/runtime-transport.cjs), [#327 Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076075). No runtime gate is bypassed.

### Operations

- [x] P2-OPS-01 - Request-bound current identity/session/assignment policy, participant schedule-read concealment and post-wait/disclosure checks have isolated verification. [Authority implementation](../../services/operations/src/main/java/lk/gigzlk/operations/authority/ReviewedOperationsComposition.java), [schedule-read policy](../api/schedule-read-policy-v1.md), [real-receiver rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/49105436434). Synthetic inbound/action policy is not live permission.
- [x] P2-OPS-02 - Replacement submit/lookup remains explicitly unavailable where mutation/linkage contracts are unratified; READ_ASSIGNMENT/membership lookup never substitutes for replacement permission. [Denying transport](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementTransport.java), [reviewed boundary specification](../contracts/reviewed-non-prod-cross-service-v1.md).
- [x] P2-OPS-03 - #327 deterministically verifies the shared HTTP response-body deadline and cancellation with a package-private test transport; production retains the native no-redirect client, bounded body subscriber and timeout caps. [Transport](../../services/operations/src/main/java/lk/gigzlk/operations/authority/AuthorityHttp.java), [tests](../../services/operations/src/test/java/lk/gigzlk/operations/authority/AuthorityClientsTests.java), [#327 Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49142076070).

### Reviews

- [x] P2-REV-01 - Private review/PRIVATE_ML_APPROVED disclosure remains denied without accepted policy; completion projections reject extra private fields. [Boundary tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/ReviewsRuntimeBoundaryTests.java), [projection tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java), [verification](https://github.com/isuru6106/GigzLK/actions/runs/49105436416). This completes denial/privacy verification, not accepted ratings, eligibility, moderation, public disclosure or ML authorization.

## Phase 3 - remaining VPS and production activation

### Chat

- [ ] P3-CHT-01 - With the platform owner, configure and verify VPS Nginx WebSocket Upgrade/Connection forwarding, proxy timeout/origin behavior, replica connectivity and private Redis/network access. Deliver deployment configuration and actual target-environment handshake/reconnect evidence.
- [ ] P3-CHT-02 - Ratify and implement current service/session/membership/action/lifecycle/disclosure authority and joint negative/recovery tests before accepting traffic. Resolve the retained Chat capability requirements for secure attachments, read/typing behavior and moderation; do not infer them from working sockets or silently mark them delivered.

### Operations

- [ ] P3-OPS-01 - Set measured VPS JVM `-Xmx`/container memory budgets and distinct ports/container/network/database isolation; verify actual limits, probes, migrations and failure recovery on the target host. Local packaged tests do not complete this milestone.
- [ ] P3-OPS-02 - Ratify and implement live identity/action/lifecycle, attendance evidence/timing, completion binding and replacement offer/Contract handoff with post-wait/current authority and uncertain-outcome recovery. Retain reminder/time-to-leave and secure evidence requirements in this service's acceptance scope; finish owner/recipient/storage contracts and joint tests before activation.

### Reviews

- [ ] P3-REV-01 - Set measured VPS JVM `-Xmx`/container memory limits and verify separate ports/container/network/database ownership, probes, migrations and outage recovery on the target host.
- [ ] P3-REV-02 - Ratify and implement completion eligibility/reference mapping, reviewer/reviewee direction, rating/text/duplicate/edit/moderation/visibility and current authority. Resolve reputation/badge formulas and correction rules; PRIVATE_ML_APPROVED disclosure needs its own reviewed grant. Complete joint policy/privacy/recovery tests before production activation.

## Phase 4 - remaining connected frontend UI

### Chat

- [ ] P4-CHT-01 - With Member 1, deliver the real-time Chat drawer/page using reviewed BFF/session/room authority, history/reconnect and accessible failure/recovery states; verify account isolation and the agreed attachment/read/typing/moderation experience. Existing backend transports and the isolated browser demo are not product UI acceptance.

### Operations

- [ ] P4-OPS-01 - With Member 1, deliver schedule/calendar and attendance UI plus the agreed submission/approval/replacement/reminder flows; verify worker/publisher permissions, evidence inputs, concealed errors and pending/recovery behavior end to end.

### Reviews

- [ ] P4-REV-01 - With Member 1, deliver eligible review submission/display and agreed moderation/reputation presentation only after accepted Phase 3 policy; verify reviewer/reviewee isolation, duplicate behavior, private disclosure and accessible errors. No public/private content switch is implied by UI completion.

## Cross-service dependencies - not Member 3 implementation tasks or counts

- Frontend/BFF owner: connect the three product UIs to reviewed current-session/error/recovery contracts.
- Auth/Contract owner: supply dedicated caller registrations, exact assignment/completion/party bindings and current action/lifecycle authority; a lookup supplies context only.
- Payment owner (outside this scope): accept exact Operations completion evidence and return agreed financial status; Member 3 does not implement funding, ledger, commission, refunds or payouts here.
- Notification owner (outside this scope): accept agreed Chat/Operations events and reminder/recipient handoffs; Member 3 does not implement inbox, email/push delivery or consumer dispatch here.
- Dispute owner (Member 4): agree authorized Operations evidence/status handoff where required; dispute persistence/security/production policy and Admin resolution UI are not Member 3 tasks.
- Platform owner: approve VPS/proxy/container/Redis configuration and service trust; no shared service is activated by checking a documentation item.

## Delivery and maintenance rule

For each implementation milestone, require its implementation, meaningful tests,
service documentation, independent review/required CI, merged PR and authorized
local-main update. Record those as evidence under that same ID, not extra counted
checkboxes. Phase 1/2 results above are verified isolated foundations; Phase 3/4
acceptance stays unchecked. This documentation PR is not a production acceptance.

Update this checklist in every relevant feature PR, attach exact evidence and
select the next unblocked ID after delivery. No other tracker owns a competing
count. Historical full-scope Payment/Notification/Dispute implementation records
remain available through Git history, not in the current Member 3 task inventory.