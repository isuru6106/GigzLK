"""Cache-only synthetic calibration and owned-process latency evidence, not acceptance."""

import argparse
import hashlib
import json
import math
import platform
import runpy
import sys
from pathlib import Path
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def calibrate(queries, scores):
    """Development fixture only: expose infeasible single-floor separation honestly."""
    negative_peak = max(
        max(scores[q["id"]].values())
        for q in queries
        if not any(g >= 2 for g in q["relevance"].values())
    )
    positive_min = min(
        max(scores[q["id"]][key] for key, grade in q["relevance"].items() if grade >= 2)
        for q in queries
        if any(g >= 2 for g in q["relevance"].values())
    )
    separated = negative_peak < positive_min
    threshold = (
        (negative_peak + positive_min) / 2
        if separated
        else math.nextafter(negative_peak, math.inf)
    )
    return {
        "threshold": max(threshold, 1e-12),
        "separation": "SYNTHETIC_SEPARABLE"
        if separated
        else "INFEASIBLE_ON_THIS_FIXTURE",
        "no_match_max_score": negative_peak,
        "positive_best_relevant_min_score": positive_min,
        "production_approved": False,
    }


def timed(operation):
    start = perf_counter()
    value = operation()
    return value, (perf_counter() - start) * 1000


def run(output, *, samples=100, cold_samples=3):
    from app.abstention import SimilarityPolicy
    from app.event_consumers.contracts import Snapshot, SourceKey, canonical
    from app.event_consumers.inference import IsolatedProcessor
    from app.event_consumers.prewarmed import PersistentProcessor
    from app.retrieval_evaluation import rank_retrieval_scores

    if (
        type(samples) is not int
        or not 10 <= samples <= 1000
        or type(cold_samples) is not int
        or not 1 <= cold_samples <= 5
    ):
        raise ValueError()
    output.mkdir(exist_ok=False)
    step3 = runpy.run_path(str(ROOT / "scripts/evaluate-step3-synthetic.py"))
    metric = runpy.run_path(str(ROOT / "scripts/evaluate-heldout-rankings.py"))
    summary = runpy.run_path(str(ROOT / "scripts/benchmark-vector-latency.py"))[
        "summarize"
    ]
    raw = (ROOT / "evaluation/synthetic-extended-multilingual-v1.json").read_bytes()
    data = step3["validate"](raw)
    model = json.loads((ROOT / "vector-model.json").read_text())
    source = SourceKey(
        "marketplace",
        "job",
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
    )
    snapshot = Snapshot(
        source,
        1,
        "synthetic-policy-v1",
        "VISIBLE",
        canonical({"text": "Synthetic event catering work"}),
    )
    old = IsolatedProcessor(mode="e5", timeout_ms=30000, max_workers=1)
    cold = []
    try:
        for _ in range(cold_samples):
            _, elapsed = timed(lambda: old.process(snapshot, "embedding"))
            cold.append(elapsed)
    finally:
        old.close()
    worker = PersistentProcessor(
        mode="e5", startup_timeout_ms=30000, timeout_ms=1000, max_workers=1
    )
    try:
        _, startup = timed(worker.warm)
        warm = [
            timed(lambda: worker.process(snapshot, "embedding"))[1]
            for _ in range(samples)
        ]
        query_text = "query: " + data["queries"][0]["text"]
        query_warm = [
            timed(lambda: worker.encode([query_text]))[1] for _ in range(samples)
        ]
        passages = worker.encode(["passage: " + c["text"] for c in data["candidates"]])
        queries = worker.encode(["query: " + q["text"] for q in data["queries"]])
        state = worker.readiness()
    finally:
        worker.close()
    dataset = {
        "schema_version": 1,
        "split": "synthetic-development",
        "judgment_status": "DRAFT_UNREVIEWED",
        "dataset_label": "SYNTHETIC-EXTENDED",
        "languages": data["languages"],
        "queries": [
            {k: q[k] for k in ("id", "language", "relevance")} for q in data["queries"]
        ],
    }
    dataset_raw = json.dumps(dataset).encode()
    methods = {}
    for method in ("e5", "jaccard", "bm25"):
        scores = {}
        for i, q in enumerate(data["queries"]):
            values = (
                [
                    sum(a * b for a, b in zip(queries[i], p, strict=True))
                    for p in passages
                ]
                if method == "e5"
                else step3["lexical_scores"](
                    q["text"], [c["text"] for c in data["candidates"]], method
                )
            )
            scores[q["id"]] = {
                c["id"]: value
                for c, value in zip(data["candidates"], values, strict=True)
            }
        draft = calibrate(data["queries"], scores)
        policy = SimilarityPolicy({method: draft["threshold"]})
        rankings = {
            "before": {
                qid: rank_retrieval_scores(row)[:3] for qid, row in scores.items()
            },
            "after": {
                qid: policy.select(method, row)["ranked_ids"]
                for qid, row in scores.items()
            },
        }
        reports = {}
        for stage, rows in rankings.items():
            payload = {
                "dataset_sha256": hashlib.sha256(dataset_raw).hexdigest(),
                "model_config_sha256": hashlib.sha256(
                    (ROOT / "vector-model.json").read_bytes()
                ).hexdigest(),
                "rankings": rows,
            }
            reports[stage] = metric["evaluate"](
                dataset_raw, json.dumps(payload).encode(), allow_synthetic=True
            )
        methods[method] = {"calibration": draft, "metrics": reports}
    report = {
        "schema_version": 1,
        "evidence": "SYNTHETIC_CALIBRATED_NOT_ACCEPTANCE",
        "fixture_sha256": hashlib.sha256(raw).hexdigest(),
        "model_revision": model["model_revision"],
        "python": platform.python_version(),
        "platform": platform.machine(),
        "old_cold_per_request": summary(cold),
        "persistent_startup_ms": startup,
        "persistent_warm_embedding": summary(warm),
        "persistent_warm_query": summary(query_warm),
        "worker_state": state,
        "methods": methods,
        "domain_attachment_ready": False,
        "representative_quality_accepted": False,
    }
    (output / "summary.json").write_text(
        json.dumps(report, indent=2, allow_nan=False) + "\n"
    )
    return report


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--samples", type=int, default=100)
    parser.add_argument("--cold-samples", type=int, default=3)
    args = parser.parse_args(argv)
    try:
        run(args.output, samples=args.samples, cold_samples=args.cold_samples)
    except (OSError, ValueError, TypeError, KeyError, RuntimeError):
        print("STEP3B_VERIFICATION_FAILED", file=sys.stderr)
        return 2
    print("SYNTHETIC_STEP3B_EVIDENCE_WRITTEN_NOT_ACCEPTANCE")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
