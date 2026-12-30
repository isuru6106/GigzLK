"""Offline inventory only: no model import, download, consumer or authority grant."""

import argparse
import ast
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PIN = {
    "model_name": "intfloat/multilingual-e5-small",
    "model_revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
    "dimensions": 384,
    "preprocessing_version": "e5-prefix-normalized-v1",
    "max_sequence_length": 512,
    "normalize_embeddings": True,
}
ASSETS = (
    "config.json",
    "modules.json",
    "sentence_bert_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "1_Pooling/config.json",
    "model.safetensors",
)
DEPENDENCIES = ("sentence_transformers", "torch", "numpy", "psycopg", "kafka")


def small_text(path):
    # Bounded reads, including malformed/oversized local evidence. Never echo text.
    with path.open("rb") as stream:
        data = stream.read(65537)
    if len(data) > 65536:
        raise ValueError("OVERSIZED_INPUT")
    return data.decode("utf-8")


def strict_json(path):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("DUPLICATE_KEY")
            result[key] = value
        return result

    return json.loads(small_text(path), object_pairs_hook=pairs)


def evidence(name, passed, code):
    return {"check": name, "status": "PASS" if passed else "BLOCKED", "code": code}


def bindings(path):
    # This file is NON-AUTHORITATIVE inventory, never a provider or approval input.
    if path is None:
        return evidence("bindings", False, "BINDINGS_MISSING")
    value = strict_json(path)
    if not isinstance(value, dict) or set(value) != {"authority", "sources"}:
        raise ValueError("INVALID_BINDING_INVENTORY")
    if any(state not in ("MISSING", "REVOKED", "DECLARED") for state in value.values()):
        raise ValueError("INVALID_BINDING_INVENTORY")
    code = "BINDINGS_UNVERIFIED"
    if "REVOKED" in value.values():
        code = "BINDINGS_REVOKED"
    elif "MISSING" in value.values():
        code = "BINDINGS_MISSING"
    return evidence("bindings", False, code)


def inspect(root, cache, inventory=None, available=importlib.util.find_spec):
    checks = []
    manifest = strict_json(root / "vector-model.json")
    if manifest != PIN or any(type(manifest[k]) is not type(v) for k, v in PIN.items()):
        raise ValueError("MODEL_CONFIG_INVALID")
    checks.append(evidence("pinned_config", True, "PINNED_CONFIG_PRESENT"))
    snapshot = (
        cache
        / "models--intfloat--multilingual-e5-small"
        / "snapshots"
        / PIN["model_revision"]
    )
    assets = all(
        (snapshot / name).is_file() and (snapshot / name).stat().st_size > 0
        for name in ASSETS
    )
    checks.append(
        evidence(
            "cached_asset_inventory",
            assets,
            "ASSET_FILES_PRESENT_NOT_LOAD_VERIFIED"
            if assets
            else "PINNED_ASSETS_MISSING",
        )
    )
    dependencies = all(available(name) is not None for name in DEPENDENCIES)
    checks.append(
        evidence(
            "local_dependencies",
            dependencies,
            "DEPENDENCY_SPECS_PRESENT_NOT_IMPORT_VERIFIED"
            if dependencies
            else "DEPENDENCIES_UNAVAILABLE",
        )
    )
    docker = small_text(root / "Dockerfile")
    lock = small_text(root / "requirements-lock.txt")
    # Conservative textual candidate checks, not Docker execution or image attestation.
    manifest_copy = bool(re.search(r"(?m)^COPY\s+vector-model\.json\s+", docker))
    deps = all(
        re.search(rf"(?mi)^{name}==", lock)
        for name in (
            "sentence-transformers",
            "torch",
            "numpy",
            "psycopg",
            "kafka-python",
        )
    )
    checks.append(
        evidence(
            "packaging_candidate",
            manifest_copy and deps,
            "PACKAGING_CANDIDATE_ONLY"
            if manifest_copy and deps
            else "MODEL_CONSUMER_PACKAGING_GAPS",
        )
    )
    runtime = ast.parse(small_text(root / "app/event_consumers/runtime.py"))
    gates = [
        node.value
        for node in ast.walk(runtime)
        if isinstance(node, ast.Assign)
        and any(
            isinstance(t, ast.Name) and t.id == "DOMAIN_ATTACHMENT_READY"
            for t in node.targets
        )
    ]
    gate_off = (
        len(gates) == 1
        and isinstance(gates[0], ast.Constant)
        and gates[0].value is False
    )
    checks.append(
        evidence(
            "protected_gate",
            gate_off,
            "GATE_OFF" if gate_off else "GATE_INVARIANT_FAILED",
        )
    )
    # Import only stdlib contracts from this checkout, never application startup.
    spec = importlib.util.spec_from_file_location(
        "ml_preflight_contracts", root / "app/event_consumers/contracts.py"
    )
    if spec is None or spec.loader is None:
        raise ValueError("CONTRACTS_UNAVAILABLE")
    contracts = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = contracts
    try:
        spec.loader.exec_module(contracts)
        denied = 0
        for call in (
            contracts.DeniedGate().assert_current,
            lambda: contracts.DeniedAuthority().admit(None),
            lambda: contracts.DeniedSources().resolve(None, None),
        ):
            try:
                call()
            except contracts.Unavailable:
                denied += 1
        checks.append(
            evidence(
                "default_denials",
                denied == 3,
                "DEFAULTS_DENY" if denied == 3 else "DEFAULT_DENIAL_FAILED",
            )
        )
    finally:
        sys.modules.pop(spec.name, None)
    checks.append(bindings(inventory))
    return {
        "schema_version": 1,
        "status": "BLOCKED",
        "live_acceptance": False,
        "consumers_enabled": False,
        "checks": checks,
    }


def blocked(code):
    return {
        "schema_version": 1,
        "status": "BLOCKED",
        "live_acceptance": False,
        "consumers_enabled": False,
        "checks": [evidence("checker", False, code)],
    }


def execute(args, runner=subprocess.run):
    command = [
        sys.executable,
        "-B",
        "-c",
        "import runpy, sys; from pathlib import Path; "
        "module = runpy.run_path(sys.argv[1], run_name='ml_preflight_worker'); "
        "module['worker'](Path(sys.argv[2]), Path(sys.argv[3]) if len(sys.argv) > 3 else None)",
        str(Path(__file__).resolve()),
        str(args.model_cache),
    ]
    if args.binding_inventory:
        command.append(str(args.binding_inventory))
    env = {
        **os.environ,
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    try:
        result = runner(
            command, capture_output=True, timeout=args.timeout, env=env, check=False
        )
        if result.returncode != 0 or len(result.stdout) > 32768:
            return blocked("CHECKER_UNAVAILABLE")
        report = json.loads(result.stdout)
        if report.get("schema_version") != 1 or report.get("status") != "BLOCKED":
            return blocked("CHECKER_UNAVAILABLE")
        return report
    except subprocess.TimeoutExpired:
        # subprocess.run kills and waits for the owned worker. No grandchildren.
        return blocked("CHECKER_DEADLINE")
    except (OSError, ValueError):
        return blocked("CHECKER_UNAVAILABLE")


class SanitizedParser(argparse.ArgumentParser):
    def error(self, message):
        # argparse's default diagnostics echo untrusted values and paths.
        self.exit(2, "INVALID_ARGUMENT\n")


def arguments(argv=None):
    parser = SanitizedParser(
        prog="check-live-attachment-readiness.py",
        description=__doc__,
        allow_abbrev=False,
    )
    default = Path(
        os.environ.get(
            "HF_HUB_CACHE",
            str(
                Path(os.environ.get("HF_HOME", str(Path.home() / ".cache/huggingface")))
                / "hub"
            ),
        )
    )
    parser.add_argument("--model-cache", type=Path, default=default)
    parser.add_argument("--binding-inventory", type=Path)
    parser.add_argument("--timeout", type=float, default=10)
    argv = sys.argv[1:] if argv is None else argv
    if any(arg == "--worker" or arg.startswith("--worker=") for arg in argv):
        parser.error("internal worker is not a CLI option")
    args = parser.parse_args(argv)
    if not 0.1 <= args.timeout <= 30:
        parser.error("timeout must be between 0.1 and 30 seconds")
    for path in (args.model_cache, args.binding_inventory):
        if path is not None and str(path).startswith(("\\\\", "//")):
            parser.error("local filesystem paths required")
    return args


def worker(cache, inventory=None):
    """Internal callable, invoked only by execute's supervised Python process."""
    try:
        report = inspect(ROOT, cache, inventory)
    except Exception:
        report = blocked("CHECKER_UNAVAILABLE")
    print(json.dumps(report, sort_keys=True))


def main():
    args = arguments()
    report = execute(args)
    print(json.dumps(report, sort_keys=True))
    return 2  # This inventory checker can never approve live attachment.


if __name__ == "__main__":
    sys.exit(main())
