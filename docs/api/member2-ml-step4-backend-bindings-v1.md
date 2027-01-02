# Member 2 Step 4 backend adapter contract

Base: activation candidate `4c4113b`, not main. Review candidate only: **no
accepting provider, live registration, HTTP endpoint, deployment or activation**.
The inherited armed ML code gate is not changed or treated as owner approval.
Main auto-deploy must be reviewed separately before any merge.

## Implemented component exports

`ml-service/app/event_consumers/backend_bindings.py` defines frozen `OwnerBinding`,
typed `OwnerPorts`, `DeniedOwnerPorts` and unmounted `BackendBindings`.
No startup module imports or installs these adapters. Missing providers deny.

Bindings pin registration ID/version, issuer, subject, receiving audience, kid,
action, purpose, independent restore epoch and expiry. Request disclosure also
requires captured account/session/original invocation references. References
are identifiers, not proof or permission. Actual literal issuers/audiences/actions,
public-key fingerprints/kids and current registrations still need joint ratification.

| Mandatory owner port | Requirement |
| --- | --- |
| `registration(binding)` | Independently authenticate the original caller proof and exact identity/audience/action/purpose/resource binding; verify current registered key/kid, rotation/retirement, registration version/approval and expiry. Parsing or strings alone grant nothing. |
| `session(binding)` | Current authoritative Auth session/revocation for user-bound disclosure; not resource authorization or a positive permission lease. |
| `resource(binding,phase,snapshot,purpose)` | Independent per-action/resource/delegation authority, including the exact original candidate pool/query association. Repeat after waits/inference and at persistence/disclosure checks; no network inside locked callbacks. |
| `source(binding,snapshot,purpose)` | Current owner/revision/policy/visibility/purpose approval, including withdrawal; PRIVATE_ML_APPROVED is required where relevant but never sufficient alone. Hidden/deleted data may permit separately reviewed purge, never disclosure. |
| `snapshot(binding,event,purpose)` | Authenticated bounded owner lookup; return existing strict Snapshot, correct source and current native revision. No peer DB access or guessed receiving route. |
| `grant(binding,event)` | Independently authorized existing Grant for the original event; its service/issuer/audience/epoch must match, never inherited from producer registration. |
| `readiness(binding)` | Independently protected current provisioning/freshness/restore and settlement authority. Restored application data cannot approve itself. |
| `policy(binding,digest)` | Exact current approved fingerprint plus environment/purpose/data/deployment scope; a digest or profile is not approval. |

All assertion hooks return None synchronously; booleans, awaitables, exceptions,
expired bindings or missing scopes deny. Owner errors are reduced to fixed
`ML_OWNER_UNAVAILABLE` / configuration / policy codes without provider details.
Actual host adapters must enforce transport/IO deadlines and caps; this synchronous
contract cannot interrupt a blocked provider and does not claim a production SLO.

`admit` supplies the existing BoundAuthority-compatible `verify`/`require` object.
Existing intake/worker/store checks repeat it after waits, inference and before
persistence/COMMIT. `resolve` checks before/after source IO. `store_factory` passes
the same activation gate to a newly owned store and checks before/after creation;
failed creation is never readiness and cleanup errors are not proof of settlement.
No migration, DB privilege, broker or store control is provisioned.

`policy_fingerprint` reuses the candidate's exact canonical language policy digest:
all `en`, `si`, `si-Latn` E5-only floors and pinned E5 revision, BM25 rescue false.
No default/reference thresholds, lexical rescue or anonymous fallback is selected.
`select` binds score keys to the exact unique captured source IDs and supplies a
request-local disclosure assertion to ActivatedDomain.select. A valid below-floor
result may be NO_MATCH; failed authority/source/readiness is an exception, never
a fabricated empty-success result. Current checks cannot retract bytes already sent.

## Exact BFF handoff: transport unavailable, proposal only

**No Step 4 selection endpoint is implemented/mounted by this PR.** Existing
`POST /api/v1/ml/match` is not established as the new guarded selection transport. Member 1
must keep that integration disconnected until route/proof/schema agreement and
an accepting host PR. No new service grants or browser tokens follow from this doc.

Proposed internal-only transport for joint review (not callable yet):

| Item | Proposed exact contract |
| --- | --- |
| Route | POST `/internal/v1/ml/relevance/select`, HTTPS, no redirect, `Cache-Control: no-store`. No browser direct access. |
| Request JSON | Exactly `{invocationId, language}`; language one of `en`, `si`, `si-Latn`. The trusted retained invocation resolves account/session/action/query/candidate pool/source revisions. No browser-supplied identities, scores, thresholds, policy approval or candidate authorization. |
| Service proof | Separately registered issuer/subject/receiver audience/kid and current action/resource/delegation proof. Exact wire encoding, replay/receipt and deadline handoff **not yet agreed**. Do not invent a header or reuse Auth session-check/Learning/Crew grants. |
| Authorized 200 | Exactly `{status, language, rankedIds, policyFingerprint}`; status MATCHES or NO_MATCH. NO_MATCH has empty rankedIds. MATCHES IDs must be currently disclosable original candidates. Internal scores/reasons/source snapshots are not automatically browser fields. |
| Invalid request | Proposed 400 ML_REQUEST_INVALID. Strict JSON/duplicate/unknown-field and body limits require the future receiving adapter. |
| Action/resource denial | Proposed coarse 403 FORBIDDEN versus authorized concealed 404 NOT_FOUND. This skeleton currently collapses owner failure to unavailable; a reviewed typed owner denial result is still needed before exposing those distinctions over HTTP. |
| Native user invalidity | 401 SESSION_INVALID only from independently verified native Auth authority; service-proof/upstream failures must not become user 401. |
| Authority/dependency failure | Proposed 503 ML_UNAVAILABLE, never 200 NO_MATCH. Fixed codes only, no raw model/DB/provider error. |

The proposed DTO/status mapping is **not a ratified or implemented HTTP API**.
Member 1/2/4 must co-sign route, proof, owner-denial evidence, bounds, cancellation,
replay, error mapping and disclosure serialization before real-data testing.

## Remaining sign-off and evidence

The new unit contracts use explicit synthetic owner/session/source/policy controls,
not live providers or representative data. They cover authorized NO_MATCH,
denial separation, late revocation/withdrawal, invalid registrations/fingerprints
and default denial. Existing candidate regressions remain required.

Outstanding: actual registration/key and source/store/disclosure adapters;
protected revocation/withdrawal and restore distribution; measured nested budgets,
least privileges and retention/uncertainty; approved representative language data
and exact floors; joint four-member merge/release sign-off and main auto-deploy
sequencing. No provider or this document can substitute for those approvals.

`ml-service/evaluation/local-draft/` remains ignored/untracked. No VM, live database,
secret/environment file, main branch, production service or deployment is touched.

Verification: 9 focused contract cases and all 1,014 ML tests passed in a disposable
Python 3.13 container with model-network access disabled. Ruff formatting/checks
and mypy on the new adapter passed. One existing third-party OpenTelemetry
deprecation warning was reported. No models, broker, Azure host or live DB were
used. The owned test container self-removed; no activation evidence is inferred.
