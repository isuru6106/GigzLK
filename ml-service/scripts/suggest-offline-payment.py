"""Evaluate and suggest hourly received pay using source-bound private inputs."""

import argparse
import csv
import hashlib
import json
import runpy
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.offline_payment_suggestions import (
    PaymentObservation,
    PaymentSuggestionRequest,
    evaluate_and_suggest,
)
from app.payment_baseline import candidate_hourly_target
from app.payment_candidate_policy import POLICY_VERSION, parse_submission_date


def run(source, normalized, review, timestamp_format, cutoff, request):
    exporter = runpy.run_path(str(ROOT / "scripts/export-payment-candidates.py"))
    candidates, _, hashes = exporter["evaluate_bound_candidates"](
        source, normalized, review, timestamp_format
    )
    observations = []
    for candidate, raw in candidates:
        # Preserve source identity independently of its row number and timestamp.
        answers = {key: " ".join(value.casefold().split()) for key, value in raw.items() if key != "timestamp"}
        fingerprint = hashlib.sha256(json.dumps(answers, sort_keys=True).encode()).hexdigest()
        observations.append(PaymentObservation(
            record_id=candidate["record_id"],
            answer_fingerprint=fingerprint,
            category=candidate["category"],
            work_month=date.fromisoformat(candidate["work_month"] + "-01"),
            submitted_on=parse_submission_date(raw["timestamp"], timestamp_format),
            observed_lkr_per_hour=candidate_hourly_target(candidate),
        ))
    suggestion, evaluation = evaluate_and_suggest(observations, cutoff=cutoff, request=request)
    return {
        "suggestion": suggestion.model_dump(mode="json"),
        "evaluation": evaluation.model_dump(mode="json"),
        "provenance": {
            **hashes,
            "candidate_policy": POLICY_VERSION,
            "source_type": "SURVEY_SELF_REPORTED",
            "timestamp_format": timestamp_format,
            "production_ready": False,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "normalized", "review", "timestamp-format", "cutoff", "category", "output"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    validator = runpy.run_path(str(ROOT / "scripts/validate-payment-review.py"))
    private_path = validator["private_path"]
    output = private_path(args.output)
    if output.exists():
        raise ValueError("Choose a new private output file.")
    report = run(
        private_path(args.source), private_path(args.normalized), private_path(args.review),
        args.timestamp_format, date.fromisoformat(args.cutoff),
        PaymentSuggestionRequest(category=args.category),
    )
    with output.open("x", encoding="utf-8") as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True, allow_nan=False) + "\n")
    print("Private offline report written.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, ArithmeticError, UnicodeError, csv.Error, RecursionError):
        raise SystemExit("Offline payment run failed. Check private paths, cutoff, source binding, and duplicate records.") from None
