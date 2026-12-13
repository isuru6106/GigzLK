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
