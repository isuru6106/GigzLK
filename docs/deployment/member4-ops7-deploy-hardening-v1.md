# ops-7 readiness release contract

This is a **deny-only readiness candidate**, not a complete production application
or activation approval. Local Compose files are unchanged. No live migration,
bootstrap, deployment or credential inspection is part of this change.

## GitHub controls that administrators must configure

- Create Environment `production-ops-7`: required independent reviewers, prevent
  self-review, restrict deployment branches to protected `main`, disable approval
  bypass as organization policy permits. Workflow YAML cannot enforce reviewer
  settings by itself. Do not dispatch until these settings are verified.
- Use a dedicated restricted runner labelled `gigzlk-ops-7` (Linux/x64); do not run
  untrusted PR jobs there. Docker access is privileged; protect the runner group
  and workflow changes with branch protection/CODEOWNERS review. This workflow
  does not connect to the old SSH deployment or read GitHub SSH secrets.
- Manual dispatch only on main. The `validate` job must pass before deployment;
  it tests the readiness policy and rollback controller, not every service's test
  suite. Require all relevant service CI on the approved commit before dispatch.
  GitHub concurrency queues deployments without cancelling an in-progress release;
  a host flock also prevents overlapping manual script executions.

## Pre-staged immutable release requirement

An independently authorized operator stages a clean, read-only checkout of the
approved full SHA at `/srv/gigzlk/ops-7/releases/<SHA>`. The operator verifies that
the workflow and staged script/manifest correspond exactly to that reviewed commit.
Do not let the deployment runner modify release directories or external config.
The runner needs Python 3, Node and Docker Compose v2 supporting `--wait` and
`--wait-timeout`; it must have access only to this approved deployment context.

Per-release `/etc/gigzlk/ops-7/releases/<SHA>.conf` supplies digest-pinned IMAGE
references and external secret **file paths**, not raw passwords/URLs/keys.
Retain the previous release, configuration, secret versions and images for rollback.
The fixed project name is `ops-7`. First-time provisioning is separate: this script
refuses to run without an established healthy seven-service stack and an operator
initialized `/srv/gigzlk/ops-7/current-sha`. Do not point it at the existing local
stack or reuse its volumes/project name. Bootstrap, ownership verification,
data import and cutover require a separate reviewed plan.

The sole selected manifest is `compose.production-readiness.yaml`, never a merge
with local `compose.yaml`, `compose.services.yaml` or `compose.auth.yaml`. Auth is
**unconditional in this manifest** and explicitly validated as present/non-profiled;
`--profile observability` includes Prometheus/Grafana. The separate LOCAL Auth
manifest requires `--profile auth`; its migration tool requires `auth-tools`.
Do not add `--profile auth` here as if it selected a service from another file.

## DB environment contract (local files deliberately unchanged)

- Base local `compose.yaml` initializes PostgreSQL with `POSTGRES_ADMIN_PASSWORD`
  and service `*_DB_PASSWORD` variables. Initialization scripts run only for a
  fresh data directory; setting a new variable does not rotate an existing role.
- Local `compose.services.yaml` currently uses `POSTGRES_PASSWORD` with
  `gigzlk_admin` for several development connection strings. It is a legacy
  compatibility contract, **not** a restricted production credential design.
  These names are not automatically aliases. Operators of that local combination
  must provision matching credentials explicitly; no production automation uses it.
- ops-7 uses `POSTGRES_ADMIN_PASSWORD_FILE` for the database container only;
  Auth uses `AUTH_RUNTIME_DATABASE_URL_FILE`, Learning uses
  `LEARNING_RUNTIME_DATABASE_URL_FILE`. Keep owner/migration credentials out of
  runtime mounts. Provision restricted service roles independently, never substitute
  `gigzlk_admin` for runtime roles. No grants or actual credentials are created here.
- Other external references: `REDIS_PASSWORD_FILE`, `AUTH_ASSERTION_KEYS_FILE`,
  `TLS_CERTIFICATE_FILE`, `TLS_PRIVATE_KEY_FILE`, `GRAFANA_ADMIN_PASSWORD_FILE`,
  `GRAFANA_SECRET_KEY_FILE`. The workflow prints none of their contents or paths.

## Deployment and rollback behavior

Before mutation: verify clean exact release SHA, resolve Compose privately, validate
digest pins/hardening/default-deny gates, require the exact service set, and verify
all existing containers are running/healthy. PostgreSQL/Redis resolved service
definitions must be unchanged; data-engine upgrades are a separate maintenance plan.
Pull the new pinned images and verify old rollback images are retained locally.
No build, schema migration, image prune, volume removal or `compose down` occurs.

Apply `up -d --no-build --pull never --wait --wait-timeout 180`; inspect health
again, then atomically update current-sha. On command/health failure, reapply the
previous manifest/config with retained images and the same health checks. Failure
always remains a failing job, even if rollback succeeds. Fixed outcome codes:
`DEPLOY_FAILED_ROLLBACK_HEALTHY` or
`DEPLOY_FAILED_ROLLBACK_FAILED_OPERATOR_REQUIRED`; raw child output is suppressed.
For the latter, stop further releases and invoke the approved incident owner.
Never infer rollback undoes a database write or external event.

Host termination, runner loss, timeout, SIGKILL or power loss cannot guarantee an
automatic rollback. Operator recovery uses the last approved retained SHA with
the same script after checking actual state. Review local private diagnostics
through approved access; never upload container logs or resolved config to CI.
Service health is not business activation: ingress `/ready` intentionally returns
NOT_ACTIVATED and has no forwarding rules. This job checks container dependency
health, not an accepting customer journey.

No protected ML/Chat/Crew/Learning gates or local development behavior change.
Backup/restore evidence, secrets rotation, approved TLS/cutover, receiving authority
and application activation remain independent release prerequisites.

## Local verification without credentials

```sh
node --test infrastructure/docker/production-readiness.test.cjs
python -B -m unittest discover -s infrastructure/docker -p 'test_deploy_ops7.py'
python -B infrastructure/docker/check-ops7-compose.py
```

The last command creates only temporary dummy references, invokes Compose `config`
without a daemon, validates the resolved JSON privately, and deletes its temporary
directory. It never reads the repository `.env` or validates actual secret contents.
