# Member 1 Auth admission browser contract v1

Status: exact Member 1 proposal for Member 3 / Members 2 and 4 review, based on
merged #296/#297/#298/#299 at `c50721d`. Locally reviewed schemas and tests are
not joint wire approval or activation permission. **No endpoints below are
mounted by this change.** All normal providers and `domainAttachmentReady` deny.
Typed wire definitions and the defensive allowlist mapper are in
`apps/marketplace/lib/auth-admission/bff-contract.ts`.

## 1. Endpoints, wire and custody

All responses are strict JSON, `Cache-Control: no-store`, no CORS, no redirects,
no credentials/internal Auth identifiers. Do not cache through a service worker.
Ingress must impose separately bounded header/body receipt; BFF validates strict
UTF-8 JSON without duplicate/extra fields, maximum 1024 bytes per request and
4096 bytes per response. Paths below have no query parameters.

| Method and path | Request | Success |
|---|---|---|
| GET `/api/v1/auth/admission/context` | No body; existing recovery custody only | 200 `AdmissionBootstrap` |
| POST `/api/v1/auth/admission/cancel` | `AdmissionActionRequest` = `{scope}` | 200 `AdmissionCompletion` |
| POST `/api/v1/auth/admission/reconcile` | Same `{scope}` | 200 `AdmissionCompletion` or `AdmissionReplacementReady` |
| POST `/api/v1/auth/admission/replacement` | `{scope,readinessId}` | 200 `AdmissionHandoff` |

Reconcile is **read-only** despite POST: it neither cancels/retries, consumes
admission, verifies credentials, creates a grant/readiness record, completes a
pending transaction nor replaces an operation. It may read independently
authorized current readiness. Worker reconciliation is a separate server path.

POST requires exact configured `Origin`, same-origin Fetch Metadata when
present, `application/json`, a context-bound `X-CSRF-Token`, and independently
verified server recovery/disclosure authority. Bootstrap accepts only same-origin
Fetch Metadata, rejects a different Origin if supplied, and returns the CSRF
token only after current disclosure authorization. Tokens stay in memory, never
URLs/browser persistent storage/logs. Origin and CSRF are not authorization.

The proposed recovery custody cookie is `__Host-gigzlk-recovery`: Secure,
HttpOnly, SameSite=Strict, Path=/, no Domain. Its opaque secret resolves a
server-owned recovery context; it is not an Auth access credential and conveys
no grant by itself. This is a proposed new custody contract, not the existing
session cookie silently repurposed. Independent registration, rotation, deletion
and browser-custody review remain required before accepting it.

Errors for every action: 400 `{code:"INVALID_REQUEST"}` for invalid schema;
401 `{code:"SESSION_INVALID"}` for failed current recovery authentication;
403 `{code:"FORBIDDEN"}` for origin/CSRF/scope/action/disclosure denial;
503 `{code:"AUTH_UNAVAILABLE",recovery:"PENDING"}` for unknown, unavailable,
missing or undisclosable settlement after the context is authenticated. Before
any context is available a disabled provider may return only
`{code:"AUTH_UNAVAILABLE"}`. No response distinguishes another person's operation.
Wrong method is 405. Neither 401, 403 nor 503 clears an existing UI/server lock.

## 2. Original-operation recovery and UI bootstrap

Server creation of the original pre-admission operation must durably reserve
its recovery context and opaque UI scope BEFORE any remote admission work. The
same registry binds custody cookie, scope and original server operation. Scope
is 32–128 base64url characters, a non-secret selector; it grants no permission.
Browser requests never supply an operation ID, namespace, admission reference,
worker identity, signing secret, grant or selected session.

Bootstrap returns exactly `{code:"ADMISSION_CONTEXT",scope,previousScope,csrfToken}` for that
existing authorized context. Reload/timeout/response loss uses bootstrap and
read-only reconcile under the same cookie. Local UI nonce is not an idempotency
key. Missing mappings, lost bootstrap ACK or expired authorization do not create
another operation. Return pending/denial and retain the original ownership.
Never select an operation by account alone or a browser-supplied scope.
`previousScope` is null for an original context; after a persisted replacement
handoff it identifies the old scope while `scope` identifies the quarantined next
context. This association is not cancellation or sign-in success evidence.

## 3. Combined completion evidence

Cancellation success is exactly:

```json
{"code":"ADMISSION_RECOVERY_COMPLETE","scope":"<original opaque scope>","authCancellation":"CONFIRMED","bffDisabling":"CONFIRMED","bffRecovery":"COMPLETE","replacement":"NOT_AUTHORIZED"}
```

The server may construct it ONLY from exact original Auth confirmation plus
independently confirmed durable BFF disabling/deletion/fencing and conditional
completion under the original association, after cleanup and current disclosure
checks. Lost COMMIT ACK is pending even if the write may have committed. Bare
200, `AUTH_ADMISSION_CANCELLED`, `LOGOUT_COMPLETE`, `JOB_CLOSED`, missing lookup,
changed scope or extra/partial fields are not this result. Auth confirmation,
BFF completion and browser delivery remain distinct recorded facts.

## 4. Separate replacement readiness and handoff

Only reconcile can return `{code:"REPLACEMENT_SIGN_IN_READY",scope,
authCancellation:"CONFIRMED",bffDisabling:"CONFIRMED",bffRecovery:"COMPLETE",
readinessId,expiresAt}`. `readinessId` is an opaque non-secret selector for a
server-owned readiness version; `expiresAt` is UTC ISO-8601 with milliseconds.
It requires independently current replacement permission and all completion
evidence above. Cancellation alone never authorizes a new sign-in. The precise
permission issuer and numeric readiness lifetime remain joint policy decisions;
there is no accepting default or invented refresh authority.

The UI may enable an explicit one-shot handoff only while that response is
current. POST replacement reauthenticates, rechecks CSRF/origin/current readiness,
original completion and a durable compare-and-set of the original handoff. It
atomically reserves a next recovery context before exposing
`{code:"REPLACEMENT_CONTEXT",scope,nextScope,quarantine:"PENDING"}` and its next
custody cookie. It accepts no credentials, never signs in, and never authorizes
another cancel under the old scope. Parent UI must enter the next scope's
quarantine before invoking its login flow. Lost handoff ACK locks the old flow;
bootstrap must disclose the persisted context relationship under fresh authority,
not allocate a second context or automatically repeat login. The existing
Member 3 zero-argument callback needs a reviewed parent handoff adapter for this.

## 5. Missing evidence, cross-tab, retention and ownership

Undisclosable/missing settlement is pending, never absence-as-rollback. Recovery
401/403 shows the distinct access error while retaining the original lock;
recovery of authority uses the independent owner process, not replacement login.
The server registry enforces one unresolved original operation across tabs and
devices sharing authorized custody. Session storage handles same-tab UI reload
only. BroadcastChannel may signal "recheck" but cannot convey trusted success,
clear a lock or transfer authority. A tab with stale scope is denied/pending and
must bootstrap; it may not cancel or hand off the new context.

No local expiry, tab close, storage clear or abandoned browser releases server
ownership, fencing or capacity. Retain unresolved contexts, historical
associations, receipts and handoff mapping until independently authorized
reconciliation proves settlement. Terminal retention/deletion durations and
account-deletion custody require joint approval; none is defaulted here.
Recovery worker/issuer/freshness/revocation remain verifiable independently of
deleted user credentials. Browser lookup never becomes worker authority.

Marketplace listing closure remains exclusively `POST /api/v1/jobs/:jobId/cancel`
with `{expectedRevision}` and `JOB_CLOSED`. It uses separate listing tickets,
receipts and authority. Member 3 must never use that route/result for admission
lockout or replacement sign-in. See the separate post-merge listing contract.
