"""Synthetic fixtures only; no representative acceptance, model or network."""

import copy
import hashlib
import json
import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
runner = runpy.run_path(str(ROOT / "scripts/evaluate-step3-synthetic.py"))
metrics = runpy.run_path(str(ROOT / "scripts/evaluate-heldout-rankings.py"))


def fixture():
    return runner["validate"](
        (ROOT / "evaluation/synthetic-extended-multilingual-v1.json").read_bytes()
    )


class EncoderFixture:
    def __init__(self):
        self.calls = []

    def encode(self, texts):
        self.calls.append(list(texts))
        rows = []
        for text in texts:
            row = [0.0] * 384
            row[int.from_bytes(hashlib.sha256(text.encode()).digest()[:2]) % 384] = 1.0
            rows.append(row)
        return rows


def test_fixture_has_all_languages_full_judgments_multimatch_and_no_match():
    data = fixture()
    assert data["languages"] == ["en", "si", "si-Latn"]
    assert len(data["candidates"]) == 9 and len(data["queries"]) == 12
    assert len([q for q in data["queries"] if not any(q["relevance"].values())]) == 3
    assert (
        len(
            [
                q
                for q in data["queries"]
                if sum(g >= 2 for g in q["relevance"].values()) > 1
            ]
        )
        == 3
    )
    assert any(
        any(ord(c) > 127 for c in q["text"])
        for q in data["queries"]
        if q["language"] == "si"
    )
    assert (
        data["dataset_label"] == "SYNTHETIC-EXTENDED"
        and data["judgment_status"] == "DRAFT_UNREVIEWED"
    )


@pytest.mark.parametrize(
    "mode",
    [
        "approved",
        "missing-judgment",
        "duplicate",
        "extra",
        "bool-grade",
        "missing-language",
        "bad-label",
    ],
)
def test_strict_fixture_validation(mode):
    data = fixture()
    if mode == "approved":
        data["judgment_status"] = "INDEPENDENTLY_REVIEWED"
    elif mode == "missing-judgment":
        data["queries"][0]["relevance"].pop("synthetic-python")
    elif mode == "duplicate":
        data["queries"].append(copy.deepcopy(data["queries"][0]))
    elif mode == "extra":
        data["candidates"][0]["private"] = "AUDIT_SENTINEL"
    elif mode == "bool-grade":
        data["queries"][0]["relevance"]["synthetic-python"] = True
    elif mode == "missing-language":
        data["queries"] = [q for q in data["queries"] if q["language"] != "si"]
    else:
        data["dataset_label"] = "REPRESENTATIVE"
    with pytest.raises(ValueError):
        runner["validate"](json.dumps(data).encode())


def test_existing_metric_cli_requires_explicit_synthetic_flag_and_never_upgrades_review():
    data, ranks = runner["prepare"](fixture(), k=3, encoder=EncoderFixture())
    raw = json.dumps(data).encode()
    source = {
        "dataset_sha256": hashlib.sha256(raw).hexdigest(),
        "model_config_sha256": hashlib.sha256(
            (ROOT / "vector-model.json").read_bytes()
        ).hexdigest(),
        "rankings": ranks["e5"],
    }
    with pytest.raises(ValueError):
        metrics["evaluate"](raw, json.dumps(source).encode(), 3)
    report = metrics["evaluate"](
        raw, json.dumps(source).encode(), 3, allow_synthetic=True
    )
    assert report["evidence"] == "SYNTHETIC_EXTENDED_RANKINGS_NOT_ACCEPTANCE"
    assert (
        report["representative_quality_accepted"] is False
        and report["domain_attachment_ready"] is False
    )
    for values in report["by_language"].values():
        assert values["queries"] == 4 and values["no_match_queries"] == 1
        assert values["no_match_with_results"] == 1
    data["judgment_status"] = "INDEPENDENTLY_REVIEWED"
    raw = json.dumps(data).encode()
    source["dataset_sha256"] = hashlib.sha256(raw).hexdigest()
    with pytest.raises(ValueError):
        metrics["evaluate"](raw, json.dumps(source).encode(), allow_synthetic=True)


def test_preprocessing_and_deterministic_rankings_use_same_pool():
    a, b = EncoderFixture(), EncoderFixture()
    first = runner["prepare"](fixture(), k=3, encoder=a)
    second = runner["prepare"](fixture(), k=3, encoder=b)
    assert first == second
    assert all(s.startswith("passage: ") for s in a.calls[0])
    assert all(s.startswith("query: ") for s in a.calls[1])
    assert set(first[1]) == {"e5", "jaccard", "bm25"}
    assert runner["rank"](["z", "a"], [1, 1], 2) == ["a", "z"]


@pytest.mark.parametrize(
    "row", [[1.0], [0.0] * 384, [float("nan")] * 384, [float("inf")] * 384]
)
def test_invalid_vectors_deny_without_fabricated_fallback(row):
    with pytest.raises(ValueError):
        runner["vectors"]([row], 1)


def test_frozen_lexical_baselines_are_nonnegative_and_rank_exact_match():
    passages = ["coffee tea orders", "python CSV records", "coffee kitchen"]
    for method in ["jaccard", "bm25"]:
        scores = runner["lexical_scores"]("coffee tea orders", passages, method)
        assert scores[0] > scores[2] >= scores[1] == 0
    with pytest.raises(ValueError):
        runner["lexical_scores"]("query", passages, "unknown")


def test_forged_flags_and_unknown_metric_input_keys_deny():
    with pytest.raises(ValueError):
        metrics["evaluate"](b"[]", b"{}", allow_synthetic=True)
    with pytest.raises(ValueError):
        metrics["evaluate"](b"{}", b"{}", allow_synthetic="True")


def test_cli_invalid_args_sanitized(capsys):
    with pytest.raises(SystemExit) as result:
        runner["main"](["--unknown", "AUDIT_SENTINEL"])
    assert result.value.code == 2
    output = capsys.readouterr()
    assert output.out == "" and output.err == "INVALID_ARGUMENT\n"


def test_real_metric_cli_keeps_draft_data_explicit_and_sanitized(tmp_path):
    import subprocess
    import sys

    data, ranks = runner["prepare"](fixture(), k=3, encoder=EncoderFixture())
    raw = json.dumps(data).encode()
    source = {
        "dataset_sha256": hashlib.sha256(raw).hexdigest(),
        "model_config_sha256": hashlib.sha256(
            (ROOT / "vector-model.json").read_bytes()
        ).hexdigest(),
        "rankings": ranks["e5"],
    }
    dataset, ranking, report = [
        tmp_path / name for name in ("draft.json", "ranks.json", "metrics.json")
    ]
    dataset.write_bytes(raw)
    ranking.write_text(json.dumps(source))
    args = [
        sys.executable,
        "-B",
        str(ROOT / "scripts/evaluate-heldout-rankings.py"),
        "--dataset",
        str(dataset),
        "--rankings",
        str(ranking),
        "--output",
        str(report),
    ]
    denied = subprocess.run(
        args, capture_output=True, text=True, timeout=10, check=False
    )
    assert denied.returncode == 2 and not report.exists()
    assert denied.stderr == "HELDOUT_INPUT_OR_OUTPUT_INVALID\n"
    allowed = subprocess.run(
        [*args, "--allow-synthetic"],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    assert allowed.returncode == 0
    assert allowed.stdout == "SYNTHETIC_EXTENDED_METRICS_WRITTEN_NOT_ACCEPTANCE\n"
    assert json.loads(report.read_text())["representative_quality_accepted"] is False


def test_recorded_model_evidence_is_synthetic_hash_bound_and_not_acceptance():
    evidence = ROOT / "evaluation/evidence"
    summary = json.loads((evidence / "step3-synthetic-rankings-v1.json").read_text())
    assert summary["evidence"] == "SYNTHETIC-EXTENDED"
    assert summary["judgment_status"] == "DRAFT_UNREVIEWED"
    assert (
        summary["fixture_sha256"]
        == hashlib.sha256(
            (ROOT / "evaluation/synthetic-extended-multilingual-v1.json").read_bytes()
        ).hexdigest()
    )
    assert summary["model_revision"] == "614241f622f53c4eeff9890bdc4f31cfecc418b3"
    assert (
        summary["representative_quality_accepted"] is False
        and summary["domain_attachment_ready"] is False
    )
    data, _ = runner["prepare"](fixture(), k=3, encoder=EncoderFixture())
    metric_hash = hashlib.sha256(
        (json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()
    ).hexdigest()
    for method in summary["methods"].values():
        assert method["dataset_sha256"] == metric_hash
        assert method["model_config_sha256"] == summary["model_config_sha256"]
        assert method["evidence"] == "SYNTHETIC_EXTENDED_RANKINGS_NOT_ACCEPTANCE"
        assert method["representative_quality_accepted"] is False
        assert method["domain_attachment_ready"] is False
    for trial in range(1, 4):
        report = json.loads((evidence / f"step3-benchmark-{trial}.json").read_text())
        assert (
            report["mode"] == "cached_e5_cpu"
            and report["model"]["model_revision"] == summary["model_revision"]
        )
        assert report["model_config_sha256"] == summary["model_config_sha256"]
        assert report["cold_initialization_ms"] > 0
        q = report["warm"]["query_encode"]
        assert (
            q["samples"] == 100
            and 0
            <= q["min_ms"]
            <= q["p50_ms"]
            <= q["p95_ms"]
            <= q["p99_ms"]
            <= q["max_ms"]
        )
