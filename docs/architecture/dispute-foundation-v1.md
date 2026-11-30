# Dispute service foundation v1

Status: PROPOSED implementation foundation.
Owner: Member 4.
Updated: 30 November 2026.

Dispute implementation ownership has transferred to Member 4.
Member 3 retains Payment and Notification integration responsibilities.

This document records ownership and proposes the initial implementation
scope. It does not establish implemented endpoints or approved live
integration contracts.

## 1. Repository inspection

The inspected checkout contains:

- Dispute ownership records in Member 3 and Member 4 progress documents.
- A Payment test covering release rejection during a dispute hold.
- No tracked Maven or Gradle build files found by the inspection.
- No dedicated Dispute implementation identified in the supplied output.

A Payment hold test does not establish an available, authorized
Dispute-to-Payment interface.

The older unified architecture describes an all-NestJS backend direction.
It requires a focused update reflecting the team's later stack allocation.

## 2. Ownership

| Area | Owner |
|---|---|
| Dispute service implementation, persistence and tests | Member 4 |
| Marketplace/admin screens and BFF integration | Member 1 |
| Auth identity and session validity | Member 2 |
| Authoritative assignment membership and contract context | Member 2's relevant domain services |
| Payment eligibility, commission, ledger and financial execution | Member 3 / Payment |
| Operational attendance and completion context | Member 3 / Operations |
| Notification delivery and consumer integration | Member 3 / Notification |
| Shared deployment and infrastructure coordination | Member 4 |

Dispute owns its case lifecycle and reviewed decision records.

Authentication does not by itself authorize access to a dispute.
Dispute must enforce resource-level permissions using reviewed domain
context and approved administrative authority.

## 3. Stack allocation

The agreed direction is:

- Preserve existing Auth, Payment and Notification NestJS services.
- Use Java/Spring Boot for the new Dispute service.
- Use PostgreSQL with Dispute-owned credentials and migrations.
- Use Spring Security for the reviewed authentication integration.
- Commit Maven Wrapper configuration for reproducible builds.
- Propose Flyway for database migrations.
- Keep ML in the independent Python/FastAPI service.

Exact Java distribution, framework versions, Maven version, migration
dependencies and container image references must be confirmed and pinned
before scaffolding.

Service name, package namespace, database/role names and host port require
confirmation against shared allocations.

No existing service rewrite is included.

## 4. Proposed initial MVP

Subject to lifecycle and permission review, implement:

- Authorized dispute creation against one canonical assignment.
- Authorized case retrieval and bounded case listing.
- Explicit case status and aggregate version.
- Authorized responses and an auditable case history.
- Administrative review and decision recording.
- Durable idempotency for mutation requests.
- Database concurrency protection for agreed lifecycle invariants.
- A transactional outbox for agreed dispute events.
- Explicit financial coordination status separate from case status.
- Safe error responses, correlation references and operational logging.

One active dispute per assignment is an initial proposal.
Its active-state definition and exceptions require joint agreement before
a database constraint is finalized.

## 5. Explicit exclusions

The initial foundation does not include:

- Direct access to another service's private database.
- Commission calculations or ledger modifications.
- Automatic refunds, releases, penalties or financial outcomes.
- Claims that funds are frozen without Payment confirmation.
- Claims that a recorded decision executed a financial transaction.
- A separate email sender inside Dispute.
- Unreviewed access to private Chat or Operations data.
- Public evidence storage or unrestricted file uploads.
- Automatic adverse decisions after an unanswered dispute.
- AI-generated binding dispute decisions.

Financial actions remain unavailable until reviewed integration exists.
Test doubles must be explicitly labelled as mocks.

## 6. Lifecycle decisions requiring review

Before enabling the relevant transitions, agree:

- Who can open a dispute and against which assignment states.
- Opening deadlines and the authoritative time used to enforce them.
- Whether disputes are allowed after payment release.
- Who may respond and which information each participant may see.
- Administrative roles, MFA and decision authority.
- Withdrawal, closure and reopening rules.
- Whether resolved and closed are distinct states.
- Response deadlines and escalation behavior.
- The definition of an active dispute.
- Required handling when authoritative domain checks are unavailable.

The API contract must include a transition table with:

- Current state.
- Actor and required authority.
- Prerequisites.
- Resulting state.
- Durable side effects.
- External coordination requirements.
- Conflict and retry outcomes.

No timeout may silently produce a refund, release or penalty.

## 7. Proposed persistence boundaries

The detailed schema remains subject to review.

Expected Dispute-owned records include:

- Case identity and canonical assignment reference.
- Participant references needed for authorized case handling.
- Case status and aggregate version.
- Structured reason and bounded case description.
- Responses with authorship and timestamps.
- Decision history with actor, rationale and version.
- Financial coordination operations and reconciliation status.
- Idempotency records.
- Audit records.
- Transactional outbox records.
- Evidence metadata only after storage requirements are agreed.

External references do not grant permission to retrieve external data.

Do not copy complete private profiles, chat histories or payment records
into Dispute without an explicit reviewed need and disclosure contract.

## 8. Payment coordination requirements

Member 4 and Member 3 must review a contract covering:

- Dispute and decision references.
- Assignment and payment binding.
- Requested action and required authority.
- Stable caller-scoped operation and idempotency identifiers.
- Payload mismatch and concurrent request behavior.
- Confirmed, rejected, pending and uncertain outcomes.
- Status lookup and lost-response reconciliation.
- Concurrent release, hold and refund handling.
- Retry rules and terminal outcomes.

Opening a dispute must not report a confirmed hold until Payment confirms it.

A recorded decision and its financial execution are separate facts.
An uncertain response must not be treated as success or definite failure.
Retries must preserve the original operation identity.

Payment remains authoritative for financial state and execution.

Refund execution and real provider payouts must not be assumed available.

## 9. Notification integration requirements

Draft minimal versioned dispute events for Member 3's review.

Events must include agreed envelope fields such as:

- Stable event ID.
- Event type and schema version.
- Producer.
- Aggregate ID and aggregate version.
- Occurrence timestamp.
- Correlation and causation references where applicable.
- Minimal event-specific data.

Exclude evidence content, verification credentials, signed URLs and
unnecessary personal information.

Persist events through a transactional outbox.
Consumers must handle duplicate delivery safely.

Email-verification storage and delivery do not establish implemented
general dispute notifications.

## 10. Evidence security

Evidence uploads remain disabled until the team agrees:

- Private storage ownership and access controls.
- Allowed file types and verified content types.
- File size, count and request limits.
- Quarantine, scanning and clean-file release behavior.
- Authorized upload and download flows.
- Short-lived download authorization and revocation behavior.
- Retention, deletion and any required preservation rules.
- Audit requirements and protection against sensitive logging.

Filenames and client-supplied content types are not trusted.
Evidence must not be included in public URLs or event payloads.

## 11. Authentication and authorization dependencies

The reviewed integration must establish:

- Validated caller identity and session requirements.
- Trusted service identity where service-to-service calls are used.
- Canonical assignment membership and contract context.
- Administrative permissions and required MFA state.
- Per-operation and per-field disclosure rules.
- Missing-versus-inaccessible resource behavior.
- Failure handling when required checks are unavailable.

Caller-supplied account IDs and roles are not authoritative.

Unknown or unavailable authorization context must not permit disclosure
or mutation.

## 12. Proposed milestones

| Milestone | Deliverable | Current status |
|---|---|---|
| D0 | Repository inspection and ownership record | Inspection supplied; document proposed |
| D1 | MVP Issue, lifecycle, API and integration drafts | Planned |
| D2 | Confirmed stack and isolated service scaffold | Planned |
| D3 | Persistence, lifecycle and authorization tests | Planned |
| D4 | Reviewed Payment and Notification adapters | Blocked on contracts and interfaces |
| D5 | Frontend integration and complete workflow verification | Planned |

Mark future evidence as proposed, mocked, locally tested, CI-tested or
integrated as appropriate.

Implementation ownership is not completed functionality.

## 13. Required verification

Plan tests for:

- Unauthorized case creation, access and mutation.
- Assignment membership and administrator permission enforcement.
- Missing and unavailable authoritative context.
- Allowed and forbidden lifecycle transitions.
- Concurrent creation under the agreed active-case rule.
- Stale aggregate versions.
- Idempotent retries and payload mismatches.
- Atomic case, audit and outbox persistence.
- Duplicate event delivery.
- Payment pending, rejected, confirmed and uncertain outcomes.
- Lost-response reconciliation and concurrent financial actions.
- Safe errors and exclusion of sensitive information from logs.
- Database migrations and container startup.
- The complete integrated workflow after interfaces are available.

Mocks establish local behavior only.

## 14. Next review package

Prepare and share:

- This ownership and foundation document.
- An MVP Issue with acceptance criteria and dependencies.
- Lifecycle and API request/response/error proposals.
- Proposed data model and idempotency rules.
- Payment coordination proposal.
- Notification event proposal.
- Evidence security and retention questions.
- Explicit integration blockers and milestone statuses.

Member 1 reviews frontend behavior and disclosure needs.
Member 2 reviews identity, assignment context and domain permissions.
Member 3 reviews Operations, Payment and Notification boundaries.

No live integration is approved by this document.

## 15. Cross-member review status

Review recorded: 30 November 2026.
Tracking Issue: #98.

Member 1 supports the ownership split, separation of case decisions from
financial execution, and the event/version direction from the frontend side.
Detailed frontend document acceptance remains pending review.

Member 3 supports isolated foundation development with labelled test doubles.
Payment retains financial authority and concurrency control.
Independently owned Payment hold records remain an integration blocker.

Members 1 and 3 support exactly one atomically stored case event per committed
mutation that increments the case version. This is not exactly-once delivery.
Publication retries preserve the original event identity, version and payload.

Internal consumers enforcing contiguous versions need the complete case stream.
Participant feeds must not expose restricted events to fill version gaps;
browsers recover through an authorized state reload.

Detailed review records are maintained in:

- ../api/disputes-v1.md
- ../api/dispute-payment-coordination-v1.md
- ../events/dispute-events-v1.md

Member 2's identity, assignment-context and authorization dependencies remain
unresolved in this review record. No Member 2 acceptance is inferred.

Stack pins, lifecycle/product decisions, event-vocabulary coverage,
bootstrap/replay behavior and integration tests remain pending.

Financial dispatch, Notification delivery, evidence uploads and live
integration remain disabled. Issue #98 remains open.
