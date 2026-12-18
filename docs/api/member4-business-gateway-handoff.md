# Member 4 optional local business gateway handoff

Branch: `feat/member4-business-gateway`; base main `374188b`.
This is opt-in local routing, not production activation or successful anonymous browsing.

| Routed browser request | Destination / remaining dependency |
|---|---|
| GET `/api/v1/jobs`, GET `/api/v1/jobs/:uuid` | Existing BFF; Member 2 must supply a reviewed anonymous OPEN-job read contract; Member 1 must wire it. Normal BFF remains denying. |
| GET `/api/v1/auth/session`, GET `/api/v1/client-context` | Existing BFF handlers; Member 2 Auth/session authority and Member 1 accepting session, CSRF and custody composition remain required. |
| POST `/api/v1/auth/login`, POST `/api/v1/auth/logout` | Existing BFF handlers, same-origin credentials and CSRF boundaries preserved; no credential or signing authority is manufactured. |
| UI/assets | Same-origin Next server via `http://localhost:18081`. |

Other `/api/`, `/internal/` and `/.well-known/` paths are denied. No Member 3
Payment, Chat, Notification, Reviews or Operations API is exposed. Their contracts
and later BFF/gateway review remain independent. Signing and JWKS/JWT verification
remain server-side; the private Auth gateway configuration is unchanged.
No wildcard CORS, production switch, outbox control or accepting provider is added.

## Local startup

Use Node24/npm11 and Docker Desktop Linux containers. From this worktree root:

```powershell
npm --prefix apps/marketplace ci
$env:MARKETPLACE_BFF_ORIGIN='http://localhost:18081'
# Explicit host binding is needed for Docker-to-host access; use only an isolated local network.
Push-Location apps/marketplace
npx --no-install next dev --hostname 0.0.0.0 --port 3000
# Leave Next running; use a second terminal for the following commands.
```

In the second terminal, from this worktree root:

```powershell
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local config --quiet
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local up -d
docker compose -f infrastructure/gateway/compose.business-local.yaml --profile business-gateway-local exec -T business-gateway nginx -t
```

Browse `http://localhost:18081`. Do not mix direct port3000 and gateway origins.
The standalone project publishes only loopback18081 and does not join or change
shared service containers. This is HTTP local development, not a TLS deployment.
To stop only this optional project, use the same Compose file/profile with `down`
(no volume deletion flags). No stack was deployed as part of this delivery.

Environment examples added: `apps/marketplace/.env.example` (direct-dev origin)
and `infrastructure/gateway/.env.example` (gateway origin). The latter is a setup
reference; Compose does not inject it into a host Next process. Set the server
variable explicitly as above. Neither file contains secret credentials. No real
`.env`, signing/private key or token is included.

## Verification

Passed: Compose configuration validation, temporary-container `nginx -t`, existing
JavaScript syntax checks for gateway tests, mock Auth and certificate generator,
and `git diff --check`.

Not run: full gateway integration tests and frontend typecheck. The isolated
worktree has no installed frontend dependencies; the existing gateway integration
suite additionally requires its separate TLS/mock stack. Syntax validation does
not establish HTTP routing, CORS/session acceptance or end-to-end success.

## Current implementation note (post-#336)

The four exact register/verify-email/password-reset POST mappings have been added;
the earlier route table describes the initial #337 subset. The anonymous OPEN-job
contract now exists from #340, but accepting protected/public BFF coexistence and
Auth/session/CSRF/custody remain separate owner contracts. See
[the current local-stack integration record](member4-gateway-auth-local-stack-v1.md)
for commands, verified configuration and evidence; previous verification above
remains historical, not the results of this increment.
