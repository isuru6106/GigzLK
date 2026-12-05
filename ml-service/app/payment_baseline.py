"""Shared received-pay label and median rules."""

from decimal import Decimal, InvalidOperation
from math import isfinite
from statistics import median as statistics_median

TARGET = "SELF_REPORTED_WORK_PAYMENT_RECEIVED_PER_ACTUAL_HOUR_LKR"
MIN_CATEGORY_RECORDS = 3


def positive(value):
    try:
        amount = Decimal(value)
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError("Invalid numeric label") from None
    if not amount.is_finite() or amount <= 0:
        raise ValueError("Labels and hours must be finite and positive")
    return amount


def candidate_hourly_target(record):
    if record.get("source_type") != "SURVEY_SELF_REPORTED":
        raise ValueError("Only self-reported actual-pay records are accepted")
    if record.get("pilot_actual_eligible") != "true":
        raise ValueError("Input contains a record held for review")
    if record.get("recency_status") != "WITHIN_WINDOW_BY_MONTH":
        raise ValueError("Input contains an unresolved or out-of-window date")
    if record.get("payment_status") != "PAID_IN_FULL" or record.get("pay_recipient_basis") != "PER_WORKER":
        raise ValueError("Input payment is not individual and settled")
    try:
        rate = float(positive(record["actual_received_lkr"]) / positive(record["paid_hours"]))
    except (ArithmeticError, KeyError):
        raise ValueError("Invalid hourly label") from None
    if not isfinite(rate) or rate <= 0:
        raise ValueError("Hourly label must be finite and positive")
    return rate


def supported_category_median(targets):
    return median(targets) if len(targets) >= MIN_CATEGORY_RECORDS else None


def median(values):
    """Compute a finite midpoint without overflowing float addition."""
    return float(statistics_median([Decimal(str(value)) for value in values]))