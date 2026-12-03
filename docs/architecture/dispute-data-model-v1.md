# Dispute data model v1 - proposal

Status: PROPOSED - pending domain and integration review.
Owner: Member 4.
Updated: 30 November 2026.

Related documents:

- dispute-foundation-v1.md
- ../api/disputes-v1.md

This document proposes Dispute-owned persistence.
It does not create tables, migrations or live integrations.

## 1. Ownership and identifiers

Dispute owns its database, credentials and migrations.
No foreign keys or queries cross service database boundaries.

Assignment, account and payment identifiers are opaque external references.
Their formats and maximum lengths require their owning contracts.
Do not trim or case-normalize external identifiers.

Propose UUIDs for Dispute-owned record identifiers.
Propose positive bigint aggregate versions internally.
JSON version serialization and bounds require joint agreement.

Store timestamps as timezone-aware instants and return UTC ISO 8601.

## 2. Proposed records

| Record | Purpose | Important fields |
|---|---|---|
| dispute_case | Current case state | id, assignment_id, opened_by_account_id, reason_code, description, status, version, created_at, updated_at |
| dispute_response_request | Track an administrator's request for a response | id, dispute_id, requested_account_id, requested_by_account_id, status, requested_at, answered_at |
| dispute_response | Preserve participant responses | id, dispute_id, response_request_id nullable, author_account_id, text, created_at |
| dispute_decision | Preserve administrative decisions | id, dispute_id, case_version, actor_account_id, outcome_code, rationale, created_at |
| dispute_history | Audit case transitions and mutations | id, dispute_id, case_version, action, actor_account_id, correlation_id, created_at |
| dispute_idempotency | Bind mutation retries to committed results | id, caller_scope, operation, target_scope, key, request_fingerprint, result_reference, response_snapshot, created_at, retain_until |
| dispute_financial_operation | Track coordination with Payment | id, dispute_id, decision_id nullable, assignment_id, payment_id, action, caller_scope, external_operation_id, request_fingerprint, dispatch_state, outcome, payment_reference nullable, created_at, updated_at |
| dispute_outbox | Publish minimal committed events | event_id, aggregate_id, aggregate_version, event_type, schema_version, payload, occurred_at, publication_state, attempts, next_attempt_at, lease_token nullable, lease_until nullable |

Field names and exact SQL types remain proposals.

Account references identify actors; stored references do not establish
current authorization or assignment membership.

Do not store passwords, session tokens, service credentials, recipient
email addresses or private Payment ledger data.

## 3. Case state and concurrency

Proposed case states:

- OPEN
- UNDER_REVIEW
- AWAITING_RESPONSE
- RESOLVED
- WITHDRAWN
- CLOSED

Enforce allowed state values in the database.
Validate transitions in the domain layer.

Mutation uses an expected aggregate version.
Atomically require the current version and increment it on success.
A stale version must not write responses, decisions, history or events.

If accepted by the team, enforce one active case per assignment using
a partial unique constraint for OPEN, UNDER_REVIEW and AWAITING_RESPONSE.

The active-case rule is proposed, not finalized.
Do not implement a read-then-insert check as the only concurrency control.

## 4. Responses and response requests

A response request records its intended recipient and requesting actor.
The recipient must be authorized through reviewed case/domain context.

Proposed request states are OPEN, ANSWERED and CANCELLED.
Deadline behavior and multiple simultaneous requests require review.

A response referencing a request must belong to the same dispute.
Enforce this relationship with database constraints.

Answering a request atomically creates the response, marks the request
answered and applies the agreed case transition.

The current API proposal assumes one outstanding requested response.
Supporting multiple requests requires an explicit lifecycle update.

Response text is private, bounded plain text.
Restricted administrator notes require a separate disclosure model and
must not be placed in participant-visible response records.

Migration V5 implements the private tables, same-case reference, bounded
response text and request timestamp checks. Runtime access is withheld.
The workflow must still establish current authorization and write the
response, request state, case version, history and outbox atomically.

## 5. Decisions and history

Decision records are immutable through ordinary application operations.
Corrections must preserve prior decisions through an explicit reviewed
supersession process; editing a prior decision is not permitted.

The initial lifecycle allows one decision resolving a case.
Reopening and additional decisions remain unavailable until specified.

History records include action, actor, version and correlation reference.
Do not duplicate complete descriptions, evidence or credentials in history.

Immutability is subject to an agreed retention/deletion policy.
It is not a justification for indefinite storage of personal information.

## 6. Idempotency

Enforce uniqueness for the agreed caller/operation/key scope.
Store target and canonical validated request binding.

- Identical authorized retries return the saved committed result.
- Different target or payload under the same scoped key returns a conflict.
- Concurrent retries produce at most one committed mutation.
- Reauthorize before disclosing a saved response.

Case mutation, history, response/decision records, idempotency result
and outbox events commit in one local database transaction.

A rolled-back transaction must not leave a successful idempotency result.

Response snapshots are sensitive Dispute data.
Apply the same access protection as the underlying case.
Retention and replay behavior require agreement before implementation.

Request fingerprint rules must cover operation, target and payload.
Fingerprint storage must not expose private text through logs.

## 7. Financial coordination

Keep case state separate from financial operation state.

Proposed local dispatch states:

- NOT_DISPATCHED
- DISPATCHING
- AWAITING_RECONCILIATION
- FINISHED

Proposed operation outcomes:

- PENDING
- CONFIRMED
- REJECTED
- UNKNOWN

Outcome is null before any submission.
PENDING means Payment acknowledged an operation still in progress.
UNKNOWN means submission may have succeeded but the outcome is uncertain.

CONFIRMED must identify the specific action confirmed by Payment.
It does not imply that other financial actions completed.

Persist the stable external operation identity before network submission.
Retries and status lookup reuse that identity.

Do not hold database transactions open during external network calls.
Use durable work claims, bounded retries and reconciliation.

Do not mark an operation rejected solely because a request timed out.
Do not dispatch a replacement operation to work around uncertainty.

Payment owns assignment/payment binding, financial eligibility, concurrency,
amounts, commission, ledger and execution.

Dispute does not store financial balances or calculate settlement amounts.
Any future monetary fields must follow Payment's decimal-string integer
minor-unit representation with explicit currency.

Financial dispatch remains disabled until the contract is reviewed.

## 8. Outbox and delivery

Persist an event in the same transaction as its associated mutation.
Event IDs remain stable across publication retries.

Delivery is at least once.
Consumers deduplicate durably by producer and event ID.

Propose unique event identity and an aggregate-version/event-type
constraint appropriate to the final event design.

Workers claim work using leases and fencing tokens.
A stale worker must not acknowledge another worker's claim.

Define ordering, retry limits, version-gap recovery, failure handling
and controlled replay in the event contract.

Outbox payloads exclude descriptions, response text, evidence, signed URLs,
verification links and unnecessary personal information.

Broker publication success does not prove Notification delivery.

## 9. Evidence metadata

Evidence storage is not part of the enabled initial foundation.

A later reviewed design may add:

- Dispute-owned evidence identifier.
- Case reference.
- Uploader reference.
- Private storage object reference.
- Verified media type and byte size.
- Integrity hash.
- Quarantine/scanning status.
- Creation, retention and deletion timestamps.

Do not store permanent public URLs.
Do not accept arbitrary external URLs as trusted evidence references.
Download authorization must be checked at access time.

Storage, scanning, upload limits and retention require agreement before
uploads or downloads are enabled.

## 10. Constraints and indexes

Propose:

- Primary keys for every record.
- Local foreign keys for Dispute-owned relationships.
- Unique scoped idempotency keys.
- Unique external financial operation identities within caller scope.
- Positive aggregate versions and valid enum checks.
- Same-case constraints for response requests and decision references.
- Active-case uniqueness if the team accepts that rule.
- Case listing indexes matching agreed authorization and cursor queries.
- Outbox and reconciliation work indexes matching worker claim queries.

Do not finalize production indexes before queries and access rules exist.

## 11. Retention, privacy and operations

Retention periods remain OPEN for case content, history, idempotency,
financial coordination metadata, outbox records and backups.

Deletion must preserve required deduplication and financial reconciliation
without retaining unnecessary personal content.

Agree restricted runtime/migration roles and controlled migrations.
Use schema validation rather than automatic production schema updates.

Logs must exclude case text, evidence, credentials and raw snapshots.
Operational metrics must not expose account or dispute identifiers
as unbounded metric labels.

## 12. Required database tests

- Concurrent creation under the agreed active-case rule.
- Atomic version checks and transition writes.
- Same-case response/request binding.
- Idempotent retries and payload mismatches.
- Rollback of case, history, result and outbox writes.
- Immutable decision behavior.
- Stable financial operation identity across retries.
- Lost-response reconciliation.
- Outbox lease expiry and stale-worker protection.
- Migration from an empty database and supported upgrade paths.
- Runtime-role restrictions.
- Retention and deletion behavior after policy agreement.

This proposal does not establish implemented persistence or integration.
