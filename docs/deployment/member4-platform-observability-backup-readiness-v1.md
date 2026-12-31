# Platform telemetry, alert delivery and backup readiness candidate

Opt-in configuration review only. No deployment, consumer, receiver or gate activation.
The existing Learning Compose/scrape/alerts stay unchanged. The new dashboard is
picked up only when the existing optional Grafana file provider runs; it shows NO
DATA until exporters and separate approved inventory actually exist. Blank is not
zero/healthy. No peer/ML/broker instrumentation is installed by this packet.

## Candidate telemetry contract (proposed, not existing service exports)

`infrastructure/monitoring/prometheus/platform-readiness.json` is a separate candidate,
not loaded by current Compose. It retains the Learning scrape and adds bounded
file-SD jobs peer-services, ml-worker, broker, platform-inventory. Operator-managed
`targets/<job>/*.json` files must contain private-network targets with stable service
and replica labels. Do not derive expected replicas from discovered/live targets.
No targets/addresses are fabricated here. Do not point jobs at unapproved business
APIs; agree private metrics endpoints and authentication/TLS with each service owner.
The candidate uses HTTP only on an isolated monitoring network; crossing a host/
trust boundary requires separate verified TLS/client authentication configuration.
Never publish Prometheus, Alertmanager, Grafana, DB or exporter ports publicly.

The independently managed inventory exporter must publish:

- gigzlk_expected_replica_info{service,replica}=1 for each approved expected replica.
- gigzlk_expected_service_info{service}=1 for each approved service.
- gigzlk_monitoring_policy_complete{service}=1 ONLY when all required telemetry and
  reviewed finite operating limits are present/current; otherwise zero or absent.
  This marker is an operational contract, not cryptographic authority or a grant.
- Per-service limits named in platform-alerts.json. No production threshold is
  invented by the candidate: backlog/rate/p95/saturation limits need owner review.
  Limits must be finite/nonnegative and capacity strictly positive. Independent
  inventory/exporter implementation and expiry/fencing remain follow-up work.

Proposed ML exports: gigzlk_ml_backlog_oldest_seconds, retries_total,
authority_denied_total, inference_seconds_bucket histogram, inflight, capacity,
purge_failures_total (all prefixed gigzlk_ml_). Broker proposal:
gigzlk_broker_backlog_oldest_seconds; peer proposal: gigzlk_peer_errors_total.
Map real exporter names only after owner review, not by claiming these already exist.
Use cumulative counters and seconds for durations. Aggregate labels: service,
replica and histogram le only as needed; no account, source IDs, text, token, cookie,
PII or raw URL labels. Relabel dropping is defense-in-depth, not a substitute for
producer hygiene. Bound service/replica cardinality and sample/body sizes.

ExpectedReplicaUnavailable uses independent inventory minus healthy up series;
it catches missing/down single replicas while peers survive. Inventory disappearance
has its own alert. Policy/required-metric gaps must lower the completeness marker;
missing thresholds NEVER silently authorize healthy/accepted operation. The new
2-minute candidate holds and alert-delivery grouping/repeat values are REVIEW
CANDIDATES, not approved production SLOs. Existing three Learning alerts are intact.
Any observed purge failure warrants recovery review; it grants no new analysis.

## Alert delivery and validation

`infrastructure/monitoring/alertmanager/readiness.json` has a deliberately unusable
HTTPS .invalid webhook, TLS verification and an externally mounted credentials file.
Never start it as real delivery. Reviewed private receiver, token mount/rotation,
network egress allowlist, grouping/repeat policy, ownership and recovery routing must
be approved in a separate deployment manifest. No Alertmanager service/network/port
is added to Compose. Prometheus candidate points to internal alertmanager:9093 only.
An image/digest-approved deployment must mount both candidate rules, targets and
secrets explicitly; changing files here activates nothing.

From repository root (local approved matching binaries):

    promtool check rules infrastructure/monitoring/prometheus/alerts.json infrastructure/monitoring/prometheus/platform-alerts.json
    promtool test rules infrastructure/monitoring/prometheus/alerts.test.yaml infrastructure/monitoring/prometheus/platform-alerts.test.yaml
    promtool check config infrastructure/monitoring/prometheus/platform-readiness.json
    amtool check-config infrastructure/monitoring/alertmanager/readiness.json
    node --test infrastructure/monitoring/platform-readiness.test.cjs infrastructure/postgres/backup-operational-readiness.test.cjs infrastructure/postgres/learning-drill.test.cjs infrastructure/docker/production-readiness.test.cjs

amtool needs a disposable test file mounted at /run/secrets/alert_receiver_token;
use a non-secret synthetic token for offline validation. Validation containers must
use --network none, --read-only, --tmpfs /tmp:rw,noexec,nosuid,size=64m,
--cap-drop ALL, no-new-privileges and read-only mounts.
No live alert server, external receiver or public listener is needed for these tests.
After approval, a separate controlled delivery drill must demonstrate FIRING and
RESOLVED receipt, receiver retry/outage/duplicate handling, routing isolation,
redacted content, expired/invalid TLS/token denial and on-call acknowledgement.
Offline rules/amtool validation is NOT delivery interoperability evidence.

## Backup operational readiness (declarations, not verified approval)

The existing disposable backup drill retains default behavior. New offline mode:

    node infrastructure/postgres/drill-learning-backup-restore.cjs --check-readiness infrastructure/postgres/backup-readiness.example.json

The committed example intentionally returns BLOCKED/exit2. Put a reviewed NON-SECRET
policy outside Git; use its exact path with --check-readiness. Schema is explicit in
the example: owner-approved retention days, RPO/RTO seconds, encrypted off-host copy,
key rotation/recovery access, schedule/failure-alert evidence, measured drill RPO/RTO,
integrity proof, fresh UTC drill timestamp and independent authority-recovery proof.
Hash evidence into evidenceSha256/reconciliationEvidenceSha256; attach real signed
owner approvals separately. PASS/exit0 validates declaration consistency ONLY, not
artifact integrity, external approval authenticity, actual encryption or cloud state.
No credentials, backup URLs, key material or private data belong in this file.
Malformed/missing/oversized input and unknown top-level fields fail closed with
fixed output; no raw paths or provider errors are printed. No DB/cloud is contacted.

Before operational acceptance: schedule encrypted off-host/immutable backups in a
separate failure/security boundary; approve access separation, retention/deletion,
key custody/rotation and decrypt recovery; monitor job freshness/failure/capacity;
measure real recovery point and elapsed recovery time against agreed objectives.
Run the existing controlled disposable drill separately:

    node infrastructure/postgres/drill-learning-backup-restore.cjs --dry-run
    node infrastructure/postgres/drill-learning-backup-restore.cjs --engine native

Use installed PostgreSQL 17 or the helper's explicit Docker engine. That drill uses
only owned disposable resources, migrations 001-004 then unchanged 005_read_locks.sql,
pg_dump/pg_restore and integrity/privilege checks. No shared target is accepted.
See member4-learning-backup-restore-drill-v1.md and the independent-control runbook.
Application backups must NOT restore their own freshness approval. Recover independent
rollback-resistant control separately; missing/stale/revoked/mismatched authority
denies. Reconcile original operations before separately approved reopening.
Real retention, off-host restore, legal deletion, RPO/RTO and authority recovery
remain joint operator/security/data-owner decisions, not completed by local fixtures.

Rollback/cleanup: candidate files are not wired; revert their separate deployment
mounts/manifest if later approved. Never use down -v against existing deployments.
Delete only ownership-verified disposable resources and task-generated files. No
production backups, volumes, routes or privileges are changed by this packet.
Azure checklist: [azure-vps-readiness-checklist-v1.md](azure-vps-readiness-checklist-v1.md).
Protected gates, denied Crew transport, Admin endpoints and service code stay unchanged.

## Verification evidence for this candidate

Offline Prometheus 3.5.1 validation found 3 unchanged Learning rules and 11 candidate
platform rules; six existing and 14 new alert scenarios passed. Alertmanager 0.28.1
amtool accepted the locked config with only a disposable synthetic token mount.
These are validation-tool versions, not production image/digest approvals. Config
checks warn that file-SD inventories are not provisioned, as intended.

The 32 combined Node policy/safety checks, syntax checks and JSON/YAML parsing pass.
The actual native PostgreSQL 17 disposable backup drill passes ordered migrations,
restricted-role denials, dump/restore and restored integrity/ACL checks, then cleans
its owned cluster. No off-host copy, real encryption/key recovery, external alert
delivery, cloud provisioning or production activation was performed or approved.
