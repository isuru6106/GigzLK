"""Offline CPU timing only: no serving, database access or quality acceptance."""

import argparse
import hashlib
import importlib.metadata
import json
import math
import os
import platform
import random
import re
import sys
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
QUERY = "Part-time work serving customers in a cafe."
PASSAGES = (
    "Cafe assistant preparing drinks and serving customers.",
    "Python developer cleaning CSV files and writing scripts.",
    "Event assistant welcoming guests and organizing supplies.",
)


def percentile(values, quantile):
    """Linear interpolation at (n-1)*q; a singleton returns itself."""
    if not values or not 0 <= quantile <= 1:
        raise ValueError("Invalid percentile input")
    ordered = sorted(values)
    if any(not math.isfinite(v) or v < 0 for v in ordered):
        raise ValueError("Invalid latency sample")
    index = (len(ordered) - 1) * quantile
    lower = math.floor(index)
    upper = math.ceil(index)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (index - lower)


def summarize(values):
    return {
        "samples": len(values),
        "min_ms": min(values),
        "max_ms": max(values),
        "p50_ms": percentile(values, 0.50),
        "p95_ms": percentile(values, 0.95),
        "p99_ms": percentile(values, 0.99),
    }


def bounded_int(low, high):
    def parse(value):
        try:
            number = int(value)
        except ValueError as error:
            raise argparse.ArgumentTypeError("Expected an integer") from error
        if not low <= number <= high:
            raise argparse.ArgumentTypeError(f"Expected {low}..{high}")
        return number
    return parse


def score_sizes(value):
    try:
        result = [bounded_int(1, 10000)(v) for v in value.split(",")]
    except argparse.ArgumentTypeError as error:
        raise argparse.ArgumentTypeError("Invalid scoring sizes") from error
    if len(result) > 5 or len(set(result)) != len(result):
        raise argparse.ArgumentTypeError("Use up to five distinct scoring sizes")
    return result


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--iterations", type=bounded_int(1, 10000), default=20)
    parser.add_argument("--warmup", type=bounded_int(0, 1000), default=3)
    parser.add_argument("--batch-size", type=bounded_int(1, 64), default=8)
    parser.add_argument("--score-sizes", type=score_sizes, default=[])
    parser.add_argument("--seed", type=bounded_int(0, 2147483647), default=0)
    parser.add_argument("--threads", type=bounded_int(1, 128))
    parser.add_argument("--output", type=Path)
    return parser.parse_args(argv)


def manifest():
    raw = (ROOT / "vector-model.json").read_bytes()
    config = json.loads(raw)
    expected = {
        "model_name": "intfloat/multilingual-e5-small",
        "dimensions": 384,
        "preprocessing_version": "e5-prefix-normalized-v1",
        "max_sequence_length": 512,
        "normalize_embeddings": True,
    }
    if any(config.get(k) != v for k, v in expected.items()) or not re.fullmatch(
        r"[0-9a-f]{40}", str(config.get("model_revision", ""))
    ):
        raise ValueError("Unexpected pinned model configuration")
    return config, hashlib.sha256(raw).hexdigest()


def memory():
    try:
        import psutil
        return {"source": "psutil_current_rss", "bytes": psutil.Process().memory_info().rss}
    except Exception:
        try:
            import resource
            peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            return {"source": "resource_peak_rss", "bytes": int(peak * (1 if sys.platform == "darwin" else 1024))}
        except Exception:
            return {"source": "unavailable", "bytes": None}


class SyntheticEncoder:
    """Deterministic normalized fixtures; NOT E5 or representative data."""

    def encode(self, texts):
        rows = []
        for text in texts:
            rng = random.Random(int.from_bytes(hashlib.sha256(text.encode()).digest(), "big"))
            row = [rng.uniform(-1, 1) for _ in range(384)]
            norm = math.sqrt(sum(v * v for v in row))
            rows.append([v / norm for v in row])
        return rows


def load_encoder(config, args):
    if args.dry_run:
        return SyntheticEncoder(), None
    # Enforce cache-only execution before importing the model libraries.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import torch
    from sentence_transformers import SentenceTransformer
    if args.threads:
        torch.set_num_threads(args.threads)
    model = SentenceTransformer(
        config["model_name"], revision=config["model_revision"], device="cpu",
        trust_remote_code=False, token=False, local_files_only=True,
        model_kwargs={"use_safetensors": True},
    )
    model.max_seq_length = config["max_sequence_length"]

    class Encoder:
        def encode(self, texts):
            # Same explicit E5 prefixes/empty prompt/normalization as the existing
            # evaluate-vector-retrieval.py offline evaluator.
            return model.encode(
                texts, prompt="", normalize_embeddings=True,
                convert_to_numpy=True, show_progress_bar=False,
                batch_size=args.batch_size,
            )

    return Encoder(), torch.get_num_threads()


def run(args, loader=load_encoder, clock=time.perf_counter_ns, rss=memory):
    config, digest = manifest()
    before = rss()
    start = clock()
    encoder, threads = loader(config, args)
    query_text = ["query: " + QUERY]
    query = encoder.encode(query_text)[0]
    cold_ms = (clock() - start) / 1e6
    initialized = rss()
    passages = ["passage: " + PASSAGES[i % len(PASSAGES)] for i in range(args.batch_size)]
    for _ in range(args.warmup):
        encoder.encode(query_text)
        encoder.encode(passages)

    def measure(work):
        samples = []
        for _ in range(args.iterations):
            begin = clock()
            work()
            samples.append((clock() - begin) / 1e6)
        return summarize(samples)

    timings = {
        "query_encode": measure(lambda: encoder.encode(query_text)),
        "passage_batch_encode": measure(lambda: encoder.encode(passages)),
    }
    scoring = []
    for count in args.score_sizes:
        # Matrix construction/normalization is outside the timed scoring region.
        if args.dry_run:
            rng = random.Random(args.seed)
            matrix = []
            for _ in range(count):
                row = [rng.uniform(-1, 1) for _ in range(384)]
                norm = math.sqrt(sum(v * v for v in row))
                matrix.append([v / norm for v in row])
            def score():
                return [sum(a * b for a, b in zip(row, query, strict=True)) for row in matrix]
            implementation = "stdlib_python_float"
        else:
            import numpy as np
            matrix = np.random.default_rng(args.seed).standard_normal((count, 384)).astype(np.float32)
            matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
            query = np.asarray(query, dtype=np.float32)
            def score():
                return matrix @ query
            implementation = "numpy_float32"
        for _ in range(args.warmup):
            score()
        scoring.append({"rows": count, "implementation": implementation, **measure(score)})
    after = rss()
    delta = None if before["bytes"] is None or after["source"] != before["source"] else after["bytes"] - before["bytes"]
    versions = {}
    for package in ["numpy", "torch", "sentence-transformers", "transformers", "psutil"]:
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            versions[package] = None
    return {
        "schema_version": 1,
        "mode": "synthetic_encoder_only" if args.dry_run else "cached_e5_cpu",
        "model": config, "model_config_sha256": digest,
        "fixture_sha256": hashlib.sha256(json.dumps([QUERY, PASSAGES]).encode()).hexdigest(),
        "settings": {k: getattr(args, k) for k in ["iterations", "warmup", "batch_size", "score_sizes", "seed", "threads"]},
        "environment": {"python": platform.python_version(), "platform": sys.platform,
                        "machine": platform.machine(), "cpu_count": os.cpu_count(),
                        "thread_env": {k: os.environ.get(k) for k in ["OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"]},
                        "torch_num_threads": threads, "packages": versions},
        "cold_initialization_ms": cold_ms, "warm": timings, "scoring": scoring,
        "memory": {"before": before, "after_initialization": initialized, "after": after,
                   "delta_bytes": delta},
        "limitations": [
            "Hardware-specific offline baseline, not production SLO or quality acceptance.",
            "Initialization is cold only within this process; OS/filesystem cache may be warm.",
            "Synthetic encoder timings are not model inference timings.",
            "Scoring excludes matrix setup, pgvector, network, database and serving costs.",
            "resource reports peak RSS; psutil reports current RSS. Delta is not model-only allocation.",
            "No representative data or ranking quality was evaluated; runtime gates unchanged.",
        ],
    }


def main(argv=None):
    args = arguments(argv)
    try:
        report = run(args)
        encoded = json.dumps(report, indent=2, allow_nan=False) + "\n"
        if args.output:
            # New files only; never overwrite an existing benchmark/report.
            with args.output.open("x", encoding="utf-8") as output:
                output.write(encoded)
        print(encoded, end="")
        print(f"{report['mode']}: initialization {report['cold_initialization_ms']:.3f} ms; "
              f"query p95 {report['warm']['query_encode']['p95_ms']:.3f} ms; "
              f"batch p95 {report['warm']['passage_batch_encode']['p95_ms']:.3f} ms. "
              "Not production SLOs or quality acceptance.", file=sys.stderr)
        return 0
    except Exception:
        # Avoid emitting cache paths, user identifiers or raw provider exceptions.
        print("BENCHMARK_UNAVAILABLE: check local dependencies, cached weights and output path.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
