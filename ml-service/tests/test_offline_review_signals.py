"""Synthetic fixtures for offline rule behavior."""

from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from app.offline_review_signals import (
    ActivityWindow,
    JobDraft,
    ObservedReview,
    ReviewComparison,
    ReviewText,
    analyze_review,
    assess_activity_risk,
    check_job_quality,
    detect_fake_review_signals,
)

TIME = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


def test_draft_findings_distinguish_missing_inconsistent_and_heuristic():
    draft = JobDraft(description="Help unload", remote=False, starts_at=TIME, ends_at=TIME)
    assert [(item.kind, item.code, item.field) for item in check_job_quality(draft)] == [
        ("completeness", "missing_text", "title"),
        ("completeness", "missing_onsite_location", "location_id"),
        ("consistency", "end_not_after_start", "ends_at"),
        ("heuristic", "short_description", "description"),
    ]


def test_complete_remote_job_has_no_findings():
    draft = JobDraft(
        title="Transcription",
        description="Transcribe two English interviews and send plain text files.",
        remote=True,
        starts_at=TIME,
        ends_at=TIME + timedelta(hours=1),
    )
    assert check_job_quality(draft) == []


@pytest.mark.parametrize(
    ("language", "text", "sentiment", "reason", "themes"),
    [
        ("en-LK", "Great communication, late payment", "mixed", "lexicon_match",
         ("communication", "payment", "punctuality")),
        ("en", "Not reliable", "negative", "lexicon_match", ()),
        ("en", "Great work", "positive", "lexicon_match", ()),
        ("en", "Payment arrived", "unknown", "no_sentiment_terms", ("payment",)),
        ("si", "Great payment", "unknown", "unsupported_language", ()),
        ("ta", "Great payment", "unknown", "unsupported_language", ()),
        (None, "Great payment", "unknown", "missing_language", ()),
        ("en", " ", "unknown", "no_text", ()),
    ],
)
def test_review_analysis(language, text, sentiment, reason, themes):
    result = analyze_review(ReviewText(language=language, text=text))
    assert (result.sentiment, result.reason, result.themes) == (sentiment, reason, themes)


def synthetic_review(number, *, minutes=0, **overrides):
    data = {
        "review_id": f"synthetic-review-{number}",
        "author_id": f"synthetic-author-{number}",
        "target_id": "synthetic-target",
        "created_at": TIME + timedelta(minutes=minutes),
        "text": "Excellent communication and prompt payment",
        "language": "en",
        "rating": 5,
    }
    return ObservedReview(**(data | overrides))


def test_review_signals_expose_observations_and_count_distinct_authors():
    review = synthetic_review(0, rating=2)
    history = [
        synthetic_review(1, minutes=-60, text=review.text.upper().replace(" ", "  ")),
        synthetic_review(2, minutes=-20, text="Met on Tuesday"),
        synthetic_review(3, minutes=-10, text="Sent the transcript"),
        synthetic_review(4, minutes=-5, author_id="synthetic-author-1"),
        synthetic_review(5, minutes=-61, text="Delivered"),
        synthetic_review(6, minutes=-5, author_id=review.author_id),
    ]
    signals = detect_fake_review_signals(ReviewComparison(review=review, previous_reviews=history))
    assert [(item.code, item.observed, item.threshold, item.comparison) for item in signals] == [
        ("duplicate_long_text_other_authors", 1, 1, "at_least"),
        ("other_authors_in_trailing_hour", 3, 3, "at_least"),
        ("positive_text_low_rating", 2, 2, "at_most"),
    ]


def test_short_generic_or_unsupported_text_does_not_raise_text_signals():
    review = synthetic_review(0, text="Great", language="ta", rating=1)
    previous = synthetic_review(1, text="great")
    assert detect_fake_review_signals(ReviewComparison(review=review, previous_reviews=[previous])) == []


@pytest.mark.parametrize(
    "previous",
    [synthetic_review(0), synthetic_review(1, minutes=1), synthetic_review(1, target_id="other")],
)
def test_review_history_rejects_duplicate_unrelated_and_future_observations(previous):
    with pytest.raises(ValidationError):
        ReviewComparison(review=synthetic_review(0), previous_reviews=[previous])


def test_risk_distinguishes_missing_zero_and_partial_signals():
    missing = assess_activity_risk(ActivityWindow())
    assert missing.category == "insufficient_data" and missing.score is None
    zero = assess_activity_risk(ActivityWindow(jobs_posted=0, applications_submitted=0, payment_failures=0))
    assert zero.category == "no_signals" and zero.score == 0
    partial = assess_activity_risk(ActivityWindow(payment_failures=5))
    assert partial.category == "review" and partial.score is None
    assert partial.missing_fields == ("jobs_posted", "applications_submitted")
    complete = assess_activity_risk(ActivityWindow(jobs_posted=20, applications_submitted=49, payment_failures=5))
    assert complete.category == "review" and complete.score == 2
    assert [signal.code for signal in complete.signals] == ["high_jobs_posted", "high_payment_failures"]


@pytest.mark.parametrize("count", [-1, True, "5"])
def test_activity_requires_nonnegative_integer_counts(count):
    with pytest.raises(ValidationError):
        ActivityWindow(payment_failures=count)
