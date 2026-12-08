# Observed verification — 8 December 2026

Feature: `feat/member4-jnp-cancel-01-wiring`, base
`eaae90f6b8f57d72ecf5b65737b7065daf1e0476`. No implementation commit exists.

Combined worktree: `build/member4-jnp-cancel-01-composition`, branch
`test/member4-jnp-cancel-01-composition`, HEAD remains `eaae90f` with an uncommitted
no-commit merge of exact #293 `ee2694833501a23ef7f798e63d75744f08bc63e8` and #294
`82b364a0b6a24fa955fc201fedce4bdc55e258a1`. Member 4 experiment files are an untracked
overlay there; dependency changes are not present in the feature worktree.

| Directory | Exact command | Result |
|---|---|---|
| Feature experiment | `npm run typecheck` | Pass |
| Feature experiment | `npm run lint` | Pass |
| Feature experiment | `npm test` | 14 passed, 0 failed/skipped |
| Feature experiment | `npm ls --depth=0` | Pass; no invalid/missing peer dependencies |
| Combined experiment | `npm run test:dependencies` | 4 passed, 0 failed/skipped |
| Combined experiment | `npm run test:postgres -- --dependencies` | 8 passed, 0 failed/skipped, real owned PostgreSQL 17 |
| Combined Auth | `npm run build` | Pass after Prisma generation |
| Combined Auth | `npm test -- --runInBand` | 58 suites, 872 tests passed |
| Combined Auth | `npm run test:e2e -- --runInBand` | 9 suites, 86 tests passed |
| Combined Marketplace | `npm run test:bff` | 77 passed, 0 failed/skipped |
| Combined Marketplace | `npm run typecheck` | Pass |
| Combined Marketplace | `npm run lint` | Pass |

Auth generation used a synthetic build-only loopback URL on port 1, not a live
connection or migration. PostgreSQL verification used only the runner-owned fresh
cluster. The final run stopped its cluster and retained its files in the OS temporary
directory `gigzlk-jnp-cancel-01-z8vMyC`, outside Git. No generated reports, private
data, credentials, database files or fitted artifacts are included here.

Earlier failures were not passes: incompatible initial TypeScript peer selection
was corrected to 5.7.3; concurrent dependency installation exhausted host resources;
sandbox restrictions blocked embedded PostgreSQL user lookup and Prisma cache access;
Auth first lacked generated Prisma types; a fixture incorrectly reset its synthetic
monotonic clock; the dependency bridge initially passed a URL to CommonJS require.
The final commands above supersede those failed attempts. Scripts do not suppress
these failures or classify unavailable integration as passing.

## Evidence limits and remaining requirements

- The eight PostgreSQL tests authenticate restricted BFF/Auth/revoker/provisioner
  simultaneously, check intended SQLSTATE 42501 failures, verify real transaction
  rollback/commit/lock waits and inject acknowledgement loss **after actual database
  settlement**. The fixture operator observes that injected ground truth. This is
  not a general production uncertain-outcome recovery mechanism.
- Clock advancement, permit authority, receiver markers and signer/transport-free
  compatibility work are synthetic. The 100 ms settlement margin is not measured.
  No model performance or deployment latency claim is made.
- `AuthRecoveryWorkerGrant` provisioning, complete restricted-role Auth cancellation
  plus BFF completion, and new domain transaction lifecycle hooks remain unverified
  by this fixture. The Auth E6 container-owning harness was not run: Docker is not
  installed. Existing unit/HTTP regressions do not replace that evidence.
- `RecoveryDeadline` is loaded from the built #293 export and Member 1's actual
  profile/inventory exports are consumed in place. Domain transaction interception
  remains deliberately absent, pending reviewed hooks before final mutations and
  COMMIT/rollback acknowledgements. `domainAttachmentReady` stays false.
- No two-replica workload measurement, 500 ms preflight feasibility result, measured
  margin, operational key custody or independently rollback-protected restore owner
  is established. Script provisioning is disposable fixture authority only.
- Normal BFF runtime and Auth restore providers are byte-for-byte unchanged from
  their respective dependency/base versions and remain default-denying. No unlock,
  public route, credentials, production registration or live adapter is added.

## Draft PR for Members 1 and 2 (not published)

Title: `feat(member4): add disposable JNP cancellation fence and verification wiring`

Adds an external-to-application SQLite fixture fence, permit-minus-margin SQL
executor, dependency-profile bridge and disposable restricted-LOGIN verification.
Uncertain settlement survives reconstruction and blocks restore; expiry never
authorizes retries, capacity release or a longer transaction.

Merge #293 and #294 first, then review this additive Member 4 directory. Their
implementations are composed only in a separate uncommitted integration worktree.
Full domain attachment remains blocked on reviewed final-mutation/commit/settlement
ports; the fixture is not a production protected authority or activation path.

Validation: 14 unit + 4 dependency + 8 real-PostgreSQL fixture tests passed;
Auth build/872 unit/86 HTTP and Marketplace 77 BFF/typecheck/lint passed. Default-deny
providers are unchanged. Independent authority, measured margins/capacity, complete
domain joint verification and explicit activation approval remain separate.
