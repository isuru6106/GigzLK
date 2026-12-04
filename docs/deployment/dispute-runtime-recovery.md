# Dispute packaged runtime recovery

## Run the disposable check

Open GitHub Actions, select **Dispute persistence CI**, choose **Run workflow**
and select the branch containing the change under review. The workflow also
runs for changes to the Dispute service and its persistence workflow.

Use a dedicated Linux Docker runner when reproducing the workflow locally.
Follow the build and verification steps in
[the workflow](../../.github/workflows/dispute-persistence.yml).
It creates the fixed Compose project `gigzlk-dispute-persistence-test`.
Run one copy at a time on a runner with no existing project of that name.
Cleanup removes that project's volumes and the runtime container.

The workflow generates temporary passwords and starts a fresh PostgreSQL
database in tmpfs. It bootstraps distinct migration and runtime roles, builds
the packaged Dispute image, and starts it with the persistence profile.
The runtime uses a read-only filesystem, a temporary /tmp mount and a
non-root user.

## Expected recovery sequence

| Trigger | Required observation |
| --- | --- |
| Start against a fresh database | Flyway applies migrations and readiness returns HTTP 200 with status UP. |
| Pause the PostgreSQL test container | Readiness returns HTTP 503 with status DOWN. Liveness returns HTTP 200 with status UP. |
| Resume PostgreSQL | The same running Dispute container returns readiness UP. |
| Restart Dispute against the same database | Readiness returns UP and the complete Flyway history matches the snapshot taken before restart. |
| Call the Dispute API after recovery | The API returns HTTP 403 under the persistence profile. |
| Run regression checks | Persistence integration tests and restricted runtime-role permission checks pass. |

The database pause preserves tmpfs contents. The JDBC connection and socket
timeouts in this smoke test bound the simulated outage checks. Restarting
the Dispute container exercises application startup with an existing schema.

## Investigate a failure

Inspect the failing step in the persistence job. Its exit handler prints
the last 100 Compose and runtime log lines on failure, resumes a paused
database, and removes the disposable stack.

For startup failures, check database bootstrap, credentials, Flyway validation
and the runtime readiness response. For outage failures, check whether the
database pause succeeded and whether JDBC calls exceeded the probe timeout.
For restart failures, inspect Flyway validation and compare migration history
before changing schema or migration files.

Keep liveness tied to process health and readiness tied to database access.
An unavailable database should remove the service from traffic while the
process remains available to recover its connections.

## Verified evidence and remaining acceptance

The hosted persistence checks passed for
[packaged startup (#190)](https://github.com/isuru6106/GigzLK/pull/190),
[database recovery (#191)](https://github.com/isuru6106/GigzLK/pull/191),
[runtime restart (#192)](https://github.com/isuru6106/GigzLK/pull/192), and
[outage liveness (#193)](https://github.com/isuru6106/GigzLK/pull/193).
The [#193 persistence job](https://github.com/isuru6106/GigzLK/actions/runs/47359157620/job/145131670854)
passed the combined sequence.

Staging acceptance still requires an approved environment and recovery target,
deployment probes and traffic routing, representative data, and measured
recovery time. Database backup and restore acceptance is covered by the
[PostgreSQL recovery rehearsal](postgres-recovery.md).
