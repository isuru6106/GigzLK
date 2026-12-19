# Member 1 Phase 3 BFF composition and browser coordination

Base main `85f16ba` (merged #348, #349, #350). Review candidate only.
The project owner confirmed that a reviewed host composition, register/reset-
confirm receiver bindings, new restricted-role evidence and protected restore
authority are **not yet available**. This work supplies the BFF composition and
browser protocol; missing bindings remain unavailable. No local E2E activation,
production provisioning, merge or deployment is authorized by this PR.

## Shared implementations, not forks

- `apps/marketplace/server/auth/preauth-context.ts`: shared `PreauthContextStore`
  and `createPreauthBootstrap`, unchanged.
- `apps/marketplace/server/auth/postgres-preauth-context.ts`: shared
  `PostgresPreauthContext` / `createPreauthContextHandler`, unchanged. One cached
  instance per installed runtime retains local allocation uncertainty; the shared
  PostgreSQL control/retained rows fence across replicas. No startup SQL or schema
  reset, second context store or UUID conversion is introduced.
- `services/auth/src/phase3/payload-proof-v1.ts`: canonical payload/proof bytes,
  generator and signer, unchanged. The BFF `payload-proof.ts` re-exports these
  and `proofPaths`; `phase3-proof.ts` calls them directly. No custom encoder,
  alternative digest framing or copied golden-vector fixture.
- `services/auth/test-fixtures/payload-proof-v1-golden.json`: six unchanged shared
  vectors; new invocation signer tests assert byte-for-byte proof parity for all
  five actions and both stages. The public fixture key is test-only.

## Opt-in and host attachment

`server/auth/phase3-config.ts` exports `readBffPhase3Config`, `phase3Origin` and
`BffPhase3Config`. Server settings:

| Setting | Rule |
|---|---|
| BFF_PHASE3_ENABLED | absent/false disabled; exact true requires all rules below |
| BFF_PHASE3_PROFILE | LOCAL_REVIEWED_V1 |
| NODE_ENV | development/test only; production cannot opt in |
| MARKETPLACE_BFF_ORIGIN | exactly https://localhost:18444 (#348) |

The example contains false, not accepting keys/credentials. Flags alone do not
construct a pool, restore permit, grant registration, receiver or custody writer.
`phase3-composition.ts` exports `Phase3BffBindings`, `Phase3Delivery`,
`createPhase3Bff`, `installPhase3BffBindings`, `phase3Bff`, `phase3Cookies`.
A reviewed **server host**, before serving requests, must explicitly install the
bindings once. No arbitrary module path/dynamic env-code loader is implemented.
No host is installed by this PR, so opted-in-but-unbound requests also deny503.

Required host capabilities:

1. Existing restricted BFF pool and shared `PreauthOptions` (independent restore
   UUID separate from opaque context/epoch); schema already migrated separately.
2. `assertCurrent`: synchronous independently protected restore authority;
   `requireRoles`: real bounded restricted LOGIN/schema/ACL evidence. Missing or
   rejected capability denies before password/operation work. A config boolean
   or restored database row cannot substitute for either.
3. `classify`: independently resolve authenticated/quarantined custody FIRST;
   PREAUTH may bootstrap, AUTHENTICATED uses existing session CSRF,
   QUARANTINED cannot fall through to a new pre-auth allocation. Context responses
   are projected to exactly `{csrfToken}` with no-store, no raw headers/cookies.
4. Per-invocation `auth(request, proofs)` returns existing `Dependencies` plus
   `Phase3Delivery`; per-invocation `accounts(request, proofs)` returns existing
   `BrowserAccountPorts`. No global current-request/credential/evidence slot.
   `requireReceiver(action)` is required before every account action. Missing
   register/verify/reset request/reset-confirm bindings remain503.
5. `business()` returns reviewed existing `BffDependencies`; current permission,
   session, payload, disclosure and CSRF remain independently verified. It cannot
   use pre-auth selectors as access credentials. Missing business binding503;
   protected errors never fall back anonymously.

`runtime.ts`, `account-runtime.ts` and upstream runtime use this graph only under
opt-in; their old denying behavior remains the default. Independent restore is
checked before and after async authority/store/Auth boundaries and at final
disclosure. Existing final post-cleanup checks remain. These wrapper checks do
not create a physical-COMMIT/response-delivery fence; real writers must enforce
their current-grant/lease/restore rules under locks and retain uncertain work.

## Mounted bootstrap and cross-tab protocol

`app/api/v1/client-context/route.ts` mounts GET routing to the shared factory when
opted in with host bindings. Default uses existing denied business routing.
Conditional200 remains exactly `{csrfToken:"<opaque>"}`, no-store. No account ID,
operation/admission ID, raw credential, proof or signing key enters the response.
Shared15m absolute context/5m CSRF validity, non-rotating existing-context reuse,
DB time, shared global non-prod first-allocation fence and retained original
associations are unchanged.

The browser `lib/phase3-browser.ts` exports `createPhase3Browser`,
`browserPhase3Client`, `phase3BrowserFence`, `Phase3BrowserOptions` and result type.
It requires secure context + Web Locks, with no unsafe mutex fallback. All tabs
use the same exclusive lock and non-secret persistent UI uncertainty flag:

1. Persist ACTIVE ownership before the first GET; lock covers the complete
   first-contact/confirmation exchange.
2. GET with `X-Gigzlk-Context-Mode: bootstrap`; discard this CSRF token. The shared
   factory may set its host-only HttpOnly Secure Lax Path=/ **Expires-only** cookie.
3. GET with `...: confirm` under the same lock. BFF requires exactly one canonical
   existing pre-auth cookie before using the shared factory; missing cookie cannot
   allocate another context. Shared PostgreSQL resolution confirms the original
   selector; existing-cookie responses never renew it. Only then reveal fields.
4. Before explicit credential submission, confirm again and use that fresh CSRF
   token. It is ephemeral, not stored. Submit once; no redirect-following/retries.
5. A known successful action changes the local UI generation marker. A tab prepared
   against an older marker cannot submit credentials into a changed context.
6. Timeout, disconnect, malformed/duplicate/oversized response, stale owner or lost
   acknowledgement retains UNCERTAIN. Reload/tab crash does not expire/reset it.
   Response generations and AbortSignal bounds reject late completion. Underlying
   server work may have committed; it is never described as rolled back.

The BFF-local header is a protocol selector, **not** caller/context/payload
authority. The isolated #348 HTTPS gateway now forwards this exact header; its
allowlist/TLS/session/Origin requirements are unchanged. The HTTP gateway and
production gateway remain unchanged. Member4 should review this small ingress
alignment; no infrastructure composition was activated.

Read-only `reconcile` requires an existing cookie and never clears unresolved UI
ownership or authorizes a replacement. A normal CSRF GET is not original-operation
completion. Old ACTIVE ownership from a crashed first contact remains blocked;
there is no automatic age-out or user-controlled reset. Browser storage can be
cleared/forged, so it is **UI suppression only**, not durable server authority.
The shared PostgreSQL store supplies first-allocation retention. The installed
account/custody writer must enforce original-operation ownership independently
across cleared storage, replicas and tabs. No accepting writer is fabricated here.

## Proof issuance and cookie delivery

`phase3-proof.ts` exports `createPhase3ProofIssuer` / `Phase3ProofIssuer`.
It defensively copies the32-byte commitment key, uses the shared canonical proof
generator/signing envelope, enforces exact caller/service audience and a current
deadline<=30s, and uses a fresh nonce. Scope is persisted original BFF binding;
VERIFICATION pins the original Auth namespace/epoch/component/attempt. Payload
bytes retain exact Unicode and field order from #350. Keys, payload, assertion,
verification claim and signed envelope stay server-side and out of recovery logs.

The host must use the supplied issuer inside the existing payload/verification
authority ports and pair it with Member2's current registered proof admission and
service-assertion ports. Neither signing nor matching field snapshots independently
grants payload permission. No registrations or private-key readers are guessed.

Login wraps the existing orchestrator and observes **this invocation's** confirmed
`CustodyStore.activate` only. Bare AUTH_DELIVERY_NOT_ENABLED is insufficient.
`Phase3Delivery.prepare(binding)` must independently persist the exact encrypted
selection + original pending cookie receipt association, with durable uncertainty
and current fences. Only a confirmed prepare may return opaque session/recovery
selectors. No plaintext token goes to a browser or reconciler.

Conditional login202 `{code:"SIGN_IN_COOKIE_PENDING"}` writes host-only HttpOnly
Secure Path=/ session `gigzlk-session` (Lax) and `__Host-gigzlk-recovery` (Strict),
both Expires-only and bounded by authoritative session expiry. This is NOT login
completion. Browser then explicitly GETs `/api/v1/auth/session` with both cookies.
The host's `delivery.confirm(request)` must validate the exact persisted pending
association/current session and atomically confirm receipt without rebind; existing
authoritative session/selection checks and final restore check must then produce
200 AUTHENTICATED. Lost prepare/confirmation/response stays pending, no second
login. Durable encryption, key versioning, pending-selector state and independent
receipt/restore implementation are required host bindings, **not implemented or
approved by a callback name**. Their absence denies; no plaintext/in-memory
production credential store is supplied as a replacement.

## Browser pages and result mapping

Existing `/register`, `/login`, `/forgot-password` host `Phase3AccountFlow`.
No credential input appears before the confirmed bootstrap. `/verify-email` and
`/password-reset` are new noindex/no-referrer pages; token comes from fragment only,
is removed on entry with history replacement, stays transient, and is never
exchanged automatically. Explicit submission is mandatory. Receiver link paths
must be jointly configured to these pages; no mailer setting is changed here.

| Action | Exact accepted browser outcome |
|---|---|
| register | 201 REGISTERED; no session/email-delivery claim |
| verify | 200 VERIFIED; explicit link to sign in, no automatic login |
| login | 202 SIGN_IN_COOKIE_PENDING, then separately confirmed200 AUTHENTICATED; explicit link to protected search |
| reset request | 202 RESET_REQUEST_ACCEPTED; policy-processing acknowledgement only, not email delivery |
| reset confirm | 200 PASSWORD_RESET_COMPLETE; explicit link to sign in, no new session |

Every uncertain/nonconforming post-dispatch outcome stays pending; UI never turns
401/403/503 or bare/Auth-only200 into replacement authority. Preflight errors send
no credentials. Native reset queue/receiver readiness, invalid-reset/rate policies,
current mutation admission and durable account-independent request identity remain
the owner ports' responsibility. Separate original-result/replacement handoff
review is still required before unresolved ownership can be released.

`/services#protected-search` continues using the existing authenticated BFF and
canonical filters. Native `503 JOB_FILTER_NOT_AVAILABLE` remains unchanged; this
PR makes no metadata schema/population change or anonymous fallback.

## Verification

Local command results are recorded in the PR after execution. Evidence categories:

- Shared pre-auth Docker/PostgreSQL runner owns a disposable cluster;11 real
  tests passed, including concurrent first allocations, reused cross-tab tokens,
  database-time expiry and lost-COMMIT-ack retention. These are owner-fixture tests,
  not restricted-role or fully attached BFF/Auth/HTTPS evidence.
- BFF composition tests use labelled shared-store/custody/receiver test doubles.
  Golden signer tests use the unchanged public fixture and ephemeral signing key.
- UI tests use real Chromium Web Locks/localStorage across two pages, with mocked
  accepting account responses; actual normal routes are tested denying.
- Nginx syntax check uses an owned `--rm` container and a one-day synthetic test
  certificate in ignored storage. No listener, real key, shared gateway or TLS
  bypass. It does not prove a trusted browser HTTPS session end-to-end.

Unblocked implementation is complete for review; local E2E activation remains
blocked on Members2/3/4's receiver, role, key/provisioning and protected restore
bindings plus a reviewed durable BFF custody/delivery host. No production acceptance,
refresh, cleanup, session retirement, deployment or merge is claimed.

### Executed local commands and results

- Locked `npm ci --ignore-scripts --no-audit --no-fund`: passed; no dependency or
  lockfile changes.
- `npm run test:bff`: **250 passed**, including the six new signer/vector cases,
  browser-coordination unit cases and opt-in/receipt/restore boundaries.
- `npm run test:admission-ui`: **29 passed**; `npm run test:ui-contracts`: **13 passed**.
- `node scripts/run-preauth-tests.mjs`: **11 real PostgreSQL tests passed** in its
  owned disposable Docker cluster; no shared database URL or owner role reused.
- Full Playwright through `.local-tools/playwright.config.ts` on owned loopback3126:
  **88 passed**, desktop/mobile, including8 new Phase3 UI executions. The config is
  test-only ignored tooling; repository CI uses the standard frontend script.
- `npm run typecheck`, `npm run lint` (zero warnings), `npm run build` and
  `git diff --check`: passed. Final query validation additionally covered by the
  final BFF/type/lint/build run.
- `nginx:1.29-alpine nginx -t`: passed in an owned disposable container with
  synthetic TLS fixture files; no ports published and no service activated.

Initial typing/test-syntax issues and a browser-native fetch invocation binding
failure were fixed; the first browser attempt was stopped, followed by focused8/8
and the final full88/88 pass. Failed attempts are not counted as passing evidence.
No real receiver, restricted-role deployment, durable accepting custody/receipt
host, trusted HTTPS browser session, email delivery or end-to-end activation was
verified. Hosted CI is reported on the Draft PR separately from these local checks.