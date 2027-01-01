"""Synthetic ZIP/cache integrity fixtures; not installable wheels or model proof."""

import hashlib
import json
import runpy
import socket
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
check = runpy.run_path(str(ROOT / "scripts/verify-offline-artifacts.py"))
policy = runpy.run_path(str(ROOT / "scripts/validate-cpu-wheelhouse.py"))


def save(path, value):
    path.write_text(json.dumps(value, sort_keys=True), encoding="utf-8", newline="\n")


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    def forbidden(*_a, **_k):
        pytest.fail("Offline artifact verification must not use network")

    monkeypatch.setattr(socket.socket, "connect", forbidden)


@pytest.fixture
def wheels(tmp_path):
    directory = tmp_path / "wheels"
    directory.mkdir()
    rows = []
    for name, version in sorted(policy["required_versions"]().items()):
        filename = name.replace("-", "_") + "-" + version + "-py3-none-any.whl"
        p = directory / filename
        with zipfile.ZipFile(p, "w") as archive:
            archive.writestr(
                name + ".dist-info/METADATA",
                "Name: " + name + "\nVersion: " + version + "\n",
            )
        sha = hashlib.sha256(p.read_bytes()).hexdigest()
        url = (
            "https://download.pytorch.org/whl/cpu/"
            if name == "torch"
            else "https://files.pythonhosted.org/packages/"
        ) + filename
        if name == "torch":
            url += "#sha256=" + sha
        rows.append(
            {
                "filename": filename,
                "name": name,
                "version": version,
                "sha256": sha,
                "bytes": p.stat().st_size,
                "source_url": url,
            }
        )
    lock = directory / "requirements-cpu.lock"
    lock.write_text(
        "".join(
            r["name"] + "==" + r["version"] + " --hash=sha256:" + r["sha256"] + "\n"
            for r in rows
        ),
        encoding="utf-8",
        newline="\n",
    )
    m = {
        "schema_version": 1,
        "platform": "linux/amd64",
        "python": "3.13.18",
        "abi": "cp313",
        "wheel_count": len(rows),
        "total_bytes": sum(r["bytes"] for r in rows),
        "lock_sha256": hashlib.sha256(lock.read_bytes()).hexdigest(),
        "upstream_hashes_verified": True,
        "wheels": rows,
    }
    manifest = tmp_path / "wheels.json"
    save(manifest, m)
    return directory, lock, manifest, m


def test_wheel_integrity_valid_synthetic_fixture(wheels):
    directory, lock, manifest, m = wheels
    report = check["verify_wheels"](directory, lock, manifest)
    assert report["wheel_count"] == len(m["wheels"])


@pytest.mark.parametrize(
    "mode",
    [
        "tampered",
        "extra-file",
        "bad-source",
        "wrong-abi",
        "wrong-size",
        "duplicate",
        "hash-swapped",
    ],
)
def test_rejects_drift_or_unapproved_artifacts(wheels, mode):
    directory, lock, manifest, m = wheels
    if mode == "tampered":
        (directory / m["wheels"][0]["filename"]).write_bytes(b"CORRUPTED")
    elif mode == "extra-file":
        (directory / "AUDIT_SENTINEL.env").write_text("fixture-only")
    elif mode == "bad-source":
        m["wheels"][0]["source_url"] = (
            "https://unapproved.invalid/" + m["wheels"][0]["filename"]
        )
    elif mode == "wrong-abi":
        m["abi"] = "cp312"
    elif mode == "wrong-size":
        m["wheels"][0]["bytes"] = True
    elif mode == "duplicate":
        m["wheels"].append(m["wheels"][0])
    else:
        raw = lock.read_text()
        a, b = m["wheels"][0]["sha256"], m["wheels"][1]["sha256"]
        raw = raw.replace(a, "PLACEHOLDER").replace(b, a).replace("PLACEHOLDER", b)
        lock.write_text(raw, encoding="utf-8", newline="\n")
        m["lock_sha256"] = hashlib.sha256(lock.read_bytes()).hexdigest()
    save(manifest, m)
    with pytest.raises(ValueError):
        check["verify_wheels"](directory, lock, manifest)


@pytest.fixture
def cache(tmp_path):
    cache = tmp_path / "cache"
    snapshot = (
        cache
        / "hub/models--intfloat--multilingual-e5-small/snapshots"
        / check["REVISION"]
    )
    rows = []
    for name in sorted(check["ASSETS"]):
        p = snapshot / name
        p.parent.mkdir(parents=True, exist_ok=True)
        payload = ("Synthetic, not model bytes: " + name).encode()
        p.write_bytes(payload)
        sha = hashlib.sha256(payload).hexdigest()
        rows.append(
            {
                "path": name,
                "bytes": len(payload),
                "sha256": sha,
                "upstream_git_blob": hashlib.sha1(
                    f"blob {len(payload)}\0".encode() + payload
                ).hexdigest(),
                "upstream_lfs_sha256": sha if name == "model.safetensors" else None,
            }
        )
    m = {
        "schema_version": 1,
        "model": check["MODEL"],
        "revision": check["REVISION"],
        "source": f"https://huggingface.co/api/models/{check['MODEL']}/revision/{check['REVISION']}?blobs=true",
        "assets": rows,
    }
    manifest = tmp_path / "assets.json"
    save(manifest, m)
    return cache, snapshot, manifest, m


def test_model_integrity_does_not_claim_model_load(cache):
    root, _, manifest, _ = cache
    report = check["verify_model"](root, manifest)
    assert report["model_files"] == 9 and report["model_revision"] == check["REVISION"]


@pytest.mark.parametrize(
    "mode", ["missing", "corrupt", "wrong-revision", "traversal", "false-provenance"]
)
def test_model_failures_deny(cache, mode):
    root, snapshot, manifest, m = cache
    if mode == "missing":
        (snapshot / "model.safetensors").unlink()
    elif mode == "corrupt":
        (snapshot / "model.safetensors").write_bytes(b"bad")
    elif mode == "wrong-revision":
        m["revision"] = "0" * 40
    elif mode == "traversal":
        m["assets"][0]["path"] = "../AUDIT_SENTINEL"
    else:
        m["assets"][0]["upstream_git_blob"] = "0" * 40
    save(manifest, m)
    with pytest.raises((ValueError, OSError)):
        check["verify_model"](root, manifest)


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["--unknown", "AUDIT_SENTINEL"],
        ["--model-cache", "AUDIT_SENTINEL"],
        ["--wheelhouse", "AUDIT_SENTINEL"],
        ["--model-manifest", "AUDIT_SENTINEL"],
    ],
)
def test_cli_errors_are_fixed_and_sanitized(argv, capsys):
    try:
        result = check["main"](argv)
    except SystemExit as e:
        result = e.code
    assert result == 2
    captured = capsys.readouterr()
    assert captured.out == "" and captured.err == "ARTIFACT_CHECK_FAILED\n"


def test_captured_text_lock_matches_pinned_policy_and_manifest():
    evidence = ROOT / "evaluation/evidence"
    lock = evidence / "cpu-linux-amd64-v1.lock"
    m = json.loads((evidence / "cpu-linux-amd64-v1.json").read_text())
    assert hashlib.sha256(lock.read_bytes()).hexdigest() == m["lock_sha256"]
    assert len(policy["validate_lock"](lock.read_text())) == m["wheel_count"] == 56
    assert m["total_bytes"] == sum(r["bytes"] for r in m["wheels"])
    assert not list(evidence.glob("*.whl")) and all(
        p.stat().st_size < 262144 for p in evidence.iterdir()
    )


def test_model_proof_rejects_unknown_arguments_without_echo(monkeypatch, capsys):
    import sys

    proof = runpy.run_path(str(ROOT / "scripts/prove-offline-cpu-model.py"))
    monkeypatch.setattr(sys, "argv", ["proof", "AUDIT_SENTINEL"])
    assert proof["main"]() == 2
    output = capsys.readouterr()
    assert output.out == "" and output.err == "INVALID_ARGUMENT\n"


def test_model_proof_rejects_unapproved_host_without_model_load(monkeypatch, capsys):
    import os
    import sys

    proof = runpy.run_path(str(ROOT / "scripts/prove-offline-cpu-model.py"))
    monkeypatch.setattr(sys, "argv", ["proof"])
    monkeypatch.setattr(os, "getuid", lambda: 0, raising=False)
    assert proof["main"]() == 2
    output = capsys.readouterr()
    assert output.out == "" and output.err == "MODEL_PROOF_FAILED\n"


def test_embedded_prefix_probe_is_valid_python():
    import ast
    from textwrap import dedent

    tree = ast.parse((ROOT / "scripts/prove-offline-cpu-model.py").read_text())
    probe = next(
        n
        for n in ast.walk(tree)
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "code" for t in n.targets)
    )
    code = dedent(ast.literal_eval(probe.value.args[0]))
    compile(code, "<synthetic-prefix-probe>", "exec")
    assert "'query: synthetic packaging check'" in code
    assert "'passage: synthetic packaging check'" in code
