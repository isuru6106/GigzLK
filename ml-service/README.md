## Disabled Phase 2 consumer attachment

See [CONSUMERS.md](CONSUMERS.md) for durable Kafka intake, background processing,
version-fenced pgvector publication and explicit missing source/policy contracts.
Normal startup remains default-denying/disconnected; see
[CONSUMER-VERIFICATION.md](CONSUMER-VERIFICATION.md) for current test evidence.

## Current Member 4 integration evidence

See [Phase 1 handoff](../docs/api/member4-phase1-http-v1.md) for the existing offline matching/vector model and shared-stack boundaries. Regression: 607 tests passed on 11 December 2026; live embedding events, eligibility/source contracts and representative-data validation remain pending. Historical scaffold descriptions below do not supersede later implementation evidence.

# GigZLK ML Service

## Current scope

Independent FastAPI service foundation:
- Liveness and readiness endpoints
- Validated environment configuration
- Optional interactive API documentation
- Automated health/configuration tests
- Non-root Docker image
- Optional Compose profile
- GitHub Actions test/build workflow

Matching, recommendations and trained models are not implemented yet.
There are no database, Redis or Kafka connections in this foundation.
Readiness currently indicates application startup only.

## Local Python setup

Run from the repository root. Python 3.13 is the tested runtime.

```powershell
py -3.13 -m venv ml-service/.venv
.\ml-service\.venv\Scripts\python.exe -m pip install -r ml-service/requirements-dev-lock.txt
```

Start the API:

```powershell
.\ml-service\.venv\Scripts\python.exe -m uvicorn app.main:create_app --factory --app-dir ml-service --host 127.0.0.1 --port 8000
```

Endpoints:
- http://127.0.0.1:8000/health/live
- http://127.0.0.1:8000/health/ready
- http://127.0.0.1:8000/docs

Press Ctrl+C to stop the local server.

## Configuration

| Variable | Default | Allowed values |
|---|---|---|
| ML_ENVIRONMENT | development | development, test, staging, production |
| ML_DOCS_ENABLED | true | Boolean values such as true or false |

Settings read process environment variables.
.env.example is a template; .env files are not loaded automatically.

Example, before starting the local server:

```powershell
$env:ML_ENVIRONMENT = 'development'
$env:ML_DOCS_ENABLED = 'false'
```

Invalid settings prevent application creation.
Disabling docs removes /docs and /openapi.json.
It does not provide authentication.
The environment label does not automatically change other settings.

## Tests

```powershell
Push-Location ml-service
try {
    .\.venv\Scripts\python.exe -m pytest tests -q
} finally {
    Pop-Location
}
```

Tests cover startup/shutdown readiness, liveness independence,
configuration validation and documentation route controls.

## Docker Compose

First complete infrastructure setup in:
../docs/deployment/local-development.md

From the repository root:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml --profile ml up -d --build --wait ml-service
```

Containerized API:
- http://127.0.0.1:8001/health/live
- http://127.0.0.1:8001/health/ready
- http://127.0.0.1:8001/docs

The container listens internally on port 8000.
The published Windows port is 8001, bound to loopback.
The ML service has no declared infrastructure dependencies yet.

Compose currently sets ML_ENVIRONMENT and ML_DOCS_ENABLED explicitly.
Changing host environment variables alone does not override those values.

Stop only the ML container:

```powershell
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml stop ml-service
```

## Container behavior

- Python 3.13 slim base image on Debian 13 (Trixie)
- Runtime dependencies only. The build checks them with pip, then removes pip from the image.
- Runs as UID/GID 10001
- Readiness-based Docker health check
- No credentials or local virtual environment copied into the image

Runtime and test dependency versions are pinned in requirements-lock.txt
and requirements-dev-lock.txt for Python 3.13.

Docker installs the runtime lock. Local development and CI install the
development lock, which includes the runtime lock.

requirements.txt and requirements-dev.txt declare direct dependencies.
When updating dependencies, update those declarations and the affected
lock entries together, then verify installation, dependency consistency,
tests and the runtime image on Windows and Linux.

These files pin package versions without artifact hashes.
The Docker base image is still referenced by a mutable tag.

## CI

.github/workflows/ml-service.yml runs on relevant pull requests
and pushes to main. It installs dependencies, checks consistency,
runs tests and builds the image on Linux.

The workflow does not publish images or deploy.
Security scanning, application metrics and structured request logging
are not implemented in this foundation.

## Integration boundaries

Domain services retain their business data and authorization.
Future ML integrations use agreed APIs/events, not private tables.
Financial decisions remain owned by Payment Service.

Only health and documentation routes exist.
Authentication and gateway integration must precede exposure of
future sensitive ML endpoints outside local development.


## Job-worker matching

POST /api/v1/ml/match accepts job and worker snapshots and returns
an explainable rule-based suitability assessment.

Scoring version: rules-v1.

Weights:
- Skills: 50%
- Relevant experience: 20%
- Availability: 20%
- Location: 10%

Unknown required worker information produces an INCOMPLETE assessment
with a null overall score. Known schedule and location mismatches
remain visible in warnings.

This score is not a hiring probability. Domain services retain final
eligibility and assignment checks.

The matching endpoint currently has no caller authentication.
Use synthetic data on loopback only until authorization is implemented.

See ../docs/ml/matching-v1.md for the proposed contract and boundaries.

## CI runtime image vulnerability report

After building the ML runtime image, ML CI starts it without publishing a
port, waits for its readiness check, and verifies non-root execution and
basic SQLite and zlib operations. It records the installed OS package
versions and removes the test container.

The Debian 13 base addresses the Debian 12 image findings for
[CVE-2025-7458](https://security-tracker.debian.org/tracker/CVE-2025-7458)
and [CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853).
Debian notes that the latter involves MiniZip code that its Debian 12 zlib
package does not build.

The build upgrades `libzstd1` and requires at least Debian's fixed version
for [CVE-2026-124851](https://security-tracker.debian.org/tracker/CVE-2026-124851).
The smoke test verifies pip is absent from the running image. Removing
the installer also removes the bundled copies of MessagePack, setuptools
and urllib3 reported in the earlier image scan.

CI then scans the image in the
runner's local Docker engine with [Trivy](https://trivy.dev/docs/latest/target/container_image/).
The job logs show known high and critical vulnerabilities in installed
operating-system and Python packages, including entries without a fix.

This is a report-only baseline. Vulnerability findings do not fail the job,
but a build, test, or scanner error still fails it. The image stays on the
runner. CI does not push an image or deploy it. Source scanning, other images
and a vulnerability gate are separate work.
## Offline review heuristics

The functions in `app.offline_review_signals` accept validated snapshots for
offline review. They use fixed rules without model training. The test
fixtures are synthetic and measure rule behavior.

- `check_job_quality` reports completeness, schedule consistency and a
  short-description heuristic (fewer than eight whitespace-delimited words).
  Findings identify the affected field and rule. Use them to guide draft review.
- `analyze_review` uses a small English lexicon for explicitly tagged English
  text, including `en-LK`. It recognizes immediate negation and returns
  positive, negative, mixed or unknown with a reason. Themes are keyword
  matches for communication, payment, punctuality and work quality. Missing
  language, unsupported tags such as Sinhala and Tamil, empty text and
  unmatched sentiment terms return unknown. Accuracy for dialect, sarcasm,
  code-switching and longer negation patterns is unmeasured.
- `detect_fake_review_signals` uses candidate and historical reviews for one
  target, through the candidate timestamp. It reports normalized exact text
  reuse across authors for text of at least 30 characters, three or more other
  authors in the trailing hour, and extreme rating/text disagreements. An
  empty list means the supplied observations did not trigger a rule. Incomplete
  history can hide signals. Shared wording or busy periods can trigger them.
- `assess_activity_risk` accepts distinct job posts, applications and failed
  payments counted in the same completed trailing 24-hour window. Example
  thresholds are 20, 50 and 5 respectively. The score counts triggered rules
  from zero to three when all metrics are present. Partial input keeps the
  score unknown and can still surface observed threshold crossings. The
  category indicates review, insufficient data or no observed signals.

Each signal exposes its observation, threshold and comparison. Human reviewers
need the surrounding context before drawing conclusions. These functions
provide no routes or automated decisions. Live use requires reviewed source
contracts, representative approved data and independent threshold validation.

## Offline demand forecasting

`app.demand_forecasting` forecasts how many distinct jobs will first be
published in one category and location in the next Monday-to-Sunday week
(Asia/Colombo). The caller supplies one series of counts, bucketed by first
publication time, as available at the close of each week. The forecast week
is the first week beyond the observation cutoff. Reposts or edits of the
same job do not increment the original posting count.

The forecast is the mean of the four immediately preceding closed weeks.
An explicit zero contributes to the mean. A short history or a gap causes
abstention, with missing dates reported when the history spans the required
window. Duplicate, current and future observations are rejected.
Walk-forward evaluation compares mean absolute error in jobs per week
against the last-week count on the same observed targets. It reports skips
for missing targets and missing lookbacks. Later observations never enter
an earlier prediction. The caller must supply historical as-of counts since
the baseline cannot detect retrospective source revisions.

Tests use synthetic counts and establish rule behavior. Production evaluation
requires approved, point-in-time posting records, stable category and
location identifiers, and source coverage that distinguishes zero from
missing periods. The baseline returns a point estimate.

## Offline job recommendations

`app.offline_job_recommendations.recommend_retrieved_jobs` takes the existing
`SyntheticJobRequest` built from retrieved vector candidates and structured
snapshots. It reuses the matching assessment and known availability/location
mismatch filters. The caller chooses independent, positive floors for
cosine similarity (up to 1) and rules-based suitability (up to 100).
Candidates at either floor pass that floor. Selected results retain
semantic similarity descending, then job ID, with contiguous ranks.

An empty retrieval pool returns `empty_pool`. When there are no results,
`insufficient_information` indicates a candidate passed the relevance floor
and known-mismatch checks but has an incomplete assessment. `no_match`
means every candidate in the supplied pool failed a known check. Known
zero scores keep their meaning. The response counts removals by first
applicable reason, in mismatch, similarity, then assessment order.

Synthetic vector fixtures exercise retrieval through selection. Live use
requires canonical IDs and revisions, authoritative visibility, freshness
and worker eligibility, pagination and candidate budgets, independently
judged ranking thresholds, and frontend/API empty-result and disclosure
contracts. A recommendation confers no permission to view or apply.

### Historical demand trend

The offline forecast compares the latest four closed weeks with the preceding
four closed weeks. Trend is rising/falling/stable by the sign of the difference
in mean weekly postings. The output includes the prior mean and absolute
change in postings per week. This descriptive rule uses no future observations.
Missing comparison weeks produce unknown trend while retaining an otherwise
valid forecast. It provides no calibrated significance or uncertainty.
