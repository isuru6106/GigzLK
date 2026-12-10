# Proposed JNP-CANCEL-01 BFF timing hooks

Post-merge follow-up: [awaitable listing lifecycle, atomic receipt and shared
Auth factory contracts](member1-post-merge-wiring-v1.md). That follow-up supersedes
the synchronous-only listing lifecycle signatures below while retaining local
synchronous SQL authority checks and all default-denying activation gates.
The [separate browser admission contract](member1-auth-admission-browser-contract-v1.md)
never treats Marketplace listing closure as Auth admission cancellation.

## Marketplace listing attachment follow-up — 9 December 2026

Worktree `build/member1-jnp-cancel-01-domain-wiring`, branch
`feat/member1-jnp-cancel-01-domain-wiring`, starts at merged main `133b73c` after
#293 / #294 / #295. No applicable AGENTS.md was found. Existing branches, stashes
and worktrees are preserved. The user clarified that the new cancellation target
is a Marketplace job listing, **not** `Claim.jobId` / an Auth recovery job.

On 10 December, Member 4 supported a separate listing domain/namespace using its
#297 PostgreSQL journal and leased reconciliation-worker pattern for further joint
review. This branch exports the listing port; it does not implement or verify a
#297 adapter. Its listing integration tests still use the merged generic SQLite
fence under explicitly synthetic listing authority. Draft publication is authorized;
binding sign-off and activation remain separate.

The new BFF `POST /api/v1/jobs/:jobId/cancel` maps `{expectedRevision}` to the
existing private Marketplace `POST /internal/v1/marketplace/jobs/:jobId/close`.
It closes an OPEN listing under its existing publisher/revision SQL conditions;
it does not introduce a CANCELLED listing state or call Auth admission cancellation.
Auth `CANCEL_LOGIN` / `EXACT_ADMISSION` grants cannot authorize this resource.
`server/jobs/runtime.ts` explicitly keeps `domainAttachmentReady=false` and
constructs only a denying handler. Existing BFF/Auth/Marketplace runtimes are
unchanged. No environment/request field selects an accepting composition.

### Settlement-order and intent-authority correction

`ListingTicket` now also requires `remainingMs()` and `listingClosed()`.
`remainingMs()` is a synchronous read of the current minimum of phase, permit
remaining **minus settlement margin**, and the original captured horizon. It must
never return a raw renewed permit lifetime or the outer 11000ms allowance alone.
`listingClosed()` durably records non-terminal acknowledgement of the exact
publisher/listing/revision close; it MUST NOT settle the cancellation ticket,
release its capacity or allow that known close to be reclassified as rollback.
The listing and Auth admission namespaces remain separate.

The handler keeps the ticket ACTIVE through `store.complete(command,budget,ticket)`.
Only a positively acknowledged BFF completion followed by `confirmed(WRITE_CONFIRMED)`
can finish that ticket. False, lost-ACK, timeout, crash or unavailable authority
leaves the intent/ticket unresolved or UNCERTAIN, with the separately retained
known listing close. Even if the completion actually committed, a missing ACK
returns 503/recovery-pending; a duplicate cannot replace the original ticket or
redispatch listing closure. An expired final disclosure check still withholds
success without rewriting already confirmed settlement.

Both intent store methods require the captured ticket. The SQL wrapper checks
current ticket authority after each control/intent row-lock wait, immediately
before each mutation (after timeout-configuration awaits), and directly before
native COMMIT submission. Pool acquisition and all SQL share one initial horizon
of min(1500ms, request remaining, ticket remaining). A per-acquisition timer caps
the pool wait; a late connection is destroyed before BEGIN and never treated as
proof that prior work settled. Positive per-query client timeouts and refreshed
server statement/lock timeouts fit the current remainder, with 750/250ms ceilings.
No later budget increase restarts the original horizon. Rollback is cleanup that
may outlive expired work authority; it never permits another mutation or releases
an unresolved cancellation guard by itself.

The real listing fixture records non-terminal close evidence separately in its
owned SQLite journal. A fault AFTER actual BFF completion COMMIT proves that the
listing remains CLOSED, BFF completion may be durable, the response stays pending,
the original cancellation guard remains UNCERTAIN, restore transition is blocked,
and explicit duplicate calls do not dispatch another close or release capacity.
This is still a synchronous fixture port, not a #297 PostgreSQL lifecycle adapter
or an approved authoritative reconciliation API. Joint awaitable entry/settlement,
per-ticket receipts and real listing authority remain separate review items.

Local verification for this correction: **116** BFF unit/regression tests,
**22** admission-UI unit tests, **24** real listing HTTP/PostgreSQL integration
groups, **25** Auth/BFF/TLS integration groups and **14** desktop/mobile browser
executions passed, together with typecheck, zero-warning lint and build. The
11 new SQL-wrapper unit tests use driver doubles; the listing integration groups
use direct restricted PostgreSQL LOGIN connections and actual Marketplace SQL,
but retain synthetic listing authority and the SQLite fixture journal. They do
not establish #297 attachment, approved restore authority or runtime readiness.

### Request, quarantine and uncertainty

- Resolve the publisher/session/access token only from server-owned custody.
  Require the exact origin, independent CSRF/publisher permission, canonical job
  ID and strict bounded JSON with only `expectedRevision`. Browser identity,
  token, namespace, worker/grant, proof and admission fields are not accepted.
- `session-quarantine.ts` bridges the merged BFF selection/Auth-current ports and
  durable disabling proof. Missing/unavailable selection or Auth remains pending;
  only confirmed original-scope disabling is labelled QUARANTINED. Selection is
  rechecked after Auth IO and session state is checked before listing work and
  again before disclosure. These checks never enable token/cookie delivery.
- Pre-write 401/403 remain 401/403 (including definitive responses from the
  reviewed private listing endpoint). A backend 409 remains a revision conflict.
  Any 503, network/response ambiguity or uncertain custody returns
  `503 {code:'AUTH_UNAVAILABLE',recovery:'PENDING',session:...}`. No fallback,
  replacement login, new job, revision change or automatic dispatch retry occurs.
- New bounded PostgreSQL `bff_listing_cancel_intent` retains the original
  publisher/listing/revision plus server session/context/epoch/fence association.
  The purpose-separated command hash excludes changing session/lease evidence;
  attempts to rebind the original association fail. Tokens/credentials/grants are
  excluded. Unresolved duplicates remain pending; confirmed duplicates disclose
  completion only after independently current session/disclosure checks.
- Native listing acknowledgement, BFF durable completion, current session and
  permitted browser disclosure remain separate. If session quarantine or ticket
  expiry occurs after the listing closes, its known write is not rolled back or
  reclassified. Final ticket/budget checks follow asynchronous disclosure work.
  A confirmed close is returned only as an allowlisted id/state/revision object.

### Evidence scope and interfaces still requiring joint agreement

`npm run test:listings` owns fresh password-authenticated PostgreSQL databases,
restricted direct BFF/Marketplace LOGINs and a read-only observer. It exercises
the actual BFF HTTP handler, actual Marketplace Nest controller/JWT verifier/
AuthSessionWriteAuthority/conditional SQL, durable BFF intent, the merged
ExperimentFence journal, and the real merged admission-custody disabling reader.
DDL/unrelated-mutation negatives run under those same LOGINs. Lost acknowledgement
is injected AFTER the real listing/reservation write; databases and fence evidence
are stopped and retained together in OS temp, never automatically reset/deleted.

The fixture's Auth session-check endpoint, server-side selection/role/CSRF authority,
listing-ticket provisioning and clock are synthetic. It does not run Auth's domain
session checker or claim a signed deployed service assertion, production identity,
approved listing grant, TLS/ingress, full durable session selection, or measured
replica-wide capacity. Its explicit loopback HTTP permission is fixture-only.
The existing Auth/BFF PostgreSQL/TLS joint suite remains separate evidence.

Before opening a PR, the joint review packet must explicitly identify:

1. **Member 2:** publisher account/session/context binding from real server-side
   custody and current Auth session responses; agreed pre-write 401/403 versus
   uncertain 503 projection; existing `PUBLISH_JOB` permission used by listing close.
   No reuse of a worker's admission-cancellation permission for listing authority.
2. **Member 4:** a separately reviewed listing-specific resource/ticket adapter,
   issuer/provisioner, stable original association, freshness/remaining budgets,
   external restore/settlement authority and reconciliation proof. The test invokes
   the merged generic fence under a labelled LISTING fixture namespace; it does
   NOT claim #295's Auth-specific registered lifecycle adapter accepts listings.
3. **Joint:** current selection/quarantine/disclosure and CSRF custody wiring,
   listing-intent migration/roles/capacity, nested pool/statement/request bounds
   and the cleanup/settlement margin. The listing request accepts the structural
   PhaseBudget interface and a bounded explicit request budget; this does not
   establish the six JNP Auth-coordinator phases for a different domain operation.
4. **Recovery:** authoritative exact-operation reconciliation for pending listing
   writes/intent commits, and independently reviewed local-capacity recovery.
   No timer, missing row, reconnect, new session or restart is a release/reset proof.

No accepting normal composition, live activation, session retirement, merge or
production migration is included. The earlier Auth-admission proposal and review
history below remain distinct from this Marketplace listing follow-up.

Baseline `eaae90f6b8f57d72ecf5b65737b7065daf1e0476`, after merged #290/#291/#292.
Member 1 supports Member 4's nomination as provisioning/key-custody and independent
restore-fence owner for this disposable test scope only. Dedicated provisioning,
migration, BFF runtime, Auth runtime and revoker identities remain separate.
No environment unlock, production registration or real signing key is authorized.

Member 4 is implementing enterTransaction/settleTransaction and permit-margin
hooks; no PR revision or frozen interface was available when these proposed BFF
hooks were requested. They are review inputs for alignment, not an accepting
composition or a replacement for Member 4's settlement authority.

## Allocation correction requiring joint review

The original six allocations totalled **12000ms**, despite declaring 11000ms.
The user selected counterproposal 1: retain 11000ms and reduce reserve to 1000ms.
The draft `JNP_CANCEL_01_PROPOSAL` therefore contains:

| Phase | Maximum ms |
|---|---:|
| BFF authority/current-claim preflight | 500 |
| Signing/DNS/connect/TLS/full request receipt | 1000 |
| Auth application, starting at body receipt | 6500 |
| Response receipt and strict validation | 1000 |
| Conditional BFF completion | 1000 |
| Failure/response reserve | 1000 |
| Total response budget | 11000 |
| Additional settlement observation | 4000 |

This corrects arithmetic; it does not establish measured feasibility or joint
activation approval. `validateJnpBudgets` rejects inconsistent totals and requires
an explicit profile. Its structural validation is not an authority/approval check.
No environment variable or normal runtime selects this profile.

## Proposed server-only interface

`apps/marketplace/server/auth/jnp-deadline.ts` exports `JnpDeadline`, `PhaseBudget`,
`ReceiverHooks` and the draft profile. One instance snapshots/freezes the original
admission claim before asynchronous work. A monotonic clock starts on construction,
before snapshot/preflight work; phase and overall deadlines share that origin.

- `preflight(callback)` supplies a remaining-budget accessor, assertion and shared
  AbortSignal. This phase must cover authority and both durable custody checks.
- `exchange(callback)` supplies a request budget and invocation-bound receiver
  markers: `requestBodyReceived`, `applicationStarted`, `applicationFinished`.
  Receipt begins the Auth application allowance; application-start instrumentation
  does not restart it. Application completion begins response allowance. The
  callback must finish strict response validation before returning.
- `complete(callback)` supplies the conditional-completion budget. The existing
  exact Auth result, independent local disabling, current lease and conditional
  write rules still apply; timing hooks do not validate or authorize those facts.
- Each phase is capped by its own allowance and the original global deadline.
  Old phase contexts cannot borrow subsequent time. Missing, duplicate, late or
  out-of-order receiver markers fail closed. Idle gaps and clock rollback deny.
- `timings()` returns frozen phase/elapsed/remaining numbers only, without grant,
  credential, raw HTTP or business-identity fields. There is no raw remote timestamp
  or browser input API. Receiver markers must come from trusted instrumentation
  bound to the exact invocation, not inferred from fetch dispatch/completion.

The proposed markers are local harness callbacks on the BFF monotonic clock.
Cross-process delivery/correlation, its trust boundary and measurement latency
must be reviewed before a distributed composition uses them. They add no request,
response, assertion or cancellation-wire fields. The native-fetch transport must
use the shared signal across receipt/application/response; a captured request-phase
remaining value is not the whole transport's timeout.

## Settlement limits and missing bindings

Expiry aborts and denies progression; it never establishes rollback or receiver
settlement. `pendingOperations()` tracks only callbacks that are still pending
locally, including after timeout. Zero local promises is **not** proof that Auth's
database work has settled. The observation horizon extends to construction time
plus total plus 4000ms. Its expiry never releases capacity or authorizes cleanup.
Failure reserve is bounded by the original response deadline and cannot extend
grant/lease/permit authority. A committed BFF completion can remain unconfirmed.

These hooks are not imported by `runtime.ts`, `MarketplaceAuth.reconcile`, Auth,
or the existing HTTP adapter. No accepting coordinator composition is supplied.
Required next alignment: map PhaseBudget into authority checks, actual pool/SQL
acquisition/execution and the transport/receiver; bind callback identity to each
request; align Member 4's verified settlement/fence proof and enter/settle lifecycle.
Until then, this does not demonstrate enforcement of the complete 11000ms policy
by current BFF/Auth services. Never wrap legacy ports and assume they obey a
remaining-budget hint or that an AbortError proves their transactions stopped.
Permit-minus-margin admission, final mutation/pre-COMMIT checks, cross-replica
capacity/fencing and post-commit disclosure remain separate owner work and review.

## Connection inventory

`jnp-pool-inventory.ts` exports `readPgPool` and `collectPoolInventory`. Entries
identify service/replica and configured maximum, plus an actual counter sample or
explicit null observation. The report aggregates configured maxima; observed
connections remain null if any registered pool is unobserved. IDs must be unique.
Only labels/maxima/total/idle/waiting are copied; no URL/options/password is read
or emitted. All outputs are defensive frozen snapshots.

The composition must register **every** BFF/Auth/revoker/provisioner/admin/shared
pool. With #296, Auth discovery/replay, grant reads and explicitly attached drivers
share `DatabaseService.pool` (configured maximum five); count that pool ONCE per
service instance, not as two five-connection pools or one pool per Prisma wrapper.
Independently authenticated revoker, journal/worker/operator, BFF and Marketplace
pools remain separate and must be included across every replica. The old fixture's
separate discovery/driver inventory is historical evidence, not the #296 topology.
This is not automatic discovery
or a simultaneous distributed snapshot; an omitted pool cannot be discovered by
this helper. It does not enforce aggregate capacity. The existing real PostgreSQL
test observes the two borrowed restricted BFF connections; it is partial inventory
evidence, not the complete two-replica experiment measurement.

## Verification scope

Twelve new unit groups cover allocation arithmetic, immutable identity, boundary
order, each phase timeout, late settlement, isolation/concurrent reuse, clock/idle
expiry and sanitized/incomplete inventory. Fake timers and controlled promises
are synthetic timing evidence. Existing real PostgreSQL/Auth/TLS integration
remains separate; its pool identity test now exercises actual inventory counters.
No real receiver deadline, independently protected permit/fence, complete pool
catalog or accepting joint composition is claimed. Normal providers still deny.

## Proposed custody lifecycle attachment for #293 / #295

Static alignment uses #293 `ee2694833501a23ef7f798e63d75744f08bc63e8` and #295
`f10fe56bd7accf9c7073b89def8276afd8553f85`. The latter's README and composition
correctly distinguish fixture transactions from domain attachment and keep
`domainAttachmentReady: false`. This review does not run or approve its fixture
executor, independently protected authority, or environment activation.
No blocking issue was identified in those two requested files for their stated
additive fixture scope. Full domain attachment remains blocked as described below;
Member 4's database/restore review and Member 2's Auth implementation are separate.

`postgres-admission-custody.ts` now exports `CustodyTransactionLifecycle`,
`CustodyTransactionContext`, and `CustodyTransactionHooks`. An optional fourth
constructor argument supplies an explicitly reviewed server-only provider. No
runtime selects it. Existing restore denial remains the constructor default;
omitting this experimental port does not establish protected settlement fencing.
`jnp-deadline.ts` re-exports that actual `PostgresAdmissionCustody` class and the
port types, so #295's existing `loadMemberHooks()` can discover the adapter without
copying its implementation. This export does not construct it or promote readiness.

| Hook | Domain call site / provider obligation |
|---|---|
| `enterTransaction(context)` | Before pool acquisition. Persist the original-operation entry and bind a fresh invocation/permit. |
| `afterRowLock()` | Immediately after each completed `FOR UPDATE`, including control and custody locks; revalidate current authority after waits. The separate database-clock lease query still follows the custody lock. |
| `beforeFinalMutation()` | Immediately before every internal INSERT/UPDATE/DELETE, including conditional completion. Validate permit, phase and original scope; this does not replace SQL lease/fence conditions. |
| `beforeCommit()` | Synchronous check directly before the driver's COMMIT call, with no intervening await. Enforce remaining permit lifetime minus measured settlement margin and remaining phase budget. |
| `settleTransaction(outcome)` | After a validated COMMIT/ROLLBACK command acknowledgement, or `NOT_STARTED` when acquisition failed before BEGIN. Provider durably records the corresponding entry's settlement. |
| `afterCommit()` | After recording known COMMIT, before disclosure. Withhold late/unauthorized success; failure here cannot reclassify committed work as rollback. |
| `uncertain()` | Lost COMMIT acknowledgement, unconfirmed rollback or settlement-journal failure. Preserve the external entry and original identity; never infer settlement from socket closure or timeout. |

Context is frozen and allowlisted: operation name, immutable original BFF binding,
and the immutable claim (job/fence/admission) for current/disabled/completion paths.
Earlier custody operations have `claim: null` and must be bound by the provider to
their original operation before lease acquisition. Context contains no credentials,
worker proof or grant secret. Hooks are captured/bound before asynchronous work;
providers must not reuse another invocation's entry capability. All checks are
synchronous local calls, with no network IO while database locks are held.

Member 4's composition must validate this context against its snapshotted original,
map the operation to the appropriate stage, and retain its own exact entry/permit
capability. `NOT_STARTED` is evidence of no submitted BEGIN, not an invented wire
outcome. Only the live owner/provider may translate that fact to its settlement
journal. Provider entry failure must not orphan an unreported entry. Provider
settlement must durably record before returning; matching identifier strings are
not reconciliation authority. A later fresh-authority, exact-entry reconciliation
belongs to the independent provider, not browser callbacks or this constructor.

The BFF now quarantines its local slot on a submitted COMMIT with lost acknowledgement,
even if a subsequent ROLLBACK could acknowledge. It never issues that misleading
ROLLBACK. Quarantine has no automatic timer/release API. External settlement and
operator-reviewed capacity recovery are still required. A confirmed late commit
can release settled capacity while its business result remains undisclosed.

This port does not itself shorten pool acquisition or per-statement SQL limits to
the phase/permit remainder. Those bindings, admission-time margin enforcement,
trusted receiver correlation, Auth's equivalent lifecycle call sites in #293,
and a simultaneous full BFF/Auth/fence run remain blockers to domain attachment.
Do not set `domainAttachmentReady` based on these exports alone. The fixture
executor in #295 is not a substitute for the domain transaction wrappers.

Eight driver-double groups verify lifecycle ordering, pre-mutation/precommit/lock
denial, late known commit, lost acknowledgement, rollback and journal uncertainty.
Three additional real PostgreSQL groups exercise restricted-LOGIN conditional
completion and mutation/precommit denial with original-scope reconfirmation. The
existing lost-COMMIT test also checks the new uncertain hook and retained slot.
These callbacks are synthetic authority: no Member 4 durable fence is attached.

For joint review, Member 2 must provide equivalent hooks inside the actual Auth
writer transaction, not around its outer Promise. Member 4 must agree the adapter
from these closures to its entry/permit capabilities, including `NOT_STARTED`,
post-commit freshness/disclosure policy, and operation/stage mapping. Repeated BFF
read transactions must use distinct transaction invocation identities; #295's
fixed per-coordinator invocation/stage pair must not be reused as a new journal
entry. That distinction must not change the original business operation, admission,
job or fencing identity. A reconciliation may settle the exact retained entry
using fresh independent authority, without replaying the uncertain mutation.
An empty `settlementStatus().unresolved` list is not proof that domain work ran or
that conditional BFF completion occurred. No readiness flag should be promoted.
