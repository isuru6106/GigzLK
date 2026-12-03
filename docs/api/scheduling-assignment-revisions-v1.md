# Operations assignment revision contract proposal

Status: Draft for review by the assignment owner and Members 2 and 3.

## Context

Operations owns schedule records and their local versions. The assignment
owner provides authoritative assignment and contract state. A schedule
version detects competing Operations changes. An assignment revision
identifies the upstream state used to decide whether an operation is
allowed. The two versions have different lifecycles.

## Context Operations needs

For the exact operation and resource, Operations needs an authoritative
binding of assignment ID, contract ID, participant identities, lifecycle
state, and revision. The binding must support an explicit decision about
the verified service and delegated account. Membership alone grants no
permission. For an existing schedule, resolve the assignment using the
schedule's stored binding. For creation, verify the requested assignment
with its owner.

Treat the upstream revision as opaque until the owner defines its format,
scope, and comparison rules. Keep the verified context associated with
the operation through authorization. An unavailable or inconsistent
context denies the operation.

## Proposed handling

| Case | Proposed Operations behavior |
| --- | --- |
| New mutation | Resolve current context and check explicit operation permission and lifecycle eligibility. Revalidate after the relevant request and schedule-row lock waits before applying the mutation. |
| Revision changes during the attempt | Deny the pending mutation if its authorization decision depended on the earlier revision. A subsequent attempt must resolve fresh context and satisfy the local expected-version check where applicable. |
| Committed request replay | Recover the original outcome only after authorizing the current attempt and disclosure for the actual resource. Keep the original outcome even when disclosure is denied. |
| Upstream timeout or context mismatch | Deny the affected attempt or disclosure. Preserve committed request records for later recovery. |

Revalidation can detect a revision change before a checkpoint. An upstream
change can still occur after the last check and before PostgreSQL commits.
Any stronger guarantee requires an agreed coordination mechanism with
the assignment owner.

## Decisions for review

1. Which service owns the binding, and which authenticated interface can
   Operations use to resolve it?
2. What changes advance the revision, and what freshness and outage rules
   apply to creation, rescheduling, cancellation, listing, and replay?
3. Which lifecycle states and permissions allow each operation? When can
   an earlier result still be disclosed after a revision change?
4. Is the remaining check-to-commit window acceptable for each operation?
   If policy requires a stronger guarantee, what can the owner support?

Business HTTP routes stay denied while live authority is pending.