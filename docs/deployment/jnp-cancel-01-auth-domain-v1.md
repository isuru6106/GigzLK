# Auth service-owned pool attachment — isolated review scope

Baseline: merged main `133b73c`, including #293, #294 and #295. This increment
keeps `domainAttachmentReady=false`, normal recovery restore authority denying,
and the normal controller's four-argument `execute` call unchanged. No environment
switch, accepting provider, migration, grant provisioning or new wire field is added.

## Pool and attachment ownership

`DatabaseService.pool` is the real `pg.Pool` used by its Prisma client, with the
existing maximum five connections and existing 2000ms connection/query/statement
limits. Prisma receives `disposeExternalPool:false`; only DatabaseService closes
the pool after disconnecting its client. One-shot recovery wrappers disconnect
without ending this shared pool. Count it once in the combined pool inventory.

`RecoveryDomainAttachmentFactory` captures that service-owned pool and configured
recovery settings. It creates a server-only `RecoveryCancellationAttachment` from
explicitly supplied per-invocation owner bindings (lifecycle, current ticket budget,
and independent disclosure callback). The driver validates direct restricted LOGIN
identity and database before domain statements. A migration-owner connection is not
an acceptable runtime identity. The factory is not registered or selected by AppModule.

For Member 4's next reviewed composition, use the existing Auth database/settings
instances to construct the factory. Supply the existing invocation's
`bindAuthLifecycle(authorization.grant, phase, authority)` result through its `bind`
callback, then pass the resulting attachment as the server-only fifth argument to
`RecoveryRuntimeService.execute`. Do not create another Auth pool, infer authority
from the Auth database, or replace normal default-denying providers. The receiver
checks the returned exact admission and grant binding before execution. This Auth
factory does not claim that Member 4's composition has already adopted it.

## Settlement and disclosure contract

- Service-proof failures before the transaction retain 401; missing/mismatched
  grant registration/version retain 403. No invalid-user-session mapping is added.
- The actual domain writer checks the persisted current grant under control/grant
  locks using database time. Its denial inside the attached executor maps to
  `503 AUTH_UNAVAILABLE`; confirmed rollback creates no cancellation fence.
- Ticket budget and owner authority are checked at the actual native pre-COMMIT
  boundary. Expiry there denies dispatch and permits confirmed rollback.
- Native COMMIT acknowledgement is recorded independently of response disclosure.
  After pending driver work, asynchronous disconnect and connection release, the
  driver checks budget, independent disclosure permission and budget again.
  Expiry/revocation during cleanup withholds success with 503 while preserving
  `COMMIT_CONFIRMED`, original history and the associated-session revocation.
- A 503 alone is not rollback evidence. No automatic retry, replacement, local
  quarantine reset or credential replay is introduced.

## Evidence and next joint dependency

`services/auth/scripts/recovery-driver-checks.cjs` now obtains its pool from the
restricted real DatabaseService instance via `RecoveryDomainAttachmentFactory`.
The dedicated unwrapped service-pool case exercises real grants, cancellation and
session revocation. Fault cases wrap the same pool, never synthetic domain SQL:
pre-COMMIT expiry, under-lock grant denial, cleanup-time expiry/disclosure revocation,
pending/lost acknowledgement, one-shot ownership and normal restore denial.
Grant discovery and the domain driver use the same restricted service pool;
the independently authenticated revoker remains separate.

Authority callbacks, cleanup/acknowledgement faults and owner expiry are explicitly
synthetic fixture controls. Provisioning occurs only in the harness-owned disposable
PostgreSQL cluster. These tests are not production credentials, protected-restore
acceptance, HTTP/TLS deployment evidence or joint BFF custody verification.

Run Auth unit/HTTP tests, production typecheck, ESLint, and
`node services/auth/scripts/check-refresh-persistence-review.cjs` from repository
root. The latter deploys real migrations and creates only its owned temporary roles.
Member 4 must compose this factory with its ticket/disclosure ports, and Member 1
must verify the BFF path against the shared-pool inventory. Joint end-to-end review
and explicit authorization remain prerequisites to any environment unlock.
