# Phase delivery checklist — Member 4 contribution

Current evidence baseline: `22ac497d14a52e2bbb3f0f913d087704364e7d6e`. Completed foundations,
reported isolated local E2E acceptance and unapproved production work are separate.

## Merge reconciliation through #363 — 21 December 2026

Baseline: `22ac497d14a52e2bbb3f0f913d087704364e7d6e`. Git ancestry and GitHub merge metadata
were inspected for #328–#363. **#334 was closed without merging** and is excluded.
PR references use https://github.com/isuru6106/GigzLK/pulls.

| Merged evidence | Implemented scope; no production authorization inferred |
| --- | --- |
| #328–#333 | Member 1–4 tracker sync and Member 3 backend foundations (#332). |
| #335–#340 | Frontend API guide, Marketplace redesign, optional gateway/env examples, approved policy design, Chat/filter contracts, anonymous jobs and gated account contracts. |
| #341–#347 | Gateway auth routes/Mailpit, isolated JWKS/reset/search, Chat redaction/recovery/socket/grants, reset Notification contract, canonical catalogue/pre-auth contracts and durable reset acceptance. |
| #348–#351 | Local HTTPS readiness, Notification/Chat composition, shared opaque PostgreSQL pre-auth/PayloadProofV1/reset-worker foundation, BFF cross-tab coordination and producer-to-page handling. |
| #352–#356 | Nine-role packet and ACL/claim protection, Notification/Chat bindings, Auth local host/worker, encrypted BFF custody/cookie receipts, scoped Auth/BFF grants. |
| #357–#360 | Native Auth verification delivery/startup, Chat BFF-session startup, constrained BFF host-module startup, Prisma INSERT grant alignment and exact-origin HTTPS HMR route. |
| #361 (merge e1e8a12d334f01bbb7016b2bd981bb87e8e40035) | Fresh SEND checkpoints and post-ACK recipients. Its own measurements used fixture Auth/Contract providers; distinct from the final supplied native run below. |
| #362 (merge a808d79de718a5ceca29a9c08518e18826e20d6c) | Snapshot-before-DB-time renewal validation; post-query revocation check preserved. |
| #363 (merge 22ac497d14a52e2bbb3f0f913d087704364e7d6e) | Only jobs.list 503 JOB_FILTER_NOT_AVAILABLE preserved after fresh disclosure/deadline checks; genuine auth failures stay unavailable. |

Earlier failed/fixture-only runs retain their original attribution and are not
relabelled as passing. This reconciliation runs no runtime checks or services.

## Phase 1 — completed foundations

- [x] Pinned `intfloat/multilingual-e5-small` embeddings and normalized
  384-dimensional vectors, PostgreSQL/`pgvector` storage and semantic retrieval.
- [x] Learning backend courses, enrolments, progress, assessments, badges and
  media boundaries with typed HTTP validation and isolated PostgreSQL (#308).
- [x] Crew Dispatch backend crews, invitations, consent, staffing and progress
  with typed HTTP validation and isolated PostgreSQL (#308).
- [x] Development/test Docker and CI foundations: shared PostgreSQL/Redis/Kafka
  Compose, isolated vector fixtures, ML runtime image/health, and Learning/Crew CI.
  This is not a claim of dedicated Learning/Crew images or production packaging.

## Phase 2 — completed bounded foundations and recorded verification

- [x] Real Kafka commit-before-acknowledgement intake, durable duplicate/replay
  handling and leased PostgreSQL/pgvector result persistence (#311).
- [x] Current consent/visibility checks, HIDDEN/DELETED cache invalidation and
  non-decreasing deletion/revision fences (#311).
- [x] Explicit non-production composition foundations (#321), preserving denied
  normal providers and the separation of facts from mutation/disclosure grants.
- [x] Peer candidate Contract read clients (#324) and Member 4 bounded Auth/
  membership inputs/signing, including deadline-withheld zero-dispatch tests (#325).
- [x] ML Ruff import-order correction: exact scoped check reports zero errors (#327).
- [x] ML image build and isolated non-root container live/ready smoke (#327).
- [x] Resolve the four joint-verification findings and recheck real Payment Kafka
  outbox persistence (#327); normal runtime/outbox gates remain default-denying.

### Evidence and attribution

| Merged evidence | Verified scope and limits |
| --- | --- |
| [#308](https://github.com/isuru6106/GigzLK/pull/308), merge `ab46cd09d81225318d44182cdf422135e069096c` | Mounted Learning/Crew/Dispute HTTP foundations with isolated persistence; routes do not imply accepting live authority. [Phase 1 evidence](../api/member4-phase1-verification.md). |
| [#311](https://github.com/isuru6106/GigzLK/pull/311), merge `1ccd788033371564b5d19388e0a20c9a0ffb8913` | 24 real PostgreSQL/pgvector/Kafka/pinned-E5 cases, including replay, consent and tombstone regressions. [Consumer verification](../../ml-service/CONSUMER-VERIFICATION.md). |
| [#324](https://github.com/isuru6106/GigzLK/pull/324), merge `dfa6e3f84fae88c30294b019bca7726c05c73b79`; [#325](https://github.com/isuru6106/GigzLK/pull/325), merge `4235d42a1ce72ef0515be1654b8755c5142d6bce` | #324 is Member 3's candidate-read foundation; #325 is Member 4's preflight/deadline and badge serialization work. Neither registers live caller/delegation permissions. [Member 4 mappings](../api/member4-slice4-consumer-inputs-v1.md). |
| Recorded isolated joint run on `99a13b8` | ML 664 unit/runtime + 24 real consumer integration cases; Learning 84, Crew 74, Dispute 129 unit/security/controller + 94 PostgreSQL. Synthetic grants/source projections are explicitly fixtures, not live contracts or model-quality evidence. |
| [#327](https://github.com/isuru6106/GigzLK/pull/327), merge `eab3452e8012ecad09129cc91974a4db00e61957`, fix head `15fb9e1bb756ee2c5438ada1719cdcc5cbf6b321` | Auth full test-inclusive types/ESLint + issuer spec 4/4; scoped ML Ruff zero errors; Chat 6 domain + 13 socket/runtime; Operations 396/396; real Payment Kafka outbox 1/1. ML image smoke verified HTTP 200 live/ready, UID 10001, no pip/Kafka SDK, SQLite/zlib and no external network. Targeted checks did not rerun every Learning/Crew/ML suite. |

These are recorded implementation results, not newly executed checks in this
documentation PR. Initial fixture/cold-start/coordinator failures and their
successful follow-ups do not establish a healthy shared deployment or authorize
live source ingestion. No production capacity or accuracy is inferred.

<a id="phase3-local-e2e"></a>
## Phase 3 local/ephemeral E2E — closed for the reported scope

- [x] Record project-owner-supplied **PASS: all 17 stages**, revision
  `22ac497d14a52e2bbb3f0f913d087704364e7d6e`, completed **2026-12-20T22:33:23.024Z**
  at `https://localhost:18444`.
- [x] Record supplied flags: `realNativeServices: true`, `fixtureAdapters: false`,
  `noProductionActivation: true`, `sourceDiffEmpty: true`.

Attribution: the project owner supplied this final evidence for reconciliation.
This docs PR did not execute the harness or independently reproduce its raw output.
The following groups summarize its 17 reported stages, not invented raw stage IDs.

| Supplied assertion group | PASS evidence |
| --- | --- |
| Migrations / identities | Migrations plus nine restricted non-owner LOGIN roles. |
| Native chain | Native Auth/Notification/Chat/BFF services; real Contract lookup; no fixture adapters. |
| Register → Mailpit → verify page | 201 REGISTERED, actual Mailpit delivery, /verify-email#token=… capture and prompt fragment removal without automatic submission. |
| Explicit verification | 200 VERIFIED after explicit submission. |
| Login / cookie receipt | 202 SIGN_IN_COOKIE_PENDING → 200 AUTHENTICATED; session Secure/HttpOnly/SameSite=Lax; separate recovery SameSite=Strict. |
| Reset | Mailpit delivery, supersession/single-use: superseded rejection 400 / completion 200 / replay rejection 400; old-session invalidation. |
| Genuine revoked session | Browser 503 AUTH_UNAVAILABLE; not reclassified as a metadata denial. |
| Protected unfiltered search | 200, empty collection; not production job population evidence. |
| Native AND browser metadata filter | Category EVENTS: 503 JOB_FILTER_NOT_AVAILABLE at both boundaries. Correct denial, not filtering implementation. |
| Chat negative paths | Foreign-origin, unauthenticated and revoked SEND denied; unauthorizedWrites: 0. |
| Authorized browser SEND | 1,065.3 ms < 5,000 ms ACK budget; committedCount: 1. Not concurrent-load evidence or a production SLO. |

Scope caveats:

- A **prebuilt Next server** was used. HMR was **not exercised** in this final run
  because the dev server failed under memory pressure; no final HMR acceptance.
- The accepted assignment was **operator-seeded**. Real Contract lookup and Chat
  open were verified; offer/acceptance/assignment-creation lifecycle was not.
- Sanitized diagnostics contained only expected `confirmReset` 400s and revoked
  `session` 401. No unexpected payload-authority 503 was reported.
- Earlier #363 runs remain historical: 27/29 initially, missing Next dev manifest,
  then retry fixture expiry. The later prebuilt-server PASS does not fix or prove
  acceptance of that dev-runner path.
- [ ] Verify HMR/dev-server behavior separately when needed.
- [ ] Verify the complete assignment-acceptance lifecycle separately.
- [ ] Obtain explicit production approval and production deployment acceptance.

Local closure does not complete every M4 domain integration, real-data evaluation
or production delivery. `CHAT_REDACTION_RELAY_ENABLED=false`,
`503 JOB_FILTER_NOT_AVAILABLE`, `DOMAIN_ATTACHMENT_READY=False` and existing
production/outbox defaults remain unchanged.

## Phase 3 — unchecked deployment and production authorization

- [ ] Provision and approve the Ubuntu VPS, domain ownership and DNS.
- [ ] Create/review `docker-compose.prod.yml`; finish required service/frontend
  packaging, image publication, restricted roles/secrets and deployment controls.
  No tracked `docker-compose.prod.yml` exists at this baseline.
- [ ] Deploy Nginx upstream routing and SSL/TLS with approved ingress boundaries.
- [ ] Ratify per-consumer service/delegation/action/source contracts, freshness,
  protected restore authority, measured deadlines and aggregate capacity.
- [ ] Implement/review the required production composition and obtain explicit
  authorization before any `CORE_SPINE_RUNTIME_PROFILE` production unlock.
- [ ] Obtain separate production outbox/consumer dispatch approval before changing
  `enabled=false` controls; verify permissions, topics/ACLs, replay and recovery.
- [ ] Complete joint negative/uncertain-outcome and deployment acceptance.

Current `DISABLED`, `enabled=false`, `DOMAIN_ATTACHMENT_READY=False`, denied
providers and production rejection remain enforced. A profile/database toggle
alone cannot install accepting authority. Existing scoped JNP evidence is not a
blanket production approval. See [remaining Member 4 gates](member4-remaining-tasks.md).

## Phase-numbering clarification

Local Phase 3 above means the bounded ephemeral smoke. The historical Phase 3
production heading remains unchecked. Project Phase 4 below means UI and production
observability. [ML development strategy](../ml/README.md#14-development-strategy)
(section 14, baseline line 537) calls ML Phase 4 **Explainability** instead; it is
a separate model-development sequence. Existing headings/links are retained.

## Phase 4 — unchecked UI and production observability

- [ ] Deliver the AI matching/recommendations UI with Member 1 and approved
  current visibility/eligibility/source contracts.
- [ ] Deliver and jointly verify Learning/Crew UI and authorized backend adapters.
- [ ] Deploy Prometheus/Grafana production dashboards and actionable alerts;
  internal counters and health endpoints alone do not complete this work.

Representative permitted data and live contract acceptance remain separate
requirements. Similarity is not suitability, availability or permission.
Private exploratory payment work produced no estimate or accuracy metric;
historical received-pay estimates are not guaranteed future pay. Actual PayHere
sandbox acceptance and financial authority remain with Member 3.

Detailed records: [Member 4 checklist](member4-checklist.md),
[remaining tasks](member4-remaining-tasks.md), [runtime inventory](member4-runtime-inventory.md).
