# PostgreSQL recovery rehearsal

## Run the disposable rehearsal

From the repository root, use Bash on a machine with Docker Compose and
Linux containers. The shared smoke test needs loopback ports 5433, 6379 and
9092 available. Use a dedicated Docker runner if these ports are in use.

```bash
bash infrastructure/docker/smoke_local_compose.sh
```

The script creates a uniquely named Compose project, generates synthetic
configuration, and removes its project volumes and temporary files on exit.
It starts PostgreSQL, Redis and Kafka as part of the shared smoke test.
See the [runner script](../../infrastructure/docker/smoke_local_compose.sh).

The PostgreSQL portion verifies these outcomes.

1. Each of the ten service roles can log in to its own database and lacks
   elevated role flags and CONNECT privileges on other service databases.
2. The ML role takes a full logical dump of its disposable database. A
   transactional restore into a separate database recovers both fixture
   rows, their dependent view, the table owner and the reader's SELECT grant.
   The reader still lacks CONNECT access and write grants.
3. A restore of the same archive into a second target fails on a preexisting
   view. PostgreSQL preserves that view and rolls back the partial table.

The [hosted Compose run](https://github.com/isuru6106/GigzLK/actions/runs/47303093551/job/144939252441)
passed these checks on the rollback PR.

## Prepare an approved staging rehearsal

1. Record the source database, expected PostgreSQL version and extensions,
   backup time, approved archive location and retention, and who owns the
   restore decision. Agree the recovery point and recovery time targets
   before measuring a rehearsal.
2. Provision a separate staging target. Confirm the target identity and
   expected roles, memberships, database ownership and CONNECT restrictions
   before restoring. The local smoke pre-provisions those roles and database
   controls. A service database dump alone does not restore cluster roles.
3. Restore the approved archive into the separate target. Verify schema and
   migration history, selected data counts and invariants, ownership, grants,
   denied access for unrelated service accounts, and application readiness
   using the intended runtime role.
4. Record elapsed time and the latest recoverable data point. If a check
   fails, retain the source and archive, record the failed step, and retry
   with a fresh approved target after correcting the cause.

Keep the source available until the owners approve cutover and define a
rollback point. The local evidence covers logical restore and a transaction
rollback on a schema conflict. Staging recovery, point-in-time recovery,
cluster-wide role recovery, and any service cutover require separate evidence.
