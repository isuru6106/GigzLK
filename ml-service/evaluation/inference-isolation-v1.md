# ML inference isolation and deadline foundation

This closes the synchronous-inference execution blocker in code, not representative
performance, live authority, packaging, provider interoperability or activation.
`DOMAIN_ATTACHMENT_READY = False` and normal startup are unchanged.

## Current Step 3b lifecycle (supersedes cold-per-request attachment below)

`PersistentProcessor(mode="default"|"e5", startup_timeout_ms=30000,
timeout_ms=1000, max_workers=1, max_restarts=3)` is constructed without spawning.
An approved host must explicitly call `warm()` (async: `await awarm()`) before
`attach_consumer`. Normal startup still installs no accepting consumer/provider.
The legacy `IsolatedProcessor` remains for historical comparisons and tests only.

- Each E5 child verifies the nine fixed asset hashes, revision, cache location and
  normalized first embedding before readiness. Dependencies/cache errors deny
  startup; there is no network/model fallback. The model loads once per child.
- Startup is separately bounded to 1..60000 ms (default 30000) before claiming work.
  Requests are 1..30000 ms (default 1000), strictly shorter than the claim lease.
  Settings are immutable; these limits are not production SLOs.
- There are 1..4 CPU children per instance, one request per child, **zero queue**.
  Atomic reservation precedes dispatch. Capacity failure is immediate. Use one
  reviewed instance per host capacity budget, not one instance per request.
- `process/encode/warm` reject event-loop invocation. Async hosts await
  `aprocess/aencode/awarm`; bounded actor/IPC threads supervise separate processes.
- `readiness()` returns only state/ready/mode/capacity/available/restarts/queued.
  States distinguish unconfigured, warming, ready, degraded, failed and closed.
  Cancellation/deadline immediately degrades the slot; it cannot become available
  until cleanup and replacement pre-warm finish. Model status does not grant
  authority. Existing API health routes are unchanged; future approved hosts must
  explicitly bind model readiness separately from API liveness.
- Crash, deadline or invalid IPC kills/reaps the exact child before replacement.
  No failed request is replayed. Recovery has its own startup deadline and finite
  lifetime restart budget per slot (default 3, configurable 0..16). Admission fails
  closed while any slot is degraded/failed. There is no unlimited crash loop.
- Kill/reap and pending IPC cleanup each allow 250 ms outside caller deadlines;
  close waits one second for supervisors. Uncertain cleanup retains exact handles
  and quarantines the instance without creating replacement capacity. Retry close
  or operator recovery on `ML_INFERENCE_CLEANUP`. OS syscalls cannot be universally
  bounded by userspace; reviewed container memory/CPU/PID limits and process-tree
  teardown remain mandatory. `close()` / async `aclose()` are required in finally.
- Only bounded length-framed JSON (no pickle), snapshots/purposes or explicitly
  prefixed offline query/passage text enter the child. No authority/DB/broker/token
  is transferred. Native/library output is discarded. Per-request references are
  released; model state remains. This is not a secure-memory-erasure guarantee.
- Parent post-inference and store pre-commit authority checks remain unchanged.
  Failure retries the original ticket conditionally, never fabricates scores,
  discloses late results, automatically resubmits or returns an empty success.

Additional fixed codes: `ML_INFERENCE_STARTUP`, `ML_INFERENCE_NOT_READY`. Existing
fixed error categories and public API/scoring contracts remain unchanged. Real
owned-process tests are in `tests/test_prewarmed.py`; historical isolation tests
remain intact. See [Step 3b evidence](step3b-prewarm-abstention-v1.md) for the
cache-only CPU benchmark and remaining acceptance gaps.

## Historical #434 execution and integration (cold baseline, not current attachment)

The existing call path is `Worker.once -> Processor.process -> E5Encoder.encode`
(or a purpose-specific heuristic). `Worker.once` remains a synchronous background
worker: intake/store/source/settlement stay serial, and no parent database connection,
transaction, grant, source resolver or authority callback enters a child process.

`IsolatedProcessor(mode="default"|"e5", timeout_ms=..., max_workers=...)` now owns
one **fresh disposable CPU process per admitted request**. It invokes the existing
Processor, scoring and pinned cache-only E5 loader unchanged. `default` preserves
no-encoder and fair-pay ABSTAIN behavior. `e5` requires existing reviewed cached
assets/dependencies; it never downloads weights. There is no arbitrary factory,
module, path or model selection in event payloads. Approved custom pay-evidence
providers are not transferred into children: a future reviewed pure-data boundary
is required before enabling such a provider in this execution adapter.

Explicit `attach_consumer` now requires this isolation adapter and a configured
inference deadline strictly shorter than the claim lease, before broker connection.
Passing a profile, raw Processor or arbitrary process callback cannot supply it.
Normal FastAPI startup still installs no consumer. Existing direct Worker injection
in component tests remains fixture evidence only, not an accepting attachment.

- Call `process` from the serial background worker/thread only. Calling it on a
  running asyncio loop fails immediately with `ML_INFERENCE_ASYNC_REQUIRED`.
- Async hosts use `await aprocess`. Only supervision runs in a bounded thread pool;
  inference runs in disposable children, so the event loop can serve health/other
  requests. Parent-authority/settlement checks still run after inference.
- Share one reviewed adapter per host capacity budget. `max_workers` is 1..8 per
  adapter. Reservation precedes supervisor submission; there is no unbounded queue.
  Defaults (one child, 1000 ms) are conservative execution limits, **not production
  SLOs**. Choose explicitly from measured cold-load behavior and lease budgets.
- The 1..30000 ms monotonic inference budget includes launch, imports, model load,
  processing and result receipt. No result is accepted after expiry. Caller timeout
  or cancellation signals kill/reap; capacity remains occupied until actual reap.
  Normal cleanup allows up to 250 ms after kill, outside the inference deadline.
- `close`/`await aclose` withdraws admission, cancels owned jobs and waits up to one
  second for supervisors, then retries any exact retained unreaped handles. Explicit
  consumer close and Worker.run finally invoke cleanup. Direct once users must close
  the adapter/Worker in finally. Never destroy unrelated processes by name or PID scan.
- If the OS refuses launch/kill/reap, retain exact ownership and quarantine the
  instance; never grow replacement capacity. `ML_INFERENCE_CLEANUP` requires operator
  recovery/retry-close. No userspace implementation can promise bounded OS syscalls.
  Deploy with reviewed container memory/PID/CPU limits and process-tree teardown;
  this is not a security sandbox or a claim of representative resource acceptance.

## Failure, privacy and consistency

Only bounded snapshot JSON and purpose/mode enter child stdin. No pickle, DB/broker
credentials, caller tokens or grants are serialized. Environment forwarding uses an
allowlist; model offline flags and single-thread CPU settings are enforced. Child
library stdout/stderr is discarded, including native writes, and only its private
bounded JSON protocol returns Processed fields. No subprocess error output, raw
exception message, private text, paths or stack is used in a returned error/log.

Fixed errors are `ML_INFERENCE_UNAVAILABLE`, `ML_INFERENCE_DEADLINE`,
`ML_INFERENCE_CAPACITY`, `ML_INFERENCE_ASYNC_REQUIRED`,
`ML_INFERENCE_CONFIGURATION` and `ML_INFERENCE_CLEANUP` (Unavailable subclasses).
No new public HTTP route/status contract is invented. A failed background inference
follows the existing conditional retry of the **original ticket**, without finish,
fabricated scores, empty success, replacement identity or lexical/random fallback.
A timeout does not prove a database rollback. Parent gate/grant and store pre-commit
checks remain mandatory; a late result cannot authorize or settle anything itself.

The default API's existing deterministic matching route is unchanged. This adapter
is for consumer inference, not a new accepting HTTP inference provider.

## Local verification, no weights/network

From ml-service, with the existing approved Python test environment:

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
$env:HF_HUB_OFFLINE='1'
$env:TRANSFORMERS_OFFLINE='1'
python -B -m pytest tests -q -p no:cacheprovider
python -m ruff check --no-cache app/event_consumers/inference.py app/event_consumers/inference_child.py app/event_consumers/runtime.py app/event_consumers/composition.py tests/test_inference_isolation.py tests/test_consumer_composition.py
```

Real disposable child fixtures cover hard sleeping-task interruption, same-event-loop
ASGI health and other work, concurrent saturation, actual reaping/reclaim, crash and
malformed-output recovery, cancellation/late-result denial, no-score fallback and
parent revocation before settlement. They use no model download, live authority,
network listener, DB or broker and close every owned executor/process.

Still required: reviewed CPU wheelhouse and actual model-load integrity evidence,
representative languages/quality and sustained cold/concurrent resource measurements,
source/custody/replay/restore contracts, broker provisioning, telemetry/alerts,
shutdown/OS failure drills and explicit team/environment activation approval.
