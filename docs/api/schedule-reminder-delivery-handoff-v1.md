# Schedule reminder delivery handoff proposal

Status: Draft for Operations, Notification, and assignment-owner review.

## Ownership

Operations owns the schedule, reminder timing, and candidate lease.
Notification owns delivery acceptance, channel execution, and delivery
status. The assignment owner must provide an authoritative way to resolve
eligible recipients for the current assignment. Review who owns channel
preferences, opt-outs, and verified destinations before enabling delivery.

Resolve recipients and preferences before submitting a new request. Bind
the decision to the current schedule and assignment. An unavailable or
inconsistent lookup pauses handoff and must be distinguished from a
confirmed decision that no recipient is eligible. Send the minimum
recipient reference and template data required by the reviewed contract.
Resolve delivery destinations through the agreed owner.

## Request identity and recovery

Use a stable identity for each candidate, recipient, and channel. Bind
it to the schedule ID, schedule version, and configured lead time.
Claim tokens change on recovery and serve only as Operations ownership
proof. Persist the request identity and immutable payload binding before
the first submission so another worker can recover each recipient's
progress without rebuilding an uncertain request from changed preferences.

Notification should scope deduplication and lookup to the authenticated
Operations caller and operation. An identical retry returns the original
acceptance. Reuse with changed payload is a conflict. The existing
email-verification submission contract serves a different operation.
Schedule reminder submission and lookup require reviewed permissions and
an agreed request and response shape.

| Outcome | Proposed Operations behavior |
| --- | --- |
| Notification confirms durable acceptance | Record the accepted request and Notification reference. Acceptance transfers delivery responsibility to Notification. |
| Timeout or lost response | Record an uncertain outcome and reconcile by the original identity. Treat a missing lookup as safe to retry only if the contract defines that result as authoritative. Retry with the same identity and payload after rechecking eligibility. |
| Temporary rejection | Preserve identity and retry with bounded backoff while handoff is still eligible. |
| Permanent rejection or confirmed ineligibility | Record the terminal reason. Keep other recipients' results independent. |

## Completion and schedule changes

Complete an Operations claim only when all recipient handoffs have a
durable disposition, such as accepted or terminally skipped, and the
claim still qualifies for completion. Provider delivery is tracked by
Notification. A lease expiry sends recovery through the same persisted
request identities.

Recheck schedule version, status, timing, and recipient eligibility
before new submission. If eligibility changes during an uncertain
handoff, reconcile the original request without starting a new send.
An accepted request may race with cancellation or rescheduling. Agree
how Notification should handle cancellation of accepted but unsent work
and what status Operations can see. The two services have no shared
transaction across this boundary.

## Decisions for review

1. Which owner provides recipient eligibility, preferences, and verified
   destinations, and how does Operations obtain current authority?
2. Which authenticated submission, lookup, and cancellation operations
   can Notification expose, and what outcomes are authoritative?
3. What retry backoff, deadline, and terminal outcomes should each
   service support? How should accepted work be treated after a schedule
   or preference change?
4. How long must both services retain request identities and status?
   Keep them through the agreed retry and reconciliation window, including
   unresolved requests. Agree expiration and deletion rules before cleanup.

This proposal changes no runtime behavior. Recipient resolution,
handoff persistence, and live Notification integration remain pending.