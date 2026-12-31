# Publisher Jobs authority binding v1

Base: `origin/main 1a247b8`, including #413. Opt-in, reviewed non-production
implementation only; no deployment/activation or literal grant registration.
The requester confirmed Member 1 co-signed #413 at
`e86f58c395abb1b48a3004f260572f517543b90a` for policy design only. Its unchanged
checkboxes do not mean accepting keys/issuer/provisioning or joint runtime
approval exists. Application/Offer, Contract, Admin and all other actions deny.

## Exact composition

[createPublisherJobsDashboard / bindPublisherJobsDashboard](../../apps/marketplace/server/upstreams/publisher-jobs-authority.ts)
return/attach the existing optional `LocalHostOptions.dashboardRecords`; no new
startup loader, URL-derived permission, configuration file or environment gate
is introduced. Normal startup is unchanged. Production/non-reviewed profiles,
absent ports and competing preexisting dashboard authority reject composition.

The reviewed host supplies `PublisherJobsOptions` with explicit
`profile: REVIEWED_NON_PRODUCTION`, native Marketplace origin, maxInFlight and
`registration: {issuerId,version,restoreEpoch}`. Literal values remain pending
registration/provisioning review. These are references, not self-authorizing
claims. Mandatory trusted `PublisherJobsPorts` are:

- `assertCurrent(registration)`: synchronous independent current registration,
  policy and protected restore authority; missing/unapproved/stale state denies.
- `resolve(ticket,budget)`: resolve that exact server-created READ_OWN_JOBS ticket
  to `{registration,ticket,grantId,grantVersion}` through the approved owner-policy
  issuer. Registration and ticket must match exactly. No grant is minted here.
- `requireCurrent(evidence)`: synchronous current check of the pinned immutable
  registration, grant/version, exact account/session/resource/operation, expiry
  and custody association. No network calls or stale-positive fallback.
- `owners(evidence,ids,budget)`: independently resolve current owner facts through
  the trusted Marketplace owner adapter, including authorization of empty lists.
  Do not give BFF database credentials or accept browser-provided owner facts.
- `requireDisclosure(evidence,budget)`: independently authorize disclosure of the
  original result; check the same grant again after asynchronous work completes.

Each permit has invocation-local frozen evidence, including original pagination,
binding/generation/fence and account/session. Independent grants cannot overwrite
one shared current-request slot. Existing BFF coordination reselects native Auth
and custody before disclosure, preserves five-second/byte limits and no-store,
and retains capacity while timed-out underlying work remains unsettled.
`profileFacts` is never consulted for permission. No positive policy provider,
revocation distributor or restore source is fabricated by this implementation.

## Persisted owner source and errors

[PublisherJobsOwnerSource](../../services/marketplace/src/publisher-jobs-owner-source.ts)
is an unmounted owner-host component, denied without `PublisherOwnerAuthority`.
That host must independently authenticate native session/action/grant and pin
account/session/invocation before invoking it. Its current local callback checks
the immutable request before/after SQL. The source reads only `id,publisher_id`
for at most 100 exact Job IDs and filters by verified account; it needs only
those column SELECT privileges, never UPDATE/INSERT/DELETE, DDL or ownership.
Use a bounded owner pool/statement timeout within the caller's original deadline;
aborted/late results deny disclosure. There is no new public HTTP owner endpoint.

- Native owner listing includes OPEN and CLOSED jobs. History read permission
  does not grant hiring/edit/reopen rights or depend on active profile facts.
- An independently authorized empty list is 200 with `items:[]/nextCursor:null`;
  empty rows still pass the source/list-scope and final disclosure checks.
- Exact foreign/missing IDs at the owner-source boundary share concealed
  `404 NOT_FOUND`. The browser list accepts no account/job selector (400 for such
  input); invalid returned foreign owner-list rows cause whole-page sanitized
  `503 AUTH_UNAVAILABLE/recovery:PENDING`, never filtered empty success or 404.
- Action-level denials remain 403. Other dashboard actions cannot dispatch.
  Authority/owner/storage/timeouts fail 503 without raw DB/provider details.
  Native Auth invalidity is not confused with service-proof configuration errors.

## Verification and remaining acceptance

- Focused adapter tests cover empty/closed owner pages, denied other actions,
  issuer/version/account substitution, foreign/absent owner facts, unavailable
  sources, revocation during awaited lookup, final withdrawal, independent grants,
  production denial and explicit optional host binding.
- [Native owner-source tests](../../services/marketplace/test/publisher-jobs-owner-source.cjs)
  use an actual separate restricted LOGIN, exact column privileges, observed
  PostgreSQL lock-wait revocation, foreign/missing 404 and sanitized permission
  failure. SQL proposals/active migrations/nine-role defaults are untouched.
- [Joint native integration](../../apps/marketplace/server/upstreams/publisher-jobs-native.integration.ts)
  uses real Auth signatures/session/replay and native Marketplace HTTP/SQL through
  a SELECT-only Marketplace LOGIN. It tests authorized empty, OPEN/CLOSED history,
  foreign exclusion/concealment, final withdrawal, dependency failure and actual
  persisted Auth revocation. Auth DB access is disposable test-owner access;
  BFF custody selection and policy/grant/current-control ports are explicit
  fixtures, not full encrypted-custody or independent deployed restore evidence.

Run normal `services/marketplace` tests with its existing disposable database URLs;
the owner-source test is included. Run `apps/marketplace` `test:bff`, `typecheck`
and `lint`; the new adapter tests use the existing glob. For native integration,
build Auth/Marketplace, apply native Auth migrations to a fresh owned
`gigzlk_auth_ci`, set a fresh owned `MARKETPLACE_TEST_DATABASE_URL` ending in
`gigzlk_marketplace_test`, then run from the web app:

```text
node --conditions=react-server --test server/upstreams/publisher-jobs-native.integration.ts
```

Temporary keys, accounts, sessions, schemas, roles and processes are cleaned by
the fixture. An outer disposable-cluster runner must independently track its
unique container name/ownership label before startup and remove only its own
resource, including failure paths. No external developer databases are intended.

Before accepting attachment, Members 1/2 must review the concrete owner adapter
and grant issuer/registration values; the independently owned revocation/restore
source and provisioning need owner acceptance. Joint restricted BFF encrypted
custody + native Auth/Marketplace evidence and explicit environment authorization
remain required. `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
Learning `005_read_locks.sql`, throwing Crew transport, User binding/production
defaults, Admin/MFA and Member 1 UI are unchanged. No merge or deployment.

Recorded local verification for this revision: **330 BFF tests**, **117 native
Marketplace tests**, **9 runtime tests**, and **6 joint native Auth/Marketplace
checks** passed. Native Marketplace build/no-emit typecheck/scoped source lint,
web typecheck/configured lint, new CJS syntax, relative doc links and whitespace
checks passed. Auth was compiled for the native integration; its complete unit
and HTTP suites were not rerun because no Auth source changed. Disposable
PostgreSQL fixtures and generated test keys were removed. Hosted CI is reported
on the PR revision separately; local results are not activation approval.
