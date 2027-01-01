"""Validate externally approved, offline CPU wheel declarations; no model load."""

import argparse
import importlib.metadata as metadata
import re
import shlex
import sys
from pathlib import Path

PINNED = {
    "torch": "2.13.0+cpu",
    "sentence-transformers": "6.3.0",
    "numpy": "2.5.5",
    "psycopg": "3.3.9",
    "psycopg-binary": "3.3.9",
    "kafka-python": "3.0.13",
}


def required_versions():
    versions = dict(PINNED)
    core = Path(__file__).resolve().parents[1] / "requirements-lock.txt"
    for line in core.read_text().splitlines():
        if line and not line.startswith("#") and "sys_platform" not in line:
            name, version = line.split("==")
            versions[name] = version
    return versions


def forbidden(name):
    return (
        name.startswith("nvidia")
        or name == "triton"
        or "cuda" in name
        or "cudnn" in name
    )


def validate_lock(text):
    if len(text.encode("utf-8")) > 262144:
        raise ValueError()
    text = re.sub(r"\\\r?\n", " ", text)
    packages = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        tokens = shlex.split(line)
        if len(tokens) < 2 or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9_.-]*==[A-Za-z0-9][A-Za-z0-9.+_-]*", tokens[0]
        ):
            raise ValueError()
        name, version = tokens[0].split("==")
        name = re.sub(r"[-_.]+", "-", name.lower())
        if (
            name in packages
            or forbidden(name)
            or any(
                not re.fullmatch(r"--hash=sha256:[a-f0-9]{64}", h) for h in tokens[1:]
            )
        ):
            raise ValueError()
        packages[name] = version
    if any(
        packages.get(name) != version for name, version in required_versions().items()
    ):
        raise ValueError()
    return packages


def check_installed():
    if sys.version_info[:2] != (3, 13):
        raise ValueError()
    if any(metadata.version(name) != version for name, version in PINNED.items()):
        raise ValueError()
    # The optional wheelhouse cannot silently upgrade the API's locked packages.
    core = Path(__file__).resolve().parents[1] / "requirements-lock.txt"
    for line in core.read_text().splitlines():
        if not line or line.startswith("#") or "sys_platform" in line:
            continue
        name, version = line.split("==")
        if metadata.version(name) != version:
            raise ValueError()
    if any(
        forbidden(re.sub(r"[-_.]+", "-", d.metadata["Name"].lower()))
        for d in metadata.distributions()
    ):
        raise ValueError()
    import torch

    if (
        torch.version.cuda is not None
        or torch.cuda.is_available()
        or not torch.__version__.endswith("+cpu")
    ):
        raise ValueError()


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "CPU_PACKAGE_CONFIGURATION_INVALID\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--lock", type=Path)
    group.add_argument("--installed", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.lock:
            with args.lock.open("rb") as source:
                raw = source.read(262145)
            if len(raw) > 262144:
                raise ValueError()
            validate_lock(raw.decode("utf-8-sig"))
        else:
            check_installed()
        print("CPU_PACKAGE_CHECK_PASS_NOT_ACTIVATION_APPROVAL")
        return 0
    except Exception:
        print("CPU_PACKAGE_CONFIGURATION_INVALID", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
