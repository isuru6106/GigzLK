# Member 4 Phase 1 HTTP and event handoff

Status: mounted transport foundation, **not live integration acceptance**.
Baseline origin/main e274f19 includes merged #304 and #305. JNP-CANCEL-01 is unchanged.
Controllers delegate to existing transactional PostgreSQL application services;
no existing migration is edited and no second persistence implementation is added.

## Runtime and trust

Learning `npm run build && npm start` binds loopback:3013; Crew loopback:3014.
Each requires a private DATABASE_URL for its own database: gigzlk_learning or gigzlk_crew.
Runtime pool max5, connect3000ms, statement5000ms. Apply existing numbered migrations
once with a separate owner-controlled process before startup; no runtime auto-migration
or shared bootstrap/reset command is introduced. Default HttpAuthority denies with503
before storage, even when a bearer header, user ID, role or arbitrary feature flag is supplied.
Learning/Crew domain authorities, storage and AssignmentTransport remain independently denying.

Dispute runs the existing Spring persistence profile and separate runtime/migrator
credentials from application-persistence.properties; default scaffold remains DB-free.
The new controller exists only in persistence profile. **Existing deny-all business
security filter remains intact (403)**; DisputeHttpAuthority also denies. There is no
accepting proof registry, guessed Auth grant or request-header-to-ProofReference mapping.
Denials and responses use no-store. Actual service/delegation/session/assignment/MFA
contracts and freshness must be agreed with Member 2 before either boundary is opened.
No production accepting provider, cookie authentication or CORS bypass is installed.

## Executable route contract for Member 1

Prefix Learning `/api/v1/learning`, Crew `/api/v1/crew`, Dispute `/api/v1/disputes`.
Every mutation below requires canonical lowercase UUID `Idempotency-Key`, except Crew
assignment reconciliation which addresses the original operation UUID in its path.
Dispute mutations also require UUID `X-Correlation-ID`. Headers are identities for
retry/tracing only, never authentication. Retain the same key/body after503, timeout
or lost ACK; no automatic replacement operation. Unknown/missing lookup proves nothing.
Learning/Crew successful POSTs return201 (including authorized replay); GETs200.
Dispute successful operations return200. No wrapper is added around domain results.
400 invalid input,403 denied,404 unavailable resource where domain permits,409 conflict,
503 dependency/unknown failure; errors contain only a stable `code`. Dispute security
filter denial remains empty403, before application error mapping.

| Service | Method/path under prefix | Input / existing result source |
|---|---|---|
| Learning | POST courses/commands | catalogCommand -> Course; CREATE/EDIT/PUBLISH/ARCHIVE |
| Learning | GET courses/:courseId | UUID -> LearningCatalog.read Course |
| Learning | POST enrolments/commands | progressCommand -> LearningProgress; ENROL/ACKNOWLEDGE |
| Learning | GET courses/:courseId/progress | UUID -> LearningProgress |
| Learning | POST assessments | assessmentDefinition -> assessmentId/version/courseId/courseRevision |
| Learning | POST attempts | attemptStart -> attemptId/assessmentId/version/questions; correct options omitted |
| Learning | POST attempts/:attemptId/answers | answers -> existing assessment result; no answer key |
| Learning | POST badges | badgeIssue -> LearningBadges.issue |
| Learning | GET badges/:badgeId | UUID -> LearningBadges.verify; no eligibility grant |
| Learning | POST badges/:badgeId/revocation | badgeRevocation -> LearningBadges.revoke |
| Crew | POST groups/commands | groupCommand -> CrewGroups.mutate; create/invite/join/decline/leave/remove/archive |
| Crew | GET groups/:crewId/members | UUID -> crewId/revision/state/members |
| Crew | POST staffing/commands | staffingCommand -> CrewStaffing.mutate; create/invite/crew invite/accept/decline/cancel/expire |
| Crew | GET staffing/:requestId | UUID -> local capacity/assignment summary |
| Crew | POST assignments | assignmentInput -> CrewAssignments.prepare; no external assignment claim |
| Crew | GET assignments/:operationId | original UUID -> CrewAssignments.inspect |
| Crew | POST assignments/:operationId/reconcile | strict empty object -> CrewAssignments.process; external transport still denies |
| Crew | GET staffing/:requestId/batches | limit1–50, optional afterBatchId -> keyset page |
| Crew | GET staffing/:requestId/batches/:batchId | UUIDs -> bounded batch progress |
| Dispute | POST / | assignmentId<=200,reasonCode<=100,description<=4000 -> MutationResult |
| Dispute | GET / | assignmentId,limit1–100, paired afterCreatedAt/afterCaseId -> keyset summary page |
| Dispute | GET /:caseId | UUID -> optional summary |
| Dispute | GET /:caseId/history | afterVersion>=0,limit1–100 -> ordered history page |
| Dispute | POST /:caseId/review | expectedVersion -> MutationResult |
| Dispute | POST /:caseId/response-requests | expectedVersion,requestedAccountId<=200 -> MutationResult |
| Dispute | POST /:caseId/responses | expectedVersion,responseRequestId UUID-or-null,text<=4000 -> MutationResult |
| Dispute | POST /:caseId/decisions | expectedVersion,outcomeCode<=100,rationale<=4000 -> MutationResult |
| Dispute | POST /:caseId/withdrawal or /closure | expectedVersion,rationale<=2000 -> MutationResult |

[Generated Learning/Crew JSON Schema](member4-http-inputs-v1.schema.json) derives from
exported Zod definitions in each `src/http.controller.ts`. Existing domain validation
remains authoritative for duplicate lessons/options, time rules, prerequisites and
state transitions. Transport rejects unknown fields and actor claims. Dispute input
is exact-field bounded DTO validation in DisputeHttpController; expectedVersion is
**canonical positive decimal string**, avoiding Java-long precision loss in JavaScript.
MutationResult fields: caseId,version,status,eventId; version is serialized below as
an explicit decimal string by the transport. No body identity establishes authority.
Dispute binary evidence uploads are not implemented: responses remain bounded private
text; disclosure/upload/storage contracts must be reviewed before file exposure.
Learning thumbnail storage remains the existing typed, denying S3 port; this increment
does not mount binary media upload/retrieval routes or invent storage credentials.

To regenerate the public input artifact, build both services, then run
`node services/learning/scripts/export-http-schemas.cjs` from repository root.
The [Dispute DTO schema](member4-dispute-http-inputs-v1.schema.json) documents exact request fields. JSON Schema artifacts express structural constraints; runtime text/refinement, permission, version and state checks remain authoritative. Learning/Crew JSON body limit is2MiB.

The application does not load this documentation to bypass validation or authority.
Response types are existing service outputs, not a claim of stable reviewed browser
contracts; Member 1 should review these exact sources before finalizing BFF projections.

## Kafka/event readiness

[Event schema candidates](../contracts/member4-events-v1.candidate.schema.json) are
review-only, deliberately reference-only payloads. They are **not installed publisher
contracts** or approved Kafka topic names. No raw response/evidence, contact details,
roles or credentials are placed in them. Resolve schemaVersion, version ordering,
aggregateId/data equality and consumer disclosure rules before acceptance.

| Requested name | Actual implementation | Missing before live publication |
|---|---|---|
| dispute.opened | Existing transactional outbox DISPUTE_OPENED | Review lowercase mapping/envelope, topic/ACL/retention; accepting transport |
| dispute.resolved | Existing transactional outbox DISPUTE_RESOLVED | Same; must never authorize Payment release |
| crew.assigned | Durable local confirmed-operation record, not Kafka outbox | Member 2 assignment receipt/authority; atomic outbox and consumer contract |
| badge.awarded | Local badge/audit record, no Kafka producer | Atomic outbox, Notification/User recipient/disclosure contract |
| ml.embedding.requested | Offline embedding/index functions, no Kafka consumer/producer | Source authority/version/idempotency, topic, schema, retries/dedup and model runtime |

Dispute's existing proposed at-least-once delivery, disputeId partition key and
(producer,eventId)+fingerprint dedup direction remain proposed. Broker availability
is not evidence of delivery. No topic provisioning, business dispatch, notification
recipient resolution or Payment execution is enabled. Existing Payment-owned holds
and uncertain operation interfaces remain separate; removing a hold never releases pay.

## Shared platform and ML export

| Capability | Exact repository evidence | Boundary |
|---|---|---|
| PostgreSQL/Redis/Kafka | infrastructure/docker/compose.yaml, project gigzlk-local | Existing loopback dev stack; no startup/provisioning rerun here |
| pgvector | infrastructure/docker/compose.vector-dev.yaml, compose.vector-host.yaml | Separate gigzlk-vector-dev stack; base Postgres is not silently replaced |
| E5 embeddings | ml-service/vector-model.json | intfloat/multilingual-e5-small at614241f622f53c4eeff9890bdc4f31cfecc418b3;384dim,prefix+normalization policy |
| Vector development | ml-service/requirements-vector-dev.txt and requirements-vector-ci-lock.txt | Offline/synthetic evaluation; no real-world accuracy claim |
| ML HTTP | ml-service/app/main.py, matching_routes.py | Existing matching guard/config retained; no new live job eligibility source |

Use existing private setup instructions and Compose validation; no passwords or
commands deleting volumes/databases are provided here. Learning/Crew databases are
not currently provisioned by the shared base stack; that remains an explicit owner
provisioning decision, not a startup side effect of this change. Production isolated
roles, budgets/retention, ingress/TLS and grants remain unapproved. Redis/Kafka are
not required to start these denying HTTP adapters and are not silently contacted.

## Review gates

This PR is Draft until route/result and authority decisions are reviewed. It enables
Member 1 to implement upstream request shaping and unavailable/denied UX, not successful
live business access. Required: Member 2 service/delegation/current-session, participant/
admin/MFA and assignment policies; Member 1 BFF CSRF/session/disclosure mapping; Member 3
Notification and Payment interfaces; Member 4 independently approved DB/runtime/storage
and transport configuration. Joint positive/negative end-to-end acceptance must precede
any deployment activation. No JNP readiness or production flag is changed.
