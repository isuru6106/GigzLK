"""Offline evidence contracts only; fixtures never establish live authority."""

import builtins
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts/check-live-attachment-readiness.py"
)
SPEC = importlib.util.spec_from_file_location("ml_preflight", SCRIPT)
checker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(checker)


@pytest.fixture
def fixture_root(tmp_path):
    root = tmp_path / "ml"
    (root / "app/event_consumers").mkdir(parents=True)
    for name in (
        "vector-model.json",
        "Dockerfile",
        "requirements-lock.txt",
        "app/event_consumers/runtime.py",
        "app/event_consumers/contracts.py",
    ):
        (root / name).write_bytes((checker.ROOT / name).read_bytes())
    # This fixture exercises the historical closed-gate preflight contract.
    # The real armed source must still be BLOCKED by that unchanged checker.
    runtime = root / "app/event_consumers/runtime.py"
    runtime.write_text(
        runtime.read_text().replace(
            "DOMAIN_ATTACHMENT_READY = True", "DOMAIN_ATTACHMENT_READY = False"
        )
    )
    return root


def by_name(report, name):
    return next(row for row in report["checks"] if row["check"] == name)


def test_actual_armed_source_is_not_approved_by_closed_gate_preflight(
    fixture_root, tmp_path
):
    (fixture_root / "app/event_consumers/runtime.py").write_bytes(
        (checker.ROOT / "app/event_consumers/runtime.py").read_bytes()
    )
    report = checker.inspect(fixture_root, tmp_path, available=lambda _: None)
    assert report["status"] == "BLOCKED"
    assert by_name(report, "protected_gate")["code"] == "GATE_INVARIANT_FAILED"


def test_missing_assets_dependencies_bindings_and_packaging(fixture_root, tmp_path):
    report = checker.inspect(fixture_root, tmp_path, available=lambda _: None)
    assert report["status"] == "BLOCKED"
    assert report["live_acceptance"] is False
    assert report["consumers_enabled"] is False
    for name in (
        "cached_asset_inventory",
        "local_dependencies",
        "packaging_candidate",
        "bindings",
    ):
        assert by_name(report, name)["status"] == "BLOCKED"
    for name in ("pinned_config", "protected_gate", "default_denials"):
        assert by_name(report, name)["status"] == "PASS"


def test_no_model_import_or_network_fallback(fixture_root, tmp_path, monkeypatch):
    import socket

    original = builtins.__import__

    def guarded(name, *args, **kwargs):
        if name.split(".")[0] in {
            "torch",
            "sentence_transformers",
            "huggingface_hub",
            "kafka",
            "psycopg",
        }:
            raise AssertionError("Optional provider import forbidden")
        return original(name, *args, **kwargs)

    def forbidden(*_args, **_kwargs):
        raise AssertionError("Network forbidden")

    monkeypatch.setattr(builtins, "__import__", guarded)
    monkeypatch.setattr(socket, "socket", forbidden)
    assert (
        checker.inspect(fixture_root, tmp_path, available=lambda _: None)["status"]
        == "BLOCKED"
    )


@pytest.mark.parametrize(
    "authority,sources,code",
    [
        ("MISSING", "DECLARED", "BINDINGS_MISSING"),
        ("DECLARED", "MISSING", "BINDINGS_MISSING"),
        ("REVOKED", "DECLARED", "BINDINGS_REVOKED"),
        ("DECLARED", "REVOKED", "BINDINGS_REVOKED"),
        ("DECLARED", "DECLARED", "BINDINGS_UNVERIFIED"),
    ],
)
def test_missing_revoked_and_declared_inventory_never_authorizes(
    tmp_path, authority, sources, code
):
    path = tmp_path / "fixture.json"
    path.write_text(json.dumps({"authority": authority, "sources": sources}))
    assert checker.bindings(path) == {
        "check": "bindings",
        "status": "BLOCKED",
        "code": code,
    }


@pytest.mark.parametrize(
    "value",
    [
        '{"authority":"ACTIVE","sources":"DECLARED"}',
        '{"authority":"DECLARED","sources":"DECLARED","secret":"DO_NOT_ECHO"}',
        '{"authority":"MISSING","authority":"DECLARED","sources":"DECLARED"}',
        "[]",
        "{",
        "x" * 65537,
    ],
    ids=["active", "extra", "duplicate", "array", "malformed", "oversized"],
)
def test_strict_size_schema_and_duplicate_rejection(tmp_path, value):
    path = tmp_path / "fixture.json"
    path.write_text(value)
    with pytest.raises(ValueError):
        checker.bindings(path)


def test_exact_revision_assets_are_inventory_only(fixture_root, tmp_path):
    snapshot = (
        tmp_path
        / "models--intfloat--multilingual-e5-small/snapshots"
        / checker.PIN["model_revision"]
    )
    for name in checker.ASSETS:
        asset = snapshot / name
        asset.parent.mkdir(parents=True, exist_ok=True)
        asset.write_bytes(b"synthetic-not-real-weights")
    report = checker.inspect(fixture_root, tmp_path, available=lambda _: object())
    assert (
        by_name(report, "cached_asset_inventory")["code"]
        == "ASSET_FILES_PRESENT_NOT_LOAD_VERIFIED"
    )
    assert report["status"] == "BLOCKED"
    (snapshot / "model.safetensors").unlink()
    assert (
        by_name(checker.inspect(fixture_root, tmp_path), "cached_asset_inventory")[
            "status"
        ]
        == "BLOCKED"
    )


def test_wrong_pin_and_gate_drift_fail_closed(fixture_root, tmp_path):
    config = dict(checker.PIN, dimensions=True)
    (fixture_root / "vector-model.json").write_text(json.dumps(config))
    with pytest.raises(ValueError):
        checker.inspect(fixture_root, tmp_path)
    (fixture_root / "vector-model.json").write_text(json.dumps(checker.PIN))
    (fixture_root / "app/event_consumers/runtime.py").write_text(
        "DOMAIN_ATTACHMENT_READY = True"
    )
    assert (
        by_name(checker.inspect(fixture_root, tmp_path), "protected_gate")["status"]
        == "BLOCKED"
    )


def test_timeout_is_forwarded_and_sanitized(tmp_path):
    args = checker.arguments(["--model-cache", str(tmp_path), "--timeout", "0.1"])

    def slow(command, **kwargs):
        assert kwargs["timeout"] == 0.1
        assert command[2] == "-c"
        assert "--worker" not in command
        assert kwargs["env"]["HF_HUB_OFFLINE"] == "1"
        assert kwargs["env"]["TRANSFORMERS_OFFLINE"] == "1"
        raise subprocess.TimeoutExpired(command, 0.1, output=b"secret-token")

    report = checker.execute(args, runner=slow)
    assert by_name(report, "checker")["code"] == "CHECKER_DEADLINE"
    assert "secret-token" not in json.dumps(report)


def test_real_worker_timeout_is_killed_and_waited(tmp_path):
    def withheld(_command, **kwargs):
        return subprocess.run(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            check=kwargs.pop("check", False),
            **kwargs,
        )

    report = checker.execute(checker.arguments(["--timeout", "0.1"]), runner=withheld)
    assert by_name(report, "checker")["code"] == "CHECKER_DEADLINE"


@pytest.mark.parametrize(
    "result",
    [
        SimpleNamespace(returncode=1, stdout=b"private exception", stderr=b"password"),
        SimpleNamespace(returncode=0, stdout=b"not-json", stderr=b""),
        SimpleNamespace(returncode=0, stdout=b"x" * 32769, stderr=b""),
    ],
)
def test_worker_errors_are_fixed_codes(result):
    report = checker.execute(checker.arguments([]), runner=lambda *_a, **_k: result)
    assert report == checker.blocked("CHECKER_UNAVAILABLE")


@pytest.mark.parametrize(
    "argv",
    [
        ["--timeout", "0"],
        ["--timeout", "31"],
        ["--timeout", "nan"],
        ["--timeout", "inf"],
        ["--unknown"],
        ["--model-cache", "//server/cache"],
        ["--binding-inventory", "\\\\server\\inventory"],
    ],
)
def test_invalid_cli(argv):
    with pytest.raises(SystemExit) as error:
        checker.arguments(argv)
    assert error.value.code == 2


@pytest.mark.parametrize(
    "argv",
    [
        ["--timeout", "AUDIT_SENTINEL_ONLY"],
        ["--timeout=C:/AUDIT_SENTINEL_ONLY/private"],
        ["--AUDIT_SENTINEL_ONLY"],
        ["--unknown", "C:/AUDIT_SENTINEL_ONLY/private"],
        ["--model-cache", "cache", "C:/AUDIT_SENTINEL_ONLY/private"],
        ["--binding-inventory", "//AUDIT_SENTINEL_ONLY/private"],
        ["--timeout"],
        ["--worker"],
        ["--worker", "--help"],
        ["--worker=AUDIT_SENTINEL_ONLY"],
        ["--work"],
    ],
)
def test_public_cli_errors_never_echo_values_or_paths(argv):
    result = subprocess.run(
        [sys.executable, "-B", str(SCRIPT), *argv],
        capture_output=True,
        timeout=15,
        check=False,
    )
    assert result.returncode == 2
    assert result.stdout == b""
    assert result.stderr.decode().splitlines() == ["INVALID_ARGUMENT"]
    assert b"AUDIT_SENTINEL_ONLY" not in result.stdout + result.stderr
    assert str(SCRIPT).encode() not in result.stdout + result.stderr


@pytest.mark.parametrize(
    "code", ["CHECKER_DEADLINE", "CHECKER_UNAVAILABLE", "BINDINGS_MISSING"]
)
def test_public_blocked_results_always_exit_two(monkeypatch, capsys, code):
    monkeypatch.setattr(sys, "argv", [str(SCRIPT)])
    monkeypatch.setattr(checker, "execute", lambda _args: checker.blocked(code))
    assert checker.main() == 2
    output = capsys.readouterr()
    assert json.loads(output.out) == checker.blocked(code)
    assert output.err == ""


def test_cli_offline_json_fixed_evidence_and_no_bytecode(tmp_path):
    result = subprocess.run(
        [sys.executable, "-B", str(SCRIPT), "--model-cache", str(tmp_path)],
        capture_output=True,
        timeout=15,
        check=False,
    )
    assert result.returncode == 2
    report = json.loads(result.stdout)
    assert report["status"] == "BLOCKED"
    assert report["live_acceptance"] is False
    assert by_name(report, "default_denials")["status"] == "PASS"
    assert str(tmp_path) not in result.stdout.decode()
    assert result.stderr == b""
