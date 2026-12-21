# Phase 4 container and observability readiness candidate

Base: f08b7e7 (merged Learning foundation #366?#369). This is the deployment
roadmap's Phase 4, not the independently numbered ML research Phase 4.
No production environment, grants, public DNS or accepting routes are approved.

## Scope and exact boundaries

The standalone infrastructure/docker/compose.production-readiness.yaml is a new
candidate, never an override of gigzlk-local or the existing local HTTPS gateway.
It contains PostgreSQL/pgvector, Redis, existing Auth runtime, new Learning runtime,
TLS ingress and optional Prometheus/Grafana. No Kafka broker, accepting BFF, ML
consumer, Crew, payment transport or other business service is started here.
Copying the local plaintext Kafka setup into production would be unsafe; broker
TLS, identities, ACLs, topics and replay decisions require their own review.

All services have explicit non-root identities, read-only root filesystems,
cap_drop ALL, no-new-privileges, PID/CPU/memory limits, restart and health policies,
rotated Docker logs, and only bounded writable temporary paths/data volumes.
Limits and alert thresholds are experimental candidates, not measured production
capacity, approved SLOs or aggregate cluster budgets. PostgreSQL and Redis volumes
must be encrypted, monitored and separately backed up by the operator.

Only ingress publishes a host port. It defaults to loopback 127.0.0.1:18445, separate
from 18444/3000 and existing development containers. Auth, Learning, database,
Redis, Prometheus and Grafana have no host ports. Data and observability networks
are internal; ingress is on an independent edge network and has NO upstream.

| Surface | Candidate behavior |
| --- | --- |
| TLS GET /health | 200 process-only health |
| TLS /ready | 503 NOT_ACTIVATED, intentionally locked |
| TLS /api/* | 503 AUTH_UNAVAILABLE / recovery PENDING, no proxying |
| TLS /internal/*, JWKS, metrics and all other paths | 404, no forwarding |
| Ingress private 8080 | GET /health only, never published |

TLS uses mounted certificate/key files, TLS1.2/1.3 and no session tickets. No
production certificate/private key is supplied. The smoke uses a temporary CA
certificate with explicit hostname verification; it never disables TLS checking.
Before cutover review the real domain/SNI allowlist, TLS chain/renewal, exact
BFF-only routes, CSRF/Origin/cookie/Upgrade rules and nested deadlines. There is
no production business allowlist to unlock by changing an environment boolean.

Learning's reviewed accepting composition deliberately rejects NODE_ENV=production.
No production accepting profile/BFF image is supplied by this PR. A subsequent
reviewed contract/code milestone must establish those boundaries; never reuse a
LOCAL_REVIEWED_V1/non-production profile to bypass them. Private Auth transport must
also meet the existing client's HTTPS requirements before any producer is bound;
no production loopback/HTTP exception is approved.

## Images, secrets and runtime identity

Learning's new Dockerfile follows Auth's existing multi-stage Node24 slim and
USER node convention. Locked npm installation, no dev packages/compiler/npm in
the final stage, no build secrets, no application migrations at startup. Its
Docker ignore excludes env/key material. Existing Auth/other Dockerfiles are not
modified. Build/publish reviewed images separately; deployment Compose accepts
prebuilt images rather than building a digest-qualified tag. Pass a reviewed
Node digest explicitly via docker build --build-arg NODE_IMAGE for Learning; the
Dockerfile tag default is for disposable builds, not production provenance.

The ignored-file-shaped .env.production-readiness.example contains placeholders
only. Keep the actual environment manifest, credentials and key material OUTSIDE
Git. Never copy secrets into a Docker build context. Required external file keys:

- POSTGRES_ADMIN_PASSWORD_FILE, REDIS_PASSWORD_FILE, GRAFANA_ADMIN_PASSWORD_FILE
  and GRAFANA_SECRET_KEY_FILE (independent persistent Grafana encryption key).
- AUTH_RUNTIME_DATABASE_URL_FILE and LEARNING_RUNTIME_DATABASE_URL_FILE: distinct
  restricted runtime credentials, never migration/table owners.
- AUTH_ASSERTION_KEYS_FILE: public issuer/subject/audience/kid verification entries.
- TLS_CERTIFICATE_FILE and TLS_PRIVATE_KEY_FILE.

Every service mounts only its required files. Host file-backed Compose secrets
are not an encrypted managed secret store; uid/gid/mode remapping is not portable.
The operator must verify Linux file ownership/ACLs permit only the intended
container UID and authorized host operators (node1000, ingress101), or use reviewed
managed mounts. Do not make the host secrets directory world-readable to solve
permission errors. Compose grants no runtime provisioning or revocation authority.

Auth's scoped Learning issuer remains urn:gigzlk:local:service:learning with
verification audience urn:gigzlk:local:auth; these local review identities do not
constitute production registration. The public manifest must independently bind
issuer, subject, audience and kid. Session-check facts grant no Learning action.
Auth access signing remains Auth-owned: existing AUTH_ACCESS_PRIVATE_KEY_FILE,
AUTH_ACCESS_PUBLIC_KEY_FILE, AUTH_ACCESS_SIGNING_KID and AUTH_ACCESS_TOKEN_ISSUER
need separately reviewed mounted custody/rotation before accepting auth is added.
No private signing key or Learning accepting-provider env loader is added here.

Required image variables are POSTGRES_IMAGE, REDIS_IMAGE, AUTH_IMAGE,
LEARNING_IMAGE, NGINX_IMAGE, PROMETHEUS_IMAGE and GRAFANA_IMAGE. Use reviewed
repository@sha256:64hex references. Placeholder strings are deliberately unusable.
The policy validator rejects mutable tags, non-ingress publication, missing
hardening and changed fail-closed selectors:

    docker compose --env-file <external-manifest> -f infrastructure/docker/compose.production-readiness.yaml --profile observability config --format json | node infrastructure/docker/validate-production-readiness.cjs

Do not print/store resolved configuration in shared logs: it includes private
secret file locations. Change no bind address, production route or runtime gate
until explicit environment approval. Resource limits need representative load.

## Ordered administrative rollout (not automatic startup)

1. Verify isolated target/database identities, secret mounts, approved immutable
   images and backup/restore drill. Start PostgreSQL/Redis only; never point this
   candidate or the smoke at existing production/shared volumes.
2. A separately authorized migration operator creates the dedicated gigzlk_auth
   and gigzlk_learning databases. Apply all services/auth/prisma/migrations with
   the existing Auth build-stage Prisma migration tool and the OWNER connection,
   not the runtime URL. Review Member2's complete restricted-role privilege matrix
   and grant registration independently. The smoke's Auth SELECT Account grant
   proves health only, not login/session/reset writer acceptance.
3. In the Learning schema apply services/learning/migrations/001_catalog.sql,
   002_progress.sql, 003_assessments.sql, 004_badges_media.sql in order. Applied
   migrations remain immutable; record rollout checksums and approved rollback.
4. Independently provision gigzlk_learning_read_runtime LOGIN without memberships
   and with private credentials, then apply 005_read_locks.sql administratively.
   Its NOLOGIN/NOINHERIT owner receives only the exact SELECT/UPDATE columns needed
   for lock-only functions. Runtime retains SELECT and exact EXECUTE, no DML/DDL.
   Fixed search_path/static UUID SQL, PUBLIC denial and final ACL validation remain
   unchanged. Unexpected existing owner/default grants abort; never blindly repair.
   See member4-learning-read-host-v1.md for complete function/role boundaries.
5. Audit effective ownership, DML/DDL, memberships, default ACLs and function ACLs
   using the restricted LOGIN. Apply owner changes during a reviewed maintenance
   window: grants/role/function DDL take catalog locks; use operator-set timeouts,
   drain/reconcile work and verify no old pools or unconfirmed operations survive.
6. Start Auth/Learning only with runtime files and OFF gates; then ingress and
   optional observability. service_healthy orders startup but does not restart
   dependents on later failure, prove migrations correct or authorize activation.

Administrative tooling must join the private network through a reviewed operator
path; PostgreSQL stays unpublished. Never reuse owner credentials in runtime,
reset a database, delete existing volumes or run migrations implicitly on start.
The existing Member2 nine-role/local bootstrap scripts are untouched.

## Health, logs and monitoring semantics

Auth keeps GET /health/live and /health/ready (existing Account schema query).
Learning adds exact GET /health, /ready and /metrics on its private listener.
Learning ready checks SELECT1, coalesces probes and bounds response waiting to1.5s;
connection/server timeouts still independently bound underlying work. A timed-out
probe does not establish cancellation/settlement. Ready means dependency reachable,
not schema/privilege completeness, accepting authority, model accuracy or E2E.
The existing startup role audit is still required for an explicitly supplied host.

Learning emits JSON completion records with fresh random requestId, fixed route
category, allowlisted method, status, duration and closed error-code labels. No
raw URL/query/address/header/body, cookie/token, learner/assignment ID or exception
text is logged. Browser X-Request-ID is ignored. Ingress generates its own IDs and
logs only fixed route/method categories; approved cross-service trace propagation
is a separate trust decision. Existing peer startup/framework logging is not
represented as fully standardized or redacted by this PR.

Prometheus scrapes Learning's private metrics: aggregate latency histogram,
status/error-code request counters and the actual runtime pool total/idle/waiting
counts (configured max5). Latency is aggregate including health probes, not a
business-only SLO. Pool utilization is (total minus idle) divided by max. Auth-unavailable tags are internal only: the browser's
existing error projection stays unchanged. The Grafana dashboard contains request
rate, p95,5xx, pool utilization/waiting and observed AUTH_UNAVAILABLE rate. No raw
identifiers are metric labels. No absent sample is forced to zero. Alerts cover
scrape failure, pool waiting and observed Auth-unavailable errors; thresholds need
measurement and owner acceptance. Prometheus/Grafana have no public ports or
anonymous Grafana access. Review operator access via a private authenticated path.

This first baseline instruments Learning only. Ingress access logs are structured,
but no ingress/Auth/BFF metrics exporter is invented. Peer-service pool metrics,
BFF auth503 spikes, full tracing and production alert delivery require follow-up
owner wiring and real traffic validation. A healthy empty dashboard is not proof
those sources are monitored. Grafana/Prometheus version/digest approval and disk
quotas are operator prerequisites; no public admin UI is exposed.

## Verification and explicit limits

Commands:

    node --test infrastructure/docker/production-readiness.test.cjs
    node --check infrastructure/docker/smoke-production-readiness.cjs
    npm --prefix services/learning test
    npm --prefix services/learning run typecheck
    npm --prefix services/learning run lint
    node infrastructure/docker/smoke-production-readiness.cjs

The smoke builds Learning/current Auth images by default, creates unique project,
volumes, networks, local TLS and secrets under the OS temp directory, runs actual
migrations and restricted Learning audit, checks non-root/read-only startup,
TLS/internal/business denial, Prometheus config/rules/live scrape and Grafana health.
It targets only owned resources and removes them and owned image tags on exit.
Its disposable image tags are test inputs, never approved production digests.
No shared gigzlk-local resources or port3000 are used.

If an existing registry outage prevents current Auth builds, explicitly setting
SMOKE_CACHED_AUTH_IMAGE and SMOKE_CACHED_AUTH_MIGRATOR_IMAGE permits a LABELLED
cached fixture run, with current migration files mounted read-only. This is not
a production fallback, successful current Auth build or latest-Auth acceptance.
Never use it to bypass a failed production image approval. Explicit
SMOKE_SKIP_MONITORING=1 runs core containers only and reports monitoring runtime
as NOT RUN; it must never be described as a complete observability smoke.

Observed: Learning129/129, manifest/policy5/5, Learning build/typecheck/lint,
Node syntax, Docker BuildKit checks for Learning/Auth (zero warnings) and
whitespace checks passed. The core cached-Auth fixture passes
five healthchecks, current Auth/Learning migrations, non-root/read-only checks,
restricted Learning audit/direct UPDATE denial and verified TLS/private-route
checks. Current Auth image build failed with npm registry ECONNRESET (confbox
fetch); full Prometheus/Grafana startup failed with Docker registry download
response-header timeout. Monitoring JSON/schema-shape tests pass, but promtool,
live scrape/dashboard runtime are NOT verified. No successful live cutover,
backup restore, production capacity or team activation is claimed.

## Pre-activation decisions (all unchecked)

- [ ] Member1/2/4 review actual BFF delegation/custody and receiving registration.
- [ ] Independently current local freshness/revocation and protected restore source;
      restored application data cannot authorize its own activation.
- [ ] Named provisioning/revocation/key-custody and migration operators; reviewed
      restricted database grants and effective ACL evidence on target environment.
- [ ] Fresh images built successfully, pinned digests, dependency/image review and
      verification of secret mount permissions, dual-key rotation and TLS renewal.
- [ ] Backup/restore drill, fencing and uncertain-outcome reconciliation evidence.
- [ ] Representative budgets, replica/cluster capacity, nested ingress/application/
      dependency deadlines, settlement margins and storage limits agreed.
- [ ] Peer telemetry, alert recipients/routing and retention/redaction acceptance.
- [ ] Explicit domain/route/environment deployment and production cutover approval.

DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false, core/production
selectors, Learning default authority/storage denial, Crew dispatch, Marketplace
metadata flags and all existing DB/Auth privileges remain unchanged. Container
health and a merged Compose file do not satisfy any unchecked approval above.
