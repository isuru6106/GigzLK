# Post-#336 gateway Auth routes and local-stack integration

Baseline: `dea9b5b729cd2972f461ffcb99a7dbca0559476a` (merged #336).
Implementation: `feat/gateway-auth-routes-and-local-stack`, isolated worktree
`build/gateway-auth-routes-and-local-stack`. No activation or production approval.

## Route contract

| Exact browser route | Method | Upstream |
|---|---|---|
| `/api/v1/auth/register` | POST | Host Next BFF3000, unchanged URI/body |
| `/api/v1/auth/verify-email` | POST | Same |
| `/api/v1/auth/password-reset/request` | POST | Same |
| `/api/v1/auth/password-reset/confirm` | POST | Same |

Existing GET jobs list/detail, GET session/client-context, POST login/logout and
same-origin UI/assets remain. Unsupported API paths/methods/near matches return404;
internal Auth/JWKS remains inaccessible here. Native Auth is not a bypass upstream.
The BFF still validates exact DTO/4096-byte account bodies, Origin, CSRF, payload
proof and durable intent; normal account ports remain absent and return503.
Nginx32KiB limit, body/header timeouts, no retries/cache, selected header forwarding
and current response handling remain. Explicit Content-Length preserves POST
framing; IPv4-only Docker DNS avoids unreachable Desktop IPv6 host addresses.

## Jobs coexistence: blocked contract, restrictive behavior retained

Gateway forwards query bytes unchanged and marks responses no-store. BFF runtime
selects anonymous GET list/detail whenever `MARKETPLACE_PUBLIC_JOBS_ORIGIN` is set.
That adapter accepts only q/after/limit and rejects minPay/maxPay/sort with400;
it does not strip filters or silently retry without them. Cookies are not treated
as permission. With no optional origin, normal private BFF remains503.
The authenticated client supports exactly `id_asc`, `id_desc`, `pay_asc`,
`pay_desc`, `newest`, `oldest`; pay-range units are integer LKR minor units.
Category/location/shiftType remain explicitly unsupported, not empty success.

**Members1/2 decision required:** an accepted disjoint protected browser route or
an independently verified dispatch/authority contract for the shared URL, with
current session/disclosure checks and no credential-failure downgrade. No route,
header selector, cookie sniffing or accepting authority is invented here. Full
coexistence cannot safely be implemented solely in Nginx. References:
`apps/marketplace/server/upstreams/runtime.ts`, `server/jobs/anonymous-jobs.ts`,
`packages/bff/job-filters.ts`, `docs/api/member1-step-c-preparation-v1.md` lines94ff.

## Exact local configuration and startup

Use the existing startup instructions in `member4-business-gateway-handoff.md`:
install locked frontend dependencies; set server `MARKETPLACE_BFF_ORIGIN` to
`http://localhost:18081`; start Next3000 on a Docker-reachable interface in an
isolated local network. Then from repository root:

```powershell
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local config --quiet
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local up -d
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local exec -T business-gateway nginx -t
# Optional local sink only; enables no delivery worker:
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile mail-sink-local up -d mailpit
```

| Owner / purpose | Implemented configuration names / addresses |
|---|---|
| BFF | `MARKETPLACE_BFF_ORIGIN`; optional server-only `MARKETPLACE_PUBLIC_JOBS_ORIGIN` (blank by default). No NEXT_PUBLIC credential variables. |
| Marketplace host | `MARKETPLACE_DATABASE_URL`, `HOST`, `PORT` (example3012), `MARKETPLACE_ANONYMOUS_JOBS_ENABLED=false`, `CORE_SPINE_RUNTIME_PROFILE=DISABLED`. Explicit nonproduction anonymous flag required for public reads. |
| Auth | `DATABASE_URL`, `PORT` (default3006), `AUTH_ACCESS_SIGNING_KID`, `AUTH_ACCESS_PRIVATE_KEY_FILE`, `AUTH_ACCESS_PUBLIC_KEY_FILE`, `AUTH_ACCESS_TOKEN_ISSUER`; `AUTH_ASSERTION_KEYS_FILE` and reviewed issuer registrations for service assertions. No browser signing endpoint. |
| Database custody | Separate schema-owner migration invocation and restricted runtime URL. Marketplace migration tooling consumes the same URL variable per invocation; there is no automatic migration/runtime credential split. Auth Compose currently mounts one `auth_database_url` for runtime and migration: separate restricted-role provisioning remains an owner prerequisite, not solved by this file. |
| Shared PostgreSQL | Host127.0.0.1:5433 -> postgres:5432. Base bootstrap uses `POSTGRES_ADMIN_PASSWORD`, individual `*_DB_PASSWORD`; do not delete existing volumes or rerun bootstrap by reset. Base stack does not bootstrap all Marketplace/Learning/Crew schemas. |
| Redis / Kafka | `REDIS_PASSWORD`; host127.0.0.1:6379 -> redis:6379. Kafka host127.0.0.1:9092, container kafka:29092; auto-topic creation disabled. No outbox/consumer activation. |
| Mailpit profile | Host127.0.0.1:11025 SMTP /18025 UI; same-project containers mailpit:1025/8025. Loopback publication only. No database or worker. |
| Notification | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_TLS_MODE`, `SMTP_ADAPTER`; `EMAIL_DELIVERY_ENABLED=false`, `NOTIFICATION_WORKER_ENABLED=false`. `EMAIL_FROM` is not an implemented alias. |
| TLS | Local browser gateway is explicit loopback HTTP. Private test gateway mounts gateway_certificate/gateway_private_key; real ingress certificate/trust/secret provisioning remains required for HTTPS and Secure production cookies. |

Existing `LOCAL_SANDBOX` SMTP adapter is NODE_ENV=test only, requires host127.0.0.1
and nonempty synthetic user/pass; standard SMTP requires TLS or STARTTLS and
reviewed nonproduction profile. A container using mailpit as hostname cannot select
that loopback-only adapter. Mailpit deployment alone does not complete reset email:
Member3 must review transport/authentication and delivery/reconciliation. We do
not change its adapter, enable workers or claim plain SMTP production compatibility.

No current source/config consumer of `JWT_SECRET` was found in services/apps/
packages/infrastructure (excluding docs/lockfiles); do not add it. Access-token
RS256 keys and separately registered assertion keys remain required. Public-only
JWKS is not accepting session, payload, custody or restore authority.

## Readiness and verification

Ready for isolated routing checks and deliberate local BFF startup, not full
Auth or protected-search E2E. Members1/2 own pre-auth CSRF/bootstrap, exact payload
proof, durable custody and protected search attachment. Member2 owns reset TTL,
supersession/rate enforcement, final invalid/uncertain reset mapping and dual-key
JWKS; Member3 owns enumeration-safe email delivery/recovery. Approved policy design
alone cannot unlock these gates (`auth-continuity-reset-custody-policy-v1.md`).

Verification results are recorded below after execution. Synthetic BFF rejection
proves forwarding/denial preservation only, not real CSRF or Auth acceptance.

### Observed validation

- `npm --prefix apps/marketplace ci --ignore-scripts --no-audit --no-fund`:
  locked dependencies installed only in this worktree; lockfile unchanged.
- `node --test infrastructure/gateway/business-local.test.cjs`: **6/6 passed**,
  0 failures/skips (one parent plus five routing/security subtests). The test runs
  real Nginx syntax validation with `docker exec ... nginx -t` before HTTP checks.
- `docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local --profile mail-sink-local config --quiet`: passed, no resolved secrets printed.
- `node --check` for business-local.test.cjs, gateway.test.cjs, mock-auth.cjs and
  generate-dev-certs.cjs: all four passed.
- From `apps/marketplace`, `npm run test:bff`: **203/203 passed**, 0 failures/skips;
  includes actual anonymous-query isolation and default-denying account-handler tests.
- From the same directory, `npm run typecheck`, `npm run lint`, `npm run build`:
  all exit0. This build is not an accepting service/session deployment.
- `git diff --check`: passed. No application runtime source, migrations, private
  gateway, production/outbox controls or lockfile edits.

Initial disposable HTTP runs reported3 passed/3 failed because Docker Desktop
returned an unreachable IPv6 upstream address. Final IPv4-only Docker DNS routing
resolved that failure without retries or weaker authorization. Existing BFF tests
emit Node module-type warnings; they passed unchanged. Typecheck/lint results
were recaptured after tool result collection was interrupted.

Not executed: real Auth/session/reset/SMTP acceptance, protected+anonymous accepting
coexistence, full private TLS gateway suite, shared database migrations, Mailpit
send/health smoke or production infrastructure checks. The optional sink was
configuration-validated only. All owned routing-test containers/networks and
processes were removed; shared containers/volumes were not modified.
Root main stayed at the baseline with its original untracked report. Existing
worktrees and five stash object IDs were preserved; no backup stash was needed.
Changes remain uncommitted for review; no push, PR, merge or deployment.
