"""Synthetic boundary cases only; no private dataset or activation evidence."""

import copy
import json
import math
from pathlib import Path

import pytest

from app.abstention import LanguageSimilarityPolicy, SimilarityPolicy
from app.event_consumers.contracts import Unavailable

PROFILE = (
    Path(__file__).resolve().parents[1]
    / "evaluation/exploratory-language-policy-v1.json"
)


def profile():
    return json.loads(PROFILE.read_text())


def make(*, enabled=False, settings=None):
    data = profile() if settings is None else settings
    return LanguageSimilarityPolicy(
        data["language_thresholds"],
        bm25_rescue_enabled=enabled,
        bm25_rescue=data["bm25_rescue"],
    )


@pytest.mark.parametrize("language", ["en", "si", "si-Latn"])
def test_each_language_uses_its_exact_floor(language):
    floor = profile()["language_thresholds"][language]["e5"]
    p = make()
    result = p.select(
        "e5",
        {"equal": floor, "below": math.nextafter(floor, -math.inf)},
        language=language,
    )
    assert result["ranked_ids"] == ["equal"]
    assert result["min_similarity_threshold"] == floor
    assert result["language"] == language
    assert result["bm25_rescue_applied"] is False


def test_language_routing_does_not_use_english_floor_for_everyone():
    p = make()
    assert p.select("e5", {"candidate": 0.85}, language="en")["status"] == "NO_MATCH"
    for lang in ["si", "si-Latn"]:
        assert p.select("e5", {"candidate": 0.85}, language=lang)["status"] == "MATCHES"


@pytest.mark.parametrize(
    "language",
    [
        None,
        "",
        "en-US",
        "si-LK",
        "singlish",
        "EN",
        " en",
        "ta",
        1,
        {},
        ["si"],
        "AUDIT_SENTINEL",
    ],
)
def test_missing_unknown_or_malformed_language_is_fixed_code_denial(language):
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$") as caught:
        make().select("e5", {"candidate": 0.99}, language=language)
    assert "AUDIT_SENTINEL" not in str(caught.value)


def test_omitted_language_is_denied_even_for_empty_pool():
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        make().select("e5", {})


@pytest.mark.parametrize(
    "case",
    [
        "none",
        "missing-language",
        "extra-language",
        "missing-method",
        "unknown-method",
        "nan",
        "string",
        "bool",
        "huge",
    ],
)
def test_invalid_language_configuration_cannot_be_composed(case):
    values = profile()["language_thresholds"]
    if case == "none":
        values = None
    elif case == "missing-language":
        del values["si"]
    elif case == "extra-language":
        values["ta"] = {"e5": 0.9}
    elif case == "missing-method":
        values["si"] = {"jaccard": 0.5}
    elif case == "unknown-method":
        values["si"] = {"unknown": 0.5}
    else:
        values["si"]["e5"] = {
            "nan": float("nan"),
            "string": "0.8",
            "bool": True,
            "huge": 10**1000,
        }[case]
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        LanguageSimilarityPolicy(values)


def test_legacy_api_and_projection_unchanged():
    p = SimilarityPolicy({"e5": 0.8})
    assert p.select("e5", {"b": 0.9, "a": 0.9}, k=1) == {
        "status": "MATCHES",
        "reason": "ABOVE_MIN_SIMILARITY",
        "method": "e5",
        "min_similarity_threshold": 0.8,
        "ranked_ids": ["a"],
    }


def test_profile_is_reference_only_rescue_off_by_default():
    data = profile()
    assert data["status"] == "EXPLORATORY_FICTIONAL_DRAFT_CALIBRATED_NOT_ACCEPTANCE"
    assert data["domain_attachment_ready"] is data["bm25_rescue_enabled"] is False
    p = LanguageSimilarityPolicy(
        data["language_thresholds"], bm25_rescue=data["bm25_rescue"]
    )
    assert p.bm25_rescue_enabled is False
    # Supplying lexical data cannot switch the constructor flag on.
    assert (
        p.select(
            "e5", {"candidate": 0.83}, language="si", bm25_scores={"candidate": 999}
        )["status"]
        == "NO_MATCH"
    )
    with pytest.raises(AttributeError):
        p.bm25_rescue_enabled = True


@pytest.mark.parametrize("flag", ["true", "false", 1, 0, None])
def test_rescue_flag_requires_actual_boolean(flag):
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        LanguageSimilarityPolicy(
            profile()["language_thresholds"], bm25_rescue_enabled=flag
        )


def test_enabled_without_explicit_settings_is_denied():
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        LanguageSimilarityPolicy(
            profile()["language_thresholds"], bm25_rescue_enabled=True
        )


@pytest.mark.parametrize(
    "case",
    [
        "unknown-field",
        "missing-language",
        "unknown-mode",
        "extra-rule-field",
        "bad-min",
        "inverted",
        "equal-bounds",
        "all-disabled",
        "bool-bound",
    ],
)
def test_rescue_configuration_is_validated_even_when_flag_is_off(case):
    data = profile()
    rescue = data["bm25_rescue"]
    if case == "unknown-field":
        rescue["unexpected"] = "AUDIT_SENTINEL"
    elif case == "missing-language":
        del rescue["languages"]["si"]
    elif case == "unknown-mode":
        rescue["languages"]["si"]["mode"] = "GUESS"
    elif case == "extra-rule-field":
        rescue["languages"]["si"]["min_score"] = 0
    elif case == "bad-min":
        rescue["languages"]["si-Latn"]["min_score"] = float("nan")
    elif case == "inverted":
        rescue["low_similarity_threshold"] = 0.95
    elif case == "equal-bounds":
        rescue["low_similarity_threshold"] = rescue["high_similarity_threshold"]
    elif case == "all-disabled":
        rescue["languages"] = dict.fromkeys(["en", "si", "si-Latn"])
    else:
        rescue["low_similarity_threshold"] = True
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        make(settings=data)


def test_rescue_requires_e5_method_configuration():
    data = profile()
    data["language_thresholds"] = {
        lang: {"bm25": 1} for lang in ["en", "si", "si-Latn"]
    }
    with pytest.raises(Unavailable, match="^ML_ABSTENTION_CONFIGURATION$"):
        make(settings=data)


def test_sinhala_positive_overlap_and_e5_bounds():
    p = make(enabled=True)
    low = profile()["bm25_rescue"]["low_similarity_threshold"]
    high = profile()["bm25_rescue"]["high_similarity_threshold"]
    result = p.select(
        "e5",
        {
            "below": math.nextafter(low, -math.inf),
            "low": low,
            "zero": 0.83,
            "high": high,
        },
        language="si",
        bm25_scores={"below": 999, "low": 0.1, "zero": 0, "high": 0},
    )
    assert result["ranked_ids"] == ["high", "low"]
    assert result["min_similarity_threshold"] == low
    assert result["high_similarity_threshold"] == high
    assert result["bm25_rescue_mode"] == "POSITIVE_OVERLAP"
    assert result["bm25_rescue_applied"] is True


def test_singlish_min_score_is_inclusive_and_english_has_no_rescue():
    p = make(enabled=True)
    floor = profile()["bm25_rescue"]["languages"]["si-Latn"]["min_score"]
    assert p.select(
        "e5",
        {"yes": 0.83, "no": 0.83},
        language="si-Latn",
        bm25_scores={"yes": floor, "no": math.nextafter(floor, -math.inf)},
    )["ranked_ids"] == ["yes"]
    assert (
        p.select(
            "e5", {"candidate": 0.83}, language="en", bm25_scores={"candidate": 999}
        )["status"]
        == "NO_MATCH"
    )


def test_rescue_is_bound_to_same_candidate_not_query_maximum():
    result = make(enabled=True).select(
        "e5", {"a": 0.83, "b": 0.81}, language="si", bm25_scores={"a": 0, "b": 999}
    )
    assert result["ranked_ids"] == [] and result["status"] == "NO_MATCH"


def test_gate_filters_full_pool_before_limit_and_never_fuses_scores():
    p = make(enabled=True)
    assert p.select(
        "e5",
        {"a": 0.856, "b": 0.854, "c": 0.853, "d": 0.85},
        language="si",
        k=1,
        bm25_scores={"a": 0, "b": 0, "c": 0, "d": 1},
    )["ranked_ids"] == ["d"]
    assert p.select(
        "e5", {"b": 0.84, "a": 0.84}, language="si", bm25_scores={"b": 999, "a": 1}
    )["ranked_ids"] == ["a", "b"]


@pytest.mark.parametrize(
    "lexical",
    [
        None,
        {},
        {"other": 10},
        {"a": 1, "extra": 2},
        {"a": float("nan")},
        {"a": -1},
        {"a": True},
        {"a": "9"},
        {"a": 10**1000},
    ],
)
def test_unavailable_misaligned_or_invalid_lexical_data_never_falls_back(lexical):
    with pytest.raises(Unavailable, match="^ML_RETRIEVAL_SCORES_UNAVAILABLE$"):
        # Even a high E5 score cannot hide a broken dependency in active rescue.
        make(enabled=True).select("e5", {"a": 0.99}, language="si", bm25_scores=lexical)


def test_empty_verified_pool_is_distinct_from_missing_dependency():
    result = make(enabled=True).select("e5", {}, language="si", bm25_scores={})
    assert result["reason"] == "EMPTY_CANDIDATE_POOL" and result["ranked_ids"] == []


def test_input_configuration_is_snapshotted_not_mutable_authority():
    data = profile()
    p = make(enabled=True, settings=data)
    data["language_thresholds"]["si"]["e5"] = 0.1
    data["bm25_rescue"]["low_similarity_threshold"] = 0.1
    data["bm25_rescue"]["high_similarity_threshold"] = 0.2
    data["bm25_rescue"]["languages"]["si"] = None
    assert (
        p.select("e5", {"a": 0.83}, language="si", bm25_scores={"a": 0})["status"]
        == "NO_MATCH"
    )


def test_other_methods_retain_per_language_validation_without_rescue():
    data = copy.deepcopy(profile())
    for row in data["language_thresholds"].values():
        row["jaccard"] = 0.2
    result = make(enabled=True, settings=data).select(
        "jaccard", {"a": 0.3}, language="si"
    )
    assert result["ranked_ids"] == ["a"] and result["bm25_rescue_applied"] is False
