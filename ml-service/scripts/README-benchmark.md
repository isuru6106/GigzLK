# Offline vector latency benchmark

Run from the repository root with the existing vector Python environment. No
runtime/API changes, database, Kafka, or accepting domain providers are involved.

```powershell
$vectorPython = "C:\path\to\vector-environment\Scripts\python.exe"
& $vectorPython ml-service/scripts/benchmark-vector-latency.py --dry-run
& $vectorPython ml-service/scripts/benchmark-vector-latency.py --iterations 50 --warmup 5 --batch-size 8 --threads 2 --score-sizes 100,1000,5000 --output "$env:TEMP\gigzlk-vector-benchmark.json"
$env:PYTHONPATH = (Resolve-Path ml-service).Path
& $vectorPython -m pytest -p no:cacheprovider ml-service/tests/test_benchmark_vector_latency.py ml-service/tests/test_retrieval_evaluation.py
```

Use a new output path for every run; existing reports are never overwritten.
Structured JSON goes to stdout (and optionally the new file); the human summary
goes to stderr. Raw exceptions/cache paths are not printed. Missing dependencies,
weights or an unavailable output path return exit code 1 with a fixed message;
invalid CLI arguments return 2. No dependency install or model download occurs.

Real runs load only the exact revision in `../vector-model.json` from local cache,
using CPU, safetensors, no remote code, 512-token limit and normalized 384D vectors.
Preprocessing matches `evaluate-vector-retrieval.py`: explicit `query: ` and
`passage: ` prefixes, empty model prompt and normalized encode output. The existing
evaluator applies this convention inline; no shared runtime utility is modified.

Dry-run uses a deterministic SHA-256-seeded synthetic encoder, requires only the
standard library, and never imports Torch/model libraries. Its timings describe
that fixture's Python work, **not E5 inference**. Fixture vectors are reproducible;
elapsed times and memory naturally vary. Tests inject a clock and memory reader
to verify report reproducibility without fabricating real benchmark results.

The report includes in-process initialization (loader plus first query encode),
warm query/batch p50/p95/p99/min/max, optional normalized in-memory scoring, seed,
manifest/fixture hashes, Python/platform/package versions, CPU count, selected
thread environment variables and Torch thread count. Set BLAS/OMP variables before
launch if comparing thread settings. Percentiles linearly interpolate at
`(n-1)*q`; small samples do not reliably estimate tail latency.

Initialization is not a guaranteed cold disk/OS-cache measurement. Imports and
model load are included; interpreter startup is not. Query/batch timings include
encoding/normalization; matrix generation/normalization is excluded from scoring.
Real scoring uses NumPy float32; dry-run scoring uses Python floats and cannot be
compared directly. Sizes are bounded at 10,000 rows, five matrices measured in
sequence. Defaults omit scoring. This is not pgvector or end-to-end latency.

Memory uses optional psutil current RSS, otherwise stdlib resource **peak** RSS,
otherwise explicit unavailable/null. Delta uses the reported source and includes
process/import/matrix allocations, not isolated model allocation or GPU memory.

These are hardware-specific baseline observations, **not production SLOs,
representative quality acceptance or suitable ranking thresholds**. Inputs are
fixed synthetic text, not the relevance datasets or private records. No consent,
fairness, eligibility, capacity or live activation conclusion follows. Keep
`DOMAIN_ATTACHMENT_READY=False` and `CHAT_REDACTION_RELAY_ENABLED=false` unchanged.
