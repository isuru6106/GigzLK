# Member 3 Phase 2 Slice 2 — partial reviewed non-production composition

Baseline: `c0b8f83cba5eef96865bcc639a8f4306dacb22bb`, the merge of PR #319,
13 December 2026. PR #319 includes `d809710`, `071967d` and `bae52d6`.
This increment is **partial**: real Operations Auth/Contract lookup composition,
closed-profile checks, gated sandbox-provider selection and deterministic financial
commit-order regressions. It is not completed five-service authority wiring,
production activation, or an authorization-policy acceptance.

## Repository contract findings

The [merged Member 2 runtime contract](member2-phase2-runtime-wiring-v1.md)
explicitly leaves creation/activation/completion/Payment grants and exact approval
lookup pending. Contract acceptance is not completed work. Its existing native
composition authorizes Operations assignment reads only, not Record Acceptance,
schedule mutation, offers, replacement handoff or financial operations.

| Adapter/receiver | Reviewed identity, method/path and proof | Current result / missing owner contract |
|---|---|---|
| Operations → Auth | Existing registered Operations issuer/subject; separate Auth audience; `POST /internal/v1/auth/session/check`; service assertion in Authorization, delegated access token in JSON body, user audience exactly `marketplace` | Actual Java client composed and rehearsed against real Auth. Registration plus current delegated session is not domain action permission. |
| Operations → Contract | Same independently registered Operations service, distinct Contract audience; `GET /internal/v1/contracts/assignments/{UUID}`; receiver action `READ_ASSIGNMENT`, exact path/method/resource and durable assertion replay | Actual Java client + PR #319 `createReviewedContractComposition` receiver rehearsed. Returns only assignmentId, contractId, workerAccountId, publisherAccountId, state, revision, acceptedContractRevision. |
| Operations inbound/mutations | No reviewed accepting inbound service/delegation/current action receiver composition is supplied by #319 | Still denied: OpsMutationAuthority, ScheduleHttpAuthority, mutation ScheduleWorkerAuthority, ReplacementAuthority. Local independent admission and schedule policy remain fixture inputs in the rehearsal. |
| Replacement → Application/Contract | No reviewed HTTP submit/lookup grant or exact operation recovery schema in #319 | ReplacementTransport remains unavailable. Never substitute READ_ASSIGNMENT for a mutation or resend an uncertain operation. |
| Payment approval/release | Payment-specific service/delegation registration, financial action permission, exact current completion lookup and disclosure authority absent | PaymentMutationAuthority, Payment session/assignment/completion ports remain denying. Exact persisted assignment/Contract/submission/approval binding and post-lock checks are preserved. |
| Refunds/withdrawals | No reviewed caller registration/action/resource/custody/provider transfer contract | MoneyMovementAuthority and MoneyMovementRecovery remain denying. Reservations and unknown-outcome recovery remain unchanged. |
| OnePay sandbox | Existing fixed HTTPS v3 checkout and known-transaction status adapter; server-owned app configuration | Explicit non-production provider selection only. Collection authority and callback verifier remain denying. No new callback token algorithm, lost-create lookup or idempotency capability is invented. |
| Chat HTTP/Socket.IO | No reviewed Chat caller/delegated-session registration or current conversation membership receiver | Existing HTTP/Socket authorities deny. Successful Auth or Contract lookup cannot authorize room membership. |
| Notification inbox/intake | No reviewed recipient admission or producer identity-to-event-namespace mapping | Existing recipient/producer authority denies. No consumers, workers, external email or push are started by profile selection. |
| Reviews | No reviewed completion-eligibility lookup, reviewer/reviewee policy, rating/duplicate/visibility authority or PRIVATE_ML_APPROVED disclosure contract | Existing eligibility/submission/disclosure ports deny. No private listing, reputation or ML disclosure is activated. |

Members 2/3 own action/resource and accepted-completion contracts. Member 4 and
service owners own registration/replay/restore/operational coordination; Member 1
owns BFF/browser response and disclosure integration. These are concrete missing
dependencies, not hidden accepting stubs.

## Operations composition

`ReviewedOperationsComposition.open(settings, springEnvironment, localPolicy)`
is explicit host construction, not an automatically accepting Spring bean.
It requires all of:

- `OPERATIONS_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION` in settings and the actual
  Spring Environment; active `test` or `development` profile, no `prod`/`production`
  profile, no production NODE_ENV. Runtime checks repeat the actual profile/control
  and independently supplied synchronous local registration policy.
- Existing Operations client configuration: `OPERATIONS_AUTH_SESSION_CHECK_URL`,
  `OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL`, `OPERATIONS_SERVICE_ASSERTION_ISSUER`,
  `OPERATIONS_SERVICE_ASSERTION_SUBJECT`, `OPERATIONS_SERVICE_ASSERTION_AUDIENCE`,
  `OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE`,
  `OPERATIONS_SERVICE_ASSERTION_KEY_ID`,
  `OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE`. No key/registration is provisioned.
- A separate local policy checking current service registration/resource scope;
  explicit `requireScheduleRead` remains denying unless independently supplied.

Use `forInvocation(verifiedPrincipal, delegatedToken, assignmentUUID)` only after
independent inbound admission. The invocation pins service/account, exact resource
and delegated credential in private final fields. Its string projection is
redacted. It is not a singleton authorization decision or global mutable token.
Each lookup resolves a current Auth session, checks admitted account, obtains a
fresh exact Contract context, requires participant binding, and checks the session
again before returning. Revoked/expired sessions, changed session identity,
withdrawn registration/policy and unavailable dependencies prevent disclosure.
Assignment and accepted Contract revisions remain distinct.

`workerLookup()` exposes lookup-only resolution scoped to that invocation. It is
**not** registered as the mutation `ScheduleWorkerAuthority`. `scheduleRead()`
composes the existing one-use listing authorization, independent inbound verifier,
current local read permission and supplied schedule policy. It pins the service,
token, account and resource across query and final disclosure. Neither API grants
schedule creation/rescheduling/attendance or replacement mutation permission.
Production mutation beans and security route gates are unchanged.

Outbound assertions remain RS256, RSA ≥2048 bits, exact registered kid and
issuer/subject/audience, type `gigzlk-service-assertion+jwt`, fresh 32-lowercase-hex
jti per call, 30-second expiry. Receivers consume replay once; repeated local
checks do not replay inbound admission. Exact local identities are documented in
Member 2's contract, not reused as grants for other services. Auth/Contract calls
retain their existing 3-second bounded bodies/deadlines, HTTPS-or-loopback origin
restrictions, no redirects, strict no-store JSON and no hidden business retry.
There is no newly accepted aggregate end-to-end request deadline or cross-service
commit fence.

`SESSION_INVALID` is reserved for authoritative user-session rejection. Outbound
Auth proof/grant rejection becomes AUTH_UNAVAILABLE; Contract proof/grant rejection
becomes CONTRACT_UNAVAILABLE at this composition boundary. Upstream codes remain
distinguishable in existing client/error mapping tests and are never credentials
or end-user SESSION_INVALID. Missing assignment lookup does not authorize creation.

## Profile checks in all five services

The selectors `PAYMENT_RUNTIME_PROFILE`, `OPERATIONS_RUNTIME_PROFILE`,
`CHAT_RUNTIME_PROFILE`, `NOTIFICATION_RUNTIME_PROFILE`, `REVIEWS_RUNTIME_PROFILE`
accept only DISABLED (default) or REVIEWED_NON_PRODUCTION. Nest profiles require
explicit test/development NODE_ENV; Java profiles require actual test/development
Spring profiles. Reviewed-only selection rejects production and malformed/missing
deployment context. The normal Nest startup hooks/Chat entry point/Java startup
beans validate configuration; **profile selection alone installs no accepting
authority**. Do not advertise these guards as completed Auth/JWKS integration for
services without receiver registrations.

No mutation control, producer registration, outbox capture/publication setting,
consumer switch, dispatch worker, restore authority or database permission is
enabled by these selectors. Existing production health and business route guards
remain intact. In particular Reviews PRIVATE_ML_APPROVED remains unavailable.

## OnePay provider selection and recovery

`createReviewedSandboxProvider` is used by the existing request-local
OnePayHttpFactory; the factory still creates the denying collection authority and
callback verifier. Enabling a provider cannot bypass either authority.

Explicit provider selection requires PAYMENT_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION,
test/development NODE_ENV, ONEPAY_SANDBOX_ENABLED exactly true, ONEPAY_MODE exactly
sandbox, and the existing validated app/token/hash/return URL/origin/timeout config.
ONEPAY_SANDBOX_APP_CONFIRMED and ONEPAY_V3_WIRE_CONFIRMED must both be true. These
flags record required out-of-band review, not proof of an approved grant. Invalid,
incomplete, conflicting or changed controls fail closed. Default/disabled selection
has no provider I/O. Production cannot activate this wrapper.

Tests use synthetic HTTP only; no provider transaction is made. The wrapper checks
profile/configuration before and after each call. Known-transaction reconciliation
uses only existing `/v3/transaction/status/` with original app/transaction identity;
the collection repository/service retain durable reservations and lookup-first
recovery. Timeout/malformed/unavailable responses remain pending. No original
provider transaction ID after a lost checkout creation remains unresolved—there
is no invented reference search, resend, refund/payout adapter or callback token
verification. Existing live Payment funding and ledger activation remain denied.

Provider contract references retained unchanged:
[OnePay payment API](https://docs.onepay.lk/api-documentation/payment-api).
This PR adds no new provider capability or cryptographic interpretation.

## Deterministic financial commit-order regressions

The Payment PostgreSQL suite pauses transaction A **after** its Payment/worker
lock, starts B, observes B's PostgreSQL Lock wait in pg_stat_activity, then releases
A's commit barrier. A polling delay is never proof of the wait. Every barrier is
bounded and released/awaited in finally. Tests run the opposite ordering too for:

- competing partial refunds, including retained independent and legacy holds;
- whole-payment release versus refund reservation;
- competing worker withdrawals;
- definite refund/withdrawal failure restoration versus a new reservation;
- current authority revoked during a confirmed worker-lock wait.

Assertions cover committed reservations, outcomes, no second operation/overdraft,
balanced append-only journals and retained hold restrictions. These tests exposed
a genuine serializable-COMMIT retry gap: Prisma can throw DriverAdapterError
TransactionWriteConflict directly with SQLSTATE 40001/40P01. The classifier now
recognizes only those known transaction-aborted states in addition to existing
Prisma wrappers. Ambiguous disconnects, other SQL errors and authority failures
are not retried. Existing bounded transaction retries rerun current authorization;
provider observation stays outside transaction retries.

## Verification evidence and limits

Current local results are recorded in Member 3's primary checklist and progress
record. Distinguish four kinds of evidence:

1. Synthetic adapter/HTTP unit and denial tests. They exercise failure/profile
   behavior, not external receiver registration or accepted domain policy.
2. Real PostgreSQL concurrency, migration, journal/reservation and restart tests.
3. `node infrastructure/member3/operations-authority-rehearsal.cjs --reuse-dependencies`:
   actual Auth and PR #319 native Contract runtime, ephemeral RSA keys/registrations,
   persisted sessions/replay, Java composition, audience/resource/participant
   denial, concurrent invocation isolation, grant withdrawal and receiver recreation.
   Inbound Operations proof and local domain policy/schedule storage remain explicit
   fixtures; no live mutation or browser authority is claimed. Owned databases are
   torn down; no shared credentials or volumes are touched.
4. Hosted PR CI is separate evidence and must be reported from GitHub, not inferred
   from local passing counts. No live deployment/provider acceptance was run.

The initial parallel Operations deadline test and Chat entry-point startup test
failed under build load. They were rerun separately with their unchanged deadlines;
passing reruns do not erase the recorded execution failures or enlarge budgets.

## Next unblocked work / exact remaining gates

This PR must remain Draft while these material dependencies prevent the requested
complete runtime slice:

- Member 2 + Member 3: Payment-specific service registration/session permission,
  exact approved-completion lookup and accepted Contract revision naming; distinct
  mutation/disclosure permissions and current authority/hold/cancellation fencing.
- Members 2/3: Operations inbound service/delegated-proof registration and action
  policy for create/reschedule/attendance/emergency; accepted-offer and linked
  replacement submission/lookup/idempotency receipts. READ_ASSIGNMENT is insufficient.
- Members 2/3/4: Chat membership lifecycle; Notification recipient and producer
  namespace grants; Reviews completed-work eligibility/reviewer/reviewee/moderation
  and private disclosure; registrations/replay/custody/freshness/restore budgets.
- OnePay sandbox access/wire acceptance, v3 callback authentication and lost-create
  recovery evidence. No live funding/payout authority is supplied by sandbox flags.
- Member 1 with owners: BFF/UI responses, error/disclosure contracts and joint
  non-production acceptance after the above receivers/policies exist.

No production access, real-money charge, payout, public tunnel, merge or deployment
is authorized or performed by this increment.
