# Notification delivery boundary — Step 2.2

Status: isolated verification candidate, December 23, 2026. Baseline `8f338ff`
(main after #371). No live provider interoperability or activation is accepted.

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

## Executed verification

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

## Remaining acceptance

P3-NOT-01/02/03 remain unchecked in the
[primary checklist](../project-management/member3-remaining-tasks.md).
Members 2/4 must agree/provision live producer, recipient/template and recovery
authority; Member 4 owns broker/provider/VPS integration. Approved topics,
retention/replay/suppression policy, real provider uncertainty reconciliation,
key rotation, monitoring and joint recovery/delivery tests remain prerequisites.
Fixture results do not authorize any production gate to open.
