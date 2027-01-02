# ops-9 encrypted off-host backup and isolated restore readiness

Status: repo-side tooling and synthetic tests only. **No host acceptance, production
restore authority, retention approval or runtime activation is granted.** No cron,
remote, key, database, container or live VM is configured/exercised by this PR.
The existing [readiness policy](../../infrastructure/postgres/backup-readiness.example.json)
must remain PROPOSED/BLOCKED until measured host evidence and independent approvals exist.

## Responsibilities and prerequisites (Member 3 / Member 4)

- Member 3/data owners identify the exact service database, approved backup-read
  role, required tables/minimum rows, privacy/legal retention and application
  reconciliation checks. A database dump is not peer-service or restore authority.
- Member 4/operator reviews capacity, schedule, RPO/RTO, remote isolation/immutability,
  encryption recipients, key rotation/escrow and restore access. Security and data
  owners co-sign the non-secret policy. Proposed example values are not SLOs.
- Use a dedicated Linux operator account/runner and approved versions of Python
  3.11+, PostgreSQL pg_dump compatible with the source server, age, rclone, Docker
  and a pre-pulled reviewed digest-pinned PostgreSQL image of compatible major.
  Never use an application runtime role as backup owner or grant it extra DDL.
- Review resource/disk limits before running: backup needs several plaintext/archive/
  encrypted copies on a private **encrypted local scratch filesystem**. Restore
  container uses a fixed 2 GiB tmpfs data directory and 3 GiB memory/one CPU; large
  backups may fail safely. This tool is a bounded small-domain drill, not a general
  whole-estate restore orchestrator. Do not silently increase limits on a live host.

## Separate operator configuration (do not commit it)

Provision external directories with operator ownership, directory mode 0700 and
credential/evidence file mode 0600. The tool does not read `.env` or place passwords
in command arguments. Environment variables contain **file references/service names**:

```sh
export PGSERVICEFILE=/etc/gigzlk/ops9/pg_service.conf
export PGPASSFILE=/etc/gigzlk/ops9/pgpass
export OPS9_PG_SERVICE=learning_backup
export OPS9_RCLONE_CONFIG=/etc/gigzlk/ops9/rclone.conf
export OPS9_REMOTE=archive:restricted-backups
export OPS9_AGE_RECIPIENTS_FILE=/etc/gigzlk/ops9/recipients.txt
# Restore host only; never needed by the ordinary backup account:
export OPS9_AGE_IDENTITY_FILE=/etc/gigzlk/ops9/restore-identity.txt
export TMPDIR=/var/lib/gigzlk/ops9-scratch
```

The operator provisions `pg_service.conf` and `pgpass` through the approved secret
manager/session. Enforce verified TLS for a non-loopback source and a database-bound
backup-read role; `service=<name>` is the only database selector accepted. No example
password, connection string or private identity is provided here. Protect service
files/parent directories against replacement; do not point them at Git or `.env`.

Configure rclone interactively through an approved secret-safe session:

```sh
rclone config --config /etc/gigzlk/ops9/rclone.conf
```

Create the `archive` alias for a **genuinely off-host** approved object store, with
TLS, prefix-scoped access and server-side versioning/immutable retention where
required. Review the config without sending it to CI/logs. The tool validates alias
and path syntax, not remote geography, provider identity, credentials or legal
compliance. A local-directory remote is not off-host acceptance. Do not enable
verbose/debug/request logs. Back up the remote configuration through secure custody.

The backup account needs create/read/list and exact-object deletion only within
`<OPS9_REMOTE>/ops9/<dataset>/`; use a dedicated dataset prefix. Do not share this
prefix with other backup producers. Object names contain only UTC time/random IDs,
never account emails/database credentials. A separate restore operator should have
read-only object access and the protected age identity. `recipients.txt` contains
reviewed public age recipients, not a private key. Obtain/escrow identities through
the security owner, rotate recipients with tested old-key retention until older
archives expire, and test independent recovery access. Do not print key material.

## Review and validate the policy

Copy [ops9-policy.example.json](../../infrastructure/postgres/ops9-policy.example.json)
to `/etc/gigzlk/ops9/policy.json`. Replace the image placeholder with a reviewed
digest and the sanity-table placeholder with approved schema/table names. Set
retention/minimum copies, per-command deadline, object inventory and dump size caps
from measured capacity; review all three approval fields before setting true and
status REVIEWED. Exact keys/types/bounds are enforced by `ops9.py`; unknown keys,
unsafe SQL identifiers, mutable image tags and unapproved policy refuse execution.

```sh
python3 -B infrastructure/postgres/ops9.py validate --policy /etc/gigzlk/ops9/policy.json
```

Expected: `OPS9_POLICY_VALID_DECLARATION_ONLY` (exit 0). The repository example
refuses with exit 2, as intended. There is no provisioning/approval bypass flag.

## Backup execution and retention

From the reviewed immutable release directory:

```sh
python3 -B infrastructure/postgres/ops9.py backup \
  --policy /etc/gigzlk/ops9/policy.json \
  --evidence /var/lib/gigzlk/ops9-evidence/backup-UNIQUE-RUN-ID.json
```

The evidence path must be absolute, new, outside Git and in a protected existing
directory. The tool reserves it before database/remote mutation. Success is
`OPS9_PASS` (exit 0); operational failure is exit 1 with FAIL evidence; invalid or
unapproved input is `OPS9_REFUSED` (exit 2, possibly before evidence reservation).
Subprocess diagnostics are captured, never printed or copied into evidence.

Sequence: custom-format `pg_dump --no-password --no-owner --no-acl` → plaintext
SHA-256/size → tar containing only dump and manifest → age encryption → rclone
immutable copy → complete re-download and encrypted SHA-256 comparison → list the
dedicated prefix → exact-object retention deletions. No plaintext or public
checksum sidecar is uploaded. Evidence includes UTC timestamp, non-secret remote
object path, plaintext/encrypted checksums and sizes, upload verification, deletion
count, exit status and `runtimeActivationApproved=false`. Retain evidence separately
under owner-controlled integrity/access policy; never attach it unreviewed to Git/CI.

Retention only recognizes exact `backup-YYYYMMDDTHHMMSSZ-<32hex>.tar.age` names at
the selected prefix's top level. It preserves at least `minimumCopies` newest objects
and deletes only older-than-retention exact names **after** successful upload-byte
verification. Unexpected names/directories/future timestamps/duplicate listings or
an oversized inventory refuse retention instead of broad deletion. No `purge`,
recursive delete or bucket-wide cleanup exists. Minimum copies are a count, not
proof every old archive decrypts; scheduled historical restore drills remain vital.
Object-store immutability may reject deletion; report failure and investigate,
never weaken provider retention just to make the script green.

## Example cron installation (host steps NOT executed here)

The approved operator creates a root-controlled mode-0750 wrapper
`/usr/local/sbin/gigzlk-ops9-backup` with no secret literals:

```sh
#!/bin/sh
set -eu
umask 077
export PGSERVICEFILE=/etc/gigzlk/ops9/pg_service.conf
export PGPASSFILE=/etc/gigzlk/ops9/pgpass
export OPS9_PG_SERVICE=learning_backup
export OPS9_RCLONE_CONFIG=/etc/gigzlk/ops9/rclone.conf
export OPS9_REMOTE=archive:restricted-backups
export OPS9_AGE_RECIPIENTS_FILE=/etc/gigzlk/ops9/recipients.txt
export TMPDIR=/var/lib/gigzlk/ops9-scratch
exec /usr/bin/flock -n /var/lib/gigzlk/ops9-backup.lock \
  /usr/bin/python3 -B /opt/gigzlk-reviewed/infrastructure/postgres/ops9.py backup \
  --policy /etc/gigzlk/ops9/policy.json \
  --evidence "/var/lib/gigzlk/ops9-evidence/backup-$(date -u +%Y%m%dT%H%M%SZ)-$$.json"
```

After reviewing the cadence against RPO, use `sudo crontab -u gigzbackup -e`:

```cron
# PROPOSED example: 02:15 UTC daily, only if this host cron supports CRON_TZ.
CRON_TZ=UTC
15 2 * * * /usr/local/sbin/gigzlk-ops9-backup >>/var/log/gigzlk/ops9-status.log 2>&1
```

Confirm the scheduler's timezone/availability; use a reviewed systemd timer if
CRON_TZ is unsupported. Test the wrapper manually first. A daily schedule does not
satisfy a one-hour RPO. Wire an independently tested alert for nonzero exits,
missing/stale success evidence and remote quota/disk failures. Do not rely on cron
mail or `>>log` alone as operational acceptance. Serialize restores separately;
this repo tool does not install cron, OS quotas or a full lifecycle scheduler.

## Restore drill (never an existing/live database)

Select the exact object and its `encryptedSha256` from separately trusted backup
evidence. Do not accept a digest supplied only by the same remote being checked:
age authenticates ciphertext integrity but does not authenticate the backup sender.
Provision restore identity/config securely and pre-pull the reviewed PostgreSQL
image through the approved operator process. On a disposable Docker test host:

```sh
python3 -B infrastructure/postgres/ops9.py restore-drill \
  --policy /etc/gigzlk/ops9/policy.json \
  --object 'backup-YYYYMMDDTHHMMSSZ-REPLACE_WITH_32_HEX.tar.age' \
  --expected-encrypted-sha256 'REPLACE_WITH_TRUSTED_64_HEX' \
  --evidence /var/lib/gigzlk/ops9-evidence/drill-UNIQUE-RUN-ID.json
```

The illustrative object/hash placeholders deliberately fail validation. The tool
downloads, checks trusted encrypted SHA-256, decrypts, rejects traversal/symlinks/
unexpected tar members, verifies embedded dump checksum/size/dataset/timestamp,
then creates a predetermined nonce-labelled PostgreSQL container. It publishes
no ports, uses `--network none`, ephemeral tmpfs data and an ephemeral password-file
mount; no live/shared database URL, network or data volume can be supplied. A dump
can execute database code: use only trusted backups and reviewed images on a
disposable isolated host. Docker isolation is not a universal hostile-code sandbox.

`pg_restore --single-transaction --exit-on-error --no-owner --no-acl` restores only
inside `ops9_disposable`, followed by the configured table/count minimums. These
are **basic sanity checks**, not full FK/index/privilege/extension/application
integrity or independent-authority recovery acceptance. In particular no-owner /
no-acl does not reproduce production roles/grants. Run the existing
[Learning drill](member4-learning-backup-restore-drill-v1.md) and
[restore-fence drill](member4-learning-restore-fence-drill-v1.md) separately for their
schema/lock/role and missing/stale/revoked-control guarantees. Never enable restored
application state without independent current authority and original-operation
reconciliation across affected services.

Evidence records checksum/sanity results, measured elapsed restore duration
(`measuredRtoSeconds`, including cleanup) and snapshot age at successful restore
(`measuredRpoSeconds` / `recoveryPointAgeSeconds`). Snapshot time is conservatively
recorded before pg_dump, not a proven WAL recovery point. Age is a drill estimate,
**not measured loss under a real outage**; no PITR/WAL archiving or cross-database
consistent snapshot is implemented. Establish actual outage RPO/RTO separately.

## Cleanup, failures and readiness evidence

Temporary plaintext/dumps/keys are removed on normal success and Python exception
paths. Removal is not secure erasure; use encrypted scratch and protected backups.
After failed Docker startup/timeout the predetermined name is inspected; only its
exact matching ownership label permits removal of the inspected container ID with
its anonymous volume. Mismatch/inspect/remove failures remain failures and must
not delete another resource. FAIL evidence never becomes PASS on cleanup failure.

Power loss, SIGKILL, disk-full and forced host/process termination cannot guarantee
automatic cleanup. Stop scheduling, alert the operator and inspect the exact
task-owned `gigzlk-ops9-<nonce>` label before removal; do not blanket-prune Docker or
TEMP directories. Delete only verified task artifacts, following the host's policy.
A remote upload can succeed before local acknowledgement failure: preserve evidence
and inspect/reconcile the original object, never infer non-delivery or delete it
blindly. Retention may partially finish before failure; evidence retains the count.

After a real successful host drill, Member 3/4 should hash and retain the evidence
under approved access control. Copy `backup-readiness.example.json` to an external
reviewed policy; do not rewrite the repo example as if a declaration were proof.
Populate real retention/RPO/RTO, measured restore values, UTC-millisecond lastSuccessAt,
evidenceSha256 and reviewed freshness window. Only mark encryption/key-recovery,
schedule/failure-alert and independent-authority-recovery fields true after their
separate tests. Record reconciliation evidence and required backup/security/data
owner approvals, then run:

```sh
node infrastructure/postgres/drill-learning-backup-restore.cjs --check-readiness /etc/gigzlk/ops9/backup-readiness-reviewed.json
```

The readiness validator checks declarations only. A PASS is not live restore,
runtime activation, retention/legal approval or authorization to change any gate.
Keep `DOMAIN_ATTACHMENT_READY`, Chat relay, Admin and all other protected defaults
unchanged by this tooling. No existing migration or `005_read_locks.sql` is modified.

## Repository-only verification

```sh
python -B -m unittest discover -s infrastructure/postgres -p 'test_ops9.py'
node --test infrastructure/postgres/backup-operational-readiness.test.cjs
python -B infrastructure/postgres/ops9.py validate --policy infrastructure/postgres/ops9-policy.example.json
```

The final command **must refuse** (exit 2): example approval/image/table placeholders
are intentionally unusable. Unit tests use subprocess/filesystem doubles, never
real age/rclone/DB/remote credentials. A real encrypted backup/restore remains a
manual Member 3/4 host acceptance task; no synthetic test is represented as one.
