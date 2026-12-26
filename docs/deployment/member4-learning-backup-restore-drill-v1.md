# Disposable Learning migration and backup/restore drill v1

This packet verifies Learning database mechanics only. It never starts an accepting
service or supplies restore authority. Production retention, recovery objectives,
encrypted backup storage, credential recovery and restore approval require team
sign-off. Passing this drill is not production recovery acceptance.

## Prerequisites and safety boundary

- Node.js (no npm install required).
- Either a local Docker daemon with `postgres:17-bookworm` already available, or
  native PostgreSQL 17 binaries including `initdb`, `pg_ctl`, `psql`, `pg_dump` and
  `pg_restore`. Native `initdb` must run as an ordinary OS user.
- Run commands from the repository root. Never supply production credentials.
  Neither script accepts a database URL, server, database name or existing dump.
  Inherited `PG*` connection settings are removed from child environments.
- Docker mode owns one uniquely labelled container, has `--network none`, no host
  ports and no shared volumes. It does not pull images automatically. Remote TCP
  Docker endpoints are rejected.
- Native mode creates a fresh `%TEMP%/gigzlk-learning-drill-*` directory, random
  passwords and a loopback-only server on an allocated ephemeral port. It verifies
  the server's data directory before provisioning. Passwords are not printed.
  Temporary files must stay on a private local user filesystem, never a shared
  drive. These scripts do not connect to an existing PostgreSQL instance.

## Exact commands (PowerShell)

```powershell
node infrastructure/postgres/verify-learning-migrations.cjs --dry-run
node infrastructure/postgres/drill-learning-backup-restore.cjs --dry-run
node --test infrastructure/postgres/learning-drill.test.cjs

# Local Docker, cached image required:
node infrastructure/postgres/verify-learning-migrations.cjs --engine docker
node infrastructure/postgres/drill-learning-backup-restore.cjs --engine docker

# Alternative when Docker is unavailable; each command owns a fresh cluster:
node infrastructure/postgres/verify-learning-migrations.cjs --engine native --pg-bin 'C:\Program Files\PostgreSQL\17\bin'
node infrastructure/postgres/drill-learning-backup-restore.cjs --engine native --pg-bin 'C:\Program Files\PostgreSQL\17\bin'
```

Exit `0` means the requested checks **and cleanup** passed; nonzero means failure.
Dry-run prints JSON with the immutable migration filenames and SHA-256 fingerprints
and creates no resources. Dry-run is not migration execution evidence.

## Execution and expected evidence

The source database starts empty. A dedicated restricted
`gigzlk_learning_read_runtime` LOGIN is provisioned before applying, unchanged:

1. `services/learning/migrations/001_catalog.sql`
2. `services/learning/migrations/002_progress.sql`
3. `services/learning/migrations/003_assessments.sql`
4. `services/learning/migrations/004_badges_media.sql`
5. `services/learning/migrations/005_read_locks.sql` (administrative provisioning)

Expect one `PASS migration <filename>` for each, followed by
`PASS source integrity and restricted-role denials`.

The backup drill inserts a synthetic published course/version and learner enrolment,
then runs custom-format `pg_dump`, creates an empty target, and runs
`pg_restore --exit-on-error --single-transaction`. It does not overwrite a target.
The target is another fresh database in the **same owned cluster**: cluster roles
are already present. `pg_dump` does not back up roles or role passwords; cross-cluster
identity/key provisioning needs separate review. Do not reapply `005` to the restored
target: its functions/ACLs are restored from the archive and its owner already exists.

Post-restore checks compare counts and content hashes of all 15 Learning tables,
constraints, indexes, immutable-history triggers and function definitions/owners.
Checks include the enrolment revision FK, assessment attempt PK, valid indexes,
both lock functions' safe search path/owner/ACLs and restricted runtime execution.
Direct INSERT/UPDATE/DELETE and CREATE TABLE probes must raise
`insufficient_privilege` (SQLSTATE `42501`); other errors do not count as denials.
The runtime retains zero effective table/column mutation grants. This is a small
synthetic database, not a representative volume/performance or full business-flow test.

Expected final backup output:

```text
PASS pg_dump custom archive
PASS pg_restore clean target
PASS restored rows, constraints, indexes, triggers, lock functions and privileges
PASS backup-restore; acceptingRuntimeStarted=false; restoreAuthorityApproved=false
PASS owned-resource cleanup
```

## Failure, rollback and cleanup

Failures report `DRILL_FAILED phase=<phase>` without echoing SQL containing generated
passwords. Stop and resolve that phase; do not retry against a shared database.
Restore is transactional; any failed restore rolls back the target transaction.
The entire disposable cluster is then destroyed, even on check failure. Migration
verification rollback means discarding the owned cluster, not editing migrations.

Cleanup removes only the labelled container (including its anonymous volume), or
stops the native server using its own data directory before removing that directory.
No images are created or removed. If cleanup fails, the script exits nonzero and
prints the owned resource identifier. Verify its label/data path before manually
stopping/removing that exact resource; never use Docker prune or broad process kills.
If native shutdown fails, data is retained rather than deleted under a live server.

## Restore fencing and activation remain separate

Restored application rows cannot approve their own freshness. Before any real
accepting deployment: independently revoke/rotate restore-control epochs and keys,
verify current authority outside the restored database, reconcile unresolved
operations, run joint authorization/revocation tests, and obtain rollout approval.
This drill neither restores nor approves those protected controls.

Keep `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`, Admin
panels locked, DB owner/runtime separation and all production defaults unchanged.
The shared nine-role packet and existing migrations are not modified.
