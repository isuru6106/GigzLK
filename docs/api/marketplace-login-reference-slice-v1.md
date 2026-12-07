# Isolated Marketplace login-reference slice

Status: implemented internal candidate; synthetic bindings only, no live routes.
Owner: Member 2. Reviewers: Members 1 and 4.

Shared TypeScript types are in
[marketplace-login-contract.ts](../../services/auth/src/sessions/marketplace-login-contract.ts).
The [adapter](../../services/auth/src/sessions/marketplace-login-reference.service.ts)
requires independently admitted caller/context authority. Identifiers are not
proof. Its default authority denies both actions; nothing is added to AppModule.

| Internal call | Required action | Confirmed result |
| --- | --- | --- |
| `lookup(proof, attemptId)` | `READ_LOGIN_OUTCOME` | Exact caller/audience/context-bound historical attempt state, with current session validity separately reported; no credentials |
| `logout(proof, attemptId)` | `CANCEL_LOGIN` | Original attempt is terminally cancelled and its associated session revoked, if present; repeated cancellation uses the same attempt |

Cryptographic admission precedes locks. Current local grants are checked after
waits within the transaction; no network-under-lock authority or automatic retry
is introduced. Lookup locks control, attempt, then associated account/session.
It reports validity at its final database read; it cannot retract a response after
later revocation. Lookup permission must explicitly cover historical inspection
after expiry/revocation; current user access alone is not a recovery grant.

Logout reuses AuthSessionRecoveryService rather than introducing a second
cancellation writer. It checks the exact action grant before mutation. The
existing control/attempt coordination prevents later issuance for that attempt;
both issuance/cancellation commit orders are tested against actual PostgreSQL.
Scope is this attempt and its associated session, not account-wide logout-all.
No refresh-family behavior is added.

Missing/wrong-bound references produce `LOGIN_REFERENCE_UNRESOLVED` (internal
409). Denied action permission remains Forbidden (403). Unavailable authority,
inconsistent associations and uncertain commit acknowledgement produce
`AUTH_UNAVAILABLE` (503). These are internal candidate mappings, not approved
browser HTTP schemas. None permits a replacement login. Retry/reconciliation
preserves the original reference and independently rechecks its authority.

Auth cancellation confirms neither BFF disabling nor credential deletion,
cookie delivery or browser receipt. Re-login still needs the separately reviewed
browser/context recovery protocol.

The access-only issuance follow-up uses
[MarketplaceLoginIssuanceService](../../services/auth/src/sessions/marketplace-login-issuance.service.ts)
and the same admitted-session transaction, rather than independently committing
session storage and signing. `issue(proof, validatedCredentials)` accepts internal
verification evidence only. It resolves the original admission binding, checks
current local issuance permission after waits and signs locally before the final
COMMITTED transition. Session, attempt and token deadlines are checked before
returning an envelope only after confirmed commit. Signing failure rolls back
session/attempt writes; uncertain acknowledgement returns unavailable without
credentials. A committed duplicate cannot issue again or replay the token.
Deadline enforcement is at the final transition statement; no physical-COMMIT
deadline guarantee or post-commit browser delivery guarantee is claimed.

The issuer is server-configured via existing `AUTH_ACCESS_TOKEN_ISSUER`; existing
AccessSigningKeyService owns key configuration. Shared `MarketplaceLoginAccessResult`
contains an access token and deadlines, never a refresh credential. Default
issuance authority denies, and no module/controller registration is added.
The [internal workflow](../../services/auth/src/sessions/marketplace-login-workflow.service.ts)
now connects verification and issuance for an already admitted attempt. It
validates and snapshots the credential payload, resolves the binding once,
checks current local verification permission and commits the one-time start
before checking the password outside locks. Issuance uses that same binding.
No password/verification/issuance retry is performed. Invalid credentials leave
the claim spent; an uncertain start performs no password check. Recovery uses
the original reference rather than repeating the request or creating an attempt.

This workflow remains default-denying and absent from AppModule. Complete
caller/context and credential-payload authorization, rate limits, wire schemas,
browser continuity, accepting grants and recovery/retention remain open. The
isolated tests do not approve a live credential-payload binding mechanism.
Production attempt admission and browser delivery are not implemented by this
workflow, and credentials are never logged or written into reconciliation.

Local verification: 811 Auth unit tests, 82 HTTP tests and 44 disposable
PostgreSQL groups, plus focused lint and production/spec type checks. The new
groups cover metadata/history separation, wrong-context denial, exact-session
cancellation/replay, rollback, both issuance/cancellation orders and permission
changes during observed lock waits. Issuance adds real password verification,
RSA signature verification, signing/grant/expiry/rollback/uncertain-commit failures
and both signed-issuance/logout commit orders. Workflow tests additionally count
password checks across duplicates, invalid credentials, lost start/issuance
acknowledgements and competing replicas with an observed lock wait. Authority is synthetic; no live BFF, grant
registration, production timeout/budget, restore mechanism or browser acceptance
is established.
