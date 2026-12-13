# Phase 2 Slice 1a — native Marketplace adapter composition

Base: `602d99baf89037a1eabb3c9a232883064959613c` (13 December 2026).
This PR delivers the first bounded code milestone, not the complete Slice 1.

## Delivered

`createReviewedMarketplaceComposition(settings, policy)` builds actual
`AuthJwksResolver`, two separately audience-bound RS256 assertion signers,
`AuthSessionCurrentAuthority` and `UserProfileWriteAuthority`. Supply its result to
`createMarketplaceApp(runtimeConfig(env), composition)`. No background worker starts.
No accepting adapter is selected by import, normal CLI startup or a boolean alone.

The explicit `REVIEWED_NON_PRODUCTION` profile and complete typed settings are
required. `DISABLED` remains the default; production rejects the factory/profile.
Auth key discovery/session check must share a reviewed origin. Existing exact
paths, HTTPS-or-loopback restrictions, no redirects, byte caps and 30-second
fresh assertions remain enforced. Configuration and authority methods are pinned;
verified principals are copied/frozen per invocation. Promise-returning local
checks fail closed.

An independently supplied **synchronous local** policy must check current
registration/version, domain permission and any required restore/experiment fence.
There is no accepting policy implementation in this PR: session validity, signing
keys, profiles and environment flags never supply that authority. Missing policy
fails construction. The fixture policy is labelled synthetic and never imported
by runtime source. User profiles remain authoritative for eligibility, while
Marketplace SQL retains ownership, revisions, capacity and idempotency checks.

Policy is rechecked after downstream waits and before leaving authorization.
This is a point-in-time pre-domain boundary, **not** a domain-commit/revocation
fence. Marketplace mutation race policy/under-lock integration remains a blocker
before real accepting wiring. Existing Contract under-lock checks and JNP driver
pre-COMMIT/post-cleanup barriers are untouched.

Reviewed-composition readiness probes actual Auth/User readiness and a freshly
validated JWKS response, with 3-second limits and bounded response bodies. User
must report its business composition enabled. Readiness does not prove operation
grants and never supplies them. Liveness/disabled route boundaries are unchanged.

## Configuration and grant boundaries

These are exact constructor fields, **not additional implemented environment names**:

```ts
const composition = createReviewedMarketplaceComposition({
  profile: 'REVIEWED_NON_PRODUCTION',
  accessIssuer: reviewedAccessIssuer,
  authJwksUrl: reviewedAuthOrigin + '/.well-known/jwks.json',
  authSessionCheckUrl: reviewedAuthOrigin + '/internal/v1/auth/session/check',
  userEligibilityUrl: reviewedUserOrigin + '/internal/v1/users/eligibility',
  caller: { issuer: reviewedMarketplaceIssuer, subject: reviewedMarketplaceSubject, kid: registeredKid },
  authAudience: reviewedAuthAssertionAudience,
  userAudience: reviewedUserAssertionAudience, // distinct from Auth audience
  privateKey: securelyLoadedRuntimeKey, // never serialize or commit
}, independentlyReviewedLocalPolicy);
const app = await createMarketplaceApp(runtimeConfig(env), composition);
```

No real key, registration, grant or environment has been provisioned.

| Consumer | Existing receiver/configuration; permitted scope | This increment |
| --- | --- | --- |
| Marketplace backend | `AUTH_ASSERTION_KEYS_FILE`: array of `{issuer,subject,audience,keys:[{kid,pem}]}`; `AUTH_MARKETPLACE_SERVICE_ISSUER` grants only `POST /internal/v1/auth/session/check`. User's `TrustedMarketplaceService` independently binds issuer/subject/User audience/public keys to eligibility POST. | Actual client composition; identities/audiences must match reviewed deployment registrations. Synthetic test identities are not templates for production grants. |
| Operations | Agreed local issuer/subject `urn:gigzlk:local:service:operations`; Auth audience `urn:gigzlk:local:auth`; delegated user audience `marketplace`. Contract audience `urn:gigzlk:local:contract`, `READ_ASSIGNMENT` only. | Existing scopes unchanged; no login/acceptance/completion/payment authority added. |
| Marketplace BFF | Existing `AUTH_MARKETPLACE_BFF_ISSUER` is separate from backend issuer. | Browser continuity, payload/context proof, login issuance and replacement-readiness authority remain pending/default-deny. No accepting example grant. |
| Contract | Existing independently registered Operations assignment lookup receiver. | No new Auth session-check issuer or accepted-offer transport grant invented. |
| Payment | Separate authority/approval/disclosure contract required. | Disabled/pending; Operations grants cannot be reused. |
| Member 4 Learning/Crew/ML/Notification | Distinct identity, action/resource and disclosure contracts required for each consumer. | Disabled/pending; no broad wildcard registration or inferred assignment authority. |

`AUTH_RECOVERY_REGISTRATIONS_FILE` retains its exact recovery-only schema:
`{restoreEpoch,registrations,budgets}`, with each registration scoped to the fixed
POST admission-cancel path, `CANCEL_LOGIN / EXACT_ADMISSION / INDEPENDENT_WORKER`.
It is not a login, User, Marketplace or Contract policy file. Leave it absent where
unprovisioned. `MarketplaceLoginIssuanceAuthority`, normal
`AuthAdmissionFenceAuthority` and `RecoveryRestoreAuthority` retain denying wiring.
Only the existing reviewed owned JNP composition may supply its experimental
fence; a key file/profile cannot establish protected restore safety.

## Budgets and dispatch

Existing client budgets include signing through receipt/strict validation, with
no hidden business retries: Auth session call 3000ms, User eligibility call 3000ms,
JWKS retrieval 3000ms. A mutation can require initial JWT discovery plus middleware
session check and action-level Auth/User checks (up to four bounded network phases,
12000ms total network allocation without CPU/SQL/queue allowances). This is **not**
a newly accepted end-to-end deadline. A shared ingress/request budget, aggregate
capacity and SQL mutation boundary still need joint agreement/implementation.
Readiness probes run in parallel and start no domain mutation.

No changes to Kafka registrations/publisher profiles, outbox controls or migrations:
controls remain disabled with no configured budget. Existing publication is owned
fixture-only, acknowledged, at-least-once and stable-identity on uncertainty.
Contract acceptance still emits no activation/completion event.

## Verification

- `node infrastructure/member2/check-core-spine.cjs`: owned PostgreSQL/Kafka,
  unit/HTTP/runtime suites, role rehearsal and actual native-composition test.
- Native test: `cd services/marketplace && node --test test/reviewed-runtime-integration.cjs`
  after building Auth/User/Marketplace and migrating an owned `gigzlk_auth_ci`.
  The harness supplies exact owned database URLs; never use a shared database.
- Added `reviewed-runtime-integration` CI job uses ephemeral PostgreSQL and real
  Auth/User/Marketplace controllers, signing, JWKS, session state, replay and SQL.
- `node infrastructure/member2/lint-core-spine.cjs`; service `npm run build` scripts.
- Auth `npm test -- --runInBand`, `npm run test:e2e -- --runInBand`,
  and `node services/auth/scripts/check-refresh-persistence-review.cjs` separately.

Real integration covers exact idempotent publication/outbox, denied domain policy,
wrong issuer/audience, profile withdrawal, unavailable dependencies and revoked
sessions. Domain/restore policy, ephemeral registrations and initial account/session
provisioning remain fixture inputs; no browser login or live grant acceptance is
claimed. The existing offer/Contract integration remains separate, not an HTTP
handoff implementation or a combined browser-to-Payment flow.

## Exact next dependencies

- Members 1/2: approved browser/context/payload and independent recovery authority.
- Members 2/3: accepting domain permissions, mutation validation/commit boundary,
  and accepted-offer handoff/activation/completion lookup schemas and disclosure.
- Member 4 with service owners: receiving registrations, provisioning/revocation,
  shared budgets/deadlines and independently protected restore authority.

Next bounded step: agree the specific Marketplace mutation policy/commit boundary,
then attach that policy and a reviewed exact accepted-offer transport; preserve
original handoff identity on uncertain responses. Do not enable the whole slice.

### Recorded results — 13 December 2026

Passed locally at this increment:
- Auth: 884 unit tests / 60 suites; 86 HTTP / 9 suites; 90 isolated PostgreSQL groups;
  Prisma generation/build, maintained source/test lint and production typecheck.
- User: 3 tests + 9 runtime; Marketplace: 55 + 9; Contract: 15 + 9.
- New native-composition integration: 9 tests (including parent), actual HTTP/JWKS/
  signature/replay/session/profile/publication persistence with synthetic domain/restore policy.
- Existing real Kafka test, six persisted Auth checks, assertion checks, User and
  offer/Contract handoffs, and three-database/six-role isolation passed.
- Core source lint, strict service builds/typechecks, CJS syntax, CI YAML parse and
  whitespace checks passed. Hosted CI results are separate and not claimed here.

The native combined flow uses fixture-owner database connections. Restricted-role
isolation is verified separately; it is not evidence of this entire composition
running simultaneously under restricted deployment writer roles. No browser login,
HTTP accepted-offer handoff, Payment release, new Kafka registration, restore-authority
acceptance or environment activation was exercised. No JNP native runner was rerun
or its previously recorded Windows startup limitation claimed resolved.

## Slice 1b — bounded authority and dispatch delta

Continues Slice 1a without rebasing/replacing `d809710`.

- Offers now accept an optional **local synchronous** `OfferMutationAuthority`.
  The native Marketplace composition always installs a denying-or-reviewed adapter:
  absent `ReviewedMarketplacePolicy.assertOffer` denies offer creation/decisions.
  Legacy internal domain callers remain compatible; they are not runtime grants.
  Context pins the verified principal, internal operation, resource, expected
  revision and mutation/disclosure stage. These labels do not create wire grants.
- Existing job → application → offer lock order is retained. Current local policy
  is checked after lock waits, before protected writes and before COMMIT submission.
  Exact committed retries require disclosure checks without re-running transition
  eligibility/capacity logic or adding a second handoff. New mutations still check
  existing ownership, revision, lifecycle, expiry and capacity invariants.
  Disclosure is checked again after confirmed COMMIT; denial withholds the result
  without rolling back a known commit. No physical-commit-before-expiry guarantee.
- `createReviewedContractComposition` binds the **existing Operations lookup-only**
  verifier to the runtime's pool. Actual signature/audience/path/replay admission
  happens once against a copied request. An immutable request-local association
  permits current resource/expiry checks after SQL without consuming replay again.
  Permission loss during a real lookup lock wait withholds the response. The HTTP
  projection remains the existing seven fields (`revision` and
  `acceptedContractRevision` distinct), never raw terms/approval data.
- Both outbox workers now require enabled controls when claiming, before dispatch
  and at conditional settlement. Disabling during broker acknowledgement leaves
  the original event pending. Capture controls/migrations remain disabled by default.
  These checks do not retract an already transmitted Kafka message or establish an
  atomic control-toggle/broker fence. No production/non-prod registration is added.

`Offers` local checks require an independently accepted authority/eligibility fence.
They do not turn pre-transaction remote Auth/User observations into an atomic
cross-service decision. The native runtime keeps missing Offer policy denied.
Jobs/drafts/Application general mutation guards and full current saved-result
policy remain unfinished; their existing Slice 1a boundary must not be advertised
as complete Slice 1b mutation/commit integration. This PR remains Draft.

### Exact remaining contract decisions

- Members 2/3: accepted-offer HTTP operation/grant and exact-operation recovery
  schema/idempotency semantics. Main exposes only a persisted handoff and internal
  Contract source port. No reviewed `contractRevision` owner/wire alias was found;
  existing accepted-contract revision is 1 and must not be guessed from offer revision.
- Members 2/3: Jobs/Applications/Offers external authorization/eligibility fence,
  local revocation ordering and full saved-result disclosure policy. Remote calls
  remain outside domain locks; no unreviewed in-transaction network call is added.
- Members 2/3/4: creation versus activation/completion/Payment lookup grants and
  exact approval bindings. Operations READ_ASSIGNMENT supplies none of them.
- Members 1/2/4: browser/context/payload and independent restore authority; unchanged.
- Member 4/service owners: reviewed Kafka topic/schema registrations and aggregate
  execution budgets. Publisher construction is still owned-fixture-only; no worker starts.

### Auth public-key template

`services/auth/config/examples/operations-assertion-keys.template.json` contains
only the agreed local Operations issuer/subject and Auth audience. Replace its
public-PEM placeholder with the reviewed public key before setting
`AUTH_ASSERTION_KEYS_FILE`; unrendered input deliberately fails the actual parser.
`AUTH_OPERATIONS_SERVICE_ISSUER=urn:gigzlk:local:service:operations` retains only
POST session-check permission. An ephemeral-key parser test validates the rendered
schema and confirms normal restore still denies. No private key is committed.

The consumer scope matrix above remains authoritative for this increment: BFF,
Marketplace backend, Contract, Payment and Member 4 consumers are separate; no
new active examples/grants are invented for pending actions. Recovery registrations
remain a separate cancellation-only manifest, absent unless independently provisioned.

### Slice 1b verification (13 December 2026)

Auth 885 unit tests / 61 suites and 86 HTTP / 9 suites passed; the added public-key
template is validated through the actual parser with a disposable public key.
The isolated Auth PostgreSQL review runner passed all 90 groups. Maintained lint,
strict builds/typechecks and final owned Core PostgreSQL/HTTP/Kafka results are
recorded in the PR. No shared database or broker was used.

The first completed Core run after these regressions passed Marketplace 60 tests,
Contract 17, User 3 and each service's 9 runtime checks, native composition 9,
actual Kafka and separate role isolation. A later repetition under concurrent
build load hit the unchanged 10-second entry-point startup test deadline; that
failed attempt is not counted as passing or a reason to relax runtime budgets.

HTTP replay limit: existing entry-point Auth/User authorizers still perform their
operation-level eligibility check before reaching Offers. The new domain hooks do
not yet distinguish a saved-result disclosure request before that remote check;
a post-withdrawal HTTP replay is not claimed enabled. Its exact policy and binding
remain part of the gated saved-result contract, not proof supplied by signing keys.

Final execution limit: the serial repetition also timed out in the unchanged User
real-entry-point 10-second startup test. No deadline was increased. The harness
now supports explicit `--skip-runtime-tests` for focused PostgreSQL/HTTP/Kafka
verification; it prints SKIP for each runtime suite and a distinct focused footer.
This does not replace the full runtime suites, which remain enabled by default
and in CI. Final-head full runtime revalidation remains incomplete; keep Draft.

The focused repetition subsequently hit the unchanged migration advisory-lock
timeout in concurrent unrelated Marketplace test-file setup; the new Offer race
regressions passed in that run. Marketplace/Contract test files now execute with
`--test-concurrency=1` to avoid that fixture contention. Deliberate within-test
concurrent transactions/observed lock races and all production deadlines are retained.

Hosted checkpoint: all 13 checks returned for exact implementation commit
`071967d17e9f882ccda87a9eb4483696727ace3d` completed successfully, including
reviewed-runtime-integration, both runtime jobs, role isolation, handoffs and
refresh-persistence-review. This is exact-head CI evidence, not activation approval
or evidence for later commits. Remaining Slice 1b contract/authority gaps keep Draft.
