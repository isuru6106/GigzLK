# Auth admission cancellation and quarantine UI

Status: reusable isolated frontend foundation, December 10, 2026. No live
attachment or browser cancellation/reconciliation endpoint is enabled.

Inspected baseline `133b73c` includes merged #293 (`35a5cf3`), #294 (`cd7928c`)
and #295 (`133b73c`). References:
[BFF timing and lifecycle hooks](member1-jnp-boundary-hooks-v1.md),
[Auth admission cancellation fence](auth-admission-cancellation-fence-v1.md),
[disposable composition](../../infrastructure/experiments/jnp-cancel-01/README.md),
[BFF cancellation adapter](../../apps/marketplace/server/auth/admission-cancellation-adapter.ts)
and [coordinator](../../apps/marketplace/server/auth/orchestrator.ts).

The Auth internal endpoint cancels a login admission, not a Marketplace job.
Its exact `AUTH_ADMISSION_CANCELLED` response confirms the Auth fence only.
The BFF additionally requires its own durable disabling, scoped authority and
conditional completion. Normal BFF runtime still uses denied dependencies.
The disposable composition and the new UI default both retain
`domainAttachmentReady: false`. Existing login/logout/session browser routes
do not establish a new browser admission-recovery protocol by their existence.

## Components and exact client contract

Files live under `apps/marketplace`:

| Export | Contract and responsibility |
|---|---|
| `components/auth-admission.tsx`: `AuthAdmissionRecovery` | Props: `scope: string`, optional `client: AuthAdmissionClient`, optional `store: AdmissionStore`, optional `onReplacementLogin: () => Promise<void>`. Compose in a trusted client auth screen. Missing client denies actions. |
| `useAuthAdmission` | Same scope/client/store props. Returns `{state, controller, replacementLoginDisabled}`. Parent-owned triggers must call `controller.startReplacementLogin(handoff)`, not only consult a disabled boolean. |
| `AuthAdmissionView` | Presentational state plus `onOpen`, `onDismiss`, `onConfirm`, `onReconcile`, optional `onReplacementLogin` callbacks. Native accessible confirmation dialog and distinct session/access errors. Use the controller-backed wrapper for real actions. |
| `AuthAdmissionUnavailable` | Disabled sign-in preview. No scope, credentials, fetch or accepting runtime adapter. Mounted on `/login`; no job screen changes. |
| `lib/auth-admission/client.ts`: `createAuthAdmissionClient` | `(scope, transport, timeoutMs = 15000, readiness = disabledAdmissionReadiness)`. Dispatch requires **both** `uiEnabled` and `domainAttachmentReady`. Defaults are false; no environment variable or runtime provider activates them here. |
| `AuthAdmissionTransport` | `cancel(signal): Promise<Response>`, `reconcile(signal): Promise<Response>`, `verify(response, action, signal): Promise<'cancelled' \| 'replacement-ready' \| 'pending'>`. The reconciliation port must recover the original operation; it must not initiate cancellation or login. |
| `AuthAdmissionClient` | Immutable `scope`, readiness `ready`, `cancel()` and `reconcile()` returning `{kind: 'cancelled' \| 'replacement-ready' \| 'pending' \| 'unauthorized' \| 'forbidden'}`. These are frontend port results, **not accepted HTTP fields**. |

`scope` is a stable, opaque, non-secret UI tracking namespace for the original
browser flow, selected by the parent. It is not a service assertion, Auth
reference, session credential, operation ID or authority to select another
operation. Member 1 must supply its reviewed relationship to server-owned
context/cookie custody before attachment. Do not put passwords, tokens, assertion
claims or the internal six-field Auth reference in props or browser storage.

Member 1 owns the future BFF transport and `verify` mapping. Verification must
establish the original browser operation/context and completed BFF disabling
and recovery. Never accept a bare 200, raw Auth fence, missing lookup, unrelated
session result or new operation as proof. `replacement-ready` is an explicit
future integration gate: it additionally requires reviewed **current** permission
to start a new sign-in; cancellation alone does not grant it. No such wire
mapping or permission policy is approved by this UI change.

## State and safety behavior

| Event/state | Cancellation control | Replacement sign-in |
|---|---|---|
| Ready, original pending admission supplied | Confirmation required; Go back/Escape sends nothing | Locked |
| Confirm | Persist a pending lock before dispatch; submit once | Locked |
| 503 `AUTH_UNAVAILABLE`, other unknown status, network error or timeout | **Session verification pending**; duplicate cancel locked | Locked |
| 401 / 403 | Separate session/access message; original lock preserved | Locked |
| Verified 200 cancellation | Admission cancellation confirmed; cancellation remains locked | Still locked; separate readiness required |
| Check session status | Read-only original-operation reconciliation; overlapping checks blocked | Locked until verified readiness |
| Verified reconciliation `replacement-ready` | No new cancellation allowed | Explicit one-shot handoff allowed |
| Handoff begun or its outcome uncertain | Persist `handed-off` before invoking the parent; never repeat | **Session verification pending**; original control stays locked |
| Missing adapter, readiness gate or safe storage | Unavailable; no accepting fallback | Locked |

The timeout bounds fetch and response verification/body reading. Aborting a
browser request does not prove a server rollback. No automatic cancel retry,
replacement login, polling, lock expiry or manual reset is provided.
Cancelled confirmation is monotonic across mounted controls; stale callbacks
cannot overwrite another nonce or reopen a handed-off flow. Replacement
readiness is not persisted: a reload of a cancelled flow needs a fresh check.

Session storage persists only the local nonce and pending/cancelled/handed-off
phase. It supports same-tab reload and multiple mounted controls, **not**
cross-tab/device idempotency, security authority or server durable recovery.
Storage failure denies dispatch. Closing a tab, clearing storage or changing
the local scope must never permit server-side replacement of an unresolved
operation. The BFF must enforce that independently. A parent handoff must enter
the reviewed next-context quarantine immediately; this original scope cannot
recover or retry that new login. Server authorization must be current at action
time, regardless of the UI's earlier readiness result.

## Member 1 attachment gates

Member 1's exact proposed wire/schema answers to all five questions are in
[Auth admission browser contract v1](member1-auth-admission-browser-contract-v1.md).
Those endpoints remain unmounted and require joint custody/authority review;
the typed mapper does not enable the UI or replace its disabled defaults.

1. Supply the browser-facing cancellation and read-only reconciliation method,
   endpoint, CSRF/origin requirements and allowlisted response codes. The internal
   Auth route requires server assertions and must never be called by the browser.
2. Define how the server retains the original operation through timeout/reload,
   lost responses and denial; missing/undisclosable results stay quarantined.
3. Agree the exact browser-safe result proving completed BFF recovery and the
   separate current eligibility/authority for a replacement login. Existing
   `LOGOUT_COMPLETE` or Auth-only status must not be assumed to grant it.
4. Review the UI scope/bootstrap mapping, next-context handoff, cross-tab/session
   behavior, retention and recovery ownership. Register and test required live
   identities through the existing member-owned process.
5. Only after joint review/tests may Member 1 compose the gated transport with
   live screens. Synthetic tests use explicit test readiness; no runtime provider
   in this change enables it. No new live service permission is granted.

## Local verification

From `apps/marketplace`: `npm run test:admission-ui`, `npm run test:bff`,
`npm run typecheck`, `npm run lint`, `npm run build`, then `npm test`.
Unit tests use synthetic transport outcomes and React server-rendered component
assertions, including 401/403, 503 lockout, transport/body deadlines, stale
callbacks, duplicate controls and one-shot handoff. They do not prove live Auth
integration or interactive dialog focus. Playwright exercises the unavailable
login preview on desktop/mobile alongside existing frontend regression tests.
