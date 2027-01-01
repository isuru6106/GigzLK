"""Independent-file metric contracts only; fixtures never grant acceptance."""

import hashlib
import json
import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
module = runpy.run_path(str(ROOT / "scripts/evaluate-heldout-rankings.py"))


def encode(value):
    return json.dumps(value).encode()


def files():
    data = {
        "schema_version": 1,
        "split": "heldout",
        "languages": ["en"],
        "queries": [
            {"id": "positive", "language": "en"},
            {"id": "negative", "language": "en"},
        ],
    }
    raw = encode(data)
    labels = {
        "schema_version": 1,
        "judgment_status": "INDEPENDENTLY_REVIEWED",
        "dataset_sha256": hashlib.sha256(raw).hexdigest(),
        "labels": {"positive": {"a": 3, "b": 0}, "negative": {"a": 0, "b": 0}},
    }
    label_raw = encode(labels)
    rankings = {
        "dataset_sha256": hashlib.sha256(raw).hexdigest(),
        "labels_sha256": hashlib.sha256(label_raw).hexdigest(),
        "model_config_sha256": hashlib.sha256(
            (ROOT / "vector-model.json").read_bytes()
        ).hexdigest(),
        "rankings": {"positive": ["b", "a"], "negative": []},
    }
    return data, labels, rankings


def evaluate(data, labels, rankings):
    return module["evaluate"](
        encode(data), encode(rankings), labels_bytes=encode(labels)
    )


def test_external_label_hashes_mrr_and_abstention_metrics():
    data, labels, rankings = files()
    report = evaluate(data, labels, rankings)
    row = report["by_language"]["en"]
    assert row["mrr_at_k"] == {"mean": 0.5, "defined_queries": 1}
    assert row["recall_at_k"]["mean"] == 1
    assert row["abstention_precision"] == row["abstention_recall"] == 1
    assert report["abstention"]["no_match_false_positive_rate"] == 0
    assert report["label_source"] == "separate_declared_independent_labels"
    assert report["representative_quality_accepted"] is False
    assert report["domain_attachment_ready"] is False


def test_false_abstention_and_no_match_false_positive_counted_separately():
    data, labels, rankings = files()
    rankings["rankings"] = {"positive": [], "negative": ["a"]}
    report = evaluate(data, labels, rankings)
    assert report["abstention"]["abstention_precision"] == 0
    assert report["abstention"]["abstention_recall"] == 0
    assert report["abstention"]["no_match_false_positive_rate"] == 1
    assert report["abstention"]["positive_query_abstention_rate"] == 1


@pytest.mark.parametrize(
    "case",
    [
        "dataset-hash",
        "labels-hash",
        "missing",
        "extra",
        "grade",
        "review",
        "duplicate-query",
        "raw-field",
    ],
)
def test_external_contract_rejects_unbound_or_malformed_labels(case):
    data, labels, rankings = files()
    if case == "dataset-hash":
        labels["dataset_sha256"] = "0" * 64
    elif case == "labels-hash":
        rankings["labels_sha256"] = "0" * 64
    elif case == "missing":
        del labels["labels"]["negative"]
    elif case == "extra":
        labels["labels"]["extra"] = {"a": 0}
    elif case == "grade":
        labels["labels"]["positive"]["a"] = True
    elif case == "review":
        labels["judgment_status"] = "DRAFT_UNREVIEWED"
    elif case == "duplicate-query":
        data["queries"].append(data["queries"][0])
    else:
        data["queries"][0]["private_text"] = "SENTINEL"
    if case not in {"dataset-hash", "labels-hash"}:
        labels["dataset_sha256"] = hashlib.sha256(encode(data)).hexdigest()
        rankings["dataset_sha256"] = labels["dataset_sha256"]
        rankings["labels_sha256"] = hashlib.sha256(encode(labels)).hexdigest()
    with pytest.raises(ValueError):
        evaluate(data, labels, rankings)


def test_duplicate_json_keys_are_rejected():
    data, labels, rankings = files()
    raw = encode(labels).replace(
        b'"schema_version": 1', b'"schema_version": 1, "schema_version": 1'
    )
    with pytest.raises(ValueError):
        module["evaluate"](encode(data), encode(rankings), labels_bytes=raw)
