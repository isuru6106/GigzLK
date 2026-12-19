# Member 2 Phase 3 Auth/protected-search composition

Base main: 0b4f8a2f60ae1844d9fba5ae8e576d192cdceb25 (merged347).
Infra reference: Draft348, abbe0ec0f3dc522062345e473c39a5adf12dddb4,
docs/deployment/member4-phase3-local-readiness-v1.md on that branch.
Status: implemented server components and explicit opt-in composition. NOT browser
custody/delivery or Notification receiver activation. The project owner confirmed
both Member1's accepting custody and Member3's receiver registration remain absent.

## Store and clock contract

PostgresPreauthContext implements the one PreauthContextStore. Context IDs and
per-context epochs are independent random32-byte, canonical43-char base64url
values; SQL checks canonical last bits. The independent UUID restore_epoch is
stored separately and checked against the explicit protected authority callback.
No UUID conversion, alias, imported session reference or implicit restore approval.

The shared346 factory accepts an async now provider; its identity fields remain
immutable, while PostgreSQL stamps issuedAt/expiresAt under the control lock.
Caller-supplied clocks cannot extend context/CSRF validity.15m context is absolute;
CSRF lasts at most5m and cannot exceed context expiry. Cookie is Expires-only,
HttpOnly/Secure/SameSite=Lax/Path=/, no Domain; no authenticated/recovery cookie is
written. Existing-cookie GET never renews a cookie or changes the context epoch.
A context must be confirmed by an existing selector before mutation CSRF succeeds.

An unconfirmed first allocation prevents a second first allocation across replicas.
This is a deliberately conservative GLOBAL non-prod first-contact permit, not a
scalable browser identity mechanism. An uncertain COMMIT keeps its original row
and fences further allocation; no timeout/expiry deletes it or authorizes replacement.
A confirmed original selector may resolve the existing record; a stale/foreign
selector cannot allocate. The local instance also quarantines uncertain allocation.
Independent restore/owner reconciliation remains required before releasing unknown
history. This guard does NOT establish Member1's missing full cookie-ordering,
first-contact/browser coordination or authenticated delivery protocol.

The SQL is a fresh-schema definition, applied only explicitly to a dedicated BFF
schema. It is NOT an ALTER of an existing UUID deployment. Old UUID tables/history
must remain retained and fenced until an independently reviewed cutover. Old
protocol/missing columns fail unavailable; there is no startup DDL, reset or backfill.
Runtime must not own schema/triggers; deployment-role evidence for these new tables
is not claimed by the owner-fixture tests.

## Shared proof bytes and authority

Single source: services/auth/src/phase3/payload-proof-v1.ts. BFF payload-proof.ts
re-exports the encoder/generator; the snapshot parser alone still grants nothing.
Shared fixed vectors: services/auth/test-fixtures/payload-proof-v1-golden.json.
Its sequential-byte key is explicitly public synthetic fixture data, never runtime.

Payload bytes are UTF-8 JSON of:
["GIGZLK_PAYLOAD_UTF8_V1", action, [[field,value], ...]]. Field order:
LOGIN/REGISTER=email,password; VERIFY_EMAIL=token; REQUEST_PASSWORD_RESET=email;
CONFIRM_PASSWORD_RESET=token,newPassword. Strings are exact well-formed Unicode:
no trim, case fold or NFC normalization. Unknown fields/accessors/invalid UTF-16
reject. DTO validation remains mandatory and independent of encoding. Input key
insertion order never changes bytes. Fixed JSON escaping and exact UTF-8 bytes
are pinned for all five actions and both PAYLOAD/VERIFICATION stages in Auth and BFF tests.

Proof frame order is version,stage,callerIssuer,serviceAudience,application,
contextBinding,bffEpoch,operationId,action,method,path,commitment triple,deadline,
admission tuple. Commitment triple=algorithm,keyId,digest (digest null when deriving
the HMAC); admission is null for PAYLOAD or the exact namespaceId,epoch,
attemptComponent,attemptId for LOGIN VERIFICATION. Purpose-separated HMAC-SHA256
covers that original scope plus payload bytes, using a separate32-byte server key.
No unkeyed credential digest or raw payload is stored in grant/replay records.

GIGZLK_SIGNED_PAYLOAD_V1 is a SERVER-ONLY envelope: issuer/subject/audience/keyId,
issuedAt/expiresAt in UTC milliseconds, random32-hex nonce, proof and RSA-SHA256
signature over a fixed ordered frame. Public keys must be pre-registered RSA>=2048;
requests never supply trusted keys. Signed lifetime<=30s, zero additional skew,
expiry bounded by the proof deadline. Service-assertion audience and delegated
user-token audience remain separate. Never send this envelope to browser JSON,
logs or reconciliation queues. No new external HTTP proof field/route is mounted.

PayloadAuthorityService requires explicit opt-in, an independent restore callback,
trusted key/commitment registrations, enabled AuthPhase3Control and exact owner-
provisioned AuthPhase3PayloadGrant matching the whole proof/caller/key/restore scope.
It consumes durable nonce replay once before password work and returns unforgeable
per-invocation evidence. Repeated authorization checks re-use that evidence, not the
incoming assertion/nonce. Under-lock DB time, grant version/revocation, exact proof
and protected restore are rechecked. Copying/parsing an evidence object is denied.
Uncertain replay admission returns no evidence and cannot authorize verification.

Revocation/provisioning must use C-first ordering; runtime may not insert/change
its own grants, keys or controls. Current checks are local, bounded database work;
no network authority fetch under locks. Expiry/revocation after the final check is
not a physical-COMMIT or response-delivery guarantee. Production key ownership,
rotation/quiescing, new role grants, measured budgets and independent restore remain
unapproved. No accepting grant auto-provisioner or cleanup is provided.

## Auth and reset composition

createPhase3AuthPorts composes real existing service assertion admission/replay,
MarketplaceLoginWorkflowService, CredentialsService, access signing, current-session
validation and EmailVerificationService. Login pins the exact admitted verification
claim, original namespace epoch and proof/context, and binds the verified account's
email/credential version/generation to that payload before issuance. Verification
has a current-authority callback inside a C-first transaction and uses DB time for
token consumption. Session checking remains independently service-authorized and
uses authoritative current session/account state. Results are server-only: Member1
must provide encryption, durable selection, Secure session/Strict recovery cookie
confirmation, fencing and browser-safe mappings; this branch cannot supply them.

createPhase3ResetRecord uses per-invocation authenticated evidence for RECORD only,
trusted ingress IP evidence and real rate/request stores. It does not create CLAIM,
SETTLE or ISSUE grants. Account lookup/issuance/delivery remain outside generic202;
missing registration/readiness denies before processing. Exact original IDs survive
uncertain outcomes. No client-supplied IP or account ID becomes authority.

Phase3ResetWorker is single-in-flight with an explicit Nest lifecycle and polling
budget. Independent discovery/CLAIM/SETTLE/ISSUE capabilities are required. It claims
once, resolves eligible account state, issues once and submits the original request
ID through ResetNotificationClient. The link is exact configured HTTPS origin/path
with token only in fragment. DONE acknowledges Notification custody, not email or
browser receipt. Unknown issuance/submit/settlement quarantines; no automatic reissue,
new operation or requeue. Capacity stays occupied while settlement is pending.
Independently authorized lookup/cancel still target the original request while the
mutation worker is quarantined; missing results never authorize replacement.

Receiver readiness must explicitly cover Member3's existing v1 registration and
current authority. Native Notification still denies, so no actual sender/worker is
started in this task. The positive PG worker case uses the real Auth queue/issuer
and a labelled HTTP Notification fixture; it does not prove Member3's receiver,
SMTP/Mailpit or real email acceptance. Verification link generation remains Member3
owned; both reviewed paths must be provided explicitly, with no invented page path.

## Implemented configuration (server only)

| Name | Requirement/default |
|---|---|
| AUTH_PHASE3_ENABLED | exact true/false; absent=false |
| AUTH_PHASE3_PROFILE | LOCAL_REVIEWED_V1 required for opt-in |
| NODE_ENV | test/development only for opt-in; production rejects |
| AUTH_PHASE3_PUBLIC_ORIGIN | exactly https://localhost:18444 when enabled, per348 |
| AUTH_PHASE3_RESET_WORKER_ENABLED | absent=false; true requires Auth opt-in and all worker bindings |
| AUTH_PHASE3_RESET_PATH | explicit reviewed same-origin absolute path; no query/fragment/host |
| AUTH_PHASE3_VERIFICATION_PATH | explicit reviewed same-origin absolute path; no default |
| AUTH_PHASE3_POLL_MS | default1000; integer100..60000; one in-flight operation |

Phase3AuthModule.forRoot(bindings, config) exports PHASE3_AUTH_PORTS and optionally
the worker. Normal AppModule imports an empty module by default. Setting flags in
normal AppModule WITHOUT independent bindings fails startup; flags do not construct
custody, trust registrations or a sender. An explicitly reviewed joint composition
must provide the service-owned DB/pool, initialized credentials/signing/admission,
protected authority, exact registered keys/grants and receiver-ready worker bindings.
No private manifest/env/key/SMTP credentials are committed. Grant provisioning,
migration-owner, runtime and independent revoker identities remain separate.

Internal Notification transport still requires HTTPS; the existing explicit
loopback HTTP test exception is used only in fixtures. No TLS bypass, production
HTTP exception or gateway route/infra change is introduced.348 itself was read,
not merged or deployed from this branch.

## Remaining owner dependencies

- Member1: accepting encrypted custody, session/recovery delivery, complete first-
  contact coordination, approved page paths and original-operation association.
- Member3: registered Notification receiver/current permissions and worker transport.
- Member4: protected restore and new restricted-role/provisioning/key/TLS acceptance.
- Metadata category/location/shift population remains unapproved: native
  JOB_FILTER_NOT_AVAILABLE503 and protected no-anonymous-fallback remain unchanged.

## Verification

Final local results:

- Auth932 unit tests/67 suites;86 HTTP tests/9 suites: passed.
- Auth PostgreSQL112 groups: passed, including7 new Phase3 groups for real proof/
  replay/current grants, lock-wait revocation, uncertain admission, service-signed
  login/session, atomic verification, isolated RECORD and real queue/issuer worker.
- BFF227 tests, including6 shared golden vectors covering all actions and both
  stages: passed. Admission UI29 and UI contract13 tests: passed.
- Opaque pre-auth PostgreSQL11 tests and BFF/native reset deadline8 tests: passed.
- Marketplace72 PostgreSQL/HTTP tests and9 runtime tests: passed; catalogue population
  and anonymous-fallback rules remain unchanged.
- Auth/BFF typecheck and lint passed (Auth generated Prisma output excluded).
  Auth, Marketplace and BFF production builds passed. BFF build ran sequentially
  with RAYON_NUM_THREADS=2 for build resource use only; no runtime config changed.
- Whitespace/syntax checks passed. Initial unused-clock lint findings were fixed.
  One concurrent verification subprocess exited134 at Prisma fixture setup; a fresh
  isolated rerun completed all112 groups. Failed attempts are not counted as passes.
- Not run: actual Member3 receiver/SMTP/Mailpit or browser accepting custody/E2E,
  new-table restricted-role provisioning, shared migration, production activation.

No shared schema, container, key or environment is provisioned; integration runners
own disposable PostgreSQL fixtures. No live browser, email or production acceptance
is claimed.

## New-table privilege requirements (proposed, not deployment approval)

FOR UPDATE requires UPDATE privilege on at least one column; SELECT alone is
insufficient. Proposed runtime: SELECT on Phase3 control/grants, column UPDATE(id)
for their locks, and INSERT/SELECT on replay rows. Control CHECK fixes id=phase3;
the grant trigger rejects identity rebinding. No runtime grant insertion, revocation,
DELETE/TRUNCATE/DDL, owner membership or trigger control. Independent revoker:
C-first locking and column UPDATE(revokedAt), without provisioning privileges.

BFF store needs SELECT/control UPDATE(id), context SELECT/INSERT and
UPDATE(confirmed_at), CSRF SELECT/INSERT plus column UPDATE(digest) solely for
row-lock privilege (the immutable CSRF trigger rejects actual updates). Migration
ownership remains separate. New table tests use disposable owners; earlier E6
restricted-role tests do not establish these new deployment grants. Member4 must
verify/provision independently authenticated restricted connections before use.

AuthPhase3PayloadGrant retains original admission references in proof JSON and
replay retains grant identity. Include both in session-reference/recovery inventory;
expiry is not deletion. This work approves no cleanup or session retirement.
