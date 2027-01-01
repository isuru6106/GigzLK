"""Synthetic calibration must expose inseparable positives, not fabricate matches."""

import runpy
from pathlib import Path

import pytest

from app.abstention import SimilarityPolicy

calibrate = runpy.run_path(
    str(Path(__file__).resolve().parents[1] / "scripts/verify-step3b-prewarm.py")
)["calibrate"]


def test_complete_benchmark_wiring_with_explicit_non_model_fixture(
    monkeypatch, tmp_path
):
    import json

    from app.event_consumers import inference, prewarmed

    class SyntheticProcessorFixture:
        def __init__(self, **_settings):
            pass

        def warm(self):
            pass

        def process(self, *_args):
            return None

        def close(self):
            pass

        def readiness(self):
            return {"state": "ready", "restarts": 0}

        def encode(self, texts):
            # Deliberately inseparable, normalized orthogonal fixture vectors.
            # This must be reported as lost positives, never quality acceptance.
            return [
                [
                    1.0 if i == int(text.startswith("passage: ")) else 0.0
                    for i in range(384)
                ]
                for text in texts
            ]

    monkeypatch.setattr(inference, "IsolatedProcessor", SyntheticProcessorFixture)
    monkeypatch.setattr(prewarmed, "PersistentProcessor", SyntheticProcessorFixture)
    run = runpy.run_path(
        str(Path(__file__).resolve().parents[1] / "scripts/verify-step3b-prewarm.py")
    )["run"]
    output = tmp_path / "evidence"
    report = run(output, samples=10, cold_samples=1)
    assert json.loads((output / "summary.json").read_text()) == report
    assert report["domain_attachment_ready"] is False
    assert report["persistent_warm_query"]["samples"] == 10
    assert (
        report["methods"]["e5"]["calibration"]["separation"]
        == "INFEASIBLE_ON_THIS_FIXTURE"
    )
    assert (
        report["methods"]["e5"]["metrics"]["after"]["abstention"][
            "match_without_results"
        ]
        == 9
    )


def test_separable_floor_rejects_every_negative_and_retains_relevant_candidate():
    queries = [
        {"id": "positive", "relevance": {"a": 3, "b": 0}},
        {"id": "negative", "relevance": {"a": 0, "b": 0}},
    ]
    scores = {"positive": {"a": 0.9, "b": 0.7}, "negative": {"a": 0.6, "b": 0.5}}
    draft = calibrate(queries, scores)
    assert draft["separation"] == "SYNTHETIC_SEPARABLE"
    assert draft["threshold"] == pytest.approx(0.75)
    policy = SimilarityPolicy({"e5": draft["threshold"]})
    assert policy.select("e5", scores["negative"])["ranked_ids"] == []
    assert policy.select("e5", scores["positive"])["ranked_ids"] == ["a"]
    assert draft["production_approved"] is False


def test_inseparable_lexical_zero_scores_are_reported_not_hidden():
    queries = [
        {"id": "positive", "relevance": {"a": 3}},
        {"id": "negative", "relevance": {"a": 0}},
    ]
    scores = {"positive": {"a": 0.0}, "negative": {"a": 0.0}}
    draft = calibrate(queries, scores)
    assert draft["separation"] == "INFEASIBLE_ON_THIS_FIXTURE"
    policy = SimilarityPolicy({"jaccard": draft["threshold"]})
    assert all(
        not policy.select("jaccard", row)["ranked_ids"] for row in scores.values()
    )
