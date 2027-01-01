"""Strict internal selection policy; synthetic scores are not production floors."""

import pytest

from app.abstention import SimilarityPolicy
from app.event_consumers.contracts import Unavailable


@pytest.mark.parametrize(
    "values",
    [
        None,
        {},
        {"e5": 0},
        {"e5": True},
        {"e5": -1},
        {"e5": 1.1},
        {"e5": float("nan")},
        {"e5": float("inf")},
        {"e5": "0.5"},
        {"other": 0.5},
        {"e5": 10**1000},
    ],
)
def test_configuration_fails_closed(values):
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        SimilarityPolicy(values)


def test_threshold_is_explicit_immutable_and_method_specific():
    settings = {"e5": 0.8}
    policy = SimilarityPolicy(settings)
    settings["e5"] = 0
    assert policy.select("e5", {"a": 0.79})["status"] == "NO_MATCH"
    with pytest.raises(Unavailable, match="ML_ABSTENTION_CONFIGURATION"):
        policy.select("jaccard", {"a": 0.9})


def test_exact_threshold_order_ties_and_empty_reason():
    policy = SimilarityPolicy({"e5": 0.8, "bm25": 2, "jaccard": 0.1})
    assert policy.select("e5", {"b": 0.9, "a": 0.9, "c": 0.8, "d": 0.79})[
        "ranked_ids"
    ] == ["a", "b", "c"]
    assert policy.select("e5", {"a": -0.3}) == {
        "status": "NO_MATCH",
        "reason": "BELOW_MIN_SIMILARITY",
        "method": "e5",
        "min_similarity_threshold": 0.8,
        "ranked_ids": [],
    }
    assert policy.select("e5", {})["reason"] == "EMPTY_CANDIDATE_POOL"
    assert policy.select("bm25", {"a": 2.1})["status"] == "MATCHES"


@pytest.mark.parametrize(
    "scores,k",
    [
        ({"a": float("nan")}, 3),
        ({"a": True}, 3),
        ({"a": float("inf")}, 3),
        ({"a": 1.1}, 3),
        ({"a": 10**1000}, 3),
        ({"raw/path": 0.9}, 3),
        ({"a": 0.9}, 0),
        ({"a": 0.9}, True),
    ],
)
def test_bad_scores_never_become_no_match_success(scores, k):
    with pytest.raises(Unavailable, match="^ML_RETRIEVAL_SCORES_UNAVAILABLE$"):
        SimilarityPolicy({"e5": 0.8}).select("e5", scores, k=k)
