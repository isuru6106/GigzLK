"""Offline metric wiring for declared held-out rankings; no model/approval grant."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def exact(value, fields):
    if not isinstance(value, dict) or set(value) != set(fields):
        raise ValueError()


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError()
        result[key] = value
    return result


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def external_labels(data, labels, dataset_hash):
    """Strict separate anonymized query/independent-grade files, not approval."""
    exact(data, ["schema_version", "split", "languages", "queries"])
    exact(labels, ["schema_version", "judgment_status", "dataset_sha256", "labels"])
    if (
        type(data["schema_version"]) is not int
        or data["schema_version"] != 1
        or data["split"] != "heldout"
        or type(labels["schema_version"]) is not int
        or labels["schema_version"] != 1
        or labels["judgment_status"] != "INDEPENDENTLY_REVIEWED"
        or labels["dataset_sha256"] != dataset_hash
        or type(labels["labels"]) is not dict
        or type(data["queries"]) is not list
    ):
        raise ValueError()
    queries, seen = [], set()
    for query in data["queries"]:
        exact(query, ["id", "language"])
        name = query["id"]
        if not isinstance(name, str) or name in seen or name not in labels["labels"]:
            raise ValueError()
        seen.add(name)
        queries.append({**query, "relevance": labels["labels"][name]})
    if set(labels["labels"]) != seen:
        raise ValueError()
    return {**data, "judgment_status": labels["judgment_status"], "queries": queries}


def abstention_counts(values, total):
    negatives = values["no_match_queries"]
    false_results = values["no_match_with_results"]
    true_abstentions = negatives - false_results
    all_abstentions = true_abstentions + values["match_without_results"]
    positives = total - negatives
    return {
        "abstention_precision": true_abstentions / all_abstentions
        if all_abstentions
        else None,
        "abstention_recall": true_abstentions / negatives if negatives else None,
        "no_match_false_positive_rate": false_results / negatives
        if negatives
        else None,
        "positive_query_abstention_rate": values["match_without_results"] / positives
        if positives
        else None,
        "true_no_match_abstentions": true_abstentions,
        "all_abstentions": all_abstentions,
    }


def evaluate(
    dataset_bytes, rankings_bytes, k=3, *, allow_synthetic=False, labels_bytes=None
):
    from app.retrieval_evaluation import evaluate_ranking

    if (
        type(k) is not int
        or not 1 <= k <= 100
        or max(len(dataset_bytes), len(rankings_bytes)) > 1048576
    ):
        raise ValueError()
    data = json.loads(dataset_bytes.decode("utf-8-sig"), object_pairs_hook=unique)
    rankings = json.loads(rankings_bytes.decode("utf-8-sig"), object_pairs_hook=unique)
    labels_hash = None
    if labels_bytes is not None:
        if type(labels_bytes) is not bytes or len(labels_bytes) > 1048576:
            raise ValueError()
        labels = json.loads(labels_bytes.decode("utf-8-sig"), object_pairs_hook=unique)
        labels_hash = digest(labels_bytes)
        data = external_labels(data, labels, digest(dataset_bytes))
    if type(allow_synthetic) is not bool or not isinstance(data, dict):
        raise ValueError()
    synthetic = (
        allow_synthetic is True
        and data.get("split") == "synthetic-development"
        and data.get("judgment_status") == "DRAFT_UNREVIEWED"
        and data.get("dataset_label") == "SYNTHETIC-EXTENDED"
    )
    fields = ["schema_version", "split", "judgment_status", "languages", "queries"]
    exact(data, fields + (["dataset_label"] if synthetic else []))
    if (
        type(data["schema_version"]) is not int
        or data["schema_version"] != 1
        or (
            not synthetic
            and (
                data["split"] != "heldout"
                or data["judgment_status"] != "INDEPENDENTLY_REVIEWED"
            )
        )
    ):
        raise ValueError()
    languages, queries = data["languages"], data["queries"]
    if (
        not isinstance(languages, list)
        or not 1 <= len(languages) <= 10
        or any(
            not isinstance(v, str)
            or not re.fullmatch(r"[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*", v)
            for v in languages
        )
        or len(set(languages)) != len(languages)
    ):
        raise ValueError()
    if not isinstance(queries, list) or not 1 <= len(queries) <= 1000:
        raise ValueError()
    exact(
        rankings,
        ["dataset_sha256", "model_config_sha256", "rankings"]
        + (["labels_sha256"] if labels_hash is not None else []),
    )
    model_hash = digest((ROOT / "vector-model.json").read_bytes())
    if (
        rankings["dataset_sha256"] != digest(dataset_bytes)
        or (labels_hash is not None and rankings["labels_sha256"] != labels_hash)
        or rankings["model_config_sha256"] != model_hash
        or not isinstance(rankings["rankings"], dict)
    ):
        raise ValueError()
    results, seen = {language: [] for language in languages}, set()
    counts = {
        language: {
            "no_match_queries": 0,
            "no_match_with_results": 0,
            "match_without_results": 0,
        }
        for language in languages
    }

    def identifier(value):
        return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,100}", value)

    for query in queries:
        exact(query, ["id", "language", "relevance"])
        name, language, relevance = query["id"], query["language"], query["relevance"]
        if (
            not identifier(name)
            or name in seen
            or language not in languages
            or not isinstance(relevance, dict)
            or not 1 <= len(relevance) <= 10000
        ):
            raise ValueError()
        if any(
            not identifier(key) or type(grade) is not int or not 0 <= grade <= 3
            for key, grade in relevance.items()
        ):
            raise ValueError()
        seen.add(name)
        ranked = rankings["rankings"].get(name)
        if (
            not isinstance(ranked, list)
            or len(ranked) > k
            or any(not identifier(v) for v in ranked)
            or len(set(ranked)) != len(ranked)
        ):
            raise ValueError()
        has_match = any(grade >= 2 for grade in relevance.values())
        metrics = evaluate_ranking(ranked, relevance, k=k)
        metrics["mrr_at_k"] = (
            next(
                (
                    1 / (i + 1)
                    for i, candidate in enumerate(ranked[:k])
                    if relevance[candidate] >= 2
                ),
                0,
            )
            if has_match
            else None
        )
        results[language].append(metrics)
        counts[language]["no_match_queries"] += int(not has_match)
        counts[language]["no_match_with_results"] += int(not has_match and bool(ranked))
        counts[language]["match_without_results"] += int(has_match and not ranked)
    if set(rankings["rankings"]) != seen:
        raise ValueError()
    grouped = {}
    for language, values in results.items():
        grouped[language] = {
            "queries": len(values),
            **counts[language],
            **abstention_counts(counts[language], len(values)),
        }
        for metric in ("precision_at_k", "recall_at_k", "ndcg_at_k", "mrr_at_k"):
            defined = [value[metric] for value in values if value[metric] is not None]
            grouped[language][metric] = {
                "mean": sum(defined) / len(defined) if defined else None,
                "defined_queries": len(defined),
            }
    overall = {
        key: sum(row[key] for row in counts.values())
        for key in (
            "no_match_queries",
            "no_match_with_results",
            "match_without_results",
        )
    }
    return {
        "schema_version": 1,
        "evidence": (
            "SYNTHETIC_EXTENDED_RANKINGS_NOT_ACCEPTANCE"
            if synthetic
            else "DECLARED_HELDOUT_RANKINGS_NOT_ACCEPTANCE"
        ),
        "dataset_sha256": digest(dataset_bytes),
        "rankings_sha256": digest(rankings_bytes),
        "model_config_sha256": model_hash,
        "k": k,
        "query_count": len(queries),
        "by_language": grouped,
        "abstention": {**overall, **abstention_counts(overall, len(queries))},
        "label_source": "separate_declared_independent_labels"
        if labels_hash
        else "embedded_declared_labels",
        "labels_sha256": labels_hash,
        "representative_quality_accepted": False,
        "domain_attachment_ready": False,
    }


def read(path):
    with path.open("rb") as stream:
        result = stream.read(1048577)
    if len(result) > 1048576:
        raise ValueError()
    return result


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "INVALID_ARGUMENT\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--rankings", type=Path, required=True)
    parser.add_argument(
        "--labels",
        type=Path,
        help="Optional independent grades file bound to the external held-out dataset hash.",
    )
    parser.add_argument("--k", type=int, default=3)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--allow-synthetic",
        action="store_true",
        help="Explicit draft synthetic-development metrics; never acceptance.",
    )
    args = parser.parse_args(argv)
    try:
        report = evaluate(
            read(args.dataset),
            read(args.rankings),
            args.k,
            allow_synthetic=args.allow_synthetic,
            labels_bytes=read(args.labels) if args.labels else None,
        )
        with args.output.open("x", encoding="utf-8") as output:
            output.write(json.dumps(report, indent=2, allow_nan=False) + "\n")
        print(
            "SYNTHETIC_EXTENDED_METRICS_WRITTEN_NOT_ACCEPTANCE"
            if report["evidence"] == "SYNTHETIC_EXTENDED_RANKINGS_NOT_ACCEPTANCE"
            else "HELDOUT_METRICS_WRITTEN_NOT_ACCEPTANCE"
        )
        return 0
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError):
        print("HELDOUT_INPUT_OR_OUTPUT_INVALID", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
