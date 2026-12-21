<a id="runtime-and-hosted-ci-inventory"></a>
# Current Member 4 runtime inventory — reconciled through #363

Baseline `22ac497d14a52e2bbb3f0f913d087704364e7d6e`, reviewed 21 December 2026.
[Canonical local E2E evidence](phase-delivery-checklist.md#phase3-local-e2e): owner-supplied
17-stage PASS completed 2026-12-20T22:33:23.024Z; no rerun in this docs PR.

| Component | Current evidence | Remaining boundary |
| --- | --- | --- |
| Gateway/HTTPS | infrastructure/gateway/compose.business-https-local.yaml and nginx.business-https-local.conf; #337/#341/#344/#348/#360. | Optional localhost:18444; prebuilt Next in final run, no HMR acceptance or VPS/DNS/public TLS deployment. |
| PostgreSQL | infrastructure/postgres/local-e2e-login-roles.sql; #352/#356/#360. | Nine restricted local LOGINs; no production provisioning or owner-role runtime fallback. |
| Auth/BFF | services/auth/src/phase3/ and apps/marketplace/server/auth/; #350/#351/#354/#355/#357/#359/#362/#363. | Explicit local opt-ins, durable custody/receipts and current authority; production/default activation denied. |
| Notification/Chat | services/notification/src/email-verification/ and services/chat/src/; #349/#353/#358/#361. | Mailpit/native-session chain in supplied PASS; relay false and business dispatch/production delivery separate. |
| Contract | Real lookup and Chat open in supplied run. | Accepted assignment operator-seeded; full acceptance lifecycle not exercised. |
| ML/pgvector | #311/#325/#327 durable intake, replay/tombstone, model/vector and image/CI foundations retained. | No new ML activation/data-quality claim. DOMAIN_ATTACHMENT_READY=False; source/consent, Kafka registrations/ACLs, worker assets and budgets remain open. |
| Learning/Crew/Dispute | #308/#321/#325 internal/HTTP/read-input foundations retained. | Local Auth acceptance does not install M4 domain action/disclosure/Admin/MFA, storage, assignment or Payment/Notification adapters. Learning/Crew still have no tracked dedicated Dockerfiles. |
| Production | Development Compose/CI remain implemented. | VPS/domain, docker-compose.prod.yml, production TLS/secrets/restore, measured capacity and Prometheus/Grafana dashboards/alerts remain unchecked. |

- [x] Record local readiness and supplied native-service E2E acceptance.
- [ ] Verify HMR and full assignment lifecycle separately.
- [ ] Approve and verify production deployment independently.
- [ ] Deliver authorized recommendations and Learning/Crew UI with Member 1.
- [ ] Approve ML source/consent/data and consumer/outbox activation separately.

CHAT_REDACTION_RELAY_ENABLED=false and 503 JOB_FILTER_NOT_AVAILABLE remain
intentional; successful denial is not populated metadata support. Project Phase 4
UI/observability differs from ML Phase 4 Explainability; see the phase checklist.

## Historical inventory — through #327 (not the current closure record)

## Current Member 4 / shared foundation inventory — through #327

Reviewed against `origin/main` `eab3452e8012ecad09129cc91974a4db00e61957`
on 13 December 2026. This tracking-only update inspects repository paths and
records prior verification; no Docker command, service, test or scan was run.
The 4 December snapshot below is historical, including its old packaging gaps
and vulnerability reports; it is not a current scan or deployment assessment.

| Component | Current repository evidence | Delivery status |
| --- | --- | --- |
| ML | [Dockerfile](../../ml-service/Dockerfile), [ML workflow](../../.github/workflows/ml-service.yml), [vector workflow](../../.github/workflows/vector-checks.yml) | Image and vector CI foundations complete; #327 recorded real non-root live/ready HTTP 200 smoke with no external network. Production worker packaging/activation remains separate. |
| Learning / Crew Dispatch | [Learning](../../services/learning/package.json), [Crew](../../services/crew-dispatch/package.json), [Node/PostgreSQL workflow](../../.github/workflows/learning-crew-dispatch.yml) | Backend build/persistence/CI foundations and bounded preflight signing complete (#308/#325). Neither service has a tracked dedicated Dockerfile; production packaging and UI remain unchecked. |
| Dispute | [Dockerfile](../../services/dispute/Dockerfile), [service workflow](../../.github/workflows/dispute-service.yml), [persistence workflow](../../.github/workflows/dispute-persistence.yml) | Internal lifecycle/HTTP and isolated persistence foundations complete; accepting identity/admin/disclosure and Payment/Notification coordination remain separate. |
| Shared development dependencies | [Compose](../../infrastructure/docker/compose.yaml), [vector overlay](../../infrastructure/docker/compose.vector-dev.yaml), [local Compose workflow](../../.github/workflows/local-compose.yml) | PostgreSQL/Redis/Kafka development/test setup complete for recorded scope; isolated pgvector/Kafka durable replay verified. No healthy shared runtime or production deployment is inferred. |
| Peer packaging (inventory only) | Tracked Dockerfiles now exist under `services/user`, `marketplace`, `contract`, `payment`, `chat`, `notification` and `operations`, alongside Auth. Frontend package manifests exist under `apps/marketplace` and `apps/admin`. | Supersedes the historical absent-file statements below; does not approve peer runtime permissions or claim a production frontend image/deployment. |

- [x] Development/test CI and Docker foundations for the recorded scope.
- [x] #327 non-root ML runtime health smoke and real Payment Kafka outbox follow-up.
- [ ] Ubuntu VPS/domain, `docker-compose.prod.yml`, Nginx/SSL and joint deployment acceptance.
- [ ] Reviewed production `CORE_SPINE_RUNTIME_PROFILE` and outbox gate unlocks.
- [ ] AI matching/recommendation and Learning/Crew UI delivery.
- [ ] Prometheus/Grafana production dashboards and alerts.

No production Compose file, accepting authority, live consumer or production
outbox is enabled by this inventory. See the [phase checklist](phase-delivery-checklist.md)
for evidence attribution and all unchecked Phase 3/4 prerequisites.

## Historical snapshot — 4 December 2026

Snapshot reviewed on 4 December 2026 at main commit `368004e`.
The linked results are the latest completed main runs observed during review.
Path filters mean that the runs cover different commits.

| Component | Runtime packaging and local entry point | Latest completed main CI |
| --- | --- | --- |
| Auth | Repository runtime image. The Auth Compose overlay adds separately selected service and migration profiles. CI builds and scans the runtime image and checks that it runs Node without npm. | [Passed at 101d7e2](https://github.com/isuru6106/GigzLK/actions/runs/47279548256) |
| Dispute | Repository runtime image. The separate persistence Compose file supplies a test database. CI builds, smoke-tests and scans the service image. | [Image job passed at 97d571f](https://github.com/isuru6106/GigzLK/actions/runs/47270302445) and [persistence passed at 97d571f](https://github.com/isuru6106/GigzLK/actions/runs/47270302458) |
| ML | Repository runtime image, enabled in the shared Compose ML profile. CI tests, builds, starts and scans it. The separate vector workflow checks an isolated synthetic database. | [ML passed at 1229757](https://github.com/isuru6106/GigzLK/actions/runs/47120208524) and [vector checks passed at 1229757](https://github.com/isuru6106/GigzLK/actions/runs/47120208679) |
| Shared dependencies | Shared Compose pulls PostgreSQL, Redis and Kafka images. Hosted CI checks profile rendering, loopback bindings, and database, cache and broker smoke behavior. | [Passed at 663808f](https://github.com/isuru6106/GigzLK/actions/runs/47073152103) |
| Gateway | Isolated Compose uses NGINX and mocked Auth with temporary development certificates. | [Boundary checks passed at cb51895](https://github.com/isuru6106/GigzLK/actions/runs/44485423889) |
| Operations | Maven build and tests. No repository Dockerfile. | [Passed at 368004e](https://github.com/isuru6106/GigzLK/actions/runs/47285175541) |
| Payment | Node build, tests, database and outbox checks, and a runtime dependency audit. No repository Dockerfile. | [Passed at 4e8aba0](https://github.com/isuru6106/GigzLK/actions/runs/45200052390) |
| Notification | Node build, tests, database checks, and a runtime dependency audit. No repository Dockerfile. | [Passed at 356cf8b](https://github.com/isuru6106/GigzLK/actions/runs/46414543978) |

See the [shared Compose file](../../infrastructure/docker/compose.yaml),
[Auth overlay](../../infrastructure/docker/compose.auth.yaml), and
[tracked workflows](../../.github/workflows) for the current definitions.
This repository has no tracked frontend package manifest or image; frontend
packaging needs evidence from its owner.

The newer [Auth PR scan for b7697db](https://github.com/isuru6106/GigzLK/actions/runs/47284425116/job/144877565832)
confirmed that the multer finding cleared. One high Node finding remains
because stable Prisma config 7.10.1 pins effect 3.20.0.
The scan reported 24 high and one critical OS findings.
[Prisma tracks the dependency update upstream](https://github.com/prisma/orm/issues/31125).

## Historical next-verification list (4 December snapshot)

- [Auth startup smoke](https://github.com/isuru6106/GigzLK/pull/167) verified
  liveness and the readiness transition after migration. The recovery follow-up
  checks liveness and readiness while the same disposable PostgreSQL container
  is stopped and after it restarts. Gateway-to-Auth coverage remains separate.
- Agree packaging and smoke-test ownership for Operations, Payment,
  Notification and the frontend. Confirm the shared dependency image
  maintenance policy and any scan requirements.
- Collect live Gateway-to-Auth, cross-service startup, recovery and deployment
  evidence in the approved environment. The workflows above used host tests,
  isolated containers or mocked dependencies as listed.
