# Crew PR 6: unmounted receiver and provisioning evidence

Base: `origin/main f0ca76c`, including #419/#421/#423. This is an isolated
implementation and query-verification packet, **not provisioning, SQL promotion,
transport attachment or activation approval**. No real keys, callers or grants
are registered. No configuration is read from the environment by these modules.

## Composition and exact receiving boundary

[CrewReceiver](../../services/contract/src/crew-receiver.ts) is a plain handler,
not a mounted controller/listener. Normal Contract runtime never imports it.
`new CrewReceiver(pool)` returns sanitized 503 for every invocation. Accepting
test composition requires all of: explicit receiving registration, independent
current resource/disclosure authority, independent provisioning/reservation port,
and the historical-only owner lookup capability. Missing ports remain denied.

| Receiver permission | Exact route / schema |
| --- | --- |
| `RESOLVE_CREW_OWNER_ASSOCIATION` | POST `/internal/v1/contracts/crew/operations/:operationId/resolve`; raw JSON exactly the ratified nine-field `AssignmentWork`, matching path and `Idempotency-Key`; `Content-Type: application/json`, <=4096 bytes; unknown/duplicate keys rejected. Reads already owner-written evidence only. |
| `LOOKUP_CREW_OWNER_ASSOCIATION` | GET `/internal/v1/contracts/crew/operations/:operationId`; no query/body. Current independently verified resource authority supplies the retained original work; path/ID knowledge is insufficient. |

Neither route calls `associate`, `record`, accepted-Offer handoff, membership,
Contract creation or worker acceptance. The [#423 owner writer](../../services/contract/src/crew-associations.ts)
remains a separately authorized capability. Historical `READ_HISTORY` remains
separate from current eligibility and from either receiving action.

Registration pins issuer **and** subject to
`urn:gigzlk:local:service:crew-dispatch`, and audience to
`urn:gigzlk:local:contract`. Auth's distinct `urn:gigzlk:local:auth` audience and
session-check registration grant no Contract permission. Old Crew membership,
Operations lookup or accepted-Offer permissions are not aliases. No Auth grant
or shared nine-role default changes in this PR.

The existing [ContractAssertionVerifier](../../services/contract/src/operations-assignment-authority.ts)
verifies RS256, service JWT type, registered `kid`, RSA public key >=2048 bits,
exact issuer/subject/audience and durable replay INSERT. The Crew wrapper adds
the reviewed <=30-second lifetime, no future-issued assertion, and current
expiry checks after waits and at disclosure. Every retry needs a new jti and
retains original work. No raw token, private key, signature or provider text is
returned or logged.

`CrewReceiverAuthority.resolve` must independently authenticate current
registration/version, exact namespace/callerScope/original operation, actor and
delegation, parties/resource and historical-disclosure grant. The immutable
evidence includes separate grant issuer/ID/version, registration version,
assertion/key ID, exact original work and expiry. `requireCurrent` must be
synchronous and revalidate that evidence at ADMIT, READ and DISCLOSE; a Promise
or a positive cache grants nothing. The owner store still independently checks
its own current grants and SQL state. No network work is added under SQL locks.

## Key lifecycle and errors

Member 4 retains Crew signing/key custody; Members 2/4 separately review the
Contract public-key fingerprint/kid inventory, receiving registration and all
replicas. Candidate receiving keys can overlap while independently registered.
Current authority must deny a retired kid even on an old verifier snapshot.
Replace/quiesce snapshot-configured replicas before claiming old-key removal;
there is no file hot reload or atomic cluster-wide revocation guarantee here.
Actual key IDs, fingerprints and overlap windows remain unprovisioned.

| Outward response | Evidence / rule |
| --- | --- |
| 400 `INVALID_REQUEST` | Exact route/body/ID/idempotency/schema invalid. |
| 403 `FORBIDDEN` | Verified caller lacks the coarse receiving action or the independently verified action/disclosure grant. |
| 404 `NOT_FOUND` | Authorized original-scope lookup is missing or foreign/concealed. No replacement, terminal rejection or enumeration follows. |
| 409 `CONFLICT` | Owner reports authorized stale/changed original binding. |
| 401 `SESSION_INVALID` | Only independently verified native user-session invalidity through a trusted authority adapter. |
| 503 `DOMAIN_UNAVAILABLE` | Service-proof/replay/registration/key/restore/timeout/capacity/provider/uncertain failures, including unclassified upstream 401 and SERVICE_AUTH_INVALID/SERVICE_ACCESS_DENIED. |

Responses are `no-store`, exact original-work echo and existing outcome schema,
<=8192 bytes. Extra confirmation fields or altered work from an owner provider
are rejected. PENDING/UNKNOWN/REJECTED are read from #423's evidence-backed owner
journal, never inferred by this handler. Raw database/provider errors are withheld.

## Query-level verification; no privileges installed

[verifyCrewQueryPrivileges / verifyCrewReceiverProvisioning](../../services/contract/src/crew-provisioning.ts)
return `LOCAL_QUERY_EVIDENCE_ONLY`, never a live-ready or activation result.
The combined audit shares **one 800ms preflight horizon** across both pools.
Independent current restore/registration authority is required before/after the
queries and cleanup; a restored control row cannot supply that authority.

`CREW_LOOKUP_COLUMNS` is the exact exported column packet for the current
`CrewAssociationStore.lookup` queries. It includes only control fields,
original namespace/work/Publisher/epoch, decision history, projected association
IDs/tokens/command and the separate migration ledger. In particular this receiver
does not read native Contract terms, revision-binding snapshots, or Marketplace
tables. This narrows the older proposal's canonical-snapshot read requirement:
that check belongs to the separate owner writer, not historical lookup.

| Separate LOGIN / owner | Required envelope |
| --- | --- |
| Migration/provisioning owner | Own reviewed DDL/triggers/grants; not runtime, replay, history, token/association writer, or Crew/BFF. Apply optional owner migrations only by separately authorized invocation. |
| Historical receiver lookup | Schema USAGE and column SELECT exactly `CREW_LOOKUP_COLUMNS`; no SELECT `*`, UPDATE/INSERT/DELETE/TRUNCATE/REFERENCES/TRIGGER, grant option, native payload or token-registry snapshots. No FOR UPDATE/SHARE privilege is added. |
| Proof replay insertion | Separate LOGIN/pool; INSERT only `(issuer,jti,expires_at)` on `contract_service_assertion_replay`, no SELECT/RETURNING, UPDATE/DELETE, sequence or maintenance privilege. Runtime never clears old jtis to admit work. |
| Owner association/token writer | Existing separate #423 component and separately reviewed INSERT/control-counter privileges; never supplied to receiver. Native Contracts are not created by this writer either. |

The audit rejects superuser, BYPASSRLS, inheritance, any role membership,
CREATEDB/CREATEROLE/replication, database CREATE/TEMP, schema CREATE, relation
ownership, executable application-schema functions, extra application-schema
table/column privileges, grant options, replica mode, mismatched optional
migration checksum, non-O/A owner triggers, disabled/mismatched owner epoch or
invalid local retained budgets. No SECURITY DEFINER bridge is installed.

The fixture revokes PUBLIC function execution and TEMP, and tests actual distinct
LOGIN connections, column grants, SQLSTATE 42501 denials, SET ROLE denial and
unsafe extra grants. This is current-query/schema evidence, **not a complete
deployment-wide default-ACL/cross-database privilege audit**. Operators must also
review database CONNECT, all other schemas/databases/functions/sequences,
default ACLs for every creator, ownership/grant paths and exact pool configuration.
Origin-mode and privilege evidence apply to the checked borrowed connection,
not every future pooled connection or later privileged configuration changes.
Final production provisioning/approval remains Member 4's responsibility.

## Nested budgets, quotas and settlement

The [#419 provisioning table](member4-crew-receiver-provisioning-fencing-v1.md)
remains the deployment review source. Its allocations are proposals, not inferred
from one local fixture run:

| Phase inside 3000ms | Proposed ceiling | Evidence/enforcement in this PR |
| --- | --- | --- |
| Caller signing, DNS/TLS and complete request receipt | 400ms | Not implemented by an unmounted handler; future transport must propagate one remaining deadline without invented wire fields. |
| Proof/replay plus remote owner/Auth/delegation preflight | 800ms aggregate | Combined local query audit shares 800ms, 150ms statement/100ms lock ceilings. This does not reserve additional time for all external preflight work; host must subdivide the same phase. |
| Pool/SQL/COMMIT/cleanup | 1000ms (150/150/400/200/100) | Existing #423 owner store ceilings are independently bounded; the complete transport allocation is **not** claimed implemented. Configure bounded pools and pass remaining request abort/deadline to every accepting adapter. |
| Response transfer/strict validation | 300ms | Handler validates <=8192-byte projection; streaming/TLS/transfer not present. |
| Failure/settlement reserve | 500ms | Handler returns unavailable on its monotonic <=3000ms horizon. It retains its one local in-flight slot until underlying work, replay and reservation settlement actually finish. |

Local disposable observations (single process, loopback PostgreSQL, generated
ephemeral RSA keys; not production/aggregate percentiles): lookup privilege audit
26.62ms, replay audit 19.68ms; receiver GET 59.80ms / POST 28.70ms. These are
in-process handler durations including real restricted SQL, not TLS/browser or
the whole cross-service 3s budget. Tests print new sanitized durations each run.

`CrewReceiverProvisioning.reserve` must reserve independently protected aggregate,
namespace, original-operation and retained replay/storage headroom **before**
proof replay INSERT. Its initial target is unverified and may reserve capacity
only; it grants no resource/disclosure permission. Recheck the independently
protected reservation/restore fence with immutable admitted evidence. No accepting
quota/restore implementation is supplied by this PR; test registries are synthetic.
Settling releases outstanding-work reservations only, never retained replay rows
or original business evidence. A failed/uncertain settle remains quarantined by
the independently owned authority; elapsed time cannot reset it.

Retain the proposed two replicas/one call each, aggregate/per-namespace/original
operation limits, pool headroom, business 100/80 slots and replay 2000/1000 with
20% recovery headroom as **unprovisioned proposals**. Runtime never drops unresolved
operations, tokens, owner receipts, fences or replay evidence. No TTL, cleanup,
automatic retry, replacement operation or epoch reset is introduced.

Member 4 owns independent rollback-protected restore/control and in-flight
settlement fencing/provisioning. Member 2 enforces authenticated native owner
epochs and current owner/source grants. Member 1 owns original delegation and
custody inputs. Choose/provision the external store, operators, registration,
revocation propagation and restore/quiescence protocol in separately reviewed
work; restored application state must never authorize its own activation.

## Tests and remaining gates

[Unit tests](../../services/contract/test/crew-receiver.cjs) cover strict schemas,
audience/permission separation, no browser-header identity, replay, current
disclosure, timeout/capacity retention and pre-replay quota/restore denial.
[Native tests](../../services/contract/test/crew-receiver-pg.cjs) use #423's real
owner journal, real assertion cryptography/replay and separate restricted LOGINs,
including rotation/retirement, unsafe grants/trigger modes and SQL-wait revocation.
Current caller/delegation/grant and restore authorities remain explicit synthetic
fixtures; no complete live Auth or independently protected deployment is claimed.

No new migration or normal startup/migration-plan change. `AssignmentTransport`
still throws; `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
Learning `005_read_locks.sql`, Admin, nine-role defaults and all production
defaults remain unchanged. Receiver mounting/transport, actual registrations,
active SQL promotion, full privilege/default-ACL packet, durable aggregate quotas,
remaining-budget handoff, protected restore/settlement authority and joint native
verification still require their own approvals and explicit activation authority.

Local verification: 61 Contract service/receiver tests, 18 native owner association
tests, 9 Contract runtime tests, 133 Marketplace tests and 9 Marketplace runtime
tests; builds, TypeScript checks, scoped lint, new CJS syntax and whitespace checks.
All disposable fixture containers are ownership-checked and removed. Hosted checks
are reported separately on the Draft PR; no local result constitutes activation.
