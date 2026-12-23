# Member 3 progress and evidence record

Updated December 23, 2026. Exact backend tracking scope: **Payment/PayHere/Ledger, Notification, Chat, Operations and Reviews**. The [primary checklist](member3-remaining-tasks.md)
is the only counted work queue. This record has no duplicate milestone checkboxes,
parallel totals or effort-based completion percentage.

## Step 2.3 Chat redaction relay readiness - review candidate

Baseline `77367ce` after merged #372; branch `fix/member3-chat-redaction-relay`.
[Readiness and remaining approval gates](../deployment/member3-chat-redaction-relay-readiness-v1.md).
Publication waits now time out with rollback/cancellation, and late callbacks
cannot settle durable custody. A separate reference-only Redis event requires
positive node acknowledgements and default-denying relay readiness. Recipients
receive only validated current tombstones after fresh identity/history checks.
Raw SQL/provider failures become fixed errors without payload logging.

Executed:30 core tests (including PostgreSQL),20 Socket.IO/runtime tests,1 browser
host test and the two-party rehearsal passed. Build/typecheck/lint/syntax checks
passed. Tests include OFF/malformed flags before SQL, late completion, concurrent
out-of-order work, duplicate tombstones, settlement rollback, unredacted projection
denial, missing-ack timeout and flag revocation during authority/recipient waits.
These use owned PostgreSQL/Redis and synthetic authority, not live provider
acceptance. `CHAT_REDACTION_RELAY_ENABLED=false` and all other protected defaults
remain unchanged. P3-CHT-01/02 remain unchecked; all 46 IDs/checkbox states and
33/13 completed/remaining counts are unchanged. CI/review/merge are not inferred
from local verification. Joint policy, pool/timeout, all-node rollout and real
Auth/Contract/publication-adapter acceptance remain prerequisites.

## Step 2.2 Notification boundary - merged #372

Baseline `8f338ff` after merged #371; branch `fix/member3-notification-boundary`.
[Boundary and acceptance limits](../api/member3-notification-boundary-v1.md).
The worker bounds provider waits at ten seconds and treats timeout, exceptions,
malformed responses and late outcomes as uncertain, without automatic resend.
SMTP acknowledgement binds the intended recipient and records only a locally
generated opaque Message-ID. No raw provider payload/error is added to logs.
Existing encrypted purpose-specific emails, retry limits and fail-closed runtime
gates remain in place.

Executed:150 unit,27 HTTP and54 PostgreSQL tests passed; simulation-worker and
abrupt-exit inbox-recovery process smokes passed. Build/typecheck/non-mutating
lint/syntax passed. PostgreSQL covers concurrent worker/replay suppression, all
five attempts and transaction rollback after acceptance. SMTP uses a loopback
fixture only; no real provider, shared Mailpit or live Kafka integration was
exercised. P3-NOT-01/02/03 and all 46 IDs/checkbox states remain unchanged.
CI/review/merge and live acceptance are not claimed by these local test results.
The inherited Notification runtime audit initially failed on Prisma's `mysql2`;
a Notification-only `3.25.0` pin fixes the advisory. The final audit reports zero
vulnerabilities; Payment's dependency overrides are unchanged.

## PayHere webhook final-write verification - merged #371

Baseline `4fe01f45491157968c895ab8a2b2cdba38ac3daf`, after #365?#370; branch
`fix/member3-payhere-webhook-verification`. [Exact change and acceptance limits](../../services/payment/PAYHERE.md#webhook-final-write-authorization-verification--december-22-2026).
The final attempt UPDATE now rechecks configuration/proof/callback registration
inside the transaction before commit. Three deterministic real-PostgreSQL barriers
reproduced committed effects on the pre-fix build, then passed with full rollback
after the correction. Same-order retries recover exactly once. Existing provider
signature/record binding, replay/order/rollback coverage remains in force; HTTP
errors conceal sensitive fixture details. Live funding and business authority
still deny. No merchant credentials or public callback route were installed.

This historical verification was scoped to Payment. Notification boundary work
is recorded separately above; Chat relay acceptance remains a follow-up with the
relay default false.
All46 IDs/checkbox states and33 checked foundations remain unchanged.

Executed:154 unit,55 HTTP,31 focused PayHere PostgreSQL cases passed. Broader
persistence passed138 cases across six suites using isolated fixture runs; the
outbox suite required its own empty schema and passed8 after the initial combined
run correctly refused nonempty state. Build/typecheck/lint/syntax/diff checks
passed. No local Kafka broker or real PayHere integration was exercised.

## SEND authorization consolidation - review candidate

Baseline `13b453b98f79b668ca035a22cbfae9924672dc11`; branch
`perf/member3-chat-send-authorization`. [Boundary design and measurements](../deployment/member3-chat-send-authorization-v1.md).
A full fresh local action check replaces duplicate nested traversals; legacy
adapters retain their existing path. No mutable session/resource/grant result is
cached across waits. Seven fresh SEND checks cover metadata lookup, row locking,
pre-mutation, pre-commit, post-commit read, projection disclosure and final ACK.
Only immutable admitted account/service identity is reused. Recipient fanout starts
after ACK and independently revalidates every recipient.

Reported baseline61/122/~2888/3976 (BFF/custody/SQL/control reads) versus measured
TLS fixture7/14/337/448. Single ACK1002ms; concurrent ACKs2038/2338ms; revoked SEND
denied in8ms with no message. Native Auth/Contract are fixture providers; real BFF
custody/SQL/Redis and certificate-verified TLS are exercised. Sanitized baseline
reports were not found in this process temporary locations; baseline figures are
explicitly user-reported. No browser timeout, production default or live process
was changed. All46 checklist states and33 checked foundations remain unchanged.

Verification:25 core/config/PostgreSQL,16 Socket.IO/runtime,14 restricted-role
entries,7 packaged-startup entries and9 TLS performance/security entries passed.
The latter three suites include one parent each. One-connection concurrency,
substituted identity, shortened session expiry after IO, pre-insert/pre-commit
withdrawal, pre-ACK denial and recipient withdrawal all passed. Build/typecheck/lint
and git diff --check passed. Browser and service timeouts were not raised.
Post-ACK two-recipient work was separately recorded as12/24/552/768.

## Chat executable local attachment - review candidate

Baseline `f893093` after merged #357; branch `feat/member3-chat-local-startup`.
[Startup contract and verification boundary](../deployment/member3-chat-local-startup-v1.md).
The normal executable now attaches an explicitly configured local host module,
checks the restricted runtime LOGIN, and uses its gateway and GET-history authority
with the existing Redis adapter. Missing/invalid bindings retain denying authority.
The BFF custody handle is preserved separately from the local admission handle,
so #355 session revalidation receives its original confirmed context. Production
defaults, redaction relay and JOB_FILTER_NOT_AVAILABLE remain unchanged.

The packaged-process fixture executes actual #355 encrypted custody, cookie-pair
confirmation and current-session resolution with #352/#356 restricted LOGINs.
Native Auth/admission and Contract providers are explicit fixture doubles; no joint
live receiver/TLS/provider acceptance is claimed. Real-BFF sends measured5828?8134ms
and needed a15-second test-client acknowledgement budget; service authorization
deadlines were not changed. Performance/client-budget review remains pending.
All46 checklist items and33 checked foundations remain unchanged.

Verification on December20,2026:24 Chat core/config/PostgreSQL tests,16
Socket.IO/runtime tests,8 restricted-role entries and7 packaged-startup entries
passed. The latter two suites include one parent entry each. Build, typecheck,
lint and git diff --check passed. The new packaged client initially timed out
at4 seconds; its15-second test-only acknowledgement wait passed without changing
service deadlines. Shared services, production defaults and credentials were
not changed; only owned PostgreSQL/Redis fixtures were used.

## PR #353 audit corrections

The Notification insert now binds explicit offset-bearing ISO instants directly
to its timestamptz columns, without AT TIME ZONE conversion. The returned expiry
uses epoch milliseconds so raw-adapter timestamp decoding cannot shift it.
A real repository transaction sets Asia/Colombo and asserts exact stored expiry,
sendBefore (expiry minus two minutes), retention deadline and response expiry.
This regression failed against72e12e3 and passed after correction.

Chat reads the exact action grant again after its final assignment/session waits,
checking current expiry, revocation, parties, accepted revision and grant revision
before returning authority. Four deterministic regressions withhold assignment or
session resolution after the initial SEND grant read, then revoke or expire SEND
during the post-lock domain check. All four attempted one INSERT before the fix;
after the fix all deny with zero INSERT attempts and zero added messages.
Runtime defaults, relay=false, missing resolver denial and checklist totals remain
unchanged. Verification on December19,2026: Notification140 unit,27 HTTP,33
PostgreSQL,4 restricted-role Node test entries and worker-process smoke passed.
Chat20 core/config,16 Socket.IO/runtime and8 restricted-role Node test entries
passed; the role suites include one parent entry each. Both build/typecheck/lint,
local Markdown links and git diff --check passed. Tests use owned disposable
PostgreSQL/Redis; no shared infrastructure or live identity acceptance is claimed.

## Local accepting host bindings - review candidate

Baseline `0bfaa45ccf5bc95e75ab00fd63c5a3e6eccd66ae` (merged #352), branch
`feat/member3-local-accepting-bindings`, extending #349.
[Exact local provisioning, configuration and remaining owner decisions](../deployment/member3-local-accepting-bindings-v1.md).

Notification API inserts name only allowed metadata columns; database defaults own
protected state. Raw PostgreSQL serialization/unique retries preserve original
idempotency. API cancellation changes only intent/update time and removes queued
payload; worker recovery owns terminal cancellation and claim transitions.
The unchanged #352 packet was exercised with actual restricted LOGINs in a new
disposable cluster. Separate local authorizer connections verify registered service
proof, durable replay and current DB operation grants; no seed authority or role
changes are installed by application startup.

Chat local factories require independent cookie/Auth/assignment resolvers plus
read-only registry grants. Admitted account/service/session and registry revision
remain pinned; exact SEND/party/accepted-contract checks remain current. Assignment
revision and acceptedContractRevision are distinct. Missing Member 1/2 resolvers
still deny; tests use synthetic resolver ports and real restricted PostgreSQL roles.
Relay stays false, and no browser custody, live Auth acceptance, shared Mailpit
delivery or production activation is claimed. Notification normal SMTP/TLS and
HTTPS link policy are unchanged. All46 checklist IDs/counts remain unchanged.

Executed December19,2026: Notification140 unit,27 HTTP,32 PostgreSQL tests
and standalone simulation worker-process smoke passed. Chat20 core/config and16
Socket.IO/runtime tests passed with owned PostgreSQL/Redis fixtures. New restricted
LOGIN conformance suites passed three scenarios per service (four Node test entries
each, including their parent); Notification includes short-grant expiry under an
explicit Asia/Colombo database timezone. Build/typecheck/lint and local-link/diff
checks passed. One parallel Chat run hit the existing15-second packaged-startup
wait; the standalone full rerun passed without changing deadlines or assertions.
An earlier PostgreSQL run refused nonempty disposable fixture data; only earlier
synthetic test rows were cleaned before its passing rerun. No shared data changed.
Hosted CI and joint Auth/browser/Mailpit acceptance are not claimed here.

## PR #349 relay gate revocation correction

Rebased onto main `02c04b7` (merged #348), without conflicts. The Chat relay
rechecks CHAT_REDACTION_RELAY_ENABLED after awaited publication authority and again
immediately before invalidation. Gate revocation throws before local/cross-node
publication; transaction rollback preserves the original pending handoff.

A deterministic PostgreSQL regression holds the publication-authority callback,
disables the flag, releases the callback and asserts zero invalidation calls plus
a retained row with published_at NULL. It fails against the pre-fix build on the
zero-invalidation assertion. No timing sleeps or relaxed assertions are used.
Affected verification passed: Chat17 core/domain/composition and16 Socket.IO/runtime
tests, build, typecheck, lint, progress-link validation and git diff --check.
Notification suites were not rerun: no Notification source changed. No live Auth/
provider, production gate or shared infrastructure change.

## Phase 3 Notification and Chat host composition - review candidate

Baseline main `0b4f8a2f60ae1844d9fba5ae8e576d192cdceb25`, branch
`feat/member3-phase3-accepting`, isolated worktree
`.worktrees/member3-phase3-accepting`. User confirmed no additional live cookie/
Chat registration contracts; missing authority remains denied. This implements
opt-in accepting host composition, not activation of real browser/Auth adapters.
[Exact configuration, ports, dependencies and limitations](../deployment/member3-phase3-accepting-composition-v1.md).

Notification accepts separately installed service-proof/replay/current-operation
ports through the existing internal module. A bounded admission snapshot scopes
caller recovery; saved-action uncertainty retains original identity. Existing
verification/reset endpoints and isolated Mailpit runner remain reusable; no worker
or grant is enabled by the API flag. Chat cookie/session composition pins immutable
identity, rechecks current session/parties/exact action and preserves action checks
through socket/HTTP wrappers and row-lock revalidation. Recovery cookie authority
is HTTP GET-only; POST delegation/CSRF remains denied. Relay additionally requires
its own publication port/flag. Normal executables deny opt-in without installed ports;
production always denies. No new browser token/signing/custody protocol is invented.

All46 stable checklist IDs/states remain unchanged: live policy, registered identity,
credential custody, gateway/environment joint acceptance and deployment are not
complete. Root checkout, existing worktrees and stashes are preserved. Verification
results below distinguish real HTTP/PostgreSQL/Redis from synthetic authority.

Executed local verification,19 December2026: Notification136 unit,27 HTTP,
32 PostgreSQL tests and existing standalone simulation worker-process smoke passed.
Chat17 core/domain/composition and15 Socket.IO/runtime tests passed with real
PostgreSQL/Redis fixtures. Both services build/typecheck/lint passed. Accepting
identity adapters are explicitly synthetic test ports; no registered cryptographic
proof, live cookie custody or shared Mailpit delivery is claimed. The existing SMTP
unit suite still checks real loopback protocol delivery and production TLS gates.

Initial regressions exposed domain-error masking by the deadline wrapper and a
self-delivery/revocation test race; typed domain errors were preserved and the test
now synchronizes on actual self-delivery before revocation. Test lint/format findings
were corrected. Assertions, response classifications and deadlines were retained.
No shared database,grant,key,worker,gateway or production setting was changed.

## Notification reset and Mailpit readiness - published PR #345

Historical validation baseline: main `2df6e1a`, isolated branch/worktree
`feat/member3-reset-mailpit-readiness` / `.worktrees/member3-reset-mailpit-readiness`.
Committed and pushed as [PR #345](https://github.com/isuru6106/GigzLK/pull/345),
original published commit `e0b51e7830a01d118e937da674772f80851e9f89`.
Now rebased onto main `04f17aa` (merged #344); no runtime activation. [Reset contract](../api/notification-password-reset-v1.md) and
[Mailpit runner/configuration](../deployment/notification-worker-local.md).

Implemented reset-specific strict internal DTO/template, purpose-bound encrypted
custody/fingerprints, caller-scoped recovery/cancel, and an additive template-CHECK
migration. Generic recovery requires new explicit READ_NOTIFICATION and
CANCEL_NOTIFICATION grants; the existing service-auth port still denies. A separate
development-only Mailpit runner pins sink endpoints and requires synthetic
recipients plus a dedicated test schema. Normal SMTP TLS/credentials and all email
HTTPS-link checks remain. Chat example uses3015 alongside Marketplace3012; a new
relay-denial regression confirms no database access before default authority denial.

Historical validation run (before this rebase): Notification131 unit,27 HTTP,31 PostgreSQL tests and legacy
worker-process smoke passed. Chat11 core/persistence and14 Socket.IO/runtime tests
passed. Notification build/typecheck/full non-fixing lint and Chat build/typecheck/
lint passed. A real loopback SMTP fixture accepted the synthetic reset subject and
multipart bodies; factory tests cover pinned Mailpit host/port and production denial.
Prisma generation and all four Notification migrations passed on a new task-owned
PostgreSQL cluster; Redis and schemas were also isolated. Initial Prisma-cache
sandbox access, ES2023 typing, test lint and the old template-CHECK constraint were
corrected before green reruns; no applied migration or assertion was weakened.

Shared Mailpit, Docker, live Auth/browser issuance, actual registered service
assertions, target-environment restricted-role deployment and hosted CI were not
exercised. Production and automatic worker gates remain closed. All46 checklist
IDs/states and completion counts remain unchanged; this is isolated foundation
readiness, not accepted live delivery. Root edits/stashes/other worktrees preserved.

## Step C filters and Chat recovery - review candidate

Baseline `dea9b5b729cd2972f461ffcb99a7dbca0559476a` includes merged #336.
Worktree `.worktrees/marketplace-filters-and-chat-realtime`, branch
`feat/marketplace-filters-and-chat-realtime`. Root dirty main, stashes and existing
worktrees preserved. Nothing committed, pushed, opened as a PR, merged or deployed.

[Contract, implementation and owner dependencies](../api/member3-step-c-chat-recovery-v1.md):
Chat migration003 queues references atomically with retained tombstones and backfills
older evidence. The internal default-denying relay preserves custody on failure,
rechecks readiness after publication, and serializes competing batches. The existing
gateway reuses per-recipient authorized history and its Redis reference event.
Browser joins/rejoins/gaps request full bounded history through the existing BFF;
shared tombstones reject stale plaintext and pending-send identities are preserved.
No visual redesign, accepting Auth/socket adapter, automatic worker or policy grant.

Marketplace code/schema is unchanged. Existing protected pay/sort/cursor paths and
anonymous q/after/limit rejection remain; authoritative metadata and public/protected
composition are blocked by Member 2/4 decisions. The checklist denominator and live
acceptance status are unchanged; this is additional evidence for P1-CHT-04.

Local executed results (18 December 2026): **205 BFF/client**, **13 UI-contract**,
**29 admission UI**, **72 Marketplace PostgreSQL/HTTP**, **9 Marketplace runtime**,
**10 Chat PostgreSQL/domain/schema** and **14 Socket.IO/runtime** tests passed.
**12 Step C Chromium executions (desktop/mobile)** passed against an isolated
production frontend server; browser successes use labelled intercepted responses,
not live Auth. Frontend typecheck/lint/build and Chat build/typecheck/lint passed;
Marketplace build passed. Documentation links, stable checklist IDs and diff
whitespace checks passed. New PostgreSQL/Redis fixtures used loopback15493/16393.

Initial harness initdb argument/root npm working-directory errors were corrected.
An existing client assertion was updated from one to two required recovery signals
(join plus first sequence); no denial/tombstone assertion was removed. Frontend
BigInt target syntax and React lifecycle lint errors were fixed before the green
reruns. Docker/container execution, live Auth/Contract/cookie admission, real gateway,
real users/provider delivery and hosted CI were not run or accepted. Migration003
is included in the container fixture script but Docker execution is not claimed.
No commit/push/PR/merge/deploy occurred.


## Post-PR #332 merge reconciliation

Audited December 14, 2026 against fetched origin/main
`85b3105787be89b19b416391fc7995ceb35510ff`. GitHub confirms
[PR #332](https://github.com/isuru6106/GigzLK/pull/332) merged into main; its merge
is an ancestor of origin/main and local main was updated using fast-forward only.
Final PR source head: `2d1d7987b9075d111fa734ed9ad78cd755930c8d`.
Its five service source trees are identical to the audited merge. Source, migrations,
test cases, workflow coverage and final-head check results were inspected directly.
All **10 hosted checks across eight workflow runs succeeded**:

| Evidence | Verified successful hosted run |
| --- | --- |
| Payment reporting, exact parties, immutable release documents and denial regressions | [Payment CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389263) |
| SMTP adapter/strict configuration, loopback delivery and disabled-worker custody | [Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389124) |
| Read watermarks, retained redaction, principal isolation and packaged readiness | [Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389165) |
| Reminder operation custody/lease races, attendance timing and replacement arithmetic | [Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389032) |
| Private moderation, current retry permission, separate listing/summary grants and denial | [Reviews CI](https://github.com/isuru6106/GigzLK/actions/runs/49213389146) |
| Candidate-only Contract consumer compatibility (three jobs) | [Candidate matrix](https://github.com/isuru6106/GigzLK/actions/runs/49213389172) |
| Scoped non-production receiver rehearsal | [Authority rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/49213389071) |
| Container packaging/startup, not target-VPS deployment | [Container checks](https://github.com/isuru6106/GigzLK/actions/runs/49213389215) |

Independent review sign-off: **Needs verification**. Formal GitHub review records
on #332 were empty when inspected. Do not infer
independent review sign-off, accepted business policy, real provider interoperability
or production permission from successful CI or the merge. Synthetic authority,
private PUBLISHED projections and sandbox records retain their documented limits.

The [primary checklist](member3-remaining-tasks.md) now explicitly records the nine
newly merged technical foundations once each; all original IDs are preserved and
all live/deployment acceptance rows remain open. Only that checklist owns the
service totals and denominator comparison. Financial history/statements form one
read-reporting foundation; Reviews moderation writes and private read projections
are distinct foundations. Tests and the lease-race fix are evidence, not extra items.
No service source/configuration/tests or gates were edited for this docs audit,
and no application suite was rerun. Markdown validation is separate from the linked
implementation CI. The linked delivery plan and unsent team handoff were inspected:
they contain no competing checkbox inventory or stale completion totals and need
no ownership/scope changes.

## Verified repository checkpoint

Historical pre-#332 audit: origin/main `ee436a4fcceb22dcc4bfe5073035213a711d8b36` includes merged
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

Historical implementation-run evidence follows; the current merged/hosted state is recorded above.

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
production-policy acceptance. That implementation task pushed the follow-up without merging; PR #332 subsequently merged as verified above.
