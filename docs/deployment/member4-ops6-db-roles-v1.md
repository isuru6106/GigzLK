# ops-6 production role and migration review draft

This is an offline inventory and deny-only policy foundation, not approved grants
or cutover authority. No databases were contacted. Base: `7dfc3f31720cd0563793ef7bbf8b1f1d6c179e6a`.
All existing migrations, local Compose and protected activation gates remain unchanged.

## Artifacts and offline commands

From the repository root (Python 3.10+; standard library only):

```sh
python -B infrastructure/postgres/ops6/validate.py
python -B -m unittest discover -s infrastructure/postgres/ops6 -p 'test_*.py' -v
python -B infrastructure/postgres/ops6/validate.py --require-approved
```

The first command checks inventory/order/LF-normalized SHA-256 fingerprints and
deny-only role boundaries; it does not execute SQL. The final command MUST exit
2 (BLOCKED). The SQL template deliberately aborts, even if invoked accidentally.
Removing that abort is not a supported deployment mechanism. An approved follow-up
must supply an executable, audited per-database provisioning packet.

## Inventory and outstanding privilege decisions

See `infrastructure/postgres/ops6/role-policy.draft.json` for exact observed table
names and proposed role/database/schema names. Names are proposals, not assertions
about a deployed host. Empty privileges mean NO approved grant, not missing code
to fill with `GRANT ALL`. SQL table extraction is an inventory aid, not a complete
parser; migration-ledger tables created by runners and sequences also require review.

| Domain | Evidence / runtime needs requiring owner review |
| --- | --- |
| Auth | `services/auth/prisma/`; account/session/replay/admission/reset writes require column-specific separation from revoker/cleanup. |
| User | `services/user/migrations/`, `src/migrations.ts`; profiles and assertion replay; ownership checks remain application-enforced. |
| Marketplace | `services/marketplace/migrations/` and `shift-migrations/`; jobs/applications/offers/outbox/metadata and shift source are separate tracks. Metadata control must remain SELECT-only for runtime. |
| Contract | `services/contract/migrations/` and `crew-migrations/`; accepted contracts/replay/outbox/handoff and immutable owner associations; receiver remains unmounted. |
| Notification | `services/notification/prisma/`; separate API/worker grants for delivery/claim and gated inbox. |
| Payment | `services/payment/prisma/`; approval/hold/ledger/outbox claims need scoped transactional writes, not blanket UPDATE. |
| Operations | `services/operations/src/main/resources/db/migration/`; schedules, attendance, reminders, work submission and recovery claims. |
| Reviews | `services/reviews/src/main/resources/db/migration/`; private reviews/moderation/source and withdrawal metadata; no implicit ML disclosure. |
| Dispute | `services/dispute/src/main/resources/application-persistence.properties`; explicit persistence profile, `dispute` schema, separate Flyway credentials already supported. |
| Chat | `services/chat/migrations/`; distinct runtime/moderator/relay; optional retry migration stays disabled pending approval. |
| Learning | `services/learning/migrations/`; read host uses exact `gigzlk_learning_read_runtime`, SELECT-only plus two reviewed lock-function EXECUTEs; no runtime UPDATE. |
| Crew | `services/crew-dispatch/migrations/`; staffing/crews/assignment coordination; transport configuration grants no owner DB access. |
| ML | `ml-service/migrations/001_event_consumers.sql`; durable cache/replay/custody requires separate ratification, database mapping remains OPEN. Vector synthetic bootstrap is not production provisioning. |

BFF is an additional custody boundary: `apps/marketplace/server/auth/*.sql` and
`server/jobs/*.sql` are NOT silently added to service migration runners. Member 1/2
must approve their schema, ordered ledger and preauth/runtime split separately.
`infrastructure/postgres/local-e2e-login-roles.sql` provides nine **local-only**
role kinds and column-grant evidence; do not reuse it against production or replace
those defaults. `chat-runtime-roles.sql` is additional reviewed local role evidence.

## Host sequence (manual, requires Member 2/3/4 approval)

1. Inventory actual database/schema ownership, inherited and PUBLIC privileges,
   default ACLs, security-definer functions, sequences, extensions and migration
   history using a read-only operator. Approve exact per-service action/column maps,
   backup scope and exporter view allowlist. Resolve every OPEN mapping first.
2. Bootstrap creates one NOLOGIN owner and isolated NOLOGIN migration principal
   per database; an operator-controlled ephemeral login assumes migration authority.
   Runtime, backup and exporter roles are separate restricted LOGIN principals with
   no membership in owners, migrators or `gigzlk_admin`. Inject passwords through
   approved secret tooling outside logs/Git; templates use PASSWORD NULL (no login
   until credential provisioning). No runtime CREATE/TEMP/DDL or grant options.
3. Apply manifest tracks using their native runners (Prisma migration metadata,
   Flyway numeric versions, or reviewed service checksum-ledger runner). Do not
   concatenate SQL or apply Prisma/Flyway files with ad-hoc psql. Tracks are separate
   database-local sequences, not one cross-database atomic transaction. Marketplace
   shifts and Contract associations follow their base tracks. Optional Chat retry
   remains separate/gated. Schema proposals and synthetic fixtures are excluded.
4. Learning 001–004 precede 005. Only a separately authorized administrative
   operator runs `005_read_locks.sql`: it creates a NOLOGIN lock owner and tightly
   scoped SECURITY DEFINER functions with final ACL validation. Do not precreate
   that owner or widen runtime grants to satisfy FOR SHARE. Normal migration-only
   roles cannot create roles. No edits to the existing packet are proposed.
5. Revoke unwanted PUBLIC/default/named grants with reviewed impact analysis;
   issue only approved post-migration column/sequence/function grants. Do not
   change owner/default ACL globally on shared databases or REASSIGN OWNED blindly.
6. Run `psql --set=runtime_role=<approved-role> --file=infrastructure/postgres/ops6/audit.sql`
   using an approved operator connection, repeat per database. Compare effective
   grants including inherited/PUBLIC access to the signed allowlist. This query
   report is NOT automated production acceptance. Verify cross-schema reads and
   direct forbidden writes fail with 42501 in a disposable clone, never probe writes
   against live financial/user tables. Learning must have no writes and only the
   two approved bridge EXECUTEs; verify the existing startup ACL audit as well.

## Compose transition and rollback

`infrastructure/docker/compose.yaml` initializes PostgreSQL using
`POSTGRES_ADMIN_PASSWORD`; legacy `compose.services.yaml` URLs use
`POSTGRES_PASSWORD` with `gigzlk_admin`. These are distinct variables, not aliases.
This PR changes neither. Do not rotate bootstrap credentials to simulate role
isolation or continue shared admin runtime access as a cutover fallback.

`compose.production-readiness.yaml` already mounts
`AUTH_RUNTIME_DATABASE_URL_FILE` and `LEARNING_RUNTIME_DATABASE_URL_FILE`; those
must reference restricted roles, never owner/migrator URLs. It covers only Auth
and Learning, not all service domains. Prepare a separate reviewed production
override for other services and their supported env/secret-file contracts; do not
invent `_FILE` support where startup does not implement it. Dispute uses
`DISPUTE_DB_USERNAME` and separate `DISPUTE_MIGRATION_USERNAME` in its persistence
profile. Keep migrator credentials out of runtime mounts and disable automatic
runtime migrations when splitting Java migration/runtime credentials.

Canary one service after backups and independent restore fencing are verified.
Drain/restart pools to pick up new credentials; test startup, authorized operations,
denials, readiness and transaction recovery with sanitized evidence. Preserve a
previously approved restricted credential for rollback; on failure stop the canary
and restore that binding, never regrant admin. Migration rollback is a separate
owner-approved forward repair or tested restore; do not drop schemas/migration
history. Revoke retired login credentials only after all old pools drain.

Member 2 owns Auth/User/Marketplace/Contract/BFF grants and replay boundaries;
Member 3 owns financial/notification/chat/reviews/dispute/operations action maps;
Member 4 owns Learning/Crew/ML platform provisioning, backup/exporter scope and
independent restore integration. All owners must ratify the per-query grant map,
maintenance window/lock budgets, backups and rollback evidence before live cutover.
No activation approval is granted by passing this offline checker.
