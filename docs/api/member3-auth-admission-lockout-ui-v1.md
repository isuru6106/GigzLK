# Auth admission cancellation and quarantine UI

Status: isolated proposed-schema wiring, December 10, 2026. No live attachment.
AUTH-UI.1 merged in #298 (`18f15c7`, merge `4d75d6c`). AUTH-UI.2 starts from
Draft #300 at exact source `f4f4079f65ecda31590a5256ac3f3f8c052bb6f9`, based on
#299 (`c50721d`). Parent #300 merged as `a24c531`; the feature was rebased there,
then onto main `3683fc2` after #302 advanced the Auth journal/driver. PR #301
targets main. Root main, its pending documentation
audit and other worktrees are preserved. Ready/merge is authorized only after
rebased local verification and hosted CI pass; live attachment remains excluded.

## Read-only contract review: PASS for the proposal

Reviewed the [Member 1 browser contract](member1-auth-admission-browser-contract-v1.md)
and [exported schemas/mapper](../../apps/marketplace/lib/auth-admission/bff-contract.ts)
against #298's UI boundary. All five questions have compatible proposed answers:

| Question | Verdict and exact boundary |
|---|---|
| Separate cancel/reconcile | PASS: separate POSTs under `/api/v1/auth/admission/`, each exact `{scope}`; reconcile is read-only and cannot create readiness, cancel, grant authority or allocate operations. Origin, Fetch Metadata, CSRF and server disclosure authority remain independent requirements. |
| Bootstrap/original ownership | PASS: GET context reads protected existing custody and returns `{code,scope,previousScope,csrfToken}`. An opaque UI scope is not authority. Missing context or lost acknowledgement cannot allocate another operation. |
| Combined completion | PASS: exact `ADMISSION_RECOVERY_COMPLETE` needs confirmed Auth cancellation, independent BFF disabling and completed BFF recovery. Bare 200, Auth-only status, `LOGOUT_COMPLETE` and `JOB_CLOSED` are rejected. |
| Separate readiness/handoff | PASS: reconcile alone may disclose current `REPLACEMENT_SIGN_IN_READY`. Explicit POST replacement uses `{scope,readinessId}`, revalidates authority server-side and reserves a quarantined next context. No credentials or automatic login. |
| Denial/cross-tab/retention | PASS: 401/403/503 retain lockout; missing evidence is pending. Cross-tab hints cannot establish success/authority. Unresolved ownership has no automatic expiry/reset. |

This is proposal compatibility, not joint policy/custody approval or live
acceptance. Concrete #298 gaps addressed here: no retained readiness selector or
expiry; a zero-argument callback could not verify a reserved next context; no
exact browser bootstrap or handoff decoder. #300 exports static bootstrap/handoff
types rather than runtime validators; the client now validates those strictly.
No shared Member 1 schema/server/job file is modified. Numeric policy and custody
approval remain explicitly open below.

## Exact frontend contracts

Files live under `apps/marketplace`:

| Export | Contract |
|---|---|
| `bootstrapAdmissionContext(options?)` | Bounded GET of existing context; returns `{kind:'context',context:AdmissionBootstrap}` or pending/unauthorized/forbidden. Does not allocate, cancel, sign in or clear locks. |
| `createAuthAdmissionClient(context, options?)` | Takes the validated bootstrap context. Options are `readiness?`, `fetcher?`, `timeoutMs?`, `now?`. `uiEnabled` and `domainAttachmentReady` both default false; no runtime provider enables them here. Default 15000ms is a client deadline, not an accepted readiness/retention policy. |
| `AuthAdmissionClient` | Immutable `scope`, `ready`, `initialQuarantine`; `cancel()`, `reconcile()`, `bootstrap()`, `replace(proof)`. Outcomes are typed frontend results, not additional wire fields. |
| `ReplacementProof` | In-memory `{readinessId,expiresAt}` copied only from an exact, current reconciliation result. Not persisted or used as a credential. |
| `AuthAdmissionRecovery` | Props `{scope,client?,store?,onQuarantinedContext?}`. Callback is `(context:{scope,previousScope})=>Promise<void>` and must only enter the next recovery view. The old `onReplacementLogin()` prop is removed: no direct login callback is accepted. |
| `useAuthAdmission` | Same scope/client/store props; returns state/controller and `replacementLoginDisabled`. Parent triggers must use `controller.handoffReplacement(onQuarantine)`, not bypass it based on the boolean. |
| Controller recovery | `recoverContext(onQuarantine)` performs GET bootstrap after uncertain handoff, validates the previous/current association and enters quarantine. It does not replay replacement or login. |
| `AuthAdmissionView` | State and action callbacks, including `onReplacementContext` and `onRecoverContext`; native confirmation dialog, access errors, pending status and disabled action controls. Use the controller wrapper for actions. |
| `AuthAdmissionUnavailable` | Existing disabled `/login` preview. No accepting client/provider or bootstrap effect is mounted. |

Member 1 can explicitly bootstrap using reviewed options, construct the scoped
client from the returned context, and compose `AuthAdmissionRecovery` inside its
client auth screen. Bootstrap failure leaves recovery unavailable/pending and
must never trigger an alternate sign-in. A bootstrap with `previousScope` starts
the next UI controller quarantined even if local storage is absent. Root/normal
runtime readiness remains false; test fixtures alone supply accepting options.

The transport uses only the exact relative endpoint constants, GET context and
POST action schemas. Native fetch uses same-origin mode/credentials, no-store,
redirect rejection and no referrer. Browser-managed Origin/Fetch Metadata and
HttpOnly recovery custody remain server checks; JS neither reads nor fabricates
the custody cookie. CSRF stays in closure memory and travels only in the POST
header. Requests contain only the allowed selectors, never tokens or Auth IDs.

Responses require JSON/no-store, bounded 4096-byte strict UTF-8, no duplicate or
extra fields, exact status/code/scope and canonical current expiry. HTTP 401
`SESSION_INVALID` and 403 `FORBIDDEN` remain distinct; 503 `AUTH_UNAVAILABLE`
with/without `recovery:PENDING`, unknown/malformed responses and deadlines retain
quarantine. The client deadline also bounds response-body consumption.

## State, handoff and uncertain recovery

Confirmation persists the local pending lock before dispatch. Duplicate clicks,
another mounted control and same-tab reload cannot repeat a tracked cancel.
Confirmed completion stores cancellation but does not grant replacement. Only
an exact current reconciliation result enables Prepare a new sign-in. A local
timer removes expired readiness from the view; the controller and client recheck
the exact expiry again before dispatch. Expiry never removes server ownership.

Explicit replacement persists `handed-off` under the original scope before
POST, then requires exact `REPLACEMENT_CONTEXT` with original scope, different
nextScope and `quarantine:PENDING`. The next pending lock is stored BEFORE the
parent callback; callback/storage failure leaves the old flow locked. The callback
does not receive CSRF, credentials or authority and must not submit login.

Lost response, timeout, denial or malformed handoff keeps the old ownership lock.
Recover session context uses GET bootstrap and accepts only the same original
scope or a next scope explicitly linked through `previousScope`. A recovered
association is not cancellation or login success evidence. It only installs the
next quarantine view; it never repeats the POST or automatically resumes login.
Readiness is never persisted and requires fresh checks after reload.

Session storage contains only a local nonce and pending/cancelled/handed-off
phase. It is not server authority, idempotency or cross-device recovery. No
BroadcastChannel success/clear mechanism, lock expiry, reset, fallback login or
replacement operation is introduced. The server registry must independently
enforce ownership across tabs/devices and after local storage loss.

## Remaining joint sign-off (live gates)

- Members 1/2: exact replacement permission issuer/grants, current revocation and
  freshness rules; approved numeric readiness lifetime and clock-skew behavior.
- Members 1/2/4: protected recovery custody approval, cookie registration,
  rotation/revocation/deletion, original-operation bootstrap and cross-device
  ownership. CSRF token issuance/rotation must remain coordinated with custody.
- Members 1/2/4: numeric terminal retention/deletion and account-deletion custody;
  preserve unresolved contexts, receipts and handoff associations until authorized
  settlement. No automatic unresolved expiry or capacity release.
- Independently reviewed durable worker/disclosure authority, cleanup/commit
  settlement and combined evidence before endpoint mounting or live attachment.

## Verification

Run `npm run test:admission-ui`, `npm run test:bff`, `npm run typecheck`,
`npm run lint`, `npm run build`, then `npx playwright test --reporter=line`.
Unit/component cases use synthetic HTTP/clock/storage outcomes, including exact
schemas, denial, expiry-at-click, lost handoff acknowledgement and next-quarantine
ordering. Component assertions are server-rendered, not interactive focus tests.
Desktop/mobile checks exercise the disabled preview, confirm all four admission
endpoints remain unmounted, and run the existing frontend regressions. No live
custody, Auth identity, joint policy or browser-to-real-admission acceptance is
claimed. See the checklist/progress record for actual results on this revision.
