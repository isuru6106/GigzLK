# Isolated durable BFF admission cancellation custody

Baseline: `230f04691907b344c1c9ba72c5b09529d7c589ca` (merged #289),
8 December 2026. This is a cancellation-only storage adapter and isolated test
suite, not approval to activate an environment. `runtime.ts` remains unchanged
and selects `deniedDependencies`. Auth's default restore authority still denies.

## Persisted state and conditional transitions

`apps/marketplace/server/auth/admission-custody.sql` defines two new PostgreSQL
tables. It is an explicit migration artifact; application startup never applies
it or inserts control records. With no control record, every operation denies.

- `bff_admission_control`: enabled epoch and explicit retained-record capacity.
  Every transaction locks this row first, checks the exact persisted BFF epoch,
  and checks the injected synchronous independent restore fence. The fence denies
  by default. A value restored from this database is not independent authority.
- `bff_admission_custody`: immutable original operation binding, immutable
  admission namespace/epoch/component once prepared, stable recovery job UUID,
  monotonically increasing lease fence and database-clock expiry; disabling,
  logical ciphertext deletion, pending intent and conditional terminal evidence.
  Caller/context is unique across operation IDs, epochs and generations, so
  another operation cannot replace a disabled or unresolved context.

`PostgresAdmissionCustody` implements the cancellation-relevant `CustodyStore`
ports. It snapshots only allowlisted fields before asynchronous database work.

| Method | Durable behavior |
|---|---|
| `reserve` | Persists original operation and pending recovery intent/job before any Auth call. Duplicate original work does not allocate another job. Changed bindings fail closed. |
| `prepareAdmission` | Persists exact canonical original namespace/epoch/component once, only before disabling. Idempotent exact repetition is allowed; replacement is denied. |
| `disableAdmission` | Atomically records disabling and deletion evidence and sets ciphertext NULL. Requires an existing exact original admission; cannot create missing state. |
| `disableAndClaimAdmission` | Atomically performs disabling/deletion and acquires the original recovery lease/fence. No active competing lease may be taken. |
| `claimAdmission` | Explicitly acquires an expired/unclaimed disabled original record. Keeps job and original binding, increments lease fence. No implicit retry scheduler. |
| `isCurrentClaim`, `isDisabledForRecovery` | Recheck exact operation/admission/job/fence and live lease after control/row locking. Disabling evidence requires persisted timestamps and absent ciphertext. |
| `complete(claim, confirmation)` | Requires exact six-field echo plus `AUTH_ADMISSION_CANCELLED`, then rechecks original state, disabling/deletion and live lease under locks before writing terminal evidence. Idempotent original-scope confirmation is supported. |

Lease freshness is sampled in a **separate SQL statement after the custody row
lock is acquired**. A clock expression projected by the locking SELECT may have
been evaluated before a lock wait and is not used as current lease evidence.
Real PostgreSQL regressions block each pre-dispatch check until its original lease
expires, then require false/pending with no Auth dispatch or local completion.
Completion retains its additional fresh SQL expiry condition. These are statement
checks, not a lease or restore-permit guarantee through transport dispatch/commit.

The coordinator now passes its validated admission confirmation into `complete`.
Auth confirmation cannot manufacture local disabling, release a fence, erase a
record, install credentials, authorize replacement login or establish browser
delivery. Known-attempt recovery remains a separate contract. This adapter denies
`associateAttempt`, `activate`, `select`, authenticated `disable` and known-attempt
`claim`; it does not implement general credential custody or encryption/key policy.
The ciphertext column permits bounded existing encrypted material to be removed;
tests seed only opaque random bytes. Logical deletion is not physical WAL/backup
erasure, and no encryption keys are stored here.

No grants, assertions, private keys, password payloads, access tokens or complete
worker authority objects are persisted in these tables. `Authority.admissionRecovery`
still resolves invocation authority separately. Coordinator and adapter freeze
copies of grant ID/version, worker identity, registration and original claim before
asynchronous dispatch. Retry may use a different independently authorized grant;
the original operation/reference/job cannot change.

## Uncertainty, bounds and permissions

No numeric production defaults are supplied. Constructor budgets must explicitly
set acquisition, transaction, statement, lock, lease and in-flight bounds. It
validates compatible pool acquisition/query/capacity limits. The transaction
deadline uses a monotonic process clock; SQL sets local statement, lock and idle
transaction limits. The database control record supplies a global row cap;
immutable metadata and ciphertext have fixed maximum sizes. Exhaustion denies
new work and never deletes retained records. DELETE/TRUNCATE, identity replacement,
reenabling and invalid lease/terminal transitions are guarded by SQL triggers.

In-flight capacity is held until confirmed COMMIT/ROLLBACK settlement. If neither
can be confirmed after a timeout/disconnect, the slot remains quarantined. There
is no automatic capacity reset or process-restart safety claim; protected restore,
quiescing and aggregate capacity require Member 4 review.

A lost completion COMMIT acknowledgement returns false/pending even if PostgreSQL
committed the terminal evidence. It does **not** claim rollback or that the database
row must still have `recovery_pending=true`. The immutable original row/job and
denial fence remain retained. An explicitly authorized original-scope reconciliation
can confirm the terminal state idempotently; no credential or new login is issued.
If completion did not commit, pending intent remains true. This distinction is
tested rather than hidden by a mocked transaction result.

Current BFF evidence uses **direct restricted LOGIN authentication**. The earlier
`9d67439` evidence authenticated as owner and selected an effective role; that
connection mode is no longer used by any custody adapter pool in the joint suite.
Owner connections remain explicitly limited to setup, independent observation,
fault/lock fixtures and teardown. Auth in this suite still uses test-owner
credentials; its separate restricted-role E6 evidence is reviewed in PR #292.
This is not a combined BFF/Auth deployment-role acceptance.

The owner provisions a fresh test password for `bff_joint_runtime` only in the
runner-owned disposable cluster. Each custody pool URL uses that LOGIN directly;
there is no startup SET ROLE or owner session in that path. Two simultaneous
physical connections assert `session_user=current_user=bff_joint_runtime`, LOGIN,
non-superuser/non-owner status, no memberships, and no CREATEDB/CREATEROLE/
INHERIT/REPLICATION/BYPASSRLS. Search path is fixed to pg_catalog/public.

| Object | Restricted BFF LOGIN privileges |
|---|---|
| BFF database / public schema | CONNECT / USAGE; no database/schema CREATE or TEMP |
| `bff_admission_custody` | SELECT; INSERT(caller_issuer, context_binding, binding, job_id); UPDATE(admission, lease_fence, lease_until, custody_ciphertext, disabled_at, deleted_at, recovery_pending, completed_at, auth_status) |
| `bff_admission_control` | SELECT; UPDATE(id) solely for row locking; no enabled/epoch/capacity writes |
| Sequences | None: the adapter uses client-generated UUIDs |
| Unrelated tables, Auth database, DDL, ownership or role escalation | None |

PUBLIC database/schema privileges are hardened only in the owned test cluster.
The LOGIN cannot connect to the separate Auth database. Negative SQL executes in
rollback-only transactions and requires SQLSTATE 42501 for CREATE/ALTER/DROP,
ownership/reassignment, owner SET ROLE, trigger alteration, unrelated reads/writes,
sequence use, custody identity mutation and deletion. A sentinel verifies no
unrelated table mutation. Incorrect LOGIN credentials must fail with 28P01, so
trusted/no-password authentication cannot silently satisfy the identity test.
Teardown closes pools, revokes only generated test ACLs
and drops the unowned role, without deleting retained custody rows.

These are tested isolated permissions, not deployed grants or provisioner policy.
No Auth role, production schema or activation setting changes in this follow-up.

## Running and interpreting the tests

Install locked dependencies in `apps/marketplace` and `services/auth`, then run
`npm run test:joint` from Marketplace. `scripts/run-durable-tests.mjs` starts its
own pinned PostgreSQL 17 cluster on loopback with fresh database names/password,
builds Auth, applies Auth migrations only there, and generates an ephemeral CA,
server certificate and test signing keys. It accepts no external database URL,
does not create host users and removes only its verified fresh temporary directory
after cluster shutdown. OpenSSL and a non-root test user are required. CI runs this
in a dedicated `durable-cancellation` job.

The joint suite has **22 test groups**. Every BFF custody adapter pool now uses
direct restricted LOGIN authentication. The previous 20 groups are retained,
alongside these two explicit identity/permission groups:

1. `restricted BFF LOGIN authenticates directly on separate pooled connections with minimal custody privileges`
2. `restricted BFF LOGIN rejects DDL, ownership changes, role escalation and non-BFF mutations`

The existing full completion, lease row-wait/expiry, rollback, acknowledgement-loss
and explicit original-scope reconciliation groups execute through the same LOGIN
pool factory; no parallel owner-switched custody suite is retained.

The joint suite uses actual Auth controller/raw parsing, RS256 verification,
PostgreSQL replay/grant/fence writers, and real BFF PostgreSQL transactions. It
covers grant denial/revocation (including a read/revoke/write race), bad/expired
assertions, stale epoch/version, every missing/changed echo field and wrong status,
extra fields, 5xx, malformed/oversized bodies, redirects, connection loss, delayed
response after Auth commit, conditional completion, lost local acknowledgement,
rollback, lease expiry/replacement, capacity exhaustion/quarantine, input mutation,
and independent-grant reconciliation of the original identity.

Remaining synthetic boundaries are explicit: fixture BFF authority and restore
gates, ephemeral test registration/keys, opaque custody bytes, response mutation/
delay/disconnect injection, and local acknowledgement-loss injection after a real
database commit. Tests do not establish production provisioning, protected restore,
measured replica-wide budgets or browser custody/delivery.

Local Windows TCP HTTPS is intercepted by Avast's untrusted certificate issuer.
Certificate validation was preserved. `npm run test:joint -- --local-socket` runs
the same actual Auth HTTP/TLS exchange over a fresh named pipe using native HTTPS
requests with CA and hostname verification. CI's default mode uses TCP HTTPS and
native fetch. Local socket results do not stand in for deployed ingress evidence.
TLS tests separately reject an untrusted CA and incorrect hostname.

All original 65 synthetic unit/model tests remain as fast regression coverage;
the new database/joint suite is separate and mandatory in its CI job. The browser
suite continues to verify unavailable/no-store/no-cookie runtime routes. See the
Member 1 progress tracker for executed counts and publication evidence.

## Remaining activation gates

No accepting runtime, production control record, grants, signer or worker is wired.
Joint approval still requires deployment-specific BFF/Auth role matrices and rollout,
independently authorized disabling/worker/grant provisioning, freshness semantics,
measured aggregate budgets and ingress deadlines, TLS ownership/rotation, protected
restore fencing/quiescing and original-reference reconciliation. Full login custody,
payload/context authority, browser delivery, refresh, cleanup and session/reference
retirement remain outside this cancellation slice.
