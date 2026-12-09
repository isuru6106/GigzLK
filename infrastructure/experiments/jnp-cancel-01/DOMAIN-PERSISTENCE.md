# Domain persistence increment - not activation

Base: main `133b73c8ee19548ec35ef81beb0f0622d45c04db` (verified merges #293,
#294 and #295). Branch `feat/member4-jnp-cancel-01-domain-persistence`, worktree
`build/member4-jnp-cancel-01-domain-persistence`. No normal runtime imports these
new components. `domainAttachmentReady` remains false; no production readiness,
restore approval, deployment or live acceptance is claimed.

## Implemented components

| Component | Behavior and reason |
|---|---|
| `sql/001_postgres_fence.sql` | New explicit migration-owner schema for a SEPARATE fence database. Immutable ticket scope/ownership and confirmed results; retained evidence; partial unique unresolved-business guard; capacity/control row; worker leases and caller-scoped operator idempotency records. No shared/application migration is changed or run automatically. |
| `src/domain/postgres-fence.ts` | Async PostgreSQL store. Control-first transactions linearize admission, capacity, settlement and restore transitions. Exact-ticket lookup/idempotent admission; unavailable or lost COMMIT ACK is unconfirmed under original identity. Default independent-authority port denies before connecting. Restricted direct LOGIN/database/ownership checks fail closed. |
| `src/domain/reconciliation.ts` | Bounded, non-overlapping recovery batches. Lookup is outside ALL database row locks. DB-clock leases permit retry of lookup only; stale leases cannot settle another worker's claim. Unknown/error outcomes keep the business guard, eventually flag manual review and never create replacement mutations. Normal daemon `start()` always denies pending joint acceptance. |
| `operatorRecovery` | Internal operator flow with fresh authority on every call, exact historical ownership, caller/operation identity and binding fingerprint. Identical authorized retries recover the original result; changed bindings conflict. Result and ticket settlement commit atomically. No HTTP/CLI operator endpoint or credential is introduced. |
| `src/domain/receipt-lookup.ts` | Real read-only PostgreSQL lookup of an INTERNAL receipt-contract proposal. Positive receipt must match original ticket/business/scope. Absence ALWAYS means UNKNOWN, never rollback. No retry of business execution exists. |
| `src/domain/clock.ts` | `process.hrtime.bigint()` monotonic and `Date.now()` wall clock with per-process boot identity. Permit window <=1000 ms; effective budget is min(1500, phase, monotonic/wall permit remaining minus explicit margin, initial horizon). Restart/clock rollback/equality deny. It cannot mint independent authority. |
| `src/domain/transport.mjs` | Reuses Member 1's actual cancellation adapter with native fetch/TLS/CA validation, HTTPS-only origin, bounded strict response parsing and no retry. No injectable fetcher/TLS bypass is accepted by this wrapper. Unconfigured port returns recovery-pending without dispatch. Normal `createDomainRuntime()` always denies. |

## PostgreSQL invariants and failure boundaries

The control row, ticket mutation and capacity update commit together. All store
writers acquire control then ticket locks. An unresolved business key is unique
across stages/workers; exactly bound ticket IDs recover uncertain admission replies.
Restore transition requires zero unresolved tickets, independently current authority,
a new never-used epoch and increasing revision. The source of approval MUST be
outside BOTH application and fence restore domains. Reading these PostgreSQL rows
does not authorize their own restoration or activation.

Ticket scope is the allowlisted original BFF binding/job/fence, preserved using the
reviewed V2 business-key derivation. Worker lookup leases are separate from that
historical owner; they cannot rebind it. Lease freshness reads PostgreSQL time in
a separate statement AFTER the ticket-row lock. Lease expiry, process restart,
timeout, failed lookup and exhaustion never release unresolved capacity. Confirmed
COMMIT cannot become rollback. Settlement evidence is accepted only through the
independent authority port; a matching identifier or a missing row is not proof.

Internal fence-store COMMIT acknowledgement can itself be lost. The caller must
retain the supplied ticket/operation ID and inspect/retry identically under fresh
authority, never generate a replacement. Store rejection, application connection
closure and process exit do not imply the other database rolled back. There is no
distributed atomic transaction between fence and application DBs; the conservative
guard is retained across that boundary until positive authoritative settlement.

Evidence has no automatic deletion/TTL. Migration ownership/provisioning stays
separate from writer, worker and operator LOGIN identities. The fixture grants only
required tables/columns, denies owner membership/DDL/delete/truncate and verifies
SQLSTATE 42501. Owner/DBA compromise and rollback of the fence database are outside
what table constraints can defend; independently protected restore authority is
still a deployment prerequisite. SQLite V2 stores are NOT migrated or erased.

## Receipt and lifecycle contract decisions still needed

1. **Members 1/2:** review an async durable-entry/settlement boundary (or an equally
   explicit prepare/await protocol). Existing `RecoveryLifecyclePort` and BFF hooks
   are synchronous and require durable recording before return. Passing promises,
   fire-and-forget writes or blocking network I/O under application locks would
   violate them. The PostgreSQL store deliberately does NOT masquerade as those
   synchronous ports. Existing reviewed SQLite combined fixture remains unchanged.
2. **Members 1/2:** approve attribution/receipt production by each real writer in
   the SAME application transaction as business mutation. `jnp_domain_receipt` is
   a labelled test-only proposal, not an applied Auth/BFF migration or reviewed live
   contract. Current cancellation fences can show a scope is cancelled, but do not
   independently prove which per-ticket transaction committed. Rollback requires
   separate positive settlement evidence; this lookup implements no inference from
   absence. Background recovery remains pending when an oracle is unavailable.
3. **Members 1/2/4 and designated operators:** supply independently protected
   authority/restore source, provisioning/key custody, physical backup-domain
   separation, permission/freshness races, measured limits and quarantine recovery.
   Reconciliation of durable ticket state does NOT reset Auth/BFF private counters.
4. **Members 1/2:** reviewed cross-process receiver-boundary correlation and real
   signer/authority. Native HTTPS alone does not establish the 11000 ms phase budget
   or end-to-end authenticated application acceptance. No new external API is invented.

This work therefore completes a separately testable persistent-store/recovery/clock/
transport foundation. It does NOT replace accepting live-domain adapters or complete
joint end-to-end acceptance. Keep `domainAttachmentReady:false` through review and
later explicit activation authorization.

## Verification and isolation

`npm run test:persistence` creates its own marker, random loopback port, three
separate databases (Auth fixture, BFF fixture, fence), restricted LOGINs and ephemeral
CA/certificate. The fixture uses one owned PostgreSQL cluster: separate databases
here test restore-domain addressing/ACLs, NOT independent physical rollback protection.
It runs the existing 12 PostgreSQL cases, existing 10 actual BFF/Auth/SQLite cases,
then the new persistence/real-HTTPS cases. The latter use real SQL/constraints/locks,
process termination and TLS, but explicitly synthetic independent-authority decisions
and a proposed receipt table. Transport tests use a disposable HTTPS peer with a
synthetic signer; existing combined cases separately verify real Auth RS256/domain SQL.
Do not describe these separate cases as a full Auth/BFF/PostgreSQL-fence live path.

All application mutations in recovery tests are labelled fixture operations.
The child-process crash occurs AFTER actual COMMIT and BEFORE fence settlement;
reconstructed store/worker resolves the exact receipt without another mutation.
No shared database URL is consumed; runtime never receives migration credentials.
Only newly owned resources are stopped; state is retained in OS temp for inspection,
including unresolved evidence. No automatic delete/reset or stale operation expiry.

Run from this directory:

```text
npm run typecheck
npm run lint
npm test
npm run test:dependencies
npm run test:persistence
```

Auth must first be built using its existing `npm run build`; Marketplace dependencies
must be installed for actual exported transport/types. New code has no startup,
deployment, CI, shared Compose, public route or production-switch modification.
