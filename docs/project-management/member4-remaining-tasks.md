# Member 4 remaining work

Baseline inspected on 3 December 2026. The outbox worker milestone builds
on `c37fb8d` (merged PR #121). Member 4 owns ML, Dispute and shared platform
delivery. See the [delivery checklist](member4-checklist.md) for the detailed
historical requirements and evidence. The milestones below retain the required
scope from the [platform architecture](../architecture/member4-platform.md)
and [unified architecture](../architecture/unified-architecture.md).

## Dispute

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Week 1 · Durable internal core | Implemented with historical local verification. Flyway V1–V4, open case, start review, atomic history and events, replay storage, separate authorization callbacks, review authorization after lock wait, and summary reads. Candidate principal scope exists. | Retain the invariants in regression checks. Review stable scope derivation, HTTP keys, result retention, and recovery before live use. |
| P0 · Week 1 · Isolated outbox worker | Implemented and verified locally on 3 December 2026. The eight targeted tests passed, followed by 96 ordinary and 69 PostgreSQL regression tests. Runtime permissions and JAR packaging passed. Merged in [PR #127](https://github.com/isuru6106/GigzLK/pull/127) at `7251158c3cbd87d1a2f111012b545ba5d1066f5d`. | Hosted [build and smoke](https://github.com/isuru6106/GigzLK/actions/runs/47059365047/job/144090667187) and [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47059365000/job/144090667002) passed on `c83006587cca0247c8dae1b8c150dec1392ae030`. Live adapter and consumer policy remain pending. |
| P0 · Weeks 1–3 · Identity, policy and exposure | Blocked on Issue #98 and reviewed upstream contracts. Defaults deny unavailable authority. | Review service identity, audience/permissions, delegated session validity, assignment membership/state/revision, admin permission/MFA, and freshness/revocation races with Auth and assignment owners. Verify exact read/replay disclosure, participant/admin allowlists and action permissions. Enable HTTP only after contract and negative-path checks pass. |
| P0 · Weeks 2–3 · Remaining case lifecycle | Open, start-review and summary are implemented. V5 adds private storage and same-case checks for response requests and responses. V1–V5 applied on isolated PostgreSQL 17. All 74 persistence tests, 96 ordinary tests, runtime permission checks and JAR packaging passed. [PR #147](https://github.com/isuru6106/GigzLK/pull/147) merged at `864a013` after hosted [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47123103398/job/144312068642) and [service smoke](https://github.com/isuru6106/GigzLK/actions/runs/47123103448/job/144312068417) passed. Runtime access and response operations are still pending. [API proposal](../api/disputes-v1.md) lists remaining operations. | Review eligibility, deadlines, active-case uniqueness, vocabularies and transitions. Implement request response, respond, resolve, withdraw, close, list and permitted history with concurrent-version, replay and disclosure checks. Review reopen policy, pagination and field authorization with domain owners. |
| P0 · Weeks 2–3 · Financial coordination | Blocked by reviewed Payment contract. Only a proposal exists. | Member 3 owns financial authority and holds. Verify idempotent coordination, unknown-outcome reconciliation and independent payment-release authority. |
| P0 · Weeks 2–3 · Events and notifications | Internal event storage/tracking and worker exist. Live adapter, Notification delivery and production recovery remain blocked. | Review event vocabulary, wire schema, topic, broker permissions, retention, consumer deduplication and version-gap recovery. Test restart around acknowledgement, quarantine, replay and recipient privacy. |
| P1 · Week 3 · Evidence, UI and operations | Evidence upload disabled. Participant/Admin interactions and live Dispute deployment unverified. | Review storage, scanning, authorization and retention. Work with Member 1 on list, detail, history, action, conflict and unavailable flows. Verify database provisioning, recovery, monitoring and complete authorized workflow. |

## AI/ML

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Explainable matching | Implemented in FastAPI rules-v1. The tracked ML suite passed 531 tests locally on 3 December 2026, with historical CI evidence. | Preserve unknown versus explicit zero, warnings and explanations during integration. Score denotes suitability. The live caller and disclosure contract needs review. |
| P0 · Weeks 1–3 · Semantic search and recommendations | Synthetic pgvector, bidirectional assessment, visibility/revision checks, race tests, relevance reports, optional mismatch filters and frontend mocks implemented. Offline no-match reporting added. All 533 tracked ML tests passed locally. The offline v2 run returned results on 2 of 2 no-match queries for both methods. [PR #130](https://github.com/isuru6106/GigzLK/pull/130) merged at `129ac46`. Hosted [test/build](https://github.com/isuru6106/GigzLK/actions/runs/47065253321/job/144110483400) and [vector checks](https://github.com/isuru6106/GigzLK/actions/runs/47065253313/job/144110484174) passed. Offline score floors are available for controlled comparisons. All 537 tracked ML tests passed locally. In the offline v2 run, a 1.0 floor removed results for both no-match queries and all eight queries with judged matches for both methods. [PR #135](https://github.com/isuru6106/GigzLK/pull/135) merged at `2b1ab5c`. The hosted [ML build](https://github.com/isuru6106/GigzLK/actions/runs/47067570771/job/144118401623) and [vector database checks](https://github.com/isuru6106/GigzLK/actions/runs/47067570883/job/144118402146) passed on `87f2a9f`. Live API, ranking policy and ingestion blocked. | Review English/Sinhala judgments independently, add held-out/no-match cases, validate model license/resources and Linux lock, agree ranking, filters, abstention and budgets. Review live IDs, revisions, pagination and freshness. Verify live authorization and disclosure with source owners and Member 1. Member 3 coordinates emergency replacement, while Member 4 retrieves candidates subject to authoritative checks and acceptance. |
| P0 · Weeks 1–3 · Pay data and estimation | Survey import, private review, dataset preparation, policy export and offline received-pay baseline have historical evidence. Production target, independently reviewed data and live estimation blocked. | Resolve provenance, permissible use, categories, retention/deletion and pay-hours interpretation. Collect approved independent records. Separate advertised budget and received-pay labels. Evaluate grouped/time-held-out baselines and regression, subgroup error and range coverage. Define unsupported cases, uncertainty and serving contract before publisher/worker integration. |
| P1 · Weeks 2–3 · Model and source operations | Synthetic source updates and publication checks exist. Live ingestion, rebuild/switch, reconciliation and model operation remain unimplemented. | Test snapshots, duplicate/late events, authorized withdrawal and index recovery. Version inputs/models/contracts, validate point-in-time features, train against approved data and define quality gates, promotion, drift and rollback. |
| P1 · Weeks 2–3 · Handbook AI features | Job quality, structured drafting, sentiment/themes, fake reviews, fraud/risk signals, demand forecasting and admin model-quality reporting remain unimplemented. | Agree inputs and human-review boundaries. Build isolated baselines with labelled fixtures and documented limits. Validate sentiment by language, review/risk against reviewed labels, and forecasts against time-based baselines. Keep optional hiring-likelihood and churn in the architecture backlog. |

## Platform engineering

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Local runtime and CI | Shared Compose has PostgreSQL, Redis, Kafka and ML. Auth and Dispute have Dockerfiles. Auth/vector overlays and isolated Dispute/Gateway test stacks exist. Service and vector workflows are tracked. A shared Compose configuration check renders all base profiles with synthetic values and guards loopback-only host bindings. Three validator tests and the four-service render passed locally with Compose v5.4.0. [PR #138](https://github.com/isuru6106/GigzLK/pull/138) merged at `245573a` after its [hosted check](https://github.com/isuru6106/GigzLK/actions/runs/47069952538/job/144126504931) passed. Runtime smoke coverage adds fresh PostgreSQL, Redis and Kafka checks. Bash syntax, three validator tests and the updated Compose render passed locally. Local Docker engine returned HTTP 500. [PR #141](https://github.com/isuru6106/GigzLK/pull/141) merged at `663808f`; hosted [runtime smoke](https://github.com/isuru6106/GigzLK/actions/runs/47072602720/job/144135570684) and [ML test/build](https://github.com/isuru6106/GigzLK/actions/runs/47072602581/job/144135569346) passed. The report-only ML image scan merged in [PR #144](https://github.com/isuru6106/GigzLK/pull/144) at `b38b7e7`. Its hosted baseline reported 36 high and 2 critical OS findings plus 5 high Python package findings. The follow-up changes the ML image to Debian 13 to address the SQLite and zlib reports and adds an image startup smoke test. [PR #145](https://github.com/isuru6106/GigzLK/pull/145) merged at `b61e793`. The [hosted ML job](https://github.com/isuru6106/GigzLK/actions/runs/47117430388/job/144292064958) passed 537 tests, image smoke, and scan. The two targeted findings cleared and the report showed no critical findings, 54 high OS findings and 5 high Python findings. This follow-up upgrades the fixable OS package `libzstd1` and removes the build-time pip installer and its bundled libraries from the final image. [PR #146](https://github.com/isuru6106/GigzLK/pull/146) merged at `1229757`; hosted ML and vector checks passed on `e29e241`. The scan reported 53 high OS findings, zero high Python findings and zero critical findings. Dispute image scanning merged in [PR #159](https://github.com/isuru6106/GigzLK/pull/159) at `97d571f`. Hosted build, smoke, scan and persistence passed. The Dispute baseline reported zero high or critical Ubuntu or JAR findings. Auth CI now adds the same report-only scan, covering the third repository-built runtime image. | Inventory missing backend/frontend containers and hosted results. Verify clean startup, health, service permissions, Kafka/Redis failures and environment-based secrets. Add missing shared dependency, source and image scan gates and verify through hosted CI. |
| P0 · Weeks 2–3 · Auth, gateway and BFF | Gateway config/test fixtures and Auth contracts exist. Live cross-service acceptance pending. | Review login-attempt recovery and key/storage ownership. Verify approved JWKS and private routes, TLS, filtered headers, no-store, no automatic login retries, replay/permission failures, rotation and emergency recovery against real Auth with its owners. |
| P0 · Weeks 2–3 · Registry and deployment | Complete shared staging and final deployment unverified. | Prepare versioned registry publication and Kubernetes namespace, workload, ingress, config, secret, RBAC, policy, resources and probes. Validate manifests locally and test migrations, restore and rollback in approved staging. Provision and deploy only with user authorization. |
| P1 · Weeks 2–3 · Observability and final delivery | Service health foundations exist. The Dispute outbox worker now counts returned delivery and bookkeeping outcomes in the internal Micrometer registry. All 74 PostgreSQL integration tests and runtime permission checks passed locally. [PR #154](https://github.com/isuru6106/GigzLK/pull/154) merged at `14c6597` and both hosted checks passed. A read-only outbox snapshot counts unpublished states and returns the oldest unpublished timestamp. [PR #155](https://github.com/isuru6106/GigzLK/pull/155) merged at `b75dc1b` after hosted [persistence](https://github.com/isuru6106/GigzLK/actions/runs/47138051802/job/144365512665) and [service smoke](https://github.com/isuru6106/GigzLK/actions/runs/47138051787/job/144365513878) passed. The scale check exercises 6,000 and 60,000 synthetic events. Local PostgreSQL medians were 16.5 ms and 100.8 ms across seven calls per size. All 77 PostgreSQL tests and runtime permission checks passed. [PR #157](https://github.com/isuru6106/GigzLK/pull/157) merged at `48dc2e2` after both hosted checks passed. The concurrency check exercises a read while an uncommitted lease update holds the publication row lock. All 78 local persistence tests and permission checks passed. [PR #158](https://github.com/isuru6106/GigzLK/pull/158) merged at `c12f719` after both hosted checks passed. Exporter, Grafana, alerts and end-to-end delivery remain unverified. | Build dashboards and alerts for APIs, Auth, Payment, databases, Redis, Kafka, resources and ML. Test redaction, failure and load. Record verified demo, operational recovery, dataset/model docs, contribution evidence and viva material. |

## Delivery schedule through 23 December 2026

1. 3–9 December: Record the merged worker and evaluate offline no-match
   behavior. Prepare Issue #98 and ML data decisions for review. Inventory
   hosted CI and the remaining local runtime gaps.
2. 10–16 December: Advance internal Dispute lifecycle work where rules are
   reviewed. Prioritize the next independent ML or platform milestone when
   contracts or data are pending. Continue approved source and staging checks.
3. 17–23 December: Verify reviewed integrations, recovery and demo readiness.
   Record unaccepted requirements with their dependencies and owners.

Cross-member authorization decisions, independently reviewed ML data and
approved staging access affect the delivery date. All requirements remain
in scope above. Local tests, hosted CI, contract acceptance and live
integration remain separate evidence.

## Decisions to take to cross-member review

- Auth and assignment owners. Confirm which identity and session assertions
  bind the caller to an operation, how assignment revisions are checked,
  and how mutations and saved-result disclosure handle a revocation that
  races with a commit. Confirm admin MFA freshness and permission scope.
- Dispute and frontend owners. Approve the eligibility and response deadline
  rules, participant/admin field allowlists, and the conditions for withdrawal,
  closure and reopening. Decide how version conflicts are shown in each view.
- Member 3 and Notification owners. Confirm which Payment hold outcomes can
  be displayed and how pending or unknown results are reconciled. Establish
  who resolves recipients and what details can leave the Dispute boundary.
- Platform and event consumers. Agree topic access, delivery timeout, stable
  event-ID deduplication, per-case version gaps, retention and the operator
  action after repeated failures. Test recovery around broker acknowledgement.
- ML source and frontend owners. Agree the canonical identifiers, revisions,
  visibility checks and ranking/empty-result policy. Review what data can be
  collected and the separate user-facing pay targets before live serving.

## Session handover

[PR #184](https://github.com/isuru6106/GigzLK/pull/184) merged at `7d0a24d`.
The hosted Compose check verified that the conflicting PostgreSQL restore
rolled back and preserved the existing view. The
[PostgreSQL recovery rehearsal](../deployment/postgres-recovery.md) records
the reproducible local checks, evidence and staging prerequisites. Approved
staging access and a recovery target are pending.

[PR #186](https://github.com/isuru6106/GigzLK/pull/186) merged at `4bcf528`.
The next independent runtime check starts the packaged Dispute image with
the persistence profile and fresh PostgreSQL. It checks database-backed
readiness and confirms the Dispute API stays closed before the integration
and runtime-permission tests run. Staging access remains pending.

[PR #190](https://github.com/isuru6106/GigzLK/pull/190) through
[PR #193](https://github.com/isuru6106/GigzLK/pull/193) are merged. Their
combined hosted persistence check passed packaged startup, database outage
and recovery, liveness during the outage, and runtime restart with unchanged
Flyway history. The [Dispute recovery runbook](../deployment/dispute-runtime-recovery.md)
records reproduction, troubleshooting and remaining staging acceptance.

The deadline remains 23 December 2026. Wait for merge confirmation before
starting the next milestone.
