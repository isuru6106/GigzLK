# Member 1 dashboard records — BFF/UI implementation candidate

Baseline `origin/main` `5c4229b`, through #394; #387/#389/#390/#391/#392/#393/#394
are present. The merged Member 1/2 v1 document still says
`PROPOSED_FOR_JOINT_REVIEW` and its browser mappings were not mounted. This PR
implements the requested mappings as deny-by-default reviewable code; it does
not change that document to approved or provision accepting authority.

## Exact app-local exports and route attachment

- `apps/marketplace/lib/dashboard-records.ts`: `Selection`, `RecordKind`,
  `JobRecord`, `ApplicationRecord`, `OfferRecord`, `RecordPage`,
  `dashboardSelection`, `dashboardProject`, `nativeAssociations`, `readDashboard`.
  Models implement #391's exact allowlists. Native owner fields are validated
  before being projected away; browser DTOs reject extra/duplicate fields.
- `apps/marketplace/server/upstreams/dashboard-records.ts`:
  `DashboardRecordsOptions`, `DashboardTicket`, `DashboardPermit`,
  `DashboardSession`, `createDashboardRecords`.
- Optional `LocalHostOptions.dashboardRecords` is wired to
  `Phase3BffBindings.dashboardRead` through the existing reviewed local host.
  That host's encrypted custody/current native Auth selection supplies the
  account, session and server access credential, never request identity headers.
- Existing catch-all GET dispatch calls `phase3Bff().dashboard(request)` for
  `/api/v1/publisher/jobs`, `/api/v1/applications/me`,
  `/api/v1/jobs/:id/applications`, `/api/v1/applications/:id`,
  `/api/v1/offers` and `/api/v1/offers/:id`. No new writes or generic native proxy.

## Independent authority — no profile-facts permission

`dashboardRecords` is absent by default. Origins, profile kind/revision or an
`AUTHENTICATED` browser code cannot construct this binding. Current default and
production User profile-facts attachment remains untouched/denying. Existing
native permission/SQL ownership enforcement (#393/#394) is not bypassed.

An explicitly reviewed host must supply all required independent policy methods:

1. `assertCurrent`: independently protected current authority/restore state.
2. `authorize(ticket,budget)`: exact current `READ_OWN_JOBS` or
   `READ_APPLICATIONS` and persisted owner/participant scope. Return an exact
   ticket-associated grant ID/version, not profile eligibility. Tickets capture
   the original custody association, generation/fence, authenticated context/
   epoch, account/session, GET path and exact resource/pagination per invocation.
3. `requireCurrent(permit)`: synchronous current-grant check, repeated after
   waits and before dispatch/projection/disclosure. Promises fail closed.
4. `requireAssociation(permit,rows,budget)`: verify persisted associations before
   private fields are removed. Publisher job applications require exact persisted
   job ownership **even for an empty page**. Application detail's publisher branch
   requires the captured application's persisted job/publisher association, not
   just a foreign applicant ID or selected Publisher workspace.
5. `requireDisclosure(permit,budget)`: recheck the exact original scope after IO.
   Native Auth/custody is independently reselected and compared again before
   returning any result. This is point-in-time checking, not atomic revocation
   fencing or a permission/revocation lease derived from profile metadata.

All methods are mandatory; no default accepting implementation is supplied.
Real grant registration, current policy/association provider composition and
environment-specific review remain owner integration requirements. This is a
server-only port, not a new receiving wire proof or a browser permission field.
Only server-held user access is sent to native Marketplace, which independently
verifies the Marketplace audience/session/action and SQL ownership predicates.
No browser identity header, account query, profile revision or Admin/MFA input
can select the account or unlock records.

## UI, projection and error behaviour

- Profile `kind`/`revision` remains a separate metadata display. It causes no
  automatic record read. Authenticated users explicitly request reads; every
  such request is independently authorized server-side, including history for
  withdrawn/missing profiles when independently allowed. Profile absence or
  revision is not treated as a record permission/revocation lease.
- Publisher: owned OPEN/CLOSED jobs and exact job application pages. Worker:
  own applications. Both: participant application details and **Offers for this
  account**, including detail and observed expiry. No workspace partition is
  inferred from exposed party IDs; party IDs are never browser fields.
- No messages/terms/account IDs/request IDs/credentials/role claims/raw Contract
  terms are serialized. No joined job titles, counts-as-totals, balances, fake
  records or inferred assignment IDs. Accepted records do not establish funding,
  work completion, operational readiness or permission to mutate.
- Only exact authorized `200` pages show an empty state. `401` prompts re-auth
  while preserving recovery restrictions. `403` and concealed `404` share a safe
  generic UI message. Storage/authority/timeout/invalid DTO failures are sanitized
  retryable `503 AUTH_UNAVAILABLE`/`recovery:PENDING`, never empty success. Native
  service-proof failures stay 503 rather than being relabelled invalid user login.
- Exact pagination: initial20, allowed1..100, lowercase UUID cursor, ascending
  unique IDs, last-row cursor only for a full page with another row. Unknown/
  repeated keys, browser identity/filter/sort parameters and malformed echoes
  are rejected. UI offers page size, next page and first-page reset, not totals.
- The five-second monotonic coordinator horizon includes role/restore preflight
  and is propagated server-side without new wire fields. Browser reads have
  their own five-second cap; strict UTF-8/JSON and 131072-byte response limit,
  no-store, redirect rejection and abort/generation fences are retained. Capacity
  remains charged until underlying work settles after timeout; no automatic retry.
- Session checks/loss, workspace or selector changes unmount/abort/clear private
  results. Contract dashboard attachment, Admin/MFA and all unsupported records
  remain locked; no generic Contract/Operations grant reuse or dashboard writes.

## Evidence boundary and unchanged gates

Tests use real app parsing/dispatch/projection plus explicit independent session
and policy fixtures; a loopback HTTP case exercises the actual native path and
credential/header isolation. Native SQL ownership/error fixes are the merged
#393/#394 evidence, not rerun DB provisioning in this PR. Browser success data is
synthetic contract data, not live owner/grant/DB acceptance. Default-deny checks
exercise the unconfigured routes and profile-facts-without-record-binding case.

No changes to `services/*`, migrations, `005_read_locks.sql`, infrastructure,
Admin/MFA, default User profile-facts binding, `DOMAIN_ATTACHMENT_READY=False`,
`CHAT_REDACTION_RELAY_ENABLED=false`, production gates or environment secrets.
No deployment, runtime activation or automatic merge.

## Local verification

- `npm run test:bff`: **319/319 passed**. Includes nine new gateway tests and
  one profile-facts-without-dashboard-authority composition test. Cases cover
  exact captured grant/session, empty Publisher ownership checks, private-field
  projection, user vs service-proof errors, revoked disclosure, malformed/oversized
  responses, expired inherited deadline, retained timeout capacity and real
  loopback HTTP route/header isolation. Session/policy/native records are fixtures,
  not independently provisioned live grants or real Marketplace PostgreSQL data.
- `npm run test:ui-contracts`: **28/28 passed**, including four new dashboard DTO,
  pagination, ownership/projection and browser-error tests.
- `npm run test:admission-ui`: **29/29 passed**.
- Full Playwright browser suite: **150/150 passed** on desktop/mobile, including
  22 new dashboard executions. Profile facts alone cause no automatic fetch and
  actual unconfigured BFF reads stay503; positive records/empty pages are explicit
  sanitized HTTP fixtures. Session loss removes metadata and pending records.
  Existing filter synchronization, accessibility and lockout regressions pass.
- Marketplace production build, typecheck, lint and `git diff --check`: passed.
  No browser timeout or focused rerun was needed.
- Only this isolated worktree was changed. Root edits, other worktrees and
  stashes were preserved. Temporary logs, traces/screenshots, reports and
  compiled test artifacts were removed after recording the results.
