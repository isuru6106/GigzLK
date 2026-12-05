# Marketplace refresh authority and lifecycle v1

Status: PROPOSED - not implemented, approved or enabled for live integration.
Proposal revision: 1, 6 December 2026.
Owner: Member 2 / Auth.
Reviewers: Member 1 / BFF; Member 4 / infrastructure, keys and recovery.

Companion proposals:

- [Internal Auth sessions](internal-auth-sessions-v1.md)
- [Marketplace login issuance](marketplace-login-issuance-v1.md)
- [Browser delivery](browser-delivery-v1.md)

This document separates required safety boundaries from candidate Auth design
and open BFF/infrastructure decisions. It adds no route, schema, permission,
worker or refresh credential. The candidate choices below need explicit review.
Merging this document does not accept them or enable transparent refresh.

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

## 2. Member 1 clarification

Member 1 supplied the following direction for review, not approval:

| Area | Proposed direction | Still open |
| --- | --- | --- |
| Credential custody | Access/refresh tokens stay server-side, outside browser-readable responses/storage | Storage ownership and complete acceptance |
| Shared storage | PostgreSQL, authoritative selection, authenticated encryption with dedicated versioned keys; bind ciphertext to context/audience/session/generation/expiry | Schema, encryption/key configuration and restore procedures |
| Browser cookie | Opaque host-only HttpOnly, Secure, SameSite=Lax, Path=/; expiry cannot exceed Auth session deadline | Final delivery/continuity protocol and implementation |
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

The proposed hash is for high-entropy random secrets, not passwords. Password
hashing remains separate. Whether infrastructure requires keyed lookup/HMAC and
its own key lifecycle needs Member 4 review before choosing the final encoding.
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

## 7. Lost responses and reuse: decision required

Hash-only Auth storage cannot reconstruct a raw successor credential whose
response was lost. A metadata lookup cannot supply that missing credential or
make the old credential current again. Choose one reviewed recovery design before
implementing rotation:

| Option | Consequence and required review |
| --- | --- |
| No retained Auth credential response | After uncertain rotation, preserve its identity and resolve outcome; if credentials cannot be recovered, fence/disable the affected BFF context and use reviewed reference-based revocation/re-login recovery. No automatic additional issuance. |
| Bounded encrypted response recovery | Requires an explicit change to Auth credential-retention ownership, authorized retrieval proof, expiry, encryption/key management, deletion and restore policy; not approved by this document or Member 1's reply. |

The first option is the conservative candidate consistent with earlier explicit
recovery direction, not a finalized browser recovery protocol. If durable fencing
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

## 9. Review decisions and next implementation gate

| Owner(s) | Required decision/evidence |
| --- | --- |
| Member 2 | Final credential format/hash model, family invariants, atomic issuance/rotation and errors |
| Member 1 | BFF context continuity across tabs/reloads/bootstrap; explicit storage/cookie/delivery acceptance and implementation PR |
| Members 1/2 | Lost-response option, operation binding, cross-replica coordination, stale-result rejection and reuse policy |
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
