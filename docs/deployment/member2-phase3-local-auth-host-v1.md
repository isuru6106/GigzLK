# Member 2 local Auth host bindings v1

Base: main c85da31907a65d6c71ffb5e3f893bb8fb642f5cf, after #350, #352 and #353.
Implementation candidate for local review only. No host, real grant, role, key,
SMTP transport, browser delivery or production flag is provisioned/activated.

## Explicit host composition

Exports: services/auth/src/phase3/local-host.ts: createLocalPhase3Bindings,
LocalPhase3HostOptions. phase3.module.ts re-exports the factory.
The independently owned host obtains config with phase3Config(process.env), builds
bindings with createLocalPhase3Bindings(options, config), and installs
Phase3AuthModule.forRoot(bindings, config). PHASE3_AUTH_PORTS exposes server-only
register, confirmReset, login, session, verifyEmail and requestReset ports.
These are typed native receiving ports, not new public HTTP endpoints or browser
DTOs. Host transport must preserve existing assertion admission and safe BFF mappings.

Required opt-ins: NODE_ENV=test/development, AUTH_PHASE3_ENABLED=true,
AUTH_PHASE3_PROFILE=LOCAL_REVIEWED_V1, and
AUTH_PHASE3_PUBLIC_ORIGIN=https://localhost:18444. Missing bindings reject enabled
startup. Normal AppModule still calls forRoot() without bindings and cannot select
this host merely through environment flags. Production opt-in is rejected.

Worker additionally requires AUTH_PHASE3_RESET_WORKER_ENABLED=true,
AUTH_PHASE3_RESET_PATH=/password-reset, AUTH_PHASE3_VERIFICATION_PATH=/verify-email,
and AUTH_PHASE3_POLL_MS=1000 (the config default is also 1000). The local adapter
rejects any other link paths/poll interval. It starts only as an explicit module
provider, uses one retained in-flight promise, and stops/awaits that promise on shutdown.

Host inputs remain server-only: the service-owned DatabaseService (no extra owner
pool), existing assertion admission, credential verifier, access signing-key service,
email verification service, registered payload public keys/commitment material,
independent control registration, rate/request custody key IDs and buffers, verified
trusted-client-IP resolver, and independently reviewed Notification readiness/client.
No key, IP authority, control epoch or worker permission is taken from a browser DTO.

## Receiver semantics

- register(assertion, signedPayload, {email,password}): exact REGISTER/PAYLOAD,
  canonical payload plus independent DTO validation; account creation rechecks
  current authority under C and before settlement. Returns native pending-account
  metadata after confirmed commit/revalidation. No email-delivery/session claim.
  Existing RegistrationService consumers keep their existing behavior.
- confirmReset(assertion, signedPayload, {token,newPassword}): exact
  CONFIRM_PASSWORD_RESET/PAYLOAD; password policy is validated separately. Uses
  the real MarketplacePasswordResetService consumption transaction. Invalid,
  expired, consumed or superseded reset proofs map to 400 INVALID_RESET_TOKEN;
  uncertain mutation/disclosure maps to 503 PASSWORD_RESET_UNCONFIRMED. Successful
  native result is PASSWORD_RESET_COMPLETE with internal Date resetAt. Host/BFF
  serializes separately; no token is returned. Password/version/generation update,
  proof consumption and old Marketplace-session invalidation remain atomic.
- Service assertions and signed payload admission remain independent; one-time
  replay consumption is never repeated within an admitted request. Existing
  login/session/verification/reset-request behavior remains in place. Committed
  mutation followed by denied disclosure is not rollback or replacement authority.

## Independent local restore/control input

local-control.ts exports LocalRestoreControl and LocalControlOptions. The operator
provides an absolute, bounded (64 KiB) read-only control-file mount OUTSIDE all Auth,
BFF and application snapshots. The file, its signing key and the host's pinned
issuer/audience/public key/epoch/revision must be independently protected. Runtime
receives the public key only. It cannot sign, provision, rotate or update authority.
Do not generate the pin from AuthPhase3Control or from the signed file itself.

Local wire envelope: {payload,signature}, both canonical unpadded base64url.
Signature is RSA-SHA256 over the exact UTF-8 JSON payload bytes (RSA >=2048 bits).
LocalProtectedControl specifies the signed payload: version
GIGZLK_LOCAL_AUTH_CONTROL_V1, exact issuer/audience/epoch/revision, enabled,
issuedAt/expiresAt (integer UTC ms), and at most 128 individually identified grants.
Permit lifetime is <=30000ms with no future-issued allowance. Missing, malformed,
stale, expired, revoked, wrongly signed or wrong-pin input denies synchronously.
No signer or renewing/provisioning process is installed by this PR.

assertRestoreCurrent rereads/verifies the independent input on every check;
PayloadAuthorityService separately locks/checks the actual AuthPhase3Control row.
Worker transactions require C, the enabled control row, matching restore epoch,
exact local HTTPS origin, DB-time freshness, and current external authority after
waits. Reading restored application rows alone never approves access. There is no
network call while these database locks are held.

**Operator prerequisite, not a software claim:** read-only mounts and signed files
alone do not supply rollback protection against restoring the independent authority
itself. Member 4 must keep the source and pins outside application restore, quiesce
and settle in-flight work, advance the independently protected epoch/revision BEFORE
re-enabling restored state, and provide fresh authority. Replaying an old independently
signed record must be prevented by that protected source/pin lifecycle. This local
verifier is not an accepting production RecoveryRestoreAuthority; its existing
normal-runtime implementation stays default-denying. No commit-wide external
revocation guarantee is claimed: checks are point-in-time, followed by normal commit
uncertainty handling. External revocation does not undo an already committed mutation.

## Concrete reset-worker authority and retained identity

local-reset-worker.ts exports createLocalResetWorker and LocalResetWorkerOptions.
The signed external control names distinct exact-operation DISCOVER, CLAIM, SETTLE,
LOOKUP_ACCOUNT and ISSUE grants with ID/version, worker issuer, original caller,
operation UUID, expiry and revoked state. ISSUE additionally binds the exact account;
other actions use accountId=null. IDs cannot be duplicated. RECORD remains the
separate browser payload grant path, never a worker capability. Discovery returns
at most one PENDING original request. PROCESSING/UNCERTAIN are never reclaimed.

Proof handles are immutable, process-local WeakMap entries; knowledge/copies of
identifiers confer no authority. Queue transitions recheck the exact action grant
under locks. ISSUE is single-use in process and first reserves the original request
once in AuthPhase3ResetIssue before invoking the native 30-minute v1 issuer. The
new table has an exact queue FK, account FK, immutable binding, restrictive deletion
and no update/delete/truncate path. Its maximum cardinality is bounded by retained
queue records/admission budgets. No cleanup or automatic reservation release exists.
Lost reservation/issue acknowledgement retains identity and cannot issue again.

Links remain https://localhost:18444/password-reset#<raw-token>. The native issuer
keeps digest-only token storage, supersession and single-use consumption. Only the
Notification client receives the raw link; logs/outboxes/worker reservations do not.
DONE means confirmed Notification custody, not SMTP/browser delivery. Delivery
uncertainty quarantines the worker, attempts separately authorized UNCERTAIN settlement,
and preserves history. Reconciliation uses original request IDs, separate Notification
READ_NOTIFICATION/CANCEL_NOTIFICATION proofs and fresh assertions, with no reissue.

## Role and owner handoff

Member 1: compose typed ports behind current payload/pre-auth/custody/cookie rules;
registration creation is not verification delivery, and reset completion is not
browser login. Member 3: supply the #353 receiving registration and restricted
Notification client/signing/read/cancel composition; test client doubles below are
not acceptance of that complete transport. Member 4: review/provision the independent
control owner, file/pin custody and restore procedure plus full Auth writer privileges.

#352's auth_runtime template is ONLY authority/replay access: it cannot perform
full registration/login/reset writers. Do not widen it silently or use owner credentials.
The new local table needs runtime SELECT/INSERT only, no UPDATE/DELETE/TRUNCATE/DDL;
its migration owner and external control signer remain separate from runtime. Full
restricted LOGIN end-to-end evidence is a remaining deployment prerequisite.

No domainAttachmentReady setting, production default, BFF delivery gate, Marketplace
source or 503 JOB_FILTER_NOT_AVAILABLE behavior changes. No production activation.

## Verification

Auth unit/HTTP suites, build, typecheck, lint and whitespace checks are required.
The disposable check-refresh-persistence-review.cjs suite applies real migrations and
exercises actual PostgreSQL account/reset/queue/control/reservation tables. New groups
cover registration, reset consumption/supersession/session invalidation, concrete
worker transitions, CLAIM revocation during observed lock wait, uncertain delivery
and restart, immutable reservations, and mismatched independent/application epochs.
New groups use owner-created synthetic records and a labelled Notification client
double; they do not claim a joint BFF/Notification TLS or full restricted-role run.
Unit control-signature fixtures use fresh ephemeral keys and task-owned temporary files.

Observed local results for this revision: 943 Auth unit tests (68 suites), 86 HTTP
tests (9 suites), 118 isolated PostgreSQL review groups (six new local-host groups),
Auth build, typecheck, authored-source lint and whitespace checks passed. No hosted
checks or full private TLS/BFF/Notification restricted-role joint run is claimed.
