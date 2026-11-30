# Exploratory payment candidate policy v1

Status: implementation policy for an offline exploratory export.
Production training and live serving remain unapproved.

## Purpose

Create reproducible received-pay baseline candidates from the original
survey, matching normalized records and a source-bound review worksheet.

This replaces ad hoc selection with explicit checks and an audit trail.
It does not guarantee accurate or representative survey answers.

## Target

Self-reported work payment actually received, divided by actual hours
worked during the same payment period, expressed in LKR per hour.

This is not advertised salary, publisher gross budget or earnings after
unreimbursed work costs.

Separate reimbursements, tips and bonuses must not silently enter this
target. Do not subtract deductions twice from payment already received.

Actual hours construct the historical target. They are not a feature
available for predicting payment before the job.

## Required source checks

- Revalidate source binding using validate-payment-review.py.
- Require unchanged original answers and complete record coverage.
- Retain raw-source, normalized-input, review and policy/code hashes.
- Keep advertisements and benchmark amounts outside this export.
- Never overwrite input files or existing output directories.

## Review decisions

- EXCLUDE: omit from candidates and retain the exclusion reason.
- PENDING: hold.
- NEEDS_CLARIFICATION: hold.
- REVIEWED_FOR_FOLLOWUP: evaluate further; this is not approval.

Free-text notes alone must not automatically clear source quality flags.

## Correction handling

Allow only documented, unambiguous formatting normalization in the first
implementation, such as YYYY-M to YYYY-MM or a single numeric value with
an explicit compatible unit.

Compare every proposed correction with its original answer.

Do not automatically accept:
- Missing or ambiguous values changed to zero.
- A range changed to its midpoint or either endpoint.
- A daily rate interpreted as a multi-day total.
- Days converted to experience months without an agreed policy.
- A guessed category or payment basis.
- Actual payment inferred from agreed pay or advertised amounts.

Corrections requiring respondent clarification remain held.
Preserve original values and record every applied normalization.

## Work-date window

Measure the six-calendar-month window relative to the original survey
submission date, not today's date or the review date.

Use an explicitly configured timestamp format. Do not guess ambiguous
day/month ordering.

For month-only work dates:
- Entire month before the cutoff: outside the window.
- Entire month after submission: future.
- Entire month within the window: date-window check passes.
- Month overlapping either boundary: exact work date requires review.
- Missing or ambiguous dates: hold.

Passing this check verifies date consistency, not the truth of the answer.

## Payment consistency

Require:
- Identifiable individual payment.
- Fully paid status.
- Positive, finite actual received payment and actual hours.
- Consistent payment period, hours and worked days.
- A supported category.
- No unresolved relevant payment contradictions.
- Explicitly reviewed separation of monetary extras and reimbursements.

In-kind benefits must remain distinguishable from monetary payments.
Blank reimbursement or cost answers must not become zero.

Missing optional features remain unknown.
Do not discard valid records merely because an optional feature is unknown.

## Outputs and boundaries

Produce candidate records, held/excluded-record reasons and a manifest.
Every input record must be accounted for.

Exploratory candidates must remain production_training_approved: false.
Keep their status distinct from production training approval.

An empty candidate set is valid. Do not relax checks to increase its size.
Report candidate counts before attempting the existing median baseline.

No automatic retraining, model promotion or HTTP route is enabled.
Respondent grouping, permitted data use and production evaluation remain
separate requirements.

## Local validation evidence

- 106 correction/date-policy tests passed.
- 60 candidate-export tests passed.
- Full ML suite: 531 tests passed.
- Private export evaluated 50 survey records:
  9 exploratory candidates, 39 held and 2 excluded.
- All input records were accounted for.
- Existing baseline trainer successfully fitted the 9 candidates.
- Both baseline policies reported leave-one-record-out MAE of
  354.0741 LKR/hour and median absolute error of 229.1667 LKR/hour.

These are exploratory diagnostics on a small, selected self-reported
sample. Results are not comparable as model improvement against the
earlier 13-record pilot because the evaluated records changed.

Private datasets, audit outputs and fitted models remain excluded
from Git. Production approval, independent evaluation, automated
retraining and live serving remain pending.

Hosted CI and PR review have not yet been verified for this change.