# Phase delivery checklist — Member 4 contribution

Read-only reconciliation on 13 December 2026 against `origin/main`
`eab3452e8012ecad09129cc91974a4db00e61957` (merged #327).
This overall phase view covers ML, Learning, Crew Dispatch and supporting
DevOps/Infrastructure. It does not mark every member's Phase 1/2 scope complete.
Checked foundations are bounded internal/offline or disposable verification,
not an accepted live journey, real-data performance or production authorization.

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
