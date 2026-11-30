"""Synthetic tests for private payment-review validation."""

import copy
import csv
import hashlib
import importlib.util
import json
import runpy
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "validate-payment-review.py"

SPEC = importlib.util.spec_from_file_location(
    "payment_review_validation",
    SCRIPT,
)
validator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(validator)

IMPORTER = runpy.run_path(
    str(ROOT / "scripts" / "import-worker-survey.py")
)


def protect_cell(value):
    """Reproduce the review export's documented CSV protection."""
    text = "" if value is None else str(value)

    if text.lstrip().startswith(("=", "+", "-", "@")) or text.startswith(
        ("\t", "\r", "\n")
    ):
        return "'" + text

    return text


def write_review(path, rows, headers=None):
    if headers is None:
        headers = validator.HEADERS

    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)


def read_findings(output):
    with (output / "review-findings.jsonl").open(
        encoding="utf-8"
    ) as handle:
        return [
            json.loads(line)
            for line in handle
            if line.strip()
        ]


@pytest.fixture
def bundle(tmp_path):
    source = tmp_path / "source.csv"
    normalized = tmp_path / "records.jsonl"
    review = tmp_path / "review.csv"
    output = tmp_path / "validation"

    question_items = list(IMPORTER["QUESTION_FIELDS"].items())
    headers = ["Timestamp"] + [
        f"{question}. Synthetic question"
        for question, _field in question_items
    ]

    answers = []

    for amount in ("4000", "5000"):
        values = {
            field: ""
            for field in IMPORTER["QUESTION_FIELDS"].values()
        }
        values.update(
            adult="Yes",
            qualifying_work="Yes",
            consent="Yes, I agree",
            work_type="One shift or day",
            work_month="2026-10",
            job_title="Synthetic event assistant",
            category="Events and promotions",
            tasks="Synthetic tasks",
            district="Colombo",
            work_mode="Fully onsite",
            experience_required="No previous experience required",
            experience_months="0",
            pay_basis="One shift or day",
            hours="8",
            days="1",
            work_conditions="None",
            own_payment="Yes",
            agreed=amount,
            payment_status="Paid in full",
            received=amount,
            deductions_status="No",
            deductions="0",
            benefits="None",
            reimbursements="0",
            unreimbursed_costs="0",
        )
        answers.append(values)

    with source.open(
        "w", encoding="utf-8-sig", newline=""
    ) as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)

        for values in answers:
            writer.writerow([
                "2026-11-23 10:00:00",
                *[
                    values[field]
                    for _question, field in question_items
                ],
            ])

    records, import_summary = IMPORTER["import_csv"](source)
    assert len(records) == 2

    normalized.write_text(
        "".join(
            json.dumps(record, ensure_ascii=False) + "\n"
            for record in records
        ),
        encoding="utf-8",
    )

    source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
    assert import_summary["input_sha256"] == source_hash

    review_rows = []

    for row_number, values in enumerate(answers, start=2):
        record_id = hashlib.sha256(
            f"{source_hash}:{row_number}".encode("utf-8")
        ).hexdigest()

        record = records[row_number - 2]
        assert record_id == record["record_id"]

        row = {
            field: ""
            for field in validator.HEADERS
        }
        row.update(
            record_id=record_id,
            source_csv_sha256=source_hash,
            source_csv_record_number=str(row_number),
            quality_flags=";".join(record["quality_flags"]),
            review_decision="REVIEWED_FOR_FOLLOWUP",
            benefits_payment_separation_notes=(
                "Synthetic answer says None; no external confirmation."
            ),
            date_and_period_evidence=(
                "Synthetic source inspected; recency not verified."
            ),
            correction_evidence="No proposed corrections.",
            reviewer_note="Synthetic review for follow-up only.",
        )

        for field in validator.SOURCE_FIELDS:
            row["original_" + field] = protect_cell(values[field])

        review_rows.append(row)

    write_review(review, review_rows)

    return {
        "source": source,
        "normalized": normalized,
        "review": review,
        "output": output,
        "records": records,
        "rows": review_rows,
        "source_hash": source_hash,
    }


def validate(bundle, output=None):
    return validator.validate_review(
        bundle["source"],
        bundle["normalized"],
        bundle["review"],
        output or bundle["output"],
    )


def test_valid_review_preserves_inputs_and_never_approves(bundle):
    paths = [
        bundle["source"],
        bundle["normalized"],
        bundle["review"],
    ]
    before = {
        path: path.read_bytes()
        for path in paths
    }

    summary = validate(bundle)
    findings = read_findings(bundle["output"])

    assert summary["records_checked"] == 2
    assert summary["source_binding_verified"] is True
    assert summary["original_answers_unchanged"] is True
    assert summary["review_structure_valid"] is True
    assert summary["training_approved_records"] == 0
    assert summary["baseline_input_created"] is False
    assert summary["production_ready"] is False
    assert summary["corrections_applied"] is False
    assert summary["recency_verified"] is False
    assert summary["evidence_verified"] is False

    assert summary["source_csv_sha256"] == bundle["source_hash"]
    assert summary["normalized_sha256"] == hashlib.sha256(
        bundle["normalized"].read_bytes()
    ).hexdigest()
    assert summary["review_csv_sha256"] == hashlib.sha256(
        bundle["review"].read_bytes()
    ).hexdigest()

    for finding, original in zip(findings, bundle["records"]):
        assert finding["training_eligible"] is False
        assert finding["corrections_applied"] is False
        assert finding["evidence_verified"] is False
        assert finding["original_quality_flags"] == original[
            "quality_flags"
        ]

    assert {
        path: path.read_bytes()
        for path in paths
    } == before

    assert {
        path.name
        for path in bundle["output"].iterdir()
    } == {
        "review-findings.jsonl",
        "validation-summary.json",
    }


@pytest.mark.parametrize(
    "field,value",
    [
        ("original_hours", "9"),
        ("original_received", "9999"),
        ("original_work_month", "2026-09"),
        ("original_benefits", "Changed answer"),
        ("source_csv_sha256", "0" * 64),
        ("source_csv_record_number", "999"),
        ("quality_flags", ""),
        ("record_id", "f" * 64),
    ],
)
def test_source_or_original_tampering_rejected(
    bundle, field, value
):
    rows = copy.deepcopy(bundle["rows"])
    rows[0][field] = value
    write_review(bundle["review"], rows)

    with pytest.raises(ValueError):
        validate(bundle)

    assert not bundle["output"].exists()


def test_duplicate_review_record_rejected(bundle):
    rows = [bundle["rows"][0], bundle["rows"][0]]
    write_review(bundle["review"], rows)

    with pytest.raises(ValueError, match="duplicate"):
        validate(bundle)

    assert not bundle["output"].exists()


def test_missing_review_record_rejected(bundle):
    write_review(bundle["review"], bundle["rows"][:1])

    with pytest.raises(ValueError, match="missing"):
        validate(bundle)

    assert not bundle["output"].exists()


def test_unknown_review_column_rejected(bundle):
    rows = copy.deepcopy(bundle["rows"])

    for row in rows:
        row["training_approved"] = "true"

    write_review(
        bundle["review"],
        rows,
        [*validator.HEADERS, "training_approved"],
    )

    with pytest.raises(ValueError, match="columns"):
        validate(bundle)


def test_missing_review_column_rejected(bundle):
    headers = [
        field
        for field in validator.HEADERS
        if field != "reviewer_note"
    ]
    rows = [
        {
            key: value
            for key, value in row.items()
            if key in headers
        }
        for row in bundle["rows"]
    ]
    write_review(bundle["review"], rows, headers)

    with pytest.raises(ValueError, match="columns"):
        validate(bundle)


def test_duplicate_review_column_rejected(bundle):
    headers = list(validator.HEADERS)
    headers[-1] = headers[0]

    with bundle["review"].open(
        "w", encoding="utf-8", newline=""
    ) as handle:
        csv.writer(handle).writerow(headers)

    with pytest.raises(ValueError, match="columns"):
        validate(bundle)


@pytest.mark.parametrize(
    "field,value",
    [
        ("received_lkr", "9000"),
        ("training_eligible", True),
        ("training_eligible", 0),
        ("hours", 8),
    ],
)
def test_normalized_tampering_rejected(bundle, field, value):
    records = copy.deepcopy(bundle["records"])
    records[0][field] = value

    bundle["normalized"].write_text(
        "".join(json.dumps(record) + "\n" for record in records),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="do not match"):
        validate(bundle)

    assert not bundle["output"].exists()


def test_different_source_export_rejected(bundle):
    content = bundle["source"].read_bytes()
    bundle["source"].write_bytes(
        content.replace(
            b"2026-11-23 10:00:00",
            b"2026-11-24 10:00:00",
        )
    )

    with pytest.raises(ValueError):
        validate(bundle)

    assert not bundle["output"].exists()


@pytest.mark.parametrize(
    "text",
    [
        '{"x": 1, "x": 2}',
        '{"x": NaN}',
        '{"x": Infinity}',
        "[]",
        "not JSON",
    ],
)
def test_invalid_normalized_json_rejected(bundle, text):
    bundle["normalized"].write_text(text, encoding="utf-8")

    with pytest.raises(ValueError):
        validate(bundle)

    assert not bundle["output"].exists()


@pytest.mark.parametrize(
    "decision",
    [
        "PENDING",
        "NEEDS_CLARIFICATION",
        "EXCLUDE",
        "REVIEWED_FOR_FOLLOWUP",
    ],
)
def test_every_allowed_decision_remains_unapproved(
    bundle, decision
):
    rows = copy.deepcopy(bundle["rows"])

    for row in rows:
        row["review_decision"] = decision

    write_review(bundle["review"], rows)
    summary = validate(bundle)

    assert summary["review_structure_valid"] is True
    assert summary["decision_counts"] == {decision: 2}
    assert summary["training_approved_records"] == 0


@pytest.mark.parametrize(
    "field,value,issue",
    [
        (
            "review_decision",
            "APPROVED",
            "INVALID_REVIEW_DECISION",
        ),
        (
            "reviewer_note",
            "",
            "REVIEWER_NOTE_REQUIRED",
        ),
        (
            "benefits_payment_separation_notes",
            "",
            "BENEFITS_REVIEW_NOTE_REQUIRED",
        ),
        (
            "date_and_period_evidence",
            "",
            "DATE_AND_PERIOD_REVIEW_NOTE_REQUIRED",
        ),
    ],
)
def test_missing_notes_and_invalid_decisions_reported(
    bundle, field, value, issue
):
    rows = copy.deepcopy(bundle["rows"])
    rows[0][field] = value
    write_review(bundle["review"], rows)

    summary = validate(bundle)
    findings = read_findings(bundle["output"])

    assert summary["review_structure_valid"] is False
    assert summary["records_with_structure_issues"] == 1
    assert issue in findings[0]["validation_issues"]
    assert summary["training_approved_records"] == 0


def test_correction_requires_evidence_note(bundle):
    rows = copy.deepcopy(bundle["rows"])
    rows[0]["corrected_hours"] = "7"
    rows[0]["correction_evidence"] = "   "
    write_review(bundle["review"], rows)

    summary = validate(bundle)
    finding = read_findings(bundle["output"])[0]

    assert summary["review_structure_valid"] is False
    assert (
        "CORRECTION_EVIDENCE_NOTE_REQUIRED"
        in finding["validation_issues"]
    )


def test_pending_record_cannot_carry_proposed_corrections(bundle):
    rows = copy.deepcopy(bundle["rows"])
    rows[0]["review_decision"] = "PENDING"
    rows[0]["corrected_hours"] = "7"
    write_review(bundle["review"], rows)

    validate(bundle)
    finding = read_findings(bundle["output"])[0]

    assert (
        "PENDING_RECORD_HAS_PROPOSED_CORRECTIONS"
        in finding["validation_issues"]
    )


@pytest.mark.parametrize(
    "field,value",
    [
        ("corrected_work_month", "2026-13"),
        ("corrected_work_month", "0000-01"),
        ("corrected_work_month", "2026-1"),
        ("corrected_category", "Invented category"),
        ("corrected_pay_basis", "PER_BUNDLE"),
        ("corrected_experience_months", "1.5"),
        ("corrected_days", "-1"),
        ("corrected_hours", "NaN"),
        ("corrected_hours", "Infinity"),
        ("corrected_hours", "1e3"),
        ("corrected_received_lkr", "1,000"),
        ("corrected_received_lkr", "=1000+500"),
        ("corrected_received_lkr", " 1000 "),
    ],
)
def test_invalid_correction_formats_reported(
    bundle, field, value
):
    rows = copy.deepcopy(bundle["rows"])
    rows[0][field] = value
    write_review(bundle["review"], rows)

    summary = validate(bundle)
    finding = read_findings(bundle["output"])[0]

    assert summary["review_structure_valid"] is False
    assert (
        "INVALID_FORMAT_" + field.upper()
        in finding["validation_issues"]
    )


def test_valid_correction_is_retained_but_not_applied(bundle):
    rows = copy.deepcopy(bundle["rows"])
    rows[0]["corrected_hours"] = "7.5"
    rows[0]["correction_evidence"] = (
        "Synthetic proposed correction; evidence not verified."
    )
    write_review(bundle["review"], rows)

    before = bundle["normalized"].read_bytes()
    summary = validate(bundle)
    finding = read_findings(bundle["output"])[0]

    assert summary["review_structure_valid"] is True
    assert summary["proposed_correction_count"] == 1
    assert finding["proposed_corrections"] == {
        "corrected_hours": "7.5"
    }
    assert finding["corrections_applied"] is False
    assert finding["evidence_verified"] is False
    assert finding["training_eligible"] is False
    assert bundle["normalized"].read_bytes() == before


def test_numeric_syntax_does_not_establish_semantic_validity(bundle):
    rows = copy.deepcopy(bundle["rows"])
    rows[0]["corrected_hours"] = "0"
    rows[0]["correction_evidence"] = (
        "Synthetic proposal that still requires semantic review."
    )
    write_review(bundle["review"], rows)

    summary = validate(bundle)
    finding = read_findings(bundle["output"])[0]

    # Zero is syntactically numeric. This validator deliberately does
    # not turn it into a valid hourly label or an approved correction.
    assert summary["review_structure_valid"] is True
    assert finding["evidence_verified"] is False
    assert finding["training_eligible"] is False
    assert (
        "REVIEW_CORRECTION_MEANING_AND_EVIDENCE"
        in finding["remaining_requirements"]
    )


def test_reordered_review_rows_are_supported(bundle):
    write_review(bundle["review"], list(reversed(bundle["rows"])))
    summary = validate(bundle)

    assert summary["records_checked"] == 2
    assert summary["source_binding_verified"] is True


def test_output_contains_no_raw_answers_or_review_notes(bundle):
    rows = copy.deepcopy(bundle["rows"])
    marker = "PRIVATE_NOTE_NOT_FOR_FINDINGS_OUTPUT"
    rows[0]["reviewer_note"] = marker
    write_review(bundle["review"], rows)

    validate(bundle)

    for path in bundle["output"].iterdir():
        content = path.read_text(encoding="utf-8")
        assert marker not in content

    for finding in read_findings(bundle["output"]):
        assert not any(
            key.startswith("original_")
            for key in finding
            if key != "original_quality_flags"
        )


def test_existing_output_not_overwritten(bundle):
    validate(bundle)

    before = {
        path.name: path.read_bytes()
        for path in bundle["output"].iterdir()
    }

    with pytest.raises(ValueError, match="already exists"):
        validate(bundle)

    assert {
        path.name: path.read_bytes()
        for path in bundle["output"].iterdir()
    } == before


def test_inputs_must_be_separate(bundle):
    with pytest.raises(ValueError, match="separate"):
        validator.validate_review(
            bundle["source"],
            bundle["source"],
            bundle["review"],
            bundle["output"],
        )

    assert not bundle["output"].exists()


def test_size_limit(bundle, monkeypatch):
    monkeypatch.setattr(validator, "MAX_BYTES", 10)

    with pytest.raises(ValueError, match="10 MB"):
        validate(bundle)

    assert not bundle["output"].exists()


def test_record_limit(bundle, monkeypatch):
    monkeypatch.setattr(validator, "MAX_RECORDS", 1)

    with pytest.raises(ValueError, match="Too many"):
        validate(bundle)

    assert not bundle["output"].exists()


def test_private_path_boundaries(tmp_path, monkeypatch):
    root = tmp_path / "private"
    monkeypatch.setattr(validator, "PRIVATE_ROOT", root)

    assert validator.private_path(root / "nested" / "file.csv") == (
        root / "nested" / "file.csv"
    )

    for path in (
        root,
        tmp_path / "outside.csv",
        root / ".." / "outside.csv",
    ):
        with pytest.raises(ValueError, match="beneath"):
            validator.private_path(path)


def test_cli_refuses_outside_private_paths(bundle):
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--source", str(bundle["source"]),
            "--normalized", str(bundle["normalized"]),
            "--review", str(bundle["review"]),
            "--output-dir", str(bundle["output"]),
        ],
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "Review validation failed" in result.stderr
    assert "Traceback" not in result.stderr
    assert not bundle["output"].exists()