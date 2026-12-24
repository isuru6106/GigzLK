# Member 1 Step 4.1 — account and dashboard UI

Baseline: `origin/main` at `1befe7c` (through #378). Frontend-only candidate;
no backend, migration, gateway, environment or activation changes.

## Wired browser flows

- Existing login, registration, verification and reset forms reuse
  `browserPhase3Client`, same-origin BFF endpoints, serialized bootstrap and
  confirmation, and existing original-operation fencing. Credentials are never
  persisted. Raw reset fragments remain memory-only and require explicit submit.
- Login requires `202 SIGN_IN_COOKIE_PENDING`, followed by the exact
  `200 {"code":"AUTHENTICATED"}` cookie receipt. Neither a bare 200 nor cached
  browser state establishes sign-in.
- Session hydration uses `GET /api/v1/auth/session` with same-origin cookies,
  no-store, bounded JSON and a five-second deadline. Recheck on navigation,
  visibility, page restoration and cross-tab invalidation. Late reads cannot
  restore an older state. No token or account/role identity enters browser state.
- Sign out uses confirmed authenticated context CSRF and bodyless
  `POST /api/v1/auth/logout`. Only exact `200 LOGOUT_COMPLETE` reports signed out.
  Lost responses, partial disabling and 202/503 results keep original-operation
  ownership and hide protected UI; no automatic retry or fence clearing.
- Fixed unauthenticated, expired, forbidden, unavailable, loading and recovery
  states render local messages. Unknown codes, extra fields and internal error
  details cannot render as error UI. Fixed credential denial remains separate
  from success, without authorizing a replacement attempt.

## Dashboard contract gap (requires owner review)

`/worker` and `/publisher` reuse existing routes. Publisher is the backend role
name for the Employer/Client product label; no new role or nine-role changes.

The reviewed session DTO contains **only** `code`, not roles, profile, actions or
dashboard records. There is no current browser-safe own-role/profile endpoint.
Consequently, an authenticated session shows **role-unverified**, not Worker or
Publisher authorization. Both shells remain locked. URL choices, local storage,
JWT decoding and caller-provided role fields are never trusted. 401/403/503 states
hide account actions; no fallback to a previous authenticated snapshot.

Member 2 needs to define a current, resource/disclosure-checked browser-safe
permission/profile contract before role-accepted routing or dashboard data can
be attached. Native `/internal/v1/users/me/profiles/:kind` is not a browser route.
The skeleton lists intended sections but loads no private data; "No records
loaded" is not a confirmed empty account. There are no fake metrics, balances,
applications, jobs or transactions.

## Deferred / gated

Step 4.2 and Steps 5–7: profile/application/contract dashboard resources,
Learning live-provider acceptance, PayHere live checkout, Chat redaction relay,
notification inbox, AI matching and production deployment. Service previews do
not establish authorization or live-provider readiness. Existing backend gates,
including metadata filters and production defaults, are unchanged.

## Evidence boundaries

Node tests cover strict session projections, status/role gating, bounded reads,
logout CSRF/confirmation and retained uncertain ownership. Playwright exercises
the real built frontend on desktop/mobile with explicit synthetic HTTP fixtures
for successful sessions and account mutations. Default-deny tests hit actual
unconfigured BFF handlers. This is not live Auth/DB/cookie delivery acceptance.
Existing admission tests retain their independent completion/replacement checks.

## Local verification

- `npm run test:ui-contracts`: 19 passed, including six new session/logout tests.
- `npm run test:admission-ui`: 29 passed.
- `npm run test:bff`: 301 passed.
- `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check`: passed.
- Full Playwright run: 102/104 passed. The desktop 768px axe scan reached its
  30-second test timeout; the mobile canonical-filter 400 assertion reached its
  five-second response-state wait. These are retained as full-run failures,
  not relabelled as a clean full-suite pass.
- Final focused run on the completed production build: 40/40 passed across
  desktop/mobile (seven new account/dashboard cases per project, existing
  bootstrap/reset/admission/default-deny/foundation/catalogue cases, and the
  768px accessibility case). Test ceiling was 60 seconds via CLI; assertions,
  request deadlines and committed test configuration were unchanged. Both
  earlier failed cases passed. Includes expiry after successful login: a later
  denial removes dashboard links and replaces historical success messaging.

No live Auth/DB/provider activation is established by these UI fixtures. The
first broad browser attempt overlapped a rebuild and was discarded after chunk
loading failures; the counts above refer to the subsequent stable-build run.
