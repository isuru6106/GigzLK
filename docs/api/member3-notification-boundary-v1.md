# Notification delivery boundary — Step 2.2

Status: isolated foundation; worker-capacity review candidate, December 28, 2026,
on baseline `7151557` (main after #389). Earlier Step 2.2 evidence below retains
its original baseline `8f338ff` after #371. No live provider interoperability or
activation is accepted.

## Delivery and recovery

- [Worker](../../services/notification/src/email-verification/verification-delivery.worker.ts)
  calls the [bounded provider port](../../services/notification/src/email-verification/verification-delivery.ts).
  Its ten-second timer bounds the asynchronous provider wait; malformed results,
  exceptions and timeouts become `MAY_HAVE_BEEN_SENT`. Late resolution/rejection
  cannot record a second result. The timer does not prove provider cancellation
  or recall an email. JavaScript event-loop stalls can delay timer execution.
- Only exact `NOT_SENT` results with boolean `retryable: true` permit retries.
  [Persistence](../../services/notification/src/email-verification/verification-delivery.repository.ts)
  retains exponential backoff/jitter, five total attempts, a 60-second exclusive
  claim and the existing send-before cutoff. `FAILED` is the terminal local work
  state, not an approved Kafka dead-letter topic. This PR creates no such topic.
- `DELIVERY_UNKNOWN` and expired sending claims never automatically resend.
  If sending succeeds but result persistence fails, the transaction rolls back;
  the outstanding claim later recovers as uncertain, without another send.
  Recovery and metadata cleanup use batches of at most 100. The existing runner
  catches processing failures, logs a fixed message and waits five seconds.
  Startup/configuration failures still reject startup without claiming work.
- Caller/request identity and purpose fingerprints remain unchanged. Concurrent
  workers and identical submission replays produce one accepted send. Event intake
  persists custody before acknowledgement; replay after acknowledgement failure
  recovers the same held work. Unreviewed profiles deny intake. Metadata retention
  remains seven days after expiry; this is not indefinite idempotency retention.
  Expired requests cannot be revived by replay. Missing/foreign recovery lookup
  never proves non-delivery or permits a new token/operation.

## Worker capacity hardening — December 28, 2026

Review candidate on `7151557` (main after #389): each worker instance reserves
one iteration synchronously before maintenance or claiming. A timed-out send
retains dispatch capacity until its actual provider promise settles. Further
iterations return `IDLE` before `claimNext`, preserving eligible queued jobs and
their attempt counts. Existing cancellation/expiry/recovery and retention
maintenance still runs; saturation does not suspend those policies.

Late resolution or rejection releases capacity only. It cannot overwrite the
saved uncertain outcome, record another result or resend the original job.
Rejections remain observed by the existing bounded delivery chain. Failures
before dispatch and completed iterations release their iteration reservation.
After capacity is released, the next eligible job requires an explicit next
`runOnce()`; no callback starts more work automatically.

This is a per-instance bound, not a distributed/provider-wide limit or proof of
SMTP cancellation. A promise that never settles keeps that worker's dispatch
blocked; operational recovery still needs independent provider/recovery policy.
Restarting a process never proves the original email was not sent.

[Worker unit tests](../../services/notification/src/email-verification/verification-delivery.worker.spec.ts)
use deterministic barriers/fake timers. [PostgreSQL tests](../../services/notification/test/verification-delivery.repository.integration-spec.ts)
exercise the actual ten-second boundary and verify queued attempts remain zero,
late resolve/reject cannot rewrite uncertainty, and the next job recovers normally.
All authority inputs/providers are fixtures. Business-event profiles and
`RecipientInboxAuthority` remain denied; P3-NOT-01/02/03 and live provider
interoperability remain open. Neither protected flag is changed.

Current local verification: 163 unit tests, 27 synthetic HTTP tests and 59
PostgreSQL tests (25 delivery, 9 acceptance, 6 reset, 2 timezone, 12 intake,
5 recipient) passed, plus both packaged worker/inbox process smokes.
Build/typecheck/lint/syntax/diff checks passed; runtime audit found no
vulnerabilities. These fixture results do not establish live interoperability.

## Payload and log handling

- SMTP success requires exactly the intended recipient in `accepted`, an explicit
  empty `rejected` array and a bounded message identifier. Foreign or ambiguous
  acknowledgements remain uncertain. `SENT` means SMTP acceptance, not recipient
  delivery.
- [SMTP](../../services/notification/src/email-verification/smtp-delivery.ts)
  records its own deterministic, opaque Message-ID instead of provider-echoed
  text. This is correlation evidence, not provider-side duplicate suppression or
  an implemented delivery-status lookup. No raw provider error is logged.
- Recipient addresses and verification/reset URLs remain encrypted transient
  payloads. Caller-scoped HTTP metadata and event descriptors do not expose these
  fields. The two approved purpose-specific emails necessarily contain the
  intended recipient's link and expiry; they are not general notification or
  event payloads. HTML is escaped, attachment/file/URL fetching stays disabled,
  and no email body, cookie, token or raw error is added to logs.
- The worker admits only exact result fields; provider-echoed payload fields
  produce uncertainty rather than being persisted or reported as delivered.
  Production TLS/STARTTLS, credentials, HTTPS link policy and opt-in gates are
  unchanged. No real keys, recipient data, shared Mailpit or external SMTP calls
  were used for this verification.

## Earlier Step 2.2 verification (December 23, 2026)

All verification below uses synthetic identities/payloads and owned disposable
PostgreSQL schemas. SMTP protocol coverage uses a loopback fixture, not a real
provider. No live Kafka offset/ACL/retention interoperability was exercised.

- Notification unit tests: **150 passed**; synthetic HTTP tests: **27 passed**.
- PostgreSQL: **54 passed** across delivery (22), acceptance (9), reset (6),
  durable event intake (12) and recipient inbox (5).
- Standalone simulation-worker and abrupt-exit inbox-recovery smoke tests passed.
- Build, source/test typecheck, non-mutating lint and syntax checks passed.
- Runtime dependency audit passed with zero vulnerabilities after pinning only
  Notification's Prisma `mysql2` dependency to `3.25.0`. The initial audit exposed
  the inherited high-severity advisory on `3.24.4`; no breaking Prisma upgrade or
  Payment dependency change was made.
- [Worker regressions](../../services/notification/src/email-verification/verification-delivery.worker.spec.ts)
  cover the held provider deadline, late acceptance, malformed results and no raw
  error logging. [SMTP regressions](../../services/notification/src/email-verification/smtp-delivery.spec.ts)
  cover acknowledgement binding, opaque metadata, escaping and loopback delivery.
- [PostgreSQL regressions](../../services/notification/test/verification-delivery.repository.integration-spec.ts)
  cover concurrent workers plus submission replay, all five attempts, malformed
  outcomes and a real transaction failure after provider acceptance. Existing
  [intake regressions](../../services/notification/test/notification-inbox.integration-spec.ts)
  verify replay/conflict quarantine, durable-before-ack and failure rollback.

## Synthetic joint broker/provider recovery harness

Candidate on baseline `f559d6a`, branch
`test/member3-notification-joint-recovery`. All producer/recipient/provider
permissions are **synthetic fixture evidence**, not live acceptance. No SMTP or
Kafka endpoint is contacted and no runtime authority/provider is installed.

After building Notification and migrating an **empty disposable loopback** test
database named `gigzlk_notification_test`, run:

`node --test --test-concurrency=1 --test-timeout=30000 test/notification-joint-recovery.cjs`

[The CI integration wrapper](../../services/notification/test/verification-joint-recovery.repository.integration-spec.ts)
uses the existing verification-repository test selection, so no workflow or
package-script change is needed. [The harness](../../services/notification/test/notification-joint-recovery.cjs)
and [child fixture](../../services/notification/test/fixtures/notification-joint-recovery-child.cjs)
exercise actual repositories/services/workers with real PostgreSQL state:

- A fictional broker loses its ACK after durable intake, then logically restarts
  with the same event. Authenticated producer identity is supplied independently
  of the body. A separate process exits immediately after commit/before ACK;
  restart deduplicates the original event into one HELD work item.
- Real advisory/row-lock waits allow recipient grants to be revoked or identity
  substituted before execution resumes. Denial prevents acceptance/mutation and
  the fixture downstream effect; final disclosure denial preserves the committed
  original mark-read operation for later authorized recovery.
- A child records a synthetic provider receipt and exits before result persistence.
  The fixture shortens only that known test claim's lease to exercise recovery:
  the original becomes DELIVERY_UNKNOWN, never an automatic resend. In the other
  commit outcome, result persistence succeeds before process exit/lost caller ACK;
  authoritative lookup recovers SENT without overwriting it as unknown or resending.
- Missing, foreign and denied original-request recovery lookups create no new
  Notification record. No token issuer or Auth/BFF fallback is installed or tested;
  joint caller/token recovery acceptance remains separate.
- A never-settling provider reaches the existing ten-second boundary. Concurrent
  calls to that same worker leave the next job QUEUED with zero attempts. After
  abrupt process termination, fresh concurrent workers exclude the original
  uncertain job and claim the next eligible job once. This proves **per-instance**
  capacity and durable claim recovery, not provider-wide capacity or cancellation.

Executed local verification: **163 unit**, **27 HTTP**, and **59 existing
PostgreSQL cases** passed, plus **10 new harness drills**, its CI integration
wrapper and both existing worker/inbox process smokes. The exact combined CI
verification-repository selection passed all **43 Jest cases** (42 existing plus
one wrapper running the ten drills); it is not an additional ten completed
milestones. Build, source/test typecheck, non-mutating lint, CJS syntax and
whitespace checks passed. Runtime dependency audit found zero vulnerabilities;
no dependency or lockfile changes were needed. The deliberate result-ACK-loss
checkpoint uses one worker; concurrency is exercised after restart so a healthy
competitor cannot bypass the injected crash point.

The broker fixture is not a Kafka daemon, topic/ACL, offset/partition or broker
storage-restart test. Provider receipts are local synthetic IDs, not SMTP delivery
or duplicate-suppression evidence. Recipient intake has no approved email bridge;
its fixture effect does not grant business-event delivery permission. Independent
producer/recipient/template/revocation contracts and Member 4 broker/provider
acceptance remain required. `RecipientInboxAuthority` and
`NotificationInboxProfile` are unchanged and still default-denying.

## Remaining acceptance

P3-NOT-01/02/03 remain unchecked in the
[primary checklist](../project-management/member3-remaining-tasks.md).
Members 2/4 must agree/provision live producer, recipient/template and recovery
authority; Member 4 owns broker/provider/VPS integration. Approved topics,
retention/replay/suppression policy, real provider uncertainty reconciliation,
key rotation, monitoring and joint recovery/delivery tests remain prerequisites.
Fixture results do not authorize any production gate to open.
