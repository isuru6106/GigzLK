## Current HTTP transport foundation

Mounted controllers and standalone start commands now exist; normal authority remains default-denying. See [Phase 1 handoff](../../docs/api/member4-phase1-http-v1.md) and [verification](../../docs/api/member4-phase1-verification.md). Earlier no-controller notes below describe prior milestones.

# Learning catalog foundation

Newly authorized Member 4 scope. Cross-member boundaries remain proposed.
NestJS/TypeScript and PostgreSQL follow the existing Contract service versions.

This milestone owns a persistent course catalog with ordered text lessons.
Create a draft at revision 1, edit with an expected revision, publish a nonempty
draft into an immutable snapshot, or archive a draft/published course. Each
mutation advances the local revision. A published course cannot be edited.
Archival retains the published snapshot. New editions, enrolments, progress,
prerequisites, assessments and badges are subsequent milestones.

Lesson content is plain text. No rendering, uploads, watched-time inference,
completion or skill claims are provided. A future frontend must treat it as text.

## Internal interface

`LearningCatalog.mutate(proof, operationId, command)` supports CREATE, EDIT,
PUBLISH and ARCHIVE. Course and operation IDs are canonical lowercase UUIDs.
EDIT supplies the entire ordered lesson list, with unique lesson UUIDs.
Titles are bounded to 200 characters, lesson bodies to 20,000 characters and
courses to 50 lessons. Unknown command fields are rejected.

The trusted authority derives caller scope. An advisory transaction lock
serializes that caller's operation ID. Identical authorized retries recover
the original snapshot, including after later course transitions. Changed
bindings conflict. Course locks and expected revisions serialize edits.
Operation result, course mutation, publication snapshot and audit commit
together. There is no external call or event dispatch.

ATTEMPT and DISCLOSE permissions are checked on replay. CREATE/EDIT/PUBLISH/
ARCHIVE are checked for new mutations, with edit permissions checked after
the course lock wait. READ and DISCLOSE guard the single-course read.
Disclosure failure rolls back a new mutation. A commit acknowledgement failure
returns unavailable and must be reconciled using the same operation ID.
No error or missing result authorizes replacing an uncertain operation.

`LearningModule.withPool(pool)` always installs the denying authority. There
is no business controller, standalone server, route, service grant or live
Auth integration. Accepting authorities are explicit synthetic test objects.
Auth owns identity/session validity. User owns profiles. Badge/profile and
job-eligibility mappings require separate contracts.

## Database and verification

Use a Learning-owned database and apply `migrations/001_catalog.sql` once through
its owner-controlled migration process. Supply a service-owned pg Pool to the
module. The caller owns pool lifecycle. Shared database provisioning and
runtime/CI wiring are separate dependencies. Do not use another service's tables.
Runtime/migrator role separation and history retention need review before live use.

Build with Node 24 and npm using the pinned lockfile.

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
# Set LEARNING_TEST_DATABASE_URL privately to a disposable loopback database
# named gigzlk_learning_test before running the following command.
npm.cmd test
```

Tests create a unique schema in that explicit test database and retain it for
inspection. They never drop a schema or truncate existing data. Fixtures and
allowing authorization are synthetic. Tests cover concurrent identical retries,
changed binding, publication races, direct version immutability, archive
history, default runtime denial, rollback and lost-commit-ack recovery.

Live permissions, learner projections, prerequisite rules and content-management
roles remain unagreed. No accreditation or professional qualification is implied.

Local verification for the catalog milestone used Node 24.15.0, npm 11.12.1,
TypeScript build and a fresh loopback-only PostgreSQL 17 cluster. All 10
reported tests passed (8 PostgreSQL subtests, their parent, and one standalone
validation/storage-failure test), with zero failures/skips. Synthetic allowing
authority appears only in tests. Hosted verification is not established.
The isolated test cluster was stopped after verification. No shared runtime,
CI, schema or routing changes were made.

## Enrolment and progress increment

Apply migrations/002_progress.sql after 001_catalog.sql in the Learning-owned
database. LearnerProgress.mutate(proof, operationId, command) supports ENROL
with courseId/publishedRevision and ACKNOWLEDGE with courseId/lessonId/
expectedRevision. LearnerAuthority resolves learner identity and caller scope;
ATTEMPT, action and DISCLOSE checks remain separate. Normal LearningModule
wiring supplies only the denying implementation.

Enrolment requires the exact currently published revision. Acknowledgement
validates lesson membership in that immutable version. Repeating a known
lesson at the current revision creates no second acknowledgement or progress
revision. Original operation retries return their saved outcome. Archive
denies new changes, and authorized historical retries remain available.
No API, profile mutation or notification is exposed.

Progress means self-reported lesson acknowledgement. All lessons acknowledged
yields SELF_REPORTED_COMPLETE. Watching, comprehension, prerequisite satisfaction,
assessment pass and badges require later functionality and must not be inferred.
No prerequisite rules are configured by this increment.

All 19 tests passed locally, including real PostgreSQL enrolment/acknowledgement
races, learner-binding conflict, disclosure rollback and uncertain-commit recovery.
The test command now runs both catalog and progress suites. Runtime authority,
hosted service verification and shared provisioning remain pending.

## Versioned assessments

Apply migrations/003_assessments.sql after 001 and 002. LearningAssessments
provides internal publish, start and submit methods. Normal LearningModule
wiring supplies denying author and learner authorities.

publish accepts an immutable question-bank definition with assessment UUID and
positive version, exact course publication, passPercent (1-100), maxAttempts
(1-10), requireCourseAcknowledgements, prerequisitePasses (up to 10 existing
assessment/version pairs), and 1-50 single-choice questions. Each question has
2-8 unique options and one internal correctOptionId. Authoring a new version
requires a new operation ID. Existing definitions cannot be edited/deleted.

start derives learner/caller identity from authority, requires exact enrolment,
configured course acknowledgements and prior passes, then consumes one attempt
slot. Limits count starts per learner/version, including abandoned attempts.
There is no expiry, timed quota reset or automatic retry. New versions use
separate limits. Starting requires a currently published course. Already started
attempts may be submitted after archival, preserving their original terms.

The returned question projection excludes correctOptionId. submit accepts only
questionId/optionId pairs, exactly one per original question. It returns the
aggregate correct/total/pass result, never the answer key or per-question marks.
Passing compares correct*100 with passPercent*total without rounded percentages.
No client score, pass flag or identity field is accepted.

Version evidence, attempt submission, operation result and audit are local
PostgreSQL transactions. Identical authorized retries preserve the original
identity and result; changed bindings conflict. Invalid answers leave the
attempt STARTED. Disclosure denial rolls back a new mutation. Unknown commit
outcomes require original-operation reconciliation. No external services are
called under locks.

Optional completion prerequisites mean self-reported acknowledgement of all
lessons, not watched content. Prior-pass prerequisites bind an exact assessment
version. Quiz success grants no badge, accreditation, profile change or hiring
eligibility. Badge policy and live grants remain subsequent review requirements.

Local build and all 29 reported tests passed with isolated PostgreSQL 17.
Allowing authority is synthetic and test-only. Shared runtime/CI wiring and
live authoring/learner disclosure contracts remain pending.

## Badges and media

Apply migrations/004_badges_media.sql after 001-003. LearningBadges.issue takes
proof, stable operationId and attemptId. It requires an authorized learner's
recorded pass and all enrolled-version lesson acknowledgements. One badge exists
per learner/assessment/version; additional qualified operations return the same
badge ID. The provisional policy quiz-pass-and-self-reported-course-v1 expires
365 days after issuance. Course completion remains self-reported.

revoke accepts a separately authorized author proof, operationId, badgeId and
ISSUED_IN_ERROR or CONTENT_WITHDRAWN. Evidence and audit remain immutable.
Revoked/expired achievements are not automatically renewed or replaced.
verify requires VERIFY_BADGE and DISCLOSE_BADGE and returns badge ID, assessment
version, timestamps, policy and ACTIVE/EXPIRED/REVOKED. There is no public
verification route, personal learner field, qualification or eligibility grant.

Lesson videoUrl is optional HTTPS, maximum 2048 characters. Non-HTTPS, malformed,
credential-bearing and whitespace/backslash URLs are rejected. No remote fetching
or watched-time inference occurs.

CourseThumbnails.upload(proof,operationId,courseId,expectedRevision,mime,fileBytes)
accepts actual Uint8Array/Buffer image content, never an external URL. Supported
MIME types are image/jpeg, image/png and image/webp with a maximum of 2 MiB.
Signature/container checks reject mismatches and obvious truncation. They are
not a full decoder, transcoder or malware scan. Transport hosts must enforce
the same limit before buffering an incoming request.

ObjectStorage denies by default. S3ObjectStorage accepts a typed S3Objects client
compatible with AWS SDK v3's aggregated S3 interface, including MinIO-compatible
endpoint configuration supplied by the host. No credentials are embedded.
It uses IfNoneMatch=* and content-addressed keys, with exact-byte comparison on
precondition-conflict recovery. Host policy must prevent overwrites/deletes and
restrict the bucket to the service. Object version IDs are retained when supplied.
The placeholder immutable-key means the bucket must preserve that exact key.
No runtime module installs an accepting storage or authority adapter.

Upload authorization is checked before storage, and draft state/revision and
disclosure are checked again before attachment. Metadata includes key/version,
MIME, byte count and SHA-256, retained on draft and published version. Binary
content is never persisted to PostgreSQL. Storage runs outside transactions.
Orphan uploads can remain after attachment failure; automatic deletion is unsafe
during uncertainty. Lifecycle cleanup needs an approved reference inventory.

retrieve(proof,courseId) returns image bytes/MIME only for a currently published
course, verifies hash and length, and rechecks disclosure after object retrieval.
A future host must apply appropriate image Content-Type and nosniff/no-store
headers and enforce its reviewed authorization. No HTTP upload/download route
is enabled by this increment.

Verification for badges/media: TypeScript build and all 40 reported tests passed
locally against isolated PostgreSQL 17, with zero failures/skips. The 11 additional
reported tests comprise URL/MIME/S3-adapter unit tests, 8 badge/media database
subtests and their parent. Coverage includes denied/default runtime behavior,
concurrent awards/uploads, metadata immutability, storage and integrity failure,
post-upload permission changes, rollback and lost badge commit acknowledgement.
Badge policy version is persisted with immutable evidence. The cluster was
stopped after testing. S3/MinIO transport was tested with a typed client double,
not a configured real bucket. Hosted Learning checks remain unconfigured.

## Current learner progress (2026-12-07)

LearnerProgress.read(proof,courseId) returns the current enrolment projection for
the learner resolved by LearnerAuthority. No learner ID or operation identity is
accepted from input. It reuses LearningProgress and the same projection rules as
mutations: exact enrolled publishedRevision, current local revision, sorted
acknowledged lesson IDs, lesson count, status and self-reported evidence label.
It exposes no lesson bodies, assessment keys, scores, badge or profile claims.

This read solves current-state recovery without creating an enrolment,
acknowledgement, audit or idempotency record. Original mutation retries continue
returning their immutable historical result. A successful read is a current
observation, not evidence that an uncertain mutation failed or permission to
change its operation identity.

Course then enrolment shared locks follow the mutation lock order, keeping the
enrolled version/progress coherent and waiting for in-flight writers. Lesson
counts and completion use the immutable enrolled course snapshot. Archived
course progress remains readable under current authority; archival continues
blocking new acknowledgements. This is an internal history policy pending live
disclosure/retention agreement.

READ_PROGRESS and DISCLOSE are separate internal authority checks. Both run
before absence is disclosed and after the enrolment wait; DISCLOSE runs again
before returning the constructed projection. Authorized missing course or
enrolment returns 404. Denied reads return 403. Malformed IDs return 400 before
authority; unavailable authority/storage returns 503 with generic errors.
READ_PROGRESS is a candidate local action, not a registered service permission.
Normal LearningModule authority remains default-denying. No HTTP route,
frontend change, live adapter, schema or migration was added.

Verification: npm test built TypeScript and passed all 46 reported Learning
tests on isolated PostgreSQL 17 (0 failed/skipped), including six new progress
subtests. Tests cover current-versus-historical recovery, read-only minimal
projection, learner isolation, missing records, default denial/validation/storage
failure, independent grants, late disclosure denial, a blocked read returning
the committed writer revision and permission denial after that lock wait.
Fixtures are synthetic; lesson acknowledgement proves neither watching nor
real-world skill. The isolated database was stopped. Pinned npm installation
audited 37 packages with zero reported vulnerabilities. Hosted checks are separate.

Still required: reviewed Auth/session and learner disclosure contracts,
retention/account-deletion policy, user-facing API/frontend integration and
approved runtime grants. These reads enable no live integration.

## GitHub Actions coverage (2026-12-07)

.github/workflows/learning-crew-dispatch.yml runs separate Learning and Crew
matrix jobs for pull requests, main pushes and manual dispatch. Service paths,
the workflow, .gitattributes and root .npmrc trigger both jobs. Read-only GitHub
permissions, disabled checkout credentials, a 10-minute job timeout and
per-ref concurrency bound this workflow.

Each job uses Node 24.15.0, the committed npm lockfile and PostgreSQL 17-bookworm,
following repository action versions checkout@v7/setup-node@v6. npm ci
--ignore-scripts --no-audit --no-fund precedes npm run build (strict TypeScript
checking) and the same Node test glob as npm test, with explicit TAP reporting.
CI fails on zero tests, any test failure or any skip. Each job has its own
disposable database and test-only ci credentials. Tests create private schemas
and apply their service's migrations. These isolated harnesses require schema
creation rights; they are not a production runtime-role/grant rehearsal.

Local verification of the workflow commands passed Learning 46/46 and Crew
41/41 tests, zero failures/skips, against isolated native PostgreSQL 17. Both
strict builds passed. actionlint 1.7.7 validated workflow structure and contexts
(shellcheck/pyflakes were unavailable and disabled). The temporary validator was
checksum-verified from its official release. The test cluster was stopped.
Hosted results must be observed for each PR's current commit separately.

Neither service provides lint scripts, a Dockerfile, a standalone server/health
smoke script or runtime migration-role wiring. CI adds none of those capabilities.
Docker was unavailable locally; no container or health smoke is claimed.
Normal authority/storage/assignment adapters retain their denying/unavailable
defaults. No route, live dispatch, Payment action, notification or deployment
is enabled. Synthetic integration fixtures establish internal behavior only.

## Phase 2 partial host composition

See [Member 4 Slice 3 boundaries](../../docs/deployment/member4-phase2-runtime-wiring-v1.md).
The reviewed non-production profile supplies no identity/action grant. Normal
runtime remains default-denying; missing receiving/source contracts remain blocked.
# Read-only local host foundation

[Host scope, scoped lock provisioning and Member 1/2 handoff](../../docs/deployment/member4-learning-read-host-v1.md)
describe the explicit `bootstrap(readPorts?)` attachment. Only known-course summary
and current-learner progress GETs are admitted; no catalogue list or lesson-body API.
Default startup, mutations and storage remain denied. Migration 005 supplies a
separate non-login lock owner; runtime stays SELECT-only with exact lock-function
EXECUTE. Auth/BFF acceptance and deployment review remain open; no live E2E is claimed.
