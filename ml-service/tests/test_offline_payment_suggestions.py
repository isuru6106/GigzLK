"""Synthetic fixtures for the offline payment suggestion policy."""

from datetime import date
import json

import pytest
from pydantic import ValidationError

from app.offline_payment_suggestions import (
    PaymentObservation,
    PaymentSuggestionRequest,
    evaluate_and_suggest,
)

CUTOFF = date(2026, 11, 1)
CATEGORY = "EVENTS_PROMOTIONS"


def test_large_finite_rates_keep_estimate_and_holdout_metrics_serializable():
    rows = [synthetic_row(index, 1e308) for index in range(4)]
    rows += [synthetic_row(index, 1e308, test=True) for index in range(4, 8)]
    suggestion, report = run(rows)
    assert suggestion.amount_lkr_per_actual_hour == 1e308
    assert report.category_mae_lkr_per_hour == report.global_mae_lkr_per_hour == 0
    json.dumps([suggestion.model_dump(), report.model_dump()], default=str, allow_nan=False)


def synthetic_row(index, rate, *, category=CATEGORY, test=False, late=False):
    return PaymentObservation(
        record_id=f"synthetic-record-{index}",
        answer_fingerprint=f"synthetic-answers-{index}",
        category=category,
        work_month=CUTOFF if test else date(2026, 10, 1),
        submitted_on=date(2026, 11, 12) if test or late else date(2026, 10, 20),
        observed_lkr_per_hour=rate,
    )


def run(rows, category=CATEGORY):
    return evaluate_and_suggest(
        rows, cutoff=CUTOFF, request=PaymentSuggestionRequest(category=category)
    )


def test_holdout_and_late_labels_never_enter_the_category_or_global_fit():
    rows = [
        synthetic_row(1, 100), synthetic_row(2, 200), synthetic_row(3, 300),
        synthetic_row(4, 900, category="EDUCATION"),
        synthetic_row(5, 900, category="EDUCATION"),
        synthetic_row(6, 900, category="EDUCATION"),
        synthetic_row(7, 10_000, late=True),
        synthetic_row(8, 250, test=True), synthetic_row(9, 400, test=True),
        synthetic_row(10, 1000, test=True),
        synthetic_row(11, 500, category="IT_SOFTWARE", test=True),
    ]
    suggestion, report = run(rows)
    assert (suggestion.status, suggestion.amount_lkr_per_actual_hour) == ("estimated", 200)
    assert (suggestion.currency, suggestion.pay_unit) == ("LKR", "ACTUAL_HOUR")
    assert suggestion.category_training_records == 3
    assert suggestion.training_cutoff_exclusive == CUTOFF
    assert (report.train_records, report.test_records, report.excluded_late_training_records) == (6, 4, 1)
    assert report.status == "evaluated"
    assert report.paired_test_records == 3
    assert report.abstentions == {"insufficient_data": 1}
    assert report.category_mae_lkr_per_hour == 350
    assert report.global_mae_lkr_per_hour == 950 / 3
    assert run(list(reversed(rows))) == (suggestion, report)


@pytest.mark.parametrize(
    "category,status",
    [("IT_SOFTWARE", "insufficient_data"), ("ADVERTISED_PAY", "unsupported_category")],
)
def test_no_global_fallback_for_missing_or_unsupported_category(category, status):
    suggestion, _ = run([synthetic_row(i, 200) for i in range(3)], category)
    assert suggestion.status == status
    assert suggestion.amount_lkr_per_actual_hour is None


def test_sparse_category_and_small_paired_holdout_abstain_independently():
    rows = [synthetic_row(1, 100), synthetic_row(2, 200), synthetic_row(3, 250, test=True)]
    suggestion, report = run(rows)
    assert suggestion.status == "insufficient_data"
    assert suggestion.category_training_records == 2
    assert report.paired_test_records == 0
    suggestion, report = run([*rows, synthetic_row(4, 300)])
    assert suggestion.status == "estimated"
    assert report.status == "insufficient_data"
    assert report.paired_test_records == 1
    assert report.category_mae_lkr_per_hour is report.global_mae_lkr_per_hour is None


@pytest.mark.parametrize("field", ["record_id", "answer_fingerprint"])
def test_duplicates_across_holdout_boundary_are_rejected(field):
    training = synthetic_row(1, 100)
    test = synthetic_row(2, 200, test=True).model_copy(update={field: getattr(training, field)})
    with pytest.raises(ValueError, match="Duplicate"):
        run([training, test])


@pytest.mark.parametrize("overrides", [
    {"category": ""}, {"category": 2}, {"currency": "USD"},
    {"pay_unit": "PROJECT"}, {"actual_hours": 8}, {"advertised_lkr": 3000},
])
def test_invalid_request_rejects_conversion_and_outcome_features(overrides):
    with pytest.raises(ValidationError):
        PaymentSuggestionRequest.model_validate({"category": CATEGORY} | overrides)


def test_non_month_cutoff_and_future_work_relative_to_submission_are_rejected():
    request = PaymentSuggestionRequest(category=CATEGORY)
    with pytest.raises(ValueError, match="first day"):
        evaluate_and_suggest([], cutoff=date(2026, 11, 2), request=request)
    after_submission = synthetic_row(1, 100).model_copy(update={"work_month": CUTOFF})
    with pytest.raises(ValueError, match="cannot follow"):
        run([after_submission])


@pytest.mark.parametrize("rate", [0, -1, float("inf"), float("nan"), "100"])
def test_invalid_hourly_label_rejected(rate):
    fields = synthetic_row(1, 100).model_dump() | {"observed_lkr_per_hour": rate}
    with pytest.raises(ValidationError):
        PaymentObservation.model_validate(fields)
