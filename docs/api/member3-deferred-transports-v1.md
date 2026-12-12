# Member 3 deferred transports and persistence — DEL-05.T2 / PAY-08.S2.F1

Recorded December 12, 2026. Base `1261d4e` contains #305, #306 (including the
principal-binding correction), #307 and #309. Main is the authority; no new Review
policy or OnePay callback evidence was supplied. The user explicitly authorized
full independent persistence/transport implementation with those gates retained.
This does not complete live PAY-08.S2 or accept the candidate event contracts.

## Mounted routes for owner/BFF review

All paths below are **upstream service routes**, not new browser BFF/Gateway
routes. Only exact paths are admitted to their controllers. No other member's
service, routing, credential or environment is changed. Schemas are proposed
transport v1 in [the machine-readable definitions](../contracts/member3-deferred-v1.candidate.schema.json),
with receiver-only precision, UTF-8, duplicate-key, control-character and authority
checks in addition to JSON Schema. No applicant-supplied actor or amount is trusted.

| Service | Method/path | Exact request / result |
| --- | --- | --- |
| Operations | POST `/internal/v1/operations/schedules/{scheduleId}/attendance/check-in` | `{scheduleVersion:string,issuer,proofId:UUID,payloadDigest:64hex}` → scheduleId, CHECK_IN, recordedAt |
| Operations | POST `/internal/v1/operations/schedules/{scheduleId}/attendance/check-out` | Same proof-reference schema, action bound to CHECK_OUT |
| Operations | POST `/internal/v1/operations/assignments/{assignmentId}/emergencies` | `{requestId:UUID,description}` → incidentId, requestId, REPORT_RECORDED |
| Reviews | POST `/internal/v1/reviews/assignments/{assignmentId}/submissions` | `{requestId:UUID,rating:int32,text}` → reviewId, requestId, RECORDED_PRIVATE |
| Notification | GET `/internal/v1/notifications/recipient-inbox?after={UUID}` | Own recipient only; `{items:[{id,kind,resourceId,createdAt,readAt}],nextAfter}`; fixed 50-item page, current authority even for empty results |
| Notification | POST `/internal/v1/notifications/recipient-inbox/{id}/read` | `{operationId:UUID}` → original `{id,readAt}` |
| Notification | POST `/internal/v1/notifications/recipient-inbox/events` | `{eventId,recipientAccountId,kind,resourceId}` → id; authenticated internal producer/profile intake, never direct browser creation |
| Payment | POST `/internal/v1/payments/onepay/checkouts` | `{paymentId:UUID,operationId:UUID}` → original S1 sandbox result, checkoutUrl only on first successful disclosure |
| Payment | GET `/internal/v1/payments/onepay/operations/{operationId}` | Caller-scoped original operation lookup |
| Payment | POST `/internal/v1/payments/onepay/operations/{operationId}/reconcile` | Exactly `{}`; known provider-ID status recovery only |
| Payment | POST `/internal/v1/payments/onepay/callback` | Bounded original raw bytes/headers supplied to the **unavailable** v3 verifier; cannot accept a callback in runtime |

Success returns 200 and Cache-Control no-store. Unknown service/session proof must
not be reported as SESSION_INVALID. Since no new live admission/error contract is
approved, unconfigured Ops returns 503 OPS_MUTATION_UNAVAILABLE; Reviews returns
503 REVIEW_POLICY_UNAVAILABLE; inbox returns 503 INBOX_UNAVAILABLE; collection
returns 503 COLLECTION_UNAVAILABLE. Structural errors are 400 for Ops/Review/inbox;
conflicting retries 409. Collection currently shares 409
INVALID_OR_CONFLICTING_COLLECTION_REQUEST for structural/conflict cases. These
new names and frontend mappings need Member 1/2 review, not inferred acceptance.
The reviewed schedule-read mappings remain unchanged.

## Admission, validation and recovery

No accepting runtime adapter is installed. Service keys, a valid-looking bearer,
an origin, Redis or OnePay environment values do not grant user/resource authority.
Live adapters must consume inbound proof once, bind the admitted identity to one
request and re-evaluate mutable session/resource policy on every subsequent
check. Identity snapshots are immutable; they are not cached authorization grants.
Requests do not accept caller/worker/reviewer identity as authorizing fields.

Ops and Review stream inputs only after admission and bound memory before JSON
decoding (8 KiB / 20,000 bytes). Nest collection/inbox mutations retain raw-body
bytes and strictly reject duplicate keys, trailing JSON, comments, extra fields
and invalid UTF-8 (4 KiB application bounds). Framework body limits additionally
apply. No raw QR/GPS/card data is accepted or logged. UUIDs/versions/retry selectors
are resource identifiers, never proof or new credentials.

### Attendance and Emergency

The existing PostgreSQL attendance/evidence transaction is reused rather than
creating another attendance table. New request-local wrappers pin service/account,
schedule and action throughout all existing lock/retry/proof checks. A reviewed
adapter must authenticate issuer/proof freshness, digest, participant, lifecycle,
schedule revision and action binding. A bare proof reference is insufficient.
Check-in/out timestamps are server-owned. Final disclosure denial preserves the
original committed transition for authorized recovery with the original proof.
Runtime still denies all proofs; no geofence or QR issuance policy is invented.

Emergency reporting stores a **private self-report**, not a verified emergency,
no-show finding, incentive, penalty, availability decision or reassignment.
Immutable caller/request bindings preserve matching retries and reject changed
assignment/description. Operation and assignment locks recheck current authority;
report and local outbox fact commit together. Disclosure denial after commit does
not undo it or authorize a replacement operation. A replacement still requires a
new linked assignment and the reviewed Member 2/4 handoff. Description is private
and is never copied into the event outbox.

### Reviews

The separate Reviews service owns a private submission table and local outbox.
Runtime requires an unavailable policy/eligibility adapter; no scale, eligibility,
reviewer direction, uniqueness limit or visibility rule is selected as accepted.
The adapter must provide immutable Contract/revision/completion/reviewee binding,
reviewed policy revision, stable duplicate scope, and rating/text bounds. Tests
use a deliberately fictional 2–7 policy, never a production default.

Only technical int32/4,000-code-point limits exist before policy validation.
Policy and principal are rechecked after operation/duplicate locks and during
recording/disclosure. A stable duplicate scope cannot be reset merely by a policy
revision change. Conflicting retries fail; matching authorized retries recover the
same review. Private review and its event are atomic/immutable. No public feed,
moderation acceptance, sentiment, reputation update or automatic publication exists.

### Notification recipient inbox

Recipient items are distinct from verification delivery status and the NOT-07
internal business-event acceptance inbox. Event acceptance requires independently
verified caller/profile and current recipient resolution; self-asserted kind or
recipient does not authorize creation. Event IDs deduplicate immutable recipient,
kind, verified producer scope and resource bindings, including conflicting replay.
Caller scope is derived from the immutable admitted service/account pair, never
from a session/assertion/retry selector. No contacts or rendered
message bodies are stored in this minimal recipient view.

Reads are limited to the admitted recipient and stable `(createdAt,id)` pagination;
other-recipient cursors/targets never disclose existence. Mark-read preserves the
first database-clock timestamp, serializes operation/item locks and records an
immutable caller-scoped outcome in the same transaction. Retries cannot switch
targets or clear read state. Session/principal/permission changes deny, including
after lock waits and before final disclosure; committed outcomes remain recoverable.
Notification:push remains content-free invalidation; a push is not inbox authority
or recipient-delivery acceptance. No event intake route is mounted into the BFF.

## OnePay and sandbox ledger boundary

The new HTTP layer composes the existing S1 reserve-before-I/O, single-attempt,
known-provider-reference status and synthetic-test callback ports. It installs no
accepting authority/verifier. [Official v3 payment docs](https://docs.onepay.lk/api-documentation/payment-api)
and [callback setup](https://docs.onepay.lk/user-guide) still do not establish the
exact callback-token wire proof or safe unknown-ID creation recovery. No guessed
header/HMAC, v4 substitution, client return success, callback additional_data or
replacement charge is accepted. No actual OnePay sandbox/live transaction was run.

A dedicated balanced **sandbox** journal now commits atomically with the matching
receipt/event/COLLECTED transition. Its debit and credit equal verified gross;
commission/net are a quote using the existing 10% half-up rule, not earned revenue.
The memo does not apply provider fees, merchant settlement, worker payout or a live
funding entry. Database constraints enforce matching immutable evidence; failures
roll the entire transition back. Migration backfills existing S1 receipts under an
exclusive receipt lock in one transaction. Old writers that omit the journal fail
closed after cutover; coordinate writers before any future deployment.

No Payment fundedAt/version/approval/release/hold, real ledger account or worker
payable is changed by collection. Independently owned holds and legacy holdActive
remain protective. Existing release/commission ledger behavior remains separate.
Live funding/accounting cannot be accepted until callback authentication, sandbox
verification, accepted terms, authoritative funding permission and accounting rules
are signed off. PAY-08.S2 therefore remains **partial isolated progress**, not live
completion. Credentials alone cannot bypass these gates.

## Events and cross-member dependencies

New immutable local facts are `emergency.report.received` and
`review.private.recorded`; these are private technical v1 candidates, not the
approved `emergency.triggered` or `review.submitted` business vocabulary. They do
not cause downstream actions or contain free-text reports/reviews. Notification
event intake has its own default-denying profile/recipient resolver.

**No new Kafka business topic, automatic consumer or production dispatch is
enabled.** Main #309's contract.activated/completed envelopes are candidates and
its lifecycle/action authority is gated. They do not prove funding or supply an
approved schedule/attendance/review action. Topics, producer identities, ACLs,
partition/version ordering, replay/durable deduplication and recipient/template
mapping still need Members 2/3/4 agreement. The existing Payment Kafka test uses
only a task-owned smoke topic and does not accept a new business event contract.

Member 3 owns these service ports and persistence. Member 2 supplies reviewed
session/assignment/Contract/completion/action authority; Member 4 coordinates
registrations, infrastructure/event policies and emergency handoff. Member 1
reviews the above shapes and later wires BFF/frontend custody, CSRF, uncertainty
and disclosure; this change does not alter their code or browser readiness gates.

## Verified local results

- Operations: 353 tests and Maven verify/package passed, including exact mounted
  mutation runtime denial, proof recovery and concurrent incident retries.
- Reviews: 25 tests and Maven packaging passed; the existing disposable harness
  also verified the packaged JAR, database-outage readiness/liveness and recovery.
- Payment/Ledger: 98 unit, 37 HTTP and 80 PostgreSQL cases passed, plus one real
  Kafka publication regression. Eleven migrations, balanced-journal/S1 backfill,
  half-up quote, whole-transaction rollback, legacy hold preservation and full
  typecheck/lint/build passed. The pre-existing approval-test mock now correctly
  returns Promise<boolean>; no approval behavior was changed to satisfy typecheck.
- Notification: 112 unit, 25 HTTP and 43 PostgreSQL cases passed. Three migrations,
  explicit service/account/producer binding, duplicate JSON denial, mark-read
  serialization, disclosure recovery, typecheck/lint/build and existing worker/
  durable-inbox process restart smokes passed.
- Unchanged Chat: PostgreSQL and browser-host cases plus 13 real Redis/socket/runtime
  cases, typecheck/lint/build passed, preserving the #306 principal fix.

Initial testing caught/fixed inbox row-trigger enforcement and attendance fixture
outbox leakage. The older delivery claim tests now make only their own fixtures due
using the database clock, avoiding host/container timing races without changing
delivery logic. Final persistence suites ran in clean task-owned databases/schemas.
No shared database, volume, credential or other worktree was changed. No actual
OnePay sandbox/live request or newly approved business-event dispatch was performed.
Hosted CI, independent review and live acceptance remain separate gates.
