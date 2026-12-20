# Member 1 local BFF startup V1

Baseline: `50da9e8`, after #358. References: #355 custody/delivery, #356 restricted
roles, #357 native Auth startup/verification, #358 Chat startup. No deployment or
production activation is authorized by this change.

## Normal entry point

Next's `apps/marketplace/instrumentation.ts` awaits `startLocalBff()` before serving
requests, exclusively in the Node development runtime. The startup caller requires:

```text
NODE_ENV=development
MARKETPLACE_BFF_ORIGIN=https://localhost:18444
BFF_PHASE3_ENABLED=true
BFF_PHASE3_PROFILE=LOCAL_REVIEWED_V1
BFF_PHASE3_HOST_MODULE=<absolute operator-controlled .js or .cjs file>
```

Disabled/unconfigured startup loads no host and calls no installer. Production and
Edge never select this caller. Malformed opt-in, absent module/export, incomplete
bindings or failed prerequisites reject accepting startup; nothing installs a
fallback. The module is trusted operator code outside application snapshots and
versioned secrets, never a browser-selected file. Runtime must not be able to
replace it or the independent control source. There is no default fixture module.

The module exports `createLocalBffOptions(context)` returning #355's actual
`LocalHostOptions`, optionally with `close(): Promise<void>` for cleanup of owned
resources on failed installation. `LocalBffStartupContext` supplies only the fixed
origin/schema/role and shared `createProofIssuer` factory. It supplies no credentials,
assertion signer, native receiver, payload grant or protected-control approval.

```js
exports.createLocalBffOptions = async (context) => {
  // Compose independently configured server-only ports; not example credentials.
  return {
    ...reviewedNativeBffOptions,
    role: context.role,       // local_e2e_bff_runtime
    schema: context.schema,   // bff_phase3
    business: reviewedProtectedBusinessFactory,
    close: closeOwnedResources,
  };
};
```

`apps/marketplace/server/auth/local-startup.ts` exports `LocalBffStartupOptions`,
`LocalBffStartupFactory`, `createLocalBffStartup` and `startLocalBff`. Required
receivers, admission, encrypted custody, proof registrations, current receiver and
trusted-ingress gates, independent restore control and protected business factory
remain the contracts in [#355's host guide](member1-local-accepting-host-v1.md).
The business factory must provide current session/resource permission and native
service credentials, not a cookie decoder or permissive placeholder. Missing
permission still denies on each operation.

Startup requires #356's exact `local_e2e_bff_runtime` direct LOGIN to
`gigzlk_bff_local` / `bff_phase3`, with the existing full role audit (including
function/sequence ownership and effective SECURITY DEFINER execution). It then
locks and checks BOTH pre-auth and BFF controls against independent protected
restore authority before host publication. Missing rows are not created; migrations,
grants, keys and enabled control rows must be independently provisioned. Startup
performs no DDL or provisioning and cannot choose owner/SET ROLE fallback.

Host installation and startup are shared per Node process across Next's separate
instrumentation/route bundles. Only the server-owned immutable bindings, graph and
startup promise are shared; request context, credentials and payload evidence remain
per invocation. Concurrent startup calls install once. Failure stays latched and
requires operator diagnosis/restart; no automatic replacement or retry. Changing
the module path cannot hot-swap an existing host. Opt-in is rechecked after factory
IO before installation, and all existing per-operation authority checks remain.

## Gateway and browser boundaries

Next retains its private listen URL even behind nginx's canonical public Host.
`local-bootstrap-request.ts` adapts only GET `/api/v1/client-context`, only under
the same development opt-in, with a loopback source URL, exact `Host:
localhost:18444`, exact `X-Forwarded-Proto: https`, and an absent or matching
forwarded host. Existing Origin and Sec-Fetch-Site checks must also pass. The
adapter preserves query/headers/signal; it does not strip invalid query fields,
authorize an action or trust any caller/context identity from forwarded headers.
Other methods/paths, remote source URLs, mismatched headers and production are
not adapted. Keep the Next listener private/loopback behind the reviewed gateway.

`gigzlk-session` stays Secure/HttpOnly/Path=/, SameSite=Lax; recovery remains
Secure/HttpOnly/Path=/, SameSite=Strict. Delivery stays `202 SIGN_IN_COOKIE_PENDING`
until exact durable receipt/native-session confirmation returns `200 AUTHENTICATED`.
Verification-page `#token=...` capture/removal and explicit submission from #357
remain unchanged; password reset continues using its separate raw `#<token>` format.

Protected search must pass current custody, native session and resource/disclosure
authority. Without metadata filters it can use the existing native search. Metadata
filters still fail in the unchanged native service with `503
JOB_FILTER_NOT_AVAILABLE`; the existing BFF generic `503 AUTH_UNAVAILABLE` /
`recovery: PENDING` projection is preserved, with no anonymous fallback or silent
filter removal. `CHAT_REDACTION_RELAY_ENABLED=false` and all Chat relay/default
production gates are unchanged. No Chat worker or new permission is installed.

## Verification scope

The owned PostgreSQL runner now uses the canonical restricted LOGIN and tests
revoked/absent/stale controls, owner-pool denial, cross-bundle installation, cookie
receipt confirmation, protected search and metadata denial. It also starts the
actual Next development entry point twice on owned ports: default startup must not
load even the explicitly named fixture, and opt-in must perform PostgreSQL bootstrap
and confirm its cookie through exact gateway headers. Read-only status polling
precedes a single bootstrap request, avoiding accidental first-cookie uncertainty.

`local-startup-smoke.fixture.cjs` is a nonce-guarded owned-cluster fixture only.
Keys/passwords are generated at runtime. Its native account receivers deny; it is
not a deployable accepting Auth composition. Other PostgreSQL integration receiver
and business HTTP doubles remain explicitly labeled. Separately run native
Marketplace authenticated HTTP/PostgreSQL tests prove its search/filter behavior.
These results do not claim a full native Auth/Notification/Chat/gateway live run.

Before a live local rerun, configure the reviewed operator module with actual #357
receivers/delivery and exact registered proofs, #356 BFF role/control rows,
independently protected control/key custody and authorized business upstreams. Keep
#358's Chat setup separate and its redaction relay false. No production activation,
real grants/keys, automatic merge or deployment is included.

Local verification (2026-12-20): 262 BFF tests; 29 owned PostgreSQL/startup tests;
14 native Marketplace search PostgreSQL/HTTP tests; 26 existing Auth/BFF/TLS tests
using verified local sockets; 29 admission-UI and 13 UI contracts; 10 affected
desktop/mobile account/verification browser tests. Typecheck, lint, production
build and whitespace checks passed. The broader browser run was interrupted by
the verification tool session and is not counted as completed; the affected specs
were rerun successfully. No new full native account/Chat live-run claim is made.
