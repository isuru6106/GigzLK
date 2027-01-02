"""Isolated local image smoke. No published ports, network, model downloads or grants."""

import argparse
import json
import re
import subprocess
import sys
import time
from uuid import uuid4


def docker(*args):
    return subprocess.run(
        ["docker", *args], check=True, capture_output=True, text=True, timeout=60
    ).stdout


def cleanup(name, owner, command=docker):
    # Inspect exact predetermined name; never enumerate/delete by shared prefix.
    record = json.loads(command("inspect", name))[0]
    if (
        record["Name"] != "/" + name
        or record["Config"]["Labels"].get("gigzlk.ml-smoke") != owner
    ):
        raise RuntimeError("CLEANUP_OWNERSHIP_UNVERIFIED")
    identity = record["Id"]
    if not re.fullmatch(r"[a-f0-9]{64}", identity):
        raise RuntimeError("CLEANUP_OWNERSHIP_UNVERIFIED")
    command("rm", "-f", "-v", identity)


def smoke(image, timeout=90, model_cpu=False, command=docker, pause=time.sleep):
    if not isinstance(image, str) or not re.fullmatch(
        r"[a-z0-9][a-z0-9._/:@-]{0,255}", image
    ):
        raise ValueError()
    if type(timeout) is not int or not 1 <= timeout <= 180:
        raise ValueError()
    owner = uuid4().hex
    name = "member4-ml-image-smoke-" + owner  # Ownership tracked BEFORE docker run.
    try:
        command(
            "run",
            "-d",
            "--pull=never",
            "--name",
            name,
            "--label",
            "gigzlk.ml-smoke=" + owner,
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--pids-limit",
            "128",
            "--memory",
            "1g",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=64m",
            "--env",
            "ML_ENVIRONMENT=test",
            image,
        )
        deadline = time.monotonic() + timeout
        while True:
            record = json.loads(command("inspect", name))[0]
            if record["State"].get("Health", {}).get("Status") == "healthy":
                break
            if not record["State"]["Running"] or time.monotonic() >= deadline:
                raise RuntimeError()
            pause(1)
        report = json.loads(
            command("exec", name, "python", "scripts/check-container-runtime.py")
        )
        if (
            report.get("status") != "PASS"
            or report.get("uid") != 10001
            or type(report.get("domain_attachment_ready")) is not bool
            or report.get("normal_start_denied") is not True
            or report.get("rollback_start_denied") is not True
            or report.get("activation_approved") is not False
        ):
            raise RuntimeError()
        if model_cpu:
            command(
                "exec",
                name,
                "python",
                "scripts/validate-cpu-wheelhouse.py",
                "--installed",
            )
        # Preserve the existing CI's non-root/no-pip/SQLite/zlib checks too.
        command(
            "exec",
            name,
            "python",
            "-c",
            "import importlib.util,os,sqlite3,zlib; assert os.getuid()==10001; assert importlib.util.find_spec('pip') is None; assert sqlite3.connect(':memory:').execute('SELECT 1').fetchone()==(1,); assert zlib.decompress(zlib.compress(b'fixture'))==b'fixture'",
        )
        info = json.loads(command("image", "inspect", image))[0]
        return {
            **report,
            "image_bytes": info["Size"],
            "model_cpu_checked": model_cpu,
            "no_network": True,
            "read_only": True,
            "ports_published": False,
        }
    finally:
        cleanup(name, owner, command)


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--image", required=True)
    parser.add_argument("--timeout", type=int, default=90)
    parser.add_argument("--model-cpu", action="store_true")
    args = parser.parse_args(argv)
    try:
        print(json.dumps(smoke(args.image, args.timeout, args.model_cpu)))
        return 0
    except Exception:  # noqa: BLE001 - CLI boundary emits only a fixed sanitized code
        print("CONTAINER_SMOKE_FAILED_OR_CLEANUP_UNVERIFIED", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
