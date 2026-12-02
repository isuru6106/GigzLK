# Dispute authorization boundary v1

Status: DRAFT - pending cross-member review.
Owner: Member 4.
Reviewer: Member 2, with relevant domain and frontend owners.
Updated: 2 December 2026.
Tracking Issue: #98.

## 1. Current implementation

The isolated Dispute application boundary supports internal case-opening
and start-review calls.

DisputeCaseApplicationService invokes DisputeAuthorization before calling
DisputeIdempotentMutations and before returning its result.

The persistence-profile authorization adapter always reports unavailable.
No live authentication, session validation, assignment lookup or Admin
permission adapter is implemented.

Business HTTP routes remain denied.

## 2. Identity and authority

A future adapter must independently establish:

- Calling-service identity, intended audience and permitted operation.
- Delegated account identity and current session validity.
- Binding of delegated context to the intended operation and resource.
- Authoritative assignment membership, lifecycle and revision.
- Explicit operation permission under the reviewed Dispute policy.
- Separately validated Admin context and required MFA assurance.

Caller-supplied account IDs, roles and headers cannot establish authority.
Assignment membership alone does not establish opening eligibility.
Marketplace authentication does not establish administrator authority.

Existing BFF-to-Auth permissions do not authorize Dispute service calls.

Auth signing/JWKS and isolated session primitives are foundations only.
Member 2 has not confirmed a live Dispute-ready interface.

## 3. Internal integration types

DisputeAuthorization is an internal integration port.

ProofReference is an opaque reference intended for a future trusted adapter.
Constructing it does not authenticate anyone.
No proof registry, HTTP binding or raw-token handling is implemented.

AuthorizedCaller supplies the adapter-derived account identifier and
idempotency caller scope. Constructing it does not establish authorization.
The application service accepts no separate actor-account request field.

UnavailableDisputeAuthorization grants no permission.
Synthetic accepting adapters exist only inside tests.

## 4. Current application sequence

For every application-service attempt:

1. Require a proof reference and basic operation identifiers.
2. Ask the authorization adapter to authorize the operation and target.
3. Obtain the actor account and caller scope from that adapter.
4. Invoke the durable idempotent mutation service.
5. Check current authorization to disclose the actual returned case.
6. Return the result only after that disclosure check succeeds.

For opening, the initial target is the assignment.
Result authorization must bind the returned case to that assignment.

For starting review, the target is the case.
The application service rejects a result identifying another case.

These checks apply to both new mutations and saved-result replay.

## 5. Creation versus replay

Every retry requires current authorization for the original operation
and resource. The operation key and a previous successful authorization
grant no continuing access.

Permission to disclose an existing committed result and prerequisites for
a new mutation are distinct policy questions.

A completed transition must not automatically cause an otherwise
authorized identical retry to execute again or fail merely because the
original lifecycle prerequisite no longer holds.

Detailed replay policy after assignment, lifecycle, permission or revision
changes remains subject to review.

Changed request bindings still conflict under the existing idempotency
implementation.

## 6. Stable idempotency identity

Caller scope must be derived from verified identity using a reviewed,
unambiguous namespace.

The live namespace and canonical encoding remain unresolved.
The review must address calling-service and delegated-account isolation.

Assertion IDs, token values, correlation IDs and session changes must not
accidentally create a new retry identity for the same authorized principal.

A proof reference is not the idempotency identity.

No live identity-to-scope adapter is implemented at this milestone.

## 7. Failure and post-commit disclosure

Denied or unavailable initial authorization prevents the application
service from accessing mutation/idempotency persistence.

Unavailable required context must not be interpreted as permission,
a missing resource or an empty successful result.

Result authorization runs after the persistence transaction completes.
If it denies access or becomes unavailable, the application service does
not return the result. An already committed mutation remains committed.

This failure must not be represented as proof that the mutation failed.
Recovery must preserve the original operation key and recheck current
authorization before disclosing its saved result.

Future HTTP errors, concealment policy, timeouts and recovery responses
remain to be agreed.

## 8. Transaction and authorization-change limits

DisputeIdempotentMutations owns its database transaction.
The application service does not create an outer transaction.

The initial authorization check occurs before acquiring the idempotency
advisory lock. Required context can change while waiting for that lock
or while executing the mutation.

The current implementation does not provide commit-time authorization
fencing, authoritative revision enforcement or atomic coordination with
external identity/domain state.

The post-commit disclosure check can prevent returning a result.
It cannot undo a committed mutation or prove that authorization remained
valid throughout the transaction.

Freshness limits, revocation behavior, database-wait revalidation and
authorization-change race handling are live-integration blockers.

## 9. Lower-level persistence boundary

DisputeCaseRepository and DisputeIdempotentMutations remain internal
persistence primitives. Their methods do not enforce authorization.

The application boundary does not make direct calls to those primitives
authorized. Future HTTP adapters must use the reviewed application boundary.

No controller or other public mutation route is added by this milestone.

## 10. Local verification

Latest local regression evidence:

- 54 ordinary tests passed.
- 39 PostgreSQL integration tests passed.
- Zero failures, errors or skipped tests.
- Runtime JAR packaging succeeded.
- Persistence CI includes DisputeAuthorizationIT.
- Whitespace verification passed.

Authorization-specific coverage includes:

- Default unavailable behavior.
- Derived identity forwarding and authorization call ordering.
- Denied attempts not reaching persistence.
- Authorization checks on repeated results.
- Revoked permission blocking retries.
- Result-disclosure denial and unavailability.
- Actual returned-case binding.
- PostgreSQL records remaining unchanged after denied attempts.
- Durable recovery after post-commit disclosure failure.
- Original review-result replay without another version or event.

Authorization adapters in these tests are synthetic.
The tests do not verify real JWT validation, current sessions, assignment
eligibility, Admin MFA, live revocation or commit-time authorization races.

Hosted CI verification remains pending.

## 11. Remaining review and implementation

- Service identities, audiences and operation permissions.
- Delegated identity and current-session validation interfaces.
- Stable caller-scope namespace and canonical encoding.
- Authoritative assignment/contract context and revision lookup.
- Opening eligibility, deadlines and duplicate-case rules.
- Admin permissions and MFA assurance/freshness.
- Separate new-mutation and replay authorization policies.
- Context freshness, revocation and authorization-change race handling.
- Safe HTTP errors, concealment, timeouts and recovery behavior.
- Field-level participant/admin disclosure requirements.
- Reviewed live adapters and integration tests.

Member 2 supports the recorded requirements.
This does not establish implementation acceptance or live integration.

Financial dispatch, Notification delivery, evidence uploads and live
integration remain disabled. Issue #98 remains open.