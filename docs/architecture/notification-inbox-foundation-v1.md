# Notification durable inbox — isolated foundation

Milestone: NOT-07.F1. Baseline: `e56a8da` (#249 merge).
Status: isolated implementation; live contracts and integration acceptance pending.

## Contract boundary

[Dispute events](../events/dispute-events-v1.md) proposes `(producer, eventId)`
deduplication, fingerprints and atomic durable acceptance/work creation. It still
leaves wire bounds, vocabulary, bootstrap, gaps, topic/ACL/retention and replay open.
The internal Dispute producer uses `DISPUTE_RESOLVED`; the proposed wire name is
`DISPUTE_DECISION_RECORDED`. This foundation maps neither of them. Payment and
Operations event producers likewise do not establish reviewed Notification profiles.
The [authority proposal](../api/dispute-cross-service-authority-v1.md) does not
register a recipient resolver or grant event-based disclosure permission.

No accepting business profile, live Kafka client, subscription, HTTP route,
recipient resolution or external dispatch is added. The separate inbox module
is not imported by AppModule or the email-verification worker. Existing normal
startup, verification persistence and simulator behavior remain separate.

## Durable handling

`NotificationInboxProfile.validate` denies by default. A future reviewed adapter
must validate the exact envelope and event-specific schema, reject extra fields,
verify producer binding and return only minimal safe resolution references.
The verified producer comes from authenticated transport registration, not the
payload, an arbitrary header or an unreviewed topic name. Only tests implement an
accepting profile, using fictional `SYNTHETIC_FACT` events.

The service snapshots the JSON before asynchronous validation and scopes identity
to the verified producer plus normalized UUID event ID. One bounded transaction
acquires an advisory identity lock, reads the durable inbox and atomically:

- Inserts the original fingerprint/context and exactly one `HELD` work record; or
- Recovers an identical duplicate without another work item; or
- Records the conflicting fingerprint, preserves original facts, marks the inbox
  conflicted and quarantines its work. Repeated conflicts are deduplicated too.

Unique constraints protect identity independently of lock hashing. Hash collisions
can serialize unrelated keys but cannot share their results. Read-committed
statements after the advisory wait see committed prior acceptance. Up to three
unique/write-conflict attempts retry the same identity; unrelated failures escape.
Database triggers protect facts, conflict evidence and monotonic quarantine,
including ordinary deletion/truncation. There is no automatic history purge.
Retention, archive/recovery and administrative quarantine resolution need review.

Work is a durable resolution intent, not an addressed or delivered notification.
It stores no destination, message body, credential or caller-supplied template.
The minimal descriptor is retained on the inbox, while the work references it.
Only the profile may select safe descriptor fields; the full raw event is not
stored or logged. Conflict hashes are evidence, not enough to reconstruct a
payload: an approved producer/broker replay path remains necessary for recovery.

## Fingerprint v1

The internal fingerprint is SHA-256 over the `notification-inbox-v1` domain prefix
and canonical JSON of the entire validated input snapshot. Object keys sort
lexically; array order, scalar types, string case and field values are significant.
Reordered object properties deduplicate. Schema adapters must not silently strip
unknown input fields before this comparison. Changed descriptor/profile output
under an otherwise identical event also quarantines instead of silently remapping.

Non-JSON/lossy values, non-finite/unsafe integer numbers, accessors, sparse arrays
and cycles are rejected. Defensive internal limits are 64 KiB encoded JSON,
32 nested levels and 10,000 values; these are implementation ceilings, not
accepted domain wire bounds. Transport parsing must reject duplicate raw object
keys and enforce framing/size limits before creating the input object. This is
not a claim to implement a separately standardized canonicalization scheme.

## Acknowledgement and crash boundary

`NotificationInboxHandler.handle` invokes the supplied acknowledgement callback
only after the database has durably accepted a duplicate/new intent or durable
quarantine. Validation/storage/quarantine failure does not invoke it. Callback
failure propagates; redelivery recovers the same durable identity after service
or database-client recreation. A crash before commit leaves no partial work;
a crash after commit and before broker acknowledgement is safely redeliverable.

This is a tested transport port, not implemented Kafka offset integration. A
future adapter must disable auto-commit, serialize each partition, never commit
past an unhandled earlier offset, and commit only after this durable result.
Rebalance fencing, poison-message policy, bounded backoff, ACLs, alerts and
broker crash/restart verification remain required before live subscription.
Acknowledging durable quarantine would require an agreed operational recovery
and alert contract; the port alone does not approve that live policy.

Durable acceptance, broker acknowledgement, provider acceptance and actual
recipient delivery are separate stages. Exactly-once external delivery is not
claimed. Existing verification delivery tables cannot be used for these events.

## Sequential processing and authority remain gated

All accepted work stays `HELD`. No aggregate cursor is created or advanced, no
event is terminally suppressed, and no version is used as an alternate duplicate
identity. Unknown old IDs and apparent gaps remain separate held intents. This
does not implement gap recovery, bootstrap or current lifecycle interpretation.

Before any dispatch, Members 2/3/4 must agree current recipient/channel/template
authority and unavailable/obsolete behavior. Unavailable authority must hold or
retry work; authoritative obsolescence requires a reviewed suppression reason.
Whether and how suppressed events advance contiguous case-version accounting is
still open. Background worker authority cannot inherit an old user session.

## Evidence and next gates

Tests cover concurrent identical/conflicting consumers, producer isolation,
canonical fingerprints, acknowledgement ordering/failure, durable recreation,
atomic acceptance/work rollback, failed quarantine rollback and retained facts.
The process smoke additionally exits immediately after commit, restarts and
recovers the same event with one held work item. These checks use synthetic
profiles and a disposable PostgreSQL test database, not a live Kafka broker. Current
results are recorded in the primary [checklist](../project-management/member3-remaining-tasks.md).

Owners of remaining gates:

- Members 2/3/4: each producer's exact reviewed schema and explicit wire mapping.
- Member 4 with Member 3: Kafka topic/ACL/retention/replay, offsets/rebalance and alerts.
- Members 2/3/4: bootstrap/version gaps, terminal suppression accounting and recovery.
- Member 3 with authoritative domain owners: recipient/disclosure/template resolver,
  bounded worker retry/reconciliation and later provider integration.
- Member 1: authorized UI/read/push contract; no internal stream disclosure.

Do not mark NOT-07 fully delivered until these live/operational gates and joint
tests are complete. Dispute domain implementation remains Member 4's scope.
