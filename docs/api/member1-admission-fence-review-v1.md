# Member 1 admission-fence review and candidate recovery mapping

Current durable follow-up, baseline `230f046`:
[isolated PostgreSQL custody and real joint test contract](member1-durable-admission-custody-v1.md).
This supersedes historical statements below about absent cancellation persistence
only for that isolated adapter. Default runtime and activation gates still deny.

## Cancellation adapter follow-up — 8 December 2026

Current implementation baseline: `752005d73fb75383e634c5c9ae0fd0e7cf1957d6`,
including merged Auth PRs #286/#287. The sections below this follow-up retain
the historical PR #280 review; their statements about absent cancellation
transport are superseded by this section, not by production activation.

- `apps/marketplace/server/auth/admission-cancellation-adapter.ts` exports
  `createAdmissionCancellationAdapter`. Exact HTTPS origin plus fixed
  `POST /internal/v1/auth/login/admissions/cancel`; no redirects, cookies,
  telemetry or automatic retries. Native fetch preserves Node TLS/CA validation.
  Deployment must configure approved CA trust; tests do not exercise real TLS.
- Wire body is exactly `{grantId, grantVersion, reference}`. Grant ID and Auth
  namespace/epoch/component are canonical lowercase UUIDs; version is an integer
  1..2147483647. Reference is exactly `callerIssuer`, `audience: MARKETPLACE`,
  `contextBinding`, `namespaceId`, `epoch`, `attemptComponent`. No BFF operation,
  job/fence, worker evidence, action, attempt/session ID or date is sent in JSON.
- `admission-recovery.ts` exports `registrationFor`, `admissionReference` and
  `snapshotAdmissionRecovery`. Only local `CANCEL_ADMISSION` maps to fixed
  `CANCEL_LOGIN / EXACT_ADMISSION / INDEPENDENT_WORKER`. This registration is
  server-side signer/authority context, not an additional wire field.
- `Authority.admissionRecovery` must independently resolve current worker/grant
  ownership for the persisted original claim, separately from `requireRecovery`.
  Coordinator snapshots and freezes the returned grant ID/version, registration,
  worker issuer/subject/service audience/grant issuer, complete original binding
  and job/fence before further asynchronous store checks. Adapter defensively
  snapshots again before signing. No caller-owned nested objects or shared
  current-grant state survive. The signer receives this exact immutable context;
  it must use the approved registered RS256 identity and a fresh assertion.
  Auth independently verifies that assertion and its persisted grant state.
- `MarketplaceAuth.reconcile` uses the original durable admission prepared by
  `prepareAdmission`, via the worker's original claim; it does not accept a browser
  selector or recreate an admission identity. It requires current claim and
  independent durable disabling proof before dispatch. Missing authority denies.
  Known-attempt recovery remains a separate port and result.
- Only HTTP 200, JSON/no-store, bounded strict UTF-8/duplicate-free JSON with
  exactly the six matching fields plus `AUTH_ADMISSION_CANCELLED` confirms Auth.
  Explicit positive configured timeout covers signing, fetch and body reading;
  request/response bodies are bounded to 4096 bytes. Deadline aborts the request.
  Network/HTTP/parser/authority/timeout failures return `RECOVERY_PENDING`.
  Timeout cannot establish server rollback; no late signer dispatch or retry.
- Auth confirmation does not complete BFF state. Coordinator still calls
  conditional `CustodyStore.complete`; false/throw remains pending. No credential
  restoration, browser delivery, replacement login, fence release or record
  deletion is added. An explicit retry resolves a new invocation's grant while
  preserving the original operation/reference; there is no retry scheduler.
- `runtime.ts` still imports `deniedDependencies`. Its new `admissionRecovery`
  method also denies. No environment flag, production signer, grant provisioner,
  accepting store, worker, browser route or cookie writer was introduced.

Verification: 65 local Node BFF tests pass (14 new synthetic adapter/coordinator
tests, including parameterized cases), TypeScript, zero-warning ESLint and
production build pass. Controlled promises and fake timers cover overlap,
caller mutation, deadlines, pending retention and conditional completion.
These use synthetic fetch/signing and the existing single-process custody model,
not real Auth/database integration or proof of durable commits. Browser/build
artifact verification and publication evidence are recorded in the progress tracker.

Remaining Members 2/4 review: accepting authority/signer and grant provisioning,
freshness/revocation/issuer ownership, numeric timeouts and shared capacity,
gateway ingress/CA trust, database custody/fencing/leases and independently
protected restore authority. Auth's restore gate still denies. Browser/payload
proof, session/reference retirement and live activation remain unapproved.

## Historical fence review

Reviewed 7 December 2026 at **a27a51f3a07328c5c3ac4ecefb3f15f1dc55f031**.
[Auth PR #280](https://github.com/isuru6106/GigzLK/pull/280) is merged; all nine
GitHub PR checks report SUCCESS. Source review plus hosted evidence only: Member 1
did **not** rerun Auth unit/HTTP/PostgreSQL suites or apply its migration locally.
The document's 815 unit/82 HTTP/49 PostgreSQL-group counts remain owner evidence.

## Inspected source and supported boundary

- `docs/api/auth-admission-cancellation-fence-v1.md` — isolated contract/status.
- `services/auth/src/sessions/auth-admission-fence.service.ts`:
  `AuthAdmissionFenceService.cancel`, `AuthAdmissionFenceAuthority.resolve/requireCancellation`.
- `services/auth/src/sessions/auth-admission-cancellation.service.ts`:
  `cancelForRecovery` and its shared `run` writer; ordinary `cancel` keeps its
  deadline while independent recovery can use the retained original namespace.
- `services/auth/prisma/migrations/20261207_admission_cancellation_fence/migration.sql`:
  `AuthAdmissionCancellationFence`, `auth_admission_fence_guard` and triggers.
- `services/auth/prisma/schema.prisma`, fence unit specs and AppModule registration.

The fence binds caller/MARKETPLACE/context/namespace/epoch/component, is unique
by namespace/component across callers, and references the exact namespace/epoch
with restrictive FK behavior. UPDATE/DELETE/TRUNCATE are denied. The reservation
insert trigger and cancellation writer take the shared control lock, covering
cancellation-before-reservation as well as existing reservation/attempt/session
cancellation. The fence and associated revocation/cancellation share the local
Auth transaction. Current independent worker permission is checked after lock
waits. Default authority denies; no controller/accepting worker registration or
production migration activation is established by the merged primitive.

`AUTH_ADMISSION_CANCELLED` echoes six scope fields and confirms the Auth fence
plus cancellation/revocation of an associated attempt/session if present. It
does not confirm BFF disabling, cookie delivery or account-wide logout. Unknown
namespace/binding, denied authority, inconsistent state, exhaustion and uncertain
commit do not confirm cancellation. Retained old Auth epoch is not the BFF epoch.

## Candidate BFF mapping — still proposed for joint review

| Original persisted scope | Candidate behavior | Resolution requirement |
|---|---|---|
| No namespace/epoch/component | Remain pending; no guessed ID or namespace lookup | Explicit reviewed recovery/proof; no absent-lookup inference |
| Known original namespace/epoch/component, no attempt association | New server-only `AuthPort.cancelAdmission(AdmissionBinding)` corresponds to the isolated fence primitive; **no transport supplied** | Independently authorised CANCEL_ADMISSION worker, current claim, confirmed durable local disabling/fencing/deletion/intent, exact six-field echo + AUTH_ADMISSION_CANCELLED, then conditional durable completion |
| Known original attempt association | Existing exact-attempt `AuthPort.cancel(Binding)` remains separate | CANCEL_LOGIN worker scope, current claim, same local-disable proof, matching attempt + AUTH_ATTEMPT_CANCELLED, conditional completion |

`CustodyStore.isDisabledForRecovery` is a new **default-denying port**, not a
database implementation. It must authoritatively prove original BFF operation,
epoch/generation/fence, required ciphertext deletion and durable reconciliation
intent. `complete` must recheck current binding/lease/local fence. Auth success
cannot create this local evidence. The candidate does not implicitly disable an
anonymous context or grant recovery authority from reference possession.

Response mapping is exact and conservative: wrong/missing/extra echoed fields,
wrong status, errors or uncertainty retain pending work. No initial secrets,
attempt ID or verification claim are reconstructed. Reconfirmation uses the
original scope only and is never a password/admission-consumption retry. No
automatic retry scheduler or cookie writer is implemented; the boolean internal
worker result closes only confirmed original reconciliation, not browser delivery
or permission to start another login. Historical disclosure remains separately
authorised. No browser endpoint or accepted private wire/schema is added.

## Remaining gates and verification limits

The guarantee requires compatible deployed migration/writers. Immutable retained
fences are not independently protected restore authority. Worker issuer/proof/
freshness/revocation registration, exact wire/canonical-reference schemas,
private transport, capacity/per-caller/global limits and reserved headroom,
timeouts, browser/payload/context proof, BFF custody/keys/workers/restore and
joint review remain open. Do not invent production limits or delete fences to
recover capacity. Exhaustion remains pending. No live integration or reference/
session retirement is approved.

Member 1's 51 isolated model/handler tests include eleven new fence-mapping tests:
exact scope echo, local-fence requirement, wrong/partial/extra responses, denied
grants, stale workers, retained epoch, missing reference, lost acknowledgement,
original-scope reconfirmation and uncertain/stale completion. They use a single
JS-process model and synthetic grants; they do not prove Auth/BFF database race
orders, deployed trigger behavior, cryptography, restore or cookie ordering.
Production ports still deny. Current build/HTTP/browser results are recorded in
the Member 1 progress tracker.

Copyable Member 2 reply:

> Reviewed PR #280 at a27a51f and verified its nine successful hosted checks.
> I support the isolated fence contract within its migration/writer/authority
> prerequisites. The BFF candidate maps known admission scope with no attempt
> association to a separately authorised cancellation port, requiring exact scope
> confirmation plus independent durable local disabling and conditional worker
> completion. Unknown references and every uncertain outcome remain pending;
> no replacement, reconsumption, password check or credential replay is allowed.
> Wire/grant registration, capacity/headroom/timeouts, browser/custody/restore and
> retirement remain joint gates. This is candidate mapping, not live approval.
