"""Synthetic files and subprocess doubles; no actual credentials/DB/remote used."""

import importlib.util
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "ops9", Path(__file__).with_name("ops9.py")
)
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)


def policy():
    return {
        "schemaVersion": 1,
        "status": "REVIEWED",
        "dataset": "fixture",
        "retentionDays": 30,
        "minimumCopies": 2,
        "timeoutSeconds": 60,
        "maxArchiveBytes": 1048576,
        "maxRemoteObjects": 100,
        "postgresImage": "postgres:17@sha256:" + "a" * 64,
        "sanity": [{"schema": "public", "table": "fixture", "minimumRows": 1}],
        "approvals": {"backupOwner": True, "security": True, "dataOwner": True},
    }


class Ops9Tests(unittest.TestCase):
    def test_policy_refuses_example_missing_approval_and_unknown_fields(self):
        with self.assertRaises(ops.Refused):
            ops.policy(Path(ops.__file__).with_name("ops9-policy.example.json"))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "policy.json"
            for mutate in [
                lambda p: p.update(extra=True),
                lambda p: p.update(retentionDays=0),
                lambda p: p.update(minimumCopies=1),
                lambda p: p["approvals"].update(security=False),
                lambda p: p.update(postgresImage="postgres:latest"),
                lambda p: p["sanity"][0].update(table="x;DROP TABLE x"),
            ]:
                p = policy()
                mutate(p)
                path.write_text(json.dumps(p))
                with self.assertRaises(ops.Refused):
                    ops.policy(path)
            path.write_text(json.dumps(policy()))
            self.assertEqual(ops.policy(path), policy())

    def test_retention_is_exact_and_preserves_minimum_copies(self):
        def row(day):
            name = f"backup-202601{day:02d}T000000Z-" + "a" * 32 + ".tar.age"
            return {"Name": name, "Path": name, "Size": 100, "IsDir": False}

        entries = [row(1), row(2), row(3)]
        selected = ops.retention(entries, policy(), datetime(2027, 1, 1, tzinfo=UTC))
        self.assertEqual(selected, [entries[0]["Name"]])
        self.assertEqual(
            ops.retention(entries[:2], policy(), datetime(2027, 1, 1, tzinfo=UTC)), []
        )
        for invalid in [
            "../other",
            "other.tar.age",
            "backup-20260101T000000Z-" + "a" * 32 + ".tar.age/child",
        ]:
            bad = [{"Name": invalid, "Path": invalid, "Size": 1, "IsDir": False}]
            with self.assertRaises(ops.Refused):
                ops.retention(bad, policy(), datetime.now(UTC))

    def test_remote_rejects_credentials_urls_traversal_and_root(self):
        for value in [
            "",
            "remote:",
            "remote:../x",
            "https://host/x",
            ":s3:bucket",
            "user:password@host/x",
        ]:
            with (
                patch.dict(os.environ, {"OPS9_REMOTE": value}),
                self.assertRaises(ops.Refused),
            ):
                ops.remote_prefix(policy())
        with patch.dict(os.environ, {"OPS9_REMOTE": "archive:backups"}):
            self.assertEqual(
                ops.remote_prefix(policy()), "archive:backups/ops9/fixture"
            )

    def test_backup_orders_dump_encrypt_upload_verification_then_retention(self):
        for failure in [None, "dump", "encrypt", "upload", "verify"]:
            with tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                calls = []
                uploaded = {}

                def command(args, failure=failure, calls=calls, **kwargs):
                    calls.append(args[0])
                    if args[0] == "pg_dump":
                        self.assertEqual(
                            kwargs["env"]["PGPASSFILE"], "/fixture/protected"
                        )
                        if failure == "dump":
                            raise subprocess.TimeoutExpired("fixture", 1)
                        Path(args[-1]).write_bytes(b"fixture-pg-dump")
                    elif args[0] == "age":
                        if failure == "encrypt":
                            raise RuntimeError("SENTINEL")
                        # Fixture encryption; never mistaken for real age evidence.
                        Path(args[args.index("--output") + 1]).write_bytes(
                            b"fixture-encrypted"
                        )
                    return b""

                def remote(args, *_, failure=failure, calls=calls, uploaded=uploaded):
                    calls.append("rclone-" + args[0])
                    if "--immutable" in args:
                        if failure == "upload":
                            raise RuntimeError("SENTINEL")
                        uploaded["path"] = args[-1]
                    elif args[0] == "copyto":
                        Path(args[-1]).write_bytes(
                            b"wrong" if failure == "verify" else b"fixture-encrypted"
                        )
                    elif args[0] == "lsjson":
                        name = uploaded["path"].split("/")[-1]
                        return json.dumps(
                            [
                                {
                                    "Name": name,
                                    "Path": name,
                                    "Size": len(b"fixture-encrypted"),
                                    "IsDir": False,
                                }
                            ]
                        ).encode()
                    return b""

                evidence = {"retentionDeleted": 0}
                with (
                    patch.object(ops, "command", side_effect=command),
                    patch.object(ops, "rclone", side_effect=remote),
                    patch.object(
                        ops, "file_reference", return_value="/fixture/protected"
                    ),
                    patch.object(
                        ops,
                        "remote_prefix",
                        return_value="archive:backups/ops9/fixture",
                    ),
                    patch.dict(os.environ, {"OPS9_PG_SERVICE": "fixture"}),
                ):
                    if failure:
                        with self.assertRaises(
                            (RuntimeError, subprocess.TimeoutExpired)
                        ):
                            ops.backup(policy(), folder, evidence)
                        self.assertNotIn("rclone-deletefile", calls)
                    else:
                        ops.backup(policy(), folder, evidence)
                        self.assertTrue(evidence["uploadVerified"])
                        self.assertEqual(calls[:3], ["pg_dump", "age", "rclone-copyto"])
                        self.assertEqual(
                            evidence["sha256"], ops.digest(folder / "database.dump")
                        )

    def test_unpack_rejects_traversal_symlinks_and_checksum_mismatch(self):
        for mode in ["traversal", "symlink", "checksum"]:
            with tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                archive = folder / "input.tar"
                with tarfile.open(archive, "w") as tar:
                    a = tarfile.TarInfo(
                        "../escape" if mode == "traversal" else "database.dump"
                    )
                    a.size = 1
                    if mode == "symlink":
                        a.type = tarfile.SYMTYPE
                        a.linkname = "/etc/passwd"
                    tar.addfile(a, io.BytesIO(b"x"))
                    data = json.dumps(
                        {
                            "schemaVersion": 1,
                            "dataset": "fixture",
                            "snapshotStartedAt": "2027-01-01T00:00:00+00:00",
                            "sha256": "a" * 64,
                            "bytes": 1,
                        }
                    ).encode()
                    b = tarfile.TarInfo("manifest.json")
                    b.size = len(data)
                    tar.addfile(b, io.BytesIO(data))
                with self.assertRaises(ops.Refused):
                    ops.unpack(archive, folder, policy())

    def test_cleanup_removes_only_exact_owned_id_and_refuses_mismatch_or_inspect_error(
        self,
    ):
        for mode in ["owned", "mismatch", "missing", "inspect-error"]:
            calls = []

            def command(args, mode=mode, calls=calls, **_):
                calls.append(args)
                if args[:3] == ["docker", "container", "ls"]:
                    return b"" if mode == "missing" else b"id"
                if args[1] == "inspect":
                    if mode == "inspect-error":
                        raise RuntimeError("SENTINEL")
                    return json.dumps(
                        [
                            {
                                "Name": "/fixture-name",
                                "Id": "exact-id",
                                "Config": {
                                    "Labels": {
                                        "gigzlk.ops9": "owner"
                                        if mode == "owned"
                                        else "other"
                                    }
                                },
                            }
                        ]
                    ).encode()
                return b""

            with patch.object(ops, "command", side_effect=command):
                if mode in ["mismatch", "inspect-error"]:
                    with self.assertRaises(RuntimeError):
                        ops.cleanup_container("fixture-name", "owner")
                else:
                    ops.cleanup_container("fixture-name", "owner")
            removed = [c for c in calls if c[1] == "rm"]
            self.assertEqual(
                removed,
                [["docker", "rm", "-fv", "exact-id"]] if mode == "owned" else [],
            )

    def test_restore_checksum_failure_cannot_start_container(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def remote(args, *_):
                Path(args[-1]).write_bytes(b"corrupt")

            with (
                patch.object(ops, "rclone", side_effect=remote),
                patch.object(ops, "file_reference", return_value="/fixture/protected"),
                patch.object(
                    ops, "remote_prefix", return_value="archive:backups/ops9/fixture"
                ),
                patch.object(ops, "command") as command,
            ):
                with self.assertRaises(ops.Refused):
                    ops.restore(
                        policy(),
                        folder,
                        {},
                        "backup-20260101T000000Z-" + "a" * 32 + ".tar.age",
                        "0" * 64,
                    )
                command.assert_not_called()

    def test_restore_failed_start_still_cleans_predetermined_container(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "database.dump").write_bytes(b"x")
            stamp = "2026-01-01T00:00:00+00:00"

            def remote(args, *_):
                Path(args[-1]).write_bytes(b"encrypted")

            def command(args, **_):
                if args[0] == "age":
                    Path(args[args.index("--output") + 1]).write_bytes(b"tar-fixture")
                if args[:2] == ["docker", "run"]:
                    raise subprocess.TimeoutExpired("fixture", 1)
                return b""

            with (
                patch.object(ops, "rclone", side_effect=remote),
                patch.object(ops, "file_reference", return_value="/fixture/protected"),
                patch.object(
                    ops, "remote_prefix", return_value="archive:backups/ops9/fixture"
                ),
                patch.object(ops, "command", side_effect=command),
                patch.object(
                    ops,
                    "unpack",
                    return_value={
                        "snapshotStartedAt": stamp,
                        "sha256": "a" * 64,
                        "bytes": 1,
                    },
                ),
                patch.object(ops, "cleanup_container") as cleanup,
            ):
                expected = __import__("hashlib").sha256(b"encrypted").hexdigest()
                with self.assertRaises(subprocess.TimeoutExpired):
                    ops.restore(
                        policy(),
                        folder,
                        {},
                        "backup-20260101T000000Z-" + "a" * 32 + ".tar.age",
                        expected,
                    )
                name, owner = cleanup.call_args.args
                self.assertEqual(name, "gigzlk-ops9-" + owner)

    def test_restore_success_sanity_failure_and_cleanup_failure(self):
        for mode in ["success", "sanity", "cleanup"]:
            with tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                calls = []

                def remote(args, *_):
                    Path(args[-1]).write_bytes(b"encrypted")

                def command(args, mode=mode, calls=calls, **_):
                    calls.append(args)
                    if args[0] == "age":
                        Path(args[args.index("--output") + 1]).write_bytes(
                            b"fixture-tar"
                        )
                    if args[:2] == ["docker", "run"]:
                        self.assertIn("--network", args)
                        self.assertEqual(args[args.index("--network") + 1], "none")
                        self.assertNotIn("-p", args)
                        self.assertIn("--pull=never", args)
                    if "pg_restore" in args:
                        self.assertIn("--single-transaction", args)
                        self.assertIn("--no-owner", args)
                    if "psql" in args:
                        return b"0\n" if mode == "sanity" else b"2\n"
                    return b""

                with (
                    patch.object(ops, "rclone", side_effect=remote),
                    patch.object(
                        ops, "file_reference", return_value="/fixture/protected"
                    ),
                    patch.object(
                        ops,
                        "remote_prefix",
                        return_value="archive:backups/ops9/fixture",
                    ),
                    patch.object(ops, "command", side_effect=command),
                    patch.object(
                        ops,
                        "unpack",
                        return_value={
                            "snapshotStartedAt": "2026-01-01T00:00:00+00:00",
                            "sha256": "a" * 64,
                            "bytes": 1,
                        },
                    ),
                    patch.object(
                        ops,
                        "cleanup_container",
                        side_effect=ops.Refused("fixture")
                        if mode == "cleanup"
                        else None,
                    ) as cleanup,
                ):
                    expected = __import__("hashlib").sha256(b"encrypted").hexdigest()
                    evidence = {}
                    args = (
                        policy(),
                        folder,
                        evidence,
                        "backup-20260101T000000Z-" + "a" * 32 + ".tar.age",
                        expected,
                    )
                    if mode == "success":
                        ops.restore(*args)
                        self.assertTrue(evidence["disposableCleanupVerified"])
                        self.assertEqual(evidence["sanityChecksPassed"], 1)
                        self.assertGreater(evidence["measuredRpoSeconds"], 0)
                    else:
                        with self.assertRaises(ops.Refused):
                            ops.restore(*args)
                    cleanup.assert_called_once()

    def test_cli_failure_evidence_is_sanitized_and_temp_files_are_removed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "policy.json"
            config.write_text(json.dumps(policy()))
            evidence = root / "evidence.json"
            captured = []

            def fail(_policy, temporary, _evidence):
                captured.append(temporary)
                (temporary / "plaintext-fixture").write_bytes(b"fixture")
                raise RuntimeError("AUDIT_SENTINEL_PASSWORD")

            with (
                patch.object(ops, "backup", side_effect=fail),
                patch("sys.stdout", new_callable=io.StringIO) as output,
            ):
                code = ops.main(
                    ["backup", "--policy", str(config), "--evidence", str(evidence)]
                )
                self.assertEqual(code, 1)
                self.assertNotIn("AUDIT_SENTINEL", output.getvalue())
            data = json.loads(evidence.read_text())
            self.assertEqual(data["status"], "FAIL")
            self.assertNotIn("AUDIT_SENTINEL", evidence.read_text())
            self.assertFalse(captured[0].exists())
            with patch.object(ops, "backup") as backup:
                self.assertEqual(
                    ops.main(
                        ["backup", "--policy", str(config), "--evidence", str(evidence)]
                    ),
                    2,
                )
                backup.assert_not_called()

    def test_cli_refuses_target_database_or_unsafe_flags_without_echo(self):
        for flags in [["--target-db", "AUDIT_SENTINEL"], ["--clean", "AUDIT_SENTINEL"]]:
            with (
                patch("sys.stderr", new_callable=io.StringIO) as output,
                self.assertRaises(SystemExit) as exit_code,
            ):
                ops.main(["restore-drill", "--policy", "unused", *flags])
            self.assertEqual(exit_code.exception.code, 2)
            self.assertEqual(output.getvalue(), "INVALID_ARGUMENT\n")


if __name__ == "__main__":
    unittest.main()
