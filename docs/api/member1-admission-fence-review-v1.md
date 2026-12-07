# Member 1 admission-fence review and candidate recovery mapping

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
