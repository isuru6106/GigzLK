# Member 3 progress and evidence record

Updated: December 13, 2026 (Asia/Colombo). Owner: Member 3.

The [existing milestone checklist](member3-remaining-tasks.md) is the **primary
work queue**. It contains stable IDs, actionable scope, dependencies, ordered
priorities and per-milestone delivery gates. This document records evidence and
limitations; it is not a second checklist.


## December 13: verified merged Phase 1/2 checkpoint and Phase 3/4 next work

Verified `origin/main` `eab3452e8012ecad09129cc91974a4db00e61957`. Actual GitHub
merge metadata and Git ancestry confirm #324 (`dfa6e3f8`), #325 (`4235d42a`),
#326 (`99a13b8d`) and #327 (`eab3452e`). Their final source-head check runs all
succeeded (10, 6, 5 and 18 observed jobs respectively). These job totals are audit
metadata, not test counts, implementation percentages or formal review acceptance.
No application suites, Docker or runtime activation were run by this docs change.

The [primary checklist's current DEL-06.R2 section](member3-remaining-tasks.md)
records individually checked Phase 1 core Node/Socket.IO/Redis and Operations/
Reviews Java/PostgreSQL foundations; Phase 2 foreign-party/membership isolation,
private Reviews/PRIVATE_ML_APPROVED denial, unratified replacement handoff denial,
and #327 packaged Chat startup/deterministic Operations body-deadline verification.
Dispute service/security/PostgreSQL checks from #325 are explicitly Member 4-owned
cross-service evidence, excluded from Member 3 implementation totals. Successful
Auth/membership lookups remain policy inputs, not case/admin/financial permissions.

Inspected #327 source confirms Auth changed only test PEM typing, ML only import
ordering, Chat signals test-only IPC after listening while retaining health/HTTP/
socket denial assertions, and Operations retains its production bounded response
subscriber/timed wait/cancellation while using a package-private test transport.
No CORE_SPINE profile, migration, outbox enabled=false or authority gate changed.
See the primary checklist for exact source/test/workflow links and merge SHAs.

Phase 3 remains unchecked: measured VPS JVM limits, Operations/Reviews/Dispute
port/container isolation, Nginx WebSocket forwarding/private Redis, accepted Reviews
and Dispute production policy and per-service live identity/recovery approval.
Phase 4 remains unchecked: product real-time Chat, schedule/attendance and Reviews
UI with Member 1, plus Member 1/4's Admin dispute-resolution panel. Existing local
prototypes and transport tests do not complete connected product delivery.
PayHere's merged sandbox foundation does not accept actual provider integration,
legal escrow, live funding/settlement or worker payouts. Earlier dated PR-pending
labels below are historical; this verified checkpoint governs current merge status.

The Member 3 delivery-plan and unsent team-message documents were identified as
historical planning/draft material and linked to the current primary queue. API
contracts, deployment instructions, other members' trackers, application code,
configuration and tests are unchanged. No competing checklist was created.

Requested root checkout/pull was attempted: main was already checked out, and
Git safely refused the fast-forward because it would overwrite the two pre-existing
local tracker edits. They were not stashed, reset, committed or replaced. This
branch uses a new worktree directly from latest origin/main; root main remains
`4d75d6c` pending separate resolution of those edits. Its contents/index and original
stashes/worktrees are preserved; no successful root-main update is claimed.

## December 13: PayHere Checkout provider replacement (sandbox foundation)

New isolated `feat/phase2-slice4-payhere-adapter` starts at `4235d42`, the verified
#325 merge including merged #324. GitHub merged metadata and exact ancestry were
checked. Root checkout, index, pending trackers, all stash IDs and twelve existing
worktrees were recorded and preserved; only the new worktree is used for changes.

The executable historical provider implementation is replaced with PayHere
Checkout form/hash and strict server-to-server notification verification. Separate
PayHere tables/additive migration preserve original provider bindings and deny
recollection of historical uncertain attempts. Exact raw signed fields, integer
amount, merchant/order and current callback authority must match. Receipt, state,
balanced sandbox collection/chargeback journals and disabled local events are
atomic. Holds, live fundedAt, settlement, commission recognition, release and payout
remain unchanged and independently denying. Browser navigation cannot fund.
[Official sources, provider limitations, configuration and recovery](../../services/payment/PAYHERE.md).

152 unit and 51 HTTP tests passed after correcting a typo in a duplicate-key test.
Final build/source compilation, strict full source/test typecheck and lint passed.
Real PostgreSQL 17.12: 25 Payment repository, 8 outbox repository, 30 owned-hold,
39 money-movement and 27 new PayHere tests passed (129 total), plus the historical
migration smoke. The first PayHere run passed 26/27; its blocker barrier incorrectly
required both queued row waiters to directly name the first holder. The corrected
recursive exact-holder chain passed 27/27 without increasing deadlines or changing
application behavior. Both collected and uncertain historical attempts/receipts/
journals survive; old writers, cross-provider reuse and historical-operation lookup
as PayHere are rejected. Local Kafka could not be run because Docker creation
failed; unchanged broker integration remains a separate hosted verification gate.
Callbacks are synthetic; no actual PayHere sandbox/live transaction, credential
change or public tunnel. Docker could not create an owned PostgreSQL fixture;
the full official binary archive download timed out. A pinned native PostgreSQL
17.12 test package was obtained in ignored build storage, its SHA-512 checked
against npm integrity, with no application dependency or installation change.
An owned loopback-only password-protected fixture is used for PostgreSQL checks.

Missing provider delivery/retry/acknowledgement guarantees, exact chosen order-format
acceptance, unsigned payment-ID/environment limitations, approved domain/secret,
independent callback authority and actual sandbox verification remain explicit.
Retrieval requires separate OAuth capability; current recovery is read-only,
retains original operations/reservations, and never treats missing evidence as a
new-charge permission. Neither plan selection nor Checkout establishes escrow or
worker payout authorization. Source/configuration/history exception search, local documentation links and CI YAML passed; no applied migration, completion consumer, hold/release/movement source or Dockerfile changed. Publication/hosted evidence is reported in the PR. No provider sandbox acceptance is inferred.

Publication: implementation 458c978e0af4640105378a13a493841530ae54d5 is
committed/pushed as [Draft PR #326](https://github.com/isuru6106/GigzLK/pull/326).
All three candidate-wire checks passed on that head; Payment/container checks
were in progress at this recording. Their final observation belongs in the PR,
not an inferred test count. Both owned native fixtures stopped, running PID markers
are absent, and the final root/index/status/stash/twelve-worktree comparison passed.
No shared containers, original data, credentials, production or real funds changed.

## December 13: Slice 4 candidate HTTP-read compatibility (partial)

New isolated branch/worktree `feat/phase2-slice4-m3-consumer-wiring` starts at
`f8140afed5074f753b856a4ce0830caf475a3093`, the verified #323 merge including
review correction `5c9348f9f2821a11738d6e74325c6b51299fe0cd`. Its history also
confirms #317/#318/#320/#321/#322; their older dated pending labels below remain
historical implementation records, not claims those PRs are still open.

The merged [candidate contract](../contracts/reviewed-non-prod-cross-service-v1.md)
is explicitly NOT ratified for cross-member grants/activation. Independent
transport plumbing is implemented, with default-denying domain adapters retained.
[Exact client behavior and blockers](../deployment/member3-slice4-consumer-wiring-v1.md)
record the Payment actor/time/worker evidence gap, Reviews reference/party mapping,
and unapproved Chat/Notification delegation/field/action/lifecycle policies.
No model is weakened or lookup permission promoted into action authority.

Payment/Chat/Notification have candidate-only non-production GET transports and
strict completion/membership projection clients; no startup/module installs them.
Immutable original principal/registration/resource context is checked after
asynchronous signing immediately before dispatch and again before disclosure.
Total deadlines, response limits, duplicate/extra-field rejection, no redirects,
no automatic retry and outbound-service-error separation remain enforced.
Reviews adds a strict Java candidate projection parser, not an eligibility or HTTP
adapter. Operations lookup and replacement denial are unchanged. No credentials,
private review disclosure, database controls, workers or real payments are enabled.

Observed local verification: 45 synthetic Node consumer tests (including actual
loopback redirects, monotonic deadlines and default-domain denial) and four Java
projection tests passed. Payment: build/typecheck/full lint, 137 unit, 49 HTTP,
119 PostgreSQL and one real Kafka publication test plus legacy migration smoke
passed. Notification: build/typecheck/full lint, 118 unit, 27 HTTP, 43 PostgreSQL
and both process smokes passed. Chat build/typecheck/lint passed; its subsequent
npm test command failed with a local V8 allocation error before completing.
Operations full Maven verification, Chat/Socket.IO regression reruns and Reviews
full PostgreSQL/runtime suite remain unverified in this attempt. The focused
Reviews Maven command compiled Java 21 source/tests and passed all four new tests.

Initial runner failures were a Kafka readiness addressing error, nine empty-outbox
precondition failures from broad Jest suite reordering, and new scanner/type lint
issues. Those were corrected; ordered Payment suites and full Notification checks
passed without changing application guards/tests. Additional concurrent rebuilds
hit local memory-allocation failure; the sequential Notification rebuild/type/lint
and final candidate tests passed. No failure/skip is counted as success.

Three owned containers from the final failed fixture run required explicit cleanup;
completion was not yet confirmed at this record. No shared container/volume is
selected or removed. Publication and observed hosted CI will be recorded separately.
These checks are not composed Contract/Auth integration or live acceptance.

## December 13: Phase 2 Slice 2 partial non-production runtime composition

Delivery record: [Draft PR #320](https://github.com/isuru6106/GigzLK/pull/320), implementation
commit `ebccf7278ef5b97d518d7df07fbc255a83f2d137`. Hosted CI/review pending; no merge.

Exact fetched baseline `c0b8f83cba5eef96865bcc639a8f4306dacb22bb` merges #319 and
includes #317/#318. Pre-fetch preservation snapshot records root full HEAD
`4d75d6c2c5fa6992da585fec2d86b03cd435b9e2`, root tracked/untracked/index state,
all ten prior worktree HEADs/branches/statuses/indexes/file hashes and one stash
object ID. They were compared unchanged after implementation; final comparison is
required before delivery. New worktree/branch: `.worktrees/phase2-m3-runtime-wiring`
/ `feat/phase2-m3-runtime-wiring`. Only remote-tracking refs changed by fetch.

[The primary checklist](member3-remaining-tasks.md) and
[configuration/contract matrix](../deployment/member3-phase2-runtime-wiring-v1.md)
record partial scope. The implementation composes real Operations outbound Auth
and exact Contract lookup, never mutation permission. The rehearsal now exercises
#319's actual native receiver with persistent replay/session state and private
synthetic registration/inbound/domain-policy fixtures. Missing Payment completion,
Chat membership, Notification recipient/producer and Reviews eligibility/visibility
contracts remain explicitly denied. Replacement submit/lookup remains unavailable.

OnePay provider selection requires explicit reviewed non-production sandbox
controls; collection authority, callback verifier, real funding and payouts remain
denied. Deterministic two-order financial regressions identified and fixed a direct
Prisma serializable-COMMIT error classification gap; only known aborted transaction
states are retried. No uncertain provider call is resent.

Local evidence: Payment 137 unit, 49 HTTP, 119 PostgreSQL and migration smoke;
Operations Maven verify 396 tests plus one actual Auth/native-Contract rehearsal;
Chat 6 PostgreSQL-foundation/profile tests and 13 socket/runtime cases;
Notification 118 unit, 27 HTTP, 43 PostgreSQL and two standalone recovery smokes;
Reviews Maven verify 27 tests. Appropriate builds, static typechecks and maintained
lint passed. Initial parallel Operations deadline and Chat packaged-startup runs
failed under load; unchanged-deadline separate reruns passed. These failures and
mock/transport/real-receiver distinctions remain documented, not erased.

No live provider call, charge, payout, public tunnel, accepting mutation adapter,
private review/ML disclosure, consumer, publication worker, production deployment
or merge occurred. PR remains Draft while material receiver/policy/registration
contracts are missing. Hosted CI is separately reported in delivery; no prior
counts or proposal merges imply acceptance.

## December 13: worker-wide overlaps and Emergency Replacement foundations

Fetched origin/main `6cddfc9` includes merged #317; isolated branch
`feat/ops-overlap-prevention-and-emergency-replacement` preserves the root checkout,
stashes and earlier worktrees. SCH-06.F2 adds verified schedule-worker binding,
immutable coordinated assignment-worker registration, shared half-open PostgreSQL
interval claims/exclusion and current checks after request/row/assignment/worker
waits. Cancellation/released capacity is excluded; unknown-worker legacy active
rows remain unchanged and quarantine new coordinated writes until verified.

EMR-03.F1/EMR-04.F1 add verified-evidence workflow ports, durable Application offer
intent/receipt coordination, candidate expiry/rejection, first-winner acceptance,
shared worker reservation and Contract-owned linked assignment/revision handoff.
Possible sends commit before transport; uncertain retries use the original
operation lookup. Missing/contradictory proof cannot release capacity. Confirmed
handoff atomically replaces the temporary claim with a new schedule; original
history and other services remain untouched. See the
[service contract](../../services/operations/OVERLAP-AND-REPLACEMENT.md) and
[primary checklist](member3-remaining-tasks.md).

Local evidence: Maven verify passed 393 tests, zero failures/errors/skips,
including real PostgreSQL concurrency/rollback, source cancellation, principal
binding, uncertain/contradictory/failed-result recovery, V13-to-V16 legacy migration,
strict handler schemas and HTTP denial. Java 21 main/test compilation provides
static typechecking; packaged Spring Boot build and git diff check passed.
These are implementation checks, not test-count-based completion percentages.

Production worker/incident/candidate/handoff authority and transport ports remain
default-denying. New HTTP handlers stay behind the unchanged denyAll filter;
no permitAll/CSRF exemption, Gateway business route, Kafka dispatch, Notification
send, financial transition, credential change or Crew implementation is enabled.
Members 2/3 own live evidence/offer/Contract/lifecycle and mutation coordination;
Member 4 owns Crew/ML/platform/event collaboration; Member 1 owns UI/error/privacy
review. Distance, opt-in, incentives, final rejection/cancellation and retention
policies remain joint gates. PR review, hosted CI, merge and root-main update
remain pending until independently evidenced.

## December 12: exact completion binding and refund/withdrawal foundations

Branch `feat/payment-completion-binding-and-payouts` starts at fetched origin/main
`5094c99`; root checkout, its pending tracker edits, stashes and other worktrees
are preserved. PAY-06.F2 replaces assignment-only completion booleans with exact
immutable Contract/submission/approval/worker binding and locked current authority
checks. Legacy unbound approvals cannot authorize new releases. PAY-09.F1 and
PAY-10.F1 add PostgreSQL refund/withdrawal reservations, balanced append-only
compensation journals, atomic state/outbox changes, conservative provider-proof
reconciliation and bounded worker payout history. See the
[Payment implementation contract](../../services/payment/COMPLETION-AND-MOVEMENTS.md)
and [primary checklist](member3-remaining-tasks.md).

Local verification: 109 unit, 47 HTTP, 110 PostgreSQL tests across five suites and
one real Kafka publication case; legacy migration smoke, Prisma validation,
typecheck, lint and build. Final affected rerun is recorded in the PR. These
counts are verification evidence, not completion percentages or live acceptance.

All new runtime authority/provider ports deny. No live transfer dispatcher,
OnePay activation, business Gateway routing or credentials changed. Refunds are
limited to funded-unreleased funds; post-release clawbacks, recognized commission
reversals and residual partial release need reviewed policy. Members 2/3/4 retain
live authority, freshness/mutation coordination, provider submission/recovery and
retention decisions; Member 1 retains frontend/error-contract acceptance. Review,
hosted CI, merge and root-main delivery remain pending until separately evidenced.

## December 12: merged-state tracker synchronization

Verified against origin/main `1ccd788`: #305 merged at `e274f19`, #306 at
`52c8742` and #310 at `9be12fc`. OnePay S1 foundation/S2 checkout and sandbox
journal flows, Chat/Socket.IO, recipient inbox, attendance mutations, private
emergency reports and private Reviews transport/PostgreSQL persistence are merged.
See the [primary checked implementation items](member3-remaining-tasks.md) and
[exact deferred route/state contract](../api/member3-deferred-transports-v1.md).

**Implemented — gated (`default-deny`), awaiting Phase 2 activation sign-off:**
OnePay v3 callback/live-credential and Review rating/eligibility/visibility paths.
The denying gates and independent plumbing are implemented; actual v3 callback
cryptography/provider evidence, approved credentials and accepted Review policy
remain unavailable. No live funding, public Reviews, reputation or new business
Kafka dispatch is accepted. Other pending lifecycle/identity/recipient decisions
remain open. This doc-only sync does not rerun historical tests or infer formal
review/required-CI policy from a merge. Root checkout, stashes and prior worktrees
are preserved. The dated delivery plan and team-message draft remain historical;
this checklist/progress pair carries current merged implementation status.

## December 12: deferred Ops, inbox, Reviews and OnePay transport persistence

Base main `1261d4e` includes #305/#306/#307/#309. User confirmed no new approvals
and authorized independent implementation with explicit runtime gates. New
attendance transports reuse existing proof transactions; emergency self-reports,
private policy-backed Reviews and recipient inbox/read receipts have PostgreSQL
persistence and stable recovery. OnePay HTTP ports compose S1 while its raw v3
callback verifier remains unavailable. A separate balanced sandbox journal and
half-up commission quote are atomic with receipt/event collection; no live funding,
commission revenue, hold clearing, reputation or Kafka business dispatch is enabled.
See [the route/state/dependency contract](../api/member3-deferred-transports-v1.md).
This is isolated progress, not accepted live PAY-08.S2 or Phase 2 completion.
Local evidence: Operations 353 tests/build; Reviews 25 tests, Maven packaging
and packaged database-outage/recovery smoke; Payment 98 unit, 37 HTTP,
80 PostgreSQL and one actual Kafka regression; Notification 112 unit, 25 HTTP,
43 PostgreSQL tests plus worker/inbox restart smokes; unchanged Chat persistence
and browser-host cases plus 13 socket/runtime cases passed. Typecheck/lint/build
checks passed, including correction of the old Payment approval mock's Promise
return type. Queue tests use database-clock fixture due-times; new attendance
tests clean only their own rows to prevent publication-worker fixture leakage.
No actual OnePay request was sent. #310 is now merged at `9be12fc`; formal required-review/CI policy and live acceptance remain separate gates.

## December 11: DEL-05.T1 Ops and Socket.IO transport foundation

PR #306 security correction: Member 4 found a P2 identity-substitution window
in `bf6e4c3`. Every ChatService verification now uses an immutable admission-bound
authority wrapper, with an execution preflight and fresh resource checks. Four
deterministic account/service substitution cases fail on the reviewed baseline
and pass with zero SQL or write attempts; 13 socket/runtime cases now pass.
Production/default-deny and live integration gates remain unchanged.
Fix rerun: Operations 346, socket/runtime 13, Chat persistence/browser-host
1 each, Notification unit/HTTP/persistence 112/23/38 passed. Required typecheck,
lint and builds passed; no other service implementation changed.

Base `e274f19` includes merged PAY-08.S1 #305. Added a mounted schedule-list
controller, request-local guarded Chat HTTP, real Redis-backed Socket.IO,
strict wire schemas and cross-node recipient revalidation. Runtime authority
still denies. This is partial wiring, not accepted live Phase 1 integration.
Exact mounted paths/events and missing mutation/Review/emergency/Kafka contracts
are recorded in [the transport contract](../api/member3-ops-socket-transports-v1.md).
Operations passed 346 tests and Maven verification after one unchanged 200 ms
Auth-client timing test failed in the initial run, then passed isolated and
in the full rerun. No Payment/Reviews/Notification implementation was changed.
No new Kafka topic is subscribed or published. Hosted CI/review remain pending.

Chat verification passed 9 Socket.IO/runtime cases, 1 PostgreSQL integration
case and 1 browser-host case; typecheck, lint, build and zero-finding audit passed.
Unchanged Notification passed 112 unit, 23 HTTP and 38 PostgreSQL tests plus its
migrations, typecheck, lint and build. Socket tests use real Redis/two nodes and
synthetic accepted authority; production authority remains default-denying.

## December 11: PAY-08.S1 isolated OnePay sandbox collection

OnePay provisionally selected. Implemented gated hosted checkout/status transport,
immutable caller-scoped attempts, uncertain-result recovery, and atomic sandbox
receipt/local-event persistence. Runtime routes and callback proof remain denied.
No live fundedAt, ledger, outbox, hold clearing or worker payout is enabled.
See [provider evidence and gates](../api/onepay-sandbox-collection-v1.md) and the
[primary checklist](member3-remaining-tasks.md). No actual OnePay sandbox app or
transaction was used; full PAY-08 delivery and acceptance remain pending.

Local verification: 98 unit, 34 HTTP and 78 PostgreSQL integration tests passed
(including 15 new OnePay cases); legacy migration smoke, ESLint, Prisma checks
and Nest build passed. Full test typecheck exposes an unchanged baseline mock
return-type error at payment.repository.integration-spec.ts:165. Hosted CI,
review, merge and local-main update remain pending. Publication as a Draft PR is authorized.
## Measurement and scope

### December 10: AUTH-UI.2 proposed browser-schema alignment

Exact reviewed base: Draft #300 `f4f4079f65ecda31590a5256ac3f3f8c052bb6f9`,
following #299 (`c50721d`). Contract review PASS for all five questions as a
proposal; no numeric policy, custody approval or live acceptance inferred.
The frontend uses Member 1's exact endpoint constants/types/mapper, adds strict
bootstrap/handoff validation and keeps CSRF/readiness only in memory. It verifies
expiry at handoff, persists next quarantine before notifying the parent, and
recovers a lost acknowledgement through GET's previous/current scope relationship
without another replacement POST or automatic login. Exact contracts and remaining
sign-off are in the [UI notes](../api/member3-auth-admission-lockout-ui-v1.md).
Admission routes remain unmounted, `domainAttachmentReady` false and normal
authority denied. Root main, its uncommitted DEL-06.R1 documentation audit and
earlier worktrees are preserved. This isolated branch is authorized for a stacked
Draft PR #301. After parent #300 merged as `a24c531`, the user authorized rebase
onto that main revision, lease-protected push, retarget to main and ready/merge
only after rebased local checks and hosted CI pass. Deployment/live attachment
remain unauthorized, and root checkout remains untouched.
Main subsequently advanced through #302 (`3683fc2`); the branch was rebased again
and checks repeated so the final integration base includes its Auth journal/driver.
Local verification on this revision: 29 synthetic admission UI/client/controller
cases, 127 BFF cases, 16 desktop/mobile Playwright checks, typecheck, lint and
production build passed. The browser checks verify the proposed admission routes
remain unmounted; no live custody or service authority was exercised.

### December 10: AUTH-UI.1 isolated frontend foundation

Baseline `133b73c` contains merged #293/#294/#295. After scope clarification,
implemented Auth admission cancellation/quarantine components in a separate
`feat/member3-auth-admission-lockout-ui` worktree. Marketplace job cancellation
is excluded. Pending/denied/uncertain requests lock cancellation and replacement
sign-in; confirmed cancellation does not alone grant a new login. Exact client
and prop contracts are in the [UI notes](../api/member3-auth-admission-lockout-ui-v1.md).
Normal Auth/BFF runtime stays denied and `domainAttachmentReady` remains false.
Live browser mapping and current replacement authority still require Member 1/2
review and Member 4 lifecycle/registration coordination. Prepared for feature-PR
review; live activation remains excluded. Existing historical evidence below is
not rerun evidence.

Recorded AUTH-UI.1 local verification: 22 synthetic admission client/controller/component
tests, 85 existing BFF unit tests and 14 desktop/mobile browser checks passed;
typecheck, lint, production build and whitespace checks passed. Windows required
terminating only the verified test-owned Next server after browser assertions
completed, allowing the runner to exit successfully. No joint persistence,
live service identity or accepting cancellation/recovery integration was tested.

No current completion percentage is asserted. The former weighted baseline
and conversational partial-credit estimates have not been reconciled into
reviewed current acceptance criteria. They must not be presented as current
implementation or end-to-end delivery measurements. Historical versions remain
in Git; the checklist preserves the legacy milestone IDs without importing
obsolete scores or historical test counts.

Member 3 owns Payment, Commission, Ledger, Notification, Chat/files, Scheduling,
Work Completion, Attendance, Emergency Replacement and Reviews/reputation.
Dispute implementation and Member 4's ML/platform implementation are excluded.
Member 3 retains Payment/Notification/Operations dependencies on those services.

Implementation, reviewed contracts, live adapters, HTTP/frontend delivery,
operational acceptance, review/CI, merge and local-main update are distinct.
An isolated foundation can be implemented and tested while its containing
live feature remains unfinished.

## Inspected repository baseline

Current work is a PAY-14.F1 verification follow-up on `8ca06da` (#261 merge),
requested branch `feat/member3-payment-holds`. F1 already exists from #249
(`e6cbb90`, merge `e56a8da`); no duplicate implementation or new schema is added.
Reviewed current hold/release/approval/payout guards and the still-PROPOSED Dispute
contracts; no newly reviewed conflict was found. Refund execution is not implemented.
The six new hold cases and explicit release/refund HTTP denial check cover gaps
without changing runtime authority or financial behavior. Current local verification
passed Prisma validation/generation/migration, build, full source/test lint, 88
unit, 33 HTTP, 25 Payment repository, 8 outbox repository and 30 hold tests.
The legacy migration smoke preserved true/false fixture records without inventing
owners. Documentation-link and final diff/whitespace checks passed. Only new
test-owned resources were removed. No migration was added or edited; the existing
hold migration was applied only to disposable fixtures. Hosted CI/review/merge
for this follow-up remain pending; no baseline score was recalculated.

Reviews F1 is separately merged in #261 with its CI successful and local main
updated. Its branch/files are preserved. Pending live authority, wire issuance,
retention/recovery, distributed authorization races and cutover remain explicit
in the [Payment design follow-up](../architecture/payment-hold-recovery-design-v1.md).

Previous work: REV-01.F1 on `f5b498c` (#259 merge). #259's Operations, real-authority
rehearsal and container checks passed; merge/local main are verified. No existing
Reviews service or confirmed review business policy was found. A separate Java 21/
Spring Boot/Flyway/PostgreSQL foundation now provides minimal probes, deny-all
business security, unavailable authorization/eligibility and technical metadata
persistence/version checks. No rating scale, participant binding, business
uniqueness, moderation/visibility state, public feed or reputation rule is encoded.
These policy-dependent portions remain explicitly blocked, not removed from scope.
See [Reviews README](../../services/reviews/README.md) for exact owners/decisions.

Final verification passed 17 tests (9 domain/denial, 4 persistence, 4 runtime),
with zero failures/errors/skips, packaging and actual JAR database-outage/
readiness/liveness recovery using disposable PostgreSQL. A first runtime test
exposed CSRF session-cookie creation on denied writes; Reviews-only stateless
security was corrected and denial/cookie tests passed. Final checks verified a
real optimistic-lock conflict and safe overriding of an inherited datasource.
Runner syntax, CI YAML, local links and tracked/new-file whitespace checks passed.
Only test-owned resources were removed. REV-01.F1 subsequently merged in #261 with
its hosted CI passed and local main updated; business policy/live delivery remain pending.

Previous milestone was SCH-07.P2 on `c765eab` (#257 merge). All three #257
source-head checks passed; merge/local main are verified. Member 2's latest
user-forwarded error proposal is implemented as explicit source-aware mapping,
not a runtime HTTP endpoint: inbound invalid proof 401, missing service operation
grant 403, outbound Auth/Contract proof rejection dependency 503, authoritative
user rejection 401 and post-admission/session concealed resource denial 404.
Upstream proof/grant enum codes and dependency origin remain in internal typed
diagnostics/safe warnings only. Unknown/local-context/storage errors remain
unmapped pending agreement. The test-only HTTP host does not alter live routing;
runtime verifier/permission/registration and joint integration gates remain open.
Final Operations Maven verify/packaging passed 338 tests with zero failures,
errors or skips against newly created PostgreSQL. The 20 new mapping cases cover
status/code/no-store responses, stage guards, safe internal diagnostics and
disclosure precedence. Runtime default-denial/HTTP security and all repository
regressions passed. Local links and final tracked/new-file whitespace checks
passed. Resources were cleaned up; no shared data/credentials changed.
SCH-07.P2 subsequently merged in #259; all three checks and local-main update
are verified. Required independent review/policy acceptance remains Needs verification.

Previous milestone was SCH-07.P1 on `f9f9ec3` (#252 merge). #252's Notification and
container checks passed and local main includes it. The
[isolated schedule-read policy](../api/schedule-read-policy-v1.md) implements the
user-authorized Member 2 participant/permission/lifecycle/concealment direction
with synthetic permission inputs. It remains explicit composition, not a Spring
bean. Runtime unavailable authorization and business HTTP denial remain installed.
Auth/Contract failures preserve their existing kinds; exact inbound/outbound
service-error response mappings, live permission source and registrations remain
gated. No mutation policy or other domain implementation is included.

Final Operations Maven verify against disposable PostgreSQL passed 318 tests
with zero failures/errors/skips and packaging, including 36 new real-policy cases
with synthetic authority, 38 request-bound cases, runtime non-registration and
business HTTP denial. Documentation-link and final diff/whitespace checks passed.
No real-authority joint acceptance, new HTTP mapping or hosted CI result is claimed;
SCH-07.P1 merged as #257 with all three checks passed and local main updated;
required independent review/policy acceptance remains Needs verification.

Previous work was NOT-07.F1 on `e56a8da` (#249 merge). Both #249 hosted checks
passed and local main includes it. The
[Notification inbox foundation](../architecture/notification-inbox-foundation-v1.md)
adds atomic producer/event identity acceptance plus held work, canonical conflict
detection/quarantine and a durable-acknowledgement transport port. The default
profile denies; no business profile, Kafka client, recipient resolver or dispatch
worker is enabled. No aggregate version cursor or suppression policy is invented.
Live wire mappings, topic/ACL/retention, offsets/rebalance, sequential recovery,
authority and joint acceptance remain pending. This is partial NOT-07 progress.

Final local inbox verification passed schema/client/migrations/build, 112 unit,
23 HTTP, 26 existing repository and 12 inbox integration tests plus the existing
standalone verification simulator smoke against disposable PostgreSQL. The inbox
process smoke deliberately exited a child after commit, restarted and recovered
one held-work item on redelivery. Full source/test lint and final docs/YAML/link/
whitespace checks passed. NOT-07.F1 subsequently merged as #252; both hosted checks
and local-main update are verified. Required independent review/acceptance remains NV.
Fetched main advanced to #250, which changes only Auth documentation and does not
change the inspected Notification/Dispute contracts; this branch stays on #249.

Previous work was PAY-14.F1 on `aa76ee0` (#248 merge). #248 had no reported hosted
checks. The user authorized isolated stable owner/reference semantics; the
implementation supplement records the distinction from D1's proposed reference
issuance. Additive hold/operation persistence, immutable history, atomic recovery,
owned/legacy restriction checks and default-denying authority are implemented.
No live hold transport, financial dispatch, grants or external authority
coordination is accepted or enabled. Historical D1 evidence below remains scoped.

Local F1 verification: schema validation, generated client, migration and build
passed against newly created PostgreSQL 17. Passed 88 unit, 32 HTTP, 25 existing
Payment repository, 8 outbox repository and 24 owned-hold tests, plus the legacy
migration smoke preserving every existing true/false fixture field. Initial
regression failures identified internal read-shape exposure and adapter-wrapped
raw-lock SQLSTATE handling; both were corrected before this passing run. Only
test-owned containers/schemas were removed. PAY-14.F1 later merged as #249 with
both source-head checks passed and local main updated; required independent
policy/review acceptance remains Needs verification. No current percentage is asserted.

Previous milestone: PAY-14.D1, documentation-only isolated hold/recovery design.
Local main advanced to `6e90950` after verifying #247 merged and all three
source-head checks succeeded. The [design](../architecture/payment-hold-recovery-design-v1.md)
records owner-scoped hold references, atomic terminal operation recovery,
lock/revalidation order, financial writer coordination and conservative legacy
restrictions. This is a proposal, with no application/migration changes or new
runtime test claims. Storage-affecting duplicate and authority-binding decisions
were open at D1. The user's isolated F1 semantics now resolve duplicate/removal
behavior; live authority/routing remain gated. D1 merged in #248 and local main
includes it; required independent review/policy acceptance is still Needs verification.

Post-DEL-03 follow-up: PR #246 merged as `cd98df7`; source `bf476e9` passed
all five hosted jobs (Payment, Notification, Operations, real-authority rehearsal
and container startup). The previous CI-only branch started at that fetched main.
Local main was then at `0ae33de`. PAY-05.CI / NOT-03.CI added the existing broker
and standalone-process checks to their respective workflows. Its hosted CI,
merge and local-main update are now verified through #247; required independent
review/branch-policy acceptance remains Needs verification.
The primary checklist contains the scoped dependency assessment for PAY-14,
NOT-07, REV-01 and EMR-01; none is treated as a completed live integration.

Local follow-up verification passed against newly created PostgreSQL 17/Kafka
4.3.1 containers: Prisma generation/migrations for both services, Payment outbox
repository and broker integration suites, and a rebuilt Notification standalone
process smoke (simulated acceptance once, recovered status/retry identity,
payload removal and graceful shutdown). The initial fresh-broker failure exposed
disabled coordinator retries; tests now use bounded client retries and explicit
consumer admission/crash handling. Claim fixtures are explicitly due to avoid
rounded-default timing dependence. Workflow YAML, changed-test lint and repository
documentation targets were checked separately. These local results do not prove
hosted CI, real email delivery, live policy acceptance or end-to-end delivery.

| Reference | Observed state |
| --- | --- |
| Checklist audit source | `fa6a38b`, PR #243 source; prior merge/check reconciliation retains that source boundary. |
| Packaging branch base | `0ae33de`, PR #245 merge. DEL-03 added packaging and explicit Node container binding on this base; merged as `cd98df7` in #246. |
| Local main | Updated to `8ca06da`, including #249, #252, #257, #259 and #261, before the PAY-14.F1 follow-up. |
| Instructions | No applicable AGENTS.md found in the inspected ancestors/repository. |
| Audit activity | Read source, tests, migrations, docs, Git merge history and GitHub merge/check metadata; no application suite rerun and no runtime/credential changes for this documentation audit. |
| Checklist reconciliation | DEL-06 merged in PR #245 and local main includes it. Formal required review/check policy still needs verification. |

## Evidence-backed implementation versus remaining delivery

| Domain / queue IDs | Scoped implementation supported by current code and tests | Remaining live/acceptance boundary |
| --- | --- | --- |
| Payment — PAY-01–14 | PostgreSQL transitions, atomic release/journal/outbox, durable approval retries, protected read/approval HTTP foundation, payout simulator, outbox/Kafka adapter and F1 isolated owned-hold/recovery persistence. | Session/assignment/completion clients still report unavailable. Contract-bound creation, verified provider funding/payout, reconciliation, refunds, withdrawals and documents/reports remain pending. Owned-hold live authority/transport/cutover and final F1 delivery gates remain pending. Broker test CI is verified through #247. |
| Commission — COM-01/02 | Integer 10% half-up calculation and persisted gross/commission/net journal split, including zero-rounded commission behavior. | This arithmetic foundation is not evidence that provider settlement, refunds or the product financial journey work. |
| Ledger — LED-01–05 | Balanced atomic release entries and database mutation/complete-entry protections. | Settlement/refund/reversal accounting, trusted cross-domain linkage and authorized reconciliation/admin reporting remain pending. |
| Notification — NOT-01–08 | Encrypted caller-scoped acceptance, simulated leased delivery/recovery/cancellation, retention routines and internal HTTP handlers with unavailable service auth. | Real service trust, runtime key-ring rotation, Auth/URL/email provider integration, business-event consumers, recipient authority and in-app/push delivery remain pending. Process-smoke CI is verified through #247, not real email delivery. |
| Chat — CHT-01–05 | Persistent text messages, request retries, pagination, synthetic participant checks, internal HTTP adapter, local two-panel demo and non-root image/recovery smoke. | Live Auth/assignment access, product BFF, attachments, authenticated real-time delivery, read/typing semantics, moderation and notification events remain pending. Optional Chrome execution needs separate current evidence. |
| Scheduling — SCH-01–09/12 | Persistence/atomic retries, isolated cancellation/rescheduling/listing, stable principal helpers, reminder candidates/materialization/leases, outbound authority clients and request-bound read composition. | Reviewed live inbound/delegated authority, namespaces/compatibility, exact actions/states, overlap enforcement, revision/change policy, calendar/maps, reminder handoff, time-to-leave and race acceptance remain pending. |
| Work Completion — SCH-10/11 | Isolated submission/approval and exact approved-submission lookup plus an optional fixture bridge to Payment. | Revision/resubmission, secure evidence, live worker/publisher authority, complete Contract/submission approval binding, durable completion events and frontend/Payment integration remain pending. The optional fixture is not exercised by ordinary Payment CI. |
| Attendance — ATT-01–05 | Isolated check-in/out/history, pure timing evaluator, atomic proof-consumption replay protection, transactional outbox and leased worker with a test transport. | Trusted evidence issuance, live lifecycle/timing policy, consent/minimization, live broker and scheduling/emergency/UI integration remain pending. |
| Emergency Replacement — EMR-01–05 | Attendance timing/event primitives are dependencies, not an implemented replacement workflow. | Detection/prompts, alerts, availability/conflict/incentive contracts, offers/acceptance/final assignment and audit/consequences remain pending. Member 4 matching does not authorize assignment. |
| Reviews — REV-01–04 | REV-01.F1 independent Java service, technical metadata/Flyway persistence, probes and default-denying ports. Member 4's offline heuristics remain separate. | Actual eligible/authored ratings and text, reviewer binding, duplicate limits, moderation/visibility, metrics/events, badges and live frontend/authority integration await reviewed rules. |
| Shared delivery — DEL-01–06 | Domain CI, real-receiver rehearsal, Chat packaging and isolated demos exist. DEL-03 now adds Payment/Notification/Operations images, explicit Node migration targets and a disposable startup smoke. | Shared Compose deployment, reviewed roles/networking, product frontend, API/event schemas, observability/security and the connected journey remain incomplete. New container CI and required review/check policy remain acceptance gates. |

## Independently checked merge and CI references

Successful jobs below were observed during DEL-06 reconciliation, when the
Payment/Notification/Chat source and workflow paths matched their cited heads.
DEL-03 subsequently changes Payment/Notification bootstrap binding and adds
packaging; those older jobs do not verify the new container revision. CI scope
follows inspected workflow commands, not a terminal test count. This does not establish formal
independent review, required branch-check policy or live integration acceptance.

| Source / PR | Merge verified | Observed successful CI |
| --- | --- | --- |
| Payment `e7f9950`, [#189](https://github.com/isuru6106/GigzLK/pull/189) | `31602df` | [Payment service CI](https://github.com/isuru6106/GigzLK/actions/runs/47353961267/job/145113414842) — unit, synthetic HTTP and migrated Payment/outbox repository suites. |
| Notification `4b02f4b`, [#200](https://github.com/isuru6106/GigzLK/pull/200) | `9461037` | [Notification CI](https://github.com/isuru6106/GigzLK/actions/runs/47365922985/job/145155544058) — unit, synthetic HTTP and repository suites. |
| Chat `38be82f`, [#224](https://github.com/isuru6106/GigzLK/pull/224) | `c42398a` | [Chat CI](https://github.com/isuru6106/GigzLK/actions/runs/47528124920/job/145699117893) — PostgreSQL/HTTP/rehearsal/demo-host and image health/recovery checks. |
| Operations clients `97786ce`, [#240](https://github.com/isuru6106/GigzLK/pull/240) | `2d61657` | [Operations CI](https://github.com/isuru6106/GigzLK/actions/runs/47614232144/job/145970596376). |
| Authority rehearsal `c43e9b5`, [#242](https://github.com/isuru6106/GigzLK/pull/242) | `16c5040` | [Operations](https://github.com/isuru6106/GigzLK/actions/runs/47616367130/job/145977297050) and [rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/47616367136/job/145977296907). |
| Read adapter `fa6a38b`, [#243](https://github.com/isuru6106/GigzLK/pull/243) | `30fdc90` | [Operations](https://github.com/isuru6106/GigzLK/actions/runs/47618104987/job/145982790011) and [real-authority rehearsal](https://github.com/isuru6106/GigzLK/actions/runs/47618104889/job/145982789752). Local main now includes this merge. |

The latest rehearsal uses real Auth/Contract HTTP, RSA verification, session
state and replay persistence. Accepted offers, the Contract resource whitelist,
inbound read verifier/policy and schedule repository are fixtures. It does not
establish browser login, live BFF identity, production registration, funding,
readiness or authorization atomicity through an Operations commit.

## Important corrections and verification gaps

The checklist now records merged/observed CI for Chat #224 and Operations
#240/#242/#243 instead of stale pre-merge statements. It does not upgrade
default-denying ports or proposals into live authority.

The following executions need separate scoped evidence: Payment's Kafka test,
the optional completion-to-Payment fixture rehearsal, Notification's standalone
worker-process smoke and Chat's optional Chrome/Edge interaction test. Their
code exists, but the inspected ordinary CI workflows do not execute them.
No claim is made that those tools failed; their current execution is unverified.

The current Payment hold is a boolean; independently owned Dispute holds and
operation reconciliation are unimplemented. The approved-completion result
contains only submissionId and approvedAt; final Contract/submission revisions
and durable approval identity still need implementation. Notification service
auth reports unavailable and its delivery adapter is a simulator. Operations
business routes and normal Chat business routes remain denied.

Member 2 Auth/Contract foundations in merged #227/#228/#229 are dependencies,
not Member 3 implementation credit. The merged cross-service authority document
#230 remains a proposal. Resource/action scope, inbound admission/delegation,
freshness, revocation/commit races, cancellation/replacement/history, event
transport and recipient/disclosure contracts remain acceptance work.

## How to continue

Use the primary checklist's current milestone and ordered priorities. The user
selected REV-01.F1 after DEL-03, PAY-14.F1, NOT-07.F1 and SCH-07.P1/P2.
Finish the independent Reviews delivery gates, then obtain the concrete review
eligibility/rating/binding/duplicate/moderation decisions listed in its README.
The isolated schedule-read policy now makes participant permission, lifecycle,
concealment and point-in-time disclosure explicit. P2 now implements the agreed
source-aware proof/session/resource mapping. Remaining generic/local-context
mappings and live permission/admission adapters still require agreement and joint tests.
Live registration/verifier implementation and Member 1 delivery
follow only after their gates are satisfied. Update the primary checklist in
each relevant feature PR and record supporting evidence here only when useful.

## DEL-03 container packaging

Payment, Notification and Operations now have non-root multi-stage Dockerfiles,
context exclusions and safe configuration examples. Payment/Notification keep
standalone loopback defaults and use explicit HOST=0.0.0.0 in their images.
Operations keeps its existing Flyway startup migration behavior. The Node
services have separate one-off Prisma migration targets; ordinary HTTP startup
does not silently migrate their databases.

See the [container guide](../deployment/member3-service-containers.md) and
[disposable smoke](../../infrastructure/member3/service-containers-smoke.cjs).
All three final runtime image builds and the disposable migration/startup smoke
passed locally on December 6. Checks covered repeated explicit Prisma deployment,
Flyway startup, table presence, non-root execution, existing access restrictions,
invalid Node HOST rejection, restarts, Docker health and concurrent availability.
The runner re-resolves Docker's ephemeral host port after restart. Normal cleanup
completed; no shared database/credentials were used or changed. Node syntax,
workflow YAML and git diff --check passed. Existing unit/HTTP/repository suites
were not rerun locally; new container and affected service CI remain pending.
Notification's default probe is liveness only, not database/email readiness.
Payment's readiness checks database connectivity; the smoke checks schema
migrations separately. Business authority and shared deployment remain gated.
