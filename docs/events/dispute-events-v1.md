# Dispute events v1 - proposal

Status: PROPOSED - pending producer/consumer and disclosure review.
Producer owner: Member 4 / Dispute.
Notification consumer owner: Member 3.
Updated: 30 November 2026.

Related documents:

- ../api/disputes-v1.md
- ../architecture/dispute-data-model-v1.md
- ../api/dispute-payment-coordination-v1.md

No event publisher, consumer or general dispute notification capability
is implemented by this document.

## 1. Boundary

Events describe committed Dispute facts.
They do not authorize financial execution or grant access to a case.

Payment holds, refunds and releases require the reviewed Payment contract.
A case decision event must not trigger financial execution automatically.

Notification's existing email-verification contract is separate.
Do not submit dispute messages through its verification endpoint.

## 2. Proposed transport

Propose a restricted Dispute-owned Kafka topic.
Final topic name, retention, partition count and ACLs remain OPEN.

- Partition key: disputeId.
- Producer: authenticated Dispute publisher.
- Consumers: explicitly authorized service identities.
- Delivery: at least once.
- Publication source: Dispute transactional outbox.

Do not forward Kafka payloads directly to browsers.

## 3. Proposed envelope

| Field | Proposed representation |
|---|---|
| eventId | Stable UUID generated before transaction commit |
| eventType | Allowlisted event type |
| schemaVersion | Integer 1 |
| producer | dispute |
| aggregateId | Dispute-owned case ID |
| aggregateVersion | Canonical positive decimal string; final bounds OPEN |
| occurredAt | UTC ISO 8601 timestamp of the committed domain change |
| correlationId | Opaque bounded correlation reference |
| causationId | Preceding command/event reference or null |
| data | Event-specific allowlisted object |

aggregateId equals data.disputeId.

Compare aggregate versions numerically, never lexicographically.
Correlation and causation references must not contain credentials or
unnecessary personal information.

Exact identifier lengths, timestamp precision and version bounds require
agreement before schema implementation.

## 4. Proposed event schemas

Every data object contains disputeId.
Only the following additional fields are proposed.

| Event type | Additional required data fields |
|---|---|
| DISPUTE_OPENED | None |
| DISPUTE_REVIEW_STARTED | None |
| DISPUTE_RESPONSE_REQUESTED | responseRequestId |
| DISPUTE_RESPONSE_ADDED | responseId; responseRequestId nullable |
| DISPUTE_DECISION_RECORDED | decisionId |
| DISPUTE_WITHDRAWN | None |
| DISPUTE_CLOSED | None |

Record identifiers refer to Dispute-owned records.

A response that answers a request may also move the case back to review.
DISPUTE_RESPONSE_ADDED describes that committed mutation; do not require
a second review-started event for the same mutation.

For every committed case mutation that increments the case aggregate
version, store exactly one case event atomically in the same database
transaction. The aggregate version identifies that mutation.

Rejected requests, reads and identical idempotent retries do not increment
the case version or create another event.

Publication retries reuse the original event ID, version and payload.

Financial reconciliation and outbox publication bookkeeping remain separate
from case versioning. If reconciliation also causes a genuine case mutation,
that mutation follows the same atomic version/event rule.

Members 1 and 3 support this direction. Event-vocabulary coverage and
implementation verification remain pending.

A decision event does not mean a refund or release occurred.
A withdrawal/closure event does not mean a financial hold was removed.

Reason codes, outcome codes, participant IDs and financial references
are omitted from this minimal proposal.

## 5. Synthetic envelope example

The following is illustrative test data, not a live case:

&#x20;   {
&#x20;     "eventId": "11111111-1111-4111-8111-111111111111",
&#x20;     "eventType": "DISPUTE_DECISION_RECORDED",
&#x20;     "schemaVersion": 1,
&#x20;     "producer": "dispute",
&#x20;     "aggregateId": "22222222-2222-4222-8222-222222222222",
&#x20;     "aggregateVersion": "4",
&#x20;     "occurredAt": "2026-11-30T12:00:00Z",
&#x20;     "correlationId": "synthetic-correlation-001",
&#x20;     "causationId": null,
&#x20;     "data": {
&#x20;       "disputeId": "22222222-2222-4222-8222-222222222222",
&#x20;       "decisionId": "33333333-3333-4333-8333-333333333333"
&#x20;     }
&#x20;   }

## 6. Privacy and recipient resolution

Events exclude:

- Case descriptions and response text.
- Decision rationale and restricted administrator notes.
- Evidence content, storage paths and signed URLs.
- Recipient addresses, phone numbers and display names.
- Verification credentials, tokens and service secrets.
- Payment amounts, ledger data and provider internals.

Case identifiers are still protected data.
Restrict broker access and avoid logging complete event payloads.

Notification needs a reviewed, authorized mechanism to resolve:

- Eligible recipients for the specific event.
- Permitted channel and contact destination.
- Current disclosure permission.
- Approved template and minimal template fields.

No recipient-resolution API is assumed available.
Do not query another service's private tables.

An event is a historical fact, not current authorization.
Recheck required disclosure before creating or delivering a notification.
If resolution is unavailable, retry or hold without inventing recipients.

Late response-request events must not imply that a request is still open.
Use authoritative current context to suppress or adapt obsolete messages.

## 7. Outbox guarantees

Commit case mutation, history, idempotency result and event atomically.

- Rollback creates no publishable event.
- Retries reuse eventId and the original payload.
- Publication time must not replace occurredAt.
- Publish per-case mutations in aggregate-version order.
- Use durable claims, leases and stale-worker fencing.
- Publication acknowledgement does not establish notification delivery.

A publisher crash after broker acceptance may cause redelivery.
Consumers must handle this safely.

## 8. Consumer idempotency

Deduplicate durably using producer and eventId.
Store a payload fingerprint to detect conflicting reuse of an event ID.

An identical duplicate must not create another logical notification.
Conflicting content under the same identity must be quarantined and alerted.

Atomically persist consumer acceptance and durable notification work.
Acknowledge broker processing only after the durable handoff succeeds.

Do not call an external delivery provider inside that database transaction.

Propose a unique logical delivery key based on event ID, recipient,
channel and template version.
Recipient identity and delivery metadata require appropriate protection.

Deduplication retention must cover agreed broker retention and replay windows.
Replay after expiry requires an explicit recovery procedure.

## 9. Ordering and version gaps

Do not assume ordering across topics.

The complete case-event stream must contain exactly one event for each
committed mutation that increments the case version.

Consumers enforcing contiguous versions must receive the complete stream,
including events that do not generate a user notification.

Implementation must verify event-vocabulary coverage for every case mutation.
Atomic event creation does not establish exactly-once Kafka delivery.

Consumers requiring sequential processing track the last accepted version
per aggregate and detect gaps.

On a gap:

- Hold affected sequential processing.
- Retry or recover through a reviewed replay/reconciliation mechanism.
- Do not silently skip to a later version.

A consumer starting after version 1 needs a reviewed bootstrap procedure.
Do not assume missing history can always be recovered from current state.

An old event with an unknown event ID must not be silently treated as an
identical duplicate solely because its aggregate version is lower.

## 10. Retry and failure handling

Use bounded retries with backoff and jitter for transient failures.

Unknown schema versions, invalid payloads, identity conflicts and
non-retryable failures require quarantine/failure handling and alerts.

Do not let a failed earlier case event be silently bypassed by later events
where sequential processing is required.

Controlled replay preserves event IDs and original payloads.
Notification retries must preserve logical delivery identity.

Provider acceptance is not proof of inbox delivery.
An uncertain provider outcome requires reconciliation before blind resend.

Exact retry limits, failure storage, replay permissions and operational
ownership require Member 3 review.

## 11. Schema evolution

Implement explicit envelope and event-specific schema validation.

Under this proposal, reject unexpected fields rather than silently
forwarding them to templates or logs.

Additive fields therefore require coordinated schema evolution.
Breaking changes require a new schema version and compatibility plan.

Consumers must not guess how to process unsupported versions.

## 12. Required tests

- Atomic mutation/outbox commit and rollback.
- Stable event ID and payload during publication retries.
- Duplicate broker delivery.
- Conflicting payload under the same event ID.
- Atomic consumer acceptance and durable notification creation.
- Worker crash after provider or broker acceptance.
- Aggregate ordering, gaps and bootstrap behavior.
- Unknown schema versions and unexpected fields.
- Missing or unavailable recipient/disclosure resolution.
- Permission withdrawal before delivery.
- Obsolete response-request suppression.
- Replay without duplicate logical notifications.
- Exclusion of sensitive content from events and logs.

## 13. Open decisions

- Topic name, ACLs, retention and deployment.
- Final envelope types, bounds and event vocabulary.
- Per-mutation event/version invariant.
- Recipient-resolution interface and authority.
- Allowed channels, templates and notification preferences.
- Disclosure revalidation and withdrawal-race handling.
- Deduplication retention and replay procedures.
- Retry limits, failure handling and alert ownership.
- Delivery-status exposure to authorized callers.

Member 3 must review the Notification consumer contract.
Member 2 must review identity, contact and disclosure dependencies.
Member 1 must review approved user-facing wording and navigation.

This proposal enables no notifications or live integration.

## 14. Cross-member review record

Review recorded: 30 November 2026.
Tracking Issue: #98.

Member 3 supports the atomic case-version/event invariant and retains
ownership of the Notification consumer side of integration.

Member 1 supports the invariant from the frontend perspective.
Detailed frontend contract acceptance remains pending review.

Both confirmations support the direction, not implemented integration.

### Browser and disclosure boundary

Browsers receive authorized API/WebSocket data through the reviewed BFF flow.
Do not expose the complete internal case-event stream to participant feeds.

Duplicate or older updates must not overwrite newer displayed state.
A detected version gap triggers an authorized state reload.
Restricted events must not be disclosed merely to fill a participant-feed gap.

Receiving an internal event does not authorize participant disclosure.
Notification must resolve current recipients and permissions.

Case decisions and Payment execution remain separately displayed.

### Remaining work

- Verify event-vocabulary coverage for all case-version mutations.
- Define bootstrap, retention, replay and version-gap recovery.
- Implement and test outbox publication and duplicate-safe consumption.
- Agree recipient-resolution and disclosure interfaces.
- Verify authorized browser update and reload behavior.

Financial dispatch, Notification delivery, evidence uploads and live
integration remain disabled. Isolated development may use labelled test doubles.

## 15. Internal publication tracking implementation

Updated: 3 December 2026.

Flyway V4 adds dispute.dispute_outbox_publication as separate publication
bookkeeping. Original outbox event facts remain unchanged.

DisputeOutboxPublicationRepository provides:

- claimNext: claim at most one eligible event.
- markPublished: record acknowledgement for the current unexpired lease.
- scheduleRetry: return the current unexpired claim to pending work.

Scheduling, broker clients and live delivery remain disabled.

### Claims and ordering

Missing tracking rows represent unpublished events. The repository
initializes up to 100 missing rows per claim transaction.

Claims use a new UUID lease token and increment the attempt count.
Eligible work includes due pending events and expired in-flight claims.

An earlier unpublished aggregate version blocks later events for that
case, including when the earlier event has no tracking row.

SKIP LOCKED avoids waiting on publication rows locked by another worker.
An empty claim does not prove the entire outbox is drained.

This provides database claim ordering. It does not establish strict
broker arrival order: an expired worker may still finish an external
send after another worker has reclaimed the event.

### Lease fencing and retries

Lease durations accept whole seconds from 1 through 300.
Retry delays accept whole seconds from 0 through 3600.

Completion and retry require the current lease token and an unexpired
lease, checked using the database clock after acquiring the publication
row lock.

Expired or replaced tokens cannot complete or reschedule the claim.
A false result does not authorize another broker send.

Claims and retries preserve the original event identity, aggregate
version, correlation reference and occurrence time.

Each repository operation owns a short transaction and rejects an
ambient transaction. Broker calls must occur outside these transactions.

Lease fencing protects database bookkeeping. It cannot cancel an
external send already in progress or provide exactly-once delivery.

The repository does not implement retry classification, exponential
backoff, jitter, quarantine or alerts. Those remain production requirements.

### Data and permissions

Publication tracking does not increment the case version or create
additional case history, outbox events or idempotency results.

Runtime permissions allow reading, inserting and updating publication
state columns. They do not grant updates to original outbox facts.

Tracking rows reference their outbox event and are removed if an
authorized deletion removes that event. No production retention or
deletion procedure is implemented.

Claim objects are internal representations, not approved wire envelopes.
Their logging representation is redacted.

### Verification

Local verification on 3 December 2026 passed:

- 88 ordinary tests.
- 66 PostgreSQL integration tests.
- No failures, errors or skipped tests.
- Packaging succeeded.
- V3-to-V4 migration applied successfully.

Eight publication integration tests cover empty work, original event
facts, completion, per-case ordering, retry timing, replaced tokens,
expired-lease recovery, competing claims and ambient transaction rejection.

The integration tests require an empty isolated test outbox and no
concurrent publication workers. They remove only their own fixtures.

Persistence CI includes DisputeOutboxPublicationIT.
Hosted verification for this change remains pending.

### Remaining delivery work

- Implement the reviewed broker adapter and production invocation.
- Agree the wire envelope, topic, ACLs and retention.
- Implement bounded retry policy, quarantine and operational alerts.
- Verify crash recovery around broker acceptance.
- Agree consumer deduplication and ordering/recovery behavior.
- Verify Notification recipient and disclosure resolution.

No Kafka delivery, Notification delivery or financial execution is
enabled. Business routes and live integrations remain disabled.
Issue #98 remains open.

## 16. Internal worker

The internal worker performs one attempt per explicit call. Its adapter receives
the original event facts, and confirmed destination acknowledgement precedes
publication bookkeeping. A lost lease or unconfirmed write ends the call.
See the [service README](../../services/dispute/README.md#internal-single-attempt-worker)
for retry and interruption behavior. The transport record is internal. The
wire envelope and live destination still require review.

The three worker integration cases run in the existing
`DisputeOutboxPublicationIT` CI entry. They cover the default adapter,
transaction boundaries, stable retry facts and acknowledgement after lease
expiry. The PostgreSQL regression passed 69 tests and the runtime permission
checks on 3 December 2026.
