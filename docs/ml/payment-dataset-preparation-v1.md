# Payment dataset preparation v1

Status: offline review staging implementation. Local validation accompanies
the supplied code; repository CI and integration must be verified separately.

## Purpose

Read records.jsonl from import-worker-survey.py, using exactly the
worker-survey-review-v1 schema. Stage numerically consistent records and
a review queue. This is an intermediate pipeline step, not training approval.

It does not read raw Google Forms CSV, the 39-column pilot CSV, Excel,
advertisements or live platform events. Those formats need separate reviewed
adapters. Existing pilot outputs and baseline models remain unchanged.

## Rules

- Require the normalized importer schema, LKR, WORKER_SURVEY, PENDING and
  training_eligible false. Reject extra fields, duplicate keys/IDs and invalid
  numeric representations before creating the output directory.
- Preserve decimal strings and unknown values without filling missing amounts.
- Check individual, fully paid, positive received amounts and actual hours.
- Check worked days, payment-period consistency, deduction reconciliation,
  category, experience contradictions and work-condition contradictions.
- Preserve upstream review flags. Flags beyond the documented informational
  baseline block numeric candidacy, including benefits needing review and
  possible duplicates. Unknown future flags also block candidacy.
- Do not subtract deductions from payment already reported as received.
- Never infer actual payment from agreed or advertised amounts.
- Put every record in the pending review queue, including numeric candidates.
- Keep all records ineligible for training; do not generate baseline-input CSV.

Numeric candidacy means only that these checks found no numeric/period blocker.
It does not establish truth, representative coverage, independent respondents,
permitted training use or a suitable prediction target. A zero-candidate result
is a valid quality outcome, not a reason to relax rules automatically.

## Freshness and provenance

The current importer omits submission timestamps and free text. Therefore this
step cannot independently verify the six-month window relative to submission,
the meaning of the original benefit/payment answers, or consent provenance.
It does not infer freshness from today's date or from the filename.

The JSONL input hash binds this run to the normalized input bytes. Retain the
original import's quality-summary.json privately for its raw CSV hash and
eligibility/exclusion counts. The preparation run is not a cryptographic
attestation of eligibility or authenticity. Do not merge repeated exports:
importer record IDs are file/row identifiers, not stable respondent identities.

## Outputs

- numeric-candidates.jsonl: unchanged normalized records passing these checks.
- review-queue.jsonl: one entry per input record, numeric blockers and required
  manual review areas, with training_eligible false.
- quality-summary.json: input hash, policy version, counts, blocking reasons
  and explicit unapproved/not-production indicators.

CLI paths must resolve beneath ml-service/data/. That directory is ignored by
Git. Outputs are private; do not commit them. The library function prepare()
accepts explicit paths for isolated tests; CLI callers enforce private paths.
Limits are 25 MB and 5,000 normalized records. Existing output directories are
never overwritten. Malformed inputs are rejected before writing; an unexpected
disk failure can leave a partial new directory, which must not be treated as a
completed run. Use a fresh output directory after investigating a failed run.

## Run

From the repository root, select a genuine normalized survey import, not the
cleaned 39-column CSV. The following uses the existing import-01 as an example;
its counts describe that old import, not the full 100-record pilot.

```powershell
$vectorPython = ".\ml-service\.venv-vector\Scripts\python.exe"
$prepareRun = Get-Date -Format "yyyyMMdd-HHmmss-fff"

& $vectorPython -u .\ml-service\scripts\prepare-payment-dataset.py `
    --input .\ml-service\data\survey-private\import-01\records.jsonl `
    --output-dir ".\ml-service\data\survey-private\prepared-$prepareRun"

if ($LASTEXITCODE -ne 0) { throw "Payment dataset preparation failed." }
```

## Next boundary

Before exporting approved exploratory baseline input, define a hash-bound review
decision format, evidence references, correction policy, recency provenance,
target/pay-component checks and duplicate/group handling. Review must not turn
a row into production-approved data merely by setting a boolean.

Future platform records need owner-reviewed completed-job, approved-hours and
confirmed-payment contracts, permitted-use/retention rules and prediction-time
features. This implementation does not consume those records, schedule
retraining, compare regression models, promote a model or expose an endpoint.
