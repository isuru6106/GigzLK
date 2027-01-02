"""Packaging-only fixtures; no real weights, cloud, authority or service calls."""

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


cpu = load("cpu_wheel_check", "validate-cpu-wheelhouse.py")
container = load("container_smoke", "smoke-container.py")


def lock():
    return "\n".join(
        name + "==" + version + " --hash=sha256:" + "a" * 64
        for name, version in cpu.required_versions().items()
    )


def test_offline_lock_is_fully_pinned_hashed_and_cpu_only():
    assert cpu.validate_lock(lock()) == cpu.required_versions()
    assert (
        cpu.validate_lock(lock().replace(" --hash", " \\\n --hash"))
        == cpu.required_versions()
    )


@pytest.mark.parametrize(
    "suffix",
    [
        "\n--index-url https://AUDIT_SENTINEL_ONLY",
        "\nname @ https://AUDIT_SENTINEL_ONLY",
        "\nname>=1",
        "\nname==1",
        "\nnvidia-cublas-cu12==1 --hash=sha256:" + "a" * 64,
        "\ntriton==1 --hash=sha256:" + "a" * 64,
        "\nname==1 --hash=md5:" + "a" * 32,
    ],
)
def test_unhashed_unpinned_urls_indices_or_gpu_packages_are_rejected(suffix):
    with pytest.raises(ValueError):
        cpu.validate_lock(lock() + suffix)


@pytest.mark.parametrize(
    "patch",
    [
        lambda text: text.replace("2.13.0+cpu", "2.13.0"),
        lambda text: text.replace("6.3.0", "6.2.0"),
        lambda text: text + "\n" + text.splitlines()[0],
        lambda text: "x" * 262145,
    ],
)
def test_wrong_versions_duplicate_or_oversize_lock_blocks(patch):
    with pytest.raises(ValueError):
        cpu.validate_lock(patch(lock()))


def test_build_uses_pinned_stages_and_default_core_api_without_cuda_resolution():
    docker = (ROOT / "Dockerfile").read_text(encoding="utf-8-sig")
    assert "python:3.13.18-slim-trixie@sha256:" in docker
    assert "AS dependencies" in docker and "AS runtime" in docker
    assert docker.rstrip().endswith("FROM runtime AS api")
    assert "--no-index --no-deps --require-hashes" in docker
    assert "--mount=from=cpu_wheels" in docker
    assert "RUN --network=none" in docker
    assert "USER 10001:10001" in docker and "pip uninstall --yes pip" in docker
    assert "COPY vector-model.json ./" in docker
    assert "HF_HUB_OFFLINE=1" in docker and "TRANSFORMERS_OFFLINE=1" in docker
    assert "HEALTHCHECK" in docker and "/health/ready" in docker
    assert "COPY . " not in docker and "requirements-vector-dev.txt" not in docker
    ignore = (ROOT / ".dockerignore").read_text(encoding="utf-8-sig")
    for entry in [
        "**",
        "**/.env*",
        "**/.venv*/**",
        "**/tests/**",
        "**/fixtures/**",
        "**/*.safetensors",
        "**/*.key",
    ]:
        assert entry in ignore.splitlines()
    assert "!.env.example" not in ignore


@pytest.mark.parametrize("failure", ["startup", "timeout", "mismatch", "inspect"])
def test_predetermined_owned_cleanup_even_when_run_fails(failure):
    calls = []
    state = {}

    def command(*args):
        calls.append(args)
        if args[0] == "run":
            state["name"] = args[args.index("--name") + 1]
            state["owner"] = args[args.index("--label") + 1].split("=", 1)[1]
            assert state["name"].endswith(state["owner"])
            if failure == "timeout":
                raise subprocess.TimeoutExpired("docker", 1)
            raise RuntimeError()
        if args[0] == "inspect":
            assert args[1] == state["name"]
            if failure == "inspect":
                raise RuntimeError()
            return json.dumps(
                [
                    {
                        "Name": "/" + state["name"],
                        "Id": "b" * 64,
                        "Config": {
                            "Labels": {
                                "gigzlk.ml-smoke": "foreign"
                                if failure == "mismatch"
                                else state["owner"]
                            }
                        },
                    }
                ]
            )
        assert args == ("rm", "-f", "-v", "b" * 64)
        return ""

    with pytest.raises((RuntimeError, subprocess.TimeoutExpired)):
        container.smoke("fixture:local", command=command)
    removed = [c for c in calls if c[0] == "rm"]
    assert len(removed) == (0 if failure in {"mismatch", "inspect"} else 1)


@pytest.mark.parametrize("source_gate", [True, False])
@pytest.mark.parametrize(
    "bad_field",
    [
        None,
        "normal_start_denied",
        "rollback_start_denied",
        "activation_approved",
        "domain_attachment_ready",
    ],
)
def test_smoke_requires_denial_evidence_and_removes_exact_owned_id(
    source_gate, bad_field
):
    state, calls = {}, []

    def command(*args):
        calls.append(args)
        if args[0] == "run":
            state["name"] = args[args.index("--name") + 1]
            state["owner"] = args[args.index("--label") + 1].split("=", 1)[1]
            assert (
                "--read-only" in args and "-p" not in args and "--publish" not in args
            )
            assert args[args.index("--network") + 1] == "none"
            assert "--pull=never" in args
        elif args[0] == "inspect":
            return json.dumps(
                [
                    {
                        "Name": "/" + state["name"],
                        "Id": "b" * 64,
                        "Config": {"Labels": {"gigzlk.ml-smoke": state["owner"]}},
                        "State": {"Running": True, "Health": {"Status": "healthy"}},
                    }
                ]
            )
        elif args[:2] == ("image", "inspect"):
            return json.dumps([{"Size": 123}])
        elif args[0] == "exec" and args[-1].endswith("check-container-runtime.py"):
            probe = {
                "status": "PASS",
                "uid": 10001,
                "domain_attachment_ready": source_gate,
                "normal_start_denied": True,
                "rollback_start_denied": True,
                "activation_approved": False,
            }
            if bad_field:
                probe[bad_field] = (
                    True
                    if bad_field == "activation_approved"
                    else 1
                    if bad_field == "domain_attachment_ready"
                    else False
                )
            return json.dumps(probe)
        return ""

    if bad_field:
        with pytest.raises(RuntimeError):
            container.smoke("fixture:local", command=command)
    else:
        report = container.smoke("fixture:local", command=command)
        assert (
            report["image_bytes"] == 123
            and report["domain_attachment_ready"] is source_gate
        )
    assert calls[-1] == ("rm", "-f", "-v", "b" * 64)


@pytest.mark.parametrize(
    "argv", [["--lock", "AUDIT_SENTINEL_ONLY"], ["--unknown", "AUDIT_SENTINEL_ONLY"]]
)
def test_cpu_check_cli_errors_are_sanitized(argv):
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/validate-cpu-wheelhouse.py"), *argv],
        check=False,
        text=True,
        capture_output=True,
    )
    assert result.returncode == 2
    assert "AUDIT_SENTINEL_ONLY" not in result.stdout + result.stderr


heldout = load("heldout_rankings", "evaluate-heldout-rankings.py")


def heldout_fixture():
    data = {
        "schema_version": 1,
        "split": "heldout",
        "judgment_status": "INDEPENDENTLY_REVIEWED",
        "languages": ["en", "si", "ta"],
        "queries": [
            {"id": "q1", "language": "en", "relevance": {"a": 3, "b": 2}},
            {"id": "q2", "language": "si", "relevance": {"a": 0}},
            {"id": "q3", "language": "ta", "relevance": {"a": 3}},
        ],
    }
    raw = json.dumps(data).encode()
    ranks = {
        "dataset_sha256": heldout.digest(raw),
        "model_config_sha256": heldout.digest(
            (ROOT / "vector-model.json").read_bytes()
        ),
        "rankings": {"q1": ["a", "b"], "q2": [], "q3": []},
    }
    return data, ranks


def test_declared_heldout_multimatch_no_match_and_abstention_metrics_not_approval():
    data, ranks = heldout_fixture()
    report = heldout.evaluate(json.dumps(data).encode(), json.dumps(ranks).encode(), 2)
    assert report["by_language"]["en"]["recall_at_k"]["mean"] == 1
    assert report["by_language"]["si"]["recall_at_k"]["mean"] is None
    assert report["by_language"]["si"]["no_match_queries"] == 1
    assert report["by_language"]["ta"]["match_without_results"] == 1
    assert (
        report["domain_attachment_ready"] is False
        and report["representative_quality_accepted"] is False
    )
    assert "q1" not in json.dumps(
        report
    )  # Aggregate output, no source/query identifiers.


@pytest.mark.parametrize(
    "mode",
    [
        "draft",
        "wrong-split",
        "unknown-candidate",
        "duplicate-candidate",
        "wrong-hash",
        "extra-query",
        "missing-query",
        "bool-grade",
    ],
)
def test_heldout_malformed_incomplete_or_unbound_rankings_deny(mode):
    data, ranks = heldout_fixture()
    if mode == "draft":
        data["judgment_status"] = "DRAFT_UNREVIEWED"
    if mode == "wrong-split":
        data["split"] = "development"
    if mode == "unknown-candidate":
        ranks["rankings"]["q1"] = ["foreign"]
    if mode == "duplicate-candidate":
        ranks["rankings"]["q1"] = ["a", "a"]
    if mode == "extra-query":
        ranks["rankings"]["extra"] = []
    if mode == "missing-query":
        del ranks["rankings"]["q1"]
    if mode == "bool-grade":
        data["queries"][0]["relevance"]["a"] = True
    raw = json.dumps(data).encode()
    ranks["dataset_sha256"] = "0" * 64 if mode == "wrong-hash" else heldout.digest(raw)
    with pytest.raises(ValueError):
        heldout.evaluate(raw, json.dumps(ranks).encode(), 2)


def test_heldout_cli_is_sanitized_and_cannot_overwrite_existing_report(tmp_path):
    data, ranks = heldout_fixture()
    source, ranking, report = (
        tmp_path / name for name in ["data.json", "ranks.json", "report.json"]
    )
    source.write_text(json.dumps(data))
    ranking.write_text(json.dumps(ranks))
    command = [
        sys.executable,
        str(ROOT / "scripts/evaluate-heldout-rankings.py"),
        "--dataset",
        str(source),
        "--rankings",
        str(ranking),
        "--k",
        "2",
        "--output",
        str(report),
    ]
    assert subprocess.run(command, check=False, capture_output=True).returncode == 0
    before = report.read_bytes()
    assert subprocess.run(command, check=False, capture_output=True).returncode == 2
    assert report.read_bytes() == before
    failure = subprocess.run(
        command[:2] + ["--k", "AUDIT_SENTINEL_ONLY"], check=False, capture_output=True
    )
    assert (
        failure.returncode == 2
        and b"AUDIT_SENTINEL_ONLY" not in failure.stdout + failure.stderr
    )


@pytest.mark.parametrize(
    "mode", ["valid", "cuda", "device", "gpu-package", "core-drift"]
)
def test_installed_cpu_profile_rejects_cuda_and_core_dependency_drift(
    monkeypatch, mode
):
    from types import SimpleNamespace

    versions = dict(cpu.required_versions())
    for line in (ROOT / "requirements-lock.txt").read_text().splitlines():
        if line and not line.startswith("#") and "sys_platform" not in line:
            name, version = line.split("==")
            versions[name] = version
    if mode == "core-drift":
        versions["pydantic"] = "0.0.0"
    monkeypatch.setattr(cpu.metadata, "version", lambda name: versions[name])
    monkeypatch.setattr(
        cpu.metadata,
        "distributions",
        lambda: [
            SimpleNamespace(
                metadata={
                    "Name": "nvidia-runtime" if mode == "gpu-package" else "fixture"
                }
            )
        ],
    )
    monkeypatch.setitem(
        sys.modules,
        "torch",
        SimpleNamespace(
            version=SimpleNamespace(cuda="12.0" if mode == "cuda" else None),
            cuda=SimpleNamespace(is_available=lambda: mode == "device"),
            __version__="2.13.0+cpu",
        ),
    )
    if mode == "valid":
        cpu.check_installed()
    else:
        with pytest.raises(ValueError):
            cpu.check_installed()
