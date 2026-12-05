# Member 2 runtime database-role isolation rehearsal

This is a disposable verification for the currently disabled User, Marketplace
and Contract runtimes. It does not provision deployment roles or change the
shared PostgreSQL initialization script. Existing service database owners remain
unchanged. Future business operations need a separately reviewed write policy.

## Run

Use Node 24 and an isolated PostgreSQL 17 test server. Create an empty
administration database named `gigzlk_member2_isolation_test` and provide
`MEMBER2_ISOLATION_ADMIN_DATABASE_URL` through the process environment. The URL
must point to that exact database without query options. The test administrator
must be able to create roles/databases and clean up its own fixtures. Use
disposable test credentials, never deployment credentials. Do not run this on a
production/shared staging cluster merely because the database name matches.

Install locked dependencies and build all three services, then run from the
repository root:

```bash
npm --prefix services/user ci
npm --prefix services/marketplace ci
npm --prefix services/contract ci
npm --prefix services/user run build
npm --prefix services/marketplace run build
npm --prefix services/contract run build
node infrastructure/member2/check-database-isolation.cjs
```

The dedicated CI workflow supplies disposable PostgreSQL and these build steps.
It runs when a service, the isolation harness or the workflow changes. Test
success is reported per service and for cleanup; no hosted result is claimed
until the workflow runs.

## Fixture boundaries

Each run generates a random namespace, three databases and six LOGIN roles:
one migration owner and one restricted runtime login for each service. Passwords
are generated in memory, passed through PostgreSQL parameters/formatting and
never printed or written to configuration files. Tests use real logins, not
SET ROLE to simulate a restricted account.

Each migration role owns its own fixture database and applies that service's
real migrations, creating its migration ledger. PUBLIC loses database access
and schema access inside those new databases. Runtime receives CONNECT and
schema USAGE plus explicit SELECT on the current readiness tables:

| Service | Runtime SELECT allowlist |
| --- | --- |
| User | user_schema_migration, user_profile, user_service_assertion_replay |
| Marketplace | marketplace_schema_migration, marketplace_job, marketplace_application, marketplace_offer, marketplace_contract_handoff, marketplace_job_draft |
| Contract | contract_schema_migration, accepted_contract, contract_service_assertion_replay |

No default grant gives runtime access to future tables. A separate migrator-owned
probe confirms that other tables remain unreadable. These grants reflect the
current readiness queries' requirements; they are not a finalized production
data-disclosure or column-level policy.

Runtime roles have no superuser, CREATEDB, CREATEROLE, replication, BYPASSRLS or
inheritance flags and no migration-role membership. They do not own the database
or application tables and cannot SET ROLE to the migration owner. Runtime lacks
database CREATE/TEMP and schema CREATE. PUBLIC function execution is revoked
inside these fixture databases; no deployment function policy is implied.

## Checks

The harness verifies actual current/session user and database identity, table
ownership, role flags, memberships and ACLs. It starts the real service runtime
using its restricted login and requires readiness to succeed with business
routes disabled.

It then revokes the runtime's ledger SELECT grant. Readiness must return a safe
503 while liveness stays up; restoring the grant must restore readiness. No
application authorization or financial readiness is inferred from that recovery.

Permission-denied checks require PostgreSQL SQLSTATE 42501 for:

- Schema/table creation, temporary tables and migration-role assumption.
- Reads outside the explicit table allowlist.
- INSERT, UPDATE, DELETE and TRUNCATE on every allowlisted table, including history.
- ALTER/DROP of those tables.
- Actual connection attempts to the other two fixture service databases.

Negative DML checks avoid producing rows where possible. The databases are
disposable because TRUNCATE/DROP probes would be destructive if isolation
regressed. Connection-denial evidence concerns these three fixtures, not every
existing cluster database, template database or administration database.

## Cleanup and limits

The harness closes runtime and client pools, drops only databases/roles whose
exact random names it created, and verifies expected database ownership before
deletion. It does not force-disconnect sessions, enumerate unrelated objects for
deletion, reset schemas or alter existing service roles. Failed cleanup reports
a failure; inspect the isolated test server before discarding it.

This verifies an isolation design for the present readiness-only runtime state.
It does not deploy those roles or approve future profile/job/offer/Contract writes,
assertion replay inserts, row-level security, backup/restore privileges, grants
on newly added tables, production credential rotation or live integration.
Review those permissions separately with the receiving domain/infrastructure
owners before enabling business routes. Auth is outside this rehearsal.
