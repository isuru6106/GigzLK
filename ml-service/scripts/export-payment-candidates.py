"""Export source-bound OFFLINE exploratory received-pay candidates.

Does not approve production training, verify respondent truth,
schedule training or expose an HTTP endpoint.
"""

import argparse
import csv
import hashlib
import io
import json
import runpy
import sys
from collections import Counter
from decimal import Decimal, localcontext
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.payment_candidate_policy import (
    CATEGORIES,
    POLICY_VERSION,
    check_formatting_correction,
    classify_work_month,
    parse_submission_date,
)


FIELD_MAP = {
    "corrected_work_month": "work_month",
    "corrected_category": "category",
    "corrected_experience_months": "experience_months",
    "corrected_pay_basis": "pay_basis",
    "corrected_hours": "hours",
    "corrected_days": "days",
    "corrected_agreed_lkr": "agreed_lkr",
    "corrected_received_lkr": "received_lkr",
    "corrected_deductions_lkr": "deductions_lkr",
    "corrected_reimbursements_lkr": "reimbursements_lkr",
    "corrected_unreimbursed_costs_lkr": "unreimbursed_costs_lkr",
}

SOURCE_FIELD_MAP = {
    "corrected_work_month": "work_month",
    "corrected_category": "category",
    "corrected_experience_months": "experience_months",
    "corrected_pay_basis": "pay_basis",
    "corrected_hours": "hours",
    "corrected_days": "days",
    "corrected_agreed_lkr": "agreed",
    "corrected_received_lkr": "received",
    "corrected_deductions_lkr": "deductions",
    "corrected_reimbursements_lkr": "reimbursements",
    "corrected_unreimbursed_costs_lkr": "unreimbursed_costs",
}

RESOLVED_FLAGS = {
    "work_month": {"INVALID_OR_MISSING_WORK_MONTH"},
    "hours": {"INVALID_HOURS"},
    "days": {"INVALID_DAYS"},
    "experience_months": {"INVALID_EXPERIENCE_MONTHS"},
    "agreed_lkr": {"INVALID_AGREED", "AGREED_PAYMENT_UNKNOWN"},
    "received_lkr": {"INVALID_RECEIVED", "ACTUAL_PAYMENT_UNKNOWN"},
    "deductions_lkr": {"INVALID_DEDUCTIONS"},
    "reimbursements_lkr": {"INVALID_REIMBURSEMENTS"},
    "unreimbursed_costs_lkr": {"INVALID_UNREIMBURSED_COSTS"},
}

NONBLOCKING_FLAGS = {
    "SELF_REPORTED_NOT_INDEPENDENTLY_VERIFIED",
    "MANUAL_REVIEW_REQUIRED",
    "TRAINING_TARGET_NOT_APPROVED",
    "FREE_TEXT_OMITTED_PENDING_PRIVACY_REVIEW",
    "INVALID_EXPERIENCE_MONTHS",
    "UNRECOGNIZED_EXPERIENCE_REQUIRED",
    "INVALID_UNREIMBURSED_COSTS",
    "UNRECOGNIZED_DISTRICT",
    "UNRECOGNIZED_WORK_MODE",
    "UNRECOGNIZED_WORK_TYPE",
}

# Exact known source choices. Arbitrary Other text is not interpreted.
BENEFIT_CHOICES = {
    "None": "NONE",
    "None / කිසිවක් නැත": "NONE",
    "Meals": "MEALS",
    "Meals / ආහාර": "MEALS",
    "Transport provided": "TRANSPORT",
    "Transport provided / ප්‍රවාහන පහසුකම් සලසා දීම": "TRANSPORT",
    "Accommodation": "ACCOMMODATION",
    "Accommodation / නවාතැන් පහසුකම්": "ACCOMMODATION",
}

CSV_FIELDS = (
    "record_id",
    "source_type",
    "category",
    "work_month",
    "recency_status",
    "payment_status",
    "pay_recipient_basis",
    "actual_received_lkr",
    "paid_hours",
    "required_experience_months",
    "reimbursements_lkr",
    "unreimbursed_costs_lkr",
    "reference_group",
    "pilot_actual_eligible",
    "production_training_approved",
    "review_status",
)


def sha256(content):
    return hashlib.sha256(content).hexdigest()


def number(value):
    return None if value is None else Decimal(str(value))


def benefit_tokens(value):
    if not isinstance(value, str) or not value.strip():
        return None

    tokens = []

    for part in value.split(","):
        cleaned = " ".join(part.split())
        token = BENEFIT_CHOICES.get(cleaned)

        if token is None:
            return None

        tokens.append(token)

    if len(set(tokens)) != len(tokens):
        return None

    if "NONE" in tokens and len(tokens) != 1:
        return None

    return sorted(tokens)


def load_bound_inputs(source, normalized, review, validator):
    source_bytes = validator["read_bytes"](source)
    normalized_bytes = validator["read_bytes"](normalized)
    review_bytes = validator["read_bytes"](review)

    importer_path = ROOT / "scripts" / "import-worker-survey.py"
    importer = runpy.run_path(str(importer_path))

    regenerated, import_summary = importer["import_csv"](source)
    source_hash = sha256(source_bytes)

    if import_summary["input_sha256"] != source_hash:
        raise ValueError("Source changed during inspection.")

    records = validator["read_normalized"](normalized_bytes)

    if validator["canonical_json"](records) != validator[
        "canonical_json"
    ](regenerated):
        raise ValueError("Normalized source mismatch.")

    if not records:
        raise ValueError("No normalized records.")

    expected = validator["expected_review_rows"](
        source_bytes, records, source_hash, importer
    )
    review_rows = validator["read_review"](review_bytes, expected)

    for row in review_rows:
        if not validator["inspect_review"](row, importer)[
            "structure_valid"
        ]:
            raise ValueError("Review structure must pass first.")

    reader = csv.reader(
        io.StringIO(
            source_bytes.decode("utf-8-sig"),
            newline="",
        ),
        strict=True,
    )
    headers = next(reader)
    mapping = importer["map_headers"](headers)

    timestamp_indices = [
        index
        for index, header in enumerate(headers)
        if header.strip().casefold() == "timestamp"
    ]

    if len(timestamp_indices) != 1:
        raise ValueError("Expected one Timestamp column.")

    raw_by_id = {}

    for row_number, values in enumerate(reader, start=2):
        record_id = sha256(
            f"{source_hash}:{row_number}".encode("utf-8")
        )

        if record_id not in expected:
            continue

        raw_by_id[record_id] = {
            field: values[index].strip()
            for field, index in mapping.items()
        }
        raw_by_id[record_id]["timestamp"] = values[
            timestamp_indices[0]
        ].strip()

    if set(raw_by_id) != set(expected):
        raise ValueError("Missing raw source records.")

    hashes = {
        "source_csv_sha256": source_hash,
        "normalized_sha256": sha256(normalized_bytes),
        "review_csv_sha256": sha256(review_bytes),
        "importer_sha256": sha256(importer_path.read_bytes()),
    }

    return records, review_rows, raw_by_id, hashes


def apply_formatting(record, raw, review):
    prepared = dict(record)
    active_flags = set(record["quality_flags"])
    audit = []
    blockers = []

    for correction_field, target_field in FIELD_MAP.items():
        proposed = review[correction_field]

        if proposed == "":
            continue

        original = raw[SOURCE_FIELD_MAP[correction_field]]
        result = check_formatting_correction(
            correction_field, original, proposed
        )

        audit.append({
            "field": target_field,
            "accepted": result.accepted,
            "reason": result.reason,
            "normalized_value": result.value,
        })

        if not result.accepted:
            blockers.append(
                "UNSUPPORTED_CORRECTION_" + target_field.upper()
            )
            continue

        value = result.value

        if target_field in {"days", "experience_months"}:
            value = int(Decimal(value))

        prepared[target_field] = value
        active_flags -= RESOLVED_FLAGS.get(target_field, set())

    return prepared, active_flags, audit, blockers


def payment_blockers(record):
    reasons = []

    if record["own_payment"] != "YES":
        reasons.append("INDIVIDUAL_PAYMENT_NOT_IDENTIFIED")

    if record["payment_status"] != "PAID_IN_FULL":
        reasons.append("PAYMENT_NOT_SETTLED")

    if record["category"] not in CATEGORIES:
        reasons.append("CATEGORY_REQUIRES_REVIEW")

    hours = number(record["hours"])
    days = record["days"]
    received = number(record["received_lkr"])
    agreed = number(record["agreed_lkr"])
    deduction = number(record["deductions_lkr"])

    if hours is None or hours <= 0:
        reasons.append("POSITIVE_HOURS_REQUIRED")

    if days is None or days <= 0:
        reasons.append("POSITIVE_DAYS_REQUIRED")

    if received is None or received <= 0:
        reasons.append("POSITIVE_RECEIVED_PAYMENT_REQUIRED")

    if hours is not None and days is not None:
        if hours > days * 24:
            reasons.append("HOURS_EXCEED_DAYS")

    basis = record["pay_basis"]

    if basis not in {"HOUR", "SHIFT_OR_DAY", "WEEK", "MONTH", "PROJECT"}:
        reasons.append("PAY_BASIS_REQUIRES_REVIEW")

    if basis == "HOUR" and hours != 1:
        reasons.append("ONE_HOUR_PERIOD_CONFLICT")

    if basis == "SHIFT_OR_DAY" and days != 1:
        reasons.append("SINGLE_SHIFT_PERIOD_CONFLICT")

    if basis == "WEEK" and days is not None and days > 7:
        reasons.append("DAYS_EXCEED_WEEK")

    if basis == "MONTH" and days is not None and days > 31:
        reasons.append("DAYS_EXCEED_MONTH")

    status = record["deductions_status"]

    if agreed is None or status not in {"YES", "NO"}:
        reasons.append("PAYMENT_RECONCILIATION_UNRESOLVED")

    if status == "YES" and deduction is None:
        reasons.append("DEDUCTION_AMOUNT_UNKNOWN")

    if status == "NO" and deduction not in (None, Decimal(0)):
        reasons.append("CONTRADICTORY_DEDUCTIONS")

    with localcontext() as context:
        context.prec = 256

        expected = None

        if agreed is not None:
            if status == "NO":
                expected = agreed
            elif status == "YES" and deduction is not None:
                expected = agreed - deduction

        if expected is not None and received is not None:
            if expected != received:
                reasons.append("PAYMENT_DOES_NOT_RECONCILE")

    return reasons


def evaluate_record(record, raw, review, timestamp_format):
    record_id = record["record_id"]
    decision = review["review_decision"]

    outcome = {
        "record_id": record_id,
        "review_decision": decision,
        "status": "HELD",
        "reasons": [],
        "formatting_audit": [],
        "original_quality_flags": record["quality_flags"],
        "production_training_approved": False,
    }

    if decision == "EXCLUDE":
        outcome.update(
            status="EXCLUDED",
            reasons=["REVIEW_DECISION_EXCLUDE"],
        )
        return None, outcome

    if decision != "REVIEWED_FOR_FOLLOWUP":
        outcome["reasons"] = ["REVIEW_NOT_READY_FOR_EVALUATION"]
        return None, outcome

    prepared, active_flags, audit, reasons = apply_formatting(
        record, raw, review
    )
    outcome["formatting_audit"] = audit

    submitted = parse_submission_date(
        raw["timestamp"], timestamp_format
    )
    recency = classify_work_month(
        prepared["work_month"], submitted
    )
    outcome["recency_status"] = recency

    if recency != "WITHIN_WINDOW_BY_MONTH":
        reasons.append(recency)

    tokens = benefit_tokens(raw["benefits"])
    reimbursement = number(prepared["reimbursements_lkr"])

    components_clear = (
        tokens is not None
        and bool(review["benefits_payment_separation_notes"].strip())
        and reimbursement in (None, Decimal(0))
        and "INVALID_REIMBURSEMENTS" not in active_flags
    )

    if components_clear:
        active_flags.discard("BENEFITS_REQUIRE_SEPARATE_REVIEW")
    else:
        reasons.append("PAYMENT_COMPONENTS_REQUIRE_CLARIFICATION")

    reasons.extend(payment_blockers(prepared))

    if active_flags - NONBLOCKING_FLAGS:
        reasons.append("UNRESOLVED_RELEVANT_SOURCE_FLAGS")

    outcome["remaining_quality_flags"] = sorted(active_flags)
    outcome["reasons"] = sorted(set(reasons))

    if outcome["reasons"]:
        return None, outcome

    # No invented zero values for missing optional fields.
    candidate = {
        "record_id": record_id,
        "source_type": "SURVEY_SELF_REPORTED",
        "category": prepared["category"],
        "work_month": prepared["work_month"],
        "recency_status": recency,
        "payment_status": prepared["payment_status"],
        "pay_recipient_basis": "PER_WORKER",
        "actual_received_lkr": prepared["received_lkr"],
        "paid_hours": prepared["hours"],
        "required_experience_months": prepared["experience_months"],
        "reimbursements_lkr": prepared["reimbursements_lkr"],
        "unreimbursed_costs_lkr": prepared["unreimbursed_costs_lkr"],
        "reference_group": record_id,
        "pilot_actual_eligible": "true",
        "production_training_approved": "false",
        "review_status": "EXPLORATORY_CANDIDATE",
    }

    outcome["status"] = "EXPLORATORY_CANDIDATE"
    return candidate, outcome


def evaluate_bound_candidates(source, normalized, review, timestamp_format):
    # Require a complete, explicitly configured timestamp format.
    probe = "2026-11-23"
    if not isinstance(timestamp_format, str) or not all(
        token in timestamp_format
        for token in ("%Y", "%m", "%d")
    ):
        raise ValueError("A complete timestamp format is required.")

    validator_path = ROOT / "scripts" / "validate-payment-review.py"
    validator = runpy.run_path(str(validator_path))

    records, reviews, raw_records, hashes = load_bound_inputs(
        source, normalized, review, validator
    )
    hashes["validator_sha256"] = sha256(validator_path.read_bytes())
    reviews_by_id = {
        row["record_id"]: row
        for row in reviews
    }

    candidates = []
    outcomes = []

    for record in records:
        candidate, outcome = evaluate_record(
            record,
            raw_records[record["record_id"]],
            reviews_by_id[record["record_id"]],
            timestamp_format,
        )
        outcomes.append(outcome)

        if candidate is not None:
            candidates.append((candidate, raw_records[record["record_id"]]))

    return candidates, outcomes, hashes


def export_candidates(
    source, normalized, review, destination, timestamp_format
):
    if destination.exists():
        raise ValueError("Output directory already exists.")

    evaluated, outcomes, hashes = evaluate_bound_candidates(
        source, normalized, review, timestamp_format
    )
    candidates = [candidate for candidate, _ in evaluated]

    status_counts = Counter(
        outcome["status"]
        for outcome in outcomes
    )
    reason_counts = Counter(
        reason
        for outcome in outcomes
        for reason in outcome["reasons"]
    )

    policy_path = ROOT / "app" / "payment_candidate_policy.py"
    policy_doc = ROOT.parent / "docs" / "ml" / (
        "payment-candidate-policy-v1.md"
    )

    summary = {
        "schema_version": "payment-candidate-export-v1",
        "policy_version": POLICY_VERSION,
        **hashes,
        "policy_code_sha256": sha256(policy_path.read_bytes()),
        "policy_document_sha256": sha256(policy_doc.read_bytes()),
        "exporter_sha256": sha256(Path(__file__).read_bytes()),
        "timestamp_format": timestamp_format,
        "records_read": len(outcomes),
        "candidate_records": len(candidates),
        "status_counts": dict(sorted(status_counts.items())),
        "reason_counts": dict(sorted(reason_counts.items())),
        "all_records_accounted_for": (
            sum(status_counts.values()) == len(outcomes)
        ),
        "production_training_approved_records": 0,
        "respondent_truth_verified": False,
        "independent_respondent_grouping_available": False,
        "production_ready": False,
        "limitations": [
            "Self-reported answers are not independently verified.",
            "Formatting equivalence is not factual verification.",
            "Timestamp interpretation requires correct export settings.",
            "Boundary months need exact work dates.",
            "Monetary extras and unknown benefit choices remain held.",
            "Optional unknown values remain unknown.",
            "Record IDs do not establish respondent independence.",
            "Candidates are exploratory, not production approved.",
        ],
    }

    destination.mkdir(parents=True, exist_ok=False)

    with (destination / "actual-pay-candidates.csv").open(
        "x", encoding="utf-8-sig", newline=""
    ) as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        writer.writeheader()
        writer.writerows(candidates)

    with (destination / "record-audit.jsonl").open(
        "x", encoding="utf-8", newline="\n"
    ) as handle:
        for outcome in outcomes:
            handle.write(
                json.dumps(outcome, sort_keys=True, allow_nan=False)
                + "\n"
            )

    with (destination / "export-summary.json").open(
        "x", encoding="utf-8", newline="\n"
    ) as handle:
        handle.write(
            json.dumps(
                summary,
                indent=2,
                sort_keys=True,
                allow_nan=False,
            )
            + "\n"
        )

    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--normalized", required=True)
    parser.add_argument("--review", required=True)
    parser.add_argument("--timestamp-format", required=True)
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()

    validator = runpy.run_path(
        str(ROOT / "scripts" / "validate-payment-review.py")
    )
    private_path = validator["private_path"]

    summary = export_candidates(
        private_path(args.source),
        private_path(args.normalized),
        private_path(args.review),
        private_path(args.output_dir),
        args.timestamp_format,
    )

    print(f"Records evaluated: {summary['records_read']}")
    print(f"Exploratory candidates: {summary['candidate_records']}")
    print("Production-approved records: 0.")
    print("No training or live serving was started.")


if __name__ == "__main__":
    try:
        main()
    except (
        ValueError,
        OSError,
        UnicodeError,
        csv.Error,
        RecursionError,
    ):
        raise SystemExit(
            "Candidate export failed. Check source binding, review "
            "structure, private paths and output directory."
        ) from None
