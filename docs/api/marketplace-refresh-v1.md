# Marketplace refresh authority and lifecycle v1

Status: PROPOSED - Member 1 decisions and Member 4 review recorded; complete protocol approval,
implementation and live integration remain pending.
Proposal revision: 2, 6 December 2026.
Owner: Member 2 / Auth.
Reviewers: Member 1 / BFF; Member 4 / infrastructure, keys and recovery.

Companion proposals:

- [Internal Auth sessions](internal-auth-sessions-v1.md)
- [Marketplace login issuance](marketplace-login-issuance-v1.md)
- [Browser delivery](browser-delivery-v1.md)

This document separates required safety boundaries from candidate Auth design
and open BFF/infrastructure decisions. It adds no route, schema, permission,
worker or refresh credential. The candidate choices below need explicit review.
Merging this document does not accept all candidate choices or enable transparent
refresh. Member 1's specific decisions and their limits are recorded below.

## 1. Verified starting point

Auth has credential validation, access signing/JWKS, Marketplace session storage,
current-state checks and isolated admission/verification/session/recovery
primitives. Its application module has no complete login-issuance or refresh
controller. The schema has no refresh-family/credential storage. Creating a
session with an internal primitive is not complete credential issuance.

The BFF permission map recognizes the private refresh operation, but a permission
entry is not an implemented endpoint. Operations' session-check-only registration
does not authorize refresh. Admin refresh/MFA requires its own reviewed contract.

Member 1 reported that BFF implementation is pending: no verified branch/PR,
startup instructions or implemented login/storage/recovery paths are available.
`apps/marketplace` remains a planned location, not an existing implementation.

## 2. Member 1 clarification and review record

The initial clarification supplied the following proposals. The subsequent
review record below updates their Member 1 acceptance status; it does not approve
the complete mechanism.

| Area | Proposed direction | Still open |
| --- | --- | --- |
| Credential custody | Access/refresh tokens stay server-side, outside browser-readable responses/storage | Complete mechanism acceptance; Member 1 ownership direction accepted below |
| Shared storage | PostgreSQL, authoritative selection, authenticated encryption with dedicated versioned keys; bind ciphertext to context/audience/session/generation/expiry | Schema, encryption/key configuration and restore procedures |
| Browser cookie | Member 1 accepts opaque host-only HttpOnly, Secure, SameSite=Lax, Path=/; expiry cannot exceed Auth session deadline | Final delivery/continuity protocol and implementation |
| Expired ciphertext | Immediate read-time denial; proposed deletion within one hour | Reviewed reference-based cancellation/revocation and retention coordination |
| Login recovery | Original bound attempt; no automatic new attempt or password verification after an uncertain outcome | Continuity proof across reloads/bootstrap/tabs |
| Refresh | Durable cross-replica coordination and conditional generations; reject stale workers/results | Lost responses, reuse policy and authoritative selection |
| Logout | Commit BFF disabling/fencing, conditional deletion and durable reconciliation before claiming BFF access disabled | Reference-based authority, implementation and joint verification |

An anonymous identifier alone must never retrieve subsequently authenticated
credentials. A service assertion proves BFF identity, not authority for another
password verification or arbitrary context/session access. Process-local locks
and browser-tab coordination alone cannot authorize refresh across replicas.

The proposed recovery/first-acknowledgement bound is 24 hours from the original
reservation, further bounded by applicable session deadlines. It does not extend
issuance eligibility or authorize deletion of unresolved records. Auth activation
acknowledgement records BFF custody, not browser receipt. A missed cookie response
does not prove that activation failed. Safe browser recovery remains blocked by
the unresolved continuity proof.

No configuration names or public-key registration details from this exchange
are claimed implemented. Member 1 will provide the implementation PR and full
session-reference inventory before integration.

### Member 1 decisions recorded for revision 2

Member 1 reviewed proposal revision 1 and confirmed:

- **Lost responses:** select the direction without retained Auth credential
  responses; encrypted response recovery in Auth is not requested. Preserve the
  original operation identity/binding after uncertain rotation. If the successor
  credential cannot be recovered, durably fence/disable the affected BFF context
  and reconcile reference-based revocation before explicit re-login. Do not rotate
  again automatically or treat a missing lookup as permission for replacement.
  The complete recovery protocol still requires joint agreement.
- **Custody ownership:** explicitly accept Member 1 implementation ownership of
  server-side BFF credential custody as the design direction: shared authoritative
  PostgreSQL, authenticated encryption, dedicated versioned runtime keys and no
  browser-readable access/refresh tokens. This is not complete storage/delivery
  approval. Encryption details, key lifecycle, continuity proof, restore controls
  and retention still require Member 4 review and implementation tests.
- **Cookies:** accept the host-only HttpOnly/Secure/SameSite=Lax, Path=/ opaque
  cookie direction, with expiry bounded by the Auth session deadline. Browser
  continuity and safe delivery remain unresolved.
- **Coordination:** support one durable in-flight refresh operation per eligible
  context, transactional conditional updates and fenced worker claims across
  replicas. Installation must check the original binding, current context state
  and expected BFF selection generation. Stale results cannot replace newer
  credentials or reactivate disabled contexts. Auth refresh generation and BFF
  selection generation remain separate. Lease expiry alone cannot authorize
  another rotation after an uncertain outbound attempt; exact claim, retry and
  reconciliation rules remain proposed.
- **Continuity:** no approved proof spans bootstrap, reloads and tabs. Anonymous
  identifiers cannot retrieve authenticated credentials, and independent contexts
  cannot be assumed to share authority. The 24-hour login recovery window is not
  a refresh grace period.
- **Evidence:** no verified BFF implementation branch/PR is available. These are
  design decisions, not implemented behavior. Member 1 will supply implementation
  references and the storage/outbox/retry/worker/restore inventory before integration.

### Member 4 review recorded for revision 2

Member 4 subsequently reviewed revision 1 as merged in PR #239 (647c1e4), along
with the foundations in #227 (9bda612), #228 (64bde65) and #229 (2738e64).
The earlier unavailability note is superseded by this review, not by final
approval of the protocol or implementation.

Member 4 supports further development subject to these decisions:

- The 32-random-byte, canonical 47-character `gr1.` format and purpose-separated,
  versioned digest are a reasonable candidate. Explicitly review SHA-256 versus
  keyed HMAC before implementing the primitive; HMAC introduces a separate
  versioned lookup-key lifecycle. Neither choice recovers a lost credential.
- Separate credential lookup/HMAC, BFF credential encryption, access signing and
  service-assertion signing purposes. Specify provisioning ownership, access,
  identifiers, rotation overlap, compromise revocation and key-loss behavior.
  Unknown/lost keys cannot authorize fresh issuance or revive sessions.
- Bound family, consumed-credential, operation and BFF-reference storage with
  quotas/exhaustion behavior. Agree retention and cleanup by record type while
  preserving unresolved work. Restore requires independently protected
  revocation/fencing authority and reconciliation before access is enabled.
- Finalize one compatible lock/fence order across control, reservation, attempt,
  account, session, family, credential and operation paths, including logout,
  logout-all and password changes/reset. Verify both commit orders, lock waits,
  signing/storage failures and deadline equality. Database checks do not
  atomically fence external BFF permission changes.
- Jointly agree the no-retained-response recovery protocol with Member 1 before
  enabling delivery. Isolated rotation logic/tests may use explicit assumptions,
  but that permission does not approve a live protocol. The isolated credential/
  hash primitive is suitable only once its choices are explicitly reviewed.

Member 1's selection of no retained Auth credential responses is recorded above;
Member 4's revision-1 review does not establish agreement on its complete
fencing, reference-revocation and re-login protocol. Encrypted Auth response
recovery remains unselected and unapproved. No verified BFF implementation or
complete reference-store/worker/restore inventory has been supplied.

Member 4 also requested a consolidated Dispute authority revision and planned
adapter PRs. The existing [Dispute authority proposal](dispute-cross-service-authority-v1.md)
is a review reference, not registration/grant or implementation acceptance.
Final Dispute service/delegated/worker authority, action bindings, Admin/MFA,
freshness and recipient/result-disclosure policy remain separate pending work.

Live refresh, browser delivery, session retirement and Dispute integration remain
disabled pending the outstanding agreements, implementation and joint tests.

## 3. Safety requirements retained from the companion proposals

Refresh must:

- Authenticate the BFF service and authorize the exact operation/audience before
  processing user credentials or exposing operation history.
- Independently bind the credential to the intended current session and reviewed
  BFF context; request-supplied account/session IDs are not ownership evidence.
- Enforce current account/session eligibility and revocation using authoritative
  state, not only an unexpired access token or cached BFF state.
- Preserve the original session/authentication time and absolute deadline.
- Rotate atomically, never revive a revoked/expired session, and never install
  stale credentials or reactivate disabled/fenced contexts.
- Keep raw credentials out of Auth durable storage, logs, metrics, events,
  reconciliation records and browser-readable responses.
- Distinguish invalid service proof, denied service permission, invalid session,
  unavailable state and uncertain mutation outcomes.
- Use no-store on all credential/authority responses, including failures.

A fresh service assertion is required on a transport retry but does not itself
authorize another rotation. Do not blindly replay a state-changing business
request after refreshing. No unrestricted token-reuse grace period is proposed.
Browser actions terminate at the reviewed BFF boundary with exact-Origin and
CSRF checks; SameSite cookies alone do not establish that authorization.

## 4. Candidate Auth credential format and hash storage

These are Member 2 design candidates, not implemented wire/schema guarantees:

| Item | Candidate |
| --- | --- |
| Entropy | 32 bytes from a cryptographically secure random source per credential |
| Representation | `gr1.` followed by canonical unpadded base64url of those bytes: 47 ASCII characters total |
| Parsing | Exact prefix/version/length/alphabet and canonical decoding; no trimming, padding, alternate encodings or embedded whitespace |
| Hash lookup | SHA-256 of a versioned UTF-8 purpose label, one zero byte, then the exact ASCII token; store a 64-character lowercase hexadecimal digest |
| Purpose label | `gigzlk.marketplace.refresh.v1` |
| Collision handling | Fail the transaction or generate a new candidate before commit; never adopt an existing credential record |

Member 2 recommends the versioned, purpose-separated SHA-256 candidate for this
256-bit random credential. This avoids adding a lookup secret and its rotation/
loss dependencies; it does not weaken the separate requirements for BFF custody,
database access control or revocation. This recommendation is not final joint
acceptance and does not authorize implementation yet.

The proposed hash is for high-entropy random secrets, not passwords. Password
hashing remains separate. If keyed HMAC is selected instead, specify a distinct
lookup-key identifier/version, provisioning/access, overlap, compromise handling
and loss behavior first. Do not silently fall back between HMAC and SHA-256 or
reinterpret existing digests under another algorithm/version. Member 4's review
supports the candidate but explicitly leaves this choice to be finalized.
No hash, family ID or operation ID is itself an authorization credential.

Candidate conceptual records would cover:

- Family: session association, Marketplace audience, issuing BFF/context binding,
  original deadline, current generation and durable revocation state.
- Credential: unique versioned digest, family/session binding, generation, creation
  and expiry timestamps, active/consumed/revoked state and successor association.
- Rotation operation: stable caller-scoped operation identity, immutable session/
  family/source-generation binding, target generation and non-secret outcome.

Schema names, uniqueness constraints, generation bounds, retention and trusted
context-proof representation are not finalized. Auth's refresh generation and
the BFF's context/credential-selection generation are distinct concepts; neither
must be silently substituted for the other.

Issue the initial refresh digest in the same transaction as login session
creation and the attempt's COMMITTED transition. Sign access proof before commit
and return a complete server-only envelope only after confirmed commit. Do not
use an independently committed session helper followed by a refresh insert.

## 5. Candidate rotation request and eligibility

The existing private `POST /internal/v1/auth/refresh` path remains a proposal.
Its earlier one-field body is insufficient to settle concurrency/recovery.
Candidate additional fields for review are a stable refresh-operation ID,
expected Auth refresh generation and reviewed context/delegation proof, alongside
the opaque refresh credential. Exact JSON, identifier encoding, proof transport
and responses must be agreed before implementation; caller fields grant no trust.

Auth should derive session/family/account identity from verified associations.
Its candidate eligibility check includes:

1. Permitted BFF identity and original/current context binding as defined by the
   reviewed protocol; no cross-context or cross-audience credential use.
2. ACTIVE account, verified email, valid session association and no applicable
   session/family/account-audience revocation fence.
3. Unexpired credential and session under database time; equality means expired.
4. Correct source generation and an authorized operation binding.
5. The reviewed credential-version/security-change rule, so password reset or
   logout-all cannot be bypassed by an older family.

The last rule needs durable issuance-version/revocation state and common ordering;
the current AuthSession schema does not establish it for refresh. Applicable idle
policy also needs agreement; do not silently introduce or extend an idle deadline.

Successful refresh retains the same session ID and original authenticatedAt.
It must not create another seven-day session. Candidate access-token expiry is
bounded by the existing ten-minute lifetime and remaining absolute session time;
refresh expiry cannot exceed that session deadline. No deadline moves on retry.

## 6. Candidate concurrency boundary

The operation must serialize against other rotations and relevant revocations.
Within one transaction, a candidate implementation would:

1. Establish the reviewed operation/session/account lock order.
2. Look up the caller-scoped operation and verify immutable business binding.
3. Recover only a currently authorized known outcome, or validate new-rotation
   eligibility after relevant lock waits.
4. Consume the exact active source credential/generation and create one successor
   digest while advancing the family generation conditionally.
5. Sign the bounded access token and store the non-secret operation outcome.
6. Recheck applicable deadlines/fences in conditional final writes and commit.

All credential/family/operation changes must commit or roll back together.
Pre-commit signing/storage failure must not leave a consumed token with no
successor. An uncertain commit acknowledgement must not be described as rollback.

This sequence does not finalize lock order. Existing admission/cancellation code
also locks control/reservation/attempt/account/session state. Review the combined
graph before adding family/credential locks; do not introduce an inverted order.
Rechecks alone do not prove that a physical COMMIT completed before a deadline
or atomically fence external BFF permission/state changes.

BFF coordination must use durable claims, conditional selection generations and
stale-worker fencing across replicas. Installing a result requires the original
eligible context and expected generation; a late result cannot overwrite a newer
generation or resurrect a disabled context. Exact BFF transaction/lease rules
remain Member 1 work requiring joint review.

Revision 2 does not choose a lock order merely by listing those records. The next
review artifact must inventory each existing reader/writer/revoker and its actual
lock acquisition order, then place the proposed family/credential/operation locks
without inversions. It must specify which durable fence wins in both refresh/
revocation commit orders, how checks behave after waits, and the linearization
point and limits of the guarantee. Keep live delivery gated until that inventory,
timeouts and concurrency tests are reviewed.

## 7. Lost responses and reuse: decision required

Hash-only Auth storage cannot reconstruct a raw successor credential whose
response was lost. A metadata lookup cannot supply that missing credential or
make the old credential current again. Member 1 selected the first direction
below; its complete protocol still needs joint agreement before rotation is
implemented. The second option is retained only as the unselected alternative:

| Option | Consequence and required review |
| --- | --- |
| No retained Auth credential response - selected by Member 1 | Preserve the original operation identity/binding; if credentials cannot be recovered, durably fence/disable the affected context and reconcile reference-based revocation before explicit re-login. No automatic additional issuance. Complete protocol pending joint agreement. |
| Bounded encrypted response recovery - not selected | Member 1 does not request it. It would require an explicit change to Auth credential-retention ownership and separate approval of retrieval authority, expiry, encryption, deletion and restore policy. |

The first option records Member 1's selected direction, not a finalized browser
recovery protocol. If durable fencing
or revocation is uncertain, retain that uncertainty. Do not claim logout or
revocation success or invent a continuity proof to retrieve credentials.

Identical operation retries may retrieve only a currently authorized outcome
under the agreed design; they must not rotate twice. A different operation using
an already consumed source credential cannot mint another successor. Whether
such reuse revokes the family, when concurrent legitimate work is distinguished
from misuse and what security alert/result is emitted remain explicit decisions.
Do not infer theft solely from an ambiguous duplicate or adopt a broad grace window.

A missing, concealed, denied, expired or unavailable operation lookup is not
permission to create a replacement rotation. Preserve the original operation ID
and business binding for reconciliation. Retention expiry must not turn a
previous operation/token into a reusable identity.

## 8. Logout, revocation, retention and restore

Coordinate refresh with session revocation, audience-scoped logout-all, account
disablement and password changes/reset. A candidate shared serialization/fence
must specify both commit orders; a refresh cannot undo a winning revocation.
Previously issued access JWTs are not automatically a current-state guarantee.

BFF disabling/fencing, conditional ciphertext deletion and durable reconciliation
must commit before reporting BFF access disabled. Auth revocation is a separate
outcome. Disabled contexts stay disabled during retries and recovery. If disabling
itself is uncertain, do not report successful logout.

Retain required consumed hashes, operation bindings, successor links and unresolved
work for reviewed reuse detection/recovery windows. Deleting raw ciphertext is
not permission to delete its coordination/reference records. The proposed one-hour
BFF expired-ciphertext deletion bound does not finalize Auth hash/history retention.

Do not reuse the 24-hour login recovery/first-acknowledgement window as a refresh
grace period, sliding session deadline or deletion deadline for unresolved work.
Freshly read authoritative state denies expired credentials even before cleanup.

Restore must not make revoked sessions, consumed credentials or fenced contexts
usable again. Independently protected authority and reconciliation are needed;
an epoch restored from the same stale backup alone is not sufficient assurance.
Key lifecycle, backup access, key loss, retention limits and restore enablement
require Member 4/Member 1 review. No session-retirement gate is lifted here.

### Key ownership and lifecycle worksheet

The following purpose boundaries are required; concrete key identifiers,
provisioning commands, overlap durations and rotation/compromise runbooks remain
pending. No proposed configuration name is presented as implemented.

| Purpose | Proposed operational boundary | Required lifecycle decision |
| --- | --- | --- |
| Refresh digest | Auth owns the versioned format; recommended SHA-256 has no lookup secret | Explicit hash-choice review; algorithm/version migration if changed |
| Refresh HMAC, only if selected | Dedicated versioned Auth lookup key; never reuse another key | Provisioning/access, key ID, overlap, compromise and loss semantics |
| BFF credential encryption | Member 1 owns custody implementation; infrastructure provisioning needs Member 4 review | Dedicated versioned authenticated-encryption keys, ciphertext binding, rotation/re-encryption, backup access and loss denial |
| Access-token signing | Auth private signing keys; verifiers receive public material | Current signing/discovery behavior, overlap, compromise and revocation effects |
| Service assertions | Each calling service keeps its own private key; receiver registers public keys | Per-identity audience/grants, key identifiers, overlap, revocation and replay retention |

Key absence/loss is unavailable authority, not a reason to mint another credential,
restore a consumed token or reactivate a context. Bounded encrypted Auth response
recovery is not part of the selected direction and has no approved key/custody
owner. Existing access verification behavior must not be described as supporting
an unimplemented multi-key overlap protocol.

### Storage and retention worksheet

Numeric quotas, retention durations, capacity assumptions and exhaustion response
codes have not been agreed. Do not invent measured traffic or treat the existing
login-admission limits as approved refresh limits. Before storage implementation,
complete this worksheet with Members 1/2/4:

| Record | Required bound/cleanup decision |
| --- | --- |
| Family/session association | Families per session/account/caller, creation budget, absolute expiry and revocation; unresolved-reference retention and safe retirement |
| Active/consumed credential digest | Generations per family and rotation rate; consumed-hash reuse-detection/recovery window; successor links; no deletion that makes an old credential reusable |
| Rotation operation | Per-caller/session operation rate and outstanding-operation cap; immutable binding and retry/disclosure retention; uncertain/in-flight work cannot be silently evicted |
| BFF encrypted credential/context | Authoritative selection and read-time denial; accepted custody direction does not settle encryption/restore or the proposed one-hour expired-ciphertext deletion mechanism |
| BFF references/outbox/retries/worker claims | Complete store/writer inventory, owners, caps, terminal conditions, leases/fencing and whether delayed work or restore can recreate references |

Exhaustion must prevent new issuance/rotation that cannot be recorded safely,
without claiming rollback of an already uncertain operation or deleting its
bindings. Define reserved capacity for revocation, lookup and reconciliation,
bounded backoff, alerts and escalation. Exhaustion never authorizes a replacement
operation, extra session or stale-credential fallback. Exact operational budgets
and availability behavior require review before these become implementation
requirements or production capacity claims.

## 9. Review decisions and next implementation gate

| Owner(s) | Required decision/evidence |
| --- | --- |
| Members 2/4 | Explicit review of Member 2's SHA-256 recommendation versus HMAC; final primitive format/version and tests |
| Member 2 | Family invariants, atomic issuance/rotation and errors |
| Member 1 | BFF context continuity across tabs/reloads/bootstrap; complete storage/delivery mechanism and implementation PR; custody ownership/cookie direction accepted in revision 2 |
| Members 1/2 | Complete protocol for the selected no-retained-response direction, operation binding, exact cross-replica claim/retry rules, stale-result rejection and reuse policy |
| Members 1/2 | Reference-based cancellation/revocation and current authorization for retry/status/result disclosure |
| Members 2/4 | Shared database lock/fence model, security-change ordering, quotas, timeouts and restore authority |
| Members 1/4 | Credential encryption ownership, versioned keys, configuration/public-key registration and deployment inventory |
| Members 1/2/4 | Retention/deletion and an inventory of every session-reference store, outbox, retry, worker/reconciliation and restore path |

The first Auth implementation candidate after design review is the versioned
random credential/hash primitive and its tests. Family storage, atomic issuance
and rotation follow only after their schema/ordering/recovery decisions are
accepted. Do not expose a placeholder refresh endpoint implying working refresh.

Required later verification includes concurrent identical/different rotations,
payload-binding conflict, stale generations/workers, lost responses before/after
both commits, signing/storage failure rollback, revoked/expired/disabled state,
logout/password-change races in both orders, deadline equality, audience/context
isolation, stale credential installation, cleanup/restore replay, key loss and
no credential leakage. Label isolated doubles separately from real persistence,
real BFF transport and browser verification.

Business login/refresh delivery, transparent refresh, logout integration and
session retirement remain gated pending decisions, implementation and joint tests.
