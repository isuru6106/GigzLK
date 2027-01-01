# Learning PR 7: owner-side issuer/receiver registration

Base: `origin/main c890dd0`. **Unmounted implementation for review, no live
delegation issuance, provisioning or activation.** This internal registration
model adds no JWT claims, browser fields, transport headers or changes to the
existing `LearningReadTicket`/association schemas. Learning PR 8 remains separate.

## Existing contracts reused

- [Learning read authority](member2-learning-read-authority-v1.md): exact BFF
  issuer, separate Learning/Auth audiences, caller scope, course/progress paths,
  read/disclosure action sets and current local checks.
- [Member 1 invocation/custody contract](member1-learning-invocation-custody-v1.md):
  original durable ticket before issuing, immutable association before credential
  selection, confirmed encrypted custody and current original account/session.
- [Existing native Auth registration](member2-phase2-learning-cross-service-review-v1.md):
  `AUTH_LEARNING_SERVICE_ISSUER` and the public-key template already allow only
  Learning's exact Auth session-check POST. This PR does not duplicate it.

## Owner implementation and default closure

[LearningDelegationRegistry](../../services/auth/src/service-auth/learning-delegation-registration.ts)
is an internal class; no provider/module/controller/runtime imports it. Empty
constructor configuration denies. Explicit records without independent current
authority also deny. `APPROVED` text in a file, public-key possession, profile
facts or a current session cannot authorize a resource read.

| Record | Strict fields / policy |
| --- | --- |
| `LearningIssuerRecord` | Independent `id`, positive bounded `version`, PENDING/APPROVED/REVOKED state, exact issuer/subject, validity window, bounded public key inventory. Issuer=subject `urn:gigzlk:local:bff:marketplace`; no browser/service/Operations impersonation. |
| `LearningIssuerKey` | Exact `kid`, public RSA KeyObject >=2048 bits, PENDING/ACTIVE/RETIRED state, not-before and expiry in Unix milliseconds. No private key or secret is accepted. Unknown/duplicate kid, expired/future/retired key denies. |
| `LearningReceiverRecord` | Independent `id`/version/state/window; exact issuer-record ID/version; separately configured delegation `grantIssuer`/`grantIssuerVersion`; receiver issuer=subject `urn:gigzlk:local:service:learning`; audience `urn:gigzlk:local:learning`, independent authAudience `urn:gigzlk:local:auth`; scope `marketplace-learning-read-v1`, independent restoreEpoch UUID, explicit read permissions only. |

IDs, grant-issuer values/versions, actual public key/kid/fingerprint inventories,
windows, approval and protected revocation/restore sources must be separately
reviewed/provisioned. Test values are fixtures, not new approved registrations.
Records are defensively copied/frozen, have exact keys, and do not load `.env`
or other environment configuration. No database schema is needed for this
configuration/validation component; no migration or normal migration-plan change.

`verifyInvocation(token,receiverId)` uses Auth's existing
`validateServiceAssertion` (strict compact/JSON/header/signature/claims) against
only the selected pinned issuer/subject/receiving audience/kid. Registry checks
also require an active approved issuer/receiver/key, <=30-second assertion,
nonfuture issuance, current expiry and independently current versions/restore.
It returns a frozen opaque object retained in a per-instance WeakMap. It does
not retain the raw JWT and does **not** consume replay or admit a Learning request.

`authorize(invocationProof,target,signal?)` resolves a separately authorized
owner grant through a mandatory trusted port. Target is exactly GET plus the
course UUID/path, native learner/session and one ordered action pair:

| Target | Required receiver, owner and current actions |
| --- | --- |
| `/api/v1/learning/courses/:courseId` | READ and DISCLOSE |
| `/api/v1/learning/courses/:courseId/progress` | READ_PROGRESS and DISCLOSE |
| Enumeration, lessons, assessments, badges, mutations, Admin/MFA | Unsupported/denied |

Owner grant binds the exact registered grant issuer/version, grant UUID/version,
BFF issuer-registration ID/version, Learning receiver ID/version, verified jti/kid,
entire original target, native account/session/expiry, independent owner grant
expiry and explicit action subset. Unknown fields or mismatched versions/target
deny. Coarse permission checks precede concealed missing/foreign results. The
owner must authenticate retained invocation/custody and resource provenance;
request-supplied course/account/session identifiers grant no authority.

The return is another per-instance opaque handle, not a serialized delegation
receipt or accepting wire proof. `requireCurrent(handle,action)` rechecks captured
issuer/key/receiver/grant, expiry, session/revocation and disclosure locally.
Copies, JSON objects, cross-instance handles and wrong-action use fail closed.
The same verified handle permits at most one owner authorization attempt; this
is process-local misuse protection, **not durable replay/idempotency semantics**.

## Mandatory current authority, ownership and boundaries

`LearningOwnerRegistrationAuthority` is deliberately not implemented or attached:

1. `assertRegistryCurrent(evidence)` independently verifies current issuer/key,
   receiver and grant-issuer registration versions/approval, revocation and
   protected restore epoch. Snapshot application rows cannot self-attest safety.
2. `resolve(invocation,target,signal)` verifies the original persisted BFF ticket,
   custody/delegation association, confirmed selection/fence and current native
   Auth session facts, then returns an exact owner-authorized grant. All remote
   resolution occurs before locked Learning callbacks; identifiers are insufficient.
3. `requireCurrent(phase,evidence,action)` synchronously rechecks the same captured
   grant identity, current native-session/revocation feed, resource/action and
   disclosure policy. No network call, Promise, mutable shared request context,
   stale positive fallback or profile-based inference is accepted.

Expiry is rechecked after synchronous callbacks. Two grants for the same scope
retain distinct IDs/revocation state. These checks define a current local boundary,
not an atomic cross-service commit/disclosure guarantee. Session-check success
is a point-in-time fact, never a lease. An accepting host must fail closed if its
independently current revocation/freshness/restore source is missing or stale.

- **Member 1:** original invocation/delegation and encrypted BFF custody inputs,
  cookie receipt/selection generation/fences, no browser-supplied role authority.
- **Member 2:** native Auth identity/session verification and owner-side exact
  registration/audience/grant-version validation. Existing Marketplace profile
  facts remain metadata only; no new User or Marketplace resource permission.
- **Member 4:** Learning resource READ/READ_PROGRESS/DISCLOSE policy, durable
  one-time replay admission, independently protected current/restore source and
  provisioning. Nothing bypasses read locks or owner/runtime DB separation.
- **Contract:** no new Contract receiver scope or grant. Existing membership
  facts, Operations lookup, Crew or accepted-offer handoff cannot authorize Learning.

## Errors and audit

| Owner-side result | Fixed outward code |
| --- | --- |
| Missing/unapproved/expired/revoked registration/key, service-proof failure, unknown upstream error, missing/stale authority, timeout/capacity | 503 AUTH_UNAVAILABLE |
| Verified caller/owner lacks coarse read/disclosure action | 403 FORBIDDEN |
| Authorized resource is missing/foreign/concealed or native association mismatches account/session | 404 NOT_FOUND; no existence/record disclosure |
| Trusted native Auth establishes delegated session invalidity | 401 SESSION_INVALID only |

An arbitrary service/upstream 401 is not user invalidity. Errors contain no raw
provider/DB messages. Optional audit sees fixed `{phase,result:'DENIED',code}`
only, without issuer IDs, course/learner/session, JWT, key or credentials. Audit
sink failure/async completion does not admit work. Existing Learning HTTP's own
invalid-inbound-proof mapping remains unchanged; this table is the new internal
owner-side projection, not a silent change to Member 4's receiver contract.

`authorize` has a configurable 1..3000ms combined wait, at most two in-flight
owner lookups, caller abort propagation and rejection handling for late failures.
Timeout retains capacity until underlying work actually settles. It cannot
return late success or authorize retry/replacement of an unresolved original
invocation. Deployment-wide quotas, owner retention and settlement remain PR 8
and operator responsibilities; this component issues/persists no delegation.

## Verification and PR 8 handoff

[Unit tests](../../services/auth/src/service-auth/learning-delegation-registration.spec.ts)
cover default denial, unregistered/pending/revoked issuers and receivers, audience/
scope mismatch, unknown/expired/retired keys and overlap, immutable proofs,
per-grant revocation, service-vs-user errors, audit hygiene and withheld owner work.
[Native integration](../../services/auth/test/learning-delegation-registration.cjs)
uses real Auth migrations/session creation/session predicates and real signed
service assertions. Caller/grant/restore/disclosure registrations and the original
credential-verification claims are labelled fixtures; this is not full browser
custody, durable replay, restricted deployment-role or live Learning evidence.
Actual persisted session revocation/expiry deny; no replacement session is created.
Hosted Auth CI runs the native case after migrations, without new activation.

Before PR 8, jointly provision/approve exact issuer/receiver/grant-issuer records,
key custody/rotation and independently protected current registration. Then supply
the reviewed persistent original-ticket association, one-time replay/capacity,
encrypted custody resolution and current native session/revocation propagation;
compose LearningBridgePorts only in the separately reviewed PR. Map these internal
records to existing registration/ticket schemas without inventing new wire proof.
Complete restricted-role, multi-process revocation/restore and bounded joint tests
before any explicit environment activation decision.

Unchanged: normal AppModule/startup, existing Auth grants, Crew receiver mounting,
throwing Crew AssignmentTransport.submit/lookup, DOMAIN_ATTACHMENT_READY=False,
CHAT_REDACTION_RELAY_ENABLED=false, Learning 005_read_locks.sql, Admin/MFA,
all migration plans and production defaults. No deployment or merge authorized.

Local verification: 988 Auth unit tests (71 suites, including 13 new registry
cases), 95 HTTP tests (10 suites), 5 native PostgreSQL registration/session tests,
and 7 existing native session HTTP boundary checks passed. Auth build, full
source/test TypeScript lint, no-emit typecheck, new CJS syntax, relative doc links
and whitespace checks passed. Disposable PostgreSQL containers and generated
native test keys were removed. Marketplace/Contract/Learning runtime sources were
not changed; their complete suites were not rerun. Hosted CI belongs to the
published Draft PR revision and is reported separately.
