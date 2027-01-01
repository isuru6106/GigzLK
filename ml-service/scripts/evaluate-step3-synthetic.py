"""Cache-only E5 / lexical comparison on explicit draft SYNTHETIC-EXTENDED data.

No model download, quality/authority grant, score-floor calibration or live service.
"""

import argparse
import hashlib
import json
import math
import re
import runpy
import subprocess
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
FIXTURE = ROOT / "evaluation/synthetic-extended-multilingual-v1.json"


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError()
        result[key] = value
    return result


def validate(raw):
    if len(raw) > 1048576:
        raise ValueError()
    data = json.loads(raw, object_pairs_hook=unique)
    expected = {
        "schema_version",
        "dataset_id",
        "dataset_label",
        "judgment_status",
        "provenance",
        "languages",
        "candidates",
        "queries",
    }
    if (
        type(data) is not dict
        or set(data) != expected
        or type(data["schema_version"]) is not int
        or data["schema_version"] != 1
        or data["dataset_label"] != "SYNTHETIC-EXTENDED"
        or data["judgment_status"] != "DRAFT_UNREVIEWED"
        or data["dataset_id"] != "synthetic-extended-multilingual-v1"
        or data["languages"] != ["en", "si", "si-Latn"]
        or not isinstance(data["provenance"], str)
        or not 1 <= len(data["provenance"]) <= 2000
    ):
        raise ValueError()
    ids, queries, seen = set(), data["queries"], set()
    if type(data["candidates"]) is not list or not 1 <= len(data["candidates"]) <= 100:
        raise ValueError()
    for row in data["candidates"]:
        if (
            type(row) is not dict
            or set(row) != {"id", "text"}
            or not isinstance(row["id"], str)
            or not re.fullmatch(r"synthetic-[a-z0-9-]{1,80}", row["id"])
            or row["id"] in ids
            or not isinstance(row["text"], str)
            or not 1 <= len(row["text"]) <= 10000
        ):
            raise ValueError()
        ids.add(row["id"])
    if type(queries) is not list or not 1 <= len(queries) <= 100:
        raise ValueError()
    for row in queries:
        if (
            type(row) is not dict
            or set(row) != {"id", "language", "text", "relevance"}
            or not isinstance(row["id"], str)
            or not re.fullmatch(r"synthetic-[a-z0-9-]{1,80}", row["id"])
            or row["id"] in seen
            or row["language"] not in data["languages"]
            or not isinstance(row["text"], str)
            or not 1 <= len(row["text"]) <= 10000
            or type(row["relevance"]) is not dict
            or set(row["relevance"]) != ids
            or any(
                type(g) is not int or not 0 <= g <= 3 for g in row["relevance"].values()
            )
        ):
            raise ValueError()
        seen.add(row["id"])
    if {q["language"] for q in queries} != set(data["languages"]):
        raise ValueError()
    return data


def tokens(text):
    return re.findall(r"[^\W_]+", text.casefold())


def lexical_scores(query, passages, method):
    # Matches the existing evaluator's Unicode token/Jaccard convention.
    q, docs = set(tokens(query)), [Counter(tokens(p)) for p in passages]
    if method == "jaccard":
        return [len(q & set(d)) / len(q | set(d)) if q | set(d) else 0 for d in docs]
    if method != "bm25":
        raise ValueError()
    # Frozen baseline, no corpus-specific tuning. Unique query terms; no stemming,
    # stopwords, transliteration or language-specific segmentation is invented.
    count, avg = len(docs), sum(sum(d.values()) for d in docs) / len(docs)
    scores = []
    for doc in docs:
        score = 0.0
        for word in q:
            frequency = sum(word in d for d in docs)
            idf = math.log(1 + (count - frequency + 0.5) / (frequency + 0.5))
            tf = doc[word]
            score += (
                idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * sum(doc.values()) / avg))
                if avg
                else 0
            )
        scores.append(score)
    return scores


def rank(ids, scores, k):
    if len(ids) != len(scores) or any(not math.isfinite(float(s)) for s in scores):
        raise ValueError()
    return sorted(ids, key=lambda name: (-float(scores[ids.index(name)]), name))[:k]


def vectors(rows, count):
    result = [[float(v) for v in row] for row in rows]
    if len(result) != count or any(
        len(row) != 384
        or any(not math.isfinite(v) for v in row)
        or abs(math.sqrt(sum(v * v for v in row)) - 1) > 1e-4
        for row in result
    ):
        raise ValueError()
    return result


def prepare(data, *, k, encoder):
    if type(k) is not int or not 1 <= k <= 100:
        raise ValueError()
    passages = [p["text"] for p in data["candidates"]]
    ids = [p["id"] for p in data["candidates"]]
    pv = vectors(encoder.encode(["passage: " + p for p in passages]), len(passages))
    qv = vectors(
        encoder.encode(["query: " + q["text"] for q in data["queries"]]),
        len(data["queries"]),
    )
    rankings = {method: {} for method in ("e5", "jaccard", "bm25")}
    for index, query in enumerate(data["queries"]):
        rankings["e5"][query["id"]] = rank(
            ids, [sum(a * b for a, b in zip(p, qv[index], strict=True)) for p in pv], k
        )
        for method in ("jaccard", "bm25"):
            rankings[method][query["id"]] = rank(
                ids, lexical_scores(query["text"], passages, method), k
            )
    metric_input = {
        "schema_version": 1,
        "split": "synthetic-development",
        "judgment_status": "DRAFT_UNREVIEWED",
        "dataset_label": "SYNTHETIC-EXTENDED",
        "languages": data["languages"],
        "queries": [
            {key: q[key] for key in ("id", "language", "relevance")}
            for q in data["queries"]
        ],
    }
    return metric_input, rankings


def run(output, *, fixture=FIXTURE, k=3):
    raw = fixture.read_bytes()
    data = validate(raw)
    # New directory only: no overwrite or silent report replacement.
    output.mkdir()
    benchmark = runpy.run_path(str(ROOT / "scripts/benchmark-vector-latency.py"))
    config, model_hash = benchmark["manifest"]()
    if config["model_revision"] != REVISION or config["dimensions"] != 384:
        raise ValueError()
    encoder, threads = benchmark["load_encoder"](
        config, SimpleNamespace(dry_run=False, threads=1, batch_size=8)
    )
    metric_input, rankings = prepare(data, k=k, encoder=encoder)
    metric_bytes = (
        json.dumps(metric_input, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    ).encode()
    (output / "metric-input.json").write_bytes(metric_bytes)
    summary = {
        "schema_version": 1,
        "evidence": "SYNTHETIC-EXTENDED",
        "judgment_status": "DRAFT_UNREVIEWED",
        "fixture_sha256": hashlib.sha256(raw).hexdigest(),
        "model_config_sha256": model_hash,
        "model_revision": REVISION,
        "k": k,
        "candidate_count": len(data["candidates"]),
        "query_count": len(data["queries"]),
        "torch_threads": threads,
        "representative_quality_accepted": False,
        "domain_attachment_ready": False,
        "policy": "ALL_TOP_K_NO_CALIBRATED_SCORE_FLOOR",
        "preprocessing": {
            "query_prefix": "query: ",
            "passage_prefix": "passage: ",
            "dimensions": 384,
            "normalized": True,
        },
        "lexical_baselines": {
            "tokenizer": "casefolded Unicode word/number tokens",
            "jaccard": "unique-token-set-overlap",
            "bm25": {
                "k1": 1.2,
                "b": 0.75,
                "query_terms": "unique",
                "stemming": False,
                "stopword_removal": False,
            },
        },
        "methods": {},
    }
    for method, values in rankings.items():
        source = {
            "dataset_sha256": hashlib.sha256(metric_bytes).hexdigest(),
            "model_config_sha256": model_hash,
            "rankings": values,
        }
        ranks_file, report_file = (
            output / f"{method}-rankings.json",
            output / f"{method}-metrics.json",
        )
        ranks_file.write_text(
            json.dumps(source, sort_keys=True, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        # Execute the existing metric CLI in its explicit synthetic mode. No fake
        # independent-review status is ever supplied to get through its checks.
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts/evaluate-heldout-rankings.py"),
                "--dataset",
                str(output / "metric-input.json"),
                "--rankings",
                str(ranks_file),
                "--k",
                str(k),
                "--allow-synthetic",
                "--output",
                str(report_file),
            ],
            check=True,
            capture_output=True,
            timeout=15,
        )
        summary["methods"][method] = json.loads(report_file.read_text())
    (output / "summary.json").write_text(
        json.dumps(summary, sort_keys=True, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return summary


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        run(args.output_dir)
        print("SYNTHETIC_EXTENDED_METRICS_WRITTEN_NOT_ACCEPTANCE")
        return 0
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        RuntimeError,
        ImportError,
        AttributeError,
        AssertionError,
        subprocess.SubprocessError,
    ):
        print("SYNTHETIC_EVALUATION_UNAVAILABLE", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
