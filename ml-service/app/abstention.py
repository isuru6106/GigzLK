"""Explicit per-method score floors. No default threshold, approval or authority."""

import math
import re
from types import MappingProxyType

from app.event_consumers.contracts import Unavailable
from app.retrieval_evaluation import rank_retrieval_scores

METHODS = {"e5", "jaccard", "bm25"}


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
