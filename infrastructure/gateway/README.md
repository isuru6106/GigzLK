# Gateway boundary test foundation

Owner: Member 4.

This is an isolated NGINX gateway test environment with a mock Auth upstream.
It is not connected to the shared Auth database, real Auth or either BFF.

## Prerequisites

- Docker Desktop running Linux containers.
- Repository root as the PowerShell working directory.
- Available loopback ports 18080 and 18443.
- For the certificate-generation command below, the existing
  `gigzlk-auth-migrate:dev` image containing Node.js and OpenSSL.

## Development certificates

Create the ignored output directory:

```powershell
New-Item -ItemType Directory -Force .\infrastructure\gateway\.local | Out-Null
```

Generate certificates:

```powershell
$gatewayCertDirectory = (Resolve-Path .\infrastructure\gateway\.local).Path
$gatewayCertScript = (Resolve-Path .\infrastructure\gateway\generate-dev-certs.cjs).Path

docker run --rm `
    --network none `
    --mount "type=bind,source=$gatewayCertDirectory,target=/certs" `
    --mount "type=bind,source=$gatewayCertScript,target=/scripts/generate-dev-certs.cjs,readonly" `
    --entrypoint node `
    gigzlk-auth-migrate:dev `
    /scripts/generate-dev-certs.cjs
```

The generator refuses to overwrite a non-empty directory.
Certificates last 30 days and cover `gateway`, `localhost` and `127.0.0.1`.

Never commit generated certificates or private keys.
NGINX receives only the gateway certificate and private key.
Test clients receive only `ca.crt`; the CA private key is not mounted.

For renewal, stop this test environment, securely archive or remove only its
generated development certificate files, generate again, and recreate the
gateway container so it loads the new files. Do not delete database volumes.

CI runs the generator with Node.js and OpenSSL on the runner, using an
explicit output-directory argument. It does not require the Auth image.

## Start and validate

Run from the repository root:

```powershell
docker compose -f infrastructure/gateway/compose.test.yaml config --quiet
if ($LASTEXITCODE -ne 0) { throw "Compose validation failed." }

docker compose -f infrastructure/gateway/compose.test.yaml up -d --wait
if ($LASTEXITCODE -ne 0) { throw "Gateway startup failed." }

docker compose -f infrastructure/gateway/compose.test.yaml exec -T gateway nginx -t
if ($LASTEXITCODE -ne 0) { throw "NGINX configuration check failed." }
```

Windows host mappings:

- Public HTTP: `localhost:18080` → container port `8080`.
- Private HTTPS: `localhost:18443` → container port `8443`.

The public listener currently rejects all routes.
The private listener permits six exact Auth-operation POST paths.
The upstream is always the mock service in this test configuration.

After changing the mock script or gateway configuration, recreate the
containers before rerunning tests:

```powershell
docker compose -f infrastructure/gateway/compose.test.yaml up -d --force-recreate --wait
if ($LASTEXITCODE -ne 0) { throw "Gateway test startup failed." }
```

## Run boundary tests

```powershell
$gatewayTestScript = (Resolve-Path .\infrastructure\gateway\gateway.test.cjs).Path
$gatewayPublicCA = (Resolve-Path .\infrastructure\gateway\.local\ca.crt).Path

docker run --rm `
    --network gigzlk-gateway-test_backend `
    --mount "type=bind,source=$gatewayTestScript,target=/tests/gateway.test.cjs,readonly" `
    --mount "type=bind,source=$gatewayPublicCA,target=/certs/ca.crt,readonly" `
    node:24-bookworm-slim `
    node --test /tests/gateway.test.cjs

if ($LASTEXITCODE -ne 0) { throw "Gateway tests failed." }
```

Use only synthetic assertions and test data.

Local verification completed with 16 passing tests, including the two
parent tests reported by Node.js.

### Routing and TLS checks

- Six exact private POST paths reach the mock unchanged.
- Public Auth paths never reach the mock.
- Path aliases, query strings and non-POST methods are rejected.
- Missing and oversized assertion headers are rejected.
- A 4096-byte synthetic assertion passes the gateway size check.
- Browser cookies and caller identity headers are stripped.
- Mock `Set-Cookie` is removed and `Cache-Control` becomes `no-store`.
- Untrusted certificates and incorrect TLS hostnames are rejected.
- Rejected-request groups do not increment the mock operation counter.

### Request forwarding and upstream failure checks

- Fixed-length and chunked JSON bodies reach the mock unchanged.
- Body length and SHA-256 digest checks include synthetic Unicode content.
- The JSON content type reaches the mock.
- An upstream HTTP 503 remains HTTP 503.
- An upstream HTTP 307 is returned without following its redirect.
- An upstream disconnect produces HTTP 502.
- An upstream response timeout produces HTTP 504.
- Failure and redirect responses retain `Cache-Control: no-store`.
- Upstream `Set-Cookie` headers remain stripped.
- Request counters confirm one upstream request per tested failure or
  redirect attempt, with no upstream retries in those scenarios.

The mock reports body length and digest rather than echoing request bodies.
Its failure scenarios are test controls and are not real Auth operations.

## Scope and limitations

The gateway does not cryptographically validate JWTs.
The accepted 4096-byte synthetic assertion verifies only the gateway's
header-size boundary.

Real Auth validation, replay protection and operation authorization require
separate integration tests.

Returning an upstream redirect without following it verifies gateway
behavior. It does not verify either BFF's redirect policy.

Expired-certificate behavior, BFF redirect handling and production logging
controls remain unverified by this suite. Images currently use mutable tags.

The failure checks cover the simulated scenarios listed above.
They do not establish behavior for every possible upstream failure.

## Stop

```powershell
docker compose -f infrastructure/gateway/compose.test.yaml down --remove-orphans
```

This command targets only the `gigzlk-gateway-test` project.

## CI

`.github/workflows/gateway.yml` generates temporary certificates and runs
the isolated checks for relevant pull requests and main-branch pushes.

Live authentication integration remains disconnected.

- Exactly 8192-byte JSON bodies pass with fixed-length and chunked framing.
- 8193-byte bodies receive HTTP 413 with `Cache-Control: no-store`.
- Oversized requests do not increment the mock operation counter.
## Real Auth routing smoke

Run from the repository root using Git Bash or Bash, with the local
Auth runtime and migration images already built:

```bash
bash infrastructure/gateway/real-auth-smoke.sh
```

The script uses disposable PostgreSQL, Auth, NGINX, development
certificates and an internal Docker network. It reuses the Gateway
configuration with real Auth under the upstream alias and publishes
no host ports. Cleanup removes only the smoke resources.

Verified December 5, 2026: Auth readiness passed after 11 migrations.
The HTTPS login request reached Auth and returned its JSON 404
because the current Auth build has no private login controller.
Missing authorization was rejected by the Gateway with 401, and
public and disallowed paths returned 404. Responses used no-store.

This is routing and denial evidence. Successful login, service assertion
validation on private routes, and session checks remain blocked on Auth
HTTP integration and reviewed service permissions. The test expects
the current missing-route result and needs revision when Auth adds it.

## Optional business browser gateway (local only)

`compose.business-local.yaml` and `nginx.business-local.conf` are an opt-in,
loopback-published browser gateway, separate from the private Auth mock tests.
They forward GET `/api/v1/jobs`, GET `/api/v1/jobs/:uuid`, GET
`/api/v1/auth/session`, GET `/api/v1/client-context`, and POST login/logout to
Next BFF, without rewriting native backend paths or manufacturing credentials.
Other `/api/`, `/internal/` and `/.well-known/` requests are denied.
UI/assets share `http://localhost:18081`, avoiding cross-origin credential APIs.
No Access-Control-Allow-Origin wildcard or cross-origin preflight is enabled.

Configure the Next server's `MARKETPLACE_BFF_ORIGIN=http://localhost:18081`.
For this explicit local composition it must listen on a Docker-reachable host
interface at port3000 (the normal script binds loopback). Limit host access using
your local development network boundary. This profile is not a TLS deployment.

```powershell
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local config --quiet
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local up -d
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local exec -T business-gateway nginx -t
```

Anonymous requests now have a route to the BFF, but normal BFF providers still
return503. Member2 must supply a reviewed anonymous OPEN-job projection/read
contract; Member1 must supply its BFF composition. Do not remove native session
checks to create public browsing. Auth signing/JWKS verification remains internal;
there is no browser signing endpoint. Current session, CSRF, issuer registration,
protected restore and durable custody prerequisites remain. No Member3 API is
exposed; PayHere, Notification and Chat integration decisions remain independent.

The redesign handoff was inspected on `origin/feat/gigzlk-marketplace-ui-redesign`;
it is not merged into the main snapshot used here. Auth has no `.env.example`
contract to replace with guessed issuer keys. Existing service example secrets
stay blank; this gateway adds no secret or production activation variables.

## Post-#336 integration increment

Four additional exact POSTs now forward unchanged to the same BFF:
`/api/v1/auth/register`, `/api/v1/auth/verify-email`,
`/api/v1/auth/password-reset/request`, `/api/v1/auth/password-reset/confirm`.
Only methods on the map are accepted (other methods/near matches return404).
Origin, Cookie, CSRF and Fetch Metadata are preserved; arbitrary Authorization,
principal and role headers are not forwarded. No broad Auth upstream is exposed.
Docker embedded DNS resolves only IPv4 for the host BFF, avoiding Docker Desktop
unreachable IPv6 records. POST body framing is explicitly forwarded.

Run the dedicated disposable synthetic-BFF routing tests from repository root:
`node --test infrastructure/gateway/business-local.test.cjs`.
They create/remove only a process-owned container/network and temporary files;
no shared stack, database, or actual Auth acceptance is exercised.

Optional mail sink: use the same Compose file with `--profile mail-sink-local up -d mailpit`.
Host SMTP is127.0.0.1:11025, UI127.0.0.1:18025; container addresses are mailpit:1025/8025.
It starts no application worker. Keep email delivery disabled. See the current
[integration record](../../docs/api/member4-gateway-auth-local-stack-v1.md) for
SMTP compatibility and remaining protected-search/custody blockers.

## Local WebSocket infrastructure readiness

The optional gateway now forwards only reviewed-shape WebSocket Upgrade requests
on `/socket.io[/]` to host Chat3015, with exact local Origin and cookie forwarding.
Ordinary connections/polling and untrusted identity headers are not accepted.
Chat's server admission still denies by default. See
[restricted roles and socket readiness](../../docs/deployment/member4-socket-db-readiness-v1.md)
for protocol limits, the3015/3012 split, operator-run SQL and isolated tests.

## Opt-in local HTTPS Next development HMR

Only `nginx.business-https-local.conf`, selected by the loopback-only
`business-https-local` Compose profile, exposes exact `GET /_next/hmr` WebSocket
Upgrade to the existing private BFF upstream. It accepts only the exact Origin
`https://localhost:18444`, a websocket Upgrade and an Upgrade Connection token.
Missing/foreign Origins, other methods and ordinary HTTP handshakes are denied.
Cookies, Authorization and caller/role/service headers are stripped on HMR; only
the fixed Host, forwarded HTTPS protocol, Origin and necessary WebSocket handshake
headers are sent. Near-match paths and normal UI/API requests do not get Upgrade
forwarding. The base HTTP and production gateway configurations are unchanged.
Do not use this local development profile as production ingress.

Next development hydration waited on HMR in the local browser smoke. This route
supports that development transport; it supplies no accepting Auth/custody,
service registration, permission, browser JWT or production activation.

```text
node --test infrastructure/gateway/business-https-local.test.cjs infrastructure/gateway/business-https-hmr.test.cjs
node --test infrastructure/gateway/business-local.test.cjs
```

The HMR wire test requires Docker and OpenSSL on PATH. It generates throwaway
certificates outside Git and starts process-owned Nginx plus an explicitly
synthetic private upstream on a disposable network, exposing only an ephemeral
loopback TLS port (never port3000). It checks nginx -t, real101 upgrades, rejected
Origins/methods/transports, stripped authority/cookies, ordinary-route header
clearing, and refusal of an untrusted certificate. Containers/network/certificates
are removed in finally. It is transport evidence, not full accepting browser E2E.
Observed HTTPS/HMR9/9 and existing HTTP/socket9/9 passed, zero failures/skips.
