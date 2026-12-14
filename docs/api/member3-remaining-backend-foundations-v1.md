# Member 3 remaining backend foundations

Status: isolated implementation, proposed transports and unresolved acceptance gates.
Baseline: `693d73a442a6d095bfe3ca50d3cbebdb336fb72d` (merged #329).
No production activation, provider acceptance, independent review or merge is implied.

## Inspection and task identity

The [primary five-service checklist](../project-management/member3-remaining-tasks.md)
is authoritative. Older IDs were checked against the inventory at `5f0b8eb` and
actual service code before implementation. They are not interchangeable feature names.

| Requested reference | Existing meaning / baseline | Change and remaining boundary |
| --- | --- | --- |
| NOT-06 | Auth verification intake/worker already persisted; real email missing | Explicit SMTP adapter and loopback transport tests added; business lifecycle handlers remain blocked by unratified event/recipient contracts. |
| PAY-11 | Receipts/invoices pending | Historical internal release statement added. Collection receipts, invoices, settlement and payout documents still require the appropriate authoritative evidence and agreed requirements. |
| LED-04 / LED-05 | Exact completion binding, refund/withdrawal journals and worker history already exist; complete linkage/audit access still pending | Party-scoped committed financial history and disclosure checks added. Separate Admin grants and full reporting/reconciliation remain pending. |
| REV-02 / REV-03 / REV-04 | Historically reliability metrics, badges and sentiment/frontend integration | New private moderation/list/summary foundation does not complete those broader IDs. Rating/direction/duplicate/publication/reputation policy remains unratified. Member 4 owns ML and Member 1 frontend. |
| SCH-09 | Historically time-to-leave support; reminder candidates/leases already exist | Durable per-recipient reminder preparation added; travel estimates and Notification submission/lookup/cancellation still pending. |
| ATT-05 | Attendance access/fraud/edge/end-to-end acceptance | Pure timing observations added; live grace/evidence/correction/anti-fraud policy remains denied. |
| EMR-01 / EMR-02 | Evidence-based incident escalation and authorized publisher alerts | Only existing verified incident reasons are classified; elapsed time never proves NO_SHOW. Alert event/recipient grants remain pending. |
| EMR-03 / EMR-04 | Local conflict/capacity/first-winner/handoff custody already implemented | Distance filters and incentive arithmetic added. Authoritative eligibility, matching and Contract handoff are not activated or recreated. |
| CHT-02 / CHT-04 | Historically attachments/evidence storage and warnings/moderation | Personal read watermarks and retained redaction added; secure attachments, warning policy and accepted moderation/cache invalidation remain pending. |

## Notification

[SMTP adapter](../../services/notification/src/email-verification/smtp-delivery.ts)
implements the existing verification delivery port. `EMAIL_DELIVERY_ENABLED` accepts
only omitted/`false`/`true`. Disabled delivery does not create a transport or report
success. Enabled SMTP requires HOST/PORT/USER/PASS/FROM, `SMTP_ADAPTER=SMTP`, explicit
`SMTP_TLS_MODE=TLS` or `STARTTLS`, reviewed non-production profile and test/development
environment. TLS validates certificates, requires TLS 1.2 or later and never falls
back to plaintext. Provider file/URL content access and protocol logging are disabled.
Connection/idle timeouts are five seconds and each send has a ten-second abort bound.
See [Nodemailer SMTP](https://nodemailer.com/smtp) and
[message security options](https://nodemailer.com/message).

`LOCAL_SANDBOX` is a separate, explicitly selected test-only adapter, restricted to
numeric loopback. Tests run a disposable SMTP server; no actual destination is used.
The existing standalone worker now requires `NOTIFICATION_DELIVERY_ADAPTER` selection:
`LOCAL_SIMULATION` cannot substitute for enabled SMTP. An explicitly started SMTP worker refuses startup while email delivery is disabled, preserving queued encrypted work with zero attempts. The normal application still
does not start this worker or any Kafka consumer. Defaults remain disabled.

Both HTML and plain text are generated from bounded input; HTML is escaped, header
injection is rejected and message references are bounded. SMTP acceptance is not
recipient delivery or exactly-once delivery. Any send exception/ambiguous result
becomes MAY_HAVE_BEEN_SENT, preserving existing durable uncertain-outcome handling
rather than automatically resending. The existing worker owns claim/retry/backoff
and cancellation checks. No new external provider authority is inferred.

CONTRACT_ACCEPTED/WORK_COMPLETED/ESCROW_RELEASED/REFUND_PROCESSED/SCHEDULE_REMINDER are
business labels in this request, not a ratified wire catalog. The current
[inbox foundation](../architecture/notification-inbox-foundation-v1.md),
[reminder proposal](schedule-reminder-delivery-handoff-v1.md) and
[Dispute event proposal](../events/dispute-events-v1.md) do not approve those five
producer grants, schemas, version-gap/bootstrap/obsolete handling or recipient/template
resolution. Consequently no fabricated lifecycle consumer or atomic business-email
intake is mounted. This is incomplete scope, not a completed live notification flow.

## Payment and Ledger

Existing completion binding, holds, reversals, withdrawal reservations and provider
custody remain unchanged. [Financial reads](../../services/payment/src/payments/financial-history.ts)
add the following proposed internal routes, all no-store and default-denied:

| Method/path under `/internal/v1/payments/{paymentId}` | Response |
| --- | --- |
| GET `/financial-history?offset=0&limit=25` | Committed funding/release snapshot, caller-authorized refund page, current restrictions and explicitly named refund/funding totals |
| GET `/release-statement` | Stable JSON metadata and escaped printable HTML for an existing bound release journal |

Offset is 0..10000 and limit 1..100; unknown/duplicate-shaped parameters are rejected.
Refund ordering is creation time descending, then UUID descending. Current hold count
and legacy hold are distinct from saved historical operation outcomes. Owner/case
bindings, provider security data and other workers' ledger accounts are not returned.
Existing worker withdrawal history remains the source for worker payout reservations;
an assignment-scoped read does not expose that worker's unrelated assignments.

Admission pins service/account identity, independently checks exact current parties,
accepted terms revision and read permission, and repeats current disclosure checks.
Missing/nonparty resources are concealed. Historical release evidence must match the
bound worker/publisher and accepted revision; a role/ID in a query is never proof.
There is no accepting runtime adapter or implicit Admin exception.

Reads use a repeatable committed database snapshot and perform no financial writes.
The statement number is derived from the immutable release journal UUID; amounts,
commission, net and timestamp come from that journal, not current commission config.
The assignment and accepted Contract revision come from committed exact evidence.
Original evidence is not rewritten by refunds, reversals or repeat downloads.

The type is INTERNAL_RELEASE_STATEMENT, not a tax invoice or a customer collection,
merchant settlement or bank payout receipt. Net means worker payable at internal
release, not available balance or cash paid. Confirmed refunds sum only PAID refund
movements; reservations are not confirmed refunds. Retained funding is funded gross
minus confirmed refunds, not current protected-funds balance, earnings or spend plus
payouts. Collection/release/payout are never summed as three separate earnings.

Unpaid requests lack a committed historical commission quotation. PayHere sandbox
receipts do not establish live funding/settlement; release does not establish a bank
payout. Those facts cannot honestly issue the other requested document types. Exact
document/retention requirements, live Contract facts, separate Admin audit grants,
actual provider reconciliation and production acceptance remain explicit open gates.

## Reviews

Existing authoring/idempotency/duplicate-scope persistence is retained. No accepted
1..5 scale or once-per-party-per-contract policy exists on this baseline; fixtures
still deliberately use a fictional 2..7 scale to avoid silently approving one.

Flyway V3 adds append-only, versioned private moderation evidence. Row locks plus
caller-scoped operation identity prevent conflicting expected-version transitions.
Each transition needs a current explicit policy with permitted edges; policy and
identity are rechecked after locks and before commit/disclosure. Retries preserve
the original operation, not an assertion/session identity.

[Private projection](../../services/reviews/src/main/java/lk/gigzlk/reviews/PrivateReviewProjection.java)
uses PENDING/PUBLISHED/HIDDEN as isolated projection labels only. PUBLISHED is not
permission for public disclosure or ML. Summary and text listing require separate
current audience grants, allowed authoring policy revisions and rating bounds.
Only eligible PUBLISHED rows contribute. A zero-review summary returns count 0 and
average null; HALF_UP precision is explicitly supplied by the synthetic policy.
Listing is bounded and ordered by creation time/UUID descending. Hiding a row removes
it from both summary and subsequent authorized listing without deleting evidence.

Proposed GET transports under `/internal/v1/reviews/reviewees/{id}` are
`/private-summary` and `/private-reviews?offset=0&limit=25`. Existing security still
denies them with 403; the new admission port independently always denies. No security
matcher was opened. Moderation has no HTTP action installed. Public feeds, ML
disclosure and reputation remain unavailable. Moderation/visibility, role direction,
eligibility and duplicate policy must be jointly ratified before any live adapter.

## Operations

Flyway V17 and [reminder preparation](../../services/operations/src/main/java/lk/gigzlk/operations/scheduling/ReminderHandoffPreparation.java)
retain one immutable operation identity per schedule/version/lead/recipient/channel.
Preparation locks the schedule/claim rows by durable identity, then uses a fresh
statement with `clock_timestamp()` to validate the exact claim token and captured
expiry, due time, schedule start/status/version/time zone and pinned assignment/worker.
It repeats validation after recipient callbacks. The insert itself is an
`INSERT ... SELECT ... WHERE EXISTS` guarded by those same current predicates, so
expiry during a lock wait or intervening callback cannot create a handoff row.
A final in-transaction callback/recheck also rolls back a staged insertion if the
claim is no longer valid. These are local database-clock validation boundaries,
not approval for external delivery or a guarantee against time passing after the
last validation. Concurrent retries recover the same UUID, not a
claim-token-derived identity. No contact destination, Notification submission, missing
lookup retry, background scheduling or external I/O is added. Future handoff must
preserve these original identities through uncertain outcomes. Retention and actual
submit/lookup/cancel wire operations still need agreement.

[Attendance observations](../../services/operations/src/main/java/lk/gigzlk/operations/attendance/AttendanceAssessment.java)
are pure evaluations using explicitly supplied grace durations, trusted schedule
revision and observation time. Late/early/missing boundaries are inclusive; a missing
checkout finding needs observed check-in evidence. The recorded-evidence overload
distinguishes received time from event time with an injected Clock and leaves an
out-of-order checkout without its predecessor unresolved. Re-evaluation/corrections
do not overwrite attendance history. No live grace defaults, no-show decisions,
penalties, refunds or reassignment are introduced.

[Replacement calculations](../../services/operations/src/main/java/lk/gigzlk/operations/replacement/ReplacementCalculations.java)
classify existing verified incident reasons, validate geographic coordinates and
calculate Haversine kilometres. Bounded candidate snapshots filter eligibility,
availability/conflicts and radius; distance/UUID order is deterministic and advisory.
It does not replace Member 4's ranking or establish current authority. Explicit
basis points/caps use integer minor units and HALF_UP rounding without overflow or
creating a financial action. Existing authoritative handoff/recovery gates remain.

## Chat

Apply additive `002_read_and_moderation.sql` after migration 001. Test, demo and
container migration harnesses apply both. Existing data is not backfilled with
invented read or moderation evidence.

Authenticated read watermarks are per conversation/account, reference an actual
message in that conversation and advance monotonically under a conversation row
lock. There is no client-selected participant. They require a separate explicit
receipt policy; room membership alone is insufficient. Proposed POST
`/internal/v1/chat/conversations/{id}/read-receipts` accepts only `{sequence}`.
Runtime admission and receipt policy remain denying.

Soft deletion requires separate moderation permission, immutable service/account
identity, caller-scoped operation UUID and bounded reason code. Original content is
retained append-only with audit metadata. History, retry responses and socket
re-fetches redact deleted bodies as null. Transport response schemas permit this
tombstone without permitting null sends. HTTP admission now pins the initially
verified identity rather than adopting a substituted identity on domain entry.

No attachment/download surface exists in this foundation. Live moderation transport,
client/cache invalidation, deletion/read socket event acceptance and attachment
retention/access policy remain open, so soft deletion is a service-only foundation.
Already returned content cannot be retracted. No shared-content broadcast or public
moderation endpoint was enabled; existing Redis/socket authority gates remain.

## Verification and acceptance

Local results and unresolved checks are recorded in the
[progress record](../project-management/member3-progress.md). Unit/test doubles,
real local PostgreSQL, loopback SMTP, Redis multi-node tests, actual provider sandbox
verification and hosted CI are distinct evidence categories. No real email, provider
payment, production policy acceptance or deployment is part of this change.
