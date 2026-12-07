# Isolated admission cancellation fence

Owner: Member 2. Reviewers: Members 1/4. Internal candidate only; no HTTP route,
accepting worker registration or production migration activation.

`AuthAdmissionFenceService.cancel(proof)` resolves independently verified worker
authority to `{callerIssuer,audience,contextBinding,namespaceId,epoch,attemptComponent}`.
Audience is `MARKETPLACE`, separate from service assertion audience. Current
local cancellation permission is checked inside the transaction after control
lock acquisition. It must not depend on deleted user credentials or make network
calls under locks. Default resolution and permission ports deny.

The retained fence is unique by namespace/component, including across callers.
Its immutable row binds caller, application audience, context and the exact
namespace/epoch pair via a composite restrictive FK. A different binding cannot
reuse or overwrite it. No expiry, release or cleanup is enabled. UPDATE, DELETE
and TRUNCATE are rejected; linked namespace deletion/epoch changes are restricted.
This is database evidence, not independently protected restore authority.

Cancellation holds the existing control lock and reuses the existing admission
cancellation writer. It inserts the fence and, when present, cancels the original
reservation/attempt and revokes its associated session in the same transaction.
It works when no reservation exists and after the ordinary recovery deadline.
Ordinary `cancel` keeps its existing deadline. Namespace epoch must match the
resolved original scope; separately authorized recovery may target retained old
namespaces rather than pretending they belong to the current epoch.

A reservation-insert trigger takes the same control lock and rejects a fenced
namespace/component. Therefore a delayed reservation cannot appear after a
confirmed fence. If consumption won first, cancellation follows its persisted
association; if cancellation won, delayed consumption/verification is denied.
The guarantee requires this migration and compatible database/writer deployment;
it does not extend to unfenced restored copies or arbitrary privileged repairs.

Confirmed result echoes the resolved scope plus `status: AUTH_ADMISSION_CANCELLED`.
It confirms an admission fence and cancellation/revocation of any associated
attempt/session, not BFF disabling, browser delivery or account-wide logout.
No attempt ID, credential, admission authorization or verification claim is
reconstructed. An absent namespace, wrong binding or inconsistent association
does not produce confirmation. Denied current authority is Forbidden; unavailable
authority/capacity/storage or uncertain commit is AUTH_UNAVAILABLE. Preserve the
original scope and retry only its separately authorized cancellation; no new
component, admission consumption or password verification is permitted.

Per-caller/global fence limits must be supplied explicitly; no production values
are selected. Limits are checked under the control lock for new rows. A matching
existing fence can be reconfirmed at capacity after current permission checks.
Exhaustion denies new fence creation and leaves work unresolved; it is not proof
of cancellation. Capacity/reserved headroom, timeouts, worker grant issuer/proof/
freshness/revocation, reference wire schemas and protected restore remain gates.

Local evidence: 815 unit tests, 82 HTTP tests and 49 disposable PostgreSQL groups.
New groups cover cancellation before reservation and both reservation/consumption
commit orders, delayed verification, duplicate/changed bindings, post-deadline
history, atomic rollback, stale grants after observed waits, lost acknowledgement,
configured exhaustion and retained/FK constraints. Authority/budgets are synthetic.
