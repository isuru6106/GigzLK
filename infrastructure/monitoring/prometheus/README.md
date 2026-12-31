# Learning alert verification

From the repository root, with `promtool` matching the reviewed Prometheus image:

```powershell
promtool check rules infrastructure/monitoring/prometheus/alerts.json
promtool test rules infrastructure/monitoring/prometheus/alerts.test.yaml
node --test infrastructure/docker/production-readiness.test.cjs
```

Alternatively, use an approved local image containing `/bin/promtool`. Set
`$prometheusImage` to its exact image ID or reviewed digest; this runs no server,
publishes no ports and mounts the rule directory read-only:

```powershell
$rules = (Resolve-Path infrastructure/monitoring/prometheus).Path
docker run --rm --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=$rules,target=/rules,readonly" --workdir /rules --entrypoint /bin/promtool $prometheusImage check rules alerts.json
docker run --rm --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=$rules,target=/rules,readonly" --workdir /rules --entrypoint /bin/promtool $prometheusImage test rules alerts.test.yaml
```

The six offline scenarios cover healthy, down, absent, disappeared/recovered
targets, Auth-error rate recovery and pool-wait recovery. Tests use a one-minute
evaluation interval to make the existing two-minute holds explicit. Runtime
scrape/evaluation intervals and all thresholds, labels and annotations remain
unchanged. Auth recovery waits for the existing five-minute rate window to drain.

`LearningScrapeUnavailable` detects a failed scrape or the complete absence of
the Learning `up` series. Absence produces a job-level alert without an instance
label. A missing replica while another Learning target remains present is not
detected by `absent`; expected replica inventory needs separate owner review.

Scope is Learning only. These tests do not verify live scraping, provider
readiness, alert delivery, peer-service metrics or production SLOs. Existing
deployment/activation approvals remain required. No runtime gate is enabled.

## Separate platform candidate

Peer/ML/broker inventory, proposed metrics, alert delivery and backup operational
checks live in the optional platform candidate; the current Learning-only config
is unchanged. See [platform readiness runbook](../../../docs/deployment/member4-platform-observability-backup-readiness-v1.md).
