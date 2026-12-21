# Auth continuity, reset delivery and custody policy v1

Status: **APPROVED — policy-design agreement only**. Member 1 and Member 2
approval recorded against revision `4abb09f976e293bd2febc2214eb965fc893e1a1b`,
as supplied by the project owner. **No runtime activation approved.**
Original policy baseline: main `374188ba83ef1cc4e57676bbc9cfb5bf10cab65e`.
Implementation reconciliation: `22ac497d14a52e2bbb3f0f913d087704364e7d6e`,
21 December 2026, through merged #363. Recorded policy-design approval is unchanged.
The [owner-supplied final local PASS](../project-management/phase-delivery-checklist.md#phase3-local-e2e)
closes only its ephemeral scope; no harness was rerun by this documentation PR.
Design approval does not establish implementation/test acceptance, implemented
capabilities, permission to provision grants or environment activation approval.
All normal runtime, restore and production gates remain default-denying.

## 1. Browser continuity and payload authority

| Decision | Local / Integration | Production |
|---|---|---|
| Browser boundary | One explicitly configured BFF origin; exact Origin and Fetch Metadata checks. No credentialed wildcard CORS. | Owner-approved HTTPS origin; same restrictions. |
| Session cookie | Opaque server-custody selector; HttpOnly, SameSite=Lax, Path=/, no Domain. Secure may be omitted only on explicit loopback HTTP tests. | HttpOnly, SameSite=Lax, Secure, Path=/, no Domain. Session lifetime cannot exceed authoritative session/custody expiry. |
| CSRF | GET `/api/v1/client-context` before **every** mutating browser request, including POST login, logout, register, reset and applications; present returned token in `X-CSRF-Token`. | Same; TLS does not replace CSRF. |
| Payload validation and authority | Strict endpoint-specific DTO/schema validation, duplicate-key rejection and size bounds are necessary validation only. They do not replace `requirePayloadBinding` / `requireVerificationBinding` authority. | Same; PayloadProofV1 is implemented for explicit local composition (#350/#351), but production registration/acceptance remains required. No client-selected actor/role/session/grant is trusted. |
| Credential custody | Access/refresh credentials and signing keys stay server-side; no browser JS, localStorage, sessionStorage, URL, logs or `NEXT_PUBLIC_*` exposure. | Same; secret values never enter frontend builds. |

The host-only session cookie above is distinct from the separately scoped
`__Host-gigzlk-recovery` cookie, which must retain `SameSite=Strict` (and its
separate host-only, Secure, HttpOnly, Path=/ requirements). The Lax session rule
does not replace or relax recovery custody. Paired durable cookie delivery is implemented in the explicit local BFF host
(#355/#359): pending receipt 202 then confirmed AUTHENTICATED 200. Normal/default
and production accepting delivery stay denied.

CSRF tokens are bound to the independently verified session or **pre-authentication
continuity context**, action audience and origin; they are not access tokens or
permission grants. Missing, foreign, expired or superseded tokens deny before
mutation. Rotate continuity and CSRF bindings on authentication/security changes;
reject fixation and old-context reuse. Logout must durably disable local access
before success; uncertain Auth revocation remains explicitly pending.

**Shared bootstrap/proof contract is implemented for explicit local composition**
(#350/#351/#355/#359). This supersedes the original pending-contract statements:

- `apps/marketplace/server/auth/preauth-context.ts` defines PreauthContextStore;
  `postgres-preauth-context.ts` implements its exact lifecycle with database-time
  checks. Selector/context/per-context epoch are 43-character opaque base64url IDs;
  the independently protected restore/control epoch remains separate.
- GET `/api/v1/client-context` retains authenticated-custody handling and supports
  explicit local pre-auth bootstrap/confirmation. Success is exactly
  `{csrfToken:string}`. Host-only gigzlk-preauth uses Expires-only semantics;
  database expiry remains authoritative. Context TTL 15 minutes and CSRF maximum 5 minutes are
  implemented bounds, not measured production capacity approval.
- Cross-tab first-contact serialization, cookie confirmation before credentials,
  appended per-tab CSRF digests and immutable original-operation association exist.
  Fetching another CSRF token must never replace/clobber unresolved operations.
  Missing/stale custody/control or exhausted retained capacity denies.
- `apps/marketplace/server/auth/payload-proof.ts` re-exports the shared
  `services/auth/src/phase3/payload-proof-v1.ts`; golden vectors are
  `services/auth/test-fixtures/payload-proof-v1-golden.json`. Canonical bytes and
  independent issuer/key/audience/current-authority/replay checks are implemented.
  DTO validation still cannot replace requirePayloadBinding/requireVerificationBinding.
- Login/register/reset use the same original continuity context and authorized
  proof. Flags alone cannot supply accepting receivers, restricted roles or
  independent restore authority; normal/default startup stays denied.

Production registrations, provisioning/restore operators, budgets and acceptance
remain separate. Do not bypass CSRF or derive action authority from parsed DTOs.

Acceptance: forged actor/role fields, unknown fields, missing/foreign CSRF, foreign
Origin, fixation and stale cookies produce zero upstream mutations; browser
responses and bundles contain no raw access/refresh credential or signing key.
Repeat requests after uncertainty retain original durable operation identity.

## 2. Password-reset delivery and lifecycle

- Auth generates at least 32 cryptographically random bytes per reset token.
  Persist only its purpose-separated SHA-256 digest in Auth reset storage, bound
  to the account and credential/security generation. Never persist the raw token
  in account records, traces, analytics or operation results.
- Expiry is exactly 30 minutes from authoritative database issuance time; validate
  again after lock waits. Consumption, credential update, generation increment,
  access-session invalidation and refresh denial commit atomically. One winner
  consumes a token; replay, expired and superseded tokens deny with no update.
- A newly accepted request atomically invalidates all previous tokens for that
  account. Sending an older delayed email cannot revive its token. Invalid input
  does not rotate an account token. A reset cannot revive disabled accounts.
- Request returns generic `202 {"code":"RESET_REQUEST_ACCEPTED"}` regardless of
  account existence, account state or per-email throttling. This means a request
  was accepted for policy processing, **not** that an email was delivered.
  Completion returns `200 {"code":"PASSWORD_RESET_COMPLETE"}` only after a
  confirmed authorized commit; invalid/expired/used tokens share one public
  invalid-reset result. Uncertain commits are not reported as rollback/success.
  The generic service browser client accepts only 200 and cannot be reused
  unchanged for reset request 202. The separate account handler implements this
  distinction (#347/#351), without treating request acceptance as delivery.
- Implemented v1 local rate bounds (#347/#350): at most 5 requests per normalized-email identity per
  rolling hour and 20 requests per client IP per rolling hour. Count non-existent
  addresses identically; email suppression retains the generic202. IP throttling
  may return429 independent of account existence. No raw email in rate-limit
  keys/logs: use a separate keyed digest. Trust proxy-derived IP only from an
  explicitly trusted ingress. Production still needs environment-specific sign-off and load/abuse
  validation; these limits are not measured production capacity defaults.

| Delivery | Local / Integration | Production |
|---|---|---|
| Transport | Explicit local mail sink (Mailpit/MailHog) or disabled-by-default test adapter, synthetic recipients only. | Environment-configured SMTP/transactional provider; verified sender and TLS; no fallback sink or fake-success adapter. |
| Failure | Tests must observe actual sink acceptance or explicit disabled/unavailable outcome. | Missing/invalid provider configuration fails readiness/dispatch closed. Global dependency failure may return generic503 uniformly for all accounts. Never mark delivery successful without evidence. |
| Retry/recovery | Inject deterministic clock/provider failures. | Durable original delivery identity; provider uncertainty must reconcile before resend; no replacement reset transaction. |

Member 3 owns the accepting email adapter/submission/lookup/recovery interface.
Raw tokens necessarily exist transiently to construct the email; default is no
raw reset-token persistence. Any durable email payload requires a separately
reviewed encrypted, restricted, short-lived delivery-custody contract before use;
Auth's digest-only rule is not permission to store plaintext in a mail queue.
Do not activate reset while this delivery/recovery contract is missing. Browser
reset URLs must be approved same-origin paths with token redaction/no analytics.
On page entry, promptly remove token-bearing URL data using history replacement;
retain the token only transiently in the reset flow, never browser persistent
storage. Page load, link preview or navigation must perform **no automatic token
consumption or credential change**. Require explicit user submission before any
reset exchange/consumption, with the reviewed CSRF/context/payload binding. Apply
no-store and no-referrer policy; fail closed if safe handling cannot be established.

Implemented browser DTOs are `{email}` for reset request and
`{token,newPassword}` for confirmation. Strict fields and native receivers are in
`apps/marketplace/server/auth/account-http.ts` and
`services/auth/src/phase3/phase3-auth-ports.ts`. Invalid/expired/used/superseded
reset tokens map uniformly to 400 INVALID_RESET_TOKEN; uncertainty maps to
503 PASSWORD_RESET_UNCONFIRMED with recovery PENDING. Independently durable
request acceptance precedes account-specific issuance/delivery (#347/#350).
Scoped Notification submit/read/cancel, replay/producer/grant enforcement and
restricted encrypted delivery custody are implemented for local composition
(#345/#353/#354/#357), not blanket production SMTP or business dispatch approval.

Acceptance: concurrent consume has one winner; new-request/consume races serialize;
expired-token lock wait denies; old queued email cannot reset; unknown/existing
accounts have identical request shape/status, with no existence-bearing errors;
provider outage cannot manufacture delivery or expose account existence.

## 3. Deployment keys, JWKS and durable custody

Auth exclusively owns **access-token** private signing keys. BFF and downstream
services receive public verification material only. Service-to-service assertion
issuers have separate scoped keys/registrations; possession of an access key or
session-check permission does not authorize domain mutations.

Auth publishes public keys at `/.well-known/jwks.json`; JWT header `kid` selects an
allowlisted RS256 public key. Verify signature, algorithm, issuer, audience,
expiry/not-before and current session/resource authority. Never follow token
`jku`/`x5u`, accept arbitrary algorithms or trust decoded claims alone.

Proposed cache policy (both environments): trusted configured JWKS source only,
2-second total fetch deadline, 300-second hard cache lifetime, single-flight
refresh and at most one unknown-kid refresh per issuer per30 seconds. Unknown kid,
malformed/duplicate keys, expired cache or unavailable required authority deny;
no indefinitely stale cache. Production uses verified TLS and bounded body/key
counts (64KiB, at most4 keys). Tests use isolated pinned fixture origins only.
These are proposed implementation limits, not existing runtime guarantees.

| Custody | Local / Integration | Production |
|---|---|---|
| Key provisioning | Ignored local configuration and mounted ignored key files; synthetic keys only; no source-controlled key material. | Managed secret store materialized as read-only secret files, or restricted read-only secret volume; named operator owns provisioning/revocation. Runtime cannot provision/revoke its own grants. |
| Rotation | Test dual-kid overlap, old/new token verification and unknown-kid denial. | Publish old+new public keys before new signing; wait a full cache lifetime before switching. Retain old public key until all old tokens plus reviewed clock skew expire; emergency revocation overrides overlap. Remove old private signing access after switch. |
| BFF custody | Real durable custody or explicitly labelled isolated test fixture. | Encrypted server-side credentials, separately controlled encryption key/version, restricted runtime role and durable mutation identities; encryption/rotation/retention/restore contract must be reviewed. |

Restored application data cannot authorize its own activation or revive revoked
sessions/tokens. Independent rollback-protected restore authority and explicit
fencing/reconciliation are required. Unresolved operations retain original
identity and evidence; no automatic expiry or cleanup unlocks them.

### Exact configuration names and implementation status

All entries below are names only, with **no secret values**. They are server-only.

| Owner | Names | Status / meaning |
|---|---|---|
| Auth | `AUTH_ACCESS_SIGNING_KID`, `AUTH_ACCESS_PRIVATE_KEY_FILE`, `AUTH_ACCESS_PUBLIC_KEY_FILE`, `AUTH_ACCESS_TOKEN_ISSUER` | Existing access-signing loader inputs; files remain outside Git. Missing/partial configuration cannot enable signing. |
| BFF | `MARKETPLACE_BFF_ORIGIN` | Existing exact origin input; alone grants no authority. |
| Gateway | No new Auth secret env names | Existing private gateway mounts `/run/secrets/gateway_certificate` and `/run/secrets/gateway_private_key`; public-key verification stays upstream. Never mount Auth signing private key into gateway. |
| Email owner (Member 3) | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_TLS_MODE`, `EMAIL_DELIVERY_ENABLED` | Existing Notification adapter settings; delivery defaults disabled. |
| Email policy portability | `EMAIL_FROM` | Requested proposed alias only; current adapter consumes `SMTP_FROM`. Owner must implement explicit mapping, rejecting conflicting values, before documenting this as supported. |
| Auth isolated rotation | `AUTH_ACCESS_VERIFICATION_KEYS_FILE` | Implemented reader/JWKS verification ring (#342), restricted to test/development. Signing uses current key only. Production rotation/custody acceptance remains open. |
| Proposed BFF verification | `BFF_AUTH_JWKS_URL`, `BFF_AUTH_TOKEN_ISSUER`, `BFF_AUTH_TOKEN_AUDIENCE` | Proposed trusted verification config; existing typed adapters need reviewed wiring, not presumed env support. |
| Proposed BFF encrypted custody | `BFF_CUSTODY_KEY_ID`, `BFF_CUSTODY_KEY_FILE` | Unsupported env selectors; encrypted custody exists via explicit LocalHostOptions/key injection (#355/#359), not readers for these names. Production acceptance remains open. |

Do not add these proposed keys to runtime templates as if implemented. No
`NEXT_PUBLIC_*` credential/key settings are permitted. Missing approved config or
composition must keep the relevant route unavailable, not select accepting mocks.
For these proposed verification/custody keys, #337 introduced only
`MARKETPLACE_BFF_ORIGIN`. Later local host opt-ins do not install
`BFF_AUTH_*` / `BFF_CUSTODY_*` readers. Proposed `BFF_AUTH_*` and `BFF_CUSTODY_*` names are
unsupported and must stay out of implemented templates until readers and reviewed
contracts exist. This document changes neither that template nor runtime readers.

## 4. Sign-off and activation checklist

- [x] Member 1 — **Policy agreement**: approved against revision
  `4abb09f976e293bd2febc2214eb965fc893e1a1b`; design alignment on distinct session/
  recovery cookies, pending pre-auth bootstrap and payload authority, reset link
  handling, durable custody and response distinctions. Not implementation acceptance.
- [ ] Member 1 — **Implementation & negative-test acceptance**: record formal
  environment-specific acceptance against merged #350–#359 BFF/backend types and tests for
  CSRF/bootstrap, cross-tab continuity, payload binding, reset202/200 handling,
  explicit submission and uncertain outcomes. Neither checklist item authorizes
  runtime activation.
- [x] Member 2 — **Policy agreement**: approved against revision
  `4abb09f976e293bd2febc2214eb965fc893e1a1b`; reset lifecycle, atomic security
  invalidation, rate policy, generic responses, key custody/JWKS rotation and
  verification limits. This is design agreement, not implementation acceptance.
- [ ] Member 2 — **Implementation & test acceptance**: verify concrete backend
  contracts and enforcement, PostgreSQL race evidence and reset failure/recovery
  behavior against this policy. Neither checklist item authorizes activation.
- [ ] Member 4: reviews named provisioning/key/restore operators, restricted roles,
  same-origin ingress/TLS, secret mounting, measured budgets and rotation/failure
  tests for the explicitly designated environment.
- [ ] Members 1/2/4: record reviewed revision and environment-specific approval;
  Member 3 confirms delivery interface and evidence separately. No approval inferred.

<a id="implemented-but-gated-contracts-and-remaining-work"></a>
### Implemented local contracts and remaining deployment decisions

| Former implementation gap | Current evidence; no production acceptance implied |
| --- | --- |
| Bootstrap/payload proof | #350/#351 shared PostgreSQL store, canonical PayloadProofV1/golden vectors, independent authority/replay and cross-tab/cookie confirmation. |
| Custody/cookie delivery | #355/#359 encrypted PostgreSQL custody, original-operation association, paired durable receipts and restricted-role/control preflight; local grants #352/#356/#360. |
| Dual-key JWKS | #342 isolated overlapping verification ring, current-key-only signing. Production rotation is not approved. |
| Reset TTL/supersession/rates/mappings | #342/#347/#350 native DB-time 30-minute expiry, atomic supersession/single use/security invalidation,5/email/hour generic 202 and 20/IP/hour 429, uniform 400 and uncertain 503/PENDING. |
| Durable request/Notification | #345/#347/#353/#354/#357 independent request acceptance, scoped producer/grant/replay checks, encrypted delivery custody and local Mailpit/native worker wiring. |
| Startup/control/error boundaries | #357/#358/#359 local startup; #361 fresh SEND; #362 renewed snapshot clock ordering with revocation recheck; #363 faithful metadata 503 after disclosure/deadline checks. |

- [x] Record owner-supplied local **PASS, all 17 stages**, revision
  `22ac497d14a52e2bbb3f0f913d087704364e7d6e`, completed
  `2026-12-20T22:33:23.024Z`; realNativeServices true, fixtureAdapters false,
  noProductionActivation true, sourceDiffEmpty true. See the
  [canonical result/caveats](../project-management/phase-delivery-checklist.md#phase3-local-e2e).
- [ ] Formal member/environment-specific implementation sign-off above remains
  separate; this evidence does not manufacture approval or provision grants.
- [ ] HMR/dev-server acceptance and full assignment lifecycle remain separate:
  final run used prebuilt Next and an operator-seeded accepted assignment.
- [ ] Production named key/provisioning/revocation/restore operators, independently
  rollback-protected authority, fencing/reconciliation, restricted grants, secret
  mounting, key/encryption rotation, retention and recovery acceptance.
- [ ] Real sender/provider/TLS and enumeration-safe outage/uncertain-delivery
  acceptance; measured capacity/deadlines and production negative/race tests.
- [ ] Separate refresh, cleanup, session-retirement, business-dispatch and financial
  approvals; no such scope is completed by local Auth acceptance.

Local/integration evidence does not approve production. This document alone enables
no login, refresh, reset, cleanup, retirement or financial operation.
CHAT_REDACTION_RELAY_ENABLED=false, 503 JOB_FILTER_NOT_AVAILABLE and
DOMAIN_ATTACHMENT_READY=False remain unchanged. Historical fixture/partial runs
retain their limits; the supplied final native PASS is separately attributed.
