"""Deterministic heuristics for offline review of jobs, reviews and activity."""

import re
from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, Field, StrictBool, model_validator

from app.matching_schemas import MatchingInput, NonEmptyString

Count = Annotated[int, Field(strict=True, ge=0)]
Text = Annotated[str, Field(strict=True, max_length=10_000)]
Language = Annotated[
    str, Field(strict=True, max_length=35, pattern=r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$")
]


class Finding(MatchingInput):
    kind: Literal["completeness", "consistency", "heuristic"]
    code: str
    field: str


class JobDraft(MatchingInput):
    title: Text = ""
    description: Text = ""
    remote: StrictBool | None = None
    location_id: NonEmptyString | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None


def check_job_quality(draft: JobDraft) -> list[Finding]:
    findings = [
        Finding(kind="completeness", code="missing_text", field=field)
        for field in ("title", "description")
        if not getattr(draft, field).strip()
    ]
    if draft.remote is None:
        findings.append(Finding(kind="completeness", code="missing_work_mode", field="remote"))
    if draft.remote is False and draft.location_id is None:
        findings.append(Finding(kind="completeness", code="missing_onsite_location", field="location_id"))
    for field in ("starts_at", "ends_at"):
        if getattr(draft, field) is None:
            findings.append(Finding(kind="completeness", code="missing_schedule_boundary", field=field))
    if draft.starts_at is not None and draft.ends_at is not None and draft.ends_at <= draft.starts_at:
        findings.append(Finding(kind="consistency", code="end_not_after_start", field="ends_at"))
    if draft.description.strip() and len(draft.description.split()) < 8:
        findings.append(Finding(kind="heuristic", code="short_description", field="description"))
    return findings


class ReviewText(MatchingInput):
    text: Text
    language: Language | None = None


class ReviewAnalysis(MatchingInput):
    sentiment: Literal["positive", "negative", "mixed", "unknown"]
    reason: Literal["lexicon_match", "missing_language", "unsupported_language", "no_text", "no_sentiment_terms"]
    themes: tuple[str, ...] = ()


POSITIVE_TERMS = {"excellent", "great", "helpful", "prompt", "reliable"}
NEGATIVE_TERMS = {"awful", "late", "rude", "terrible", "unreliable"}
NEGATORS = {"no", "not", "never"}
THEME_TERMS = {
    "communication": {"communication", "messages", "replies"},
    "payment": {"paid", "pay", "payment"},
    "punctuality": {"late", "on-time", "prompt", "punctual"},
    "work_quality": {"quality", "workmanship"},
}


def analyze_review(review: ReviewText) -> ReviewAnalysis:
    if not review.text.strip():
        return ReviewAnalysis(sentiment="unknown", reason="no_text")
    if review.language is None:
        return ReviewAnalysis(sentiment="unknown", reason="missing_language")
    if review.language.lower().split("-")[0] != "en":
        return ReviewAnalysis(sentiment="unknown", reason="unsupported_language")

    words = re.findall(r"[a-z]+(?:-[a-z]+)*|[.!?,;:]", review.text.lower())
    polarities = set()
    for index, word in enumerate(words):
        if word in POSITIVE_TERMS or word in NEGATIVE_TERMS:
            positive = word in POSITIVE_TERMS
            negated = index > 0 and words[index - 1] in NEGATORS
            polarities.add(positive != negated)
    themes = tuple(theme for theme, terms in THEME_TERMS.items() if terms.intersection(words))
    if not polarities:
        return ReviewAnalysis(sentiment="unknown", reason="no_sentiment_terms", themes=themes)
    sentiment = "mixed" if len(polarities) == 2 else "positive" if True in polarities else "negative"
    return ReviewAnalysis(sentiment=sentiment, reason="lexicon_match", themes=themes)


class ObservedReview(ReviewText):
    review_id: NonEmptyString
    target_id: NonEmptyString
    author_id: NonEmptyString
    created_at: AwareDatetime
    rating: Annotated[int, Field(strict=True, ge=1, le=5)] | None = None


class ReviewComparison(MatchingInput):
    review: ObservedReview
    previous_reviews: Annotated[list[ObservedReview], Field(max_length=500)]

    @model_validator(mode="after")
    def validate_history(self) -> Self:
        ids = {self.review.review_id}
        for previous in self.previous_reviews:
            if previous.review_id in ids:
                raise ValueError("Review IDs must be unique.")
            if previous.target_id != self.review.target_id or previous.created_at > self.review.created_at:
                raise ValueError("History must cover the same target through the candidate review time.")
            ids.add(previous.review_id)
        return self


class Signal(MatchingInput):
    code: str
    observed: Count
    threshold: Count
    comparison: Literal["at_least", "at_most"] = "at_least"


def detect_fake_review_signals(comparison: ReviewComparison) -> list[Signal]:
    review = comparison.review
    text = " ".join(review.text.casefold().split())
    duplicate_authors = {
        item.author_id for item in comparison.previous_reviews
        if item.author_id != review.author_id and " ".join(item.text.casefold().split()) == text
    }
    recent_authors = {
        item.author_id for item in comparison.previous_reviews
        if item.author_id != review.author_id
        and (review.created_at - item.created_at).total_seconds() <= 3600
    }
    signals = []
    if len(text) >= 30 and duplicate_authors:
        signals.append(Signal(code="duplicate_long_text_other_authors", observed=len(duplicate_authors), threshold=1))
    if len(recent_authors) >= 3:
        signals.append(Signal(code="other_authors_in_trailing_hour", observed=len(recent_authors), threshold=3))
    sentiment = analyze_review(review).sentiment
    if review.rating in (1, 2) and sentiment == "positive":
        signals.append(Signal(
            code="positive_text_low_rating", observed=review.rating,
            threshold=2, comparison="at_most",
        ))
    if review.rating in (4, 5) and sentiment == "negative":
        signals.append(Signal(code="negative_text_high_rating", observed=review.rating, threshold=4))
    return signals


class ActivityWindow(MatchingInput):
    """Distinct-event counts in the same completed trailing 24-hour window."""

    jobs_posted: Count | None = None
    applications_submitted: Count | None = None
    payment_failures: Count | None = None


class RiskAssessment(MatchingInput):
    category: Literal["insufficient_data", "no_signals", "review"]
    score: Count | None
    missing_fields: tuple[str, ...]
    signals: list[Signal]


def assess_activity_risk(window: ActivityWindow) -> RiskAssessment:
    thresholds = {"jobs_posted": 20, "applications_submitted": 50, "payment_failures": 5}
    missing = []
    signals = []
    for field, threshold in thresholds.items():
        count = getattr(window, field)
        if count is None:
            missing.append(field)
        elif count >= threshold:
            signals.append(Signal(code=f"high_{field}", observed=count, threshold=threshold))
    if signals:
        category = "review"
    elif missing:
        category = "insufficient_data"
    else:
        category = "no_signals"
    return RiskAssessment(
        category=category, score=None if missing else len(signals),
        missing_fields=tuple(missing), signals=signals,
    )
