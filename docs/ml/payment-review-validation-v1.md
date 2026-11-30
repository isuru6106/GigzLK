# Payment review validation v1

Status: implemented and locally tested. PR and hosted CI verification pending.

## Purpose

Validate a private payment-review CSV against its original survey export
and normalized importer output.

This checks source binding and review structure. It does not establish
that a correction is factually correct or that a record is training-ready.

## Inputs

- Original Google Forms CSV accepted by import-worker-survey.py.
- Corresponding worker-survey-review-v1 records.jsonl.
- Completed review worksheet exported as CSV UTF-8.

Excel workbooks must be exported to CSV, not renamed.

## Validation

- Reproduce normalization using the current survey importer.
- Require normalized records to match the original source.
- Check the review header schema and complete record coverage.
- Reject duplicate or unknown record IDs.
- Require unchanged source hashes, record references, original answers
  and quality flags.
- Validate review decisions and required notes.
- Check proposed correction formats.
- Record input and importer hashes.
- Refuse to overwrite existing output directories.

Review notes document assertions; their presence does not verify evidence.
A syntactically valid number does not establish a valid payment label.

## Decisions

Supported worksheet decisions:

- PENDING
- NEEDS_CLARIFICATION
- EXCLUDE
- REVIEWED_FOR_FOLLOWUP

None of these decisions grants training approval.

## Outputs

- review-findings.jsonl
- validation-summary.json

Findings retain proposed corrections and original quality flags.
They omit original-answer columns and free-text review notes.

All findings remain training_eligible: false.
Corrections are not applied.
Evidence and recency remain unverified.
No baseline-input CSV, trained model or HTTP route is created.

## Privacy

CLI inputs and outputs must resolve beneath ml-service/data/.
Keep raw responses, review worksheets and generated outputs out of Git.

The validate_review function accepts explicit paths for isolated tests.
Private-path restrictions are enforced by the CLI.

## Exit behavior

- 0: source binding and review structure passed.
- 2: source binding passed, but worksheet structure issues were reported.
- Other nonzero exit: validation could not complete.

Binding failures create no output directory. A disk failure during writing
can leave a partial new directory; do not treat it as a completed run.

## Local verification

- 57 synthetic validator tests passed.
- Full ML suite: 365 tests passed.
- A private 50-record review passed source-binding and structure checks.
- No private records or generated outputs are included in this feature.

Local verification does not establish hosted CI or live integration.

## Remaining work

- Verify correction meaning and supporting evidence.
- Resolve payment components, period ambiguity and contradictions.
- Verify the work window against original submission dates.
- Review duplicate/group relationships and permitted data use.
- Define a separate, auditable correction-application and candidate-export
  policy before producing new training inputs.