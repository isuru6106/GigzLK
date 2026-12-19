# Member 1 catalogue and pre-auth contracts v1

Status: **PROPOSED_FOR_JOINT_SIGNOFF**, not runtime or production approval.
Baseline main `81f0011` includes Phase 1 #344/#345. The project owner confirmed
that no newer ratified document exists on this baseline and authorized these
Member 1 contract definitions for Members 2/4 to review. The 15m/5m parameters
below implement that direction without changing existing custody providers.

## Exact exports for Member 2

| Source | Export / purpose |
|---|---|
| `packages/bff/job-catalogues.ts` | `jobCatalogueVersion = GIGZLK_JOB_FILTERS_V1`, `jobCatalogues`, `JobCatalogueField`, literal unions `JobCategory`/`JobLocation`/`JobShiftType`, `isJobCatalogueValue`, `requireJobCatalogueValue` |
| `packages/bff/job-filters.ts` | Existing `validateJobFilters` / `parseJobQuery` now validate catalogue equality for metadata selectors; unknown values reject before network |
| `apps/marketplace/lib/protected-search.ts` | `protectedSearch` adds explicit `sort=id_asc` when omitted, preserving protected dispatch; no anonymous fallback |
| `apps/marketplace/components/protected-job-search.tsx` | Controlled wire vocabulary via select options from the catalogue; unknown400 and unavailable503 remain errors, entered selections remain |
| `apps/marketplace/server/auth/preauth-context.ts` | `preauthContractVersion = GIGZLK_PREAUTH_CONTEXT_V1`, `preauthPolicy`, `PreauthContext`, `PreauthContextStore`, `PreauthBootstrapPorts`, `createPreauthBootstrap` |
| `apps/marketplace/server/auth/payload-proof.ts` | `payloadProofVersion = GIGZLK_BFF_PAYLOAD_PROOF_V1`, `PayloadProofV1`, `snapshotPayloadProof` |
| `apps/marketplace/server/auth/ports.ts` | Re-exports proof and pre-auth port types; existing `Authority.requirePayloadBinding` / `requireVerificationBinding` stay unchanged and default-denying |

## Catalogue vocabulary and matching

One optional **single** ID per selector. IDs are case-sensitive, exact equality;
no trimming/case folding, CSV, arrays, display labels, aliases or free-text
taxonomy accepted by the BFF. Duplicate query keys deny. Fields combine with AND:
`category=EVENTS&location=LK-11&shiftType=NIGHT` requires all three. Omitted
selectors impose no corresponding constraint. Labels are presentation, not IDs.

- `category`: `EVENTS`, `HOSPITALITY`, `RETAIL`, `OFFICE_SUPPORT`,
  `DESIGN_CREATIVE`, `TECHNICAL_SERVICES`.
- `shiftType`: `DAY`, `EVENING`, `NIGHT`, `FLEXIBLE`. Publisher-declared labels;
  these do not infer hours, timezone, overnight overlap or authoritative schedule.
- `location`: Sri Lankan **district** IDs (not city, radius, GPS or remote flags):

| ID | District | ID | District |
|---|---|---|---|
| LK-11 | Colombo | LK-12 | Gampaha |
| LK-13 | Kalutara | LK-21 | Kandy |
| LK-22 | Matale | LK-23 | Nuwara Eliya |
| LK-31 | Galle | LK-32 | Matara |
| LK-33 | Hambantota | LK-41 | Jaffna |
| LK-42 | Kilinochchi | LK-43 | Mannar |
| LK-44 | Vavuniya | LK-45 | Mullaitivu |
| LK-51 | Batticaloa | LK-52 | Ampara |
| LK-53 | Trincomalee | LK-61 | Kurunegala |
| LK-62 | Puttalam | LK-71 | Anuradhapura |
| LK-72 | Polonnaruwa | LK-81 | Badulla |
| LK-82 | Monaragala | LK-91 | Ratnapura |
| LK-92 | Kegalle | | |

This is an explicit initial product catalogue for owner review, not acceptance of
populated listing metadata. Semantic changes/additions need a new reviewed version;
services must agree the same installed version before accepting population. No
unreviewed `catalogueVersion` query parameter or DB migration is introduced.

Member 2 should import the pure shared validator into native validation and use
parameterized equality predicates combined with AND once authoritative columns,
publishing DTOs, backfill/unknown semantics and schema readiness are reviewed.
**This PR does not populate metadata or change native Marketplace SQL.** Native
metadata selectors therefore still return503 `JOB_FILTER_NOT_AVAILABLE`; BFF
projects operational503 safely. Unknown catalogue values map400 INVALID_REQUEST
in a configured BFF. Default-denied authority may reject before DTO validation.
No unavailable selector may be ignored or return unfiltered200/empty-success.

Anonymous `/jobs` remains limited to q/after/limit. Metadata selectors use only
the protected BFF with explicit sort; existing #342 dispatch is preserved. Money
and six-sort validation are unchanged. Selects preserve values after400/503; no
automatic retry, filter clearing, redirect or mock fallback is performed.

## Pre-auth bootstrap factory and store boundary

`createPreauthBootstrap()` with no ports returns503 AUTH_UNAVAILABLE. The factory
is **not mounted** on `/api/v1/client-context` in this PR. That existing generic
route remains behind its default-denying session authority. An accepting router
must first resolve existing authenticated/quarantined custody and unresolved
original operations; absence of a pre-auth cookie alone does not authorize
allocating a replacement context. Its durable store/restore implementation and
shared authenticated/pre-auth routing need independent review.

Conditional factory contract: GET `/api/v1/client-context`, no body/query, exact
origin and same-origin Fetch Metadata if supplied.200 body has exactly one
43-character random base64url `csrfToken`, Cache-Control:no-store, no context,
epoch, account ID, access/refresh credential or proof in JSON. Wrong method405,
invalid shape400, foreign origin403 ORIGIN_DENIED, missing/stale/unavailable
custody or token capacity503 AUTH_UNAVAILABLE. Errors never clear a cookie.

Cookie `gigzlk-preauth`: opaque 32-byte random server selector, host-only (no
Domain), HttpOnly, SameSite=Lax, Path=/, Secure. Secure may be omitted only with
explicit `allowLoopbackHttp:true` at loopback HTTP. Exact configured origin is
required; no environment enable switch. This is neither the authenticated session
cookie nor `__Host-gigzlk-recovery` (Strict). It grants no login/domain authority.

Context records additionally bind exact configured origin and MARKETPLACE audience; neither is browser-selected.

Context expiry is **absolute900000ms** from issuance, never sliding. CSRF validity
is **300000ms**, capped by remaining context lifetime; mutation checks use store
time and reject at equality. Cookie delivery uses Expires only; database absolute expiry remains authoritative.
Max-Age is omitted because receipt-relative lifetime can extend a delayed cookie. Server-created selector/context/epoch values are independent random IDs.

`resolveOrCreate` is an atomic port: only cookie absence may create a candidate;
known valid selectors return the same context/epoch, unknown/expired/revoked
selectors deny instead of replacing them. A bootstrap GET may never alter original
operation/payload association, generation, quarantine or recovery evidence.
`issueCsrf` atomically revalidates under the context lock and appends a digest-bound
token for the same context/origin/audience; it must not replace other valid tokens.
`requireCsrf` checks the exact previously resolved context/epoch and validity;
issuing in another tab does not spend old tokens. Tokens are not operation proof
and do not authorize automatic mutation replay. Use cryptographically strong
digests/constant-time comparison or equivalent reviewed token custody, never
plaintext logs/queues. Capacity exhaustion denies new issuance rather than evicting
live tokens. Retention/cleanup/restore remains store-owner scope.

An existing cookie is never reissued by GET, avoiding late cookie writes from
ordinary cross-tab CSRF fetches. Security transitions must independently fence
the old context while retaining unresolved original work; GET does not rotate it.
Concurrent **first-ever no-cookie** fetches cannot be identified as the same
browser without prior continuity. Both may allocate; an accepting composition
needs first-context coordination and delayed-Set-Cookie/operation fencing before
activation. This PR claims cross-tab reuse for an already established valid
cookie, not resolution of first-contact or cross-device identity.

## Server-only payload proof snapshot

Exact fields in `PayloadProofV1`:

| Field | Meaning |
|---|---|
| version | Literal `GIGZLK_BFF_PAYLOAD_PROOF_V1` |
| stage | PAYLOAD before admission or VERIFICATION for original admitted login |
| callerIssuer | Exact original `PreAdmissionBinding.callerIssuer` |
| serviceAudience | Exact original service assertion audience; not application audience |
| application | Literal MARKETPLACE; Admin is not accepted |
| contextBinding, bffEpoch | Exact original BFF continuity/fencing epoch |
| operationId | Server-owned persisted original operation, never a browser replacement ID |
| action | LOGIN, REGISTER, VERIFY_EMAIL, REQUEST_PASSWORD_RESET, CONFIRM_PASSWORD_RESET |
| method, path | POST and exact action-specific browser path (see source map); not a native transport alias |
| payloadCommitment | Exact `{algorithm:"HMAC-SHA-256",keyId,digest}`; digest64 lowercase hex, separate purpose-scoped server key |
| deadline | Safe integer UTC epoch milliseconds, exact independently expected deadline, strictly future |
| admission | null for PAYLOAD; exact namespaceId/epoch/attemptComponent/attemptId from persisted Binding for VERIFICATION (LOGIN only) |

Snapshot rejects unknown/missing fields, wrong association, audience/action/path,
expired/mismatched deadline and unkeyed digest algorithms; deeply freezes nested
objects across async boundaries. BFF generation/fence checks remain in existing
custody, separate from Auth admission identifiers. No password/token/signing key
is an allowed field; proof is server-only and never stored in reconciliation data.

**Snapshot validation does not authenticate or accept proof.** The commitment
algorithm is a joint-review proposal to avoid an unkeyed credential digest; no
HMAC generator, raw credential hashing, signer, issuer registration, signing key,
accepting verifier or Authority replacement is installed. Members2/4 must freeze
canonical credential/payload representation, purpose separation, issuer/key
ownership/rotation, maximum lifetime/skew, original-intent lookup and current
under-lock revocation/restore rules. They must validate trusted proof plus current
payload/context authority, not merely trust these matching identifiers. Deadline
must be bounded by context, intent, proof and receiver work budgets; a timestamp
cannot extend any of them. No new private wire field is mounted here.

## Verification and open sign-off

New tests cover every catalogue ID, duplicate/unknown/case variants, multi-field
forwarding, BFF400 vs503; browser selectors and retention on errors; cookie
attributes, cross-tab reuse, old-token survival, stale/revoked/foreign denial,
absolute/token expiry and capacity; proof fields, immutable snapshots and exact
verification association. Bootstrap tests use a labelled **in-memory port model**,
not PostgreSQL/durable acceptance. Existing HTTP/Socket.IO tests use synthetic
authority; browser accepting outcomes use route interception. Actual gates deny.
Execution counts/commands are recorded in the PR after verification.

Open owners: Member2 native catalogue validation/population and accepting
Auth/custody; Members1/2/4 first-contact cookie races, durable store/token/capacity,
proof canonicalization/issuer verification and restore; Member4 deployment roles,
TLS, measured budgets and independent restore sign-off. Nothing here authorizes
activation. Root edits, stashes and existing worktrees are preserved.

### Executed local checks

- Locked `npm ci --ignore-scripts --no-audit --no-fund` in the isolated Marketplace
  app; no dependency/lockfile changes.
- `npm run test:bff`: **219 passed** (including7 bootstrap port-model groups,
  2 proof snapshot groups,2 catalogue groups and existing HTTP contract regressions).
- `npm run test:admission-ui`: **29 passed**.
- `npm run test:ui-contracts`: **13 passed**.
- `npm run typecheck`, `npm run lint` (zero warnings), `npm run build`: passed.
- Full Playwright via test-only configuration/production server on loopback3124:
  **80 passed**, desktop/mobile, including6 new catalogue error/forgery executions,
  existing axe/reflow, admission denial and Chat regressions. Initial browser run
  exposed ambiguous select labels; it was stopped, labels separated and the final
  full suite passed. No failed attempt is counted as passing evidence.
- `git diff --check`; no changes to normal runtime/API route factories, service
  source, production gates or configuration. No new accepting registrations.

No real login/registration/reset, PostgreSQL custody/role acceptance, provider
email, gateway deployment or production/live activation was exercised. Hosted
CI belongs to the review PR and is reported separately from these local checks.