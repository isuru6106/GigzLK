# Human-labeled draft retrieval evaluation results v1

Verified 2027-01-02, source `051e542d1d2c19672a522aca35d84ce15edfecc1`
(merged #437). **Completed offline evaluation; representative acceptance and
production threshold approval remain BLOCKED.** The inputs are the previously
generated fictional Sri Lankan query/profile draft, now human-labeled and
adjudicated. Human review does not turn generated examples into sampled real-user
data. This report contains aggregate evidence only: no source rows, text, worker
identities, query/candidate IDs, per-query scores, vectors or labels.

No runtime configuration, scoring code, threshold defaults, service privileges or
protected gates changed. `DOMAIN_ATTACHMENT_READY = False` remains unchanged.

## Label validation and provenance

| Item | Result |
| --- | --- |
| Queries / fixed worker candidate pool | 50 / 60 |
| Exhaustively judged pairs / reviewer cells | 3,000 / 6,000 |
| Blank or invalid reviewer labels | 0; exact grades 0 / 1 / 2 |
| Exact reviewer agreements / disagreements | 2,979 / 21 |
| Observed agreement / Cohen's kappa | 99.3% / 0.924301 |
| Human adjudications | All 21 valid, unique and bound to the disputed pairs |
| Final pair grades: irrelevant / partial / strong | 2,850 / 99 / 51 |
| Strong-positive queries / no-strong-match queries | 38 / 12 |
| Query languages | English 18, Sinhala 16, Singlish 16 |

The local converter verified the complete pair universe and unchanged draft
query/profile bindings, rejecting duplicates, missing/invalid grades and unresolved
disagreements. Final judgments use agreed grades plus the supplied human decisions;
no automated averaging, tie-breaking or expected-no-match hint supplies labels.
Both reviewers' work and adjudication are user-declared human review; their actual
blinding/independence was not independently observed. The 95% irrelevant-pair class
imbalance is important when interpreting agreement.

Raw drafts, completed CSV, adjudications, exported labels, frozen predictions,
calibration trials and detailed metric files remain under the **gitignored local
draft directory**, outside the committed evidence. No raw data was committed.

Integrity references (not source disclosure):

- Completed sheet SHA-256:
  `8a79f6693ece74180ba27453b12ff65d8420f1fb635ea9ceb42eb35dda02fcaa`.
- Exported full independent-label file SHA-256:
  `6e41cc39014abd5bb3ecb95f4c9d528ef18ebe06a40f2cfd41c38c3027d3ee35`.
- Pre-scoring split/selection plan SHA-256:
  `4d381a35ad8d5474eded0c463408bedf22a514564f59c3c5c54ccc20562bc99d`.

## Calibration/test separation and metric definitions

Before predictions, a local plan grouped 25 related/near-duplicate task families.
Translations and closely related variants within a family stayed in one partition.
Eleven families (22 queries) are calibration; fourteen (28 queries) are the test
partition. No test score or judgment contributed to floor selection. Thresholds
were frozen before test metric emission and were not revised after seeing results.

| Partition | Positive / no-match | English | Sinhala | Singlish |
| --- | --- | --- | --- | --- |
| Calibration | 16 / 6 | 7 (5 / 2) | 8 (6 / 2) | 7 (5 / 2) |
| Test | 22 / 6 | 11 (9 / 2) | 8 (6 / 2) | 9 (7 / 2) |

This is a query-family split over the same fixed 60-profile pool, **not independent
real-owner/entity sampling**. The generated intent taxonomy, candidate overlap,
template similarities and tiny negative slices limit generalization. Tamil, broader
language/dialect coverage, real spelling/input distributions, source-owner approval,
collection provenance and independent quality acceptance are still absent.

All reported ranking metrics use **K = 3**, unchanged evaluator semantics and
deterministic score-descending/ID tie-breaking. Grade 2 is strong/relevant; grade 1
is partial and contributes to graded NDCG, not strong Recall/MRR. Recall/MRR means
include only positive queries. NDCG uses gain `2^grade - 1` and excludes zero ideal
gain; in these partitions its defined queries are the strong-positive queries.
Precision retains the existing K denominator, including shortened result lists.

No-match means no grade >=2 anywhere in the judged pool, independently of the
author's hint. FPR = no-match queries returning any result / no-match queries.
False-abstention rate (FAR) = positive queries returning no results / positive
queries. A nonempty but irrelevant result may still have zero Recall; it is not
counted as an empty-result FAR. Infrastructure failures are errors, not abstentions.

The existing `scripts/evaluate-heldout-rankings.py` was invoked for each method,
partition and policy with separate hash-bound metadata, labels and rankings files.
Its legacy input requires `split="heldout"`; that declaration is not evidence of
sampling independence. Calibration and pooled results below are explicitly not
held-out performance. All emitted acceptance/attachment flags remain false.

## Frozen calibration rule and draft thresholds

Each method used identical pools and labels. E5 uses the pinned normalized cosine
scores; the unchanged Unicode-token Jaccard and BM25 baselines use no stemming,
translation or learned language normalization. BM25 remains `k1=1.2`, `b=0.75`.

Before scoring, the draft selection rule was fixed to maximize:

`0.5 * (positive-query mean Recall@3 + no-match abstention recall)`.

Ties prefer lower no-match FPR, lower positive empty-result FAR, then the lower
floor. Candidate floors come only from calibration top-3 score boundaries and
their next-representable values, plus a positive minimum floor. Scores exactly at
the selected floor qualify (`>=`). No test-driven, per-query or per-language floor
was installed. This exploratory objective is **not a ratified business loss/SLO**.

| Method | Frozen draft floor | Calibration Recall@3 | Calibration FPR | Calibration FAR |
| --- | ---: | ---: | --- | --- |
| E5 | 0.8575847862597541 | 0.739583 | 0/6 (0%) | 3/16 (18.75%) |
| Jaccard | 0.10526315789473685 | 0.916667 | 2/6 (33.33%) | 0/16 (0%) |
| BM25 | 17.73501967807258 | 0.864583 | 1/6 (16.67%) | 0/16 (0%) |

## Primary test results — 28 queries, 22 positive / 6 no-match

| Method / policy | Recall@3 | MRR@3 | NDCG@3 | No-match FPR | Positive FAR |
| --- | ---: | ---: | ---: | --- | --- |
| E5, unfiltered | 0.977273 | 0.977273 | 0.834926 | 6/6 (100%) | 0/22 (0%) |
| E5, previous synthetic floor 0.8184211367 | 0.977273 | 0.977273 | 0.834926 | 5/6 (83.33%) | 0/22 (0%) |
| E5, new calibration-only floor | 0.795455 | 0.818182 | 0.678072 | 0/6 (0%) | 4/22 (18.18%) |
| Jaccard, unfiltered | 0.977273 | 1.000000 | 0.806987 | 6/6 (100%) | 0/22 (0%) |
| Jaccard, calibrated | 0.977273 | 1.000000 | 0.793102 | 2/6 (33.33%) | 0/22 (0%) |
| BM25, unfiltered | 0.977273 | 1.000000 | 0.813929 | 6/6 (100%) | 0/22 (0%) |
| BM25, calibrated | 0.909091 | 1.000000 | 0.721656 | 2/6 (33.33%) | 0/22 (0%) |

New E5 abstention precision/recall = **0.600000 / 1.000000**: six correctly empty
no-match queries and four incorrectly empty positives, ten total abstentions.
Previous-floor precision/recall = 1.000000 / 0.166667 (only one abstention).
Calibrated Jaccard/BM25 precision/recall = 1.000000 / 0.666667, four abstentions each.
No-abstention precision is undefined/null, not 1. Small six-query negative counts
cannot establish a population safety rate or production quality bound.

### Language breakdown at the calibration-selected floors

Each language has two test no-match queries. Positive denominators are English 9,
Sinhala 6 and Singlish 7.

| Method | Language | Recall@3 | MRR@3 | NDCG@3 | FPR | FAR |
| --- | --- | ---: | ---: | ---: | --- | --- |
| E5 | English | 1.000000 | 1.000000 | 0.862538 | 0/2 | 0/9 |
| E5 | Sinhala | 0.333333 | 0.333333 | 0.242076 | 0/2 | 4/6 |
| E5 | Singlish | 0.928571 | 1.000000 | 0.814612 | 0/2 | 0/7 |
| Jaccard | English | 1.000000 | 1.000000 | 0.823202 | 0/2 | 0/9 |
| Jaccard | Sinhala | 0.916667 | 1.000000 | 0.697907 | 2/2 | 0/6 |
| Jaccard | Singlish | 1.000000 | 1.000000 | 0.835997 | 0/2 | 0/7 |
| BM25 | English | 0.944444 | 1.000000 | 0.731459 | 0/2 | 0/9 |
| BM25 | Sinhala | 0.916667 | 1.000000 | 0.697907 | 2/2 | 0/6 |
| BM25 | Singlish | 0.857143 | 1.000000 | 0.729407 | 0/2 | 0/7 |

The new E5 floor loses **four Sinhala positives**. Sinhala Recall/MRR were
0.916667/0.916667 with the old floor, and fall to 0.333333/0.333333. Lexical floors
preserve more Sinhala positives but return results for both Sinhala no-match cases.
Neither observed tradeoff justifies automatic lexical fallback or live cutover.

### All 50 queries — pooled descriptive results only

These reuse the 22 calibration queries; they must not be cited as independent test
results. Ranking means have 38 positive-query denominators.

| Policy | Recall@3 | MRR@3 | NDCG@3 | No-match FPR | Positive FAR |
| --- | ---: | ---: | ---: | --- | --- |
| E5, previous floor | 0.956140 | 0.973684 | 0.852291 | 11/12 (91.67%) | 0/38 |
| E5, new floor | 0.771930 | 0.815789 | 0.663449 | 0/12 | 7/38 (18.42%) |
| Jaccard, calibrated | 0.951754 | 1.000000 | 0.799148 | 4/12 (33.33%) | 0/38 |
| BM25, calibrated | 0.890351 | 0.973684 | 0.723641 | 3/12 (25%) | 0/38 |

## Recommendation and Step 4 sign-off blockers

**Record 0.8575847862597541 as an offline investigation candidate only; do not
promote either E5 floor to production from this evidence.** It improves observed
no-match rejection but introduces a substantial Sinhala recall regression. The old
0.8184211367 floor also fails this draft's negative cases. No runtime threshold was
changed. Fine-grained floating score boundaries have no demonstrated rounding,
platform or distribution-shift margin; this run does not establish robustness.

- [ ] Source/data owners and Member 4 approve genuinely representative sampling,
  privacy/consent/provenance/retention, language coverage and independent blinded
  judgments. This fictional draft cannot substitute for that dataset.
- [ ] Ratify minimum slice sizes, language-specific recall/abstention limits,
  calibration objective and acceptable uncertainty before new evaluation. Address
  Sinhala losses and lexical false positives on a separate development/calibration
  set; freeze policy, then use a **new** held-out set. Do not retune on these results
  and reuse this test partition as fresh acceptance evidence.
- [ ] Member 1/2/4 approve and provision actual invocation/delegation/custody,
  source/resource authorization, replay and independent freshness/restore bindings.
  Model relevance, session validity and agreement statistics are not permissions.
- [ ] Member 3/4 (with Member 2 Auth review) jointly verify applicable source-purpose
  approval, withdrawal/purge/recompute and restore fencing. Sentiment/risk/fair-pay
  quality requires separate purpose-specific evidence, not E5 retrieval scores.
- [ ] Complete representative concurrent load/memory/capacity/failure tests,
  operational metrics/alerts, backup/restore and joint staging checks; ratify
  deployment-specific budgets. Obtain explicit Step 4 activation authorization in
  a separate audited PR. E2E or this evaluation alone cannot unlock gates.

## Execution and verification

Actual pinned E5 revision:
`614241f622f53c4eeff9890bdc4f31cfecc418b3`; model-config SHA-256
`01ddaa7e05a17dc30c59965cca71f8b618f8dd290a7df6616caf71d36d65d7d1`.
An isolated Linux/amd64 Python 3.13 CPU image used the unchanged hashed 56-wheel
lock and nine asset hashes from the [offline proof](offline-cpu-proof-v1.md).
After the slow task-owned upload was stopped, the identical public pinned assets
were restored directly and verified against every recorded size/SHA-256. There was
no model/version substitution or credential use. Inference itself had no network.

The image was 2,000,718,405 bytes, UID/GID 10001:10001. The test used a read-only
filesystem/cache, bounded tmpfs, dropped capabilities, no-new-privileges, one CPU,
3 GiB memory and 128 PIDs, without ports or live service/DB calls. Only query/profile
inputs went to the task container; reviewer labels stayed local. The first attempt
stopped on task-input directory permissions before inference; only those temporary
directory/file modes were corrected for UID 10001, then the complete run passed.

The existing persistent child verified cache/revision, loaded once, normalized all
110 query/passage embeddings to 384 dimensions, used explicit `query: `/`passage: `
prefixes and CPU execution, and finished with zero restarts/queued work. Startup
9718.232 ms, total 15415.430 ms; these are this isolated run's timings, not an SLO.
Startup was bounded at 30 s; four-text batches at 5 s each (offline test setting,
not a production default); the entire container run at 300 s. Gate remained false.

The detailed artifacts are deliberately local, not committed. Metric invocation
for each frozen partition/policy was:

```sh
python -B ml-service/scripts/evaluate-heldout-rankings.py --dataset <LOCAL_METADATA_JSON> --labels <LOCAL_ADJUDICATED_LABELS_JSON> --rankings <LOCAL_FROZEN_RANKINGS_JSON> --k 3 --output <NEW_LOCAL_METRICS_JSON>
```

The query/candidate inputs and labels were hash-bound; every emitted report retained
`representative_quality_accepted=false` and `domain_attachment_ready=false`.
The language/overall means above are query-macro averages, weighted by their defined
query counts when combining languages, not averages of language means.

Verification: full `python -B -m pytest tests -q -p no:cacheprovider` **904 passed**
(40.75 s). Local evaluation helpers and JSON/syntax checks are recorded separately
from the unchanged production runtime. Only this report and the protocol reference
are intended for the PR; all local drafts remain ignored and untracked.

Local analysis/inference helper Ruff checks passed; there are no tracked Python
changes in this PR. Syntax, 80 local JSON files, seven local Markdown links,
source-hash binding and aggregate-only content checks passed. `git diff --check`
is clean and `git ls-files` lists no local-draft files. The isolated task container,
image, dedicated builder/state volume, wheel/model files and VM temp directory were
removed. All 21 pre-existing container IDs were preserved and all 18 initially
running containers remained running. Root edits/stashes, live databases, secrets,
environment files, production ingress/defaults and all protected gates were untouched.
