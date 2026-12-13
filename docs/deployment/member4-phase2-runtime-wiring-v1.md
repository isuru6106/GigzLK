# Member 4 Phase 2 Slice 3 - partial non-production host attachment

Baseline: `a8bf62f92cb8c45ae80740d3ba776d7d59b56f83` (merged #320,
head `7cd1b19744b2d0d4ab6d29db2bcd19148f6523eb`), 13 December 2026.
Branch: `feat/phase2-m4-runtime-wiring`. **Draft / incomplete slice.**
No environment activation, production integration, source-access approval or
new service/action registration is supplied. Existing migrations are unchanged.

## Delivered independent portions

- Learning: `createReviewedLearningComposition` binds existing HTTP, catalog,
  learner, assessment, badge and thumbnail ports into `LearningModule.withPool`.
  Original opaque proofs stay inside a composition-local WeakMap; handles cannot
  be forged or shared across compositions. Methods/configuration are pinned;
  actor/scope results are frozen and repeated identity changes deny. Current local
  registration is checked before/after awaited calls, including the existing
  post-enrolment-lock START_ASSESSMENT check. This is NOT a cryptographic verifier
  or a remote-authority-through-COMMIT fence.
- Thumbnail storage: `createReviewedThumbnailStorage` wraps the existing S3/MinIO
  interface. One explicit bucket, `learning/thumbnails/<sha256>` keys, matching
  validated bytes, immutable create-only writes and explicit versions on reads.
  Independent GET/PUT policy is required before and after I/O. Course ownership
  and current published-content disclosure remain with catalog authority and
  CourseThumbnails; a hash is not a disclosure grant. No bucket/ACL provisioning,
  public objects, signed URLs or new binary HTTP route is introduced. Deployment
  must enforce private prefix/operation IAM and bounded object/response sizes;
  the existing SDK interface materializes response bytes before checking size.
- Crew: `createReviewedCrewComposition` binds existing HTTP/read authorities to
  groups, staffing summaries and batch progress. Explicit read/disclosure allowlist
  rejects ALL mutation/attempt actions even if a host read port would allow them.
  Assignment preparation, dispatch, outcome writing and default transport retain
  denying wiring. Ranking/source/eligibility API contracts remain absent; no new
  ranking route or inferred availability/acceptance is added.
- ML: `attach_consumer` is explicit host-only composition, not FastAPI startup.
  Requires complete immutable REVIEWED_NON_PRODUCTION/test-or-development config,
  enabled=true, broker/group, verified TLS, independent readiness, authority,
  authoritative source and processor ports. The store factory receives the SAME
  gate for SQL post-wait checks. Actual database control/capacity readiness is
  checked BEFORE connecting Kafka; accept/claim/finish still enforce their SQL
  controls. Normal `runtime.start()` still always denies and
  `DOMAIN_ATTACHMENT_READY=False` remains unchanged. A readiness port is an
  independent owner prerequisite, not a caller boolean or environment escape hatch.
- ML source wrapper binds resource/owner, minimum revision and requested purpose;
  sentiment requires PRIVATE_ML_APPROVED or a payload-free withdrawal snapshot.
  Existing worker/BoundAuthority checks, stale-work/tombstone purge, lease fencing,
  intake-before-offset-ACK custody and original identity/retry rules are reused.
  Single sequential intake/worker, bounded poll/idle/lease/retry, TLS connection
  discovery/request limits, and close(autocommit=False, timeout_ms=3000) avoid a
  shutdown ACK of unaccepted input. Broker uncertainty is at-least-once, not an
  exactly-once external-effect promise. Owned connections remain host-managed.
- Dispute: startup profile validation only. Existing security denyAll,
  DisputeHttpAuthority, domain authorization, Payment/Notification and publication
  boundaries are untouched. There is no accepted proof registry/registration to
  implement intake safely; no guessed resolver or widened security matcher.

## Explicit configuration and wiring

`LEARNING_RUNTIME_PROFILE`, `CREW_RUNTIME_PROFILE`, `DISPUTE_RUNTIME_PROFILE`
default to DISABLED. Reviewed mode is rejected for production and requires an
explicit test/development environment. Learning/Crew bootstrap validates these
settings but DOES NOT install a composition automatically. A reviewed host may
supply one to `LearningModule.withPool(pool, composition)` or
`CrewModule.withPool(pool, composition)` only after its independent ports are
accepted. No host with accepting authority is shipped in runtime source.

ML uses constructor fields on `ConsumerConfiguration`: profile, environment,
enabled, brokers, group, poll_ms, lease_ms, retry_ms, idle_ms. These are NOT new
accepted environment names. Defaults are disabled; numeric defaults are bounded
library defaults, NOT measured/approved deployment budgets. `attach_consumer`
requires a reviewed readiness port, store_factory(gate), TopicBinding, authority,
sources, processor and SSLContext. No automatic worker, daemon, schema provisioning
or topic creation occurs on application import/start. The underlying factory uses
max_poll_records=1, bootstrap_timeout_ms=3000, request_timeout_ms=15000, session_timeout_ms=10000.
An owned session's run(stopEvent) closes its receiver on exit; it never deletes
inbox identities or treats a stopped worker as confirmed rollback.

## Exact contract dependencies (not provided by profile selection)

| Boundary | Existing evidence / what is missing | Owner |
|---|---|---|
| Auth service admission | #319 Auth key schema/signature/issuer/subject/audience/time/replay validators exist. `AUTH_OPERATIONS_SERVICE_ISSUER` and `AUTH_MARKETPLACE_SERVICE_ISSUER` grant ONLY POST `/internal/v1/auth/session/check`; they are not M4 issuer registrations. No accepted Learning/Crew/Dispute/ML inbound identity/audience/action manifest exists. | M2 + M4 |
| Delegated sessions | Separate Marketplace delegated audience and current-session interface exist. Exact M4 caller authorization, proof location, immutable request binding, expiry/revocation and outbound-service-error mapping require agreement. No client header creates an actor. | M1/M2/M4 |
| Assignment authority | #319 `createReviewedContractComposition` permits Operations READ_ASSIGNMENT GET `/internal/v1/contracts/assignments/:id` only. #320 `ReviewedOperationsComposition` is lookup-only, not an M4 grant or staffing/intake/resolution/approval permission. | M2/M3/M4 |
| Learning owner policy | Course/enrolment/revision/resource/action and actual-result disclosure port exists; accepting per-action owner/session policy and local freshness boundary are absent. Storage bucket/IAM/operator and SDK deployment remain unprovisioned. | M2/M4; M1 disclosure |
| Crew | Read/member visibility/current participation/revision and ranking eligibility sources need accepted interfaces. Existing read policy cannot authorize staffing, replacement, Application offer acceptance or Contract assignment mutations. | M2/M3/M4 |
| Dispute | `docs/api/dispute-authorization-v1.md` and `member4-phase1-http-v1.md` describe pending identity/assignment/Admin/MFA and proof/disclosure boundaries; not accepting production grants. Exact caller scope, participant/intake/read actions and permission races still require review. | M2/M4; M1 disclosure |
| Payment / Notification | `docs/api/dispute-payment-coordination-v1.md`, `docs/events/dispute-events-v1.md` and separate schedule-reminder proposal remain coordination references. Owned hold/action/lookup/recovery and authorized recipient/dedup/dispatch adapters are not enabled by this work. Removing a hold never authorizes release. | M3 + M2/M4 |
| ML source | `ml-service/CONSUMERS.md` and contracts.py define internal reference/Snapshot/purpose interfaces, not Job/Worker/attachment/review fetch APIs. Need owner-authenticated source endpoints/contracts, revisions, transfer/withdrawal rules and local current-purpose permission. No private peer table reads. | M2/M3/M4 |
| Review ML policy | PRIVATE_ML_APPROVED is an existing required policy value, not a policy granted by the Reviews profile. Member 3 private review events are not an accepted Kafka-to-ML subscription. | M3/M4 |
| Kafka/database/model | Reviewed topic/schema/version/producer/group/ACL/replay/retention, restricted ML LOGIN/control grants, retained capacity, pinned local E5 assets, worker packaging and measured aggregate budgets remain required. ML SQL enabled=false/retained_limit=NULL defaults stay unchanged. | M4 + producer owners |
| Restore/JNP | Independent protected restore authority, deployment identities, measured deadlines/capacity and explicit environment approval remain separate. #304 owned JNP readiness is not general service authorization; no JNP source changed. | M1/M2/M4 |

A host implementing existing ports remains responsible for verifying exact caller,
audience, action, method/path, resource, delegated session and current lifecycle,
revision and disclosure. The bridge does not verify them by accepting arbitrary
opaque proof objects. Under-lock authority ports must be bounded and local; these
existing asynchronous interfaces cannot themselves prove absence of network I/O
or fence external changes through physical COMMIT. No live receiving adapter or
accepted wire/error contract is claimed by synthetic composition fixtures.

## Verification observed in this worktree

- ML full core suite: 660 passed (638 prior +22 new composition cases), zero skipped.
- ML focused real PostgreSQL registration suite: 2 passed. Uses only the actual
  control-table prefix of 001_event_consumers.sql in fresh databases; tests default
  disabled/capacity, explicit test-only owner enable/disable and exact-PID lock-wait
  revocation. NOT pgvector/upsert or real Kafka acceptance.
- ML scoped Ruff check E4/E7/E9/F/I/UP and format; mypy with follow-imports=skip,
  ignore-missing-imports/check-untyped-defs: 6 source files passed. pip check passed.
- Learning: 58 tests passed, zero skipped, including real PostgreSQL HTTP composition,
  concurrent original-operation retry and unchanged #316 START_ASSESSMENT lock-wait
  revocation. Build, typecheck and scoped configured lint passed. Storage tests use
  an explicit S3 protocol double, not AWS/MinIO acceptance.
- Crew: 49 tests passed, zero skipped, real PostgreSQL regression suite; build,
  typecheck and configured lint passed. Five new composition tests use synthetic ports.
- Dispute: Maven Java21 verify passed 114 unit/security/controller tests, zero skips.
  Full PostgreSQL IT run is incomplete: 67 cases passed in six completed classes;
  the run was stopped after exceeding its 15-minute cap while the existing 60,000-event
  outbox fixture was deleting its test cases. Remaining classes have no completed
  evidence from this attempt. No tests or migrations were weakened/changed to pass;
  this is a local verification limitation, not a claim of full IT success.
- Installed Kafka SDK compatibility: 1 additional constructor-contract check passed
  (no broker I/O). The pinned SDK uses bootstrap_timeout_ms, not the removed v2
  discovery option; the corrected bootstrap/request/session settings are covered.
- No Docker executable is available and native PostgreSQL has no vector extension.
  The consumer suite was invoked: 24 skipped by its unchanged required-owned-manifest guard.
  Real pgvector/pinned-E5/Kafka checks and image smoke cannot be independently rerun here. They are NOT counted as passing or replaced with
  mocks; existing hosted workflows remain unchanged and must provide their evidence.

Initial Learning/Crew runs each exposed one existing test-provider override
compatibility regression after the new optional provider shape. Default class
providers were preserved; final full reruns passed without skipping tests. Learning's
HTTP fixture now exercises the actual new module bridge with explicitly synthetic
identity/domain authority. Initial Python lint/format findings were corrected.

All test data/identities/text are synthetic. No representative-data accuracy,
private-pay estimate or real cross-service grant acceptance is established.
Root checkout/index, original stashes/worktrees and unrelated report are preserved.
Only this new worktree contains installation/build artifacts and an owned native
loopback PostgreSQL cluster; it is stopped after verification, not deleted.

## Before this slice can be complete

Accept exact per-service receiving/source/action/disclosure contracts; implement
and review accepting cryptographic/session/owner adapters; add full negative
wire tests (wrong caller/audience/action/path/resource, expired/revoked context,
service-authentication versus user-session errors); provision private storage and
ML worker assets/registrations; run real Kafka/pgvector restart/withdrawal tests and
joint restricted-role HTTP/source verification. Then obtain explicit scoped
non-production activation approval. Production, financial dispatch, unapproved
Crew mutation and Dispute security/publication gates remain closed.
