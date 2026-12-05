"""Advisory recommendations from an existing synthetic vector candidate pool."""

from typing import Annotated, Literal

from pydantic import Field

from app.synthetic_job_recommendations import (
    SyntheticJobRequest,
    SyntheticJobResponse,
    assess_retrieved_jobs,
)
from app.synthetic_recommendations import SemanticSimilarity, SyntheticInput
from app.synthetic_suitability_filters import (
    FilterSummary,
    SyntheticFilterOptions,
    filter_assessed_jobs,
)


class RecommendationThresholds(SyntheticInput):
    minimum_semantic_similarity: Annotated[SemanticSimilarity, Field(gt=0)]
    minimum_suitability: Annotated[float, Field(strict=True, gt=0, le=100)]


class JobRecommendations(SyntheticInput):
    policy_version: Literal["synthetic-recommendation-v1"] = "synthetic-recommendation-v1"
    status: Literal["recommended", "empty_pool", "insufficient_information", "no_match"]
    thresholds: RecommendationThresholds
    mismatch_summary: FilterSummary
    below_similarity_count: int
    below_suitability_count: int
    incomplete_assessment_count: int
    result: SyntheticJobResponse


def recommend_retrieved_jobs(
    request: SyntheticJobRequest, thresholds: RecommendationThresholds,
) -> JobRecommendations:
    """Select candidates under separate relevance and suitability thresholds."""
    filtered = filter_assessed_jobs(
        assess_retrieved_jobs(request),
        SyntheticFilterOptions(
            exclude_availability_mismatch=True,
            exclude_location_mismatch=True,
        ),
    )
    items = []
    below_similarity = 0
    below_suitability = 0
    incomplete = 0
    for item in filtered.result.items:
        score = item.assessment.overall_score
        if item.semantic_similarity < thresholds.minimum_semantic_similarity:
            below_similarity += 1
        elif score is None:
            incomplete += 1
        elif score < thresholds.minimum_suitability:
            below_suitability += 1
        else:
            items.append(item.model_copy(update={"rank": len(items) + 1}))

    if items:
        status = "recommended"
    elif not request.candidates:
        status = "empty_pool"
    elif incomplete:
        status = "insufficient_information"
    else:
        status = "no_match"

    result = filtered.result.model_copy(update={
        "items": items,
        "warnings": [
            *filtered.result.warnings,
            "OFFLINE_RECOMMENDATION_DOES_NOT_AUTHORIZE_VIEW_OR_APPLY",
        ],
    })
    return JobRecommendations(
        status=status,
        thresholds=thresholds,
        mismatch_summary=filtered.summary,
        below_similarity_count=below_similarity,
        below_suitability_count=below_suitability,
        incomplete_assessment_count=incomplete,
        result=result,
    )
