# ML CPU image and offline container checks

Baseline: main 8e9be8b. Packaging/test foundation only: no consumer attachment,
production deployment or representative quality acceptance. Service is ml-service;
entrypoint remains app.main:create_app (FastAPI factory, port 8000). Existing API,
health semantics and scoring modules are unchanged.

The later [Step 4 candidate](../../docs/deployment/member4-ml-step4-activation-v1.md)
arms `DOMAIN_ATTACHMENT_READY=True` as a code capability only. The container probes
report that actual source flag and require `normal_start_denied=true`,
`rollback_start_denied=true`, `activation_approved=false`; no-argument startup must
still deny in both flag states. Production/staging restrictions, cache/revision
checks and normal API startup remain unchanged. Earlier verification records below
are historical, not current activation approval. No live model/consumer is installed.

## Image targets and pinned inputs

Default target api is a multi-stage Python 3.13.18 slim/Trixie image, pinned by
immutable base and frontend digests. It installs the EXISTING requirements-lock.txt
with exact versions, binary wheels only, no dependency re-resolution, then pip check.
The lock does not contain artifact hashes: independent artifact provenance/SBOM,
vulnerability review and image-digest approval remain operator prerequisites.
The existing libzstd1 security floor is verified against the immutable base.
No compiler, test dependencies, pip, model weights or CUDA stack enters the API
runtime. UID/GID 10001, immutable app/venv permissions, explicit cache/tmp locations
and an existing /health/ready probe are configured. Runtime rootfs/capability/resource
restrictions are applied by the smoke/deployment command, not Dockerfile assertions.

vector-model.json remains unchanged: intfloat/multilingual-e5-small,
revision 614241f622f53c4eeff9890bdc4f31cfecc418b3, normalized 384 dimensions,
query:/passage: prefixes and max sequence length 512. Manifest and selected reviewed
scripts are packaged; build context is default-deny and excludes env files, keys,
weights, tests/fixtures, private data, caches and virtual environments.
HF_HUB_OFFLINE/TRANSFORMERS_OFFLINE default 1. Existing loaders also explicitly use
local_files_only=True, trust_remote_code=False and safetensors; missing cache cannot
silently choose another model/download path. API health does not prove model load,
DB/broker access, source authority or live accepting readiness.

Optional target model-cpu adds model/consumer packages only from an externally
reviewed, complete Linux/Python 3.13 CPU wheelhouse. requirements-vector-dev.txt is
NOT a full transitive Linux lock and is intentionally not installed by the image.
The wheelhouse must contain requirements-cpu.lock with every package pinned and
SHA-256-hashed (core API + model packages + all transitives); no URLs/index flags/editables/ranges/markers or GPU packages. Required
versions match existing vector/consumer pins, with torch 2.13.0+cpu specifically:
sentence-transformers 6.3.0, numpy 2.5.5, psycopg/psycopg-binary 3.3.9,
kafka-python 3.0.13. Include all pinned transitive wheels needed by pip check too.
CPU/core package versions and torch.version.cuda=None are verified at build time.
Core API packages cannot silently drift. No package/weight download fallback exists
in this optional stage; absent context has an empty scratch fallback and fails closed.
A declared lock is not approval: operator artifact/hash/provenance review is required.

The optional target now has positive isolated Linux/amd64 evidence: 56 exact
registry-hash-verified wheels, offline hashed installation, UID 10001/read-only
runtime, native CPU ABI checks and actual pinned cache-only E5 inference. See the
[dated proof and limits](../evaluation/offline-cpu-proof-v1.md), including exact
lock/manifests, image size and cold-load timings. No wheels/weights are committed.
This is not representative quality, vulnerability/release or activation acceptance.
The default API image still contains no Torch; private fair-pay source/provider
packaging and live authority are not authorized by this change. Preflight remains
conservatively BLOCKED until its separately reviewed acceptance requirements hold.

## Exact build and isolated smoke commands (repository root, PowerShell)

    docker build --check ./ml-service
    docker build -t gigzlk-ml:cpu-api ./ml-service
    python ml-service/scripts/smoke-container.py --image gigzlk-ml:cpu-api
    docker image inspect gigzlk-ml:cpu-api --format '{{.Size}}'
    docker run --rm --pull=never --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges --entrypoint id gigzlk-ml:cpu-api

smoke-container.py starts a unique labelled container with no network/public ports,
read-only root, bounded tmpfs/PIDs/memory, polls actual health, checks UID 10001/no pip,
SQLite/zlib, offline flags, manifest hash, denied consumer startup and synthetic
metric/benchmark wiring. It prints JSON status/Python/image bytes, not credentials
or raw Docker logs. It tracks ownership BEFORE run; finally inspects the exact name
and matching label then removes only its container ID/anonymous volumes, including
partial startup/timeout. Unverifiable ownership fails without deleting that resource.
It never removes a caller's image. Test resource caps are not production SLOs.
CI keeps its existing checks and additionally runs this isolated smoke.

After obtaining a reviewed NON-SECRET wheelhouse (wheels/lock only, no credentials):

    docker build --network=none --target model-cpu --build-context "cpu_wheels=<ABSOLUTE_REVIEWED_WHEELHOUSE>" -t gigzlk-ml:cpu-model ./ml-service
    python ml-service/scripts/smoke-container.py --image gigzlk-ml:cpu-model --model-cpu

No source artifacts are auto-generated or downloaded by that target. A named context
is separate from the main .dockerignore: audit its contents independently before
sending it to BuildKit. Never include datasets/keys/.env files there.
Mount only an independently verified read-only HF cache at /models/huggingface,
including hub/models--intfloat--multilingual-e5-small/snapshots/<exact-revision>.
Do not copy weights into Git/image layers. For a separately approved cache-only
benchmark, use an existing approved cache; missing assets must fail:

    docker run --rm --pull=never --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=<APPROVED_HF_CACHE>,target=/models/huggingface,readonly" --entrypoint python gigzlk-ml:cpu-model scripts/benchmark-vector-latency.py --iterations 20 --threads 1

## Held-out metric wiring: no model or approval invented

Existing evaluate-vector-retrieval.py remains an English DRAFT_UNREVIEWED development
runner, not a representative held-out evaluator. It is included for existing offline
work; it needs the optional CPU dependencies/cache and explicit dataset/output paths.

New evaluate-heldout-rankings.py reuses app.retrieval_evaluation.evaluate_ranking on
PRECOMPUTED rankings. It imports no model/DB/broker, preserves undefined no-match
Recall/NDCG, reports per-language counts/means and abstention/no-match outcomes, and
rejects missing/extra query IDs, unjudged/duplicate candidates, duplicate JSON keys,
bad grades, wrong model/dataset hashes, unknown fields and overwritten output files.
It measures neither inference nor whether supplied rankings really came from E5.

New OFFLINE INPUT format (not a service/API/authority contract): dataset has exact
schema_version=1, split=heldout, judgment_status=INDEPENDENTLY_REVIEWED, languages
(BCP47 tags), queries. Each query has opaque id, language and relevance mapping
candidate IDs to integer 0-3 grades. Rankings have dataset_sha256 (exact input bytes),
model_config_sha256 (packaged manifest bytes) and rankings mapping ALL query IDs to
ordered candidate lists of length<=K. No query text/PII is needed. Reports contain
aggregate metrics/hashes only, no source IDs or paths. The review status is a
DECLARATION, not authenticated consent/approval. Representative data, leakage-safe
splits, stronger baselines, purpose/language acceptance criteria and independent
review evidence remain required by the existing evaluation protocol.

With approved non-secret/redacted inputs mounted read-only, and a UID 10001-writable
output directory mounted at /reports (choose a NEW report filename):

    docker run --rm --pull=never --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=<REDACTED_EVAL_DIR>,target=/evaluation,readonly" --mount "type=bind,source=<REPORT_DIR>,target=/reports" --entrypoint python gigzlk-ml:cpu-api scripts/evaluate-heldout-rankings.py --dataset /evaluation/heldout.json --rankings /evaluation/rankings.json --k 3 --output /reports/new-run.json

The synthetic smoke's perfect fixture metric is NOT representative evidence. Every
new report sets representative_quality_accepted=False and domain_attachment_ready=False.
Use [evaluation protocol](../evaluation/representative-evaluation-protocol-v1.md) and
[preflight limits](../../docs/deployment/member4-ml-attachment-preflight-v1.md).

## Verification / cleanup / release boundary

    cd ml-service
    python -B -m pytest tests -q -p no:cacheprovider
    cd ..
    python -m ruff check --no-cache ml-service/scripts/check-container-runtime.py ml-service/scripts/validate-cpu-wheelhouse.py ml-service/scripts/smoke-container.py ml-service/scripts/evaluate-heldout-rankings.py ml-service/tests/test_container_packaging.py
    git diff --check

Use the approved Python 3.13 dev environment; Ruff is verification tooling, not a new
runtime dependency. Remove only task-owned temporary containers/files and local test
tags after smoke (docker image rm gigzlk-ml:cpu-api). Do not prune shared resources.
No owner service, migration, API/scoring logic, DOMAIN_ATTACHMENT_READY=False,
CHAT_REDACTION_RELAY_ENABLED=false, default-closed Crew transport or unmounted
receiver changes. No Supabase, real secrets, live calls, deployment or activation.

Historical API-only evidence (prior packaging increment): 780/780 ML tests pass, including 35 new packaging/evaluation
checks; Ruff, syntax, workflow YAML and Docker build --check pass. The default API
image builds and passes actual read-only/network-none health/non-root/offline/gate/
synthetic-evaluation smoke: Python 3.13.18, UID 10001, 58,364,906 image bytes. The optional
offline stage validates a synthetic complete lock and rejects absent wheel artifacts
without downloading. No full positive CPU-model image or representative model-load
acceptance is claimed. Test containers are ownership-verified/removed; test image
tags and temporary fixture/verification directories are removed after verification.

## Hashed wheelhouse and pinned cache evidence

See [CPU artifact and actual model proof](../evaluation/offline-cpu-proof-v1.md)
for the 56-wheel registry-verified lock, nine-file pinned cache manifest, positive
2,000,548,991-byte model-cpu build, network-none/read-only smoke, isolated E5
inference, missing/wrong-revision denial and remaining representative-evaluation
requirements. All protected gates remain closed; binary artifacts are external.
