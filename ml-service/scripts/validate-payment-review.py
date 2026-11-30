"""Validate a private payment-review worksheet against its source survey.

Standard library only.

Checks source binding, unchanged original answers, review decisions and
correction formats. Does not apply corrections, clear quality flags,
verify evidence, approve training or create baseline input.
"""

import argparse
import csv
import hashlib
import io
import json
import re
import runpy
from collections import Counter
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PRIVATE_ROOT = ROOT / "data"
MAX_BYTES = 10_000_000
MAX_RECORDS = 5000
MAX_CELL_LENGTH = 20_000

DECISIONS = {
    "PENDING",
    "NEEDS_CLARIFICATION",
    "EXCLUDE",
    "REVIEWED_FOR_FOLLOWUP",
}

SOURCE_FIELDS = (
    "work_month",
    "category",
    "experience_required",
    "experience_months",
    "pay_basis",
    "hours",
    "days",
    "own_payment",
    "agreed",
    "payment_status",
    "received",
    "deductions_status",
    "deductions",
    "benefits",
    "reimbursements",
    "unreimbursed_costs",
)

CORRECTION_FIELDS = (
    "corrected_work_month",
    "corrected_category",
    "corrected_experience_months",
    "corrected_pay_basis",
    "corrected_hours",
    "corrected_days",
    "corrected_agreed_lkr",
    "corrected_received_lkr",
    "corrected_deductions_lkr",
    "corrected_reimbursements_lkr",
    "corrected_unreimbursed_costs_lkr",
)

REVIEW_FIELDS = (
    "review_decision",
    "benefits_payment_separation_notes",
    "date_and_period_evidence",
    *CORRECTION_FIELDS,
    "correction_evidence",
    "reviewer_note",
)

IDENTITY_FIELDS = (
    "record_id",
    "source_csv_sha256",
    "source_csv_record_number",
    "quality_flags",
)

HEADERS = (
    *IDENTITY_FIELDS,
    *("original_" + field for field in SOURCE_FIELDS),
    *REVIEW_FIELDS,
)

NUMBER_PATTERN = re.compile(r"[0-9]+(?:\.[0-9]+)?")
INTEGER_PATTERN = re.compile(r"[0-9]+")


def private_path(value):
    path = Path(value).resolve()
    root = PRIVATE_ROOT.resolve()

    if root not in path.parents:
        raise ValueError(
            "Input and output paths must be beneath ml-service/data/."
        )

    return path


def read_bytes(path):
    with path.open("rb") as handle:
        content = handle.read(MAX_BYTES + 1)

    if len(content) > MAX_BYTES:
        raise ValueError("An input exceeds the 10 MB validation limit.")

    return content


def safe_cell(value):
    """Match the spreadsheet protection used by the review exporter."""
    text = "" if value is None else str(value)

    if text.lstrip().startswith(("=", "+", "-", "@")) or text.startswith(
        ("\t", "\r", "\n")
    ):
        return "'" + text

    return text


def unique_object(pairs):
    result = {}

    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON object key.")

        result[key] = value

    return result


def reject_constant(_value):
    raise ValueError("Non-finite JSON values are not supported.")


def read_normalized(content):
    records = []

    for line in content.decode("utf-8-sig").splitlines():
        if not line.strip():
            continue

        if len(records) >= MAX_RECORDS:
            raise ValueError("Too many normalized records.")

        record = json.loads(
            line,
            object_pairs_hook=unique_object,
            parse_constant=reject_constant,
        )

        if not isinstance(record, dict):
            raise ValueError("Expected normalized JSON objects.")

        records.append(record)

    return records


def canonical_json(value):
    return json.dumps(
        value,
        sort_keys=True,
        ensure_ascii=False,
        allow_nan=False,
    )


def expected_review_rows(source_content, records, source_hash, importer):
    records_by_id = {
        record["record_id"]: record
        for record in records
    }

    if len(records_by_id) != len(records):
        raise ValueError("Duplicate normalized record IDs.")

    reader = csv.reader(
        io.StringIO(
            source_content.decode("utf-8-sig"),
            newline="",
        ),
        strict=True,
    )

    headers = next(reader, None)
    mapping = importer["map_headers"](headers)
    expected = {}

    for row_number, values in enumerate(reader, start=2):
        record_id = hashlib.sha256(
            f"{source_hash}:{row_number}".encode("utf-8")
        ).hexdigest()

        if record_id not in records_by_id:
            continue

        record = records_by_id[record_id]

        row = {
            "record_id": record_id,
            "source_csv_sha256": source_hash,
            "source_csv_record_number": str(row_number),
            "quality_flags": ";".join(record["quality_flags"]),
        }

        for field in SOURCE_FIELDS:
            row["original_" + field] = safe_cell(
                values[mapping[field]]
            )

        expected[record_id] = row

    if set(expected) != set(records_by_id):
        raise ValueError(
            "Normalized records could not be matched to the source."
        )

    return expected


def read_review(content, expected):
    reader = csv.reader(
        io.StringIO(
            content.decode("utf-8-sig"),
            newline="",
        ),
        strict=True,
    )

    headers = next(reader, None)

    if (
        headers is None
        or len(headers) != len(HEADERS)
        or len(set(headers)) != len(headers)
        or set(headers) != set(HEADERS)
    ):
        raise ValueError("Unexpected review worksheet columns.")

    rows = []
    seen = set()

    for values in reader:
        if not values or not any(value.strip() for value in values):
            continue

        if len(rows) >= MAX_RECORDS:
            raise ValueError("Too many review records.")

        if len(values) != len(headers):
            raise ValueError("Unexpected review column count.")

        if any(len(value) > MAX_CELL_LENGTH for value in values):
            raise ValueError("Oversized review worksheet field.")

        row = dict(zip(headers, values))
        record_id = row["record_id"]

        if record_id not in expected:
            raise ValueError("Review contains an unknown record ID.")

        if record_id in seen:
            raise ValueError("Review contains duplicate record IDs.")

        # Compare exact source values. Do not silently accept Excel
        # conversions, altered answers, changed hashes or changed flags.
        for field, original_value in expected[record_id].items():
            if row[field] != original_value:
                raise ValueError(
                    "A source reference or original-answer cell changed."
                )

        seen.add(record_id)
        rows.append(row)

    if seen != set(expected):
        raise ValueError("Review is missing source records.")

    return rows


def correction_format_valid(field, value, importer):
    if len(value) > 100:
        return False

    if field == "corrected_work_month":
        if re.fullmatch(
            r"[0-9]{4}-(0[1-9]|1[0-2])",
            value,
        ) is None:
            return False

        try:
            date.fromisoformat(value + "-01")
        except ValueError:
            return False

        return True

    if field == "corrected_category":
        return value in set(importer["ENUMS"]["category"].values())

    if field == "corrected_pay_basis":
        return value in set(importer["ENUMS"]["pay_basis"].values())

    if field in {
        "corrected_experience_months",
        "corrected_days",
    }:
        return INTEGER_PATTERN.fullmatch(value) is not None

    return NUMBER_PATTERN.fullmatch(value) is not None


def inspect_review(row, importer):
    issues = []
    decision = row["review_decision"]
    corrections = {
        field: row[field]
        for field in CORRECTION_FIELDS
        if row[field] != ""
    }

    if decision not in DECISIONS:
        issues.append("INVALID_REVIEW_DECISION")

    if corrections and not row["correction_evidence"].strip():
        issues.append("CORRECTION_EVIDENCE_NOTE_REQUIRED")

    if decision == "PENDING" and corrections:
        issues.append("PENDING_RECORD_HAS_PROPOSED_CORRECTIONS")

    if decision in DECISIONS - {"PENDING"}:
        if not row["reviewer_note"].strip():
            issues.append("REVIEWER_NOTE_REQUIRED")

    if decision == "REVIEWED_FOR_FOLLOWUP":
        if not row["benefits_payment_separation_notes"].strip():
            issues.append("BENEFITS_REVIEW_NOTE_REQUIRED")

        if not row["date_and_period_evidence"].strip():
            issues.append("DATE_AND_PERIOD_REVIEW_NOTE_REQUIRED")

    for field, value in corrections.items():
        if not correction_format_valid(field, value, importer):
            issues.append("INVALID_FORMAT_" + field.upper())

    return {
        "record_id": row["record_id"],
        "review_decision": decision,
        "structure_valid": not issues,
        "validation_issues": sorted(issues),
        "proposed_corrections": corrections,
        "original_quality_flags": row["quality_flags"].split(";"),
        "training_eligible": False,
        "corrections_applied": False,
        "evidence_verified": False,
        "recency_verified": False,
        "remaining_requirements": [
            "REVIEW_CORRECTION_MEANING_AND_EVIDENCE",
            "VERIFY_SUBMISSION_DATE_AND_WORK_WINDOW",
            "VERIFY_PAYMENT_COMPONENTS_AND_PERIOD",
            "RESOLVE_RELEVANT_SOURCE_CONTRADICTIONS",
            "REVIEW_DUPLICATES_AND_GROUPING",
            "CONFIRM_TARGET_AND_PERMITTED_DATA_USE",
        ],
    }


def validate_review(source, normalized, review, destination):
    if destination.exists():
        raise ValueError(
            "Output already exists; choose a new directory."
        )

    if len({source.resolve(), normalized.resolve(), review.resolve()}) != 3:
        raise ValueError("Provide three separate input files.")

    source_content = read_bytes(source)
    normalized_content = read_bytes(normalized)
    review_content = read_bytes(review)

    importer = runpy.run_path(
        str(ROOT / "scripts" / "import-worker-survey.py")
    )

    regenerated, import_summary = importer["import_csv"](source)
    source_hash = hashlib.sha256(source_content).hexdigest()

    if import_summary["input_sha256"] != source_hash:
        raise ValueError("Source changed during validation.")

    normalized_records = read_normalized(normalized_content)

    # JSON serialization distinguishes false from 0 and strings from
    # numbers, unlike some ordinary Python equality comparisons.
    if canonical_json(normalized_records) != canonical_json(regenerated):
        raise ValueError(
            "Normalized records do not match the source and importer."
        )

    if not normalized_records:
        raise ValueError("No normalized survey records to review.")

    expected = expected_review_rows(
        source_content,
        normalized_records,
        source_hash,
        importer,
    )

    review_rows = read_review(review_content, expected)
    findings = [
        inspect_review(row, importer)
        for row in review_rows
    ]

    issue_counts = Counter(
        issue
        for finding in findings
        for issue in finding["validation_issues"]
    )

    invalid_count = sum(
        not finding["structure_valid"]
        for finding in findings
    )

    summary = {
        "schema_version": "payment-review-validation-v1",
        "source_csv_sha256": source_hash,
        "normalized_sha256": hashlib.sha256(
            normalized_content
        ).hexdigest(),
        "review_csv_sha256": hashlib.sha256(
            review_content
        ).hexdigest(),
        "importer_sha256": hashlib.sha256(
            (ROOT / "scripts" / "import-worker-survey.py").read_bytes()
        ).hexdigest(),
        "source_binding_verified": True,
        "original_answers_unchanged": True,
        "records_checked": len(findings),
        "decision_counts": dict(sorted(Counter(
            row["review_decision"]
            for row in review_rows
        ).items())),
        "structurally_valid_records": len(findings) - invalid_count,
        "records_with_structure_issues": invalid_count,
        "validation_issue_counts": dict(sorted(issue_counts.items())),
        "proposed_correction_count": sum(
            len(finding["proposed_corrections"])
            for finding in findings
        ),
        "review_structure_valid": invalid_count == 0,
        "corrections_applied": False,
        "evidence_verified": False,
        "recency_verified": False,
        "training_approved_records": 0,
        "baseline_input_created": False,
        "production_ready": False,
    }

    destination.mkdir(parents=True, exist_ok=False)

    with (destination / "review-findings.jsonl").open(
        "x", encoding="utf-8", newline="\n"
    ) as handle:
        for finding in findings:
            handle.write(
                json.dumps(
                    finding,
                    sort_keys=True,
                    allow_nan=False,
                )
                + "\n"
            )

    with (destination / "validation-summary.json").open(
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
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()

    summary = validate_review(
        private_path(args.source),
        private_path(args.normalized),
        private_path(args.review),
        private_path(args.output_dir),
    )

    print("Source binding and original answers verified.")
    print(f"Records checked: {summary['records_checked']}")
    print(
        "Records with structure issues: "
        f"{summary['records_with_structure_issues']}"
    )
    print("Corrections applied: false.")
    print("Training-approved records: 0.")

    if not summary["review_structure_valid"]:
        raise SystemExit(2)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, UnicodeError, csv.Error, RecursionError):
        raise SystemExit(
            "Review validation failed. Check input formats, source "
            "binding, unchanged original cells and private paths."
        ) from None