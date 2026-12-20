# Local Auth startup and registration delivery

Base main dc6464e (#356), extending #354. No activation or production provisioning.

## Native AppModule attachment

AppModule installs localAuthProviders(). Disabled configuration installs no accepting
provider. Enabled configuration is still parsed by phase3Config: test/development,
AUTH_PHASE3_ENABLED=true, AUTH_PHASE3_PROFILE=LOCAL_REVIEWED_V1 and
AUTH_PHASE3_PUBLIC_ORIGIN=https://localhost:18444 are required.

An explicit AUTH_PHASE3_HOST_MODULE must name an absolute operator-controlled .js
module exporting createLocalAuthOptions(context). This is trusted server host code,
not a request-selected module or a default fixture. It returns LocalPhase3HostOptions:
reuse context.database/admission/credentials/keys/emailVerification; supply the
existing registered payload keys, independently protected control-file pins,
rate/request custody keys, trusted-ingress resolver and reviewed Notification ports.
The module must live outside versioned secrets and application snapshots; runtime
must not be able to replace operator code or the independent control source.
There is no automatic creation of keys, accepting rows, grants or owner connections.

The async Nest provider calls attachLocalAuth, checks direct authentication as
local_e2e_auth_runtime (not owner/superuser/SET ROLE/inherited table owner/schema
creator), locks/checks the admission and Phase3 controls against independent restore
authority, creates local bindings and calls Phase3AuthModule.forRoot(bindings,config).
PHASE3_AUTH_PORTS exposes that exact receiving object. The dependency instances and
pool are shared with the normal AppModule; no duplicate DatabaseService is created.
Missing/invalid configuration, bindings, role or controls rejects startup. Disabled
ordinary startup preserves the existing native routes and their contracts.

AUTH_PHASE3_RESET_WORKER_ENABLED=true additionally requires the #354 worker options,
/password-reset, /verify-email and 1000ms poll configuration. The attachment's Nest
lifecycle provider starts/stops the actual bound worker and awaits its shutdown.
No worker is fabricated when its independent capabilities are missing.

## Register -> verification

LocalPhase3HostOptions.verification is mandatory for local accepting composition:
notifications is a VerificationNotificationClient-compatible submit port;
requireIssue(evidence,accountId,tx) is an independently registered current producer/
issuer capability, checked inside the issuance transaction. It must use bounded
local authority checks after lock waits, not remote network calls or DTO equality.
REGISTER payload authority alone is not this producer/issuer grant. No permit-all
implementation is installed in runtime; synthetic callbacks are test fixtures only.

createVerificationRegistration composes RegistrationService with an atomic account
and verification-token transaction under admission control. It checks payload and
issuer authority, supersedes any unconsumed account tokens, stores SHA-256 digest
only, and uses database time for a 30-minute expiry. Only confirmed commit permits
Notification dispatch. The link is exactly
https://localhost:18444/verify-email#token=<URL-encoded token>.
No token is returned to the browser or written to logs/outboxes. Existing verification
consumption is single-use; reset supersession/password/session invalidation is unchanged.

VerificationNotificationClient uses the #353 contract: POST
/internal/v1/notifications/email-verification, SUBMIT_VERIFICATION authority,
requestId equal to Idempotency-Key and original payload operation UUID,
{requestId,recipientEmail,verificationUrl,expiresAt,templateId:'email-verification-v1'}.
It preserves strict TLS/URL validation, bounded signing/fetch/response validation,
fresh service proofs, current permission checks, exact response echo and independent
READ_NOTIFICATION/CANCEL_NOTIFICATION reconciliation. No assertion/private key is
selected from browser data. Acknowledgement means durable Notification custody,
not email receipt. The operator host must compose its real registered signer/client.

Issuance or delivery uncertainty is not retried and cannot create a replacement
account/token/operation. Account/token history and the original payload grant remain
retained; hash-only storage cannot reconstruct an undelivered raw token. Reconciliation
uses original Notification request IDs and separately authorized lookup/cancel, not
repeated registration or verification issuance. Current-authority failure after commit
withholds success without claiming rollback. This PR does not invent a browser recovery
protocol for lost registration delivery; unresolved outcomes remain unavailable.

## Verification and boundaries

Auth unit/HTTP, PostgreSQL harness, build, typecheck, lint and diff checks are run.
New PostgreSQL composition coverage uses actual account/token persistence and labelled
Notification admission doubles; separate HTTP client tests cover transport validation.
Startup DI/role/control tests use explicit unit fixtures. This is not a claim of a
joint browser/SMTP/full restricted-role E2E smoke run or operator provisioning approval.

#356 writer grants remain the required baseline; no roles or privileges are changed.
The independent operator control/issuer/signing/custody inputs must be supplied before
opting in. Production/default gates, domainAttachmentReady, CHAT_REDACTION_RELAY_ENABLED,
Marketplace sources and 503 JOB_FILTER_NOT_AVAILABLE are unchanged. Root checkout,
other worktrees and stashes are preserved.

Observed verification: 952 Auth unit tests (70 suites), 86 HTTP tests (9 suites),
119 disposable PostgreSQL groups, Auth build, typecheck, authored-source lint and
whitespace checks passed. The new group additionally executes the startup role SQL
and proves an owner connection is rejected. No hosted CI or joint live delivery
result is inferred from these local results.

PR #357 audit correction: verification links use #token= with encodeURIComponent,
matching the page URLSearchParams parser. Password-reset links remain raw #<token>.
Producer-to-page Playwright coverage runs on desktop and mobile, checks fragment
removal before submission, and compares the submitted token to the producer digest.

Audit-fix verification: 952 Auth unit tests, 86 HTTP tests, 119 PostgreSQL groups,
Auth/frontend builds, both typechecks/lints and diff checks passed. Playwright passed
10/10 on installed Chrome 159.0.8154.112: two new verification cases and eight existing
Phase3 cases across desktop/mobile. A temporary channel/port-only local config was
removed after the run. Default bundled Chromium could not launch because absent;
its attempted download failed with ECONNRESET. No product/browser configuration changed.
