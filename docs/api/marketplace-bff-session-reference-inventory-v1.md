# Marketplace BFF session/reference inventory v1

JNP draft supplement, baseline `eaae90f`: proposed `JnpDeadline` snapshots only
the original admission claim in server memory and emits identifier-free numeric
timing samples. It adds no durable state, credential producer, retry identity or
wire field. Inventory helpers report pool counters/configured limits, not URLs.
Normal coordinator/adapter/store wiring remains unchanged; actual budget bindings,
trusted receiver correlation and verified backend settlement await joint review.
See [boundary-hook proposal](member1-jnp-boundary-hooks-v1.md).

Restricted LOGIN supplement, based on PR #291 at `9d67439`: all BFF custody pools
in the 22-group joint suite now authenticate directly as a non-owner LOGIN;
`session_user=current_user` is checked on separate physical connections. Column
write privileges cover only custody transitions, with no sequence, DDL, ownership
or unrelated-table authority. This supersedes prior effective-role-only evidence.
Auth in this harness remains test-owner connected; deployment and protected restore
acceptance are separate. See [exact privileges and test names](member1-durable-admission-custody-v1.md).

Latest supplement: 8 December 2026, baseline `230f046` (merged #289).
`PostgresAdmissionCustody` and `admission-custody.sql` now provide **isolated durable
cancellation storage**, not runtime selection or general credential custody.
`bff_admission_custody` retains original operation/admission/job, disabling/deletion
evidence, lease fence/expiry and conditional terminal evidence. Control-first
transactions and triggers prevent replacement/reactivation/deletion. No grant,
assertion or key is stored. Explicit retries retain original identity; a lost
commit acknowledgement may leave a committed terminal row while the caller stays
pending. The original row/fence is retained for idempotent confirmation.
See [durable custody contract and test boundaries](member1-durable-admission-custody-v1.md).
Earlier statements about no database describe their historical baselines; runtime
and unsupported credential/known-attempt ports still deny. Retirement is unapproved.

Current supplement, 8 December 2026: inspected Auth cancellation runtime at
`752005d` (merged #286/#287). The earlier rows retain their historical baselines.
The isolated BFF adapter below does not change retirement approval.

| Source/store | Retained reference and invocation ownership | Recovery/retirement boundary |
|---|---|---|
| `apps/marketplace/server/auth/orchestrator.ts: MarketplaceAuth.reconcile`; `CustodyStore.prepareAdmission/isCurrentClaim/isDisabledForRecovery/complete` | Existing durable operation intent and original caller/MARKETPLACE/context/namespace/epoch/component remain the business identity. No new store is implemented. Worker claim carries original BFF operation/epoch/generation/fence and job/fence. | Auth confirmation advances only conditional local completion. Errors, timeout and uncertain local write retain pending original work in the custody-model tests; real database guarantees remain pending. No deletion or replacement permission. |
| `apps/marketplace/server/auth/admission-recovery.ts: snapshotAdmissionRecovery/registrationFor`; `Authority.admissionRecovery` | Per-invocation frozen copies bind exact original claim to worker issuer/subject/service audience/grant issuer and grant ID/version. CANCEL_ADMISSION maps only to scoped CANCEL_LOGIN registration. No grant/assertion is stored in reconciliation records. | Explicit retry obtains its own grant snapshot against the same business identity. No singleton current grant, browser selector or automatic scheduler. Production authority denies; identifiers alone grant nothing. |
| `apps/marketplace/server/auth/admission-cancellation-adapter.ts: createAdmissionCancellationAdapter` | Server-only transient wire grant selector and six-field original reference; separate bearer service assertion from an injected trusted signer. Exact success allowlist; bounded JSON/deadline, HTTPS CA validation, no redirects/retry/cookies. | Isolated adapter not selected by runtime. All uncertain outcomes return RECOVERY_PENDING. No Auth database/TLS/live grant verification inferred from synthetic fetch tests. Grant provisioning, protected restore and retirement remain gated. |

Updated 7 December 2026. Owners: Member 1 BFF; Member 2 Auth; Member 4 restore/key
review. Auth inspected at `8f23b642e10a094d0f68bb974fd62eb8917720ba` (subtree
unchanged since `595be1f`). Original BFF candidate:
implementation `6ef0c8e`, [PR #272](https://github.com/isuru6106/GigzLK/pull/272),
merged by `isuru6106` into the foundation feature branch at `9ce0817`.
[PR #270](https://github.com/isuru6106/GigzLK/pull/270) was subsequently merged into
main at `1d1fc23`. Proposed pre-admission follow-up is based on main `84ba403`.
Follow-up implementation `3a47200` is published for review in
[PR #275](https://github.com/isuru6106/GigzLK/pull/275).

Latest Auth fence review: `a27a51f`, [PR #280](https://github.com/isuru6106/GigzLK/pull/280).
See [review/mapping](member1-admission-fence-review-v1.md). The earlier Auth rows
below retain their original inspected baseline; the new fence row supplements it.

**Partial source inventory, not a complete runtime/reference-retirement
attestation. Auth retirement remains gated on both owners' review, additional
reference writers and recreation/restore risks.** No BFF database is implemented.

Source prefixes below are exact repository-relative paths:

- **B:** `apps/marketplace/server/auth/`
- **A:** `services/auth/src/sessions/`
- Auth tables/relations: `services/auth/prisma/schema.prisma`.

## BFF paths

All proposed BFF persistence below is Member 1-owned. There are no migrations,
tables, production queue, cache, lease or backup paths. Store methods currently
throw via `B/denied.ts: deniedDependencies`; no runtime reference can be created.
The test-only memory model `B/test-model.ts: harness` is not a production
store and is excluded from any durability/retirement claim.

### Proposed pre-admission reference paths

These Member 1-owned interfaces are implemented as orchestration/types only;
**all corresponding durable stores, tables, migrations and workers remain not
implemented**. The sequence is a proposal for joint review, not enablement.

| Exact source/symbol | Retained references, writers/readers and secrets | Binding, uncertainty, retention, recreation and restore |
|---|---|---|
| `B/ports.ts: PreAdmissionBinding, CustodyStore.reserve`; `B/orchestrator.ts: MarketplaceAuth.login` | Original caller/service audience/MARKETPLACE/context; BFF operationId, bffEpoch, selectionGeneration and operationFence; unresolved recovery intent. Written before Auth namespace/admission calls. No Auth attempt ID, payload or secret yet. | Atomic first-winner reservation required; uncertain commit stops dispatch. Duplicate may not select a new namespace/component. No TTL deletion of unresolved work; retirement and restore fences still unimplemented/review-gated. |
| `B/ports.ts: AuthNamespace, AdmissionBinding, CustodyStore.prepareAdmission`; `B/orchestrator.ts: MarketplaceAuth.login` | Auth namespaceId/epoch and one original attemptComponent attached to the original BFF operation, persisted before `AuthPort.reserveAdmission`. `Dependencies.newAttemptComponent` produces the component once, not authority. | Conditional on original BFF state/fence; never replace the component or namespace after uncertainty. Existing recovery intent remains unresolved. No actual DB retention/cleanup/restore path; no old-worker recreation permitted. |
| `B/ports.ts: Binding, CustodyStore.associateAttempt`; `B/orchestrator.ts: MarketplaceAuth.login` | Returned attemptId plus exact persisted admission references, committed before verification. `requireVerificationBinding` separately gates the exact caller/context/payload. Snapshot explicitly allowlists metadata. | Uncertain association never dispatches verification or assumes rollback; keep original operation. EXISTING consumption may persist metadata but grants no fresh verification. Permanent retirement/restore protection still requires both owners' review. |
| `B/ports.ts: AdmissionAuthorization, Consumption, AuthPort.reserveAdmission/consumeAdmission/login` | Admission authorization and verificationClaim are **transient server-only values**, never fields of Binding, Claim or store arguments. Password and credentials likewise excluded from reference jobs. | Lost reservation/consumption/claim cannot be reconstructed from hashes or replaced. No response replay or second consumption/password check. No persistent secret, retry/outbox or secret-backup path is introduced. Wire/Date serialization and actual transports remain open. |
| `B/ports.ts: Claim, Authority.requireHistoricalDisclosure/requireRecovery`; `B/orchestrator.ts: MarketplaceAuth.history/reconcile` | Jobs carry original references, jobId/fence only; may retain pre-admission/prepared references while attempt association is unknown. Disclosure and cancellation are separately authorised. | Unknown namespace/component stays unresolved. Known prepared scope can use the isolated admission-fence mapping only with independent local disabling/current grants/exact confirmation; no transport or invented status endpoint. Independent worker identity/issuer/resource/action/freshness/revocation must survive credential deletion. No age-only cleanup or restore/recreation approval. |

The existing BFF table below still describes the associated-session portions;
its epoch/generation wording refers to BFF fields, not Auth namespace epoch.

### Admission fence and local completion supplement

| Exact source/symbol and owner | Store, references and writer/reader paths | Binding/fencing, retention and retirement/restore |
|---|---|---|
| Auth/Member 2: `services/auth/src/sessions/auth-admission-fence.service.ts: AuthAdmissionFenceService.cancel`; `auth-admission-cancellation.service.ts: cancelForRecovery/run`; migration `20261207_admission_cancellation_fence/migration.sql` | **Implemented isolated candidate**, not runtime-wired. AuthAdmissionCancellationFence retains caller, MARKETPLACE, context, namespace, Auth epoch, component and createdAt. Shared writer inserts fence and cancels existing reservation/attempt/session; reservation-insert trigger reads it. No credential/claim retained. | Unique namespace/component across callers; restrictive namespace/epoch FK; shared control lock; current worker authority checked after waits. UPDATE/DELETE/TRUNCATE denied, no expiry/release/cleanup. Retained old namespace allowed only with independent permission. Per-caller/global capacity must be configured; exhaustion unresolved. No privileged repair/restored-copy safety claim. No retirement approved; owner/restore/reference review still required. |
| BFF/Member 1: `B/ports.ts: AdmissionCancellationScope, AdmissionCancellation, AuthPort.cancelAdmission`; `B/orchestrator.ts: MarketplaceAuth.reconcile, confirmedAdmission` | **Implemented candidate orchestration only**, production adapter denies; no HTTP transport or durable store. Exact original non-secret scope feeds cancellation; six-field echo and status validated, not stored as credentials. Unknown reference never guessed. | Separate CANCEL_ADMISSION grant and current claim required. Uncertain/wrong/partial/capacity responses stay pending; explicit reconfirmation uses same scope. No admission consumption/verification or replacement. No new cleanup/restore writer, no reference recreation or retirement permission. |
| BFF/Member 1: `B/ports.ts: CustodyStore.isDisabledForRecovery/complete`; `B/orchestrator.ts: MarketplaceAuth.reconcile` | **Not implemented** real BFF persistence. Port must prove local operation disabling/fence, required deletion and durable reconciliation intent independently of Auth result. Complete rechecks exact binding/lease/local state. | No Auth cancellation result supplies this evidence. Stale/uncertain completion retains work. No context activation/cookie writer. Real transactions, claims/keys/backup/restore fencing and terminal deletion still require joint review. |

| Reference path; exact source/symbol | Store, retained data/secrets; writers/readers | Binding, retry and fencing | Retention, unresolved work, recreation and restore/retirement |
|---|---|---|---|
| Browser/context/session association: `B/ports.ts: Grant, Binding, Selection, Authority.authorize, CustodyStore.select`; `B/orchestrator.ts: MarketplaceAuth.session` | **Not implemented** storage. Proposed non-secret context/operation/attempt/session association and hashed fresh authenticated bearer; read by session/disable. No cookie writer or raw bearer in jobs. | Authority must validate original caller, separate service/application audiences, context, operation, attempt, epoch/generation and authenticated context. Anonymous/recovery grants cannot select later credentials. No alias/retry fallback. | Immediate read-time expiry implemented as orchestration checks; real store enforcement absent. Disabled/expired records never reactivate. Retention/tombstone duration open. Restore must keep access unavailable until independent fence validation; owner review required before deletion. |
| Credential custody: `B/ports.ts: Access, CustodyStore.activate`; `B/orchestrator.ts: MarketplaceAuth.login, validAccess` | **Not implemented** DB/encryption. Proposed authenticated ciphertext with versioned runtime keys. Access values only transient server memory in candidate execution; production cannot reach accepting ports. Password never passed to store methods. | Bind ciphertext to application/context/session/generation/expiry plus immutable operation. Conditional activation must reject late/stale workers. No old process-local selection. | No actual key distribution/rotation/loss/backup deletion. Missing-key failure only modeled, not cryptographically tested. Retire ciphertext atomically with authorised disabling once cancellation authority works; backup/key retirement requires Members 1/2/4 review. |
| Login operation: `B/ports.ts: CustodyStore.reserve`; `B/orchestrator.ts: MarketplaceAuth.login` | **Not implemented** durable record. Proposed immutable PreAdmissionBinding and unresolved reconciliation intent reserved before dispatch. No payload/password/access token in operation metadata. | Atomic first-winner reservation required across replicas; duplicate returns recovery-required without reissue. Uncertain reserve or issuance preserves original identity. | No TTL/cleanup implemented; unresolved records must survive proposed browser-recovery bound. Later work cannot create replacement attempts. Retirement requires terminal Auth cancellation plus permanent stale-writer fencing and inventory review. |
| Local disabling and reconciliation intent: `B/ports.ts: CustodyStore.disable`; `B/orchestrator.ts: MarketplaceAuth.logout` | **Not implemented** transaction/outbox. Proposed disable/fence + conditional ciphertext deletion + job in one commit. No secret in job. | Original authorised association only. Uncertain commit is not success. Idempotent repeat must preserve terminal state and existing job, not recreate retired references. | Pending Auth revocation remains independent of local disabling. No deletion of unresolved intent; no cleanup writer. Restore must preserve independently validated disabled state. |
| Worker claims/retry: `B/ports.ts: Claim, Authority.requireRecovery, CustodyStore.claim/isCurrentClaim/complete`; `B/orchestrator.ts: MarketplaceAuth.reconcile` | **Not implemented** durable jobs/leases/scheduler. Proposed jobId, exact Binding, fence and outcome metadata. No user credential/cookie/password. | Independently validated issuer/resource/action/freshness/revocation grant; stale claim cannot dispatch, conditional completion cannot revive context. No automatic login retry. Auth reference cancellation can be retried under the same identity only. | Retention/backoff/quotas/leases/time budgets open; false/uncertain completion retains unresolved job. Reconciliation has no activation writer. Reject recreation after retirement/restore via independent authority, not an epoch restored from the same backup. |
| Custody acknowledgement/outbox | **Not implemented**. No BFF source symbol/store exists beyond candidate store requirements; no Auth acknowledgement is dispatched. | Must bind original issuance and confirmed local custody; not browser receipt. Need conditional worker claims and reviewed Auth wire. | Cannot attest that all references are resolved or authorise Auth retention release. No cleanup, retry or restore implementation. |
| Browser bootstrap, cookie/result delivery, cleanup, backup/restore | **Not implemented**. `B/runtime.ts` composes denial-only handlers; no store or Set-Cookie writer. | Exact-Origin guard and delegated CSRF rejection exist in `B/http.ts: createAuthHandlers`; no accepting bootstrap/CSRF/continuity protocol. No cookie clearing on logout. | No source paths invented for missing components. Required browser ordering, tombstones, independent recovery epoch, archive/key controls and retirement release remain review gates. |

## Auth-owned references present in source

These are existing Member 2 components, **not modified by Member 1**. Most are
internal primitives without AppModule/controller/scheduler registration.
`A/marketplace-session-check.controller.ts: MarketplaceSessionCheckController.check`
is registered, along with `MarketplaceSessionStateService` and the legacy
`MarketplaceSessionService`, in `services/auth/src/app.module.ts`.
Source inspection is not deployment or test evidence.

| Exact source/symbol; table/store and data | Writers/readers, binding and retry/fencing | Retention/unresolved/recreation; restore and retirement prerequisite |
|---|---|---|
| `A/auth-admission-lock.ts: lockAdmissionControl`; `A/auth-admission-namespace.service.ts: AuthAdmissionNamespaceService.current`; `AuthAdmissionControl`, `AuthAdmissionNamespace` | Control epoch, enabled/paused flags, hour/closed-through boundary; namespace per epoch/hour. Shared control lock coordinates admission, issuance, cancellation and maintenance; database clock is authoritative. | Closed namespaces prevent reopening old admission. No BFF independent restore authority exists; an old restored epoch alone is insufficient. Runtime enablement and maintenance authority must be reviewed before namespace/reference retirement. |
| `A/auth-admission-reservation.service.ts: AuthAdmissionReservationService.reserve`; `AuthAdmissionReservation`, `AuthAdmissionCallerQuota` | Namespace/component/caller/MARKETPLACE/context/operation binding, authorizationHash, issuance/recovery deadlines, reconciliation flag; token-bucket quota. Raw admission authorization returned initially, not recoverable from its hash. Consumption/cancellation/ack/reconciliation/cleanup read or update the record. | Exact namespace/component uniqueness and terminal namespace fencing; no credential-response reconstruction. Source constants include 5-minute issuance and 24-hour recovery, not session extension. Keep unresolved work beyond those deadlines. Retire only via reviewed terminal conditions and no-reference-recreation proof. No BFF store may be inferred from this Auth table. |
| `A/auth-admission-consumption.service.ts: AuthAdmissionConsumptionService.consume`; `A/auth-admission-verification.service.ts: AuthAdmissionVerificationService.start`; `AuthLoginAttempt`, linked reservation | Consume authorization once, persist attempt/verificationClaimHash and timestamps; start records spent verification before password work. Existing duplicates return safe metadata, not a new claim. Caller/MARKETPLACE/context/namespace/component/attempt must match; lock order begins with control. | Uncertain start never authorises password retry. Workflow/issuance/recovery/reference/cleanup read same attempt. Hashes cannot recover lost authorization or credentials. No age-only deletion while reconciliation/associations unresolved. Old claims must not recreate attempts after namespace closure/retirement; restore remains gated. |
| `A/marketplace-login-workflow.service.ts: MarketplaceLoginWorkflowService.login`; `A/marketplace-login-issuance.service.ts: MarketplaceLoginIssuanceService.issue`; `A/auth-admission-session.service.ts: AuthAdmissionSessionService.create/issueAccess`; `AuthSession`, `AuthLoginAttempt` | Workflow retains credential payload only during one invocation; one resolved binding feeds verification and issuance. Issuance captures account/version/authentication generation, checks permission under locks, signs locally and persists session/COMMITTED association in one transaction. Initial access-only response transient; no raw successor-response store or refresh-family table. | Default authority denies and no runtime login route. No automatic re-verification/reissue. Deadline checked at transition, not a physical-commit guarantee. Recovery cancels exact attempt/associated session. Session retirement is not implemented by this BFF; inventory/keys/restore review still needed. |
| `A/marketplace-session.service.ts: MarketplaceSessionService.createForAccount`; `A/attempt-session.service.ts: AttemptSessionService.createForAttempt`; `AuthSession` and optional attempt relation | Additional legacy/internal session writers; must include them in any full retirement audit. Session records retain account, audience, authentication/expiry/revocation times and optional unique loginAttemptId. Legacy sessions without attempt ownership cannot use reference recovery as if they had it. | Existing source does not establish authorised browser integration. No general session deletion/retirement writer added. Account schema relation can cascade session deletion; logical attempt consistency needs Member 2 review before any account/session cleanup. Restore cannot revive revoked access. |
| `A/marketplace-session-state.service.ts: MarketplaceSessionStateService.checkVerifiedClaims`; `A/marketplace-session-check.controller.ts: MarketplaceSessionCheckController.check`; AuthSession/Account | Registered private POST/check verifies user token separately from service assertion, then queries active account, verified email, exact account/session/MARKETPLACE, auth_time, expiry and revocation. No new reference or credential is stored. | Point-in-time validity only; no fallback/read-repair, replay or replacement authority. Does not disclose attempt history. Signing-key/JWKS and service-grant runtime must be reviewed independently; no cleanup/retirement authority implied. |
| `A/marketplace-login-reference.service.ts: MarketplaceLoginReferenceService.lookup/logout`; `A/auth-session-recovery.service.ts: AuthSessionRecoveryService.cancelAttempt/revokeSession`; `A/auth-admission-cancellation.service.ts: AuthAdmissionCancellationService.cancel`; original attempt/session/reservation | Exact caller/MARKETPLACE/context association; separately scoped reference grants. Lookup reports historical state and current validity independently. cancelAttempt atomically revokes associated session and sets CANCELLED; logout maps confirmed result to AUTH_ATTEMPT_CANCELLED. Reservation cancellation can fence unconsumed admission. No credential input required by reference methods. | Missing/wrong-bound/denied/unavailable state never proves cancellation. Reuse same original reference only; no late issuance after terminal fence. These methods have no reference HTTP route. Recovery grant semantics and durable BFF authority after deletion remain open. Retire only after all producer/retry/worker paths are permanently fenced. |
| `A/marketplace-session-revocation.service.ts: MarketplaceSessionRevocationService.revoke`; Account.marketplaceAuthGeneration/AuthSession | Separate default-denying internal account-wide revocation candidate. Locks account/sessions and increments authentication generation; not the exact-attempt logout scope. No controller/provider registration. | Do not map minimum logout to logout-all or claim result replay. Unknown commit remains unavailable. Include this generation writer in restore/concurrency review before accepting stale issuance or retiring session references. |
| `A/auth-activation-acknowledgement.service.ts: AuthActivationAcknowledgementService.acknowledge`; activation fields on AuthAdmissionReservation | Writes activationId, session ID/expiry, acknowledgement time and confirmation deadline under original caller/context/namespace/component/attempt binding. Idempotent history, not credential retrieval or cookie delivery. No standalone BFF ack/outbox exists. | Custody acknowledgement is not browser receipt. Historical acknowledgement/session status cannot restore auth. Existing reservation/attempt/session associations preserved until independently safe retirement; no age-only unlinking. Restored acknowledgements cannot enable browser delivery. |
| `A/auth-admission-reconciliation.service.ts: AuthAdmissionReconciliationService.runBatch`; pending reservations and attempts/sessions | Internal batch (100) coordinated by control lock; reconciles eligible unacknowledged expired pending reservations, cancels attempt/revokes associated session, marks reservation resolved. It is not a BFF queue or browser recovery route; no live scheduler/worker authority supplied. | Never installs credentials. Unresolved/inconsistent associations fail unavailable. Expiry alone does not authorise unrelated BFF reference deletion. Retry same durable work, retain it until terminal result. Restore and authority review required; no BFF claim implementation inferred. |
| `A/auth-admission-cleanup.service.ts: AuthAdmissionCleanupService.runBatch`; terminal unacknowledged reservations/attempts | Batch 100; requires current epoch, closed namespace at least 48h old, passed deadlines, reconciliationPending=false, terminal states and no session association. Conditional deletes recheck eligibility. | Cannot delete unresolved or session-associated work. No public route/scheduler; no BFF cleanup writer. Admission namespace must remain closed to prevent recreation. Review all external references/backup implications before executing maintenance. |
| `A/auth-activation-retention.service.ts: AuthActivationRetentionService.release, AuthRetentionReleaseAuthority.requireRelease`; AuthAdmissionReservation retentionReleaseId/releasedAt | Default-denying release authority requires independently resolved worker/outbox/reconciliation references plus permanent no-recreation proof. Bound caller/namespace/component/activation/session/release; repeats require same release ID and authority. Release preserves session and acknowledgement. | Source requires closed namespace age, terminal/passed deadlines, no pending reconciliation, expired confirmation/session conditions. **This inventory does not approve release.** Both owners must review inventory and stale/restore producers before accepting the authority. |
| `A/auth-activation-cleanup.service.ts: AuthActivationCleanupService.runBatch`; acknowledged terminal reservations/attempts | Batch 100; requires retention release, closed namespace at least 48h, no pending reconciliation, session/confirmation expiry conditions and no matching session by either session ID or attempt. Deletes conditional associations. | Does not retire AuthSession rows; not a scheduler or deployment. Preservation of disabled BFF state and old-worker fencing/backup restore must be established before maintenance activation. No claims that a 24h bound alone permits deletion. |

## Restore and retirement gaps

`docs/deployment/postgres-recovery.md` and
`infrastructure/docker/smoke_local_compose.sh` describe/exercise isolated database
restore rehearsals. They are not a BFF credential/context restore protocol.
No BFF backup/restore writer or independently protected monotonic recovery
authority is implemented. Member 1 did not run those infrastructure tests here.

Before Auth session/reference retirement, Members 1/2 must confirm every linked
writer/reader, including account deletion, legacy writers, acknowledgements,
retry queues/outboxes, worker claims, exports/backups and administrative repair.
Member 4 must review independently protected restore/epoch/key policy. Keep
authentication unavailable on restore until disabled state and retired-reference
fences are validated; never recreate a reference as read-repair or resolve a
lost response by issuing new credentials. Add exact source/store/retention
entries as missing BFF components are implemented, then obtain joint review.
