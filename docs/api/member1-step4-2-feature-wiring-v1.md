# Member 1 Step 4.2 — feature read UI

Baseline `origin/main` at `d3737cd` (#379 merged). Frontend-only implementation;
no backend service, SQL, provisioning, environment, Docker/TLS/CI or activation
change. Step 4.1 session/custody and locked dashboard guarantees remain intact.

## Contract-backed views

| Page | Existing browser BFF read | Visible fields / boundary |
|---|---|---|
| `/jobs` | `GET /api/v1/jobs?q&after&limit` | Existing listing projections, cursor paging, loading/empty/error states. Anonymous selectors remain distinct from protected filters. |
| `/search` | `GET /api/v1/jobs` with explicit protected sort | Existing canonical category, district, shift, budget and keyword controls; exact AND selectors, no silent filter removal or anonymous fallback. |
| `/learning` | `GET /api/v1/learning/courses/:id` and `/:id/progress` | Unchanged `DomainSummary`: title where supplied, known state, revision, lesson/acknowledgement count and exact evidence. No lesson bodies, learner IDs, raw acknowledgements or inferred percentages. |
| `/payments` | `GET /api/v1/payments/:id` | Gross minor units/currency, version (including zero), hold state and recorded funding/approval/internal release booleans. Ledger state never confirms checkout or external payout. |
| `/chat` | `GET /api/v1/chat/conversations/:id/messages?after=0` | First authorized history page, plain text/timestamps, irreversible null tombstones within the mounted session scope. Sender IDs are not rendered. An empty page is not proof of an empty conversation. |

All new protected read forms reuse `createBrowserServices`, its strict projectors,
same-origin cookies, no-store, redirect rejection and bounded deadlines. They
require current Step 4.1 session confirmation before being mounted; an active
session does not grant resource permission. The BFF still authorizes every read.
Session checks, expiry, logout, quarantine, visibility and cross-tab changes
unmount the forms and their private results. Reference changes abort/clear older
reads; late responses cannot restore them. No protected data is persisted.

Feature links are available from the service workspace and locked dashboards.
Neither Worker nor Publisher role is inferred from a URL or browser storage.
Their dashboards remain role-unverified until a reviewed role/resource contract
exists. New read pages do not unlock private dashboard records.

## Explicitly unavailable — Steps 5–7 / owner contracts

- Learning path/catalogue lists, lesson bodies, enrolment, assessment and completion
  mutations are not attached. Course progress is self-reported, not certification
  or work eligibility. Missing custody/grants/protected freshness/restore providers
  remain unavailable. No SELECT-only provisioning is applied here.
- PayHere live checkout stays disabled in the UI. There is no existing browser
  checkout-intent status alias; the page does not fabricate one or treat a Payment
  record as an intent. Cutover flags and staging approval remain separate.
- `/notifications` is an honest inbox/list shell. No reviewed browser inbox list
  or mark-read route exists, so the shell performs no invented request and does
  not claim a confirmed empty inbox. Session loading and fixed-code denials remain
  visible. No recipient identifier is accepted; invalidation is not inbox content.
- Chat live redaction relay remains disabled. The new page does not create a
  socket or send messages, claim recipient delivery, infer gaps or keep a live
  synchronized conversation. History refresh is explicit and current server
  membership/disclosure remains required. Mounted tombstones cannot resurrect.
- AI attachment, nine-role defaults, production defaults and all protected gates
  remain untouched. No cutover, merge or deployment is performed.

## Error and test boundaries

Error UI uses local fixed messages for 401, 403, 400, 503 and recovery-pending.
Unknown/private response fields, arbitrary Learning states or evidence and raw
error objects cannot be forwarded into these views. Learning's existing browser
projection rejects lesson/learner fields. Legitimate course titles and message
text remain plain contract-backed content, not error detail or HTML.

Protected filter tests synchronize with the actual GET response and an explicit
`data-read-state`, then assert retained selectors and exact wire query. There
are no arbitrary sleeps, request-deadline increases or committed test-timeout
changes. Existing public/protected parser and BFF contracts are reused directly.

Successful browser data uses explicit synthetic HTTP fixtures against the real
built frontend. Default-deny checks use actual unconfigured BFF handlers. UI
fixtures do not establish live provider, Auth/DB/grant/restore, payment, inbox or
relay acceptance. Local command results are recorded below after verification.

## Verification results

- `npm run test:ui-contracts`: 23 passed, including four new feature-read tests.
- `npm run test:bff`: 301 passed (existing BFF/owner contracts and boundaries).
- `npm run test:admission-ui`: 29 passed.
- `npm run typecheck`, `npm run lint`, `npm run build`: passed.
- Full Playwright suite: **124/124 passed**, including 20 new desktop/mobile
  feature executions, existing session/lockout tests, exact filter requests,
  responsive layouts and axe scans. Normal committed test/assertion deadlines
  were used; no retries or focused rerun were needed. No axe-scan or
  filter-assertion timeout occurred in this run. Step 4.1's recorded historical
  timing sensitivity is not erased by this successful run.
- After extending response synchronization to the existing canonical-filter
  regressions, their focused desktop/mobile run passed **6/6**. Typecheck and
  lint passed again. This was verification of changed test assertions, not a
  retry of a failed full-suite case; runtime source/build were unchanged.
- `git diff --check`: passed. No changes to backend services, SQL/migrations,
  infrastructure/CI/TLS or ML code. Root edits, stashes and other worktrees
  were preserved; temporary logs, screenshots/traces and compiled test artifacts
  were removed after recording results.
