"""In-container offline packaging/fixture check; no authority or quality acceptance."""

import hashlib
import importlib.util
import json
import os
import runpy
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def check_default_attachment_denial():
    from app.event_consumers import runtime
    from app.event_consumers.contracts import Unavailable

    original = runtime.DOMAIN_ATTACHMENT_READY
    assert type(original) is bool
    try:
        for value in (original, False):
            runtime.DOMAIN_ATTACHMENT_READY = value
            try:
                runtime.start()
            except Unavailable:
                pass
            else:
                raise AssertionError("UNCONFIGURED_START_ACCEPTED")
    finally:
        runtime.DOMAIN_ATTACHMENT_READY = original
    return {
        "domain_attachment_ready": original,
        "normal_start_denied": True,
        "rollback_start_denied": True,
        "activation_approved": False,
    }


def check():
    assert os.getuid() == 10001 and os.getgid() == 10001
    assert importlib.util.find_spec("pip") is None
    assert not list(ROOT.rglob(".env*"))
    assert not (ROOT / "tests").exists() and not (ROOT / "consumer_checks").exists()
    assert not os.access(ROOT, os.W_OK)
    manifest = json.loads((ROOT / "vector-model.json").read_text())
    assert manifest == {
        "model_name": "intfloat/multilingual-e5-small",
        "dimensions": 384,
        "preprocessing_version": "e5-prefix-normalized-v1",
        "max_sequence_length": 512,
        "normalize_embeddings": True,
        "model_revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
    }
    assert (
        os.environ["HF_HUB_OFFLINE"] == "1"
        and os.environ["TRANSFORMERS_OFFLINE"] == "1"
    )
    attachment_state = check_default_attachment_denial()
    # Actual metric helper, with isolated synthetic judgments only. No dataset/
    # weights/DB/broker loaded and no held-out quality score is claimed.
    from app.retrieval_evaluation import evaluate_ranking

    result = evaluate_ranking(["fixture-a"], {"fixture-a": 3, "fixture-b": 0}, k=1)
    assert result["precision_at_k"] == 1.0
    assert result["recall_at_k"] == 1.0
    benchmark = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts/benchmark-vector-latency.py"),
            "--dry-run",
            "--iterations",
            "2",
            "--warmup",
            "0",
        ],
        capture_output=True,
        timeout=15,
        check=True,
        text=True,
    )
    report = json.loads(benchmark.stdout)
    assert report["mode"] == "synthetic_encoder_only"
    assert (ROOT / "scripts/evaluate-vector-retrieval.py").is_file()
    runner = runpy.run_path(str(ROOT / "scripts/evaluate-heldout-rankings.py"))
    dataset = json.dumps(
        {
            "schema_version": 1,
            "split": "heldout",
            "judgment_status": "INDEPENDENTLY_REVIEWED",
            "languages": ["en"],
            "queries": [
                {"id": "fixture-query", "language": "en", "relevance": {"fixture-a": 3}}
            ],
        }
    ).encode()
    ranking = json.dumps(
        {
            "dataset_sha256": hashlib.sha256(dataset).hexdigest(),
            "model_config_sha256": hashlib.sha256(
                (ROOT / "vector-model.json").read_bytes()
            ).hexdigest(),
            "rankings": {"fixture-query": ["fixture-a"]},
        }
    ).encode()
    evaluation = runner["evaluate"](dataset, ranking, 1)
    assert (
        evaluation["query_count"] == 1
        and evaluation["representative_quality_accepted"] is False
    )
    print(
        json.dumps(
            {
                "status": "PASS",
                "evidence": "SYNTHETIC_PACKAGING_ONLY",
                "uid": os.getuid(),
                "python": sys.version.split()[0],
                "model_config_sha256": hashlib.sha256(
                    (ROOT / "vector-model.json").read_bytes()
                ).hexdigest(),
                **attachment_state,
                "representative_quality_accepted": False,
            }
        )
    )


if __name__ == "__main__":
    try:
        check()
    except Exception:  # noqa: BLE001 - CLI boundary emits only a fixed sanitized code
        print("CONTAINER_CHECK_FAILED", file=sys.stderr)
        raise SystemExit(1) from None
