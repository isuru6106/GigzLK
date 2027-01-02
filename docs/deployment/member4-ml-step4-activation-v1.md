# ML Step 4 activation candidate and rollback v1

Status: **DRAFT / CODE CAPABILITY ARMED / LIVE ACTIVATION NOT APPROVED**.
Do not merge or deploy as a production activation until the checklist below is
jointly signed off. Main auto-deploy is active. This preparation performs no VM,
deployment, secret/environment read or live database operation.

## Gate inventory and intentional changes

| Boundary | Candidate behavior |
| --- | --- |
| `app/event_consumers/runtime.py::DOMAIN_ATTACHMENT_READY` | Intentionally False → **True**: code capability, not a deployment/readiness/authority receipt |
| Unconfigured `runtime.start()` | Still denies before resources; no env boolean or implicit profile supplies bindings |
| Explicit `runtime.start(configuration, ...)` | Requires all original ports plus explicit language overrides and independent current policy approval |
| Normal FastAPI lifespan / routes | Unchanged; installs no consumer, source adapter, policy, approval authority or model host |
| `ConsumerConfiguration` | Unchanged: only REVIEWED_NON_PRODUCTION, test/development, enabled=True and bounded settings; staging/production and production process env still denied |
| Store controls / producer and source registrations | Unchanged and independently required; no role, grant, migration or control row is provisioned/enabled here |
| Broker | Existing TLS/hostname, group/topic and current-authority checks remain; no live topic/ACL/retention configuration |
| Model | Already warmed exact `PersistentProcessor(mode="e5")` required; no default-mode stand-in, implicit warm, cache download or fallback |
| Language policy | Explicit E5-only overrides for all en/si/si-Latn; missing/unknown language or config still denies |
| BM25 rescue | **Off** in this activation path; no rescue-enabling parameter is accepted |
| Other domains | Chat relay, Crew receiver/transport, Learning, Admin, Auth/DB privileges, migrations and production defaults untouched |

**This candidate does not enable a production composition.** Existing production
and staging denials are preserved deliberately. A production host/profile change
and real adapters need a separate reviewed change. Threshold overrides have a
validated hook here, but no installed source/default. Direct `attach_consumer`
remains a separately gated non-production component interface, not a live escape.

The [aggregate evaluation](../../ml-service/evaluation/representative-eval-results-v1.md)
still supplies no representative-data acceptance. Fictional-draft results and
passing E2E do not establish approval. The exploratory profile stays labeled
unapproved with rescue off and is **never loaded by `start`**. Live feedback must
not substitute for pre-activation language-specific quality/error-budget review.

## Configuration, fingerprint approval and lifecycle

`app/event_consumers/activation.py::activation_policy_digest(language_thresholds)`
normalizes the validated overrides and SHA-256 hashes this canonical record:

```text
schema_version: 1
selection_policy: LANGUAGE_SIMILARITY_V1
model_revision: 614241f622f53c4eeff9890bdc4f31cfecc418b3
language_thresholds: all three exact language tags, finite E5 floors
bm25_rescue_enabled: false
```

Computing the digest grants nothing. The independent approval owner must implement
`policy_approval.require_current(digest)`, returning None synchronously only for
the exact current approved fingerprint. Missing/expired/withdrawn/mismatched
approval must raise. The owner must also bind environment, purpose/data and
deployment scope as required; a hash alone cannot establish those facts. No
accepting implementation is installed. Bump the selection version on semantic changes.

`readiness.assert_current()` separately checks independently protected freshness,
restore and provisioning state. Neither port may be a cached bool, unverified
file, profile label, session-only permission or fixture in live use. Both methods
must be bounded, local and synchronous, with no network calls under store locks.
These receiving contracts require owner ratification and actual adapters.

An explicitly reviewed host can call the following contract; all variables are
owner-supplied hooks, not example credentials or accepting implementations:

```python
from app.event_consumers.runtime import start

domain = start(
    reviewed_non_production_configuration,
    language_thresholds=approved_threshold_overrides,
    policy_approval=independent_current_policy_approval,
    readiness=independent_current_readiness,
    processor=already_warmed_pinned_e5_processor,
    store_factory=restricted_owning_store_factory,
    binding=ratified_topic_binding,
    authority=current_producer_resource_authority,
    sources=authenticated_versioned_source_adapter,
    ssl_context=verified_broker_tls,
)
try:
    result = domain.select(
        "e5", current_authorized_candidate_scores, language=reviewed_language,
        assert_disclosure=request_local_bound_disclosure_assertion,
    )
finally:
    domain.close()
```

On construction failure, the caller still owns and must close its processor. On
success, the handle owns consumer cleanup. Construction starts no background loop.
`select` is a component method, not a new HTTP route or live retrieval provider.
Its disclosure callback must bind the exact account/action, candidate pool and
source revisions. It runs before and after evaluation; missing, asynchronous,
non-None returns or exceptions deny. The activation gate independently rechecks
code state, readiness and fingerprint approval before disclosure. Language errors
stay fixed-code denials. No disclosure callback is installed automatically.

Intake/work retains original registration, source/grant, post-inference and
transaction/pre-commit fences. The same activation gate passes through the owning
store factory, so rollback/withdrawal is observed at fresh gate checks. Failed
construction withdraws its captured gate; post-connect failure closes the returned
client. Close withdraws admission before cleanup, including revocation before run.
New owner errors are masked to fixed codes. No new public error API is introduced.

## Required sign-off before merge or deployment

- [ ] **Member 4 + data/source owners:** approved real representative sampling,
  privacy/retention/provenance, independent labels, language coverage and fresh
  held-out testing; explicit recall/FPR/FAR limits and exact override fingerprint.
  This repository supplies no initial production thresholds.
- [ ] **Member 1:** real invocation/delegation/custody and request-local disclosure
  binding, including immediate local denial after logout/fencing.
- [ ] **Member 2:** registered issuers/audiences/keys and permitted actions,
  authoritative session/revocation and resource checks; ratify receiving ports.
  Auth session-check alone cannot supply resource permission.
- [ ] **Member 3/4, with Member 2 Auth review:** source-purpose approvals including
  PRIVATE_ML_APPROVED where applicable, withdrawal/purge/recompute and joint restore
  verification. Sentiment/risk/fair-pay require their own evidence, not E5 relevance.
- [ ] **Member 4/platform + owners:** actual accepting adapters, least-privilege
  provisioning, broker TLS/ACL/topics, independent restore authority, rotation,
  backup/restore, all-node recovery and deployment-specific resource budgets.
- [ ] **Joint release approval:** approve the intentionally True code gate,
  continued production prohibition and separate production host change, canary,
  rollback ownership and monitoring. No profile, hash, test or E2E grants activation.

Until complete, **Step 4 live status is PENDING / NO-GO**. Fixture composition only
establishes prepared-code behavior; it is not live authority/quality acceptance.

## Rollback — instructions only, not executed here

1. Withdraw independent readiness/policy approval and owner-side controls through
   the approved control owner. Stop new admission on all nodes; retain pending and
   leased custody. Lost ACK/COMMIT timeout does not prove rollback; reconcile the
   original references rather than resubmitting or deleting identities.
2. Flip `runtime.DOMAIN_ATTACHMENT_READY` back to **False** in the rollback revision
   and replace/stop hosts through the approved release process. It is not an env
   hot switch: editing Git/files does not update existing Python processes. Fresh
   in-process checks honor False, but fleet rollback needs control withdrawal and
   process rollout. No production Compose command is run by this preparation.
3. Close domain/processors; verify exact owned processes/connections stop. Use the
   existing quarantine/retry-close procedure on uncertain OS cleanup. Do not force
   clear durable pending work, widen grants or mutate peer stores.
4. Verify startup/language/cache denial and absence of new work/disclosure. Legacy
   direct non-production component hosts have their own controls: withdraw those
   too if used. A code flag is not a universal kill of unrelated processes.
5. Keep rescue off; obtain renewed owner approval before retrying.

## Monitoring plan for a future approved canary

No exporters, alert thresholds or SLOs are installed here. Ratify numerical limits,
minimum samples, windows and rollback triggers before live use; UNSET limits block
approval. Use bounded language/policy/method/error labels, never raw queries,
candidate/user IDs, tokens, cookies or signed URLs.

- **No-match rate:** NO_MATCH / completed authorized retrievals, by language.
  Separate auth/approval/dependency errors; unavailable data is not abstention.
  An abstention rate alone does not measure correctness.
- **Sinhala recall/FAR/FPR:** independently label an approved sample of both rejected
  and admitted queries. Record strong-match Recall@3 and false positives/empty
  positives by language. Click-only/model-self labels create selection bias and
  cannot establish recall. Do not log raw data as telemetry.
- **Warm latency:** end-to-end p50/p95/p99 separately from cache verification,
  startup and recovery. Observe deadline/capacity failures, readiness, CPU/RSS,
  restart/quarantine and pending/backlog age. Keep deadlines below leases; do not
  silently increase budgets based on this code change.
- **Authority/recovery:** denied/expired approvals, source/grant revocation, replay,
  purge failures, retries/lost-ACK reconciliation and restore epochs. Verify all-node
  withdrawal under waits before accepting deployment.

## Verification semantics

Container/model probes now report the actual `domain_attachment_ready` code bool,
plus `normal_start_denied`, `rollback_start_denied`, `activation_approved=false`.
Smoke requires the denial fields; an armed flag alone cannot produce PASS. Model
cache/hash/revision checks are unchanged, and accepted unconfigured startup fails
the probe. Both armed and rollback states are regression-tested.

The unchanged `scripts/check-live-attachment-readiness.py` is a **closed-gate
preflight**, not an activation receipt. True still yields
`protected_gate=BLOCKED / GATE_INVARIANT_FAILED`. Do not suppress this or call it
live approval. Its drift test remains; the positive closed-state fixture explicitly
uses False. Actual armed source is separately tested to remain BLOCKED.

From `ml-service`, using the existing test environment, no weights/live services:

```sh
python -B -m pytest tests -q -p no:cacheprovider
python -B -m pytest tests/test_step4_activation.py tests/test_consumer_composition.py tests/test_prewarmed.py tests/test_language_abstention.py -q -p no:cacheprovider
```

All new approval/readiness/model-readiness doubles are synthetic fixtures. Existing
cache/hash/revision, unknown-language, timeout, grant/SQL fencing and startup denial
regressions remain mandatory. Real container/model/live trials and approvals are
separate evidence and are not fabricated by this preparation.

Local preparation verification: **1,005 ML tests passed** (38.71 s), changed-file
Ruff passed for all nine Python files, syntax and reference-profile JSON checks
passed, and 19 local Markdown links resolved. The reference profile still has
attachment/rescue false; only the runtime code gate is intentionally True.
Whitespace checks are clean and no local-draft files are tracked. No actual Docker
image/model/live broker/database/VM trial was run for this candidate; packaging
probe behavior was tested with owned fixtures and existing cache-negative process
tests. Prior model evidence is historical, not a new Step 4 acceptance claim.
