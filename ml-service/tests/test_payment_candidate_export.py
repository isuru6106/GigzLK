"""Synthetic tests for offline payment candidate export."""

import copy
import csv
import importlib.util
import json
import runpy
from datetime import date
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "export-payment-candidates.py"

SPEC = importlib.util.spec_from_file_location(
    "payment_candidate_export",
    SCRIPT,
)
exporter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(exporter)

validator = runpy.run_path(
    str(ROOT / "scripts" / "validate-payment-review.py")
)
importer = runpy.run_path(
    str(ROOT / "scripts" / "import-worker-survey.py")
)

TIMESTAMP_FORMAT = "%Y-%m-%d %H:%M:%S"


def write_review(path, rows):
    with path.open(
        "w", encoding="utf-8-sig", newline=""
    ) as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=validator["HEADERS"],
        )
        writer.writeheader()
        writer.writerows(rows)


def read_candidates(output):
    with (output / "actual-pay-candidates.csv").open(
        encoding="utf-8-sig", newline=""
    ) as handle:
        return list(csv.DictReader(handle))


def read_audit(output):
    with (output / "record-audit.jsonl").open(
        encoding="utf-8"
    ) as handle:
        return [
            json.loads(line)
            for line in handle
            if line.strip()
        ]


@pytest.fixture
def make_case(tmp_path):
    counter = 0

    def build(overrides=None):
        nonlocal counter
        folder = tmp_path / f"case-{counter}"
        counter += 1
        folder.mkdir()

        source = folder / "source.csv"
        normalized = folder / "records.jsonl"
        review = folder / "review.csv"

        question_items = list(
            importer["QUESTION_FIELDS"].items()
        )
        answers = []

        for index, amount in enumerate(("4000", "5000", "6000")):
            values = {
                field: ""
                for field in importer[
                    "QUESTION_FIELDS"
                ].values()
            }
            values.update(
                adult="Yes",
                qualifying_work="Yes",
                consent="Yes, I agree",
                work_type="One shift or day",
                work_month="2026-10",
                job_title="PRIVATE_TITLE_MUST_NOT_LEAK",
                category="Events and promotions",
                tasks="PRIVATE_TASKS_MUST_NOT_LEAK",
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

            if overrides:
                values.update(overrides.get(index, {}))

            answers.append(values)

        with source.open(
            "w", encoding="utf-8-sig", newline=""
        ) as handle:
            writer = csv.writer(handle)
            writer.writerow([
                "Timestamp",
                *[
                    f"{question}. Synthetic question"
                    for question, _field in question_items
                ],
            ])

            for values in answers:
                writer.writerow([
                    "2026-11-23 10:00:00",
                    *[
                        values[field]
                        for _question, field in question_items
                    ],
                ])

        records, summary = importer["import_csv"](source)

        normalized.write_text(
            "".join(
                json.dumps(record, ensure_ascii=False) + "\n"
                for record in records
            ),
            encoding="utf-8",
        )

        rows = []

        for index, (values, record) in enumerate(
            zip(answers, records), start=2
        ):
            row = {
                field: ""
                for field in validator["HEADERS"]
            }
            row.update(
                record_id=record["record_id"],
                source_csv_sha256=summary["input_sha256"],
                source_csv_record_number=str(index),
                quality_flags=";".join(
                    record["quality_flags"]
                ),
                review_decision="REVIEWED_FOR_FOLLOWUP",
                benefits_payment_separation_notes=(
                    "Synthetic source-choice review only."
                ),
                date_and_period_evidence=(
                    "Synthetic period reviewed for this test."
                ),
                correction_evidence=(
                    "Synthetic formatting proposal only."
                ),
                reviewer_note="PRIVATE_REVIEW_NOTE_MUST_NOT_LEAK",
            )

            for field in validator["SOURCE_FIELDS"]:
                row["original_" + field] = validator[
                    "safe_cell"
                ](values[field])

            rows.append(row)

        write_review(review, rows)

        return {
            "source": source,
            "normalized": normalized,
            "review": review,
            "output": folder / "export",
            "records": records,
            "rows": rows,
            "answers": answers,
        }

    return build


def run_export(case, output=None, timestamp_format=TIMESTAMP_FORMAT):
    return exporter.export_candidates(
        case["source"],
        case["normalized"],
        case["review"],
        output or case["output"],
        timestamp_format,
    )


def test_valid_export_accounts_for_every_record(make_case):
    case = make_case()
    summary = run_export(case)
    candidates = read_candidates(case["output"])
    audit = read_audit(case["output"])

    assert summary["records_read"] == 3
    assert summary["candidate_records"] == 3
    assert summary["all_records_accounted_for"] is True
    assert summary["status_counts"] == {
        "EXPLORATORY_CANDIDATE": 3
    }
    assert len(candidates) == len(audit) == 3

    for candidate in candidates:
        assert candidate["source_type"] == "SURVEY_SELF_REPORTED"
        assert candidate["pilot_actual_eligible"] == "true"
        assert candidate["production_training_approved"] == "false"
        assert candidate["review_status"] == "EXPLORATORY_CANDIDATE"

    assert summary["production_training_approved_records"] == 0
    assert summary["respondent_truth_verified"] is False
    assert summary["production_ready"] is False


def test_suggestion_reuses_bound_review_and_hourly_conversion(make_case):
    workflow = runpy.run_path(str(ROOT / "scripts/suggest-offline-payment.py"))
    case = make_case()
    request = workflow["PaymentSuggestionRequest"](category="EVENTS_PROMOTIONS")
    report = workflow["run"](
        case["source"], case["normalized"], case["review"],
        TIMESTAMP_FORMAT, date(2026, 12, 1), request,
    )
    assert report["suggestion"]["amount_lkr_per_actual_hour"] == 625
    assert report["evaluation"]["status"] == "insufficient_data"
    assert report["provenance"]["production_ready"] is False
    assert "MUST_NOT_LEAK" not in json.dumps(report)

    case["rows"][0]["review_decision"] = "EXCLUDE"
    write_review(case["review"], case["rows"])
    report = workflow["run"](
        case["source"], case["normalized"], case["review"],
        TIMESTAMP_FORMAT, date(2026, 12, 1), request,
    )
    assert report["suggestion"]["status"] == "insufficient_data"
    assert report["suggestion"]["category_training_records"] == 2


def test_source_bound_suggestion_keeps_duplicate_answers_out_of_fit(make_case):
    workflow = runpy.run_path(str(ROOT / "scripts/suggest-offline-payment.py"))
    case = make_case({1: {"agreed": "4000", "received": "4000"}})
    request = workflow["PaymentSuggestionRequest"](category="EVENTS_PROMOTIONS")
    report = workflow["run"](
        case["source"], case["normalized"], case["review"],
        TIMESTAMP_FORMAT, date(2026, 12, 1), request,
    )
    assert report["evaluation"]["train_records"] == 2
    assert report["suggestion"]["status"] == "insufficient_data"


def test_existing_baseline_can_read_export(make_case):
    case = make_case()
    run_export(case)

    baseline = runpy.run_path(
        str(ROOT / "scripts" / "train-payment-baseline.py")
    )
    records = baseline["load_candidates"](
        case["output"] / "actual-pay-candidates.csv"
    )

    assert len(records) == 3
    assert records[0]["target"] == 500.0


def test_inputs_remain_unchanged(make_case):
    case = make_case()
    paths = [
        case["source"],
        case["normalized"],
        case["review"],
    ]
    before = {
        path: path.read_bytes()
        for path in paths
    }

    run_export(case)

    assert {
        path: path.read_bytes()
        for path in paths
    } == before


@pytest.mark.parametrize(
    "decision,status",
    [
        ("PENDING", "HELD"),
        ("NEEDS_CLARIFICATION", "HELD"),
        ("EXCLUDE", "EXCLUDED"),
    ],
)
def test_review_decisions_control_evaluation(
    make_case, decision, status
):
    case = make_case()
    case["rows"][0]["review_decision"] = decision
    write_review(case["review"], case["rows"])

    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert audit[0]["status"] == status
    assert summary["all_records_accounted_for"] is True


def test_formatting_corrections_are_audited(make_case):
    case = make_case({
        0: {
            "hours": "8 hours",
            "work_month": "2026- 10",
        },
    })
    case["rows"][0].update(
        corrected_hours="8",
        corrected_work_month="2026-10",
    )
    write_review(case["review"], case["rows"])

    summary = run_export(case)
    candidates = read_candidates(case["output"])
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 3
    assert candidates[0]["paid_hours"] == "8"
    assert candidates[0]["work_month"] == "2026-10"

    changes = {
        entry["field"]: entry
        for entry in audit[0]["formatting_audit"]
    }
    assert changes["hours"]["accepted"] is True
    assert changes["work_month"]["accepted"] is True

    assert "INVALID_HOURS" in audit[0]["original_quality_flags"]
    assert "INVALID_HOURS" not in audit[0]["remaining_quality_flags"]


@pytest.mark.parametrize(
    "source_changes,correction_field,proposed",
    [
        (
            {"experience_months": "1 day"},
            "corrected_experience_months",
            "0",
        ),
        (
            {"hours": "5-10 hours"},
            "corrected_hours",
            "7.5",
        ),
        (
            {"received": ""},
            "corrected_received_lkr",
            "4000",
        ),
        (
            {"agreed": "3000 per day"},
            "corrected_agreed_lkr",
            "6000",
        ),
        (
            {"category": "Other"},
            "corrected_category",
            "EVENTS_PROMOTIONS",
        ),
    ],
)
def test_unsupported_corrections_hold_record(
    make_case, source_changes, correction_field, proposed
):
    case = make_case({0: source_changes})
    case["rows"][0][correction_field] = proposed
    write_review(case["review"], case["rows"])

    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert audit[0]["status"] == "HELD"
    assert any(
        reason.startswith("UNSUPPORTED_CORRECTION_")
        for reason in audit[0]["reasons"]
    )


@pytest.mark.parametrize(
    "benefits",
    [
        "None",
        "None / කිසිවක් නැත",
        "Meals / ආහාර",
        "Accommodation / නවාතැන් පහසුකම්",
        (
            "Meals / ආහාර, "
            "Transport provided / ප්‍රවාහන පහසුකම් සලසා දීම"
        ),
    ],
)
def test_known_nonmonetary_benefit_choices(
    make_case, benefits
):
    case = make_case({0: {"benefits": benefits}})
    summary = run_export(case)

    assert summary["candidate_records"] == 3


@pytest.mark.parametrize(
    "benefits",
    [
        "",
        "Commission",
        "Discount",
        "Mobile Data",
        "Tips or performance bonus",
        "Separate travel reimbursement",
        "Equipment or materials reimbursement",
        "None, Meals",
        "Meals, Meals",
        "None / unexpected text",
    ],
)
def test_unknown_or_monetary_benefits_hold_record(
    make_case, benefits
):
    case = make_case({0: {"benefits": benefits}})
    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert (
        "PAYMENT_COMPONENTS_REQUIRE_CLARIFICATION"
        in audit[0]["reasons"]
    )


@pytest.mark.parametrize(
    "reimbursement",
    ["250", "unknown amount"],
)
def test_reimbursement_needs_explicit_resolution(
    make_case, reimbursement
):
    case = make_case({
        0: {"reimbursements": reimbursement},
    })
    summary = run_export(case)

    assert summary["candidate_records"] == 2


def test_unknown_optional_values_do_not_become_zero(make_case):
    case = make_case({
        0: {
            "experience_months": "",
            "unreimbursed_costs": "",
            "reimbursements": "",
        },
    })
    summary = run_export(case)
    candidate = read_candidates(case["output"])[0]

    assert summary["candidate_records"] == 3
    assert candidate["required_experience_months"] == ""
    assert candidate["unreimbursed_costs_lkr"] == ""
    assert candidate["reimbursements_lkr"] == ""


def test_unreimbursed_costs_do_not_change_received_label(make_case):
    case = make_case({
        0: {"unreimbursed_costs": "1000"},
    })
    run_export(case)
    candidate = read_candidates(case["output"])[0]

    assert candidate["actual_received_lkr"] == "4000"
    assert candidate["unreimbursed_costs_lkr"] == "1000"


def test_deductions_are_not_subtracted_twice(make_case):
    case = make_case({
        0: {
            "agreed": "4500",
            "received": "4000",
            "deductions_status": "Yes",
            "deductions": "500",
        },
    })
    summary = run_export(case)
    candidate = read_candidates(case["output"])[0]

    assert summary["candidate_records"] == 3
    assert candidate["actual_received_lkr"] == "4000"


@pytest.mark.parametrize(
    "changes,reason",
    [
        ({"hours": "0"}, "POSITIVE_HOURS_REQUIRED"),
        ({"received": "0"}, "POSITIVE_RECEIVED_PAYMENT_REQUIRED"),
        ({"days": "0"}, "POSITIVE_DAYS_REQUIRED"),
        ({"hours": "25"}, "HOURS_EXCEED_DAYS"),
        ({"days": "2"}, "SINGLE_SHIFT_PERIOD_CONFLICT"),
        (
            {"pay_basis": "One hour", "hours": "8"},
            "ONE_HOUR_PERIOD_CONFLICT",
        ),
        (
            {"pay_basis": "One week", "days": "8"},
            "DAYS_EXCEED_WEEK",
        ),
        (
            {"pay_basis": "One month", "days": "32"},
            "DAYS_EXCEED_MONTH",
        ),
        ({"received": "3999"}, "PAYMENT_DOES_NOT_RECONCILE"),
        ({"payment_status": "Partially paid"}, "PAYMENT_NOT_SETTLED"),
        ({"category": "Other"}, "CATEGORY_REQUIRES_REVIEW"),
    ],
)
def test_payment_consistency_rechecked(make_case, changes, reason):
    case = make_case({0: changes})
    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert reason in audit[0]["reasons"]


@pytest.mark.parametrize(
    "month,reason",
    [
        ("2026-04", "OUTSIDE_SIX_MONTH_WINDOW"),
        ("2026-05", "BOUNDARY_MONTH_REQUIRES_DAY"),
        ("2026-11", "BOUNDARY_MONTH_REQUIRES_DAY"),
        ("2026-12", "FUTURE_MONTH"),
        ("unknown", "WORK_MONTH_UNRESOLVED"),
    ],
)
def test_submission_relative_date_window(make_case, month, reason):
    case = make_case({0: {"work_month": month}})
    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert reason in audit[0]["reasons"]


def test_wrong_timestamp_format_holds_records(make_case):
    case = make_case()
    summary = run_export(
        case,
        timestamp_format="%d/%m/%Y %H:%M:%S",
    )

    assert summary["candidate_records"] == 0
    assert summary["reason_counts"]["SUBMISSION_DATE_UNRESOLVED"] == 3
    assert read_candidates(case["output"]) == []


def test_contradictory_conditions_not_cleared_by_review_note(make_case):
    case = make_case({
        0: {"work_conditions": "None, Overtime"},
    })
    case["rows"][0]["reviewer_note"] = "Looks clean."
    write_review(case["review"], case["rows"])

    summary = run_export(case)
    audit = read_audit(case["output"])

    assert summary["candidate_records"] == 2
    assert audit[0]["status"] == "HELD"
    assert (
        "CONTRADICTORY_WORK_CONDITIONS"
        in audit[0]["remaining_quality_flags"]
    )


def test_changed_original_answer_rejected_before_output(make_case):
    case = make_case()
    case["rows"][0]["original_hours"] = "9"
    write_review(case["review"], case["rows"])

    with pytest.raises(ValueError):
        run_export(case)

    assert not case["output"].exists()


def test_changed_normalized_record_rejected_before_output(make_case):
    case = make_case()
    records = copy.deepcopy(case["records"])
    records[0]["received_lkr"] = "9999"

    case["normalized"].write_text(
        "".join(json.dumps(record) + "\n" for record in records),
        encoding="utf-8",
    )

    with pytest.raises(ValueError):
        run_export(case)

    assert not case["output"].exists()


def test_invalid_review_structure_rejected_before_output(make_case):
    case = make_case()
    case["rows"][0].update(
        corrected_hours="8",
        correction_evidence="",
    )
    write_review(case["review"], case["rows"])

    with pytest.raises(ValueError, match="structure"):
        run_export(case)

    assert not case["output"].exists()


def test_free_text_not_copied_to_export(make_case):
    case = make_case()
    run_export(case)

    for path in case["output"].iterdir():
        content = path.read_text(encoding="utf-8-sig")

        assert "PRIVATE_TITLE_MUST_NOT_LEAK" not in content
        assert "PRIVATE_TASKS_MUST_NOT_LEAK" not in content
        assert "PRIVATE_REVIEW_NOTE_MUST_NOT_LEAK" not in content


def test_existing_output_not_overwritten(make_case):
    case = make_case()
    run_export(case)

    before = {
        path.name: path.read_bytes()
        for path in case["output"].iterdir()
    }

    with pytest.raises(ValueError, match="already exists"):
        run_export(case)

    assert {
        path.name: path.read_bytes()
        for path in case["output"].iterdir()
    } == before


def test_identical_inputs_produce_identical_outputs(make_case):
    case = make_case()
    run_export(case)

    second = case["output"].with_name("second-export")
    run_export(case, output=second)

    assert {
        path.name: path.read_bytes()
        for path in case["output"].iterdir()
    } == {
        path.name: path.read_bytes()
        for path in second.iterdir()
    }


@pytest.mark.parametrize(
    "timestamp_format",
    [None, "", "%Y-%m", "%d/%m/%y"],
)
def test_incomplete_timestamp_configuration_rejected(
    make_case, timestamp_format
):
    case = make_case()

    with pytest.raises(ValueError, match="timestamp format"):
        run_export(case, timestamp_format=timestamp_format)

    assert not case["output"].exists()
