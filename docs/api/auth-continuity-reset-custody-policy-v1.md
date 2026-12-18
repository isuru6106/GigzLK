# Auth continuity, reset delivery and custody policy v1

Status: **PROPOSED_FOR_TEAM_SIGNOFF**. Proposed by Member 4, 18 December 2026.
Code baseline: main `374188ba83ef1cc4e57676bbc9cfb5bf10cab65e`.
This records concrete proposed decisions for review, not completed team approval,
implemented capabilities, permission to provision grants or activation approval.
All normal runtime, restore and production gates remain default-denying.

## 1. Browser continuity and payload authority

| Decision | Local / Integration | Production |
|---|---|---|
| Browser boundary | One explicitly configured BFF origin; exact Origin and Fetch Metadata checks. No credentialed wildcard CORS. | Owner-approved HTTPS origin; same restrictions. |
| Session cookie | Opaque server-custody selector; HttpOnly, SameSite=Lax, Path=/, no Domain. Secure may be omitted only on explicit loopback HTTP tests. | HttpOnly, SameSite=Lax, Secure, Path=/, no Domain. Session lifetime cannot exceed authoritative session/custody expiry. |
| CSRF | GET `/api/v1/client-context` before **every** mutating browser request, including POST login, logout, register, reset and applications; present returned token in `X-CSRF-Token`. | Same; TLS does not replace CSRF. |
| Payload authority | Strict endpoint-specific DTO/schema validation, reject unknown/extra fields and duplicate JSON keys; enforce size bounds before dispatch. | Same; no client-selected actor/role/session/grant is trusted. |
| Credential custody | Access/refresh credentials and signing keys stay server-side; no browser JS, localStorage, sessionStorage, URL, logs or `NEXT_PUBLIC_*` exposure. | Same; secret values never enter frontend builds. |

CSRF tokens are bound to the independently verified session or **pre-authentication
continuity context**, action audience and origin; they are not access tokens or
permission grants. Missing, foreign, expired or superseded tokens deny before
mutation. Rotate continuity and CSRF bindings on authentication/security changes;
reject fixation and old-context reuse. Logout must durably disable local access
before success; uncertain Auth revocation remains explicitly pending.

**Bootstrap prerequisite:** current normal `client-context` denies without
accepting custody. Member 1 and Member 2 must review a non-authenticated,
non-privileged continuity bootstrap for this existing GET before login/register/
reset can satisfy this policy. It must allocate no authenticated session or domain
authority. Do not bypass CSRF to resolve this dependency. No register/reset browser
route or body schema is invented by this document; owners must publish strict
request/result contracts before those paths can be mounted.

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
- Proposed v1 rate policy: at most 5 requests per normalized-email identity per
  rolling hour and 20 requests per client IP per rolling hour. Count non-existent
  addresses identically; email suppression retains the generic202. IP throttling
  may return429 independent of account existence. No raw email in rate-limit
  keys/logs: use a separate keyed digest. Trust proxy-derived IP only from an
  explicitly trusted ingress. These values need Member 2/4 sign-off and load/abuse
  validation; they are not measured production capacity defaults.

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
reset URLs must be approved same-origin paths with token redaction/no analytics;
exchange and clear the URL immediately; apply no-store and no-referrer policy.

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
| Proposed Auth rotation | `AUTH_ACCESS_VERIFICATION_KEYS_FILE` | Proposed public-key ring configuration, not an existing reader. Current Auth JWKS publishes one key; dual-kid rotation needs implementation. |
| Proposed BFF verification | `BFF_AUTH_JWKS_URL`, `BFF_AUTH_TOKEN_ISSUER`, `BFF_AUTH_TOKEN_AUDIENCE` | Proposed trusted verification config; existing typed adapters need reviewed wiring, not presumed env support. |
| Proposed BFF encrypted custody | `BFF_CUSTODY_KEY_ID`, `BFF_CUSTODY_KEY_FILE` | Proposed secret-file selector inputs only; encryption contract and accepting runtime remain unimplemented/unapproved. |

Do not add these proposed keys to runtime templates as if implemented. No
`NEXT_PUBLIC_*` credential/key settings are permitted. Missing approved config or
composition must keep the relevant route unavailable, not select accepting mocks.

## 4. Sign-off and activation checklist

- [ ] Member 1: accepts cookie/CSRF/pre-auth bootstrap, strict browser DTOs,
  safe reset URL handling, durable BFF custody and uncertainty result mapping;
  supplies concrete BFF implementation PR/types and negative tests.
- [ ] Member 2: accepts reset lifecycle, atomic security invalidation, rate policy,
  generic responses, access-token/JWKS rotation and verification limits; supplies
  exact register/reset/session request/result contracts and PostgreSQL race evidence.
- [ ] Member 4: reviews named provisioning/key/restore operators, restricted roles,
  same-origin ingress/TLS, secret mounting, measured budgets and rotation/failure
  tests for the explicitly designated environment.
- [ ] Members 1/2/4: record reviewed revision and environment-specific approval;
  Member 3 confirms delivery interface and evidence separately. No approval inferred.

Local/integration approval does not approve production. Production additionally
requires reviewed custody and restore authority, real provider readiness, measured
capacity/deadlines and joint negative/uncertain-outcome evidence. This document
alone enables no login, refresh, reset, cleanup, retirement or financial operation.

Evidence: `services/auth/src/access-tokens/access-signing-key.service.ts`,
`apps/marketplace/server/auth/runtime.ts`,
`services/notification/.env.example`, `infrastructure/gateway/nginx.conf`,
`docs/api/member1-durable-admission-custody-v1.md`, `docs/FRONTEND_API_GUIDE.md`.
Only this policy document changes; no runtime tests or activation claimed.
