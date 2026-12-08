# Marketplace BFF minimum login slice — review candidate

Latest cancellation supplement, baseline `230f046`:
[isolated durable PostgreSQL custody and real joint tests](member1-durable-admission-custody-v1.md).
This adds cancellation-only persistence; general login custody and runtime
activation remain unavailable. Earlier milestones below retain their own evidence.

Updated: 7 December 2026, Asia/Colombo. Owners: Member 1 BFF; Member 2 Auth;
Member 4 infrastructure/security. **Not an approved live authentication protocol.**

Foundation: [PR #270](https://github.com/isuru6106/GigzLK/pull/270), original base
`d99f767`. BFF implementation `6ef0c8e` was submitted as stacked
[PR #272](https://github.com/isuru6106/GigzLK/pull/272); `isuru6106` merged it into
the foundation branch at `9ce0817`. PR #270 was subsequently merged by the
repository owner into main at `1d1fc23`. Follow-up branch
`feat/member1-bff-pre-admission` starts at main `84ba403`. This does not approve
production authentication. Member 2's proposed sequence below is for joint review.
Follow-up implementation `3a47200`: [review PR #275](https://github.com/isuru6106/GigzLK/pull/275),
published as draft. No accepting store or Auth transport is supplied.

## Source evidence

Original pre-fence Auth review: **8f23b642e10a094d0f68bb974fd62eb8917720ba**,
then identical to foundation `595be1f`. The follow-up review at `a27a51f` covers
Auth PR #280's new fence/migration; see
[admission-fence review](member1-admission-fence-review-v1.md). The original
workflow/reference observations below remain distinct from that new primitive.

- `services/auth/src/sessions/marketplace-login-contract.ts` defines internal
  binding, access-only issuance, historical outcome and cancellation results.
- `marketplace-login-workflow.service.ts: MarketplaceLoginWorkflowService.login`
  snapshots credential fields, resolves admission once, spends verification
  ownership before password verification, and issues using that same binding.
- `marketplace-login-issuance.service.ts: MarketplaceLoginIssuanceService.issue`
  and `auth-admission-session.service.ts: AuthAdmissionSessionService.issueAccess`
  sign and persist under the admitted-session transaction; no replayable token
  response or refresh credential is retained. Signing/permission/expiry errors
  deny; uncertain commit acknowledgement cannot return credentials.
- `marketplace-login-reference.service.ts: MarketplaceLoginReferenceService.lookup`
  separates historical attempt state from current session validity. Its
  `logout` calls `auth-session-recovery.service.ts: cancelAttempt`, which updates
  associated-session revocation and terminal attempt cancellation in the same
  Auth transaction. This fences late issuance; an uncertain response confirms
  neither cancellation nor revocation.
- `MarketplaceLoginWorkflowAuthority`, `MarketplaceLoginIssuanceAuthority` and
  `MarketplaceLoginReferenceAuthority` default-deny. These services are absent
  from `services/auth/src/app.module.ts`; they have no HTTP controllers.
- **Actually registered:** `MarketplaceSessionCheckController.check`,
  `POST /internal/v1/auth/session/check`, verifies the user token and current
  database state through `MarketplaceSessionStateService.checkVerifiedClaims`.
  It uses `InternalAuthHttpService.execute` for independent service assertion
  admission and permissions. Deployment/key grants and BFF transport remain
  separate prerequisites. An allowlisted path in `assertion-operation.ts` does
  not itself register a route.
- Other registered controllers: health, registration, verify-email and JWKS.
  Older issuance/internal-session/access-token/platform documents have stale
  implementation summaries; their unresolved proposals remain unresolved.

The corresponding Auth `*.service.spec.ts` files were inspected. Their
documented PostgreSQL/unit totals were **not rerun** in this milestone.

## Candidate contract matrix

Every browser response is rebuilt from a fixed allowlist, with no-store and no
Auth headers, cookies, internal IDs, dates, errors or credentials forwarded.
Browser code vocabulary below is a Member 1 candidate, not an agreed Auth wire.

| Browser operation / BFF route | Actual Auth operation | Authority and request mapping | Safe response / errors | Recovery and enablement |
|---|---|---|---|---|
| Explicit login: POST `/api/v1/auth/login` | Internal `MarketplaceLoginWorkflowService.login(proof,input)` only; **no mounted login endpoint** | Exact configured Origin, reviewed CSRF and independently validated original context/payload grant; browser fields **only email,password**. Server resolves pre-admission caller/context/BFF binding, separate service audience and MARKETPLACE application. Persist BFF intent before Auth; persist namespace/component before admission and returned attempt before verification, as detailed below. | Production 503 AUTH_UNAVAILABLE. Candidate errors: 400 INVALID_REQUEST, 403 ORIGIN_DENIED, 409 SIGN_IN_RECOVERY_REQUIRED, 401 INVALID_CREDENTIALS, 503 SIGN_IN_UNCONFIRMED. Even synthetic custody confirmation returns 503 AUTH_DELIVERY_NOT_ENABLED; no login cookie or authenticated-success claim. | No credential retries/replay or replacement. Require reviewed admission/payload authority, live Auth wire, rate/time budgets, durable encrypted custody and approved continuity/delivery before enablement. |
| Current session: GET `/api/v1/auth/session` | Registered private POST `/internal/v1/auth/session/check` | Authenticated context must resolve via authoritative custody, with read-time expiry and exact session/generation/epoch. Access token stays server-side; separate assertion service audience mandatory. Recheck local selection after Auth IO. | Production 503 AUTH_UNAVAILABLE. Synthetic accepted ports may return 200 `{code:"AUTHENTICATED"}` or 401 SESSION_UNAVAILABLE. No roles/permissions implied. | No transparent refresh and no fallback cache. Missing/denied/unavailable data does not permit replacement login. Transport, keys, grants and real store still absent. |
| Logout: POST `/api/v1/auth/logout` | Internal `MarketplaceLoginReferenceService.logout(proof,attemptId)` only; **no mounted reference-cancellation endpoint** | Exact Origin + reviewed CSRF + validated authenticated context and original association; no body IDs. Atomically disable/fence, conditionally delete ciphertext and preserve reconciliation intent **before** Auth cancellation. | Production 503. Candidate: 503 LOGOUT_UNCONFIRMED; 202 BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING only after confirmed local disabling; 200 LOGOUT_COMPLETE only after confirmed Auth cancellation and conditional durable completion. No Set-Cookie deletion. | Reconcile original attempt with an independent worker grant after user-credential deletion. Unknown/missing state stays pending. No context reactivation. Requires approved cancellation wire and durable store/worker authority. |
| Internal historical lookup — **no browser route** | Internal `MarketplaceLoginReferenceService.lookup(proof,attemptId)` only | Separately authorised READ_LOGIN_OUTCOME with persisted original binding; method returns only history/current-validity metadata | Not an authentication credential or a replacement-login permission | Required public disclosure/wire schemas remain open. No invented general status endpoint. |

Unsupported methods return 405/no-store. Login accepts strict UTF-8 JSON only,
bounded to 4096 bytes; duplicate keys, comments, trailing commas and unknown
fields are rejected. These are candidate BFF budgets to review, not new Auth
limits. Logout rejects any request body. Origin comes from server configuration
`MARKETPLACE_BFF_ORIGIN`, never Host/Forwarded/browser selectors. Configuring it
cannot enable auth: CSRF, context, payload, storage and Auth adapters still deny.
No CSRF bootstrap or cookie scheme is invented.

## Implemented boundary and exact remaining work

`apps/marketplace/server/auth/ports.ts` defines the candidate authority, custody
and Auth ports. `orchestrator.ts` orders reserve/dispatch/custody, authoritative
session checks, disable/cancel and fenced reconciliation. `http.ts` bounds and
allowlists requests/responses. `denied.ts` is the only production composition
through `runtime.ts`; every port denies. Imports are marked `server-only`.

**Not implemented:** accepting browser/grant authority; BFF PostgreSQL schema or
transactions; authenticated encryption and key lifecycle; service assertion
signer or HTTP transport; cookie/bootstrap/delivery; production worker leases,
retry scheduler, acknowledgement/outbox writers, cleanup and restore fences.
No process-local production credential fallback, mock adapter, auto-refresh or
business-mutation replay exists. Access credentials in isolated tests are
synthetic transient values, not an encryption/persistence implementation.

### Proposed pre-admission sequence (not live enablement)

The earlier already-admitted-only interface is replaced by three non-secret
types in `ports.ts`: `PreAdmissionBinding`, `AdmissionBinding`, and `Binding`
(the admitted association). BFF `operationId`, `bffEpoch`, `selectionGeneration`
and `operationFence` remain separate from `admission.namespaceId`, Auth `epoch`,
`attemptComponent` and returned `attemptId`. None grants authority.

1. Resolve the original browser context/action; validate exact Origin, CSRF and
   the proposed caller/context/payload authority. Resolution creates no Auth state.
2. `CustodyStore.reserve` must commit the BFF operation and unresolved recovery
   intent before any Auth call. The real store is still not implemented.
3. `AuthPort.namespace` gets Auth's current namespace/epoch. Generate one original
   attempt component, then conditionally commit all three with
   `CustodyStore.prepareAdmission` before asking Auth for an admission reservation.
4. `AuthPort.reserveAdmission` returns transient admission authorization;
   `consumeAdmission` uses that original component once. No automatic retry.
5. `CustodyStore.associateAttempt` must commit the returned non-secret attempt
   association before verification. EXISTING consumption supplies no fresh claim
   and cannot restart verification. Uncertain association never dispatches it.
6. Independently require `Authority.requireVerificationBinding` for that exact
   persisted caller/context/attempt/payload association. Only then pass
   `namespaceId`, `attemptComponent`, `attemptId` and the **transient**
   `verificationClaim` to the server-only login adapter. A claim or payload
   snapshot is not the missing authorisation proof.

Every uncertain stage stops with the original recovery intent unresolved.
No new component/attempt, password verification, consumption retry or credential
reconstruction is authorised. For known namespace/component but unknown attempt,
the candidate now includes an isolated admission-cancellation port corresponding
to PR #280. It requires independently confirmed local disabling and current
CANCEL_ADMISSION worker authority, exact echoed original scope, then conditional
completion. Unknown namespace/component remains unresolved with no dispatch.
An isolated cancellation transport is now implemented, with no runtime selection;
accepting grants and real local fencing remain unimplemented. Do not manufacture
an attempt ID. See the
[source review and recovery matrix](member1-admission-fence-review-v1.md).

Admission authorization and verificationClaim are separate transient results,
absent from every store/claim input. Explicit metadata snapshots strip unknown
fields. No claim/password/access credential is written to reconciliation.
`Authority.requireHistoricalDisclosure` and `requireRecovery(...,'CANCEL_LOGIN')`
are separately scoped against the persisted original association; the new
unknown-attempt admission fence uses CANCEL_ADMISSION, not disclosure authority.
Accepting
worker identity/issuer/freshness/independent-revocation proof remains open and
cannot depend on deleted user credentials.

Most ports still describe server-domain values without transports. Auth now
mounts admission cancellation as well as session check, but its recovery runtime
remains default-denying. The isolated BFF cancellation adapter follows the merged
six-field wire; it has no date fields. Other login/admission/reference transports
remain absent. Secure bootstrap, payload proof, persistence and cookie delivery
are not established. See the current [adapter review](member1-admission-fence-review-v1.md#cancellation-adapter-follow-up--8-december-2026).

The store ports require atomic reservation plus recovery intent, conditional
activation and atomic disabling/deletion/job creation. Comments/types and the
single-process state model **do not establish those guarantees**. Auth accepts
only a reviewed cryptographic/persisted authority adapter; the BFF cannot
substitute application identifiers or its structural binding checks for it.
Current-session success is a point-in-time check, not a future permission grant.

Before any credential-bearing transport exists, require exact allowlisted POST
targets, configured private-gateway CA/TLS validation, redirect rejection,
bounded responses/timeouts and fresh service assertions for permitted transport
attempts. Service assertion audience/permissions remain distinct from MARKETPLACE
session authority. A new assertion never permits another password verification.
Cancellation has an isolated HTTP adapter with these bounds; no signing
implementation, production grants or accepting runtime wiring is supplied.

Before production or an accepting adapter: Members 1/2/4 must review browser
bootstrap/reload/tab continuity, context linkage/cancellation authority,
payload binding, independently revocable recovery grants, delayed cookie/result
ordering, database isolation/fencing, encryption keys/rotation/loss, restore
authority independent of an old backup, quotas/retention/timeouts and the
[reference inventory](marketplace-bff-session-reference-inventory-v1.md).
Re-login requires confirmed durable local fencing, authoritative terminal
Auth cancellation/revocation and fresh credential entry. This slice does not
expose or authorise replacement login. The 24-hour proposal is not refresh grace
or permission to discard unresolved reconciliation. Acknowledgement is custody,
not browser receipt. Admin is excluded and remains a separate identity/audience.

## Verification

`npm run test:bff`: 51 passing **synthetic state-model and in-process Web
Request/Response handler tests**. Includes separate audience/caller checks,
payload-authority rejection, duplicate dispatch, lost reservation/Auth/custody
acknowledgements, history vs validity, anonymous separation, expiry/no fallback,
logout/activation execution orders, pending revocation and stale worker denial.
New cases cover ordered pre-admission persistence, uncertain reservation/
consumption/association, EXISTING consumption, namespace/epoch/component mismatch,
secret exclusion and adapter mutation, separate disclosure/cancellation and late
association fencing. The shared test-only model is `server/auth/test-model.ts`.
It tests no cookie installation; no cookie writer exists.

`npm test`: those tests plus 12 Playwright executions: 8 actual browser journeys,
2 fixture-mapping executions and 2 production-route HTTP denial checks using
Playwright's request client. The last two are **HTTP tests, not browser login**.
Historical baseline: clean `npm ci`, typecheck, strict lint and build passed. Hosted
[run 47816151561](https://github.com/isuru6106/GigzLK/actions/runs/47816151561)
passed both frontend jobs at `6ef0c8e`; see Member 1 progress for current follow-up
build/browser/hosted evidence. These historical runs do not verify the refactor.

No real BFF database/concurrency, Auth integration, signing, key-management,
backup/restore or browser cookie-ordering tests ran. Those require reviewed
implementations and disposable resources before enablement.
