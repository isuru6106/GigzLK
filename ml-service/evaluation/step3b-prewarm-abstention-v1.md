# Step 3b: persistent pre-warm and draft no-match abstention

Evidence captured 2027-01-01, from branch `fix/member4-ml-prewarm-and-abstention`
based on `6a41d60` (merged Step 3 evaluation). This is **synthetic calibration and
isolated execution evidence only**, not representative quality or live acceptance.
All protected gates remain closed. No accepting consumer/provider is installed.

## Isolated CPU execution

The task-owned Azure temporary build used the existing 56 hash-pinned CPU wheels
and nine hash-verified cached model assets. It did not change the live stack,
read credentials, contact a live database or download model weights.
Image: Linux/amd64, Python 3.13.18/cp313, **2,000,715,244 bytes**, UID/GID
10001:10001. Runtime: `--network none --read-only`, 256 MiB tmpfs, 3 GiB memory,
one CPU, 128 PIDs, all capabilities dropped, no-new-privileges. The VM has two
vCPUs; these serial measurements include scheduling/background-load variability.
CPU-only installed-package validation and the hash-required offline build passed.

Pinned `intfloat/multilingual-e5-small` revision:
`614241f622f53c4eeff9890bdc4f31cfecc418b3`. The persistent child verifies asset
hashes, loads once, performs first encode before ready, and validates 384-dimensional
normalized output. Query/passages retain explicit `query: ` / `passage: ` prefixes.

| Measurement | Samples | p50 ms | p95 ms | p99 ms | min/max ms |
| --- | ---: | ---: | ---: | ---: | --- |
| Historical cold-per-request embedding | 3 | 11732.546 | 12342.767 | 12397.009 | 10529.458 / 12410.570 |
| Persistent warm embedding, including IPC | 100 | 23.590 | 35.150 | 39.967 | 22.585 / 40.065 |
| Persistent warm query, including IPC | 100 | 34.252 | 64.667 | 90.013 | 26.564 / 90.737 |

Persistent startup: **12801.553 ms**, including asset verification, imports, model
load and first encode. Final local state: ready, one available slot, zero queued
requests, zero restarts. Percentiles use the existing `(n-1)*q` interpolation.
Cold samples include interpreter/teardown; they do not include the new startup
asset-hash verification. They are a historical path comparison, not identical phases.

In the same network-none/read-only image, missing cache and a mismatched pinned
manifest failed closed with fixed `ML_INFERENCE_STARTUP` in 1071.829 ms and
451.001 ms respectively. Neither became ready. No fallback encoder was used.
The first harness attempt rejected a non-canonical synthetic Snapshot before
inference; it was corrected to use the existing `canonical` helper. A complete
mocked benchmark-wiring regression covers this construction separately.

Recommendation for a **reviewed future host**: create one capacity-budgeted worker,
explicitly pre-warm before attachment/claim, and withhold model readiness until
ready. The configurable 30 s startup / 1 s request defaults passed this run; keep
request deadlines below claim leases. Do not increase budgets or declare an SLO
from these samples. Measure sustained representative lengths, concurrent load,
memory, saturation, recycling and shutdown on deployment hardware first.

Reproduce inside the reviewed CPU-model image with the fixed cache mounted
read-only and both offline flags enabled; mount these verification-only files
at their matching `/app` paths (they are not all included in the production image):

```sh
# From ml-service, using approved cached model/dependencies only:
python -B scripts/verify-step3b-prewarm.py --output /tmp/unique-step3b-evidence --samples 100 --cold-samples 3
```

The script needs `scripts/evaluate-step3-synthetic.py`, the existing benchmark and
held-out scripts, and `evaluation/synthetic-extended-multilingual-v1.json`. It uses
real isolated E5 children, never a synthetic encoder. Outputs contain aggregate
metrics/hashes only. A nonzero exit indicates failure, not no-match success.

## Synthetic-only draft calibration

Frozen fixture: 12 EN/Sinhala/Singlish queries, nine candidate passages, three true
no-match queries; hash
`36f85fdae07143aca8fd8f35e2989e2994043a982cddda845a5e108bdd7a0fbd`.
This same tiny development fixture is used to select and report the floors; it is
**not held out**, independently judged or representative. It cannot approve a
production threshold. No source text/labels were edited to improve the result.

`SimilarityPolicy(min_similarity_threshold={"e5": ...})` is an explicit internal
selection boundary, not a new accepting API or consumer. Missing/unknown/invalid
configuration raises `ML_ABSTENTION_CONFIGURATION`, never an empty success.
Selected-method finite score validation precedes unchanged score/ID ordering;
scores exactly at the threshold qualify. Below-floor/empty pools return explicit
`NO_MATCH` plus `BELOW_MIN_SIMILARITY` / `EMPTY_CANDIDATE_POOL`. Infrastructure or
authority failures must remain errors, never be converted to an empty score pool.
There is no default floor and no automatic lexical fallback. Thresholds do not
authorize disclosure and do not apply to sentiment, risk or fair-pay purposes.

| Method | Draft floor | No-match queries with results before → after | Positive queries emptied | Interpretation |
| --- | ---: | --- | ---: | --- |
| E5 cosine | 0.818421136665972 | 3/3 → 0/3 | 0/9 | Synthetic-separable; all nine positive queries retain expected relevant matches |
| Jaccard | 0.04761904761904762 | 3/3 → 0/3 | 2/9 | Infeasible single floor if all positives must survive |
| BM25 | 1.3405923492148395 | 3/3 → 0/3 | 2/9 | Same lexical zero-overlap limitation; not an approved fallback |

E5 highest no-match score = 0.7982264408137654; lowest positive best-relevant
score = 0.8386158325181787. Draft floor is their midpoint. After thresholding,
no-match abstention precision/recall = 1/1, false-positive rate = 0, positive-query
abstention rate = 0 on this fixture. Recall@3 and MRR@3 = 1 for each language;
NDCG@3 = 1 (EN), 0.982256 (SI), 0.954696 (Singlish).

Lexical baselines have positive Sinhala queries with best relevant score zero;
the conservative next-representable floor above each negative peak necessarily
loses two positives. Their abstention precision is 0.6, recall 1; this tradeoff is
reported, not hidden by per-query thresholds or fabricated matches.

Full aggregate machine evidence:
[step3b-prewarm-abstention-v1.json](evidence/step3b-prewarm-abstention-v1.json).
Recalibrate on a separate approved representative calibration split, freeze floors,
then test once on independently labelled representative held-out data before any
activation. Human quality/coverage/failure thresholds, source/custody/restore
contracts, resource budgets and explicit team/environment approval remain required.

## External representative dataset / separate labels

The metric-only harness accepts anonymized external paths without loading weights:

```sh
python -B scripts/evaluate-heldout-rankings.py --dataset /approved/heldout.json --labels /approved/independent-labels.json --rankings /approved/frozen-rankings.json --k 3 --output /private/new-metrics.json
```

Dataset exact shape:
`{"schema_version":1,"split":"heldout","languages":["en"],"queries":[{"id":"q1","language":"en"}]}`.
Separate labels exact shape:
`{"schema_version":1,"judgment_status":"INDEPENDENTLY_REVIEWED","dataset_sha256":"<dataset-byte-sha256>","labels":{"q1":{"candidate1":3,"candidate2":0}}}`.
Grades are integers 0..3, relevant >=2. Every query needs a complete, explicit
candidate-grade map; a true no-match has no grade >=2. Rankings exact shape:
`{"dataset_sha256":"<hash>","labels_sha256":"<labels-byte-sha256>","model_config_sha256":"<vector-model-byte-sha256>","rankings":{"q1":["candidate1"]}}`.

Files are capped at 1 MiB; duplicate/extra/missing keys, invalid IDs/grades,
unknown/duplicate ranked candidates and hash mismatches fail closed. Declarations
are not verified approval: reports always keep quality acceptance and attachment
false. Existing embedded-label files and explicitly opted-in synthetic mode remain
supported. Never calibrate on the representative held-out labels.

Reports add MRR@K for positive queries, no-match abstention precision/recall,
no-match false-positive rate and positive-query abstention rate, by language and
overall abstention counts. Undefined denominators are null, not perfect scores.
Recall/NDCG/MRR means exclude true no-match queries; Precision@K retains its existing
K denominator. Raw text, identities, embeddings and per-query labels are not copied
into the aggregate report. Evaluation output itself must still be stored under the
dataset's approved access/retention policy.

## Verification and cleanup

- Full CI-equivalent `python -B -m pytest tests -q -p no:cacheprovider`:
  **904 passed** (122.16 s). This includes owned process lifecycle/health/capacity,
  cancellation/revocation, cache-negative, abstention and external-label regressions.
  Native broker/database integration suites are separate and were not started.
- Ruff on all changed Python files passes, run from `ml-service`. The broader
  `ruff check app tests` retains 31 inherited findings versus 33 at the base;
  baseline comparison finds no newly introduced findings. No unrelated lint cleanup
  or ignores were added.
- The actual optional CPU-model target built with hash-required offline wheels.
  The positive benchmark and both cache-negative container checks passed.
- All task-labelled VM containers/images, the dedicated builder/state volume and
  task temporary directory were removed. All 17 pre-existing container IDs remained
  present; other concurrent VM activity is outside this evidence. No live container,
  database, secret, shared volume or deployment configuration was changed.
