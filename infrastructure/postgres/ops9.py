"""Explicit operator backup/isolated drill. Never imported by service startup.

Only fixed diagnostics reach stdout/stderr. External credentials stay in owner
protected files; no .env loader, database URL or password CLI argument exists.
"""

import argparse
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4


class Refused(RuntimeError):
    pass


def unique(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise Refused("POLICY_INVALID")
        value[key] = item
    return value


def load(path, limit=32768):
    with Path(path).open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise Refused("INPUT_TOO_LARGE")
    return json.loads(raw, object_pairs_hook=unique)


def policy(path):
    p = load(path)
    if type(p) is not dict or set(p) != {
        "schemaVersion",
        "status",
        "dataset",
        "retentionDays",
        "minimumCopies",
        "timeoutSeconds",
        "maxArchiveBytes",
        "maxRemoteObjects",
        "postgresImage",
        "sanity",
        "approvals",
    }:
        raise Refused("POLICY_INVALID")
    if (
        p["schemaVersion"] != 1
        or type(p["schemaVersion"]) is not int
        or p["status"] != "REVIEWED"
    ):
        raise Refused("POLICY_REVIEW_REQUIRED")
    if not isinstance(p["dataset"], str) or not re.fullmatch(
        "[a-z][a-z0-9-]{0,39}", p["dataset"]
    ):
        raise Refused("POLICY_INVALID")
    for key, lower, upper in [
        ("retentionDays", 1, 3650),
        ("minimumCopies", 2, 1000),
        ("timeoutSeconds", 10, 3600),
        ("maxArchiveBytes", 1024, 10737418240),
        ("maxRemoteObjects", 2, 10000),
    ]:
        if type(p[key]) is not int or not lower <= p[key] <= upper:
            raise Refused("POLICY_INVALID")
    if (
        p["minimumCopies"] > p["maxRemoteObjects"]
        or not isinstance(p["postgresImage"], str)
        or not re.fullmatch(
            r"postgres:[a-zA-Z0-9._-]+@sha256:[a-f0-9]{64}", p["postgresImage"]
        )
    ):
        raise Refused("POLICY_INVALID")
    if (
        type(p["approvals"]) is not dict
        or set(p["approvals"]) != {"backupOwner", "security", "dataOwner"}
        or any(v is not True for v in p["approvals"].values())
    ):
        raise Refused("OWNER_APPROVALS_REQUIRED")
    if type(p["sanity"]) is not list or not 1 <= len(p["sanity"]) <= 50:
        raise Refused("POLICY_INVALID")
    for row in p["sanity"]:
        if (
            type(row) is not dict
            or set(row) != {"schema", "table", "minimumRows"}
            or any(
                not isinstance(row[k], str)
                or not re.fullmatch("[a-z_][a-z0-9_]{0,62}", row[k])
                for k in ("schema", "table")
            )
            or type(row["minimumRows"]) is not int
            or row["minimumRows"] < 0
        ):
            raise Refused("POLICY_INVALID")
    return p


def file_reference(name):
    value = os.environ.get(name, "")
    path = Path(value)
    if not value or not path.is_absolute() or path.is_symlink() or not path.is_file():
        raise Refused("PROTECTED_FILE_REFERENCE_REQUIRED")
    # POSIX operational host; ACL review is still required on Windows/test hosts.
    if os.name == "posix" and path.stat().st_mode & 0o077:
        raise Refused("PROTECTED_FILE_MODE_REQUIRED")
    return str(path)


def remote_prefix(p):
    value = os.environ.get("OPS9_REMOTE", "")
    if not re.fullmatch(
        r"[A-Za-z][A-Za-z0-9_-]{0,40}:[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*", value
    ):
        raise Refused("REMOTE_PREFIX_INVALID")
    return value + "/ops9/" + p["dataset"]


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        while block := stream.read(1048576):
            h.update(block)
    return h.hexdigest()


def command(args, *, env=None, input_file=None, timeout=60):
    base = {
        k: v
        for k, v in os.environ.items()
        if k in {"PATH", "HOME", "SystemRoot", "WINDIR", "TMP", "TEMP"}
    }
    base.update(env or {})
    with (
        Path(input_file).open("rb") if input_file else open(os.devnull, "rb")
    ) as source:
        return subprocess.run(
            args,
            env=base,
            stdin=source,
            capture_output=True,
            timeout=timeout,
            check=True,
        ).stdout


def rclone(args, config, p):
    return command(
        [
            "rclone",
            "--config",
            config,
            "--retries",
            "1",
            "--low-level-retries",
            "1",
            "--contimeout",
            "15s",
            "--timeout",
            "60s",
            *args,
        ],
        timeout=p["timeoutSeconds"],
    )


def object_time(name):
    if not isinstance(name, str) or not re.fullmatch(
        r"backup-\d{8}T\d{6}Z-[a-f0-9]{32}\.tar\.age", name
    ):
        raise Refused("BACKUP_OBJECT_INVALID")
    return datetime.strptime(name[7:23], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)


def retention(objects, p, now):
    if type(objects) is not list or len(objects) > p["maxRemoteObjects"]:
        raise Refused("REMOTE_INVENTORY_INVALID")
    eligible = []
    for row in objects:
        if (
            not isinstance(row, dict)
            or row.get("IsDir") is not False
            or row.get("Path") != row.get("Name")
        ):
            raise Refused("REMOTE_INVENTORY_INVALID")
        stamp = object_time(row["Name"])
        if stamp > now or type(row.get("Size")) is not int or row["Size"] <= 0:
            raise Refused("REMOTE_INVENTORY_INVALID")
        eligible.append((stamp, row["Name"]))
    if len({name for _, name in eligible}) != len(eligible):
        raise Refused("REMOTE_INVENTORY_INVALID")
    ordered = sorted(eligible, reverse=True)
    protected = {name for _, name in ordered[: p["minimumCopies"]]}
    cutoff = now - timedelta(days=p["retentionDays"])
    return [name for stamp, name in ordered if stamp < cutoff and name not in protected]


def backup(p, temporary, evidence):
    config, recipients = (
        file_reference("OPS9_RCLONE_CONFIG"),
        file_reference("OPS9_AGE_RECIPIENTS_FILE"),
    )
    service_file, pass_file = (
        file_reference("PGSERVICEFILE"),
        file_reference("PGPASSFILE"),
    )
    service = os.environ.get("OPS9_PG_SERVICE", "")
    if not re.fullmatch("[A-Za-z][A-Za-z0-9_-]{0,63}", service):
        raise Refused("PG_SERVICE_REQUIRED")
    prefix = remote_prefix(p)
    dump, archive, encrypted = (
        temporary / "database.dump",
        temporary / "backup.tar",
        temporary / "backup.tar.age",
    )
    created = datetime.now(UTC).replace(microsecond=0)
    name = (
        "backup-" + created.strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex + ".tar.age"
    )
    evidence["remotePath"] = prefix + "/" + name
    # No password/URL in argv. pg_dump obtains credentials only through libpq files.
    command(
        [
            "pg_dump",
            "--no-password",
            "--dbname",
            "service=" + service,
            "--format=custom",
            "--no-owner",
            "--no-acl",
            "--file",
            str(dump),
        ],
        env={"PGSERVICEFILE": service_file, "PGPASSFILE": pass_file},
        timeout=p["timeoutSeconds"],
    )
    size = dump.stat().st_size
    if not 0 < size <= p["maxArchiveBytes"]:
        raise Refused("ARCHIVE_SIZE_INVALID")
    manifest = {
        "schemaVersion": 1,
        "dataset": p["dataset"],
        "snapshotStartedAt": created.isoformat(),
        "sha256": digest(dump),
        "bytes": size,
    }
    (temporary / "manifest.json").write_text(json.dumps(manifest))
    with tarfile.open(archive, "w") as tar:
        tar.add(dump, arcname="database.dump")
        tar.add(temporary / "manifest.json", arcname="manifest.json")
    command(
        [
            "age",
            "--encrypt",
            "--recipients-file",
            recipients,
            "--output",
            str(encrypted),
            str(archive),
        ],
        timeout=p["timeoutSeconds"],
    )
    encrypted_size = encrypted.stat().st_size
    if not 0 < encrypted_size <= p["maxArchiveBytes"] + 10485760:
        raise Refused("ARCHIVE_SIZE_INVALID")
    evidence.update(
        sha256=manifest["sha256"],
        sizeBytes=size,
        encryptedSha256=digest(encrypted),
        encryptedSizeBytes=encrypted_size,
    )
    rclone(["copyto", "--immutable", str(encrypted), evidence["remotePath"]], config, p)
    # Full download verifies upload bytes before any retention deletion.
    returned = temporary / "uploaded.age"
    rclone(["copyto", evidence["remotePath"], str(returned)], config, p)
    if digest(returned) != evidence["encryptedSha256"]:
        raise Refused("UPLOAD_CHECKSUM_MISMATCH")
    evidence["uploadVerified"] = True
    inventory = json.loads(
        rclone(["lsjson", "--files-only", "--max-depth", "1", prefix], config, p)
    )
    if not any(
        row.get("Name") == name and row.get("Size") == encrypted_size
        for row in inventory
    ):
        raise Refused("UPLOAD_INVENTORY_MISMATCH")
    for old in retention(inventory, p, datetime.now(UTC)):
        rclone(["deletefile", prefix + "/" + old], config, p)
        evidence["retentionDeleted"] += 1


def unpack(archive, target, p):
    # No extractall: reject symlinks, traversal, duplicate entries and unexpected files.
    with tarfile.open(archive, "r:") as tar:
        members = tar.getmembers()
        if len(members) != 2 or {m.name for m in members} != {
            "manifest.json",
            "database.dump",
        }:
            raise Refused("ARCHIVE_INVALID")
        for member in members:
            limit = 32768 if member.name == "manifest.json" else p["maxArchiveBytes"]
            if not member.isfile() or not 0 < member.size <= limit:
                raise Refused("ARCHIVE_INVALID")
            with (
                tar.extractfile(member) as source,
                (target / member.name).open("xb") as output,
            ):
                while block := source.read(1048576):
                    output.write(block)
    manifest = load(target / "manifest.json")
    if (
        set(manifest)
        != {"schemaVersion", "dataset", "snapshotStartedAt", "sha256", "bytes"}
        or manifest["schemaVersion"] != 1
        or manifest["dataset"] != p["dataset"]
        or manifest["bytes"] != (target / "database.dump").stat().st_size
        or manifest["sha256"] != digest(target / "database.dump")
    ):
        raise Refused("RESTORE_CHECKSUM_MISMATCH")
    return manifest


def cleanup_container(name, owner):
    # Name is predetermined before run; only remove the inspected matching ID.
    raw = command(
        ["docker", "container", "ls", "-aq", "--filter", "name=^/" + name + "$"]
    )
    ids = raw.decode().split()
    if not ids:
        return
    records = json.loads(command(["docker", "inspect", name]))
    if (
        len(records) != 1
        or records[0].get("Name") != "/" + name
        or records[0].get("Config", {}).get("Labels", {}).get("gigzlk.ops9") != owner
    ):
        raise Refused("CLEANUP_OWNERSHIP_UNVERIFIED")
    command(["docker", "rm", "-fv", records[0]["Id"]])


def restore(p, temporary, evidence, name, expected_encrypted_sha256):
    if not isinstance(expected_encrypted_sha256, str) or not re.fullmatch(
        "[a-f0-9]{64}", expected_encrypted_sha256
    ):
        raise Refused("TRUSTED_BACKUP_DIGEST_REQUIRED")
    config, identity = (
        file_reference("OPS9_RCLONE_CONFIG"),
        file_reference("OPS9_AGE_IDENTITY_FILE"),
    )
    stamp = object_time(name)
    if stamp > datetime.now(UTC):
        raise Refused("BACKUP_OBJECT_INVALID")
    prefix = remote_prefix(p)
    evidence["remotePath"] = prefix + "/" + name
    encrypted, archive = temporary / "download.age", temporary / "restore.tar"
    rclone(["copyto", evidence["remotePath"], str(encrypted)], config, p)
    if not 0 < encrypted.stat().st_size <= p["maxArchiveBytes"] + 10485760:
        raise Refused("ARCHIVE_SIZE_INVALID")
    if digest(encrypted) != expected_encrypted_sha256:
        raise Refused("ENCRYPTED_CHECKSUM_MISMATCH")
    command(
        [
            "age",
            "--decrypt",
            "--identity",
            identity,
            "--output",
            str(archive),
            str(encrypted),
        ],
        timeout=p["timeoutSeconds"],
    )
    if archive.stat().st_size > p["maxArchiveBytes"] + 1048576:
        raise Refused("ARCHIVE_SIZE_INVALID")
    manifest = unpack(archive, temporary, p)
    snapshot = datetime.fromisoformat(manifest["snapshotStartedAt"])
    if (
        snapshot.tzinfo is None
        or snapshot.utcoffset() != timedelta(0)
        or snapshot != stamp
    ):
        raise Refused("SNAPSHOT_TIMESTAMP_INVALID")
    evidence.update(
        sha256=manifest["sha256"],
        sizeBytes=manifest["bytes"],
        encryptedSha256=digest(encrypted),
        checksumVerified=True,
    )
    owner = uuid4().hex
    container = "gigzlk-ops9-" + owner
    credential = temporary / "fixture-password"
    credential.write_text(secrets.token_urlsafe(32))
    os.chmod(credential, 0o600)
    # Isolated DB only: never accept a target URL, host port, network or live volume.
    try:
        command(
            [
                "docker",
                "run",
                "-d",
                "--pull=never",
                "--name",
                container,
                "--label",
                "gigzlk.ops9=" + owner,
                "--network",
                "none",
                "--read-only",
                "--tmpfs",
                "/var/lib/postgresql/data:rw,nosuid,size=2g",
                "--tmpfs",
                "/var/run/postgresql:rw,nosuid,size=16m",
                "--tmpfs",
                "/tmp:rw,nosuid,size=64m",
                "--memory",
                "3g",
                "--cpus",
                "1",
                "--pids-limit",
                "128",
                "--security-opt",
                "no-new-privileges",
                "--mount",
                "type=bind,src="
                + str(credential)
                + ",dst=/run/fixture-password,readonly",
                "-e",
                "POSTGRES_PASSWORD_FILE=/run/fixture-password",
                "-e",
                "POSTGRES_DB=ops9_disposable",
                p["postgresImage"],
            ],
            timeout=60,
        )
        deadline = time.monotonic() + 60
        while True:
            try:
                command(
                    [
                        "docker",
                        "exec",
                        container,
                        "pg_isready",
                        "-U",
                        "postgres",
                        "-d",
                        "ops9_disposable",
                    ]
                )
                break
            except subprocess.CalledProcessError:
                if time.monotonic() >= deadline:
                    raise Refused("RESTORE_STARTUP_TIMEOUT") from None
                time.sleep(1)
        command(
            [
                "docker",
                "exec",
                "-i",
                container,
                "pg_restore",
                "-U",
                "postgres",
                "-d",
                "ops9_disposable",
                "--no-owner",
                "--no-acl",
                "--exit-on-error",
                "--single-transaction",
            ],
            input_file=temporary / "database.dump",
            timeout=p["timeoutSeconds"],
        )
        for check in p["sanity"]:
            sql = (
                'SELECT count(*) FROM "'
                + check["schema"]
                + '"."'
                + check["table"]
                + '";'
            )
            count = command(
                [
                    "docker",
                    "exec",
                    container,
                    "psql",
                    "-X",
                    "-A",
                    "-t",
                    "-v",
                    "ON_ERROR_STOP=1",
                    "-U",
                    "postgres",
                    "-d",
                    "ops9_disposable",
                    "-c",
                    sql,
                ]
            )
            if int(count.strip()) < check["minimumRows"]:
                raise Refused("RESTORE_SANITY_FAILED")
        evidence["sanityChecksPassed"] = len(p["sanity"])
        evidence["recoveryPointAgeSeconds"] = max(
            0, int((datetime.now(UTC) - snapshot).total_seconds())
        )
        evidence["measuredRpoSeconds"] = evidence["recoveryPointAgeSeconds"]
    finally:
        cleanup_container(container, owner)
        evidence["disposableCleanupVerified"] = True


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("operation", choices=["validate", "backup", "restore-drill"])
    parser.add_argument("--policy", required=True, type=Path)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--object")
    parser.add_argument("--expected-encrypted-sha256")
    args = parser.parse_args(argv)
    start = time.monotonic()
    evidence = {
        "schemaVersion": 1,
        "operation": args.operation,
        "timestamp": datetime.now(UTC).isoformat(),
        "status": "FAIL",
        "exitStatus": 1,
        "remotePath": None,
        "sha256": None,
        "sizeBytes": None,
        "retentionDeleted": 0,
        "runtimeActivationApproved": False,
    }
    try:
        p = policy(args.policy)
        if args.operation == "validate":
            if args.evidence or args.object or args.expected_encrypted_sha256:
                raise Refused("INVALID_ARGUMENT")
            print("OPS9_POLICY_VALID_DECLARATION_ONLY")
            return 0
        if (
            args.evidence is None
            or not args.evidence.is_absolute()
            or args.evidence.exists()
            or args.evidence.parent.is_symlink()
        ):
            raise Refused("NEW_EXTERNAL_EVIDENCE_PATH_REQUIRED")
        repo = Path(__file__).resolve().parents[2]
        if args.evidence.resolve().is_relative_to(repo):
            raise Refused("EXTERNAL_EVIDENCE_REQUIRED")
        # Evidence is reserved before any DB/remote action; never overwrite a run.
        with args.evidence.open("x") as output:
            os.chmod(args.evidence, 0o600)
            try:
                with tempfile.TemporaryDirectory(prefix="gigzlk-ops9-") as folder:
                    temporary = Path(folder)
                    if temporary.resolve().is_relative_to(repo):
                        raise Refused("EXTERNAL_TEMP_DIRECTORY_REQUIRED")
                    os.chmod(temporary, 0o700)
                    if (
                        args.operation == "backup"
                        and args.object is None
                        and args.expected_encrypted_sha256 is None
                    ):
                        backup(p, temporary, evidence)
                    elif args.operation == "restore-drill" and args.object:
                        restore(
                            p,
                            temporary,
                            evidence,
                            args.object,
                            args.expected_encrypted_sha256,
                        )
                    else:
                        raise Refused("INVALID_ARGUMENT")
                evidence.update(status="PASS", exitStatus=0)
            except Exception:  # noqa: BLE001 - evidence never contains raw subprocess/provider errors
                evidence["code"] = "OPS9_OPERATION_FAILED"
            finally:
                evidence["elapsedSeconds"] = round(time.monotonic() - start, 3)
                if args.operation == "restore-drill":
                    evidence["measuredRtoSeconds"] = evidence["elapsedSeconds"]
                json.dump(evidence, output, allow_nan=False)
                output.write("\n")
        print("OPS9_" + evidence["status"])
        return evidence["exitStatus"]
    except Exception:  # noqa: BLE001 - public CLI errors must not echo credentials or arguments
        print("OPS9_REFUSED", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
