# Member 4 Phase 2 consumer attachment (disabled)

Base: `origin/main` `9be12fc5f9b3715ed99623a612ede58d42ec2f91`, including
merged #305, #306, #307, #308, #309 and #310. This adds independently testable
Member 4 processing, not Phase 2 activation or a new HTTP API.

## Implemented behavior

`app/event_consumers/contracts.py` strictly decodes bounded, reference-only JSON:
exact fields, canonical UUIDs, duplicate-key rejection, schema/version checks,
matching aggregate/source IDs and revisions, topic/producer/type binding and
source-ID Kafka keys. Transport revisions are 1..2147483647; larger revisions
need a reviewed lossless cross-language contract. `TopicBinding` is an explicit
registration, not a grant. No broker/topic names are inferred or provisioned.

`runtime.Ingress` verifies independently admitted producer/source authority and
commits an inbox plus purpose-specific work items before Kafka offset ACK.
`KafkaReceiver` disables auto-commit; failure rewinds the polled offset and halts,
including malformed/conflicting identities. Restart/replay is safe: identical
`(producer,eventId)` and canonical envelope fingerprint recover the original;
changed content/topic conflicts without replacing retained evidence. A poison
record needs operator/producer resolution; no silent skip or unapproved DLQ.

`postgres.PostgresStore` owns an otherwise-idle connection/transaction. The
additive owner-applied `migrations/001_event_consumers.sql` uses a separate
`ml_consumer` schema and **requires the owner-installed vector extension**.
It neither changes peer databases nor the synthetic-only prototype schema.
Its control row is disabled initially, with no retention-capacity default.
Admission serializes capacity and source ownership/version updates; newer
accepted source revisions invalidate older cached outputs. Source-owner changes
are conflicts until a transfer contract exists. Deletion tombstones cannot be
revived by a later event; restore/reuse is a separate authority decision.

Background `Worker.once/run` claims work with database-clock leases and unique
claim IDs (`SKIP LOCKED`), resolves a current immutable source snapshot, then
runs inference **outside database locks**. Local synchronous authority checks
bind immutable service/issuer/grant ID/version/audience/epoch/expiry and exact
source owner, revision, purpose and policy. They run before processing, after
row-lock waits and before publication; async/truthy assertion returns deny.
These checks provide local statement boundaries, not external-authority fencing
through physical COMMIT. The source adapter must independently enforce current
consent/disclosure and never trust an event's owner as proof of ownership.

Result upsert and terminal work state commit atomically. Expired/reclaimed
workers cannot publish; lease expiry during a result write rolls everything
back. Source lag retries rather than losing newer work. Superseded events become
STALE. An authorized HIDDEN/DELETED snapshot purges cached results before that
classification, including when an old queued event resolves a newer withdrawal;
the source fence advances with GREATEST and deletion remains sticky. Ordinary
non-withdrawal stale snapshots cannot replace newer artifacts. Conditional retry
cannot resurrect DONE/STALE or replace a newer claim
when a COMMIT acknowledgement is lost. A disconnected connection is abandoned;
a fresh worker uses durable state/lease expiry, never an assumed rollback.

The retained inbox is immutable and capacity-bounded: exhaustion denies admission
without ACK. There is no automatic retention/deletion policy. A reviewed archive,
replay horizon, privacy deletion and independently protected restore policy are
still required before activation. Results are internal cache data with no new
retrieval route; future readers must revalidate current visibility/eligibility.

## Processing and evidence

| Purpose | Existing implementation reused | Limits |
|---|---|---|
| embedding | pinned E5-small policy and `scripts.vector_publication.vector_literal` | 384 normalized finite dimensions; exact model revision `614241f622f53c4eeff9890bdc4f31cfecc418b3`; `passage: ` prefix; CPU/local safetensors only, no download fallback |
| job_quality | `offline_review_signals.check_job_quality` | Advisory completeness/consistency rules, no eligibility grant |
| risk | `assess_activity_risk` | Authoritative completed-window counts required; missing stays unknown; heuristic, not a fraud verdict |
| sentiment | `analyze_review` | Only current `PRIVATE_ML_APPROVED` review snapshots; unsupported/missing language stays unknown |
| review_risk | `detect_fake_review_signals` | Explainable heuristic signals, no enforcement action |
| fair_pay | existing source-bound survey importer/exporter/quality/review validation and chronological `suggest-offline-payment.py` | Default ABSTAIN; optional configured private paths never come from Kafka; historical received LKR per ACTUAL_HOUR, not advertised salary, publisher budget, net earnings or guaranteed future pay |

`SourceBoundPayEvidence` requires an external, current dataset-approval assertion
and frozen month cutoff, preserving existing source hashes, approval/quality
rules and duplicate/split protections. No private training data was supplied or
new real-data evaluation executed here. The earlier private exploratory payment
run produced **no estimate or accuracy metric**. Synthetic tests/model execution
do not establish representative-data performance or fairness/anomaly accuracy.
No financial, access, assignment or worker availability decision is made.

## Contract/dependency matrix

| Input | Repository evidence | Remaining dependency; runtime status |
|---|---|---|
| Job publish | Member 2 `docs/contracts/member2-core-events-v1.candidate.schema.json`, merged #309 durable outbox | Exact reference-only `job.published` decoding supported; topic/ACL/publication approval, authenticated publisher and current Job source resolver still required |
| Job updates / Worker create-update | No merged reviewed Worker publication or profile-to-ML source contract | Review-only Member 4 `contracts/processing-request-v1.candidate.schema.json`; no peer event fabricated or subscribed |
| Fair pay / activity risk | Existing Member 4 offline baselines; #305/#310 Payment receipts are collection facts | Approved received-pay data and authoritative completed-window source/permission contracts; no OnePay callback or Contract activation/completion consumption |
| Review feedback | #310 `review.private.recorded` is a gated reference-only local fact | Member 3 eligibility/visibility/ML-use policy and source resolver plus reviewed publication; **not** subscribed or treated as approved Kafka input |
| Learning/Crew/Dispute | #308 `docs/api/member4-phase1-http-v1.md`; merged #307 BFF schemas and JOINED projection | Existing HTTP methods, payloads and PostgreSQL service tests retained; identity/delegation, assignment, media, notification/payment delivery still gated |

The new `ml.processing.requested` envelope is a **Member 4 review proposal only**;
no final canonical topic/schema registration, producer, ACL or live source API is
invented. Source/purpose compatibility and bindings are additionally enforced by
`decode`, beyond the exported JSON Schema. Existing Phase 1 event candidates
(`dispute.opened`, `dispute.resolved`, `crew.assigned`, `badge.awarded`,
`ml.embedding.requested`) are unchanged and are not newly enabled.

## Composition and gates

Normal FastAPI startup is unchanged. The Step 4 candidate intentionally arms
`DOMAIN_ATTACHMENT_READY=True`, but unconfigured `runtime.start()` still denies.
The explicit entry point requires reviewed non-production config, language overrides,
current fingerprint approval, warmed E5 and all original source/store/TLS bindings.
Production/staging remain denied. See the [Step 4 checklist](../docs/deployment/member4-ml-step4-activation-v1.md).
Ingress/worker defaults remain `DeniedGate`,
`DeniedAuthority`, `DeniedSources`, absent encoder and abstaining pay evidence.
There is no environment boolean that installs accepting implementations.
Allowing authorities exist **only in test fixtures**, not runtime providers.
The database control row alone cannot activate anything. JNP-CANCEL-01 and all
other normal/production gates remain unchanged.

An approved future composition must supply a current gate, synchronous local
admission/policy assertions and independently authenticated versioned source
snapshots. Construct a separate `PostgresStore(connection,gate,
statement_timeout_ms=...,lock_timeout_ms=...)` per receiver/worker. Both integer
budgets must be explicit, 1 <= lock <= statement <= 60000ms; transaction-local
PostgreSQL timeouts bound queries and lock waits. Connection/pool limits,
connect/overall deadlines, model warmup, process/cluster capacity, worker lease,
retry delay and retained-record capacity need measured deployment agreement.
Lease expiry never grants authority or turns an uncertain commit into rollback.
Warm the pinned model before claiming work; cold loading can exceed a lease.

`KafkaReceiver.connect` requires verified TLS/hostname validation, an explicit
consumer group/topic and an already current gate **before any connection**.
The loopback PLAINTEXT client in the nonce-owned test harness is fixture-only.
Production broker authentication/ACL and source-authority adapters are not
configured here. The ordinary runtime image still omits optional consumer/model
dependencies and model manifest/scripts; approved packaging is also required
before an ML worker deployment. Errors propagate without serializing private exception details.

Migration owner installs schema/extension; runtime receives schema USAGE,
SELECT control plus UPDATE **only** its inert `lock_token` column (PostgreSQL
needs an UPDATE privilege for row locks), SELECT/INSERT inbox, SELECT/INSERT/
UPDATE sources and work, SELECT/INSERT/UPDATE/DELETE results. It must not own
schema/tables, change enabled/capacity, delete retained identities, provision
roles or access peer databases. Grant provisioning is not performed at startup.

## Verification

See [CONSUMER-VERIFICATION.md](CONSUMER-VERIFICATION.md) for exact observed results
and reproducible owned-fixture commands. No shared-stack/live acceptance claimed.

## Phase 2 explicit host attachment (partial)

`app/event_consumers/composition.py` adds reviewed non-production host ports,
validated Snapshot/purpose boundaries and bounded sequential lifecycle. It does not
install accepting source/service policy, launch on FastAPI startup or enable database
controls. The later Step 4 code gate is separate from these approvals. See
[exact prerequisites and observed checks](../docs/deployment/member4-phase2-runtime-wiring-v1.md).
