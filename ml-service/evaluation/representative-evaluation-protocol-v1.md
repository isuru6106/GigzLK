# Representative ML evaluation protocol and failure matrix v1

Status: PROPOSED evaluation procedure, not live attachment approval. Updated from
main `8e613f5` after #435. No approved representative dataset, accepted quality
threshold or production SLO is supplied. The later [Step 4 candidate](../../docs/deployment/member4-ml-step4-activation-v1.md)
arms only the code capability; normal startup, production composition and live
acceptance remain denied/pending. This protocol grants no activation approval.
See [Step 3 synthetic evaluation and latency evidence](step3-eval-latency-v1.md).
See also [human-labeled draft results v1](representative-eval-results-v1.md):
50 fictional draft queries were reviewed and adjudicated, then split by task family
before calibration. The higher E5 investigation floor removes observed test
no-match false positives but loses four Sinhala positives. This is not sampled
representative-data acceptance; neither threshold is approved for live promotion.
The report keeps calibration, untouched test and pooled descriptive results separate.
#431 is general Docker setup and #433 is deployment automation, not ML acceptance;
#434 (`30f90a3`) added inference isolation and #435 (`cdf6397`) supplied positive
hashed CPU packaging/cache-only model-load evidence. None authorizes live consumers.

## Dataset, languages and comparisons

Obtain source-owner/Member 2/3/4 approval for purpose, provenance, redacted fields,
consent, authorized readers, withdrawal mapping and retention before importing data.
Keep private data and identifying/free-text reports outside Git. Retain approved
hashes, policy/source revisions and label-review evidence under access control.

Freeze development/calibration and held-out sets before threshold selection. Split
by owner/entity and near-duplicate group; apply chronological cutoffs for historical
predictions. Prevent record/rephrasing leakage. Independent reviewers label without
seeing model rankings, adjudicate disagreements and record agreement/exclusions.
Do not relabel to improve a score. Synthetic-relevance-v1/v2 remain DRAFT_UNREVIEWED
development fixtures, not held-out representative acceptance sets.

Proposed required coverage: English, Sinhala, Tamil, code-switching, transliteration,
spelling variations and short/long inputs. Source owners must ratify required
languages and per-slice sample sizes. Unsupported slices remain abstaining: E5's
multilingual capability does not make the English sentiment lexicon multilingual.

For approved retrieval directions use identical pools with hard related alternatives,
unrelated distractors, multi-match and true no-match queries. Require complete
candidate judgments and deterministic ID tie-breaking. Visibility/eligibility are
separate authority checks. Compare pinned E5 against existing Jaccard AND reproducible
BM25 with frozen tokenizer/parameters; include character n-gram TF-IDF for spelling/
transliteration. The Step 3 synthetic runner now includes fixed-parameter BM25 alongside Jaccard;
representative baseline review, language-aware segmentation and character n-gram
TF-IDF remain future work. Synthetic baseline scores establish no acceptance.
Report Precision/Recall/NDCG@K, coverage, no-match false positives, missed-match
abstention, slice sample counts and uncertainty intervals. Select score floors on
calibration data only. Infrastructure failures must not become empty/no-match results.

## Purpose-specific acceptance and abstention

Before a held-out run owners must approve numeric limits/minimum slice sizes in a
versioned plan. UNSET limits block acceptance. This protocol invents no thresholds.
Report abstention/failure denominators alongside answered-case metrics.

| Purpose | Required quality evidence | Mandatory safety/abstention |
| --- | --- | --- |
| Sentiment | Independent positive/negative/mixed labels; macro-F1/confusion matrix by language; negation, sarcasm, ambiguous/no-text/no-term cases | Current PRIVATE_ML_APPROVED and exact source/revision/purpose approval. Missing/unsupported language stays unknown. review-lexicon-v1 is not E5 and has no calibrated probability. No eligibility/enforcement use |
| Activity risk / review_risk | Approved target labels and authoritative completed observation windows; precision/recall and false-positive burden by slice; evaluate review_risk signals separately | Missing counts remain unknown, never zero. Explainable advisory output only, no fraud verdict/sanction. No fairness or accuracy claim without representative evidence |
| Fair pay | Approved received LKR per ACTUAL_HOUR, chronological cutoff and source/normalization/approval hashes; eligible coverage, MAE/median absolute error and signed error by category/time | ABSTAIN without current source-bound approval/adequate evidence. No advertised salary/budget/collection-receipt substitution or invented estimate. Previous exploratory work established no accuracy metric |

Privacy, Auth receiving/action review and model-purpose acceptance are separate.
Hidden/deleted evidence permits purge/discovery only, not analysis. Track source,
policy/model provenance; purge all dependent purposes and prevent stale replay or
restored backups from resurrecting them. Require joint source-to-consumer recovery
checks; component fixtures cannot establish cross-service acceptance.

## Cache-only integrity and representative performance

- Check vector-model.json hash and pinned E5 revision
  614241f622f53c4eeff9890bdc4f31cfecc418b3, normalized 384 dimensions,
  query:/passage: prefixes, max length 512 and preprocessing version.
- Validate cached config/tokenizer/pooling/safetensors against independently approved
  hashes, not nonempty filenames. Verify dependency/ABI compatibility offline.
- Load with local_files_only=True, trust_remote_code=False, token=False and
  safetensors only. Missing/corrupt assets block readiness: no downloads, alternate
  models, random vectors or permissive fallback. Actually encode cache-only and
  validate finite, normalized, correctly sized vectors before claiming work.
- Separate cold load/first encode from warmed query/passage batches. Record
  p50/p95/p99/min/max, failure counts, throughput and RSS peak/delta. Use representative
  lengths/batches, sustained concurrency and saturation on target hardware. Ratify
  queue/pool headroom and limits from measurements; record CPU/Python/package/thread
  settings and model/data hashes. No hardware benchmark establishes a production SLO.
- Bound queue/model/DB/retry/shutdown budgets end-to-end. Timeout/lease expiry does
  not prove rollback. The [inference isolation adapter](inference-isolation-v1.md)
  now runs existing processing in explicitly pre-warmed persistent CPU children with hard inference
  deadlines, cancellation, bounded recycling and retained capacity until reap. Explicit consumer
  attachment requires an explicitly ready worker; normal startup remains denied. Parent gate/authority and
  settlement checks remain after inference. Representative cold-load/concurrency,
  OS/container resource limits and operational shutdown/cleanup acceptance are
  still required; synthetic execution tests establish no production SLO.

Existing offline benchmark (no weights needed):

    python ml-service/scripts/benchmark-vector-latency.py --dry-run --iterations 20 --batch-size 8 --score-sizes 100,1000,5000

Actual cached-model benchmarking is separate. Do not use an uncached benchmark as a
download workaround. Preflight inventory PASS proves neither hashes/load nor quality.

## Packaging readiness (separate from execution isolation)

The hardened ml-service/Dockerfile now includes vector-model.json and packaged
scripts, non-root CPU API runtime and an optional offline model-cpu target. See
[specific packaging requirements](../scripts/README-container.md): the default API
lock still excludes optional model/consumer dependencies. A reviewed fully hashed
Linux CPU wheelhouse and read-only independently verified model cache must be
supplied separately. Positive model-cpu build, native CPU ABI and actual pinned cache-only model-load
evidence are recorded in [Step 2 proof](offline-cpu-proof-v1.md) at `cdf6397` (#435).
No weights or representative acceptance were committed. Step 3 adds synthetic
multilingual ranking and serial cold/warm benchmark evidence, not sustained-load
or live operational acceptance.

## Operational requirements and activation

Provide low-cardinality aggregate metrics for oldest backlog age, pending/claimed
counts, retries/retention exhaustion, denied authority/source, inference latency/
timeouts, active/queued saturation, SQL/pool waits, stale settlement, uncertain ACK/
commit recovery, withdrawal lag and purge failures. Never label/log payload text,
account/source IDs, tokens, cookies or private paths.

Alerts must distinguish broker/DB/model failure, stalled backlog, repeated authority
denial, saturation and purge/withdrawal failure. Agree thresholds/holds, dashboards,
on-call delivery and runbooks from representative load. Existing Learning monitoring
does not cover ML. Require broker TLS/ACL/topic approval, durable replay/retention,
independent restore controls, native joint drills and explicit gate/environment
activation authorization. Phase 4 E2E alone cannot unlock any gate.

## Automated synthetic matrix and evidence limits

From ml-service with the existing approved Python environment:

    python -B -m pytest tests/test_ml_failure_matrix.py tests/test_event_consumers.py tests/test_consumer_composition.py tests/test_retrieval_evaluation.py tests/test_benchmark_vector_latency.py tests/test_live_attachment_readiness.py -q -p no:cacheprovider

Set PYTHONDONTWRITEBYTECODE=1, HF_HUB_OFFLINE=1 and TRANSFORMERS_OFFLINE=1. The new
matrix forbids socket connections, uses temporary synthetic files, and launches
no service, model download, database or broker.

| Failure | Executed assertion | Limit |
| --- | --- | --- |
| Missing/corrupt weights | Real E5Encoder/Processor/Worker with injected loader errors; cache-only flags pinned, no settlement/fallback | Not native safetensors corruption validation |
| Unsupported language | Real Processor returns unknown; risk score unknown and fair-pay ABSTAIN without evidence | Not representative quality evidence |
| Source unavailable | Worker performs no processing/settlement and requests retry | Observation-only store fixture |
| Timeout/stall | Provider timeout produces no result; withheld encoder cannot settle; late result after gate/grant revocation denied | Original provider fixture only; #434 separately tests process kill/reap deadlines |
| Capacity exhausted | Real PostgresStore.accept branch denies before inserts | SQL-spy responses, not native capacity/load proof |
| Lost ACK | Real KafkaReceiver rewinds/replays; duplicate detection creates no work; actual retry SQL retains original claim predicate | Fixture broker/SQL, not COMMIT durability proof |
| Stale resurrection | Real PostgresStore.finish on newer/deleted source never upserts old result; deleted source purges | SQL-spy branches, not transaction/restore proof |

Native guarantees remain in consumer_checks/test_postgres.py, run separately using
CONSUMER-VERIFICATION.md's owned disposable fixture. This network-free matrix neither
replaces nor silently reruns PostgreSQL/Kafka tests. The synthetic six-stage Reviews
drill is complementary evidence, not live acceptance. All protected gates stay locked.

## Step 3 evidence interpretation

The SYNTHETIC-EXTENDED fixture has 12 draft queries (en, si, si-Latn), 9 English
candidates, hard alternatives, multi-match and no-match examples. Labels were
frozen before model scoring; there is no independent review or representative
sampling. Tamil and wider language/length/task slices remain unverified.
The metric CLI requires explicit `--allow-synthetic` plus an exact synthetic
split/label/status; its existing reviewed-heldout default remains strict. Both
paths always report representative_quality_accepted=False and gate=False.
No score floor is calibrated on these examples: top-K retrieval must report its
no-match false results honestly. Quality acceptance remains BLOCKED until approved
real held-out data, leakage-safe splits, language review, purpose-specific numeric
criteria and responsible owners are provided. Retrieval cannot establish sentiment,
risk, review-risk or fair-pay quality. See the Step 3 evidence for benchmark limits,
the historical cold-per-request baseline. [Step 3b](step3b-prewarm-abstention-v1.md) adds persistent pre-warming and draft synthetic-only abstention calibration; independent held-out acceptance and operational budgets remain pending.
