# Dispute authorization boundary v1

Status: DRAFT - pending implementation and integration review.
Owner: Member 4.
Reviewer: Member 2, with relevant domain and frontend owners.
Updated: 2 December 2026.
Tracking Issue: #98.

## 1. Current implementation

The isolated application boundary supports internal case-opening and
start-review calls.

It separates:

- Current access to an operation and target.
- Authorization to apply a new mutation.
- Current permission to disclose the actual returned case result.

The persistence-profile authorization adapter always reports unavailable.
Accepting adapters exist only as labelled test doubles.

No live authentication, current-session validation, assignment lookup or
Admin permission/MFA adapter is implemented.

Business HTTP routes remain denied.

## 2. Identity and authority

A future adapter must independently establish:

- Calling-service identity, intended audience and permitted operation.
- Delegated account identity and current session validity.
- Delegation binding to the intended operation and resource.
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
stable idempotency caller scope. It is not an authorization credential.

The application service accepts no separate actor-account request field.

UnavailableDisputeAuthorization grants no permission.
The default authorizeNewMutation implementation also reports unavailable,
so an adapter that omits this method cannot authorize a new mutation.

## 4. Application sequence

For every application-service attempt:

1. Require a proof reference and basic operation identifiers.
2. Authorize current access to the operation and target.
3. Derive the actor account and caller scope from the authorization adapter.
4. Enter the idempotency transaction and acquire the scoped advisory lock.
5. Look up the saved result using the exact caller, operation and key.
6. If a saved result exists, verify its target and request fingerprint.
7. If no saved result exists, invoke authorizeNewMutation before business
   writes, then persist the mutation, history, event and result atomically.
8. Complete the persistence transaction.
9. Authorize current disclosure of the actual returned case.
10. Return the result only after the disclosure check succeeds.

A mismatched saved request conflicts without invoking a new mutation.

For opening, the initial target is the assignment.
Result authorization must bind the returned case to that assignment.

For starting review, the target is the case.
The application service rejects a result identifying another case.

## 5. New mutation versus replay

authorizeAttempt checks current access before persistence is invoked.
It must not require the original pre-transition lifecycle state merely
to permit recovery of an otherwise authorized committed result.

authorizeNewMutation runs only when no saved result exists, after the
idempotency lock and lookup. It must revalidate the caller binding,
current authority and applicable creation/transition prerequisites.

A matching saved result skips authorizeNewMutation because it applies
no new mutation. Current attempt and result-disclosure authorization
remain required.

A new key does not inherit permission from an earlier successful request.
It must satisfy current new-mutation prerequisites.

The synthetic review adapter demonstrates this distinction:

- A saved review result can replay after the case becomes UNDER_REVIEW.
- A new review key must pass the synthetic OPEN-state prerequisite.
- A denied new attempt writes no successful idempotency result.
- Changed payloads under an existing key still conflict.

These examples do not finalize live opening or replay policy.
Behavior after assignment, permission, lifecycle or revision changes
requires review with the relevant owners.

## 6. Stable idempotency identity

Caller scope must come from verified identity using an unambiguous,
reviewed namespace.

Live scope encoding remains unresolved.
The contract must address calling-service and delegated-account isolation.

Assertion IDs, token values, correlation IDs and session changes must not
accidentally create a new retry identity for the same authorized principal.

A proof reference is not the idempotency identity.

No live identity-to-scope adapter is implemented.

## 7. Failure and post-commit disclosure

Denied or unavailable attempt authorization prevents access to mutation
and idempotency persistence through the application service.

Denied or unavailable new-mutation authorization prevents business writes
and successful-result creation for that attempt.

Unavailable context must not become permission, a missing-resource claim
or an empty successful response.

Result authorization runs after the persistence transaction completes.
A denial or dependency failure prevents returning the result but does not
undo an already committed mutation.

Such a failure is not proof that the mutation failed.
Recovery preserves the original key and rechecks current authority before
disclosing its saved result.

Future HTTP errors, concealment, timeouts and recovery responses remain
subject to review.

## 8. Transactions and authorization changes

DisputeIdempotentMutations owns its transaction.
The application service does not add an outer transaction.

The initial access check precedes idempotency lock acquisition.
For a new mutation, the additional callback runs after that lock is
acquired and after the saved-result lookup.

A PostgreSQL integration test observes a real advisory-lock wait, changes
synthetic new-mutation permission while the request is blocked, releases
the lock and verifies denial with no business or saved-result writes.

This verifies rechecking after that specific advisory-lock wait.
It does not establish atomic authorization through commit.

Permissions or domain state can change after the callback.
Later row-lock waits can also occur after the callback.

No external authorization fencing, authoritative revision enforcement or
atomic coordination with Auth/domain state is implemented.

Post-commit disclosure checks cannot prevent or undo an unauthorized
mutation that occurs after authorization becomes stale.

Live adapters require bounded execution inside the transaction.
Freshness, dependency timeouts, revocation and remaining authorization
races require agreement before live integration.

## 9. Lower-level persistence boundary

DisputeCaseRepository and DisputeIdempotentMutations remain internal
persistence primitives.

The idempotency overloads without callbacks remain available for existing
internal callers and tests. They do not enforce authorization.

Callback overloads execute the supplied callback but do not independently
authenticate the caller or prove that the callback enforces policy.

Future HTTP adapters must use the reviewed application boundary.
No business controller or public mutation route is added.

## 10. Verification

Latest local regression:

- 57 ordinary tests passed.
- 45 PostgreSQL integration tests passed.
- Zero failures, errors or skipped tests.
- Runtime JAR packaging succeeded.

Authorization-specific tests include:

- Default unavailable behavior.
- Trusted identity forwarding and call ordering.
- Denied attempts not reaching persistence.
- New-mutation callback denial and dependency failure.
- Current access and disclosure checks for saved-result replay.
- Replay without the original pre-transition lifecycle state.
- New-key requests requiring current mutation prerequisites.
- Changed saved requests conflicting without a new mutation.
- Durable recovery after post-commit disclosure failure.
- New-mutation checks executing inside the database transaction.
- Result checks executing after the transaction.
- Permission changes during an observed advisory-lock wait.

Accepting authorization adapters are synthetic.
These tests do not verify live JWT validation, sessions, assignment
eligibility, Admin MFA or commit-time authorization fencing.

The existing persistence CI selection includes DisputeAuthorizationIT.

Both hosted PR #110 checks were shown passing against source commit
641ccf0: Dispute service CI and Dispute persistence CI.
That evidence covers the earlier boundary implementation.

Hosted verification for this mutation/replay refinement remains pending.
Do not attribute the new local test totals to the earlier hosted runs.

## 11. Review record and remaining work

Member 2 confirmed documentation alignment for the earlier boundary
associated with PR #110 and main revision
08884f2aedd6cb8262b64fa5dd221160b5c7b830.

Member 2 emphasized that authorized identical retries must recover saved
results without requiring the original pre-transition lifecycle state,
while new mutations must satisfy current prerequisites.

That review did not establish implementation/test acceptance.
This refinement requires review at its own exact revision.

Remaining decisions and implementation:

- Service identities, audiences and operation permissions.
- Delegated identity and current-session validation.
- Stable caller-scope encoding.
- Authoritative assignment/contract context and revisions.
- Opening eligibility, deadlines and duplicate-case policy.
- Admin permissions and MFA assurance/freshness.
- Detailed replay and field-level disclosure policy.
- Freshness, revocation and authorization-change race handling.
- Bounded adapter calls, safe errors and recovery behavior.
- Live adapters and integration verification.

Business HTTP routes, financial dispatch, Notification delivery,
evidence uploads and live integration remain disabled.
Issue #98 remains open.