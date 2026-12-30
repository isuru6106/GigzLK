# Disposable Learning restore/restart fence drill v1

This regression proves behavior of the existing Learning bridge/read host against
real disposable PostgreSQL. **All service admission, native-session, custody,
delegation and independent-control providers are synthetic test fixtures.** No
accepting runtime provider, deployment loader, wire registration or production
restore authority is installed or approved.

## Run from the repository root (PowerShell)

Prerequisites: Node.js, locked Learning dependencies and native PostgreSQL 17
(`initdb`, `pg_ctl`, `psql`, `pg_dump`, `pg_restore`). Run as an ordinary OS user
able to create a private temporary directory. Docker is not required by this
drill. Its native-cluster ownership/lifecycle comes from the #388 helper.

```powershell
Push-Location services/learning
try {
  npm ci --ignore-scripts --no-audit --no-fund
  # Optional binary location; no database URL/server/dump input is accepted:
  $env:LEARNING_DRILL_PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
  npm run test:restore-fence
  npm run typecheck
  npm run lint
} finally {
  Remove-Item Env:LEARNING_DRILL_PG_BIN -ErrorAction SilentlyContinue
  Pop-Location
}
node --test infrastructure/postgres/learning-drill.test.cjs
git diff --check
```

Without the optional binary path, the helper uses PostgreSQL 17's standard Windows
path or `/usr/lib/postgresql/17/bin`. Missing binaries/dependencies fail the test;
there is no skipped-success or shared-database fallback. This separate integration
command is not automatically included in the ordinary `test/*.cjs` glob.

## What it verifies

1. Create an owned loopback-only cluster with generated passwords outside Git;
   apply unchanged Learning migrations 001-004, then administrative 005.
2. Seed a synthetic published course/enrolment and an owner-only fixture schema
   containing retained invocation/custody/control snapshots. The restricted
   Learning LOGIN cannot read that fixture schema. A fixture owner connection
   consumes admission once; it is not a real BFF custody/grant adapter.
3. Prove an original restricted progress read succeeds and its consumed admission
   survives backup. Dump to an owned custom archive, advance the independent
   **parent-process fixture** minimum revision, and restore into a fresh target.
4. Restart PostgreSQL. Each scenario launches a fresh Node process/bridge, so the
   old process's in-memory high-water mark cannot supply restore protection.
   Missing control, lower revision, old timestamps, external revocation and wrong
   epoch/authority deny before any Learning SQL or admission consumption.
   Restored application control rows still claim CURRENT/revision 1: they cannot
   satisfy the independent fixture's minimum revision 2.
5. Hold the custody callback behind an IPC barrier, revoke the independently
   supplied fixture authority, then explicitly release it. Admission stays consumed
   but no Learning query or successful result is allowed. Restored consumed replay
   also denies; neither case invents a replacement operation.
6. A separate, explicitly current fixture permits the positive control read.
   Counts/content hashes, constraints/indexes/triggers, scoped lock functions and
   effective privileges match the original Learning snapshot after restore,
   restart and reads. Direct INSERT/UPDATE/DELETE/DDL still require denial with
   SQLSTATE 42501; `requireLearningReadRole` runs in every child process.

The child uses a frozen **fixture clock** for delegation/control timestamps so
slow process startup cannot expire the short ticket for unrelated reasons. Real
PostgreSQL restore, restart, role audit and transaction/lock execution are not
mocked. This does not test real Auth expiry, signatures, live BFF HTTP, independent
control storage/keys, distributed revocation propagation or crash durability of
the external authority. Existing `test/integration/auth-native.cjs` covers native
Auth separately and still uses explicitly synthetic custody/control providers.

Expected: all 12 TAP tests (parent plus 11 subtests) pass, zero skips/failures,
exit 0. A failing negative case, unexpected error class/code, leaked Learning SQL,
privilege drift or incomplete child execution fails the drill.

## Cleanup and remaining approval

Owned child processes finish before their parent removes the cluster. A child
deadline terminates only that owned child. Cleanup stops the exact native data
directory before deleting its temp archive/password/data files. No root edits,
shared databases or containers are involved. As with #388, failed shutdown exits
nonzero and retains the owned data directory for manual inspection; never use a
broad process kill or delete a live cluster directory. Abrupt parent termination
requires the same exact-resource recovery procedure as the #388 runbook.

Passing establishes fixture regression evidence only. Members 1/2/4 still must
approve/provision real original-invocation/delegation replay ownership, encrypted
custody adapters, current grant/revocation propagation and caller/key registration;
designate an independently protected rollback-resistant freshness/restore source;
agree rotation/retention/recovery/budgets; run joint native negative paths; and
approve activation separately. Application backups cannot approve themselves.

No production startup, `005_read_locks.sql`, runtime grants, denying Crew transport,
Admin panels, `DOMAIN_ATTACHMENT_READY=False` or `CHAT_REDACTION_RELAY_ENABLED=false`
changes are part of this drill.
