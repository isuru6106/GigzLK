# Observed verification — 8 December 2026

Feature: `feat/member4-jnp-cancel-01-wiring`, base
`eaae90f6b8f57d72ecf5b65737b7065daf1e0476`; reviewed parent is
`79b4386c31054792464381e9e6e06db5ab98537f` in Draft PR #295. This record accompanies
the P2 stable-identity and independent-audience corrections, not activation.

New combined worktree: `build/member4-jnp-p2-verification`, branch
`test/member4-jnp-p2-verification`, HEAD remains `79b4386` with an uncommitted
no-commit merge of exact #293 `a3f81b0c952b5c05ab4273f47e656481d8c3a583` and #294
`f1eead3c2885d3de4c23c821f81e194572a63f0f`. Member 4 updates are a separate overlay;
dependency changes are not present in the feature branch. All earlier worktrees,
including both earlier composition/hook-verification worktrees, remain untouched.
Fetched PR metadata confirms both dependency heads remain those exact revisions;
no upgrade or dependency commit is included in the Member 4 feature branch.

| Directory | Exact command | Result |
|---|---|---|
| Feature experiment | `npm run typecheck` | Pass |
| Feature experiment | `npm run lint` | Pass |
| Feature experiment | `npm test` | 29 passed, 0 failed/skipped |
| Feature experiment | `npm ls --depth=0` | Pass; no invalid/missing peer dependencies |
| Combined experiment | `npm run test:dependencies` | 9 passed, 0 failed/skipped |
| Combined experiment | `npm run test:postgres -- --dependencies` | 12 passed, 0 failed/skipped, real owned PostgreSQL 17 |
| Combined experiment | `npm run typecheck` / `npm run lint` | Pass |
| Combined Auth | `npm run build` | Pass after Prisma generation |
| Feature / staged fix | `git diff --check` / `git diff --cached --check` | Pass |

The previous increment's 29 targeted Auth and 85 BFF regression results remain
historical evidence, not reruns claimed here. Dependency code did not change.

Auth generation used a synthetic build-only loopback URL on port 1, not a live
connection or migration. PostgreSQL verification used only the runner-owned fresh
cluster. The final run stopped its cluster and retained its files in the OS temporary
directory `gigzlk-jnp-cancel-01-y0kfi1`, outside Git. All previous stores remain
retained; none was migrated, reset or deleted. No generated reports, private
data, credentials, database files or fitted artifacts are included here.

Earlier failures were not passes: incompatible initial TypeScript peer selection
was corrected to 5.7.3; concurrent dependency installation exhausted host resources;
sandbox restrictions blocked embedded PostgreSQL user lookup and Prisma cache access;
Auth first lacked generated Prisma types; a fixture incorrectly reset its synthetic
monotonic clock; the dependency bridge initially passed a URL to CommonJS require.
Those are historical fixture setup failures, not P2 follow-up test results.
The earlier 872-unit/86-HTTP Auth regression run applied to the previous dependency
composition; it is not claimed as rerun for this fix. Current results are listed
above. Scripts do not classify unavailable integration as passing.

## P2 regression evidence

- The stable business hash is derived only from canonical, allowlisted immutable
  #294 AdmissionBinding fields. Top-level Claim.fence, job/worker/grant/invocation
  evidence is excluded. The persisted original binding's operationFence and
  selectionGeneration remain part of immutable business scope.
- A transactional V2 business guard blocks ALL unresolved stages for that binding,
  including after worker lease advancement. The previous per-operation guard is
  retained too. Historical worker/fence/scope metadata is never rewritten.
- Unit and actual-export compatibility cases reject newer-worker, wrong-owner and
  wrong-scope settlement/reconciliation. The real PostgreSQL test advances the
  BFF lease from 1 to 2 while the old read-COMMIT acknowledgement is uncertain;
  next-stage completion is denied until exact historical operator reconciliation.
  The correct new lease may then progress under unchanged SQL predicates.
- Explicit server-only BFF and recovery-worker expected audiences and independent
  registration snapshots are mandatory. Tests use DISTINCT synthetic audiences;
  actual #293 bindRecoveryLifecycle entry succeeds without equating them. Wrong,
  unregistered, malformed, empty or missing audiences/configuration deny. Existing
  action, grant/version, registered worker identity, caller and resource checks remain.
- Old pre-version stores are rejected even if bootstrap is requested. A regression
  compares old-file bytes before/after rejection and preserves uncertain evidence.
  README documents explicit fresh-disposable-pair replacement; there is no silent
  uncertain-key migration or deletion.

## Evidence limits and remaining requirements

- The twelve PostgreSQL tests authenticate restricted BFF/Auth/revoker/provisioner
  simultaneously, check intended SQLSTATE 42501 failures, verify real transaction
  rollback/commit/lock waits and inject acknowledgement loss **after actual database
  settlement**. The fixture operator observes that injected ground truth. This is
  not a general production uncertain-outcome recovery mechanism.
- Clock advancement, permit authority, receiver markers and signer/transport-free
  compatibility work are synthetic. The 100 ms settlement margin is not measured.
  No model performance or deployment latency claim is made.
- Three new groups attach the real #294 BFF custody implementation to Member 4's
  exact lifecycle provider over restricted LOGIN PostgreSQL: repeated reads and
  conditional completion; permit-expired mutation rollback; actual COMMIT followed
  by injected acknowledgement loss. Uncertainty retains external fence and local
  capacity. Fresh operator reconciliation releases the external entry; BFF's local
  quarantine remains held because #294 has no reviewed release API.
- `AuthRecoveryWorkerGrant` provisioning and complete restricted-role Auth
  cancellation plus BFF completion remain unverified end to end. The exact
  #293 `bindRecoveryLifecycle` is exercised with Member 4's port, including stage
  validation, known late settlement, separate disclosure and fresh-proof reconciliation.
  The Auth E6 container-owning harness was not run: Docker is not
  installed. Existing unit/HTTP regressions do not replace that evidence.
- The bridge loads the exact built #293 lifecycle/deadline exports and actual #294
  profile/custody/inventory exports in place. The adapter implements entry, post-lock,
  final mutation, pre-COMMIT, settlement and uncertainty methods with per-ticket
  identity checks; it persists the exact Auth-to-original-BFF association alongside
  the entry. Post-commit disclosure requires separate current authority. Recovery
  uses fresh operator proof without reusing expired invocation authority.
- **Auth driver blocker:** Prisma callback return and pg adapter cleanup are not
  actual pre-SQL-COMMIT boundaries. A reviewed SQL-driver command-boundary adapter,
  authoritative settlement handling and joint end-to-end verification remain
  required. BFF pool/SQL remaining-budget shortening and local quarantine recovery
  also remain separately reviewable. `domainAttachmentReady` stays false everywhere.
- No two-replica workload measurement, 500 ms preflight feasibility result, measured
  margin, operational key custody or independently rollback-protected restore owner
  is established. Script provisioning is disposable fixture authority only.
- Normal BFF runtime and Auth restore providers are byte-for-byte unchanged from
  their respective dependency/base versions and remain default-denying. No unlock,
  public route, credentials, production registration or live adapter is added.

## Draft PR #295 update for Members 1 and 2

Title: `feat(member4): add disposable JNP cancellation fence and verification wiring`

Adds an external-to-application SQLite fixture fence, permit-minus-margin SQL
executor, dependency-profile bridge and disposable restricted-LOGIN verification.
Uncertain settlement survives reconstruction and blocks restore; expiry never
authorizes retries, capacity release or a longer transaction.

Merge #293 and #294 first, then review this additive Member 4 directory. Their
implementations are composed only in a separate uncommitted integration worktree.
The exported #293/#294 ports are now bound to the Member 4 permit/fence owner.
Full domain attachment remains blocked on the Auth SQL-driver pre-COMMIT adapter
and joint verification; the fixture is not a production protected authority or
activation path. See README's stage-by-stage binding table.

Validation: 29 unit + 9 dependency + 12 real-PostgreSQL tests passed;
Auth build, experiment typecheck/lint/dependency and whitespace checks passed. Default-deny
providers are unchanged. Independent authority, measured margins/capacity, complete
domain joint verification and explicit activation approval remain separate.
