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

### Internal Marketplace session-revocation follow-up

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

Numeric capacity/headroom, unresolved-reference release/tombstones, protected
restore authority, worker grants and bounded current authorization remain open.
No real browser authority, BFF installation, credential delivery, lost-response
network protocol or production bulk revocation is tested. Further review and
implementation are required before persistence/live login/refresh/retirement.
