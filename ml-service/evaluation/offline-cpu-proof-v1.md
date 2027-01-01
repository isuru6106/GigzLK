# Offline CPU wheelhouse and pinned model-load evidence v1

Status: **PASS � isolated packaging / actual cache-only model smoke only**.
Base: `a0ceefe1b7f4033ffc42ed0ce92553ab1c0f3933`, including inference isolation
`30f90a33b5374c98dceff725090348779b2593b0` (#434). Verified 2027-01-01 on an
isolated Linux/amd64 VM context outside the live checkout. No deployment, live
consumer, authority, representative quality or production release approval.
`DOMAIN_ATTACHMENT_READY = False` and all protected gates remain unchanged.

## Artifact integrity and reproducibility

- 56 binary wheels, **302,862,807 bytes**. Every file was independently compared
  with its exact official PyPI release SHA-256, or the official PyTorch CPU index
  hash for Torch. No dependency re-resolution or version substitution during build.
- The original laptop temporary wheelhouse had been removed during disk recovery.
  With explicit user approval, the VM restored the exact same filenames from the
  retained official URLs and verified every size/hash; it did not resolve dependencies.
- Retained text-only lock: [cpu-linux-amd64-v1.lock](evidence/cpu-linux-amd64-v1.lock).
  SHA-256: `82084a465098d40c473a1eee1182177db2435820544626473894cded4d862f0b`.
  UTF-8/LF is enforced by scoped attributes. The [wheel manifest](evidence/cpu-linux-amd64-v1.json)
  records every transitive version, filename, size, source URL and hash.
- Required pins remain torch 2.13.0+cpu, sentence-transformers 6.3.0, numpy 2.5.5,
  psycopg/psycopg-binary 3.3.9 and kafka-python 3.0.13; core API pins unchanged.
  No NVIDIA/CUDA/cuDNN or Triton distribution was allowed. Runtime CUDA is null.
- Model assets were transferred from the existing local cache, not downloaded.
  **9 files / 492,795,290 bytes**, revision
  `614241f622f53c4eeff9890bdc4f31cfecc418b3`. All nine were verified again on the VM.
  The [model manifest](evidence/e5-cache-assets-v1.json) records SHA-256 plus
  independently matched upstream Git-blob/LFS provenance. Weight SHA-256:
  `1a55775f53449dac10a2bcbc312469fac40b96d53198c407081a831f81c98477`.
- Registry/hash comparison is artifact integrity/source review, not a new CVE,
  licence, maintainer-signature or production deployment approval. Manifests are
  trust inputs: changing both manifest and artifacts requires independent review.

## Positive image build

Exact Dockerfile target: `model-cpu`, Linux/amd64 CPython **3.13.18 / cp313**.
Base digest remains
`sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f`.
Build ran on Docker 29.10.2 in a unique BuildKit instance capped at 0.75 CPU,
3 GiB RAM and one parallel step. No shared builder selection or live Compose calls.

All installation RUN steps used `--network=none`, `--no-index`, `--no-deps`,
`--require-hashes`, `--only-binary=:all:` and the external wheelhouse. `pip check`,
exact installed-version/CPU validation, and `docker buildx build --check` passed.
Build frontend/base retrieval is separate from network-disabled package installation.

The identical non-writable venv chmod now runs in the optional CPU install layer,
before COPY. This avoids a second overlay copy-up of every installed file for
permission metadata. UID/GID 10001, immutable venv/app and the default API target
are unchanged. The earlier laptop attempt exhausted disk; no laptop success is claimed.

Final test image (removed after verification):

- ID: `sha256:3c309c49716ced820dcbcfeb4b63d5b80b1534d293cf2c8b5b9a4b7a01fdde20`
- **2,000,548,991 bytes** (Docker-reported image size, not registry-compressed size).
- Runtime `10001:10001`, `linux/amd64`, Python 3.13.18.
- Network-none/read-only health, no pip, SQLite/zlib, pinned manifest, disabled
  consumer gate and installed CPU package smoke all passed. No ports published.
- Exact image/proof aggregates: [cpu-model-smoke-v1.json](evidence/cpu-model-smoke-v1.json).
  The image contains no model weights. Its digest is local build evidence, not a
  promise of bit-for-bit rebuilds or a production registry approval.

## Actual cache-only inference proof

The proof container used `--network none --read-only`, read-only nine-file model
cache, offline flags, dropped capabilities, no-new-privileges, 3 GiB memory,
1.25 CPU, 128 PIDs and bounded tmpfs. Only synthetic text was processed. No DB,
broker, source/custody provider, secret, environment file or live service was used.

| Case | Result | Exact observed evidence |
| --- | --- | --- |
| Pinned E5 via real IsolatedProcessor child | PASS | 10,943.348 ms; 384 finite dimensions; norm 1.0000000802141846; explicit `passage: `; exact model revision |
| Existing benchmark loader query/passage + native ABI | PASS | 10,782.650 ms; 384 dimensions each; norms 1.0000000727778786 / 1.0000000824474125; explicit `query: ` / `passage: `, distinct results |
| Missing cache | PASS: denied | 7,424.186 ms; fixed `ML_INFERENCE_UNAVAILABLE`; no result/fallback |
| Only a mismatched revision directory available | PASS: denied | 5,947.826 ms; fixed `ML_INFERENCE_UNAVAILABLE`; no alternate revision/download |
| CPU/native packages | PASS | Torch 2.13.0+cpu; CUDA null; NumPy 2.5.5; psycopg 3.3.9; one Torch thread |

Isolated inference uses the existing #434 subprocess path with an explicit
30,000 ms per-request ceiling, kill/reap and parent-only settlement. Query/passage
probe separately has a 30-second subprocess limit. Peak child RSS:
**947,888,128 bytes** (Linux RUSAGE_CHILDREN maximum, not whole-host memory).
No raw embeddings, private source data or internal errors are retained.

These are cold-load synthetic smoke numbers on a constrained 2-vCPU shared VM,
not production latency/throughput SLOs or representative acceptance. Real cold E5
loading exceeded the adapter's conservative 1-second default; a live host must
explicitly review a measured deadline below its lease, capacity, memory and shutdown
budgets. This PR does not change those defaults, preload models or authorize activation.

## Repeat the checks without version re-resolution

Retain/provision the external binaries in an approved artifact store; Git contains
only small text locks/hashes/reports. Restore exact URLs from the manifest with
SHA-256 verification; never replace them with `pip install` resolution. Verify
upstream provenance separately. Mount only the nine-file model-only subtree,
not a credential-bearing home/cache directory.

From repository root (all paths below are placeholders for isolated test inputs):

```powershell
python -B ml-service/scripts/verify-offline-artifacts.py --wheelhouse <WHEELHOUSE> --lock ml-service/evaluation/evidence/cpu-linux-amd64-v1.lock --wheel-manifest ml-service/evaluation/evidence/cpu-linux-amd64-v1.json --model-cache <MODEL_ONLY_HF_CACHE> --model-manifest ml-service/evaluation/evidence/e5-cache-assets-v1.json
docker build --network=none --platform linux/amd64 --target model-cpu --build-context "cpu_wheels=<WHEELHOUSE>" --label gigzlk.ml-proof.owner=<RUN_ID> -t gigzlk-ml:cpu-proof ./ml-service
python ml-service/scripts/smoke-container.py --image gigzlk-ml:cpu-proof --model-cpu
docker image inspect gigzlk-ml:cpu-proof --format '{{.Id}} {{.Size}} {{.Config.User}}'
docker run --rm --name <UNIQUE_OWNED_NAME> --label gigzlk.ml-proof.owner=<RUN_ID> --pull=never --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=256m --memory 3g --cpus 1.25 --pids-limit 128 --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=<MODEL_ONLY_HF_CACHE>,target=/models/huggingface,readonly" --mount "type=bind,source=<ABSOLUTE_REPO>/ml-service/scripts/prove-offline-cpu-model.py,target=/proof.py,readonly" --entrypoint python gigzlk-ml:cpu-proof -B /proof.py
```

The proof script is verification-only and bind-mounted, not installed by normal
startup. It returns fixed errors for invalid arguments/failures; the artifact
checker performs no network I/O and does not independently claim model load.
Track a unique container name/owner before run; on failure inspect that exact name,
verify ownership, then remove only its exact ID. Use a dedicated constrained builder
on shared hosts, never prune shared Docker resources or restart the live stack.

## Isolation, cleanup and remaining acceptance

The VM baseline contained 17 existing IDs: 13 running, 4 exited, with pre-existing
unhealthy services and Reviews/Operations restart loops. At final comparison the
same 17 IDs remained and all reported running. Four exited services started and
Reviews/Operations counters advanced during the session; those were independent
state changes. This task issued no live start/restart/compose, environment access,
volume access or database commands and does not claim to have repaired the stack.
Health status is reported as observed, not falsely asserted healthy.

Cleanup PASS at `2027-01-01T11:05:45.295933+00:00`: exact task image, dedicated
builder/cache, smoke containers and private `/tmp/ml-proof-step2-3A4qlmeT` context
removed; zero task containers remain. Free disk increased from 25,973,321,728 to
32,957,206,528 bytes (6,983,884,800 bytes reclaimed). All 17 original IDs were running:
12 healthy and 5 with no configured healthcheck; none unhealthy at that snapshot.
The separately pulled task-only BuildKit image was also removed. No global
prune or unrelated image/container/volume removal is permitted. The original local
model cache remains untouched; no wheels, weights or cache directories enter Git.

Step 3 still requires representative held-out data/labels and leakage-safe splits,
ratified per-purpose/language quality/abstention criteria and stronger lexical
baselines; target-hardware cold/warm/concurrent latency/RSS/throughput and saturation;
source/custody/replay/restore contracts and withdrawal recovery; broker provisioning,
telemetry/alert delivery, dependency/security approval and explicit joint activation.
See [evaluation protocol](representative-evaluation-protocol-v1.md). Packaging/model
load PASS cannot unlock `DOMAIN_ATTACHMENT_READY = False` or any protected gate.
## Verification results for this increment

From `ml-service/`: full `python -B -m pytest tests -q -p no:cacheprovider`:
**825/825 PASS**. Focused packaging/artifact checks: **58/58 PASS**. Affected-file
Ruff, three-file in-memory syntax, four evidence JSON files, local Markdown links,
Docker build check and `git diff --check` all pass. A root-directory pytest attempt
could not import `app`; the documented service-directory command above was used
for the successful complete run. Fixtures remain labelled synthetic; the separate
VM model proof actually loaded the hash-verified pinned model offline.
