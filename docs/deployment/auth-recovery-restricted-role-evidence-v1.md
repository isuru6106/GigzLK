# Auth E6 restricted-role cancellation evidence

2026-12-08; baseline `230f04691907b344c1c9ba72c5b09529d7c589ca`.
Implementation is test-only. No runtime source, migrations, default grants or activation wiring changes.
The separate review proposal is [PR #290](https://github.com/isuru6106/GigzLK/pull/290),
corrected documentation head `93797be41b6f9210b6d1ae5228a6f6d05bea4b17`.
E6 branches from main and has no code or merge dependency on #290.

## Runnable scope

From repository root:

```text
node --check services/auth/scripts/recovery-restricted-role-checks.cjs
node --check services/auth/scripts/check-refresh-persistence-review.cjs
node services/auth/scripts/check-refresh-persistence-review.cjs
git diff --check
```

Install locked dependencies first with `npm ci` in `services/auth`. The parent harness creates its
own loopback PostgreSQL 17 Docker container, applies actual Prisma migrations, builds Auth and
owns teardown. It never accepts an external database URL. Its existing CI `refresh-persistence-review`
job already invokes this command; no new CI credentials or workflow permissions are needed.
The E6 helper exports a function for that harness, not a standalone provisioning CLI.

Local result: **68 isolated review groups passed**, including **10 E6 groups**. These are the
executed harness results, not unit/HTTP-suite totals or hosted CI evidence. JavaScript syntax and
whitespace checks passed. The harness performs Prisma generation and application compilation.

## Tested effective matrix

[E6 implementation](../../services/auth/scripts/recovery-restricted-role-checks.cjs) provisions
generated temporary LOGIN identities using only the test administrator. It removes their ACLs and
roles afterward without deleting retained rows. The parent then stops its disposable cluster.
PUBLIC schema CREATE and database CREATE/TEMP are revoked only inside that cluster.

Both roles authenticate on separate pg/Prisma pools. Assertions verify `current_user=session_user`,
no memberships or table ownership, no superuser/CREATEDB/CREATEROLE/BYPASSRLS/replication rights,
no schema CREATE/TEMP, no table-wide control UPDATE and no control-ID UPDATE privilege.

| Object | Runtime test identity | Admin/revoker test identity |
|---|---|---|
| Database/schema | CONNECT, USAGE; no CREATE/TEMP | Same |
| AuthAdmissionControl | SELECT, UPDATE(activeHour, closedThroughHour, updatedAt); **no UPDATE(id)** | Same, for shared C-first revoke/rollover helper |
| AuthAdmissionNamespace | SELECT, UPDATE(closedAt) | Same |
| AuthRecoveryWorkerGrant | SELECT, UPDATE(id) for row locking; immutable trigger prevents ID edits | SELECT, UPDATE(revokedAt); no provisioning/version edits |
| AuthAdmissionCancellationFence | SELECT, INSERT | None |
| AuthAdmissionReservation | SELECT, UPDATE(state, cancelledAt, reconciliationPending) | None |
| AuthLoginAttempt | SELECT, UPDATE(state, cancelledAt) | None |
| AuthSession | SELECT, UPDATE(revokedAt) | None |
| ServiceAssertionReplay | SELECT, INSERT | None |
| _prisma_migrations | SELECT for readiness | None |
| Account/password/reset/quota tables; DDL, DELETE/TRUNCATE, ownership/trigger changes | None | None |

This is a verified cancellation-slice matrix, not a database role for all mounted Auth routes.
No production role or reviewed administrative authorization mechanism is supplied. Grant provisioning
uses the test owner, revocation uses the separate restricted revoker and a labelled synthetic local
operator-authority callback. Acceptance of that authority remains separate from DB permissions.
Grant UPDATE(id) is distinct from the removed control UPDATE(id): the grant row has no other
runtime-writable column and still needs its row lock. The existing E1 group verifies immutable-ID
trigger rejection. The control helper already updates the three rollover columns.

## Exact E6 test names and assertions

All names are `check(...)` groups in the linked E6 helper:

1. `E6 effective non-owner roles deny control ID mutation, DDL and inherited privilege escalation`:
   effective ACL/identity inspection and SQLSTATE 42501 for both control-ID mutations, schema DDL,
   trigger disable, replica setting, Account password read and fence deletion. Expected errors use
   savepoints so they do not poison later assertions.
2. `E6 restricted control locking and namespace rollover succeed without UPDATE(id)`:
   actual `lockAdmissionControl` through both restricted Prisma identities advances the DB hour and
   closes a historical namespace. Neither gets a broader control-table UPDATE grant.
3. `E6 full runtime HTTP cancellation persists fence and atomically cancels consumed session history`:
   actual Nest controller/parser, fresh signed RS256 assertion, durable replay, grant check and
   cancellation service over restricted runtime connections. Checks exact response, consumed
   reservation/attempt cancellation, associated-session revocation, absent-reservation fence and
   idempotent reconfirmation. Fixture creation alone uses the administrator.
4. `E6 runtime cannot provision or revoke grants; separate admin revokes without control ID privilege`:
   denied runtime INSERT/revoke and denied admin INSERT; real separate revoker causes subsequent
   cancellation to deny without a fence.
5. `E6 separately bound session revocation uses real recovery writer without account-wide authority`:
   actual internal recovery writer revokes the exact associated session using a labelled synthetic
   resolved scope; does not imply a mounted transport, bulk-revocation permission or new caller grant.
6. `E6 restricted readiness accepts O/A and denies R/D; stale epoch/version cannot mutate`:
   O is ordinary enabled, A always enabled; R replica-only and D disabled are rejected for supported
   origin-mode connections. Trigger configuration is restored. Wrong grantVersion and synthetic
   protected epoch deny without fence; production restore provider still denies.
7. `E6 restricted runtime revalidates epoch and grant revocation after observed rollover lock waits`:
   pg_blocking_pids and ungranted pg_locks prove the wait. Changes before release are rejected after
   rollover. The epoch authority is explicitly an isolated in-memory test gate.
8. `E6 actual restricted cancellation and admin revocation serialize in both commit orders`:
   real restricted service transactions held before commit, with actual blocking observations.
   Cancel-first commits fence then revocation; revoke-first denies cancellation without fence.
9. `E6 permission failure and rollback return no success; lost commit acknowledgement reconfirms original scope`:
   removing runtime session-update permission rolls back fence/session changes. A post-mutation
   injected failure rolls back. A real commit followed by injected acknowledgement loss returns
   unavailable; separately authorized repetition confirms the same retained fence/reference.
10. `E6 cleanup removes only generated roles and preserves unrelated control and migration evidence`:
    role removal verified, unrelated pre-existing session unchanged and original control identity,
    epoch/enabled state and migration evidence preserved. Historical namespace/control-hour changes
    are intentional rollover fixtures; no retained row deletion or DROP OWNED/CASCADE is used.

The older E1 grant-lock role test also removes its unnecessary control UPDATE(id) grant.
The new tests do not change runtime behavior to satisfy permissions.

## Limits and pending decisions

- Real PostgreSQL/service behavior is tested; signing keys, registration, authority callbacks and
  restore state are isolated fixtures. Failure hooks preserve real runtime replay/cancellation work;
  rollback and lost acknowledgement are injected around real transactions, not real network partitions.
- Epoch changes before under-lock validation are tested. External restore changes after the last
  check are not fenced through physical commit; independent protected restore remains unimplemented.
- Current under-lock freshness is not a commit-time expiry guarantee. The <=1000ms permit vs 1500ms
  transaction proposal and post-commit disclosure policy remain open in #290; no permit is extended.
- No production storage/headroom measurements, ingress/deadline approval, complete migration-owner
  deployment proof, provisioner policy, BFF custody acceptance or browser delivery approval is implied.
- Connection-wide O/A/origin configuration and later privileged changes still require deployment
  controls. The existing readiness test is a connection-local observation.
- `RecoveryRestoreAuthority` and all isolated/production activation gates remain default-denying.

Next owners: Members 2/4 review restricted-role deployment/provisioner policy; Members 1/4 agree
caller/ingress budgets and BFF login isolation; independently designated restore owner with Members
1/2/4 settles protected fencing, quiescing and reconciliation. E6 does not authorize activation.
