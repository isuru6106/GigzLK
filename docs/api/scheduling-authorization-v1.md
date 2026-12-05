# Scheduling authorization v1

Status: DRAFT — pending review.
Owner: Member 3.
Reviewers: Members 2 and 4.

## Current implementation

Operations has schedule persistence and internal idempotent creation.
Latest local regression: 72 tests passed, with no failures, errors
or skipped tests. Earlier validation counts below are historical.
All business HTTP requests remain denied.

ScheduleCreationService is a persistence primitive, not an authorized
application entry point. Its callerId field does not establish identity.

## Proposed creation boundary

Before creating a schedule or returning a saved creation result:

1. Authenticate the calling service for the intended Operations audience
   and schedule-creation operation.
2. Validate delegated user identity and current session validity.
3. Obtain authoritative assignment/contract context from its owner.
4. Verify explicit schedule-creation permission for that assignment.
5. Verify that the current assignment lifecycle permits the operation.

Assignment membership alone does not establish creation permission.

Derive the idempotency caller identity from verified context.
The identity format and namespace require review; do not trust an
arbitrary callerId supplied in a request.

Bind authorization to the exact assignment and operation.
A retry must satisfy current authorization for the original operation
and resource before any saved result is disclosed.

## Failure behavior

Missing, invalid, expired, revoked or unavailable required context
prevents mutation and saved-result disclosure.

Authorization denial must not reveal whether a creation request or
schedule exists.

No permissive fallback is allowed when an upstream service fails.
Synthetic authorization implementations belong only in isolated tests.

## Decisions pending review

- Service credential verification, audience and operation scope.
- Delegation proof and binding to user, service, operation and resource.
- Current-session validation and revocation interface.
- Canonical assignment and participant identifiers.
- Explicit schedule-creation permissions.
- Eligible assignment/contract lifecycle states.
- Authoritative revision format and freshness limits.
- Handling authorization changes between validation and database commit.
- Retry behavior after assignment revision or permission changes.
- Overlap, rescheduling and cancellation policies.
- HTTP status and safe error contract.

## Verification required

- Authorized creation reaches persistence.
- Authorized identical retry returns the original schedule ID.
- Changed payload with the same request key is rejected.
- Denied creation does not access persistence.
- Revoked permission prevents saved-result replay.
- Unavailable identity or assignment context prevents persistence access.
- Context for another assignment or operation is rejected.
- Default runtime configuration denies authorization.
- Existing persistence, concurrency, rollback and HTTP-denial tests pass.

## Scope limits

This draft does not establish live authentication or authorization.
Business HTTP routes remain disabled.
Schedule creation does not establish attendance, work completion,
payment approval or payment release.

## Member 2 review — 2026-12-02

State: requirements aligned; implementation acceptance and live
integration remain pending.

### Stable retry identity

Proposed idempotency identity combines:
- Verified calling-service identity.
- Verified delegated account identity.

Use canonical encoding with unambiguous field boundaries and an
explicit encoding version. The exact encoding requires review.

Assertion IDs, token values and session IDs do not define the
idempotency identity. Renewing an assertion or session must preserve
the retry identity for the same verified service and account.

A different service or account must not retrieve another principal's
saved result.

The existing caller_id storage field is not evidence of verified
identity. Its mapping, length bounds and compatibility with existing
records require review before live integration.

### Bound authorization context

Assignment and contract IDs, participant identities, explicit
permissions, lifecycle state and authoritative revision must refer
to the same consistently bound context.

Membership alone does not grant schedule-creation permission.

Auth foundations and browser-delivery proposals do not constitute
reviewed Operations authentication, delegation or current-session
interfaces. Existing BFF-to-Auth permissions must not be reused.

### Creation and replay

Distinguish authorization for a new creation from authorization to
disclose an already committed result.

Both require current authorization. Replay must not create a new
schedule or modify the original creation result.

Behavior after lifecycle, revision or permission changes remains
pending policy agreement. Do not assume that every original creation
condition must still hold for replay.

Before authorized lookup, denial must not reveal whether a request
or schedule exists.

### Freshness and concurrency

Freshness limits, revocation checks and authorization-change race
handling remain unresolved.

A revision value or authorization check before waiting for a
database lock does not guarantee current authorization at commit.

The isolated milestone must document and test its chosen check
points without claiming distributed commit-time authorization.

Distinct request keys are not deduplicated by creation idempotency.
Overlap enforcement requires an agreed policy, authoritative worker
binding and a separate concurrency strategy.

### Additional verification scenarios

- Expired or revoked session prevents persistence access.
- Wrong service audience prevents persistence access.
- Permission removal prevents unauthorized saved-result disclosure.
- New assertions or sessions preserve the verified retry identity.
- Different services and accounts have isolated retry identities.
- Ambiguous identity component combinations cannot share a namespace.
- Authorization changes during a database wait are detected at the
  defined revalidation point.
- Remaining races after revalidation are explicitly documented.
- Runtime authorization defaults to denial.
- Synthetic authorization implementations remain test-only.

### Delivery boundary

Continue isolated implementation and tests while live interfaces
and policy decisions remain pending.

Business HTTP routes remain denied.
Share the revised draft and exact commit for implementation review.

## Isolated implementation update — 2026-12-02

The application entry point checks authorization on every attempt.
It rechecks after acquiring the creation-request advisory lock,
before request lookup or schedule creation.

The runtime authorization adapter denies all attempts.
Synthetic authorization replacements remain confined to tests.
Business HTTP routes remain denied.

Local validation: 38 Operations tests passed, with no failures,
errors or skipped tests. Real PostgreSQL lock-wait tests confirm
that permission revocation during the wait prevents creation and
saved-result replay, preserving previously committed records.

This does not prevent authorization changes after revalidation
and before commit. Verified principal encoding, live identity/session
and assignment adapters, creation-versus-replay policy, lifecycle
rules and freshness guarantees remain pending.

## Creation and replay refinement — 2026-12-02

Current-attempt authorization runs before persistence and again after
acquiring the creation-request advisory lock.

New-creation authorization runs only after confirming that no saved
request exists. Identical retries skip new-creation prerequisites.

Result disclosure authorization receives the actual returned schedule ID
and runs after the persistence transaction commits.

If disclosure fails, the committed schedule remains stored. Recovery
uses the original caller scope and request ID. A new request ID remains
subject to current creation permission.

Local regression: 46 tests passed, with no failures, errors or skips.
Coverage includes post-commit disclosure denial and original-key recovery.

The runtime adapter continues to deny access. Live adapters, verified
principal encoding, detailed lifecycle/replay/disclosure policy and
commit-time authorization races remain unresolved.
Business HTTP routes remain denied.

## Verified principal boundary and compatibility proposal — 2026-12-03

### Implemented isolated boundary

ScheduleAuthorization.verifyPrincipal supplies the independently verified
calling-service and delegated-account identities. The application derives
the storage caller scope from those identities, replacing the callerId
supplied in the command.

ScheduleVerifiedPrincipal is a value object, not authentication proof.
Constructing it does not verify a service, account or session.

SchedulePrincipalScope uses versioned, length-prefixed UTF-8 encoding
and SHA-256 to produce an sc1: scope. Service and account identities
remain distinct, case-sensitive components without normalization.
The exact encoding and authoritative identity namespaces require review.

The application checks principal identity initially, after acquiring the
creation-request advisory lock and before result disclosure.
Missing principals or identity changes deny the operation.

Authorization checks for the current attempt, new creation and actual
result disclosure remain separate. Disclosure occurs after commit;
a disclosure denial does not roll back a committed schedule.

### Verified scenarios

The local Operations suite passed 72 tests.

Synthetic adapters verify that:
- Fresh principal objects with the same service/account identities
  recover the original result without new-creation permission.
- Changing the supplied callerId does not change the verified scope.
- Another service or account cannot retrieve the owner's result by
  supplying the owner's scope and request ID.
- Principal changes at the defined revalidation points deny access.
- Permission revocation during the advisory-lock wait prevents creation
  and replay.

These scenarios do not establish real token refresh, session validity,
revocation checking or service-audience verification.

### Proposed compatibility rules — pending review

Existing arbitrary caller_id values must not be interpreted as verified
service/account identities, including values that resemble sc1: scopes.

Do not fall back from a derived scope to a supplied or legacy caller ID.
Do not automatically copy or reassign legacy request records.

Before live use, inventory existing records and establish their origin.
Any migration must use independently established ownership, detect
collisions and preserve request fingerprints and schedule bindings.

If ownership cannot be established, deny recovery and use a reviewed
reconciliation process. Do not automatically retry with a new request ID:
that could create another schedule.

The same verified service/account identities retain their retry namespace
across renewed credentials. Identity renames, issuer changes, namespace
changes and future encoding versions require an explicit compatibility
decision; do not silently reinterpret existing records.

### Remaining dependencies

This compatibility section is a proposal, not an accepted migration policy.
Live service authentication, delegated-session validation, authoritative
assignment context, lifecycle permissions and freshness rules remain pending.

Revalidation does not eliminate authorization changes after the check
and before database commit.

The runtime adapter continues to deny access.
Business HTTP routes remain denied.

## Isolated cancellation proposal

The internal cancellation entry point derives the request scope from the
independently verified calling service and delegated account. It checks
current attempt authorization before persistence, again after the
request-key advisory lock, and again after the schedule row lock for a
new key. A change in the verified principal denies the attempt. New
cancellation permission uses the locked row's assignment binding and
requires explicit cancellation authority and lifecycle eligibility.

An identical retry skips new cancellation permission and returns the
saved schedule ID and result version, subject to current attempt and
disclosure authorization. After the transaction commits, the application
rechecks the principal and authorizes disclosure of the actual result
resource. If disclosure is denied, the committed result remains
recoverable under the original key once authority is restored.

The runtime adapter denies all cancellation attempts. Live authentication,
delegated session validation, authoritative assignment/contract lookup,
and cancellation and disclosure policies require review. Revalidation
leaves a window for authorization changes before commit. The internal
entry point has no HTTP route.

## Isolated rescheduling proposal

The rescheduling application service derives the request scope from the
verified service and delegated account. It authorizes each attempt before
persistence, rechecks after the advisory lock and after the schedule row
lock for new requests, and checks current disclosure authority after
commit. New rescheduling requires explicit permission for the locked
schedule and its existing assignment. Identical retries skip the new
mutation permission and return the saved schedule ID and version under
current attempt and disclosure authority. Disclosure denial preserves
original-key recovery.

The default runtime adapter denies rescheduling. Live identity, session,
assignment, lifecycle and disclosure rules require review. Revalidation
leaves a window for authorization changes before commit. The internal
entry point has no HTTP route.
