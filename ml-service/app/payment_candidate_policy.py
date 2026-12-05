"""Conservative checks for offline payment candidate preparation.

These helpers do not approve training or verify respondent evidence.
Unknown values remain unknown.
"""

import calendar
import re
from datetime import date, datetime
from decimal import Decimal
from typing import NamedTuple


POLICY_VERSION = "payment-candidate-policy-v1"

CATEGORIES = frozenset({
    "EVENTS_PROMOTIONS", "FOOD_HOSPITALITY", "RETAIL_SALES",
    "DELIVERY_TRANSPORT", "EDUCATION", "PHOTO_VIDEO", "DESIGN_CONTENT",
    "IT_SOFTWARE", "ADMIN_DATA_ENTRY",
})

NUMBER_PATTERN = (
    r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)"
    r"(?:\.[0-9]+)?"
)

MONEY_FIELDS = {
    "corrected_agreed_lkr",
    "corrected_received_lkr",
    "corrected_deductions_lkr",
    "corrected_reimbursements_lkr",
    "corrected_unreimbursed_costs_lkr",
}

NUMERIC_FIELDS = MONEY_FIELDS | {
    "corrected_hours",
    "corrected_days",
    "corrected_experience_months",
}

WHOLE_NUMBER_FIELDS = {
    "corrected_days",
    "corrected_experience_months",
}


class CorrectionResult(NamedTuple):
    accepted: bool
    value: str | None
    reason: str


def decimal_text(number):
    """Format a Decimal without rounding or scientific notation."""
    text = format(number, "f")

    if "." in text:
        text = text.rstrip("0").rstrip(".")

    return text


def normalize_work_month(value):
    """Accept only an unambiguous year followed by month."""
    if not isinstance(value, str) or len(value) > 100:
        return None

    match = re.fullmatch(
        r"\s*([0-9]{4})\s*[-/]\s*([0-9]{1,2})\s*",
        value,
    )

    if match is None:
        return None

    year = int(match.group(1))
    month = int(match.group(2))

    try:
        date(year, month, 1)
    except ValueError:
        return None

    return f"{year:04d}-{month:02d}"


def parse_source_number(field, original):
    """Remove compatible explicit wrappers around one number.

    Does not interpret ranges, rates, missing markers or conversions
    between different units.
    """
    if (
        field not in NUMERIC_FIELDS
        or not isinstance(original, str)
        or len(original) > 100
    ):
        return None

    if field in MONEY_FIELDS:
        pattern = (
            rf"\s*(?:(?:LKR|Rs\.?)\s*)?"
            rf"(?P<number>{NUMBER_PATTERN})"
            rf"\s*(?:/=)?\s*"
        )
    elif field == "corrected_hours":
        pattern = (
            rf"\s*(?:පැය\s*)?"
            rf"(?P<number>{NUMBER_PATTERN})"
            rf"\s*(?:hours?|පැය)?\s*"
        )
    elif field == "corrected_days":
        pattern = (
            rf"\s*(?:දින\s*)?"
            rf"(?P<number>{NUMBER_PATTERN})"
            rf"\s*(?:days?|දින)?\s*"
        )
    else:
        # Experience is requested in months. A value such as "1 day"
        # cannot be converted to months by this formatting helper.
        pattern = (
            rf"\s*(?:මාස\s*)?"
            rf"(?P<number>{NUMBER_PATTERN})"
            rf"\s*(?:months?|මාස)?\s*"
        )

    match = re.fullmatch(pattern, original, re.IGNORECASE)

    if match is None:
        return None

    number = Decimal(match.group("number").replace(",", ""))

    if not number.is_finite() or number < 0:
        return None

    if (
        field in WHOLE_NUMBER_FIELDS
        and number != number.to_integral_value()
    ):
        return None

    return number


def check_formatting_correction(field, original, proposed):
    """Check a proposed override without changing the original answer.

    Acceptance means formatting equivalence only. It does not establish
    that the answer is true, consistent or suitable for the target.
    """
    if not isinstance(proposed, str):
        return CorrectionResult(
            False, None, "CORRECTION_MUST_BE_TEXT"
        )

    if proposed == "":
        return CorrectionResult(
            False, None, "NO_CORRECTION_PROPOSED"
        )

    if len(proposed) > 100:
        return CorrectionResult(
            False, None, "CORRECTION_TOO_LONG"
        )

    if field == "corrected_work_month":
        normalized = normalize_work_month(original)

        if normalized is None:
            return CorrectionResult(
                False,
                None,
                "ORIGINAL_MONTH_REQUIRES_CLARIFICATION",
            )

        if proposed != normalized:
            return CorrectionResult(
                False,
                None,
                "CORRECTION_CHANGES_ORIGINAL_MEANING",
            )

        return CorrectionResult(
            True,
            normalized,
            "UNAMBIGUOUS_MONTH_FORMATTING",
        )

    if field not in NUMERIC_FIELDS:
        return CorrectionResult(
            False,
            None,
            "CORRECTION_REQUIRES_SEPARATE_POLICY",
        )

    if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", proposed) is None:
        return CorrectionResult(
            False,
            None,
            "INVALID_CORRECTION_NUMBER_FORMAT",
        )

    proposed_number = Decimal(proposed)

    if (
        field in WHOLE_NUMBER_FIELDS
        and proposed_number != proposed_number.to_integral_value()
    ):
        return CorrectionResult(
            False, None, "WHOLE_NUMBER_REQUIRED"
        )

    original_number = parse_source_number(field, original)

    if original_number is None:
        return CorrectionResult(
            False,
            None,
            "ORIGINAL_VALUE_REQUIRES_CLARIFICATION",
        )

    if original_number != proposed_number:
        return CorrectionResult(
            False,
            None,
            "CORRECTION_CHANGES_ORIGINAL_MEANING",
        )

    return CorrectionResult(
        True,
        decimal_text(original_number),
        "EXPLICIT_NUMBER_FORMATTING_ONLY",
    )


def parse_submission_date(value, timestamp_format):
    """Parse using a caller-configured format, never inferred ordering.

    The caller must select the format and date interpretation from the
    original survey export settings. This does not establish provenance.
    """
    if not isinstance(value, str) or len(value) > 100:
        return None

    if (
        not isinstance(timestamp_format, str)
        or len(timestamp_format) > 100
        or not all(
            token in timestamp_format
            for token in ("%Y", "%m", "%d")
        )
    ):
        return None

    try:
        submitted = datetime.strptime(value, timestamp_format)
    except ValueError:
        return None

    return submitted.date()


def six_month_cutoff(submitted):
    """Subtract six calendar months, clamping to the last valid day."""
    if type(submitted) is not date:
        raise ValueError("Submission must be a date.")

    month_index = submitted.year * 12 + submitted.month - 1 - 6
    year, month_zero_based = divmod(month_index, 12)
    month = month_zero_based + 1

    if year < 1:
        raise ValueError("Submission date is outside the supported range.")

    day = min(
        submitted.day,
        calendar.monthrange(year, month)[1],
    )

    return date(year, month, day)


def classify_work_month(work_month, submitted):
    """Check an entire reported month against the submission window.

    Boundary months require an exact work date. A current-month answer
    is not automatically assumed to precede submission.
    """
    if type(submitted) is not date:
        return "SUBMISSION_DATE_UNRESOLVED"

    normalized = normalize_work_month(work_month)

    if normalized is None:
        return "WORK_MONTH_UNRESOLVED"

    try:
        cutoff = six_month_cutoff(submitted)
    except ValueError:
        return "SUBMISSION_DATE_UNRESOLVED"

    year, month = map(int, normalized.split("-"))
    start = date(year, month, 1)
    end = date(
        year,
        month,
        calendar.monthrange(year, month)[1],
    )

    if end < cutoff:
        return "OUTSIDE_SIX_MONTH_WINDOW"

    if start > submitted:
        return "FUTURE_MONTH"

    if start >= cutoff and end <= submitted:
        return "WITHIN_WINDOW_BY_MONTH"

    return "BOUNDARY_MONTH_REQUIRES_DAY"
