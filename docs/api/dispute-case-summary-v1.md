# Dispute case summary v1

Status: DRAFT - internal implementation; public contract pending review.
Owner: Member 4.
Reviewers: Members 1 and 2, with relevant domain owners.
Updated: 2 December 2026.
Tracking issue: #98.

## 1. Implemented scope

The persistence profile provides an internal single-case summary query
and an application service with authorization checks before lookup and
before returning the outcome.

No business HTTP route is enabled. This document does not establish an
approved browser response or live authorization integration.

The repository queries the Dispute-owned database only. It does not
query another service's database.

## 2. Internal projection

The summary contains these record components:

| Component | Meaning |
| --- | --- |
| caseId | Dispute case identifier |
| assignmentId | Opaque assignment reference |
| status | OPEN or UNDER_REVIEW |
| version | Current committed case version |
| createdAt | Case creation instant |
| updatedAt | Last committed case update instant |

The projection excludes descriptions, account identifiers, reason codes,
history, internal notes, evidence and event identifiers.

Exclusion from this projection does not establish a complete field-level
disclosure policy. Permission to disclose every included field, including
the assignment reference, still requires review.

The Java financialCapability() method always returns UNAVAILABLE.
It is not a record component or an approved serialized HTTP field.

UNAVAILABLE describes the implementation's financial capability. It does
not establish whether Payment has placed a hold, released funds, issued
a refund or completed any financial operation.

The summary's logging representation is redacted.

## 3. Authorization sequence

DisputeCaseReadService performs the following steps:

1. Require a proof reference and case identifier.
2. Ask authorizeLookup for current authority to look up that case.
3. Reject an unavailable caller context.
4. Fetch the internal projection.
5. Reject a returned projection with a different case identifier.
6. Ask authorizeOutcome to authorize the exact present or absent outcome.
7. Return the outcome only after authorization succeeds.

An identifier alone grants no access.

A future live adapter must independently validate the calling service,
intended audience and operation, delegated identity, current session and
explicit resource permissions.

The adapter must bind outcome authorization to the current caller and
the actual returned case, assignment, version and disclosed fields.

An earlier successful check is not a reusable authorization credential.

## 4. Missing cases and dependency failures

An empty repository result still passes through authorizeOutcome.

The public policy for distinguishing missing resources from inaccessible
resources remains pending. Optional.empty() is an internal result and
does not define an HTTP status or authorize disclosure of absence.

Required authorization context that is missing or unavailable prevents
the application service from returning either a summary or absence.

Database failures propagate as failures; they are not converted into
missing-case results.

Safe HTTP errors, response timing and resource concealment require review
before enabling a route.

## 5. Default implementation

UnavailableDisputeCaseReadAuthorization denies operation by reporting
authorization unavailable.

It is the default persistence-profile implementation. There is no live
proof registry, Auth adapter or assignment-permission adapter in this
milestone.

Allowing mocks exist only in tests and do not establish live security
acceptance.

DisputeCaseSummaryRepository is an internal persistence primitive without
authorization. Future business callers must use the reviewed application
boundary rather than expose this repository directly.

## 6. Snapshot and concurrency limits

The query returns a committed database snapshot observed by its SELECT.
It does not promise that the case remains unchanged after the query.

Outcome authorization must assess the returned snapshot. The service
does not provide atomic coordination with external authorization state.

Permission changes after the final check remain a live-integration
design concern. This milestone does not resolve cross-service revocation
races or define acceptable context age.

There is no application-level summary cache in this implementation.
Future HTTP cache controls require their own explicit implementation.

## 7. Read effects

The summary path performs no case mutation and creates no history,
outbox or idempotency record.

It does not publish events, contact Payment, deliver notifications or
process evidence.

No new database migration is required.

## 8. Verification

Local verification on 2 December 2026:

- 78 ordinary tests passed.
- 52 PostgreSQL integration tests passed.
- No failures, errors or skipped tests were reported.
- Packaging completed successfully.

The new feature contributes:

- 15 read-service unit tests.
- 6 summary projection tests.
- 7 PostgreSQL read integration tests.

Tests cover authorization ordering, present and absent outcomes, default
denial, repository failures, incorrect returned identifiers, projection
limits, committed OPEN and UNDER_REVIEW values, and unchanged fixture
record counts during reads.

The persistence CI selection includes DisputeCaseReadIT.
Hosted verification for this feature remains pending.

## 9. Remaining acceptance work

Before live delivery, agree and implement:

- Service and delegated identity validation.
- Current-session and resource-permission checks.
- Field-level disclosure and absence concealment.
- Context freshness, revocation and authorization-change handling.
- HTTP response, error and cache-control contracts.
- Frontend integration and end-to-end verification.

Business routes and live integrations remain disabled.
Issue #98 remains open.