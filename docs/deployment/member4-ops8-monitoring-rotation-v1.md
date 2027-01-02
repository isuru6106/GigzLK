# ops-8 monitoring configuration, rotation and replay maintenance

Repo-side preparation only: **no live target, alert, secret rotation, nonce deletion
or runtime activation occurs**. Existing local monitoring/readiness manifests stay
unchanged; their `.invalid` receiver remains an intentional non-delivery fixture.
The new ops-8 renderer replaces that receiver and empty discovery patterns only in
an explicitly generated external deployment bundle. Never deploy old placeholder
files or interpret structural validation as live monitoring acceptance.

## Targets and external configuration

[ops8-targets.template.json](../../infrastructure/monitoring/ops8-targets.template.json)
defines nine required target identities: Learning, Auth, Marketplace, Nginx exporter,
PostgreSQL exporter, Redis exporter, Kafka exporter, ML worker and independent
expected-replica inventory exporter. Template entries reference environment names,
not real addresses/credentials. The existing `learning`, `peer-services`, `broker`,
`ml-worker` and `platform-inventory` job names and rule label semantics are preserved.

Member 3/4/operator steps before declaring any target reviewed:

1. Deploy reviewed exporters on private networks with least-privilege read-only
   credentials in mounted secret files, not Prometheus labels/URLs. PostgreSQL,
   Redis/Kafka and Nginx do **not** magically expose Prometheus metrics by naming
   their ordinary database/application port as a target. Use the exporter port.
2. Learning already has an observability baseline. Auth, Marketplace and ML named
   `/metrics` targets are **integration prerequisites**, not new endpoints in this
   PR. Confirm/implement approved exporters or bounded instrumentation first. Do
   not set review flags true for a missing endpoint, fabricated zero or fixture.
3. Provision an independent inventory exporter emitting approved
   `gigzlk_expected_replica_info{service,replica}=1` for every expected replica;
   deploy reviewed limit metrics required by existing platform alert expressions.
   Scrape-up alone does not prove metric families, purposes or limits exist.
4. Populate each `OPS8_*_TARGET` and matching `OPS8_*_METRICS_REVIEWED=true` through
   the approved non-secret operator config mechanism. Targets are private
   `hostname:port` or private IPv4:port, no URLs/userinfo/queries. Public DNS names
   cannot be proven private without a host review; the tool performs no DNS lookup.
   `.invalid`, placeholder/example/replacement hosts and public literal IPs refuse.
5. Provide `OPS8_ALERTMANAGER_TARGET` and `OPS8_PROMETHEUS_TARGET`, then
   `OPS8_ALERT_WEBHOOK_URL` for a reviewed HTTPS **relay**, and
   `OPS8_ALERT_TOKEN_FILE=/run/secrets/<approved-reference>`. The tool validates
   references but never opens token files. Configure verified TLS on the relay.

The exact variable names for all endpoints/review flags are in the template.
Every endpoint requires review; defaults do not invent an accepting target. For
multiple replicas, expand the reviewed template and tests before rollout; do not
collapse replicas into one up-series. Required static labels are `service` and
`replica`; raw user/account/source IDs, URLs, cookies and tokens are excluded.

From a reviewed checkout, with Python 3.11+ and an approved installed PyYAML version:

```sh
python3 -B infrastructure/monitoring/ops8.py render --directory /var/lib/gigzlk/ops8/new-reviewed-bundle
python3 -B infrastructure/monitoring/ops8.py validate --directory /var/lib/gigzlk/ops8/new-reviewed-bundle
```

The destination must be new and outside the checkout; missing review/env inputs
refuse. The renderer produces JSON-form YAML (`prometheus.yaml`, `alertmanager.yaml`,
Grafana provisioning datasource) and byte-for-byte copies of existing alert rules.
Prometheus/Alertmanager do **not** interpolate these arbitrary env references
themselves: render first, validate, then mount the resolved bundle read-only.
No `.env` loader, external connection or secret-value substitution is used.
Restrict directory ownership; validate and atomically promote the bundle through
the approved operator release process. Failed output is not deployment approval.

The checker parses YAML with duplicate-key rejection, rejects placeholders and
inline receiver credentials, checks exact labels/job assignment, rule paths and
unchanged rules/hold durations, and enforces HTTPS relay verification plus mounted
token references. It invokes `promtool check config` and `promtool check rules`
when installed, and `amtool check-config` when available; child output is captured
to avoid leaking config. Install these tools matching the deployed versions.
Without them, the report explicitly says **STRUCTURAL_CHECK_ONLY**: PromQL and
complete provider config syntax are not certified. That is not rollout acceptance.
No parser or rules test scrapes an endpoint or proves alert delivery.

HTTP scrape endpoints are for the separately approved private network only. This
increment does not create mTLS/bearer-protected metrics scraping. If the network
requires encrypted/authenticated scraping, stop and add reviewed TLS/file-reference
support and tests before deploying; do not expose these ports publicly.

## Grafana and alert acceptance without production spam

The generated datasource uses the existing `gigzlk-readiness` UID, so existing
dashboards can be mounted after validation. Neither charts nor alert expressions
create missing ML backlog/retry/denial/latency/saturation/purge metrics. Verify real
series and limits with the service owners; do not use `or vector(0)` to hide gaps.

`@gigzlk_alerts_bot` is a bot identity, **not an Alertmanager destination/chat ID**.
Provision its token only in the reviewed relay's secret store. Do not put a Telegram
`/bot<TOKEN>/sendMessage` URL, token, chat identifier or raw payload into Git,
Prometheus config or logs. Resolve the approved recipient chat with the bot owner;
this tooling neither contacts Telegram nor grants send authorization.

Safe manual acceptance plan (Member 3/4 and bot owner approval required):

1. Use an isolated Alertmanager/relay with a dedicated test chat, `environment=test`
   and a unique bounded test label. Production paging route remains unchanged/muted
   for that exact test, with an approved expiry; never silence unrelated alerts.
2. Test rules offline first (`promtool test rules` using existing fixture YAML).
   Check generated config with promtool/amtool, then verify private scrape-up,
   required metric families and expected-replica/missing-target behavior.
3. After explicit permission to send, inject **one** synthetic non-PII warning
   through the isolated test receiver, verify one notification and one resolution,
   and verify grouping/repeat suppression. Stop if duplicate sends occur. Do not
   run an unbounded fire loop, all-target shutdown or broad production alert test.
4. Record aggregate timestamps/status, bot-owner confirmation, route labels and
   rate-limit outcome under approved access. Remove the test alert and temporary
   silences/receivers; inspect production routes before claiming acceptance.

## Key and DB credential rotation: plan first, no secret manipulation

[ops8-maintenance.py](../../infrastructure/monitoring/ops8-maintenance.py) accepts
only non-secret metadata and outputs **PLAN_ONLY / executeAllowed=false**. It has
no API/DB connector, key generation, credential output, reload or delete mode.
The [rotation example](../../infrastructure/monitoring/ops8-rotation.example.json)
is proposed and intentionally refuses until owners approve the fields. Its 90-day
cadence/overlap numbers are illustrative, not an imposed production policy.

```sh
python3 -B infrastructure/monitoring/ops8-maintenance.py rotation-plan --plan /approved/rotation-metadata.json
```

The exact schema is the example. `kind` is `service-signing`, `jwt-secret` or
`database`. Require reviewed cadence, verifier/issuer rollover testing, retained
rollback and overlap >= maximum credential lifetime + clock skew. Schema values
are declarations, not verified approvals. Adopt incident-triggered emergency
rotation separately, documenting which old sessions/tokens must be revoked.

**Service signing / Auth access tokens:** current Auth keys are asymmetric, with
`AUTH_ASSERTION_KEYS_FILE`, `AUTH_ACCESS_SIGNING_KID`,
`AUTH_ACCESS_PRIVATE_KEY_FILE`, `AUTH_ACCESS_PUBLIC_KEY_FILE`,
`AUTH_ACCESS_VERIFICATION_KEYS_FILE` and `AUTH_ACCESS_TOKEN_ISSUER`. Distinct service
issuers/audiences/permissions remain separate. Publish the new public key/kid to
every receiving verifier first, retaining old verification keys. Test both key
versions, roll issuers to the new signer, observe longest token lifetime/skew plus
approved recovery/retention horizons, then remove old verification keys after
owner approval. Preserve original operation identities through uncertain responses.
The Auth README states assertion keys load at startup: **automatic reload is not
implemented**. Plan redundant rolling instances/load balancing or a maintenance
window; a single-instance restart is not zero downtime. Verify each node, not just
JWKS publication. Do not retire old keys based solely on a timer or this dry-run.

**JWT_SECRET:** no new HMAC secret/config is introduced here, and this variable
must not be mistaken for Auth's asymmetric signer. Inventory the actual consumer
before rotation. Zero-downtime symmetric rotation requires tested active+previous
verification support and a key/version selector; if absent, a safe overlap is
**blocked**, requiring code support or an approved session-revoking maintenance
window. Never replace one secret globally and call it zero downtime. Do not print
the current/new secret; transport only through secret-manager file references.

**Database credentials:** prefer a separately provisioned replacement LOGIN with
the same reviewed restricted per-service grants and no ownership/DDL/grant option.
Audit effective grants/default ACLs, configure the new secret version and roll
connection pools, verify new connections and denied writes, drain old sessions,
then disable/revoke the old LOGIN after the approved overlap. PostgreSQL password
replacement alone does not offer simultaneous old/new passwords for the same role.
Do not widen runtime access to `gigzlk_admin` or alter Member 2 nine-role defaults.
Coordinate Learning's existing lock-function EXECUTE grants through separate
reviewed provisioning, never by changing `005_read_locks.sql` during rotation.

## Replay/expired nonce cleanup: no blind TTL deletion

Auth's documented `ServiceAssertionReplay` rule is **strictly after
`expiresAt + 30 seconds` using PostgreSQL time**, with reliable clocks. It is not
a generic rule for admission/custody/payment/ML inbox/idempotency records. The
following optional dry-run metadata demonstrates count/batch eligibility only:

```json
{
  "schemaVersion": 1,
  "store": "ServiceAssertionReplay",
  "clockReliable": true,
  "retentionApproved": true,
  "dbNow": "<fresh UTC ISO timestamp supplied by the DB operator>",
  "candidateExpiries": ["<UTC expiry timestamp>"],
  "batchLimit": 100
}
```

```sh
python3 -B infrastructure/monitoring/ops8-maintenance.py replay-plan --plan /approved/replay-metadata.json
```

Placeholders intentionally fail. The helper rejects stale/unzoned timestamps,
unreviewed clocks/retention, unsupported stores and >1000-row plans; equality at
expiry+30 is **not** eligible. It uses a supplied DB timestamp, not an actual verified
DB query, and outputs counts only. Auth's production cleanup worker is still
**not implemented** by this helper. Do not feed production row IDs/tokens into it.

A real M2/M4 cleanup implementation needs owner-approved SQL with DB-time predicates,
bounded batches and lock/query budgets, metrics, rollback/restore fencing and tests
for replay on concurrent/expired operations. Delete only exact eligible replay rows;
never TRUNCATE or clear outstanding reservations, cancellation fences, retained
operation identities or inbox records. Track deletions/lag/error counts without
tokens, halt on clock uncertainty/restores, and verify used assertions remain
rejected. Historical restore of replay state requires independent authority review;
restoring old rows/keys is not permission to reuse a nonce.

## Repository verification and remaining host steps

```sh
python -B -m unittest discover -s infrastructure/monitoring -p 'test_ops8.py'
node --test infrastructure/monitoring/platform-readiness.test.cjs
promtool test rules infrastructure/monitoring/prometheus/alerts.test.yaml
promtool test rules infrastructure/monitoring/prometheus/platform-alerts.test.yaml
```

The first two are offline fixtures. Missing promtool/amtool must be reported,
not treated as syntax-certified PASS. Member 3/4 still own actual exporter rollout,
secret injection, private routing/TLS, live series and alert delivery verification,
rotation overlap/restart capacity, and receiving-owner approval for real replay
cleanup. All protected gates and existing local workflows remain unchanged.
