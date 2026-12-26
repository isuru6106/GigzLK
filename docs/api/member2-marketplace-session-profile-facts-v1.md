# Marketplace browser session: verified profile facts v1

Baseline origin/main6a0f950 (#382/#383/#384). Marketplace-only bounded extension. Native Auth session schema/predicates and Admin are unchanged; no SQL migration, role/MFA model or dashboard-record API is invented.

## Exact browser response

GET `/api/v1/auth/session` retains200 `{code:"AUTHENTICATED"}` when the existing host has no profile binding. That response remains role-unverified. With an explicitly configured and currently authorized `LocalHostOptions.profileFacts` provider,200 is exactly:

```json
{"code":"AUTHENTICATED","profileFacts":{"version":"GIGZLK_MARKETPLACE_PROFILE_FACTS_V1","profiles":[{"kind":"WORKER","revision":4},{"kind":"PUBLISHER","revision":2}]}}
```

`profiles` contains0..2 unique current ACTIVE User-owned profile kinds, each revision1..2147483647. An authoritative empty result means both lookups confirmed no active profile; it does not mean an empty application/job/payment dashboard. No account/session identifiers, name, email, tokens, global roles, permissions, Admin audience, MFA or resource records are browser fields. Unknown/duplicate/forged fields, versions, Admin kinds and invalid revisions deny. Worker/Publisher are profile eligibility facts, not resource-action grants.

`packages/bff/marketplace-profile-facts.ts` defines the strict safe parser and authenticated-body allowlist. `readSession` preserves same-origin credentials, no-store request, redirect rejection, strict JSON/UTF8,1024-byte cap and5000ms deadline. The extension additionally requires response Cache-Control:no-store. Existing code-only legacy behavior is unchanged. Login cookie confirmation accepts only the exact old body or the same strict extension, keeping its existing4096-byte/5000ms bounds and original-operation fencing.

## Server verification and composition

1. The existing BFF session coordinator verifies the original authenticated grant/custody selection and native Auth session. Only the native accountId may select User facts; browser actor/role/MFA headers and body fields are not inputs.
2. `createUserProfileFactsClient` supplies a server-only adapter for existing POST `/internal/v1/users/eligibility`, exact `{accountId,kind}` for WORKER/PUBLISHER. It validates exact account/kind/eligible/revision, JSON/no-store/identity encoding and4096-byte bodies. Ineligible/withdrawn profiles are omitted; mismatches, service-proof failures and unavailable data fail closed instead of a successful empty set.
3. The host explicitly supplies the User origin, fresh service-assertion issuer and synchronous `assertCurrent` registration/disclosure/restore check. This is a separately reviewed User eligibility registration; Auth/BFF/Operations identities do not automatically grant it. No new endpoint, registration, signing key, env flag or accepting provider is installed by import/default startup. HTTPS is required except explicitly configured literal loopback HTTP for disposable tests.
4. Profile lookup has one1500ms bound across signing/two User calls; no retry. A callback ignoring abort cannot delay disclosure or dispatch after cancellation. Client capacity4 remains occupied until underlying work settles. Capacity/timing values are bounded implementation limits, not measured production approval.
5. After lookup, native Auth is rechecked against the same captured account/session, then durable custody is reselected for the original binding/generation/token. Independent local profile-disclosure authority is checked again immediately before response. Denial, expiry/revocation, disabled/stale custody or provider failure withholds all facts. Errors remain fixed AUTH_UNAVAILABLE503 or existing SESSION_UNAVAILABLE401; no raw provider/schema errors or credentials are logged/disclosed.

Profile facts are point-in-time reads, not an atomic cross-service permission lease. All existing Job/Application/Contract/other action and disclosure checks remain independent. Configured provider failure is unavailable; only an absent optional provider keeps the legacy role-unverified response.

## Presentation and denial

Marketplace's existing generation/AbortController fence publishes profile facts only from the current successful session read; refresh, visibility loss, logout, expiry/revocation and recovery invalidation hide/clear them. A matching workspace may display kind/revision as verified profile metadata. Every unsupported resource panel remains locked; no counters or placeholder records are returned.

Admin's source/readers/panels remain unchanged and locked. A legitimate Marketplace profile extension still maps to role-unverified in Admin. Admin/MFA/role/record extras reject. There is no accepting Admin Auth/session audience or MFA source on this baseline, and none is fabricated by this contract.

## Evidence and limits

Focused BFF/client/reader/browser tests cover Worker/Publisher facts, forged/extra Admin/MFA/unknown data, known account binding, expired/revoked/disabled sessions, lookup bounds and late disclosure. Existing Admin stale-response tests remain in place. Native User integration uses real PostgreSQL profiles, signed service verification and replay; restricted encrypted-custody BFF integration checks configured facts and unavailable provider. Native Auth in that custody fixture is explicitly synthetic; no joint production activation is claimed. User/migrations, native Auth schemas, Admin accepting paths,005, Compose/TLS/CI, protected flags and nine-role defaults are unchanged.

Formal User caller/key/disclosure registration, independent current authority and deployment configuration must be reviewed/provisioned before opting a real host into this provider. Dashboard record APIs and Admin/MFA require their own agreed contracts; this PR does not complete them.

## Verification on this increment

Passed:309 BFF tests,24 Marketplace UI-contract tests,29 admission UI tests,11 Admin unit tests,3 User service tests,1 native signed User/PostgreSQL profile integration and36 restricted-custody BFF integration cases. Focused production-build browser suite passed18 desktop/mobile cases, including the two new profile-fact/forged-Admin cases on each viewport. Browser HTTP routes in UI tests are explicit fixtures, not live auth acceptance. Both app production builds, typechecks and lints, User build and whitespace checks passed. Exact response/private-field tests include final profile-disclosure revocation, changed Auth account, expiry/revocation/local disabling, bounded delayed signing and retained client capacity. Existing unknown-field and stale-generation denial coverage remains in place.

The initial User fixture had expired during a pause; it was replaced with fresh task-owned PostgreSQL. The first custody attempt shared an extra database and correctly failed the cross-database role audit; the repository's dedicated isolated runner passed without changing any audit or privileges. Initial browser attempts had no installed Chromium; the locked browser was installed in OS-temp and the full focused18-case rerun passed. These setup failures are not relabelled as application-test success. Hosted checks are reported for the published revision. Temporary test resources/artifacts are removed after verification.

Contract sources: [marketplace-profile-facts.ts](../../packages/bff/marketplace-profile-facts.ts), [marketplace-profile-facts.ts](../../apps/marketplace/server/auth/marketplace-profile-facts.ts), [marketplace-profile-facts.integration.ts](../../apps/marketplace/server/auth/marketplace-profile-facts.integration.ts), [session-ui.ts](../../apps/marketplace/lib/session-ui.ts), [phase3-browser.ts](../../apps/marketplace/lib/phase3-browser.ts).
