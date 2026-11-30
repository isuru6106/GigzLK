"""Synthetic tests; never read the private survey or pilot files."""

import copy
import hashlib
import importlib.util
import json
from pathlib import Path

import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "prepare-payment-dataset.py"
SPEC = importlib.util.spec_from_file_location("payment_dataset_preparation", SCRIPT)
prep = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(prep)


@pytest.fixture
def record():
    return {
        "schema_version": "worker-survey-review-v1",
        "record_id": "a" * 64, "source": "WORKER_SURVEY", "currency": "LKR",
        "training_eligible": False, "review_status": "PENDING",
        "job_title_present": True, "tasks_present": True,
        "benefits_answer_present": False,
        "work_type": "SINGLE_SHIFT_OR_DAY", "category": "EVENTS_PROMOTIONS",
        "work_mode": "ONSITE", "experience_required": "NO",
        "pay_basis": "SHIFT_OR_DAY", "own_payment": "YES",
        "payment_status": "PAID_IN_FULL", "deductions_status": "NO",
        "district": "COLOMBO", "work_month": "2026-10",
        "experience_months": None, "hours": "8", "days": 1,
        "agreed_lkr": "4000", "received_lkr": "4000",
        "deductions_lkr": None, "reimbursements_lkr": None,
        "unreimbursed_costs_lkr": None, "work_conditions": ["none"],
        "quality_flags": sorted(prep.BASE_FLAGS),
    }


def run(tmp_path, records):
    source = tmp_path / "records.jsonl"
    source.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
    output = tmp_path / "prepared"
    return source, output, prep.prepare(source, output)


def test_candidate_is_still_pending_and_source_unchanged(tmp_path, record):
    before = copy.deepcopy(record)
    source, output, summary = run(tmp_path, [record])
    candidate = json.loads((output / "numeric-candidates.jsonl").read_text())
    queue = json.loads((output / "review-queue.jsonl").read_text())
    assert candidate == before == record
    assert summary["input_sha256"] == hashlib.sha256(source.read_bytes()).hexdigest()
    assert summary["numeric_candidate_records"] == 1
    assert summary["training_approved_records"] == 0
    assert summary["recency_verified"] is False
    assert summary["baseline_input_created"] is False
    assert candidate["training_eligible"] is False
    assert queue["review_status"] == "PENDING"
    assert "WORK_DATE_AND_RECENCY" in queue["required_review"]


@pytest.mark.parametrize("field,value,reason", [
    ("own_payment", "TEAM_ONLY", "INDIVIDUAL_PAYMENT_NOT_IDENTIFIED"),
    ("payment_status", "PARTIALLY_PAID", "PAYMENT_NOT_SETTLED"),
    ("payment_status", "NOT_PAID", "PAYMENT_NOT_SETTLED"),
    ("hours", None, "POSITIVE_HOURS_REQUIRED"),
    ("hours", "0", "POSITIVE_HOURS_REQUIRED"),
    ("received_lkr", None, "POSITIVE_RECEIVED_PAYMENT_REQUIRED"),
    ("received_lkr", "0", "POSITIVE_RECEIVED_PAYMENT_REQUIRED"),
    ("days", None, "POSITIVE_WORKED_DAYS_REQUIRED"),
    ("hours", "25", "HOURS_EXCEED_DAYS"),
    ("days", 2, "SINGLE_SHIFT_PERIOD_CONFLICT"),
    ("pay_basis", "HOUR", "ONE_HOUR_PERIOD_CONFLICT"),
    ("work_month", None, "WORK_MONTH_UNKNOWN"),
    ("agreed_lkr", None, "PAYMENT_RECONCILIATION_REQUIRES_REVIEW"),
    ("deductions_status", "UNKNOWN", "PAYMENT_RECONCILIATION_REQUIRES_REVIEW"),
    ("deductions_status", "YES", "DEDUCTION_AMOUNT_UNKNOWN"),
    ("deductions_lkr", "1", "CONTRADICTORY_DEDUCTIONS"),
    ("received_lkr", "3999", "PAYMENT_DOES_NOT_RECONCILE"),
    ("category", "UNKNOWN", "CATEGORY_REQUIRES_REVIEW"),
    ("experience_months", 5, "CONTRADICTORY_EXPERIENCE_REQUIREMENT"),
    ("work_conditions", ["none", "overtime"], "CONTRADICTORY_WORK_CONDITIONS"),
])
def test_rechecks_constraints_without_trusting_upstream_flags(record, field, value, reason):
    record[field] = value
    prep.validate(record)
    assert reason in prep.blocking_reasons(record)


@pytest.mark.parametrize("flag", ["POSSIBLE_DUPLICATE_ANSWERS",
                                  "BENEFITS_REQUIRE_SEPARATE_REVIEW",
                                  "INVALID_HOURS", "NEW_UNREVIEWED_FLAG"])
def test_upstream_flags_block(record, flag):
    record["quality_flags"].append(flag)
    assert "UPSTREAM_REVIEW_FLAGS" in prep.blocking_reasons(record)


@pytest.mark.parametrize("field,value", [
    ("source", "WEB_ADVERTISEMENT"), ("schema_version", "unknown"),
    ("training_eligible", True), ("training_eligible", 0),
    ("review_status", "APPROVED"), ("hours", 8), ("hours", True),
    ("hours", "NaN"), ("hours", "Infinity"), ("hours", "-1"),
    ("hours", "1e3"), ("days", True), ("days", 1.0),
    ("work_month", "0000-01"), ("record_id", "private name"),
])
def test_invalid_schema_rejected_before_outputs(tmp_path, record, field, value):
    record[field] = value
    with pytest.raises(ValueError):
        run(tmp_path, [record])
    assert not (tmp_path / "prepared").exists()


def test_extra_private_fields_rejected(tmp_path, record):
    record["job_title"] = "Private text must not be copied"
    with pytest.raises(ValueError):
        run(tmp_path, [record])


def test_missing_fields_and_duplicate_ids_rejected(tmp_path, record):
    with pytest.raises(ValueError, match="Duplicate record IDs"):
        run(tmp_path, [record, record])
    del record["currency"]
    with pytest.raises(ValueError):
        prep.validate(record)


def test_empty_pool_and_blocking_counts(tmp_path, record):
    record["received_lkr"] = None
    _, output, summary = run(tmp_path, [record])
    assert (output / "numeric-candidates.jsonl").read_bytes() == b""
    assert summary["blocked_records"] == summary["pending_review_records"] == 1
    assert summary["blocking_reason_counts"]["POSITIVE_RECEIVED_PAYMENT_REQUIRED"] == 1


def test_deductions_are_not_subtracted_twice(record):
    record.update(deductions_status="YES", deductions_lkr="500", received_lkr="3500")
    assert prep.blocking_reasons(record) == []
    assert record["received_lkr"] == "3500"


def test_week_and_month_limits(record):
    for basis, days, reason in (("WEEK", 8, "DAYS_EXCEED_WEEK"),
                                ("MONTH", 32, "DAYS_EXCEED_MONTH")):
        record.update(pay_basis=basis, days=days)
        assert reason in prep.blocking_reasons(record)


def test_no_overwrite_and_deterministic_output(tmp_path, record):
    source, first, _ = run(tmp_path, [record])
    original = {p.name: p.read_bytes() for p in first.iterdir()}
    with pytest.raises(ValueError, match="already exists"):
        prep.prepare(source, first)
    second = tmp_path / "second"
    prep.prepare(source, second)
    assert {p.name: p.read_bytes() for p in second.iterdir()} == original


@pytest.mark.parametrize("text", ["", '{"source":"WORKER_SURVEY","source":"OTHER"}',
                                 '{"hours":NaN}', "[1,2]", "broken json"])
def test_bad_json_or_empty_input(tmp_path, text):
    source = tmp_path / "input.jsonl"
    source.write_text(text, encoding="utf-8")
    with pytest.raises(ValueError):
        prep.prepare(source, tmp_path / "output")


def test_limits_and_private_paths(tmp_path, record, monkeypatch):
    source, _, _ = run(tmp_path, [record])
    monkeypatch.setattr(prep, "MAX_BYTES", 10)
    with pytest.raises(ValueError, match="25 MB"):
        prep.prepare(source, tmp_path / "large")
    monkeypatch.setattr(prep, "MAX_BYTES", 25_000_000)
    monkeypatch.setattr(prep, "MAX_RECORDS", 0)
    with pytest.raises(ValueError, match="5,000"):
        prep.prepare(source, tmp_path / "many")
    monkeypatch.setattr(prep, "PRIVATE_ROOT", tmp_path / "private")
    assert prep.private_path(tmp_path / "private" / "nested") == tmp_path / "private" / "nested"
    for path in (tmp_path, tmp_path / "private", tmp_path / "private" / ".." / "escape"):
        with pytest.raises(ValueError, match="beneath"):
            prep.private_path(path)
