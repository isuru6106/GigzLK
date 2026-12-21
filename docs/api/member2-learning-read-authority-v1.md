# Member 2: Learning read caller, delegation and session contract v1

Base: main `afa6055`, merged #366. Status: implemented Auth receiver registration and opt-in typed adapters, **for Member 1/4 review; not runtime activation or an approved new delegation wire format**. No default Learning host is installed.

## Exact caller registrations

| Boundary | Registration / identity | Scope |
| --- | --- | --- |
| Learning -> Auth | Implemented `AUTH_LEARNING_SERVICE_ISSUER=urn:gigzlk:local:service:learning`. Add that issuer/subject and its public key to existing `AUTH_ASSERTION_KEYS_FILE`, audience `urn:gigzlk:local:auth`. | Only exact POST `/internal/v1/auth/session/check`, body `{accessToken}`; delegated user-token audience **marketplace**. No login, refresh, logout, cancellation, Admin, User, Contract or domain grants. |
| Trusted BFF -> Learning | Explicit `LearningCallerRegistration`: issuer/subject `urn:gigzlk:local:bff:marketplace`, audience `urn:gigzlk:local:learning`, authAudience `urn:gigzlk:local:auth`, callerScope `marketplace-learning-read-v1`, independently assigned id/version and restoreEpoch. | GET exact course UUID path: READ + DISCLOSE; exact `/progress`: READ_PROGRESS + DISCLOSE. No lists, lessons, assessments, badges or mutations. |
| Delegated learner | Current Auth-verified accountId/sessionId, application audience marketplace, PASSWORD authentication. | learnerId is that exact account, never an actor/role/session header, URL override or arbitrary user token supplied by a browser. Learning retains current publication/enrolment and action/disclosure authority. |

Auth rejects a Learning issuer colliding with Marketplace/Operations service or BFF identities. An absent issuer/key registration remains denied; the new slot does not reuse Operations authority. Separate registered key custody and audience validation apply on each hop. The client issues fresh 30-second RS256 service assertions (RSA >=2048, registered kid, fresh 32-character lowercase hex jti) for every Auth request. Auth consumes replay durably. Public key configuration uses existing `{issuer,subject,audience,keys:[{kid,pem}]}` entries; no private keys or production registration are added here.

User has WORKER/PUBLISHER profile eligibility endpoints, not a LEARNER profile kind. No User caller/eligibility grant is needed or added for this read slice. `consumer-clients.ts` membership lookup is for independently authorised assignment facts; a course read does not invoke it or gain READ_ASSIGNMENT_MEMBERSHIP. Neither ACTIVE session facts nor assignment facts grant Learning actions.

## Member 4 composition exports

- `services/learning/src/auth-session-client.ts`: `createLearningSessionClient(env, settings, assertRegistrationCurrent)` returns a `LearningSessionLookup`. Settings explicitly supply authOrigin, issuer, subject, authAudience, keyId/privateKey, timeoutMs (1..3000) and maxInFlight (1..32). HTTPS required; explicit disposable loopback HTTP is restricted to the existing reviewed non-production profile. No environment keys or grants are inferred. No redirects, raw tokens in logs/results, response extras, duplicate JSON keys, compressed/oversized bodies, stale registrations or service-error-to-user-error substitution.
- `services/learning/src/auth-read-authority.ts`: `createLearningReadAuthority(env, registration, admission, sessions)` returns #366's exact `LearningReadPorts`. `registration.preflightMs` is explicitly bounded to 1..3000, and Learning/Auth audiences must differ. Environment remains `LEARNING_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION` and existing test/development checks; no normal/production startup loader changes.
- Compose the returned ports with `createLearningReadHost(env, restrictedPool, ports)`. No automatic installation, role fallback, permissive registry or current-authority provider is supplied.

`LearningReadAdmission` is a **mandatory trusted host port**:

1. `admit(request, target, signal)` independently verifies registered BFF invocation proof, current authenticated server custody and exact delegated authority, and durably consumes replay once. Service identity alone does not establish learner/resource/action authority. It returns a fresh frozen `LearningReadDelegation` bound to invocationId (verified service jti), caller issuer/subject/audience/scope, registration id/version, delegation id/version, independently pinned restoreEpoch, GET/path/course UUID, learner account/session, exact two-action set, issuedAt/expiresAt, original access expiry and server-held accessToken. No request-supplied identity field is accepted as proof.
2. `assertCurrent()` checks the protected current registration/restore authority locally and synchronously.
3. `requireCurrent(evidence, action)` checks the **same captured** registration, delegation/action, learner/session, scope, versions, expiry and restore association locally and synchronously. No network, fire-and-forget work, promise result, newer identity substitution or process-local positive fallback is permitted. Missing/stale/unavailable authority denies. Independently revocable READ/READ_PROGRESS/DISCLOSE checks must remain distinct.

This PR intentionally does not select a new browser header or JWT extension as the accepting delegation proof. Member 1/4 must provide/review the actual `admit` implementation, registration and retained invocation association. Standard service proof plus a course/learner header is insufficient. The integration test uses a separately owned disposable authorizer table keyed by verified issuer/jti and bound to the exact retained resource; **that fixture is not a production wire protocol or BFF custody implementation**. It stores no raw access credentials.

## Preflight versus locked checks

The adapter captures the exact GET target before asynchronous work, completes trusted admission and bounded authoritative Auth session lookup, checks the returned account/session against delegation, then checks both action and disclosure authority locally. Only then does it return a fresh opaque frozen proof. Proofs cannot be reconstructed from JSON, copied across requests/compositions, or used for another course/learner/action. Raw credentials are not retained in the returned proof or local-check evidence.

`resolve` and `requireRead` recover only that internal association. All #366 post-lock, post-domain and final-disclosure calls use synchronous `requireCurrent` and local expiry checks; they never call the Auth client. The existing course PUBLISHED and learner/enrolment SQL checks remain Learning-owned.

**Freshness gate:** the network session check is a point-in-time fact, not a lease or permission cache. Production/accepting use remains blocked until Member 4 supplies and reviews an independently current local revocation/freshness/restore fence compatible with those synchronous callbacks. If revocation cannot be evaluated locally, deny rather than making network calls under locks or treating an admission snapshot as current. The captured invocation's <=30s maximum is not a revocation grace period. External revocation through physical commit/disclosure is not made atomic by this adapter. Fresh requests/retries need fresh service assertions and independently authorised invocation associations; uncertainty never authorises replacing the original association or reusing consumed admission.

## Errors and provisioning boundary

| Outcome | Auth receiver/client | Learning safe HTTP mapping |
| --- | --- | --- |
| Invalid/expired/untrusted service invocation | SERVICE_AUTH_INVALID; Auth proof permission remains SERVICE_ACCESS_DENIED | 401 SERVICE_AUTH_INVALID for invalid inbound proof; no user-credential claim. |
| Invalid, expired or revoked delegated session | 401 SESSION_INVALID | 401 SESSION_INVALID. |
| Auth dependency service-proof/configuration failure or unavailable state | Client 503 AUTH_UNAVAILABLE | Existing 503 DOMAIN_UNAVAILABLE; never SESSION_INVALID. |
| Missing/changed delegation, local freshness/restore authority | 403/503 according to current authoritative result | FORBIDDEN / DOMAIN_UNAVAILABLE. |
| Direct SELECT-only FOR SHARE / absent reviewed bridge | Direct SQL still denies 42501; explicit host requires migration 005 | Provisioned authorised progress succeeds; missing bridge fails closed, never fabricated success. |

The DomainErrors change allows only the two safe 401 codes above; no arbitrary upstream messages or credential details are disclosed. Auth/User continuity contracts and User ownership remain unchanged.

The Auth caller adapter itself adds no database privileges. In the combined #367/#368 native integration fixture, migrations 001-004 are followed by reviewed 005_read_locks.sql for gigzlk_learning_read_runtime and its separate non-login lock owner, including final ACL validation. Restricted runtime has SELECT plus exact lock-function EXECUTE, no direct UPDATE/INSERT/DELETE/DDL privileges. Authorised progress succeeds with unchanged enrolments; direct locks/writes still deny 42501. Draft/archived, foreign-learner, revoked-session/action and disclosure paths deny. Durable accepting delegation/custody, authoritative local fencing and environment activation remain separate reviews. Crew, ML DOMAIN_ATTACHMENT_READY=False, Chat relay=false, metadata readiness and production defaults are unchanged.

## Verification evidence and remaining handoff

- Prior #368 Auth evidence: 975 unit / 70 suites and 95 HTTP / 10 suites. This fixture-only follow-up rebuilds native Auth and applies its migrations; it does not claim those complete Auth suites were rerun.
- Combined Learning: 125 unit/PostgreSQL tests; typecheck, lint and build passed.
- Combined native Auth + restricted Learning integration: 9 tests passed against fresh disposable PostgreSQL 17, native Auth migrations/session/replay/JWKS, separately authenticated SELECT-only Learning LOGIN and actual HTTP read host. Delegation/custody/local fence are explicit fixtures; no real browser or production authority acceptance is claimed.
- Integration covers exact caller scope, wrong service audience, spoofing/signature/replay, actual persisted session expiry/revocation, local disclosure denial without additional network calls, unavailable Auth, provisioned progress success and unchanged direct-write/direct-lock privilege denial.
- Added dedicated native integration CI; hosted outcomes must be checked on the published PR revision. The native fixture explicitly provisions the reviewed bridge; no runtime activation is included.

Member 1: provide the reviewed immutable BFF invocation/delegation and server custody adapter. Member 4: review exact caller/key registration, protected local revocation/restore authority and deployment of reviewed 005 lock provisioning before any accepting composition. Member 2's Auth receiver allows session facts only; neither successful lookup nor User profile facts authorize Learning actions.

## PR #368 signing-deadline audit follow-up

The Auth session client races asynchronous RSA signing against the combined caller/deadline abort signal. Timeout returns AUTH_UNAVAILABLE without waiting for signing; late completion cannot dispatch HTTP and late failure is consumed. Uncancellable signing retains its in-flight capacity slot until settlement. Deterministic tests withhold signing, then resolve/reject it after timeout, and cover caller abort, zero late dispatch and no unhandled rejection.

Combined #367/#368 fixture alignment after merging main: the lint command retains read-locks.ts, auth-read-authority.ts and auth-session-client.ts. Native integration now applies 005_read_locks.sql after 001-004, uses the dedicated restricted runtime identity, passes the function ACL/startup audit, expects authorised progress success and preserves direct-write/lock denial. This resolves the fixture follow-up; real BFF custody/delegation, local revocation/restore authority and activation remain separate prerequisites.

Historical signing-fix evidence at #368: 975 Auth unit / 70 suites, 95 HTTP / 10 suites, 119 Learning and 8 native integration tests. Current combined fixture verification: 125 Learning and 9 native integration tests, native Auth/Learning builds, Learning typecheck/lint, syntax and whitespace checks; all databases are disposable. Authority fixtures remain explicitly synthetic.
