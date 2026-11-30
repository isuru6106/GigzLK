"""Synthetic tests for payment correction and date-window policy."""

from datetime import date, datetime
from decimal import Decimal

import pytest

from app.payment_candidate_policy import (
    check_formatting_correction,
    classify_work_month,
    decimal_text,
    normalize_work_month,
    parse_source_number,
    parse_submission_date,
    six_month_cutoff,
)


@pytest.mark.parametrize(
    "original,expected",
    [
        ("2026-10", "2026-10"),
        ("2026-4", "2026-04"),
        ("2026/11", "2026-11"),
        ("2026 - 08", "2026-08"),
        (" 2026- 11 ", "2026-11"),
    ],
)
def test_unambiguous_month_formatting(original, expected):
    assert normalize_work_month(original) == expected


@pytest.mark.parametrize(
    "original",
    [
        None,
        "",
        "unknown",
        "0000-01",
        "2026-00",
        "2026-13",
        "10/2026",
        "2026-01-today",
        "2025-06 - 2026-02",
        "2026-10-15",
        202610,
    ],
)
def test_ambiguous_or_invalid_months_remain_unknown(original):
    assert normalize_work_month(original) is None


@pytest.mark.parametrize(
    "field,original,proposed,expected",
    [
        ("corrected_work_month", "2026-4", "2026-04", "2026-04"),
        ("corrected_hours", "10 Hours", "10", "10"),
        ("corrected_hours", "පැය 9", "9", "9"),
        ("corrected_hours", "7.50 hours", "7.5", "7.5"),
        ("corrected_days", "2 days", "2", "2"),
        ("corrected_days", "දින 2", "2", "2"),
        ("corrected_experience_months", "12months", "12", "12"),
        ("corrected_experience_months", "මාස 2", "2", "2"),
        ("corrected_agreed_lkr", "Rs 1000", "1000", "1000"),
        ("corrected_received_lkr", "LKR 1,500.00", "1500", "1500"),
        ("corrected_agreed_lkr", "3000/=", "3000", "3000"),
        ("corrected_deductions_lkr", "0", "0", "0"),
        ("corrected_reimbursements_lkr", "150.00", "150", "150"),
        ("corrected_unreimbursed_costs_lkr", "1000/=", "1000", "1000"),
    ],
)
def test_meaning_preserving_corrections(
    field, original, proposed, expected
):
    result = check_formatting_correction(
        field, original, proposed
    )

    assert result.accepted is True
    assert result.value == expected


@pytest.mark.parametrize(
    "field,original,proposed",
    [
        ("corrected_experience_months", "1 day", "0"),
        ("corrected_experience_months", "-", "0"),
        ("corrected_experience_months", "", "0"),
        ("corrected_experience_months", "No", "0"),
        ("corrected_hours", "5-10hours", "7.5"),
        ("corrected_hours", "5-10hours", "5"),
        ("corrected_days", "08 Months", "8"),
        ("corrected_received_lkr", "", "4000"),
        ("corrected_received_lkr", "unknown", "0"),
        ("corrected_agreed_lkr", "15 per bundle", "15"),
        ("corrected_agreed_lkr", "දිනකට 3800", "3800"),
        ("corrected_agreed_lkr", "3000 per day", "6000"),
        ("corrected_hours", "Rs 8", "8"),
        ("corrected_received_lkr", "8 hours", "8"),
        ("corrected_work_month", "2026-10", "2026-09"),
        ("corrected_work_month", "2026-4", "2026-4"),
        ("corrected_category", "Wall painting", "OTHER"),
        ("corrected_pay_basis", "One shift or day", "PROJECT"),
    ],
)
def test_unsupported_interpretations_are_not_applied(
    field, original, proposed
):
    result = check_formatting_correction(
        field, original, proposed
    )

    assert result.accepted is False
    assert result.value is None


@pytest.mark.parametrize(
    "proposed",
    [
        None,
        8,
        True,
        "",
        "NaN",
        "Infinity",
        "-8",
        "1e3",
        "8,000",
        " 8 ",
        "=4+4",
        "8" * 101,
    ],
)
def test_invalid_proposed_values_rejected(proposed):
    result = check_formatting_correction(
        "corrected_hours", "8", proposed
    )

    assert result.accepted is False
    assert result.value is None


def test_changed_numeric_value_rejected():
    result = check_formatting_correction(
        "corrected_received_lkr", "4000", "4500"
    )

    assert result.accepted is False
    assert result.reason == "CORRECTION_CHANGES_ORIGINAL_MEANING"


@pytest.mark.parametrize(
    "field,original,proposed",
    [
        ("corrected_days", "1.5 days", "1.5"),
        ("corrected_experience_months", "1.5 months", "1.5"),
    ],
)
def test_fractional_whole_number_fields_rejected(
    field, original, proposed
):
    result = check_formatting_correction(
        field, original, proposed
    )

    assert result.accepted is False


def test_decimal_formatting_preserves_precision():
    value = Decimal("123456789012345678901234567890.123456789")

    assert decimal_text(value) == (
        "123456789012345678901234567890.123456789"
    )
    assert decimal_text(Decimal("1500.00")) == "1500"
    assert decimal_text(Decimal("0.00")) == "0"


@pytest.mark.parametrize(
    "original",
    ["NaN", "Infinity", "-1", "1e3", "1,00", None],
)
def test_source_number_rejects_invalid_values(original):
    assert parse_source_number(
        "corrected_received_lkr", original
    ) is None


def test_formatting_acceptance_is_not_payment_eligibility():
    result = check_formatting_correction(
        "corrected_hours", "0 hours", "0"
    )

    # The helper checks equivalent formatting only. A later payment
    # check must reject zero hours as a label denominator.
    assert result.accepted is True
    assert result.value == "0"
    assert result.reason == "EXPLICIT_NUMBER_FORMATTING_ONLY"


def test_timestamp_uses_explicit_day_month_order():
    value = "04/05/2026 10:30:00"

    assert parse_submission_date(
        value, "%d/%m/%Y %H:%M:%S"
    ) == date(2026, 5, 4)

    assert parse_submission_date(
        value, "%m/%d/%Y %H:%M:%S"
    ) == date(2026, 4, 5)


@pytest.mark.parametrize(
    "value,format_string",
    [
        ("2026-11-23", "%Y-%m-%d"),
        ("23/11/2026 10:30:00", "%d/%m/%Y %H:%M:%S"),
    ],
)
def test_supported_explicit_timestamp_formats(value, format_string):
    assert parse_submission_date(
        value, format_string
    ) == date(2026, 11, 23)


@pytest.mark.parametrize(
    "value,format_string",
    [
        ("2026-02-30", "%Y-%m-%d"),
        ("23/11/2026", "%m/%d/%Y"),
        ("2026-11", "%Y-%m"),
        ("23/11/26", "%d/%m/%y"),
        ("2026-11-23", "%Y-%m-%d %Q"),
        ("unknown", "%Y-%m-%d"),
        (None, "%Y-%m-%d"),
        ("2026-11-23", None),
    ],
)
def test_unresolved_timestamp_is_not_guessed(value, format_string):
    assert parse_submission_date(value, format_string) is None


@pytest.mark.parametrize(
    "submitted,expected",
    [
        (date(2026, 11, 23), date(2026, 5, 23)),
        (date(2026, 1, 31), date(2025, 7, 31)),
        (date(2024, 8, 31), date(2024, 2, 29)),
        (date(2023, 8, 31), date(2023, 2, 28)),
    ],
)
def test_six_calendar_month_cutoff(submitted, expected):
    assert six_month_cutoff(submitted) == expected


@pytest.mark.parametrize(
    "submitted",
    [None, "2026-11-23", datetime(2026, 11, 23), date(1, 1, 1)],
)
def test_invalid_cutoff_input_rejected(submitted):
    with pytest.raises(ValueError):
        six_month_cutoff(submitted)


@pytest.mark.parametrize(
    "work_month,expected",
    [
        ("2026-04", "OUTSIDE_SIX_MONTH_WINDOW"),
        ("2026-05", "BOUNDARY_MONTH_REQUIRES_DAY"),
        ("2026-06", "WITHIN_WINDOW_BY_MONTH"),
        ("2026-10", "WITHIN_WINDOW_BY_MONTH"),
        ("2026-11", "BOUNDARY_MONTH_REQUIRES_DAY"),
        ("2026-12", "FUTURE_MONTH"),
        ("2015-12", "OUTSIDE_SIX_MONTH_WINDOW"),
        ("2026-13", "WORK_MONTH_UNRESOLVED"),
        (None, "WORK_MONTH_UNRESOLVED"),
    ],
)
def test_work_month_classification(work_month, expected):
    assert classify_work_month(
        work_month, date(2026, 11, 23)
    ) == expected


def test_submission_month_passes_only_when_entire_month_is_in_window():
    assert classify_work_month(
        "2026-11", date(2026, 11, 30)
    ) == "WITHIN_WINDOW_BY_MONTH"

    assert classify_work_month(
        "2026-11", date(2026, 11, 23)
    ) == "BOUNDARY_MONTH_REQUIRES_DAY"


def test_cutoff_month_start_can_be_fully_within_window():
    assert classify_work_month(
        "2025-12", date(2026, 6, 1)
    ) == "WITHIN_WINDOW_BY_MONTH"


def test_leap_year_boundary_requires_exact_day():
    assert classify_work_month(
        "2024-02", date(2024, 8, 31)
    ) == "BOUNDARY_MONTH_REQUIRES_DAY"


@pytest.mark.parametrize(
    "submitted",
    [None, "2026-11-23", datetime(2026, 11, 23), date(1, 1, 1)],
)
def test_unresolved_submission_prevents_date_acceptance(submitted):
    assert classify_work_month(
        "2026-10", submitted
    ) == "SUBMISSION_DATE_UNRESOLVED"