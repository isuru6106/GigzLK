# Isolated Auth refresh persistence review harness

Owner: Member 2. Local evidence: 6 December 2026. No live flow is enabled.

Run from the repository root with Node 24, Docker and the locked Auth dependencies
already installed:

```powershell
node services/auth/scripts/check-refresh-persistence-review.cjs
```

The [runner](../../services/auth/scripts/check-refresh-persistence-review.cjs)
does not accept a database URL. It creates a uniquely named PostgreSQL 17 container,
dynamic loopback port, random test password and fresh gigzlk_auth_refresh_review
database. It overrides DATABASE_URL only inside this process/its children and
does not use shared credentials. Normal success/failure cleanup stops the exact
container with --rm, removing its disposable data. Forced termination can leave a
container behind; inspect its unique gigzlk-refresh-review prefix before cleanup.

The runner invokes installed Prisma migrate deploy against all actual Auth base
migrations and verifies history. It reads the candidate SQL from docs/api,
checks its transaction guards and removes only its outer BEGIN/ROLLBACK in memory.
It first verifies DDL rollback, then commits the candidate schema only in that
disposable database so separate connections can exercise real commit/wait behavior.
The review file and production migration tree are not modified.

It generates the local Prisma client and builds Auth to exercise the actual
unacknowledged-admission cleanup service and session-state checker. Existing dist
output is refreshed. It neither installs/upgrades dependencies nor enables routes.
Docker may retrieve postgres:17-bookworm if absent; Prisma tooling may need its
normal installed engine/cache.

## Hosted verification

The [Auth workflow](../../.github/workflows/auth-service.yml) defines an independent
refresh-persistence-review job on Ubuntu with Node 24, locked Auth dependencies
and a ten-minute timeout. It runs the same root-level command above. The harness
owns its database/container; it does not share the existing Auth CI service database.
Auth source, the candidate SQL, this runbook and workflow changes trigger the job
on pull requests and pushes to main; manual dispatch is also supported.

The job definition has been added locally; hosted success is not yet verified.
Existing local results below do not establish a successful Linux/GitHub run.

## Local evidence

All 16 review groups passed locally. The run printed candidate SQL SHA-256
`06bf0ddf9136d27b149e99a34f216c4f43a228937d3d92fa8a3c2d3712fea719`.

- Real base migrations/history, candidate DDL execution and rollback isolation.
- Binding/expiry equality, malformed digest/generation, immutable history and
  deferred missing-reference failures, including rollback at actual COMMIT.
- Exact duplicate metadata, changed binding, different operation on consumed source,
  same caller/operation across families, and missing-operation/cross-family failures.
- Historical lookup after consumption/expiry/revocation, terminal generation,
  denied/missing outcomes, and disabled-control recovery after explicit reenable.
- Competing rotations and both rotation/revocation/password-version-change orders.
- Observed C-lock, unique-index conflict and deferred-FK waits using
  pg_blocking_pids, pg_stat_activity and ungranted pg_locks, not timing-only inference.
- Blocked account/session/attempt/history deletion; the actual cleanup preserves
  session-linked reservations. A separate real cleanup run holds R while waiting
  to delete T, then removes the eligible session-free attempt/reservation.
- Actual authoritative session check succeeds before synthetic revocation and
  rejects the same proof after session revocation/password-version increment.

An initial deferred-wait fixture assumed an uncommitted invisible target would
wait; that assertion failed. The final test deliberately locks an already committed
referenced row and verifies the actual blocked relationship. Passing evidence
above refers to the final complete run, not the failed fixture.

## Evidence limits and next dependencies

### Internal password-change follow-up

MarketplacePasswordChangeService is an unmounted internal transaction. Its proof
resolver must independently establish current-password/recent-auth/session and
caller/context authority; both ports deny by default. Current action permission
is rechecked after C/account/ordered-session locks. Argon2id hashing is outside
the locks, using registration's parameters and 15..128 character bounds without
whitespace normalization. Malformed UTF-16 is rejected before hashing.

Hash replacement, credentialVersion advancement, marketplaceAuthGeneration
advancement and existing Marketplace-session revocation are atomic. Stale proof,
invalid initiating session, exhausted counters and future non-Marketplace session
audiences fail closed. Global password identity must not silently leave future
audiences active; their policy requires review before an accepting adapter.

Fresh local evidence: 757 unit tests, 82 HTTP tests and 28 PostgreSQL groups passed;
focused lint, formatting, production/focused-test typing and script checks passed.
Real hashing verifies old/new password behavior, rollback, scope, current grant
denial after a wait, both issuance/change orders, competing password changes and
revocation winning during outside-lock hashing. Authority remains synthetic.

No route, proof format/lifetime, recent-auth/MFA policy, reset delivery, successful
outcome receipt, automatic retry, future refresh-family invalidation or live
password-change flow is approved. Uncertain commit acknowledgement returns
unavailable without a rollback/success claim. This adds no migration.

### Marketplace authentication-generation follow-up

A separate Account.marketplaceAuthGeneration counter now fences in-flight
Marketplace credential validation. It is captured with the password hash before
Argon2 verification, required explicitly by all three session writers and checked
under C/account locks. Internal revocation advances it atomically with existing
session revocation. Password credentialVersion and other audience policy are not
repurposed. Missing/malformed snapshots fail closed; there is no fallback to 1.

The additive 20261206_marketplace_auth_generation migration initializes stored
accounts at 1 and rejects nonpositive counters. It was exercised only in disposable
databases, including a populated pre-migration schema. This does not authorize a
shared/live migration. All issuance replicas must use the new snapshot/check
before accepting fenced revocation; mixed old binaries can bypass the check.
Downgrade, deletion and restore require separate operational review.

Fresh local evidence: 731 unit tests, 82 HTTP tests, 24 PostgreSQL groups, focused
lint/typing and the full Java-to-Auth/Contract rehearsal passed. A real Argon2
verification paused across revocation retains generation 1 and is rejected by all
three issuance paths after generation 2 commits. Fresh revalidation succeeds.
Both commit orders, counter/session rollback and maximum-generation denial are
covered. Counter exhaustion does not wrap or silently revoke without a fence.

This supersedes the earlier unfenced-existing-session limitation below. Authority
is still synthetic/deny-by-default; there is no accepting logout-all route,
successful-result receipt/recovery contract, browser wiring or refresh-family
invalidation. Future refresh families must participate in the same generation
rule before refresh can be enabled. Capacity/restore and current grants remain open.

### Internal Marketplace session-revocation follow-up

Historical checkpoint from PR #258, before the generation fence above:

MarketplaceSessionRevocationService adds an unmounted internal transaction for
revoking an account's existing Marketplace sessions. Both identity resolution and
the current action-permission port deny by default. A future accepting adapter
must preserve request-bound caller/context authority and perform a bounded check
compatible with the transaction; no live grant or endpoint is provided.

The transaction takes C, A and all Marketplace S rows in UUID order. It never
requests T after A. Final statement-time checks require the initiating session
to be active, unexpired and bound to an eligible account; one database timestamp
is applied to newly revoked sessions. Other accounts and previously revoked
timestamps are preserved. Repeated calls using the revoked source are denied;
there is no durable operation receipt or successful-outcome replay guarantee.

Fresh local evidence: 701 unit tests and 21 PostgreSQL groups passed. New groups
exercise actual revocation, account isolation, precommit rollback, current grant
denial after a control wait and both session-creation/revocation orders. Authority
is synthetic in these tests. Later session creation can succeed, including work
whose credential validation predates revocation: this primitive does not provide
a logout-all authentication fence. That fence/scope, refresh-family invalidation,
budgets, disclosure/recovery and live authority remain blockers to complete logout-all.

### Session-writer coordination follow-up

MarketplaceSessionService, AttemptSessionService and both AuthSessionRecoveryService
mutations now call the existing admission-control helper at transaction entry,
before account/attempt/session discovery or locks. Missing/disabled/invalid control
fails unavailable; test fixtures explicitly provision temporary control rather
than application code silently enabling it. New reservations being paused remains
separate from the helper's enabled control state.

The expanded harness passed 18 local groups. It observes all four real service
paths blocked on C and verifies disabled C produces no session/cancellation/
revocation changes. It also runs the existing session, recovery and Operations
HTTP PostgreSQL scripts. Test-only control setup is restricted to named loopback
databases and deletes only a control record it created with its own random epoch.
The Java Operations rehearsal host receives equivalent disposable fixture setup.
After merging main `3c79f15` locally to resolve the fixture overlap, the full
Java-to-Auth/Contract rehearsal passed: one integration test, zero failures/errors,
with real receiver/replay persistence and explicitly synthetic inbound/resource policy.

Fresh Auth checks: 688 unit tests and 82 HTTP tests passed; focused lint and
production-source TypeScript passed. Earlier 16-group evidence above remains the
original candidate-schema checkpoint. This follow-up changes no candidate SQL,
migration, endpoint or production control registration. Other account/security
writers, bulk membership, production authority and restore safety still require
their own inventory/review; do not infer complete bulk-revocation readiness.

Rotation, metadata lookup, disclosure permission and revocation transactions in
the harness are synthetic review implementations, not production Auth operations.
Fixtures contain synthetic account/context/attempt history. The control helper's
namespace-rollover path, every legacy writer, bulk membership with concurrent
issuance, complete account-status handling and acknowledgement cleanup are not
proven by these tests. A deferred-FK fixture deliberately advances the family
without the full application rotation to isolate that constraint wait.

Disabled C preserves existing operation records and returns unavailable in the
synthetic path. The test operator explicitly reenables it without changing identity;
this is evidence of that behavior, not an approved production recovery runbook or
authority to bypass a restore fence.

### Isolated password-reset proof follow-up (7 December 2026)

The reset-proof migration and internal issue/consume service store only a
purpose-separated digest, caller/account/email binding, credential version,
Marketplace generation and explicit deadlines. The candidate `gpr1` format is
not an agreed live delivery protocol. Both authority ports deny by default;
there is no mounted controller, notification delivery or default production TTL.

Consumption locks C, account, sorted sessions and proof, then atomically consumes
the proof, replaces the password hash, advances both versions and revokes
Marketplace sessions. It rejects unsupported audience scope. Successful reset
does not create a session. Uncertain outcomes return unavailable; there is no
operation receipt or automatic retry authorization.

Local evidence: 778 unit tests, 33 disposable PostgreSQL groups and 82 HTTP tests
passed, together with focused lint, production and focused-spec type checks.
New groups cover actual migration constraints and digest uniqueness, account
deletion restriction, atomic reset/session invalidation, stale/replayed proofs,
rollback, grant denial, competing consumers with an observed lock wait, expiry,
email changes, exhaustion and invalidation by existing session revocation.
The reset-proof account FK intentionally restricts account deletion; cleanup,
record budgets, retention/release, restore controls, delivery authorization,
abuse limits and live proof/expiry policy require review before enabling use.
Future refresh-family invalidation remains outside this increment.

### Isolated login-reference follow-up

The [candidate reference slice](../api/marketplace-login-reference-slice-v1.md)
adds shared metadata/logout types and a default-denying adapter. Lookup reports
historical attempt outcome separately from current session validity. Logout
reuses existing attempt cancellation, with a current-permission callback inside
its transaction; it does not create another revocation writer. No live login
issuance, controller, BFF disabling or browser delivery is added. New PostgreSQL
groups cover exact scope, repeat cancellation, rollback, both actual issuance/
cancellation commit orders and permission loss after observed lock waits.

### Atomic access-only issuance follow-up

Admitted session persistence now offers a shared transaction finalizer. The
default-denying issuance adapter signs locally before COMMITTED, rolls back on
signing failure and returns the initial token only after commit acknowledgement.
No refresh credential is issued or retained. The 41-group PostgreSQL suite now
also verifies real RSA signatures, signing/grant/deadline failures, lost commit
acknowledgement and both signed-issuance/logout orders. Unit/HTTP checks passed
799/82 tests. Existing storage-only helpers retain their API; no route or
accepting authority is registered. This is not complete browser login delivery.

### One-time verification workflow follow-up

The isolated workflow now resolves one original binding, spends its durable
verification claim once, checks credentials outside locks and invokes atomic
access-only issuance. Default authority denies; no live route or admission/grant
registration is added. Current verification permission is checked after waits
before rereading the database clock. The 44-group PostgreSQL suite counts password
checks under duplicate, invalid-password, uncertain start/issuance and competing
replica conditions. Unit/HTTP checks passed 811/82 tests; browser/context/payload
authority, abuse limits and complete recovery/retention remain separate gates.

### Admission cancellation fence follow-up

The [isolated admission fence](../api/auth-admission-cancellation-fence-v1.md)
adds retained namespace/epoch/component denial evidence and an independently
authorized, default-denying post-deadline worker path. It reuses admission
cancellation and installs a reservation-insert guard using the same control lock.
There is no new accepting route or worker scheduler. Test budgets are synthetic;
new-fence capacity exhaustion stays unavailable. Matching fences remain
reconfirmable after current permission checks. Migration is exercised only in
disposable databases; retained evidence/namespace FKs deliberately block deletion.
Production roles, migration adoption, numeric headroom, grants, timeouts and
restore authority still require review.

Worker-evidence follow-up: resolved authority now includes an explicitly copied,
frozen grant identity alongside the resource scope. The under-lock check receives
worker/issuer/audience, grant ID/version, action and validity interval for that
request. A synthetic PostgreSQL registry test revokes one of two grants for the
same worker/scope during a lock wait: only that grant is denied, including when
the fence already exists. This adds no production grant registry or registration.

Numeric capacity/headroom, unresolved-reference release/tombstones, protected
restore authority, worker grants and bounded current authorization remain open.

Runtime recovery follow-up: the private admission-cancellation route now uses
validated public-key registrations, durable replay and a local worker-grant
registry, explicit processing/DB/lock budgets and a mandatory independently
protected restore gate. The production gate always denies and configuration
cannot override it. `/health/recovery` reports candidate-path readiness separately
from existing Auth health. See the existing
[fence contract](../api/auth-admission-cancellation-fence-v1.md) for wire fields,
synthetic budget values, revocation order and rollout/restore checklist. No grant
seeds, operator/enable endpoint, cleanup, browser delivery or deployment is added.
New migration/grant privileges need joint review; all tests use disposable DBs.

Review fixes: replay timeout now retains its capacity slot until the underlying
replay resolves/rejects. Grant locking is tested with distinct non-owner roles:
runtime SELECT + UPDATE(id) permits FOR UPDATE, but immutable-history enforcement
and column privileges deny runtime mutation/revocation; the admin revoker alone
has UPDATE(revokedAt). No production role is created by these tests or migrations.
No real browser authority, BFF installation, credential delivery, lost-response
network protocol or production bulk revocation is tested. Further review and
implementation are required before persistence/live login/refresh/retirement.
