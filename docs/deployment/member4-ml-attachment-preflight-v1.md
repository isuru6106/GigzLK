# ML offline live-attachment preflight v1

This is **inventory and negative-boundary evidence only**, not live ML acceptance.
No authority is granted, providers installed, consumers started, database touched,
model downloaded or production gate changed. Synthetic/offline evidence does not
establish representative quality, latency SLOs, or activation approval.

## Run

From the repository root, using Python 3.13 (no model dependencies required):

```powershell
python -B ml-service/scripts/check-live-attachment-readiness.py --timeout 10
# Optional Hugging Face hub cache ROOT, not a model or snapshot directory:
python -B ml-service/scripts/check-live-attachment-readiness.py --model-cache '<LOCAL_HUB_CACHE>' --timeout 10
python -B -m pytest -p no:cacheprovider ml-service/tests/test_live_attachment_readiness.py -q
```

Cache defaults: `HF_HUB_CACHE`, otherwise `HF_HOME/hub`, otherwise
`~/.cache/huggingface/hub`. Only the manifest's exact E5 revision snapshot is
inventoried. Nonempty config/tokenizer/pooling/safetensors files produce an
**inventory PASS**, not a hash/content, model-load, encode or quality assertion.
Corrupt-but-nonempty files can pass inventory; real cache-only model execution
and representative data validation remain separate prerequisites. No model,
Torch, Kafka or PostgreSQL client is imported/connected by the checker.

One sanitized JSON object goes to stdout: overall `BLOCKED`, per-check
`PASS`/`BLOCKED` and fixed codes. It never outputs input contents, cache paths,
tokens, raw exceptions, cookies or account data. Overall exit **2** always means
attachment remains blocked; do not treat it as a failed installation or retry
delivery. Component PASS never overrides the overall block. Invalid CLI exits 2
with only `INVALID_ARGUMENT` on stderr and empty stdout; supplied values/paths are
never echoed. Public `--worker` (including abbreviated forms) is rejected. The
supervisor invokes an internal callable through a fixed Python bootstrap, without
an alternate worker CLI mode. Internal worker exit status is never public approval.
The worker is killed/waited after `--timeout` (0.1–30 seconds,
default 10); Python startup/OS process-reaping overhead is outside that budget.
Filesystem stalls are bounded by this parent process boundary. Inputs read as
text are capped at 64 KiB. The checker creates no artifacts/containers; tests use
pytest temporary fixtures (subject to pytest's normal temporary-directory retention).

## Evidence and present blockers

- `pinned_config`: exact existing `vector-model.json` model/revision, 384 dimensions,
  sequence length, normalization and preprocessing version; no config is modified.
- `cached_asset_inventory`: exact revision files present, no download fallback.
- `local_dependencies`: module specifications only, not import/ABI verification.
- `packaging_candidate`: conservative textual Dockerfile/lockfile check, not an
  image attestation. Current `ml-service/Dockerfile` copies `app/` only, omitting
  `vector-model.json`; `requirements-lock.txt` lacks optional vector/consumer
  dependencies. This checker reports `MODEL_CONSUMER_PACKAGING_GAPS`; it does not
  silently amend packaging or download weights.
- `protected_gate` and `default_denials`: static gate-off invariant and actual
  `DeniedGate`, `DeniedAuthority`, `DeniedSources` calls must deny. Only the stdlib
  contracts module is imported; application startup is never imported.
- `bindings`: no reviewed provider is installed/verified by this script.
  Optional `--binding-inventory '<LOCAL_JSON>'` accepts **non-authoritative**
  `{"authority":"DECLARED","sources":"DECLARED"}` only with exact keys and states
  `MISSING`, `REVOKED`, or `DECLARED`. Missing/revoked entries are BLOCKED; even
  declared entries return `BINDINGS_UNVERIFIED`, never authority or a lease.
  This file is not an existing runtime configuration format. Never put credentials
  in it. Unknown/duplicate fields, malformed or oversized files fail closed with
  `CHECKER_UNAVAILABLE`; raw input is not echoed. Do not commit local evidence.

## Required sign-off before a separate activation proposal

Members 1/2/4 must agree and independently verify exact caller/source/owner/revision/
purpose bindings, authoritative consent/visibility and revocation propagation,
reviewed source adapters and independently protected freshness/restore authority.
They must also review model packaging/asset integrity, representative multilingual
quality and cache-only latency evidence, timeout/fallback and unavailable-dependency
paths, TLS/topic/replay/durable ACK provisioning, capacity/monitoring/alerts and
joint negative-path tests. Formal live acceptance and deployment approval remain
separate. No accepting providers are loaded from inventory files.

`DOMAIN_ATTACHMENT_READY = False`, `CHAT_REDACTION_RELAY_ENABLED=false`, Learning
`005_read_locks.sql` and denying Crew `AssignmentTransport.submit/lookup` stay
unchanged. No live authority, consumer activation or production readiness is claimed.
