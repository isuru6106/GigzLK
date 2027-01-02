"""Explicit per-method score floors. No default threshold, approval or authority."""

import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType

from app.event_consumers.contracts import Unavailable
from app.retrieval_evaluation import rank_retrieval_scores

METHODS = {"e5", "jaccard", "bm25"}
LANGUAGES = ("en", "si", "si-Latn")


def _validate_scores(method, scores, k):
    if (
        type(k) is not int
        or not 1 <= k <= 100
        or type(scores) is not dict
        or len(scores) > 10000
        or any(
            type(key) is not str
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", key)
            or type(value) not in {int, float}
            or abs(value) > 1e100
            or not math.isfinite(value)
            or (method == "e5" and abs(value) > 1.0001)
            or (method == "jaccard" and not 0 <= value <= 1)
            or (method == "bm25" and value < 0)
            for key, value in scores.items()
        )
    ):
        raise Unavailable("ML_RETRIEVAL_SCORES_UNAVAILABLE")


class SimilarityPolicy:
    def __init__(self, min_similarity_threshold=None):
        values = min_similarity_threshold
        if (
            type(values) is not dict
            or not values
            or not set(values).issubset(METHODS)
            or any(
                type(v) not in {int, float}
                or v <= 0
                or v > (1000000 if method == "bm25" else 1)
                or not math.isfinite(v)
                for method, v in values.items()
            )
        ):
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        self._thresholds = MappingProxyType(
            {method: float(value) for method, value in values.items()}
        )

    def select(self, method, scores, *, k=3):
        if type(method) is not str or method not in self._thresholds:
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        _validate_scores(method, scores, k)
        floor = self._thresholds[method]
        ranked = rank_retrieval_scores(scores, score_floor=floor)[:k]
        return {
            "status": "MATCHES" if ranked else "NO_MATCH",
            "reason": "ABOVE_MIN_SIMILARITY"
            if ranked
            else "BELOW_MIN_SIMILARITY"
            if scores
            else "EMPTY_CANDIDATE_POOL",
            "method": method,
            "min_similarity_threshold": floor,
            "ranked_ids": ranked,
        }


@dataclass(frozen=True)
class _RescueRule:
    mode: str
    min_score: float | None = None


@dataclass(frozen=True)
class _RescueSettings:
    low: float
    high: float
    languages: Mapping[str, _RescueRule | None]


@dataclass(frozen=True)
class _LanguageSettings:
    policies: Mapping[str, SimilarityPolicy]
    rescue_enabled: bool
    rescue: _RescueSettings | None


def _rescue_settings(value):
    if value is None:
        return None
    if (
        type(value) is not dict
        or set(value)
        != {"low_similarity_threshold", "high_similarity_threshold", "languages"}
        or type(value["languages"]) is not dict
        or set(value["languages"]) != set(LANGUAGES)
    ):
        raise Unavailable("ML_ABSTENTION_CONFIGURATION")
    low, high = value["low_similarity_threshold"], value["high_similarity_threshold"]
    SimilarityPolicy({"e5": low})
    SimilarityPolicy({"e5": high})
    if low >= high:
        raise Unavailable("ML_ABSTENTION_CONFIGURATION")
    rules = {}
    for language, rule in value["languages"].items():
        if rule is None:
            rules[language] = None
            continue
        if type(rule) is not dict or type(rule.get("mode")) is not str:
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        mode = rule["mode"]
        if mode == "POSITIVE_OVERLAP" and set(rule) == {"mode"}:
            rules[language] = _RescueRule(mode)
        elif mode == "MIN_SCORE" and set(rule) == {"mode", "min_score"}:
            SimilarityPolicy({"bm25": rule["min_score"]})
            rules[language] = _RescueRule(mode, float(rule["min_score"]))
        else:
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
    if not any(rule is not None for rule in rules.values()):
        raise Unavailable("ML_ABSTENTION_CONFIGURATION")
    return _RescueSettings(float(low), float(high), MappingProxyType(rules))


class LanguageSimilarityPolicy:
    """Explicit opt-in wrapper. Language/score metadata never grants authority.

    The legacy SimilarityPolicy API is unchanged. This wrapper has no implicit
    language, profile, model inference, lexical computation or startup wiring.
    """

    def __init__(
        self, language_thresholds=None, *, bm25_rescue_enabled=False, bm25_rescue=None
    ):
        if (
            type(language_thresholds) is not dict
            or set(language_thresholds) != set(LANGUAGES)
            or type(bm25_rescue_enabled) is not bool
        ):
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        policies = {
            language: SimilarityPolicy(values)
            for language, values in language_thresholds.items()
        }
        methods = set(language_thresholds["en"])
        if any(set(values) != methods for values in language_thresholds.values()):
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        rescue = _rescue_settings(bm25_rescue)
        if (bm25_rescue_enabled and rescue is None) or (
            rescue is not None and "e5" not in methods
        ):
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        self._settings = _LanguageSettings(
            MappingProxyType(policies), bm25_rescue_enabled, rescue
        )

    @property
    def bm25_rescue_enabled(self):
        return self._settings.rescue_enabled

    def select(self, method, scores, *, language=None, k=3, bm25_scores=None):
        if type(language) is not str or language not in self._settings.policies:
            raise Unavailable("ML_ABSTENTION_CONFIGURATION")
        if type(scores) is dict and len(scores) <= 10000:
            scores = scores.copy()
        result = self._settings.policies[language].select(method, scores, k=k)
        result.update(language=language, bm25_rescue_applied=False)
        settings = self._settings.rescue
        rule = settings.languages[language] if settings is not None else None
        if not self.bm25_rescue_enabled or method != "e5" or rule is None:
            # Extra lexical input cannot enable the feature or change this path.
            return result
        if type(bm25_scores) is dict and len(bm25_scores) <= 10000:
            bm25_scores = bm25_scores.copy()
        _validate_scores("bm25", bm25_scores, k)
        if set(bm25_scores) != set(scores):
            raise Unavailable("ML_RETRIEVAL_SCORES_UNAVAILABLE")
        eligible = {
            candidate: score
            for candidate, score in scores.items()
            if score >= settings.low
            and (
                score >= settings.high
                or (
                    bm25_scores[candidate] > 0
                    if rule.mode == "POSITIVE_OVERLAP"
                    else bm25_scores[candidate] >= rule.min_score
                )
            )
        }
        ranked = rank_retrieval_scores(eligible)[:k]
        result.update(
            status="MATCHES" if ranked else "NO_MATCH",
            reason="ABOVE_CONFIGURED_HYBRID_GATE"
            if ranked
            else "BELOW_CONFIGURED_HYBRID_GATE"
            if scores
            else "EMPTY_CANDIDATE_POOL",
            language_min_similarity_threshold=result["min_similarity_threshold"],
            min_similarity_threshold=settings.low,
            high_similarity_threshold=settings.high,
            bm25_rescue_applied=True,
            bm25_rescue_mode=rule.mode,
            bm25_min_score=rule.min_score,
            ranked_ids=ranked,
        )
        return result
