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
## Candidate stable principal scope encoding

Updated: 2 December 2026.

DisputePrincipalScope provides an internal candidate encoding for the
stable caller namespace used by idempotency.

The inputs are a stable service identity and a stable account identity
supplied by a future trusted verifier. Calling the encoder does not
authenticate either identity or grant permission.

### Encoding format

The encoder writes these UTF-8 fields in order:

1. gigzlk.dispute.principal.v1
2. Service identity.
3. Account identity.

Each field is prefixed with its byte length as a four-byte big-endian
integer. The complete sequence is hashed using SHA-256.

The output is ds1: followed by 64 lowercase hexadecimal characters.

The domain and output prefix distinguish this encoding from scheduling
and other service namespaces. Length prefixes prevent ambiguous field
concatenation.

### Identity handling

Each identity must:

- Be nonblank and valid Unicode.
- Have no leading or trailing whitespace as detected by Java strip().
- Contain no ISO control characters.
- Fit within 1024 UTF-8 bytes.

Accepted spelling is preserved. The encoder performs no trimming,
case conversion or Unicode normalization.

Token values, assertion IDs, session IDs, roles and operation keys are
excluded. Their changes must not redefine the same stable principal.

A future adapter must supply authoritative identities that are unique
within the reviewed trust domain. Equal unqualified subjects from
different issuers must not accidentally identify the same account.

The issuer/realm representation, service naming rules and distinction
between marketplace and administrator principals remain subject to
review. The encoder itself does not resolve those identity semantics.

### Integration and compatibility

The helper is not wired into a live authorization adapter.
AuthorizedCaller continues to accept its existing internal scope value.

Existing saved scopes are not rewritten. No database migration is added.

Before adopting this encoding in an adapter, agree how existing scopes
and outstanding operation keys remain recoverable. Changing a scope can
make an identical retry appear to be a new request, so adoption must not
silently create a new idempotency namespace for existing operations.

The encoded value is neither an authorization credential nor encryption.
It must not be used as proof of identity or continuing permission.

Current authorization remains required before attempts and disclosure,
with separate authorization for a new mutation.

### Verification

Local regression passed:

- 88 ordinary tests.
- 55 PostgreSQL integration tests.
- No failures, errors or skipped tests.
- Packaging succeeded.

The feature contributes 10 encoding unit tests and 3 PostgreSQL
integration tests. They cover a fixed encoding vector, identity
separation, field boundaries, Unicode handling, byte limits, saved-result
replay and separate service/account operation-key namespaces.

Synthetic identities and callbacks are test fixtures only. These tests
do not establish token-rotation integration or live authorization.

Persistence CI includes DisputePrincipalScopeIT.
Hosted verification for this change remains pending.

Business routes and live integrations remain disabled.
Issue #98 remains open.

## Start-review authorization after case-row lock waits

Updated: 2 December 2026.

For a new START_REVIEW request, DisputeIdempotentMutations now performs:

1. Acquire the scoped idempotency advisory lock.
2. Look up the saved result.
3. Replay a matching saved result, or reject a mismatched request.
4. If no saved result exists, acquire the case row using
   SELECT ... FOR NO KEY UPDATE.
5. Invoke new-mutation authorization after the case-row lock wait.
6. Apply the version/status-checked repository mutation.
7. Save the idempotency result and commit atomically.

The case-row lock is retained through authorization, mutation and
transaction completion. The existing five-second lock timeout applies.

The locking query selects by case ID only. The repository retains its
expected-version and OPEN-status transition checks.

Missing cases still pass through new-mutation authorization before
the repository can report a mutation conflict.

Matching saved-result replay does not acquire this case-row lock and
does not invoke new-mutation authorization. Current attempt and
result-disclosure authorization remain required at the application
boundary.

The callback-free overloads and raw repository remain internal
persistence primitives without authorization enforcement.

### Verification

Three PostgreSQL concurrency tests verify:

- Revoking synthetic permission during an observed case-row lock wait
  prevents the review mutation and saved-result creation.
- Retaining permission after the observed wait permits one review
  mutation with its history, outbox event and saved result.
- A matching saved review result replays while another transaction holds
  the case-row lock, without invoking new-mutation authorization.

The wait tests observe PostgreSQL blocking before changing permission.
The authority used by these tests is a labelled test double.

Full local regression passed 88 ordinary tests and 58 PostgreSQL
integration tests, with no failures, errors or skipped tests.
Packaging succeeded.

Persistence CI includes DisputeRowLockAuthorizationIT.
Hosted verification for this change remains pending.

### Remaining limits

This change addresses the case-row wait before START_REVIEW.
It does not atomically coordinate external permissions with commit.

Authorization changes after the callback and other possible database
waits remain outside this guarantee. Callbacks must not mutate business
records, release the case lock or perform external side effects.

Live adapters, context freshness, revocation semantics and commit-time
authorization guarantees still require review.

Business routes and live integrations remain disabled.
Issue #98 remains open.