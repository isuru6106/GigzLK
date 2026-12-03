# Attendance evidence contract proposal

Status: Draft for review by Operations, the assignment owner, and the
teams responsible for identity and worker experience.

## Evidence and authority

Operations owns attendance transitions. The assignment owner supplies
authoritative assignment and worker eligibility context through a reviewed
interface. Attendance authorization must verify the calling service,
delegated worker, and explicit permission for the requested action.
Evidence supports that decision only after authorization.

Propose short-lived evidence issued or attested by a trusted verifier.
Bind it to the intended Operations audience, verified worker, assignment,
schedule ID and version, and specific check-in or check-out action.
Include an issuer-scoped proof identifier and validity period. Confirm
which changes invalidate the evidence and how Operations can detect
revocation or unavailable verification.

A shared or printed QR code can identify a site or shift. A worker-specific
proof would still require a trusted verification step. Before selecting GPS,
agree what accuracy, freshness, and provenance the verifier can establish
and what a coordinate observation can support.

## Consumption and retries

| Case | Proposed behavior |
| --- | --- |
| New transition | Verify current authority and evidence against the locked schedule binding. Record the proof consumption and attendance transition in one transaction. |
| Transaction fails | Keep both writes uncommitted so the original request can be retried if it remains eligible. |
| Identical retry of a committed transition | Verify current authority to recover the exact recorded result. Return the original timestamp without applying or consuming evidence again. Agree the recovery window separately from proof validity. |
| Same proof ID for a different worker, action, binding, or payload | Reject the conflict. Use an issuer-scoped unique key to serialize competing uses. |
| Different proof for an already-recorded transition | Apply the reviewed duplicate policy. Do not record the new proof as evidence for the earlier transition. |
| Expired, revoked, or unavailable proof for a fresh action | Deny or defer the action under the reviewed fallback policy. Preserve previously committed attendance. |

Revalidate the relevant context after lock waits. An upstream change
can still occur after the final check and before the local transaction
commits. Review whether the remaining window is acceptable.

## Location and retention

Choose the least intrusive evidence that supports the agreed attendance
rule. If location is required, explain its purpose and access to the
worker before collection. Agree what happens when permission is declined,
the device has no fix, or a worker needs an accessible alternative.

Prefer storing the verifier's result, proof identifier or digest,
decision time, and the binding needed for replay protection and audit.
Retain precise location or raw proof only if the team identifies a
reviewed need, access policy, and retention limit. Keep replay records
long enough to cover the agreed proof validity, recovery and audit
windows. Define how late retries behave after expiration.

## Decisions for review

1. Which evidence is acceptable for each attendance action? Who can
   issue or verify it, and how are freshness and revocation checked?
2. When should Operations ask for location, and what alternative can
   a worker use to record attendance without it?
3. What proof identifiers and retention windows allow safe recovery
   without retaining raw QR payloads or precise location unnecessarily?
4. How should Operations handle existing attendance records and
   corrections once evidence is required?

Business HTTP routes stay denied. This draft adds no evidence collection,
location processing, or runtime enforcement.
## Isolated proof consumption

Flyway V9 adds an Operations receipt for an issuer-scoped proof ID.
The evidence-backed attendance entry point locks the proof key before
locking the schedule row and rechecks the verified principal after both
waits. Authorization for the locked schedule and action is required.

For a new transition, the evidence adapter must verify the proof binding
and freshness. The service requires the current schedule version and
writes the attendance transition and proof receipt in one transaction.
The receipt stores the binding, digest and timestamp. A different proof
cannot be attached to an already recorded transition.

An identical retry compares the saved worker, schedule, version, action
and digest, then requires current recovery permission. Recovery returns
the original timestamp. Conflicting reuse fails. An issuer or digest
supplied by a caller carries no independent authority.

The runtime evidence adapter defaults to denial. The earlier isolated
attendance entry point retains its behavior without evidence while the
team reviews the live cutover and legacy records. QR/GPS verification,
proof and recovery windows, location processing, and retention remain
pending. Revalidation leaves a window for authorization changes before
commit.
