# Step 3: synthetic multilingual ranking and cold/warm latency v1

**Execution PASS; representative quality acceptance BLOCKED.** Verified 2027-01-01
from main `8e613f5` after #435. No private user data, production calls, accepting
provider, deployment or gate activation. `DOMAIN_ATTACHMENT_READY = False` and all
other protected gates remain unchanged. Recorded aggregates are under
[evidence](evidence/step3-run-v1.json).

## Dataset audit and frozen synthetic scope

No approved real/anonymized representative held-out dataset or ratified numeric
acceptance plan was found in the inspected tracked evaluation files or supplied
for this run. Existing v1/v2 are English `DRAFT_UNREVIEWED` development fixtures;
frontend mocks are not representative data. Do not promote any of these to real
held-out evidence merely to satisfy a script.

New [SYNTHETIC-EXTENDED fixture](synthetic-extended-multilingual-v1.json):

- 12 public, hand-authored draft queries: four each English (`en`), Sinhala (`si`)
  and Singlish/romanized Sinhala-English (`si-Latn`); nine English skill passages.
- Four parallel semantic templates repeated across languages, not 12 independent
  samples: cafe drinks, Python CSV work, event still photography and no-match dentistry.
- Complete grades for every candidate, close alternatives, multi-match and three
  true no-match examples. Texts/grades were fixed before model scoring and were
  not edited to improve the results. No independent native-language review claimed.
- Frozen fixture SHA-256:
  `36f85fdae07143aca8fd8f35e2989e2994043a982cddda845a5e108bdd7a0fbd`.
  Scoped LF attributes preserve its bytes across checkouts.
- This intentionally tests cross-language queries against English passages. It
  does not cover representative language balance, Tamil, long/short production
  inputs, real population/task distributions, fairness or owner eligibility.

## Actual ranking execution, no relabelled review status

Pinned E5: `intfloat/multilingual-e5-small`, revision
`614241f622f53c4eeff9890bdc4f31cfecc418b3`, 384 normalized dimensions, explicit
`query: ` / `passage: ` prefixes and the existing cache-only benchmark loader.
`evaluate-step3-synthetic.py` validates exact fixture shape, all judgments and
finite/normalized vectors; ranks exact cosine and two fixed lexical baselines.

Jaccard uses the existing casefolded Unicode word/number set-overlap convention.
BM25 uses k1=1.2, b=0.75, unique query terms, the same tokenization, no stemming,
stopwords or transliteration, and candidate-only IDF. Both use the identical nine
candidates and ID tie-break. Character n-gram TF-IDF and linguistically reviewed
Sinhala segmentation remain pending. No parameters or score floor were tuned.

The runner executed `evaluate-heldout-rankings.py` separately for all three
methods. Its new explicit `--allow-synthetic` path requires exactly
`split=synthetic-development`, `dataset_label=SYNTHETIC-EXTENDED`, and
`judgment_status=DRAFT_UNREVIEWED`. Existing default held-out behavior still rejects
draft data. No input was forged as `INDEPENDENTLY_REVIEWED`; both report paths
always keep representative quality and attachment false. This is offline metric
wiring only, not an Auth/source/policy registration change.

Metrics reuse the existing definitions: relevant grade >=2, Precision@3 uses
three as denominator; Recall@3 and NDCG@3 retain null on undefined no-match cases.
NDCG uses gain 2^grade-1. Precision averages four queries/language, while Recall
and NDCG average three defined positive queries/language. MRR is not implemented
or claimed. [Raw aggregate report](evidence/step3-synthetic-rankings-v1.json).

| Method | Query language | Precision@3 | Recall@3 | NDCG@3 | No-match with results / total |
| --- | --- | ---: | ---: | ---: | ---: |
| E5 | English | 0.3333 | 1.0000 | 1.0000 | 1 / 1 |
| E5 | Sinhala | 0.3333 | 1.0000 | 1.0000 | 1 / 1 |
| E5 | Singlish | 0.3333 | 1.0000 | 0.9823 | 1 / 1 |
| Jaccard | English | 0.3333 | 1.0000 | 0.8855 | 1 / 1 |
| Jaccard | Sinhala | 0.2500 | 0.6667 | 0.6391 | 1 / 1 |
| Jaccard | Singlish | 0.3333 | 1.0000 | 0.9823 | 1 / 1 |
| BM25 | English | 0.3333 | 1.0000 | 0.8855 | 1 / 1 |
| BM25 | Sinhala | 0.2500 | 0.6667 | 0.6391 | 1 / 1 |
| BM25 | Singlish | 0.3333 | 1.0000 | 0.9823 | 1 / 1 |

**No-match handling is NOT accepted:** all methods returned top-K for all three
no-match queries. No calibrated score floor exists, so the report exposes these
results instead of inventing successful abstention or returning a fabricated empty
success. Do not select an acceptance threshold from these same draft examples.
The positive scores are descriptive diagnostics, not model accuracy or statistical
superiority. Retrieval results establish nothing about sentiment, activity risk,
review-risk or fair-pay quality; those require their own approved data/criteria.

## Real cold/warm CPU measurements

Used a private temporary directory outside the live VM checkout. Built the CPU
image from the same 56 hash-pinned wheels as Step 2; verified all nine transferred
cache files against the retained asset hashes. No model download or dependency
re-resolution. Runtime: Linux/amd64, Python 3.13.18, UID 10001, Torch 2.13.0+cpu,
CUDA null, one Torch/OMP/MKL/OpenBLAS thread. The shared VM has two vCPUs; each
evaluation container was capped at one CPU, 3 GiB RAM and 128 PIDs, network-none,
read-only root/cache and bounded tmpfs. Each complete Docker job had a 300-second
outer deadline and exact owner-checked container cleanup in finally.

The existing `benchmark-vector-latency.py` ran in three fresh processes, each with
100 iterations, five warmups, passage batch four, score sizes 100/1,000/5,000 and
thread count one. These timings use the benchmark's existing fixed text, not a
representative multilingual length/concurrency distribution. Cold means model
load + first encode in a new process; OS/filesystem cache may be warm. Warm is a
resident model within that benchmark process, not current live request latency.

| Trial | Cold init ms | Query min ms | Query p50 ms | Query p95 ms | Query p99 ms | Query max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9890.507 | 23.176 | 24.007 | 35.505 | 45.309 | 49.103 |
| 2 | 8148.987 | 22.905 | 23.811 | 80.398 | 101.802 | 114.248 |
| 3 | 8090.442 | 23.050 | 23.660 | 81.676 | 90.971 | 95.068 |

| Trial | Passage batch-4 p50 ms | Batch p95 ms | Batch p99 ms | Peak RSS bytes |
| --- | ---: | ---: | ---: | ---: |
| 1 | 50.098 | 66.947 | 73.805 | 937541632 |
| 2 | 49.611 | 115.407 | 136.977 | 937553920 |
| 3 | 50.390 | 89.233 | 117.715 | 937656320 |

Reports: [trial 1](evidence/step3-benchmark-1.json),
[trial 2](evidence/step3-benchmark-2.json), [trial 3](evidence/step3-benchmark-3.json).
Exact in-memory normalized matrix scoring is also in each JSON; matrix creation,
pgvector, Auth/DB/network, broker delay, queue waits and serving overhead are
excluded. RSS is `resource_peak_rss`, not current/model-only allocation. The three
100-sample p99s are reported separately, not averaged into a fictitious pooled p99.
There is no sustained or concurrent-load acceptance, confidence interval or
production SLO. Step 2's isolated-child baseline was 10,943.348 ms at a different
1.25-CPU cap, so the comparison is indicative rather than a controlled speedup.

## Pre-warm and deadline recommendation (proposal only)

Current #434 (`30f90a3`) `IsolatedProcessor` starts a fresh child per request and
does not retain a resident model. Therefore **do not apply these warm timings to
its cold-per-request path**: its 1-second conservative default will reject real
cold E5 loading on this host. No inference/default/lease behavior changed here.

For the current cold child, test a **25-second inference ceiling** only in a
separately reviewed host configuration whose source/authorization/settlement and
cleanup budgets fit inside the original lease; the inference ceiling must stay
strictly below that lease and must not be extended automatically after timeout.
This is a conservative validation candidate based on observed 8-11-second cold
loads, not an approved production budget or guarantee under load.

For a future reviewed pre-warmed process design:

1. Load the exact hash-verified model and CPU dependencies in each isolated worker,
   then validate finite 384-dim normalized query/passage probes before marking its
   **model** readiness. A proposed 30-second startup ceiling matches existing smoke
   ceilings; failure stays not-ready. It grants no source/session/resource authority.
2. Retain only immutable model assets, never grants, custody, private snapshots or
   authorization across waits. Preserve fresh parent gate/grant/source checks and
   revocation/purge/restore fencing before settlement/disclosure.
3. Keep bounded admission/queue capacity; hard-kill/reap a stalled worker, withhold
   its result and quarantine uncertain cleanup. Withdraw readiness on crash, replace
   only after owned cleanup, pre-warm replacement and repeat the probe. This resident
   worker lifecycle needs a separate reviewed implementation; it is not shipped here.
4. Use **1 second as a warm compute validation candidate**, not a new default/SLO:
   observed worst query p99 was about 102 ms, but representative length, concurrent
   contention and end-to-end provider budgets remain unmeasured. Keep all surrounding
   queue/source/DB/auth work within independent remaining deadlines and lease bounds.

## Reproduce safely

From repo root with an already verified CPU environment/cache, outside live services:

```powershell
python -B ml-service/scripts/evaluate-step3-synthetic.py --output-dir <NEW_EXTERNAL_DIR>
python -B ml-service/scripts/evaluate-heldout-rankings.py --dataset <NEW_EXTERNAL_DIR>/metric-input.json --rankings <NEW_EXTERNAL_DIR>/e5-rankings.json --k 3 --allow-synthetic --output <ANOTHER_NEW_REPORT.json>
python -B ml-service/scripts/benchmark-vector-latency.py --iterations 100 --warmup 5 --batch-size 4 --score-sizes 100,1000,5000 --threads 1 --output <NEW_BENCHMARK.json>
```

On shared hardware use a unique resource-limited network-none/read-only test
container with verified model-only cache and dedicated report mounts. This runner
and modified metric CLI were mounted read-only at `/app/scripts/...`; the fixture
was mounted at `/app/evaluation/...`. They are not installed by normal startup.
Track exact name/owner before Docker run and remove only its inspected matching ID
in finally, including CLI timeout. Timeout of a Docker client alone does not prove
its container stopped. Never join live networks, mount live storage, run Compose
or prune shared resources. All local output directories/files must be new.

## Real-data acceptance gaps and cleanup

Before Step 3 can be called representative acceptance: source-owner and privacy
approval; approved anonymized provenance/withdrawal/retention; leakage-safe frozen
train/calibration/held-out splits; native-language independent labels including
Tamil and code-switching; ratified sample sizes, numeric per-purpose quality and
abstention criteria (currently UNSET); stronger reviewed lexical comparisons;
realistic lengths, batch/concurrency/queue/latency/memory and failure/recovery runs;
and joint source/custody/replay/restore, monitoring and explicit activation approval.
No-match score calibration must use independent calibration data, not this fixture.

[Run provenance](evidence/step3-run-v1.json) records source hashes, exact image and
resource settings. [Cleanup](evidence/step3-cleanup-v1.json) confirms task image,
dedicated builder/cache, containers and private VM context removed, reclaiming
6,947,831,808 bytes. All 17 original live-stack IDs remain; the before/after snapshot
was unchanged: 16 running, with one already exited/unhealthy, 11 healthy and five
without healthchecks. No live starts/restarts, environment/secret/database reads,
volume changes, deployment or protected-gate changes were performed.

References: #431 general Docker setup; #433 deployment automation (neither is ML
acceptance); #434/`30f90a3` inference isolation; #435/`cdf6397` positive hashed CPU
image/cache-only model proof. This PR adds synthetic diagnostics and performance
baselines only. Passing these runs cannot unlock `DOMAIN_ATTACHMENT_READY = False`.

## Verification and delivery boundary

Full offline ML suite from `ml-service/`: **844/844 PASS**. The 19 new focused
checks cover strict complete synthetic inputs, unchanged held-out defaults,
explicit synthetic CLI opt-in, deterministic ties/prefixes, invalid-vector denial,
lexical baselines, fixed-code errors and hash-bound recorded evidence. Affected-file
Ruff, syntax, evidence JSON, local Markdown links and `git diff --check` pass.
No wheels, model weights, cache directories or raw private data are staged. Runtime
API/scoring modules, owner services, migrations and all protected gates are unchanged.
