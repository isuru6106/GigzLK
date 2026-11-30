"""Stage worker-survey-review-v1 records for OFFLINE payment review.

Standard library only. Does not approve training, infer freshness, adapt
advertisements or create CSV input accepted by train-payment-baseline.py.
"""

import argparse
import hashlib
import json
import re
from collections import Counter
from datetime import date
from decimal import Decimal
from pathlib import Path


PRIVATE_ROOT = Path(__file__).resolve().parents[1] / "data"
MAX_BYTES = 25_000_000
MAX_RECORDS = 5000
VERSION = "payment-review-preparation-v1"
DECIMAL = re.compile(r"[0-9]+(?:\.[0-9]+)?")
BASE_FLAGS = {
    "SELF_REPORTED_NOT_INDEPENDENTLY_VERIFIED",
    "MANUAL_REVIEW_REQUIRED",
    "TRAINING_TARGET_NOT_APPROVED",
    "FREE_TEXT_OMITTED_PENDING_PRIVACY_REVIEW",
}
CATEGORIES = {
    "EVENTS_PROMOTIONS", "FOOD_HOSPITALITY", "RETAIL_SALES",
    "DELIVERY_TRANSPORT", "EDUCATION", "PHOTO_VIDEO", "DESIGN_CONTENT",
    "IT_SOFTWARE", "ADMIN_DATA_ENTRY",
}
ENUMS = {
    "work_type": {"SINGLE_SHIFT_OR_DAY", "MULTIPLE_SHIFTS_OR_DAYS",
                  "PROJECT", "ONGOING_PART_TIME", "OTHER", "UNKNOWN"},
    "category": CATEGORIES | {"OTHER", "UNKNOWN"},
    "work_mode": {"ONSITE", "REMOTE", "HYBRID", "OTHER", "UNKNOWN"},
    "experience_required": {"YES", "NO", "UNKNOWN"},
    "pay_basis": {"HOUR", "SHIFT_OR_DAY", "WEEK", "MONTH", "PROJECT",
                  "OTHER", "UNKNOWN"},
    "own_payment": {"YES", "TEAM_ONLY", "UNKNOWN"},
    "payment_status": {"PAID_IN_FULL", "PARTIALLY_PAID", "NOT_PAID", "UNKNOWN"},
    "deductions_status": {"YES", "NO", "UNKNOWN"},
}
MONEY_FIELDS = (
    "agreed_lkr", "received_lkr", "deductions_lkr", "reimbursements_lkr",
    "unreimbursed_costs_lkr",
)
BOOL_FIELDS = ("job_title_present", "tasks_present", "benefits_answer_present")
FIELDS = {
    "schema_version", "record_id", "source", "currency", "training_eligible",
    "review_status", "district", "work_month", "experience_months", "hours",
    "days", "work_conditions", "quality_flags",
} | set(ENUMS) | set(MONEY_FIELDS) | set(BOOL_FIELDS)


def fail():
    raise ValueError("Invalid normalized survey schema or field value.")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail()
        result[key] = value
    return result


def reject_constant(_value):
    fail()


def numeric(value):
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 100:
        fail()
    if DECIMAL.fullmatch(value) is None:
        fail()
    return Decimal(value)


def validate(record):
    if not isinstance(record, dict) or set(record) != FIELDS:
        fail()
    if (
        record["schema_version"] != "worker-survey-review-v1"
        or record["source"] != "WORKER_SURVEY"
        or record["currency"] != "LKR"
        or record["training_eligible"] is not False
        or record["review_status"] != "PENDING"
    ):
        fail()
    if not isinstance(record["record_id"], str):
        fail()
    if re.fullmatch(r"[0-9a-f]{64}", record["record_id"]) is None:
        fail()
    for field in BOOL_FIELDS:
        if type(record[field]) is not bool:
            fail()
    for field, choices in ENUMS.items():
        if not isinstance(record[field], str) or record[field] not in choices:
            fail()
    district = record["district"]
    if not isinstance(district, str) or re.fullmatch(r"[A-Z_]{1,40}", district) is None:
        fail()
    month = record["work_month"]
    if month is not None:
        if not isinstance(month, str) or re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", month) is None:
            fail()
        if month.startswith("0000"):
            fail()
        date.fromisoformat(month + "-01")
    for field in ("days", "experience_months"):
        value = record[field]
        if value is not None and (type(value) is not int or value < 0 or value > 1_000_000):
            fail()
    for field in ("hours",) + MONEY_FIELDS:
        numeric(record[field])
    for field in ("quality_flags", "work_conditions"):
        values = record[field]
        if not isinstance(values, list) or len(values) > 100:
            fail()
        if any(not isinstance(v, str) or len(v) > 120 for v in values):
            fail()
    if any(re.fullmatch(r"[A-Z][A-Z0-9_]*", v) is None for v in record["quality_flags"]):
        fail()
    if not BASE_FLAGS.difference({"FREE_TEXT_OMITTED_PENDING_PRIVACY_REVIEW"}).issubset(record["quality_flags"]):
        fail()
    allowed_conditions = {"night work", "weekend or public-holiday work", "overtime", "none", "not sure"}
    if not set(record["work_conditions"]).issubset(allowed_conditions):
        fail()


def blocking_reasons(record):
    """Numeric consistency only; an empty list does NOT approve a label."""
    reasons = set()
    if set(record["quality_flags"]) - BASE_FLAGS:
        reasons.add("UPSTREAM_REVIEW_FLAGS")
    if record["category"] not in CATEGORIES:
        reasons.add("CATEGORY_REQUIRES_REVIEW")
    if record["own_payment"] != "YES":
        reasons.add("INDIVIDUAL_PAYMENT_NOT_IDENTIFIED")
    if record["payment_status"] != "PAID_IN_FULL":
        reasons.add("PAYMENT_NOT_SETTLED")
    if record["work_month"] is None:
        reasons.add("WORK_MONTH_UNKNOWN")
    hours = numeric(record["hours"])
    received = numeric(record["received_lkr"])
    days = record["days"]
    if hours is None or hours <= 0:
        reasons.add("POSITIVE_HOURS_REQUIRED")
    if received is None or received <= 0:
        reasons.add("POSITIVE_RECEIVED_PAYMENT_REQUIRED")
    if days is None or days <= 0:
        reasons.add("POSITIVE_WORKED_DAYS_REQUIRED")
    if hours is not None and days is not None and hours > days * 24:
        reasons.add("HOURS_EXCEED_DAYS")
    basis = record["pay_basis"]
    if basis in {"OTHER", "UNKNOWN"}:
        reasons.add("PAY_BASIS_REQUIRES_REVIEW")
    if basis == "HOUR" and hours != 1:
        reasons.add("ONE_HOUR_PERIOD_CONFLICT")
    if basis == "SHIFT_OR_DAY" and days != 1:
        reasons.add("SINGLE_SHIFT_PERIOD_CONFLICT")
    if basis == "WEEK" and days is not None and days > 7:
        reasons.add("DAYS_EXCEED_WEEK")
    if basis == "MONTH" and days is not None and days > 31:
        reasons.add("DAYS_EXCEED_MONTH")
    agreed = numeric(record["agreed_lkr"])
    deduction = numeric(record["deductions_lkr"])
    status = record["deductions_status"]
    if agreed is None or status == "UNKNOWN":
        reasons.add("PAYMENT_RECONCILIATION_REQUIRES_REVIEW")
    if status == "YES" and deduction is None:
        reasons.add("DEDUCTION_AMOUNT_UNKNOWN")
    if status == "NO" and deduction not in (None, Decimal(0)):
        reasons.add("CONTRADICTORY_DEDUCTIONS")
    if agreed is not None and received is not None:
        expected = agreed if status == "NO" else (
            agreed - deduction if status == "YES" and deduction is not None else None
        )
        if expected is not None and expected != received:
            reasons.add("PAYMENT_DOES_NOT_RECONCILE")
    if record["experience_required"] == "NO" and record["experience_months"] not in (None, 0):
        reasons.add("CONTRADICTORY_EXPERIENCE_REQUIREMENT")
    conditions = record["work_conditions"]
    if len(set(conditions)) > 1 and set(conditions) & {"none", "not sure"}:
        reasons.add("CONTRADICTORY_WORK_CONDITIONS")
    return sorted(reasons)


def prepare(source, destination):
    if destination.exists():
        raise ValueError("Output already exists; choose a new directory.")
    with source.open("rb") as handle:
        raw = handle.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Normalized input exceeds the 25 MB limit.")
    records, seen = [], set()
    for line in raw.decode("utf-8-sig").splitlines():
        if not line.strip():
            continue
        if len(records) >= MAX_RECORDS:
            raise ValueError("Normalized input exceeds the 5,000-record limit.")
        try:
            record = json.loads(line, object_pairs_hook=unique_object, parse_constant=reject_constant)
        except (ValueError, RecursionError):
            raise ValueError("Invalid normalized JSON record.") from None
        validate(record)
        if record["record_id"] in seen:
            raise ValueError("Duplicate record IDs; review the import.")
        seen.add(record["record_id"])
        records.append(record)
    if not records:
        raise ValueError("Normalized input has no records.")

    candidates, queue, counts = [], [], Counter()
    for record in records:
        reasons = blocking_reasons(record)
        counts.update(reasons)
        if not reasons:
            candidates.append(record)
        queue.append({
            "record_id": record["record_id"],
            "numeric_candidate": not reasons,
            "blocking_reasons": reasons,
            "review_status": "PENDING",
            "training_eligible": False,
            "required_review": ["SOURCE_AND_CONSENT_PROVENANCE", "WORK_DATE_AND_RECENCY",
                                "SAME_PERIOD_HOURS_AND_PAYMENT", "PAY_COMPONENTS_AND_BENEFITS",
                                "DUPLICATES_AND_GROUPING", "TARGET_AND_PERMITTED_DATA_USE"],
        })
    summary = {
        "schema_version": VERSION,
        "input_sha256": hashlib.sha256(raw).hexdigest(),
        "records_read": len(records),
        "numeric_candidate_records": len(candidates),
        "blocked_records": len(records) - len(candidates),
        "pending_review_records": len(records),
        "blocking_reason_counts": dict(sorted(counts.items())),
        "training_approved_records": 0,
        "recency_verified": False,
        "baseline_input_created": False,
        "production_ready": False,
    }
    destination.mkdir(parents=True, exist_ok=False)
    for name, rows in (("numeric-candidates.jsonl", candidates), ("review-queue.jsonl", queue)):
        with (destination / name).open("x", encoding="utf-8", newline="\n") as handle:
            for row in rows:
                handle.write(json.dumps(row, sort_keys=True, allow_nan=False) + "\n")
    with (destination / "quality-summary.json").open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(summary, indent=2, sort_keys=True, allow_nan=False) + "\n")
    return summary


def private_path(value):
    path = Path(value).resolve()
    root = PRIVATE_ROOT.resolve()
    if root not in path.parents:
        raise ValueError("Input and output must be beneath ml-service/data/.")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()
    summary = prepare(private_path(args.input), private_path(args.output_dir))
    print(f"Records checked: {summary['records_read']}")
    print(f"Numeric candidates awaiting review: {summary['numeric_candidate_records']}")
    print(f"Blocked by consistency checks: {summary['blocked_records']}")
    print("Training-approved records: 0. Freshness is not verified.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, UnicodeError):
        raise SystemExit("Payment preparation failed; check schema, private paths and output directory.") from None
