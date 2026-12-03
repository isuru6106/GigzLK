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
| P0 · Week 1 · Isolated outbox worker | Implemented and verified locally on 3 December 2026. The eight targeted tests passed, followed by 96 ordinary and 69 PostgreSQL regression tests. Runtime permissions and JAR packaging passed. Hosted CI pending. | Local checks covered separate delivery and database outcomes, retry identity, interruption, transaction isolation and expired leases. Next, record hosted results when the change enters review. Persistence CI uses the existing publication IT class. |
| P0 · Weeks 1–3 · Identity, policy and exposure | Blocked on Issue #98 and reviewed upstream contracts. Defaults deny unavailable authority. | Review service identity, audience/permissions, delegated session validity, assignment membership/state/revision, admin permission/MFA, and freshness/revocation races with Auth and assignment owners. Verify exact read/replay disclosure, participant/admin allowlists and action permissions. Enable HTTP only after contract and negative-path checks pass. |
| P0 · Weeks 2–3 · Remaining case lifecycle | Unimplemented beyond open, start-review and summary. [API proposal](../api/disputes-v1.md) lists remaining operations. | Review eligibility, deadlines, active-case uniqueness, vocabularies and transitions. Implement request response, respond, resolve, withdraw, close, list and permitted history with concurrent-version, replay and disclosure checks. Review reopen policy, pagination and field authorization with domain owners. |
| P0 · Weeks 2–4 · Financial coordination | Blocked by reviewed Payment contract. Only a proposal exists. | Member 3 owns financial authority and holds. Verify idempotent coordination, unknown-outcome reconciliation and independent payment-release authority. |
| P0 · Weeks 2–4 · Events and notifications | Internal event storage/tracking and worker exist. Live adapter, Notification delivery and production recovery remain blocked. | Review event vocabulary, wire schema, topic, broker permissions, retention, consumer deduplication and version-gap recovery. Test restart around acknowledgement, quarantine, replay and recipient privacy. |
| P1 · Weeks 3–4 · Evidence, UI and operations | Evidence upload disabled. Participant/Admin interactions and live Dispute deployment unverified. | Review storage, scanning, authorization and retention. Work with Member 1 on list, detail, history, action, conflict and unavailable flows. Verify database provisioning, recovery, monitoring and complete authorized workflow. |

## AI/ML

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Explainable matching | Implemented in FastAPI rules-v1. The tracked ML suite passed 531 tests locally on 3 December 2026, with historical CI evidence. | Preserve unknown versus explicit zero, warnings and explanations during integration. Score denotes suitability. The live caller and disclosure contract needs review. |
| P0 · Weeks 1–3 · Semantic search and recommendations | Synthetic pgvector, bidirectional assessment, visibility/revision checks, race tests, relevance reports, optional mismatch filters and frontend mocks implemented. Live API, ranking policy and ingestion blocked. | Review English/Sinhala judgments independently, add held-out/no-match cases, validate model license/resources and Linux lock, agree ranking, filters, abstention and budgets. Review live IDs, revisions, pagination and freshness. Verify live authorization and disclosure with source owners and Member 1. Member 3 coordinates emergency replacement, while Member 4 retrieves candidates subject to authoritative checks and acceptance. |
| P0 · Weeks 1–3 · Pay data and estimation | Survey import, private review, dataset preparation, policy export and offline received-pay baseline have historical evidence. Production target, independently reviewed data and live estimation blocked. | Resolve provenance, permissible use, categories, retention/deletion and pay-hours interpretation. Collect approved independent records. Separate advertised budget and received-pay labels. Evaluate grouped/time-held-out baselines and regression, subgroup error and range coverage. Define unsupported cases, uncertainty and serving contract before publisher/worker integration. |
| P1 · Weeks 2–4 · Model and source operations | Synthetic source updates and publication checks exist. Live ingestion, rebuild/switch, reconciliation and model operation remain unimplemented. | Test snapshots, duplicate/late events, authorized withdrawal and index recovery. Version inputs/models/contracts, validate point-in-time features, train against approved data and define quality gates, promotion, drift and rollback. |
| P1 · Weeks 2–4 · Handbook AI features | Job quality, structured drafting, sentiment/themes, fake reviews, fraud/risk signals, demand forecasting and admin model-quality reporting remain unimplemented. | Agree inputs and human-review boundaries. Build isolated baselines with labelled fixtures and documented limits. Validate sentiment by language, review/risk against reviewed labels, and forecasts against time-based baselines. Keep optional hiring-likelihood and churn in the architecture backlog. |

## Platform engineering

| Priority and target | Status and repository evidence | Next action and acceptance |
| --- | --- | --- |
| P0 · Weeks 1–2 · Local runtime and CI | Shared Compose has PostgreSQL, Redis, Kafka and ML. Auth and Dispute have Dockerfiles. Auth/vector overlays and isolated Dispute/Gateway test stacks exist. Service and vector workflows are tracked. | Inventory missing backend/frontend containers and hosted results. Verify clean startup, health, service permissions, Kafka/Redis failures and environment-based secrets. Add missing shared dependency, source and image scan gates and verify through hosted CI. |
| P0 · Weeks 2–3 · Auth, gateway and BFF | Gateway config/test fixtures and Auth contracts exist. Live cross-service acceptance pending. | Review login-attempt recovery and key/storage ownership. Verify approved JWKS and private routes, TLS, filtered headers, no-store, no automatic login retries, replay/permission failures, rotation and emergency recovery against real Auth with its owners. |
| P0 · Weeks 2–4 · Registry and deployment | Complete shared staging and final deployment unverified. | Prepare versioned registry publication and Kubernetes namespace, workload, ingress, config, secret, RBAC, policy, resources and probes. Validate manifests locally and test migrations, restore and rollback in approved staging. Provision and deploy only with user authorization. |
| P1 · Weeks 2–4 · Observability and final delivery | Service health foundations exist. Central metrics, Grafana, logging, alerts and end-to-end delivery unverified. | Build dashboards and alerts for APIs, Auth, Payment, databases, Redis, Kafka, resources and ML. Test redaction, failure and load. Record verified demo, operational recovery, dataset/model docs, contribution evidence and viva material. |

## Four-week schedule

1. Week 1: Finish the isolated worker and local checks. Request review material for Issue #98 and source/data contracts. Inventory hosted CI, Compose service coverage and evaluation gaps.
2. Week 2: Begin internal lifecycle work where rules are settled, source/index recovery and local staging configuration. Progress relevance, model reproducibility and data-quality work independently of live adapters.
3. Week 3: Integrate reviewed contracts, verify with domain owners, and test staging rollback and monitoring. Keep isolated ML and Dispute work moving while review or data access is pending.
4. Week 4: Run end-to-end acceptance for authorized integrations, failure recovery and demo readiness. Record unresolved scope and dependency owners for anything that cannot be accepted.

The critical path includes cross-member authorization decisions, adequate
reviewed ML data, and approved staging access. These dependencies can push live
acceptance beyond four weeks. Local tests, hosted CI, contract acceptance and
live integration are separate evidence. No current hosted run, production
validation or live acceptance was established in this inspection.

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

Review `git status` and the worker diff before continuing. Keep the unrelated
untracked ML evaluation report out of changes. Local worker verification
is complete. Progress offline relevance and local platform checks while
Issue #98 decisions are reviewed. No branch switch, staging, commit,
push or deployment is needed for local implementation.
