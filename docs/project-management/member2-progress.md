# Member 2 progress

Snapshot: 13 December 2026 (Asia/Colombo), origin/main at `eab3452e8012ecad09129cc91974a4db00e61957`.
Merged: #323 (f8140af), #324 (dfa6e3f), #325 (4235d42), #326 (99a13b8), #327 (eab3452).
Completed below means implemented/tested non-production scope, not production activation.

## Phase 1 ? completed core implementation

- [x] Auth NestJS persistence/migrations, session/admission/replay/recovery foundations;
  isolated JNP-CANCEL-01 settlement/receipt and disclosure barriers preserved.
- [x] User PostgreSQL profile service build/migrations and controlled HTTP composition.
- [x] Marketplace Job/Application PostgreSQL builds/migrations, principal-bound APIs,
  durable accepted-offer custody, transactional outbox and bounded retry implementation.
  Job/Application remain in Marketplace; no duplicate services.
- [x] Contract build/migrations, immutable accepted snapshots, assignment lookup,
  retained handoff journal and candidate outbox persistence.

## Phase 2 ? completed bounded non-production implementation

- [x] Auth -> User -> Marketplace native HTTP adapter composition: JWKS/session
  validation, User eligibility and independent local domain/restore checks.
- [x] Marketplace -> Contract accepted-offer HTTP handoff and original-key result
  reconciliation (#323): immutable caller/offer/revision binding, native replay,
  post-signing current-authority recheck and retained uncertain-operation identity.
- [x] Bounded independently scoped consumer assertions/read transports (#324): fresh
  assertions per explicit attempt, exact caller/audience/action/resource bindings,
  signing/HTTP/body deadline enforcement and post-signing revocation checks.
  #325 adds Learning/Crew bounded signing/read inputs; #327 fixes joint verification
  boundaries. These candidate adapters do not install accepting production authority.
- [x] Exact five-field APPROVED completion binding in Payment/Reviews candidate
  projections: assignmentId, contractRevision, submissionId, submissionRevision,
  approvalId. Status is a separate response discriminator. This is not the complete
  Payment release evidence (approvedAt/approvedBy/worker) or Reviews eligibility.
- [x] Restricted PostgreSQL database-role isolation for User/Marketplace/Contract:
  separate migrator/runtime LOGIN roles, explicit grants and cross-database/DDL
  denial are covered by the existing owned fixture. Verified on the #325-inclusive
  snapshot; #325 itself adds consumer wiring, not a production DB role deployment.
- [x] Membership participant/recipient UUIDs bound to persisted assignment parties;
  foreign IDs/duplicates rejected, authorised subsets and cross-collection overlap kept.
- [x] Contract outbox authority revalidation after real lock waits; original identities,
  rollback on revocation and disabled database/outbox defaults preserved.

## Phase 3 ? next steps (not complete)

- [ ] VPS production database schema/migration and least-privilege role deployment,
  including separate provisioning/revocation ownership and migration rollout review.
- [ ] Production runtime consumer authority ratification: issuer/key/audience/action,
  delegation, resource/disclosure scope, freshness, budgets/TLS and protected restore.
  Browser/context/payload custody and accepting Auth authority still require review.
- [ ] Live VPS job-to-contract end-to-end smoke test using deployed dependencies,
  reviewed authority and captured negative-path/reconciliation evidence.
- [ ] Complete accepting replacement workflow/linkage and expanded authoritative
  completion/Payment/Reviews policies. A candidate projection is not business authority.
- [ ] Approve Contract activation/completion event semantics and real Kafka topic/schema
  registrations/ACLs before enabling their implemented default-denying boundaries.
- [ ] Review retention/release, session-reference inventory and retirement independently.

## Phase 4 ? shared project next steps (not complete)

These are tracked dependencies, not a reassignment of Member 1/3/4 ownership.
Member 2 supplies backend/API coordination where needed.

- [ ] Public Landing Page.
- [ ] Technical SEO.
- [ ] PayHere mandatory legal pages: Terms, Privacy, Refund and Contact; review and
  publish actual pages. Merged #326's gated PayHere adapter does not complete them.
- [ ] Marketplace UI screens and their reviewed backend/BFF integration.

## Evidence and limits

- [Native Auth/User composition](../deployment/member2-phase2-runtime-wiring-v1.md),
  [HTTP handoff specification](../contracts/reviewed-non-prod-cross-service-v1.md),
  [handoff/client regression](../../services/marketplace/test/contract-http-handoff.cjs),
  [deferred-signing regression](../../services/marketplace/test/accepted-offer-http-client.cjs).
- [#324 consumer boundary evidence](../deployment/member3-slice4-consumer-wiring-v1.md),
  [bounded consumer regression](../../infrastructure/member3/contract-read-consumers.cjs),
  [Payment exact completion checks](../../services/payment/src/payments/candidate-completion-context.ts),
  [Reviews exact binding tests](../../services/reviews/src/test/java/lk/gigzlk/reviews/CandidateCompletionProjectionTests.java).
- [#325 consumer evidence](../api/member4-slice4-consumer-inputs-v1.md),
  [Learning bounded-signing tests](../../services/learning/test/consumer-clients.cjs),
  [Crew bounded-signing tests](../../services/crew-dispatch/test/consumer-clients.cjs),
  [restricted-role fixture](../../infrastructure/member2/check-database-isolation.cjs).
- Earlier #323 correction run: Marketplace 64, Contract 23, runtime 9 each,
  focused client 4 and HTTP/PostgreSQL 8 passed, with Kafka and role isolation.
  Those are historical recorded results, not newly executed tests at this snapshot.
- This documentation sync inspects merged code/tests and merge ancestry only;
  no service tests rerun, environments activated, production grants provisioned,
  source/config/test changes or deployment approval. Default-deny remains intact.

The [checklist](member2-checklist.md) retains historical snapshots; the current
summary supersedes historical open-PR statuses, not their evidence limitations.
No percentage or production-readiness claim follows from implementation checkboxes.
