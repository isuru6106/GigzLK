"""Advisory hourly received-pay summaries and a chronological holdout."""

from collections import Counter
from datetime import date
from statistics import mean
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.payment_baseline import MIN_CATEGORY_RECORDS, TARGET, median, supported_category_median
from app.payment_candidate_policy import CATEGORIES
from app.matching_schemas import NonEmptyString

BASELINE_VERSION = "received-hourly-category-median-v1"
LIMITATIONS = (
    "Exploratory self-reported payment after deductions and before unreimbursed costs.",
    "Separate reimbursements, tips and bonuses are excluded by the survey instructions.",
    "A historical point estimate provides no guarantee, range or evidence of production readiness.",
    "Record separation does not establish independent respondents or employers.",
)


class OfflinePaymentModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PaymentSuggestionRequest(OfflinePaymentModel):
    category: Annotated[NonEmptyString, Field(max_length=100)]
    currency: Literal["LKR"] = "LKR"
    pay_unit: Literal["ACTUAL_HOUR"] = "ACTUAL_HOUR"


class PaymentObservation(OfflinePaymentModel):
    record_id: NonEmptyString
    answer_fingerprint: NonEmptyString
    category: NonEmptyString
    work_month: Annotated[date, Field(strict=True)]
    submitted_on: Annotated[date, Field(strict=True)]
    observed_lkr_per_hour: Annotated[float, Field(strict=True, gt=0, allow_inf_nan=False)]

    @field_validator("work_month")
    @classmethod
    def month_start(cls, value):
        if value.day != 1:
            raise ValueError("Work month must be the first day of the month.")
        return value


class PaymentSuggestion(OfflinePaymentModel):
    category: str
    status: Literal["estimated", "unsupported_category", "insufficient_data"]
    amount_lkr_per_actual_hour: float | None = None
    category_training_records: int
    minimum_category_records: int = MIN_CATEGORY_RECORDS
    training_cutoff_exclusive: date
    baseline_version: str = BASELINE_VERSION
    target: str = TARGET
    currency: Literal["LKR"] = "LKR"
    pay_unit: Literal["ACTUAL_HOUR"] = "ACTUAL_HOUR"
    limitations: tuple[str, ...] = LIMITATIONS


def _targets_by_category(rows):
    grouped = {}
    for row in rows:
        grouped.setdefault(row.category, []).append(row.observed_lkr_per_hour)
    return grouped


def _suggest(request, grouped, cutoff):
    targets = grouped.get(request.category, [])
    amount = None
    if request.category not in CATEGORIES:
        status = "unsupported_category"
    else:
        amount = supported_category_median(targets)
        status = "estimated" if amount is not None else "insufficient_data"
    return PaymentSuggestion(
        category=request.category,
        status=status,
        amount_lkr_per_actual_hour=amount,
        category_training_records=len(targets),
        training_cutoff_exclusive=cutoff,
    )


class PaymentEvaluation(OfflinePaymentModel):
    method: Literal["CHRONOLOGICAL_WORK_MONTH_AND_SUBMISSION_HOLDOUT"] = (
        "CHRONOLOGICAL_WORK_MONTH_AND_SUBMISSION_HOLDOUT"
    )
    status: Literal["evaluated", "insufficient_data"]
    cutoff: date
    train_records: int
    test_records: int
    excluded_late_training_records: int
    paired_test_records: int
    abstentions: dict[str, int]
    category_mae_lkr_per_hour: float | None = None
    global_mae_lkr_per_hour: float | None = None


def evaluate_and_suggest(rows, *, cutoff: date, request: PaymentSuggestionRequest):
    """Use one frozen training split for both suggestions and evaluation."""
    if type(cutoff) is not date or cutoff.day != 1:
        raise ValueError("Cutoff must be the first day of a month.")
    ids = set()
    fingerprints = set()
    train = []
    test = []
    late = 0
    for row in rows:
        if row.record_id in ids or row.answer_fingerprint in fingerprints:
            raise ValueError("Duplicate source record or repeated source answers.")
        ids.add(row.record_id)
        fingerprints.add(row.answer_fingerprint)
        if row.work_month > row.submitted_on:
            raise ValueError("Work month cannot follow survey submission.")
        if row.work_month >= cutoff:
            test.append(row)
        elif row.submitted_on < cutoff:
            train.append(row)
        else:
            late += 1

    grouped = _targets_by_category(train)
    suggestion = _suggest(request, grouped, cutoff)
    global_median = median(row.observed_lkr_per_hour for row in train) if train else None
    abstentions = Counter()
    category_errors = []
    global_errors = []
    for row in test:
        candidate = _suggest(PaymentSuggestionRequest(category=row.category), grouped, cutoff)
        if candidate.amount_lkr_per_actual_hour is None:
            abstentions[candidate.status] += 1
            continue
        observed = row.observed_lkr_per_hour
        category_errors.append(abs(observed - candidate.amount_lkr_per_actual_hour))
        global_errors.append(abs(observed - global_median))
    evaluated = len(category_errors) >= MIN_CATEGORY_RECORDS
    return suggestion, PaymentEvaluation(
        status="evaluated" if evaluated else "insufficient_data",
        cutoff=cutoff,
        train_records=len(train),
        test_records=len(test),
        excluded_late_training_records=late,
        paired_test_records=len(category_errors),
        abstentions=dict(sorted(abstentions.items())),
        category_mae_lkr_per_hour=mean(category_errors) if evaluated else None,
        global_mae_lkr_per_hour=mean(global_errors) if evaluated else None,
    )
