# JNP-CANCEL-01 attachment audit — 11 December 2026

Status: **prepared disposable verification only; Draft review, no environment activation**.
No long-lived non-production deployment or production unlock is proposed by this evidence.

## Baseline and review evidence

PR #303 was already merged when inspected. Exact head
`e3c690ca225fa9958f18b2fc36103595f31e8ba9` had 11 successful hosted checks;
merge and new branch baseline are `88401ebe0af615fc849206ff32a3e44d26505cd8`.
Its merge is reachable from fetched origin/main. No merge was performed by Member 4.
GitHub returned no reviews or review threads: this is not evidence of formal Member 1/2 approval.
Main was reported unprotected, with no rulesets; no policy override was used.
No repository PR template was found.

| Audited PR | Exact head | Merge commit |
|---|---|---|
| #296 | 4a87479af9d67cb179342e730bfbfef38430ca84 | b96abdb1348354e1546327e6d71d6295dd4ce762 |
| #297 | 07230ecab6edb4888b4cd968153ec76b6c08eee2 | 4988c6ba5db0747df52ef27eee10b52bb9c53d57 |
| #300 | f4f4079f65ecda31590a5256ac3f3f8c052bb6f9 | a24c531fc0a57c6d13c8a9a7568bbcb6a086e2dd |
| #301 | 77ce20ccb444f44aee35ad187ffb3dc65f88d571 | f7691b40a09f9f26f1de21975cb3315668f500d3 |
| #302 | d5a0e631e5ee0a66f20d4d9a99da094b17e190a1 | 3683fc216d9478619358b2176dbbe8a030ab6f95 |
| #303 | e3c690ca225fa9958f18b2fc36103595f31e8ba9 | 88401ebe0af615fc849206ff32a3e44d26505cd8 |

The root checkout was not advanced: main remains at
`133b73c8ee19548ec35ef81beb0f0622d45c04db`.
All implementation is in `build/member4-jnp-cancel-01-unlock-audit`, branch
`feat/member4-jnp-cancel-01-unlock-audit`.

## Composed audit and concrete changes

### A. Namespaces, identities and grants

Inspected BFF `admission-recovery.ts`, `admission-cancellation-adapter.ts`,
Auth `recovery-domain-attachment.ts`, `recovery-awaitable-lifecycle.ts`,
and experiment `listing-authority.ts`, `awaitable-recovery.mjs`.
CANCEL_ADMISSION maps to Auth CANCEL_LOGIN/EXACT_ADMISSION using the original
AdmissionBinding. ListingTicketScope remains a separate codec/resource/action;
it is not an Auth grant. Original caller, audience, operation/business binding,
worker and grant ID/version, invocation, epoch and ownership are preserved.
Reconciliation uses original business identity and independently current authority,
not a replacement operation. Wrong audiences/scopes/bindings and stale takeover
are exercised in unit, dependency and real PostgreSQL suites.
Normal job closure still requires current publisher authorization; ranking or
an experiment readiness result supplies no permission.

### B. Transaction truth, receipts and reconciliation

Inspected Auth `recovery-driver.ts`, `recovery-postgres-journal.ts`,
`recovery-receipt.ts`; BFF `postgres-admission-custody.ts`; Marketplace listing
journal/receipt integration and experiment `awaitable-recovery.mjs`,
`awaitable-custody.ts`, `auth-receipt-lookup.ts` and `reconciliation.ts`.
Awaited journal entry occurs before business acquisition. Actual SQL-driver
pre-COMMIT checks are synchronous and local; no network wait is inserted between
final validation and COMMIT submission. Native ACK truth precedes awaited external
settlement. Post-cleanup disclosure checks cannot turn a confirmed commit into rollback.

Auth cancellation and its receipt are atomic in the Auth transaction; BFF custody
and its receipt are atomic in the BFF transaction; Marketplace closure and its
receipt are atomic in the Marketplace transaction. **Separate database receipts
are not one atomic distributed transaction.** Partial publication and lost ACKs
retain root identity/capacity; exact positive receipt lookup plus independent
current settlement authority permits reconciliation. Missing evidence is UNKNOWN,
not proof of rollback. No replay/automatic replacement is issued. External
reconciliation does not silently clear a receiver's private quarantine.

Combined Auth/BFF settlement and listing integration use real PostgreSQL throughout;
no SQLite settlement fallback. Older low-level/dependency fixtures still use SQLite
as separate regression coverage. Private quarantine recovery, authoritative no-write
proof and duplicate recovery remain deployment dependencies.

### C. Deadline defect fixed

BFF custody previously captured its transaction timeout before pool acquisition.
It now accepts an optional synchronous `remainingMs()` owner port, validates it
before/after acquisition and refreshes query/lock timeouts from current budget.
Expiry during acquisition dispatches no BEGIN; the private slot remains held until
the native acquisition settles. The final local check and actual COMMIT submission
have no asynchronous gap. The bounded COMMIT uses the current remainder.
`awaitable-custody.ts` forwards the real per-ticket ExecutionWindow getter.
Old synchronous providers remain compatible; async getters deny before acquisition.
The native pool still has its independently configured acquisition ceiling; logical
expiry is not proof that underlying work stopped or capacity may be released.
Three BFF regressions cover acquisition expiry/retention, bounded query timeouts
and async-getter denial. Existing lost-ACK tests now inspect QueryConfig.text too.

### D. Restore evidence defects fixed

`postgres-fence.ts` now checks retained ACTIVE/UNCERTAIN rows under the control-first
transition lock as well as the aggregate active counter. A stale zero counter cannot
hide unresolved work. New **additive** `sql/005_fence_evidence_integrity.sql` requires
nonempty terminal evidence ID and a non-null lowercase SHA-256 evidence hash.
The old CHECK could admit NULL through SQL UNKNOWN. Older SQL artifacts are unchanged.
Fixture setup applies 005 to both owned fence databases. Invalid historical evidence
fails installation; no silent cleanup, fabricated evidence or migration repair.
Two real PostgreSQL regressions prove stale-counter denial and rejected malformed
terminal writes with original ACTIVE state preserved.
Protected external restore/settlement authority remains required; fixture authority
is synthetic. Restored application state cannot authorize its own activation.

## Exact readiness meaning and consumers

New `src/domain/attachment-readiness.ts` separates implementation readiness from
activation. Only this explicit profile can report true:

`JNP-CANCEL-01/OWNED_PREINITIALIZED_POSTGRES_VERIFICATION_V1`

Required configuration: experiment JNP-CANCEL-01, environmentKind OWNED_DISPOSABLE_TEST,
16-hex nonce, matching experiment marker in a real owned direct-child OS-temp directory
named gigzlk-jnp-cancel-01-*, one loopback port, nonce-specific Auth/BFF/fence/listing/
Marketplace databases and exact restricted runtime/writer/operator role names.
A trusted owner **awaitable** initialization/read-only probe must complete successfully;
configuration binding is checked again afterward. Static `assessJointAttachment()`
always denies, as do missing/failed/pending initialization and substituted bindings.
Fixture metadata protects against accidental misconfiguration; it is not authority,
a TLS probe, a protected restore source or a substitute for adapter authorization.

Only the combined and listing integration compositions import this new assessor.
Their prepared positive paths actually invoke its contract assertions before attachment.
The listing handler additionally tests production-labelled rejection before dispatch.
Result: domainAttachmentReady true, readinessScope OWNED_VERIFICATION_ONLY,
deploymentReady false, environmentActivated false, activationAuthorized false.
`assertEnvironmentActivation()` always throws. No environment activation port is provided.

Occurrence/consumer inventory was inspected before editing:
- Auth factory/recovery-awaitable metadata remain false; #300's structural shared-pool
  binding expects that low-level false contract and is unchanged.
- Normal Marketplace jobs runtime, admission UI default readiness, normal BFF/Auth
  providers remain default-denying. No proposed browser endpoint was mounted.
- Fence, listing authority/journal, transport, reconciliation and legacy composition
  low-level false values remain unchanged; no blanket boolean replacement.
- Existing UI true fixtures remain synthetic tests. No uiEnabled or production switch
  was enabled by this audit.
- The new aggregate prepared-test readiness does not supply grants, storage, network
  trust, disclosure authority or permission to activate an environment.

## Executed verification

Commands run in the isolated worktree, using locked dependencies and owned disposable
resources. Final successful run has zero failures/errors/skips for the listed suites.
Counts are separate suite results; overlapping regression coverage is not summed.

| Area / command | Observed passing result |
|---|---:|
| Experiment `npm test` | 47 |
| Experiment `npm run test:dependencies` | 11 |
| `npm run test:persistence`: existing restricted PostgreSQL | 12 |
| Same command: combined real Auth/BFF/fence | 19 |
| Same command: persistence/native HTTPS | 15 |
| Same command: listing-journal PostgreSQL | 6 |
| Same command: Marketplace regressions | 46 including nested cases |
| BFF `npm run test:bff` | 135 |
| Admission `npm run test:admission-ui` | 29 |
| BFF `npm run test:listings` | 25 |
| BFF `npm run test:joint` | 25 |
| Auth `npm test -- --runInBand` | 884 / 60 suites |
| Auth `npm run test:e2e -- --runInBand` | 86 / 9 suites |
| BFF `npx playwright test --reporter=line` | 16 desktop/mobile |
| Experiment typecheck/lint; Auth/BFF typecheck/lint | Passed |
| Auth, Marketplace service and BFF builds | Passed |

The final PostgreSQL suite used owned fixture directory `gigzlk-jnp-cancel-01-n6ahdR`
in OS temp, with credentials/reports retained outside Git. Browser checks used a new
worktree-local Chromium and an owned loopback Next test server (reuseExistingServer=false),
normal runtime gates disabled. This is test execution, not deployment activation.
Coverage includes wrong grants/scopes, lock-wait revocation, lease expiry, pre-COMMIT
expiry/rollback, cleanup-time expiry/revocation, lost/late/uncertain ACK, receipt conflict,
partial journal failure, stale worker/lease rejection and restore with unresolved tickets.

### Failed attempts and measurement limits

Two earlier cold-service full-suite attempts failed the normal positive combined case
with observed transaction budget expiry at approximately 1438/1498ms. These are real
failures, not counted as passing runs. A separate attempt failed owned fixture provisioning
before suites ran. Diagnostic reporting was made secret-redacting and bounded; no
quality gate, assertion, timeout or permit was weakened to make tests pass.
The selected positive profile explicitly initializes the service with SELECT 1 outside
the coordinator/request/lock boundary. Cold-start acceptance remains unresolved.

Final prepared-profile measurement case: Windows, Node 24.15.0, PostgreSQL 17.12,
five serial successful cancellation flows, concurrency 1, real SQL and RS256 with
synthetic authority. Initialization/seeding excluded. In-process receiver markers,
not distributed ingress/TLS timestamps. Generated report stays in OS temp.

| Phase | Minimum ms | Maximum ms | Mean ms |
|---|---:|---:|---:|
| Preflight | 54 | 176 | 88.2 |
| Application | 136 | 310 | 184.2 |
| Completion | 35 | 48 | 39 |
| Total | 228 | 522 | 311.6 |

Experimental coordinator response allocation 11000ms; additional observation 4000ms
is no authority extension/capacity release permission. Permit 1000ms minus margin100ms;
transaction ceiling1500ms. Each operation uses the smallest current phase, permit-minus-
margin and original horizon. Combined pool maxima total12; owned cluster max_connections30.
These are fixture/process limits, not approved replica/cluster or shared-workload capacity.
Five prepared serial samples establish neither a percentile SLA nor production headroom.
Application/transport/ingress deadlines and measured settlement margin still need joint
agreement and distributed negative/uncertain-outcome evidence. Timeout/fetch settlement
alone does not prove backend settlement; uncertainty keeps capacity and blocks restore.

## Remaining acceptance and why this PR is Draft

1. Members 1/2 review the optional BFF owner-budget port, precise lifecycle/receipt
   composition and new prepared-test readiness meaning. No formal sign-off inferred.
2. Named independently protected, rollback-resistant restore/settlement source and
   operator, revocation/fencing/reconciliation evidence; no application self-approval.
3. Reviewed provisioning/key custody, real runtime grants, session/CSRF/current publisher
   authority, TLS/ingress and browser contracts; no normal accepting provider exists here.
4. Trusted cross-process Marketplace receipt-context contract and authoritative no-write,
   duplicate and private-quarantine recovery interfaces. Unknown evidence must stay pending.
5. Cold-start timing, distributed receipt/application markers, nested deadlines, measured
   settlement margin and aggregate replica/shared-workload capacity validation.

Only the owned prepared verification configuration is implementation-ready. Security-
critical deployment readiness remains false. No live integration acceptance, browser
delivery, refresh, cleanup, session retirement, production activation or deployment is
claimed. No external scanner, CI enhancement or unrelated runbook work was started.

## Change evidence locations

- BFF owner budget contract and acquisition/query checks: `apps/marketplace/server/auth/postgres-admission-custody.ts:26,122–168`; regressions `custody-lifecycle.test.ts:90`.
- Restore retained-ticket check: `src/domain/postgres-fence.ts:207`; terminal constraint: `sql/005_fence_evidence_integrity.sql:3`; real regressions `test/persistence.integration.ts:193`.
- Named owned profile and asynchronous initialization binding: `src/domain/attachment-readiness.ts:5,141`; five readiness groups `test/attachment-readiness.test.ts`.
- Prepared positive combined/listing compositions and measured samples: `test/combined.integration.mjs` and `test/listing-joint.integration.ts`.

Preservation comparison after implementation found no differences in branch, HEAD, index or visible status/untracked inventory for all 35 original worktrees, or in the five original stash object IDs. Only fetched remote refs/objects and this new feature worktree/branch were added. Ignored-file contents were not exhaustively hashed; all tooling writes were directed to this new worktree or owned OS-temp fixtures.
